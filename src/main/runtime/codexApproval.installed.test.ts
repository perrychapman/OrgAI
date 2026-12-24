import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { expect, it } from 'vitest'
import { CodexAppServer } from './codexAppServer'
import { codexPlatformPackage } from './codexBinary'

const run = process.env.ORGAI_TEST_INSTALLED_CODEX === '1' && (process.platform === 'win32' || process.platform === 'darwin')

function binaryPath() {
  const target = codexPlatformPackage(process.platform, process.arch)!
  const require = createRequire(import.meta.url)
  const wrapper = require.resolve('@openai/codex/package.json')
  const manifest = createRequire(wrapper).resolve(`${target.pkg}/package.json`)
  return { path: join(dirname(manifest), 'vendor', target.triple, 'bin', process.platform === 'win32' ? 'codex.exe' : 'codex') }
}

// readonly: readOnlyHint true. plain: no annotations. write: readOnlyHint false (offline fixture, nothing leaves this machine).
const TOOLS = [
  { name: 'readonly', annotations: { readOnlyHint: true } },
  { name: 'plain' },
  { name: 'write', annotations: { readOnlyHint: false, destructiveHint: false } }
]

async function experiment(label: string, extraConfig: string[], answer: 'decline' | 'accept', policy = 'on-request') {
  const home = mkdtempSync(join(tmpdir(), 'orgai-approval-'))
  const calls: string[] = []
  let planned = ''
  let responses = 0
  const http = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const text = Buffer.concat(chunks).toString()
    const body = text ? JSON.parse(text) : {}
    response.setHeader('content-type', 'application/json')
    if (request.url?.startsWith('/mcp')) {
      if (request.method !== 'POST') { response.writeHead(405).end(); return }
      if (body.method === 'initialize') response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'alpha', version: '1' } } }))
      else if (body.method === 'tools/list') response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: TOOLS.map(t => ({ ...t, description: t.name, inputSchema: { type: 'object', properties: {} } })) } }))
      else if (body.method === 'resources/list') response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { resources: [] } }))
      else if (body.method === 'resources/templates/list') response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { resourceTemplates: [] } }))
      else if (body.method === 'tools/call') { calls.push(body.params.name); response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'ok' }] } })) }
      else if (body.id !== undefined) response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found' } }))
      else response.writeHead(202).end()
      return
    }
    responses++
    if (responses > 1 || !planned) { response.writeHead(400).end(JSON.stringify({ error: { message: 'done', type: 'invalid_request_error' } })); return }
    const item = { id: 'fc-1', type: 'function_call', call_id: 'call-1', namespace: 'mcp__alpha', name: planned, arguments: '{}' }
    const completed = { id: 'resp-1', object: 'response', status: 'completed', output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } }
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const events = [
      { type: 'response.created', response: { ...completed, status: 'in_progress', output: [] } },
      { type: 'response.output_item.added', output_index: 0, item: { ...item, arguments: '' } },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: completed }
    ]
    response.end(events.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''))
  })
  const out: Record<string, unknown> = {}
  let codex: CodexAppServer | undefined
  try {
    http.listen(0, '127.0.0.1')
    await once(http, 'listening')
    const base = `http://127.0.0.1:${(http.address() as { port: number }).port}`
    for (const tool of TOOLS) {
      planned = tool.name
      responses = 0
      const asked: unknown[] = []
      codex = new CodexAppServer({ binary: binaryPath(), cwd: home, env: { CODEX_HOME: home, OFFLINE_API_KEY: 'offline-key', NO_PROXY: '127.0.0.1', RUST_LOG: 'warn' }, config: [
        'model_provider="offline"', 'model_providers.offline.name="Offline"', `model_providers.offline.base_url=${JSON.stringify(base + '/v1')}`, `chatgpt_base_url=${JSON.stringify(base)}`,
        'model_providers.offline.env_key="OFFLINE_API_KEY"', 'model_providers.offline.wire_api="responses"',
        `mcp_servers.alpha.url=${JSON.stringify(base + '/mcp')}`, ...extraConfig,
        'features.apps=false', 'features.plugins=false', 'features.multi_agent=false', 'analytics.enabled=false', 'check_for_update_on_startup=false'
      ] })
      codex.onServerRequest(async (method, params) => {
        asked.push({ method, params })
        return method === 'mcpServer/elicitation/request' ? { action: answer, content: answer === 'accept' ? {} : null, _meta: null } : { decision: 'denied' }
      })
      await codex.start()
      const started: any = await codex.request('thread/start', { model: 'us.openai.gpt-6.1-terra', cwd: home, approvalPolicy: policy, approvalsReviewer: 'user', sandbox: 'read-only' })
      const before = calls.length
      await codex.request('turn/start', { threadId: started.thread.id, input: [{ type: 'text', text: 'call it' }] })
      const deadline = Date.now() + 6000
      while (responses < 2 && Date.now() < deadline) await new Promise(r => setTimeout(r, 100))
      await new Promise(r => setTimeout(r, 300))
      const elicitations = asked.filter((a: any) => a.method === 'mcpServer/elicitation/request') as any[]
      out[tool.name] = {
        executed: calls.length > before,
        elicitations: elicitations.length,
        meta: elicitations[0]?.params?._meta,
        mode: elicitations[0]?.params?.mode,
        message: elicitations[0]?.params?.message
      }
      codex.close(); await codex.exited; codex = undefined
    }
  } finally {
    codex?.close()
    http.closeAllConnections()
    http.close()
    rmSync(home, { recursive: true, force: true })
  }
  return out
}

// Pins what the installed Codex does with an MCP tool call, so the adapter's handling of mcpServer/elicitation/request
// (a tool-approval prompt, `_meta.codex_approval_kind: "mcp_tool_call"`) is re-checked whenever Codex is upgraded.
it.skipIf(!run)('installed Codex: MCP tools without a read-only hint ask for approval; declining stops the call; approve mode skips the ask', async () => {
  const declined: any = await experiment('default config, decline', [], 'decline')
  expect(declined.readonly).toMatchObject({ executed: true, elicitations: 0 })
  for (const tool of ['plain', 'write']) {
    expect(declined[tool]).toMatchObject({ executed: false, elicitations: 1, mode: 'form' })
    expect(declined[tool].meta).toMatchObject({ codex_approval_kind: 'mcp_tool_call', tool_name: tool, tool_params: {} })
    expect(declined[tool].meta.persist).toEqual(['session', 'always'])
    expect(declined[tool].message).toBe(`Allow the alpha MCP server to run tool "${tool}"?`)
  }
  const accepted: any = await experiment('default config, accept', [], 'accept')
  expect(accepted.plain).toMatchObject({ executed: true, elicitations: 1 })
  expect(accepted.write).toMatchObject({ executed: true, elicitations: 1 })
  const approveServer: any = await experiment('server approve', ['mcp_servers.alpha.default_tools_approval_mode="approve"'], 'decline')
  for (const tool of ['readonly', 'plain', 'write']) expect(approveServer[tool]).toMatchObject({ executed: true, elicitations: 0 })
  const approveTools: any = await experiment('tool approve', ['mcp_servers.alpha.tools.plain.approval_mode="approve"', 'mcp_servers.alpha.tools.write.approval_mode="approve"'], 'decline')
  for (const tool of ['readonly', 'plain', 'write']) expect(approveTools[tool]).toMatchObject({ executed: true, elicitations: 0 })
}, 240000)

// Codex asks only under `untrusted` and `on-request`. Under `never` (bypassPermissions, dontAsk, plan) it blocks an unannotated
// tool without asking, which is why the adapter writes approval config at launch for those modes (mcpApprovalLines).
it.skipIf(!run)('installed Codex: under the never policy an unannotated MCP tool is blocked without any request', async () => {
  const never: any = await experiment('never', [], 'accept', 'never')
  expect(never.readonly).toMatchObject({ executed: true, elicitations: 0 })
  for (const tool of ['plain', 'write']) expect(never[tool]).toMatchObject({ executed: false, elicitations: 0 })
  const untrusted: any = await experiment('untrusted', [], 'accept', 'untrusted')
  for (const tool of ['plain', 'write']) expect(untrusted[tool]).toMatchObject({ executed: true, elicitations: 1 })
  const approved: any = await experiment('never + approve', ['mcp_servers.alpha.default_tools_approval_mode="approve"'], 'decline', 'never')
  for (const tool of ['readonly', 'plain', 'write']) expect(approved[tool]).toMatchObject({ executed: true, elicitations: 0 })
}, 240000)
