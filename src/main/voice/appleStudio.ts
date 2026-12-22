import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { lstat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import type { VoiceState } from '@shared/types'
import type { StudioClient, studioSession } from './studioClient'
import type { ModelAsset } from './download'
import { createModelStore } from './modelStore'
import manifest from './metalModel.json'

const base = 'https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF/resolve/' + manifest.revision + '/'
export const METAL_WEIGHTS: ModelAsset[] = manifest.files.map(({ name, bytes, sha256 }) => ({
  url: base + name, bytes, sha256, contents: { filename: name }
}))

export interface MetalPack {
  status(): Promise<VoiceState['studioPack']>
  install(signal: AbortSignal): Promise<void>
  remove(): Promise<void>
}

export function supportsMetal(platform: string, arch: string, kernel: string): boolean {
  // The pinned Metal runtime targets macOS 14. A translated x64 process
  // must never be offered an arm64-only component.
  return platform === 'darwin' && arch === 'arm64' && Number(kernel.split('.')[0]) >= 23
}

async function hasStudioGPU(helper: string) {
  const { stdout } = await promisify(execFile)(helper, ['--device'], {
    encoding: 'utf8', timeout: 10_000, maxBuffer: 64, env: { PATH: '/usr/bin:/bin' }
  })
  return stdout.trim() === 'MTL0'
}

export function createAppleStudio(
  contents: string, dataDir: string, makeSession: typeof studioSession,
  store = createModelStore(join(dataDir, 'studio-voice'), METAL_WEIGHTS, undefined, undefined, 'studio-metal-v1')
): StudioClient {
  // Only immutable binaries shipped with this app are executable. The
  // per-user directory contains two data files and their activation marker.
  const helper = join(contents, 'Helpers', 'orgai-studio-metal')
  const session = () => makeSession(verified, () => spawn(helper, [store.modelDirectory], {
    cwd: contents, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
    env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }
  }), 'metal')
  let current = session()
  let damaged = false
  let removing = false
  let disposed = false
  let progress: number | undefined
  let verifying: Promise<boolean> | undefined
  let device: Promise<boolean> | undefined

  async function supported() {
    try {
      if (disposed || removing || !(await lstat(join(contents, 'Helpers'))).isDirectory()) return false
      const file = await lstat(helper)
      if (!file.isFile() || !file.size || !(file.mode & 0o111)) return false
      // A virtual Mac can report arm64 and a Metal device yet lack the
      // GPU operations needed for conversation. Keep the six bundled voices.
      device ??= hasStudioGPU(helper).catch(() => false)
      return await device && !disposed && !removing
    } catch { return false }
  }

  async function status(): Promise<VoiceState['studioPack']> {
    if (!await supported()) return
    const bytes = store.downloadBytes
    if (progress !== undefined) return { phase: 'installing', progress, bytes }
    if (!await store.present()) return { phase: await store.incomplete() ? 'damaged' : 'missing', progress: 0, bytes }
    return { phase: damaged ? 'damaged' : 'ready', bytes, progress: 1 }
  }

  // A status poll reads only the marker. Hash the weights before launching
  // and on metadata changes, sharing the read during concurrent warm-ups.
  async function verified(): Promise<boolean> {
    if ((await status())?.phase !== 'ready') return false
    verifying ??= store.ready().finally(() => { verifying = undefined })
    const ok = await verifying
    if (!ok && !removing && !disposed) damaged = true
    return ok && !disposed && !removing && progress === undefined
  }

  async function install(signal: AbortSignal) {
    const state = await status()
    if (!state || progress !== undefined || removing || disposed) throw Error('Studio installation is unavailable.')
    if (state.phase === 'ready') return
    progress = 0
    try {
      const disk = await statfs(dataDir)
      if (disk.bavail * disk.bsize < state.bytes + 256 * 1024 * 1024) {
        throw Error('Free at least 4.5 GB before downloading Studio voices.')
      }
      signal.throwIfAborted()
      await store.install(signal, value => { progress = value }).catch(() => {
        signal.throwIfAborted()
        throw Error('Could not verify the Studio download. Check your connection and free space, then try again.')
      })
      damaged = false
    } finally { progress = undefined }
  }

  async function remove() {
    if (!await supported() || progress !== undefined || removing || disposed) throw Error('Studio is busy.')
    removing = true
    try {
      current.dispose()
      await verifying
      await store.remove()
      damaged = false
    } finally {
      current = session()
      removing = false
    }
  }

  return {
    pack: { status, install, remove },
    available: async () => (await status())?.phase === 'ready',
    warm: () => current.warm(),
    stream: (input, signal, emit) => current.stream(input, signal, emit),
    dispose() { disposed = true; current.dispose() }
  }
}
