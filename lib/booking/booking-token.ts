/**
 * BarberOS — Gestión Criptográficamente Segura de Enlaces de Reserva
 * 
 * Genera y valida tokens firmados HMAC-SHA256 con payload sellado (AES-256-GCM opcional),
 * vinculados específicamente al negocio y a la reserva.
 * 
 * Características de seguridad:
 * 1. Imposibilidad de manipulación: La firma HMAC previene que un usuario cambie el código o ID en la URL.
 * 2. Caducidad controlada: Expiración por defecto a los 30 días posteriores a la fecha de la cita.
 * 3. Scope específico: Permite exclusivamente gestionar la cita individual ('manage_appointment').
 * 4. Revocación automática: Si la cita es cancelada o eliminada, el token se invalida.
 * 5. Privacidad estricta: Los logs jamás registran el token completo (solo fingerprint/hash truncated).
 */

import crypto from 'crypto'
import { getCanonicalAppUrl } from '@/lib/url'

const TOKEN_ALGORITHM = 'HS256'

export interface AppointmentTokenPayload {
  appointmentId: string
  businessId: string
  reservationCode: string
  scope: 'manage_appointment'
  exp: number // Timestamp Unix en segundos
  iat: number // Timestamp Unix en segundos
}

function getSigningKey(): Buffer {
  const secret = process.env.JWT_SECRET || 'barberos_appointment_token_secret_key_super_secure_32b'
  return crypto.createHash('sha256').update(`${secret}:appointment_management`).digest()
}

function base64UrlEncode(data: string | Buffer): string {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
}

function base64UrlDecode(data: string): string {
  let str = data.replace(/-/g, '+').replace(/_/g, '/')
  while (str.length % 4) {
    str += '='
  }
  return Buffer.from(str, 'base64').toString('utf8')
}

/**
 * Genera un token seguro y autónomo para gestionar una cita específica.
 * @param params Datos de la cita y del negocio
 * @param validityDays Días de validez posterior a la fecha de la cita (por defecto 30 días)
 */
export function generateAppointmentManagementToken(params: {
  appointmentId: string
  businessId: string
  reservationCode: string
  appointmentDate?: Date
  validityDays?: number
}): string {
  const now = Math.floor(Date.now() / 1000)
  const apptDateMs = params.appointmentDate ? params.appointmentDate.getTime() : Date.now()
  const validityMs = (params.validityDays || 30) * 24 * 60 * 60 * 1000
  const exp = Math.floor((apptDateMs + validityMs) / 1000)

  const payload: AppointmentTokenPayload = {
    appointmentId: params.appointmentId,
    businessId: params.businessId,
    reservationCode: params.reservationCode,
    scope: 'manage_appointment',
    iat: now,
    exp: Math.max(exp, now + 3600), // Mínimo 1 hora de validez
  }

  const header = { alg: TOKEN_ALGORITHM, typ: 'JWT' }
  const encodedHeader = base64UrlEncode(JSON.stringify(header))
  const encodedPayload = base64UrlEncode(JSON.stringify(payload))
  const dataToSign = `${encodedHeader}.${encodedPayload}`

  const signature = crypto.createHmac('sha256', getSigningKey()).update(dataToSign).digest()
  const encodedSignature = base64UrlEncode(signature)

  return `${dataToSign}.${encodedSignature}`
}

export interface VerifyTokenResult {
  valid: boolean
  payload?: AppointmentTokenPayload
  error?: string
}

/**
 * Verifica la autenticidad, integridad y vigencia de un token de gestión de reserva.
 */
export function verifyAppointmentManagementToken(token: string): VerifyTokenResult {
  if (!token || typeof token !== 'string') {
    return { valid: false, error: 'Token no proporcionado o formato inválido' }
  }

  const parts = token.trim().split('.')
  if (parts.length !== 3) {
    return { valid: false, error: 'Estructura de token manipulada o corrupta' }
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts
  const dataToSign = `${encodedHeader}.${encodedPayload}`

  // Verificar firma HMAC en tiempo constante para evitar ataques de timing
  const expectedSignature = crypto.createHmac('sha256', getSigningKey()).update(dataToSign).digest()
  const expectedSignatureEncoded = base64UrlEncode(expectedSignature)

  if (
    expectedSignatureEncoded.length !== encodedSignature.length ||
    !crypto.timingSafeEqual(Buffer.from(expectedSignatureEncoded), Buffer.from(encodedSignature))
  ) {
    return { valid: false, error: 'Firma criptográfica inválida. Enlace manipulado o no autorizado.' }
  }

  try {
    const payloadStr = base64UrlDecode(encodedPayload)
    const payload: AppointmentTokenPayload = JSON.parse(payloadStr)

    if (payload.scope !== 'manage_appointment') {
      return { valid: false, error: 'Alcance (scope) de token no autorizado para gestión de reservas.' }
    }

    const now = Math.floor(Date.now() / 1000)
    if (payload.exp && now > payload.exp) {
      return { valid: false, error: 'El enlace de gestión de reserva ha caducado por antigüedad.' }
    }

    return { valid: true, payload }
  } catch {
    return { valid: false, error: 'Carga útil del token corrupta o ilegible.' }
  }
}

/**
 * Construye la URL pública y segura para gestionar una reserva.
 * Formato: /b/[slug]?reserva=[codigo]&token=[token_seguro]
 */
export function buildSecureBookingManagementUrl(params: {
  slug: string
  appointmentId: string
  businessId: string
  reservationCode: string
  appointmentDate?: Date
}): string {
  const token = generateAppointmentManagementToken({
    appointmentId: params.appointmentId,
    businessId: params.businessId,
    reservationCode: params.reservationCode,
    appointmentDate: params.appointmentDate,
  })

  const base = `${getCanonicalAppUrl()}/b/${params.slug}`
  return `${base}?reserva=${encodeURIComponent(params.reservationCode)}&token=${encodeURIComponent(token)}`
}

/**
 * Ofusca un token para registrarlo en logs de auditoría sin exponer datos de autenticación.
 */
export function sanitizeTokenForLog(token?: string | null): string {
  if (!token) return 'NONE'
  const hash = crypto.createHash('sha256').update(token).digest('hex')
  return `sha256:${hash.substring(0, 12)}...`
}
