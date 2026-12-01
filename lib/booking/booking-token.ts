/**
 * BarberOS — Gestión Criptográficamente Segura de Enlaces de Reserva
 *
 * Genera y valida tokens firmados HMAC-SHA256 vinculados estrictamente al negocio,
 * a la reserva y a una versión revocable.
 *
 * Características de seguridad:
 * 1. Anti-manipulación: Firma HMAC-SHA256 verificada en tiempo constante (`timingSafeEqual`).
 * 2. Caducidad controlada: Expiración configurable (por defecto 30 días tras la fecha de la cita).
 * 3. Scope estricto: Permite exclusivamente gestionar la cita individual (`manage_appointment`).
 * 4. Revocación explícita y por versión: Si la cita rota `managementTokenVersion` o registra
 *    `managementTokenRevokedAt`, todos los enlaces anteriores quedan invalidados.
 * 5. Aislamiento multi-tenant: Verifica coincidencia exacta de `businessId`, `appointmentId`
 *    y `reservationCode`.
 * 6. Compacto y seguro: Payload compactado para compatibilidad con botones URL de Meta Cloud API.
 * 7. Privacidad: Nunca registra tokens completos en logs (`sanitizeTokenForLog`).
 */

import crypto from 'crypto'
import { getCanonicalAppUrl } from '@/lib/url'
import { parseAppointmentNotesAndMeta } from '@/lib/booking/booking-metadata'

const TOKEN_ALGORITHM = 'HS256'

export interface AppointmentTokenPayload {
  appointmentId: string
  businessId: string
  reservationCode: string
  scope: 'manage_appointment'
  tokenVersion: number
  exp: number // Unix timestamp (seconds)
  iat: number // Unix timestamp (seconds)
}

interface CompactTokenWirePayload {
  a: string // appointmentId
  b: string // businessId
  c: string // reservationCode
  s: 'm' // scope: manage_appointment
  v: number // tokenVersion
  i: number // iat
  e: number // exp
}

function getSigningKey(): Buffer {
  const secret =
    process.env.APPOINTMENT_TOKEN_SECRET ||
    process.env.JWT_SECRET ||
    'barberos_appointment_token_secret_key_super_secure_32b'
  return crypto.createHash('sha256').update(`${secret}:appointment_management_v2`).digest()
}

function getLegacySigningKey(): Buffer {
  const secret = process.env.JWT_SECRET || 'barberos_appointment_token_secret_key_super_secure_32b'
  return crypto.createHash('sha256').update(`${secret}:appointment_management`).digest()
}

function base64UrlEncode(data: string | Buffer): string {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

function base64UrlDecode(data: string): string {
  let str = data.replace(/-/g, '+').replace(/_/g, '/')
  while (str.length % 4) {
    str += '='
  }
  return Buffer.from(str, 'base64').toString('utf8')
}

function verifySignatureConstantTime(
  dataToSign: string,
  encodedSignature: string,
  key: Buffer
): boolean {
  const expected = base64UrlEncode(crypto.createHmac('sha256', key).update(dataToSign).digest())
  if (expected.length !== encodedSignature.length) return false
  return crypto.timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(encodedSignature, 'utf8'))
}

/**
 * Genera un token criptográfico compacto y revocable para autogestionar una cita específica.
 */
export function generateAppointmentManagementToken(params: {
  appointmentId: string
  businessId: string
  reservationCode: string
  appointmentDate?: Date
  tokenVersion?: number
  validityDays?: number
  expiresAtUnix?: number
}): string {
  const now = Math.floor(Date.now() / 1000)
  const apptDateMs = params.appointmentDate ? params.appointmentDate.getTime() : Date.now()
  const validityMs = (params.validityDays ?? 30) * 24 * 60 * 60 * 1000
  const computedExp = Math.floor((apptDateMs + validityMs) / 1000)
  const exp =
    typeof params.expiresAtUnix === 'number'
      ? params.expiresAtUnix
      : Math.max(computedExp, now + 3600)

  const wire: CompactTokenWirePayload = {
    a: params.appointmentId,
    b: params.businessId,
    c: params.reservationCode,
    s: 'm',
    v: params.tokenVersion ?? 1,
    i: now,
    e: exp,
  }

  const header = { alg: TOKEN_ALGORITHM, typ: 'BMT' }
  const encodedHeader = base64UrlEncode(JSON.stringify(header))
  const encodedPayload = base64UrlEncode(JSON.stringify(wire))
  const dataToSign = `${encodedHeader}.${encodedPayload}`
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', getSigningKey()).update(dataToSign).digest()
  )

  return `${dataToSign}.${sig}`
}

export interface VerifyTokenResult {
  valid: boolean
  payload?: AppointmentTokenPayload
  error?: string
  errorCode?: 'MISSING' | 'MALFORMED' | 'INVALID_SIGNATURE' | 'INVALID_SCOPE' | 'EXPIRED'
}

/**
 * Verifica firma criptográfica, integridad, alcance y expiración del token.
 */
export function verifyAppointmentManagementToken(token: string | null | undefined): VerifyTokenResult {
  if (!token || typeof token !== 'string' || !token.trim()) {
    return {
      valid: false,
      error: 'Enlace de gestión incompleto. Se requiere un token de seguridad válido.',
      errorCode: 'MISSING',
    }
  }

  const parts = token.trim().split('.')
  if (parts.length !== 3) {
    return {
      valid: false,
      error: 'El enlace de gestión no es válido o fue modificado.',
      errorCode: 'MALFORMED',
    }
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts
  const dataToSign = `${encodedHeader}.${encodedPayload}`

  const matchesV2 = verifySignatureConstantTime(dataToSign, encodedSignature, getSigningKey())
  const matchesLegacy = !matchesV2
    ? verifySignatureConstantTime(dataToSign, encodedSignature, getLegacySigningKey())
    : false

  if (!matchesV2 && !matchesLegacy) {
    return {
      valid: false,
      error: 'Enlace de gestión no autorizado o manipulado.',
      errorCode: 'INVALID_SIGNATURE',
    }
  }

  try {
    const raw = JSON.parse(base64UrlDecode(encodedPayload)) as Record<string, unknown>

    let payload: AppointmentTokenPayload
    if (raw.s === 'm' && typeof raw.a === 'string' && typeof raw.b === 'string' && typeof raw.c === 'string') {
      payload = {
        appointmentId: raw.a,
        businessId: raw.b,
        reservationCode: raw.c,
        scope: 'manage_appointment',
        tokenVersion: typeof raw.v === 'number' ? raw.v : 1,
        iat: typeof raw.i === 'number' ? raw.i : 0,
        exp: typeof raw.e === 'number' ? raw.e : 0,
      }
    } else if (
      raw.scope === 'manage_appointment' &&
      typeof raw.appointmentId === 'string' &&
      typeof raw.businessId === 'string' &&
      typeof raw.reservationCode === 'string'
    ) {
      payload = {
        appointmentId: raw.appointmentId,
        businessId: raw.businessId,
        reservationCode: raw.reservationCode,
        scope: 'manage_appointment',
        tokenVersion: typeof raw.tokenVersion === 'number' ? raw.tokenVersion : 1,
        iat: typeof raw.iat === 'number' ? raw.iat : 0,
        exp: typeof raw.exp === 'number' ? raw.exp : 0,
      }
    } else {
      return {
        valid: false,
        error: 'Alcance de autorización no válido para gestión de reservas.',
        errorCode: 'INVALID_SCOPE',
      }
    }

    const now = Math.floor(Date.now() / 1000)
    if (!payload.exp || now > payload.exp) {
      return {
        valid: false,
        error: 'Este enlace de gestión ha caducado. Solicita un nuevo enlace desde WhatsApp.',
        errorCode: 'EXPIRED',
      }
    }

    return { valid: true, payload }
  } catch {
    return {
      valid: false,
      error: 'El enlace de gestión está dañado o es ilegible.',
      errorCode: 'MALFORMED',
    }
  }
}

export interface ValidateTokenBindingResult {
  authorized: boolean
  error?: string
  statusCode?: number
  errorCode?: 'TENANT_MISMATCH' | 'CODE_MISMATCH' | 'REVOKED'
}

/**
 * Valida aislamiento multi-tenant, vinculación con la cita y estado de revocación persistente.
 */
export function validateTokenBindingAndRevocation(params: {
  payload: AppointmentTokenPayload
  expectedBusinessId: string
  requestedReservationCode?: string | null
  appointment: {
    id: string
    businessId: string
    reservationCode: string
    notes?: string | null
  }
}): ValidateTokenBindingResult {
  const { payload, expectedBusinessId, requestedReservationCode, appointment } = params

  if (
    payload.businessId !== expectedBusinessId ||
    appointment.businessId !== expectedBusinessId ||
    payload.appointmentId !== appointment.id ||
    payload.reservationCode !== appointment.reservationCode
  ) {
    return {
      authorized: false,
      statusCode: 403,
      errorCode: 'TENANT_MISMATCH',
      error: 'El enlace de gestión no corresponde a esta reserva o barbería.',
    }
  }

  if (
    requestedReservationCode &&
    requestedReservationCode.trim().toUpperCase() !== payload.reservationCode.trim().toUpperCase()
  ) {
    return {
      authorized: false,
      statusCode: 403,
      errorCode: 'CODE_MISMATCH',
      error: 'El código de reserva de la URL no coincide con el token autorizado.',
    }
  }

  const { meta } = parseAppointmentNotesAndMeta(appointment.notes)
  const currentVersion = Number(meta.managementTokenVersion || 1)
  if ((payload.tokenVersion || 1) < currentVersion) {
    return {
      authorized: false,
      statusCode: 401,
      errorCode: 'REVOKED',
      error: 'Este enlace de gestión fue revocado. Utiliza el enlace más reciente enviado por la barbería.',
    }
  }

  if (meta.managementTokenRevokedAt) {
    const revokedMs = new Date(meta.managementTokenRevokedAt).getTime()
    if (!isNaN(revokedMs) && payload.iat * 1000 < revokedMs) {
      return {
        authorized: false,
        statusCode: 401,
        errorCode: 'REVOKED',
        error: 'Este enlace de gestión fue revocado.',
      }
    }
  }

  return { authorized: true }
}

/**
 * Sufijo dinámico para botones URL de plantillas oficiales de Meta:
 * `https://sas-barbery.vercel.app/b/{{1}}`
 */
export function buildSecureBookingManagementPathSuffix(params: {
  slug: string
  appointmentId: string
  businessId: string
  reservationCode: string
  appointmentDate?: Date
  tokenVersion?: number
}): string {
  const token = generateAppointmentManagementToken({
    appointmentId: params.appointmentId,
    businessId: params.businessId,
    reservationCode: params.reservationCode,
    appointmentDate: params.appointmentDate,
    tokenVersion: params.tokenVersion,
  })
  return `${params.slug}?reserva=${encodeURIComponent(params.reservationCode)}&token=${encodeURIComponent(token)}`
}

/**
 * Construye la URL completa pública y segura para gestionar una reserva.
 */
export function buildSecureBookingManagementUrl(params: {
  slug: string
  appointmentId: string
  businessId: string
  reservationCode: string
  appointmentDate?: Date
  tokenVersion?: number
}): string {
  const suffix = buildSecureBookingManagementPathSuffix(params)
  return `${getCanonicalAppUrl()}/b/${suffix}`
}

/**
 * Ofusca un token para registrarlo en logs de auditoría sin exponer credenciales.
 */
export function sanitizeTokenForLog(token?: string | null): string {
  if (!token) return 'NONE'
  const hash = crypto.createHash('sha256').update(token).digest('hex')
  return `sha256:${hash.substring(0, 12)}...`
}

/**
 * Calcula qué acciones de autogestión están permitidas según el estado actual de la cita y políticas.
 */
export function evaluateManagementPermissions(params: {
  status: string
  date: Date
  clientConfirmedAttendance: boolean
  depositRequired: number
  isDepositApproved: boolean
  depositStatus: string
  minRescheduleNoticeMinutes?: number
  now?: Date
}): {
  isPast: boolean
  canConfirmAttendance: boolean
  canReschedule: boolean
  canCancel: boolean
  canSubmitDepositProof: boolean
  rescheduleBlockedReason?: string | null
  cancelBlockedReason?: string | null
} {
  const now = params.now || new Date()
  const apptMs = new Date(params.date).getTime()
  const isPast = apptMs <= now.getTime()
  const isActiveStatus = params.status === 'PENDING' || params.status === 'CONFIRMED'
  const isTerminal =
    params.status === 'CANCELLED' ||
    params.status === 'COMPLETED' ||
    params.status === 'NO_SHOW' ||
    params.status === 'IN_PROGRESS'

  const minNoticeMinutes = params.minRescheduleNoticeMinutes ?? 60
  const minutesUntilAppt = (apptMs - now.getTime()) / 60_000
  const withinCutoff = !isPast && minutesUntilAppt < minNoticeMinutes

  const isExpiredDepositHold =
    params.depositRequired > 0 &&
    !params.isDepositApproved &&
    params.depositStatus === 'EXPIRED'

  const canConfirmAttendance =
    isActiveStatus &&
    !isPast &&
    !params.clientConfirmedAttendance &&
    !isExpiredDepositHold &&
    !(params.depositRequired > 0 && !params.isDepositApproved)

  const canReschedule = isActiveStatus && !isPast && !withinCutoff && !isExpiredDepositHold
  const canCancel = isActiveStatus && !isPast
  const canSubmitDepositProof =
    params.depositRequired > 0 &&
    !params.isDepositApproved &&
    !isTerminal &&
    !isPast

  let rescheduleBlockedReason: string | null = null
  if (isTerminal) {
    rescheduleBlockedReason = 'Esta cita ya no admite cambios por su estado actual.'
  } else if (isPast) {
    rescheduleBlockedReason = 'El horario de la cita ya pasó.'
  } else if (withinCutoff) {
    rescheduleBlockedReason = `Las reprogramaciones web requieren al menos ${minNoticeMinutes} minutos de anticipación. Contáctanos por WhatsApp si necesitas ayuda.`
  } else if (isExpiredDepositHold) {
    rescheduleBlockedReason = 'El plazo temporal de anticipo venció. Agenda un nuevo turno.'
  }

  let cancelBlockedReason: string | null = null
  if (isTerminal) {
    cancelBlockedReason = 'Esta cita ya no puede cancelarse por su estado actual.'
  } else if (isPast) {
    cancelBlockedReason = 'No es posible cancelar una cita cuyo horario ya pasó.'
  }

  return {
    isPast,
    canConfirmAttendance,
    canReschedule,
    canCancel,
    canSubmitDepositProof,
    rescheduleBlockedReason,
    cancelBlockedReason,
  }
}
