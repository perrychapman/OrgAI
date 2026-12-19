import { spawn } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { childEnvFor } from '../systemCerts'
import { downloadAsset, type ModelAsset } from './download'
import { MODEL_ASSETS } from './models'

const STAGE_PREFIX = '.voice-install-'
const MODEL_FOLDER = 'voice-models-v1'
const MARKER = '.verified-models'
const INSTALL_TIMEOUT_MS = 15 * 60_000

function extract(archive: string, destination: string, members: readonly string[], signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const tar = process.platform === 'win32'
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : '/usr/bin/tar'
  return new Promise((resolve, reject) => {
    const child = spawn(tar, ['-x', '--no-same-owner', '--no-same-permissions', '-f', archive, '-C', destination, '--', ...members], {
      stdio: 'ignore', env: childEnvFor(process.env), windowsHide: true, signal, killSignal: 'SIGKILL'
    })
    let failure: Error | undefined
    child.once('error', error => { failure = error })
    child.once('close', code => {
      if (failure || code !== 0) reject(failure ?? new Error('Could not extract a verified voice model.'))
      else resolve()
    })
  })
}

async function expectedFilesPresent(directory: string, files: readonly string[]): Promise<boolean> {
  try {
    if (!(await lstat(directory)).isDirectory()) return false
    for (const file of files) {
      let parent = directory
      const parts = file.split('/')
      const filename = parts.pop()!
      for (const part of parts) {
        parent = join(parent, part)
        if (!(await lstat(parent)).isDirectory()) return false
      }
      const stat = await lstat(join(parent, filename))
      if (!stat.isFile() || !stat.size) return false
    }
    return true
  } catch {
    return false
  }
}

export function createModelStore(
  directory: string,
  assets = MODEL_ASSETS,
  download = downloadAsset,
  unpack = extract
) {
  const root = resolve(directory)
  const modelDirectory = join(root, MODEL_FOLDER)
  const downloadBytes = assets.reduce((total, asset) => total + asset.bytes, 0)
  const pinSet = assets.map(asset => asset.sha256).join('\n')
  const files = assets.flatMap(({ contents }) => 'filename' in contents ? [contents.filename] : [...contents.members])

  async function ready(): Promise<boolean> {
    if (!assets.length || !await expectedFilesPresent(modelDirectory, [...files, MARKER])) return false
    try {
      return await readFile(join(modelDirectory, MARKER), 'utf8') === pinSet
    } catch {
      return false
    }
  }

  async function install(signal: AbortSignal, onProgress: (fraction: number) => void): Promise<void> {
    if (!assets.length) throw new Error('No voice model downloads are available.')
    signal = AbortSignal.any([signal, AbortSignal.timeout(INSTALL_TIMEOUT_MS)])
    signal.throwIfAborted()
    await mkdir(root, { recursive: true, mode: 0o700 })
    if (!(await lstat(root)).isDirectory()) throw new Error('Invalid voice model directory.')
    const staging = await mkdtemp(join(root, STAGE_PREFIX))
    const models = join(staging, MODEL_FOLDER)
    try {
      await mkdir(models, { mode: 0o700 })
      let received = 0
      for (const [index, asset] of assets.entries()) {
        const { contents } = asset
        const destination = 'filename' in contents ? join(models, contents.filename) : join(staging, index + '.tar.bz2')
        await download(asset, destination, signal, bytes => {
          received += bytes
          onProgress(Math.min(0.99, received / downloadBytes))
        })
        if ('members' in contents) {
          await unpack(destination, models, contents.members, signal)
          await rm(destination)
        }
      }
      if (!await expectedFilesPresent(models, files)) throw new Error('Voice model files are incomplete.')
      await writeFile(join(models, MARKER), pinSet, { flag: 'wx', mode: 0o600 })
      signal.throwIfAborted()
      await rm(modelDirectory, { recursive: true, force: true })
      signal.throwIfAborted()
      await rename(models, modelDirectory)
      if (signal.aborted) {
        await rm(modelDirectory, { recursive: true, force: true })
        signal.throwIfAborted()
      }
      onProgress(1)
    } finally {
      await rm(staging, { recursive: true, force: true })
    }
  }

  async function remove(): Promise<void> {
    const stat = await lstat(root).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (!stat) return
    if (!stat.isDirectory()) throw new Error('Invalid voice model directory.')
    await rm(modelDirectory, { recursive: true, force: true })
    const entries = await readdir(root)
    for (const entry of entries.filter(name => /^\.voice-install-[a-z0-9]{6}$/i.test(name))) {
      await rm(join(root, entry), { recursive: true, force: true })
    }
  }

  return { modelDirectory, downloadBytes, ready, install, remove }
}
