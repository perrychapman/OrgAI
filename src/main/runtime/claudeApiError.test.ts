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

import { ABORTED_REPLY_NOTE, ClaudeSession, apiErrorFrom, authFailureFrom, uncheckedAutoModeOnly, uncheckedAutoModeResult } from './claude'
import type { RootTurnEnd } from './types'
import { fakeCtx, project, role } from './testHelpers'

// Provider recovery on the Claude adapter (2026-12-08), against the session's own handler (no CLI, no tokens). The SDK
// shapes follow sdk.d.ts 0.3.331 (a 'success' result with is_error, api_error_status; SDKAssistantMessageError); no live
// provider confirmed them.

/* eslint-disable @typescript-eslint/no-explicit-any */
const lead = role({ id: 'r-lead', slug: 'lead', name: 'Lead', canSpawn: true })
const PROVIDER_TEXT = 'API Error: Connection dropped (ECONNRESET). Check the gateway set in ANTHROPIC_BASE_URL, then try again.'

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
const result = (over: Record<string, unknown> = {}) => ({ type: 'result', subtype: 'success', is_error: false, result: 'done', total_cost_usd: 0, modelUsage: {}, usage: {}, session_id: 's1', uuid: 'r1', ...over })
const apiErrorResult = (status: number | null = null) => result({ is_error: true, result: PROVIDER_TEXT, api_error_status: status })

describe('apiErrorFrom', () => {
  const r = (over: Record<string, unknown>) => result(over) as never
  it('is null for an answer, an auth failure, an interrupt and harness-side limits', () => {
    expect(apiErrorFrom(r({}), undefined)).toBeNull()
    expect(apiErrorFrom(r({ is_error: true, result: 'Invalid API key · Please run /login' }), undefined)).toBeNull()
    expect(apiErrorFrom(r({ subtype: 'error_during_execution', is_error: true }), undefined, { interrupted: true })).toBeNull()
    for (const subtype of ['error_max_turns', 'error_max_budget_usd', 'error_max_structured_output_retries']) expect(apiErrorFrom(r({ subtype, is_error: true }), undefined)).toBeNull()
    expect(apiErrorFrom({ type: 'assistant' } as never, 'server_error')).toBeNull()
  })

  it('classifies statuses: 408/409/425/5xx/529 transient, 429 only without a usage limit, other 4xx lasting', () => {
    const t = (status: number | null, opts: { limited?: boolean } = {}) => apiErrorFrom(r({ is_error: true, result: 'x', api_error_status: status }), undefined, opts)
    for (const s of [408, 409, 425, 500, 502, 503, 529]) expect(t(s)).toEqual({ transient: true })
    expect(t(429)).toEqual({ transient: true })
    expect(t(429, { limited: true })).toEqual({ transient: false })
    for (const s of [400, 401, 403, 404, 413, 422]) expect(t(s)).toEqual({ transient: false })
    expect(t(null)).toEqual({ transient: true })
    expect(apiErrorFrom(r({ is_error: true, result: 'x' }), undefined)).toEqual({ transient: true })
  })

  it('without a status, the last assistant error decides', () => {
    const t = (err: string, opts: { limited?: boolean } = {}) => apiErrorFrom(r({ is_error: true, result: 'x', api_error_status: null }), err, opts)
    for (const e of ['server_error', 'overloaded', 'unknown']) expect(t(e)).toEqual({ transient: true })
    for (const e of ['invalid_request', 'model_not_found', 'billing_error', 'account_on_hold', 'verification_required', 'max_output_tokens']) expect(t(e)).toEqual({ transient: false })
    expect(t('rate_limit')).toEqual({ transient: true })
    expect(t('rate_limit', { limited: true })).toEqual({ transient: false })
  })

  it('error_during_execution is an API error only with a provider-side signal (review follow-up 2)', () => {
    const ede = r({ subtype: 'error_during_execution', is_error: true })
    // An api_retry this turn, or a transient assistant error: the provider's, transient.
    expect(apiErrorFrom(ede, undefined, { providerRetried: true })).toEqual({ transient: true })
    for (const e of ['server_error', 'overloaded', 'unknown']) expect(apiErrorFrom(ede, e)).toEqual({ transient: true })
    expect(apiErrorFrom(ede, 'rate_limit')).toEqual({ transient: true })
    // A lasting assistant error: the provider's, lasting.
    expect(apiErrorFrom(ede, 'model_not_found')).toEqual({ transient: false })
    expect(apiErrorFrom(ede, 'model_not_found', { providerRetried: true })).toEqual({ transient: false })
    // A status decides as for any API error.
    expect(apiErrorFrom(r({ subtype: 'error_during_execution', is_error: true, api_error_status: 503 }), undefined)).toEqual({ transient: true })
    expect(apiErrorFrom(r({ subtype: 'error_during_execution', is_error: true, api_error_status: 400 }), undefined)).toEqual({ transient: false })
    // No status, no assistant error, no api_retry: a CLI-internal failure, no API error at all.
    expect(apiErrorFrom(ede, undefined)).toBeNull()
    expect(apiErrorFrom(r({ subtype: 'error_during_execution', is_error: true, api_error_status: null }), undefined)).toBeNull()
  })

  it('the dropped-connection shape (success, is_error, null status) stays transient without any other signal', () => {
    expect(apiErrorFrom(apiErrorResult(null) as never, undefined)).toEqual({ transient: true })
    expect(apiErrorFrom(apiErrorResult(null) as never, undefined, { providerRetried: false })).toEqual({ transient: true })
  })

  it('SDK 0.3.337 unchecked auto mode denial (success, is_error, final text, auto_mode_unchecked) is no API error and no auth failure', () => {
    for (const reason of ['no_check_in_session', 'no_verdict', 'some_future_value']) {
      const msg = uncheckedResult(reason) as never
      expect(uncheckedAutoModeResult(msg)).toBe(true)
      // The is_error flag alone used to read as a dropped connection: transient, retried up to 4 times.
      expect(apiErrorFrom(msg, undefined)).toBeNull()
      expect(apiErrorFrom(msg, undefined, { providerRetried: true })).toBeNull()
      // The model's own text mentions 401 / unauthorized; with is_error that used to look like an auth failure.
      expect(authFailureFrom(msg)).toBeNull()
    }
    // A plain denial list (no auto_mode_unchecked) changes nothing: the dropped-connection shape stays transient.
    const plain = result({ is_error: true, result: 'x', permission_denials: [{ tool_name: 'Bash', tool_use_id: 't1', tool_input: {} }] }) as never
    expect(uncheckedAutoModeResult(plain)).toBe(false)
    expect(apiErrorFrom(plain, undefined)).toEqual({ transient: true })
    // Without is_error, or on an error subtype, it is not this shape.
    expect(uncheckedAutoModeResult(result({ permission_denials: [{ tool_name: 'Bash', tool_use_id: 't1', tool_input: {}, auto_mode_unchecked: 'no_verdict' }] }) as never)).toBe(false)
    expect(uncheckedAutoModeResult(result({ subtype: 'error_during_execution', is_error: true, permission_denials: [{ tool_name: 'Bash', tool_use_id: 't1', tool_input: {}, auto_mode_unchecked: 'no_verdict' }] }) as never)).toBe(false)
    // A malformed list degrades to "not this shape".
    expect(uncheckedAutoModeResult(result({ is_error: true, permission_denials: 'nope' }) as never)).toBe(false)
    expect(uncheckedAutoModeResult(result({ is_error: true, permission_denials: [null, 3] }) as never)).toBe(false)
  })

  it('an unchecked denial does not hide a provider error later in the same turn (review M1)', () => {
    // permission_denials covers the whole turn: a 529 after an unchecked denial is still the provider's.
    const with529 = result({ ...uncheckedResult(), api_error_status: 529 }) as never
    expect(uncheckedAutoModeResult(with529)).toBe(true)
    expect(uncheckedAutoModeOnly(with529, undefined)).toBe(false)
    expect(apiErrorFrom(with529, undefined)).toEqual({ transient: true })
    // A lasting status after an unchecked denial is a lasting provider error, not an ok turn.
    expect(apiErrorFrom(result({ ...uncheckedResult(), api_error_status: 400 }) as never, 'invalid_request')).toEqual({ transient: false })
    // A dropped connection or overload the root assistant reported (no status) is transient too.
    const plainUnchecked = uncheckedResult() as never
    expect(uncheckedAutoModeOnly(plainUnchecked, 'overloaded')).toBe(false)
    expect(apiErrorFrom(plainUnchecked, 'overloaded')).toEqual({ transient: true })
    expect(apiErrorFrom(plainUnchecked, 'server_error')).toEqual({ transient: true })
    // With nothing else pointing at the provider, the exemption holds: no retry and no auth failure.
    expect(uncheckedAutoModeOnly(plainUnchecked, undefined)).toBe(true)
    expect(apiErrorFrom(plainUnchecked, undefined)).toBeNull()
    expect(apiErrorFrom(plainUnchecked, null, { providerRetried: true })).toBeNull()
    expect(authFailureFrom(plainUnchecked)).toBeNull()
  })
})

const UNCHECKED_TEXT = 'The curl call that checks the 401 unauthorized response was refused, so I could not finish that step.'
const uncheckedResult = (reason = 'no_check_in_session') =>
  result({ is_error: true, result: UNCHECKED_TEXT, api_error_status: null, permission_denials: [{ tool_name: 'Bash', tool_use_id: 'tu-1', tool_input: { command: 'curl -i http://localhost/x' }, auto_mode_unchecked: reason }] })

describe('Claude provider recovery (fake SDK events)', () => {
  afterEach(() => vi.useRealTimers())

  it('a dropped connection is a failed turn with a retry: no result text, retrying activity, OrgAI words only', async () => {
    vi.useFakeTimers()
    const { s, ctx, ends } = session()
    s.handle(assistant('m1', { error: 'unknown' }, PROVIDER_TEXT))
    s.handle(apiErrorResult(null))
    expect(ends).toEqual([{ turnGen: 1, ok: false, errorSubtype: 'api_error', apiError: true, retrying: true }])
    const root = s.agents.get('root')
    expect(root.state).toBe('error')
    expect(root.activity).toBe('Retrying after a provider error…')
    expect(root.result).toBeUndefined()
    expect(s.continuation.isSettledForTurn(1)).toBe(false)
    await vi.advanceTimersByTimeAsync(20)
    const harness = ctx.events.filter((e) => e.type === 'transcript' && e.entry.source === 'harness')
    expect(harness.map((e) => (e as any).entry.block.text)).toContain('Retrying after a provider connection error (1 of 4).')
    expect(JSON.stringify(harness)).not.toContain('ECONNRESET')
    // The retry woke the root.
    expect(s.agents.get('root').state).toBe('thinking')
  })

  it('a lasting provider error is a failed turn without a retry', () => {
    const { s, ends } = session()
    s.handle(assistant('m1', { error: 'invalid_request' }, 'API Error: 400 bad request'))
    s.handle(apiErrorResult(400))
    expect(ends).toEqual([{ turnGen: 1, ok: false, errorSubtype: 'api_error', apiError: true }])
    expect(s.agents.get('root').activity).toBe('The provider returned an error')
    expect(s.continuation.isSettledForTurn(1)).toBe(true)
  })

  it('the CLI giving up after api_retry is no `ok` provider.retry', () => {
    const { s, ctx } = session()
    s.handle({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 100, error_status: null, error: 'x', uuid: 'u1', session_id: 's1' })
    s.handle(assistant('m1', { error: 'unknown' }, PROVIDER_TEXT))
    s.handle(apiErrorResult(null))
    expect(ctx.events.filter((e) => e.type === 'provider.retry' && (e as { ok?: true }).ok)).toHaveLength(0)
  })

  it('an unchecked auto mode denial ends the turn ok with the final text: no retry, no auth failure, no provider error row', async () => {
    vi.useFakeTimers()
    const { s, ctx, ends } = session()
    s.handle(assistant('m1', {}, UNCHECKED_TEXT))
    s.handle(uncheckedResult())
    expect(ends).toEqual([{ turnGen: 1, ok: true }])
    const root = s.agents.get('root')
    expect(root.state).toBe('idle')
    expect(root.result).toBe(UNCHECKED_TEXT)
    expect(s.authFailed).toBeFalsy()
    await vi.advanceTimersByTimeAsync(100)
    expect(s.continuation.recoveryAttemptsSent).toBe(0)
    expect(ctx.events.some((e) => e.type === 'run.status' && (e as { status: string }).status === 'error')).toBe(false)
    const harness = ctx.events.filter((e) => e.type === 'transcript' && e.entry.source === 'harness')
    expect(JSON.stringify(harness)).not.toMatch(/provider|Retrying/i)
  })

  it('an unchecked denial followed by an overload in the same turn is a failed turn with a retry, not an ok answer (review M1)', () => {
    vi.useFakeTimers()
    const { s, ctx, ends } = session()
    s.handle({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 100, error_status: 529, error: 'x', uuid: 'u1', session_id: 's1' })
    s.handle(assistant('m1', { error: 'overloaded' }, PROVIDER_TEXT))
    s.handle(result({ ...uncheckedResult(), result: PROVIDER_TEXT, api_error_status: 529 }))
    expect(ends).toEqual([{ turnGen: 1, ok: false, errorSubtype: 'api_error', apiError: true, retrying: true }])
    const root = s.agents.get('root')
    expect(root.state).toBe('error')
    expect(root.result).toBeUndefined()
    // The streak did not end in an answer, and the unchecked-only log line is not written.
    expect(ctx.events.filter((e) => e.type === 'provider.retry' && (e as { ok?: true }).ok)).toHaveLength(0)
    expect(ctx.events.some((e) => e.type === 'log' && /safety check could not run/.test((e as { message: string }).message))).toBe(false)
  })

  it('an unchecked auto mode denial after the CLI retried the provider reports the streak ended ok', () => {
    const { s, ctx } = session()
    s.handle({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 100, error_status: null, error: 'x', uuid: 'u1', session_id: 's1' })
    // No assistant message in between (it would end the streak itself): the result is the turn's first answer.
    s.handle(uncheckedResult('no_verdict'))
    expect(ctx.events.filter((e) => e.type === 'provider.retry' && (e as { ok?: true }).ok)).toHaveLength(1)
  })

  it('SDK 0.3.339 aborted reply: its text once, one cut-off row, and the retried answer after it is not merged or doubled', () => {
    const { s, ctx } = session()
    const rows = () => ctx.events.filter((e) => e.type === 'transcript').map((e) => (e as any).entry.block).filter((b: { kind: string }) => b.kind !== 'user')
    s.handle(assistant('m1', { aborted: true }, 'Here is the plan: first we'))
    // The CLI may re-send a message under the same id: nothing new is written.
    s.handle(assistant('m1', { aborted: true }, 'Here is the plan: first we'))
    s.handle({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 100, error_status: null, error: 'x', uuid: 'u1', session_id: 's1' })
    s.handle(assistant('m2', {}, 'Here is the plan: first we read, then we write.'))
    s.handle(result({ result: 'Here is the plan: first we read, then we write.' }))
    expect(rows()).toEqual([
      { kind: 'text', text: 'Here is the plan: first we' },
      { kind: 'system', text: ABORTED_REPLY_NOTE },
      { kind: 'text', text: 'Here is the plan: first we read, then we write.' }
    ])
    expect(s.agents.get('root').result).toBe('Here is the plan: first we read, then we write.')
    // An aborted message with no text (only a tool call or nothing streamed) gets no row; a normal one never does.
    const b = session()
    b.s.handle({ ...assistant('m3', { aborted: true }), message: { id: 'm3', role: 'assistant', model: 'opus', content: [], usage: { input_tokens: 1, output_tokens: 0 } } })
    b.s.handle(assistant('m4'))
    expect(b.ctx.events.filter((e) => e.type === 'transcript').map((e) => (e as any).entry.block).filter((x: { kind: string }) => x.kind !== 'user')).toEqual([{ kind: 'text', text: 'hi' }])
  })

  it('the next successful turn ends the streak and reports ok', async () => {
    vi.useFakeTimers()
    const { s, ends } = session()
    s.handle(apiErrorResult(503))
    await vi.advanceTimersByTimeAsync(20)
    expect(s.continuation.recoveryAttemptsSent).toBe(1)
    s.handle(assistant('m2'))
    s.handle(result())
    expect(ends.at(-1)).toEqual({ turnGen: 2, ok: true })
    expect(s.agents.get('root').result).toBe('done')
    expect(s.continuation.recoveryAttemptsSent).toBe(0)
  })

  it('error_during_execution after an api_retry this turn is retried; without any provider signal it is a plain failed turn', async () => {
    vi.useFakeTimers()
    const a = session()
    a.s.handle({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 100, error_status: null, error: 'x', uuid: 'u1', session_id: 's1' })
    a.s.handle(result({ subtype: 'error_during_execution', is_error: true }))
    expect(a.ends).toEqual([{ turnGen: 1, ok: false, errorSubtype: 'error_during_execution', apiError: true, retrying: true }])
    await vi.advanceTimersByTimeAsync(20)
    expect(a.s.continuation.recoveryAttemptsSent).toBe(1)

    const b = session()
    b.s.handle(assistant('m1'))
    b.s.handle(result({ subtype: 'error_during_execution', is_error: true }))
    expect(b.ends).toEqual([{ turnGen: 1, ok: false, errorSubtype: 'error_during_execution' }])
    expect(b.s.agents.get('root').activity).toBe('during execution')
    expect(b.s.continuation.isSettledForTurn(1)).toBe(true)
    await vi.advanceTimersByTimeAsync(50)
    expect(b.s.continuation.recoveryAttemptsSent).toBe(0)
    expect(b.ctx.events.some((e) => e.type === 'transcript' && e.entry.source === 'harness')).toBe(false)
  })

  it('an api_retry signal does not carry over to the next turn', () => {
    const { s, ends } = session()
    s.handle({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 100, error_status: null, error: 'x', uuid: 'u1', session_id: 's1' })
    s.handle(apiErrorResult(503))
    s.handle(result({ subtype: 'error_during_execution', is_error: true }))
    expect(ends[1]).toEqual({ turnGen: 2, ok: false, errorSubtype: 'error_during_execution' })
  })

  it('a due retry is dropped when the CLI started a turn by itself (a report hand-back) while the root row still shows the failure', async () => {
    vi.useFakeTimers()
    const { s, ctx } = session()
    s.handle(apiErrorResult(null))
    expect(s.continuation.isSettledForTurn(1)).toBe(false)
    // The hand-back turn starts: its init sets turnInFlight; no assistant message yet, the root row is still 'error'.
    s.handle({ type: 'system', subtype: 'init', session_id: 's1', model: 'opus', claude_code_version: 'test', tools: [], mcp_servers: [], uuid: 'i1' })
    expect(s.turnInFlight).toBe(true)
    expect(s.agents.get('root').state).toBe('error')
    await vi.advanceTimersByTimeAsync(20)
    expect(s.continuation.recoveryAttemptsSent).toBe(0)
    expect(ctx.events.some((e) => e.type === 'transcript' && e.entry.source === 'harness' && e.entry.block.kind === 'system' && /Retrying after a provider/.test(e.entry.block.text))).toBe(false)
    expect(s.agents.get('root').activity).toBe('Provider connection failed')
    expect(s.continuation.isSettledForTurn(1)).toBe(true)
  })

  it('an ok turn end held for an MCP restart is never released after a later failed turn (streak and generation kept)', async () => {
    vi.useFakeTimers()
    const { s } = session()
    // Turn 1 ends ok with a restart due: held back from the driver.
    s.restartDue = () => true
    s.handle(assistant('m1'))
    s.handle(result())
    expect(s.turnEndDeferred).toBe(true)
    expect(s.continuation.turnGen).toBe(0)
    s.restartDue = () => false
    // Turn 2 fails on the provider: a retry is pending, the held turn end is superseded.
    s.handle(apiErrorResult(null))
    expect(s.turnEndDeferred).toBe(false)
    expect(s.continuation.turnGen).toBe(2)
    // The restart did not happen: its check releases the held turn end, which must change nothing now.
    s.releaseTurnEnd()
    expect(s.continuation.turnGen).toBe(2)
    expect(s.continuation.isSettledForTurn(2)).toBe(false)
    await vi.advanceTimersByTimeAsync(20)
    expect(s.continuation.recoveryAttemptsSent).toBe(1)
    // Even a held turn end left set by another path is ignored once a later generation reached the driver.
    s.turnEndDeferred = true
    s.deferredTurnGen = 1
    s.releaseTurnEnd()
    expect(s.continuation.turnGen).toBe(2)
    expect(s.continuation.recoveryAttemptsSent).toBe(1)
  })

  it('an interrupted turn and a usage-limited turn keep their paths', () => {
    const a = session()
    a.s.interruptPending = true
    a.s.handle(result({ subtype: 'error_during_execution', is_error: true }))
    expect(a.ends).toEqual([{ turnGen: 1, ok: false, errorSubtype: 'error_during_execution', interrupted: true }])
    const b = session()
    b.s.limited = true
    b.s.handle(apiErrorResult(429))
    expect(b.ends[0]).toMatchObject({ turnGen: 1, ok: true, limited: true })
    expect(b.ends[0]).not.toHaveProperty('apiError')
  })
})

describe('SDK 0.3.334-0.3.339 additive task shapes (fake events)', () => {
  const notification = (over: Record<string, unknown>) => ({ type: 'system', subtype: 'task_notification', output_file: '', summary: 'closed at resume', session_id: 's1', uuid: `n-${Math.random()}`, ...over })

  it('unfinished_at_resume for a task this process never saw starts nothing: no chart row, no error', () => {
    const { s, ctx } = session()
    expect(() => s.handle(notification({ task_id: 'old-1', status: 'stopped', reason: 'unfinished_at_resume', task_type: 'local_agent' }))).not.toThrow()
    expect(() => s.handle(notification({ task_id: 'old-2', status: 'failed', reason: 'unfinished_at_resume', task_type: 'local_workflow', duration_ms: 12 }))).not.toThrow()
    expect(s.agents.has('old-1')).toBe(false)
    expect(ctx.events.filter((e) => e.type === 'agent.upsert' && (e as any).agent.id !== 'root')).toHaveLength(0)
  })

  it('unfinished_at_resume for a report still open here ends it as stopped, once', () => {
    const { s } = session()
    s.handle({ type: 'system', subtype: 'task_started', task_id: 'a1', task_type: 'local_agent', subagent_type: 'lead', tool_use_id: 'tu-a1', description: 'work', session_id: 's1', uuid: 'u-a1' })
    expect(s.agents.get('a1').state).not.toBe('error')
    s.handle(notification({ task_id: 'a1', tool_use_id: 'tu-a1', status: 'stopped', reason: 'unfinished_at_resume', task_type: 'local_agent' }))
    expect(s.agents.get('a1')).toMatchObject({ state: 'error', activity: 'Task stopped' })
    // A shell task's notification with the new duration_ms is a background task end like any other.
    s.handle({ type: 'system', subtype: 'task_started', task_id: 'b1', task_type: 'local_bash', description: 'npm test', session_id: 's1', uuid: 'u-b1' })
    expect(() => s.handle(notification({ task_id: 'b1', status: 'completed', duration_ms: 1500 }))).not.toThrow()
    expect(s.agents.has('b1')).toBe(false)
  })
})
