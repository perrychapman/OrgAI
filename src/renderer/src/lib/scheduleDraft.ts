/**
 * Pure helpers of the Schedules page's ask box and draft card (app redesign P5, docs/design/app-design-system/pages/Schedules.md
 * sections 3 to 5): the four progress steps, the inline day / time / runs-as / limit choices on a drafted
 * `ScheduleSaveInput`, the cost line, the key-repeat guard of the buttons that spend, and the Undo window. Nothing here
 * calls IPC or reads the DOM. A draft is model output checked by main: every value shown here is the value that is saved.
 */
import type { PermissionMode, RunEstimate, ScheduleSaveInput, ScheduleTarget, ScheduleTiming } from '@shared/types'
import { describeScheduleTiming, nextScheduleRun, scheduleTimingProblem, upcomingScheduleRuns } from '@shared/schedule'
import { costFrameText, NOT_PRICED } from '@shared/view/costFormat'
import { schedulePermissionChoices } from '@shared/view/schedules'
import type { ProgressStep } from '../components/ui/ProgressSteps'

/** How long "Scheduled" with its Undo stays (OPEN-QUESTIONS 27: Undo without asking for 10 seconds, then a normal delete). */
export const UNDO_MS = 10_000

// ---------- progress ----------

/** 'call' = the model call is out; 'estimate' = the answer is in and the run cost estimate is being read. */
export type DraftPhase = 'call' | 'estimate'

export const DRAFT_STEP_LABELS = ['Reading what you asked for', 'Working out when it runs', 'Choosing what it needs from your library', 'Estimating what it costs'] as const

/**
 * The four steps from the real phases: the first three are one model call (its answer brings the name, the timing and
 * the uses together), so they tick together when it answers; the fourth is the estimate read. Never a timer.
 */
export function draftSteps(phase: DraftPhase): ProgressStep[] {
  return DRAFT_STEP_LABELS.map((label, i) => ({ label, state: phase === 'call' ? (i === 0 ? 'now' : 'todo') : i < 3 ? 'done' : 'now' }))
}

/** A caller id for drafts.cancel: 1..64 of [A-Za-z0-9_-]. */
export function newDraftRequestId(rand: () => number = Math.random): string {
  let s = 'sd_'
  for (let i = 0; i < 20; i++) s += Math.floor(rand() * 36).toString(36)
  return s
}

// ---------- key-repeat guard ----------

/**
 * A held key must not press a spending button twice (CLAUDE.md "UI overhaul renderer"): a repeated Enter or Space on a
 * button marked `.sched-spends` is swallowed. Used as a capture-phase keydown handler on the page.
 */
export function isRepeatOnSpending(e: { repeat: boolean; key: string; target: unknown }): boolean {
  if (!e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return false
  const el = e.target as { closest?: (selector: string) => unknown } | null
  return typeof el?.closest === 'function' && !!el.closest('.sched-spends')
}

/** Ctrl+Enter (Cmd+Enter on a Mac) in the ask box drafts: only the first keydown of a press, never while composing. */
export function draftKeyAction(e: { key: string; ctrlKey: boolean; metaKey: boolean; repeat: boolean; isComposing?: boolean }): 'draft' | 'swallow' | null {
  if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return null
  if (e.repeat || e.isComposing) return 'swallow'
  return 'draft'
}

// ---------- runs as ----------

export interface TargetProject {
  id: string
  name: string
  permissionMode?: PermissionMode
}

/** 'ask', 'team:<id>' or 'single:<id>'. */
export function targetValue(t: ScheduleTarget): string {
  if (t.kind === 'ask') return 'ask'
  return `${t.team === 'single' ? 'single' : 'team'}:${t.projectId}`
}

export function targetFromValue(v: string, current?: ScheduleTarget): ScheduleTarget | null {
  if (v === 'ask') return current?.kind === 'ask' ? current : { kind: 'ask' }
  const m = /^(team|single):(.+)$/.exec(v)
  if (!m) return null
  return m[1] === 'single' ? { kind: 'team', projectId: m[2], team: 'single' } : { kind: 'team', projectId: m[2] }
}

/** The words in the sentence: "the Notes API team", "one assistant in Notes API", "one assistant in Chat". */
export function targetWords(t: ScheduleTarget, projects: readonly TargetProject[]): string {
  if (t.kind === 'ask') return 'one assistant in Chat'
  const name = projects.find((p) => p.id === t.projectId)?.name ?? 'a project that no longer exists'
  return t.team === 'single' ? `one assistant in ${name}` : `the ${name} team`
}

/** The ask box's default: the open project when it is a stored one, else the first project, else Chat. */
export function defaultTarget(selectedId: string | null | undefined, projects: readonly TargetProject[]): ScheduleTarget {
  const p = projects.find((x) => x.id === selectedId) ?? projects[0]
  return p ? { kind: 'team', projectId: p.id } : { kind: 'ask' }
}

/**
 * The draft with another target. Uses stay (a Chat target refuses them on save; the menu disables Chat while any are
 * chosen). A pinned permission mode was checked against the drafted target only, so it is dropped: the run takes the new
 * target's own mode, as a hand-made schedule does, except a project that itself bypasses checks gets "default" (a
 * schedule is never Bypass; main's draft does the same). Save checks it all again.
 */
export function withTarget(d: ScheduleSaveInput, target: ScheduleTarget, projects: readonly TargetProject[]): ScheduleSaveInput {
  if (targetValue(target) === targetValue(d.target)) return d
  const { permissionMode: _mode, ...rest } = d
  const project = target.kind === 'team' ? projects.find((p) => p.id === target.projectId) : undefined
  const next: ScheduleSaveInput = { ...rest, target }
  if (project?.permissionMode === 'bypassPermissions') next.permissionMode = 'default'
  return next
}

/** The permission words the draft card shows: the pinned mode, else the target's own. */
export function draftModeKey(d: Pick<ScheduleSaveInput, 'permissionMode' | 'target'>): PermissionMode | null {
  const m = d.permissionMode
  if (m && schedulePermissionChoices(d.target.kind).includes(m)) return m
  return null
}

// ---------- day and time ----------

export type DayChoice = '0' | '1' | '2' | '3' | '4' | '5' | '6' | 'weekdays' | 'daily'
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Monday first, then the two groups. */
export const DAY_OPTIONS: readonly { value: DayChoice; label: string }[] = [
  ...[1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d) as DayChoice, label: DAY_NAMES[d] })),
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'daily', label: 'Every day' }
]

/** The day choice of a daily timing, or null when the sentence cannot show it (interval, cron, once, several days). */
export function dayChoice(t: ScheduleTiming): DayChoice | null {
  if (t.kind !== 'daily') return null
  const days = [...new Set(t.days ?? [])].sort((a, b) => a - b)
  if (days.length === 0 || days.length === 7) return 'daily'
  if (days.length === 5 && days.join() === '1,2,3,4,5') return 'weekdays'
  if (days.length === 1) return String(days[0]) as DayChoice
  return null
}

/** "Monday", "weekday", "day": the word after "Every". */
export function dayWords(c: DayChoice): string {
  if (c === 'daily') return 'day'
  if (c === 'weekdays') return 'weekday'
  return DAY_NAMES[Number(c)]
}

export function withDay(t: ScheduleTiming, c: DayChoice): ScheduleTiming {
  if (t.kind !== 'daily') return t
  if (c === 'daily') return { kind: 'daily', time: t.time }
  if (c === 'weekdays') return { kind: 'daily', time: t.time, days: [1, 2, 3, 4, 5] }
  return { kind: 'daily', time: t.time, days: [Number(c)] }
}

export function withTime(t: ScheduleTiming, time: string): ScheduleTiming {
  if (t.kind !== 'daily' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return t
  return { ...t, time }
}

/** The timing in words for a draft the inline buttons cannot show ("Every 4 hours"), never throws. */
export function timingWords(t: ScheduleTiming): string {
  try {
    return scheduleTimingProblem(t) === null || t.kind === 'once' ? describeScheduleTiming(t) : 'Timing not valid'
  } catch {
    return 'Timing not valid'
  }
}

/** The next three runs; [] when the timing has a problem. */
export function nextRuns(t: ScheduleTiming, now: number): number[] {
  try {
    if (scheduleTimingProblem(t) !== null) return []
    return upcomingScheduleRuns(t, now, 3)
  } catch {
    return []
  }
}

/** "Mon 15 Dec · 09:00". */
export function runChipText(at: number, locale?: string): string {
  const d = new Date(at)
  const day = d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }).replace(/,/g, '')
  return `${day} · ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** Runs in the next 7 days, or null when the timing cannot be counted. At most 7 * 96 (15 minute minimum). */
export function runsPerWeek(t: ScheduleTiming, now: number): number | null {
  try {
    if (scheduleTimingProblem(t) !== null) return null
    const end = now + 7 * 86_400_000
    let n = 0
    let cursor = now
    for (let i = 0; i < 700; i++) {
      const at = nextScheduleRun(t, cursor)
      if (at === null || at >= end || at <= cursor) break
      n++
      cursor = at
    }
    return n
  } catch {
    return null
  }
}

// ---------- cost ----------

/** "$0.010" or "Not priced": what the draft call itself cost (null never reads $0). */
export function draftCallCost(costUsd: number | null | undefined): string {
  return typeof costUsd === 'number' && Number.isFinite(costUsd) && costUsd >= 0 ? costFrameText(costUsd) : NOT_PRICED
}

export type EstimateState = { status: 'loading' } | { status: 'failed' } | { status: 'ok'; estimate: RunEstimate } | { status: 'none'; why: string }

/** The cost fact: "$0.40 a run · about $0.80 a week", or why there is no figure. Unknown is never $0. */
export function estimateLine(e: EstimateState, perWeek: number | null): { text: string; known: boolean; note: string } {
  if (e.status === 'loading') return { text: 'Estimating…', known: false, note: '' }
  if (e.status === 'failed') return { text: 'No estimate yet', known: false, note: 'The estimate could not be read.' }
  if (e.status === 'none') return { text: 'No estimate yet', known: false, note: e.why }
  const est = e.estimate
  const median = est.basis === 'history' && est.costUsd && Number.isFinite(est.costUsd.median) ? est.costUsd.median : null
  if (median === null) return { text: 'No estimate yet', known: false, note: est.note }
  const week = perWeek === null ? '' : ` · about ${costFrameText(median * perWeek)} a week`
  return { text: `${costFrameText(median)} a run${week}`, known: true, note: est.note }
}

/** Per-run caps offered by the limit button (USD). */
export const LIMIT_CHOICES: readonly number[] = [0.5, 1, 2, 5, 10]

export function limitWords(budgetUsd: number | null | undefined, team: boolean): string {
  if (typeof budgetUsd === 'number' && Number.isFinite(budgetUsd) && budgetUsd > 0) return `stops at ${costFrameText(budgetUsd)} a run`
  return team ? "the project's own limit" : 'no limit of its own'
}

export function withLimit(d: ScheduleSaveInput, v: string): ScheduleSaveInput {
  const n = Number(v)
  if (v === '' || !Number.isFinite(n) || n <= 0) {
    const { budgetUsd: _b, ...rest } = d
    return rest
  }
  return { ...d, budgetUsd: n }
}

// ---------- created notice ----------

export interface CreatedNotice {
  id: string
  name: string
  /** First run, epoch ms, when there is one. */
  firstRun: number | null
  /** When the notice and its Undo go (epoch ms). */
  until: number
}

/** Undo removes exactly the schedule just created, only while the notice offers it. */
export function canUndo(n: CreatedNotice | null, id: string, now: number): boolean {
  return !!n && n.id === id && now < n.until
}
