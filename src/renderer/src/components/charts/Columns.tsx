import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactElement } from 'react'
import type { Metric } from '../../lib/usageCharts'
import { ChartTooltip } from './ChartTooltip'
import type { TooltipAnchor } from './tooltipModel'
import {
  columnsKeyStep,
  columnsView,
  slotAtX,
  slotSentence,
  slotTooltip,
  type ColumnSeries,
  type ColumnSlot,
  type ColumnsModelInput,
  type CountUnit
} from './columnsModel'
import './charts.css'

export type { ColumnSeries, ColumnSlot, ColumnSegment, CountUnit } from './columnsModel'

export interface ColumnsProps {
  /** One per time bucket, empty ones included (the axis never skips). */
  slots: readonly ColumnSlot[]
  metric: Metric
  /** `index` -1 = Other. One series draws in the accent colour; two or more stack. */
  series: readonly ColumnSeries[]
  /** Series the legend hid: removed from the stack and from the axis maximum. */
  hidden?: ReadonlySet<string>
  /** A series pointed at in the legend or a ranked row; the others dim. */
  highlight?: string | null
  height?: 108 | 120 | 180 | 200 | 220
  /** Five labels; the last is the "now" label (primary, 600). */
  xLabels: readonly string[]
  /** The current bucket (accent-text, glow). */
  nowIndex?: number
  /** The previous period as a dashed rim per slot; an unknown previous is a hollow circle. */
  previous?: readonly (ColumnSlot | null)[]
  /** A drilled bucket: outlined, the others dim. */
  pickedIndex?: number | null
  /** Click or Enter on a slot (a click on a segment passes its series key). */
  onPick?: (i: number, seriesKey?: string) => void
  /** Escape with no tooltip showing, while a bucket is picked. */
  onClearPick?: () => void
  ariaLabel: string
  /** The keyboard hint the plot is described by (see `columnsHint`). */
  hint: string
  /** Bars grow from the baseline (arrival, or the person's own filter change). */
  draw: boolean
  /** A new value replays the grow. */
  drawKey: number
  /** Slots rendered when the data has fewer (default 31: enough for 31 days or 24 hours). */
  poolSize?: number
  /** The counted thing on the 'runs' metric ("commit" / "commits"); default run / runs. */
  unit?: CountUnit
  testId?: string
  plotTestId?: string
  tooltipTestId?: string
}

/**
 * Stacked glass columns over time (Charts.md section 6). Layout: a five-label y axis on a four-band hairline grid, a glass
 * well, a fixed pool of slots (the ones past the data collapse and fade, so a changing bucket count never removes and
 * redraws a bar), five x labels.
 *
 * Keyboard and screen reader: the plot is one Tab stop (`role="group"`, named, described by the hint) with a roving slot;
 * Left, Right, Home, End move it, Enter or Space picks, Escape hides the tooltip and then clears a pick. The focused
 * slot's sentence is spoken through a polite live region that is filled only while the plot has keyboard focus, so a
 * pointer passing over the chart never speaks. A role that supports `aria-activedescendant` (listbox, grid) was not used:
 * the plot is a chart, not a widget with items. UNVERIFIED with a screen reader: NVDA and JAWS may stay in browse mode on
 * a focusable group, so the arrow keys could move the virtual cursor instead of the slot (review M4, impl/F3.md "Open");
 * the hint names the Table view, which is the exact alternative. The tooltip stays `aria-hidden` because its text is
 * that same sentence.
 */
export function Columns(props: ColumnsProps): ReactElement {
  const { slots, metric, series, xLabels, ariaLabel, hint, draw, drawKey, onPick, onClearPick, height = 180 } = props
  const uid = useId()
  const hintId = `${uid}hint`
  const tipId = `${uid}tip`
  const plotRef = useRef<HTMLDivElement>(null)
  const slotRefs = useRef<(HTMLDivElement | null)[]>([])
  const [rove, setRove] = useState(0)
  const [ptr, setPtr] = useState<number | null>(null)
  const [focused, setFocused] = useState(false)
  const [keyFocus, setKeyFocus] = useState(false)
  const [dismissed, setDismissed] = useState<number | null>(null)
  const [anchor, setAnchor] = useState<TooltipAnchor | null>(null)

  const model: ColumnsModelInput = {
    slots,
    metric,
    series,
    ...(props.hidden ? { hidden: props.hidden } : {}),
    ...(props.highlight !== undefined ? { highlight: props.highlight } : {}),
    ...(props.nowIndex !== undefined ? { nowIndex: props.nowIndex } : {}),
    ...(props.previous ? { previous: props.previous } : {}),
    ...(props.pickedIndex !== undefined ? { pickedIndex: props.pickedIndex } : {}),
    ...(props.poolSize !== undefined ? { poolSize: props.poolSize } : {}),
    ...(props.unit ? { unit: props.unit } : {})
  }
  const view = columnsView(model)
  const n = view.count
  const roving = n > 0 ? Math.max(0, Math.min(n - 1, rove)) : 0
  const tipIdx = ptr !== null && ptr < n ? ptr : keyFocus && focused && n > 0 ? roving : null
  const tipOn = tipIdx !== null && dismissed !== tipIdx
  const tip = tipOn && tipIdx !== null ? slotTooltip(model, tipIdx) : null

  // Escape hides the tooltip of one slot; moving to another slot shows it again.
  useEffect(() => {
    if (dismissed !== null && dismissed !== tipIdx) setDismissed(null)
  }, [dismissed, tipIdx])

  // The slot's centre and the top of its bar, in the plot's coordinates, for the tooltip.
  const tipHeight = tipIdx !== null ? (view.slots[tipIdx]?.heightPct ?? 0) : 0
  useLayoutEffect(() => {
    const el = tipOn && tipIdx !== null ? slotRefs.current[tipIdx] : null
    const plot = plotRef.current
    if (!el || !plot) {
      setAnchor(null)
      return
    }
    const barW = Math.min(24, el.offsetWidth * 0.72)
    const next: TooltipAnchor = {
      x: el.offsetLeft + el.offsetWidth / 2,
      y: tipHeight > 0 ? Math.round(plot.clientHeight * (1 - tipHeight / 100)) : Math.round(plot.clientHeight / 2),
      half: barW / 2 + 2
    }
    setAnchor((a) => (a && a.x === next.x && a.y === next.y && a.half === next.half ? a : next))
  }, [tipOn, tipIdx, tipHeight, n, drawKey])

  const slotFromPointer = (clientX: number): number | null => {
    const plot = plotRef.current
    if (!plot || n === 0) return null
    const box = plot.getBoundingClientRect()
    const x = clientX - box.left - plot.clientLeft
    const rects = Array.from({ length: n }, (_, i) => ({ left: slotRefs.current[i]?.offsetLeft ?? 0, width: slotRefs.current[i]?.offsetWidth ?? 0 }))
    return slotAtX(x, rects)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const r = columnsKeyStep({ index: roving, tipVisible: tipOn, hasPick: props.pickedIndex !== null && props.pickedIndex !== undefined }, e.key, n, e.altKey || e.ctrlKey || e.metaKey)
    if (!r.handled) return
    if (r.effect === 'pick' && !onPick) return
    if (r.effect === 'clearPick' && !onClearPick) return
    // The keyboard takes over from a pointer resting on another slot.
    setPtr(null)
    setRove(r.index)
    setKeyFocus(true)
    setDismissed(r.tipVisible ? null : (tipIdx ?? r.index))
    if (r.effect === 'pick') onPick?.(r.index)
    else if (r.effect === 'clearPick') onClearPick?.()
    e.preventDefault()
    e.stopPropagation()
  }

  const onClick = (e: MouseEvent<HTMLDivElement>): void => {
    if (!onPick) return
    const i = slotFromPointer(e.clientX)
    if (i === null) return
    setRove(i)
    const seg = (e.target as Element).closest?.('[data-series-key]')
    onPick(i, seg?.getAttribute('data-series-key') ?? undefined)
  }

  const last = xLabels.length - 1
  const live = focused && keyFocus && n > 0 ? slotSentence(model, roving) : ''
  return (
    <div className="chart-cols" style={{ '--h': `${height}px` } as CSSProperties} data-testid={props.testId}>
      <div className="chart-yaxis" aria-hidden="true">
        {view.yLabels.map((l, i) => (
          <span key={i}>{l}</span>
        ))}
      </div>
      <div className="chart-plotwrap">
        <div
          ref={plotRef}
          className={`chart-plot${draw ? ' is-draw' : ''}${props.highlight ? ' has-highlight' : ''}`}
          role="group"
          tabIndex={0}
          aria-label={ariaLabel}
          aria-describedby={hintId}
          data-testid={props.plotTestId}
          data-count={n}
          onKeyDown={onKeyDown}
          onClick={onClick}
          onPointerMove={(e) => {
            const i = slotFromPointer(e.clientX)
            setPtr((cur) => (cur === i ? cur : i))
          }}
          onPointerLeave={() => setPtr(null)}
          onFocus={(e) => {
            setFocused(true)
            // A click that focuses the plot does not show the keyboard's tooltip; a Tab does.
            setKeyFocus(e.currentTarget.matches(':focus-visible'))
          }}
          onBlur={() => {
            setFocused(false)
            setKeyFocus(false)
            setDismissed(null)
          }}
        >
          <Fragment key={drawKey}>
            {view.slots.map((v) => (
              <div
                key={v.index}
                ref={(el) => {
                  slotRefs.current[v.index] = el
                }}
                className={`chart-slot${v.on ? '' : ' is-off'}${v.dimmed ? ' is-dimmed' : ''}${v.picked ? ' is-picked' : ''}${keyFocus && focused && v.on && v.index === roving ? ' is-rove' : ''}`}
                data-slot={v.on ? v.index : undefined}
                data-state={v.on ? v.state : undefined}
                aria-hidden={v.on ? undefined : true}
                style={{ '--i': v.index } as CSSProperties}
              >
                {v.state === 'unknown' ? <div className="chart-bar is-unknown chart-hatch" style={{ '--v': '100%' } as CSSProperties} /> : null}
                {(v.state === 'known' || v.state === 'partial') && v.single ? (
                  <div className={`chart-bar ${v.state === 'partial' ? 'is-part chart-stripe' : 'chart-glass'}${v.now ? ' is-now' : ''}`} style={{ '--v': `${v.heightPct}%` } as CSSProperties} />
                ) : null}
                {(v.state === 'known' || v.state === 'partial') && !v.single ? (
                  <div className={`chart-bar is-stack${v.now ? ' is-now' : ''}`} style={{ '--v': `${v.heightPct}%` } as CSSProperties}>
                    {v.segments.map((s) => (
                      <i
                        key={s.key}
                        className={`chart-seg ${s.striped ? 'chart-stripe' : 'chart-glass'}${s.dim ? ' is-dim' : ''}`}
                        data-series-key={s.key}
                        style={{ '--m': s.color, flexGrow: s.flex } as CSSProperties}
                      />
                    ))}
                  </div>
                ) : null}
                {v.previous ? <i className={`chart-prev${v.previous.kind === 'hollow' ? ' is-hollow' : ''}`} style={{ '--p': `${v.previous.heightPct}%` } as CSSProperties} /> : null}
              </div>
            ))}
          </Fragment>
        </div>
        {tip && anchor ? <ChartTooltip id={tipId} title={tip.title} lines={tip.lines} total={tip.total} anchor={anchor} fitHeight testId={props.tooltipTestId} /> : null}
      </div>
      {xLabels.length > 0 ? (
        <div className="chart-xaxis" aria-hidden="true">
          {xLabels.map((l, i) => (i === last ? <b key={i}>{l}</b> : <span key={i}>{l}</span>))}
        </div>
      ) : null}
      <p id={hintId} className="chart-sr">
        {hint}
      </p>
      <div className="chart-sr" aria-live="polite" aria-atomic="true">
        {live}
      </div>
    </div>
  )
}
