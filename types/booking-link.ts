/**
 * Modelos desacoplados para el Sistema de Reservas por Enlace Único (Web + App Móvil).
 */

export interface ConfiguracionBarberia {
  id: string
  slug: string
  nombre: string
  ciudad: string
  direccion: string
  mapsUrl: string
  horarioGeneral: string
  whatsapp: string
  logoUrl: string | null
  accentColor: string
  defaultTheme?: 'dark' | 'light'
  soundEnabled: boolean
  timezone: string
  canUsePublicBooking?: boolean
  isSuspended?: boolean
  bookingReady?: boolean
  bookingReadinessMessage?: string | null
}

export interface Barbero {
  id: string
  nombre: string
  especialidad: string | null
  avatarUrl: string | null
  activo: boolean
  orden?: number
}

export interface Servicio {
  id: string
  nombre: string
  descripcion: string | null
  precio: number
  duracionMin: number
  categoria: string | null
  imagenUrl: string | null
  activo: boolean
}

export interface HorarioBloque {
  time: string // "09:00"
  label: string // "9:00 a. m."
  period: 'MANANA' | 'TARDE'
  available: boolean
  barberIds: string[]
}

export interface Cita {
  id: string
  reservationCode: string
  barbero: Barbero
  servicio: Servicio
  fecha: string // YYYY-MM-DD
  hora: string // HH:mm
  horaLabel: string
  clienteNombre: string
  clienteTelefono: string
  precioTotal: number
  status: string
}
