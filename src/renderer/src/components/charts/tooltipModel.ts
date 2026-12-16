/**
 * Pure placement for the chart kit's one tooltip (Charts.md section 12). The tooltip sits right of the mark, flips to its
 * left near the plot's edge and is kept inside the plot. The horizontal rule is `tooltipPlacement` (lib/usageSpend.ts), the
 * same one the old Usage chart used; this wrapper adds the vertical clamp and the bounds defaults.
 */
import { tooltipPlacement } from '../../lib/usageSpend'

/** Where the mark is, in the coordinates of the tooltip's positioned parent (the plot's wrapper). */
export interface TooltipAnchor {
  /** The mark's (slot's) centre. */
  x: number
  /** The top of the tooltip: usually the top of the mark, kept inside `bounds` after measuring. */
  y: number
  /** Half the mark's width, so the tooltip clears it. */
  half: number
}

export interface TooltipBounds {
  left: number
  right: number
  /** Optional vertical limits; without them `y` is used as is. */
  top?: number
  bottom?: number
}

export interface TooltipPlacement {
  side: 'right' | 'left'
  left: number
  top: number
}

/** Gap between the mark and the tooltip. */
export const TOOLTIP_GAP = 8

export function placeTooltip(input: { anchor: TooltipAnchor; width: number; height: number; bounds: TooltipBounds; gap?: number }): TooltipPlacement {
  const { anchor, width, height, bounds } = input
  const h = tooltipPlacement({
    cx: anchor.x,
    half: anchor.half,
    width,
    viewLeft: bounds.left,
    viewRight: bounds.right,
    gap: input.gap ?? TOOLTIP_GAP
  })
  // Keep it inside vertically; when it is taller than the room the top limit wins (the start is never cut off).
  let top = anchor.y
  if (bounds.bottom !== undefined) top = Math.min(top, bounds.bottom - height)
  if (bounds.top !== undefined) top = Math.max(top, bounds.top)
  return { side: h.side, left: h.left, top }
}
