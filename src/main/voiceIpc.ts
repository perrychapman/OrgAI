import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { VOICE_AUDIO, VOICE_IPC, type StudioSpeech, type VoiceApi, type VoiceSpeech } from '@shared/types'
import { studioVoice, voiceChoices } from '@shared/studioVoices'
import type { StudioClient } from './voice/studioClient'
import type { microphonePermissions } from './voicePermissions'
import type { VoiceService } from './voice'
import type { ActivityClient } from './voice/activityClient'

type Register = (channel: string, fn: (event: IpcMainInvokeEvent, input: unknown) => unknown) => void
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

export function createVoiceController(
  service: VoiceService, mic: ReturnType<typeof microphonePermissions>, detector?: ActivityClient,
  studio?: StudioClient, requestMicrophone?: () => Promise<boolean>
) {
  let owner: WebContents | undefined
  let closed = false
  // Speech activity is independent of recognition / synthesis. A barge-in
  // cancels playback, but the original listening session must keep its audio.
  let listening: WebContents | undefined
  function endActivity() {
    if (!listening) return
    listening.off('destroyed', endActivity)
    listening.off('render-process-gone', endActivity)
    listening.off('did-start-loading', endActivity)
    mic.revoke(listening)
    listening = undefined
    detector?.stop()
  }
  async function status(signal?: AbortSignal) {
    const state = await service.status(signal)
    if (state.phase !== 'ready') return state
    const [detection, studioPack, installed] = await Promise.all([
      detector?.available(), studio?.pack?.status(), studio?.pack ? false : studio?.available()
    ])
    const express = studioPack ? studioPack.phase === 'ready' : installed
    return {
      ...state,
      ...(studioPack ? { studioPack } : {}),
      ...(detection ? { activityDetection: true } : {}),
      speakers: voiceChoices(state.speakers, !!express)
    }
  }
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
      if (closed) return
      closed = true
      endActivity()
      studio?.dispose()
      mic.dispose()
      cancelPending?.()
      void service.cancel().catch(() => {})
    },
    async invoke(event: IpcMainInvokeEvent, operation: keyof VoiceApi, input?: unknown) {
      const { sender: wc, senderFrame } = event
      if (closed) throw new Error('Voice is shutting down.')
      if (!senderFrame || senderFrame !== wc.mainFrame || !mic.trusted(wc, senderFrame.url)) throw new Error('Voice requires an OrgAI window.')
      switch (operation) {
        case 'status': return status()
        case 'arm': return run(wc, async signal => {
          mic.revoke(wc)
          if (listening && listening !== wc) throw new Error('Voice is listening in another window.')
          endActivity()
          const state = await status(signal)
          const check = () => {
            if (signal.aborted || state.phase !== 'ready' || wc.isDestroyed() ||
                senderFrame !== wc.mainFrame || !mic.trusted(wc, senderFrame.url)) throw new Error('Voice is unavailable.')
          }
          check()
          if (requestMicrophone) {
            // A system consent sheet can outlive this window or this request.
            // Arm the short-lived Chromium grant only after both still match.
            const granted = await requestMicrophone()
            check()
            if (!granted) throw new Error('Allow OrgAI in System Settings → Privacy & Security → Microphone, then try again.')
          }
          if (input === true) {
            if (!detector || !state.activityDetection) throw new Error('Background noise filtering is unavailable.')
            listening = wc
            wc.once('destroyed', endActivity)
            wc.once('render-process-gone', endActivity)
            wc.once('did-start-loading', endActivity)
            try {
              await detector.detect(null)
              check()
              if (listening !== wc) throw new Error('Voice stopped.')
            } catch {
              endActivity()
              throw new Error('Could not start background noise filtering. Check Voice preferences.')
            }
          }
          mic.arm(wc)
        })
        case 'activity': {
          if (!detector || wc !== listening) throw new Error('Start listening before checking for speech.')
          if (input !== null && (!(input instanceof Float32Array) || input.length > 1024)) throw new Error('Invalid speech frame.')
          return detector.detect(input === null ? null : recording(input))
        }
        case 'endActivity':
          if (wc === listening) endActivity()
          return
        case 'cancel':
          if (owner === wc) cancelPending?.()
          return cancel(wc)
        case 'remove':
          if (input === 'studio' && studio?.pack && !listening) return run(wc, () => studio.pack!.remove())
          if (input !== undefined) throw new Error('Close the conversation before changing Studio voices.')
          return run(wc, () => service.remove())
        case 'install':
          if (input === 'studio' && studio?.pack && !listening) return run(wc, signal => studio.pack!.install(signal))
          if (input !== undefined && input !== 'pocket') throw new Error('Unknown voice pack.')
          return run(wc, () => service.install(input))
        case 'transcribe': {
          mic.revoke(wc)
          const samples = recording(input)
          return run(wc, () => service.transcribe(samples))
        }
        case 'warm': {
          if (!studio || !(await studio.available()) || closed) throw new Error('Studio is unavailable.')
          return studio.warm()
        }
        case 'stream': {
          const { id, input: value } = (input ?? {}) as { id?: number; input?: Partial<StudioSpeech> }
          const request = speech(value)
          const delivery = value?.delivery
          if (!studio || !studioVoice(request.speaker) || typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 ||
              (delivery !== 'steady' && delivery !== 'conversational' && delivery !== 'expressive')) {
            throw new Error('Invalid Studio request.')
          }
          return run(wc, async signal => {
            if ((await service.status(signal)).phase !== 'ready') throw new Error('Voice unavailable.')
            signal.throwIfAborted()
            return studio.stream({ ...request, delivery }, signal, audio => {
              if (signal.aborted || closed || wc.isDestroyed() || senderFrame !== wc.mainFrame ||
                  !mic.trusted(wc, senderFrame.url)) throw new Error('Voice stopped.')
              senderFrame.send(VOICE_AUDIO, id, audio)
            })
          })
        }
        case 'speak': {
          const request = speech(input)
          return run(wc, async signal => {
            const state = await service.status(signal)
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
    const register = ['status', 'cancel', 'endActivity'].includes(operation) ? read : mutate
    register(VOICE_IPC[operation], (e, input) => controller.invoke(e, operation, input))
  }
}
