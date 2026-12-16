/**
 * The run view's side panel (the dock) width rules (docs/design/app-design-system/pages/Live.md N6): 360 to 720 px,
 * 448 by default, double-click resets to 448, remembered per window. The canvas beside it never gets narrower than
 * LIVE_CANVAS_MIN_PX; when even the dock's minimum does not fit, the dock shows as its rail. Pure, no DOM.
 */
export const DOCK_W = { min: 360, max: 720, def: 448 } as const
/** The canvas next to the dock never gets narrower than this. */
export const LIVE_CANVAS_MIN_PX = 282
/** The gutter column between the canvas and the dock (the resizer sits in it). */
export const LIVE_GUTTER_PX = 16
/** Below this run view width, with no saved choice, the dock starts as the rail (CLAUDE.md "Live run view"; OPEN-QUESTIONS 7). */
export const DOCK_RAIL_BELOW = 900
/** An arrival that needs room (the Usage page's run link under 1100 px) opens the dock at least this wide. Never saved. */
export const DOCK_ARRIVAL_W = 480
/**
 * A run area (the split under the context row) shorter than this shows its decisions compact (bodies behind Details);
 * taller by the margin to leave. The old frame's COMPACT_FRAME_HEIGHT, measured on what replaced the frame.
 */
export const DECISIONS_COMPACT_BELOW = 570
export const DECISIONS_COMPACT_MARGIN = 64
/** With no saved width the default gives way so the canvas keeps this much (480 px and its border) in a small window. */
export const LIVE_CANVAS_DEFAULT_MIN_PX = 482

const clamp = (w: number, min: number, max: number): number => Math.round(Math.min(Math.max(w, min), Math.max(min, max)))

/**
 * One width budget for the dock. `parent` is the split's width (0 = not measured yet). The canvas keeps its minimum and
 * the gutter; the dock gets what is left, clamped to its range. `fits` is false when even the minimum does not fit.
 * `width` is the width to apply (the saved one clamped, else the default clamped); `saved` is never changed here.
 */
export function dockBudget(parent: number, saved: number | null): { fits: boolean; max: number; width: number } {
  // No saved width: 448, or less (never under 360) where 448 would leave the canvas under 480 px.
  const want = saved ?? (parent > 0 ? Math.max(DOCK_W.min, Math.min(DOCK_W.def, parent - LIVE_CANVAS_DEFAULT_MIN_PX - LIVE_GUTTER_PX)) : DOCK_W.def)
  if (parent <= 0) return { fits: true, max: DOCK_W.max, width: clamp(want, DOCK_W.min, DOCK_W.max) }
  const room = Math.floor(parent - LIVE_CANVAS_MIN_PX - LIVE_GUTTER_PX)
  const fits = room >= DOCK_W.min
  const max = Math.max(DOCK_W.min, Math.min(DOCK_W.max, room))
  return { fits, max, width: clamp(want, DOCK_W.min, max) }
}

/** The width an arrival opens at: the saved (or default) width, at least DOCK_ARRIVAL_W. */
export const dockArrivalWidth = (saved: number | null): number => Math.max(saved ?? DOCK_W.def, DOCK_ARRIVAL_W)

/** Where the width is kept: the main window in localStorage, a run window (its own window) for that window's life only. */
export const DOCK_WIDTH_KEY = 'orgai.liveDockW'

export function readDockWidth(store: Pick<Storage, 'getItem'> | undefined): number | null {
  try {
    const raw = store?.getItem(DOCK_WIDTH_KEY)
    const n = raw === null || raw === undefined ? NaN : Number(raw)
    return Number.isFinite(n) && n > 0 ? clamp(n, DOCK_W.min, DOCK_W.max) : null
  } catch {
    return null
  }
}

export function writeDockWidth(store: Pick<Storage, 'setItem' | 'removeItem'> | undefined, w: number | null): void {
  try {
    if (w === null) store?.removeItem(DOCK_WIDTH_KEY)
    else store?.setItem(DOCK_WIDTH_KEY, String(clamp(w, DOCK_W.min, DOCK_W.max)))
  } catch {
    /* storage unavailable: the width lasts until reload */
  }
}

/** The open / hidden / rail state the run view draws, from what the dock reports. Only the user's own Hide is 'hidden'. */
export function dockStateOf(r: { collapsed: boolean; noRoom: boolean; auto: boolean }): 'open' | 'hidden' | 'rail' {
  if (r.noRoom || r.auto) return 'rail'
  return r.collapsed ? 'hidden' : 'open'
}
