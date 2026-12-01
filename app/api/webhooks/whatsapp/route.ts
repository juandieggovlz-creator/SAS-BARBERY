import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { WhatsAppConversationEngine } from '@/lib/whatsapp/conversation-engine'
import { MetaCloudProvider } from '@/lib/whatsapp/meta-provider'
import { canUseWhatsApp } from '@/lib/commercial-permissions'
import crypto from 'crypto'

export const dynamic = 'force-dynamic'

/**
 * GET: Verificación de Webhook para Meta Cloud API (Facebook Developers)
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const mode = searchParams.get('hub.mode')
    const token = searchParams.get('hub.verify_token')
    const challenge = searchParams.get('hub.challenge')
    const businessId = searchParams.get('businessId')

    const defaultVerifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN

    // Si se accede directamente desde el navegador o monitor de salud
    if (!mode && !token && !challenge) {
      return NextResponse.json({
        status: 'online',
        service: 'BarberOS WhatsApp Webhook Engine (Meta v22.0)',
        coexistenceSupported: true,
        message: 'El Webhook está activo y listo para recibir eventos de Meta WhatsApp Business Platform.',
        timestamp: new Date().toISOString()
      }, { status: 200 })
    }

    let isValid = Boolean(defaultVerifyToken && mode === 'subscribe' && token === defaultVerifyToken)

    if (!isValid && mode === 'subscribe' && token) {
      if (businessId) {
        const customMatch = await prisma.whatsAppIntegration.findFirst({
          where: { businessId, metaWebhookSecret: token }
        })
        if (customMatch) isValid = true
      } else {
        const customMatch = await prisma.whatsAppIntegration.findFirst({
          where: { metaWebhookSecret: token }
        })
        if (customMatch) isValid = true
      }
    }

    if (isValid && challenge) {
      console.log('[Meta Webhook] Verificado exitosamente con challenge de Meta')
      return new Response(challenge, {
        status: 200,
        headers: { 'Content-Type': 'text/plain' }
      })
    }

    console.warn('[Meta Webhook] Intento de verificación fallido. Token recibido:', token)
    return new Response('Token de verificación inválido', { status: 403 })
  } catch (err: unknown) {
    console.error('Error en webhook GET WhatsApp:', err)
    return new Response('Error interno', { status: 500 })
  }
}

/**
 * POST: Recepción de eventos, mensajes y coexistencia (Meta Cloud API v22.0)
 */
export async function POST(request: Request) {
  try {
    const rawBody = await request.text()
    const metaSignature = request.headers.get('x-hub-signature-256')
    const metaAppSecret = process.env.META_APP_SECRET

    let body: any
    try {
      body = JSON.parse(rawBody)
    } catch {
      return NextResponse.json({ error: 'Payload JSON inválido' }, { status: 400 })
    }

    // ── Validación de Firma Criptográfica HMAC SHA-256
    if (body.object === 'whatsapp_business_account') {
      if (metaSignature) {
        let isHmacValid = false

        if (metaAppSecret) {
          const hmac = crypto.createHmac('sha256', metaAppSecret)
          hmac.update(rawBody)
          const expectedSignature = `sha256=${hmac.digest('hex')}`
          if (metaSignature === expectedSignature) {
            isHmacValid = true
          }
        }

        // Multitenant fallback: verificar con secrets de integraciones conectadas si no coincide el global
        if (!isHmacValid) {
          const tenantIntegrations = await prisma.whatsAppIntegration.findMany({
            where: { isEnabled: true, metaAppSecret: { not: null } },
            select: { metaAppSecret: true }
          })
          for (const it of tenantIntegrations) {
            if (it.metaAppSecret) {
              const hmac = crypto.createHmac('sha256', it.metaAppSecret)
              hmac.update(rawBody)
              if (metaSignature === `sha256=${hmac.digest('hex')}`) {
                isHmacValid = true
                break
              }
            }
          }
        }

        if (!isHmacValid && metaAppSecret) {
          console.warn('[Meta Webhook] Firma HMAC inválida — no coincide con claves registradas')
          return NextResponse.json({ error: 'Firma HMAC inválida' }, { status: 401 })
        }
      } else {
        console.warn('[Meta Webhook] Cabecera x-hub-signature-256 no presente')
      }

      // Procesar entradas del webhook
      const entries = body.entry || []
      for (const entry of entries) {
        const changes = entry.changes || []
        for (const change of changes) {
          const value = change.value || {}
          const phoneNumberId = value.metadata?.phone_number_id
          const displayPhoneNumber = value.metadata?.display_phone_number

          // ── A. Eventos de Estado de Plantillas de Meta (message_template_status_update) ──
          if (change.field === 'message_template_status_update' || value.event) {
            const templateId = value.message_template_id
            const templateName = value.message_template_name
            const eventStatus = value.event // 'APPROVED' | 'REJECTED' | 'PAUSED' | 'DISABLED'
            const reason = value.reason || null
            const wabaId = entry.id

            console.log(`[Meta Webhook] Actualización de plantilla: ${templateName} -> ${eventStatus} (WABA: ${wabaId})`)

            if (wabaId && templateName) {
              try {
                const affectedIntegrations = await prisma.whatsAppIntegration.findMany({
                  where: { metaWabaId: wabaId }
                })

                for (const integ of affectedIntegrations) {
                  const currentData = (integ.metaTemplatesData as Record<string, any>) || {}
                  currentData[templateName] = {
                    ...(currentData[templateName] || {}),
                    id: templateId || currentData[templateName]?.id,
                    name: templateName,
                    status: eventStatus,
                    rejectedReason: reason,
                    lastUpdated: new Date().toISOString()
                  }

                  await prisma.whatsAppIntegration.update({
                    where: { id: integ.id },
                    data: {
                      metaTemplatesData: currentData,
                      templatesLastSyncedAt: new Date()
                    }
                  })
                }
              } catch (tplErr) {
                console.error('[Meta Webhook] Error actualizando estado de plantilla:', tplErr)
              }
            }
            continue
          }

          // ── B. Manejo de Estados de Mensaje (Statuses: sent, delivered, read, failed) ──
          if (value.statuses && Array.isArray(value.statuses)) {
            for (const status of value.statuses) {
              const metaMsgId = status.id
              const newStatus = status.status // 'sent' | 'delivered' | 'read' | 'failed'
              const recipientId = status.recipient_id

              if (metaMsgId) {
                let mappedStatus: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | null = null
                if (newStatus === 'sent') mappedStatus = 'SENT'
                else if (newStatus === 'delivered') mappedStatus = 'DELIVERED'
                else if (newStatus === 'read') mappedStatus = 'READ'
                else if (newStatus === 'failed') mappedStatus = 'FAILED'

                if (mappedStatus) {
                  try {
                    // 1. Localizar el mensaje exacto mediante su wamid en rawPayload
                    let targetLog = await prisma.whatsAppMessageLog.findFirst({
                      where: {
                        rawPayload: {
                          path: ['metaMessageId'],
                          equals: metaMsgId
                        }
                      }
                    })

                    // Fallback 1: Buscar en raw.messages[0].id
                    if (!targetLog) {
                      targetLog = await prisma.whatsAppMessageLog.findFirst({
                        where: {
                          rawPayload: {
                            path: ['raw', 'messages', '0', 'id'],
                            equals: metaMsgId
                          }
                        }
                      })
                    }

                    // Fallback 2: Buscar el último mensaje saliente al destinatario
                    if (!targetLog && recipientId) {
                      const cleanRecipient = recipientId.replace(/\D/g, '')
                      targetLog = await prisma.whatsAppMessageLog.findFirst({
                        where: {
                          to: { contains: cleanRecipient },
                          direction: 'OUTBOUND',
                          createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) }
                        },
                        orderBy: { createdAt: 'desc' }
                      })
                    }

                    if (targetLog) {
                      const existingPayload = (targetLog.rawPayload as Record<string, any>) || {}

                      if (mappedStatus === 'FAILED') {
                        const firstError = status.errors?.[0]
                        const errorMsg = firstError
                          ? MetaCloudProvider.formatMetaError(firstError)
                          : 'Meta reportó fallo en la entrega en el dispositivo de destino'

                        console.warn(`[Meta Webhook] Mensaje ${metaMsgId} marcado como FAILED:`, errorMsg)

                        await prisma.whatsAppMessageLog.update({
                          where: { id: targetLog.id },
                          data: {
                            status: 'FAILED',
                            errorDetails: errorMsg,
                            rawPayload: {
                              ...existingPayload,
                              metaMessageId: metaMsgId,
                              metaStatusEvent: status,
                              metaError: firstError || null
                            }
                          }
                        })
                      } else {
                        // Jerarquía de estados: PENDING (0) -> SENT (1) -> DELIVERED (2) -> READ (3)
                        const statusWeights: Record<string, number> = {
                          PENDING: 0,
                          SENT: 1,
                          DELIVERED: 2,
                          READ: 3,
                          FAILED: 0 // Si antes falló y ahora llega confirmación, se permite actualizar
                        }

                        const currentWeight = statusWeights[targetLog.status] ?? 0
                        const newWeight = statusWeights[mappedStatus] ?? 0

                        if (newWeight >= currentWeight || targetLog.status === 'FAILED') {
                          await prisma.whatsAppMessageLog.update({
                            where: { id: targetLog.id },
                            data: {
                              status: mappedStatus,
                              errorDetails: mappedStatus === 'DELIVERED' || mappedStatus === 'READ' ? null : targetLog.errorDetails,
                              rawPayload: {
                                ...existingPayload,
                                metaMessageId: metaMsgId,
                                metaStatusEvent: status
                              }
                            }
                          })
                        }
                      }
                    } else {
                      console.log(`[Meta Webhook] Mensaje de estado recibido para wamid no encontrado localmente: ${metaMsgId} (${newStatus})`)
                    }
                  } catch (statusErr) {
                    console.warn('[Meta Webhook] Error al actualizar estado de entrega:', statusErr)
                  }
                }
              }
            }
          }

          // ── C. Manejo de Coexistencia: Respuestas directas del barbero desde la app móvil (Echoes) ──
          const echoes = value.message_echoes || []
          if (echoes.length > 0 && phoneNumberId) {
            const integration = await prisma.whatsAppIntegration.findFirst({
              where: { metaPhoneNumberId: phoneNumberId }
            })

            if (integration) {
              for (const echo of echoes) {
                const customerPhone = String(echo.to || '').replace(/\D/g, '')
                if (customerPhone) {
                  console.log(`[Meta Coexistence] Barbero respondió manualmente en móvil a ${customerPhone}. Pausando bot.`)
                  await prisma.whatsAppConversation.upsert({
                    where: {
                      businessId_customerPhone: {
                        businessId: integration.businessId,
                        customerPhone
                      }
                    },
                    update: {
                      isBotActive: false,
                      isHumanAgent: true,
                      state: 'HUMAN_AGENT',
                      lastActivityAt: new Date()
                    },
                    create: {
                      businessId: integration.businessId,
                      customerPhone,
                      isBotActive: false,
                      isHumanAgent: true,
                      state: 'HUMAN_AGENT',
                      lastActivityAt: new Date()
                    }
                  })
                }
              }
            }
          }

          // ── D. Manejo de Mensajes Entrantes de Clientes (Botones, Opt-Out y Texto) ──
          if (value.messages && Array.isArray(value.messages) && value.messages.length > 0 && phoneNumberId) {
            const integration = await prisma.whatsAppIntegration.findFirst({
              where: { metaPhoneNumberId: phoneNumberId },
              include: { business: true }
            })

            if (integration && integration.isEnabled) {
              const allowedByPlan = await canUseWhatsApp(integration.businessId)

              for (const message of value.messages) {
                const from = message.from // Número del cliente
                const cleanFrom = from ? from.replace(/\D/g, '') : ''

                const interactiveType: 'button_reply' | 'list_reply' | 'template_button' | null =
                  message.interactive?.type === 'button_reply'
                    ? 'button_reply'
                    : message.interactive?.type === 'list_reply'
                      ? 'list_reply'
                      : message.button
                        ? 'template_button'
                        : null

                const interactiveId: string =
                  message.interactive?.button_reply?.id ||
                  message.interactive?.list_reply?.id ||
                  message.button?.payload ||
                  ''

                const interactiveTitle: string =
                  message.interactive?.button_reply?.title ||
                  message.interactive?.list_reply?.title ||
                  message.button?.text ||
                  ''

                const interactiveDescription: string =
                  message.interactive?.list_reply?.description || ''

                const buttonPayload = interactiveId
                const buttonText = interactiveTitle
                const messageText = message.text?.body || interactiveTitle || ''
                const messageId = message.id
                const senderName = value.contacts?.[0]?.profile?.name

                const tenantApptScope = integration.business.companyId
                  ? { business: { companyId: integration.business.companyId } }
                  : { businessId: integration.businessId }

                // Si es un echo donde el remitente es el propio número de la barbería
                const cleanPhone = displayPhoneNumber ? displayPhoneNumber.replace(/\D/g, '') : null
                if (cleanPhone && cleanFrom === cleanPhone) {
                  const recipient = message.recipient_id ? String(message.recipient_id).replace(/\D/g, '') : ''
                  if (recipient) {
                    await prisma.whatsAppConversation.upsert({
                      where: {
                        businessId_customerPhone: {
                          businessId: integration.businessId,
                          customerPhone: recipient
                        }
                      },
                      update: {
                        isBotActive: false,
                        isHumanAgent: true,
                        state: 'HUMAN_AGENT',
                        lastActivityAt: new Date()
                      },
                      create: {
                        businessId: integration.businessId,
                        customerPhone: recipient,
                        isBotActive: false,
                        isHumanAgent: true,
                        state: 'HUMAN_AGENT',
                        lastActivityAt: new Date()
                      }
                    })
                  }
                  continue
                }

                if (!cleanFrom) continue

                // 1. Registrar mensaje entrante en la auditoría del negocio
                try {
                  await prisma.whatsAppMessageLog.create({
                    data: {
                      businessId: integration.businessId,
                      integrationId: integration.id,
                      direction: 'INBOUND',
                      status: 'DELIVERED',
                      provider: 'META',
                      from: cleanFrom,
                      to: integration.phoneNumber || displayPhoneNumber || 'BARBEROS',
                      messageBody:
                        message.text?.body ||
                        (interactiveType === 'list_reply'
                          ? `[Lista: ${interactiveTitle} (${interactiveId})]`
                          : interactiveType
                            ? `[Botón: ${interactiveTitle} (${interactiveId})]`
                            : '[Mensaje interactivo de cliente]'),
                      sentAt: new Date(),
                      rawPayload: {
                        metaMessageId: messageId,
                        senderName,
                        messageType: message.type,
                        interactiveType,
                        interactiveId: interactiveId || null,
                        interactiveTitle: interactiveTitle || null,
                        interactiveDescription: interactiveDescription || null,
                        buttonPayload: buttonPayload || null,
                        raw: message
                      }
                    }
                  })
                } catch (logErr) {
                  console.warn('[Meta Webhook] Error registrando mensaje entrante en whatsAppMessageLog:', logErr)
                }

                // 2. Refrescar la ventana de 24 horas del cliente
                await prisma.whatsAppConversation.upsert({
                  where: {
                    businessId_customerPhone: {
                      businessId: integration.businessId,
                      customerPhone: cleanFrom
                    }
                  },
                  update: {
                    lastActivityAt: new Date(),
                    lastCustomerMessageAt: new Date()
                  },
                  create: {
                    businessId: integration.businessId,
                    customerPhone: cleanFrom,
                    lastActivityAt: new Date(),
                    lastCustomerMessageAt: new Date()
                  }
                })

                // 2. Control de Consentimiento y Opt-Out (STOP / BAJA / ALTA)
                const upperText = (messageText || '').trim().toUpperCase()
                const optOutKeywords = ['STOP', 'BAJA', 'CANCELAR MENSAJES', 'DEJAR DE RECIBIR MENSAJES', 'NO MAS MENSAJES', 'DESUSCRIBIR']
                const optInKeywords = ['ALTA', 'ACTIVAR', 'REANUDAR MENSAJES', 'START']

                if (optOutKeywords.includes(upperText)) {
                  await prisma.client.updateMany({
                    where: {
                      businessId: integration.businessId,
                      phone: { contains: cleanFrom.slice(-10) }
                    },
                    data: {
                      whatsappConsent: false,
                      whatsappOptOutAt: new Date()
                    }
                  })

                  const { WhatsAppService } = await import('@/lib/whatsapp/whatsapp-service')
                  await WhatsAppService.sendDirectMessage({
                    businessId: integration.businessId,
                    to: cleanFrom,
                    text: `Has sido dado de baja de las notificaciones automáticas por WhatsApp de *${integration.business.name}*. No recibirás más recordatorios de citas. Para reactivar las notificaciones en cualquier momento, responde con la palabra *ALTA*.`,
                    tag: 'OPT_OUT_CONFIRMATION'
                  })
                  continue
                }

                if (optInKeywords.includes(upperText)) {
                  await prisma.client.updateMany({
                    where: {
                      businessId: integration.businessId,
                      phone: { contains: cleanFrom.slice(-10) }
                    },
                    data: {
                      whatsappConsent: true,
                      whatsappOptOutAt: null
                    }
                  })

                  const { WhatsAppService } = await import('@/lib/whatsapp/whatsapp-service')
                  await WhatsAppService.sendDirectMessage({
                    businessId: integration.businessId,
                    to: cleanFrom,
                    text: `✅ ¡Perfecto! Has reactivado las notificaciones por WhatsApp de *${integration.business.name}*. Volverás a recibir confirmaciones y recordatorios de tus citas.`,
                    tag: 'OPT_IN_CONFIRMATION'
                  })
                  continue
                }

                // 3. Control de Confirmación de Cancelación Pendiente (Segundo Paso Obligatorio)
                const conversationRecord = await prisma.whatsAppConversation.findUnique({
                  where: {
                    businessId_customerPhone: {
                      businessId: integration.businessId,
                      customerPhone: cleanFrom
                    }
                  }
                })

                const convMetadata = (conversationRecord?.metadata as Record<string, any>) || {}
                const pendingCancelApptId = convMetadata?.pendingCancelAppointmentId

                if (pendingCancelApptId) {
                  const { WhatsAppService } = await import('@/lib/whatsapp/whatsapp-service')
                  const { getPublicPageUrl } = await import('@/lib/url')
                  const bookingUrl = getPublicPageUrl(integration.business.slug)

                  if (
                    buttonPayload === `CONFIRM_CANCEL_${pendingCancelApptId}` ||
                    upperText === 'CONFIRMAR CANCELAR' ||
                    upperText === 'SI CANCELAR' ||
                    upperText === 'SÍ CANCELAR'
                  ) {
                    const apptToCancel = await prisma.appointment.findFirst({
                      where: { id: pendingCancelApptId, ...tenantApptScope },
                      include: { client: true, barber: true, service: true, business: true }
                    })

                    if (apptToCancel) {
                      if (apptToCancel.status === 'CANCELLED') {
                        await WhatsAppService.sendDirectMessage({
                          businessId: integration.businessId,
                          to: cleanFrom,
                          text: `ℹ️ Esta cita ya se encuentra cancelada.`,
                          appointmentId: apptToCancel.id,
                          tag: 'BUTTON_ALREADY_CANCELLED'
                        })
                      } else if (apptToCancel.status === 'COMPLETED' || new Date(apptToCancel.date).getTime() < Date.now()) {
                        await WhatsAppService.sendDirectMessage({
                          businessId: integration.businessId,
                          to: cleanFrom,
                          text: `ℹ️ Esta cita ya pasó o fue completada. No es posible cancelarla.`,
                          appointmentId: apptToCancel.id,
                          tag: 'CANCEL_REJECTED_PAST_OR_COMPLETED'
                        })
                      } else {
                        const { resolveAppointmentCancellation } = await import('@/lib/booking/booking-engine')
                        const { resolveAppointmentFinancials } = await import('@/lib/booking/booking-metadata')
                        const cancelFin = resolveAppointmentFinancials(apptToCancel)

                        await resolveAppointmentCancellation({
                          appointmentId: apptToCancel.id,
                          businessId: apptToCancel.businessId,
                          resolutionType: cancelFin.isDepositApproved
                            ? 'PENDING_RESOLUTION'
                            : 'NO_PAYMENT_CANCEL',
                          reason: 'Cancelada por el cliente mediante botón interactivo de WhatsApp',
                          verifiedByUserId: apptToCancel.clientId || 'client_whatsapp_button',
                          verifiedByName: apptToCancel.client?.name || 'Cliente WhatsApp',
                        })

                        try {
                          const { dispatchAppointmentNotification } = await import('@/lib/push-dispatcher')
                          await dispatchAppointmentNotification({
                            eventType: 'APPOINTMENT_CANCELLED',
                            appointmentId: apptToCancel.id,
                            businessId: apptToCancel.businessId,
                            barberId: apptToCancel.barberId,
                            clientName: apptToCancel.client?.name,
                            serviceName: cancelFin.serviceNamesJoined || apptToCancel.service?.name
                          })
                        } catch {
                          // Sin suscripciones push activas
                        }

                        const cancelNotifyRes = await WhatsAppService.sendAppointmentCancellation(apptToCancel.id)
                        if (!cancelNotifyRes.success || cancelNotifyRes.messageId === 'skipped_by_owner_toggle') {
                          const branchBookingUrl = getPublicPageUrl(apptToCancel.business?.slug || integration.business.slug)
                          await WhatsAppService.sendInteractiveMessage({
                            businessId: integration.businessId,
                            to: cleanFrom,
                            appointmentId: apptToCancel.id,
                            tag: 'BUTTON_CANCEL_CONFIRMED',
                            interactive: {
                              type: 'button',
                              bodyText: `❌ Tu cita (${apptToCancel.reservationCode}) con *${apptToCancel.barber?.name || 'tu barbero'}* ha sido cancelada exitosamente.\n\n🔗 Si deseas agendar en otro momento:\n${branchBookingUrl}`,
                              buttons: [
                                { id: 'MENU_BOOK', title: '📅 Nueva reserva' },
                                { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' }
                              ]
                            }
                          })
                        }
                      }
                    }

                    // Limpiar estado pendiente de cancelación
                    const { pendingCancelAppointmentId: _, ...restMeta } = convMetadata
                    if (conversationRecord) {
                      await prisma.whatsAppConversation.update({
                        where: { id: conversationRecord.id },
                        data: { metadata: restMeta }
                      })
                    }
                    continue
                  } else if (
                    buttonPayload === `ABORT_CANCEL_${pendingCancelApptId}` ||
                    upperText === 'NO' ||
                    upperText === 'CANCELAR NO' ||
                    upperText === 'MANTENER'
                  ) {
                    const { pendingCancelAppointmentId: _, ...restMeta } = convMetadata
                    if (conversationRecord) {
                      await prisma.whatsAppConversation.update({
                        where: { id: conversationRecord.id },
                        data: { metadata: restMeta }
                      })
                    }

                    await WhatsAppService.sendInteractiveMessage({
                      businessId: integration.businessId,
                      to: cleanFrom,
                      tag: 'CANCEL_ABORTED',
                      interactive: {
                        type: 'button',
                        bodyText: `✅ Entendido. Tu cita se mantiene programada sin cambios. ¡Te esperamos puntualmente en *${integration.business.name}*!`,
                        buttons: [
                          { id: 'MENU_MY_APPTS', title: '📋 Mis citas' },
                          { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' }
                        ]
                      }
                    })
                    continue
                  }
                }

                // 4. Procesamiento de Clics en Botones Nativos de Plantillas Oficiales
                if (buttonPayload) {
                  const { WhatsAppService } = await import('@/lib/whatsapp/whatsapp-service')
                  const { getPublicPageUrl } = await import('@/lib/url')
                  const bookingUrl = getPublicPageUrl(integration.business.slug)

                  // Manejo de botones en mensajes de prueba de conexión
                  if (buttonPayload === 'CONFIRM_TEST') {
                    await WhatsAppService.sendDirectMessage({
                      businessId: integration.businessId,
                      to: cleanFrom,
                      text: `✅ ¡Confirmación recibida exitosamente! La prueba de botones interactivos de WhatsApp para *${integration.business.name}* está funcionando al 100%.`,
                      tag: 'BUTTON_TEST_CONFIRM'
                    })
                    continue
                  }
                  if (buttonPayload === 'RESCHEDULE_TEST') {
                    await WhatsAppService.sendDirectMessage({
                      businessId: integration.businessId,
                      to: cleanFrom,
                      text: `🔄 ¡Solicitud de reprogramación recibida! El botón interactivo de WhatsApp está funcionando correctamente en *${integration.business.name}*.`,
                      tag: 'BUTTON_TEST_RESCHEDULE'
                    })
                    continue
                  }
                  if (buttonPayload === 'CANCEL_TEST') {
                    await WhatsAppService.sendDirectMessage({
                      businessId: integration.businessId,
                      to: cleanFrom,
                      text: `❌ ¡Solicitud de cancelación recibida! El botón interactivo de WhatsApp está funcionando correctamente en *${integration.business.name}*.`,
                      tag: 'BUTTON_TEST_CANCEL'
                    })
                    continue
                  }

                  // A) Botón de plantilla: "Sí, asistiré"
                  if (buttonPayload.startsWith('CONFIRM_') && !buttonPayload.startsWith('CONFIRM_CANCEL_')) {
                    const appointmentId = buttonPayload.replace('CONFIRM_', '').trim()
                    const appt = await prisma.appointment.findFirst({
                      where: {
                        id: appointmentId,
                        ...tenantApptScope
                      },
                      include: { client: true, barber: true, service: true, business: true }
                    })

                    if (appt) {
                      const nowMs = Date.now()
                      const apptDateMs = new Date(appt.date).getTime()

                      if (appt.status === 'COMPLETED') {
                        await WhatsAppService.sendDirectMessage({
                          businessId: integration.businessId,
                          to: cleanFrom,
                          text: `ℹ️ Esta cita ya figura como completada y finalizada.`,
                          appointmentId: appt.id,
                          tag: 'BUTTON_CONFIRM_ALREADY_COMPLETED'
                        })
                      } else if (apptDateMs < nowMs) {
                        await WhatsAppService.sendDirectMessage({
                          businessId: integration.businessId,
                          to: cleanFrom,
                          text: `ℹ️ El horario programado para esta cita ya pasó. No es posible modificar su estado.`,
                          appointmentId: appt.id,
                          tag: 'BUTTON_CONFIRM_EXPIRED_DATE'
                        })
                      } else if (appt.status === 'CANCELLED') {
                        await WhatsAppService.sendInteractiveMessage({
                          businessId: integration.businessId,
                          to: cleanFrom,
                          appointmentId: appt.id,
                          tag: 'BUTTON_CONFIRM_ALREADY_CANCELLED',
                          interactive: {
                            type: 'button',
                            bodyText: `ℹ️ Esta cita fue cancelada previamente y no puede ser confirmada.\n\n🔗 Agenda web:\n${bookingUrl}`,
                            buttons: [
                              { id: 'MENU_BOOK', title: '📅 Nueva reserva' },
                              { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' }
                            ]
                          }
                        })
                      } else if (appt.clientConfirmedAttendance) {
                        await WhatsAppService.sendDirectMessage({
                          businessId: integration.businessId,
                          to: cleanFrom,
                          text: `ℹ️ Tu asistencia a esta cita ya se encuentra confirmada. ¡Te esperamos!`,
                          appointmentId: appt.id,
                          tag: 'BUTTON_ALREADY_CONFIRMED'
                        })
                      } else {
                        // Confirmar asistencia de forma centralizada e idempotente (respetando anticipo obligatorio)
                        const { confirmAppointmentAttendance, BookingEngineError } = await import(
                          '@/lib/booking/booking-engine'
                        )
                        try {
                          const attendanceRes = await confirmAppointmentAttendance({
                            appointmentId: appt.id,
                            businessId: appt.businessId,
                            source: 'WHATSAPP',
                          })

                          if (attendanceRes.alreadyConfirmed) {
                            await WhatsAppService.sendDirectMessage({
                              businessId: integration.businessId,
                              to: cleanFrom,
                              text: `ℹ️ Tu asistencia a esta cita ya se encuentra confirmada. ¡Te esperamos!`,
                              appointmentId: appt.id,
                              tag: 'BUTTON_ALREADY_CONFIRMED',
                            })
                          } else {
                            const { formattedDate, formattedTime } = WhatsAppService.formatDateTime(
                              new Date(appt.date),
                              appt.business?.timezone
                            )
                            await WhatsAppService.sendInteractiveMessage({
                              businessId: integration.businessId,
                              to: cleanFrom,
                              appointmentId: appt.id,
                              tag: 'BUTTON_CONFIRM_ATTENDANCE',
                              interactive: {
                                type: 'button',
                                bodyText: `✅ ¡Excelente, *${appt.client?.name || 'Cliente'}*! Tu asistencia a la cita del *${formattedDate}* a las *${formattedTime}* con *${appt.barber?.name || 'tu barbero'}* ha sido confirmada con éxito. 💈✂️\n\n¡Te esperamos puntualmente en *${appt.business?.name || integration.business.name}*!`,
                                buttons: [
                                  { id: 'MENU_MY_APPTS', title: '📋 Mis citas' },
                                  { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' },
                                ],
                              },
                            })
                          }
                        } catch (confirmErr: unknown) {
                          const msg =
                            confirmErr instanceof BookingEngineError
                              ? confirmErr.message
                              : 'No es posible confirmar asistencia para esta cita en este momento.'
                          await WhatsAppService.sendDirectMessage({
                            businessId: integration.businessId,
                            to: cleanFrom,
                            text: `ℹ️ ${msg}`,
                            appointmentId: appt.id,
                            tag: 'BUTTON_CONFIRM_BLOCKED',
                          })
                        }
                      }
                    }
                    continue
                  }

                  // B) Botón de plantilla: "Reprogramar cita" -> Inicia flujo interactivo de nueva fecha/hora
                  if (buttonPayload.startsWith('RESCHEDULE_')) {
                    const appointmentId = buttonPayload.replace('RESCHEDULE_', '').trim()
                    const appt = await prisma.appointment.findFirst({
                      where: { id: appointmentId, ...tenantApptScope },
                      include: { business: true }
                    })

                    if (appt && appt.status === 'CANCELLED') {
                      await WhatsAppService.sendInteractiveMessage({
                        businessId: integration.businessId,
                        to: cleanFrom,
                        appointmentId,
                        tag: 'RESCHEDULE_ON_CANCELLED',
                        interactive: {
                          type: 'button',
                          bodyText: `ℹ️ Esta cita se encuentra cancelada. Puedes agendar un nuevo horario aquí mismo o en nuestra web:\n${bookingUrl}`,
                          buttons: [
                            { id: 'MENU_BOOK', title: '📅 Nueva reserva' },
                            { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' }
                          ]
                        }
                      })
                    } else if (appt && appt.status === 'COMPLETED') {
                      await WhatsAppService.sendInteractiveMessage({
                        businessId: integration.businessId,
                        to: cleanFrom,
                        appointmentId,
                        tag: 'RESCHEDULE_ON_COMPLETED',
                        interactive: {
                          type: 'button',
                          bodyText: `ℹ️ Esta cita ya fue completada. ¿Deseas agendar tu próximo servicio?\n🔗 ${bookingUrl}`,
                          buttons: [
                            { id: 'MENU_BOOK', title: '📅 Nueva reserva' },
                            { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' }
                          ]
                        }
                      })
                    } else if (appt && allowedByPlan && integration.botEnabled) {
                      await WhatsAppConversationEngine.startInteractiveReschedule({
                        businessId: integration.businessId,
                        customerPhone: cleanFrom,
                        appointmentId: appt.id
                      })
                    } else {
                      await WhatsAppService.sendDirectMessage({
                        businessId: integration.businessId,
                        to: cleanFrom,
                        text: `🔄 Con gusto te ayudamos a reprogramar tu cita. Elige tu nuevo horario directamente en nuestra agenda digital:\n${bookingUrl}`,
                        appointmentId,
                        tag: 'BUTTON_RESCHEDULE_REQUEST'
                      })
                    }
                    continue
                  }

                  // C) Botón de plantilla: "Cancelar cita" -> Confirmación obligatoria en 2 pasos con botones nativos
                  if (buttonPayload.startsWith('CANCEL_')) {
                    const appointmentId = buttonPayload.replace('CANCEL_', '').trim()
                    const appt = await prisma.appointment.findFirst({
                      where: {
                        id: appointmentId,
                        ...tenantApptScope
                      },
                      include: { client: true, barber: true, business: true }
                    })

                    if (appt) {
                      const nowMs = Date.now()
                      const apptDateMs = new Date(appt.date).getTime()

                      if (appt.status === 'CANCELLED') {
                        await WhatsAppService.sendDirectMessage({
                          businessId: integration.businessId,
                          to: cleanFrom,
                          text: `ℹ️ Tu cita ya se encuentra cancelada.`,
                          appointmentId: appt.id,
                          tag: 'BUTTON_ALREADY_CANCELLED'
                        })
                      } else if (appt.status === 'COMPLETED') {
                        await WhatsAppService.sendDirectMessage({
                          businessId: integration.businessId,
                          to: cleanFrom,
                          text: `ℹ️ Esta cita ya figura como completada y no puede ser cancelada.`,
                          appointmentId: appt.id,
                          tag: 'CANCEL_REJECTED_COMPLETED'
                        })
                      } else if (apptDateMs < nowMs) {
                        await WhatsAppService.sendDirectMessage({
                          businessId: integration.businessId,
                          to: cleanFrom,
                          text: `ℹ️ El horario de esta cita ya pasó y no puede ser modificada.`,
                          appointmentId: appt.id,
                          tag: 'CANCEL_REJECTED_EXPIRED'
                        })
                      } else {
                        await prisma.whatsAppConversation.upsert({
                          where: {
                            businessId_customerPhone: {
                              businessId: integration.businessId,
                              customerPhone: cleanFrom
                            }
                          },
                          update: {
                            metadata: {
                              ...convMetadata,
                              pendingCancelAppointmentId: appt.id
                            }
                          },
                          create: {
                            businessId: integration.businessId,
                            customerPhone: cleanFrom,
                            metadata: { pendingCancelAppointmentId: appt.id }
                          }
                        })

                        const { formattedDate, formattedTime } = WhatsAppService.formatDateTime(
                          new Date(appt.date),
                          appt.business?.timezone
                        )
                        await WhatsAppService.sendInteractiveMessage({
                          businessId: integration.businessId,
                          to: cleanFrom,
                          appointmentId: appt.id,
                          tag: 'BUTTON_CANCEL_CONFIRMATION_PROMPT',
                          interactive: {
                            type: 'button',
                            headerText: 'Confirmar cancelación',
                            bodyText: `⚠️ *¿Deseas cancelar tu cita en ${appt.business?.name || integration.business.name}?*\n\n📅 *Fecha:* ${formattedDate}\n⏰ *Hora:* ${formattedTime}\n💈 *Barbero:* ${appt.barber?.name || 'Tu barbero'}\n🔖 *Código:* ${appt.reservationCode}`,
                            buttons: [
                              { id: `CONFIRM_CANCEL_${appt.id}`, title: '✅ Sí, cancelar' },
                              { id: `ABORT_CANCEL_${appt.id}`, title: '↩️ No, mantener' }
                            ]
                          }
                        })
                      }
                    }
                    continue
                  }
                }

                // 4.5 Captura de Comprobante de Anticipo enviado como imagen/documento por WhatsApp
                // REGLA DE SEGURIDAD: NUNCA marca depositPaid = true ni confirma automáticamente el pago.
                if (
                  cleanFrom &&
                  (message.type === 'image' || message.type === 'document') &&
                  allowedByPlan
                ) {
                  const mediaObj = message.type === 'image' ? message.image : message.document
                  const mediaId: string | undefined = mediaObj?.id
                  const mimeType: string = mediaObj?.mime_type || 'image/jpeg'
                  const caption: string = mediaObj?.caption || ''

                  // Buscar si este cliente tiene una reserva temporal pendiente de comprobante
                  const pendingDepositAppt = await prisma.appointment.findFirst({
                    where: {
                      ...tenantApptScope,
                      status: 'PENDING',
                      depositRequired: { gt: 0 },
                      depositPaid: false,
                      client: {
                        phone: { contains: cleanFrom.slice(-10) },
                      },
                    },
                    include: {
                      business: { select: { id: true, name: true, slug: true, phone: true, timezone: true } },
                      client: { select: { id: true, name: true, phone: true } },
                    },
                    orderBy: { createdAt: 'desc' },
                  })

                  if (pendingDepositAppt && mediaId && integration.metaAccessToken) {
                    const { WhatsAppService } = await import('@/lib/whatsapp/whatsapp-service')
                    const { safeDecryptToken } = await import('@/lib/crypto')
                    const { submitDepositProof } = await import('@/lib/booking/booking-engine')
                    const { buildSecureBookingManagementUrl } = await import('@/lib/booking/booking-token')
                    const { buildWhatsAppIdempotencyKey } = await import('@/lib/whatsapp/idempotency')

                    const isImageMime = /^image\/(png|jpeg|jpg|webp)$/i.test(mimeType)
                    const accessToken = safeDecryptToken(integration.metaAccessToken)

                    if (!isImageMime) {
                      await WhatsAppService.sendDirectMessage({
                        businessId: integration.businessId,
                        to: cleanFrom,
                        appointmentId: pendingDepositAppt.id,
                        tag: 'DEPOSIT_PROOF_UNSUPPORTED_FORMAT',
                        text: `ℹ️ Para validar el anticipo de tu reserva *${pendingDepositAppt.reservationCode}*, por favor envía el comprobante como *imagen* (foto o captura JPG/PNG).`,
                      })
                      continue
                    }

                    if (accessToken) {
                      try {
                        // 1. Obtener URL temporal de descarga en Meta Graph API v22.0
                        const metaMediaRes = await fetch(
                          `https://graph.facebook.com/v22.0/${encodeURIComponent(mediaId)}`,
                          { headers: { Authorization: `Bearer ${accessToken}` } }
                        )
                        const metaMediaJson = await metaMediaRes.json()
                        if (metaMediaRes.ok && metaMediaJson?.url) {
                          const binaryRes = await fetch(metaMediaJson.url, {
                            headers: { Authorization: `Bearer ${accessToken}` },
                          })
                          if (binaryRes.ok) {
                            const buf = Buffer.from(await binaryRes.arrayBuffer())
                            if (buf.byteLength <= 5 * 1024 * 1024) {
                              const dataUrl = `data:${mimeType};base64,${buf.toString('base64')}`
                              await submitDepositProof({
                                appointmentId: pendingDepositAppt.id,
                                businessId: pendingDepositAppt.businessId,
                                proofUrl: dataUrl,
                                depositChannelLabel: 'WhatsApp (Imagen)',
                                proofReference: caption ? caption.slice(0, 80) : `wamid:${messageId || 'media'}`,
                              })

                              // Notificar al propietario/admin en el dashboard para verificación manual
                              const managers = await prisma.user.findMany({
                                where: {
                                  businessId: pendingDepositAppt.businessId,
                                  role: { in: ['OWNER', 'BRANCH_ADMIN'] },
                                },
                                select: { id: true },
                              })
                              if (managers.length > 0) {
                                await prisma.appNotification.createMany({
                                  data: managers.map((u) => ({
                                    userId: u.id,
                                    businessId: pendingDepositAppt.businessId,
                                    appointmentId: pendingDepositAppt.id,
                                    type: 'APPOINTMENT_STATUS_CHANGED',
                                    title: 'Comprobante de anticipo recibido por WhatsApp',
                                    message: `${pendingDepositAppt.client?.name || 'Cliente'} envió un comprobante para la cita #${pendingDepositAppt.reservationCode}. Pendiente de verificación manual.`,
                                  })),
                                }).catch(() => { })
                              }

                              // Alerta opcional por WhatsApp al teléfono del negocio (idempotente)
                              const bizPhone = WhatsAppService.normalizePhoneNumber(
                                integration.phoneNumber || pendingDepositAppt.business?.phone
                              )
                              if (bizPhone && bizPhone !== cleanFrom) {
                                await WhatsAppService.sendDirectMessage({
                                  businessId: pendingDepositAppt.businessId,
                                  to: bizPhone,
                                  appointmentId: pendingDepositAppt.id,
                                  tag: 'DEPOSIT_PROOF_OWNER_ALERT',
                                  idempotencyKey: buildWhatsAppIdempotencyKey(
                                    'DEPOSIT_PROOF_OWNER_ALERT',
                                    pendingDepositAppt.id,
                                    messageId || String(Date.now())
                                  ),
                                  text: `💳 *Nuevo comprobante de anticipo recibido*\n\n👤 *Cliente:* ${pendingDepositAppt.client?.name || 'Cliente'}\n🔖 *Código:* ${pendingDepositAppt.reservationCode}\n\nIngresa a tu panel de BarberOS para verificar y aprobar el pago manualmente.`,
                                }).catch(() => { })
                              }

                              const manageUrl = buildSecureBookingManagementUrl({
                                slug: pendingDepositAppt.business.slug,
                                appointmentId: pendingDepositAppt.id,
                                businessId: pendingDepositAppt.businessId,
                                reservationCode: pendingDepositAppt.reservationCode,
                                appointmentDate: pendingDepositAppt.date,
                              })

                              await WhatsAppService.sendDirectMessage({
                                businessId: integration.businessId,
                                to: cleanFrom,
                                appointmentId: pendingDepositAppt.id,
                                tag: 'DEPOSIT_PROOF_RECEIVED',
                                text: `✅ *¡Comprobante recibido para tu reserva ${pendingDepositAppt.reservationCode}!*\n\nTu pago quedó en *verificación manual* por el equipo de *${pendingDepositAppt.business.name}*. En cuanto sea validado recibirás la confirmación definitiva de tu cita.\n\n📲 Consultar estado:\n${manageUrl}`,
                              })
                              continue
                            }
                          }
                        }
                      } catch (proofErr) {
                        console.error('[Meta Webhook] Error procesando comprobante de anticipo:', proofErr)
                      }
                    }
                  }
                }

                // 5. Procesar mensaje o respuesta interactiva con el ConversationEngine si está habilitado por plan
                if (cleanFrom && (messageText || interactiveId) && allowedByPlan) {
                  try {
                    await WhatsAppConversationEngine.handleMessage({
                      from: cleanFrom,
                      text: messageText,
                      interactiveType,
                      interactiveId: interactiveId || undefined,
                      interactiveTitle: interactiveTitle || undefined,
                      interactiveDescription: interactiveDescription || undefined,
                      businessId: integration.businessId,
                      messageId,
                      senderName
                    })
                  } catch (engineErr) {
                    console.error('[Meta Webhook] Error procesando mensaje en ConversationEngine:', engineErr)
                  }
                }
              }
            }
          }
        }
      }

      // Meta requiere recibir 200 OK inmediatamente
      return NextResponse.json({ status: 'success' }, { status: 200 })
    }

    return NextResponse.json({ error: 'Formato de webhook no reconocido. Solo se admiten eventos de Meta Cloud API.' }, { status: 400 })
  } catch (error: unknown) {
    console.error('Error procesando webhook POST WhatsApp:', error)
    return NextResponse.json({ error: 'Procesado con advertencias' }, { status: 200 })
  }
}
