import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import {
  verifyAppointmentManagementToken,
  validateTokenBindingAndRevocation,
  evaluateManagementPermissions,
  sanitizeTokenForLog,
} from '@/lib/booking/booking-token'
import { resolveAppointmentFinancials } from '@/lib/booking/booking-metadata'
import { parseBusinessDepositConfig, formatPaymentMethodsSummary } from '@/lib/booking/deposit-config'
import {
  BookingEngineError,
  resolveAppointmentCancellation,
  rescheduleCentralizedBooking,
  submitDepositProof,
} from '@/lib/booking/booking-engine'
import { expireStaleHoldsForBusiness } from '@/lib/sync/availability-engine'
import {
  formatDateTimeLocalized,
  resolveBusinessTimeZone,
  normalizeBookingDateInput,
  formatBusinessLocationLabel,
} from '@/lib/timezone'
import { getClientIp, rateLimitDB } from '@/lib/rate-limit'
import { WhatsAppService } from '@/lib/whatsapp/whatsapp-service'
import { parsePublicBusinessSlug } from '@/lib/public-slug'

export const dynamic = 'force-dynamic'

const SECURITY_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Pragma: 'no-cache',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
}

function secureJson(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: SECURITY_HEADERS })
}

function maskClientName(name?: string | null): string {
  const clean = (name || '').trim()
  if (!clean) return 'Cliente'
  const parts = clean.split(/\s+/)
  if (parts.length === 1) return parts[0]
  return `${parts[0]} ${parts[1].charAt(0).toUpperCase()}.`
}

function maskPhone(phone?: string | null): string | null {
  if (!phone) return null
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 6) return '***'
  return `${digits.slice(0, 3)}****${digits.slice(-3)}`
}

/**
 * Autentica y valida el enlace seguro contra el negocio (`slug`), el token HMAC,
 * el código de reserva (si se pasa) y el estado de revocación persistente.
 * NUNCA autoriza el acceso únicamente con el código visible de reserva.
 */
async function authenticateManagementRequest(params: {
  slug: string
  token?: string | null
  reservationCode?: string | null
}) {
  const { slug, token, reservationCode } = params

  // 1. Token criptográfico OBLIGATORIO (nunca basta el código visible)
  const verification = verifyAppointmentManagementToken(token)
  if (!verification.valid || !verification.payload) {
    return {
      ok: false as const,
      status: 401,
      error:
        verification.error ||
        'Este enlace no contiene un token de seguridad válido. Accede desde el enlace personalizado enviado por WhatsApp.',
      code: verification.errorCode || 'INVALID_TOKEN',
    }
  }

  const { cleanSlug } = parsePublicBusinessSlug(slug)
  const business =
    (await prisma.business.findUnique({
      where: { slug: cleanSlug },
      include: {
        page: true,
        company: { select: { name: true } },
      },
    })) ||
    (await prisma.business.findFirst({
      where: { slug: { equals: cleanSlug, mode: 'insensitive' } },
      include: {
        page: true,
        company: { select: { name: true } },
      },
    }))

  if (!business) {
    return {
      ok: false as const,
      status: 404,
      error: 'Enlace de gestión no válido o reserva no encontrada.',
      code: 'NOT_FOUND',
    }
  }

  // Expirar reservas temporales vencidas antes de consultar el estado real
  await expireStaleHoldsForBusiness(business.id).catch(() => { })

  // Verificar coincidencia de tenant antes de buscar la cita
  if (verification.payload.businessId !== business.id) {
    console.warn('[ManageAppointment] Aislamiento multitenant bloqueó acceso cruzado:', {
      slug,
      tokenFingerprint: sanitizeTokenForLog(token),
    })
    return {
      ok: false as const,
      status: 403,
      error: 'El enlace de gestión no corresponde a esta barbería.',
      code: 'TENANT_MISMATCH',
    }
  }

  const appointment = await prisma.appointment.findFirst({
    where: {
      id: verification.payload.appointmentId,
      businessId: business.id,
    },
    include: {
      client: { select: { id: true, name: true, phone: true } },
      barber: { select: { id: true, name: true, avatar: true, specialty: true } },
      service: { select: { id: true, name: true, price: true, duration: true } },
      payment: { select: { id: true, status: true, amount: true, method: true, paidAt: true } },
    },
  })

  if (!appointment) {
    return {
      ok: false as const,
      status: 404,
      error: 'Enlace de gestión no válido o reserva no encontrada.',
      code: 'NOT_FOUND',
    }
  }

  const binding = validateTokenBindingAndRevocation({
    payload: verification.payload,
    expectedBusinessId: business.id,
    requestedReservationCode: reservationCode,
    appointment,
  })

  if (!binding.authorized) {
    console.warn('[ManageAppointment] Token rechazado por vinculación/revocación:', {
      appointmentId: appointment.id,
      reason: binding.errorCode,
      tokenFingerprint: sanitizeTokenForLog(token),
    })
    return {
      ok: false as const,
      status: binding.statusCode || 403,
      error: binding.error || 'No autorizado para gestionar esta reserva.',
      code: binding.errorCode || 'FORBIDDEN',
    }
  }

  return {
    ok: true as const,
    business,
    appointment,
    tokenPayload: verification.payload,
  }
}

/**
 * GET /api/public/b/[slug]/appointment?reserva=...&token=...
 * Consulta segura de detalles de una reserva individual.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params
    const ip = getClientIp(request)
    const rl = await rateLimitDB(`public_manage_get:${slug}:${ip}`, {
      limit: 30,
      windowSeconds: 60,
    })

    if (!rl.success) {
      return secureJson(
        { error: 'Demasiadas consultas en poco tiempo. Espera unos segundos e intenta de nuevo.' },
        429
      )
    }

    const searchParams = request.nextUrl.searchParams
    const reservationCode = searchParams.get('reserva')?.trim() || null
    const token = searchParams.get('token')?.trim() || null

    const auth = await authenticateManagementRequest({ slug, token, reservationCode })
    if (!auth.ok) {
      return secureJson({ error: auth.error, code: auth.code }, auth.status)
    }

    const { business, appointment } = auth
    const businessTz = resolveBusinessTimeZone(business.timezone)
    const { formattedDate, formattedTime, isoDateStr, timeStr } = formatDateTimeLocalized(
      new Date(appointment.date),
      businessTz
    )
    const financials = resolveAppointmentFinancials(appointment)
    const depositConfig = parseBusinessDepositConfig(business)
    const permissions = evaluateManagementPermissions({
      status: appointment.status,
      date: new Date(appointment.date),
      clientConfirmedAttendance: Boolean(appointment.clientConfirmedAttendance),
      depositRequired: financials.depositRequired,
      isDepositApproved: financials.isDepositApproved,
      depositStatus: financials.depositStatus,
    })

    const activeBarbers = await prisma.barber.findMany({
      where: { businessId: business.id, status: 'ACTIVE' },
      select: { id: true, name: true, specialty: true, avatar: true },
      orderBy: { name: 'asc' },
    })

    const locationLabel = formatBusinessLocationLabel(business.name, business.company?.name)

    return secureJson({
      success: true,
      appointment: {
        id: appointment.id,
        reservationCode: appointment.reservationCode,
        status: appointment.status,
        date: appointment.date.toISOString(),
        isoDateStr,
        timeStr,
        formattedDate,
        formattedTime,
        timeZone: businessTz,
        clientConfirmedAttendance: Boolean(appointment.clientConfirmedAttendance),
        confirmedAt: appointment.confirmedViaWhatsAppAt
          ? appointment.confirmedViaWhatsAppAt.toISOString()
          : null,
        client: {
          displayName: maskClientName(appointment.client?.name),
          phoneMasked: maskPhone(appointment.client?.phone),
        },
        barber: {
          id: appointment.barber?.id || null,
          name: appointment.barber?.name || 'Profesional asignado',
          avatar: appointment.barber?.avatar || null,
        },
        services:
          financials.services && financials.services.length > 0
            ? financials.services
            : [
              {
                id: appointment.serviceId,
                name: appointment.service?.name || 'Servicio',
                price: Number(appointment.service?.price || 0),
                duration: appointment.service?.duration || 30,
              },
            ],
        serviceNamesJoined: financials.serviceNamesJoined,
        totalPrice: financials.totalPrice,
        totalDuration: financials.totalDuration,
        financials: {
          depositRequired: financials.depositRequired,
          depositPaidAmount: financials.depositPaidAmount,
          remainingBalance: financials.remainingBalance,
          depositStatus: financials.depositStatus,
          isDepositApproved: financials.isDepositApproved,
          holdExpiresAt: financials.holdExpiresAt,
          proofSubmittedAt: financials.proofSubmittedAt,
          rejectionReason: financials.meta.rejectionReason || null,
          hasProof: Boolean(financials.proofUrl),
        },
        depositInstructions: business.depositInstructions || null,
        paymentMethodsSummary: depositConfig.depositEnabled
          ? formatPaymentMethodsSummary(depositConfig)
          : null,
        cancellationPolicy:
          depositConfig.paymentMethods.cancellationPolicy ||
          'Puedes reprogramar con al menos 1 hora de anticipación o cancelar desde este portal.',
        permissions,
      },
      business: {
        id: business.id,
        name: business.name,
        locationLabel,
        slug: business.slug,
        timezone: businessTz,
        whatsapp: business.page?.whatsapp || business.phone || null,
        address: business.address || null,
        logo: business.logo || null,
        barbers: activeBarbers,
        colors: {
          primary: business.page?.primaryColor || '#09090b',
          secondary: business.page?.secondaryColor || '#ffffff',
          accent: business.page?.accentColor || '#d4af37',
        },
      },
    })
  } catch (err: unknown) {
    console.error('[GET /api/public/b/[slug]/appointment] Error:', err)
    return secureJson({ error: 'Error interno consultando la reserva.' }, 500)
  }
}

/**
 * POST /api/public/b/[slug]/appointment
 * Acciones de autogestión autorizadas exclusivamente con token criptográfico válido:
 * - CONFIRM_ATTENDANCE
 * - RESCHEDULE (requiere `confirmed: true` y `newDate`)
 * - CANCEL (requiere `confirmed: true`)
 * - SUBMIT_DEPOSIT_PROOF (requiere `proofUrl`, nunca aprueba automáticamente el pago)
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params
    const ip = getClientIp(request)
    const rl = await rateLimitDB(`public_manage_post:${slug}:${ip}`, {
      limit: 10,
      windowSeconds: 60,
    })

    if (!rl.success) {
      return secureJson(
        { error: 'Has realizado demasiadas solicitudes seguidas. Intenta nuevamente en un minuto.' },
        429
      )
    }

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return secureJson({ error: 'Solicitud inválida.' }, 400)
    }

    const {
      action,
      reservationCode,
      token,
      confirmed,
      newDate,
      newBarberId,
      reason,
      proofUrl,
      depositChannelLabel,
      proofReference,
    } = body as Record<string, unknown>

    if (typeof action !== 'string' || !action) {
      return secureJson({ error: 'Acción no especificada.' }, 400)
    }

    const auth = await authenticateManagementRequest({
      slug,
      token: typeof token === 'string' ? token : null,
      reservationCode: typeof reservationCode === 'string' ? reservationCode : null,
    })

    if (!auth.ok) {
      return secureJson({ error: auth.error, code: auth.code }, auth.status)
    }

    const { business, appointment } = auth
    const businessTz = resolveBusinessTimeZone(business.timezone)
    const financials = resolveAppointmentFinancials(appointment)
    const permissions = evaluateManagementPermissions({
      status: appointment.status,
      date: new Date(appointment.date),
      clientConfirmedAttendance: Boolean(appointment.clientConfirmedAttendance),
      depositRequired: financials.depositRequired,
      isDepositApproved: financials.isDepositApproved,
      depositStatus: financials.depositStatus,
    })

    // ── ACCIÓN 1: Confirmar asistencia ──
    if (action === 'CONFIRM_ATTENDANCE') {
      if (appointment.clientConfirmedAttendance) {
        return secureJson({
          success: true,
          idempotent: true,
          message: 'Tu asistencia ya estaba confirmada.',
        })
      }

      if (!permissions.canConfirmAttendance) {
        return secureJson(
          { error: 'No es posible confirmar asistencia para esta reserva en su estado actual.' },
          409
        )
      }

      const updated = await prisma.appointment.update({
        where: { id: appointment.id },
        data: {
          status: 'CONFIRMED',
          clientConfirmedAttendance: true,
          confirmedViaWhatsAppAt: new Date(),
        },
        select: { id: true, status: true, clientConfirmedAttendance: true },
      })

      return secureJson({
        success: true,
        message: '¡Asistencia confirmada con éxito! Te esperamos puntualmente.',
        appointment: updated,
      })
    }

    // ── ACCIÓN 2: Reprogramar cita ──
    if (action === 'RESCHEDULE') {
      if (confirmed !== true) {
        return secureJson(
          { error: 'Debes confirmar explícitamente la reprogramación de tu cita.' },
          400
        )
      }

      if (!permissions.canReschedule) {
        return secureJson(
          { error: permissions.rescheduleBlockedReason || 'Esta cita no se puede reprogramar.' },
          409
        )
      }

      if (typeof newDate !== 'string' || !newDate.trim()) {
        return secureJson(
          { error: 'Debes seleccionar la nueva fecha y hora disponibles.' },
          400
        )
      }

      const parsedNewDate = normalizeBookingDateInput(newDate, businessTz)
      if (isNaN(parsedNewDate.getTime())) {
        return secureJson({ error: 'La nueva fecha u hora seleccionada no es válida.' }, 400)
      }

      const serviceIds =
        financials.services && financials.services.length > 0
          ? financials.services.map((s) => s.id)
          : [appointment.serviceId]

      // rescheduleCentralizedBooking verifica disponibilidad en tiempo real y conserva la cita original si falla
      const rescheduled = await rescheduleCentralizedBooking({
        appointmentId: appointment.id,
        businessId: business.id,
        newDate: parsedNewDate,
        newBarberId:
          typeof newBarberId === 'string' && newBarberId.trim()
            ? newBarberId.trim()
            : appointment.barberId,
        newServiceId: serviceIds[0],
        newServiceIds: serviceIds,
      })

      // Notificación sincrónica controlada por idempotencia persistente (Web Push + WhatsApp)
      try {
        const { dispatchAppointmentNotification } = await import('@/lib/push-dispatcher')
        await dispatchAppointmentNotification({
          eventType: 'APPOINTMENT_RESCHEDULED',
          appointmentId: rescheduled.id,
          businessId: business.id,
          barberId: rescheduled.barberId,
          clientName: appointment.client?.name,
          serviceName: financials.serviceNamesJoined || appointment.service?.name,
          rescheduledTo: parsedNewDate,
        })
      } catch {
        // No bloquear respuesta si push falla
      }

      try {
        await WhatsAppService.sendAppointmentRescheduled(rescheduled.id, parsedNewDate)
      } catch (waErr) {
        console.warn('[ManageAppointment] Error enviando notificación WhatsApp de reprogramación:', waErr)
      }

      const { formattedDate, formattedTime } = formatDateTimeLocalized(parsedNewDate, businessTz)

      return secureJson({
        success: true,
        message: `¡Tu cita fue reprogramada para el ${formattedDate} a las ${formattedTime}!`,
        appointment: {
          id: rescheduled.id,
          date: rescheduled.date.toISOString(),
          formattedDate,
          formattedTime,
          status: rescheduled.status,
        },
      })
    }

    // ── ACCIÓN 3: Cancelar cita ──
    if (action === 'CANCEL') {
      if (confirmed !== true) {
        return secureJson(
          { error: 'Debes confirmar explícitamente la cancelación de tu cita.' },
          400
        )
      }

      if (!permissions.canCancel) {
        return secureJson(
          { error: permissions.cancelBlockedReason || 'Esta cita no se puede cancelar.' },
          409
        )
      }

      const resolutionType = financials.isDepositApproved
        ? 'PENDING_RESOLUTION'
        : 'NO_PAYMENT_CANCEL'

      const cleanReason =
        typeof reason === 'string' && reason.trim()
          ? reason.trim().slice(0, 240)
          : 'Cancelada por el cliente desde el portal de autogestión web'

      const cancelResult = await resolveAppointmentCancellation({
        appointmentId: appointment.id,
        businessId: business.id,
        resolutionType,
        reason: cleanReason,
        verifiedByUserId: appointment.clientId || 'client_public_portal',
        verifiedByName: maskClientName(appointment.client?.name),
      })

      try {
        const { dispatchAppointmentNotification } = await import('@/lib/push-dispatcher')
        await dispatchAppointmentNotification({
          eventType: 'APPOINTMENT_CANCELLED',
          appointmentId: appointment.id,
          businessId: business.id,
          barberId: appointment.barberId,
          clientName: appointment.client?.name,
          serviceName: financials.serviceNamesJoined || appointment.service?.name,
        })
      } catch {
        // No bloquear respuesta
      }

      try {
        await WhatsAppService.sendAppointmentCancellation(appointment.id)
      } catch (waErr) {
        console.warn('[ManageAppointment] Error enviando notificación WhatsApp de cancelación:', waErr)
      }

      return secureJson({
        success: true,
        message: financials.isDepositApproved
          ? 'Tu cita fue cancelada. La barbería revisará la resolución de tu anticipo según sus políticas.'
          : 'Tu cita ha sido cancelada correctamente y el horario quedó liberado.',
        appointment: {
          id: cancelResult.appointment.id,
          status: cancelResult.appointment.status,
        },
      })
    }

    // ── ACCIÓN 4: Adjuntar comprobante de anticipo (nunca aprueba automáticamente) ──
    if (action === 'SUBMIT_DEPOSIT_PROOF') {
      if (!permissions.canSubmitDepositProof) {
        return secureJson(
          { error: 'Esta reserva no requiere o ya no admite envío de comprobante de anticipo.' },
          409
        )
      }

      if (typeof proofUrl !== 'string' || !proofUrl.trim()) {
        return secureJson({ error: 'Debes adjuntar una imagen válida del comprobante.' }, 400)
      }

      const proofRes = await submitDepositProof({
        appointmentId: appointment.id,
        businessId: business.id,
        proofUrl,
        depositChannelLabel:
          typeof depositChannelLabel === 'string' ? depositChannelLabel.trim().slice(0, 60) : null,
        proofReference:
          typeof proofReference === 'string' ? proofReference.trim().slice(0, 80) : null,
      })

      // Notificar al propietario/admin en el dashboard para verificación manual
      try {
        const managers = await prisma.user.findMany({
          where: { businessId: business.id, role: { in: ['OWNER', 'BRANCH_ADMIN'] } },
          select: { id: true },
        })
        if (managers.length > 0) {
          await prisma.appNotification.createMany({
            data: managers.map((u) => ({
              userId: u.id,
              businessId: business.id,
              appointmentId: appointment.id,
              type: 'APPOINTMENT_STATUS_CHANGED',
              title: 'Comprobante de anticipo recibido',
              message: `${appointment.client?.name || 'Cliente'} subió un comprobante para la cita #${appointment.reservationCode}. Pendiente de verificación manual.`,
            })),
          })
        }
      } catch {
        // Silencioso
      }

      return secureJson({
        success: true,
        message:
          'Comprobante recibido. Tu pago quedó en verificación manual por la barbería; recibirás la confirmación definitiva al ser validado.',
        depositStatus: proofRes.financials.depositStatus,
      })
    }

    return secureJson({ error: 'Acción no soportada.' }, 400)
  } catch (err: unknown) {
    if (err instanceof BookingEngineError) {
      return secureJson({ error: err.message, code: err.code }, err.statusCode)
    }
    console.error('[POST /api/public/b/[slug]/appointment] Error:', err)
    return secureJson(
      { error: 'Error interno procesando la solicitud.' },
      500
    )
  }
}
