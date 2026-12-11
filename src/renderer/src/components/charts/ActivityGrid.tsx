import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, ReactElement } from 'react'
import { blockRange } from '../../lib/activityMap'
import { ChartTooltip } from './ChartTooltip'
import type { TooltipAnchor } from './tooltipModel'
import { cellSentence, cellTooltip, cellV, dayNameOf, defaultCell, moveGrid, RAMP_STEPS, type GridDay, type GridPos } from './activityGridModel'
import './charts.css'

export type { GridCell, GridDay } from './activityGridModel'

export interface ActivityGridProps {
  /** Oldest first; each day has one cell per row label. */
  days: readonly GridDay[]
  /** One per row: "00", "04" ... (lib/activityMap `BLOCK_LABELS`). */
  rowLabels: readonly string[]
  /** The whole picture in a sentence (`mapText`): the busiest blocks. */
  ariaLabel: string
  /** Columns fade in left to right (page arrival only). */
  draw: boolean
  /** The footer's left label ("8 Nov"); made from the first day when absent. */
  firstDayLabel?: string
  testId?: string
  tooltipTestId?: string
}

/** "8 Nov" from "Sat 8 Nov". */
function shortDay(d: GridDay): string {
  const parts = dayNameOf(d).split(' ')
  return parts.length >= 3 ? parts.slice(-2).join(' ') : parts.join(' ')
}

/**
 * When work happened: 14 days across, six four-hour blocks down (Charts.md section 9). A block later today is an outline,
 * never a zero; today's column is outlined.
 *
 * Keyboard: one focus group with a roving cell. `role="grid"` (rows of gridcells, a row header per block) rather than a
 * plain group: screen readers announce the row and column position and let the user move in both directions with the
 * arrow keys they already know; each cell's name is its own sentence ("Tue 9 Dec, 12:00 to 16:00: 3 runs"), so nothing
 * depends on the tooltip. Arrow keys move the cell (real DOM focus), Home and End go to the first and last day of the row,
 * Ctrl+Home and Ctrl+End to the first and last cell. The tooltip shows on hover and on keyboard focus; Escape hides it
 * without moving focus. The grid's own name is the text alternative of the whole picture.
 */
export function ActivityGrid({ days, rowLabels, ariaLabel, draw, firstDayLabel, testId, tooltipTestId }: ActivityGridProps): ReactElement {
  const uid = useId()
  const cellRefs = useRef(new Map<string, HTMLDivElement>())
  const [active, setActive] = useState<GridPos | null>(null)
  const [ptr, setPtr] = useState<GridPos | null>(null)
  const [kbd, setKbd] = useState<GridPos | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [anchor, setAnchor] = useState<TooltipAnchor | null>(null)

  const dims = { days: days.length, blocks: rowLabels.length }
  const tabStop = active && active.day < dims.days && active.block < dims.blocks ? active : defaultCell(days)
  const shown = ptr ?? kbd
  const shownKey = shown ? `${shown.day}:${shown.block}` : null
  const tipOn = shown !== null && dismissed !== shownKey && days[shown.day]?.cells[shown.block] !== undefined
  const tip = tipOn && shown ? cellTooltip(days[shown.day]!, shown.block) : null

  useEffect(() => {
    if (dismissed !== null && dismissed !== shownKey) setDismissed(null)
  }, [dismissed, shownKey])

  useLayoutEffect(() => {
    const el = tipOn && shown ? cellRefs.current.get(`${shown.day}:${shown.block}`) : null
    if (!el) {
      setAnchor(null)
      return
    }
    const next: TooltipAnchor = { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop - 6, half: el.offsetWidth / 2 }
    setAnchor((a) => (a && a.x === next.x && a.y === next.y && a.half === next.half ? a : next))
  }, [tipOn, shown?.day, shown?.block, dims.days])

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.altKey || e.metaKey) return
    if (e.key === 'Escape') {
      if (!tipOn) return
      setDismissed(shownKey)
      e.preventDefault()
      e.stopPropagation()
      return
    }
    const next = moveGrid(tabStop, e.key, dims, e.ctrlKey)
    if (!next) return
    setActive(next)
    setPtr(null)
    setKbd(next)
    setDismissed(null)
    cellRefs.current.get(`${next.day}:${next.block}`)?.focus()
    e.preventDefault()
  }

  return (
    <div className={`chart-heat-wrap${draw ? ' is-draw' : ''}`} data-testid={testId}>
      <div className="chart-heat-body">
        <div className="chart-heat" role="grid" aria-label={ariaLabel} aria-rowcount={dims.blocks} aria-colcount={dims.days} onKeyDown={onKeyDown}>
          {rowLabels.map((label, b) => (
            <div key={label} className="chart-heat-row" role="row" aria-rowindex={b + 1}>
              <span className="chart-heat-label" role="rowheader" aria-label={blockRange(b)}>
                {label}
              </span>
              {days.map((d, di) => {
                const cell = d.cells[b]
                if (!cell) return null
                const isTab = tabStop.day === di && tabStop.block === b
                const key = `${di}:${b}`
                return (
                  <div
                    key={d.key}
                    ref={(el) => {
                      if (el) cellRefs.current.set(key, el)
                      else cellRefs.current.delete(key)
                    }}
                    className={`chart-heat-cell${d.today ? ' is-now' : ''}${cell.state === 'future' ? ' is-future' : ''}${cell.state === 'zero' ? ' is-zero' : ''}`}
                    role="gridcell"
                    tabIndex={isTab ? 0 : -1}
                    aria-colindex={di + 1}
                    aria-label={cellSentence(d, b)}
                    data-state={cell.state}
                    data-runs={cell.runs}
                    data-date={d.key}
                    style={{ '--v': cellV(cell), '--col': di } as CSSProperties}
                    onPointerEnter={() => setPtr({ day: di, block: b })}
                    onPointerLeave={() => setPtr(null)}
                    onFocus={(e) => {
                      setActive({ day: di, block: b })
                      // A click focuses a cell without a keyboard tooltip; Tab and the arrow keys show it.
                      setKbd(e.currentTarget.matches(':focus-visible') ? { day: di, block: b } : null)
                    }}
                    onBlur={() => setKbd(null)}
                  />
                )
              })}
            </div>
          ))}
        </div>
        {tip && anchor ? <ChartTooltip id={`${uid}tip`} title={tip.title} lines={[]} total={tip.total} anchor={anchor} fitHeight testId={tooltipTestId} /> : null}
      </div>
      <div className="chart-heat-foot">
        <span className="chart-mono">{firstDayLabel ?? (days[0] ? shortDay(days[0]) : '')}</span>
        <span className="chart-heat-scale" aria-hidden="true">
          Fewer
          {RAMP_STEPS.map((v) => (
            <i key={v} style={{ '--v': v } as CSSProperties} />
          ))}
          More
        </span>
        <b>Today</b>
      </div>
    </div>
  )
}
