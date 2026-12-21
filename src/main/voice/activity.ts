import { createRequire } from 'node:module'
import { microphoneOnset } from './activityOnset'
import { resolveVoiceEngine } from './native'

interface VoiceDetector {
  acceptWaveform(samples: Float32Array): void
  isDetected(): boolean
  isEmpty(): boolean
  pop(): void
  reset(): void
}

const loadNative = createRequire(import.meta.url)

/** One detector per capture stream. The caller owns model integrity and lifecycle. */
export function createVoiceActivity(modelPath: string): (samples: Float32Array | null) => boolean {
  const engine = resolveVoiceEngine()
  if (!engine) throw new Error('Local voice activity detector unavailable.')
  const { Vad } = loadNative(engine)
  const detector: VoiceDetector = new Vad({
    sileroVad: {
      model: modelPath, threshold: .5, minSpeechDuration: .064, minSilenceDuration: .128,
      windowSize: 512, maxSpeechDuration: 12
    },
    sampleRate: 16_000, numThreads: 1, provider: 'cpu'
  }, 15)

  let onset = microphoneOnset()
  return samples => {
    if (samples === null) {
      detector.reset()
      onset = microphoneOnset()
      return false
    }
    const frame = onset(samples)
    if (!frame.length) return false
    detector.acceptWaveform(frame)
    // The recognizer owns the original audio. Discard segments the native VAD
    // emits so it cannot accumulate PCM across a long conversation.
    while (!detector.isEmpty()) detector.pop()
    return detector.isDetected()
  }
}
