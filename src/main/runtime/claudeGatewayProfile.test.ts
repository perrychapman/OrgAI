import { once } from 'node:events'
import { createServer, request as httpRequest, type IncomingHttpHeaders, type RequestOptions } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { claudeCompatibilityRequest, isDatabricksClaudeGateway } from './claudeGatewayProfile'
import { startClaudeToolGateway } from './claudeToolGateway'

const { fakeHttps } = vi.hoisted(() => ({ fakeHttps: vi.fn() }))
vi.mock('node:https', async importOriginal => ({ ...await importOriginal<typeof import('node:https')>(), request: fakeHttps }))

describe('Databricks Claude gateway profile', () => {
  const beta = 'claude-code-20250219,interleaved-thinking-2025-05-14,effort-2025-11-24,afk-mode-2026-01-31'
  const input = {
    model: 'company.services.claude_sonnet_latest',
    messages: [{ role: 'user', content: 'hello' }],
    tools: [{ name: 'lookup', input_schema: { type: 'object' } }],
    thinking: { type: 'adaptive', display: 'updates' },
    context_management: { edits: [{ type: 'clear_thinking_20251015' }] },
    output_config: { effort: 'high', format: { type: 'json_schema' } }, safeguards: { enabled: true }
  }
  const rejection = { type: 'error', error: { type: 'invalid_request_error', message: 'Invalid request' } }

  it('keeps approval controls, tool schemas, history, the model and structured output while negotiating optional fields', () => {
    const result = claudeCompatibilityRequest(input, beta + ',dangerous-tool-use-2026-09-03,context-management-2025-06-27', rejection)
    expect(result?.beta).toBe('claude-code-20250219,dangerous-tool-use-2026-09-03')
    expect(result?.body).toEqual({ model: input.model, messages: input.messages, tools: input.tools,
      output_config: { format: input.output_config.format }, safeguards: input.safeguards })
    expect(input.thinking.display).toBe('updates')
    const targeted = claudeCompatibilityRequest(input, beta, { ...rejection.error, message: 'Unexpected value(s) afk-mode-2026-01-31 for the anthropic-beta header.' })
    expect(targeted?.beta).toBe(beta.replace(',afk-mode-2026-01-31', ''))
    expect(targeted?.body).toEqual(input)
    for (const invalid of [{}, { error_code: 'PERMISSION_DENIED' }, { ...rejection.error, param: 'model' },
      { ...rejection.error, message: 'policy denial' }, { ...rejection.error, param: 'safeguards' },
      { ...rejection.error, message: 'messages must alternate' }, { ...rejection.error, param: { toString: 1 } },
      { ...rejection.error, param: 'betas', message: 'Unexpected value(s) unknown-beta for anthropic-beta' }]) {
      expect(claudeCompatibilityRequest(input, beta, invalid)).toBeUndefined()
    }
  })

  it.each(['success', 'still rejected', 'usage', 'other gateway', 'stopped', 'count tokens'])('limits HTTP 400 compatibility retries to a safe single try (%s)', async mode => {
    const seen: Array<{ model: string; thinking?: unknown; output_config?: unknown; beta?: string }> = []
    const server = createServer(async (request, response) => {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      seen.push({ ...body, beta: request.headers['anthropic-beta'] })
      if (mode === 'success' && seen.length === 2) response.end(JSON.stringify({ type: 'message', model: body.model, content: [] }))
      else response.writeHead(400).end(JSON.stringify({ ...rejection, ...(mode === 'usage' && { usage: { input_tokens: 10 } }) }))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const local = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    fakeHttps.mockImplementation((target: URL, options: RequestOptions) =>
      httpRequest(new URL(target.pathname + target.search, local), { ...options, agent: false }))
    const route = mode === 'other gateway' ? '/generic' : '/ai-gateway/anthropic'
    const gateway = await startClaudeToolGateway('https://private.example' + route, { token: 'saved-pat' }, {
      allowClaudeCompatibilityRetry: () => mode !== 'stopped'
    })
    try {
      const path = mode === 'count tokens' ? '/v1/messages/count_tokens' : '/v1/messages'
      const { context_management: _context, ...rest } = input
      const response = await fetch(gateway.baseUrl + path, { method: 'POST', headers: { 'anthropic-beta': beta },
        body: JSON.stringify({ ...rest, thinking: { type: 'adaptive' }, output_config: { effort: 'high' } }) })
      expect(response.status).toBe(mode === 'success' ? 200 : 400)
      await response.text()
      expect(seen).toHaveLength(mode === 'success' || mode === 'still rejected' ? 2 : 1)
      expect(seen[0]).toMatchObject({ model: input.model, beta, output_config: { effort: 'high' } })
      if (seen.length === 2) expect(seen[1]).toEqual({ model: input.model, beta: 'claude-code-20250219', messages: input.messages,
        tools: input.tools, safeguards: input.safeguards })
    } finally {
      gateway.close()
      server.closeAllConnections()
      server.close()
      fakeHttps.mockReset()
    }
  })

  it.each([
    ['https://workspace.cloud.databricks.com/ai-gateway/anthropic', true],
    ['https://adb-example.azuredatabricks.net/ai-gateway/anthropic/', true],
    ['https://claude.private.example/ai-gateway/anthropic', true],
    ['http://localhost/ai-gateway/anthropic', false],
    ['https://workspace.cloud.databricks.com/serving-endpoints/anthropic', false],
    ['https://workspace.cloud.databricks.com/ai-gateway/anthropic/v1', false],
    ['https://workspace.cloud.databricks.com/ai-gateway/anthropic?key=x', false],
    ['https://username@workspace.cloud.databricks.com/ai-gateway/anthropic', false]
  ])('classifies %s from its saved protocol and route', (url, expected) => {
    expect(isDatabricksClaudeGateway(url)).toBe(expected)
  })

  it('sends the documented fixed header on the Databricks route and drops the caller value', async () => {
    const seen: { path: string; headers: IncomingHttpHeaders; model: string }[] = []
    const server = createServer(async (request, response) => {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const { model } = JSON.parse(Buffer.concat(chunks).toString()) as { model: string }
      seen.push({ path: request.url!, headers: request.headers, model })
      response.end(JSON.stringify({ type: 'message', content: [] }))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const local = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    // Intercept HTTPS at the transport boundary so the saved workspace hostname never reaches DNS.
    fakeHttps.mockImplementation((target: URL, options: RequestOptions) =>
      httpRequest(new URL(target.pathname + target.search, local), { ...options, agent: false }))
    const gateway = await startClaudeToolGateway('https://claude.private.example/ai-gateway/anthropic', { token: 'saved-pat' })
    try {
      const response = await fetch(gateway.baseUrl + '/v1/messages?beta=true', {
        method: 'POST', headers: { 'x-databricks-use-coding-agent-mode': 'caller-value', authorization: 'Bearer caller', 'anthropic-beta': 'test-beta' },
        body: JSON.stringify({ model: 'databricks-claude-sonnet-4-6', messages: [] })
      })
      expect(response.status).toBe(200)
      await response.json()
      expect(seen).toEqual([expect.objectContaining({
        path: '/ai-gateway/anthropic/v1/messages?beta=true', model: 'databricks-claude-sonnet-4-6',
        headers: expect.objectContaining({ 'x-databricks-use-coding-agent-mode': 'true', authorization: 'Bearer saved-pat', 'anthropic-beta': 'test-beta' })
      })])
    } finally {
      gateway.close()
      server.closeAllConnections()
      server.close()
      fakeHttps.mockReset()
    }
  })
})
