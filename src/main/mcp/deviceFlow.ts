/**
 * OAuth device sign-in (RFC 8628) for connectors with auth kind 'oauthDevice' (OrgAI's own app, a public client id,
 * no client secret, no redirect). McpService.authorize drives it; this module only talks to the vendor and decides.
 *
 * 1. POST the device authorization endpoint (client_id, scope). The answer is untrusted: every field is bounded, the
 *    user code must be letters, digits and '-', and verification_uri must be https on exactly the preset's host (no
 *    credentials, no port, no fragment) before anything is shown or opened. verification_uri_complete is never used.
 * 2. Hand the code to `onCode` (the surface that started the sign-in shows it).
 * 3. Poll the token endpoint every `interval` seconds (default 5; slow_down adds 5) until a token, a final error, the
 *    code's expiry or the signal (cancel, a newer sign-in, quit). A few transient network failures are retried.
 *
 * Never logs. Errors are DeviceFlowError with a McpSignInErrorCode and a fixed plain sentence: no response text, no
 * device code and no token ever reaches a message. fetch, clock and sleep are injected (deviceFlow.test.ts).
 *
 * GitHub facts behind this (endpoints, error codes, slow_down +5 s, tokens of an OAuth App not expiring) come from
 * GitHub's docs as remembered when this was written; unverified against the live service.
 */
import type { McpSignInErrorCode } from '../../shared/types'
import { isPrivateHost, readCapped, type FetchLike, type OAuthTokens } from './oauth'

export interface DeviceFlowConfig {
  clientId: string
  scopes: readonly string[]
  deviceAuthorizationEndpoint: string
  tokenEndpoint: string
  /** verification_uri must be https on exactly this host. */
  verificationHost: string
  /** ...and exactly this path (e.g. '/login/device'), with no query. Omitted: any path (tests of other checks only). */
  verificationPath?: string
}

/** What the user needs, already checked and cleaned. */
export interface DeviceCode {
  userCode: string
  verificationUri: string
  /** Epoch ms. */
  expiresAt: number
}

export interface DeviceFlowDeps {
  fetch: FetchLike
  now: () => number
  /** Resolves after `ms` or as soon as `signal` aborts (never rejects). */
  sleep: (ms: number, signal: AbortSignal) => Promise<void>
  signal: AbortSignal
  /** Called once, after the checks, before polling starts. A throw stops the sign-in. */
  onCode: (code: DeviceCode) => void | Promise<void>
}

export class DeviceFlowError extends Error {
  constructor(
    readonly code: McpSignInErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'DeviceFlowError'
  }
}

export const DEVICE_MAX_BODY_BYTES = 16 * 1024
/** Longest code life honoured (GitHub answers 900 s); a longer expires_in is cut to this. */
export const DEVICE_MAX_EXPIRES_S = 1800
/** Longest token life honoured (10 years in seconds); anything longer, or not a positive number, means no expiry. */
export const DEVICE_MAX_TOKEN_EXPIRES_S = 10 * 365 * 24 * 3600
export const DEVICE_DEFAULT_INTERVAL_S = 5
/** Longest wait between polls, whatever the server asks (interval or repeated slow_down). */
export const DEVICE_MAX_INTERVAL_S = 60
/** Consecutive poll requests that may fail on the network before the sign-in gives up. */
export const DEVICE_MAX_NETWORK_RETRIES = 3
const HTTP_TIMEOUT_MS = 15_000
const USER_CODE_MAX = 32
const URI_MAX = 256
const DEVICE_CODE_MAX = 1024
const TOKEN_MAX = 4096

/** The plain sentence for each outcome. `service` is the connector's name, e.g. "GitHub". */
export function deviceSignInMessage(code: McpSignInErrorCode, service: string): string {
  switch (code) {
    case 'expired':
      return `The sign-in code expired before ${service} confirmed it. Start the sign-in again.`
    case 'declined':
      return `Access was declined on ${service}. Nothing was saved.`
    case 'deviceFlowDisabled':
      return `${service} has not turned on device sign-in for OrgAI's app. Use a personal access token for now.`
    case 'badClientId':
      return `${service} did not recognise OrgAI's app. Use a personal access token for now.`
    case 'network':
      return `Could not reach ${service}. Check your internet connection, then try again.`
    case 'badResponse':
      return `${service} answered in a way OrgAI could not use. Try again later.`
    case 'badVerificationHost':
      return `${service} sent a sign-in page that is not on its own site, so OrgAI stopped the sign-in.`
    case 'cancelled':
      return 'Sign-in was cancelled.'
    case 'superseded':
      return 'Sign-in was cancelled: another sign-in started.'
    case 'surfaceRefused':
      return `Sign in to ${service} from the OrgAI window or with orgai mcp auth in a terminal.`
  }
}

/** Remove control and format characters (C0, C1, bidi overrides, zero-width) and cap the length. */
export function cleanDisplay(value: string, max: number): string {
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, max)
}

/**
 * verification_uri when it is https on exactly `host` (lowercase, no trailing dot), with no credentials, no explicit
 * port, no fragment and at most 256 chars; undefined otherwise.
 */
export function checkVerificationUri(raw: unknown, host: string, path?: string): string | undefined {
  if (typeof raw !== 'string' || raw.length > URI_MAX || /[\p{Cc}\p{Cf}\s]/u.test(raw)) return undefined
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return undefined
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash) return undefined
  if (u.hostname !== host.toLowerCase()) return undefined
  // A bare '?' leaves search empty but is still in href, so test the raw text too.
  if (path !== undefined && (u.pathname !== path || u.search || raw.includes('?'))) return undefined
  return u.href.length <= URI_MAX ? u.href : undefined
}

function publicHttps(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && !u.username && !u.password && !isPrivateHost(u.hostname)
  } catch {
    return false
  }
}

const printable = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && /^[\x21-\x7e]+$/.test(v)

/** An error code from a body, sanitized. */
function errorOf(body: Record<string, unknown> | undefined): string | undefined {
  const e = body?.error
  return typeof e === 'string' ? e.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64) : undefined
}

/** Errors both endpoints can answer with, as an outcome; undefined for codes the caller handles itself. */
function finalCode(error: string | undefined): McpSignInErrorCode {
  switch (error) {
    case 'expired_token':
      return 'expired'
    case 'access_denied':
      return 'declined'
    case 'device_flow_disabled':
      return 'deviceFlowDisabled'
    case 'incorrect_client_credentials':
    case 'invalid_client':
    case 'unauthorized_client':
      return 'badClientId'
    default:
      // unsupported_grant_type, incorrect_device_code, invalid_grant, anything unknown.
      return 'badResponse'
  }
}

interface Answer {
  status: number
  body: Record<string, unknown> | undefined
}

/** POST a form and read a bounded JSON object. Throws DeviceFlowError 'network' / 'badResponse' / 'cancelled'. */
async function postForm(url: string, form: Record<string, string>, deps: DeviceFlowDeps, service: string): Promise<Answer> {
  const fail = (code: McpSignInErrorCode): DeviceFlowError => new DeviceFlowError(deps.signal.aborted ? 'cancelled' : code, deviceSignInMessage(deps.signal.aborted ? 'cancelled' : code, service))
  let res: Response
  try {
    res = await deps.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(form).toString(),
      redirect: 'error',
      signal: AbortSignal.any([deps.signal, AbortSignal.timeout(HTTP_TIMEOUT_MS)])
    })
  } catch {
    throw fail('network')
  }
  let text: string
  try {
    text = await readCapped(res, DEVICE_MAX_BODY_BYTES)
  } catch (e) {
    throw fail(e instanceof Error && e.message === 'response too large' ? 'badResponse' : 'network')
  }
  let body: Record<string, unknown> | undefined
  try {
    const j: unknown = JSON.parse(text)
    if (j && typeof j === 'object' && !Array.isArray(j)) body = j as Record<string, unknown>
  } catch {
    body = undefined
  }
  return { status: res.status, body }
}

/** Run the whole device sign-in. Resolves with the tokens; throws DeviceFlowError. */
export async function runDeviceFlow(cfg: DeviceFlowConfig, deps: DeviceFlowDeps, service = 'the service'): Promise<OAuthTokens> {
  const err = (code: McpSignInErrorCode): DeviceFlowError => new DeviceFlowError(code, deviceSignInMessage(code, service))
  const cancelled = (): DeviceFlowError => err('cancelled')
  if (!publicHttps(cfg.deviceAuthorizationEndpoint) || !publicHttps(cfg.tokenEndpoint)) throw err('badResponse')
  if (!cfg.clientId) throw err('badClientId')
  if (deps.signal.aborted) throw cancelled()

  // 1. The device code.
  const started = deps.now()
  const first = await postForm(cfg.deviceAuthorizationEndpoint, { client_id: cfg.clientId, scope: cfg.scopes.join(' ') }, deps, service)
  if (deps.signal.aborted) throw cancelled()
  const b = first.body
  const firstError = errorOf(b)
  if (firstError) throw err(finalCode(firstError))
  // Unverified: what GitHub answers for an unknown client id without an error field; a 401 / 404 reads as that.
  if (first.status === 401 || first.status === 404) throw err('badClientId')
  if (first.status < 200 || first.status >= 300 || !b) throw err('badResponse')
  const deviceCode = b.device_code
  if (!printable(deviceCode, DEVICE_CODE_MAX)) throw err('badResponse')
  const userCode = typeof b.user_code === 'string' ? b.user_code.trim() : ''
  if (!/^[A-Za-z0-9-]+$/.test(userCode) || userCode.length > USER_CODE_MAX) throw err('badResponse')
  if (typeof b.verification_uri !== 'string') throw err('badResponse')
  const verificationUri = checkVerificationUri(b.verification_uri, cfg.verificationHost, cfg.verificationPath)
  if (!verificationUri) throw err('badVerificationHost')
  const expiresIn = Number(b.expires_in)
  if (typeof b.expires_in !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0) throw err('badResponse')
  const expiresAt = started + Math.min(expiresIn, DEVICE_MAX_EXPIRES_S) * 1000
  const askedInterval = Number(b.interval)
  let intervalS =
    typeof b.interval === 'number' && Number.isFinite(askedInterval) && askedInterval > 0
      ? Math.min(Math.max(askedInterval, 1), DEVICE_MAX_INTERVAL_S)
      : DEVICE_DEFAULT_INTERVAL_S

  // 2. Show it.
  await deps.onCode({ userCode: cleanDisplay(userCode, USER_CODE_MAX), verificationUri: cleanDisplay(verificationUri, URI_MAX), expiresAt })

  // 3. Poll.
  let networkFailures = 0
  for (;;) {
    if (deps.signal.aborted) throw cancelled()
    const left = expiresAt - deps.now()
    if (left <= 0) throw err('expired')
    await deps.sleep(Math.min(intervalS * 1000, left), deps.signal)
    if (deps.signal.aborted) throw cancelled()
    if (deps.now() >= expiresAt) throw err('expired')
    let answer: Answer
    try {
      answer = await postForm(
        cfg.tokenEndpoint,
        { client_id: cfg.clientId, device_code: deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' },
        deps,
        service
      )
    } catch (e) {
      if (e instanceof DeviceFlowError && e.code === 'network' && ++networkFailures < DEVICE_MAX_NETWORK_RETRIES) continue
      throw e
    }
    networkFailures = 0
    if (deps.signal.aborted) throw cancelled()
    const body = answer.body
    const error = errorOf(body)
    if (error === 'authorization_pending') continue
    if (error === 'slow_down') {
      const asked = Number(body?.interval)
      const next = typeof body?.interval === 'number' && Number.isFinite(asked) && asked > intervalS ? asked : intervalS + 5
      intervalS = Math.min(next, DEVICE_MAX_INTERVAL_S)
      continue
    }
    if (error) throw err(finalCode(error))
    if (answer.status < 200 || answer.status >= 300 || !body) throw err('badResponse')
    const access = body.access_token
    if (!printable(access, TOKEN_MAX)) throw err('badResponse')
    const refresh = body.refresh_token
    if (refresh !== undefined && !printable(refresh, TOKEN_MAX)) throw err('badResponse')
    const tokenExpires = Number(body.expires_in)
    // Only a finite positive number up to 10 years counts; anything else is no expiry (a huge value would also make
    // toISOString throw).
    const hasExpiry = typeof body.expires_in === 'number' && Number.isFinite(tokenExpires) && tokenExpires > 0 && tokenExpires <= DEVICE_MAX_TOKEN_EXPIRES_S
    const scope = typeof body.scope === 'string' ? cleanDisplay(body.scope, 1024) : undefined
    return {
      accessToken: access,
      ...(refresh !== undefined ? { refreshToken: refresh } : {}),
      ...(hasExpiry ? { expiresAt: new Date(deps.now() + tokenExpires * 1000).toISOString() } : {}),
      ...(scope ? { scope } : {})
    }
  }
}

/** The real sleep: resolves after `ms`, or at once when the signal aborts. */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const done = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, Math.max(0, ms))
    signal.addEventListener('abort', done, { once: true })
  })
}
