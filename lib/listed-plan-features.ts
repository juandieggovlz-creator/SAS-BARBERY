// Commercial copy only. Do not alter existing entitlements, tokens or plan records.
const deferredChannel = /whats[\s-]*app|\bwa\s*(?:business|cloud|api|bot)\b|\bcloud\s*api\b|\bmeta\s*(?:api|business)\b|\bchatbot\b|\brecordatorios?\s+autom[aá]ticos?\b|\bmensajer[ií]a\s+autom[aá]tica\b/i

export function listedPlanFeatures(features: unknown): string[] {
  if (!Array.isArray(features)) return []
  return features.filter((entry): entry is string =>
    typeof entry === 'string' && entry.trim().length > 0 && !deferredChannel.test(entry)
  )
}

/** Public benefits are limited to capabilities implemented and enforced by BarberOS. */
export function publicPlanFeatures(plan: {
  slug: string
  maxBarbers?: number | null
  maxClients?: number | null
  maxAppointments?: number | null
  includedBranches?: number | null
  allowsMultiBranch?: boolean | null
}): string[] {
  const slug = plan.slug.toLowerCase()
  const isPremium = slug.includes('premium')
  const isProfessional = isPremium || slug.includes('pro')
  const features = [
    'Agenda y gestión de citas',
    'Reservas públicas en línea',
    'Página web para tu barbería',
    'Clientes e historial',
    'Servicios y horarios',
    'Reportes básicos',
  ]

  if (isProfessional) {
    features.push('Finanzas, ingresos y gastos', 'Gestión de comisiones', 'Reportes avanzados', 'Gestión de anticipos', 'Cierre de caja')
  }
  const branchLimit = plan.allowsMultiBranch || (plan.includedBranches ?? 1) > 1
    ? Math.max(1, plan.includedBranches ?? 1)
    : 1
  if (branchLimit > 1) {
    features.push(`Gestión de hasta ${branchLimit} sedes`)
  } else {
    features.push('1 sede')
  }
  if (plan.maxBarbers !== null && plan.maxBarbers !== undefined && plan.maxBarbers >= 0) {
    features.push(`Hasta ${plan.maxBarbers} barberos`)
  }
  if (plan.maxClients !== null && plan.maxClients !== undefined && plan.maxClients >= 0) {
    features.push(`Hasta ${plan.maxClients.toLocaleString('es-CO')} clientes registrados`)
  }
  if (plan.maxAppointments !== null && plan.maxAppointments !== undefined && plan.maxAppointments >= 0) {
    features.push(`Hasta ${plan.maxAppointments.toLocaleString('es-CO')} citas al mes`)
  }
  return features
}
