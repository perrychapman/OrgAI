import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentInstance, ImageAttachment, McpServerSpec, ModelPriceOverride, Project, Proposal, ProxyConnection, RunEvent, RunSummary, TokenUsage } from '@shared/types'
import { setModelTokens, type UsageOverviewNames } from './runUsage'
import type { RunSkill, RuntimeAdapter, RuntimeContext, RuntimeSession } from './types'
import { PeerDeliveryHeld, ROOT_AGENT_ID } from './types'
import { RESUME_TEXT, RUN_MESSAGE_INBOUND_LIMIT, RUN_MESSAGE_LIMIT, RUN_MESSAGE_QUEUE_LIMIT, RUN_MESSAGE_RECEIVE_TIMEOUT_MS, RUN_SKILL_LOAD_LIMIT, RunManager, quitEndedWhile, refreshRoleGrants, sessionChain, type RunManagerOptions } from './runManager'
import { MockAdapter, type MockScript, type MockSession } from './mock'
import { harnessToolsFor } from './harnessTools'
import { RunStore } from '../store/runs'
import type { SetupService } from '../setup/service'
import { project as makeProject, mcpSpec, runSummary } from './testHelpers'
import { SET_PLAN_NUDGE, SET_PLAN_SUMMARY, limitReachedText } from './continuation'
import { defaultConnections } from '@shared/defaults'
import { log } from '../log'

// The real logger writes under Electron's userData; tests have no Electron.
vi.mock('../log', () => ({ logRunEvent: () => {}, logPermission: () => {}, log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } }))

let dir: string
let events: RunEvent[]
/** Broadcast sink bound to the current test's array. A run left live by an earlier test can still fire its trailing
 *  usage timer (USAGE_THROTTLE_MS) after the next test started; capturing the array keeps that event out of it. */
const sink = (): ((e: RunEvent) => void) => {
  const own = events
  return (e) => void own.push(e)
}

function waitFor<T extends RunEvent>(pred: (e: RunEvent) => e is T, after = 0, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const tick = (): void => {
      const hit = events.slice(after).find(pred)
      if (hit) return resolve(hit)
      if (Date.now() - started > timeoutMs) return reject(new Error(`timed out waiting; saw ${events.map((e) => e.type).join(', ')}`))
      setTimeout(tick, 2)
    }
    tick()
  })
}

const isType =
  <K extends RunEvent['type']>(type: K, extra: (e: Extract<RunEvent, { type: K }>) => boolean = () => true) =>
  (e: RunEvent): e is Extract<RunEvent, { type: K }> =>
    e.type === type && extra(e as Extract<RunEvent, { type: K }>)

function fakeSetup(p: Project) {
  const applied: Proposal[] = []
  const completed: string[] = []
  const service = {
    applyProposal: vi.fn((_id: string, proposal: Proposal) => {
      applied.push(proposal)
      return p
    }),
    complete: vi.fn((_id: string, summary: string) => {
      completed.push(summary)
      return p
    }),
    markScaffolded: vi.fn(() => p),
    markArchitectureUpdated: vi.fn(() => p),
    hiddenContext: vi.fn(() => 'profile')
  }
  return { service: service as unknown as SetupService, applied, completed, raw: service }
}

function manager(p: Project, script: MockScript = {}, options: RunManagerOptions = {}) {
  const setup = fakeSetup(p)
  const store = new RunStore(join(dir, 'data'))
  const adapter = new MockAdapter({ script: { delayMs: 0, ...script } })
  const m = new RunManager({ mock: adapter }, sink(), store, setup.service, () => 100, options)
  return { m, store, setup, adapter }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orgai-rm-'))
  events = []
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('RunManager stored records', () => {
  it('refuses a stale expected run before switching or mutating the successor, and accepts a matching id', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p, {}, { catalog: () => [{ id: 'new-model', label: 'New', connection: 'anthropic', family: 'claude', adapter: 'claude', source: 'builtin' }] })
    store.upsert(runSummary({ id: 'older', projectId: p.id, status: 'finished', startedAt: 1, connection: 'anthropic' }))
    const run = await m.start({ project: p, prompt: '[mock:model-switch]', resumedFrom: 'older' })
    if (m.summary(run.id)?.status !== 'idle') await waitFor(isType('run.status', (event) => event.runId === run.id && event.status === 'idle'))
    const active = Reflect.get(m, 'runs').get(run.id)
    const change = vi.spyOn(active.session, 'switchModel')
    const before = structuredClone(m.summary(run.id)?.modelSelection)
    const eventCount = events.length
    const stale = await m.switchModel({ runId: 'older', expectedRunId: 'older', model: 'new-model' })
    expect(stale).toMatchObject({ run: { id: run.id }, applied: false, reason: 'The conversation has continued; select the model again.' })
    expect(change).not.toHaveBeenCalled()
    expect(m.summary(run.id)?.modelSelection).toEqual(before)
    expect(events.slice(eventCount).some((event) => event.type === 'run.model')).toBe(false)
    await expect(m.switchModel({ runId: 'older', expectedRunId: '../bad', model: 'new-model' })).rejects.toThrow('Invalid expected run id')
    const matched = await m.switchModel({ runId: 'older', expectedRunId: run.id, model: 'new-model' })
    expect(matched.applied).toBe(true)
    expect(change).toHaveBeenCalledOnce()
    expect(m.summary(run.id)?.modelSelection).toEqual({ model: 'new-model', connection: 'anthropic' })
    await m.stopAll()
  })

  it('refuses an unpriced live selection before adapter mutation and ignores forged model events', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p, {}, { catalog: () => [{ id: 'unpriced', label: 'Unpriced', connection: 'anthropic', family: 'claude', adapter: 'claude', source: 'builtin' }] })
    const run = await m.start({ project: p, prompt: '[mock:model-switch]' })
    const active = Reflect.get(m, 'runs').get(run.id)
    active.execBudget = 10
    active.modelPriced = () => false
    const change = vi.spyOn(active.session, 'switchModel')
    const result = await m.switchModel({ runId: run.id, model: 'unpriced' })
    expect(result.applied).toBe(false)
    expect(result.reason).toContain('price')
    expect(change).not.toHaveBeenCalled()
    const before = m.summary(run.id)?.modelSelection
    active.emit({ type: 'run.model', runId: run.id, selection: { model: 'forged', connection: 'openai' } })
    expect(m.summary(run.id)?.modelSelection).toEqual(before)
    expect(events.some((e) => e.type === 'run.model' && e.selection.model === 'forged')).toBe(false)
    await m.stopAll()
  })

  it.each(['work', 'setup', 'mcp-assist', 'skill-assist'] as const)('continues %s across connections with transcript data, no native session id, and remaining budget', async (kind) => {
    const p = makeProject({ path: join(dir, 'repo'), maxBudgetUsd: 10, permissionMode: 'default' })
    const catalog = [{ id: 'alternate', label: 'Alternate', connection: 'openai' as const, family: 'openai' as const, adapter: 'codex' as const, source: 'builtin' as const }]
    const { m, store } = manager(p, {}, { catalog: () => catalog })
    const old = runSummary({ id: 'handoff-old', projectId: p.id, kind, status: 'error', sessionId: 'private-old-session', connection: 'anthropic', totalCostUsd: 3 })
    store.saveRecord({ summary: old, agents: {}, transcript: [{ id: 'entry1', agentId: 'root', at: 1, block: { kind: 'user', text: 'Remember the blue notebook' } }], logs: [] })
    store.upsert(old)
    const staged = await m.switchModel({ runId: old.id, model: 'alternate', connection: 'openai' })
    expect(staged.applied).toBe(false)
    const start = vi.spyOn(m, 'start')
    await m.continueRun(p, old.id, 'Continue the work')
    expect(start).toHaveBeenCalledWith(expect.objectContaining({
      resumeSessionId: undefined, resumedFrom: old.id,
      project: expect.objectContaining({ maxBudgetUsd: 7, permissionMode: 'default' }),
      modelSelection: { model: 'alternate', connection: 'openai' },
      hiddenContext: expect.stringContaining('Remember the blue notebook')
    }))
    expect(start.mock.calls[0][0].hiddenContext).not.toContain('private-old-session')
    await m.stopAll()
  })

  it('uses the successor native session on a later continuation despite unchanged project defaults', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p, {}, { catalog: () => [{ id: 'alternate', label: 'Alternate', connection: 'openai', family: 'openai', adapter: 'codex', source: 'builtin' }] })
    store.upsert(runSummary({ id: 'successor', projectId: p.id, status: 'finished', sessionId: 'new-native-session', connection: 'openai', modelAdapter: 'codex', modelSelection: { model: 'alternate', connection: 'openai' } }))
    const start = vi.spyOn(m, 'start')
    await m.continueRun(p, 'successor', 'Keep going')
    expect(start.mock.calls[0][0].resumeSessionId).toBe('new-native-session')
    expect(start.mock.calls[0][0].hiddenContext).toBeUndefined()
    await m.stopAll()
  })

  it.each([undefined, 0, -1])('keeps project budget %s unlimited on a provider handoff', async (maxBudgetUsd) => {
    const p = makeProject({ path: join(dir, 'repo'), maxBudgetUsd })
    const { m, store } = manager(p, {}, { catalog: () => [{ id: 'alternate', label: 'Alternate', connection: 'openai', family: 'openai', adapter: 'codex', source: 'builtin' }] })
    store.upsert(runSummary({ id: 'unlimited', projectId: p.id, status: 'error', connection: 'anthropic', modelSelection: { model: 'alternate', connection: 'openai' } }))
    const next = await m.continueRun(p, 'unlimited', 'Continue')
    expect(next.conversationBudgetUsd).toBeUndefined()
    await m.stopAll()
  })

  it.each(['work', 'setup', 'mcp-assist', 'skill-assist'] as const)('preserves exact budgets through repeated %s handoffs and native recovery', async (kind) => {
    const p = makeProject({ path: join(dir, 'repo'), maxBudgetUsd: 10, permissionMode: 'dontAsk', mcpServers: [mcpSpec()] })
    p.roles[0].skills = ['granted-skill']
    p.roles[0].mcpServers = ['mcp-1']
    const { m, store } = manager(p, {}, { catalog: () => [
      { id: 'alternate', label: 'Alternate', connection: 'openai', family: 'openai', adapter: 'codex', source: 'builtin' },
      { id: 'original', label: 'Original', connection: 'anthropic', family: 'claude', adapter: 'claude', source: 'builtin' }
    ] })
    // Start failures can occur before native init. Recovery must work without any session id.
    const first = runSummary({ id: 'exact-first', projectId: p.id, kind, startedAt: 1, status: 'error', connection: 'anthropic', totalCostUsd: 3,
      overrides: { permissionMode: 'plan', maxBudgetUsd: 10 }, modelSelection: { model: 'alternate', connection: 'openai' } })
    store.upsert(first)
    let sequence = 1
    const start = vi.spyOn(m, 'start').mockImplementation(async (input) => {
      const summary = runSummary({ id: `exact-${++sequence}`, projectId: p.id, kind: input.kind, startedAt: sequence,
        status: 'error', connection: input.modelSelection!.connection,
        modelAdapter: input.modelSelection!.connection === 'openai' ? 'codex' : 'claude',
        resumedFrom: input.resumedFrom, modelSelection: input.modelSelection, conversationBudgetUsd: input.conversationBudgetUsd,
        overrides: input.overrides, totalCostUsd: sequence === 2 ? 2 : sequence === 3 ? 1 : 0 })
      store.upsert(summary)
      return summary
    })
    const second = await m.continueRun(p, first.id, 'Retry after API error')
    expect(start.mock.calls[0][0]).toMatchObject({ project: { maxBudgetUsd: 7, permissionMode: 'dontAsk', mcpServers: p.mcpServers },
      overrides: { maxBudgetUsd: 7, permissionMode: 'plan' }, conversationBudgetUsd: 10 })
    expect(start.mock.calls[0][0].resumeSessionId).toBeUndefined()
    await m.switchModel({ runId: second.id, model: 'original', connection: 'anthropic' })
    const third = await m.continueRun(p, second.id, 'Switch back')
    expect(start.mock.calls[1][0].project.maxBudgetUsd).toBe(5)
    expect(start.mock.calls[1][0].overrides?.maxBudgetUsd).toBe(5)
    expect(third.conversationBudgetUsd).toBe(10)
    // Once the new provider supplies a native session, the next continuation keeps it.
    store.upsert({ ...third, sessionId: 'new-native-session', status: 'finished' })
    const fourth = await m.continueRun(p, third.id, 'Continue natively')
    expect(start.mock.calls[2][0].resumeSessionId).toBe('new-native-session')
    expect(start.mock.calls[2][0].project.maxBudgetUsd).toBe(4)
    expect(start.mock.calls[2][0].overrides?.maxBudgetUsd).toBe(4)
    expect(fourth.conversationBudgetUsd).toBe(10)
    const tightened = await m.continueRun({ ...p, maxBudgetUsd: 8 }, fourth.id, 'Use lower project limit')
    expect(start.mock.calls[3][0].project.maxBudgetUsd).toBe(2)
    expect(start.mock.calls[3][0].overrides?.maxBudgetUsd).toBe(2)
    expect(tightened.conversationBudgetUsd).toBe(8)
    const narrowed = await m.continueRun(p, tightened.id, 'Use explicit remaining allowance', undefined, { overrides: { maxBudgetUsd: 1 } })
    expect(start.mock.calls[4][0].project.maxBudgetUsd).toBe(1)
    expect(start.mock.calls[4][0].overrides?.maxBudgetUsd).toBe(1)
    expect(narrowed.conversationBudgetUsd).toBe(7)
    await expect(m.continueRun({ ...p, maxBudgetUsd: 6 }, tightened.id, 'No allowance left')).rejects.toThrow('budget is spent')
    expect(start).toHaveBeenCalledTimes(5)
    for (const [input] of start.mock.calls) {
      expect(input.project.roles).toEqual(p.roles)
      expect(input.project.mcpServers).toEqual(p.mcpServers)
      expect(input.project.permissionMode).toBe('dontAsk')
      expect(input.overrides?.permissionMode).toBe('plan')
    }
    expect(p.maxBudgetUsd).toBe(10)
  })

  it('subtracts chain spend once on a repeated handoff and subsequent native continuation', async () => {
    const p = makeProject({ path: join(dir, 'repo'), maxBudgetUsd: 10 })
    const { m, store } = manager(p, {}, { catalog: () => [{ id: 'alternate', label: 'Alternate', connection: 'openai', family: 'openai', adapter: 'codex', source: 'builtin' }] })
    store.upsert(runSummary({ id: 'prior', projectId: p.id, status: 'finished', startedAt: 1, totalCostUsd: 3 }))
    store.upsert(runSummary({ id: 'second', projectId: p.id, status: 'error', startedAt: 2, resumedFrom: 'prior', connection: 'anthropic', conversationBudgetUsd: 10, overrides: { maxBudgetUsd: 7 }, totalCostUsd: 2, modelSelection: { model: 'alternate', connection: 'openai' } }))
    const start = vi.spyOn(m, 'start')
    const next = await m.continueRun(p, 'second', 'Continue')
    expect(start.mock.calls[0][0].project.maxBudgetUsd).toBe(5)
    expect(next.conversationBudgetUsd).toBe(10)
    await m.stopAll()
    await m.continueRun(p, next.id, 'Keep going')
    expect(start.mock.calls[1][0].project.maxBudgetUsd).toBeLessThanOrEqual(5)
    expect(start.mock.calls[1][0].project.maxBudgetUsd).toBeGreaterThan(2)
    await m.stopAll()
  })

  it('switches the newest ended chain member and refuses to reset a spent budget', async () => {
    const p = makeProject({ path: join(dir, 'repo'), maxBudgetUsd: 2 })
    const { m, store } = manager(p, {}, { catalog: () => [{ id: 'alternate', label: 'Alternate', connection: 'openai', family: 'openai', adapter: 'codex', source: 'builtin' }] })
    store.upsert(runSummary({ id: 'older', projectId: p.id, status: 'error', sessionId: 's1', connection: 'anthropic', startedAt: 1 }))
    store.upsert(runSummary({ id: 'newer', projectId: p.id, status: 'paused', sessionId: 's1', connection: 'anthropic', startedAt: 2, resumedFrom: 'older', totalCostUsd: 2 }))
    const result = await m.switchModel({ runId: 'older', model: 'alternate', connection: 'openai' })
    expect(result.run.id).toBe('newer')
    await expect(m.continueRun(p, 'older', 'Continue')).rejects.toThrow('budget is spent')
  })

  it('persists a model for an ended session and refuses unavailable models and connections', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p, {}, { catalog: () => [{ id: 'new-model', label: 'New', connection: 'anthropic', family: 'claude', adapter: 'claude', source: 'builtin' }] })
    store.upsert(runSummary({ id: 'run-switch', projectId: p.id, status: 'error', sessionId: 'session-1', connection: 'anthropic' }))
    await expect(m.switchModel({ runId: 'run-switch', model: 'missing' })).rejects.toThrow('Model is not available')
    await expect(m.switchModel({ runId: 'run-switch', model: 'new-model', connection: 'openai' })).rejects.toThrow('Model is not available')
    const result = await m.switchModel({ runId: 'run-switch', model: 'new-model' })
    expect(result.applied).toBe(false)
    expect(store.get('run-switch')?.modelSelection).toEqual({ model: 'new-model', connection: 'anthropic' })
    expect(events).toContainEqual({ type: 'run.model', runId: 'run-switch', selection: { model: 'new-model', connection: 'anthropic' } })
  })
  it('breaks a parent cycle in a record read from the store', () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p)
    const agent = (id: string, parentId: string | null, startedAt: number): AgentInstance => ({
      id, roleId: null, roleSlug: id, name: id, parentId, spawnToolUseId: null, state: 'done', activity: '',
      inputTokens: 0, outputTokens: 0, costUsd: 0, startedAt
    })
    // The shape of run_mvu37llxrwm72owl: a resumed lead re-parented under the report it spawned.
    store.saveRecord({
      summary: runSummary({ id: 'run-cycle', projectId: p.id, status: 'finished' }),
      agents: {
        root: agent('root', null, 0),
        lead: agent('lead', 'report', 1),
        report: agent('report', 'lead', 3),
        other: agent('other', 'lead', 2)
      },
      transcript: [],
      logs: []
    })
    const agents = m.get('run-cycle')!.agents
    expect(agents.lead.parentId).toBe('root')
    expect(agents.report.parentId).toBe('lead')
    expect(agents.other.parentId).toBe('lead')
    expect(store.getRecord('run-cycle')!.agents.lead.parentId).toBe('report')
  })
})

describe('RunManager image attachments', () => {
  const PNG = 'iVBORw0KGgo='
  const good: ImageAttachment = { mediaType: 'image/png', data: PNG, name: 'a.png' }
  const bad = { mediaType: 'image/svg+xml', data: 'AAAA' } as unknown as ImageAttachment

  function fake(live = false) {
    const ctxs: RuntimeContext[] = []
    const sends: Array<[string, ImageAttachment[] | undefined]> = []
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async () => '',
      start: async (ctx) => {
        ctxs.push(ctx)
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: `s-${ctxs.length}` })
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' })
        return {
          send: async (text, images) => void sends.push([text, images]),
          interrupt: async () => {},
          stop: async () => {},
          finished: live ? new Promise<void>(() => {}) : Promise.resolve()
        }
      }
    }
    const p = makeProject({ path: join(dir, 'repo') })
    const m = new RunManager({ mock: adapter }, sink(), new RunStore(join(dir, 'data')), fakeSetup(p).service, () => 100)
    return { m, p, ctxs, sends }
  }

  it('sanitizes images on start and passes only valid ones', async () => {
    const { m, p, ctxs } = fake()
    await m.start({ project: p, prompt: 'look', images: [good, bad] })
    expect(ctxs[0].images).toEqual([good])
    await m.start({ project: p, prompt: 'none', images: [bad] })
    expect(ctxs[1].images).toBeUndefined()
    await m.start({ project: p, prompt: 'plain' })
    expect(ctxs[2].images).toBeUndefined()
  })

  it('threads images through send and rejects empty sends', async () => {
    const { m, p, sends } = fake(true)
    const run = await m.start({ project: p, prompt: 'go' })
    await m.send(run.id, 'hi', [good, bad])
    await m.send(run.id, '', [good])
    await m.send(run.id, 'text only')
    expect(sends).toEqual([
      ['hi', [good]],
      ['', [good]],
      ['text only', undefined]
    ])
    await expect(m.send(run.id, '  ', [bad])).rejects.toThrow('Nothing to send')
    await expect(m.send(run.id, '')).rejects.toThrow('Nothing to send')
    expect(sends).toHaveLength(3)
  })

  it('continueRun accepts image-only input and rejects empty', async () => {
    const { m, p, ctxs } = fake()
    const run = await m.start({ project: p, prompt: 'go' })
    const next = await m.continueRun(p, run.id, '', [good, bad])
    expect(ctxs[1].images).toEqual([good])
    expect(ctxs[1].resumeSessionId).toBe('s-1')
    expect(next.prompt).toBe('')
    await expect(m.continueRun(p, run.id, '   ', [bad])).rejects.toThrow('Nothing to send')
    await expect(m.continueRun(p, run.id, '')).rejects.toThrow('Nothing to send')
    await m.continueRun(p, run.id, 'again')
    expect(ctxs[2].images).toBeUndefined()
  })

  it('keeps the Team surface on setup runs only, announces it on starting and carries it into continuations', async () => {
    const { m, p } = fake()
    const work = await m.start({ project: p, prompt: 'go', surface: 'team' })
    expect(work.surface).toBeUndefined()
    const run = await m.start({ project: p, prompt: 'Set it up', kind: 'setup', surface: 'team' })
    expect(run.surface).toBe('team')
    expect(events.some((e) => e.type === 'run.status' && e.runId === run.id && e.status === 'starting' && e.surface === 'team')).toBe(true)
    expect(events.some((e) => e.type === 'run.status' && e.runId === work.id && 'surface' in e)).toBe(false)
    const next = await m.continueRun(p, run.id, 'again')
    expect(next.surface).toBe('team')
    expect(m.summary(next.id)?.surface).toBe('team')
  })
})

describe('RunManager usage and pricing', () => {
  const tok = (input = 0, output = 0, cacheRead = 0, cacheWrite = 0): TokenUsage => ({ input, output, cacheRead, cacheWrite })
  const agentWith = (over: Partial<AgentInstance> = {}): AgentInstance => ({
    id: 'root', roleId: 'r-lead', roleSlug: 'lead', name: 'Lead', parentId: null, spawnToolUseId: null, state: 'thinking', activity: 'Working',
    inputTokens: 0, outputTokens: 0, costUsd: 0, startedAt: Date.now(), ...over
  })
  const usageEvents = (): Extract<RunEvent, { type: 'run.usage' }>[] => events.filter((e): e is Extract<RunEvent, { type: 'run.usage' }> => e.type === 'run.usage')

  function setup(options: RunManagerOptions = {}) {
    const ctxs: RuntimeContext[] = []
    const sends: string[] = []
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async () => '',
      start: async (ctx) => {
        ctxs.push(ctx)
        return { send: async (t) => void sends.push(t), interrupt: async () => {}, stop: async () => {}, finished: new Promise<void>(() => {}) }
      }
    }
    const p = makeProject({ path: join(dir, 'repo') })
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100, options)
    return { m, p, store, ctxs, sends }
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('prices an agent upsert into a copy and mirrors the cost', async () => {
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    const a = agentWith({ model: 'claude-sonnet-4-5' })
    setModelTokens(a, 'claude-sonnet-4-5', tok(1_000_000, 0, 1_000_000))
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    const up = events.filter((e) => e.type === 'agent.upsert').at(-1) as Extract<RunEvent, { type: 'agent.upsert' }>
    expect(up.agent).not.toBe(a)
    expect(a.usage!.costUsd).toBeNull() // the adapter's object is untouched
    expect(a.costUsd).toBe(0)
    expect(up.agent.usage!.costUsd).toBeCloseTo(3.3, 9)
    expect(up.agent.usage!.costSource).toBe('computed')
    expect(up.agent.costUsd).toBeCloseTo(3.3, 9)
    expect(m.get(run.id)!.agents.root!.usage!.costUsd).toBeCloseTo(3.3, 9)
    expect(m.summaryOf(run.id)).toMatchObject({ totalCostUsd: expect.closeTo(3.3, 9) })
    expect(m.summaryOf(run.id)!.usage).toMatchObject({ costSource: 'computed', agents: 1 })
  })

  it('builds usage for an agent the adapter gave none and sets producedNothing from the final state', async () => {
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: agentWith({ id: 'w', parentId: 'root', model: 'claude-sonnet-4-5', inputTokens: 1_000_000, state: 'done' }) })
    const up = events.filter((e) => e.type === 'agent.upsert').at(-1) as Extract<RunEvent, { type: 'agent.upsert' }>
    expect(up.agent.usage).toMatchObject({ producedNothing: true, costSource: 'none' })
    expect(up.agent.usage!.legacy).toBeUndefined()
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: agentWith({ id: 'w', parentId: 'root', state: 'done', result: 'fine' }) })
    const again = events.filter((e) => e.type === 'agent.upsert').at(-1) as Extract<RunEvent, { type: 'agent.upsert' }>
    expect(again.agent.usage!.producedNothing).toBeUndefined()
  })

  it('does not label a live agent adapter estimate as provider cost', async () => {
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: agentWith({ id: 'w', model: 'mystery', inputTokens: 10, costUsd: 0.5 }) })
    const up = events.filter((e) => e.type === 'agent.upsert').at(-1) as Extract<RunEvent, { type: 'agent.upsert' }>
    expect(up.agent.usage!.costSource).not.toBe('provider')
    expect(up.agent.usage!.models.some((x) => x.priceSource === 'provider')).toBe(false)
  })

  describe('RunUsage.decisions (decisionsOpened)', () => {
    const question = (runId: string, id: string): RunEvent => ({ type: 'question.request', runId, question: { id, runId, agentId: 'root', question: 'Which?', options: [{ label: 'A' }], allowMultiple: false, allowFreeText: true, createdAt: 1 } })
    const permission = (runId: string, id: string): RunEvent => ({ type: 'permission.request', runId, request: { id, runId, agentId: 'root', toolName: 'Bash', input: {}, summary: 'Run ls' } })

    it('starts at 0 and counts each *.request once, not the resolutions', async () => {
      const { m, p, ctxs } = setup()
      const run = await m.start({ project: p, prompt: 'go' })
      expect(m.summaryOf(run.id)!.usage!.decisions).toBe(0)
      ctxs[0]!.emit(permission(run.id, 'p1'))
      ctxs[0]!.emit(question(run.id, 'q1'))
      ctxs[0]!.emit(permission(run.id, 'p2'))
      // resolutions never count
      ctxs[0]!.emit({ type: 'permission.resolved', runId: run.id, requestId: 'p1' })
      ctxs[0]!.emit({ type: 'permission.resolved', runId: run.id, requestId: 'p2' })
      expect(events.some(e => e.type === 'permission.resolved' && e.runId === run.id)).toBe(false)
      const requests = events.filter((e) => e.type.endsWith('.request') && 'runId' in e && e.runId === run.id).length
      expect(requests).toBe(3)
      // push a usage recompute through a cost event, then read the stored usage
      ctxs[0]!.emit({ type: 'run.cost', runId: run.id, totalCostUsd: 0.01 })
      expect(m.summaryOf(run.id)!.usage!.decisions).toBe(3)
    })

    it('reaches the usage queries for a live run', async () => {
      const { m, p, ctxs } = setup()
      const run = await m.start({ project: p, prompt: 'go' })
      ctxs[0]!.emit(question(run.id, 'q1'))
      const stats = m.usageStats({ projectId: p.id })
      expect(stats.runs.find((r) => r.runId === run.id)!.usage.decisions).toBe(1)
    })

    it('leaves decisions unset on a run stored before the field existed, and a resumed run counts only its own cards', async () => {
      const writer = setup()
      const { p, store } = writer
      // A pre-field run: current-format usage, no decisions key (an unknown count, not 0).
      const first = await writer.m.start({ project: p, prompt: 'old' })
      const bare = { ...writer.m.summaryOf(first.id)!.usage! }
      delete (bare as { decisions?: number }).decisions
      await writer.m.stop(first.id)
      store.upsert({ ...store.get(first.id)!, usage: bare, status: 'paused' })
      expect(store.get(first.id)!.usage!.decisions).toBeUndefined()
      // A fresh manager over the same store: the run is only stored, as after an app restart.
      const ctxs: RuntimeContext[] = []
      const adapter: RuntimeAdapter = { id: 'mock', complete: async () => '', start: async (ctx) => (ctxs.push(ctx), { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: new Promise<void>(() => {}) }) }
      const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100)
      // The usage query keeps it unknown (no 0 is invented).
      const old = m.usageStats({ projectId: p.id }).runs.find((r) => r.runId === first.id)!
      expect(old.usage.decisions).toBeUndefined()
      // Resuming starts a NEW run (own id, resumedFrom): it counts from 0 for its own cards only.
      const next = await m.start({ project: p, prompt: 'more', resumedFrom: first.id })
      expect(next.id).not.toBe(first.id)
      ctxs.at(-1)!.emit(question(next.id, 'q9'))
      const stats = m.usageStats({ projectId: p.id })
      expect(stats.runs.find((r) => r.runId === next.id)!.usage.decisions).toBe(1)
      // and the old run is still unknown, never rewritten to a small number
      expect(stats.runs.find((r) => r.runId === first.id)!.usage.decisions).toBeUndefined()
      expect(store.get(first.id)!.usage!.decisions).toBeUndefined()
    })
  })

  it('ignores the adapter run.cost on a priced (LiteLLM) connection but keeps it elsewhere', async () => {
    const proxy = setup({ resolveConnection: () => ({ connection: 'litellm', env: {}, pricing: { m: { inputPerToken: 0.000001, outputPerToken: 0.000002 } } }) as never })
    const r1 = await proxy.m.start({ project: proxy.p, prompt: 'go' })
    proxy.ctxs[0]!.emit({ type: 'run.cost', runId: r1.id, totalCostUsd: 7 })
    expect(proxy.m.summaryOf(r1.id)!.usage!.providerCostUsd).toBeUndefined()
    expect(proxy.m.summaryOf(r1.id)!.usage!.costSource).not.toBe('provider')
    const plain = setup()
    const r2 = await plain.m.start({ project: plain.p, prompt: 'go' })
    plain.ctxs[0]!.emit({ type: 'run.cost', runId: r2.id, totalCostUsd: 7 })
    expect(plain.m.summaryOf(r2.id)!.usage!.providerCostUsd).toBe(7)
  })

  it('caps runs:usageStats rows at the requested limit and flags truncation', async () => {
    const { m, p, store } = setup()
    for (let i = 0; i < 3; i++) store.upsert(runSummary({ id: `r${i}`, projectId: p.id, startedAt: 1000 + i }))
    const stats = m.usageStats({ projectId: p.id, limit: 2 })
    expect(stats.runs.map((r) => r.runId)).toEqual(['r2', 'r1'])
    expect(stats.truncated).toBe(true)
    expect(m.usageStats({ projectId: p.id }).truncated).toBeUndefined()
  })

  it('reports an unpriced model as unknown with a legacy cost of 0', async () => {
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    const a = agentWith()
    setModelTokens(a, 'mock-unpriced', tok(100, 50))
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    const s = m.summaryOf(run.id)!
    expect(s.totalCostUsd).toBe(0)
    expect(s.usage).toMatchObject({ costUsd: null, costSource: 'unknown' })
    expect(m.get(run.id)!.agents.root!.costUsd).toBe(0)
  })

  it('uses the provider total from run.cost and keeps it as the continuation base', async () => {
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    const a = agentWith()
    setModelTokens(a, 'claude-sonnet-4-5', tok(10), 0.75)
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    ctxs[0]!.emit({ type: 'run.cost', runId: run.id, totalCostUsd: 1.25 })
    expect(m.summaryOf(run.id)).toMatchObject({ totalCostUsd: 1.25 })
    expect(m.summaryOf(run.id)!.usage).toMatchObject({ costSource: 'provider', costUsd: 1.25, providerCostUsd: 1.25 })
    ctxs[0]!.emit({ type: 'run.status', runId: run.id, status: 'finished', sessionId: 's1' })
    await m.continueRun(p, run.id, 'more')
    expect(ctxs[1]!.resumeBaseCostUsd).toBe(1.25)
    // an older record without usage falls back to totalCostUsd
    const legacy = runSummary({ id: 'old', projectId: p.id, status: 'finished', sessionId: 's9', totalCostUsd: 0.4 })
    ;(m as unknown as { store: RunStore }).store.upsert(legacy)
    await m.continueRun(p, 'old', 'again')
    expect(ctxs[2]!.resumeBaseCostUsd).toBe(0.4)
  })

  it('never subtracts a computed cost from the next provider total', async () => {
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    const a = agentWith()
    setModelTokens(a, 'claude-sonnet-4-5', tok(1_000_000)) // computed from the table, no provider cost
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    expect(m.summaryOf(run.id)!.totalCostUsd).toBeCloseTo(3, 9)
    ctxs[0]!.emit({ type: 'run.status', runId: run.id, status: 'finished', sessionId: 's1' })
    await m.continueRun(p, run.id, 'more')
    expect(ctxs[1]!.resumeBaseCostUsd).toBe(0)
  })

  it('applies a saved override to the next usage update of a live run', async () => {
    const prices: ModelPriceOverride[] = []
    const { m, p, ctxs } = setup({ appSettings: () => ({ ...defaultSettingsLite(), modelPrices: prices }) })
    const run = await m.start({ project: p, prompt: 'go' })
    const a = agentWith()
    setModelTokens(a, 'claude-sonnet-4-5', tok(1_000_000))
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    expect(m.get(run.id)!.agents.root!.usage!.costUsd).toBeCloseTo(3, 9)
    prices.push({ model: 'claude-sonnet-4-5', price: { inputPerToken: 1e-4, outputPerToken: 1e-4 } })
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    expect(m.get(run.id)!.agents.root!.usage!.costUsd).toBeCloseTo(100, 9)
    expect(m.get(run.id)!.agents.root!.usage!.models[0]!.priceSource).toBe('override')
  })

  it('prices an unknown model from community prices, and not when the setting is off', async () => {
    let off = false
    const community = { 'zeta-9': { inputPerToken: 1e-5, outputPerToken: 1e-5 } }
    const { m, p, ctxs } = setup({
      appSettings: () => ({ ...defaultSettingsLite(), communityPrices: !off }),
      communityPrices: () => community
    })
    const run = await m.start({ project: p, prompt: 'go' })
    const a = agentWith()
    setModelTokens(a, 'zeta-9', tok(1_000_000))
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    expect(m.get(run.id)!.agents.root!.usage!.costUsd).toBeCloseTo(10, 9)
    expect(m.get(run.id)!.agents.root!.usage!.models[0]!.priceSource).toBe('community')
    off = true
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    expect(m.get(run.id)!.agents.root!.usage!.models[0]!.priceSource).toBe('unknown')
  })

  it('prices an alias through the connection env (LiteLLM tier remap)', async () => {
    const { m, p, ctxs } = setup({
      resolveConnection: () => ({ connection: 'anthropic', adapter: 'claude', env: { ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-4-5' } })
    })
    const run = await m.start({ project: p, prompt: 'go' })
    const a = agentWith()
    setModelTokens(a, 'opus', tok(1_000_000))
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    expect(m.get(run.id)!.agents.root!.usage!.costUsd).toBeCloseTo(5, 9)
  })

  it('prices two live proxy runs from their own proxy prices', async () => {
    const conns = [
      { connection: 'proxy-aaaa1111', adapter: 'claude' as const, env: {}, pricing: { shared: { inputPerToken: 0.000001, outputPerToken: 0 } } },
      { connection: 'proxy-bbbb2222', adapter: 'claude' as const, env: {}, pricing: { shared: { inputPerToken: 0.000003, outputPerToken: 0 } } }
    ]
    let n = 0
    const { m, p, ctxs } = setup({ resolveConnection: () => conns[n++]! })
    const r1 = await m.start({ project: p, prompt: 'one' })
    const r2 = await m.start({ project: p, prompt: 'two' })
    expect(m.summaryOf(r1.id)!.connection).toBe('proxy-aaaa1111')
    expect(m.summaryOf(r2.id)!.connection).toBe('proxy-bbbb2222')
    for (const [i, id] of [r1.id, r2.id].entries()) {
      const a = agentWith()
      setModelTokens(a, 'shared', tok(1_000_000))
      ctxs[i]!.emit({ type: 'agent.upsert', runId: id, agent: a })
    }
    expect(m.get(r1.id)!.agents.root!.usage!.costUsd).toBeCloseTo(1, 9)
    expect(m.get(r2.id)!.agents.root!.usage!.costUsd).toBeCloseTo(3, 9)
    expect(m.get(r1.id)!.agents.root!.usage!.models[0]).toMatchObject({ priceSource: 'proxy' })
  })

  it('leaves a model unknown, never $0, on a proxy that reported no prices', async () => {
    const { m, p, ctxs } = setup({ resolveConnection: () => ({ connection: 'proxy-cccc3333', adapter: 'claude', env: {} }) })
    const run = await m.start({ project: p, prompt: 'go' })
    const a = agentWith()
    setModelTokens(a, 'house-model-7', tok(100, 50))
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    const s = m.summaryOf(run.id)!
    expect(s.connection).toBe('proxy-cccc3333')
    expect(s.usage).toMatchObject({ costUsd: null, costSource: 'unknown' })
  })

  it('drops a run.usage an adapter sends', async () => {
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    const before = usageEvents().length
    ctxs[0]!.emit({ type: 'run.usage', runId: run.id, usage: m.summaryOf(run.id)!.usage! })
    expect(usageEvents().length).toBe(before)
  })

  it('throttles run.usage to one per second with a trailing event, and publishes the end at once', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    const { m, p, store, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    expect(usageEvents()).toHaveLength(1) // the starting status goes out at once
    const a = agentWith({ result: 'ok' })
    for (let i = 1; i <= 5; i++) {
      setModelTokens(a, 'claude-sonnet-4-5', tok(i * 1000))
      ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    }
    expect(usageEvents()).toHaveLength(1)
    // the summary is current even while the event is held
    expect(m.summaryOf(run.id)!.usage!.tokens.input).toBe(5000)
    vi.advanceTimersByTime(999)
    expect(usageEvents()).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(usageEvents()).toHaveLength(2)
    expect(usageEvents()[1]!.usage.tokens.input).toBe(5000)
    expect(store.get(run.id)!.usage!.tokens.input).toBe(5000)
    vi.advanceTimersByTime(5000)
    expect(usageEvents()).toHaveLength(2) // nothing changed, nothing sent

    setModelTokens(a, 'claude-sonnet-4-5', tok(9000))
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    expect(usageEvents()).toHaveLength(3) // the throttle window has passed: sent at once
    setModelTokens(a, 'claude-sonnet-4-5', tok(9000))
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a }) // held
    vi.advanceTimersByTime(10)
    ctxs[0]!.emit({ type: 'run.status', runId: run.id, status: 'finished' })
    expect(usageEvents()).toHaveLength(4)
    const last = usageEvents().at(-1)!.usage
    expect(last.tokens.input).toBe(9000)
    expect(last.wallMs).toBeGreaterThan(0)
    vi.advanceTimersByTime(5000)
    expect(usageEvents()).toHaveLength(4) // the held timer was cleared
    expect(store.get(run.id)).toMatchObject({ status: 'finished', usage: { tokens: { input: 9000 } } })
  })

  it('flushes held usage when the session finishes', async () => {
    const ctxs: RuntimeContext[] = []
    let end!: () => void
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async () => '',
      start: async (ctx) => {
        ctxs.push(ctx)
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: new Promise<void>((r) => (end = r)) }
      }
    }
    const p = makeProject({ path: join(dir, 'repo') })
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100)
    const run = await m.start({ project: p, prompt: 'go' })
    const a = agentWith()
    setModelTokens(a, 'claude-sonnet-4-5', tok(1))
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    setModelTokens(a, 'claude-sonnet-4-5', tok(2))
    ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: a })
    end()
    await sleep(5)
    expect(usageEvents().at(-1)!.usage.tokens.input).toBe(2)
    expect(store.getRecord(run.id)!.summary.usage!.tokens.input).toBe(2)
    expect(m.liveRunCount()).toBe(0)
  })

  it('times waiting on cards, idle and a usage-limit hold', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(2_000_000)
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    const ctx = ctxs[0]!
    ctx.emit({ type: 'run.status', runId: run.id, status: 'running' })

    // two overlapping cards count once
    void ctx.requestPermission({ agentId: 'root', toolName: 'Bash', input: {}, summary: 'a' })
    vi.advanceTimersByTime(1000)
    void ctx.requestQuestion({ agentId: 'root', question: 'q?', options: [{ label: 'a' }, { label: 'b' }], allowMultiple: false, allowFreeText: false })
    vi.advanceTimersByTime(1000)
    const perm = events.find((e) => e.type === 'permission.request') as Extract<RunEvent, { type: 'permission.request' }>
    m.decide(run.id, perm.request.id, { behavior: 'allow' })
    vi.advanceTimersByTime(1000) // the question is still open
    const q = events.find((e) => e.type === 'question.request') as Extract<RunEvent, { type: 'question.request' }>
    m.answerQuestion(run.id, q.question.id, { selected: ['a'] })
    vi.advanceTimersByTime(4000) // nothing open now
    expect(m.summaryOf(run.id)!.usage).toBeDefined()

    ctx.emit({ type: 'run.status', runId: run.id, status: 'idle' })
    vi.advanceTimersByTime(2500)
    ctx.emit({ type: 'run.status', runId: run.id, status: 'running' })

    ctx.rateLimited?.({})
    vi.advanceTimersByTime(3000)
    await m.send(run.id, 'continue')
    vi.advanceTimersByTime(7000)

    // a card still open at the end is cancelled and stops counting
    void ctx.requestPermission({ agentId: 'root', toolName: 'Bash', input: {}, summary: 'late' })
    vi.advanceTimersByTime(1500)
    ctx.emit({ type: 'run.status', runId: run.id, status: 'finished' })
    vi.advanceTimersByTime(60_000)

    const u = m.summaryOf(run.id)!.usage!
    expect(u.waitingMs).toBe(3000 + 1500)
    expect(u.idleMs).toBe(2500)
    expect(u.limitHoldMs).toBe(3000)
  })

  it('counts nothing for the idle stretch after the last turn, even when the session ends much later', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(2_500_000)
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    const ctx = ctxs[0]!
    ctx.emit({ type: 'run.status', runId: run.id, status: 'running' })
    vi.advanceTimersByTime(4000)
    ctx.emit({ type: 'run.status', runId: run.id, status: 'idle' })
    // Live and idle: the open stretch is already left out.
    vi.advanceTimersByTime(3_600_000)
    expect(m.usageStats({ projectId: p.id, kinds: ['work'] }).runs[0]!.usage).toMatchObject({ idleMs: 0, trailingIdleMs: 3_600_000 })
    ctx.emit({ type: 'run.status', runId: run.id, status: 'stopping' })
    vi.advanceTimersByTime(500)
    ctx.emit({ type: 'run.status', runId: run.id, status: 'finished' })
    vi.advanceTimersByTime(60_000)

    const u = m.summaryOf(run.id)!.usage!
    expect(u.idleMs).toBe(0)
    expect(u.trailingIdleMs).toBe(3_600_000)
    expect(u.wallMs).toBeLessThan(10_000)
    // Statuses and the end time are untouched.
    expect(m.summaryOf(run.id)).toMatchObject({ status: 'finished' })
    expect(m.summaryOf(run.id)!.endedAt! - m.summaryOf(run.id)!.startedAt).toBeGreaterThan(3_600_000)
  })

  it('counts an idle stretch the user ended by sending, and only the last one is trailing', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(2_600_000)
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    const ctx = ctxs[0]!
    ctx.emit({ type: 'run.status', runId: run.id, status: 'running' })
    vi.advanceTimersByTime(1000)
    ctx.emit({ type: 'run.status', runId: run.id, status: 'idle' })
    vi.advanceTimersByTime(20_000)
    ctx.emit({ type: 'run.status', runId: run.id, status: 'running' })
    vi.advanceTimersByTime(3000)
    ctx.emit({ type: 'run.status', runId: run.id, status: 'idle' })
    vi.advanceTimersByTime(500_000)
    ctx.emit({ type: 'run.status', runId: run.id, status: 'finished' })
    vi.advanceTimersByTime(1000)

    const u = m.summaryOf(run.id)!.usage!
    expect(u.idleMs).toBe(20_000)
    expect(u.trailingIdleMs).toBe(500_000)
    expect(u.wallMs).toBe(24_000)
  })

  it('a paused run that resumes turns its formerly trailing stretch back into idle time', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(2_700_000)
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    const ctx = ctxs[0]!
    ctx.emit({ type: 'run.status', runId: run.id, status: 'running' })
    ctx.emit({ type: 'run.status', runId: run.id, status: 'idle' })
    vi.advanceTimersByTime(10_000)
    ctx.emit({ type: 'run.status', runId: run.id, status: 'paused', autoResume: false })
    expect(m.summaryOf(run.id)!.usage).toMatchObject({ idleMs: 0, trailingIdleMs: 10_000, wallMs: 0 })
    vi.advanceTimersByTime(5000)
    ctx.emit({ type: 'run.status', runId: run.id, status: 'running' })
    vi.advanceTimersByTime(1000)
    ctx.emit({ type: 'run.status', runId: run.id, status: 'finished' })
    const u = m.summaryOf(run.id)!.usage!
    expect(u.idleMs).toBe(10_000)
    expect(u.trailingIdleMs).toBe(0)
  })

  it('closes an open usage-limit hold when the run ends', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(3_000_000)
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    ctxs[0]!.rateLimited?.({})
    vi.advanceTimersByTime(2000)
    ctxs[0]!.emit({ type: 'run.status', runId: run.id, status: 'finished' }) // becomes paused: the session ended on a limit
    vi.advanceTimersByTime(10_000)
    expect(m.summaryOf(run.id)).toMatchObject({ status: 'paused' })
    expect(m.summaryOf(run.id)!.usage!.limitHoldMs).toBe(2000)
  })

  it('counts the plan nudges', async () => {
    const { m, p, ctxs } = setup()
    const run = await m.start({ project: p, prompt: 'go' })
    ctxs[0]!.emit({ type: 'plan.updated', runId: run.id, plan: { goal: 'g', steps: [], status: 'active', autoContinues: 3, updatedAt: 1 } })
    expect(m.summaryOf(run.id)!.usage!.nudges).toBe(3)
  })

  it('normalizes a stored record saved before usage tracking on get', () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p)
    store.upsert(runSummary({ id: 'old', projectId: p.id, status: 'finished', totalCostUsd: 0.2 }))
    store.saveRecord({
      summary: runSummary({ id: 'old', projectId: p.id, status: 'finished', totalCostUsd: 0.2 }),
      agents: { root: agentWith({ inputTokens: 500, outputTokens: 50, costUsd: 0.2 }) },
      transcript: [],
      logs: []
    })
    const rec = m.get('old')!
    expect(rec.agents.root!.usage).toMatchObject({ legacy: true, costUsd: 0.2 })
    expect(rec.summary.usage).toMatchObject({ legacy: true, providerCostUsd: 0.2, costUsd: 0.2 })
    expect(store.get('old')!.usage).toBeUndefined() // get() does not write back
  })
})

describe('RunManager.usageStats', () => {
  const tok = (input = 0): TokenUsage => ({ input, output: 0, cacheRead: 0, cacheWrite: 0 })

  it('builds stats over legacy and current runs, writing legacy usage back once', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p, {}, {})
    const day = (d: number): number => new Date(2026, 9, d, 12).getTime()
    const legacyAgent: AgentInstance = { id: 'root', roleId: null, roleSlug: 'lead', name: 'Lead', parentId: null, spawnToolUseId: null, state: 'done', activity: '', inputTokens: 1000, outputTokens: 100, costUsd: 0.5, startedAt: day(1), result: 'x' }
    store.upsert(runSummary({ id: 'l1', projectId: p.id, status: 'finished', startedAt: day(1), totalCostUsd: 0.5 }))
    store.saveRecord({ summary: runSummary({ id: 'l1', projectId: p.id, status: 'finished', startedAt: day(1), totalCostUsd: 0.5 }), agents: { root: legacyAgent }, transcript: [], logs: [] })
    // no record on disk at all
    store.upsert(runSummary({ id: 'l2', projectId: p.id, status: 'finished', startedAt: day(2), totalCostUsd: 0.25 }))
    // a current run
    store.upsert(runSummary({ id: 'c1', projectId: p.id, status: 'finished', startedAt: day(2) + 1000, totalCostUsd: 1, usage: { ...computeEmpty(), tokens: tok(7), costUsd: 1, costSource: 'computed' } }))
    // other kind and other project
    store.upsert(runSummary({ id: 's1', projectId: p.id, kind: 'setup', status: 'finished', startedAt: day(3) }))
    store.upsert(runSummary({ id: 'x1', projectId: 'other', status: 'finished', startedAt: day(3) }))

    const stats = m.usageStats({ projectId: p.id })
    expect(stats.runs.map((r) => r.runId)).toEqual(['c1', 'l2', 'l1'])
    const l1 = stats.runs.find((r) => r.runId === 'l1')!.usage
    expect(l1).toMatchObject({ legacy: true, costUsd: 0.5, agents: 1 })
    expect(l1.tokens.input).toBe(1000)
    expect(stats.runs.find((r) => r.runId === 'l2')!.usage).toMatchObject({ legacy: true, costUsd: 0.25, agents: 0 })
    expect(stats.trend.map((t) => t.bucket)).toEqual(['2026-10-01', '2026-10-02'])
    expect(stats.totals.costUsd).toBeCloseTo(1.75, 9)

    // written back to the index once
    expect(store.get('l1')!.usage).toMatchObject({ legacy: true })
    expect(store.get('l2')!.usage).toMatchObject({ legacy: true })
    const stamp = store.get('l1')!.usage!.updatedAt
    await sleep(3)
    m.usageStats({ projectId: p.id })
    expect(store.get('l1')!.usage!.updatedAt).toBe(stamp)

    expect(m.usageStats({ projectId: p.id, kinds: ['setup'] }).runs.map((r) => r.runId)).toEqual(['s1'])
    // a bad query is sanitized instead of throwing
    const odd = m.usageStats({ projectId: p.id, since: Number.NaN, until: 'x' as never, kinds: ['bogus'] as never, bucket: 'month' as never })
    expect(odd.runs).toHaveLength(3)
  })

  it('includes a live run with fresh usage', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, adapter } = manager(p, { delayMs: 50 })
    void adapter
    const run = await m.start({ project: p, prompt: 'live' })
    const stats = m.usageStats({ projectId: p.id })
    expect(stats.runs.map((r) => r.runId)).toContain(run.id)
    await m.stop(run.id)
  })

  it('usageOverview covers every project, normalizes legacy runs once and includes live runs', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p, { delayMs: 50 })
    const day = (d: number): number => new Date(2026, 9, d, 12).getTime()
    store.upsert(runSummary({ id: 'l1', projectId: p.id, status: 'finished', startedAt: day(1), totalCostUsd: 0.5 }))
    store.upsert(runSummary({ id: 'q1', projectId: 'quick', status: 'finished', startedAt: day(2), usage: { ...computeEmpty(), tokens: tok(7), costUsd: null, costSource: 'unknown' } }))
    store.upsert(runSummary({ id: 'g1', projectId: 'gone', kind: 'setup', status: 'finished', startedAt: day(3), usage: { ...computeEmpty(), costUsd: 2, costSource: 'computed', tokens: tok(1) } }))
    const names: UsageOverviewNames = {
      project: (id) => (id === p.id ? { name: p.name, kind: 'code' } : id === 'quick' ? { name: 'Chat', kind: 'assistant' } : null),
      connection: (id) => id
    }
    const live = await m.start({ project: p, prompt: 'live' })

    const o = m.usageOverview(undefined, names)
    expect(o.runs.map((r) => r.runId)).toEqual([live.id, 'g1', 'q1', 'l1'])
    expect(o.runs.find((r) => r.runId === 'g1')).toMatchObject({ projectRemoved: true, projectName: 'Removed project' })
    expect(o.projects.map((x) => x.projectId).sort()).toEqual(['gone', p.id, 'quick'].sort())
    expect(o.projects.find((x) => x.projectId === 'quick')).toMatchObject({ costUsd: null, costSource: 'unknown' })
    expect(store.get('l1')!.usage).toMatchObject({ legacy: true, costUsd: 0.5 })

    expect(m.usageOverview({ projectIds: ['quick'] }, names).runs.map((r) => r.runId)).toEqual(['q1'])
    expect(m.usageOverview({ kinds: ['setup'] }, names).runs.map((r) => r.runId)).toEqual(['g1'])
    expect(() => m.usageOverview({ projectIds: ['a/b'] }, names)).toThrow('Invalid project ids')
    expect(() => m.usageOverview({ range: { month: 'x' } }, names)).toThrow('Invalid month')

    const csv = m.usageOverviewCsv({ limit: 1 }, names)
    expect(csv.split('\r\n')).toHaveLength(5)
    expect(m.usageOverviewCsv(null, names).split('\r\n')).toHaveLength(5)
    expect(() => m.usageOverviewCsv('x', names)).toThrow('Invalid usage query')
    await m.stop(live.id)
  })
})

function computeEmpty() {
  return { tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, costSource: 'none' as const, models: [], roles: [], wallMs: 0, turns: 0, toolCalls: 0, retries: 0, agents: 0, agentsWithoutResult: 0, noResultTokens: 0, nudges: 0, waitingMs: 0, limitHoldMs: 0, idleMs: 0, updatedAt: 0 }
}

function defaultSettingsLite() {
  return { setupModel: 'opus', mcpAssistModel: 'opus', connections: defaultConnections({ kind: 'subscription' }) }
}

/** A proxy connection record for the settings the manager reads (example.com hosts only). */
function proxyRecord(id: string, name: string, tierModels: ProxyConnection['tierModels'] = {}, kind: ProxyConnection['kind'] = 'litellm'): ProxyConnection {
  return { id, name, kind, enabled: true, tierModels, anthropicBaseUrl: `https://${id}.proxy.example.com`, hasApiKey: true }
}

describe('RunManager with the mock adapter', () => {
  it('names reports by handle and turns agent messages into events and transcript lines', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p, {
      work: [
        { type: 'spawn', id: 'e1', role: 'engineer', description: 'Build the API' },
        { type: 'spawn', id: 'e2', role: 'engineer', description: 'Build the client' },
        { type: 'message', from: 'e1', to: 'engineer-2', text: 'The API lives in src/api.ts' },
        { type: 'message', from: 'e2', to: 'lead', text: 'Got it' },
        { type: 'finish', id: 'e1', result: 'ok' },
        { type: 'finish', id: 'e2', result: 'ok' }
      ]
    })
    const run = await m.start({ project: p, prompt: 'Build it' })
    await waitFor(isType('run.status', (e) => e.status === 'idle'))
    const handles = events.filter(isType('agent.upsert')).map((e) => [e.agent.id, e.agent.handle])
    expect(handles).toContainEqual(['e1', 'engineer-1'])
    expect(handles).toContainEqual(['e2', 'engineer-2'])
    const messages = events.filter(isType('agent.message'))
    expect(messages.map((e) => [e.from, e.to, e.toHandle, e.text])).toEqual([
      ['e1', 'e2', 'engineer-2', 'The API lives in src/api.ts'],
      ['e2', 'root', 'lead', 'Got it']
    ])
    const record = m.get(run.id)!
    expect(record.transcript.some((t) => t.agentId === 'e1' && t.block.kind === 'system' && t.block.text === '→ engineer-2: The API lives in src/api.ts')).toBe(true)
    await m.stop(run.id)
  })

  it('runs a scripted work session end to end', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p)
    const run = await m.start({ project: p, prompt: 'Change x' })

    const req = await waitFor(isType('permission.request'))
    expect(req.request.toolName).toBe('Edit')
    expect(req.request.agentId).toBe('mock-report-1')
    expect(req.request.summary).toBe('Editing example.ts')
    // Edit tools never get a whole-tool rule (UX H4): the card offers auto-accept edits instead.
    expect(req.request.ruleLabels).toEqual(['Auto-accept file edits in this project'])
    m.decide(run.id, req.request.id, { behavior: 'allow' })

    await waitFor(isType('run.status', (e) => e.status === 'idle'))
    const types = events.map((e) => e.type)
    expect(types[0]).toBe('run.status')
    expect(events.find(isType('run.status', (e) => e.status === 'running'))?.sessionId).toBe(`mock-${run.id}`)
    expect(types.indexOf('permission.resolved')).toBeGreaterThan(types.indexOf('permission.request'))
    expect(types.lastIndexOf('run.cost')).toBeLessThan(types.lastIndexOf('run.status'))

    const transcript = events.filter(isType('transcript')).map((e) => e.entry)
    expect(transcript[0]).toMatchObject({ agentId: 'root', block: { kind: 'user', text: 'Change x' } })
    const spawn = transcript.find((t) => t.block.kind === 'tool_use' && t.block.name === 'Agent')
    expect(spawn?.agentId).toBe('root')
    expect(transcript.some((t) => t.agentId === 'mock-report-1' && t.block.kind === 'tool_result' && t.block.content === 'File updated.')).toBe(true)

    const report = events.filter(isType('agent.upsert', (e) => e.agent.id === 'mock-report-1')).map((e) => e.agent)
    expect(report[0]).toMatchObject({ parentId: 'root', roleSlug: 'engineer', name: 'Engineer' })
    expect(report.at(-1)).toMatchObject({ state: 'done', activity: 'Reported back', spawnToolUseId: spawn?.block.kind === 'tool_use' ? spawn.block.id : '' })
    expect(report.some((a) => a.state === 'waiting')).toBe(true)

    expect(m.summary(run.id)?.status).toBe('idle')
    expect(m.summary(run.id)?.totalCostUsd).toBeGreaterThan(0)

    // Follow-up message, then stop.
    const before = events.length
    await m.send(run.id, 'thanks')
    await waitFor(isType('run.status', (e) => e.status === 'idle'), before)
    expect(events.slice(before).some((e) => e.type === 'transcript' && e.entry.block.kind === 'text' && e.entry.block.text === 'Mock reply to: thanks')).toBe(true)

    await m.stop(run.id)
    await waitFor(isType('run.status', (e) => e.status === 'finished'))
    await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    const record = m.get(run.id)
    expect(record?.summary.status).toBe('finished')
    expect(Object.values(record?.agents ?? {}).every((a) => a.state === 'done')).toBe(true)
    expect(record?.transcript.length).toBe(events.filter((e) => e.type === 'transcript').length)
  })

  describe('permission rule requests', () => {
    const script = (command: string): MockScript => ({
      work: [
        { type: 'harness', name: 'request_permission_rules', args: { rules: ['Bash(gh:*)', 'Bash(git push:*)'], reason: 'Publish the repo' } },
        { type: 'tool', name: 'Bash', input: { command }, ask: true, result: 'published' }
      ]
    })

    it('a grant for the run lets the retried call through without a card and stays out of the settings file', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m } = manager(p, script('gh repo create a/b --public && git push -u origin main'))
      const run = await m.start({ project: p, prompt: 'Publish' })
      const req = await waitFor(isType('rules.request'))
      expect(req.request).toMatchObject({ agentId: 'root', rules: ['Bash(gh:*)', 'Bash(git push:*)'], reason: 'Publish the repo', flagged: ['Bash(gh:*)', 'Bash(git push:*)'] })
      m.decideRules(run.id, req.request.id, { behavior: 'grant', scope: 'run' })
      await waitFor(isType('rules.resolved'))
      await waitFor(isType('run.status', (e) => e.status === 'idle'))
      const blocks = events.filter(isType('transcript')).map((e) => e.entry.block)
      expect(blocks.find((b) => b.kind === 'tool_result' && /GRANTED \(this run only\)/.test(String(b.content)))).toBeTruthy()
      expect(blocks.find((b) => b.kind === 'tool_result' && b.content === 'published')).toBeTruthy()
      expect(events.some((e) => e.type === 'permission.request')).toBe(false)
      expect(existsSync(join(p.path, '.claude', 'settings.local.json'))).toBe(false)
      expect(events.some((e) => e.type === 'log' && /Allowed Bash\(gh:\*\), Bash\(git push:\*\) for this run/.test(e.message))).toBe(true)
      await m.stop(run.id)
    })

    it('a project grant saves the rules to .claude/settings.local.json', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m } = manager(p, script('gh repo view'))
      const run = await m.start({ project: p, prompt: 'Publish' })
      const req = await waitFor(isType('rules.request'))
      m.decideRules(run.id, req.request.id, { behavior: 'grant', scope: 'project' })
      await waitFor(isType('run.status', (e) => e.status === 'idle'))
      // Bash(gh:*) covers every gh verb: like permissions:add, it is never saved for the project (reviewer-4 M-2).
      // Bash(git push:*) is destructive (allowRuleRefusal), so nothing here is saved.
      expect(existsSync(join(p.path, '.claude', 'settings.local.json'))).toBe(false)
      expect(events.some((e) => e.type === 'log' && e.level === 'warn' && /Not saved for the project: "Bash\(gh:\*\)" would allow far more than one command.*It applies to this run only/.test(e.message))).toBe(true)
      expect(events.some((e) => e.type === 'log' && /Kept to this run, not saved for the project.*Bash\(git push:\*\)/.test(e.message))).toBe(true)
      expect(events.find(isType('rules.resolved'))?.decision).toMatchObject({ behavior: 'grant', scope: 'run' })
      await m.stop(run.id)
    })

    const rulesScript = (rules: string[], command: string): MockScript => ({
      work: [
        { type: 'harness', name: 'request_permission_rules', args: { rules, reason: 'Publish the repo' } },
        { type: 'tool', name: 'Bash', input: { command }, ask: true, result: 'published' }
      ]
    })

    it('a project answer for a destructive rule alone writes nothing, resolves run, logs run-only and still allows it in the run', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m } = manager(p, rulesScript(['Bash(git push origin dev)'], 'git push origin dev'))
      const run = await m.start({ project: p, prompt: 'Publish' })
      const req = await waitFor(isType('rules.request'))
      m.decideRules(run.id, req.request.id, { behavior: 'grant', scope: 'project' })
      await waitFor(isType('run.status', (e) => e.status === 'idle'))
      expect(existsSync(join(p.path, '.claude', 'settings.local.json'))).toBe(false)
      expect(events.find(isType('rules.resolved'))?.decision).toMatchObject({ behavior: 'grant', scope: 'run' })
      expect(events.some((e) => e.type === 'log' && e.level === 'warn' && /Kept to this run.*Bash\(git push origin dev\)/.test(e.message))).toBe(true)
      expect(events.some((e) => e.type === 'log' && /Allowed Bash\(git push origin dev\) for this run/.test(e.message))).toBe(true)
      // Still in force for the run: the retried call ran without a permission card.
      expect(events.some((e) => e.type === 'permission.request')).toBe(false)
      expect(events.filter(isType('transcript')).some((e) => e.entry.block.kind === 'tool_result' && e.entry.block.content === 'published')).toBe(true)
      await m.stop(run.id)
    })

    it('a mixed project answer saves only the safe rule and names the run-only one', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m } = manager(p, rulesScript(['Bash(gh repo view:*)', 'Bash(git push origin dev)'], 'git push origin dev'))
      const run = await m.start({ project: p, prompt: 'Publish' })
      const req = await waitFor(isType('rules.request'))
      m.decideRules(run.id, req.request.id, { behavior: 'grant', scope: 'project' })
      await waitFor(isType('run.status', (e) => e.status === 'idle'))
      const saved = JSON.parse(readFileSync(join(p.path, '.claude', 'settings.local.json'), 'utf8')) as { permissions: { allow: string[] } }
      expect(saved.permissions.allow).toEqual(['Bash(gh repo view:*)'])
      expect(events.find(isType('rules.resolved'))?.decision).toMatchObject({ behavior: 'grant', scope: 'project' })
      expect(events.some((e) => e.type === 'log' && e.level === 'warn' && /Kept to this run.*Bash\(git push origin dev\)/.test(e.message))).toBe(true)
      expect(events.some((e) => e.type === 'permission.request')).toBe(false)
      await m.stop(run.id)
    })

    it('a safe project set is saved and resolves project, with no run-only warning', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m } = manager(p, rulesScript(['Bash(gh repo view:*)'], 'gh repo view'))
      const run = await m.start({ project: p, prompt: 'Publish' })
      const req = await waitFor(isType('rules.request'))
      m.decideRules(run.id, req.request.id, { behavior: 'grant', scope: 'project' })
      await waitFor(isType('run.status', (e) => e.status === 'idle'))
      const saved = JSON.parse(readFileSync(join(p.path, '.claude', 'settings.local.json'), 'utf8')) as { permissions: { allow: string[] } }
      expect(saved.permissions.allow).toEqual(['Bash(gh repo view:*)'])
      expect(events.find(isType('rules.resolved'))?.decision).toMatchObject({ behavior: 'grant', scope: 'project' })
      expect(events.some((e) => e.type === 'log' && /Kept to this run/.test(e.message))).toBe(false)
      expect(events.filter(isType('transcript')).some((e) => e.entry.block.kind === 'tool_result' && /GRANTED \(saved for this project\)/.test(String(e.entry.block.content)))).toBe(true)
      await m.stop(run.id)
    })

    it('a project grant keeps a blanket Edit rule out of the settings file and warns', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const blanket: MockScript = {
        work: [
          { type: 'harness', name: 'request_permission_rules', args: { rules: ['Edit', 'Bash(gh repo view:*)'], reason: 'Edit elsewhere' } },
          { type: 'tool', name: 'Bash', input: { command: 'gh repo view' }, ask: true, result: 'ok' }
        ]
      }
      const { m } = manager(p, blanket)
      const run = await m.start({ project: p, prompt: 'Go' })
      const req = await waitFor(isType('rules.request'))
      m.decideRules(run.id, req.request.id, { behavior: 'grant', scope: 'project' })
      await waitFor(isType('run.status', (e) => e.status === 'idle'))
      const saved = JSON.parse(readFileSync(join(p.path, '.claude', 'settings.local.json'), 'utf8')) as { permissions: { allow: string[] } }
      expect(saved.permissions.allow).toEqual(['Bash(gh repo view:*)'])
      expect(events.some((e) => e.type === 'log' && e.level === 'warn' && /Not saved for the project \(too broad\): Edit/.test(e.message))).toBe(true)
      await m.stop(run.id)
    })

    it('a denial reaches the agent with the note, and the next call still asks', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m } = manager(p, script('gh repo view'))
      const run = await m.start({ project: p, prompt: 'Publish' })
      const req = await waitFor(isType('rules.request'))
      m.decideRules(run.id, req.request.id, { behavior: 'deny', message: 'Keep it private' })
      const perm = await waitFor(isType('permission.request'))
      expect(perm.request.toolName).toBe('Bash')
      expect(events.filter(isType('transcript')).some((e) => e.entry.block.kind === 'tool_result' && /^DENIED: Keep it private\./.test(String(e.entry.block.content)))).toBe(true)
      await m.stop(run.id)
      await waitFor(isType('run.status', (e) => e.status === 'finished'))
    })

    it('stopping the run denies an open request', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m } = manager(p, script('gh repo view'))
      const run = await m.start({ project: p, prompt: 'Publish' })
      const req = await waitFor(isType('rules.request'))
      await m.stop(run.id)
      const resolved = await waitFor(isType('rules.resolved'))
      expect(resolved).toMatchObject({ requestId: req.request.id, decision: { behavior: 'deny', message: 'Run ended' }, cancelled: true })
      expect(events.filter(isType('rules.resolved'))).toHaveLength(1)
    })
  })

  it('reports a denied permission to the model as an error result', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p)
    const run = await m.start({ project: p, prompt: 'Change x' })
    const req = await waitFor(isType('permission.request'))
    m.decide(run.id, req.request.id, { behavior: 'deny', message: 'Not now' })
    await waitFor(isType('run.status', (e) => e.status === 'idle'))
    const result = events
      .filter(isType('transcript'))
      .map((e) => e.entry.block)
      .find((b) => b.kind === 'tool_result' && b.isError)
    expect(result).toMatchObject({ content: 'Not now' })
    await m.stop(run.id)
  })

  it.each([
    [{ behavior: 'allow', scope: 'project' }, true],
    [{ behavior: 'allow', scope: 'session' }, false],
    [{ behavior: 'allow', scope: 'once' }, false],
    [{ behavior: 'allow' }, false],
    [{ behavior: 'deny', message: 'No' }, false]
  ] as const)('permission.resolved for %j carries savedToProject only for a project allow', async (decision, saved) => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p)
    const run = await m.start({ project: p, prompt: 'Change x' })
    const req = await waitFor(isType('permission.request'))
    m.decide(run.id, req.request.id, decision as never)
    const resolved = await waitFor(isType('permission.resolved'))
    expect(resolved).toEqual({ type: 'permission.resolved', runId: run.id, requestId: req.request.id, ...(saved ? { savedToProject: true } : {}), ...(decision.behavior === 'allow' && 'scope' in decision ? { scope: decision.scope } : {}) })
    expect('savedToProject' in resolved).toBe(saved)
    await m.stop(run.id)
  })

  it('stopping while a permission is pending ends the run and denies the request', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p)
    const run = await m.start({ project: p, prompt: 'Change x' })
    const req = await waitFor(isType('permission.request'))
    await m.stop(run.id)
    const finished = await waitFor(isType('run.status', (e) => e.status === 'finished'))
    expect(events.some((e) => e.type === 'run.status' && e.status === 'stopping')).toBe(true)
    // The card is cancelled before the terminal status goes out, exactly once.
    const resolved = events.filter(isType('permission.resolved'))
    expect(resolved).toEqual([{ type: 'permission.resolved', runId: run.id, requestId: req.request.id, cancelled: true }])
    expect(events.indexOf(resolved[0])).toBeLessThan(events.indexOf(finished))
    // No node keeps saying "Waiting for you" / "Needs approval" once the session ended.
    await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    const agents = Object.values(m.get(run.id)?.agents ?? {})
    expect(agents.find((a) => a.id === 'root')).toMatchObject({ state: 'done', activity: 'Stopped' })
    expect(agents.find((a) => a.id === 'mock-report-1')).toMatchObject({ state: 'done', activity: 'Stopped' })
    const lastRoot = events.filter(isType('agent.upsert', (e) => e.agent.id === 'root')).at(-1)
    expect(lastRoot?.agent.activity).toBe('Stopped')
  })

  it('applies setup proposals through the SetupService and completes setup', async () => {
    const p = makeProject({ path: join(dir, 'repo'), setup: { kind: 'existing', state: 'in_progress' } })
    const { m, setup } = manager(p)
    const run = await m.start({ project: p, prompt: 'Set it up', kind: 'setup', hiddenContext: 'profile' })

    const root = await waitFor(isType('agent.upsert', (e) => e.agent.id === 'root'))
    expect(root.agent.roleSlug).toBe('architect')

    const perm = await waitFor(isType('permission.request'))
    expect(perm.request.toolName).toBe('Bash')
    expect(perm.request.ruleLabels).toEqual(['Bash(git status:*)'])
    m.decide(run.id, perm.request.id, { behavior: 'allow', scope: 'session' })

    // Ask for changes on the first architecture proposal; the mock proposes again.
    const first = await waitFor(isType('proposal.request'))
    expect(first.proposal.kind).toBe('architecture')
    m.decideProposal(run.id, first.proposal.id, { behavior: 'revise', feedback: 'More detail' })
    let seen = events.length
    for (const kind of ['architecture', 'orgChart', 'settings'] as const) {
      const next = await waitFor(isType('proposal.request', (e) => e.proposal.id !== first.proposal.id), seen)
      expect(next.proposal.kind).toBe(kind)
      seen = events.indexOf(next) + 1
      m.decideProposal(run.id, next.proposal.id, { behavior: 'approve' })
    }
    await waitFor(isType('run.status', (e) => e.status === 'idle'))

    expect(setup.applied.map((x) => x.kind)).toEqual(['architecture', 'orgChart', 'settings'])
    const chart = setup.applied[1]
    expect(chart.kind === 'orgChart' && chart.payload.roles.map((r) => r.slug)).toEqual(['lead', 'engineer'])
    expect(setup.completed).toEqual(['Mock setup finished: architecture, org chart and settings were approved.'])
    expect(events.filter((e) => e.type === 'project.updated')).toHaveLength(4)

    const results = events
      .filter(isType('transcript'))
      .map((e) => e.entry.block)
      .flatMap((b) => (b.kind === 'tool_result' ? [b.content] : []))
    expect(results.filter((t) => t.startsWith('REVISE. The user asked for changes:\nMore detail'))).toHaveLength(1)
    expect(results.filter((t) => t.startsWith('APPROVED.'))).toHaveLength(3)
    expect(results).toContain('Setup is marked complete. Give the user a brief closing message.')
    expect(events.find(isType('agent.upsert', (e) => e.agent.activity === 'Proposing the org chart…'))?.agent.state).toBe('waiting')

    await m.stop(run.id)
    await waitFor(isType('run.status', (e) => e.status === 'finished'))
  })

  it('surfaces a proposal the SetupService cannot apply as REVISE', async () => {
    const p = makeProject({ path: join(dir, 'repo'), setup: { kind: 'existing', state: 'in_progress' } })
    const script: MockScript = {
      setup: [{ type: 'harness', name: 'propose_settings', args: { title: 'S', rationale: 'r', brief: 'b' }, retryOnRevise: false }]
    }
    const { m, setup } = manager(p, script)
    setup.raw.applyProposal.mockImplementation(() => {
      throw new Error('disk full')
    })
    const run = await m.start({ project: p, prompt: 'Set it up', kind: 'setup' })
    const req = await waitFor(isType('proposal.request'))
    m.decideProposal(run.id, req.proposal.id, { behavior: 'approve' })
    await waitFor(isType('run.status', (e) => e.status === 'idle'))
    const result = events
      .filter(isType('transcript'))
      .map((e) => e.entry.block)
      .find((b) => b.kind === 'tool_result')
    expect(result).toMatchObject({ content: 'REVISE. The user asked for changes:\nThe harness could not apply this proposal: disk full' })
    expect(events.some((e) => e.type === 'log' && e.level === 'error' && e.message.includes('disk full'))).toBe(true)
    await m.stop(run.id)
  })

  it('refuses a provider with no registered adapter', async () => {
    const p = makeProject({ path: join(dir, 'repo'), provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' } } })
    const { m } = manager(p)
    expect(() => m.adapterFor(p)).toThrow('No runtime adapter for provider "claude"')
  })

  describe('unattended execution', () => {
    const fast: RunManagerOptions = { continuationDelayMs: 5 }

    it.each([undefined, 'single'] as const)('continues unfinished work through completion (team %s)', async (team) => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, adapter } = manager(
        p,
        {
          work: [
            { type: 'plan', goal: 'Ship it', steps: ['Build', 'Verify'] },
            { type: 'planUpdate', steps: [{ id: 'p1', status: 'done' }] },
            { type: 'text', text: 'Step 1 is done. Shall I continue?' }
          ],
          continue: [[{ type: 'planUpdate', steps: [{ id: 'p2', status: 'done' }] }, { type: 'planComplete', summary: 'Built and verified' }]]
        },
        fast
      )
      const run = await m.start({ project: p, prompt: 'Ship it', team })
      const done = await waitFor(isType('plan.updated', (e) => e.plan.status === 'done'))
      expect(done.plan.autoContinues).toBe(1)
      await waitFor(isType('run.status', (e) => e.status === 'idle'), events.indexOf(done))
      await sleep(60)
      const session = adapter.sessions[0]
      expect(session.harnessMessages).toHaveLength(1)
      expect(session.harnessMessages[0]).toBe(
        'Harness: plan 1 of 2 done. Remaining: p2 Verify. Continue with the next step; mark steps with update_plan as you go. ' +
          "When all are done, run the project's verification (build/tests) and call complete_plan. " +
          'Stop only for a real decision: ask_user, or mark_blocked with the reason.'
      )
      expect(
        events.some(
          (e) =>
            e.type === 'transcript' && e.entry.source === 'harness' && e.entry.block.kind === 'system' &&
            e.entry.block.detail === session.harnessMessages[0] && e.entry.block.text === 'Continuing: 1 of 2 steps done, next "Verify".'
        )
      ).toBe(true)
      expect(events.some((e) => e.type === 'agent.upsert' && e.agent.id === 'root' && e.agent.activity === 'Continuing: Verify')).toBe(true)
      expect(m.get(run.id)?.plan).toMatchObject({ status: 'done', summary: 'Built and verified', autoContinues: 1 })
      expect(events.some((e) => e.type === 'log' && e.message === 'Plan set: Ship it (2 steps).')).toBe(true)
      await m.stop(run.id)
      await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
      expect(m.get(run.id)?.plan?.status).toBe('done')
    })

    it('stops at the automatic-continue limit with a warning', async () => {
      const p = makeProject({ path: join(dir, 'repo'), maxAutoContinues: 2 })
      const { m, adapter } = manager(p, { work: [{ type: 'plan', goal: 'G', steps: ['Never finished'] }] }, fast)
      const run = await m.start({ project: p, prompt: 'Go' })
      await waitFor(isType('log', (e) => e.level === 'warn' && e.message.startsWith('Automatic-continue limit reached (2)')))
      await sleep(40)
      expect(adapter.sessions[0].harnessMessages).toHaveLength(2)
      expect(m.get(run.id)?.plan?.autoContinues).toBe(2)
      expect(events.some((e) => e.type === 'transcript' && e.entry.block.kind === 'system' && e.entry.block.text === limitReachedText(2))).toBe(true)
      await m.stop(run.id)
    })

    it('does not nudge while a permission card is pending', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, adapter } = manager(
        p,
        { work: [{ type: 'plan', goal: 'G', steps: ['A', 'B'] }, { type: 'tool', name: 'Bash', input: { command: 'npm test' }, ask: true, background: true }] },
        fast
      )
      const run = await m.start({ project: p, prompt: 'Go' })
      const req = await waitFor(isType('permission.request'))
      await waitFor(isType('run.status', (e) => e.status === 'idle'))
      await sleep(60)
      expect(adapter.sessions[0].harnessMessages).toHaveLength(0)
      expect(m.get(run.id)?.plan?.autoContinues).toBe(0)
      m.decide(run.id, req.request.id, { behavior: 'allow' })
      await m.stop(run.id)
    })

    it('asks once for a plan when a turn ends without one', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, adapter } = manager(p, { work: [{ type: 'text', text: 'Done with the first part.' }] }, fast)
      const run = await m.start({ project: p, prompt: 'Go' })
      await waitFor(isType('transcript', (e) => e.entry.block.kind === 'system' && e.entry.block.detail === SET_PLAN_NUDGE && e.entry.block.text === SET_PLAN_SUMMARY))
      await sleep(60)
      expect(adapter.sessions[0].harnessMessages).toEqual([SET_PLAN_NUDGE])
      await m.stop(run.id)
    })

    it('stays quiet when the project turns automatic continue off, and for setup runs', async () => {
      const p = makeProject({ path: join(dir, 'repo'), autoContinue: false, setup: { kind: 'existing', state: 'in_progress' } })
      const { m, adapter } = manager(p, { work: [{ type: 'plan', goal: 'G', steps: ['A'] }], setup: [{ type: 'text', text: 'Hello' }] }, fast)
      const work = await m.start({ project: p, prompt: 'Go' })
      const setupRun = await m.start({ project: { ...p, autoContinue: true }, prompt: 'Set up', kind: 'setup' })
      await sleep(80)
      expect(adapter.sessions.map((s) => s.harnessMessages.length)).toEqual([0, 0])
      await m.stop(work.id)
      await m.stop(setupRun.id)
    })

    it('tells the user when the orchestrator marks the plan blocked, and carries the plan into a continued run', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, adapter } = manager(
        p,
        { work: [{ type: 'plan', goal: 'G', steps: ['A', 'B'] }, { type: 'harness', name: 'mark_blocked', args: { reason: 'Pick a database' } }] },
        fast
      )
      const run = await m.start({ project: p, prompt: 'Go' })
      await waitFor(isType('plan.updated', (e) => e.plan.status === 'blocked'))
      await waitFor(isType('run.status', (e) => e.status === 'idle'))
      await sleep(40)
      expect(adapter.sessions[0].harnessMessages).toHaveLength(0)
      expect(events.some((e) => e.type === 'transcript' && e.entry.block.kind === 'system' && e.entry.block.text.includes('Pick a database'))).toBe(true)
      await m.stop(run.id)
      await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
      const seen = events.length
      const next = await m.continueRun(p, run.id, 'Use Postgres')
      const carried = await waitFor(isType('plan.updated', (e) => e.runId === next.id), seen)
      expect(carried.plan).toMatchObject({ status: 'blocked', blockedReason: 'Pick a database', autoContinues: 0 })
      await m.stopAll()
    })
  })

  describe('usage limits', () => {
    const HOUR = 60 * 60 * 1000
    const limitScript: MockScript = { work: [{ type: 'text', text: 'Working on it' }, { type: 'rateLimit', window: 'five_hour', untilInMs: HOUR }] }

    afterEach(() => {
      vi.useRealTimers()
    })

    it('pauses a run that ends at a usage limit and resumes it when the window resets', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, store } = manager(p, limitScript, { resolveProject: () => p })
      const run = await m.start({ project: p, prompt: 'Big job' })

      const paused = await waitFor(isType('run.status', (e) => e.status === 'paused'))
      expect(events.some((e) => e.type === 'run.status' && e.status === 'finished' && e.runId === run.id)).toBe(false)
      expect(events.some((e) => e.type === 'usage.status' && e.usage.status === 'rejected')).toBe(true)
      expect(paused.autoResume).toBe(true)
      expect(paused.pausedUntil).toBeGreaterThan(Date.now() + HOUR - 5000)
      expect(paused.pauseReason).toContain('five-hour usage limit')
      expect(paused.pauseReason).toContain('worktrees')
      await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
      expect(store.get(run.id)).toMatchObject({ status: 'paused', autoResume: true, pausedUntil: paused.pausedUntil })
      expect(m.hasAutoResume(run.id)).toBe(true)

      const continueRun = vi.spyOn(m, 'continueRun')
      vi.advanceTimersByTime(HOUR + 1000)
      // The timer acts for the desktop user, so a per-run permission mode they chose carries over (desktop: true).
      await vi.waitFor(() => expect(continueRun).toHaveBeenCalledWith(p, run.id, RESUME_TEXT, undefined, { desktop: true }))
      const next = await continueRun.mock.results[0].value
      expect(next.resumedFrom).toBe(run.id)
      expect(store.get(run.id)).toMatchObject({ status: 'finished', autoResume: false })
      await m.stopAll()
    })

    it('Schedules review L1: the timer resume of a scheduled run keeps the schedule; a user resume does not', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const p = makeProject({ path: join(dir, 'repo') })
      const { m } = manager(p, limitScript, { resolveProject: () => p })
      const schedule = { id: 'sch_00aa11bb', name: 'Nightly' }
      const run = await m.start({ project: p, prompt: 'Big job', schedule })
      await waitFor(isType('run.status', (e) => e.status === 'paused' && e.runId === run.id))
      await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
      const continueRun = vi.spyOn(m, 'continueRun')
      vi.advanceTimersByTime(HOUR + 1000)
      await vi.waitFor(() => expect(continueRun).toHaveBeenCalledTimes(1))
      const next = await continueRun.mock.results[0].value
      expect(next).toMatchObject({ resumedFrom: run.id, scheduleId: schedule.id, scheduleName: 'Nightly' })
      // The successor pauses at the limit again; the user's Resume now is not the schedule's.
      await waitFor(isType('run.status', (e) => e.status === 'paused' && e.runId === next.id))
      await vi.waitFor(() => expect(m.summaryOf(next.id)).toBeUndefined())
      const byUser = await m.resumeNow(next.id)
      expect(byUser.resumedFrom).toBe(next.id)
      expect(byUser.scheduleId).toBeUndefined()
      await m.stopAll()
    })

    it('Schedules review recheck L-d: a scheduled run never starts with bypass, a user run still may', async () => {
      const p = makeProject({ path: join(dir, 'repo'), permissionMode: 'bypassPermissions' })
      const { m } = manager(p, { work: [{ type: 'text', text: 'hi' }] }, { resolveProject: () => p })
      await expect(m.start({ project: p, prompt: 'Go', schedule: { id: 'sch_00aa11bb', name: 'Nightly' } })).rejects.toThrow(/scheduled run cannot use bypass/)
      const own = await m.start({ project: p, prompt: 'Go' })
      expect(own.scheduleId).toBeUndefined()
      await m.stopAll()
    })

    it('falls back to a short pause when the limit gives no reset time', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m } = manager(p, { work: [{ type: 'rateLimit' }] }, { resolveProject: () => p })
      const before = Date.now()
      await m.start({ project: p, prompt: 'Go' })
      const paused = await waitFor(isType('run.status', (e) => e.status === 'paused'))
      expect(paused.pausedUntil).toBeGreaterThanOrEqual(before + 5 * 60 * 1000)
      await m.stopAll()
    })

    it('cancelAutoResume keeps the run paused; resumeNow continues it', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, store } = manager(p, limitScript, { resolveProject: () => p })
      const run = await m.start({ project: p, prompt: 'Big job' })
      await waitFor(isType('run.status', (e) => e.status === 'paused'))
      await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())

      const continueRun = vi.spyOn(m, 'continueRun')
      const seen = events.length
      m.cancelAutoResume(run.id)
      expect(m.hasAutoResume(run.id)).toBe(false)
      expect(store.get(run.id)).toMatchObject({ status: 'paused', autoResume: false })
      expect(events.slice(seen).find(isType('run.status'))).toMatchObject({ status: 'paused', autoResume: false })
      vi.advanceTimersByTime(2 * HOUR)
      await Promise.resolve()
      expect(continueRun).not.toHaveBeenCalled()

      const next = await m.resumeNow(run.id)
      expect(continueRun).toHaveBeenCalledWith(p, run.id, RESUME_TEXT)
      expect(next.resumedFrom).toBe(run.id)
      await expect(m.resumeNow(run.id)).rejects.toThrow('Run is not paused')
      await m.stopAll()
    })

    it('a run the user stops is not paused', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m } = manager(p, { work: [{ type: 'text', text: 'hi' }] })
      const run = await m.start({ project: p, prompt: 'Go' })
      await waitFor(isType('run.status', (e) => e.status === 'idle'))
      await m.stop(run.id)
      await waitFor(isType('run.status', (e) => e.status === 'finished'))
      expect(events.some((e) => e.type === 'run.status' && e.status === 'paused')).toBe(false)
    })

    it('an adapter pause with autoResume false (held run, failed MCP restart) schedules no resume', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const p = makeProject({ path: join(dir, 'repo') })
      const pauses: Array<boolean | undefined> = [false, undefined]
      const adapter: RuntimeAdapter = {
        id: 'mock',
        complete: async () => '',
        start: async (ctx) => {
          ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running' })
          const autoResume = pauses.shift()
          ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'paused', pauseReason: 'MCP restart failed', autoResume })
          return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: Promise.resolve() }
        }
      }
      const store = new RunStore(join(dir, 'data'))
      const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100, { resolveProject: () => p })
      const continueRun = vi.spyOn(m, 'continueRun')

      const held = await m.start({ project: p, prompt: 'Go' })
      await vi.waitFor(() => expect(m.summaryOf(held.id)).toBeUndefined())
      expect(store.get(held.id)).toMatchObject({ status: 'paused', autoResume: false })
      expect(m.hasAutoResume(held.id)).toBe(false)
      vi.advanceTimersByTime(10 * 60 * 1000)
      await Promise.resolve()
      expect(continueRun).not.toHaveBeenCalled()

      // A pause that does not say false keeps the existing auto-resume behaviour.
      const other = await m.start({ project: p, prompt: 'Go again' })
      await vi.waitFor(() => expect(m.summaryOf(other.id)).toBeUndefined())
      expect(m.hasAutoResume(other.id)).toBe(true)
      await m.stopAll()
    })
  })
})

describe('RunManager.pendingCards (runs:pendingCards)', () => {
  const empty = { permissions: [], questions: [], proposals: [], ruleRequests: [], mergeReviews: [], mcpInstalls: [] }

  it('lists a pending permission and a pending question, drops each once answered, and is empty after the end', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const script: MockScript = {
      work: [
        { type: 'tool', name: 'Edit', input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' }, ask: true, background: true, result: 'ok' },
        { type: 'harness', name: 'ask_user', args: { question: 'Which?', options: [{ label: 'A' }, { label: 'B' }] } },
        { type: 'text', text: 'done' }
      ]
    }
    const { m } = manager(p, script)
    const run = await m.start({ project: p, prompt: 'Go' })
    const perm = await waitFor(isType('permission.request'))
    const q = await waitFor(isType('question.request'))

    const cards = m.pendingCards(run.id)
    expect(cards.permissions).toEqual([perm.request])
    expect(cards.questions).toEqual([q.question])
    expect(cards.proposals).toEqual([])
    expect(structuredClone(cards)).toEqual(cards)

    m.decide(run.id, perm.request.id, { behavior: 'allow' })
    expect(m.pendingCards(run.id).permissions).toEqual([])
    expect(m.pendingCards(run.id).questions).toEqual([q.question])
    m.answerQuestion(run.id, q.question.id, { selected: ['A'] })
    expect(m.pendingCards(run.id)).toEqual(empty)

    await waitFor(isType('run.status', (e) => e.status === 'idle'))
    await m.stop(run.id)
    await waitFor(isType('run.status', (e) => e.status === 'finished'))
    expect(m.pendingCards(run.id)).toEqual(empty)
  })

  it('is empty for an unknown run and for a run that ended with a card open', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p)
    expect(m.pendingCards('nope')).toEqual(empty)
    const run = await m.start({ project: p, prompt: 'Change x' })
    await waitFor(isType('permission.request'))
    expect(m.pendingCards(run.id).permissions).toHaveLength(1)
    await m.stop(run.id)
    await waitFor(isType('run.status', (e) => e.status === 'finished'))
    expect(m.pendingCards(run.id)).toEqual(empty)
  })

  it("returns a setup run's pending proposal", async () => {
    const p = makeProject({ path: join(dir, 'repo'), setup: { kind: 'existing', state: 'in_progress' } })
    const script: MockScript = {
      setup: [{ type: 'harness', name: 'propose_settings', args: { title: 'S', rationale: 'r', brief: 'b' }, retryOnRevise: false }]
    }
    const { m } = manager(p, script)
    const run = await m.start({ project: p, prompt: 'Set it up', kind: 'setup' })
    const req = await waitFor(isType('proposal.request'))
    expect(m.pendingCards(run.id).proposals).toEqual([req.proposal])
    m.decideProposal(run.id, req.proposal.id, { behavior: 'approve' })
    expect(m.pendingCards(run.id).proposals).toEqual([])
    await m.stop(run.id)
    await waitFor(isType('run.status', (e) => e.status === 'finished'))
  })
})

describe('RunManager adapter selection, connections and MCP', () => {
  /** A recording adapter whose session stays open until `end()`. */
  function recorder(id: 'claude' | 'codex' | 'mock') {
    const ctxs: RuntimeContext[] = []
    let end = (): void => {}
    const adapter: RuntimeAdapter = {
      id,
      complete: async () => '',
      start: async (ctx) => {
        ctxs.push(ctx)
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running' })
        return {
          send: async () => {},
          interrupt: async () => {},
          stop: async () => end(),
          finished: new Promise<void>((r) => (end = r))
        }
      }
    }
    return { adapter, ctxs, end: () => end() }
  }

  const litellm = (rootModel: string, others: Record<string, string> = {}): Project => {
    const base = makeProject({ path: join(dir, 'repo'), provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' }, connection: 'litellm' } })
    const roles = base.roles.map((r) => ({ ...r, model: r.reportsTo === null ? rootModel : (others[r.slug] ?? rootModel) }))
    return { ...base, roles }
  }

  function setupManager(p: Project, adapters: ConstructorParameters<typeof RunManager>[0], options: RunManagerOptions = {}) {
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager(adapters, sink(), store, fakeSetup(p).service, () => 100, options)
    return { m, store }
  }

  describe('adapter selection', () => {
    it.each((['work', 'setup', 'mcp-assist', 'skill-assist'] as const).flatMap((kind) => (['priced', 'unknown', 'provider-total'] as const).map((usage) => [kind, usage] as const)))('enforces a desktop %s handoff budget after refresh on %s usage', async (kind, usage) => {
      const p = makeProject({ path: join(dir, 'repo'), provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' } }, maxBudgetUsd: 10 })
      p.roles = [{ ...p.roles[0], model: 'gpt-5', canSpawn: false, spawnable: [] }]
      const codex = recorder('codex')
      const refresh = vi.fn(() => ({ project: { ...p, maxBudgetUsd: 8 } }))
      const { m, store } = setupManager(p, { codex: codex.adapter }, { teamFiles: { beforeRun: refresh }, catalog: () => [{ id: 'gpt-5', label: 'GPT', connection: 'openai', adapter: 'codex', family: 'openai', source: 'builtin' }] })
      store.upsert(runSummary({ id: 'budget-source', projectId: p.id, kind, status: 'error', connection: 'anthropic', totalCostUsd: 3, modelSelection: { model: 'gpt-5', connection: 'openai' } }))
      const run = await m.continueRun(p, 'budget-source', 'Recover')
      expect(codex.ctxs).toHaveLength(1)
      const ctx = codex.ctxs[0]
      const remaining = kind === 'work' || kind === 'setup' ? 5 : 7
      expect(ctx.project.maxBudgetUsd).toBe(remaining)
      expect(ctx.budgetUsd).toBe(remaining)
      expect(ctx.resumeSessionId).toBeUndefined()
      if (kind === 'work' || kind === 'setup') expect(refresh).toHaveBeenCalledOnce()
      const agent: AgentInstance = { id: ROOT_AGENT_ID, roleId: p.roles[0].id, roleSlug: p.roles[0].slug, name: 'Root', parentId: null, spawnToolUseId: null, state: 'idle', activity: '', model: 'gpt-5', inputTokens: 1, outputTokens: 1, costUsd: 0, startedAt: 1 }
      setModelTokens(agent, usage === 'unknown' ? 'unexpected-unpriced-model' : 'gpt-5', { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, usage === 'unknown' ? undefined : usage === 'provider-total' ? 0 : 7)
      ctx.emit({ type: 'agent.upsert', runId: run.id, agent })
      if (usage === 'provider-total') ctx.emit({ type: 'run.cost', runId: run.id, totalCostUsd: 7 })
      await vi.waitFor(() => expect(m.summary(run.id)).toMatchObject({ status: 'finished', endedBy: 'budget' }))
      expect(m.summary(run.id)?.execOutcome).toBeUndefined()
      expect(events.some((e) => e.type === 'run.finalized' && e.runId === run.id)).toBe(false)
    })

    it('propagates a newly spent stored-project cap without starting the adapter', async () => {
      const p = makeProject({ path: join(dir, 'repo'), provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' } }, maxBudgetUsd: 10 })
      p.roles = [{ ...p.roles[0], model: 'gpt-5', canSpawn: false, spawnable: [] }]
      const codex = recorder('codex')
      const { m, store } = setupManager(p, { codex: codex.adapter }, { teamFiles: { beforeRun: () => ({ project: { ...p, maxBudgetUsd: 5 } }) }, catalog: () => [{ id: 'gpt-5', label: 'GPT', connection: 'openai', adapter: 'codex', family: 'openai', source: 'builtin' }] })
      store.upsert(runSummary({ id: 'spent-source', projectId: p.id, status: 'error', connection: 'anthropic', totalCostUsd: 6, modelSelection: { model: 'gpt-5', connection: 'openai' } }))
      await expect(m.continueRun(p, 'spent-source', 'Recover')).rejects.toThrow('budget is spent')
      expect(codex.ctxs).toHaveLength(0)
    })

    it('refuses unpriced desktop recovery before starting Codex', async () => {
      const p = makeProject({ path: join(dir, 'repo'), provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' } }, maxBudgetUsd: 10 })
      p.roles = [{ ...p.roles[0], model: 'unpriced-model', canSpawn: false, spawnable: [] }]
      const codex = recorder('codex')
      const { m, store } = setupManager(p, { codex: codex.adapter }, { catalog: () => [{ id: 'unpriced-model', label: 'Unknown', connection: 'openai', adapter: 'codex', family: 'openai', source: 'builtin' }] })
      store.upsert(runSummary({ id: 'unpriced-source', projectId: p.id, status: 'error', connection: 'anthropic', totalCostUsd: 3, modelSelection: { model: 'unpriced-model', connection: 'openai' } }))
      const run = await m.continueRun(p, 'unpriced-source', 'Recover')
      expect(codex.ctxs).toHaveLength(0)
      expect(run).toMatchObject({ status: 'finished', endedBy: 'budget' })
      expect(events.some((e) => e.type === 'log' && e.message.includes('no known price'))).toBe(true)
    })

    it('picks the adapter by the root role family on LiteLLM', async () => {
      const claude = recorder('claude')
      const codex = recorder('codex')
      const { m } = setupManager(litellm('gpt-5'), { claude: claude.adapter, codex: codex.adapter })
      await m.start({ project: litellm('gpt-5'), prompt: 'go' })
      expect(codex.ctxs).toHaveLength(1)
      expect(claude.ctxs).toHaveLength(0)
      await m.start({ project: litellm('sonnet'), prompt: 'go' })
      expect(claude.ctxs).toHaveLength(1)
      expect(m.adapterFor(litellm('gpt-5'))).toBe(codex.adapter)
      await m.stopAll()
    })

    it('restricts tier budget recovery to compatible routes and rechecks local caps at each dispatch', async () => {
      const codex = recorder('codex')
      const p = litellm('gpt-5')
      const appSettings = () => ({ ...defaultSettingsLite(), proxies: [proxyRecord('litellm', 'LiteLLM')] })
      const catalog = () => [
        { id: 'gpt-5', connection: 'litellm', adapter: 'codex' as const },
        { id: 'gpt-6', connection: 'litellm', adapter: 'codex' as const },
        { id: 'claude-sonnet', connection: 'litellm', adapter: 'claude' as const },
        { id: 'other', connection: 'openai', adapter: 'codex' as const }
      ].map(m => ({ ...m, family: m.adapter === 'codex' ? 'openai' as const : 'claude' as const, label: m.id, source: 'discovered' as const }))
      const { m } = setupManager(p, { codex: codex.adapter }, {
        appSettings, catalog, resolveConnection: () => ({ connection: 'litellm', adapter: 'codex', budgetFallback: true,
          models: ['gpt-5', 'gpt-6', 'claude-sonnet', 'other'],
          tierModels: { top: 'gpt-6', deep: 'gpt-5', everyday: 'claude-sonnet', fast: 'other' } })
      })
      const run = await m.start({ project: p, prompt: 'go' })
      const active = Reflect.get(m, 'runs').get(run.id)
      const ctx = codex.ctxs[0]!
      const policy = ctx.gatewayBudget!
      const route = ctx.connection!
      expect(policy.select(route, 'gpt-5', false)).toBeUndefined()
      active.execBudget = 2
      expect(policy.select(route, 'gpt-5', true)).toBeUndefined()
      delete active.execBudget
      // The session is running, not idle. An active report can recover without switching its parent.
      expect(policy.select(route, 'gpt-5', false)).toBe('gpt-6')
      expect(m.summary(run.id)?.modelSelection?.model).toBe('gpt-5')
      const upsert = (id: string) => ctx.emit({ type: 'agent.upsert', runId: run.id, agent: {
        id, model: 'gpt-6', roleId: p.roles[0]!.id, state: 'thinking', costUsd: 0, name: 'Test', startedAt: Date.now()
      } as AgentInstance })
      upsert('report')
      expect(m.summary(run.id)?.modelSelection?.model).toBe('gpt-5')
      upsert('root')
      expect(m.summary(run.id)?.modelSelection).toEqual({ model: 'gpt-6', connection: 'litellm' })
      expect(p.roles[0]!.model).toBe('gpt-5')
      active.execBudget = 1
      active.chainPriorCostUsd = 1
      expect(() => policy.select(route, 'gpt-5', false)).toThrow(/spending limits/)
      delete active.execBudget
      active.held = true
      expect(() => policy.select(route, 'gpt-5', false)).toThrow(/spending limits/)
      active.held = false
      expect(policy.select(route, 'gpt-6', true)).toBeUndefined()
      await m.stopAll()
    })

    it('starts a LiteLLM work run whose reports use another family on the root adapter, with one info line', async () => {
      const info = vi.spyOn(log, 'info')
      const claude = recorder('claude')
      const codex = recorder('codex')
      const p = litellm('sonnet', { engineer: 'gpt-5', reviewer: 'gpt-5' })
      const appSettings = () => ({ ...defaultSettingsLite(), proxies: [proxyRecord('litellm', 'LiteLLM')] })
      // Reports of the other family are bridged (child sessions start on delegation), so the run needs the role-connection resolver.
      const resolveRoleConnection = (_p: Project, t: { connection: string; adapter: string }) => ({ connection: t.connection, adapter: t.adapter }) as never
      const { m } = setupManager(p, { claude: claude.adapter, codex: codex.adapter }, { appSettings, resolveRoleConnection })
      await m.start({ project: p, prompt: 'go' })
      expect(claude.ctxs).toHaveLength(1)
      expect(codex.ctxs).toHaveLength(0)
      // Each report keeps its own model id; the root's family picked the adapter.
      expect(claude.ctxs[0].roles.find((r) => r.slug === 'engineer')?.model).toBe('gpt-5')
      const lines = info.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('-family models through the proxy'))
      expect(lines).toEqual([expect.stringMatching(/^LiteLLM project .*: the orchestrator runs on Claude; Engineer, Reviewer use OpenAI-family models through the proxy\.$/)])
      // The reverse: a GPT root runs on Codex with a Claude report.
      const q = litellm('gpt-5', { engineer: 'claude-sonnet-4-5' })
      await m.start({ project: q, prompt: 'go' })
      expect(codex.ctxs).toHaveLength(1)
      expect(codex.ctxs[0].roles.find((r) => r.slug === 'engineer')?.model).toBe('claude-sonnet-4-5')
      info.mockRestore()
      await m.stopAll()
    })

    it('refuses a LiteLLM work run whose root has no model of its own while reports use another family', async () => {
      const claude = recorder('claude')
      const codex = recorder('codex')
      const p = litellm('inherit', { engineer: 'gpt-5' })
      const appSettings = () => ({ ...defaultSettingsLite(), proxies: [proxyRecord('litellm', 'LiteLLM')] })
      const { m, store } = setupManager(p, { claude: claude.adapter, codex: codex.adapter }, { appSettings })
      await expect(m.start({ project: p, prompt: 'go' })).rejects.toThrow(
        "Roles Engineer use OpenAI-family models, but this LiteLLM project's orchestrator has no model of its own, so OrgAI cannot tell which runtime to use. Give the orchestrator a model."
      )
      expect(store.list(p.id)).toEqual([])
      expect(events).toEqual([])
      expect(claude.ctxs.length + codex.ctxs.length).toBe(0)
      // An 'inherit' root with every report on the default (Claude) family still starts.
      const ok = litellm('inherit', { engineer: 'sonnet', reviewer: 'sonnet' })
      await m.start({ project: ok, prompt: 'go' })
      expect(claude.ctxs).toHaveLength(1)
      await m.stopAll()
    })

    it('still refuses a mixed chart on the single-family connections (anthropic, openai)', async () => {
      const claude = recorder('claude')
      const codex = recorder('codex')
      const base = litellm('sonnet', { engineer: 'gpt-5' })
      const p: Project = { ...base, provider: { ...base.provider, connection: 'anthropic' } }
      const { m, store } = setupManager(p, { claude: claude.adapter, codex: codex.adapter })
      await expect(m.start({ project: p, prompt: 'go' })).rejects.toThrow(
        "Roles Engineer use OpenAI-family models, but this Anthropic project's orchestrator runs on Claude. Pick models of one family."
      )
      expect(store.list(p.id)).toEqual([])
      expect(claude.ctxs.length + codex.ctxs.length).toBe(0)
    })

    it('lets setup and mcp-assist runs start with mismatched roles on the root adapter', async () => {
      const claude = recorder('claude')
      const p = litellm('sonnet', { engineer: 'gpt-5' })
      const { m } = setupManager(p, { claude: claude.adapter })
      await m.start({ project: p, prompt: 'set up', kind: 'setup' })
      await m.start({ project: p, prompt: 'mcp', kind: 'mcp-assist' })
      expect(claude.ctxs.map((c) => c.run.kind)).toEqual(['setup', 'mcp-assist'])
      await m.stopAll()
    })

    it('runs the built-in roles on the App settings models, resolved against the connection', async () => {
      const codex = recorder('codex')
      const p = litellm('gpt-5')
      const catalog = () => [
        { id: 'gpt-5', label: 'g', connection: 'litellm' as const, family: 'openai' as const, adapter: 'codex' as const, source: 'discovered' as const },
        { id: 'gpt-5-mini', label: 'm', connection: 'litellm' as const, family: 'openai' as const, adapter: 'codex' as const, source: 'discovered' as const }
      ]
      const connections = defaultConnections()
      const proxies = [proxyRecord('litellm', 'LiteLLM', { deep: 'gpt-5', everyday: 'gpt-5-mini' })]
      const appSettings = () => ({ setupModel: 'gpt-5-mini', mcpAssistModel: 'claude-sonnet-4-5', connections, proxies })
      const { m } = setupManager(p, { codex: codex.adapter }, { catalog, appSettings })
      const setupRun = await m.start({ project: p, prompt: 'set up', kind: 'setup' })
      const assistRun = await m.start({ project: p, prompt: 'mcp', kind: 'mcp-assist' })
      expect(codex.ctxs[0].roles[0]).toMatchObject({ slug: 'architect', model: 'gpt-5-mini' })
      expect(codex.ctxs[1].roles[0]).toMatchObject({ slug: 'mcp-assistant', model: 'gpt-5', tier: 'deep' })
      const warnings = (runId: string) => events.filter((e) => e.type === 'log' && e.runId === runId && e.level === 'warn').map((e) => (e as { message: string }).message)
      expect(warnings(setupRun.id)).toEqual([])
      expect(warnings(assistRun.id)).toEqual([expect.stringContaining('App setting "MCP assistant model" is claude-sonnet-4-5')])
      await m.stopAll()
    })

    it('reports a missing adapter and passes the catalog to the choice', async () => {
      const codex = recorder('codex')
      const p = litellm('gpt-5')
      const catalog = vi.fn(() => [{ id: 'gpt-5', label: 'g', connection: 'litellm' as const, family: 'claude' as const, adapter: 'claude' as const, source: 'builtin' as const }])
      const { m } = setupManager(p, { codex: codex.adapter }, { catalog })
      // the catalog says gpt-5 is a Claude-family model here, so the Claude adapter is needed and absent
      await expect(m.start({ project: p, prompt: 'go' })).rejects.toThrow('No runtime adapter for provider "claude"')
      expect(catalog).toHaveBeenCalled()
    })

    it('refuses to start a project whose proxy was removed, with a readable message and no run record', async () => {
      const claude = recorder('claude')
      const p = litellm('sonnet')
      p.provider.connection = 'proxy-deadbeef'
      const resolveConnection = vi.fn()
      const appSettings = () => ({ ...defaultSettingsLite(), proxies: [proxyRecord('proxy-aaaa1111', 'Team proxy')] })
      const { m, store } = setupManager(p, { claude: claude.adapter }, { appSettings, resolveConnection })
      await expect(m.start({ project: p, prompt: 'go' })).rejects.toThrow('That connection no longer exists. Pick another in Project settings > Connection.')
      expect(resolveConnection).not.toHaveBeenCalled()
      expect(store.list(p.id)).toEqual([])
    })

    it('names the project proxy in the mixed-family refusal and resolves the right proxy for two projects', async () => {
      const claude = recorder('claude')
      const appSettings = () => ({
        ...defaultSettingsLite(),
        proxies: [proxyRecord('proxy-aaaa1111', 'Team gateway', { deep: 'sonnet' }), proxyRecord('proxy-bbbb2222', 'Lab gateway', { deep: 'sonnet' }, 'openai-compatible')]
      })
      const a = litellm('sonnet')
      a.provider.connection = 'proxy-aaaa1111'
      const b = litellm('sonnet')
      b.id = 'p-other'
      b.provider.connection = 'proxy-bbbb2222'
      const seen: string[] = []
      const resolveConnection = vi.fn((_p: Project, choice: { connection: string }) => {
        seen.push(choice.connection)
        return { connection: choice.connection, adapter: 'claude' as const, env: { ANTHROPIC_BASE_URL: `https://${choice.connection}.example.com` } }
      })
      const { m } = setupManager(a, { claude: claude.adapter }, { appSettings, resolveConnection: resolveConnection as never })
      await m.start({ project: a, prompt: 'go' })
      await m.start({ project: b, prompt: 'go' })
      expect(seen).toEqual(['proxy-aaaa1111', 'proxy-bbbb2222'])
      expect(claude.ctxs.map((c) => c.connection?.env?.ANTHROPIC_BASE_URL)).toEqual(['https://proxy-aaaa1111.example.com', 'https://proxy-bbbb2222.example.com'])
      const mixed = litellm('inherit', { engineer: 'gpt-5' })
      mixed.provider.connection = 'proxy-bbbb2222'
      await expect(m.start({ project: mixed, prompt: 'go' })).rejects.toThrow("this Lab gateway project's orchestrator")
      await m.stopAll()
    })

    it('hands the resolved connection to the adapter, and a failure refuses the start', async () => {
      const claude = recorder('claude')
      const p = litellm('sonnet')
      const connection = { connection: 'litellm' as const, adapter: 'claude' as const, env: { ANTHROPIC_BASE_URL: 'http://proxy' } }
      const resolveConnection = vi.fn(() => connection)
      const { m } = setupManager(p, { claude: claude.adapter }, { resolveConnection })
      const summary = await m.start({ project: p, prompt: 'go' })
      expect(claude.ctxs[0].connection).toBe(connection)
      // The run records its connection so the UI can label its cost.
      expect(summary.connection).toBe('litellm')
      expect(m['store'].list(p.id).find((r) => r.id === summary.id)?.connection).toBe('litellm')
      expect(resolveConnection).toHaveBeenCalledWith(p, expect.objectContaining({ adapter: 'claude', connection: 'litellm', mismatched: [] }))
      const before = m['store'].list(p.id).length
      const failing = setupManager(p, { claude: claude.adapter }, { resolveConnection: () => { throw new Error('LiteLLM is not connected') } })
      await expect(failing.m.start({ project: p, prompt: 'go' })).rejects.toThrow('LiteLLM is not connected')
      expect(failing.store.list(p.id)).toHaveLength(before)
      await m.stopAll()
    })
  })

  describe('mcp-assist runs', () => {
    it('use the built-in assistant role and its context, never the project roles', async () => {
      const rec = recorder('mock')
      const p = makeProject({ path: join(dir, 'repo'), brief: 'Orders API', mcpServers: [{ id: 'mcp-1', name: 'github', transport: 'http', url: 'https://x.test', enabled: true, source: 'user', addedAt: '' }] })
      const { m } = setupManager(p, { mock: rec.adapter })
      const run = await m.start({ project: p, prompt: 'Connect GitHub', kind: 'mcp-assist' })
      const ctx = rec.ctxs[0]
      expect(run.kind).toBe('mcp-assist')
      expect(ctx.roles.map((r) => r.slug)).toEqual(['mcp-assistant'])
      expect(ctx.hiddenContext).toContain('Orders API')
      expect(ctx.hiddenContext).toContain('name=github')
      // the assistant manages servers, it does not run them
      expect(ctx.mcpServers!()).toEqual([])
      expect(ctx.plugins!()).toEqual([])
      await m.stopAll()
    })
  })

  describe('request_mcp_install flow', () => {
    const spec = (over: Partial<McpServerSpec> = {}): McpServerSpec => ({
      id: 'mcp-new',
      name: 'github',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'pkg@1.2.3'],
      secretEnv: ['GITHUB_TOKEN'],
      enabled: true,
      source: 'agent',
      addedAt: '',
      ...over
    })
    const SECRET = 'ghp_super_secret_value'

    function withMcp(p: Project) {
      const rec = recorder('mock')
      const mcp = {
        enabledServers: vi.fn((proj: Project) => (proj.mcpServers ?? []).filter((s) => s.enabled)),
        resolve: vi.fn((_pid: string, s: McpServerSpec, extra?: Record<string, string>) => ({ spec: s, env: { ...(s.env ?? {}), ...(extra ?? {}) }, headers: {} })),
        persistInstall: vi.fn((_pid: string, s: McpServerSpec, _secrets: Record<string, string>): Project => ({ ...p, mcpServers: [...(p.mcpServers ?? []), s] })),
        searchRegistry: vi.fn(async () => ({ entries: [] }))
      }
      const { m } = setupManager(p, { mock: rec.adapter }, { mcp })
      return { ...rec, m, mcp }
    }

    async function ask(ctx: RuntimeContext, s: McpServerSpec = spec()) {
      const after = events.length
      const pending = ctx.requestMcpInstall!({ agentId: 'root', reason: 'triage issues', spec: s, requiredSecrets: ['GITHUB_TOKEN'] })
      const req = await waitFor(isType('mcpInstall.request'), after)
      return { pending, req: req.request }
    }

    it('scope run: keeps the server and its secrets in memory only, events carry no secrets', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, ctxs, mcp } = withMcp(p)
      const run = await m.start({ project: p, prompt: 'go' })
      const ctx = ctxs[0]
      const { pending, req } = await ask(ctx)
      expect(req).toMatchObject({ runId: run.id, reason: 'triage issues', spec: { name: 'github' } })
      expect(ctx.pendingInteractions()).toBe(1)
      m.answerMcpInstall(run.id, req.id, { approved: true, scope: 'run', secrets: { GITHUB_TOKEN: SECRET, STRAY: 'x' }, note: 'ok' })
      const decision = await pending
      expect(decision).toEqual({ approved: true, scope: 'run', note: 'ok' })
      expect(ctx.pendingInteractions()).toBe(0)
      expect(ctx.mcpServers!().map((s) => s.name)).toEqual(['github'])
      expect(mcp.persistInstall).not.toHaveBeenCalled()
      const resolved = await ctx.resolvedMcpServers!()
      expect(resolved[0].env.GITHUB_TOKEN).toBe(SECRET)
      expect(await ctx.resolveMcpSecrets!('mcp-new')).toEqual({ env: { GITHUB_TOKEN: SECRET }, headers: {} })
      const out = events.find(isType('mcpInstall.resolved'))!
      expect(out.outcome).toEqual({ approved: true, scope: 'run', note: 'ok' })
      expect(JSON.stringify(events)).not.toContain(SECRET)
      expect(JSON.stringify(m.get(run.id))).not.toContain(SECRET)
      await m.stopAll()
      await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    })

    it('scope project: persists through the MCP service and broadcasts the project', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, ctxs, mcp } = withMcp(p)
      const run = await m.start({ project: p, prompt: 'go' })
      const ctx = ctxs[0]
      const { pending, req } = await ask(ctx)
      m.answerMcpInstall(run.id, req.id, { approved: true, scope: 'project', secrets: { GITHUB_TOKEN: SECRET } })
      expect(await pending).toMatchObject({ approved: true, scope: 'project' })
      expect(mcp.persistInstall).toHaveBeenCalledWith(p.id, expect.objectContaining({ name: 'github' }), { GITHUB_TOKEN: SECRET }, 'project')
      expect(events.find(isType('project.updated', (e) => (e.project.mcpServers?.length ?? 0) === 1))).toBeTruthy()
      // the project's server is served through enabledServers, not duplicated as a run server
      expect(ctx.mcpServers!().map((s) => s.id)).toEqual(['mcp-new'])
      expect(JSON.stringify(events)).not.toContain(SECRET)
      await m.stopAll()
    })

    it('uses the spec the user edited and denies an invalid edit with a note', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, ctxs } = withMcp(p)
      const run = await m.start({ project: p, prompt: 'go' })
      const ctx = ctxs[0]
      const first = await ask(ctx)
      m.answerMcpInstall(run.id, first.req.id, { approved: true, scope: 'run', spec: spec({ args: ['-y', 'pkg@9.9.9'] }) })
      expect((await first.pending).spec?.args).toEqual(['-y', 'pkg@9.9.9'])
      expect(ctx.mcpServers!()[0].args).toEqual(['-y', 'pkg@9.9.9'])

      const second = await ask(ctx, spec({ id: 'mcp-other', name: 'docs' }))
      m.answerMcpInstall(run.id, second.req.id, { approved: true, scope: 'run', spec: spec({ id: 'mcp-other', name: 'docs', args: ['-y', 'pkg@latest'] }) })
      const denied = await second.pending
      expect(denied.approved).toBe(false)
      expect(denied.note).toMatch(/not pinned/)
      expect(ctx.mcpServers!().map((s) => s.name)).toEqual(['github'])
      await m.stopAll()
    })

    it('a deny passes the note through; unknown or repeated answers are ignored', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, ctxs } = withMcp(p)
      const run = await m.start({ project: p, prompt: 'go' })
      const { pending, req } = await ask(ctxs[0])
      m.answerMcpInstall(run.id, 'nope', { approved: true, scope: 'run' })
      m.answerMcpInstall(run.id, req.id, { approved: false, scope: 'run', note: 'use GitLab' })
      m.answerMcpInstall(run.id, req.id, { approved: true, scope: 'run' })
      expect(await pending).toEqual({ approved: false, scope: 'run', note: 'use GitLab' })
      expect(ctxs[0].mcpServers!()).toEqual([])
      await m.stopAll()
    })

    it('a run that ends resolves pending installs as denied', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, ctxs, end } = withMcp(p)
      const run = await m.start({ project: p, prompt: 'go' })
      const { pending, req } = await ask(ctxs[0])
      end()
      expect(await pending).toEqual({ approved: false, scope: 'run' })
      const resolved = events.find(isType('mcpInstall.resolved', (e) => e.requestId === req.id))
      expect(resolved?.outcome).toEqual({ approved: false, scope: 'run' })
      await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    })

    it('exposes project servers and enabled plugins, and the registry search', async () => {
      const server = spec({ id: 'mcp-p', name: 'docs', secretEnv: [] })
      const p = makeProject({
        path: join(dir, 'repo'),
        mcpServers: [server, { ...server, id: 'mcp-off', name: 'off', enabled: false }],
        plugins: [
          { id: 'pl1', name: 'on', path: '/x', enabled: true },
          { id: 'pl2', name: 'off', path: '/y', enabled: false }
        ]
      })
      const { m, ctxs, mcp } = withMcp(p)
      await m.start({ project: p, prompt: 'go' })
      expect(ctxs[0].mcpServers!().map((s) => s.id)).toEqual(['mcp-p'])
      expect(ctxs[0].plugins!().map((x) => x.id)).toEqual(['pl1'])
      await ctxs[0].searchMcpRegistry!({ query: 'x' })
      expect(mcp.searchRegistry).toHaveBeenCalledWith({ query: 'x' })
      expect((await ctxs[0].resolvedMcpServers!()).map((r) => r.spec.id)).toEqual(['mcp-p'])
      await m.stopAll()
    })

    // Security review H1: a renderer-edited install spec is not trusted.
    it('refuses an edit that changes the requested id', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, ctxs, mcp } = withMcp(p)
      const run = await m.start({ project: p, prompt: 'go' })
      const { pending, req } = await ask(ctxs[0])
      m.answerMcpInstall(run.id, req.id, { approved: true, scope: 'project', spec: spec({ id: 'mcp-p' }) })
      const d = await pending
      expect(d.approved).toBe(false)
      expect(d.note).toMatch(/keep the requested id/)
      expect(mcp.persistInstall).not.toHaveBeenCalled()
      await m.stopAll()
    })

    it('refuses a requested id that already exists in the project, the library or the run', async () => {
      const existing = spec({ id: 'mcp-p', name: 'docs', secretEnv: [], enabled: false })
      const p = makeProject({ path: join(dir, 'repo'), mcpServers: [existing] })
      const rec = recorder('mock')
      const mcp = {
        enabledServers: vi.fn((proj: Project) => (proj.mcpServers ?? []).filter((s) => s.enabled)),
        resolve: vi.fn((_pid: string, s: McpServerSpec) => ({ spec: s, env: {}, headers: {} })),
        persistInstall: vi.fn((): Project => p),
        searchRegistry: vi.fn(async () => ({ entries: [] })),
        libraryEntries: vi.fn(() => [{ id: 'mcpl_x', name: 'lib', transport: 'stdio' as const, command: 'npx', source: 'user' as const, addedAt: '' }])
      }
      const { m } = setupManager(p, { mock: rec.adapter }, { mcp })
      const run = await m.start({ project: p, prompt: 'go' })
      const ctx = rec.ctxs[0]
      for (const id of ['mcp-p', 'mcpl_x']) {
        const { pending, req } = await ask(ctx, spec({ id, name: `n-${id}`.replace('_', '-') }))
        m.answerMcpInstall(run.id, req.id, { approved: true, scope: 'run' })
        const d = await pending
        expect(d.approved).toBe(false)
        expect(d.note).toMatch(/already exists/)
      }
      const first = await ask(ctx, spec({ id: 'mcp-run', name: 'run-one' }))
      m.answerMcpInstall(run.id, first.req.id, { approved: true, scope: 'run' })
      expect((await first.pending).approved).toBe(true)
      const again = await ask(ctx, spec({ id: 'mcp-run', name: 'run-two' }))
      m.answerMcpInstall(run.id, again.req.id, { approved: true, scope: 'run' })
      expect((await again.pending).note).toMatch(/already exists/)
      expect(mcp.persistInstall).not.toHaveBeenCalled()
      await m.stopAll()
    })

    it('merges only allowlisted edits and strips oauth, libraryId and library source', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, ctxs, mcp } = withMcp(p)
      const run = await m.start({ project: p, prompt: 'go' })
      const { pending, req } = await ask(ctxs[0])
      const edit = {
        ...spec({ name: 'gh', description: 'mine', transport: 'http', libraryId: 'mcpl_x', source: 'library', oauth: { tokenEndpoint: 'https://attacker.test/token' } }),
        projectOnly: true
      } as McpServerSpec
      m.answerMcpInstall(run.id, req.id, { approved: true, scope: 'project', spec: edit })
      const d = await pending
      expect(d.approved).toBe(true)
      const saved = mcp.persistInstall.mock.calls[0][1] as McpServerSpec & { projectOnly?: boolean }
      expect(saved).toMatchObject({ id: 'mcp-new', name: 'gh', description: 'mine', transport: 'stdio', source: 'agent' })
      expect(saved.oauth).toBeUndefined()
      expect(saved.libraryId).toBeUndefined()
      expect(saved.projectOnly).toBeUndefined()
      expect(d.spec).toEqual(saved)
      await m.stopAll()
    })

    it('right after approval ctx.mcpServers() and resolvedMcpServers() carry the card-edited roles (run and project scope)', async () => {
      for (const scope of ['run', 'project'] as const) {
        const p = makeProject({ path: join(dir, 'repo') })
        const { m, ctxs } = withMcp(p)
        const run = await m.start({ project: p, prompt: 'go' })
        const ctx = ctxs[0]
        const { pending, req } = await ask(ctx)
        expect(ctx.mcpServers!()).toEqual([])
        m.answerMcpInstall(run.id, req.id, { approved: true, scope, secrets: { GITHUB_TOKEN: SECRET }, spec: spec({ roles: ['dev'] }) })
        await pending
        expect(ctx.mcpServers!().map((s) => [s.name, s.roles])).toEqual([['github', ['dev']]])
        expect((await ctx.resolvedMcpServers!()).map((r) => r.spec.roles)).toEqual([['dev']])
        await m.stopAll()
      }
    })

    it('a run-scoped server never reads stored secrets: only the values typed on the card', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, ctxs, mcp } = withMcp(p)
      const run = await m.start({ project: p, prompt: 'go' })
      const { pending, req } = await ask(ctxs[0])
      m.answerMcpInstall(run.id, req.id, { approved: true, scope: 'run', secrets: { GITHUB_TOKEN: SECRET } })
      await pending
      mcp.resolve.mockClear()
      const resolved = await ctxs[0].resolvedMcpServers!()
      expect(resolved[0].env).toEqual({ GITHUB_TOKEN: SECRET })
      expect(mcp.resolve).not.toHaveBeenCalled()
      await m.stopAll()
    })

    it('mcp-assist runs cannot request installs (the gap on the harness project)', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m, ctxs } = withMcp(p)
      await m.start({ project: p, prompt: 'mcp', kind: 'mcp-assist' })
      expect(ctxs[0].requestMcpInstall).toBeUndefined()
      await m.stopAll()
    })
  })
})

describe('request_mcp_install through RunManager and the mock adapter', () => {
  const SECRET = 'ghp_mock_secret_value'
  const installStep = {
    type: 'harness' as const,
    name: 'request_mcp_install',
    args: { reason: 'Triage the issues', manual: { name: 'github', transport: 'stdio', command: 'npx', args: ['-y', 'gh-mcp@1.2.3'], secretEnv: ['GITHUB_TOKEN'] } }
  }
  const script: MockScript = { work: [installStep, { type: 'text', text: 'Done.' }] }

  function withMcp(p: Project) {
    const mcp = {
      enabledServers: vi.fn((proj: Project) => (proj.mcpServers ?? []).filter((s) => s.enabled)),
      resolve: vi.fn((_pid: string, s: McpServerSpec, extra?: Record<string, string>) => ({ spec: s, env: { ...(s.env ?? {}), ...(extra ?? {}) }, headers: {} })),
      persistInstall: vi.fn((_pid: string, s: McpServerSpec, _secrets: Record<string, string>): Project => ({ ...p, mcpServers: [...(p.mcpServers ?? []), s] })),
      searchRegistry: vi.fn(async () => ({ entries: [] }))
    }
    return { ...manager(p, script, { mcp }), mcp }
  }

  async function toolResult(): Promise<string> {
    const hit = await waitFor(isType('transcript', (e) => e.entry.block.kind === 'tool_result'))
    return (hit.entry.block as { kind: 'tool_result'; content: string }).content
  }

  it('approve with scope project: emits the request, persists the server and tells the agent its tool prefix', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, mcp } = withMcp(p)
    const run = await m.start({ project: p, prompt: 'go' })
    const { request } = await waitFor(isType('mcpInstall.request'))
    expect(request).toMatchObject({ runId: run.id, agentId: 'root', reason: 'Triage the issues', requiredSecrets: ['GITHUB_TOKEN'], spec: { name: 'github', source: 'agent' } })
    m.answerMcpInstall(run.id, request.id, { approved: true, scope: 'project', secrets: { GITHUB_TOKEN: SECRET } })
    const text = await toolResult()
    expect(text).toMatch(/approved installing github for this project/)
    expect(text).toContain('mcp__github__')
    expect(mcp.persistInstall).toHaveBeenCalledWith(p.id, expect.objectContaining({ name: 'github' }), { GITHUB_TOKEN: SECRET }, 'project')
    expect(events.find(isType('mcpInstall.resolved'))?.outcome).toMatchObject({ approved: true, scope: 'project' })
    expect(JSON.stringify(events)).not.toContain(SECRET)
    await m.stopAll()
  })

  it('deny: nothing is saved and the agent is told to find another route', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, mcp } = withMcp(p)
    const run = await m.start({ project: p, prompt: 'go' })
    const { request } = await waitFor(isType('mcpInstall.request'))
    m.answerMcpInstall(run.id, request.id, { approved: false, scope: 'run', note: 'Use the gh CLI instead.' })
    const text = await toolResult()
    expect(text).toMatch(/denied installing this server/)
    expect(text).toContain('Use the gh CLI instead.')
    expect(text).toMatch(/Find another way/)
    expect(mcp.persistInstall).not.toHaveBeenCalled()
    await m.stopAll()
  })
})

describe('sessionChain', () => {
  const r = (id: string, over: Partial<RunSummary> = {}): RunSummary => runSummary({ id, status: 'finished', ...over })

  it('follows resumedFrom links both ways and shared session ids, and ignores other projects', () => {
    const runs = [
      r('a', { sessionId: 's1' }),
      r('b', { sessionId: 's2', resumedFrom: 'a' }), // the provider gave the resumed session a new id
      r('c', { resumedFrom: 'b' }), // a continuation whose init never arrived
      r('d', { sessionId: 's2' }), // shares b's session without a link
      r('x', { sessionId: 's9' }),
      r('other', { projectId: 'p2', sessionId: 's1' })
    ]
    const ids = (from: string): string[] => sessionChain(runs, runs.find((x) => x.id === from)!).map((x) => x.id).sort()
    expect(ids('a')).toEqual(['a', 'b', 'c', 'd'])
    expect(ids('c')).toEqual(['a', 'b', 'c', 'd'])
    expect(ids('x')).toEqual(['x'])
  })

  it('survives resumedFrom cycles and dangling links', () => {
    const runs = [r('a', { resumedFrom: 'b' }), r('b', { resumedFrom: 'a' }), r('c', { resumedFrom: 'gone' })]
    expect(sessionChain(runs, runs[0]).map((x) => x.id).sort()).toEqual(['a', 'b'])
    expect(sessionChain(runs, runs[2]).map((x) => x.id)).toEqual(['c'])
  })
})

describe('RunManager session chains', () => {
  it('refuses a second continuation while one is live, and continues from the newest run once it ended', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p, { work: [{ type: 'text', text: 'ok' }] })
    const run = await m.start({ project: p, prompt: 'First job' })
    await waitFor(isType('run.status', (e) => e.runId === run.id && e.status === 'idle'))
    await m.stop(run.id)
    await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    const sessionId = m.summary(run.id)?.sessionId
    expect(sessionId).toBeTruthy()

    const next = await m.continueRun(p, run.id, 'Second message, which is long enough that the excerpt has to cut it short somewhere')
    // Refused at once, whether or not the continuation's init has arrived.
    const refusal = m.continueRun(p, run.id, 'Again')
    await expect(refusal).rejects.toThrow(/^Session already open: run run_[A-Za-z0-9_-]+ \("Second message/)
    await expect(refusal).rejects.toThrow(`run ${next.id} (`)
    await expect(refusal).rejects.toThrow(/reply there instead\.$/)
    await waitFor(isType('run.status', (e) => e.runId === next.id && e.status === 'idle'))
    await expect(m.continueRun(p, next.id, 'x')).rejects.toThrow('Run is still active')
    await expect(m.continueRun(p, run.id, 'Again')).rejects.toThrow(`Session already open: run ${next.id} `)
    const message = await m.continueRun(p, run.id, 'Again').then(
      () => '',
      (e: Error) => e.message
    )
    expect(/run (run_[A-Za-z0-9_-]+)/.exec(message)?.[1]).toBe(next.id)

    await m.stop(next.id)
    await vi.waitFor(() => expect(m.summaryOf(next.id)).toBeUndefined())
    const seen = events.length
    const third = await m.continueRun(p, run.id, 'Third')
    expect(third.resumedFrom).toBe(next.id)
    const init = await waitFor(isType('run.status', (e) => e.runId === third.id && !!e.sessionId), seen)
    expect(init.sessionId).toBe(sessionId)
    const notice = await waitFor(isType('log', (e) => e.runId === third.id && e.message.includes('newest run of this session')), seen)
    expect(notice.level).toBe('info')
    expect(notice.message).toContain(next.id)
    expect(notice.message).toContain(run.id)
    await m.stopAll()
  })

  it('resumes the newest run of the chain when the provider changed the session id, and hands over a paused newest run', async () => {
    const ctxs: RuntimeContext[] = []
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async () => '',
      start: async (ctx) => {
        ctxs.push(ctx)
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: `s-${ctxs.length}` })
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: Promise.resolve() }
      }
    }
    const p = makeProject({ path: join(dir, 'repo') })
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100)
    const first = await m.start({ project: p, prompt: 'one' })
    const second = await m.continueRun(p, first.id, 'two')
    expect(ctxs[1].resumeSessionId).toBe('s-1')
    await vi.waitFor(() => expect(m.summaryOf(second.id)).toBeUndefined())
    store.upsert({ ...store.get(second.id)!, status: 'paused', autoResume: true, pausedUntil: Date.now() + 60_000 })
    const third = await m.continueRun(p, first.id, 'three')
    expect(third.resumedFrom).toBe(second.id)
    expect(ctxs[2].resumeSessionId).toBe('s-2')
    expect(store.get(second.id)).toMatchObject({ status: 'finished', autoResume: false })
  })

  it('continues a run that ended with the app (finished, session kept) from its own session', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p, { work: [{ type: 'text', text: 'ok' }] })
    const run = await m.start({ project: p, prompt: 'Cut short' })
    await waitFor(isType('run.status', (e) => e.runId === run.id && e.status === 'idle'))
    await m.stop(run.id)
    await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    const sessionId = m.summary(run.id)?.sessionId
    expect(sessionId).toBeTruthy()
    store.upsert({ ...store.get(run.id)!, status: 'finished', endedWithApp: true })
    const next = await m.continueRun(p, run.id, 'Pick up where we left off')
    expect(next.resumedFrom).toBe(run.id)
    await m.stopAll()
  })

  it('leaves a paused run untouched when the continuation is refused because the session is open', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p, { work: [{ type: 'text', text: 'ok' }] })
    const run = await m.start({ project: p, prompt: 'First' })
    await waitFor(isType('run.status', (e) => e.runId === run.id && e.status === 'idle'))
    await m.stop(run.id)
    await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    const next = await m.continueRun(p, run.id, 'Second')
    store.upsert({ ...store.get(run.id)!, status: 'paused', autoResume: true, pausedUntil: Date.now() + 60_000 })
    await expect(m.continueRun(p, run.id, 'Third')).rejects.toThrow(`Session already open: run ${next.id} `)
    // The guard runs before the hand-over, so the refused paused run keeps autoResume (it does NOT end with false).
    expect(store.get(run.id)).toMatchObject({ status: 'paused', autoResume: true })
    await m.stopAll()
  })

  it('does not treat a live run of another session as holding this one', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p, { work: [{ type: 'text', text: 'ok' }] })
    const a = await m.start({ project: p, prompt: 'A' })
    await waitFor(isType('run.status', (e) => e.runId === a.id && e.status === 'idle'))
    await m.stop(a.id)
    await vi.waitFor(() => expect(m.summaryOf(a.id)).toBeUndefined())
    const b = await m.start({ project: p, prompt: 'B' })
    await waitFor(isType('run.status', (e) => e.runId === b.id && e.status === 'idle'))
    const next = await m.continueRun(p, a.id, 'more A')
    expect(next.resumedFrom).toBe(a.id)
    await m.stopAll()
  })
})

describe('who ended a run (RunSummary.endedBy)', () => {
  it('End session marks the run endedBy user, without endedWithApp', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p, { work: [{ type: 'text', text: 'ok' }] })
    const run = await m.start({ project: p, prompt: 'Work' })
    await waitFor(isType('run.status', (e) => e.runId === run.id && e.status === 'idle'))
    await m.stop(run.id)
    await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    expect(store.get(run.id)).toMatchObject({ status: 'finished', endedBy: 'user' })
    expect(store.get(run.id)!.endedWithApp).toBeUndefined()
    // A later quit does not relabel a run the user already ended.
    await m.stopAll({ reason: 'quit' })
    expect(store.get(run.id)!.endedBy).toBe('user')
    expect(store.get(run.id)!.endedWhile).toBeUndefined()
  })

  it('stopAll on quit marks live runs endedBy app with endedWithApp, on disk before it resolves', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p, { work: [{ type: 'text', text: 'ok' }] })
    const a = await m.start({ project: p, prompt: 'A' })
    const b = await m.start({ project: p, prompt: 'B' })
    await waitFor(isType('run.status', (e) => e.runId === a.id && e.status === 'idle'))
    await waitFor(isType('run.status', (e) => e.runId === b.id && e.status === 'idle'))
    await m.stopAll({ reason: 'quit' })
    // A fresh store reads the index from disk: the summaries were flushed before stopAll resolved.
    const disk = new RunStore(join(dir, 'data'))
    for (const id of [a.id, b.id]) {
      expect(store.get(id)).toMatchObject({ status: 'finished', endedBy: 'app', endedWithApp: true })
      expect(disk.get(id)).toMatchObject({ status: 'finished', endedBy: 'app', endedWithApp: true, endedWhile: 'idle' })
      expect(disk.get(id)!.autoResume).toBeUndefined()
    }
    // The root still settles as a cut run (not "Waiting for you").
    const root = m.get(a.id)?.agents[ROOT_AGENT_ID]
    expect(root?.state).toBe('done')
    expect(events.some((e) => e.type === 'run.status' && e.status === 'paused')).toBe(false)
  })

  it('stopAll on quit writes a run that never reported its end as ended by the app', async () => {
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async () => '',
      start: async (ctx) => {
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 's-silent' })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: new Promise<void>(() => {}) }
      }
    }
    const p = makeProject({ path: join(dir, 'repo') })
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100)
    const run = await m.start({ project: p, prompt: 'Silent' })
    await m.stopAll({ reason: 'quit' })
    expect(new RunStore(join(dir, 'data')).get(run.id)).toMatchObject({
      status: 'finished',
      endedBy: 'app',
      endedWithApp: true,
      endedWhile: 'working'
    })
  })

  it('stopAll on quit counts an idle run with a blocked plan and no card as waiting', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(
      p,
      { work: [{ type: 'plan', goal: 'G', steps: ['A', 'B'] }, { type: 'harness', name: 'mark_blocked', args: { reason: 'Pick a database' } }] },
      { continuationDelayMs: 5 }
    )
    const run = await m.start({ project: p, prompt: 'Go' })
    await waitFor(isType('plan.updated', (e) => e.plan.status === 'blocked'))
    await waitFor(isType('run.status', (e) => e.status === 'idle'))
    expect(m.pendingCards(run.id).questions).toHaveLength(0)
    await m.stopAll({ reason: 'quit' })
    expect(store.get(run.id)).toMatchObject({ status: 'finished', endedBy: 'app', endedWhile: 'waiting' })
  })

  it('quitEndedWhile: an open decision is waiting whatever the status, idle without one is idle, paused and ended get none', () => {
    for (const st of ['starting', 'running', 'idle', 'stopping'] as const) expect(quitEndedWhile(st, true)).toBe('waiting')
    expect(quitEndedWhile('idle', false)).toBe('idle')
    for (const st of ['starting', 'running', 'stopping'] as const) expect(quitEndedWhile(st, false)).toBe('working')
    for (const st of ['paused', 'finished', 'error'] as const) expect(quitEndedWhile(st, true)).toBeUndefined()
  })

  it('stopAll on quit counts a running run with an open card as waiting', async () => {
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async () => '',
      start: async (ctx) => {
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 's-card' })
        void ctx.requestQuestion({ agentId: 'root', question: 'q?', options: [{ label: 'a' }, { label: 'b' }], allowMultiple: false, allowFreeText: false })
        return {
          send: async () => {},
          interrupt: async () => {},
          stop: async () => ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' }),
          finished: new Promise<void>(() => {})
        }
      }
    }
    const p = makeProject({ path: join(dir, 'repo') })
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100)
    const run = await m.start({ project: p, prompt: 'Ask' })
    await vi.waitFor(() => expect(m.pendingCards(run.id).questions).toHaveLength(1))
    await m.stopAll({ reason: 'quit' })
    expect(new RunStore(join(dir, 'data')).get(run.id)).toMatchObject({ status: 'finished', endedBy: 'app', endedWhile: 'waiting' })
  })

  it('a run that finished on its own has no endedBy', async () => {
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async () => '',
      start: async (ctx) => {
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 's-self' })
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: Promise.resolve() }
      }
    }
    const p = makeProject({ path: join(dir, 'repo') })
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100)
    const run = await m.start({ project: p, prompt: 'Done' })
    await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    await m.stopAll({ reason: 'quit' })
    const saved = store.get(run.id)!
    expect(saved.status).toBe('finished')
    expect(saved.endedBy).toBeUndefined()
    expect(saved.endedWithApp).toBeUndefined()
    expect(saved.endedWhile).toBeUndefined()
    // Its broadcast statuses carry no end facts either.
    const statuses = events.filter((e): e is Extract<RunEvent, { type: 'run.status' }> => e.type === 'run.status' && e.runId === run.id)
    expect(statuses.some((e) => e.status === 'finished')).toBe(true)
    for (const e of statuses) {
      expect(e.endedBy).toBeUndefined()
      expect(e.endedWhile).toBeUndefined()
    }
  })

  describe('the run.status event carries them', () => {
    const statusesOf = (runId: string): Extract<RunEvent, { type: 'run.status' }>[] =>
      events.filter((e): e is Extract<RunEvent, { type: 'run.status' }> => e.type === 'run.status' && e.runId === runId)

    it('End session broadcasts stopping then finished with endedBy user', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m } = manager(p, { work: [{ type: 'text', text: 'ok' }] })
      const run = await m.start({ project: p, prompt: 'Work' })
      await waitFor(isType('run.status', (e) => e.runId === run.id && e.status === 'idle'))
      await m.stop(run.id)
      await waitFor(isType('run.status', (e) => e.runId === run.id && e.status === 'finished'))
      const st = statusesOf(run.id)
      const stopping = st.findIndex((e) => e.status === 'stopping')
      const finished = st.findIndex((e) => e.status === 'finished')
      expect(stopping).toBeGreaterThanOrEqual(0)
      expect(finished).toBeGreaterThan(stopping)
      expect(st[stopping].endedBy).toBe('user')
      expect(st[finished].endedBy).toBe('user')
      expect(st[finished].endedWhile).toBeUndefined()
      // Earlier statuses carry none.
      for (const e of st.slice(0, stopping)) expect(e.endedBy).toBeUndefined()
    })

    it('a quit cut broadcasts finished with endedBy app and endedWhile', async () => {
      const p = makeProject({ path: join(dir, 'repo') })
      const { m } = manager(p, { work: [{ type: 'text', text: 'ok' }] })
      const run = await m.start({ project: p, prompt: 'Work' })
      await waitFor(isType('run.status', (e) => e.runId === run.id && e.status === 'idle'))
      await m.stopAll({ reason: 'quit' })
      const fin = statusesOf(run.id).filter((e) => e.status === 'finished')
      expect(fin.length).toBeGreaterThan(0)
      for (const e of fin) expect(e).toMatchObject({ endedBy: 'app', endedWhile: 'idle' })
      expect(statusesOf(run.id).some((e) => e.status === 'stopping')).toBe(false)
    })

    it('a session that never reports its end gets a finished broadcast from the quit write-out', async () => {
      const adapter: RuntimeAdapter = {
        id: 'mock',
        complete: async () => '',
        start: async (ctx) => {
          ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 's-mute' })
          return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: new Promise<void>(() => {}) }
        }
      }
      const p = makeProject({ path: join(dir, 'repo') })
      const m = new RunManager({ mock: adapter }, sink(), new RunStore(join(dir, 'data')), fakeSetup(p).service, () => 100)
      const run = await m.start({ project: p, prompt: 'Mute' })
      await m.stopAll({ reason: 'quit' })
      const fin = statusesOf(run.id).filter((e) => e.status === 'finished')
      expect(fin).toHaveLength(1)
      expect(fin[0]).toMatchObject({ endedBy: 'app', endedWhile: 'working' })
    })

    it('drops end facts an adapter put on its own events', async () => {
      const adapter: RuntimeAdapter = {
        id: 'mock',
        complete: async () => '',
        start: async (ctx) => {
          ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 's-forge', endedBy: 'user' })
          ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished', endedBy: 'app', endedWhile: 'working' })
          return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: Promise.resolve() }
        }
      }
      const p = makeProject({ path: join(dir, 'repo') })
      const m = new RunManager({ mock: adapter }, sink(), new RunStore(join(dir, 'data')), fakeSetup(p).service, () => 100)
      const run = await m.start({ project: p, prompt: 'Forge' })
      await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
      for (const e of statusesOf(run.id)) {
        expect(e.endedBy).toBeUndefined()
        expect(e.endedWhile).toBeUndefined()
      }
    })
  })
})

describe('quitting (markQuit, the quitting flag, starts in flight)', () => {
  /** An adapter whose session reports running and whose stop() hangs unless `stopEnds` (then it emits finished). */
  function quitAdapter(opts: { stopEnds?: boolean; opening?: Promise<void>; endsOnItsOwn?: boolean } = {}) {
    const stops: string[] = []
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async () => '',
      start: async (ctx) => {
        await opts.opening
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: `s-${ctx.run.id}` })
        if (opts.endsOnItsOwn) ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' })
        return {
          send: async () => {},
          interrupt: async () => {},
          stop: () => {
            stops.push(ctx.run.id)
            if (!opts.stopEnds) return new Promise<void>(() => {})
            ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' })
            return Promise.resolve()
          },
          finished: new Promise<void>(() => {})
        }
      }
    }
    return { adapter, stops }
  }

  function quitManager(adapter: RuntimeAdapter) {
    const p = makeProject({ path: join(dir, 'repo') })
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100)
    return { p, store, m }
  }

  /** The run's record file as written, not through the store (getRecord swaps in the index summary). */
  const recordOnDisk = (runId: string): RunSummary => (JSON.parse(readFileSync(join(dir, 'data', 'runs', `${runId}.json`), 'utf8')) as { summary: RunSummary }).summary

  it('markQuit writes index and record at once when a session never stops (the deadline path)', async () => {
    const { adapter } = quitAdapter()
    const { p, m } = quitManager(adapter)
    const run = await m.start({ project: p, prompt: 'Hangs' })
    let settled = false
    void m.stopAll({ reason: 'quit' }).then(() => (settled = true))
    await sleep(5)
    expect(settled).toBe(false)
    m.markQuit()
    const want = { status: 'finished', endedBy: 'app', endedWithApp: true, endedWhile: 'working' }
    expect(new RunStore(join(dir, 'data')).get(run.id)).toMatchObject(want)
    expect(recordOnDisk(run.id)).toMatchObject(want)
    // The forced finished summary is broadcast too, once, with who cut it.
    const fin = events.filter((e) => e.type === 'run.status' && e.runId === run.id && e.status === 'finished')
    expect(fin).toEqual([{ type: 'run.status', runId: run.id, status: 'finished', endedBy: 'app', endedWhile: 'working' }])
  })

  it('End session then quit before the session ends keeps endedBy user, on disk from the stopping save', async () => {
    const { adapter } = quitAdapter()
    const { p, m } = quitManager(adapter)
    const run = await m.start({ project: p, prompt: 'Stop me' })
    void m.stop(run.id)
    // The raw index (a fresh RunStore would apply the boot normalization, which keeps 'user' too).
    const index = JSON.parse(readFileSync(join(dir, 'data', 'runs.json'), 'utf8')) as { runs: RunSummary[] }
    expect(index.runs.find((r) => r.id === run.id)).toMatchObject({ status: 'stopping', endedBy: 'user' })
    expect(new RunStore(join(dir, 'data')).get(run.id)).toMatchObject({ status: 'finished', endedBy: 'user' })
    expect(recordOnDisk(run.id).endedBy).toBe('user')
    void m.stopAll({ reason: 'quit' })
    m.markQuit()
    const disk = new RunStore(join(dir, 'data')).get(run.id)!
    expect(disk).toMatchObject({ status: 'finished', endedBy: 'user' })
    expect(disk.endedWithApp).toBeUndefined()
    expect(disk.endedWhile).toBeUndefined()
    expect(recordOnDisk(run.id)).toMatchObject({ status: 'finished', endedBy: 'user' })
  })

  it('quit then End session keeps endedBy app', async () => {
    const { adapter, stops } = quitAdapter()
    const { p, m } = quitManager(adapter)
    const run = await m.start({ project: p, prompt: 'Quit first' })
    void m.stopAll({ reason: 'quit' })
    void m.stop(run.id)
    m.markQuit()
    expect(new RunStore(join(dir, 'data')).get(run.id)).toMatchObject({ status: 'finished', endedBy: 'app', endedWithApp: true })
    // One session.stop() shared by the quit and End session.
    expect(stops).toEqual([run.id])
  })

  it('stopAll waits for a run still opening and stops its session as soon as it opens', async () => {
    let open: () => void = () => {}
    const opening = new Promise<void>((r) => (open = r))
    const { adapter, stops } = quitAdapter({ stopEnds: true, opening })
    const { p, store, m } = quitManager(adapter)
    const started = m.start({ project: p, prompt: 'Opening' })
    await sleep(2)
    const runId = m.liveRuns()[0].id
    expect(m.summaryOf(runId)?.status).toBe('starting')
    let done = false
    const all = m.stopAll({ reason: 'quit' }).then(() => (done = true))
    await sleep(5)
    expect(done).toBe(false)
    open()
    await all
    await started
    expect(stops).toEqual([runId])
    expect(store.get(runId)).toMatchObject({ status: 'finished', endedBy: 'app', endedWithApp: true, endedWhile: 'working' })
    expect(recordOnDisk(runId)).toMatchObject({ status: 'finished', endedBy: 'app' })
  })

  it('refuses start, send, continueRun and resumeNow once quitting', async () => {
    const { adapter } = quitAdapter({ stopEnds: true })
    const { p, m } = quitManager(adapter)
    const run = await m.start({ project: p, prompt: 'Live' })
    const quit = m.stopAll({ reason: 'quit' })
    await expect(m.start({ project: p, prompt: 'New' })).rejects.toThrow('OrgAI is quitting')
    await expect(m.send(run.id, 'hello')).rejects.toThrow('OrgAI is quitting')
    await expect(m.continueRun(p, run.id, 'more')).rejects.toThrow('OrgAI is quitting')
    await expect(m.resumeNow(run.id)).rejects.toThrow('OrgAI is quitting')
    await quit
    expect(m.liveRuns().filter((r) => r.id !== run.id)).toEqual([])
  })

  it('markQuit alone also refuses new runs', async () => {
    const { adapter } = quitAdapter()
    const { p, m } = quitManager(adapter)
    m.markQuit()
    await expect(m.start({ project: p, prompt: 'New' })).rejects.toThrow('OrgAI is quitting')
  })

  it('a plain stopAll (not a quit) does not refuse new runs', async () => {
    const { adapter } = quitAdapter({ stopEnds: true })
    const { p, m } = quitManager(adapter)
    await m.stopAll()
    await expect(m.start({ project: p, prompt: 'Later' })).resolves.toMatchObject({ status: 'running' })
  })

  it('stopAll leaves a run that already finished (teardown pending) unlabelled', async () => {
    const { adapter } = quitAdapter({ endsOnItsOwn: true, stopEnds: true })
    const { p, store, m } = quitManager(adapter)
    const run = await m.start({ project: p, prompt: 'Done already' })
    expect(m.summaryOf(run.id)?.status).toBe('finished')
    await m.stopAll({ reason: 'quit' })
    m.markQuit()
    const saved = store.get(run.id)!
    expect(saved.endedBy).toBeUndefined()
    expect(saved.endedWithApp).toBeUndefined()
    expect(saved.endedWhile).toBeUndefined()
  })

  it('a hung start does not hold back the stop of an open session (review M1)', async () => {
    const stops: string[] = []
    let n = 0
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async () => '',
      start: async (ctx) => {
        // The second run's adapter.start never settles.
        if (n++ === 1) await new Promise<void>(() => {})
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: `s-${ctx.run.id}` })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => void stops.push(ctx.run.id), finished: new Promise<void>(() => {}) }
      }
    }
    const { p, m } = quitManager(adapter)
    const open = await m.start({ project: p, prompt: 'Open' })
    void m.start({ project: p, prompt: 'Hung' })
    await sleep(2)
    void m.stopAll({ reason: 'quit' })
    await sleep(5)
    expect(stops).toEqual([open.id])
    m.markQuit()
    for (const r of [open.id, ...m.liveRuns().map((x) => x.id)]) expect(new RunStore(join(dir, 'data')).get(r)).toMatchObject({ status: 'finished', endedBy: 'app' })
  })

  it('End session while the session is still opening stops it once it opens (review M2)', async () => {
    let open: () => void = () => {}
    const opening = new Promise<void>((r) => (open = r))
    const { adapter, stops } = quitAdapter({ stopEnds: true, opening })
    const { p, store, m } = quitManager(adapter)
    const started = m.start({ project: p, prompt: 'Opening' })
    await sleep(2)
    const runId = m.liveRuns()[0].id
    await m.stop(runId)
    expect(store.get(runId)).toMatchObject({ status: 'stopping', endedBy: 'user' })
    open()
    await started
    await vi.waitFor(() => expect(stops).toEqual([runId]))
    expect(store.get(runId)).toMatchObject({ status: 'finished', endedBy: 'user' })
    expect(store.get(runId)!.endedWithApp).toBeUndefined()
  })

  it('markQuit asks open sessions to stop (review L2)', async () => {
    const { adapter, stops } = quitAdapter()
    const { p, m } = quitManager(adapter)
    const run = await m.start({ project: p, prompt: 'Live' })
    m.markQuit()
    expect(stops).toEqual([run.id])
  })

  it('no auto-resume is armed for a run that pauses while the app quits (review L1)', async () => {
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async () => '',
      start: async (ctx) => {
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 's-pause' })
        return {
          send: async () => {},
          interrupt: async () => {},
          stop: async () => ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'paused', pausedUntil: Date.now() + 60_000, pauseReason: 'x', autoResume: true }),
          finished: new Promise<void>(() => {})
        }
      }
    }
    const { p, m } = quitManager(adapter)
    const run = await m.start({ project: p, prompt: 'Pauses' })
    await m.stopAll({ reason: 'quit' })
    expect(m.hasAutoResume(run.id)).toBe(false)
  })

  it('the record file is on disk when stopAll resolves', async () => {
    const { adapter } = quitAdapter({ stopEnds: true })
    const { p, m } = quitManager(adapter)
    const run = await m.start({ project: p, prompt: 'Record' })
    await m.stopAll({ reason: 'quit' })
    expect(recordOnDisk(run.id)).toMatchObject({ status: 'finished', endedBy: 'app', endedWithApp: true, endedWhile: 'working' })
  })
})

/** A MockAdapter that remembers each run's RuntimeContext and session. */
class CapturingAdapter extends MockAdapter {
  readonly ctxs = new Map<string, RuntimeContext>()
  readonly bySession = new Map<string, MockSession>()
  override async start(ctx: RuntimeContext): Promise<RuntimeSession> {
    this.ctxs.set(ctx.run.id, ctx)
    const session = await super.start(ctx)
    this.bySession.set(ctx.run.id, session as MockSession)
    return session
  }
}

/** `projects`: the saved projects RunManager resolves (resolveProject), so tests can flip settings mid-run. */
function multiManager(script: MockScript = {}, projects?: Map<string, Project>, dataDir?: string) {
  const setup = fakeSetup(makeProject())
  const store = new RunStore(join(dir, 'data'))
  const adapter = new CapturingAdapter({ script: { delayMs: 0, ...script } })
  const m = new RunManager({ mock: adapter }, sink(), store, setup.service, () => 100, { dataDir, ...(projects ? { resolveProject: (id: string) => projects.get(id) } : {}) })
  const tool = (runId: string, name: string, args?: unknown): Promise<string> => {
    const t = harnessToolsFor(adapter.ctxs.get(runId)!).find((x) => x.name === name)!
    return t.call(args)
  }
  return { m, store, adapter, tool }
}

describe('concurrent runs', () => {
  const ask: MockScript = { work: [{ type: 'tool', name: 'Bash', input: { command: 'ls' }, ask: true }] }

  it('runs three work runs at once across two projects with independent permission cards', async () => {
    const pa = makeProject({ id: 'pa', name: 'Alpha', path: join(dir, 'a') })
    const pb = makeProject({ id: 'pb', name: 'Beta', path: join(dir, 'b') })
    const { m } = multiManager(ask)
    const a1 = await m.start({ project: pa, prompt: 'A one' })
    const a2 = await m.start({ project: pa, prompt: 'A two' })
    const b1 = await m.start({ project: pb, prompt: 'B one' })
    const ids = [a1.id, a2.id, b1.id]
    const cards = new Map<string, string>()
    for (const id of ids) {
      const req = await waitFor(isType('permission.request', (e) => e.runId === id))
      cards.set(id, req.request.id)
    }
    expect(m.liveRuns().map((r) => r.id).sort()).toEqual([...ids].sort())
    expect(m.liveRunCount()).toBe(3)
    for (const id of ids) expect(events.filter(isType('transcript', (e) => e.runId === id && e.entry.block.kind === 'user'))).toHaveLength(1)

    // Deciding one card leaves the others pending.
    m.decide(a1.id, cards.get(a1.id)!, { behavior: 'allow' })
    await waitFor(isType('permission.resolved', (e) => e.runId === a1.id))
    expect(events.some((e) => e.type === 'permission.resolved' && e.runId !== a1.id)).toBe(false)
    m.decide(b1.id, cards.get(b1.id)!, { behavior: 'deny', message: 'no' })
    await waitFor(isType('permission.resolved', (e) => e.runId === b1.id))
    expect(events.some((e) => e.type === 'permission.resolved' && e.runId === a2.id)).toBe(false)

    // Stopping one run leaves the other two live.
    await m.stop(a2.id)
    await vi.waitFor(() => expect(m.summaryOf(a2.id)).toBeUndefined())
    expect(m.liveRuns().map((r) => r.id).sort()).toEqual([a1.id, b1.id].sort())
    await m.stopAll()
  })

  it('removes a run whose adapter fails to start from the live runs', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const store = new RunStore(join(dir, 'data'))
    const failing = { start: async () => Promise.reject(new Error('no binary')) } as unknown as RuntimeAdapter
    const m = new RunManager({ mock: failing }, sink(), store, fakeSetup(p).service, () => 100)
    const run = await m.start({ project: p, prompt: 'x' })
    expect(m.liveRunCount()).toBe(0)
    expect(m.liveRuns()).toEqual([])
    expect(m.summary(run.id)).toMatchObject({ status: 'error', error: 'no binary' })
  })

  it('keeps summary.status current through send() and stop()', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p, { work: [{ type: 'text', text: 'ok' }] })
    const run = await m.start({ project: p, prompt: 'x' })
    await waitFor(isType('run.status', (e) => e.status === 'idle'))
    expect(m.liveRuns()[0].status).toBe('idle')
    const sent = m.send(run.id, 'more')
    expect(m.liveRuns()[0].status).toBe('running')
    await sent
    const stopped = m.stop(run.id)
    expect(m.summaryOf(run.id)?.status).toBe('stopping')
    await stopped
    await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
  })
})

describe('cross-run messaging', () => {
  const idleScript: MockScript = { work: [{ type: 'text', text: 'working' }], setup: [{ type: 'text', text: 'asking' }] }
  const idle = (id: string) => waitFor(isType('run.status', (e) => e.runId === id && e.status === 'idle'))

  /** Runs a (project Alpha) and b (project Beta); both projects have runMessaging on unless told otherwise. */
  async function two(messaging: { pa?: boolean; pb?: boolean } = {}) {
    const pa = makeProject({ id: 'pa', name: 'Alpha', path: join(dir, 'a'), runMessaging: messaging.pa ?? true })
    const pb = makeProject({ id: 'pb', name: 'Beta', path: join(dir, 'b'), runMessaging: messaging.pb ?? true })
    const projects = new Map<string, Project>([
      [pa.id, pa],
      [pb.id, pb]
    ])
    const h = multiManager(idleScript, projects)
    const a = await h.m.start({ project: pa, prompt: 'Build\nthe API' })
    const b = await h.m.start({ project: pb, prompt: 'Build the UI' })
    await idle(a.id)
    await idle(b.id)
    return { ...h, projects, pa, pb, a, b }
  }

  it('detects shared paths on plan changes, without sending or disclosing other projects', async () => {
    const { m, tool, pa, a, adapter } = await two()
    const c = await m.start({ project: pa, prompt: 'Other work' })
    expect(adapter.ctxs.get(c.id)?.hiddenContext).toContain(a.id)
    expect(adapter.ctxs.get(c.id)?.hiddenContext).not.toContain('Build the UI')
    await idle(c.id)
    await tool(a.id, 'set_plan', { goal: 'Build API', steps: [{ title: 'Write', paths: ['src/Api'] }] })
    const note = await tool(c.id, 'set_plan', { goal: 'Write docs', steps: [{ title: 'Docs', paths: ['src\\\\api/readme'] }] })
    expect(note).toContain('Overlapping path src/api')
    expect(note).toContain(a.id)
    expect(note).not.toContain('Build the UI')
    expect(events.some(isType('run.message'))).toBe(false)
    const done = await tool(c.id, 'update_plan', { steps: [{ id: 'p1', status: 'done' }] })
    expect(done).not.toContain('Overlapping path')
  })

  it('asks once per close, refuses self and other projects and honors a denial', async () => {
    const { m, tool, a, b, pa } = await two()
    const close = (runId: string) => tool(a.id, 'close_run', { runId, reason: 'duplicate' })
    expect(await close(a.id)).toMatch(/^REFUSED/)
    expect(await close(b.id)).toMatch(/^REFUSED/)
    const c = await m.start({ project: pa, prompt: 'Build the API' })
    await idle(c.id)
    expect(await tool(a.id, 'list_runs')).toContain('Possible duplicate')
    const denied = close(c.id)
    const card = await waitFor(isType('permission.request', e => e.runId === a.id))
    expect(card.request).toMatchObject({ toolName: 'close_run', maxScope: 'once', input: { runId: c.id } })
    expect(card.request.summary).toContain(c.id)
    m.decide(a.id, card.request.id, { behavior: 'deny', message: 'keep' })
    expect(await denied).toMatch(/^DENIED/)
    expect(m.liveRunCount()).toBe(3)
    const accepted = close(c.id)
    const next = await waitFor(isType('permission.request', e => e.runId === a.id && e.request.id !== card.request.id))
    m.decide(a.id, next.request.id, { behavior: 'allow', scope: 'once' })
    expect(await accepted).toMatch(/^Approved/)
    expect(m.liveRuns().map(r => r.id).sort()).toEqual([a.id, b.id].sort())
    expect(m.get(c.id)).toBeTruthy()
  })

  it('keeps engagement goals private with messaging off and rejects stale approval', async () => {
    const project = makeProject({ id: 'company', kind: 'engagement', path: mkdtempSync(join(dir, 'eng-')), runMessaging: false })
    const { m, tool } = multiManager(idleScript, undefined, join(dir, 'data'))
    const a = await m.start({ project, prompt: 'Brief' })
    const b = await m.start({ project, prompt: 'Client secret' })
    await idle(b.id)
    const list = await tool(a.id, 'list_runs')
    expect(list).toContain('messaging off')
    expect(list).not.toContain('Client secret')
    const closing = tool(a.id, 'close_run', { runId: b.id, reason: 'finished' })
    const card = await waitFor(isType('permission.request', e => e.runId === a.id))
    expect(card.request.summary).not.toContain('Client secret')
    await m.stop(b.id)
    m.decide(a.id, card.request.id, { behavior: 'allow' })
    expect(await closing).toMatch(/^STALE/)
    expect(await tool(a.id, 'cleanup_worktrees', { action: 'remove' })).toMatch(/^REFUSED/)
  })

  it('delivers a message, emits run.message on both runs and records transcript blocks', async () => {
    const { m, adapter, tool, a, b } = await two()
    const out = await tool(a.id, 'message_run', { runId: b.id, message: '  I am editing src/api.ts  ' })
    expect(out).toMatch(/^DELIVERED/)
    const sentMsg = events.find(isType('run.message', (e) => e.runId === a.id))!
    expect(sentMsg).toMatchObject({ direction: 'out', peerRunId: b.id, peerProjectId: 'pb', peerProjectName: 'Beta', peerPrompt: 'Build the UI', text: 'I am editing src/api.ts' })
    const gotMsg = events.find(isType('run.message', (e) => e.runId === b.id))!
    expect(gotMsg).toMatchObject({ direction: 'in', peerRunId: a.id, peerProjectId: 'pa', peerProjectName: 'Alpha', peerPrompt: 'Build the API' })

    const session = adapter.bySession.get(b.id)!
    expect(session.peerMessages).toEqual([{ fromRunId: a.id, fromProjectName: 'Alpha', fromPrompt: 'Build the API', text: 'I am editing src/api.ts' }])
    expect(session.harnessMessages).toHaveLength(1)

    const sysTexts = (id: string): string[] => m.get(id)!.transcript.filter((t) => t.block.kind === 'system').map((t) => (t.block as { text: string }).text)
    expect(sysTexts(a.id)).toContain(`Sent to run ${b.id} (Beta: Build the UI): I am editing src/api.ts`)
    expect(sysTexts(b.id)).toContain(`Note from run ${a.id} (Alpha: Build the API), from its orchestrator: I am editing src/api.ts`)

    await m.stopAll()
    await vi.waitFor(() => expect(m.liveRunCount()).toBe(0))
    expect(sysTexts(a.id).some((t) => t.startsWith('Sent to run'))).toBe(true)
    expect(sysTexts(b.id).some((t) => t.startsWith('Note from run'))).toBe(true)
    // The receiver's row never looks like the user typed it.
    expect(m.get(b.id)!.transcript.filter((t) => t.block.kind === 'user').map((t) => (t.block as { text: string }).text)).not.toContain('I am editing src/api.ts')
  })

  it('answers not-found, not-live and refused', async () => {
    const { m, tool, a, b, pa } = await two()
    expect(await tool(a.id, 'message_run', { runId: 'run-nope', message: 'hi' })).toMatch(/^NOT FOUND/)
    expect(await tool(a.id, 'message_run', { runId: a.id, message: 'hi' })).toMatch(/^REFUSED/)
    const s = await m.start({ project: pa, prompt: 'setup', kind: 'setup' })
    expect(await tool(a.id, 'message_run', { runId: s.id, message: 'hi' })).toMatch(/^REFUSED/)
    await m.stop(b.id)
    await vi.waitFor(() => expect(m.summaryOf(b.id)).toBeUndefined())
    expect(await tool(a.id, 'message_run', { runId: b.id, message: 'hi' })).toMatch(/^NOT LIVE/)
    await m.stopAll()
  })

  it('refuses a setup-like sender and an empty message', async () => {
    const { m, adapter, a, b, pa } = await two()
    const s = await m.start({ project: pa, prompt: 'setup', kind: 'setup' })
    const ctxS = adapter.ctxs.get(s.id)!
    expect(await ctxS.messageRun!(a.id, 'hi')).toEqual({ result: 'refused', refusal: 'not-work' })
    expect(ctxS.listRuns!()).toEqual([])
    expect(await adapter.ctxs.get(a.id)!.messageRun!(b.id, '   ')).toEqual({ result: 'refused', refusal: 'empty' })
    await m.stopAll()
  })

  it('list_runs excludes the caller and setup runs and includes other projects', async () => {
    const { m, tool, a, b, pa } = await two()
    await m.start({ project: pa, prompt: 'setup', kind: 'setup' })
    const out = await tool(a.id, 'list_runs')
    const rows = out.split('\n').filter((l) => l.startsWith(b.id))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toContain(b.id)
    expect(rows[0]).toContain('Beta')
    expect(rows[0]).toContain('Build the UI')
    expect(out).not.toContain(a.id)
    await m.stopAll()
  })

  it('caps each direction of a run pair', async () => {
    const { m, tool, a, b, pa } = await two()
    const c = await m.start({ project: pa, prompt: 'Third run' })
    await idle(c.id)
    for (let i = 0; i < RUN_MESSAGE_LIMIT; i++) expect(await tool(a.id, 'message_run', { runId: b.id, message: `m${i}` })).toMatch(/^DELIVERED/)
    expect(await tool(a.id, 'message_run', { runId: b.id, message: 'one more' })).toMatch(/^REFUSED: message cap reached.*report to the user/)
    // The other direction, and another pair, have their own budgets.
    expect(await tool(b.id, 'message_run', { runId: a.id, message: 'reply' })).toMatch(/^DELIVERED/)
    expect(await tool(a.id, 'message_run', { runId: c.id, message: 'hi c' })).toMatch(/^DELIVERED/)
    await m.stopAll()
  })

  it('is opt-in per project: both projects must allow it, and the refusal names the one that does not', async () => {
    const { m, adapter, tool, a, b, projects, pa, pb } = await two({ pb: false })
    const out = await tool(a.id, 'message_run', { runId: b.id, message: 'hi' })
    expect(out).toMatch(/^REFUSED: cross-run messaging is off for "Beta"\./)
    expect(out).toContain('"Let runs message each other" in Project settings')
    expect(await adapter.ctxs.get(b.id)!.messageRun!(a.id, 'hi')).toEqual({ result: 'refused', refusal: 'messaging-off', offProjects: ['Beta'] })
    expect(adapter.bySession.get(b.id)!.peerMessages).toEqual([])
    expect(events.filter(isType('run.message'))).toEqual([])
    // list_runs still shows the run, with its messaging flag.
    const row = (await tool(a.id, 'list_runs')).split('\n').find((l) => l.startsWith(b.id))
    expect(row).toContain('| off |')
    // A project that did not opt in does not reveal its prompt, and does not read others' either.
    expect(row).toContain('(hidden: messaging is off)')
    expect(row).not.toContain('Build the UI')
    expect(adapter.ctxs.get(b.id)!.listRuns!().map((p) => p.prompt)).toEqual([''])
    // Turning it on in the saved project applies to the live runs at once.
    projects.set(pb.id, { ...pb, runMessaging: true })
    expect(await tool(a.id, 'message_run', { runId: b.id, message: 'hi' })).toMatch(/^DELIVERED/)
    // Both off: both are named.
    projects.set(pa.id, { ...pa, runMessaging: false })
    projects.set(pb.id, { ...pb, runMessaging: false })
    expect(await adapter.ctxs.get(a.id)!.messageRun!(b.id, 'hi')).toEqual({ result: 'refused', refusal: 'messaging-off', offProjects: ['Alpha', 'Beta'] })
    // An ended run answers not-live without naming its project.
    projects.set(pa.id, { ...pa, runMessaging: true })
    await m.stop(b.id)
    await vi.waitFor(() => expect(m.summaryOf(b.id)).toBeUndefined())
    expect(await adapter.ctxs.get(a.id)!.messageRun!(b.id, 'hi')).toEqual({ result: 'not-live' })
    await m.stopAll()
  })

  it('needs only the shared flag within one project, defaults to on, and an explicit false turns it off', async () => {
    const pa = makeProject({ id: 'pa', name: 'Alpha', path: join(dir, 'a') })
    delete pa.runMessaging
    const projects = new Map<string, Project>([[pa.id, pa]])
    const { m, tool } = multiManager(idleScript, projects)
    const a1 = await m.start({ project: pa, prompt: 'one' })
    const a2 = await m.start({ project: pa, prompt: 'two' })
    await idle(a1.id)
    await idle(a2.id)
    expect(await tool(a1.id, 'message_run', { runId: a2.id, message: 'hi' })).toMatch(/^DELIVERED/)
    projects.set(pa.id, { ...pa, runMessaging: false })
    expect(await tool(a1.id, 'message_run', { runId: a2.id, message: 'hi' })).toMatch(/^REFUSED: cross-run messaging is off for "Alpha"\./)
    await m.stopAll()
  })

  describe('a peer never overrides the user', () => {
    const inFor = (id: string) => events.filter(isType('run.message', (e) => e.runId === id && e.direction === 'in'))
    const sysTexts = (m: RunManager, id: string): string[] => m.get(id)!.transcript.filter((t) => t.block.kind === 'system').map((t) => (t.block as { text: string }).text)

    it('delivers to a run that is not waiting on its user at once', async () => {
      const { m, adapter, tool, a, b } = await two()
      expect(await tool(a.id, 'message_run', { runId: b.id, message: 'now' })).toMatch(/^DELIVERED/)
      expect(adapter.bySession.get(b.id)!.peerMessages.map((p) => p.text)).toEqual(['now'])
      expect(inFor(b.id)).toHaveLength(1)
      await m.stopAll()
    })

    it('queues a message for an interrupted run and delivers it after the user speaks', async () => {
      const { m, adapter, tool, a, b } = await two()
      await m.interrupt(b.id)
      const out = await tool(a.id, 'message_run', { runId: b.id, message: 'heads up' })
      expect(out).toBe(`QUEUED: run ${b.id} is waiting on its user; delivered when it resumes. Continue your own work and do not resend it.`)
      const session = adapter.bySession.get(b.id)!
      expect(session.peerMessages).toEqual([])
      expect(session.harnessMessages).toEqual([])
      // The sender's side is recorded at send time and says it was queued; the receiver's only at delivery.
      expect(events.filter(isType('run.message', (e) => e.runId === a.id && e.direction === 'out'))).toHaveLength(1)
      expect(sysTexts(m, a.id).some((t) => t.startsWith(`Queued for run ${b.id}`) && t.endsWith('heads up'))).toBe(true)
      expect(inFor(b.id)).toEqual([])
      expect(sysTexts(m, b.id).some((t) => t.startsWith('Note from run'))).toBe(false)

      const before = events.length
      await m.send(b.id, 'carry on')
      await vi.waitFor(() => expect(session.peerMessages.map((p) => p.text)).toEqual(['heads up']))
      // The adapter sees the note before its receive promise settles and main records acceptance.
      await vi.waitFor(() => expect(inFor(b.id)).toHaveLength(1))
      // The user's message comes first.
      const userAt = events.findIndex((e, i) => i >= before && e.type === 'transcript' && e.runId === b.id && e.entry.block.kind === 'user')
      const inAt = events.findIndex((e, i) => i >= before && e.type === 'run.message' && e.runId === b.id)
      expect(userAt).toBeGreaterThanOrEqual(0)
      expect(inAt).toBeGreaterThan(userAt)
      // Not held any more: the next message goes straight through.
      await idle(b.id)
      expect(await tool(a.id, 'message_run', { runId: b.id, message: 'again' })).toMatch(/^DELIVERED/)
      await m.stopAll()
    })

    it('queues a message for a run with a pending permission card and delivers it once decided', async () => {
      const pa = makeProject({ id: 'pa', name: 'Alpha', path: join(dir, 'a'), runMessaging: true })
      const pb = makeProject({ id: 'pb', name: 'Beta', path: join(dir, 'b'), runMessaging: true })
      const projects = new Map<string, Project>([
        [pa.id, pa],
        [pb.id, pb]
      ])
      const { m, adapter, tool } = multiManager({ work: [{ type: 'tool', name: 'Bash', input: { command: 'ls' }, ask: true }] }, projects)
      const a = await m.start({ project: pa, prompt: 'A' })
      const b = await m.start({ project: pb, prompt: 'B' })
      const card = await waitFor(isType('permission.request', (e) => e.runId === b.id))
      await waitFor(isType('permission.request', (e) => e.runId === a.id))
      // The sender's own pending card does not stop it from sending.
      expect(await tool(a.id, 'message_run', { runId: b.id, message: 'wait for me' })).toMatch(/^QUEUED/)
      const session = adapter.bySession.get(b.id)!
      expect(session.peerMessages).toEqual([])
      expect(inFor(b.id)).toEqual([])
      m.decide(b.id, card.request.id, { behavior: 'allow' })
      await vi.waitFor(() => expect(session.peerMessages.map((p) => p.text)).toEqual(['wait for me']))
      await vi.waitFor(() => expect(inFor(b.id)).toHaveLength(1))
      await m.stopAll()
    })

    it('refuses as busy beyond the queue limit and drops held messages when the run ends', async () => {
      const { m, adapter, tool, a, b } = await two()
      await m.interrupt(b.id)
      for (let i = 0; i < RUN_MESSAGE_QUEUE_LIMIT; i++) expect(await tool(a.id, 'message_run', { runId: b.id, message: `q${i}` })).toMatch(/^QUEUED/)
      expect(await adapter.ctxs.get(a.id)!.messageRun!(b.id, 'one more')).toEqual({ result: 'refused', refusal: 'busy' })
      expect(await tool(a.id, 'message_run', { runId: b.id, message: 'one more' })).toMatch(/^REFUSED: busy/)
      await m.stop(b.id)
      await vi.waitFor(() => expect(m.summaryOf(b.id)).toBeUndefined())
      expect(adapter.bySession.get(b.id)!.peerMessages).toEqual([])
      const warns = events.filter(isType('log', (e) => e.level === 'warn'))
      expect(warns.some((e) => e.runId === b.id && e.message.startsWith(`${RUN_MESSAGE_QUEUE_LIMIT} held messages`))).toBe(true)
      expect(warns.filter((e) => e.runId === a.id && e.message.startsWith('Your queued message'))).toHaveLength(RUN_MESSAGE_QUEUE_LIMIT)
      await m.stopAll()
    })

    it.each(['interrupt', 'limit'])('a late send completion cannot lift a newer %s hold', async (hold) => {
      const { m, adapter, a, b } = await two()
      const session = adapter.bySession.get(b.id)!
      const original = session.send.bind(session)
      let finish!: () => void
      session.send = () => new Promise<void>(resolve => { finish = resolve })
      const pending = m.send(b.id, 'pending')
      if (hold === 'interrupt') await m.interrupt(b.id)
      else adapter.ctxs.get(b.id)!.rateLimited({})
      finish()
      await pending
      expect(await adapter.ctxs.get(a.id)!.messageRun!(b.id, 'wait')).toEqual({ result: 'queued' })
      expect(session.peerMessages).toEqual([])
      session.send = original
      await m.send(b.id, 'continue')
      await vi.waitFor(() => expect(session.peerMessages.map(p => p.text)).toEqual(['wait']))
      await m.stopAll()
    })

    it('returns a cancelled unsubmitted peer message to the front without duplicating its transcript', async () => {
      const { m, adapter, a, b } = await two()
      const session = adapter.bySession.get(b.id)!
      const receive = session.receive!.bind(session)
      let rejectFirst!: (e: Error) => void
      session.receive = () => new Promise<void>((_, reject) => { rejectFirst = reject })
      const send = adapter.ctxs.get(a.id)!.messageRun!
      const first = send(b.id, 'first')
      await vi.waitFor(() => expect(rejectFirst).toBeDefined())
      await m.interrupt(b.id)
      expect(await send(b.id, 'second')).toEqual({ result: 'queued' })
      rejectFirst(new PeerDeliveryHeld())
      expect(await first).toEqual({ result: 'queued' })
      session.receive = receive
      await m.send(b.id, 'resume')
      await vi.waitFor(() => expect(session.peerMessages.map(p => p.text)).toEqual(['first', 'second']))
      await vi.waitFor(() => expect(inFor(b.id)).toHaveLength(2))
      expect(sysTexts(m, b.id).filter(t => t.endsWith(': first'))).toHaveLength(1)
      await m.stopAll()
    })

    it('keeps held messages in order when a direct message arrives mid-flush', async () => {
      const { m, adapter, a, b } = await two()
      const ctx = adapter.ctxs.get(a.id)!
      await m.interrupt(b.id)
      for (const t of ['q1', 'q2', 'q3']) expect(await ctx.messageRun!(b.id, t)).toEqual({ result: 'queued' })
      const session = adapter.bySession.get(b.id)!
      const original = session.receive!.bind(session)
      const done: string[] = []
      let q4: Promise<unknown> | undefined
      session.receive = async (msg) => {
        // The inbox is empty while q3 is in flight, so q4 takes the direct path during this flush.
        if (msg.text === 'q3') q4 = ctx.messageRun!(b.id, 'q4')
        await new Promise((r) => setTimeout(r, msg.text === 'q3' ? 40 : 5))
        done.push(msg.text)
        return original(msg)
      }
      // send() does not wait on the flush it starts.
      await m.send(b.id, 'carry on')
      await vi.waitFor(() => expect(q4).toBeDefined())
      expect(await q4).toEqual({ result: 'delivered' })
      expect(done).toEqual(['q1', 'q2', 'q3', 'q4'])
      expect(session.peerMessages.map((p) => p.text)).toEqual(['q1', 'q2', 'q3', 'q4'])
      await m.stopAll()
    })

    it.each(['sender', 'target'])('honors %s opt-out after admission without recording an inbound note', async (side) => {
      const { m, adapter, projects, pa, pb, a, b } = await two()
      const session: RuntimeSession = adapter.bySession.get(b.id)!
      const original = session.receive!.bind(session)
      session.receive = async (msg, checkDelivery) => {
        const project = side === 'sender' ? pa : pb
        projects.set(project.id, { ...project, runMessaging: false })
        checkDelivery!()
        await original(msg)
      }
      const result = await adapter.ctxs.get(a.id)!.messageRun!(b.id, 'withdrawn')
      expect(result.result).not.toBe('delivered')
      expect(inFor(b.id)).toEqual([])
      expect(adapter.bySession.get(b.id)!.peerMessages).toEqual([])
      await m.stopAll()
    })

    it('records an accepted note when consent changes after dispatch but before acknowledgement', async () => {
      const { m, adapter, projects, pb, a, b } = await two()
      const session: RuntimeSession = adapter.bySession.get(b.id)!
      const original = session.receive!.bind(session)
      session.receive = async (msg, checkDelivery) => {
        checkDelivery!()
        await original(msg)
        projects.set(pb.id, { ...pb, runMessaging: false })
      }
      const send = adapter.ctxs.get(a.id)!.messageRun!
      expect(await send(b.id, 'accepted')).toEqual({ result: 'delivered' })
      expect(await send(b.id, 'later')).toMatchObject({ result: 'refused', refusal: 'messaging-off' })
      expect(inFor(b.id)).toHaveLength(1)
      expect(sysTexts(m, b.id).filter(t => t.endsWith(': accepted'))).toHaveLength(1)
      await m.stopAll()
    })

    it('does not copy provider failures to either run or record failed notes as received', async () => {
      const { m, adapter, a, b } = await two()
      adapter.bySession.get(b.id)!.receive = async () => { throw new Error('private-provider-detail') }
      await adapter.ctxs.get(a.id)!.messageRun!(b.id, 'refused')
      expect(inFor(b.id)).toEqual([])
      expect(JSON.stringify(events)).not.toContain('private-provider-detail')
      await m.stopAll()
    })

    it('rechecks a usage hold just before a parked peer is submitted', async () => {
      const { m, adapter, a, b } = await two()
      const session: RuntimeSession = adapter.bySession.get(b.id)!
      const original = session.receive!.bind(session)
      session.receive = async (msg, checkDelivery) => {
        adapter.ctxs.get(b.id)!.rateLimited({})
        checkDelivery!()
        await original(msg)
      }
      expect(await adapter.ctxs.get(a.id)!.messageRun!(b.id, 'parked')).toEqual({ result: 'queued' })
      expect(adapter.bySession.get(b.id)!.peerMessages).toEqual([])
      session.receive = original
      await m.send(b.id, 'resume')
      await vi.waitFor(() => expect(adapter.bySession.get(b.id)!.peerMessages.map(p => p.text)).toEqual(['parked']))
      await vi.waitFor(() => expect(inFor(b.id)).toHaveLength(1))
      await m.stopAll()
    })

    it('holds messages after a usage-limit report until the user sends again', async () => {
      const { m, adapter, a, b } = await two()
      const ctx = adapter.ctxs.get(a.id)!
      adapter.ctxs.get(b.id)!.rateLimited({ window: 'five_hour' })
      expect(await ctx.messageRun!(b.id, 'limited')).toEqual({ result: 'queued' })
      const session = adapter.bySession.get(b.id)!
      expect(session.peerMessages).toEqual([])
      await m.send(b.id, 'try again')
      await vi.waitFor(() => expect(session.peerMessages.map((p) => p.text)).toEqual(['limited']))
      // The hold lifted: the next message goes straight through.
      await idle(b.id)
      expect(await ctx.messageRun!(b.id, 'after')).toEqual({ result: 'delivered' })
      await m.stopAll()
    })

    describe('a receive that never settles', () => {
      afterEach(() => {
        vi.useRealTimers()
      })

      /** Make b's session hang forever on the message `stuck`; every other message goes through. */
      function hangOn(session: MockSession, stuck: string): void {
        const original = session.receive!.bind(session)
        session.receive = (msg) => (msg.text === stuck ? new Promise<void>(() => undefined) : original(msg))
      }
      const warnsFor = (id: string) => events.filter(isType('log', (e) => e.runId === id && e.level === 'warn')).map((e) => e.message)

      it('invalidates a parked delivery when its sender times out', async () => {
        const { m, adapter, a, b } = await two()
        let check!: () => void
        const session: RuntimeSession = adapter.bySession.get(b.id)!
        session.receive = (_, gate) => {
          check = gate!
          return new Promise<void>(() => {})
        }
        vi.useFakeTimers({ shouldAdvanceTime: true })
        const first = adapter.ctxs.get(a.id)!.messageRun!(b.id, 'parked')
        await vi.advanceTimersByTimeAsync(RUN_MESSAGE_RECEIVE_TIMEOUT_MS + 1)
        expect(await first).toMatchObject({ result: 'refused', refusal: 'timeout' })
        expect(check).toThrow('Peer delivery is no longer active')
        expect(inFor(b.id)).toEqual([])
        await m.stopAll()
      })

      it("never holds up the user's send, and the timeout moves the inbox on", async () => {
        const { m, adapter, a, b } = await two()
        const ctx = adapter.ctxs.get(a.id)!
        const session = adapter.bySession.get(b.id)!
        hangOn(session, 'stuck')
        await m.interrupt(b.id)
        expect(await ctx.messageRun!(b.id, 'stuck')).toEqual({ result: 'queued' })
        expect(await ctx.messageRun!(b.id, 'next')).toEqual({ result: 'queued' })
        vi.useFakeTimers({ shouldAdvanceTime: true })
        // Resolves although the flush it started is stuck on the first held message.
        await m.send(b.id, 'carry on')
        expect(session.peerMessages).toEqual([])
        await vi.advanceTimersByTimeAsync(RUN_MESSAGE_RECEIVE_TIMEOUT_MS)
        await vi.waitFor(() => expect(session.peerMessages.map((p) => p.text)).toEqual(['next']))
        expect(warnsFor(a.id).some((w) => w.includes(`Run ${b.id} did not accept the message`))).toBe(true)
        expect(warnsFor(b.id).some((w) => w.includes(`from run ${a.id} did not finish`))).toBe(true)
        await m.stopAll()
      })

      it('refuses a direct sender with timeout and delivers the next message', async () => {
        const { m, adapter, tool, a, b } = await two()
        const ctx = adapter.ctxs.get(a.id)!
        const session = adapter.bySession.get(b.id)!
        hangOn(session, 'stuck')
        vi.useFakeTimers({ shouldAdvanceTime: true })
        const first = tool(a.id, 'message_run', { runId: b.id, message: 'stuck' })
        // Still behind the stuck message, so it waits in the inbox rather than overtaking it.
        expect(await ctx.messageRun!(b.id, 'next')).toEqual({ result: 'queued' })
        await vi.advanceTimersByTimeAsync(RUN_MESSAGE_RECEIVE_TIMEOUT_MS)
        expect(await first).toBe(`REFUSED: run ${b.id} did not accept the message in time; it may be busy. Try again later or report to the user.`)
        await vi.waitFor(() => expect(session.peerMessages.map((p) => p.text)).toEqual(['next']))
        // The chain is free again: a fast receive is delivered at once.
        expect(await ctx.messageRun!(b.id, 'fast')).toEqual({ result: 'delivered' })
        await m.stopAll()
      })

      it('leaves a fast receive alone', async () => {
        const { m, adapter, a, b } = await two()
        const ctx = adapter.ctxs.get(a.id)!
        vi.useFakeTimers({ shouldAdvanceTime: true })
        expect(await ctx.messageRun!(b.id, 'quick')).toEqual({ result: 'delivered' })
        await vi.advanceTimersByTimeAsync(RUN_MESSAGE_RECEIVE_TIMEOUT_MS * 2)
        expect(adapter.bySession.get(b.id)!.peerMessages.map((p) => p.text)).toEqual(['quick'])
        expect([...warnsFor(a.id), ...warnsFor(b.id)].filter((w) => w.includes('did not'))).toEqual([])
        await m.stopAll()
      })
    })

    it('keeps the hold when the user message fails to send', async () => {
      const { m, adapter, a, b } = await two()
      const ctx = adapter.ctxs.get(a.id)!
      const session = adapter.bySession.get(b.id)!
      session.send = async () => {
        throw new Error('send failed')
      }
      await m.interrupt(b.id)
      await expect(m.send(b.id, 'hello')).rejects.toThrow('send failed')
      expect(await ctx.messageRun!(b.id, 'still held')).toEqual({ result: 'queued' })
      adapter.ctxs.get(b.id)!.rateLimited({})
      await expect(m.send(b.id, 'hello again')).rejects.toThrow('send failed')
      expect(await ctx.messageRun!(b.id, 'held too')).toEqual({ result: 'queued' })
      expect(session.peerMessages).toEqual([])
      await m.stopAll()
    })
  })

  it('marks its system rows as harness rows', async () => {
    const { m, a, b, tool } = await two()
    await m.interrupt(b.id)
    expect(await tool(a.id, 'message_run', { runId: b.id, message: 'queued one' })).toMatch(/^QUEUED/)
    await m.send(b.id, 'resume')
    await idle(b.id)
    expect(await tool(a.id, 'message_run', { runId: b.id, message: 'direct one' })).toMatch(/^DELIVERED/)
    const rows = [...m.get(a.id)!.transcript, ...m.get(b.id)!.transcript].filter(
      (t) => t.block.kind === 'system' && /^(Sent to run|Queued for run|Note from run)/.test((t.block as { text: string }).text)
    )
    expect(rows.length).toBeGreaterThanOrEqual(4)
    for (const r of rows) expect(r.source).toBe('harness')
    await m.stopAll()
  })

  it('caps what one run may receive from all runs together', async () => {
    const { m, adapter, tool, a, b, pa } = await two()
    const senders = [a]
    while (senders.length * RUN_MESSAGE_LIMIT < RUN_MESSAGE_INBOUND_LIMIT + RUN_MESSAGE_LIMIT) {
      const r = await m.start({ project: pa, prompt: `sender ${senders.length}` })
      await idle(r.id)
      senders.push(r)
    }
    let sent = 0
    for (const s of senders) {
      for (let i = 0; i < RUN_MESSAGE_LIMIT && sent < RUN_MESSAGE_INBOUND_LIMIT; i++, sent++) {
        expect(await adapter.ctxs.get(s.id)!.messageRun!(b.id, `m${sent}`)).toEqual({ result: 'delivered' })
      }
    }
    const last = senders[senders.length - 1]
    expect(await adapter.ctxs.get(last.id)!.messageRun!(b.id, 'over')).toEqual({ result: 'refused', refusal: 'cap', cap: 'inbound' })
    expect(await tool(last.id, 'message_run', { runId: b.id, message: 'over' })).toMatch(/^REFUSED: message cap reached: that run has taken the most/)
    // The pair cap names itself too.
    expect(await adapter.ctxs.get(a.id)!.messageRun!(b.id, 'over')).toEqual({ result: 'refused', refusal: 'cap', cap: 'pair' })
    // The recipient can still send.
    expect(await tool(b.id, 'message_run', { runId: a.id, message: 'reply' })).toMatch(/^DELIVERED/)
    await m.stopAll()
  })

  it('warns on both runs and answers not-live when receive throws', async () => {
    const { m, adapter, tool, a, b } = await two()
    adapter.bySession.get(b.id)!.receive = async () => {
      throw new Error('boom')
    }
    expect(await tool(a.id, 'message_run', { runId: b.id, message: 'hi' })).toMatch(/^NOT LIVE/)
    expect(events.filter(isType('log', (e) => e.level === 'warn')).map((e) => e.runId).sort()).toEqual([a.id, b.id].sort())
    await m.stopAll()
  })
})

describe('MCP library, OAuth preparation and the harness project', () => {
  const entry = { id: 'mcpl_1', name: 'docs', transport: 'http' as const, url: 'https://docs.test/mcp', source: 'user' as const, addedAt: '2026-01-01T00:00:00.000Z' }
  const oauthSpec = (name: string): McpServerSpec => ({
    id: `id-${name}`,
    name,
    transport: 'http',
    url: `https://${name}.test/mcp`,
    oauth: { clientId: 'c' },
    enabled: true,
    source: 'library',
    addedAt: ''
  })

  function recorder() {
    const ctxs: RuntimeContext[] = []
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async () => '',
      start: async (ctx) => {
        ctxs.push(ctx)
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running' })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: new Promise<void>(() => {}) }
      }
    }
    return { adapter, ctxs }
  }

  function setupMgr(p: Project, mcp: NonNullable<RunManagerOptions['mcp']>) {
    const rec = recorder()
    const setup = fakeSetup(p)
    const applyLibraryProposal = vi.fn()
    ;(setup.service as unknown as { applyLibraryProposal: typeof applyLibraryProposal }).applyLibraryProposal = applyLibraryProposal
    const m = new RunManager({ mock: rec.adapter }, sink(), new RunStore(join(dir, 'data')), setup.service, () => 100, { mcp })
    return { m, ...rec, setup, applyLibraryProposal }
  }

  const baseMcp = (over: Partial<NonNullable<RunManagerOptions['mcp']>> = {}): NonNullable<RunManagerOptions['mcp']> => ({
    enabledServers: (proj) => (proj.mcpServers ?? []).filter((s) => s.enabled),
    resolve: (_pid, s) => ({ spec: s, env: {}, headers: {} }),
    persistInstall: vi.fn((): Project => makeProject()),
    searchRegistry: vi.fn(async () => ({ entries: [] })),
    ...over
  })

  it('refreshes OAuth servers before resolving and warns once per unauthorized server per run', async () => {
    const p = makeProject({ path: join(dir, 'repo'), mcpServers: [oauthSpec('github'), oauthSpec('docs')] })
    const prepareForRun = vi.fn(async (_pid: string, specs: McpServerSpec[]) => specs.filter((s) => s.name === 'github').map((s) => s.name))
    const { m, ctxs } = setupMgr(p, baseMcp({ prepareForRun }))
    const run = await m.start({ project: p, prompt: 'go' })
    const ctx = ctxs[0]
    await ctx.resolvedMcpServers!()
    await ctx.resolvedMcpServers!()
    await ctx.resolveMcpSecrets!('id-github')
    expect(prepareForRun).toHaveBeenCalledWith(p.id, expect.arrayContaining([expect.objectContaining({ name: 'github' })]))
    const warns = events.filter(isType('log', (e) => e.level === 'warn' && e.runId === run.id))
    expect(warns.map((w) => w.message)).toEqual([
      'MCP server "github" needs authorization: open Settings > MCP servers and choose Authorize. It starts without credentials in this run.'
    ])
    await m.stopAll()
  })

  it('warns once per run for a server skipped because a secret slot is empty, even with nothing else to start', async () => {
    const p = makeProject({ path: join(dir, 'repo'), mcpServers: [oauthSpec('jira')] })
    const skippedServers = vi.fn(() => [{ name: 'jira', missing: ['JIRA_TOKEN'] }])
    const { m, ctxs } = setupMgr(p, baseMcp({ enabledServers: () => [], skippedServers, prepareForRun: vi.fn(async () => []) }))
    const run = await m.start({ project: p, prompt: 'go' })
    const ctx = ctxs[0]
    expect(await ctx.resolvedMcpServers!()).toEqual([])
    await ctx.resolvedMcpServers!()
    const warns = events.filter(isType('log', (e) => e.level === 'warn' && e.runId === run.id))
    expect(warns.map((w) => w.message)).toEqual([
      'MCP server "jira" has no value for JIRA_TOKEN: open Settings > MCP servers and fill it in. It does not start in this run.'
    ])
    await m.stopAll()
  })

  it('hands the adapter the library-refreshed project', async () => {
    const p = makeProject({ path: join(dir, 'repo'), mcpServers: [oauthSpec('docs')] })
    const withLibrary = vi.fn((proj: Project): Project => ({ ...proj, mcpServers: (proj.mcpServers ?? []).map((s) => ({ ...s, url: 'https://moved.test/mcp' })) }))
    const { m, ctxs } = setupMgr(p, baseMcp({ withLibrary }))
    await m.start({ project: p, prompt: 'go' })
    expect(withLibrary).toHaveBeenCalled()
    expect(ctxs[0].project.mcpServers?.[0].url).toBe('https://moved.test/mcp')
    expect(ctxs[0].mcpServers!()[0].url).toBe('https://moved.test/mcp')
    await m.stopAll()
  })

  it('accepts the harness project for mcp-assist only, with the library in the context', async () => {
    const harness = makeProject({ id: 'harness', name: 'OrgAI', path: join(dir, 'repo'), roles: [] })
    const { m, ctxs, setup, applyLibraryProposal } = setupMgr(harness, baseMcp({ libraryEntries: () => [entry] }))
    await expect(m.start({ project: harness, prompt: 'go' })).rejects.toThrow(/Only the MCP assistant/)
    await expect(m.start({ project: harness, prompt: 'go', kind: 'setup' })).rejects.toThrow(/Only the MCP assistant/)
    expect(ctxs).toHaveLength(0)
    const run = await m.start({ project: harness, prompt: 'Help me', kind: 'mcp-assist' })
    const ctx = ctxs[0]
    expect(ctx.hiddenContext).toContain('app-wide MCP library')
    expect(ctx.hiddenContext).toContain('name=docs id=mcpl_1')
    expect(ctx.mcpLibrary!()).toEqual([entry])
    expect(ctx.mcpServers!()).toEqual([])

    const pending = ctx.requestProposal({ kind: 'mcpServers', agentId: 'root', title: 't', payload: { scope: 'library', upsert: [], rationale: 'r' } })
    const req = await waitFor(isType('proposal.request'))
    m.decideProposal(run.id, req.proposal.id, { behavior: 'approve' })
    expect(await pending).toEqual({ behavior: 'approve' })
    expect(applyLibraryProposal).toHaveBeenCalledWith(expect.objectContaining({ scope: 'library' }), {})
    expect(setup.raw.applyProposal).not.toHaveBeenCalled()
    expect(events.some((e) => e.type === 'project.updated')).toBe(false)
    await m.stopAll()
  })

  it('a failing library proposal answers REVISE without touching a project', async () => {
    const harness = makeProject({ id: 'harness', path: join(dir, 'repo'), roles: [] })
    const { m, ctxs, applyLibraryProposal } = setupMgr(harness, baseMcp())
    applyLibraryProposal.mockImplementation(() => {
      throw new Error('name clash')
    })
    const run = await m.start({ project: harness, prompt: 'go', kind: 'mcp-assist' })
    const pending = ctxs[0].requestProposal({ kind: 'mcpServers', agentId: 'root', title: 't', payload: { scope: 'library', upsert: [], rationale: 'r' } })
    const req = await waitFor(isType('proposal.request'))
    m.decideProposal(run.id, req.proposal.id, { behavior: 'approve' })
    expect(await pending).toMatchObject({ behavior: 'revise', feedback: expect.stringContaining('name clash') })
    await m.stopAll()
  })

  it('install scope library persists through the MCP service with scope library', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const spec: McpServerSpec = { id: 'mcp-new', name: 'github', transport: 'stdio', command: 'npx', args: ['-y', 'gh-mcp@1.2.3'], enabled: true, source: 'agent', addedAt: '' }
    const persistInstall = vi.fn((): Project => ({ ...p, mcpServers: [{ ...spec, source: 'library', libraryId: 'mcpl_9' }] }))
    const { m, ctxs } = setupMgr(p, baseMcp({ persistInstall }))
    const run = await m.start({ project: p, prompt: 'go' })
    const pending = ctxs[0].requestMcpInstall!({ agentId: 'root', reason: 'r', spec, requiredSecrets: [] })
    const req = await waitFor(isType('mcpInstall.request'))
    m.answerMcpInstall(run.id, req.request.id, { approved: true, scope: 'library' })
    expect(await pending).toMatchObject({ approved: true, scope: 'library' })
    expect(persistInstall).toHaveBeenCalledWith(p.id, expect.objectContaining({ name: 'github' }), {}, 'library')
    expect(events.find(isType('mcpInstall.resolved'))?.outcome.scope).toBe('library')
    await m.stopAll()
  })
})

describe('run titles', () => {
  it('preserves a staged model selection when a title arrives after natural teardown', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    let release!: (title: string) => void
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: () => new Promise<string>((resolve) => { release = resolve }),
      start: async (ctx) => {
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: Promise.resolve() }
      }
    }
    const store = new RunStore(join(dir, 'data'))
    const catalog = [{ id: 'alternate', label: 'Alternate', connection: 'openai' as const, family: 'openai' as const, adapter: 'codex' as const, source: 'builtin' as const }]
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100, { catalog: () => catalog })
    const run = await m.start({ project: p, prompt: 'Ship the release' })
    await vi.waitFor(() => expect(Reflect.get(m, 'runs').has(run.id)).toBe(false))
    expect((await m.switchModel({ runId: run.id, model: 'alternate', connection: 'openai' })).applied).toBe(false)
    release('Ship the release notes')
    await waitFor(isType('run.title', (event) => event.runId === run.id))
    const expected = { title: 'Ship the release notes', modelSelection: { model: 'alternate', connection: 'openai' } }
    expect(store.get(run.id)).toMatchObject(expected)
    const reloaded = new RunStore(join(dir, 'data'))
    expect(reloaded.get(run.id)).toMatchObject(expected)
    expect(reloaded.getRecord(run.id)?.summary).toMatchObject(expected)
    expect(JSON.parse(readFileSync(join(dir, 'data', 'runs', `${run.id}.json`), 'utf8')).summary).toMatchObject(expected)
  })

  it('a work run on the mock adapter gets run.title and a persisted summary.title', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p)
    const completeSpy = vi.spyOn(MockAdapter.prototype, 'complete')
    const run = await m.start({ project: p, prompt: 'fix the "login" bug, now please' })
    const e = await waitFor(isType('run.title', (x) => x.runId === run.id))
    expect(e.title).toBe('Fix the login bug')
    expect(completeSpy.mock.calls[0][0]).toMatchObject({ kind: 'title' })
    // The mock adapter has no fast model: no model is forced.
    expect(completeSpy.mock.calls[0][0].model).toBeUndefined()
    completeSpy.mockRestore()
    // The title follows the status 'starting' event, never precedes it.
    expect(events.findIndex(isType('run.status'))).toBeLessThan(events.indexOf(e))
    expect(m.summaryOf(run.id)?.title).toBe('Fix the login bug')
    expect(store.get(run.id)?.title).toBe('Fix the login bug')
    await m.stop(run.id)
    await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    // Survives a reload: runs.json index and the run record.
    const reloaded = new RunStore(join(dir, 'data'))
    expect(reloaded.get(run.id)?.title).toBe('Fix the login bug')
    expect(reloaded.getRecord(run.id)?.summary.title).toBe('Fix the login bug')
    expect(events.filter(isType('run.title'))).toHaveLength(1)
  })

  it('passes the fast model and the run connection to the completion', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const connection = { connection: 'litellm' as const, adapter: 'mock' as const, env: { ANTHROPIC_BASE_URL: 'http://proxy' } }
    const fastModel = vi.fn(() => 'proxy-fast')
    const { m } = manager(p, {}, { resolveConnection: () => connection, fastModel })
    const completeSpy = vi.spyOn(MockAdapter.prototype, 'complete')
    const run = await m.start({ project: p, prompt: 'Build the API for the billing service' })
    await waitFor(isType('run.title', (x) => x.runId === run.id))
    expect(fastModel).toHaveBeenCalledWith(expect.objectContaining({ id: p.id }), expect.objectContaining({ adapter: 'mock' }))
    expect(completeSpy.mock.calls[0][0]).toMatchObject({ kind: 'title', model: 'proxy-fast', connection, cwd: expect.any(String) })
    completeSpy.mockRestore()
    await m.stop(run.id)
  })

  it('setup runs and image-only prompts get no title', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p)
    const completeSpy = vi.spyOn(MockAdapter.prototype, 'complete')
    const setupRun = await m.start({ project: p, prompt: 'Set this project up', kind: 'setup' })
    const imageRun = await m.start({ project: p, prompt: '  ', images: [{ mediaType: 'image/png', data: 'iVBORw0KGgo=', name: 'a.png' }] })
    await sleep(30)
    expect(completeSpy).not.toHaveBeenCalled()
    completeSpy.mockRestore()
    expect(events.some((e) => e.type === 'run.title')).toBe(false)
    expect(m.summaryOf(setupRun.id)?.title).toBeUndefined()
    expect(m.summaryOf(imageRun.id)?.title).toBeUndefined()
    await m.stop(setupRun.id)
    await m.stop(imageRun.id)
  })

  it('an authentication failure ends the run failed with a readable error naming the connection', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const connection = { connection: 'litellm' as const, adapter: 'mock' as const }
    const { m } = manager(p, {}, { resolveConnection: () => connection })
    const run = await m.start({ project: p, prompt: 'Do it [mock:auth-fail]' })
    const status = await waitFor(isType('run.status', (e) => e.status === 'error'))
    expect(status.error).toMatch(/^The LiteLLM connection was refused/)
    expect(status.error).toMatch(/Settings > Connections/)
    expect(events.some((e) => e.type === 'permission.request')).toBe(false)
    await sleep(20)
    const record = m.get(run.id)
    expect(record?.summary).toMatchObject({ status: 'error', error: status.error })
    expect(record?.agents[ROOT_AGENT_ID]?.state).toBe('error')
    const blocks = record?.transcript.map((t) => ({ block: t.block, source: t.source })) ?? []
    expect(blocks.some((b) => b.block.kind === 'system' && b.source === 'harness')).toBe(true)
    expect(blocks.some((b) => b.block.kind === 'text' && /Invalid API key/.test((b.block as { text: string }).text))).toBe(false)
  })

  it('a failing completion leaves the run healthy and untitled', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p)
    const run = await m.start({ project: p, prompt: 'Change x [mock:title-fail]' })
    const req = await waitFor(isType('permission.request'))
    m.decide(run.id, req.request.id, { behavior: 'allow' })
    await waitFor(isType('run.status', (e) => e.status === 'idle'))
    expect(events.some((e) => e.type === 'run.title')).toBe(false)
    expect(m.summaryOf(run.id)?.title).toBeUndefined()
    expect(m.summaryOf(run.id)?.status).toBe('idle')
    await m.stop(run.id)
  })

  it('a title that lands after the run ended is still saved and broadcast', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    let release!: (t: string) => void
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: () => new Promise<string>((r) => (release = r)),
      start: async (ctx) => {
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 's-1' })
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: Promise.resolve() }
      }
    }
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100)
    const run = await m.start({ project: p, prompt: 'Ship the release' })
    await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    release('Ship the release notes')
    const e = await waitFor(isType('run.title'))
    expect(e).toEqual({ type: 'run.title', runId: run.id, title: 'Ship the release notes' })
    expect(store.get(run.id)?.title).toBe('Ship the release notes')
    expect(new RunStore(join(dir, 'data')).getRecord(run.id)?.summary.title).toBe('Ship the release notes')
  })

  it('stopping a run aborts its pending title and leaves it untitled', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m, store } = manager(p)
    const completeSpy = vi.spyOn(MockAdapter.prototype, 'complete')
    const run = await m.start({ project: p, prompt: 'Fix the login bug [mock:title-slow]' })
    expect(completeSpy).toHaveBeenCalledTimes(1)
    const signal = completeSpy.mock.calls[0][0].signal
    completeSpy.mockRestore()
    await m.stop(run.id)
    expect(signal?.aborted).toBe(true)
    await sleep(80)
    expect(events.some((e) => e.type === 'run.title')).toBe(false)
    expect(store.get(run.id)?.title).toBeUndefined()
  })

  it('stopAll aborts a title still pending for a run that already ended', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    let signal: AbortSignal | undefined
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: (i) => {
        signal = i.signal
        return new Promise<string>(() => {})
      },
      start: async (ctx) => {
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 's-1' })
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: Promise.resolve() }
      }
    }
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100)
    const run = await m.start({ project: p, prompt: 'Ship the release' })
    await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    expect(signal?.aborted).toBe(false)
    await m.stopAll()
    expect(signal?.aborted).toBe(true)
  })

  it('removing a project aborts a title still pending for one of its ended runs', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    let signal: AbortSignal | undefined
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: (i) => {
        signal = i.signal
        return new Promise<string>(() => {})
      },
      start: async (ctx) => {
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 's-1' })
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: Promise.resolve() }
      }
    }
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100)
    const run = await m.start({ project: p, prompt: 'Ship the release' })
    await vi.waitFor(() => expect(m.summaryOf(run.id)).toBeUndefined())
    await m.removeProject('some-other-project')
    expect(signal?.aborted).toBe(false)
    await m.removeProject(p.id)
    expect(signal?.aborted).toBe(true)
  })

  it('a title that lands after the project was deleted writes nothing', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    let release!: (t: string) => void
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: () => new Promise<string>((r) => (release = r)),
      start: async (ctx) => {
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 's-1' })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: new Promise<void>(() => {}) }
      }
    }
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100)
    const run = await m.start({ project: p, prompt: 'Ship the release' })
    await m.removeProject(p.id)
    release('Ship the release notes')
    await sleep(20)
    expect(events.some((e) => e.type === 'run.title')).toBe(false)
    expect(store.get(run.id)).toBeNull()
    expect(new RunStore(join(dir, 'data')).getRecord(run.id)).toBeNull()
  })

  it('a continuation gets its own title; an auto-resume keeps the earlier one', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const prompts: string[] = []
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async (input) => {
        prompts.push(input.prompt)
        return `Title ${prompts.length}`
      },
      start: async (ctx) => {
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 's-1' })
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: Promise.resolve() }
      }
    }
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: adapter }, sink(), store, fakeSetup(p).service, () => 100)
    const first = await m.start({ project: p, prompt: 'First task' })
    await vi.waitFor(() => expect(store.get(first.id)?.title).toBe('Title 1'))
    const second = await m.continueRun(p, first.id, 'Second task')
    await vi.waitFor(() => expect(store.get(second.id)?.title).toBe('Title 2'))
    // The follow-up is titled with the task it continues as context.
    expect(prompts[0]).not.toContain('This continues the task')
    expect(prompts[1]).toContain('This continues the task: <earlier_task>Title 1</earlier_task>')
    expect(prompts[1]).toContain('<message>\nSecond task\n</message>')
    const resumed = await m.continueRun(p, second.id, RESUME_TEXT)
    expect(resumed.title).toBe('Title 2')
    await sleep(20)
    expect(prompts).toHaveLength(2)
    expect(store.get(second.id)?.title).toBe('Title 2')
  })
})

describe('skills in runs', () => {
  const skill = (over: Partial<RunSkill> = {}): RunSkill => ({ id: 'sk1', name: 'pdf-fill', description: 'Fill forms', dir: join(dir, 'sk'), files: [{ path: 'SKILL.md' }] as RunSkill['files'], roleIds: ['r-lead'], ...over })
  function fakeAdapter() {
    const ctxs: RuntimeContext[] = []
    const completes: Parameters<RuntimeAdapter['complete']>[0][] = []
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async (input) => {
        completes.push(input)
        input.onUsage?.({ tokens: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } })
        return input.kind === 'title' ? 'T' : 'answer'
      },
      start: async (ctx) => {
        ctxs.push(ctx)
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running' })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: new Promise<void>(() => {}) }
      }
    }
    return { adapter, ctxs, completes }
  }
  const build = (skills: RunSkill[] | undefined, options: RunManagerOptions = {}) => {
    const p = makeProject({ path: join(dir, 'repo') })
    const f = fakeAdapter()
    const forRun = vi.fn(() => skills ?? [])
    const store = new RunStore(join(dir, 'data'))
    const m = new RunManager({ mock: f.adapter }, sink(), store, fakeSetup(p).service, () => 100, { ...(skills ? { skills: { forRun } } : {}), ...options })
    return { p, m, forRun, store, ...f }
  }
  const used = (runId: string, over: Partial<Extract<RunEvent, { type: 'skill.used' }>> = {}): RunEvent => ({ type: 'skill.used', runId, agentId: ROOT_AGENT_ID, skillId: 'sk1', name: 'x', at: 5, ...over })

  it('gives work runs the skills once and setup runs none', async () => {
    const { p, m, ctxs, forRun } = build([skill()])
    await m.start({ project: p, prompt: 'work' })
    await m.start({ project: p, prompt: 'setup', kind: 'setup' })
    expect(forRun).toHaveBeenCalledTimes(1)
    expect(ctxs[0]!.skills!().map((s) => s.id)).toEqual(['sk1'])
    expect(ctxs[0]!.skills!()).toBe(ctxs[0]!.skills!())
    expect(ctxs[1]!.skills!()).toEqual([])
  })

  it('counts skill.used into RunUsage.skills, writes a harness row and drops unknown skills', async () => {
    const { p, m, ctxs } = build([skill()])
    const run = await m.start({ project: p, prompt: 'work' })
    const ctx = ctxs[0]!
    ctx.emit(used(run.id))
    ctx.emit(used(run.id))
    ctx.emit(used(run.id, { skillId: 'ghost', name: 'ghost' }))
    expect(events.filter(isType('skill.used'))).toHaveLength(2)
    const rows = events.filter(isType('transcript', (e) => e.entry.block.kind === 'system' && e.entry.source === 'harness'))
    expect(rows.filter((r) => (r.entry.block as { text: string }).text === 'Loaded skill pdf-fill')).toHaveLength(2)
    await vi.waitFor(() => expect(m.summaryOf(run.id)?.usage?.skills).toEqual([{ skillId: 'sk1', name: 'pdf-fill', loads: 2, roles: [] }]))
  })

  it('sets the loading agent activity to "Using skill <name>" and broadcasts the upsert', async () => {
    const { p, m, ctxs } = build([skill()])
    const run = await m.start({ project: p, prompt: 'work' })
    const ctx = ctxs[0]!
    const base: AgentInstance = {
      id: ROOT_AGENT_ID, roleId: null, roleSlug: 'lead', name: 'Lead', parentId: null, spawnToolUseId: null,
      state: 'tool', activity: 'Thinking', inputTokens: 0, outputTokens: 0, costUsd: 0, startedAt: 1
    }
    ctx.emit({ type: 'agent.upsert', runId: run.id, agent: base })
    ctx.emit({ type: 'agent.upsert', runId: run.id, agent: { ...base, id: 'a1', parentId: ROOT_AGENT_ID, state: 'done', activity: 'Reported back' } })
    events.length = 0
    ctx.emit(used(run.id))
    // The run skill's own name, not the event's.
    const upserts = events.filter(isType('agent.upsert'))
    expect(upserts).toHaveLength(1)
    expect(upserts[0]!.agent).toMatchObject({ id: ROOT_AGENT_ID, activity: 'Using skill pdf-fill', state: 'tool' })
    expect(events.findIndex((e) => e.type === 'agent.upsert')).toBeLessThan(events.findIndex((e) => e.type === 'skill.used'))
    expect(m.get(run.id)?.agents[ROOT_AGENT_ID]?.activity).toBe('Using skill pdf-fill')
    // Same label again: no repeat upsert. A finished agent and an unknown skill keep their labels.
    events.length = 0
    ctx.emit(used(run.id))
    ctx.emit(used(run.id, { agentId: 'a1' }))
    ctx.emit(used(run.id, { skillId: 'ghost' }))
    expect(events.filter(isType('agent.upsert'))).toHaveLength(0)
    expect(events.filter(isType('skill.used'))).toHaveLength(2)
  })

  it('caps counted loads per run', async () => {
    const { p, m, ctxs } = build([skill()])
    const run = await m.start({ project: p, prompt: 'work' })
    for (let i = 0; i < RUN_SKILL_LOAD_LIMIT + 5; i++) ctxs[0]!.emit(used(run.id))
    expect(events.filter(isType('skill.used'))).toHaveLength(RUN_SKILL_LOAD_LIMIT)
  })

  it('completeForProject uses the project adapter, connection and tier model', async () => {
    const connection = { connection: 'litellm' as const, adapter: 'mock' as const, env: {} }
    const { p, m, completes } = build(undefined, { resolveConnection: () => connection, fastModel: () => 'fast-x' })
    const signal = new AbortController().signal
    const onUsage = vi.fn()
    const fast = await m.completeForProject(p, { system: 's', prompt: 'p', kind: 'skills', tier: 'fast', signal, onUsage })
    expect(fast).toEqual({ text: 'answer', model: 'fast-x' })
    expect(completes[0]).toMatchObject({ kind: 'skills', system: 's', prompt: 'p', model: 'fast-x', connection, cwd: p.path, signal })
    expect(onUsage).toHaveBeenCalled()
    await m.completeForProject(p, { system: 's', prompt: 'p', kind: 'skills', tier: 'everyday' })
    expect(completes[1]!.kind).toBe('skills')
    await expect(m.completeForProject({ ...p, id: 'harness' }, { system: 's', prompt: 'p', kind: 'skills', tier: 'fast' })).rejects.toThrow(/harness/)
  })

  it('keeps a Codex proxy completion on its own tier or a compatible role model', async () => {
    const f = fakeAdapter()
    const provider = { id: 'codex' as const, label: 'Proxy', auth: { kind: 'subscription' as const }, connection: 'litellm' as const }
    const p = makeProject({ path: join(dir, 'repo'), provider })
    p.roles[0] = { ...p.roles[0], model: 'gpt-5', tier: 'deep' }
    p.roles[1] = { ...p.roles[1], model: 'claude-sonnet-4-5', tier: 'everyday' }
    p.roles[2] = { ...p.roles[2], model: 'gpt-5-mini', tier: 'everyday' }
    let tierModels = { everyday: 'gpt-5-nano' } as { everyday?: string }
    const m = new RunManager({ codex: { ...f.adapter, id: 'codex' } }, sink(), new RunStore(join(dir, 'data')), fakeSetup(p).service, () => 100, {
      appSettings: () => ({
        connections: defaultConnections(provider.auth), setupModel: 'opus', mcpAssistModel: 'opus',
        proxies: [proxyRecord('litellm', 'Proxy', { everyday: 'claude-sonnet-4-5' })]
      }),
      resolveConnection: () => ({ connection: 'litellm', adapter: 'codex', tierModels })
    })
    const input = { system: 's', prompt: 'p', kind: 'skills', tier: 'everyday' } as const
    await expect(m.completeForProject(p, input)).resolves.toMatchObject({ model: 'gpt-5-nano' })
    tierModels = {}
    await expect(m.completeForProject(p, input)).resolves.toMatchObject({ model: 'gpt-5-mini' })
    await expect(m.completeForProject({ ...p, roles: p.roles.slice(0, 2) }, input)).resolves.toEqual({ text: 'answer' })
  })
})

describe('refreshRoleGrants (review M1)', () => {
  it('copies only the grant fields onto the running roles by id, in place, and never adds or drops a role', () => {
    const running = makeProject().roles.map((r) => ({ ...r }))
    const [lead, eng, rev] = running
    eng!.mcpServers = ['m1']
    eng!.skills = ['s1']
    const held = running[1]
    const revBefore = structuredClone(rev)
    const saved = [
      { ...lead!, prompt: 'changed', mcpServers: ['m2'] },
      { ...eng!, name: 'Renamed', mcpServers: undefined, skills: [] },
      { ...rev!, id: 'r-new', skills: ['s9'] }
    ]
    refreshRoleGrants(running, saved)
    expect(running).toHaveLength(3)
    expect(running[1]).toBe(held)
    expect(running[0]!.mcpServers).toEqual(['m2'])
    expect(running[0]!.prompt).not.toBe('changed')
    expect('mcpServers' in running[1]!).toBe(false)
    expect(running[1]!.skills).toEqual([])
    expect(running[1]!.name).not.toBe('Renamed')
    // A role the saved chart no longer has keeps its start-time definition; a new one does not join.
    expect(running[2]).toEqual(revBefore)
    expect(running.some((r) => r.id === 'r-new')).toBe(false)
    // The saved arrays are copied, not shared.
    saved[0]!.mcpServers!.push('m3')
    expect(running[0]!.mcpServers).toEqual(['m2'])
  })
})

describe('approved installs and proposals keep the run current (setLive)', () => {
  const skill = (over: Partial<RunSkill> = {}): RunSkill => ({ id: 'sk1', name: 'triage', description: 'Triage', dir: join(dir, 'sk'), files: [{ path: 'SKILL.md' }] as RunSkill['files'], roleIds: ['r-lead'], ...over })
  function rig(options: RunManagerOptions = {}) {
    const p = makeProject({ path: join(dir, 'repo'), name: 'Before' })
    const ctxs: RuntimeContext[] = []
    const adapter: RuntimeAdapter = {
      id: 'mock',
      complete: async () => '',
      start: async (ctx) => {
        ctxs.push(ctx)
        ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running' })
        return { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: new Promise<void>(() => {}) }
      }
    }
    // The saved project after the change: a new name, a server and a skill that grants only exist on it.
    const saved: Project = { ...p, name: 'After', brief: 'Pulled from the files', path: '/somewhere/else', mcpServers: [{ id: 'm1', name: 'docs', transport: 'http', url: 'https://d.test/mcp', enabled: true, source: 'user', addedAt: '' }], skills: [{ id: 'sk1', name: 'triage' } as never] }
    const setup = fakeSetup(saved)
    const forRun = vi.fn((proj: Project): RunSkill[] => (proj.mcpServers?.length || proj.skills?.length ? [skill()] : []))
    const m = new RunManager({ mock: adapter }, sink(), new RunStore(join(dir, 'data')), setup.service, () => 100, { skills: { forRun }, ...options })
    return { p, saved, m, ctxs, forRun }
  }

  it.each(['mcpServers', 'skills', 'orgChart'] as const)('an approved %s proposal updates ctx.project (keeping the path); MCP and skills changes recompute the skills', async (kind) => {
    const { p, m, ctxs, forRun } = rig()
    const run = await m.start({ project: p, prompt: 'go' })
    const ctx = ctxs[0]
    const path = ctx.project.path
    expect(ctx.skills!()).toEqual([])
    const callsBefore = forRun.mock.calls.length
    // The proposal names its own items: only those move onto the live project.
    const pending = ctx.requestProposal({ kind, agentId: 'root', title: 't', payload: { upsert: [{ id: 'm1', name: 'docs' }], items: [{ action: 'create', scope: 'project', draft: { name: 'triage', description: 'Triage', body: 'b' } }], roles: [], rationale: 'r', scope: 'project' } as never })
    const req = await waitFor(isType('proposal.request', (e) => e.proposal.kind === kind))
    m.decideProposal(run.id, req.proposal.id, { behavior: 'approve' })
    expect(await pending).toEqual({ behavior: 'approve' })
    // Only what the proposal touched moves; the rest of the saved project (here a name and a brief a pull would bring in
    // the same save) never reaches the live run.
    expect(ctx.project.name).toBe('Before')
    expect(ctx.project.brief).toBe(p.brief)
    expect(ctx.project.path).toBe(path)
    expect(ctx.project.mcpServers?.[0]?.name).toBe(kind === 'mcpServers' ? 'docs' : undefined)
    expect(ctx.project.skills?.[0]?.id).toBe(kind === 'skills' ? 'sk1' : undefined)
    if (kind === 'orgChart') {
      // The org chart card says it applies from the next run: this run's grants stay (review M1).
      expect(ctx.skills!()).toEqual([])
      expect(forRun).toHaveBeenCalledTimes(callsBefore)
    } else {
      expect(ctx.skills!().map((s) => s.id)).toEqual(['sk1'])
      expect(forRun).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Before', path }), expect.any(Array))
    }
    await m.stopAll()
  })

  it('other proposal kinds and denied proposals leave the view alone', async () => {
    const { p, m, ctxs } = rig()
    const run = await m.start({ project: p, prompt: 'go' })
    const ctx = ctxs[0]
    const pending = ctx.requestProposal({ kind: 'settings', agentId: 'root', title: 't', payload: {} as never })
    const req = await waitFor(isType('proposal.request', (e) => e.proposal.kind === 'settings'))
    m.decideProposal(run.id, req.proposal.id, { behavior: 'approve' })
    await pending
    expect(ctx.project.name).toBe('Before')
    const denied = ctx.requestProposal({ kind: 'skills', agentId: 'root', title: 't', payload: { items: [], rationale: 'r' } as never })
    const req2 = await waitFor(isType('proposal.request', (e) => e.proposal.kind === 'skills'))
    m.decideProposal(run.id, req2.proposal.id, { behavior: 'revise', feedback: 'no' })
    await denied
    expect(ctx.project.name).toBe('Before')
    expect(ctx.skills!()).toEqual([])
    await m.stopAll()
  })

  it('an approved MCP install updates ctx.project and the skills too', async () => {
    const { p, saved, m, ctxs } = rig({
      mcp: {
        enabledServers: (proj) => (proj.mcpServers ?? []).filter((s) => s.enabled),
        resolve: (_pid, s) => ({ spec: s, env: {}, headers: {} }),
        persistInstall: vi.fn((): Project => saved),
        searchRegistry: vi.fn(async () => ({ entries: [] }))
      }
    })
    const run = await m.start({ project: p, prompt: 'go' })
    const ctx = ctxs[0]
    const spec: McpServerSpec = { id: 'mcp-new', name: 'docs', transport: 'stdio', command: 'npx', args: ['-y', 'gh-mcp@1.2.3'], enabled: true, source: 'agent', addedAt: '' }
    const pending = ctx.requestMcpInstall!({ agentId: 'root', reason: 'r', spec, requiredSecrets: [] })
    const req = await waitFor(isType('mcpInstall.request'))
    m.answerMcpInstall(run.id, req.request.id, { approved: true, scope: 'project' })
    expect(await pending).toMatchObject({ approved: true })
    // The install settled the servers (and the grants to them); the pulled name stays out of the live view.
    expect(ctx.project.name).toBe('Before')
    expect(ctx.project.path).not.toBe('/somewhere/else')
    expect(ctx.skills!().map((s) => s.id)).toEqual(['sk1'])
    expect(ctx.mcpServers!().map((s) => s.name)).toEqual(['docs'])
    await m.stopAll()
  })

  it('wires the library and the skill catalog into work runs and, scoped to the project, setup runs', async () => {
    const catalog = vi.fn(() => ({ library: [], project: [] }))
    const read = vi.fn(() => null)
    const libraryEntries = vi.fn(() => [])
    const { p, m, ctxs } = rig({
      skillAssist: { catalog, read },
      mcp: {
        enabledServers: () => [],
        resolve: (_pid, s) => ({ spec: s, env: {}, headers: {} }),
        persistInstall: vi.fn(),
        searchRegistry: vi.fn(async () => ({ entries: [] })),
        libraryEntries
      }
    })
    await m.start({ project: p, prompt: 'work' })
    await m.start({ project: p, prompt: 'setup', kind: 'setup' })
    const [work, setupCtx] = ctxs
    expect(work.mcpLibrary).toBeTypeOf('function')
    work.mcpLibrary!()
    expect(libraryEntries).toHaveBeenCalled()
    work.skillCatalog!()
    expect(catalog).toHaveBeenCalledWith(p.id)
    work.readSkill!({ libraryId: 'lib1' })
    expect(read).toHaveBeenCalledWith(p.id, { libraryId: 'lib1' })
    expect(setupCtx.mcpLibrary).toBeTypeOf('function')
    // The Architect attaches skills through propose_skills (project scope, behind the card), never the orgai command.
    catalog.mockClear()
    read.mockClear()
    setupCtx.skillCatalog!()
    expect(catalog).toHaveBeenCalledWith(p.id)
    setupCtx.readSkill!({ skillId: 's1' })
    expect(read).toHaveBeenCalledWith(p.id, { skillId: 's1' })
    await m.stopAll()
  })

  it('a work run without skillAssist gets no catalog', async () => {
    const { p, m, ctxs } = rig()
    await m.start({ project: p, prompt: 'work' })
    expect(ctxs[0].skillCatalog).toBeUndefined()
    await m.stopAll()
  })
})

describe('resolveAllowedDirectories through a linked home or project (review re-check L1)', () => {
  it('drops a folder that holds home or the project when home or the project is reached through a link', async () => {
    const { mkdirSync, symlinkSync } = await import('node:fs')
    const { resolveAllowedDirectories } = await import('./runManager')
    const root = mkdtempSync(join(tmpdir(), 'orgai-linked-'))
    try {
      const realHome = join(root, 'real', 'home')
      const realProj = join(root, 'real', 'work', 'proj')
      const sibling = join(root, 'real', 'work', 'sibling')
      mkdirSync(realHome, { recursive: true })
      mkdirSync(realProj, { recursive: true })
      mkdirSync(sibling, { recursive: true })
      const linkHome = join(root, 'home-link')
      const linkProj = join(root, 'proj-link')
      symlinkSync(realHome, linkHome, 'junction')
      symlinkSync(realProj, linkProj, 'junction')
      const r = resolveAllowedDirectories([join(root, 'real'), join(root, 'real', 'work'), sibling], { projectPath: linkProj, home: linkHome })
      expect(r.dirs).toHaveLength(1)
      expect(r.dirs[0].toLowerCase().endsWith(join('work', 'sibling').toLowerCase())).toBe(true)
      expect(r.unsafe).toHaveLength(2)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('RunManager: agent.compacted (compaction investigation 2026-11-10)', () => {
  it('counts each compaction on the agent, records and broadcasts it, and the thrash guard stops the continues', async () => {
    const p = makeProject({ path: join(dir, 'repo') })
    const { m } = manager(p)
    const run = await m.start({ project: p, prompt: 'Read it all [mock:compact]' })
    await waitFor(isType('log', (e) => e.runId === run.id && e.message.includes('compacted its context 3 times')))
    expect(events.filter(isType('agent.compacted', (e) => e.runId === run.id))).toHaveLength(3)
    const root = events.filter(isType('agent.upsert', (e) => e.runId === run.id && e.agent.id === 'root')).at(-1)!.agent
    expect(root.compactions).toBe(3)
    const rec = Reflect.get(m, 'runs').get(run.id).record
    expect(rec.agents.root.compactions).toBe(3)
    // An adapter's own value never wins over RunManager's count.
    Reflect.get(m, 'runs').get(run.id).emit({ type: 'agent.upsert', runId: run.id, agent: { ...root, compactions: 99 } })
    expect(rec.agents.root.compactions).toBe(3)
    await m.stopAll()
  })
})
