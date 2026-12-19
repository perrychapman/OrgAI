import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { VOICE_IPC, type VoiceApi, type VoiceSpeech } from '@shared/types'
import type { microphonePermissions } from './voicePermissions'

type Register = (channel: string, fn: (event: IpcMainInvokeEvent, input: unknown) => unknown) => void
type Service = Omit<VoiceApi, 'arm'>
export type VoiceController = ReturnType<typeof createVoiceController>

function speech(input: unknown): VoiceSpeech {
  const { text, speaker, speed } = (input ?? {}) as Partial<VoiceSpeech>
  if (typeof text !== 'string' || !text.trim() || text.length > 400 || text.includes('\0') ||
      typeof speaker !== 'number' || !Number.isSafeInteger(speaker) || speaker < 0 ||
      typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0.7 || speed > 1.4) {
    throw new Error('Invalid speech settings.')
  }
  return { text, speaker, speed }
}

function recording(input: unknown): Float32Array {
  if (!(input instanceof Float32Array) || !input.length || input.length > 480000 ||
      input.buffer.byteLength !== input.byteLength || !(input.buffer instanceof ArrayBuffer) ||
      !input.every(x => Number.isFinite(x) && Math.abs(x) <= 1)) throw new Error('Invalid recording.')
  return input
}

export function createVoiceController(service: Service, mic: ReturnType<typeof microphonePermissions>) {
  let owner: WebContents | undefined
  async function cancel(wc: WebContents) {
    mic.revoke(wc)
    if (owner === wc) await service.cancel()
  }
  async function run(wc: WebContents, work: (signal: AbortSignal) => Promise<unknown>) {
    if (owner) throw new Error('Voice is busy. Try again shortly.')
    owner = wc
    const abort = new AbortController()
    const stop = () => {
      abort.abort()
      void cancel(wc).catch(() => {})
    }
    wc.once('destroyed', stop)
    wc.once('render-process-gone', stop)
    wc.once('did-start-loading', stop)
    const onCancel = () => abort.abort()
    cancelPending = onCancel
    try {
      return await work(abort.signal)
    } finally {
      cancelPending = undefined
      owner = undefined
      wc.off('destroyed', stop)
      wc.off('render-process-gone', stop)
      wc.off('did-start-loading', stop)
    }
  }
  let cancelPending: (() => void) | undefined
  return {
    dispose() {
      cancelPending?.()
      void service.cancel().catch(() => {})
    },
    async invoke(event: IpcMainInvokeEvent, operation: keyof VoiceApi, input?: unknown) {
      const { sender: wc, senderFrame } = event
      if (!senderFrame || senderFrame !== wc.mainFrame || !mic.trusted(wc, senderFrame.url)) throw new Error('Voice requires an OrgAI window.')
      switch (operation) {
        case 'status': return service.status()
        case 'arm':
          if (owner || (await service.status()).phase !== 'ready' || owner || wc.isDestroyed() ||
              senderFrame !== wc.mainFrame || !mic.trusted(wc, senderFrame.url)) throw new Error('Voice is unavailable.')
          return mic.arm(wc)
        case 'cancel':
          if (owner === wc) cancelPending?.()
          return cancel(wc)
        case 'remove': return run(wc, () => service.remove())
        case 'install': return run(wc, () => service.install())
        case 'transcribe': {
          mic.revoke(wc)
          const samples = recording(input)
          return run(wc, () => service.transcribe(samples))
        }
        case 'speak': {
          const request = speech(input)
          return run(wc, async signal => {
            const state = await service.status()
            if (signal.aborted || !state.speakers.some(s => s.id === request.speaker)) throw new Error('Voice unavailable.')
            return service.speak(request)
          })
        }
      }
    }
  }
}

export function registerVoiceIpc(controller: VoiceController, mutate: Register, read: Register): void {
  for (const operation of Object.keys(VOICE_IPC) as (keyof VoiceApi)[]) {
    const register = operation === 'status' || operation === 'cancel' ? read : mutate
    register(VOICE_IPC[operation], (e, input) => controller.invoke(e, operation, input))
  }
}
