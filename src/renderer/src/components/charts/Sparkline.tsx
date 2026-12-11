import { useRef } from 'react'
import type { CSSProperties, PointerEvent, ReactElement } from 'react'
import type { SparkPoint } from '../../lib/usageDashboard'
import { dotBottomPercent, dotLeftPercent, scrubChange, scrubDot, sparkPlot } from './figuresModel'
import './charts.css'

export interface SparklineProps {
  /** One point per bucket (lib/usageDashboard.ts SparkPoint). */
  points: readonly SparkPoint[]
  /** One per point, for the scrub readout the owner draws. */
  labels?: readonly string[]
  /** Slot shown by the pointer or by a linked chart. */
  active?: number | null
  onScrub?: (i: number | null) => void
  /** Wipe left to right once. */
  draw: boolean
  /** A new value replays the wipe (two identical keyframes alternated). */
  drawKey?: number
  testId?: string
}

/**
 * The trend of one figure, 32 px high, decorative (`aria-hidden`): the chart and its table are the keyboard path. The svg
 * stretches (preserveAspectRatio none, non-scaling stroke); dots are positioned elements so they stay round. Fewer than
 * two drawable points draws nothing. An unknown bucket is a gap in the line and a hollow dot on the baseline, never zero.
 */
export default function Sparkline({ points, active = null, onScrub, draw, drawKey = 0, testId }: SparklineProps): ReactElement | null {
  const last = useRef<number | null>(null)
  const plot = sparkPlot(points)
  if (!plot) return null
  const wipe = draw ? (drawKey % 2 === 0 ? 'w0' : 'w1') : ''
  const move = (e: PointerEvent<HTMLElement>): void => {
    if (!onScrub) return
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width <= 0) return
    const c = scrubChange((e.clientX - r.left) / r.width, points.length, last.current)
    if (!c) return
    last.current = c.next
    onScrub(c.next)
  }
  const leave = (): void => {
    if (!onScrub || last.current === null) return
    last.current = null
    onScrub(null)
  }
  const pos = (p: { x: number; y: number }): CSSProperties => ({ left: `${dotLeftPercent(p.x)}%`, bottom: `${dotBottomPercent(p.y)}%` })
  const scrub = active === null || active === undefined ? null : scrubDot(points, active)
  return (
    <div
      className={`chart-spark${wipe ? ` ${wipe}` : ''}`}
      aria-hidden="true"
      data-testid={testId}
      onPointerMove={onScrub ? move : undefined}
      onPointerDown={onScrub ? move : undefined}
      onPointerLeave={onScrub ? leave : undefined}
      onPointerCancel={onScrub ? leave : undefined}
    >
      <svg viewBox="0 0 100 28" preserveAspectRatio="none" focusable="false">
        {plot.areas.map((d, i) => (
          <path key={`a${i}`} className="a" d={d} />
        ))}
        {plot.lines.map((l, i) => (
          <polyline key={`l${i}`} className="l" points={l} />
        ))}
        {plot.partial.map((p, i) => (
          <line key={`t${i}`} className="t" x1={p.x} x2={p.x} y1={p.y - 5} y2={p.y - 2} />
        ))}
      </svg>
      {plot.hollow.map((p, i) => (
        <i key={`h${i}`} className="is-hollow" data-cost-kind="unknown" style={pos(p)} />
      ))}
      {plot.last && <i className="is-end" style={pos(plot.last)} />}
      {scrub && <i className="is-scrub" data-testid={testId ? `${testId}-scrub` : undefined} style={pos(scrub)} />}
    </div>
  )
}
