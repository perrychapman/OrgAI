import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { expect, it } from 'vitest'
import { CodexAppServer } from './codexAppServer'
import { codexPlatformPackage } from './codexBinary'
import { mcpScopeConfig } from './codexProtocol'
import type { McpServerSpec } from '@shared/types'
import type { ResolvedMcpServer } from './types'

const run = process.env.ORGAI_TEST_INSTALLED_CODEX === '1' && (process.platform === 'win32' || process.platform === 'darwin')

function binaryPath() {
  const target = codexPlatformPackage(process.platform, process.arch)!
  const require = createRequire(import.meta.url)
  const wrapper = require.resolve('@openai/codex/package.json')
  const manifest = createRequire(wrapper).resolve(`${target.pkg}/package.json`)
  return { path: join(dirname(manifest), 'vendor', target.triple, 'bin', process.platform === 'win32' ? 'codex.exe' : 'codex') }
}

// A hyphenated name checks how the dotted override keys are parsed; stdio-one checks a stdio server can be turned off.
// (Server names are [A-Za-z0-9_-] only: Codex ignores any other name, and OrgAI's name validation refuses it.)
const tomlKeyFor = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k))
const SERVERS: Record<string, string[]> = { alpha: ['a1', 'a2'], beta: ['b1', 'b2', 'b3'], gamma: ['g1'], 'delta-one': ['d1'] }

it.skipIf(!run)('installed Codex: a per-thread override turns off the MCP servers a role is not granted (hyphenated and stdio servers)', async () => {
  const home = mkdtempSync(join(tmpdir(), 'orgai-scope-'))
  const bodies: any[] = []
  const http = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const text = Buffer.concat(chunks).toString()
    const body = text ? JSON.parse(text) : {}
    response.setHeader('content-type', 'application/json')
    const m = /^\/mcp\/([^/?]+)/.exec(request.url ?? '')
    if (m) m[1] = decodeURIComponent(m[1]!)
    if (m) {
      const tools = SERVERS[m[1]!] ?? []
      if (request.method !== 'POST') { response.writeHead(405).end(); return }
      if (body.method === 'initialize') response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: m[1], version: '1' } } }))
      else if (body.method === 'tools/list') response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: tools.map(name => ({ name, description: name, inputSchema: { type: 'object', properties: {} } })) } }))
      else if (body.method === 'resources/list') response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { resources: [] } }))
      else if (body.method === 'resources/templates/list') response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { resourceTemplates: [] } }))
      else if (body.id !== undefined) response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found' } }))
      else response.writeHead(202).end()
    } else if (request.method === 'POST') {
      bodies.push(body)
      response.writeHead(400).end(JSON.stringify({ error: { message: 'Offline capture complete', type: 'invalid_request_error' } }))
    } else response.writeHead(404).end()
  })
  let codex: CodexAppServer | undefined
  try {
    http.listen(0, '127.0.0.1')
    await once(http, 'listening')
    const base = `http://127.0.0.1:${(http.address() as { port: number }).port}`
    const stderr: string[] = []
    codex = new CodexAppServer({ binary: binaryPath(), cwd: home, env: { CODEX_HOME: home, OFFLINE_API_KEY: 'offline-key', NO_PROXY: '127.0.0.1', RUST_LOG: 'warn' }, onStderr: l => stderr.push(l), config: [
      'model_provider="offline"', 'model_providers.offline.name="Offline"', `model_providers.offline.base_url=${JSON.stringify(base + '/v1')}`, `chatgpt_base_url=${JSON.stringify(base)}`,
      'model_providers.offline.env_key="OFFLINE_API_KEY"', 'model_providers.offline.wire_api="responses"',
      ...Object.keys(SERVERS).map(n => `mcp_servers.${tomlKeyFor(n)}.url=${JSON.stringify(base + '/mcp/' + encodeURIComponent(n))}`),
      'mcp_servers.stdio-one.command="/usr/bin/false"',
      'features.apps=false', 'features.plugins=false', 'features.multi_agent=false', 'analytics.enabled=false', 'check_for_update_on_startup=false'
    ] })
    codex.onServerRequest(async () => ({ action: 'accept', content: {}, _meta: null }))
    await codex.start()
    const toolNames = (body: any): string[] => (body.tools ?? []).flatMap((t: any) => t.type === 'namespace' ? t.tools.map((x: any) => `${t.name}.${x.name}`) : [t.name ?? t.type])
    const spec = (name: string, extra: Partial<McpServerSpec>): ResolvedMcpServer => ({ spec: { id: name, name, transport: 'http', enabled: true, ...extra } as McpServerSpec, env: {}, headers: {} })
    const all = [
      ...Object.keys(SERVERS).map(n => spec(n, { url: base + '/mcp/' + encodeURIComponent(n) })),
      spec('stdio-one', { transport: 'stdio', command: '/usr/bin/false' })
    ]
    const scoped = (allowed: string[]) => mcpScopeConfig(all, s => allowed.includes(s.name))
    const variants: Record<string, Record<string, unknown> | undefined> = {
      'no override': undefined,
      'only alpha': scoped(['alpha']),
      'alpha and the hyphenated one': scoped(['alpha', 'delta-one']),
      'nothing granted': scoped([]),
      'everything granted': scoped(all.map(s => s.spec.name))
    }
    expect(variants['everything granted']).toBeUndefined()
    const results: Record<string, string[]> = {}
    for (const [label, config] of Object.entries(variants)) {
      const before = bodies.length
      const started: any = await codex.request('thread/start', { model: 'us.openai.gpt-6.1-terra', cwd: home, approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'read-only', ...(config ? { config } : {}) })
      await codex.request('turn/start', { threadId: started.thread.id, input: [{ type: 'text', text: 'offline fixture' }] })
      const deadline = Date.now() + 15000
      while (bodies.length === before && Date.now() < deadline) await new Promise(r => setTimeout(r, 100))
      if (bodies.length === before) throw new Error('No request captured for ' + label + ': ' + stderr.slice(-4).join('\n'))
      results[label] = toolNames(bodies[bodies.length - 1]).filter(n => n.startsWith('mcp__'))
    }
    const ns =(r: string[]) => [...new Set(r.map(x => x.replace(/^mcp__/, '').split('.')[0]))].sort()
    console.log('SCOPE RESULTS\n' + Object.entries(results).map(([k, v]) => `${k.padEnd(26)} ${ns(v).join(', ') || '(no MCP tools)'}`).join('\n'))
    expect(ns(results['no override']!)).toEqual(['alpha', 'beta', 'delta_one', 'gamma'])
    expect(ns(results['only alpha']!)).toEqual(['alpha'])
    expect(ns(results['alpha and the hyphenated one']!)).toEqual(['alpha', 'delta_one'])
    expect(results['nothing granted']).toEqual([])
    expect(ns(results['everything granted']!)).toEqual(ns(results['no override']!))
  } finally {
    codex?.close()
    await codex?.exited
    http.closeAllConnections()
    http.close()
    rmSync(home, { recursive: true, force: true })
  }
}, 120000)

it.skipIf(!run)('installed Codex: a resumed thread takes the override it is resumed with (grants changed while the app-server restarted)', async () => {
  const home = mkdtempSync(join(tmpdir(), 'orgai-scope-resume-'))
  const bodies: any[] = []
  const http = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const text = Buffer.concat(chunks).toString()
    const body = text ? JSON.parse(text) : {}
    response.setHeader('content-type', 'application/json')
    const m = /^\/mcp\/([^/?]+)/.exec(request.url ?? '')
    if (m) {
      const tools = SERVERS[decodeURIComponent(m[1]!)] ?? []
      if (request.method !== 'POST') { response.writeHead(405).end(); return }
      if (body.method === 'initialize') response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: m[1], version: '1' } } }))
      else if (body.method === 'tools/list') response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: tools.map(name => ({ name, description: name, inputSchema: { type: 'object', properties: {} } })) } }))
      else if (body.method === 'resources/list') response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { resources: [] } }))
      else if (body.method === 'resources/templates/list') response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { resourceTemplates: [] } }))
      else if (body.id !== undefined) response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32601, message: 'Method not found' } }))
      else response.writeHead(202).end()
    } else if (request.method === 'POST') {
      bodies.push(body)
      response.writeHead(400).end(JSON.stringify({ error: { message: 'Offline capture complete', type: 'invalid_request_error' } }))
    } else response.writeHead(404).end()
  })
  const servers: CodexAppServer[] = []
  try {
    http.listen(0, '127.0.0.1')
    await once(http, 'listening')
    const base = `http://127.0.0.1:${(http.address() as { port: number }).port}`
    const launch = async () => {
      const codex = new CodexAppServer({ binary: binaryPath(), cwd: home, env: { CODEX_HOME: home, OFFLINE_API_KEY: 'offline-key', NO_PROXY: '127.0.0.1', RUST_LOG: 'warn' }, config: [
        'model_provider="offline"', 'model_providers.offline.name="Offline"', `model_providers.offline.base_url=${JSON.stringify(base + '/v1')}`, `chatgpt_base_url=${JSON.stringify(base)}`,
        'model_providers.offline.env_key="OFFLINE_API_KEY"', 'model_providers.offline.wire_api="responses"',
        ...Object.keys(SERVERS).map(n => `mcp_servers.${tomlKeyFor(n)}.url=${JSON.stringify(base + '/mcp/' + encodeURIComponent(n))}`),
        'features.apps=false', 'features.plugins=false', 'features.multi_agent=false', 'analytics.enabled=false', 'check_for_update_on_startup=false'
      ] })
      codex.onServerRequest(async () => ({ action: 'accept', content: {}, _meta: null }))
      await codex.start()
      servers.push(codex)
      return codex
    }
    const spec = (name: string): ResolvedMcpServer => ({ spec: { id: name, name, transport: 'http', enabled: true, url: base + '/mcp/' + encodeURIComponent(name) } as McpServerSpec, env: {}, headers: {} })
    const all = Object.keys(SERVERS).map(spec)
    const onlyServers = (...allowed: string[]) => mcpScopeConfig(all, s => allowed.includes(s.name))
    const names = (body: any) => [...new Set<string>((body.tools ?? []).filter((t: any) => t.type === 'namespace' && String(t.name).startsWith('mcp__')).map((t: any) => String(t.name).replace(/^mcp__/, '')))].sort()
    const turn = async (codex: CodexAppServer, threadId: string) => {
      const before = bodies.length
      await codex.request('turn/start', { threadId, input: [{ type: 'text', text: 'offline fixture' }] })
      const deadline = Date.now() + 15000
      while (bodies.length === before && Date.now() < deadline) await new Promise(r => setTimeout(r, 100))
      if (bodies.length === before) throw new Error('No request captured')
      return names(bodies[bodies.length - 1])
    }
    const params = { model: 'us.openai.gpt-6.1-terra', cwd: home, approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'read-only' }
    const first = await launch()
    const started: any = await first.request('thread/start', { ...params, config: onlyServers('alpha') })
    expect(await turn(first, started.thread.id)).toEqual(['alpha'])
    first.close()
    await first.exited
    // Grants changed while Codex restarted: the same thread is resumed with a different scope, then with none.
    const second = await launch()
    await second.request('thread/resume', { ...params, threadId: started.thread.id, config: onlyServers('beta', 'gamma'), excludeTurns: true })
    expect(await turn(second, started.thread.id)).toEqual(['beta', 'gamma'])
    second.close()
    await second.exited
    const third = await launch()
    await third.request('thread/resume', { ...params, threadId: started.thread.id, excludeTurns: true })
    // The scope is not remembered by the thread: every resume has to pass it again (the adapter does, through threadParams).
    expect(await turn(third, started.thread.id)).toEqual(['alpha', 'beta', 'delta_one', 'gamma'])
  } finally {
    for (const s of servers) { s.close(); await s.exited }
    http.closeAllConnections()
    http.close()
    rmSync(home, { recursive: true, force: true })
  }
}, 120000)
