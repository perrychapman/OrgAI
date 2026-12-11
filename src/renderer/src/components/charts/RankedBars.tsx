import { useState } from 'react'
import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { NOT_PRICED } from '@shared/view/costFormat'
import { seriesVar } from '../../lib/usageCharts'
import { rankShareText, rankWidth, windowRows } from './figuresModel'
import './charts.css'

export { rankedTable } from './figuresModel'

export interface RankedRow {
  key: string
  name: string
  /** Final text of the value; for an unknown row an empty value reads "Not priced". */
  value: ReactNode
  /** 0..1 of the largest. */
  share: number
  /** Swatch and colour (0..4; -1 or more is Other); absent = accent. */
  series?: number
  state?: 'known' | 'partial' | 'unknown'
  /** Meter colour (plan limits). */
  level?: '' | 'warn' | 'over'
  /** Narrows the page: the row becomes one native button. */
  onPress?: () => void
  /** Sub line, e.g. "Project removed". */
  note?: string
}

export interface RankedBarsProps {
  rows: readonly RankedRow[]
  highlight?: string | null
  onHighlight?: (key: string | null) => void
  draw: boolean
  /** One muted line when there are no rows. */
  empty?: string
  /** Rows shown before "Show N more" (default 8). */
  limit?: number
  /** Names the list for assistive tech ("Spend by project"). */
  ariaLabel?: string
  testId?: string
}

/** Every "by project, model, role, tier, agent" breakdown and plan limits (Charts.md section 7). */
export default function RankedBars({ rows, highlight = null, onHighlight, draw, empty, limit = 8, ariaLabel, testId }: RankedBarsProps): ReactElement | null {
  const [expanded, setExpanded] = useState(false)
  if (rows.length === 0) return empty ? <p className="chart-muted chart-rank-empty" data-testid={testId}>{empty}</p> : null
  const { shown, hidden } = windowRows(rows, limit, expanded)
  return (
    <div className="chart-rank-wrap" data-testid={testId}>
      <ul className={`chart-rank${draw ? ' is-draw' : ''}`} aria-label={ariaLabel}>
        {shown.map((r) => (
          <Row key={r.key} row={r} highlight={highlight} onHighlight={onHighlight} />
        ))}
      </ul>
      {(hidden > 0 || (expanded && rows.length > limit)) && (
        <button type="button" className="chart-rank-more" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Show fewer' : `Show ${hidden} more`}
        </button>
      )}
    </div>
  )
}

function Row({ row, highlight, onHighlight }: { row: RankedRow; highlight: string | null; onHighlight?: (key: string | null) => void }): ReactElement {
  const state = row.state ?? 'known'
  const width = rankWidth(row.share, state)
  const level = row.level ?? ''
  const valueEmpty = row.value === null || row.value === undefined || row.value === ''
  const value: ReactNode = state === 'unknown' && valueEmpty ? NOT_PRICED : row.value
  const words = [
    state === 'partial' ? 'lower bound' : '',
    rankShareText(row.share, state),
    level === 'over' ? 'over its limit' : level === 'warn' ? 'near its limit' : '',
    row.note ?? ''
  ].filter(Boolean)
  const cls = [
    'chart-rank-row',
    row.onPress ? 'is-press' : '',
    highlight !== null && highlight === row.key ? 'is-hl' : '',
    highlight !== null && highlight !== row.key ? 'is-dim' : '',
    state === 'unknown' ? 'is-unknown' : '',
    state === 'partial' ? 'is-partial' : '',
    level ? `is-${level}` : ''
  ]
    .filter(Boolean)
    .join(' ')
  const hl = onHighlight
    ? {
        onPointerEnter: () => onHighlight(row.key),
        onPointerLeave: () => onHighlight(null),
        onFocus: () => onHighlight(row.key),
        onBlur: () => onHighlight(null)
      }
    : {}
  const swatch = row.series !== undefined ? <i className="chart-sw" style={{ '--c': seriesVar(row.series) } as CSSProperties} /> : null
  const inner = (
    <>
      <b className="chart-rank-name">
        {swatch}
        <span className="chart-rank-text" title={row.name}>
          {row.name}
        </span>
      </b>
      <span className="chart-mono chart-rank-value">{value}</span>
      <span className="sr-only">
        {words.length ? `, ${words.join(', ')}` : ''}
      </span>
      <span className="chart-rank-track" aria-hidden="true" style={row.series !== undefined && !level ? ({ '--m': seriesVar(row.series) } as CSSProperties) : undefined}>
        {width > 0 && <span className={`chart-rank-fill ${state === 'partial' ? 'chart-stripe' : 'chart-glass'}`} style={{ width: `${width}%` }} />}
      </span>
      {row.note && (
        <span className="chart-rank-note chart-muted" aria-hidden="true">
          {row.note}
        </span>
      )}
    </>
  )
  return (
    <li className={cls} data-key={row.key} data-state={state} {...(row.onPress ? {} : hl)}>
      {row.onPress ? (
        <button type="button" className="chart-rank-body" onClick={row.onPress} {...hl}>
          {inner}
        </button>
      ) : (
        <div className="chart-rank-body">{inner}</div>
      )}
    </li>
  )
}
