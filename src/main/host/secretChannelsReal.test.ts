/**
 * Wave 7 integration: the secret-vault wiring against the REAL SecretStore (secretChannels.test.ts keeps the fake
 * FixtureVaultStore, which can log every call; this file proves the same contract holds when nothing is faked in the
 * vault path). openSecretStore opens a real vault through the real key-file custodian (a file in a temp folder outside
 * the data folder; the OS schemes would write real keychain items, which no test may do), bootOrgAIHost serves it as an
 * inproc host, and HostDispatcher.invokeRpc runs the registry's storesSecret predicates and prepareWrite:
 *
 * - a call that stores a value creates the vault (vault.json, key file) before the value is stored, and the value reads back;
 * - a clear, and a call that stores nothing, never creates a vault or a key file;
 * - an OAuth commit prepares itself (writer);
 * - the store refuses resetVault while a sign-in or a token refresh is in flight (the dispatcher installed the hook).
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { privateTempDir } from '../testSupport/privateTempDir'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionInfo, DaemonInfo, HostScope, Project, ProxyConnection } from '../../shared/types'
import { LITELLM_KEY, mcpLibrarySecretKey, mcpSecretKey, openSecretStore, type SecretStore } from '../store/secrets'
import { SettingsStore } from '../store/settings'
import { noCipher } from '../store/vaultTesting'
import { VAULT_KEY_FILE_ENV, VAULT_MESSAGES } from '../store/vaultTypes'

vi.mock('electron', () => {
  throw new Error('electron must not be imported by the host bootstrap')
})

const { bootOrgAIHost } = await import('./bootstrap')
type OrgAIHost = import('./bootstrap').OrgAIHost

const ALL: readonly HostScope[] = ['read', 'operate', 'decide', 'configure']
const CTX = { surface: 'inproc' as const, grantedScopes: ALL }
const info: DaemonInfo = { hostInstanceId: 'abcdef012345', pid: 4242, endpoint: '/tmp/x.sock', state: 'starting', startedAt: 1_700_000_000_000, hostKind: 'inproc' }

let root: string
let keyDir: string
let keyFile: string
let dataDir: string
let host: OrgAIHost
let secrets: SecretStore
let project: Project

const rpc = <T = unknown>(channel: string, ...params: unknown[]): Promise<T> => host.dispatcher.invokeRpc(channel, params, CTX) as Promise<T>
const vaultExists = (): boolean => existsSync(join(dataDir, 'vault.json'))

beforeEach(async () => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'secret-real-')))
  keyDir = privateTempDir('secret-real-key-')
  chmodSync(keyDir, 0o700)
  keyFile = join(keyDir, 'vault.key')
  dataDir = join(root, 'data')
  mkdirSync(dataDir, { recursive: true })
  mkdirSync(join(root, 'project'), { recursive: true })
  // Seed the migrated proxy and a pre-filter catalog before the host reads either store.
  new SettingsStore(dataDir).setProxies([{ id: 'litellm', name: 'LiteLLM', kind: 'litellm', anthropicBaseUrl: 'http://localhost:4000/', enabled: true, hasApiKey: false, tierModels: {} }])
  writeFileSync(join(dataDir, 'models.json'), JSON.stringify({ version: 1, models: {
    litellm: [{ id: 'raw-fake-old-key', label: 'Old proxy model', connection: 'litellm' }]
  } }))
  await bootRealHost()
  project = await rpc<Project>('projects:create', { name: 'Real', path: join(root, 'project'), brief: '', mock: true })
  await seedMcp()
})

async function bootRealHost(): Promise<void> {
  secrets = await openSecretStore({
    product: 'desktop',
    dataDir,
    userDataDir: root,
    hostKind: 'inproc',
    cipher: noCipher,
    env: { [VAULT_KEY_FILE_ENV]: keyFile },
    log: () => undefined,
    retryMs: 0
  })
  host = bootOrgAIHost({
    env: { userDataDir: root, logsDir: join(root, 'logs'), appVersion: '9.9.9-test', isPackaged: false },
    dataDir,
    hostKind: 'inproc',
    ownership: { info, markReady: () => true, markDraining: () => true, release: () => {} },
    safeStorage: noCipher,
    secretStore: secrets,
    openExternal: () => {},
    mock: true,
    startBackground: false,
    housekeeping: { sweepStaleSkillDirs: () => {} },
    processEnv: {},
    homeDir: join(root, 'home')
  })
}

async function seedMcp(): Promise<void> {
  const server = { id: 'mcp-a', name: 'srv-a', transport: 'stdio', command: 'npx', args: ['-y', 'srv-a@1.0.0'], secretEnv: ['A_TOKEN'], enabled: true, source: 'user', addedAt: '' }
  await rpc('mcp:upsert', { projectId: project.id, spec: server })
  await rpc('mcpLibrary:upsert', { id: 'mcpl_one', name: 'lib-one', transport: 'stdio', command: 'npx', args: ['-y', 'lib-one@1.0.0'], secretEnv: ['LIB_ONE'], source: 'user', addedAt: '' })
}

afterEach(async () => {
  await host?.runs.stopAll({ reason: 'quit' }).catch(() => {})
  host?.dispose()
  rmSync(root, { recursive: true, force: true })
  rmSync(keyDir, { recursive: true, force: true })
})

describe('invokeRpc and the storesSecret predicates over the real SecretStore', () => {
  it('models:list withholds a legacy proxy catalog before the first discovery', async () => {
    await expect(rpc('models:list', { connection: 'litellm' })).resolves.toEqual([])
  })

  it.each(['startup', 'key restore'])('projects and settings IPC hide confirmed legacy credential IDs after %s', async (when) => {
    const key = 'fake-old-key'
    const model = `raw-${key}`
    const proxy = host.settings.get().proxies[0]
    if (when === 'startup') await rpc('connections:setSecret', { id: proxy.id, apiKey: key, expectedRoute: proxy })
    host.settings.setProxies((rows) => rows.map((row) => ({ ...row, tierModels: { deep: model, everyday: 'gpt-5' } })))
    await rpc('projects:save', { ...project, provider: { ...project.provider, connection: proxy.id }, roles: project.roles.map((role, index) => ({
      ...role, model: index === 0 ? model : 'gpt-5'
    })) })
    const paths = ['projects.json', 'settings.json'].map((name) => join(dataDir, name))
    const before = paths.map((path) => readFileSync(path, 'utf8'))
    expect(before.every((text) => text.includes(model))).toBe(true)
    host.dispose()
    await bootRealHost()
    expect(paths.map((path) => readFileSync(path, 'utf8'))).toEqual(before)
    if (when === 'key restore') {
      const info = await rpc<ConnectionInfo>('connections:setSecret', { id: proxy.id, apiKey: key, expectedRoute: proxy })
      expect(info.connection.tierModels).toEqual({ everyday: 'gpt-5' })
    }

    const settings = await rpc<{ proxies: ProxyConnection[] }>('settings:get')
    expect(settings.proxies[0].tierModels).toEqual({ everyday: 'gpt-5' })
    const connections = await rpc<ConnectionInfo[]>('connections:list')
    expect(connections.find((row) => row.connection.id === proxy.id)?.connection.tierModels).toEqual({ everyday: 'gpt-5' })
    const fetched = await rpc<Project>('projects:get', project.id)
    expect(fetched.roles[0].model).toBe('inherit')
    expect(fetched.roles[1].model).toBe('gpt-5')
    expect(JSON.stringify(await rpc('projects:list'))).not.toContain(model)
    expect(readFileSync(paths[0], 'utf8')).toBe(before[0])
    expect(JSON.parse(readFileSync(paths[1], 'utf8')).settings.proxies[0].tierModels)
      .toEqual(JSON.parse(before[1]).settings.proxies[0].tierModels)
  })

  it('nothing stored so far: no vault, no key file', () => {
    expect(secrets.state()).toBe('absent')
    expect(vaultExists()).toBe(false)
    expect(existsSync(keyFile)).toBe(false)
  })

  it('connections:setSecret with a value prepares (creates the vault and key file) and the value reads back', async () => {
    await rpc('connections:setSecret', { id: 'litellm', apiKey: 'sk-real', expectedRoute: host.settings.get().proxies[0] })
    expect(secrets.state()).toBe('open')
    expect(vaultExists()).toBe(true)
    expect(existsSync(keyFile)).toBe(true)
    expect(secrets.get(LITELLM_KEY)).toBe('sk-real')
  })

  it('guards a whole-record proxy route edit at IPC and keeps the newer key on stale tier or address edits', async () => {
    const old = host.settings.get().proxies[0]
    await rpc('connections:setSecret', { id: old.id, apiKey: 'sk-old', expectedRoute: old })
    const proposed = { ...old, anthropicBaseUrl: 'https://new-proxy.example.com' }
    await expect(rpc('connections:update', proposed)).rejects.toThrow('Reload the connection')
    await expect(rpc('connections:update', { ...proposed, expectedRoute: { ...old, modelsUrl: null } }))
      .rejects.toThrow('Reload the proxy settings')
    expect(secrets.get(LITELLM_KEY)).toBe('sk-old')
    const { connection } = await rpc<ConnectionInfo>('connections:update', { ...proposed, expectedRoute: { ...old, modelsUrl: '' } })
    const updated = connection as ProxyConnection
    expect(updated.anthropicBaseUrl).toBe(proposed.anthropicBaseUrl)
    expect(updated).not.toHaveProperty('expectedRoute')
    expect(host.settings.get().proxies[0]).not.toHaveProperty('expectedRoute')
    expect(secrets.get(LITELLM_KEY)).toBeUndefined()
    await rpc('connections:setSecret', { id: old.id, apiKey: 'sk-new', expectedRoute: updated })
    await rpc('connections:update', { ...updated, tierModels: { everyday: 'new-model' } })
    await expect(rpc('connections:update', { ...old, tierModels: { deep: 'stale-model' } })).rejects.toThrow('Reload the connection')
    await expect(rpc('connections:update', { ...updated, expectedRoute: old })).rejects.toThrow('Reload the connection')
    expect(host.settings.get().proxies[0]).toMatchObject({ anthropicBaseUrl: proposed.anthropicBaseUrl, tierModels: { everyday: 'new-model' } })
    expect(secrets.get(LITELLM_KEY)).toBe('sk-new')
  })

  it('a clear or a blank value on a host with no vault never creates one', async () => {
    await rpc('connections:setSecret', { id: 'litellm', apiKey: null })
    await rpc('connections:setSecret', { id: 'litellm', apiKey: '  ' })
    await rpc('mcp:setSecret', { projectId: project.id, serverId: 'mcp-a', kind: 'env', name: 'A_TOKEN', value: null })
    await rpc('mcpLibrary:setSecret', { libraryId: 'mcpl_one', kind: 'env', name: 'LIB_ONE', value: null })
    expect(secrets.state()).toBe('absent')
    expect(vaultExists()).toBe(false)
    expect(existsSync(keyFile)).toBe(false)
  })

  it('mcp:setSecret, mcpLibrary:setSecret and connectors:setToken store through the prepared vault', async () => {
    await rpc('mcp:setSecret', { projectId: project.id, serverId: 'mcp-a', kind: 'env', name: 'A_TOKEN', value: 'a-real' })
    expect(secrets.state()).toBe('open')
    await rpc('mcpLibrary:setSecret', { libraryId: 'mcpl_one', kind: 'env', name: 'LIB_ONE', value: 'l-real' })
    expect(secrets.get(mcpSecretKey(project.id, 'mcp-a', 'env', 'A_TOKEN'))).toBe('a-real')
    expect(secrets.get(mcpLibrarySecretKey('mcpl_one', 'env', 'LIB_ONE'))).toBe('l-real')
    await rpc('connectors:add', { connectorId: 'zapier' })
    await rpc('connectors:setToken', { connectorId: 'zapier', token: 'zap-real' })
    expect(secrets.keys('mcplib:').length).toBeGreaterThanOrEqual(2)
  })

  it('a value stored by one host is read by the next host that opens the same folder', async () => {
    await rpc('connections:setSecret', { id: 'litellm', apiKey: 'sk-persist', expectedRoute: host.settings.get().proxies[0] })
    const next = await openSecretStore({ dataDir, userDataDir: root, hostKind: 'inproc', product: 'desktop', cipher: noCipher, env: { [VAULT_KEY_FILE_ENV]: keyFile }, log: () => undefined, retryMs: 0 })
    expect(next.state()).toBe('open')
    expect(next.get(LITELLM_KEY)).toBe('sk-persist')
    next.dispose()
  })

  it('the mock OAuth commit prepares by itself (writer) and secure storage holds the tokens', async () => {
    await rpc('connectors:add', { connectorId: 'notion' })
    const entry = (await rpc<{ entry: { id: string; connectorId?: string } }[]>('mcpLibrary:list')).find((l) => l.entry.connectorId === 'notion')!
    expect(secrets.state()).toBe('absent')
    await rpc('mcp:authorize', { libraryId: entry.entry.id })
    expect(secrets.state()).toBe('open')
    expect(secrets.keys('mcplib:').some((k) => k.includes(':oauth:'))).toBe(true)
  })

  it('resetVault is refused while a sign-in or a token refresh is in flight, and works once they end', async () => {
    await rpc('connections:setSecret', { id: 'litellm', apiKey: 'sk-reset', expectedRoute: host.settings.get().proxies[0] })
    const mcp = host.services.mcp as unknown as { activeAuthorizationCount: () => number; refreshingCount: () => number }
    const a = vi.spyOn(mcp, 'activeAuthorizationCount').mockReturnValue(1)
    await expect(secrets.resetVault({ confirm: true })).rejects.toThrow(VAULT_MESSAGES.resetBusy)
    a.mockReturnValue(0)
    const r = vi.spyOn(mcp, 'refreshingCount').mockReturnValue(2)
    await expect(secrets.resetVault({ confirm: true })).rejects.toThrow(VAULT_MESSAGES.resetBusy)
    r.mockReturnValue(0)
    expect(vaultExists()).toBe(true)
    await expect(secrets.resetVault({ confirm: true })).resolves.toMatchObject({ movedTo: expect.stringContaining('vault.json.reset-') })
    expect(secrets.state()).toBe('absent')
  })
})
