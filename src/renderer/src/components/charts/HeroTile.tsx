import { useId } from 'react'
import type { ReactElement } from 'react'
import { costFigure, costFrameText, type CostInput } from '@shared/view/costFormat'
import { useCountUp } from '../../lib/useCountUp'
import { Meter } from './Meter'
import './charts.css'

export interface HeroTileProps {
  /** "Estimated cost" */
  label: string
  /** "this month", "so far" */
  periodWord: string
  /** costFigure decides: known, partial (+), unknown ("Not priced"), none ("Nothing spent"). */
  cost: CostInput
  delta?: { dir: 'up' | 'down' | 'same'; text: string } | null
  /**
   * Added by P2: words shown in place of the change line when none is drawn (a lower bound or an unpriced figure is
   * never compared): "Not compared with the same days last month: some usage is not priced."
   */
  deltaNote?: string | null
  /** `level: ''` (added by P2) keeps the meter neutral, for a share that is not a limit (spend against a projection). */
  meter?: { value: number | null; level?: 'auto' | '' | 'warn' | 'over'; text: string } | null
  /** "On pace for $222", "Month closed", or the reason a projection is missing. */
  pace?: string | null
  variant: 'card' | 'tile'
  arriving: boolean
  still: boolean
  drawSeq: number
  testId?: string
}

/**
 * The one big figure on a page (Charts.md section 13): the cost with a limit meter and a pace line over a violet and
 * blue aura. The figure is not a button. Frames are aria-hidden; the final value is read once from an sr-only copy.
 */
export function HeroTile({ label, periodWord, cost, delta = null, deltaNote = null, meter = null, pace = null, variant, arriving, still, testId }: HeroTileProps): ReactElement {
  const hid = useId()
  const fig = costFigure(cost)
  const counts = fig.kind === 'known' || fig.kind === 'partial'
  const shown = useCountUp(counts ? fig.value : null, { arriving, still })
  const frame = counts && shown !== null ? costFrameText(shown, { lowerBound: fig.lowerBound, legacy: cost.legacy }) : fig.text
  // A lower bound is not compared; an unpriced figure keeps only the caller's own words in place of the change line.
  const change =
    fig.kind === 'partial' ? null : fig.kind === 'unknown' ? (delta ? { dir: 'same' as const, text: delta.text } : null) : delta
  const showMeter = meter && fig.kind !== 'unknown'
  const figure = (
    <span className="chart-figure" title={fig.kind === 'known' ? undefined : fig.title}>
      <span aria-hidden="true">{frame}</span>
      <span className="sr-only">{fig.srText}</span>
    </span>
  )
  const changeLine = change ? (
    <span className={`chart-delta${change.dir === 'up' ? ' is-up' : change.dir === 'down' ? ' is-down' : ''}`}>{change.text}</span>
  ) : deltaNote ? (
    <span className="chart-delta">{deltaNote}</span>
  ) : null
  const lower = (
    <>
      {showMeter && (
        <div className="chart-hero-meter">
          <Meter value={meter.value} level={meter.level ?? 'auto'} label={meter.text} draw={arriving} />
          <div className="chart-hero-line">
            <span>{meter.text}</span>
            {pace && <span className="chart-muted chart-hero-pace">{pace}</span>}
          </div>
        </div>
      )}
      {!showMeter && pace && <span className="chart-muted chart-hero-pace">{pace}</span>}
    </>
  )
  if (variant === 'card') {
    return (
      <section className="chart-hero is-card" aria-labelledby={hid} data-testid={testId} data-kind={fig.kind}>
        <div className="chart-hero-h">
          <h2 id={hid}>{label}</h2>
          <span className="chart-mono chart-muted">{periodWord}</span>
        </div>
        <div className="chart-hero-b">
          <div className="chart-hero-line is-bottom">
            <div className="chart-hero-stat">
              {figure}
              {changeLine}
            </div>
            <div className="chart-hero-side">{lower}</div>
          </div>
        </div>
      </section>
    )
  }
  return (
    <div className="chart-hero is-tile" data-testid={testId} data-kind={fig.kind}>
      <div className="chart-hero-line is-bottom">
        <div className="chart-hero-stat">
          <span className="chart-stat-label">{label}</span>
          {figure}
        </div>
        <span className="chart-mono chart-muted">{periodWord}</span>
      </div>
      {changeLine}
      {lower}
    </div>
  )
}
