import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import { gatewayFailureLogger, type ClaudeToolGateway, type GatewayFailure, type ProviderGatewayOptions } from './claudeToolGateway'
import { CodexProviderTools, LOG_ONLY_RESPONSES_ERROR_CODES, RELAYED_RESPONSES_ERROR_CODES, REPORTED_RESPONSES_ERROR_CODES, startCodexToolGateway, upstreamErrorEventLine, upstreamErrorEventNotifier } from './codexToolGateway'

const fn = (name: string) => ({ type: 'function', name, parameters: { type: 'object' } })
const ns = (name: string, tool = 'same') => ({ type: 'namespace', name, tools: [fn(tool)] })

describe('Codex Responses provider identities', () => {
  it('flattens ambiguous namespace pairs with unique bounded names and reverses structured calls only', () => {
    const registry = new CodexProviderTools()
    const mapped = registry.request({ model: 'us.openai.gpt-6.1-terra', tools: [ns('a__b', 'c'), ns('a', 'b__c'), ns('other', 'c'), fn('Read')],
      input: [{ type: 'function_call', name: 'c', namespace: 'a__b', call_id: 'id', arguments: '{"name":"c"}' }],
      tool_choice: { type: 'function', name: 'c', namespace: 'a__b' } })
    const tools = mapped.body.tools as { name: string; type: string }[]
    const names = tools.map(tool => tool.name)
    expect(new Set(names).size).toBe(4)
    expect(names.every(name => name.length <= 64)).toBe(true)
    expect(names[3]).toBe('Read')
    expect(tools.every(tool => tool.type === 'function')).toBe(true)
    expect(mapped.body.model).toBe('us.openai.gpt-6.1-terra')
    expect(mapped.body.input).toEqual([{ type: 'function_call', name: names[0], call_id: 'id', arguments: '{"name":"c"}' }])
    expect(mapped.body.tool_choice).toEqual({ type: 'function', name: names[0] })
    const call = { type: 'function_call', name: names[0], call_id: 'id', id: 'fc', arguments: '{"name":"c"}' }
    const decoded = { ...call, name: 'c', namespace: 'a__b' }
    expect(mapped.decode(call)).toEqual(decoded)
    expect(mapped.decode({ type: 'response.output_item.added', item: call })).toEqual({ type: 'response.output_item.added', item: decoded })
    expect(mapped.decode({ type: 'response.output_item.done', item: call })).toEqual({ type: 'response.output_item.done', item: decoded })
    expect(mapped.decode({ type: 'response.completed', response: { output: [call] } })).toEqual({ type: 'response.completed', response: { output: [decoded] } })
    expect(mapped.decode({ output: [call] })).toEqual({ output: [decoded] })
    expect(mapped.decode({ ...call, type: 'response.function_call_arguments.done' })).toEqual({ ...decoded, type: 'response.function_call_arguments.done' })
    expect(() => mapped.decode({ ...call, namespace: 'a__b' })).toThrow('Unknown')
    expect(() => mapped.decode({ ...call, name: 'unknown' })).toThrow('Unknown')
  })

  it('reserves alias lookalikes, preserves allowed-tools constraints and fails closed for duplicate/unsupported tools', () => {
    const registry = new CodexProviderTools()
    const first = registry.request({ tools: [ns('first')] })
    const alias = (first.body.tools as { name: string }[])[0]!.name
    const mapped = registry.request({ tools: [ns('first'), ns('second'), fn(alias)], tool_choice: {
      type: 'allowed_tools', mode: 'required', tools: [{ type: 'function', name: 'same', namespace: 'first' }, { type: 'function', name: 'same', namespace: 'second' }]
    } })
    const names = (mapped.body.tools as { name: string }[]).map(tool => tool.name)
    expect(new Set(names).size).toBe(3)
    expect(names[0]).toBe(alias)
    expect(mapped.body.tool_choice).toEqual({ type: 'allowed_tools', mode: 'required', tools: [{ type: 'function', name: names[0] }, { type: 'function', name: names[1] }] })
    expect(() => registry.request({ tools: [ns('first'), ns('first')] })).toThrow('Duplicate')
    expect(() => registry.request({ tools: [{ type: 'namespace', name: 'bad', tools: [{ type: 'custom', name: 'x' }] }] })).toThrow('Unsupported')
    const removed = registry.request({ tools: [ns('second')], input: [{ type: 'function_call', name: 'same', namespace: 'first' }] })
    expect(() => removed.decode({ type: 'function_call', name: alias })).toThrow('Unknown')
    const choice = registry.request({ tools: [ns('first'), ns('second')], tool_choice: { type: 'allowed_tools', mode: 'auto', tools: [{ type: 'namespace', name: 'second' }] } })
    expect(choice.body.tool_choice).toMatchObject({ type: 'allowed_tools', tools: [{ type: 'function', name: names[1] }] })
    expect(() => registry.request({ tool_choice: { type: 'allowed_tools', tools: [{ type: 'namespace', name: 'missing' }] } })).toThrow('Unknown')
    expect(() => registry.request({ tool_choice: { type: 'namespace', name: 'first' } })).toThrow('Unsupported')
    expect(JSON.stringify(mapped.decode({ type: 'error', message: 'SECRET', code: 'SECRET', error: { message: 'SECRET' } }))).not.toContain('SECRET')
    expect(JSON.stringify(mapped.decode({ type: 'response.failed', message: 'SECRET', response: { error: { message: 'SECRET' } } }))).not.toContain('SECRET')
  })
})

describe('Codex gateway error replies', () => {
  const gateways: ClaudeToolGateway[] = []
  const servers: Server[] = []
  afterEach(() => {
    for (const gateway of gateways.splice(0)) gateway.close()
    for (const server of servers.splice(0)) { server.closeAllConnections(); server.close() }
  })
  const HOSTILE = 'configured-key at https://proxy.internal/v1'
  /** Loopback proxy answering every request with `handler`; a gateway in front of it that records failures and log lines. */
  async function rig(): Promise<{ base: string; failures: GatewayFailure[]; lines: string[]; set(next: (response: ServerResponse) => void): void }> {
    let handler: (response: ServerResponse) => void = response => response.end()
    const server = createServer((_request, response) => handler(response))
    servers.push(server)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const failures: GatewayFailure[] = []
    const lines: string[] = []
    const logFailure = gatewayFailureLogger(line => lines.push(line), { perMinute: 1000 })
    const notifyUser = upstreamErrorEventNotifier(line => lines.push(line), 'Team LiteLLM', { now: () => failures.length * 60_000 })
    const g = await startCodexToolGateway(`http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, 'configured-key', {
      onFailure: info => { failures.push(info); logFailure(info); notifyUser(info) }
    })
    gateways.push(g)
    return { base: g.baseUrl, failures, lines, set: next => { handler = next } }
  }
  const sse = (events: unknown[], drop = false) => (response: ServerResponse): void => {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const body = events.map(event => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join('')
    if (drop) { response.write(body); setTimeout(() => response.socket?.destroy(), 30) } else response.end(body)
  }
  const post = (base: string) => fetch(base + '/responses', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'm', input: [] })
  })
  /** Posts to /responses and returns what the Codex side read (a reset ends the read, it does not throw). */
  async function read(base: string): Promise<{ body: string; events: Record<string, unknown>[] }> {
    let body = ''
    try {
      const result = await post(base)
      const reader = result.body!.getReader()
      const decoder = new TextDecoder()
      for (;;) { const { done, value } = await reader.read(); if (done) break; body += decoder.decode(value, { stream: true }) }
    } catch { /* a dropped stream */ }
    const events = body.split('\n\n').flatMap(frame => frame.split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)) as Record<string, unknown>))
    return { body, events }
  }
  const settle = () => new Promise(resolve => setTimeout(resolve, 60))

  const spendLimit = { type: 'usage_limit_reached', code: 'spend_limit_reached' }

  it('relays the exact HTTP 429 spend-limit pair with fixed text and reports only the status', async () => {
    const { base, failures, lines, set } = await rig()
    set(response => response.writeHead(429, HOSTILE, {
      'content-type': 'application/json', 'request-id': HOSTILE, 'retry-after': '17'
    }).end(JSON.stringify({
      message: HOSTILE, error: { ...spendLimit, message: HOSTILE, plan_type: HOSTILE, resets_in_seconds: 17 }
    })))
    const result = await post(base)
    expect(result.status).toBe(429)
    expect(result.statusText).not.toContain(HOSTILE)
    expect(result.headers.get('request-id')).toBeNull()
    expect(result.headers.get('retry-after')).toBeNull()
    expect(await result.json()).toEqual({
      type: 'error', error: { ...spendLimit, message: 'The proxy reached its spending limit.' }
    })
    expect(failures.map(({ elapsedMs: _elapsed, ...info }) => info)).toEqual([
      { phase: 'upstream-status', reason: 'upstream-http-error', route: 'responses', status: 429 }
    ])
    expect(lines).toEqual([expect.stringMatching(/^Proxy gateway failure in the proxy's reply \(upstream-http-error, HTTP 429\) on responses after \d+ ms\. The agent sees this request fail with a provider error\.$/)])
  })

  it.each([
    { name: 'different status', status: 400, body: JSON.stringify({ error: spendLimit }) },
    { name: 'missing code', status: 429, body: JSON.stringify({ error: { type: spendLimit.type } }) },
    { name: 'missing type', status: 429, body: JSON.stringify({ error: { code: spendLimit.code } }) },
    { name: 'lookalike type', status: 429, body: JSON.stringify({ error: { ...spendLimit, type: 'Usage_limit_reached' } }) },
    { name: 'lookalike code', status: 429, body: JSON.stringify({ error: { ...spendLimit, code: 'spend_limit_reached ' } }) },
    { name: 'SSE-style code', status: 429, body: JSON.stringify({ error: { ...spendLimit, code: 'gateway_spend_limit_exceeded' } }) },
    { name: 'top-level pair', status: 429, body: JSON.stringify(spendLimit) },
    { name: 'invalid JSON', status: 429, body: '{"error":' },
    { name: 'oversized body', status: 429, body: JSON.stringify({ error: spendLimit, pad: 'x'.repeat(64 * 1024) }) }
  ])('uses the generic HTTP failure for $name', async ({ status, body }) => {
    const { base, set } = await rig()
    set(response => response.writeHead(status, { 'content-type': 'application/json' }).end(body))
    const result = await post(base)
    expect(result.status).toBe(status)
    expect(await result.json()).toEqual({
      type: 'error', error: { type: 'api_error', message: `Provider request failed (HTTP ${status}).` }
    })
  })

  // Issue #76: a 200 SSE stream carrying `error` / `response.failed` through a loopback fake upstream.
  it('diagnoses Databricks errors in 200 streams, including an SSE-only discriminator, without forwarding upstream text', async () => {
    const { base, failures, lines, set } = await rig()
    set(response => response.writeHead(200, { 'content-type': 'text/event-stream' }).end(
      `id: ${HOSTILE}\nevent: error\ndata: ${JSON.stringify({ error_code: 'INVALID_PARAMETER_VALUE', message: "Unsupported parameter: 'client_metadata' " + HOSTILE })}\n\n`))
    const first = await read(base)
    expect(first.events[0]).toMatchObject({ type: 'error', error: { code: 'invalid_prompt', message: 'Gateway rejected the request (INVALID_PARAMETER_VALUE, field client_metadata).' } })
    expect(failures[0]).toMatchObject({ reason: 'upstream-error-event', upstreamCode: 'INVALID_PARAMETER_VALUE', upstreamParam: 'client_metadata' })
    expect(lines[0]).toContain('INVALID_PARAMETER_VALUE, field client_metadata')
    expect(lines[1]).toContain('request field client_metadata')
    set(sse([{ type: 'response.failed', response: { error: { code: 'api_error', error_code: 'PERMISSION_DENIED', message: HOSTILE, param: HOSTILE } } }]))
    const second = await read(base)
    expect(second.events[0]).toMatchObject({ response: { error: { code: 'invalid_prompt' } } })
    expect(lines[3]).toContain('workspace access')
    set(sse([{ type: 'error', error: { type: 'invalid_request_error', param: 'reasoning.effort', message: HOSTILE } }]))
    const third = await read(base)
    expect(failures[2]).toMatchObject({ upstreamCode: 'invalid_request_error', upstreamParam: 'reasoning.effort' })
    set(sse([{ type: 'error', error_code: 'TEMPORARILY_UNAVAILABLE', message: HOSTILE }]))
    const fourth = await read(base)
    expect(fourth.events[0]).toMatchObject({ code: 'api_error' })
    expect(failures[3]?.upstreamCode).toBe('TEMPORARILY_UNAVAILABLE')
    expect(JSON.stringify([first, second, third, fourth, lines, failures])).not.toMatch(/configured-key|proxy\.internal/)
  })

  it('reports structured non-2xx errors and a JSON error in a 200 without echoing a body or classifying arbitrary text', async () => {
    const { base, failures, lines, set } = await rig()
    set(response => response.writeHead(403, { 'retry-after': HOSTILE, 'request-id': HOSTILE }).end(JSON.stringify({ error_code: 'PERMISSION_DENIED', message: HOSTILE })))
    const denied = await post(base)
    expect(denied.status).toBe(403)
    expect(denied.headers.get('request-id')).toBeNull()
    expect(denied.headers.get('retry-after')).toBeNull()
    expect(await denied.text()).not.toContain(HOSTILE)
    expect(failures[0]).toMatchObject({ reason: 'upstream-http-error', status: 403, upstreamCode: 'PERMISSION_DENIED' })
    set(response => response.writeHead(200, { 'content-type': 'Application/Problem+Json; charset=utf-8' })
      .end(JSON.stringify({ type: HOSTILE, error_code: 'UNAUTHENTICATED', detail: HOSTILE })))
    expect(await (await post(base)).json()).toMatchObject({ type: 'error', error: { code: 'invalid_prompt' } })
    expect(failures[1]?.upstreamCode).toBe('UNAUTHENTICATED')
    set(sse([{ type: 'error', error_code: 'PERMISSION_DENIED\nSECRET', param: 'tools.secret', message: 'TIER_BUDGET_EXCEEDED ' + HOSTILE }]))
    expect((await read(base)).events[0]).toMatchObject({ code: 'api_error' })
    expect(failures[2]?.upstreamCode).toBeUndefined()
    expect(failures[2]?.upstreamHint).toBe('budget')
    expect(lines.at(-1)).toContain('possible budget issue')
    expect(JSON.stringify([lines, failures])).not.toMatch(/configured-key|proxy\.internal|SECRET|tools.secret|TIER_BUDGET_EXCEEDED/)
  })

  it('keeps ambiguous, global, or conflicting budget signals out of automatic tier switching', async () => {
    const { base, failures, set } = await rig()
    const cases = [
      { code: 'MODEL_BUDGET_EXCEEDED', error: { code: 'organization_spend_limit_exceeded' } },
      { response: { budget_scope: 'organization', error: { code: 'TIER_BUDGET_EXCEEDED' } } },
      { scope: 'user', error: { code: 'budget_exceeded', budget_scope: 'model' } },
      { code: 'BUDGET_EXCEEDED' },
      { code: 'TIER_BUDGET_EXCEEDED', error: { type: 'usage_limit_reached' } }
    ]
    for (const value of cases) {
      set(sse([{ type: 'response.failed', ...value }]))
      expect((await read(base)).body).not.toContain('model tier budget is exhausted')
      expect(failures.at(-1)?.upstreamCode).toBe('BUDGET_EXCEEDED')
    }
  })

  it('relays an allowlisted response.failed code with the fixed message and reports it once with that upstreamCode', async () => {
    const { base, failures, lines, set } = await rig()
    for (const code of ['context_length_exceeded', 'rate_limit_exceeded', 'project_spend_limit_exceeded']) {
      set(sse([{ type: 'response.created', response: { id: 'r' } }, { type: 'response.failed', response: { status: 'failed', error: { code, message: HOSTILE } } }]))
      const { events, body } = await read(base)
      expect(events[1]).toEqual({ type: 'response.failed', response: { status: 'failed', error: { code, message: 'Provider request failed.' } } })
      expect(body).not.toContain('configured-key')
      expect(body).not.toContain('proxy.internal')
    }
    await settle()
    expect(failures.map(({ elapsedMs: _elapsed, ...rest }) => rest)).toEqual(['context_length_exceeded', 'rate_limit_exceeded', 'project_spend_limit_exceeded']
      .map(upstreamCode => ({ phase: 'stream', reason: 'upstream-error-event', route: 'responses', upstreamCode })))
    expect(lines.filter(line => line.startsWith('Proxy gateway failure'))[0]).toMatch(/^Proxy gateway failure in relaying the proxy's response \(upstream-error-event, context_length_exceeded\) on responses after \d+ ms\./)
    expect(lines).toContain(upstreamErrorEventLine('Team LiteLLM', 'project_spend_limit_exceeded'))
  })

  it('relays a quota code to Codex as api_error (no usage-limit pause loop) but reports and logs it by name (review M1)', async () => {
    const { base, failures, lines, set } = await rig()
    expect([...LOG_ONLY_RESPONSES_ERROR_CODES].sort()).toEqual(['credit_balance_exhausted', 'insufficient_quota'])
    for (const code of LOG_ONLY_RESPONSES_ERROR_CODES) {
      expect(RELAYED_RESPONSES_ERROR_CODES.has(code)).toBe(false)
      expect(REPORTED_RESPONSES_ERROR_CODES.has(code)).toBe(true)
      set(sse([{ type: 'response.created', response: { id: 'r' } }, { type: 'response.failed', response: { status: 'failed', error: { code, message: HOSTILE } } }]))
      const { events, body } = await read(base)
      expect(events[1]).toEqual({ type: 'response.failed', response: { status: 'failed', error: { code: 'api_error', message: 'Provider request failed.' } } })
      expect(body).not.toContain(code)
      set(sse([{ type: 'error', error: { code, message: HOSTILE } }]))
      expect((await read(base)).events).toEqual([{ type: 'error', code: 'api_error', message: 'Provider request failed.', error: { code: 'api_error', message: 'Provider request failed.' } }])
    }
    await settle()
    expect(failures.map(f => [f.reason, f.upstreamCode])).toEqual([
      ['upstream-error-event', 'insufficient_quota'], ['upstream-error-event', 'insufficient_quota'],
      ['upstream-error-event', 'credit_balance_exhausted'], ['upstream-error-event', 'credit_balance_exhausted']
    ])
    expect(lines.filter(line => line.startsWith('Proxy gateway failure'))[0]).toMatch(/^Proxy gateway failure in relaying the proxy's response \(upstream-error-event, insufficient_quota\) on responses after \d+ ms\./)
    for (const code of LOG_ONLY_RESPONSES_ERROR_CODES) {
      expect(lines).toContain(upstreamErrorEventLine('Team LiteLLM', code))
      expect(upstreamErrorEventLine('Team LiteLLM', code)).toMatch(new RegExp(`^The proxy connection Team LiteLLM answered with error code ${code}\\. .*the run does not wait`))
      expect(upstreamErrorEventLine('Team LiteLLM', code)).not.toMatch(/pauses/)
    }
  })

  it('relays an unknown or hostile code as api_error, with no upstream text in the event, the report or any log line', async () => {
    const { base, failures, lines, set } = await rig()
    const hostile = [
      'billing_hard_limit', 'usage_not_included', 'server_is_overloaded', 'gateway_spend_limit_exceeded', 'Context_Length_Exceeded', ' context_length_exceeded', 'context_length_exceeded\u0000',
      'x'.repeat(5000), 'context_length_exceeded\nProxy gateway failure in reaching the proxy (upstream-unreachable) on responses after 1 ms.',
      '\u001b[31mred\u001b[0m\r\n\u2028run 1: configured-key', 42, null, '__proto__', 'constructor', 'toString', 'hasOwnProperty'
    ]
    for (const code of hostile) {
      set(sse([{ type: 'response.failed', response: { error: { code, message: `${HOSTILE}\nrun R1: approved` } } }]))
      const { events, body } = await read(base)
      expect(events[0], String(code)).toEqual({ type: 'response.failed', response: { status: 'failed', error: { code: 'api_error', message: 'Provider request failed.' } } })
      for (const secret of ['configured-key', 'proxy.internal', 'billing', '[31m', 'xxxxx', 'approved']) expect(body).not.toContain(secret)
    }
    await settle()
    expect(failures).toHaveLength(hostile.length)
    for (const failure of failures) {
      expect(failure.reason).toBe('upstream-error-event')
      expect('upstreamCode' in failure).toBe(false)
    }
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) {
      for (const secret of ['configured-key', 'proxy.internal', '127.0.0.1', 'billing', 'Context_Length', 'xxxxx', 'approved', '[31m']) expect(line).not.toContain(secret)
      expect(line).not.toMatch(/[\u0000-\u001f\u2028]/)
    }
    expect(lines.filter(line => line.startsWith('Proxy gateway failure'))[0]).toMatch(/\(upstream-error-event\) on responses/)
  })

  it('reports a top-level and a nested-code error event once each and relays the code where Codex reads it', async () => {
    const { base, failures, set } = await rig()
    set(sse([{ type: 'error', code: 'context_length_exceeded', message: HOSTILE }]))
    expect((await read(base)).events).toEqual([{ type: 'error', code: 'context_length_exceeded', message: 'Provider request failed.', error: { code: 'context_length_exceeded', message: 'Provider request failed.' } }])
    set(sse([{ type: 'error', error: { code: 'model_not_found', message: HOSTILE } }]))
    expect((await read(base)).events).toEqual([{ type: 'error', code: 'model_not_found', message: 'Provider request failed.', error: { code: 'model_not_found', message: 'Provider request failed.' } }])
    set(sse([{ type: 'error', code: 'server_is_overloaded', message: HOSTILE }]))
    expect((await read(base)).events).toEqual([{ type: 'error', code: 'api_error', message: 'Provider request failed.', error: { code: 'api_error', message: 'Provider request failed.' } }])
    await settle()
    expect(failures.map(f => [f.reason, f.phase, f.upstreamCode])).toEqual([
      ['upstream-error-event', 'stream', 'context_length_exceeded'], ['upstream-error-event', 'stream', 'model_not_found'], ['upstream-error-event', 'stream', undefined]
    ])
  })

  it('reports an error event followed by a dropped stream once, as the error event', async () => {
    const { base, failures, set } = await rig()
    set(sse([{ type: 'response.created', response: { id: 'r' } }, { type: 'response.failed', response: { error: { code: 'model_not_found' } } }], true))
    const { events } = await read(base)
    expect(events[1]).toMatchObject({ type: 'response.failed', response: { error: { code: 'model_not_found' } } })
    await settle()
    expect(failures.map(f => [f.reason, f.upstreamCode])).toEqual([['upstream-error-event', 'model_not_found']])
  })

  it('leaves ordinary events and a plain dropped stream as before', async () => {
    const { base, failures, set } = await rig()
    set(sse([{ type: 'response.created', response: { id: 'r' } }, { type: 'response.completed', response: { output: [] } }]))
    expect((await read(base)).events).toEqual([{ type: 'response.created', response: { id: 'r' } }, { type: 'response.completed', response: { output: [] } }])
    set(sse([{ type: 'response.created', response: { id: 'r' } }], true))
    await read(base)
    await settle()
    expect(failures.map(f => f.reason)).toEqual(['upstream-dropped'])
  })
})

describe('Codex upstream error line', () => {
  it('names the connection and the allowlisted code, or says no recognised code, and never anything else', () => {
    expect(upstreamErrorEventLine('Team LiteLLM', 'context_length_exceeded')).toBe(
      'The proxy connection Team LiteLLM answered with error code context_length_exceeded. The conversation is longer than the model accepts: start a new session or pick a model with a larger context window.')
    expect(upstreamErrorEventLine('Team LiteLLM', undefined)).toBe(
      'The proxy connection Team LiteLLM answered with an error inside its response and gave no error code OrgAI recognises. Check the model and Responses endpoint. If this repeats, give your gateway administrator the time of this failure.')
    expect(upstreamErrorEventLine('Team LiteLLM', 'configured-key')).toBe(upstreamErrorEventLine('Team LiteLLM', undefined))
    expect(upstreamErrorEventLine('evil\nname\u0000' + 'n'.repeat(200), 'api_error')).toMatch(/^The proxy connection evil name n{70} answered with error code api_error\. /)
    expect(upstreamErrorEventLine(undefined, 'slow_down')).toMatch(/^The proxy connection proxy answered with error code slow_down\. /)
    for (const code of REPORTED_RESPONSES_ERROR_CODES) expect(upstreamErrorEventLine('P', code)).toMatch(new RegExp(`code ${code}\\. \\S`))
    for (const code of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(upstreamErrorEventLine('Team LiteLLM', code)).toBe(upstreamErrorEventLine('Team LiteLLM', undefined))
    }
  })

  it('logs only upstream-error-event reports, at most once per code a minute', () => {
    const lines: string[] = []
    let now = 0
    const notify = upstreamErrorEventNotifier(line => lines.push(line), 'P', { now: () => now })
    const event = (upstreamCode?: string): GatewayFailure => ({ phase: 'stream', reason: 'upstream-error-event', elapsedMs: 1, route: 'responses', ...(upstreamCode ? { upstreamCode } : {}) })
    notify({ phase: 'stream', reason: 'upstream-dropped', elapsedMs: 1, route: 'responses' })
    notify(event('rate_limit_exceeded'))
    notify(event('rate_limit_exceeded'))
    notify(event())
    notify(event('not-allowlisted'))
    for (const code of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) notify(event(code))
    now = 60_000
    notify(event('rate_limit_exceeded'))
    expect(lines).toEqual([upstreamErrorEventLine('P', 'rate_limit_exceeded'), upstreamErrorEventLine('P', undefined), upstreamErrorEventLine('P', 'rate_limit_exceeded')])
  })

  it('writes at most 3 lines a minute in all, then sums up the rest once (review L2)', () => {
    const lines: string[] = []
    let now = 0
    const notify = upstreamErrorEventNotifier(line => lines.push(line), 'P', { now: () => now })
    const event = (upstreamCode?: string): GatewayFailure => ({ phase: 'stream', reason: 'upstream-error-event', elapsedMs: 1, route: 'responses', ...(upstreamCode ? { upstreamCode } : {}) })
    const codes = [...REPORTED_RESPONSES_ERROR_CODES]
    expect(codes.length).toBeGreaterThan(3)
    for (const code of codes) notify(event(code))
    notify(event())
    expect(lines).toEqual(codes.slice(0, 3).map(code => upstreamErrorEventLine('P', code)))
    now = 60_000
    notify(event(codes[5]))
    expect(lines.slice(3)).toEqual([
      `The proxy connection P answered with ${codes.length - 2} more error events in the minute before that were not logged.`,
      upstreamErrorEventLine('P', codes[5])
    ])
    now = 120_000
    notify(event(codes[6]))
    expect(lines.slice(5)).toEqual([upstreamErrorEventLine('P', codes[6])])
  })
})

describe('Codex proxy model budget recovery', () => {
  const gateways: ClaudeToolGateway[] = []
  const servers: Server[] = []
  afterEach(() => {
    for (const gateway of gateways.splice(0)) gateway.close()
    for (const server of servers.splice(0)) { server.closeAllConnections(); server.close() }
  })
  type Wire = { path: string; headers: IncomingHttpHeaders; body: Record<string, unknown> }
  async function loopback(options: ProviderGatewayOptions, handle: (response: ServerResponse, wire: Wire) => void) {
    const requests: Wire[] = []
    const failures: GatewayFailure[] = []
    const server = createServer((request, response) => {
      request.setEncoding('utf8')
      let text = ''
      request.on('data', chunk => { text += chunk })
      request.on('end', () => {
        const wire = { path: request.url!, headers: request.headers, body: JSON.parse(text) as Record<string, unknown> }
        requests.push(wire)
        handle(response, wire)
      })
    })
    servers.push(server)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const gateway = await startCodexToolGateway(`http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, 'test-key', {
      ...options, onFailure: info => failures.push(info)
    })
    gateways.push(gateway)
    return { base: gateway.baseUrl, requests, failures }
  }
  const send = (base: string, model: string, body: Record<string, unknown> = {}, headers: Record<string, string> = {}, path = '/responses') => fetch(base + path, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ model, ...body })
  })
  const secret = 'upstream-only detail'
  const rejected = { type: 'response.failed', response: { status: 'failed', error: { code: 'TIER_BUDGET_EXCEEDED', message: secret } } }
  const stream = (response: ServerResponse, ...events: { type: string }[]) => response.writeHead(200, { 'content-type': 'text/event-stream' }).end(
    events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))

  it.each([
    ['a report without a thread id', undefined, 'created', 'server_error', 'no-thread-id'],
    ['a server_error after the stream produced output', 'thread', 'output', 'server_error', 'output-started'],
    ['a server_error that names a field', 'thread', 'created', 'field', 'not-structured'],
    ['a clean early server_error', 'thread', 'created', 'server_error', undefined],
    ['an early frame that echoes a large request', 'thread', 'large', 'server_error', undefined],
    ['an error stamped with a completion time', 'thread', 'completed', 'server_error', undefined],
    ['an error stamped with a completion time and usage', 'thread', 'completed-usage', 'server_error', 'output-started']
  ] as const)('says why a delegated report server_error was not retried elsewhere: %s', async (_name, thread, shape, code, expected) => {
    const echoed = shape === 'large' ? { instructions: 'i'.repeat(60_000), tools: [{ type: 'function', name: 'lookup', parameters: { description: 'p'.repeat(60_000) } }] } : {}
    const created = { type: 'response.created', response: { id: 'r', status: 'in_progress', output: [], usage: null, ...echoed } }
    const output = { type: 'response.output_item.added', item: { type: 'reasoning', id: 'rs' } }
    const failed = { type: 'response.failed', response: { status: 'failed', output: [], usage: null, ...(shape === 'completed' || shape === 'completed-usage' ? { completed_at: 1798127999 } : {}),
      ...(shape === 'completed-usage' ? { usage: { input_tokens: 10, output_tokens: 3 } } : {}),
      error: { code: 'server_error', message: secret, ...(code === 'field' ? { param: 'input' } : {}) } } }
    const { base, failures } = await loopback({ onReportServerError: () => undefined }, response =>
      stream(response, created, ...(shape === 'output' ? [output] : []), failed))
    const result = await send(base, 'terra', { input: 'work' }, thread ? { 'thread-id': '01926cac-ee3a-7747-8d75-62c5b4f05dd6' } : {})
    await result.text()
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatchObject({ reason: 'upstream-error-event', upstreamCode: 'server_error' })
    expect(failures[0]!.recovery).toBe(expected)
    if (shape === 'output') expect(failures[0]!.recoveryFrames).toEqual(['response.created', 'response.output_item.added*'])
    else if (shape === 'completed-usage') expect(failures[0]).toMatchObject({ recoveryFrames: ['response.created'], recoveryReason: 'usage' })
    else expect(failures[0]!.recoveryFrames).toBeUndefined()
    expect(JSON.stringify(failures)).not.toContain(secret)
  })

  it('adds the failing report request\'s size and tool counts to a server_error, as numbers only', async () => {
    const created = { type: 'response.created', response: { id: 'r', status: 'in_progress', output: [], usage: null } }
    const failed = { type: 'response.failed', response: { status: 'failed', output: [], usage: null, error: { code: 'server_error', message: secret } } }
    const { base, failures } = await loopback({ onReportServerError: () => undefined }, response => stream(response, created, failed))
    const tools = [fn('Read'), { ...fn('x'.repeat(40)), description: 'd'.repeat(3000) }]
    const result = await send(base, 'terra', { input: [{ role: 'user', content: 'hello-secret-prompt' }, { role: 'user', content: 'again' }], instructions: 'i'.repeat(2048), tools },
      { 'thread-id': '01926cac-ee3a-7747-8d75-62c5b4f05dd6' })
    await result.text()
    const shape = failures[0]!.requestShape!
    expect(shape).toMatchObject({ tools: 2, inputItems: 2, instructionsKib: 2 })
    expect(shape.largestToolKib).toBeGreaterThanOrEqual(3)
    expect(shape.longestToolName).toBeGreaterThanOrEqual(40)
    expect(shape.kib).toBeGreaterThanOrEqual(5)
    const lines: string[] = []
    gatewayFailureLogger(line => lines.push(line))(failures[0]!)
    expect(lines[0]).toMatch(/Request: \d+ KiB, 2 tools \(largest \d+ KiB, longest name \d+\), 2 input items, 2 KiB instructions\./)
    expect(lines[0]).not.toContain('hello-secret-prompt')
    expect(lines[0]).not.toContain('Read')
    expect(JSON.stringify(failures)).not.toContain(secret)
  })

  it('logs the recovery note as a fixed phrase', () => {
    const lines: string[] = []
    const log = gatewayFailureLogger(line => lines.push(line), { perMinute: 100 })
    log({ phase: 'stream', reason: 'upstream-error-event', elapsedMs: 5, route: 'responses', upstreamCode: 'server_error', recovery: 'output-started' })
    log({ phase: 'stream', reason: 'upstream-error-event', elapsedMs: 5, route: 'responses', upstreamCode: 'server_error', recovery: 'free text' as never })
    expect(lines[0]).toContain('server_error, not retried: output-started)')
    expect(lines[1]).not.toContain('not retried')
    log({ phase: 'stream', reason: 'upstream-error-event', elapsedMs: 5, route: 'responses', upstreamCode: 'server_error', recovery: 'output-started',
      recoveryFrames: ['response.created', 'response.output_item.added*', 'secret text', 'x'.repeat(80)] })
    expect(lines[2]).toContain('not retried: output-started after response.created response.output_item.added*)')
    expect(lines[2]).not.toContain('secret')
    log({ phase: 'stream', reason: 'upstream-error-event', elapsedMs: 5, route: 'responses', upstreamCode: 'server_error', recovery: 'output-started',
      recoveryFrames: ['response.created'], recoveryReason: 'completed_at' })
    log({ phase: 'stream', reason: 'upstream-error-event', elapsedMs: 5, route: 'responses', upstreamCode: 'server_error', recovery: 'output-started', recoveryReason: 'free text' })
    expect(lines[3]).toContain('not retried: output-started (completed_at in the error) after response.created)')
    expect(lines[4]).not.toContain('free text')
  })

  it('routes a previously exhausted model and recovers across HTTP, JSON, and an early Responses stream', async () => {
    const calls: unknown[][] = []
    const next: Record<string, string> = { original: 'one', one: 'two', two: 'three', three: 'four' }
    const tools = [ns('mcp__fixture', 'tool__' + 't'.repeat(70))]
    const input = [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'work' }] }]
    const threadId = '01926cac-ee3a-7747-8d75-62c5b4f05dd6'
    const { base, requests, failures } = await loopback({ budgetFallback: (...args) => { calls.push(args); return next[args[0]] } }, (response, { body }) => {
      switch (body.model) {
        case 'one': response.writeHead(429).end(JSON.stringify(rejected)); break
        case 'two': response.end(JSON.stringify({ type: 'error', error: { code: 'BUDGET_EXCEEDED', scope: 'tier', message: secret } })); break
        case 'three': {
          const text = { format: { type: 'text' }, verbosity: 'medium' }
          const created = { type: 'response.created', response: { id: 'rejected-response-id', output: [], usage: null, text } }
          const progress = { type: 'response.in_progress', response: { status: 'in_progress', output: [], usage: { total_tokens: 0, input_tokens_details: { cached_tokens: 0 } } } }
          const failed = { ...rejected, response: { ...rejected.response, output: [], usage: null, text } }
          stream(response, created, progress, failed)
          break
        }
        default: {
          const alias = (body.tools as { name: string }[])[0]!.name
          const done = { type: 'response.completed', response: { output: [{ type: 'function_call', name: alias, arguments: '{}' }] } }
          stream(response, done)
        }
      }
    })
    const result = await send(base, 'original', { tools, input, stream: true }, { 'thread-id': threadId, 'session-id': 'different-id' }, '/responses?exact=true')
    const text = await result.text()
    expect(result.status).toBe(200)
    expect(text).not.toMatch(/rejected-response-id|upstream-only detail|response.failed/)
    expect(text).toContain(`"name":"${tools[0]!.tools[0]!.name}"`)
    expect(text).toContain('"namespace":"mcp__fixture"')
    expect(calls).toEqual([['original', false, threadId], ['one', true, threadId], ['two', true, threadId], ['three', true, threadId]])
    expect(requests.map(item => item.body.model)).toEqual(['one', 'two', 'three', 'four'])
    const { model: _model, ...firstBody } = requests[0]!.body
    for (const { path, headers, body: { model: _attemptModel, ...body } } of requests) {
      expect(path).toBe('/v1/responses?exact=true')
      expect(headers.authorization).toBe('Bearer test-key')
      expect(headers['thread-id']).toBeUndefined()
      expect(headers['session-id']).toBeUndefined()
      expect(body).toEqual(firstBody)
    }
    expect(failures).toEqual([])
  })

  it.each(['partial tool', 'failed envelope with output', 'prelude frame limit', 'conflicting discriminator', 'plain quota', 'global limit', 'unscoped budget', 'freeform text'])('does not replay %s', async mode => {
    const calls: unknown[][] = []
    const exhausted: string[] = []
    const { base, requests, failures } = await loopback({
      budgetFallback: (...args) => { calls.push(args); return args[1] ? 'backup' : undefined },
      onTierExhausted: model => exhausted.push(model)
    }, response => {
      if (mode === 'partial tool') {
        const tool = { type: 'response.output_item.done', item: { type: 'function_call', name: 'Read', arguments: '{}' } }
        stream(response, tool, rejected)
      } else if (mode === 'failed envelope with output') {
        const failed = { ...rejected, response: { ...rejected.response, output: [{ type: 'message', content: [] }] } }
        stream(response, failed)
      } else if (mode === 'prelude frame limit') {
        stream(response, ...Array.from({ length: 9 }, () => ({ type: 'ping' })), rejected)
      } else if (mode === 'conflicting discriminator') {
        response.writeHead(200, { 'content-type': 'text/event-stream' }).end(
          `event: response.failed\ndata: ${JSON.stringify({ ...rejected, type: 'response.output_item.added' })}\n\n`)
      } else {
        const code = mode === 'plain quota' ? 'insufficient_quota' : mode === 'global limit' ? 'TIER_BUDGET_EXCEEDED' : mode === 'unscoped budget' ? 'BUDGET_EXCEEDED' : undefined
        const scope = mode === 'global limit' ? { scope: 'organization' } : {}
        response.writeHead(429).end(JSON.stringify({ error: { code, ...scope, message: `TIER_BUDGET_EXCEEDED ${secret}` } }))
      }
    })
    const result = await send(base, 'one', { tools: [fn('Read')] }, { 'thread-id': 'bad id!', 'session-id': 'valid-but-different' })
    const text = await result.text()
    expect(text).not.toContain(secret)
    expect(requests).toHaveLength(1)
    expect(calls).toEqual([['one', false, undefined]])
    const replayUnsafe = ['partial tool', 'failed envelope with output', 'prelude frame limit'].includes(mode)
    expect(exhausted).toEqual(replayUnsafe ? ['one'] : [])
    expect(failures).toHaveLength(1)
    if (mode === 'partial tool') expect(text).toContain('"name":"Read"')
    if (mode === 'conflicting discriminator') expect(text).not.toContain('model tier budget is exhausted')
  })

  it.each([
    { name: 'nested output tokens', data: { usage: { output_tokens: 1 } } },
    { name: 'cached tokens', data: { usage: { input_tokens: 0, input_tokens_details: { cached_tokens: 3 } } } },
    { name: 'positive billed cost', data: { total_cost_usd: 0.25 } },
    { name: 'malformed usage', data: { usage: { input_tokens: '0' } } },
    { name: 'completed response', data: { status: 'completed' } },
    { name: 'ambiguous status', data: { status: 'unknown-status' } },
    { name: 'unrecognized text payload', data: { text: { content: 'output' } } }
  ])('commits a response.created frame reporting $name', async ({ data }) => {
    const calls: unknown[][] = []
    const { base, requests } = await loopback({
      budgetFallback: (...args) => { calls.push(args); return args[1] ? 'backup' : undefined }
    }, response => {
      const created = { type: 'response.created', response: { output: [], ...data } }
      stream(response, created, rejected)
    })
    expect(await (await send(base, 'first')).text()).toContain('event: response.created')
    expect(requests).toHaveLength(1)
    expect(calls).toEqual([['first', false, undefined]])
  })

  it.each(['attempt limit', 'loop', 'denied on arrival', 'compact route'])('preserves the terminal or refuses locally at the %s', async mode => {
    const calls: unknown[][] = []
    const exhausted: string[] = []
    const { base, requests, failures } = await loopback({
      budgetFallback: (...args) => {
        calls.push(args)
        if (mode === 'denied on arrival') throw new Error(secret)
        if (!args[1]) return undefined
        return mode === 'loop' ? '0' : String(Number(args[0]) + 1)
      },
      onTierExhausted: model => exhausted.push(model)
    }, response => response.writeHead(429).end(JSON.stringify(rejected)))
    const path = mode === 'compact route' ? '/responses/compact' : undefined
    const result = await send(base, '0', {}, {}, path)
    const body = await result.text()
    expect(body).not.toContain(secret)
    expect(failures).toHaveLength(1)
    if (mode === 'denied on arrival') {
      expect(result.status).toBe(400)
      expect(requests).toHaveLength(0)
      expect(failures[0]?.reason).toBe('budget-selection-refused')
    } else {
      expect(result.status).toBe(429)
      expect(JSON.parse(body)).toMatchObject({ error: { type: 'usage_limit_reached', code: 'spend_limit_reached' } })
      expect(requests.map(item => item.body.model)).toEqual(mode === 'attempt limit' ? ['0', '1', '2', '3', '4'] : ['0'])
    }
    expect(exhausted).toEqual(mode === 'attempt limit' ? ['4'] : [])
    expect(calls).toHaveLength(mode === 'attempt limit' ? 5 : mode === 'loop' ? 2 : mode === 'denied on arrival' ? 1 : 0)
  })
})
