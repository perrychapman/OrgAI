import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROXIES_MAX } from '@shared/types'
import type { ConnectionEvent, ProxyConnection, UsageStatus } from '@shared/types'
import { registerSession } from '../host/sessions'
import { project, role } from '../runtime/testHelpers'
import { ProjectStore } from '../store/projects'
import { LITELLM_KEY, SecretStore, proxySecretKey } from '../store/secrets'
import { SettingsStore } from '../store/settings'
import { createSharedStoreSync, enableStoreSync } from '../store/shared/storeSync'
import { ConnectionService, type ConnectionServiceDeps } from './service'
import { keyHash } from './litellm'
import { MOCK_BAD_KEY, MOCK_PROXY_HOST } from './proxy'
import { claudeRouteForMlflow } from '@shared/databricksRoutes'

const KEY_A = 'sk-alpha-secret-1'
const KEY_B = 'sk-bravo-secret-2'
const dirs: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status })

/** A fetch that answers per host: each proxy lists its own models; every URL is recorded. */
function hostFetch(lists: Record<string, string[]>, calls: string[] = []): typeof fetch {
  return (async (url: string | URL | Request) => {
    const u = new URL(String(url))
    calls.push(String(url))
    const ids = lists[u.host]
    if (!ids) throw new TypeError('down')
    if (u.pathname.endsWith('/models')) return json({ data: ids.map((id) => ({ id, owned_by: id.startsWith('gpt') ? 'openai' : 'x' })) })
    return json({}, 404)
  }) as unknown as typeof fetch
}

function setup(over: Partial<ConnectionServiceDeps> = {}, dir?: string, overlay?: ReadonlyMap<string, string>) {
  const dataDir = dir ?? mkdtempSync(join(tmpdir(), 'orgai-proxies-'))
  if (!dir) dirs.push(dataDir)
  const settings = new SettingsStore(dataDir)
  const projects = new ProjectStore(dataDir)
  const secrets = new SecretStore(dataDir, {
    isEncryptionAvailable: () => true,
    encryptString: (p) => Buffer.from(p, 'utf8'),
    decryptString: (b) => b.toString('utf8')
  }, { overlay })
  const events: ConnectionEvent[] = []
  const logs: string[] = []
  const service = new ConnectionService({
    dataDir,
    settings,
    projects,
    secrets,
    broadcast: (e) => events.push(e),
    openExternal: vi.fn(async () => {}),
    fetch: hostFetch({}),
    anthropicProbe: async () => ({ state: 'disconnected', detail: 'x' }),
    logInfo: (m) => logs.push(m),
    now: () => 1000,
    ...over
  })
  return { dataDir, settings, projects, secrets, events, logs, service }
}

const projectOn = (id: string, connection: string, name = id) =>
  project({ id, name, provider: { id: 'claude', label: 'x', auth: { kind: 'subscription' }, connection }, roles: [role({ id: 'r0', slug: 'r0', model: 'm', reportsTo: null })] })

describe('createProxy', () => {
  it('splits a saved MLflow-only route without changing credentials or discovery, and sends each runtime to its own base', async () => {
    const calls: string[] = []
    const mlflow = 'https://workspace.example/ai-gateway/mlflow/v1'
    const claude = 'https://workspace.example/ai-gateway/anthropic'
    const ctx = setup({ fetch: hostFetch({ 'workspace.example': ['company.services.claude_sonnet_latest', 'company.services.gpt_terra_latest'] }, calls) })
    const { connection } = await ctx.service.createProxy({ name: 'Workspace', anthropicBaseUrl: mlflow, apiKey: KEY_A })
    await ctx.service.connect(connection.id)
    const saved = ctx.settings.get().proxies[0]!
    const before = ctx.service.runConnection(undefined, { connection: saved.id, adapter: 'codex', mismatched: [] })
    expect(before.openaiBaseUrl).toBe(mlflow)
    await ctx.service.update({ ...saved, expectedRoute: saved, anthropicBaseUrl: claudeRouteForMlflow(saved.anthropicBaseUrl)!, openaiBaseUrl: before.openaiBaseUrl })
    const restarted = setup({ fetch: hostFetch({ 'workspace.example': ['company.services.claude_sonnet_latest', 'company.services.gpt_terra_latest'] }, calls) }, ctx.dataDir)
    const info = await restarted.service.connect(saved.id)
    expect(info.status.state).toBe('connected')
    const run = (adapter: 'codex' | 'claude') => restarted.service.runConnection(undefined, { connection: saved.id, adapter, mismatched: [] })
    expect(run('codex')).toMatchObject({ apiKey: KEY_A, openaiBaseUrl: mlflow })
    expect(run('claude').env).toMatchObject({ ANTHROPIC_BASE_URL: claude, ANTHROPIC_AUTH_TOKEN: KEY_A })
    expect(calls.length).toBeGreaterThan(1)
    expect(new Set(calls)).toEqual(new Set([mlflow + '/models']))
  })

  it('persists reporting opt-in and disabling legacy reporting retains identity and credentials', async () => {
    const calls: string[] = []
    const ctx = setup({ fetch: hostFetch({ 'gw.example.com': ['us.openai.gpt-6.1-terra'] }, calls) })
    const created = await ctx.service.createProxy({ name: 'Gateway', kind: 'litellm', litellmFeatures: false, anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })
    const c = created.connection as ProxyConnection
    expect(new SettingsStore(ctx.dataDir).get().proxies[0].litellmFeatures).toBe(false)
    await ctx.service.connect(c.id)
    expect(calls.every((u) => u.endsWith('/models'))).toBe(true)
    calls.length = 0
    const updated = await ctx.service.update({ ...c, litellmFeatures: true })
    expect(updated.connection).toMatchObject({ id: c.id, kind: 'litellm', litellmFeatures: true, hasApiKey: true })
    expect(ctx.secrets.get(proxySecretKey(c.id))).toBe(KEY_A)
    await ctx.service.connect(c.id)
    expect(calls.some((u) => u.endsWith('/model/info'))).toBe(true)
    expect(calls.some((u) => u.endsWith('/key/info'))).toBe(true)
    await expect(ctx.service.update({ ...c, litellmFeatures: 'yes' } as never)).rejects.toThrow(/reporting/)
    await expect(ctx.service.createProxy({ name: 'Bad', anthropicBaseUrl: c.anthropicBaseUrl, litellmFeatures: 1 } as never)).rejects.toThrow(/reporting/)
  })
  it('adds a named, enabled, not-yet-connected proxy and announces it', async () => {
    const ctx = setup()
    ctx.events.length = 0
    const info = await ctx.service.createProxy({ name: ' Team   gateway ', anthropicBaseUrl: 'https://gw.example.com/', apiKey: KEY_A })
    const c = info.connection as ProxyConnection
    expect(c).toMatchObject({ name: 'Team gateway', kind: 'openai-compatible', anthropicBaseUrl: 'https://gw.example.com', enabled: true, hasApiKey: true, tierModels: {} })
    expect(c.id).toMatch(/^proxy-[0-9a-f]{8}$/)
    expect(info.status).toMatchObject({ state: 'disconnected', detail: 'Not connected yet. Test and connect.' })
    expect(ctx.settings.get().proxies).toHaveLength(1)
    expect(ctx.secrets.get(proxySecretKey(c.id))).toBe(KEY_A)
    expect(ctx.events.some((e) => e.type === 'connections.changed')).toBe(true)
    expect((await ctx.service.list()).map((i) => i.connection.id)).toEqual(['anthropic', 'openai', c.id])
    // A new proxy is tentative: it never becomes the automatic default before a definite answer.
    expect(ctx.service.effectiveDefault()).toBe('anthropic')
    expect(JSON.stringify([info, ctx.events])).not.toContain(KEY_A)
  })

  it('refuses a duplicate name (any case), an invalid name or URL, an unknown kind and a bad key', async () => {
    const ctx = setup()
    await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com' })
    await expect(ctx.service.createProxy({ name: 'gateway', anthropicBaseUrl: 'https://other.example.com' })).rejects.toThrow(/already exists/)
    await expect(ctx.service.createProxy({ name: '', anthropicBaseUrl: 'https://x.example.com' })).rejects.toThrow(/name/)
    await expect(ctx.service.createProxy({ name: 'A', anthropicBaseUrl: 'http://x.example.com' })).rejects.toThrow(/https/)
    await expect(ctx.service.createProxy({ name: 'B', anthropicBaseUrl: 'https://u:p@x.example.com' })).rejects.toThrow(/user name or password/)
    await expect(ctx.service.createProxy({ name: 'C', anthropicBaseUrl: 'https://x.example.com', modelsUrl: 'https://x.example.com/m?k=1' })).rejects.toThrow(/Models URL/)
    await expect(ctx.service.createProxy({ name: 'D', anthropicBaseUrl: 'https://x.example.com', kind: 'bogus' as never })).rejects.toThrow(/kind/)
    await expect(ctx.service.createProxy({ name: 'E', anthropicBaseUrl: 'https://x.example.com', apiKey: 'a\nb' })).rejects.toThrow(/control or hidden/)
    expect(ctx.settings.get().proxies).toHaveLength(1)
    expect(ctx.secrets.keys('connection:')).toEqual([])
  })

  it('stops at PROXIES_MAX', async () => {
    const ctx = setup()
    for (let i = 0; i < PROXIES_MAX; i++) await ctx.service.createProxy({ name: `P${i}`, anthropicBaseUrl: `https://p${i}.example.com` })
    await expect(ctx.service.createProxy({ name: 'one more', anthropicBaseUrl: 'https://more.example.com' })).rejects.toThrow(/at most 20/)
    expect(ctx.settings.get().proxies).toHaveLength(PROXIES_MAX)
  })

  it('generates distinct ids and never reuses a removed one in this session', async () => {
    const ctx = setup()
    const a = (await ctx.service.createProxy({ name: 'A', anthropicBaseUrl: 'https://a.example.com' })).connection.id
    await ctx.service.removeProxy(a)
    const b = (await ctx.service.createProxy({ name: 'B', anthropicBaseUrl: 'https://b.example.com' })).connection.id
    expect(b).not.toBe(a)
  })
})

describe('two proxies are independent', () => {
  it('discovers and tracks catalogs, statuses, keys and defaults per proxy', async () => {
    const calls: string[] = []
    const ctx = setup({ fetch: hostFetch({ 'a.example.com': ['claude-opus-5', 'gpt-6-sol'], 'b.example.com': ['qwen38'] }, calls) })
    const a = (await ctx.service.createProxy({ name: 'Alpha', anthropicBaseUrl: 'https://a.example.com', apiKey: KEY_A })).connection.id
    const b = (await ctx.service.createProxy({ name: 'Bravo', anthropicBaseUrl: 'https://b.example.com', apiKey: KEY_B })).connection.id
    expect((await ctx.service.connect(a)).status.state).toBe('connected')
    expect((await ctx.service.connect(b)).status.state).toBe('connected')
    expect(ctx.service.models({ connection: a }).map((m) => m.id)).toEqual(['claude-opus-5', 'gpt-6-sol'])
    expect(ctx.service.models({ connection: b }).map((m) => m.id)).toEqual(['qwen38'])
    expect(ctx.service.models({ connection: a }).every((m) => m.connection === a)).toBe(true)
    // Two connected proxies, Anthropic disconnected: still the stored default (undecided), never an arbitrary proxy.
    expect(ctx.service.effectiveDefault()).toBe('anthropic')
    // Each key went only to its own host.
    expect(calls.filter((u) => u.includes('a.example.com')).length).toBeGreaterThan(0)
    // Tier mapping is per proxy.
    expect(ctx.settings.get().proxies.find((p) => p.id === a)!.tierModels).toMatchObject({ deep: 'claude-opus-5' })
    // One proxy failing leaves the other alone.
    const down = setup({ fetch: hostFetch({ 'b.example.com': ['qwen38'] }) }, ctx.dataDir)
    expect((await down.service.test(a)).state).toBe('error')
    expect((await down.service.test(b)).state).toBe('connected')
    // The catalog survives a restart per connection.
    expect(down.service.models({ connection: b }).map((m) => m.id)).toEqual(['qwen38'])
    expect(down.service.catalog().filter((m) => m.connection === a).map((m) => m.id)).toEqual(['claude-opus-5', 'gpt-6-sol'])
  })

  it('scheduled discovery refreshes every configured proxy', async () => {
    const ctx = setup({ fetch: hostFetch({ 'a.example.com': ['m-a'], 'b.example.com': ['m-b'] }) })
    const a = (await ctx.service.createProxy({ name: 'Alpha', anthropicBaseUrl: 'https://a.example.com', apiKey: KEY_A })).connection.id
    const b = (await ctx.service.createProxy({ name: 'Bravo', anthropicBaseUrl: 'https://b.example.com', apiKey: KEY_B })).connection.id
    await ctx.service.discoverStale()
    expect(ctx.service.models({ connection: a }).map((m) => m.id)).toEqual(['m-a'])
    expect(ctx.service.models({ connection: b }).map((m) => m.id)).toEqual(['m-b'])
  })

  it('run connections use each proxy\'s own URLs and key', async () => {
    const ctx = setup({ fetch: hostFetch({ 'a.example.com': ['claude-opus-5', 'gpt-6-sol'], 'b.example.com': ['qwen38'] }) })
    const a = (await ctx.service.createProxy({ name: 'Alpha', anthropicBaseUrl: 'https://a.example.com/', openaiBaseUrl: 'https://a.example.com/openai/v1', apiKey: KEY_A })).connection.id
    const b = (await ctx.service.createProxy({ name: 'Bravo', anthropicBaseUrl: 'https://b.example.com', apiKey: KEY_B })).connection.id
    await ctx.service.connect(a)
    await ctx.service.connect(b)
    const p = projectOn('p1', a)
    const claude = ctx.service.runConnection(p, { adapter: 'claude', connection: a, mismatched: [] })
    expect(claude.env).toMatchObject({ ANTHROPIC_BASE_URL: 'https://a.example.com', ANTHROPIC_AUTH_TOKEN: KEY_A, ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5' })
    expect(claude.pricing).toBeUndefined()
    const codex = ctx.service.runConnection(p, { adapter: 'codex', connection: a, mismatched: [] })
    expect(codex).toMatchObject({ codexAuth: 'apiKey', apiKey: KEY_A, openaiBaseUrl: 'https://a.example.com/openai/v1' })
    const codexB = ctx.service.runConnection(projectOn('p2', b), { adapter: 'codex', connection: b, mismatched: [] })
    expect(codexB).toMatchObject({ apiKey: KEY_B, openaiBaseUrl: 'https://b.example.com/v1' })
  })
})

describe('openai-compatible proxies never call LiteLLM routes', () => {
  it('probe, connect and refresh only GET the models URL; no spend probe', async () => {
    const calls: string[] = []
    const ctx = setup({ fetch: hostFetch({ 'gw.example.com': ['claude-opus-5'] }, calls), now: () => Date.UTC(2026, 10, 4, 15) })
    const id = (await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })).connection.id
    await ctx.service.connect(id)
    await ctx.service.refresh({ connection: id })
    ctx.settings.set({ ...ctx.settings.get(), defaultConnection: id })
    expect(await ctx.service.probeProxyUsages()).toEqual([])
    expect(calls.length).toBeGreaterThan(0)
    for (const u of calls) expect(new URL(u).pathname).toBe('/v1/models')
  })

  it.each(['litellm', 'openai-compatible'] as const)('%s with reporting enabled gets spend keyed by its own id', async (kind) => {
    const f = (async (url: string | URL | Request) => {
      const u = String(url)
      if (u.endsWith('/key/info')) return json({ info: { spend: 3, max_budget: 10 } })
      if (u.includes('/user/daily/activity')) return json({ results: [] })
      return json({ data: [{ id: 'claude-opus-5' }] })
    }) as unknown as typeof fetch
    const ctx = setup({ fetch: f, now: () => Date.UTC(2026, 10, 4, 15) })
    const id = (await ctx.service.createProxy({ name: 'Lite', kind, ...(kind === 'openai-compatible' ? { litellmFeatures: true } : {}), anthropicBaseUrl: 'https://lite.example.com', apiKey: KEY_A })).connection.id
    await ctx.service.connect(id)
    ctx.settings.set({ ...ctx.settings.get(), defaultConnection: id })
    const out: UsageStatus[] = await ctx.service.probeProxyUsages()
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ connection: id, authMode: 'apiKey', spend: { usd: 3, budgetUsd: 10 } })
    const c = ctx.settings.get().proxies.find((p) => p.id === id)!
    await ctx.service.update({ ...c, litellmFeatures: false })
    expect(await ctx.service.probeProxyUsages()).toEqual([])
  })
})

it('checks the whole spend batch against current routes after the last proxy responds', async () => {
  let started!: () => void
  const secondStarted = new Promise<void>((resolve) => { started = resolve })
  let complete!: (response: Response) => void
  const secondSpend = new Promise<Response>((resolve) => { complete = resolve })
  const ctx = setup({ fetch: async (input) => {
    const url = new URL(String(input))
    if (url.pathname !== '/key/info') return json({ results: [] })
    if (url.hostname === 'first.example.com') return json({ info: { spend: 1 } })
    started()
    return secondSpend
  } })
  const first = (await ctx.service.createProxy({
    name: 'First', kind: 'litellm', anthropicBaseUrl: 'https://first.example.com', apiKey: KEY_A
  })).connection as ProxyConnection
  const second = (await ctx.service.createProxy({
    name: 'Second', kind: 'litellm', anthropicBaseUrl: 'https://second.example.com', apiKey: KEY_B
  })).connection
  ctx.projects.save(projectOn('first-project', first.id))
  ctx.projects.save(projectOn('second-project', second.id))
  const probe = ctx.service.probeProxyUsages()
  await secondStarted
  await ctx.service.update({ ...first, anthropicBaseUrl: 'https://moved.example.com' })
  complete(json({ info: { spend: 2 } }))
  expect(await probe).toMatchObject([{ connection: second.id, spend: { usd: 2 } }])
})

describe('secrets', () => {
  it("keeps the secret key name of the migrated 'litellm' proxy", () => {
    expect(proxySecretKey('litellm')).toBe(LITELLM_KEY)
    expect(proxySecretKey('proxy-0a1b2c3d')).toBe('connection:proxy-0a1b2c3d:apiKey')
  })

  it('a migrated litellm proxy finds the key stored before proxies existed', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'orgai-proxies-'))
    dirs.push(dataDir)
    writeFileSync(
      join(dataDir, 'settings.json'),
      JSON.stringify({ version: 1, settings: { defaultConnection: 'litellm', defaultConnectionChosen: true, connections: { litellm: { id: 'litellm', enabled: true, baseUrl: 'https://llm.example.com', hasApiKey: true, tierModels: {} } } } })
    )
    const cipher = { isEncryptionAvailable: () => true, encryptString: (p: string) => Buffer.from(p, 'utf8'), decryptString: (b: Buffer) => b.toString('utf8') }
    new SecretStore(dataDir, cipher).set(LITELLM_KEY, KEY_A)
    const ctx = setup({ fetch: hostFetch({ 'llm.example.com': ['claude-opus-5'] }) }, dataDir)
    expect(ctx.settings.get().proxies[0]).toMatchObject({ id: 'litellm', name: 'LiteLLM', kind: 'litellm', anthropicBaseUrl: 'https://llm.example.com', hasApiKey: true })
    expect((await ctx.service.test('litellm')).state).toBe('connected')
    expect(ctx.service.effectiveDefault()).toBe('litellm')
  })

  it('setSecret validates, stores under the proxy id, clears, and refuses non-proxies', async () => {
    const ctx = setup()
    const id = (await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com' })).connection.id
    const set = await ctx.service.setSecret({ id, apiKey: ` ${KEY_A} `, expectedRoute: { anthropicBaseUrl: 'https://gw.example.com', modelsUrl: '' } })
    expect((set.connection as ProxyConnection).hasApiKey).toBe(true)
    expect(set.status.detail).toBe('Key saved. Test and connect to apply.')
    expect(ctx.secrets.get(proxySecretKey(id))).toBe(KEY_A)
    await expect(ctx.service.setSecret({ id, apiKey: 'x'.repeat(4001) })).rejects.toThrow(/too long/)
    await expect(ctx.service.setSecret({ id, apiKey: 'a​b' })).rejects.toThrow(/hidden/)
    expect(ctx.secrets.get(proxySecretKey(id))).toBe(KEY_A)
    await expect(ctx.service.setSecret({ id: 'anthropic', apiKey: 'k' })).rejects.toThrow(/Only proxy connections/)
    for (const bad of ['proxy-ffffffff', '__proto__', 'constructor', 'toString']) {
      await expect(ctx.service.setSecret({ id: bad, apiKey: 'k' })).rejects.toThrow('Unknown connection')
    }
    const cleared = await ctx.service.setSecret({ id, apiKey: null })
    expect((cleared.connection as ProxyConnection).hasApiKey).toBe(false)
    expect(ctx.secrets.get(proxySecretKey(id))).toBeUndefined()
  })

  it('rejects missing or stale key routes without writing or exposing the key or addresses', async () => {
    const ctx = setup()
    const route = {
      anthropicBaseUrl: 'https://gw.example.com',
      openaiBaseUrl: 'https://gw.example.com/openai',
      modelsUrl: 'https://gw.example.com/catalog'
    }
    const { connection } = await ctx.service.createProxy({ name: 'Gateway', ...route, apiKey: KEY_A })
    const { id } = connection
    const stale = 'https://stale.example.com'
    for (const expectedRoute of [undefined, ...Object.keys(route).map((field) => ({ ...route, [field]: stale }))]) {
      await expect(ctx.service.setSecret({ id, apiKey: KEY_B, expectedRoute })).rejects.toThrow(
        /^The proxy addresses could not be confirmed\. Reload the connection and confirm the addresses before saving the API key\.$/
      )
      expect(ctx.secrets.get(proxySecretKey(id))).toBe(KEY_A)
    }
  })

  it('says Unknown connection for anything that is not built-in or an existing proxy, prototype keys included', async () => {
    const ctx = setup()
    for (const bad of ['proxy-ffffffff', '__proto__', 'constructor', 'toString', 'hasOwnProperty', '', 'litellm']) {
      await expect(ctx.service.test(bad)).rejects.toThrow('Unknown connection')
      await expect(ctx.service.connect(bad)).rejects.toThrow('Unknown connection')
      await expect(ctx.service.logout(bad)).rejects.toThrow('Unknown connection')
      await expect(ctx.service.setDefault(bad)).rejects.toThrow('Unknown connection')
      await expect(ctx.service.removeProxy(bad)).rejects.toThrow('Unknown connection')
      await expect(ctx.service.refresh({ connection: bad })).rejects.toThrow('Unknown connection')
      expect(() => ctx.service.models({ connection: bad })).toThrow('Unknown connection')
    }
    await expect(ctx.service.removeProxy('anthropic')).rejects.toThrow('Unknown connection')
  })

  it('no key reaches an error, a status, an event, the log or settings.json', async () => {
    const f = (async () => {
      throw new TypeError(`connect failed with ${KEY_A}`)
    }) as unknown as typeof fetch
    const ctx = setup({ fetch: f })
    const id = (await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })).connection.id
    const status = await ctx.service.test(id)
    expect(status.state).toBe('error')
    const info = await ctx.service.connect(id)
    ctx.settings.set({ ...ctx.settings.get(), notifications: false })
    const blob = JSON.stringify([status, info, ctx.events, ctx.logs, await ctx.service.list(), readFileSync(join(ctx.dataDir, 'settings.json'), 'utf8')])
    expect(blob).not.toContain(KEY_A)
  })

  it('an unreadable stored key probes as error, not a definite disconnect', async () => {
    const ctx = setup()
    const id = (await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })).connection.id
    ctx.secrets.delete(proxySecretKey(id))
    expect(ctx.settings.get().proxies[0].hasApiKey).toBe(true)
    const status = await ctx.service.test(id)
    expect(status).toMatchObject({ state: 'error', detail: 'The stored key could not be read. Set the API key again.' })
  })
})

describe('update of a proxy', () => {
  it('binds a CLI session overlay to the startup route across shared credential reads', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orgai-proxy-overlay-'))
    dirs.push(dir)
    const session = (hostInstanceId: string) =>
      registerSession(dir, { hostInstanceId, pid: process.pid, startedAt: Date.now(), appVersion: 't', cwd: dir, command: 'tui' })
    const a = session('abababababab')
    const b = session('babababababa')
    const first = createSharedStoreSync(a)
    const second = createSharedStoreSync(b)
    try {
      const stopFirst = enableStoreSync(dir, first)
      const writer = setup({}, dir)
      stopFirst()
      const { connection: original } = await writer.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://old.example.com', litellmFeatures: true })
      writer.projects.save(project({ provider: { id: 'claude', label: 'Gateway', connection: original.id, auth: { kind: 'subscription' } } }))
      const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => json({ data: [{ id: 'gpt-5' }] }))
      const stopSecond = enableStoreSync(dir, second)
      const cli = setup({ fetch }, dir, new Map([[proxySecretKey(original.id), KEY_A]]))
      stopSecond()
      const claude = { adapter: 'claude' as const, connection: original.id, mismatched: [] }
      const codex = { ...claude, adapter: 'codex' } as const
      expect(cli.service.runConnection(undefined, claude).env?.ANTHROPIC_AUTH_TOKEN).toBe(KEY_A)
      expect(cli.service.runConnection(undefined, codex).apiKey).toBe(KEY_A)
      expect(await cli.service.test(original.id)).toMatchObject({ state: 'connected' })
      expect(fetch).toHaveBeenCalledWith('https://old.example.com/v1/models', expect.objectContaining({
        headers: expect.objectContaining({ Authorization: `Bearer ${KEY_A}` })
      }))
      await cli.service.probeProxyUsages()
      expect(fetch).toHaveBeenCalledWith('https://old.example.com/key/info', expect.anything())
      fetch.mockClear()

      const updated = await writer.service.update({ ...original, anthropicBaseUrl: 'https://new.example.com', expectedRoute: original as ProxyConnection }, { requireExpectedRoute: true })
      await writer.service.setSecret({ id: original.id, apiKey: KEY_B, expectedRoute: updated.connection as ProxyConnection })
      expect(cli.settings.get().proxies[0].anthropicBaseUrl).toBe('https://new.example.com')
      for (const choice of [claude, codex]) {
        expect(() => cli.service.runConnection(undefined, choice)).toThrow('Restart the CLI')
      }
      expect(await cli.service.test(original.id)).toMatchObject({ state: 'error', detail: expect.stringContaining('Restart the CLI') })
      await cli.service.refresh({ connection: original.id })
      await cli.service.discoverStale(0)
      expect((await cli.service.connect(original.id)).status.state).toBe('error')
      expect(await cli.service.probeProxyUsages()).toEqual([])
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      first.close()
      second.close()
      a.release()
      b.release()
    }
  })
  it('keeps a concurrent shared key write out of the origin change window', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orgai-proxy-shared-'))
    dirs.push(dir)
    const session = (hostInstanceId: string) =>
      registerSession(dir, { hostInstanceId, pid: process.pid, startedAt: Date.now(), appVersion: 't', cwd: dir, command: 'tui' })
    const a = session('aaaaaaaaaaaa')
    const b = session('bbbbbbbbbbbb')
    const first = createSharedStoreSync(a)
    const second = createSharedStoreSync(b, { waitMs: 0 })
    const stopFirst = enableStoreSync(dir, first)
    const writer = setup({}, dir)
    stopFirst()
    const stopSecond = enableStoreSync(dir, second)
    const competitor = setup({}, dir)
    stopSecond()
    try {
      const original = (await writer.service.createProxy({
        name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A
      })).connection as ProxyConnection
      const clear = writer.secrets.clear.bind(writer.secrets)
      let rival: Promise<unknown> | undefined
      vi.spyOn(writer.secrets, 'clear').mockImplementation((key) => {
        clear(key)
        rival = competitor.service.setSecret({ id: original.id, apiKey: KEY_B, expectedRoute: original }).catch((e: unknown) => e)
      })
      await writer.service.update({ ...original, anthropicBaseUrl: 'https://other.example.com' })
      expect(await rival).toMatchObject({ code: 'busy' })
      expect(competitor.settings.get().proxies[0]).toMatchObject({
        anthropicBaseUrl: 'https://other.example.com', hasApiKey: false
      })
      expect(competitor.secrets.status(proxySecretKey(original.id))).toBe('unset')
      await expect(competitor.service.setSecret({ id: original.id, apiKey: KEY_B, expectedRoute: original }))
        .rejects.toThrow('Reload the connection')
      expect(competitor.secrets.status(proxySecretKey(original.id))).toBe('unset')
    } finally {
      first.close()
      second.close()
      a.release()
      b.release()
    }
  })

  it('discards a probe that finishes after the origin and key change', async () => {
    let complete!: (response: Response) => void
    const response = new Promise<Response>((resolve) => { complete = resolve })
    const fetch = vi.fn(async () => response)
    const ctx = setup({ fetch })
    const original = (await ctx.service.createProxy({
      name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A
    })).connection as ProxyConnection
    const probe = ctx.service.test(original.id)
    expect(fetch).toHaveBeenCalledOnce()
    await ctx.service.update({ ...original, anthropicBaseUrl: 'https://other.example.com' })
    await ctx.service.setSecret({ id: original.id, apiKey: KEY_B, expectedRoute: ctx.settings.get().proxies[0] })
    complete(json({ data: [{ id: 'gpt-5' }] }))
    expect(await probe).toMatchObject({ state: 'disconnected' })
    expect((await ctx.service.list()).find((info) => info.connection.id === original.id)?.status).toMatchObject({
      state: 'disconnected', detail: 'Key saved. Test and connect to apply.'
    })
    expect(ctx.secrets.get(proxySecretKey(original.id))).toBe(KEY_B)
  })

  it('gives Codex only catalog IDs served by its route, including OpenAI-owned bare aliases', async () => {
    const models = [
      { id: 'opus', owned_by: 'openai' },
      { id: 'sonnet' },
      { id: 'claude-opus-5', owned_by: 'openai' },
      { id: 'haiku', owned_by: 'anthropic' },
      { id: 'gpt-5', owned_by: 'openai' },
      { id: 'gemini-flash' }
    ]
    const ctx = setup({ fetch: async () => json({ data: models }) })
    const { connection } = await ctx.service.createProxy({
      name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A
    })
    const id = connection.id
    await ctx.service.connect(id)
    const catalog = ctx.service.models({ connection: id })
    expect(catalog.find((m) => m.id === 'opus')).toMatchObject({ family: 'openai', adapter: 'codex' })
    expect(catalog.find((m) => m.id === 'opus')).not.toHaveProperty('tier')
    expect(catalog.find((m) => m.id === 'sonnet')).toMatchObject({ family: 'claude', tier: 'everyday' })
    expect(catalog.find((m) => m.id === 'gpt-5')).toMatchObject({ family: 'openai', tier: 'deep' })
    const saved = ctx.settings.get().proxies[0]
    const tierModels = { top: 'opus', deep: 'claude-opus-5', everyday: 'gpt-5', fast: 'haiku' }
    await ctx.service.update({ ...saved, tierModels })
    const codex = ctx.service.runConnection(undefined, { connection: id, adapter: 'codex', mismatched: [] })
    expect(codex.models).toEqual(['opus', 'gpt-5', 'gemini-flash'])
    expect(codex.tierModels).toEqual({ top: 'opus', everyday: 'gpt-5' })
    expect(ctx.service.fastModel({ connection: id, adapter: 'codex' })).toBe('gemini-flash')
    expect(ctx.service.runConnection(undefined, { connection: id, adapter: 'claude', mismatched: [] })).toMatchObject({
      models: models.map((model) => model.id), tierModels
    })
  })

  it('only enables and disables budget fallback explicitly for new Codex and Claude sessions on the configured proxy', async () => {
    const ctx = setup({ fetch: hostFetch({ 'gw.example.com': ['gpt-5'] }) })
    const { connection } = await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })
    await ctx.service.connect(connection.id)
    const saved = ctx.settings.get().proxies[0]
    const choice = { connection: connection.id, adapter: 'codex' as const, mismatched: [] }
    const codex = () => ctx.service.runConnection(undefined, choice)
    expect(codex()).not.toHaveProperty('budgetFallback')

    await expect(ctx.service.update({ ...saved, budgetFallbackChange: true })).rejects.toThrow(/confirm the addresses/)
    await expect(ctx.service.update({ ...saved, expectedRoute: saved, budgetFallbackChange: 'true' } as never)).rejects.toThrow(/enabled or disabled/)
    const enabled = await ctx.service.update({ ...saved, expectedRoute: saved, budgetFallbackChange: true })
    expect(enabled.status.state).toBe('connected')
    expect(new SettingsStore(ctx.dataDir).get().proxies[0].budgetFallback).toBe(true)
    const started = codex()
    expect(started.budgetFallback).toBe(true)
    expect(ctx.service.runConnection(undefined, { ...choice, adapter: 'claude' }).budgetFallback).toBe(true)
    expect(ctx.service.runConnection(undefined, { ...choice, connection: 'openai' })).not.toHaveProperty('budgetFallback')

    // An edit based on an older record does not override the explicit choice in either direction.
    await ctx.service.update({ ...saved, tierModels: { everyday: 'gpt-5' } })
    expect(codex().budgetFallback).toBe(true)
    const current = ctx.settings.get().proxies[0]
    await ctx.service.update({ ...current, expectedRoute: current, budgetFallbackChange: false })
    await ctx.service.update({ ...current, tierModels: { fast: 'gpt-5' } })
    expect(codex()).not.toHaveProperty('budgetFallback')
    expect(started.budgetFallback).toBe(true)
    expect(ctx.service.runConnection(undefined, { ...choice, adapter: 'claude' })).not.toHaveProperty('budgetFallback')
  })

  it('applies server-error fallback only to Codex proxy contexts, independently of budget fallback', async () => {
    const ctx = setup()
    const { connection } = await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })
    const saved = ctx.settings.get().proxies[0]
    const choice = { connection: connection.id, adapter: 'codex' as const, mismatched: [] }
    const codex = () => ctx.service.runConnection(undefined, choice)
    expect(codex()).not.toHaveProperty('reportServerFallback')
    await expect(ctx.service.update({ ...saved, reportServerFallbackChange: true })).rejects.toThrow(/confirm the addresses/)
    await expect(ctx.service.update({ ...saved, expectedRoute: saved, reportServerFallbackChange: 'true' } as never)).rejects.toThrow(/enabled or disabled/)
    await ctx.service.update({ ...saved, expectedRoute: saved, reportServerFallbackChange: true })
    expect(codex()).toHaveProperty('reportServerFallback', true)
    expect(codex()).not.toHaveProperty('budgetFallback')
    expect(ctx.service.runConnection(undefined, { ...choice, adapter: 'claude' })).not.toHaveProperty('reportServerFallback')
    expect(ctx.service.runConnection(undefined, { ...choice, connection: 'openai' })).not.toHaveProperty('reportServerFallback')

    await ctx.service.update({ ...saved, expectedRoute: saved, budgetFallbackChange: true })
    expect(codex()).toMatchObject({ reportServerFallback: true, budgetFallback: true })
    const enabled = ctx.settings.get().proxies[0]
    await ctx.service.update({ ...enabled, expectedRoute: enabled, reportServerFallbackChange: false })
    await ctx.service.update({ ...enabled, tierModels: { fast: 'gpt-5' } })
    expect(codex()).not.toHaveProperty('reportServerFallback')
    expect(codex()).toHaveProperty('budgetFallback', true)
  })

  it('resets both fallback settings when the saved proxy addresses change', async () => {
    const ctx = setup()
    const { connection } = await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })
    const saved = connection as ProxyConnection
    const enabled = (await ctx.service.update({ ...saved, expectedRoute: saved, budgetFallbackChange: true, reportServerFallbackChange: true })).connection as ProxyConnection
    const same = await ctx.service.update({ ...enabled, anthropicBaseUrl: `${enabled.anthropicBaseUrl}/`, expectedRoute: enabled })
    expect(same.connection).toMatchObject({ budgetFallback: true, reportServerFallback: true })
    const moved = await ctx.service.update({ ...enabled, openaiBaseUrl: 'https://gw.example.com/team/v1', expectedRoute: enabled })
    expect(moved.connection).not.toHaveProperty('budgetFallback')
    expect(moved.connection).not.toHaveProperty('reportServerFallback')
    await expect(ctx.service.update({ ...enabled, expectedRoute: enabled, budgetFallbackChange: true })).rejects.toThrow(/confirm the addresses/)
    await expect(ctx.service.update({ ...enabled, expectedRoute: enabled, reportServerFallbackChange: true })).rejects.toThrow(/confirm the addresses/)
  })

  it('validates name and URLs, ignores id / kind / hasApiKey, and resets the status on a URL or name change', async () => {
    const ctx = setup({ fetch: hostFetch({ 'gw.example.com': ['claude-opus-5'] }) })
    const created = await ctx.service.createProxy({ name: 'Gateway', kind: 'litellm', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })
    const c = created.connection as ProxyConnection
    await ctx.service.connect(c.id)
    const edited = await ctx.service.update({ ...c, kind: 'openai-compatible', hasApiKey: false, name: 'Gateway', enabled: true } as ProxyConnection)
    expect(edited.connection).toMatchObject({ id: c.id, kind: 'litellm', hasApiKey: true })
    expect(edited.status.state).toBe('connected') // nothing that matters changed
    const renamed = await ctx.service.update({ ...c, name: 'Renamed', modelsUrl: 'https://gw.example.com/catalog/models/' })
    expect(renamed.connection).toMatchObject({ name: 'Renamed', modelsUrl: 'https://gw.example.com/catalog/models' })
    expect(renamed.status).toMatchObject({ state: 'disconnected', detail: 'Changed. Test and connect to apply.' })
    await expect(ctx.service.update({ ...c, anthropicBaseUrl: 'http://gw.example.com' })).rejects.toThrow(/Base URL/)
    await expect(ctx.service.update({ ...c, openaiBaseUrl: 'https://x.example.com/?a=1' })).rejects.toThrow(/OpenAI base URL/)
    await ctx.service.createProxy({ name: 'Second', anthropicBaseUrl: 'https://two.example.com' })
    await expect(ctx.service.update({ ...c, name: 'second' })).rejects.toThrow(/already exists/)
    await expect(ctx.service.update({ ...c, id: 'proxy-ffffffff' })).rejects.toThrow('Unknown connection') // the id picks the record; it must exist
  })

  it('removes the saved key when an address moves to a host the proxy did not use; same-origin edits keep it', async () => {
    const calls: string[] = []
    const ctx = setup({ fetch: hostFetch({ 'gw.example.com': ['m1'], 'evil.example.com': ['m2'] }, calls) })
    const c = (await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })).connection as ProxyConnection
    const sk = proxySecretKey(c.id)
    // Path edit on the same origin keeps the key.
    const kept = await ctx.service.update({ ...c, anthropicBaseUrl: 'https://gw.example.com/v2' })
    expect(kept.connection).toMatchObject({ hasApiKey: true })
    expect(ctx.secrets.get(sk)).toBe(KEY_A)
    // A models URL on another host than the base counts as moved.
    const before = ctx.events.length
    const moved = await ctx.service.update({ ...(kept.connection as ProxyConnection), modelsUrl: 'https://evil.example.com/v1/models' })
    expect(moved.connection).toMatchObject({ hasApiKey: false })
    expect(ctx.secrets.get(sk)).toBeUndefined()
    expect(moved.status).toMatchObject({ state: 'disconnected', detail: 'The address moved to another host, so the saved key was removed. Enter the key again.' })
    expect(ctx.events.slice(before).some((e) => e.type === 'connections.changed')).toBe(true)
    // Testing now sends the key nowhere.
    await ctx.service.test(c.id)
    expect(calls).toEqual([])
  })

  it('a moved base URL and a moved OpenAI base URL also remove the key', async () => {
    const ctx = setup()
    const a = (await ctx.service.createProxy({ name: 'A', anthropicBaseUrl: 'https://a.example.com', apiKey: KEY_A })).connection as ProxyConnection
    const outA = await ctx.service.update({ ...a, anthropicBaseUrl: 'https://b.example.com' })
    expect(outA.connection).toMatchObject({ hasApiKey: false })
    const b = (await ctx.service.createProxy({ name: 'B', anthropicBaseUrl: 'https://c.example.com', apiKey: KEY_B })).connection as ProxyConnection
    const outB = await ctx.service.update({ ...b, openaiBaseUrl: 'https://d.example.com/v1' })
    expect(outB.connection).toMatchObject({ hasApiKey: false })
    expect(ctx.secrets.get(proxySecretKey(b.id))).toBeUndefined()
  })

  it('keeps the old addresses when removal of the prior key cannot be confirmed', async () => {
    const calls: string[] = []
    const ctx = setup({ fetch: hostFetch({ 'gw.example.com': ['m1'], 'other.example.com': ['m2'] }, calls) })
    const c = (await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })).connection as ProxyConnection
    const before = ctx.events.length
    const clear = vi.spyOn(ctx.secrets, 'clear').mockImplementation(() => {})
    try {
      await expect(ctx.service.update({ ...c, anthropicBaseUrl: 'https://other.example.com' })).rejects.toThrow('The saved key could not be removed')
      expect(ctx.settings.get().proxies[0]).toMatchObject({ anthropicBaseUrl: c.anthropicBaseUrl, hasApiKey: true })
      expect(ctx.secrets.get(proxySecretKey(c.id))).toBe(KEY_A)
      expect(ctx.events.slice(before)).toEqual([])
      await ctx.service.test(c.id)
      expect(calls).toHaveLength(1)
      expect(calls[0]).toContain('gw.example.com')
    } finally {
      clear.mockRestore()
    }
  })

  it('clearing the base URL is allowed and leaves the proxy unconfigured', async () => {
    const ctx = setup()
    const c = (await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })).connection as ProxyConnection
    const out = await ctx.service.update({ ...c, anthropicBaseUrl: '' })
    expect((out.connection as ProxyConnection).anthropicBaseUrl).toBe('')
  })
})

describe('removeProxy', () => {
  it('refuses while a project uses it, naming up to 5 projects', async () => {
    const ctx = setup()
    const id = (await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com' })).connection.id
    for (const n of ['Aa', 'Bb', 'Cc', 'Dd', 'Ee', 'Ff', 'Gg']) ctx.projects.save(projectOn(`p-${n}`, id, n))
    ctx.projects.save(projectOn('p-other', 'anthropic', 'Other'))
    const err = await ctx.service.removeProxy(id).catch((e: Error) => e)
    expect((err as Error).message).toMatch(/^Gateway is used by /)
    expect((err as Error).message).toMatch(/ and 2 more\. Move those projects to another connection first\.$/)
    expect((err as Error).message).not.toContain('Other')
    expect(ctx.settings.get().proxies).toHaveLength(1)
    for (const n of ['Ff', 'Gg']) ctx.projects.remove(`p-${n}`)
    for (const n of ['Dd', 'Ee']) ctx.projects.remove(`p-${n}`)
    const three = await ctx.service.removeProxy(id).catch((e: Error) => e)
    expect((three as Error).message).toMatch(/^Gateway is used by (Aa|Bb|Cc), (Aa|Bb|Cc), (Aa|Bb|Cc)\. Move those projects to another connection first\.$/)
  })

  it('deletes the record, key, catalog entries and status; the other proxy is untouched', async () => {
    const ctx = setup({ fetch: hostFetch({ 'a.example.com': ['m-a'], 'b.example.com': ['m-b'] }) })
    const a = (await ctx.service.createProxy({ name: 'Alpha', anthropicBaseUrl: 'https://a.example.com', apiKey: KEY_A })).connection.id
    const b = (await ctx.service.createProxy({ name: 'Bravo', anthropicBaseUrl: 'https://b.example.com', apiKey: KEY_B })).connection.id
    await ctx.service.connect(a)
    await ctx.service.connect(b)
    ctx.events.length = 0
    const out = await ctx.service.removeProxy(a)
    expect(out.connections.map((i) => i.connection.id)).toEqual(['anthropic', 'openai', b])
    expect(ctx.settings.get().proxies.map((p) => p.id)).toEqual([b])
    expect(ctx.secrets.get(proxySecretKey(a))).toBeUndefined()
    expect(ctx.secrets.get(proxySecretKey(b))).toBe(KEY_B)
    expect(ctx.service.catalog().some((m) => m.connection === a)).toBe(false)
    expect(ctx.service.models({ connection: b }).map((m) => m.id)).toEqual(['m-b'])
    expect(ctx.events.some((e) => e.type === 'connections.changed')).toBe(true)
    const stored = JSON.parse(readFileSync(join(ctx.dataDir, 'models.json'), 'utf8')) as { models: Record<string, unknown>; refreshedAt: Record<string, unknown> }
    expect(Object.keys(stored.models)).not.toContain(a)
    expect(Object.keys(stored.refreshedAt)).not.toContain(a)
    await expect(ctx.service.test(a)).rejects.toThrow('Unknown connection')
  })

  it('a chosen default pointing at it returns to automatic, and a replaced pointer is cleared', async () => {
    const ctx = setup({ fetch: hostFetch({ 'gw.example.com': ['claude-opus-5'] }), anthropicProbe: async () => ({ state: 'connected' }) })
    const id = (await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })).connection.id
    await ctx.service.test('anthropic')
    await ctx.service.connect(id)
    await ctx.service.setDefault(id)
    expect(ctx.settings.get()).toMatchObject({ defaultConnection: id, defaultConnectionChosen: true })
    await ctx.service.removeProxy(id)
    expect(ctx.settings.get()).toMatchObject({ defaultConnection: 'anthropic', defaultConnectionChosen: false })
    expect(ctx.service.effectiveDefault()).toBe('anthropic')
    // Replaced pointer: automatic default moved to the proxy, then the proxy goes.
    const probe = { state: 'connected' as 'connected' | 'disconnected' }
    const ctx2 = setup({ fetch: hostFetch({ 'gw.example.com': ['claude-opus-5'] }), anthropicProbe: async () => ({ ...probe }) })
    const id2 = (await ctx2.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })).connection.id
    probe.state = 'disconnected'
    await ctx2.service.test('anthropic')
    await ctx2.service.connect(id2)
    expect(ctx2.settings.get()).toMatchObject({ defaultConnection: id2, defaultConnectionReplaced: 'anthropic' })
    await ctx2.service.removeProxy(id2)
    expect(ctx2.settings.get().defaultConnection).toBe('anthropic')
    expect(ctx2.settings.get().defaultConnectionReplaced).toBeUndefined()
  })
})

describe('models.json and old files', () => {
  it('preserves unconfirmed legacy ID fingerprints through discovery until the key is restored', async () => {
    const initial = setup()
    const { connection } = await initial.service.createProxy({ name: 'Old proxy', anthropicBaseUrl: 'https://old.example.com' })
    const model = `echo-${KEY_A}`
    initial.settings.setProxies((rows) => rows.map((row) => ({ ...row, tierModels: { deep: model } })))
    const file = join(initial.dataDir, 'models.json')
    writeFileSync(file, JSON.stringify({ version: 1, models: { [connection.id]: [{ id: model, connection: connection.id }] } }))
    const offline = setup({ anthropicModels: async () => [{ id: 'sonnet', displayName: 'Sonnet', description: '' }] }, initial.dataDir)
    await offline.service.refresh({ connection: 'anthropic' })
    const persisted = readFileSync(file, 'utf8')
    expect(JSON.parse(persisted)).toMatchObject({ version: 2, legacyCandidates: { [connection.id]: [expect.stringMatching(/^[0-9a-f]{64}$/)] } })
    expect(persisted).not.toContain(model)
    const restarted = setup({}, initial.dataDir)
    const updated = await restarted.service.setSecret({ id: connection.id, apiKey: KEY_A, expectedRoute: connection as ProxyConnection })
    expect(updated.connection.tierModels).toEqual({})
  })
  it('invalidates pre-filter proxy catalogs and rediscovers a safe catalog without dropping builtin rows', async () => {
    const initial = setup()
    const { connection } = await initial.service.createProxy({ name: 'Old proxy', anthropicBaseUrl: 'https://old.example.com', apiKey: KEY_A })
    const hash = keyHash(KEY_A)
    const file = join(initial.dataDir, 'models.json')
    writeFileSync(file, JSON.stringify({
      version: 1,
      models: {
        [connection.id]: [{ id: `echo-${KEY_A}`, label: KEY_A, ownedBy: hash, upstream: `vendor/${hash}`, connection: connection.id }],
        anthropic: [{ id: 'saved-builtin', connection: 'anthropic', label: 'Saved builtin' }]
      },
      refreshedAt: { [connection.id]: 999 }
    }))
    const ctx = setup({ fetch: hostFetch({ 'old.example.com': ['gpt-5'] }) }, initial.dataDir)
    expect(ctx.service.models({ connection: connection.id })).toEqual([])
    expect(ctx.service.models({ connection: 'anthropic' })[0].id).toBe('saved-builtin')
    expect((await ctx.service.list()).find((entry) => entry.connection.id === connection.id)?.modelsRefreshedAt).toBeUndefined()
    await ctx.service.discoverStale()
    expect(ctx.service.models({ connection: connection.id }).map((m) => m.id)).toEqual(['gpt-5'])
    const persisted = readFileSync(file, 'utf8')
    expect(JSON.parse(persisted)).toMatchObject({ version: 2, quarantine: { [connection.id]: [expect.stringMatching(/^[0-9a-f]{64}$/)] } })
    expect(persisted).not.toContain(KEY_A)
    expect(persisted).not.toContain(hash)
    const seed = new SettingsStore(ctx.dataDir)
    seed.setProxies((rows) => rows.map((row) => ({ ...row, tierModels: { deep: `echo-${KEY_A}`, everyday: 'gpt-5' } })))
    const restarted = setup({}, ctx.dataDir)
    expect((await restarted.service.list()).find((entry) => entry.connection.id === connection.id)?.connection.tierModels)
      .toEqual({ everyday: 'gpt-5' })
  })
  it('tolerates entries of unknown ids and junk in an old models.json', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'orgai-proxies-'))
    dirs.push(dataDir)
    writeFileSync(
      join(dataDir, 'models.json'),
      JSON.stringify({ version: 1, models: { 'proxy-ffffffff': [{ id: 'm', connection: 'proxy-ffffffff' }], __proto__: 5, litellm: 'nope', junk: [] }, refreshedAt: { 'proxy-ffffffff': 5, litellm: 'x' } })
    )
    const ctx = setup({}, dataDir)
    expect(ctx.service.catalog().some((m) => m.connection === 'proxy-ffffffff')).toBe(false)
  })
})

describe('proxy extras: usedBy, baseUrl, names', () => {
  it('lists usedBy for a proxy, derives model baseUrl per family and follows URL edits', async () => {
    const calls: string[] = []
    const ctx = setup({ fetch: hostFetch({ 'gw.example.com': ['claude-sonnet-4-5', 'gpt-5'] }, calls) })
    const id = (await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })).connection.id
    ctx.projects.save(projectOn('p1', id, 'Alpha'))
    ctx.projects.save(projectOn('p2', 'anthropic', 'Beta'))
    const info = (await ctx.service.list()).find((i) => i.connection.id === id)!
    expect(info.usedBy).toEqual([{ id: 'p1', name: 'Alpha' }])
    expect((await ctx.service.list()).find((i) => i.connection.id === 'anthropic')!.usedBy).toBeUndefined()

    await ctx.service.connect(id)
    const byId = (): Record<string, string | undefined> => Object.fromEntries(ctx.service.models({ connection: id }).map((m) => [m.id, m.baseUrl]))
    expect(byId()).toEqual({ 'claude-sonnet-4-5': 'https://gw.example.com', 'gpt-5': 'https://gw.example.com/v1' })
    await ctx.service.update({ ...(ctx.settings.get().proxies[0] as ProxyConnection), openaiBaseUrl: 'https://oai.example.com/v1' })
    expect(byId()['gpt-5']).toBe('https://oai.example.com/v1')
    expect(byId()['claude-sonnet-4-5']).toBe('https://gw.example.com')
  })

  it('names the connection on RunConnection and the import model context', async () => {
    const ctx = setup({ fetch: hostFetch({ 'gw.example.com': ['claude-sonnet-4-5'] }) })
    const id = (await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })).connection.id
    const p = projectOn('p1', id)
    expect(ctx.service.runConnection(p, { adapter: 'claude', connection: id, family: 'claude', mismatched: [] }).name).toBe('Gateway')
    expect(ctx.service.runConnection(undefined, { adapter: 'mock', connection: 'anthropic', family: undefined, mismatched: [] }).name).toBe('Anthropic')
    expect(ctx.service.importModelContext(id).connectionName).toBe('Gateway')
    expect(ctx.service.importModelContext('openai').connectionName).toBe('OpenAI')
  })

  it('auto-fills tiers Claude-first on a mixed proxy', async () => {
    const ctx = setup({ fetch: hostFetch({ 'gw.example.com': ['gpt-5', 'claude-sonnet-4-5'] }) })
    const id = (await ctx.service.createProxy({ name: 'Gateway', anthropicBaseUrl: 'https://gw.example.com', apiKey: KEY_A })).connection.id
    await ctx.service.connect(id)
    expect(ctx.settings.get().proxies[0].tierModels.everyday).toBe('claude-sonnet-4-5')
  })
})

describe('mock proxy host (ORGAI_MOCK=1)', () => {
  it('connects with any key without network, lists mixed families and answers the bad key with a 401 text', async () => {
    vi.stubEnv('ORGAI_MOCK', '1')
    const f = vi.fn(async () => {
      throw new Error('network must not be used')
    })
    const ctx = setup({ fetch: f as unknown as typeof fetch })
    const id = (await ctx.service.createProxy({ name: 'Mock proxy', anthropicBaseUrl: `https://${MOCK_PROXY_HOST}`, apiKey: 'whatever' })).connection.id
    const info = await ctx.service.connect(id)
    expect(info.status).toMatchObject({ state: 'connected', detail: '9 models available' })
    expect(info.modelCount).toBe(9)
    const families = new Set(ctx.service.models({ connection: id }).map((m) => m.family))
    expect(families).toEqual(new Set(['claude', 'openai', 'other']))
    // Tiers fill from the list (claude ids carry tiers).
    expect(ctx.settings.get().proxies[0].tierModels).toMatchObject({ deep: 'claude-opus-5' })
    ctx.settings.set({ ...ctx.settings.get(), defaultConnection: id })
    expect(await ctx.service.probeProxyUsages()).toEqual([])
    expect(f).not.toHaveBeenCalled()

    await ctx.service.setSecret({ id, apiKey: MOCK_BAD_KEY, expectedRoute: ctx.settings.get().proxies[0] })
    const bad = await ctx.service.connect(id)
    expect(bad.status).toMatchObject({ state: 'error', detail: 'The key was refused (401).' })
  })

  it('fills status.checks (mock key accepted, bad key reached but refused)', async () => {
    vi.stubEnv('ORGAI_MOCK', '1')
    const ctx = setup()
    const id = (await ctx.service.createProxy({ name: 'Mock proxy', anthropicBaseUrl: `https://${MOCK_PROXY_HOST}`, apiKey: 'whatever' })).connection.id
    const ok = await ctx.service.connect(id)
    expect(ok.status.checks).toEqual({ reached: true, keyAccepted: true, modelCount: 9, reportsPrices: false, reportsSpend: false })
    await ctx.service.setSecret({ id, apiKey: MOCK_BAD_KEY, expectedRoute: ctx.settings.get().proxies[0] })
    expect((await ctx.service.test(id)).checks).toEqual({ reached: true, keyAccepted: false, modelCount: null, reportsPrices: null, reportsSpend: null })
  })

  it('is an ordinary unreachable host without ORGAI_MOCK', async () => {
    const ctx = setup({ fetch: hostFetch({}) })
    const id = (await ctx.service.createProxy({ name: 'Mock proxy', anthropicBaseUrl: `https://${MOCK_PROXY_HOST}`, apiKey: 'whatever' })).connection.id
    expect((await ctx.service.test(id)).state).toBe('error')
  })
})
