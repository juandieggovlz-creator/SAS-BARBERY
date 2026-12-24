/**
 * Servicio ligero de sonido basado en Web Audio API.
 * - Cero dependencias externas ni archivos pesados.
 * - Desbloqueo explícito con `await ctx.resume()` dentro del gesto del usuario
 *   (compatible con Chrome, Brave y Safari en móvil y escritorio).
 * - Volúmenes calibrados para ser suaves pero claramente audibles en parlantes de celular y PC.
 */

class SoundService {
  private ctx: AudioContext | null = null
  private muted = false

  private async ensureReady(): Promise<AudioContext | null> {
    if (typeof window === 'undefined') return null
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return null

    if (!this.ctx) {
      this.ctx = new AudioCtx()
    }
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume()
      } catch {
        return null
      }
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
   * Clic táctil claro (~65ms) al seleccionar barbero, servicio, día, hora o botones "Cambiar".
   */
  public playClick() {
    if (this.muted) return
    void this.ensureReady().then((ctx) => {
      if (!ctx || this.muted) return
      try {
        const now = ctx.currentTime
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()

        osc.type = 'sine'
        osc.frequency.setValueAtTime(680, now)
        osc.frequency.exponentialRampToValueAtTime(260, now + 0.06)

        gain.gain.setValueAtTime(0.001, now)
        gain.gain.linearRampToValueAtTime(0.22, now + 0.008)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.068)

        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.072)
      } catch {
        // Silencioso si el navegador bloquea audio
      }
    })
  }

  /**
   * Transición editorial suave (whoosh/rise ~190ms) al avanzar de paso.
   */
  public playTransition() {
    if (this.muted) return
    void this.ensureReady().then((ctx) => {
      if (!ctx || this.muted) return
      try {
        const now = ctx.currentTime
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()

        osc.type = 'triangle'
        osc.frequency.setValueAtTime(240, now)
        osc.frequency.exponentialRampToValueAtTime(620, now + 0.17)

        gain.gain.setValueAtTime(0.001, now)
        gain.gain.linearRampToValueAtTime(0.18, now + 0.045)
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19)

        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.start(now)
        osc.stop(now + 0.2)
      } catch {
        // Silencioso
      }
    })
  }

  /**
   * Chime armónico limpio al completar "¡CITA AGENDADA!" / "¡SOLICITUD REGISTRADA!".
   */
  public playConfirmChime() {
    if (this.muted) return
    void this.ensureReady().then((ctx) => {
      if (!ctx || this.muted) return
      try {
        const now = ctx.currentTime
        const notes = [523.25, 659.25, 783.99, 1046.5] // Do5 - Mi5 - Sol5 - Do6

        notes.forEach((freq, idx) => {
          const start = now + idx * 0.075
          const osc = ctx.createOscillator()
          const gain = ctx.createGain()

          osc.type = 'sine'
          osc.frequency.setValueAtTime(freq, start)

          gain.gain.setValueAtTime(0.001, start)
          gain.gain.linearRampToValueAtTime(0.22, start + 0.02)
          gain.gain.exponentialRampToValueAtTime(0.001, start + 0.38)

          osc.connect(gain)
          gain.connect(ctx.destination)
          osc.start(start)
          osc.stop(start + 0.4)
        })
      } catch {
        // Silencioso
      }
    })
  }

  /**
   * Alerta sonora distintiva para el panel del dueño y barbero cuando entra una cita nueva.
   */
  public playNewBookingAlert() {
    if (this.muted) return
    void this.ensureReady().then((ctx) => {
      if (!ctx || this.muted) return
      try {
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

        playTone(659.25, 0, 0.34, 0.22) // E5
        playTone(987.77, 0.14, 0.48, 0.26) // B5
      } catch {
        // Silencioso
      }
    })
  }
}

export const soundService = new SoundService()
