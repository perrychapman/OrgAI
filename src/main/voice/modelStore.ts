import { spawn } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { childEnvFor } from '../systemCerts'
import { downloadAsset, type ModelMember } from './download'
import { MODEL_ASSETS, NATURAL_KOKORO, NATURAL_KOKORO_FILES } from './models'
import { TEAM_VOCABULARY } from './naturalText'

const STAGE_PREFIX = '.voice-install-'
const MODEL_FOLDER = 'voice-models-v1'
const MARKER = '.verified-models'
const INSTALL_TIMEOUT_MS = 15 * 60_000

function modelPath(directory: string, filename: string): string {
  if (!/^[a-z0-9][a-z0-9_.-]*(\/[a-z0-9][a-z0-9_.-]*)*$/i.test(filename)) {
    throw new Error('Invalid voice model member name.')
  }
  return join(directory, filename)
}

async function extract(archive: string, destination: string, members: readonly ModelMember[], signal: AbortSignal): Promise<void> {
  const tar = process.platform === 'win32'
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : '/usr/bin/tar'
  for (const { filename, maxBytes } of members) {
    signal.throwIfAborted()
    const file = modelPath(destination, filename)
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    // Read one pinned member to stdout. Node exclusively creates a regular file
    // and caps bytes written. Tar never decides a filesystem destination.
    const child = spawn(tar, ['-xOf', archive, '--', filename], {
      stdio: ['ignore', 'pipe', 'ignore'], env: childEnvFor(process.env), windowsHide: true, signal, killSignal: 'SIGKILL'
    })
    const closed = new Promise<boolean>(resolve => {
      let failed = false
      child.once('error', () => { failed = true })
      child.once('close', code => resolve(!failed && code === 0))
    })
    let bytes = 0
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length
        if (bytes > maxBytes) callback(new Error('Extracted voice model exceeds its size limit.'))
        else callback(null, chunk)
      }
    })
    try {
      await pipeline(child.stdout, limit, createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal })
    } catch (error) {
      child.kill('SIGKILL')
      await closed
      throw error
    }
    if (!await closed || !bytes) throw new Error('Could not extract a verified voice model.')
  }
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

function createModelVerifier(pins: readonly ModelMember[]) {
  const files = pins.map(pin => pin.filename)
  const verified = new Map<string, string>()

  // Hash every model before its first use and again on any file identity or metadata change.
  return async function verifyFiles(folder: string, signal?: AbortSignal): Promise<boolean> {
    if (!await expectedFilesPresent(folder, files)) return false
    for (const pin of pins) {
      signal?.throwIfAborted()
      const file = modelPath(folder, pin.filename)
      const identity = async () => {
        const stat = await lstat(file, { bigint: true })
        if (!stat.isFile() || stat.size > pin.maxBytes) throw new Error('Invalid installed voice model.')
        return [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join('/')
      }
      const before = await identity()
      if (verified.get(pin.filename) === before) continue
      const hash = createHash('sha256')
      for await (const bytes of createReadStream(file, { signal, end: pin.maxBytes })) hash.update(bytes)
      if (hash.digest('hex') !== pin.sha256 || before !== await identity()) return false
      verified.set(pin.filename, before)
    }
    return true
  }
}

export function createNaturalVoiceStore(directory: string, source: 'bundle' | 'cache' = 'bundle') {
  const root = resolve(directory)
  const modelDirectory = join(root, NATURAL_KOKORO.folder)
  const vocabulary = source === 'cache' ? [] : Object.values(TEAM_VOCABULARY).map(({ filename, text }) => ({
    filename, maxBytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex')
  }))
  const verifyFiles = createModelVerifier([...NATURAL_KOKORO_FILES, ...vocabulary])
  async function ready(signal?: AbortSignal): Promise<boolean> {
    try {
      signal?.throwIfAborted()
      return (await lstat(root)).isDirectory() && await verifyFiles(modelDirectory, signal)
    } catch {
      signal?.throwIfAborted()
      return false
    }
  }
  async function remove(): Promise<void> {
    if (await expectedFilesPresent(root, [])) await rm(modelDirectory, { recursive: true, force: true })
  }
  return { modelDirectory, ready, remove }
}

export function createModelStore(
  directory: string,
  assets = MODEL_ASSETS,
  download = downloadAsset,
  unpack = extract,
  folder: 'voice-models-v1' | 'voice-pocket-v1' | 'studio-metal-v1' = MODEL_FOLDER
) {
  const root = resolve(directory)
  const parent = dirname(root)
  const modelDirectory = join(root, folder)
  const downloadBytes = assets.reduce((total, asset) => total + asset.bytes, 0)
  const pinSet = assets.map(asset => asset.sha256).join('\n')
  const pins = assets.flatMap(({ contents, sha256, bytes }) => 'filename' in contents
    ? [{ filename: contents.filename, sha256, maxBytes: bytes }] : [...contents.members])
  const verifyFiles = createModelVerifier(pins)
  let canonicalParent: string | undefined

  async function checkRoot(): Promise<boolean> {
    if (root === parent) throw new Error('Invalid voice model directory.')
    const actualParent = await realpath(parent)
    canonicalParent ??= actualParent
    if (canonicalParent !== actualParent) throw new Error('Voice model directory moved.')
    const stat = await lstat(root).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (!stat) return false
    const canonicalRoot = join(canonicalParent, basename(root))
    const actualRoot = await realpath(root)
    const samePath = process.platform === 'win32'
      ? actualRoot.toLowerCase() === canonicalRoot.toLowerCase()
      : actualRoot === canonicalRoot
    if (!stat.isDirectory() || !samePath) throw new Error('Invalid voice model directory.')
    return true
  }

  async function present(): Promise<boolean> {
    try {
      if (!assets.length || !await checkRoot() || !await expectedFilesPresent(modelDirectory, [MARKER])) return false
      const marker = join(modelDirectory, MARKER)
      return (await lstat(marker)).size === pinSet.length && await readFile(marker, 'utf8') === pinSet
    } catch { return false }
  }

  // A previous process may have exited before its install cleanup ran.
  // Offer an explicit removal instead of silently deleting a previous pack.
  async function incomplete(): Promise<boolean> {
    try {
      if (!await checkRoot()) return false
      return (await readdir(root)).some(name => name === folder || /^\.voice-install-[a-z0-9]{6}$/i.test(name))
    } catch { return false }
  }

  async function ready(signal?: AbortSignal): Promise<boolean> {
    try {
      signal?.throwIfAborted()
      return await present() && await verifyFiles(modelDirectory, signal)
    } catch {
      signal?.throwIfAborted()
      return false
    }
  }

  async function install(signal: AbortSignal, onProgress: (fraction: number) => void): Promise<void> {
    if (!assets.length) throw new Error('No voice model downloads are available.')
    signal = AbortSignal.any([signal, AbortSignal.timeout(folder === 'studio-metal-v1' ? 2 * 60 * 60_000 : INSTALL_TIMEOUT_MS)])
    signal.throwIfAborted()
    await mkdir(parent, { recursive: true, mode: 0o700 })
    if (!await checkRoot()) await mkdir(root, { mode: 0o700 })
    if (!await checkRoot()) throw new Error('Invalid voice model directory.')
    const staging = await mkdtemp(join(root, STAGE_PREFIX))
    const models = join(staging, MODEL_FOLDER)
    const backup = join(staging, 'previous-models')
    let preserveBackup = false
    try {
      await mkdir(models, { mode: 0o700 })
      let received = 0
      for (const [index, asset] of assets.entries()) {
        const { contents } = asset
        const destination = 'filename' in contents ? modelPath(models, contents.filename) : join(staging, index + '.tar.bz2')
        await download(asset, destination, signal, bytes => {
          received += bytes
          onProgress(Math.min(0.99, received / downloadBytes))
        })
        if ('members' in contents) {
          await unpack(destination, models, contents.members, signal)
          await rm(destination)
        }
      }
      if (!await verifyFiles(models, signal)) throw new Error('Voice model files are incomplete.')
      await writeFile(join(models, MARKER), pinSet, { flag: 'wx', mode: 0o600 })
      signal.throwIfAborted()
      if (!await checkRoot()) throw new Error('Invalid voice model directory.')
      try {
        await rename(modelDirectory, backup)
        preserveBackup = true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      let published = false
      try {
        signal.throwIfAborted()
        await rename(models, modelDirectory)
        published = true
        signal.throwIfAborted()
        preserveBackup = false
      } catch (error) {
        if (published) await rm(modelDirectory, { recursive: true, force: true })
        if (preserveBackup) {
          await rename(backup, modelDirectory)
          preserveBackup = false
        }
        throw error
      }
      onProgress(1)
    } finally {
      if (!preserveBackup) await rm(staging, { recursive: true, force: true })
    }
  }

  async function remove(): Promise<void> {
    const exists = await checkRoot().catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (!exists) return
    await rm(modelDirectory, { recursive: true, force: true })
    const entries = await readdir(root)
    for (const entry of entries.filter(name => /^\.voice-install-[a-z0-9]{6}$/i.test(name))) {
      await rm(join(root, entry), { recursive: true, force: true })
    }
  }

  return { modelDirectory, downloadBytes, present, incomplete, ready, install, remove }
}
