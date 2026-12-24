'use client'

import React, { useState, useEffect, useCallback } from 'react'
import { useParams, notFound } from 'next/navigation'
import { Loader2, AlertCircle, RefreshCw } from 'lucide-react'
import BookingFlowExperience from '@/components/booking/BookingFlowExperience'
import { ManageAppointmentModal } from '@/components/public/ManageAppointmentModal'
import { parsePublicBusinessSlug } from '@/lib/public-slug'
import { DEFAULT_BRAND_ACCENT } from '@/lib/booking-link-config'
import type { ConfiguracionBarberia, Barbero, Servicio } from '@/types/booking-link'

interface PublicBusinessPayload {
  id: string
  name: string
  slug: string
  phone?: string | null
  address?: string | null
  mapsUrl?: string | null
  logo?: string | null
  timezone?: string | null
  page?: {
    accentColor?: string | null
    whatsapp?: string | null
  } | null
  bookingLinkConfig?: {
    city?: string
    generalHours?: string
    soundEnabled?: boolean
    defaultTheme?: 'dark' | 'light'
  }
  barbers?: Array<{
    id: string
    name: string
    specialty?: string | null
    avatar?: string | null
    status?: string
  }>
  services?: Array<{
    id: string
    name: string
    description?: string | null
    price: string | number
    duration: number
    imageUrl?: string | null
    isActive?: boolean
  }>
}

export default function PublicBookingLinkPage() {
  const params = useParams<{ slug: string }>()
  const rawSlug = typeof params?.slug === 'string' ? params.slug : ''
  const { cleanSlug: slug, embeddedReserva, embeddedToken } = parsePublicBusinessSlug(rawSlug)

  const [loading, setLoading] = useState(true)
  const [isNotFound, setIsNotFound] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [config, setConfig] = useState<ConfiguracionBarberia | null>(null)
  const [barberos, setBarberos] = useState<Barbero[]>([])
  const [servicios, setServicios] = useState<Servicio[]>([])

  const [manageQuery, setManageQuery] = useState<{
    reserva: string | null
    token: string | null
  }>({ reserva: embeddedReserva, token: embeddedToken })

  useEffect(() => {
    if (typeof window === 'undefined') return
    const sp = new URLSearchParams(window.location.search)
    const reserva = sp.get('reserva') || embeddedReserva
    const token = sp.get('token') || embeddedToken
    if (reserva || token) {
      setManageQuery({ reserva, token })
    }
  }, [embeddedReserva, embeddedToken])

  const fetchBusiness = useCallback(async () => {
    if (!slug) {
      setIsNotFound(true)
      setLoading(false)
      return
    }

    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch(`/api/public/b/${encodeURIComponent(slug)}`, {
        cache: 'no-store',
      })
      if (res.status === 404) {
        setIsNotFound(true)
        return
      }
      if (!res.ok) {
        throw new Error('No se pudo cargar la información de la barbería.')
      }

      const data: PublicBusinessPayload = await res.json()
      const accent = data.page?.accentColor || DEFAULT_BRAND_ACCENT

      setConfig({
        id: data.id,
        slug: data.slug,
        nombre: data.name,
        logoUrl: data.logo || null,
        accentColor: accent,
        defaultTheme:
          data.bookingLinkConfig?.defaultTheme === 'light' ? 'light' : 'dark',
        ciudad: data.bookingLinkConfig?.city || '',
        direccion: data.address || '',
        horarioGeneral:
          data.bookingLinkConfig?.generalHours ||
          'Lunes a sábado, 9:00 a. m. – 7:00 p. m.',
        mapsUrl: data.mapsUrl || '',
        whatsapp: data.page?.whatsapp || data.phone || '',
        soundEnabled:
          data.bookingLinkConfig?.soundEnabled !== undefined
            ? data.bookingLinkConfig.soundEnabled
            : true,
        timezone: data.timezone || 'America/Bogota',
      })

      setBarberos(
        (data.barbers || []).map((b) => ({
          id: b.id,
          nombre: b.name,
          especialidad: b.specialty || null,
          avatarUrl: b.avatar || null,
          activo: b.status !== 'INACTIVE',
        }))
      )

      setServicios(
        (data.services || []).map((s) => ({
          id: s.id,
          nombre: s.name,
          descripcion: s.description || null,
          precio: Number(s.price) || 0,
          duracionMin: s.duration || 30,
          categoria: null,
          imagenUrl: s.imageUrl || null,
          activo: s.isActive !== false,
        }))
      )
    } catch (err: unknown) {
      setLoadError(
        err instanceof Error ? err.message : 'Error inesperado al cargar.'
      )
    } finally {
      setLoading(false)
    }
  }, [slug])

  useEffect(() => {
    fetchBusiness()
  }, [fetchBusiness])

  if (isNotFound) {
    notFound()
  }

  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-[#09090B] text-white flex flex-col items-center justify-center gap-3 p-6">
        <Loader2 className="w-8 h-8 animate-spin text-orange-500" />
        <p className="text-xs font-bold uppercase tracking-widest text-zinc-400">
          Cargando agenda...
        </p>
      </div>
    )
  }

  if (loadError || !config) {
    return (
      <div className="min-h-[100dvh] bg-[#09090B] text-white flex flex-col items-center justify-center gap-4 p-6 text-center">
        <AlertCircle className="w-10 h-10 text-orange-500" />
        <div>
          <h1 className="text-lg font-black uppercase">No pudimos abrir el enlace</h1>
          <p className="text-xs text-zinc-400 mt-1">
            {loadError || 'Ocurrió un error temporal al consultar la agenda.'}
          </p>
        </div>
        <button
          type="button"
          onClick={fetchBusiness}
          className="px-5 py-2.5 rounded-xl bg-orange-500 text-zinc-950 text-xs font-black uppercase tracking-wider flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Reintentar</span>
        </button>
      </div>
    )
  }

  return (
    <>
      <BookingFlowExperience
        config={config}
        barberos={barberos}
        servicios={servicios}
        mode="public"
      />

      {(manageQuery.reserva || manageQuery.token) && (
        <ManageAppointmentModal
          slug={slug}
          reservationCode={manageQuery.reserva}
          token={manageQuery.token}
          onClose={() => setManageQuery({ reserva: null, token: null })}
          brandColors={{
            primary: '#09090B',
            secondary: '#18181B',
            accent: config.accentColor || DEFAULT_BRAND_ACCENT,
          }}
        />
      )}
    </>
  )
}
