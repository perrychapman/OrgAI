import type { VoiceAudio, VoiceState } from '@shared/types'
import { VOICE_CUES } from '@shared/voiceCues'
import { cleanIpcError } from '../../lib/ipcError'
import { playChunk } from './voiceAudio'
import { claimVoice, finishVoice } from './voiceSession'
import { deliveryFor, SPEECH_CHUNK_LIMIT, spokenPhrases, type Delivery } from './voiceText'
import { pronunciations } from './pronunciations'
import { monitor, type VoiceMeters } from './voiceSignal'
import type { OutputControl } from './playbackGate'

export interface VoicePreferences {
  pronunciations?: string
  version?: number
  output?: string
  interruptible?: boolean
  greeting?: boolean
  progress?: boolean
  pauseMs?: number
  adaptive?: boolean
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
  const natural = speakers.some(s => s.id === 324)
  // Offer a direct neural counterpart on first upgrade. Once a speaker is
  // selected here, including a classic voice, that exact choice wins.
  const upgrades: Record<number, number> = { 200: 324, 201: 321, 202: 303, 203: 316 }
  const selected = natural && !saved?.version ? upgrades[saved?.speaker ?? 200] ?? saved?.speaker : saved?.speaker
  const speed = speakers.some(s => s.id === selected) ? saved?.speed ?? 1 : 1
  const volume = saved?.volume ?? 100
  return {
    version: 2,
    pronunciations: typeof saved?.pronunciations === 'string' ? saved.pronunciations.slice(0, 2800) : '',
    output: typeof saved?.output === 'string' && saved.output.length <= 256 ? saved.output : '',
    interruptible: saved?.interruptible !== false,
    greeting: saved?.greeting !== false,
    progress: saved?.progress !== false,
    pauseMs: [800, 1200, 1800, 2500].find(ms => ms === saved?.pauseMs) ?? 1200,
    adaptive: saved?.adaptive === true || (saved?.adaptive === undefined && saved?.pauseMs === undefined),
    delivery: saved?.delivery === 'steady' || saved?.delivery === 'conversational' || saved?.delivery === 'expressive'
      ? saved.delivery : speakers.some(s => s.id >= 200) ? 'expressive' : 'conversational',
    continuous: saved?.continuous !== false,
    speaker: speakers.find(speaker => speaker.id === selected)?.id ?? speakers.find(s => s.id === 324)?.id ??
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
  reportError: (message: string) => void,
  feedback?: PlaybackFeedback
): Promise<void> {
  if (!text.trim()) return
  const current = claimVoice(owner, 'playback')
  if (!current) return
  try {
    await speakTurn(text, preferences, current.controller.signal, undefined, feedback)
  } catch (err) {
    if (!current.controller.signal.aborted) reportError(cleanIpcError(err, 'Could not play voice audio.'))
  } finally {
    finishVoice(current)
  }
}

interface PlaybackFeedback {
  meters: VoiceMeters
  phrase: (text: string) => void
  current?: () => boolean
  clarification?: boolean
}

// These are fixed questions rendered by the same local model. Load one clip
// only when requested. Never cache the user's speech or a model response.
const clips = import.meta.glob<string>('./cues/*.ogg', { query: '?inline', import: 'default' })
async function preparedQuestion(text: string, speaker: number, rate: number): Promise<VoiceAudio | undefined> {
  if (speaker < 300 || rate !== .96) return
  const cue = Object.entries(VOICE_CUES).find(([, line]) => line === text)?.[0]
  if (!cue) return
  const load = clips['./cues/' + speaker + '-' + cue + '.ogg']
  if (!load) return
  try {
    const url = await load()
    if (!url.startsWith('data:audio/ogg;base64,')) return
    const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), c => c.charCodeAt(0))
    const decoder = new OfflineAudioContext(1, 1, 24000)
    const decoded = await decoder.decodeAudioData(bytes.buffer)
    return { samples: decoded.getChannelData(0), sampleRate: decoded.sampleRate }
  } catch {
    // Missing decoder support or a damaged clip falls back to local synthesis.
    return
  }
}

/** Bring quiet clips toward a consistent listening level without clipping
 * speech peaks or overriding a user's chosen volume. */
export function speechGain(samples: Float32Array): number {
  let energy = 0
  let voiced = 0
  let peak = 0
  for (const sample of samples) {
    const x = Math.abs(sample)
    peak = Math.max(peak, x)
    if (x < 0.003) continue
    voiced++
    energy += x * x
  }
  if (!voiced || !Number.isFinite(peak)) throw new Error('The voice returned no sound. Try a different speaker in Voice preferences.')
  return Math.min(3.2, 0.97 / peak, Math.max(0.74, 0.115 / Math.sqrt(energy / voiced)))
}

async function resumeOutput(context: AudioContext, device?: string): Promise<void> {
  async function start() {
    if (device) {
      try {
        const sink = context as AudioContext & { setSinkId: (id: string) => Promise<void> }
        await sink.setSinkId(device)
      } catch {
        throw new Error('That output is unavailable. Choose System default in Voice preferences.')
      }
    }
    await context.resume()
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([start(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Audio did not start. Check the output in Voice preferences.')), 3000)
    })])
  } finally { clearTimeout(timer) }
}

export async function speakTurn(text: string, { speaker, speed, volume, delivery, output: device, pronunciations: hints }: VoicePreferences, parent: AbortSignal,
  output?: (control?: OutputControl) => void, feedback?: PlaybackFeedback): Promise<void> {
  const lifetime = new AbortController()
  const signal = AbortSignal.any([parent, lifetime.signal])
  signal.throwIfAborted()
  let context: AudioContext | undefined
  let closing = false
  const close = (): void => {
    if (!context || closing || context.state === 'closed') return
    closing = true
    void context.close().catch(() => {})
  }
  try {
    if (!volume) throw new Error('Voice volume is zero. Raise it in Voice preferences.')
    context = new AudioContext()
    const gain = context.createGain()
    gain.gain.value = volume / 100
    gain.connect(context.destination)
    if (feedback) feedback.meters.reply = monitor(gain)
    signal.addEventListener('abort', close, { once: true })
    await resumeOutput(context, device)
    signal.throwIfAborted()
    let playing = Promise.resolve()
    let resumeAt = 0
    const dictionary = pronunciations(feedback?.clarification ? undefined : hints)
    for (const chunk of spokenPhrases(text, delivery)) {
      signal.throwIfAborted()
      const { rate, restMs } = deliveryFor(chunk, speed, delivery)
      const prepared = feedback?.clarification ? await preparedQuestion(chunk, speaker, rate) : undefined
      signal.throwIfAborted()
      const audio = prepared ?? await window.orgai.voice.speak({ text: dictionary.apply(chunk, SPEECH_CHUNK_LIMIT), speaker, speed: rate })
      await playing
      signal.throwIfAborted()
      // Synthesis of the next chunk overlaps playback. Count that time toward the pause.
      const remaining = resumeAt - performance.now()
      if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining))
      signal.throwIfAborted()
      // A probe can suspend the shared output just as the preceding clip ends.
      // Queue resume even if the pending suspend has not updated state yet.
      await resumeOutput(context)
      signal.throwIfAborted()
      if (feedback?.current && !feedback.current()) return
      gain.gain.value = volume / 100 * speechGain(audio.samples)
      playing = playChunk(context, gain, audio, signal, speaker >= 100 && speaker < 300 ? rate : 1, control => {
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
