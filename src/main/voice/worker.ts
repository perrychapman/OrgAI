import { createRequire } from 'node:module'
import { availableParallelism } from 'node:os'
import { spokenEnglish } from '../../shared/voiceEnglish'
import { join } from 'node:path'
import type { VoiceReply, VoiceRequest } from './workerClient'
import { KOKORO, NATURAL_KOKORO, NATURAL_SPEAKERS, POCKET, VOICE_PROFILES, WHISPER } from './models'
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { resolveVoiceEngine } from './native'
import { loadNaturalLexicon, prepareNaturalText, TEAM_VOCABULARY } from './naturalText'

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
let pocket: OfflineTts | undefined
let seed: { speaker: number; samples: Float32Array } | undefined
type NaturalAccent = typeof NATURAL_SPEAKERS[number]['accent']
let natural: { accent: NaturalAccent; engine: OfflineTts; lexicon: ReadonlySet<string> } | undefined

function pocketVoice(speaker: number) {
  const file = (name: string) => join(directory, '..', 'voice-pocket-v1', POCKET, name)
  pocket ??= new sherpa.OfflineTts({
    model: {
      pocket: {
        lmFlow: file('lm_flow.int8.onnx'), lmMain: file('lm_main.int8.onnx'),
        encoder: file('encoder.onnx'), decoder: file('decoder.int8.onnx'),
        textConditioner: file('text_conditioner.onnx'), vocabJson: file('vocab.json'),
        tokenScoresJson: file('token_scores.json')
      },
      provider: 'cpu', numThreads: 2, debug: false
    },
    maxNumSentences: 1
  }) as OfflineTts
  // Only a fixed, locally synthesized reference. Never use captured or user-supplied audio.
  if (seed?.speaker !== speaker && speaker >= 200) {
    const profile = VOICE_PROFILES.find(item => item.id === speaker)
    if (!profile) throw new Error('Unknown voice.')
    const path = join(directory, '..', profile.file)
    if (statSync(path).size > 480044) throw new Error('Oversized reference.')
    const wav = readFileSync(path)
    if (createHash('sha256').update(wav).digest('hex') !== profile.sha256) throw new Error('Invalid voice reference.')
    // All pinned files are mono PCM16 at 24 kHz with a standard 44-byte header.
    const samples = new Float32Array((wav.length - 44) / 2)
    for (let i = 0; i < samples.length; i++) samples[i] = wav.readInt16LE(44 + i * 2) / 32768
    seed = { speaker, samples }
  } else if (seed?.speaker !== speaker) {
    const reference = kokoro().generate({
      text: "Good morning. I've checked the details, and everything is ready. Shall we get started?",
      generationConfig: new sherpa.GenerationConfig({ sid: speaker - 100, speed: 1 }),
      enableExternalBuffer: false
    })
    seed = { speaker, samples: reference.samples }
  }
  return { engine: pocket, config: { referenceAudio: seed.samples, referenceSampleRate: 24000, numSteps: 2 } }
}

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

function kokoro(): OfflineTts {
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
  return tts
}

async function naturalVoice(speaker: number, text: string, speed: number) {
  const profile = NATURAL_SPEAKERS.find(item => item.id === speaker)
  if (!profile) throw new Error('Unknown voice.')
  if (natural?.accent !== profile.accent) {
    const file = (name: string) => join(directory, '..', NATURAL_KOKORO.folder, name)
    const { british, american } = NATURAL_KOKORO.lexicons
    // Sherpa loads lexicons in order and the last entry for each word wins.
    const lexicons = (profile.accent === 'british' ? [american, british] : [british, american]).map(file)
    lexicons.push(file(TEAM_VOCABULARY[profile.accent].filename))
    const cores = availableParallelism()
    const loading = sherpa.OfflineTts.createAsync({
      model: {
        kokoro: {
          model: file(NATURAL_KOKORO.model),
          voices: file(NATURAL_KOKORO.voices),
          tokens: file(NATURAL_KOKORO.tokens),
          lexicon: lexicons.join(',')
        },
        numThreads: Math.min(cores, cores >= 16 ? 8 : 4),
        provider: 'cpu',
        debug: false
      },
      maxNumSentences: 1,
      ruleFsts: file(NATURAL_KOKORO.rules)
    }) as Promise<OfflineTts>
    // Load the native model and read the pronunciation keys in parallel on first use.
    const [engine, lexicon] = await Promise.all([
      loading,
      natural?.lexicon ?? Promise.resolve().then(() => loadNaturalLexicon(lexicons))
    ])
    natural = { accent: profile.accent, engine, lexicon }
  }
  return {
    engine: natural.engine,
    config: { sid: speaker - 300, speed },
    text: prepareNaturalText(text, natural.lexicon)
  }
}

async function speak({ input }: Extract<VoiceRequest, { kind: 'speak' }>): Promise<VoiceReply> {
  const { engine, config, text } = input.speaker >= 300 ? await naturalVoice(input.speaker, input.text, input.speed)
    : input.speaker >= 100 ? { ...pocketVoice(input.speaker), text: spokenEnglish(input.text) }
    : { engine: kokoro(), config: { sid: input.speaker, speed: input.speed }, text: spokenEnglish(input.text) }
  const generationConfig = new sherpa.GenerationConfig(config)
  const audio = engine.generate({ text, generationConfig, enableExternalBuffer: false })
  if (!(audio.samples instanceof Float32Array) || !audio.samples.length || audio.sampleRate !== 24_000) {
    throw new Error('Invalid generated audio.')
  }
  return { kind: 'speak', audio }
}

process.on('message', async (request: VoiceRequest) => {
  try {
    const reply = request.kind === 'transcribe' ? transcribe(request.samples) : await speak(request)
    process.send?.(reply)
  } catch {
    process.send?.({ kind: 'error' } satisfies VoiceReply)
  }
})
process.on('disconnect', () => process.exit(0))
