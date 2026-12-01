'use client'

import React, { useState, useEffect } from 'react'
import {
  Calendar,
  Clock,
  User,
  Scissors,
  CheckCircle2,
  XCircle,
  RotateCcw,
  ExternalLink,
  AlertCircle,
  ChevronRight,
  ShieldCheck,
  CreditCard,
  MessageCircle,
  ArrowLeft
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

export function ManageAppointmentModal({
  slug,
  reservationCode,
  token,
  onClose,
  brandColors
}: ManageAppointmentModalProps) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<any>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
  const [submittingAction, setSubmittingAction] = useState(false)
  const [showCancelPrompt, setShowCancelPrompt] = useState(false)
  const [cancelReason, setCancelReason] = useState('')

  const accent = brandColors?.accent || '#d4af37'

  const fetchAppointment = async () => {
    try {
      setLoading(true)
      setError(null)
      const params = new URLSearchParams()
      if (reservationCode) params.set('reserva', reservationCode)
      if (token) params.set('token', token)

      const res = await fetch(`/api/public/b/${slug}/appointment?${params.toString()}`)
      const json = await res.json()

      if (!res.ok) {
        throw new Error(json.error || 'No se pudo cargar la información de la reserva.')
      }

      setData(json)
    } catch (err: any) {
      setError(err.message || 'Error de conexión.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchAppointment()
  }, [slug, reservationCode, token])

  const handleConfirmAttendance = async () => {
    try {
      setSubmittingAction(true)
      setError(null)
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
      fetchAppointment()
    } catch (err: any) {
      setError(err.message)
    } finally {
      setSubmittingAction(false)
    }
  }

  const handleCancelAppointment = async () => {
    try {
      setSubmittingAction(true)
      setError(null)
      const res = await fetch(`/api/public/b/${slug}/appointment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CANCEL',
          reservationCode,
          token,
          reason: cancelReason,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'No se pudo cancelar la cita.')
      setActionSuccess('Tu reserva ha sido cancelada correctamente.')
      setShowCancelPrompt(false)
      fetchAppointment()
    } catch (err: any) {
      setError(err.message)
    } finally {
      setSubmittingAction(false)
    }
  }

  if (loading) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
        <div className="bg-[#121214] border border-white/10 rounded-2xl p-8 max-w-md w-full text-center space-y-4 shadow-2xl">
          <div className="w-12 h-12 border-2 border-white/20 border-t-amber-400 rounded-full animate-spin mx-auto" />
          <h3 className="text-lg font-bold text-white tracking-wide">Cargando detalles de tu reserva...</h3>
          <p className="text-xs text-white/50">Verificando autorización y políticas del negocio</p>
        </div>
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
        <div className="bg-[#121214] border border-red-500/20 rounded-2xl p-8 max-w-md w-full text-center space-y-5 shadow-2xl">
          <div className="w-14 h-14 bg-red-500/10 text-red-400 rounded-full flex items-center justify-center mx-auto border border-red-500/20">
            <AlertCircle className="w-7 h-7" />
          </div>
          <h3 className="text-lg font-bold text-white">No pudimos cargar la reserva</h3>
          <p className="text-sm text-white/60 leading-relaxed">{error || 'La cita no existe o ha sido cancelada.'}</p>
          <button
            onClick={onClose}
            className="w-full py-3 px-4 rounded-xl bg-white/10 hover:bg-white/20 text-white font-medium text-sm transition-all"
          >
            Cerrar y volver a la página
          </button>
        </div>
      </div>
    )
  }

  const { appointment, business } = data
  const isCancelled = appointment.status === 'CANCELLED'
  const isCompleted = appointment.status === 'COMPLETED'
  const isConfirmed = appointment.status === 'CONFIRMED'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4 overflow-y-auto">
      <div className="bg-[#121214] border border-white/10 rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl my-auto animate-in fade-in zoom-in-95 duration-200">
        {/* Cabecera con identidad del negocio */}
        <div className="relative p-6 pb-4 border-b border-white/5 bg-gradient-to-b from-white/[0.04] to-transparent">
          <button
            onClick={onClose}
            className="absolute top-5 right-5 p-2 rounded-full bg-white/5 hover:bg-white/10 text-white/60 hover:text-white transition-colors"
          >
            ✕
          </button>
          <div className="flex items-center space-x-3">
            {business.logo ? (
              <img src={business.logo} alt={business.name} className="w-11 h-11 rounded-full object-cover border border-white/10" />
            ) : (
              <div
                className="w-11 h-11 rounded-full flex items-center justify-center text-black font-black text-sm"
                style={{ backgroundColor: accent }}
              >
                {business.name.substring(0, 2).toUpperCase()}
              </div>
            )}
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                {business.name}
              </h2>
              <p className="text-xs text-white/50">{business.address || 'Sede Principal'}</p>
            </div>
          </div>
        </div>

        {/* Notificación de éxito si ocurrió una acción */}
        {actionSuccess && (
          <div className="mx-6 mt-4 p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-xl flex items-center gap-3 text-emerald-400 text-xs">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span>{actionSuccess}</span>
          </div>
        )}

        {/* Cuerpo con detalles de la reserva */}
        <div className="p-6 space-y-6 max-h-[75vh] overflow-y-auto">
          {/* Tarjeta de Código y Estado */}
          <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/5 flex items-center justify-between">
            <div>
              <span className="text-[10px] uppercase font-bold tracking-wider text-white/40">Código de Reserva</span>
              <p className="text-base font-mono font-bold text-white tracking-wider mt-0.5">{appointment.reservationCode}</p>
            </div>
            <div>
              {isCancelled ? (
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-red-500/10 text-red-400 border border-red-500/20">
                  Cancelada
                </span>
              ) : isCompleted ? (
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-500/10 text-blue-400 border border-blue-500/20">
                  Completada
                </span>
              ) : (
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  Confirmada
                </span>
              )}
            </div>
          </div>

          {/* Bloque Fecha, Hora y Barbero */}
          <div className="space-y-3">
            <div className="flex items-center gap-3 text-sm text-white/90">
              <div className="p-2.5 rounded-xl bg-white/5 text-amber-400">
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <p className="font-semibold text-white capitalize">{appointment.formattedDate}</p>
                <p className="text-xs text-white/50">Fecha agendada</p>
              </div>
            </div>

            <div className="flex items-center gap-3 text-sm text-white/90">
              <div className="p-2.5 rounded-xl bg-white/5 text-amber-400">
                <Clock className="w-4 h-4" />
              </div>
              <div>
                <p className="font-semibold text-white">{appointment.formattedTime}</p>
                <p className="text-xs text-white/50">Hora local ({appointment.timeZone}) · Duración: {appointment.totalDuration} min</p>
              </div>
            </div>

            <div className="flex items-center gap-3 text-sm text-white/90">
              <div className="p-2.5 rounded-xl bg-white/5 text-amber-400">
                <User className="w-4 h-4" />
              </div>
              <div>
                <p className="font-semibold text-white">{appointment.barber.name}</p>
                <p className="text-xs text-white/50">Profesional a cargo</p>
              </div>
            </div>
          </div>

          {/* Desglose de Servicios */}
          <div className="border-t border-white/5 pt-4 space-y-2">
            <span className="text-[10px] uppercase font-bold tracking-wider text-white/40">Servicios Contratados</span>
            <div className="space-y-2">
              {appointment.services.map((svc: any) => (
                <div key={svc.id} className="flex justify-between items-center text-sm py-1 border-b border-white/[0.02]">
                  <span className="text-white/80 font-medium">{svc.name} <span className="text-xs text-white/40 font-normal">({svc.duration} min)</span></span>
                  <span className="font-mono text-white font-semibold">${Number(svc.price).toLocaleString('es-CO')}</span>
                </div>
              ))}
            </div>
            <div className="flex justify-between items-center text-base pt-2 font-bold text-white">
              <span>Total a pagar</span>
              <span className="font-mono" style={{ color: accent }}>${Number(appointment.totalPrice).toLocaleString('es-CO')} COP</span>
            </div>
          </div>

          {/* Desglose Financiero de Anticipos si aplica */}
          {appointment.financials.depositRequired > 0 && (
            <div className="p-4 rounded-2xl bg-amber-500/[0.04] border border-amber-500/15 space-y-2 text-xs">
              <div className="flex items-center gap-2 text-amber-400 font-bold uppercase tracking-wider text-[10px]">
                <CreditCard className="w-3.5 h-3.5" />
                <span>Estado de Anticipo</span>
              </div>
              <div className="flex justify-between text-white/70">
                <span>Anticipo fijado:</span>
                <span className="font-mono font-bold text-white">${Number(appointment.financials.depositRequired).toLocaleString('es-CO')}</span>
              </div>
              <div className="flex justify-between text-white/70">
                <span>Anticipo verificado:</span>
                <span className="font-mono font-bold text-emerald-400">${Number(appointment.financials.depositPaidAmount).toLocaleString('es-CO')}</span>
              </div>
              <div className="flex justify-between text-white/70">
                <span>Saldo en barbería:</span>
                <span className="font-mono font-bold text-white">${Number(appointment.financials.remainingBalance).toLocaleString('es-CO')}</span>
              </div>
            </div>
          )}

          {/* Formulario de confirmación de cancelación */}
          {showCancelPrompt && !isCancelled && (
            <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 space-y-3 animate-in fade-in">
              <p className="text-xs text-red-300 font-medium">
                ¿Estás seguro de que deseas cancelar tu cita? Se liberará el turno para otros clientes.
              </p>
              <input
                type="text"
                placeholder="Motivo de cancelación (opcional)"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-black/40 border border-white/10 rounded-xl text-white placeholder-white/30 focus:outline-none focus:border-red-500"
              />
              <div className="flex gap-2">
                <button
                  disabled={submittingAction}
                  onClick={handleCancelAppointment}
                  className="flex-1 py-2 rounded-xl bg-red-500 hover:bg-red-600 text-white font-bold text-xs transition-all disabled:opacity-50"
                >
                  {submittingAction ? 'Cancelando...' : 'Sí, confirmar cancelación'}
                </button>
                <button
                  disabled={submittingAction}
                  onClick={() => setShowCancelPrompt(false)}
                  className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs transition-all"
                >
                  Volver
                </button>
              </div>
            </div>
          )}

          {/* Acciones principales de autogestión */}
          {!isCancelled && !isCompleted && !showCancelPrompt && (
            <div className="space-y-2 pt-2">
              {!appointment.clientConfirmedAttendance ? (
                <button
                  disabled={submittingAction}
                  onClick={handleConfirmAttendance}
                  className="w-full py-3.5 px-4 rounded-xl font-bold text-sm text-black flex items-center justify-center gap-2 transition-all shadow-lg active:scale-[0.98]"
                  style={{ backgroundColor: accent }}
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{submittingAction ? 'Confirmando...' : 'Confirmar Asistencia'}</span>
                </button>
              ) : (
                <div className="p-3 bg-emerald-500/10 border border-emerald-500/20 rounded-xl flex items-center justify-center gap-2 text-emerald-400 text-xs font-semibold">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Asistencia confirmada previamente</span>
                </div>
              )}

              <div className="flex gap-2">
                <a
                  href="#reservar"
                  onClick={onClose}
                  className="flex-1 py-3 px-3 rounded-xl bg-white/5 hover:bg-white/10 text-white/90 font-medium text-xs flex items-center justify-center gap-1.5 border border-white/5 transition-all text-center"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                  <span>Reprogramar</span>
                </a>

                <button
                  onClick={() => setShowCancelPrompt(true)}
                  className="flex-1 py-3 px-3 rounded-xl bg-white/5 hover:bg-red-500/10 text-white/70 hover:text-red-400 font-medium text-xs flex items-center justify-center gap-1.5 border border-white/5 hover:border-red-500/20 transition-all"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Cancelar Cita</span>
                </button>
              </div>
            </div>
          )}

          {/* Enlace a WhatsApp oficial de la barbería */}
          {business.phone && (
            <div className="pt-2">
              <a
                href={`https://wa.me/${business.phone.replace(/\D/g, '')}?text=${encodeURIComponent(`Hola, tengo una consulta sobre mi cita #${appointment.reservationCode}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2.5 px-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 text-emerald-400 font-medium text-xs flex items-center justify-center gap-2 transition-all"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Contactar con la barbería por WhatsApp</span>
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
