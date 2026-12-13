import type { ReactElement } from 'react'
import { OutcomeStrip } from '../charts'
import { outcomeMarks, outcomeSentence, runBars } from '../../lib/schedulesBoard'
import type { HistoryState } from './useScheduleInsights'

/**
 * A schedule's last runs as the chart kit's outcome strip (pages/Schedules.md, Charts.md): up to seven marks, shape and
 * colour, oldest left; the image label names every run's outcome and cost in words. Loading, failed and no-run states are
 * words, never an empty strip. `data-status` keeps the e2e hooks of the bars it replaces.
 */
export function LastRuns({ state, testId }: { state: HistoryState | undefined; testId: string }): ReactElement {
  if (!state || state.status === 'loading')
    return (
      <span className="sched-runs-note" data-testid={testId} data-status="loading">
        Loading…
      </span>
    )
  if (state.status === 'failed')
    return (
      <span className="sched-runs-note" data-testid={testId} data-status="failed">
        Could not be read
      </span>
    )
  if (!state.entries)
    return (
      <span className="sched-runs-note" data-testid={testId} data-status="unknown">
        Unknown
      </span>
    )
  const bars = runBars(state.entries)
  if (bars.length === 0)
    return (
      <span className="sched-runs-note" data-testid={testId} data-status="empty">
        None yet
      </span>
    )
  return (
    <span className="sched-runs" data-testid={testId} data-status="ok" data-count={bars.length}>
      <OutcomeStrip marks={outcomeMarks(bars)} label={outcomeSentence(bars)} />
    </span>
  )
}
