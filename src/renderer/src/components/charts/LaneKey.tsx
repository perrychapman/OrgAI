import type { ReactElement, ReactNode } from 'react'
import './charts.css'

export interface LaneKeyLine {
  key: string
  /** The pin number that matches the pin on the lanes or the strip. */
  pin?: number
  /** The figure: Inter 600 at 20/26 ("2s", "1.0x", "$0.63"). Final text, or a control that shows it (P2: a sort button). */
  value: ReactNode
  /** The measure's name in bold ("Time to first report."); may carry a definition tip (P2). */
  name: ReactNode
  /** One sentence. */
  text: string
  /** Optional picture under the line (the cost strip). */
  children?: ReactNode
}

export interface LaneKeyProps {
  lines: readonly LaneKeyLine[]
  testId?: string
}

/**
 * The numbered key beside the lanes (Charts.md section 14): `pin | value | name and one sentence`, a hairline between
 * lines. Below 560 px of its own width the value and the sentence stack. A line may carry a child (the cost strip).
 */
export function LaneKey({ lines, testId }: LaneKeyProps): ReactElement {
  return (
    <ul className="chart-key" role="list" data-testid={testId}>
      {lines.map((l) => (
        <li key={l.key} className="chart-key-line" data-key={l.key}>
          {l.pin !== undefined ? <span className="chart-num">{l.pin}</span> : <span aria-hidden="true" />}
          <span className="chart-key-value">{l.value}</span>
          <span className="chart-key-text">
            <strong>{l.name}</strong> {l.text}
          </span>
          {l.children ? <div className="chart-key-extra">{l.children}</div> : null}
        </li>
      ))}
    </ul>
  )
}
