import type { CSSProperties, ReactElement } from 'react'
import { stripModel, type StripInput, type StripModel } from './costStripModel'
import './charts.css'

export type { StripRun } from './costStripModel'

export interface CostStripProps extends StripInput {
  /** "Cost of each of 96 runs on a log scale. Median 63 cents; two runs above 6 dollars." (`stripSentence` makes a default.) */
  ariaLabel: string
  /** A model the caller already built (to read `drawable` and `unpricedCount` for the key); built here when absent. */
  model?: StripModel
  testId?: string
}

/**
 * One dot per priced run on a log cost axis (Charts.md section 14): stacked up to four high where they collide, a 1 px
 * median line, outliers in the warning colour, mono axis labels. Draws nothing with fewer than three priced runs (the key
 * line says "Too few runs"; build the model with `stripModel` to read `drawable` and `unpricedCount`). A run without a
 * price is never a dot at zero. `role="img"` with the sentence; `stripTable` is the exact alternative.
 */
export function CostStrip({ ariaLabel, model, testId, ...input }: CostStripProps): ReactElement | null {
  const m = model ?? stripModel(input)
  if (!m.drawable) return null
  return (
    <div className="chart-strip-wrap" data-testid={testId}>
      <div className="chart-strip" role="img" aria-label={ariaLabel}>
        {m.dots.map((d, i) => (
          <i key={i} className={d.out ? 'is-out' : undefined} style={{ '--l': `${d.l}%`, '--b': `${d.b}px` } as CSSProperties} />
        ))}
        {m.medianL !== null ? <u style={{ '--l': `${m.medianL}%` } as CSSProperties} /> : null}
      </div>
      <div className="chart-strip-axis" aria-hidden="true">
        {m.axis.map((t, i) => (
          <span key={i} style={{ '--l': `${t.at}%` } as CSSProperties}>
            {t.label}
          </span>
        ))}
      </div>
    </div>
  )
}
