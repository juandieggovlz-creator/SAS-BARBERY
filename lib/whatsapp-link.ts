/**
 * Utilidad pura para construir enlaces profundos de WhatsApp (`wa.me`)
 * sin depender de WhatsApp Business API, bots ni webhooks de Meta.
 */

export interface BuildWhatsAppLinkOptions {
  phone?: string | null
  countryCode?: string
  message?: string
}

/**
 * Normaliza un número telefónico a dígitos con código de país (por defecto 57 Colombia si tiene 10 dígitos)
 * y retorna `https://wa.me/{codigo_pais}{numero}?text={mensaje_codificado}`.
 */
export function buildWhatsAppLink({
  phone,
  countryCode = '57',
  message,
}: BuildWhatsAppLinkOptions): string {
  const raw = (phone || '').trim()
  if (!raw) return ''

  // Si el usuario ya ingresó un enlace wa.me o wa.link directo
  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    if (message && raw.includes('wa.me/')) {
      const sep = raw.includes('?') ? '&' : '?'
      return `${raw}${sep}text=${encodeURIComponent(message)}`
    }
    return raw
  }

  let digits = raw.replace(/\D/g, '')
  if (!digits) return ''

  // Si es número local colombiano de 10 dígitos (ej. 3001234567), anteponer código de país
  if (digits.length === 10 && digits.startsWith('3')) {
    digits = `${countryCode.replace(/\D/g, '') || '57'}${digits}`
  }

  const base = `https://wa.me/${digits}`
  if (!message || !message.trim()) return base
  return `${base}?text=${encodeURIComponent(message.trim())}`
}

/**
 * Construye el mensaje prellenado para el ticket final de confirmación de cita.
 */
export function buildBookingTicketWhatsAppMessage(params: {
  businessName: string
  clientName: string
  serviceName: string
  barberName: string
  dateLabel: string
  timeLabel: string
  priceFormatted: string
  reservationCode?: string
}): string {
  const lines = [
    `Hola *${params.businessName}* 👋`,
    `Acabo de agendar mi cita desde el link de reservas:`,
    ``,
    `• *Cliente:* ${params.clientName}`,
    `• *Servicio:* ${params.serviceName}`,
    `• *Barbero:* ${params.barberName}`,
    `• *Fecha:* ${params.dateLabel}`,
    `• *Hora:* ${params.timeLabel}`,
    `• *Valor:* ${params.priceFormatted}`,
  ]
  if (params.reservationCode) {
    lines.push(`• *Código:* ${params.reservationCode}`)
  }
  lines.push(``, `¡Nos vemos pronto!`)
  return lines.join('\n')
}
