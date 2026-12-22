import { useEffect, useState, useSyncExternalStore } from 'react'
import { studioVoice } from '@shared/studioVoices'
import type { VoiceState } from '@shared/types'

export const VOICE_SETTINGS_CHANGED = 'orgai-voice-settings-changed'
export const VOICE_PREFERENCES_KEY = 'orgai.voice'

export function startupSpeaker(): number {
  try {
    const value = JSON.parse(localStorage.getItem(VOICE_PREFERENCES_KEY) ?? 'null')
    return value?.prepareStudio === true && studioVoice(value.speaker) ? value.speaker : 0
  } catch { return 0 }
}

export function prepareInNewRun(): boolean {
  try {
    const value = JSON.parse(localStorage.getItem(VOICE_PREFERENCES_KEY) ?? 'null')
    return value === null || (typeof value === 'object' && !Array.isArray(value) &&
      value.prepareStudio !== true && value.preloadNewRun !== false &&
      (value.speaker === undefined || studioVoice(value.speaker)))
  } catch { return false }
}

function subscribe(refresh: () => void) {
  window.addEventListener(VOICE_SETTINGS_CHANGED, refresh)
  window.addEventListener('storage', refresh)
  return () => {
    window.removeEventListener(VOICE_SETTINGS_CHANGED, refresh)
    window.removeEventListener('storage', refresh)
  }
}

// Explicit, device-local output preference. Never arm or request a microphone.
export function useStudioStartup(): void {
  const speaker = useSyncExternalStore(subscribe, startupSpeaker, () => 0)
  useStudio(speaker, !!speaker && !!window.orgai?.voice?.warm)
}

// One speculative load on entry. The main process shares it with the canvas,
// then releases the GPU after idle time if the user sticks with text.
export function useNewRunStudio(state: VoiceState | null, active: boolean): void {
  const prepare = useSyncExternalStore(subscribe, prepareInNewRun, () => false)
  const enabled = active && prepare && state?.phase === 'ready' && state.speakers.some(s => studioVoice(s.id))
  useEffect(() => {
    if (!enabled || !window.orgai?.voice?.warm) return
    const timer = setTimeout(() => {
      if (!document.hidden) void window.orgai.voice.warm().catch(() => {})
    }, 250)
    return () => clearTimeout(timer)
  }, [enabled])
}

export function useStudio(speaker: number, active: boolean) {
  const enabled = active && studioVoice(speaker)
  const [state, setState] = useState<'off' | 'warming' | 'ready' | 'unavailable'>('off')
  useEffect(() => {
    if (!enabled) {
      setState('off')
      return
    }
    let here = true
    const warm = () => {
      void window.orgai.voice.warm().then(() => {
        if (here) setState('ready')
      }, () => {
        if (here) setState('unavailable')
      })
    }
    setState('warming')
    warm()
    // Refresh during a conversation or explicit startup opt-in.
    const timer = setInterval(warm, 150_000)
    return () => { here = false; clearInterval(timer) }
  }, [enabled])
  return state
}
