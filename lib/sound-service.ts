/**
 * Servicio ligero de sonido basado en Web Audio API.
 * - Cero dependencias externas ni archivos pesados.
 * - Desbloqueo seguro en móviles tras el primer gesto del usuario.
 * - Respeta preferencia de silencio del usuario y configuración del negocio.
 */

class SoundService {
  private ctx: AudioContext | null = null
  private muted = false

  private getContext(): AudioContext | null {
    if (typeof window === 'undefined') return null
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return null
    if (!this.ctx) {
      this.ctx = new AudioCtx()
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {})
    }
    return this.ctx
  }

  public setMuted(muted: boolean) {
    this.muted = muted
  }

  public isMuted(): boolean {
    return this.muted
  }

  /**
   * Clic táctil suave al seleccionar barbero, servicio u hora.
   */
  public playClick() {
    if (this.muted) return
    try {
      const ctx = this.getContext()
      if (!ctx) return
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()

      osc.type = 'sine'
      osc.frequency.setValueAtTime(520, now)
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.045)

      gain.gain.setValueAtTime(0.06, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05)

      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.055)
    } catch {
      // Silencioso si el navegador bloquea audio
    }
  }

  /**
   * Barrido sutil (whoosh/sweep) al avanzar de paso en el flujo.
   */
  public playTransition() {
    if (this.muted) return
    try {
      const ctx = this.getContext()
      if (!ctx) return
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()

      osc.type = 'triangle'
      osc.frequency.setValueAtTime(220, now)
      osc.frequency.exponentialRampToValueAtTime(540, now + 0.14)

      gain.gain.setValueAtTime(0.001, now)
      gain.gain.linearRampToValueAtTime(0.055, now + 0.04)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16)

      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.17)
    } catch {
      // Silencioso
    }
  }

  /**
   * Chime limpio y satisfactorio al confirmar la cita ("¡CITA AGENDADA!").
   */
  public playConfirmChime() {
    if (this.muted) return
    try {
      const ctx = this.getContext()
      if (!ctx) return
      const now = ctx.currentTime
      const notes = [523.25, 659.25, 783.99, 1046.5] // Do5 - Mi5 - Sol5 - Do6

      notes.forEach((freq, idx) => {
        const start = now + idx * 0.07
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()

        osc.type = 'sine'
        osc.frequency.setValueAtTime(freq, start)

        gain.gain.setValueAtTime(0.001, start)
        gain.gain.linearRampToValueAtTime(0.09, start + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35)

        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(start)
        osc.stop(start + 0.38)
      })
    } catch {
      // Silencioso
    }
  }

  /**
   * Alerta sonora distintiva para el panel del dueño y barbero cuando entra una cita nueva.
   */
  public playNewBookingAlert() {
    if (this.muted) return
    try {
      const ctx = this.getContext()
      if (!ctx) return
      const now = ctx.currentTime

      const playTone = (freq: number, offset: number, duration: number, peak: number) => {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(freq, now + offset)
        gain.gain.setValueAtTime(0.001, now + offset)
        gain.gain.linearRampToValueAtTime(peak, now + offset + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + duration)
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now + offset)
        osc.stop(now + offset + duration + 0.02)
      }

      playTone(659.25, 0, 0.32, 0.14) // E5
      playTone(987.77, 0.13, 0.48, 0.18) // B5
    } catch {
      // Silencioso
    }
  }
}

export const soundService = new SoundService()
