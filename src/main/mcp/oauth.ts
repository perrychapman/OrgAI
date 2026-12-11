import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { McpAuthStatus, McpOAuthConfig } from '@shared/types'
import { RESERVED_AUTH_PARAMS } from '@shared/connectors'

/**
 * OAuth 2.1 authorization for remote MCP servers (MCP authorization spec 2025-06-18 / 2025-11-25): protected
 * resource metadata (RFC 9728), authorization server metadata (RFC 8414 / OIDC discovery), client registration
 * (a user-entered client id first, then dynamic client registration RFC 7591), PKCE S256, resource indicators
 * (RFC 8707), a one-shot loopback redirect on 127.0.0.1, token exchange and refresh with rotation.
 *
 * Pure apart from the injected fetch, opener and the loopback server; no Electron, no SecretStore. McpService
 * stores what runAuthorization returns. No message, log line or error produced here contains a token, a code
 * or a client secret.
 */

export type FetchLike = typeof fetch

/** The step a failure happened in; McpService shows `${message}` which already names it. */
export type OAuthStep = 'discovery' | 'registration' | 'authorization' | 'callback' | 'token' | 'refresh'

export class OAuthError extends Error {
  constructor(
    readonly step: OAuthStep,
    message: string,
    /** No usable client: DCR is unavailable and no client id is stored or entered. */
    readonly needsClientId = false
  ) {
    super(message)
    this.name = 'OAuthError'
  }
}

/** Shown (state 'error', needsClientId) when the server needs a pre-registered OAuth app. */
export const NEEDS_CLIENT_ID_MESSAGE =
  'This server needs a pre-registered OAuth app. Enter its client id (and secret if it has one), then authorize again.'

/** One challenge of a WWW-Authenticate header, e.g. { scheme: 'Bearer', params: { resource_metadata, scope } }. */
export interface AuthChallenge {
  scheme: string
  params: Record<string, string>
}

/** What discovery found for one MCP server URL. */
export interface OAuthDiscovery {
  /** Canonical resource URI (RFC 8707) for the `resource` parameter. */
  resource: string
  /** Issuer of the chosen authorization server. */
  authorizationServer: string
  authorizationEndpoint: string
  tokenEndpoint: string
  registrationEndpoint?: string
  /** Scopes to request: the challenge's `scope` first, else the resource's (or AS's) scopes_supported. */
  scopes?: string[]
  /** code_challenge_methods_supported as advertised; runAuthorization refuses when S256 is not in it. */
  codeChallengeMethods?: string[]
  /** The issuer the callback's `iss` must equal (RFC 9207): the AS metadata's `issuer`, else `authorizationServer`. */
  issuer?: string
  /** Set when the AS metadata has authorization_response_iss_parameter_supported === true (RFC 9207); then `iss` is required. */
  issParameterSupported?: true
}

export interface OAuthClient {
  clientId: string
  clientSecret?: string
  source: 'manual' | 'dcr'
  /** 'dcr': the redirect URI it was registered with. */
  redirectUri?: string
}

export interface OAuthTokens {
  accessToken: string
  refreshToken?: string
  /** ISO timestamp from expires_in; missing when the server gave none. */
  expiresAt?: string
  scope?: string
}

/**
 * What a connector preset (src/shared/connectors.ts) changes about the flow. McpService builds it from the
 * library entry's connectorId; generic servers pass none and keep the plain MCP authorization behaviour.
 */
export interface OAuthPreset {
  /**
   * Recorded as authorizationServer; default the authorization endpoint's origin. Enforced against discovery
   * (`presetIssuerFailure`): without endpoints a mismatch refuses the sign-in, with endpoints it falls back to them.
   */
  issuer?: string
  authorizationEndpoint?: string
  tokenEndpoint?: string
  /** 'replace' skips discovery; 'fallback' (default) uses the endpoints only when discovery fails. */
  endpointsMode?: 'replace' | 'fallback'
  /** Requested instead of the discovered scopes. */
  scopes?: string[]
  /** Extra authorization-URL parameters; reserved ones are ignored. */
  extraAuthParams?: Record<string, string>
  /** Default true. False = no `resource` parameter on the authorization, token and refresh requests. */
  sendResource?: boolean
  /** 'slackUser': read the token from `authed_user` when the response has no top-level access_token. */
  tokenResponse?: 'standard' | 'slackUser'
  /** A fixed loopback port for a user-registered redirect URI; the flow fails when it is busy (no fallback). */
  redirectPort?: number
}

/** Authorization-URL parameters a preset can never set (the catalog's list, compared case-insensitively). */
const RESERVED_PARAMS: ReadonlySet<string> = new Set(RESERVED_AUTH_PARAMS.map((p) => p.toLowerCase()))

/** Per-request options shared by the token and refresh calls. */
export interface TokenRequestOptions {
  sendResource?: boolean
  tokenResponse?: 'standard' | 'slackUser'
}

const HTTP_TIMEOUT_MS = 15_000
const EXCERPT_MAX = 200
const DEFAULT_AUTH_TIMEOUT_MS = 5 * 60_000

// ---------------------------------------------------------------------------------------------------------------
// Redaction

const TOKEN_KEYS = 'access_token|refresh_token|client_secret|id_token|code_verifier|code'

/** Replace every occurrence of the given secret values (and bearer tokens / code= / *_token= params) with [redacted]. */
export function redactOAuth(text: string, secrets: readonly string[] = []): string {
  let out = text
  for (const s of [...secrets].filter((v) => v && v.length >= 3).sort((a, b) => b.length - a.length)) out = out.split(s).join('[redacted]')
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi, '$1 [redacted]')
  out = out.replace(new RegExp(`("(?:${TOKEN_KEYS})"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`, 'gi'), '$1"[redacted]"')
  out = out.replace(new RegExp(`\\b(${TOKEN_KEYS})=[^&\\s"']*`, 'gi'), '$1=[redacted]')
  return out
}

function excerpt(text: string, secrets: readonly string[] = []): string {
  return redactOAuth(text, secrets).replace(/\s+/g, ' ').trim().slice(0, EXCERPT_MAX)
}

// ---------------------------------------------------------------------------------------------------------------
// WWW-Authenticate and URLs

/** Parse a WWW-Authenticate header (several challenges, quoted or token params). Never throws. */
export function parseWwwAuthenticate(header: string): AuthChallenge[] {
  const out: AuthChallenge[] = []
  try {
    const s = String(header ?? '')
    let i = 0
    let current: AuthChallenge | undefined
    const skip = (re: RegExp): void => {
      while (i < s.length && re.test(s[i])) i++
    }
    while (i < s.length) {
      skip(/[\s,]/)
      if (i >= s.length) break
      const start = i
      while (i < s.length && !/[\s,=]/.test(s[i])) i++
      const name = s.slice(start, i)
      if (!name) {
        i++
        continue
      }
      skip(/\s/)
      if (s[i] === '=' && current) {
        i++
        skip(/\s/)
        let value = ''
        if (s[i] === '"') {
          i++
          while (i < s.length && s[i] !== '"') {
            if (s[i] === '\\' && i + 1 < s.length) i++
            value += s[i++]
          }
          i++
        } else {
          const v = i
          while (i < s.length && !/[\s,]/.test(s[i])) i++
          value = s.slice(v, i)
        }
        current.params[name.toLowerCase()] = value
      } else if (s[i] === '=') {
        i++ // stray "name=" before any scheme
      } else {
        current = { scheme: name, params: {} }
        out.push(current)
      }
    }
  } catch {
    /* return what was parsed */
  }
  return out
}

/** The canonical MCP server URI used as the RFC 8707 `resource`: lowercase scheme and host, no fragment. */
export function canonicalResource(url: string): string {
  const u = new URL(url)
  u.hash = ''
  const path = u.pathname === '/' && !u.search ? '' : u.pathname
  return `${u.protocol}//${u.host}${path}${u.search}`
}

function bareHost(h: string): string {
  // A trailing dot is the same DNS name ("localhost." is localhost).
  return h.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '')
}

/** localhost, 127/8 and ::1. */
function isLoopbackHost(hostname: string): boolean {
  const h = bareHost(hostname)
  if (h === 'localhost' || h.endsWith('.localhost') || h === '::1') return true
  return /^127\.\d+\.\d+\.\d+$/.test(h)
}

function privateV4(a: number, b: number): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  )
}

/** A loopback, private, link-local, unique-local or unspecified IP literal (or localhost). No DNS is resolved. */
export function isPrivateHost(hostname: string): boolean {
  const h = bareHost(hostname)
  if (isLoopbackHost(h)) return true
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h)
  if (v4) return privateV4(Number(v4[1]), Number(v4[2]))
  if (!h.includes(':')) return false
  if (h === '::') return true
  const mapped = /^(?:0{0,4}:){0,5}:?ffff:(?:(\d+)\.(\d+)\.\d+\.\d+|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(h)
  if (mapped) {
    if (mapped[1] !== undefined) return privateV4(Number(mapped[1]), Number(mapped[2]))
    const hi = parseInt(mapped[3], 16)
    return privateV4(hi >> 8, hi & 0xff)
  }
  if (/^64:ff9b::/.test(h)) return true // NAT64 maps to IPv4
  const first = parseInt(h.split(':')[0] || '0', 16)
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00
}

/** True when the MCP server URL itself is a loopback address (then, and only then, server-named URLs may be local). */
export function isLoopbackUrl(url: string | undefined): boolean {
  if (!url) return false
  try {
    return isLoopbackHost(new URL(url).hostname)
  } catch {
    return false
  }
}

/**
 * An acceptable server-named URL: https, or http on a loopback host. Private / loopback / link-local IP literals
 * are refused unless `allowLocal` (the MCP server is loopback) or the URL is on the server's own origin.
 */
function secureUrl(value: unknown, allowLocal = false, trustedOrigin?: string): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    const u = new URL(value)
    const trusted = trustedOrigin !== undefined && u.origin === trustedOrigin
    if (u.protocol === 'https:') return allowLocal || trusted || !isPrivateHost(u.hostname) ? u.href : undefined
    if (u.protocol === 'http:' && isLoopbackHost(u.hostname) && (allowLocal || trusted)) return u.href
  } catch {
    /* invalid */
  }
  return undefined
}

function requireSecure(value: unknown, what: string, allowLocal: boolean): string {
  if (!secureUrl(value, allowLocal)) throw new OAuthError('discovery', `Discovery failed: ${what} is missing or not an acceptable https URL.`)
  return value as string
}

const MAX_BODY_BYTES = 64 * 1024

/** Read a response body as text, aborting once it passes the cap. Throws Error('response too large'). Also deviceFlow.ts. */
export async function readCapped(res: Response, max = MAX_BODY_BYTES): Promise<string> {
  const len = Number(res.headers.get('content-length'))
  if (Number.isFinite(len) && len > max) {
    await res.body?.cancel().catch(() => {})
    throw new Error('response too large')
  }
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => {})
      throw new Error('response too large')
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** The OAuth `error` code of a response body, sanitized; never error_description or raw text. */
function errorCode(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined
  const c = v.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64)
  return c || undefined
}

async function fetchJson(fetchImpl: FetchLike, url: string, allowLocal: boolean, trustedOrigin?: string): Promise<Record<string, unknown> | undefined> {
  if (!secureUrl(url, allowLocal, trustedOrigin)) return undefined
  try {
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) })
    if (!res.ok) return undefined
    const body: unknown = JSON.parse(await readCapped(res))
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

const stringList = (v: unknown): string[] | undefined => {
  if (!Array.isArray(v)) return undefined
  const l = v.filter((x): x is string => typeof x === 'string' && x.length > 0)
  return l.length ? l : undefined
}

/**
 * Discover the authorization server for an MCP URL: probe it (401 + WWW-Authenticate resource_metadata), else
 * /.well-known/oauth-protected-resource[/<path>]; then RFC 8414 / OIDC metadata of the first authorization server.
 * Throws OAuthError('discovery').
 */
export async function discover(resourceUrl: string, fetchImpl: FetchLike): Promise<OAuthDiscovery> {
  let target: URL
  try {
    target = new URL(resourceUrl)
  } catch {
    throw new OAuthError('discovery', 'Discovery failed: the server URL is not valid.')
  }
  const loopback = isLoopbackHost(target.hostname)
  if (target.protocol !== 'https:' && !(target.protocol === 'http:' && loopback)) {
    throw new OAuthError('discovery', 'Discovery failed: the server URL must be https.')
  }
  const resource = canonicalResource(resourceUrl)

  let metadataUrl: string | undefined
  let challengeScopes: string[] | undefined
  try {
    const res = await fetchImpl(target.href, { method: 'GET', headers: { Accept: 'application/json, text/event-stream' }, redirect: 'error', signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) })
    await res.body?.cancel().catch(() => {})
    if (res.status === 401) {
      const challenges = parseWwwAuthenticate(res.headers.get('www-authenticate') ?? '')
      for (const c of challenges) {
        metadataUrl ??= secureUrl(c.params.resource_metadata, loopback, target.origin)
        if (!challengeScopes && c.params.scope) challengeScopes = c.params.scope.split(/\s+/).filter(Boolean)
      }
    }
  } catch {
    /* fall back to well-known */
  }

  const candidates: string[] = []
  if (metadataUrl) candidates.push(metadataUrl)
  const path = target.pathname.replace(/\/+$/, '')
  if (path) candidates.push(`${target.origin}/.well-known/oauth-protected-resource${path}`)
  candidates.push(`${target.origin}/.well-known/oauth-protected-resource`)
  let prm: Record<string, unknown> | undefined
  for (const c of candidates) {
    prm = await fetchJson(fetchImpl, c, loopback, target.origin)
    if (prm) break
  }
  if (!prm) throw new OAuthError('discovery', 'Discovery failed: the server does not publish protected resource metadata.')
  const servers = Array.isArray(prm.authorization_servers) ? prm.authorization_servers : []
  const issuer = typeof servers[0] === 'string' ? servers[0] : undefined
  if (!issuer) throw new OAuthError('discovery', 'Discovery failed: the resource metadata names no authorization server.')
  requireSecure(issuer, 'the authorization server', loopback)

  const iu = new URL(issuer)
  const ipath = iu.pathname.replace(/\/+$/, '')
  const asCandidates = [`${iu.origin}/.well-known/oauth-authorization-server${ipath}`, `${iu.origin}/.well-known/openid-configuration${ipath}`]
  if (ipath) asCandidates.push(`${iu.origin}${ipath}/.well-known/openid-configuration`)
  let meta: Record<string, unknown> | undefined
  for (const c of asCandidates) {
    meta = await fetchJson(fetchImpl, c, loopback)
    if (meta) break
  }
  if (!meta) throw new OAuthError('discovery', 'Discovery failed: the authorization server publishes no metadata.')

  const authorizationEndpoint = requireSecure(meta.authorization_endpoint, 'authorization_endpoint', loopback)
  const tokenEndpoint = requireSecure(meta.token_endpoint, 'token_endpoint', loopback)
  const registrationEndpoint = meta.registration_endpoint === undefined ? undefined : requireSecure(meta.registration_endpoint, 'registration_endpoint', loopback)
  const scopes = challengeScopes?.length ? challengeScopes : (stringList(prm.scopes_supported) ?? stringList(meta.scopes_supported))
  const codeChallengeMethods = stringList(meta.code_challenge_methods_supported)
  const metaIssuer = typeof meta.issuer === 'string' && meta.issuer ? meta.issuer : undefined
  // RFC 8414 section 3.3: the metadata's issuer must be the issuer it was fetched for (trailing slashes aside), so a
  // document cannot name another issuer for the RFC 9207 iss check. The iss comparison itself stays exact.
  if (metaIssuer && metaIssuer.replace(/\/+$/, '') !== issuer.replace(/\/+$/, '')) {
    throw new OAuthError('discovery', `Discovery failed: the authorization server metadata names a different issuer (${excerpt(metaIssuer)}).`)
  }
  return {
    issuer: metaIssuer ?? issuer,
    ...(meta.authorization_response_iss_parameter_supported === true ? { issParameterSupported: true as const } : {}),
    resource,
    authorizationServer: issuer,
    authorizationEndpoint,
    tokenEndpoint,
    ...(registrationEndpoint ? { registrationEndpoint } : {}),
    ...(scopes ? { scopes } : {}),
    ...(codeChallengeMethods ? { codeChallengeMethods } : {})
  }
}

/**
 * Discovery with a connector preset: 'replace' builds the discovery from the preset's endpoints (https, public
 * hosts only); 'fallback' tries discovery first. The preset's scopes replace the discovered ones.
 */
export async function discoverWithPreset(resourceUrl: string, fetchImpl: FetchLike, preset?: OAuthPreset): Promise<OAuthDiscovery> {
  const scoped = (d: OAuthDiscovery): OAuthDiscovery => (preset?.scopes?.length ? { ...d, scopes: [...preset.scopes] } : d)
  const fromPreset = (): OAuthDiscovery => {
    let resource: string
    try {
      resource = canonicalResource(resourceUrl)
    } catch {
      throw new OAuthError('discovery', 'Discovery failed: the server URL is not valid.')
    }
    // Preset endpoints are never local, whatever the server URL is.
    const authorizationEndpoint = requireSecure(preset?.authorizationEndpoint, 'the preset authorization endpoint', false)
    const tokenEndpoint = requireSecure(preset?.tokenEndpoint, 'the preset token endpoint', false)
    const issuer = preset?.issuer ? requireSecure(preset.issuer, 'the preset issuer', false) : new URL(authorizationEndpoint).origin
    return { resource, authorizationServer: issuer, authorizationEndpoint, tokenEndpoint }
  }
  const hasEndpoints = !!preset?.authorizationEndpoint && !!preset?.tokenEndpoint
  if (hasEndpoints && preset?.endpointsMode === 'replace') return scoped(fromPreset())
  let found: OAuthDiscovery
  try {
    found = await discover(resourceUrl, fetchImpl)
  } catch (e) {
    if (hasEndpoints && e instanceof OAuthError) return scoped(fromPreset())
    throw e
  }
  if (preset?.issuer) {
    const issuerFailure = presetIssuerFailure(found, preset.issuer, hasEndpoints)
    if (issuerFailure) {
      // With endpoints of its own the preset falls back to them (curated, never a discovered host); without them
      // there is nothing safe to fall back to, so the sign-in is refused before any request carries a secret.
      if (hasEndpoints) return scoped(fromPreset())
      throw new OAuthError('discovery', issuerFailure)
    }
    // A discovered registration endpoint off the issuer's domain is never used.
    if (found.registrationEndpoint && !onRegistrableDomain(found.registrationEndpoint, preset.issuer)) {
      found = { ...found }
      delete found.registrationEndpoint
    }
  }
  // 'fallback': the client secret goes to the token endpoint, so discovered endpoints must stay on the preset's
  // registrable domain (the same host or a subdomain); otherwise the preset's endpoints are used.
  if (
    hasEndpoints &&
    (!onRegistrableDomain(found.tokenEndpoint, preset!.tokenEndpoint!) || !onRegistrableDomain(found.authorizationEndpoint, preset!.authorizationEndpoint!))
  ) {
    return scoped(fromPreset())
  }
  return scoped(found)
}

const trimSlash = (u: string): string => u.replace(/\/+$/, '')

/**
 * Why a discovery does not fit a preset's issuer, or undefined when it does.
 * - A preset without endpoints (the oauthClient presets that name only the issuer) needs the discovered issuer to
 *   equal it exactly, trailing slashes aside, and every discovered endpoint (authorization, token, registration) on
 *   the issuer's registrable domain, so the user's client secret can only reach the vendor's own token endpoint.
 * - A preset with endpoints ('fallback') needs the discovered issuer only on the preset issuer's registrable domain,
 *   since a server's AS can be a sibling host (Slack's metadata names https://mcp.slack.com for the slack.com
 *   preset); its endpoints are checked against the preset's endpoints separately.
 * The registrable domain is approximated as the last two DNS labels (`registrableHost`), so a preset must name a
 * simple vendor host (app.asana.com, zoom.us), never one under a multi-label public suffix (vendor.co.uk would
 * accept any *.co.uk host).
 */
export function presetIssuerFailure(found: OAuthDiscovery, presetIssuer: string, hasEndpoints: boolean): string | undefined {
  const discovered = found.issuer ?? found.authorizationServer
  if (hasEndpoints) {
    return onRegistrableDomain(discovered, presetIssuer) && onRegistrableDomain(found.authorizationServer, presetIssuer)
      ? undefined
      : `Discovery failed: the server's authorization server (${excerpt(discovered)}) is not on the connector's issuer domain (${excerpt(presetIssuer)}).`
  }
  const want = trimSlash(presetIssuer)
  if (trimSlash(discovered) !== want || trimSlash(found.authorizationServer) !== want) {
    return `Sign-in refused: the server names the authorization server ${excerpt(discovered)}, but this connector expects ${excerpt(presetIssuer)}. Your client secret was not sent.`
  }
  const endpoints: Array<[string, string | undefined]> = [
    ['authorization endpoint', found.authorizationEndpoint],
    ['token endpoint', found.tokenEndpoint],
    ['registration endpoint', found.registrationEndpoint]
  ]
  for (const [label, url] of endpoints) {
    if (url !== undefined && !onRegistrableDomain(url, presetIssuer)) {
      return `Sign-in refused: the ${label} (${excerpt(url)}) is not on the domain of the connector's issuer ${excerpt(presetIssuer)}. Your client secret was not sent.`
    }
  }
  return undefined
}

/**
 * The registrable host of a preset URL, approximated as its last two DNS labels (slack.com,
 * googleapis.com). Presets are curated public hosts, so no public-suffix list is needed.
 */
export function registrableHost(url: string): string | undefined {
  try {
    const labels = new URL(url).hostname.toLowerCase().replace(/\.$/, '').split('.')
    return labels.length >= 2 ? labels.slice(-2).join('.') : undefined
  } catch {
    return undefined
  }
}

/** True when `url`'s host equals, or is a subdomain of, the registrable host of `presetUrl`. */
export function onRegistrableDomain(url: string, presetUrl: string): boolean {
  const base = registrableHost(presetUrl)
  if (!base) return false
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return false
  }
  return host === base || host.endsWith(`.${base}`)
}

// ---------------------------------------------------------------------------------------------------------------
// Registration, PKCE, authorize URL

/** RFC 7591 dynamic client registration (public client, PKCE, the loopback redirect). Throws OAuthError('registration'). */
export async function registerClient(d: OAuthDiscovery, redirectUri: string, fetchImpl: FetchLike): Promise<OAuthClient> {
  if (!d.registrationEndpoint) throw new OAuthError('registration', NEEDS_CLIENT_ID_MESSAGE, true)
  if (!secureUrl(d.registrationEndpoint, isLoopbackUrl(d.resource))) {
    throw new OAuthError('registration', 'Registration failed: the registration endpoint is not an acceptable https URL.')
  }
  let res: Response
  try {
    res = await fetchImpl(d.registrationEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_name: 'OrgAI',
        redirect_uris: [redirectUri],
        application_type: 'native',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none'
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
    })
  } catch (e) {
    throw new OAuthError('registration', `Registration failed: ${excerpt((e as Error).message)}`)
  }
  let text: string
  try {
    text = await readCapped(res)
  } catch (e) {
    throw new OAuthError('registration', `Registration failed: ${excerpt((e as Error).message)}`)
  }
  let body: Record<string, unknown> | undefined
  try {
    body = JSON.parse(text)
  } catch {
    /* handled below */
  }
  if (!res.ok || !body || typeof body.client_id !== 'string' || !body.client_id) {
    const code = errorCode(body?.error)
    throw new OAuthError('registration', `Registration failed (HTTP ${res.status})${code ? ` ${code}` : ''}`)
  }
  const secret = typeof body.client_secret === 'string' && body.client_secret ? body.client_secret : undefined
  return { clientId: body.client_id, ...(secret ? { clientSecret: secret } : {}), source: 'dcr', redirectUri }
}

const b64url = (b: Buffer): string => b.toString('base64url')

/** PKCE S256: a crypto.randomBytes verifier and its base64url SHA-256 challenge. */
export function createPkce(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32))
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) }
}

/** The authorization URL: response_type=code, client_id, redirect_uri, state, code_challenge (S256), resource, scope. */
export function buildAuthorizeUrl(
  d: OAuthDiscovery,
  client: OAuthClient,
  p: { redirectUri: string; state: string; challenge: string; scopes?: string[]; extraParams?: Record<string, string>; sendResource?: boolean }
): string {
  const u = new URL(d.authorizationEndpoint)
  for (const [k, v] of Object.entries(p.extraParams ?? {})) {
    if (typeof v === 'string' && !RESERVED_PARAMS.has(k.toLowerCase())) u.searchParams.set(k, v)
  }
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('client_id', client.clientId)
  u.searchParams.set('redirect_uri', p.redirectUri)
  u.searchParams.set('state', p.state)
  u.searchParams.set('code_challenge', p.challenge)
  u.searchParams.set('code_challenge_method', 'S256')
  if (p.sendResource !== false) u.searchParams.set('resource', d.resource)
  if (p.scopes?.length) u.searchParams.set('scope', p.scopes.join(' '))
  return u.toString()
}

// ---------------------------------------------------------------------------------------------------------------
// Loopback

/** A one-shot loopback redirect listener on 127.0.0.1. */
/** The accepted callback: the code and the RFC 9207 `iss` parameter when the server sent one. */
export interface LoopbackCallback {
  code: string
  iss?: string
}

export interface LoopbackServer {
  /** http://127.0.0.1:<port>/callback */
  redirectUri: string
  /**
   * Resolve with the code of the first /callback request whose state matches exactly; reject (OAuthError
   * 'callback') on an error response carrying the matching state, timeout or abort. A /callback request with a
   * missing or different state gets HTTP 400 and is ignored (the flow keeps waiting), so a local process cannot
   * cancel the flow by probing the port. The page served is plain static HTML without scripts and never echoes
   * query parameters.
   */
  waitForCode(state: string, opts: { timeoutMs: number; signal?: AbortSignal }): Promise<LoopbackCallback>
  close(): void
}

const STRICT_PORT_RETRY_MS = 200

const PAGE_OK = 'Authorization received. You can close this window and return to OrgAI.'
const PAGE_ERR = 'Authorization failed. You can close this window and return to OrgAI.'

function page(message: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>OrgAI</title></head><body><p>${message}</p></body></html>`
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * Listen on 127.0.0.1 (the given port when free, else an ephemeral one). `strict`: the given port or an
 * OAuthError('authorization'), for redirect URIs the user registered with a vendor.
 */
export async function startLoopback(opts: { port?: number; strict?: boolean } = {}): Promise<LoopbackServer> {
  interface Callback {
    code?: string
    state?: string
    iss?: string
    error?: string
    description?: string
  }
  let received: Callback | undefined
  let waiter: { state: string; settle(cb: Callback): void } | undefined
  let closed = false

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let url: URL
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      res.writeHead(400).end()
      return
    }
    if (req.method !== 'GET' || url.pathname !== '/callback') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Security-Policy': "default-src 'none'" }).end('Not found')
      return
    }
    const cb: Callback = {
      code: url.searchParams.get('code') ?? undefined,
      state: url.searchParams.get('state') ?? undefined,
      iss: url.searchParams.get('iss') ?? undefined,
      error: url.searchParams.get('error') ?? undefined,
      description: url.searchParams.get('error_description') ?? undefined
    }
    const stateOk = !!cb.state && (!waiter || sameString(cb.state, waiter.state))
    if (!stateOk) {
      res.writeHead(400, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'",
        'Cache-Control': 'no-store',
        Connection: 'close'
      })
      res.end(page(PAGE_ERR))
      return
    }
    const ok = !cb.error && !!cb.code
    res.writeHead(ok ? 200 : 400, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'",
      'Cache-Control': 'no-store',
      Connection: 'close'
    })
    res.end(page(ok ? PAGE_OK : PAGE_ERR), () => {
      if (waiter) waiter.settle(cb)
      else if (!received) received = cb
    })
  })

  const listen = (port: number): Promise<void> =>
    new Promise((resolve, reject) => {
      const onError = (e: Error): void => reject(e)
      server.once('error', onError)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', onError)
        resolve()
      })
    })
  if (opts.port) {
    try {
      await listen(opts.port)
    } catch {
      if (!opts.strict) await listen(0)
      else {
        // A superseded flow of our own may have closed this port a moment ago: retry once before giving up.
        await new Promise((r) => setTimeout(r, STRICT_PORT_RETRY_MS))
        const port = opts.port
        await listen(port).catch(() => {
          throw new OAuthError(
            'authorization',
            `OrgAI could not listen on 127.0.0.1:${port} for the sign-in redirect; another program is using that port. Close it and authorize again.`
          )
        })
      }
    }
  } else await listen(0)
  const port = (server.address() as AddressInfo).port

  const close = (): void => {
    if (closed) return
    closed = true
    server.close()
    server.closeIdleConnections?.()
    setTimeout(() => server.closeAllConnections?.(), 1000).unref()
  }

  return {
    redirectUri: `http://127.0.0.1:${port}/callback`,
    close,
    waitForCode(state, { timeoutMs, signal }) {
      return new Promise<LoopbackCallback>((resolve, reject) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        let done = false
        const finish = (fn: () => void): void => {
          if (done) return
          done = true
          if (timer) clearTimeout(timer)
          signal?.removeEventListener('abort', onAbort)
          waiter = undefined
          close()
          fn()
        }
        const onAbort = (): void => finish(() => reject(new OAuthError('callback', 'Authorization was cancelled.')))
        const settle = (cb: Callback): void =>
          finish(() => {
            if (cb.error) {
              const desc = cb.description ? `: ${cb.description.replace(/[^\w .,'-]/g, '').slice(0, 80)}` : ''
              reject(new OAuthError('callback', `Authorization was denied (${cb.error.replace(/[^\w.-]/g, '').slice(0, 40)}${desc}).`))
            } else if (!cb.code || !cb.state || !sameString(cb.state, state)) {
              reject(new OAuthError('callback', 'Authorization response did not match this request (state mismatch).'))
            } else resolve({ code: cb.code, ...(cb.iss !== undefined ? { iss: cb.iss } : {}) })
          })
        if (signal?.aborted) return onAbort()
        signal?.addEventListener('abort', onAbort, { once: true })
        timer = setTimeout(() => finish(() => reject(new OAuthError('callback', 'Authorization timed out.'))), timeoutMs)
        waiter = { state, settle }
        if (received && received.state && sameString(received.state, state)) settle(received)
        received = undefined
      })
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Token endpoint

async function postToken(
  step: 'token' | 'refresh',
  endpoint: string,
  form: Record<string, string | undefined>,
  secrets: string[],
  fetchImpl: FetchLike,
  now: () => number,
  allowLocal: boolean,
  tokenResponse: TokenRequestOptions['tokenResponse'] = 'standard'
): Promise<OAuthTokens> {
  const body = new URLSearchParams()
  for (const [k, v] of Object.entries(form)) if (v) body.set(k, v)
  const label = step === 'token' ? 'Token request' : 'Token refresh'
  if (!secureUrl(endpoint, allowLocal)) throw new OAuthError(step, `${label} failed: the token endpoint is not an acceptable https URL.`)
  let res: Response
  try {
    res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(HTTP_TIMEOUT_MS)
    })
  } catch (e) {
    throw new OAuthError(step, `${label} failed: ${excerpt((e as Error).message, secrets)}`)
  }
  let text: string
  try {
    text = await readCapped(res)
  } catch (e) {
    throw new OAuthError(step, `${label} failed: ${excerpt((e as Error).message, secrets)}`)
  }
  let parsed: Record<string, unknown> = {}
  try {
    const j: unknown = JSON.parse(text)
    if (j && typeof j === 'object') parsed = j as Record<string, unknown>
  } catch {
    parsed = Object.fromEntries(new URLSearchParams(text))
  }
  // Slack puts a user token under authed_user (oauth.v2.access); the user-token endpoint's shape is unverified.
  if (tokenResponse === 'slackUser' && typeof parsed.access_token !== 'string') {
    const nested = parsed.authed_user
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) parsed = { ...parsed, ...(nested as Record<string, unknown>) }
  }
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)
  const access = str(parsed.access_token)
  if (!res.ok || parsed.error || !access) {
    const detail = errorCode(parsed.error) ?? 'no access token in the response'
    throw new OAuthError(step, `${label} failed (HTTP ${res.status}): ${detail}`)
  }
  const expiresIn = Number(parsed.expires_in)
  const hasExpiry = parsed.expires_in !== undefined && parsed.expires_in !== '' && Number.isFinite(expiresIn)
  return {
    accessToken: access,
    ...(str(parsed.refresh_token) ? { refreshToken: str(parsed.refresh_token) } : {}),
    ...(hasExpiry ? { expiresAt: new Date(now() + expiresIn * 1000).toISOString() } : {}),
    ...(str(parsed.scope) ? { scope: str(parsed.scope) } : {})
  }
}

/** authorization_code grant with code_verifier, redirect_uri and resource (client_secret when the client has one). */
export async function exchangeCode(
  d: Pick<OAuthDiscovery, 'tokenEndpoint' | 'resource'>,
  client: OAuthClient,
  p: { code: string; verifier: string; redirectUri: string },
  fetchImpl: FetchLike,
  now: () => number = Date.now,
  opts: TokenRequestOptions = {}
): Promise<OAuthTokens> {
  return postToken(
    'token',
    d.tokenEndpoint,
    {
      grant_type: 'authorization_code',
      code: p.code,
      code_verifier: p.verifier,
      redirect_uri: p.redirectUri,
      client_id: client.clientId,
      resource: opts.sendResource === false ? undefined : d.resource,
      client_secret: client.clientSecret
    },
    [p.code, p.verifier, client.clientSecret ?? ''],
    fetchImpl,
    now,
    isLoopbackUrl(d.resource),
    opts.tokenResponse
  )
}

/**
 * refresh_token grant (resource, client_secret when stored). The result carries the rotated refresh token when
 * the server sent one, else the old one. Throws OAuthError('refresh').
 */
export async function refreshTokens(
  config: Pick<McpOAuthConfig, 'tokenEndpoint' | 'resource' | 'clientId'>,
  p: { refreshToken: string; clientSecret?: string } & TokenRequestOptions,
  fetchImpl: FetchLike,
  now: () => number = Date.now
): Promise<OAuthTokens> {
  if (!config.tokenEndpoint || !config.clientId) throw new OAuthError('refresh', 'Token refresh failed: the stored authorization is incomplete. Authorize again.')
  const t = await postToken(
    'refresh',
    config.tokenEndpoint,
    {
      grant_type: 'refresh_token',
      refresh_token: p.refreshToken,
      client_id: config.clientId,
      resource: p.sendResource === false ? undefined : config.resource,
      client_secret: p.clientSecret
    },
    [p.refreshToken, p.clientSecret ?? ''],
    fetchImpl,
    now,
    isLoopbackUrl(config.resource),
    p.tokenResponse
  )
  return { ...t, refreshToken: t.refreshToken ?? p.refreshToken }
}

// ---------------------------------------------------------------------------------------------------------------
// The flow

export interface AuthorizeFlowInput {
  /** The MCP server URL. */
  url: string
  /** The stored config: a client id (manual or dcr), a dcr redirectUri to reuse, endpoints from last time. */
  config?: McpOAuthConfig
  /** A newly entered client id (wins over the stored one; source 'manual'). */
  clientId?: string
  /**
   * The client secret to use: newly entered, else (legacy callers) the stored one. A secret that is not tied to a
   * newly entered clientId is treated as stored and is only used when the stored client belongs to the discovered
   * authorization server.
   */
  clientSecret?: string
  /** The stored client secret, kept apart from a newly entered one. Used only with a stored client of the same authorization server. */
  storedClientSecret?: string
  fetch: FetchLike
  /** Opens the authorization URL in the system browser (shell.openExternal in index.ts). */
  openExternal(url: string): Promise<void>
  signal?: AbortSignal
  /** Default 5 minutes. */
  timeoutMs?: number
  now?: () => number
  /** Tests inject a fake listener. Default startLoopback. */
  listen?: (opts: { port?: number; strict?: boolean }) => Promise<LoopbackServer>
  /** A connector preset's endpoints, scopes, extra parameters and fixed redirect port. */
  preset?: OAuthPreset
}

export interface AuthorizeFlowResult {
  /** The full non-secret config to store (endpoints, client id and source, scopes, authorizedAt, expiresAt, hasClientSecret). */
  config: McpOAuthConfig
  tokens: OAuthTokens
  /** A client secret to store (from DCR or newly entered); undefined = keep whatever is stored. */
  clientSecret?: string
}

/**
 * The whole interactive flow: discover, pick the client (entered id > stored id > DCR > OAuthError with
 * needsClientId), listen, open the browser, wait for the callback, exchange the code. Throws OAuthError.
 */
export async function runAuthorization(input: AuthorizeFlowInput): Promise<AuthorizeFlowResult> {
  const now = input.now ?? Date.now
  const listen = input.listen ?? startLoopback
  const preset = input.preset
  const d = await discoverWithPreset(input.url, input.fetch, preset)
  if (d.codeChallengeMethods && !d.codeChallengeMethods.includes('S256')) {
    throw new OAuthError('authorization', 'Authorization failed: the authorization server does not support PKCE S256.')
  }

  const entered = input.clientId?.trim()
  // A stored client (and its secret) belongs to one authorization server: never reuse it for another. OrgAI's own
  // device sign-in client ('builtin') has no redirect and is never used for a browser sign-in.
  const stored =
    input.config?.clientId && input.config.clientSource !== 'builtin' && input.config.authorizationServer === d.authorizationServer ? input.config : undefined
  const storedSecret = input.storedClientSecret ?? input.clientSecret
  let listener: LoopbackServer | undefined
  try {
    let client: OAuthClient
    let secretToStore: string | undefined
    let hasClientSecret = false
    // A fixed redirect for user-registered clients (connectors); DCR always registers the port it got.
    const manualListen = (): Promise<LoopbackServer> => listen(preset?.redirectPort ? { port: preset.redirectPort, strict: true } : {})
    if (entered) {
      listener = await manualListen()
      client = { clientId: entered, ...(input.clientSecret ? { clientSecret: input.clientSecret } : {}), source: 'manual' }
      secretToStore = input.clientSecret || undefined
      hasClientSecret = !!input.clientSecret
    } else if (stored && stored.clientSource !== 'dcr') {
      listener = await manualListen()
      client = { clientId: stored.clientId!, ...(storedSecret ? { clientSecret: storedSecret } : {}), source: 'manual' }
      hasClientSecret = !!storedSecret || !!stored.hasClientSecret
    } else if (stored && stored.redirectUri) {
      let port: number | undefined
      try {
        port = Number(new URL(stored.redirectUri).port) || undefined
      } catch {
        /* register anew */
      }
      listener = await listen({ port })
      if (listener.redirectUri === stored.redirectUri) {
        client = { clientId: stored.clientId!, ...(storedSecret ? { clientSecret: storedSecret } : {}), source: 'dcr', redirectUri: stored.redirectUri }
        hasClientSecret = !!storedSecret || !!stored.hasClientSecret
      } else {
        client = await registerClient(d, listener.redirectUri, input.fetch)
        secretToStore = client.clientSecret
        hasClientSecret = !!client.clientSecret
      }
    } else if (d.registrationEndpoint) {
      listener = await listen({})
      client = await registerClient(d, listener.redirectUri, input.fetch)
      secretToStore = client.clientSecret
      hasClientSecret = !!client.clientSecret
    } else {
      throw new OAuthError('registration', NEEDS_CLIENT_ID_MESSAGE, true)
    }

    const redirectUri = listener.redirectUri
    const { verifier, challenge } = createPkce()
    const state = b64url(randomBytes(16))
    const url = buildAuthorizeUrl(d, client, {
      redirectUri,
      state,
      challenge,
      scopes: d.scopes,
      ...(preset?.extraAuthParams ? { extraParams: preset.extraAuthParams } : {}),
      ...(preset?.sendResource === false ? { sendResource: false } : {})
    })
    const codeP = listener.waitForCode(state, { timeoutMs: input.timeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS, signal: input.signal })
    codeP.catch(() => {})
    try {
      await input.openExternal(url)
    } catch (e) {
      listener.close()
      throw new OAuthError('authorization', `Could not open the browser: ${excerpt((e as Error).message)}`)
    }
    const { code, iss } = await codeP
    // RFC 9207: check the issuer before the code goes anywhere. Exact string comparison, no normalisation.
    const expectedIssuer = d.issuer ?? d.authorizationServer
    if (iss === undefined) {
      if (d.issParameterSupported) {
        throw new OAuthError('callback', 'Authorization response did not identify its issuer (iss), which this authorization server promises to send. The code was not used.')
      }
    } else if (iss !== expectedIssuer) {
      throw new OAuthError('callback', `Authorization response came from a different issuer (${excerpt(iss)}) than the one this sign-in started with. The code was not used.`)
    }
    const tokens = await exchangeCode(d, client, { code, verifier, redirectUri }, input.fetch, now, {
      ...(preset?.sendResource === false ? { sendResource: false } : {}),
      ...(preset?.tokenResponse ? { tokenResponse: preset.tokenResponse } : {})
    })
    const config: McpOAuthConfig = {
      resource: d.resource,
      authorizationServer: d.authorizationServer,
      authorizationEndpoint: d.authorizationEndpoint,
      tokenEndpoint: d.tokenEndpoint,
      ...(d.registrationEndpoint ? { registrationEndpoint: d.registrationEndpoint } : {}),
      ...(d.scopes ? { scopes: d.scopes } : {}),
      clientId: client.clientId,
      clientSource: client.source,
      ...(client.source === 'dcr' ? { redirectUri: client.redirectUri } : {}),
      hasClientSecret,
      authorizedAt: new Date(now()).toISOString(),
      ...(tokens.expiresAt ? { expiresAt: tokens.expiresAt } : {})
    }
    return { config, tokens, ...(secretToStore ? { clientSecret: secretToStore } : {}) }
  } finally {
    listener?.close()
  }
}

/**
 * The state shown for a server. No config = 'notRequired'; config without an access token = 'notAuthorized'; an
 * access token past expiresAt with no refresh token = 'expired'; otherwise 'authorized' (an expired token with a
 * refresh token is refreshed before use).
 */
export function authStatusFrom(
  config: McpOAuthConfig | undefined,
  stored: { accessToken: boolean; refreshToken: boolean },
  now: number
): McpAuthStatus {
  if (!config) return { state: 'notRequired' }
  const extra = { ...(config.expiresAt ? { expiresAt: config.expiresAt } : {}), ...(config.account ? { account: config.account } : {}) }
  if (!stored.accessToken) return { state: 'notAuthorized' }
  const expires = config.expiresAt ? Date.parse(config.expiresAt) : NaN
  if (Number.isFinite(expires) && expires <= now && !stored.refreshToken) return { state: 'expired', ...extra }
  return { state: 'authorized', ...extra }
}
