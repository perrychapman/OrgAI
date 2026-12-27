import { describe, expect, it, vi } from 'vitest'
import type { ModelPrice } from '@shared/types'
import { ClaudeSession } from './claude'
import { fakeCtx, orgChart, project } from './testHelpers'
import { ROOT_AGENT_ID, type RunConnection, type RuntimeContext } from './types'

// Constructing a session starts its SDK query even when we inject all usage.
vi.mock('@anthropic-ai/claude-agent-sdk', async (original) => ({
  ...await original<typeof import('@anthropic-ai/claude-agent-sdk')>(),
  query: async function* () {}
}))

const pricing: Record<string, ModelPrice> = { 'gpt-x': { inputPerToken: 0.000001, outputPerToken: 0.000005 } }

type Ev = { type: string; totalCostUsd?: number; agent?: { costUsd: number } }

function session(connection: RunConnection | undefined, over: Partial<RuntimeContext> = {}) {
  const roles = orgChart()
  const ctx = fakeCtx({ project: project({ roles }), roles, connection, ...over })
  const s = new ClaudeSession(ctx) as unknown as { handle(m: unknown): void }
  return { s, ctx, events: ctx.events as unknown as Ev[] }
}
const assistant = (id: string, model: string, input: number, output: number) => ({
  type: 'assistant',
  uuid: id,
  parent_tool_use_id: null,
  message: { id, model, content: [], usage: { input_tokens: input, output_tokens: output } }
})
const result = (total: number, modelUsage: Record<string, unknown> = {}) => ({
  type: 'result',
  subtype: 'success',
  result: 'ok',
  total_cost_usd: total,
  modelUsage,
  is_error: false,
  usage: {}
})
const costs = (events: Ev[]) => events.filter((e) => e.type === 'run.cost').map((e) => e.totalCostUsd)
const rootCost = (events: Ev[]) => [...events].reverse().find((e) => e.type === 'agent.upsert')?.agent?.costUsd

const tokenFields = (input: number, output: number, read: number, write: number) => ({
  input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: write
})
const modelUsage = (input: number, output: number, read: number, write: number, costUSD: number) => ({
  inputTokens: input, outputTokens: output, cacheReadInputTokens: read, cacheCreationInputTokens: write, costUSD
})

describe('Claude SDK streaming usage and tool calls', () => {
  it('counts split tool blocks once per tool id and reconciles root and worker usage without replay or cumulative inflation', () => {
    const { s, ctx, events } = session(undefined)
    const agent = (id: string) => ctx.events.findLast((e) => e.type === 'agent.upsert' && e.agent.id === id)
    const root = (id: string, usage: ReturnType<typeof tokenFields>, toolIds: string[]) => ({
      ...assistant(id, 'claude-lead', 0, 0),
      message: {
        id, model: 'claude-lead', usage,
        content: toolIds.map((toolId) => ({ type: 'tool_use', id: toolId, name: 'Read', input: { file_path: '/file.ts' } })),
        stop_reason: null
      }
    })
    const stream = (event: unknown, agentId?: string) => s.handle({ type: 'stream_event', parent_tool_use_id: null, agent_id: agentId, event })
    stream({ type: 'message_start', message: { id: 'm1', model: 'claude-lead', usage: tokenFields(8, 1, 100, 30) } })
    s.handle({ ...root('m1', tokenFields(8, 2, 100, 30), ['tool-a']), uuid: 'frame-1' })
    s.handle({ ...root('m1', tokenFields(8, 3, 100, 30), ['tool-b']), uuid: 'frame-2' })
    stream({ type: 'message_delta', usage: tokenFields(8, 20, 100, 30) })
    stream({ type: 'message_stop' })
    s.handle(root('m1', tokenFields(8, 2, 100, 30), ['tool-a', 'tool-b']))

    s.handle({ ...assistant('worker-msg', 'claude-worker', 4, 1), agent_id: 'worker' })
    stream({ type: 'message_start', message: { id: 'worker-msg', model: 'claude-worker', usage: tokenFields(4, 1, 40, 6) } }, 'worker')
    stream({ type: 'message_delta', usage: { output_tokens: 17 } }, 'worker')
    stream({ type: 'message_stop' }, 'worker')

    const first = {
      ...result(0.3, { 'claude-lead': modelUsage(12, 60, 135, 45, 0.2), 'claude-worker': modelUsage(8, 67, 40, 6, 0.1) }),
      uuid: 'r1', usage: tokenFields(12, 60, 135, 45)
    }
    s.handle(first)
    expect(agent(ROOT_AGENT_ID)).toMatchObject({ agent: { model: 'claude-lead', inputTokens: 192, outputTokens: 60,
      usage: { turns: 1, toolCalls: 2, tokens: { input: 12, output: 60, cacheRead: 135, cacheWrite: 45 } } } })
    expect(agent('worker')).toMatchObject({ agent: { model: 'claude-worker', inputTokens: 50, outputTokens: 17,
      usage: { turns: 1, tokens: { input: 4, output: 17, cacheRead: 40, cacheWrite: 6 } } } })

    s.handle(root('m1', tokenFields(8, 55, 100, 30), ['tool-b']))
    s.handle(root('m2', tokenFields(3, 4, 30, 4), ['tool-c']))
    s.handle(first)
    s.handle({ ...result(0.5, { 'claude-lead': modelUsage(17, 96, 188, 52, 0.4), 'claude-worker': modelUsage(8, 67, 40, 6, 0.1) }),
      uuid: 'r2', usage: tokenFields(5, 36, 53, 7) })
    s.handle({ ...result(0), subtype: 'error_during_execution', is_error: true, uuid: 'r3' })
    expect(agent(ROOT_AGENT_ID)).toMatchObject({ agent: { model: 'claude-lead', inputTokens: 257, outputTokens: 96,
      usage: { turns: 2, toolCalls: 3, tokens: { input: 17, output: 96, cacheRead: 188, cacheWrite: 52 } } } })
    const calls = ctx.events.flatMap((e) => e.type === 'transcript' && e.entry.block.kind === 'tool_use' ? [e.entry.block.id] : [])
    expect(calls).toEqual(['tool-a', 'tool-b', 'tool-c'])
    expect(costs(events)).toEqual([0.3, 0.3, 0.5, 0.5])
  })

  it('preserves the current run’s spend across a cumulative native resume and conversation reset', () => {
    const { s, events } = session(undefined, { resumeSessionId: 'old', resumeBaseCostUsd: 0.3 })
    s.handle(result(0))
    s.handle(result(0.45))
    s.handle({ type: 'conversation_reset', trigger: 'clear' })
    s.handle(result(0.1))
    expect(costs(events)).toEqual([0, expect.closeTo(0.15), expect.closeTo(0.25)])
  })

  it('keeps multi-model observations when the main-loop total cannot identify the missing model', () => {
    const { s, ctx } = session(undefined)
    s.handle(assistant('original', 'claude-original', 5, 10))
    s.handle(assistant('fallback', 'claude-fallback', 6, 15))
    s.handle({ ...result(0.2, { 'claude-internal': modelUsage(100, 80, 900, 255, 0.2) }), usage: tokenFields(50, 40, 250, 30) })
    const root = ctx.events.findLast((e) => e.type === 'agent.upsert' && e.agent.id === ROOT_AGENT_ID)
    expect(root).toMatchObject({ agent: { model: 'claude-fallback', usage: {
      tokens: { input: 11, output: 25, cacheRead: 0, cacheWrite: 0 },
      models: [{ model: 'claude-original' }, { model: 'claude-fallback' }]
    } } })
  })
})

describe('LiteLLM cost estimates', () => {
  it('charges out-of-order worker stream usage immediately and transfers it to task_started once', () => {
    const { s, ctx } = session({ connection: 'litellm', adapter: 'claude', env: {}, pricing })
    const parent = 'agent-call'
    const stream = (event: unknown) => s.handle({ type: 'stream_event', parent_tool_use_id: parent, event })
    const worker = { ...assistant('worker-message', 'gpt-x', 200, 3), parent_tool_use_id: parent }
    const latestCost = () => ctx.events.findLast((e) => e.type === 'run.cost')
    s.handle(assistant('root-message', 'gpt-x', 1000, 0))
    stream({ type: 'message_start', message: { id: 'worker-message', model: 'gpt-x', usage: tokenFields(200, 1, 0, 0) } })
    expect(latestCost()).toMatchObject({ totalCostUsd: expect.closeTo(0.001205, 9), unattributedCostUsd: expect.closeTo(0.000205, 9) })
    stream({ type: 'message_delta', usage: { output_tokens: 14 } })
    s.handle(worker)
    stream({ type: 'message_stop' })
    expect(latestCost()).toMatchObject({ totalCostUsd: expect.closeTo(0.00127, 9), unattributedCostUsd: expect.closeTo(0.00027, 9) })
    const beforeTask = ctx.events.length
    s.handle({ type: 'system', subtype: 'task_started', task_type: 'local_agent', task_id: 'worker', tool_use_id: parent })
    const transfer = ctx.events.slice(beforeTask)
    const pendingCleared = transfer.findIndex((e) => e.type === 'run.cost' && e.unattributedCostUsd === 0)
    const workerCharged = transfer.findIndex((e) => e.type === 'agent.upsert' && e.agent.id === 'worker' && e.agent.outputTokens === 14)
    expect(pendingCleared).toBeGreaterThanOrEqual(0)
    expect(workerCharged).toBeGreaterThan(pendingCleared)
    s.handle(worker)
    s.handle({ ...worker, agent_id: 'worker' })
    expect(latestCost()).toMatchObject({ totalCostUsd: expect.closeTo(0.00127, 9), unattributedCostUsd: 0, unattributedCostPartial: false })
    expect(ctx.events.findLast((e) => e.type === 'agent.upsert' && e.agent.id === 'worker')).toMatchObject({
      agent: { usage: { turns: 1, tokens: { input: 200, output: 14 } } }
    })
    expect(ctx.events.findLast((e) => e.type === 'agent.upsert' && e.agent.id === ROOT_AGENT_ID)).toMatchObject({
      agent: { model: 'gpt-x', usage: { turns: 1, tokens: { input: 1000, output: 0 } } }
    })
  })

  it.each([true,false])('uses current host prices for pending proxy usage with catalog=%s',catalog=>{
    const quote=vi.fn(()=>0.25)
    const {s,ctx}=session({connection:'litellm',adapter:'claude',env:{},...(catalog?{pricing}:{})},
      {pendingWorkerPrice:quote})
    const frame={...assistant('early','gpt-x',200000,1),parent_tool_use_id:'report-id'}
    s.handle(frame)
    expect(quote).toHaveBeenCalledWith('litellm','gpt-x',
      {input:200000,output:1,cacheRead:0,cacheWrite:0},undefined)
    expect(ctx.events.findLast(e=>e.type==='run.cost')).toMatchObject({unattributedCostUsd:0.25,unattributedCostPartial:false})
    s.handle({...frame,agent_id:'worker'})
    expect(ctx.events.findLast(e=>e.type==='run.cost')).toMatchObject({unattributedCostUsd:0,unattributedCostPartial:false})
  })

  it('merges pending usage when an assistant frame identifies its worker before task_started', () => {
    const { s, ctx } = session({ connection: 'litellm', adapter: 'claude', env: {}, pricing })
    const worker = { ...assistant('worker-msg', 'gpt-x', 100, 8), parent_tool_use_id: 'call' }
    s.handle(worker)
    s.handle({ ...worker, agent_id: 'worker', message: { ...worker.message, usage: tokenFields(100, 6, 0, 0) } })
    s.handle({ ...assistant('worker-next', 'gpt-x', 100, 3), parent_tool_use_id: 'call' })
    expect(ctx.events.findLast((e) => e.type === 'run.cost')).toMatchObject({ totalCostUsd: expect.closeTo(0.000255, 9), unattributedCostUsd: 0 })
    expect(ctx.events.findLast((e) => e.type === 'agent.upsert' && e.agent.id === 'worker')).toMatchObject({
      agent: { usage: { turns: 2, tokens: { input: 200, output: 11 } } }
    })
  })

  it('preserves unassigned start tokens when reset cuts the stream and no worker is mapped', () => {
    const { s, ctx } = session({ connection: 'litellm', adapter: 'claude', env: {}, pricing })
    s.handle({ type: 'stream_event', parent_tool_use_id: 'unmapped', event: { type: 'message_start',
      message: { id: 'worker-cut', model: 'gpt-x', usage: tokenFields(400, 0, 0, 0) } } })
    s.handle({ type: 'conversation_reset', trigger: 'clear' })
    s.handle({ type: 'stream_event', parent_tool_use_id: 'unmapped', event: { type: 'message_delta', usage: { output_tokens: 100 } } })
    s.handle(assistant('new-root', 'gpt-x', 1000, 10))
    s.handle(result(0))
    expect(ctx.events.findLast((e) => e.type === 'run.cost')).toMatchObject({ totalCostUsd: expect.closeTo(0.00145, 9),
      unattributedCostUsd: expect.closeTo(0.0004, 9), unattributedCostPartial: false })
    expect(ctx.events.filter((e) => e.type === 'agent.upsert' && e.agent.id !== ROOT_AGENT_ID)).toEqual([])
  })

  it('reports an unpriced worker beside a priced root until the SDK provides that worker model’s rate', () => {
    const { s, ctx } = session({ connection: 'litellm', adapter: 'claude', env: {}, pricing })
    s.handle(assistant('root-message', 'gpt-x', 1000, 0))
    s.handle({ ...assistant('worker-message', 'other', 100, 0), parent_tool_use_id: 'unmapped' })
    s.handle({ ...result(0.8, { 'gpt-x': modelUsage(1000, 0, 0, 0, 0.8) }), uuid: 'partial' })
    expect(ctx.events.findLast((e) => e.type === 'run.cost')).toMatchObject({ totalCostUsd: expect.closeTo(0.001, 9),
      unattributedCostUsd: 0, unattributedCostPartial: true })
    s.handle({ ...result(0.9, { 'gpt-x': modelUsage(1000, 0, 0, 0, 0.8), other: modelUsage(100, 0, 0, 0, 0.1) }), uuid: 'resolved' })
    expect(ctx.events.findLast((e) => e.type === 'run.cost')).toMatchObject({ totalCostUsd: expect.closeTo(0.101, 9),
      unattributedCostUsd: expect.closeTo(0.1, 9), unattributedCostPartial: false })
    expect(ctx.events.findLast((e) => e.type === 'agent.upsert' && e.agent.id === ROOT_AGENT_ID)).toMatchObject({ agent: { model: 'gpt-x' } })
    s.handle({ type: 'conversation_reset', trigger: 'clear' })
    s.handle(assistant('after-reset', 'gpt-x', 1000, 0))
    s.handle({ ...result(0.8, { 'gpt-x': modelUsage(1000, 0, 0, 0, 0.8) }), uuid: 'after-reset' })
    expect(ctx.events.findLast((e) => e.type === 'run.cost')).toMatchObject({ totalCostUsd: expect.closeTo(0.102, 9),
      unattributedCostUsd: expect.closeTo(0.1, 9), unattributedCostPartial: false })
  })

  it('prices agents and the run total live from the pricing map, ignoring a zero CLI total', () => {
    const { s, events } = session({ connection: 'litellm', adapter: 'claude', env: {}, pricing })
    s.handle(assistant('m1', 'gpt-x', 1000, 200))
    expect(rootCost(events)).toBeCloseTo(0.002, 9)
    expect(costs(events)).toEqual([expect.closeTo(0.002, 9)])
    s.handle(result(0))
    expect(costs(events).at(-1)).toBeCloseTo(0.002, 9)
  })

  it('falls back to CLI rates for a model without a price', () => {
    const { s, events } = session({ connection: 'litellm', adapter: 'claude', env: {}, pricing })
    s.handle(assistant('m1', 'other', 100, 0))
    s.handle(
      result(0.5, { other: { inputTokens: 100, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.5 } })
    )
    expect(costs(events).at(-1)).toBeCloseTo(0.5, 9)
    expect(rootCost(events)).toBeCloseTo(0.5, 9)
  })

  it('preserves a total-only SDK result on a catalog-less proxy with the production host callback',()=>{
    const {s,ctx}=session({connection:'litellm',adapter:'claude'},{pendingWorkerPrice:()=>0.1})
    s.handle(result(1.2))
    expect(ctx.events.findLast(e=>e.type==='run.cost')).toMatchObject({
      proxyResultUsd:1.2,unattributedCostUsd:0,unattributedCostPartial:false
    })
    s.handle({...assistant('worker','small',2000,0),parent_tool_use_id:'missing'})
    s.handle({...result(55),uuid:'later'})
    expect(ctx.events.findLast(e=>e.type==='run.cost')).toMatchObject({unattributedCostUsd:0.1})
    expect(ctx.events.findLast(e=>e.type==='run.cost')).not.toHaveProperty('proxyResultUsd')
  })

  it('leaves anthropic and unpriced LiteLLM on the CLI total', () => {
    const conns: RunConnection[] = [
      { connection: 'anthropic', adapter: 'claude', env: {}, pricing },
      { connection: 'litellm', adapter: 'claude', env: {} }
    ]
    for (const c of conns) {
      const { s, events } = session(c)
      s.handle(assistant('m1', 'gpt-x', 1000, 200))
      expect(costs(events)).toEqual([])
      s.handle(result(0.7))
      expect(costs(events)).toEqual([0.7])
    }
  })
})
