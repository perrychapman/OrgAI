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
export function verificationLink(uri: string, host: string | undefined): string | undefined {
  if (typeof uri !== 'string' || typeof host !== 'string' || !host) return undefined
  try {
    const u = new URL(uri)
    if (u.protocol !== 'https:' || u.hostname !== host.toLowerCase() || u.port || u.username || u.password) return undefined
    return u.href
  } catch {
    return undefined
  }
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
 * The verification host of a server added from a device sign-in variant, from this bundle's catalog; undefined for any
 * other server, an unknown variant, or a variant only main's catalog has (ORGAI_MOCK_DEVICE_SIGNIN): the page then
 * stays plain text with no Open link.
 */
export function deviceHostOf(spec: { connectorId?: string; connectorVariant?: string }): string | undefined {
  const def = spec.connectorId ? connectorById(spec.connectorId) : undefined
  const v = def?.variants.find((x) => x.id === spec.connectorVariant)
  return v?.auth.kind === 'oauthDevice' ? v.auth.verificationHost : undefined
}

/** The personal access token variant to offer when OrgAI's app cannot sign in: same access first, else any token. */
export function tokenFallbackVariant(
  variants: readonly ConnectorVariant[],
  current: Pick<ConnectorVariant, 'readOnly'>
): ConnectorVariant | undefined {
  const tokens = variants.filter((v) => v.auth.kind === 'token')
  return tokens.find((v) => v.readOnly === current.readOnly) ?? tokens[0]
}
