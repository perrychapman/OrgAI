import type { StudioSpeech, VoiceAudio } from '@shared/types'
import { studioPauses } from './studioPauses'
import { speechTempo } from './speechTempo'
import type { OutputControl } from './playbackGate'

export interface StudioPhrase {
  caption: string
  input: StudioSpeech
}

// Priors are median active RMS from stock calibration lines. Accumulate voiced
// energy over a whole phrase, with a short prior to avoid boosting a breath.
// The gain can move at most about 1 dB per 480 ms and never jumps at a seam.
const typicalRms: Record<number, number> = { 400: .125, 402: .134, 404: .121, 406: .095, 408: .096, 409: .110 }
export function studioLevel(speaker: number): (samples: Float32Array) => Float32Array<ArrayBuffer> {
  let count = 8500
  let energy = (typicalRms[speaker] ?? .1) ** 2 * count
  let previous: number | undefined
  return samples => {
    for (const x of samples) {
      if (Math.abs(x) < .003) continue
      energy += x * x
      count++
    }
    const target = Math.min(2.25, Math.max(.7, .114 / Math.sqrt(energy / count)))
    const from = previous ?? target
    const limit = .11 * samples.length / 11520
    const to = Math.min(from * (1 + limit), Math.max(from * (1 - limit), target))
    previous = to
    const scaled = new Float32Array(samples.length)
    const step = (to - from) / Math.max(1, samples.length - 1)
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i] * (from + i * step)
      scaled[i] = Math.abs(v) <= .765 ? v : Math.sign(v) * (.765 + .14 * Math.tanh((Math.abs(v) - .765) / .14))
    }
    return scaled
  }
}

interface Playback {
  context: AudioContext
  gain: GainNode
  signal: AbortSignal
  output?: (control?: OutputControl) => void
  current?: () => boolean
  phrase?: (caption: string) => void
}

function checkPlaybackTime(context: AudioContext, when: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    let timer: ReturnType<typeof setTimeout>
    function finish() {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    function check() {
      if (signal.aborted || context.currentTime >= when) return finish()
      timer = setTimeout(check, 35)
    }
    signal.addEventListener('abort', finish, { once: true })
    check()
  })
}

/** Schedule PCM against a single audio clock. Suspending for an interruption
 * freezes every scheduled block, including any that arrive during the probe. */
export async function playStudio(
  phrases: Iterable<StudioPhrase>, { context, gain, signal, output, current, phrase }: Playback
): Promise<void> {
  const sources = new Set<AudioBufferSourceNode>()
  const lifetime = new AbortController()
  const active = AbortSignal.any([signal, lifetime.signal])
  let narrator: { id: number; adjust: ReturnType<typeof studioLevel> } | undefined
  let until = 0
  let previous = ''
  let audible = false
  let obsolete = false
  let failure: Error | undefined
  const stop = () => {
    for (const source of sources) {
      source.onended = null
      try { source.stop() } catch { /* Already stopped. */ }
      source.disconnect()
    }
    sources.clear()
  }
  active.addEventListener('abort', stop, { once: true })
  const control = {
    pause: () => context.suspend(),
    resume: () => { if (!active.aborted) void context.resume().catch(() => {}) }
  }
  try {
    for (const { caption, input } of phrases) {
      // Bound how far a long read can get ahead of what the listener hears.
      await checkPlaybackTime(context, until - 1.1, active)
      active.throwIfAborted()
      if (current && !current()) return
      let first = true
      // Keep one acoustic level across all paragraphs. A late preference
      // refresh must not change the narrator in the middle of an answer.
      narrator ??= { id: input.speaker, adjust: studioLevel(input.speaker) }
      if (narrator.id !== input.speaker) throw new Error('Voice changed during playback.')
      const { adjust } = narrator
      const tempo = speechTempo(input.speed)
      const pauses = studioPauses()
      const queue: VoiceAudio[] = []
      const started = performance.now()
      let minimum = 1
      let firstPacketAt = 0
      function schedule() {
        if (active.aborted || obsolete || failure) return
        for (const audio of queue.splice(0)) {
          if (first && current && !current()) {
            obsolete = true
            void window.orgai.voice.cancel().catch(() => {})
            return
          }
          const pcm = adjust(audio.samples)
          const buffer = context.createBuffer(1, pcm.length, audio.sampleRate)
          buffer.copyToChannel(pcm, 0)
          const source = context.createBufferSource()
          source.buffer = buffer
          source.connect(gain)
          source.onended = () => {
            sources.delete(source)
            source.disconnect()
          }
          if (first && audible) until += /[.!?…][”"']?$/.test(previous) ? .125 : .045
          const at = Math.max(until, context.currentTime + .025)
          sources.add(source)
          source.start(at)
          until = at + buffer.duration
          if (first) {
            if (!audible) {
              audible = true
              output?.(control)
            }
            void checkPlaybackTime(context, at, active).then(() => { if (!active.aborted) phrase?.(caption) })
            first = false
          }
        }
      }
      try {
        await window.orgai.voice.stream(input, audio => {
          if (active.aborted || obsolete || failure) return
          try {
            // A slow first packet can be startup alone. Measure subsequent
            // packets before deciding to wait for the whole bounded phrase.
            if (first && !queue.length) {
              firstPacketAt = performance.now()
              const firstMs = firstPacketAt - started
              minimum = firstMs > 850 ? 3 : firstMs > 520 || input.speed > 1.2 ? 2 : 1
            }
            const samples = tempo(pauses(audio.samples))
            if (samples.length) queue.push({ samples, sampleRate: audio.sampleRate })
            if (first && minimum === 3 && queue.length === 3) {
              const availableMs = queue.slice(1).reduce((ms, part) => ms + 1000 * part.samples.length / part.sampleRate, 0)
              // If synthesis is well below playback speed, a few packets
              // cannot prevent repeated mid-word gaps. Stop still cancels.
              if (performance.now() - firstPacketAt > availableMs * 1.35) minimum = Infinity
            }
            if (!first || queue.length >= minimum) schedule()
          } catch {
            failure = new Error('Could not play the Studio voice.')
            void window.orgai.voice.cancel().catch(() => {})
          }
        })
      } catch (error) {
        if (obsolete) return
        throw failure ?? error
      }
      if (failure) throw failure
      active.throwIfAborted()
      const tail = tempo()
      if (tail.length) queue.push({ samples: tail, sampleRate: 24_000 })
      schedule()
      if (obsolete) return
      if (first) throw new Error('The Studio voice returned no audio.')
      previous = caption
    }
    await checkPlaybackTime(context, until + .04, active)
  } finally {
    lifetime.abort()
    if (audible) output?.()
  }
}
