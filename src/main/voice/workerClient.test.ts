import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkerClient } from './workerClient'
import { createModelStore } from './modelStore'

describe('voice child process', () => {
  let directory: string | undefined
  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true })
  })

  it('kills a blocked native-style job and can start a new process afterward', async () => {
    directory = await mkdtemp(join(tmpdir(), 'orgai-voice-worker-'))
    const entry = join(directory, 'fixture.cjs')
    const started = join(directory, 'started')
    await writeFile(entry, `
      const { writeFileSync } = require('node:fs')
      const { join } = require('node:path')
      process.on('message', request => {
        if (request.input?.text === 'malformed') {
          process.send({ kind: 'speak', audio: { sampleRate: 24000, samples: [0] } })
          return
        }
        if (request.input?.text === 'block') {
          writeFileSync(join(process.argv[2], 'started'), String(process.pid))
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0)
        }
        process.send({ kind: 'transcribe', text: request.samples instanceof Float32Array ? 'typed' : 'wrong' })
      })
    `)
    const worker = createWorkerClient(directory, entry)
    try {
      const controller = new AbortController()
      const result = worker.run({ kind: 'speak', input: { text: 'block', speaker: 0, speed: 1 } }, controller.signal)
      const cancelled = expect(result).rejects.toThrow(/abort/i)
      const pid = await vi.waitFor(async () => Number(await readFile(started, 'utf8')), { timeout: 5_000 })
      controller.abort()
      await cancelled
      expect(() => process.kill(pid, 0)).toThrow()
      await expect(worker.run({ kind: 'transcribe', samples: new Float32Array([0, 1]) }, new AbortController().signal))
        .resolves.toEqual({ kind: 'transcribe', text: 'typed' })
      await expect(worker.run({ kind: 'speak', input: { text: 'malformed', speaker: 0, speed: 1 } }, new AbortController().signal))
        .rejects.toThrow('Local voice processing failed')
    } finally {
      await worker.stop()
    }
  })
})

const fixture = process.env.ORGAI_VOICE_MODEL_FIXTURE

it.skipIf(process.env.ORGAI_VOICE_INSTALL_FIXTURE !== '1')('installs the verified public release assets in a fresh fixture', async () => {
  const store = createModelStore(await mkdtemp(join(tmpdir(), 'orgai-voice-models-')))
  await store.install(new AbortController().signal, () => {})
  expect(await store.ready()).toBe(true)
  console.log('Verified offline fixture', store.modelDirectory)
}, 930_000)

it.skipIf(!fixture)('speaks with two real Kokoro voices and transcribes the result with Whisper offline', async () => {
  const worker = createWorkerClient(resolve(fixture!), resolve('out/main/voice-worker.js'))
  const { signal } = new AbortController()
  try {
    const text = 'Hello world. This is a local speech test.'
    const first = await worker.run({ kind: 'speak', input: { text, speaker: 0, speed: 1 } }, signal)
    const second = await worker.run({ kind: 'speak', input: { text, speaker: 5, speed: 1 } }, signal)
    if (first.kind !== 'speak' || second.kind !== 'speak') throw new Error('Expected speech audio.')
    for (const { audio } of [first, second]) {
      expect(audio.sampleRate).toBe(24_000)
      expect(audio.samples.length).toBeGreaterThan(24_000)
      expect(audio.samples.every(Number.isFinite)).toBe(true)
      expect(audio.samples.some(sample => Math.abs(sample) > 0.01)).toBe(true)
    }
    expect(first.audio.samples.slice(0, 24_000)).not.toEqual(second.audio.samples.slice(0, 24_000))

    // Decimate 24 kHz to 16 kHz with linear interpolation for this speech fixture.
    const source = first.audio.samples
    const samples = new Float32Array(Math.floor(source.length * 2 / 3))
    for (let index = 0; index < samples.length; index++) {
      const offset = Math.floor(index * 1.5)
      samples[index] = index % 2 ? (source[offset] + source[offset + 1]) / 2 : source[offset]
    }
    const result = await worker.run({ kind: 'transcribe', samples }, signal)
    expect(result).toMatchObject({ kind: 'transcribe', text: expect.stringMatching(/hello world/i) })
  } finally {
    await worker.stop()
  }
}, 120_000)
