/**
 * Pure helpers for the spend chart's dashboard layer (docs/design/usage-dashboard-options.md option D): the tooltip's
 * placement and the reason the previous-period toggle is disabled. No DOM, no React.
 */

// ---------- tooltip geometry (the crosshair's index geometry is in usageAreas.ts) ----------

export interface TipPlacement {
  side: 'right' | 'left'
  /** The tooltip's left edge in the same coordinates as `viewLeft` / `viewRight`. */
  left: number
}

/**
 * Where the tooltip sits: right of the column (clear of the pointer bucket's own bar), flipped to its left when it would
 * pass `viewRight`, and clamped inside [viewLeft, viewRight] when neither side has room.
 */
export function tooltipPlacement(i: { cx: number; half: number; width: number; viewLeft: number; viewRight: number; gap?: number }): TipPlacement {
  const gap = i.gap ?? 8
  const right = i.cx + i.half + gap
  if (right + i.width <= i.viewRight) return { side: 'right', left: right }
  const left = i.cx - i.half - gap - i.width
  if (left >= i.viewLeft) return { side: 'left', left }
  const room = { right: i.viewRight - right, left: i.cx - i.half - gap - i.viewLeft }
  const side = room.right >= room.left ? 'right' : 'left'
  return { side, left: Math.max(i.viewLeft, Math.min(i.viewRight - i.width, side === 'right' ? right : left)) }
}

/** Why the overlay toggle is disabled, or null when it can be used. */
export function overlayDisabledReason(hasPrevious: boolean): string | null {
  return hasPrevious ? null : 'No previous period to compare with.'
}
