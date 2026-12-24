import { Agent, createServer, request as httpRequest, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import { connect } from 'node:net'
import { once } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { allowlisted, canonicalToolResponse, claudeErrorEvent, gatewayErrorCode, RELAYED_ERROR_TYPES, gatewayFailureLogger, preHeaderAnswer, ProviderToolNames, startClaudeToolGateway, type ClaudeToolGateway, type GatewayFailure, type GatewayLimits } from './claudeToolGateway'

const long = 'mcp__server_' + 's'.repeat(40) + '__' + 'tool'.repeat(15)
const gateways: ClaudeToolGateway[] = []
const servers: Server[] = []
afterEach(() => {
  for (const gateway of gateways.splice(0)) gateway.close()
  for (const server of servers.splice(0)) { server.closeAllConnections(); server.close() }
})
async function upstream(handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<string> {
  const server = createServer(handler)
  servers.push(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address() as { port: number }
  return `http://127.0.0.1:${address.port}/anthropic`
}
async function gateway(base: string): Promise<ClaudeToolGateway> {
  const result = await startClaudeToolGateway(base, { token: 'configured-token', apiKey: 'configured-key' })
  gateways.push(result)
  return result
}
const post = (base: string, body: unknown, headers: Record<string, string> = {}) => fetch(base + '/v1/messages?beta=true', {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body)
})
const tool = (name: string) => ({ name, input_schema: { type: 'object' } })
/** node:http client with no timeouts of its own: a connection reset shows as `error`, never as a client timeout. */
function raw(base: string, body: unknown = {}, agent?: Agent): Promise<{ status: number; body: string; error?: string }> {
  return new Promise(resolve => {
    const text = JSON.stringify(body)
    const request = httpRequest(base + '/v1/messages', { method: 'POST', agent, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } }, response => {
      let out = ''
      response.setEncoding('utf8')
      response.on('data', (chunk: string) => { out += chunk })
      response.on('end', () => resolve({ status: response.statusCode!, body: out }))
      response.on('error', e => resolve({ status: response.statusCode!, body: out, error: (e as NodeJS.ErrnoException).code ?? e.message }))
    })
    request.on('error', e => resolve({ status: 0, body: '', error: (e as NodeJS.ErrnoException).code ?? e.message }))
    request.end(text)
  })
}
const sse = (response: ServerResponse, text: string): void => { response.writeHead(200, { 'content-type': 'text/event-stream' }); response.end(text) }
/** Failures without their timing (checked to be a non-negative whole number of ms), so the rest compares exactly. */
function fixed(failures: GatewayFailure[]): Omit<GatewayFailure, 'elapsedMs'>[] {
  return failures.map(({ elapsedMs, ...rest }) => {
    expect(Number.isFinite(elapsedMs) && elapsedMs >= 0).toBe(true)
    return rest
  })
}
const M = { route: 'messages' } as const
const STREAM_ERROR = /^event: error\ndata: \{"type":"error","error":\{"type":"api_error","message":"OrgAI provider gateway: the provider stream failed \([a-z-]+\)\."\}\}\n\n$/m

describe('provider tool names', () => {
  it('keeps the supplied 60-character fixture and aliases its full SDK-prefixed identity', () => {
    const name = 'mcp__iga_lumos_write_entitlement_deprovisioning_workflow_set'
    expect(name.length).toBe(60)
    const registry = new ProviderToolNames()
    expect(registry.encode(name)).toBe(name)
    const full = `mcp__iga__${name}`
    expect(full.length).toBeGreaterThan(64)
    const mapped = registry.request({ tools: [tool(full)] })
    expect(canonicalToolResponse({ type: 'tool_use', name: (mapped.body.tools as { name: string }[])[0]!.name }, mapped.names)).toMatchObject({ name: full })
  })
  it('bounds complete names, reserves alias lookalikes, keeps 64-char/native names and roundtrips only advertised tools', () => {
    const registry = new ProviderToolNames()
    const alias = registry.encode(long)
    expect(alias.length).toBeLessThanOrEqual(64)
    expect(registry.encode(long)).toBe(alias)
    expect(registry.encode(alias)).not.toBe(alias)
    expect(registry.encode('a'.repeat(64))).toBe('a'.repeat(64))
    const { body, names } = registry.request({ model: 'us.openai.gpt-6.1-terra', tools: [tool(long), tool(alias), tool('Read')],
      tool_choice: { type: 'tool', name: long }, messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: '1', name: long, input: { name: long } }] }] })
    expect(body.model).toBe('us.openai.gpt-6.1-terra')
    expect(body.tool_choice).toEqual({ type: 'tool', name: alias })
    expect(body.messages).toEqual([{ role: 'assistant', content: [{ type: 'tool_use', id: '1', name: alias, input: { name: long } }] }])
    expect(canonicalToolResponse({ content: [{ type: 'tool_use', name: alias, input: { name: alias } }, { type: 'server_tool_use', name: 'web_search' }] }, names))
      .toEqual({ content: [{ type: 'tool_use', name: long, input: { name: alias } }, { type: 'server_tool_use', name: 'web_search' }] })
    expect(canonicalToolResponse({ type: 'tool_use', name: 'unknown' }, names)).toEqual({ type: 'tool_use', name: 'unknown' })
    expect(() => canonicalToolResponse({ type: 'tool_use', name: 'orgai_fn_unknown' }, names)).toThrow('Unknown')
    expect(() => registry.request({ tools: [tool(long), tool(long)] })).toThrow('Duplicate')
    const historyOnly = registry.request({ messages: [{ content: [{ type: 'tool_use', name: long }] }] })
    expect(() => canonicalToolResponse({ type: 'tool_use', name: alias }, historyOnly.names)).toThrow('Unknown')
  })

  it('detects hash collisions rather than routing to another identity; registry survives added and removed tools', () => {
    const registry = new ProviderToolNames(s => s.includes('other') && s.endsWith(',0]') ? 'a'.repeat(64) : s.includes('other') ? 'b'.repeat(64) : 'a'.repeat(64))
    const first = registry.request({ tools: [tool(long)] })
    const second = registry.request({ tools: [tool(long), tool(long + 'other')] })
    expect(new Set((second.body.tools as { name: string }[]).map(t => t.name)).size).toBe(2)
    expect((first.body.tools as { name: string }[])[0]!.name).toBe((second.body.tools as { name: string }[])[0]!.name)
    const removed = registry.request({ tools: [tool(long + 'other')] })
    expect(() => canonicalToolResponse({ type: 'tool_use', name: (first.body.tools as { name: string }[])[0]!.name }, removed.names)).toThrow()
    expect(() => new ProviderToolNames(() => 'a'.repeat(64)).request({ tools: [tool(long), tool(long + 'other')] })).toThrow('collision')
  })

  it('maps structured Tool Search references in both directions while leaving text untouched', () => {
    const registry = new ProviderToolNames()
    const alias = registry.encode(long)
    const reference = { type: 'tool_reference', tool_name: long }
    const text = { type: 'text', text: alias }
    const clientResult = { type: 'tool_result', tool_use_id: 'use-1', content: [reference, text] }
    const searchResult = { type: 'tool_search_tool_result', content: { type: 'tool_search_tool_search_result', tool_references: [reference] } }
    const { body, names } = registry.request({ tools: [{ ...tool(long), defer_loading: true }], messages: [{ content: [clientResult, searchResult] }] })
    const aliased = { ...reference, tool_name: alias }
    expect(body).toEqual({ tools: [{ ...tool(alias), defer_loading: true }], messages: [{ content: [
      { ...clientResult, content: [aliased, text] }, { ...searchResult, content: { ...searchResult.content, tool_references: [aliased] } }
    ] }] })
    expect(canonicalToolResponse({ content: [{ ...clientResult, content: [aliased, text] }] }, names)).toEqual({ content: [clientResult] })
    expect(canonicalToolResponse({ type: 'content_block_start', content_block: {
      ...searchResult, content: { ...searchResult.content, tool_references: [aliased] }
    } }, names)).toEqual({ type: 'content_block_start', content_block: searchResult })
    expect(() => canonicalToolResponse({ ...reference, tool_name: 'orgai_fn_unadvertised' }, names)).toThrow('Unknown provider tool name.')
  })
})

describe('Claude proxy HTTP tool gateway', () => {
  it('injects configured auth, drops caller credentials/routing/cookies, preserves model/path and reverses JSON names', async () => {
    let observed: { headers: IncomingMessage['headers']; url: string; body: any } | undefined
    const base = await upstream(async (request, response) => {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      observed = { headers: request.headers, url: request.url!, body }
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ content: [{ type: 'tool_use', name: body.tools[0].name, id: 'call1', input: {} }] }))
    })
    const g = await gateway(base)
    const result = await post(g.baseUrl, { model: 'us.openai.gpt-6.1-terra', tools: [tool(long)] }, {
      authorization: 'Bearer caller', 'x-api-key': 'caller', cookie: 'private', 'x-forwarded-host': 'evil', 'anthropic-version': '2023-06-01',
      'x-databricks-use-coding-agent-mode': 'true'
    })
    expect(result.status).toBe(200)
    expect(await result.json()).toMatchObject({ content: [{ name: long }] })
    expect(observed!.url).toBe('/anthropic/v1/messages?beta=true')
    expect(observed!.body.model).toBe('us.openai.gpt-6.1-terra')
    expect(observed!.body.tools[0].name.length).toBeLessThanOrEqual(64)
    expect(observed!.headers).toMatchObject({ authorization: 'Bearer configured-token', 'x-api-key': 'configured-key', 'anthropic-version': '2023-06-01' })
    expect(observed!.headers.cookie).toBeUndefined()
    expect(observed!.headers['x-forwarded-host']).toBeUndefined()
    expect(observed!.headers['x-databricks-use-coding-agent-mode']).toBeUndefined()
  })

  it('authenticates before body read, rejects unknown routes and does not follow redirects or reflect error secrets', async () => {
    let requests = 0
    const base = await upstream((_request, response) => { requests++; response.writeHead(307, { location: base + '/redirect', 'retry-after': '3' }).end('configured-token') })
    const g = await gateway(base)
    expect((await post(g.baseUrl.replace(/\/[a-f0-9]{64}$/, '/wrong'), {})).status).toBe(403)
    expect((await fetch(g.baseUrl + '/other', { method: 'POST', body: 'invalid' })).status).toBe(404)
    expect(requests).toBe(0)
    const result = await post(g.baseUrl, {})
    expect(result.status).toBe(502)
    expect(await result.text()).not.toContain('configured-token')
    expect(requests).toBe(1)
  })

  it('reverses chunked CRLF SSE frames while preserving native tools, text and arguments', async () => {
    const base = await upstream(async (request, response) => {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const name = JSON.parse(Buffer.concat(chunks).toString()).tools[0].name
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const frames = `event: content_block_start\r\ndata: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: '1', name, input: {} } })}\r\n\r\nevent: content_block_delta\r\ndata: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: name } })}\r\n\r\ndata: [DONE]\r\n\r\n`
      for (let i = 0; i < frames.length; i += 7) response.write(frames.slice(i, i + 7))
      response.end()
    })
    const g = await gateway(base)
    const result = await post(g.baseUrl, { tools: [tool(long)] })
    const text = await result.text()
    expect(text).toContain(`"name":"${long}"`)
    expect(text).toMatch(/"partial_json":"orgai_fn_/)
    expect(text).toContain('data: [DONE]')
  })

  it('bounds request and JSON response bodies and refuses unknown reserved response tool aliases', async () => {
    let mode = 'unknown'
    const base = await upstream((_request, response) => { response.setHeader('content-type', 'application/json'); response.end(mode === 'unknown' ? JSON.stringify({ content: [{ type: 'tool_use', name: 'orgai_fn_spoof' }] }) : ' '.repeat(16 * 1024 * 1024 + 1)) })
    const g = await gateway(base)
    expect((await post(g.baseUrl, { tools: [tool(long)] })).status).toBe(502)
    mode = 'large'
    expect((await post(g.baseUrl, {})).status).toBe(502)
    const tooLarge = await post(g.baseUrl, { text: 'x'.repeat(32 * 1024 * 1024) })
    expect(tooLarge.status).toBe(413)
    expect(((await tooLarge.json()) as { error: { type: string } }).error.type).toBe('request_too_large')
  })

  it('aborts upstream streaming when the downstream disconnects or the session closes', async () => {
    let closed!: () => void
    const disconnected = new Promise<void>(resolve => { closed = resolve })
    const base = await upstream((_request, response) => { response.writeHead(200, { 'content-type': 'text/event-stream' }); response.write('event: ping\ndata: {"type":"ping"}\n\n'); response.once('close', closed) })
    const g = await gateway(base)
    const abort = new AbortController()
    const result = await fetch(g.baseUrl + '/v1/messages', { method: 'POST', body: '{}', signal: abort.signal })
    expect((await result.body!.getReader().read()).done).toBe(false)
    abort.abort()
    await disconnected
    g.close()
    await expect(post(g.baseUrl, {})).rejects.toThrow()
  })

  it('closes an active upstream stream on session teardown', async () => {
    let closed!: () => void
    const disconnected = new Promise<void>(resolve => { closed = resolve })
    const base = await upstream((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('data: {"type":"ping"}\n\n')
      response.once('close', closed)
    })
    const g = await gateway(base)
    const result = await post(g.baseUrl, {})
    const reader = result.body!.getReader()
    await reader.read()
    g.close()
    await disconnected
    await expect(reader.read()).rejects.toThrow()
  })

  it('forwards SSE ping events and comment frames unchanged', async () => {
    const base = await upstream((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(': keep-alive\n\nevent: ping\ndata: {"type":"ping"}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n')
    })
    const g = await gateway(base)
    const text = (await raw(g.baseUrl)).body
    expect(text).toContain(': keep-alive\n\n')
    expect(text).toContain('event: ping\ndata: {"type":"ping"}\n\n')
  })

  it('bounds SSE frames and hides provider diagnostics in HTTP200 JSON and SSE error payloads', async () => {
    let mode = 'json'
    const base = await upstream((_request, response) => {
      response.setHeader('content-type', mode === 'json' ? 'application/json' : 'text/event-stream')
      const error = JSON.stringify({ type: 'error', error: { message: 'configured-token secret diagnostics' } })
      response.end(mode === 'json' ? error : mode === 'sse' ? `event: error\ndata: ${error}\n\n` : 'data: ' + 'x'.repeat(1024 * 1024 + 1))
    })
    const g = await gateway(base)
    expect(await (await post(g.baseUrl, {})).text()).not.toContain('configured-token')
    mode = 'sse'
    expect(await (await post(g.baseUrl, {})).text()).not.toContain('configured-token')
    mode = 'large'
    const result = await post(g.baseUrl, {})
    expect(result.status).toBe(502)
  })
})

// Reproductions of connection resets the gateway caused where a direct connection to the proxy would not.
describe('provider gateway connection resets', () => {
  it('keeps an idle kept-alive client socket open past Node\'s 5 s default and serves the next request on it', async () => {
    const base = await upstream((_request, response) => { response.setHeader('content-type', 'application/json'); response.end('{"content":[]}') })
    const g = await gateway(base)
    const url = new URL(g.baseUrl)
    const socket = connect(Number(url.port), '127.0.0.1')
    await once(socket, 'connect')
    let closed = false
    socket.on('close', () => { closed = true })
    socket.on('error', () => {})
    const exchange = async (): Promise<string> => {
      let text = ''
      const done = new Promise<void>(resolve => {
        const onData = (chunk: Buffer): void => { text += chunk.toString(); if (text.includes('{"content":[]}')) { socket.off('data', onData); resolve() } }
        socket.on('data', onData)
      })
      socket.write(`POST ${url.pathname}/v1/messages HTTP/1.1\r\nhost: 127.0.0.1\r\ncontent-type: application/json\r\ncontent-length: 2\r\nconnection: keep-alive\r\n\r\n{}`)
      await done
      return text
    }
    expect(await exchange()).toMatch(/^HTTP\/1\.1 200/)
    // Node closes an idle socket after keepAliveTimeout (5 s) plus keepAliveTimeoutBuffer (1 s on Node 22.22).
    await new Promise(resolve => setTimeout(resolve, 6500))
    expect(closed).toBe(false)
    expect(await exchange()).toMatch(/^HTTP\/1\.1 200/)
    socket.destroy()
  }, 15000)

  it('passes an unknown tool name without the reserved prefix through (SSE and JSON) instead of cutting the response', async () => {
    let mode = 'sse'
    const base = await upstream((_request, response) => {
      const block = { type: 'tool_use', id: 't1', name: 'NotOffered', input: {} }
      if (mode === 'sse') sse(response, `event: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: block })}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n`)
      else { response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ content: [block] })) }
    })
    const g = await gateway(base)
    const streamed = await raw(g.baseUrl, { tools: [tool(long)] })
    expect(streamed.error).toBeUndefined()
    expect(streamed.body).toContain('"name":"NotOffered"')
    expect(streamed.body).toContain('message_stop')
    mode = 'json'
    const json = await raw(g.baseUrl, { tools: [tool(long)] })
    expect(json.status).toBe(200)
    expect(JSON.parse(json.body)).toMatchObject({ content: [{ name: 'NotOffered' }] })
  })

  it('ends the stream with a sanitized API error event, not a reset, for an unknown reserved alias', async () => {
    const base = await upstream((_request, response) => {
      sse(response, `event: message_start\ndata: {"type":"message_start"}\n\nevent: content_block_start\ndata: ${JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't1', name: 'orgai_fn_' + 'a'.repeat(55), input: {} } })}\n\n`)
    })
    const g = await gateway(base)
    const result = await raw(g.baseUrl, { tools: [tool(long)] })
    expect(result.error).toBeUndefined()
    expect(result.body).toContain('message_start')
    expect(result.body).not.toContain('orgai_fn_aaaa')
    expect(result.body).toMatch(STREAM_ERROR)
  })

  it('flushes a complete final event that lacks the trailing blank line', async () => {
    const base = await upstream((_request, response) => sse(response, 'event: message_start\ndata: {"type":"message_start"}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n'))
    const g = await gateway(base)
    const result = await raw(g.baseUrl)
    expect(result.error).toBeUndefined()
    expect(result.body).toContain('event: message_stop\ndata: {"type":"message_stop"}\n\n')
    expect(result.body).not.toContain('event: error')
  })

  it('answers a truncated final event, a non-JSON data frame and an upstream drop with an API error event, not a reset', async () => {
    let mode = 'truncated'
    const base = await upstream((_request, response) => {
      if (mode === 'truncated') return sse(response, 'event: message_start\ndata: {"type":"message_start"}\n\nevent: content_block_delta\ndata: {"type":"content_bl')
      if (mode === 'text') return sse(response, 'event: message_start\ndata: {"type":"message_start"}\n\ndata: upstream said configured-token\n\n')
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('event: message_start\ndata: {"type":"message_start"}\n\n')
      setTimeout(() => response.socket?.destroy(), 50)
    })
    const g = await gateway(base)
    for (const next of ['truncated', 'text', 'drop']) {
      mode = next
      const result = await raw(g.baseUrl)
      expect(result.error, next).toBeUndefined()
      expect(result.body, next).toContain('message_start')
      expect(result.body, next).toMatch(STREAM_ERROR)
      expect(result.body, next).not.toContain('configured-token')
    }
  })

  it('accepts a request body above 16 MB up to the 32 MB Messages API limit', async () => {
    let size = 0
    const base = await upstream(async (request, response) => {
      for await (const chunk of request) size += (chunk as Buffer).byteLength
      response.setHeader('content-type', 'application/json'); response.end('{"content":[]}')
    })
    const g = await gateway(base)
    const result = await raw(g.baseUrl, { messages: [{ role: 'user', content: 'x'.repeat(20 * 1024 * 1024) }] })
    expect(result.status).toBe(200)
    expect(size).toBeGreaterThan(20 * 1024 * 1024)
  })

  async function timed(base: string, limits: Partial<GatewayLimits>, failures: GatewayFailure[] = []): Promise<ClaudeToolGateway> {
    const result = await startClaudeToolGateway(base, { token: 'configured-token' }, { limits, onFailure: info => failures.push(info) })
    gateways.push(result)
    return result
  }
  /** Upstream that streams `count` pings `every` ms apart, then message_stop. */
  const pinging = (count: number, every: number) => (_request: IncomingMessage, response: ServerResponse): void => {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    let sent = 0
    const timer = setInterval(() => {
      if (++sent > count) { clearInterval(timer); response.end('event: message_stop\ndata: {"type":"message_stop"}\n\n'); return }
      response.write('event: ping\ndata: {"type":"ping"}\n\n')
    }, every)
    response.on('close', () => clearInterval(timer))
  }

  it('times out on upstream silence, not on total length: a stream that keeps sending outlives the idle limit', async () => {
    const failures: GatewayFailure[] = []
    const base = await upstream(pinging(10, 60))
    const g = await timed(base, { upstreamIdleMs: 250 }, failures)
    const result = await raw(g.baseUrl)
    expect(result.error).toBeUndefined()
    expect(result.body.match(/event: ping/g)).toHaveLength(10)
    expect(result.body).toContain('message_stop')
    expect(failures).toEqual([])
  })

  it('ends a silent upstream with an API error event after the idle limit and reports upstream-timeout', async () => {
    const failures: GatewayFailure[] = []
    const base = await upstream((_request, response) => { response.writeHead(200, { 'content-type': 'text/event-stream' }); response.write('event: message_start\ndata: {"type":"message_start"}\n\n') })
    const g = await timed(base, { upstreamIdleMs: 200 }, failures)
    const result = await raw(g.baseUrl)
    expect(result.error).toBeUndefined()
    expect(result.body).toMatch(STREAM_ERROR)
    expect(result.body).toContain('(upstream-timeout)')
    expect(fixed(failures)).toEqual([{ phase: 'stream', reason: 'upstream-timeout', ...M }])
  })

  it('server headers/request timeouts cut neither a long response nor an idle kept-alive client socket', async () => {
    const base = await upstream(pinging(8, 100))
    const g = await timed(base, { headersTimeoutMs: 150, requestTimeoutMs: 200, connectionsCheckingIntervalMs: 25 })
    const agent = new Agent({ keepAlive: true, maxSockets: 1 })
    const first = await raw(g.baseUrl, {}, agent)
    expect(first.error).toBeUndefined()
    expect(first.body).toContain('message_stop')
    await new Promise(resolve => setTimeout(resolve, 400))
    const second = await raw(g.baseUrl, {}, agent)
    expect(second.error).toBeUndefined()
    expect(second.body).toContain('message_stop')
    agent.destroy()
  })

  it('the upstream pool timeout closes idle sockets only: a silent gap inside an active stream is not cut', async () => {
    const base = await upstream((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('event: ping\ndata: {"type":"ping"}\n\n')
      setTimeout(() => response.end('event: message_stop\ndata: {"type":"message_stop"}\n\n'), 400)
    })
    const g = await timed(base, { upstreamFreeSocketMs: 50 })
    const result = await raw(g.baseUrl)
    expect(result.error).toBeUndefined()
    expect(result.body).toContain('message_stop')
  })

  it('retries once on a fresh socket when the proxy reset an idle pooled connection', async () => {
    let requests = 0
    const used = new Set<unknown>()
    const base = await upstream((request, response) => {
      requests++
      // The proxy closed the kept-alive socket just as the gateway reused it: that request is reset unanswered.
      if (used.has(request.socket)) { request.socket.resetAndDestroy(); return }
      used.add(request.socket)
      response.setHeader('content-type', 'application/json')
      response.end('{"content":[]}')
    })
    const g = await timed(base, { upstreamFreeSocketMs: 60_000 })
    expect((await raw(g.baseUrl)).status).toBe(200)
    const second = await raw(g.baseUrl)
    expect(second.status).toBe(200)
    expect(requests).toBe(3)
  })

  /** Upstream counting requests; `handle` gets the request number and whether its socket served an earlier one. */
  async function counting(handle: (n: number, reused: boolean, request: IncomingMessage, response: ServerResponse) => void): Promise<{ base: string; count: () => number }> {
    let requests = 0
    const used = new Set<unknown>()
    const base = await upstream((request, response) => {
      const reused = used.has(request.socket)
      used.add(request.socket)
      handle(++requests, reused, request, response)
    })
    return { base, count: () => requests }
  }
  const okJson = (response: ServerResponse): void => { response.setHeader('content-type', 'application/json'); response.end('{"content":[]}') }

  it('does not retry a reset on a fresh socket', async () => {
    const failures: GatewayFailure[] = []
    const up = await counting((_n, _reused, request) => request.socket.resetAndDestroy())
    const g = await timed(up.base, {}, failures)
    expect((await raw(g.baseUrl)).status).toBe(502)
    expect(up.count()).toBe(1)
    expect(fixed(failures)).toEqual([{ phase: 'upstream-connect', reason: 'upstream-unreachable', code: 'ECONNRESET', ...M }])
  })

  it('does not retry a reset after the response headers or mid-stream on a reused socket', async () => {
    let mode = 'json'
    const up = await counting((n, _reused, request, response) => {
      if (n % 2 === 1) return okJson(response)
      response.writeHead(200, { 'content-type': mode === 'json' ? 'application/json' : 'text/event-stream' })
      if (mode === 'json') response.flushHeaders()
      else response.write('event: message_start\ndata: {"type":"message_start"}\n\n')
      setTimeout(() => request.socket.resetAndDestroy(), 30)
    })
    const g = await timed(up.base, { upstreamFreeSocketMs: 60_000 })
    expect((await raw(g.baseUrl)).status).toBe(200)
    expect((await raw(g.baseUrl)).status).toBe(502)
    expect(up.count()).toBe(2)
    mode = 'sse'
    expect((await raw(g.baseUrl)).status).toBe(200)
    const streamed = await raw(g.baseUrl)
    expect(streamed.body).toMatch(STREAM_ERROR)
    expect(up.count()).toBe(4)
  })

  it('does not retry a reset on a reused socket that arrives after the stale-socket window', async () => {
    const failures: GatewayFailure[] = []
    const up = await counting((_n, reused, request, response) => {
      if (!reused) return okJson(response)
      setTimeout(() => request.socket.resetAndDestroy(), 200)
    })
    const g = await timed(up.base, { upstreamFreeSocketMs: 60_000, staleSocketRetryWindowMs: 50 }, failures)
    expect((await raw(g.baseUrl)).status).toBe(200)
    expect((await raw(g.baseUrl)).status).toBe(502)
    expect(up.count()).toBe(2)
    expect(fixed(failures)).toEqual([{ phase: 'upstream-connect', reason: 'upstream-unreachable', code: 'ECONNRESET', ...M }])
  })

  it('makes exactly two attempts when the retry is reset too, the second on a one-shot connection, then answers 502', async () => {
    const fresh: boolean[] = []
    const up = await counting((n, reused, request, response) => {
      if (n === 1) return okJson(response)
      fresh.push(!reused)
      request.socket.resetAndDestroy()
    })
    const g = await timed(up.base, { upstreamFreeSocketMs: 60_000 })
    expect((await raw(g.baseUrl)).status).toBe(200)
    expect((await raw(g.baseUrl)).status).toBe(502)
    expect(up.count()).toBe(3)
    // The first try reused the pooled socket; the retry was a new connection that asked to close.
    expect(fresh).toEqual([false, true])
  })

  it('retries on a new connection, not on a second stale pooled socket', async () => {
    let stale = false
    const fresh: boolean[] = []
    const up = await counting((_n, reused, request, response) => {
      if (!stale) { setTimeout(() => okJson(response), 50); return }
      fresh.push(!reused)
      if (reused) return request.socket.resetAndDestroy()
      okJson(response)
    })
    const g = await timed(up.base, { upstreamFreeSocketMs: 60_000 })
    // Two concurrent requests leave two idle sockets in the gateway's pool.
    expect((await Promise.all([raw(g.baseUrl), raw(g.baseUrl)])).map(r => r.status)).toEqual([200, 200])
    stale = true
    expect((await raw(g.baseUrl)).status).toBe(200)
    expect(fresh).toEqual([false, true])
  })

  it('does not retry once the agent\'s request was aborted', async () => {
    let held!: () => void
    const holding = new Promise<void>(resolve => { held = resolve })
    const up = await counting((_n, reused, request, response) => {
      if (!reused) return okJson(response)
      held()
      request.once('close', () => request.socket.resetAndDestroy())
    })
    const g = await timed(up.base, { upstreamFreeSocketMs: 60_000 })
    expect((await raw(g.baseUrl)).status).toBe(200)
    const abort = new AbortController()
    const pending = fetch(g.baseUrl + '/v1/messages', { method: 'POST', body: '{}', signal: abort.signal }).catch(() => undefined)
    await holding
    abort.abort()
    await pending
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(up.count()).toBe(2)
  })

  it('bounds decompressed bodies: gzip and brotli bombs give response-too-large (JSON) and event-too-large (SSE)', async () => {
    const failures: GatewayFailure[] = []
    let mode = 'gzip-json'
    const jsonBomb = ' '.repeat(16 * 1024 * 1024 + 1)
    const sseBomb = 'event: message_start\ndata: {"type":"message_start"}\n\ndata: ' + 'x'.repeat(2 * 1024 * 1024)
    const base = await upstream((_request, response) => {
      const [coding, kind] = mode.split('-')
      const text = kind === 'json' ? jsonBomb : sseBomb
      response.writeHead(200, { 'content-type': kind === 'json' ? 'application/json' : 'text/event-stream', 'content-encoding': coding === 'gzip' ? 'gzip' : 'br' })
      response.end(coding === 'gzip' ? gzipSync(text) : brotliCompressSync(text))
    })
    const g = await timed(base, {}, failures)
    for (const next of ['gzip-json', 'br-json']) {
      mode = next
      expect((await raw(g.baseUrl)).status, next).toBe(502)
    }
    for (const next of ['gzip-sse', 'br-sse']) {
      mode = next
      expect((await raw(g.baseUrl)).body, next).toMatch(STREAM_ERROR)
    }
    expect(fixed(failures)).toEqual([
      { phase: 'stream', reason: 'response-too-large', ...M }, { phase: 'stream', reason: 'response-too-large', ...M },
      { phase: 'stream', reason: 'event-too-large', ...M }, { phase: 'stream', reason: 'event-too-large', ...M }
    ])
  })

  it('answers 502 for an unsupported content coding', async () => {
    const failures: GatewayFailure[] = []
    const base = await upstream((_request, response) => { response.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'compress' }).end('{}') })
    const g = await timed(base, {}, failures)
    expect((await raw(g.baseUrl)).status).toBe(502)
    expect(fixed(failures)).toEqual([{ phase: 'stream', reason: 'response-invalid', ...M }])
  })

  it('closes a connection that got 403 or 404 instead of keeping it open', async () => {
    const base = await upstream((_request, response) => okJson(response))
    const g = await gateway(base)
    const url = new URL(g.baseUrl)
    for (const path of ['/wrong/v1/messages', `${url.pathname}/other`]) {
      const socket = connect(Number(url.port), '127.0.0.1')
      socket.on('error', () => {})
      await once(socket, 'connect')
      let text = ''
      socket.on('data', (chunk: Buffer) => { text += chunk.toString() })
      const closed = once(socket, 'close')
      socket.write(`POST ${path} HTTP/1.1\r\nhost: 127.0.0.1\r\ncontent-type: application/json\r\ncontent-length: 2\r\nconnection: keep-alive\r\n\r\n{}`)
      await closed
      expect(text, path).toMatch(/^HTTP\/1\.1 40[34]/)
      expect(text.toLowerCase(), path).toContain('connection: close')
    }
  })

  it('ends the stream cleanly, without an error frame, when the upstream fails after message_stop', async () => {
    const failures: GatewayFailure[] = []
    const base = await upstream((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('event: message_start\ndata: {"type":"message_start"}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n')
      setTimeout(() => response.socket?.destroy(), 50)
    })
    const g = await timed(base, {}, failures)
    const result = await raw(g.baseUrl)
    expect(result.error).toBeUndefined()
    expect(result.body).toContain('message_stop')
    expect(result.body).not.toContain('event: error')
    expect(fixed(failures)).toEqual([{ phase: 'stream', reason: 'upstream-dropped', code: 'ECONNRESET', ...M }])
  })

  it('cuts a stream that keeps sending at the total ceiling with an API error event', async () => {
    const failures: GatewayFailure[] = []
    const base = await upstream(pinging(50, 40))
    const g = await timed(base, { upstreamIdleMs: 10_000, upstreamTotalMs: 300 }, failures)
    const result = await raw(g.baseUrl)
    expect(result.error).toBeUndefined()
    expect(result.body).toContain('event: ping')
    expect(result.body).toContain('(upstream-timeout)')
    expect(result.body).not.toContain('message_stop')
    expect(fixed(failures)).toEqual([{ phase: 'stream', reason: 'upstream-timeout', ...M }])
  })

  it('still refuses redirects and decodes a gzip response the proxy sent despite identity', async () => {
    let mode = 'redirect'
    const failures: GatewayFailure[] = []
    const base = await upstream((_request, response) => {
      if (mode === 'redirect') { response.writeHead(302, { location: 'http://127.0.0.1:1/elsewhere' }).end(); return }
      response.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' })
      response.end(gzipSync(JSON.stringify({ content: [{ type: 'text', text: 'hi' }] })))
    })
    const g = await timed(base, {}, failures)
    const redirected = await raw(g.baseUrl)
    expect(redirected.status).toBe(502)
    expect(redirected.body).not.toContain('elsewhere')
    mode = 'gzip'
    expect(JSON.parse((await raw(g.baseUrl)).body)).toEqual({ content: [{ type: 'text', text: 'hi' }] })
    expect(fixed(failures)).toEqual([{ phase: 'upstream-status', reason: 'upstream-redirect', ...M }])
  })

  it('reports each failure with fixed values only and never upstream text, addresses or credentials', async () => {
    const failures: GatewayFailure[] = []
    let mode = 'status'
    const base = await upstream((_request, response) => {
      if (mode === 'status') { response.writeHead(529, { 'content-type': 'application/json' }).end('{"error":"configured-token overloaded"}'); return }
      if (mode === 'alias') return sse(response, `data: ${JSON.stringify({ type: 'content_block_start', content_block: { type: 'tool_use', name: 'orgai_fn_x' } })}\n\n`)
      sse(response, 'event: message_start\ndata: {"type":"message_start"}\n\ndata: ' + 'x'.repeat(1024 * 1024 + 1))
    })
    const g = await timed(base, {}, failures)
    const status = await raw(g.baseUrl)
    expect(status.status).toBe(529)
    expect(status.body).not.toContain('configured-token')
    mode = 'alias'
    expect((await raw(g.baseUrl)).status).toBe(502)
    mode = 'frame'
    expect((await raw(g.baseUrl)).body).toMatch(STREAM_ERROR)
    expect((await raw(g.baseUrl, 'not an object')).status).toBe(400)
    const closed = await startClaudeToolGateway('http://127.0.0.1:1', {}, { onFailure: info => failures.push(info) })
    gateways.push(closed)
    expect((await raw(closed.baseUrl)).status).toBe(502)
    expect(fixed(failures)).toEqual([
      { phase: 'upstream-status', reason: 'upstream-http-error', status: 529, ...M },
      { phase: 'stream', reason: 'unknown-tool-alias', ...M },
      { phase: 'stream', reason: 'event-too-large', ...M },
      { phase: 'request', reason: 'request-invalid', ...M },
      { phase: 'upstream-connect', reason: 'upstream-unreachable', code: 'ECONNREFUSED', ...M }
    ])
  })

  it('does not report a client that hangs up mid-stream', async () => {
    const failures: GatewayFailure[] = []
    const base = await upstream(pinging(50, 20))
    const g = await timed(base, {}, failures)
    const abort = new AbortController()
    const result = await fetch(g.baseUrl + '/v1/messages', { method: 'POST', body: '{}', signal: abort.signal })
    await result.body!.getReader().read()
    abort.abort()
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(failures).toEqual([])
  })
})

describe('gateway failure log', () => {
  it('writes the fixed line, at most three a minute, then sums up the skipped ones', () => {
    const lines: string[] = []
    let now = 0
    const log = gatewayFailureLogger(line => lines.push(line), { now: () => now })
    log({ phase: 'stream', reason: 'upstream-dropped', code: 'ECONNRESET', elapsedMs: 61234.6, route: 'messages' })
    log({ phase: 'upstream-status', reason: 'upstream-http-error', status: 503, elapsedMs: 120, route: 'count_tokens' })
    log({ phase: 'upstream-connect', reason: 'upstream-unreachable', code: 'tls', elapsedMs: 8, route: 'messages' })
    log({ phase: 'stream', reason: 'event-invalid', elapsedMs: 1, route: 'messages' })
    log({ phase: 'stream', reason: 'event-invalid', elapsedMs: 1, route: 'messages' })
    now = 60_000
    log({ phase: 'request', reason: 'request-too-large', elapsedMs: 3, route: 'responses' })
    expect(lines).toEqual([
      'Proxy gateway failure in relaying the proxy\'s response (upstream-dropped, ECONNRESET) on messages after 61235 ms. The agent sees this request fail with a provider error.',
      'Proxy gateway failure in the proxy\'s reply (upstream-http-error, HTTP 503) on count_tokens after 120 ms. The agent sees this request fail with a provider error.',
      'Proxy gateway failure in reaching the proxy (upstream-unreachable, tls) on messages after 8 ms. The agent sees this request fail with a provider error.',
      'Proxy gateway: 2 more failures in the minute before were not logged.',
      'Proxy gateway failure in reading the agent\'s request (request-too-large) on responses after 3 ms. The agent sees this request fail with a provider error.'
    ])
  })

  it('adds an upstream-error-event\'s allowlisted code to the line and drops any value not shaped like one', () => {
    const lines: string[] = []
    const log = gatewayFailureLogger(line => lines.push(line), { now: () => 0 })
    log({ phase: 'stream', reason: 'upstream-error-event', upstreamCode: 'context_length_exceeded', elapsedMs: 12, route: 'responses' })
    log({ phase: 'stream', reason: 'upstream-error-event', elapsedMs: 3, route: 'messages' })
    log({ phase: 'stream', reason: 'upstream-error-event', upstreamCode: 'x) on y\nforged line configured-token', elapsedMs: 3, route: 'messages' })
    expect(lines).toEqual([
      'Proxy gateway failure in relaying the proxy\'s response (upstream-error-event, context_length_exceeded) on responses after 12 ms. The agent sees this request fail with a provider error.',
      'Proxy gateway failure in relaying the proxy\'s response (upstream-error-event) on messages after 3 ms. The agent sees this request fail with a provider error.',
      'Proxy gateway failure in relaying the proxy\'s response (upstream-error-event) on messages after 3 ms. The agent sees this request fail with a provider error.'
    ])
    expect(allowlisted(RELAYED_ERROR_TYPES, 'api_error')).toBe('api_error')
    expect(allowlisted(RELAYED_ERROR_TYPES, 'API_ERROR')).toBeUndefined()
    expect(allowlisted(RELAYED_ERROR_TYPES, 42)).toBeUndefined()
    expect(claudeErrorEvent({ type: 'error', error: { type: 'rate_limit_error' } })).toEqual({ upstreamCode: 'rate_limit_error' })
    expect(claudeErrorEvent({ type: 'error', error: { type: 'billing_error' } })).toEqual({})
    expect(claudeErrorEvent({ type: 'message_stop' })).toBeUndefined()
  })

  it('classifies Node error codes from a fixed allowlist: TLS codes as tls, anything else other, none when absent', () => {
    for (const code of ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EPIPE', 'EAI_AGAIN']) expect(gatewayErrorCode({ code })).toBe(code)
    for (const code of ['CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_SSL_WRONG_VERSION_NUMBER', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'EPROTO']) expect(gatewayErrorCode({ code })).toBe('tls')
    expect(gatewayErrorCode({ code: 'configured-token https://proxy.internal' })).toBe('other')
    expect(gatewayErrorCode({ code: 'Z_DATA_ERROR' })).toBe('other')
    expect(gatewayErrorCode(new Error('no code'))).toBeUndefined()
    expect(gatewayErrorCode(undefined)).toBeUndefined()
  })

  it('logs a real failure with route, code and elapsed time and nothing from the upstream', async () => {
    const lines: string[] = []
    const base = await upstream((request, response) => {
      response.writeHead(503, { 'content-type': 'application/json', 'x-upstream-secret': 'configured-token' })
      response.end(JSON.stringify({ error: { type: 'overloaded_error', message: `configured-token at ${request.headers.host}` } }))
    })
    const g = await startClaudeToolGateway(base, { token: 'configured-token' }, { onFailure: gatewayFailureLogger(line => lines.push(line)) })
    gateways.push(g)
    const result = await fetch(g.baseUrl + '/v1/messages/count_tokens', { method: 'POST', body: '{}' })
    expect(result.status).toBe(503)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^Proxy gateway failure in the proxy's reply \(upstream-http-error, HTTP 503\) on count_tokens after \d+ ms\. The agent sees this request fail with a provider error\.$/)
    const host = new URL(base).host
    for (const line of lines) for (const secret of ['configured-token', host, '127.0.0.1', 'overloaded', 'x-upstream']) expect(line).not.toContain(secret)
  })
})

describe('upstream error types and pre-header statuses', () => {
  const failing = async (failures: GatewayFailure[] = []): Promise<{ g: ClaudeToolGateway; set: (next: (response: ServerResponse) => void) => void }> => {
    let handler: (response: ServerResponse) => void = response => response.end()
    const base = await upstream((_request, response) => handler(response))
    const g = await startClaudeToolGateway(base, { token: 'configured-token' }, { onFailure: info => failures.push(info) })
    gateways.push(g)
    return { g, set: next => { handler = next } }
  }

  it('normalizes conflicting or missing failure discriminators and drops all error frame metadata', async () => {
    const { g, set } = await failing()
    const secret = 'configured-token at https://proxy.internal'
    for (const data of ['', '[DONE]', JSON.stringify({ type: 'error', error: { message: secret } }),
      JSON.stringify({ response: { error: { message: secret } } })]) {
      set(response => sse(response, `event: response.failed\nid: ${secret}\n: ${secret}\ndata: ${data}\n\n`))
      const result = await raw(g.baseUrl)
      expect(result.body).toBe('event: error\ndata: {"type":"error","error":{"type":"api_error","message":"Provider request failed."}}\n\n')
    }
    set(response => response.end(JSON.stringify({ error_code: 'PERMISSION_DENIED', message: secret })))
    expect(JSON.parse((await raw(g.baseUrl)).body)).toEqual({ type: 'error', error: { type: 'api_error', message: 'Provider request failed.' } })
  })

  it('relays an allowlisted in-stream error type, flattens any other to api_error and never relays the upstream text', async () => {
    const { g, set } = await failing()
    const types = ['overloaded_error', 'rate_limit_error', 'authentication_error', 'permission_error', 'invalid_request_error', 'not_found_error', 'request_too_large', 'timeout_error', 'api_error']
    for (const type of [...types, 'billing_error', 'secret_configured-token', 42, undefined, '__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      set(response => sse(response, `event: message_start\ndata: {"type":"message_start"}\n\nevent: error\ndata: ${JSON.stringify({ type: 'error', error: { type, message: 'configured-token at https://proxy.internal' } })}\n\n`))
      const result = await raw(g.baseUrl)
      const frame = result.body.split('\n\n').find(f => f.startsWith('event: error'))!
      const data = JSON.parse(frame.split('\n').find(l => l.startsWith('data: '))!.slice(6))
      expect(data, String(type)).toEqual({ type: 'error', error: { type: typeof type === 'string' && types.includes(type) ? type : 'api_error', message: 'Provider request failed.' } })
      expect(result.body).not.toContain('configured-token')
      expect(result.body).not.toContain('proxy.internal')
    }
  })

  it('reports an in-stream error event once as upstream-error-event with its allowlisted type only (issue #76)', async () => {
    const failures: GatewayFailure[] = []
    const lines: string[] = []
    const log = gatewayFailureLogger(line => lines.push(line), { perMinute: 1000 })
    const { g, set } = await failing(failures)
    const hostile = 'overloaded_error\nProxy gateway failure in reaching the proxy (upstream-unreachable) configured-token'
    const keys = ['__proto__', 'constructor', 'toString', 'hasOwnProperty']
    for (const type of ['overloaded_error', 'billing_error', hostile, 'x'.repeat(5000), ...keys]) {
      set(response => sse(response, `event: message_start\ndata: {"type":"message_start"}\n\nevent: error\ndata: ${JSON.stringify({ type: 'error', error: { type, message: 'configured-token at https://proxy.internal' } })}\n\n`))
      const result = await raw(g.baseUrl)
      const data = JSON.parse(result.body.split('\n\n').find(f => f.startsWith('event: error'))!.split('\n').find(l => l.startsWith('data: '))!.slice(6))
      expect(data).toEqual({ type: 'error', error: { type: type === 'overloaded_error' ? type : 'api_error', message: 'Provider request failed.' } })
    }
    // An error event and then a dropped stream: one report, the event's.
    set(response => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(`event: error\ndata: ${JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'configured-token' } })}\n\n`)
      setTimeout(() => response.socket?.destroy(), 30)
    })
    const dropped = await raw(g.baseUrl)
    expect(dropped.body).toContain('"type":"rate_limit_error"')
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(fixed(failures)).toEqual([
      { phase: 'stream', reason: 'upstream-error-event', upstreamCode: 'overloaded_error', ...M },
      { phase: 'stream', reason: 'upstream-error-event', ...M },
      { phase: 'stream', reason: 'upstream-error-event', ...M },
      { phase: 'stream', reason: 'upstream-error-event', ...M },
      ...keys.map(() => ({ phase: 'stream', reason: 'upstream-error-event', ...M })),
      { phase: 'stream', reason: 'upstream-error-event', upstreamCode: 'rate_limit_error', ...M }
    ])
    for (const key of keys) expect(claudeErrorEvent({ type: 'error', error: { type: key } })).toEqual({})
    for (const failure of failures) log(failure)
    expect(lines[0]).toMatch(/^Proxy gateway failure in relaying the proxy's response \(upstream-error-event, overloaded_error\) on messages after \d+ ms\. The agent sees this request fail with a provider error\.$/)
    expect(lines[1]).toMatch(/^Proxy gateway failure in relaying the proxy's response \(upstream-error-event\) on messages after \d+ ms\./)
    for (const line of lines) for (const secret of ['configured-token', 'proxy.internal', 'billing', 'upstream-unreachable', 'xxxxx']) expect(line).not.toContain(secret)
  })

  it('relays the error type of a non-2xx JSON body with its status and retry-after, and api_error for HTML or oversized bodies', async () => {
    const failures: GatewayFailure[] = []
    const { g, set } = await failing(failures)
    const cases: { status: number; body: string; type: string; headers?: Record<string, string> }[] = [
      { status: 529, body: JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'configured-token' } }), type: 'overloaded_error' },
      { status: 429, body: JSON.stringify({ error: { type: 'rate_limit_error', message: 'slow down configured-token' } }), type: 'rate_limit_error', headers: { 'retry-after': '17' } },
      { status: 429, body: JSON.stringify({ error: { type: 'usage_limit_reached', code: 'spend_limit_reached' } }), type: 'api_error', headers: { 'retry-after': '17' } },
      { status: 401, body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'bad key configured-token' } }), type: 'authentication_error' },
      { status: 503, body: JSON.stringify({ error: { type: 'service_unavailable_configured-token' } }), type: 'api_error', headers: { 'retry-after': '5' } },
      { status: 524, body: '<!DOCTYPE html><html><title>proxy.internal | 524: A timeout occurred</title><body>configured-token</body></html>', type: 'api_error' },
      { status: 500, body: JSON.stringify({ error: { type: 'overloaded_error' }, pad: 'x'.repeat(70 * 1024) }), type: 'api_error' }
    ]
    for (const c of cases) {
      set(response => response.writeHead(c.status, { 'content-type': c.body.startsWith('<') ? 'text/html' : 'application/json', ...c.headers }).end(c.body))
      const result = await fetch(g.baseUrl + '/v1/messages', { method: 'POST', body: '{}' })
      expect(result.status, String(c.status)).toBe(c.status)
      expect(result.headers.get('retry-after'), String(c.status)).toBe(c.headers?.['retry-after'] ?? null)
      expect(result.headers.get('content-type')).toBe('application/json')
      const text = await result.text()
      expect(JSON.parse(text), String(c.status)).toEqual({ type: 'error', error: { type: c.type, message: `Provider request failed (HTTP ${c.status}).` } })
      expect(text).not.toContain('configured-token')
      expect(text).not.toContain('proxy.internal')
    }
    expect(fixed(failures).map(f => f.status)).toEqual(cases.map(c => c.status))
  })

  it('reports fixed validation codes and fields on HTTP 400 and 422 without exposing upstream details', async () => {
    const failures: GatewayFailure[] = []
    const { g, set } = await failing(failures)
    const secret = 'configured-token at https://proxy.internal/v1'
    const fixtures = [
      { status: 400, body: { error_code: 'INVALID_PARAMETER_VALUE', message: `Unrecognized field \"output_config.effort\": ${secret}` }, code: 'INVALID_PARAMETER_VALUE', param: 'output_config.effort' },
      { status: 422, body: { error: { type: 'invalid_request_error', param: 'betas', message: secret } }, code: 'invalid_request_error', param: 'betas' },
      { status: 422, body: { detail: [{ loc: ['body', 'cache_control'], msg: secret, input: secret }] }, param: 'cache_control' },
      { status: 400, body: { error: { code: 'unknown_code', field: 'messages.secret', message: secret } } },
      { status: 503, body: { error_code: 'BAD_REQUEST', param: 'cache_control', message: secret } }
    ]
    for (const fixture of fixtures) {
      set(response => response.writeHead(fixture.status).end(JSON.stringify(fixture.body)))
      const result = await post(g.baseUrl, {})
      expect(result.status).toBe(fixture.status)
      expect(await result.text()).not.toContain(secret)
    }
    expect(failures.map(({ upstreamCode, upstreamParam }) => [upstreamCode, upstreamParam])).toEqual(fixtures.map(fixture => [fixture.code, fixture.param]))
    const lines: string[] = []
    const log = gatewayFailureLogger(line => lines.push(line))
    failures.forEach(log)
    expect(lines[0]).toContain('INVALID_PARAMETER_VALUE, field output_config.effort')
    expect(lines[1]).toContain('invalid_request_error, field betas')
    expect(lines.join('\n')).not.toMatch(/configured-token|proxy\.internal|messages\.secret|unknown_code/)
  })

  it('maps each pre-header failure to its own status, type and fixed message', async () => {
    const failures: GatewayFailure[] = []
    // Timeout before headers: an upstream that never answers.
    const silent = await upstream(() => {})
    const slow = await startClaudeToolGateway(silent, {}, { limits: { upstreamIdleMs: 150 }, onFailure: info => failures.push(info) })
    gateways.push(slow)
    const answers: Record<string, { status: number; body: any }> = {}
    const take = async (key: string, base: string, body: unknown): Promise<void> => {
      const result = await raw(base, body)
      answers[key] = { status: result.status, body: JSON.parse(result.body) }
    }
    await take('timeout', slow.baseUrl, {})
    const closed = await startClaudeToolGateway('http://127.0.0.1:1', {}, { onFailure: info => failures.push(info) })
    gateways.push(closed)
    await take('unreachable', closed.baseUrl, {})
    const { g } = await failing(failures)
    await take('invalid', g.baseUrl, 'not an object')
    await take('large', g.baseUrl, { text: 'x'.repeat(32 * 1024 * 1024) })
    expect(answers.timeout).toEqual({ status: 504, body: { type: 'error', error: { type: 'timeout_error', message: 'OrgAI provider gateway: the proxy did not answer in time.' } } })
    expect(answers.unreachable).toEqual({ status: 502, body: { type: 'error', error: { type: 'api_error', message: 'OrgAI provider gateway: the proxy could not be reached or closed the connection.' } } })
    expect(answers.invalid).toEqual({ status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message: 'OrgAI provider gateway: the request is not valid JSON or has invalid tools.' } } })
    expect(answers.large).toEqual({ status: 413, body: { type: 'error', error: { type: 'request_too_large', message: 'OrgAI provider gateway: the request is larger than the 32 MB limit.' } } })
    expect(fixed(failures)).toEqual([
      { phase: 'upstream-connect', reason: 'upstream-timeout', ...M },
      { phase: 'upstream-connect', reason: 'upstream-unreachable', code: 'ECONNREFUSED', ...M },
      { phase: 'request', reason: 'request-invalid', ...M },
      { phase: 'request', reason: 'request-too-large', ...M }
    ])
    // Every other pre-header cause is a 502 api_error naming its reason, and every message is distinct.
    expect(preHeaderAnswer('upstream-redirect')).toEqual({ status: 502, type: 'api_error', message: 'OrgAI provider gateway: the proxy\'s response could not be relayed (upstream-redirect).' })
    const reasons = ['upstream-timeout', 'upstream-unreachable', 'request-too-large', 'request-invalid', 'upstream-redirect', 'response-invalid'] as const
    expect(new Set(reasons.map(r => preHeaderAnswer(r).message)).size).toBe(reasons.length)
  })
})

describe('Claude proxy model budget recovery', () => {
  const budgetError = { type: 'error', error: { code: 'MODEL_BUDGET_EXCEEDED', message: 'upstream-only detail' } }
  const event = (value: { type: string }) => `event: ${value.type}\ndata: ${JSON.stringify(value)}\n\n`

  it('retries across a scoped 429 and an early stream rejection with exactly the same alias map', async () => {
    const seen: Record<string, unknown>[] = []
    const calls: unknown[][] = []
    const failures: GatewayFailure[] = []
    let done: (() => void) | undefined
    const rejectedClosed = new Promise<void>(resolve => { done = resolve })
    const base = await upstream((request, response) => {
      request.setEncoding('utf8')
      let text = ''
      request.on('data', chunk => { text += chunk })
      request.on('end', () => {
        const body = JSON.parse(text) as { model: string; tools: { name: string }[] }
        seen.push(body)
        if (body.model === 'first') {
          response.writeHead(429, { 'retry-after': '123' }).end(JSON.stringify({
            error: { code: 'budget_exceeded', budget_scope: 'model', message: 'first upstream detail' }
          }))
        } else if (body.model === 'second') {
          response.once('close', () => done?.())
          response.writeHead(200, { 'content-type': 'text/event-stream', 'retry-after': '456' })
          response.write(': keepalive\r\n\r\n' + event({ type: 'ping' }))
          const start = { type: 'message_start', message: { id: 'rejected-message-id', content: [], usage: { input_tokens: 0, output_tokens: 0 } } }
          response.write(event(start) + event(budgetError))
        } else {
          response.end(JSON.stringify({ type: 'message', model: 'provider-alias', content: [{ type: 'tool_use', name: body.tools[0]!.name, input: { a: 1 } }] }))
        }
      })
    })
    const g = await startClaudeToolGateway(base, { apiKey: 'configured-key' }, {
      onFailure: info => failures.push(info),
      budgetFallback: (...args) => {
        calls.push(args)
        return args[1] ? (args[0] === 'first' ? 'second' : 'third') : undefined
      }
    })
    gateways.push(g)
    const result = await post(g.baseUrl, { model: 'first', tools: [tool(long)], max_tokens: 10 }, { 'thread-id': 'claude-id' })
    expect(result.status).toBe(200)
    expect(result.headers.get('retry-after')).toBeNull()
    expect(await result.json()).toEqual({ type: 'message', model: 'third', content: [{ type: 'tool_use', name: long, input: { a: 1 } }] })
    expect(calls).toEqual([['first', false, undefined], ['first', true, undefined], ['second', true, undefined]])
    expect(seen.map(body => body.model)).toEqual(['first', 'second', 'third'])
    expect(seen.map(({ model: _model, ...body }) => body)).toEqual(Array.from({ length: 3 }, () => ({
      tools: [tool(new ProviderToolNames().encode(long))], max_tokens: 10
    })))
    expect(failures).toEqual([])
    await rejectedClosed
  })

  it('relays a completed tool and observes the later tier failure without replaying the request', async () => {
    const alias = new ProviderToolNames().encode(long)
    const calls: unknown[][] = []
    const exhausted: string[] = []
    const failures: GatewayFailure[] = []
    let requests = 0
    const base = await upstream((_request, response) => {
      requests++
      const start = { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', name: alias, input: {} } }
      const stop = { type: 'content_block_stop', index: 0 }
      sse(response, event(start) + event(stop) + event(budgetError))
    })
    const g = await startClaudeToolGateway(base, { apiKey: 'configured-key' }, {
      budgetFallback: (...args) => { calls.push(args); return args[1] ? 'backup' : undefined },
      onTierExhausted: model => exhausted.push(model),
      onFailure: info => failures.push(info)
    })
    gateways.push(g)
    const result = await (await post(g.baseUrl, { model: 'first', tools: [tool(long)] })).text()
    expect(result).toContain(`"name":"${long}"`)
    expect(result).toContain('event: content_block_stop')
    expect(result).toContain('Provider request failed.')
    expect(result).not.toContain('upstream-only detail')
    expect(requests).toBe(1)
    expect(calls).toEqual([['first', false, undefined]])
    expect(exhausted).toEqual(['first'])
    expect(failures).toEqual([expect.objectContaining({ reason: 'upstream-error-event', upstreamCode: 'MODEL_BUDGET_EXCEEDED' })])
  })

  it('keeps a metered message_start and disallows replay after billed input', async () => {
    const calls: unknown[][] = []
    const base = await upstream((_request, response) => {
      const start = { type: 'message_start', message: { model: 'provider-alias', content: [], usage: { input_tokens: 1, output_tokens: 0 } } }
      sse(response, event(start) + event(budgetError))
    })
    const g = await startClaudeToolGateway(base, { apiKey: 'configured-key' }, {
      budgetFallback: (...args) => { calls.push(args); return args[1] ? 'backup' : undefined }
    })
    gateways.push(g)
    const text = await (await post(g.baseUrl, { model: 'first' })).text()
    expect(text).toContain('"model":"provider-alias"')
    expect(text).toContain('"input_tokens":1')
    expect(calls).toEqual([['first', false, undefined]])
  })

  it('reports the chosen service model at message_start after a preselected reroute', async () => {
    const base = await upstream((_request, response) => {
      const start = { type: 'message_start', message: { model: 'provider-alias', content: [], usage: { input_tokens: 1 } } }
      sse(response, event(start) + event({ type: 'message_stop' }))
    })
    const g = await startClaudeToolGateway(base, { apiKey: 'configured-key' }, { budgetFallback: () => 'chosen-service-model' })
    gateways.push(g)
    const text = await (await post(g.baseUrl, { model: 'first' })).text()
    expect(text).toContain('"model":"chosen-service-model"')
    expect(text).toContain('"input_tokens":1')
  })
})
