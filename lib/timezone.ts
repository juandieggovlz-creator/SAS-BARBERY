/**
 * BarberOS — Utilidades de Zona Horaria Operativa y Multi-Tenant
 * Soporta dinámicamente cualquier zona horaria de IANA (ej. 'America/Bogota', 'America/Mexico_City',
 * 'Europe/Madrid', 'America/New_York', etc.), con fallback seguro a 'America/Bogota'.
 * Garantiza que en servidores cloud en UTC (Vercel) y en entornos locales los turnos,
 * límites de día y fechas se calculen en la hora real de la barbería.
 */

export const DEFAULT_BUSINESS_TIMEZONE = 'America/Bogota'

function pad2(n: number): string {
  return n.toString().padStart(2, '0')
}

export interface ZonedDateParts {
  year: number
  month: number // 1-12
  day: number // 1-31
  hour: number // 0-23
  minute: number // 0-59
  second: number // 0-59
  dayOfWeek: number // 0 (Dom) - 6 (Sáb)
  dateStr: string // YYYY-MM-DD
  timeStr: string // HH:mm
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
}

/**
 * Valida si un string es una zona horaria IANA válida.
 */
export function isValidTimeZone(tz: string | null | undefined): boolean {
  if (!tz || typeof tz !== 'string') return false
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/**
 * Resuelve la zona horaria efectiva para una barbería.
 */
export function resolveBusinessTimeZone(tzCandidate?: string | null): string {
  if (tzCandidate && isValidTimeZone(tzCandidate)) {
    return tzCandidate
  }
  return DEFAULT_BUSINESS_TIMEZONE
}

/**
 * Extrae las partes exactas de fecha y hora en la zona horaria indicada.
 */
export function getZonedDateParts(
  date: Date = new Date(),
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE
): ZonedDateParts {
  const effectiveTz = resolveBusinessTimeZone(timeZone)

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: effectiveTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })

  const parts = formatter.formatToParts(date)
  const get = (type: string) => parts.find((p) => p.type === type)?.value || ''

  const year = Number(get('year'))
  const month = Number(get('month'))
  const day = Number(get('day'))
  const rawHour = Number(get('hour'))
  const hour = rawHour === 24 ? 0 : rawHour
  const minute = Number(get('minute'))
  const second = Number(get('second'))
  const wdStr = get('weekday')
  const dayOfWeek = WEEKDAY_MAP[wdStr] ?? new Date(year, month - 1, day).getDay()

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dayOfWeek,
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
    timeStr: `${pad2(hour)}:${pad2(minute)}`,
  }
}

/**
 * Calcula el offset en minutos (ej. -300 para UTC-5) para una zona horaria en una fecha dada.
 */
export function getTimeZoneOffsetMinutes(
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE,
  targetDate: Date = new Date()
): number {
  const effectiveTz = resolveBusinessTimeZone(timeZone)
  // Obtenemos los componentes en UTC y en la zona destino
  const utcDate = new Date(targetDate.toLocaleString('en-US', { timeZone: 'UTC' }))
  const tzDate = new Date(targetDate.toLocaleString('en-US', { timeZone: effectiveTz }))
  return Math.round((tzDate.getTime() - utcDate.getTime()) / 60000)
}

/**
 * Convierte un offset en minutos a string de cabecera ISO: "+02:00" o "-05:00".
 */
export function formatOffsetString(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  const hours = Math.floor(abs / 60)
  const mins = abs % 60
  return `${sign}${pad2(hours)}:${pad2(mins)}`
}

/**
 * Construye un objeto `Date` (instante real UTC) a partir de una fecha y hora local del negocio.
 * Soporta cualquier zona horaria IANA de forma dinámica.
 */
export function createZonedDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE
): Date {
  const effectiveTz = resolveBusinessTimeZone(timeZone)

  // Estimación inicial usando fecha aproximada
  const approx = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms))
  const offsetMin = getTimeZoneOffsetMinutes(effectiveTz, approx)
  const offsetStr = formatOffsetString(offsetMin)

  const iso = `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}.${ms
    .toString()
    .padStart(3, '0')}${offsetStr}`

  const candidate = new Date(iso)
  
  // Re-validar si DST cambió en ese instante exacto
  const actualOffset = getTimeZoneOffsetMinutes(effectiveTz, candidate)
  if (actualOffset !== offsetMin) {
    const correctedIso = `${year}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}.${ms
      .toString()
      .padStart(3, '0')}${formatOffsetString(actualOffset)}`
    return new Date(correctedIso)
  }

  return candidate
}

/**
 * Alias para compatibilidad con código existente que use createBogotaDate
 */
export function createBogotaDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
): Date {
  return createZonedDate(year, month, day, hour, minute, second, ms, DEFAULT_BUSINESS_TIMEZONE)
}

/**
 * Retorna el inicio (`00:00:00.000`) y fin (`23:59:59.999`) de un día `YYYY-MM-DD` en la zona horaria del negocio.
 */
export function getBusinessDayBounds(
  dateStr: string,
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE
): {
  year: number
  month: number
  day: number
  dayOfWeek: number
  startOfDay: Date
  endOfDay: Date
} | null {
  const [year, month, day] = (dateStr || '').split('-').map(Number)
  if (!year || !month || !day) return null

  const effectiveTz = resolveBusinessTimeZone(timeZone)
  const startOfDay = createZonedDate(year, month, day, 0, 0, 0, 0, effectiveTz)
  const endOfDay = createZonedDate(year, month, day, 23, 59, 59, 999, effectiveTz)
  if (isNaN(startOfDay.getTime())) return null

  const { dayOfWeek } = getZonedDateParts(
    createZonedDate(year, month, day, 12, 0, 0, 0, effectiveTz),
    effectiveTz
  )

  return {
    year,
    month,
    day,
    dayOfWeek,
    startOfDay,
    endOfDay,
  }
}

/**
 * Alias de compatibilidad
 */
export function getBogotaDayBounds(dateStr: string) {
  return getBusinessDayBounds(dateStr, DEFAULT_BUSINESS_TIMEZONE)
}

/**
 * Normaliza fechas entrantes desde formularios web o API:
 * Si es un string ISO sin zona horaria explícita (ej. "2026-12-02T09:00:00"),
 * lo interpreta en la zona horaria del negocio (por defecto America/Bogota)
 * para evitar desfases de 5 horas en Vercel (UTC).
 */
export function normalizeBookingDateInput(
  input: Date | string,
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE
): Date {
  if (input instanceof Date) return input
  const raw = String(input || '').trim()
  if (!raw) return new Date(NaN)

  // Si ya trae Z o un offset explícito (+HH:MM / -HH:MM), respetar el instante exacto
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(raw)) {
    return new Date(raw)
  }

  const effectiveTz = resolveBusinessTimeZone(timeZone)

  // Formato YYYY-MM-DDTHH:mm o YYYY-MM-DDTHH:mm:ss
  const matchTime = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/)
  if (matchTime) {
    const [_, y, m, d, h, min, s] = matchTime
    return createZonedDate(
      Number(y),
      Number(m),
      Number(d),
      Number(h),
      Number(min),
      Number(s || 0),
      0,
      effectiveTz
    )
  }

  // Formato solo fecha YYYY-MM-DD
  const matchDate = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (matchDate) {
    const [_, y, m, d] = matchDate
    return createZonedDate(Number(y), Number(m), Number(d), 0, 0, 0, 0, effectiveTz)
  }

  return new Date(raw)
}
/**
 * Formatea fecha y hora en español utilizando la zona horaria del negocio.
 */
export function formatDateTimeLocalized(
  date: Date,
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE
): {
  formattedDate: string
  formattedTime: string
  isoDateStr: string
  timeStr: string
} {
  const effectiveTz = resolveBusinessTimeZone(timeZone)

  const formattedDate = new Intl.DateTimeFormat('es-CO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: effectiveTz,
  }).format(date)

  const formattedTime = new Intl.DateTimeFormat('es-CO', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: effectiveTz,
  }).format(date)

  const parts = getZonedDateParts(date, effectiveTz)

  return {
    formattedDate: formattedDate.charAt(0).toUpperCase() + formattedDate.slice(1),
    formattedTime,
    isoDateStr: parts.dateStr,
    timeStr: parts.timeStr,
  }
}
