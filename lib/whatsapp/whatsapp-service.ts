import { getPublicPageUrl } from '@/lib/url'
import {
  formatDateTimeLocalized,
  resolveBusinessTimeZone,
  DEFAULT_BUSINESS_TIMEZONE
} from '@/lib/timezone'
import { buildSecureBookingManagementUrl } from '@/lib/booking/booking-token'
import { prisma } from '../prisma'
import { MetaCloudProvider } from './meta-provider'
import { WhatsAppInteractiveMessageSpec, WhatsAppSendResult } from './types'
import { resolveAppointmentFinancials } from '@/lib/booking/booking-metadata'
import { safeDecryptToken } from '@/lib/crypto'
import {
  formatPaymentMethodsSummary,
  parseBusinessDepositConfig,
} from '@/lib/booking/deposit-config'

export const DEFAULT_CONFIRM_TEMPLATE = `👋 ¡Hola *{clientName}*!
Tu reserva en *{businessName}* ha sido confirmada con éxito 💈✂️

📅 *Fecha:* {date}
⏰ *Hora:* {time}
💈 *Barbero:* {barberName}
💇‍♂️ *Servicio:* {serviceName} ({price})
🔖 *Código de cita:* {reservationCode}

📍 Te esperamos a tiempo en la barbería. Si necesitas reprogramar o gestionar tu cita:
{bookingLink}

_Gracias por confiar en {businessName}._`

export const DEFAULT_BUSINESS_ALERT_TEMPLATE = `🔔 *Nueva Cita Agendada en tu Barbería* 💈

Se ha recibido una nueva reserva:
👤 *Cliente:* {clientName} ({clientPhone})
📅 *Fecha:* {date}
⏰ *Hora:* {time}
💈 *Barbero:* {barberName}
✂️ *Servicio:* {serviceName} ({price})
🔖 *Código:* {reservationCode}

_Gestiona tus citas en tu panel de BarberOS._`

export const DEFAULT_REMINDER_TEMPLATE = `🔔 *Recordatorio de tu Cita* 💈

Hola *{clientName}*, te recordamos que tienes una cita programada en *{businessName}* en aproximadamente {hoursBefore} horas.

⏰ *Hora:* {time}
🗓️ *Fecha:* {date}
💈 *Barbero:* {barberName}
✂️ *Servicio:* {serviceName}
🔖 *Código:* {reservationCode}

Por favor confirma tu asistencia respondiendo a este mensaje o gestiona tu cita aquí:
{bookingLink}

¡Nos vemos pronto!`

export const DEFAULT_CANCELLATION_TEMPLATE = `❌ *Tu cita en {businessName} ha sido cancelada* 💈

Hola *{clientName}*, te informamos que tu cita con *{barberName}* programada para el *{date}* a las *{time}* ha sido cancelada.

Si deseas agendar un nuevo horario en nuestra barbería, puedes hacerlo directamente aquí:
{bookingLink}

_Lamentamos los inconvenientes ocasionados._`

export const DEFAULT_RESCHEDULE_TEMPLATE = `🔄 *Tu cita en {businessName} ha sido reprogramada* 💈

Hola *{clientName}*, tu cita con *{barberName}* ha sido actualizada a un nuevo horario:

📅 *Nueva Fecha:* {date}
⏰ *Nueva Hora:* {time}
💇‍♂️ *Servicio:* {serviceName}
🔖 *Código de cita:* {reservationCode}

Puedes revisar los detalles de tu cita aquí:
{bookingLink}

¡Te esperamos puntualmente!`

export const DEFAULT_THANKYOU_TEMPLATE = `✨ *¡Gracias por visitarnos en {businessName}!* 💈✂️

Hola *{clientName}*, fue un placer atenderte hoy. Esperamos que hayas disfrutado de tu servicio de *{serviceName}* con *{barberName}*.

Si te gustó tu atención, te esperamos pronto para tu próximo corte o perfilado. ¡Que tengas un excelente día!`

export const DEFAULT_WELCOME_BOT_MESSAGE = `💈 ¡Hola! Bienvenido a *{businessName}* 💈

¿En qué te podemos ayudar hoy?
1️⃣ 📅 Reservar cita
2️⃣ 📋 Consultar o reprogramar mis citas
3️⃣ 👤 Hablar con un asesor del equipo

📲 También puedes agendar en línea en nuestra web:
{bookingLink}

_Responde con el número de la opción deseada para comenzar._`

export class WhatsAppService {
  /**
   * Reemplaza variables en una plantilla
   */
  static renderTemplate(template: string, vars: Record<string, string>): string {
    let result = template
    for (const [key, value] of Object.entries(vars)) {
      const regex = new RegExp(`\\{${key}\\}`, 'g')
      result = result.replace(regex, value || '')
    }
    return result
  }

  /**
   * Formatea fecha y hora en español utilizando la zona horaria del negocio
   */
  static formatDateTime(date: Date, timeZone = DEFAULT_BUSINESS_TIMEZONE) {
    return formatDateTimeLocalized(date, timeZone)
  }

  /**
   * Valida y normaliza un número de teléfono para envío
   */
  static normalizePhoneNumber(phone: string | null | undefined): string | null {
    if (!phone) return null
    const cleaned = phone.replace(/\D/g, '')
    if (cleaned.length < 8) return null
    if (cleaned.length === 10 && cleaned.startsWith('3')) {
      return `57${cleaned}`
    }
    return cleaned
  }

  /**
   * Verifica si el cliente se encuentra dentro de la ventana de atención de 24 horas de Meta.
   */
  static async isWithin24HourWindow(businessId: string, clientPhone: string): Promise<boolean> {
    try {
      const normalized = this.normalizePhoneNumber(clientPhone)
      if (!normalized) return false

      const conversation = await prisma.whatsAppConversation.findFirst({
        where: {
          businessId,
          customerPhone: normalized,
        },
        select: {
          lastCustomerMessageAt: true,
          updatedAt: true,
        },
      })

      if (!conversation) return false

      const lastTimestamp = conversation.lastCustomerMessageAt || conversation.updatedAt
      if (!lastTimestamp) return false

      const diffMs = Date.now() - new Date(lastTimestamp).getTime()
      return diffMs <= 24 * 60 * 60 * 1000
    } catch (err) {
      console.error('Error verificando ventana de 24 horas:', err)
      return false
    }
  }

  /**
   * Resuelve la integración activa para una sede, con fallback a la sede principal de la empresa si aplica.
   */
  static async resolveIntegration(businessId: string) {
    let integration = await prisma.whatsAppIntegration.findUnique({
      where: { businessId }
    })

    if (!integration || !integration.isEnabled) {
      const branch = await prisma.business.findUnique({
        where: { id: businessId },
        select: { companyId: true }
      })
      if (branch?.companyId) {
        integration = await prisma.whatsAppIntegration.findFirst({
          where: {
            business: { companyId: branch.companyId, isMainBranch: true },
            isEnabled: true
          }
        })
      }
    }

    return integration
  }

  /**
   * Envía un mensaje usando la plantilla oficial de Meta si está aprobada o si estamos fuera de la ventana de 24h.
   * Si estamos dentro de la ventana de 24h y no hay plantilla aprobada, usa mensaje de texto enriquecido.
   */
  static async sendSmartMessage({
    businessId,
    to,
    templateName,
    templateComponents,
    fallbackText,
    appointmentId,
    tag
  }: {
    businessId: string
    to: string
    templateName: string
    templateComponents: Array<{
      type: 'header' | 'body' | 'button'
      sub_type?: 'url' | 'quick_reply'
      index?: string | number
      parameters: Array<{
        type: 'text' | 'payload'
        text?: string
        payload?: string
      }>
    }>
    fallbackText: string
    appointmentId?: string
    tag: string
  }): Promise<WhatsAppSendResult> {
    try {
      const normalizedTo = this.normalizePhoneNumber(to)
      if (!normalizedTo) {
        return { success: false, error: 'Número de destinatario inválido' }
      }

      const integration = await this.resolveIntegration(businessId)
      if (!integration || !integration.isEnabled) {
        return { success: false, error: 'Integración de WhatsApp inactiva o no configurada' }
      }

      if (integration.provider !== 'META') {
        return { success: false, error: 'El proveedor configurado debe ser META' }
      }

      if (!integration.metaPhoneNumberId || !integration.metaAccessToken) {
        return { success: false, error: 'Faltan credenciales de Meta Cloud API' }
      }

      const decryptedAccessToken = safeDecryptToken(integration.metaAccessToken)
      if (!decryptedAccessToken) {
        return { success: false, error: 'No se pudo descifrar el Access Token de Meta' }
      }

      // Consultar estado de la plantilla en el registro local sincronizado de Meta
      const templatesData = (integration.metaTemplatesData as Record<string, { status?: string }>) || {}
      const templateRecord = templatesData[templateName]
      const isTemplateApproved = templateRecord?.status === 'APPROVED'

      const isInside24h = await this.isWithin24HourWindow(businessId, normalizedTo)

      let result: WhatsAppSendResult
      let sentMode: 'TEMPLATE' | 'TEXT'

      if (isTemplateApproved) {
        // Modo preferido: Plantilla Oficial de Meta (UTILITY)
        result = await MetaCloudProvider.sendTemplateMessage({
          phoneNumberId: integration.metaPhoneNumberId,
          accessToken: decryptedAccessToken,
          to: normalizedTo,
          templateName,
          languageCode: 'es',
          components: templateComponents
        })
        sentMode = 'TEMPLATE'
      } else if (isInside24h) {
        // Dentro de la ventana de 24 horas: Permite texto enriquecido
        result = await MetaCloudProvider.sendTextMessage({
          phoneNumberId: integration.metaPhoneNumberId,
          accessToken: decryptedAccessToken,
          to: normalizedTo,
          text: fallbackText
        })
        sentMode = 'TEXT'
      } else {
        // Fuera de la ventana de 24 horas y sin plantilla aprobada:
        // Meta rechazaría con código 131047. Bloqueamos el intento fallido para proteger la reputación WABA.
        const errorMsg = `No se puede enviar ${tag}: La plantilla ${templateName} no está aprobada en Meta y el usuario está fuera de la ventana de 24h.`
        console.warn(`[WhatsAppService] ${errorMsg}`)

        await prisma.whatsAppMessageLog.create({
          data: {
            businessId,
            integrationId: integration.id,
            appointmentId: appointmentId || null,
            direction: 'OUTBOUND',
            status: 'FAILED',
            provider: 'META',
            from: integration.phoneNumber || 'BARBEROS',
            to: normalizedTo,
            messageBody: fallbackText,
            errorDetails: errorMsg,
            rawPayload: {
              tag,
              templateName,
              templateStatus: templateRecord?.status || 'NOT_CREATED',
              isInside24h: false
            }
          }
        })

        return { success: false, error: errorMsg }
      }

      // Registrar auditoría del mensaje enviado o fallido
      await prisma.whatsAppMessageLog.create({
        data: {
          businessId,
          integrationId: integration.id,
          appointmentId: appointmentId || null,
          direction: 'OUTBOUND',
          status: result.success ? 'SENT' : 'FAILED',
          provider: 'META',
          from: integration.phoneNumber || 'BARBEROS',
          to: normalizedTo,
          messageBody: sentMode === 'TEMPLATE' ? `[PLANTILLA META: ${templateName}]` : fallbackText,
          errorDetails: result.error || null,
          sentAt: result.success ? new Date() : null,
          rawPayload: {
            tag,
            mode: sentMode,
            templateName,
            metaMessageId: result.messageId || null,
            isInside24h,
            ...(result.rawResponse ? { raw: result.rawResponse } : {})
          }
        }
      })

      return result
    } catch (err: unknown) {
      console.error('Error en sendSmartMessage:', err)
      return { success: false, error: err instanceof Error ? err.message : 'Error al enviar mensaje' }
    }
  }

  /**
   * Envía un mensaje directo de texto plano (usado principalmente por el bot de bienvenida dentro de ventana de 24h)
   */
  static async sendDirectMessage({
    businessId,
    to,
    text,
    appointmentId,
    tag
  }: {
    businessId: string
    to: string
    text: string
    appointmentId?: string
    tag?: string
  }): Promise<WhatsAppSendResult> {
    try {
      const normalizedTo = this.normalizePhoneNumber(to)
      if (!normalizedTo) {
        return { success: false, error: 'Número de teléfono de destinatario inválido' }
      }

      const integration = await this.resolveIntegration(businessId)
      if (!integration || !integration.isEnabled) {
        return { success: false, error: 'La integración de WhatsApp no está activada en este negocio' }
      }

      if (integration.provider !== 'META') {
        return { success: false, error: 'El proveedor configurado debe ser META' }
      }

      if (!integration.metaPhoneNumberId || !integration.metaAccessToken) {
        return { success: false, error: 'Faltan credenciales de Meta Cloud API (Phone Number ID o Access Token)' }
      }

      const decryptedAccessToken = safeDecryptToken(integration.metaAccessToken)
      if (!decryptedAccessToken) {
        return { success: false, error: 'No se pudo descifrar el Access Token de Meta' }
      }

      const result = await MetaCloudProvider.sendTextMessage({
        phoneNumberId: integration.metaPhoneNumberId,
        accessToken: decryptedAccessToken,
        to: normalizedTo,
        text
      })

      await prisma.whatsAppMessageLog.create({
        data: {
          businessId,
          integrationId: integration.id,
          appointmentId: appointmentId || null,
          direction: 'OUTBOUND',
          status: result.success ? 'SENT' : 'FAILED',
          provider: 'META',
          from: integration.phoneNumber || 'BARBEROS',
          to: normalizedTo,
          messageBody: text,
          errorDetails: result.error || null,
          sentAt: result.success ? new Date() : null,
          rawPayload: {
            tag: tag || 'DIRECT_MESSAGE',
            metaMessageId: result.messageId || null,
            ...(result.rawResponse ? { raw: result.rawResponse } : {})
          }
        }
      })

      return result
    } catch (err: unknown) {
      console.error('Error en sendDirectMessage:', err)
      const error = err instanceof Error ? err.message : 'Error al enviar mensaje'
      return { success: false, error }
    }
  }

  /**
   * Envía un mensaje interactivo oficial de Meta Cloud API (`button`, `list` o `cta_url`)
   * registrando la trazabilidad completa en `whatsAppMessageLog`.
   */
  static async sendInteractiveMessage({
    businessId,
    to,
    interactive,
    appointmentId,
    tag
  }: {
    businessId: string
    to: string
    interactive: WhatsAppInteractiveMessageSpec
    appointmentId?: string
    tag?: string
  }): Promise<WhatsAppSendResult> {
    try {
      const normalizedTo = this.normalizePhoneNumber(to)
      if (!normalizedTo) {
        return { success: false, error: 'Número de teléfono de destinatario inválido' }
      }

      const integration = await this.resolveIntegration(businessId)
      if (!integration || !integration.isEnabled) {
        return { success: false, error: 'La integración de WhatsApp no está activada en este negocio' }
      }

      if (integration.provider !== 'META') {
        return { success: false, error: 'El proveedor configurado debe ser META' }
      }

      if (!integration.metaPhoneNumberId || !integration.metaAccessToken) {
        return { success: false, error: 'Faltan credenciales de Meta Cloud API (Phone Number ID o Access Token)' }
      }

      const decryptedAccessToken = safeDecryptToken(integration.metaAccessToken)
      if (!decryptedAccessToken) {
        return { success: false, error: 'No se pudo descifrar el Access Token de Meta' }
      }

      const result = await MetaCloudProvider.sendInteractiveMessage({
        phoneNumberId: integration.metaPhoneNumberId,
        accessToken: decryptedAccessToken,
        to: normalizedTo,
        interactive
      })

      let summarySuffix = ''
      if (interactive.type === 'button') {
        summarySuffix = `\n[Botones: ${interactive.buttons.map((b) => b.title).join(' | ')}]`
      } else if (interactive.type === 'list') {
        const rowTitles = interactive.sections.flatMap((s) => s.rows.map((r) => r.title))
        summarySuffix = `\n[Lista "${interactive.buttonText}": ${rowTitles.join(' | ')}]`
      } else if (interactive.type === 'cta_url') {
        summarySuffix = `\n[Enlace CTA: ${interactive.displayText} -> ${interactive.url}]`
      }

      await prisma.whatsAppMessageLog.create({
        data: {
          businessId,
          integrationId: integration.id,
          appointmentId: appointmentId || null,
          direction: 'OUTBOUND',
          status: result.success ? 'SENT' : 'FAILED',
          provider: 'META',
          from: integration.phoneNumber || 'BARBEROS',
          to: normalizedTo,
          messageBody: `${interactive.bodyText}${summarySuffix}`,
          errorDetails: result.error || null,
          sentAt: result.success ? new Date() : null,
          rawPayload: {
            tag: tag || `INTERACTIVE_${interactive.type.toUpperCase()}`,
            mode: 'INTERACTIVE',
            interactiveType: interactive.type,
            metaMessageId: result.messageId || null,
            ...(result.rawResponse ? { raw: result.rawResponse } : {})
          }
        }
      })

      return result
    } catch (err: unknown) {
      console.error('Error en sendInteractiveMessage:', err)
      const error = err instanceof Error ? err.message : 'Error al enviar mensaje interactivo'
      return { success: false, error }
    }
  }

  /**
   * Envía confirmación automática de cita al cliente y alerta opcional a la barbería
   */
  static async sendAppointmentConfirmation(appointmentId: string): Promise<WhatsAppSendResult> {
    try {
      const appt = await prisma.appointment.findUnique({
        where: { id: appointmentId },
        include: {
          client: true,
          barber: true,
          service: true,
          business: {
            include: {
              whatsAppIntegration: true,
              page: true,
            }
          }
        }
      })

      if (!appt) {
        return { success: false, error: 'Cita no encontrada' }
      }

      const integration = appt.business.whatsAppIntegration
      if (!integration || !integration.isEnabled || integration.provider !== 'META') {
        return { success: false, error: 'Integración Meta WhatsApp inactiva o no configurada' }
      }

      // Verificación de toggle de confirmación
      if (integration.notifyOnConfirmation === false) {
        return { success: true, messageId: 'skipped_by_owner_toggle' }
      }

      // Verificación de consentimiento explícito del cliente (GDPR / Privacidad)
      if (appt.client && appt.client.whatsappConsent === false) {
        return { success: false, error: 'El cliente ha revocado el consentimiento para recibir mensajes por WhatsApp' }
      }

      const financials = resolveAppointmentFinancials(appt)
      const depositConfig = parseBusinessDepositConfig(appt.business)
      const requiresDeposit = financials.depositRequired > 0
      const isDepositApproved = financials.isDepositApproved

      const confirmationTag =
        requiresDeposit && !isDepositApproved
          ? 'CONFIRMATION_HOLD'
          : 'CONFIRMATION_APPROVED'

      // Deduplicación idempotente robusta: si ya se envió (o está procesándose) un mensaje con este tag para esta cita
      const existingSentLog = await prisma.whatsAppMessageLog.findFirst({
        where: {
          appointmentId: appt.id,
          direction: 'OUTBOUND',
          status: { in: ['SENT', 'DELIVERED', 'READ'] },
          rawPayload: {
            path: ['tag'],
            equals: confirmationTag,
          },
        },
      })

      if (existingSentLog) {
        return { success: true, messageId: 'already_confirmed_deduplicated' }
      }

      const clientPhone = this.normalizePhoneNumber(appt.client?.phone)
      if (!clientPhone) {
        return { success: false, error: 'El cliente no tiene un teléfono válido registrado' }
      }

      // Zona horaria de la barbería para formateo riguroso y exacto
      const businessTz = resolveBusinessTimeZone(appt.business?.page?.theme || DEFAULT_BUSINESS_TIMEZONE)
      const { formattedDate, formattedTime } = this.formatDateTime(new Date(appt.date), businessTz)
      
      // Enlace seguro criptográfico con token de autogestión
      const secureManagementUrl = buildSecureBookingManagementUrl({
        slug: appt.business.slug,
        appointmentId: appt.id,
        businessId: appt.businessId,
        reservationCode: appt.reservationCode,
        appointmentDate: new Date(appt.date),
      })
      const reservationUrl = secureManagementUrl
      const serviceDisplay = financials.serviceNamesJoined || appt.service?.name || 'Servicio Barbería'
      const totalPriceDisplay = `$${Number(financials.totalPrice).toLocaleString('es-CO')}`
      const barberName = appt.barber?.name || 'Barbero Asignado'
      const clientName = appt.client?.name || 'Cliente'
      const businessName = appt.business.name

      let renderedBody = ''
      if (requiresDeposit && !isDepositApproved) {
        const methodsText = formatPaymentMethodsSummary(depositConfig)
        renderedBody = `👋 ¡Hola *${clientName}*!
Hemos creado tu *reserva temporal* en *${businessName}* 💈✂️

📅 *Fecha:* ${formattedDate}
⏰ *Hora:* ${formattedTime}
💈 *Barbero:* ${barberName}
💇‍♂️ *Servicio:* ${serviceDisplay}
💰 *Total:* ${totalPriceDisplay}
💳 *Anticipo requerido:* $${Number(financials.depositRequired).toLocaleString('es-CO')}
💵 *Saldo restante en barbería:* $${Number(financials.remainingBalance).toLocaleString('es-CO')}
🔖 *Código de reserva:* ${appt.reservationCode}

${methodsText ? `📌 *Medios de pago autorizados:*\n${methodsText}\n\n` : ''}⏳ *Importante:* Tu horario está protegido por *${depositConfig.paymentMethods.holdMinutes || 30} minutos*. Envía tu comprobante por este chat o adjúntalo en:
${reservationUrl}`
      } else {
        const templateToUse = integration.confirmTemplate || DEFAULT_CONFIRM_TEMPLATE
        renderedBody = this.renderTemplate(templateToUse, {
          clientName,
          cliente: clientName,
          businessName,
          barberia: businessName,
          barberName,
          barbero: barberName,
          serviceName: serviceDisplay,
          servicio: serviceDisplay,
          price: totalPriceDisplay,
          precio: totalPriceDisplay,
          date: formattedDate,
          fecha: formattedDate,
          time: formattedTime,
          hora: formattedTime,
          dateTime: `${formattedDate} a las ${formattedTime}`,
          fecha_hora: `${formattedDate} a las ${formattedTime}`,
          reservationCode: appt.reservationCode,
          codigo: appt.reservationCode,
          bookingLink: reservationUrl,
          enlace_agenda: reservationUrl,
        })

        if (requiresDeposit && isDepositApproved) {
          renderedBody += `\n\n✅ *Anticipo verificado:* $${Number(financials.depositPaidAmount).toLocaleString('es-CO')}\n💵 *Saldo pendiente en barbería:* $${Number(financials.remainingBalance).toLocaleString('es-CO')}`
        }
      }

      // Componentes de la plantilla oficial de Meta: barberos_confirmacion_reserva
      // Variables: {{1}} Cliente, {{2}} Negocio, {{3}} Sede, {{4}} Fecha, {{5}} Hora, {{6}} Barbero, {{7}} Servicio, {{8}} Precio, {{9}} Código
      const metaComponents = [
        {
          type: 'body' as const,
          parameters: [
            { type: 'text' as const, text: clientName },
            { type: 'text' as const, text: businessName },
            { type: 'text' as const, text: appt.business.name },
            { type: 'text' as const, text: formattedDate },
            { type: 'text' as const, text: formattedTime },
            { type: 'text' as const, text: barberName },
            { type: 'text' as const, text: serviceDisplay },
            { type: 'text' as const, text: totalPriceDisplay },
            { type: 'text' as const, text: appt.reservationCode },
          ]
        },
        {
          type: 'button' as const,
          sub_type: 'url' as const,
          index: 0,
          parameters: [
            { type: 'text' as const, text: `${appt.business.slug}?reserva=${encodeURIComponent(appt.reservationCode)}` }
          ]
        }
      ]

      // 1. Envío al cliente (vía Plantilla Oficial Meta o texto inteligente)
      const clientResult = await this.sendSmartMessage({
        businessId: appt.businessId,
        to: clientPhone,
        templateName: 'barberos_confirmacion_reserva',
        templateComponents: metaComponents,
        fallbackText: renderedBody,
        appointmentId: appt.id,
        tag: confirmationTag,
      })

      // 2. Notificación interna opcional al teléfono del negocio
      if (integration.notifyBusinessOnBooking) {
        const businessPhone = this.normalizePhoneNumber(integration.phoneNumber || appt.business.phone)
        if (businessPhone && businessPhone !== clientPhone) {
          const businessAlertBody = this.renderTemplate(DEFAULT_BUSINESS_ALERT_TEMPLATE, {
            clientName,
            clientPhone: appt.client?.phone || '',
            date: formattedDate,
            time: formattedTime,
            barberName,
            serviceName: serviceDisplay,
            price: totalPriceDisplay,
            reservationCode: appt.reservationCode
          })

          try {
            await this.sendDirectMessage({
              businessId: appt.businessId,
              to: businessPhone,
              text: businessAlertBody,
              appointmentId: appt.id,
              tag: 'BUSINESS_NEW_BOOKING_ALERT'
            })
          } catch (err) {
            console.error('Error notificando nueva cita al negocio:', err)
          }
        }
      }

      return clientResult
    } catch (err: unknown) {
      console.error('Error en sendAppointmentConfirmation:', err)
      return { success: false, error: err instanceof Error ? err.message : 'Error inesperado' }
    }
  }

  /**
   * Envía recordatorio automático de cita programada con botones nativos de Meta
   */
  static async sendAppointmentReminder(appointmentId: string): Promise<WhatsAppSendResult> {
    try {
      const appt = await prisma.appointment.findUnique({
        where: { id: appointmentId },
        include: {
          client: true,
          barber: true,
          service: true,
          business: {
            include: {
              whatsAppIntegration: true,
              page: true,
            }
          }
        }
      })

      if (!appt) {
        return { success: false, error: 'Cita no encontrada' }
      }

      // Regla de oro: NO enviar recordatorios si la cita fue cancelada o completada
      if (appt.status === 'CANCELLED' || appt.status === 'COMPLETED') {
        return { success: false, error: `No se envía recordatorio para citas con estado ${appt.status}` }
      }

      const integration = appt.business.whatsAppIntegration
      if (!integration || !integration.isEnabled || integration.provider !== 'META' || (integration.reminderHoursBefore || 0) <= 0) {
        return { success: false, error: 'Flujo de recordatorios desactivado o no configurado' }
      }

      // Toggle de recordatorios configurado por el dueño
      if (integration.notifyOnReminder === false) {
        return { success: true, messageId: 'skipped_by_owner_toggle' }
      }

      // Respetar consentimiento del cliente
      if (appt.client && appt.client.whatsappConsent === false) {
        return { success: false, error: 'El cliente ha revocado el consentimiento para recibir mensajes por WhatsApp' }
      }

      const clientPhone = this.normalizePhoneNumber(appt.client?.phone)
      if (!clientPhone) {
        return { success: false, error: 'El cliente no tiene un teléfono válido' }
      }

      // Deduplicación estricta de recordatorios para esta cita
      const existingReminder = await prisma.whatsAppMessageLog.findFirst({
        where: {
          appointmentId: appt.id,
          direction: 'OUTBOUND',
          status: 'SENT',
          OR: [
            { messageBody: { contains: 'Recordatorio' } },
            { rawPayload: { path: ['tag'], equals: 'REMINDER' } },
            { rawPayload: { path: ['templateName'], equals: 'barberos_recordatorio_cita' } }
          ]
        }
      })

      if (existingReminder) {
        return { success: true, messageId: 'already_reminded_deduplicated' }
      }

      const { formattedDate, formattedTime } = this.formatDateTime(new Date(appt.date))
      const reservationUrl = getPublicPageUrl(appt.business.slug)
      const serviceDisplay = appt.service?.name || 'Servicio Barbería'
      const barberName = appt.barber?.name || 'Tu barbero'
      const clientName = appt.client?.name || 'Cliente'
      const businessName = appt.business.name

      const templateToUse = integration.reminderTemplate || DEFAULT_REMINDER_TEMPLATE
      const renderedBody = this.renderTemplate(templateToUse, {
        clientName,
        cliente: clientName,
        businessName,
        barberia: businessName,
        barberName,
        barbero: barberName,
        serviceName: serviceDisplay,
        servicio: serviceDisplay,
        date: formattedDate,
        fecha: formattedDate,
        time: formattedTime,
        hora: formattedTime,
        dateTime: `${formattedDate} a las ${formattedTime}`,
        fecha_hora: `${formattedDate} a las ${formattedTime}`,
        reservationCode: appt.reservationCode,
        codigo: appt.reservationCode,
        bookingLink: reservationUrl,
        enlace_agenda: reservationUrl,
        hoursBefore: String(integration.reminderHoursBefore || 2),
        horas_antes: String(integration.reminderHoursBefore || 2)
      })

      // Plantilla Oficial Meta: barberos_recordatorio_cita
      // Variables del Body: {{1}} Cliente, {{2}} Negocio, {{3}} Sede, {{4}} Fecha, {{5}} Hora, {{6}} Barbero, {{7}} Servicio, {{8}} Código
      // 3 Botones QUICK_REPLY:
      // index 0: 'Sí, asistiré' -> payload: CONFIRM_{appointmentId}
      // index 1: 'Reprogramar cita' -> payload: RESCHEDULE_{appointmentId}
      // index 2: 'Cancelar cita' -> payload: CANCEL_{appointmentId}
      const metaComponents = [
        {
          type: 'body' as const,
          parameters: [
            { type: 'text' as const, text: clientName },
            { type: 'text' as const, text: businessName },
            { type: 'text' as const, text: appt.business.name },
            { type: 'text' as const, text: formattedDate },
            { type: 'text' as const, text: formattedTime },
            { type: 'text' as const, text: barberName },
            { type: 'text' as const, text: serviceDisplay },
            { type: 'text' as const, text: appt.reservationCode },
          ]
        },
        {
          type: 'button' as const,
          sub_type: 'quick_reply' as const,
          index: 0,
          parameters: [
            { type: 'payload' as const, payload: `CONFIRM_${appt.id}` }
          ]
        },
        {
          type: 'button' as const,
          sub_type: 'quick_reply' as const,
          index: 1,
          parameters: [
            { type: 'payload' as const, payload: `RESCHEDULE_${appt.id}` }
          ]
        },
        {
          type: 'button' as const,
          sub_type: 'quick_reply' as const,
          index: 2,
          parameters: [
            { type: 'payload' as const, payload: `CANCEL_${appt.id}` }
          ]
        }
      ]

      return await this.sendSmartMessage({
        businessId: appt.businessId,
        to: clientPhone,
        templateName: 'barberos_recordatorio_cita',
        templateComponents: metaComponents,
        fallbackText: renderedBody,
        appointmentId: appt.id,
        tag: 'REMINDER'
      })
    } catch (err: unknown) {
      console.error('Error en sendAppointmentReminder:', err)
      return { success: false, error: err instanceof Error ? err.message : 'Error en recordatorio' }
    }
  }

  /**
   * Envía notificación de cancelación de cita al cliente
   */
  static async sendAppointmentCancellation(appointmentId: string): Promise<WhatsAppSendResult> {
    try {
      const appt = await prisma.appointment.findUnique({
        where: { id: appointmentId },
        include: {
          client: true,
          barber: true,
          service: true,
          business: {
            include: {
              whatsAppIntegration: true,
              page: true,
            }
          }
        }
      })

      if (!appt || !appt.business.whatsAppIntegration?.isEnabled) {
        return { success: false, error: 'Cita no encontrada o WhatsApp desactivado' }
      }

      const integration = appt.business.whatsAppIntegration

      // Toggle de cancelación configurado por el dueño
      if (integration.notifyOnCancellation === false) {
        return { success: true, messageId: 'skipped_by_owner_toggle' }
      }

      if (appt.client && appt.client.whatsappConsent === false) {
        return { success: false, error: 'El cliente ha revocado el consentimiento para recibir mensajes por WhatsApp' }
      }

      const clientPhone = this.normalizePhoneNumber(appt.client?.phone)
      if (!clientPhone) return { success: false, error: 'Cliente sin teléfono válido' }

      // Deduplicación: no enviar cancelación duplicada
      const existingCancelLog = await prisma.whatsAppMessageLog.findFirst({
        where: {
          appointmentId: appt.id,
          direction: 'OUTBOUND',
          status: 'SENT',
          OR: [
            { messageBody: { contains: 'cancelada' } },
            { rawPayload: { path: ['tag'], equals: 'CANCELLATION' } },
            { rawPayload: { path: ['templateName'], equals: 'barberos_cancelacion_cita' } }
          ]
        }
      })
      if (existingCancelLog) {
        return { success: true, messageId: 'already_cancelled_deduplicated' }
      }

      const { formattedDate, formattedTime } = this.formatDateTime(new Date(appt.date))
      const reservationUrl = getPublicPageUrl(appt.business.slug)
      const clientName = appt.client?.name || 'Cliente'
      const businessName = appt.business.name
      const barberName = appt.barber?.name || 'tu barbero'

      const renderedBody = this.renderTemplate(DEFAULT_CANCELLATION_TEMPLATE, {
        clientName,
        businessName,
        barberName,
        serviceName: appt.service?.name || 'Servicio',
        date: formattedDate,
        time: formattedTime,
        bookingLink: reservationUrl
      })

      // Plantilla Oficial Meta: barberos_cancelacion_cita
      // Variables del Body: {{1}} Cliente, {{2}} Negocio, {{3}} Fecha, {{4}} Hora, {{5}} Código
      const metaComponents = [
        {
          type: 'body' as const,
          parameters: [
            { type: 'text' as const, text: clientName },
            { type: 'text' as const, text: businessName },
            { type: 'text' as const, text: formattedDate },
            { type: 'text' as const, text: formattedTime },
            { type: 'text' as const, text: appt.reservationCode },
          ]
        },
        {
          type: 'button' as const,
          sub_type: 'url' as const,
          index: 0,
          parameters: [
            { type: 'text' as const, text: `${appt.business.slug}?reserva=${encodeURIComponent(appt.reservationCode)}` }
          ]
        }
      ]

      return await this.sendSmartMessage({
        businessId: appt.businessId,
        to: clientPhone,
        templateName: 'barberos_cancelacion_cita',
        templateComponents: metaComponents,
        fallbackText: renderedBody,
        appointmentId: appt.id,
        tag: 'CANCELLATION'
      })
    } catch (err) {
      console.error('Error en sendAppointmentCancellation:', err)
      return { success: false, error: 'Error al enviar cancelación' }
    }
  }

  /**
   * Envía notificación de reprogramación de cita al cliente con el nuevo horario
   */
  static async sendAppointmentRescheduled(appointmentId: string, newDate: Date): Promise<WhatsAppSendResult> {
    try {
      const appt = await prisma.appointment.findUnique({
        where: { id: appointmentId },
        include: {
          client: true,
          barber: true,
          service: true,
          business: {
            include: {
              whatsAppIntegration: true,
              page: true,
            }
          }
        }
      })

      if (!appt || !appt.business.whatsAppIntegration?.isEnabled) {
        return { success: false, error: 'Cita no encontrada o WhatsApp desactivado' }
      }

      const integration = appt.business.whatsAppIntegration

      // Toggle de reprogramación configurado por el dueño
      if (integration.notifyOnReschedule === false) {
        return { success: true, messageId: 'skipped_by_owner_toggle' }
      }

      if (appt.client && appt.client.whatsappConsent === false) {
        return { success: false, error: 'El cliente ha revocado el consentimiento para recibir mensajes por WhatsApp' }
      }

      const clientPhone = this.normalizePhoneNumber(appt.client?.phone)
      if (!clientPhone) return { success: false, error: 'Cliente sin teléfono' }

      const { formattedDate, formattedTime } = this.formatDateTime(new Date(newDate))
      const reservationUrl = getPublicPageUrl(appt.business.slug)
      const clientName = appt.client?.name || 'Cliente'
      const businessName = appt.business.name
      const barberName = appt.barber?.name || 'tu barbero'
      const serviceDisplay = appt.service?.name || 'Servicio'

      const renderedBody = this.renderTemplate(DEFAULT_RESCHEDULE_TEMPLATE, {
        clientName,
        businessName,
        barberName,
        serviceName: serviceDisplay,
        date: formattedDate,
        time: formattedTime,
        reservationCode: appt.reservationCode,
        bookingLink: reservationUrl
      })

      // Plantilla Oficial Meta: barberos_reprogramacion_cita
      // Variables: {{1}} Cliente, {{2}} Negocio, {{3}} Fecha, {{4}} Hora, {{5}} Barbero, {{6}} Servicio, {{7}} Código
      const metaComponents = [
        {
          type: 'body' as const,
          parameters: [
            { type: 'text' as const, text: clientName },
            { type: 'text' as const, text: businessName },
            { type: 'text' as const, text: formattedDate },
            { type: 'text' as const, text: formattedTime },
            { type: 'text' as const, text: barberName },
            { type: 'text' as const, text: serviceDisplay },
            { type: 'text' as const, text: appt.reservationCode },
          ]
        },
        {
          type: 'button' as const,
          sub_type: 'url' as const,
          index: 0,
          parameters: [
            { type: 'text' as const, text: `${appt.business.slug}?reserva=${encodeURIComponent(appt.reservationCode)}` }
          ]
        }
      ]

      return await this.sendSmartMessage({
        businessId: appt.businessId,
        to: clientPhone,
        templateName: 'barberos_reprogramacion_cita',
        templateComponents: metaComponents,
        fallbackText: renderedBody,
        appointmentId: appt.id,
        tag: 'RESCHEDULE'
      })
    } catch (err) {
      console.error('Error en sendAppointmentRescheduled:', err)
      return { success: false, error: 'Error al enviar reprogramación' }
    }
  }

  /**
   * Envía mensaje de agradecimiento y fidelización tras completar la atención
   */
  static async sendPostServiceThankYou(appointmentId: string): Promise<WhatsAppSendResult> {
    try {
      const appt = await prisma.appointment.findUnique({
        where: { id: appointmentId },
        include: {
          client: true,
          barber: true,
          service: true,
          business: {
            include: {
              whatsAppIntegration: true,
              page: true,
            }
          }
        }
      })

      if (!appt || !appt.business.whatsAppIntegration?.isEnabled) {
        return { success: false, error: 'WhatsApp desactivado' }
      }

      if (appt.client && appt.client.whatsappConsent === false) {
        return { success: false, error: 'El cliente ha revocado el consentimiento para recibir mensajes por WhatsApp' }
      }

      const clientPhone = this.normalizePhoneNumber(appt.client?.phone)
      if (!clientPhone) return { success: false, error: 'Cliente sin teléfono' }

      // Deduplicación de agradecimiento
      const existingThankYou = await prisma.whatsAppMessageLog.findFirst({
        where: {
          appointmentId: appt.id,
          direction: 'OUTBOUND',
          status: 'SENT',
          messageBody: { contains: 'Gracias por visitarnos' }
        }
      })
      if (existingThankYou) {
        return { success: true, messageId: 'already_thanked_deduplicated' }
      }

      const renderedBody = this.renderTemplate(DEFAULT_THANKYOU_TEMPLATE, {
        clientName: appt.client?.name || 'Cliente',
        businessName: appt.business.name,
        barberName: appt.barber?.name || 'tu barbero',
        serviceName: appt.service?.name || 'tu servicio'
      })

      return await this.sendDirectMessage({
        businessId: appt.businessId,
        to: clientPhone,
        text: renderedBody,
        appointmentId: appt.id,
        tag: 'POST_SERVICE_THANK_YOU'
      })
    } catch (err) {
      console.error('Error en sendPostServiceThankYou:', err)
      return { success: false, error: 'Error en mensaje post-servicio' }
    }
  }

  /**
   * Procesa un mensaje entrante desde el Webhook de Meta y responde con el bot de bienvenida
   */
  static async handleIncomingMessage({
    from,
    text,
    businessId,
    phoneNumberId
  }: {
    from: string
    text: string
    businessId?: string
    phoneNumberId?: string
  }): Promise<{ replied: boolean; reason?: string }> {
    try {
      let integration = null

      if (businessId) {
        integration = await prisma.whatsAppIntegration.findUnique({
          where: { businessId },
          include: { business: { include: { services: { where: { isActive: true }, take: 5 } } } }
        })
      } else if (phoneNumberId) {
        integration = await prisma.whatsAppIntegration.findFirst({
          where: { metaPhoneNumberId: phoneNumberId },
          include: { business: { include: { services: { where: { isActive: true }, take: 5 } } } }
        })
      }

      if (!integration || !integration.isEnabled || !integration.botEnabled) {
        return { replied: false, reason: 'Bot no habilitado o integración inactiva' }
      }

      const business = integration.business
      const reservationUrl = getPublicPageUrl(business.slug)

      // Registrar mensaje entrante en logs
      await prisma.whatsAppMessageLog.create({
        data: {
          businessId: business.id,
          integrationId: integration.id,
          direction: 'INBOUND',
          status: 'DELIVERED',
          provider: 'META',
          from,
          to: integration.phoneNumber || 'BARBEROS',
          messageBody: text
        }
      })

      // Actualizar o crear conversación y refrescar lastCustomerMessageAt
      await prisma.whatsAppConversation.upsert({
        where: {
          businessId_customerPhone: {
            businessId: business.id,
            customerPhone: from
          }
        },
        create: {
          businessId: business.id,
          customerPhone: from,
          state: 'IDLE',
          lastCustomerMessageAt: new Date()
        },
        update: {
          lastCustomerMessageAt: new Date()
        }
      })

      // Generar respuesta del bot
      let responseBody = integration.welcomeMessage || DEFAULT_WELCOME_BOT_MESSAGE
      responseBody = this.renderTemplate(responseBody, {
        businessName: business.name,
        barberia: business.name,
        bookingLink: reservationUrl,
        enlace_agenda: reservationUrl
      })

      // Si el cliente pide servicios o menú
      const lowerText = text.toLowerCase()
      if (lowerText.includes('1') || lowerText.includes('servicio') || lowerText.includes('precio')) {
        const servicesList = business.services
          .map((s) => `• *${s.name}*: $${Number(s.price).toLocaleString('es-CO')} (${s.duration} min)`)
          .join('\n')

        responseBody = `✂️ *Nuestros Servicios en ${business.name}:*\n\n${servicesList || 'Consulta nuestros servicios en línea.'}\n\n👉 *Agenda tu cita aquí:* ${reservationUrl}`
      }

      await this.sendDirectMessage({
        businessId: business.id,
        to: from,
        text: responseBody,
        tag: 'BOT_AUTO_REPLY'
      })

      return { replied: true }
    } catch (err: unknown) {
      console.error('Error en handleIncomingMessage:', err)
      return { replied: false, reason: err instanceof Error ? err.message : 'Error procesando mensaje' }
    }
  }
}
