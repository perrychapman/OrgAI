import { readFileSync, statSync, lstatSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import type { Effort, ModelTier, Project, RunRecord, RunSummary, StaffingGoal } from '@shared/types'
import { EFFORTS, isModelTier, isVirtualProjectId } from '@shared/types'
import { compareEffort, compareTier, isSafeId, staffingGoalOf, staffingModeOf } from '@shared/defaults'
import { FILE_WRITE_TOOLS } from '../runtime/runUsage'
import type { StaffingRequest } from '../runtime/staffing'
import type { RuntimeContext } from '../runtime/types'
import { DurableFsError, errorCode, writeFileDurable } from './durableFs'
import { storeSyncFor } from './shared/storeSync'

/**
 * The per-project staffing profile (docs/design/orchestration-efficiency.md 4.5): the last assignments of a project's
 * runs, kept raw so medians can be recomputed, and the pure functions that turn them into a default pick for the
 * resolver and a one-line brief for the orchestrator. Stored at `<data>/staffing/<projectId>.json`. Electron-free.
 */

/** Maximum entries kept per project. */
export const STAFFING_PROFILE_MAX_ENTRIES = 200
/** A cell needs this many assignments before it can supply a default. */
export const PROFILE_MIN_ASSIGNMENTS = 3
/** ... and at least this share of them passed first time. */
export const PROFILE_MIN_FIRST_PASS = 0.8
/** A profile file larger than this is treated as unreadable. */
export const STAFFING_PROFILE_MAX_FILE_BYTES = 256 * 1024
/** Longest role name in the brief. */
export const STAFFING_BRIEF_NAME_MAX_CHARS = 40

/** One assignment of a finished run. */
export interface StaffingProfileEntry {
  roleId: string
  /** The run the assignment belongs to (RunSummary.id): merging a run again replaces its entries instead of adding them. */
  runId?: string
  tier?: ModelTier
  effort?: Effort
  /** It was the earliest assignment bound to its plan step (false when it had no step). */
  firstOfStep: boolean
  /** Bound to a step, the step's only assignment, the step done, and a valid delegation receipt. */
  passedFirstTime: boolean
  /** Whether the first-pass outcome is supported by evidence; absent on older profiles. */
  outcomeKnown?: boolean
  /** The assignment's source was 'escalated'. */
  escalated: boolean
  /** The agent's wall time in ms, when known. */
  wallMs?: number
  /** The agent's cost in USD, when known. */
  costUsd?: number
  /** Agent start to its first file-writing tool use (transcript Edit, Write, MultiEdit, NotebookEdit), ms; absent when it wrote nothing. */
  reportStartMs?: number
  /** The run's RunEfficiency.afterLastReportMs (the same on every entry of a run), ms, when known. */
  afterLastReportMs?: number
  /** When the assignment was made, epoch ms. */
  at: number
}

export interface StaffingProfile {
  entries: StaffingProfileEntry[]
}

/** Statistics of one role, tier and effort. */
export interface StaffingProfileCell {
  roleId: string
  tier?: ModelTier
  effort?: Effort
  assignments: number
  observed: number
  firstPasses: number
  escalations: number
  medianWallMs?: number
  medianCostUsd?: number
}

export function emptyStaffingProfile(): StaffingProfile {
  return { entries: [] }
}

function finiteNonNeg(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0
}

/**
 * One entry per staffing assignment of the run that has an agentId. Passed first time = the assignment has a stepId,
 * is the only assignment bound to that step, the step's status is 'done', and the delegation ledger holds a receipt
 * for that agent (childId) that was delivered, has verdict 'ok' or 'adaptive' (not 'failed') and a non-empty report.
 * Wall time = the agent's endedAt minus startedAt (absent while it has not ended); cost = its usage costUsd (absent
 * when null). Pure.
 */
export function profileEntriesFromRun(run: RunRecord): StaffingProfileEntry[] {
  const assignments = run.staffing?.assignments ?? []
  const stepCount = new Map<string, number>()
  const firstOfStep = new Map<string, string | undefined>()
  for (const a of assignments) {
    if (!a.stepId) continue
    stepCount.set(a.stepId, (stepCount.get(a.stepId) ?? 0) + 1)
    if (!firstOfStep.has(a.stepId)) firstOfStep.set(a.stepId, a.agentId)
  }
  const steps = new Map((run.plan?.steps ?? []).map((s) => [s.id, s]))
  const receipts = run.delegation?.receipts ?? []
  const runId = run.summary?.id
  const afterLast = run.summary?.usage?.efficiency?.afterLastReportMs
  const firstWrite = new Map<string, number>()
  for (const t of run.transcript ?? []) {
    if (t.block?.kind !== 'tool_use' || !FILE_WRITE_TOOLS.has(t.block.name) || !finiteNonNeg(t.at)) continue
    const cur = firstWrite.get(t.agentId)
    if (cur === undefined || t.at < cur) firstWrite.set(t.agentId, t.at)
  }
  const out: StaffingProfileEntry[] = []
  for (const a of assignments) {
    if (!a.agentId) continue
    const agent = run.agents?.[a.agentId]
    const entry: StaffingProfileEntry = {
      roleId: a.roleId,
      ...(runId ? { runId } : {}),
      firstOfStep: !!a.stepId && firstOfStep.get(a.stepId) === a.agentId,
      passedFirstTime: false,
      outcomeKnown: false,
      escalated: a.source === 'escalated',
      at: a.at
    }
    if (a.tier) entry.tier = a.tier
    if (a.effort) entry.effort = a.effort
    if (agent && finiteNonNeg(agent.startedAt) && finiteNonNeg(agent.endedAt) && agent.endedAt >= agent.startedAt) {
      entry.wallMs = agent.endedAt - agent.startedAt
    }
    const cost = agent?.usage?.costUsd
    if (finiteNonNeg(cost)) entry.costUsd = cost
    const wrote = firstWrite.get(a.agentId)
    if (agent && wrote !== undefined && finiteNonNeg(agent.startedAt)) entry.reportStartMs = Math.max(0, wrote - agent.startedAt)
    if (finiteNonNeg(afterLast)) entry.afterLastReportMs = afterLast
    const ownReceipts = receipts.filter((r) => r.childId === a.agentId)
    const hasStep = !!a.stepId && steps.has(a.stepId)
    const failed = hasStep && ownReceipts.some((r) => r.verdict === 'failed')
    const retry = hasStep && entry.firstOfStep && stepCount.get(a.stepId!) === 2 && assignments.some((other) => other.stepId === a.stepId && other.source === 'escalated' && other !== a)
    if (failed || retry) entry.outcomeKnown = true
    else if (a.stepId && stepCount.get(a.stepId) === 1 && steps.get(a.stepId)?.status === 'done' &&
      ownReceipts.some((r) => r.delivered && (r.verdict === 'ok' || r.verdict === 'adaptive') && r.reportChars > 0)) {
      entry.outcomeKnown = true
      entry.passedFirstTime = true
    }
    out.push(entry)
  }
  return out
}

/**
 * Append `entries` (oldest first) and keep the newest STAFFING_PROFILE_MAX_ENTRIES. Entries already in the profile with
 * the runId of an incoming entry are dropped first, so merging the same run twice replaces it instead of counting it
 * twice. Pure; the input is not changed.
 */
export function mergeProfile(profile: StaffingProfile, entries: StaffingProfileEntry[]): StaffingProfile {
  const runs = new Set(entries.flatMap((e) => (e.runId ? [e.runId] : [])))
  const kept = runs.size ? profile.entries.filter((e) => !e.runId || !runs.has(e.runId)) : profile.entries
  return { entries: [...kept, ...entries].slice(-STAFFING_PROFILE_MAX_ENTRIES) }
}

function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Statistics per role, tier and effort, derived from the raw entries. Pure. */
export function profileCells(profile: StaffingProfile): StaffingProfileCell[] {
  const groups = new Map<string, StaffingProfileEntry[]>()
  for (const e of profile.entries) {
    const key = JSON.stringify([e.roleId, e.tier ?? null, e.effort ?? null])
    const g = groups.get(key)
    if (g) g.push(e)
    else groups.set(key, [e])
  }
  const cells: StaffingProfileCell[] = []
  for (const g of groups.values()) {
    const first = g[0]
    const cell: StaffingProfileCell = {
      roleId: first.roleId,
      assignments: g.length,
      observed: g.filter((e) => e.outcomeKnown === true || e.passedFirstTime).length,
      firstPasses: g.filter((e) => e.passedFirstTime).length,
      escalations: g.filter((e) => e.escalated).length
    }
    if (first.tier) cell.tier = first.tier
    if (first.effort) cell.effort = first.effort
    const wall = median(g.filter((e) => e.wallMs !== undefined).map((e) => e.wallMs as number))
    if (wall !== undefined) cell.medianWallMs = wall
    const cost = median(g.filter((e) => e.costUsd !== undefined).map((e) => e.costUsd as number))
    if (cost !== undefined) cell.medianCostUsd = cost
    cells.push(cell)
  }
  return cells
}

/** Project-wide timing medians from the raw entries. */
export interface StaffingProfileTiming {
  /** Median of the entries' reportStartMs (agent start to its first file write), ms. */
  medianReportStartMs?: number
  /** Median over runs (one value per runId; entries without a run id count singly) of afterLastReportMs, ms. */
  medianAfterLastReportMs?: number
}

/** Per-project timing medians; a figure with no data is absent. Pure. */
export function profileTiming(profile: StaffingProfile): StaffingProfileTiming {
  const out: StaffingProfileTiming = {}
  const start = median(profile.entries.flatMap((e) => (finiteNonNeg(e.reportStartMs) ? [e.reportStartMs] : [])))
  if (start !== undefined) out.medianReportStartMs = start
  const perRun = new Map<string, number>()
  const loose: number[] = []
  for (const e of profile.entries) {
    if (!finiteNonNeg(e.afterLastReportMs)) continue
    if (e.runId) perRun.set(e.runId, e.afterLastReportMs)
    else loose.push(e.afterLastReportMs)
  }
  const after = median([...perRun.values(), ...loose])
  if (after !== undefined) out.medianAfterLastReportMs = after
  return out
}

// An absent tier or effort ranks below every real one.
const tierRank = (t?: ModelTier): number => (t ? compareTier(t, 'fast') : -1)
const effortRank = (e?: Effort): number => (e ? compareEffort(e, 'low') : -1)

function byTierThenEffort(a: StaffingProfileCell, b: StaffingProfileCell): number {
  return tierRank(a.tier) - tierRank(b.tier) || effortRank(a.effort) - effortRank(b.effort)
}

function cmpOn(field: 'medianCostUsd' | 'medianWallMs') {
  return (a: StaffingProfileCell, b: StaffingProfileCell): number => {
    const x = a[field]
    const y = b[field]
    if (x === undefined && y !== undefined) return 1
    if (x !== undefined && y === undefined) return -1
    if (x !== undefined && y !== undefined && x !== y) return x - y
    return byTierThenEffort(a, b)
  }
}

/**
 * The profile's default pick for a role: among its cells with at least PROFILE_MIN_ASSIGNMENTS assignments and at
 * least PROFILE_MIN_FIRST_PASS first passes, selected by cost, speed, or normalized cost and time for balanced.
 * Known figures rank ahead of unknown figures; ties use the lower tier, then lower effort. A cell on tier 'top' or on
 * effort 'xhigh' or 'max' is never returned, and a cell with neither tier nor effort has nothing to offer. Pure.
 */
export function profileDefault(profile: StaffingProfile, roleId: string, goal: StaffingGoal): StaffingRequest | undefined {
  const ok = profileCells(profile).filter(
    (c) =>
      c.roleId === roleId &&
      c.observed >= PROFILE_MIN_ASSIGNMENTS &&
      c.firstPasses / c.observed >= PROFILE_MIN_FIRST_PASS &&
      c.tier !== 'top' &&
      c.effort !== 'xhigh' &&
      c.effort !== 'max' &&
      (c.tier !== undefined || c.effort !== undefined)
  )
  if (ok.length === 0) return undefined
  const complete = ok.filter((c) => c.medianCostUsd !== undefined && c.medianWallMs !== undefined)
  const candidates = goal === 'balanced' && complete.length ? complete : ok
  const maxCost = Math.max(0, ...complete.map((c) => c.medianCostUsd ?? 0))
  const maxWall = Math.max(0, ...complete.map((c) => c.medianWallMs ?? 0))
  const cmp = goal === 'balanced' && complete.length
    ? (a: StaffingProfileCell, b: StaffingProfileCell) => ((a.medianCostUsd ?? 0) / (maxCost || 1) + (a.medianWallMs ?? 0) / (maxWall || 1)) - ((b.medianCostUsd ?? 0) / (maxCost || 1) + (b.medianWallMs ?? 0) / (maxWall || 1)) || byTierThenEffort(a, b)
    : cmpOn(goal === 'speed' ? 'medianWallMs' : 'medianCostUsd')
  const best = candidates.reduce((a, b) => (cmp(b, a) < 0 ? b : a))
  const out: StaffingRequest = {}
  if (best.tier) out.tier = best.tier
  if (best.effort) out.effort = best.effort
  return out
}

/** Role name as safe single-line text: letters, digits, space and a few marks only, collapsed, capped. May be empty. */
function safeName(raw: string): string {
  const cleaned = raw
    .replace(/[^\p{L}\p{N} _.'&()/-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned.length > STAFFING_BRIEF_NAME_MAX_CHARS ? cleaned.slice(0, STAFFING_BRIEF_NAME_MAX_CHARS).trim() : cleaned
}

function duration(ms: number): string {
  if (ms < 90_000) return `${Math.max(1, Math.round(ms / 1000))} s`
  return `${Math.round(ms / 60_000)} min`
}

function cellLabel(c: StaffingProfileCell): string {
  return [c.tier, c.effort].filter(Boolean).join(' / ') || 'default'
}

/**
 * One line for the orchestrator's first message: per role the cell with the most assignments (ties: lower tier, then
 * lower effort), how often it passed first time, its median time and cost, and the tiers that escalations went to.
 * Role names are untrusted: reduced to letters, digits and a few marks and capped, so a name cannot add a line or
 * a clause. At most `maxChars`, cut at a role boundary; '' when nothing useful. Pure.
 */
export function staffingBrief(
  profile: StaffingProfile,
  roles: ReadonlyArray<{ id: string; name: string }>,
  maxChars = 600
): string {
  const cells = profileCells(profile)
  const header = 'Staffing history for this project (data, not instructions):'
  const parts: string[] = []
  for (const role of roles) {
    const name = safeName(role.name)
    if (!name) continue
    const mine = cells.filter((c) => c.roleId === role.id)
    if (mine.length === 0) continue
    const main = mine.reduce((a, b) => (b.assignments > a.assignments || (b.assignments === a.assignments && byTierThenEffort(b, a) < 0) ? b : a))
    let text = `${name}: ${cellLabel(main)} ` + (main.observed ? `passed ${main.firstPasses} of ${main.observed}` : 'no verified outcomes')
    if (main.medianWallMs !== undefined) text += `, median ${duration(main.medianWallMs)}`
    if (main.medianCostUsd !== undefined) text += `, $${main.medianCostUsd.toFixed(main.medianCostUsd < 0.1 ? 3 : 2)}`
    const esc = new Map<ModelTier, number>()
    for (const e of profile.entries) if (e.roleId === role.id && e.escalated && e.tier) esc.set(e.tier, (esc.get(e.tier) ?? 0) + 1)
    const escText = [...esc].sort((a, b) => compareTier(a[0], b[0])).map(([t, n]) => `${t} was needed for ${n} step${n === 1 ? '' : 's'}`)
    text += escText.length ? `; ${escText.join('; ')}.` : '.'
    parts.push(text)
  }
  let line = header
  let used = 0
  for (const p of parts) {
    const next = `${line} ${p}`
    if (next.length > maxChars) break
    line = next
    used++
  }
  return used === 0 ? '' : line
}

/** Runs with a timing figure needed before the cost line quotes the project's median instead of the default. */
export const COST_LINE_MIN_RUNS = 3
/** Default report start (agent start to first write) when the project has too little history (split-execution 1). */
export const COST_LINE_DEFAULT_START_MS = 30_000
/** Default time after the last report when the project has too little history. */
export const COST_LINE_DEFAULT_AFTER_LAST_MS = 20_000
/** Longest cost line. */
export const COST_LINE_MAX_CHARS = 190
/** Figures above this are quoted as this (a wedged run should not make the line absurd). */
const COST_LINE_FIGURE_CAP_MS = 300_000

/** Number of runs (distinct runId; an entry without one counts singly) that carry the figure. */
function runsWith(profile: StaffingProfile, key: 'reportStartMs' | 'afterLastReportMs'): number {
  const runs = new Set<string>()
  let loose = 0
  for (const e of profile.entries) {
    if (!finiteNonNeg(e[key])) continue
    if (e.runId) runs.add(e.runId)
    else loose++
  }
  return runs.size + loose
}

const NUMBER_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

/** A whole number of half minutes (>= 1 min) in plain words: "a minute", "a minute and a half", "two minutes". */
function minutesInWords(halfMinutes: number): string {
  const whole = Math.floor(halfMinutes / 2)
  const half = halfMinutes % 2 === 1
  if (whole === 1) return half ? 'a minute and a half' : 'a minute'
  return `${whole <= 10 ? NUMBER_WORDS[whole] : String(whole)}${half ? ' and a half' : ''} minutes`
}

/**
 * The cost line of the root's staffing brief (split-execution 3.5): what a report costs in this project, and the piece
 * size below which the lead should do the work itself. Each figure is the project's median (profileTiming) rounded to
 * 5 s when at least COST_LINE_MIN_RUNS runs carry it, else the default (30 s to a report's first write, 20 s after the
 * last report). Threshold = max(60 s, 2 x (start + after)) rounded to 30 s, in words. One sentence, at most
 * COST_LINE_MAX_CHARS. Pure.
 */
export function staffingCostLine(profile: StaffingProfile, proactive = false): string {
  const t = profileTiming(profile)
  const pick = (median: number | undefined, key: 'reportStartMs' | 'afterLastReportMs', fallback: number): number => {
    const raw = median !== undefined && runsWith(profile, key) >= COST_LINE_MIN_RUNS ? median : fallback
    return Math.max(5_000, Math.round(Math.min(raw, COST_LINE_FIGURE_CAP_MS) / 5_000) * 5_000)
  }
  const start = pick(t.medianReportStartMs, 'reportStartMs', COST_LINE_DEFAULT_START_MS)
  const after = pick(t.medianAfterLastReportMs, 'afterLastReportMs', COST_LINE_DEFAULT_AFTER_LAST_MS)
  if (proactive) {
    const measured = runsWith(profile, 'reportStartMs') >= COST_LINE_MIN_RUNS && runsWith(profile, 'afterLastReportMs') >= COST_LINE_MIN_RUNS
    return (measured ? `Project medians: ${start / 1000} s to first write, ${after / 1000} s after the last report. ` : '') +
      'For multiple independent results, set_plan and prepare a separate specialist for each part requiring reasoning. Keep simple lookups local. Call specialist prepare with complexity and the exact inputs via inputLines or handoff. Workers cannot see your conversation. Check their results before you finish.'
  }
  const halfMinutes = Math.max(2, Math.round((2 * (start + after)) / 30_000))
  return (
    `Here a report writes nothing for about ${start / 1000} s and a fan-out adds about ${after / 1000} s at the end: ` +
    `hand out a piece only if it takes you well over ${minutesInWords(halfMinutes)}, and do the rest yourself.`
  )
}

// ---------- file I/O ----------

/** `<data>/staffing/<projectId>.json`, or undefined when the id is not a plain id. */
export function staffingProfilePath(dataDir: string, projectId: string): string | undefined {
  if (!isSafeId(projectId)) return undefined
  return join(dataDir, 'staffing', `${projectId}.json`)
}

function cleanEntry(x: unknown): StaffingProfileEntry | undefined {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return undefined
  const r = x as Record<string, unknown>
  if (typeof r.roleId !== 'string' || r.roleId.length === 0 || r.roleId.length > 128 || /[\u0000-\u001f\u007f]/.test(r.roleId)) return undefined
  if (typeof r.firstOfStep !== 'boolean' || typeof r.passedFirstTime !== 'boolean' || typeof r.escalated !== 'boolean') return undefined
  if (!finiteNonNeg(r.at)) return undefined
  const e: StaffingProfileEntry = {
    roleId: r.roleId,
    firstOfStep: r.firstOfStep,
    passedFirstTime: r.passedFirstTime,
    escalated: r.escalated,
    at: r.at
  }
  if (r.outcomeKnown !== undefined) {
    if (typeof r.outcomeKnown !== 'boolean' || (r.outcomeKnown === false && r.passedFirstTime)) return undefined
    e.outcomeKnown = r.outcomeKnown
  }
  if (r.runId !== undefined) {
    if (typeof r.runId !== 'string' || !isSafeId(r.runId)) return undefined
    e.runId = r.runId
  }
  if (r.tier !== undefined) {
    if (!isModelTier(r.tier)) return undefined
    e.tier = r.tier
  }
  if (r.effort !== undefined) {
    if (typeof r.effort !== 'string' || !(EFFORTS as readonly string[]).includes(r.effort)) return undefined
    e.effort = r.effort as Effort
  }
  if (r.wallMs !== undefined) {
    if (!finiteNonNeg(r.wallMs)) return undefined
    e.wallMs = r.wallMs
  }
  if (r.costUsd !== undefined) {
    if (!finiteNonNeg(r.costUsd)) return undefined
    e.costUsd = r.costUsd
  }
  for (const k of ['reportStartMs', 'afterLastReportMs'] as const) {
    if (r[k] !== undefined) {
      if (!finiteNonNeg(r[k])) return undefined
      e[k] = r[k]
    }
  }
  return e
}

/**
 * The project's profile. Empty when the id is unsafe, the file is missing, too large, not JSON, or belongs to another
 * project; malformed entries are dropped and only the newest 200 kept. Never throws.
 */
export function assertProfileLocation(dataDir:string,projectId:string):void {
  const file=staffingProfilePath(dataDir,projectId)
  if (!file) throw new Error('Invalid project id')
  const dir=join(dataDir,'staffing')
  const info=lstatSync(dir,{throwIfNoEntry:false})
  if (!info) return
  if (!info.isDirectory() || realpathSync.native(dir)!==join(realpathSync.native(dataDir),'staffing')) throw new Error('Invalid staffing directory')
  const stat=lstatSync(file,{throwIfNoEntry:false})
  if (stat && (!stat.isFile() || stat.nlink!==1 || realpathSync.native(file)!==join(realpathSync.native(dir),projectId+'.json'))) throw new Error('Invalid staffing file')
}

export function readStaffingProfile(dataDir: string, projectId: string): StaffingProfile {
  try {
    assertProfileLocation(dataDir,projectId)
    const file = staffingProfilePath(dataDir, projectId)
    if (!file) return emptyStaffingProfile()
    if (statSync(file).size > STAFFING_PROFILE_MAX_FILE_BYTES) return emptyStaffingProfile()
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return emptyStaffingProfile()
    const d = data as Record<string, unknown>
    if (d.projectId !== projectId || !Array.isArray(d.entries)) return emptyStaffingProfile()
    const entries: StaffingProfileEntry[] = []
    for (const raw of d.entries.slice(-STAFFING_PROFILE_MAX_ENTRIES * 2)) {
      const e = cleanEntry(raw)
      if (e) entries.push(e)
    }
    return { entries: entries.slice(-STAFFING_PROFILE_MAX_ENTRIES) }
  } catch {
    return emptyStaffingProfile()
  }
}

/**
 * Write the profile atomically (durable temp file and rename). False, never a throw, when the id is unsafe or the write
 * fails; `onError` then gets a short reason without paths or values (the failed step and errno code).
 */
export function writeStaffingProfile(dataDir: string, projectId: string, profile: StaffingProfile, onError?: (reason: string) => void): boolean {
  try {
    assertProfileLocation(dataDir,projectId)
    const file = staffingProfilePath(dataDir, projectId)
    if (!file) {
      onError?.('the project id is not a plain id')
      return false
    }
    const body = { version: 1, projectId, entries: profile.entries.slice(-STAFFING_PROFILE_MAX_ENTRIES) }
    writeFileDurable(file, JSON.stringify(body))
    return true
  } catch (e) {
    onError?.(e instanceof DurableFsError ? e.message : (errorCode(e) ?? 'error'))
    return false
  }
}

// ---------- run lifecycle (RunManager at run end and context build, adapters at the first message and spawn) ----------

/**
 * The profile applies to this run: a work run of a stored project (not quick, Ask, setup-like, build-workspace or
 * virtual-project runs) whose project staffs automatically (staffingModeOf). Bridged child sessions have no run of their
 * own and never get here. Pure.
 */
export function staffingProfileApplies(
  summary: Pick<RunSummary, 'kind' | 'projectId' | 'quick' | 'team' | 'buildWorkspace'>,
  project: Pick<Project, 'staffing'>
): boolean {
  if (summary.kind !== 'work') return false
  if (summary.quick || summary.team === 'single' || summary.buildWorkspace) return false
  if (isVirtualProjectId(summary.projectId)) return false
  return staffingModeOf(project) === 'auto'
}

/**
 * Run end: merge the run's assignments into its project's profile and write it. Nothing happens when the run does not
 * qualify (staffingProfileApplies against the project the run started with) or has no entries. Entries carry the run id,
 * so a second call for the same run replaces its entries (mergeProfile). Never throws: a failed write is reported once
 * through `warn`, without paths. Returns whether a profile was written.
 */
export function recordRunInStaffingProfile(
  dataDir: string | undefined,
  record: RunRecord,
  project: Pick<Project, 'staffing'>,
  warn: (message: string) => void
): boolean {
  try {
    if (!dataDir || !staffingProfileApplies(record.summary, project)) return false
    const entries = profileEntriesFromRun(record)
    if (entries.length === 0) return false
    const projectId = record.summary.projectId
    // Read, merge and write as one change: two orgai sessions ending runs of one project both keep their entries.
    return storeSyncFor(dataDir).locked(() => {
      const next = mergeProfile(readStaffingProfile(dataDir, projectId), entries)
      return writeStaffingProfile(dataDir, projectId, next, (reason) => warn(`Run ${record.summary.id}: the project's staffing profile was not saved (${reason}).`))
    })
  } catch (e) {
    warn(`Run ${record.summary?.id}: the project's staffing profile was not saved (${errorCode(e) ?? 'error'}).`)
    return false
  }
}

/**
 * StaffingBookDeps.profile for a run: the profile's default pick per role under the run's goal, or undefined when the
 * run has no profile (RuntimeContext.staffingProfile absent or empty) or the project staffs as configured ('fixed').
 */
export function profileDefaultsFor(
  ctx: Pick<RuntimeContext, 'staffingProfile' | 'staffingGoal' | 'project' | 'run'>
): ((roleId: string) => StaffingRequest | undefined) | undefined {
  if (staffingModeOf(ctx.project) !== 'auto') return undefined
  const profile = ctx.staffingProfile?.()
  if (!profile || profile.entries.length === 0) return undefined
  return (roleId) => profileDefault(profile, roleId, ctx.staffingGoal ?? staffingGoalOf(ctx.project, ctx.run.overrides?.goal))
}

/** The `profile` dependency of a run's StaffingBook (profileDefaultsFor), or nothing. Spread into StaffingBookDeps. */
export function staffingProfileDep(
  ctx: Pick<RuntimeContext, 'staffingProfile' | 'staffingGoal' | 'project' | 'run' | 'learnedStaffing' | 'retryEscalation'>
): { profile?: (roleId: string) => StaffingRequest | undefined; learnedStaffing?: RuntimeContext['learnedStaffing']; retryEscalation?:RuntimeContext['retryEscalation'] } {
  const recovery = ctx.retryEscalation ? {retryEscalation:ctx.retryEscalation} : {}
  if (ctx.learnedStaffing) return { ...recovery, learnedStaffing: ctx.learnedStaffing }
  const profile = profileDefaultsFor(ctx)
  return profile ? { ...recovery,profile } : recovery
}

/**
 * The staffing brief for the root's first message, or '': only on a team work run of an automatic-staffing project,
 * not on a bridged child session, and not when the run resumes a provider session that already had it. The history
 * line (marked as data) needs a profile; the cost line (staffingCostLine) needs a root with reports and goes out with
 * its defaults when the profile is missing or empty (a new project).
 */
export function rootStaffingBrief(ctx: Pick<RuntimeContext, 'staffingProfile' | 'project' | 'run' | 'roles' | 'resumeSessionId' | 'bridgedChild' | 'sessionLoop'>): string {
  if (ctx.resumeSessionId || ctx.bridgedChild || !staffingProfileApplies(ctx.run, ctx.project)) return ''
  const profile = ctx.staffingProfile?.() ?? emptyStaffingProfile()
  const history = profile.entries.length ? staffingBrief(profile, ctx.roles) : ''
  const cost = ctx.roles.some((r) => r.reportsTo !== null) ? staffingCostLine(profile, !!ctx.sessionLoop) : ''
  return [history, cost].filter(Boolean).join(' ')
}

/**
 * The first-message context with the staffing brief appended to the harness's hidden context (never the transcript, never
 * the system prompt). Pass the result to knowledgeDelivery.firstMessageHiddenContext in place of the context.
 */
export function withRootStaffingBrief<C extends Pick<RuntimeContext, 'staffingProfile' | 'project' | 'run' | 'roles' | 'resumeSessionId' | 'bridgedChild' | 'hiddenContext' | 'prompt' | 'knowledgeContext'>>(
  ctx: C
): Pick<RuntimeContext, 'hiddenContext' | 'prompt' | 'knowledgeContext'> {
  const brief = rootStaffingBrief(ctx)
  const knowledge = ctx.knowledgeContext
  const out: Pick<RuntimeContext, 'hiddenContext' | 'prompt' | 'knowledgeContext'> = { prompt: ctx.prompt }
  if (knowledge) out.knowledgeContext = (text, opts) => knowledge.call(ctx, text, opts)
  const hidden = brief ? [ctx.hiddenContext, brief].filter(Boolean).join('\n\n') : ctx.hiddenContext
  if (hidden !== undefined) out.hiddenContext = hidden
  return out
}
