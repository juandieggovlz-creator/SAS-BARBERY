export const TRIAL_DURATION_DAYS = 15

// Legacy accounts without a stored expiry retain the original inferred period.
export const LEGACY_TRIAL_FALLBACK_DAYS = 30

const DAY_IN_MS = 24 * 60 * 60 * 1000

export function createTrialEndDate(startDate = new Date()): Date {
  return new Date(startDate.getTime() + TRIAL_DURATION_DAYS * DAY_IN_MS)
}

export function getTrialDurationDays(startDate: Date, endDate: Date): number {
  return Math.max(1, Math.ceil((endDate.getTime() - startDate.getTime()) / DAY_IN_MS))
}
