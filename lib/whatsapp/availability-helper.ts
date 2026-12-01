/**
 * WhatsAppAvailabilityHelper
 * Wrapper unificado que delega al motor central de disponibilidad y diagnósticos (`lib/sync/availability-engine.ts`).
 */
import {
  getAvailableSlots,
  diagnoseSlotAvailability,
  findNextAvailableDates,
  evaluateBusinessBookingReadiness,
  getNextDates,
  format12Hour,
  formatDisplayDateInSpanish,
  AvailableSlot,
  AvailabilityDiagnosticResult,
  AvailabilityReasonCode,
  BusinessBookingReadiness,
  NextAvailableDateSuggestion,
  GetSlotsParams,
} from '../sync/availability-engine'

export type {
  AvailableSlot,
  AvailabilityDiagnosticResult,
  AvailabilityReasonCode,
  BusinessBookingReadiness,
  NextAvailableDateSuggestion,
  GetSlotsParams,
}

export class WhatsAppAvailabilityHelper {
  static format12Hour = format12Hour
  static formatDisplayDateInSpanish = formatDisplayDateInSpanish
  static getNextDates = getNextDates
  static diagnoseSlotAvailability = diagnoseSlotAvailability
  static findNextAvailableDates = findNextAvailableDates
  static evaluateBusinessBookingReadiness = evaluateBusinessBookingReadiness

  static async getAvailableSlots(params: {
    businessId: string
    serviceId: string
    barberId?: string | null
    dateStr: string
    slotIntervalMinutes?: number
    customDurationMinutes?: number
    excludeAppointmentId?: string | null
  }): Promise<AvailableSlot[]> {
    return getAvailableSlots(params)
  }
}
