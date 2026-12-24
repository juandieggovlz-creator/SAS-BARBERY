'use client'

import React, { useState, useEffect, useMemo, useRef } from 'react'
import {
  MapPin,
  Volume2,
  VolumeX,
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

  // Barrido de pantalla completa legible (1.35s sostenido, entrada y salida suaves; respeta prefers-reduced-motion)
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
    const exitDurationMs = 240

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

  return (
    <div
      className="relative min-h-[100dvh] w-full bg-[#09090B] text-white flex flex-col overflow-x-hidden select-none"
      style={{
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      {/* Keyframes locales ligeros (solo transform & opacity, con soporte prefers-reduced-motion) */}
      <style jsx>{`
        @keyframes barberFadeScale {
          from {
            opacity: 0.45;
            transform: scale(0.97);
          }
          to {
            opacity: 1;
            transform: scale(1);
          }
        }
        @keyframes slotPopIn {
          from {
            opacity: 0;
            transform: translateY(6px) scale(0.97);
          }
          to {
            opacity: 1;
            transform: translateY(0) scale(1);
          }
        }
        @keyframes sweepSlideIn {
          from {
            opacity: 0;
            transform: scale(1.04);
          }
          to {
            opacity: 1;
            transform: scale(1);
          }
        }
        @keyframes sweepSlideOut {
          from {
            opacity: 1;
            transform: scale(1);
          }
          to {
            opacity: 0;
            transform: scale(0.98);
          }
        }
        .anim-barber-enter {
          animation: barberFadeScale 260ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .anim-slot-enter {
          animation: slotPopIn 240ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .anim-sweep-enter {
          animation: sweepSlideIn 240ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .anim-sweep-exit {
          animation: sweepSlideOut 240ms ease-in both;
        }
        @media (prefers-reduced-motion: reduce) {
          .anim-barber-enter,
          .anim-slot-enter,
          .anim-sweep-enter,
          .anim-sweep-exit {
            animation: none !important;
          }
        }
      `}</style>

      {/* Barrido de transición en el color de marca (1.25s - 1.4s sostenido) */}
      {sweepBanner && (
        <div
          className={`fixed inset-0 z-50 flex flex-col items-center justify-center px-6 text-center ${
            sweepClosing ? 'anim-sweep-exit' : 'anim-sweep-enter'
          }`}
          style={{ backgroundColor: accent }}
        >
          <p className="text-3xl sm:text-4xl font-black italic uppercase tracking-tight text-zinc-950 drop-shadow-sm break-words max-w-sm">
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
          className="fixed inset-0 z-40 bg-[#09090B] flex flex-col items-center justify-center px-6 text-center cursor-pointer anim-barber-enter"
        >
          <div
            className="w-20 h-20 rounded-3xl flex items-center justify-center mb-5 shadow-2xl border border-white/10 overflow-hidden"
            style={{ backgroundColor: config.logoUrl ? '#18181B' : accent }}
          >
            {config.logoUrl ? (
              <img src={config.logoUrl} alt={config.nombre} className="w-full h-full object-cover" />
            ) : (
              <Scissors className="w-9 h-9 text-zinc-950" />
            )}
          </div>
          <h1 className="text-2xl sm:text-3xl font-black italic uppercase tracking-tight text-white break-words max-w-xs">
            {config.nombre}
          </h1>
          <p
            className="mt-2 text-xs font-black uppercase tracking-[0.2em] break-words max-w-xs"
            style={{ color: accent }}
          >
            {config.nombre.toUpperCase()} · {(config.ciudad || 'COLOMBIA').toUpperCase()}
          </p>
          <button
            type="button"
            className="mt-10 px-7 py-3.5 rounded-full text-xs font-black uppercase tracking-widest text-zinc-950 shadow-lg active:scale-95 transition-transform"
            style={{ backgroundColor: accent }}
          >
            Reservar cita →
          </button>
        </div>
      )}

      {/* Barra superior fija minimalista */}
      <header className="sticky top-0 z-30 bg-[#09090B]/90 backdrop-blur-md border-b border-white/10 px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 overflow-hidden border border-white/10"
            style={{ backgroundColor: config.logoUrl ? '#18181B' : accent }}
          >
            {config.logoUrl ? (
              <img src={config.logoUrl} alt={config.nombre} className="w-full h-full object-cover" />
            ) : (
              <Scissors className="w-4 h-4 text-zinc-950" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-black italic uppercase tracking-tight leading-tight text-white break-words line-clamp-2">
              {config.nombre}
            </p>
            {config.ciudad && (
              <p className="text-[10px] font-semibold text-zinc-400 truncate uppercase tracking-wider">
                {config.ciudad}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {stepNumber && (
            <span className="px-2.5 py-1 rounded-full text-[11px] font-black tracking-wider bg-white/10 text-white">
              {stepNumber}/4
            </span>
          )}

          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Activar sonido' : 'Silenciar sonido'}
            className="w-11 h-11 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center text-zinc-300 active:scale-95 transition-all cursor-pointer"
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
            className="w-11 h-11 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center active:scale-95 transition-all cursor-pointer"
            style={{ color: accent }}
          >
            <MapPin className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Contenido principal */}
      <main className="flex-1 flex flex-col max-w-md w-full mx-auto px-4 py-4">
        {/* PASO 1: ELIGE TU BARBERO */}
        {step === 'barber' && (
          <div className="flex-1 flex flex-col justify-between gap-4">
            <div>
              <p
                className="text-[11px] font-black uppercase tracking-[0.2em]"
                style={{ color: accent }}
              >
                PASO 1 DE 4
              </p>
              <h2 className="text-2xl font-black italic uppercase tracking-tight mt-0.5">
                Elige tu barbero
              </h2>
            </div>

            {activeBarbers.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-6 rounded-3xl bg-zinc-900/70 border border-white/10">
                <User className="w-10 h-10 text-zinc-500 mb-3" />
                <p className="text-sm font-bold text-white">Sin barberos disponibles</p>
                <p className="text-xs text-zinc-400 mt-1">
                  Este establecimiento aún está configurando su equipo.
                </p>
              </div>
            ) : (
              <>
                {/* Vista protagonista del barbero con swipe + escala suave */}
                <div
                  key={selectedBarber?.id || barberIndex}
                  className="relative flex-1 min-h-[340px] max-h-[460px] rounded-3xl overflow-hidden border border-white/10 bg-zinc-900 shadow-2xl anim-barber-enter"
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
                      className={`w-full h-full object-cover object-top transition-transform duration-200 ${
                        barberConfirming ? 'scale-105 brightness-110' : 'scale-100'
                      }`}
                    />
                  ) : (
                    <div
                      className={`w-full h-full flex flex-col items-center justify-center px-6 pb-16 text-center bg-gradient-to-b from-zinc-800 to-zinc-950 transition-transform duration-200 ${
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
                        className="font-black italic uppercase tracking-tight leading-tight break-words max-w-full"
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

                  {/* Gradiente oscuro inferior */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black via-black/35 to-transparent pointer-events-none" />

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
                        className="absolute left-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/50 backdrop-blur border border-white/15 flex items-center justify-center text-white active:scale-95 cursor-pointer z-10"
                      >
                        <ChevronLeft className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleSelectBarber((barberIndex + 1) % activeBarbers.length)
                        }
                        aria-label="Siguiente barbero"
                        className="absolute right-3 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full bg-black/50 backdrop-blur border border-white/15 flex items-center justify-center text-white active:scale-95 cursor-pointer z-10"
                      >
                        <ChevronRight className="w-5 h-5" />
                      </button>
                    </>
                  )}

                  {/* Nombre completo y especialidad */}
                  <div className="absolute bottom-4 left-4 right-4">
                    <span
                      className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-widest text-zinc-950 mb-2"
                      style={{ backgroundColor: accent }}
                    >
                      {selectedBarber?.especialidad || 'Barbero Profesional'}
                    </span>
                    <h3
                      className="font-black italic uppercase tracking-tight leading-tight text-white break-words"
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

                {/* Selector rápido numérico 1, 2, 3... */}
                {activeBarbers.length > 1 && (
                  <div className="flex items-center justify-center gap-2 py-1 flex-wrap">
                    {activeBarbers.map((b, idx) => {
                      const active = idx === barberIndex
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => handleSelectBarber(idx)}
                          className="min-w-[44px] h-11 px-3 rounded-xl text-xs font-black transition-all cursor-pointer active:scale-95 border"
                          style={
                            active
                              ? {
                                  backgroundColor: accent,
                                  color: '#09090B',
                                  borderColor: accent,
                                }
                              : {
                                  backgroundColor: 'rgba(255,255,255,0.06)',
                                  color: '#A1A1AA',
                                  borderColor: 'rgba(255,255,255,0.1)',
                                }
                          }
                        >
                          {idx + 1}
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
                    className="w-full min-h-[54px] rounded-2xl text-sm font-black italic uppercase tracking-wider text-zinc-950 shadow-xl active:scale-[0.98] transition-transform cursor-pointer"
                    style={{ backgroundColor: accent }}
                  >
                    Agendar cita →
                  </button>

                  {helpWhatsappUrl && (
                    <a
                      href={helpWhatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-zinc-400 hover:text-white transition-colors"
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

        {/* PASO 2: ELIGE TUS SERVICIOS (selección múltiple + acordeón en último seleccionado) */}
        {step === 'service' && (
          <div className="flex-1 flex flex-col gap-4 pb-28">
            <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full w-2/4 rounded-full transition-all" style={{ backgroundColor: accent }} />
            </div>

            {selectedBarber && (
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-zinc-900 border border-white/10">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl overflow-hidden bg-zinc-800 shrink-0 flex items-center justify-center">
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
                    <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                      Barbero
                    </p>
                    <p className="text-xs font-black uppercase break-words">{selectedBarber.nombre}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    playClick()
                    setStep('barber')
                  }}
                  className="px-3 py-1.5 rounded-xl text-[11px] font-black uppercase bg-white/10 hover:bg-white/15 shrink-0 cursor-pointer"
                  style={{ color: accent }}
                >
                  Cambiar
                </button>
              </div>
            )}

            <div className="flex items-end justify-between gap-2">
              <div>
                <p className="text-[11px] font-black uppercase tracking-[0.2em]" style={{ color: accent }}>
                  PASO 2 DE 4
                </p>
                <h2 className="text-2xl font-black italic uppercase tracking-tight mt-0.5">
                  Elige tus servicios
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Puedes seleccionar uno o varios servicios.
                </p>
              </div>
              {selectedServices.length > 0 && (
                <span className="text-[11px] font-bold text-zinc-300 bg-white/10 px-2.5 py-1 rounded-full shrink-0">
                  {totalDurationMin} min
                </span>
              )}
            </div>

            {activeServices.length === 0 ? (
              <div className="p-6 rounded-2xl bg-zinc-900 border border-white/10 text-center">
                <p className="text-sm font-bold">No hay servicios activos en este momento.</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {activeServices.map((srv) => {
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
                      className="w-full text-left p-4 rounded-2xl border transition-all duration-200 cursor-pointer active:scale-[0.99]"
                      style={
                        selected
                          ? {
                              backgroundColor: 'rgba(255,255,255,0.08)',
                              borderColor: accent,
                            }
                          : {
                              backgroundColor: '#121216',
                              borderColor: 'rgba(255,255,255,0.08)',
                            }
                      }
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className="mt-0.5 w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors"
                            style={
                              selected
                                ? { borderColor: accent, backgroundColor: accent }
                                : { borderColor: '#52525B', backgroundColor: 'transparent' }
                            }
                          >
                            {selected && <Check className="w-3.5 h-3.5 text-zinc-950 stroke-[3]" />}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-black uppercase tracking-tight text-white">
                              {srv.nombre}
                            </p>
                            {srv.descripcion && (
                              <p className="text-xs text-zinc-400 mt-0.5 line-clamp-2">
                                {srv.descripcion}
                              </p>
                            )}
                            <p className="text-[11px] font-bold text-zinc-400 mt-1.5 flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              <span>{srv.duracionMin} min</span>
                            </p>
                          </div>
                        </div>

                        <span
                          className="text-sm font-black shrink-0"
                          style={{ color: selected ? accent : '#FFFFFF' }}
                        >
                          {formatCOP(srv.precio)}
                        </span>
                      </div>

                      {/* Acordeón animado para el último servicio seleccionado */}
                      {hasPreview && (
                        <div
                          className={`grid transition-all duration-300 ease-out motion-reduce:transition-none ${
                            showAccordion
                              ? 'grid-rows-[1fr] opacity-100 mt-3'
                              : 'grid-rows-[0fr] opacity-0 mt-0'
                          }`}
                        >
                          <div className="overflow-hidden">
                            <div className="relative rounded-xl overflow-hidden border border-white/10 h-32 bg-zinc-900">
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
                                className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider text-zinc-950 shadow"
                                style={{ backgroundColor: accent }}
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

            {/* Botón inferior fijo dinámico con conteo + total */}
            <div className="fixed bottom-0 left-0 right-0 z-20 p-4 bg-gradient-to-t from-[#09090B] via-[#09090B] to-transparent">
              <div className="max-w-md mx-auto">
                <button
                  type="button"
                  disabled={selectedServices.length === 0}
                  onClick={handleStep2Continue}
                  className="w-full min-h-[54px] rounded-2xl text-sm font-black italic uppercase tracking-wider text-zinc-950 disabled:opacity-40 shadow-xl active:scale-[0.98] transition-all cursor-pointer"
                  style={{ backgroundColor: accent }}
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
            <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full w-3/4 rounded-full transition-all" style={{ backgroundColor: accent }} />
            </div>

            <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-zinc-900 border border-white/10">
              <div className="min-w-0">
                <p className="text-xs font-black uppercase truncate">
                  {selectedBarber?.nombre} · {servicesSummaryLabel}
                </p>
                <p className="text-[11px] text-zinc-400">
                  {serviceCountText} · {totalDurationMin} min · {formatCOP(totalPrice)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  playClick()
                  setStep('service')
                }}
                className="px-3 py-1.5 rounded-xl text-[11px] font-black uppercase bg-white/10 shrink-0 cursor-pointer"
                style={{ color: accent }}
              >
                Cambiar
              </button>
            </div>

            <div>
              <p className="text-[11px] font-black uppercase tracking-[0.2em]" style={{ color: accent }}>
                PASO 3 DE 4
              </p>
              <h2 className="text-2xl font-black italic uppercase tracking-tight mt-0.5">
                ¿Cuándo vienes?
              </h2>
              <p className="text-xs text-zinc-400 mt-1">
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
                        : {
                            backgroundColor: '#121216',
                            color: '#FFFFFF',
                            borderColor: 'rgba(255,255,255,0.08)',
                          }
                    }
                  >
                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-80">
                      {d.dayShort}
                    </span>
                    <span className="text-xl font-black leading-tight">{d.dayNum}</span>
                  </button>
                )
              })}
            </div>

            {/* Bloques de horarios MAÑANA / TARDE escalonados */}
            {loadingSlots ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-zinc-400">
                <Loader2 className="w-6 h-6 animate-spin" style={{ color: accent }} />
                <span className="text-xs font-semibold">Consultando disponibilidad...</span>
              </div>
            ) : slots.length === 0 ? (
              <div className="p-5 rounded-2xl bg-zinc-900 border border-white/10 text-center space-y-2">
                <AlertCircle className="w-6 h-6 mx-auto text-zinc-400" />
                <p className="text-xs font-bold text-white">
                  {slotsError || 'No hay horarios disponibles para este día.'}
                </p>
                <p className="text-[11px] text-zinc-400">
                  Prueba seleccionando otra fecha en la tira superior.
                </p>
              </div>
            ) : (
              <div key={slotsAnimKey} className="space-y-4">
                {morningSlots.length > 0 && (
                  <div>
                    <p className="text-[11px] font-black uppercase tracking-[0.2em] text-zinc-400 mb-2">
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
                              animationDelay: `${Math.min(idx * 24, 240)}ms`,
                              ...(isSelected && slot.available
                                ? { backgroundColor: accent, color: '#09090B', borderColor: accent }
                                : slot.available
                                ? {
                                    backgroundColor: '#121216',
                                    color: '#FFFFFF',
                                    borderColor: 'rgba(255,255,255,0.1)',
                                  }
                                : {}),
                            }}
                            className={`min-h-[46px] rounded-xl text-xs font-black border transition-all anim-slot-enter ${
                              !slot.available
                                ? 'bg-zinc-900/40 border-white/5 text-zinc-600 line-through cursor-not-allowed'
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
                    <p className="text-[11px] font-black uppercase tracking-[0.2em] text-zinc-400 mb-2">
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
                              animationDelay: `${Math.min(idx * 24, 240)}ms`,
                              ...(isSelected && slot.available
                                ? { backgroundColor: accent, color: '#09090B', borderColor: accent }
                                : slot.available
                                ? {
                                    backgroundColor: '#121216',
                                    color: '#FFFFFF',
                                    borderColor: 'rgba(255,255,255,0.1)',
                                  }
                                : {}),
                            }}
                            className={`min-h-[46px] rounded-xl text-xs font-black border transition-all anim-slot-enter ${
                              !slot.available
                                ? 'bg-zinc-900/40 border-white/5 text-zinc-600 line-through cursor-not-allowed'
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
            <div className="fixed bottom-0 left-0 right-0 z-20 p-4 bg-gradient-to-t from-[#09090B] via-[#09090B] to-transparent">
              <div className="max-w-md mx-auto">
                <button
                  type="button"
                  disabled={!selectedTime}
                  onClick={handleStep3Continue}
                  className="w-full min-h-[54px] rounded-2xl text-sm font-black italic uppercase tracking-wider text-zinc-950 disabled:opacity-40 shadow-xl active:scale-[0.98] transition-all cursor-pointer"
                  style={{ backgroundColor: accent }}
                >
                  {selectedTime
                    ? `Continuar · ${selectedDayObj?.dayShort} ${formatTime12h(selectedTime)} →`
                    : 'Elige una hora disponible'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PASO 4: REVISA Y CONFIRMA (con botón de relleno progresivo) */}
        {step === 'confirm' && (
          <form onSubmit={handleConfirmBooking} className="flex-1 flex flex-col gap-4 pb-6">
            <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full w-full rounded-full transition-all" style={{ backgroundColor: accent }} />
            </div>

            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-black uppercase tracking-[0.2em]" style={{ color: accent }}>
                  PASO 4 DE 4
                </p>
                <h2 className="text-2xl font-black italic uppercase tracking-tight mt-0.5">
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
                className="px-3 py-1.5 rounded-xl text-[11px] font-black uppercase bg-white/10 disabled:opacity-40 cursor-pointer"
                style={{ color: accent }}
              >
                Cambiar
              </button>
            </div>

            {/* Tarjeta resumen con todos los servicios seleccionados */}
            <div
              className={`p-4 rounded-3xl bg-zinc-900 border space-y-3 transition-all duration-300 ${
                confirmPhase === 'confirmed'
                  ? 'border-emerald-400/60 shadow-[0_0_28px_rgba(16,185,129,0.25)] scale-[1.01]'
                  : 'border-white/10'
              }`}
            >
              <div className="flex items-center gap-3.5">
                <div className="w-16 h-20 rounded-2xl overflow-hidden bg-zinc-800 shrink-0 flex items-center justify-center">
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
                  <p className="text-2xl font-black italic uppercase leading-none" style={{ color: accent }}>
                    {formatTime12h(selectedTime)}
                  </p>
                  <p className="text-xs font-bold text-white mt-1 capitalize">
                    {selectedDayObj?.fullLabel}
                  </p>
                  <p className="text-xs text-zinc-300 font-semibold mt-1 break-words">
                    {selectedBarber?.nombre}
                  </p>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    Duración total: {totalDurationMin} min
                  </p>
                </div>
              </div>

              <div className="border-t border-white/10 pt-2.5 space-y-1.5">
                {selectedServices.map((s) => (
                  <div key={s.id} className="flex items-center justify-between text-xs">
                    <span className="text-zinc-300 truncate pr-2">
                      {s.nombre} ({s.duracionMin} min)
                    </span>
                    <span className="font-bold text-white shrink-0">{formatCOP(s.precio)}</span>
                  </div>
                ))}
                <div className="flex items-center justify-between text-sm font-black pt-1.5 border-t border-white/10">
                  <span className="text-zinc-200">Total ({serviceCountText})</span>
                  <span style={{ color: accent }}>{formatCOP(totalPrice)}</span>
                </div>
              </div>
            </div>

            {/* Campos mínimos del cliente */}
            <div className="space-y-3">
              <div>
                <label className="block text-[10px] font-black uppercase tracking-widest text-zinc-400 mb-1.5">
                  Tu Nombre *
                </label>
                <input
                  type="text"
                  required
                  disabled={confirmPhase !== 'idle'}
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="Ej. Carlos Mendoza"
                  className="w-full min-h-[48px] px-4 rounded-2xl bg-zinc-900 border border-white/15 text-sm font-semibold text-white placeholder:text-zinc-500 outline-none focus:border-white/50 disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block text-[10px] font-black uppercase tracking-widest text-zinc-400 mb-1.5">
                  Teléfono / WhatsApp *
                </label>
                <input
                  type="tel"
                  required
                  disabled={confirmPhase !== 'idle'}
                  value={clientPhone}
                  onChange={(e) => setClientPhone(e.target.value)}
                  placeholder="Ej. 300 123 4567"
                  className="w-full min-h-[48px] px-4 rounded-2xl bg-zinc-900 border border-white/15 text-sm font-semibold text-white placeholder:text-zinc-500 outline-none focus:border-white/50 disabled:opacity-60"
                />
              </div>
            </div>

            <p className="text-xs text-zinc-400 text-center">
              Si necesitas moverla, escríbenos por WhatsApp.
            </p>

            {submitError && (
              <div className="p-3 rounded-2xl bg-red-500/15 border border-red-500/30 text-xs font-semibold text-red-300 text-center">
                {submitError}
              </div>
            )}

            {/* Botón con relleno progresivo: Confirmando... → ✓ ¡Confirmada! */}
            <button
              type="submit"
              disabled={confirmPhase !== 'idle'}
              className="relative mt-auto w-full min-h-[54px] rounded-2xl overflow-hidden text-sm font-black italic uppercase tracking-wider text-zinc-950 shadow-xl active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2"
              style={{
                backgroundColor: confirmPhase === 'confirmed' ? '#10B981' : accent,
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

        {/* TICKET FINAL DE CONFIRMACIÓN */}
        {step === 'ticket' && (
          <div className="flex-1 flex flex-col justify-center gap-5 py-4 text-center anim-barber-enter">
            <div
              className="w-16 h-16 rounded-full mx-auto flex items-center justify-center shadow-xl"
              style={{ backgroundColor: accent }}
            >
              <Check className="w-8 h-8 text-zinc-950 stroke-[3]" />
            </div>

            <div>
              <h2 className="text-3xl font-black italic uppercase tracking-tight">
                ¡LISTO, {(clientName.trim().split(' ')[0] || 'AMIGO').toUpperCase()}!
              </h2>
              <p className="text-sm font-bold text-zinc-200 mt-1">
                {isPendingTicket
                  ? 'Tu solicitud quedó registrada (por confirmar)'
                  : 'Tu cita quedó agendada'}
              </p>
              {createdCita?.reservationCode && (
                <p className="text-xs font-bold text-zinc-400 mt-1 uppercase tracking-widest">
                  Código: {createdCita.reservationCode}
                </p>
              )}
            </div>

            <div className="p-4 rounded-3xl bg-zinc-900 border border-white/10 text-left space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-12 h-14 rounded-xl overflow-hidden bg-zinc-800 shrink-0 flex items-center justify-center">
                  {selectedBarber?.avatarUrl ? (
                    <img
                      src={selectedBarber.avatarUrl}
                      alt={selectedBarber.nombre}
                      className="w-full h-full object-cover object-top"
                    />
                  ) : (
                    <User className="w-5 h-5 text-zinc-400" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xl font-black italic uppercase leading-none" style={{ color: accent }}>
                    {formatTime12h(selectedTime)}
                  </p>
                  <p className="text-xs font-bold text-white mt-1 capitalize">
                    {selectedDayObj?.fullLabel}
                  </p>
                  <p className="text-xs text-zinc-300 font-semibold break-words">
                    {selectedBarber?.nombre}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-sm font-black text-white block">
                    {formatCOP(totalPrice)}
                  </span>
                  <span className="text-[10px] text-zinc-400 font-semibold">
                    {totalDurationMin} min
                  </span>
                </div>
              </div>

              <div className="border-t border-white/10 pt-2 space-y-1">
                {selectedServices.map((s) => (
                  <div key={s.id} className="flex items-center justify-between text-xs text-zinc-300">
                    <span className="truncate pr-2">• {s.nombre}</span>
                    <span className="font-semibold shrink-0">{formatCOP(s.precio)}</span>
                  </div>
                ))}
              </div>

              {(config.direccion || config.ciudad) && (
                <a
                  href={mapsDestination}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <MapPin className="w-4 h-4 shrink-0" style={{ color: accent }} />
                    <span className="text-xs font-semibold text-zinc-200 truncate">
                      {config.direccion || config.ciudad}
                    </span>
                  </div>
                  <ExternalLink className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                </a>
              )}
            </div>

            <div className="space-y-2.5">
              {ticketWhatsappUrl && (
                <a
                  href={ticketWhatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[54px] rounded-2xl text-sm font-black italic uppercase tracking-wider text-zinc-950 shadow-xl flex items-center justify-center gap-2 active:scale-[0.98] transition-transform"
                  style={{ backgroundColor: accent }}
                >
                  <MessageCircle className="w-4 h-4" />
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
                className="w-full py-3 text-xs font-bold uppercase tracking-wider text-zinc-400 hover:text-white cursor-pointer"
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
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-zinc-900 border border-white/15 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em]" style={{ color: accent }}>
                  UBICACIÓN Y HORARIO
                </p>
                <h3 className="text-lg font-black italic uppercase mt-0.5 break-words">{config.nombre}</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowLocationModal(false)}
                className="w-9 h-9 rounded-xl bg-white/5 flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="p-3 rounded-2xl bg-white/5 border border-white/10 flex items-start gap-2.5">
                <MapPin className="w-4 h-4 shrink-0 mt-0.5" style={{ color: accent }} />
                <div>
                  <p className="font-bold text-white">Dirección</p>
                  <p className="text-zinc-300 mt-0.5">
                    {config.direccion || config.ciudad || 'Dirección no especificada'}
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-white/5 border border-white/10 flex items-start gap-2.5">
                <Calendar className="w-4 h-4 shrink-0 mt-0.5" style={{ color: accent }} />
                <div>
                  <p className="font-bold text-white">Horario de atención</p>
                  <p className="text-zinc-300 mt-0.5">
                    {config.horarioGeneral || 'Lunes a sábado, 9:00 a. m. – 7:00 p. m.'}
                  </p>
                </div>
              </div>
            </div>

            <a
              href={mapsDestination}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[48px] rounded-2xl text-xs font-black italic uppercase tracking-wider text-zinc-950 flex items-center justify-center gap-2"
              style={{ backgroundColor: accent }}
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
