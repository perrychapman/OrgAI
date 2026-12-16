import { connectorById } from '@shared/connectors'
import type { ConnectorAuth, ConnectorVariant, McpAuthStatus, McpAuthTarget, McpDeviceSignInUpdate, McpSignInErrorCode, McpTestResult } from '@shared/types'

/** Only https links from the catalog are ever opened. */
export function httpsUrl(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).protocol === 'https:' ? url : undefined
  } catch {
    return undefined
  }
}

/** Disconnect signs out (OAuth kinds), clears the stored token, or does not exist (no sign-in at all). */
export function disconnectKind(auth: ConnectorAuth): 'signOut' | 'clearToken' | 'none' {
  return auth.kind === 'token' ? 'clearToken' : auth.kind === 'none' ? 'none' : 'signOut'
}

/**
 * What connecting does after the library entry exists: store the token, open the browser sign-in, or nothing (a service
 * that needs no sign-in is connected as soon as it is added).
 */
export function connectStep(auth: ConnectorAuth): 'token' | 'authorize' | 'none' {
  return auth.kind === 'token' ? 'token' : auth.kind === 'none' ? 'none' : 'authorize'
}

/** The message for a sign-in that did not finish, or undefined when it succeeded or the user cancelled it. */
export function authFailure(status: McpAuthStatus, cancelled: boolean): string | undefined {
  if (status.state === 'authorized' || status.state === 'notRequired') return undefined
  if (cancelled) return undefined
  if (status.needsClientId) return status.error ?? 'This service needs its own sign-in app before OrgAI can connect.'
  return status.error ?? 'Sign-in did not finish. Try again.'
}

/** A failed check in plain words, with a hint to sign in again when the service asked for it. */
export function testFailure(result: McpTestResult, kind: ConnectorAuth['kind']): { message: string; hint?: string } {
  const message = result.error ?? 'The service did not answer.'
  if (result.needsAuthorization) {
    return { message, hint: kind === 'token' ? 'Save the token again.' : 'Sign in again: Disconnect, then sign in.' }
  }
  return { message }
}

/* ---------- Device sign-in ("Sign in with GitHub": a short code typed on the vendor's page) ---------- */

/** What the user can do after a device sign-in ended without a token. */
export type DeviceRecovery = 'retry' | 'useToken' | 'none'

/**
 * One surface's device sign-in. `attempt` numbers the sign-ins this surface started, so a late code or result of an
 * older one is ignored. A code is accepted once per attempt, only for the target that attempt started.
 */
export type DeviceSignInState =
  | { step: 'idle' }
  | { step: 'starting'; attempt: number; target: McpAuthTarget; startedAt: number }
  | {
      step: 'code'
      attempt: number
      target: McpAuthTarget
      startedAt: number
      userCode: string
      verificationUri: string
      expiresAt: number
      openedBrowser: boolean
    }
  | { step: 'done' }
  | { step: 'failed'; code?: McpSignInErrorCode; message: string; recovery: DeviceRecovery }

export type DeviceSignInAction =
  | { type: 'start'; attempt: number; target: McpAuthTarget; at: number }
  | { type: 'code'; update: McpDeviceSignInUpdate }
  | { type: 'result'; attempt: number; status: McpAuthStatus; service: string }
  /** The authorize call itself rejected (IPC failure): its message, already plain. */
  | { type: 'error'; attempt: number; message: string }
  /** The user cancelled, closed or picked another variant: back to the start at once (the cancelled result is ignored). */
  | { type: 'reset' }

export const DEVICE_IDLE: DeviceSignInState = { step: 'idle' }

/** A code stamped this long before the attempt started belongs to an older sign-in. */
const STALE_CODE_MS = 2000

/**
 * Bookkeeping of one surface's device sign-ins, free of React so it can be tested: which target is pending, the attempt
 * number, and whether the surface is gone. A sign-in that was only going to start after the surface unmounted (the
 * connector dialog closed while `connectors.add` was still running) never reaches IPC: `begin` refuses it.
 */
export interface DeviceRunGate {
  /** The surface is mounted (again). */
  mount: () => void
  /** The surface went away: refuse further starts and hand back the pending target, if any, to cancel. */
  dispose: () => McpAuthTarget | null
  /** Start an attempt: its number, or null when disposed or one is already pending (key repeat). */
  begin: (target: McpAuthTarget) => number | null
  /** The attempt's call settled. */
  end: (attempt: number) => void
  /** The user cancelled: the pending target to cancel (if any); a later result of that attempt is ignored. */
  cancel: () => McpAuthTarget | null
  /** The target of the pending attempt, if any. */
  pending: () => McpAuthTarget | null
  /** Is `attempt` still the current one? */
  current: (attempt: number) => boolean
}

export function createDeviceRunGate(): DeviceRunGate {
  let disposed = false
  let pending: McpAuthTarget | null = null
  let attempt = 0
  return {
    mount: () => {
      disposed = false
    },
    dispose: () => {
      disposed = true
      const t = pending
      pending = null
      return t
    },
    begin: (target) => {
      if (disposed || pending) return null
      pending = target
      attempt += 1
      return attempt
    },
    end: (n) => {
      if (attempt === n) pending = null
    },
    cancel: () => {
      const t = pending
      pending = null
      attempt += 1
      return t
    },
    pending: () => pending,
    current: (n) => attempt === n
  }
}

export function sameAuthTarget(a: McpAuthTarget, b: McpAuthTarget): boolean {
  if (!a || !b) return false
  if ('libraryId' in a) return 'libraryId' in b && a.libraryId === b.libraryId
  return 'projectId' in b && a.projectId === b.projectId && a.serverId === b.serverId
}

/** Pending: a sign-in this surface started has not resolved yet. */
export function devicePending(s: DeviceSignInState): s is Extract<DeviceSignInState, { step: 'starting' | 'code' }> {
  return s.step === 'starting' || s.step === 'code'
}

export function deviceSignInReducer(s: DeviceSignInState, a: DeviceSignInAction): DeviceSignInState {
  switch (a.type) {
    case 'start':
      return { step: 'starting', attempt: a.attempt, target: a.target, startedAt: a.at }
    case 'code': {
      const u = a.update
      if (s.step !== 'starting' || !u || !sameAuthTarget(u.target, s.target)) return s
      // Stamped by main, compared with this window's clock: the two processes' clocks differ by a few milliseconds (a
      // strict "at >= start" dropped the code of the third mock sign-in in a row on Windows), so a code only counts as an
      // older sign-in's when it is stamped well before this attempt began.
      if (typeof u.at === 'number' && u.at < s.startedAt - STALE_CODE_MS) return s
      if (typeof u.userCode !== 'string' || !u.userCode || typeof u.verificationUri !== 'string') return s
      return {
        step: 'code',
        attempt: s.attempt,
        target: s.target,
        startedAt: s.startedAt,
        userCode: u.userCode,
        verificationUri: u.verificationUri,
        expiresAt: u.expiresAt,
        openedBrowser: u.openedBrowser === true
      }
    }
    case 'result': {
      if (!devicePending(s) || s.attempt !== a.attempt) return s
      if (a.status.state === 'authorized' || a.status.state === 'notRequired') return { step: 'done' }
      const f = deviceFailure(a.status, a.service)
      return f ? { step: 'failed', ...f } : DEVICE_IDLE
    }
    case 'error':
      if (!devicePending(s) || s.attempt !== a.attempt) return s
      return { step: 'failed', message: a.message, recovery: 'retry' }
    case 'reset':
      return DEVICE_IDLE
  }
}

/**
 * The plain sentence and next step for a device sign-in that ended without a token, or undefined when it should end
 * quietly (the user cancelled, or a newer sign-in took over).
 */
export function deviceFailure(
  status: McpAuthStatus,
  service: string
): { code?: McpSignInErrorCode; message: string; recovery: DeviceRecovery } | undefined {
  const code = status.errorCode
  const fallback = status.error || 'Sign-in did not finish. Try again.'
  switch (code) {
    case 'cancelled':
    case 'superseded':
      return undefined
    case 'expired':
      return { code, message: 'The sign-in code expired before it was entered. Try again for a new code.', recovery: 'retry' }
    case 'declined':
      return { code, message: `Access was declined on ${service}, so nothing was connected.`, recovery: 'retry' }
    case 'deviceFlowDisabled':
    case 'badClientId':
      return {
        code,
        message: `This is a problem with OrgAI's sign-in app for ${service}, not with your account. Use a personal access token instead.`,
        recovery: 'useToken'
      }
    case 'network':
      return { code, message: `Could not reach ${service}. Check your connection and try again.`, recovery: 'retry' }
    case 'surfaceRefused':
      return { code, message: fallback, recovery: 'none' }
    default:
      return { ...(code ? { code } : {}), message: fallback, recovery: 'retry' }
  }
}

/**
 * The verification page as a link, only when it is https on exactly the variant's verification host (no credentials,
 * no port). Anything else stays plain text: never a link built from an unchecked string.
 */
export function verificationLink(uri: string, host: string | undefined, path: string | undefined): string | undefined {
  if (typeof uri !== 'string' || typeof host !== 'string' || !host || typeof path !== 'string' || !path) return undefined
  // Same rule as main's checkVerificationUri: no control or space characters, no bare '?', no fragment.
  if (/[\p{Cc}\p{Cf}\s]/u.test(uri) || uri.includes('?')) return undefined
  try {
    const u = new URL(uri)
    if (u.protocol !== 'https:' || u.hostname !== host.toLowerCase() || u.port || u.username || u.password) return undefined
    if (u.pathname !== path || u.search || u.hash) return undefined
    return u.href
  } catch {
    return undefined
  }
}

/** The one page a device sign-in code may be typed on (a variant's verificationHost and verificationPath). */
export interface DevicePage {
  host: string
  path: string
}

/** The code for a screen reader, one character at a time: "MOCK-2468" -> "M O C K dash 2 4 6 8". */
export function spelledCode(code: string): string {
  return code
    .split('')
    .map((c) => (c === '-' ? 'dash' : c))
    .join(' ')
}

/** The quiet expiry line: whole minutes rounded up, never announced on its own. */
export function deviceExpiryWords(expiresAt: number, now: number): string {
  const left = expiresAt - now
  if (!Number.isFinite(left) || left <= 0) return 'This code has expired.'
  if (left < 60_000) return 'Expires in less than a minute.'
  return `Expires in ${Math.ceil(left / 60_000)} min.`
}

/** True once the code's expiry time has passed (the sign-in resolves 'expired' shortly after). */
export function deviceCodeExpired(s: DeviceSignInState, now: number): boolean {
  return s.step === 'code' && now >= s.expiresAt
}

/**
 * The verification page (host and path) of a server added from a device sign-in variant, from this bundle's catalog;
 * undefined for any other server, an unknown variant, or a variant only main's catalog has (ORGAI_MOCK_DEVICE_SIGNIN):
 * the page then stays plain text with no Open link.
 */
export function deviceHostOf(spec: { connectorId?: string; connectorVariant?: string }): DevicePage | undefined {
  const def = spec.connectorId ? connectorById(spec.connectorId) : undefined
  return devicePageOf(def?.variants.find((x) => x.id === spec.connectorVariant))
}

/** The page a variant's device sign-in code is typed on, or undefined for a variant that is not a device sign-in. */
export function devicePageOf(variant: Pick<ConnectorVariant, 'auth'> | undefined): DevicePage | undefined {
  const a = variant?.auth
  return a?.kind === 'oauthDevice' ? { host: a.verificationHost, path: a.verificationPath } : undefined
}

/**
 * The personal access token variant to offer when OrgAI's app cannot sign in: only one with the same access (never
 * quietly widen a read-only choice to full access); none means no button.
 */
export function tokenFallbackVariant(
  variants: readonly ConnectorVariant[],
  current: Pick<ConnectorVariant, 'readOnly'>
): ConnectorVariant | undefined {
  return variants.find((v) => v.auth.kind === 'token' && v.readOnly === current.readOnly)
}

/**
 * A saved sign-in failure (the library entry's auth status) in the same words the dialog shows right after the attempt:
 * a device sign-in's error code maps through `deviceFailure`; anything else keeps main's sentence.
 */
export function savedFailureWords(auth: Pick<McpAuthStatus, 'state' | 'error' | 'errorCode'> | undefined, service: string): string | undefined {
  if (!auth || auth.state !== 'error') return undefined
  if (auth.errorCode) return deviceFailure({ state: 'error', error: auth.error, errorCode: auth.errorCode }, service)?.message
  return auth.error
}
