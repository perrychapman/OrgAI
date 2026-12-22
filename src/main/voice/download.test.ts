import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadAsset, type ModelAsset } from './download'

const bytes = 'offline model fixture'
const asset: ModelAsset = {
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/model/test',
  bytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
  contents: { filename: 'model' }
}

describe('voice asset verification', () => {
  let directory: string
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'orgai-voice-download-')) })
  afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

  it.each(['Serveurperso/Qwen3-TTS-GGUF', 'csukuangfj/kokoro-multi-lang-v1_0'])(
    'isolates %s redirects from both untrusted and GitHub release hosts', async repo => {
    const model = { ...asset, url: 'https://huggingface.co/' + repo + '/resolve/pin/example.gguf' }
    const signal = new AbortController().signal
    const target = join(directory, 'voice.gguf')
    for (const location of ['https://us.aws.cdn.hf.co.invalid/test', 'https://github.com/release', 'http://us.aws.cdn.hf.co/model']) {
      const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 302, headers: { location } }))
      await expect(downloadAsset(model, target, signal, vi.fn(), request)).rejects.toThrow(/location/)
      expect(request).toHaveBeenCalledOnce()
    }
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://us.aws.cdn.hf.co/model' } }))
      .mockResolvedValueOnce(new Response(bytes))
    await downloadAsset(model, target, signal, vi.fn(), request)
    expect(await readFile(target, 'utf8')).toBe(bytes)
    expect(request.mock.calls.every(([, init]) => init?.credentials === 'omit')).toBe(true)
  })

  it('follows approved HTTPS redirects and publishes streamed byte progress', async () => {
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, {
        status: 302, headers: { location: 'https://release-assets.githubusercontent.com/test' }
      }))
      .mockResolvedValueOnce(new Response(bytes))
    const count = vi.fn()
    const destination = join(directory, 'model')
    await downloadAsset(asset, destination, new AbortController().signal, count, request)
    expect(await readFile(destination, 'utf8')).toBe(bytes)
    expect(count).toHaveBeenCalledWith(bytes.length)
    expect(request.mock.calls.map(([url]) => String(url))).toEqual([
      asset.url, 'https://release-assets.githubusercontent.com/test'
    ])
    expect(request.mock.calls[0][1]).toMatchObject({ credentials: 'omit', redirect: 'manual' })
  })

  it.each([
    'http://release-assets.githubusercontent.com/test', 'https://other.example/test',
    'https://me:secret@github.com/test', 'https://github.com:444/test'
  ])('refuses a redirect to %s before requesting it', async location => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 302, headers: { location } }))
    await expect(downloadAsset(asset, join(directory, 'model'), new AbortController().signal, vi.fn(), request))
      .rejects.toThrow('location')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['overlong', bytes + '!', 'expected size'],
    ['truncated', bytes.slice(1), 'integrity'],
    ['changed', 'X' + bytes.slice(1), 'integrity']
  ])('rejects %s bytes', async (_label, body, message) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(body))
    await expect(downloadAsset(asset, join(directory, 'model'), new AbortController().signal, vi.fn(), request))
      .rejects.toThrow(message)
  })
})
