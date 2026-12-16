import type { Schedule, ScheduleHistoryEntry } from '@shared/types'
import type { OutcomeMark } from '../charts/figuresModel'
import type { ScheduleLine } from '../../lib/projectHome'
import { dayTimeWords } from '../../lib/schedulesBoard'

/**
 * How one handled schedule slot ended, as the kit's outcome mark: a run that finished, failed (or was refused at start)
 * or stopped; a skipped slot reads stopped; a run still going or waiting on the person reads running.
 */
export function runOutcomeOfEntry(e: Pick<ScheduleHistoryEntry, 'result' | 'outcome'>): OutcomeMark {
  if (e.result === 'failed') return 'failed'
  if (e.result === 'skipped') return 'stopped'
  if (e.outcome === 'finished') return 'done'
  if (e.outcome === 'error') return 'failed'
  if (e.outcome === 'stopped') return 'stopped'
  return 'running'
}

/** A schedule row's meta: when it runs next, and "paused" for a paused one, then what happened last. */
export function scheduleMeta(line: Pick<ScheduleLine, 'id' | 'enabled' | 'last'>, list: readonly Pick<Schedule, 'id' | 'nextRunAt'>[] | null | undefined, now = Date.now()): string {
  const s = list?.find((x) => x.id === line.id)
  const next = line.enabled && typeof s?.nextRunAt === 'number' ? `next ${dayTimeWords(s.nextRunAt, now)}` : ''
  return [line.enabled ? next : 'paused', line.last].filter(Boolean).join(' · ')
}
