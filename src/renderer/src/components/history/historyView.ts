// Pure view helpers of the History page (components/RunHistory.tsx, history/*): the shared Status state of a run tone,
// the row's meta line, agent marks as outcome marks, which rows may run a live loop, the context row sentence and the
// Export query. No React, no DOM, no store, no clock (callers pass `now`).
import type { RunKind, UsageStatsQuery } from '@shared/types'
import type { RunTone } from '../../lib/runStatus'
import type { StatusState } from '../ui/Status'
import type { OutcomeMark } from '../charts/figuresModel'
import { agentsLabel, runsLabel, type AgentMark, type HistoryPeriod } from '../../lib/runHistory'

/** Live loops (the pulsing Running dot, the breathing Needs you square) at most on screen at once (motion-design). */
export const PULSE_MAX = 12

/** The kit Status state of a shared run tone. The word is always shown beside it. */
export function statusState(tone: RunTone): StatusState {
  switch (tone) {
    case 'is-running':
      return 'working'
    case 'warn':
      return 'needs'
    case 'ok':
      return 'done'
    case 'danger':
      return 'failed'
    case 'paused':
      return 'paused'
    case 'stopped':
      return 'stopped'
    default:
      return 'idle'
  }
}

/**
 * The row's meta line after the kind word: "4 agents · merged 445e280". The status word that starts the result line is
 * dropped (the Status column says it); what follows it stays. An unknown agent count is left out, never 0.
 */
export function rowMetaText(agents: number | null, result: string, word?: string): string {
  const rest = word && result === word ? '' : word && result.startsWith(`${word} · `) ? result.slice(word.length + 3) : result
  return [agents === null ? '' : agentsLabel(agents), rest].filter(Boolean).join(' · ')
}

/**
 * An agent's final state as an outcome mark: done finished, error failed, idle the hollow ring, and working or waiting
 * the working mark (the strip's label says "waiting" in words; the kit has no fifth mark).
 */
export function outcomeMarkOf(m: AgentMark): OutcomeMark {
  return m === 'done' ? 'done' : m === 'error' ? 'failed' : m === 'idle' ? 'stopped' : 'running'
}

/** The keys of the first `max` rows whose status loops (Running or Needs you), in list order. */
export function loopKeys(rows: readonly { key: string; word: string }[], max = PULSE_MAX): Set<string> {
  const out = new Set<string>()
  for (const r of rows) {
    if (out.size >= max) break
    if (r.word === 'Running' || r.word === 'Needs you') out.add(r.key)
  }
  return out
}

/** The context row sentence: the conversations listed and how many are running or waiting now. */
export function historySummary(shown: number, runningNow: number, noRuns: boolean): { lead: string; rest: string } {
  if (noRuns) return { lead: 'No runs yet', rest: '' }
  return { lead: runsLabel(shown), rest: `${runningNow} running now` }
}

const ALL_KINDS: RunKind[] = ['work', 'setup', 'mcp-assist', 'skill-assist']

/** Local midnight `days - 1` days before `now`: the same window as `inPeriod`. */
export function periodSince(now: number, days: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - Math.max(0, days - 1))
  return d.getTime()
}

/** The runs:usageCsv query behind Export: the project's runs of every kind in the chosen period (OPEN-QUESTIONS 32). */
export function historyCsvQuery(projectId: string, period: HistoryPeriod, now: number): UsageStatsQuery {
  const base = { projectId, kinds: ALL_KINDS }
  return period === 'all' ? base : { ...base, since: periodSince(now, Number(period)) }
}

/** "Harbor Notes API usage last 7 days.csv"; the project name loses characters a file name cannot hold. */
export function historyCsvFileName(projectName: string, period: HistoryPeriod): string {
  const what = period === 'all' ? 'all time' : `last ${period} days`
  const name = projectName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Project'
  return `${name} usage ${what}.csv`
}
