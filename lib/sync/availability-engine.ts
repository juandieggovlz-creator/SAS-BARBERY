/**
 * BarberOS Availability & Readiness Engine
 * ========================================
 * Motor unificado de disponibilidad y diagnóstico operativo — Fuente única de la verdad.
 * Usado por la API web pública, el dashboard del propietario/barbero y el bot de WhatsApp.
 * Opera estrictamente en la zona horaria del negocio (`America/Bogota` · UTC-05:00).
 */

import { prisma } from '../prisma'
import { parseSchedule } from '../schedule'
import {
  parseAppointmentNotesAndMeta,
  serializeAppointmentNotesWithMeta,
} from '../booking/booking-metadata'
import {
  createZonedDate,
  DEFAULT_BUSINESS_TIMEZONE,
  getBusinessDayBounds,
  getZonedDateParts,
  resolveBusinessTimeZone,
} from '../timezone'
import { canUsePublicBooking } from '../commercial-permissions'

export interface AvailableSlot {
  timeStr: string
  displayTime: string
  barberId: string
  barberName: string
  dateObj: Date
}

export interface SlotForWeb {
  time: string
  barberIds: string[]
}

export interface ActiveService {
  id: string
  name: string
  description: string | null
  price: number | string
  duration: number
  category: string | null
}

export interface ActiveBarber {
  id: string
  name: string
  specialty: string | null
  avatar: string | null
}

export interface LiveBusinessData {
  id: string
  name: string
  slug: string
  services: ActiveService[]
  barbers: ActiveBarber[]
  lastFetchedAt: string
}

export type AvailabilityReasonCode =
  | 'AVAILABLE'
  | 'NO_BARBERS_REGISTERED'
  | 'BARBERS_INACTIVE'
  | 'BARBERS_UNASSIGNED_TO_BRANCH'
  | 'BARBERS_WITHOUT_SCHEDULE'
  | 'NO_COMPATIBLE_PROFESSIONALS'
  | 'BUSINESS_CLOSED'
  | 'SLOTS_FULLY_BOOKED'
  | 'INSUFFICIENT_DURATION'
  | 'DATE_OUT_OF_RANGE'
  | 'INTERNAL_ERROR'

export interface NextAvailableDateSuggestion {
  dateStr: string
  displayDate: string
  shortTitle: string
  firstSlotTime: string
  totalSlots: number
}

export interface AvailabilityDiagnosticResult {
  code: AvailabilityReasonCode
  isConfigurationIssue: boolean
  clientMessage: string
  ownerMessage: string
  ownerActionUrl?: string
  ownerActionLabel?: string
  slots: AvailableSlot[]
  webSlots: SlotForWeb[]
  allSlots?: Array<{ time: string; barberIds: string[]; available: boolean }>
}

export interface BusinessReadinessCheckItem {
  key: 'branch' | 'services' | 'barbers' | 'schedules' | 'availability'
  label: string
  ok: boolean
  detail: string
  actionUrl?: string
  actionLabel?: string
}

export interface BusinessReadinessIssue {
  code: string
  severity: 'critical' | 'warning'
  title: string
  description: string
  actionUrl: string
  actionLabel: string
}

export interface BusinessBookingReadiness {
  ready: boolean
  primaryReasonCode: AvailabilityReasonCode | 'NO_SERVICES' | 'SUBSCRIPTION_INACTIVE' | 'READY'
  clientMessage: string
  ownerSummary: string
  checks: BusinessReadinessCheckItem[]
  issues: BusinessReadinessIssue[]
  nextAvailableDate: NextAvailableDateSuggestion | null
}

const MAX_BOOKING_DAYS_AHEAD = 90

function pad(n: number): string {
  return n.toString().padStart(2, '0')
}

export function format12Hour(timeStr: string): string {
  const [h, m] = timeStr.split(':').map(Number)
  const period = h >= 12 ? 'PM' : 'AM'
  const displayH = h % 12 || 12
  return `${displayH}:${pad(m)} ${period}`
}

const WEEKDAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
const SHORT_WEEKDAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
const SHORT_MONTH_NAMES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']

export function formatDisplayDateInSpanish(
  dateStr: string,
  nowRef: Date = new Date(),
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE
): {
  displayDate: string
  shortTitle: string
} {
  const effectiveTz = resolveBusinessTimeZone(timeZone)
  const bounds = getBusinessDayBounds(dateStr, effectiveTz)
  if (!bounds) return { displayDate: dateStr, shortTitle: dateStr }

  const todayParts = getZonedDateParts(nowRef, effectiveTz)
  const tomorrowInstant = createZonedDate(
    todayParts.year,
    todayParts.month,
    todayParts.day + 1,
    12,
    0,
    0,
    0,
    effectiveTz
  )
  const tomorrowParts = getZonedDateParts(tomorrowInstant, effectiveTz)

  let prefix = ''
  if (dateStr === todayParts.dateStr) prefix = 'Hoy - '
  else if (dateStr === tomorrowParts.dateStr) prefix = 'Mañana - '

  const wdFull = WEEKDAY_NAMES[bounds.dayOfWeek]
  const wdShort = SHORT_WEEKDAYS[bounds.dayOfWeek]
  const mShort = SHORT_MONTH_NAMES[bounds.month - 1]

  const displayDate = `${prefix}${wdFull}, ${bounds.day} de ${mShort}`
  const shortTitle =
    dateStr === todayParts.dateStr
      ? `Hoy · ${wdShort} ${bounds.day} ${mShort}`
      : dateStr === tomorrowParts.dateStr
        ? `Mañana · ${wdShort} ${bounds.day} ${mShort}`
        : `${wdShort} ${bounds.day} de ${mShort}`

  return { displayDate, shortTitle }
}

/**
 * Genera los próximos `daysAhead` días en la zona horaria real del negocio.
 */
export function getNextDates(
  daysAhead = 7,
  startOffsetDays = 0,
  nowRef: Date = new Date(),
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE
) {
  const effectiveTz = resolveBusinessTimeZone(timeZone)
  const dates: Array<{ dateStr: string; displayDate: string; shortTitle: string; dayOfWeek: number }> = []
  const todayParts = getZonedDateParts(nowRef, effectiveTz)

  for (let i = startOffsetDays; i < startOffsetDays + daysAhead; i++) {
    const targetNoon = createZonedDate(
      todayParts.year,
      todayParts.month,
      todayParts.day + i,
      12,
      0,
      0,
      0,
      effectiveTz
    )
    const p = getZonedDateParts(targetNoon, effectiveTz)
    const { displayDate, shortTitle } = formatDisplayDateInSpanish(p.dateStr, nowRef, effectiveTz)
    dates.push({
      dateStr: p.dateStr,
      displayDate,
      shortTitle,
      dayOfWeek: p.dayOfWeek,
    })
  }

  return dates
}

/**
 * Libera de forma perezosa las reservas temporales cuyo plazo para adjuntar comprobante (`holdExpiresAt`) ya venció.
 */
export async function expireStaleHoldsForBusiness(businessId: string): Promise<number> {
  try {
    const now = new Date()
    const pendingWithDeposit = await prisma.appointment.findMany({
      where: {
        businessId,
        status: 'PENDING',
        depositPaid: false,
        depositRequired: { gt: 0 },
      },
      select: {
        id: true,
        notes: true,
      },
    })

    if (pendingWithDeposit.length === 0) return 0

    let expiredCount = 0
    for (const appt of pendingWithDeposit) {
      const { cleanNotes, meta } = parseAppointmentNotesAndMeta(appt.notes)
      if (meta.depositStatus === 'TEMP_HOLD' && !meta.proofUrl && meta.holdExpiresAt) {
        const expDate = new Date(meta.holdExpiresAt)
        if (!isNaN(expDate.getTime()) && expDate.getTime() < now.getTime()) {
          const updatedMeta = {
            ...meta,
            depositStatus: 'EXPIRED' as const,
          }
          await prisma.appointment.update({
            where: { id: appt.id },
            data: {
              status: 'CANCELLED',
              notes: serializeAppointmentNotesWithMeta(
                cleanNotes || 'Reserva temporal liberada automáticamente por vencimiento de plazo de anticipo.',
                updatedMeta
              ),
            },
          })
          expiredCount++
        }
      }
    }

    return expiredCount
  } catch (err) {
    console.warn('[AvailabilityEngine] Non-fatal error expiring stale holds:', err)
    return 0
  }
}

export interface GetSlotsParams {
  businessId: string
  serviceId: string
  dateStr: string
  barberId?: string | null
  slotIntervalMinutes?: number
  customDurationMinutes?: number
  excludeAppointmentId?: string | null
}

export function getEffectiveAppointmentDuration(appt: {
  notes?: string | null
  service?: { duration?: number | null } | null
}): number {
  const { meta } = parseAppointmentNotesAndMeta(appt.notes)
  if (typeof meta.totalDuration === 'number' && meta.totalDuration > 0) {
    return meta.totalDuration
  }
  return Number(appt.service?.duration || 30)
}

export function resolveEffectiveShiftForBarber(
  barberSchedules: { dayOfWeek: number; startTime: string; endTime: string; isWorking: boolean }[],
  dayOfWeek: number,
  businessDaySchedule?: { isOpen: boolean; openTime: string; closeTime: string } | null
): { isWorking: boolean; startTime: string; endTime: string } {
  if (businessDaySchedule && !businessDaySchedule.isOpen) {
    return { isWorking: false, startTime: '08:00', endTime: '20:00' }
  }

  const barberSched = barberSchedules.find((s) => s.dayOfWeek === dayOfWeek)
  if (barberSched) {
    if (!barberSched.isWorking) {
      return { isWorking: false, startTime: barberSched.startTime, endTime: barberSched.endTime }
    }
    let startTime = barberSched.startTime
    let endTime = barberSched.endTime
    if (businessDaySchedule && businessDaySchedule.isOpen) {
      if (businessDaySchedule.openTime > startTime) startTime = businessDaySchedule.openTime
      if (businessDaySchedule.closeTime < endTime) endTime = businessDaySchedule.closeTime
    }
    return { isWorking: startTime < endTime, startTime, endTime }
  }

  if (businessDaySchedule) {
    return {
      isWorking: businessDaySchedule.isOpen,
      startTime: businessDaySchedule.openTime || '08:00',
      endTime: businessDaySchedule.closeTime || '20:00',
    }
  }

  return { isWorking: true, startTime: '08:00', endTime: '20:00' }
}

/**
 * Motor unificado con diagnóstico exacto de disponibilidad.
 * Diferencia configuración incompleta, día cerrado, duración insuficiente, fecha fuera de rango y cupos llenos.
 */
export async function diagnoseSlotAvailability(
  params: GetSlotsParams
): Promise<AvailabilityDiagnosticResult> {
  const {
    businessId,
    serviceId,
    dateStr,
    barberId,
    slotIntervalMinutes = 30,
    customDurationMinutes,
    excludeAppointmentId,
  } = params

  try {
    await expireStaleHoldsForBusiness(businessId)

    const [business, service] = await Promise.all([
      prisma.business.findUnique({
        where: { id: businessId },
        include: {
          page: { select: { businessHours: true } },
        },
      }),
      prisma.service.findUnique({ where: { id: serviceId } }),
    ])

    if (!business || ['SUSPENDED', 'CANCELLED'].includes(business.status)) {
      return {
        code: 'BUSINESS_CLOSED',
        isConfigurationIssue: true,
        clientMessage: 'En este momento la agenda en línea no se encuentra disponible. Comunícate directamente con nosotros.',
        ownerMessage: 'El negocio o sede se encuentra suspendido o inactivo.',
        ownerActionUrl: '/subscription',
        ownerActionLabel: 'Revisar estado de cuenta',
        slots: [],
        webSlots: [],
      }
    }

    const businessTz = resolveBusinessTimeZone(business.timezone)
    const bounds = getBusinessDayBounds(dateStr, businessTz)
    if (!bounds) {
      return {
        code: 'DATE_OUT_OF_RANGE',
        isConfigurationIssue: false,
        clientMessage: 'La fecha seleccionada no es válida. Por favor elige una fecha del calendario.',
        ownerMessage: `Formato de fecha inválido recibido: "${dateStr}".`,
        slots: [],
        webSlots: [],
      }
    }

    const now = new Date()
    const todayParts = getZonedDateParts(now, businessTz)
    const todayStart = createZonedDate(todayParts.year, todayParts.month, todayParts.day, 0, 0, 0, 0, businessTz)
    const maxAllowedDate = createZonedDate(
      todayParts.year,
      todayParts.month,
      todayParts.day + MAX_BOOKING_DAYS_AHEAD,
      23,
      59,
      59,
      999,
      businessTz
    )

    if (bounds.endOfDay.getTime() < todayStart.getTime()) {
      return {
        code: 'DATE_OUT_OF_RANGE',
        isConfigurationIssue: false,
        clientMessage: 'No es posible agendar en una fecha pasada. Por favor elige una fecha a partir de hoy.',
        ownerMessage: 'Consulta de disponibilidad sobre una fecha pasada.',
        slots: [],
        webSlots: [],
      }
    }

    if (bounds.startOfDay.getTime() > maxAllowedDate.getTime()) {
      return {
        code: 'DATE_OUT_OF_RANGE',
        isConfigurationIssue: false,
        clientMessage: `Por el momento solo habilitamos reservas con hasta ${MAX_BOOKING_DAYS_AHEAD} días de anticipación.`,
        ownerMessage: `La fecha ${dateStr} supera la ventana máxima permitida de ${MAX_BOOKING_DAYS_AHEAD} días.`,
        slots: [],
        webSlots: [],
      }
    }

    if (!service || service.businessId !== businessId || !service.isActive) {
      return {
        code: 'NO_COMPATIBLE_PROFESSIONALS',
        isConfigurationIssue: true,
        clientMessage: 'El servicio seleccionado ya no se encuentra disponible. Por favor elige otro servicio.',
        ownerMessage: 'El servicio consultado está inactivo o no pertenece a esta sede.',
        ownerActionUrl: '/services',
        ownerActionLabel: 'Revisar catálogo de servicios',
        slots: [],
        webSlots: [],
      }
    }

    // Inspeccionar barberos de la sede (todos los estados) para diferenciar falta de registro vs pendientes/inactivos
    const allBranchBarbers = await prisma.barber.findMany({
      where: { businessId },
      include: {
        schedules: true,
        blocks: { where: { date: { gte: bounds.startOfDay, lte: bounds.endOfDay } } },
        appointments: {
          where: {
            status: { in: ['PENDING', 'CONFIRMED', 'IN_PROGRESS'] },
            date: { gte: bounds.startOfDay, lte: bounds.endOfDay },
            ...(excludeAppointmentId ? { id: { not: excludeAppointmentId } } : {}),
          },
          include: { service: true },
        },
      },
    })

    if (allBranchBarbers.length === 0) {
      // Comprobar si la empresa tiene barberos en otras sedes (no asignados a esta sede)
      const otherBranchBarbersCount = business.companyId
        ? await prisma.barber.count({
          where: {
            business: { companyId: business.companyId, id: { not: businessId } },
            status: 'ACTIVE',
          },
        })
        : 0

      if (otherBranchBarbersCount > 0) {
        return {
          code: 'BARBERS_UNASSIGNED_TO_BRANCH',
          isConfigurationIssue: true,
          clientMessage:
            'Por el momento esta sede está actualizando su equipo de profesionales. Nuestro equipo puede atenderte directamente si nos escribes.',
          ownerMessage: `Esta sede (${business.name}) no tiene barberos asignados, aunque existen ${otherBranchBarbersCount} profesional(es) en otras sedes.`,
          ownerActionUrl: '/barbers',
          ownerActionLabel: 'Asignar barberos a la sede',
          slots: [],
          webSlots: [],
        }
      }

      return {
        code: 'NO_BARBERS_REGISTERED',
        isConfigurationIssue: true,
        clientMessage:
          'Nuestra agenda en línea está terminando de configurarse en este momento. Si deseas atención inmediata, un asesor puede ayudarte.',
        ownerMessage:
          'No hay ningún barbero registrado en tu negocio. Registra y activa al menos un profesional para recibir reservas.',
        ownerActionUrl: '/barbers',
        ownerActionLabel: 'Registrar barbero',
        slots: [],
        webSlots: [],
      }
    }

    const activeBranchBarbers = allBranchBarbers.filter((b) => b.status === 'ACTIVE')

    if (activeBranchBarbers.length === 0) {
      const pendingNames = allBranchBarbers
        .filter((b) => b.status === 'PENDING')
        .map((b) => b.name.trim())
      const inactiveNames = allBranchBarbers
        .filter((b) => b.status === 'INACTIVE')
        .map((b) => b.name.trim())

      const detailNames =
        pendingNames.length > 0
          ? `Barbero(s) en estado Pendiente de activación: ${pendingNames.join(', ')}.`
          : `Barbero(s) desactivados: ${inactiveNames.join(', ')}.`

      return {
        code: 'BARBERS_INACTIVE',
        isConfigurationIssue: true,
        clientMessage:
          'En este momento nuestros profesionales aún no tienen agenda habilitada en línea. Si deseas, un asesor de la barbería puede ayudarte directamente.',
        ownerMessage: `No hay barberos activos en ${business.name}. ${detailNames} Actívalos en Equipo de Barberos para habilitar horarios.`,
        ownerActionUrl: '/barbers',
        ownerActionLabel: 'Activar barbero',
        slots: [],
        webSlots: [],
      }
    }

    // Si se solicitó un barbero específico, validar que pertenezca a esta sede y esté activo
    const normalizedBarberId =
      barberId && barberId !== 'ANY' && barberId.trim() !== '' ? barberId.trim() : null

    let candidateBarbers = activeBranchBarbers
    if (normalizedBarberId) {
      const targetBarber = allBranchBarbers.find((b) => b.id === normalizedBarberId)
      if (!targetBarber) {
        return {
          code: 'BARBERS_UNASSIGNED_TO_BRANCH',
          isConfigurationIssue: false,
          clientMessage:
            'El profesional seleccionado no atiende en esta sede. Puedes elegir otro profesional disponible.',
          ownerMessage: 'El barbero consultado no está asignado a esta sede.',
          ownerActionUrl: '/barbers',
          ownerActionLabel: 'Revisar equipo',
          slots: [],
          webSlots: [],
        }
      }
      if (targetBarber.status !== 'ACTIVE') {
        return {
          code: 'BARBERS_INACTIVE',
          isConfigurationIssue: false,
          clientMessage: `${targetBarber.name.trim()} no tiene agenda habilitada en este momento. Puedes seleccionar otro profesional disponible.`,
          ownerMessage: `El barbero ${targetBarber.name.trim()} se encuentra en estado ${targetBarber.status}.`,
          ownerActionUrl: '/barbers',
          ownerActionLabel: 'Activar barbero',
          slots: [],
          webSlots: [],
        }
      }
      candidateBarbers = [targetBarber]
    }

    // Verificar si ningún barbero candidato trabaja ningún día de la semana (sin horarios laborales activos)
    const barbersWithAnyWorkingDay = candidateBarbers.filter((b) => {
      if (b.schedules.length === 0) return true // hereda horario del local
      return b.schedules.some((s) => s.isWorking && s.startTime < s.endTime)
    })

    if (barbersWithAnyWorkingDay.length === 0) {
      return {
        code: 'BARBERS_WITHOUT_SCHEDULE',
        isConfigurationIssue: !normalizedBarberId,
        clientMessage: normalizedBarberId
          ? 'Este profesional no tiene turnos habilitados actualmente. Prueba seleccionando otro barbero.'
          : 'Nuestros profesionales están actualizando sus horarios de atención. Comunícate con un asesor para ayudarte.',
        ownerMessage:
          'Los barberos activos tienen todos los días marcados como descanso o sin rango horario válido.',
        ownerActionUrl: '/barbers',
        ownerActionLabel: 'Configurar horarios de barberos',
        slots: [],
        webSlots: [],
      }
    }

    // Verificar horario de apertura de la barbería ese día de la semana
    const parsedBusinessSchedule = business.page?.businessHours
      ? parseSchedule(business.page.businessHours)
      : null
    const businessDaySchedule = parsedBusinessSchedule
      ? parsedBusinessSchedule.find((d) => d.dayIndex === bounds.dayOfWeek) || null
      : null

    if (businessDaySchedule && !businessDaySchedule.isOpen) {
      return {
        code: 'BUSINESS_CLOSED',
        isConfigurationIssue: false,
        clientMessage: `La barbería permanece cerrada los días ${businessDaySchedule.day}. Elige otro día de la semana.`,
        ownerMessage: `El local está configurado como cerrado los ${businessDaySchedule.day}.`,
        ownerActionUrl: '/webpage',
        ownerActionLabel: 'Editar horarios del local',
        slots: [],
        webSlots: [],
      }
    }

    // Verificar cierre programado / festivo en la sede
    const branchClosure = await prisma.branchClosure.findFirst({
      where: {
        businessId,
        startDate: { lte: bounds.endOfDay },
        endDate: { gte: bounds.startOfDay },
      },
    })

    if (branchClosure) {
      const reasonSuffix = branchClosure.reason?.trim() ? ` (${branchClosure.reason.trim()})` : ''
      return {
        code: 'BUSINESS_CLOSED',
        isConfigurationIssue: false,
        clientMessage: `Nuestra sede permanecerá cerrada en esa fecha${reasonSuffix}. Por favor selecciona otro día.`,
        ownerMessage: `Fecha cubierta por cierre programado de sede${reasonSuffix}.`,
        ownerActionUrl: '/branches',
        ownerActionLabel: 'Ver cierres programados',
        slots: [],
        webSlots: [],
      }
    }

    const durationToUse =
      customDurationMinutes && customDurationMinutes > 0 ? customDurationMinutes : service.duration
    const serviceDurationMs = durationToUse * 60 * 1000
    const minUnitMs = Math.min(slotIntervalMinutes, service.duration || 30) * 60 * 1000
    const slotIntervalMs = slotIntervalMinutes * 60 * 1000

    const availableMap = new Map<string, AvailableSlot>()
    const webSlotMap = new Map<string, string[]>()
    const allShiftTimes = new Set<string>()

    let anyBarberWorksToday = false
    let anyShortGapFound = false

    for (const barber of candidateBarbers) {
      const daySchedules = barber.schedules.filter((s) => s.dayOfWeek === bounds.dayOfWeek)
      const effectiveShift = resolveEffectiveShiftForBarber(
        daySchedules,
        bounds.dayOfWeek,
        businessDaySchedule
      )
      if (!effectiveShift.isWorking) continue
      anyBarberWorksToday = true

      const [startH, startM] = effectiveShift.startTime.split(':').map(Number)
      const [endH, endM] = effectiveShift.endTime.split(':').map(Number)
      const shiftStart = createZonedDate(bounds.year, bounds.month, bounds.day, startH, startM, 0, 0, businessTz)
      const shiftEnd = createZonedDate(bounds.year, bounds.month, bounds.day, endH, endM, 0, 0, businessTz)

      // Si la jornada completa es más corta que la duración acumulada de los servicios
      if (shiftEnd.getTime() - shiftStart.getTime() < serviceDurationMs) {
        anyShortGapFound = true
        continue
      }

      let cursor = new Date(shiftStart)

      // Comprobar también si habría un hueco corto (p. ej. 30 min libres cuando pidió 55 min)
      while (cursor.getTime() + minUnitMs <= shiftEnd.getTime()) {
        const fitsRequestedDuration = cursor.getTime() + serviceDurationMs <= shiftEnd.getTime()
        const checkEnd = fitsRequestedDuration
          ? new Date(cursor.getTime() + serviceDurationMs)
          : new Date(cursor.getTime() + minUnitMs)
        const cursorParts = getZonedDateParts(cursor, businessTz)
        const timeStr = `${pad(cursorParts.hour)}:${pad(cursorParts.minute)}`

        let freeForWindow = cursor.getTime() >= now.getTime()

        if (cursor.getTime() >= now.getTime() && fitsRequestedDuration) {
          allShiftTimes.add(timeStr)
        }

        if (freeForWindow) {
          for (const block of barber.blocks) {
            const [bH, bM] = block.startTime.split(':').map(Number)
            const [eH, eM] = block.endTime.split(':').map(Number)
            const blockStart = createZonedDate(bounds.year, bounds.month, bounds.day, bH, bM, 0, 0, businessTz)
            const blockEnd = createZonedDate(bounds.year, bounds.month, bounds.day, eH, eM, 0, 0, businessTz)
            if (cursor < blockEnd && checkEnd > blockStart) {
              freeForWindow = false
              break
            }
          }
        }

        if (freeForWindow) {
          for (const appt of barber.appointments) {
            const apptStart = new Date(appt.date)
            const apptDuration = getEffectiveAppointmentDuration(appt)
            const apptEnd = new Date(apptStart.getTime() + apptDuration * 60 * 1000)
            if (cursor < apptEnd && checkEnd > apptStart) {
              freeForWindow = false
              break
            }
          }
        }

        if (freeForWindow && fitsRequestedDuration) {
          if (!availableMap.has(timeStr)) {
            availableMap.set(timeStr, {
              timeStr,
              displayTime: format12Hour(timeStr),
              barberId: barber.id,
              barberName: barber.name.trim(),
              dateObj: new Date(cursor),
            })
          }
          const existingBarbers = webSlotMap.get(timeStr) || []
          webSlotMap.set(timeStr, [...existingBarbers, barber.id])
        } else if (!freeForWindow || !fitsRequestedDuration) {
          // Verificar si una cita corta (minUnitMs) SÍ cabría en este instante para diagnosticar INSUFFICIENT_DURATION
          if (cursor.getTime() >= now.getTime() && cursor.getTime() + minUnitMs <= shiftEnd.getTime()) {
            const shortEnd = new Date(cursor.getTime() + minUnitMs)
            const blockedByPause = barber.blocks.some((block) => {
              const [bH, bM] = block.startTime.split(':').map(Number)
              const [eH, eM] = block.endTime.split(':').map(Number)
              const blockStart = createZonedDate(bounds.year, bounds.month, bounds.day, bH, bM, 0, 0, businessTz)
              const blockEnd = createZonedDate(bounds.year, bounds.month, bounds.day, eH, eM, 0, 0, businessTz)
              return cursor < blockEnd && shortEnd > blockStart
            })
            const blockedByAppt = barber.appointments.some((appt) => {
              const apptStart = new Date(appt.date)
              const apptDuration = getEffectiveAppointmentDuration(appt)
              const apptEnd = new Date(apptStart.getTime() + apptDuration * 60 * 1000)
              return cursor < apptEnd && shortEnd > apptStart
            })
            if (!blockedByPause && !blockedByAppt) {
              anyShortGapFound = true
            }
          }
        }

        cursor = new Date(cursor.getTime() + slotIntervalMs)
      }
    }

    const slots = Array.from(availableMap.values()).sort((a, b) => a.timeStr.localeCompare(b.timeStr))
    const webSlots = Array.from(webSlotMap.entries())
      .map(([time, barberIds]) => ({ time, barberIds }))
      .sort((a, b) => a.time.localeCompare(b.time))
    const allSlots = Array.from(allShiftTimes)
      .sort((a, b) => a.localeCompare(b))
      .map((time) => {
        const barberIds = webSlotMap.get(time) || []
        return {
          time,
          barberIds,
          available: barberIds.length > 0,
        }
      })

    if (slots.length > 0) {
      return {
        code: 'AVAILABLE',
        isConfigurationIssue: false,
        clientMessage: `${slots.length} horarios disponibles.`,
        ownerMessage: `${slots.length} turnos disponibles para ${dateStr}.`,
        slots,
        webSlots,
        allSlots,
      }
    }

    if (!anyBarberWorksToday) {
      return {
        code: 'BARBERS_WITHOUT_SCHEDULE',
        isConfigurationIssue: false,
        clientMessage: normalizedBarberId
          ? 'El profesional seleccionado descansa en esta fecha. Prueba eligiendo otro día u otro barbero.'
          : 'Nuestro equipo no tiene turnos programados para ese día. Por favor selecciona otra fecha.',
        ownerMessage: `Ningún barbero activo labora el día seleccionado (${WEEKDAY_NAMES[bounds.dayOfWeek]}).`,
        ownerActionUrl: '/barbers',
        ownerActionLabel: 'Revisar turnos del equipo',
        slots: [],
        webSlots: [],
      }
    }

    if (anyShortGapFound && durationToUse > 30) {
      return {
        code: 'INSUFFICIENT_DURATION',
        isConfigurationIssue: false,
        clientMessage: `Quedan espacios cortos ese día, pero no alcanzan los ${durationToUse} minutos continuos que requieren tus servicios seleccionados. Puedes elegir otra fecha, cambiar de barbero o ajustar los servicios.`,
        ownerMessage: `Existen huecos parciales el ${dateStr}, pero ninguno cubre los ${durationToUse} min continuos requeridos.`,
        slots: [],
        webSlots: [],
      }
    }

    const isToday = dateStr === todayParts.dateStr
    return {
      code: 'SLOTS_FULLY_BOOKED',
      isConfigurationIssue: false,
      clientMessage: isToday
        ? 'Por hoy ya no quedan horarios disponibles o la jornada está por finalizar. Te sugerimos agendar para el próximo día disponible.'
        : 'Todos los horarios para esa fecha ya se encuentran reservados. Elige otra fecha o prueba con otro profesional.',
      ownerMessage: `Agenda completa o jornada finalizada para el ${dateStr}.`,
      slots: [],
      webSlots: [],
      allSlots,
    }
  } catch (err) {
    console.error('[AvailabilityEngine] Error interno diagnosticando disponibilidad:', err)
    return {
      code: 'INTERNAL_ERROR',
      isConfigurationIssue: false,
      clientMessage:
        'Tuvimos un inconveniente temporal consultando los horarios. Por favor intenta de nuevo en unos segundos o habla con un asesor.',
      ownerMessage:
        err instanceof Error
          ? `Error interno en motor de disponibilidad: ${err.message}`
          : 'Error interno inesperado en motor de disponibilidad.',
      slots: [],
      webSlots: [],
    }
  }
}

/**
 * Busca las próximas fechas con disponibilidad real verificada (>= 1 turno libre)
 * evitando que el usuario entre en bucles de fechas vacías.
 */
export async function findNextAvailableDates(params: {
  businessId: string
  serviceId: string
  barberId?: string | null
  customDurationMinutes?: number
  excludeAppointmentId?: string | null
  startOffsetDays?: number
  maxResults?: number
  maxLookaheadDays?: number
  excludeDateStr?: string | null
}): Promise<{
  dates: NextAvailableDateSuggestion[]
  lastDiagnostic: AvailabilityDiagnosticResult | null
}> {
  const {
    businessId,
    serviceId,
    barberId,
    customDurationMinutes,
    excludeAppointmentId,
    startOffsetDays = 0,
    maxResults = 6,
    maxLookaheadDays = 21,
    excludeDateStr,
  } = params

  const biz = await prisma.business.findUnique({
    where: { id: businessId },
    select: { timezone: true },
  })
  const businessTz = resolveBusinessTimeZone(biz?.timezone)

  const candidateDays = getNextDates(maxLookaheadDays, startOffsetDays, new Date(), businessTz)
  const found: NextAvailableDateSuggestion[] = []
  let lastDiagnostic: AvailabilityDiagnosticResult | null = null

  for (const day of candidateDays) {
    if (excludeDateStr && day.dateStr === excludeDateStr) continue

    const diag = await diagnoseSlotAvailability({
      businessId,
      serviceId,
      dateStr: day.dateStr,
      barberId,
      customDurationMinutes,
      excludeAppointmentId,
    })
    lastDiagnostic = diag

    // Si es un problema estructural de configuración, ningún día futuro tendrá turnos: cortar inmediatamente
    if (diag.isConfigurationIssue) {
      break
    }

    if (diag.slots.length > 0) {
      found.push({
        dateStr: day.dateStr,
        displayDate: day.displayDate,
        shortTitle: day.shortTitle,
        firstSlotTime: diag.slots[0].displayTime,
        totalSlots: diag.slots.length,
      })
      if (found.length >= maxResults) break
    }
  }

  return { dates: found, lastDiagnostic }
}

/**
 * Evalúa de forma integral si una barbería/sede está lista operativamente para recibir reservas
 * tanto en la Página Web Pública como en WhatsApp, generando diagnósticos accionables para el propietario.
 */
export async function evaluateBusinessBookingReadiness(
  businessId: string,
  options?: { maxLookaheadDays?: number }
): Promise<BusinessBookingReadiness> {
  const checks: BusinessReadinessCheckItem[] = []
  const issues: BusinessReadinessIssue[] = []

  const [business, commercialCheck] = await Promise.all([
    prisma.business.findUnique({
      where: { id: businessId },
      include: {
        page: { select: { businessHours: true } },
        services: true,
        barbers: { include: { schedules: true } },
      },
    }),
    canUsePublicBooking(businessId),
  ])

  if (!business) {
    return {
      ready: false,
      primaryReasonCode: 'INTERNAL_ERROR',
      clientMessage: 'Establecimiento no disponible en este momento.',
      ownerSummary: 'No se encontró el registro del negocio.',
      checks: [],
      issues: [],
      nextAvailableDate: null,
    }
  }

  // 1. Estado de Sede y Suscripción
  const isBranchActive =
    ['ACTIVE', 'TRIAL'].includes(business.status) && commercialCheck.allowed
  checks.push({
    key: 'branch',
    label: 'Sede y plan activos',
    ok: isBranchActive,
    detail: isBranchActive
      ? `${business.name} habilitada para recibir reservas`
      : commercialCheck.reason || `Estado actual: ${business.status}`,
    actionUrl: '/subscription',
    actionLabel: 'Revisar membresía',
  })

  if (!isBranchActive) {
    issues.push({
      code: 'SUBSCRIPTION_INACTIVE',
      severity: 'critical',
      title: 'Reservas públicas deshabilitadas por estado de cuenta',
      description:
        commercialCheck.reason ||
        'Activa o renueva tu suscripción para habilitar reservas en línea.',
      actionUrl: '/subscription',
      actionLabel: 'Ir a Membresía',
    })
  }

  // 2. Servicios activos
  const activeServices = business.services.filter((s) => s.isActive)
  const hasActiveServices = activeServices.length > 0
  checks.push({
    key: 'services',
    label: 'Catálogo de servicios',
    ok: hasActiveServices,
    detail: hasActiveServices
      ? `${activeServices.length} servicio${activeServices.length > 1 ? 's' : ''} activo${activeServices.length > 1 ? 's' : ''}`
      : 'No tienes servicios activos creados',
    actionUrl: '/services',
    actionLabel: 'Configurar servicios',
  })

  if (!hasActiveServices) {
    issues.push({
      code: 'NO_SERVICES',
      severity: 'critical',
      title: 'Falta registrar o activar al menos un servicio',
      description:
        'Tus clientes necesitan elegir al menos un servicio con precio y duración para poder agendar.',
      actionUrl: '/services',
      actionLabel: 'Crear servicio',
    })
  }

  // 3. Profesionales registrados y activos en la sede
  const allBarbers = business.barbers
  const activeBarbers = allBarbers.filter((b) => b.status === 'ACTIVE')
  const pendingBarbers = allBarbers.filter((b) => b.status === 'PENDING')
  const inactiveBarbers = allBarbers.filter((b) => b.status === 'INACTIVE')

  let barberCheckDetail = `${activeBarbers.length} profesional${activeBarbers.length > 1 ? 'es' : ''} activo${activeBarbers.length > 1 ? 's' : ''}`
  let barberReasonCode: AvailabilityReasonCode | null = null

  if (allBarbers.length === 0) {
    const otherBranchActive = business.companyId
      ? await prisma.barber.count({
        where: {
          business: { companyId: business.companyId, id: { not: businessId } },
          status: 'ACTIVE',
        },
      })
      : 0

    if (otherBranchActive > 0) {
      barberReasonCode = 'BARBERS_UNASSIGNED_TO_BRANCH'
      barberCheckDetail = `Sin profesionales asignados a esta sede (${otherBranchActive} en otras sedes)`
      issues.push({
        code: 'BARBERS_UNASSIGNED_TO_BRANCH',
        severity: 'critical',
        title: 'No hay barberos asignados a esta sede',
        description: `Tienes profesionales en otras sucursales, pero ninguno asignado a ${business.name}.`,
        actionUrl: '/barbers',
        actionLabel: 'Gestionar barberos',
      })
    } else {
      barberReasonCode = 'NO_BARBERS_REGISTERED'
      barberCheckDetail = '0 profesionales registrados'
      issues.push({
        code: 'NO_BARBERS_REGISTERED',
        severity: 'critical',
        title: 'No has registrado ningún barbero',
        description:
          'Registra y activa al menos un profesional en tu equipo para habilitar turnos en la web.',
        actionUrl: '/barbers',
        actionLabel: 'Agregar barbero',
      })
    }
  } else if (activeBarbers.length === 0) {
    barberReasonCode = 'BARBERS_INACTIVE'
    if (pendingBarbers.length > 0) {
      const names = pendingBarbers.map((b) => b.name.trim()).join(', ')
      barberCheckDetail = `${pendingBarbers.length} pendiente(s) de activación (${names})`
      issues.push({
        code: 'BARBERS_INACTIVE',
        severity: 'critical',
        title: `Barbero pendiente de activación: ${names}`,
        description: `Registraste a ${names}, pero aún figura en estado PENDIENTE. Pulsa "Activar" en Equipo de Barberos (o completa su enlace de invitación) para que el sistema habilite sus horarios.`,
        actionUrl: '/barbers',
        actionLabel: 'Activar barbero ahora',
      })
    } else {
      const names = inactiveBarbers.map((b) => b.name.trim()).join(', ')
      barberCheckDetail = `Todos los barberos están inactivos (${names})`
      issues.push({
        code: 'BARBERS_INACTIVE',
        severity: 'critical',
        title: 'Todos tus barberos están desactivados',
        description: `Reactiva al menos un profesional en Equipo de Barberos para permitir nuevas citas.`,
        actionUrl: '/barbers',
        actionLabel: 'Reactivar barbero',
      })
    }
  }

  checks.push({
    key: 'barbers',
    label: 'Profesionales activos',
    ok: activeBarbers.length > 0,
    detail: barberCheckDetail,
    actionUrl: '/barbers',
    actionLabel: 'Equipo de barberos',
  })

  // 4. Horarios de apertura del local y turnos de los barberos
  const parsedBusinessHours = business.page?.businessHours
    ? parseSchedule(business.page.businessHours)
    : null
  const openBusinessDays = parsedBusinessHours
    ? parsedBusinessHours.filter((d) => d.isOpen && d.openTime < d.closeTime)
    : null
  const hasOpenBusinessDays = !openBusinessDays || openBusinessDays.length > 0

  const activeBarbersWithWorkingDays = activeBarbers.filter((b) => {
    if (b.schedules.length === 0) return true
    return b.schedules.some((s) => s.isWorking && s.startTime < s.endTime)
  })

  const schedulesOk =
    hasOpenBusinessDays && (activeBarbers.length === 0 || activeBarbersWithWorkingDays.length > 0)

  let scheduleDetail = 'Horarios de sede y profesionales configurados'
  if (!hasOpenBusinessDays) {
    scheduleDetail = 'Todos los días de la barbería están marcados como Cerrado'
    issues.push({
      code: 'BUSINESS_CLOSED',
      severity: 'critical',
      title: 'La barbería tiene todos los días configurados como cerrados',
      description: 'Habilita al menos un día de apertura en la configuración de tu página.',
      actionUrl: '/webpage',
      actionLabel: 'Configurar horario del local',
    })
  } else if (activeBarbers.length > 0 && activeBarbersWithWorkingDays.length === 0) {
    scheduleDetail = 'Los barberos activos no tienen días laborales habilitados'
    issues.push({
      code: 'BARBERS_WITHOUT_SCHEDULE',
      severity: 'critical',
      title: 'Tus barberos activos no tienen horarios laborales asignados',
      description: 'Activa al menos un día de trabajo con hora de inicio y salida para tu equipo.',
      actionUrl: '/barbers',
      actionLabel: 'Configurar turnos',
    })
  }

  checks.push({
    key: 'schedules',
    label: 'Horarios de atención',
    ok: schedulesOk,
    detail: scheduleDetail,
    actionUrl: !hasOpenBusinessDays ? '/webpage' : '/barbers',
    actionLabel: 'Revisar horarios',
  })

  // 5. Verificación real de disponibilidad en próximos 14 días (solo si los 4 pilares previos están listos)
  let nextAvailableDate: NextAvailableDateSuggestion | null = null
  const coreReady =
    isBranchActive &&
    hasActiveServices &&
    activeBarbers.length > 0 &&
    schedulesOk

  const readinessLookaheadDays = Math.min(Math.max(options?.maxLookaheadDays ?? 14, 1), 21)

  if (coreReady) {
    const shortestService = [...activeServices].sort((a, b) => a.duration - b.duration)[0]
    const search = await findNextAvailableDates({
      businessId,
      serviceId: shortestService.id,
      maxResults: 1,
      maxLookaheadDays: readinessLookaheadDays,
    })
    nextAvailableDate = search.dates[0] || null

    checks.push({
      key: 'availability',
      label: 'Disponibilidad próxima',
      ok: Boolean(nextAvailableDate),
      detail: nextAvailableDate
        ? `Próximo turno libre: ${nextAvailableDate.shortTitle} (${nextAvailableDate.firstSlotTime})`
        : `Sin turnos libres en los próximos ${readinessLookaheadDays} días (agenda llena o bloqueada)`,
      actionUrl: '/calendar',
      actionLabel: 'Ver agenda',
    })

    if (!nextAvailableDate) {
      issues.push({
        code: 'SLOTS_FULLY_BOOKED',
        severity: 'warning',
        title: `No se detectan turnos libres en los próximos ${readinessLookaheadDays} días`,
        description:
          'Revisa si existen bloqueos extensos, cierres de sede o si los horarios de tus barberos no coinciden con el horario de apertura del local.',
        actionUrl: '/calendar',
        actionLabel: 'Revisar calendario',
      })
    }
  } else {
    checks.push({
      key: 'availability',
      label: 'Disponibilidad próxima',
      ok: false,
      detail: 'Pendiente de completar la configuración previa',
      actionUrl: issues[0]?.actionUrl || '/barbers',
      actionLabel: issues[0]?.actionLabel || 'Completar configuración',
    })
  }

  if (!isBranchActive) {
    return {
      ready: false,
      primaryReasonCode: 'SUBSCRIPTION_INACTIVE',
      clientMessage:
        'En este momento las reservas en línea no se encuentran habilitadas para este establecimiento.',
      ownerSummary: issues[0]?.title || 'Cuenta no habilitada para reservas públicas.',
      checks,
      issues,
      nextAvailableDate: null,
    }
  }

  if (!hasActiveServices) {
    return {
      ready: false,
      primaryReasonCode: 'NO_SERVICES',
      clientMessage:
        'Estamos actualizando nuestro catálogo de servicios. Si deseas atención directa, comunícate con nosotros.',
      ownerSummary: 'Debes activar al menos un servicio para recibir reservas.',
      checks,
      issues,
      nextAvailableDate: null,
    }
  }

  if (barberReasonCode) {
    return {
      ready: false,
      primaryReasonCode: barberReasonCode,
      clientMessage:
        'En este momento nuestra agenda en línea está terminando de habilitarse. Si deseas agendar o consultar atención, un asesor de la barbería puede ayudarte.',
      ownerSummary: issues[0]?.title || 'No hay barberos activos en la sede.',
      checks,
      issues,
      nextAvailableDate: null,
    }
  }

  if (!schedulesOk) {
    return {
      ready: false,
      primaryReasonCode: !hasOpenBusinessDays ? 'BUSINESS_CLOSED' : 'BARBERS_WITHOUT_SCHEDULE',
      clientMessage:
        'Estamos actualizando nuestros horarios de atención en línea. Un asesor puede ayudarte directamente.',
      ownerSummary: issues[0]?.title || 'Falta configurar horarios laborales.',
      checks,
      issues,
      nextAvailableDate: null,
    }
  }

  return {
    ready: true,
    primaryReasonCode: 'READY',
    clientMessage: 'Negocio operativo y listo para recibir reservas.',
    ownerSummary: nextAvailableDate
      ? `Operativo · Próximo turno: ${nextAvailableDate.shortTitle} (${nextAvailableDate.firstSlotTime})`
      : 'Configuración completa · Agenda próxima ocupada',
    checks,
    issues,
    nextAvailableDate,
  }
}

// Wrappers compatibles con firmas existentes
export async function getAvailableSlots(params: GetSlotsParams): Promise<AvailableSlot[]> {
  const result = await diagnoseSlotAvailability(params)
  return result.slots
}

export async function getAvailableSlotsForWeb(params: GetSlotsParams): Promise<SlotForWeb[]> {
  const result = await diagnoseSlotAvailability(params)
  return result.webSlots
}

export async function getLiveBusinessData(businessId: string): Promise<LiveBusinessData | null> {
  const business = await prisma.business.findUnique({
    where: { id: businessId },
    select: {
      id: true,
      name: true,
      slug: true,
      services: {
        where: { isActive: true },
        select: { id: true, name: true, description: true, price: true, duration: true, category: true },
        orderBy: { category: 'asc' },
      },
      barbers: {
        where: { status: 'ACTIVE' },
        select: { id: true, name: true, specialty: true, avatar: true },
        orderBy: { name: 'asc' },
      },
    },
  })

  if (!business) return null

  return {
    id: business.id,
    name: business.name,
    slug: business.slug,
    services: business.services.map((s) => ({
      ...s,
      price: Number(s.price),
    })),
    barbers: business.barbers,
    lastFetchedAt: new Date().toISOString(),
  }
}

export async function getLiveBusinessBySlug(slug: string): Promise<LiveBusinessData | null> {
  const business = await prisma.business.findUnique({
    where: { slug },
    select: {
      id: true,
      name: true,
      slug: true,
      services: {
        where: { isActive: true },
        select: { id: true, name: true, description: true, price: true, duration: true, category: true },
        orderBy: { category: 'asc' },
      },
      barbers: {
        where: { status: 'ACTIVE' },
        select: { id: true, name: true, specialty: true, avatar: true },
        orderBy: { name: 'asc' },
      },
    },
  })

  if (!business) return null

  return {
    id: business.id,
    name: business.name,
    slug: business.slug,
    services: business.services.map((s) => ({
      ...s,
      price: Number(s.price),
    })),
    barbers: business.barbers,
    lastFetchedAt: new Date().toISOString(),
  }
}
