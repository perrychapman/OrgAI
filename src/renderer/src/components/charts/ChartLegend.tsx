import type { CSSProperties, ReactElement } from 'react'
import { seriesVar } from '../../lib/usageCharts'
import { isExplanation, legendLabel, legendPress, legendVisible, type LegendItem } from './legendModel'
import './charts.css'

export type { LegendItem } from './legendModel'

export interface ChartLegendProps {
  items: readonly LegendItem[]
  /** Makes the series items toggle buttons (`aria-pressed`); without it the legend is plain text. */
  onToggle?: (key: string) => void
  /** Pressing the last visible series: the caller says why in its live region ("Billing stays: at least one series stays"). */
  onRefuse?: (key: string) => void
  /** Pointer enter/leave and focus/blur of a series item; null when it leaves. */
  onHighlight?: (key: string | null) => void
  /** Overrides the group name. */
  label?: string
  testId?: string
}

function swatchStyle(i: LegendItem): CSSProperties | undefined {
  const c = i.color ?? (i.series !== undefined ? seriesVar(i.series) : undefined)
  return c ? ({ '--c': c } as CSSProperties) : undefined
}

function Swatch({ item }: { item: LegendItem }): ReactElement {
  const v = item.variant === 'line' ? ' is-line' : item.variant === 'hatch' ? ' is-hatch' : item.variant === 'stripe' ? ' is-stripe' : ''
  return <i className={`chart-sw${v}${item.hidden ? ' is-hollow' : ''}`} style={swatchStyle(item)} aria-hidden="true" />
}

/**
 * One wrapping row under the card title: swatch, name, optional mono value. Drawn for two or more series, and whenever an
 * explanation item (hatch, stripe, line) exists. Text never takes a series colour; only the swatch does. A hidden series is
 * struck and dimmed and its swatch hollow, so the state is carried by shape and the strike, not by colour.
 */
export function ChartLegend({ items, onToggle, onRefuse, onHighlight, label, testId }: ChartLegendProps): ReactElement | null {
  if (!legendVisible(items)) return null
  const canToggle = onToggle !== undefined
  return (
    <ul className="chart-legend" role="list" aria-label={label ?? legendLabel(canToggle)} data-testid={testId}>
      {items.map((item) => {
        const body = (
          <>
            <Swatch item={item} />
            <span className="chart-legend-name">{item.name}</span>
            {item.value ? <span className="chart-mono chart-legend-value">{item.value}</span> : null}
          </>
        )
        const cls = `chart-legend-item${item.hidden ? ' is-hidden' : ''}`
        if (!canToggle || isExplanation(item)) {
          return (
            <li key={item.key} className={cls} data-key={item.key} data-hidden={item.hidden ? 'true' : undefined}>
              {isExplanation(item) || !onHighlight ? (
                body
              ) : (
                <span className="chart-legend-hit" onPointerEnter={() => onHighlight(item.key)} onPointerLeave={() => onHighlight(null)}>
                  {body}
                </span>
              )}
            </li>
          )
        }
        return (
          <li key={item.key} className={cls} data-key={item.key} data-hidden={item.hidden ? 'true' : 'false'}>
            <button
              type="button"
              className="chart-legend-hit"
              aria-pressed={!item.hidden}
              onClick={() => {
                if (legendPress(items, item.key) === 'refuse') onRefuse?.(item.key)
                else onToggle(item.key)
              }}
              onPointerEnter={() => onHighlight?.(item.key)}
              onPointerLeave={() => onHighlight?.(null)}
              onFocus={() => onHighlight?.(item.key)}
              onBlur={() => onHighlight?.(null)}
            >
              {body}
            </button>
          </li>
        )
      })}
    </ul>
  )
}
