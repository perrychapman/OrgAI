// Pure helpers of the settings frame (F8, docs/design/app-design-system/impl/F8.md): the "Saved" note's state from the
// store's save status, the order of search hits per area, and the scroll that keeps the active tab in view when the nav
// card is a horizontal row (760 px and under).
import type { SaveStatus } from '../../store/useAppStore'
import type { SettingsSearchHit } from '../../lib/settingsSearch'

/** How long "Saved" stays before it fades (Settings.md 3, "Saved note"). */
export const SAVED_VISIBLE_MS = 2000
/** How long the faded word stays in the DOM after it starts fading (longer than the exit token, so the fade can finish). */
export const SAVED_FADE_MS = 400

export type SavedNotePhase = 'idle' | 'saving' | 'saved' | 'fading' | 'error'

export interface SavedNoteView {
  phase: SavedNotePhase
  /** Visible text; empty when idle. */
  text: string
  /** Tooltip: the time of a save, or the whole failure message. */
  title?: string
  /** Milliseconds until the phase changes by itself (saved to fading, fading to idle); undefined when it never does. */
  nextInMs?: number
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

/**
 * What the note shows for a save status at `now`. "Saved" only for a save that finished in the last two seconds (a stale
 * success from another page is never shown as news), then it fades; "Saving…" while a save runs; a failure stays until
 * the next save starts. The note never says "Saved" for a save that failed: only the store's `saved` state, which
 * `trackSave` sets after the call resolved, shows it.
 */
export function savedNoteView(status: SaveStatus, now: number): SavedNoteView {
  if (status.state === 'saving') return { phase: 'saving', text: 'Saving…' }
  if (status.state === 'error') {
    const text = status.message ? `Save failed: ${status.message}` : 'Save failed'
    return { phase: 'error', text, title: text }
  }
  if (status.state === 'saved' && status.at !== undefined) {
    const age = Math.max(0, now - status.at)
    const title = `Saved ${clock(status.at)}`
    if (age < SAVED_VISIBLE_MS) return { phase: 'saved', text: 'Saved', title, nextInMs: SAVED_VISIBLE_MS - age }
    if (age < SAVED_VISIBLE_MS + SAVED_FADE_MS) return { phase: 'fading', text: 'Saved', title, nextInMs: SAVED_VISIBLE_MS + SAVED_FADE_MS - age }
  }
  return { phase: 'idle', text: '' }
}

/**
 * Search hits in the order the area wants them: the area's own hits first (project hits on a project's Settings tab, app
 * hits in App settings), each group keeping the search's ranking. Both kinds stay, so a project tab still finds app
 * settings ("Warn me at", AI providers) after the App group left its nav (UX Evaluator review, F8).
 */
export function orderHitsForArea(hits: readonly SettingsSearchHit[], area: 'app' | 'project'): SettingsSearchHit[] {
  const own = hits.filter((h) => (area === 'project' ? h.target.kind === 'project' : h.target.kind !== 'project'))
  const other = hits.filter((h) => !own.includes(h))
  return [...own, ...other]
}

/**
 * The scrollLeft that brings a tab fully into a horizontally scrolling list, or null when it is already in view.
 * `pad` keeps the tab clear of the row's faded edge.
 */
export function scrollLeftToShow(scrollLeft: number, viewWidth: number, tabLeft: number, tabWidth: number, pad = 16): number | null {
  if (viewWidth <= 0) return null
  if (tabLeft - pad < scrollLeft) return Math.max(0, tabLeft - pad)
  if (tabLeft + tabWidth + pad > scrollLeft + viewWidth) return Math.max(0, tabLeft + tabWidth + pad - viewWidth)
  return null
}

/** Next tab index for a key in the nav (all four arrows, Home, End; wraps); null for any other key. */
export function navKeyTarget(key: string, index: number, count: number): number | null {
  if (count <= 0) return null
  const i = index >= 0 ? index : 0
  if (key === 'ArrowDown' || key === 'ArrowRight') return (i + 1) % count
  if (key === 'ArrowUp' || key === 'ArrowLeft') return (i - 1 + count) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}
