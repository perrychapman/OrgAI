import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentInstance, RunEvent, RunPlan, RunUsageSeries } from '@shared/types'
import { RUN_USAGE_SAMPLE_INTERVAL_MS } from '@shared/types'
import { RunManager, type RunManagerOptions } from './runManager'
import { RunStore } from '../store/runs'
import type { SetupService } from '../setup/service'
import type { RuntimeAdapter, RuntimeContext, RuntimeSession } from './types'
import { project as makeProject } from './testHelpers'
import { describeTool } from './activity'
import { normalizeRunRecord } from './runUsage'

vi.mock('../log', () => ({ logRunEvent: () => {}, logPermission: () => {}, log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } }))

// App redesign F5 A9 (activityKind), A10 (usage series) and A11 (plan step times) through RunManager on a fake adapter.

let dir: string
let events: RunEvent[]
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-f5rundata-')))
  events = []
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

function rig() {
  const ctxs: RuntimeContext[] = []
  let finish: () => void = () => {}
  const adapter: RuntimeAdapter = {
    id: 'mock',
    complete: async () => '',
    start: async (ctx) => {
      ctxs.push(ctx)
      ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running' })
      const finished = new Promise<void>((resolve) => (finish = resolve))
      const session: RuntimeSession = { send: async () => {}, interrupt: async () => {}, stop: async () => finish(), finished }
      return session
    }
  }
  const setup = { applyProposal: vi.fn(), markScaffolded: vi.fn(), markArchitectureUpdated: vi.fn(), hiddenContext: vi.fn(() => ''), complete: vi.fn(), prepare: vi.fn(async (x) => x) } as unknown as SetupService
  const own = events
  const opts: RunManagerOptions = { dataDir: join(dir, 'data') }
  const m = new RunManager({ mock: adapter }, (e) => void own.push(e), new RunStore(join(dir, 'data')), setup, () => 100, opts)
  const folder = join(dir, 'work')
  mkdirSync(folder, { recursive: true })
  return { m, ctxs, project: makeProject({ id: 'p1', path: folder }), finish: () => finish() }
}

const agent = (over: Partial<AgentInstance> = {}): AgentInstance => ({
  id: 'root',
  roleId: null,
  roleSlug: 'orchestrator',
  name: 'Orchestrator',
  parentId: null,
  spawnToolUseId: null,
  state: 'tool',
  activity: 'Thinking…',
  inputTokens: 0,
  outputTokens: 0,
  costUsd: 0,
  startedAt: 1,
  ...over
})

/** Usage with `tokens` input tokens; priced by the provider at `cost`, or on a model with no price (cost unknown). */
const usage = (tokens: number, cost: number | null): AgentInstance['usage'] => ({
  tokens: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0 },
  models: [{ model: cost === null ? 'no-such-model-xyz' : 'claude-sonnet-4-5', tokens: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0 }, ...(cost !== null ? { providerCostUsd: cost } : {}), costUsd: cost, priceSource: 'provider' }],
  costUsd: cost,
  costSource: cost === null ? 'unknown' : 'provider',
  turns: 1,
  toolCalls: 0,
  retries: 0
})

const upserts = (id: string): AgentInstance[] => events.flatMap((e) => (e.type === 'agent.upsert' && e.agent.id === id ? [e.agent] : []))
const seriesEvents = (): RunUsageSeries[] => events.flatMap((e) => (e.type === 'run.usageSeries' ? [e.series] : []))

describe('A9: AgentInstance.activityKind', () => {
  it('is set by RunManager from activity.ts, replacing the adapter value; unknown text is neutral', async () => {
    const r = rig()
    const run = await r.m.start({ project: r.project, prompt: 'go' })
    const ctx = r.ctxs[0]!
    ctx.emit({ type: 'agent.upsert', runId: run.id, agent: agent({ activity: describeTool('Edit', { file_path: 'src/a.ts' }), activityKind: 'ask' }) })
    expect(upserts('root').at(-1)!.activityKind).toBe('edit')
    ctx.emit({ type: 'agent.upsert', runId: run.id, agent: agent({ activity: 'Doing something the harness never wrote', activityKind: 'run' }) })
    expect(upserts('root').at(-1)!.activityKind).toBe('other')
    ctx.emit({ type: 'agent.upsert', runId: run.id, agent: agent({ state: 'thinking', activity: 'Thinking…' }) })
    expect(upserts('root').at(-1)!.activityKind).toBe('thinking')
    expect(r.m.get(run.id)!.agents.root.activityKind).toBe('thinking')
    await r.m.stopAll()
  })
})

describe('A11: plan step times', () => {
  it('stamps start and end where the plan is stored and drops times from the tool input', async () => {
    const r = rig()
    const run = await r.m.start({ project: r.project, prompt: 'go' })
    const ctx = r.ctxs[0]!
    const plan = (status: 'pending' | 'in_progress' | 'done', forged?: number): RunPlan => ({
      goal: 'g',
      status: 'active',
      autoContinues: 0,
      updatedAt: 1,
      steps: [{ id: 'p1', title: 'Build it', status, ...(forged ? { startedAt: forged, endedAt: forged } : {}) }]
    })
    await ctx.updatePlan!(plan('pending', 42))
    let step = r.m.get(run.id)!.plan!.steps[0]
    expect(step.startedAt).toBeUndefined()
    expect(step.endedAt).toBeUndefined()
    const t0 = Date.now()
    await ctx.updatePlan!(plan('in_progress', 42))
    step = r.m.get(run.id)!.plan!.steps[0]
    expect(step.startedAt).toBeGreaterThanOrEqual(t0)
    expect(step.endedAt).toBeUndefined()
    const started = step.startedAt
    await ctx.updatePlan!(plan('done'))
    step = r.m.get(run.id)!.plan!.steps[0]
    expect(step.startedAt).toBe(started)
    expect(step.endedAt).toBeGreaterThanOrEqual(started!)
    // The broadcast plan carries the same times.
    const last = events.filter((e) => e.type === 'plan.updated').at(-1)
    expect(last && last.type === 'plan.updated' && last.plan.steps[0]).toMatchObject({ startedAt: started })
    await r.m.stopAll()
  })
})

describe('A10: usage series', () => {
  it('samples every 30 s while usage changes, keeps unknown cost null, takes a last point at the end and leaves no timer', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(1_000_000)
    const r = rig()
    const run = await r.m.start({ project: r.project, prompt: 'go' })
    const ctx = r.ctxs[0]!
    // Nothing spent yet: no series.
    expect(seriesEvents()).toHaveLength(0)
    ctx.emit({ type: 'agent.upsert', runId: run.id, agent: agent({ usage: usage(1000, 0.01) }) })
    expect(seriesEvents()).toHaveLength(1)
    expect(seriesEvents()[0].points[0]).toMatchObject({ tokens: 1000, agents: [{ agentId: 'root', tokens: 1000 }] })
    // More usage within the interval: no new point until the tick.
    ctx.emit({ type: 'agent.upsert', runId: run.id, agent: agent({ usage: usage(2000, 0.02) }) })
    expect(seriesEvents()).toHaveLength(1)
    vi.advanceTimersByTime(RUN_USAGE_SAMPLE_INTERVAL_MS)
    expect(seriesEvents()).toHaveLength(2)
    expect(seriesEvents()[1].points.map((p) => p.tokens)).toEqual([1000, 2000])
    // A tick with no change adds nothing.
    vi.advanceTimersByTime(RUN_USAGE_SAMPLE_INTERVAL_MS)
    expect(seriesEvents()).toHaveLength(2)
    // A report on a model with no price: the run's cost is a lower bound, the report's cost stays null (never 0).
    ctx.emit({ type: 'agent.upsert', runId: run.id, agent: agent({ id: 'r1', parentId: 'root', roleSlug: 'impl', name: 'Impl', usage: usage(500, null) }) })
    vi.advanceTimersByTime(RUN_USAGE_SAMPLE_INTERVAL_MS)
    const p = seriesEvents().at(-1)!.points.at(-1)!
    expect(p.agents.find((a) => a.agentId === 'r1')).toMatchObject({ costUsd: null })
    expect(p.costPartial).toBe(true)
    expect(r.m.get(run.id)!.usageSeries).toEqual(seriesEvents().at(-1))
    // The run ends: one last point if usage moved, then no sampler.
    ctx.emit({ type: 'agent.upsert', runId: run.id, agent: agent({ usage: usage(3000, 0.03) }) })
    ctx.emit({ type: 'run.status', runId: run.id, status: 'finished' })
    const atEnd = seriesEvents().length
    expect(seriesEvents().at(-1)!.points.at(-1)!.tokens).toBe(3500)
    vi.advanceTimersByTime(RUN_USAGE_SAMPLE_INTERVAL_MS * 20)
    expect(seriesEvents()).toHaveLength(atEnd)
    expect(vi.getTimerCount()).toBe(0)
    r.finish()
    await r.m.stopAll()
    // Reopened from the stored record: the same bounded series.
    vi.useRealTimers()
    await new Promise((res) => setTimeout(res, 50))
    expect(r.m.get(run.id)!.usageSeries!.points.at(-1)!.tokens).toBe(3500)
  })

  it('a stored record is read through the bounds of every new field (review L4)', async () => {
    const r = rig()
    const run = await r.m.start({ project: r.project, prompt: 'go' })
    r.ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: agent({ usage: usage(1000, 0.01) }) })
    const rec = structuredClone(r.m.get(run.id)!)
    const root = rec.agents.root as unknown as Record<string, unknown>
    root.activityKind = 'nonsense'
    root.worktree = { path: '/w', branch: 'b', status: 'merged', changedFiles: ['a'], changedFileStats: [{ path: 'a', added: -1, removed: 0 }], changedFileStatsOmitted: 3 }
    rec.plan = { goal: 'g', status: 'active', autoContinues: 0, updatedAt: 1, steps: [{ id: 'p1', title: 't', status: 'done', startedAt: 'x' as unknown as number, endedAt: 5 }] }
    rec.usageSeries = { intervalMs: 30_000, points: [{ at: 1, tokens: -5, costUsd: 0, agents: [] }] }
    const clean = normalizeRunRecord(rec)
    expect(clean.agents.root.activityKind).toBeUndefined()
    expect(clean.agents.root.worktree).toEqual({ path: '/w', branch: 'b', status: 'merged', changedFiles: ['a'] })
    expect(clean.plan!.steps[0]).toEqual({ id: 'p1', title: 't', status: 'done', endedAt: 5 })
    expect(clean.usageSeries).toBeUndefined()
    // A well-formed record is returned as it is.
    const good = normalizeRunRecord(structuredClone(r.m.get(run.id)!))
    expect(normalizeRunRecord(good)).toBe(good)
    await r.m.stopAll()
  })

  it('removing the project stops the sampler (review M1)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const r = rig()
    const run = await r.m.start({ project: r.project, prompt: 'go' })
    r.ctxs[0]!.emit({ type: 'agent.upsert', runId: run.id, agent: agent({ usage: usage(1000, 0.01) }) })
    expect(vi.getTimerCount()).toBe(1)
    await r.m.removeProject('p1')
    expect(vi.getTimerCount()).toBe(0)
    const before = seriesEvents().length
    vi.advanceTimersByTime(RUN_USAGE_SAMPLE_INTERVAL_MS * 4)
    expect(seriesEvents()).toHaveLength(before)
  })

  it('an adapter cannot send run.usageSeries', async () => {
    const r = rig()
    const run = await r.m.start({ project: r.project, prompt: 'go' })
    r.ctxs[0]!.emit({ type: 'run.usageSeries', runId: run.id, series: { intervalMs: 1, points: [{ at: 1, tokens: 9, costUsd: 0, agents: [] }] } })
    expect(seriesEvents()).toHaveLength(0)
    expect(r.m.get(run.id)!.usageSeries).toBeUndefined()
    await r.m.stopAll()
  })
})
