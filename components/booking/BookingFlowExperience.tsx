'use client'

import React, { useState, useEffect, useMemo, useRef } from 'react'
import {
  MapPin,
  Volume2,
  VolumeX,
  Sun,
  Moon,
  ChevronLeft,
  ChevronRight,
  Check,
  Clock,
  Calendar,
  MessageCircle,
  ExternalLink,
  X,
  Scissors,
  User,
  Loader2,
  AlertCircle,
} from 'lucide-react'
import type {
  ConfiguracionBarberia,
  Barbero,
  Servicio,
  HorarioBloque,
  Cita,
} from '@/types/booking-link'
import { useSound } from '@/hooks/useSound'
import {
  buildWhatsAppLink,
  buildBookingTicketWhatsAppMessage,
} from '@/lib/whatsapp-link'
import { DEFAULT_BRAND_ACCENT } from '@/lib/booking-link-config'

type FlowStep = 'splash' | 'barber' | 'service' | 'datetime' | 'confirm' | 'ticket'
type ConfirmPhase = 'idle' | 'submitting' | 'confirmed'
type BookingTheme = 'dark' | 'light'

const THEME_STORAGE_KEY = 'barberos_booking_theme'

interface BookingFlowExperienceProps {
  config: ConfiguracionBarberia
  barberos: Barbero[]
  servicios: Servicio[]
  mode?: 'public' | 'preview'
  onBookingCreated?: (cita: Cita) => void
}

function formatCOP(amount: number): string {
  return new Intl.NumberFormat('es-CO', {
    style: 'currency',
    currency: 'COP',
    maximumFractionDigits: 0,
  }).format(amount || 0)
}

function formatTime12h(time24: string): string {
  const [hStr, mStr] = time24.split(':')
  const h = parseInt(hStr, 10)
  const m = mStr || '00'
  if (isNaN(h)) return time24
  const suffix = h >= 12 ? 'p. m.' : 'a. m.'
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h
  return `${h12}:${m} ${suffix}`
}

function isVideoMediaUrl(url: string): boolean {
  const clean = url.split('?')[0].toLowerCase()
  return clean.endsWith('.mp4') || clean.endsWith('.webm') || clean.endsWith('.mov')
}

function buildNextDays(count = 14) {
  const days: Array<{
    dateStr: string
    dayShort: string
    dayNum: string
    monthLabel: string
    fullLabel: string
  }> = []
  const now = new Date()
  const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
  const monthNames = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
  ]

  for (let i = 0; i < count; i++) {
    const d = new Date(now)
    d.setDate(now.getDate() + i)
    const yyyy = d.getFullYear()
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    const dateStr = `${yyyy}-${mm}-${dd}`
    const dayShort = i === 0 ? 'Hoy' : i === 1 ? 'Mañ' : dayNames[d.getDay()]
    days.push({
      dateStr,
      dayShort,
      dayNum: String(d.getDate()),
      monthLabel: `${monthNames[d.getMonth()].toUpperCase()} ${yyyy}`,
      fullLabel: `${dayNames[d.getDay()]} ${d.getDate()} de ${monthNames[d.getMonth()]}`,
    })
  }
  return days
}

export default function BookingFlowExperience({
  config,
  barberos,
  servicios,
  mode = 'public',
  onBookingCreated,
}: BookingFlowExperienceProps) {
  const accent = config.accentColor || DEFAULT_BRAND_ACCENT
  const activeBarbers = useMemo(
    () => barberos.filter((b) => b.activo !== false),
    [barberos]
  )
  const activeServices = useMemo(
    () => servicios.filter((s) => s.activo !== false),
    [servicios]
  )

  const {
    muted,
    toggleMute,
    playClick,
    playTransition,
    playConfirmChime,
  } = useSound(config.soundEnabled)

  const [theme, setTheme] = useState<BookingTheme>(() =>
    config.defaultTheme === 'light' ? 'light' : 'dark'
  )
  const [step, setStep] = useState<FlowStep>(mode === 'public' ? 'splash' : 'barber')
  const [barberIndex, setBarberIndex] = useState(0)
  const [barberConfirming, setBarberConfirming] = useState(false)

  // Selección múltiple de servicios
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([])
  const [lastSelectedServiceId, setLastSelectedServiceId] = useState<string | null>(null)

  const [days] = useState(() => buildNextDays(14))
  const [selectedDate, setSelectedDate] = useState<string>(() => days[0]?.dateStr || '')
  const [selectedTime, setSelectedTime] = useState<string>('')
  const [slots, setSlots] = useState<HorarioBloque[]>([])
  const [loadingSlots, setLoadingSlots] = useState(false)
  const [slotsError, setSlotsError] = useState<string | null>(null)
  const [slotsAnimKey, setSlotsAnimKey] = useState(0)

  const [clientName, setClientName] = useState('')
  const [clientPhone, setClientPhone] = useState('')
  const [confirmPhase, setConfirmPhase] = useState<ConfirmPhase>('idle')
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [createdCita, setCreatedCita] = useState<Cita | null>(null)

  const [showLocationModal, setShowLocationModal] = useState(false)
  const [sweepBanner, setSweepBanner] = useState<string | null>(null)
  const [sweepClosing, setSweepClosing] = useState(false)

  const touchStartX = useRef<number | null>(null)

  const tenantThemeStorageKey = `${THEME_STORAGE_KEY}_${config.slug || config.id || 'default'}`

  // Sincronizar tema del negocio (aislado por tenant; en preview refleja cambios en vivo)
  useEffect(() => {
    const businessDefault: BookingTheme = config.defaultTheme === 'light' ? 'light' : 'dark'
    if (mode === 'preview') {
      setTheme(businessDefault)
      return
    }
    if (typeof window === 'undefined') {
      setTheme(businessDefault)
      return
    }
    try {
      const saved = localStorage.getItem(tenantThemeStorageKey)
      if (saved === 'light' || saved === 'dark') {
        setTheme(saved)
        return
      }
    } catch {
      // Ignorar
    }
    setTheme(businessDefault)
  }, [config.defaultTheme, mode, tenantThemeStorageKey])

  const toggleTheme = () => {
    playClick()
    setTheme((prev) => {
      const next: BookingTheme = prev === 'dark' ? 'light' : 'dark'
      if (mode !== 'preview' && typeof window !== 'undefined') {
        try {
          localStorage.setItem(tenantThemeStorageKey, next)
        } catch {
          // Ignorar
        }
      }
      return next
    })
  }

  // Cargar fuentes editoriales (Archivo Wide, Instrument Serif Italic, DM Mono)
  useEffect(() => {
    if (typeof document === 'undefined') return
    const linkId = 'barberos-motionsites-fonts'
    if (document.getElementById(linkId)) return
    const link = document.createElement('link')
    link.id = linkId
    link.rel = 'stylesheet'
    link.href =
      'https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@125,700;125,800;125,900&family=DM+Mono:wght@400;500&family=Instrument+Serif:ital@1&display=swap'
    document.head.appendChild(link)
  }, [])

  // Mantener índice válido si cambia la lista de barberos en vivo
  useEffect(() => {
    if (barberIndex >= activeBarbers.length && activeBarbers.length > 0) {
      setBarberIndex(0)
    }
  }, [activeBarbers.length, barberIndex])

  // Auto-cerrar splash en modo público tras 1.6s
  useEffect(() => {
    if (step !== 'splash') return
    const timer = setTimeout(() => {
      setStep('barber')
    }, 1600)
    return () => clearTimeout(timer)
  }, [step])

  const selectedBarber = activeBarbers[barberIndex] || null

  const selectedServices = useMemo(
    () => activeServices.filter((s) => selectedServiceIds.includes(s.id)),
    [activeServices, selectedServiceIds]
  )
  const primaryService = selectedServices[0] || null
  const totalPrice = useMemo(
    () => selectedServices.reduce((sum, s) => sum + (Number(s.precio) || 0), 0),
    [selectedServices]
  )
  const totalDurationMin = useMemo(
    () => selectedServices.reduce((sum, s) => sum + (Number(s.duracionMin) || 30), 0),
    [selectedServices]
  )
  const servicesSummaryLabel = useMemo(
    () => selectedServices.map((s) => s.nombre).join(' + '),
    [selectedServices]
  )

  const selectedDayObj = days.find((d) => d.dateStr === selectedDate) || days[0]

  // Cargar disponibilidad real con la duración total acumulada de todos los servicios seleccionados
  useEffect(() => {
    if (
      step !== 'datetime' ||
      !selectedBarber ||
      !primaryService ||
      totalDurationMin <= 0 ||
      !selectedDate ||
      !config.id
    ) {
      return
    }

    let cancelled = false
    const loadAvailability = async () => {
      setLoadingSlots(true)
      setSlotsError(null)
      try {
        const params = new URLSearchParams({
          businessId: config.id,
          serviceId: primaryService.id,
          barberId: selectedBarber.id,
          date: selectedDate,
          duration: String(totalDurationMin),
        })
        const res = await fetch(`/api/public/availability?${params.toString()}`, {
          cache: 'no-store',
        })
        const data = await res.json()
        if (cancelled) return

        if (Array.isArray(data.allSlots) && data.allSlots.length > 0) {
          const mapped: HorarioBloque[] = data.allSlots.map(
            (s: { time: string; available: boolean; barberIds?: string[] }) => ({
              time: s.time,
              label: formatTime12h(s.time),
              available: Boolean(s.available),
              period: parseInt(s.time.split(':')[0], 10) < 12 ? 'MANANA' : 'TARDE',
              barberIds: Array.isArray(s.barberIds) ? s.barberIds : [],
            })
          )
          setSlots(mapped)
          setSlotsAnimKey((k) => k + 1)
          if (selectedTime && !mapped.some((m) => m.time === selectedTime && m.available)) {
            setSelectedTime('')
          }
        } else if (Array.isArray(data.slots) && data.slots.length > 0) {
          const mapped: HorarioBloque[] = data.slots.map(
            (s: { time: string; barberIds?: string[] }) => ({
              time: s.time,
              label: formatTime12h(s.time),
              available: true,
              period: parseInt(s.time.split(':')[0], 10) < 12 ? 'MANANA' : 'TARDE',
              barberIds: Array.isArray(s.barberIds) ? s.barberIds : [],
            })
          )
          setSlots(mapped)
          setSlotsAnimKey((k) => k + 1)
        } else {
          setSlots([])
          if (data.diagnostic?.clientMessage || data.diagnostic?.customerMessage) {
            setSlotsError(data.diagnostic.clientMessage || data.diagnostic.customerMessage)
          }
        }
      } catch {
        if (!cancelled) {
          setSlotsError('No pudimos consultar los horarios en este momento.')
        }
      } finally {
        if (!cancelled) setLoadingSlots(false)
      }
    }

    loadAvailability()
    return () => {
      cancelled = true
    }
  }, [step, config.id, selectedBarber?.id, primaryService?.id, totalDurationMin, selectedDate])

  // Barrido de cortina clip-path (1.25s - 1.4s sostenido, entrada y salida suaves; respeta prefers-reduced-motion)
  const triggerSweepAndGo = (bannerText: string, nextStep: FlowStep, isConfirm = false) => {
    if (isConfirm) {
      playConfirmChime()
    } else {
      playTransition()
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    setSweepClosing(false)
    setSweepBanner(bannerText)

    if (prefersReducedMotion) {
      setTimeout(() => {
        setStep(nextStep)
        setSweepBanner(null)
      }, 280)
      return
    }

    const holdDurationMs = isConfirm ? 1400 : 1250
    const exitDurationMs = 280

    setTimeout(() => {
      setStep(nextStep)
      setSweepClosing(true)
      setTimeout(() => {
        setSweepBanner(null)
        setSweepClosing(false)
      }, exitDurationMs)
    }, holdDurationMs)
  }

  const handleSelectBarber = (idx: number) => {
    playClick()
    setBarberIndex(idx)
  }

  const handleToggleService = (serviceId: string) => {
    playClick()
    setSelectedServiceIds((prev) => {
      const exists = prev.includes(serviceId)
      if (exists) {
        const next = prev.filter((id) => id !== serviceId)
        if (lastSelectedServiceId === serviceId) {
          setLastSelectedServiceId(next[next.length - 1] || null)
        }
        return next
      } else {
        setLastSelectedServiceId(serviceId)
        return [...prev, serviceId]
      }
    })
  }

  const handleStep1Continue = () => {
    if (!selectedBarber || barberConfirming) return
    setBarberConfirming(true)
    setTimeout(() => {
      setBarberConfirming(false)
      triggerSweepAndGo(`¡VAMOS CON ${selectedBarber.nombre.toUpperCase()}!`, 'service')
    }, 240)
  }

  const handleStep2Continue = () => {
    if (selectedServices.length === 0) return
    playTransition()
    setSelectedTime('')
    setStep('datetime')
  }

  const handleStep3Continue = () => {
    if (!selectedTime) return
    playTransition()
    setSubmitError(null)
    setConfirmPhase('idle')
    setStep('confirm')
  }

  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault()
    if (
      !selectedBarber ||
      !primaryService ||
      selectedServices.length === 0 ||
      !selectedDate ||
      !selectedTime ||
      confirmPhase !== 'idle'
    ) {
      return
    }

    const cleanName = clientName.trim()
    const cleanPhone = clientPhone.replace(/\D/g, '')
    if (cleanName.length < 2) {
      setSubmitError('Por favor ingresa tu nombre completo.')
      return
    }
    if (cleanPhone.length < 7) {
      setSubmitError('Por favor ingresa un número de WhatsApp válido.')
      return
    }

    setConfirmPhase('submitting')
    setSubmitError(null)

    try {
      if (mode === 'preview') {
        const previewCita: Cita = {
          id: 'preview-cita',
          reservationCode: 'PREV-001',
          barbero: selectedBarber,
          servicio: {
            ...primaryService,
            nombre: servicesSummaryLabel,
            precio: totalPrice,
            duracionMin: totalDurationMin,
          },
          fecha: selectedDate,
          hora: selectedTime,
          horaLabel: formatTime12h(selectedTime),
          clienteNombre: cleanName,
          clienteTelefono: clientPhone.trim(),
          precioTotal: totalPrice,
          status: 'CONFIRMED',
        }
        setCreatedCita(previewCita)
        onBookingCreated?.(previewCita)
        setConfirmPhase('confirmed')
        setTimeout(() => {
          setConfirmPhase('idle')
          triggerSweepAndGo('¡CITA AGENDADA!', 'ticket', true)
        }, 500)
        return
      }

      const res = await fetch('/api/public/appointments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessId: config.id,
          serviceId: primaryService.id,
          serviceIds: selectedServices.map((s) => s.id),
          barberId: selectedBarber.id,
          date: `${selectedDate}T${selectedTime}`,
          clientName: cleanName,
          clientPhone: clientPhone.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setConfirmPhase('idle')
        if (res.status === 409) {
          setSubmitError(data.error || 'Ese horario acaba de ser reservado. Elige otro turno.')
          setSelectedTime('')
          setStep('datetime')
          return
        }
        throw new Error(data.error || 'No se pudo agendar la cita.')
      }

      const appt = data.appointment || data
      const realStatus: string = appt.status || 'CONFIRMED'
      const isPending = realStatus === 'PENDING' || realStatus === 'PENDING_PAYMENT'

      const newCita: Cita = {
        id: appt.id || '',
        reservationCode: appt.reservationCode || '',
        barbero: selectedBarber,
        servicio: {
          ...primaryService,
          nombre: servicesSummaryLabel,
          precio: totalPrice,
          duracionMin: totalDurationMin,
        },
        fecha: selectedDate,
        hora: selectedTime,
        horaLabel: formatTime12h(selectedTime),
        clienteNombre: cleanName,
        clienteTelefono: clientPhone.trim(),
        precioTotal: totalPrice,
        status: realStatus,
      }
      setCreatedCita(newCita)
      onBookingCreated?.(newCita)

      setConfirmPhase('confirmed')
      setTimeout(() => {
        setConfirmPhase('idle')
        triggerSweepAndGo(
          isPending ? '¡SOLICITUD REGISTRADA!' : '¡CITA AGENDADA!',
          'ticket',
          true
        )
      }, 500)
    } catch (err: unknown) {
      setConfirmPhase('idle')
      const msg = err instanceof Error ? err.message : 'Error al confirmar la cita.'
      setSubmitError(msg)
    }
  }

  const mapsDestination = useMemo(() => {
    if (config.mapsUrl && config.mapsUrl.trim()) return config.mapsUrl.trim()
    const query = encodeURIComponent(`${config.nombre} ${config.direccion || config.ciudad || ''}`.trim())
    return `https://www.google.com/maps/search/?api=1&query=${query}`
  }, [config.mapsUrl, config.nombre, config.direccion, config.ciudad])

  const helpWhatsappUrl = useMemo(() => {
    return buildWhatsAppLink({
      phone: config.whatsapp,
      message: `Hola ${config.nombre}, necesito ayuda para agendar una cita.`,
    })
  }, [config.whatsapp, config.nombre])

  const ticketWhatsappUrl = useMemo(() => {
    if (!selectedBarber || selectedServices.length === 0 || !selectedDayObj) return ''
    const msg = buildBookingTicketWhatsAppMessage({
      businessName: config.nombre,
      clientName: clientName.trim() || 'Cliente',
      clientPhone: clientPhone.trim() || undefined,
      serviceName: servicesSummaryLabel,
      durationMin: totalDurationMin,
      barberName: selectedBarber.nombre,
      dateLabel: selectedDayObj.fullLabel,
      timeLabel: formatTime12h(selectedTime),
      priceFormatted: formatCOP(totalPrice),
      reservationCode: createdCita?.reservationCode || undefined,
      status: createdCita?.status,
    })
    return buildWhatsAppLink({
      phone: config.whatsapp,
      message: msg,
    })
  }, [
    config.nombre,
    config.whatsapp,
    clientName,
    clientPhone,
    selectedServices.length,
    servicesSummaryLabel,
    totalDurationMin,
    totalPrice,
    selectedBarber,
    selectedDayObj,
    selectedTime,
    createdCita?.reservationCode,
    createdCita?.status,
  ])

  const morningSlots = slots.filter((s) => s.period === 'MANANA')
  const afternoonSlots = slots.filter((s) => s.period === 'TARDE')

  const stepNumber =
    step === 'barber' ? 1 : step === 'service' ? 2 : step === 'datetime' ? 3 : step === 'confirm' ? 4 : null

  const isPendingTicket =
    createdCita?.status === 'PENDING' || createdCita?.status === 'PENDING_PAYMENT'

  const serviceCountText =
    selectedServices.length === 1
      ? '1 servicio'
      : `${selectedServices.length} servicios`

  const isPreview = mode === 'preview'
  const overlayPos = isPreview ? 'absolute' : 'fixed'
  const isLight = theme === 'light'

  // Colores explícitos inline para ser 100% inmune a los overrides `.dark` del panel del dueño
  const palette = isLight
    ? {
        canvasBg: '#FAFAFA',
        surfaceBg: '#FFFFFF',
        surfaceAltBg: '#F4F4F5',
        headerBg: 'rgba(255,255,255,0.92)',
        border: '#E4E4E7',
        textPrimary: '#09090B',
        textMuted: '#52525B',
        pillBg: '#F4F4F5',
        inputBg: '#FFFFFF',
        inputBorder: '#D4D4D8',
        progressTrack: '#E4E4E7',
      }
    : {
        canvasBg: '#09090B',
        surfaceBg: '#141417',
        surfaceAltBg: 'rgba(255,255,255,0.06)',
        headerBg: 'rgba(9,9,11,0.92)',
        border: 'rgba(255,255,255,0.1)',
        textPrimary: '#FAFAFA',
        textMuted: '#A1A1AA',
        pillBg: 'rgba(255,255,255,0.09)',
        inputBg: '#141417',
        inputBorder: 'rgba(255,255,255,0.16)',
        progressTrack: 'rgba(255,255,255,0.1)',
      }

  const stickyFade = isLight
    ? 'from-[#FAFAFA] via-[#FAFAFA] to-transparent'
    : 'from-[#09090B] via-[#09090B] to-transparent'

  return (
    <div
      className={`relative ${isPreview ? 'min-h-full' : 'min-h-[100dvh]'} w-full flex flex-col overflow-x-hidden select-none transition-colors duration-200`}
      style={{
        backgroundColor: palette.canvasBg,
        color: palette.textPrimary,
        paddingBottom: isPreview ? '0px' : 'env(safe-area-inset-bottom)',
      }}
    >
      {/* Brillo ambiental sutil en el color de marca */}
      <div
        className={`pointer-events-none ${overlayPos} inset-x-0 top-0 h-64 blur-3xl ${
          isLight ? 'opacity-[0.07]' : 'opacity-[0.09]'
        }`}
        style={{
          background: `radial-gradient(60% 100% at 50% 0%, ${accent}, transparent 75%)`,
        }}
      />

      {/* Tipografía y coreografía editorial con soporte prefers-reduced-motion */}
      <style jsx>{`
        .font-editorial-display {
          font-family: 'Archivo', var(--font-sans, system-ui), sans-serif;
          font-stretch: 125%;
        }
        .font-editorial-serif {
          font-family: 'Instrument Serif', Georgia, serif;
          font-style: italic;
        }
        .font-editorial-mono {
          font-family: 'DM Mono', ui-monospace, SFMono-Regular, monospace;
          font-variant-numeric: tabular-nums;
        }
        @keyframes barberFadeScale {
          from {
            opacity: 0.4;
            transform: translateY(10px) scale(0.975);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
        @keyframes slotPopIn {
          from {
            opacity: 0;
            transform: translateY(12px) scale(0.97);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
        @keyframes curtainIn {
          from {
            clip-path: inset(100% 0 0 0);
          }
          to {
            clip-path: inset(0 0 0 0);
          }
        }
        @keyframes curtainOut {
          from {
            clip-path: inset(0 0 0 0);
            opacity: 1;
          }
          to {
            clip-path: inset(0 0 100% 0);
            opacity: 0.9;
          }
        }
        @keyframes receiptPrint {
          from {
            opacity: 0;
            transform: translateY(-18px) scale(0.98);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
        .anim-barber-enter {
          animation: barberFadeScale 420ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .anim-slot-enter {
          animation: slotPopIn 420ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .anim-curtain-enter {
          animation: curtainIn 320ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .anim-curtain-exit {
          animation: curtainOut 280ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .anim-receipt-print {
          animation: receiptPrint 560ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        @media (prefers-reduced-motion: reduce) {
          .anim-barber-enter,
          .anim-slot-enter,
          .anim-curtain-enter,
          .anim-curtain-exit,
          .anim-receipt-print {
            animation: none !important;
          }
        }
      `}</style>

      {/* Cortina clip-path en el color de marca (1.25s - 1.4s sostenido) */}
      {sweepBanner && (
        <div
          className={`${overlayPos} inset-0 z-50 flex flex-col items-center justify-center px-6 text-center ${
            sweepClosing ? 'anim-curtain-exit' : 'anim-curtain-enter'
          }`}
          style={{ backgroundColor: accent, color: '#09090B' }}
        >
          <p className="font-editorial-serif text-xl sm:text-2xl mb-1" style={{ color: 'rgba(9,9,11,0.75)' }}>
            {config.nombre}
          </p>
          <p className="font-editorial-display text-3xl sm:text-4xl font-black uppercase tracking-tight drop-shadow-sm break-words max-w-sm" style={{ color: '#09090B' }}>
            {sweepBanner}
          </p>
        </div>
      )}

      {/* Splash de entrada */}
      {step === 'splash' && (
        <div
          onClick={() => {
            playClick()
            setStep('barber')
          }}
          className={`${overlayPos} inset-0 z-40 flex flex-col items-center justify-center px-6 text-center cursor-pointer anim-barber-enter`}
          style={{ backgroundColor: palette.canvasBg, color: palette.textPrimary }}
        >
          <div
            className="w-20 h-20 rounded-3xl flex items-center justify-center mb-5 shadow-2xl border overflow-hidden"
            style={{
              backgroundColor: config.logoUrl ? '#18181B' : accent,
              borderColor: palette.border,
            }}
          >
            {config.logoUrl ? (
              <img src={config.logoUrl} alt={config.nombre} className="w-full h-full object-cover" />
            ) : (
              <Scissors className="w-9 h-9" style={{ color: '#09090B' }} />
            )}
          </div>
          <h1
            className="font-editorial-display text-2xl sm:text-3xl font-black uppercase tracking-[0.08em] break-words max-w-xs"
            style={{ color: palette.textPrimary }}
          >
            {config.nombre}
          </h1>
          <p className="font-editorial-serif text-xl mt-1" style={{ color: palette.textMuted }}>
            Tu silla está lista.
          </p>
          <p
            className="font-editorial-mono mt-2.5 text-[11px] font-medium uppercase tracking-[0.22em] break-words max-w-xs"
            style={{ color: accent }}
          >
            {config.nombre.toUpperCase()} · {(config.ciudad || 'COLOMBIA').toUpperCase()}
          </p>
          <button
            type="button"
            className="font-editorial-display mt-10 px-8 py-3.5 rounded-full text-xs font-extrabold uppercase tracking-[0.12em] shadow-xl active:scale-95 transition-transform"
            style={{ backgroundColor: accent, color: '#09090B' }}
          >
            Reservar cita →
          </button>
        </div>
      )}

      {/* Barra superior fija minimalista con selector Claro/Oscuro, Sonido y Ubicación */}
      <header
        className={`sticky top-0 z-30 backdrop-blur-md border-b flex items-center justify-between gap-2 ${
          isPreview ? 'px-3 py-2' : 'px-4 py-3'
        }`}
        style={{
          backgroundColor: palette.headerBg,
          borderColor: palette.border,
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <div
            className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 overflow-hidden border"
            style={{
              backgroundColor: config.logoUrl ? '#18181B' : accent,
              borderColor: palette.border,
            }}
          >
            {config.logoUrl ? (
              <img src={config.logoUrl} alt={config.nombre} className="w-full h-full object-cover" />
            ) : (
              <Scissors className="w-4 h-4" style={{ color: '#09090B' }} />
            )}
          </div>
          <div className="min-w-0">
            <p
              className="font-editorial-display text-[11px] font-extrabold uppercase tracking-[0.08em] leading-tight break-words line-clamp-2"
              style={{ color: palette.textPrimary }}
            >
              {config.nombre}
            </p>
            {config.ciudad && (
              <p
                className="font-editorial-mono text-[9px] truncate uppercase tracking-wider"
                style={{ color: palette.textMuted }}
              >
                {config.ciudad}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {stepNumber && (
            <span
              className="font-editorial-mono px-2 py-1 rounded-full text-[10px] font-medium tracking-wider border"
              style={{
                backgroundColor: palette.pillBg,
                color: palette.textPrimary,
                borderColor: palette.border,
              }}
            >
              {stepNumber}/4
            </span>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isLight ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro'}
            title={isLight ? 'Tema oscuro' : 'Tema claro'}
            className="w-10 h-10 rounded-xl border flex items-center justify-center active:scale-95 transition-all cursor-pointer"
            style={{
              backgroundColor: palette.pillBg,
              borderColor: palette.border,
              color: palette.textPrimary,
            }}
          >
            {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Activar sonido' : 'Silenciar sonido'}
            className="w-10 h-10 rounded-xl border flex items-center justify-center active:scale-95 transition-all cursor-pointer"
            style={{
              backgroundColor: palette.pillBg,
              borderColor: palette.border,
              color: palette.textPrimary,
            }}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => {
              playClick()
              setShowLocationModal(true)
            }}
            aria-label="Ver ubicación y horarios"
            className="w-10 h-10 rounded-xl border flex items-center justify-center active:scale-95 transition-all cursor-pointer"
            style={{
              backgroundColor: palette.pillBg,
              borderColor: palette.border,
              color: accent,
            }}
          >
            <MapPin className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Contenido principal */}
      <main
        className={`relative z-10 flex-1 flex flex-col max-w-md w-full mx-auto ${
          isPreview ? 'px-3 pt-2.5 pb-6' : 'px-4 pt-4 pb-8'
        }`}
      >
        {/* PASO 1: ELIGE TU BARBERO */}
        {step === 'barber' && (
          <div className={`flex-1 flex flex-col ${isPreview ? 'gap-3 pb-2' : 'gap-4 pb-4'}`}>
            <div className="flex items-end justify-between gap-2">
              <div>
                <p
                  className="font-editorial-mono text-[10px] font-medium uppercase tracking-[0.22em]"
                  style={{ color: accent }}
                >
                  PASO 01 · EQUIPO
                </p>
                <h2
                  className="font-editorial-display text-2xl font-black uppercase tracking-tight mt-0.5"
                  style={{ color: palette.textPrimary }}
                >
                  Elige tu barbero
                </h2>
              </div>
              <span
                className="font-editorial-serif text-lg shrink-0"
                style={{ color: palette.textMuted }}
              >
                Tu silla está lista.
              </span>
            </div>

            {activeBarbers.length === 0 ? (
              <div
                className="flex-1 flex flex-col items-center justify-center text-center p-6 rounded-3xl border"
                style={{ backgroundColor: palette.surfaceBg, borderColor: palette.border }}
              >
                <User className="w-10 h-10 text-zinc-400 mb-3" />
                <p className="text-sm font-bold" style={{ color: palette.textPrimary }}>
                  Sin barberos disponibles
                </p>
                <p className="text-xs mt-1" style={{ color: palette.textMuted }}>
                  Este establecimiento aún está configurando su equipo.
                </p>
              </div>
            ) : (
              <>
                {/* Vista protagonista del barbero en proporción vertical 3:4 */}
                <div
                  key={selectedBarber?.id || barberIndex}
                  className={`relative w-full max-w-[360px] mx-auto aspect-[3/4] rounded-[26px] overflow-hidden border ${
                    isLight ? 'border-zinc-200 bg-zinc-900 shadow-lg' : 'border-white/10 bg-[#141417] shadow-[0_24px_60px_rgba(0,0,0,0.65)]'
                  } anim-barber-enter`}
                  onTouchStart={(e) => {
                    touchStartX.current = e.touches[0].clientX
                  }}
                  onTouchEnd={(e) => {
                    if (touchStartX.current === null) return
                    const diff = e.changedTouches[0].clientX - touchStartX.current
                    if (Math.abs(diff) > 45 && activeBarbers.length > 1) {
                      if (diff < 0) {
                        handleSelectBarber((barberIndex + 1) % activeBarbers.length)
                      } else {
                        handleSelectBarber(
                          (barberIndex - 1 + activeBarbers.length) % activeBarbers.length
                        )
                      }
                    }
                    touchStartX.current = null
                  }}
                >
                  {selectedBarber?.avatarUrl ? (
                    <img
                      src={selectedBarber.avatarUrl}
                      alt={selectedBarber.nombre}
                      className={`w-full h-full object-cover object-[50%_18%] transition-transform duration-300 ease-out ${
                        barberConfirming ? 'scale-105 brightness-110' : 'scale-100'
                      }`}
                    />
                  ) : (
                    <div
                      className={`w-full h-full flex flex-col items-center justify-center px-6 pb-16 text-center bg-gradient-to-b from-zinc-800 to-zinc-950 transition-transform duration-300 ease-out ${
                        barberConfirming ? 'scale-105 brightness-110' : 'scale-100'
                      }`}
                    >
                      <div
                        className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4 border border-white/10"
                        style={{ backgroundColor: `${accent}20`, color: accent }}
                      >
                        <Scissors className="w-7 h-7" />
                      </div>
                      <span
                        className="font-editorial-display font-black uppercase tracking-tight leading-tight break-words max-w-full"
                        style={{
                          color: accent,
                          fontSize:
                            (selectedBarber?.nombre.length || 0) > 16
                              ? 'clamp(1.35rem, 6vw, 2rem)'
                              : 'clamp(1.75rem, 8vw, 2.75rem)',
                        }}
                      >
                        {selectedBarber?.nombre}
                      </span>
                    </div>
                  )}

                  {/* Destello sutil al confirmar barbero */}
                  {barberConfirming && (
                    <div
                      className="absolute inset-0 pointer-events-none opacity-25 transition-opacity duration-200"
                      style={{ backgroundColor: accent }}
                    />
                  )}

                  {/* Degradado oscuro únicamente en el tercio inferior */}
                  <div className="absolute inset-x-0 bottom-0 h-[40%] bg-gradient-to-t from-black/95 via-black/60 to-transparent pointer-events-none" />

                  {/* Flechas laterales */}
                  {activeBarbers.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          handleSelectBarber(
                            (barberIndex - 1 + activeBarbers.length) % activeBarbers.length
                          )
                        }
                        aria-label="Barbero anterior"
                        className="absolute left-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/60 backdrop-blur border border-white/15 flex items-center justify-center text-white active:scale-95 cursor-pointer z-10"
                      >
                        <ChevronLeft className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleSelectBarber((barberIndex + 1) % activeBarbers.length)
                        }
                        aria-label="Siguiente barbero"
                        className="absolute right-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/60 backdrop-blur border border-white/15 flex items-center justify-center text-white active:scale-95 cursor-pointer z-10"
                      >
                        <ChevronRight className="w-5 h-5" />
                      </button>
                    </>
                  )}

                  {/* Nombre completo y especialidad */}
                  <div className="absolute bottom-4 left-4 right-4">
                    <span
                      className="font-editorial-mono inline-block px-2.5 py-0.5 rounded-full text-[10px] font-medium uppercase tracking-widest mb-2"
                      style={{ backgroundColor: accent, color: '#09090B' }}
                    >
                      {selectedBarber?.especialidad || 'Barbero Profesional'}
                    </span>
                    <h3
                      className="font-editorial-display font-black uppercase tracking-tight leading-tight text-white break-words"
                      style={{
                        fontSize:
                          (selectedBarber?.nombre.length || 0) > 16
                            ? 'clamp(1.25rem, 5.5vw, 1.75rem)'
                            : 'clamp(1.6rem, 7vw, 2rem)',
                      }}
                    >
                      {selectedBarber?.nombre}
                    </h3>
                  </div>
                </div>

                {/* Selector rápido numérico 01, 02, 03... */}
                {activeBarbers.length > 1 && (
                  <div className="flex items-center justify-center gap-2 py-1 flex-wrap">
                    {activeBarbers.map((b, idx) => {
                      const active = idx === barberIndex
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => handleSelectBarber(idx)}
                          className="font-editorial-mono min-w-[44px] h-11 px-3 rounded-xl text-xs font-medium transition-all cursor-pointer active:scale-95 border"
                          style={
                            active
                              ? {
                                  backgroundColor: accent,
                                  color: '#09090B',
                                  borderColor: accent,
                                }
                              : isLight
                              ? {
                                  backgroundColor: '#FFFFFF',
                                  color: '#52525B',
                                  borderColor: '#E4E4E7',
                                }
                              : {
                                  backgroundColor: '#141417',
                                  color: '#A1A1AA',
                                  borderColor: 'rgba(255,255,255,0.1)',
                                }
                          }
                        >
                          0{idx + 1}
                        </button>
                      )
                    })}
                  </div>
                )}

                {/* CTA principal + Ayuda WhatsApp */}
                <div className="space-y-2.5 pt-1">
                  <button
                    type="button"
                    onClick={handleStep1Continue}
                    disabled={barberConfirming}
                    className="font-editorial-display w-full min-h-[54px] rounded-2xl text-sm font-extrabold uppercase tracking-[0.08em] shadow-xl active:scale-[0.98] transition-transform cursor-pointer"
                    style={{ backgroundColor: accent, color: '#09090B' }}
                  >
                    Agendar cita →
                  </button>

                  {helpWhatsappUrl && (
                    <a
                      href={helpWhatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-1.5 py-2 text-xs font-medium hover:opacity-100 transition-opacity"
                      style={{ color: palette.textMuted }}
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Ayuda por WhatsApp</span>
                    </a>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* PASO 2: ELIGE TUS SERVICIOS */}
        {step === 'service' && (
          <div className="flex-1 flex flex-col gap-4 pb-28">
            <div className="w-full h-1 rounded-full overflow-hidden" style={{ backgroundColor: palette.progressTrack }}>
              <div className="h-full w-2/4 rounded-full transition-all" style={{ backgroundColor: accent }} />
            </div>

            {selectedBarber && (
              <div
                className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border"
                style={{ backgroundColor: palette.surfaceBg, borderColor: palette.border }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl overflow-hidden bg-zinc-800 shrink-0 flex items-center justify-center border" style={{ borderColor: palette.border }}>
                    {selectedBarber.avatarUrl ? (
                      <img
                        src={selectedBarber.avatarUrl}
                        alt={selectedBarber.nombre}
                        className="w-full h-full object-cover object-top"
                      />
                    ) : (
                      <User className="w-4 h-4 text-zinc-400" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="font-editorial-mono text-[10px] uppercase tracking-wider" style={{ color: palette.textMuted }}>
                      Barbero
                    </p>
                    <p className="font-editorial-display text-xs font-extrabold uppercase break-words" style={{ color: palette.textPrimary }}>
                      {selectedBarber.nombre}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    playClick()
                    setStep('barber')
                  }}
                  className="font-editorial-mono px-3 py-1.5 rounded-xl text-[11px] font-medium uppercase shrink-0 cursor-pointer"
                  style={{ backgroundColor: palette.pillBg, color: accent }}
                >
                  Cambiar
                </button>
              </div>
            )}

            <div className="flex items-end justify-between gap-2">
              <div>
                <p className="font-editorial-mono text-[10px] font-medium uppercase tracking-[0.22em]" style={{ color: accent }}>
                  PASO 02 · SERVICIOS
                </p>
                <h2 className="font-editorial-display text-2xl font-black uppercase tracking-tight mt-0.5" style={{ color: palette.textPrimary }}>
                  Elige tus servicios
                </h2>
                <p className="text-xs mt-0.5" style={{ color: palette.textMuted }}>
                  Puedes seleccionar uno o varios servicios.
                </p>
              </div>
              {selectedServices.length > 0 && (
                <span
                  className="font-editorial-mono text-[11px] font-medium px-2.5 py-1 rounded-full shrink-0 border"
                  style={{
                    backgroundColor: palette.pillBg,
                    color: palette.textPrimary,
                    borderColor: palette.border,
                  }}
                >
                  {totalDurationMin} min
                </span>
              )}
            </div>

            {activeServices.length === 0 ? (
              <div
                className="p-6 rounded-2xl border text-center"
                style={{ backgroundColor: palette.surfaceBg, borderColor: palette.border }}
              >
                <p className="text-sm font-bold" style={{ color: palette.textPrimary }}>
                  No hay servicios activos en este momento.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {activeServices.map((srv, idx) => {
                  const selected = selectedServiceIds.includes(srv.id)
                  const hasPreview = Boolean(srv.imagenUrl)
                  const showAccordion =
                    hasPreview &&
                    selected &&
                    (lastSelectedServiceId === srv.id || selectedServiceIds.length === 1)

                  return (
                    <button
                      key={srv.id}
                      type="button"
                      onClick={() => handleToggleService(srv.id)}
                      style={{
                        animationDelay: `${Math.min(idx * 45, 280)}ms`,
                        ...(selected
                          ? {
                              backgroundColor: isLight ? '#FFFFFF' : 'rgba(255,255,255,0.06)',
                              borderColor: accent,
                              boxShadow: `0 0 0 1px ${accent}40, 0 10px 24px rgba(0,0,0,${isLight ? '0.07' : '0.35'})`,
                            }
                          : isLight
                          ? {
                              backgroundColor: '#FFFFFF',
                              borderColor: '#E4E4E7',
                            }
                          : {
                              backgroundColor: '#141417',
                              borderColor: 'rgba(255,255,255,0.09)',
                            }),
                      }}
                      className="w-full text-left p-4 rounded-2xl border transition-all duration-200 cursor-pointer active:scale-[0.99] anim-slot-enter"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className="mt-0.5 w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors"
                            style={
                              selected
                                ? { borderColor: accent, backgroundColor: accent }
                                : { borderColor: isLight ? '#A1A1AA' : '#52525B', backgroundColor: 'transparent' }
                            }
                          >
                            {selected && <Check className="w-3.5 h-3.5 stroke-[3]" style={{ color: '#09090B' }} />}
                          </div>
                          <div className="min-w-0">
                            <p className="font-editorial-display text-sm font-extrabold uppercase tracking-tight" style={{ color: palette.textPrimary }}>
                              {srv.nombre}
                            </p>
                            {srv.descripcion && (
                              <p className="text-xs mt-0.5 line-clamp-2" style={{ color: palette.textMuted }}>
                                {srv.descripcion}
                              </p>
                            )}
                            <p className="font-editorial-mono text-[11px] mt-1.5 flex items-center gap-1" style={{ color: palette.textMuted }}>
                              <Clock className="w-3 h-3" />
                              <span>{srv.duracionMin} min</span>
                            </p>
                          </div>
                        </div>

                        <span
                          className="font-editorial-mono text-sm font-medium shrink-0"
                          style={{ color: selected ? accent : isLight ? '#09090B' : '#FAFAFA' }}
                        >
                          {formatCOP(srv.precio)}
                        </span>
                      </div>

                      {hasPreview && (
                        <div
                          className={`grid transition-all duration-300 ease-out motion-reduce:transition-none ${
                            showAccordion
                              ? 'grid-rows-[1fr] opacity-100 mt-3'
                              : 'grid-rows-[0fr] opacity-0 mt-0'
                          }`}
                        >
                          <div className="overflow-hidden">
                            <div className="relative rounded-xl overflow-hidden border border-black/10 dark:border-white/10 h-32 bg-zinc-900">
                              {isVideoMediaUrl(srv.imagenUrl!) ? (
                                <video
                                  src={srv.imagenUrl!}
                                  autoPlay
                                  loop
                                  muted
                                  playsInline
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <img
                                  src={srv.imagenUrl!}
                                  alt={srv.nombre}
                                  className="w-full h-full object-cover"
                                />
                              )}
                              <span
                                className="font-editorial-mono absolute bottom-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-medium uppercase tracking-wider shadow"
                                style={{ backgroundColor: accent, color: '#09090B' }}
                              >
                                Vista previa · {srv.duracionMin} min
                              </span>
                            </div>
                          </div>
                        </div>
                      )}
                    </button>
                  )
                })}
              </div>
            )}

            {/* Botón inferior fijo */}
            <div
              className={`${
                isPreview
                  ? 'sticky bottom-0 -mx-3 px-3 pt-3 pb-2'
                  : 'fixed bottom-0 left-0 right-0 p-4'
              } z-20 bg-gradient-to-t ${stickyFade}`}
            >
              <div className="max-w-md mx-auto">
                <button
                  type="button"
                  disabled={selectedServices.length === 0}
                  onClick={handleStep2Continue}
                  className="font-editorial-display w-full min-h-[54px] rounded-2xl text-sm font-extrabold uppercase tracking-[0.06em] disabled:opacity-40 shadow-xl active:scale-[0.98] transition-all cursor-pointer"
                  style={{ backgroundColor: accent, color: '#09090B' }}
                >
                  {selectedServices.length > 0
                    ? `Continuar · ${serviceCountText} · ${formatCOP(totalPrice)} →`
                    : 'Selecciona al menos un servicio'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PASO 3: ¿CUÁNDO VIENES? */}
        {step === 'datetime' && (
          <div className="flex-1 flex flex-col gap-4 pb-24">
            <div className="w-full h-1 rounded-full overflow-hidden" style={{ backgroundColor: palette.progressTrack }}>
              <div className="h-full w-3/4 rounded-full transition-all" style={{ backgroundColor: accent }} />
            </div>

            <div
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl border"
              style={{ backgroundColor: palette.surfaceBg, borderColor: palette.border }}
            >
              <div className="min-w-0">
                <p className="font-editorial-display text-xs font-extrabold uppercase truncate" style={{ color: palette.textPrimary }}>
                  {selectedBarber?.nombre} · {servicesSummaryLabel}
                </p>
                <p className="font-editorial-mono text-[11px]" style={{ color: palette.textMuted }}>
                  {serviceCountText} · {totalDurationMin} min · {formatCOP(totalPrice)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  playClick()
                  setStep('service')
                }}
                className="font-editorial-mono px-3 py-1.5 rounded-xl text-[11px] font-medium uppercase shrink-0 cursor-pointer"
                style={{ backgroundColor: palette.pillBg, color: accent }}
              >
                Cambiar
              </button>
            </div>

            <div>
              <p className="font-editorial-mono text-[10px] font-medium uppercase tracking-[0.22em]" style={{ color: accent }}>
                PASO 03 · DISPONIBILIDAD
              </p>
              <h2 className="font-editorial-display text-2xl font-black uppercase tracking-tight mt-0.5" style={{ color: palette.textPrimary }}>
                ¿Cuándo vienes?
              </h2>
              <p className="font-editorial-mono text-[11px] mt-1" style={{ color: palette.textMuted }}>
                {selectedDayObj?.monthLabel}
                {config.horarioGeneral ? ` · ${config.horarioGeneral}` : ''}
              </p>
            </div>

            {/* Tira horizontal deslizable de días */}
            <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1 no-scrollbar">
              {days.map((d) => {
                const active = d.dateStr === selectedDate
                return (
                  <button
                    key={d.dateStr}
                    type="button"
                    onClick={() => {
                      playClick()
                      setSelectedDate(d.dateStr)
                      setSelectedTime('')
                    }}
                    className="min-w-[64px] h-[72px] rounded-2xl flex flex-col items-center justify-center border shrink-0 transition-all cursor-pointer active:scale-95"
                    style={
                      active
                        ? { backgroundColor: accent, color: '#09090B', borderColor: accent }
                        : isLight
                        ? { backgroundColor: '#FFFFFF', color: '#09090B', borderColor: '#E4E4E7' }
                        : {
                            backgroundColor: '#141417',
                            color: '#FAFAFA',
                            borderColor: 'rgba(255,255,255,0.09)',
                          }
                    }
                  >
                    <span className="font-editorial-mono text-[10px] uppercase tracking-wider opacity-75">
                      {d.dayShort}
                    </span>
                    <span className="font-editorial-mono text-xl font-medium leading-tight">
                      {d.dayNum}
                    </span>
                  </button>
                )
              })}
            </div>

            {/* Bloques de horarios MAÑANA / TARDE */}
            {loadingSlots ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2" style={{ color: palette.textMuted }}>
                <Loader2 className="w-6 h-6 animate-spin" style={{ color: accent }} />
                <span className="font-editorial-mono text-xs">Consultando disponibilidad...</span>
              </div>
            ) : slots.length === 0 ? (
              <div
                className="p-5 rounded-2xl border text-center space-y-2"
                style={{ backgroundColor: palette.surfaceBg, borderColor: palette.border }}
              >
                <AlertCircle className="w-6 h-6 mx-auto text-zinc-400" />
                <p className="text-xs font-bold" style={{ color: palette.textPrimary }}>
                  {slotsError || 'No hay horarios disponibles para este día.'}
                </p>
                <p className="text-[11px]" style={{ color: palette.textMuted }}>
                  Prueba seleccionando otra fecha en la tira superior.
                </p>
              </div>
            ) : (
              <div key={slotsAnimKey} className="space-y-4">
                {morningSlots.length > 0 && (
                  <div>
                    <p className="font-editorial-mono text-[10px] font-medium uppercase tracking-[0.22em] mb-2" style={{ color: palette.textMuted }}>
                      MAÑANA
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {morningSlots.map((slot, idx) => {
                        const isSelected = selectedTime === slot.time
                        return (
                          <button
                            key={slot.time}
                            type="button"
                            disabled={!slot.available}
                            onClick={() => {
                              playClick()
                              setSelectedTime(slot.time)
                            }}
                            style={{
                              animationDelay: `${Math.min(idx * 30, 260)}ms`,
                              ...(isSelected && slot.available
                                ? { backgroundColor: accent, color: '#09090B', borderColor: accent }
                                : slot.available
                                ? isLight
                                  ? { backgroundColor: '#FFFFFF', color: '#09090B', borderColor: '#E4E4E7' }
                                  : {
                                      backgroundColor: '#141417',
                                      color: '#FAFAFA',
                                      borderColor: 'rgba(255,255,255,0.1)',
                                    }
                                : {}),
                            }}
                            className={`font-editorial-mono min-h-[46px] rounded-xl text-xs font-medium border transition-all anim-slot-enter ${
                              !slot.available
                                ? isLight
                                  ? 'bg-zinc-100 border-zinc-200 text-zinc-400 line-through cursor-not-allowed'
                                  : 'bg-[#141417]/40 border-white/5 text-zinc-600 line-through cursor-not-allowed'
                                : 'cursor-pointer active:scale-95'
                            }`}
                          >
                            {slot.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                {afternoonSlots.length > 0 && (
                  <div>
                    <p className="font-editorial-mono text-[10px] font-medium uppercase tracking-[0.22em] mb-2" style={{ color: palette.textMuted }}>
                      TARDE
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {afternoonSlots.map((slot, idx) => {
                        const isSelected = selectedTime === slot.time
                        return (
                          <button
                            key={slot.time}
                            type="button"
                            disabled={!slot.available}
                            onClick={() => {
                              playClick()
                              setSelectedTime(slot.time)
                            }}
                            style={{
                              animationDelay: `${Math.min(idx * 30, 260)}ms`,
                              ...(isSelected && slot.available
                                ? { backgroundColor: accent, color: '#09090B', borderColor: accent }
                                : slot.available
                                ? isLight
                                  ? { backgroundColor: '#FFFFFF', color: '#09090B', borderColor: '#E4E4E7' }
                                  : {
                                      backgroundColor: '#141417',
                                      color: '#FAFAFA',
                                      borderColor: 'rgba(255,255,255,0.1)',
                                    }
                                : {}),
                            }}
                            className={`font-editorial-mono min-h-[46px] rounded-xl text-xs font-medium border transition-all anim-slot-enter ${
                              !slot.available
                                ? isLight
                                  ? 'bg-zinc-100 border-zinc-200 text-zinc-400 line-through cursor-not-allowed'
                                  : 'bg-[#141417]/40 border-white/5 text-zinc-600 line-through cursor-not-allowed'
                                : 'cursor-pointer active:scale-95'
                            }`}
                          >
                            {slot.label}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Resumen inferior + Continuar */}
            <div
              className={`${
                isPreview
                  ? 'sticky bottom-0 -mx-3 px-3 pt-3 pb-2'
                  : 'fixed bottom-0 left-0 right-0 p-4'
              } z-20 bg-gradient-to-t ${stickyFade}`}
            >
              <div className="max-w-md mx-auto">
                <button
                  type="button"
                  disabled={!selectedTime}
                  onClick={handleStep3Continue}
                  className="font-editorial-display w-full min-h-[54px] rounded-2xl text-sm font-extrabold uppercase tracking-[0.06em] disabled:opacity-40 shadow-xl active:scale-[0.98] transition-all cursor-pointer"
                  style={{ backgroundColor: accent, color: '#09090B' }}
                >
                  {selectedTime
                    ? `Continuar · ${selectedDayObj?.dayShort} ${formatTime12h(selectedTime)} →`
                    : 'Elige una hora disponible'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PASO 4: REVISA Y CONFIRMA */}
        {step === 'confirm' && (
          <form onSubmit={handleConfirmBooking} className="flex-1 flex flex-col gap-4 pb-6">
            <div className="w-full h-1 rounded-full overflow-hidden" style={{ backgroundColor: palette.progressTrack }}>
              <div className="h-full w-full rounded-full transition-all" style={{ backgroundColor: accent }} />
            </div>

            <div className="flex items-center justify-between">
              <div>
                <p className="font-editorial-mono text-[10px] font-medium uppercase tracking-[0.22em]" style={{ color: accent }}>
                  PASO 04 · CONFIRMACIÓN
                </p>
                <h2 className="font-editorial-display text-2xl font-black uppercase tracking-tight mt-0.5" style={{ color: palette.textPrimary }}>
                  Revisa y confirma
                </h2>
              </div>
              <button
                type="button"
                disabled={confirmPhase !== 'idle'}
                onClick={() => {
                  playClick()
                  setStep('datetime')
                }}
                className="font-editorial-mono px-3 py-1.5 rounded-xl text-[11px] font-medium uppercase disabled:opacity-40 cursor-pointer"
                style={{ backgroundColor: palette.pillBg, color: accent }}
              >
                Cambiar
              </button>
            </div>

            {/* Tarjeta resumen */}
            <div
              className={`p-4 rounded-3xl border space-y-3 transition-all duration-300 ${
                confirmPhase === 'confirmed'
                  ? 'border-emerald-400/60 shadow-[0_0_28px_rgba(16,185,129,0.25)] scale-[1.01]'
                  : ''
              }`}
              style={{
                backgroundColor: palette.surfaceBg,
                borderColor: confirmPhase === 'confirmed' ? undefined : palette.border,
              }}
            >
              <div className="flex items-center gap-3.5">
                <div className="w-16 h-20 rounded-2xl overflow-hidden bg-zinc-800 shrink-0 flex items-center justify-center border" style={{ borderColor: palette.border }}>
                  {selectedBarber?.avatarUrl ? (
                    <img
                      src={selectedBarber.avatarUrl}
                      alt={selectedBarber.nombre}
                      className="w-full h-full object-cover object-top"
                    />
                  ) : (
                    <User className="w-7 h-7 text-zinc-400" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-editorial-mono text-2xl font-medium uppercase leading-none" style={{ color: accent }}>
                    {formatTime12h(selectedTime)}
                  </p>
                  <p className="text-xs font-bold mt-1 capitalize" style={{ color: palette.textPrimary }}>
                    {selectedDayObj?.fullLabel}
                  </p>
                  <p className="font-editorial-display text-xs font-bold uppercase opacity-85 mt-1 break-words" style={{ color: palette.textPrimary }}>
                    {selectedBarber?.nombre}
                  </p>
                  <p className="font-editorial-mono text-[11px] mt-0.5" style={{ color: palette.textMuted }}>
                    Duración total: {totalDurationMin} min
                  </p>
                </div>
              </div>

              <div className="border-t border-dashed pt-2.5 space-y-1.5 font-editorial-mono" style={{ borderColor: palette.border }}>
                {selectedServices.map((s) => (
                  <div key={s.id} className="flex items-center justify-between text-xs">
                    <span className="truncate pr-2" style={{ color: palette.textMuted }}>
                      {s.nombre} ({s.duracionMin}m)
                    </span>
                    <span className="font-medium shrink-0" style={{ color: palette.textPrimary }}>{formatCOP(s.precio)}</span>
                  </div>
                ))}
                <div className="flex items-center justify-between text-sm font-medium pt-2 border-t border-dashed" style={{ borderColor: palette.border }}>
                  <span style={{ color: palette.textPrimary }}>TOTAL ({serviceCountText})</span>
                  <span style={{ color: accent }}>{formatCOP(totalPrice)}</span>
                </div>
              </div>
            </div>

            {/* Campos mínimos del cliente */}
            <div className="space-y-3">
              <div>
                <label className="font-editorial-mono block text-[10px] font-medium uppercase tracking-widest mb-1.5" style={{ color: palette.textMuted }}>
                  Tu Nombre *
                </label>
                <input
                  type="text"
                  required
                  disabled={confirmPhase !== 'idle'}
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Ej. Carlos Mendoza"
                  className="w-full min-h-[48px] px-4 rounded-2xl border text-sm font-medium outline-none disabled:opacity-60"
                  style={{
                    backgroundColor: palette.inputBg,
                    borderColor: palette.inputBorder,
                    color: palette.textPrimary,
                  }}
                />
              </div>

              <div>
                <label className="font-editorial-mono block text-[10px] font-medium uppercase tracking-widest mb-1.5" style={{ color: palette.textMuted }}>
                  Teléfono / WhatsApp *
                </label>
                <input
                  type="tel"
                  required
                  disabled={confirmPhase !== 'idle'}
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                  placeholder="Ej. 300 123 4567"
                  className="font-editorial-mono w-full min-h-[48px] px-4 rounded-2xl border text-sm font-medium outline-none disabled:opacity-60"
                  style={{
                    backgroundColor: palette.inputBg,
                    borderColor: palette.inputBorder,
                    color: palette.textPrimary,
                  }}
                />
              </div>
            </div>

            <p className="text-xs text-center" style={{ color: palette.textMuted }}>
              Si necesitas moverla, escríbenos por WhatsApp.
            </p>

            {submitError && (
              <div className="p-3 rounded-2xl bg-red-500/15 border border-red-500/30 text-xs font-semibold text-red-500 text-center">
                {submitError}
              </div>
            )}

            {/* Botón con relleno progresivo */}
            <button
              type="submit"
              disabled={confirmPhase !== 'idle'}
              className="font-editorial-display relative mt-auto w-full min-h-[54px] rounded-2xl overflow-hidden text-sm font-extrabold uppercase tracking-[0.08em] shadow-xl active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2"
              style={{
                backgroundColor: confirmPhase === 'confirmed' ? '#10B981' : accent,
                color: '#09090B',
              }}
            >
              {confirmPhase === 'submitting' && (
                <span
                  className="absolute inset-y-0 left-0 bg-white/25 transition-all duration-500"
                  style={{ width: '75%' }}
                />
              )}
              {confirmPhase === 'confirmed' && (
                <span
                  className="absolute inset-y-0 left-0 bg-emerald-400/30 transition-all duration-300"
                  style={{ width: '100%' }}
                />
              )}

              <span className="relative z-10 flex items-center gap-2">
                {confirmPhase === 'submitting' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Confirmando...</span>
                  </>
                ) : confirmPhase === 'confirmed' ? (
                  <>
                    <Check className="w-4 h-4 stroke-[3]" />
                    <span>
                      {isPendingTicket ? '¡Solicitud registrada!' : '¡Confirmada!'}
                    </span>
                  </>
                ) : (
                  <span>Confirmar cita →</span>
                )}
              </span>
            </button>
          </form>
        )}

        {/* TICKET FINAL ESTILO RECIBO IMPRESO */}
        {step === 'ticket' && (
          <div className="flex-1 flex flex-col justify-center gap-5 py-4 text-center">
            <div
              className="w-16 h-16 rounded-full mx-auto flex items-center justify-center shadow-xl"
              style={{ backgroundColor: accent, color: '#09090B' }}
            >
              <Check className="w-8 h-8 stroke-[3]" style={{ color: '#09090B' }} />
            </div>

            <div>
              <h2 className="font-editorial-display text-3xl font-black uppercase tracking-tight" style={{ color: palette.textPrimary }}>
                ¡LISTO, {(clientName.trim().split(' ')[0] || 'AMIGO').toUpperCase()}!
              </h2>
              <p className="font-editorial-serif text-xl mt-1" style={{ color: palette.textMuted }}>
                {isPendingTicket
                  ? 'Tu solicitud quedó registrada (por confirmar)'
                  : 'Tu cita quedó agendada.'}
              </p>
            </div>

            {/* Ticket final adaptado 100% al tema Claro / Oscuro */}
            <div
              className="rounded-[24px] p-5 text-left space-y-3.5 anim-receipt-print border"
              style={{
                backgroundColor: palette.surfaceBg,
                color: palette.textPrimary,
                borderColor: palette.border,
                boxShadow: isLight
                  ? '0 16px 40px rgba(0,0,0,0.08)'
                  : '0 24px 60px rgba(0,0,0,0.55)',
              }}
            >
              <div
                className="flex items-center justify-between border-b border-dashed pb-3"
                style={{ borderColor: palette.border }}
              >
                <div>
                  <p
                    className="font-editorial-display text-xs font-black uppercase tracking-[0.12em]"
                    style={{ color: palette.textPrimary }}
                  >
                    {config.nombre}
                  </p>
                  <p
                    className="font-editorial-mono text-[10px] uppercase"
                    style={{ color: palette.textMuted }}
                  >
                    {isPendingTicket ? 'COMPROBANTE · POR CONFIRMAR' : 'TICKET CONFIRMADO'}
                  </p>
                </div>
                {createdCita?.reservationCode && (
                  <span
                    className="font-editorial-mono text-[11px] font-medium px-2 py-0.5 rounded-md border"
                    style={{
                      backgroundColor: palette.pillBg,
                      borderColor: palette.border,
                      color: palette.textPrimary,
                    }}
                  >
                    #{createdCita.reservationCode}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3">
                <div
                  className="w-12 h-16 rounded-xl overflow-hidden shrink-0 flex items-center justify-center border"
                  style={{
                    backgroundColor: palette.surfaceAltBg,
                    borderColor: palette.border,
                  }}
                >
                  {selectedBarber?.avatarUrl ? (
                    <img
                      src={selectedBarber.avatarUrl}
                      alt={selectedBarber.nombre}
                      className="w-full h-full object-cover object-top"
                    />
                  ) : (
                    <User className="w-5 h-5" style={{ color: palette.textMuted }} />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className="font-editorial-mono text-2xl font-medium uppercase leading-none"
                    style={{ color: accent }}
                  >
                    {formatTime12h(selectedTime)}
                  </p>
                  <p
                    className="text-xs font-bold mt-1 capitalize"
                    style={{ color: palette.textPrimary }}
                  >
                    {selectedDayObj?.fullLabel}
                  </p>
                  <p
                    className="font-editorial-display text-xs font-extrabold uppercase break-words"
                    style={{ color: palette.textMuted }}
                  >
                    {selectedBarber?.nombre}
                  </p>
                </div>
              </div>

              <div
                className="border-t border-dashed pt-3 space-y-1.5 font-editorial-mono"
                style={{ borderColor: palette.border }}
              >
                {selectedServices.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between text-xs"
                    style={{ color: palette.textMuted }}
                  >
                    <span className="truncate pr-2">
                      {s.nombre} ({s.duracionMin}m)
                    </span>
                    <span className="font-medium shrink-0" style={{ color: palette.textPrimary }}>
                      {formatCOP(s.precio)}
                    </span>
                  </div>
                ))}
                <div
                  className="flex items-center justify-between text-sm font-medium pt-2 border-t border-dashed"
                  style={{ borderColor: palette.border, color: palette.textPrimary }}
                >
                  <span>TOTAL · {totalDurationMin} MIN</span>
                  <span style={{ color: accent }}>{formatCOP(totalPrice)}</span>
                </div>
              </div>

              {(config.direccion || config.ciudad) && (
                <a
                  href={mapsDestination}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 p-3 rounded-xl border transition-colors"
                  style={{
                    backgroundColor: palette.surfaceAltBg,
                    borderColor: palette.border,
                    color: palette.textPrimary,
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <MapPin className="w-4 h-4 shrink-0" style={{ color: accent }} />
                    <span className="text-xs font-semibold truncate" style={{ color: palette.textPrimary }}>
                      {config.direccion || config.ciudad}
                    </span>
                  </div>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" style={{ color: palette.textMuted }} />
                </a>
              )}
            </div>

            <div className="space-y-2.5">
              {ticketWhatsappUrl && (
                <a
                  href={ticketWhatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-editorial-display w-full min-h-[54px] rounded-2xl text-sm font-extrabold uppercase tracking-[0.08em] shadow-xl flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
                  style={{ backgroundColor: accent, color: '#09090B' }}
                >
                  <MessageCircle className="w-4 h-4" style={{ color: '#09090B' }} />
                  <span>Confirmar por WhatsApp</span>
                </a>
              )}

              <button
                type="button"
                onClick={() => {
                  playClick()
                  setSelectedTime('')
                  setCreatedCita(null)
                  setStep('barber')
                }}
                className="font-editorial-mono w-full py-3 text-xs font-medium uppercase tracking-wider hover:opacity-100 cursor-pointer"
                style={{ color: palette.textMuted }}
              >
                Agendar otra cita
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Modal rápido de ubicación y horario */}
      {showLocationModal && (
        <div
          onClick={() => setShowLocationModal(false)}
          className={`${overlayPos} inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-4`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl border p-5 space-y-4 shadow-2xl"
            style={{
              backgroundColor: palette.surfaceBg,
              borderColor: palette.border,
              color: palette.textPrimary,
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-editorial-mono text-[10px] font-medium uppercase tracking-[0.2em]" style={{ color: accent }}>
                  UBICACIÓN Y HORARIO
                </p>
                <h3 className="font-editorial-display text-lg font-black uppercase mt-0.5 break-words" style={{ color: palette.textPrimary }}>
                  {config.nombre}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowLocationModal(false)}
                className="w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer shrink-0"
                style={{ backgroundColor: palette.pillBg, color: palette.textMuted }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              <div
                className="p-3 rounded-2xl border flex items-start gap-2.5"
                style={{ backgroundColor: palette.surfaceAltBg, borderColor: palette.border }}
              >
                <MapPin className="w-4 h-4 shrink-0 mt-0.5" style={{ color: accent }} />
                <div>
                  <p className="font-bold" style={{ color: palette.textPrimary }}>Dirección</p>
                  <p className="mt-0.5" style={{ color: palette.textMuted }}>
                    {config.direccion || config.ciudad || 'Dirección no especificada'}
                  </p>
                </div>
              </div>

              <div
                className="p-3 rounded-2xl border flex items-start gap-2.5"
                style={{ backgroundColor: palette.surfaceAltBg, borderColor: palette.border }}
              >
                <Calendar className="w-4 h-4 shrink-0 mt-0.5" style={{ color: accent }} />
                <div>
                  <p className="font-bold" style={{ color: palette.textPrimary }}>Horario de atención</p>
                  <p className="mt-0.5" style={{ color: palette.textMuted }}>
                    {config.horarioGeneral || 'Lunes a sábado, 9:00 a. m. – 7:00 p. m.'}
                  </p>
                </div>
              </div>
            </div>

            <a
              href={mapsDestination}
              target="_blank"
              rel="noopener noreferrer"
              className="font-editorial-display w-full min-h-[48px] rounded-2xl text-xs font-extrabold uppercase tracking-[0.08em] flex items-center justify-center gap-2"
              style={{ backgroundColor: accent, color: '#09090B' }}
            >
              <span>Abrir en Google Maps</span>
              <ExternalLink className="w-4 h-4" />
            </a>
          </div>
        </div>
      )}
    </div>
  )
}
