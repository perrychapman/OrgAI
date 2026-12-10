// Pure rules of the output pane beside the chat (docs/design/outputs-viewer.md 1.3, 2.1-2.3): width and mode from the
// stage width, bursts of arrivals, and what one live arrival does. No DOM, no React, no store.
import type { OutputKind } from '@shared/types'
import { OUTPUT_PREVIEW_KINDS } from '@shared/types'

/** Under this stage width the pane takes the whole stage (takeover) and the stage content is inert. */
export const PANE_TAKEOVER_BELOW = 560
/** In beside mode this much of the stage stays visible. */
export const PANE_STAGE_KEEP = 200
export const PANE_MIN = 380
export const PANE_MAX = 680
/** A width the user dragged is clamped to [PANE_DRAG_MIN, S - PANE_DRAG_KEEP]. */
export const PANE_DRAG_MIN = 320
/**
 * A dragged pane may leave less of the stage than the automatic width does (2026-12-10): at 1100x720 the stage is about
 * 540-640 px, and keeping 200 px left the handle almost no travel.
 */
export const PANE_DRAG_KEEP = 120
/** localStorage key of the dragged width (px). */
export const PANE_WIDTH_KEY = 'orgai.outputPane.width'
/** A burst ends after this much quiet, or this long after it started. */
export const BURST_QUIET_MS = 4000
export const BURST_CAP_MS = 20_000
/** An arrival whose output.updatedAt is older than this at arrival is history, never live. */
export const LIVE_WINDOW_MS = 60_000
/** Focus inside the pane this recently counts as engaged. */
export const ENGAGED_FOCUS_MS = 20_000

export type PaneMode = 'beside' | 'takeover'

export function paneMode(stage: number): PaneMode {
  return stage < PANE_TAKEOVER_BELOW ? 'takeover' : 'beside'
}

/** The pane's width in px for a stage of `stage` px and an optional saved (dragged) width. */
export function paneWidth(stage: number, saved?: number | null): number {
  const s = Math.max(0, Number.isFinite(stage) ? stage : 0)
  if (paneMode(s) === 'takeover') return Math.round(s)
  const most = s - PANE_STAGE_KEEP
  if (saved !== undefined && saved !== null && Number.isFinite(saved) && saved > 0) {
    const { min, max } = paneWidthBounds(s)
    return Math.round(Math.max(min, Math.min(max, saved)))
  }
  const want = Math.min(PANE_MAX, Math.max(PANE_MIN, s * 0.45))
  return Math.round(Math.min(want, most))
}

/** The bounds the resize handle offers in beside mode. */
export function paneWidthBounds(stage: number): { min: number; max: number } {
  const s = Math.max(0, Number.isFinite(stage) ? stage : 0)
  const max = Math.max(0, Math.round(s - PANE_DRAG_KEEP))
  return { min: Math.min(PANE_DRAG_MIN, max), max }
}

export interface Burst {
  startedAt: number
  lastAt: number
}

/** One eligible arrival at `now`: continues the burst or starts a new one (`fresh`). */
export function burstStep(burst: Burst | null, now: number): { burst: Burst; fresh: boolean } {
  if (!burst || now - burst.lastAt > BURST_QUIET_MS || now - burst.startedAt > BURST_CAP_MS) return { burst: { startedAt: now, lastAt: now }, fresh: true }
  return { burst: { startedAt: burst.startedAt, lastAt: now }, fresh: false }
}

export function isPreviewable(kind: OutputKind): boolean {
  return OUTPUT_PREVIEW_KINDS.includes(kind)
}

/** One arrival seen after the chain's first loaded list (never one in that snapshot). */
export interface PaneArrival {
  outputId: string
  kind: OutputKind
  /** output.updatedAt (else createdAt) in ms. */
  at: number
}

export interface PaneState {
  /** "Open new files beside the chat" (missing = on). */
  setting: boolean
  closedByUser: boolean
  open: boolean
  shownId: string | null
  /** Focus in the pane lately, a tool on, a draft or unsent marks, an older version, the editor (2.2). */
  engaged: boolean
}

/**
 * What one arrival does (2.1-2.3, 5.4):
 * - 'none': history (older than LIVE_WINDOW_MS); nothing at all.
 * - 'count': raise the toggle count only (setting off, closed by the user, a kind with no preview).
 * - 'open': open the pane on it (the pane is closed and was not closed by the user).
 * - 'switch': the open pane moves to it (first of a new burst, not engaged).
 * - 'strip': "N more files arrived" (same burst, or engaged).
 * - 'follow': a new version of the shown output; the pane follows it (not engaged).
 * - 'stale': a new version of the shown output while engaged: stay and show the "Version n arrived" banner.
 */
export type PaneDecision = 'none' | 'count' | 'open' | 'switch' | 'strip' | 'follow' | 'stale'

export function decideAutoOpen(state: PaneState, arrival: PaneArrival, fresh: boolean, now: number): PaneDecision {
  if (!Number.isFinite(arrival.at) || now - arrival.at > LIVE_WINDOW_MS) return 'none'
  if (state.open && state.shownId === arrival.outputId) return state.engaged ? 'stale' : 'follow'
  if (!state.setting || state.closedByUser || !isPreviewable(arrival.kind)) return 'count'
  if (!state.open) return 'open'
  return fresh && !state.engaged ? 'switch' : 'strip'
}

/**
 * The pane's files in arrival order, oldest first (M4): "1 of 5" is the file made first and "5 of 5" the newest, so the
 * position label, Previous (older) and Next (newer) agree with the "N more files arrived" strip, which counts files that
 * came after the shown one. Sorted by createdAt (the first index write; a new version keeps it); ties keep the input's
 * reverse order (the store lists newest first).
 */
export function inArrivalOrder<T extends { createdAt: number }>(newestFirst: readonly T[]): T[] {
  return newestFirst
    .map((o, i) => ({ o, i }))
    .sort((a, b) => a.o.createdAt - b.o.createdAt || b.i - a.i)
    .map((x) => x.o)
}

/** "2 more files arrived" / "1 more file arrived". */
export function newFilesText(n: number): string {
  return `${n} more ${n === 1 ? 'file' : 'files'} arrived`
}

/** "Files, 2 new" (the toggle's accessible name). */
export function toggleLabel(newCount: number): string {
  return newCount > 0 ? `Files, ${newCount} new` : 'Files'
}

export function staleText(arrived: number, viewed: number): string {
  return `Version ${arrived} arrived. Your marks are on version ${viewed}.`
}

export const AUTO_OPEN_STATUS = 'Opened beside the conversation. Press Tab from the canvas to reach it, or choose Files.'
/** In takeover the stage is covered (inert), so there is no "Tab from the canvas"; Tab from the toolbar reaches it. */
export const AUTO_OPEN_STATUS_TAKEOVER = 'Opened in place of the view. Press Tab from the toolbar to reach it, or Escape inside it to close it.'
export const OPENED_SUFFIX = 'Opened beside the conversation.'

/** Reads the dragged width; null when none or unreadable. */
export function readSavedWidth(store: Pick<Storage, 'getItem'> | null): number | null {
  try {
    const raw = store?.getItem(PANE_WIDTH_KEY)
    const n = raw ? Number(raw) : NaN
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}
