import type { AgentInstance, MergeReview, WorktreeInfo, WorktreeStatus } from '@shared/types'
import { ROOT_AGENT_ID, type RuntimeContext } from './types'
import { INTEGRATE_TOOL } from './harnessTools'
import type { ChangedFileStatFields } from './numstat'
import { branchTip, commitLeftovers, diffWorktree, findWorktree, inspectPending, integrateWorktree, mergeCarriedConfigArgs, prepareRepo, type GateDecision, type IntegrateOptions, type IntegrateResult } from './worktrees'
import { runTestGate, TEST_GATE_DETAIL_CHARS, testGateCommand, testGateMissingCommand, type TestGateResult } from './testGate'
import { classifyFailure } from './recoveryPolicy'
import { attributeDirsOf, folderChangeNote, pinDriftMessage, pinRoot, rootDrift, rootVerdict, type RootPin } from './rootPin'
import { withRepoLock } from './repoLock'
import { orphanedAgentCopy } from './worktreeGuard'

/**
 * The per-run worktree state machine, shared by every adapter whose writing reports work in git
 * worktrees: active -> (waiting-children ->) merging -> (review ->) merged | empty | conflict | held | removed.
 * worktrees.ts is the git layer; this class decides when to call it, keeps each isolated agent's
 * WorktreeInfo, logs through ctx.emit and tells the orchestrator what landed through `notify`.
 *
 * Nested isolation: a report spawned by an isolated report is tracked with mergeTarget 'parent'
 * and parentAgentId. When it finishes it merges into its parent's worktree (the parent's branch),
 * not the main checkout; the parent's branch carries it to the main checkout later.
 *
 * Ordering. Reports run in the background, so a parent may finish before its children. A parent
 * that finishes while any child is unsettled (active, waiting-children, merging, review) has its
 * own leftovers committed and waits in 'waiting-children'; the last child to settle triggers the
 * parent's integration. Settled means merged, empty, removed, held or conflict: a child that
 * conflicts against its parent (or is held by the user) is left pending on its branch, the
 * orchestrator is told both branch names, and the parent still merges without it. When the parent
 * then leaves, the git layer moves the child's worktree out of the parent's directory, and the
 * child's merge target becomes the main checkout.
 *
 * Merges into the same working directory are serialized (git takes one index lock per worktree),
 * including the review wait, so a reviewed diff is the diff that gets merged.
 *
 * Finished means really ended (core-runtime.md "Leads that end a turn with work still running", 2026-12-12). A report whose
 * turn ends while it still has work of its own going (a live report it spawned, isolated or not, a background command, a
 * message queued for it, a hand-back it is about to be resumed with: the adapter answers IntegratorHost.busyWith) waits in
 * 'waiting-children' as well, and the adapter calls recheck() when that work ends. A waiting report that runs again
 * (agentResumed) is 'active' again and merges at its next finish; a merge whose git step has not started yet is called off
 * the same way. A report whose copy is merged, removed or being merged, or whose working folder is an agent copy that is no
 * longer a git worktree, gets its tool calls refused (toolRefusal), so git never walks up to another checkout from it.
 */

/** How many times the user is asked about one branch when its tip moves while the gate runs (the first review plus one re-ask). */
const MERGE_REVIEW_ROUNDS = 2

export interface IntegratorHost {
  /** Child query integrations have a revocable lease through the last git dispatch. */
  mayIntegrate?(): boolean
  /** The adapter's current snapshot of an agent (for its name and activity). */
  agent(id: string): AgentInstance | undefined
  /** Only the boolean verdict crosses into staffing, after the user-configured check ran against this copy. */
  verifiedFailure?(agentId: string, failed: boolean): void
  /** Put the worktree state on the agent and emit agent.upsert. */
  setWorktree(agentId: string, info: WorktreeInfo): void
  /** Deliver a harness message to the orchestrator (starting a new turn if it is idle). */
  notify(text: string): void
  /**
   * What the agent still has running or waiting, as the adapter sees it, or null when nothing: live reports it spawned
   * (isolated or not), background commands it started, messages queued for it, a hand-back it is about to be resumed with.
   * A short phrase for the run log ("2 reports still running"). While this answers non-null the agent is not finished: its
   * branch is not merged and its copy is not removed. Every reason must end on its own (a bounded wait at most), and the
   * adapter calls WorktreeIntegrator.recheck(agentId) when one ends. Optional: an adapter without it is never busy.
   */
  busyWith?(agentId: string): string | null
  /**
   * Deliver a harness message to one report (on its next turn or tool call), e.g. a lead whose child's branch was kept on a
   * conflict. Optional: the orchestrator is told through notify either way.
   */
  tellAgent?(agentId: string, text: string): void
}

/** States in which an agent's branch is still on its way; a parent waits for children in these. */
const UNSETTLED: ReadonlySet<WorktreeStatus> = new Set<WorktreeStatus>(['active', 'waiting-children', 'merging', 'review'])
/** States in which the worktree is gone for good. */
const GONE: ReadonlySet<WorktreeStatus> = new Set<WorktreeStatus>(['merged', 'empty', 'removed'])

interface MergeTarget {
  /** Working directory the merge runs in. */
  root: string
  /** Set when merging into a parent report's worktree. */
  parent?: { id: string; name: string; branch: string; path: string }
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** A merge attempt that threw before git could answer: the branch stays pending, reported as a conflict. */
function integrationFailure(info: WorktreeInfo, e: unknown): IntegrateResult {
  return {
    info: { ...info, status: 'conflict' },
    message: `The merge of ${info.branch} could not run (${errorText(e)}). Its changes are still on that branch.`
  }
}

export class WorktreeIntegrator {
  /** Isolated agents by agent id. */
  private worktrees = new Map<string, WorktreeInfo>()
  /** agent id -> the brief it was spawned with, for commit messages. */
  private briefs = new Map<string, string>()
  /** Per working directory: the tail of the queue of git operations that write to it. */
  private locks = new Map<string, Promise<unknown>>()
  /** exclusive() calls queued or running. */
  private exclusiveInFlight = 0
  /** Integrations (and finished-report handling) started and not settled. */
  private busy = 0
  /** Agents set to 'merging' whose git step has not started: agentResumed can still call their merge off. */
  private pendingGit = new Set<string>()
  /** `${agentId}:${status}` of the refusals already told to the orchestrator and the parent (once each). */
  private refusalsTold = new Set<string>()
  /** Agents the orchestrator was told are not merged yet because of work of their own still going (once each). */
  private deferralTold = new Set<string>()

  constructor(
    private ctx: RuntimeContext,
    private host: IntegratorHost
  ) {}

  private get root(): string {
    return this.ctx.project.path
  }

  private log(level: 'info' | 'warn' | 'error', message: string): void {
    this.ctx.emit({ type: 'log', runId: this.ctx.run.id, level, message })
  }

  private set(agentId: string, info: WorktreeInfo): void {
    this.worktrees.set(agentId, info)
    this.host.setWorktree(agentId, info)
  }

  private nameOf(agentId: string): string {
    return this.host.agent(agentId)?.name ?? agentId
  }

  private otherRunsLive(): string | null {
    try {
      return this.ctx.otherRunsLive?.() ?? null
    } catch {
      return null
    }
  }

  /** Run `fn` after every earlier operation on the same working directory has finished. */
  private exclusive<T>(dir: string, fn: () => Promise<T>): Promise<T> {
    const key = dir.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    const prev = this.locks.get(key) ?? Promise.resolve()
    this.exclusiveInFlight += 1
    const next = prev.then(fn, fn)
    const tail = next.catch(() => undefined)
    this.locks.set(key, tail)
    void tail.then(() => {
      this.exclusiveInFlight -= 1
      if (this.locks.get(key) === tail) this.locks.delete(key)
    })
    return next
  }

  /** Count `fn` as pending work until it settles (hasPendingWork); `integration` also notes exec activity at both ends. */
  private async counted<T>(fn: () => Promise<T>, integration = false): Promise<T> {
    this.busy += 1
    if (integration) this.noteIntegration()
    try {
      return await fn()
    } finally {
      this.busy -= 1
      if (integration) this.noteIntegration()
    }
  }

  private noteIntegration(): void {
    try {
      this.ctx.noteActivity?.('integration')
    } catch {
      /* a listener never breaks integration */
    }
  }

  /**
   * Headless exec settlement (cli-spec 6.2(2)): true while any exclusive git operation (commit, merge) is queued or
   * running, or an integration has started and not settled (including one waiting on a merge review card).
   */
  hasPendingWork(): boolean {
    return this.exclusiveInFlight > 0 || this.busy > 0
  }

  /** Branches of tracked worktrees left in 'conflict' (exec outcome 'unmerged-conflicts'). */
  unmergedConflictBranches(): string[] {
    return [...this.worktrees.values()].filter((w) => w.status === 'conflict').map((w) => w.branch)
  }

  /**
   * Prepare the repository for isolated reports and reconcile branches left by earlier runs.
   * Returns a message for the orchestrator's first turn, or null when nothing is waiting.
   */
  async start(): Promise<string | null> {
    await prepareRepo(this.root)
    this.log('info', 'Writing reports run in isolated git worktrees; the harness merges each one back when it reports.')
    return this.reconcileLeftovers()
  }

  /** Remember the brief an agent was spawned with (any agent, isolated or not). */
  noteBrief(agentId: string, brief: string): void {
    this.briefs.set(agentId, brief)
  }

  /**
   * Start tracking an isolated agent. Returns the info it is tracked with: the existing one when the
   * agent is already tracked, otherwise `info`. Does not emit; the adapter includes it in its upsert.
   */
  track(agentId: string, info: WorktreeInfo): WorktreeInfo {
    const existing = this.worktrees.get(agentId)
    if (existing) return existing
    this.worktrees.set(agentId, info)
    return info
  }

  worktreeOf(agentId: string): WorktreeInfo | undefined {
    return this.worktrees.get(agentId)
  }

  /** The agent's real working directory, once known (its first tool call). Updates the worktree path. */
  reportCwd(agentId: string, cwd: string | undefined): void {
    const wt = this.worktrees.get(agentId)
    if (!wt || wt.status !== 'active' || !cwd || cwd === this.root || wt.path === cwd) return
    this.set(agentId, { ...wt, path: cwd })
  }

  /** Tracked isolated children of an agent. */
  private childrenOf(agentId: string): [string, WorktreeInfo][] {
    return [...this.worktrees].filter(([, info]) => info.parentAgentId === agentId)
  }

  private unsettledChildren(agentId: string): number {
    return this.childrenOf(agentId).filter(([, info]) => UNSETTLED.has(info.status)).length
  }

  /**
   * A finished isolated report gets its branch committed and merged exactly once. If its own
   * isolated reports are still running or merging, it waits for them first.
   */
  onSubagentFinished(agentId: string): Promise<void> {
    return this.counted(() => this.subagentFinished(agentId))
  }

  /** The adapter's account of what the agent still has going (IntegratorHost.busyWith); a throwing adapter counts as not busy. */
  private busyOf(agentId: string): string | null {
    try {
      return this.host.busyWith?.(agentId) || null
    } catch (e) {
      this.log('warn', `${this.nameOf(agentId)}: could not tell whether it still has work running (${errorText(e)}).`)
      return null
    }
  }

  private async subagentFinished(agentId: string): Promise<void> {
    const wt = this.worktrees.get(agentId)
    if (!wt || wt.status !== 'active') return
    const waitingOn = this.unsettledChildren(agentId)
    const busy = this.busyOf(agentId)
    if (!waitingOn && !busy) {
      this.set(agentId, { ...wt, status: 'merging' })
      return this.integrate(agentId)
    }
    this.set(agentId, { ...wt, status: 'waiting-children' })
    const name = this.nameOf(agentId)
    if (busy) {
      // Not finished: the turn ended with its own work still going, and it may be resumed with it. Nothing is merged or removed.
      this.log('info', `${name} ended its turn with work of its own still going (${busy}); its branch ${wt.branch} merges once that has ended and it has finished.`)
      // The orchestrator hears once per report why no merge note comes yet (a background command can run for the whole session).
      if (!this.deferralTold.has(agentId)) {
        if (this.deferralTold.size >= 500) this.deferralTold.delete(this.deferralTold.values().next().value!)
        this.deferralTold.add(agentId)
        this.host.notify(
          `Harness: ${name}'s turn ended with work of its own still going (${busy}), so its branch ${wt.branch} is not merged yet. ` +
            `The harness merges it once that work has ended and ${name} has finished, at the latest when the session ends. Do not merge it yourself.`
        )
      }
    } else {
      this.log('info', `${name} finished; its branch ${wt.branch} merges after its ${waitingOn} isolated report${waitingOn === 1 ? '' : 's'} are integrated into it.`)
    }
    if (!waitingOn) return
    // Commit the parent's own work now, so its reports merge into a clean, committed worktree.
    const path = (await findWorktree(this.root, agentId))?.path ?? wt.path
    const brief = this.briefs.get(agentId) ?? this.host.agent(agentId)?.activity ?? ''
    const commit = await this.exclusive(path, () => commitLeftovers(path, `${name}: ${brief}`.slice(0, 120))).catch(
      (e: unknown): { committed: boolean; error?: string } => ({ committed: false, error: errorText(e) })
    )
    if (commit.error) this.log('warn', `${name}: could not commit its own changes before its reports merge: ${commit.error}`)
    // Children may have settled while we were committing.
    await this.settle(agentId)
  }

  /**
   * The agent failed its required delegation (docs/design/delegation-enforcement.md 5.7): commit what it left, keep the
   * branch with status 'held' (heldBy 'delegation') and merge nothing. The status is set before any await, so a merge
   * started later for the same agent sees it. A parent waiting for its children is settled afterwards.
   */
  holdFailed(agentId: string, reason: string): Promise<void> {
    const wt = this.worktrees.get(agentId)
    if (!wt || wt.status !== 'active') return Promise.resolve()
    this.set(agentId, { ...wt, status: 'held', heldBy: 'delegation' })
    return this.counted(async () => {
      const name = this.nameOf(agentId)
      const path = (await findWorktree(this.root, agentId))?.path ?? wt.path
      const brief = this.briefs.get(agentId) ?? this.host.agent(agentId)?.activity ?? ''
      const commit = await this.exclusive(path, () => commitLeftovers(path, `${name}: ${brief}`.slice(0, 120))).catch(
        (e: unknown): { committed: boolean; error?: string } => ({ committed: false, error: errorText(e) })
      )
      if (commit.error) this.log('warn', `${name}: could not commit its changes before holding the branch: ${commit.error}`)
      this.log('warn', `${name}: branch ${wt.branch} held, not merged: ${reason}`)
      this.host.notify(
        `Harness: ${name}'s branch ${wt.branch} was held, not merged: it failed its required delegation (${reason}). ` +
          `Its changes are NOT in the main checkout. Do not build on them; re-delegate the work instead.`
      )
      await this.settle(wt.parentAgentId)
    })
  }

  /** A delegation-held agent was resumed: its branch is active again and merges normally when it next finishes. */
  unhold(agentId: string): void {
    const wt = this.worktrees.get(agentId)
    if (!wt || wt.status !== 'held' || wt.heldBy !== 'delegation') return
    const { heldBy: _heldBy, ...rest } = wt
    this.set(agentId, { ...rest, status: 'active' })
  }

  /**
   * The agent runs again (a message, a child's hand-back or a SendMessage resumed it). Call it at the first sign of the new
   * activation, before its first tool call. A report waiting in 'waiting-children', or set to 'merging' whose git step has not
   * started, is 'active' again and merges when it next finishes (what it committed so far stays committed). A delegation-held
   * branch is active again (unhold). Any other state is left as it is: a copy already merged, removed or being merged is
   * refused through toolRefusal.
   */
  agentResumed(agentId: string): void {
    const wt = this.worktrees.get(agentId)
    if (!wt) return
    if (wt.status === 'held') return this.unhold(agentId)
    const callOff = wt.status === 'merging' && this.pendingGit.delete(agentId)
    if (wt.status !== 'waiting-children' && !callOff) return
    this.set(agentId, { ...wt, status: 'active' })
    this.log('info', `${this.nameOf(agentId)} is working again; its branch ${wt.branch} merges when it next finishes.`)
  }

  /**
   * Something IntegratorHost.busyWith reported for this agent has ended (a report it spawned, a background command, a
   * message delivered, the wait for a hand-back): a waiting report that is now really finished is integrated.
   */
  recheck(agentId: string): Promise<void> {
    return this.counted(() => this.settle(agentId))
  }

  /** Integrate a parent that is waiting once no child is left unsettled and the adapter reports nothing of its own still going. */
  private async settle(agentId: string | undefined): Promise<void> {
    if (!agentId) return
    const wt = this.worktrees.get(agentId)
    if (!wt || wt.status !== 'waiting-children' || this.unsettledChildren(agentId)) return
    // Still busy: recheck() comes back when that ends; agentResumed makes it active if it runs again first.
    if (this.busyOf(agentId)) return
    this.set(agentId, { ...wt, status: 'merging' })
    await this.integrate(agentId)
  }

  /**
   * Why a tool call of this agent must be refused, or null. Refused: a tracked agent whose copy is being merged ('merging',
   * 'review') or is gone ('merged', 'empty', 'removed'), and any agent whose working folder `cwd` is in an agent copy that is
   * no longer a git worktree (gone, or no `.git` entry: worktreeGuard.ts). From such a folder git walks up to the checkout
   * holding `.claude/worktrees` and would run there. The first refusal per agent and state is told to the orchestrator and,
   * for a nested report, to its parent. The text is for the agent itself (the adapter denies the call with it).
   */
  toolRefusal(agentId: string, cwd?: string): string | null {
    const wt = this.worktrees.get(agentId)
    let why: string | null = null
    let key = ''
    if (wt && (wt.status === 'merging' || wt.status === 'review')) {
      why = `its branch ${wt.branch} is being merged right now`
      key = 'merging'
    } else if (wt && GONE.has(wt.status)) {
      why = wt.status === 'merged' ? `its branch ${wt.branch} was already merged and its copy removed` : `its copy (branch ${wt.branch}) was already removed`
      key = 'gone'
    } else {
      // No path in the text: the folder name below `.claude/worktrees` is the agent's own choice (review L3).
      if (cwd && orphanedAgentCopy(cwd)) {
        why = 'its working folder is no longer a git worktree'
        key = 'orphan'
      }
    }
    if (!why) return null
    this.tellRefusal(agentId, key, why, wt)
    return (
      `Refused by the harness: ${why}, so this is no longer your copy and a git command here would run against another checkout. ` +
      `Do not run commands or edit files. End your turn now and say in your report what is left to do; whoever delegated to you will re-delegate it.`
    )
  }

  private tellRefusal(agentId: string, key: string, why: string, wt: WorktreeInfo | undefined): void {
    const told = `${agentId}:${key}`
    if (this.refusalsTold.has(told)) return
    if (this.refusalsTold.size >= 500) this.refusalsTold.delete(this.refusalsTold.values().next().value!)
    this.refusalsTold.add(told)
    const name = this.nameOf(agentId)
    this.log('warn', `${name} ran again after ${why}; its tool calls are refused.`)
    const text =
      `Harness: ${name} ran again after ${why}. Its tool calls are refused so that nothing runs against another checkout, and anything new it does is not merged. ` +
      `If it still had work to do, delegate that again to a new report.`
    this.host.notify(text)
    const parentId = wt?.parentAgentId
    if (parentId && parentId !== ROOT_AGENT_ID) this.tellAgentSafe(parentId, text)
  }

  private tellAgentSafe(agentId: string, text: string): void {
    try {
      this.host.tellAgent?.(agentId, text)
    } catch {
      /* the orchestrator was told anyway */
    }
  }

  /** Where an agent's branch merges right now: its live parent's worktree, or the main checkout. */
  private async targetFor(info: WorktreeInfo): Promise<MergeTarget> {
    const parentId = info.mergeTarget === 'parent' ? info.parentAgentId : undefined
    const parent = parentId ? this.worktrees.get(parentId) : undefined
    if (!parentId || !parent || GONE.has(parent.status)) return { root: this.root }
    const located = await findWorktree(this.root, parentId)
    // A parent that is still running or waiting has a worktree by definition; a parent left pending
    // (conflict, held) only counts while git still knows its worktree.
    if (!located && parent.status !== 'active' && parent.status !== 'waiting-children') return { root: this.root }
    const path = located?.path ?? parent.path
    return { root: path, parent: { id: parentId, name: this.nameOf(parentId), branch: located?.branch ?? parent.branch, path } }
  }

  /** Call right after setting the agent to 'merging' (no await between), so agentResumed can call it off until git starts. */
  private integrate(agentId: string): Promise<void> {
    this.pendingGit.add(agentId)
    return this.counted(() => this.integrateNow(agentId), true)
  }

  private async integrateNow(agentId: string): Promise<void> {
    const located = await findWorktree(this.root, agentId)
    const info: WorktreeInfo = { ...this.worktrees.get(agentId)!, ...(located ?? {}), status: 'merging' }
    const target = await this.targetFor(info)
    const agent = this.host.agent(agentId)
    const name = agent?.name ?? agentId
    const brief = this.briefs.get(agentId) ?? agent?.activity ?? ''
    // The git layer can throw now (the cross-process repository lock: a timeout against another OrgAI process, an
    // unwritable owner file). Callers fire and forget, so a throw would leave the worktree 'merging' for good and its
    // parent waiting forever: settle it as a conflict the orchestrator can retry with the integrate tool.
    const result = await this.exclusive(target.root, async (): Promise<IntegrateResult | null> => {
      // Last look before git touches anything: resumed meanwhile (agentResumed took it off pendingGit and made it active), or
      // busy again (a new report, a background command): not finished after all, so nothing is merged or removed.
      if (!this.pendingGit.delete(agentId)) return null
      const busy = this.busyOf(agentId)
      if (busy) {
        const now = this.worktrees.get(agentId)
        if (now?.status === 'merging') this.set(agentId, { ...now, status: 'waiting-children' })
        this.log('info', `${name}: not merged yet, it still has work of its own going (${busy}).`)
        return null
      }
      return integrateWorktree(target.root, info, `${name}: ${brief}`.slice(0, 120), this.reviewGate(agentId, info, target.root), this.optionsFor(target))
    }).catch((e: unknown) => integrationFailure(info, e))
    // Called off: the agent is active or waiting again and its parent keeps waiting for it.
    if (!result) return
    this.set(agentId, result.info)
    const level = result.info.status === 'conflict' ? 'warn' : 'info'
    this.log(level, `${name}: ${result.message}`)
    if (result.refused) this.notifyRefused(name, result.info, result.message, target.parent)
    else if (target.parent) this.notifyNested(name, result.info, result.message, target.parent)
    else this.notifyMain(name, result.info, result.message)
    if (!target.parent && GONE.has(result.info.status)) await this.retarget(agentId)
    await this.settle(info.parentAgentId)
  }

  /** Project.mainBranch applies only to merges into the main checkout, never into a parent report's branch. */
  private optionsFor(target: MergeTarget): IntegrateOptions {
    const mainBranch = this.ctx.project.mainBranch?.trim()
    return {
      ...(target.parent || !mainBranch ? {} : { mainBranch }),
      ...(this.host.mayIntegrate ? { mayIntegrate: this.host.mayIntegrate } : {})
    }
  }

  /** The test gate refused a merge: say so plainly. The branch is not merged and the harness will not merge it behind the user's setting. */
  private notifyRefused(name: string, info: WorktreeInfo, message: string, parent?: MergeTarget['parent']): void {
    const into = parent ? ` into ${parent.name}'s branch ${parent.branch}` : ''
    this.host.notify(
      `Harness: ${name}'s report was NOT merged${into}. ${message} Its changes are not in the checkout; do not build on them and do not merge branch ${info.branch} yourself.`
    )
    if (parent) this.tellParent(parent, `Harness: your report ${name}'s branch ${info.branch} was NOT merged into your branch ${parent.branch}: the project's merge checks refused it. Its changes are not in your worktree; do not build on them. Say so in your own report.`)
  }

  /**
   * A nested report's parent hears what happened to its child's branch directly (it is the one building on it). Fixed
   * sentences with branch names only (as git lists them: a report can rename its branch, but a ref name holds no spaces or
   * control characters): integrateWorktree's message can carry git's output and file names chosen
   * by the child, which reach the orchestrator but never a lead as a harness note (review M1).
   */
  private tellParent(parent: NonNullable<MergeTarget['parent']>, text: string): void {
    this.tellAgentSafe(parent.id, text)
  }

  /** Messages for a report that merged (or not) into the main checkout. */
  private notifyMain(name: string, info: WorktreeInfo, message: string): void {
    if (info.status === 'held') {
      this.host.notify(
        `Harness: the user reviewed ${name}'s report and chose to hold it for later instead of merging. Its changes are NOT in the main checkout; ` +
          `they stay on branch ${info.branch} (worktree "${info.path}"). Do not build on them and do not merge the branch yourself; ` +
          `if you need them now, ask the user, or call ${INTEGRATE_TOOL}, which asks the user to review the branch again.`
      )
    } else if (info.status === 'removed' && info.changedFiles?.length) {
      this.host.notify(
        `Harness: the user reviewed ${name}'s report and discarded it. None of its changes were merged and its branch was deleted. Redo or reassign that work if it is still needed.`
      )
    } else if (info.status === 'merged') {
      this.host.notify(`Harness: ${name}'s report was merged into the main checkout. ${message} Verify the merged result before relying on it.`)
    } else if (info.status === 'conflict') {
      this.host.notify(
        `Harness: ${name}'s report could not be merged automatically. ${message} Integrate branch ${info.branch} yourself (git merge in the main checkout, resolve conflicts, then git worktree remove --force "${info.path}" and git branch -d ${info.branch}), or commit your own changes and call ${INTEGRATE_TOOL}.`
      )
    }
  }

  /**
   * Messages for a nested report that merged (or not) into its parent's worktree. A clean merge is
   * only logged: the parent verifies it and its own branch brings it to the main checkout.
   */
  private notifyNested(name: string, info: WorktreeInfo, message: string, parent: NonNullable<MergeTarget['parent']>): void {
    const later =
      `${parent.name}'s branch ${parent.branch} still merges into the main checkout when ${parent.name} finishes, without these changes; ` +
      `branch ${info.branch} then stays pending in the main checkout.`
    if (info.status === 'held') {
      this.host.notify(
        `Harness: the user reviewed ${name}'s report (spawned by ${parent.name}) and chose to hold it instead of merging it into ${parent.name}'s branch ${parent.branch}. ` +
          `Its changes stay on branch ${info.branch} (worktree "${info.path}"). ${later} Do not build on them; if they are needed, ask the user or call ${INTEGRATE_TOOL}.`
      )
      this.tellParent(parent, `Harness: the user held your report ${name}'s branch ${info.branch} instead of merging it into your branch ${parent.branch}. Its changes are NOT in your worktree; do not build on them. Say so in your own report.`)
    } else if (info.status === 'removed' && info.changedFiles?.length) {
      this.host.notify(
        `Harness: the user reviewed ${name}'s report (spawned by ${parent.name}) and discarded it. None of its changes reached ${parent.name}'s branch ${parent.branch}. Redo or reassign that work if it is still needed.`
      )
      this.tellParent(parent, `Harness: the user discarded your report ${name}'s changes; none of them reached your branch ${parent.branch}. Redo or reassign that work if it is still needed.`)
    } else if (info.status === 'conflict') {
      this.host.notify(
        `Harness: ${name}'s report (spawned by ${parent.name}) could not be merged into ${parent.name}'s worktree automatically. ${message} ` +
          `Child branch: ${info.branch} (worktree "${info.path}"). Parent branch: ${parent.branch} (worktree "${parent.path}"). ${later} ` +
          `After that, integrate ${info.branch} in the main checkout (git merge ${info.branch}, resolve conflicts, then git worktree remove --force <its worktree> and git branch -d ${info.branch}), or call ${INTEGRATE_TOOL}.`
      )
      this.tellParent(
        parent,
        `Harness: your report ${name}'s branch ${info.branch} could not be merged into your branch ${parent.branch} automatically. ` +
          `It was kept on its branch; its changes are NOT in your worktree. Either merge it yourself in your own worktree (git merge ${info.branch}, resolve the conflicts, commit) ` +
          `so they travel with your branch, or leave it and say in your report that ${info.branch} is still pending.`
      )
    }
  }

  /**
   * After a parent merged into the main checkout, children it left pending (conflict, held) now
   * target the main checkout; their worktrees were moved out of the parent's directory.
   */
  private async retarget(parentId: string): Promise<void> {
    for (const [childId, child] of this.childrenOf(parentId)) {
      if (UNSETTLED.has(child.status) || GONE.has(child.status)) continue
      const located = await findWorktree(this.root, childId)
      this.set(childId, { ...child, ...(located ?? {}), mergeTarget: 'main' })
    }
  }

  /** Retry from the orchestrator's integrate tool: find the agent that owns the branch, or integrate anonymously. */
  integratePending(wt: { path: string; branch: string }): Promise<string> {
    return this.counted(() => this.integratePendingNow(wt), true)
  }

  private async integratePendingNow(wt: { path: string; branch: string }): Promise<string> {
    const ownerId = [...this.worktrees].find(([, info]) => info.branch === wt.branch)?.[0]
    if (!ownerId) {
      const managed = this.ctx.integrateSpecialist?.(wt)
      if (managed) return managed
    }
    const tracked = ownerId ? this.worktrees.get(ownerId) : undefined
    // A branch this run did not make, while another run is working in the project: it may be that run's report at work.
    const other = tracked ? null : this.otherRunsLive()
    if (other) return `${wt.branch}: not merged from here (${other}, and this branch may be its work in progress). Merge it once that run has ended.`
    if (tracked && UNSETTLED.has(tracked.status)) {
      return `${wt.branch}: still in progress (${tracked.status}); the harness merges it when its report finishes.`
    }
    if (tracked?.status === 'held' && tracked.heldBy === 'delegation') {
      return `${wt.branch}: held by the harness because ${this.nameOf(ownerId!)} failed its required delegation; it is not merged. Re-delegate the work instead.`
    }
    const owner = ownerId ? this.host.agent(ownerId) : undefined
    const info: WorktreeInfo = {
      ...(tracked ?? {}),
      path: wt.path,
      branch: wt.branch,
      status: 'merging',
      changedFiles: tracked?.changedFiles
    }
    const target = await this.targetFor(info)
    const parentState = target.parent ? this.worktrees.get(target.parent.id)?.status : undefined
    if (parentState === 'merging' || parentState === 'review') {
      return `${wt.branch}: its parent ${target.parent!.name} is being merged right now; retry after that finishes.`
    }
    // A live SDK lock is released only for a copy of an agent this run tracks that has handed back (settled, and not active or
    // resumed): its SDK process is this harness's own child. Any other copy (a user's own Claude Code session, an orgai CLI on
    // another data folder) keeps a lock whose process may be alive; the merge still lands, only the removal is refused (review N2).
    const handedBack = !!tracked && !UNSETTLED.has(tracked.status) && (owner?.state === 'done' || owner?.state === 'error')
    const options: IntegrateOptions = { ...this.optionsFor(target), ...(handedBack ? {} : { respectLiveAgentLock: true }) }
    if (ownerId) this.set(ownerId, info)
    const name = owner?.name ?? (ownerId ? ownerId : undefined)
    const brief = ownerId ? this.briefs.get(ownerId) ?? owner?.activity ?? '' : wt.branch
    const result = await this.exclusive(target.root, () =>
      integrateWorktree(target.root, info, `${name ?? 'report'}: ${brief}`.slice(0, 120), this.reviewGate(ownerId ?? null, info, target.root), options)
    ).catch((e: unknown) => integrationFailure(info, e))
    if (ownerId) this.set(ownerId, result.info)
    this.log(result.info.status === 'conflict' ? 'warn' : 'info', `${name ?? wt.branch}: ${result.message}`)
    if (ownerId && !target.parent && GONE.has(result.info.status)) await this.retarget(ownerId)
    return `${wt.branch}: ${result.message}`
  }

  /**
   * With reviewMerges on, the gate integrateWorktree calls before merging: mark the worktree as
   * under review, show the diff to the user and wait for merge, discard or hold. `targetRoot` is
   * where the branch merges (the main checkout, or the parent's worktree for a nested report),
   * so the diff is against that checkout's HEAD.
   */
  reviewGate(
    agentId: string | null,
    info: WorktreeInfo,
    targetRoot: string = this.root
  ): ((changedFiles: string[], tip: string, stats?: ChangedFileStatFields) => Promise<GateDecision>) | undefined {
    const testCommand = testGateCommand(this.ctx.project)
    const missingCommand = testGateMissingCommand(this.ctx.project)
    if (!this.ctx.project.reviewMerges && !testCommand && !missingCommand) return undefined
    return async (changedFiles, tip, stats) => {
      // The per-file counts travel beside changedFiles on every state this gate sets.
      const setState = (status: 'review' | 'merging'): void => {
        if (agentId) this.set(agentId, { ...info, ...(stats ?? {}), status, changedFiles })
      }
      const owner = agentId ? this.host.agent(agentId) : undefined
      const ownerName = owner?.name ?? agentId ?? undefined
      // Tests are required but no command is set: an untested merge is not what the project asked for, so refuse it
      // (the copy is kept) before any card is shown.
      if (missingCommand) {
        this.log('info', `${ownerName ?? info.branch}: ${missingCommand}`)
        return { behavior: 'refuse', reason: 'tests', message: `Not merged: ${missingCommand} Branch ${info.branch} is kept as it is at ${info.path}.` }
      }
      // Without a review the tests run now (no card is waiting on them).
      if (!this.ctx.project.reviewMerges) {
        const gate = testCommand ? await this.runTests(agentId, ownerName ?? info.branch, info, testCommand, false, targetRoot, changedFiles, false) : undefined
        return gate?.refusal ?? { behavior: 'merge', ...(gate?.verify ? { verify: gate.verify } : {}), ...(gate?.carried ? { carried: gate.carried } : {}) }
      }
      // With reviewMerges the gate runs repository code, so it waits for the user's approval: the card shows tests
      // 'unknown' and the command runs only after "merge" is chosen.
      // The user approves one commit (`approved`, recorded before the card is made). The test command is repository code
      // and may commit to the branch: if the tip moved, the approval does not cover it, so the user is asked again about
      // the new tip (once), and only the approved commit is handed back to be merged (GateDecision.sha).
      let approved = tip
      let gateCarried: readonly string[] | undefined
      for (let round = 1; round <= MERGE_REVIEW_ROUNDS; round++) {
        const checks: NonNullable<MergeReview['checks']> = { tests: 'unknown', review: 'unknown' }
        setState('review')
        const diff = await diffWorktree(targetRoot, info.branch, approved)
        const into = targetRoot === this.root ? '' : ` into ${info.parentBranch ?? targetRoot}`
        this.log('info', `${ownerName ?? info.branch}: waiting for the user to review ${info.branch} before merging${into}.`)
        if (this.host.mayIntegrate?.() === false) return { behavior: 'hold' }
        const decision = await this.ctx.requestMergeReview({
          agentId: agentId ?? ROOT_AGENT_ID,
          agentName: ownerName ?? info.branch,
          branch: info.branch,
          path: info.path,
          changedFiles: diff.changedFiles.length ? diff.changedFiles : changedFiles,
          stat: diff.stat,
          patch: diff.patch,
          checks
        })
        if (this.host.mayIntegrate?.() === false) return { behavior: 'hold' }
        if (decision.behavior !== 'merge') return decision
        setState('merging')
        let verify: (() => Promise<string | undefined>) | undefined
        // The settings the merge carries from the user's git config: read where the root pin is read, before any test command
        // runs (runTests); with no test command no repository code runs here, so they are read now, after the approval.
        let carried: readonly string[] | undefined
        if (testCommand) {
          const gate = await this.runTests(agentId, ownerName ?? info.branch, info, testCommand, true, targetRoot, changedFiles, true, gateCarried)
          if (gate.refusal) return gate.refusal
          verify = gate.verify
          carried = gate.carried
          gateCarried = gate.carried
          if (gate.reask) {
            // Something other than OrgAI changed the project folder while the tests ran (the user, or the test command: git
            // cannot tell them apart). The user is asked once more, with the reason, before the merge lands in it as it is.
            this.log('warn', `${ownerName ?? info.branch}: the project folder changed while the tests ran; asking the user again.`)
            const again = await diffWorktree(targetRoot, info.branch, approved)
            setState('review')
            if (this.host.mayIntegrate?.() === false) return { behavior: 'hold' }
            const second = await this.ctx.requestMergeReview({
              agentId: agentId ?? ROOT_AGENT_ID,
              agentName: ownerName ?? info.branch,
              branch: info.branch,
              path: info.path,
              changedFiles: again.changedFiles.length ? again.changedFiles : changedFiles,
              stat: `${gate.reask.note}\n\n${again.stat}`,
              patch: again.patch,
              checks: { tests: 'passed', review: 'unknown' }
            })
            if (second.behavior !== 'merge') return second
            setState('merging')
            // The state the user just approved: the soft parts are read now, the config, hooks and attributes stay as they were.
            const seen = gate.reask.pin
            const fresh = await withRepoLock(targetRoot, () => pinRoot(targetRoot, { attrDirs: seen.attrDirs }))
            const confirmed: RootPin = { ...fresh, config: seen.config, attributes: seen.attributes, hooks: seen.hooks }
            verify = () => rootDrift(targetRoot, confirmed)
          }
        }
        if (!carried) carried = await withRepoLock(targetRoot, () => mergeCarriedConfigArgs(targetRoot))
        const now = await branchTip(targetRoot, info.branch)
        if (now === approved) return { behavior: 'merge', sha: approved, carried, ...(verify ? { verify } : {}) }
        this.log('warn', `${ownerName ?? info.branch}: branch ${info.branch} changed after the review (the tests may have committed to it).`)
        if (!now) break
        approved = now
      }
      return {
        behavior: 'refuse',
        reason: 'tests',
        message: `Not merged: branch ${info.branch} changed after it was reviewed, so the new commits were not approved. It is kept as it is at ${info.path}; check what changed, then call ${INTEGRATE_TOOL} again.`
      }
    }
  }

  /**
   * The test gate (Project.requireTestsPass + testCommand): run the command in the finished copy's directory before it is
   * merged. A pass returns its detail; a non-zero exit or a timeout returns the refusal integrateWorktree turns into a
   * kept copy (status 'conflict'), after a warn line in the run log. Runs outside every lock (tests can take minutes).
   * The command is repository code the agents edited, run by the user's choice (see testGate.ts). `afterApproval`: the
   * user already approved the merge on a card; the message and the log then say the approved merge was refused.
   */
  private async runTests(
    agentId: string | null,
    ownerName: string,
    info: WorktreeInfo,
    command: string,
    afterApproval: boolean,
    targetRoot: string,
    changedFiles: readonly string[],
    /** A review card is part of this merge, so the user can be asked once more when the project folder changed meanwhile. */
    canAsk: boolean,
    /** The carried git settings read before the gate's first test command (a later round reuses them). */
    firstCarried?: readonly string[]
  ): Promise<{ detail: string; refusal?: GateDecision; verify?: () => Promise<string | undefined>; reask?: { note: string; pin: RootPin }; carried: readonly string[] }> {
    this.log('info', `${ownerName}: running the project's tests in ${info.path} before merging ${info.branch}${afterApproval ? ' (the merge was approved)' : ''}.`)
    // The command is repository code run as the user: it can reach the checkout the merge lands in through the shared git
    // folder. That checkout is read before and after (rootPin.ts), under the repository lock so that a merge of OrgAI's own
    // is read whole. Config, hooks and untracked attributes that moved refuse the merge. HEAD, the index or tracked files that
    // moved only through merges OrgAI itself made meanwhile (a parallel report) are re-read and the merge goes on; moved by
    // anything else, the user is asked once more when a card is part of this merge, else the merge is refused. The merge step
    // reads it once more under the lock (GateDecision.verify) in case something changed it after the command ended.
    const attrDirs = attributeDirsOf(changedFiles)
    // The settings the merge carries from the user's own git config are read in the same locked reading, BEFORE the command: it
    // can rewrite the global config, so the merge uses this snapshot and reads no config of its own (worktrees.ts mergeInto).
    const { pin, carried: fresh } = await withRepoLock(targetRoot, async () => ({ pin: await pinRoot(targetRoot, { attrDirs }), carried: await mergeCarriedConfigArgs(targetRoot) }))
    // A later review round keeps the snapshot of the first one: the first test command may have rewritten the global config,
    // which the root pin does not cover. A fresh reading that differs from it refuses the merge before another command runs.
    const carried = firstCarried ?? fresh
    if (firstCarried && JSON.stringify(firstCarried) !== JSON.stringify(fresh)) {
      const message = `Not merged: your git settings (name, email or line endings) changed while the tests ran. Branch ${info.branch} is kept as it is at ${info.path}; check them, then call ${INTEGRATE_TOOL} again.`
      this.log('warn', `${ownerName}: ${message}`)
      return { detail: '', carried, refusal: { behavior: 'refuse', reason: 'tests', message } }
    }
    if (this.host.mayIntegrate?.() === false) return { detail: '', carried, refusal: { behavior: 'hold' } }
    const result = await runTestGate(command, info.path)
    if (this.host.mayIntegrate?.() === false) return { detail: '', carried, refusal: { behavior: 'hold' } }
    const verdict = await withRepoLock(targetRoot, () => rootVerdict(targetRoot, pin))
    if (verdict.kind === 'hard' || (verdict.kind === 'folder' && !(canAsk && result.outcome === 'passed'))) {
      const drift = pinDriftMessage(verdict.labels, targetRoot)
      this.log('warn', `${ownerName}: ${drift}`)
      return {
        detail: result.detail,
        carried,
        refusal: { behavior: 'refuse', reason: 'tests', message: `${drift} Branch ${info.branch} is kept as it is at ${info.path}.` }
      }
    }
    if (verdict.kind === 'folder') {
      this.log('info', `${ownerName}: tests passed before merging ${info.branch}.`)
      return { detail: result.detail, carried, reask: { note: await folderChangeNote(targetRoot, verdict.was, verdict.pin), pin: verdict.pin } }
    }
    const current = verdict.pin
    if (agentId && this.host.verifiedFailure) this.host.verifiedFailure(agentId, failedVerification(result))
    if (verdict.kind === 'orgai') this.log('info', `${ownerName}: another merge into ${targetRoot} happened while the tests ran; the merge continues on top of it.`)
    if (result.outcome === 'passed') {
      this.log('info', `${ownerName}: tests passed before merging ${info.branch}.`)
      return { detail: result.detail, carried, ...(pin ? { verify: () => rootDrift(targetRoot, current) } : {}) }
    }
    const why = result.outcome === 'timeout' ? 'the tests timed out' : result.exitCode === null ? 'the tests could not complete' : `the tests failed (exit code ${result.exitCode})`
    const message =
      `Not merged: ${why}${afterApproval ? ' after the user approved the merge' : ''}, and this project requires its tests to pass first. Branch ${info.branch} is kept as it is at ${info.path}. ` +
      `Fix what the tests report there, then call ${INTEGRATE_TOOL} again.`
    // The refusal itself is logged at warn by the caller once integrateWorktree has answered.
    this.log('info', `${ownerName}: test output (end):\n${result.detail}`)
    return { detail: result.detail, carried, refusal: { behavior: 'refuse', reason: 'tests', message } }
  }

  /**
   * Report branches left by earlier runs (conflicts, crashes) must not be forgotten: commit any
   * uncommitted work so it is safe, then tell the orchestrator they exist. Returns that message.
   */
  async reconcileLeftovers(): Promise<string | null> {
    // Another run is working in this project: a branch found here may be its report at work, not a leftover.
    const other = this.otherRunsLive()
    if (other) {
      this.log('info', `Report branches already in this repository are left alone: ${other}.`)
      return null
    }
    const pending = await inspectPending(this.root)
    if (!pending.length) return null
    const lines: string[] = []
    for (const wt of pending) {
      let note = ''
      if (wt.exists && wt.uncommittedFiles > 0) {
        const c = await commitLeftovers(wt.path, 'OrgAI: uncommitted work left by an earlier run').catch(
          (e: unknown): { committed: boolean; error?: string } => ({ committed: false, error: errorText(e) })
        )
        note = c.committed ? ' (uncommitted work was just committed to keep it safe)' : c.error ? ` (could not commit leftovers: ${c.error})` : ''
      }
      const files = wt.changedFiles.length ? `, touches ${wt.changedFiles.slice(0, 8).join(', ')}${wt.changedFiles.length > 8 ? ', …' : ''}` : ''
      lines.push(`- ${wt.branch}: ${wt.commitsAhead} commit(s) ahead${files}${wt.lastSubject ? `, last: "${wt.lastSubject}"` : ''}${note}`)
      this.log('warn', `Leftover report branch from an earlier run: ${wt.branch}${note}`)
    }
    return (
      `Harness: ${pending.length} report branch${pending.length === 1 ? '' : 'es'} from earlier runs ${pending.length === 1 ? 'is' : 'are'} still waiting in this repository:\n${lines.join('\n')}\n` +
      `Before new work, decide what to do with them: inspect with git log and git diff, then call ${INTEGRATE_TOOL} to merge the ones worth keeping, or tell the user which ones you recommend discarding. The user can also handle them from the project's maintenance panel.`
    )
  }
}

/** An unknown nonzero exit may be infrastructure. Require a concrete assertion from the host-run check. */
function failedVerification(result: TestGateResult): boolean {
  if (result.outcome !== 'failed' || result.exitCode !== 1) return false
  const output = result.detail.slice(-TEST_GATE_DETAIL_CHARS)
  const cause = classifyFailure(output)
  if (cause !== 'reasoning' && cause !== 'unknown') return false
  if (/\b(?:missing (?:required )?(?:inputs?|sources?|data|configuration|credentials?)|econnrefused|enotfound|connection refused|service unavailable)\b/i.test(output)) return false
  return /^[ \t]*(?:E +)?AssertionError(?: \[ERR_ASSERTION\])?:[ \t]+\S/m.test(output) ||
    /^[ \t]*Expected:[ \t]+\S[^\r\n]*\r?\n[ \t]*(?:Received|Actual):[ \t]+\S/m.test(output)
}
