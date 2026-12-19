// Commercial copy only. Do not alter existing entitlements, tokens or plan records.
const deferredChannel = /whats[\s-]*app|\bwa\s*(?:business|cloud|api|bot)\b|\bcloud\s*api\b|\bmeta\s*(?:api|business)\b|\bchatbot\b|\brecordatorios?\s+autom[aá]ticos?\b|\bmensajer[ií]a\s+autom[aá]tica\b/i

export function listedPlanFeatures(features: unknown): string[] {
  if (!Array.isArray(features)) return []
  return features.filter((entry): entry is string =>
    typeof entry === 'string' && entry.trim().length > 0 && !deferredChannel.test(entry)
  )
}
