import type { ReactElement, ReactNode } from 'react'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

/**
 * The one polite announcer a canvas page owns, and the "compact" flag its decision cards read. It lived inside
 * CanvasFrame; it is its own module so the run view (which no longer draws CanvasFrame) and the Team page (which still
 * does) share one context. CanvasFrame re-exports everything here, so importers did not change.
 */
const FrameContext = createContext<{ compact: boolean; announce: ((text: string) => void) | null }>({ compact: false, announce: null })

/** True while the surrounding frame is under its compact height (cards fold their body, a proposal may take the stage). */
export function useFrameCompact(): boolean {
  return useContext(FrameContext).compact
}

/**
 * Says a line through the frame's one polite announcer (`tray-announce`), so a card never adds a live region of its
 * own. null outside a frame: the caller then keeps its own status role. The function is stable.
 */
export function useFrameAnnounce(): ((text: string) => void) | null {
  return useContext(FrameContext).announce
}

/** Lines already said, keyed by owner (a proposal id) and text, so a remounted card does not say them again (review L-b). */
const saidOnce = new Set<string>()
const SAID_ONCE_MAX = 500

/** Says `text` through the frame's announcer once per `key` and text for the life of the window; null says nothing. */
export function useAnnounceOnce(key: string, text: string | null): void {
  const announce = useFrameAnnounce()
  useEffect(() => {
    if (!text || !announce) return
    const k = JSON.stringify([key, text])
    if (saidOnce.has(k)) return
    // Evict the oldest line only, so cards still mounted do not repeat theirs.
    if (saidOnce.size >= SAID_ONCE_MAX) saidOnce.delete(saidOnce.values().next().value as string)
    saidOnce.add(k)
    announce(text)
  }, [key, text, announce])
}

/** Within this long of the previous line a new one is appended to it, so two lines said together are both heard (review L-a). */
const JOIN_WINDOW_MS = 1000
const JOIN_MAX_CHARS = 600

/** The line to say: `text` alone, or appended to a previous line younger than JOIN_WINDOW_MS. Pure. */
export function joinAnnouncement(prev: { text: string; at: number } | null, text: string, now: number): string {
  if (!prev || !prev.text || now - prev.at >= JOIN_WINDOW_MS) return text
  const before = prev.text.trimEnd()
  if (before === text || before.endsWith(` ${text}`)) return before
  // A full stop between lines that end without one, so a screen reader does not run two sentences together.
  // Not after a stop, an ellipsis or a closing quote or bracket, which already end the line.
  const joined = `${before}${/[.!?:;…)\]}"'”’»]$/.test(before) ? '' : '.'} ${text.trimStart()}`
  return joined.length > JOIN_MAX_CHARS ? text : joined
}

/** An arrival line for assistive tech. `n` changes on every arrival so an identical line is announced again. */
export interface FrameAnnouncement {
  text: string
  n: number
}

/**
 * One persistent, visually hidden polite status region (always mounted, empty when idle). For each announcement the text
 * is cleared and set on the next animation frame, so screen readers see a change in an existing region.
 */
function FrameAnnouncer({ announcement }: { announcement?: FrameAnnouncement }): ReactElement {
  const [text, setText] = useState('')
  const key = announcement ? announcement.n : 0
  useEffect(() => {
    setText('')
    if (!announcement?.text) return undefined
    const id = requestAnimationFrame(() => setText(announcement.text))
    return () => cancelAnimationFrame(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return (
    <p className="sr-only" role="status" aria-live="polite" data-testid="tray-announce">
      {text}
    </p>
  )
}

/**
 * Provides the announcer and the compact flag to everything inside, and renders the one live region after `children`.
 * `announcement` is the owner's own arrival line; cards add theirs through useFrameAnnounce. A line said within a second
 * of the previous one is appended to it, otherwise the newest replaces it.
 */
export function FrameProvider({ children, compact = false, announcement }: { children: ReactNode; compact?: boolean; announcement?: FrameAnnouncement }): ReactElement {
  const seq = useRef(0)
  const [said, setSaid] = useState<FrameAnnouncement | undefined>(undefined)
  const last = useRef<{ text: string; at: number } | null>(null)
  const announce = useCallback((text: string) => {
    if (!text) return
    const now = Date.now()
    const line = joinAnnouncement(last.current, text, now)
    // A line already said within the window is not said again.
    if (last.current && line === last.current.text && now - last.current.at < JOIN_WINDOW_MS) return
    last.current = { text: line, at: now }
    seq.current += 1
    setSaid({ text: line, n: seq.current })
  }, [])
  const arrivalKey = announcement ? announcement.n : 0
  useEffect(() => {
    if (announcement?.text) announce(announcement.text)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivalKey])
  const ctx = useMemo(() => ({ compact, announce }), [compact, announce])
  return (
    <FrameContext.Provider value={ctx}>
      {children}
      <FrameAnnouncer announcement={said} />
    </FrameContext.Provider>
  )
}
