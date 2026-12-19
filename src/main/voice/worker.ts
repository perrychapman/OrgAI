import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { VoiceReply, VoiceRequest } from './workerClient'
import { WHISPER, KOKORO } from './models'
import { resolveVoiceEngine } from './native'

interface OfflineRecognizer {
  createStream(): { acceptWaveform(args: { sampleRate: number; samples: Float32Array }): void }
  decode(stream: unknown): void
  getResult(stream: unknown): { text: string }
}

interface OfflineTts {
  generate(args: { text: string; generationConfig: unknown; enableExternalBuffer: false }): { samples: Float32Array; sampleRate: number }
}

const loadNative = createRequire(import.meta.url)
const directory = process.argv[2]
const engine = resolveVoiceEngine()
if (!engine) throw new Error('Local voice native engine unavailable.')
const sherpa = loadNative(engine)
let recognizer: OfflineRecognizer | undefined
let tts: OfflineTts | undefined

function transcribe(samples: Float32Array): VoiceReply {
  recognizer ??= new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16_000, featureDim: 80 },
    modelConfig: {
      whisper: {
        encoder: join(directory, WHISPER.encoder),
        decoder: join(directory, WHISPER.decoder),
        language: 'en',
        task: 'transcribe'
      },
      tokens: join(directory, WHISPER.tokens),
      numThreads: 2,
      provider: 'cpu',
      debug: false
    },
    decodingMethod: 'greedy_search'
  }) as OfflineRecognizer
  const stream = recognizer.createStream()
  stream.acceptWaveform({ sampleRate: 16_000, samples })
  recognizer.decode(stream)
  return { kind: 'transcribe', text: recognizer.getResult(stream).text.trim() }
}

function speak({ input }: Extract<VoiceRequest, { kind: 'speak' }>): VoiceReply {
  tts ??= new sherpa.OfflineTts({
    model: {
      kokoro: {
        model: join(directory, KOKORO.model),
        voices: join(directory, KOKORO.voices),
        tokens: join(directory, KOKORO.tokens),
        lexicon: join(directory, KOKORO.lexicon)
      },
      numThreads: 2,
      provider: 'cpu',
      debug: false
    },
    maxNumSentences: 1,
    ruleFsts: join(directory, KOKORO.rules)
  }) as OfflineTts
  const generationConfig = new sherpa.GenerationConfig({ sid: input.speaker, speed: input.speed })
  const audio = tts.generate({ text: input.text, generationConfig, enableExternalBuffer: false })
  if (!(audio.samples instanceof Float32Array) || !audio.samples.length || audio.sampleRate !== 24_000) {
    throw new Error('Invalid generated audio.')
  }
  return { kind: 'speak', audio }
}

process.on('message', (request: VoiceRequest) => {
  try {
    const reply = request.kind === 'transcribe' ? transcribe(request.samples) : speak(request)
    process.send?.(reply)
  } catch {
    process.send?.({ kind: 'error' } satisfies VoiceReply)
  }
})
process.on('disconnect', () => process.exit(0))
