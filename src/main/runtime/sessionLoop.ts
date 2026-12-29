import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { compareTier, effectiveRoleStaffing, effectiveSubagentLimits, effortOptionsFor } from '@shared/defaults'
import { stepViews, unfinishedWork } from '@shared/planGraph'
import { rankWork, type WorkSignals } from '@shared/workOrder'
import { assessWork, assessmentRequest, evidenceState, needsReplay, workEvidence } from './workAssessment'
import { classifyFailure } from './recoveryPolicy'
import { requestedReviewers, reviewHandoff, fields } from './specialistReview'
import { checkFields, deliveryIntent, deliveryNote, expectsUserUpdate, isFollowupDecision, replacesTask, type DeliveryIntent } from './deliveryIntent'
import { classifyTask, directReviewSignal } from '@shared/learningRouter'
import { PROCEDURE_STEPS, type ProjectMemory } from '@shared/projectMemory'
import type { LearningSnapshot } from '@shared/learning'
import { chooseProcedure, measuredMinutes, measuredWorkers, orderedWork, procedureText, suggestedComplexity, uncheckedSequences, type Procedure } from './projectMemory'
import { EFFORTS, MODEL_TIERS, SPECIALIST_COMPLEXITIES, type AgentInstance, type Role, type RunPlan,
  type RunRecord, type SessionLoopSnapshot, type SessionSpecialist } from '@shared/types'
import { hiddenCharProblem } from '../capabilities/sanitize'
import { profileDefaultsFor } from '../store/staffingProfile'
import { maskKeyLike } from './codexAppServer'
import { isLiveAgent } from './activity'
import { decideWithStrongerGate, resolveStaffing, roleModelTier } from './staffing'
import { ROOT_AGENT_ID, type RunConnection, type RuntimeContext } from './types'
import type { SessionLoopPort, SpecialistLaunch, SpecialistReservation, SpecialistSpawn } from './sessionLoopApi'

/** The controller cannot run commands, grant tools, edit the roster or spend on a separate model. */
export const specialistInput = z.object({
  action: z.enum(['prepare', 'revise', 'release', 'guide', 'accept', 'retry', 'retire', 'status', 'models']),
  id: z.string().max(32).optional(),
  name: z.string().trim().min(1).max(72).optional(),
  role: z.string().trim().min(1).max(120).optional(),
  objective: z.string().trim().min(1).max(600).optional(),
  method: z.string().trim().min(1).max(1600).optional(),
  procedure: z.array(z.enum(PROCEDURE_STEPS)).min(1).max(5).optional(),
  sources: z.array(z.string().regex(/^m[1-9]\d{0,7}$/)).max(6).optional(),
  check: z.string().trim().min(1).max(500).optional(),
  when: z.string().trim().min(1).max(320).optional(),
  handoff: z.string().trim().min(1).max(1200).optional(),
  inputLines: z.array(z.number().int().min(1).max(100000)).min(1).max(12).optional(),
  summary: z.string().trim().min(1).max(140).optional(),
  step: z.string().max(32).optional(),
  after: z.array(z.string().max(32)).max(16).optional(),
  tier: z.enum(MODEL_TIERS).optional(),
  complexity: z.enum(SPECIALIST_COMPLEXITIES).optional(),
  model: z.string().trim().min(1).max(200).optional(),
  effort: z.enum(EFFORTS).optional(),
  evidence: z.string().trim().min(1).max(600).optional(),
  reuse: z.string().max(32).optional()
}).strict()

type Input = z.infer<typeof specialistInput>

/** Only emit schema names we own. Raw validation issues can contain
 * arguments, credentials and arbitrary object keys. */
function invalidFields(error: z.ZodError): string {
  const first = error.issues[0]
  const key = first?.path[0]
  const prefix = 'Invalid specialist fields. '
  if (typeof key !== 'string' || !Object.hasOwn(specialistInput.shape,key))
    return prefix + 'Use only the fields defined by this tool.'
  if (key === 'inputLines') return prefix + 'Use 1 to 12 positive line numbers from the latest user message.'
  if (key === 'handoff') return prefix + 'Keep handoff to 1–1200 characters. Use inputLines for longer source records.'
  if (first.code === 'too_big') return prefix + 'Shorten ' + key + ' to at most ' + first.maximum + '.'
  return prefix + 'Correct ' + key + ' using the tool schema.'
}
interface Method {
  instruction: string
  /** Generic check text generated from cross-run evidence, never a saved prompt. */
  derived?: boolean
  source?: string
  /** A dependency, not a copy of the other worker's unverified instructions. */
  awaiting?: boolean
  sourceVersion?: string
}
interface Item {
  turn: number
  preparedAt: number
  /** Opaque, session-only identity of the command that created this version. */
  operation: string
  /** Never attach an early or superseded observation to a newer result. */
  seenChecks?: Set<string>
  initialLevel?: Input['complexity']
  /** A task-specific estimate supersedes the original plan until that estimate is revised. */
  originalPlanLevel?: Input['complexity']
  explicitAfter: string[]
  taskScope?: string
  reasoningRetry: boolean
  stateful: boolean
  /** A conditional draft suspended by a new user message can only be
   * released explicitly, with current evidence and a fresh handoff. */
  awaitingUpdate?: boolean
  releasedPending?: Set<string>
  promisedInput?: boolean
  explicitComplexity?: Input['complexity']
  explicit: Pick<Input,'tier'|'model'|'effort'>
  refs: string[]
  procedure?: Procedure
  chosenSteps?: Input['procedure']
  revised: boolean
  view: SessionSpecialist
  roleId: string
  routeKey: string
  planGoal: string
  stepIdentity?: string
  when?: string
  handoff?: string
  inputRevision?: number
  guided?: Set<string>
  guiding?: boolean
  after: Map<string, string>
  /** Once a handoff is complete, reopening it or changing its evidence
   * invalidates every provisional, running or accepted consumer. */
  inputs: Map<string, string>
  method: Method
  /** Invalidated by plan edits and scoped to the version the lead actually activated. */
  reservation?: symbol
  failed?: boolean
  removed?: boolean
  stopUnconfirmed?: boolean
  lastError?: string
  requested: Pick<Input, 'tier' | 'model' | 'effort'>
  /** Prevent resetting a retry allowance by renaming a specialist. */
  job: string
  /** Preserve the first reason even if a changed input returns to its earlier value. */
  recheck?: 'input' | 'scope' | 'dependency' | 'evidence' | 'startup'
  /** Only the active session sees the observation. It never becomes another worker's input. */
  assessment?: { version: string; agentId: string; evidence: string; result: string }
  reviewRound?: number
  /** The report currently being checked. Private to the active assignment. */
  reviewing?: string
  launchToken?: string
  approvedRetry?: string
  retryChoice?: AbortController
  /** Only preflight can yield a slot. A running report is never preempted. */
  yielded?: boolean
  launchEvidence?: Map<string,WorkSignals['evidence']>
  staleReservation?: boolean
  /** Keep the comparison identity during reservation. A cheaper deployment
   * chosen at launch must not make its own slot oscillate. */
  timingWorker?: Pick<SessionSpecialist,'model'|'tier'|'effort'>
}
interface Job { attempts: number; check: string; methods: Set<string>; last: SessionSpecialist }
export interface LoopHost {
  history?(): LearningSnapshot | undefined
  ctx: RuntimeContext
  record: RunRecord
  publish(snapshot: SessionLoopSnapshot): void
  /** Resolves the connection serving the backing role, including bridged roles. */
  route(role: Role): RunConnection | undefined
  available(): boolean
  modelRefusal?(profile: Role, effective: string | undefined): string | undefined
  models?(profile: Role): readonly { id: string; tier: import('@shared/types').ModelTier; inputPerMillion?: number; outputPerMillion?: number }[]
  redact(text: string): string
}

const MAX_ITEMS = 32
const MAX_OPEN = 8
const MAX_ATTEMPTS = 3
const UNCONFIRMED_STOP = 'Stop unconfirmed. Retry Stop or end the session.'
const CLOSED = new Set(['accepted', 'retired'])
const briefMarker = /^@specialist\s+(s[1-9]\d*\.[1-9]\d*)(?:\/([a-f0-9-]+))?(?:\s+([\s\S]*))?$/i
const operationKey = (args: Input) =>
  createHash('sha256').update(JSON.stringify(args)).digest('hex')
const messageKey = (text: string) => createHash('sha256').update(text).digest('hex')
const observationKey = (evidence: string) =>
  createHash('sha256').update(evidence.trim().replace(/\s+/g, ' ')).digest('hex')
const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()
const guard = (ok: unknown, why: string): void => { if (!ok) throw new Error(why) }
const version = (v: SessionSpecialist) => `${v.id}.${v.revision}`
const handle = (v: SessionSpecialist) => {
  const base = v.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 22) || 'specialist'
  return `${base}-${v.id}-${v.revision}`
}
const pending = (v: SessionSpecialist) => ['preparing', 'ready', 'retry'].includes(v.phase)
// Set order and object key order can change on a harmless plan round trip.
const members = (list?: readonly string[]) => [...new Set(list)].sort()
const scopeOf = (s: RunPlan['steps'][number]) =>
  JSON.stringify([s.title, members(s.paths), s.staff?.role, s.staff?.tier, s.staff?.effort])
const identity = (s: RunPlan['steps'][number]) => JSON.stringify([scopeOf(s), members(s.after)])
const completedInput = (s: RunPlan['steps'][number]) => JSON.stringify([s.endedAt, s.note])
const approach = (method: string, handoff?: string, steps?: Input['procedure'], anchors?: string[]) =>
  JSON.stringify([normalize(method), normalize(handoff ?? ''), steps ?? [], [...(anchors ?? [])].sort()])
function returned(agent?: AgentInstance) {
  return agent?.state === 'done' && !!agent.result?.trim() &&
    agent.delegation?.verdict !== 'failed' && !/^(?:stopped|interrupted|failed|cancelled|skipped required reports)\b/i.test(agent.activity) &&
    (!agent.worktree || agent.worktree.status === 'merged' || agent.worktree.status === 'empty')
}

/**
 * Only the active run owns methods and in-flight reservations. A public
 * snapshot can be read from history but cannot cause work to restart.
 */
export class SessionLoop implements SessionLoopPort {
  private reviews = new Map<string, ProjectMemory>()
  private items = new Map<string, Item>()
  private jobs = new Map<string, Job>()
  private regressed = new Set<string>()
  private dispatch?: (launch: SpecialistLaunch) => Promise<void>
  private guideWorker?: import('./sessionLoopApi').SpecialistGuide
  private queued = false
  private handoffWatch?: { pending: Item[]; wake: () => void }
  private sent = new Set<string>()
  private reuseCount = 0
  private ended = false
  private dirty = false
  private sequence = 0
  private askedForEvidence = false
  private reviewerTarget?: number
  private format?: DeliveryIntent
  private followup?: { key: string; format?: DeliveryIntent; reviewers?: number }
  private reviewedClose = false
  private hintedAt = 0
  private inputRevision = 1
  private turnStart: number
  private requestText?: string
  private userOrigin = true
  private taskStart = 1

  constructor(private host: LoopHost) {
    this.requestText = host.ctx.prompt
    this.reviewerTarget = requestedReviewers(this.requestText)
    this.format = deliveryIntent(this.requestText)
    this.turnStart = host.record.transcript.length
  }

  private safeText(text: string) {
    return this.host.redact(text) === text && maskKeyLike(text) === text
  }

  /** Resolve only explicitly selected lines of the current user message.
   * No hidden context, transcript, file or other connection is a source. */
  private selectedInput(args: Input, role: Role) {
    if (!args.inputLines) return args.handoff
    const root = this.root()
    if (!root || this.routeKey(root) !== this.routeKey(role) || !this.requestText)
      throw new Error('Request lines are available only for the current message on the lead’s connection.')
    const lines = this.requestText.split(/\r\n|\n|\r/)
    const selected = [...new Set(args.inputLines)].sort((a,b) => a - b)
    guard(selected.at(-1)! <= lines.length, 'Choose existing lines in the current user message, starting at 1.')
    const facts = selected.map(n => lines[n - 1]).join('\n')
    const packet = [facts, args.handoff].filter(Boolean).join('\n')
    guard(facts.trim() && packet.length <= 2400 && !hiddenCharProblem('selected facts', packet, { multiline: true }) &&
      this.safeText(packet), 'Choose a shorter, nonempty excerpt without credentials or hidden characters.')
    return packet
  }

  /** The active controller owns dispatch identity. Never infer authority
   * from a history file, a role slug or a provider-supplied display name. */
  ownsWorker(id: string): boolean {
    for (const item of this.items.values()) if (item.view.workers?.includes(id)) return true
    return false
  }

  connect(dispatch: (launch: SpecialistLaunch) => Promise<void>, guide?: import('./sessionLoopApi').SpecialistGuide): void {
    guard(!this.dispatch && !this.ended, 'This session already has a specialist dispatcher.')
    this.dispatch = dispatch
    this.guideWorker = guide
    this.schedule()
  }

  private routeKey(role: Role) {
    const route = this.host.route(role)
    return JSON.stringify([route?.connection ?? this.ctx.run.connection, route?.adapter ?? this.ctx.project.provider.id])
  }

  /** A reservation occupies a place even while its permission card is open.
   * An agent visible before its first turn must not count twice. */
  private freeSlots(profileId?: string, reserving?: Item) {
    const ownHandle = reserving?.reservation && !reserving.view.agentId ? handle(reserving.view) : undefined
    const live = Object.values(this.host.record.agents).filter(a => a.id !== ROOT_AGENT_ID && isLiveAgent(a) &&
      (!ownHandle || a.handle !== ownHandle))
    const handles = new Set(live.map(a => a.handle))
    // Include asynchronous preflight (evidence and approval) in capacity.
    // A caller claiming its own reservation must not count it a second time.
    const pendingStarts = [...this.items.values()].filter(i => i !== reserving &&
      (i.reservation || (i.launchToken && pending(i.view))) && !handles.has(handle(i.view)))
    const global = effectiveSubagentLimits({ ...this.ctx.project, roles: this.ctx.roles }).concurrency - live.length - pendingStarts.length
    const cap = profileId && this.profiles().find(r => r.id === profileId)?.maxConcurrent
    if (!cap) return global
    const same = live.filter(a => a.roleId === profileId).length +
      pendingStarts.filter(i => i.roleId === profileId).length
    return Math.min(global, cap - same)
  }

  /** Rank the complete unfinished graph. A ready report can be the only
   * route to a more important result that is still waiting on it. */
  private ordered(plan: RunPlan) {
    const active = [...this.items.values()].filter(i => !CLOSED.has(i.view.phase))
    const attached = new Map(active.filter(i => i.view.stepId).map(i => [i.view.stepId!, i]))
    const node = (id: string, after?: readonly string[], work?: WorkSignals, item?: Item) => ({
      id, work, item, waitingSince:item?.preparedAt,
      after:item ? [...new Set([...(after ?? []), ...item.after.keys()])] : after
    })
    const now = Date.now()
    // No history lookup on the usual untimed path. Never mutate the plan,
    // overwrite a current estimate or put historic measurements in a prompt.
    const timing = plan.steps.some(s => !!s.work?.dueAt) ? this.host.history?.() : undefined
    const graph = unfinishedWork(plan).map(s => {
      const item = attached.get(s.id)
      let work = s.work
      if (timing?.policy.mode === 'adaptive' && !work?.minutes && item?.procedure &&
          (pending(item.view) || item.view.phase === 'starting')) {
        const {model,tier,effort} = item.timingWorker ?? item.view
        const role = this.profiles().find(r => r.id === item.roleId)
        const connection = role && (this.host.route(role)?.connection ?? this.ctx.run.connection)
        if (model && tier && effort && connection) {
          const minutes = measuredMinutes(timing,item.procedure,{model,tier,effort},connection,
            this.ctx.staffingGoal ?? 'balanced',now)
          if (minutes) work = {...work,minutes}
        }
      }
      return node(s.id,s.after,work,item)
    })
    const included = new Set(graph.map(n => n.item))
    for (const i of active) if (!included.has(i)) graph.push(node('@' + i.view.id, [], undefined, i))
    return rankWork(graph, now).flatMap(({task,reason}) => task.item ? [{item:task.item,reason}] : [])
  }

  private candidates(plan: RunPlan, reserving?: Item) {
    return this.ordered(plan).filter(({item:i}) =>
      !i.when && ((i === reserving && i.view.phase === 'starting') ||
        ((!i.launchToken || i === reserving) && !i.reservation && (i.view.phase === 'ready' || i.view.phase === 'retry'))) &&
      this.freeSlots(i.roleId, reserving) > 0)
  }

  /** A plan update can arrive during a source check or the adapter handoff.
   * Keep the slot only if this item would still fit in the current wave. */
  private yieldsToAnother(item: Item, plan: RunPlan): boolean {
    if (![...this.items.values()].some(i => i !== item && !i.when && !i.launchToken && !i.reservation &&
        (i.view.phase === 'ready' || i.view.phase === 'retry'))) return false
    const ready = this.candidates(plan,item)
    const index = ready.findIndex(row => row.item === item)
    if (index <= 0) return false
    return index >= this.freeSlots(undefined,item) ||
      ready.slice(0,index).filter(row => row.item.roleId === item.roleId).length >= this.freeSlots(item.roleId,item)
  }

  /** Coalesce synchronous plan, staffing and worker events. Never poll for
   * an opening. Re-evaluate gates immediately before the adapter takes over. */
  private schedule() {
    if (!this.dispatch || this.queued || this.ended || !this.items.size) return
    this.queued = true
    queueMicrotask(() => {
      this.queued = false
      if (this.ended || !this.dispatch || !this.host.available() || this.ctx.autoContinue === false ||
          this.plan?.status !== 'active' || this.ctx.pendingInteractions() || this.ctx.planSpawnRefusal?.()) return
      let room = this.freeSlots()
      if (room <= 0) return
      const plan = this.plan
      for (const i of this.items.values()) this.refresh(i)
      const candidates = this.candidates(plan)
      const positions = new Map([...this.items.values()].map((item,index) => [item,index]))
      for (const {item:i,reason} of candidates) {
        if (room <= 0 || this.ctx.pendingInteractions() || !this.host.available()) break
        if (i.launchToken || i.reservation || i.when || !['ready', 'retry'].includes(i.view.phase) || this.freeSlots(i.roleId) <= 0) continue
        const displaced = candidates.some(({item}) => !item.launchToken && positions.get(item)! < positions.get(i)!)
        const contested = room < candidates.length ||
          this.freeSlots(i.roleId) < candidates.filter(row => row.item.roleId === i.roleId).length
        this.change(i, {priorityReason:contested && displaced && reason !== 'plan-order' ? reason : undefined})
        room--
        void this.launch(i, this.dispatch)
      }
      this.publish()
    })
  }

  private async launch(i: Item, dispatch: (launch: SpecialistLaunch) => Promise<void>) {
    const v = i.view
    i.launchToken = randomUUID()
    try {
      const previous = this.jobs.get(i.job)?.last
      const role = this.profiles().find(r => r.id === i.roleId)
      if (previous?.tier && role && this.ctx.project.askBeforeStrongerModel) {
        const requested = this.proposal(role, i.requested, v.complexity, true)
        const resolved = this.choice(role, requested)
        if (resolved.tier && compareTier(resolved.tier, previous.tier) > 0) {
          // The previous attempt may have cost less than the role's
          // ceiling. The adapter's ordinary ceiling check cannot see this.
          const target = JSON.stringify([resolved.tier, resolved.model, role])
          const controller = i.retryChoice = new AbortController()
          const decision = await decideWithStrongerGate({
            role: { name: v.name, tier: previous.tier, model: previous.tier },
            project: this.ctx.project,
            decide: keep => ({ resolved, keep }), cancel: () => {},
            ask: (card, signal) => this.ctx.requestQuestion({ agentId: ROOT_AGENT_ID, ...card },
              { signal: AbortSignal.any([signal, controller.signal]) }),
            log: (level, message) => this.ctx.emit({ type: 'log', runId: this.ctx.run.id, level, message })
          })
          if (controller.signal.aborted || this.ended || this.items.get(v.id) !== i || v.phase !== 'retry') return
          if (decision.keep) i.requested = { tier: decision.keep, effort: previous.effort }
          else i.approvedRetry = target
        }
      }
      if (i.refs.length && !await this.ctx.projectMap?.check(i.refs)) {
        if (!this.ended && this.items.get(v.id) === i && !v.agentId) {
          this.change(i, { phase:'blocked',note:'Project evidence changed. Look up the current sources and revise this assignment.' })
          this.publish()
        }
        return
      }
      if (this.ended || this.items.get(v.id) !== i || i.when || (v.phase !== 'ready' && v.phase !== 'retry') ||
          !this.host.available() || this.ctx.pendingInteractions() || this.plan?.status !== 'active') return
      if (this.plan && this.yieldsToAnother(i,this.plan)) {
        i.yielded = true
        return
      }
      await dispatch({ roleId: i.roleId, role: v.role, name: v.name, handle: handle(v),
        marker: `@specialist ${version(v)}/${i.launchToken}` })
      if (!i.reservation && !v.agentId) throw new Error('No worker registered')
    } catch {
      if (this.ended || this.items.get(v.id) !== i || v.agentId || i.yielded || i.when || v.phase === 'preparing') return
      delete i.reservation
      // Adapter errors may contain private URLs or tool input. Keep the
      // detailed provider log in its own redacted channel.
      this.change(i, { phase: 'blocked', note: 'Could not start this assignment. Review its access and staffing.' })
      this.publish()
    } finally {
      delete i.launchToken
      delete i.retryChoice
      if (i.yielded) {
        delete i.yielded
        delete i.approvedRetry
        this.change(i, {priorityReason:undefined})
      }
      // Preflight was consuming capacity. Release it even on stale evidence
      // or a refusal, so an independent item can start without another event.
      if (!this.ended && !v.agentId && !i.reservation) {
        this.publish()
        this.schedule()
      }
      this.notifyHandoff()
    }
  }

  private get ctx() { return this.host.ctx }
  private get plan() { return this.ctx.getPlan() }

  private root() {
    return this.ctx.roles.find(r => r.reportsTo === null)
  }

  private profiles() {
    const root = this.root()
    return root?.canSpawn ? this.ctx.roles.filter(r => r !== root && root.spawnable.includes(r.id)) : []
  }

  private assertReady(): RunPlan {
    const plan = this.plan
    guard(!this.ended && this.host.available() && this.ctx.autoContinue !== false,
      'This run cannot start or change a specialist right now.')
    guard(plan?.status === 'active', 'Set an active work plan first.')
    const refusal = this.ctx.planSpawnRefusal?.()
    if (refusal) throw new Error(refusal)
    return plan!
  }

  private snapshot(): SessionLoopSnapshot {
    const all = [...this.items.values()]
    return {
      specialists: all.map(i => structuredClone(i.view)),
      methods: new Set(all.filter(i => i.view.phase === 'accepted').map(i => normalize(i.method.instruction))).size,
      reuses: this.reuseCount
    }
  }

  private publish() {
    if (!this.dirty || !this.items.size) return
    this.dirty = false
    this.host.publish(this.snapshot())
  }

  private change(item: Item, fields: Partial<SessionSpecialist>) {
    if (Object.entries(fields).some(([k, val]) => {
      const old = item.view[k as keyof SessionSpecialist]
      return Array.isArray(old) && Array.isArray(val)
        ? old.length !== val.length || old.some((id, n) => val[n] !== id)
        : old !== val
    })) {
      Object.assign(item.view, fields, { updatedAt: Date.now() })
      this.dirty = true
    }
  }

  private item(id?: string): Item {
    const item = this.items.get(id?.split('.')[0] ?? '')
    if (!item || (id !== item.view.id && id !== version(item.view))) {
      const previous = id && /^s[1-9]\d*\.([1-9]\d*)$/.exec(id)
      if (item && previous && Number(previous[1]) < item.view.revision)
        throw new Error('Unknown or superseded specialist. Current version ' + version(item.view) +
          ' (' + item.view.phase + '). Check the current inputs before changing it.')
      throw new Error('Unknown or superseded specialist. Check status.')
    }
    return item
  }

  private method(args: Input, profile: Role, current?: Item): Method {
    const compatible = !current && !args.reuse && args.check
      ? [...this.items.values()].reverse().find(i => i.view.phase === 'accepted' && i.roleId === profile.id &&
        i.routeKey === this.routeKey(profile) && !!i.assessment &&
        (args.method ? normalize(i.method.instruction) === normalize(args.method) : normalize(i.view.check) === normalize(args.check!)))
      : undefined
    if (args.reuse || compatible) {
      const source = compatible ?? this.item(args.reuse)
      guard(source !== current, 'Choose a different specialist as the source.')
      const from = this.profiles().find(r => r.id === source.roleId)
      guard(from && source.routeKey === this.routeKey(from) && source.routeKey === this.routeKey(profile),
        'The source method belongs to a different or unavailable connection.')
      if (source.view.phase !== 'accepted') {
        const step = this.plan?.steps.find(s => s.id === args.step)
        const dependency = source.view.stepId
        guard(!current && dependency && (args.after?.includes(dependency) || step?.after?.includes(dependency)) &&
          source.view.phase !== 'retired' && !args.method, 'Wait for acceptance or name the source step in after.')
        return { instruction: '', source: source.view.id, awaiting: true }
      }
      guard(source.assessment && !this.invalid(source), 'The source result needs review.')
      const addition = args.method && normalize(source.method.instruction) !== normalize(args.method) ? args.method : ''
      const instruction = [source.method.instruction, addition].filter(Boolean).join('\n')
      guard(instruction.length <= 1800, 'Shorten the added method or prepare a replacement.')
      return { instruction, source: source.view.id, sourceVersion: version(source.view) }
    }
    if (args.method) return { instruction: args.method }
    if (current) return current.method
    throw new Error('Give a task-specific method, or reuse an accepted method.')
  }

  /** Accept a mapped ID or a tiered model on the same adapter and account.
   * All picks use the shared resolver, including after a pending decision. */
  private choice(profile: Role, requested: Item['requested']) {
    const route = this.host.route(profile)
    const map = { ...route?.tierModels }
    let tier = requested.tier
    if (requested.model) {
      const candidate = this.host.models?.(profile)?.find(m => m.id === requested.model)
      guard(!this.host.models || candidate, 'That model is unavailable on the active route.')
      const match = MODEL_TIERS.find(t => map[t] === requested.model && (!tier || tier === t)) ??
        (!tier || candidate?.tier === tier ? candidate?.tier : undefined)
      guard(match || (!tier && requested.model === profile.model), 'Choose an eligible model on this connection or use its tier.')
      tier = match ?? profile.tier
      if (tier) map[tier] = requested.model
    }
    const result = resolveStaffing({
      role: profile, project: this.ctx.project, parentTier: this.root() ? roleModelTier(this.root()!) : undefined,
      tierModels: map, adapterEfforts: effortOptionsFor(route?.adapter ?? this.ctx.project.provider.id),
      requested: { tier, effort: requested.effort }, goal: this.ctx.staffingGoal
    })
    if (requested.model) guard((result.mode === 'auto' && result.tier === tier && result.model === requested.model) ||
      (!result.tierChanged && profile.model === requested.model), 'This exact model is outside the role’s staffing limits.')
    return result
  }

  /** The lead assesses the work. The harness fills only missing fields.
   * Multi-step reasoning benefits from more effort without automatically
   * buying the most expensive model. An explicit choice always wins. */
  private proposal(role: Role, requested: Item['requested'], complexity: Input['complexity'], retry: boolean) {
    if (!complexity || this.ctx.run.planning === 'approve' ||
        effectiveRoleStaffing(role, this.ctx.project).mode === 'fixed') return requested
    const { tier, effort } = assessmentRequest(complexity, this.ctx.staffingGoal)
    if (this.ctx.staffingGoal === 'cost' && !retry && !requested.tier && !requested.model && !requested.effort &&
        role.model !== 'inherit' && !this.ctx.specialistPlanGuard?.() &&
        (complexity === 'standard' || complexity === 'complex')) {
      const route = this.host.route(role)
      const prices = this.host.models?.(role)
      const fast = prices?.find(p => p.id === route?.tierModels?.fast)
      const everyday = prices?.find(p => p.id === route?.tierModels?.everyday)
      const baseline = this.choice(role, { tier, effort })
      const pick = this.choice(role, { tier: 'fast', effort: 'high' })
      // A proxy's tier name says nothing about its actual price. Never
      // economize by silently dropping reasoning on a low-effort role.
      if (fast && everyday && fast.tier === 'fast' && everyday.tier === 'everyday' &&
          baseline.tier === 'everyday' && baseline.model === everyday.id && (baseline.tierChanged || role.model === baseline.model) &&
          pick.tierChanged && pick.tier === 'fast' && pick.model === fast.id && pick.effort === 'high' &&
          fast.inputPerMillion != null && fast.outputPerMillion != null &&
          everyday.inputPerMillion != null && everyday.outputPerMillion != null &&
          fast.inputPerMillion < everyday.inputPerMillion && fast.outputPerMillion < everyday.outputPerMillion &&
          !this.host.modelRefusal?.(role, fast.id)) {
        // Bind the price comparison to this exact eligible deployment.
        return { tier: 'fast' as const, effort: 'high' as const, model: fast.id }
      }
    }
    return { tier: requested.tier ?? (requested.model ? undefined : tier), effort: requested.effort ?? effort, model: requested.model }
  }

  /** Undefined means a dependency was changed or removed. */
  private dependencies(i: Item, plan: RunPlan): string[] | undefined {
    if (i.planGoal !== plan.goal) return
    const waiting = new Set<string>()
    const step = plan.steps.find(s => s.id === i.view.stepId)
    if (i.view.stepId) {
      if (!step || step.status === 'skipped' || identity(step) !== i.stepIdentity || (step.staff && step.staff.role !== i.view.role)) return
      if (i.inputs.has(step.id) && (step.status !== 'done' || completedInput(step) !== i.inputs.get(step.id))) return
      if (step.status === 'done' && i.view.phase === 'accepted') i.inputs.set(step.id, completedInput(step))
      if (pending(i.view) || i.view.phase === 'starting') {
        if (step.status === 'done') return
        if (step.status === 'blocked') waiting.add(step.id)
        // Explicit graph dependencies and overlapping writer paths both apply
        // when the lead has already marked its step in progress.
        // The assignment's own conditional holds a promised input. Evaluate
        // graph edges independently, including on an explicit release.
        const steps = plan.steps.map(s => s === step ? { ...s, status: 'pending' as const, work:undefined } : s)
        for (const id of stepViews({ steps })[plan.steps.indexOf(step)].waitingOn) waiting.add(id)
      }
    }
    for (const [id, signature] of i.after) {
      const prereq = plan.steps.find(s => s.id === id)
      if (!prereq || identity(prereq) !== signature || prereq.status === 'skipped') return
      if (i.inputs.has(id) && (prereq.status !== 'done' || completedInput(prereq) !== i.inputs.get(id))) return
      if (prereq.status !== 'done') waiting.add(id)
      else i.inputs.set(id, completedInput(prereq))
      const assignments = this.ctx.getStaffing()?.assignments.filter(row => row.stepId === id && row.agentId)
      if (assignments?.some(row => {
        const a = this.host.record.agents[row.agentId!]
        return a && (isLiveAgent(a) || (a.worktree && ['active', 'review', 'merging', 'waiting-children'].includes(a.worktree.status)))
      })) waiting.add(id)
    }
    // A plan tick alone cannot release dependent work before the lead has
    // actually checked its specialist's result.
    for (const other of this.items.values()) {
      const id = other.view.stepId
      if (other !== i && id && (i.after.has(id) || step?.after?.includes(id)) && !CLOSED.has(other.view.phase)) waiting.add(id)
    }
    return [...waiting]
  }

  private invalid(i: Item) {
    const v = i.view
    const profile = this.profiles().find(r => r.id === i.roleId && r.slug === v.role)
    if (!profile) return 'This access profile is unavailable.'
    if (i.inputRevision !== undefined && v.phase !== 'accepted' &&
        (i.inputRevision !== this.inputRevision || !this.root() || this.routeKey(this.root()!) !== i.routeKey))
      return 'The selected input is no longer current. Reassess the new user message.'
    if (this.routeKey(profile) !== i.routeKey) return 'The assignment connection changed. Prepare new work.'
    if (i.method.source) {
      const source = this.items.get(i.method.source)
      if (!source || source.view.phase === 'retired' || source.routeKey !== i.routeKey ||
          !this.profiles().some(r => r.id === source.roleId && this.routeKey(r) === source.routeKey))
        return 'The source method is unavailable. Reassess the assignment.'
      if (!i.method.awaiting && (!source.assessment || source.view.phase !== 'accepted' ||
          version(source.view) !== i.method.sourceVersion)) return 'The reused method needs review.'
      if (i.method.awaiting && (!source.view.stepId || !i.after.has(source.view.stepId))) return 'The source step changed.'
    }
    if (this.ctx.run.planning === 'approve') {
      const target = this.plan?.steps.find(s => s.id === v.stepId)
      if (!target?.staff || target.staff.role !== v.role || i.requested.model || target.staff.tier !== i.requested.tier ||
        target.staff.effort !== i.requested.effort) return 'Match the role, tier and effort of an approved step first.'
    }
    return undefined
  }

  /** A pending, unused draft can acquire a prerequisite when the plan
   * evolves. Keep specialist constraints independent of plan edges. Do not
   * silently drop an input already consumed or rebind an edited scope. */
  private followPlan(item: Item, plan: RunPlan) {
    if (!item.view.stepId || item.view.attempts || item.reservation || item.planGoal !== plan.goal) return
    const step = plan.steps.find(s => s.id === item.view.stepId)
    if (!step || identity(step) === item.stepIdentity || scopeOf(step) !== item.taskScope) return
    const ids = new Set([...item.explicitAfter,...(step.after ?? [])])
    for (const id of item.inputs.keys()) if (!ids.has(id)) return
    const next = new Map<string,string>()
    for (const id of ids) {
      const source = plan.steps.find(s => s.id === id)
      if (!source || source === step || source.status === 'skipped') return
      const fingerprint = identity(source)
      if (item.after.has(id) && item.after.get(id) !== fingerprint) return
      next.set(id,fingerprint)
    }
    item.stepIdentity = identity(step)
    item.after = next
  }

  /** Estimates can change without replacing a task or its success check.
   * Recompute procedure and price inputs together before any reservation. */
  private reassess(item: Item, plan: RunPlan) {
    const v = item.view
    const step = plan.steps.find(s => s.id === v.stepId)
    const {evidence,promised} = evidenceState(step,plan,item.after.keys())
    const work = step?.work
    // A newer, specific specialist assessment can refine a broad plan
    // estimate. Once the plan estimate itself changes it takes precedence.
    if (item.originalPlanLevel !== work?.complexity) delete item.originalPlanLevel
    // A release applies only to the specific inputs the lead reviewed.
    // A resolved input that later reopens needs another release.
    if (item.releasedPending) for (const id of item.releasedPending) {
      if (!promised.has(id)) item.releasedPending.delete(id)
    }
    // The lead can reserve a method before a promised input arrives. A
    // clock, a slot or a bare status change must not spend that worker turn.
    if ([...promised].some(id => !item.releasedPending?.has(id))) {
      item.promisedInput = true
      item.when ??= 'The promised input is available.'
      this.change(item,{conditional:true})
    }
    const next = assessWork(item.initialLevel, item.originalPlanLevel ? undefined : work, evidence, item.reasoningRetry, item.stateful)
    const complexity = next.complexity
    if (v.complexity === complexity) return
    const role = this.profiles().find(r => r.id === item.roleId)
    if (!role) return
    const proposed = this.proposal(role, item.requested, complexity, v.attempts > 0)
    let pick
    try { pick = this.choice(role, proposed) }
    catch {
      this.change(item, {phase:'blocked', note:'Review the model choice for the revised work.'})
      return
    }
    const history = this.host.history?.()
    if (item.procedure) {
      const procedure = chooseProcedure({ctx:this.ctx, role, route:this.host.route(role), history,
        objective:v.objective, check:v.check, handoff:item.handoff, complexity, steps:item.chosenSteps,
        anchors:item.procedure.record.anchors, modes:this.ctx.projectMap?.modes(item.refs) ?? [], revised:item.revised})
      if (item.method.derived) {
        if (!procedure.practice.examples) {
          this.change(item,{phase:'blocked',note:'The previous method needs review for this assignment.'})
          return
        }
        item.method.instruction = procedureText(procedure.record.steps)
      }
      item.procedure = procedure
    }
    this.change(item, {complexity, adjustment:next.adjustment ?? (evidence === 'confirmed' ? 'verified' : 'revised'),
      practice:history?.policy.mode === 'off' ? undefined : item.procedure?.practice,
      model:pick.model, tier:pick.tier, effort:pick.effort,
      requested: proposed.tier || proposed.effort || proposed.model ? proposed : undefined})
  }

  private refresh(i: Item) {
    const plan = this.plan
    const v = i.view
    if (!plan || v.phase === 'retired') return
    // A reopened prerequisite can return to done with precisely the same
    // title. Latch the transition instead of comparing only the final plan.
    if (['starting', 'running', 'checking', 'accepted'].includes(v.phase)) {
      const prior = i.recheck
      if (this.invalid(i)) i.recheck ??= 'scope'
      else if (this.dependencies(i, plan)?.length !== 0) i.recheck ??= 'dependency'
      if (!prior && i.recheck && v.phase === 'checking') i.reviewRound = (i.reviewRound ?? 0) + 1
    }
    if (['starting','running','checking','accepted'].includes(v.phase) && i.launchEvidence) {
      const {adverse,promised} = evidenceState(plan.steps.find(s => s.id === v.stepId),plan,i.after.keys())
      // Observe intermediate transitions. In particular pending → confirmed
      // → pending cannot reuse the old release at the adapter boundary.
      for (const id of i.releasedPending ?? []) if (!promised.has(id)) i.releasedPending?.delete(id)
      const newIssue = [...adverse].some(([id,value]) => value !== i.launchEvidence?.get(id))
      if (v.phase === 'starting') {
        if (newIssue || adverse.size !== i.launchEvidence.size) i.staleReservation = true
      } else {
        if (newIssue && !i.recheck && v.phase === 'checking') i.reviewRound = (i.reviewRound ?? 0) + 1
        if (newIssue) i.recheck ??= 'evidence'
        for (const id of i.launchEvidence.keys()) if (!adverse.has(id)) i.launchEvidence.delete(id)
      }
    }
    const agent = !i.removed && v.agentId ? this.host.record.agents[v.agentId] : undefined
    if (v.phase === 'accepted' && (i.recheck || !returned(agent) || !i.assessment || agent?.result !== i.assessment.result)) {
      delete i.assessment
      i.reviewRound = (i.reviewRound ?? 0) + 1
      this.change(i, { phase: 'checking', note: 'The report changed. Check the latest result.' })
    }
    const assigned = agent && this.ctx.getStaffing()?.assignments.find(row => row.agentId === agent.id)
    if (agent && ['running', 'checking', 'accepted'].includes(v.phase)) {
      this.change(i, {
        model: agent.model || assigned?.model || v.model,
        tier: assigned ? assigned.tier : v.tier, effort: assigned ? assigned.effort : v.effort
      })
      if (isLiveAgent(agent)) {
        if (v.phase === 'checking') i.reviewRound = (i.reviewRound ?? 0) + 1
        delete i.reviewing
        delete i.assessment
        if (v.phase !== 'running') this.change(i, { phase: 'running', note: 'Working again. Check the new result.' })
        return
      }
      if (v.phase === 'accepted' && returned(agent)) return
      const merging = agent.worktree && ['active','review','merging','waiting-children'].includes(agent.worktree.status)
      if (merging && agent.state === 'done') {
        this.change(i, { phase: 'running', note: 'Waiting for integration.' })
        return
      }
      // Some providers publish the terminal state before the final result.
      // Re-evaluate usability even when no intermediate live event arrives.
      const unusable = !!i.stopUnconfirmed || !returned(agent)
      const updated = v.phase === 'checking' && (i.reviewing !== agent.result || i.failed !== unusable)
      if (updated) i.reviewRound = (i.reviewRound ?? 0) + 1
      i.reviewing = agent.result
      if (v.phase === 'running' || updated) {
        i.failed = unusable
        this.change(i, { phase: 'checking', note: i.failed ? 'No usable result. Revise or retire this assignment.' : 'The lead needs to check this result.' })
      }
      if (i.recheck) this.change(i, { note: 'Inputs changed. This report needs a fresh check.' })
    }
    if (!pending(v)) return
    this.followPlan(i,plan)
    const waiting = this.dependencies(i, plan)
    const reason = this.invalid(i)
    if (!waiting || reason) {
      this.change(i, { phase: 'blocked', note: reason ?? 'The plan changed. Revise or retire this assignment.' })
      i.retryChoice?.abort()
      return
    }
    this.reassess(i,plan)
    if (!pending(v)) return
    if (i.method.awaiting && i.method.source && waiting.length === 0) {
      const source = this.items.get(i.method.source)
      if (!source?.assessment || source.view.phase !== 'accepted' || this.invalid(source) ||
          this.jobs.get(i.job)?.methods.has(approach(source.method.instruction, i.handoff, i.chosenSteps, i.procedure?.record.anchors))) {
        this.change(i, { phase: 'blocked', note: 'The previous method is no longer usable. Choose another approach.' })
        return
      }
      i.method = { source: source.view.id, instruction: source.method.instruction, sourceVersion: version(source.view) }
    }
    this.change(i, { waitingOn: waiting, phase: waiting.length ? 'preparing' : v.attempts ? 'retry' : 'ready',
      ...(i.when ? { note: waiting.length ? 'The lead will reassess the handoff.' : 'Waiting for the lead to confirm this work is needed.' } : {}) })
  }

  /** Synchronous host events are the only source of report identity and lifecycle. */
  changed(agentId?: string): void {
    if (this.ended || !this.items.size) return
    if (agentId && ![...this.items.values()].some(i => i.view.agentId === agentId) &&
        isLiveAgent(this.host.record.agents[agentId] ?? { state: 'done' })) return
    for (const i of this.items.values()) this.refresh(i)
    this.publish()
    this.schedule()
    this.notifyHandoff()
  }

  removed(id: string): void {
    for (const i of this.items.values()) {
      if (i.view.agentId !== id || !['running', 'checking', 'accepted'].includes(i.view.phase)) continue
      i.failed = true
      i.removed = true
      delete i.assessment
      this.change(i, { phase: 'checking', note: 'The worker ended without a result.' })
    }
    this.changed()
  }

  /** A user steering the session invalidates prepared work. Never replay it on a late handoff. */
  steer(incoming?: string): void {
    if (this.ended) return
    // Keep only ephemeral formatting and review expectations for the
    // promised decision. Nothing here releases work or reuses a user line.
    delete this.followup
    if (incoming && this.requestText && this.userOrigin && this.ctx.autoContinue !== false &&
        this.ctx.project.reviewPolicy !== 'never' && !this.ctx.bridgedChild &&
        expectsUserUpdate(this.requestText) && isFollowupDecision(incoming)) {
      this.followup = { key: messageKey(incoming), format: this.format, reviewers: this.reviewerTarget }
    }
    delete this.requestText
    this.inputRevision++
    this.turnStart = this.host.record.transcript.length
    this.askedForEvidence=false
    this.reviewedClose=false
    if (this.plan?.status !== 'active' || (incoming && replacesTask(incoming))) {
      this.reviewerTarget = undefined
      this.format = undefined
    }
    for (const i of this.items.values()) {
      if ((i.guiding || i.inputRevision !== undefined) && !CLOSED.has(i.view.phase) && !i.recheck) {
        i.recheck = 'input'
        if (i.view.phase === 'checking') i.reviewRound = (i.reviewRound ?? 0) + 1
      }
      if (pending(i.view) || i.view.phase === 'starting') {
        i.awaitingUpdate = !!i.when && pending(i.view)
        this.change(i, { phase: 'blocked', note: i.awaitingUpdate
          ? 'Review the new input before releasing the draft.' : 'The user changed direction. Reassess before starting.' })
        i.retryChoice?.abort()
      }
    }
    this.publish()
  }

  /** Keep this out of history and the user's line numbers. Cadence, access
   * and actual facts remain controlled by the original message and plan. */
  followupHint(text: string): string | undefined {
    const prior = this.followup
    if (!prior || this.ended || this.requestText !== undefined || prior.key !== messageKey(text) ||
        this.ctx.autoContinue === false || this.ctx.project.reviewPolicy === 'never' || !this.host.available()) return
    const format = deliveryIntent(text, prior.format)
    const reviewers = requestedReviewers(text) ?? prior.reviewers
    const from = Math.max(this.taskStart, this.inputRevision - 1)
    const earlier = reviewers ? this.validChecks(from).slice(-4).map(c => c.version) : []
    const waiting = reviewers ? [...this.items.values()].filter(i => i.turn >= from &&
      i.planGoal === this.plan?.goal && i.awaitingUpdate && i.when && i.view.phase === 'blocked')
      .slice(-4).map(i=>version(i.view)) : []
    return [
      'Apply this update to the original task. The latest request controls.',
      earlier.length ? 'Compare prior checks ' + earlier.join(', ') + ' with current inputs.' : '',
      waiting.length ? 'Reassess drafts ' + waiting.join(', ') + ' before preparing more.' : '',
      reviewers && this.plan?.status === 'active' ? 'Use update_plan. Reopen only affected steps.' : '',
      reviewers ? 'Keep valid checks when only priority changes. Give independent reviewers changed or unchecked work with current inputs.' : '',
      format?.count ? 'Unless the requested format has changed, return all ' + format.count +
        ' fields together in one object. Copy the exact names from the source.' :
        'Deliver the complete requested answer, including any standing constraints. Omit superseded alternatives.'
    ].filter(Boolean).join(' ')
  }

  /** RunManager acknowledges the newest delivery only. */
  bindInput(text: string, origin: 'primary' | 'skip-review' | 'control' = 'primary') {
    if (this.ended) return
    const carry = this.followup && this.followup.key === messageKey(text) ? this.followup : undefined
    delete this.followup
    this.requestText = text
    this.userOrigin = origin === 'primary'
    if (origin === 'skip-review') this.reviewerTarget = 0
    if (!this.userOrigin) return
    if (replacesTask(text)) {
      this.taskStart = this.inputRevision
      this.reviewerTarget = undefined
      this.format = undefined
    }
    this.reviewerTarget = requestedReviewers(text) ?? carry?.reviewers ?? this.reviewerTarget
    this.format = deliveryIntent(text,carry?.format ?? this.format)
  }

  dispose(): void {
    if (this.ended) return
    this.ended = true
    delete this.handoffWatch
    delete this.followup
    delete this.format
    delete this.requestText
    this.dispatch = undefined
    this.guideWorker = undefined
    for (const i of this.items.values()) {
      i.retryChoice?.abort()
      if (i.view.phase === 'accepted' && !i.recheck && i.assessment &&
          i.assessment.version === version(i.view) && returned(this.host.record.agents[i.assessment.agentId]))
        this.remember(i, i.view.attempts > 1 || i.guided?.size ? 'revised' : 'accepted')
      else if (i.view.phase === 'checking' && i.failed) this.rememberFailure(i)
      if (!CLOSED.has(i.view.phase)) this.change(i, { phase: 'retired', note: 'Session ended before acceptance.' })
    }
    this.publish()
    this.items.clear()
    this.sent.clear()
    this.jobs.clear()
    this.regressed.clear()
  }

  private remember(item:Item, result:ProjectMemory['result']) {
    if (item.procedure && item.view.agentId) this.reviews.set(item.view.agentId, { ...item.procedure.record, result })
  }

  private rememberFailure(item:Item, rejected = false) {
    const id = item.view.agentId
    const agent = id && this.host.record.agents[id]
    if (!agent || isLiveAgent(agent) || !item.view.attempts ||
        /^(?:stopped|interrupted|cancelled|canceled|skipped)\b/i.test(agent.activity)) return
    if (rejected || item.failed || agent.state === 'error' || agent.delegation?.verdict === 'failed')
      this.remember(item,'rejected')
  }

  /** The only information carried into the project history at teardown.
   * Raw methods, handoffs, guidance, objectives and check results die here. */
  experience(agentId:string) {
    return this.reviews.get(agentId)
  }

  /** A correction uses the existing worker and never revives a completed
   * agent. Recheck the original lease at the adapter's send boundary. */
  async guide(raw: unknown): Promise<string> {
    const parsed = specialistInput.safeParse(raw)
    if (!parsed.success || parsed.data.action !== 'guide' || parsed.data.procedure || parsed.data.sources)
      return 'REFUSED: invalid guidance.'
    const args = parsed.data
    try {
      this.assertReady()
      const i = this.item(args.id)
      if (i.stopUnconfirmed && this.busy(i)) return 'REFUSED: ' + UNCONFIRMED_STOP
      const id = i.view.agentId
      guard(!i.guiding && !args.complexity && !args.objective && !args.check && !args.role && !args.step && !args.after &&
        !args.model && !args.tier && !args.effort && !args.when, 'Keep the original scope and staffing.')
      if (args.summary) guard(!hiddenCharProblem('summary', args.summary) &&
        this.safeText(args.summary), 'Keep the summary safe for display.')
      const source = args.reuse ? this.item(args.reuse) : undefined
      if (source) guard(source.view.phase === 'accepted' && source.routeKey === i.routeKey &&
        !!source.assessment && !this.invalid(source), 'Reuse requires an accepted method on this connection.')
      const profile = this.profiles().find(r => r.id === i.roleId)
      if (!profile) return 'REFUSED: the access profile changed.'
      const revised = args.method || args.reuse ? this.method(args, profile, i) : undefined
      const handoff = this.selectedInput(args, profile)
      const inputRevision = this.inputRevision
      const change = [handoff, revised?.instruction].filter(Boolean).join('\n')
      if (!change || !id || !this.guideWorker || change.length > 2600 ||
          hiddenCharProblem('handoff', change, { multiline: true }) || !this.safeText(change))
        return 'REFUSED: send a short correction or an accepted method to a live worker.'
      if (args.id === version(i.view) && i.view.phase === 'checking') {
        if (i.recheck) return this.recovery(i)
        return `RECHECK ${version(i.view)} already returned. No guidance was sent. Check its report and retry only if a correction is needed.`
      }
      const guardKey = normalize(change)
      const sent = i.guided ??= new Set()
      guard(sent.size < 3 && !sent.has(guardKey), 'A correction must be new and within this attempt’s limit.')
      const current = () => {
        const agent = this.host.record.agents[id]
        return !!agent && isLiveAgent(agent) && !this.ended && this.host.available() && this.inputRevision === inputRevision &&
          this.ctx.autoContinue !== false && this.plan?.status === 'active' && !this.ctx.pendingInteractions() &&
          !this.ctx.planSpawnRefusal?.() && this.items.get(i.view.id) === i && args.id === version(i.view) &&
          i.view.agentId === id && i.view.phase === 'running' && !i.recheck && !this.invalid(i) &&
          this.dependencies(i, this.plan)?.length === 0 && (!source || source.view.phase === 'accepted')
      }
      guard(current(), 'This worker is no longer available.')
      sent.add(guardKey)
      i.guiding = true
      try {
        const message = revised ? 'Apply the revised method from your lead. Keep the original check and scope. ' +
          JSON.stringify({ method: revised.instruction, evidence: handoff }) :
          'Additional evidence from your lead. Keep the original check and scope. ' + JSON.stringify(change)
        await this.guideWorker(id, message, current)
      } finally {
        delete i.guiding
        this.notifyHandoff()
      }
      // A proxy can acknowledge a correction after a user change. It may
      // have reached the old worker, so never certify or replay it.
      if (this.ended) return 'REFUSED: session ended during guidance.'
      if (this.items.get(i.view.id) !== i) return 'RECHECK ' + version(i.view) +
        ' was superseded during guidance. Do not replay the correction. Check the current assignment.'
      if (this.inputRevision !== inputRevision || i.recheck) {
        if (i.stopUnconfirmed && this.busy(i)) return 'REFUSED: ' + UNCONFIRMED_STOP
        if (this.busy(i)) return 'WAITING ' + version(i.view) +
          ' is still in progress. Do not repeat the correction. Continue independent work. Check the result against the latest inputs.'
        if (i.view.phase === 'checking' && i.recheck) return this.recovery(i)
        return 'RECHECK ' + version(i.view) + ' needs a fresh review. Do not rely on the earlier correction.'
      }
      if (args.inputLines) i.inputRevision = inputRevision
      // Only a delivered procedure may become reusable. Keep additional
      // evidence private to this attempt, even when the lead accepts it.
      if (revised) {
        i.method = revised
        this.jobs.get(i.job)?.methods.add(approach(revised.instruction, i.handoff, i.chosenSteps, i.procedure?.record.anchors))
        this.change(i, { reusedFrom: revised.source })
      }
      if (source) { this.reuseCount++; this.dirty = true }
      if (args.summary) this.change(i, { change: args.summary })
      if (i.view.phase === 'running') this.change(i, { note: 'The lead sent a correction to the active worker.' })
      this.publish()
      return 'Sent to the active worker. Wait for the updated result.'
    } catch {
      return 'REFUSED: the worker, scope or correction changed. Check status before proceeding.'
    }
  }

  /** Resolve only current, host-issued source handles. Never let an async
   * lookup apply to a new plan, user instruction or assignment version. */
  async checkedCommand(raw:unknown): Promise<string> {
    const parsed = specialistInput.safeParse(raw)
    if (!parsed.success) return 'REFUSED: ' + invalidFields(parsed.error)
    const args = parsed.data
    let prior: Item | undefined
    try { if (args.id && args.action !== 'prepare') prior = this.item(args.id) } catch { /* handled by apply */ }
    if (prior && this.busy(prior) && args.id === version(prior.view)) {
      // A facts-only revision can still reach a working specialist. It goes
      // through exactly the same live delivery, privacy and scope checks as guide.
      if (args.action === 'revise' && prior.view.phase === 'running' && !prior.recheck && !prior.guiding &&
          this.guideWorker && (args.handoff || args.inputLines) && !prior.refs.length &&
          Object.keys(args).every(k => ['action','id','handoff','inputLines','summary'].includes(k)) &&
          prior.view.agentId && isLiveAgent(this.host.record.agents[prior.view.agentId] ?? {state:'done'})) {
        return this.guide({ ...args, action:'guide' })
      }
      // Do not wait on external source reads to decide whether an early
      // acceptance is valid. A report can arrive while that read is pending.
      if (args.action !== 'status') return this.command(args)
    }
    const read = ['prepare','release','revise','accept','retry'].includes(args.action)
    if (!read) return this.command(args)
    if (args.action === 'prepare' && args.objective && !args.sources) {
      const recent = this.ctx.projectMap?.suggest?.(args.objective)
      if (recent?.length) args.sources = recent
    }
    const refs = args.sources ?? prior?.refs ?? []
    if (!refs.length && !prior?.refs.length) return this.command(args)
    const revision = this.inputRevision
    // A concurrent progress tick changes timestamps and continuation
    // counters. It cannot change a source or the assignment under review.
    const lease = () => {
      const plan = this.plan
      if (!plan) return
      if (prior && args.action === 'accept') {
        return JSON.stringify([plan.goal, plan.status, plan.approvedAt, plan.steps
          .filter(s => s.id === prior!.view.stepId || prior!.after.has(s.id))
          .map(s => [s.id,identity(s),s.status,s.note,s.endedAt,s.work?.evidence])])
      }
      const { updatedAt, autoContinues, ...scope } = plan
      return JSON.stringify(scope)
    }
    const plan = lease()
    const review = () => {
      if (!prior || !['accept','retry'].includes(args.action)) return
      const v=prior.view
      const agent=v.agentId ? this.host.record.agents[v.agentId] : undefined
      return JSON.stringify([v.phase,v.revision,v.agentId,prior.reviewRound,prior.recheck,
        agent?.state,agent?.result,agent?.endedAt,agent?.delegation?.verdict,agent?.worktree?.status])
    }
    const before = review()
    const map = this.ctx.projectMap
    if (!map || new Set(refs).size !== refs.length ||
        (refs.length && !await map.check(refs))) return `REFUSED: refresh ${refs.join(', ')} with project_map. Review the new lines, then supply current sources and evidence.`
    if (this.ended || this.inputRevision !== revision || !this.plan || lease() !== plan ||
        prior && this.items.get(prior.view.id) !== prior) return 'REFUSED: reassess the current plan and user request.'
    if (before !== review()) {
      if (prior && args.action === 'accept') this.rememberObservation(prior,args.evidence)
      return 'REFUSED: the report changed. Review the latest result first.'
    }
    const signatures = map.signatures(refs)
    if (!signatures || signatures.length !== refs.length) return 'REFUSED: choose distinct current project sources.'
    if (args.action === 'accept') {
      const ids = (pairs:string[]) => pairs.map(v => v.split(':')[0]).sort().join(',')
      if (ids(prior?.procedure?.record.anchors ?? []) !== ids(signatures))
        return 'REFUSED: review the same sources, or retry with updated inputs.'
    }
    if (prior?.refs.length && !refs.length && !['retry','revise'].includes(args.action))
      return 'REFUSED: review or revise the referenced sources.'
    return this.apply(args,signatures)
  }

  command(raw: unknown): string { return this.apply(raw) }

  /** A request racing the worker is an observation only. Never queue an
   * acceptance or let an old operation run against a future result. */
  private busy(i: Item) {
    return !!(i.reservation || (i.launchToken && !i.view.agentId) || i.guiding ||
      i.view.phase === 'running' || i.view.phase === 'starting')
  }

  private rememberObservation(i: Item, evidence?: string) {
    if (!evidence) return
    const seen = i.seenChecks ??= new Set()
    if (seen.size < 32) seen.add(observationKey(evidence))
  }

  private waitFor(i: Item, action: Input['action']) {
    if (i.stopUnconfirmed) return 'REFUSED: ' + UNCONFIRMED_STOP
    const v = i.view
    const reason = i.guiding ? 'delivering guidance' : v.phase === 'running'
      ? v.note === 'Waiting for integration.' ? 'awaiting integration' : 'working'
      : 'starting'
    const message = action === 'accept' ? 'Nothing was accepted.' : 'No change was applied.'
    return `WAITING ${version(v)} is ${reason}. ${message} Continue independent work or end this turn. ` +
      'Review the report when it arrives. Do not poll or repeat this request.'
  }

  /** A second proposal cannot take ownership. Supply the action the
   * lead would otherwise have to request via a separate status call. */
  private conflict(i: Item, scope: 'Step' | 'Work'): string {
    const v = i.view
    const prefix = 'REFUSED: ' + scope + ' already assigned to ' + version(v) + ' (' + v.phase + '). '
    if (v.phase === 'checking') {
      if (i.recheck) return prefix + 'Review changed inputs. Retry with evidence and updated facts or retire obsolete work.'
      return prefix + (i.failed ? 'Retry with a correction or retire with evidence.' :
        'Check the report. Accept with evidence or retry with a correction.')
    }
    if (v.phase === 'preparing') return prefix + 'Prerequisites are pending. Continue independent work.'
    if (i.when && (v.phase !== 'blocked' || i.awaitingUpdate))
      return prefix + 'Release the draft once confirmed with evidence and fresh handoff or inputLines.'
    if (v.phase === 'blocked') return prefix + 'Revise the assignment or retire it if obsolete.'
    return prefix + (this.dispatch ? 'Queued for automatic start. Continue independent work.' :
      'Use status for launch instructions.')
  }

  private earlyReview(i: Item, action: Input['action']) {
    const v = i.view
    const message = action === 'accept' ? 'Nothing was accepted.' : 'No retry started.'
    if (v.phase === 'preparing') {
      const why = v.waitingOn.length ? 'waiting on ' + v.waitingOn.join(', ') : 'awaiting inputs'
      return `WAITING ${version(v)} is ${why}. ${message} Work independently or end this turn. Do not poll.`
    }
    const draft = `RECHECK ${version(v)} has no report. ${message} `
    if (i.when && (v.phase !== 'blocked' || i.awaitingUpdate)) {
      return draft + 'This is a draft. Once confirmed, use release with evidence and a fresh handoff or inputLines. Do not retry a draft.'
    }
    if (v.phase === 'blocked') return draft + 'Revise the blocked assignment or retire it with evidence.'
    if (this.dispatch) return `WAITING ${version(v)} is queued for automatic start. ${message} Continue independent work or end this turn.`
    return draft + 'Use status for the current launch instructions.'
  }

  private recovery(i: Item): string {
    const v = i.view
    const step = this.plan?.steps.find(s => s.id === v.stepId)
    const cause = i.recheck === 'input' ? 'The user input changed.' :
      i.recheck === 'dependency' ? 'The step or a prerequisite changed.' :
      i.recheck === 'startup' ? 'Conditions changed during launch.' :
      i.recheck === 'scope' ? 'The assignment scope or method changed.' : 'The evidence changed.'
    const head = `RECHECK ${version(v)}. ${cause} Nothing was accepted. `
    if (i.planGoal !== this.plan?.goal || v.stepId && (!step || step.status === 'skipped' ||
        scopeOf(step) !== i.taskScope) || v.attempts >= MAX_ATTEMPTS) {
      return head + 'Retire this version with evidence. Reassess the remaining work before preparing a new assignment.'
    }
    const reopen = step?.status === 'done' ? 'Reopen ' + step.id + ' with update_plan first. ' : ''
    return head + reopen + 'Use retry with evidence and a fresh handoff or inputLines. Keep the original check. Retire obsolete work.'
  }

  private apply(raw: unknown, signatures?: string[]): string {
    try {
      const args = specialistInput.parse(raw)
      if (args.procedure) guard(new Set(args.procedure).size === args.procedure.length &&
        ['prepare','revise','release','retry'].includes(args.action),'Choose distinct procedure steps before dispatch.')
      if (args.sources) guard(['prepare','revise','release','retry','accept'].includes(args.action),
        'Use sources only for preparation, release or review.')
      for (const [key, value] of Object.entries(args)) {
        if (typeof value !== 'string') continue
        guard(!hiddenCharProblem(key, value, { multiline: true }), 'Remove invisible characters from the request.')
        guard(this.safeText(value), 'Leave credentials out of specialist instructions and evidence.')
      }
      this.changed()
      if (args.action === 'models') {
        const profile = this.profiles().find(r => r.slug === args.role)
        if (!profile) return 'REFUSED: choose an allowed role slug.'
        const route = this.host.route(profile)
        const available = this.host.models?.(profile) ?? []
        const rows = available.filter(m => {
          try {
            this.choice(profile, { tier: m.tier, model: m.id })
            return !this.host.modelRefusal?.(profile, m.id)
          } catch { return false }
        }).slice(0, 12)
        return 'Eligible model data. Missing prices are unknown. ' + JSON.stringify({
          configured: profile.model, efforts: effortOptionsFor(route?.adapter ?? this.ctx.project.provider.id),
          models: rows
        })
      }
      if (args.action === 'status') {
        // A lookup may follow a superseded ID. Only a read can resolve
        // forward to the current version. Mutations must match exactly.
        if (args.id) {
          const match = /^(s[1-9]\d*)\.([1-9]\d*)$/.exec(args.id)
          if (match) {
            const current = this.items.get(match[1])
            if (current && Number(match[2]) < current.view.revision) return 'Superseded. ' + this.describe(current)
          }
          return this.describe(this.item(args.id))
        }
        return this.context() || 'No specialists in this run.'
      }
      if (args.action === 'guide') return 'REFUSED: use the active worker channel.'
      const plan = this.assertReady()
      // Adapters may deliver the same plan mutation after a slow response.
      // An exact repeat only gets the live status. It never applies evidence,
      // starts an extra worker, or changes a version or an approval.
      if (['prepare','release','revise','retry'].includes(args.action)) {
        const key = operationKey(args)
        const prior = [...this.items.values()].find(i => i.operation === key && i.turn === this.inputRevision &&
          i.planGoal === plan.goal && !CLOSED.has(i.view.phase) && !this.invalid(i))
        if (prior) return this.busy(prior) ? this.waitFor(prior,args.action) :
          'Already recorded. ' + this.describe(prior)
      }
      const item = args.action === 'prepare' ? undefined : this.item(args.id)
      if (item) {
        guard(args.id === version(item.view), 'Use the current version from status, ' + version(item.view) + ' (' + item.view.phase + '). No change applied.')
        // Running, queued and conditional versions cannot have a report
        // yet. Tell the lead which transition is possible on this version.
        const early = (args.action === 'accept' || args.action === 'retry') &&
          !CLOSED.has(item.view.phase) && item.view.phase !== 'checking'
        if (this.busy(item) || early) {
          if (args.action === 'accept') this.rememberObservation(item,args.evidence)
          return this.busy(item) ? this.waitFor(item,args.action) : this.earlyReview(item,args.action)
        }
      }
      if (args.sources?.length || item?.refs.length && args.action !== 'retire')
        guard(signatures, 'Refresh project evidence through the current specialist tool.')
      if (item) {
        if (args.action === 'accept' && item.view.phase === 'accepted' && item.assessment &&
            args.evidence === item.assessment.evidence && !item.recheck && !this.invalid(item) &&
            !args.method && !args.reuse && !args.objective && !args.check)
          return `Already accepted ${version(item.view)}. No new check recorded.`
        if (args.action === 'retire' && item.view.phase === 'retired') return 'Already retired. Required checks still apply.'
        guard(!CLOSED.has(item.view.phase), 'This assignment has ended. Prepare a new one for new work.')
        if (args.action === 'retire') {
          // There is nothing to reject on an unused draft or a report
          // invalidated by the host. Dropping it cannot satisfy a plan step.
          guard(!item.view.agentId || item.failed || item.recheck || args.evidence,
            'Explain why the returned work is no longer needed in evidence.')
          if (!item.recheck) this.rememberFailure(item)
          if ((item.view.staffedFrom || item.view.projectSamples) && !item.recheck && item.view.attempts) this.regressed.add(this.comparisonKey(item))
          delete item.reviewing
          this.change(item, { phase: 'retired', note: 'The lead retired this assignment.', waitingOn: [] })
          this.changed()
          return 'Retired. Required reports and plan steps still apply.'
        }
        if (args.action === 'release') {
          const renewed = item.awaitingUpdate && item.view.phase === 'blocked' && this.requestText &&
            item.turn !== this.inputRevision && (args.handoff || args.inputLines) &&
            this.dependencies(item,plan)?.length === 0
          guard(item.when && (renewed || ['ready', 'retry'].includes(item.view.phase)) && !!args.evidence,
            'Release a conditional draft only after its prerequisites with evidence and fresh handoff or inputLines. For queued automatic starts, end the turn.')
          guard(!item.promisedInput || args.handoff || args.inputLines,
            'Supply confirmed facts using handoff or inputLines before releasing this draft.')
          guard(!args.when, 'Set a new condition with revise instead.')
        }
        if (args.action === 'accept' || args.action === 'retry') {
          guard(item.view.phase === 'checking', 'Check the current specialist version before reviewing it.')
          guard(args.evidence, 'Give the result of the check, including what failed or passed.')
          if (args.action === 'accept') {
            const a = this.host.record.agents[item.view.agentId!]
            if (item.failed || item.stopUnconfirmed || !returned(a) || a.roleId !== item.roleId || a.parentId !== ROOT_AGENT_ID) {
              this.rememberObservation(item,args.evidence)
              throw new Error('There is no completed, integrated report for this version. Retry or retire it.')
            }
            const invalid = this.invalid(item)
            if (invalid && item.recheck !== 'input') throw new Error(invalid)
            if (item.recheck || invalid || this.dependencies(item, plan)?.length !== 0) return this.recovery(item)
            guard(!args.method && !args.reuse && !args.objective && !args.check,
              'Accept only the method that ran. Test changes on a new assignment.')
            const seen = item.seenChecks ??= new Set()
            const key = observationKey(args.evidence!)
            if (seen.size >= 32) return 'RECHECK Review limit reached. Retire this version and investigate the blocker.'
            if (seen.has(key)) return `RECHECK ${version(item.view)}. Nothing was accepted. Review the latest report and accept with a fresh observation.`
            seen.add(key)
            if (signatures && item.procedure) {
              item.procedure.record.anchors = signatures
              item.refs = args.sources ?? item.refs
            }
            delete item.reviewing
            item.assessment = { version: version(item.view), agentId: a.id, evidence: args.evidence!, result: a.result! }
            this.change(item, { phase: 'accepted', change: args.summary ?? item.view.change, note: item.view.attempts > 1
              ? 'The lead accepted the revised method.' : 'The lead accepted the result.' })
            this.changed()
            // Use the existing handoff to flag any missing cross-check.
            // Do not reopen completed work or request another paid worker.
            const review = [...this.items.values()].every(i=>CLOSED.has(i.view.phase)) && this.outstandingChecks()
            if (review) this.askedForEvidence=true
            const step = item.view.stepId
            const owner = step && /^p[1-9]\d{0,6}$/.test(step) ? ' Mark ' + step + ' done if complete.' : ''
            const confirmed = this.reviewerTarget ? new Set([...this.items.values()].flatMap(i =>
              i.view.phase === 'accepted' && i.assessment && i.turn === this.inputRevision && !i.recheck &&
                i.planGoal === plan.goal ? [i.assessment.agentId] : [])).size : 0
            const progress = this.reviewerTarget ? ' ' + confirmed + ' distinct workers checked on current inputs.' :
              ` Reuse the method with reuse="${item.view.id}".`
            return `Lead accepted ${version(item.view)}.` + owner + progress + (review ? ' '+review : '')
          }
          guard(args.method || args.reuse || args.handoff || args.inputLines || args.procedure || args.sources?.length,
            'Give corrected inputs or a changed method before retrying.')
        } else if (item.view.phase === 'checking') {
          if (item.recheck) return this.recovery(item)
          return `RECHECK ${version(item.view)} already returned. No change applied. Use retry with evidence and a corrected method or handoff, or accept a checked result.`
        }
      }
      return this.prepare(plan, args, item, signatures)
    } catch (error) {
      return 'REFUSED: ' + (error instanceof z.ZodError ? invalidFields(error) :
        error instanceof Error ? this.host.redact(error.message).slice(0, 260) : 'Could not update this specialist.')
    }
  }

  private prepare(plan: RunPlan, args: Input, prior?: Item, signatures: string[] = []): string {
    const all = [...this.items.values()]
    const old = prior?.view
    if (!prior) {
      guard(!args.id && this.sequence < MAX_ITEMS && all.filter(i => !CLOSED.has(i.view.phase)).length < MAX_OPEN,
        'Prepare up to eight active specialists and 32 total. Omit id on prepare and retire obsolete drafts.')
    }
    const stepId = args.step ?? old?.stepId
    const step = plan.steps.find(s => s.id === stepId)
    if (stepId) {
      guard(step && !['done', 'skipped'].includes(step.status), 'Use an open step. Reopen it before retrying.')
      const owner = all.find(i => i !== prior && i.view.stepId === stepId && !CLOSED.has(i.view.phase))
      if (owner) {
        if (this.busy(owner)) return this.waitFor(owner, args.action)
        return this.conflict(owner, 'Step')
      }
    }
    const profiles = this.profiles()
    const slug = args.role ?? step?.staff?.role ?? old?.role
    const role = slug ? profiles.find(r => r.slug === slug) : profiles.length === 1 ? profiles[0] : undefined
    if (!role) throw new Error('Choose an authorized role slug for the new specialist.')
    if (prior) guard(prior.routeKey === this.routeKey(role), 'Prepare a fresh assignment to change connections.')
    guard(!step?.staff || step.staff.role === role.slug, 'The selected step is staffed by another role. Update the plan first.')
    const objective = args.objective ?? old?.objective
    const check = args.check ?? old?.check
    const name = args.name ?? old?.name
    if (!objective || !check || !name) throw new Error('Prepare requires name, objective, method or reuse, and check.')
    const handoff = this.selectedInput(args, role) ?? prior?.handoff
    // A handoff can add facts to the same check. Use stronger current
    // evidence first, then the lead's last deliberate estimate if the new
    // facts alone say nothing about difficulty. Never transfer across tasks.
    const sameTask = prior && prior.roleId === role.id && old?.stepId === stepId &&
      prior.planGoal === plan.goal && prior.taskScope === (step && scopeOf(step)) &&
      objective === old?.objective && check === old?.check
    const sameInputs = sameTask && handoff === prior.handoff
    const explicit = {
      tier:args.tier ?? (args.model ? undefined : prior?.explicit.tier),
      model:args.model ?? (args.tier ? undefined : prior?.explicit.model),
      effort:args.effort ?? prior?.explicit.effort
    }
    const infer = !args.complexity && !(sameInputs && prior.explicitComplexity) &&
      !(step?.staff?.tier && step.staff.effort) && !explicit.tier && !explicit.model && !explicit.effort &&
      this.ctx.run.planning !== 'approve'
    const inferred = infer ? suggestedComplexity(objective,check,handoff) : undefined
    const explicitComplexity = args.complexity ?? (sameTask && !inferred ? prior.explicitComplexity : undefined)
    const initialLevel = explicitComplexity ?? inferred
    // A replaced premise is not evidence that the worker's reasoning failed.
    const reasoningRetry = args.action === 'retry' && !prior?.recheck && !args.complexity &&
      classifyFailure(args.evidence ?? '') === 'reasoning'
    const explicitAfter = args.after ?? prior?.explicitAfter ?? []
    const originalPlanLevel = args.complexity ? step?.work?.complexity :
      sameTask && explicitComplexity ? prior.originalPlanLevel : undefined
    const inputs = evidenceState(step,plan,explicitAfter)
    if (args.action === 'release' && inputs.promised.size) {
      guard(args.handoff || args.inputLines, 'Supply confirmed facts for the pending inputs on the new step.')
    }
    const chosenSteps = args.procedure ?? prior?.chosenSteps
    const stateful = !!chosenSteps?.includes('replay') || needsReplay(objective,check,handoff)
    const assessment = assessWork(initialLevel, originalPlanLevel ? undefined : step?.work, inputs.evidence, reasoningRetry, stateful)
    const complexity = assessment.complexity
    const refs = args.sources ?? prior?.refs ?? []
    const revised = args.action === 'retry' || !!prior?.revised
    const learning = this.host.history?.()
    const procedure = refs.length || chosenSteps || learning || orderedWork(objective+' '+check+' '+(handoff??'')) ?
      chooseProcedure({ ctx:this.ctx,role,route:this.host.route(role),history:learning,objective,check,complexity,handoff,
        steps:chosenSteps, anchors:signatures,modes:this.ctx.projectMap?.modes(refs) ?? [],revised }) : undefined
    const fromSteps = (!prior || prior.method.derived) && !args.method && !args.reuse && procedure &&
      (chosenSteps || procedure.practice.examples) ? procedureText(procedure.practice.steps) : undefined
    if (prior?.method.derived && !fromSteps && !args.method && !args.reuse)
      throw new Error('Prior feedback changed. Supply a fresh method.')
    const method: Method = fromSteps ? { instruction:fromSteps,derived:!chosenSteps } : this.method(args,role,prior)
    const inputRevision = args.inputLines ? this.inputRevision : args.handoff ? undefined : prior?.inputRevision
    const attempted = !!old?.attempts
    const job = normalize(objective)
    const owner = all.find(i => i !== prior && i.job === job && !CLOSED.has(i.view.phase))
    if (owner) {
      if (this.busy(owner)) return this.waitFor(owner, args.action)
      return this.conflict(owner, 'Work')
    }
    if (attempted) {
      guard(job === prior!.job && old!.check === check && old!.stepId === stepId,
        'Keep the original objective, check and step across attempts.')
    }
    const history = this.jobs.get(job)
    if (history) {
      guard(history.attempts < MAX_ATTEMPTS, 'This work has reached three attempts. Investigate the blocker or retire it.')
      guard(history.check === check, 'Keep the original success check for this work.')
      guard(!history.methods.has(approach(method.instruction, handoff,chosenSteps,signatures)), 'This work already tried that method with these inputs.')
    }
    const used = history?.attempts ?? 0
    const after = new Map<string, string>()
    for (const id of new Set([...explicitAfter, ...(step?.after ?? [])])) {
      const dep = plan.steps.find(s => s.id === id)
      if (!dep || id === stepId || dep.status === 'skipped') throw new Error('Use existing prerequisites other than the selected step. Remove skipped dependencies.')
      after.set(id, identity(dep))
    }
    // An estimate (including an explicit difficulty) never unpins a plan.
    // A concrete launch choice still wins field by field in non-approval runs.
    const planned = step?.staff
    const requested = {
      tier: explicit.tier ?? (explicit.model ? undefined : planned?.tier),
      effort: explicit.effort ?? planned?.effort,
      model: explicit.model
    }
    // A corrected input alone never authorizes a stronger model. Keep
    // an implicit retry on the last tier when stronger models need consent.
    if (history?.last.tier && this.ctx.project.askBeforeStrongerModel && this.ctx.run.planning !== 'approve' &&
        !args.tier && !args.model && !requested.model && !requested.tier) {
      requested.tier = history.last.tier
      requested.effort ??= history.last.effort
    }
    const proposed = this.proposal(role, requested, complexity, used > 0)
    const selected = this.choice(role, proposed)
    const when = args.action === 'release' ? undefined : args.when ?? prior?.when
    const view: SessionSpecialist = {
      id: old?.id ?? 's' + (this.sequence + 1), name, role: role.slug, objective, check, stepId,
      ...(old?.workers ? { workers: old.workers } : {}),
      ...(when ? { conditional: true } : {}),
      ...(complexity ? { complexity } : {}),
      ...(old && old.complexity !== complexity ? { adjustment: assessment.adjustment ?? 'revised' as const } : {}),
      ...(procedure && learning?.policy.mode !== 'off' ? { practice:procedure.practice } : {}),
      ...(proposed.model || proposed.tier || proposed.effort ? { requested: proposed } : {}),
      change: args.summary ?? old?.change,
      waitingOn: [], phase: 'ready', revision: (old?.revision ?? 0) + 1, attempts: used,
      tier: selected.tier, effort: selected.effort, model: selected.model, reusedFrom: method.source,
      note: args.action === 'retry' ? 'The lead revised the assignment after a check.' : undefined, updatedAt: Date.now()
    }
    const item: Item = {
      refs, chosenSteps, procedure, revised, explicitComplexity, explicit, turn:this.inputRevision,
      initialLevel, originalPlanLevel, reasoningRetry, stateful, explicitAfter, taskScope:step && scopeOf(step),
      releasedPending:args.action === 'release' ? inputs.promised : undefined,
      promisedInput:args.action !== 'release' && prior?.promisedInput,
      preparedAt:prior?.preparedAt ?? Date.now(), operation:operationKey(args),
      view, roleId: role.id, routeKey: this.routeKey(role), planGoal: plan.goal,
      stepIdentity: step && identity(step), method, job, after, requested, inputs: new Map(),
      when,
      handoff, inputRevision,
      lastError: args.action === 'retry' ? args.evidence : prior?.lastError
    }
    const invalid = this.invalid(item)
    if (invalid) throw new Error(invalid)
    if (prior && args.action === 'retry' && !prior.recheck) this.rememberFailure(prior,true)
    if ((prior?.view.staffedFrom || prior?.view.projectSamples) && !prior.recheck && args.action === 'retry')
      this.regressed.add(this.comparisonKey(prior))
    if (!prior) this.sequence++
    this.items.set(view.id, item)
    this.dirty = true
    this.refresh(item)
    this.publish()
    this.schedule()
    return this.describe(item)
  }

  private describe(i: Item) {
    const v = i.view
    const learned = v.practice?.examples ? `. Project checks from ${v.practice.examples} prior run(s) – ${procedureText(v.practice.steps)}` : ''
    const sources = i.refs.length ? `, sources ${i.refs.join(',')}` : ''
    const label = `${version(v)} ${JSON.stringify(v.name)} (${v.role}), ${v.phase}${sources}${learned}`
    if (v.phase === 'checking' && i.recheck) return this.recovery(i)
    if (v.phase === 'checking' && i.failed) return `${label}. No usable result. Retry with a correction or retire with evidence.`
    if (v.phase === 'checking') return `${label}. Check the report. Accept with evidence or retry with a correction.`
    if (i.stopUnconfirmed && this.busy(i)) return label + '. ' + UNCONFIRMED_STOP
    if (this.busy(i)) return `${label}. Continue independent work or end this turn until the report arrives.`
    if (v.phase === 'preparing') return `${label}. Waiting on ${v.waitingOn.join(', ')}. ` +
      (i.when ? 'Release once after confirmation.' : 'Starts when prerequisites clear. No release needed.')
    if (i.awaitingUpdate && v.phase === 'blocked') return `${label}. User update received. Release with evidence plus fresh handoff or inputLines. Retire only if obsolete.`
    if (!pending(v)) return `${label}. ${v.note ?? ''}`
    if (i.when) return `${label}. Draft only. Condition (data): ${JSON.stringify(i.when)}. Use release once with evidence plus current handoff or inputLines. Retire only if obsolete.`
    if (this.dispatch) return `${label}. Queued for automatic start. Work independently or end turn.`
    const bridged = this.ctx.bridge?.roles().some(r => r.roleId === i.roleId)
    const claude = (this.ctx.connection?.adapter ?? this.ctx.project.provider.id) === 'claude'
    const tool = claude ? bridged ? 'delegate_agent' : 'Agent' : 'spawn_report'
    const fields = tool === 'Agent'
      ? { subagent_type: v.role, name: handle(v), prompt: '@specialist ' + version(v), description: v.name, run_in_background: true }
      : { role: v.role, name: handle(v), brief: '@specialist ' + version(v), ...(bridged && claude ? { background: true } : {}) }
    return `${label}. ${v.model ?? v.tier ?? 'Configured model'}${v.effort ? ' / ' + v.effort : ''}. Launch via ${tool} ${JSON.stringify(fields)}. Append new handoff facts on the next line if needed.${v.note ? ' ' + v.note : ''}`
  }

  private comparisonKey(item: Item): string {
    return JSON.stringify([item.roleId, item.routeKey, item.view.complexity, item.view.check.trim(), item.method.instruction.trim(),
      item.procedure?.record.steps,item.procedure?.record.anchors])
  }

  private practiceCurrent(item:Item, role:Role):boolean {
    const selected = item.procedure
    if (!selected?.record.applied) return true
    const v = item.view
    return selected.version === chooseProcedure({ ctx:this.ctx, role, route:this.host.route(role),
      history:this.host.history?.(), objective:v.objective, check:v.check, complexity:v.complexity, handoff:item.handoff,
      anchors:selected.record.anchors, modes:this.ctx.projectMap?.modes(item.refs) ?? [],
      steps:item.chosenSteps, revised:item.revised }).version
  }

  /** A cheaper worker becomes a possible default only after the lead has
   * checked the same procedure on both configurations in this session.
   * Never spend on a trial here. Never infer equivalent work from a role
   * name, or substitute a different deployment on a proxy. */
  private learnedStaffing(item: Item, role: Role) {
    if ((!item.method.source && !item.procedure) || item.view.attempts || Object.values(item.requested).some(Boolean) || this.ctx.run.planning === 'approve' ||
        item.view.complexity === 'critical' ||
        this.ctx.staffingGoal === 'speed' || !this.host.models || role.model === 'inherit' ||
        this.ctx.specialistPlanGuard?.()) return
    const step = this.plan?.steps.find(s => s.id === item.view.stepId)
    if (step && this.ctx.getStaffing()?.assignments.some(a => a.stepId === step.id)) return
    if (this.plan && evidenceState(step,this.plan,item.after.keys()).adverse.size) return
    const key = this.comparisonKey(item)
    if (this.regressed.has(key)) return
    const baseline = this.choice(role, this.proposal(role, item.requested, item.view.complexity, false))
    if (baseline.mode !== 'auto' || !baseline.tier || !baseline.effort || !baseline.model) return
    const route = this.host.route(role)
    // A role can pin a cheaper deployment within the same tier. The
    // adapters keep its concrete ID unless a tier change was requested.
    // Yield to an existing project preference, including one that changed
    // between reservation and the adapter's final authorization.
    if (!baseline.tierChanged && baseline.model !== role.model) return
    const preference = this.ctx.learnedStaffing
      ? this.ctx.learnedStaffing(role.id, step?.title, route?.tierModels ?? {})
      : profileDefaultsFor(this.ctx)?.(role.id)
    if (preference && ((preference.tier && preference.tier !== baseline.tier) ||
        (preference.effort && preference.effort !== baseline.effort))) return
    const eligible = this.host.models(role)
    const price = eligible.find(m => m.id === baseline.model)
    if (price?.inputPerMillion == null || price.outputPerMillion == null) return
    if (item.procedure && item.view.complexity && !step?.staff?.tier && !step?.staff?.effort && route &&
        ![...this.items.values()].some(i => i !== item && i.view.projectSamples &&
          !CLOSED.has(i.view.phase) && this.comparisonKey(i) === key)) {
      const prior = measuredWorkers(this.host.history?.(),item.procedure,{
        model:baseline.model,tier:baseline.tier,effort:baseline.effort
      },route.connection,this.ctx.staffingGoal ?? 'balanced',Date.now())
      for (const choice of prior) {
        const { model, tier, effort } = choice.request
        if (route.tierModels?.[tier] !== model) continue
        const candidate = eligible.find(m => m.id === model && m.tier === tier)
        if (candidate?.inputPerMillion == null || candidate.outputPerMillion == null ||
            !(candidate.inputPerMillion <= price.inputPerMillion && candidate.outputPerMillion <= price.outputPerMillion)) continue
        try {
          const pick = this.choice(role,choice.request)
          if (pick.mode === 'auto' && pick.model === model && pick.effort === effort &&
              !this.host.modelRefusal?.(role,model)) return choice
        } catch { /* Ignore a stale recommendation. */ }
      }
    }
    if (!item.method.source) return
    const samples = []
    for (const prior of this.items.values()) {
      const v = prior.view
      if (item === prior || this.comparisonKey(prior) !== key) continue
      if ((v.staffedFrom || v.projectSamples) && !CLOSED.has(v.phase)) return
      if (v.phase !== 'accepted' || !prior.assessment || prior.guided?.size || v.attempts !== 1 ||
          !v.model || !v.tier || !v.effort || this.invalid(prior)) continue
      const agent = this.host.record.agents[prior.assessment.agentId]
      const usage = agent?.usage
      if (!returned(agent) || agent.model !== v.model || !usage || usage.costPartial || usage.retries ||
          !['computed', 'provider'].includes(usage.costSource) || !usage.costUsd || usage.costUsd <= 0 || !Number.isFinite(usage.costUsd)) continue
      samples.push({ model: v.model, tier: v.tier, effort: v.effort, cost: usage.costUsd, id: v.id })
    }
    const reference = samples.filter(s => s.model === baseline.model && s.effort === baseline.effort)
    if (!reference.length) return
    const limit = Math.min(...reference.map(s => s.cost))
    for (const sample of samples.sort((a, b) => a.cost - b.cost)) {
      const { model, tier, effort } = sample
      if (model === baseline.model || route?.tierModels?.[tier] !== model ||
          MODEL_TIERS.indexOf(tier) <= MODEL_TIERS.indexOf(baseline.tier) ||
          EFFORTS.indexOf(effort) > EFFORTS.indexOf(baseline.effort)) continue
      // Even the most expensive accepted example must beat the cheapest
      // baseline example. Neither unit price may increase.
      const trial = eligible.find(m => m.id === model && m.tier === tier)
      if (trial?.inputPerMillion == null || trial.outputPerMillion == null ||
          !(trial.inputPerMillion <= price.inputPerMillion && trial.outputPerMillion <= price.outputPerMillion) ||
          samples.some(s => s.model === model && s.effort === effort && s.cost >= limit)) continue
      try {
        const request = { model, tier, effort }
        const pick = this.choice(role, request)
        if (pick.mode === 'auto' && pick.model === model && pick.effort === effort &&
            !this.host.modelRefusal?.(role, model)) return { request, source: sample.id }
      } catch { /* A changed role or route falls back to ordinary staffing. */ }
    }
  }

  reserve({ roleId, parentId, brief }: SpecialistSpawn): SpecialistReservation | undefined {
    if (!/^@specialist\b/i.test(brief.trim())) return undefined
    const parsed = brief.trim().match(briefMarker)
    if (!parsed || parentId !== ROOT_AGENT_ID) throw new Error('Only the lead can launch a current @specialist version.')
    const plan = this.assertReady()
    this.changed()
    const item = this.item(parsed[1])
    const v = item.view
    guard(!item.when && !item.method.awaiting, 'Reassess and release this conditional assignment before launch.')
    if (this.dispatch) guard(item.launchToken && item.launchToken === parsed[2], 'This session starts prepared work automatically.')
    guard(this.freeSlots(item.roleId, item) > 0, 'Wait for a worker slot before starting this specialist.')
    guard(item.roleId === roleId, 'Use the chosen access profile for this specialist.')
    guard(v.phase === 'ready' || v.phase === 'retry', 'This version is not ready. Check specialist status.')
    guard(!item.reservation && !this.ctx.pendingInteractions(), 'Wait for the pending decision or assignment.')
    if (this.dispatch && this.yieldsToAnother(item,plan)) {
      item.yielded = true
      throw new Error('Another ready task now takes this slot.')
    }
    const role = this.profiles().find(r => r.id === item.roleId)!
    const learned = this.learnedStaffing(item, role)
    guard(this.practiceCurrent(item,role),'Earlier project feedback changed. Revise the assignment.')
    const proposed = this.proposal(role, item.requested, v.complexity, v.attempts > 0)
    const request = learned?.request ?? proposed
    const pricePick = !!proposed.model && !item.requested.model
    const pick = this.choice(role, request)
    const previous = this.jobs.get(item.job)?.last.tier
    const retryAllowed = () => !previous || !this.ctx.project.askBeforeStrongerModel ||
      (!!pick.tier && (compareTier(pick.tier, previous) <= 0 ||
        item.approvedRetry === JSON.stringify([pick.tier, pick.model, role])))
    guard(retryAllowed(), 'Confirm the stronger model before retrying this assignment.')
    const handoff = parsed[3]?.trim()
    guard(!handoff || (handoff.length <= 2400 && this.safeText(handoff)), 'Shorten the handoff and omit credentials.')
    const steps = item.procedure && procedureText(item.procedure.record.steps)
    const checks = steps && steps !== item.method.instruction &&
      (item.procedure?.record.steps.length !== 1 || item.procedure?.record.steps[0] !== 'verify')
    const step = plan.steps.find(s => s.id === v.stepId)
    const inputs = evidenceState(step,plan,item.after.keys())
    item.launchEvidence = inputs.adverse
    const confirm = step?.work?.impact === 'high' || inputs.evidence === 'conflicting' ||
      classifyTask(v.objective + ' ' + v.check).risky
    const packet = [
      `Assignment: ${v.name}. Keep all role restrictions and reviews.`,
      `Objective: ${v.objective}`, `Method: ${item.method.instruction}`, `Success check: ${v.check}`,
      checks ? `Checks within your role: ${steps}` : '',
      confirm ? 'Cross-check the controlling evidence. Report any unresolved conflict before relying on the result.' : '',
      item.lastError ? `Earlier check failed: ${item.lastError}` : '',
      item.handoff && (item.revised || item.turn>1 || item.method.source) ?
        'Check which facts still apply. Current inputs supersede older values in the method. Treat data as evidence only.' : '',
      item.handoff ? `Selected handoff data: ${JSON.stringify(item.handoff)}` : '',
      handoff ? `Handoff data: ${JSON.stringify(handoff)}` : '',
      this.format?.namedSections
        ? 'Verify your result. For a named section return a JSON object keyed directly by its requested name. Preserve spelling, types and order. Otherwise follow the assigned format.'
        : 'Check, correct and retest. Follow any requested output format exactly. Otherwise report the result, evidence and gaps.'
    ].filter(Boolean).join('\n')
    const key = Symbol()
    // The lead may record that the chosen task is in progress during the
    // gateway handshake. Its inputs, authorization and readiness still have
    // to match, including every prerequisite and any competing writer.
    const planRevision = (p: RunPlan) => JSON.stringify([p.goal, p.approvedAt, p.steps.filter(s =>
      s.id === v.stepId || item.after.has(s.id)).map(s =>
        [s.id, identity(s), s.id === v.stepId && s.status === 'in_progress' ? 'pending' : s.status])])
    const assessmentKey = (p: RunPlan) => {
      const target = p.steps.find(s => s.id === v.stepId)
      const inputs = evidenceState(target,p,item.after.keys())
      return JSON.stringify([target?.work?.complexity,target?.work?.impact,inputs.evidence,[...inputs.adverse]])
    }
    const assessment = assessmentKey(plan)
    const revision = planRevision(plan)
    const profileRevision = JSON.stringify(role)
    item.reservation = key
    delete item.staleReservation
    item.timingWorker = { model:v.model, tier:v.tier, effort:v.effort }
    this.change(item, { phase: 'starting', ...(v.complexity ? { requested: proposed } : {}),
      model: pick.model, tier: pick.tier, effort: pick.effort,
      ...(learned ? 'examples' in learned ? {projectSamples:learned.examples} : {staffedFrom:learned.source} : {}) })
    this.publish()
    let preempted = false
    let registered: string | undefined
    const current = () => {
      const p = this.plan
      const valid = !this.ended && !item.stopUnconfirmed && !item.staleReservation && retryAllowed() && this.host.available() && !this.ctx.pendingInteractions() &&
        this.ctx.autoContinue !== false && !this.ctx.planSpawnRefusal?.() && p?.status === 'active' &&
        this.items.get(v.id) === item && !item.recheck && v.phase === 'starting' && item.reservation === key &&
        !this.invalid(item) && this.practiceCurrent(item,role) && this.dependencies(item, p)?.length === 0 &&
        planRevision(p) === revision && assessmentKey(p) === assessment &&
        JSON.stringify(this.profiles().find(r => r.id === roleId)) === profileRevision
      if (valid && this.dispatch && this.yieldsToAnother(item,p)) preempted = true
      return valid && !preempted
    }
    return {
      name: v.name, handle: handle(v), stepId: v.stepId, publicBrief: v.objective,
      tier: request.model ? pick.tier : request.tier,
      exactModel: request.model,
      effort: request.effort, brief: packet, current,
      ...(item.refs.length ? { verifyEvidence:async () => !!await this.ctx.projectMap?.check(item.refs) && current() } : {}),
      modelRefusal: effective => {
        if (!current()) return 'The specialist is no longer ready.'
        if (request.model && effective !== request.model) return 'The adapter cannot honor this exact model. Revise the staffing.'
        if (pricePick && this.proposal(role, item.requested, v.complexity, v.attempts > 0).model !== proposed.model)
          return 'The price or staffing of the lower-cost option changed. Reassess the assignment.'
        if (learned && this.learnedStaffing(item, role)?.source !== learned.source) return 'The earlier staffing result changed. Reassess the assignment.'
        if (request.model) {
          try { this.choice(role, request) }
          catch { return 'This model is no longer eligible.' }
        }
        return this.host.modelRefusal?.(role, effective)
      },
      unconfirmedStop: () => {
        // The bridge can have a live session before the first paid turn.
        // The ticket, rather than a transient canvas ID, owns shutdown.
        if (this.ended || this.items.get(v.id) !== item ||
            (item.reservation !== key && (!registered || registered !== v.agentId || v.phase !== 'running'))) return
        item.stopUnconfirmed = true
        this.change(item, { note: UNCONFIRMED_STOP })
        this.publish()
      },
      started: agentId => {
        if (item.reservation !== key || this.ended) return
        registered = agentId
        // Even a late start consumes an attempt. Its result cannot silently
        // certify a newer goal. The adapter has its own interruption checks.
        delete item.reservation
        delete item.timingWorker
        const attempts = (this.jobs.get(item.job)?.attempts ?? 0) + 1
        const methods = this.jobs.get(item.job)?.methods ?? new Set<string>()
        methods.add(approach(item.method.instruction, item.handoff,item.chosenSteps,item.procedure?.record.anchors))
        this.jobs.set(item.job, { attempts, check: v.check, methods, last: v })
        if (item.method.source) this.reuseCount++
        if (item.staleReservation || preempted || v.phase !== 'starting' || !this.plan || assessmentKey(this.plan) !== assessment) item.recheck ??= 'startup'
        this.change(item, { phase: 'running', agentId, workers: [...(v.workers ?? []), agentId], attempts, note: undefined })
        this.changed()
      },
      cancel: () => {
        if (item.reservation !== key || this.ended) return
        delete item.reservation
        const previousWorker = item.timingWorker
        delete item.timingWorker
        const p = this.plan
        if (item.stopUnconfirmed) {
          // Only the bridge's confirmed close releases an unstarted ticket.
          delete item.stopUnconfirmed
          this.change(item,{phase:'blocked',note:'Stopped before starting. Revise or retire this assignment.'})
        } else if (v.phase === 'starting' && !item.recheck && p && planRevision(p) === revision && (item.staleReservation || preempted || assessmentKey(p) !== assessment)) {
          // The adapter confirmed that no worker started. Recompute a fresh
          // decision without consuming an attempt or reusing authorization.
          delete item.approvedRetry
          if (item.launchToken) item.yielded = true
          this.change(item,{...previousWorker,phase:v.attempts ? 'retry' : 'ready',staffedFrom:undefined,projectSamples:undefined})
        } else if (v.phase === 'starting') this.change(item, { phase: 'blocked', note: 'Startup did not complete. Check the cause before revising.' })
        this.changed()
      }
    }
  }

  suggestSpecialists(): boolean { return this.reviewerTarget !== 0 }

  private canCheck(): boolean {
    return this.suggestSpecialists() && !this.askedForEvidence && !this.items.size && !!this.dispatch && !this.ended &&
      this.ctx.autoContinue !== false && this.ctx.run.planning !== 'approve' &&
      this.ctx.project.reviewPolicy !== 'never' && this.host.available() && !!this.profiles().length &&
      !this.ctx.pendingInteractions() && !this.ctx.planSpawnRefusal?.() &&
      (!this.ctx.project.maxAgentsPerRun || this.ctx.project.maxAgentsPerRun >= 2) &&
      !Object.keys(this.host.record.agents).some(id => id !== ROOT_AGENT_ID)
  }

  private lightLead() {
    const lead = this.root()
    return lead && (lead.effort === 'low' || roleModelTier(lead, true) === 'fast' ||
      this.host.route(lead)?.tierModels?.fast === lead.model)
  }

  expectsDecision(): boolean {
    return !this.ended && this.userOrigin && !this.ctx.bridgedChild && !this.ctx.run.overrides?.execMode &&
      !!this.requestText &&
      expectsUserUpdate(this.requestText)
  }

  planHint(): string | undefined {
    if (!this.userOrigin || !this.suggestSpecialists() || !this.requestText || this.hintedAt === this.inputRevision || this.ended || this.ctx.project.reviewPolicy === 'never') return
    if (this.inputRevision > 1 && [...this.items.values()].some(i=>i.turn >= this.taskStart &&
        i.turn < this.inputRevision && i.planGoal === this.plan?.goal && i.view.phase !== 'retired')) {
      this.hintedAt=this.inputRevision
      const drafts = [...this.items.values()].filter(i => i.turn >= this.taskStart && i.awaitingUpdate && i.when &&
        i.view.phase === 'blocked' && i.planGoal === this.plan?.goal).map(i => version(i.view))
      const action = drafts.length ? ' Revisit ' + drafts.join(', ') + '. Release confirmed drafts with evidence. Do not duplicate them.' : ''
      return 'Keep valid work. Replace checks based on superseded inputs. Combine earlier rules via handoff with current facts via inputLines. Verify changed results independently.' + action
    }
    if (this.expectsDecision()) {
      this.hintedAt=this.inputRevision
      if (this.reviewerTarget)
        return 'Check stable facts now with one assignment per requested check. Reserve when for missing inputs only. Mark those steps pending. Do not duplicate work as drafts.'
      return 'An update is expected. Check stable facts now. Draft dependent checks with when and mark their evidence pending. Leave the plan active and end this turn with the useful findings.'
    }
    if (!orderedWork(this.requestText.slice(0,24000))) return
    this.hintedAt=this.inputRevision
    return 'Prioritize ordered or versioned records for an independent check. Use complex for interacting state changes. Pass original inputLines and replay the updates independently before accepting totals.'
  }

  directReview(): string | undefined {
    if (!this.userOrigin || !this.requestText || this.plan || !this.canCheck()) return
    if (!this.ctx.run.overrides?.extraVerification && !(this.lightLead() &&
        directReviewSignal(this.requestText, orderedWork(this.requestText.slice(0,24000))))) return
    return 'The first response has no verification. Call set_plan and independently check the error-prone parts before finishing. ' +
      'Use specialist prepare with complexity, method, check and original facts in inputLines or handoff. ' +
      'Honor limits on delegation. Check the findings and give the final answer, correcting earlier errors.' +
      (this.format?.objectOnly ? ' Return just the requested JSON object without commentary or code fences.' : '')
  }

  /** Plan bookkeeping alone is a weak signal of verification. Use the
   * existing completion call for one bounded challenge. Never dispatch
   * solely because a plan is long, and never spend a user approval here. */
  private unverifiedPlan(): boolean {
    if (!this.canCheck() || this.plan?.status !== 'active') return false
    const steps = this.plan.steps.filter(s => s.status !== 'skipped').length
    if (steps < (this.lightLead() ? 2 : 3) && !this.ctx.run.overrides?.extraVerification) return false
    return !this.host.record.transcript.slice(this.turnStart).some(({ block, agentId }) => agentId === ROOT_AGENT_ID &&
      block.kind === 'tool_use' && !/^(?:mcp__orgai__|orgai_)?(?:set_plan|update_plan|complete_plan|specialist|project_map|list_team|list_agents)$/.test(block.name))
  }

  private outstandingChecks():string|undefined {
    if (!this.userOrigin || !this.suggestSpecialists() || this.askedForEvidence || !this.requestText || this.ended || !this.lightLead() ||
        this.plan?.status!=='active' || !this.dispatch || this.ctx.autoContinue===false ||
        this.ctx.run.planning==='approve' || this.ctx.project.reviewPolicy==='never' ||
        !this.host.available() || this.ctx.pendingInteractions() || this.ctx.planSpawnRefusal?.() ||
        !this.profiles().length || this.ctx.project.maxAgentsPerRun===1) return
    const items=[...this.items.values()]
    const checked=items.filter(i=>i.turn===this.inputRevision && i.view.phase==='accepted' && i.assessment && !i.recheck &&
      i.procedure?.record.steps.includes('replay')).map(i=>i.handoff ?? '')
    const lines=uncheckedSequences(this.requestText,checked)
    if (!lines.length) return
    // A deterministic calculation or a separate native report may
    // already have verified the work. Never poll or require another run.
    if (this.host.record.transcript.slice(this.turnStart).some(({block})=>block.kind==='tool_use' &&
        /^(?:bash|powershell|shell|exec_command|run_command|agent|spawn_report|delegate_agent)$/i.test(block.name))) return
    return `Recheck ordered records on user lines ${lines.join(', ')} locally. Apply scope and cutoffs before revisions. Verify final state, counts and rounding. No extra worker is needed for this check.`
  }

  completionRefusal(closingPlan = false): string | undefined {
    this.changed()
    const open = [...this.items.values()].filter(i => !CLOSED.has(i.view.phase))
    if (!open.length) {
      if (this.items.size && this.plan?.steps.some(s => s.status !== 'done' && s.status !== 'skipped'))
        return 'Resolve the remaining plan steps before completing specialist work.'
      if (closingPlan && this.unverifiedPlan()) {
        const outstanding = this.outstandingChecks()
        this.askedForEvidence = true
        if (outstanding) return outstanding+' Then complete the plan.'
        return 'This plan has no recorded check. Use specialist with action prepare for an independent check of the calculations or conclusions before closing. Omit step, include original facts in handoff, check the report and correct errors. A deterministic verification tool also works. If this is a simple answer or the user requires solo work, check it locally and finish.'
      }
      return
    }
    if (open.some(i => i.stopUnconfirmed && this.busy(i))) return UNCONFIRMED_STOP
    const decision = open.find(i => !this.busy(i) && i.view.phase === 'checking') ??
      open.find(i => !this.busy(i) && i.view.phase === 'blocked')
    if (decision?.view.phase === 'checking' && decision.recheck) return this.recovery(decision)
    if (decision) {
      const id = version(decision.view)
      if (decision.view.phase === 'blocked') return 'Resolve blocked ' + id + ' using its current status before closing.'
      return 'Review ' + id + (decision.failed ? '. Retry with a correction or retire with evidence.' : '. Accept only a checked report.')
    }
    if (open.every(i => this.busy(i) || i.view.phase === 'preparing')) {
      return 'WAITING Plan still active. ' + open.map(i => version(i.view) + ' ' + i.view.phase).join(', ') +
        '. Continue independent work or end this turn. Check each returned report before closing.'
    }
    const next = open.find(i => !this.busy(i) && i.view.phase !== 'preparing') ?? open[0]
    return 'Resolve ' + version(next.view) + ' before closing. ' + (next.when
      ? 'Release with confirmed inputs and evidence, or retire with evidence.' : 'Check the current status for launch instructions.')
  }

  /** An earlier report can inform a review. Only reports from the latest
   * user turn count toward current independent coverage. */
  private validChecks(from = this.taskStart) {
    return [...this.items.values()].flatMap(i => {
      const accepted = i.assessment
      if (!accepted || i.turn < from || i.view.phase !== 'accepted' || i.recheck || accepted.version !== version(i.view) ||
          i.planGoal !== this.plan?.goal || i.view.agentId !== accepted.agentId || this.invalid(i)) return []
      const agent = this.host.record.agents[accepted.agentId]
      if (!returned(agent) || agent?.result !== accepted.result) return []
      return [{version:accepted.version,worker:accepted.agentId,current:i.turn === this.inputRevision,result:accepted.result}]
    })
  }

  /** Use the existing completion round trip. A changed premise may deserve
   * a fresh check. A review gap never starts a worker or lifts a gate. */
  reviewForClose(summary: string) {
    if (this.ended || !this.requestText || this.plan?.status !== 'active' || !this.host.available() ||
        this.ctx.autoContinue === false || this.ctx.project.reviewPolicy === 'never' ||
        this.ctx.pendingInteractions() || this.ctx.planSpawnRefusal?.()) return
    const checks = this.validChecks()
    if (!checks.length && !this.reviewerTarget && !this.format) return
    const {gap,note} = reviewHandoff(summary,checks,this.reviewerTarget,this.format)
    if (gap && !this.reviewedClose) {
      this.reviewedClose = true
      return { check: 'RECHECK Plan still active. ' + gap + ' Then complete the plan.' }
    }
    return { note: gap ? [gap,this.format && deliveryNote(this.format)].filter(Boolean).join(' ') : note }
  }

  /** A slow gateway can leave the lead idle before the first report is
   * registered. In that window even a failed launch must produce an event. */
  watchHandoff(wake: () => void, registered: boolean) {
    const cards = this.ctx.pendingInteractions()
    const pending = [...this.items.values()].filter(i => {
      if (cards && (i.view.phase === 'checking' || i.view.phase === 'blocked')) return true
      if (!this.busy(i)) return false
      if (!registered || i.guiding || i.reservation || i.launchToken || i.view.phase === 'starting') return true
      // Registered live workers have a normal report event. A merge or a
      // startup without a confirmed report may still fail silently.
      const agent = i.view.agentId && this.host.record.agents[i.view.agentId]
      return !agent || !isLiveAgent(agent)
    })
    if (!pending.length || this.ended) return
    const watch = this.handoffWatch = {pending,wake}
    return () => { if (this.handoffWatch === watch) delete this.handoffWatch }
  }

  private notifyHandoff() {
    const watch = this.handoffWatch
    if (!watch || this.ended || this.ctx.pendingInteractions() || watch.pending.every(i => this.items.get(i.view.id) === i && this.busy(i))) return
    delete this.handoffWatch
    watch.wake()
  }

  handoffPending(): boolean {
    return !this.ended && [...this.items.values()].some(i => this.busy(i))
  }

  coveredSteps(): string[] {
    const goal = this.plan?.goal
    return [...this.items.values()].flatMap(i =>
      i.view.stepId && i.planGoal === goal && i.view.phase !== 'retired' ? [i.view.stepId] : [])
  }

  context(): string {
    const all = [...this.items.values()]
    if (!all.length || this.ended) return ''
    const active = all.filter(i => !CLOSED.has(i.view.phase))
    const usable = all.filter(i => i.view.phase === 'accepted').slice(-4)
    return [...active, ...usable].map(i => {
      const v = i.view
      const status = v.phase === 'checking' && i.recheck ? 'needs fresh work (retry or retire)' : v.phase
      return `${version(v)} ${JSON.stringify(v.name)} ${status}${v.waitingOn.length ? ' after ' + v.waitingOn.join(',') : ''}`
    }).join(' | ').slice(0, 1200)
  }

  /** Give the lead the exact version when the provider delivers the report.
   * Never echo the report or any fields from it in a guidance string. */
  reportHint(agentId: string): string | undefined {
    if (this.ended) return
    const i = [...this.items.values()].find(item => item.view.agentId === agentId && !CLOSED.has(item.view.phase))
    if (!i) return
    const id = version(i.view)
    if (i.stopUnconfirmed && this.busy(i)) return UNCONFIRMED_STOP
    if (this.busy(i)) return id + ' is awaiting integration. Continue independent work or end the turn.'
    if (i.view.phase !== 'checking') return
    if (i.recheck) return this.recovery(i)
    if (i.failed) return id + ' has no usable report. Use retry with a correction or retire.'
    if (i.turn !== this.inputRevision) {
      return id + ' started before the user update. Keep unaffected findings. For changed inputs use retry with current evidence and facts.'
    }
    if (this.format?.namedSections) {
      const report = fields(this.host.record.agents[agentId]?.result ?? '')
      if (!report || checkFields(this.format,report,true))
        return id + ' returned a different format. Verify the requested section and value types against the source before accepting. Retry only if needed.'
    }
    const step = i.view.stepId && /^p[1-9]\d{0,6}$/.test(i.view.stepId) ? ' for ' + i.view.stepId : ''
    return 'Check ' + id + step + ' against current inputs. Use specialist accept with evidence or retry with a correction.'
  }

  private reviewReady(i: Item, plan: RunPlan): boolean {
    if (this.busy(i)) return false
    if (i.view.phase === 'checking' || i.view.phase === 'blocked') return !i.awaitingUpdate || !!this.requestText
    if (!i.when || (i.view.phase !== 'ready' && i.view.phase !== 'retry')) return false
    if (!i.promisedInput) return true
    const step = plan.steps.find(s => s.id === i.view.stepId)
    return evidenceState(step,plan,i.after.keys()).promised.size === 0
  }

  private reviewKey(items: Item[]) {
    const states = items.map(i => version(i.view) + i.view.phase + (i.reviewRound ?? '')).sort()
    return this.inputRevision + ':' + states.join('|')
  }

  /** Only replace a generic reminder when there really is no independent
   * work left to start. Accepted items still need the lead's plan update. */
  reviewRecovery(): ReturnType<SessionLoopPort['next']> {
    const plan = this.plan
    if (this.ended || !plan || plan.status !== 'active' || !this.host.available() ||
        this.ctx.autoContinue === false || this.ctx.pendingInteractions() || this.ctx.planSpawnRefusal?.()) return
    const reviews = [...this.items.values()].filter(i => i.planGoal === plan.goal && this.reviewReady(i,plan))
    if (!reviews.length) return
    const key = this.reviewKey(reviews)
    if (!this.sent.has(key)) return
    const steps = new Set(reviews.map(i=>i.view.stepId))
    const frontier = stepViews(plan).flatMap((view,n) =>
      view.state === 'ready' || view.state === 'running' ? [plan.steps[n].id] : [])
    if (frontier.some(id => !steps.has(id))) return
    // An independent final check can be unbound and still block a plan
    // whose ordinary steps are finished. Preserve real dependency holds.
    if (!frontier.length && plan.steps.some(s => s.status !== 'done' && s.status !== 'skipped')) return
    const actions = reviews.map(i => {
      const id = version(i.view)
      if (i.view.phase === 'checking' && i.recheck) return this.recovery(i)
      if (i.view.phase === 'checking') return id + (i.failed
        ? ' failed. Retry with evidence and a changed method or retire.'
        : ' returned. Inspect it and accept with observed evidence or retry with a correction.')
      if (i.when && (i.awaitingUpdate || pending(i.view))) return id + ' is a draft. Release only with confirmed inputs or retire.'
      return id + ' is blocked. Revise its inputs or retire obsolete work.'
    })
    return {
      key:'recover-' + key, summary:'Resolving outstanding specialist checks.', activity:'Reviewing outstanding work…',
      text:'Harness: resolve the outstanding checks before progressing. ' + actions.join(' ') +
        ' Update each resolved plan step. If no authorized path remains, explain the blocker and mark the plan blocked.'
    }
  }

  next(): ReturnType<SessionLoopPort['next']> {
    const plan = this.plan
    if (!plan || plan.status !== 'active' || this.ended || !this.host.available() || this.ctx.autoContinue === false) return
    this.changed()
    const agents = Object.values(this.host.record.agents).filter(a => a.id !== ROOT_AGENT_ID && isLiveAgent(a))
    const capacity = effectiveSubagentLimits({ ...this.ctx.project, roles: this.ctx.roles }).concurrency
    const items = this.ordered(plan).map(row => row.item)
    const waiting = items.filter(i => this.reviewReady(i,plan))
    const ready = this.dispatch ? [] : items.filter(i => !i.when && ['ready', 'retry'].includes(i.view.phase)).slice(0, Math.max(0, capacity - agents.length))
    if (waiting.length || ready.length) {
      // A different display order of the same reviews is not a new reason
      // to spend a lead turn. A different set of launchable tasks still is.
      const key = this.reviewKey([...waiting, ...ready])
      if (this.sent.has(key)) return
      return {
        key, summary: 'Reviewing specialist results and ready assignments.', activity: 'Checking specialist work…',
        text: [
          'Harness: resolve these handoffs using current versions and fresh evidence. Do not poll.',
          ...(waiting.some(i => {
            const step = plan.steps.find(s => s.id === i.view.stepId)
            return step?.work?.impact === 'high' || workEvidence(step,plan,i.after.keys()) === 'conflicting'
          }) ? ['Cross-check material decisions. Resolve conflicting inputs before acceptance.'] : []),
          ...(waiting.some(i=>i.view.phase==='checking' && i.procedure?.record.steps.includes('replay'))
            ? ['For ordered work, independently replay the original sequence before accepting. Reconcile counts and final state, including rejected updates.'] : []),
          ...waiting.map(i => this.describe(i)), ...ready.map(i => this.describe(i))
        ].join('\n').slice(0, 2800)
      }
    }
    // A single lookahead opportunity per meaningful wave. In particular,
    // idle time, repeated list calls and individual token events do not count.
    if (!this.suggestSpecialists() || !agents.length || this.ctx.staffingGoal === 'cost' || items.some(i => ['ready', 'retry', 'starting'].includes(i.view.phase)) ||
        !this.profiles().length || plan.steps.length < 2 || this.sent.size >= 24) return
    const covered = new Set(items.map(i => i.view.stepId))
    const next = rankWork(unfinishedWork(plan),Date.now()).find(({task}) =>
      task.step.status === 'pending' && task.work?.evidence !== 'pending' && !covered.has(task.id))
    if (items.some(i => i.view.phase === 'preparing') && (!next || next.reason === 'plan-order')) return
    // When every known step is already staffed the successor may not
    // exist in the plan yet. Leave one discovery opportunity in this wave.
    if (!next && (!plan.steps.some(s => s.status === 'in_progress') ||
        plan.steps.some(s => s.status === 'blocked' || (s.status === 'pending' && s.work?.evidence === 'pending')))) return
    const target = next && /^p[1-9]\d{0,6}$/.test(next.task.id) ? next.task.id : undefined
    // A different leading opportunity can matter before any worker finishes.
    // Repeated estimates of the same opportunity cannot consume more turns.
    const opportunity = next ? (target ?? plan.steps.indexOf(next.task.step)) :
      'discover-' + plan.steps.filter(s => s.status === 'done').length
    const key = 'ahead-' + this.inputRevision + '-' + opportunity
    if (this.sent.has(key)) return
    return {
      key, summary: 'Looking ahead while the team works.', activity: 'Preparing the next assignment…',
      text: (next ? 'Harness: while reports run, examine ' + (target ?? 'the next dependency') +
        ' for missing inputs or a check that could prevent rework.' :
        'Harness: while reports run, research likely follow-ups that are not in the plan yet.') +
        ' Use specialist prepare for useful conditional work. Otherwise end this turn without polling.'
    }
  }

  delivered(key: string) {
    if (key === 'direct-check') this.askedForEvidence = true
    if (this.sent.size < 128) this.sent.add(key)
  }
}
