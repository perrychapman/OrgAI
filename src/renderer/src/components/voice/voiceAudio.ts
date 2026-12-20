import type { VoiceAudio } from '@shared/types'
import { liveDictation } from './liveDictation'
import { speechOnly } from './voiceNoise'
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
  pauseMs: number
  respond: () => Promise<void>
}

async function listen(stream: MediaStream, signal: AbortSignal, onStart: (stop: () => void) => void,
  onStop: () => void, preview: (text: string) => void, commit: (text: string) => void, turn?: Turn): Promise<string> {
  const context = new AudioContext({ sampleRate: SAMPLE_RATE })
  const track = stream.getAudioTracks()[0]
  let node: AudioWorkletNode | undefined
  const close = (): void => {
    stopTracks(stream)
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
      let muted = false
      async function respond(): Promise<void> {
        if (!turn || ended || muted) return
        muted = true
        track.enabled = false
        onStop()
        const last = await session.stop()
        signal.throwIfAborted()
        if (ended) return
        commit(last)
        await turn.respond()
        // Drop speaker decay and queued frames before opening a fresh turn.
        await new Promise(resolve => setTimeout(resolve, 220))
        if (signal.aborted || ended) return
        capture.port.postMessage('flush')
      }
      const createSession = (): ReturnType<typeof liveDictation> => liveDictation(signal, pcm => window.orgai.voice.transcribe(pcm), preview, commit, fail, () => {
        ended = true
        close()
        onStop()
        void session.stop().then(text => {
          if (!signal.aborted && text) commit(text)
          fail(new Error('The microphone stopped because transcription fell behind. Check your draft and repeat any missing words.'))
        }, fail)
      }, turn && { pauseMs: turn.pauseMs, end: () => { void respond().catch(fail) } })
      let session = createSession()
      capture.port.onmessage = event => {
        if (ended || signal.aborted) return
        if (event.data === 'flushed') {
          try {
            onStart(stop)
            if (ended || signal.aborted) return
            session = createSession()
            track.enabled = true
            muted = false
          } catch (error) {
            fail(error)
          }
        } else if (!muted) session.push(event.data)
      }
      capture.onprocessorerror = () => fail(new Error('Microphone processing stopped.'))
      track.onended = () => fail(new Error('The microphone disconnected.'))
      signal.addEventListener('abort', () => fail(signal.reason), { once: true })
      const rumble = context.createBiquadFilter()
      rumble.type = 'highpass'
      rumble.frequency.value = 80
      source.connect(rumble).connect(capture).connect(context.destination)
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
  await window.orgai.voice.arm()
  signal.throwIfAborted()
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false
    })
  } catch {
    throw new Error('Could not access the microphone. Check your microphone permissions and try again.')
  }
  try {
    signal.throwIfAborted()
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
    stopTracks(stream)
  }
}

/** Plays one PCM chunk and resolves at its end or on cancellation. */
export function playChunk(context: AudioContext, gain: GainNode, audio: VoiceAudio, signal: AbortSignal, rate = 1): Promise<void> {
  signal.throwIfAborted()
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
    } catch (err) {
      cleanup()
      reject(err)
    }
  })
}
