import { EventEmitter } from 'node:events'
import type { IpcMainInvokeEvent } from 'electron'
import { expect, it, vi } from 'vitest'
import { VOICE_IPC } from '@shared/types'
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
