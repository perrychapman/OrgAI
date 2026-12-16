import { useEffect, useState } from 'react'

/**
 * Row caps per card and the page's two width steps, the same window widths the kit's grid uses (app redesign SPEC.md
 * section 2, `styles/kit/frame.css`):
 * - above 760 px (`wide`): the grid has columns (Needs you beside Working now);
 * - above 1100 px (`pair`): quarter and third spans stay (four stat tiles, three list cards on one row).
 * Nothing on the page sizes itself to a neighbouring card: the layout itself is the kit grid's media queries.
 */
export interface DashCaps {
  /** Above 760 px: the grid has columns. */
  wide: boolean
  /** Above 1100 px: quarter and third spans hold. */
  pair: boolean
  needs: number
  bandRuns: number
  bandAgents: number
  bandAgentsPerRun: number
  setup: number
  /** Pick up where you left off. */
  resume: number
  /** Up next. */
  schedules: number
  /** To-dos. */
  todos: number
}

/** Window widths (px): the grid's own breakpoints (`max-width: 760px` and `1100px`), so a width of exactly 760 is narrow. */
export const WIDE_AT_PX = 761
export const PAIR_AT_PX = 1101

export const NARROW_CAPS: DashCaps = { wide: false, pair: false, needs: 3, bandRuns: 3, bandAgents: 6, bandAgentsPerRun: 4, setup: 3, resume: 4, schedules: 4, todos: 3 }
export const WIDE_CAPS: DashCaps = { wide: true, pair: false, needs: 5, bandRuns: 5, bandAgents: 12, bandAgentsPerRun: 6, setup: 5, resume: 6, schedules: 6, todos: 5 }
export const PAIR_CAPS: DashCaps = { ...WIDE_CAPS, pair: true }

/** Pick up never lists more than this, even after "Show more" (History is the archive). */
export const RESUME_MAX = 12

/**
 * Rows a list card shows before "Show N more": three while the three list cards share a row (above 1100 px, as the
 * board draws them), else the card's own cap.
 */
export function listCap(caps: DashCaps, list: 'resume' | 'todos' | 'schedules'): number {
  return caps.pair ? LIST_ROW_CAP : caps[list]
}

/** Rows of a list card while the three list cards share a row. */
export const LIST_ROW_CAP = 3

export function capsFor(width: number): DashCaps {
  if (width >= PAIR_AT_PX) return PAIR_CAPS
  return width >= WIDE_AT_PX ? WIDE_CAPS : NARROW_CAPS
}

/** The caps for the window's width, kept current on resize. */
export function useDashCaps(): DashCaps {
  const [caps, setCaps] = useState<DashCaps>(() => capsFor(typeof window === 'undefined' ? 0 : window.innerWidth))
  useEffect(() => {
    const measure = (): void => {
      const next = capsFor(window.innerWidth)
      setCaps((c) => (c.wide === next.wide && c.pair === next.pair ? c : next))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  return caps
}
