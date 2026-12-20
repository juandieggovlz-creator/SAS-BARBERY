export type InitialBarberProfile = {
  name: string
  specialty?: string
  phone?: string
}

export function normalizeBarberName(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
}

export function barberNameKey(value: unknown): string {
  return normalizeBarberName(value).toLocaleLowerCase('es')
}

export function normalizeInitialBarbers(value: unknown): InitialBarberProfile[] {
  if (!Array.isArray(value)) return []

  const profiles: InitialBarberProfile[] = []
  const names = new Set<string>()

  for (const item of value) {
    const profile = typeof item === 'string' ? { name: item } : item
    if (!profile || typeof profile !== 'object') continue

    const candidate = profile as Record<string, unknown>
    const name = normalizeBarberName(candidate.name)
    const key = barberNameKey(name)
    if (!name || names.has(key)) continue

    names.add(key)
    const specialty = normalizeBarberName(candidate.specialty)
    const phone = typeof candidate.phone === 'string' ? candidate.phone.trim() : ''
    profiles.push({
      name,
      ...(specialty ? { specialty } : {}),
      ...(phone ? { phone } : {}),
    })
  }

  return profiles
}
