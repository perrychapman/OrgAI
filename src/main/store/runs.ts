import { createHash, randomBytes } from 'node:crypto'
import { ANSWERED_CAP, ANSWERED_TTL, closedDecision } from '@shared/view/answeredDecisions'
import type { AnsweredDecision, RunEvent } from '@shared/types'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, isAbsolute } from 'node:path'
import { renameSyncRetry } from '../host/fsRetry'
import { RunBusyError, type SessionRecord } from '../host/sessions'
import { storeSyncFor, type StoreSync } from './shared/storeSync'
// Types only: the digest code (which pulls in the redaction helpers) is handed in as RunStore.digester, so the
// read-only CLI reader, which imports this file, does not load it.
import type { RunDigest, RunDigester } from './runDigest'
import { mapTranscriptImages, validClip } from '../runtime/transcriptMedia'
import { readSessionLoop } from './runSessionLoop'
import { sanitizeImages } from '../runtime/attachments'
import { MAX_AUTO_CONTINUES_LIMIT, isConnectionId, isSafeId } from '@shared/defaults'
import { DEFAULT_HEADLESS_DECISION_POLICY, EXEC_OUTCOMES, OUTPUT_COLOR_RE, QUICK_PROJECT_ID, isEffort, isPermissionMode, isStaffingGoal, isVirtualProjectId } from '@shared/types'
import type {
  ExecOutcome,
  HeadlessDecisionPolicy,
  ImageAttachment,
  ImageMediaType,
  PlaybackAttachment,
  RunEndedBy,
  RunHold,
  RunHoldAction,
  RunHoldKind,
  RunOverrides,
  RunRecord,
  RunRosterRole,
  RunSummary,
  RunUsage,
  TranscriptEntry
} from '@shared/types'

/** How often a read re-checks that the sessions hosting other runs are still running (ms). */
const OWNER_RECHECK_MS = 1000

const MAX_TRANSCRIPT_ENTRIES = 5000
const MAX_LOG_LINES = 400
/** The digest sidecar's name inside the run's directory, and the largest one read or written. */
const DIGEST_FILE = 'digest.json'
const DIGEST_FILE_MAX_BYTES = 2 * 1024 * 1024

const IMAGE_EXT: Record<ImageMediaType | PlaybackAttachment['mediaType'], string> = { 'audio/wav': 'wav', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'video/webm': 'webm', 'video/mp4': 'mp4', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
/** The only image refs ever written or read: a content hash plus a known extension, so a ref cannot leave the run's directory. */
const IMAGE_REF = /^[a-f0-9]{64}\.(png|jpg|gif|webp|wav|mp3|ogg|webm|mp4)$/

const ENDED_BY: readonly RunEndedBy[] = ['user', 'app', 'policy', 'budget']
const EXEC_CHAIN_ID_MAX = 100

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
const isNonNegative = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

const POLICY_CHOICES: { [K in keyof HeadlessDecisionPolicy]-?: readonly unknown[] | 'count' } = {
  permission: ['deny', 'fail', 'wait'],
  rules: ['deny', 'fail', 'wait'],
  mcpInstall: ['deny', 'fail', 'wait'],
  question: ['fail', 'conservative', 'wait'],
  proposal: ['decline', 'fail', 'wait'],
  merge: ['hold', 'fail', 'wait'],
  maxAutoDenials: 'count',
  waitTimeoutMs: 'count',
  humanGraceMs: 'count'
}

/**
 * HeadlessDecisionPolicy from an untrusted file: each field kept only when it is in its allowed set (numbers finite,
 * >= 0; maxAutoDenials an integer). A missing or bad choice field gets DEFAULT_HEADLESS_DECISION_POLICY's value; a
 * policy with no valid field at all is dropped.
 */
function cleanDecisionPolicy(v: unknown): HeadlessDecisionPolicy | undefined {
  if (!isPlainObject(v)) return undefined
  const out: Record<string, unknown> = {}
  for (const [key, allowed] of Object.entries(POLICY_CHOICES)) {
    const value = v[key]
    if (value === undefined) continue
    if (allowed === 'count') {
      if (isNonNegative(value) && (key !== 'maxAutoDenials' || Number.isInteger(value))) out[key] = value
    } else if (allowed.includes(value)) out[key] = value
  }
  if (!Object.keys(out).length) return undefined
  // A missing or bad choice falls back to the conservative default, so the result is a whole policy.
  const choices = ['permission', 'rules', 'mcpInstall', 'question', 'proposal', 'merge'] as const
  for (const k of choices) out[k] ??= DEFAULT_HEADLESS_DECISION_POLICY[k]
  return out as unknown as HeadlessDecisionPolicy
}

/**
 * RunOverrides from an untrusted file, rebuilt from known keys of the right types; unknown keys and bad values are
 * dropped. Undefined when nothing is left.
 */
export function cleanRunOverrides(v: unknown): RunOverrides | undefined {
  if (!isPlainObject(v)) return undefined
  const out: RunOverrides = {}
  if (isPermissionMode(v.permissionMode)) out.permissionMode = v.permissionMode
  for (const key of ['autoContinue', 'allowUnpricedBudget', 'allowUnmerged', 'allowPeerMessages', 'execMode', 'waitForReset'] as const) {
    if (typeof v[key] === 'boolean') out[key] = v[key] as boolean
  }
  if (v.strictDelegation === true) out.strictDelegation = true
  if (isStaffingGoal(v.goal)) out.goal = v.goal
  if (typeof v.extraVerification === 'boolean') out.extraVerification = v.extraVerification
  if (v.proactive === false) out.proactive = false
  const mac = v.maxAutoContinues
  if (typeof mac === 'number' && Number.isInteger(mac) && mac >= 0 && mac <= MAX_AUTO_CONTINUES_LIMIT) out.maxAutoContinues = mac
  if (isNonNegative(v.maxBudgetUsd)) out.maxBudgetUsd = v.maxBudgetUsd
  // A stall timeout must be > 0 (as runOverridesArgs requires): 0 would re-arm the watchdog every tick (review Low).
  if (isNonNegative(v.execStallTimeoutMs) && v.execStallTimeoutMs > 0) out.execStallTimeoutMs = v.execStallTimeoutMs
  if (typeof v.execChainId === 'string' && v.execChainId.length > 0 && v.execChainId.length <= EXEC_CHAIN_ID_MAX) out.execChainId = v.execChainId
  const policy = cleanDecisionPolicy(v.decisionPolicy)
  if (policy) out.decisionPolicy = policy
  return Object.keys(out).length ? out : undefined
}

const HOLD_KINDS: readonly string[] = ['budget', 'spend-limit', 'usage-limit', 'provider', 'agent-failed', 'plan-blocked']
const HOLD_ACTIONS: readonly string[] = ['addBudget', 'resume', 'retry', 'switchModel', 'skipReview', 'end']
const HOLD_SCOPES: readonly string[] = ['run', 'conversation', 'day', 'month']
const HOLD_STR_MAX = 500
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const optFin = (v: unknown): boolean => v === undefined || fin(v)
const str = (v: unknown, max = HOLD_STR_MAX): v is string => typeof v === 'string' && v.length <= max
const optStr = (v: unknown, max = HOLD_STR_MAX): boolean => v === undefined || str(v, max)

/** A stored RunHold from an untrusted file: the same shape rebuilt field by field, or undefined (drop the whole hold). */
export function cleanRunHold(v: unknown): RunHold | undefined {
  if (!isPlainObject(v)) return undefined
  if (typeof v.kind !== 'string' || !HOLD_KINDS.includes(v.kind) || !fin(v.since) || !str(v.reason)) return undefined
  if (!Array.isArray(v.actions) || v.actions.length > HOLD_ACTIONS.length || !v.actions.every((a) => typeof a === 'string' && HOLD_ACTIONS.includes(a))) return undefined
  const out: RunHold = { kind: v.kind as RunHoldKind, since: v.since, reason: v.reason, actions: [...(v.actions as RunHoldAction[])] }
  if (v.budget !== undefined) {
    const b = v.budget
    if (!isPlainObject(b) || typeof b.scope !== 'string' || !HOLD_SCOPES.includes(b.scope) || !fin(b.limitUsd) || !fin(b.spentUsd) || !optFin(b.resetsAt)) return undefined
    out.budget = { scope: b.scope as 'run', limitUsd: b.limitUsd, spentUsd: b.spentUsd, ...(b.resetsAt !== undefined ? { resetsAt: b.resetsAt as number } : {}), ...(b.unpriced === true ? { unpriced: true as const } : {}) }
  }
  if (v.provider !== undefined) {
    const p = v.provider
    if (!isPlainObject(p) || !optStr(p.connection, 200) || !optStr(p.error) || !optFin(p.lastOkAt)) return undefined
    out.provider = {
      ...(p.connection !== undefined ? { connection: p.connection as string } : {}),
      ...(p.error !== undefined ? { error: p.error as string } : {}),
      ...(p.lastOkAt !== undefined ? { lastOkAt: p.lastOkAt as number } : {}),
      // tries: a positive integer only; anything else is dropped (the rest of the hold stays).
      ...(typeof p.tries === 'number' && Number.isInteger(p.tries) && p.tries > 0 ? { tries: p.tries } : {})
    }
  }
  if (v.failed !== undefined) {
    const f = v.failed
    if (!isPlainObject(f) || !str(f.agentId, 200) || !(f.roleId === undefined || f.roleId === null || str(f.roleId, 200)) || !optStr(f.name, 200) || !optFin(f.costUsd)) return undefined
    out.failed = {
      agentId: f.agentId,
      ...(f.roleId !== undefined ? { roleId: f.roleId as string | null } : {}),
      ...(f.name !== undefined ? { name: f.name as string } : {}),
      ...(f.costUsd !== undefined ? { costUsd: f.costUsd as number } : {})
    }
  }
  if (v.plan !== undefined) {
    const p = v.plan
    if (!isPlainObject(p) || !optStr(p.blockedReason)) return undefined
    const ids = p.blockedStepIds
    if (ids !== undefined && (!Array.isArray(ids) || ids.length > 200 || !ids.every((i) => str(i, 200)))) return undefined
    out.plan = {
      ...(p.blockedReason !== undefined ? { blockedReason: p.blockedReason as string } : {}),
      ...(ids !== undefined ? { blockedStepIds: [...(ids as string[])] } : {})
    }
  }
  return out
}

/**
 * Boot normalization of one stored summary (pure: returns a copy, never mutates `input`). Used by the RunStore
 * constructor and, later, by a read-only store reader in memory.
 *
 * Anything still marked live from a previous app session is actually dead. Paused runs lose their auto-resume
 * (timers die with the process) but keep pausedUntil, so the Runs tab can offer Continue. endedWithApp / endedBy
 * 'app' tell the UI the session was cut by the app quitting, not closed by the run itself. endedBy, endedWithApp,
 * endedWhile, execOutcome and overrides come from an untrusted file and are normalized here.
 *
 * `opts.live` (several orgai sessions on one data folder): the run is hosted by a session that is still running, so it
 * really is live. Its fields are cleaned the same way, but its status, its session grant and its auto-resume stay.
 */
export function normalizeCrashedRunSummary(input: RunSummary, now: number = Date.now(), opts: { live?: boolean } = {}): RunSummary {
  const r: RunSummary = { ...input }
  if (typeof r.conversationBudgetUsd !== 'number' || !Number.isFinite(r.conversationBudgetUsd) || r.conversationBudgetUsd <= 0) delete r.conversationBudgetUsd
  if (r.modelAdapter !== 'claude' && r.modelAdapter !== 'codex' && r.modelAdapter !== 'mock') delete r.modelAdapter
  if (!isConnectionId(r.projectRunProvider)) delete r.projectRunProvider
  // Schedules (untrusted file): a schedule id and a one-line name of at most 80 characters, both or neither.
  // eslint-disable-next-line no-control-regex
  if (typeof r.scheduleId !== 'string' || !/^sch_[0-9a-f]{4,64}$/.test(r.scheduleId) || typeof r.scheduleName !== 'string' || r.scheduleName.length > 80 || /[\u0000-\u001f\u007f]/.test(r.scheduleName)) {
    delete r.scheduleId
    delete r.scheduleName
  }
  if (r.endedBy !== undefined && !ENDED_BY.includes(r.endedBy)) delete r.endedBy
  // endedWithApp is exactly true or absent. A record saved before endedBy existed has endedWithApp alone: the
  // app cut it, so it gets endedBy 'app' (the renderer trusts endedWithApp). Next to any other endedBy it is dropped.
  if (r.endedWithApp !== undefined && (r.endedWithApp as unknown) !== true) delete r.endedWithApp
  if (r.endedWithApp && r.endedBy === undefined) r.endedBy = 'app'
  if (r.endedBy !== 'app') delete r.endedWithApp
  // endedWhile (also untrusted) only means something next to endedBy 'app'.
  if (r.endedWhile !== undefined && ((r.endedWhile !== 'working' && r.endedWhile !== 'waiting' && r.endedWhile !== 'idle') || r.endedBy !== 'app')) {
    delete r.endedWhile
  }
  if (r.execOutcome !== undefined && !EXEC_OUTCOMES.includes(r.execOutcome as ExecOutcome)) delete r.execOutcome
  // Per-run choices (untrusted file): a known effort and mode only; the "chosen" flag is exactly true and needs a mode.
  if (r.rootEffort !== undefined && !isEffort(r.rootEffort)) delete r.rootEffort
  if (r.modelPinned !== true) delete r.modelPinned
  if (r.permissionMode !== undefined && !isPermissionMode(r.permissionMode)) delete r.permissionMode
  if (r.permissionModeChosen !== undefined && ((r.permissionModeChosen as unknown) !== true || r.permissionMode === undefined)) delete r.permissionModeChosen
  // A session's "accept edits" grant ended with the session: never on a loaded run (unless its session still runs).
  if (!opts.live) delete r.sessionPermissionMode
  if (r.overrides !== undefined) {
    const overrides = cleanRunOverrides(r.overrides)
    if (overrides) r.overrides = overrides
    else delete r.overrides
  }
  // A provider retry in progress died with the process (main-owned, live runs only): never on a loaded run (unless
  // its session still runs in another orgai process).
  if (!opts.live) delete r.providerRetry
  // UI overhaul fields (untrusted file): a malformed hold is dropped whole; ids and the per-run cap are checked.
  if (r.hold !== undefined) {
    const hold = cleanRunHold(r.hold)
    if (hold) r.hold = hold
    else delete r.hold
  }
  if (r.excludedRoleIds !== undefined && (!Array.isArray(r.excludedRoleIds) || r.excludedRoleIds.length > 200 || !r.excludedRoleIds.every((x) => isSafeId(x)))) delete r.excludedRoleIds
  // Plan first (untrusted file): only the two choices that change a run; 'quick' is never recorded.
  if (r.planning !== undefined && (r.planning as unknown) !== 'thorough' && (r.planning as unknown) !== 'approve') delete r.planning
  if (r.runBudgetUsd !== undefined && (typeof r.runBudgetUsd !== 'number' || !Number.isFinite(r.runBudgetUsd) || r.runBudgetUsd <= 0)) delete r.runBudgetUsd
  if (!opts.live && r.status !== 'finished' && r.status !== 'error') {
    // What it was doing, from the status as saved: idle (open cards unknown) is 'idle', not 'waiting'; paused gets none.
    const was = r.status
    r.status = 'finished'
    r.endedAt = r.endedAt ?? now
    // End session was under way (stop() saves endedBy 'user' with 'stopping'): it stays the user's end. A host
    // finalized exec run ('policy' / 'budget') keeps its endedBy too.
    r.endedBy ??= 'app'
    if (r.endedBy === 'app') {
      r.endedWithApp = true
      if (r.endedWhile === undefined) {
        if (was === 'idle') r.endedWhile = 'idle'
        else if (was === 'starting' || was === 'running' || was === 'stopping') r.endedWhile = 'working'
      }
      if (was === 'paused') delete r.endedWhile
    }
  }
  if (r.autoResume && !opts.live) delete r.autoResume
  if (!r.kind) r.kind = 'work'
  return r
}

/** Not ended: a run its host still has in memory (starting, running, idle, stopping) or holds paused. */
/** A run that is working right now, not waiting for its user: its reports may be writing in their worktrees. */
export function isWorkingRunStatus(status: RunSummary['status']): boolean {
  return status === 'starting' || status === 'running' || status === 'stopping'
}

/** Worktree states in which the harness, or the user at a merge card, is at work on the branch whatever its agent does. */
const WORKTREE_AT_WORK: ReadonlySet<string> = new Set(['merging', 'review'])
/** Worktree states that mean work only while the agent itself is still going (an interrupted or failed report keeps the state). */
const WORKTREE_AGENT_AT_WORK: ReadonlySet<string> = new Set(['active', 'waiting-children'])

/**
 * Whether any agent of a run has a worktree that is still at work (`agents` as in a RunRecord). A run can be idle
 * while that is so: its orchestrator ended its turn and waits for reports that work in the background, or a finished
 * report's branch waits at a merge review card.
 */
export function hasWorktreeAtWork(agents: unknown): boolean {
  if (agents === null || typeof agents !== 'object') return false
  for (const a of Object.values(agents as Record<string, unknown>)) {
    const agent = a as { state?: unknown; worktree?: { status?: unknown } } | null
    const status = agent?.worktree?.status
    if (typeof status !== 'string') continue
    if (WORKTREE_AT_WORK.has(status)) return true
    // A report that was interrupted or failed is 'done' or 'error' with its worktree still 'active': nobody works there.
    if (WORKTREE_AGENT_AT_WORK.has(status) && agent?.state !== 'done' && agent?.state !== 'error') return true
  }
  return false
}

export function isOpenRunStatus(status: RunSummary['status']): boolean {
  return status !== 'finished' && status !== 'error'
}

/**
 * `owners` of a parsed `runs.json`: which orgai session hosts each run that is not ended (run id -> session id).
 * Written only when several sessions may share the data folder; an older orgai and the desktop app ignore and drop it.
 * Anything that is not a plain map of strings reads as empty.
 */
export function parseRunOwners(parsed: unknown): Record<string, string> {
  const raw = (parsed as { owners?: unknown } | null)?.owners
  const out: Record<string, string> = Object.create(null) as Record<string, string>
  if (!isPlainObject(raw)) return out
  for (const [runId, sessionId] of Object.entries(raw)) {
    if (typeof sessionId === 'string' && /^[0-9a-f]{12}$/.test(sessionId)) out[runId] = sessionId
  }
  return out
}

/**
 * The summaries of a parsed index as a process should see them (pure). A run that is not ended and whose owner session
 * `isLive` says is running keeps its status; every other one is normalized as crashed. Without `isLive` (one process per
 * data folder) every run is normalized, as before.
 */
export function loadRunIndex(parsed: unknown, isLive?: (sessionId: string) => boolean, now: number = Date.now()): { runs: RunSummary[]; owners: Record<string, string> } {
  const owners = isLive ? parseRunOwners(parsed) : (Object.create(null) as Record<string, string>)
  const kept: Record<string, string> = Object.create(null) as Record<string, string>
  const runs = parseRunIndex(parsed).map((r) => {
    const owner = owners[r.id]
    const live = !!isLive && owner !== undefined && isOpenRunStatus(r.status) && isLive(owner)
    if (live) kept[r.id] = owner
    return normalizeCrashedRunSummary(r, now, { live })
  })
  return { runs, owners: kept }
}

/**
 * The summaries of a parsed `runs.json` (pure; RunStore's constructor and the CLI's read-only reader). Only plain
 * objects with a string id are runs; a null or junk entry is dropped. Not normalized (see normalizeCrashedRunSummary).
 */
export function parseRunIndex(parsed: unknown): RunSummary[] {
  const runs = (parsed as { runs?: unknown } | null)?.runs
  return Array.isArray(runs)
    ? (runs as unknown[]).filter((r): r is RunSummary => !!r && typeof r === 'object' && !Array.isArray(r) && typeof (r as { id?: unknown }).id === 'string')
        .map(({ answeredDecisions: _projection, ...run }) => run)
    : []
}

/** The file name RunStore uses for a run's record under `<dataDir>/runs/` (characters outside [A-Za-z0-9_-] become '_'). */
/** Most entries a stored RunRecord.roster keeps on read, and the longest id / slug / name kept. */
export const RUN_ROSTER_MAX = 200
const ROSTER_TEXT_MAX = { id: 200, slug: 100, name: 200 } as const

/**
 * RunRecord.roster as read from disk (review L1): an array of at most RUN_ROSTER_MAX entries, each rebuilt from
 * { id, slug, name, color, reportsTo: string | null, added?: true, removed?: true }. An entry without a non-empty
 * string id or a string slug / name is dropped; over-long text is cut; a colour that is not #rrggbb becomes '' (the
 * renderer then falls back to its neutral colour); a reportsTo that is not a string reads as null. undefined when
 * nothing valid remains. Pure.
 */
export function cleanRunRoster(raw: unknown): RunRosterRole[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: RunRosterRole[] = []
  for (const e of raw) {
    if (out.length >= RUN_ROSTER_MAX) break
    if (!isPlainObject(e)) continue
    if (typeof e.id !== 'string' || !e.id || typeof e.slug !== 'string' || typeof e.name !== 'string') continue
    const entry: RunRosterRole = {
      id: e.id.slice(0, ROSTER_TEXT_MAX.id),
      slug: e.slug.slice(0, ROSTER_TEXT_MAX.slug),
      name: e.name.slice(0, ROSTER_TEXT_MAX.name),
      color: typeof e.color === 'string' && OUTPUT_COLOR_RE.test(e.color) ? e.color.toLowerCase() : '',
      reportsTo: typeof e.reportsTo === 'string' ? e.reportsTo.slice(0, ROSTER_TEXT_MAX.id) : null
    }
    if (e.added === true) entry.added = true
    if (e.removed === true) entry.removed = true
    out.push(entry)
  }
  return out.length ? out : undefined
}

export function runRecordFileName(runId: string): string {
  return `${runId.replace(/[^a-z0-9_-]/gi, '_')}.json`
}

/**
 * Persists run summaries in one index file, and one record file per run with the
 * agents, transcript and logs, so a past run can be redrawn after a restart.
 *
 * Layout under `dataDir`: `runs.json` (index), `runs/<runId>.json` (record) and
 * `runs/<runId>/images/<sha256>.<ext>` (content-addressed bytes of images sent with user messages).
 * Records on disk carry `ImageAttachment.ref` with `data: ''`; getRecord rehydrates `data` and drops `ref`.
 */
/** How long RunStore keeps its list of the other sessions (who they are, not whether they run: that is the lock). */
const PEERS_FOR_MS = 250

export class RunStore {
  private file: string
  private recordsDir: string
  private runs: RunSummary[] = []
  private decisions: (AnsweredDecision & { runId: string })[] = []
  /**
   * Shared data folder only: the session hosting each run that is not ended (run id -> session id), as `runs.json`
   * says and trimmed to sessions that are running. Empty with one process per data folder.
   */
  private owners: Record<string, string> = Object.create(null) as Record<string, string>
  /** When the owners were last checked for a session that died (see fresh()). */
  private ownersCheckedAt = 0
  private sync: StoreSync
  /** Images already written, by object identity, so periodic flushes of a live record skip hashing. */
  private storedImages = new WeakMap<ImageAttachment | PlaybackAttachment, string>()
  /**
   * Called with the summaries a prune or removeProject just deleted (after the index write), so a quick run's
   * scratch dir can be removed once no record points to it. Errors are swallowed: deletion never fails on a hook.
   */
  onRunsRemoved?: (removed: RunSummary[]) => void
  onHistoryEvicted?: (runId: string) => void
  /** What getDigest digests with (store/runDigest.ts `runDigester`). Absent = getDigest returns null. */
  digester?: RunDigester

  /** `opts.sync` overrides the data folder's own sync (tests that put two sessions in one process). */
  constructor(dataDir: string, opts: { sync?: StoreSync } = {}) {
    this.file = join(dataDir, 'runs.json')
    this.recordsDir = join(dataDir, 'runs')
    this.sync = opts.sync ?? storeSyncFor(dataDir)
    this.sync.load(this.file, () => this.loadIndex(true))
  }

  /**
   * Read the index from disk. Anything still marked live from a session that is gone is actually dead (see
   * normalizeCrashedRunSummary); on a shared data folder a run another running session hosts keeps its status.
   * A first read that fails starts empty, as before. A later re-read that fails keeps what is in memory: the file is
   * only ever replaced whole, so that is damage from outside, and writing an empty index over it would lose every run.
   */
  private loadIndex(first: boolean): void {
    let parsed: unknown
    try {
      parsed = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : null
    } catch (e) {
      if (!first) {
        console.warn(`runs.json could not be read again (${e instanceof Error ? e.name : 'Error'}); keeping the runs in memory.`)
        return
      }
      parsed = null
    }
    const loaded = loadRunIndex(parsed, this.sync.shared ? (id) => this.sync.isSessionLive(id) : undefined)
    this.runs = loaded.runs
    this.owners = loaded.owners
    const rows = (parsed as { decisions?: unknown } | null)?.decisions
    this.decisions = []
    if (Array.isArray(rows)) {
      for (const row of rows.slice(0, ANSWERED_CAP)) {
        if (!row || typeof row !== 'object') continue
        const { runId, key, at, kind, surface } = row
        const outcome = row.outcome === 'Always allowed in this project' ? 'Chose Always allow for this project' : row.outcome
        if (!isSafeId(runId) || !isSafeId(key) || !Number.isSafeInteger(at)) continue
        if (!['Answered', 'Allowed once', 'Allowed for session', 'Chose Always allow for this project', 'Denied', 'Always allowed for project', 'Allowed for this run', 'Merged', 'Discarded', 'Held for later', 'Approved', 'Changes requested', 'Declined'].includes(outcome)) continue
        if (surface !== undefined && !['desktop', 'policy', 'cli', 'tui'].includes(surface)) continue
        if (!['permission', 'rules', 'question', 'merge', 'install', 'proposal'].includes(kind)) continue
        this.decisions.push({ runId, key, at, kind, outcome, surface: typeof surface === 'string' ? surface : undefined })
      }
    }
    this.trimDecisions()
  }

  /**
   * Before a read: pick up what another session wrote, and notice a session that died while hosting a run (its runs
   * are then crashed runs, whether or not the file changed). Nothing to do with one process per data folder.
   */
  private fresh(): void {
    if (!this.sync.shared) return
    if (this.sync.refresh(this.file, () => this.loadIndex(false))) return
    const now = Date.now()
    if (now - this.ownersCheckedAt < OWNER_RECHECK_MS) return
    this.ownersCheckedAt = now
    for (const owner of new Set(Object.values(this.owners))) {
      if (owner !== this.sync.sessionId && !this.sync.isSessionLive(owner)) {
        this.loadIndex(false)
        return
      }
    }
  }

  /** A change to the index: under the write lock, on the newest content (shared), or directly (one process). */
  private change<T>(fn: () => T): T {
    return this.sync.write(this.file, () => this.loadIndex(false), fn)
  }

  private trimDecisions(): void {
    if (!this.decisions.length) return
    const ids = new Set(this.runs.slice(-500).map(r => r.id))
    const now = Date.now()
    this.decisions = this.decisions.filter(d => ids.has(d.runId) && d.at > now - ANSWERED_TTL && d.at <= now).slice(0, ANSWERED_CAP)
  }

  /** Only the host records resolutions. A removed run cannot be recreated by a late event. */
  recordDecision(event: RunEvent): void {
    const decision = closedDecision(event, Date.now())
    if (!decision || !('runId' in event) || !isSafeId(event.runId) || !isSafeId(decision.key)) return
    if (decision.surface !== undefined && !['desktop', 'policy', 'cli', 'tui'].includes(decision.surface)) return
    const runId = event.runId
    this.change(() => {
      if (!this.runs.some(r => r.id === runId) || this.decisions.some(d => d.runId === runId && d.key === decision.key)) return
      this.decisions.unshift({ runId, ...decision })
      this.persist()
    })
  }

  /** Derive ownership from the index on every read, including Chat promotions. */
  desktopList(projectId: string): RunSummary[] {
    const runs = this.list(projectId)
    this.trimDecisions()
    const byRun = new Map<string, AnsweredDecision[]>()
    for (const { runId, ...d } of this.decisions) {
      const list = byRun.get(runId) ?? []
      list.push(d)
      byRun.set(runId, list)
    }
    return runs.map(r => byRun.has(r.id) ? { ...r, answeredDecisions: byRun.get(r.id) } : r)
  }

  private persist(): void {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    const owners = this.sync.shared && Object.keys(this.owners).length ? { owners: this.owners } : {}
    const before = this.decisions
    this.trimDecisions()
    const journal = this.decisions.length ? { decisions: this.decisions } : {}
    writeFileSync(tmp, JSON.stringify({ version: 1, runs: this.runs.slice(-500), ...owners, ...journal }, null, 2), 'utf8')
    renameSyncRetry(tmp, this.file)
    if (this.onHistoryEvicted && this.runs.length > 500 && before.length !== this.decisions.length) {
      const overflow = new Set(this.runs.slice(0, -500).map(r => r.id))
      for (const id of new Set(before.map(d => d.runId))) {
        if (!overflow.has(id)) continue
        try {
          this.onHistoryEvicted(id)
        } catch {
          // The index has committed. Continue notifying the remaining windows.
        }
      }
    }
  }

  /** Several orgai sessions share this data folder (false for the desktop app and a lone-owner host). */
  get shared(): boolean {
    return this.sync.shared
  }

  /**
   * The session id of another running orgai that hosts this run (it is not ended there), or null. Always null with one
   * process per data folder. Such a run can be read here but never changed: its host writes it.
   */
  hostedElsewhere(runId: string): string | null {
    if (!this.sync.shared) return null
    this.fresh()
    return this.elsewhere(runId)
  }

  /**
   * Throws RunBusyError when another running orgai session hosts this run (naming that session). A no-op with one
   * process per data folder. For callers about to act on a stored run (continue it, resume it, change it).
   */
  assertHostedHere(runId: string): void {
    if (!this.sync.shared) return
    this.fresh()
    this.refuseElsewhere(runId)
  }

  /**
   * The other running sessions that host a work run of `projectId` with report branches at work right now (their ids,
   * no duplicates): what a session asks before it touches the project's report branches, and what tells a new run
   * that those branches may be another run's work in progress. A run counts while it is starting, running or
   * stopping, and also while it is idle with a report still working in the background or a branch waiting at a merge
   * card (read from its record, which its host saves about every 1.5 s). A run that only waits for its user has no
   * report at work, and a setup or assistant run makes no branches.
   */
  workingElsewhereIn(projectId: string): string[] {
    if (!this.sync.shared) return []
    this.fresh()
    const out = new Set<string>()
    for (const r of this.runs) {
      // A paused run's session has ended (it waits for a usage window): nothing of it is running, whatever its record says.
      if (r.projectId !== projectId || r.status === 'paused' || !isOpenRunStatus(r.status) || (r.kind !== undefined && r.kind !== 'work')) continue
      const owner = this.elsewhere(r.id)
      if (!owner || out.has(owner)) continue
      if (isWorkingRunStatus(r.status) || this.recordHasWorktreeAtWork(r.id)) out.add(owner)
    }
    return [...out]
  }

  /** {@link hasWorktreeAtWork} for a run's saved record. A record that cannot be read counts as at work: nothing of it is touched. */
  private recordHasWorktreeAtWork(runId: string): boolean {
    const file = this.recordPath(runId)
    if (!existsSync(file)) return false
    try {
      return hasWorktreeAtWork((JSON.parse(readFileSync(file, 'utf8')) as { agents?: unknown }).agents)
    } catch {
      return true
    }
  }

  /** {@link hostedElsewhere} on the index as loaded (no refresh; used inside a change). */
  private elsewhere(runId: string): string | null {
    const owner = this.owners[runId]
    if (owner === undefined || owner === this.sync.sessionId) return null
    return this.sync.isSessionLive(owner) ? owner : null
  }

  private refuseElsewhere(runId: string): void {
    const owner = this.elsewhere(runId)
    if (!owner) return
    throw new RunBusyError(runId, this.sync.session?.others().find((s) => s.hostInstanceId === owner))
  }

  upsert(run: RunSummary): void {
    this.change(() => {
      if (this.sync.shared) {
        // Another running session hosts this run: only it may write the run.
        this.refuseElsewhere(run.id)
        const open = isOpenRunStatus(run.status)
        // A run that is not ended belongs to a project this session holds (a Chat run has no project to hold).
        if (open && !isVirtualProjectId(run.projectId)) this.sync.requireProject(run.projectId)
        if (open) this.owners[run.id] = this.sync.sessionId
        else delete this.owners[run.id]
      }
      // liveElsewhere is what a read adds for the caller, never part of the stored summary.
      const { liveElsewhere: _seen, answeredDecisions: _history, ...stored } = run
      const idx = this.runs.findIndex((r) => r.id === run.id)
      if (idx === -1) this.runs.push(stored)
      else this.runs[idx] = stored
      this.persist()
    })
  }

  /**
   * Attach computed usage to several summaries in one index write (runUsage normalization of runs saved before
   * usage tracking). Existing usage is kept; unknown ids are ignored. totalCostUsd is left as it was saved.
   */
  setUsage(updates: readonly { id: string; usage: RunUsage; adjust?: true }[]): void {
    if (!updates.length) return
    this.change(() => {
      let changed = false
      // One index for the batch: the app-wide usage overview may normalize every legacy run at once.
      const byId = new Map(this.runs.map((r) => [r.id, r]))
      for (const u of updates) {
        const run = byId.get(u.id)
        // `adjust` replaces a stored usage that has no trailingIdleMs yet (the one-time trailing-stretch correction of an ended run).
        const replace = u.adjust === true && !!run?.usage && run.usage.trailingIdleMs === undefined && run.endedAt !== undefined && u.usage.trailingIdleMs !== undefined
        // A run another session hosts gets its usage from that session.
        if (!run || (run.usage && !replace) || this.elsewhere(u.id)) continue
        run.usage = u.usage
        changed = true
      }
      if (changed) this.persist()
    })
  }

  list(projectId: string): RunSummary[] {
    this.fresh()
    return this.runs
      .filter((r) => r.projectId === projectId)
      .sort((a, b) => b.startedAt - a.startedAt)
      .map((r) => this.asSeenHere(r))
  }

  /**
   * A stored summary as this session hands it out: one that another running session hosts says so
   * (RunSummary.liveElsewhere, never written back). `copy`: always a new object.
   */
  private asSeenHere(run: RunSummary, copy = false): RunSummary {
    const owner = this.sync.shared ? this.elsewhere(run.id) : null
    if (!owner) return copy ? { ...run } : run
    let s = this.peers().find((o) => o.hostInstanceId === owner)
    if (!s) {
      // A session that started since the list was read: read it again rather than answer without its pid and folder.
      this.peersAt = 0
      s = this.peers().find((o) => o.hostInstanceId === owner)
    }
    return { ...run, liveElsewhere: { pid: s?.pid ?? 0, cwd: s?.cwd ?? '', command: s?.command ?? '' } }
  }

  /** The other running sessions, read at most once per PEERS_FOR_MS: a list of many runs asks for each of them. */
  private peersAt = 0
  private peersSeen: SessionRecord[] = []
  private peers(): SessionRecord[] {
    const now = Date.now()
    if (now - this.peersAt >= PEERS_FOR_MS || now < this.peersAt) {
      this.peersSeen = this.sync.session?.others() ?? []
      this.peersAt = now
    }
    return this.peersSeen
  }

  get(runId: string): RunSummary | null {
    this.fresh()
    const run = this.runs.find((r) => r.id === runId)
    return run ? this.asSeenHere(run, true) : null
  }

  allProjectIds(): string[] {
    this.fresh()
    return this.runs.map((r) => r.projectId)
  }

  private safeId(runId: string): string {
    return runId.replace(/[^a-z0-9_-]/gi, '_')
  }

  private recordPath(runId: string): string {
    return join(this.recordsDir, runRecordFileName(runId))
  }

  /** Per-run directory beside the record file; holds `images/`. */
  private runDir(runId: string): string {
    return join(this.recordsDir, this.safeId(runId))
  }

  /** Write an image once (content-addressed) and return its ref; null if it could not be written. */
  private storeImage(runId: string, img: ImageAttachment | PlaybackAttachment): string | null {
    const known = this.storedImages.get(img)
    if (known) return known
    const ext = IMAGE_EXT[img.mediaType]
    if (!ext) return null
    try {
      const bytes = Buffer.from(img.data, 'base64')
      const ref = `${createHash('sha256').update(bytes).digest('hex')}.${ext}`
      const dir = join(this.runDir(runId), 'images')
      const file = join(dir, ref)
      if (!existsSync(file)) {
        mkdirSync(dir, { recursive: true })
        const tmp = `${file}.tmp`
        writeFileSync(tmp, bytes)
        renameSyncRetry(tmp, file)
      }
      this.storedImages.set(img, ref)
      return ref
    } catch (e) {
      console.warn(`Failed to store an image of run ${runId}; keeping it inline:`, e)
      return null
    }
  }

  /** Copy of the transcript with user images moved to the image store. Never mutates the input. */
  private externalizeImages(runId: string, transcript: TranscriptEntry[]): TranscriptEntry[] {
    return transcript.map((entry) => {
      const block = entry.block
      const mapped = mapTranscriptImages(block, (img) => {
        if (!img.data) return img // already a ref (or nothing to store)
        const ref = this.storeImage(runId, img)
        return ref ? { ...img, data: '', ref } : img
      })
      return mapped === block ? entry : { ...entry, block: mapped }
    })
  }

  /** Copy of the transcript with image data read back from the image store and refs removed. */
  private rehydrateImages(runId: string, transcript: TranscriptEntry[]): TranscriptEntry[] {
    if (!Array.isArray(transcript)) return transcript
    return transcript.map((entry) => {
      const block = entry?.block
      if (!block) return entry
      let hydratedBytes = 0
      let hydratedCount = 0
      const mapped = mapTranscriptImages(block, (img) => {
        if (img.ref === undefined) return img
        const { ref, ...rest } = img
        let data = ''
        if (typeof ref === 'string' && IMAGE_REF.test(ref)) {
          try {
            const file = join(this.runDir(runId), 'images', ref)
            const rel = relative(realpathSync(this.recordsDir), realpathSync(file))
            const stat = lstatSync(file)
            if (stat.isFile() && !stat.isSymbolicLink() && !isAbsolute(rel) && !rel.startsWith('..') && stat.size <= 10 * 1024 * 1024 && hydratedCount < 8 && hydratedBytes + stat.size <= 10 * 1024 * 1024) {
              const read = readFileSync(file).toString('base64')
              const validated = validClip(rest.mediaType, read) ? { ...rest, data: read } : sanitizeImages([{ ...rest, data: read }])[0]
              if (validated && validated.mediaType === rest.mediaType) {
                data = validated.data
                hydratedBytes += stat.size
                hydratedCount++
              }
            }
          } catch {
            /* missing or unreadable: warned below */
          }
        }
        if (!data) console.warn(`Image ${String(ref)} of run ${runId} is missing from the image store`)
        const hydrated = { ...img, data }
        delete hydrated.ref
        return hydrated
      })
      return mapped === block ? entry : { ...entry, block: mapped }
    })
  }

  saveRecord(record: RunRecord): void {
    mkdirSync(this.recordsDir, { recursive: true })
    const trimmed: RunRecord = {
      ...record,
      transcript: this.externalizeImages(record.summary.id, record.transcript.slice(-MAX_TRANSCRIPT_ENTRIES)),
      logs: record.logs.slice(-MAX_LOG_LINES)
    }
    const file = this.recordPath(record.summary.id)
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(trimmed), 'utf8')
    renameSyncRetry(tmp, file)
  }

  getRecord(runId: string): RunRecord | null {
    const file = this.recordPath(runId)
    if (!existsSync(file)) return null
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as RunRecord
      const record: RunRecord = { ...parsed, transcript: this.rehydrateImages(runId, parsed.transcript) }
      if (record.sessionLoop !== undefined) {
        const display = readSessionLoop(record.sessionLoop)
        if (display) record.sessionLoop = display
        else delete record.sessionLoop
      }
      // A mid-run roster (run.roster) is rebuilt field by field; nothing valid left drops the field (review L1).
      if (record.roster !== undefined) {
        const roster = cleanRunRoster(record.roster)
        if (roster) record.roster = roster
        else delete record.roster
      }
      // The index is the source of truth for status; a crash can leave a record marked live.
      this.fresh()
      const summary = this.runs.find((r) => r.id === runId)
      return summary ? { ...record, summary: this.asSeenHere(summary, true) } : record
    } catch {
      return null
    }
  }

  /** The digest sidecar beside the record: `runs/<runId>/digest.json` (the run's directory, removed with it). */
  private digestPath(runId: string): string {
    return join(this.runDir(runId), DIGEST_FILE)
  }

  /**
   * The run's digest (store/runDigest.ts): counts and sanitized names the self-healing loops read, never run text.
   * A finished run's body is cached in a sidecar beside the record, written on first request and reused while its key
   * holds: DIGEST_VERSION, the record file's size, mtime (ns) and inode, and the run's endedAt in the index, so a
   * continued (rewritten) run is digested again. A sidecar is shape-checked on read (parseDigestBody) and recomputed
   * when it is corrupt, foreign or stale; it is never trusted as found. A run that is not ended (or that another session
   * hosts) is digested from its record and not cached. The summary part always comes from the index as it is now.
   * Null when the run has no readable record or no digester is set.
   */
  getDigest(runId: string): RunDigest | null {
    const dg = this.digester
    if (!dg) return null
    this.fresh()
    const summary = this.runs.find((r) => r.id === runId)
    const key = summary && !isOpenRunStatus(summary.status) && !this.elsewhere(runId) ? this.digestKeyOf(runId, summary, dg.version) : null
    if (key && summary) {
      const body = this.readDigestBody(runId, key, dg)
      if (body) return dg.assemble(body, this.asSeenHere(summary, true))
    }
    const record = this.getRecord(runId)
    if (!record) return null
    let body: ReturnType<RunDigester['body']>
    try {
      body = dg.body(record)
    } catch (e) {
      console.warn(`Run ${runId} could not be digested (${e instanceof Error ? e.name : 'Error'}).`)
      return null
    }
    // Written only when the record did not change while it was read (another session may be saving it).
    if (key && summary && this.digestKeyOf(runId, summary, dg.version) === key) this.writeDigestBody(runId, key, body, dg.version)
    return dg.assemble(body, record.summary)
  }

  /** The cache key of a run's digest, or null when its record cannot be stat'ed. */
  private digestKeyOf(runId: string, summary: RunSummary, version: number): string | null {
    try {
      const st = statSync(this.recordPath(runId), { bigint: true })
      if (!st.isFile()) return null
      return `${version}:${st.size}:${st.mtimeNs}:${st.ino}:${summary.endedAt ?? ''}`
    } catch {
      return null
    }
  }

  private readDigestBody(runId: string, key: string, dg: RunDigester): ReturnType<RunDigester['parse']> {
    const file = this.digestPath(runId)
    try {
      const st = lstatSync(file)
      if (!st.isFile() || st.size > DIGEST_FILE_MAX_BYTES) return undefined
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
      if (!isPlainObject(parsed) || parsed.version !== dg.version || parsed.key !== key || parsed.runId !== runId) return undefined
      return dg.parse(parsed.body)
    } catch {
      return undefined
    }
  }

  /** The run is in the index (as it is on disk now) and its record file exists. */
  private runStillStored(runId: string): boolean {
    this.fresh()
    return this.runs.some((r) => r.id === runId) && existsSync(this.recordPath(runId))
  }

  /** Best effort: a sidecar that cannot be written is recomputed next time. A unique temp name, then an atomic rename. */
  private writeDigestBody(runId: string, key: string, body: ReturnType<RunDigester['body']>, version: number): void {
    const file = this.digestPath(runId)
    const text = JSON.stringify({ version, runId, key, body })
    if (text.length > DIGEST_FILE_MAX_BYTES) return
    const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    // A run removed (index entry or record gone) while its digest was computed must not get its folder back.
    if (!this.runStillStored(runId)) return
    try {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(tmp, text, 'utf8')
      renameSyncRetry(tmp, file)
      // Removed in the moment between the check and the write: take back only what was just written (the folder only
      // when it holds nothing else; a non-empty folder is left alone).
      if (!this.runStillStored(runId)) {
        rmSync(file, { force: true })
        try {
          rmdirSync(dirname(file))
        } catch {
          /* not empty, or already gone */
        }
      }
    } catch (e) {
      console.warn(`The digest of run ${runId} could not be saved (${e instanceof Error ? e.name : 'Error'}); it is recomputed next time.`)
      try {
        rmSync(tmp, { force: true })
      } catch {
        /* already gone */
      }
    }
  }

  /** Delete a run's record file and its directory (image store, digest sidecar). */
  removeRecord(runId: string): void {
    const file = this.recordPath(runId)
    if (existsSync(file)) unlinkSync(file)
    rmSync(this.runDir(runId), { recursive: true, force: true })
  }

  /** Forget every run of a project, index entries and record files alike. */
  removeProject(projectId: string): number {
    const gone = this.change(() => {
      // A run another running session hosts stays: that session writes it and would lose its record.
      const drop = this.runs.filter((r) => r.projectId === projectId && !this.elsewhere(r.id))
      if (!drop.length) return drop
      const ids = new Set(drop.map((r) => r.id))
      this.runs = this.runs.filter((r) => !ids.has(r.id))
      for (const id of ids) delete this.owners[id]
      this.persist()
      return drop
    })
    if (!gone.length) return 0
    this.notifyRemoved(gone)
    for (const r of gone) this.removeRecord(r.id)
    return gone.length
  }

  /** Keep only the newest `keepFor(projectId)` finished runs per project; delete the rest with their records. */
  prune(keepFor: (projectId: string) => number): number {
    const removed = this.change(() => {
      const byProject = new Map<string, RunSummary[]>()
      for (const r of this.runs) {
        const list = byProject.get(r.projectId)
        if (list) list.push(r)
        else byProject.set(r.projectId, [r])
      }
      const drop = new Set<string>()
      for (const [projectId, runs] of byProject) {
        const keep = Math.max(1, keepFor(projectId))
        if (runs.length <= keep) continue
        const sorted = [...runs].sort((a, b) => b.startedAt - a.startedAt)
        for (const r of sorted.slice(keep)) if (r.status === 'finished' || r.status === 'error') drop.add(r.id)
      }
      if (!drop.size) return []
      const gone = this.runs.filter((r) => drop.has(r.id))
      this.runs = this.runs.filter((r) => !drop.has(r.id))
      this.persist()
      return gone
    })
    if (!removed.length) return 0
    this.notifyRemoved(removed)
    for (const r of removed) this.removeRecord(r.id)
    return removed.length
  }

  private notifyRemoved(removed: RunSummary[]): void {
    try {
      this.onRunsRemoved?.(removed.map((r) => ({ ...r })))
    } catch (e) {
      console.warn('onRunsRemoved failed:', e)
    }
  }

  /**
   * Move runs to another project (a promoted quick run). Only the index entry changes (getRecord reads its summary
   * from the index). Unknown ids are skipped. Returns the moved summaries (new projectId) in the order given.
   */
  moveToProject(runIds: readonly string[], projectId: string): RunSummary[] {
    return this.change(() => {
      // Checked before anything moves: a run another running session hosts cannot change project under it.
      for (const id of runIds) this.refuseElsewhere(id)
      const moved: RunSummary[] = []
      for (const id of runIds) {
        const run = this.runs.find((r) => r.id === id)
        if (!run) continue
        run.projectId = projectId
        // Out of the Chat: from now on it is a project run (continuing it uses the project's own roles).
        if (projectId !== QUICK_PROJECT_ID) delete run.quick
        moved.push({ ...run })
      }
      if (moved.length) this.persist()
      return moved
    })
  }

  /** Every stored summary (copies), for the scratch-dir sweep. */
  all(): RunSummary[] {
    this.fresh()
    return this.runs.map((r) => this.asSeenHere(r, true))
  }

  /** Delete record files and run directories (image stores) whose run is no longer in the index. */
  sweepOrphans(): number {
    if (!existsSync(this.recordsDir)) return 0
    // On a shared data folder only a session that is alone sweeps (bootstrap.ts): a record file is written before its
    // run reaches the index, so another session's new run would look like an orphan here.
    this.fresh()
    const known = new Set(this.runs.map((r) => this.recordPath(r.id)))
    const knownDirs = new Set(this.runs.map((r) => this.runDir(r.id)))
    let removed = 0
    for (const name of readdirSync(this.recordsDir)) {
      const file = join(this.recordsDir, name)
      if (!name.endsWith('.json')) {
        try {
          if (statSync(file).isDirectory() && !knownDirs.has(file)) {
            rmSync(file, { recursive: true, force: true })
            removed++
          }
        } catch {
          /* locked or already gone */
        }
        continue
      }
      if (!known.has(file)) {
        try {
          unlinkSync(file)
          removed++
        } catch {
          /* locked or already gone */
        }
      }
    }
    return removed
  }
}
