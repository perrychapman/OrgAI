import { EventEmitter } from 'node:events'
import type { IpcMainInvokeEvent } from 'electron'
import { expect, it, vi } from 'vitest'
import { VOICE_AUDIO, VOICE_IPC } from '@shared/types'
import { NEURAL_SPEAKERS, STUDIO_SPEAKERS, voiceChoices } from '@shared/studioVoices'
import type { StudioClient } from './voice/studioClient'
import { createVoiceController, registerVoiceIpc } from './voiceIpc'
import { allChannels } from './host/jsonCodec'

function event() {
  const mainFrame = { url: 'app' }
  return { sender: Object.assign(new EventEmitter(), { mainFrame, isDestroyed: () => false }), senderFrame: mainFrame } as unknown as IpcMainInvokeEvent
}
function setup() {
  const service = {
    status: vi.fn(async (_signal?: AbortSignal) => ({ phase: 'ready' as const, downloadBytes: 1, progress: 1, speakers: [{ id: 0, name: 'A' }] })),
    transcribe: vi.fn(async () => 'draft'), speak: vi.fn(async () => ({ samples: new Float32Array(1), sampleRate: 24000 })),
    install: vi.fn(async (): Promise<void> => {}), remove: vi.fn(), cancel: vi.fn(async () => {})
  }
  const mic = { trusted: vi.fn(() => true), arm: vi.fn(), revoke: vi.fn(), dispose: vi.fn() }
  const controller = createVoiceController(service, mic)
  return { service, mic, controller, invoke: controller.invoke, e: event() }
}

it('keeps every voice operation off the host and checks the sender', async () => {
  const { controller, mic, e, invoke } = setup()
  const registered = vi.fn()
  registerVoiceIpc(controller, registered, registered)
  expect(registered.mock.calls.map(([channel]) => channel).sort()).toEqual(Object.values(VOICE_IPC).sort())
  for (const channel of Object.values(VOICE_IPC)) expect(allChannels()).not.toContain(channel)
  await expect(invoke({ ...e, senderFrame: null }, 'arm')).rejects.toThrow()
  mic.trusted.mockReturnValue(false)
  await expect(invoke(e, 'arm')).rejects.toThrow()
  expect(mic.arm).not.toHaveBeenCalled()
})

it('requests macOS consent only on arm and never arms after denial, cancellation or navigation', async () => {
  const { service, mic, e } = setup()
  let resolve!: (granted: boolean) => void
  const request = vi.fn(() => new Promise<boolean>(done => { resolve = done }))
  const { invoke } = createVoiceController(service, mic, undefined, undefined, request)
  await invoke(e, 'status')
  await expect(invoke({ ...e, senderFrame: null }, 'arm')).rejects.toThrow()
  expect(request).not.toHaveBeenCalled()
  for (const action of ['deny', 'cancel', 'navigate', 'grant']) {
    const started = invoke(e, 'arm')
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce())
    if (action === 'cancel') await invoke(e, 'cancel')
    if (action === 'navigate') e.sender.emit('did-start-loading')
    resolve(action !== 'deny')
    if (action === 'grant') {
      await started
      expect(mic.arm).toHaveBeenCalledOnce()
    } else {
      await expect(started).rejects.toThrow(action === 'deny' ? /Microphone/ : /unavailable/)
      expect(mic.arm).not.toHaveBeenCalled()
    }
    request.mockClear()
  }
})

it('keeps the built-in pack intact when downloading, cancelling or removing Apple Studio', async () => {
  const { service, mic, e } = setup()
  let installed = false
  const pack = {
    status: async () => ({ phase: installed ? 'ready' as const : 'missing' as const, bytes: 400, progress: Number(installed) }),
    install: vi.fn(async (_signal: AbortSignal) => { installed = true }),
    remove: vi.fn(async () => { installed = false })
  }
  const studio = { pack, available: async () => installed, warm: vi.fn(), stream: vi.fn(), dispose: vi.fn() }
  const { invoke } = createVoiceController(service, mic, undefined, studio)
  await expect(invoke(e, 'install', { pack: 'studio', url: 'untrusted' })).rejects.toThrow()
  await expect(invoke(e, 'remove', 'unexpected')).rejects.toThrow()
  expect(await invoke(e, 'status')).toMatchObject({ studioPack: { phase: 'missing' }, speakers: [{ id: 0 }] })
  await invoke(e, 'install', 'studio')
  expect(await invoke(e, 'status')).toMatchObject({ studioPack: { phase: 'ready' }, speakers: STUDIO_SPEAKERS.map(({ id }) => ({ id })) })
  await invoke(e, 'remove', 'studio')
  expect(installed).toBe(false)
  pack.install.mockImplementationOnce(signal => new Promise<void>((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('cancelled')))
  }))
  const loading = invoke(e, 'install', 'studio')
  await invoke(event(), 'cancel')
  expect(pack.install.mock.lastCall?.[0].aborted).toBe(false)
  await invoke(e, 'cancel')
  await expect(loading).rejects.toThrow('cancelled')
  expect(service.install).not.toHaveBeenCalled()
  expect(service.remove).not.toHaveBeenCalled()
  expect(mic.arm).not.toHaveBeenCalled()
})

it('bounds audio, text and voice parameters before inference', async () => {
  const { service, invoke, e } = setup()
  for (const samples of [[], new Float32Array(), new Float32Array(480001), Float32Array.of(NaN), Float32Array.of(2)]) {
    await expect(invoke(e, 'transcribe', samples)).rejects.toThrow()
  }
  const valid = { text: 'Hello', speed: 1, speaker: 0 }
  for (const bad of [{ text: 'x'.repeat(401) }, { text: ' ' }, { speaker: 5 }, { speed: NaN }, { speed: 2 }]) {
    await expect(invoke(e, 'speak', { ...valid, ...bad })).rejects.toThrow()
  }
  expect(service.transcribe).not.toHaveBeenCalled()
  expect(service.speak).not.toHaveBeenCalled()
  expect(await invoke(e, 'transcribe', Float32Array.of(0.1))).toBe('draft')
  await invoke(e, 'speak', { ...valid, path: 'untrusted' })
  expect(service.speak).toHaveBeenCalledWith(valid)
})

it('arms a ready microphone for the requesting window', async () => {
  const { mic, e, invoke } = setup()
  await invoke(e, 'arm')
  expect(mic.arm).toHaveBeenCalledWith(e.sender)
})

it('restricts speech frames to the listening window and preserves detection during playback cancellation', async () => {
  const { service, mic, e } = setup()
  const detector = { available: vi.fn(async () => true), detect: vi.fn(async (x: unknown) => !!x), stop: vi.fn() }
  const { invoke, dispose } = createVoiceController(service, mic, detector)
  const other = event()
  const frame = new Float32Array(1024)
  expect(await invoke(e, 'status')).toMatchObject({ activityDetection: true })
  await expect(invoke(e, 'activity', frame)).rejects.toThrow()
  await invoke(e, 'arm', true)
  expect(detector.detect).toHaveBeenCalledWith(null)
  await expect(invoke(other, 'activity', frame)).rejects.toThrow()
  await expect(invoke(other, 'arm', true)).rejects.toThrow()
  for (const bad of [undefined, [], new Float32Array(), new Float32Array(1025), frame.subarray(2), Float32Array.of(-2), Float32Array.of(NaN)]) {
    await expect(invoke(e, 'activity', bad)).rejects.toThrow()
  }
  await invoke(other, 'endActivity')
  await invoke(e, 'cancel')
  expect(detector.stop).not.toHaveBeenCalled()
  expect(await invoke(e, 'activity', frame)).toBe(true)
  expect(await invoke(e, 'activity', null)).toBe(false)
  await invoke(e, 'endActivity')
  expect(detector.stop).toHaveBeenCalledTimes(1)
  await expect(invoke(e, 'activity', frame)).rejects.toThrow()
  await invoke(e, 'arm', true)
  e.sender.emit('did-start-loading')
  await expect(invoke(e, 'activity', frame)).rejects.toThrow()
  await invoke(e, 'arm', true)
  dispose()
  expect(detector.stop).toHaveBeenCalledTimes(3)
})

it('never grants a live microphone if the requested detector failed to initialize', async () => {
  const { service, mic, e } = setup()
  const detector = { available: vi.fn(async () => true), detect: vi.fn(async () => { throw new Error() }), stop: vi.fn() }
  const { invoke } = createVoiceController(service, mic, detector)
  await expect(invoke(e, 'arm', true)).rejects.toThrow(/filtering/)
  expect(mic.arm).not.toHaveBeenCalled()
  expect(detector.stop).toHaveBeenCalledOnce()
  await invoke(e, 'arm', false)
  expect(mic.arm).toHaveBeenCalledOnce()
})

it.each(['cancel', 'navigate', 'quit'])('never grants a pending microphone request after %s', async action => {
  const { controller, service, mic, invoke, e } = setup()
  const ready = await service.status()
  let finish!: () => void
  service.status.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(ready) }))
  const pending = invoke(e, 'arm')
  const signal = service.status.mock.lastCall?.[0]
  expect(signal?.aborted).toBe(false)
  if (action === 'cancel') await invoke(e, 'cancel')
  else if (action === 'navigate') e.sender.emit('did-start-loading')
  else controller.dispose()
  finish()
  await expect(pending).rejects.toThrow('Voice is unavailable.')
  expect(signal?.aborted).toBe(true)
  expect(mic.arm).not.toHaveBeenCalled()
})

it('isolates busy windows and cancels on renderer loss', async () => {
  const { service, invoke, e } = setup()
  let finish!: () => void
  service.install.mockImplementation(() => new Promise<void>(resolve => { finish = resolve }))
  const installing = invoke(e, 'install')
  await expect(invoke(event(), 'remove')).rejects.toThrow(/busy/)
  await invoke(event(), 'cancel')
  expect(service.cancel).not.toHaveBeenCalled()
  e.sender.emit('destroyed')
  expect(service.cancel).toHaveBeenCalledOnce()
  finish()
  await installing
  await invoke(e, 'remove')
  expect(service.remove).toHaveBeenCalledOnce()
})

it('offers six distinct speakers with or without an installed Studio pack', () => {
  const installed = [324, 303, 321, 316, 326, 322, 318, 302, 200, 201, 202, 203].map(id => ({ id, name: String(id) }))
  const studio = voiceChoices(installed, true)
  expect(studio.map(s => s.name)).toEqual(['Jasper', 'Aiden', 'Daniel', 'Eva', 'Sohee', 'Isabella'])
  for (const roster of [STUDIO_SPEAKERS, NEURAL_SPEAKERS]) {
    expect(new Set(roster.map(s => s.id)).size).toBe(6)
    for (const gender of ['Male', 'Female']) {
      const group = roster.filter(s => s.gender === gender)
      expect(group).toHaveLength(3)
      expect(group.filter(s => s.accent === 'British').map(s => s.name)).toEqual([gender === 'Male' ? 'Daniel' : 'Isabella'])
    }
  }
  expect(voiceChoices(installed, false).map(s => s.id)).toEqual([324, 316, 318, 303, 302, 322])
  expect(voiceChoices(installed.slice(0, 2), false)).toEqual(installed.slice(0, 2))
})

it('routes Studio output only to the requesting trusted frame and stops on navigation', async () => {
  const { service, mic, e } = setup()
  const send = vi.fn()
  Object.assign(e.senderFrame!, { send })
  const testAudio = { samples: Float32Array.of(.04, .5), sampleRate: 24000 }
  let sendPacket!: () => void
  const studio: StudioClient = {
    available: async () => true, warm: vi.fn(async () => {}), dispose: vi.fn(),
    stream: vi.fn(async (_input, signal, emit) => {
      sendPacket = () => emit(testAudio)
      sendPacket()
      await new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled'))))
    })
  }
  const controller = createVoiceController(service, mic, undefined, studio)
  const { invoke } = controller
  const input = { text: 'Hi.', speaker: 400, delivery: 'expressive', speed: 1 }
  const state = await invoke(e, 'status')
  expect(state).toMatchObject({ speakers: STUDIO_SPEAKERS.map(({ id, name }) => ({ id, name })) })
  await expect(invoke({ ...e, senderFrame: null }, 'warm')).rejects.toThrow()
  await invoke(e, 'warm')
  expect(studio.warm).toHaveBeenCalledOnce()
  for (const bad of [{ id: -1, input }, { id: 1.8, input }, { id: 1, input: { ...input, speaker: 0 } },
    { id: 1, input: { ...input, delivery: 'other' } }]) {
    await expect(invoke(e, 'stream', bad)).rejects.toThrow()
  }
  expect(studio.stream).not.toHaveBeenCalled()
  const pending = invoke(e, 'stream', { id: 9, input: { ...input, script: 'ignored', voiceSample: 'ignored' } })
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith(VOICE_AUDIO, 9, testAudio))
  expect(studio.stream).toHaveBeenCalledWith(input, expect.any(AbortSignal), expect.any(Function))
  await invoke(event(), 'cancel')
  expect(service.cancel).not.toHaveBeenCalled()
  e.sender.emit('did-start-loading')
  await expect(pending).rejects.toThrow('cancelled')
  expect(sendPacket).toThrow()
  expect(send).toHaveBeenCalledOnce()
  controller.dispose()
  expect(studio.dispose).toHaveBeenCalledOnce()
})
