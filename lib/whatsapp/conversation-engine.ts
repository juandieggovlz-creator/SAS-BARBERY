import { getPublicPageUrl } from '@/lib/url'
import {
  createZonedDate,
  getZonedDateParts,
  DEFAULT_BUSINESS_TIMEZONE,
  resolveBusinessTimeZone
} from '@/lib/timezone'
import { buildSecureBookingManagementUrl } from '@/lib/booking/booking-token'
import { Prisma } from '@prisma/client'
import { prisma } from '../prisma'
import { WhatsAppAvailabilityHelper } from './availability-helper'
import { WhatsAppService } from './whatsapp-service'
import {
  WhatsAppInteractiveListRow,
  WhatsAppInteractiveListSection,
  WhatsAppInteractiveMessageSpec,
} from './types'
import { parseSchedule } from '@/lib/schedule'
import {
  BookingEngineError,
  createCentralizedBooking,
  normalizeCustomerPhone,
  rescheduleCentralizedBooking,
  resolveAppointmentCancellation,
} from '@/lib/booking/booking-engine'
import {
  calculateDepositAmount,
  formatPaymentMethodsSummary,
  parseBusinessDepositConfig,
} from '@/lib/booking/deposit-config'
import { resolveAppointmentFinancials } from '@/lib/booking/booking-metadata'

export interface IncomingMessageContext {
  from: string // Teléfono del cliente
  text: string
  businessId: string
  interactiveType?: 'button_reply' | 'list_reply' | 'template_button' | null
  interactiveId?: string
  interactiveTitle?: string
  interactiveDescription?: string
  messageId?: string
  senderName?: string
}

export interface ConversationSessionMeta {
  // Contexto multisede
  selectedBranchId?: string | null
  branchName?: string | null
  branchSelectionPending?: boolean
  branchPage?: number
  branchMap?: Record<string, string>

  // Carrito persistente de múltiples servicios
  selectedServiceIds?: string[]
  browsingAdditionalServices?: boolean
  servicePage?: number
  services?: Record<string, string>

  // Selección de barbero
  barberStepShown?: boolean
  barberPage?: number
  barbers?: Record<string, string>

  // Selección de fecha (listas + fecha personalizada)
  dateOffsetDays?: number
  awaitingCustomDate?: boolean
  dates?: Record<string, string>

  // Selección de horario paginado
  slotPage?: number
  slots?: Record<string, { timeStr: string; barberId: string; displayTime: string }>
  confirmedSlot?: { timeStr: string; barberId: string; displayTime: string }

  // Identificación explícita del cliente (sin depender del apodo de WhatsApp)
  clientNameStep?: 'CONFIRMING' | 'ENTERING' | null
  confirmedClientName?: string | null
  existingClientId?: string | null
  existingClientName?: string | null
  clientNameConfirmed?: boolean

  // Edición sin pérdida de progreso desde el resumen
  editingStepMenuOpen?: boolean

  // Gestión de citas activas y confirmación de cancelación
  apptPage?: number
  appointments?: Record<string, string>
  pendingCancelConfirmation?: boolean
  pendingCancelAppointmentId?: string
}

const SPANISH_MONTHS: Record<string, number> = {
  enero: 1,
  ene: 1,
  febrero: 2,
  feb: 2,
  marzo: 3,
  mar: 3,
  abril: 4,
  abr: 4,
  mayo: 5,
  may: 5,
  junio: 6,
  jun: 6,
  julio: 7,
  jul: 7,
  agosto: 8,
  ago: 8,
  septiembre: 9,
  setiembre: 9,
  sep: 9,
  set: 9,
  octubre: 10,
  oct: 10,
  noviembre: 11,
  nov: 11,
  diciembre: 12,
  dic: 12,
}

const SHORT_WEEKDAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
const FULL_WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
const SHORT_MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
const FULL_MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
]

function pad2(n: number): string {
  return n.toString().padStart(2, '0')
}

function formatReadableDateStr(dateStr: string): { shortTitle: string; longLabel: string } {
  const [y, m, d] = dateStr.split('-').map(Number)
  if (!y || !m || !d) return { shortTitle: dateStr, longLabel: dateStr }

  const dateObj = new Date(y, m - 1, d, 12, 0, 0)
  const now = new Date()
  const todayStr = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
  const tmr = new Date(now)
  tmr.setDate(now.getDate() + 1)
  const tomorrowStr = `${tmr.getFullYear()}-${pad2(tmr.getMonth() + 1)}-${pad2(tmr.getDate())}`

  const shortDay = SHORT_WEEKDAYS[dateObj.getDay()]
  const fullDay = FULL_WEEKDAYS[dateObj.getDay()]
  const shortMonth = SHORT_MONTHS[dateObj.getMonth()]
  const fullMonth = FULL_MONTHS[dateObj.getMonth()]

  let shortTitle = `${shortDay} ${d} de ${shortMonth}`
  if (dateStr === todayStr) {
    shortTitle = `Hoy · ${shortDay} ${d} ${shortMonth}`
  } else if (dateStr === tomorrowStr) {
    shortTitle = `Mañana · ${shortDay} ${d} ${shortMonth}`
  }

  const longLabel = `${fullDay} ${d} de ${fullMonth} de ${y}`
  return { shortTitle, longLabel }
}

/**
 * Parsea fechas personalizadas escritas por el cliente:
 * - YYYY-MM-DD (2026-12-15)
 * - DD/MM/YYYY o DD-MM-YYYY (15/12/2026)
 * - DD/MM o DD-MM (15/12)
 * - Texto natural ("15 de diciembre", "hoy", "mañana", "pasado mañana")
 */
export function parseFlexibleCustomDate(input: string, referenceNow = new Date()): string | null {
  const clean = (input || '').trim().toLowerCase()
  if (!clean) return null

  const today = new Date(referenceNow.getFullYear(), referenceNow.getMonth(), referenceNow.getDate())

  if (clean === 'hoy') {
    return `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`
  }
  if (clean === 'mañana' || clean === 'manana') {
    const d = new Date(today)
    d.setDate(today.getDate() + 1)
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  }
  if (clean === 'pasado mañana' || clean === 'pasado manana') {
    const d = new Date(today)
    d.setDate(today.getDate() + 2)
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  }

  // YYYY-MM-DD
  const isoMatch = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/)
  if (isoMatch) {
    const year = Number(isoMatch[1])
    const month = Number(isoMatch[2])
    const day = Number(isoMatch[3])
    const candidate = new Date(year, month - 1, day)
    if (
      candidate.getFullYear() === year &&
      candidate.getMonth() === month - 1 &&
      candidate.getDate() === day
    ) {
      return `${year}-${pad2(month)}-${pad2(day)}`
    }
    return null
  }

  // DD/MM/YYYY o DD-MM-YYYY (o año de 2 dígitos)
  const dmyMatch = clean.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?$/)
  if (dmyMatch) {
    const day = Number(dmyMatch[1])
    const month = Number(dmyMatch[2])
    let year = dmyMatch[3] ? Number(dmyMatch[3]) : today.getFullYear()
    if (year < 100) year += 2000

    let candidate = new Date(year, month - 1, day)
    if (
      candidate.getFullYear() !== year ||
      candidate.getMonth() !== month - 1 ||
      candidate.getDate() !== day
    ) {
      return null
    }
    // Si no especificó año y esa fecha ya pasó este año, asumir el próximo año
    if (!dmyMatch[3] && candidate.getTime() < today.getTime()) {
      year += 1
      candidate = new Date(year, month - 1, day)
    }
    return `${year}-${pad2(month)}-${pad2(day)}`
  }

  // "15 de diciembre" o "15 dic 2026"
  const textMatch = clean.match(/(\d{1,2})\s*(?:de\s+)?([a-záéíóú]+)(?:\s*(?:de\s+|del\s+)?(\d{4}))?/)
  if (textMatch) {
    const day = Number(textMatch[1])
    const monthKey = textMatch[2].normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    const month = SPANISH_MONTHS[monthKey]
    if (month) {
      let year = textMatch[3] ? Number(textMatch[3]) : today.getFullYear()
      let candidate = new Date(year, month - 1, day)
      if (
        candidate.getFullYear() === year &&
        candidate.getMonth() === month - 1 &&
        candidate.getDate() === day
      ) {
        if (!textMatch[3] && candidate.getTime() < today.getTime()) {
          year += 1
          candidate = new Date(year, month - 1, day)
        }
        return `${year}-${pad2(month)}-${pad2(day)}`
      }
    }
  }

  return null
}

const RESERVED_NAME_WORDS = new Set([
  'menu',
  'menú',
  'inicio',
  'volver',
  'atras',
  'atrás',
  'cancelar',
  'salir',
  'si',
  'sí',
  'no',
  'ok',
  'hola',
  'buenas',
  'ayuda',
  'asesor',
  'reservar',
  'confirmar',
])

/**
 * Limpia y valida el nombre completo ingresado por el cliente en WhatsApp.
 * Rechaza emojis sueltos, números puros, comandos de navegación o textos demasiado cortos.
 */
export function sanitizeAndValidateClientName(rawInput: string): {
  valid: boolean
  name?: string
  error?: string
} {
  // Eliminar caracteres de control, emojis y símbolos decorativos conservando letras, espacios, apóstrofes y guiones
  const stripped = (rawInput || '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, ' ')
    .replace(/[^\p{L}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  if (!stripped || stripped.length < 2) {
    return {
      valid: false,
      error: 'Por favor escribe tu nombre real usando letras (ej. *Carlos Mendoza*).',
    }
  }

  if (stripped.length > 80) {
    return {
      valid: false,
      error: 'El nombre es demasiado largo. Escribe únicamente tu nombre y apellido (máx. 80 caracteres).',
    }
  }

  const lower = stripped.toLowerCase()
  if (RESERVED_NAME_WORDS.has(lower)) {
    return {
      valid: false,
      error: 'Ese texto parece un comando. Por favor escribe tu nombre completo (ej. *Carlos Mendoza*).',
    }
  }

  const lettersOnly = stripped.replace(/[^a-zA-ZáéíóúÁÉÍÓÚñÑüÜ]/g, '')
  if (lettersOnly.length < 2) {
    return {
      valid: false,
      error: 'Por favor ingresa un nombre válido de al menos 2 letras.',
    }
  }

  // Capitalización limpia preservando tildes
  const formatted = stripped
    .split(' ')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ')

  return { valid: true, name: formatted }
}

function isUsableStoredClientName(name?: string | null): boolean {
  const clean = (name || '').trim()
  if (!clean || clean.length < 2) return false
  const lower = clean.toLowerCase()
  if (
    lower === 'cliente' ||
    lower === 'cliente whatsapp' ||
    lower === 'sin nombre' ||
    lower === 'usuario'
  ) {
    return false
  }
  return sanitizeAndValidateClientName(clean).valid
}

function buildBookingWebUrl(slug: string, reservationCode?: string | null): string {
  const base = getPublicPageUrl(slug)
  if (reservationCode) {
    return `${base}?reserva=${encodeURIComponent(reservationCode)}`
  }
  return base
}

export class WhatsAppConversationEngine {
  /**
   * Inicia directamente el flujo interactivo de reprogramación cuando el cliente
   * presiona el botón nativo "Reprogramar cita" de una plantilla oficial de recordatorio.
   */
  static async startInteractiveReschedule({
    businessId,
    customerPhone,
    appointmentId,
  }: {
    businessId: string
    customerPhone: string
    appointmentId: string
  }): Promise<{ handled: boolean }> {
    const cleanPhone = customerPhone.replace(/\D/g, '')
    const appt = await prisma.appointment.findFirst({
      where: { id: appointmentId },
      include: {
        service: true,
        barber: true,
        business: { select: { id: true, name: true, slug: true } },
      },
    })

    if (!appt) return { handled: false }

    const financials = resolveAppointmentFinancials(appt)
    const serviceIds =
      financials.meta.services && financials.meta.services.length > 0
        ? financials.meta.services.map((s) => s.id)
        : [appt.serviceId]

    const conv = await prisma.whatsAppConversation.upsert({
      where: {
        businessId_customerPhone: {
          businessId,
          customerPhone: cleanPhone,
        },
      },
      update: {
        isBotActive: true,
        isHumanAgent: false,
        state: 'SELECTING_DATE',
        selectedAppointmentId: appt.id,
        selectedServiceId: serviceIds[0],
        selectedBarberId: appt.barberId,
        selectedDate: null,
        selectedTime: null,
        lastActivityAt: new Date(),
        metadata: {
          selectedBranchId: appt.businessId,
          branchName: appt.business.name,
          selectedServiceIds: serviceIds,
          dateOffsetDays: 0,
        },
      },
      create: {
        businessId,
        customerPhone: cleanPhone,
        isBotActive: true,
        isHumanAgent: false,
        state: 'SELECTING_DATE',
        selectedAppointmentId: appt.id,
        selectedServiceId: serviceIds[0],
        selectedBarberId: appt.barberId,
        metadata: {
          selectedBranchId: appt.businessId,
          branchName: appt.business.name,
          selectedServiceIds: serviceIds,
          dateOffsetDays: 0,
        },
      },
    })

    await this.promptDateSelection({
      integrationBusinessId: businessId,
      targetBusinessId: appt.businessId,
      targetBranchName: appt.business.name,
      targetBranchSlug: appt.business.slug,
      customerPhone: cleanPhone,
      convId: conv.id,
      serviceIds,
      barberId: appt.barberId,
      offsetDays: 0,
      prefixNotice: `🔄 *Reprogramar cita (${appt.reservationCode})*\nConservamos tus servicios (*${financials.serviceNamesJoined || appt.service.name}*) y tu barbero (*${appt.barber.name}*).`,
    })

    return { handled: true }
  }

  /**
   * Procesa cualquier mensaje entrante (botones interactivos, listas interactivas o texto/números)
   * conservando el progreso conversacional en todo momento.
   */
  static async handleMessage(
    ctx: IncomingMessageContext
  ): Promise<{ handled: boolean; replyText?: string; interactiveSent?: WhatsAppInteractiveMessageSpec }> {
    const { from, businessId, messageId } = ctx
    const cleanFrom = from.replace(/\D/g, '')
    const actionId = (ctx.interactiveId || '').trim()
    const rawText = (ctx.text || ctx.interactiveTitle || '').trim()
    const lowerText = rawText.toLowerCase()

    // 1. Obtener la integración y sedes activas del negocio
    const integration = await prisma.whatsAppIntegration.findUnique({
      where: { businessId },
      include: {
        business: {
          select: {
            id: true,
            name: true,
            slug: true,
            phone: true,
            address: true,
            timezone: true,
            companyId: true,
            depositEnabled: true,
            depositType: true,
            depositPercentage: true,
            depositFixedAmount: true,
            depositInstructions: true,
            company: {
              include: {
                branches: {
                  where: { status: 'ACTIVE' },
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                    phone: true,
                    address: true,
                    timezone: true,
                    isMainBranch: true,
                    depositEnabled: true,
                    depositType: true,
                    depositPercentage: true,
                    depositFixedAmount: true,
                    depositInstructions: true,
                  },
                },
              },
            },
          },
        },
      },
    })

    if (!integration || !integration.isEnabled || !integration.botEnabled) {
      return { handled: false }
    }

    const otherIntegrations = integration.business.companyId
      ? await prisma.whatsAppIntegration.findMany({
          where: {
            business: { companyId: integration.business.companyId },
            isEnabled: true,
            id: { not: integration.id },
          },
          select: { businessId: true, metaPhoneNumberId: true },
        })
      : []

    const exclusiveOtherBranchIds = new Set(
      otherIntegrations
        .filter((o) => o.metaPhoneNumberId && o.metaPhoneNumberId !== integration.metaPhoneNumberId)
        .map((o) => o.businessId)
    )

    const companyBranches = integration.business.company?.branches || [integration.business]
    const servedBranches = companyBranches.filter(
      (b) => b.id === integration.businessId || !exclusiveOtherBranchIds.has(b.id)
    )
    const hasMultipleBranches = servedBranches.length > 1
    const displayBrandName = integration.business.company?.name || integration.business.name

    // 2. Obtener o crear sesión persistente
    let conv = await prisma.whatsAppConversation.findUnique({
      where: {
        businessId_customerPhone: {
          businessId,
          customerPhone: cleanFrom,
        },
      },
    })

    if (!conv) {
      conv = await prisma.whatsAppConversation.create({
        data: {
          businessId,
          customerPhone: cleanFrom,
          state: 'IDLE',
          isBotActive: true,
          isHumanAgent: false,
          lastActivityAt: new Date(),
        },
      })
    }

    // Deduplicación de webhooks
    if (messageId && conv.lastMessageId === messageId) {
      return { handled: true }
    }

    await prisma.whatsAppConversation.update({
      where: { id: conv.id },
      data: {
        lastMessageId: messageId || undefined,
        lastActivityAt: new Date(),
      },
    })

    const currentMeta: ConversationSessionMeta =
      ((conv.metadata as Record<string, unknown>) as ConversationSessionMeta) || {}

    let selectedBranchId: string | null =
      currentMeta.selectedBranchId || (!hasMultipleBranches ? servedBranches[0]?.id : null)
    let selectedBranch =
      servedBranches.find((b) => b.id === selectedBranchId) ||
      (servedBranches.length === 1 ? servedBranches[0] : null)
    let targetBusinessId = selectedBranchId || businessId
    let targetBranch = selectedBranch || integration.business

    // Helper para obtener la lista persistente de servicios seleccionados
    const getSelectedServiceIds = (): string[] => {
      if (Array.isArray(currentMeta.selectedServiceIds) && currentMeta.selectedServiceIds.length > 0) {
        return currentMeta.selectedServiceIds
      }
      if (conv?.selectedServiceId) {
        return [conv.selectedServiceId]
      }
      return []
    }

    // 3. Control de conversación asignada a humano
    if (!conv.isBotActive || conv.isHumanAgent) {
      if (
        ['reactivar bot', 'activar bot', 'bot', 'menu', 'menú'].includes(lowerText) ||
        actionId === 'NAV_MAIN_MENU'
      ) {
        await prisma.whatsAppConversation.update({
          where: { id: conv.id },
          data: {
            isBotActive: true,
            isHumanAgent: false,
            state: 'MAIN_MENU',
          },
        })
        return await this.sendMainMenu({
          businessId,
          customerPhone: cleanFrom,
          businessName: displayBrandName,
          branchSlug: targetBranch.slug,
          bookingEnabled: integration.bookingEnabled,
          branchName: selectedBranch?.name,
          hasMultipleBranches,
        })
      }
      return { handled: false }
    }

    // 4. Expiración suave de sesión tras 30 min de inactividad
    const minutesSinceLastActivity =
      (Date.now() - new Date(conv.lastActivityAt).getTime()) / (1000 * 60)
    if (minutesSinceLastActivity > 30 && conv.state !== 'IDLE') {
      await prisma.whatsAppConversation.update({
        where: { id: conv.id },
        data: {
          state: 'MAIN_MENU',
          selectedServiceId: null,
          selectedBarberId: null,
          selectedDate: null,
          selectedTime: null,
          selectedAppointmentId: null,
          metadata: selectedBranchId
            ? { selectedBranchId, branchName: selectedBranch?.name }
            : undefined,
        },
      })
      return await this.sendMainMenu({
        businessId,
        customerPhone: cleanFrom,
        businessName: displayBrandName,
        branchSlug: targetBranch.slug,
        bookingEnabled: integration.bookingEnabled,
        branchName: selectedBranch?.name,
        hasMultipleBranches,
        prefixNotice: '⏱️ *Tu sesión anterior expiró por inactividad.*',
      })
    }

    // 5. Comandos globales explícitos de reinicio a Menú Principal (diferenciados de "atrás/volver")
    if (
      actionId === 'NAV_MAIN_MENU' ||
      actionId === 'BOOK_CANCEL' ||
      ['menu', 'menú', 'inicio', 'reiniciar', 'salir', 'cancelar proceso'].includes(lowerText)
    ) {
      const cancelMsg =
        actionId === 'BOOK_CANCEL' ? '❌ Proceso de reserva cancelado.' : undefined
      return await this.returnToMainMenu({
        businessId,
        customerPhone: cleanFrom,
        convId: conv.id,
        businessName: displayBrandName,
        branchSlug: targetBranch.slug,
        bookingEnabled: integration.bookingEnabled,
        prefixMsg: cancelMsg,
        branchName: selectedBranch?.name,
        hasMultipleBranches,
      })
    }

    // 6. Accesos directos globales interactivos desde cualquier estado si el usuario pulsa botones de menú
    if (actionId === 'MENU_ADVISOR') {
      return await this.handleTransferToAdvisor(
        businessId,
        cleanFrom,
        conv.id,
        targetBranch.slug,
        integration.advisorMessage,
        'asesor'
      )
    }

    if (actionId === 'MENU_MY_APPTS') {
      return await this.handleViewAppointments({
        businessId,
        customerPhone: cleanFrom,
        convId: conv.id,
        branchIds: servedBranches.map((b) => b.id),
        branchSlug: targetBranch.slug,
        page: 0,
      })
    }

    if (
      actionId === 'MENU_BRANCHES' ||
      (hasMultipleBranches &&
        (lowerText === 'cambiar sede' ||
          lowerText === 'cambiar sucursal' ||
          lowerText === 'sedes' ||
          (conv.state === 'MAIN_MENU' && rawText === '4')))
    ) {
      return await this.promptBranchSelection({
        businessId,
        customerPhone: cleanFrom,
        convId: conv.id,
        companyName: displayBrandName,
        servedBranches,
        currentMeta,
        page: 0,
      })
    }

    // ── SELECCIÓN DE SEDE PENDIENTE ──
    if (
      currentMeta.branchSelectionPending ||
      actionId.startsWith('BRANCH_SEL:') ||
      actionId.startsWith('BRANCH_PAGE:')
    ) {
      if (actionId.startsWith('BRANCH_PAGE:')) {
        const nextPage = Math.max(0, Number(actionId.replace('BRANCH_PAGE:', '')) || 0)
        return await this.promptBranchSelection({
          businessId,
          customerPhone: cleanFrom,
          convId: conv.id,
          companyName: displayBrandName,
          servedBranches,
          currentMeta,
          page: nextPage,
        })
      }

      if (rawText === '0' || ['atras', 'atrás', 'volver'].includes(lowerText)) {
        await prisma.whatsAppConversation.update({
          where: { id: conv.id },
          data: {
            metadata: {
              ...currentMeta,
              branchSelectionPending: false,
            } as Prisma.InputJsonValue,
          },
        })
        return await this.sendMainMenu({
          businessId,
          customerPhone: cleanFrom,
          businessName: displayBrandName,
          branchSlug: targetBranch.slug,
          bookingEnabled: integration.bookingEnabled,
          branchName: selectedBranch?.name,
          hasMultipleBranches,
        })
      }

      const chosenBranchId = actionId.startsWith('BRANCH_SEL:')
        ? actionId.replace('BRANCH_SEL:', '').trim()
        : currentMeta.branchMap?.[rawText]

      const chosen = chosenBranchId ? servedBranches.find((b) => b.id === chosenBranchId) : null
      if (chosen) {
        selectedBranchId = chosen.id
        selectedBranch = chosen
        targetBusinessId = chosen.id
        targetBranch = chosen

        // Si el usuario estaba intentando reservar, llevarlo directo a Servicios de esa sede
        const nextMeta: ConversationSessionMeta = {
          selectedBranchId: chosen.id,
          branchName: chosen.name,
          branchSelectionPending: false,
        }

        await prisma.whatsAppConversation.update({
          where: { id: conv.id },
          data: {
            state: 'MAIN_MENU',
            selectedServiceId: null,
            selectedBarberId: null,
            selectedDate: null,
            selectedTime: null,
            metadata: nextMeta as Prisma.InputJsonValue,
          },
        })

        return await this.sendMainMenu({
          businessId,
          customerPhone: cleanFrom,
          businessName: displayBrandName,
          branchSlug: chosen.slug,
          bookingEnabled: integration.bookingEnabled,
          branchName: chosen.name,
          hasMultipleBranches,
          prefixNotice: `📍 *Sede seleccionada:* ${chosen.name}${chosen.address ? `\n_${chosen.address}_` : ''}`,
        })
      }

      return await this.promptBranchSelection({
        businessId,
        customerPhone: cleanFrom,
        convId: conv.id,
        companyName: displayBrandName,
        servedBranches,
        currentMeta,
        page: currentMeta.branchPage || 0,
        prefixNotice: '⚠️ Selecciona una de nuestras sedes en la lista interactiva:',
      })
    }

    // ── NAVEGACIÓN GLOBAL HACIA ATRÁS SIN PERDER PROGRESO ──
    if (actionId === 'NAV_BACK_SERVICES' || actionId === 'EDIT_STEP_SERVICES') {
      const svcIds = getSelectedServiceIds()
      return await this.renderServicesStep({
        integrationBusinessId: businessId,
        targetBusinessId,
        targetBranchName: targetBranch.name,
        targetBranchSlug: targetBranch.slug,
        customerPhone: cleanFrom,
        convId: conv.id,
        selectedServiceIds: svcIds,
        browsingAdditional: svcIds.length === 0,
        page: 0,
        currentMeta: { ...currentMeta, editingStepMenuOpen: false },
      })
    }

    if (actionId === 'NAV_BACK_BARBER' || actionId === 'EDIT_STEP_BARBER') {
      const svcIds = getSelectedServiceIds()
      if (svcIds.length === 0) {
        return await this.renderServicesStep({
          integrationBusinessId: businessId,
          targetBusinessId,
          targetBranchName: targetBranch.name,
          targetBranchSlug: targetBranch.slug,
          customerPhone: cleanFrom,
          convId: conv.id,
          selectedServiceIds: [],
          browsingAdditional: true,
          page: 0,
          currentMeta,
        })
      }
      return await this.promptBarberSelection({
        integrationBusinessId: businessId,
        targetBusinessId,
        targetBranchName: targetBranch.name,
        targetBranchSlug: targetBranch.slug,
        allowBarberSelection: integration.allowBarberSelection,
        customerPhone: cleanFrom,
        convId: conv.id,
        serviceIds: svcIds,
        currentMeta: { ...currentMeta, editingStepMenuOpen: false },
        page: 0,
        forceShowEvenIfSkipped: actionId === 'EDIT_STEP_BARBER',
      })
    }

    if (actionId === 'NAV_BACK_DATE' || actionId === 'EDIT_STEP_DATE') {
      const svcIds = getSelectedServiceIds()
      return await this.promptDateSelection({
        integrationBusinessId: businessId,
        targetBusinessId,
        targetBranchName: targetBranch.name,
        targetBranchSlug: targetBranch.slug,
        customerPhone: cleanFrom,
        convId: conv.id,
        serviceIds: svcIds,
        barberId: conv.selectedBarberId,
        offsetDays: currentMeta.dateOffsetDays || 0,
        currentMeta: { ...currentMeta, editingStepMenuOpen: false, awaitingCustomDate: false },
      })
    }

    if (actionId === 'NAV_BACK_TIME' || actionId === 'EDIT_STEP_TIME') {
      const svcIds = getSelectedServiceIds()
      if (conv.selectedDate && svcIds.length > 0) {
        return await this.promptTimeSelection({
          integrationBusinessId: businessId,
          targetBusinessId,
          targetBranchName: targetBranch.name,
          targetBranchSlug: targetBranch.slug,
          customerPhone: cleanFrom,
          convId: conv.id,
          serviceIds: svcIds,
          barberId: conv.selectedBarberId,
          chosenDate: conv.selectedDate,
          excludeAppointmentId: conv.selectedAppointmentId,
          page: 0,
          currentMeta: { ...currentMeta, editingStepMenuOpen: false },
        })
      }
    }

    if (actionId === 'NAV_BACK_APPTS') {
      return await this.handleViewAppointments({
        businessId,
        customerPhone: cleanFrom,
        convId: conv.id,
        branchIds: servedBranches.map((b) => b.id),
        branchSlug: targetBranch.slug,
        page: 0,
      })
    }

    if (actionId === 'EDIT_STEP_NAME') {
      const svcIds = getSelectedServiceIds()
      const savedSlot = currentMeta.confirmedSlot || {
        timeStr: conv.selectedTime || '10:00',
        barberId: conv.selectedBarberId || '',
        displayTime: WhatsAppAvailabilityHelper.format12Hour(conv.selectedTime || '10:00'),
      }
      return await this.promptClientNameInput({
        integrationBusinessId: businessId,
        targetBranch,
        customerPhone: cleanFrom,
        convId: conv.id,
        serviceIds: svcIds,
        chosenDate: conv.selectedDate!,
        chosenSlot: savedSlot,
        currentMeta: { ...currentMeta, editingStepMenuOpen: false },
        prefixNotice: currentMeta.confirmedClientName
          ? `✏️ Nombre actual: *${currentMeta.confirmedClientName}*`
          : undefined,
      })
    }

    // 7. Máquina de Estados Principal
    switch (conv.state) {
      case 'IDLE':
      case 'MAIN_MENU': {
        const wantsBooking =
          actionId === 'MENU_BOOK' ||
          rawText === '1' ||
          lowerText.includes('reservar') ||
          lowerText.includes('agendar') ||
          (lowerText.includes('cita') && !lowerText.includes('mis citas'))

        if (wantsBooking) {
          if (hasMultipleBranches && !selectedBranchId) {
            return await this.promptBranchSelection({
              businessId,
              customerPhone: cleanFrom,
              convId: conv.id,
              companyName: displayBrandName,
              servedBranches,
              currentMeta,
              page: 0,
              prefixNotice: `👋 ¡Bienvenido a *${displayBrandName}*! Elige primero la sede donde deseas atenderte:`,
            })
          }

          if (!integration.bookingEnabled) {
            const webUrl = buildBookingWebUrl(targetBranch.slug)
            const spec: WhatsAppInteractiveMessageSpec = {
              type: 'button',
              bodyText: `ℹ️ En este momento las reservas directas por WhatsApp están pausadas temporalmente en *${targetBranch.name}*.\n\n📲 Puedes agendar directamente en nuestra página oficial:\n${webUrl}`,
              buttons: [
                { id: 'MENU_ADVISOR', title: '👤 Con un asesor' },
                { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' },
              ],
            }
            await this.sendInteractive(businessId, cleanFrom, spec, 'BOOKING_DISABLED')
            return { handled: true, replyText: spec.bodyText, interactiveSent: spec }
          }

          // Verificación previa de preparación operativa (no iniciar flujo si faltan barberos activos, horarios o servicios)
          const readiness = await WhatsAppAvailabilityHelper.evaluateBusinessBookingReadiness(targetBusinessId)
          if (!readiness.ready) {
            const webUrl = buildBookingWebUrl(targetBranch.slug)
            const notReadySpec: WhatsAppInteractiveMessageSpec = {
              type: 'button',
              bodyText: `ℹ️ *Agenda temporalmente no disponible en ${targetBranch.name}*\n\n${readiness.clientMessage}\n\n🔗 *Web:* ${webUrl}`,
              buttons: [
                { id: 'MENU_ADVISOR', title: '👤 Hablar con asesor' },
                { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' },
              ],
            }
            await this.sendInteractive(businessId, cleanFrom, notReadySpec, 'BOOKING_NOT_READY')
            return { handled: true, replyText: notReadySpec.bodyText, interactiveSent: notReadySpec }
          }

          return await this.renderServicesStep({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            selectedServiceIds: [],
            browsingAdditional: true,
            page: 0,
            currentMeta: {
              ...currentMeta,
              selectedBranchId: targetBusinessId,
              branchName: targetBranch.name,
            },
          })
        }

        const wantsMyAppts =
          actionId === 'MENU_MY_APPTS' ||
          rawText === '2' ||
          lowerText.includes('mis citas') ||
          lowerText.includes('consultar')

        if (wantsMyAppts) {
          return await this.handleViewAppointments({
            businessId,
            customerPhone: cleanFrom,
            convId: conv.id,
            branchIds: servedBranches.map((b) => b.id),
            branchSlug: targetBranch.slug,
            page: 0,
          })
        }

        const wantsAdvisor =
          actionId === 'MENU_ADVISOR' ||
          rawText === '3' ||
          lowerText.includes('asesor') ||
          lowerText.includes('humano') ||
          lowerText.includes('persona') ||
          lowerText.includes('reprogramar')

        if (wantsAdvisor) {
          return await this.handleTransferToAdvisor(
            businessId,
            cleanFrom,
            conv.id,
            targetBranch.slug,
            integration.advisorMessage,
            lowerText.includes('reprogramar') ? 'reprogramar' : 'asesor'
          )
        }

        return await this.sendMainMenu({
          businessId,
          customerPhone: cleanFrom,
          businessName: displayBrandName,
          branchSlug: targetBranch.slug,
          bookingEnabled: integration.bookingEnabled,
          branchName: selectedBranch?.name,
          hasMultipleBranches,
        })
      }

      case 'SELECTING_SERVICE': {
        const currentSelectedIds = getSelectedServiceIds()

        // Paginación de catálogo de servicios
        if (actionId.startsWith('SVC_PAGE:')) {
          const nextPage = Math.max(0, Number(actionId.replace('SVC_PAGE:', '')) || 0)
          return await this.renderServicesStep({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            selectedServiceIds: currentSelectedIds,
            browsingAdditional: true,
            page: nextPage,
            currentMeta,
          })
        }

        // Volver un paso atrás en Servicios
        if (rawText === '0' || ['atras', 'atrás', 'volver'].includes(lowerText)) {
          if (currentMeta.browsingAdditionalServices && currentSelectedIds.length > 0) {
            return await this.renderServicesStep({
              integrationBusinessId: businessId,
              targetBusinessId,
              targetBranchName: targetBranch.name,
              targetBranchSlug: targetBranch.slug,
              customerPhone: cleanFrom,
              convId: conv.id,
              selectedServiceIds: currentSelectedIds,
              browsingAdditional: false,
              page: 0,
              currentMeta,
            })
          }
          return await this.returnToMainMenu({
            businessId,
            customerPhone: cleanFrom,
            convId: conv.id,
            businessName: displayBrandName,
            branchSlug: targetBranch.slug,
            bookingEnabled: integration.bookingEnabled,
            branchName: selectedBranch?.name,
            hasMultipleBranches,
          })
        }

        // Ver carrito actual sin agregar nada
        if (actionId === 'SVC_VIEW_CART' && currentSelectedIds.length > 0) {
          return await this.renderServicesStep({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            selectedServiceIds: currentSelectedIds,
            browsingAdditional: false,
            page: 0,
            currentMeta,
          })
        }

        // Reiniciar selección de servicio para elegir otro desde cero
        if (actionId === 'SVC_RESET') {
          return await this.renderServicesStep({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            selectedServiceIds: [],
            browsingAdditional: true,
            page: 0,
            currentMeta,
          })
        }

        // Abrir lista para agregar otro servicio adicional
        if (
          actionId === 'SVC_ADD_MORE' ||
          ['agregar', 'agregar servicio', 'otro', 'sumar', 'mas', 'más'].includes(lowerText)
        ) {
          return await this.renderServicesStep({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            selectedServiceIds: currentSelectedIds,
            browsingAdditional: true,
            page: 0,
            currentMeta,
          })
        }

        // Eliminar un servicio específico del carrito
        if (actionId.startsWith('SVC_REM:')) {
          const remId = actionId.replace('SVC_REM:', '').trim()
          const updatedIds = currentSelectedIds.filter((id) => id !== remId)
          return await this.renderServicesStep({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            selectedServiceIds: updatedIds,
            browsingAdditional: updatedIds.length === 0,
            page: 0,
            currentMeta,
            prefixNotice: '🗑️ Servicio retirado de tu selección.',
          })
        }

        // Continuar al siguiente paso con los servicios seleccionados
        if (
          (actionId === 'SVC_CONTINUE' ||
            ['continuar', 'listo', 'confirmar servicios', 'siguiente'].includes(lowerText)) &&
          currentSelectedIds.length > 0
        ) {
          // Si ya tenía fecha seleccionada (ej. editando servicios desde resumen), revalidar horarios en esa fecha
          if (conv.selectedDate) {
            return await this.promptTimeSelection({
              integrationBusinessId: businessId,
              targetBusinessId,
              targetBranchName: targetBranch.name,
              targetBranchSlug: targetBranch.slug,
              customerPhone: cleanFrom,
              convId: conv.id,
              serviceIds: currentSelectedIds,
              barberId: conv.selectedBarberId,
              chosenDate: conv.selectedDate,
              excludeAppointmentId: conv.selectedAppointmentId,
              page: 0,
              currentMeta: {
                ...currentMeta,
                selectedServiceIds: currentSelectedIds,
                browsingAdditionalServices: false,
              },
              prefixNotice: '✂️ *Servicios actualizados.* Elige el horario disponible para la nueva duración total:',
            })
          }

          return await this.promptBarberSelection({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            allowBarberSelection: integration.allowBarberSelection,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: currentSelectedIds,
            currentMeta: {
              ...currentMeta,
              selectedServiceIds: currentSelectedIds,
              browsingAdditionalServices: false,
            },
            page: 0,
          })
        }

        // Agregar servicio por ID interactivo o alternativa numérica
        const chosenServiceId = actionId.startsWith('SVC_ADD:')
          ? actionId.replace('SVC_ADD:', '').trim()
          : currentMeta.services?.[rawText]

        if (chosenServiceId) {
          const service = await prisma.service.findFirst({
            where: { id: chosenServiceId, businessId: targetBusinessId, isActive: true },
          })
          if (!service) {
            return await this.renderServicesStep({
              integrationBusinessId: businessId,
              targetBusinessId,
              targetBranchName: targetBranch.name,
              targetBranchSlug: targetBranch.slug,
              customerPhone: cleanFrom,
              convId: conv.id,
              selectedServiceIds: currentSelectedIds,
              browsingAdditional: currentSelectedIds.length === 0,
              page: 0,
              currentMeta,
              prefixNotice: '⚠️ Ese servicio ya no está disponible. Elige otra opción:',
            })
          }

          const updatedIds = Array.from(new Set([...currentSelectedIds, service.id]))
          return await this.renderServicesStep({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            selectedServiceIds: updatedIds,
            browsingAdditional: false,
            page: 0,
            currentMeta,
          })
        }

        return await this.renderServicesStep({
          integrationBusinessId: businessId,
          targetBusinessId,
          targetBranchName: targetBranch.name,
          targetBranchSlug: targetBranch.slug,
          customerPhone: cleanFrom,
          convId: conv.id,
          selectedServiceIds: currentSelectedIds,
          browsingAdditional: currentSelectedIds.length === 0,
          page: currentMeta.servicePage || 0,
          currentMeta,
          prefixNotice: '⚠️ Selecciona una opción usando la lista o los botones interactivos:',
        })
      }

      case 'SELECTING_BARBER': {
        const svcIds = getSelectedServiceIds()

        if (actionId.startsWith('BARBER_PAGE:')) {
          const nextPage = Math.max(0, Number(actionId.replace('BARBER_PAGE:', '')) || 0)
          return await this.promptBarberSelection({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            allowBarberSelection: integration.allowBarberSelection,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            currentMeta,
            page: nextPage,
            forceShowEvenIfSkipped: true,
          })
        }

        if (['atras', 'atrás', 'volver'].includes(lowerText)) {
          return await this.renderServicesStep({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            selectedServiceIds: svcIds,
            browsingAdditional: false,
            page: 0,
            currentMeta,
          })
        }

        let resolvedBarberSelection: string | 'ANY' | undefined = undefined
        if (actionId === 'BARBER_ANY' || rawText === '0' || lowerText.includes('cualquiera')) {
          resolvedBarberSelection = 'ANY'
        } else if (actionId.startsWith('BARBER_SEL:')) {
          resolvedBarberSelection = actionId.replace('BARBER_SEL:', '').trim()
        } else if (currentMeta.barbers?.[rawText] !== undefined) {
          resolvedBarberSelection = currentMeta.barbers[rawText]
        }

        if (resolvedBarberSelection === undefined) {
          return await this.promptBarberSelection({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            allowBarberSelection: integration.allowBarberSelection,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            currentMeta,
            page: currentMeta.barberPage || 0,
            forceShowEvenIfSkipped: true,
            prefixNotice: '⚠️ Por favor elige un barbero desde la lista interactiva:',
          })
        }

        const selectedBarberId = resolvedBarberSelection === 'ANY' ? null : resolvedBarberSelection

        // Si ya había una fecha elegida previamente (ej. el cliente retrocedió a cambiar barbero), conservar su fecha y verificar horarios
        if (conv.selectedDate) {
          return await this.promptTimeSelection({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            barberId: selectedBarberId,
            chosenDate: conv.selectedDate,
            excludeAppointmentId: conv.selectedAppointmentId,
            page: 0,
            currentMeta,
          })
        }

        return await this.promptDateSelection({
          integrationBusinessId: businessId,
          targetBusinessId,
          targetBranchName: targetBranch.name,
          targetBranchSlug: targetBranch.slug,
          customerPhone: cleanFrom,
          convId: conv.id,
          serviceIds: svcIds,
          barberId: selectedBarberId,
          offsetDays: 0,
          currentMeta,
        })
      }

      case 'SELECTING_DATE': {
        const svcIds = getSelectedServiceIds()

        // Paginar fechas ("Ver más fechas")
        if (actionId.startsWith('DATE_MORE:') || ['mas fechas', 'más fechas', 'siguiente'].includes(lowerText)) {
          const nextOffset = actionId.startsWith('DATE_MORE:')
            ? Math.max(0, Number(actionId.replace('DATE_MORE:', '')) || 0)
            : (currentMeta.dateOffsetDays || 0) + 7

          return await this.promptDateSelection({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            barberId: conv.selectedBarberId,
            offsetDays: nextOffset,
            currentMeta: { ...currentMeta, awaitingCustomDate: false },
          })
        }

        if (actionId === 'DATE_LIST_OPEN') {
          return await this.promptDateSelection({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            barberId: conv.selectedBarberId,
            offsetDays: currentMeta.dateOffsetDays || 0,
            currentMeta: { ...currentMeta, awaitingCustomDate: false },
          })
        }

        // Solicitud explícita de escribir fecha personalizada
        if (actionId === 'DATE_CUSTOM' || lowerText.includes('otra fecha')) {
          await prisma.whatsAppConversation.update({
            where: { id: conv.id },
            data: {
              metadata: {
                ...currentMeta,
                awaitingCustomDate: true,
              } as Prisma.InputJsonValue,
            },
          })

          const customPrompt: WhatsAppInteractiveMessageSpec = {
            type: 'button',
            bodyText: `✍️ *Escribir fecha personalizada*\n\nIndícanos qué fecha deseas consultar (por ejemplo: *15/12*, *2026-12-15* o *15 de diciembre*).\n\n_Tus servicios y barbero seleccionados se mantienen guardados._`,
            buttons: [
              { id: 'DATE_LIST_OPEN', title: '📅 Ver lista fechas' },
              {
                id: currentMeta.barberStepShown ? 'NAV_BACK_BARBER' : 'NAV_BACK_SERVICES',
                title: '⬅️ Paso anterior',
              },
            ],
          }
          await this.sendInteractive(businessId, cleanFrom, customPrompt, 'PROMPT_CUSTOM_DATE')
          return { handled: true, replyText: customPrompt.bodyText, interactiveSent: customPrompt }
        }

        // Retroceder un paso sin perder selección
        if (rawText === '0' || ['atras', 'atrás', 'volver'].includes(lowerText)) {
          if (conv.selectedAppointmentId) {
            return await this.renderAppointmentDetails(
              businessId,
              cleanFrom,
              conv.id,
              conv.selectedAppointmentId,
              targetBranch.slug
            )
          }
          if (currentMeta.barberStepShown) {
            return await this.promptBarberSelection({
              integrationBusinessId: businessId,
              targetBusinessId,
              targetBranchName: targetBranch.name,
              targetBranchSlug: targetBranch.slug,
              allowBarberSelection: integration.allowBarberSelection,
              customerPhone: cleanFrom,
              convId: conv.id,
              serviceIds: svcIds,
              currentMeta,
              page: 0,
              forceShowEvenIfSkipped: true,
            })
          }
          return await this.renderServicesStep({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            selectedServiceIds: svcIds,
            browsingAdditional: false,
            page: 0,
            currentMeta,
          })
        }

        // Resolver fecha seleccionada por ID de lista, número o fecha personalizada escrita
        let chosenDate: string | null = null
        if (actionId.startsWith('DATE_SEL:')) {
          chosenDate = actionId.replace('DATE_SEL:', '').trim()
        } else if (currentMeta.dates?.[rawText]) {
          chosenDate = currentMeta.dates[rawText]
        } else {
          chosenDate = parseFlexibleCustomDate(rawText)
        }

        if (!chosenDate) {
          return await this.promptDateSelection({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            barberId: conv.selectedBarberId,
            offsetDays: currentMeta.dateOffsetDays || 0,
            currentMeta: { ...currentMeta, awaitingCustomDate: false },
            prefixNotice:
              '⚠️ No reconocimos esa fecha. Selecciónala en la lista interactiva o escríbela en formato *DD/MM* (ej: *18/12*):',
          })
        }

        // Validar que la fecha no sea pasada
        const now = new Date()
        const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
        const [cy, cm, cd] = chosenDate.split('-').map(Number)
        const chosenStart = new Date(cy, cm - 1, cd).getTime()

        if (chosenStart < todayStart) {
          return await this.promptDateSelection({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            barberId: conv.selectedBarberId,
            offsetDays: 0,
            currentMeta: { ...currentMeta, awaitingCustomDate: false },
            prefixNotice: '⚠️ Esa fecha ya pasó. Por favor selecciona una fecha a partir de hoy:',
          })
        }

        return await this.promptTimeSelection({
          integrationBusinessId: businessId,
          targetBusinessId,
          targetBranchName: targetBranch.name,
          targetBranchSlug: targetBranch.slug,
          customerPhone: cleanFrom,
          convId: conv.id,
          serviceIds: svcIds,
          barberId: conv.selectedBarberId,
          chosenDate,
          excludeAppointmentId: conv.selectedAppointmentId,
          page: 0,
          currentMeta: { ...currentMeta, awaitingCustomDate: false },
        })
      }

      case 'SELECTING_TIME': {
        const svcIds = getSelectedServiceIds()

        if (actionId.startsWith('SLOT_PAGE:') || ['mas', 'más', 'siguiente'].includes(lowerText)) {
          const nextPage = actionId.startsWith('SLOT_PAGE:')
            ? Math.max(0, Number(actionId.replace('SLOT_PAGE:', '')) || 0)
            : (currentMeta.slotPage || 0) + 1

          return await this.promptTimeSelection({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            barberId: conv.selectedBarberId,
            chosenDate: conv.selectedDate!,
            excludeAppointmentId: conv.selectedAppointmentId,
            page: nextPage,
            currentMeta,
          })
        }

        if (rawText === '0' || ['atras', 'atrás', 'volver'].includes(lowerText)) {
          return await this.promptDateSelection({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            barberId: conv.selectedBarberId,
            offsetDays: currentMeta.dateOffsetDays || 0,
            currentMeta,
          })
        }

        let chosenSlot: { timeStr: string; barberId: string; displayTime: string } | undefined =
          undefined

        if (actionId.startsWith('SLOT_SEL:')) {
          const payload = actionId.replace('SLOT_SEL:', '')
          const [timeStr, slotBarberId] = payload.split('|')
          if (timeStr && slotBarberId) {
            chosenSlot = {
              timeStr,
              barberId: slotBarberId,
              displayTime: WhatsAppAvailabilityHelper.format12Hour(timeStr),
            }
          }
        } else if (currentMeta.slots?.[rawText]) {
          chosenSlot = currentMeta.slots[rawText]
        } else if (currentMeta.slots) {
          // Búsqueda flexible por texto de hora (ej: "10:30" o "3:00 pm")
          const normInput = lowerText.replace(/\s+/g, '')
          chosenSlot = Object.values(currentMeta.slots).find(
            (s) =>
              s.timeStr === normInput ||
              s.displayTime.toLowerCase().replace(/\s+/g, '') === normInput
          )
        }

        if (!chosenSlot) {
          return await this.promptTimeSelection({
            integrationBusinessId: businessId,
            targetBusinessId,
            targetBranchName: targetBranch.name,
            targetBranchSlug: targetBranch.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            barberId: conv.selectedBarberId,
            chosenDate: conv.selectedDate!,
            excludeAppointmentId: conv.selectedAppointmentId,
            page: currentMeta.slotPage || 0,
            currentMeta,
            prefixNotice: '⚠️ Por favor elige uno de los horarios disponibles desde la lista interactiva:',
          })
        }

        const isReschedule = Boolean(conv.selectedAppointmentId)
        if (!isReschedule && (!currentMeta.clientNameConfirmed || !currentMeta.confirmedClientName)) {
          return await this.promptClientIdentification({
            integrationBusinessId: businessId,
            targetBranch,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            chosenDate: conv.selectedDate!,
            chosenSlot,
            currentMeta,
          })
        }

        return await this.renderBookingSummary({
          integrationBusinessId: businessId,
          targetBranch,
          customerPhone: cleanFrom,
          convId: conv.id,
          serviceIds: svcIds,
          chosenDate: conv.selectedDate!,
          chosenSlot,
          isReschedule,
          currentMeta,
        })
      }

      case 'CONFIRMING_BOOKING': {
        const svcIds = getSelectedServiceIds()

        // Sub-estado A: Confirmar o cambiar el nombre de un cliente ya registrado en este negocio
        if (currentMeta.clientNameStep === 'CONFIRMING') {
          const savedSlot = currentMeta.confirmedSlot || {
            timeStr: conv.selectedTime || '10:00',
            barberId: conv.selectedBarberId || '',
            displayTime: WhatsAppAvailabilityHelper.format12Hour(conv.selectedTime || '10:00'),
          }

          if (rawText === '0' || ['atras', 'atrás', 'volver'].includes(lowerText)) {
            return await this.promptTimeSelection({
              integrationBusinessId: businessId,
              targetBusinessId,
              targetBranchName: targetBranch.name,
              targetBranchSlug: targetBranch.slug,
              customerPhone: cleanFrom,
              convId: conv.id,
              serviceIds: svcIds,
              barberId: currentMeta.barberStepShown ? conv.selectedBarberId : null,
              chosenDate: conv.selectedDate!,
              excludeAppointmentId: conv.selectedAppointmentId,
              page: 0,
              currentMeta: { ...currentMeta, clientNameStep: null },
            })
          }

          if (
            actionId === 'NAME_KEEP' ||
            rawText === '1' ||
            ['si', 'sí', 'usar', 'confirmar', 'correcto', 'ese', 'mantener'].includes(lowerText)
          ) {
            const keptName = currentMeta.existingClientName || currentMeta.confirmedClientName
            if (keptName && isUsableStoredClientName(keptName)) {
              return await this.renderBookingSummary({
                integrationBusinessId: businessId,
                targetBranch,
                customerPhone: cleanFrom,
                convId: conv.id,
                serviceIds: svcIds,
                chosenDate: conv.selectedDate!,
                chosenSlot: savedSlot,
                isReschedule: false,
                currentMeta: {
                  ...currentMeta,
                  clientNameStep: null,
                  confirmedClientName: keptName,
                  clientNameConfirmed: true,
                },
              })
            }
          }

          if (
            actionId === 'NAME_CHANGE' ||
            rawText === '2' ||
            lowerText.includes('cambiar') ||
            lowerText.includes('modificar') ||
            lowerText.includes('otro') ||
            lowerText === 'no'
          ) {
            return await this.promptClientNameInput({
              integrationBusinessId: businessId,
              targetBranch,
              customerPhone: cleanFrom,
              convId: conv.id,
              serviceIds: svcIds,
              chosenDate: conv.selectedDate!,
              chosenSlot: savedSlot,
              currentMeta,
            })
          }

          if (!actionId && rawText.trim().split(/\s+/).length >= 2) {
            const parsedDirect = sanitizeAndValidateClientName(rawText)
            if (parsedDirect.valid && parsedDirect.name) {
              return await this.renderBookingSummary({
                integrationBusinessId: businessId,
                targetBranch,
                customerPhone: cleanFrom,
                convId: conv.id,
                serviceIds: svcIds,
                chosenDate: conv.selectedDate!,
                chosenSlot: savedSlot,
                isReschedule: false,
                currentMeta: {
                  ...currentMeta,
                  clientNameStep: null,
                  confirmedClientName: parsedDirect.name,
                  clientNameConfirmed: true,
                },
              })
            }
          }

          return await this.promptClientIdentification({
            integrationBusinessId: businessId,
            targetBranch,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            chosenDate: conv.selectedDate!,
            chosenSlot: savedSlot,
            currentMeta,
            prefixNotice: '⚠️ Por favor elige si deseas conservar tu nombre registrado o cambiarlo:',
          })
        }

        // Sub-estado B: Captura de nombre completo en primera reserva o edición de nombre
        if (currentMeta.clientNameStep === 'ENTERING') {
          const savedSlot = currentMeta.confirmedSlot || {
            timeStr: conv.selectedTime || '10:00',
            barberId: conv.selectedBarberId || '',
            displayTime: WhatsAppAvailabilityHelper.format12Hour(conv.selectedTime || '10:00'),
          }

          if (rawText === '0' || ['atras', 'atrás', 'volver'].includes(lowerText)) {
            return await this.promptTimeSelection({
              integrationBusinessId: businessId,
              targetBusinessId,
              targetBranchName: targetBranch.name,
              targetBranchSlug: targetBranch.slug,
              customerPhone: cleanFrom,
              convId: conv.id,
              serviceIds: svcIds,
              barberId: currentMeta.barberStepShown ? conv.selectedBarberId : null,
              chosenDate: conv.selectedDate!,
              excludeAppointmentId: conv.selectedAppointmentId,
              page: 0,
              currentMeta: { ...currentMeta, clientNameStep: null },
            })
          }

          const validation = sanitizeAndValidateClientName(rawText)
          if (!validation.valid || !validation.name) {
            return await this.promptClientNameInput({
              integrationBusinessId: businessId,
              targetBranch,
              customerPhone: cleanFrom,
              convId: conv.id,
              serviceIds: svcIds,
              chosenDate: conv.selectedDate!,
              chosenSlot: savedSlot,
              currentMeta,
              prefixNotice: `⚠️ ${validation.error || 'Nombre no válido.'}`,
            })
          }

          return await this.renderBookingSummary({
            integrationBusinessId: businessId,
            targetBranch,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            chosenDate: conv.selectedDate!,
            chosenSlot: savedSlot,
            isReschedule: false,
            currentMeta: {
              ...currentMeta,
              clientNameStep: null,
              confirmedClientName: validation.name,
              clientNameConfirmed: true,
            },
          })
        }

        if (actionId === 'EDIT_BACK_SUMMARY') {
          const savedSlot = currentMeta.confirmedSlot || {
            timeStr: conv.selectedTime!,
            barberId: conv.selectedBarberId || '',
            displayTime: WhatsAppAvailabilityHelper.format12Hour(conv.selectedTime || '10:00'),
          }
          return await this.renderBookingSummary({
            integrationBusinessId: businessId,
            targetBranch,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: svcIds,
            chosenDate: conv.selectedDate!,
            chosenSlot: savedSlot,
            isReschedule: Boolean(conv.selectedAppointmentId),
            currentMeta: { ...currentMeta, editingStepMenuOpen: false },
          })
        }

        // Menú interactivo para retroceder a cualquier paso sin perder lo demás
        if (
          actionId === 'BOOK_EDIT' ||
          rawText === '2' ||
          ['modificar', 'cambiar', 'editar', 'atras', 'atrás', 'volver'].includes(lowerText)
        ) {
          await prisma.whatsAppConversation.update({
            where: { id: conv.id },
            data: {
              metadata: {
                ...currentMeta,
                editingStepMenuOpen: true,
              } as Prisma.InputJsonValue,
            },
          })

          const editList: WhatsAppInteractiveMessageSpec = {
            type: 'list',
            headerText: 'Modificar tu reserva',
            bodyText: `✏️ *¿Qué dato deseas ajustar?*\nConservaremos el resto de tu selección para que no tengas que empezar de nuevo.`,
            buttonText: 'Elegir cambio',
            sections: [
              {
                title: 'Pasos de tu reserva',
                rows: [
                  {
                    id: 'EDIT_STEP_TIME',
                    title: '⏰ Cambiar hora',
                    description: `Elegir otra hora en ${conv.selectedDate}`,
                  },
                  {
                    id: 'EDIT_STEP_DATE',
                    title: '📅 Cambiar fecha',
                    description: 'Consultar otro día manteniendo tus servicios',
                  },
                  {
                    id: 'EDIT_STEP_BARBER',
                    title: '💈 Cambiar barbero',
                    description: 'Elegir otro profesional disponible',
                  },
                  {
                    id: 'EDIT_STEP_SERVICES',
                    title: '✂️ Agregar / Quitar',
                    description: 'Modificar los servicios de tu cita',
                  },
                  ...(!conv.selectedAppointmentId
                    ? [
                        {
                          id: 'EDIT_STEP_NAME',
                          title: '🙋 Cambiar nombre',
                          description: currentMeta.confirmedClientName
                            ? `Actual: ${currentMeta.confirmedClientName}`
                            : 'Corregir el nombre de tu reserva',
                        },
                      ]
                    : []),
                ],
              },
              {
                title: 'Resumen',
                rows: [
                  {
                    id: 'EDIT_BACK_SUMMARY',
                    title: '↩️ Volver al resumen',
                    description: 'Regresar a confirmar tu cita actual',
                  },
                ],
              },
            ],
          }

          await this.sendInteractive(businessId, cleanFrom, editList, 'BOOKING_EDIT_MENU')
          return { handled: true, replyText: editList.bodyText, interactiveSent: editList }
        }

        if (rawText === '0') {
          return await this.returnToMainMenu({
            businessId,
            customerPhone: cleanFrom,
            convId: conv.id,
            businessName: displayBrandName,
            branchSlug: targetBranch.slug,
            bookingEnabled: integration.bookingEnabled,
            prefixMsg: '❌ Proceso de reserva cancelado.',
            branchName: selectedBranch?.name,
            hasMultipleBranches,
          })
        }

        if (
          actionId === 'BOOK_CONFIRM' ||
          rawText === '1' ||
          ['confirmar', 'si', 'sí', 'acepto', 'confirmar cita'].includes(lowerText)
        ) {
          const [year, month, day] = conv.selectedDate!.split('-').map(Number)
          const [hour, min] = conv.selectedTime!.split(':').map(Number)
          // Usar zona horaria real de la barbería para que 9:00 AM guarde el instante UTC exacto
          const businessTz = resolveBusinessTimeZone(targetBranch.timezone)
          const appointmentDate = createZonedDate(year, month, day, hour, min, 0, 0, businessTz)

          try {
            if (conv.selectedAppointmentId) {
              const rescheduled = await rescheduleCentralizedBooking({
                appointmentId: conv.selectedAppointmentId,
                businessId: targetBusinessId,
                newDate: appointmentDate,
                newBarberId: conv.selectedBarberId,
                newServiceId: svcIds[0],
                newServiceIds: svcIds,
              })

              await prisma.whatsAppConversation.update({
                where: { id: conv.id },
                data: {
                  state: 'IDLE',
                  selectedServiceId: null,
                  selectedBarberId: null,
                  selectedDate: null,
                  selectedTime: null,
                  selectedAppointmentId: null,
                  metadata: {
                    selectedBranchId: targetBusinessId,
                    branchName: targetBranch.name,
                  },
                },
              })

              const reschedSendResult = await WhatsAppService.sendAppointmentRescheduled(
                rescheduled.id,
                appointmentDate
              )

              // UNIFICACIÓN: No enviar un segundo mensaje redundante si la notificación oficial ya se entregó.
              if (
                !reschedSendResult.success ||
                reschedSendResult.messageId === 'skipped_by_owner_toggle'
              ) {
                const webLink = buildSecureBookingManagementUrl({
                  slug: targetBranch.slug,
                  appointmentId: rescheduled.id,
                  businessId: targetBusinessId,
                  reservationCode: rescheduled.reservationCode,
                  appointmentDate: rescheduled.date,
                })
                const doneSpec: WhatsAppInteractiveMessageSpec = {
                  type: 'button',
                  bodyText: `✅ *¡Cita reprogramada con éxito en ${targetBranch.name}!*\n\n🔖 *Código:* ${rescheduled.reservationCode}\n📲 *Gestionar en web:* ${webLink}`,
                  buttons: [
                    { id: 'MENU_MY_APPTS', title: '📋 Ver mis citas' },
                    { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' },
                  ],
                }
                await this.sendInteractive(businessId, cleanFrom, doneSpec, 'RESCHEDULE_SUCCESS_ACTIONS')
                return { handled: true, replyText: doneSpec.bodyText, interactiveSent: doneSpec }
              }

              return { handled: true, replyText: 'Cita reprogramada (notificación unificada enviada)' }
            }

            // Garantizar que el nombre del cliente haya sido confirmado explícitamente (nunca usar apodo sin confirmar)
            if (!currentMeta.clientNameConfirmed || !currentMeta.confirmedClientName) {
              const savedSlot = currentMeta.confirmedSlot || {
                timeStr: conv.selectedTime!,
                barberId: conv.selectedBarberId || '',
                displayTime: WhatsAppAvailabilityHelper.format12Hour(conv.selectedTime || '10:00'),
              }
              return await this.promptClientIdentification({
                integrationBusinessId: businessId,
                targetBranch,
                customerPhone: cleanFrom,
                convId: conv.id,
                serviceIds: svcIds,
                chosenDate: conv.selectedDate!,
                chosenSlot: savedSlot,
                currentMeta,
              })
            }

            const { appointment: newAppointment, financials: bookingFinancials } = await createCentralizedBooking({
              businessId: targetBusinessId,
              serviceId: svcIds[0],
              serviceIds: svcIds,
              barberId: conv.selectedBarberId,
              date: appointmentDate,
              clientName: currentMeta.confirmedClientName,
              updateClientName: true,
              clientPhone: cleanFrom,
              whatsappConsent: true,
              source: 'WHATSAPP',
            })

            await prisma.whatsAppConversation.update({
              where: { id: conv.id },
              data: {
                state: 'IDLE',
                selectedServiceId: null,
                selectedBarberId: null,
                selectedDate: null,
                selectedTime: null,
                selectedAppointmentId: null,
                metadata: {
                  selectedBranchId: targetBusinessId,
                  branchName: targetBranch.name,
                },
              },
            })

            const confirmSendResult = await WhatsAppService.sendAppointmentConfirmation(newAppointment.id)

            // UNIFICACIÓN DE CONFIRMACIÓN:
            // Si la plantilla oficial (o mensaje estructurado de anticipo) fue enviada exitosamente,
            // NO enviamos un segundo mensaje redundante con código y enlace repetidos.
            if (
              !confirmSendResult.success ||
              confirmSendResult.messageId === 'skipped_by_owner_toggle'
            ) {
              const manageUrl = buildSecureBookingManagementUrl({
                slug: targetBranch.slug,
                appointmentId: newAppointment.id,
                businessId: targetBusinessId,
                reservationCode: newAppointment.reservationCode,
                appointmentDate: newAppointment.date,
              })
              const requiresDepositHold =
                bookingFinancials.depositRequired > 0 && !bookingFinancials.isDepositApproved
              const postConfirmSpec: WhatsAppInteractiveMessageSpec = {
                type: 'button',
                bodyText: requiresDepositHold
                  ? `⏳ *Reserva temporal creada en ${targetBranch.name}*\n\n👤 *Cliente:* ${newAppointment.client.name}\n🔖 *Código:* ${newAppointment.reservationCode}\n💳 *Anticipo pendiente:* $${Number(bookingFinancials.depositRequired).toLocaleString('es-CO')} COP\n\n📸 *Envía la foto de tu comprobante aquí mismo* o súbela en tu enlace seguro:\n${manageUrl}`
                  : `🎉 *¡Reserva confirmada en ${targetBranch.name}!*\n\n👤 *Cliente:* ${newAppointment.client.name}\n🔖 *Código:* ${newAppointment.reservationCode}\n📲 *Gestionar en web:* ${manageUrl}`,
                buttons: [
                  { id: 'MENU_MY_APPTS', title: '📋 Mis citas' },
                  { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' },
                ],
              }
              await this.sendInteractive(businessId, cleanFrom, postConfirmSpec, 'BOOKING_SUCCESS_ACTIONS')
              return { handled: true, replyText: postConfirmSpec.bodyText, interactiveSent: postConfirmSpec }
            }

            return { handled: true, replyText: 'Cita confirmada (confirmación unificada enviada)' }
          } catch (err: unknown) {
            // PERSISTENCIA CONVERSACIONAL: Si ese turno se ocupó justo antes de confirmar,
            // NO borramos los servicios, barbero ni fecha: volvemos directo a horarios disponibles.
            const errMsg =
              err instanceof BookingEngineError
                ? err.message
                : 'Ese horario acaba de ocuparse hace unos segundos.'

            return await this.promptTimeSelection({
              integrationBusinessId: businessId,
              targetBusinessId,
              targetBranchName: targetBranch.name,
              targetBranchSlug: targetBranch.slug,
              customerPhone: cleanFrom,
              convId: conv.id,
              serviceIds: svcIds,
              barberId: currentMeta.barberStepShown ? conv.selectedBarberId : null,
              chosenDate: conv.selectedDate!,
              excludeAppointmentId: conv.selectedAppointmentId,
              page: 0,
              currentMeta,
              prefixNotice: `⚠️ *No pudimos tomar ese horario:* ${errMsg}\n\nTus servicios y fecha siguen guardados. Elige otro horario libre:`,
            })
          }
        }

        const savedSlot = currentMeta.confirmedSlot || {
          timeStr: conv.selectedTime!,
          barberId: conv.selectedBarberId || '',
          displayTime: WhatsAppAvailabilityHelper.format12Hour(conv.selectedTime || '10:00'),
        }
        return await this.renderBookingSummary({
          integrationBusinessId: businessId,
          targetBranch,
          customerPhone: cleanFrom,
          convId: conv.id,
          serviceIds: svcIds,
          chosenDate: conv.selectedDate!,
          chosenSlot: savedSlot,
          isReschedule: Boolean(conv.selectedAppointmentId),
          currentMeta,
          prefixNotice: 'Por favor utiliza los botones inferiores para confirmar o modificar tu cita:',
        })
      }

      case 'VIEWING_APPOINTMENTS': {
        if (actionId.startsWith('APPT_PAGE:')) {
          const nextPage = Math.max(0, Number(actionId.replace('APPT_PAGE:', '')) || 0)
          return await this.handleViewAppointments({
            businessId,
            customerPhone: cleanFrom,
            convId: conv.id,
            branchIds: servedBranches.map((b) => b.id),
            branchSlug: targetBranch.slug,
            page: nextPage,
          })
        }

        if (rawText === '0' || ['atras', 'atrás', 'volver'].includes(lowerText)) {
          return await this.returnToMainMenu({
            businessId,
            customerPhone: cleanFrom,
            convId: conv.id,
            businessName: displayBrandName,
            branchSlug: targetBranch.slug,
            bookingEnabled: integration.bookingEnabled,
            branchName: selectedBranch?.name,
            hasMultipleBranches,
          })
        }

        const chosenApptId = actionId.startsWith('APPT_SEL:')
          ? actionId.replace('APPT_SEL:', '').trim()
          : currentMeta.appointments?.[rawText]

        if (!chosenApptId) {
          return await this.handleViewAppointments({
            businessId,
            customerPhone: cleanFrom,
            convId: conv.id,
            branchIds: servedBranches.map((b) => b.id),
            branchSlug: targetBranch.slug,
            page: currentMeta.apptPage || 0,
            prefixNotice: '⚠️ Selecciona la cita que deseas gestionar desde la lista interactiva:',
          })
        }

        return await this.renderAppointmentDetails(
          businessId,
          cleanFrom,
          conv.id,
          chosenApptId,
          targetBranch.slug
        )
      }

      case 'CONFIRMING_CANCEL': {
        const activeApptId =
          (actionId.startsWith('APPT_RESCHEDULE:') && actionId.replace('APPT_RESCHEDULE:', '')) ||
          (actionId.startsWith('APPT_CANCEL_REQ:') && actionId.replace('APPT_CANCEL_REQ:', '')) ||
          (actionId.startsWith('APPT_CANCEL_CONFIRM:') &&
            actionId.replace('APPT_CANCEL_CONFIRM:', '')) ||
          (actionId.startsWith('APPT_CANCEL_ABORT:') &&
            actionId.replace('APPT_CANCEL_ABORT:', '')) ||
          conv.selectedAppointmentId

        if (!activeApptId) {
          return await this.returnToMainMenu({
            businessId,
            customerPhone: cleanFrom,
            convId: conv.id,
            businessName: displayBrandName,
            branchSlug: targetBranch.slug,
            bookingEnabled: integration.bookingEnabled,
            branchName: selectedBranch?.name,
            hasMultipleBranches,
          })
        }

        // Abortar confirmación de cancelación -> regresar al detalle de la cita
        if (
          actionId.startsWith('APPT_CANCEL_ABORT:') ||
          (currentMeta.pendingCancelConfirmation &&
            ['no', 'mantener', 'volver', 'atras', 'atrás', '0'].includes(lowerText))
        ) {
          await prisma.whatsAppConversation.update({
            where: { id: conv.id },
            data: {
              metadata: {
                ...currentMeta,
                pendingCancelConfirmation: false,
              } as Prisma.InputJsonValue,
            },
          })
          return await this.renderAppointmentDetails(
            businessId,
            cleanFrom,
            conv.id,
            activeApptId,
            targetBranch.slug,
            '✅ Tu cita se mantiene programada sin cambios.'
          )
        }

        // Paso 1 de cancelación: Solicitar confirmación explícita con botones nativos
        if (
          actionId.startsWith('APPT_CANCEL_REQ:') ||
          (!currentMeta.pendingCancelConfirmation &&
            (rawText === '2' || lowerText === 'cancelar' || lowerText === 'cancelar cita'))
        ) {
          const appt = await prisma.appointment.findUnique({
            where: { id: activeApptId },
            include: { barber: true, service: true, business: true },
          })

          if (!appt) {
            return await this.returnToMainMenu({
              businessId,
              customerPhone: cleanFrom,
              convId: conv.id,
              businessName: displayBrandName,
              branchSlug: targetBranch.slug,
              bookingEnabled: integration.bookingEnabled,
              prefixMsg: 'ℹ️ La cita seleccionada ya no está disponible.',
              branchName: selectedBranch?.name,
              hasMultipleBranches,
            })
          }

          await prisma.whatsAppConversation.update({
            where: { id: conv.id },
            data: {
              selectedAppointmentId: appt.id,
              metadata: {
                ...currentMeta,
                pendingCancelConfirmation: true,
              } as Prisma.InputJsonValue,
            },
          })

          const { formattedDate, formattedTime } = WhatsAppService.formatDateTime(
            new Date(appt.date),
            appt.business?.timezone
          )
          const confirmCancelSpec: WhatsAppInteractiveMessageSpec = {
            type: 'button',
            headerText: 'Confirmar cancelación',
            bodyText: `⚠️ *¿Deseas cancelar definitivamente esta cita?*\n\n💈 *Sede:* ${appt.business.name}\n✂️ *Barbero:* ${appt.barber.name}\n📅 *Fecha:* ${formattedDate}\n⏰ *Hora:* ${formattedTime}\n🔖 *Código:* ${appt.reservationCode}`,
            buttons: [
              { id: `APPT_CANCEL_CONFIRM:${appt.id}`, title: '✅ Sí, cancelar' },
              { id: `APPT_CANCEL_ABORT:${appt.id}`, title: '↩️ No, mantener' },
            ],
          }
          await this.sendInteractive(
            businessId,
            cleanFrom,
            confirmCancelSpec,
            'CANCEL_SECOND_STEP_PROMPT'
          )
          return {
            handled: true,
            replyText: confirmCancelSpec.bodyText,
            interactiveSent: confirmCancelSpec,
          }
        }

        // Paso 2 de cancelación: Ejecutar cancelación confirmada
        if (
          actionId.startsWith('APPT_CANCEL_CONFIRM:') ||
          (currentMeta.pendingCancelConfirmation &&
            ['si', 'sí', 'confirmar', 'confirmar cancelar', 'si cancelar'].includes(lowerText))
        ) {
          const appt = await prisma.appointment.findUnique({
            where: { id: activeApptId },
            include: { business: true, client: true, service: true, payment: true },
          })

          if (!appt) {
            return await this.returnToMainMenu({
              businessId,
              customerPhone: cleanFrom,
              convId: conv.id,
              businessName: displayBrandName,
              branchSlug: targetBranch.slug,
              bookingEnabled: integration.bookingEnabled,
              branchName: selectedBranch?.name,
              hasMultipleBranches,
            })
          }

          let cancelSendResult: { success: boolean; messageId?: string } = { success: false }
          if (appt.status !== 'CANCELLED' && appt.status !== 'COMPLETED') {
            const apptFinancials = resolveAppointmentFinancials(appt)
            await resolveAppointmentCancellation({
              appointmentId: appt.id,
              businessId: appt.businessId,
              resolutionType: apptFinancials.isDepositApproved
                ? 'PENDING_RESOLUTION'
                : 'NO_PAYMENT_CANCEL',
              reason: 'Cancelada por el cliente desde WhatsApp',
              verifiedByUserId: appt.clientId || 'client_whatsapp',
              verifiedByName: appt.client?.name || 'Cliente WhatsApp',
            })

            try {
              const { dispatchAppointmentNotification } = await import('@/lib/push-dispatcher')
              await dispatchAppointmentNotification({
                eventType: 'APPOINTMENT_CANCELLED',
                appointmentId: appt.id,
                businessId: appt.businessId,
                barberId: appt.barberId,
                clientName: appt.client?.name,
                serviceName: apptFinancials.serviceNamesJoined || appt.service?.name,
              })
            } catch {
              // Ignorar si no hay suscripciones push activas
            }

            cancelSendResult = await WhatsAppService.sendAppointmentCancellation(appt.id)
          }

          await prisma.whatsAppConversation.update({
            where: { id: conv.id },
            data: {
              state: 'IDLE',
              selectedAppointmentId: null,
              metadata: selectedBranchId
                ? { selectedBranchId, branchName: selectedBranch?.name }
                : undefined,
            },
          })

          // UNIFICACIÓN: Solo enviar mensaje conversacional de cierre si la plantilla oficial no se envió
          if (
            !cancelSendResult.success ||
            cancelSendResult.messageId === 'skipped_by_owner_toggle'
          ) {
            const webUrl = buildBookingWebUrl(appt.business.slug)
            const cancelledSpec: WhatsAppInteractiveMessageSpec = {
              type: 'button',
              bodyText: `✅ *Tu cita (${appt.reservationCode}) ha sido cancelada.*\n\nCuando desees agendar nuevamente, puedes hacerlo por aquí o en nuestra web:\n${webUrl}`,
              buttons: [
                { id: 'MENU_BOOK', title: '📅 Nueva reserva' },
                { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' },
              ],
            }
            await this.sendInteractive(businessId, cleanFrom, cancelledSpec, 'CANCEL_COMPLETED')
            return {
              handled: true,
              replyText: cancelledSpec.bodyText,
              interactiveSent: cancelledSpec,
            }
          }

          return {
            handled: true,
            replyText: 'Cita cancelada (notificación unificada enviada)',
          }
        }

        // Reprogramar la cita seleccionada conservando sus servicios y barbero
        if (
          actionId.startsWith('APPT_RESCHEDULE:') ||
          rawText === '1' ||
          lowerText.includes('reprogramar')
        ) {
          const currentAppt = await prisma.appointment.findUnique({
            where: { id: activeApptId },
            include: {
              service: true,
              barber: true,
              business: { select: { id: true, name: true, slug: true } },
            },
          })

          if (!currentAppt) {
            return await this.returnToMainMenu({
              businessId,
              customerPhone: cleanFrom,
              convId: conv.id,
              businessName: displayBrandName,
              branchSlug: targetBranch.slug,
              bookingEnabled: integration.bookingEnabled,
              branchName: selectedBranch?.name,
              hasMultipleBranches,
            })
          }

          const fin = resolveAppointmentFinancials(currentAppt)
          const apptServiceIds =
            fin.meta.services && fin.meta.services.length > 0
              ? fin.meta.services.map((s) => s.id)
              : [currentAppt.serviceId]

          return await this.promptDateSelection({
            integrationBusinessId: businessId,
            targetBusinessId: currentAppt.businessId,
            targetBranchName: currentAppt.business.name,
            targetBranchSlug: currentAppt.business.slug,
            customerPhone: cleanFrom,
            convId: conv.id,
            serviceIds: apptServiceIds,
            barberId: currentAppt.barberId,
            offsetDays: 0,
            currentMeta: {
              ...currentMeta,
              selectedBranchId: currentAppt.businessId,
              branchName: currentAppt.business.name,
              selectedServiceIds: apptServiceIds,
              pendingCancelConfirmation: false,
            },
            prefixNotice: `🔄 *Reprogramando tu cita (${currentAppt.reservationCode})*\nServicios: *${fin.serviceNamesJoined || currentAppt.service.name}* · Barbero: *${currentAppt.barber.name}*`,
          })
        }

        if (rawText === '0' || ['atras', 'atrás', 'volver'].includes(lowerText)) {
          return await this.handleViewAppointments({
            businessId,
            customerPhone: cleanFrom,
            convId: conv.id,
            branchIds: servedBranches.map((b) => b.id),
            branchSlug: targetBranch.slug,
            page: 0,
          })
        }

        return await this.renderAppointmentDetails(
          businessId,
          cleanFrom,
          conv.id,
          activeApptId,
          targetBranch.slug
        )
      }

      default:
        return await this.returnToMainMenu({
          businessId,
          customerPhone: cleanFrom,
          convId: conv.id,
          businessName: displayBrandName,
          branchSlug: targetBranch.slug,
          bookingEnabled: integration.bookingEnabled,
          branchName: selectedBranch?.name,
          hasMultipleBranches,
        })
    }
  }

  /**
   * Envía el Menú Principal con Botones Nativos (1 sede) o Lista Interactiva (múltiples sedes)
   * e incluye el enlace funcional a la página pública de reservas.
   */
  private static async sendMainMenu(params: {
    businessId: string
    customerPhone: string
    businessName: string
    branchSlug: string
    bookingEnabled: boolean
    branchName?: string
    hasMultipleBranches?: boolean
    prefixNotice?: string
  }) {
    const {
      businessId,
      customerPhone,
      businessName,
      branchSlug,
      bookingEnabled,
      branchName,
      hasMultipleBranches,
      prefixNotice,
    } = params

    const webUrl = buildBookingWebUrl(branchSlug)
    const branchSubtitle = branchName && hasMultipleBranches ? `\n📍 *Sede activa:* ${branchName}` : ''
    const greetingBlock = `💈 ¡Hola! Bienvenido a *${businessName}*${branchSubtitle}\n\nSelecciona cómo deseas continuar o agenda directamente en nuestra web:\n🔗 ${webUrl}`
    const bodyText = prefixNotice ? `${prefixNotice}\n\n${greetingBlock}` : greetingBlock

    if (hasMultipleBranches) {
      const spec: WhatsAppInteractiveMessageSpec = {
        type: 'list',
        headerText: businessName,
        bodyText,
        footerText: 'Selecciona una opción o responde con 1, 2, 3 o 4',
        buttonText: 'Abrir menú',
        sections: [
          {
            title: 'Atención y Reservas',
            rows: [
              {
                id: 'MENU_BOOK',
                title: '📅 Reservar cita',
                description: bookingEnabled
                  ? 'Elige servicios, barbero, fecha y hora'
                  : 'Consultar enlace de reserva web',
              },
              {
                id: 'MENU_MY_APPTS',
                title: '📋 Mis citas',
                description: 'Consultar, reprogramar o cancelar citas',
              },
              {
                id: 'MENU_BRANCHES',
                title: '🏢 Cambiar de sede',
                description: branchName ? `Actual: ${branchName}` : 'Seleccionar otra sucursal',
              },
              {
                id: 'MENU_ADVISOR',
                title: '👤 Con un asesor',
                description: 'Atención directa con nuestro equipo',
              },
            ],
          },
        ],
      }

      await this.sendInteractive(businessId, customerPhone, spec, 'MAIN_MENU_LIST')
      return { handled: true, replyText: bodyText, interactiveSent: spec }
    }

    const spec: WhatsAppInteractiveMessageSpec = {
      type: 'button',
      headerText: businessName,
      bodyText,
      footerText: 'Toca un botón para continuar',
      buttons: [
        { id: 'MENU_BOOK', title: '📅 Reservar cita' },
        { id: 'MENU_MY_APPTS', title: '📋 Mis citas' },
        { id: 'MENU_ADVISOR', title: '👤 Con un asesor' },
      ],
    }

    await this.sendInteractive(businessId, customerPhone, spec, 'MAIN_MENU_BUTTONS')
    return { handled: true, replyText: bodyText, interactiveSent: spec }
  }

  /**
   * Selección de sede mediante Lista Interactiva paginada
   */
  private static async promptBranchSelection(params: {
    businessId: string
    customerPhone: string
    convId: string
    companyName: string
    servedBranches: Array<{ id: string; name: string; slug: string; address?: string | null }>
    currentMeta: ConversationSessionMeta
    page: number
    prefixNotice?: string
  }) {
    const {
      businessId,
      customerPhone,
      convId,
      companyName,
      servedBranches,
      currentMeta,
      page,
      prefixNotice,
    } = params

    const pageSize = 7
    const totalPages = Math.max(1, Math.ceil(servedBranches.length / pageSize))
    const safePage = Math.min(Math.max(0, page), totalPages - 1)
    const slice = servedBranches.slice(safePage * pageSize, (safePage + 1) * pageSize)

    const branchMap: Record<string, string> = {}
    const branchRows: WhatsAppInteractiveListRow[] = slice.map((b, idx) => {
      const num = String(idx + 1)
      branchMap[num] = b.id
      return {
        id: `BRANCH_SEL:${b.id}`,
        title: `📍 ${b.name}`,
        description: b.address || 'Sucursal disponible para reservas',
      }
    })

    const navRows: WhatsAppInteractiveListRow[] = []
    if (safePage + 1 < totalPages) {
      navRows.push({
        id: `BRANCH_PAGE:${safePage + 1}`,
        title: '➡️ Más sedes',
        description: 'Ver siguientes sucursales',
      })
    }
    if (safePage > 0) {
      navRows.push({
        id: `BRANCH_PAGE:${safePage - 1}`,
        title: '⬅️ Sedes anteriores',
        description: 'Volver a la página previa',
      })
    }
    navRows.push({
      id: 'NAV_MAIN_MENU',
      title: '🏠 Menú principal',
      description: 'Volver al inicio',
    })

    await prisma.whatsAppConversation.update({
      where: { id: convId },
      data: {
        state: 'MAIN_MENU',
        metadata: {
          ...currentMeta,
          branchSelectionPending: true,
          branchPage: safePage,
          branchMap,
        } as Prisma.InputJsonValue,
      },
    })

    const baseBody = `🏢 *${companyName}*\nSelecciona la sede en la que deseas gestionar tu atención:`
    const bodyText = prefixNotice ? `${prefixNotice}\n\n${baseBody}` : baseBody

    const spec: WhatsAppInteractiveMessageSpec = {
      type: 'list',
      headerText: 'Seleccionar sede',
      bodyText,
      buttonText: 'Elegir sede',
      sections: [
        { title: 'Sedes disponibles', rows: branchRows },
        { title: 'Navegación', rows: navRows },
      ],
    }

    await this.sendInteractive(businessId, customerPhone, spec, 'BRANCH_LIST')
    return { handled: true, replyText: bodyText, interactiveSent: spec }
  }

  /**
   * Selección de servicios con soporte de Lista Interactiva paginada y Carrito Multi-Servicio
   * (permite agregar y eliminar servicios libremente sin reiniciar la reserva).
   */
  private static async renderServicesStep(params: {
    integrationBusinessId: string
    targetBusinessId: string
    targetBranchName: string
    targetBranchSlug: string
    customerPhone: string
    convId: string
    selectedServiceIds: string[]
    browsingAdditional: boolean
    page: number
    currentMeta: ConversationSessionMeta
    prefixNotice?: string
  }) {
    const {
      integrationBusinessId,
      targetBusinessId,
      targetBranchName,
      targetBranchSlug,
      customerPhone,
      convId,
      selectedServiceIds,
      browsingAdditional,
      page,
      currentMeta,
      prefixNotice,
    } = params

    const allServices = await prisma.service.findMany({
      where: { businessId: targetBusinessId, isActive: true },
      orderBy: { price: 'asc' },
    })

    if (allServices.length === 0) {
      const webUrl = buildBookingWebUrl(targetBranchSlug)
      const spec: WhatsAppInteractiveMessageSpec = {
        type: 'button',
        bodyText: `ℹ️ No hay servicios activos configurados en *${targetBranchName}* en este momento.\n\n🔗 Web: ${webUrl}`,
        buttons: [
          { id: 'MENU_ADVISOR', title: '👤 Con un asesor' },
          { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' },
        ],
      }
      await this.sendInteractive(integrationBusinessId, customerPhone, spec, 'NO_SERVICES')
      return { handled: true, replyText: spec.bodyText, interactiveSent: spec }
    }

    const selectedServices = selectedServiceIds
      .map((id) => allServices.find((s) => s.id === id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))
    const validSelectedIds = selectedServices.map((s) => s.id)
    const unselectedServices = allServices.filter((s) => !validSelectedIds.includes(s.id))

    // MODO A: Mostrar catálogo interactivo para elegir primer servicio o agregar uno adicional
    if (validSelectedIds.length === 0 || (browsingAdditional && unselectedServices.length > 0)) {
      const catalogSource = validSelectedIds.length > 0 ? unselectedServices : allServices
      const pageSize = 7
      const totalPages = Math.max(1, Math.ceil(catalogSource.length / pageSize))
      const safePage = Math.min(Math.max(0, page), totalPages - 1)
      const pageItems = catalogSource.slice(safePage * pageSize, (safePage + 1) * pageSize)

      const serviceMap: Record<string, string> = {}
      const serviceRows: WhatsAppInteractiveListRow[] = pageItems.map((s, idx) => {
        const num = String(idx + 1)
        serviceMap[num] = s.id
        const priceFormatted = Number(s.price).toLocaleString('es-CO')
        return {
          id: `SVC_ADD:${s.id}`,
          title: `✂️ ${s.name}`,
          description: `$${priceFormatted} COP · ${s.duration} min · ${s.name}`,
        }
      })

      const navRows: WhatsAppInteractiveListRow[] = []
      if (safePage + 1 < totalPages) {
        navRows.push({
          id: `SVC_PAGE:${safePage + 1}`,
          title: '➡️ Más servicios',
          description: `Ver página ${safePage + 2} de ${totalPages}`,
        })
      }
      if (safePage > 0) {
        navRows.push({
          id: `SVC_PAGE:${safePage - 1}`,
          title: '⬅️ Página anterior',
          description: 'Ver servicios previos',
        })
      }
      if (validSelectedIds.length > 0) {
        navRows.push({
          id: 'SVC_VIEW_CART',
          title: '↩️ Volver a mi lista',
          description: `Mantener mis ${validSelectedIds.length} servicio(s) elegidos`,
        })
      } else {
        navRows.push({
          id: 'NAV_MAIN_MENU',
          title: '🏠 Menú principal',
          description: 'Cancelar y volver al inicio',
        })
      }

      await prisma.whatsAppConversation.update({
        where: { id: convId },
        data: {
          state: 'SELECTING_SERVICE',
          selectedServiceId: validSelectedIds[0] || null,
          metadata: {
            ...currentMeta,
            selectedBranchId: targetBusinessId,
            branchName: targetBranchName,
            selectedServiceIds: validSelectedIds,
            browsingAdditionalServices: true,
            servicePage: safePage,
            services: serviceMap,
          } as Prisma.InputJsonValue,
        },
      })

      const currentSummary =
        selectedServices.length > 0
          ? `\n\n✅ *Ya seleccionados:* ${selectedServices.map((s) => s.name).join(' + ')}`
          : ''

      const baseBody =
        validSelectedIds.length > 0
          ? `➕ *Agregar otro servicio en ${targetBranchName}*${currentSummary}\n\nElige el servicio adicional que deseas sumar:`
          : `💇‍♂️ *Servicios en ${targetBranchName}*\n\nToca el botón inferior para abrir el catálogo interactivo y elegir tu servicio:`
      const bodyText = prefixNotice ? `${prefixNotice}\n\n${baseBody}` : baseBody

      const spec: WhatsAppInteractiveMessageSpec = {
        type: 'list',
        headerText: targetBranchName,
        bodyText,
        footerText:
          totalPages > 1
            ? `Página ${safePage + 1} de ${totalPages} · También puedes enviar el #`
            : 'Selecciona un servicio de la lista',
        buttonText: validSelectedIds.length > 0 ? 'Agregar servicio' : 'Ver servicios',
        sections: [
          { title: 'Catálogo de servicios', rows: serviceRows },
          { title: 'Navegación', rows: navRows },
        ],
      }

      await this.sendInteractive(integrationBusinessId, customerPhone, spec, 'SERVICES_LIST')
      return { handled: true, replyText: bodyText, interactiveSent: spec }
    }

    // MODO B: Carrito de servicios seleccionados (continuar, agregar otro o quitar alguno)
    const totalPrice = selectedServices.reduce((acc, s) => acc + Number(s.price), 0)
    const totalDuration = selectedServices.reduce((acc, s) => acc + Number(s.duration || 30), 0)

    await prisma.whatsAppConversation.update({
      where: { id: convId },
      data: {
        state: 'SELECTING_SERVICE',
        selectedServiceId: validSelectedIds[0],
        metadata: {
          ...currentMeta,
          selectedBranchId: targetBusinessId,
          branchName: targetBranchName,
          selectedServiceIds: validSelectedIds,
          browsingAdditionalServices: false,
          servicePage: 0,
        } as Prisma.InputJsonValue,
      },
    })

    const lines = selectedServices
      .map((s) => `• *${s.name}* — $${Number(s.price).toLocaleString('es-CO')} (${s.duration} min)`)
      .join('\n')

    const cartBodyBase = `✂️ *Tu selección en ${targetBranchName}:*\n${lines}\n\n⏱️ *Duración total:* ${totalDuration} min\n💰 *Subtotal:* $${totalPrice.toLocaleString('es-CO')} COP\n\n¿Deseas continuar o ajustar tus servicios?`
    const bodyText = prefixNotice ? `${prefixNotice}\n\n${cartBodyBase}` : cartBodyBase

    // Si tiene 1 servicio elegido, botones rápidos ultra-directos (Continuar / Agregar otro / Cambiar)
    if (selectedServices.length === 1) {
      const buttons = [{ id: 'SVC_CONTINUE', title: '➡️ Continuar' }]
      if (unselectedServices.length > 0) {
        buttons.push({ id: 'SVC_ADD_MORE', title: '➕ Otro servicio' })
      }
      buttons.push({ id: 'SVC_RESET', title: '🔄 Cambiar servicio' })

      const spec: WhatsAppInteractiveMessageSpec = {
        type: 'button',
        headerText: 'Servicios elegidos',
        bodyText,
        buttons,
      }
      await this.sendInteractive(integrationBusinessId, customerPhone, spec, 'SERVICE_CART_BUTTONS')
      return { handled: true, replyText: bodyText, interactiveSent: spec }
    }

    // Si tiene 2 o más servicios elegidos, Lista Interactiva para Continuar, Agregar más o Eliminar cualquiera en 1 toque
    const actionRows: WhatsAppInteractiveListRow[] = [
      {
        id: 'SVC_CONTINUE',
        title: '➡️ Continuar reserva',
        description: `${selectedServices.length} servicios · $${totalPrice.toLocaleString('es-CO')} COP (${totalDuration} min)`,
      },
    ]
    if (unselectedServices.length > 0) {
      actionRows.push({
        id: 'SVC_ADD_MORE',
        title: '➕ Agregar servicio',
        description: 'Sumar otro servicio adicional a tu cita',
      })
    }

    // Máximo presupuesto de filas para eliminación respetando tope de 10 filas de Meta
    const maxRemoveRows = Math.max(1, 10 - actionRows.length - 1)
    const removeRows: WhatsAppInteractiveListRow[] = selectedServices
      .slice(0, maxRemoveRows)
      .map((s) => ({
        id: `SVC_REM:${s.id}`,
        title: `🗑️ Quitar ${s.name}`,
        description: `Retirar ${s.name} ($${Number(s.price).toLocaleString('es-CO')})`,
      }))

    const sections: WhatsAppInteractiveListSection[] = [
      { title: 'Continuar o sumar', rows: actionRows },
      { title: 'Eliminar un servicio', rows: removeRows },
      {
        title: 'Navegación',
        rows: [
          {
            id: 'NAV_MAIN_MENU',
            title: '🏠 Menú principal',
            description: 'Cancelar y regresar al inicio',
          },
        ],
      },
    ]

    const spec: WhatsAppInteractiveMessageSpec = {
      type: 'list',
      headerText: `${selectedServices.length} servicios elegidos`,
      bodyText,
      buttonText: 'Opciones de cita',
      sections,
    }

    await this.sendInteractive(integrationBusinessId, customerPhone, spec, 'SERVICE_CART_LIST')
    return { handled: true, replyText: bodyText, interactiveSent: spec }
  }

  /**
   * Selección de barbero mediante Lista Interactiva paginada
   */
  private static async promptBarberSelection(params: {
    integrationBusinessId: string
    targetBusinessId: string
    targetBranchName: string
    targetBranchSlug: string
    allowBarberSelection: boolean
    customerPhone: string
    convId: string
    serviceIds: string[]
    currentMeta: ConversationSessionMeta
    page: number
    forceShowEvenIfSkipped?: boolean
    prefixNotice?: string
  }) {
    const {
      integrationBusinessId,
      targetBusinessId,
      targetBranchName,
      targetBranchSlug,
      allowBarberSelection,
      customerPhone,
      convId,
      serviceIds,
      currentMeta,
      page,
      forceShowEvenIfSkipped = false,
      prefixNotice,
    } = params

    const barbers = await prisma.barber.findMany({
      where: { businessId: targetBusinessId, status: 'ACTIVE' },
      orderBy: { name: 'asc' },
    })

    if (!allowBarberSelection || (barbers.length <= 1 && !forceShowEvenIfSkipped)) {
      const autoBarberId = barbers.length === 1 ? barbers[0].id : null
      return await this.promptDateSelection({
        integrationBusinessId,
        targetBusinessId,
        targetBranchName,
        targetBranchSlug,
        customerPhone,
        convId,
        serviceIds,
        barberId: autoBarberId,
        offsetDays: 0,
        currentMeta: {
          ...currentMeta,
          selectedServiceIds: serviceIds,
          barberStepShown: false,
        },
      })
    }

    const pageSize = 6
    const totalPages = Math.max(1, Math.ceil(barbers.length / pageSize))
    const safePage = Math.min(Math.max(0, page), totalPages - 1)
    const slice = barbers.slice(safePage * pageSize, (safePage + 1) * pageSize)

    const barberMap: Record<string, string> = { '0': 'ANY' }
    const barberRows: WhatsAppInteractiveListRow[] = [
      {
        id: 'BARBER_ANY',
        title: '⚡ Cualquiera libre',
        description: 'Asignar el primer profesional disponible (más horarios)',
      },
      ...slice.map((b, idx) => {
        const num = String(idx + 1)
        barberMap[num] = b.id
        return {
          id: `BARBER_SEL:${b.id}`,
          title: `💈 ${b.name}`,
          description: b.specialty || 'Barbero profesional disponible',
        }
      }),
    ]

    const navRows: WhatsAppInteractiveListRow[] = []
    if (safePage + 1 < totalPages) {
      navRows.push({
        id: `BARBER_PAGE:${safePage + 1}`,
        title: '➡️ Más barberos',
        description: 'Ver más profesionales del equipo',
      })
    }
    if (safePage > 0) {
      navRows.push({
        id: `BARBER_PAGE:${safePage - 1}`,
        title: '⬅️ Barberos previos',
        description: 'Volver a la página anterior',
      })
    }
    navRows.push({
      id: 'NAV_BACK_SERVICES',
      title: '⬅️ Editar servicios',
      description: 'Agregar o quitar servicios sin perder tu avance',
    })

    await prisma.whatsAppConversation.update({
      where: { id: convId },
      data: {
        state: 'SELECTING_BARBER',
        selectedServiceId: serviceIds[0],
        metadata: {
          ...currentMeta,
          selectedBranchId: targetBusinessId,
          branchName: targetBranchName,
          selectedServiceIds: serviceIds,
          barberStepShown: true,
          barberPage: safePage,
          barbers: barberMap,
        } as Prisma.InputJsonValue,
      },
    })

    const baseBody = `💈 *Profesionales en ${targetBranchName}*\nSelecciona con quién deseas agendar tu cita:`
    const bodyText = prefixNotice ? `${prefixNotice}\n\n${baseBody}` : baseBody

    const spec: WhatsAppInteractiveMessageSpec = {
      type: 'list',
      headerText: 'Elegir barbero',
      bodyText,
      footerText: 'Tu selección de servicios se mantiene guardada',
      buttonText: 'Elegir barbero',
      sections: [
        { title: 'Equipo disponible', rows: barberRows },
        { title: 'Navegación', rows: navRows },
      ],
    }

    await this.sendInteractive(integrationBusinessId, customerPhone, spec, 'BARBER_LIST')
    return { handled: true, replyText: bodyText, interactiveSent: spec }
  }

  /**
   * Selección de fecha mediante Lista Interactiva de próximos días abiertos + opción de fecha personalizada
   */
  private static async promptDateSelection(params: {
    integrationBusinessId: string
    targetBusinessId: string
    targetBranchName: string
    targetBranchSlug: string
    customerPhone: string
    convId: string
    serviceIds: string[]
    barberId: string | null
    offsetDays?: number
    currentMeta?: ConversationSessionMeta
    prefixNotice?: string
  }) {
    const {
      integrationBusinessId,
      targetBusinessId,
      targetBranchName,
      targetBranchSlug,
      customerPhone,
      convId,
      serviceIds,
      barberId,
      offsetDays = 0,
      prefixNotice,
    } = params

    const convRecord = await prisma.whatsAppConversation.findUnique({
      where: { id: convId },
      select: { metadata: true, selectedAppointmentId: true },
    })
    const existingMeta: ConversationSessionMeta =
      params.currentMeta ||
      (((convRecord?.metadata as Record<string, unknown>) as ConversationSessionMeta) ?? {})

    // Consultar días abiertos del negocio y cierres programados para sugerir fechas hábiles reales
    const [businessPage, closures, services, barber] = await Promise.all([
      prisma.businessPage.findUnique({
        where: { businessId: targetBusinessId },
        select: { businessHours: true },
      }),
      prisma.branchClosure.findMany({
        where: {
          businessId: targetBusinessId,
          endDate: { gte: new Date(new Date().setHours(0, 0, 0, 0)) },
        },
      }),
      prisma.service.findMany({
        where: { id: { in: serviceIds } },
      }),
      barberId ? prisma.barber.findUnique({ where: { id: barberId } }) : Promise.resolve(null),
    ])

    const parsedSchedule = businessPage?.businessHours
      ? parseSchedule(businessPage.businessHours)
      : null

    const openDates: Array<{ dateStr: string; shortTitle: string; longLabel: string }> = []
    const baseNow = new Date()
    let cursor = Math.max(0, offsetDays)
    const maxLookahead = cursor + 21

    while (openDates.length < 6 && cursor < maxLookahead) {
      const candidate = new Date(baseNow)
      candidate.setDate(baseNow.getDate() + cursor)
      const dayOfWeek = candidate.getDay()
      const daySched = parsedSchedule?.find((d) => d.dayIndex === dayOfWeek)
      const isOpenBySchedule = !daySched || daySched.isOpen

      const startDay = new Date(
        candidate.getFullYear(),
        candidate.getMonth(),
        candidate.getDate(),
        0,
        0,
        0
      )
      const endDay = new Date(
        candidate.getFullYear(),
        candidate.getMonth(),
        candidate.getDate(),
        23,
        59,
        59
      )
      const isClosedByHoliday = closures.some(
        (c) => new Date(c.startDate) <= endDay && new Date(c.endDate) >= startDay
      )

      if (isOpenBySchedule && !isClosedByHoliday) {
        const dateStr = `${candidate.getFullYear()}-${pad2(candidate.getMonth() + 1)}-${pad2(candidate.getDate())}`
        const { shortTitle, longLabel } = formatReadableDateStr(dateStr)
        openDates.push({ dateStr, shortTitle, longLabel })
      }
      cursor++
    }

    // Fallback en caso de horarios completamente cerrados en configuración
    if (openDates.length === 0) {
      const rawDates = WhatsAppAvailabilityHelper.getNextDates(6)
      for (const rd of rawDates) {
        const { shortTitle, longLabel } = formatReadableDateStr(rd.dateStr)
        openDates.push({ dateStr: rd.dateStr, shortTitle, longLabel })
      }
    }

    const dateMap: Record<string, string> = {}
    const dateRows: WhatsAppInteractiveListRow[] = openDates.map((d, idx) => {
      const num = String(idx + 1)
      dateMap[num] = d.dateStr
      return {
        id: `DATE_SEL:${d.dateStr}`,
        title: `📅 ${d.shortTitle}`,
        description: d.longLabel,
      }
    })

    const extraRows: WhatsAppInteractiveListRow[] = [
      {
        id: `DATE_MORE:${cursor}`,
        title: '➡️ Ver más fechas',
        description: 'Consultar disponibilidad en días siguientes',
      },
      {
        id: 'DATE_CUSTOM',
        title: '✍️ Otra fecha exacta',
        description: 'Escribir un día específico (ej: 20/12)',
      },
    ]

    if (offsetDays > 0) {
      extraRows.push({
        id: `DATE_MORE:${Math.max(0, offsetDays - 6)}`,
        title: '⬅️ Fechas anteriores',
        description: 'Volver a los días más cercanos',
      })
    }

    const backRowId = convRecord?.selectedAppointmentId
      ? `APPT_SEL:${convRecord.selectedAppointmentId}`
      : existingMeta.barberStepShown
      ? 'NAV_BACK_BARBER'
      : 'NAV_BACK_SERVICES'

    extraRows.push({
      id: backRowId,
      title: '⬅️ Paso anterior',
      description: 'Retroceder conservando tu selección',
    })

    await prisma.whatsAppConversation.update({
      where: { id: convId },
      data: {
        state: 'SELECTING_DATE',
        selectedServiceId: serviceIds[0],
        selectedBarberId: barberId,
        metadata: {
          ...existingMeta,
          selectedBranchId: targetBusinessId,
          branchName: targetBranchName,
          selectedServiceIds: serviceIds,
          dateOffsetDays: offsetDays,
          awaitingCustomDate: false,
          dates: dateMap,
        } as Prisma.InputJsonValue,
      },
    })

    const svcSummary =
      services.length > 0
        ? services.map((s) => s.name).join(' + ')
        : 'Servicio seleccionado'
    const barberLabel = barber?.name || 'Cualquiera disponible'
    const webUrl = buildBookingWebUrl(targetBranchSlug)

    const baseBody = `📅 *Selecciona la fecha para tu cita*\n\n✂️ *Servicios:* ${svcSummary}\n💈 *Barbero:* ${barberLabel}\n🔗 *Agenda web:* ${webUrl}`
    const bodyText = prefixNotice ? `${prefixNotice}\n\n${baseBody}` : baseBody

    const spec: WhatsAppInteractiveMessageSpec = {
      type: 'list',
      headerText: 'Elegir fecha',
      bodyText,
      footerText: 'También puedes escribir una fecha (ej: 15/12)',
      buttonText: 'Elegir fecha',
      sections: [
        { title: 'Próximos días abiertos', rows: dateRows },
        { title: 'Más opciones', rows: extraRows.slice(0, 10 - dateRows.length) },
      ],
    }

    await this.sendInteractive(integrationBusinessId, customerPhone, spec, 'DATE_LIST')
    return { handled: true, replyText: bodyText, interactiveSent: spec }
  }

  /**
   * Muestra los horarios disponibles reales mediante Lista Interactiva Paginada (máx 10 filas Meta).
   * Si esa fecha no tiene disponibilidad, conserva intactos los servicios y barbero y ofrece elegir otra fecha.
   */
  private static async promptTimeSelection(params: {
    integrationBusinessId: string
    targetBusinessId: string
    targetBranchName: string
    targetBranchSlug: string
    customerPhone: string
    convId: string
    serviceIds: string[]
    barberId: string | null
    chosenDate: string
    excludeAppointmentId?: string | null
    page: number
    currentMeta: ConversationSessionMeta
    prefixNotice?: string
  }) {
    const {
      integrationBusinessId,
      targetBusinessId,
      targetBranchName,
      targetBranchSlug,
      customerPhone,
      convId,
      serviceIds,
      barberId,
      chosenDate,
      excludeAppointmentId,
      page,
      currentMeta,
      prefixNotice,
    } = params

    const services = await prisma.service.findMany({
      where: { id: { in: serviceIds }, isActive: true },
    })
    const totalDuration =
      services.reduce((sum, s) => sum + Number(s.duration || 30), 0) || 30

    const slots = await WhatsAppAvailabilityHelper.getAvailableSlots({
      businessId: targetBusinessId,
      serviceId: serviceIds[0],
      barberId,
      dateStr: chosenDate,
      customDurationMinutes: totalDuration,
      excludeAppointmentId,
    })

    const { longLabel, shortTitle } = formatReadableDateStr(chosenDate)

    // Si no hay horarios en ese día, NUNCA reiniciar la reserva: mantener servicios y barbero y ofrecer otra fecha
    if (slots.length === 0) {
      return await this.promptDateSelection({
        integrationBusinessId,
        targetBusinessId,
        targetBranchName,
        targetBranchSlug,
        customerPhone,
        convId,
        serviceIds,
        barberId,
        offsetDays: currentMeta.dateOffsetDays || 0,
        currentMeta,
        prefixNotice: `😔 *Sin turnos libres para el ${longLabel}* en ${targetBranchName}.\n\nHemos conservado tus servicios${barberId ? ' y tu barbero' : ''}. Elige otra fecha disponible:`,
      })
    }

    // Presupuesto estricto de filas Meta (<= 10 filas totales incluyendo navegación)
    const pageSize = slots.length <= 9 ? 9 : 7
    const totalPages = Math.max(1, Math.ceil(slots.length / pageSize))
    const safePage = Math.min(Math.max(0, page), totalPages - 1)
    const pageSlots = slots.slice(safePage * pageSize, (safePage + 1) * pageSize)

    const slotMap: Record<string, { timeStr: string; barberId: string; displayTime: string }> = {}
    const slotRows: WhatsAppInteractiveListRow[] = pageSlots.map((slot, idx) => {
      const num = String(idx + 1)
      slotMap[num] = {
        timeStr: slot.timeStr,
        barberId: slot.barberId,
        displayTime: slot.displayTime,
      }
      return {
        id: `SLOT_SEL:${slot.timeStr}|${slot.barberId}`,
        title: `⏰ ${slot.displayTime}`,
        description: `Con ${slot.barberName} · ${totalDuration} min`,
      }
    })

    const navRows: WhatsAppInteractiveListRow[] = []
    if (safePage + 1 < totalPages) {
      navRows.push({
        id: `SLOT_PAGE:${safePage + 1}`,
        title: '➡️ Más horarios',
        description: `Ver turnos siguientes (${safePage + 2}/${totalPages})`,
      })
    }
    if (safePage > 0) {
      navRows.push({
        id: `SLOT_PAGE:${safePage - 1}`,
        title: '⬅️ Horarios previos',
        description: 'Volver a los turnos más temprano',
      })
    }
    navRows.push({
      id: 'NAV_BACK_DATE',
      title: '📅 Cambiar fecha',
      description: 'Elegir otro día conservando tus servicios',
    })

    await prisma.whatsAppConversation.update({
      where: { id: convId },
      data: {
        state: 'SELECTING_TIME',
        selectedServiceId: serviceIds[0],
        selectedBarberId: barberId,
        selectedDate: chosenDate,
        metadata: {
          ...currentMeta,
          selectedBranchId: targetBusinessId,
          branchName: targetBranchName,
          selectedServiceIds: serviceIds,
          slotPage: safePage,
          slots: slotMap,
        } as Prisma.InputJsonValue,
      },
    })

    const baseBody = `⏰ *Horarios disponibles (${shortTitle})*\n📍 *Sede:* ${targetBranchName}\n⏱️ *Duración:* ${totalDuration} min (${slots.length} turnos libres)`
    const bodyText = prefixNotice ? `${prefixNotice}\n\n${baseBody}` : baseBody

    const spec: WhatsAppInteractiveMessageSpec = {
      type: 'list',
      headerText: shortTitle,
      bodyText,
      footerText:
        totalPages > 1
          ? `Página ${safePage + 1} de ${totalPages} · Toca para elegir hora`
          : 'Selecciona el horario que prefieras',
      buttonText: 'Ver horarios',
      sections: [
        { title: 'Turnos disponibles', rows: slotRows },
        { title: 'Opciones', rows: navRows },
      ],
    }

    await this.sendInteractive(integrationBusinessId, customerPhone, spec, 'TIME_SLOTS_LIST')
    return { handled: true, replyText: bodyText, interactiveSent: spec }
  }

  /**
   * Identificación explícita del cliente antes de confirmar su reserva:
   * - Si ya existe un cliente registrado para ese teléfono dentro del MISMO negocio (multitenant),
   *   le permite conservarlo con un toque o modificarlo.
   * - Si es su primera reserva (o el nombre guardado es genérico), le solicita su nombre completo.
   * - Nunca utiliza silenciosamente el apodo o emojis del perfil de WhatsApp.
   */
  private static async promptClientIdentification(params: {
    integrationBusinessId: string
    targetBranch: {
      id: string
      name: string
      slug: string
      address?: string | null
    }
    customerPhone: string
    convId: string
    serviceIds: string[]
    chosenDate: string
    chosenSlot: { timeStr: string; barberId: string; displayTime: string }
    currentMeta: ConversationSessionMeta
    prefixNotice?: string
  }) {
    const {
      integrationBusinessId,
      targetBranch,
      customerPhone,
      convId,
      serviceIds,
      chosenDate,
      chosenSlot,
      currentMeta,
      prefixNotice,
    } = params

    const { cleanPhone, last10Digits } = normalizeCustomerPhone(customerPhone)
    const existingClient = await prisma.client.findFirst({
      where: {
        businessId: targetBranch.id,
        OR: [
          { phone: cleanPhone },
          { phone: customerPhone },
          ...(last10Digits.length === 10 ? [{ phone: { endsWith: last10Digits } }] : []),
        ],
      },
      select: { id: true, name: true },
    })

    if (existingClient && isUsableStoredClientName(existingClient.name)) {
      const firstName = existingClient.name.trim().split(/\s+/)[0] || existingClient.name.trim()
      const keepLabel = `✅ Soy ${firstName}`.slice(0, 20)

      await prisma.whatsAppConversation.update({
        where: { id: convId },
        data: {
          state: 'CONFIRMING_BOOKING',
          selectedServiceId: serviceIds[0],
          selectedBarberId: chosenSlot.barberId,
          selectedDate: chosenDate,
          selectedTime: chosenSlot.timeStr,
          metadata: {
            ...currentMeta,
            clientNameStep: 'CONFIRMING',
            selectedBranchId: targetBranch.id,
            branchName: targetBranch.name,
            selectedServiceIds: serviceIds,
            confirmedSlot: chosenSlot,
            existingClientId: existingClient.id,
            existingClientName: existingClient.name.trim(),
          } as Prisma.InputJsonValue,
        },
      })

      const baseBody = `🙋 *Confirma tu nombre para la reserva*\n\nTenemos registrado el nombre *${existingClient.name.trim()}* para este número en *${targetBranch.name}*.\n\n¿Deseas usar este nombre en tu reserva y comprobante?`
      const bodyText = prefixNotice ? `${prefixNotice}\n\n${baseBody}` : baseBody

      const spec: WhatsAppInteractiveMessageSpec = {
        type: 'button',
        headerText: 'Tus datos',
        bodyText,
        footerText: 'Conservamos tu horario mientras confirmas',
        buttons: [
          { id: 'NAME_KEEP', title: keepLabel },
          { id: 'NAME_CHANGE', title: '✏️ Cambiar nombre' },
          { id: 'NAV_BACK_TIME', title: '⬅️ Cambiar hora' },
        ],
      }

      await this.sendInteractive(integrationBusinessId, customerPhone, spec, 'CLIENT_NAME_CONFIRM')
      return { handled: true, replyText: bodyText, interactiveSent: spec }
    }

    return await this.promptClientNameInput({
      integrationBusinessId,
      targetBranch,
      customerPhone,
      convId,
      serviceIds,
      chosenDate,
      chosenSlot,
      currentMeta: {
        ...currentMeta,
        existingClientId: existingClient?.id || null,
        existingClientName: null,
      },
      prefixNotice,
    })
  }

  /**
   * Solicita al cliente escribir su nombre completo con botones de escape para nunca dejarlo atrapado.
   */
  private static async promptClientNameInput(params: {
    integrationBusinessId: string
    targetBranch: {
      id: string
      name: string
      slug: string
      address?: string | null
    }
    customerPhone: string
    convId: string
    serviceIds: string[]
    chosenDate: string
    chosenSlot: { timeStr: string; barberId: string; displayTime: string }
    currentMeta: ConversationSessionMeta
    prefixNotice?: string
  }) {
    const {
      integrationBusinessId,
      targetBranch,
      customerPhone,
      convId,
      serviceIds,
      chosenDate,
      chosenSlot,
      currentMeta,
      prefixNotice,
    } = params

    await prisma.whatsAppConversation.update({
      where: { id: convId },
      data: {
        state: 'CONFIRMING_BOOKING',
        selectedServiceId: serviceIds[0],
        selectedBarberId: chosenSlot.barberId,
        selectedDate: chosenDate,
        selectedTime: chosenSlot.timeStr,
        metadata: {
          ...currentMeta,
          clientNameStep: 'ENTERING',
          selectedBranchId: targetBranch.id,
          branchName: targetBranch.name,
          selectedServiceIds: serviceIds,
          confirmedSlot: chosenSlot,
          clientNameConfirmed: false,
        } as Prisma.InputJsonValue,
      },
    })

    const baseBody = `🙋 *¿A qué nombre registramos tu reserva?*\n\nEscribe tu *nombre completo* (ej. *Carlos Mendoza*) para incluirlo en tu cita y comprobante en *${targetBranch.name}*.\n\n_No necesitas crear una cuenta; solo te pedimos tu nombre._`
    const bodyText = prefixNotice ? `${prefixNotice}\n\n${baseBody}` : baseBody

    const spec: WhatsAppInteractiveMessageSpec = {
      type: 'button',
      headerText: 'Nombre del cliente',
      bodyText,
      footerText: 'Responde escribiendo tu nombre completo',
      buttons: [
        { id: 'NAV_BACK_TIME', title: '⬅️ Cambiar hora' },
        { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' },
      ],
    }

    await this.sendInteractive(integrationBusinessId, customerPhone, spec, 'CLIENT_NAME_PROMPT')
    return { handled: true, replyText: bodyText, interactiveSent: spec }
  }

  /**
   * Renderiza el Resumen de Reserva con Botones Nativos de Confirmación, Modificación y Cancelación
   */
  private static async renderBookingSummary(params: {
    integrationBusinessId: string
    targetBranch: {
      id: string
      name: string
      slug: string
      address?: string | null
      depositEnabled?: boolean
      depositType?: string | null
      depositPercentage?: number | null
      depositFixedAmount?: unknown
      depositInstructions?: string | null
    }
    customerPhone: string
    convId: string
    serviceIds: string[]
    chosenDate: string
    chosenSlot: { timeStr: string; barberId: string; displayTime: string }
    isReschedule: boolean
    currentMeta: ConversationSessionMeta
    prefixNotice?: string
  }) {
    const {
      integrationBusinessId,
      targetBranch,
      customerPhone,
      convId,
      serviceIds,
      chosenDate,
      chosenSlot,
      isReschedule,
      currentMeta,
      prefixNotice,
    } = params

    const [dbServices, barber] = await Promise.all([
      prisma.service.findMany({ where: { id: { in: serviceIds } } }),
      chosenSlot.barberId
        ? prisma.barber.findUnique({ where: { id: chosenSlot.barberId } })
        : Promise.resolve(null),
    ])

    const orderedServices = serviceIds
      .map((id) => dbServices.find((s) => s.id === id))
      .filter((s): s is NonNullable<typeof s> => Boolean(s))

    const totalPrice = orderedServices.reduce((sum, s) => sum + Number(s.price), 0)
    const totalDuration = orderedServices.reduce((sum, s) => sum + Number(s.duration || 30), 0)
    const serviceNames = orderedServices.map((s) => s.name).join(' + ')
    const { longLabel } = formatReadableDateStr(chosenDate)

    const depositCfg = parseBusinessDepositConfig(targetBranch)
    const { depositRequired, remainingBalance } = calculateDepositAmount(totalPrice, depositCfg)
    const methodsSummary =
      !isReschedule && depositCfg.depositEnabled && depositRequired > 0
        ? formatPaymentMethodsSummary(depositCfg)
        : ''

    let depositBlock = ''
    if (!isReschedule && depositCfg.depositEnabled && depositRequired > 0) {
      depositBlock = `\n💳 *Anticipo requerido:* $${depositRequired.toLocaleString('es-CO')} COP\n💵 *Saldo en barbería:* $${remainingBalance.toLocaleString('es-CO')} COP${
        methodsSummary ? `\n\n📌 *Medios de pago:*\n${methodsSummary}` : ''
      }`
    }

    const webUrl = buildBookingWebUrl(targetBranch.slug)
    const headerTitle = isReschedule ? 'Confirmar reprogramación' : 'Resumen de tu reserva'
    const clientLine =
      !isReschedule && currentMeta.confirmedClientName
        ? `\n🙋 *Cliente:* ${currentMeta.confirmedClientName}`
        : ''

    const summaryCore = `📋 *${isReschedule ? 'Resumen de Reprogramación' : 'Resumen de tu Reserva'}*
───────────────────
💈 *Barbería:* ${targetBranch.name}${targetBranch.address ? `\n📍 *Dirección:* ${targetBranch.address}` : ''}${clientLine}
✂️ *Servicios:* ${serviceNames} (${totalDuration} min)
👤 *Barbero:* ${barber?.name || 'Asignado automáticamente'}
📅 *Fecha:* ${longLabel}
⏰ *Hora:* ${chosenSlot.displayTime}
💰 *Total:* $${totalPrice.toLocaleString('es-CO')} COP${depositBlock}
───────────────────
🔗 *Web:* ${webUrl}`

    const bodyText = prefixNotice ? `${prefixNotice}\n\n${summaryCore}` : summaryCore

    await prisma.whatsAppConversation.update({
      where: { id: convId },
      data: {
        state: 'CONFIRMING_BOOKING',
        selectedServiceId: serviceIds[0],
        selectedTime: chosenSlot.timeStr,
        selectedBarberId: chosenSlot.barberId,
        selectedDate: chosenDate,
        metadata: {
          ...currentMeta,
          clientNameStep: null,
          selectedBranchId: targetBranch.id,
          branchName: targetBranch.name,
          selectedServiceIds: serviceIds,
          confirmedSlot: chosenSlot,
          editingStepMenuOpen: false,
        } as Prisma.InputJsonValue,
      },
    })

    const spec: WhatsAppInteractiveMessageSpec = {
      type: 'button',
      headerText: headerTitle,
      bodyText,
      footerText: 'Confirma o modifica cualquier paso sin perder datos',
      buttons: [
        { id: 'BOOK_CONFIRM', title: '✅ Confirmar cita' },
        { id: 'BOOK_EDIT', title: '✏️ Modificar datos' },
        { id: 'BOOK_CANCEL', title: '❌ Cancelar' },
      ],
    }

    await this.sendInteractive(integrationBusinessId, customerPhone, spec, 'BOOKING_SUMMARY_CONFIRM')
    return { handled: true, replyText: bodyText, interactiveSent: spec }
  }

  /**
   * Consulta las citas activas del cliente mediante Lista Interactiva o Botones de acción
   */
  private static async handleViewAppointments(params: {
    businessId: string
    customerPhone: string
    convId: string
    branchIds: string[]
    branchSlug: string
    page: number
    prefixNotice?: string
  }) {
    const { businessId, customerPhone, convId, branchIds, branchSlug, page, prefixNotice } = params
    const now = new Date()
    const { cleanPhone, last10Digits } = normalizeCustomerPhone(customerPhone)

    const appointments = await prisma.appointment.findMany({
      where: {
        businessId: { in: branchIds },
        client: {
          OR: [
            { phone: cleanPhone },
            { phone: customerPhone },
            ...(last10Digits.length === 10 ? [{ phone: { endsWith: last10Digits } }] : []),
          ],
        },
        status: { in: ['PENDING', 'CONFIRMED'] },
        date: { gte: now },
      },
      include: {
        service: true,
        barber: true,
        payment: true,
        business: { select: { id: true, name: true, slug: true, address: true, timezone: true } },
      },
      orderBy: { date: 'asc' },
    })

    if (appointments.length === 0) {
      const webUrl = buildBookingWebUrl(branchSlug)
      const spec: WhatsAppInteractiveMessageSpec = {
        type: 'button',
        bodyText: `📋 No tienes citas activas programadas en este momento.\n\n¿Deseas agendar una nueva cita por aquí o en nuestra web?\n🔗 ${webUrl}`,
        buttons: [
          { id: 'MENU_BOOK', title: '📅 Reservar cita' },
          { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' },
        ],
      }
      await this.sendInteractive(businessId, customerPhone, spec, 'NO_ACTIVE_APPOINTMENTS')
      return { handled: true, replyText: spec.bodyText, interactiveSent: spec }
    }

    // Si solo tiene 1 cita activa, llevarlo directo al panel interactivo de esa cita para ahorrarle clics
    if (appointments.length === 1 && !prefixNotice) {
      return await this.renderAppointmentDetails(
        businessId,
        customerPhone,
        convId,
        appointments[0].id,
        appointments[0].business.slug
      )
    }

    const pageSize = 7
    const totalPages = Math.max(1, Math.ceil(appointments.length / pageSize))
    const safePage = Math.min(Math.max(0, page), totalPages - 1)
    const slice = appointments.slice(safePage * pageSize, (safePage + 1) * pageSize)

    const apptMap: Record<string, string> = {}
    const apptRows: WhatsAppInteractiveListRow[] = slice.map((appt, idx) => {
      const num = String(idx + 1)
      apptMap[num] = appt.id
      const { formattedDate, formattedTime } = WhatsAppService.formatDateTime(
        new Date(appt.date),
        appt.business?.timezone
      )
      const fin = resolveAppointmentFinancials(appt)
      return {
        id: `APPT_SEL:${appt.id}`,
        title: `🗓️ ${formattedTime} · ${appt.reservationCode}`,
        description: `${fin.serviceNamesJoined || appt.service.name} con ${appt.barber.name} (${formattedDate})`,
      }
    })

    const navRows: WhatsAppInteractiveListRow[] = []
    if (safePage + 1 < totalPages) {
      navRows.push({
        id: `APPT_PAGE:${safePage + 1}`,
        title: '➡️ Más citas',
        description: 'Ver citas posteriores',
      })
    }
    if (safePage > 0) {
      navRows.push({
        id: `APPT_PAGE:${safePage - 1}`,
        title: '⬅️ Citas anteriores',
        description: 'Volver a las citas más próximas',
      })
    }
    navRows.push({
      id: 'NAV_MAIN_MENU',
      title: '🏠 Menú principal',
      description: 'Volver al menú de inicio',
    })

    const convRecord = await prisma.whatsAppConversation.findUnique({
      where: { id: convId },
      select: { metadata: true },
    })
    const existingMeta = ((convRecord?.metadata as Record<string, unknown>) || {}) as ConversationSessionMeta

    await prisma.whatsAppConversation.update({
      where: { id: convId },
      data: {
        state: 'VIEWING_APPOINTMENTS',
        metadata: {
          ...existingMeta,
          apptPage: safePage,
          appointments: apptMap,
        } as Prisma.InputJsonValue,
      },
    })

    const baseBody = `📋 *Tienes ${appointments.length} citas activas programadas.*\nSelecciona cuál deseas consultar, reprogramar o cancelar:`
    const bodyText = prefixNotice ? `${prefixNotice}\n\n${baseBody}` : baseBody

    const spec: WhatsAppInteractiveMessageSpec = {
      type: 'list',
      headerText: 'Mis citas activas',
      bodyText,
      buttonText: 'Elegir cita',
      sections: [
        { title: 'Citas programadas', rows: apptRows },
        { title: 'Navegación', rows: navRows },
      ],
    }

    await this.sendInteractive(businessId, customerPhone, spec, 'APPOINTMENTS_LIST')
    return { handled: true, replyText: bodyText, interactiveSent: spec }
  }

  /**
   * Muestra el detalle de una cita activa con Botones Nativos para Reprogramar o Cancelar
   */
  private static async renderAppointmentDetails(
    businessId: string,
    customerPhone: string,
    convId: string,
    appointmentId: string,
    fallbackSlug: string,
    prefixNotice?: string
  ) {
    const appt = await prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: {
        service: true,
        barber: true,
        payment: true,
        business: { select: { id: true, name: true, slug: true, address: true, timezone: true } },
      },
    })

    if (!appt) {
      const spec: WhatsAppInteractiveMessageSpec = {
        type: 'button',
        bodyText: 'ℹ️ No encontramos esa cita activa.',
        buttons: [
          { id: 'MENU_BOOK', title: '📅 Reservar cita' },
          { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' },
        ],
      }
      await this.sendInteractive(businessId, customerPhone, spec, 'APPOINTMENT_NOT_FOUND')
      return { handled: true, replyText: spec.bodyText, interactiveSent: spec }
    }

    const { formattedDate, formattedTime } = WhatsAppService.formatDateTime(
      new Date(appt.date),
      appt.business?.timezone
    )
    const fin = resolveAppointmentFinancials(appt)
    const tokenVersion = Number(fin.meta.managementTokenVersion || 1)
    const webUrl = buildSecureBookingManagementUrl({
      slug: appt.business.slug || fallbackSlug,
      appointmentId: appt.id,
      businessId: appt.businessId,
      reservationCode: appt.reservationCode,
      appointmentDate: new Date(appt.date),
      tokenVersion,
    })

    const depositNotice =
      fin.depositRequired > 0
        ? fin.isDepositApproved
          ? `\n✅ *Anticipo verificado* · Saldo: $${fin.remainingBalance.toLocaleString('es-CO')} COP`
          : fin.depositStatus === 'PROOF_SUBMITTED'
          ? `\n⏳ *Comprobante en verificación*`
          : `\n💳 *Anticipo pendiente:* $${fin.depositRequired.toLocaleString('es-CO')} COP`
        : ''

    const attendanceNotice = appt.clientConfirmedAttendance
      ? '\n✅ *Asistencia:* Confirmada'
      : ''

    const detailCore = `📋 *Detalle de tu Cita*
───────────────────
💈 *Sede:* ${appt.business.name}${appt.business.address ? ` (${appt.business.address})` : ''}
✂️ *Servicios:* ${fin.serviceNamesJoined || appt.service.name} (${fin.totalDuration} min)
👤 *Barbero:* ${appt.barber.name}
📅 *Fecha:* ${formattedDate}
⏰ *Hora:* ${formattedTime}
💰 *Total:* $${fin.totalPrice.toLocaleString('es-CO')} COP${depositNotice}${attendanceNotice}
🔖 *Código:* ${appt.reservationCode}
───────────────────
🔗 *Gestionar en web:* ${webUrl}`

    const bodyText = prefixNotice ? `${prefixNotice}\n\n${detailCore}` : detailCore

    const convRecord = await prisma.whatsAppConversation.findUnique({
      where: { id: convId },
      select: { metadata: true },
    })
    const existingMeta = ((convRecord?.metadata as Record<string, unknown>) || {}) as ConversationSessionMeta

    await prisma.whatsAppConversation.update({
      where: { id: convId },
      data: {
        state: 'CONFIRMING_CANCEL',
        selectedAppointmentId: appt.id,
        metadata: {
          ...existingMeta,
          pendingCancelConfirmation: false,
        } as Prisma.InputJsonValue,
      },
    })

    const spec: WhatsAppInteractiveMessageSpec = {
      type: 'button',
      headerText: `Cita ${appt.reservationCode}`,
      bodyText,
      buttons: [
        { id: `APPT_RESCHEDULE:${appt.id}`, title: '🔄 Reprogramar' },
        { id: `APPT_CANCEL_REQ:${appt.id}`, title: '❌ Cancelar cita' },
        { id: 'NAV_MAIN_MENU', title: '🏠 Menú principal' },
      ],
    }

    await this.sendInteractive(businessId, customerPhone, spec, 'APPOINTMENT_ACTIONS')
    return { handled: true, replyText: bodyText, interactiveSent: spec }
  }

  /**
   * Transfiere la conversación a un asesor humano con botón nativo para volver al asistente cuando desee
   */
  private static async handleTransferToAdvisor(
    businessId: string,
    customerPhone: string,
    convId: string,
    branchSlug: string,
    customAdvisorMessage?: string | null,
    reason?: 'reprogramar' | 'asesor'
  ) {
    await prisma.whatsAppConversation.update({
      where: { id: convId },
      data: {
        isBotActive: false,
        isHumanAgent: true,
        state: 'HUMAN_AGENT',
        lastActivityAt: new Date(),
      },
    })

    const webUrl = buildBookingWebUrl(branchSlug)
    const bodyText =
      customAdvisorMessage ||
      (reason === 'reprogramar'
        ? `🔄 *Solicitud de atención personalizada*\n\nUn miembro del equipo te escribirá por aquí en breve para ayudarte.\n\n🔗 También puedes gestionar tu reserva en:\n${webUrl}`
        : `👤 *Te hemos comunicado con un asesor de la barbería.*\n\nHemos pausado el asistente automático para que un integrante de nuestro equipo te atienda personalmente.\n\n🔗 Agenda web disponible 24/7:\n${webUrl}`)

    const spec: WhatsAppInteractiveMessageSpec = {
      type: 'button',
      bodyText,
      footerText: 'Toca el botón si deseas volver al asistente automático',
      buttons: [{ id: 'NAV_MAIN_MENU', title: '🤖 Volver al menú' }],
    }

    await this.sendInteractive(businessId, customerPhone, spec, 'HUMAN_ADVISOR_TRANSFER')
    return { handled: true, replyText: bodyText, interactiveSent: spec }
  }

  /**
   * Regresa al menú principal conservando la sede activa
   */
  private static async returnToMainMenu(params: {
    businessId: string
    customerPhone: string
    convId: string
    businessName: string
    branchSlug: string
    bookingEnabled: boolean
    prefixMsg?: string
    branchName?: string
    hasMultipleBranches?: boolean
  }) {
    const {
      businessId,
      customerPhone,
      convId,
      businessName,
      branchSlug,
      bookingEnabled,
      prefixMsg,
      branchName,
      hasMultipleBranches,
    } = params

    const convRecord = await prisma.whatsAppConversation.findUnique({
      where: { id: convId },
      select: { metadata: true },
    })
    const existingMeta = ((convRecord?.metadata as Record<string, unknown>) || {}) as ConversationSessionMeta

    await prisma.whatsAppConversation.update({
      where: { id: convId },
      data: {
        state: 'MAIN_MENU',
        selectedServiceId: null,
        selectedBarberId: null,
        selectedDate: null,
        selectedTime: null,
        selectedAppointmentId: null,
        metadata: existingMeta.selectedBranchId
          ? {
              selectedBranchId: existingMeta.selectedBranchId,
              branchName: existingMeta.branchName,
            }
          : undefined,
      },
    })

    return await this.sendMainMenu({
      businessId,
      customerPhone,
      businessName,
      branchSlug,
      bookingEnabled,
      branchName: branchName || existingMeta.branchName || undefined,
      hasMultipleBranches,
      prefixNotice: prefixMsg,
    })
  }

  /**
   * Envía un mensaje interactivo oficial mediante WhatsAppService
   */
  private static async sendInteractive(
    businessId: string,
    to: string,
    interactive: WhatsAppInteractiveMessageSpec,
    tag?: string
  ) {
    await WhatsAppService.sendInteractiveMessage({
      businessId,
      to,
      interactive,
      tag,
    })
  }
}
