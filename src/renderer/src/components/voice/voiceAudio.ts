import type { VoiceAudio } from '@shared/types'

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

export async function captureVoice(
  signal: AbortSignal,
  onStart: (stop: () => void) => void,
  onStop: () => void
): Promise<Float32Array> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This window cannot access the microphone.')
  await window.orgai.voice.arm()
  signal.throwIfAborted()
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false })
  } catch {
    throw new Error('Could not access the microphone. Check your microphone permissions and try again.')
  }
  try {
    signal.throwIfAborted()
    const clip = await record(stream, signal, onStart, onStop)
    signal.throwIfAborted()
    if (!clip.size) return new Float32Array()
    const decoder = new OfflineAudioContext(1, 1, SAMPLE_RATE)
    const buffer = await decoder.decodeAudioData(await clip.arrayBuffer())
    signal.throwIfAborted()
    return monoSamples(Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i)))
  } finally {
    stopTracks(stream)
  }
}

/** Plays one PCM chunk and resolves at its end or on cancellation. */
export function playChunk(context: AudioContext, gain: GainNode, audio: VoiceAudio, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const buffer = context.createBuffer(1, audio.samples.length, audio.sampleRate)
  buffer.copyToChannel(new Float32Array(audio.samples), 0)
  const source = context.createBufferSource()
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
