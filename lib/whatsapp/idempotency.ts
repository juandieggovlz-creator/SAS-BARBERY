/**
 * BarberOS — Idempotencia Atómica y Persistente para Envíos de WhatsApp
 *
 * Garantiza que un mismo evento de notificación para una cita (confirmación,
 * recordatorio para un horario específico, reprogramación, cancelación, alerta)
 * NUNCA se envíe dos veces ante:
 *  - Solicitudes concurrentes simultáneas (race conditions)
 *  - Reintentos de webhooks de Meta o Vercel Serverless
 *  - Fallos ambiguos de red (timeouts donde Meta pudo haber aceptado el mensaje)
 *
 * Estrategia:
 *  - Adquisición atómica mediante restricción UNIQUE en PostgreSQL (`WhatsAppMessageLog.idempotencyKey`).
 *  - Separación estricta entre `metaCallStarted = false` (recuperable) y `metaCallStarted = true` /
 *    `ambiguousFailure = true` (bloqueado contra reenvío ciego para impedir duplicados).
 *  - Actualización optimista (Compare-And-Swap con `updatedAt`) para reintentos seguros de errores
 *    transitorios explícitos de Meta (ej. 130429 / 5xx).
 */

import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { WhatsAppSendResult } from './types'

const STALE_LOCK_MS = 90_000 // 90 segundos
const MAX_RETRY_ATTEMPTS = 3

export type WhatsAppIdempotencyEvent =
  | 'CONFIRMATION_HOLD'
  | 'CONFIRMATION_APPROVED'
  | 'BUSINESS_NEW_BOOKING_ALERT'
  | 'REMINDER'
  | 'RESCHEDULE'
  | 'CANCELLATION'
  | 'THANK_YOU'
  | 'DEPOSIT_REJECTED'
  | 'DEPOSIT_PROOF_OWNER_ALERT'

export function buildWhatsAppIdempotencyKey(
  event: WhatsAppIdempotencyEvent,
  appointmentId: string,
  qualifier?: string | null
): string {
  const cleanQualifier = qualifier ? `:${qualifier.trim()}` : ''
  return `WA:${event}:${appointmentId}${cleanQualifier}`
}

export interface AcquireLockResult {
  acquired: boolean
  logId?: string
  attempt?: number
  reason?:
    | 'ACQUIRED_NEW'
    | 'ACQUIRED_RECLAIMED'
    | 'ALREADY_SENT'
    | 'IN_FLIGHT'
    | 'AMBIGUOUS_FAILURE_BLOCKED'
    | 'FAILED_NON_RETRYABLE'
    | 'RACE_LOST'
  existingMetaMessageId?: string | null
}

/**
 * Clasifica si un fallo de Meta es transitorio explícito (seguro para reintentar)
 * o ambiguo (timeout/corte de red donde Meta pudo haber aceptado el envío).
 */
export function classifyMetaSendFailure(result: {
  error?: string
  errorCode?: number
  rawResponse?: unknown
  isNetworkException?: boolean
}): { retryable: boolean; ambiguousFailure: boolean } {
  if (result.isNetworkException) {
    return { retryable: false, ambiguousFailure: true }
  }

  const raw = result.rawResponse as Record<string, any> | undefined
  const metaErrorCode =
    result.errorCode ??
    (typeof raw?.error?.code === 'number' ? raw.error.code : undefined)

  // Si Meta no devolvió una respuesta estructurada y el mensaje sugiere timeout/abort/red -> ambiguo
  if (metaErrorCode === undefined) {
    const errText = (result.error || '').toLowerCase()
    if (
      errText.includes('timeout') ||
      errText.includes('timed out') ||
      errText.includes('abort') ||
      errText.includes('econnreset') ||
      errText.includes('socket') ||
      errText.includes('network') ||
      errText.includes('fetch failed')
    ) {
      return { retryable: false, ambiguousFailure: true }
    }
    return { retryable: false, ambiguousFailure: false }
  }

  // Códigos explícitamente transitorios donde Meta rechazó antes de encolar
  // 130429: Rate limit hit, 131016: Service temporarily unavailable, 4 / 80007: Throttling, 2: Temporary issue
  const transientCodes = new Set([2, 4, 130429, 131016, 80007])
  if (transientCodes.has(metaErrorCode)) {
    return { retryable: true, ambiguousFailure: false }
  }

  // Errores definitivos 4xx (131030 allowlist, 131047 ventana 24h, 190 token, 132000 plantilla, etc.)
  return { retryable: false, ambiguousFailure: false }
}

/**
 * Adquiere de forma atómica el derecho de envío para una clave `idempotencyKey` única en PostgreSQL.
 */
export async function acquireWhatsAppSendLock(params: {
  idempotencyKey: string
  businessId: string
  integrationId?: string | null
  appointmentId?: string | null
  from: string
  to: string
  tag: string
  initialBody: string
  metadata?: Record<string, unknown>
}): Promise<AcquireLockResult> {
  const now = new Date()

  // 1. Intento de inserción atómica con índice UNIQUE en `idempotencyKey`
  try {
    const created = await prisma.whatsAppMessageLog.create({
      data: {
        businessId: params.businessId,
        integrationId: params.integrationId || null,
        appointmentId: params.appointmentId || null,
        direction: 'OUTBOUND',
        status: 'PENDING',
        provider: 'META',
        from: params.from,
        to: params.to,
        messageBody: params.initialBody,
        idempotencyKey: params.idempotencyKey,
        rawPayload: {
          tag: params.tag,
          lockState: 'IN_FLIGHT',
          lockAcquiredAt: now.toISOString(),
          metaCallStarted: false,
          ambiguousFailure: false,
          retryable: false,
          attempt: 1,
          ...(params.metadata || {}),
        } as Prisma.InputJsonValue,
      },
      select: { id: true },
    })

    return {
      acquired: true,
      logId: created.id,
      attempt: 1,
      reason: 'ACQUIRED_NEW',
    }
  } catch (err: unknown) {
    const isUniqueConflict =
      typeof err === 'object' &&
      err !== null &&
      'code' in err &&
      (err as { code: string }).code === 'P2002'

    if (!isUniqueConflict) {
      throw err
    }
  }

  // 2. Conflicto P2002: ya existe un registro para esta clave. Inspeccionar su estado real.
  const existing = await prisma.whatsAppMessageLog.findUnique({
    where: { idempotencyKey: params.idempotencyKey },
  })

  if (!existing) {
    return { acquired: false, reason: 'RACE_LOST' }
  }

  const payload =
    existing.rawPayload && typeof existing.rawPayload === 'object'
      ? (existing.rawPayload as Record<string, unknown>)
      : {}

  // Ya enviado, entregado o leído -> NUNCA reenviar
  if (
    existing.status === 'SENT' ||
    existing.status === 'DELIVERED' ||
    existing.status === 'READ'
  ) {
    return {
      acquired: false,
      logId: existing.id,
      reason: 'ALREADY_SENT',
      existingMetaMessageId:
        typeof payload.metaMessageId === 'string' ? payload.metaMessageId : null,
    }
  }

  // Fallo ambiguo previo -> NUNCA reintentar automáticamente para evitar duplicados
  if (payload.ambiguousFailure === true) {
    return {
      acquired: false,
      logId: existing.id,
      reason: 'AMBIGUOUS_FAILURE_BLOCKED',
    }
  }

  const currentAttempt = typeof payload.attempt === 'number' ? payload.attempt : 1
  const lastTouchMs = existing.updatedAt
    ? new Date(existing.updatedAt).getTime()
    : new Date(existing.createdAt).getTime()
  const ageMs = now.getTime() - lastTouchMs

  if (existing.status === 'PENDING') {
    if (ageMs < STALE_LOCK_MS) {
      return {
        acquired: false,
        logId: existing.id,
        reason: 'IN_FLIGHT',
      }
    }

    // Lock vencido (> 90s): si la llamada a Meta ya había comenzado, tratar como ambiguo y bloquear
    if (payload.metaCallStarted === true) {
      await prisma.whatsAppMessageLog.updateMany({
        where: {
          id: existing.id,
          status: 'PENDING',
          updatedAt: existing.updatedAt,
        },
        data: {
          status: 'FAILED',
          errorDetails:
            'Tiempo de espera agotado durante la transmisión a Meta (estado ambiguo). Bloqueado contra reenvío automático para evitar duplicados.',
          rawPayload: {
            ...payload,
            lockState: 'AMBIGUOUS_TIMEOUT',
            ambiguousFailure: true,
            retryable: false,
          } as Prisma.InputJsonValue,
        },
      })
      return {
        acquired: false,
        logId: existing.id,
        reason: 'AMBIGUOUS_FAILURE_BLOCKED',
      }
    }

    // Lock vencido antes de llamar a Meta: reclamar con Compare-And-Swap
    if (currentAttempt >= MAX_RETRY_ATTEMPTS) {
      return {
        acquired: false,
        logId: existing.id,
        reason: 'FAILED_NON_RETRYABLE',
      }
    }

    const nextAttempt = currentAttempt + 1
    const reclaimed = await prisma.whatsAppMessageLog.updateMany({
      where: {
        id: existing.id,
        status: 'PENDING',
        updatedAt: existing.updatedAt,
      },
      data: {
        messageBody: params.initialBody,
        errorDetails: null,
        rawPayload: {
          ...payload,
          tag: params.tag,
          lockState: 'IN_FLIGHT',
          lockAcquiredAt: now.toISOString(),
          reclaimedAt: now.toISOString(),
          metaCallStarted: false,
          attempt: nextAttempt,
          ...(params.metadata || {}),
        } as Prisma.InputJsonValue,
      },
    })

    if (reclaimed.count === 1) {
      return {
        acquired: true,
        logId: existing.id,
        attempt: nextAttempt,
        reason: 'ACQUIRED_RECLAIMED',
      }
    }

    return { acquired: false, logId: existing.id, reason: 'RACE_LOST' }
  }

  // Estado FAILED: reintentar SOLO si fue error transitorio explícito y no supera límite de intentos
  if (
    existing.status === 'FAILED' &&
    payload.retryable === true &&
    currentAttempt < MAX_RETRY_ATTEMPTS
  ) {
    const nextAttempt = currentAttempt + 1
    const reclaimed = await prisma.whatsAppMessageLog.updateMany({
      where: {
        id: existing.id,
        status: 'FAILED',
        updatedAt: existing.updatedAt,
      },
      data: {
        status: 'PENDING',
        messageBody: params.initialBody,
        errorDetails: null,
        rawPayload: {
          ...payload,
          tag: params.tag,
          lockState: 'IN_FLIGHT',
          lockAcquiredAt: now.toISOString(),
          retriedAt: now.toISOString(),
          metaCallStarted: false,
          attempt: nextAttempt,
          ...(params.metadata || {}),
        } as Prisma.InputJsonValue,
      },
    })

    if (reclaimed.count === 1) {
      return {
        acquired: true,
        logId: existing.id,
        attempt: nextAttempt,
        reason: 'ACQUIRED_RECLAIMED',
      }
    }

    return { acquired: false, logId: existing.id, reason: 'RACE_LOST' }
  }

  return {
    acquired: false,
    logId: existing.id,
    reason: 'FAILED_NON_RETRYABLE',
  }
}

/**
 * Marca que la solicitud HTTP hacia Meta está a punto de emitirse.
 * Si el proceso se interrumpe después de este punto, el lock no se reintentará a ciegas.
 */
export async function markWhatsAppMetaCallStarted(
  logId: string,
  extraPayload?: Record<string, unknown>
): Promise<void> {
  const existing = await prisma.whatsAppMessageLog.findUnique({
    where: { id: logId },
    select: { rawPayload: true },
  })
  const prev =
    existing?.rawPayload && typeof existing.rawPayload === 'object'
      ? (existing.rawPayload as Record<string, unknown>)
      : {}

  await prisma.whatsAppMessageLog.update({
    where: { id: logId },
    data: {
      rawPayload: {
        ...prev,
        ...(extraPayload || {}),
        metaCallStarted: true,
        metaCallStartedAt: new Date().toISOString(),
      } as Prisma.InputJsonValue,
    },
  })
}

/**
 * Consolida el estado final del registro bloqueado tras recibir respuesta o excepción de Meta.
 */
export async function finalizeWhatsAppSendLock(params: {
  logId: string
  result: WhatsAppSendResult
  messageBody?: string
  mode?: 'TEMPLATE' | 'TEXT' | 'INTERACTIVE'
  templateName?: string
  isInside24h?: boolean
  isNetworkException?: boolean
  extraPayload?: Record<string, unknown>
}): Promise<void> {
  const existing = await prisma.whatsAppMessageLog.findUnique({
    where: { id: params.logId },
    select: { rawPayload: true },
  })
  const prev =
    existing?.rawPayload && typeof existing.rawPayload === 'object'
      ? (existing.rawPayload as Record<string, unknown>)
      : {}

  if (params.result.success) {
    await prisma.whatsAppMessageLog.update({
      where: { id: params.logId },
      data: {
        status: 'SENT',
        ...(params.messageBody ? { messageBody: params.messageBody } : {}),
        errorDetails: null,
        sentAt: new Date(),
        rawPayload: {
          ...prev,
          ...(params.extraPayload || {}),
          lockState: 'SENT',
          mode: params.mode || prev.mode,
          templateName: params.templateName || prev.templateName,
          metaMessageId: params.result.messageId || null,
          isInside24h: params.isInside24h,
          ambiguousFailure: false,
          retryable: false,
          ...(params.result.rawResponse ? { raw: params.result.rawResponse } : {}),
        } as Prisma.InputJsonValue,
      },
    })
    return
  }

  const classification = classifyMetaSendFailure({
    error: params.result.error,
    errorCode: params.result.errorCode,
    rawResponse: params.result.rawResponse,
    isNetworkException: params.isNetworkException,
  })

  await prisma.whatsAppMessageLog.update({
    where: { id: params.logId },
    data: {
      status: 'FAILED',
      ...(params.messageBody ? { messageBody: params.messageBody } : {}),
      errorDetails: params.result.error || 'Error desconocido enviando mensaje a Meta',
      rawPayload: {
        ...prev,
        ...(params.extraPayload || {}),
        lockState: classification.ambiguousFailure ? 'AMBIGUOUS_FAILURE' : 'FAILED',
        mode: params.mode || prev.mode,
        templateName: params.templateName || prev.templateName,
        metaMessageId: params.result.messageId || null,
        isInside24h: params.isInside24h,
        ambiguousFailure: classification.ambiguousFailure,
        retryable: classification.retryable,
        ...(params.result.rawResponse ? { raw: params.result.rawResponse } : {}),
      } as Prisma.InputJsonValue,
    },
  })
}

/**
 * Libera un lock provisional únicamente si el envío hacia Meta todavía no había iniciado.
 */
export async function releaseUnusedWhatsAppLock(logId: string): Promise<void> {
  const existing = await prisma.whatsAppMessageLog.findUnique({
    where: { id: logId },
    select: { status: true, rawPayload: true },
  })
  const payload =
    existing?.rawPayload && typeof existing.rawPayload === 'object'
      ? (existing.rawPayload as Record<string, unknown>)
      : {}

  if (existing && existing.status === 'PENDING' && payload.metaCallStarted !== true) {
    await prisma.whatsAppMessageLog.delete({ where: { id: logId } }).catch(() => {})
  }
}
