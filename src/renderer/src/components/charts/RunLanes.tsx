import { Fragment } from 'react'
import type { CSSProperties, ReactElement } from 'react'
import { ChartLegend } from './ChartLegend'
import { barGeometry, laneLegendItems, pinLeft, tickAt, type Lane, type LaneAxisTick, type LaneBar, type LaneKind } from './lanesModel'
import './charts.css'

export type { Lane, LaneAxisTick, LaneBar, LaneKind } from './lanesModel'

export interface RunLanesProps {
  /** One lane per agent. */
  lanes: readonly Lane[]
  /** Mono ticks under the lanes: `at` 0..1 of the axis. */
  axis: readonly LaneAxisTick[]
  /** The kinds the legend row explains. */
  legend: readonly LaneKind[]
  /** A sentence that says what the picture says. */
  ariaLabel: string
  /** Bars grow from the left. */
  draw: boolean
  testId?: string
}

/**
 * The typical run drawn as lanes on a shared time axis (Charts.md section 14): lead working (accent text), report working
 * (accent), lead waiting (a 2 px line), returned nothing (a hatch with a tertiary rim), numbered pins on the lane edge.
 * One `role="img"` with the sentence; the table view is the exact alternative (`lanesTable`). Agent names are hidden below
 * 560 px of container width and the marks stay. The legend sits under the picture, outside the image role.
 */
export function RunLanes({ lanes, axis, legend, ariaLabel, draw, testId }: RunLanesProps): ReactElement {
  return (
    <div className="chart-lanes-wrap" data-testid={testId}>
      <div className={`chart-lanes${draw ? ' is-draw' : ''}`} role="img" aria-label={ariaLabel}>
        {lanes.map((lane) => (
          <Fragment key={lane.key}>
            <span className="chart-lane-name">
              <span className="chart-mark" style={{ '--hue': `var(--project-${lane.mark.hue})` } as CSSProperties}>
                {lane.mark.initials}
              </span>
              <span className="chart-lane-label">{lane.name}</span>
            </span>
            <div className="chart-lane">
              {lane.bars.map((b, i) => {
                const g = barGeometry(b)
                return g ? <i key={i} className={`chart-lane-bar is-${g.kind}${g.kind === 'none' ? ' chart-hatch' : g.kind === 'wait' ? '' : ' chart-glass'}`} style={{ '--l': `${g.left}%`, '--w': `${g.width}%` } as CSSProperties} /> : null
              })}
              {lane.pins?.map((p) => (
                <span key={p.n} className="chart-num" style={{ '--l': `${pinLeft(p.at)}%` } as CSSProperties}>
                  {p.n}
                </span>
              ))}
            </div>
          </Fragment>
        ))}
        {axis.length > 0 ? (
          <div className="chart-lane-axis">
            {axis.map((t, i) => (
              <span key={i} style={{ '--at': tickAt(t) } as CSSProperties}>
                {t.label}
              </span>
            ))}
          </div>
        ) : null}
      </div>
      <ChartLegend items={laneLegendItems(legend)} label="Lane legend" />
    </div>
  )
}
