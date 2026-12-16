/**
 * Which reporting lines draw (`motion-draw-line`, docs/design/app-design-system/MOTION.md 3.3): only a line whose target
 * node is new this session of the canvas (from `useNodeArrival`'s `isNew`), never on remount, layout switch or fold.
 * The edge path needs `pathLength="1"` for the recipe. Pure: no DOM.
 */

/** At most this many lines draw together; the rest appear at rest (same cap as node arrivals). */
export const LINE_DRAW_MAX = 12

export function drawingEdgeIds(
  edges: readonly { id: string; target: string }[],
  isNew: (nodeId: string) => boolean,
  options: { reduced?: boolean; max?: number } = {}
): Set<string> {
  const out = new Set<string>()
  if (options.reduced) return out
  const max = options.max ?? LINE_DRAW_MAX
  for (const e of edges) {
    if (out.size >= max) break
    if (isNew(e.target)) out.add(e.id)
  }
  return out
}
