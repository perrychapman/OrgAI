import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { dirname, join, parse } from 'node:path'
import { release } from 'node:os'
import { createAppleStudio, supportsMetal, type MetalPack } from './appleStudio'
import type { Readable, Writable } from 'node:stream'
import { spokenEnglish } from '@shared/voiceEnglish'
import { studioVoice, STUDIO_SPEAKERS } from '@shared/studioVoices'
import { STUDIO_PROFILES } from './models'
import type { StudioSpeech, VoiceAudio } from '@shared/types'
import worker from './studioWorker.py?raw'
import assets from './studioModel.json'

type StudioProcess = ChildProcessByStdio<Writable, Readable, null>
interface StudioJob {
  id: number
  emit: (chunk: VoiceAudio) => void
  finish: (error?: Error) => void
  samples: number
}

export interface StudioClient {
  pack?: MetalPack
  available(): Promise<boolean>
  warm(): Promise<void>
  stream(input: StudioSpeech, signal: AbortSignal, emit: StudioJob['emit']): Promise<void>
  dispose(): void
}

const UNAVAILABLE = 'Studio voice is unavailable. Check GPU memory and reopen Voice preferences.'
const MAX_LINE = 65_536
const MAX_PACKET = 6 * 1_920
const MAX_AUDIO = 24_000 * 60
const IDLE = 240_000

/** Connect short acknowledgements to the thought that follows. Keep
 * abbreviations, numeric labels and the stored transcript untouched. */
export function studioText(text: string) {
  return spokenEnglish(text).replace(
    /^(Right|Okay|Got it|All right|Yes|No|Sure)\.\s+(I|It|Let|That|They|You|Your|We|The|There|This)(?=\b)/i,
    (_, opening: string, next: string) => opening + ', ' + (next === 'I' ? next : next.toLowerCase())
  )
}

// Do not follow a redirected OrgAI-Voice parent to a different Python pack.
export async function studioDirectoriesPresent(pack: string): Promise<boolean> {
  for (const dir of [dirname(pack), pack, join(pack, 'packages'), join(pack, 'model'), join(pack, 'model', 'speech_tokenizer')]) {
    if (!(await lstat(dir)).isDirectory()) return false
  }
  return true
}

export function createStudioClient(resourceDir: string, mac?: { contents: string; dataDir: string }): StudioClient {
  if (mac && supportsMetal(process.platform, process.arch, release())) {
    return createAppleStudio(mac.contents, mac.dataDir, studioSession)
  }
  // The optional pack uses a pinned, system-installed interpreter and isolated
  // imports. No PATH resolution, shell, renderer path, server or account.
  const base = process.env.LOCALAPPDATA ?? ''
  const system = process.env.SystemRoot ?? ''
  const bin = join(parse(system).root, 'Python312')
  const python = join(bin, 'python.exe')
  const pack = join(base, 'OrgAI-Voice', 'Studio-v2')
  const profiles = join(resourceDir, STUDIO_PROFILES.file)
  async function verify() {
    if (process.platform !== 'win32' || process.arch !== 'x64' || !/^[A-Za-z]:[\\/]/.test(base) ||
        !/^[A-Za-z]:[\\/]/.test(system)) return false
    try {
      if (!await studioDirectoriesPresent(pack)) return false
      const marker = join(pack, 'READY')
      if (!(await lstat(marker)).isFile() || (await readFile(marker, 'utf8')).trim() !== 'qwen-base-1.7b-v2') return false
      const info = await lstat(profiles)
      if (!info.isFile() || info.size !== STUDIO_PROFILES.bytes ||
          createHash('sha256').update(await readFile(profiles)).digest('hex') !== STUDIO_PROFILES.sha256) return false
      if (!(await lstat(python)).isFile() || createHash('sha256').update(await readFile(python)).digest('hex') !==
          '4d6f5f81a4bca11191c4c7c6b43632694d0a4ce74e068619d8fdc161d469859a') return false
      for (const asset of assets) {
        const info = await lstat(join(pack, 'model', asset.path))
        if (!info.isFile() || info.size !== asset.bytes) return false
      }
      return true
    } catch { return false }
  }
  let checked: Promise<boolean> | undefined
  let deadline = 0
  function available() {
    if (!checked || Date.now() > deadline) {
      checked = verify()
      deadline = Date.now() + 10_000
    }
    return checked
  }
  return studioSession(available, () => spawn(python, [
    '-I', '-B', '-S', '-u', '-X', 'utf8', '-c', worker, pack, JSON.stringify(assets),
    profiles, STUDIO_PROFILES.sha256, JSON.stringify(STUDIO_SPEAKERS.map(s => s.id))
  ], {
    windowsHide: true, cwd: bin, stdio: ['pipe', 'pipe', 'ignore'],
    env: {
      SystemRoot: system, WINDIR: system, SystemDrive: process.env.SystemDrive,
      PATH: join(system, 'System32') + ';' + system, TEMP: process.env.TEMP, TMP: process.env.TMP,
      LOCALAPPDATA: base, USERPROFILE: process.env.USERPROFILE,
      HF_HOME: join(pack, 'cache'), HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1',
      HF_HUB_DISABLE_IMPLICIT_TOKEN: '1', HF_HUB_DISABLE_TELEMETRY: '1', DO_NOT_TRACK: '1',
      OMP_NUM_THREADS: '4', MKL_NUM_THREADS: '4', TOKENIZERS_PARALLELISM: 'false'
    }
  }))
}

export function studioSession(available: () => Promise<boolean>, launch: () => StudioProcess, protocol: 'json' | 'metal' = 'json'): StudioClient {
  let process: StudioProcess | undefined
  let starting: Promise<void> | undefined
  let ready: ((error?: Error) => void) | undefined
  let job: StudioJob | undefined
  let sequence = 0
  let timeout: ReturnType<typeof setTimeout> | undefined
  let closed = false

  function reset() {
    clearTimeout(timeout)
    const child = process
    process = undefined
    starting = undefined
    ready?.(new Error(UNAVAILABLE))
    job?.finish(new Error(UNAVAILABLE))
    child?.kill()
  }
  function watchdog(ms: number) {
    clearTimeout(timeout)
    timeout = setTimeout(reset, ms)
    timeout.unref()
  }

  function accept(line: string) {
    const reply: unknown = JSON.parse(line)
    if (!Array.isArray(reply) || reply.length !== 3) return reset()
    const [kind, id, payload] = reply
    if (kind === 'ready' && ready && id === 0) {
      ready()
      watchdog(IDLE)
      return
    }
    if (!job || id !== job.id) return // A cancelled turn may still have a codec block in flight.
    if (kind === 'done' && job.samples) return job.finish()
    if (kind === 'unstable' && !job.samples) {
      return job.finish(new Error('Could not keep the selected voice consistent. Please try the reply again.'))
    }
    if (kind !== 'pcm' || typeof payload !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return reset()
    const bytes = Buffer.from(payload, 'base64')
    if (!bytes.length || bytes.length % 4 || bytes.length > MAX_PACKET * 4) return reset()
    const samples = new Float32Array(Uint8Array.from(bytes).buffer)
    job.samples += samples.length
    if (job.samples > MAX_AUDIO || !samples.every(x => Number.isFinite(x) && Math.abs(x) <= 4)) return reset()
    // Limit silence between valid packets. A long reply under load can
    // legitimately take longer than the first-packet timeout.
    watchdog(90_000)
    job.emit({ samples, sampleRate: 24_000 })
  }

  async function warm() {
    if (!await available() || closed) throw new Error(UNAVAILABLE)
    if (!starting) {
      const child = launch()
      process = child
      starting = new Promise<void>((resolve, reject) => {
        ready = error => {
          ready = undefined
          if (error) reject(error)
          else resolve()
        }
      })
      watchdog(120_000)
      const failed = () => { if (process === child) reset() }
      child.on('error', failed)
      child.once('close', failed)
      child.stdin.on('error', failed)
      child.stdout.on('error', failed)
      let pending = ''
      child.stdout.setEncoding('ascii')
      child.stdout.on('data', (data: string) => {
        if (process !== child) return
        try {
          const lines = (pending + data).split('\n')
          pending = lines.pop()!
          if (pending.length > MAX_LINE) return reset()
          for (const line of lines) {
            if (line.length > MAX_LINE) return reset()
            accept(line)
            if (process !== child) return
          }
        } catch { failed() }
      })
    }
    await starting
    if (process && !job) watchdog(IDLE)
  }

  async function stream(input: StudioSpeech, signal: AbortSignal, emit: StudioJob['emit']) {
    const { speaker, delivery } = input
    // Never pass tokenizer control tags or user-supplied style instructions.
    const text = studioText(input.text).replace(/[<>|\u0000-\u001f]/g, ' ').trim()
    if (!studioVoice(speaker) || !/[\p{L}\p{N}]/u.test(text) || text.length > 800) throw new Error('Invalid Studio speech.')
    signal.throwIfAborted()
    let onAbort: (() => void) | undefined
    try {
      await Promise.race([warm(), new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
      })])
    } finally { if (onAbort) signal.removeEventListener('abort', onAbort) }
    signal.throwIfAborted()
    if (job || !process) throw new Error(UNAVAILABLE)
    const child = process
    const id = ++sequence
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        if (job?.id !== id) return
        child.stdin.write((protocol === 'metal' ? String(id) : JSON.stringify({ id, cancel: true })) + '\n')
        job.finish(signal.reason ?? new Error('Voice stopped.'))
      }
      job = { id, emit, samples: 0, finish(error) {
        signal.removeEventListener('abort', abort)
        job = undefined
        if (process === child) watchdog(IDLE)
        if (error) reject(error)
        else resolve()
      } }
      signal.addEventListener('abort', abort, { once: true })
      watchdog(90_000)
      // studioText has removed tabs and line breaks. No renderer-supplied
      // paths, bytes, options or style instructions enter the native helper.
      const line = protocol === 'metal' ? [id, speaker, delivery, text].join('\t') : JSON.stringify({ id, text, speaker, delivery })
      child.stdin.write(line + '\n')
    })
  }
  return { available, warm, stream, dispose() { closed = true; reset() } }
}
