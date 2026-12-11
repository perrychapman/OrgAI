import { useLayoutEffect, useRef } from 'react'
import type { CSSProperties, ReactElement } from 'react'
import { seriesVar } from '../../lib/usageCharts'
import { placeTooltip, type TooltipAnchor, type TooltipBounds } from './tooltipModel'
import './charts.css'

export { placeTooltip, type TooltipAnchor, type TooltipBounds, type TooltipPlacement } from './tooltipModel'

/** One legend-like line of the tooltip: a swatch, the name as text, the value in mono. */
export interface ChartTooltipLine {
  /** Series colour index (0..4, -1 Other). Absent with no `mark` = no swatch. */
  series?: number
  /** A shape instead of a colour: hatch (unknown), stripe (lower bound), dashed (previous period). */
  mark?: 'hatch' | 'stripe' | 'dashed'
  name: string
  value: string
}

export interface ChartTooltipProps {
  /** "Tue 9 Dec", "Today, 07:00 to 08:00". */
  title: string
  lines: readonly ChartTooltipLine[]
  /** The mono total line: "$4.10 · 8 runs". */
  total?: string
  anchor: TooltipAnchor
  /** The element's id. */
  id: string
  /** Limits in the parent's coordinates; defaults to the parent's width (and its height when `fitHeight`). */
  bounds?: TooltipBounds
  /** Also keep the tooltip inside the parent vertically. */
  fitHeight?: boolean
  testId?: string
}

/**
 * The one tooltip every chart uses on hover and on keyboard focus (Charts.md section 12). It is `aria-hidden`: its text
 * equals the focused slot's sentence, which the chart announces itself, so nothing is read twice and no value lives only
 * in a tooltip. Mount it while a slot is shown and keep it mounted between slots: it pops in once (fade and scale from
 * 0.96) and then follows instantly. Position it inside a `position: relative` parent.
 */
export function ChartTooltip({ title, lines, total, anchor, id, bounds, fitHeight, testId }: ChartTooltipProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  // Measured before paint: the width decides the side, the height the clamp.
  useLayoutEffect(() => {
    const el = ref.current
    const parent = el?.offsetParent as HTMLElement | null
    if (!el || !parent) return
    const b: TooltipBounds = {
      left: bounds?.left ?? 0,
      right: bounds?.right ?? parent.clientWidth,
      ...(bounds?.top !== undefined ? { top: bounds.top } : fitHeight ? { top: 0 } : {}),
      ...(bounds?.bottom !== undefined ? { bottom: bounds.bottom } : fitHeight ? { bottom: parent.clientHeight } : {})
    }
    const p = placeTooltip({ anchor, width: el.offsetWidth, height: el.offsetHeight, bounds: b })
    el.style.left = `${p.left}px`
    el.style.top = `${p.top}px`
    el.dataset.side = p.side
  })
  return (
    <div ref={ref} id={id} className="chart-tip" aria-hidden="true" data-testid={testId} style={{ left: 0, top: anchor.y }}>
      <span className="chart-tip-title">{title}</span>
      {lines.map((l, i) => (
        <span key={`${l.name}-${i}`} className="chart-tip-line">
          {l.series !== undefined || l.mark ? (
            <i className={`chart-sw${l.mark === 'hatch' ? ' is-hatch' : l.mark === 'stripe' ? ' is-stripe' : l.mark === 'dashed' ? ' is-dashed' : ''}`} style={l.series !== undefined ? ({ '--c': seriesVar(l.series) } as CSSProperties) : undefined} />
          ) : null}
          <span className="chart-tip-name">{l.name}</span>
          <span className="chart-mono chart-tip-value">{l.value}</span>
        </span>
      ))}
      {total ? <span className="chart-mono chart-tip-total">{total}</span> : null}
    </div>
  )
}
