/**
 * BarberOS — Normalización y saneamiento seguro de slugs públicos (`/b/[slug]`).
 *
 * Resuelve de forma defensiva:
 *  - Mayúsculas/minúsculas o espacios accidentales (`/b/Barberia-Tutumita`).
 *  - Parámetros `?reserva=...&token=...` codificados como `%3F` dentro del segmento de ruta
 *    (común cuando plantillas URL de WhatsApp/Meta codifican el sufijo dinámico `{{1}}`).
 */
export function parsePublicBusinessSlug(rawSlug: string): {
  cleanSlug: string
  embeddedReserva: string | null
  embeddedToken: string | null
  hadEmbeddedQuery: boolean
} {
  let decoded = String(rawSlug || '')
  try {
    decoded = decodeURIComponent(decoded)
  } catch {
    // mantener valor original si la codificación estaba incompleta
  }

  const qIdx = decoded.indexOf('?')
  if (qIdx !== -1) {
    const slugPart = decoded.slice(0, qIdx).trim().toLowerCase()
    const queryPart = decoded.slice(qIdx + 1)
    const sp = new URLSearchParams(queryPart)
    return {
      cleanSlug: slugPart,
      embeddedReserva: sp.get('reserva')?.trim() || null,
      embeddedToken: sp.get('token')?.trim() || null,
      hadEmbeddedQuery: true,
    }
  }

  return {
    cleanSlug: decoded.trim().toLowerCase(),
    embeddedReserva: null,
    embeddedToken: null,
    hadEmbeddedQuery: false,
  }
}
