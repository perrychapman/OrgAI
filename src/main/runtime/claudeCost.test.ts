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
