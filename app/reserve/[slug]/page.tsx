'use client'

import { useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { parsePublicBusinessSlug } from '@/lib/public-slug'

export default function PublicReservePage() {
  const params = useParams()
  const router = useRouter()
  const rawSlug = (params?.slug as string) || ''

  useEffect(() => {
    if (!rawSlug) return
    const parsed = parsePublicBusinessSlug(rawSlug)
    if (!parsed.cleanSlug) return

    const sp = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '')
    if (parsed.embeddedReserva && !sp.get('reserva')) {
      sp.set('reserva', parsed.embeddedReserva)
    }
    if (parsed.embeddedToken && !sp.get('token')) {
      sp.set('token', parsed.embeddedToken)
    }

    const qs = sp.toString()
    const target = `/b/${encodeURIComponent(parsed.cleanSlug)}${qs ? `?${qs}` : ''}#reservar`
    router.replace(target)
  }, [rawSlug, router])

  return (
    <div className="min-h-screen flex items-center justify-center bg-zinc-950 text-white">
      <div className="flex flex-col items-center gap-3">
        <div className="w-8 h-8 border-4 border-amber-400 border-t-transparent rounded-full animate-spin" />
        <span className="text-xs uppercase tracking-widest font-black text-zinc-400">Cargando reserva...</span>
      </div>
    </div>
  )
}
