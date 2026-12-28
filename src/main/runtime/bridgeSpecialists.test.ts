import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentInstance, MergeDecision, RunEvent, RunPlan, RunRecord, SessionLoopSnapshot } from '@shared/types'
import { BRIDGE_STOP_TIMEOUT_MS, BridgedSessions, bridgeKey } from './bridge'
import { ClaudeAdapter } from './claude'
import { SessionLoop } from './sessionLoop'
import { WorktreeIntegrator } from './integration'
import * as testGate from './testGate'
import { fakeCtx, mcpSpec, orgChart, project, runSummary } from './testHelpers'
import { ROOT_AGENT_ID, type BridgeSpawnInput, type BridgeSpawnResult, type RunConnection, type RuntimeAdapter, type RuntimeContext, type RuntimeSession } from './types'

vi.mock('../log', () => ({ logRunEvent: vi.fn(), logPermission: vi.fn(), log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

const sdk = vi.hoisted(() => {
  type Message = Record<string, unknown>
  type Options = {
    cwd: string
    agent: string
    resume?: string
    maxBudgetUsd?: number
    env: Record<string, string>
    mcpServers: Record<string, unknown>
    agents: Record<string, { prompt: string; tools: string[] }>
  }
  class Query {
    inputs: Message[] = []
    private out: Message[] = []
    private waiter?: (result: IteratorResult<Message>) => void
    private closed = false

    constructor(prompt: AsyncIterable<Message>, readonly options: Options) {
      void (async () => {
        for await (const input of prompt) this.inputs.push(input)
        this.close()
      })()
    }

    emit(message: Message) {
      if (!this.waiter) this.out.push(message)
      else {
        const notify = this.waiter
        this.waiter = undefined
        notify({ value: message, done: false })
      }
    }

    async interrupt() {}

    close() {
      this.closed = true
      this.waiter?.({ value: undefined, done: true })
      this.waiter = undefined
    }

    [Symbol.asyncIterator](): AsyncIterator<Message> {
      return { next: () => {
        const next = this.out.shift()
        if (next) return Promise.resolve({ value: next, done: false })
        if (this.closed) return Promise.resolve({ value: undefined, done: true })
        return new Promise(resolve => { this.waiter = resolve })
      } }
    }
  }
  const queries: Query[] = []
  const query = ({ prompt, options }: { prompt: AsyncIterable<Message>; options: Options }) => {
    const session = new Query(prompt, options)
    queries.push(session)
    return session
  }
  return { query, queries }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async importOriginal => ({
  ...(await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>()),
  query: sdk.query
}))

const CLAUDE: RunConnection = {
  connection: 'anthropic', adapter: 'claude', env: { ANTHROPIC_API_KEY: 'fixture-key' }
}
const PROXY: RunConnection = {
  connection: 'fixture-proxy', adapter: 'codex', budgetFallback: true,
  env: { OPENAI_BASE_URL: 'https://example.invalid/proxy' }
}
const REPORT = 'Checked the change against the fixture.'
const draft = {
  action: 'prepare', name: 'Fixture specialist', role: 'engineer', step: 'p2',
  objective: 'Check the output fixture', method: 'Compare the observed fixture to the expected output',
  check: 'Verify the contents of the report file'
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(res => { resolve = res })
  return { promise, resolve }
}

class FakeSession implements RuntimeSession {
  private end = deferred<void>()
  finished = this.end.promise
  send = vi.fn(async () => {})
  interrupt = vi.fn(async () => {})
  stop = vi.fn(async () => { this.end.resolve() })

  constructor(readonly ctx: RuntimeContext) {}

  report() {
    this.ctx.emit({ type: 'transcript', runId: this.ctx.run.id, entry: {
      id: 'report', agentId: ROOT_AGENT_ID, at: Date.now(), block: { kind: 'text', text: REPORT }
    } })
    this.ctx.emit({ type: 'run.status', runId: this.ctx.run.id, status: 'idle' })
  }
}

class FakeProxy implements RuntimeAdapter {
  readonly id = 'codex'
  readonly opening = deferred<RuntimeContext>()
  readonly providerTurn = vi.fn()
  gate?: Promise<void>
  sessions: FakeSession[] = []

  async start(ctx: RuntimeContext): Promise<RuntimeSession> {
    this.opening.resolve(ctx)
    await this.gate
    if (ctx.verifyAssignmentEvidence && !await ctx.verifyAssignmentEvidence()) throw new Error('Evidence changed')
    ctx.beginAssignment?.(ctx.roles[0].model)
    this.providerTurn()
    const session = new FakeSession(ctx)
    this.sessions.push(session)
    return session
  }

  async complete() { return '' }
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

const cleanup: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose()
  sdk.queries.length = 0
})

function repo() {
  const path = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-bridge-specialist-')))
  cleanup.push(() => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
  git(path, 'init', '-q', '-b', 'main')
  git(path, 'config', 'user.name', 'OrgAI fixture')
  git(path, 'config', 'user.email', 'fixture@example.invalid')
  git(path, 'config', 'core.autocrlf', 'false')
  git(path, 'config', 'commit.gpgSign', 'false')
  const hooks = join(path, '.git', 'fixture-hooks')
  mkdirSync(hooks)
  git(path, 'config', 'core.hooksPath', hooks)
  writeFileSync(join(path, 'fixture.txt'), 'original\n')
  git(path, 'add', 'fixture.txt')
  git(path, 'commit', '-qm', 'Initial fixture')
  return { path, head: git(path, 'rev-parse', 'HEAD') }
}

function rig(path: string, useProxy = true, requestMergeReview?: RuntimeContext['requestMergeReview']) {
  const roles = orgChart()
  const roleId = useProxy ? 'r-eng' : 'r-rev'
  if (useProxy) {
    roles[1].connection = PROXY.connection
    roles[1].model = 'fixture-model'
  }
  const p = project({ path, roles, isolateWriters: true, reviewMerges: true, mainBranch: 'main',
    provider: { id: 'claude', label: 'Claude', connection: CLAUDE.connection, auth: { kind: 'subscription' } } })
  const plan: RunPlan = {
    goal: 'Verify the project fixture', autoContinues: 0, status: 'active', updatedAt: 1, approvedAt: 1,
    steps: [{ id: 'p1', title: 'Identify fixture', status: 'done' }, {
      id: 'p2', title: 'Verify fixture output', status: 'pending', after: ['p1'],
      staff: { role: useProxy ? 'engineer' : 'reviewer' }
    }]
  }
  const release = vi.fn()
  const assignment = { current: true }
  const prepareAssignment = vi.fn<NonNullable<RuntimeContext['prepareAssignment']>>(async () => ({
    current: () => assignment.current, release
  }))
  const spend = { limitUsd: 8, spentUsd: 3 }
  const ctx = fakeCtx({ project: p, roles, run: runSummary({ connection: CLAUDE.connection, planning: 'approve' }),
    connection: CLAUDE, getPlan: () => plan, autoContinue: true, prepareAssignment,
    ...(requestMergeReview ? { requestMergeReview } : {}) })
  const record: RunRecord = { summary: ctx.run, plan, agents: {}, transcript: [], logs: [] }
  const snapshots: SessionLoopSnapshot[] = []
  const loop = new SessionLoop({ ctx, record, route: role => role.connection === PROXY.connection ? PROXY : CLAUDE,
    available: () => true, publish: snapshot => snapshots.push(snapshot), redact: text => text })
  const emit = (event: RunEvent) => {
    ctx.events.push(event)
    if (event.type === 'agent.upsert') {
      record.agents[event.agent.id] = event.agent
      loop.changed(event.agent.id)
    }
  }
  ctx.emit = emit
  ctx.sessionLoop = loop
  const proxy = new FakeProxy()
  const claude = new ClaudeAdapter()
  const bridge = new BridgedSessions({
    adapters: { claude, codex: proxy }, parent: () => ctx,
    bridged: useProxy ? [{ roleId, connection: PROXY.connection, adapter: PROXY.adapter }] : [],
    connections: new Map([[bridgeKey(PROXY.connection, PROXY.adapter), PROXY]]), extraConnections: [CLAUDE],
    agents: () => Object.values(record.agents), emit, budget: () => spend, connectionName: id => id
  })
  cleanup.push(async () => { loop.dispose(); await bridge.stopAll('Test finished.') })

  ctx.integrateSpecialist = wt => bridge.integrateSpecialist(wt)
  const parentIntegrator = new WorktreeIntegrator(ctx, {
    agent: id => record.agents[id], setWorktree: vi.fn(), notify: vi.fn()
  })
  const results: BridgeSpawnResult[] = []
  async function dispatch(input: BridgeSpawnInput, guard?: () => boolean) {
    const result = await (useProxy ? bridge.spawn(input) : bridge.dispatchSpecialist(input, CLAUDE, guard))
    results.push(result)
    return result
  }
  async function startLead() {
    ctx.dispatchSpecialist = dispatch
    const lead = await claude.start(ctx)
    cleanup.push(() => lead.stop())
    return lead
  }
  if (useProxy) {
    loop.connect(async launch => {
      await dispatch({ role: launch.roleId, brief: launch.marker, parentAgentId: ROOT_AGENT_ID, parentRoleId: 'r-lead' })
    })
  }
  const worker = () => Object.values(record.agents).find(agent => agent.roleId === roleId)
  const snapshot = () => snapshots.at(-1)?.specialists[0]
  const prepare = () => loop.command({ ...draft, role: useProxy ? 'engineer' : 'reviewer' })
  return { ctx, plan, loop, bridge, proxy, assignment, prepareAssignment, spend, results, startLead, worker, snapshot, prepare, parentIntegrator }
}

function agentWorktree(agent: AgentInstance | undefined) {
  expect(agent?.worktree).toMatchObject({ status: 'active' })
  return agent!.worktree!
}

describe('automatic specialist workers through the bridge', () => {
  it('rechecks evidence after a worktree and adapter startup before the worker can spend',async()=>{
    const {path}=repo()
    const r=rig(path)
    const opening=deferred<void>()
    r.proxy.gate=opening.promise
    cleanup.push(()=>opening.resolve())
    let current=true
    r.ctx.projectMap={lookup:async()=>'',check:async()=>current,clear:()=>{},
      signatures:()=>['a'.repeat(32)+':'+'f'.repeat(32)],modes:()=>['impact']}
    expect(await r.loop.checkedCommand({...draft,sources:['m1']})).toContain('Queued for automatic start')
    const child=await r.proxy.opening.promise
    expect(child.assignmentCurrent?.()).toBe(true)
    current=false
    opening.resolve()
    await vi.waitFor(()=>expect(r.results).toHaveLength(1))
    expect(r.results[0].ok).toBe(false)
    expect(r.proxy.providerTurn).not.toHaveBeenCalled()
    expect(r.snapshot()?.attempts).toBe(0)
  },20000)

  it.each(['auto', 'fixed'] as const)('pins the actual lead model for a fresh, inherited %s worker', async mode => {
    const { path } = repo()
    const r = rig(path, false)
    r.ctx.project.staffing = mode
    r.ctx.roles.find(role => role.slug === 'reviewer')!.model = 'inherit'
    await r.startLead()
    await vi.waitFor(() => expect(sdk.queries).toHaveLength(1))
    r.ctx.specialistRootModel = () => 'claude-sonnet-4-6'
    r.prepare()
    await vi.waitFor(() => expect(sdk.queries).toHaveLength(2))
    expect(sdk.queries[1].options).toMatchObject({ model: 'claude-sonnet-4-6', maxBudgetUsd: 5 })
    expect(r.ctx.getStaffing()?.assignments[0].model).toBe('claude-sonnet-4-6')
  })

  it('never loads a settings file visible only in the isolated HEAD checkout', async () => {
    const { path } = repo()
    const settings = join(path, '.claude', 'settings.json')
    mkdirSync(join(path, '.claude'), { recursive: true })
    writeFileSync(settings, '{"env":{"SHOULD_NOT_LOAD":"fixture"}}')
    git(path, 'add', '-f', '.claude/settings.json')
    git(path, 'commit', '-qm', 'fixture config')
    unlinkSync(settings)
    const r = rig(path, false)
    r.ctx.folderConfigLoads = () => true
    r.ctx.roles.find(role => role.slug === 'reviewer')!.tools.push('Write')
    await r.startLead()
    await vi.waitFor(() => expect(sdk.queries).toHaveLength(1))
    r.prepare()
    await vi.waitFor(() => expect(sdk.queries).toHaveLength(2), { timeout: 5000 })
    const child = sdk.queries[1]
    expect(child.options.cwd).not.toBe(path)
    expect(existsSync(join(child.options.cwd, '.claude', 'settings.json'))).toBe(true)
    expect(child.options).toMatchObject({ settingSources: [] })
  })

  it.each(['review', 'test'] as const)('a delayed %s cannot authorize integration after interrupt', async gate => {
    const { path, head } = repo()
    const review = deferred<MergeDecision>()
    const test = deferred<testGate.TestGateResult>()
    const command = vi.spyOn(testGate, 'runTestGate').mockImplementation(() => test.promise)
    const request = vi.fn<RuntimeContext['requestMergeReview']>(() => review.promise)
    const r = rig(path, true, request)
    if (gate === 'test') {
      r.ctx.project.reviewMerges = false
      r.ctx.project.requireTestsPass = true
      r.ctx.project.testCommand = 'test-fixture'
    }
    try {
      r.prepare()
      await vi.waitFor(() => expect(r.proxy.sessions).toHaveLength(1), { timeout: 5000 })
      const wt = agentWorktree(r.worker())
      writeFileSync(join(wt.path, 'fixture.txt'), 'unapproved\n')
      expect(await r.parentIntegrator.integratePending(wt)).toContain('still owned')
      expect(git(path, 'rev-parse', 'HEAD')).toBe(head)
      r.proxy.sessions[0].report()
      await vi.waitFor(() => expect(gate === 'test' ? command : request).toHaveBeenCalledOnce(), { timeout: 8000 })
      expect(await r.parentIntegrator.integratePending(wt)).toContain('still owned')
      const interrupted = r.bridge.stopAll('interrupt')
      review.resolve({ behavior: 'merge' })
      test.resolve({ outcome: 'passed', exitCode: 0, detail: 'ok', durationMs: 20 })
      await interrupted
      await vi.waitFor(() => expect(r.results).toHaveLength(1))
      expect(r.results[0]).toMatchObject({ ok: false, stopped: true })
      expect(git(path, 'rev-parse', 'HEAD')).toBe(head)
      expect(readFileSync(join(path, 'fixture.txt'), 'utf8')).toBe('original\n')
      expect(existsSync(wt.path)).toBe(true)
    } finally {
      review.resolve({ behavior: 'hold' })
      test.resolve({ outcome: 'failed', exitCode: 1, detail: '', durationMs: 0 })
      command.mockRestore()
    }
  })

  it.each(['rejection', 'timeout'] as const)('keeps an unconfirmed specialist active and priced on stop %s', async failure => {
    const { path } = repo()
    const r = rig(path)
    r.prepare()
    await vi.waitFor(() => expect(r.proxy.sessions).toHaveLength(1), { timeout: 5000 })
    const session = r.proxy.sessions[0]
    const id = r.worker()!.id
    if (failure === 'timeout') {
      session.stop.mockImplementationOnce(() => new Promise<void>(() => {}))
      vi.useFakeTimers()
      try {
        const first = expect(r.bridge.stopSpecialist(id)).rejects.toThrow()
        await vi.advanceTimersByTimeAsync(BRIDGE_STOP_TIMEOUT_MS + 1)
        await first
      } finally {
        vi.useRealTimers()
      }
    } else {
      session.stop.mockRejectedValueOnce(new Error('unconfirmed'))
      await expect(r.bridge.stopSpecialist(id)).rejects.toThrow()
    }
    expect(r.bridge.hasActive()).toBe(true)
    expect(r.bridge.spawnCapAgents()).toContainEqual(expect.objectContaining({ id, state: 'idle' }))
    expect(session.ctx.callerCurrent?.(ROOT_AGENT_ID)).toBe(false)
    await expect(session.ctx.requestPermission({ toolName: 'Write', agentId: ROOT_AGENT_ID } as never))
      .resolves.toMatchObject({ behavior: 'deny' })
    expect(r.ctx.requestPermission).not.toHaveBeenCalled()
    expect(r.results).toHaveLength(0)
    session.ctx.emit({ type: 'agent.upsert', runId: session.ctx.run.id, agent: {
      ...r.worker()!, id: ROOT_AGENT_ID, state: 'done', inputTokens: 111, outputTokens: 33,
      costUsd: 0.002, result: 'late report'
    } })
    expect(r.worker()).toMatchObject({ state: 'idle', inputTokens: 111, outputTokens: 33, costUsd: 0.002 })
    expect(r.worker()?.result).toBeUndefined()
    expect(r.snapshot()?.note).toContain('Stop unconfirmed')
    expect(r.loop.completionRefusal(true)).toContain('Retry Stop')
    expect(r.loop.command({ action:'accept', id:'s1.1', evidence:REPORT })).toMatch(/^REFUSED: Stop unconfirmed/)
    expect(r.snapshot()?.phase).toBe('running')
    expect(r.worker()?.worktree?.status).toBe('held')
    await expect(r.bridge.stopSpecialist(id)).resolves.toBe(true)
    expect(session.stop).toHaveBeenCalledTimes(2)
    expect(r.bridge.hasActive()).toBe(false)
    expect(r.worker()?.state).toBe('done')
    expect(r.snapshot()?.phase).toBe('checking')
  })

  it('recognizes an unconfirmed stop before the provider has started the first turn', async () => {
    const r = rig(repo().path)
    r.ctx.project.isolateWriters = false
    vi.spyOn(r.proxy, 'start').mockImplementationOnce(async ctx => {
      const session = new FakeSession(ctx)
      r.proxy.sessions.push(session)
      return session
    })
    r.prepare()
    await vi.waitFor(() => expect(r.proxy.sessions).toHaveLength(1))
    const session = r.proxy.sessions[0]
    const id = r.worker()!.id
    expect(r.snapshot()).toMatchObject({ phase: 'starting', attempts: 0 })
    session.stop.mockRejectedValueOnce(new Error('not stopped'))
    await expect(r.bridge.stopSpecialist(id)).rejects.toThrow()
    expect(r.bridge.hasActive()).toBe(true)
    expect(r.snapshot()?.note).toContain('Stop unconfirmed')
    expect(r.loop.command({ action: 'accept', id: 's1.1', evidence: REPORT })).toMatch(/^REFUSED: Stop unconfirmed/)
    expect(r.loop.completionRefusal(true)).toContain('Retry Stop')
    expect(session.ctx.assignmentCurrent?.()).toBe(false)
    expect(() => session.ctx.beginAssignment?.(session.ctx.roles[0].model)).toThrow()
    expect(r.proxy.providerTurn).not.toHaveBeenCalled()
    await expect(r.bridge.stopSpecialist(id)).resolves.toBe(true)
    await vi.waitFor(() => expect(r.snapshot()).toMatchObject({ phase: 'blocked', attempts: 0 }))
    expect(r.proxy.sessions).toHaveLength(1)
    expect(r.bridge.hasActive()).toBe(false)
    expect(session.stop).toHaveBeenCalledTimes(2)
  })

  it('cannot accept a report before the provider confirms termination', async () => {
    const r = rig(repo().path)
    r.ctx.project.isolateWriters = false
    r.prepare()
    await vi.waitFor(() => expect(r.proxy.sessions).toHaveLength(1))
    const session = r.proxy.sessions[0]
    session.stop.mockRejectedValueOnce(new Error('not stopped'))
    session.report()
    await vi.waitFor(() => expect(r.worker()?.activity).toContain('unconfirmed'))
    expect(r.bridge.hasActive()).toBe(true)
    expect(r.loop.command({ action: 'accept', id: 's1.1', evidence: REPORT })).toMatch(/^REFUSED: Stop unconfirmed/)
    expect(r.snapshot()).toMatchObject({phase:'running',attempts:1})
    await r.bridge.stopAll('end the session')
    expect(r.bridge.hasActive()).toBe(false)
    expect(session.stop).toHaveBeenCalledTimes(2)
    expect(r.loop.command({ action: 'accept', id: 's1.1', evidence: REPORT })).toMatch(/^REFUSED/)
  })
  it('opens a fresh Claude query on the same connection with the selected read-only role', async () => {
    const { path } = repo()
    const r = rig(path, false)
    const reader = mcpSpec({ id: 'fixture-reader', name: 'fixture-reader', roles: ['reviewer'] })
    const admin = mcpSpec({ id: 'fixture-admin', name: 'fixture-admin', roles: ['lead'] })
    r.ctx.mcpServers = () => [reader, admin]
    r.ctx.resolvedMcpServers = async () => [reader, admin].map(spec => ({ spec, env: {}, headers: {} }))
    await r.startLead()
    await vi.waitFor(() => expect(sdk.queries).toHaveLength(1))
    expect(r.prepare()).toContain('Queued for automatic start')
    await vi.waitFor(() => expect(sdk.queries).toHaveLength(2))
    const [lead, child] = sdk.queries
    expect(child.options).toMatchObject({ cwd: path, agent: 'reviewer', maxBudgetUsd: 5 })
    expect(child.options.resume).toBeUndefined()
    expect(child.options.env.ANTHROPIC_API_KEY).toBe(lead.options.env.ANTHROPIC_API_KEY)
    expect(child.options.env.ANTHROPIC_API_KEY).toBe('fixture-key')
    expect(Object.keys(child.options.agents)).toEqual(['reviewer'])
    expect(child.options.agents.reviewer.tools).toEqual(expect.arrayContaining(['Read', 'Grep']))
    expect(child.options.agents.reviewer.tools).not.toContain('Agent')
    expect(child.options.agents.reviewer.tools).not.toContain('Write')
    expect(child.options.agents.reviewer.tools).not.toContain('mcp__orgai__set_plan')
    expect(Object.keys(child.options.mcpServers)).toEqual(expect.arrayContaining(['orgai', 'fixture-reader']))
    expect(Object.keys(child.options.mcpServers)).not.toContain('fixture-admin')
    child.emit({ type: 'system', subtype: 'init', session_id: 'specialist-session', model: 'sonnet', tools: [], mcp_servers: [] })
    await vi.waitFor(() => expect(child.inputs).toHaveLength(1))
    expect(JSON.stringify(child.inputs[0])).toContain(draft.method)
    expect(r.worker()).toMatchObject({ roleId: 'r-rev', roleSlug: 'reviewer', name: draft.name,
      connection: CLAUDE.connection, parentId: ROOT_AGENT_ID })
    expect(r.snapshot()).toMatchObject({ attempts: 1, phase: 'running', agentId: r.worker()?.id })
  })

  it('refuses to open the Claude worker query if the prerequisite changes while building options', async () => {
    const { path } = repo()
    const r = rig(path, false)
    const building = deferred<void>()
    const resumeBuild = deferred<void>()
    await r.startLead()
    await vi.waitFor(() => expect(sdk.queries).toHaveLength(1))
    r.ctx.resolvedMcpServers = async () => {
      building.resolve()
      await resumeBuild.promise
      return []
    }
    cleanup.push(() => resumeBuild.resolve())
    expect(r.prepare()).toContain('Queued for automatic start')
    await building.promise
    expect(r.snapshot()).toMatchObject({ attempts: 0, phase: 'starting' })
    r.plan.steps[0].status = 'in_progress'
    resumeBuild.resolve()
    await vi.waitFor(() => expect(r.results).toHaveLength(1))
    expect(r.results[0]).toMatchObject({ ok: false })
    expect(sdk.queries).toHaveLength(1)
    expect(r.snapshot()).toMatchObject({ attempts: 0 })
    expect(r.ctx.getStaffing()).toBeUndefined()
  })

  it.each(['merge', 'hold'] as const)('isolates a proxy writer and preserves the checkout through a %s decision', async behavior => {
    const { path, head } = repo()
    const review = deferred<MergeDecision>()
    const requestReview = vi.fn<RuntimeContext['requestMergeReview']>(() => review.promise)
    const r = rig(path, true, requestReview)
    cleanup.push(() => review.resolve({ behavior: 'hold' }))
    expect(r.prepare()).toContain('Queued for automatic start')
    await vi.waitFor(() => expect(r.proxy.sessions).toHaveLength(1), { timeout: 5000 })
    const session = r.proxy.sessions[0]
    const wt = agentWorktree(r.worker())
    expect(wt.path).not.toBe(path)
    expect(session.ctx.project.path).toBe(wt.path)
    expect(session.ctx.connection).toEqual(PROXY)
    expect(git(wt.path, 'rev-parse', 'HEAD')).toBe(head)
    expect(git(wt.path, 'branch', '--show-current')).toBe(wt.branch)
    expect(session.ctx.project.maxBudgetUsd).toBe(5)
    r.spend.spentUsd = 4
    expect(session.ctx.project.maxBudgetUsd).toBe(4)
    expect(session.ctx.roles).toEqual([expect.objectContaining({ id: 'r-eng', slug: 'engineer', name: draft.name,
      model: 'fixture-model', reportsTo: null, canSpawn: false, spawnable: [] })])
    expect(session.ctx.bridgedChild).toMatchObject({ agentId: r.worker()?.id, parentAgentId: ROOT_AGENT_ID, roleId: 'r-eng' })
    expect(r.ctx.getStaffing()?.assignments).toEqual([expect.objectContaining({ agentId: r.worker()?.id, roleId: 'r-eng', stepId: 'p2', model: 'fixture-model' })])
    writeFileSync(join(wt.path, 'fixture.txt'), 'writer output\n')
    expect(readFileSync(join(path, 'fixture.txt'), 'utf8')).toBe('original\n')
    session.report()
    await vi.waitFor(() => expect(requestReview).toHaveBeenCalledOnce(), { timeout: 8000 })
    expect(requestReview).toHaveBeenCalledWith(expect.objectContaining({ agentId: r.worker()?.id,
      agentName: draft.name, branch: wt.branch, changedFiles: ['fixture.txt'] }))
    expect(realpathSync.native(requestReview.mock.calls[0][0].path)).toBe(realpathSync.native(wt.path))
    expect(r.worker()?.worktree?.status).toBe('review')
    expect(r.snapshot()?.phase).toBe('running')
    expect(r.results).toHaveLength(0)
    expect(git(path, 'rev-parse', 'HEAD')).toBe(head)
    expect(readFileSync(join(path, 'fixture.txt'), 'utf8')).toBe('original\n')
    review.resolve({ behavior })
    await vi.waitFor(() => expect(r.results).toHaveLength(1), { timeout: 5000 })
    expect(r.snapshot()).toMatchObject({ phase: 'checking', attempts: 1 })
    expect(git(path, 'branch', '--show-current')).toBe('main')
    if (behavior === 'merge') {
      expect(r.results[0]).toMatchObject({ ok: true, text: REPORT })
      expect(r.worker()?.worktree?.status).toBe('merged')
      expect(readFileSync(join(path, 'fixture.txt'), 'utf8')).toBe('writer output\n')
      expect(existsSync(wt.path)).toBe(false)
    } else {
      expect(r.results[0]).toMatchObject({ ok: false })
      expect(r.worker()?.worktree?.status).toBe('held')
      expect(git(path, 'rev-parse', 'HEAD')).toBe(head)
      expect(readFileSync(join(path, 'fixture.txt'), 'utf8')).toBe('original\n')
      expect(readFileSync(join(wt.path, 'fixture.txt'), 'utf8')).toBe('writer output\n')
      expect(r.loop.command({ action: 'accept', id: 's1.1', evidence: REPORT })).toMatch(/^REFUSED/)
    }
  }, 20000)

  it.each(['assignment lease', 'plan approval', 'dependency'] as const)('rechecks a stale %s before the first proxy provider turn', async stale => {
    const { path, head } = repo()
    const r = rig(path)
    const opening = deferred<void>()
    r.proxy.gate = opening.promise
    cleanup.push(() => opening.resolve())
    expect(r.prepare()).toContain('Queued for automatic start')
    const child = await r.proxy.opening.promise
    expect(child.assignmentCurrent?.()).toBe(true)
    expect(r.snapshot()).toMatchObject({ phase: 'starting', attempts: 0 })
    if (stale === 'assignment lease') r.assignment.current = false
    else if (stale === 'plan approval') r.plan.approvedAt = 2
    else r.plan.steps[0].status = 'in_progress'
    expect(child.assignmentCurrent?.()).toBe(false)
    opening.resolve()
    await vi.waitFor(() => expect(r.results).toHaveLength(1))
    expect(r.results[0]).toMatchObject({ ok: false })
    expect(r.proxy.providerTurn).not.toHaveBeenCalled()
    expect(r.snapshot()).toMatchObject({ attempts: 0 })
    expect(r.snapshot()?.agentId).toBeUndefined()
    expect(r.ctx.getStaffing()).toBeUndefined()
    expect(r.worker()?.worktree?.status).toBe('held')
    expect(git(path, 'rev-parse', 'HEAD')).toBe(head)
  })

  it('stops a writer alone and keeps its changes outside the original checkout', async () => {
    const { path, head } = repo()
    const r = rig(path)
    expect(r.prepare()).toContain('Queued for automatic start')
    await vi.waitFor(() => expect(r.proxy.sessions).toHaveLength(1), { timeout: 5000 })
    const worker = r.worker()!
    const wt = agentWorktree(worker)
    writeFileSync(join(wt.path, 'fixture.txt'), 'interrupted work\n')
    expect(r.bridge.ownsSpecialist(worker.id)).toBe(true)
    await expect(r.bridge.stopSpecialist(worker.id)).resolves.toBe(true)
    await vi.waitFor(() => expect(r.results).toHaveLength(1))
    expect(r.results[0]).toMatchObject({ ok: false, stopped: true })
    expect(r.proxy.sessions[0].stop).toHaveBeenCalledOnce()
    expect(r.ctx.requestMergeReview).not.toHaveBeenCalled()
    expect(r.worker()?.worktree?.status).toBe('held')
    expect(r.snapshot()).toMatchObject({ phase: 'checking', attempts: 1 })
    expect(git(path, 'rev-parse', 'HEAD')).toBe(head)
    expect(readFileSync(join(path, 'fixture.txt'), 'utf8')).toBe('original\n')
    expect(readFileSync(join(wt.path, 'fixture.txt'), 'utf8')).toBe('interrupted work\n')
  })
})
