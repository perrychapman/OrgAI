/**
 * Bridged reports (multi-provider org charts, phase 1). A bridged role runs on another connection or adapter than the
 * run's root, so it cannot share the root's process. `BridgedSessions` (one per ActiveRun) starts such a role as a CHILD
 * RuntimeSession on its own adapter and RunConnection, shows its agents in the parent run as ordinary agent.upsert
 * events and resolves `spawn` with the child root's final text.
 *
 * Id scheme: the child's root becomes a fresh `ag_...` agent under the delegating agent; every other child agent id is
 * `${rootId}:${childId}` (handle prefixed `${handle}.`). Cards raised by the child go through the parent's hooks with
 * the agent ids remapped, so they sit in the parent's pending maps.
 *
 * Completion: the child root's turn ended (run.status 'idle') and the session's settlement says rootIdle && quiescent
 * (a session without settlement() counts as settled). Never rejects for a child failure: `ok: false` with a text.
 * Nothing here logs or forwards a RunConnection; secret values of every RunConnection of the run are redacted from the
 * events and display texts the wrapper forwards (transcript, partials, messages, logs, agents; card summary, question,
 * option descriptions and reasons). Card fields decisions depend on (tool input, rules, option labels, MCP specs) are
 * forwarded exactly.
 */
import type { AgentInstance, BridgedRoleChoice, ConnectionId, ModelTier, PermissionMode, ProviderId, Project, Role, RunEvent, RunSummary, TranscriptEntry } from '@shared/types'
import { canNarrowPermissionMode, overlaidByAcceptEdits } from './runOverrides'
import { BRIDGE_RESULT_MAX_CHARS, PERMISSION_MODE_OPTIONS } from '@shared/types'
import { effectiveSubagentLimits, effortOptionsFor, isolateWritersOn, newId, staffingGoalOf } from '@shared/defaults'
import { recordStaffing, resolveStaffing, roleModelTier, staffingAssignment } from './staffing'
import { obligationsFor } from './delegation'
import { canWrite } from './prompts'
import { isGitRepo } from './worktrees'
import { createAgentWorktree } from './codexAgents'
import { WorktreeIntegrator } from './integration'
import { StopUnconfirmed } from './recoveryPolicy'
import type { SpecialistReservation } from './sessionLoopApi'
import { HandleNamer, spawnHandle } from './network'
import { settleAgent, isLiveAgent, type RunOutcome } from './activity'
import { spawnAllowanceAfter, spawnCapRefusal } from './spawnCaps'
import {
  ROOT_AGENT_ID,
  type BridgeSpawnInput,
  type BridgeSpawnResult,
  type BridgedRole,
  type KnowledgeCaller,
  type RunConnection,
  type RuntimeAdapter,
  type RuntimeContext,
  type RuntimeSession
} from './types'

/** How long stopAll waits for one child's session to end. */
export const BRIDGE_STOP_TIMEOUT_MS = 5000
/** Re-check interval while a child's root is idle but its session is not quiescent yet. */
export const BRIDGE_POLL_MS = 500

export interface BridgedSessionsDeps {
  /** Proxy cost whose provider report ID has not been resolved yet. */
  pendingCost?(id:string, connection:RunConnection['connection'], event:Extract<RunEvent,{type:'run.cost'}>):void
  adapters: Partial<Record<ProviderId, RuntimeAdapter>>
  /** The run's own RuntimeContext, read at call time (roles, project and hooks may change during the run). */
  parent: () => RuntimeContext
  /** The run's bridged roles (AdapterChoice.bridged). */
  bridged: readonly BridgedRoleChoice[]
  /** RunConnection per `${connection}|${adapter}` (bridgeKey). Holds secrets: never emitted or logged. */
  connections: ReadonlyMap<string, RunConnection>
  /** Every RunConnection of the run that is not in `connections` (the root's), for redaction only. */
  extraConnections?: readonly RunConnection[]
  /** The run's own emit path; bridged events are routed through it with the remapped ids. */
  emit: (e: RunEvent) => void
  /** The run's agents right now (native and bridged). */
  agents: () => AgentInstance[]
  specialistEnding?: (agentId: string) => void
  connectionName: (id: ConnectionId) => string
  log?: { info(m: string): void; warn(m: string): void }
  /**
   * The run's spending cap as RunManager enforces it now, read live: the limit (the per-run cap, else the project's, an exec or
   * conversation budget less what its chain already spent) and what the whole run has spent, known costs only, bridged agents
   * included. Missing (or returning undefined) = the run has no cap. A bridged child is only started with something left and
   * its own session cap is what is left of the limit, never a full copy.
   */
  budget?: () => { limitUsd: number; spentUsd: number } | undefined
}

/** A positive stand-in for "nothing left" as a child's session cap: Project.maxBudgetUsd <= 0 reads as "no cap" everywhere. */
export const BRIDGE_NO_BUDGET_LEFT_USD = 1e-6

/** Key of a RunConnection in BridgedSessionsDeps.connections. */
export const bridgeKey = (connection: ConnectionId, adapter: ProviderId): string => `${connection}|${adapter}`

interface LocalDispatch {
  connection: RunConnection
  planGuard?: () => boolean
}

interface Child {
  publicBrief?: string
  specialist?: boolean
  began?: boolean
  integrating?: boolean
  reported?: boolean
  integration?: WorktreeIntegrator
  workspace?: Promise<void>
  completion?: Promise<void>
  cancelled?: boolean
  stopFailed?: boolean
  /** Private callback for this ticket, even before beginAssignment. */
  unconfirmedStop?: () => void
  /** A specialist may still accrue charges after a stop request. Only the
   * adapter's finished signal releases this slot and resolves its report. */
  afterStop?: () => void
  closed?: boolean
  agentId: string
  handle: string
  role: Role
  choice: BridgedRoleChoice
  parentAgentId: string
  /** Latest remapped agents of this child, by remapped id. */
  agents: Map<string, AgentInstance>
  session?: RuntimeSession
  idle: boolean
  lastText: string
  done: boolean
  poll?: ReturnType<typeof setTimeout>
  resolve: (r: BridgeSpawnResult) => void
  stopped?: Promise<void>
  /** The adapter.start call while it is pending (never rejects). */
  opening?: Promise<void>
  /** The permission mode the child session started in (its ctx.project snapshot). Unknown = counted as wider. */
  startMode?: PermissionMode
  /** The child's adapter applied an "accept edits" grant to the child session (its own acceptEditsGranted hook). */
  acceptEditsGranted?: true
  /** The child's adapter's reader of its approved-but-not-started spawns (RuntimeContext.spawnCapPending). */
  pending?: () => readonly (string | undefined)[]
}

const slim = (a: AgentInstance): Pick<AgentInstance, 'id' | 'state' | 'roleId'> => ({ id: a.id, state: a.state, roleId: a.roleId })

/** Env names whose values are always secrets, whatever characters they have. */
const SECRET_ENV_NAME = /KEY|TOKEN|SECRET|PASSWORD|AUTH|CREDENTIAL/i
const MIN_SECRET_CHARS = 8

/**
 * The secret values of RunConnections. RunConnection.apiKey is always a secret, and so is every env value whose NAME looks
 * like one (with or without / and \). Other env values count unless they parse as http(s) URLs; a URL's userinfo
 * (user:pass) is a secret. Header-like values also add the part after "Bearer " and after "name:". Longest first.
 */
export function connectionSecrets(list: Iterable<RunConnection>): string[] {
  const out = new Set<string>()
  const add = (s: string | undefined): void => {
    if (typeof s === 'string' && s.length >= MIN_SECRET_CHARS) out.add(s)
  }
  const addValue = (v: string): void => {
    add(v)
    const bearer = /^\s*bearer\s+(.+)$/i.exec(v)
    if (bearer) add(bearer[1]!.trim())
    const named = /^\s*[A-Za-z][\w-]*\s*:\s*(.+)$/.exec(v)
    if (named) {
      add(named[1]!.trim())
      const inner = /^bearer\s+(.+)$/i.exec(named[1]!.trim())
      if (inner) add(inner[1]!.trim())
    }
  }
  const addUserinfo = (v: string): boolean => {
    let u: URL
    try {
      u = new URL(v)
    } catch {
      return false
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    if (u.username || u.password) {
      let user = u.username
      let pass = u.password
      try {
        user = decodeURIComponent(user)
        pass = decodeURIComponent(pass)
      } catch {
        // keep the raw spelling
      }
      add(pass)
      add(u.password)
      add(user && pass ? `${user}:${pass}` : user)
      add(u.username && u.password ? `${u.username}:${u.password}` : u.username)
    }
    return true
  }
  for (const c of list) {
    add(c.apiKey)
    for (const [k, v] of Object.entries(c.env ?? {})) {
      if (typeof v !== 'string') continue
      if (SECRET_ENV_NAME.test(k)) {
        addValue(v)
        addUserinfo(v)
        continue
      }
      if (addUserinfo(v)) continue
      // Routing names (not secret-named) are not secrets; secret-named ones were handled above.
      if (/^(CODEX_HOME|.*_MODEL|.*_REGION|.*_ORG(ANIZATION)?(_ID)?)$/i.test(k)) continue
      addValue(v)
    }
  }
  return [...out].sort((a, b) => b.length - a.length)
}

/** Replace every secret in a string. */
export function redactText(text: string, secrets: readonly string[]): string {
  if (typeof text !== 'string') return text
  let out = text
  for (const s of secrets) if (s && out.includes(s)) out = out.split(s).join('[redacted]')
  return out
}

function redactDeep<T>(v: T, secrets: readonly string[]): T {
  if (!secrets.length) return v
  if (typeof v === 'string') return redactText(v, secrets) as T
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, secrets)) as T
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = redactDeep(x, secrets)
    return o as T
  }
  return v
}

const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Cut `text` to `max` characters, ending in a "[cut]" note when it was longer. */
export function cutResult(text: string, max = BRIDGE_RESULT_MAX_CHARS): string {
  if (text.length <= max) return text
  const note = '\n[cut]'
  return text.slice(0, Math.max(0, max - note.length)) + note
}

export class BridgedSessions {
  private children = new Map<string, Child>()
  /** The run's own adapter's reader of its approved-but-not-started spawns (spawnCapPending on the run's context). */
  private rootPending?: () => readonly (string | undefined)[]

  constructor(private deps: BridgedSessionsDeps) {}

  activeCount(): number {
    let n = 0
    for (const c of this.children.values()) if (!c.done || c.afterStop || c.integrating) n++
    return n
  }

  /**
   * Live children whose session runs wider than `mode` (a bridged child keeps the mode it started in plus any "accept
   * edits" grant its own adapter applied; it never takes a runs:setPermissionMode change). A child whose start mode is
   * unknown counts. RunManager.setPermissionMode adds this to reportsUnchanged on a narrowing.
   */
  liveWiderThan(mode: PermissionMode): number {
    let n = 0
    for (const c of this.children.values()) {
      if (c.done && !c.afterStop) continue
      const wider = c.startMode === undefined || (c.startMode !== mode && canNarrowPermissionMode(c.startMode, mode))
      if (wider || (c.acceptEditsGranted && overlaidByAcceptEdits(mode))) n++
    }
    return n
  }

  hasActive(): boolean {
    return this.activeCount() > 0
  }

  ownsSpecialist(id: string): boolean {
    return this.children.get(id)?.specialist === true
  }

  /** The name is reserved before git creates the checkout. A retry from
   * the lead must also see a waiting review, a held worker or a failed start. */
  integrateSpecialist(wt: { branch: string; path: string }): Promise<string> | undefined {
    const child = [...this.children.values()].find(c => c.specialist &&
      (wt.branch === 'worktree-agent-' + c.agentId || c.integration?.worktreeOf(c.agentId)?.path === wt.path))
    if (!child) return
    const owned = child.integration?.worktreeOf(child.agentId)
    if (!child.done || child.afterStop || child.integrating || !owned || owned.branch !== wt.branch || owned.path !== wt.path)
      return Promise.resolve(`${wt.branch}: still owned by a specialist. Wait for the handoff.`)
    if (!child.reported || child.cancelled)
      return Promise.resolve(`${wt.branch}: held after an incomplete assignment. Inspect the saved work before integrating it.`)
    return child.integration!.integratePending(wt)
  }

  async guideSpecialist(id: string, text: string, current: () => boolean): Promise<void> {
    const child = this.children.get(id)
    if (!child?.specialist || !child.session) throw new Error('The worker is unavailable.')
    const check = () => {
      if (!current() || !child.began || child.done || child.cancelled || child.idle || !child.session)
        throw new Error('This worker is no longer running.')
    }
    check()
    await child.session.send(text, undefined, check)
  }

  async stopSpecialist(id: string): Promise<boolean> {
    const child = this.children.get(id)
    if (!child?.specialist || (child.done && !child.integrating && !child.afterStop)) return false
    child.cancelled = true
    if (child.stopFailed && child.session) {
      child.stopped = this.stopChild(child, child.session)
    } else this.finish(child, false, 'Stopped by the user.', 'stopped')
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        (async () => {
          await child.workspace
          await child.opening
          await child.stopped
          await child.completion
        })(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new StopUnconfirmed()), BRIDGE_STOP_TIMEOUT_MS) })
      ])
      if (child.afterStop) throw new StopUnconfirmed()
      return true
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /** The run's own adapter hands over how it lists its approved-but-not-started spawns (the run context's spawnCapPending). */
  registerRootPending(read: () => readonly (string | undefined)[]): void {
    this.rootPending = read
  }

  private readPending(fn: (() => readonly (string | undefined)[]) | undefined): (string | undefined)[] {
    try {
      return fn ? [...fn()] : []
    } catch {
      // a reader that fails shows nothing
      return []
    }
  }

  /**
   * Spawns approved but not started yet in the sessions other than `forChildId`'s own: the run's own session seen from a child
   * (never when `forChildId` is undefined: the run's adapter counts its own list itself) and every live child's seen from
   * anywhere else.
   */
  private pendingOthers(forChildId?: string): (string | undefined)[] {
    const out: (string | undefined)[] = forChildId !== undefined ? this.readPending(this.rootPending) : []
    for (const c of this.children.values()) if (!c.done && c.agentId !== forChildId) out.push(...this.readPending(c.pending))
    return out
  }

  /** What the whole run has left under its cap, or undefined without a cap. */
  private budgetLeft(): number | undefined {
    const b = this.deps.budget?.()
    return b ? b.limitUsd - b.spentUsd : undefined
  }

  /** The known cost of this child's agents in the run's record (priced by RunManager). */
  private childSpentUsd(child: Child): number {
    const mine = new Set(child.agents.keys())
    let usd = 0
    for (const a of this.deps.agents()) {
      const c = mine.has(a.id) ? a.usage?.costUsd : undefined
      if (typeof c === 'number' && Number.isFinite(c) && c > 0) usd += c
    }
    return usd
  }

  /** The bridged roles as RuntimeContext.bridge.roles() lists them (roles that no longer exist in the chart are skipped). */
  roles(): BridgedRole[] {
    const roles = this.deps.parent().roles
    const out: BridgedRole[] = []
    for (const b of this.deps.bridged) {
      const r = roles.find((x) => x.id === b.roleId)
      if (!r) continue
      out.push({ roleId: r.id, slug: r.slug, name: r.name, connection: b.connection, connectionName: this.deps.connectionName(b.connection), adapter: b.adapter })
    }
    return out
  }

  /**
   * The agents the spawn caps must count that the asking session's own adapter does not hold (RuntimeContext.spawnCapAgents),
   * read live from the children and the run's record at every call.
   * - The run's own session (`forChild` undefined): every bridged child's agents, root of each included, ended ones too.
   * - A bridged child: the run's native agents (record entries that are not a child's, ids prefixed `run:` so they never meet
   *   the child's own ids), every other child's agents and this child's own root. Its own descendants are not here: its
   *   adapter counts them itself.
   */
  spawnCapAgents(forChildId?: string): Pick<AgentInstance, 'id' | 'state' | 'roleId'>[] {
    const forChild = forChildId === undefined ? undefined : this.children.get(forChildId)
    const bridged = new Map<string, Child>()
    for (const c of this.children.values()) for (const id of c.agents.keys()) bridged.set(id, c)
    // Approved-but-not-started spawns of the other sessions count as agents about to exist (ids that cannot meet a real one).
    const pendingEntries = (): Pick<AgentInstance, 'id' | 'state' | 'roleId'>[] =>
      this.pendingOthers(forChildId).map((roleId, i) => ({ id: `pending:${i}`, state: 'thinking' as const, roleId: roleId ?? null }))
    if (!forChild) return [...[...bridged.keys()].map((id) => slim(bridged.get(id)!.agents.get(id)!)), ...pendingEntries()]
    const out: Pick<AgentInstance, 'id' | 'state' | 'roleId'>[] = []
    for (const a of this.deps.agents()) {
      if (a.id === ROOT_AGENT_ID || bridged.has(a.id)) continue
      out.push({ ...slim(a), id: `run:${a.id}` })
    }
    for (const [id, c] of bridged) {
      if (c === forChild && id !== forChild.agentId) continue
      out.push(slim(c.agents.get(id)!))
    }
    out.push(...pendingEntries())
    return out
  }

  private secrets(): string[] {
    return connectionSecrets([...this.deps.connections.values(), ...(this.deps.extraConnections ?? [])])
  }

  // ---------- spawn ----------

  async spawn(input: BridgeSpawnInput): Promise<BridgeSpawnResult> {
    return this.launch(input)
  }

  /** The private automatic launcher may give a Claude specialist its own
   * query on the lead's exact connection. Ordinary delegate_agent calls
   * cannot choose a different adapter or opt into this path. */
  async dispatchSpecialist(input: BridgeSpawnInput, connection: RunConnection, planGuard?: () => boolean): Promise<BridgeSpawnResult> {
    if (input.parentAgentId !== ROOT_AGENT_ID || connection.adapter !== 'claude' ||
        !/^\s*@specialist\b/i.test(input.brief)) throw new Error('Invalid specialist dispatch.')
    return this.launch(input, { connection, planGuard })
  }

  private async launch(input: BridgeSpawnInput, local?: LocalDispatch): Promise<BridgeSpawnResult> {
    const parent = this.deps.parent()
    const marker = /^\s*@specialist\b/i.test(input.brief)
    const target = parent.roles.find(r => r.id === input.role.trim() || r.slug === input.role.trim())
    if (marker && (!parent.sessionLoop || !target)) throw new Error('Session specialists are unavailable for this role.')
    const specialist = target && parent.sessionLoop?.reserve({
      roleId: target.id, parentId: input.parentAgentId ?? '', brief: input.brief
    })
    if (!specialist) {
      if (local || marker) throw new Error('This specialist could not be reserved.')
      return this.spawnChecked(input)
    }
    try {
      return await this.spawnChecked({
        ...input, role: target!.id, brief: specialist.brief, description: specialist.name, name: specialist.handle,
        tier: specialist.tier, effort: specialist.effort
      }, undefined, specialist, local)
    } finally {
      // A child that was refused or stopped before its first turn has no
      // recorded attempt. A committed ticket ignores a late cancellation.
      specialist.cancel()
    }
  }

  private async spawnChecked(input: BridgeSpawnInput, approved?: {roleId:string;parentId:string;guidance?:string;current?:()=>boolean}, specialist?: SpecialistReservation, local?: LocalDispatch): Promise<BridgeSpawnResult> {
    // Do I/O before taking any agent, budget, role or capacity snapshot.
    // The final authorization through children.set must stay synchronous.
    if (specialist?.verifyEvidence && (approved || !this.deps.parent().prepareAssignment) &&
        !await specialist.verifyEvidence()) throw new Error('Project evidence changed before dispatch. Reassess the assignment.')
    if (approved?.current?.() === false) throw new Error('This assignment ended before dispatch.')
    const parent = this.deps.parent()
    if (specialist && !specialist.current()) throw new Error('This specialist is no longer ready for delegation.')
    const want = String(input.role ?? '').trim()
    const foreign = this.deps.bridged.find((b) => {
      const r = parent.roles.find((x) => x.id === b.roleId)
      return !!r && (r.id === want || r.slug === want)
    })
    const choice = foreign ?? (local && { roleId: want, connection: local.connection.connection, adapter: local.connection.adapter })
    const role = choice ? parent.roles.find((x) => x.id === choice.roleId) : undefined
    if (!choice || !role) throw new Error(`${want || 'That role'} does not run on another connection.`)
    if (specialist && (obligationsFor(parent.roles, parent.run.overrides?.strictDelegation === true)[role.id]?.length ?? 0) > 0)
      throw new Error('This profile must delegate. Start it normally or select an authorized leaf profile.')
    const conn = foreign ? this.deps.connections.get(bridgeKey(choice.connection, choice.adapter)) : local?.connection
    const adapter = this.deps.adapters[choice.adapter]
    if (!conn || !adapter) throw new Error(`${role.name} cannot start: no runtime for ${this.deps.connectionName(choice.connection)}.`)

    const agents = this.deps.agents()
    const rootRole = parent.roles.find((r) => r.reportsTo === null)
    const parentAgent = input.parentAgentId ? agents.find((a) => a.id === input.parentAgentId) : undefined
    // A caller's role: the live roster, then roles a mid-run org change removed (their running agents keep the rights
    // they started with; RuntimeContext.retiredRoles), never silently the root's.
    const roleOf = (id: string): Role | undefined => parent.roles.find((r) => r.id === id) ?? parent.retiredRoles?.().find((r) => r.id === id)
    if (!input.parentAgentId && !input.parentRoleId) {
      // Unknown caller: it counts as the root only while no non-root agent that may delegate is live.
      const anyLiveSpawner = agents.some((a) => {
        if (a.id === ROOT_AGENT_ID || !isLiveAgent(a)) return false
        const r = a.roleId ? roleOf(a.roleId) : undefined
        return !!r?.canSpawn
      })
      if (anyLiveSpawner) throw new Error('OrgAI could not tell which agent called delegate_agent; call it again when your reports are done.')
    }
    // A named caller that cannot be resolved is refused, not treated as the root.
    let callerRole: Role | undefined
    if (input.parentRoleId) callerRole = roleOf(input.parentRoleId)
    else if (input.parentAgentId) callerRole = input.parentAgentId === ROOT_AGENT_ID ? rootRole : parentAgent?.roleId ? roleOf(parentAgent.roleId) : undefined
    else callerRole = rootRole
    if (!callerRole && (input.parentRoleId || input.parentAgentId)) throw new Error('OrgAI could not tell which role called delegate_agent, so the delegation was refused.')
    if (!callerRole || !callerRole.canSpawn || !callerRole.spawnable.includes(role.id)) {
      throw new Error(`Role ${callerRole?.name ?? 'unknown'} may not delegate to ${role.name}.`)
    }
    const limits = effectiveSubagentLimits({ ...parent.project, roles: parent.roles })
    const parentAgentId = parentAgent?.id ?? ROOT_AGENT_ID
    if (input.parentAgentId && input.parentAgentId !== ROOT_AGENT_ID &&
        (!parentAgent || !isLiveAgent(parentAgent) || parent.callerCurrent?.(input.parentAgentId) === false)) {
      throw new Error('The delegating agent has stopped.')
    }
    if (parent.prepareAssignment && input.parentRoleId && input.parentRoleId !== rootRole?.id &&
        (!parentAgent || parentAgent.roleId !== input.parentRoleId)) throw new Error('Cannot identify the delegating agent.')
    const byId = new Map(agents.map((a) => [a.id, a]))
    let depth = 0
    for (let cur: AgentInstance | undefined = byId.get(parentAgentId), guard = 0; cur && cur.id !== ROOT_AGENT_ID && guard < 50; guard++) {
      depth++
      cur = cur.parentId ? byId.get(cur.parentId) : undefined
    }
    if (depth + 1 > limits.depth) throw new Error(`Delegating to ${role.name} would nest reports ${depth + 1} deep; the limit is ${limits.depth}.`)
    const live = agents.filter((a) => a.id !== ROOT_AGENT_ID && isLiveAgent(a)).length
    if (live >= limits.concurrency) throw new Error(`${live} reports are already working; the limit is ${limits.concurrency}. Wait for one to finish.`)
    // Plan first with approval: nothing is delegated before the user approved the plan (read live from the parent context).
    const planRefused = parent.planSpawnRefusal?.()
    if (planRefused) throw new Error(planRefused)
    // UI overhaul spawn caps (Role.maxConcurrent, Project.maxAgentsPerRun): the same decision the adapters make, over the
    // run's whole record (root session and every bridged child, ended agents included, the root excluded), read live from
    // the parent context. A child this class started that the record does not show yet counts as pending, so parallel
    // delegate calls cannot all pass under a cap.
    const known = new Set(agents.map((a) => a.id))
    const pending: (string | undefined)[] = [...this.children.values()].filter((c) => !c.done && !known.has(c.agentId)).map((c) => c.role.id)
    // Spawns the run's own adapter (or a live child) approved that have no agent yet count too (spawnCapPending): a delegation
    // in that window cannot pass maxAgentsPerRun or Role.maxConcurrent.
    pending.push(...this.readPending(this.rootPending), ...this.pendingOthers(undefined))
    if (live + pending.length >= limits.concurrency) throw new Error('All report slots are occupied or reserved.')
    const capped = spawnCapRefusal({ project: parent.project, roles: parent.roles, roleId: role.id, agents, pending })
    if (capped) throw new Error(capped)
    // The run's spending cap: with nothing left nothing starts (the known cost of every agent of the run, bridged ones included).
    const left = this.budgetLeft()
    if (left !== undefined && left <= 0) throw new Error(`This run has used all of its spending limit, so ${role.name} was not started. Do the remaining work yourself, or tell the user the limit was reached.`)
    // Run the complete authorization and capacity checks on both sides of the user's decision.
    if (approved && (approved.roleId !== role.id || approved.parentId !== parentAgentId)) throw new Error('Assignment changed during approval.')
    if (!approved && parent.prepareAssignment) {
      const lease = await parent.prepareAssignment({ roleId:role.id, brief:input.brief, parentId:parentAgentId })
      try {
        if (lease.denial) throw new Error(lease.denial)
        const result = await this.spawnChecked(input, {roleId:role.id,parentId:parentAgentId,guidance:lease.guidance,current:lease.current}, specialist, local)
        lease.release(result.agentId)
        return result
      } finally { lease.release() }
    }

    const namer = new HandleNamer()
    const taken = new Set<string>()
    for (const a of agents) {
      if (a.handle) {
        namer.reserve(a.handle)
        taken.add(a.handle.toLowerCase())
      }
    }
    const requested = typeof input.name === 'string' && input.name.trim() && !taken.has(input.name.trim().toLowerCase()) ? input.name : undefined
    const { handle } = spawnHandle(namer, role.slug, requested)
    const agentId = newId('ag')

    // The child's own adapter reads limits from its project and chart: hand it what is left of the run's budget.
    const childDepthBudget = limits.depth - (depth + 1)
    // The UI overhaul caps (Project.maxAgentsPerRun, Role.maxConcurrent) are NOT handed down as a snapshot of what is left:
    // the child's adapter holds them in full and counts the whole run at every spawn through ctx.spawnCapAgents (the run's
    // native agents, the other children and its own root, live), so an agent started later anywhere in the run is counted.
    // Only a run with nothing left at all (no total left once this child is counted) hides the child's spawn roles, as a
    // total never frees up.
    const allowance = spawnAllowanceAfter({ project: parent.project, roles: parent.roles, roleId: role.id, agents, pending })
    const childLimits = {
      depth: Math.max(1, childDepthBudget),
      concurrency: Math.max(1, limits.concurrency - live - 1)
    }
    const guard = !foreign && local?.planGuard?.() === true
    const exactModel = specialist?.exactModel
    const selected = exactModel && input.tier ? { ...conn, tierModels: { ...conn.tierModels, [input.tier]: exactModel } } : conn
    const resolved = this.resolveAssignment(role, choice, selected, input, parent, guard)
    const staffed = (resolved.overrides || (exactModel && exactModel === resolved.model)) && (specialist || input.tier || input.effort || staffingGoalOf(parent.project, parent.staffingGoal) === 'cost')
      ? { ...role,
        ...((resolved.tierChanged || exactModel === resolved.model) && resolved.model ? { model: resolved.model } : {}),
        ...(resolved.tierChanged && resolved.tier ? { tier: resolved.tier } : {}),
        ...(resolved.effortChanged && resolved.effort ? { effort: resolved.effort } : {}) }
      : role
    const inherited = !foreign && !!local && staffed.model === 'inherit'
    const liveModel = () => parent.specialistRootModel?.() ?? parent.run.modelSelection?.model ?? rootRole?.model
    const effective = inherited ? liveModel() : staffed.model
    if (inherited && (!effective || effective === 'inherit')) throw new Error('Could not determine the live model to inherit.')
    const denied = specialist?.modelRefusal?.(effective)
    if (denied) throw new Error(denied)
    const childRoles = this.childRoles(staffed, choice, parent.roles, !!specialist || childDepthBudget <= 0 || allowance.agentsLeft === 0)
    if (specialist) {
      childRoles[0].name = specialist.name
      if (inherited) childRoles[0].model = effective!
    }
    const child: Child = {
      publicBrief: specialist?.publicBrief,
      specialist: !!specialist,
      unconfirmedStop: specialist?.unconfirmedStop,
      agentId,
      handle,
      role: specialist ? { ...role, name: specialist.name } : role,
      choice,
      parentAgentId,
      agents: new Map(),
      idle: false,
      lastText: '',
      done: false,
      resolve: () => {}
    }
    const result = new Promise<BridgeSpawnResult>((resolve) => {
      child.resolve = resolve
    })
    this.children.set(agentId, child)

    const ctx = this.childContext(child, conn, childRoles, approved?.guidance ? {...input,brief:input.brief+approved.guidance} : input, childLimits)
    const childCurrent = ctx.assignmentCurrent
    ctx.assignmentCurrent = () => approved?.current?.() !== false && childCurrent?.() !== false &&
      (!specialist || child.began === true || (specialist.current() && (!inherited || liveModel() === effective) &&
        (!!foreign || guard || !local?.planGuard?.())))
    if (specialist) {
      let evidenceReady = !specialist.verifyEvidence
      if (specialist.verifyEvidence) ctx.verifyAssignmentEvidence = async () => {
        if (child.began) return true
        evidenceReady = !!await specialist.verifyEvidence?.() && !!ctx.assignmentCurrent?.()
        return evidenceReady
      }
      ctx.beginAssignment = model => {
        if (child.began) return
        if (!evidenceReady) throw new Error('Recheck project evidence before starting this worker.')
        if (!ctx.assignmentCurrent?.()) throw new Error('The specialist assignment changed before dispatch.')
        const refusal = specialist.modelRefusal?.(model ?? effective)
        if (refusal) throw new Error(refusal)
        child.began = true
        parent.delegation?.noteSpawn(agentId, parentAgentId, role.id)
        specialist.started(agentId)
        const row = staffingAssignment(resolved, { roleId: role.id, agentId, stepId: specialist.stepId }, Date.now())
        if (model || effective) row.model = redactText(model ?? effective!, this.secrets())
        void recordStaffing(parent, row).catch(() => this.deps.log?.warn('Could not record specialist staffing.'))
      }
    }
    // The agent exists on the canvas at once, before the child's first turn.
    const now = Date.now()
    const first: AgentInstance = {
      id: agentId,
      roleId: role.id,
      roleSlug: role.slug,
      name: child.role.name,
      parentId: parentAgentId,
      spawnToolUseId: input.toolUseId ?? null,
      state: 'starting',
      activity: (input.description || '').trim() || `Starting on ${this.deps.connectionName(choice.connection)}`,
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      startedAt: now,
      handle,
      connection: choice.connection
    }
    child.agents.set(agentId, first)
    this.deps.emit({ type: 'agent.upsert', runId: parent.run.id, agent: redactDeep(first, this.secrets()) })
    try {
      input.onStarted?.({ agentId, handle })
    } catch (e) {
      this.deps.log?.warn(`Bridged report ${handle}: onStarted threw: ${errorText(e)}`)
    }
    this.deps.parent().noteActivity?.('subagent')

    if (specialist && canWrite(role) && isolateWritersOn(parent.project) && isGitRepo(parent.project.path)) {
      child.workspace = this.prepareWorkspace(child, ctx)
      void child.workspace.then(() => {
        if (!child.done) return this.run(child, adapter, ctx)
      }, () => this.finish(child, false, 'Could not prepare the specialist worktree.'))
    } else void this.run(child, adapter, ctx)
    return result
  }

  /**
   * The bridged role as the child's root runs it: with the tier and effort the delegating call asked for, resolved
   * through resolveStaffing on the bridged connection (its tier map, its adapter's efforts, the role's own bounds and the
   * project's staffing mode), so a request never goes past a ceiling and a fixed role keeps its chart values.
   */
  private resolveAssignment(role: Role, choice: BridgedRoleChoice, conn: RunConnection, input: BridgeSpawnInput, parent: RuntimeContext, planGuard = false) {
    return resolveStaffing({
      role, planGuard,
      parentTier: roleModelTier(parent.roles.find(r => r.reportsTo === null) ?? role),
      project: parent.project,
      requested: { ...(input.tier ? { tier: input.tier } : {}), ...(input.effort ? { effort: input.effort } : {}) },
      tierModels: Object.fromEntries(Object.entries(conn.tierModels ?? {}).filter(([, m]) => typeof m === 'string')) as Partial<Record<ModelTier, string>>,
      adapterEfforts: effortOptionsFor(choice.adapter),
      goal: staffingGoalOf(parent.project, parent.staffingGoal)
    })
  }

  /** The child's roles: the bridged role (as root) plus roles reachable through its spawnable chain on the same (connection, adapter). */
  private childRoles(role: Role, choice: BridgedRoleChoice, all: Role[], noSpawn = false): Role[] {
    const samePair = new Set(this.deps.bridged.filter((b) => b.connection === choice.connection && b.adapter === choice.adapter).map((b) => b.roleId))
    const reachable = new Map<string, Role>()
    const queue = [...role.spawnable]
    while (queue.length) {
      const id = queue.shift()!
      if (reachable.has(id) || id === role.id || !samePair.has(id)) continue
      const r = all.find((x) => x.id === id)
      if (!r) continue
      reachable.set(id, r)
      queue.push(...r.spawnable)
    }
    // No depth left: nobody in the child may delegate, so only the root role is kept.
    if (noSpawn) reachable.clear()
    const ids = new Set([role.id, ...reachable.keys()])
    const copy = (r: Role, root: boolean): Role => {
      const spawnable = noSpawn ? [] : r.spawnable.filter((id) => ids.has(id))
      const out: Role = { ...r, spawnable, canSpawn: r.canSpawn && spawnable.length > 0, reportsTo: root ? null : r.reportsTo && ids.has(r.reportsTo) ? r.reportsTo : role.id }
      // Role.maxConcurrent is read live from the run's chart at every spawn check, like Project.maxAgentsPerRun (a user can
      // lower, add or remove it mid-run); a role the chart no longer has keeps the value it started with. Never spread
      // these copies once and keep the result: the getter would freeze.
      const snapshot = r.maxConcurrent
      Object.defineProperty(out, 'maxConcurrent', {
        enumerable: true,
        configurable: true,
        get: (): number | undefined => {
          const now = this.deps.parent().roles.find((x) => x.id === r.id)
          return now ? now.maxConcurrent : snapshot
        }
      })
      return out
    }
    return [copy(role, true), ...[...reachable.values()].map((r) => copy(r, false))]
  }

  private mapId(child: Child, childId: string): string {
    return childId === ROOT_AGENT_ID ? child.agentId : `${child.agentId}:${childId}`
  }

  private childContext(child: Child, conn: RunConnection, roles: Role[], input: BridgeSpawnInput, limits: { depth: number; concurrency: number }): RuntimeContext {
    const parentNow = (): RuntimeContext => this.deps.parent()
    const p0 = parentNow()
    const agent = (id: string | undefined): string | undefined => (id === undefined ? undefined : this.mapId(child, id))
    const withAgent = <T extends { agentId?: string }>(req: T): T => child.specialist
      ? { ...req, agentId: child.agentId }
      : typeof req.agentId === 'string' ? { ...req, agentId: this.mapId(child, req.agentId) } : req
    const inactive = () => child.specialist && (child.cancelled || child.done)
    const caller = (c: KnowledgeCaller): KnowledgeCaller => {
      if (inactive()) throw new Error('This assignment ended.')
      return c.agentId === undefined ? c : { ...c, agentId: this.mapId(child, c.agentId) }
    }
    const refuse = (what: string): void => {
      this.deps.log?.warn(`Bridged report ${child.handle}: ${what} is not available to a bridged report.`)
    }
    const project: Project = {
      ...p0.project,
      roles,
      isolateWriters: false,
      maxSubagentDepth: limits.depth,
      maxConcurrentSubagents: limits.concurrency,
      provider: { ...p0.project.provider, id: child.choice.adapter }
    }
    // The total cap is the run's own, read live (the user can change it mid-run); the child's adapter counts the rest of the
    // run through spawnCapAgents below.
    Object.defineProperty(project, 'maxAgentsPerRun', { enumerable: true, configurable: true, get: () => parentNow().project.maxAgentsPerRun })
    // The run's spending cap is shared, not copied: this child's own session cap is what is left of it (the child's own known
    // spend plus whatever the rest of the run has not spent), read live at every query it builds or restarts. The run's total
    // stays RunManager's to enforce on every agent update (checkSpend); this only keeps a Claude child's SDK stop near it.
    if (this.deps.budget) {
      Object.defineProperty(project, 'maxBudgetUsd', {
        enumerable: true,
        configurable: true,
        get: (): number | undefined => {
          const b = this.deps.budget?.()
          if (!b) return undefined
          const room = b.limitUsd - (b.spentUsd - this.childSpentUsd(child))
          return room > 0 ? room : BRIDGE_NO_BUDGET_LEFT_USD
        }
      })
    }
    // The child session keeps this mode for its life (its project is a snapshot): see liveWiderThan.
    child.startMode = project.permissionMode
    // The adapters read ctx.project.permissionMode on every check (their plan / dontAsk "accept edits" drop included), so
    // the child's project follows the parent when the parent is narrowed to Plan or Don't ask after the child started.
    // Only ever narrower than the start mode: a parent mode that is not Plan / Don't ask, or that does not narrow the
    // child's start mode, changes nothing. The child's native session is not changed (liveWiderThan still counts it).
    const startMode = project.permissionMode
    Object.defineProperty(project, 'permissionMode', {
      enumerable: true,
      configurable: true,
      get: (): PermissionMode => {
        const now = parentNow().project.permissionMode
        return (now === 'plan' || now === 'dontAsk') && now !== startMode && canNarrowPermissionMode(startMode, now) ? now : startMode
      }
    })
    const run: RunSummary = { ...p0.run, connection: child.choice.connection }
    const ctx: RuntimeContext = {
      run,
      project,
      roles,
      prompt: input.brief,
      emit: (e) => this.childEvent(child, e),
      connection: conn,
      ...(p0.pendingWorkerPrice ? { pendingWorkerPrice:(_on,model,tokens,provider) =>
        p0.pendingWorkerPrice!(conn.connection,model,tokens,provider) } : {}),
      ...((conn.budgetFallback || conn.reportServerFallback) && p0.gatewayBudget ? { gatewayBudget: p0.gatewayBudget } : {}),
      autoContinue: false,
      maxAutoContinues: 0,
      bridgedChild: { agentId: child.agentId, parentAgentId: child.parentAgentId, roleId: child.role.id },
      ...(child.specialist ? { callerCurrent: (id: string) => !inactive() && parentNow().callerCurrent?.(this.mapId(child, id)) !== false } : {}),
      assignmentCurrent: () => !child.done && parentNow().callerCurrent?.(child.parentAgentId)!==false &&
        (child.parentAgentId===ROOT_AGENT_ID || this.deps.agents().some(a=>a.id===child.parentAgentId && isLiveAgent(a))) &&
        !parentNow().planSpawnRefusal?.() && (this.budgetLeft() ?? Infinity)>0,
      planSpawnRefusal: () => parentNow().planSpawnRefusal?.(),
      ...(p0.prepareAssignment ? {prepareAssignment: async (request) => {
        const check = parentNow().prepareAssignment
        const caller = request.parentId ?? ROOT_AGENT_ID
        const parentId = this.mapId(child,caller)
        const roleId = caller === ROOT_AGENT_ID ? child.role.id : child.agents.get(parentId)?.roleId
        const authorized = () => {
          const role = parentNow().roles.find(r => r.id === roleId)
          return !child.done && parentNow().callerCurrent?.(parentId)!==false && role?.canSpawn && role.spawnable.includes(request.roleId) &&
            roles.some(r=>r.id===request.roleId) && !parentNow().planSpawnRefusal?.() && (this.budgetLeft() ?? Infinity)>0
        }
        if (!check || !authorized()) throw new Error('This child cannot delegate the assignment.')
        const lease = await check({...request,parentId})
        if (!authorized()) {
          lease.release()
          throw new Error('This child can no longer delegate the assignment.')
        }
        return {...lease,release:(id?:string)=>lease.release(id ? this.mapId(child,id) : undefined)}
      }} : {}),
      spawnCapAgents: () => this.spawnCapAgents(child.agentId),
      spawnCapPending: (read) => {
        child.pending = read
      },
      // The child's own "accept edits" grant moves only the child session: recorded here, never forwarded to the parent.
      acceptEditsGranted: () => {
        child.acceptEditsGranted = true
        const parentMode = parentNow().project.permissionMode
        if (parentMode === 'plan' || parentMode === 'dontAsk') {
          const label = PERMISSION_MODE_OPTIONS.find((o) => o.value === parentMode)?.label ?? parentMode
          this.deps.emit({
            type: 'log',
            runId: p0.run.id,
            level: 'warn',
            message: `${child.handle} turned on Accept edits for its own session while this run is in ${label}. That report keeps writing under its own session until it finishes.`
          })
        }
      },
      // Cards: only display text is redacted (summary, question, option descriptions, reasons). Tool input, rules, option
      // labels and the MCP spec stay exact because decisions and rule matching depend on them.
      requestPermission: async (req) => {
        const denied = { behavior: 'deny' as const, message: 'This assignment ended.' }
        if (inactive()) return denied
        const s = this.secrets()
        const decision = await parentNow().requestPermission(withAgent({ ...req, summary: redactText(req.summary, s) }))
        return inactive() ? denied : decision
      },
      requestQuestion: async (req, opts) => {
        if (inactive()) return { selected: [] }
        const s = this.secrets()
        const answer = await parentNow().requestQuestion(
          withAgent({ ...req, question: redactText(req.question, s), options: (Array.isArray(req.options) ? req.options : []).map((o) => (o.description === undefined ? o : { ...o, description: redactText(o.description, s) })) }),
          opts
        )
        return inactive() ? { selected: [] } : answer
      },
      requestProposal: async () => {
        refuse('Proposals')
        return { behavior: 'decline', note: 'A bridged report cannot propose changes. Tell the agent that delegated to you what you need.' }
      },
      requestMergeReview: async () => {
        refuse('Merge review')
        return { behavior: 'hold' }
      },
      completeSetup: async () => refuse('Setup'),
      noteArchitectureUpdated: async () => {},
      getPlan: () => undefined,
      updatePlan: async () => {},
      // Like the plan: a bridged child has no staffing record of its own, and its updates never reach the parent run
      // (the parent's adapter records the child's assignment itself; a child's staffing.updated is dropped too).
      getStaffing: () => undefined,
      updateStaffing: async () => {},
      rateLimited: (info) => {
        this.deps.emit({
          type: 'log',
          runId: p0.run.id,
          level: 'warn',
          message: `${child.handle} on ${this.deps.connectionName(child.choice.connection)} hit a usage limit${info.window ? ` (${info.window})` : ''}. The run itself keeps going.`
        })
      },
      pendingInteractions: () => parentNow().pendingInteractions(),
      noteActivity: (r) => parentNow().noteActivity?.(r)
    }
    // Pass-through hooks, read from the parent at call time. Only those the parent has are bound.
    const pass = <K extends keyof RuntimeContext>(key: K): void => {
      if (typeof p0[key] === 'function') (ctx as unknown as Record<string, unknown>)[key] = (...a: unknown[]) => (parentNow()[key] as unknown as (...x: unknown[]) => unknown)?.(...a)
    }
    if (p0.requestPermissionRules) ctx.requestPermissionRules = async (req) => {
      if (inactive()) return { behavior: 'deny' }
      const decision = await parentNow().requestPermissionRules!(withAgent({ ...req, reason: redactText(req.reason, this.secrets()) }))
      return inactive() ? { behavior: 'deny' } : decision
    }
    if (p0.requestMcpInstall) ctx.requestMcpInstall = async (req) => {
      if (inactive()) return { approved: false, scope: 'run' }
      const decision = await parentNow().requestMcpInstall!(withAgent({ ...req, reason: redactText(req.reason, this.secrets()) }))
      return inactive() ? { approved: false, scope: 'run' } : decision
    }
    for (const k of [
      'searchMcpRegistry',
      'mcpServers',
      'mcpLibrary',
      'resolveMcpSecrets',
      'resolvedMcpServers',
      'plugins',
      'skills',
      'allowedRules',
      'savedRules',
      'saveProjectRules',
      'allowedDirectories',
      'referenceDirectories',
      'allowDirectories',
      'acceptEditsForProject',
      'protectedDirectories',
      'controlProtectedPaths',
      'folderConfigLoads',
      'engagementDocument',
      'knowledgeBrief',
      'agentConnection'
    ] as const) {
      pass(k)
    }
    if (p0.opusGuardThreshold !== undefined) ctx.opusGuardThreshold = p0.opusGuardThreshold
    if (p0.staffingGoal !== undefined) ctx.staffingGoal = p0.staffingGoal
    if (p0.engagementNotes) {
      ctx.engagementNotes = {
        list: () => parentNow().engagementNotes!.list(),
        read: (id) => parentNow().engagementNotes!.read(id),
        save: (i, c) => parentNow().engagementNotes!.save(i, caller(c))
      }
    }
    if (p0.knowledge) {
      ctx.knowledge = {
        graph: () => parentNow().knowledge!.graph(),
        upsertNode: (i, c) => parentNow().knowledge!.upsertNode(i, caller(c)),
        link: (i, c) => parentNow().knowledge!.link(i, caller(c)),
        retire: (i, c) => parentNow().knowledge!.retire(i, caller(c))
      }
    }
    if (p0.knowledgeRecall) ctx.knowledgeRecall = (i, c) => parentNow().knowledgeRecall!(i, caller(c))
    if (p0.knowledgeContext) ctx.knowledgeContext = (text, o) => parentNow().knowledgeContext!(text, o.agentId === undefined ? o : { ...o, agentId: agent(o.agentId) })
    return ctx
  }

  // ---------- the child's events ----------

  private childEvent(child: Child, e: RunEvent): void {
    if (e.type === 'run.cost') {
      if ((!child.done || child.afterStop) && e.unattributedCostUsd !== undefined)
        this.deps.pendingCost?.(child.agentId,child.choice.connection,e)
      return
    }
    if (child.done) {
      // The provider may flush final counters while closing. Do not let
      // late text, status or results revive the worker or authorize a merge.
      if (child.afterStop && e.type === 'agent.upsert') {
        const id = this.mapId(child, e.agent.id)
        const prior = child.agents.get(id)
        if (!prior) return
        const { model, usage, inputTokens, outputTokens, costUsd } = e.agent
        const agent = { ...prior, inputTokens, outputTokens, costUsd,
          ...(model ? { model } : {}), ...(usage ? { usage } : {}) }
        child.agents.set(id, agent)
        this.deps.emit({ type: 'agent.upsert', runId: this.deps.parent().run.id, agent: redactDeep(agent, this.secrets()) })
      }
      return
    }
    const parent = this.deps.parent()
    const secrets = this.secrets()
    parent.noteActivity?.('subagent')
    switch (e.type) {
      case 'run.status': {
        if (e.status === 'idle') {
          child.idle = true
          this.maybeComplete(child)
        } else if (e.status === 'running') {
          child.idle = false
        } else if (e.status === 'error') {
          this.finish(child, false, `Bridged report failed: ${redactText(e.error || 'the session ended with an error', secrets)}`)
        } else if (e.status === 'paused') {
          this.finish(child, false, `Bridged report failed: it paused${e.pauseReason ? ` (${redactText(e.pauseReason, secrets)})` : ' on a usage limit'}.`)
        } else if (e.status === 'finished') {
          if (child.lastText) this.finish(child, true, child.lastText)
          else this.finish(child, false, 'Bridged report failed: the session ended without a report.')
        }
        return
      }
      case 'agent.upsert': {
        const a = e.agent
        const isRoot = a.id === ROOT_AGENT_ID
        const mapped: AgentInstance = {
          ...a,
          ...(isRoot && child.specialist && !isLiveAgent(a) ? { state: 'idle' as const, activity: 'Finishing report' } : {}),
          ...(isRoot && child.integration ? { worktree: child.integration.worktreeOf(child.agentId) } : {}),
          id: this.mapId(child, a.id),
          parentId: isRoot ? child.parentAgentId : a.parentId ? this.mapId(child, a.parentId) : child.agentId,
          ...(a.handle ? { handle: `${child.handle}.${a.handle}` } : {}),
          connection: child.choice.connection,
          ...(isRoot ? { roleId: child.role.id, roleSlug: child.role.slug, name: child.role.name, handle: child.handle, spawnToolUseId: child.agents.get(child.agentId)?.spawnToolUseId ?? null } : {})
        }
        child.agents.set(mapped.id, mapped)
        this.deps.emit({ type: 'agent.upsert', runId: parent.run.id, agent: redactDeep(mapped, secrets) })
        if (isRoot && mapped.result && !child.lastText) child.lastText = mapped.result
        return
      }
      case 'agent.remove':
        child.agents.delete(this.mapId(child, e.agentId))
        this.deps.emit({ ...e, agentId: this.mapId(child, e.agentId) })
        return
      case 'transcript': {
        const entry: TranscriptEntry = { ...e.entry, agentId: this.mapId(child, e.entry.agentId) }
        if (child.publicBrief && e.entry.agentId === ROOT_AGENT_ID && e.entry.block.kind === 'user') {
          entry.block = { kind: 'user', text: child.publicBrief }
        }
        if (e.entry.agentId === ROOT_AGENT_ID && e.entry.block.kind === 'text' && e.entry.source !== 'harness' && e.entry.block.text.trim()) child.lastText = e.entry.block.text
        this.deps.emit({ type: 'transcript', runId: parent.run.id, entry: redactDeep(entry, secrets) })
        return
      }
      case 'agent.partial':
        this.deps.emit({ ...e, agentId: this.mapId(child, e.agentId), text: redactText(e.text, secrets) })
        return
      case 'agent.message':
        this.deps.emit({ ...e, from: this.mapId(child, e.from), to: e.to === null ? null : this.mapId(child, e.to), text: redactText(e.text, secrets) })
        return
      case 'skill.used':
        this.deps.emit({ ...e, agentId: this.mapId(child, e.agentId) })
        return
      case 'agent.compacted':
        this.deps.emit({ ...e, runId: parent.run.id, agentId: this.mapId(child, e.agentId) })
        return
      case 'knowledge.recalled':
        this.deps.emit({ ...e, agentId: this.mapId(child, e.agentId) })
        return
      case 'log':
        this.deps.emit({ ...e, message: redactText(e.message, secrets) })
        return
      default:
        // run.title / run.finalized / run.usage / run.cost / plan.updated / staffing.updated / run.message / usage.status /
        // project.updated and every card event: the parent owns them, a child's copy is dropped.
        return
    }
  }

  // ---------- start, completion, stop ----------

  private async stopChild(child: Child, session: RuntimeSession): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    child.stopFailed = false
    try {
      const stop = session.stop().then(() => session.finished)
      if (!child.specialist) return await stop
      await Promise.race([stop, session.finished, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new StopUnconfirmed()), BRIDGE_STOP_TIMEOUT_MS)
      })])
    } catch {
      if (child.closed) return
      child.stopFailed = true
      if (child.specialist) {
        child.cancelled = true
        child.unconfirmedStop?.()
        this.stopping(child, 'Stop unconfirmed. Retry Stop or end the session.')
      }
      this.deps.log?.warn('A report did not confirm its stop. Its worktree will stay separate.')
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  private stopping(child: Child, activity: string): void {
    const a = child.agents.get(child.agentId)
    if (!a) return
    const agent: AgentInstance = { ...a, state: 'idle', activity,
      ...(child.cancelled && a.worktree ? { worktree: { ...a.worktree, status: 'held' as const } } : {}) }
    child.agents.set(a.id, agent)
    this.deps.emit({ type: 'agent.upsert', runId: this.deps.parent().run.id, agent: redactDeep(agent, this.secrets()) })
  }

  private closed(child: Child, failed = false): void {
    child.closed = true
    delete child.unconfirmedStop
    if (!child.afterStop) return
    if (failed) child.cancelled = true
    child.stopFailed = false
    const settle = child.afterStop
    delete child.afterStop
    settle()
  }

  /** Isolated specialists use exactly the parent's normal test, review,
   * branch pinning and merge machinery. Never merge an interrupted worker. */
  private async prepareWorkspace(child: Child, ctx: RuntimeContext): Promise<void> {
    const parent = this.deps.parent()
    const id = child.agentId
    if (child.done || ctx.assignmentCurrent?.() === false) throw new Error('Cancelled before checkout.')
    const created = await createAgentWorktree(parent.project.path, id)
    const publish = (info: import('@shared/types').WorktreeInfo) => {
      const agent = { ...child.agents.get(id)!, worktree: info }
      child.agents.set(id, agent)
      this.deps.emit({ type: 'agent.upsert', runId: parent.run.id, agent: redactDeep(agent, this.secrets()) })
    }
    const integrator = child.integration = new WorktreeIntegrator(parent, {
      agent: key => child.agents.get(key),
      mayIntegrate: () => !child.cancelled && !child.stopFailed && child.reported === true,
      setWorktree: (_, wt) => publish(wt),
      notify: text => this.deps.emit({ type: 'log', runId: parent.run.id, level: 'info', message: redactText(text, this.secrets()) })
    })
    integrator.noteBrief(id, child.role.name)
    publish(integrator.track(id, { ...created, status: 'active' }))
    ctx.project.path = created.path
    // A clean checkout can expose settings from HEAD that differ from the
    // folder the user actually trusted. Never load that checkout's config.
    ctx.folderConfigLoads = () => false
    ctx.project.folderConfigTrust = { state: 'untrusted' }
    ctx.savedRules ??= () => []
    if (child.done || ctx.assignmentCurrent?.() === false) {
      publish({ ...created, status: 'held' })
      throw new Error('Cancelled before specialist launch.')
    }
  }

  private async run(child: Child, adapter: RuntimeAdapter, ctx: RuntimeContext): Promise<void> {
    try {
      if (child.specialist && ctx.assignmentCurrent?.() === false) throw new Error('This specialist is no longer active.')
      const opening = child.specialist ? Promise.resolve().then(() => {
        if (child.done || ctx.assignmentCurrent?.() === false) throw new Error('Cancelled before starting.')
        return adapter.start(ctx)
      }) : adapter.start(ctx)
      child.opening = opening.then(
        () => {},
        () => {}
      )
      const session = await opening
      child.session = session
      if (child.specialist) void session.finished.then(() => this.closed(child), () => this.closed(child, true))
      if (child.done) {
        // Stopped (stopAll or a failure) while opening: end the session that just came up.
        child.stopped = this.stopChild(child, session)
        return
      }
      void session.finished.then(
        () => {
          if (child.done) return
          if (child.lastText) this.finish(child, true, child.lastText)
          else this.finish(child, false, 'Bridged report failed: the session ended without a report.')
        },
        (e: unknown) => this.finish(child, false, `Bridged report failed: ${errorText(e)}`)
      )
      this.maybeComplete(child)
    } catch (e) {
      if (child.specialist && !child.session) this.closed(child, true)
      this.finish(child, false, `Bridged report failed: ${errorText(e)}`)
    }
  }

  private maybeComplete(child: Child): void {
    if (child.done || !child.idle || !child.session) return
    if (child.poll) clearTimeout(child.poll)
    child.poll = undefined
    let ok = true
    try {
      const s = child.session.settlement?.()
      ok = !s || (s.rootIdle && s.quiescent)
    } catch {
      ok = true
    }
    if (ok) {
      this.finish(child, true, child.lastText || child.agents.get(child.agentId)?.result || child.agents.get(child.agentId)?.lastText || '')
      return
    }
    child.poll = setTimeout(() => {
      child.poll = undefined
      this.maybeComplete(child)
    }, BRIDGE_POLL_MS)
  }

  /** End the child (once): settle its agents, resolve the spawn, stop its session. */
  private finish(child: Child, ok: boolean, text: string, outcome: RunOutcome = ok ? 'finished' : 'failed'): void {
    if (child.done) return
    child.done = true
    if (child.specialist) this.deps.specialistEnding?.(child.agentId)
    if (child.poll) clearTimeout(child.poll)
    child.poll = undefined
    if (child.specialist && !child.closed && (child.opening || child.session)) {
      child.afterStop = () => child.cancelled
        ? this.settle(child, false, 'Stopped before the report could be accepted.', 'stopped')
        : this.settle(child, ok, text, outcome)
      this.stopping(child, child.cancelled ? 'Stopping report' : 'Finishing report')
      if (child.session) child.stopped = this.stopChild(child, child.session)
      return
    }
    this.settle(child, ok, text, outcome)
  }

  private settle(child: Child, ok: boolean, text: string, outcome: RunOutcome): void {
    const parent = this.deps.parent()
    const secrets = this.secrets()
    if (child.specialist) {
      if (!child.began || !text.trim()) ok = false
      if (ok) {
        const d = parent.delegation?.completion(child.agentId, { canWait: false, canCorrect: false, reportText: text })
        if (d && d.action !== 'allow') ok = false
      } else if (child.began) parent.delegation?.ended(child.agentId)
      if (!ok && outcome === 'finished') outcome = 'failed'
      child.reported = ok
    }
    for (const a of [...child.agents.values()]) {
      const settled = settleAgent(a, a.id !== child.agentId && isLiveAgent(a), outcome, child.agentId)
      const final = a.id === child.agentId && ok ? { ...settled, ...(text && !settled.result ? { result: cutResult(text, 500) } : {}) } : settled
      if (final !== a) {
        child.agents.set(a.id, final)
        this.deps.emit({ type: 'agent.upsert', runId: parent.run.id, agent: redactDeep(final, secrets) })
      }
    }
    const session = child.session
    if (session && !child.specialist) {
      child.stopped = this.stopChild(child, session)
    }
    const result: BridgeSpawnResult = { agentId: child.agentId, handle: child.handle, text: cutResult(redactText(text, secrets)), ok, ...(outcome === 'stopped' ? { stopped: true } : {}) }
    if (!child.integration) {
      child.resolve(result)
      return
    }
    child.integrating = true
    const complete = async () => {
      try {
        await child.stopped
        if (!ok || child.cancelled || child.stopFailed || parent.callerCurrent?.(child.parentAgentId) === false) throw new Error('Incomplete specialist')
        await child.integration!.onSubagentFinished(child.agentId)
        const state = child.integration!.worktreeOf(child.agentId)?.status
        if (state !== 'merged' && state !== 'empty') throw new Error('Unmerged work')
      } catch {
        const agent = child.agents.get(child.agentId)
        if (agent?.worktree && (agent.worktree.status === 'active' || (child.cancelled && agent.worktree.status !== 'merged' && agent.worktree.status !== 'empty'))) {
          const held = { ...agent, worktree: { ...agent.worktree, status: 'held' as const } }
          child.agents.set(child.agentId, held)
          this.deps.emit({ type: 'agent.upsert', runId: parent.run.id, agent: redactDeep(held, secrets) })
        }
        result.ok = false
        if (child.cancelled) result.stopped = true
        result.text = 'Specialist changes were not integrated. Inspect the held branch before continuing.'
      } finally {
        child.integrating = false
        child.resolve(result)
      }
    }
    child.completion = complete()
  }

  /** Stop every child. Their spawns resolve `ok: false` "Stopped: <reason>". Waits for the sessions to end (bounded). */
  async stopAll(reason: string): Promise<void> {
    const list = [...this.children.values()]
    for (const c of list) {
      c.cancelled = true
      if (c.stopFailed && c.session) c.stopped = this.stopChild(c, c.session)
      if (!c.done) this.finish(c, false, `Stopped: ${reason}`, 'stopped')
    }
    // A child still opening is stopped as soon as it opens (run() sees `done`); wait for that too, within the bound below.
    const waits = list
      .filter((c) => c.stopped || c.workspace || c.completion || (c.opening && !c.session))
      .map(async (c) => {
        await c.workspace
        await c.opening
        await c.stopped
        await c.completion
      })
    if (!waits.length) return
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      Promise.allSettled(waits),
      new Promise<void>((r) => {
        timer = setTimeout(r, BRIDGE_STOP_TIMEOUT_MS)
      })
    ])
    if (timer) clearTimeout(timer)
    if (list.some(c => c.afterStop)) throw new StopUnconfirmed()
  }
}
