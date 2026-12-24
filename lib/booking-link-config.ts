/**
 * Utilidad retrocompatible para leer y persistir la configuración del
 * Sistema de Reservas por Enlace Único (`_bookingLinkConfig`) dentro de `BusinessPage`,
 * sin requerir migraciones destructivas ni romper negocios en `production`.
 */

import { DEFAULT_SCHEDULE, DayScheduleItem, parseSchedule } from '@/lib/schedule'

export interface BookingLinkStoredConfig {
  city: string
  generalHours: string
  soundEnabled: boolean
  defaultTheme: 'dark' | 'light'
  barberOrder: string[]
  serviceImages: Record<string, string>
}

export const DEFAULT_BRAND_ACCENT = '#F97316' // Naranja vibrante sobre fondo oscuro

export function extractBookingLinkConfig(page: any, business?: any): BookingLinkStoredConfig {
  let embedded: Partial<BookingLinkStoredConfig> = {}

  if (page?.businessHours && typeof page.businessHours === 'string') {
    try {
      const parsed = JSON.parse(page.businessHours)
      if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]?._bookingLinkConfig) {
        embedded = parsed[0]._bookingLinkConfig
      }
    } catch {
      // Ignorar errores de parseo
    }
  }

  const cityFromAddress = (() => {
    if (embedded.city && typeof embedded.city === 'string') return embedded.city
    const addr = String(business?.address || '').trim()
    if (!addr) return 'Colombia'
    const parts = addr.split(',').map((p) => p.trim()).filter(Boolean)
    return parts.length > 1 ? parts[parts.length - 1] : parts[0].slice(0, 28)
  })()

  return {
    city: cityFromAddress,
    generalHours:
      typeof embedded.generalHours === 'string' && embedded.generalHours.trim()
        ? embedded.generalHours.trim()
        : 'Lunes a sábado, 9:00 a. m. – 7:00 p. m.',
    soundEnabled: embedded.soundEnabled !== undefined ? Boolean(embedded.soundEnabled) : true,
    defaultTheme: embedded.defaultTheme === 'light' ? 'light' : 'dark',
    barberOrder: Array.isArray(embedded.barberOrder)
      ? embedded.barberOrder.filter((id): id is string => typeof id === 'string')
      : [],
    serviceImages:
      embedded.serviceImages && typeof embedded.serviceImages === 'object'
        ? (embedded.serviceImages as Record<string, string>)
        : {},
  }
}

export function embedBookingLinkConfigInSchedule(
  scheduleInput: DayScheduleItem[] | string | null | undefined,
  config: Partial<BookingLinkStoredConfig>
): any[] {
  const baseSchedule = parseSchedule(scheduleInput || DEFAULT_SCHEDULE)
  const cloned: any[] = baseSchedule.map((item) => ({ ...item }))
  if (cloned.length === 0) return cloned

  // Preservar _motionConfig si existía previamente
  let prevMotion: unknown = undefined
  let prevBookingCfg: Partial<BookingLinkStoredConfig> = {}
  if (typeof scheduleInput === 'string' && scheduleInput.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(scheduleInput)
      if (Array.isArray(parsed) && parsed[0]) {
        prevMotion = parsed[0]._motionConfig
        if (parsed[0]._bookingLinkConfig) {
          prevBookingCfg = parsed[0]._bookingLinkConfig
        }
      }
    } catch {
      // Ignorar
    }
  }

  cloned[0] = {
    ...cloned[0],
    ...(prevMotion ? { _motionConfig: prevMotion } : {}),
    _bookingLinkConfig: {
      city:
        config.city !== undefined
          ? String(config.city).trim().slice(0, 60)
          : (prevBookingCfg.city ?? ''),
      generalHours:
        config.generalHours !== undefined
          ? String(config.generalHours).trim().slice(0, 120)
          : (prevBookingCfg.generalHours ?? 'Lunes a sábado, 9:00 a. m. – 7:00 p. m.'),
      soundEnabled:
        config.soundEnabled !== undefined
          ? Boolean(config.soundEnabled)
          : (prevBookingCfg.soundEnabled ?? true),
      defaultTheme:
        config.defaultTheme === 'light' || config.defaultTheme === 'dark'
          ? config.defaultTheme
          : (prevBookingCfg.defaultTheme === 'light' ? 'light' : 'dark'),
      barberOrder:
        config.barberOrder !== undefined
          ? config.barberOrder
          : (prevBookingCfg.barberOrder ?? []),
      serviceImages:
        config.serviceImages !== undefined
          ? config.serviceImages
          : (prevBookingCfg.serviceImages ?? {}),
    },
  }

  return cloned
}

/**
 * Ordena barberos respetando `barberOrder` configurado por el dueño,
 * dejando cualquier barbero nuevo al final ordenado alfabéticamente.
 */
export function sortBarbersByOrder<T extends { id: string; name?: string; nombre?: string }>(
  barbers: T[],
  barberOrder: string[]
): T[] {
  if (!Array.isArray(barberOrder) || barberOrder.length === 0) {
    return barbers
  }
  const indexMap = new Map<string, number>()
  barberOrder.forEach((id, idx) => indexMap.set(id, idx))

  return [...barbers].sort((a, b) => {
    const idxA = indexMap.get(a.id)
    const idxB = indexMap.get(b.id)
    if (idxA !== undefined && idxB !== undefined) return idxA - idxB
    if (idxA !== undefined) return -1
    if (idxB !== undefined) return 1
    const nameA = (a.name || a.nombre || '').toLowerCase()
    const nameB = (b.name || b.nombre || '').toLowerCase()
    return nameA.localeCompare(nameB, 'es')
  })
}
