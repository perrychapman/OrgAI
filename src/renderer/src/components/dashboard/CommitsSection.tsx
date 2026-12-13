import type { ReactElement } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { projectKindOf } from '@shared/defaults'
import { isRunLive, useAppStore, type RunState } from '../../store/useAppStore'
import { commitChart, commitsWord, weekDays, type CommitActivityInput, type CommitChart } from '../../lib/commitChart'
import { Columns, type ColumnSlot } from '../charts'
import type { CountUnit } from '../charts/Columns'
import { DashSection, useDashboard } from './DashboardContext'
import { useNow } from './useDashboardData'

/**
 * Commits this week (section id `commits`, app redesign pages/Main.md "Charts"): one bar per local day of the last 7
 * (oldest left, today right) in the kit's Columns, one series in the accent colour with today in the accent text colour,
 * the shared tooltip on hover and keyboard focus (one Tab stop; Left, Right, Home and End move, Escape closes). Project
 * hues are for the project mark only (SPEC section 5), so the per-project split lives in the text alternative and the
 * tooltip of the day, not in the bars. The model is `lib/commitChart.ts`.
 *
 * Data: `window.orgai.projects.commitActivity()` (read-only, desktop; main caches 60 s), read through a feature-detecting
 * accessor so the card stays undrawn wherever the call is missing. It is asked once after first paint and again when a
 * work run leaves the live set, never more than once per COMMIT_REFRESH_MIN_MS. A failure is silent: the earlier answer
 * stays, or the card is not drawn. The card is also not drawn while the first answer is on its way, without code
 * projects, or without a commit this week. Commit counts and project names are plain text.
 */

/** The least time between two reads of the commit activity from this card. */
export const COMMIT_REFRESH_MIN_MS = 10 * 60_000

/** The keyboard hint (no Table view on Home: the day sentence and the text alternative carry every figure). */
export const COMMITS_HINT = 'Left and Right move between days, Home and End jump to the first and last, Escape hides the details.'

/** The noun of the chart's counts (kit Columns `unit`). */
export const COMMIT_UNIT: CountUnit = { one: 'commit', many: 'commits' }

type CommitActivityReader = () => Promise<CommitActivityInput[]>

/** The IPC call when this build has it, else null. */
function commitActivityReader(): CommitActivityReader | null {
  const projects = (window as unknown as { orgai?: { projects?: { commitActivity?: CommitActivityReader } } }).orgai?.projects
  const fn = projects?.commitActivity
  return typeof fn === 'function' ? () => fn.call(projects) : null
}

function liveWorkIds(runs: Record<string, RunState>): Set<string> {
  const ids = new Set<string>()
  for (const r of Object.values(runs)) if (isRunLive(r) && (r.summary.kind ?? 'work') === 'work') ids.add(r.summary.id)
  return ids
}

interface Loaded {
  status: 'loading' | 'ready'
  data: CommitActivityInput[]
}

function useCommitActivity(enabled: boolean): Loaded {
  const [state, setState] = useState<Loaded>(() => ({ status: commitActivityReader() ? 'loading' : 'ready', data: [] }))
  useEffect(() => {
    if (!enabled) return
    let alive = true
    let last = 0
    let wait: number | undefined
    let first: number | undefined
    const load = (): void => {
      last = Date.now()
      const read = commitActivityReader()
      if (!read) {
        setState((s) => ({ status: 'ready', data: s.data }))
        return
      }
      read().then(
        (data) => {
          if (alive) setState({ status: 'ready', data: Array.isArray(data) ? data : [] })
        },
        () => {
          if (alive) setState((s) => ({ status: 'ready', data: s.data }))
        }
      )
    }
    const request = (): void => {
      if (wait !== undefined) return
      const left = last + COMMIT_REFRESH_MIN_MS - Date.now()
      if (left <= 0) load()
      else
        wait = window.setTimeout(() => {
          wait = undefined
          load()
        }, left)
    }
    // After first paint: the frame, then a task, so Home is drawn before the read starts.
    const raf = window.requestAnimationFrame(() => {
      first = window.setTimeout(load, 0)
    })
    let seenRuns = useAppStore.getState().runs
    let live = liveWorkIds(seenRuns)
    const unsub = useAppStore.subscribe((s) => {
      if (s.runs === seenRuns) return
      seenRuns = s.runs
      const now = liveWorkIds(s.runs)
      const ended = [...live].some((id) => !now.has(id))
      live = now
      if (ended) request()
    })
    return () => {
      alive = false
      unsub()
      window.cancelAnimationFrame(raf)
      if (first !== undefined) window.clearTimeout(first)
      if (wait !== undefined) window.clearTimeout(wait)
    }
  }, [enabled])
  return state
}

/** The kit's slots for the seven days: one series, a day with no commits is an empty slot (drawn as nothing, never a bar). */
export function commitSlots(chart: Pick<CommitChart, 'columns'>, now: number): ColumnSlot[] {
  const days = weekDays(now)
  return chart.columns.map((c, i) => ({
    start: days[i]?.start ?? 0,
    // The tooltip's date line: "Today, Tue 9 Dec" (the column's name up to its colon).
    label: c.name.split(':')[0] ?? c.date,
    state: c.total > 0 ? 'known' : 'empty',
    segments: c.total > 0 ? [{ key: 'commits', value: c.total, state: 'known' }] : [],
    runs: 0,
    unpricedRuns: 0
  }))
}

/** The x axis: short weekday names, the last "Today". */
export function commitXLabels(now: number): string[] {
  const days = weekDays(now)
  return days.map((d, i) => (i === days.length - 1 ? 'Today' : new Date(d.start).toLocaleDateString('en-GB', { weekday: 'short' })))
}

/** The title row's mono figure: "17 across 3 projects" (more than five named projects fold into "and others"). */
export function commitsSummary(chart: Pick<CommitChart, 'total' | 'legend'>): string {
  const named = chart.legend.filter((l) => l.kind === 'project').length
  const other = chart.legend.some((l) => l.kind === 'other')
  if (named === 0) return commitsWord(chart.total)
  return `${chart.total} across ${named} ${named === 1 ? 'project' : 'projects'}${other ? ' and others' : ''}`
}

export function CommitsSection(): ReactElement | null {
  const { arriving, still } = useDashboard()
  const projects = useAppStore((s) => s.projects)
  const code = useMemo(() => projects.filter((p) => projectKindOf(p) === 'code').map((p) => ({ id: p.id, name: p.name })), [projects])
  const loaded = useCommitActivity(code.length > 0)
  // A minute tick, so the seven days roll over at midnight even when no new answer arrives.
  const now = useNow(60_000)
  const chart = useMemo(() => commitChart(loaded.data, code, now), [loaded.data, code, now])
  const slots = useMemo(() => commitSlots(chart, now), [chart, now])
  const xLabels = useMemo(() => commitXLabels(now), [now])

  // Not drawn without code projects, while the first answer is on its way, or without a commit this week.
  const empty = code.length === 0 || loaded.status === 'loading' || chart.empty
  return (
    <DashSection
      id="commits"
      testId="dash-commits"
      empty={empty}
      action={
        <span className="hp-mono" data-testid="dash-commits-total">
          {commitsSummary(chart)}
        </span>
      }
    >
      <div data-testid="dash-commits-chart">
        <Columns
          slots={slots}
          metric="runs"
          unit={COMMIT_UNIT}
          series={[{ key: 'commits', name: 'Commits', index: 0 }]}
          height={108}
          xLabels={xLabels}
          nowIndex={slots.length - 1}
          ariaLabel={`Commits per day, last 7 days. ${commitsWord(chart.total)}.`}
          hint={COMMITS_HINT}
          draw={arriving && !still}
          drawKey={0}
          poolSize={7}
          plotTestId="dash-commits-day"
        />
        <p className="sr-only" data-testid="dash-commits-text">
          {chart.text}
        </p>
      </div>
    </DashSection>
  )
}
