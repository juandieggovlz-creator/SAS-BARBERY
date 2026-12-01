import { NextResponse } from 'next/server'
import { getSession } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { rateLimit } from '@/lib/rate-limit'
import { WhatsAppService } from '@/lib/whatsapp/whatsapp-service'
import { MetaCloudProvider } from '@/lib/whatsapp/meta-provider'
import { safeDecryptToken } from '@/lib/crypto'
import { canUseWhatsApp } from '@/lib/commercial-permissions'

export async function POST(request: Request) {
  const session = await getSession()
  if (!session || !session.businessId || (session.role !== 'OWNER' && session.role !== 'SUPER_ADMIN')) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }

  // Verificación comercial del plan
  const allowedByPlan = await canUseWhatsApp(session.businessId)
  if (!allowedByPlan && session.role !== 'SUPER_ADMIN') {
    return NextResponse.json(
      {
        error: 'Tu plan comercial actual no incluye automatización de WhatsApp Business. Actualiza a Plan Profesional o Premium en Suscripción para enviar mensajes.'
      },
      { status: 403 }
    )
  }

  // Rate limit: máx 8 mensajes de prueba cada 10 minutos por negocio
  const limitCheck = rateLimit(`whatsapp-test:${session.businessId}`, { limit: 8, windowSeconds: 10 * 60 })
  if (!limitCheck.success) {
    return NextResponse.json(
      { error: `Has alcanzado el límite de pruebas de WhatsApp (8 por cada 10 min). Reintenta en ${Math.ceil(limitCheck.resetSeconds / 60)} minutos.` },
      { status: 429 }
    )
  }

  try {
    const body = await request.json().catch(() => ({}))
    const { to, text, mode: requestedMode } = body

    const integration = await prisma.whatsAppIntegration.findUnique({
      where: { businessId: session.businessId },
      include: { business: { select: { name: true, phone: true } } }
    })

    if (!integration || !integration.isEnabled || integration.provider !== 'META') {
      return NextResponse.json({ error: 'Integración de WhatsApp inactiva o no configurada en este negocio' }, { status: 400 })
    }

    if (!integration.metaPhoneNumberId || !integration.metaAccessToken) {
      return NextResponse.json({ error: 'Faltan credenciales de Meta Cloud API (Phone Number ID o Access Token)' }, { status: 400 })
    }

    const decryptedAccessToken = safeDecryptToken(integration.metaAccessToken)
    if (!decryptedAccessToken) {
      return NextResponse.json({ error: 'No se pudo descifrar el Access Token de Meta' }, { status: 500 })
    }

    const businessName = integration.business?.name || 'Barbería'
    let targetPhone = to || integration.phoneNumber || integration.business?.phone

    if (!targetPhone) {
      return NextResponse.json({ error: 'Debes ingresar un número de WhatsApp para recibir la prueba' }, { status: 400 })
    }

    const normalizedTo = WhatsAppService.normalizePhoneNumber(targetPhone)
    if (!normalizedTo) {
      return NextResponse.json({ error: 'El número de teléfono ingresado no es válido para WhatsApp (incluye código de país)' }, { status: 400 })
    }

    const isInside24h = await WhatsAppService.isWithin24HourWindow(session.businessId, normalizedTo)

    // Decidir el modo: si no se especifica o está fuera de 24h, preferir PLANTILLA OFICIAL aprobada
    const templatesData = (integration.metaTemplatesData as Record<string, { status?: string }>) || {}
    const isReminderV2Approved = templatesData['barberos_recordatorio_cita_v2']?.status === 'APPROVED'
    const isReminderV1Approved = templatesData['barberos_recordatorio_cita']?.status === 'APPROVED'
    const isConfirmationV2Approved = templatesData['barberos_confirmacion_reserva_v2']?.status === 'APPROVED'
    const isConfirmationV1Approved = templatesData['barberos_confirmacion_reserva']?.status === 'APPROVED'
    const isReminderApproved = isReminderV2Approved || isReminderV1Approved
    const isConfirmationApproved = isConfirmationV2Approved || isConfirmationV1Approved

    const mode = requestedMode || (isReminderApproved || isConfirmationApproved ? 'template' : 'text')

    let result: { success: boolean; messageId?: string; error?: string; rawResponse?: any }
    let sentMode: 'TEMPLATE' | 'TEXT' = 'TEXT'
    let sentBodyPreview = ''

    if (mode === 'template' && (isReminderApproved || isConfirmationApproved)) {
      sentMode = 'TEMPLATE'

      if (isReminderApproved) {
        const useV2 = isReminderV2Approved
        const tplName = useV2 ? 'barberos_recordatorio_cita_v2' : 'barberos_recordatorio_cita'
        sentBodyPreview = `[Plantilla Meta: ${tplName}] Recordatorio de prueba con botones interactivos para ${businessName}`
        result = await MetaCloudProvider.sendTemplateMessage({
          phoneNumberId: integration.metaPhoneNumberId,
          accessToken: decryptedAccessToken,
          to: normalizedTo,
          templateName: tplName,
          languageCode: 'es',
          components: useV2
            ? [
                {
                  type: 'body',
                  parameters: [
                    { type: 'text', text: 'Cliente de Prueba' },
                    { type: 'text', text: businessName },
                    { type: 'text', text: 'Hoy' },
                    { type: 'text', text: 'Hora actual' },
                    { type: 'text', text: 'Equipo BarberOS' },
                    { type: 'text', text: 'Prueba de Conexión' },
                    { type: 'text', text: 'TEST-001' }
                  ]
                },
                {
                  type: 'button',
                  sub_type: 'quick_reply',
                  index: 0,
                  parameters: [{ type: 'payload', payload: 'CONFIRM_TEST' }]
                },
                {
                  type: 'button',
                  sub_type: 'quick_reply',
                  index: 1,
                  parameters: [{ type: 'payload', payload: 'RESCHEDULE_TEST' }]
                },
                {
                  type: 'button',
                  sub_type: 'quick_reply',
                  index: 2,
                  parameters: [{ type: 'payload', payload: 'CANCEL_TEST' }]
                },
                {
                  type: 'button',
                  sub_type: 'url',
                  index: 3,
                  parameters: [{ type: 'text', text: 'reserva' }]
                }
              ]
            : [
                {
                  type: 'body',
                  parameters: [
                    { type: 'text', text: 'Cliente de Prueba' },
                    { type: 'text', text: businessName },
                    { type: 'text', text: 'Sede Principal' },
                    { type: 'text', text: 'Hoy' },
                    { type: 'text', text: 'Hora actual' },
                    { type: 'text', text: 'Equipo BarberOS' },
                    { type: 'text', text: 'Prueba de Conexión' },
                    { type: 'text', text: 'TEST-001' }
                  ]
                },
                {
                  type: 'button',
                  sub_type: 'quick_reply',
                  index: 0,
                  parameters: [{ type: 'payload', payload: 'CONFIRM_TEST' }]
                },
                {
                  type: 'button',
                  sub_type: 'quick_reply',
                  index: 1,
                  parameters: [{ type: 'payload', payload: 'RESCHEDULE_TEST' }]
                },
                {
                  type: 'button',
                  sub_type: 'quick_reply',
                  index: 2,
                  parameters: [{ type: 'payload', payload: 'CANCEL_TEST' }]
                }
              ]
        })
      } else {
        const useV2 = isConfirmationV2Approved
        const tplName = useV2 ? 'barberos_confirmacion_reserva_v2' : 'barberos_confirmacion_reserva'
        sentBodyPreview = `[Plantilla Meta: ${tplName}] Confirmación de prueba para ${businessName}`
        result = await MetaCloudProvider.sendTemplateMessage({
          phoneNumberId: integration.metaPhoneNumberId,
          accessToken: decryptedAccessToken,
          to: normalizedTo,
          templateName: tplName,
          languageCode: 'es',
          components: [
            {
              type: 'body',
              parameters: useV2
                ? [
                    { type: 'text', text: 'Cliente de Prueba' },
                    { type: 'text', text: businessName },
                    { type: 'text', text: 'Hoy' },
                    { type: 'text', text: 'Hora actual' },
                    { type: 'text', text: 'Equipo BarberOS' },
                    { type: 'text', text: 'Prueba de Reserva' },
                    { type: 'text', text: '$0 COP' },
                    { type: 'text', text: 'TEST-001' }
                  ]
                : [
                    { type: 'text', text: 'Cliente de Prueba' },
                    { type: 'text', text: businessName },
                    { type: 'text', text: 'Sede Principal' },
                    { type: 'text', text: 'Hoy' },
                    { type: 'text', text: 'Hora actual' },
                    { type: 'text', text: 'Equipo BarberOS' },
                    { type: 'text', text: 'Prueba de Reserva' },
                    { type: 'text', text: '$0 COP' },
                    { type: 'text', text: 'TEST-001' }
                  ]
            },
            {
              type: 'button',
              sub_type: 'url',
              index: 0,
              parameters: [{ type: 'text', text: integration.business?.name ? 'reserva' : 'cita' }]
            }
          ]
        })
      }
    } else {
      sentMode = 'TEXT'
      const testMessage = text || `💈 *Prueba de BarberOS WhatsApp*\n\n¡Felicidades! La conexión de WhatsApp está activa y respondiendo correctamente en *${businessName}*.\n\n⏰ Fecha: ${new Date().toLocaleDateString('es-CO')} ${new Date().toLocaleTimeString('es-CO')}`
      sentBodyPreview = testMessage

      result = await MetaCloudProvider.sendTextMessage({
        phoneNumberId: integration.metaPhoneNumberId,
        accessToken: decryptedAccessToken,
        to: normalizedTo,
        text: testMessage
      })
    }

    // Registrar en auditoría de mensajería
    await prisma.whatsAppMessageLog.create({
      data: {
        businessId: session.businessId,
        integrationId: integration.id,
        direction: 'OUTBOUND',
        status: result.success ? 'SENT' : 'FAILED',
        provider: 'META',
        from: integration.phoneNumber || 'BARBEROS',
        to: normalizedTo,
        messageBody: sentBodyPreview,
        errorDetails: result.error || null,
        sentAt: result.success ? new Date() : null,
        rawPayload: {
          tag: 'MANUAL_TEST',
          mode: sentMode,
          metaMessageId: result.messageId || null,
          isInside24h,
          ...(result.rawResponse ? { raw: result.rawResponse } : {})
        }
      }
    })

    if (!result.success) {
      return NextResponse.json({
        success: false,
        error: result.error || 'Meta rechazó la solicitud de envío'
      }, { status: 400 })
    }

    return NextResponse.json({
      success: true,
      messageId: result.messageId,
      mode: sentMode,
      isInside24h,
      status: 'ACCEPTED_BY_META',
      message: sentMode === 'TEMPLATE'
        ? 'Plantilla oficial aceptada por Meta para entrega inmediata ✨. Puedes ver el estado de entrega en tiempo real en el Historial de Auditoría.'
        : isInside24h
        ? 'Mensaje de texto aceptado por Meta dentro de la ventana de 24 horas ✨'
        : 'Mensaje de texto aceptado por Meta. Recuerda que para texto libre, si el destinatario no ha escrito en las últimas 24 horas, Meta podría cancelar la entrega por sus políticas de ventana.'
    })
  } catch (err: unknown) {
    console.error('Error en prueba de WhatsApp:', err)
    return NextResponse.json({ error: 'Error interno al enviar mensaje de prueba' }, { status: 500 })
  }
}
