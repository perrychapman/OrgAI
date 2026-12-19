import type { VoiceState } from '@shared/types'
import { cleanIpcError } from '../../lib/ipcError'
import { playChunk } from './voiceAudio'
import { claimVoice, finishVoice } from './voiceSession'
import { speechChunks } from './voiceText'

export interface VoicePreferences {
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
  const speed = saved?.speed ?? 1
  const volume = saved?.volume ?? 100
  return {
    continuous: saved?.continuous !== false,
    speaker: speakers.find(speaker => speaker.id === saved?.speaker)?.id ?? speakers[0]?.id ?? 0,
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
  { speaker, speed, volume }: VoicePreferences,
  reportError: (message: string) => void
): Promise<void> {
  if (!text.trim()) return
  const current = claimVoice(owner, 'playback')
  if (!current) return
  const { signal } = current.controller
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
    for (const chunk of speechChunks(text)) {
      const audio = await window.orgai.voice.speak({ text: chunk, speaker, speed })
      await playChunk(context, gain, audio, signal)
      signal.throwIfAborted()
    }
  } catch (err) {
    if (!signal.aborted) reportError(cleanIpcError(err, 'Could not play voice audio.'))
  } finally {
    signal.removeEventListener('abort', close)
    close()
    finishVoice(current)
  }
}
