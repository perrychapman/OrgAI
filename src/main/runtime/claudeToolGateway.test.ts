import { Agent, createServer, request as httpRequest, type Server, type IncomingMessage, type ServerResponse } from 'node:http'
import { connect } from 'node:net'
import { once } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import { gzipSync } from 'node:zlib'
import { canonicalToolResponse, gatewayFailureLogger, ProviderToolNames, startClaudeToolGateway, type ClaudeToolGateway, type GatewayFailure, type GatewayLimits } from './claudeToolGateway'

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
      authorization: 'Bearer caller', 'x-api-key': 'caller', cookie: 'private', 'x-forwarded-host': 'evil', 'anthropic-version': '2023-06-01'
    })
    expect(result.status).toBe(200)
    expect(await result.json()).toMatchObject({ content: [{ name: long }] })
    expect(observed!.url).toBe('/anthropic/v1/messages?beta=true')
    expect(observed!.body.model).toBe('us.openai.gpt-6.1-terra')
    expect(observed!.body.tools[0].name.length).toBeLessThanOrEqual(64)
    expect(observed!.headers).toMatchObject({ authorization: 'Bearer configured-token', 'x-api-key': 'configured-key', 'anthropic-version': '2023-06-01' })
    expect(observed!.headers.cookie).toBeUndefined()
    expect(observed!.headers['x-forwarded-host']).toBeUndefined()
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
    expect((await post(g.baseUrl, { text: 'x'.repeat(32 * 1024 * 1024) })).status).toBe(502)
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
    expect(failures).toEqual([{ phase: 'stream', reason: 'upstream-timeout' }])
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
    expect(failures).toEqual([{ phase: 'upstream-status', reason: 'upstream-redirect' }])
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
    expect((await raw(g.baseUrl, 'not an object')).status).toBe(502)
    const closed = await startClaudeToolGateway('http://127.0.0.1:1', {}, { onFailure: info => failures.push(info) })
    gateways.push(closed)
    expect((await raw(closed.baseUrl)).status).toBe(502)
    expect(failures).toEqual([
      { phase: 'upstream-status', reason: 'upstream-http-error', status: 529 },
      { phase: 'stream', reason: 'unknown-tool-alias' },
      { phase: 'stream', reason: 'event-too-large' },
      { phase: 'request', reason: 'request-invalid' },
      { phase: 'upstream-connect', reason: 'upstream-unreachable' }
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
    log({ phase: 'stream', reason: 'upstream-dropped' })
    log({ phase: 'upstream-status', reason: 'upstream-http-error', status: 503 })
    log({ phase: 'upstream-connect', reason: 'upstream-unreachable' })
    log({ phase: 'stream', reason: 'event-invalid' })
    log({ phase: 'stream', reason: 'event-invalid' })
    now = 60_000
    log({ phase: 'request', reason: 'request-too-large' })
    expect(lines).toEqual([
      'Proxy gateway failure in relaying the proxy\'s response (upstream-dropped). The agent sees this request fail with a provider error.',
      'Proxy gateway failure in the proxy\'s reply (upstream-http-error, HTTP 503). The agent sees this request fail with a provider error.',
      'Proxy gateway failure in reaching the proxy (upstream-unreachable). The agent sees this request fail with a provider error.',
      'Proxy gateway: 2 more failures in the minute before were not logged.',
      'Proxy gateway failure in reading the agent\'s request (request-too-large). The agent sees this request fail with a provider error.'
    ])
  })
})
