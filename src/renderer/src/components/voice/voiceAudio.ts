import type { VoiceAudio } from '@shared/types'
import { rememberMicrophones } from './voiceDevices'
import { activityQueue } from './activityQueue'
import { liveDictation } from './liveDictation'
import type { OutputControl } from './playbackGate'
import { speechOnly, sustainedLevel } from './voiceNoise'
import { monitor, type VoiceMeters } from './voiceSignal'
import processorUrl from './captureProcessor.js?url&no-inline'

const CAPTURE_SECONDS = 30
const SAMPLE_RATE = 16_000
const MAX_CAPTURE_BYTES = 2 * 1024 * 1024

/** Takes decoded channels at 16 kHz and bounds the audio that leaves the renderer. */
export function monoSamples(channels: Float32Array[]): Float32Array {
  const size = Math.min(channels[0]?.length ?? 0, SAMPLE_RATE * CAPTURE_SECONDS)
  const samples = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    let sum = 0
    for (const channel of channels) sum += Number.isFinite(channel[i]) ? channel[i] : 0
    samples[i] = Math.max(-1, Math.min(1, sum / channels.length))
  }
  return samples
}

function stopTracks(stream: MediaStream): void {
  stream.getTracks().forEach(track => track.stop())
}

function record(
  stream: MediaStream,
  signal: AbortSignal,
  onStart: (stop: () => void) => void,
  onStop: () => void
): Promise<Blob> {
  const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64_000 })
  return new Promise((resolve, reject) => {
    const chunks: Blob[] = []
    let bytes = 0
    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    const cleanup = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      recorder.ondataavailable = recorder.onstop = recorder.onerror = null
      stopTracks(stream)
    }
    const fail = (error: unknown): void => {
      cleanup()
      if (recorder.state === 'recording') recorder.stop()
      reject(error)
    }
    const abort = (): void => fail(signal.reason)
    const stop = (): void => {
      if (recorder.state !== 'recording' || stopped) return
      stopped = true
      clearTimeout(timer)
      recorder.stop()
      stopTracks(stream)
      onStop()
    }
    recorder.ondataavailable = ({ data }) => {
      bytes += data.size
      if (bytes > MAX_CAPTURE_BYTES) {
        fail(new Error('The recording was too large. Try a shorter recording.'))
      } else if (data.size) {
        chunks.push(data)
      }
    }
    recorder.onstop = () => {
      cleanup()
      if (stopped) resolve(new Blob(chunks, { type: recorder.mimeType }))
      else reject(new Error('The microphone disconnected.'))
    }
    recorder.onerror = () => fail(new Error('Could not record audio.'))
    signal.addEventListener('abort', abort, { once: true })
    try {
      recorder.start(250)
    } catch {
      fail(new Error('Could not start the microphone.'))
      return
    }
    timer = setTimeout(stop, CAPTURE_SECONDS * 1000)
    onStart(stop)
  })
}

interface Turn {
  meters?: VoiceMeters
  checkStart?: (pcm: Float32Array, text: string, current: AbortSignal) => Promise<string>
  onReset?: (reset: (leavingDecision: boolean) => void) => void
  onQuiet?: () => void
  attach: (flush: () => Promise<void>) => void
  filter: (frame: Float32Array, active?: boolean) => Float32Array[]
  input?: string
  detectSpeech?: boolean
  pauseMs: number
  adaptive?: boolean
  begin: () => void
  ready: () => Promise<void>
  respond: (buffered: readonly Float32Array[]) => 'clarify' | void
}

async function listen(stream: MediaStream, signal: AbortSignal, onStart: (stop: () => void) => void,
  onStop: () => void, preview: (text: string) => void, commit: (text: string) => void, turn?: Turn): Promise<string> {
  const context = new AudioContext({ sampleRate: SAMPLE_RATE })
  const track = stream.getAudioTracks()[0]
  let node: AudioWorkletNode | undefined
  let detection: ReturnType<typeof activityQueue> | undefined
  const close = (): void => {
    detection?.close()
    stopTracks(stream)
    if (turn?.meters) {
      turn.meters.mic = undefined
      turn.meters.pause = 0
    }
    node?.port.close()
    node?.disconnect()
    if (context.state !== 'closed') void context.close().catch(() => {})
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    await context.audioWorklet.addModule(processorUrl)
    await context.resume()
    signal.throwIfAborted()
    const capture = new AudioWorkletNode(context, 'orgai-capture')
    node = capture
    const source = context.createMediaStreamSource(stream)
    return await new Promise<string>((resolve, reject) => {
      let ended = false
      const fail = (err: unknown): void => {
        ended = true
        reject(err)
      }
      let finishing = false
      let segment = new AbortController()
      const backlog: Float32Array[] = []
      const activity = new WeakMap<Float32Array, boolean>()
      const push = (frame: Float32Array) => session.push(frame, activity.get(frame))
      async function respond(): Promise<void> {
        if (!turn || ended || finishing) return
        finishing = true
        onStop()
        const original = segment
        let last: string
        try { last = await session.stop() } catch (error) {
          if (original.signal.aborted) return
          throw error
        }
        if (original !== segment) return
        signal.throwIfAborted()
        if (ended) return
        commit(last)
        const response = turn.respond(backlog)
        if (original !== segment) return
        signal.throwIfAborted()
        // Audio collected while the ambiguous turn was being transcribed
        // predates the question. It cannot be an answer to that question.
        if (response === 'clarify') backlog.length = 0
        session = createSession()
        finishing = false
        while (!ended && !finishing && backlog.length) push(backlog.shift()!)
      }
      const createSession = (current = AbortSignal.any([signal, segment.signal])): ReturnType<typeof liveDictation> => liveDictation(current, async (pcm, final) => {
        if (turn) await turn.ready()
        current.throwIfAborted()
        const text = await window.orgai.voice.transcribe(pcm)
        current.throwIfAborted()
        return final && turn?.checkStart ? turn.checkStart(pcm, speechOnly(text), current) : text
      }, preview, commit, fail, () => {
        ended = true
        close()
        onStop()
        void session.stop().then(text => {
          if (!signal.aborted && text) commit(text)
          fail(new Error('The microphone stopped because transcription fell behind. Check your draft and repeat any missing words.'))
        }, fail)
      }, turn && {
        pauseMs: turn.pauseMs, adaptive: turn.adaptive, begin: turn.begin, end: () => { void respond().catch(fail) },
        onPause: fraction => { if (turn.meters) turn.meters.pause = fraction }
      })
      let session = createSession()
      const flushes: Array<() => void> = []
      const flush = () => new Promise<void>(resolve => {
        if (signal.aborted || ended) return resolve()
        flushes.push(resolve)
        capture.port.postMessage('flush')
      })
      turn?.attach(flush)
      let draining = false
      let quietSamples = 0
      let requiredQuiet = 0
      turn?.onReset?.(leavingDecision => {
        // No pre-roll, partial transcript or in-flight decode may cross a
        // decision boundary. Preserve the original track and detector.
        if (ended || signal.aborted) return
        segment.abort()
        const fresh = new AbortController()
        segment = fresh
        backlog.length = 0
        session = createSession()
        finishing = false
        draining = true
        quietSamples = 0
        // A sentence can span the click that closes a card. Wait for a
        // complete end-of-turn pause, including the longest adaptive pause.
        requiredQuiet = leavingDecision ? SAMPLE_RATE * (turn.adaptive ? Math.max(1800, turn.pauseMs) : turn.pauseMs) / 1000 : 0
        if (turn.meters) turn.meters.pause = 0
        void flush().then(() => {
          if (segment !== fresh) return
          draining = false
          quietSamples = requiredQuiet
        })
      })
      const accept = (pcm: Float32Array, active?: boolean) => {
        if (draining) return
        if (quietSamples > 0) {
          quietSamples = (active ?? sustainedLevel(pcm) > .008) ? requiredQuiet : quietSamples - pcm.length
          if (quietSamples <= 0) turn?.onQuiet?.()
          return
        }
        if (active !== undefined) activity.set(pcm, active)
        try {
          for (const frame of turn ? turn.filter(pcm, active) : [pcm]) {
            if (!finishing) push(frame)
            else if (backlog.length < 156) backlog.push(frame)
            else throw new Error('Transcription fell behind. Voice stopped. Repeat your last message.')
          }
        } catch (error) {
          fail(error)
        }
      }
      if (turn?.detectSpeech) {
        detection = activityQueue(frame => window.orgai.voice.activity(frame), accept, fail)
        detection.push(() => {})
      }
      capture.port.onmessage = event => {
        if (ended || signal.aborted) return
        if (event.data === 'flushed') {
          const complete = flushes.shift()
          if (detection && complete) detection.push(complete)
          else complete?.()
        } else if (detection) detection.push(event.data)
        else accept(event.data)
      }
      capture.onprocessorerror = () => fail(new Error('Microphone processing stopped.'))
      track.onended = () => fail(new Error('The microphone disconnected.'))
      signal.addEventListener('abort', () => fail(signal.reason), { once: true })
      const rumble = context.createBiquadFilter()
      rumble.type = 'highpass'
      rumble.frequency.value = 80
      source.connect(rumble).connect(capture).connect(context.destination)
      if (turn?.meters) turn.meters.mic = monitor(rumble)
      function stop(): void {
        if (ended) return
        ended = true
        close()
        onStop()
        resolve(session.stop())
      }
      onStart(stop)
    })
  } finally {
    signal.removeEventListener('abort', close)
    track.onended = null
    close()
  }
}

export async function captureVoice(
  signal: AbortSignal,
  onStart: (stop: () => void) => void,
  onStop: () => void,
  preview?: (text: string) => void,
  commit?: (text: string) => void,
  turn?: Turn
): Promise<string> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This window cannot access the microphone.')
  const detectSpeech = turn?.detectSpeech === true
  let stream: MediaStream | undefined
  try {
    await window.orgai.voice.arm(detectSpeech)
    signal.throwIfAborted()
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1, echoCancellation: true, noiseSuppression: true,
          ...(turn?.input ? { deviceId: { exact: turn.input } } : {})
        }, video: false
      })
    } catch {
      if (turn?.input) throw new Error('Could not use that microphone. Reconnect it or choose System default in Voice preferences.')
      throw new Error('Could not access the microphone. Check your microphone permissions and try again.')
    }
    signal.throwIfAborted()
    if (turn) rememberMicrophones(stream)
    if (preview && commit) return await listen(stream, signal, onStart, onStop, preview, commit, turn)
    const clip = await record(stream, signal, onStart, onStop)
    signal.throwIfAborted()
    if (!clip.size) return ''
    const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE)
    const buffer = await decoder.decodeAudioData(await clip.arrayBuffer())
    signal.throwIfAborted()
    const pcm = monoSamples(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)))
    return pcm.length ? speechOnly(await window.orgai.voice.transcribe(pcm)) : ''
  } finally {
    if (stream) stopTracks(stream)
    if (detectSpeech) void window.orgai.voice.endActivity().catch(() => {})
  }
}

// Chromium's media player stretches time independently of pitch. Keep the audio
// in memory and use the existing media-src data: policy for custom speeds.
export function waveBytes({ samples, sampleRate }: VoiceAudio): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const tag = (offset: number, value: string) => bytes.set(new TextEncoder().encode(value), offset)
  tag(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, bytes.length - 44, true)
  samples.forEach((sample, i) => view.setInt16(44 + i * 2, Math.round(Math.min(1, Math.max(-1, sample)) * 32767), true))
  return bytes
}

function stretch(audio: VoiceAudio, signal: AbortSignal, rate: number, context: AudioContext, gain: GainNode, output?: (control?: OutputControl) => void): Promise<void> {
  const bytes = waveBytes(audio)
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 24576) chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))))
  const player = new Audio('data:audio/wav;base64,' + chunks.join(''))
  player.preservesPitch = true
  player.playbackRate = rate
  const source = context.createMediaElementSource(player)
  source.connect(gain)
  return new Promise((resolve, reject) => {
    const stop = () => {
      player.onended = player.onerror = null
      signal.removeEventListener('abort', stop)
      player.pause()
      source.disconnect()
      player.removeAttribute('src')
      player.load()
      resolve()
    }
    const failed = () => {
      reject(new Error('Could not play speech at this speed.'))
      stop()
    }
    signal.addEventListener('abort', stop, { once: true })
    player.onended = stop
    player.onerror = failed
    const play = () => {
      void player.play().catch(err => {
        if (!player.paused || err.name !== 'AbortError') failed()
      })
    }
    output?.({
      pause: async () => {
        player.pause()
        await context.suspend()
      },
      resume: () => {
        void context.resume().then(() => { if (!signal.aborted) play() }, failed)
      }
    })
    play()
  })
}

/** Plays one PCM chunk and resolves at its end or on cancellation. */
export function playChunk(context: AudioContext, gain: GainNode, audio: VoiceAudio, signal: AbortSignal, rate = 1, output?: (control?: OutputControl) => void): Promise<void> {
  signal.throwIfAborted()
  if (rate !== 1) return stretch(audio, signal, rate, context, gain, output)
  const buffer = context.createBuffer(1, audio.samples.length, audio.sampleRate)
  buffer.copyToChannel(new Float32Array(audio.samples), 0)
  const source = context.createBufferSource()
  source.playbackRate.value = rate
  source.buffer = buffer
  source.connect(gain)
  return new Promise((resolve, reject) => {
    const cleanup = (): void => {
      source.onended = null
      signal.removeEventListener('abort', abort)
      source.disconnect()
    }
    const abort = (): void => {
      source.stop()
      cleanup()
      resolve()
    }
    source.onended = () => { cleanup(); resolve() }
    signal.addEventListener('abort', abort, { once: true })
    try {
      source.start()
      output?.({ pause: () => context.suspend(), resume: () => { void context.resume().catch(() => {}) } })
    } catch (err) {
      cleanup()
      reject(err)
    }
  })
}
