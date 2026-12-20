import type { FeatureKey } from '@/lib/entitlements'

export function isFeatureAvailableDuringTrial(feature: FeatureKey): boolean {
  return feature !== 'WHATSAPP_AUTOMATIONS'
}
