/** The Team dock's width (SPEC "Resizable side panel"): 360 to 720 px, 448 by default. */
export const DOCK_W = { min: 360, max: 720, def: 448 } as const

/** The width to draw: the saved width clamped to the bounds, or the default when nothing is saved. Pure. */
export function clampDockWidth(saved: number | null | undefined): number {
  if (typeof saved !== 'number' || !Number.isFinite(saved)) return DOCK_W.def
  return Math.round(Math.min(DOCK_W.max, Math.max(DOCK_W.min, saved)))
}
