import { afterEach, describe, expect, it, vi } from 'vitest'

// A stand-in for the CLI that never answers and never fails, so the session stays open while handle() is driven directly.
vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>()
  return {
    ...orig,
    query: () => ({
      [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }),
      interrupt: async () => {},
      close: () => {},
      setMcpServers: async () => ({ added: [], removed: [], errors: {} }),
      mcpServerStatus: async () => []
    })
  }
})

import { ClaudeSession, apiErrorFrom, authFailureFrom } from './claude'
import type { RootTurnEnd } from './types'
import { fakeCtx, project, role } from './testHelpers'

// Issue #74: on a proxy connection the CLI's connection-error text names ANTHROPIC_BASE_URL, which is OrgAI's own
// gateway there. The transcript shows OrgAI's wording instead; the CLI's text stays in the log. Fake SDK events only
// (shapes as in claudeApiError.test.ts); the CLI's exact strings come from the issue's report, not a live run.

/* eslint-disable @typescript-eslint/no-explicit-any */
const lead = role({ id: 'r-lead', slug: 'lead', name: 'Lead', canSpawn: true })
const CLI_TEXT = 'API Error: Connection dropped (ECONNRESET). Check the gateway set in ANTHROPIC_BASE_URL, then try again.'
const ORGAI_TEXT = 'The proxy connection Work LiteLLM dropped the response. OrgAI retries this by itself; if it keeps happening, check the proxy or the network in front of it.'
const proxy = { connection: 'proxy-0a1b2c3d', adapter: 'claude', name: 'Work LiteLLM', env: { ANTHROPIC_BASE_URL: 'https://gateway.example.com', ANTHROPIC_AUTH_TOKEN: 'fake-key-b' } } as any

function session(over: Parameters<typeof fakeCtx>[0] = {}) {
  const ends: RootTurnEnd[] = []
  const ctx = fakeCtx({ project: project({ roles: [lead] }), roles: [lead], providerRecoveryDelaysMs: [20], onRootTurnEnded: (e) => ends.push(e), ...over })
  const s = new ClaudeSession(ctx) as any
  return { s, ctx, ends }
}
const assistant = (id: string, over: Record<string, unknown> = {}, text = 'hi') => ({
  type: 'assistant',
  uuid: `a-${id}`,
  session_id: 's1',
  parent_tool_use_id: null,
  message: { id, role: 'assistant', model: 'opus', content: [{ type: 'text', text }], usage: { input_tokens: 1, output_tokens: 1 } },
  ...over
})
const errorResult = () => ({ type: 'result', subtype: 'success', is_error: true, result: CLI_TEXT, api_error_status: null, total_cost_usd: 0, modelUsage: {}, usage: {}, session_id: 's1', uuid: 'r1' })
/** The agent's transcript after the session's opening user message. */
const transcript = (ctx: any, agentId: string) => ctx.events.filter((e: any) => e.type === 'transcript' && e.entry.agentId === agentId && e.entry.block.kind !== 'user').map((e: any) => e.entry)
const logs = (ctx: any): string[] => ctx.events.filter((e: any) => e.type === 'log').map((e: any) => e.message)

describe('Claude proxy connection-error wording (fake SDK events)', () => {
  afterEach(() => vi.useRealTimers())

  it("root: the CLI's errored connection text becomes OrgAI's wording naming the connection; the raw text is logged only", () => {
    vi.useFakeTimers()
    const { s, ctx, ends } = session({ connection: proxy })
    s.handle(assistant('m1', { error: 'unknown' }, CLI_TEXT))
    const entries = transcript(ctx, 'root')
    expect(entries).toEqual([expect.objectContaining({ source: 'harness', block: { kind: 'system', text: ORGAI_TEXT } })])
    expect(JSON.stringify(entries)).not.toContain('ANTHROPIC_BASE_URL')
    expect(s.agents.get('root').lastText).toBe(ORGAI_TEXT.slice(0, 200))
    expect(logs(ctx)).toContain(`Provider connection error: ${CLI_TEXT}`)
    // Retry classification still sees the SDK's error code and the result: a transient API error with a retry.
    s.handle(errorResult())
    expect(ends).toEqual([{ turnGen: 1, ok: false, errorSubtype: 'api_error', apiError: true, retrying: true }])
    expect(apiErrorFrom(errorResult() as never, 'unknown')).toEqual({ transient: true })
  })

  it('a report: its errored message and its failed summary read in OrgAI wording, and the log names the report', () => {
    const { s, ctx } = session({ connection: proxy })
    s.ensureAgent('sub-1')
    s.handle(assistant('m2', { error: 'server_error', agent_id: 'sub-1' }, 'API Error: Connection lost mid-response'))
    expect(transcript(ctx, 'sub-1')).toEqual([expect.objectContaining({ source: 'harness', block: { kind: 'system', text: ORGAI_TEXT } })])
    expect(logs(ctx)).toContain('Provider connection error for sub-1: API Error: Connection lost mid-response')
    s.handle({ type: 'system', subtype: 'task_notification', task_id: 'sub-1', status: 'failed', output_file: '', summary: CLI_TEXT, session_id: 's1', uuid: 'n1' })
    expect(s.agents.get('sub-1').result).toBe(ORGAI_TEXT)
  })

  it('never rewrites a reply that quotes the wording, an unflagged message, or a direct (non-proxy) session', () => {
    const quoting = 'The CLI said: API Error: Connection dropped (ECONNRESET). Check the gateway set in ANTHROPIC_BASE_URL, then try again'
    const a = session({ connection: proxy })
    a.s.handle(assistant('m1', {}, CLI_TEXT))
    a.s.handle(assistant('m2', { error: 'unknown' }, quoting))
    expect(transcript(a.ctx, 'root').map((e: any) => e.block)).toEqual([{ kind: 'text', text: CLI_TEXT }, { kind: 'text', text: quoting }])
    expect(logs(a.ctx).some((l) => l.startsWith('Provider connection error'))).toBe(false)
    const b = session({ connection: { connection: 'anthropic', adapter: 'claude', env: {} } as any })
    b.s.handle(assistant('m1', { error: 'unknown' }, CLI_TEXT))
    expect(transcript(b.ctx, 'root').map((e: any) => e.block)).toEqual([{ kind: 'text', text: CLI_TEXT }])
  })

  it('redacts the connection token from the logged CLI text', () => {
    const { s, ctx } = session({ connection: proxy })
    s.secrets.add('fake-key-b')
    s.handle(assistant('m1', { error: 'unknown' }, 'API Error: Connection dropped (ECONNRESET) Bearer fake-key-b'))
    const line = logs(ctx).find((l) => l.startsWith('Provider connection error'))!
    expect(line).toBeDefined()
    expect(line).not.toContain('fake-key-b')
  })

  it('auth detection is unchanged: a relayed authentication_error still ends the run as an auth failure, a connection error does not', () => {
    const auth = 'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"Provider request failed (HTTP 401)."}}'
    expect(authFailureFrom(assistant('m1', { error: 'authentication_failed' }, auth) as never)).toBe(auth)
    expect(authFailureFrom(assistant('m1', { error: 'unknown' }, CLI_TEXT) as never)).toBeNull()
    expect(authFailureFrom(errorResult() as never)).toBeNull()
    // The error type alone, without the SDK's auth code, is not trusted from a model reply.
    expect(authFailureFrom(assistant('m1', {}, 'The authentication_error type means a bad key.') as never)).toBeNull()
    const { s, ctx } = session({ connection: proxy })
    s.handle(assistant('m1', { error: 'authentication_failed' }, auth))
    expect(transcript(ctx, 'root').map((e: any) => e.block.text)).toEqual([expect.stringContaining('The Work LiteLLM connection was refused')])
  })
})
