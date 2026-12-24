/**
 * Servicio desacoplado de notificaciones para citas.
 *
 * Arquitectura:
 * - Actualmente despacha notificaciones internas en la plataforma y Web Push al dueño/barbero,
 *   y provee el enlace profundo `wa.me` para el cliente sin usar WhatsApp Business API.
 * - En el futuro, se puede conectar aquí un proveedor oficial (WhatsApp Cloud API / SMS / Email)
 *   sin modificar los componentes de interfaz ni el flujo de reservas.
 */

import { dispatchAppointmentNotification, NotificationEventType } from '@/lib/push-dispatcher'

export interface NotifyBookingEventInput {
  eventType: NotificationEventType
  appointmentId: string
  businessId: string
  barberId?: string | null
  clientName?: string | null
  serviceName?: string | null
  dateStr?: string
  rescheduledTo?: Date
}

export const notificationService = {
  async notifyAppointmentEvent(input: NotifyBookingEventInput) {
    return dispatchAppointmentNotification({
      eventType: input.eventType,
      appointmentId: input.appointmentId,
      businessId: input.businessId,
      barberId: input.barberId,
      clientName: input.clientName || undefined,
      serviceName: input.serviceName || undefined,
      dateStr: input.dateStr,
      rescheduledTo: input.rescheduledTo,
    })
  },
}
