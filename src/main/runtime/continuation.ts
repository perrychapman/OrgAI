import type { PlanningMode, PlanStep, Project, ProjectKind, Role, RunKind, RunPlan, RunSummary } from '@shared/types'
import { DEFAULT_MAX_AUTO_CONTINUES } from '@shared/types'
import { effectiveSubagentLimits } from '@shared/defaults'
import { pathOverlaps, planUsesGraph, readySteps, unfinishedWork, type PathOverlap } from '@shared/planGraph'

/**
 * Unattended execution, vendor-neutral. The orchestrator keeps a plan with the harness's plan tools
 * (set_plan, update_plan, complete_plan, mark_blocked); whenever one of its turns ends with steps left,
 * the harness reminds it of what remains so the run carries on to completion without the user.
 *
 * `nextNudge` is the pure decision. `ContinuationDriver` is the timer and bookkeeping around it that
 * every adapter uses: the adapter reports turn ends, user messages and interrupts, and delivers the
 * nudge through its own "message the orchestrator" path.
 */

/** Bare names of the plan tools. Adapters may namespace them (Claude: mcp__orgai__<name>). */
export const PLAN_TOOLS = {
  set: 'set_plan',
  update: 'update_plan',
  complete: 'complete_plan',
  blocked: 'mark_blocked'
} as const

/** Wait this long after a turn ends before nudging, so a report that just landed can wake the orchestrator first. */
export const DEFAULT_CONTINUATION_DELAY_MS = 1500

/**
 * How long turnEnded waits before evaluating. A host that does not report `lastReportEndedAt` (`known` false) always
 * waits the full `delayMs`, as does one with live reports or a report end time in the future (clock went backwards).
 * Otherwise only what is left of the window after the newest report ended: 0 when none ever ended or it ended at
 * least `delayMs` ago. Never negative, never more than `delayMs`.
 */
export function continuationWaitMs(input: { delayMs: number; liveReports: number; lastReportEndedAt?: number; now: number; known: boolean }): number {
  const { delayMs, liveReports, lastReportEndedAt, now, known } = input
  if (!known || liveReports > 0) return delayMs
  if (lastReportEndedAt === undefined) return 0
  const elapsed = now - lastReportEndedAt
  if (elapsed < 0) return delayMs
  return Math.min(delayMs, Math.max(0, delayMs - elapsed))
}

export const SET_PLAN_NUDGE = 'Harness: before continuing, call set_plan with the goal and the concrete steps, then start every step that is ready together.'
/** Plan first ('thorough' / 'approve'): the set-plan nudge never pushes the root to execute before its plan is written. */
export const SET_PLAN_NUDGE_THOROUGH =
  'Harness: this run plans first. Finish your read-only investigation, then call set_plan with the goal and every step (after, paths, staff); start steps only once the plan is set.'
export const SET_PLAN_NUDGE_APPROVE =
  'Harness: this run plans first. Finish your read-only investigation, then call set_plan with the goal and every step (after, paths, staff); the user approves it before any step starts.'

/** The set-plan nudge for a run's planning mode. Pure. */
export function setPlanNudgeText(planning: PlanningMode | undefined): string {
  return planning === 'approve' ? SET_PLAN_NUDGE_APPROVE : planning === 'thorough' ? SET_PLAN_NUDGE_THOROUGH : SET_PLAN_NUDGE
}
/** What the user reads in the transcript for SET_PLAN_NUDGE (the full text is the entry's `detail`). */
export const SET_PLAN_SUMMARY = 'Continuing: asked the orchestrator to write a plan before it works.'

/** Steps still to do: anything not done or skipped. */
export function remainingSteps(plan: RunPlan): PlanStep[] {
  return plan.steps.filter((s) => s.status !== 'done' && s.status !== 'skipped')
}

/** Steps counted as finished for "X of Y done": done and skipped. */
export function finishedCount(plan: RunPlan): number {
  return plan.steps.length - remainingSteps(plan).length
}

export { pathOverlaps, readySteps }
export type { PathOverlap }

/** Ready steps that name a report (`staff.role` set) other than the caller's own role (`ownRoles`: its slug and name). */
export function readyReports(plan: RunPlan, ownRoles: readonly string[] = []): PlanStep[] {
  return readySplit(plan, ownRoles).reports
}

function reportSteps(ready: PlanStep[], ownRoles: readonly string[]): PlanStep[] {
  const own = ownRoles.map((r) => r.trim().toLowerCase()).filter(Boolean)
  return ready.filter((s) => {
    const role = s.staff?.role.trim().toLowerCase()
    return !!role && !own.includes(role)
  })
}

export interface AgentSlots {
  free: number
  limit: number
}

/** Free agent slots: the project's concurrency limit (effectiveSubagentLimits) minus the reports running now. */
export function agentSlots(ctx: { project: Project; roles: Role[] }, liveReports: number): AgentSlots {
  const limit = effectiveSubagentLimits({ ...ctx.project, roles: ctx.roles }).concurrency
  return { free: Math.max(0, limit - Math.max(0, liveReports)), limit }
}

/** The orchestrator's own role as plan steps may name it: slug and name (the root role). */
export function rootRoleNames(roles: readonly Role[]): string[] {
  const root = roles.find((r) => r.reportsTo === null) ?? roles[0]
  return root ? [root.slug, root.name] : []
}

/**
 * What can start now, for a plan tool result (`nudge` false) or the idle nudge (true). '' when nothing is ready.
 * One step with a free slot is just named; several give the free slots and how to start them.
 */
export function readyLine(ready: readonly PlanStep[], slots: AgentSlots, nudge = false): string {
  if (!ready.length) return ''
  const list = ready.map((s) => `${s.id} (${s.staff?.role ?? 'lead'})`).join(', ')
  const head = `Ready now: ${list}.`
  const count = `${slots.free} of ${slots.limit} agent slots are free`
  if (slots.free <= 0) return `${head} ${count}; start ${ready.length === 1 ? 'it' : 'them'} when a report ends.`
  const fit = ready.length > slots.free
  const how = 'in one message: calls in one message run together.'
  if (nudge) {
    const names = fit ? `the first ${slots.free}` : ready.length === 1 ? 'it' : 'them'
    return `${head} ${count}${fit ? `, so only ${slots.free} fit now` : ''}. Start ${names} in one message (calls in one message run together), or call update_plan if they should wait.`
  }
  if (fit) return `${head} ${count}, so only ${slots.free} fit now. Start those ${how}`
  if (ready.length === 1) return head
  return `${head} ${count}. Start them ${how}`
}

/** The signature of a ready set: sorted step ids. */
export function readySignature(ready: readonly PlanStep[]): string {
  return ready.map((s) => s.id).sort().join(',')
}

/** The step being worked on now, or the next one to start. */
export function nextStep(plan: RunPlan): PlanStep | undefined {
  return plan.steps.find((s) => s.status === 'in_progress') ?? readySteps(plan)[0] ?? remainingSteps(plan)[0]
}

/** One-line progress, e.g. "3/7 steps". */
export function planProgressLabel(plan: RunPlan): string {
  return `${finishedCount(plan)}/${plan.steps.length} step${plan.steps.length === 1 ? '' : 's'}`
}

/** Root-node activity for the step in progress, if any. */
export function stepActivity(plan: RunPlan | undefined): string | undefined {
  const step = plan?.status === 'active' ? plan.steps.find((s) => s.status === 'in_progress') : undefined
  return step ? step.title.slice(0, 90) : undefined
}

/**
 * A log line for a plan change, or null when only bookkeeping moved (the automatic-continue count,
 * the timestamp), which the continuation driver logs itself.
 */
export function describePlanChange(previous: RunPlan | undefined, next: RunPlan): string | null {
  const progress = `${finishedCount(next)} of ${next.steps.length} steps done`
  if (!previous) return `Plan set: ${next.goal.slice(0, 120)} (${next.steps.length} step${next.steps.length === 1 ? '' : 's'}).`
  if (previous.status !== next.status) {
    if (next.status === 'done') return `Plan complete: ${progress}.`
    if (next.status === 'blocked') return `Plan blocked: ${next.blockedReason ?? 'no reason given'}`
    return `Plan active again: ${progress}.`
  }
  const key = (p: RunPlan): string => JSON.stringify([p.goal, p.steps.map((s) => [s.id, s.title, s.status, s.note ?? '', s.owner ?? '', s.after ?? [], s.paths ?? [], s.staff ?? null, s.work])])
  if (key(previous) === key(next)) return null
  return `Plan updated: ${progress}.`
}

/** Most step ids a nudge lists by name; the rest are counted ("and N more"). */
export const READY_LIST_MAX = 8

/** Ids for a nudge, at most READY_LIST_MAX, then "and N more". */
function idList(steps: readonly PlanStep[]): string {
  const shown = steps.slice(0, READY_LIST_MAX).map((s) => s.id).join(', ')
  return steps.length > READY_LIST_MAX ? `${shown} and ${steps.length - READY_LIST_MAX} more` : shown
}

/**
 * A plan's ready steps split: those that name a report (another role) and the root's own or unstaffed ones. A plan that
 * uses no graph field (planUsesGraph false) has no own ready steps: without after, every pending step reads as ready,
 * which says nothing about what may run together. Pure.
 */
export function readySplit(plan: RunPlan, ownRoles: readonly string[] = [], covered?: readonly string[]): { reports: PlanStep[]; own: PlanStep[] } {
  const ready = readySteps(plan).filter(s => !covered?.includes(s.id))
  const reports = reportSteps(ready,ownRoles)
  if (!planUsesGraph(plan.steps)) return { reports, own: [] }
  const ids = new Set(reports.map((s) => s.id))
  return { reports, own: ready.filter((s) => !ids.has(s.id)) }
}

/**
 * The "what to do now" sentence of a continue nudge when two or more steps are ready (else undefined): every report
 * step that fits the free slots goes out together in one message, and the root works on its own ready step meanwhile.
 * Without `slots` every ready report counts as fitting. Pure.
 */
function readyNowText(plan: RunPlan, slots: AgentSlots | undefined, ownRoles: readonly string[] | undefined, covered?: readonly string[]): string | undefined {
  const { reports, own } = readySplit(plan, ownRoles, covered)
  if (reports.length + own.length <= 1) return undefined
  const free = slots ? Math.max(0, slots.free) : reports.length
  const fit = reports.slice(0, free)
  const parts: string[] = []
  if (fit.length) parts.push(`start the reports for ${idList(fit)} together in one message (calls in one message run together)`)
  if (reports.length > fit.length) parts.push(`start ${idList(reports.slice(fit.length))} when an agent slot frees up`)
  if (own.length) parts.push(`${fit.length ? 'work on' : 'do'} ${idList(own)} yourself${fit.length ? ' while they run' : ', together where you can'}`)
  return `Ready now: ${idList([...reports, ...own])}. Do not take them one by one: ${parts.join('; ')}. Mark steps with update_plan as you go. `
}

/**
 * The instruction sent to the orchestrator when steps remain. The transcript shows continueSummary instead. With two or
 * more ready steps it names them and asks for them to start together (`ready`: the free slots and the root's own role).
 */
export function continueNudgeText(plan: RunPlan, kind: ProjectKind = 'code', ready: { slots?: AgentSlots; ownRoles?: readonly string[]; covered?: readonly string[] } = {}): string {
  const remaining = remainingSteps(plan)
  const list = remaining.map((s) => `${s.id} ${s.title}${s.status === 'in_progress' ? ' (in progress)' : s.status === 'blocked' ? ' (blocked)' : ''}`).join('; ')
  const now = readyNowText(plan, ready.slots, ready.ownRoles, ready.covered)
  return (
    `Harness: plan ${finishedCount(plan)} of ${plan.steps.length} done. Remaining: ${list}. ` +
    (now ?? 'Continue with the next step; mark steps with update_plan as you go. ') +
    (kind === 'engagement'
      ? 'When all are done, review the deliverables against the brief and call complete_plan. '
      : "When all are done, run the project's verification (build/tests) and call complete_plan. ") +
    'Stop only for a real decision: ask_user, or mark_blocked with the reason.'
  )
}

/** Every step is marked done or skipped but complete_plan was never called. */
export function finishNudgeText(plan: RunPlan, kind: ProjectKind = 'code'): string {
  return (
    `Harness: plan ${finishedCount(plan)} of ${plan.steps.length} done but not completed. ` +
    (kind === 'engagement'
      ? 'Review the deliverables against the brief and call complete_plan with a summary. '
      : "Run the project's verification (build/tests) and call complete_plan with a summary. ") +
    'Stop only for a real decision: ask_user, or mark_blocked with the reason.'
  )
}

/** One human line for a continue nudge, e.g. 'Continuing: 2 of 5 steps done, next "Write tests".' */
export function continueSummary(plan: RunPlan): string {
  const done = `${finishedCount(plan)} of ${plan.steps.length} step${plan.steps.length === 1 ? '' : 's'} done`
  const step = remainingSteps(plan).length ? nextStep(plan) : undefined
  if (!step) return `Continuing: ${done}, asked the orchestrator to verify and complete the plan.`
  const title = step.title.length > 80 ? `${step.title.slice(0, 79)}…` : step.title
  return `Continuing: ${done}, next "${title}".`
}

/** What a report spawn is refused with while a Plan first ('approve') run has no approved plan. */
export const PLAN_APPROVAL_SPAWN_REFUSAL =
  'Refused: this run plans first and the user has not approved a plan yet. Call set_plan with the goal and every step (after, paths, staff); reports can start once the user approves it.'

/**
 * Plan first: the refusal for a report spawn while `planning` is 'approve' and the plan has no approvedAt (no plan, a
 * mark_blocked placeholder, or one never approved), else undefined. Every other mode never refuses. Pure.
 */
export function planApprovalRefusal(planning: PlanningMode | undefined, plan: RunPlan | undefined): string | undefined {
  if (planning !== 'approve') return undefined
  return plan && typeof plan.approvedAt === 'number' ? undefined : PLAN_APPROVAL_SPAWN_REFUSAL
}

/**
 * Plan first: the plan the harness may drive. In 'approve' mode an active plan without a numeric approvedAt (a
 * mark_blocked placeholder that was reactivated, or any write that did not come through the approval card) is no plan
 * at all, so nothing nudges it forward. Every other mode and every approved, blocked or done plan returns as it is.
 * Pure.
 */
export function drivablePlan(planning: PlanningMode | undefined, plan: RunPlan | undefined): RunPlan | undefined {
  if (planning === 'approve' && plan && plan.status === 'active' && typeof plan.approvedAt !== 'number') return undefined
  return plan
}

/**
 * Plan first: whether a replacement plan is still the plan the user approved. True when the goal and every step's id,
 * title and staff pick are the same (status, notes, `after` and `paths` may differ). RunManager keeps approvedAt only
 * over such a write. Pure.
 */
export function sameApprovedPlan(approved: RunPlan, next: RunPlan): boolean {
  if (approved.goal !== next.goal || approved.steps.length !== next.steps.length) return false
  return approved.steps.every((s, i) => {
    const n = next.steps[i]
    return s.id === n.id && s.title === n.title && s.staff?.role === n.staff?.role && s.staff?.tier === n.staff?.tier && s.staff?.effort === n.staff?.effort
  })
}

export function limitReachedText(max: number): string {
  return `Automatic continues paused: this run reached its limit of ${max}. Reply to keep going, or raise "Max automatic continues per run" in project settings.`
}

/**
 * Whether the plan-nudge path applies to a run at all: work runs only, and never a Chat with the single assistant
 * (a quick run with team 'single' is a conversation, not a planned task). A Chat with the default team keeps nudges.
 * RunManager folds this into RuntimeContext.autoContinue, so every adapter's ContinuationDriver stays off for such a
 * run; interrupt holds, idle handling and auto-resume do not depend on it. Pure.
 */
export function planNudgesApply(run: Pick<RunSummary, 'kind' | 'quick' | 'team'>, plan?: RunPlan): boolean {
  // A solo project run can answer directly. Once it has a plan, use the normal bounded continuation loop.
  return run.kind === 'work' && run.quick?.team !== 'single' && (run.team !== 'single' || !!plan)
}

/**
 * Compactions of one agent's conversation without a plan step finished in between that are still healthy. One more and
 * the run is thrashing: the context refills as fast as it is compacted, and a nudge would only start another round.
 */
export const COMPACTION_THRASH_LIMIT = 2

/** Per agent: compactions since the plan last progressed, and the finished-step count they are measured from. */
export interface CompactionTrack {
  since: number
  mark: number
}

/** One more compaction of an agent, given the plan's finished steps now. A step finished since the last one resets it. Pure. */
export function noteCompaction(track: CompactionTrack | undefined, finished: number): CompactionTrack {
  if (!track || finished > track.mark) return { since: 1, mark: finished }
  return { since: track.since + 1, mark: track.mark }
}

/** True once an agent compacted more than COMPACTION_THRASH_LIMIT times with no plan step finished in between. Pure. */
export function compactionThrash(track: CompactionTrack | undefined): boolean {
  return !!track && track.since > COMPACTION_THRASH_LIMIT
}

/** What a compacted agent runs on, for the thrash warning. */
export interface CompactedAgent {
  agentId: string
  name: string
  model?: string
  /** The context window the provider measures against (tokens), when known. */
  contextWindow?: number
}

/** The warning (log) and the user's line when an agent's compactions stop the automatic continues. Pure. */
export function compactionThrashText(agent: CompactedAgent, count: number): { warn: string; user: string } {
  const window = agent.contextWindow ? `${Math.round(agent.contextWindow / 1000)}k-token context` : 'context window unknown'
  const on = `${agent.model ? `${agent.model}, ` : ''}${window}`
  const remedy = 'Use a model with a larger context for its tier (orgai connections tier, orgai models resolve), or split the work so one agent reads less.'
  return {
    warn: `${agent.name} compacted its context ${count} times (${on}) without finishing a plan step; automatic continues are stopped. ${remedy}`,
    user: `Automatic continues stopped: ${agent.name} compacted its context ${count} times without finishing a plan step (${on}). ${remedy} Reply to continue.`
  }
}

/** Most characters the state block after a compaction may hold (it rides on the CLI's SessionStart hook, 10,000 max). */
export const COMPACTION_STATE_MAX_CHARS = 4000

/** A report as the state block after a compaction names it. */
export interface CompactionReport {
  name: string
  activity?: string
}

/**
 * What the orchestrator gets right after its conversation was compacted (Claude: SessionStart source 'compact'): the
 * plan with each step's state, the reports working now and the required reports not yet delivered, in one bounded
 * block. '' when there is nothing to say. Pure.
 */
export function compactionStateText(input: { plan?: RunPlan; live: readonly CompactionReport[]; owed: readonly string[] }): string {
  const clip = (t: string, n: number): string => {
    const one = t.replace(/\s+/g, ' ').trim()
    return one.length > n ? `${one.slice(0, n - 1)}…` : one
  }
  const lines: string[] = []
  const { plan } = input
  if (plan && plan.steps.length) {
    lines.push(`Plan (${plan.status}, ${finishedCount(plan)} of ${plan.steps.length} steps done): ${clip(plan.goal, 200)}`)
    const shown = plan.steps.slice(0, 30)
    for (const st of shown) lines.push(`- ${st.id} [${st.status.replace('_', ' ')}] ${clip(st.title, 120)}${st.note ? ` (${clip(st.note, 80)})` : ''}`)
    if (plan.steps.length > shown.length) lines.push(`- and ${plan.steps.length - shown.length} more steps`)
  }
  if (input.live.length) {
    lines.push('Reports working now (their reports reach you when they finish; do not redo their work):')
    for (const r of input.live.slice(0, 10)) lines.push(`- ${clip(r.name, 60)}${r.activity ? `: ${clip(r.activity, 100)}` : ''}`)
    if (input.live.length > 10) lines.push(`- and ${input.live.length - 10} more`)
  }
  if (input.owed.length) lines.push(`Required reports not delivered yet: ${input.owed.slice(0, 10).map((n) => clip(n, 60)).join(', ')}.`)
  if (!lines.length) return ''
  const text = ['[OrgAI harness] Your conversation was just compacted. Where the run stands now:', ...lines, 'Continue from here; mark steps with update_plan as you go.'].join('\n')
  return text.length > COMPACTION_STATE_MAX_CHARS ? `${text.slice(0, COMPACTION_STATE_MAX_CHARS - 1)}…` : text
}

export interface NudgeInput {
  plan: RunPlan | undefined
  kind: RunKind
  autoContinue: boolean
  maxAutoContinues: number
  /** Reports still running; their reports wake the orchestrator by themselves. */
  liveReports: number
  /** Permission, proposal, question and merge-review cards waiting for the user. */
  pendingInteractions: number
  rateLimited: boolean
  /** The session is ending, the user interrupted the turn, or a usage cap stopped the run. */
  stopping: boolean
  /** Completed turns without a plan, counting this one, at which a nudge was otherwise allowed. */
  turnsWithoutPlan: number
  /** The orchestrator is in a turn again (a report or message woke it during the delay). */
  orchestratorBusy?: boolean
  /** The run's project kind; wording of the nudges only. Missing = 'code'. */
  projectKind?: ProjectKind
  /** Agent slots free now and the project's limit. Missing = the `ready` nudge never fires. */
  slots?: AgentSlots
  /** The orchestrator's own role (slug and name): ready steps naming it are its own work, not reports. */
  ownRoles?: readonly string[]
  /** The controller already owns launch and review of these steps. */
  covered?: readonly string[]
  /** readySignature of the last ready set a `ready` nudge was sent for. */
  lastReadySignature?: string
  /** An agent's compactions stopped the automatic continues (compactionThrash) until the user replies. */
  compactionThrash?: boolean
  /**
   * The turn that just ended was a pure direct answer: the root made no tool call, started no report and owes no
   * required delegation. With no plan, the turn-1 set-plan nudge is skipped (nothing to plan). Missing = false.
   */
  directAnswerOnly?: boolean
  /**
   * The run's planning mode (RunSummary.planning). Words the set-plan nudge, and in 'approve' an active plan without
   * approvedAt counts as no plan (drivablePlan). Missing = 'quick'.
   */
  planning?: PlanningMode
}

export interface NudgeDecision {
  kind: 'continue' | 'set-plan' | 'ready' | 'none'
  /** Set with a `ready` nudge: the signature of the ready set it names. */
  readySignature?: string
  /** The full instruction for the orchestrator. */
  text?: string
  /** One human line for the transcript (set with `text`). */
  summary?: string
  /** 'none' because the automatic-continue limit was reached; the harness tells the user. */
  limitReached?: boolean
}

/** Why nothing may be sent right now, or null when a nudge is allowed. Plan state is not considered. */
export function nudgeBlocked(input: NudgeInput): string | null {
  if (input.kind !== 'work') return 'not a work run'
  if (!input.autoContinue) return 'automatic continue is off'
  if (input.stopping) return 'stopping'
  if (input.compactionThrash) return 'compactions without progress'
  if (input.rateLimited) return 'rate limited'
  if (input.liveReports > 0) return 'reports are running'
  if (input.pendingInteractions > 0) return 'waiting for the user'
  if (input.orchestratorBusy) return 'the orchestrator is busy'
  return null
}

/**
 * The `ready` nudge (decision D7), the one that may fire while reports run and the root is idle: ready steps that name
 * a report (only with a free slot), and ready steps that are the root's own or unstaffed (the root works on them while
 * the reports run), for a ready set not yet nudged for. Counts against maxAutoContinues like a continue nudge.
 */
function readyNudge(input: NudgeInput): NudgeDecision {
  const { plan, slots } = input
  if (!plan || plan.status !== 'active' || !slots) return { kind: 'none' }
  const split = readySplit(plan, input.ownRoles, input.covered)
  const reports = slots.free >= 1 ? split.reports : []
  const own = split.own
  const ready = [...reports, ...own]
  if (!ready.length) return { kind: 'none' }
  // A different winner with the same ready IDs matters when the jobs
  // compete for a slot. Don't nudge on a score change or a reshuffled tail.
  const contested = reports.length > slots.free ? reports.slice(0, slots.free) : []
  const winners = [...contested, ...(own.length > 1 ? [own[0]] : [])]
  const ids = readySignature(ready)
  const set = new Set(winners)
  const inOrder = (rows: PlanStep[], n: number) => plan.steps.filter(s => rows.includes(s)).slice(0,n)
  const ordinary = [...inOrder(reports, contested.length), ...inOrder(own, own.length > 1 ? 1 : 0)]
  const signature = ordinary.every(s => set.has(s)) ? ids : ids + '/' + readySignature(winners)
  if (signature === input.lastReadySignature) return { kind: 'none' }
  if (plan.autoContinues >= Math.max(0, input.maxAutoContinues)) return { kind: 'none', limitReached: true }
  const lines: string[] = []
  if (reports.length) lines.push(readyLine(reports.length > READY_LIST_MAX ? reports.slice(0, READY_LIST_MAX) : reports, slots, true))
  if (own.length) lines.push(`Your own step${own.length === 1 ? '' : 's'} ${idList(own)} ${own.length === 1 ? 'is' : 'are'} ready: work on ${own.length === 1 ? 'it' : 'them'} yourself while reports run, marking ${own.length === 1 ? 'it' : 'each'} in_progress with update_plan.`)
  const what = reports.length && own.length ? 'start the reports and work on its own step' : reports.length ? `start ${reports.length === 1 ? 'it' : 'them'}` : `work on ${own.length === 1 ? 'it' : 'them'} while reports run`
  return {
    kind: 'ready',
    readySignature: signature,
    text: `Harness: ${lines.join(' ')}`,
    summary: `Continuing: ${idList(ready)} ready, asked the orchestrator to ${what}.`
  }
}

/** Empty worker slots cannot supply promised input. Don't call the lead on
 * a timer to check whether it has arrived. Other work and actual reports
 * still go through the ordinary readiness and specialist review paths. */
export function waitsForInput(plan: RunPlan, includeBlocks = false): boolean {
  const waitingStep = (s: PlanStep) => s.status === 'pending' && s.work?.evidence === 'pending' ||
    includeBlocks && s.status === 'blocked' && (!s.work?.evidence || s.work.evidence === 'pending')
  if (!plan.steps.some(waitingStep)) return false
  const nodes = unfinishedWork(plan)
  const waiting = new Set(nodes.filter(n => waitingStep(n.step)).map(n => n.id))
  const children = new Map<string, string[]>()
  for (const task of nodes) {
    if (task.step.status !== 'pending' && !waiting.has(task.id)) return false
    for (const id of task.after ?? []) {
      const list = children.get(id) ?? []
      list.push(task.id)
      children.set(id,list)
    }
  }
  for (const id of waiting) for (const child of children.get(id) ?? []) waiting.add(child)
  return nodes.length > 0 && nodes.every(n => waiting.has(n.id))
}

/** What the harness should tell the orchestrator after a turn ended. Pure. */
export function nextNudge(rawInput: NudgeInput): NudgeDecision {
  // Plan first 'approve': an active plan the user never approved is no plan (at most the set-plan nudge, never a
  // continue or ready nudge that would drive it).
  const input: NudgeInput = { ...rawInput, plan: drivablePlan(rawInput.planning, rawInput.plan) }
  const blocked = nudgeBlocked(input)
  if (blocked === 'reports are running') {
    // Everything else that blocks a nudge still blocks the ready nudge.
    return nudgeBlocked({ ...input, liveReports: 0 }) ? { kind: 'none' } : readyNudge(input)
  }
  if (blocked) return { kind: 'none' }
  const { plan } = input
  if (!plan && input.directAnswerOnly && input.turnsWithoutPlan === 1 && input.liveReports === 0 && input.pendingInteractions === 0) return { kind: 'none' }
  if (!plan) return input.turnsWithoutPlan === 1 ? { kind: 'set-plan', text: setPlanNudgeText(input.planning), summary: SET_PLAN_SUMMARY } : { kind: 'none' }
  if (plan.status !== 'active' || waitsForInput(plan)) return { kind: 'none' }
  if (plan.autoContinues >= Math.max(0, input.maxAutoContinues)) return { kind: 'none', limitReached: true }
  return continueDecision(plan, input)
}

function continueDecision(plan: RunPlan, input: NudgeInput) {
  const ready = { slots:input.slots, ownRoles:input.ownRoles, covered:input.covered }
  const text = remainingSteps(plan).length ? continueNudgeText(plan, input.projectKind, ready) : finishNudgeText(plan, input.projectKind)
  return { kind: 'continue' as const, text, summary: continueSummary(plan) }
}

/** What decides whether a peer run's message (message_run) may wake the run now. */
export interface PeerDeliveryInput {
  /** The user interrupted the run and has not sent a message since. */
  held: boolean
  /** The provider reported a usage-limit rejection; the run is about to pause. */
  rateLimited: boolean
  /** Permission, proposal, question, merge-review, install and rule cards waiting for the user. */
  pendingInteractions: number
}

/**
 * Why a peer message must wait instead of waking the run, or null when it may be delivered now. Same rule as the
 * automatic continue: nothing but the user resumes a run the user stopped or a run waiting on the user. Pure.
 */
export function peerDeliveryBlocked(input: PeerDeliveryInput): 'held' | 'rate limited' | 'waiting for the user' | null {
  if (input.held) return 'held'
  if (input.rateLimited) return 'rate limited'
  if (input.pendingInteractions > 0) return 'waiting for the user'
  return null
}

/**
 * Provider recovery (2026-12-08): a root turn that ended on a transient provider or API error (a dropped connection, a
 * 5xx, an overload) after the provider SDK's own retries gave up. The harness tries again on its own, bounded: at most
 * PROVIDER_RECOVERY_MAX_ATTEMPTS consecutive tries with a growing wait, for every run kind, independent of
 * autoContinue, the plan and maxAutoContinues (its own cap). Never while held by an interrupt, stopping, usage-limited,
 * waiting on a card or stopped by compactions. The harness's sentences never carry the provider's text.
 */
export const PROVIDER_RECOVERY_MAX_ATTEMPTS = 4

/** Wait before try 1, 2, 3, 4 (ms). A host may override it (`recoveryDelaysMs`, mock and tests). */
export const PROVIDER_RECOVERY_DELAYS_MS: readonly number[] = [5_000, 15_000, 45_000, 120_000]

export interface ProviderRecoveryInput {
  /** The failure is one a new try can fix (connection, 5xx, overload, 408/409/425, a 429 that is not a usage limit). */
  transient: boolean
  /** Consecutive recovery tries already sent in this failure streak (0 for the first failure). */
  attempts: number
  /** Held by the user's interrupt until their next message. */
  held: boolean
  /** The session is ending or a window cap stopped it. */
  stopping: boolean
  /** The provider reported a usage-limit rejection. */
  rateLimited: boolean
  /** Cards waiting for the user. */
  pendingInteractions: number
  /** Compactions without progress stopped the automatic continues. */
  compactionThrash: boolean
  disposed: boolean
  /** Waits per try; missing = PROVIDER_RECOVERY_DELAYS_MS. */
  delaysMs?: readonly number[]
}

export type ProviderRecoveryDecision =
  | { kind: 'retry'; delayMs: number; attempt: number }
  | { kind: 'give-up'; reason: 'attempts' }
  | { kind: 'none'; reason: string }

/** Whether and when to try a failed root turn again. Live reports do not block it. Pure. */
export function providerRecoveryDecision(i: ProviderRecoveryInput): ProviderRecoveryDecision {
  if (i.disposed) return { kind: 'none', reason: 'disposed' }
  if (!i.transient) return { kind: 'none', reason: 'not transient' }
  if (i.held) return { kind: 'none', reason: 'held' }
  if (i.stopping) return { kind: 'none', reason: 'stopping' }
  if (i.rateLimited) return { kind: 'none', reason: 'rate limited' }
  if (i.pendingInteractions > 0) return { kind: 'none', reason: 'waiting for the user' }
  if (i.compactionThrash) return { kind: 'none', reason: 'compactions without progress' }
  const done = Math.max(0, Math.floor(i.attempts) || 0)
  if (done >= PROVIDER_RECOVERY_MAX_ATTEMPTS) return { kind: 'give-up', reason: 'attempts' }
  const delays = i.delaysMs && i.delaysMs.length ? i.delaysMs : PROVIDER_RECOVERY_DELAYS_MS
  const raw = delays[Math.min(done, delays.length - 1)]
  const delayMs = Number.isFinite(raw) && raw >= 0 ? raw : PROVIDER_RECOVERY_DELAYS_MS[Math.min(done, PROVIDER_RECOVERY_DELAYS_MS.length - 1)]
  return { kind: 'retry', delayMs, attempt: done + 1 }
}

/** What the orchestrator gets for recovery try `attempt` (OrgAI's own words only). */
export function providerRecoveryText(attempt: number): string {
  return `Harness: your last turn ended because the connection to the model provider failed (attempt ${attempt} of ${PROVIDER_RECOVERY_MAX_ATTEMPTS}). Nothing you sent was lost on the harness side; check what you already did, then continue where you stopped.`
}

/** The transcript line for recovery try `attempt`. */
export function providerRecoverySummary(attempt: number): string {
  return `Retrying after a provider connection error (${attempt} of ${PROVIDER_RECOVERY_MAX_ATTEMPTS}).`
}

/** What the user reads once the tries are used up. */
export const PROVIDER_RECOVERY_GIVE_UP_TEXT = `The provider connection kept failing (${PROVIDER_RECOVERY_MAX_ATTEMPTS} tries), so the run is waiting. Reply to try again, or choose another model.`

/** The root's activity while a recovery try is going out. */
export const PROVIDER_RECOVERY_ACTIVITY = 'Retrying after a provider error…'

/**
 * What a ContinuationDriver needs from the adapter and the run manager. `autoContinue` and `maxAutoContinues` are read
 * at every check (adapters pass getters over ctx), so RunManager's setLive re-clamp reaches a live driver.
 */
export interface ContinuationHost {
  sessionLoop?: Pick<import('./sessionLoopApi').SessionLoopPort, 'next' | 'delivered' | 'completionRefusal' | 'directReview' | 'coveredSteps' | 'handoffPending' | 'watchHandoff' | 'reviewRecovery' | 'expectsDecision'>
  kind: RunKind
  readonly autoContinue?: boolean
  readonly maxAutoContinues?: number
  delayMs?: number
  /** The run's project kind (projectKindOf(ctx.project)); only changes the nudge wording. Missing = 'code'. */
  projectKind?: ProjectKind
  /** The run's planning mode (a getter over ctx.run.planning); only the set-plan nudge's wording. Missing = 'quick'. */
  readonly planning?: PlanningMode
  getPlan(): RunPlan | undefined
  updatePlan(plan: RunPlan): Promise<void>
  /**
   * True when the root's turn that just ended was a pure direct answer: zero tool calls, and the root has no required
   * delegation (obligationsFor empty for it). Optional; missing = false, so every turn-1 plan-less turn is nudged.
   */
  directAnswerTurn?(): boolean
  liveReports(): number
  /**
   * Agent slots free now and the project's concurrency limit. Optional: without it the `ready` nudge never fires.
   */
  slots?(): AgentSlots
  /** The orchestrator's own role (slug and name), so ready steps naming it are not counted as reports. */
  ownRoles?(): string[]
  /**
   * Epoch ms at which the newest report (any subagent or report thread of this session, any depth) finished, or
   * undefined when none has. Optional: a host without it keeps the full delay after every turn end.
   */
  lastReportEndedAt?(): number | undefined
  pendingInteractions(): number
  rateLimited(): boolean
  stopping(): boolean
  orchestratorBusy(): boolean
  /**
   * Deliver `text` to the orchestrator as a harness message and show `activity` on the root node. The
   * transcript entry is `{ kind: 'system', text: summary, detail: text }` with `source: 'harness'`.
   */
  nudge(text: string, activity: string, summary: string): void
  log(level: 'info' | 'warn' | 'error', message: string): void
  /** A system line in the orchestrator's transcript, for the user (`source: 'harness'`). */
  tellUser(text: string): void
  /**
   * Headless exec settlement (cli-spec 6.2(2)): a root turn generation became settled (evaluated without a nudge,
   * skipped, or the driver is off). Adapters forward it as ctx.noteActivity('continuation'). Optional.
   */
  onSettled?(turnGen: number): void
  /** Provider recovery waits (ms) per try; missing = PROVIDER_RECOVERY_DELAYS_MS. The mock and tests shorten them. */
  recoveryDelaysMs?: readonly number[]
  /**
   * A scheduled recovery try was dropped when it was due (held, stopping, a card opened, the orchestrator is busy):
   * the adapter shows the root's failed state instead of "retrying". Optional.
   */
  recoveryDropped?(): void
}

/**
 * Re-engages the orchestrator after a turn ends with plan steps left. The adapter calls `turnEnded(gen)`
 * at every successful root turn end, `skipTurn(gen)` at a failed or interrupted one (`turnFailed(gen, ...)` instead
 * when the provider ended it: a bounded provider recovery try may follow), `userMessage` when
 * the user sends a message, `hold` on interrupt and `dispose` when the session ends.
 *
 * Turn generations (cli-spec 6.2(2)): each root turn end carries the adapter's monotonic `turnGen`. A
 * generation is settled once it was evaluated without sending a nudge (or skipped, or the driver is off)
 * and nothing is pending; `isSettledForTurn(gen)` is what RunManager's exec settlement reads. A turn that
 * got a nudge is never settled: the follow-up turn the nudge starts gets the next generation.
 */
export class ContinuationDriver {
  private timer: ReturnType<typeof setTimeout> | null = null
  private held = false
  private disposed = false
  private turnsWithoutPlan = 0
  private limitWarned = false
  private evaluating = false
  private unwatchHandoff?: () => void
  /** Recovery sent and notice shown for one unchanged group of reviews. */
  private reviewRecovery?: { key: string; paused: boolean }
  /** A handback already being saved or delivered owns this turn until
   * the lead responds, a user intervenes or the send is cancelled. */
  private handoffEpoch?: number
  /** One clarification per unchanged set of blockers while outside input is expected. */
  private decisionCheck?: string
  /** Invalidate asynchronous sends even when the provider reuses a turn id. */
  private deliveryEpoch = 0
  /** The newest root turn generation reported (turnEnded / skipTurn). */
  private currentTurnGen = 0
  /** The newest generation evaluated without a nudge (or skipped); -1 = none yet, or unsettled by a user message. */
  private lastEvaluatedTurnGen = -1
  private setPlanNudgeSent = false
  /** Turn 1 ended as a pure direct answer and the set-plan nudge was skipped for it. */
  private directAnswerSettled = false
  /** Signature of the last ready set a `ready` nudge was sent for. */
  private lastReadySignature: string | undefined
  /** Per agent id: compactions since the plan last progressed (noteCompaction). */
  private compactionTracks = new Map<string, CompactionTrack>()
  /** An agent's compactions stopped the automatic continues; lifted by the user's next message. */
  private thrashStopped = false
  /** Provider recovery tries sent in the current failure streak; reset by an ok turn end and by the user's message. */
  private recoveryAttempts = 0
  /** The user was told the tries are used up (once per streak). */
  private recoveryGaveUp = false

  constructor(private host: ContinuationHost) {}

  private watch?: {
    runId: number
    poll: ((signal: AbortSignal) => Promise<string | undefined>) & {
      report?: (state: 'watching' | 'unknown' | 'stopped') => void
    }
    controller: AbortController
    deadline: number
    timer?: ReturnType<typeof setTimeout>
    waiting: boolean
    result?: string
    writing?: boolean
    reserved?: number
  }

  watchCi(runId: number, poll: (signal: AbortSignal) => Promise<string | undefined>): string {
    const plan = drivablePlan(this.host.planning, this.host.getPlan())
    if (!this.enabled || this.disposed || this.held || this.host.stopping() || plan?.status !== 'active' ||
        plan.autoContinues >= (this.host.maxAutoContinues ?? DEFAULT_MAX_AUTO_CONTINUES) || this.thrashStopped)
      return 'Watch unavailable. An active plan with automatic continuation remaining is required.'
    if (this.watch) return 'Already watching CI run ' + this.watch.runId + '. End your turn to wait.'
    this.watch = { runId, poll, controller: new AbortController(), deadline: Date.now() + 2 * 60 * 60_000, waiting: false }
    this.watch.poll.report?.('watching')
    void this.checkCi()
    return 'Watching CI run ' + runId + '. End your turn now. Leave the plan active. The harness will report the result.'
  }

  /** Read at every check: the host's autoContinue may change while the run is live (setLive re-clamp). */
  private get enabled(): boolean {
    return this.host.kind === 'work' && this.host.autoContinue !== false
  }

  /** The turn-1 set-plan nudge was sent in this session. */
  get nudgeTurn1Sent(): boolean {
    // A direct answer needs no set-plan nudge, so the exec rule "nudge before an unplanned end" is met without one.
    return this.setPlanNudgeSent || this.directAnswerSettled
  }

  /** Read-only: the `turnsWithoutPlan` its decide() would use for a plan-less turn end evaluated next (the count plus that turn). */
  get nextTurnsWithoutPlan(): number {
    return this.turnsWithoutPlan + 1
  }

  /** Read-only: the signature of the last ready set a `ready` nudge was sent for (decide() passes it as lastReadySignature). */
  get readySignatureSent(): string | undefined {
    return this.lastReadySignature
  }

  /** The generation of the newest root turn end the driver heard of. */
  get turnGen(): number {
    return this.currentTurnGen
  }

  /** No timer, no evaluation in flight, and `gen` was evaluated without a nudge (or skipped, or the driver is off). */
  isSettledForTurn(gen: number): boolean {
    return this.handoffEpoch !== this.deliveryEpoch && !this.watch && !this.unwatchHandoff &&
      !this.timer && !this.evaluating && this.lastEvaluatedTurnGen === gen
  }

  private markSettled(gen: number): void {
    this.lastEvaluatedTurnGen = gen
    try {
      this.host.onSettled?.(gen)
    } catch {
      /* a listener never breaks the driver */
    }
  }

  /**
   * A turn finished (`turnGen`: the adapter's root turn counter; missing = the previous one plus 1). Evaluate after
   * the delay, re-checking every condition then. A disabled or disposed driver settles the generation at once.
   */
  turnEnded(turnGen?: number): void {
    if (turnGen === this.currentTurnGen && this.handoffEpoch === this.deliveryEpoch) return
    this.currentTurnGen = turnGen ?? this.currentTurnGen + 1
    this.cancel(true)
    // A turn that ended well ends a provider failure streak.
    this.recoveryAttempts = 0
    this.recoveryGaveUp = false
    if (!this.enabled || this.disposed) {
      this.stopWatch()
      this.markSettled(this.currentTurnGen)
      return
    }
    this.timer = setTimeout(() => {
      this.timer = null
      void this.evaluate()
    }, this.waitMs())
  }

  private waitMs(): number {
    const delayMs = this.host.delayMs ?? DEFAULT_CONTINUATION_DELAY_MS
    const known = typeof this.host.lastReportEndedAt === 'function'
    if (!known) return delayMs
    return continuationWaitMs({ delayMs, liveReports: this.host.liveReports(), lastReportEndedAt: this.host.lastReportEndedAt?.(), now: Date.now(), known })
  }

  /** A failed or interrupted root turn: no nudge for it, and its generation counts as evaluated at once. */
  skipTurn(turnGen: number): void {
    this.currentTurnGen = turnGen
    this.cancel()
    this.markSettled(turnGen)
  }

  private recoveryDecision(transient: boolean): ProviderRecoveryDecision {
    return providerRecoveryDecision({
      transient,
      attempts: this.recoveryAttempts,
      held: this.held,
      stopping: this.host.stopping(),
      rateLimited: this.host.rateLimited(),
      pendingInteractions: this.host.pendingInteractions(),
      compactionThrash: this.thrashStopped,
      disposed: this.disposed,
      ...(this.host.recoveryDelaysMs ? { delaysMs: this.host.recoveryDelaysMs } : {})
    })
  }

  /**
   * Read-only: whether turnFailed would schedule a recovery try right now, so the adapter can say so on the turn end
   * it reports (RootTurnEnd.retrying) before calling turnFailed. Same inputs, same answer.
   */
  wouldRecover(input: { transient: boolean }): boolean {
    return this.recoveryDecision(input.transient).kind === 'retry'
  }

  /** Provider recovery tries sent in the current failure streak. */
  get recoveryAttemptsSent(): number {
    return this.recoveryAttempts
  }

  /**
   * A root turn ended on a provider or API error (`transient`: a new try can fix it). Schedules a bounded recovery try
   * (providerRecoveryDecision) and returns true, or behaves exactly like skipTurn and returns false. While a try is
   * pending the generation is not settled. The tries used up: one warning, one line to the user, then settled.
   */
  turnFailed(turnGen: number, input: { transient: boolean }): boolean {
    this.currentTurnGen = turnGen
    const d = this.recoveryDecision(input.transient)
    this.cancel(d.kind === 'retry')
    if (d.kind === 'give-up' && !this.recoveryGaveUp) {
      // Once per failure streak: a report waking the root into another failed turn does not say it again.
      this.recoveryGaveUp = true
      this.host.log('warn', `The provider connection failed ${PROVIDER_RECOVERY_MAX_ATTEMPTS + 1} turns in a row; automatic retries stopped. The run waits for the user.`)
      this.host.tellUser(PROVIDER_RECOVERY_GIVE_UP_TEXT)
    }
    if (d.kind !== 'retry') {
      this.markSettled(turnGen)
      return false
    }
    this.host.log('info', `Provider error ended the turn; retrying in ${Math.round(d.delayMs / 1000)} s (${d.attempt} of ${PROVIDER_RECOVERY_MAX_ATTEMPTS}).`)
    this.timer = setTimeout(() => {
      this.timer = null
      this.fireRecovery(turnGen, d.attempt)
    }, d.delayMs)
    return true
  }

  /** A recovery try is due: re-check every condition, then send it, or settle the generation. */
  private fireRecovery(gen: number, attempt: number): void {
    const again = this.recoveryDecision(true)
    const busy = this.host.orchestratorBusy()
    if (again.kind !== 'retry' || busy) {
      if (!busy) this.stopWatch()
      this.host.log('info', `Provider retry ${attempt} dropped: ${busy ? 'the orchestrator is busy' : again.kind === 'none' ? again.reason : 'no tries left'}.`)
      try {
        this.host.recoveryDropped?.()
      } catch {
        /* a listener never breaks the driver */
      }
      this.markSettled(gen)
      return
    }
    this.recoveryAttempts = attempt
    this.host.nudge(providerRecoveryText(attempt), PROVIDER_RECOVERY_ACTIVITY, providerRecoverySummary(attempt))
  }

  /**
   * The provider compacted `agent`'s conversation. A compaction never counts as a turn and never nudges by itself; an
   * agent that compacts more than COMPACTION_THRASH_LIMIT times with no plan step finished in between stops the
   * automatic continues (one warning, one line to the user) until the user replies. Returns whether they are stopped.
   */
  compacted(agent: CompactedAgent): boolean {
    const plan = this.host.getPlan()
    const track = noteCompaction(this.compactionTracks.get(agent.agentId), plan ? finishedCount(plan) : 0)
    this.compactionTracks.set(agent.agentId, track)
    if (!this.thrashStopped && compactionThrash(track) && this.enabled && !this.disposed) {
      this.thrashStopped = true
      const text = compactionThrashText(agent, track.since)
      this.host.log('warn', text.warn)
      this.host.tellUser(text.user)
    }
    return this.thrashStopped
  }

  /** True from a thrash stop (compacted) until the user's next message. */
  get compactionStopped(): boolean {
    return this.thrashStopped
  }

  /** The user spoke: drop a pending evaluation and lift an interrupt's hold. Unsettled until the next turn end. */
  userMessage(): void {
    this.cancel(true)
    this.held = false
    this.directAnswerSettled = false
    this.reviewRecovery = undefined
    this.decisionCheck = undefined
    this.thrashStopped = false
    this.compactionTracks.clear()
    this.lastEvaluatedTurnGen = -1
    // "Reply to try again": the user's message starts a new provider failure streak.
    this.recoveryAttempts = 0
    this.recoveryGaveUp = false
  }

  /** The user interrupted the turn: no automatic continues until they send a message. */
  hold(): void {
    const pending = !!this.timer || !!this.watch?.waiting || !!this.unwatchHandoff
    this.cancel()
    this.held = true
    // A held run never nudges: a turn end still waiting for its evaluation is settled now.
    if (pending) this.markSettled(this.currentTurnGen)
  }

  /** True from an interrupt (`hold`) until the user's next message (`userMessage`). */
  isHeld(): boolean {
    return this.held
  }

  dispose(): void {
    this.disposed = true
    const pending = !!this.timer || !!this.watch?.waiting || !!this.unwatchHandoff
    this.cancel()
    if (pending) this.markSettled(this.currentTurnGen)
  }

  // Poll independently of the turn timer. Only an idle turn awaiting CI can be woken.
  private async checkCi(): Promise<void> {
    const watch = this.watch
    if (!watch) return
    const plan = drivablePlan(this.host.planning, this.host.getPlan())
    if (!this.enabled || this.host.stopping() || plan?.status !== 'active' ||
        plan.autoContinues >= (this.host.maxAutoContinues ?? DEFAULT_MAX_AUTO_CONTINUES)) {
      this.stopWatch()
      if (watch.waiting) void this.evaluate()
      return
    }
    try {
      watch.result = Date.now() >= watch.deadline
        ? 'Timed out after two hours. Status unknown.'
        : await watch.poll(watch.controller.signal)
    } catch {
      watch.result = 'Status unavailable. Check GitHub Actions before proceeding.'
    }
    if (this.watch !== watch) return
    if (watch.result) {
      watch.poll.report?.('unknown')
      if (watch.waiting) void this.evaluate()
    } else {
      watch.timer = setTimeout(() => void this.checkCi(), 30_000)
    }
  }

  private stopWatch(): void {
    const watch = this.watch
    this.watch = undefined
    if (!watch) return
    clearTimeout(watch.timer)
    watch.controller.abort()
    if (!watch.result) watch.poll.report?.('stopped')
  }

  private cancelHandoff(): void {
    this.unwatchHandoff?.()
    this.unwatchHandoff = undefined
  }

  private cancel(keepWatch = false): void {
    this.deliveryEpoch++
    this.cancelHandoff()
    if (!keepWatch) this.stopWatch()
    else if (this.watch) this.watch.waiting = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /**
   * Decide and act now. Returns the decision (for tests). Unless a nudge was sent, the generation current when the
   * evaluation started is settled when it finishes (decision 'none', limit reached, blocked, held or disposed).
   */
  async evaluate(): Promise<NudgeDecision> {
    const gen = this.currentTurnGen
    const epoch = this.deliveryEpoch
    // A duplicate idle event must not settle the original turn, spend a
    // second slot or announce a limit before the first send is delivered.
    if (this.handoffEpoch === epoch) return { kind: 'none' }
    this.cancelHandoff()
    this.evaluating = true
    let sent = false
    try {
      const result = await this.decide()
      sent = result.sent
      return result.decision
    } finally {
      this.evaluating = false
      if (!sent && !this.watch && !this.unwatchHandoff && !this.timer && gen === this.currentTurnGen &&
          (epoch === this.deliveryEpoch || this.held || this.disposed)) this.markSettled(gen)
    }
  }

  private blockerKey(plan: RunPlan | undefined): string | undefined {
    if (plan?.status !== 'active' || !plan.steps.some(s => s.status === 'blocked') ||
        !this.host.sessionLoop?.expectsDecision?.() || !waitsForInput(plan, true)) return
    return JSON.stringify([plan.goal, this.host.lastReportEndedAt?.(),
      plan.steps.map(s => [s.id, s.status, s.title, s.after, s.work?.evidence])])
  }

  private async decide(): Promise<{ decision: NudgeDecision; sent: boolean }> {
    if (this.disposed) return { decision: { kind: 'none' }, sent: false }
    const epoch = this.deliveryEpoch
    const stored = this.host.getPlan()
    // Plan first 'approve': an unapproved active plan is no plan to the driver (same rule as nextNudge).
    const plan = drivablePlan(this.host.planning, stored)
    const reserved = (plan?.autoContinues ?? 0) + 1
    const cancelled = () => epoch !== this.deliveryEpoch || this.disposed || this.held ||
      !this.enabled || this.thrashStopped || this.host.stopping() || this.host.pendingInteractions() > 0 ||
      this.host.rateLimited() || this.host.orchestratorBusy() ||
      (plan && reserved > (this.host.maxAutoContinues ?? DEFAULT_MAX_AUTO_CONTINUES))
    const reports = this.host.liveReports()
    const pendingHandoff = !!plan && this.host.sessionLoop?.handoffPending?.()
    const input: NudgeInput = {
      plan,
      kind: this.host.kind,
      autoContinue: this.host.autoContinue !== false,
      maxAutoContinues: this.host.maxAutoContinues ?? DEFAULT_MAX_AUTO_CONTINUES,
      // An adapter can have zero registered reports while its specialist
      // launch/merge is in flight. Treat that gap as busy for ordinary
      // continuation, while still allowing independent ready work and review.
      liveReports: reports || (pendingHandoff ? 1 : 0),
      pendingInteractions: this.host.pendingInteractions(),
      rateLimited: this.host.rateLimited(),
      stopping: this.held || this.host.stopping(),
      turnsWithoutPlan: this.turnsWithoutPlan,
      orchestratorBusy: this.host.orchestratorBusy(),
      ...(this.host.directAnswerTurn?.() ? { directAnswerOnly: true } : {}),
      ...(this.host.slots ? { slots: this.host.slots() } : {}),
      ...(this.host.ownRoles ? { ownRoles: this.host.ownRoles() } : {}),
      covered: this.host.sessionLoop?.coveredSteps?.(),
      ...(this.lastReadySignature !== undefined ? { lastReadySignature: this.lastReadySignature } : {}),
      ...(this.host.projectKind ? { projectKind: this.host.projectKind } : {}),
      ...(this.thrashStopped ? { compactionThrash: true } : {}),
      ...(this.host.planning ? { planning: this.host.planning } : {})
    }
    if (!plan && !nudgeBlocked(input)) input.turnsWithoutPlan = ++this.turnsWithoutPlan
    const watch = this.watch
    if (watch) {
      // A CI result is new evidence, even if the lead marked all steps
      // pending. Reserve its single turn once. The plan write can itself
      // open a decision card or coincide with another provider event.
      const needed = watch.reserved ?? reserved
      if (!plan || plan.status !== 'active' || !this.enabled || input.stopping || input.compactionThrash ||
          Math.max(needed, plan.autoContinues) > input.maxAutoContinues) {
        this.stopWatch()
      } else if (!watch.result || watch.writing || nudgeBlocked(input)) {
        watch.waiting = true
        if (watch.result && !this.timer) {
          this.timer = setTimeout(() => {
            this.timer = null
            void this.evaluate()
          }, 5000)
        }
        return { decision: { kind: 'none' }, sent: false }
      } else if (watch.reserved === undefined) {
        // The host can publish the new counter before the write resolves.
        // A concurrent evaluation must see the very same reservation.
        watch.reserved = needed
        watch.writing = true
        try {
          await this.host.updatePlan({ ...plan, autoContinues: needed, updatedAt: Date.now() })
        } catch (error) {
          delete watch.reserved
          throw error
        } finally {
          watch.writing = false
        }
        if (this.watch !== watch || epoch !== this.deliveryEpoch || this.timer)
          return { decision: { kind: 'none' }, sent: false }
        return this.decide()
      } else {
        const result = 'GitHub Actions run ' + watch.runId + ': ' + watch.result
        const decision = continueDecision(plan,input)
        this.stopWatch()
        this.decisionCheck = undefined
        this.host.nudge(result + '\n' + decision.text, 'Reviewing CI results…', result)
        return { decision, sent: true }
      }
    }
    let decision = nextNudge(input)
    // A lead can use the time between handoffs to prepare work it did not
    // know about when it wrote the plan. Share the existing nudge budget and
    // every interrupt/CI/user gate. No polling timer or side model is needed.
    const offered = !watch && plan?.status === 'active' &&
      plan.autoContinues < input.maxAutoContinues && !nudgeBlocked({ ...input, liveReports: 0 })
      ? this.host.sessionLoop?.next() : undefined
    const recovery = !offered && !watch && decision.kind === 'continue' &&
      plan?.status === 'active' && plan.autoContinues < input.maxAutoContinues && !nudgeBlocked(input)
      ? this.host.sessionLoop?.reviewRecovery?.() : undefined
    if (recovery && recovery.key === this.reviewRecovery?.key) {
      if (!this.reviewRecovery.paused) {
        this.reviewRecovery.paused = true
        this.host.tellUser('A specialist check is still open. The lead paused repeated reminders until the work changes.')
      }
      return { decision: { kind:'none' }, sent:false }
    }
    const opportunity = offered ?? recovery
    // A lead may mark a step blocked without classifying its evidence.
    // A user promise alone cannot stop work. Check the blocker once, and
    // only skip repeats with no runnable path, new reports or changed inputs.
    const decisionKey = !opportunity && !watch && decision.kind === 'continue'
      ? this.blockerKey(plan) : undefined
    if (decisionKey) {
      if (decisionKey === this.decisionCheck || !plan?.steps.some(s => s.status === 'blocked' && !s.work?.evidence))
        return { decision: { kind: 'none' }, sent: false }
      decision.text = 'Harness: check the remaining blockers. Resolve anything possible now. If only the promised input remains, mark its evidence pending, share interim findings and end this turn.'
    } else if (opportunity || decision.kind === 'continue' || decision.kind === 'ready') {
      this.decisionCheck = undefined
    }
    if ((pendingHandoff || input.pendingInteractions) && !watch && !opportunity &&
        decision.kind === 'none' && plan?.status === 'active' &&
        !nudgeBlocked({ ...input, liveReports: 0, pendingInteractions: 0 })) {
      // A provider can register a child before it confirms the first turn.
      // Watching a handoff is free. Only delivery needs a clear decision
      // queue. The event triggers a normal evaluation with all gates.
      const gen = this.currentTurnGen
      this.unwatchHandoff = this.host.sessionLoop?.watchHandoff?.(() => {
        this.unwatchHandoff = undefined
        if (this.disposed || this.held || gen !== this.currentTurnGen || this.timer) return
        this.timer = setTimeout(() => {
          this.timer = null
          void this.evaluate()
        }, this.waitMs())
      }, reports > 0)
    }
    // A previous handoff already asked the lead to decide what to do. A
    // second "finish" request cannot pass complete_plan until that decision
    // changes. Still service CI and independent work in the ordinary way.
    if (!opportunity && decision.kind === 'continue' && plan && !remainingSteps(plan).length &&
        this.host.sessionLoop?.completionRefusal()) return { decision: { kind: 'none' }, sent: false }
    if (opportunity && plan && (decision.kind !== 'ready' || !opportunity.key.startsWith('ahead-'))) {
      this.handoffEpoch = epoch
      let awaitingLead = false
      try {
        await this.host.updatePlan({ ...plan, autoContinues: reserved, updatedAt: Date.now() })
        if (cancelled() || !this.host.sessionLoop || this.watch ||
            drivablePlan(this.host.planning, this.host.getPlan())?.status !== 'active')
          return { decision: { kind: 'none' }, sent: false }
        // Reports can arrive during the write. Fold them into this delivery.
        // Never repurpose it for a different lookahead or an obsolete retry.
        const fresh = this.host.sessionLoop.next()
        const current = fresh ?? (recovery && this.host.sessionLoop.reviewRecovery?.())
        if (!current || (current.key !== opportunity.key && (!fresh || current.key.startsWith('ahead-'))))
          return { decision: { kind: 'none' }, sent: false }
        decision = { kind: 'continue', text: current.text, summary: current.summary }
        if (!fresh) this.reviewRecovery = { key: current.key, paused: false }
        this.host.sessionLoop.delivered(current.key)
        this.host.nudge(current.text, current.activity, current.summary)
        awaitingLead = !current.key.startsWith('ahead-')
        return { decision, sent: true }
      } finally {
        if (!awaitingLead && this.handoffEpoch === epoch) this.handoffEpoch = undefined
      }
    }
    if (!plan && input.directAnswerOnly && decision.kind === 'none' && input.turnsWithoutPlan === 1) {
      const review = !watch && !stored && input.maxAutoContinues > 0 && !nudgeBlocked(input) &&
        this.host.sessionLoop?.directReview?.()
      if (review) {
        decision = { kind: 'set-plan', text: review, summary: 'Checking an unverified answer before finishing.' }
        this.host.sessionLoop?.delivered('direct-check')
      } else {
        // Ordinary direct answers settle immediately. The next plan-less
        // work turn still receives its usual first reminder.
        this.turnsWithoutPlan = 0
        this.directAnswerSettled = true
      }
    }
    if (decision.limitReached && !this.limitWarned) {
      this.limitWarned = true
      this.host.log('warn', `Automatic-continue limit reached (${input.maxAutoContinues}); the orchestrator waits for you.`)
      this.host.tellUser(limitReachedText(input.maxAutoContinues))
    }
    if (decision.kind === 'none' || !decision.text) return { decision, sent: false }
    let activity = 'Planning the work…'
    let summary = decision.summary ?? decision.text
    if (decision.kind === 'continue' && plan) {
      const updated: RunPlan = { ...plan, autoContinues: plan.autoContinues + 1, updatedAt: Date.now() }
      await this.host.updatePlan(updated)
      if (cancelled() || (decisionKey && (this.watch || this.host.liveReports() || this.host.sessionLoop?.handoffPending?.() ||
          this.blockerKey(drivablePlan(this.host.planning, this.host.getPlan())) !== decisionKey)))
        return { decision: { kind: 'none' }, sent: false }
      const step = nextStep(updated)
      activity = step ? `Continuing: ${step.title}`.slice(0, 90) : this.host.projectKind === 'engagement' ? 'Continuing: review' : 'Continuing: verification'
      summary = continueSummary(updated)
      this.host.log('info', `Automatic continue ${updated.autoContinues} of ${input.maxAutoContinues}: ${planProgressLabel(updated)} done.`)
    } else if (decision.kind === 'ready' && plan) {
      const updated: RunPlan = { ...plan, autoContinues: plan.autoContinues + 1, updatedAt: Date.now() }
      await this.host.updatePlan(updated)
      if (cancelled()) return { decision: { kind: 'none' }, sent: false }
      this.lastReadySignature = decision.readySignature
      activity = `Starting ready steps: ${decision.readySignature?.split('/')[0]}`.slice(0, 90)
      this.host.log('info', `Automatic continue ${updated.autoContinues} of ${input.maxAutoContinues}: ready steps ${decision.readySignature}.`)
    } else {
      this.host.log('info', 'The orchestrator ended a turn without a plan; asking it to set one.')
    }
    if (this.disposed) return { decision, sent: false }
    this.host.nudge(decision.text, activity, summary)
    if (decisionKey && epoch === this.deliveryEpoch) this.decisionCheck = decisionKey
    if (decision.kind === 'set-plan') this.setPlanNudgeSent = true
    return { decision, sent: true }
  }
}
