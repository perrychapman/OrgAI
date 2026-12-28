import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BridgeSpawnInput, BridgeSpawnResult, BridgedRole, RuntimeContext, RuntimeSession } from './types'
import type { Role, RunRecord, SessionLoopSnapshot } from '@shared/types'
import { CodexAdapter, type CodexServerLike } from './codex'
import type { CodexAppServerOptions } from './codexAppServer'
import { fakeCtx, fakeQuestion, project, role } from './testHelpers'
import { STRONGER_MODEL_ASK_TIMEOUT_MS } from './staffing'
import type { StaffingBook } from './staffingBook'
import type { SessionLoopPort, SpecialistReservation } from './sessionLoopApi'
import { SessionLoop } from './sessionLoop'

// Run staffing on the Codex adapter (orchestration-efficiency 4.3 "Mechanics"): spawn_report tier / effort, the thread's
// model and the effort every message to it carries, against a scripted app-server (no codex binary, no tokens).

/* eslint-disable @typescript-eslint/no-explicit-any */
class FakeServer implements CodexServerLike {
  requests: { method: string; params: any }[] = []
  private notify_: ((m: string, p: unknown) => void)[] = []
  private serverRequest_?: (m: string, p: unknown) => Promise<unknown>
  private threadCount = 0
  private turnCount = 0
  /** thread/start numbers (1-based, counting every start) that fail. */
  failStarts = new Set<number>()
  private startCount = 0
  /** turn/start numbers (1-based, counting every start) that fail. */
  failTurns = new Set<number>()
  private turnStartCount = 0
  beforeReportThreadStart?: () => Promise<void>
  onReportTurnStart?: (threadId: string, turnId: string) => void
  readonly exited: Promise<void>
  private markExited!: () => void
  constructor(readonly options: CodexAppServerOptions) {
    this.exited = new Promise((r) => (this.markExited = r))
  }
  async start(): Promise<unknown> {
    return {}
  }
  async request<T>(method: string, params?: unknown): Promise<T> {
    this.requests.push({ method, params })
    switch (method) {
      case 'thread/start': {
        if (this.failStarts.has(++this.startCount)) throw new Error('thread/start refused')
        if (this.startCount > 1 && this.beforeReportThreadStart) await this.beforeReportThreadStart()
        const request = params as { cwd?: string; isolatedDynamicTools?: boolean }
        const thread = { id: `th-${++this.threadCount}` }
        const result = { thread, model: 'gpt-test', cwd: request.cwd }
        if (!request.isolatedDynamicTools) return result as T
        return { ...result, thread: { ...thread, ephemeral: true, path: null }, isolatedDynamicTools: true, approvalPolicy: 'never', sandbox: { type: 'readOnly', networkAccess: false }, instructionSources: [] } as T
      }
      case 'turn/start': {
        if (this.failTurns.has(++this.turnStartCount)) throw new Error('turn/start refused')
        const turnId = `tu-${++this.turnCount}`
        const { threadId } = params as { threadId: string }
        if (threadId !== 'th-1') this.onReportTurnStart?.(threadId, turnId)
        return { turn: { id: turnId } } as T
      }
      case 'turn/steer':
        return { turnId: (params as { expectedTurnId: string }).expectedTurnId } as T
      default:
        return {} as T
    }
  }
  notify(): void {}
  onNotification(h: (m: string, p: unknown) => void): () => void {
    this.notify_.push(h)
    return () => void this.notify_.splice(this.notify_.indexOf(h), 1)
  }
  onServerRequest(h: (m: string, p: unknown) => Promise<unknown>): void {
    this.serverRequest_ = h
  }
  onExit(): () => void {
    return () => {}
  }
  close(): void {
    this.markExited()
  }
  push(method: string, params: unknown): void {
    for (const h of [...this.notify_]) h(method, params)
  }
  ask(method: string, params: unknown): Promise<any> {
    return this.serverRequest_!(method, params) as Promise<any>
  }
  of(method: string): { method: string; params: any }[] {
    return this.requests.filter((r) => r.method === method)
  }
  turnStarts(threadId: string): any[] {
    return this.of('turn/start').filter((r) => r.params.threadId === threadId)
  }
}

const TIER_MODELS = { top: 'gpt-top', deep: 'gpt-deep', everyday: 'gpt-everyday', fast: 'gpt-fast' }
const CONNECTION = { connection: 'chatgpt' as never, adapter: 'codex' as const, tierModels: TIER_MODELS }
const PROXY_CONNECTION = {
  connection: 'proxy-0a1b2c3d', adapter: 'codex', codexAuth: 'apiKey', apiKey: 'fake-proxy-key',
  openaiBaseUrl: 'http://unused.invalid/v1', tierModels: { ...TIER_MODELS, fast: 'proxy-fast' }
} satisfies NonNullable<RuntimeContext['connection']>

/** Lead (root, deep) -> engineer (everyday, effort high), analyst2 (everyday, effort xhigh) and a bridged analyst. */
function chart(): Role[] {
  return [
    role({ id: 'r-lead', slug: 'lead', name: 'Lead', canSpawn: true, spawnable: ['r-eng', 'r-x', 'r-ext'], model: 'deep', tier: 'deep', effort: 'high' }),
    role({ id: 'r-eng', slug: 'engineer', name: 'Engineer', tools: ['Read'], reportsTo: 'r-lead', model: 'everyday', tier: 'everyday', effort: 'high' }),
    role({ id: 'r-x', slug: 'xeng', name: 'Xeng', tools: ['Read'], reportsTo: 'r-lead', model: 'everyday', tier: 'everyday', effort: 'xhigh' }),
    role({ id: 'r-ext', slug: 'analyst', name: 'Analyst', tools: ['Read'], reportsTo: 'r-lead', model: 'claude-sonnet-4-5' })
  ]
}
const BRIDGED: BridgedRole = { roleId: 'r-ext', slug: 'analyst', name: 'Analyst', connection: 'anthropic', connectionName: 'Anthropic', adapter: 'claude' }

const call = (threadId: string, callId: string, tool: string, args: Record<string, unknown>) => ({ threadId, turnId: 'tu-1', callId, namespace: null, tool, arguments: args })
const turnDone = (threadId: string, turnId: string) => ({ threadId, turn: { id: turnId, status: 'completed', items: [], error: null } })
const turnFailed = (threadId: string, turnId: string, message = 'boom') => ({ threadId, turn: { id: turnId, status: 'failed', items: [], error: { message } } })
const agentMessage = (threadId: string, id: string, body: string) => ({ threadId, turnId: 'x', item: { type: 'agentMessage', id, text: body, phase: 'final_answer' } })
const SPECIALIST_BRIEF = '@specialist s1.1\nCheck the inputs.'
const LOOP_CONTEXT = 's1.1 "Input Auditor" ready'

async function rejectReturnedWork(ctx: ReturnType<typeof fakeCtx>, s: FakeServer, session: RuntimeSession): Promise<void> {
  s.push('item/completed', agentMessage('th-2', 'm1', 'Returned the result for verification.'))
  s.push('turn/completed', turnDone('th-2', 'tu-2'))
  const agentId = ctx.getStaffing()!.assignments[0]!.agentId!
  await vi.waitFor(() => expect(ctx.events.some((e) => e.type === 'agent.upsert' && e.agent.id === agentId && e.agent.state === 'done')).toBe(true))
  // The integration tests exercise the host check. Here its verdict reaches the report adapter's staffing book.
  const runtime = session as unknown as { staffing: StaffingBook }
  runtime.staffing.verifiedFailure(agentId, true)
}

function specialistLoop(fields: Partial<SpecialistReservation> = {}) {
  const ticket = {
    name: 'Input Auditor', handle: 'input-auditor', brief: 'Audit input assumptions with the approved evidence.',
    tier: 'fast' as const, effort: 'low' as const,
    ...fields,
    current: vi.fn(() => true), started: vi.fn(), cancel: vi.fn()
  }
  const loop = {
    connect: vi.fn<NonNullable<SessionLoopPort['connect']>>(),
    reserve: vi.fn<SessionLoopPort['reserve']>(() => ticket),
    command: vi.fn(() => 'Specialist command accepted.'),
    context: vi.fn(() => LOOP_CONTEXT),
    completionRefusal: vi.fn(),
    next: vi.fn(),
    delivered: vi.fn()
  } satisfies SessionLoopPort
  const launch = { roleId: 'r-eng', role: 'engineer', name: ticket.name, handle: ticket.handle, marker: SPECIALIST_BRIEF }
  return { loop, ticket, launch }
}

describe('Codex run staffing', () => {
  let dir = ''
  let session: RuntimeSession | undefined
  beforeEach(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-codex-staffing-')))
  })
  afterEach(async () => {
    await session?.stop()
    session = undefined
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
  })

  async function start(over: Partial<RuntimeContext> = {}, projectOver: Partial<ReturnType<typeof project>> = {}) {
    const servers: FakeServer[] = []
    const adapter = new CodexAdapter({ createServer: (o) => (servers.push(new FakeServer(o)), servers.at(-1)!) })
    const roles = chart()
    const ctx = fakeCtx({ project: project({ path: dir, roles, isolateWriters: false, ...projectOver }), roles, connection: CONNECTION, autoContinue: false, ...over })
    session = await adapter.start(ctx)
    await vi.waitFor(() => expect(servers[0]?.turnStarts('th-1')).toHaveLength(1))
    const s = servers[0]!
    return { ctx, s }
  }
  const plan = (s: FakeServer, steps: unknown[]) => s.ask('item/tool/call', call('th-1', 'cp', 'set_plan', { goal: 'Ship', steps }))
  const spawn = (s: FakeServer, id: string, args: Record<string, unknown>) => s.ask('item/tool/call', call('th-1', id, 'spawn_report', { brief: 'Do it', ...args }))
  const efforts = (s: FakeServer, threadId: string) => s.turnStarts(threadId).map((r) => r.params.effort)

  it('applies a plan step\'s pick: the thread starts on the tier\'s model and every message carries the effort', async () => {
    const { ctx, s } = await start()
    await plan(s, [{ title: 'Build', staff: { role: 'engineer', tier: 'fast', effort: 'low' } }])
    const out = await spawn(s, 'c1', { role: 'engineer' })
    expect(out.success).toBe(true)
    expect(out.contentItems[0].text).toContain('Spawned engineer-1 (engineer) on fast / low (chosen by the orchestrator)')
    expect(s.of('thread/start')[1]!.params.model).toBe('gpt-fast')
    expect(efforts(s, 'th-2')).toEqual(['low'])
    // A later message to the report still carries the effort.
    s.push('turn/completed', turnDone('th-2', 'tu-2'))
    await s.ask('item/tool/call', call('th-1', 'c2', 'message_agent', { to: 'engineer-1', message: 'More' }))
    await vi.waitFor(() => expect(s.turnStarts('th-2').length + s.of('turn/steer').length).toBeGreaterThan(1))
    expect(efforts(s, 'th-2').filter(Boolean).every((e) => e === 'low')).toBe(true)
    // The root is untouched.
    expect(s.of('thread/start')[0]!.params).not.toHaveProperty('model')
    expect(efforts(s, 'th-1')).toEqual(['high'])
    // The row carries the report's agent id and the step id.
    const childId = ctx.events.find((e) => e.type === 'agent.upsert' && e.agent.handle === 'engineer-1')!
    const row = ctx.getStaffing()!.assignments[0]!
    expect(row).toMatchObject({ roleId: 'r-eng', stepId: 'p1', tier: 'fast', effort: 'low', source: 'orchestrator' })
    expect(row.agentId).toBe((childId as { agent: { id: string } }).agent.id)
  })

  it('a value on the call wins over the plan step, field by field', async () => {
    const { s } = await start()
    await plan(s, [{ title: 'Build', staff: { role: 'engineer', tier: 'everyday', effort: 'low' } }])
    const out = await spawn(s, 'c1', { role: 'engineer', tier: 'fast', effort: 'medium' })
    expect(out.contentItems[0].text).toContain('fast / medium (chosen by the orchestrator)')
    expect(s.of('thread/start')[1]!.params.model).toBe('gpt-fast')
    expect(efforts(s, 'th-2')).toEqual(['medium'])
  })

  it('clamps a request above the role\'s ceiling and says so; the thread runs as the chart has it', async () => {
    const { s } = await start()
    const out = await spawn(s, 'c1', { role: 'engineer', tier: 'top', effort: 'max' })
    const text = out.contentItems[0].text as string
    expect(text).toMatch(/everyday \/ high \(.*top/)
    expect(s.of('thread/start')[1]!.params.model).toBe('gpt-test')
    expect(efforts(s, 'th-2')).toEqual(['high'])
  })

  it('maps an effort Codex cannot send (xhigh) down to the nearest it can', async () => {
    const { s } = await start()
    const out = await spawn(s, 'c1', { role: 'xeng', effort: 'xhigh' })
    expect(out.success).toBe(true)
    expect(efforts(s, 'th-2')).toEqual(['high'])
    expect(out.contentItems[0].text).toContain('everyday / high')
  })

  it('Project.staffing fixed changes nothing: the model and the effort sent are the chart\'s', async () => {
    const { ctx, s } = await start({}, { staffing: 'fixed' })
    await plan(s, [{ title: 'Build', staff: { role: 'engineer', tier: 'fast', effort: 'low' } }])
    await spawn(s, 'c1', { role: 'engineer', tier: 'fast', effort: 'low' })
    // Today: a tier-named role sends no model of its own (the thread takes its parent's, 'gpt-test'), and the role's own effort goes on the first message only.
    expect(s.of('thread/start')[1]!.params.model).toBe('gpt-test')
    expect(efforts(s, 'th-2')).toEqual(['high'])
    s.push('turn/completed', turnDone('th-2', 'tu-2'))
    await s.ask('item/tool/call', call('th-1', 'c2', 'message_agent', { to: 'engineer-1', message: 'More' }))
    await vi.waitFor(() => expect(s.turnStarts('th-2').length + s.of('turn/steer').length).toBeGreaterThan(1))
    expect(efforts(s, 'th-2').slice(1).every((e) => e === undefined)).toBe(true)
    // The same for a role with an effort Codex cannot send: nothing is sent, as today.
    await spawn(s, 'c3', { role: 'xeng', effort: 'low' })
    expect(efforts(s, 'th-3')).toEqual([undefined])
    void ctx
  })

  it('a spawn whose result does not override behaves exactly as today (the parent\'s model, the role\'s effort on the first message only)', async () => {
    const { s } = await start()
    await spawn(s, 'c1', { role: 'engineer' })
    expect(s.of('thread/start')[1]!.params.model).toBe('gpt-test')
    expect(efforts(s, 'th-2')).toEqual(['high'])
  })

  it('a bridged role gets the tier and effort of the call through the bridge (which bounds them on its own connection)', async () => {
    const spawnBridge = vi.fn((input: BridgeSpawnInput) => new Promise<BridgeSpawnResult>(() => input.onStarted?.({ agentId: 'b1', handle: 'analyst-1' })))
    const { ctx, s } = await start({ bridge: { roles: () => [BRIDGED], spawn: spawnBridge } })
    const out = await spawn(s, 'c1', { role: 'analyst', tier: 'top', effort: 'max' })
    expect(out.success).toBe(true)
    expect(out.contentItems[0].text).not.toContain('ignored')
    expect(spawnBridge.mock.calls[0]![0]).toMatchObject({ tier: 'top', effort: 'max' })
    expect(ctx.updateStaffing).not.toHaveBeenCalled()
  })

  it.each([false, true])('starts the requested specialist on its role and connection, isolated=%s', async (isolated) => {
    const { loop, ticket } = specialistLoop({ stepId: 'p2' })
    const release = vi.fn()
    const prepareAssignment = vi.fn(async () => ({ guidance: 'Preserve the assignment guard guidance.', release }))
    const connection = isolated ? PROXY_CONNECTION : CONNECTION
    const { ctx, s } = await start({ sessionLoop: loop, prepareAssignment, connection })
    await plan(s, [
      { title: 'Other engineering work', staff: { role: 'engineer', tier: 'everyday' } },
      { title: 'Audit input assumptions', staff: { role: 'engineer', tier: 'everyday' } }
    ])

    const out = await spawn(s, 'c1', { role: 'engineer', brief: SPECIALIST_BRIEF, tier: 'everyday', effort: 'high', isolated })

    expect(out.success).toBe(true)
    expect(out.contentItems[0].text).toContain('Spawned input-auditor (engineer) on fast / low')
    expect(loop.reserve).toHaveBeenCalledWith({ roleId: 'r-eng', parentId: 'root', brief: SPECIALIST_BRIEF })
    expect(prepareAssignment).toHaveBeenCalledWith({ roleId: 'r-eng', brief: ticket.brief })
    expect(s.of('thread/start')[1]!.params).toMatchObject({ model: isolated ? 'proxy-fast' : 'gpt-fast' })
    if (isolated) {
      expect(s.options.env?.ORGAI_CODEX_API_KEY).toBe('fake-proxy-key')
      expect(s.of('thread/start')[1]!.params).toMatchObject({ isolatedDynamicTools: true, ephemeral: true, sandbox: 'read-only' })
    }
    const first = s.turnStarts('th-2')[0]!.params
    expect(first.effort).toBe('low')
    expect(first.input[0].text).toContain(ticket.brief)
    expect(first.input[0].text).toContain('Preserve the assignment guard guidance.')
    expect(first.input[0].text).not.toContain('@specialist')
    const child = ctx.events.find((e) => e.type === 'agent.upsert' && e.agent.handle === ticket.handle)
    expect(child).toMatchObject({ agent: { name: ticket.name, roleId: 'r-eng', roleSlug: 'engineer' } })
    const agentId = child?.type === 'agent.upsert' ? child.agent.id : undefined
    expect(ticket.started.mock.calls).toEqual([[agentId]])
    expect(release.mock.calls).toEqual([[agentId]])
    expect(ticket.cancel).not.toHaveBeenCalled()
    expect(ctx.getStaffing()?.assignments).toMatchObject([{ agentId, stepId: 'p2', tier: 'fast', effort: 'low' }])
  })

  it.each([false, true])('dispatches a specialist through the registered host launcher, proxy=%s', async (proxy) => {
    const { loop, ticket, launch } = specialistLoop({ stepId: 'p1' })
    const connection = proxy ? PROXY_CONNECTION : CONNECTION
    const { ctx, s } = await start({ sessionLoop: loop, connection })
    await plan(s, [{ title: 'Audit input assumptions', staff: { role: 'engineer' } }])
    expect(loop.connect).toHaveBeenCalledTimes(1)

    await loop.connect.mock.calls[0]![0](launch)

    expect(loop.reserve.mock.calls).toEqual([[{ roleId: 'r-eng', parentId: 'root', brief: launch.marker }]])
    expect(s.of('thread/start')[1]!.params.model).toBe(proxy ? 'proxy-fast' : 'gpt-fast')
    const first = s.turnStarts('th-2')[0]!.params
    expect(first).toMatchObject({ effort: 'low', input: [expect.objectContaining({ text: expect.stringContaining(ticket.brief) })] })
    const agentId = ticket.started.mock.calls[0]![0]
    expect(ctx.events).toContainEqual(expect.objectContaining({
      type: 'agent.upsert', agent: expect.objectContaining({ id: agentId, parentId: 'root', name: ticket.name, handle: ticket.handle, roleId: 'r-eng', spawnToolUseId: expect.any(String) })
    }))
    expect(ctx.getStaffing()?.assignments).toMatchObject([{ agentId, stepId: 'p1', tier: 'fast', effort: 'low' }])
    expect(ticket.started).toHaveBeenCalledTimes(1)
  })

  it('launches with the real loop controller and reuses a method after the lead checks the report', async () => {
    const roles = chart()
    const ctx = fakeCtx({ project: project({ path: dir, roles, isolateWriters: false }), roles, connection: PROXY_CONNECTION, autoContinue: true })
    const record: RunRecord = { summary: ctx.run, agents: {}, transcript: [], logs: [] }
    const snapshots: SessionLoopSnapshot[] = []
    const loop = new SessionLoop({ ctx, record, route: () => PROXY_CONNECTION, available: () => true,
      publish: (snapshot) => snapshots.push(snapshot), redact: (text) => text })
    const emit = ctx.emit
    ctx.emit = (event) => {
      emit(event)
      if (event.type === 'agent.upsert') {
        record.agents[event.agent.id] = event.agent
        loop.changed(event.agent.id)
      }
    }
    ctx.sessionLoop = loop
    let server: FakeServer | undefined
    const adapter = new CodexAdapter({ createServer: (options) => (server = new FakeServer(options)) })
    session = await adapter.start(ctx)
    await vi.waitFor(() => expect(server?.turnStarts('th-1')).toHaveLength(1))
    const s = server!
    await plan(s, [{ title: 'Audit input totals', staff: { role: 'engineer' } }, { title: 'Audit output totals', staff: { role: 'engineer' } }])
    const command = (id: string, args: Record<string, unknown>) => s.ask('item/tool/call', call('th-1', id, 'specialist', args))
    const latest = () => snapshots.at(-1)
    const method = 'Cross-check each total against the rows in both feeds.'
    const prepared = await command('c1', { action: 'prepare', name: 'Input Auditor', role: 'engineer', step: 'p1',
      objective: 'Verify input totals', check: 'The input sums must agree.', method, tier: 'fast', effort: 'low' })
    expect(prepared.contentItems[0].text).toContain('Queued for automatic start.')
    await vi.waitFor(() => expect(latest()?.specialists[0]?.phase).toBe('running'))
    expect(s.turnStarts('th-2')[0]!.params.input[0].text.includes(method)).toBe(true)
    expect(ctx.getStaffing()?.assignments[0]).toMatchObject({ stepId: 'p1', model: 'proxy-fast' })

    s.push('turn/started', { threadId: 'th-2', turn: { id: 'tu-2' } })
    const correction = 'Reconcile private row marker ONLY_THIS_WORKER.'
    const guided = await command('c1-guide', { action: 'guide', id: 's1.1', handoff: correction })
    expect(guided.contentItems[0].text).toContain('Sent to the active worker')
    expect(s.of('turn/steer').some(r => r.params.threadId === 'th-2' && r.params.input[0].text.includes(correction))).toBe(true)
    expect(JSON.stringify(ctx.events.filter(e => e.type === 'transcript' && e.entry.agentId === latest()?.specialists[0].agentId)))
      .not.toContain('ONLY_THIS_WORKER')
    s.push('item/completed', agentMessage('th-2', 'm1', 'Each source feed sums to 15.'))
    s.push('turn/completed', turnDone('th-2', 'tu-2'))
    expect(latest()?.specialists[0]?.phase).toBe('checking')
    const accepted = await command('c2', { action: 'accept', id: 's1.1', evidence: 'Independently summed both source feeds and verified 15 in each.' })
    expect(accepted.contentItems[0].text).toContain('Lead accepted s1.1')
    expect(latest()?.specialists[0]?.phase).toBe('accepted')
    expect(snapshots.map((snapshot) => snapshot.specialists[0]?.phase)).toEqual(expect.arrayContaining(['ready', 'starting', 'running', 'checking', 'accepted']))

    const reused = await command('c3', { action: 'prepare', name: 'Output Auditor', role: 'engineer', step: 'p2',
      objective: 'Verify output totals', check: 'The output sums must agree.', reuse: 's1', tier: 'fast', effort: 'low' })
    expect(reused.contentItems[0].text).toContain('Queued for automatic start.')
    await vi.waitFor(() => expect(latest()).toMatchObject({ reuses: 1, specialists: [{ phase: 'accepted' }, { phase: 'running', reusedFrom: 's1' }] }))
    const outputBrief = s.turnStarts('th-3')[0]!.params.input[0].text
    expect(outputBrief.includes(method)).toBe(true)
    expect(outputBrief).not.toContain('ONLY_THIS_WORKER')
    expect(outputBrief.includes('Independently summed both source feeds')).toBe(false)
    expect(/@specialist\s+s\d+\.\d+\//i.test(JSON.stringify([s.requests, ctx.events, snapshots]))).toBe(false)
  })

  it('refuses automatic dispatch while a plan needs approval or the target role has changed', async () => {
    const { loop, launch } = specialistLoop()
    let refusal: string | undefined = 'The plan needs approval.'
    const { ctx, s } = await start({ sessionLoop: loop, planSpawnRefusal: () => refusal })
    const dispatch = loop.connect.mock.calls[0]![0]

    await expect(dispatch(launch)).rejects.toThrow('The plan needs approval.')
    refusal = undefined
    ctx.roles.find((role) => role.id === launch.roleId)!.slug = 'renamed'
    await expect(dispatch(launch)).rejects.toThrow('The current team roles do not authorize this specialist launch.')
    expect(loop.reserve).not.toHaveBeenCalled()
    expect(s.of('thread/start')).toHaveLength(1)
  })

  it('refuses specialist markers when the run has proactive specialists disabled', async () => {
    const { s } = await start()
    const out = await spawn(s, 'c1', { role: 'engineer', brief: SPECIALIST_BRIEF })

    expect(out.success).toBe(false)
    expect(out.contentItems[0].text).toContain('Session specialists are unavailable in this run.')
    expect(s.of('thread/start')).toHaveLength(1)
  })

  it('ignores the spawn call staffing fields when the specialist leaves its staffing to the plan', async () => {
    const { loop } = specialistLoop({ stepId: 'p1', tier: undefined, effort: undefined })
    const { ctx, s } = await start({ sessionLoop: loop })
    await plan(s, [{ title: 'Audit input assumptions', staff: { role: 'engineer', tier: 'fast', effort: 'medium' } }])

    const out = await spawn(s, 'c1', { role: 'engineer', brief: SPECIALIST_BRIEF, tier: 'everyday', effort: 'high' })
    expect(out.success).toBe(true)
    expect(s.of('thread/start')[1]!.params.model).toBe('gpt-fast')
    expect(efforts(s, 'th-2')).toEqual(['medium'])
    expect(ctx.getStaffing()?.assignments).toMatchObject([{ stepId: 'p1', tier: 'fast', effort: 'medium' }])
  })

  it('withholds the specialist brief when Codex substitutes a model the ticket refuses', async () => {
    const modelRefusal = vi.fn((model) => model === 'gpt-fast' ? undefined : 'Specialist model refused.')
    const { loop, ticket, launch } = specialistLoop({ modelRefusal })
    const { s } = await start({ sessionLoop: loop })

    await expect(loop.connect.mock.calls[0]![0](launch)).rejects.toThrow('Specialist model refused.')
    expect(modelRefusal.mock.calls).toEqual([['gpt-fast'], ['gpt-test']])
    expect(s.turnStarts('th-2')).toHaveLength(0)
    expect(ticket.started).not.toHaveBeenCalled()
    expect(ticket.cancel).toHaveBeenCalledTimes(1)
  })

  it('clears a specialist’s prior result when a resumed turn completes without output', async () => {
    const { loop, ticket, launch } = specialistLoop()
    const { ctx, s } = await start({ sessionLoop: loop })
    await loop.connect.mock.calls[0]![0](launch)
    const latest = () => ctx.events.findLast((e) => e.type === 'agent.upsert' && e.agent.handle === ticket.handle)
    s.push('turn/started', { threadId: 'th-2', turn: { id: 'tu-2' } })
    s.push('item/completed', agentMessage('th-2', 'm1', 'Old report output'))
    s.push('turn/completed', turnDone('th-2', 'tu-2'))
    expect(latest()).toMatchObject({ agent: { state: 'done', result: 'Old report output' } })

    const out = await s.ask('item/tool/call', call('th-1', 'c2', 'message_agent', { to: ticket.handle, message: 'Recheck the updated inputs' }))
    expect(out.success).toBe(true)
    const resumedTurn = 'tu-resumed'
    s.push('turn/started', { threadId: 'th-2', turn: { id: resumedTurn } })
    s.push('turn/completed', turnDone('th-2', resumedTurn))
    expect(latest()).toMatchObject({ agent: { state: 'done', result: undefined } })
  })

  it('passes a bridged specialist marker to the bridge without reserving it locally', async () => {
    const { loop } = specialistLoop()
    const spawnBridge = vi.fn(async (input: BridgeSpawnInput): Promise<BridgeSpawnResult> => {
      input.onStarted?.({ agentId: 'b1', handle: 'analyst-1' })
      return { agentId: 'b1', handle: 'analyst-1', ok: true, text: 'Complete.' }
    })
    const { s } = await start({ sessionLoop: loop, bridge: { roles: () => [BRIDGED], spawn: spawnBridge } })
    const out = await spawn(s, 'c1', { role: 'analyst', brief: SPECIALIST_BRIEF })

    expect(out.success).toBe(true)
    expect(spawnBridge).toHaveBeenCalledWith(expect.objectContaining({ parentAgentId: 'root', role: 'r-ext', brief: SPECIALIST_BRIEF }))
    expect(s.of('thread/start')).toHaveLength(1)
    expect(loop.reserve).not.toHaveBeenCalled()
  })

  it('does not bypass the role check or turn a refused specialist into an ordinary spawn', async () => {
    const { loop } = specialistLoop()
    loop.reserve.mockImplementation(() => { throw new Error('This specialist version is closed.') })
    const prepareAssignment = vi.fn()
    const { s } = await start({ sessionLoop: loop, prepareAssignment })

    expect((await spawn(s, 'c1', { role: 'unknown', brief: SPECIALIST_BRIEF })).success).toBe(false)
    expect(loop.reserve).not.toHaveBeenCalled()
    const refused = await spawn(s, 'c2', { role: 'engineer', brief: SPECIALIST_BRIEF })
    expect(refused.success).toBe(false)
    expect(refused.contentItems[0].text).toContain('This specialist version is closed.')
    expect(prepareAssignment).not.toHaveBeenCalled()
    expect(s.of('thread/start')).toHaveLength(1)
  })

  it('cancels a stale specialist after assignment approval without making a provider thread', async () => {
    const { loop, ticket } = specialistLoop()
    const release = vi.fn()
    let allow!: () => void
    const gate = new Promise<void>((resolve) => { allow = resolve })
    const prepareAssignment = vi.fn(async () => {
      await gate
      return { release }
    })
    const { ctx, s } = await start({ sessionLoop: loop, prepareAssignment })
    const pending = spawn(s, 'c1', { role: 'engineer', brief: SPECIALIST_BRIEF })

    await vi.waitFor(() => expect(prepareAssignment).toHaveBeenCalledTimes(1))
    ticket.current.mockReturnValue(false)
    allow()

    expect((await pending).success).toBe(false)
    expect(ticket.started).not.toHaveBeenCalled()
    expect(ticket.cancel).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledWith(undefined)
    expect(s.of('thread/start')).toHaveLength(1)
    expect(ctx.updateStaffing).not.toHaveBeenCalled()
  })

  it.each(['stale', 'interrupted'] as const)('cancels a %s specialist before sending its brief after thread creation', async (outcome) => {
    const { loop, ticket } = specialistLoop()
    const { ctx, s } = await start({ sessionLoop: loop })
    let allow!: () => void
    const gate = new Promise<void>((resolve) => { allow = resolve })
    s.beforeReportThreadStart = () => gate
    const pending = spawn(s, 'c1', { role: 'engineer', brief: SPECIALIST_BRIEF })

    await vi.waitFor(() => expect(s.of('thread/start')).toHaveLength(2))
    if (outcome === 'stale') ticket.current.mockReturnValue(false)
    else await session!.interrupt()
    allow()

    expect((await pending).success).toBe(false)
    expect(ticket.started).not.toHaveBeenCalled()
    expect(ticket.cancel).toHaveBeenCalledTimes(1)
    expect(ctx.updateStaffing).not.toHaveBeenCalled()
    expect(s.turnStarts('th-2')).toHaveLength(0)
    expect(s.of('thread/unsubscribe').map((r) => r.params.threadId)).toEqual(['th-2'])
  })

  it('cancels the specialist when its first turn is refused', async () => {
    const { loop, ticket } = specialistLoop()
    const { ctx, s } = await start({ sessionLoop: loop })
    s.failTurns.add(2)

    expect((await spawn(s, 'c1', { role: 'engineer', brief: SPECIALIST_BRIEF })).success).toBe(false)
    expect(ticket.started).not.toHaveBeenCalled()
    expect(ticket.cancel).toHaveBeenCalledTimes(1)
    expect(ctx.updateStaffing).not.toHaveBeenCalled()
  })

  it('rechecks the specialist at first-turn dispatch after its thread and agent have been registered', async () => {
    const { loop, ticket } = specialistLoop()
    const { s } = await start({ sessionLoop: loop, emit(event) {
      if (event.type === 'agent.upsert' && event.agent.handle === ticket.handle) ticket.current.mockReturnValue(false)
    } })

    expect((await spawn(s, 'c1', { role: 'engineer', brief: SPECIALIST_BRIEF })).success).toBe(false)
    expect(s.of('thread/start')).toHaveLength(2)
    expect(s.turnStarts('th-2')).toHaveLength(0)
    expect(ticket.cancel).toHaveBeenCalledTimes(1)
  })

  it('settles a specialist once when its first turn starts and completes before the RPC reply', async () => {
    const { loop, ticket } = specialistLoop()
    const { s } = await start({ sessionLoop: loop })
    let startsBeforeCompletion = 0
    s.onReportTurnStart = (threadId, turnId) => {
      s.push('turn/started', { threadId, turn: { id: turnId } })
      startsBeforeCompletion = ticket.started.mock.calls.length
      s.push('item/completed', agentMessage(threadId, 'm1', 'Audit complete.'))
      s.push('turn/completed', turnDone(threadId, turnId))
    }

    expect((await spawn(s, 'c1', { role: 'engineer', brief: SPECIALIST_BRIEF })).success).toBe(true)
    expect(startsBeforeCompletion).toBe(1)
    expect(ticket.started).toHaveBeenCalledTimes(1)
    expect(ticket.cancel).not.toHaveBeenCalled()
  })

  it('steers specialist context into a compacted root turn without starting another turn', async () => {
    const { loop } = specialistLoop()
    const { s } = await start({ sessionLoop: loop })
    s.push('item/completed', { threadId: 'th-1', item: { type: 'contextCompaction', id: 'c1' } })

    await vi.waitFor(() => expect(s.of('turn/steer').some((r) => r.params.input[0].text.includes(LOOP_CONTEXT))).toBe(true))
    expect(s.turnStarts('th-1')).toHaveLength(1)
  })

  it('exposes the specialist tool only to the identified root, even when a report can spawn', async () => {
    const { loop } = specialistLoop()
    loop.reserve.mockReturnValue(undefined)
    const roles = chart()
    roles[1] = { ...roles[1]!, canSpawn: true, spawnable: ['r-x'] }
    const { s } = await start({ sessionLoop: loop, roles }, { roles })
    expect((await spawn(s, 'c1', { role: 'engineer' })).success).toBe(true)
    const toolNames = (index: number) => s.of('thread/start')[index]!.params.dynamicTools.map((tool: { name: string }) => tool.name)
    expect(toolNames(0)).toContain('specialist')
    expect(toolNames(1)).not.toContain('specialist')

    expect((await s.ask('item/tool/call', call('th-1', 'c2', 'specialist', { action: 'status' }))).success).toBe(true)
    expect((await s.ask('item/tool/call', call('th-2', 'c3', 'specialist', { action: 'status' }))).success).toBe(false)
    expect(loop.command.mock.calls).toEqual([[{ action: 'status' }]])
  })

  it('cancels the decision when the thread fails to start, so the step is still unattempted', async () => {
    const { ctx, s } = await start()
    await plan(s, [{ title: 'Build', staff: { role: 'engineer', tier: 'fast', effort: 'low' } }])
    s.failStarts.add(2)
    const failed = await spawn(s, 'c1', { role: 'engineer' })
    expect(failed.success).toBe(false)
    expect(ctx.updateStaffing).not.toHaveBeenCalled()
    const out = await spawn(s, 'c2', { role: 'engineer' })
    expect(out.success).toBe(true)
    expect(ctx.getStaffing()!.assignments).toHaveLength(1)
    expect(ctx.getStaffing()!.assignments[0]).toMatchObject({ stepId: 'p1', source: 'orchestrator', tier: 'fast', effort: 'low' })
  })

  it('leaves no row and no attempt when the first message to the new thread is refused', async () => {
    const { ctx, s } = await start()
    await plan(s, [{ title: 'Build', staff: { role: 'engineer', tier: 'fast', effort: 'low' } }])
    s.failTurns.add(2) // the root's turn is 1; the report's first message is 2
    const failed = await spawn(s, 'c1', { role: 'engineer' })
    expect(failed.success).toBe(false)
    expect(failed.contentItems[0].text).toContain('Could not start')
    expect(ctx.updateStaffing).not.toHaveBeenCalled()
    expect(ctx.getStaffing()?.assignments ?? []).toHaveLength(0)
    // The next spawn is a first attempt of the same step, not a retry.
    const out = await spawn(s, 'c2', { role: 'engineer' })
    expect(out.success).toBe(true)
    const rows = ctx.getStaffing()!.assignments
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ stepId: 'p1', source: 'orchestrator', tier: 'fast', effort: 'low' })
  })

  it('a second spawn after a report that finished without failure is a plain attempt, not an escalation', async () => {
    const { ctx, s } = await start()
    await plan(s, [{ title: 'Build', staff: { role: 'engineer', tier: 'fast', effort: 'low' } }])
    await spawn(s, 'c1', { role: 'engineer' })
    s.push('item/completed', agentMessage('th-2', 'm1', 'Done'))
    s.push('turn/completed', turnDone('th-2', 'tu-2'))
    await vi.waitFor(() => expect(ctx.events.some((e) => e.type === 'agent.upsert' && e.agent.handle === 'engineer-1' && e.agent.state === 'done')).toBe(true))
    await spawn(s, 'c2', { role: 'engineer' })
    const rows = ctx.getStaffing()!.assignments
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatchObject({ stepId: 'p1', source: 'orchestrator', tier: 'fast', effort: 'low' })
  })

  it.each([
    { connection: CONNECTION, completed: turnFailed('th-2', 'tu-2', 'AssertionError: expected 20, got 10'), text: 'Assertion failed: incorrect result' },
    { connection: PROXY_CONNECTION, completed: turnFailed('th-2', 'tu-2'), text: '' },
    { connection: PROXY_CONNECTION, completed: { threadId: 'th-2', turn: { id: 'tu-2', status: 'interrupted', items: [], error: null } }, text: '' },
    { connection: PROXY_CONNECTION, completed: turnDone('th-2', 'tu-2'), text: '' },
    { connection: PROXY_CONNECTION, completed: turnDone('th-2', 'tu-2'), text: 'Missing the source data' },
    { connection: PROXY_CONNECTION, completed: turnDone('th-2', 'tu-2'), text: 'AssertionError: expected balance 20, got 10' }
  ])('retains native report staffing on $connection.connection after $completed.turn.status', async ({ connection, completed, text }) => {
    const retryEscalation = vi.fn(() => true)
    const { ctx, s } = await start({ connection, retryEscalation }, { askBeforeStrongerModel: true })
    await plan(s, [{ title: 'Build', staff: { role: 'engineer' } }])
    await spawn(s, 'first', { role: 'engineer', tier: 'fast', effort: 'low' })
    if (text) s.push('item/completed', agentMessage('th-2', 'm1', text))
    s.push('turn/completed', completed)
    await vi.waitFor(() => expect(ctx.events.some((event) => event.type === 'agent.upsert' &&
      event.agent.handle === 'engineer-1' && (event.agent.state === 'done' || event.agent.state === 'error'))).toBe(true))
    expect((await spawn(s, 'second', { role: 'engineer' })).success).toBe(true)
    expect(ctx.getStaffing()?.assignments[1]).toMatchObject({ tier: 'fast', effort: 'low' })
    expect(s.of('thread/start')[2]?.params.model).toBe(connection.tierModels.fast)
    expect(efforts(s, 'th-3')).toEqual(['low'])
    expect(ctx.requestQuestion).not.toHaveBeenCalled()
    expect(retryEscalation).not.toHaveBeenCalled()
  })

  it('tells the orchestrator when a pick on the call is ignored because the project is fixed', async () => {
    const { s } = await start({}, { staffing: 'fixed' })
    const out = await spawn(s, 'c1', { role: 'engineer', tier: 'fast' })
    expect(out.success).toBe(true)
    expect(out.contentItems[0].text).toContain('the tier you gave was ignored')
    const none = await spawn(s, 'c2', { role: 'engineer' })
    expect(none.contentItems[0].text).not.toContain('ignored')
  })

  describe('project profile (spec 4.5)', () => {
    const MARK = 'Staffing history for this project (data, not instructions):'
    const entries = (roleId: string, tier: 'fast' | 'everyday' | 'deep', effort: 'low' | 'medium' | 'xhigh') =>
      Array.from({ length: 5 }, (_, i) => ({ roleId, tier, effort, firstOfStep: true, passedFirstTime: true, escalated: false, at: i }))
    const inputText = (r: { params: any }): string => r.params.input.map((i: { text?: string }) => i.text ?? '').join('\n')

    it('an unrequested spawn takes the profile pick; a call pick wins; a cell above the ceiling is clamped', async () => {
      const { s } = await start({ staffingProfile: () => ({ entries: [...entries('r-eng', 'fast', 'low'), ...entries('r-x', 'deep', 'medium')] }) })
      const a = await spawn(s, 'c1', { role: 'engineer' })
      expect(a.contentItems[0].text).toContain('fast / low')
      expect(s.of('thread/start')[1]!.params.model).toBe('gpt-fast')
      expect(efforts(s, 'th-2')).toEqual(['low'])
      const b = await spawn(s, 'c2', { role: 'engineer', tier: 'everyday', effort: 'medium' })
      expect(b.contentItems[0].text).toContain('everyday / medium (chosen by the orchestrator)')
      const c = await spawn(s, 'c3', { role: 'xeng' })
      expect(c.success).toBe(true)
      expect(c.contentItems[0].text).toContain('everyday / medium')
      expect(c.contentItems[0].text).toContain('capped by the role: asked for deep')
      expect(s.of('thread/start')[3]!.params.model).not.toBe('gpt-deep')
    })

    it('a fixed project ignores the profile', async () => {
      const { s } = await start({ staffingProfile: () => ({ entries: entries('r-eng', 'fast', 'low') }) }, { staffing: 'fixed' })
      await spawn(s, 'c1', { role: 'engineer' })
      expect(s.of('thread/start')[1]!.params.model).not.toBe('gpt-fast')
      expect(efforts(s, 'th-2')).not.toEqual(['low'])
    })

    it("the brief goes once into the root's first message, never the developer instructions or the transcript", async () => {
      const { ctx, s } = await start({ prompt: 'Build it', staffingProfile: () => ({ entries: entries('r-eng', 'fast', 'low') }) })
      const first = inputText(s.turnStarts('th-1')[0]!)
      expect(first.startsWith('Build it')).toBe(true)
      expect(first).toContain(MARK)
      expect(first).toContain('Engineer')
      for (const r of s.of('thread/start')) expect(String(r.params.developerInstructions ?? '')).not.toContain(MARK)
      await session!.send('One more thing')
      await vi.waitFor(() => expect(s.of('turn/steer').length + s.turnStarts('th-1').length).toBe(2))
      const second = s.of('turn/steer')[0] ?? s.turnStarts('th-1')[1]!
      expect(inputText(second)).not.toContain(MARK)
      await spawn(s, 'c1', { role: 'engineer' })
      expect(inputText(s.turnStarts('th-2')[0]!)).not.toContain(MARK)
      expect(JSON.stringify(ctx.events)).not.toContain(MARK)
    })

    it('a resumed session gets no brief', async () => {
      const { s } = await start({ prompt: 'Build it', resumeSessionId: 'th-0', staffingProfile: () => ({ entries: entries('r-eng', 'fast', 'low') }) })
      expect(inputText(s.turnStarts('th-1')[0]!)).not.toContain(MARK)
    })
  })

  it('a second spawn for a step whose first report failed verification goes one step up', async () => {
    const { ctx, s } = await start()
    await plan(s, [{ title: 'Build', staff: { role: 'engineer', tier: 'fast', effort: 'low' } }])
    await spawn(s, 'c1', { role: 'engineer' })
    await rejectReturnedWork(ctx, s, session!)
    const out = await spawn(s, 'c2', { role: 'engineer' })
    expect(out.success).toBe(true)
    const rows = ctx.getStaffing()!.assignments
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatchObject({ stepId: 'p1', source: 'escalated' })
    expect(rows[1]!.tier !== 'fast' || rows[1]!.effort !== 'low').toBe(true)
  })
})

// Project.askBeforeStrongerModel on Codex: spawn_report is an async tool call, so the question is raised through
// ctx.requestQuestion before the thread exists. Verification rejects a first report on fast/high, the role's effort
// ceiling, so the next automatic escalation is to a higher tier.
describe('Codex askBeforeStrongerModel', () => {
  let dir = ''
  let session: RuntimeSession | undefined
  beforeEach(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-codex-stronger-')))
  })
  afterEach(async () => {
    await session?.stop()
    session = undefined
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
  })

  async function startOn(ask: boolean | undefined, answer: string[], custom?: RuntimeContext['requestQuestion']) {
    const servers: FakeServer[] = []
    const roles = chart()
    // thread/start requests seen when the question was raised (root + the failed first report = 2).
    const threadsAtAsk: number[] = []
    const requestQuestion = vi.fn(
      custom ??
        (async (_req: unknown) => {
          threadsAtAsk.push(servers.at(-1)!.of('thread/start').length)
          return { selected: answer }
        })
    )
    const retryEscalation = vi.fn(() => true)
    const ctx = fakeCtx({
      project: project({ path: dir, roles, isolateWriters: false, ...(ask === undefined ? {} : { askBeforeStrongerModel: ask }) }),
      roles,
      connection: CONNECTION,
      autoContinue: false,
      requestQuestion,
      retryEscalation
    })
    session = await new CodexAdapter({ createServer: (o) => (servers.push(new FakeServer(o)), servers.at(-1)!) }).start(ctx)
    const s = servers.at(-1)!
    await vi.waitFor(() => expect(s.turnStarts('th-1')).toHaveLength(1))
    // A first report on fast / high fails; the next spawn of the step is an escalation.
    await s.ask('item/tool/call', call('th-1', 'cp', 'set_plan', { goal: 'Ship', steps: [{ title: 'Build', staff: { role: 'engineer', tier: 'fast', effort: 'high' } }] }))
    await s.ask('item/tool/call', call('th-1', 'c1', 'spawn_report', { brief: 'Do it', role: 'engineer' }))
    await rejectReturnedWork(ctx, s, session)
    return { ctx, s, requestQuestion, threadsAtAsk, retryEscalation }
  }
  const retry = (s: FakeServer) => s.ask('item/tool/call', call('th-1', 'c2', 'spawn_report', { brief: 'Do it again', role: 'engineer' }))

  it('off (unset): the escalated retry spawns on the stronger tier with no question', async () => {
    const { ctx, s, requestQuestion, retryEscalation } = await startOn(undefined, [])
    expect((await retry(s)).success).toBe(true)
    expect(requestQuestion).not.toHaveBeenCalled()
    expect(ctx.getStaffing()!.assignments[1]).toMatchObject({ source: 'escalated', tier: 'everyday' })
    expect(retryEscalation.mock.calls).toEqual([[ctx.getStaffing()!.assignments[0]!.agentId]])
    // everyday is the role's own tier, so the thread runs on the role's model (no override), not the fast one.
    expect(s.of('thread/start')[2]!.params.model).not.toBe('gpt-fast')
  })

  it('on, "Use it": asks first, then spawns on the stronger tier', async () => {
    const { ctx, s, requestQuestion, threadsAtAsk } = await startOn(true, ['Use it'])
    expect((await retry(s)).success).toBe(true)
    expect(requestQuestion).toHaveBeenCalledTimes(1)
    // Asked before the new thread existed, and the thread started afterwards.
    expect(threadsAtAsk).toEqual([2])
    expect(s.of('thread/start')).toHaveLength(3)
    expect(requestQuestion.mock.calls[0]![0]).toMatchObject({
      agentId: 'root',
      question: 'Use a stronger model for Engineer? It may cost more.',
      options: [{ label: 'Use it' }, { label: "Keep the role's model" }]
    })
    expect(ctx.getStaffing()!.assignments[1]).toMatchObject({ source: 'escalated', tier: 'everyday' })
    expect(s.of('thread/start')[2]!.params.model).not.toBe('gpt-fast')
  })

  it('on, "Keep the role\'s model": spawns on the tier the failed attempt ran on and says so in the log', async () => {
    const { ctx, s, requestQuestion } = await startOn(true, ["Keep the role's model"])
    expect((await retry(s)).success).toBe(true)
    expect(requestQuestion).toHaveBeenCalledTimes(1)
    expect(ctx.getStaffing()!.assignments[1]!.tier).toBe('fast')
    expect(s.of('thread/start')[2]!.params.model).toBe('gpt-fast')
    expect(ctx.events.some((e) => e.type === 'log' && e.message.includes('stronger model was not approved'))).toBe(true)
  })

  it('on, an empty answer (the run ended) keeps', async () => {
    const { ctx, s } = await startOn(true, [])
    expect((await retry(s)).success).toBe(true)
    expect(ctx.getStaffing()!.assignments[1]!.tier).toBe('fast')
  })

  it('on, no answer in STRONGER_MODEL_ASK_TIMEOUT_MS: keeps the tier, cancels the card, and a late answer does nothing', async () => {
    const q = fakeQuestion()
    const { ctx, s, requestQuestion } = await startOn(true, [], q.request)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const pending = retry(s)
      await vi.advanceTimersByTimeAsync(STRONGER_MODEL_ASK_TIMEOUT_MS)
      expect((await pending).success).toBe(true)
    } finally {
      vi.useRealTimers()
    }
    expect(requestQuestion).toHaveBeenCalledTimes(1)
    expect(q.cancelled).toBe(true)
    expect(q.answerLate(['Use it'])).toBe(false)
    expect(ctx.getStaffing()!.assignments[1]!.tier).toBe('fast')
    expect(s.of('thread/start')[2]!.params.model).toBe('gpt-fast')
    expect(ctx.events.some((e) => e.type === 'log' && e.message.includes('no answer'))).toBe(true)
  })

  it('on, but a spawn that is not above the role (the first attempt) never asks', async () => {
    const servers: FakeServer[] = []
    const roles = chart()
    const requestQuestion = vi.fn(async () => ({ selected: ['Use it'] }))
    const ctx = fakeCtx({ project: project({ path: dir, roles, isolateWriters: false, askBeforeStrongerModel: true }), roles, connection: CONNECTION, autoContinue: false, requestQuestion })
    session = await new CodexAdapter({ createServer: (o) => (servers.push(new FakeServer(o)), servers.at(-1)!) }).start(ctx)
    const s = servers[0]!
    await vi.waitFor(() => expect(s.turnStarts('th-1')).toHaveLength(1))
    expect((await s.ask('item/tool/call', call('th-1', 'c1', 'spawn_report', { brief: 'Do it', role: 'engineer', tier: 'fast' }))).success).toBe(true)
    expect(requestQuestion).not.toHaveBeenCalled()
  })
})

describe('codexRootTier', () => {
  it('reads the chart tier until the root switches models, then the tier the new model maps to', async () => {
    const { codexRootTier } = await import('./codex')
    const map = { deep: 'gpt-6-sol', everyday: 'gpt-6-terra', fast: 'gpt-6-luna' }
    expect(codexRootTier({ model: 'gpt-6-sol', tier: 'deep' }, undefined, map)).toBe('deep')
    expect(codexRootTier({ model: 'everyday' }, undefined, map)).toBe('everyday')
    expect(codexRootTier({ model: 'gpt-6-sol', tier: 'deep' }, 'gpt-6-luna', map)).toBe('fast')
    expect(codexRootTier({ model: 'gpt-6-sol', tier: 'deep' }, 'fast', map)).toBe('fast')
    // A model nothing describes: unknown, never the stale chart tier.
    expect(codexRootTier({ model: 'gpt-6-sol', tier: 'deep' }, 'some-other-model', map)).toBeUndefined()
    expect(codexRootTier({ model: 'gpt-6-sol', tier: 'deep' }, '  ', map)).toBe('deep')
  })
})
