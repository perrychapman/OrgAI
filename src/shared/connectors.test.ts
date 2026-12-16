import { describe, expect, it } from 'vitest'
import {
  CONNECTORS,
  CONNECTOR_REDIRECT_PORT,
  CONNECTOR_REDIRECT_URI,
  EASE_ORDER,
  RESERVED_AUTH_PARAMS,
  connectorById,
  connectorEase,
  connectorMatches,
  connectorVariant,
  easeRank,
  GITHUB_DEVICE_CLIENT_ID,
  MOCK_GITHUB_DEVICE_CLIENT_ID,
  githubConnector,
  githubOrgApprovalUrl,
  isUsableClientId
} from './connectors'
import { CONNECTOR_CATEGORIES } from './types'
import type { ConnectorAuth, ConnectorDef } from './types'
import { isValidMcpServerName } from './defaults'

const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/

function httpsPublic(url: string | undefined): boolean {
  if (!url) return false
  const u = new URL(url)
  return u.protocol === 'https:' && !PRIVATE.test(u.hostname) && !u.username && !u.password && !u.hash
}

type DeviceAuth = Extract<ConnectorAuth, { kind: 'oauthDevice' }>

/** The checks every oauthDevice preset passes (the catalog's and githubConnector's with an id). */
function checkDeviceAuth(a: DeviceAuth, where: string): void {
  expect(isUsableClientId(a.clientId), where).toBe(true)
  expect(a.scopes.length, where).toBeGreaterThan(0)
  for (const url of [a.deviceAuthorizationEndpoint, a.tokenEndpoint, a.issuer]) expect(httpsPublic(url), `${where} ${url}`).toBe(true)
  expect(a.verificationHost, where).toMatch(/^[a-z0-9.-]+\.[a-z]{2,}$/)
  expect(PRIVATE.test(a.verificationHost), where).toBe(false)
  // L1: a fixed page on that host: absolute path, no query, no trailing slash.
  expect(a.verificationPath, where).toMatch(/^\/[A-Za-z0-9._~/-]*[A-Za-z0-9._~-]$/)
  expect(a.verificationPath, where).not.toContain('?')
  // Both endpoints on the issuer's host: the token never goes elsewhere.
  expect(new URL(a.deviceAuthorizationEndpoint).hostname, where).toBe(new URL(a.issuer).hostname)
  expect(new URL(a.tokenEndpoint).hostname, where).toBe(new URL(a.issuer).hostname)
}

describe('connector catalog', () => {
  it('has unique kebab-case ids that are valid MCP server names', () => {
    const ids = CONNECTORS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(isValidMcpServerName(id), id).toBe(true)
  })

  it('every def is complete, unverified and structured-clone safe', () => {
    for (const c of CONNECTORS) {
      expect(c.name.trim(), c.id).not.toBe('')
      expect(c.description.trim(), c.id).not.toBe('')
      expect(c.publisher).toBe('official')
      expect(['preview', 'stable']).toContain(c.status)
      expect(c.verified, c.id).toBe(false)
      expect(httpsPublic(c.docsUrl), c.docsUrl).toBe(true)
      expect(c.setup.length, c.id).toBeGreaterThan(0)
      expect(structuredClone(c)).toEqual(c)
      expect(JSON.parse(JSON.stringify(c))).toEqual(c)
    }
  })

  it('variants: unique ids, a valid default, https public URLs only', () => {
    for (const c of CONNECTORS) {
      const ids = c.variants.map((v) => v.id)
      expect(ids.length, c.id).toBeGreaterThan(0)
      expect(new Set(ids).size, c.id).toBe(ids.length)
      expect(ids, c.id).toContain(c.defaultVariant)
      for (const v of c.variants) {
        expect(['http', 'sse']).toContain(v.transport)
        expect(httpsPublic(v.url), `${c.id}/${v.id}`).toBe(true)
        expect(typeof v.readOnly).toBe('boolean')
      }
    }
  })

  it('auth: override endpoints are https and public, extra params never touch reserved ones', () => {
    for (const c of CONNECTORS) {
      for (const v of c.variants) {
        const a = v.auth
        if (a.kind === 'token') {
          expect(a.header).toMatch(/^[A-Za-z0-9-]+$/)
          expect(a.label.trim()).not.toBe('')
          expect(a.help.trim()).not.toBe('')
          if (a.link) expect(httpsPublic(a.link)).toBe(true)
          continue
        }
        if (a.kind === 'none') {
          expect(Object.keys(a), `${c.id}/${v.id}`).toEqual(['kind'])
          continue
        }
        if (a.kind === 'oauthDevice') {
          checkDeviceAuth(a, `${c.id}/${v.id}`)
          continue
        }
        const o = a.overrides ?? {}
        for (const url of [o.issuer, o.authorizationEndpoint, o.tokenEndpoint]) if (url !== undefined) expect(httpsPublic(url), url).toBe(true)
        // Endpoints come in pairs: a single one could not be used.
        expect(!!o.authorizationEndpoint, `${c.id}/${v.id}`).toBe(!!o.tokenEndpoint)
        for (const k of Object.keys(o.extraAuthParams ?? {})) expect(RESERVED_AUTH_PARAMS).not.toContain(k.toLowerCase())
        if (a.kind === 'oauthClient') {
          expect(httpsPublic(a.consoleUrl)).toBe(true)
          expect(c.setup.join('\n'), c.id).toContain(CONNECTOR_REDIRECT_URI)
        }
      }
    }
  })

  it('the fixed redirect is a loopback URI on the fixed port', () => {
    expect(CONNECTOR_REDIRECT_URI).toBe(`http://127.0.0.1:${CONNECTOR_REDIRECT_PORT}/callback`)
    expect(CONNECTOR_REDIRECT_PORT).toBeGreaterThan(1024)
    expect(CONNECTOR_REDIRECT_PORT).toBeLessThan(49152)
  })

  it('includes the researched presets with their URLs', () => {
    const url = (id: string, variant?: string): string => connectorVariant(connectorById(id)!, variant).url
    expect(url('gmail')).toBe('https://gmailmcp.googleapis.com/mcp/v1')
    expect(url('google-calendar')).toBe('https://calendarmcp.googleapis.com/mcp/v1')
    expect(url('google-drive')).toBe('https://drivemcp.googleapis.com/mcp/v1')
    expect(url('slack')).toBe('https://mcp.slack.com/mcp')
    expect(url('linear')).toBe('https://mcp.linear.app/mcp/readonly')
    expect(url('linear', 'full')).toBe('https://mcp.linear.app/mcp')
    expect(url('github')).toBe('https://api.githubcopilot.com/mcp/')
    expect(connectorVariant(connectorById('github')!).headers).toEqual({ 'X-MCP-Readonly': 'true' })
    expect(url('atlassian')).toBe('https://mcp.atlassian.com/v2/mcp')
  })

  it('connectorById and connectorVariant fall back safely', () => {
    expect(connectorById('nope')).toBeUndefined()
    expect(connectorById(42 as unknown as string)).toBeUndefined()
    const linear = connectorById('linear')!
    expect(connectorVariant(linear, 'bogus').id).toBe('readonly')
    expect(connectorVariant(linear).id).toBe('readonly')
  })

  it('every category is in the union and every def has lowercase, non-empty, unique aliases', () => {
    for (const c of CONNECTORS) {
      expect(CONNECTOR_CATEGORIES, c.id).toContain(c.category)
      expect(c.aliases?.length, c.id).toBeGreaterThan(0)
      const aliases = c.aliases ?? []
      expect(new Set(aliases).size, c.id).toBe(aliases.length)
      for (const a of aliases) {
        expect(a.trim(), c.id).toBe(a)
        expect(a, c.id).not.toBe('')
        expect(a, c.id).toBe(a.toLowerCase())
      }
    }
  })

  it('every variant has a unique url+headers+auth within its connector', () => {
    for (const c of CONNECTORS) {
      const keys = c.variants.map((v) => JSON.stringify([v.url, v.headers ?? {}, v.auth.kind]))
      expect(new Set(keys).size, c.id).toBe(keys.length)
    }
  })

  it('the default variant is the easiest one', () => {
    for (const c of CONNECTORS) {
      const best = Math.min(...c.variants.map((v) => easeRank(connectorEase(c, v.id))))
      expect(easeRank(connectorEase(c)), c.id).toBe(best)
    }
    expect(connectorById('stripe')!.defaultVariant).toBe('oauth')
    expect(connectorById('exa')!.defaultVariant).toBe('free')
    expect(connectorById('cloudflare')!.defaultVariant).toBe('oauth')
  })

  it('includes the 2026-10-31 entries with their documented URLs', () => {
    const url = (id: string, variant?: string): string => connectorVariant(connectorById(id)!, variant).url
    expect(url('intercom')).toBe('https://mcp.intercom.com/mcp')
    expect(url('intercom', 'eu')).toBe('https://mcp.eu.intercom.com/mcp')
    expect(url('supabase')).toBe('https://mcp.supabase.com/mcp?read_only=true')
    expect(url('supabase', 'full')).toBe('https://mcp.supabase.com/mcp')
    expect(url('deepwiki')).toBe('https://mcp.deepwiki.com/mcp')
    expect(url('exa')).toBe('https://mcp.exa.ai/mcp')
    expect(connectorVariant(connectorById('exa')!, 'key').auth).toMatchObject({ kind: 'token', header: 'x-api-key' })
    expect(url('cloudflare')).toBe('https://mcp.cloudflare.com/mcp')
    expect(url('datadog')).toBe('https://mcp.datadoghq.com/v1/mcp')
    expect(url('datadog', 'eu1')).toBe('https://mcp.datadoghq.eu/v1/mcp')
    expect(url('vercel')).toBe('https://mcp.vercel.com')
    expect(url('asana')).toBe('https://mcp.asana.com/v2/mcp')
    expect(url('hubspot')).toBe('https://mcp.hubspot.com')
    expect(url('box')).toBe('https://mcp.box.com')
    expect(url('paypal')).toBe('https://mcp.paypal.com/http')
    expect(url('paypal', 'sandbox')).toBe('https://mcp.sandbox.paypal.com/http')
    for (const id of ['google-docs', 'google-sheets', 'google-slides', 'google-chat']) {
      const v = connectorVariant(connectorById(id)!)
      expect(v.auth.kind, id).toBe('oauthClient')
      expect(v.readOnly, id).toBe(true)
      if (v.auth.kind === 'oauthClient') for (const s of v.auth.scopes ?? []) expect(s, id).toMatch(/readonly$/)
    }
    expect(connectorById('google-people')).toBeUndefined()
  })

  it('includes the second-wave entries with their URLs, categories and easiest defaults', () => {
    const url = (id: string, variant?: string): string => connectorVariant(connectorById(id)!, variant).url
    const expected: Record<string, [string, ConnectorDef['category'], string]> = {
      'microsoft-learn': ['https://learn.microsoft.com/api/mcp', 'knowledge', 'none'],
      'aws-knowledge': ['https://knowledge-mcp.global.api.aws', 'knowledge', 'none'],
      context7: ['https://mcp.context7.com/mcp', 'knowledge', 'none'],
      granola: ['https://mcp.granola.ai/mcp', 'meetings', 'signIn'],
      neon: ['https://mcp.neon.tech/mcp?readonly=true', 'cloud', 'signIn'],
      amplitude: ['https://mcp.amplitude.com/mcp', 'data', 'signIn'],
      posthog: ['https://mcp.posthog.com/mcp', 'data', 'signIn'],
      webflow: ['https://mcp.webflow.com/mcp', 'design', 'signIn'],
      miro: ['https://mcp.miro.com/', 'design', 'signIn'],
      zoom: ['https://zoom.us/mcp/meeting/streamable', 'meetings', 'ownApp'],
      zapier: ['https://mcp.zapier.com/api/v1/connect', 'automation', 'token'],
      gitlab: ['https://gitlab.com/api/v4/mcp', 'dev', 'signIn']
    }
    for (const [id, [u, category, ease]] of Object.entries(expected)) {
      const def = connectorById(id)
      expect(def, id).toBeDefined()
      expect(url(id), id).toBe(u)
      expect(def!.category, id).toBe(category)
      expect(connectorEase(def!), id).toBe(ease)
    }
    expect(url('neon', 'full')).toBe('https://mcp.neon.tech/mcp')
    expect(connectorEase(connectorById('neon')!, 'key')).toBe('token')
    expect(url('amplitude', 'eu')).toBe('https://mcp.eu.amplitude.com/mcp')
    // Context7 answers without a key: the keyless variant is the default, the key one sends a Bearer header.
    const c7 = connectorById('context7')!
    expect(c7.defaultVariant).toBe('free')
    expect(connectorVariant(c7).auth).toEqual({ kind: 'none' })
    expect(connectorVariant(c7, 'key').auth).toMatchObject({ kind: 'token', header: 'Authorization', prefix: 'Bearer ' })
    expect(connectorVariant(connectorById('zapier')!).auth).toMatchObject({ kind: 'token', header: 'Authorization', prefix: 'Bearer ' })
    expect(connectorMatches(connectorById('microsoft-learn')!, 'azure docs')).toBe(true)
    expect(connectorMatches(c7, 'upstash')).toBe(true)
  })

  it('every oauthClient preset names its issuer, and Google hosts carry no inferred-host note', () => {
    for (const c of CONNECTORS) {
      for (const v of c.variants) if (v.auth.kind === 'oauthClient') expect(v.auth.overrides?.issuer, `${c.id}/${v.id}`).toBeTruthy()
    }
    const issuer = (id: string): string | undefined => {
      const a = connectorVariant(connectorById(id)!).auth
      return a.kind === 'oauthClient' ? a.overrides?.issuer : undefined
    }
    expect(issuer('asana')).toBe('https://app.asana.com')
    expect(issuer('hubspot')).toBe('https://mcp.hubspot.com')
    expect(issuer('box')).toBe('https://api.box.com')
    expect(issuer('zoom')).toBe('https://zoom.us')
    // Issuer-only presets are enforced in oauth.ts (presetIssuerFailure), and their notes say so. The registrable
    // domain check takes the last two labels, so an issuer host must not sit under a multi-label public suffix.
    for (const id of ['asana', 'hubspot', 'box', 'zoom']) {
      const c = connectorById(id)!
      expect((c.notes ?? []).some((n) => n.includes('enforced')), id).toBe(true)
      expect(new URL(issuer(id)!).hostname, id).not.toMatch(/\.(co|com|org|net|gov|ac)\.[a-z]{2}$/)
    }
    for (const c of CONNECTORS.filter((d) => d.vendor === 'Google')) expect(JSON.stringify(c.notes), c.id).not.toContain('follows the pattern')
    expect(JSON.stringify(connectorById('datadog'))).not.toContain('inferred')
  })

  it('Google setup names the AI-agent client box and the Developer Preview Program', () => {
    for (const c of CONNECTORS.filter((d) => d.vendor === 'Google')) {
      const text = c.setup.join(' ')
      expect(text, c.id).toContain('Use this client for an AI-powered agent')
      expect(text, c.id).toContain('Developer Preview Program')
    }
  })

  it('Stripe no longer asks for a full secret key', () => {
    const key = connectorVariant(connectorById('stripe')!, 'key')
    expect(key.label).toBe('Agent API key')
    expect(JSON.stringify(connectorById('stripe'))).toContain('Agent tag')
  })
})

describe('connectorEase', () => {
  const def = (kinds: ConnectorDef['variants'][number]['auth'][]): ConnectorDef => ({
    ...connectorById('linear')!,
    variants: kinds.map((auth, i) => ({ id: `v${i}`, label: `V${i}`, transport: 'http', url: 'https://x.example/mcp', readOnly: true, auth })),
    defaultVariant: 'v0'
  })

  it('maps every auth kind', () => {
    const d = def([
      { kind: 'oauth' },
      { kind: 'none' },
      { kind: 'token', header: 'Authorization', label: 'Key', help: 'h' },
      { kind: 'oauthClient', consoleUrl: 'https://console.example', clientSecret: 'required' },
      {
        kind: 'oauthDevice',
        clientId: 'abc',
        scopes: ['repo'],
        deviceAuthorizationEndpoint: 'https://github.com/login/device/code',
        tokenEndpoint: 'https://github.com/login/oauth/access_token',
        issuer: 'https://github.com/login/oauth',
        verificationHost: 'github.com',
        verificationPath: '/login/device'
      }
    ])
    expect(connectorEase(d)).toBe('signIn')
    expect(connectorEase(d, 'v1')).toBe('none')
    expect(connectorEase(d, 'v2')).toBe('token')
    expect(connectorEase(d, 'v3')).toBe('ownApp')
    expect(connectorEase(d, 'v4')).toBe('signIn')
    expect(connectorEase(d, 'missing')).toBe('signIn')
  })

  it('EASE_ORDER ranks no sign-in, one-click sign-in, token, own app', () => {
    expect(EASE_ORDER).toEqual(['none', 'signIn', 'token', 'ownApp'])
    expect(easeRank('none')).toBeLessThan(easeRank('signIn'))
    expect(easeRank('signIn')).toBeLessThan(easeRank('token'))
    expect(easeRank('token')).toBeLessThan(easeRank('ownApp'))
  })

  it('catalog examples', () => {
    expect(connectorEase(connectorById('deepwiki')!)).toBe('none')
    expect(connectorEase(connectorById('linear')!)).toBe('signIn')
    expect(connectorEase(connectorById('github')!)).toBe('signIn')
    expect(connectorEase(githubConnector(''))).toBe('token')
    expect(connectorEase(connectorById('gmail')!)).toBe('ownApp')
  })
})

describe('GitHub sign-in (githubConnector)', () => {
  const ids = (d: ConnectorDef): string[] => d.variants.map((v) => v.id)

  it('ships with a usable client id, so the catalog lists sign-in first and defaults to read-only sign-in', () => {
    expect(isUsableClientId(GITHUB_DEVICE_CLIENT_ID)).toBe(true)
    expect(GITHUB_DEVICE_CLIENT_ID).toBe('Ov23liYXrY9NcA78izyr')
    const gh = connectorById('github')!
    expect(ids(gh)).toEqual(['signin-readonly', 'signin-full', 'readonly', 'full', 'app-readonly', 'app-full'])
    expect(gh.defaultVariant).toBe('signin-readonly')
    expect(connectorEase(gh)).toBe('signIn')
    expect(gh).toEqual(githubConnector(GITHUB_DEVICE_CLIENT_ID))
  })

  it('an empty or unusable id gives the token-only entry (token default, no sign-in)', () => {
    const none = githubConnector('')
    expect(ids(none)).toEqual(['readonly', 'full', 'app-readonly', 'app-full'])
    expect(none.defaultVariant).toBe('readonly')
    expect(none.variants.some((v) => v.auth.kind === 'oauthDevice')).toBe(false)
    expect(JSON.stringify(none)).not.toContain('Sign in with GitHub')
    for (const id of [' ', 'has space', 'x'.repeat(129), 'a/b', 'line\nbreak']) {
      expect(githubConnector(id), JSON.stringify(id)).toEqual(none)
    }
  })

  it('with an id: two sign-in variants first, the read-only one the default, the rest kept', () => {
    const gh = githubConnector('Ov23liAbCdEf123')
    expect(ids(gh)).toEqual(['signin-readonly', 'signin-full', 'readonly', 'full', 'app-readonly', 'app-full'])
    expect(gh.defaultVariant).toBe('signin-readonly')
    expect(connectorEase(gh)).toBe('signIn')
    const ro = connectorVariant(gh, 'signin-readonly')
    const full = connectorVariant(gh, 'signin-full')
    expect(ro.label).toBe('Sign in with GitHub, read-only')
    expect(full.label).toBe('Sign in with GitHub, full access')
    expect(ro.headers).toEqual({ 'X-MCP-Readonly': 'true' })
    expect(ro.readOnly).toBe(true)
    expect(full.headers).toBeUndefined()
    expect(full.readOnly).toBe(false)
    for (const v of [ro, full]) {
      expect(v.url).toBe('https://api.githubcopilot.com/mcp/')
      expect(v.auth).toEqual({
        kind: 'oauthDevice',
        clientId: 'Ov23liAbCdEf123',
        scopes: ['repo', 'read:org', 'read:user'],
        deviceAuthorizationEndpoint: 'https://github.com/login/device/code',
        tokenEndpoint: 'https://github.com/login/oauth/access_token',
        issuer: 'https://github.com/login/oauth',
        verificationHost: 'github.com',
        verificationPath: '/login/device'
      })
      if (v.auth.kind === 'oauthDevice') checkDeviceAuth(v.auth, v.id)
    }
    // Variants stay distinct and the default is the easiest (the catalog rules, applied to this entry).
    const keys = gh.variants.map((v) => JSON.stringify([v.url, v.headers ?? {}, v.auth.kind]))
    expect(new Set(keys).size).toBe(keys.length)
    expect(easeRank(connectorEase(gh))).toBe(Math.min(...gh.variants.map((v) => easeRank(connectorEase(gh, v.id)))))
    expect(gh.setup[0]).toContain('https://github.com/login/device')
    expect(gh.setup.join('\n')).toContain(CONNECTOR_REDIRECT_URI)
    expect(structuredClone(gh)).toEqual(gh)
    // Mutating one variant's scopes never reaches the other's.
    if (ro.auth.kind === 'oauthDevice' && full.auth.kind === 'oauthDevice') expect(ro.auth.scopes).not.toBe(full.auth.scopes)
  })

  it('the mock id is a usable id that is not the real one', () => {
    expect(isUsableClientId(MOCK_GITHUB_DEVICE_CLIENT_ID)).toBe(true)
    expect(MOCK_GITHUB_DEVICE_CLIENT_ID).not.toBe(GITHUB_DEVICE_CLIENT_ID)
  })

  it('githubOrgApprovalUrl builds the policy page for an organisation login only', () => {
    expect(githubOrgApprovalUrl('octo-org')).toBe('https://github.com/organizations/octo-org/settings/oauth_application_policy')
    for (const bad of ['', '-x', 'a/b', 'a b', 'x'.repeat(40), '../x', 42 as unknown as string]) expect(githubOrgApprovalUrl(bad)).toBeUndefined()
  })
})

describe('connectorMatches', () => {
  it('matches name, vendor, category and aliases case-insensitively, all words required', () => {
    const gmail = connectorById('gmail')!
    expect(connectorMatches(gmail, '')).toBe(true)
    expect(connectorMatches(gmail, 'GMAIL')).toBe(true)
    expect(connectorMatches(gmail, 'google mail')).toBe(true)
    expect(connectorMatches(gmail, 'inbox')).toBe(true)
    expect(connectorMatches(connectorById('linear')!, 'tickets')).toBe(true)
    expect(connectorMatches(gmail, 'mail tickets')).toBe(false)
    expect(connectorMatches(gmail, 42 as unknown as string)).toBe(true)
  })
})
