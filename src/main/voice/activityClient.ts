import { fork, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { childEnvFor } from '../systemCerts'
import { SPEECH_ACTIVITY } from './models'

export interface ActivityClient {
  available(): Promise<boolean>
  detect(frame: Float32Array | null): Promise<boolean>
  stop(): void
}

export function createActivityClient(directory: string): ActivityClient {
  const file = join(directory, 'voice-models-v1', 'silero-vad', SPEECH_ACTIVITY.file)
  const entry = join(dirname(fileURLToPath(import.meta.url)), 'voice-activity.js')
  let child: ChildProcess | undefined
  let busy = false
  let idle: ReturnType<typeof setTimeout> | undefined
  let verified: Promise<boolean> | undefined
  async function verify() {
    try {
      const info = await lstat(file)
      return info.isFile() && info.size === SPEECH_ACTIVITY.bytes &&
        createHash('sha256').update(await readFile(file)).digest('hex') === SPEECH_ACTIVITY.sha256
    } catch { return false }
  }

  function start() {
    const proc = fork(entry, [file], {
      env: childEnvFor(process.env), execArgv: [], serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    })
    child = proc
    proc.on('error', () => { if (child === proc) stop() })
    proc.once('close', () => { if (child === proc) child = undefined })
    return proc
  }

  function stop() {
    clearTimeout(idle)
    const proc = child
    child = undefined
    proc?.kill()
  }

  return {
    available: () => verified ??= verify(),
    async detect(frame) {
      if (busy || (!child && frame !== null)) throw new Error('Local speech detection is unavailable.')
      clearTimeout(idle)
      const proc = child ?? start()
      busy = true
      try {
        return await new Promise<boolean>((resolve, reject) => {
          const fail = () => finish(undefined)
          const timer = setTimeout(fail, frame === null ? 10000 : 1000)
          function finish(value: unknown) {
            clearTimeout(timer)
            proc.off('message', finish)
            proc.off('error', fail)
            proc.off('close', fail)
            if (typeof value === 'boolean' && proc === child) {
              idle = setTimeout(stop, 15_000)
              idle.unref()
              resolve(value)
            } else {
              if (child === proc) stop()
              reject(new Error('Local speech detection stopped.'))
            }
          }
          proc.once('message', finish)
          proc.once('error', fail)
          proc.once('close', fail)
          // Node's child-process API cannot send null as the message itself.
          proc.send({ frame }, error => { if (error) fail() })
        })
      } finally {
        busy = false
      }
    },
    stop
  }
}
