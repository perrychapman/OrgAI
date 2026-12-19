import { fork, type ChildProcess } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { VoiceAudio, VoiceSpeech } from '@shared/types'
import { childEnvFor } from '../systemCerts'

export type VoiceRequest =
  | { kind: 'transcribe'; samples: Float32Array }
  | { kind: 'speak'; input: VoiceSpeech }

export type VoiceReply =
  | { kind: 'transcribe'; text: string }
  | { kind: 'speak'; audio: VoiceAudio }
  | { kind: 'error' }

const TIMEOUT_MS = 120_000
const IDLE_MS = 30_000
const TTS_SAMPLE_RATE = 24_000
const MAX_GENERATED_SAMPLES = TTS_SAMPLE_RATE * 120

function validReply(value: unknown, request: VoiceRequest): value is VoiceReply {
  if (!value || typeof value !== 'object') return false
  const reply = value as Partial<{ kind: string; text: unknown; audio: Partial<VoiceAudio> }>
  if (reply.kind !== request.kind) return false
  if (request.kind === 'transcribe') return typeof reply.text === 'string' && reply.text.length <= 16_000
  const audio = reply.audio
  return audio?.sampleRate === TTS_SAMPLE_RATE && audio.samples instanceof Float32Array &&
    audio.samples.length > 0 && audio.samples.length <= MAX_GENERATED_SAMPLES && audio.samples.every(Number.isFinite)
}

export function createWorkerClient(
  directory: string,
  entry = join(dirname(fileURLToPath(import.meta.url)), 'voice-worker.js')
) {
  let worker: ChildProcess | undefined
  let idle: ReturnType<typeof setTimeout> | undefined
  let stopped: Promise<void> = Promise.resolve()

  function getWorker(): ChildProcess {
    if (worker) return worker
    const child = fork(entry, [directory], {
      execArgv: [],
      env: childEnvFor(process.env),
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    })
    worker = child
    stopped = new Promise<void>(resolve => {
      child.once('close', () => {
        if (worker === child) worker = undefined
        resolve()
      })
    })
    // The job listener also handles errors while a caller is waiting.
    child.on('error', () => {
      if (worker === child) worker = undefined
    })
    return child
  }

  function stop(): Promise<void> {
    clearTimeout(idle)
    const child = worker
    worker = undefined
    child?.kill('SIGKILL')
    return stopped
  }

  async function run(request: VoiceRequest, signal: AbortSignal): Promise<VoiceReply> {
    clearTimeout(idle)
    if (!worker) await stopped
    signal.throwIfAborted()
    const child = getWorker()
    try {
      let cleanup: (() => void) | undefined
      const reply = await new Promise<VoiceReply>((resolve, reject) => {
        const onFailure = () => reject(new Error('Local voice processing failed.'))
        const onAbort = () => reject(signal.reason)
        const onMessage = (message: unknown) => {
          if (!validReply(message, request)) onFailure()
          else resolve(message)
        }
        const timeout = setTimeout(onFailure, TIMEOUT_MS)
        cleanup = () => {
          clearTimeout(timeout)
          signal.removeEventListener('abort', onAbort)
          child.off('error', onFailure)
          child.off('close', onFailure)
          child.off('message', onMessage)
        }
        signal.addEventListener('abort', onAbort, { once: true })
        child.once('error', onFailure)
        child.once('close', onFailure)
        child.once('message', onMessage)
        child.send(request, error => { if (error) onFailure() })
      }).finally(() => cleanup?.())
      signal.throwIfAborted()
      idle = setTimeout(() => { void stop() }, IDLE_MS)
      idle.unref()
      return reply
    } catch (error) {
      await stop()
      throw error
    }
  }

  return { run, stop }
}
