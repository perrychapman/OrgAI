import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectorDef, McpAuthorizeUrlUpdate, McpDeviceSignInUpdate, McpLibraryInfo } from '@shared/types'
import { CONNECTORS, MOCK_GITHUB_DEVICE_CLIENT_ID, githubConnector } from '@shared/connectors'
import { ProjectStore } from '../store/projects'
import { McpLibraryStore } from '../store/mcpLibrary'
import { SecretStore, mcpLibraryOAuthKey } from '../store/secrets'
import { McpService, MOCK_DEVICE_USER_CODE, parseMockDeviceOutcomes } from './service'
import { MOCK_CONNECTOR_ACCOUNT, MOCK_CONNECTOR_TOKEN } from './connectors'
import { abortableSleep } from './deviceFlow'
import { log } from '../log'

// This file's own catalog instance gets GitHub with a (test) OrgAI client id, as it will once the owner registers it.
const CLIENT_ID = 'Ov23liTestClient'
const catalog = CONNECTORS as ConnectorDef[]
const ghIndex = catalog.findIndex((c) => c.id === 'github')
const realGitHub = catalog[ghIndex]

const cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(`enc:${s}`),
  decryptString: (b: Buffer) => b.toString().slice(4)
}
const NOW = Date.parse('2026-12-01T00:00:00.000Z')
const DEVICE_CODE = 'devcodeSECRET0123456789'
const USER_CODE = 'WDJB-MJHT'
const TOKEN = 'gho_SECRETaccess0123456789'

let dir: string
let projects: ProjectStore
let secrets: SecretStore
let library: McpLibraryStore
let libEvents: McpLibraryInfo[][]
let announced: McpAuthorizeUrlUpdate[]
const openExternal = vi.fn(async () => {})
const refreshTokens = vi.fn()
const runAuthorization = vi.fn()

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const CODE_OK = { device_code: DEVICE_CODE, user_code: USER_CODE, verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 }

/** A fake GitHub: the code answer, then the given poll answers in order (the last one repeats). */
function github(polls: unknown[]) {
  const calls: Array<{ url: string; form: Record<string, string> }> = []
  let i = 0
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const form = Object.fromEntries(new URLSearchParams(String(init?.body ?? '')))
    calls.push({ url: String(url), form })
    if (String(url).endsWith('/login/device/code')) return json(CODE_OK)
    const body = polls[Math.min(i++, polls.length - 1)]
    return json(body)
  })
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls }
}

/** A sleep that waits until aborted (a sign-in left pending). */
const blockingSleep = (_ms: number, signal: AbortSignal): Promise<void> => abortableSleep(600_000, signal)
const instantSleep = async (): Promise<void> => {}

function build(o: { fetch?: typeof globalThis.fetch; sleep?: (ms: number, s: AbortSignal) => Promise<void>; mock?: boolean; mockDeviceSignIn?: string } = {}): McpService {
  return new McpService({
    projects,
    secrets,
    library,
    now: () => NOW,
    fetch: o.fetch ?? ((async () => { throw new Error('network is off in tests') }) as unknown as typeof globalThis.fetch),
    openExternal,
    oauth: { runAuthorization, refreshTokens },
    onLibraryChanged: (e) => libEvents.push(e),
    onAuthorizeUrl: (u) => announced.push(u),
    sleep: o.sleep ?? instantSleep,
    ...(o.mock ? { mock: true } : {}),
    ...(o.mockDeviceSignIn ? { mockDeviceSignIn: o.mockDeviceSignIn } : {})
  })
}

function addGitHub(svc: McpService, variant = 'signin-readonly'): string {
  return svc.connectorsAdd({ connectorId: 'github', variant }).entry.id
}

/** Every file under the data folder, as text (to prove the user code and device code are never written). */
function dataText(): string {
  const out: string[] = []
  const walk = (d: string): void => {
    for (const n of readdirSync(d)) {
      const p = join(d, n)
      if (statSync(p).isDirectory()) walk(p)
      else out.push(readFileSync(p, 'utf8'))
    }
  }
  walk(join(dir, 'data'))
  return out.join('\n')
}

beforeEach(() => {
  catalog[ghIndex] = githubConnector(CLIENT_ID)
  dir = mkdtempSync(join(tmpdir(), 'orgai-device-'))
  projects = new ProjectStore(join(dir, 'data'))
  secrets = new SecretStore(join(dir, 'data'), cipher)
  library = new McpLibraryStore(join(dir, 'data'))
  libEvents = []
  announced = []
  openExternal.mockClear()
  refreshTokens.mockReset()
  runAuthorization.mockReset()
})
afterEach(() => {
  catalog[ghIndex] = realGitHub
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

describe('device sign-in through McpService.authorize', () => {
  it('desktop: the code goes to the calling window only, the token to the vault, the config says builtin', async () => {
    const gh = github([{ error: 'authorization_pending' }, { access_token: TOKEN, scope: 'repo,read:org,read:user' }])
    const svc = build({ fetch: gh.fetch })
    const id = addGitHub(svc)
    const updates: McpDeviceSignInUpdate[] = []
    const status = await svc.authorize({ libraryId: id }, { onDeviceCode: (u) => updates.push(u) })
    expect(status.state).toBe('authorized')
    expect(updates).toEqual([{ target: { libraryId: id }, userCode: USER_CODE, verificationUri: 'https://github.com/login/device', expiresAt: NOW + 900_000, openedBrowser: true, at: NOW }])
    expect(openExternal).toHaveBeenCalledWith('https://github.com/login/device')
    // Nothing on the CLI announcement path for a desktop sign-in.
    expect(announced).toEqual([])
    expect(secrets.get(mcpLibraryOAuthKey(id, 'accessToken'))).toBe(TOKEN)
    expect(secrets.get(mcpLibraryOAuthKey(id, 'refreshToken'))).toBeUndefined()
    expect(secrets.get(mcpLibraryOAuthKey(id, 'clientSecret'))).toBeUndefined()
    const entry = library.get(id)!
    expect(entry.oauth).toEqual({
      resource: 'https://api.githubcopilot.com/mcp/',
      authorizationServer: 'https://github.com/login/oauth',
      tokenEndpoint: 'https://github.com/login/oauth/access_token',
      scopes: ['repo', 'read:org', 'read:user'],
      clientId: CLIENT_ID,
      clientSource: 'builtin',
      authorizedAt: new Date(NOW).toISOString()
    })
    expect(entry.connectedAt).toBe(NOW)
    expect(svc.connectorsList().find((c) => c.connector.id === 'github')!.state).toBe('connected')
    // Only GitHub's two endpoints were called, with the built-in client id and no secret.
    expect(gh.calls.map((c) => c.url)).toEqual(['https://github.com/login/device/code', 'https://github.com/login/oauth/access_token', 'https://github.com/login/oauth/access_token'])
    expect(gh.calls[0].form).toEqual({ client_id: CLIENT_ID, scope: 'repo read:org read:user' })
    for (const c of gh.calls) expect(c.form.client_secret).toBeUndefined()
  })

  it('the user code and device code never reach the log, library broadcasts or stored files; the token only the vault', async () => {
    const spies = [vi.spyOn(log, 'warn'), vi.spyOn(log, 'info'), vi.spyOn(log, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'info')]
    openExternal.mockRejectedValueOnce(new Error('no browser'))
    const gh = github([{ access_token: TOKEN }])
    const svc = build({ fetch: gh.fetch })
    const id = addGitHub(svc)
    const updates: McpDeviceSignInUpdate[] = []
    expect((await svc.authorize({ libraryId: id }, { onDeviceCode: (u) => updates.push(u) })).state).toBe('authorized')
    expect(updates[0].openedBrowser).toBe(false)
    const logged = JSON.stringify(spies.map((s) => s.mock.calls))
    for (const secret of [USER_CODE, DEVICE_CODE, TOKEN]) {
      expect(logged).not.toContain(secret)
      expect(JSON.stringify(libEvents)).not.toContain(secret)
      expect(JSON.stringify(svc.libraryList())).not.toContain(secret)
      expect(JSON.stringify(svc.connectorsList())).not.toContain(secret)
    }
    // Stored files: the token only encrypted in the vault (the fake cipher prefixes "enc:"), the codes nowhere.
    const text = dataText()
    expect(text).not.toContain(USER_CODE)
    expect(text).not.toContain(DEVICE_CODE)
    expect(library.get(id)!.oauth).not.toHaveProperty('account')
  })

  it('refuses a caller that cannot show the code (no window, no terminal announcement), before any request', async () => {
    const gh = github([{ access_token: TOKEN }])
    const svc = build({ fetch: gh.fetch })
    const id = addGitHub(svc)
    const plain = await svc.authorize({ libraryId: id })
    expect(plain).toMatchObject({ state: 'error', errorCode: 'surfaceRefused' })
    expect(plain.error).toBe('Sign in to GitHub from the OrgAI window or with orgai mcp auth in a terminal.')
    // A terminal client must also have asked for the announcement.
    expect((await svc.authorize({ libraryId: id }, { announceDevice: true })).errorCode).toBe('surfaceRefused')
    expect(gh.calls).toEqual([])
    expect(secrets.get(mcpLibraryOAuthKey(id, 'accessToken'))).toBeUndefined()
  })

  it('a terminal call with announceUrl gets the code as the mcp.authorize announcement, browser left to the flag', async () => {
    const gh = github([{ access_token: TOKEN }])
    const svc = build({ fetch: gh.fetch })
    const id = addGitHub(svc)
    const status = await svc.authorize({ libraryId: id, announceUrl: true, openBrowser: false }, { announceDevice: true })
    expect(status.state).toBe('authorized')
    expect(openExternal).not.toHaveBeenCalled()
    expect(announced).toEqual([{ target: { libraryId: id }, url: 'https://github.com/login/device', openedBrowser: false, at: NOW, device: { userCode: USER_CODE, expiresAt: NOW + 900_000 } }])
  })

  it('refuses an entered client id or secret', async () => {
    const svc = build({ fetch: github([]).fetch })
    const id = addGitHub(svc)
    const s = await svc.authorize({ libraryId: id, clientId: 'mine' }, { onDeviceCode: () => {} })
    expect(s.state).toBe('error')
    expect(s.error).toMatch(/no client id or secret is needed/)
    expect(library.get(id)!.oauth?.clientId).toBeUndefined()
  })

  it('declined, expired and flow-disabled end as errors with their codes and are remembered', async () => {
    for (const [poll, code] of [
      [{ error: 'access_denied' }, 'declined'],
      [{ error: 'expired_token' }, 'expired'],
      [{ error: 'device_flow_disabled' }, 'deviceFlowDisabled'],
      [{ error: 'incorrect_client_credentials' }, 'badClientId']
    ] as const) {
      const svc = build({ fetch: github([poll]).fetch })
      const id = addGitHub(svc, 'signin-full')
      const s = await svc.authorize({ libraryId: id }, { onDeviceCode: () => {} })
      expect(s, code).toMatchObject({ state: 'error', errorCode: code })
      expect(svc.authStatus({ libraryId: id }).state).toBe('error')
      expect(secrets.get(mcpLibraryOAuthKey(id, 'accessToken'))).toBeUndefined()
      library.remove(id)
    }
  })

  it('cancel, a newer sign-in for the same server, and quitting each stop a pending sign-in', async () => {
    const gh = github([{ error: 'authorization_pending' }])
    const svc = build({ fetch: gh.fetch, sleep: blockingSleep })
    const id = addGitHub(svc)
    const shown: McpDeviceSignInUpdate[] = []
    const sink = { onDeviceCode: (u: McpDeviceSignInUpdate) => shown.push(u) }

    const a = svc.authorize({ libraryId: id }, sink)
    await vi.waitFor(() => expect(shown).toHaveLength(1))
    svc.cancelAuthorize({ libraryId: id })
    expect(await a).toEqual({ state: 'error', error: 'Sign-in was cancelled.', errorCode: 'cancelled' })
    // A cancel is not remembered as a failure.
    expect(svc.authStatus({ libraryId: id }).state).not.toBe('error')

    const b = svc.authorize({ libraryId: id }, sink)
    await vi.waitFor(() => expect(shown).toHaveLength(2))
    const c = svc.authorize({ libraryId: id }, sink)
    expect(await b).toMatchObject({ state: 'error', errorCode: 'superseded', error: 'Sign-in was cancelled: another sign-in started.' })
    await vi.waitFor(() => expect(shown).toHaveLength(3))
    expect(svc.activeAuthorizationCount()).toBe(1)
    svc.dispose()
    expect(await c).toMatchObject({ state: 'error', errorCode: 'cancelled' })
    expect(svc.activeAuthorizationCount()).toBe(0)
    expect(secrets.get(mcpLibraryOAuthKey(id, 'accessToken'))).toBeUndefined()
  })

  it('a window that is gone when the code arrives stops the sign-in', async () => {
    const gh = github([{ access_token: TOKEN }])
    const svc = build({ fetch: gh.fetch })
    const id = addGitHub(svc)
    const s = await svc.authorize({ libraryId: id }, { onDeviceCode: () => { throw new Error('window gone') } })
    expect(s).toMatchObject({ state: 'error', errorCode: 'cancelled' })
    expect(gh.calls).toHaveLength(1)
  })

  it('a verification page off github.com is never shown or opened', async () => {
    const fetch = vi.fn(async () => json({ ...CODE_OK, verification_uri: 'https://github.evil.example/login/device' })) as unknown as typeof globalThis.fetch
    const svc = build({ fetch })
    const id = addGitHub(svc)
    const shown: McpDeviceSignInUpdate[] = []
    const s = await svc.authorize({ libraryId: id }, { onDeviceCode: (u) => shown.push(u) })
    expect(s.errorCode).toBe('badVerificationHost')
    expect(shown).toEqual([])
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('the e2e stand-in client id is refused outside mock mode without a request', async () => {
    catalog[ghIndex] = githubConnector(MOCK_GITHUB_DEVICE_CLIENT_ID)
    const gh = github([{ access_token: TOKEN }])
    const svc = build({ fetch: gh.fetch })
    const id = addGitHub(svc)
    expect((await svc.authorize({ libraryId: id }, { onDeviceCode: () => {} })).errorCode).toBe('badClientId')
    expect(gh.calls).toEqual([])
  })

  it('mock service with the real client id in the catalog and no outcome variable: success, no request, no browser', async () => {
    const gh = github([{ access_token: TOKEN }])
    const svc = build({ fetch: gh.fetch, mock: true })
    const id = addGitHub(svc)
    const shown: McpDeviceSignInUpdate[] = []
    const s = await svc.authorize({ libraryId: id }, { onDeviceCode: (u) => shown.push(u) })
    expect(s.state).toBe('authorized')
    expect(gh.fetch).not.toHaveBeenCalled()
    expect(gh.calls).toEqual([])
    expect(openExternal).not.toHaveBeenCalled()
    expect(shown).toHaveLength(1)
    expect(shown[0].userCode).toBe(MOCK_DEVICE_USER_CODE)
    expect(secrets.get(mcpLibraryOAuthKey(id, 'accessToken'))).toBe(MOCK_CONNECTOR_TOKEN)
  })

  it('sign-out forgets the token and disconnects, like the other OAuth entries; sign-in again works', async () => {
    const svc = build({ fetch: github([{ access_token: TOKEN }]).fetch })
    const id = addGitHub(svc)
    await svc.authorize({ libraryId: id }, { onDeviceCode: () => {} })
    const out = svc.revokeAuth({ libraryId: id })
    expect(out.state).toBe('notAuthorized')
    expect(secrets.get(mcpLibraryOAuthKey(id, 'accessToken'))).toBeUndefined()
    expect(library.get(id)!.connectedAt).toBeUndefined()
    expect(library.get(id)!.oauth).toMatchObject({ clientSource: 'builtin', clientId: CLIENT_ID })
    expect(svc.connectorsList().find((c) => c.connector.id === 'github')!.state).toBe('needsSetup')
    expect((await svc.authorize({ libraryId: id }, { onDeviceCode: () => {} })).state).toBe('authorized')
  })

  it('refresh: only with a refresh token, and never with a stale client secret', async () => {
    const svc = build({ fetch: github([{ access_token: TOKEN, refresh_token: 'ghr_refresh', expires_in: 60 }]).fetch })
    const id = addGitHub(svc)
    await svc.authorize({ libraryId: id }, { onDeviceCode: () => {} })
    expect(library.get(id)!.oauth!.expiresAt).toBe(new Date(NOW + 60_000).toISOString())
    secrets.set(mcpLibraryOAuthKey(id, 'clientSecret'), 'stale-secret')
    refreshTokens.mockResolvedValue({ accessToken: 'gho_new', refreshToken: 'ghr_new', expiresAt: new Date(NOW + 28_800_000).toISOString() })
    await svc.refreshIfNeeded({ libraryId: id })
    expect(refreshTokens).toHaveBeenCalledTimes(1)
    const [cfg, p] = refreshTokens.mock.calls[0]
    expect(cfg).toMatchObject({ clientId: CLIENT_ID, tokenEndpoint: 'https://github.com/login/oauth/access_token' })
    expect(p).toEqual({ refreshToken: 'ghr_refresh', sendResource: false })
    expect(secrets.get(mcpLibraryOAuthKey(id, 'accessToken'))).toBe('gho_new')

    // An OAuth App token: no refresh token, no expiry; nothing to refresh, it stays authorized.
    const svc2 = build({ fetch: github([{ access_token: TOKEN }]).fetch })
    library.remove(id)
    const id2 = addGitHub(svc2)
    await svc2.authorize({ libraryId: id2 }, { onDeviceCode: () => {} })
    refreshTokens.mockClear()
    await svc2.refreshIfNeeded({ libraryId: id2 })
    expect(refreshTokens).not.toHaveBeenCalled()
    expect(svc2.authStatus({ libraryId: id2 }).state).toBe('authorized')
  })

  it('a 403 from the server after a built-in sign-in names the organisation approval; a 401 asks to sign in again', async () => {
    let mcpStatus = 403
    const gh = github([{ access_token: TOKEN }])
    const fetch = (async (url: string | URL | Request, init?: RequestInit) =>
      String(url).startsWith('https://api.githubcopilot.com/') ? new Response('Forbidden', { status: mcpStatus }) : gh.fetch(url, init)) as typeof globalThis.fetch
    const svc = build({ fetch })
    const id = addGitHub(svc)
    await svc.authorize({ libraryId: id }, { onDeviceCode: () => {} })
    const refused = await svc.libraryTest({ libraryId: id })
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/HTTP 403/)
    expect(refused.error).toContain('/settings/oauth_application_policy')
    mcpStatus = 401
    const expired = await svc.libraryTest({ libraryId: id })
    expect(expired).toMatchObject({ ok: false, needsAuthorization: true })
    expect(expired.error).toMatch(/Authorize/)
  })

  it('the browser flow never reuses the built-in client id', async () => {
    const svc = build({ fetch: github([{ access_token: TOKEN }]).fetch })
    const id = addGitHub(svc)
    await svc.authorize({ libraryId: id }, { onDeviceCode: () => {} })
    expect(svc.authorizeTargetKind({ libraryId: id })).toBe('oauthDevice')
  })
})

describe('device sign-in review fixes (Low findings)', () => {
  it('L3: a window that goes away after the code is shown cancels the pending sign-in; the watch is removed when it settles', async () => {
    const gh = github([{ error: 'authorization_pending' }])
    const svc = build({ fetch: gh.fetch, sleep: blockingSleep })
    const id = addGitHub(svc)
    const shown: McpDeviceSignInUpdate[] = []
    let gone: (() => void) | undefined
    const unwatch = vi.fn()
    const p = svc.authorize({ libraryId: id }, { onDeviceCode: (u) => shown.push(u), watchSink: (cancel) => ((gone = cancel), unwatch) })
    await vi.waitFor(() => expect(shown).toHaveLength(1))
    gone!()
    expect(await p).toMatchObject({ state: 'error', errorCode: 'cancelled' })
    expect(unwatch).toHaveBeenCalledTimes(1)
    expect(secrets.get(mcpLibraryOAuthKey(id, 'accessToken'))).toBeUndefined()
    // A sign-in that finishes also removes its watch.
    const ok = build({ fetch: github([{ access_token: TOKEN }]).fetch })
    const id2 = addGitHub(ok, 'signin-full')
    const unwatch2 = vi.fn()
    expect((await ok.authorize({ libraryId: id2 }, { onDeviceCode: () => {}, watchSink: () => unwatch2 })).state).toBe('authorized')
    expect(unwatch2).toHaveBeenCalledTimes(1)
  })

  it('L5: a refused call (no surface, or a client id entered) leaves the pending sign-in running and stores no error', async () => {
    const svc = build({ fetch: github([{ error: 'authorization_pending' }]).fetch, sleep: blockingSleep })
    const id = addGitHub(svc)
    const shown: McpDeviceSignInUpdate[] = []
    const pending = svc.authorize({ libraryId: id }, { onDeviceCode: (u) => shown.push(u) })
    await vi.waitFor(() => expect(shown).toHaveLength(1))
    expect(await svc.authorize({ libraryId: id })).toMatchObject({ state: 'error', errorCode: 'surfaceRefused' })
    expect(await svc.authorize({ libraryId: id, clientId: 'mine' }, { onDeviceCode: () => {} })).toMatchObject({ state: 'error' })
    expect(svc.activeAuthorizationCount()).toBe(1)
    expect(svc.authStatus({ libraryId: id }).state).not.toBe('error')
    svc.cancelAuthorize({ libraryId: id })
    expect(await pending).toMatchObject({ errorCode: 'cancelled' })
  })

  it('L4: an entry naming a variant the catalog no longer offers is not read as the default, gets no token, and can be removed', async () => {
    const svc = build({ fetch: github([{ access_token: TOKEN }]).fetch })
    const id = addGitHub(svc, 'signin-full')
    await svc.authorize({ libraryId: id }, { onDeviceCode: () => {} })
    const pidv = projects.create({ name: 'p', path: join(dir, 'repo'), brief: '' }).id
    svc.linkLibrary({ projectId: pidv, libraryId: id })
    const link = (): NonNullable<ReturnType<typeof projects.get>>['mcpServers'] => projects.get(pidv)!.mcpServers
    expect(svc.resolve(pidv, link()![0]).headers.Authorization).toBe(`Bearer ${TOKEN}`)
    // The client id is no longer configured: the sign-in variants are gone from the catalog.
    catalog[ghIndex] = githubConnector('')
    const info = svc.connectorsList().find((c) => c.connector.id === 'github')!
    expect(info.variant).toBe('signin-full')
    expect(svc.authorizeTargetKind({ libraryId: id })).toBe('oauth')
    expect(svc.resolve(pidv, link()![0]).headers.Authorization).toBeUndefined()
    expect(() => svc.libraryRemove({ libraryId: id })).not.toThrow()
    expect(library.get(id)).toBeUndefined()
  })

  it('L2: a device path failure that is not a DeviceFlowError shows the fixed sentence, never raw text', async () => {
    const svc = build({ fetch: github([{ access_token: TOKEN }]).fetch })
    const id = addGitHub(svc)
    const s = await svc.authorize({ libraryId: id }, { onDeviceCode: () => {}, watchSink: () => { throw new RangeError('Invalid time value') } })
    // The watch hook failing cancels the sign-in with its fixed sentence.
    expect(s.error).not.toMatch(/Invalid time value/)
    const bad = build({ fetch: (async () => { throw new TypeError('raw secret text') }) as unknown as typeof globalThis.fetch })
    const id2 = addGitHub(bad, 'signin-full')
    const t = await bad.authorize({ libraryId: id2 }, { onDeviceCode: () => {} })
    expect(t.error).not.toMatch(/raw secret text/)
  })
})

describe('device sign-in under ORGAI_MOCK=1', () => {
  it('parses the outcome list', () => {
    expect(parseMockDeviceOutcomes(undefined)).toEqual([])
    expect(parseMockDeviceOutcomes('1')).toEqual(['success'])
    expect(parseMockDeviceOutcomes(' Declined , expired,pending,disabled,badclient,network,success ')).toEqual(['declined', 'expired', 'pending', 'disabled', 'badclient', 'network', 'success'])
  })

  it('runs the outcomes in order without network, the last one repeating', async () => {
    const fetch = vi.fn(async () => { throw new Error('no network in mock') }) as unknown as typeof globalThis.fetch
    const svc = build({ fetch, mock: true, mockDeviceSignIn: 'declined,expired,success' })
    const id = addGitHub(svc)
    const shown: McpDeviceSignInUpdate[] = []
    const sink = { onDeviceCode: (u: McpDeviceSignInUpdate) => shown.push(u) }
    expect((await svc.authorize({ libraryId: id }, sink)).errorCode).toBe('declined')
    expect((await svc.authorize({ libraryId: id }, sink)).errorCode).toBe('expired')
    const ok = await svc.authorize({ libraryId: id }, sink)
    expect(ok).toMatchObject({ state: 'authorized', account: MOCK_CONNECTOR_ACCOUNT })
    expect(secrets.get(mcpLibraryOAuthKey(id, 'accessToken'))).toBe(MOCK_CONNECTOR_TOKEN)
    expect(shown.map((u) => [u.userCode, u.verificationUri, u.openedBrowser])).toEqual([
      [MOCK_DEVICE_USER_CODE, 'https://github.com/login/device', false],
      [MOCK_DEVICE_USER_CODE, 'https://github.com/login/device', false],
      [MOCK_DEVICE_USER_CODE, 'https://github.com/login/device', false]
    ])
    expect(shown[1].expiresAt).toBeLessThan(shown[0].expiresAt)
    expect(fetch).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it("'pending' waits until cancelled; no outcome list means success; the surface rule still applies", async () => {
    const pending = build({ mock: true, mockDeviceSignIn: 'pending', sleep: blockingSleep })
    const id = addGitHub(pending)
    const shown: McpDeviceSignInUpdate[] = []
    const p = pending.authorize({ libraryId: id }, { onDeviceCode: (u) => shown.push(u) })
    await vi.waitFor(() => expect(shown).toHaveLength(1))
    pending.cancelAuthorize({ libraryId: id })
    expect((await p).errorCode).toBe('cancelled')
    expect((await pending.authorize({ libraryId: id })).errorCode).toBe('surfaceRefused')

    const plain = build({ mock: true })
    expect((await plain.authorize({ libraryId: id }, { onDeviceCode: () => {} })).state).toBe('authorized')
  })
})
