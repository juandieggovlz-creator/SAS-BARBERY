import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { verifyAppointmentManagementToken, sanitizeTokenForLog } from '@/lib/booking/booking-token'
import { resolveAppointmentFinancials } from '@/lib/booking/booking-metadata'
import { parseBusinessDepositConfig } from '@/lib/booking/deposit-config'
import { resolveAppointmentCancellation, rescheduleCentralizedBooking } from '@/lib/booking/booking-engine'
import { formatDateTimeLocalized, resolveBusinessTimeZone, DEFAULT_BUSINESS_TIMEZONE, normalizeBookingDateInput } from '@/lib/timezone'
import { WhatsAppService } from '@/lib/whatsapp/whatsapp-service'

/**
 * GET /api/public/b/[slug]/appointment
 * Consulta segura de detalles de reserva por token criptográfico o código de reserva verificado.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params
    const searchParams = request.nextUrl.searchParams
    const reservationCode = searchParams.get('reserva')?.trim()
    const token = searchParams.get('token')?.trim()

    if (!reservationCode && !token) {
      return NextResponse.json(
        { error: 'Parámetros de consulta insuficientes. Se requiere código de reserva o token.' },
        { status: 400 }
      )
    }

    const business = await prisma.business.findUnique({
      where: { slug },
      include: {
        page: true,
      },
    })

    if (!business) {
      return NextResponse.json({ error: 'Negocio no encontrado.' }, { status: 404 })
    }

    let appointmentId: string | null = null

    // 1. Si viene token, verificar autenticidad y coincidencia
    if (token) {
      const tokenVerification = verifyAppointmentManagementToken(token)
      if (!tokenVerification.valid || !tokenVerification.payload) {
        return NextResponse.json(
          { error: tokenVerification.error || 'Token de gestión inválido o caducado.' },
          { status: 401 }
        )
      }

      if (tokenVerification.payload.businessId !== business.id) {
        return NextResponse.json(
          { error: 'El token no corresponde a esta barbería.' },
          { status: 403 }
        )
      }

      appointmentId = tokenVerification.payload.appointmentId
    }

    // 2. Buscar la cita en la base de datos
    const appointment = await prisma.appointment.findFirst({
      where: {
        businessId: business.id,
        ...(appointmentId
          ? { id: appointmentId }
          : { reservationCode: reservationCode! }),
      },
      include: {
        client: true,
        barber: true,
        service: true,
        payment: true,
      },
    })

    if (!appointment) {
      return NextResponse.json(
        { error: 'No se encontró ninguna reserva activa con esos datos.' },
        { status: 404 }
      )
    }

    const businessTz = resolveBusinessTimeZone(business.page?.theme || DEFAULT_BUSINESS_TIMEZONE)
    const { formattedDate, formattedTime } = formatDateTimeLocalized(new Date(appointment.date), businessTz)
    const financials = resolveAppointmentFinancials(appointment)
    const depositConfig = parseBusinessDepositConfig(business)

    return NextResponse.json({
      success: true,
      appointment: {
        id: appointment.id,
        reservationCode: appointment.reservationCode,
        status: appointment.status,
        date: appointment.date,
        formattedDate,
        formattedTime,
        timeZone: businessTz,
        clientConfirmedAttendance: appointment.clientConfirmedAttendance,
        client: {
          name: appointment.client?.name || 'Cliente',
          phoneMasked: appointment.client?.phone
            ? appointment.client.phone.replace(/(\d{3})\d+(\d{4})/, '$1****$2')
            : null,
        },
        barber: {
          id: appointment.barber?.id,
          name: appointment.barber?.name || 'Cualquier profesional',
        },
        services: financials.services || [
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
          proofUrl: financials.proofUrl,
        },
        depositInstructions: business.depositInstructions,
      },
      business: {
        id: business.id,
        name: business.name,
        slug: business.slug,
        phone: business.phone,
        address: business.address,
        logo: business.logo,
        colors: {
          primary: business.page?.primaryColor || '#000000',
          secondary: business.page?.secondaryColor || '#ffffff',
          accent: business.page?.accentColor || '#d4af37',
        },
      },
    })
  } catch (err: any) {
    console.error('Error en GET /api/public/b/[slug]/appointment:', err)
    return NextResponse.json(
      { error: 'Error interno consultando la reserva.' },
      { status: 500 }
    )
  }
}

/**
 * POST /api/public/b/[slug]/appointment
 * Acciones directas de autogestión de reserva:
 * - CONFIRM_ATTENDANCE: Confirmar asistencia
 * - RESCHEDULE: Reprogramar cita
 * - CANCEL: Cancelar cita
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params
    const body = await request.json()
    const { action, reservationCode, token, newDate, newBarberId, reason } = body

    if (!action || (!reservationCode && !token)) {
      return NextResponse.json(
        { error: 'Datos insuficientes para procesar la acción.' },
        { status: 400 }
      )
    }

    const business = await prisma.business.findUnique({
      where: { slug },
      include: { page: true },
    })

    if (!business) {
      return NextResponse.json({ error: 'Negocio no encontrado.' }, { status: 404 })
    }

    // Validación estricta de autorización por token si está presente
    let verifiedAppointmentId: string | null = null
    if (token) {
      const v = verifyAppointmentManagementToken(token)
      if (!v.valid || !v.payload || v.payload.businessId !== business.id) {
        return NextResponse.json(
          { error: 'Token de gestión no válido o expirado.' },
          { status: 401 }
        )
      }
      verifiedAppointmentId = v.payload.appointmentId
    }

    const appointment = await prisma.appointment.findFirst({
      where: {
        businessId: business.id,
        ...(verifiedAppointmentId
          ? { id: verifiedAppointmentId }
          : { reservationCode }),
      },
      include: { client: true, barber: true, service: true },
    })

    if (!appointment) {
      return NextResponse.json({ error: 'Cita no encontrada.' }, { status: 404 })
    }

    // ACCIÓN 1: Confirmar asistencia
    if (action === 'CONFIRM_ATTENDANCE') {
      const updated = await prisma.appointment.update({
        where: { id: appointment.id },
        data: {
          clientConfirmedAttendance: true,
          confirmedViaWhatsAppAt: new Date(),
        },
      })
      return NextResponse.json({
        success: true,
        message: '¡Asistencia confirmada exitosamente! Te esperamos puntualmente.',
        appointment: updated,
      })
    }

    // ACCIÓN 2: Reprogramar cita
    if (action === 'RESCHEDULE') {
      if (!newDate) {
        return NextResponse.json(
          { error: 'Debe especificar la nueva fecha y hora para la reprogramación.' },
          { status: 400 }
        )
      }

      const businessTz = resolveBusinessTimeZone(business.page?.theme || DEFAULT_BUSINESS_TIMEZONE)
      const parsedNewDate = normalizeBookingDateInput(newDate, businessTz)

      const rescheduled = await rescheduleCentralizedBooking({
        appointmentId: appointment.id,
        businessId: business.id,
        newDate: parsedNewDate,
        newBarberId: newBarberId || appointment.barberId,
      })

      // Enviar notificación automática si WhatsApp está configurado
      WhatsAppService.sendAppointmentRescheduled(rescheduled.id, parsedNewDate).catch(() => {})

      return NextResponse.json({
        success: true,
        message: '¡Tu cita ha sido reprogramada con éxito!',
        appointment: rescheduled,
      })
    }

    // ACCIÓN 3: Cancelar cita
    if (action === 'CANCEL') {
      const financials = resolveAppointmentFinancials(appointment)
      const resolutionType = financials.isDepositApproved
        ? 'PENDING_RESOLUTION'
        : 'NO_PAYMENT_CANCEL'

      const cancelResult = await resolveAppointmentCancellation({
        appointmentId: appointment.id,
        businessId: business.id,
        resolutionType,
        reason: reason || 'Cancelada por el cliente desde el portal de autogestión web',
        verifiedByUserId: appointment.clientId || 'client_public_portal',
        verifiedByName: appointment.client?.name || 'Cliente Web',
      })

      // Enviar notificación automática de cancelación
      WhatsAppService.sendAppointmentCancellation(appointment.id).catch(() => {})

      return NextResponse.json({
        success: true,
        message: 'Tu cita ha sido cancelada correctamente.',
        appointment: cancelResult.appointment,
      })
    }

    return NextResponse.json({ error: 'Acción no soportada.' }, { status: 400 })
  } catch (err: any) {
    console.error('Error en POST /api/public/b/[slug]/appointment:', err)
    return NextResponse.json(
      { error: err.message || 'Error procesando la solicitud.' },
      { status: 500 }
    )
  }
}
