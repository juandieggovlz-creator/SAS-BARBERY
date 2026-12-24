'use client'

import React, { useState, useEffect, useMemo, useRef } from 'react'
import Link from 'next/link'
import QRCode from 'qrcode'
import { toast } from 'sonner'
import {
  Link2,
  Copy,
  Check,
  Share2,
  QrCode,
  Download,
  ExternalLink,
  Save,
  Loader2,
  Upload,
  Trash2,
  MapPin,
  Clock,
  MessageCircle,
  Volume2,
  VolumeX,
  Palette,
  Smartphone,
  SlidersHorizontal,
  Users,
  Scissors,
  X,
  Sun,
  Moon,
} from 'lucide-react'
import BookingFlowExperience from '@/components/booking/BookingFlowExperience'
import type { ConfiguracionBarberia, Barbero, Servicio } from '@/types/booking-link'
import { DEFAULT_BRAND_ACCENT } from '@/lib/booking-link-config'
import { getEnvironmentPublicBookingUrl } from '@/lib/url'

const ACCENT_PRESETS = [
  { name: 'Naranja BarberOS', hex: '#F97316' },
  { name: 'Ámbar Dorado', hex: '#F59E0B' },
  { name: 'Rojo Carmesí', hex: '#EF4444' },
  { name: 'Esmeralda', hex: '#10B981' },
  { name: 'Azul Eléctrico', hex: '#3B82F6' },
  { name: 'Blanco Puro', hex: '#FFFFFF' },
]

interface OwnerWebpageResponse {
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
    city: string
    generalHours: string
    soundEnabled: boolean
    defaultTheme?: 'dark' | 'light'
    barberOrder: string[]
    serviceImages: Record<string, string>
  }
  barbers: Array<{
    id: string
    name: string
    specialty?: string | null
    avatar?: string | null
    status: string
  }>
  services: Array<{
    id: string
    name: string
    description?: string | null
    price: string | number
    duration: number
    imageUrl?: string | null
    isActive: boolean
  }>
}

export default function LinkDeReservasPage() {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const [mobileTab, setMobileTab] = useState<'config' | 'preview'>('config')

  const [businessId, setBusinessId] = useState('')
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [logo, setLogo] = useState('')
  const [accentColor, setAccentColor] = useState(DEFAULT_BRAND_ACCENT)
  const [defaultTheme, setDefaultTheme] = useState<'dark' | 'light'>('dark')
  const [city, setCity] = useState('')
  const [address, setAddress] = useState('')
  const [generalHours, setGeneralHours] = useState('Lunes a sábado, 9:00 a. m. – 7:00 p. m.')
  const [mapsUrl, setMapsUrl] = useState('')
  const [whatsapp, setWhatsapp] = useState('')
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [timezone, setTimezone] = useState('America/Bogota')

  const [barbers, setBarbers] = useState<Barbero[]>([])
  const [services, setServices] = useState<Servicio[]>([])

  const [copied, setCopied] = useState(false)
  const [showQrModal, setShowQrModal] = useState(false)
  const [qrDataUrl, setQrDataUrl] = useState<string>('')

  const logoInputRef = useRef<HTMLInputElement>(null)

  const loadData = async () => {
    try {
      const res = await fetch('/api/owner/webpage', { cache: 'no-store' })
      if (!res.ok) throw new Error('Error al cargar configuración')
      const data: OwnerWebpageResponse = await res.json()

      setBusinessId(data.id)
      setName(data.name || '')
      setSlug(data.slug || '')
      setLogo(data.logo || '')
      setAccentColor(data.page?.accentColor || DEFAULT_BRAND_ACCENT)
      setDefaultTheme(data.bookingLinkConfig?.defaultTheme === 'light' ? 'light' : 'dark')
      setCity(data.bookingLinkConfig?.city || '')
      setAddress(data.address || '')
      setGeneralHours(
        data.bookingLinkConfig?.generalHours || 'Lunes a sábado, 9:00 a. m. – 7:00 p. m.'
      )
      setMapsUrl(data.mapsUrl || '')
      setWhatsapp(data.page?.whatsapp || data.phone || '')
      setSoundEnabled(
        data.bookingLinkConfig?.soundEnabled !== undefined
          ? data.bookingLinkConfig.soundEnabled
          : true
      )
      setTimezone(data.timezone || 'America/Bogota')

      setBarbers(
        (data.barbers || []).map((b) => ({
          id: b.id,
          nombre: b.name,
          especialidad: b.specialty || null,
          avatarUrl: b.avatar || null,
          activo: b.status === 'ACTIVE',
        }))
      )
      setServices(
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
    } catch {
      toast.error('No se pudo cargar la configuración del Link de Reservas')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadData()

    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      const ch = new BroadcastChannel('barberos_catalog_sync')
      ch.onmessage = () => {
        loadData()
      }
      return () => ch.close()
    }
  }, [])

  const publicUrl = useMemo(() => {
    return getEnvironmentPublicBookingUrl(slug || 'mi-barberia')
  }, [slug])

  const previewConfig: ConfiguracionBarberia = useMemo(
    () => ({
      id: businessId,
      slug,
      nombre: name || 'Mi Barbería',
      logoUrl: logo || null,
      accentColor: accentColor || DEFAULT_BRAND_ACCENT,
      defaultTheme,
      ciudad: city,
      direccion: address,
      horarioGeneral: generalHours,
      mapsUrl: mapsUrl || '',
      whatsapp: whatsapp || '',
      soundEnabled,
      timezone,
    }),
    [
      businessId,
      slug,
      name,
      logo,
      accentColor,
      defaultTheme,
      city,
      address,
      generalHours,
      mapsUrl,
      whatsapp,
      soundEnabled,
      timezone,
    ]
  )

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault()
    if (!name.trim()) {
      toast.error('El nombre de la barbería es obligatorio')
      return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/owner/webpage', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          logo: logo.trim() || null,
          address: address.trim() || null,
          mapsUrl: mapsUrl.trim() || null,
          phone: whatsapp.trim() || null,
          page: {
            accentColor: accentColor || DEFAULT_BRAND_ACCENT,
            whatsapp: whatsapp.trim() || null,
          },
          bookingLinkConfig: {
            city: city.trim(),
            generalHours: generalHours.trim(),
            soundEnabled,
            defaultTheme,
          },
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Error al guardar cambios')
      }
      if (data.slug) setSlug(data.slug)
      toast.success('Link de Reservas actualizado')
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al guardar cambios')
    } finally {
      setSaving(false)
    }
  }

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl)
      setCopied(true)
      toast.success('Enlace copiado al portapapeles')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('No se pudo copiar el enlace')
    }
  }

  const handleShareLink = async () => {
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: `Reserva tu cita en ${name || 'nuestra barbería'}`,
          text: `Agenda tu turno en segundos aquí:`,
          url: publicUrl,
        })
        return
      } catch {
        // Fallback a copiar si cancela o falla
      }
    }
    handleCopyLink()
  }

  const handleOpenQr = async () => {
    try {
      const dataUrl = await QRCode.toDataURL(publicUrl, {
        width: 512,
        margin: 2,
        color: {
          dark: '#09090B',
          light: '#FFFFFF',
        },
      })
      setQrDataUrl(dataUrl)
      setShowQrModal(true)
    } catch {
      toast.error('No se pudo generar el código QR')
    }
  }

  const handleDownloadQr = () => {
    if (!qrDataUrl) return
    const a = document.createElement('a')
    a.href = qrDataUrl
    a.download = `qr-${slug || 'barberia'}.png`
    a.click()
  }

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      toast.error('El logo no debe superar los 5 MB')
      return
    }
    setUploadingLogo(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch('/api/owner/business/logo', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok || !data.logoUrl) {
        throw new Error(data.error || 'No se pudo subir el logo')
      }
      setLogo(data.logoUrl)
      toast.success('Logo actualizado')
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Error al subir logo')
    } finally {
      setUploadingLogo(false)
      if (logoInputRef.current) logoInputRef.current.value = ''
    }
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-amber-500" />
        <p className="text-sm font-medium text-zinc-500">Cargando Link de Reservas...</p>
      </div>
    )
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-12">
      {/* Header superior con acciones rápidas */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800 rounded-2xl p-5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-orange-500/10 border border-orange-500/20 flex items-center justify-center text-orange-500 shrink-0">
            <Link2 className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-black tracking-tight text-zinc-950 dark:text-white">
              Link de Reservas
            </h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Comparte un enlace único mobile-first para que tus clientes agenden en 4 pasos.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-xs font-bold text-zinc-900 dark:text-white transition-colors cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copiado' : 'Copiar link'}</span>
          </button>

          <button
            type="button"
            onClick={handleShareLink}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-xs font-bold text-zinc-900 dark:text-white transition-colors cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Compartir</span>
          </button>

          <button
            type="button"
            onClick={handleOpenQr}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 text-xs font-bold text-zinc-900 dark:text-white transition-colors cursor-pointer"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>Código QR</span>
          </button>

          <a
            href={publicUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 text-xs font-bold text-white dark:text-zinc-950 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Abrir enlace</span>
          </a>
        </div>
      </div>

      {/* Selector de pestañas en móvil */}
      <div className="flex lg:hidden bg-zinc-100 dark:bg-zinc-900 p-1 rounded-2xl border border-zinc-200 dark:border-zinc-800">
        <button
          type="button"
          onClick={() => setMobileTab('config')}
          className={`flex-1 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${mobileTab === 'config'
            ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-sm'
            : 'text-zinc-500'
            }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Configuración</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('preview')}
          className={`flex-1 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-all cursor-pointer ${mobileTab === 'preview'
            ? 'bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-sm'
            : 'text-zinc-500'
            }`}
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span>Vista previa en vivo</span>
        </button>
      </div>

      {/* Layout de 2 columnas */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Columna Izquierda: Configuración rápida */}
        <form
          onSubmit={handleSave}
          className={`lg:col-span-7 space-y-5 ${mobileTab === 'preview' ? 'hidden lg:block' : 'block'
            }`}
        >
          {/* Enlace público */}
          <section className="bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4 shadow-sm">
            <h2 className="text-xs font-black uppercase tracking-widest text-zinc-400">
              1. Enlace Único
            </h2>
            <div>
              <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5">
                Enlace único asignado (solo lectura)
              </label>
              <div className="flex items-center rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900/70 overflow-hidden cursor-not-allowed">
                <span className="px-3 py-2.5 text-xs font-semibold text-zinc-400 border-r border-zinc-200 dark:border-zinc-700 select-none">
                  /b/
                </span>
                <input
                  type="text"
                  readOnly
                  aria-readonly="true"
                  value={slug}
                  className="flex-1 px-3 py-2.5 bg-transparent text-xs font-bold text-zinc-600 dark:text-zinc-300 outline-none cursor-not-allowed select-all"
                />
              </div>
              <p className="text-[11px] text-zinc-400 mt-1.5">
                Enlace único asignado automáticamente por el sistema para evitar conflictos con otros negocios.
              </p>
              <p className="text-[11px] text-zinc-400 mt-1 truncate">
                URL activa: <span className="font-semibold text-zinc-600 dark:text-zinc-300">{publicUrl}</span>
              </p>
            </div>
          </section>

          {/* Identidad básica */}
          <section className="bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4 shadow-sm">
            <h2 className="text-xs font-black uppercase tracking-widest text-zinc-400 flex items-center gap-2">
              <Palette className="w-3.5 h-3.5" />
              <span>2. Identidad Básica</span>
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Nombre de la barbería *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej. Barbería El Clásico"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-xs font-semibold text-zinc-950 dark:text-white outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Logo (Opcional)
                </label>
                <div className="flex items-center gap-2">
                  <div className="w-10 h-10 rounded-xl bg-zinc-950 border border-zinc-200 dark:border-zinc-700 overflow-hidden flex items-center justify-center shrink-0">
                    {logo ? (
                      <img src={logo} alt="Logo" className="w-full h-full object-cover" />
                    ) : (
                      <Scissors className="w-4 h-4 text-zinc-400" />
                    )}
                  </div>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleLogoUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingLogo}
                    onClick={() => logoInputRef.current?.click()}
                    className="flex-1 py-2.5 px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-bold text-zinc-700 dark:text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {uploadingLogo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    <span>{logo ? 'Cambiar' : 'Subir logo'}</span>
                  </button>
                  {logo && (
                    <button
                      type="button"
                      onClick={() => setLogo('')}
                      className="p-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 text-zinc-400 hover:text-rose-500 cursor-pointer"
                      title="Quitar logo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-2">
                Tema predeterminado del Link de Reservas (único para tu negocio)
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDefaultTheme('dark')}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                    defaultTheme === 'dark'
                      ? 'bg-zinc-950 text-white border-zinc-950 dark:bg-white dark:text-zinc-950 dark:border-white shadow-sm'
                      : 'bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" />
                  <span>Tema Oscuro</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDefaultTheme('light')}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                    defaultTheme === 'light'
                      ? 'bg-zinc-950 text-white border-zinc-950 dark:bg-white dark:text-zinc-950 dark:border-white shadow-sm'
                      : 'bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" />
                  <span>Tema Claro</span>
                </button>
              </div>
              <p className="text-[11px] text-zinc-400 mt-1.5">
                Al pulsar <strong>Guardar Configuración</strong>, tus clientes verán este tema por defecto (y podrán cambiarlo si lo desean sin afectar a otros negocios).
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-2">
                Color principal de marca
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {ACCENT_PRESETS.map((preset) => (
                  <button
                    key={preset.hex}
                    type="button"
                    onClick={() => setAccentColor(preset.hex)}
                    className={`w-8 h-8 rounded-full border-2 transition-transform cursor-pointer ${accentColor.toUpperCase() === preset.hex
                      ? 'scale-110 border-zinc-950 dark:border-white ring-2 ring-offset-2 ring-orange-500/40'
                      : 'border-zinc-300 dark:border-zinc-700'
                      }`}
                    style={{ backgroundColor: preset.hex }}
                    title={preset.name}
                  />
                ))}
                <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-xs font-bold cursor-pointer">
                  <input
                    type="color"
                    value={accentColor}
                    onChange={(e) => setAccentColor(e.target.value)}
                    className="w-5 h-5 rounded cursor-pointer bg-transparent border-0 p-0"
                  />
                  <span>{accentColor.toUpperCase()}</span>
                </label>
              </div>
            </div>
          </section>

          {/* Ubicación */}
          <section className="bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4 shadow-sm">
            <h2 className="text-xs font-black uppercase tracking-widest text-zinc-400 flex items-center gap-2">
              <MapPin className="w-3.5 h-3.5" />
              <span>3. Ubicación y Horario General</span>
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Ciudad / Barrio (texto corto)
                </label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Ej. Chapinero, Bogotá"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-xs font-semibold text-zinc-950 dark:text-white outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Dirección completa
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Ej. Cra 13 # 63-45 Local 2"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-xs font-semibold text-zinc-950 dark:text-white outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  Horario general
                </label>
                <div className="relative flex items-center">
                  <Clock className="absolute left-3 w-3.5 h-3.5 text-zinc-400" />
                  <input
                    type="text"
                    value={generalHours}
                    onChange={(e) => setGeneralHours(e.target.value)}
                    placeholder="Lunes a sábado, 9:00 a. m. – 7:00 p. m."
                    className="w-full pl-8 pr-3.5 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-xs font-semibold text-zinc-950 dark:text-white outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  URL de Google Maps / Waze
                </label>
                <input
                  type="url"
                  value={mapsUrl}
                  onChange={(e) => setMapsUrl(e.target.value)}
                  placeholder="https://maps.google.com/..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-xs font-semibold text-zinc-950 dark:text-white outline-none"
                />
              </div>
            </div>
          </section>

          {/* Contacto WhatsApp & Sonido */}
          <section className="bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800 rounded-2xl p-5 space-y-4 shadow-sm">
            <h2 className="text-xs font-black uppercase tracking-widest text-zinc-400 flex items-center gap-2">
              <MessageCircle className="w-3.5 h-3.5" />
              <span>4. Contacto WhatsApp & Sonido</span>
            </h2>

            <div>
              <label className="block text-xs font-bold text-zinc-700 dark:text-zinc-300 mb-1.5">
                Teléfono / WhatsApp de contacto
              </label>
              <input
                type="tel"
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                placeholder="Ej. +57 300 123 4567"
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-xs font-semibold text-zinc-950 dark:text-white outline-none"
              />
              <p className="text-[11px] text-zinc-400 mt-1">
                Se usa exclusivamente para botones directos <code className="text-zinc-500">wa.me</code> de ayuda y confirmación.
              </p>
            </div>

            <div className="flex items-center justify-between p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
              <div className="flex items-center gap-3">
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4 text-orange-500" />
                ) : (
                  <VolumeX className="w-4 h-4 text-zinc-400" />
                )}
                <div>
                  <p className="text-xs font-bold text-zinc-900 dark:text-white">
                    Sonidos de interfaz en reservas
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    Clic suave, transición y chime de confirmación para el cliente.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSoundEnabled(!soundEnabled)}
                className={`px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider cursor-pointer transition-colors ${soundEnabled
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                  : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-500'
                  }`}
              >
                {soundEnabled ? 'Activado' : 'Silenciado'}
              </button>
            </div>
          </section>

          {/* Accesos rápidos a Barberos y Servicios */}
          <div className="grid grid-cols-2 gap-3">
            <Link
              href="/barbers"
              className="p-4 rounded-2xl bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 transition-colors flex items-center justify-between"
            >
              <div className="flex items-center gap-2.5">
                <Users className="w-4 h-4 text-orange-500" />
                <div>
                  <p className="text-xs font-bold text-zinc-950 dark:text-white">Barberos ({barbers.filter((b) => b.activo).length})</p>
                  <p className="text-[11px] text-zinc-400">Fotos y orden</p>
                </div>
              </div>
              <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
            </Link>

            <Link
              href="/services"
              className="p-4 rounded-2xl bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 transition-colors flex items-center justify-between"
            >
              <div className="flex items-center gap-2.5">
                <Scissors className="w-4 h-4 text-orange-500" />
                <div>
                  <p className="text-xs font-bold text-zinc-950 dark:text-white">Servicios ({services.filter((s) => s.activo).length})</p>
                  <p className="text-[11px] text-zinc-400">Precios e imágenes</p>
                </div>
              </div>
              <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
            </Link>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3.5 rounded-2xl panel-btn-accent text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg cursor-pointer disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{saving ? 'Guardando cambios...' : 'Guardar Configuración'}</span>
          </button>
        </form>

        {/* Columna Derecha: Previsualizador en vivo (marco móvil) */}
        <div
          className={`lg:col-span-5 lg:sticky lg:top-4 flex flex-col items-center ${mobileTab === 'config' ? 'hidden lg:flex' : 'flex'
            }`}
        >
          <div className="mb-2 flex items-center gap-2 text-xs font-bold text-zinc-500 dark:text-zinc-400">
            <Smartphone className="w-4 h-4 text-orange-500" />
            <span>Previsualizador en vivo (componente real)</span>
          </div>

          <div className="w-[360px] max-w-full h-[min(700px,calc(100vh-110px))] min-h-[580px] rounded-[42px] border-[8px] border-zinc-800 dark:border-zinc-700 bg-[#09090B] shadow-2xl overflow-hidden flex flex-col relative">
            <div className="w-24 h-5 bg-zinc-800 rounded-b-2xl mx-auto shrink-0 z-40" />
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain relative [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-white/20 [&::-webkit-scrollbar-thumb]:rounded-full">
              <BookingFlowExperience
                config={previewConfig}
                barberos={barbers}
                servicios={services}
                mode="preview"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Modal de Código QR */}
      {showQrModal && (
        <div
          onClick={() => setShowQrModal(false)}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#121215] border border-zinc-200 dark:border-zinc-800 p-6 text-center space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black uppercase tracking-wider text-zinc-950 dark:text-white">
                Código QR de Reservas
              </h3>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {qrDataUrl && (
              <div className="p-4 bg-white rounded-2xl border border-zinc-200 inline-block">
                <img src={qrDataUrl} alt="QR Link de Reservas" className="w-56 h-56 mx-auto" />
              </div>
            )}

            <p className="text-xs text-zinc-500 break-all">{publicUrl}</p>

            <button
              type="button"
              onClick={handleDownloadQr}
              className="w-full py-3 rounded-xl panel-btn-accent text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Descargar PNG</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
