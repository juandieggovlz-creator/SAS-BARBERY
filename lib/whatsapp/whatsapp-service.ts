import { getPublicPageUrl } from '@/lib/url'
import {
  formatDateTimeLocalized,
  resolveBusinessTimeZone,
  DEFAULT_BUSINESS_TIMEZONE,
  formatBusinessLocationLabel,
} from '@/lib/timezone'
import {
  buildSecureBookingManagementPathSuffix,
  buildSecureBookingManagementUrl,
} from '@/lib/booking/booking-token'
import {
  acquireWhatsAppSendLock,
  buildWhatsAppIdempotencyKey,
  finalizeWhatsAppSendLock,
  markWhatsAppMetaCallStarted,
} from './idempotency'
import { resolveActiveMetaTemplateVersion } from './meta-template-manager'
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
    tag,
    idempotencyKey,
    skipTemplate,
    interactiveInside24h,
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
    idempotencyKey?: string
    skipTemplate?: boolean
    interactiveInside24h?: WhatsAppInteractiveMessageSpec
  }): Promise<WhatsAppSendResult> {
    let lockedLogId: string | null = null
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

      // Adquisición atómica de lock persistente si se proporcionó `idempotencyKey`
      if (idempotencyKey) {
        const lock = await acquireWhatsAppSendLock({
          idempotencyKey,
          businessId,
          integrationId: integration.id,
          appointmentId: appointmentId || null,
          from: integration.phoneNumber || 'BARBEROS',
          to: normalizedTo,
          tag,
          initialBody: `[EN TRÁNSITO: ${tag}]`,
          metadata: { templateName },
        })
        if (!lock.acquired) {
          return {
            success: lock.reason === 'ALREADY_SENT' || lock.reason === 'IN_FLIGHT',
            messageId: lock.existingMetaMessageId || `deduplicated_${lock.reason || 'LOCKED'}`,
            ...(lock.reason === 'AMBIGUOUS_FAILURE_BLOCKED' || lock.reason === 'FAILED_NON_RETRYABLE'
              ? { error: `Envío bloqueado por idempotencia (${lock.reason})` }
              : {}),
          }
        }
        lockedLogId = lock.logId || null
      }

      // Consultar estado de la plantilla en el registro local sincronizado de Meta
      const templatesData = (integration.metaTemplatesData as Record<string, { status?: string }>) || {}
      const templateRecord = templatesData[templateName]
      const isTemplateApproved = !skipTemplate && templateRecord?.status === 'APPROVED'

      const isInside24h = await this.isWithin24HourWindow(businessId, normalizedTo)

      let result: WhatsAppSendResult
      let sentMode: 'TEMPLATE' | 'TEXT' | 'INTERACTIVE'
      let isNetworkException = false

      if (isTemplateApproved) {
        sentMode = 'TEMPLATE'
        if (lockedLogId) {
          await markWhatsAppMetaCallStarted(lockedLogId, { mode: 'TEMPLATE', templateName, isInside24h })
        }
        try {
          result = await MetaCloudProvider.sendTemplateMessage({
            phoneNumberId: integration.metaPhoneNumberId,
            accessToken: decryptedAccessToken,
            to: normalizedTo,
            templateName,
            languageCode: 'es',
            components: templateComponents
          })
        } catch (netErr: unknown) {
          isNetworkException = true
          result = {
            success: false,
            error: netErr instanceof Error ? netErr.message : 'Network error calling Meta API',
          }
        }
      } else if (isInside24h && interactiveInside24h) {
        sentMode = 'INTERACTIVE'
        if (lockedLogId) {
          await markWhatsAppMetaCallStarted(lockedLogId, { mode: 'INTERACTIVE', templateName, isInside24h })
        }
        try {
          result = await MetaCloudProvider.sendInteractiveMessage({
            phoneNumberId: integration.metaPhoneNumberId,
            accessToken: decryptedAccessToken,
            to: normalizedTo,
            interactive: interactiveInside24h,
          })
        } catch (netErr: unknown) {
          isNetworkException = true
          result = {
            success: false,
            error: netErr instanceof Error ? netErr.message : 'Network error calling Meta API',
          }
        }
      } else if (isInside24h) {
        sentMode = 'TEXT'
        if (lockedLogId) {
          await markWhatsAppMetaCallStarted(lockedLogId, { mode: 'TEXT', templateName, isInside24h })
        }
        try {
          result = await MetaCloudProvider.sendTextMessage({
            phoneNumberId: integration.metaPhoneNumberId,
            accessToken: decryptedAccessToken,
            to: normalizedTo,
            text: fallbackText
          })
        } catch (netErr: unknown) {
          isNetworkException = true
          result = {
            success: false,
            error: netErr instanceof Error ? netErr.message : 'Network error calling Meta API',
          }
        }
      } else {
        const errorMsg = `No se puede enviar ${tag}: La plantilla ${templateName} no está aprobada en Meta y el usuario está fuera de la ventana de 24h.`
        console.warn(`[WhatsAppService] ${errorMsg}`)

        if (lockedLogId) {
          await finalizeWhatsAppSendLock({
            logId: lockedLogId,
            result: { success: false, error: errorMsg },
            messageBody: fallbackText,
            mode: 'TEXT',
            templateName,
            isInside24h: false,
            extraPayload: { templateStatus: templateRecord?.status || 'NOT_CREATED' },
          })
        } else {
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
        }

        return { success: false, error: errorMsg }
      }

      const finalBody = sentMode === 'TEMPLATE' ? `[PLANTILLA META: ${templateName}]` : fallbackText

      if (lockedLogId) {
        await finalizeWhatsAppSendLock({
          logId: lockedLogId,
          result,
          messageBody: finalBody,
          mode: sentMode,
          templateName,
          isInside24h,
          isNetworkException,
        })
      } else {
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
            messageBody: finalBody,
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
      }

      return result
    } catch (err: unknown) {
      console.error('Error en sendSmartMessage:', err)
      const errMsg = err instanceof Error ? err.message : 'Error al enviar mensaje'
      if (lockedLogId) {
        await finalizeWhatsAppSendLock({
          logId: lockedLogId,
          result: { success: false, error: errMsg },
          isNetworkException: true,
        }).catch(() => {})
      }
      return { success: false, error: errMsg }
    }
  }

  /**
   * Envía un mensaje directo de texto plano (con idempotencia opcional para alertas/notificaciones)
   */
  static async sendDirectMessage({
    businessId,
    to,
    text,
    appointmentId,
    tag,
    idempotencyKey,
  }: {
    businessId: string
    to: string
    text: string
    appointmentId?: string
    tag?: string
    idempotencyKey?: string
  }): Promise<WhatsAppSendResult> {
    let lockedLogId: string | null = null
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

      if (idempotencyKey) {
        const lock = await acquireWhatsAppSendLock({
          idempotencyKey,
          businessId,
          integrationId: integration.id,
          appointmentId: appointmentId || null,
          from: integration.phoneNumber || 'BARBEROS',
          to: normalizedTo,
          tag: tag || 'DIRECT_MESSAGE',
          initialBody: text,
        })
        if (!lock.acquired) {
          return {
            success: lock.reason === 'ALREADY_SENT' || lock.reason === 'IN_FLIGHT',
            messageId: lock.existingMetaMessageId || `deduplicated_${lock.reason || 'LOCKED'}`,
          }
        }
        lockedLogId = lock.logId || null
        if (lockedLogId) {
          await markWhatsAppMetaCallStarted(lockedLogId, { mode: 'TEXT' })
        }
      }

      let result: WhatsAppSendResult
      let isNetworkException = false
      try {
        result = await MetaCloudProvider.sendTextMessage({
          phoneNumberId: integration.metaPhoneNumberId,
          accessToken: decryptedAccessToken,
          to: normalizedTo,
          text
        })
      } catch (netErr: unknown) {
        isNetworkException = true
        result = {
          success: false,
          error: netErr instanceof Error ? netErr.message : 'Network error calling Meta API',
        }
      }

      if (lockedLogId) {
        await finalizeWhatsAppSendLock({
          logId: lockedLogId,
          result,
          messageBody: text,
          mode: 'TEXT',
          isNetworkException,
        })
      } else {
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
      }

      return result
    } catch (err: unknown) {
      console.error('Error en sendDirectMessage:', err)
      const error = err instanceof Error ? err.message : 'Error al enviar mensaje'
      if (lockedLogId) {
        await finalizeWhatsAppSendLock({
          logId: lockedLogId,
          result: { success: false, error },
          isNetworkException: true,
        }).catch(() => {})
      }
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
              company: { select: { name: true } },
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

      if (integration.notifyOnConfirmation === false) {
        return { success: true, messageId: 'skipped_by_owner_toggle' }
      }

      if (appt.client && appt.client.whatsappConsent === false) {
        return { success: false, error: 'El cliente ha revocado el consentimiento para recibir mensajes por WhatsApp' }
      }

      const clientPhone = this.normalizePhoneNumber(appt.client?.phone)
      if (!clientPhone) {
        return { success: false, error: 'El cliente no tiene un teléfono válido registrado' }
      }

      const financials = resolveAppointmentFinancials(appt)
      const depositConfig = parseBusinessDepositConfig(appt.business)
      const requiresDeposit = financials.depositRequired > 0
      const isDepositApproved = financials.isDepositApproved

      const isHold = requiresDeposit && !isDepositApproved
      const confirmationTag = isHold ? 'CONFIRMATION_HOLD' : 'CONFIRMATION_APPROVED'

      const businessTz = resolveBusinessTimeZone(appt.business.timezone)
      const { formattedDate, formattedTime } = this.formatDateTime(new Date(appt.date), businessTz)
      const tokenVersion = Number(financials.meta.managementTokenVersion || 1)
      const idempotencyKey = buildWhatsAppIdempotencyKey(confirmationTag, appt.id, `v${tokenVersion}`)

      const securePathSuffix = buildSecureBookingManagementPathSuffix({
        slug: appt.business.slug,
        appointmentId: appt.id,
        businessId: appt.businessId,
        reservationCode: appt.reservationCode,
        appointmentDate: new Date(appt.date),
        tokenVersion,
      })
      const reservationUrl = buildSecureBookingManagementUrl({
        slug: appt.business.slug,
        appointmentId: appt.id,
        businessId: appt.businessId,
        reservationCode: appt.reservationCode,
        appointmentDate: new Date(appt.date),
        tokenVersion,
      })

      const rawServiceNames = financials.serviceNamesJoined || appt.service?.name || 'Servicio Barbería'
      const totalDurationMin = Number(financials.totalDuration || appt.service?.duration || 30)
      const serviceDisplay = `${rawServiceNames} (${totalDurationMin} min)`
      const totalPriceDisplay =
        requiresDeposit && isDepositApproved
          ? `$${Number(financials.totalPrice).toLocaleString('es-CO')} COP (Anticipo: $${Number(financials.depositPaidAmount).toLocaleString('es-CO')} · Saldo: $${Number(financials.remainingBalance).toLocaleString('es-CO')})`
          : `$${Number(financials.totalPrice).toLocaleString('es-CO')} COP`
      const barberName = (appt.barber?.name || 'Profesional asignado').trim()
      const clientName = (appt.client?.name || 'Cliente').trim()
      const locationLabel = formatBusinessLocationLabel(appt.business.name, appt.business.company?.name)
      const branchLabelV1 =
        appt.business.company?.name &&
        appt.business.company.name.trim().toLowerCase() !== appt.business.name.trim().toLowerCase()
          ? appt.business.name.trim()
          : 'Principal'

      let renderedBody = ''
      if (isHold) {
        const methodsText = formatPaymentMethodsSummary(depositConfig)
        const holdMinutes = depositConfig.paymentMethods.holdMinutes || 30
        renderedBody = `⏳ *Reserva temporal pendiente de anticipo*

Hola *${clientName}*, hemos reservado temporalmente tu horario en *${locationLabel}* 💈

📅 *Fecha:* ${formattedDate}
⏰ *Hora:* ${formattedTime}
💈 *Profesional:* ${barberName}
✂️ *Servicios:* ${serviceDisplay}
💰 *Total:* ${totalPriceDisplay}
💳 *Anticipo requerido:* $${Number(financials.depositRequired).toLocaleString('es-CO')} COP
💵 *Saldo en barbería:* $${Number(financials.remainingBalance).toLocaleString('es-CO')} COP
🔖 *Código:* ${appt.reservationCode}

${methodsText ? `📌 *Medios de pago autorizados:*\n${methodsText}\n\n` : ''}⚠️ *Importante:* Tu turno queda bloqueado por *${holdMinutes} minutos*. Envía la imagen del comprobante directamente por este chat o súbela en tu enlace seguro:
${reservationUrl}

_Tu cita quedará confirmada definitivamente una vez la barbería verifique el comprobante._`
      } else {
        const templateToUse = integration.confirmTemplate || DEFAULT_CONFIRM_TEMPLATE
        renderedBody = this.renderTemplate(templateToUse, {
          clientName,
          cliente: clientName,
          businessName: locationLabel,
          barberia: locationLabel,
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
          renderedBody += `\n\n✅ *Anticipo verificado:* $${Number(financials.depositPaidAmount).toLocaleString('es-CO')} COP\n💵 *Saldo pendiente en barbería:* $${Number(financials.remainingBalance).toLocaleString('es-CO')} COP`
        }
      }

      const templatesData = (integration.metaTemplatesData as Record<string, { status?: string }>) || {}
      const resolvedTpl = resolveActiveMetaTemplateVersion(templatesData, 'confirmation')

      const metaComponentsV2 = [
        {
          type: 'body' as const,
          parameters: [
            { type: 'text' as const, text: clientName },
            { type: 'text' as const, text: locationLabel },
            { type: 'text' as const, text: formattedDate },
            { type: 'text' as const, text: formattedTime },
            { type: 'text' as const, text: barberName },
            { type: 'text' as const, text: serviceDisplay },
            { type: 'text' as const, text: totalPriceDisplay },
            { type: 'text' as const, text: appt.reservationCode },
          ],
        },
        {
          type: 'button' as const,
          sub_type: 'url' as const,
          index: 0,
          parameters: [{ type: 'text' as const, text: securePathSuffix }],
        },
      ]

      const metaComponentsV1 = [
        {
          type: 'body' as const,
          parameters: [
            { type: 'text' as const, text: clientName },
            { type: 'text' as const, text: appt.business.company?.name?.trim() || appt.business.name.trim() },
            { type: 'text' as const, text: branchLabelV1 },
            { type: 'text' as const, text: formattedDate },
            { type: 'text' as const, text: formattedTime },
            { type: 'text' as const, text: barberName },
            { type: 'text' as const, text: serviceDisplay },
            { type: 'text' as const, text: totalPriceDisplay },
            { type: 'text' as const, text: appt.reservationCode },
          ],
        },
        {
          type: 'button' as const,
          sub_type: 'url' as const,
          index: 0,
          parameters: [{ type: 'text' as const, text: securePathSuffix }],
        },
      ]

      // 1. Envío al cliente con idempotencia atómica en PostgreSQL
      // REGLA DE ANTICIPOS: si está en HOLD sin pago verificado, NO usar plantilla de "Confirmada con éxito"
      const clientResult = await this.sendSmartMessage({
        businessId: appt.businessId,
        to: clientPhone,
        templateName: resolvedTpl.templateName,
        templateComponents: resolvedTpl.version === 'v1' ? metaComponentsV1 : metaComponentsV2,
        fallbackText: renderedBody,
        appointmentId: appt.id,
        tag: confirmationTag,
        idempotencyKey,
        skipTemplate: isHold,
      })

      // 2. Notificación interna opcional al teléfono del negocio (también idempotente por cita)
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
              text: isHold
                ? `${businessAlertBody}\n\n⏳ *Estado:* Pendiente de anticipo ($${Number(financials.depositRequired).toLocaleString('es-CO')} COP)`
                : businessAlertBody,
              appointmentId: appt.id,
              tag: 'BUSINESS_NEW_BOOKING_ALERT',
              idempotencyKey: buildWhatsAppIdempotencyKey('BUSINESS_NEW_BOOKING_ALERT', appt.id),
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
              company: { select: { name: true } },
            }
          }
        }
      })

      if (!appt) {
        return { success: false, error: 'Cita no encontrada' }
      }

      if (appt.status === 'CANCELLED' || appt.status === 'COMPLETED' || appt.status === 'NO_SHOW') {
        return { success: false, error: `No se envía recordatorio para citas con estado ${appt.status}` }
      }

      if (new Date(appt.date).getTime() <= Date.now()) {
        return { success: false, error: 'No se envía recordatorio para citas cuyo horario ya pasó' }
      }

      const integration = appt.business.whatsAppIntegration
      if (!integration || !integration.isEnabled || integration.provider !== 'META' || (integration.reminderHoursBefore || 0) <= 0) {
        return { success: false, error: 'Flujo de recordatorios desactivado o no configurado' }
      }

      if (integration.notifyOnReminder === false) {
        return { success: true, messageId: 'skipped_by_owner_toggle' }
      }

      if (appt.client && appt.client.whatsappConsent === false) {
        return { success: false, error: 'El cliente ha revocado el consentimiento para recibir mensajes por WhatsApp' }
      }

      const clientPhone = this.normalizePhoneNumber(appt.client?.phone)
      if (!clientPhone) {
        return { success: false, error: 'El cliente no tiene un teléfono válido' }
      }

      const financials = resolveAppointmentFinancials(appt)
      if (financials.depositRequired > 0 && !financials.isDepositApproved) {
        return { success: false, error: 'La reserva tiene anticipo obligatorio pendiente; no se envía recordatorio regular' }
      }
      const businessTz = resolveBusinessTimeZone(appt.business.timezone)
      const { formattedDate, formattedTime } = this.formatDateTime(new Date(appt.date), businessTz)
      const tokenVersion = Number(financials.meta.managementTokenVersion || 1)

      const securePathSuffix = buildSecureBookingManagementPathSuffix({
        slug: appt.business.slug,
        appointmentId: appt.id,
        businessId: appt.businessId,
        reservationCode: appt.reservationCode,
        appointmentDate: new Date(appt.date),
        tokenVersion,
      })
      const reservationUrl = buildSecureBookingManagementUrl({
        slug: appt.business.slug,
        appointmentId: appt.id,
        businessId: appt.businessId,
        reservationCode: appt.reservationCode,
        appointmentDate: new Date(appt.date),
        tokenVersion,
      })

      const rawServiceNames = financials.serviceNamesJoined || appt.service?.name || 'Servicio Barbería'
      const totalDurationMin = Number(financials.totalDuration || appt.service?.duration || 30)
      const serviceDisplay = `${rawServiceNames} (${totalDurationMin} min)`
      const barberName = (appt.barber?.name || 'Tu barbero').trim()
      const clientName = (appt.client?.name || 'Cliente').trim()
      const locationLabel = formatBusinessLocationLabel(appt.business.name, appt.business.company?.name)
      const branchLabelV1 =
        appt.business.company?.name &&
        appt.business.company.name.trim().toLowerCase() !== appt.business.name.trim().toLowerCase()
          ? appt.business.name.trim()
          : 'Principal'

      const templateToUse = integration.reminderTemplate || DEFAULT_REMINDER_TEMPLATE
      const renderedBody = this.renderTemplate(templateToUse, {
        clientName,
        cliente: clientName,
        businessName: locationLabel,
        barberia: locationLabel,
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

      const templatesData = (integration.metaTemplatesData as Record<string, { status?: string }>) || {}
      const resolvedTpl = resolveActiveMetaTemplateVersion(templatesData, 'reminder')

      const metaComponentsV2 = [
        {
          type: 'body' as const,
          parameters: [
            { type: 'text' as const, text: clientName },
            { type: 'text' as const, text: locationLabel },
            { type: 'text' as const, text: formattedDate },
            { type: 'text' as const, text: formattedTime },
            { type: 'text' as const, text: barberName },
            { type: 'text' as const, text: serviceDisplay },
            { type: 'text' as const, text: appt.reservationCode },
          ],
        },
        {
          type: 'button' as const,
          sub_type: 'quick_reply' as const,
          index: 0,
          parameters: [{ type: 'payload' as const, payload: `CONFIRM_${appt.id}` }],
        },
        {
          type: 'button' as const,
          sub_type: 'quick_reply' as const,
          index: 1,
          parameters: [{ type: 'payload' as const, payload: `RESCHEDULE_${appt.id}` }],
        },
        {
          type: 'button' as const,
          sub_type: 'quick_reply' as const,
          index: 2,
          parameters: [{ type: 'payload' as const, payload: `CANCEL_${appt.id}` }],
        },
        {
          type: 'button' as const,
          sub_type: 'url' as const,
          index: 3,
          parameters: [{ type: 'text' as const, text: securePathSuffix }],
        },
      ]

      const metaComponentsV1 = [
        {
          type: 'body' as const,
          parameters: [
            { type: 'text' as const, text: clientName },
            { type: 'text' as const, text: appt.business.company?.name?.trim() || appt.business.name.trim() },
            { type: 'text' as const, text: branchLabelV1 },
            { type: 'text' as const, text: formattedDate },
            { type: 'text' as const, text: formattedTime },
            { type: 'text' as const, text: barberName },
            { type: 'text' as const, text: serviceDisplay },
            { type: 'text' as const, text: appt.reservationCode },
          ],
        },
        {
          type: 'button' as const,
          sub_type: 'quick_reply' as const,
          index: 0,
          parameters: [{ type: 'payload' as const, payload: `CONFIRM_${appt.id}` }],
        },
        {
          type: 'button' as const,
          sub_type: 'quick_reply' as const,
          index: 1,
          parameters: [{ type: 'payload' as const, payload: `RESCHEDULE_${appt.id}` }],
        },
        {
          type: 'button' as const,
          sub_type: 'quick_reply' as const,
          index: 2,
          parameters: [{ type: 'payload' as const, payload: `CANCEL_${appt.id}` }],
        },
      ]

      // Clave única ligada al instante exacto de la cita: si reprograma, recibirá recordatorio para la nueva fecha
      const idempotencyKey = buildWhatsAppIdempotencyKey('REMINDER', appt.id, new Date(appt.date).toISOString())

      // Si el cliente YA confirmó su asistencia previamente y estamos dentro de la ventana de 24h de Meta,
      // evitamos volver a pedirle "Sí, asistiré" y enviamos un recordatorio limpio con opciones opcionales.
      const isInside24h = await this.isWithin24HourWindow(appt.businessId, clientPhone)
      const skipTemplateBecauseAlreadyConfirmed = Boolean(appt.clientConfirmedAttendance && isInside24h)
      const alreadyConfirmedInteractive: WhatsAppInteractiveMessageSpec | undefined =
        skipTemplateBecauseAlreadyConfirmed
          ? {
              type: 'button',
              headerText: 'Recordatorio de tu cita',
              bodyText: `🔔 Hola *${clientName}*, te recordamos tu próxima cita en *${locationLabel}*.\n\n✅ *Tu asistencia ya está confirmada.*\n📅 *Fecha:* ${formattedDate}\n⏰ *Hora:* ${formattedTime}\n💈 *Profesional:* ${barberName}\n✂️ *Servicios:* ${serviceDisplay}\n🔖 *Código:* ${appt.reservationCode}\n\n📲 *Gestionar en web:* ${reservationUrl}`,
              footerText: 'Te esperamos puntualmente',
              buttons: [
                { id: `RESCHEDULE_${appt.id}`, title: '🔄 Reprogramar' },
                { id: `CANCEL_${appt.id}`, title: '❌ Cancelar cita' },
              ],
            }
          : undefined

      return await this.sendSmartMessage({
        businessId: appt.businessId,
        to: clientPhone,
        templateName: resolvedTpl.templateName,
        templateComponents: resolvedTpl.version === 'v1' ? metaComponentsV1 : metaComponentsV2,
        fallbackText: renderedBody,
        appointmentId: appt.id,
        tag: 'REMINDER',
        idempotencyKey,
        skipTemplate: skipTemplateBecauseAlreadyConfirmed,
        interactiveInside24h: alreadyConfirmedInteractive,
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
              company: { select: { name: true } },
            }
          }
        }
      })

      if (!appt || !appt.business.whatsAppIntegration?.isEnabled) {
        return { success: false, error: 'Cita no encontrada o WhatsApp desactivado' }
      }

      const integration = appt.business.whatsAppIntegration
      if (integration.notifyOnCancellation === false) {
        return { success: true, messageId: 'skipped_by_owner_toggle' }
      }

      if (appt.client && appt.client.whatsappConsent === false) {
        return { success: false, error: 'El cliente ha revocado el consentimiento para recibir mensajes por WhatsApp' }
      }

      const clientPhone = this.normalizePhoneNumber(appt.client?.phone)
      if (!clientPhone) return { success: false, error: 'Cliente sin teléfono válido' }

      const financials = resolveAppointmentFinancials(appt)
      const businessTz = resolveBusinessTimeZone(appt.business.timezone)
      const { formattedDate, formattedTime } = this.formatDateTime(new Date(appt.date), businessTz)
      const reservationUrl = getPublicPageUrl(appt.business.slug)
      const clientName = (appt.client?.name || 'Cliente').trim()
      const locationLabel = formatBusinessLocationLabel(appt.business.name, appt.business.company?.name)
      const barberName = (appt.barber?.name || 'tu barbero').trim()

      const renderedBody = this.renderTemplate(DEFAULT_CANCELLATION_TEMPLATE, {
        clientName,
        businessName: locationLabel,
        barberName,
        serviceName: financials.serviceNamesJoined || appt.service?.name || 'Servicio',
        date: formattedDate,
        time: formattedTime,
        bookingLink: reservationUrl
      })

      const templatesData = (integration.metaTemplatesData as Record<string, { status?: string }>) || {}
      const resolvedTpl = resolveActiveMetaTemplateVersion(templatesData, 'cancellation')

      const metaComponents = [
        {
          type: 'body' as const,
          parameters: [
            { type: 'text' as const, text: clientName },
            { type: 'text' as const, text: locationLabel },
            { type: 'text' as const, text: formattedDate },
            { type: 'text' as const, text: formattedTime },
            { type: 'text' as const, text: appt.reservationCode },
          ],
        },
        {
          type: 'button' as const,
          sub_type: 'url' as const,
          index: 0,
          parameters: [{ type: 'text' as const, text: appt.business.slug }],
        },
      ]

      const tokenVersion = Number(financials.meta.managementTokenVersion || 1)
      return await this.sendSmartMessage({
        businessId: appt.businessId,
        to: clientPhone,
        templateName: resolvedTpl.templateName,
        templateComponents: metaComponents,
        fallbackText: renderedBody,
        appointmentId: appt.id,
        tag: 'CANCELLATION',
        idempotencyKey: buildWhatsAppIdempotencyKey('CANCELLATION', appt.id, `v${tokenVersion}`),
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
              company: { select: { name: true } },
            }
          }
        }
      })

      if (!appt || !appt.business.whatsAppIntegration?.isEnabled) {
        return { success: false, error: 'Cita no encontrada o WhatsApp desactivado' }
      }

      const integration = appt.business.whatsAppIntegration
      if (integration.notifyOnReschedule === false) {
        return { success: true, messageId: 'skipped_by_owner_toggle' }
      }

      if (appt.client && appt.client.whatsappConsent === false) {
        return { success: false, error: 'El cliente ha revocado el consentimiento para recibir mensajes por WhatsApp' }
      }

      const clientPhone = this.normalizePhoneNumber(appt.client?.phone)
      if (!clientPhone) return { success: false, error: 'Cliente sin teléfono' }

      const financials = resolveAppointmentFinancials(appt)
      const businessTz = resolveBusinessTimeZone(appt.business.timezone)
      const targetDate = new Date(newDate)
      const { formattedDate, formattedTime } = this.formatDateTime(targetDate, businessTz)
      const tokenVersion = Number(financials.meta.managementTokenVersion || 1)

      const securePathSuffix = buildSecureBookingManagementPathSuffix({
        slug: appt.business.slug,
        appointmentId: appt.id,
        businessId: appt.businessId,
        reservationCode: appt.reservationCode,
        appointmentDate: targetDate,
        tokenVersion,
      })
      const reservationUrl = buildSecureBookingManagementUrl({
        slug: appt.business.slug,
        appointmentId: appt.id,
        businessId: appt.businessId,
        reservationCode: appt.reservationCode,
        appointmentDate: targetDate,
        tokenVersion,
      })

      const clientName = (appt.client?.name || 'Cliente').trim()
      const locationLabel = formatBusinessLocationLabel(appt.business.name, appt.business.company?.name)
      const barberName = (appt.barber?.name || 'tu barbero').trim()
      const rawServiceNames = financials.serviceNamesJoined || appt.service?.name || 'Servicio'
      const totalDurationMin = Number(financials.totalDuration || appt.service?.duration || 30)
      const serviceDisplay = `${rawServiceNames} (${totalDurationMin} min)`

      const renderedBody = this.renderTemplate(DEFAULT_RESCHEDULE_TEMPLATE, {
        clientName,
        businessName: locationLabel,
        barberName,
        serviceName: serviceDisplay,
        date: formattedDate,
        time: formattedTime,
        reservationCode: appt.reservationCode,
        bookingLink: reservationUrl
      })

      const templatesData = (integration.metaTemplatesData as Record<string, { status?: string }>) || {}
      const resolvedTpl = resolveActiveMetaTemplateVersion(templatesData, 'reschedule')

      const metaComponents = [
        {
          type: 'body' as const,
          parameters: [
            { type: 'text' as const, text: clientName },
            { type: 'text' as const, text: locationLabel },
            { type: 'text' as const, text: formattedDate },
            { type: 'text' as const, text: formattedTime },
            { type: 'text' as const, text: barberName },
            { type: 'text' as const, text: serviceDisplay },
            { type: 'text' as const, text: appt.reservationCode },
          ],
        },
        {
          type: 'button' as const,
          sub_type: 'url' as const,
          index: 0,
          parameters: [{ type: 'text' as const, text: securePathSuffix }],
        },
      ]

      return await this.sendSmartMessage({
        businessId: appt.businessId,
        to: clientPhone,
        templateName: resolvedTpl.templateName,
        templateComponents: metaComponents,
        fallbackText: renderedBody,
        appointmentId: appt.id,
        tag: 'RESCHEDULE',
        idempotencyKey: buildWhatsAppIdempotencyKey('RESCHEDULE', appt.id, targetDate.toISOString()),
      })
    } catch (err) {
      console.error('Error en sendAppointmentRescheduled:', err)
      return { success: false, error: 'Error al enviar reprogramación' }
    }
  }

  /**
   * Notifica al cliente cuando un comprobante de anticipo es rechazado por la barbería
   */
  static async sendDepositRejectedNotification(
    appointmentId: string,
    rejectionReason: string,
    cancelled: boolean
  ): Promise<WhatsAppSendResult> {
    try {
      const appt = await prisma.appointment.findUnique({
        where: { id: appointmentId },
        include: {
          client: true,
          business: { include: { whatsAppIntegration: true, company: { select: { name: true } } } },
        },
      })
      if (!appt || !appt.business.whatsAppIntegration?.isEnabled) {
        return { success: false, error: 'WhatsApp desactivado' }
      }
      if (appt.client && appt.client.whatsappConsent === false) {
        return { success: false, error: 'Consentimiento revocado' }
      }
      const clientPhone = this.normalizePhoneNumber(appt.client?.phone)
      if (!clientPhone) return { success: false, error: 'Cliente sin teléfono válido' }

      const financials = resolveAppointmentFinancials(appt)
      const locationLabel = formatBusinessLocationLabel(appt.business.name, appt.business.company?.name)
      const manageUrl = buildSecureBookingManagementUrl({
        slug: appt.business.slug,
        appointmentId: appt.id,
        businessId: appt.businessId,
        reservationCode: appt.reservationCode,
        appointmentDate: new Date(appt.date),
        tokenVersion: Number(financials.meta.managementTokenVersion || 1),
      })

      const text = cancelled
        ? `⚠️ *Comprobante de anticipo no validado en ${locationLabel}*\n\nHola *${appt.client?.name || 'Cliente'}*, no pudimos validar el comprobante de tu reserva *${appt.reservationCode}*.\n\n📌 *Motivo:* ${rejectionReason}\n\nEl turno fue liberado. Puedes agendar una nueva cita en:\n${getPublicPageUrl(appt.business.slug)}`
        : `⚠️ *Revisemos tu comprobante de anticipo en ${locationLabel}*\n\nHola *${appt.client?.name || 'Cliente'}*, no pudimos validar el comprobante de tu reserva *${appt.reservationCode}*.\n\n📌 *Motivo:* ${rejectionReason}\n\n📲 Por favor envía nuevamente la imagen del comprobante por este chat o súbela en tu enlace seguro:\n${manageUrl}`

      return await this.sendDirectMessage({
        businessId: appt.businessId,
        to: clientPhone,
        text,
        appointmentId: appt.id,
        tag: 'DEPOSIT_REJECTED',
        idempotencyKey: buildWhatsAppIdempotencyKey('DEPOSIT_REJECTED', appt.id, String(Date.now())),
      })
    } catch (err) {
      console.error('Error en sendDepositRejectedNotification:', err)
      return { success: false, error: 'Error notificando rechazo de anticipo' }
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
              company: { select: { name: true } },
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

      const financials = resolveAppointmentFinancials(appt)
      const locationLabel = formatBusinessLocationLabel(appt.business.name, appt.business.company?.name)

      const renderedBody = this.renderTemplate(DEFAULT_THANKYOU_TEMPLATE, {
        clientName: appt.client?.name || 'Cliente',
        businessName: locationLabel,
        barberName: appt.barber?.name || 'tu barbero',
        serviceName: financials.serviceNamesJoined || appt.service?.name || 'tu servicio'
      })

      return await this.sendDirectMessage({
        businessId: appt.businessId,
        to: clientPhone,
        text: renderedBody,
        appointmentId: appt.id,
        tag: 'POST_SERVICE_THANK_YOU',
        idempotencyKey: buildWhatsAppIdempotencyKey('THANK_YOU', appt.id),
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
