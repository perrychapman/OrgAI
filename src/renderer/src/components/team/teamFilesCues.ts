import { useEffect, useState } from 'react'

/** A window this short or shorter shows the Team files card compact (its body behind Details), as the old frame did. */
export const SHORT_WINDOW_QUERY = '(max-height: 719px)'

/** True while the window is short (SHORT_WINDOW_QUERY). */
export function useShortWindow(): boolean {
  const [short, setShort] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(SHORT_WINDOW_QUERY).matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined
    const mq = window.matchMedia(SHORT_WINDOW_QUERY)
    const on = (): void => setShort(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return short
}

/** Lines already said, keyed by owner and text, so a remounted card does not say them again. */
const said = new Set<string>()
const SAID_MAX = 500

/** Whether `text` for `key` is new (not said yet this window). Pure apart from the module set; exported for tests. */
export function firstTime(key: string, text: string | null): boolean {
  if (!text) return false
  const k = JSON.stringify([key, text])
  if (said.has(k)) return false
  if (said.size >= SAID_MAX) said.delete(said.values().next().value as string)
  said.add(k)
  return true
}

/**
 * The line a polite region should hold for `key`: `text` the first time it is seen this window (set a frame later, so a
 * screen reader hears the change), else null. Replaces the frame announcer the card used inside the old canvas frame.
 */
export function useSayOnce(key: string, text: string | null): string | null {
  const [line, setLine] = useState<string | null>(null)
  useEffect(() => {
    // Not cancelled on cleanup: a development double effect run must not lose the one time the line is said.
    if (firstTime(key, text)) window.requestAnimationFrame(() => setLine(text))
  }, [key, text])
  return line
}
