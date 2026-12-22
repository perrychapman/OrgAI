import type { VoiceApi, VoiceSpeech, VoiceState } from '@shared/types'
import { createHash } from 'node:crypto'
import { readFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { createModelStore, createNaturalVoiceStore } from './modelStore'
import { MODEL_ASSETS, NATURAL_SPEAKERS, POCKET_ASSETS, VOICE_PROFILES } from './models'
import { resolveVoiceEngine } from './native'
import { createWorkerClient, type VoiceReply, type VoiceRequest } from './workerClient'

const SAMPLE_RATE = 16_000
const MAX_SAMPLES = SAMPLE_RATE * 30

const SPEAKERS = [
  'American Female', 'Bella', 'Nicole', 'Sarah', 'Sky', 'Adam', 'Michael',
  'Emma', 'Isabella', 'George', 'Lewis'
].map((name, id) => ({ id, name }))

export type VoiceService = Pick<VoiceApi, 'cancel' | 'transcribe' | 'speak'> & {
  install(pack?: 'pocket'): Promise<void>
  remove(): Promise<void>
  status(signal?: AbortSignal): Promise<VoiceState>
}
const pocketSpeakers = SPEAKERS.map(({ id, name }) => ({ id: id + 100, name: 'Pocket · ' + name }))
type JobKind = 'install' | VoiceRequest['kind']
interface Job {
  kind: JobKind
  controller: AbortController
  done: Promise<unknown>
}

export function createVoiceService(directory: string, bundled = false): VoiceService {
  const models = createModelStore(directory, bundled ? [MODEL_ASSETS[0]] : MODEL_ASSETS)
  let supported: boolean | undefined
  return makeVoiceService(models, createWorkerClient(models.modelDirectory), () =>
    supported ??= models.downloadBytes > 0 && resolveVoiceEngine() !== undefined,
    createModelStore(directory, POCKET_ASSETS, undefined, undefined, 'voice-pocket-v1'), bundled,
    async ({ file, sha256 }) => {
      const path = join(directory, file)
      try {
        const info = await lstat(path)
        return info.isFile() && info.size <= 480044 &&
          createHash('sha256').update(await readFile(path)).digest('hex') === sha256
      } catch {
        return false
      }
    }, createNaturalVoiceStore(directory)
  )
}

export function makeVoiceService(
  models: Omit<ReturnType<typeof createModelStore>, 'present' | 'incomplete'>,
  worker: ReturnType<typeof createWorkerClient>,
  supported: () => boolean,
  pocket?: Omit<ReturnType<typeof createModelStore>, 'present' | 'incomplete'>,
  bundled = false,
  validProfile: (profile: typeof VOICE_PROFILES[number]) => Promise<boolean> = async () => true,
  natural?: ReturnType<typeof createNaturalVoiceStore>
): VoiceService {
  let active: Job | undefined
  let removing: Promise<void> | undefined
  let progress = 0

  function start<T>(kind: JobKind, run: (signal: AbortSignal) => Promise<T>, failure: string): Promise<T> {
    if (active || removing) return Promise.reject(new Error('Local voice is busy.'))
    const controller = new AbortController()
    const { signal } = controller
    const done = Promise.resolve()
      .then(() => {
        signal.throwIfAborted()
        return run(signal)
      })
      .catch(error => {
        if (signal.aborted) throw new Error('Local voice operation cancelled.')
        if (error instanceof VoiceInputError) throw new Error(error.message)
        throw new Error(failure)
      })
      .finally(() => { active = undefined })
    active = { kind, controller, done }
    return done
  }

  async function cancel() {
    const job = active
    job?.controller.abort()
    await job?.done.catch(() => {})
  }

  function infer(request: VoiceRequest): Promise<VoiceReply> {
    return start(request.kind, async signal => {
      if (!supported()) throw new VoiceInputError('Local voice is unsupported on this computer.')
      if (!await models.ready(signal)) throw new VoiceInputError('Install local voice models first.')
      signal.throwIfAborted()
      if (request.kind === 'speak') {
        const { speaker } = request.input
        if (speaker >= 300) {
          if (!await natural?.ready(signal)) throw new VoiceInputError('This local voice is unavailable.')
        } else if (speaker >= 100 && !await pocket?.ready(signal)) {
          throw new VoiceInputError('Install Pocket TTS first.')
        }
      }
      return worker.run(request, signal)
    }, 'Local voice processing failed.')
  }

  return {
    async status(signal) {
      if (!supported()) return { ...(bundled ? { bundled } : {}), phase: 'unsupported', progress: 0, downloadBytes: 0, speakers: [] }
      const ready = !removing && active?.kind !== 'install' && await models.ready(signal)
      const phase: VoiceState['phase'] = active?.kind === 'install' && !removing ? 'installing' :
        ready && !removing ? 'ready' : 'missing'
      const extra = phase === 'ready' && await pocket?.ready(signal)
      const naturalReady = phase === 'ready' && await natural?.ready(signal)
      if (bundled && !ready) return { bundled, phase: 'unsupported', progress: 0, downloadBytes: 0, speakers: [] }
      const legacy = bundled ? (extra ? (await Promise.all(VOICE_PROFILES.map(async profile =>
        await validProfile(profile) ? [profile] : []))).flat() : [])
        : phase === 'ready' ? [...SPEAKERS, ...(extra ? pocketSpeakers : [])] : []
      return {
        phase,
        ...(bundled ? { bundled } : {}),
        ...(!bundled && pocket && !extra ? { pocketBytes: pocket.downloadBytes } : {}),
        progress: phase === 'installing' ? progress : Number(phase === 'ready'),
        downloadBytes: bundled ? 0 : models.downloadBytes,
        speakers: [...(naturalReady ? NATURAL_SPEAKERS : []), ...legacy].map(({ id, name }) => ({ id, name }))
      }
    },
    async install(pack) {
      if (bundled) throw new Error('Voice is included with this app.')
      if (!supported()) throw new Error('Local voice is unsupported on this computer.')
      if (active?.kind === 'install' && !removing) {
        await active.done
        return
      }
      if (!active && !removing) progress = 0
      await start('install', async signal => {
        if (pack === 'pocket' && (!pocket || !await models.ready(signal))) throw new VoiceInputError('Install the base voices first.')
        const store = pack === 'pocket' && pocket ? pocket : models
        if (!await store.ready(signal)) await store.install(signal, fraction => { progress = fraction })
      }, 'Could not install local voice models.')
    },
    async remove() {
      if (bundled) throw new Error('Voice is included with this app.')
      removing ??= Promise.resolve().then(async () => {
        await cancel()
        await worker.stop()
        try {
          await natural?.remove()
          await pocket?.remove()
          await models.remove()
        } catch {
          throw new Error('Could not remove local voice models.')
        }
      }).finally(() => { removing = undefined })
      await removing
    },
    cancel,
    async transcribe(samples: Float32Array) {
      if (!(samples instanceof Float32Array) || !samples.length || samples.length > MAX_SAMPLES ||
        !samples.every(sample => Number.isFinite(sample) && sample >= -1 && sample <= 1)) {
        throw new Error('Expected up to 30 seconds of 16 kHz mono audio.')
      }
      const reply = await infer({ kind: 'transcribe', samples })
      if (reply.kind !== 'transcribe') throw new Error('Local transcription failed.')
      return reply.text
    },
    async speak(input: VoiceSpeech) {
      if (!input || typeof input.text !== 'string' || !input.text.trim() || input.text.length > 400 ||
        input.text.includes('\0') || ![...NATURAL_SPEAKERS, ...(bundled ? VOICE_PROFILES : [...SPEAKERS, ...pocketSpeakers])]
          .some(({ id }) => id === input.speaker) ||
        !Number.isFinite(input.speed) || input.speed < 0.7 || input.speed > 1.4) {
        throw new Error('Invalid text, speaker or speed for local voice.')
      }
      const { text, speaker, speed } = input
      const reply = await infer({ kind: 'speak', input: { text, speaker, speed } })
      if (reply.kind !== 'speak') throw new Error('Local speech generation failed.')
      return reply.audio
    }
  }
}

class VoiceInputError extends Error {}
