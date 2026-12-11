import { useId } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { NOT_PRICED } from '@shared/view/costFormat'
import { useCountUp } from '../../lib/useCountUp'
import { frameText } from './figuresModel'
import { Sparkline, type SparklineProps } from './Sparkline'
import './charts.css'

export interface StatTileProps {
  label: string
  /** Already formatted, final text (the sr-only copy); the tile counts it when `valueNumber` is a number. */
  value: ReactNode
  /** The number behind `value`; null or absent = never counts (unknown, text). */
  valueNumber?: number | null
  /** The same formatter as the final text, applied to counted frames. */
  format?: (n: number) => string
  /** Text without the arrow; the words ("more than", "less than") belong in the text. */
  delta?: { dir: 'up' | 'down' | 'same'; text: string } | null
  sparkline?: SparklineProps | null
  size?: 'card' | 'tile'
  /** A tile that opens something is one native button. */
  onPress?: () => void
  arriving: boolean
  still: boolean
  drawSeq: number
  testId?: string
  /**
   * Which state the tile is in (default 'known'). 'lower-bound' and 'unknown' draw no change line; 'unknown' never
   * counts; 'empty' reads "—" with no sparkline; 'loading' reads "—" with aria-busy and no sparkline.
   */
  state?: 'known' | 'lower-bound' | 'unknown' | 'empty' | 'loading'
  /** Longer explanation for a lower bound or an unpriced figure (a `title`). */
  title?: string
  /** Button only: its static accessible name (default: the label). */
  name?: string
  /** Button only: the description sentence (default: the final value and the change line). */
  description?: string
}

/** A figure with a label, an optional change line and an optional sparkline (Charts.md section 4). */
export function StatTile(props: StatTileProps): ReactElement {
  const { label, value, valueNumber = null, format, delta = null, sparkline = null, size = 'card', onPress, arriving, still, drawSeq, testId } = props
  const state = props.state ?? 'known'
  const descId = useId()
  // Only a known number counts; every other state shows its text at once.
  const counts = (state === 'known' || state === 'lower-bound') && valueNumber !== null && Number.isFinite(valueNumber) && !!format
  const shown = useCountUp(counts ? valueNumber : null, { arriving, still })
  const bare = state === 'empty' || state === 'loading'
  // An unknown figure with no text of its own still reads "Not priced", never blank.
  const shownValue: ReactNode = state === 'unknown' && (value === '' || value === null || value === undefined) ? NOT_PRICED : value
  const finalNode: ReactNode = bare ? '—' : shownValue
  const srValue: ReactNode = state === 'loading' ? 'Loading' : state === 'empty' ? 'No runs' : shownValue
  const frame = counts && !bare ? frameText(shown, format, '') : ''
  const showDelta = delta && state === 'known'
  const showSpark = sparkline && !bare
  const cls = ['chart-stat', size === 'tile' ? 'is-tile' : 'is-card', onPress ? 'is-press' : ''].filter(Boolean).join(' ')

  const body = (
    <>
      <span className="chart-stat-label">{label}</span>
      <span className="chart-stat-value" title={props.title}>
        {frame ? (
          <>
            <span aria-hidden="true">{shown === null ? finalNode : frame}</span>
            <span className="sr-only">{srValue}</span>
          </>
        ) : bare ? (
          <>
            <span aria-hidden="true">{finalNode}</span>
            <span className="sr-only">{srValue}</span>
          </>
        ) : (
          finalNode
        )}
      </span>
      {showDelta && (
        <span className={`chart-delta${delta.dir === 'up' ? ' is-up' : delta.dir === 'down' ? ' is-down' : ''}`}>{delta.text}</span>
      )}
      {showSpark && <Sparkline {...sparkline} draw={sparkline.draw} drawKey={sparkline.drawKey ?? drawSeq} />}
    </>
  )

  if (onPress) {
    const described = props.description
    return (
      <button
        type="button"
        className={cls}
        onClick={onPress}
        aria-label={props.name ?? label}
        aria-describedby={descId}
        aria-busy={state === 'loading' || undefined}
        data-testid={testId}
        data-state={state}
      >
        {body}
        <span id={descId} className="sr-only">
          {described ?? (
            <>
              {srValue}
              {showDelta ? `, ${delta.text}` : ''}
            </>
          )}
        </span>
      </button>
    )
  }
  return (
    <div className={cls} aria-busy={state === 'loading' || undefined} data-testid={testId} data-state={state}>
      {body}
    </div>
  )
}
