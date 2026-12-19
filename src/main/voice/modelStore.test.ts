import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelAsset, ModelMember } from './download'
import { createModelStore } from './modelStore'

const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const assets: ModelAsset[] = [{
  url: 'https://github.com/test/archive', bytes: 10, sha256: 'test-archive',
  contents: { members: [{ filename: 'models/voice', maxBytes: 20, sha256: digest('model') }] }
}, {
  url: 'https://github.com/test/lexicon', bytes: 10, sha256: digest('fixture'),
  contents: { filename: 'lexicon' }
}]

const download = async (asset: ModelAsset, destination: string, signal: AbortSignal, onBytes: (bytes: number) => void) => {
  signal.throwIfAborted()
  await writeFile(destination, 'fixture')
  onBytes(asset.bytes)
}
const unpack = async (_archive: string, destination: string, members: readonly ModelMember[]) => {
  for (const { filename } of members) {
    const file = join(destination, filename)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, 'model')
  }
}

describe('voice model store', () => {
  let directory: string
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'orgai-voice-models-')) })
  afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

  it('publishes a complete model set atomically and reopens it after restart', async () => {
    const store = createModelStore(directory, assets, download, unpack)
    expect(await store.ready()).toBe(false)
    const progress = vi.fn()
    await store.install(new AbortController().signal, progress)
    expect(progress.mock.calls).toEqual([[0.5], [0.99], [1]])
    expect(await store.ready()).toBe(true)
    expect(await createModelStore(directory, assets).ready()).toBe(true)
    expect(await createModelStore(directory, [assets[0]]).ready()).toBe(false)
    expect(await readdir(directory)).toEqual(['voice-models-v1'])
    await rm(join(store.modelDirectory, 'lexicon'))
    expect(await store.ready()).toBe(false)
    await store.remove()
    expect(await readdir(directory)).toEqual([])
  })

  it('rejects a same-size substitution despite an intact install marker', async () => {
    const store = createModelStore(directory, assets, download, unpack)
    await store.install(new AbortController().signal, vi.fn())
    expect(await store.ready()).toBe(true)
    await writeFile(join(store.modelDirectory, 'models/voice'), 'other')
    expect(await store.ready()).toBe(false)
    expect(await createModelStore(directory, assets).ready()).toBe(false)
  })

  it('cleans an aborted install and permits a retry', async () => {
    const abort = new AbortController()
    const verify = vi.fn<typeof download>().mockImplementationOnce(async (...args) => {
      await download(...args)
      abort.abort()
    }).mockImplementation(download)
    const store = createModelStore(directory, assets, verify, unpack)
    await expect(store.install(abort.signal, vi.fn())).rejects.toThrow()
    expect(await store.ready()).toBe(false)
    expect(await readdir(directory)).toEqual([])
    await store.install(new AbortController().signal, vi.fn())
    expect(await store.ready()).toBe(true)
  })

  it('does not extract a failed download', async () => {
    const unpackModel = vi.fn(unpack)
    const verify = vi.fn<typeof download>().mockRejectedValue(new Error('Digest mismatch'))
    const store = createModelStore(directory, assets, verify, unpackModel)
    await expect(store.install(new AbortController().signal, vi.fn())).rejects.toThrow('Digest mismatch')
    expect(unpackModel).not.toHaveBeenCalled()
    expect(await readdir(directory)).toEqual([])
  })

  it('streams fixed tar members as regular files and caps expanded bytes', async () => {
    const fixture = join(directory, 'fixture.tar')
    const tar = process.platform === 'win32'
      ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
      : '/usr/bin/tar'
    await writeFile(join(directory, 'voice'), 'fixture sample')
    await writeFile(join(directory, 'other'), 'ignored')
    const archive = spawnSync(tar, ['-cf', fixture, '-C', directory, 'voice', 'other'])
    expect(archive.status, archive.stderr?.toString()).toBe(0)
    const downloadFixture = async (_asset: ModelAsset, destination: string) => { await copyFile(fixture, destination) }
    const set = (maxBytes: number): ModelAsset[] => [{
      ...assets[0], contents: { members: [{ filename: 'voice', maxBytes, sha256: digest('fixture sample') }] }
    }]
    const rejected = createModelStore(join(directory, 'rejected'), set(5), downloadFixture)
    await expect(rejected.install(new AbortController().signal, vi.fn())).rejects.toThrow('size limit')
    expect(await rejected.ready()).toBe(false)
    expect(await readdir(join(directory, 'rejected'))).toEqual([])

    const accepted = createModelStore(join(directory, 'accepted'), set(30), downloadFixture)
    await accepted.install(new AbortController().signal, vi.fn())
    expect(await readFile(join(accepted.modelDirectory, 'voice'), 'utf8')).toBe('fixture sample')
    expect(await readdir(accepted.modelDirectory)).toEqual(['.verified-models', 'voice'])
  })

  it('rejects a linked model root for readiness and removal', async () => {
    const real = createModelStore(join(directory, 'real'), assets, download, unpack)
    await real.install(new AbortController().signal, vi.fn())
    const alias = join(directory, 'alias')
    await symlink(join(directory, 'real'), alias, process.platform === 'win32' ? 'junction' : 'dir')
    const linked = createModelStore(alias, assets, download, unpack)
    expect(await linked.ready()).toBe(false)
    await expect(linked.remove()).rejects.toThrow('Invalid voice model directory')
    expect(await real.ready()).toBe(true)
  })
})
