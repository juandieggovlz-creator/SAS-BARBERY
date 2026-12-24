'use client'

import { useCallback, useEffect, useState } from 'react'
import { soundService } from '@/lib/sound-service'

const STORAGE_KEY = 'barberos_booking_sound_muted'

export function useSound(initialEnabled = true) {
  const [muted, setMutedState] = useState<boolean>(() => !initialEnabled)

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      const stored = localStorage.getItem(STORAGE_KEY)
      if (stored === 'true') {
        setMutedState(true)
        soundService.setMuted(true)
        return
      }
      if (stored === 'false') {
        const shouldMute = !initialEnabled
        setMutedState(shouldMute)
        soundService.setMuted(shouldMute)
        return
      }
    } catch {
      // Ignorar errores de almacenamiento
    }
    const initialMuted = !initialEnabled
    setMutedState(initialMuted)
    soundService.setMuted(initialMuted)
  }, [initialEnabled])

  const setMuted = useCallback((nextMuted: boolean) => {
    setMutedState(nextMuted)
    soundService.setMuted(nextMuted)
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_KEY, String(nextMuted))
      } catch {
        // Ignorar
      }
    }
  }, [])

  const toggleMute = useCallback(() => {
    const nextMuted = !muted
    setMuted(nextMuted)
    // Clic de confirmación inmediato al activar el sonido para que el usuario verifique que funciona
    if (!nextMuted) {
      soundService.playClick()
    }
  }, [muted, setMuted])

  const playClick = useCallback(() => {
    soundService.playClick()
  }, [])

  const playTransition = useCallback(() => {
    soundService.playTransition()
  }, [])

  const playConfirmChime = useCallback(() => {
    soundService.playConfirmChime()
  }, [])

  const playNewBookingAlert = useCallback(() => {
    soundService.playNewBookingAlert()
  }, [])

  return {
    muted,
    setMuted,
    toggleMute,
    playClick,
    playTransition,
    playConfirmChime,
    playNewBookingAlert,
  }
}
