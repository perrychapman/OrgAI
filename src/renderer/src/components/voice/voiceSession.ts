import { useEffect, useLayoutEffect, useSyncExternalStore, type RefObject } from 'react'
import type { VoiceState } from '@shared/types'
import { cleanIpcError } from '../../lib/ipcError'

// cancel is window-wide on the bridge. Keep the slot until the cancellation IPC settles.
type VoiceOwner = object
type Kind = 'dictation' | 'playback' | 'install' | 'remove'
interface VoiceJob {
  continuous: boolean
  owner: VoiceOwner
  kind: Kind
  controller: AbortController
}

let job: VoiceJob | null = null
let status: VoiceState | null = null
let statusRequest: Promise<void> | undefined
let setupError = ''
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function publish(): void {
  listeners.forEach(listener => listener())
}

export function refreshVoice(): Promise<void> {
  if (statusRequest) return statusRequest
  statusRequest = (async () => {
    try {
      status = await window.orgai.voice.status()
      publish()
    } catch {
      // The desktop voice host may be absent or temporarily unavailable.
    }
  })().finally(() => { statusRequest = undefined })
  return statusRequest
}

export function useVoiceState(): VoiceState | null {
  useEffect(() => {
    void refreshVoice()
    const refresh = () => { void refreshVoice() }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])
  return useSyncExternalStore(subscribe, () => status, () => null)
}

export function useVoiceActivity(owner: VoiceOwner): 'own' | 'busy' | 'idle' {
  return useSyncExternalStore(subscribe, () =>
    !job ? 'idle' : job.owner === owner && !job.controller.signal.aborted ? 'own' : 'busy')
}

export function continuousVoice(owner: VoiceOwner): boolean {
  return job?.owner === owner && job.continuous && !job.controller.signal.aborted
}

export function claimVoice(owner: VoiceOwner, kind: Kind, continuous = false): VoiceJob | null {
  if (job || (kind !== 'install' && status?.phase !== 'ready')) return null
  job = { owner, kind, continuous, controller: new AbortController() }
  publish()
  return job
}

export function finishVoice(current: VoiceJob): void {
  if (job !== current || current.controller.signal.aborted) return
  job = null
  publish()
}

export async function cancelVoice(owner: VoiceOwner): Promise<void> {
  const current = job
  if (!current || current.owner !== owner || current.kind === 'remove' || current.controller.signal.aborted) return
  current.controller.abort()
  publish()
  try {
    await window.orgai.voice.cancel()
  } finally {
    job = null
    publish()
  }
}

export function discardVoice(owner: VoiceOwner): void {
  void cancelVoice(owner).catch(() => {})
}

export function stopDraftCapture(): void {
  if (job?.kind === 'dictation') discardVoice(job.owner)
}

/** A mounted dock can be hidden. Release its local media as soon as the active control loses its box. */
export function useVoiceOwner(owner: VoiceOwner, active: boolean, ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => () => discardVoice(owner), [owner])
  useLayoutEffect(() => {
    const node = ref.current
    if (!active || !node) return
    const check = (): void => {
      if (document.hidden || !node.getClientRects().length || node.closest('[inert]') ||
        (document.querySelector('dialog:modal') && !node.closest('dialog:modal'))) discardVoice(owner)
    }
    const onFocus = (event: FocusEvent): void => {
      if (event.target instanceof Element && event.target.closest('dialog:modal') &&
        event.target.closest('dialog:modal') !== node.closest('dialog:modal')) discardVoice(owner)
    }
    const modal = new MutationObserver(records => {
      if (records.some(r => r.attributeName === 'open' && r.target instanceof HTMLDialogElement &&
        r.target.matches(':modal') && !r.target.contains(node))) discardVoice(owner)
      else check()
    })
    modal.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open', 'inert'] })
    document.addEventListener('focusin', onFocus)
    const observer = new ResizeObserver(check)
    observer.observe(node)
    document.addEventListener('visibilitychange', check)
    return () => {
      observer.disconnect()
      modal.disconnect()
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('visibilitychange', check)
    }
  }, [active, owner, ref])
}

const setupOwner = {}
const studioOwner = {}

export function useVoiceSetup(pack?: 'studio'): { action: 'install' | 'remove' | null; error: string; cancelling: boolean; busy: boolean } {
  const owner = pack === 'studio' ? studioOwner : setupOwner
  const action = useSyncExternalStore(subscribe, () => job?.owner === owner ? job.kind as 'install' | 'remove' : null)
  const error = useSyncExternalStore(subscribe, () => setupError)
  const cancelling = useSyncExternalStore(subscribe, () => job?.owner === owner && job.controller.signal.aborted)
  const activity = useVoiceActivity(owner)
  return { action, error, cancelling, busy: activity === 'busy' }
}

export async function changeVoiceModels(action: 'install' | 'remove', pack?: 'pocket' | 'studio'): Promise<void> {
  if (status?.phase !== (action === 'install' && !pack ? 'missing' : 'ready')) return
  const current = claimVoice(pack === 'studio' ? studioOwner : setupOwner, action)
  if (!current) return
  setupError = ''
  publish()
  const timer = action === 'install' ? setInterval(() => void refreshVoice(), 500) : undefined
  try {
    if (action === 'install') await window.orgai.voice.install(pack)
    else await window.orgai.voice.remove(pack === 'studio' ? 'studio' : undefined)
  } catch (err) {
    if (!current.controller.signal.aborted) setupError = cleanIpcError(err, 'Could not update voice models.')
  } finally {
    clearInterval(timer)
    // Wait for any outstanding poll before reading the settled installation state.
    await statusRequest
    await refreshVoice()
    finishVoice(current)
  }
}

export async function cancelVoiceInstall(pack?: 'studio'): Promise<void> {
  try {
    await cancelVoice(pack === 'studio' ? studioOwner : setupOwner)
  } catch (err) {
    setupError = cleanIpcError(err, 'Could not cancel the installation.')
    publish()
  } finally {
    await statusRequest
    await refreshVoice()
  }
}
