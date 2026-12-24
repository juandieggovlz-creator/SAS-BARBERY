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
  clientPhone?: string
  serviceName: string
  durationMin?: number
  barberName: string
  dateLabel: string
  timeLabel: string
  priceFormatted: string
  reservationCode?: string
  status?: string
}): string {
  const isPending =
    params.status === 'PENDING' ||
    params.status === 'PENDING_PAYMENT' ||
    params.status === 'POR_CONFIRMAR'

  const durationText = params.durationMin ? ` (${params.durationMin} min)` : ''
  const lines = [
    isPending
      ? `Hola, acabo de registrar una solicitud de cita en ${params.businessName} ⏳`
      : `Hola, acabo de agendar una cita en ${params.businessName} ✅`,
    ``,
    `• Cliente: ${params.clientName}`,
    ...(params.clientPhone ? [`• Teléfono: ${params.clientPhone}`] : []),
    `• Barbero: ${params.barberName}`,
    `• Servicio: ${params.serviceName}${durationText}`,
    `• Fecha: ${params.dateLabel}`,
    `• Hora: ${params.timeLabel}`,
    `• Precio: ${params.priceFormatted}`,
  ]

  if (isPending) {
    lines.push(`• Estado: Por confirmar`)
  }
  if (params.reservationCode) {
    lines.push(`• Código: ${params.reservationCode}`)
  }

  lines.push(
    ``,
    isPending
      ? `Quedo atento a la confirmación. ¡Gracias!`
      : `Confirmo que los datos son correctos. ¡Nos vemos!`
  )
  return lines.join('\n')
}
