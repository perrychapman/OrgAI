import { describe, expect, it, vi } from 'vitest'
import { makeVoiceService } from './index'
import type { VoiceReply } from './workerClient'

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

function dependencies(supported = true) {
  const models = {
    modelDirectory: 'unused',
    downloadBytes: 42,
    ready: vi.fn<() => Promise<boolean>>().mockResolvedValue(false),
    install: vi.fn<(signal: AbortSignal, progress: (fraction: number) => void) => Promise<void>>(),
    remove: vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  }
  const worker = {
    run: vi.fn<(_request: unknown, _signal: AbortSignal) => Promise<VoiceReply>>(),
    stop: vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  }
  return { models, worker, service: makeVoiceService(models, worker, () => supported) }
}

describe('local voice service', () => {
  it('lists the verified natural voices first and sends their speed directly to local synthesis', async () => {
    const { models, worker } = dependencies()
    const natural = dependencies().models
    const pocket = dependencies().models
    const service = makeVoiceService(models, worker, () => true, pocket, true, undefined, natural)
    models.ready.mockResolvedValue(true)
    pocket.ready.mockResolvedValue(true)
    natural.ready.mockResolvedValue(true)
    const input = { speaker: 324, text: 'Ready?', speed: 1.25 }
    const audio = { sampleRate: 24000, samples: new Float32Array([0]) }
    worker.run.mockResolvedValue({ kind: 'speak', audio })

    expect((await service.status()).speakers.map(speaker => speaker.id))
      .toEqual([324, 316, 318, 303, 302, 322, 321, 326, 200, 201, 202, 203])
    pocket.ready.mockResolvedValue(false)
    await expect(service.speak(input)).resolves.toEqual(audio)
    expect(worker.run).toHaveBeenCalledWith({ kind: 'speak', input }, expect.any(AbortSignal))
    natural.ready.mockResolvedValue(false)
    expect((await service.status()).speakers).toEqual([])
    await expect(service.speak(input)).rejects.toThrow('unavailable')
    expect(worker.run).toHaveBeenCalledOnce()
  })

  it('uses the shipped voice files without installing, removing or repairing them in place', async () => {
    const { models, worker } = dependencies()
    const pocket = dependencies().models
    const service = makeVoiceService(models, worker, () => true, pocket, true)
    models.ready.mockResolvedValue(true)
    pocket.ready.mockResolvedValue(true)
    const state = await service.status()
    expect(state).toMatchObject({ bundled: true, phase: 'ready', downloadBytes: 0 })
    expect(state.speakers.map(s => s.id)).toEqual([200, 201, 202, 203])
    const partial = makeVoiceService(models, worker, () => true, pocket, true, async p => p.id === 201)
    expect((await partial.status()).speakers.map(s => s.id)).toEqual([201])
    await expect(service.speak({ speaker: 110, text: 'Hello', speed: 1 })).rejects.toThrow('Invalid')
    expect(state.pocketBytes).toBeUndefined()
    await expect(service.install()).rejects.toThrow('included')
    await expect(service.install('pocket')).rejects.toThrow('included')
    await expect(service.remove()).rejects.toThrow('included')
    pocket.ready.mockResolvedValue(false)
    const fallback = await service.status()
    expect(fallback).toMatchObject({ bundled: true, phase: 'ready' })
    expect(fallback.speakers).toEqual([])
    expect(fallback.pocketBytes).toBeUndefined()
    expect(await makeVoiceService(models, worker, () => false, pocket, true).status())
      .toMatchObject({ bundled: true, phase: 'unsupported' })
    await expect(service.speak({ speaker: 200, text: 'Hello', speed: 1 })).rejects.toThrow()
    expect(worker.run).not.toHaveBeenCalled()
    for (const store of [models, pocket]) {
      expect(store.install).not.toHaveBeenCalled()
      expect(store.remove).not.toHaveBeenCalled()
    }
  })
  it('only enables Pocket speakers after verification and removes both packs', async () => {
    const { models, worker } = dependencies()
    const pocket = dependencies().models
    const service = makeVoiceService(models, worker, () => true, pocket)
    await expect(service.install('pocket')).rejects.toThrow('base')
    models.ready.mockResolvedValue(true)
    await service.install('pocket')
    expect(pocket.install).toHaveBeenCalledOnce()
    await expect(service.speak({ speaker: 110, speed: 1, text: 'Hello' })).rejects.toThrow('Pocket')
    expect(worker.run).not.toHaveBeenCalled()
    pocket.ready.mockResolvedValue(true)
    expect((await service.status()).speakers).toContainEqual({ id: 110, name: 'Pocket · Lewis' })
    await service.remove()
    expect(pocket.remove).toHaveBeenCalledOnce()
    expect(models.remove).toHaveBeenCalledOnce()
  })
  it('joins installs and describes progress while the install promise is pending', async () => {
    const { models, service } = dependencies()
    const started = deferred()
    const installed = deferred()
    models.install.mockImplementation((_signal, progress) => {
      progress(0.5)
      started.resolve()
      return installed.promise
    })
    expect((await service.status()).phase).toBe('missing')
    const first = service.install()
    const second = service.install()
    await started.promise
    expect(await service.status()).toEqual({ phase: 'installing', progress: 0.5, downloadBytes: 42, speakers: [] })
    models.ready.mockResolvedValue(true)
    installed.resolve()
    await Promise.all([first, second])
    expect(models.install).toHaveBeenCalledOnce()
    expect(await service.status()).toMatchObject({ phase: 'ready', progress: 1 })
    expect((await service.status()).speakers).toHaveLength(11)
  })

  it('removes only after current inference has cancelled and the worker has stopped', async () => {
    const { models, service, worker } = dependencies()
    const started = deferred()
    models.ready.mockResolvedValue(true)
    worker.run.mockImplementation((_request, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('private information')), { once: true })
      started.resolve()
    }))
    const speech = service.speak({ text: 'Hello', speed: 1, speaker: 8 })
    const rejection = expect(speech).rejects.toThrow('operation cancelled')
    await started.promise
    await expect(service.install()).rejects.toThrow('busy')
    await service.remove()
    await rejection
    expect(worker.stop).toHaveBeenCalledBefore(models.remove)
  })

  it('checks bounds and never exposes raw worker errors', async () => {
    const { models, service, worker } = dependencies()
    models.ready.mockResolvedValue(true)
    worker.run.mockRejectedValue(new Error('sensitive local path'))
    await expect(service.transcribe(new Float32Array([NaN]))).rejects.toThrow('16 kHz')
    await expect(service.transcribe(new Float32Array(480_001))).rejects.toThrow('30 seconds')
    await expect(service.speak({ text: 'x'.repeat(401), speaker: 0, speed: 1 })).rejects.toThrow('Invalid')
    await expect(service.speak({ text: 'hello', speaker: 11, speed: 1 })).rejects.toThrow('Invalid')
    await expect(service.speak({ text: 'hello', speaker: 0, speed: Infinity })).rejects.toThrow('Invalid')
    expect(worker.run).not.toHaveBeenCalled()
    await expect(service.transcribe(new Float32Array([0]))).rejects.toThrow(/^Local voice processing failed\.$/)
  })

  it('reports unsupported without reading or starting models', async () => {
    const { models, service, worker } = dependencies(false)
    expect((await service.status()).phase).toBe('unsupported')
    await expect(service.install()).rejects.toThrow('unsupported')
    await expect(service.transcribe(new Float32Array([0]))).rejects.toThrow('unsupported')
    expect(models.ready).not.toHaveBeenCalled()
    expect(worker.run).not.toHaveBeenCalled()
  })
})
