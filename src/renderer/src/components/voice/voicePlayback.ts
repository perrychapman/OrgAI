import type { VoiceState } from '@shared/types'
import { cleanIpcError } from '../../lib/ipcError'
import { playChunk } from './voiceAudio'
import { claimVoice, finishVoice } from './voiceSession'
import { speechChunks } from './voiceText'

export interface VoicePreferences {
  pauseMs?: number
  delivery?: 'steady' | 'conversational'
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
    delivery: saved?.delivery === 'steady' ? 'steady' : 'conversational',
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

export async function speakTurn(text: string, { speaker, speed, volume, delivery }: VoicePreferences, signal: AbortSignal): Promise<void> {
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
    signal.addEventListener('abort', close, { once: true })
    await context.resume()
    signal.throwIfAborted()
    const pieces = delivery === 'steady' ? [text] : text.split(/(?<=[.!?])\s+(?=[A-Z])/)
    let playing = Promise.resolve()
    for (const piece of pieces) for (const chunk of speechChunks(piece)) {
      signal.throwIfAborted()
      const emphasis = delivery === 'steady' ? 1 : /[?!]$/.test(chunk) ? 1.04 : /[:,]$/.test(chunk) ? 0.96 : 1
      const rate = Math.min(1.4, Math.max(0.7, speed * emphasis))
      const audio = await window.orgai.voice.speak({ text: chunk, speaker, speed: rate })
      await playing
      signal.throwIfAborted()
      playing = playChunk(context, gain, audio, signal, speaker >= 100 ? rate : 1)
      void playing.catch(() => {})
    }
    await playing
  } finally {
    signal.removeEventListener('abort', close)
    close()
  }
}
