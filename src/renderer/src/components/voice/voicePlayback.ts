import type { VoiceState } from '@shared/types'
import { cleanIpcError } from '../../lib/ipcError'
import { playChunk } from './voiceAudio'
import { claimVoice, finishVoice } from './voiceSession'
import { deliveryFor, spokenPhrases, type Delivery } from './voiceText'
import { monitor, type VoiceMeters } from './voiceSignal'
import type { OutputControl } from './playbackGate'

export interface VoicePreferences {
  pauseMs?: number
  delivery?: Delivery
  continuous?: boolean
  speaker: number
  speed: number
  volume: number
}

const KEY = 'orgai.voice'

export function voicePreferences(speakers: VoiceState['speakers']): VoicePreferences {
  let saved: Partial<VoicePreferences> | null = null
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? 'null')
  } catch {
    // Ignore unavailable storage or an unreadable preference.
  }
  const speed = speakers.some(s => s.id === saved?.speaker) ? saved?.speed ?? 1 : 1
  const volume = saved?.volume ?? 100
  return {
    pauseMs: [800, 1200, 1800, 2500].find(ms => ms === saved?.pauseMs) ?? 1200,
    delivery: saved?.delivery === 'steady' || saved?.delivery === 'conversational' || saved?.delivery === 'expressive'
      ? saved.delivery : speakers.some(s => s.id >= 200) ? 'expressive' : 'conversational',
    continuous: saved?.continuous !== false,
    speaker: speakers.find(speaker => speaker.id === saved?.speaker)?.id ??
      speakers.find(speaker => speaker.id === 110)?.id ?? speakers[0]?.id ?? 0,
    speed: Number.isFinite(speed) ? Math.max(0.7, Math.min(1.4, speed)) : 1,
    volume: Number.isFinite(volume) ? Math.max(0, Math.min(100, volume)) : 100
  }
}

export function saveVoicePreferences(preferences: VoicePreferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences))
  } catch {
    // The settings still work for the open dialog if storage is unavailable.
  }
}

export async function readVoice(
  owner: object,
  text: string,
  preferences: VoicePreferences,
  reportError: (message: string) => void
): Promise<void> {
  if (!text.trim()) return
  const current = claimVoice(owner, 'playback')
  if (!current) return
  try {
    await speakTurn(text, preferences, current.controller.signal)
  } catch (err) {
    if (!current.controller.signal.aborted) reportError(cleanIpcError(err, 'Could not play voice audio.'))
  } finally {
    finishVoice(current)
  }
}

export async function speakTurn(text: string, { speaker, speed, volume, delivery }: VoicePreferences, parent: AbortSignal,
  output?: (control?: OutputControl) => void, feedback?: { meters: VoiceMeters; phrase: (text: string) => void }): Promise<void> {
  const lifetime = new AbortController()
  const signal = AbortSignal.any([parent, lifetime.signal])
  signal.throwIfAborted()
  let context: AudioContext | undefined
  const close = (): void => {
    if (context && context.state !== 'closed') void context.close().catch(() => {})
  }
  try {
    context = new AudioContext()
    const gain = context.createGain()
    gain.gain.value = volume / 100
    gain.connect(context.destination)
    if (feedback) feedback.meters.reply = monitor(gain)
    signal.addEventListener('abort', close, { once: true })
    await context.resume()
    signal.throwIfAborted()
    let playing = Promise.resolve()
    let resumeAt = 0
    for (const chunk of spokenPhrases(text, delivery)) {
      signal.throwIfAborted()
      const { rate, restMs } = deliveryFor(chunk, speed, delivery)
      const audio = await window.orgai.voice.speak({ text: chunk, speaker, speed: rate })
      await playing
      signal.throwIfAborted()
      // Synthesis of the next chunk overlaps playback. Count that time toward the pause.
      const remaining = resumeAt - performance.now()
      if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining))
      signal.throwIfAborted()
      // A probe can suspend the shared output just as the preceding clip ends.
      // Queue resume even if the pending suspend has not updated state yet.
      await context.resume()
      signal.throwIfAborted()
      playing = playChunk(context, gain, audio, signal, speaker >= 100 ? rate : 1, control => {
        output?.(control)
        if (control) feedback?.phrase(chunk)
      }).finally(() => {
        resumeAt = performance.now() + restMs
        output?.()
      })
      void playing.catch(() => {})
    }
    await playing
  } finally {
    if (feedback) feedback.meters.reply = undefined
    lifetime.abort()
    signal.removeEventListener('abort', close)
    close()
  }
}
