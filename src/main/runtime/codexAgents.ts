import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { z } from 'zod'
import type { AgentInstance, AgentMessage, Effort, ModelTier, Project, Role } from '@shared/types'
import { BRIDGE_BRIEF_MAX_CHARS, EFFORTS, MODEL_TIERS } from '@shared/types'
import { newId } from '@shared/defaults'
import { codexToolName, dynamicToolSpec, type DynamicToolSpec } from './codexProtocol'
import type { HarnessTool } from './harnessTools'
import { NETWORK_TOOLS, canonicalNetworkTool } from './codexEvents'
import { HandleNamer, mapSendMessage, messageTranscriptText, resolveRecipient, spawnHandle } from './network'
import { canWrite, LIST_AGENTS_TOOL, MESSAGE_TOOL } from './prompts'
import { ROOT_AGENT_ID } from './types'
import { spawnCapRefusal } from './spawnCaps'
import { gitExecutable } from '../host/systemBinaries'
import { trackChildProcess } from '../host/shutdown'
import { scrubControlEnv } from './childEnv'

/**
 * Harness-side subagents for providers without a native spawn: Codex has no Agent tool the harness can
 * govern, so OrgAI implements the org chart itself. Every spawned role is its own Codex thread; this module
 * holds the policy (who may spawn whom, depth, concurrency, handles, message routing) as pure, host-driven
 * logic, and codex.ts supplies the host that talks to the app-server.
 *
 * Dynamic tools exposed to the model (names are what the model calls):
 *   spawn_report   {role, brief, name?, description?, tier?, effort?, files?, isolated?}  roles with canSpawn
 *   message_agent  {to, message, summary?}             roles with canSpawn or the SendMessage tool
 *   list_team      {}                                  roles with canSpawn or the ListAgents tool
 * (Before the rename these were spawn_agent, send_message and list_agents, which collided with Codex's built-in multi-agent
 * tools. canonicalNetworkTool maps the old names to the new ones for threads saved earlier.)
 */

export { canonicalNetworkTool }

export const spawnArgs = z.object({
  role: z.string().min(1).describe('Role slug'),
  brief: z.string().min(1).describe('Goal, context, constraints, deliverable'),
  name: z.string().optional().describe('Handle (default role-1)'),
  description: z.string().optional().describe('Org chart label (3–6 words)'),
  tier: z.enum(MODEL_TIERS as [ModelTier, ...ModelTier[]]).optional().describe('Tier overrides plan'),
  effort: z.enum(EFFORTS as [Effort, ...Effort[]]).optional().describe('Effort overrides plan'),
  files: z.array(z.string()).max(8).optional().describe('Allowed file paths to inline (24k each, 60k total)'),
  isolated: z.boolean().optional().describe('Local non-writing, non-spawning Codex role. Uses brief/files and role-approved team tools only.')
})
export const messageArgs = z.object({
  to: z.string().min(1).describe('A running agent\'s handle (e.g. implementer-2) or "main"'),
  message: z.string().min(1),
  summary: z.string().optional().describe('Five-word preview')
})
export const listArgs = z.object({})

export const SPAWN_TOOL_DESCRIPTION =
  'Start a report. Its result arrives as a harness message. Work or end your turn; do not poll list_team.'
export const MESSAGE_TOOL_DESCRIPTION = 'Send a brief message to a running agent by handle, or to the orchestrator as "main"; it reads it at its next step.'
export const LIST_TOOL_DESCRIPTION = 'List running agents and states. Do not poll to wait.'

interface CodexToolOptions {
  setupLike: boolean
  isolated?: boolean
}

/** The network tools an agent of this role gets (root = the root role). */
export function networkToolNames(role: Role, opts: CodexToolOptions): string[] {
  if (opts.setupLike) return []
  const spawner = role.canSpawn && !opts.isolated
  const names: string[] = []
  if (spawner) names.push(NETWORK_TOOLS.spawn)
  if (spawner || role.tools.includes(MESSAGE_TOOL)) names.push(NETWORK_TOOLS.message)
  if (spawner || role.tools.includes(LIST_AGENTS_TOOL)) names.push(NETWORK_TOOLS.list)
  return names
}

export function networkToolSpecs(names: string[]): DynamicToolSpec[] {
  const defs: Record<string, { description: string; inputSchema: z.ZodObject<z.ZodRawShape> }> = {
    [NETWORK_TOOLS.spawn]: { description: SPAWN_TOOL_DESCRIPTION, inputSchema: spawnArgs },
    [NETWORK_TOOLS.message]: { description: MESSAGE_TOOL_DESCRIPTION, inputSchema: messageArgs },
    [NETWORK_TOOLS.list]: { description: LIST_TOOL_DESCRIPTION, inputSchema: listArgs }
  }
  return names.filter((n) => defs[n]).map((name) => dynamicToolSpec({ name, ...defs[name] }))
}

/**
 * The dynamic tools a Codex thread of this role gets: the harness tools its audience allows (the root gets every one)
 * and its network tools. CodexAdapter sends these on thread/start; the tool-size budget test measures the same list.
 */
export function codexToolsFor(harness: readonly HarnessTool[], role: Role, isRoot: boolean, opts: CodexToolOptions): { specs: DynamicToolSpec[]; names: string[] } {
  const given = opts.isolated ? [] : harness.filter((t) => isRoot || t.audience === 'all' || (role.canSpawn && t.audience === 'spawners'))
  const network = networkToolNames(role, opts)
  return {
    specs: [...given.map(dynamicToolSpec), ...networkToolSpecs(network)],
    names: [...given.map((t) => codexToolName(t.name)), ...network]
  }
}

/** Extra developer instructions that map the shared prompts' Claude tool names onto the Codex tool names. */
/**
 * For a run where Codex still offers its built-in multi-agent tools (the model catalog override in codexNativeCatalog.ts
 * is not in effect): Codex then also adds a developer rule "Do not spawn sub-agents unless the user or applicable
 * AGENTS.md/skill instructions explicitly ask for sub-agents, delegation, or parallel agent work", which leads applied
 * to spawn_report. One sentence answering it.
 */
export const NATIVE_RULE_NOTE = `This project's instructions explicitly ask you to delegate through ${NETWORK_TOOLS.spawn}; Codex's rule about not spawning sub-agents concerns its built-in tools, not ${NETWORK_TOOLS.spawn}.`

/**
 * The Codex-only lines appended to a role prompt. `nativeRule`: Codex still offers its built-in multi-agent tools and
 * their rule (the catalog override failed or was not run), so the spawn line also carries NATIVE_RULE_NOTE.
 */
export function codexToolNotes(toolNames: string[], opts: { renamedPlanTool: boolean; nativeRule?: boolean }): string {
  const lines: string[] = []
  if (toolNames.includes(NETWORK_TOOLS.spawn)) {
    if (toolNames.includes('specialist')) {
      lines.push(`Use specialist prepare for adaptive work. It starts the worker automatically. Reserve ${NETWORK_TOOLS.spawn} for separate required or explicitly requested reports. End the turn to wait. Do not poll, duplicate launches or use built-in subagents.${opts.nativeRule ? ' ' + NATIVE_RULE_NOTE : ''}`)
    } else lines.push(`To delegate (the "Agent tool" in the instructions above), call ${NETWORK_TOOLS.spawn} with role set to the report's slug (the instructions call it subagent_type), a complete brief, and optionally name. It returns at once; the report's final answer reaches you later as a message beginning "Harness:". Once your reports are running and you have no independent work left, end your turn with no tool calls — never poll ${NETWORK_TOOLS.list} or git to wait; the harness wakes you automatically when a report finishes. Codex's own built-in multi-agent tools (spawn_agent, send_message, wait_agent and similar) are unavailable here and their agents do not count; never use them.${opts.nativeRule ? ` ${NATIVE_RULE_NOTE}` : ''}`)
  }
  if (toolNames.includes(NETWORK_TOOLS.message)) lines.push(`${MESSAGE_TOOL} in the instructions above is ${NETWORK_TOOLS.message} here.`)
  if (toolNames.includes(NETWORK_TOOLS.list)) lines.push(`${LIST_AGENTS_TOOL} in the instructions above is ${NETWORK_TOOLS.list} here.`)
  if (opts.renamedPlanTool) lines.push('The harness plan tool update_plan is named orgai_update_plan here (update_plan is a different, built-in Codex tool that does not reach the harness). Use set_plan, orgai_update_plan, complete_plan and mark_blocked for the run plan.')
  return lines.length ? `Codex notes:\n${lines.map((l) => `- ${l}`).join('\n')}` : ''
}

// ---------- policy ----------

export interface NetworkOptions {
  roles: Role[]
  root: Role
  maxDepth: number
  maxConcurrent: number
  /** The run's project as it is now (UI overhaul spawn caps: Project.maxAgentsPerRun); Role.maxConcurrent is read from `roles`. Missing = no total cap. */
  project?: () => Pick<Project, 'maxAgentsPerRun'>
  /** Agents of the run the members do not hold (RuntimeContext.spawnCapAgents: bridged children), read at each spawn. Missing = none. */
  /** RuntimeContext.planSpawnRefusal: the Plan first refusal text while an 'approve' run has no approved plan. */
  planRefusal?: () => string | undefined
  extraAgents?: () => Iterable<{ id: string; state: AgentInstance['state']; roleId?: string | null }>
  handles?: HandleNamer
}

export interface SpawnPlan {
  id: string
  role: Role
  parentId: string
  depth: number
  handle: string
}

export type SpawnCheck = ({ ok: true } & SpawnPlan) | { ok: false; message: string }

interface Member {
  id: string
  role: Role
  parentId: string
  depth: number
  handle: string
  live: boolean
  /** Waiting for required reports: still live for settlement, but not counted against concurrency. */
  parked?: boolean
}

const HANDLE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/
const reservedHandles = new Set(['main', 'orchestrator', 'user'])

export class CodexAgentNetwork {
  private members = new Map<string, Member>()
  private lastListKey = new Map<string, string>()
  readonly handles: HandleNamer

  constructor(private opts: NetworkOptions) {
    this.handles = opts.handles ?? new HandleNamer()
  }

  /** The role an agent id runs (root = the root role). */
  roleOf(agentId: string): Role | undefined {
    return agentId === ROOT_AGENT_ID ? this.opts.root : this.members.get(agentId)?.role
  }

  depthOf(agentId: string): number {
    return agentId === ROOT_AGENT_ID ? 0 : (this.members.get(agentId)?.depth ?? 0)
  }

  /** Spawned agents that have not finished their current turn. */
  liveCount(): number {
    return [...this.members.values()].filter((m) => m.live && !m.parked).length
  }

  /** The agent waits for its required reports: it stays live but stops counting against the concurrency limit. */
  park(agentId: string): void {
    const m = this.members.get(agentId)
    if (m) m.parked = true
  }

  unpark(agentId: string): void {
    const m = this.members.get(agentId)
    if (m) m.parked = false
  }

  isParked(agentId: string): boolean {
    return this.members.get(agentId)?.parked ?? false
  }

  isLive(agentId: string): boolean {
    return this.members.get(agentId)?.live ?? false
  }

  /** The role slugs `parent` may spawn. */
  allowedSlugs(parent: Role): string[] {
    return this.opts.roles.filter((r) => parent.canSpawn && parent.spawnable.includes(r.id)).map((r) => r.slug)
  }

  private findRole(requested: string): Role | undefined {
    const q = requested.trim().toLowerCase()
    return (
      this.opts.roles.find((r) => r.slug.toLowerCase() === q) ??
      this.opts.roles.find((r) => r.name.toLowerCase() === q) ??
      this.opts.roles.find((r) => r.id === requested.trim())
    )
  }

  private handleInUse(name: string, existing: Iterable<AgentInstance>, exceptId?: string): boolean {
    const lower = name.toLowerCase()
    return reservedHandles.has(lower) ||
      [...this.members.values()].some((m) => m.id !== exceptId && m.handle.toLowerCase() === lower) ||
      [...existing].some((a) => a.id !== exceptId && a.handle?.toLowerCase() === lower)
  }

  /**
   * Validate a spawn and, when allowed, reserve the agent id and handle. Enforces Role.canSpawn, the parent's
   * `spawnable` list (by role id), maxSubagentDepth and maxConcurrentSubagents. Refusals are texts for the model.
   */
  begin(parentId: string, args: { role: string; name?: string }, existing: Iterable<AgentInstance> = []): SpawnCheck {
    const parent = this.roleOf(parentId)
    if (!parent) return { ok: false, message: 'You are not part of this run\'s org chart, so you cannot spawn.' }
    if (!parent.canSpawn) return { ok: false, message: `The org chart does not let ${parent.slug} spawn subagents. Do the work yourself.` }
    const allowed = this.allowedSlugs(parent)
    const target = this.findRole(args.role)
    if (!target || !parent.spawnable.includes(target.id)) {
      return {
        ok: false,
        message: `The org chart does not let ${parent.slug} spawn "${args.role || '(unspecified)'}". Allowed role values: ${allowed.join(', ') || 'none'}.`
      }
    }
    const depth = this.depthOf(parentId) + 1
    if (depth > this.opts.maxDepth) {
      return { ok: false, message: `Subagent depth limit reached (maxSubagentDepth ${this.opts.maxDepth}). ${parent.slug} cannot spawn another level; do this work yourself or hand it back to your lead.` }
    }
    if (this.liveCount() >= this.opts.maxConcurrent) {
      return { ok: false, message: `Concurrent subagent limit reached (${this.opts.maxConcurrent} running). Wait for a report to finish (its result arrives as a message), then spawn again.` }
    }
    // UI overhaul caps (one decision for every adapter, spawnCaps.ts). Counted from the members, which hold a spawn from
    // begin() on (parallel calls included) and every bridged report; a parked agent is not live for the role count, as for
    // the concurrency limit above (it waits on its own reports and must not block them).
    // Plan first ('approve'): RunManager's refusal while the plan has no approval, ahead of the caps.
    const planRefused = this.opts.planRefusal?.()
    if (planRefused) return { ok: false, message: planRefused }
    const capped = spawnCapRefusal({
      project: this.opts.project?.() ?? {},
      roles: this.opts.roles,
      roleId: target.id,
      agents: [...this.members.values()].map((m) => ({ id: m.id, roleId: m.role.id, state: m.live && !m.parked ? 'thinking' : 'done' })),
      extraAgents: this.opts.extraAgents?.() ?? []
    })
    if (capped) return { ok: false, message: capped }
    const name = args.name?.trim()
    if (name) {
      if (!HANDLE_PATTERN.test(name)) return { ok: false, message: `The name "${name}" is not a valid handle. Use letters, digits, - _ . (at most 41 characters).` }
      if (this.handleInUse(name, existing)) {
        return { ok: false, message: `The handle "${name}" is already in use or reserved. Choose another name.` }
      }
    }
    const { handle } = spawnHandle(this.handles, target.slug, name)
    const id = newId('cx')
    this.members.set(id, { id, role: target, parentId, depth, handle, live: true })
    this.lastListKey.delete(parentId)
    return { ok: true, id, role: target, parentId, depth, handle }
  }

  /** Prefer the specialist's handle while keeping an already valid reservation on collision. */
  preferHandle(plan: SpawnPlan, name: string, existing: Iterable<AgentInstance>): string {
    const member = this.members.get(plan.id)
    if (!member || member.handle === name) return plan.handle
    if (!HANDLE_PATTERN.test(name) || this.handleInUse(name, existing, plan.id)) return member.handle
    this.handles.reserve(name)
    member.handle = name
    return name
  }

  /**
   * A bridged report started (RuntimeContext.bridge): the reservation from begin() takes the agent id and handle the
   * harness gave it, so it counts as a live report (concurrency, depth) until finish(agentId).
   */
  adopt(reservedId: string, agentId: string, handle: string): void {
    const m = this.members.get(reservedId)
    if (!m) return
    this.members.delete(reservedId)
    this.members.set(agentId, { ...m, id: agentId, handle })
    this.lastListKey.delete(m.parentId)
  }

  /** Spawn failed after begin(): forget the reservation. */
  abort(agentId: string): void {
    const m = this.members.get(agentId)
    if (m) this.lastListKey.delete(m.parentId)
    this.members.delete(agentId)
  }

  /** The agent's turn ended (it reported). */
  finish(agentId: string): void {
    const m = this.members.get(agentId)
    if (m) {
      m.live = false
      m.parked = false
      this.lastListKey.delete(m.parentId)
    }
  }

  /** The agent got a message and works again. */
  wake(agentId: string): void {
    const m = this.members.get(agentId)
    if (m) {
      m.live = true
      m.parked = false
      this.lastListKey.delete(m.parentId)
    }
  }

  /**
   * Record a `list_team` call by `callerId`. Returns `repeated: true` when `callerId` already polled `list_team`
   * with the exact same non-empty set of live children still running. Callers with no live children never repeat.
   */
  recordListPoll(callerId: string): { repeated: boolean; liveChildren: string[] } {
    const liveChildren = this.liveChildren(callerId).sort()
    if (!liveChildren.length) {
      this.lastListKey.delete(callerId)
      return { repeated: false, liveChildren }
    }
    const key = liveChildren.join(',')
    const repeated = this.lastListKey.get(callerId) === key
    this.lastListKey.set(callerId, key)
    return { repeated, liveChildren }
  }

  /** Spawned agents of `parentId` still working (parked ones included), oldest first. */
  liveChildren(parentId: string): string[] {
    return [...this.members.values()].filter((m) => m.live && m.parentId === parentId).map((m) => m.id)
  }

  /** Every spawned agent still working (parked ones included). */
  liveIds(): Set<string> {
    return new Set([...this.members.values()].filter((m) => m.live).map((m) => m.id))
  }

  /** Ids of the spawned agents, oldest first. */
  ids(): string[] {
    return [...this.members.keys()]
  }
}

// ---------- tool calls ----------

export interface SpawnRequest extends SpawnPlan {
  brief: string
  description?: string
  /** The dynamic tool call id that spawned it (AgentInstance.spawnToolUseId). */
  callId: string
  /** The tier and / or effort stated on the spawn_report call (run staffing); the host resolves them; a bridged host forwards them to the bridge, which resolves them on the child's connection. */
  onCall?: { tier?: ModelTier; effort?: Effort }
  /** Context pack (split-execution 3.2): paths the lead read, inlined by the host into the first message (contextPack.ts). */
  files?: string[]
  /** An isolated local specialist. Its host must start it with the restricted context and tool set. */
  isolated?: boolean
}

export interface SpawnedReport {
  handle?: string
  staffing?: string
  note?: string
  pack?: string
}

/** What the session provides to the network's tool handlers. */
export interface NetworkHost {
  agents(): Iterable<AgentInstance>
  /** Create the thread (and worktree), register the agent and start its first turn. Throws an Error with a model-readable message. */
  spawn(req: SpawnRequest): Promise<SpawnedReport | void>
  /**
   * After a successful spawn by `callerId` of `roleId`: one more line for the result (the one-report-and-waiting note,
   * waitingNote.ts), or undefined. Never a refusal.
   */
  afterSpawn?(callerId: string, roleId: string): string | undefined
  /** Hand `text` to the agent: steer its running turn, or start one. */
  deliver(toAgentId: string, text: string): Promise<void>
  /** Draw the message on the canvas and keep a copy in the sender's transcript. */
  announce(m: AgentMessage, transcriptText: string): void
  /**
   * Multi-provider org charts: the connection name when `role` is bridged (RuntimeContext.bridge.roles()), else
   * undefined. A bridged role is never started as a thread; spawn_report routes it to spawnBridged.
   */
  bridgedRole?(role: Role): { connectionName: string } | undefined
  /**
   * Start a bridged report through RuntimeContext.bridge.spawn. Resolves with the harness's agent id and handle once the
   * child exists, after moving the reservation `req.id` to that id (CodexAgentNetwork.adopt, synchronously, so a fast
   * finish is never lost); its final report reaches the parent later as a harness message. Throws a model-readable refusal.
   */
  spawnBridged?(req: SpawnRequest & { name?: string }): Promise<{ agentId: string; handle: string }>
  /** Bridged reports still working, for list_team (they are not threads of this session). */
  bridgedAgents?(): Iterable<{ handle: string; roleSlug: string; connectionName: string }>
  /**
   * Block a repeated `list_team` poll by `callerId` until one of its live reports finishes (or the session interrupts/ends),
   * preventing busy-poll loops from burning tokens while slow/bridged reports run.
   */
  waitForReportChange?(callerId: string): Promise<'changed' | 'interrupted'>
}

export interface ToolOutcome {
  text: string
  success: boolean
}

/** A longer report is delivered as its head and tail with a notice of what was left out. */
export const REPORT_HANDBACK_MAX_CHARS = 16_000
const REPORT_ERROR_MAX_CHARS = 500
const receiptIdentity = {
  agentId: z.string().min(1).max(200),
  handle: z.string().min(1).max(200).optional()
}
const receiptSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('spawn_report'), status: z.literal('spawned'), ...receiptIdentity, isolated: z.boolean(), bridged: z.boolean() }),
  z.object({ kind: z.literal('message_agent'), status: z.literal('delivered'), ...receiptIdentity }),
  z.object({ kind: z.literal('bridged_report'), status: z.enum(['completed', 'failed', 'stopped']), agentId: receiptIdentity.agentId }),
  z.object({
    kind: z.literal('report'),
    status: z.enum(['completed', 'failed', 'stopped']),
    ...receiptIdentity,
    resultChars: z.number().int().min(0).max(REPORT_HANDBACK_MAX_CHARS),
    truncated: z.boolean()
  })
])

/** Codex carries receipts in text. Invalid metadata leaves the human text usable after dispatch. */
function receiptLine(data: z.input<typeof receiptSchema>): string {
  const validated = receiptSchema.safeParse(data)
  const receipt = validated.success ? validated.data : { kind: 'unavailable' }
  const json = JSON.stringify({ version: 1, ...receipt }).replace(/[\u0085\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
  return 'OrgAI: ' + json
}

function withReceipt(text: string, data: z.input<typeof receiptSchema>): string {
  return text + '\n\n' + receiptLine(data)
}

/** Append after redaction of the bridged report's human text so the receipt stays a complete final line. */
export function bridgedReceipt(agentId: string, status: 'completed' | 'failed' | 'stopped'): string {
  return receiptLine({ kind: 'bridged_report', status, agentId })
}

function fail(text: string): ToolOutcome {
  return { text, success: false }
}

function agentLine(a: AgentInstance): string {
  const label = a.id === ROOT_AGENT_ID ? 'main (the orchestrator)' : (a.handle ?? a.id)
  return `${label} · ${a.roleSlug} · ${a.state}${a.activity ? ` — ${a.activity}` : ''}`
}

/** Run one network tool call by `callerId`. Never throws; failures are texts for the model. */
export async function callNetworkTool(
  net: CodexAgentNetwork,
  host: NetworkHost,
  callerId: string,
  callId: string,
  tool: string,
  args: unknown
): Promise<ToolOutcome> {
  try {
    tool = canonicalNetworkTool(tool) ?? tool
    const runningLines = (): string[] => {
      const lines = [...host.agents()].filter((a) => a.id !== callerId && a.state !== 'done' && a.state !== 'error').map(agentLine)
      for (const b of host.bridgedAgents?.() ?? []) lines.push(`${b.handle} · ${b.roleSlug} · running on ${b.connectionName} (its final report arrives as a harness message; it cannot receive messages)`)
      return lines
    }
    if (tool === NETWORK_TOOLS.list) {
      const poll = net.recordListPoll(callerId)
      if (!poll.repeated) {
        const lines = runningLines()
        if (!lines.length) return { text: 'No other agents are running.', success: true }
        const waitNote = poll.liveChildren.length > 0
          ? '\n\nDo not poll list_team or git to wait; end your turn now with no further tool calls and the harness will wake you when a report finishes.'
          : ''
        return { text: `Running now:\n${lines.join('\n')}${waitNote}`, success: true }
      }
      if (host.waitForReportChange) {
        const outcome = await host.waitForReportChange(callerId)
        const lines = runningLines()
        if (outcome === 'interrupted') {
          return { text: lines.length ? `Running now:\n${lines.join('\n')}\n\nWaiting interrupted.` : 'No other agents are running.', success: true }
        }
        return {
          text: lines.length
            ? `Updated running agents (a report finished; check the harness message):\n${lines.join('\n')}\n\nDo not poll list_team; end your turn if waiting on the rest.`
            : 'No other agents are running. Your report finished and was delivered as a harness message.',
          success: true
        }
      }
      const lines = runningLines()
      return {
        text: `STOP POLLING: your report(s) are still working:\n${lines.join('\n')}\n\nEnd your turn now with no further tool calls; the harness delivers each report automatically when it finishes.`,
        success: false
      }
    }
    if (tool === NETWORK_TOOLS.message) {
      const parsed = messageArgs.safeParse(args)
      if (!parsed.success) return fail(`message_agent needs {to, message}: ${parsed.error.issues.map((i) => i.message).join('; ')}`)
      const agents = [...host.agents()]
      const m = mapSendMessage(callerId, { to: parsed.data.to, message: parsed.data.message }, agents)
      if (!m || !m.to) {
        const live = agents.filter((a) => a.id !== callerId && a.state !== 'done' && a.state !== 'error').map((a) => (a.id === ROOT_AGENT_ID ? 'main' : (a.handle ?? a.id)))
        return fail(`No agent named "${parsed.data.to}" is reachable. ${live.length ? `Reachable now: ${live.join(', ')}.` : 'Nobody else is running.'} (The orchestrator is "main".)`)
      }
      const target = agents.find((a) => a.id === m.to)
      if (target?.state === 'error') return fail(`${m.toHandle} ended with an error and cannot receive messages.`)
      const from = agents.find((a) => a.id === callerId)
      const sender = callerId === ROOT_AGENT_ID ? 'the orchestrator' : (from?.handle ?? from?.roleSlug ?? callerId)
      host.announce(m, messageTranscriptText(m))
      net.wake(m.to)
      await host.deliver(m.to, `Message from ${sender}:\n${parsed.data.message}`)
      return {
        text: withReceipt(`Delivered to ${m.toHandle}.`, {
          kind: 'message_agent', status: 'delivered', agentId: m.to, handle: m.to === ROOT_AGENT_ID ? 'main' : target?.handle
        }),
        success: true
      }
    }
    if (tool === NETWORK_TOOLS.spawn) {
      const parsed = spawnArgs.safeParse(args)
      if (!parsed.success) return fail(`spawn_report needs {role, brief}: ${parsed.error.issues.map((i) => i.message).join('; ')}`)
      const check = net.begin(callerId, { role: parsed.data.role, name: parsed.data.name }, host.agents())
      if (!check.ok) return fail(check.message)
      // A bridged role runs in its own child session on another connection (RuntimeContext.bridge), never as a thread.
      let bridged: { connectionName: string } | undefined
      try {
        bridged = host.bridgedRole?.(check.role)
      } catch (e) {
        net.abort(check.id)
        throw e
      }
      const isolated = parsed.data.isolated === true
      if (isolated && (bridged || canWrite(check.role) || check.role.canSpawn)) {
        net.abort(check.id)
        return fail('An isolated report must be a local Codex role without write tools or permission to spawn.')
      }
      if (bridged) {
        // Same cap and wording as delegate_agent (the brief becomes the child's first message).
        if (parsed.data.brief.trim().length > BRIDGE_BRIEF_MAX_CHARS) {
          net.abort(check.id)
          return fail(`REFUSED: the brief is longer than ${BRIDGE_BRIEF_MAX_CHARS} characters. Shorten it.`)
        }
        if (!host.spawnBridged) {
          net.abort(check.id)
          return fail(`Could not start ${check.role.slug}: it runs on ${bridged.connectionName}, which this session cannot reach.`)
        }
        let started: { agentId: string; handle: string }
        try {
          const name = parsed.data.name?.trim()
          started = await host.spawnBridged({ ...check, brief: parsed.data.brief, description: parsed.data.description, callId, ...(name ? { name } : {}), ...(parsed.data.tier || parsed.data.effort ? { onCall: { ...(parsed.data.tier ? { tier: parsed.data.tier } : {}), ...(parsed.data.effort ? { effort: parsed.data.effort } : {}) } } : {}) })
        } catch (e) {
          net.abort(check.id)
          return fail(`Could not start ${check.role.slug}: ${(e as Error).message}`)
        }
        // The host already moved the reservation to the harness's agent id (CodexAgentNetwork.adopt) when the child started.
        const unpacked = parsed.data.files?.length ? ` The files you named were not inlined: it runs in its own session on ${bridged.connectionName}; put what it needs in the brief.` : ''
        return {
          text: withReceipt(
            `Spawned ${started.handle} (${check.role.slug}) on ${bridged.connectionName}. It works in the background in its own session; its final report arrives as a message from the harness. It cannot receive message_agent while it runs. If you have no independent work left, end your turn now with no further tool calls; do not poll list_team or git.${unpacked}${afterSpawnLine(host, callerId, check.role.id)}`,
            { kind: 'spawn_report', status: 'spawned', agentId: started.agentId, handle: started.handle, isolated: false, bridged: true }
          ),
          success: true
        }
      }
      const onCall: { tier?: ModelTier; effort?: Effort } = {}
      if (parsed.data.tier) onCall.tier = parsed.data.tier
      if (parsed.data.effort) onCall.effort = parsed.data.effort
      let started: SpawnedReport | void
      try {
        const files = parsed.data.files
        started = await host.spawn({ ...check, brief: parsed.data.brief, description: parsed.data.description, callId, ...(onCall.tier || onCall.effort ? { onCall } : {}), ...(files?.length ? { files } : {}), ...(isolated ? { isolated } : {}) })
      } catch (e) {
        net.abort(check.id)
        return fail(`Could not start ${check.role.slug}: ${(e as Error).message}`)
      }
      const { handle = check.handle, staffing, note, pack } = started ?? {}
      return {
        text: withReceipt(
          `Spawned ${handle} (${check.role.slug})${staffing ? ` on ${staffing}` : ''}. It works in the background; its final report arrives as a message from the harness. Message it with message_agent({to: "${handle}"}) while it runs. If you have no independent work left, end your turn now with no further tool calls; do not poll list_team or git.${note ? ` ${note}` : ''}${pack ? ` ${pack}` : ''}${afterSpawnLine(host, callerId, check.role.id)}`,
          { kind: 'spawn_report', status: 'spawned', agentId: check.id, handle, isolated, bridged: false }
        ),
        success: true
      }
    }
    return fail(`Unknown tool ${tool}.`)
  } catch (e) {
    return fail((e as Error).message)
  }
}

export { resolveRecipient }

/** host.afterSpawn's line with a leading space, or ''. A throw is ignored: the spawn already happened. */
function afterSpawnLine(host: NetworkHost, callerId: string, roleId: string): string {
  try {
    const line = host.afterSpawn?.(callerId, roleId)
    return line ? ` ${line}` : ''
  } catch {
    return ''
  }
}

// ---------- report delivery ----------

/** `text` as is when it fits REPORT_HANDBACK_MAX_CHARS, else its first and last part around a one-line notice (no surrogate pair is split). */
export function capHandback(text: string): string {
  if (text.length <= REPORT_HANDBACK_MAX_CHARS) return text
  const half = Math.floor((REPORT_HANDBACK_MAX_CHARS - 200) / 2)
  const safe = (t: string, end: 'head' | 'tail'): string => {
    const c = end === 'head' ? t.charCodeAt(t.length - 1) : t.charCodeAt(0)
    if (end === 'head' && c >= 0xd800 && c <= 0xdbff) return t.slice(0, -1)
    if (end === 'tail' && c >= 0xdc00 && c <= 0xdfff) return t.slice(1)
    return t
  }
  const head = safe(text.slice(0, half), 'head')
  const tail = safe(text.slice(text.length - half), 'tail')
  return `${head}\n\n[... ${text.length - head.length - tail.length} characters of the report left out; the beginning and the end are shown ...]\n\n${tail}`
}

/** The final line is the report receipt. resultChars counts UTF-16 units at the end of the human text, before
 * the two separator newlines, so the result is included once even when it contains receipt-like lines.
 */
export function reportMessage(
  child: Pick<AgentInstance, 'id' | 'handle' | 'name' | 'roleSlug'>,
  outcome: { status: 'completed' | 'failed'; result?: string; error?: string } | { status: 'stopped' }
): string {
  const who = `${child.handle ?? child.roleSlug} (${child.name})`
  if (outcome.status === 'stopped') {
    return withReceipt(`Harness: report from ${who}: it was stopped by the user before it finished.`, {
      kind: 'report', status: 'stopped', agentId: child.id, handle: child.handle, resultChars: 0, truncated: false
    })
  }
  const raw = outcome.status === 'failed' ? outcome.result ?? '' : outcome.result?.trim() ?? ''
  const result = capHandback(raw)
  const error = outcome.error && outcome.error.length > REPORT_ERROR_MAX_CHARS
    ? outcome.error.slice(0, REPORT_ERROR_MAX_CHARS - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
    : outcome.error
  const text = outcome.status === 'failed'
    ? `Harness: report from ${who}: it failed${error ? ` (${error})` : ''}. ${result ? `Its last words:\n${result}` : 'It left no result.'}`
    : `Harness: report from ${who}:\n\n${result || '(it finished without a written report)'}`
  return withReceipt(text, {
    kind: 'report', status: outcome.status, agentId: child.id, handle: child.handle,
    resultChars: result.length, truncated: raw.length > REPORT_HANDBACK_MAX_CHARS
  })
}

/** First message of a child's thread. */
export function childFirstMessage(parentLabel: string, brief: string): string {
  return `${brief.trim()}\n\n---\nYou were spawned by ${parentLabel}. When you are done, finish with your final report as your last message; the harness delivers it to ${parentLabel}.`
}

// ---------- worktrees ----------

function git(cwd: string, args: string[]): Promise<{ ok: boolean; out: string; err: string }> {
  // By absolute path (review H1): a bare 'git' is searched in the cwd (the checkout) first on Windows.
  const bin = gitExecutable()
  if (!bin) return Promise.resolve({ ok: false, out: '', err: 'git was not found on PATH.' })
  return new Promise((resolve) => {
    const child = execFile(bin, args, { cwd, env: scrubControlEnv(process.env), windowsHide: true, timeout: 60_000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ ok: !error, out: String(stdout).trim(), err: String(stderr ?? error?.message ?? '').trim() })
    })
    // Ended with the host at the shutdown's hard limit (cli-standalone.md 4.3).
    trackChildProcess(child, 'git')
  })
}

/**
 * Create the isolated worktree for a spawned writer, where Claude Code would: `<cwd>/.claude/worktrees/agent-<id>`
 * on branch `worktree-agent-<id>` cut from the HEAD of `cwd` (the repo root, or the parent's worktree for nested
 * isolation), so worktrees.ts (findWorktree, integrateWorktree, pendingWorktrees) and maintenance recognise it.
 */
export async function createAgentWorktree(cwd: string, agentId: string): Promise<{ path: string; branch: string }> {
  const branch = `worktree-agent-${agentId}`
  const path = join(cwd, '.claude', 'worktrees', `agent-${agentId}`)
  const res = await git(cwd, ['worktree', 'add', '-b', branch, path, 'HEAD'])
  if (!res.ok) throw new Error(`git worktree add failed: ${res.err || res.out}`)
  return { path, branch }
}
