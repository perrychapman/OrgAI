import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, it, vi } from 'vitest'
import { createAppleStudio, METAL_WEIGHTS, supportsMetal } from './appleStudio'
import { studioSession } from './studioClient'

it('only selects native Studio for Apple silicon on macOS 14 and newer', () => {
  expect(supportsMetal('darwin', 'arm64', '23.2.1')).toBe(true)
  expect(supportsMetal('darwin', 'arm64', '25.0.0')).toBe(true)
  expect(supportsMetal('darwin', 'arm64', '22.6.0')).toBe(false)
  expect(supportsMetal('darwin', 'x64', '25.2.0')).toBe(false)
  expect(supportsMetal('win32', 'arm64', '25.2.0')).toBe(false)
  expect(METAL_WEIGHTS.map(m => m.bytes)).toEqual([3876199616, 358980384])
  for (const pin of METAL_WEIGHTS) {
    expect(pin.url).toMatch(/^https:\/\/huggingface\.co\/Serveurperso\/Qwen3-TTS-GGUF\/resolve\/[a-f0-9]{40}\/qwen-.*-BF16\.gguf$/)
    expect(pin.sha256).toMatch(/^[a-f0-9]{64}$/)
  }
})

it('does not advertise, download or start Studio without the app helper', async () => {
  const client = createAppleStudio('missing-app', 'missing-data', studioSession)
  expect(await client.pack!.status()).toBeUndefined()
  expect(await client.available()).toBe(false)
  await expect(client.pack!.install(new AbortController().signal)).rejects.toThrow(/unavailable/)
  await expect(client.warm()).rejects.toThrow(/unavailable/)
  client.dispose()
})

it('frames only a selected profile, delivery and sanitized text and cancels by matching ID', async () => {
  const stdin = new PassThrough(), stdout = new PassThrough()
  const proc = Object.assign(new EventEmitter(), { stdin, stdout, kill: vi.fn() })
  const input: string[] = []
  stdin.on('data', value => input.push(value.toString()))
  const start = vi.fn(() => proc as unknown as ReturnType<Parameters<typeof studioSession>[1]>)
  const client = studioSession(async () => true, start, 'metal')
  const stop = new AbortController()
  const emit = vi.fn()
  const run = client.stream({ text: 'Good\tday.\nTell me more.', speaker: 409, speed: 1, delivery: 'expressive' }, stop.signal, emit)
  await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
  stdout.write('["ready",0,null]\n')
  await vi.waitFor(() => expect(input).toHaveLength(1))
  expect(input[0]).toBe('1\t409\texpressive\tGood day. Tell me more.\n')
  stop.abort()
  await expect(run).rejects.toThrow()
  expect(input.at(-1)).toBe('1\n')
  stdout.write('["pcm",1,"AAAAAA=="]\n')
  expect(emit).not.toHaveBeenCalled()
  client.dispose()
})
