import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelAsset } from './download'
import { createModelStore } from './modelStore'

const assets: ModelAsset[] = [{
  url: 'https://github.com/test/archive', bytes: 10, sha256: 'test-archive',
  contents: { members: ['models/voice'] }
}, {
  url: 'https://github.com/test/lexicon', bytes: 10, sha256: 'test-lexicon',
  contents: { filename: 'lexicon' }
}]

const download = async (asset: ModelAsset, destination: string, signal: AbortSignal, onBytes: (bytes: number) => void) => {
  signal.throwIfAborted()
  await writeFile(destination, 'fixture')
  onBytes(asset.bytes)
}
const unpack = async (_archive: string, destination: string, members: readonly string[]) => {
  for (const member of members) {
    const file = join(destination, member)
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
})
