import type { ReactElement } from 'react'
import type { OutcomeMark } from './figuresModel'
import './charts.css'

export { outcomeLabel } from './figuresModel'

export interface OutcomeStripProps {
  /** Oldest left. */
  marks: readonly OutcomeMark[]
  /** Runs beyond the marks, shown as "+N". */
  more?: number
  /** The sentence, not just counts (`outcomeLabel` builds one when the caller has none). */
  label: string
  testId?: string
}

const CLASS: Record<OutcomeMark, string> = {
  done: '',
  failed: 'is-failed',
  stopped: 'is-stopped',
  running: 'is-working motion-pulse'
}

/**
 * How the last runs ended: circle finished, diamond failed, hollow ring stopped, pulsing circle running. Shape plus
 * colour, so it works without colour. Decorative with a label; empty draws nothing (the owner says "No runs yet").
 */
export default function OutcomeStrip({ marks, more, label, testId }: OutcomeStripProps): ReactElement | null {
  if (marks.length === 0) return null
  return (
    <span className="chart-marks" role="img" aria-label={label} data-testid={testId}>
      {marks.map((m, i) => (
        <i key={i} className={CLASS[m]} data-outcome={m} />
      ))}
      {more !== undefined && more > 0 && <span className="chart-marks-more">+{more}</span>}
    </span>
  )
}
