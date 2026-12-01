'use client'

import React, { useState, useEffect, useCallback } from 'react'
import {
  Calendar,
  Clock,
  User,
  CheckCircle2,
  XCircle,
  RotateCcw,
  AlertCircle,
  ShieldCheck,
  CreditCard,
  MessageCircle,
  Upload,
  Loader2,
  ChevronLeft,
  Scissors,
  Info,
} from 'lucide-react'

export interface ManageAppointmentModalProps {
  slug: string
  reservationCode?: string | null
  token?: string | null
  onClose: () => void
  brandColors?: {
    primary: string
    secondary: string
    accent: string
  }
}

interface DayOption {
  dateStr: string
  label: string
  shortDay: string
  dayNum: string
}

function buildNextDaysInTimeZone(timeZone: string, count = 14): DayOption[] {
  const days: DayOption[] = []
  const now = new Date()
  for (let i = 0; i < count; i++) {
    const d = new Date(now.getTime() + i * 24 * 60 * 60 * 1000)
    const dateStr = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d)
    const shortDay = new Intl.DateTimeFormat('es-CO', {
      timeZone,
      weekday: 'short',
    })
      .format(d)
      .replace('.', '')
    const dayNum = new Intl.DateTimeFormat('es-CO', {
      timeZone,
      day: 'numeric',
    }).format(d)
    const month = new Intl.DateTimeFormat('es-CO', {
      timeZone,
      month: 'short',
    })
      .format(d)
      .replace('.', '')
    days.push({
      dateStr,
      shortDay: i === 0 ? 'Hoy' : shortDay,
      dayNum,
      label: `${dayNum} ${month}`,
    })
  }
  return days
}

function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':')
  const h = Number(hStr)
  const suffix = h >= 12 ? 'p. m.' : 'a. m.'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${mStr} ${suffix}`
}

export function ManageAppointmentModal({
  slug,
  reservationCode,
  token,
  onClose,
  brandColors,
}: ManageAppointmentModalProps) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<any>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [submittingAction, setSubmittingAction] = useState(false)

  // Cancelación explícita
  const [showCancelPrompt, setShowCancelPrompt] = useState(false)
  const [cancelReason, setCancelReason] = useState('')

  // Reprogramación inline con disponibilidad real
  const [showReschedule, setShowReschedule] = useState(false)
  const [rescheduleBarberId, setRescheduleBarberId] = useState<string>('')
  const [rescheduleDate, setRescheduleDate] = useState<string>('')
  const [rescheduleSlots, setRescheduleSlots] = useState<Array<{ time: string; barberIds: string[] }>>([])
  const [rescheduleSlotDiag, setRescheduleSlotDiag] = useState<string | null>(null)
  const [loadingRescheduleSlots, setLoadingRescheduleSlots] = useState(false)
  const [selectedNewSlot, setSelectedNewSlot] = useState<string | null>(null)

  // Comprobante de anticipo
  const [showProofForm, setShowProofForm] = useState(false)
  const [proofDataUrl, setProofDataUrl] = useState<string | null>(null)
  const [proofReference, setProofReference] = useState('')
  const [proofChannel, setProofChannel] = useState('Transferencia / Nequi')

  const accent = data?.business?.colors?.accent || brandColors?.accent || '#d4af37'

  const fetchAppointment = useCallback(async () => {
    try {
      setLoading(true)
      setError(null)
      const params = new URLSearchParams()
      if (reservationCode) params.set('reserva', reservationCode)
      if (token) params.set('token', token)

      const res = await fetch(`/api/public/b/${slug}/appointment?${params.toString()}`, {
        cache: 'no-store',
      })
      const json = await res.json()

      if (!res.ok) {
        throw new Error(json.error || 'No se pudo verificar el enlace de tu reserva.')
      }

      setData(json)
      if (json?.appointment?.barber?.id) {
        setRescheduleBarberId(json.appointment.barber.id)
      }
      const tz = json?.appointment?.timeZone || 'America/Bogota'
      const days = buildNextDaysInTimeZone(tz, 14)
      setRescheduleDate((prev) => prev || days[0]?.dateStr || '')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error de conexión.')
    } finally {
      setLoading(false)
    }
  }, [slug, reservationCode, token])

  useEffect(() => {
    fetchAppointment()
  }, [fetchAppointment])

  // Cargar horarios disponibles reales cuando el modo reprogramación está abierto
  useEffect(() => {
    if (!showReschedule || !data?.business?.id || !rescheduleDate) return

    let active = true
    const loadSlots = async () => {
      try {
        setLoadingRescheduleSlots(true)
        setSelectedNewSlot(null)
        setRescheduleSlotDiag(null)
        const serviceIds = (data.appointment.services || [])
          .map((s: { id: string }) => s.id)
          .filter(Boolean)
          .join(',')

        const params = new URLSearchParams({
          businessId: data.business.id,
          date: rescheduleDate,
          serviceIds,
        })
        if (rescheduleBarberId) {
          params.set('barberId', rescheduleBarberId)
        }

        const res = await fetch(`/api/public/availability?${params.toString()}`, {
          cache: 'no-store',
        })
        const json = await res.json()
        if (!active) return

        const slots = Array.isArray(json.slots) ? json.slots : []
        setRescheduleSlots(slots)
        if (slots.length === 0) {
          setRescheduleSlotDiag(
            json?.diagnostic?.clientMessage ||
              'No hay horarios libres para esta fecha. Prueba con otro día.'
          )
        }
      } catch {
        if (active) {
          setRescheduleSlots([])
          setRescheduleSlotDiag('No pudimos consultar la disponibilidad. Intenta nuevamente.')
        }
      } finally {
        if (active) setLoadingRescheduleSlots(false)
      }
    }

    loadSlots()
    return () => {
      active = false
    }
  }, [showReschedule, data?.business?.id, data?.appointment?.services, rescheduleDate, rescheduleBarberId])

  const handleConfirmAttendance = async () => {
    try {
      setSubmittingAction(true)
      setActionError(null)
      setActionSuccess(null)
      const res = await fetch(`/api/public/b/${slug}/appointment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CONFIRM_ATTENDANCE',
          reservationCode,
          token,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'No se pudo confirmar la asistencia.')
      setActionSuccess(json.message || '¡Asistencia confirmada exitosamente!')
      await fetchAppointment()
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Error al confirmar asistencia.')
    } finally {
      setSubmittingAction(false)
    }
  }

  const handleRescheduleConfirm = async () => {
    if (!rescheduleDate || !selectedNewSlot) return
    try {
      setSubmittingAction(true)
      setActionError(null)
      setActionSuccess(null)

      const chosenSlotObj = rescheduleSlots.find((s) => s.time === selectedNewSlot)
      const effectiveBarberId =
        rescheduleBarberId || chosenSlotObj?.barberIds?.[0] || data?.appointment?.barber?.id

      const res = await fetch(`/api/public/b/${slug}/appointment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'RESCHEDULE',
          reservationCode,
          token,
          confirmed: true,
          newDate: `${rescheduleDate}T${selectedNewSlot}:00`,
          newBarberId: effectiveBarberId,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'No se pudo reprogramar la cita.')

      setActionSuccess(json.message || '¡Tu cita ha sido reprogramada con éxito!')
      setShowReschedule(false)
      setSelectedNewSlot(null)
      await fetchAppointment()
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Error reprogramando la cita.')
    } finally {
      setSubmittingAction(false)
    }
  }

  const handleCancelAppointment = async () => {
    try {
      setSubmittingAction(true)
      setActionError(null)
      setActionSuccess(null)
      const res = await fetch(`/api/public/b/${slug}/appointment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CANCEL',
          reservationCode,
          token,
          confirmed: true,
          reason: cancelReason,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'No se pudo cancelar la cita.')
      setActionSuccess(json.message || 'Tu reserva ha sido cancelada correctamente.')
      setShowCancelPrompt(false)
      await fetchAppointment()
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Error cancelando la cita.')
    } finally {
      setSubmittingAction(false)
    }
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 5 * 1024 * 1024) {
      setActionError('La imagen del comprobante no debe superar los 5 MB.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProofDataUrl(reader.result)
        setActionError(null)
      }
    }
    reader.readAsDataURL(file)
  }

  const handleSubmitProof = async () => {
    if (!proofDataUrl) {
      setActionError('Selecciona la imagen del comprobante antes de enviar.')
      return
    }
    try {
      setSubmittingAction(true)
      setActionError(null)
      setActionSuccess(null)
      const res = await fetch(`/api/public/b/${slug}/appointment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SUBMIT_DEPOSIT_PROOF',
          reservationCode,
          token,
          proofUrl: proofDataUrl,
          depositChannelLabel: proofChannel,
          proofReference,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'No se pudo subir el comprobante.')
      setActionSuccess(json.message || 'Comprobante enviado para verificación manual.')
      setShowProofForm(false)
      setProofDataUrl(null)
      await fetchAppointment()
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Error enviando el comprobante.')
    } finally {
      setSubmittingAction(false)
    }
  }

  if (loading) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
        <div className="bg-[#121214] border border-white/10 rounded-2xl p-8 max-w-md w-full text-center space-y-4 shadow-2xl">
          <Loader2 className="w-10 h-10 animate-spin mx-auto" style={{ color: accent }} />
          <h3 className="text-lg font-bold text-white tracking-wide">Verificando enlace seguro...</h3>
          <p className="text-xs text-white/50">Comprobando autorización, vigencia y estado de tu cita</p>
        </div>
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
        <div className="bg-[#121214] border border-red-500/25 rounded-2xl p-7 max-w-md w-full text-center space-y-5 shadow-2xl">
          <div className="w-14 h-14 bg-red-500/10 text-red-400 rounded-full flex items-center justify-center mx-auto border border-red-500/20">
            <AlertCircle className="w-7 h-7" />
          </div>
          <h3 className="text-lg font-bold text-white">No pudimos abrir tu reserva</h3>
          <p className="text-sm text-white/65 leading-relaxed">
            {error || 'El enlace no es válido, expiró o fue revocado.'}
          </p>
          <button
            onClick={onClose}
            className="w-full min-h-[44px] py-3 px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold text-sm transition-all"
          >
            Volver a la barbería
          </button>
        </div>
      </div>
    )
  }

  const { appointment, business } = data
  const perms = appointment.permissions || {}
  const isCancelled = appointment.status === 'CANCELLED'
  const isCompleted = appointment.status === 'COMPLETED'
  const isPending = appointment.status === 'PENDING'
  const nextDays = buildNextDaysInTimeZone(appointment.timeZone || 'America/Bogota', 14)

  const depositStatusLabels: Record<string, { label: string; color: string }> = {
    NOT_REQUIRED: { label: 'No requerido', color: 'text-white/60' },
    TEMP_HOLD: { label: 'Pendiente de comprobante', color: 'text-amber-400' },
    PROOF_SUBMITTED: { label: 'En verificación manual', color: 'text-sky-400' },
    APPROVED: { label: 'Anticipo verificado', color: 'text-emerald-400' },
    REJECTED: { label: 'Comprobante rechazado', color: 'text-rose-400' },
    EXPIRED: { label: 'Plazo vencido', color: 'text-red-400' },
  }
  const depMeta = depositStatusLabels[appointment.financials.depositStatus] || depositStatusLabels.NOT_REQUIRED

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-4 overflow-y-auto">
      <div className="bg-[#121214] border border-white/10 rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl my-auto">
        {/* Cabecera con identidad visual de la barbería */}
        <div className="relative p-5 sm:p-6 pb-4 border-b border-white/10 bg-gradient-to-b from-white/[0.05] to-transparent">
          <button
            onClick={onClose}
            aria-label="Cerrar gestión de reserva"
            className="absolute top-4 right-4 min-w-[44px] min-h-[44px] rounded-full bg-white/5 hover:bg-white/15 text-white/70 hover:text-white flex items-center justify-center transition-colors"
          >
            ✕
          </button>
          <div className="flex items-center gap-3 pr-12">
            {business.logo ? (
              <img
                src={business.logo}
                alt={business.name}
                className="w-12 h-12 rounded-2xl object-cover border border-white/15 shrink-0"
              />
            ) : (
              <div
                className="w-12 h-12 rounded-2xl flex items-center justify-center text-black font-black text-sm shrink-0"
                style={{ backgroundColor: accent }}
              >
                {business.name.substring(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <span className="text-[10px] uppercase tracking-widest font-bold block" style={{ color: accent }}>
                Autogestión de Reserva
              </span>
              <h2 className="text-base sm:text-lg font-bold text-white truncate">
                {business.locationLabel || business.name}
              </h2>
              {business.address && (
                <p className="text-xs text-white/55 truncate">{business.address}</p>
              )}
            </div>
          </div>
        </div>

        {/* Mensajes de feedback */}
        {actionSuccess && (
          <div className="mx-5 mt-4 p-3.5 bg-emerald-500/10 border border-emerald-500/25 rounded-xl flex items-start gap-2.5 text-emerald-300 text-xs">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{actionSuccess}</span>
          </div>
        )}
        {actionError && (
          <div className="mx-5 mt-4 p-3.5 bg-red-500/10 border border-red-500/25 rounded-xl flex items-start gap-2.5 text-red-300 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
        )}

        <div className="p-5 sm:p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* ── VISTA REPROGRAMACIÓN INLINE ── */}
          {showReschedule ? (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  setShowReschedule(false)
                  setActionError(null)
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-white/70 hover:text-white min-h-[36px]"
              >
                <ChevronLeft className="w-4 h-4" />
                Volver al detalle de mi reserva
              </button>

              <div>
                <h3 className="text-base font-bold text-white">Reprogramar cita</h3>
                <p className="text-xs text-white/55 mt-0.5">
                  Si el cambio falla, tu horario actual ({appointment.formattedTime}) se conservará intacto.
                </p>
              </div>

              {/* Selección de profesional si hay varios */}
              {Array.isArray(business.barbers) && business.barbers.length > 1 && (
                <div className="space-y-1.5">
                  <label className="text-[11px] uppercase tracking-wider font-bold text-white/50">
                    Profesional
                  </label>
                  <select
                    value={rescheduleBarberId}
                    onChange={(e) => setRescheduleBarberId(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-white/5 border border-white/15 text-sm text-white focus:outline-none"
                  >
                    <option value="" className="bg-zinc-900">Cualquier barbero disponible</option>
                    {business.barbers.map((b: { id: string; name: string }) => (
                      <option key={b.id} value={b.id} className="bg-zinc-900">
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Selector de fecha */}
              <div className="space-y-2">
                <label className="text-[11px] uppercase tracking-wider font-bold text-white/50">
                  Nueva fecha ({appointment.timeZone})
                </label>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {nextDays.map((d) => {
                    const active = rescheduleDate === d.dateStr
                    return (
                      <button
                        key={d.dateStr}
                        type="button"
                        onClick={() => setRescheduleDate(d.dateStr)}
                        className={`min-w-[66px] min-h-[56px] px-2.5 py-2 rounded-xl border text-center shrink-0 transition-all ${
                          active
                            ? 'text-black font-bold border-transparent'
                            : 'bg-white/5 text-white/80 border-white/10 hover:bg-white/10'
                        }`}
                        style={active ? { backgroundColor: accent } : undefined}
                      >
                        <span className="text-[10px] uppercase block opacity-80">{d.shortDay}</span>
                        <span className="text-sm font-bold block">{d.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Horarios disponibles reales */}
              <div className="space-y-2">
                <label className="text-[11px] uppercase tracking-wider font-bold text-white/50">
                  Horarios disponibles ({appointment.totalDuration} min)
                </label>
                {loadingRescheduleSlots ? (
                  <div className="py-6 text-center text-xs text-white/50 flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Consultando disponibilidad en tiempo real...
                  </div>
                ) : rescheduleSlots.length === 0 ? (
                  <div className="p-4 rounded-xl bg-white/5 border border-white/10 text-xs text-white/65">
                    {rescheduleSlotDiag || 'Sin horarios disponibles para esta fecha.'}
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-2 max-h-48 overflow-y-auto pr-1">
                    {rescheduleSlots.map((slot) => {
                      const isSel = selectedNewSlot === slot.time
                      return (
                        <button
                          key={slot.time}
                          type="button"
                          onClick={() => setSelectedNewSlot(slot.time)}
                          className={`min-h-[44px] px-2 py-2 rounded-xl border text-xs font-semibold transition-all ${
                            isSel
                              ? 'text-black border-transparent font-bold'
                              : 'bg-white/5 text-white border-white/10 hover:bg-white/15'
                          }`}
                          style={isSel ? { backgroundColor: accent } : undefined}
                        >
                          {formatTime12h(slot.time)}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={!selectedNewSlot || submittingAction}
                onClick={handleRescheduleConfirm}
                className="w-full min-h-[46px] py-3 px-4 rounded-xl font-bold text-sm text-black disabled:opacity-40 transition-all"
                style={{ backgroundColor: accent }}
              >
                {submittingAction
                  ? 'Confirmando nuevo horario...'
                  : selectedNewSlot
                  ? `Confirmar cambio para las ${formatTime12h(selectedNewSlot)}`
                  : 'Selecciona un horario disponible'}
              </button>
            </div>
          ) : (
            <>
              {/* Código y Estado */}
              <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-between gap-3">
                <div>
                  <span className="text-[10px] uppercase font-bold tracking-wider text-white/45">
                    Código de Reserva
                  </span>
                  <p className="text-base font-mono font-bold text-white tracking-wider mt-0.5">
                    {appointment.reservationCode}
                  </p>
                  <p className="text-[11px] text-white/50 mt-0.5">
                    Titular: {appointment.client.displayName}
                  </p>
                </div>
                <span
                  className={`px-3 py-1.5 rounded-full text-xs font-bold border shrink-0 ${
                    isCancelled
                      ? 'bg-red-500/10 text-red-400 border-red-500/25'
                      : isCompleted
                      ? 'bg-blue-500/10 text-blue-300 border-blue-500/25'
                      : isPending
                      ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                      : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                  }`}
                >
                  {isCancelled
                    ? 'Cancelada'
                    : isCompleted
                    ? 'Completada'
                    : isPending
                    ? 'Pendiente'
                    : 'Confirmada'}
                </span>
              </div>

              {/* Fecha, Hora y Barbero */}
              <div className="space-y-3">
                <div className="flex items-center gap-3 text-sm">
                  <div className="p-2.5 rounded-xl bg-white/5" style={{ color: accent }}>
                    <Calendar className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="font-semibold text-white">{appointment.formattedDate}</p>
                    <p className="text-xs text-white/50">Fecha agendada</p>
                  </div>
                </div>

                <div className="flex items-center gap-3 text-sm">
                  <div className="p-2.5 rounded-xl bg-white/5" style={{ color: accent }}>
                    <Clock className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="font-semibold text-white">{appointment.formattedTime}</p>
                    <p className="text-xs text-white/50">
                      Hora local ({appointment.timeZone}) · Duración: {appointment.totalDuration} min
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 text-sm">
                  <div className="p-2.5 rounded-xl bg-white/5" style={{ color: accent }}>
                    <User className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="font-semibold text-white">{appointment.barber.name}</p>
                    <p className="text-xs text-white/50">Profesional asignado</p>
                  </div>
                </div>
              </div>

              {/* Servicios y Total */}
              <div className="border-t border-white/10 pt-4 space-y-2">
                <span className="text-[10px] uppercase font-bold tracking-wider text-white/45 flex items-center gap-1.5">
                  <Scissors className="w-3 h-3" />
                  Servicios seleccionados
                </span>
                <div className="space-y-1.5">
                  {appointment.services.map((svc: any) => (
                    <div
                      key={svc.id}
                      className="flex justify-between items-center text-sm py-1 border-b border-white/[0.04]"
                    >
                      <span className="text-white/85 font-medium">
                        {svc.name}{' '}
                        <span className="text-xs text-white/45 font-normal">({svc.duration} min)</span>
                      </span>
                      <span className="font-mono text-white font-semibold">
                        ${Number(svc.price).toLocaleString('es-CO')}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="flex justify-between items-center text-base pt-2 font-bold text-white">
                  <span>Total</span>
                  <span className="font-mono" style={{ color: accent }}>
                    ${Number(appointment.totalPrice).toLocaleString('es-CO')} COP
                  </span>
                </div>
              </div>

              {/* Anticipo y Saldo */}
              {appointment.financials.depositRequired > 0 && (
                <div className="p-4 rounded-2xl bg-amber-500/[0.05] border border-amber-500/20 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-amber-400 font-bold uppercase tracking-wider text-[10px]">
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>Anticipo de reserva</span>
                    </div>
                    <span className={`font-bold ${depMeta.color}`}>{depMeta.label}</span>
                  </div>
                  <div className="flex justify-between text-white/75">
                    <span>Anticipo requerido:</span>
                    <span className="font-mono font-bold text-white">
                      ${Number(appointment.financials.depositRequired).toLocaleString('es-CO')}
                    </span>
                  </div>
                  <div className="flex justify-between text-white/75">
                    <span>Anticipo verificado:</span>
                    <span className="font-mono font-bold text-emerald-400">
                      ${Number(appointment.financials.depositPaidAmount).toLocaleString('es-CO')}
                    </span>
                  </div>
                  <div className="flex justify-between text-white/75">
                    <span>Saldo pendiente en sede:</span>
                    <span className="font-mono font-bold text-white">
                      ${Number(appointment.financials.remainingBalance).toLocaleString('es-CO')}
                    </span>
                  </div>
                  {appointment.financials.rejectionReason && (
                    <p className="text-rose-300 bg-rose-500/10 p-2 rounded-lg border border-rose-500/20">
                      Motivo de rechazo anterior: {appointment.financials.rejectionReason}
                    </p>
                  )}
                  {appointment.paymentMethodsSummary && !appointment.financials.isDepositApproved && (
                    <pre className="whitespace-pre-wrap font-sans text-[11px] text-white/70 bg-black/30 p-2.5 rounded-xl border border-white/10">
                      {appointment.paymentMethodsSummary}
                    </pre>
                  )}

                  {perms.canSubmitDepositProof && !showProofForm && (
                    <button
                      type="button"
                      onClick={() => setShowProofForm(true)}
                      className="w-full min-h-[44px] mt-1 py-2.5 px-3 rounded-xl font-bold text-xs text-black flex items-center justify-center gap-2"
                      style={{ backgroundColor: accent }}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {appointment.financials.hasProof
                        ? 'Reenviar comprobante de anticipo'
                        : 'Adjuntar comprobante de anticipo'}
                    </button>
                  )}

                  {showProofForm && (
                    <div className="space-y-2.5 pt-2 border-t border-white/10">
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleFileChange}
                        className="block w-full text-xs text-white/75 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-white/15 file:text-white"
                      />
                      <input
                        type="text"
                        placeholder="Medio utilizado (ej. Nequi, Daviplata, Bancolombia)"
                        value={proofChannel}
                        onChange={(e) => setProofChannel(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-2 text-xs bg-black/40 border border-white/15 rounded-xl text-white"
                      />
                      <input
                        type="text"
                        placeholder="Referencia o últimos 4 dígitos (opcional)"
                        value={proofReference}
                        onChange={(e) => setProofReference(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-2 text-xs bg-black/40 border border-white/15 rounded-xl text-white"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={submittingAction || !proofDataUrl}
                          onClick={handleSubmitProof}
                          className="flex-1 min-h-[44px] py-2 rounded-xl font-bold text-xs text-black disabled:opacity-40"
                          style={{ backgroundColor: accent }}
                        >
                          {submittingAction ? 'Enviando...' : 'Enviar para verificación'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowProofForm(false)}
                          className="px-3 min-h-[44px] rounded-xl bg-white/10 text-white text-xs"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Política aplicable */}
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/10 flex items-start gap-2 text-[11px] text-white/60">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-white/45" />
                <span>{appointment.cancellationPolicy}</span>
              </div>

              {/* Confirmación explícita de cancelación */}
              {showCancelPrompt && perms.canCancel && (
                <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/25 space-y-3">
                  <p className="text-xs text-red-200 font-semibold">
                    ¿Confirmas que deseas cancelar esta cita? El horario quedará liberado de inmediato.
                  </p>
                  <input
                    type="text"
                    placeholder="Motivo de cancelación (opcional)"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-xs bg-black/40 border border-white/15 rounded-xl text-white placeholder-white/35 focus:outline-none focus:border-red-400"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={submittingAction}
                      onClick={handleCancelAppointment}
                      className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs transition-all disabled:opacity-50"
                    >
                      {submittingAction ? 'Cancelando...' : 'Sí, confirmar cancelación'}
                    </button>
                    <button
                      type="button"
                      disabled={submittingAction}
                      onClick={() => setShowCancelPrompt(false)}
                      className="px-4 min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs"
                    >
                      Volver
                    </button>
                  </div>
                </div>
              )}

              {/* Acciones principales */}
              {!showCancelPrompt && (
                <div className="space-y-2.5 pt-1">
                  {perms.canConfirmAttendance ? (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        disabled={submittingAction}
                        onClick={handleConfirmAttendance}
                        className="w-full min-h-[46px] py-3 px-4 rounded-xl font-bold text-sm text-black flex items-center justify-center gap-2 transition-all shadow-lg"
                        style={{ backgroundColor: accent }}
                      >
                        <ShieldCheck className="w-4 h-4" />
                        <span>{submittingAction ? 'Confirmando...' : 'Confirmar asistencia (opcional)'}</span>
                      </button>
                      {appointment.status === 'CONFIRMED' && (
                        <p className="text-[11px] text-center text-white/55">
                          Tu reserva ya está confirmada y tu horario asegurado. Este botón solo avisa al barbero que asistirás puntualmente.
                        </p>
                      )}
                    </div>
                  ) : appointment.clientConfirmedAttendance && !isCancelled && !isCompleted ? (
                    <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-xl flex items-center justify-center gap-2 text-emerald-300 text-xs font-semibold">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Asistencia confirmada</span>
                    </div>
                  ) : null}

                  {(perms.canReschedule || perms.canCancel) && (
                    <div className="flex gap-2">
                      {perms.canReschedule && (
                        <button
                          type="button"
                          onClick={() => {
                            setActionError(null)
                            setShowReschedule(true)
                          }}
                          className="flex-1 min-h-[44px] py-3 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs flex items-center justify-center gap-1.5 border border-white/10 transition-all"
                        >
                          <RotateCcw className="w-3.5 h-3.5" style={{ color: accent }} />
                          <span>Reprogramar</span>
                        </button>
                      )}
                      {perms.canCancel && (
                        <button
                          type="button"
                          onClick={() => setShowCancelPrompt(true)}
                          className="flex-1 min-h-[44px] py-3 px-3 rounded-xl bg-white/5 hover:bg-red-500/15 text-white/80 hover:text-red-300 font-semibold text-xs flex items-center justify-center gap-1.5 border border-white/10 hover:border-red-500/25 transition-all"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Cancelar cita</span>
                        </button>
                      )}
                    </div>
                  )}

                  {!perms.canReschedule && perms.rescheduleBlockedReason && !isCancelled && !isCompleted && (
                    <p className="text-[11px] text-amber-300/80 text-center">
                      {perms.rescheduleBlockedReason}
                    </p>
                  )}

                  {(isCancelled || isCompleted) && (
                    <a
                      href="#reservar"
                      onClick={onClose}
                      className="w-full min-h-[46px] py-3 px-4 rounded-xl font-bold text-sm text-black flex items-center justify-center gap-2 transition-all"
                      style={{ backgroundColor: accent }}
                    >
                      <Calendar className="w-4 h-4" />
                      <span>Agendar nueva cita</span>
                    </a>
                  )}
                </div>
              )}

              {/* Contacto directo con la barbería */}
              {business.whatsapp && (
                <a
                  href={`https://wa.me/${business.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(
                    `Hola, tengo una consulta sobre mi reserva #${appointment.reservationCode}`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[44px] py-2.5 px-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-emerald-300 font-semibold text-xs flex items-center justify-center gap-2 transition-all"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Contactar con la barbería por WhatsApp</span>
                </a>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
