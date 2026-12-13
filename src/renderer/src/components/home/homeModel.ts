import type { ProjectSpend, ProjectSpendPeriod, RunSummary, TodoItem } from '@shared/types'
import type { CostInput } from '@shared/view/cost'
import type { OutcomeMark } from '../charts/figuresModel'
import type { SparkPoint } from '../../lib/usageDashboard'

/**
 * Pure models of the project homes (app redesign pages/Project.md and Engagement.md): the gate in front of Start run,
 * the cap advisory, the figures of the four stat tiles, the context-row sentences. No store, no IPC: the components
 * read the data and pass it in, so every rule here has a unit test (homeModel.test.ts).
 */

// ---------- Start run: the gate ----------

/** Why Start run opens New run instead of starting (each with the sentence shown beside the box). */
export type StartFallback = 'virtual' | 'setup' | 'not-selected' | 'refusal' | 'cap' | 'decision' | 'folder-trust' | 'unknown-spend'

export type StartGate = { kind: 'start' } | { kind: 'wait'; text: string } | { kind: 'configure'; reason: StartFallback; text: string }

/** While the project's spend is still being read under a cap: Start run waits (it never starts unchecked). */
export const CHECKING_SPEND = "Checking this project's spending limits. Try again in a moment."

export interface StartGateInput {
  /** An assistant (virtual) project: never starts here. */
  virtual: boolean
  /** `setupPending(project)`: New run holds "Start without setup". */
  setupPending: boolean
  /** The project is the selected one (`startRun` starts for the selected project only). */
  selected: boolean
  /** `projectStartRefusal(project, connections, catalog)`: no usable default (a role with no usable connection or model). */
  startRefusal: string | null
  /** `capReachedText(spend)`: today's or this month's spend is at or over its cap. */
  capText: string | null
  /** The project's spend could not be read while it has a daily or monthly cap. */
  spendUnknownWithCap: boolean
  /** The project's spend is still being read while it has a daily or monthly cap. */
  spendLoadingWithCap?: boolean
  /** Open decisions of this project (its runs' cards and its team-files approvals). */
  openDecisions: number
  /** The folder's own agent settings are waiting for review (`folderConfigTrust.state === 'untrusted'`). */
  folderUntrusted: boolean
}

export const FALLBACK_TEXT: Record<Exclude<StartFallback, 'refusal' | 'cap'>, string> = {
  virtual: 'Runs for this assistant start from its own page.',
  setup: 'Setup is not finished. Start run opens New run, where you can set the project up or start without setup.',
  'not-selected': 'Start run opens New run for this project.',
  decision: 'A decision is waiting in this project. Start run opens New run so you can answer it first or start anyway there.',
  'folder-trust': "This folder's own agent settings are waiting for your review. Start run opens New run, where the notice says what they change.",
  'unknown-spend': "This project's spending could not be read against its limits. Start run opens New run, where the limits are checked again."
}

/**
 * Whether Start run on a project home may start at once (app redesign Project.md section 5.1, the owner's decision in
 * SPEC.md section 9), or must open New run instead. Every case that cannot be met with the existing guards falls back:
 * an assistant, setup pending, a project that is not the selected one, a start main would refuse for the project's
 * roles or connection (no usable default), a daily or monthly cap already reached (main refuses too; the sentence is
 * main's), spend not readable while a cap is set, an open decision in the project, or folder settings awaiting review.
 * Empty text never reaches here (the button is off). Main stays the authority for every check either way.
 */
export function startGate(i: StartGateInput): StartGate {
  if (i.virtual) return { kind: 'configure', reason: 'virtual', text: FALLBACK_TEXT.virtual }
  if (i.setupPending) return { kind: 'configure', reason: 'setup', text: FALLBACK_TEXT.setup }
  if (!i.selected) return { kind: 'configure', reason: 'not-selected', text: FALLBACK_TEXT['not-selected'] }
  if (i.startRefusal) return { kind: 'configure', reason: 'refusal', text: `${i.startRefusal} Start run opens New run.` }
  if (i.capText) return { kind: 'configure', reason: 'cap', text: i.capText }
  if (i.spendUnknownWithCap) return { kind: 'configure', reason: 'unknown-spend', text: FALLBACK_TEXT['unknown-spend'] }
  if (i.openDecisions > 0) return { kind: 'configure', reason: 'decision', text: FALLBACK_TEXT.decision }
  if (i.folderUntrusted) return { kind: 'configure', reason: 'folder-trust', text: FALLBACK_TEXT['folder-trust'] }
  // Still reading the spend under a cap: no banner (it would flash on every visit); a press in that moment is refused.
  if (i.spendLoadingWithCap) return { kind: 'wait', text: CHECKING_SPEND }
  return { kind: 'start' }
}

// ---------- Spending caps (advisory; main's spendGuard is the authority) ----------

/** "$5.00": the money text of main's refusal sentences (src/main/runtime/spendGuard.ts `money`). */
export function capMoney(usd: number): string {
  return `$${(Math.round(usd * 100) / 100).toFixed(2)}`
}

/** A cap value that counts: finite and above 0 (the contract's "finite > 0"). */
function capValue(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined
}

/** True when the project has a daily or monthly cap (then an unreadable spend cannot be called safe). */
export function hasSpendCap(caps: Pick<ProjectSpend, 'maxDailyUsd' | 'maxMonthlyUsd'> | { maxDailyUsd?: number; maxMonthlyUsd?: number }): boolean {
  return capValue(caps.maxDailyUsd) !== undefined || capValue(caps.maxMonthlyUsd) !== undefined
}

/**
 * The refusal sentence when today's or this month's recorded spend is at or over its cap (day before month), the same
 * words main throws (`capRefusal` in spendGuard.ts), so the user reads one sentence whether the renderer or main says it.
 * null when no cap is reached. Mirrors `capsReached`; main checks again at start and refuses with its own text.
 */
export function capReachedText(spend: Pick<ProjectSpend, 'day' | 'month' | 'maxDailyUsd' | 'maxMonthlyUsd'> | null | undefined): string | null {
  if (!spend) return null
  const day = capValue(spend.maxDailyUsd)
  if (day !== undefined && spend.day.spentUsd >= day) return `This project reached its daily spending limit of ${capMoney(day)}. It counts from zero again when the day ends, or you can raise the limit in Settings.`
  const month = capValue(spend.maxMonthlyUsd)
  if (month !== undefined && spend.month.spentUsd >= month) return `This project reached its monthly spending limit of ${capMoney(month)}. It counts from zero again when the month ends, or you can raise the limit in Settings.`
  return null
}

// ---------- Default chips ----------

/** The per-run limit chip: "$5.00 a run", or "No run limit" (Project.maxBudgetUsd, which main applies to a run with no override). */
export function runLimitChip(maxBudgetUsd: number | undefined): string {
  const v = capValue(maxBudgetUsd)
  return v === undefined ? 'No run limit' : `${capMoney(v)} a run`
}

/** The lead model chip: "Opus 5.5 lead"; with no explicit root model, the connection's default. */
export function leadModelChip(label: string | null | undefined): string {
  return label ? `${label} lead` : 'Default model lead'
}

// ---------- Spend this month ----------

/** The month's recorded spend as the kit's cost input: all runs unpriced is unknown (never $0), some is a lower bound. */
export function monthCostInput(m: Pick<ProjectSpendPeriod, 'spentUsd' | 'runs' | 'unknownRuns'>): CostInput {
  const allUnknown = m.runs > 0 && m.unknownRuns >= m.runs && m.spentUsd === 0
  if (allUnknown) return { costUsd: null, costSource: 'unknown' }
  return { costUsd: m.spentUsd, costSource: 'computed', sourceMixed: true, ...(m.unknownRuns > 0 ? { costPartial: true } : {}) }
}

/** The tile's second line and meter: "41% of the $150 limit" (meter 0.41), "No limit set", "N runs have no known price". */
export function monthSpendLine(spend: Pick<ProjectSpend, 'month' | 'maxMonthlyUsd'>): { line: string; meter: number | null; hasLimit: boolean } {
  const limit = capValue(spend.maxMonthlyUsd)
  const m = spend.month
  const unknown = m.unknownRuns > 0 ? `${m.unknownRuns === 1 ? '1 run has' : `${m.unknownRuns} runs have`} no known price` : ''
  if (limit === undefined) return { line: unknown || (m.runs > 0 ? 'No limit set' : 'No spend yet · no limit set'), meter: null, hasLimit: false }
  const allUnknown = m.runs > 0 && m.unknownRuns >= m.runs && m.spentUsd === 0
  if (allUnknown) return { line: unknown, meter: null, hasLimit: true }
  const share = m.spentUsd / limit
  const pct = Math.round(share * 100)
  const lead = `${pct}%${m.unknownRuns > 0 ? ' or more' : ''} of the ${Number.isInteger(limit) ? `$${limit}` : capMoney(limit)} limit`
  return { line: unknown ? `${lead} · ${unknown}` : lead, meter: Math.max(0, share), hasLimit: true }
}

// ---------- Runs this month ----------

const startOfMonth = (now: number): number => {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime()
}

/** Work runs of this calendar month, the count of the month before, and one sparkline point per day so far. */
export function runsThisMonth(runs: readonly Pick<RunSummary, 'startedAt' | 'kind'>[], now: number): { count: number; previous: number; points: SparkPoint[] } {
  const from = startOfMonth(now)
  const d = new Date(now)
  const prevFrom = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime()
  const work = runs.filter((r) => (r.kind ?? 'work') === 'work')
  const mine = work.filter((r) => r.startedAt >= from && r.startedAt <= now)
  const previous = work.filter((r) => r.startedAt >= prevFrom && r.startedAt < from).length
  const days = d.getDate()
  const perDay = new Array<number>(days).fill(0)
  for (const r of mine) perDay[new Date(r.startedAt).getDate() - 1] += 1
  return { count: mine.length, previous, points: perDay.map((n) => ({ value: n, kind: 'known' as const })) }
}

/** "4 vs last month" with its direction, or null when the month before had no run either. */
export function countDelta(now: number, before: number, unit: string): { dir: 'up' | 'down' | 'same'; text: string } | null {
  if (now === 0 && before === 0) return null
  const diff = now - before
  if (diff === 0) return { dir: 'same', text: `Same as ${unit}` }
  return { dir: diff > 0 ? 'up' : 'down', text: `${Math.abs(diff)} vs ${unit}` }
}

// ---------- Open to-dos ----------

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/** Open and done-this-week counts of a project's to-do list, and the done share for the meter. */
export function todoFigures(items: readonly Pick<TodoItem, 'status' | 'updatedAt'>[], now: number): { open: number; doneThisWeek: number; share: number | null } {
  const open = items.filter((t) => t.status === 'open').length
  const doneThisWeek = items.filter((t) => t.status === 'done' && t.updatedAt >= now - WEEK_MS).length
  const total = open + doneThisWeek
  return { open, doneThisWeek, share: total > 0 ? doneThisWeek / total : null }
}

// ---------- Run outcomes (Health, Runs on an engagement) ----------

/** How a run ended, as the kit's outcome mark: finished, failed, stopped (by the user, the app closing, a pause) or still running. */
export function runOutcome(s: Pick<RunSummary, 'status' | 'endedBy' | 'endedWithApp'>): OutcomeMark {
  if (s.status === 'starting' || s.status === 'running' || s.status === 'stopping' || s.status === 'idle') return 'running'
  if (s.status === 'error') return 'failed'
  if (s.status === 'paused' || s.endedBy === 'user' || s.endedWithApp) return 'stopped'
  return 'done'
}

export const HEALTH_RUNS = 10

/**
 * The Health tile (Project.md section 5.2, step 1, renderer only): the outcomes of the last 10 work runs, oldest left.
 * "Passing" while the newest run that ended did not fail, "Needs a look" when it did (copy to confirm). The second line
 * says what it is read from; "Tests ran N ago" needs a stored test result and is not shown. null with no work run.
 */
export function healthFigure(runs: readonly Pick<RunSummary, 'startedAt' | 'kind' | 'status' | 'endedBy' | 'endedWithApp'>[]): { value: string; line: string; marks: OutcomeMark[]; failed: number } | null {
  const last = runs
    .filter((r) => (r.kind ?? 'work') === 'work')
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, HEALTH_RUNS)
  if (last.length === 0) return null
  const marks = last.map(runOutcome).reverse()
  const failed = marks.filter((m) => m === 'failed').length
  const newestEnded = last.map(runOutcome).find((m) => m !== 'running')
  const value = newestEnded === 'failed' ? 'Needs a look' : 'Passing'
  const n = last.length
  const lead = n === HEALTH_RUNS ? 'Last 10 runs' : `Last ${n} ${n === 1 ? 'run' : 'runs'}`
  return { value, line: failed > 0 ? `${lead} · ${failed} failed` : lead, marks, failed }
}

/** "2 finished, 2 stopped" (the engagement's Runs tile); running and failed runs are named too. */
export function outcomeCounts(marks: readonly OutcomeMark[]): string {
  const n = (m: OutcomeMark): number => marks.filter((x) => x === m).length
  const parts: string[] = []
  if (n('running') > 0) parts.push(`${n('running')} running`)
  if (n('done') > 0) parts.push(`${n('done')} finished`)
  if (n('failed') > 0) parts.push(`${n('failed')} failed`)
  if (n('stopped') > 0) parts.push(`${n('stopped')} stopped`)
  return parts.join(', ')
}

/** A cumulative count per day over the last `days` days (oldest first), for the knowledge sparkline: items created up to each day's end. */
export function cumulativePoints(createdAt: readonly number[], now: number, days = 14): SparkPoint[] {
  const end = new Date(now)
  end.setHours(23, 59, 59, 999)
  const out: SparkPoint[] = []
  for (let i = days - 1; i >= 0; i--) {
    const dayEnd = end.getTime() - i * 24 * 60 * 60 * 1000
    out.push({ value: createdAt.filter((t) => Number.isFinite(t) && t <= dayEnd).length, kind: 'known' })
  }
  return out
}

// ---------- Context-row sentences ----------

export interface SentencePart {
  text: string
  /** Bold (the branch, the client). */
  strong?: boolean
  /** Needs attention: warning-coloured words, never colour alone (the words say it). */
  warn?: boolean
}

/** The code home's sentence: "main · last commit 3 min ago · nothing unmerged · 2 files not committed" (only what git answered). */
export function repoSentence(
  git: { branch?: string; lastMergeAt?: number; dirtyFiles?: number; unmerged?: { count: number; oldestAt?: number }; ahead?: number; behind?: number } | null,
  now: number,
  rel: (at: number, now: number) => string,
  staleBranches: boolean
): SentencePart[] {
  if (!git) return []
  const parts: SentencePart[] = [{ text: git.branch || 'detached', strong: true }]
  if (git.lastMergeAt !== undefined) parts.push({ text: `last commit ${rel(git.lastMergeAt, now)}` })
  if (git.unmerged) {
    const c = git.unmerged.count
    parts.push(c === 0 ? { text: 'nothing unmerged' } : { text: `${c} ${c === 1 ? 'branch' : 'branches'} unmerged${staleBranches ? ', the oldest over a week' : ''}`, warn: staleBranches })
  }
  if (git.dirtyFiles !== undefined) parts.push(git.dirtyFiles === 0 ? { text: 'nothing uncommitted' } : { text: `${git.dirtyFiles} ${git.dirtyFiles === 1 ? 'file' : 'files'} not committed`, warn: true })
  if (git.behind !== undefined && git.behind > 0) parts.push({ text: `${git.behind} behind the remote`, warn: true })
  else if (git.ahead !== undefined && git.ahead > 0) parts.push({ text: `${git.ahead} ahead of the remote` })
  return parts
}

/** The engagement's sentence: "For **Birch Street Clinic** · started 10 Dec · last activity 1 min ago" (each part only with data). */
export function engagementSentence(input: { client?: string; startedText?: string; lastActivityText?: string }): SentencePart[] {
  const parts: SentencePart[] = []
  const client = input.client?.trim()
  if (client) parts.push({ text: 'For ' }, { text: client, strong: true })
  const rest = [input.startedText ? `started ${input.startedText}` : '', input.lastActivityText ? `last activity ${input.lastActivityText}` : ''].filter(Boolean)
  if (rest.length > 0) parts.push({ text: `${client ? ' · ' : ''}${rest.join(' · ')}` })
  return parts
}
