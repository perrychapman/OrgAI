import { describe, expect, it } from 'vitest'
import { githubConnector } from '@shared/connectors'
import type { McpAuthStatus, McpDeviceSignInUpdate, McpSignInErrorCode } from '@shared/types'
import {
  DEVICE_IDLE,
  type DeviceSignInState,
  authFailure,
  connectStep,
  createDeviceRunGate,
  deviceCodeExpired,
  deviceExpiryWords,
  deviceFailure,
  deviceHostOf,
  devicePageOf,
  devicePending,
  deviceSignInReducer,
  disconnectKind,
  httpsUrl,
  savedFailureWords,
  spelledCode,
  testFailure,
  tokenFallbackVariant,
  verificationLink
} from './connectorFlow'

describe('connectorFlow', () => {
  it('opens only https links', () => {
    expect(httpsUrl('https://docs.slack.dev/x')).toBe('https://docs.slack.dev/x')
    expect(httpsUrl('http://x.dev')).toBeUndefined()
    expect(httpsUrl('javascript:alert(1)')).toBeUndefined()
    expect(httpsUrl(undefined)).toBeUndefined()
  })
  it('picks the disconnect action by auth kind', () => {
    expect(disconnectKind({ kind: 'oauth' })).toBe('signOut')
    expect(disconnectKind({ kind: 'token', header: 'A', label: 'T', help: '' })).toBe('clearToken')
    expect(disconnectKind({ kind: 'none' })).toBe('none')
  })
  it('connects by auth kind: a service with no sign-in needs no browser and no token', () => {
    expect(connectStep({ kind: 'none' })).toBe('none')
    expect(connectStep({ kind: 'oauth' })).toBe('authorize')
    expect(connectStep({ kind: 'oauthClient', consoleUrl: 'https://x.y', clientSecret: 'required' })).toBe('authorize')
    expect(connectStep({ kind: 'token', header: 'A', label: 'T', help: '' })).toBe('token')
  })
  it('reports sign-in failures but not cancels or successes', () => {
    expect(authFailure({ state: 'authorized' }, false)).toBeUndefined()
    expect(authFailure({ state: 'notRequired' }, false)).toBeUndefined()
    expect(authFailure({ state: 'error', error: 'Authorization was cancelled.' }, true)).toBeUndefined()
    expect(authFailure({ state: 'error', error: 'Port busy' }, false)).toBe('Port busy')
    expect(authFailure({ state: 'error' }, false)).toMatch(/Try again/)
    expect(authFailure({ state: 'error', needsClientId: true }, false)).toMatch(/sign-in app/)
  })
  it('hints at signing in again', () => {
    expect(testFailure({ ok: false, error: 'x', needsAuthorization: true }, 'oauth').hint).toMatch(/Disconnect/)
    expect(testFailure({ ok: false }, 'oauth')).toEqual({ message: 'The service did not answer.' })
  })
})

describe('device sign-in flow', () => {
  const T = { libraryId: 'lib-1' }
  const OTHER = { libraryId: 'lib-2' }
  const START = 1_000_000
  const update = (over: Partial<McpDeviceSignInUpdate> = {}): McpDeviceSignInUpdate => ({
    target: T,
    userCode: 'MOCK-2468',
    verificationUri: 'https://github.com/login/device',
    expiresAt: START + 900_000,
    openedBrowser: false,
    at: START + 10,
    ...over
  })
  const started = (): DeviceSignInState => deviceSignInReducer(DEVICE_IDLE, { type: 'start', attempt: 1, target: T, at: START })
  const withCode = (): DeviceSignInState => deviceSignInReducer(started(), { type: 'code', update: update() })
  const resultOf = (s: DeviceSignInState, status: McpAuthStatus, attempt = 1): DeviceSignInState =>
    deviceSignInReducer(s, { type: 'result', attempt, status, service: 'GitHub' })
  const err = (errorCode: McpSignInErrorCode): McpAuthStatus => ({ state: 'error', error: `main says ${errorCode}`, errorCode })

  it('starts, takes the code for its own target and keeps the strings as given', () => {
    const s = withCode()
    expect(s).toMatchObject({ step: 'code', userCode: 'MOCK-2468', verificationUri: 'https://github.com/login/device', openedBrowser: false })
    expect(devicePending(s)).toBe(true)
    // A markup-looking code is data: kept verbatim for a text node, never parsed.
    const odd = deviceSignInReducer(started(), { type: 'code', update: update({ userCode: '<b>X</b>' }) })
    expect(odd.step === 'code' && odd.userCode).toBe('<b>X</b>')
  })

  it('ignores a code for another target, one before any start, a second code and a stale one', () => {
    expect(deviceSignInReducer(started(), { type: 'code', update: update({ target: OTHER }) }).step).toBe('starting')
    expect(deviceSignInReducer(started(), { type: 'code', update: update({ target: { projectId: 'p', serverId: 'lib-1' } }) }).step).toBe('starting')
    expect(deviceSignInReducer(DEVICE_IDLE, { type: 'code', update: update() })).toBe(DEVICE_IDLE)
    const s = withCode()
    expect(deviceSignInReducer(s, { type: 'code', update: update({ userCode: 'NEW-0000' }) })).toBe(s)
    expect(deviceSignInReducer(started(), { type: 'code', update: update({ at: START - 60_000 }) }).step).toBe('starting')
    expect(deviceSignInReducer(started(), { type: 'code', update: update({ userCode: '' }) }).step).toBe('starting')
  })

  it('maps every error code to a sentence and a next step', () => {
    const cases: Array<[McpSignInErrorCode, RegExp | null, string | null]> = [
      ['expired', /expired/, 'retry'],
      ['declined', /declined on GitHub, so nothing was connected/, 'retry'],
      ['deviceFlowDisabled', /problem with OrgAI's sign-in app for GitHub.*personal access token/, 'useToken'],
      ['badClientId', /problem with OrgAI's sign-in app for GitHub.*personal access token/, 'useToken'],
      ['network', /Could not reach GitHub/, 'retry'],
      ['badResponse', /main says badResponse/, 'retry'],
      ['badVerificationHost', /main says badVerificationHost/, 'retry'],
      ['surfaceRefused', /main says surfaceRefused/, 'none'],
      ['cancelled', null, null],
      ['superseded', null, null]
    ]
    for (const [code, message, recovery] of cases) {
      const s = resultOf(withCode(), err(code))
      if (message === null) {
        expect(s, code).toBe(DEVICE_IDLE)
        expect(deviceFailure(err(code), 'GitHub'), code).toBeUndefined()
      } else {
        expect(s.step, code).toBe('failed')
        if (s.step === 'failed') {
          expect(s.message, code).toMatch(message)
          expect(s.recovery, code).toBe(recovery)
          expect(s.code, code).toBe(code)
        }
      }
    }
    // No code (a browser sign-in) keeps main's sentence, or a plain default.
    expect(deviceFailure({ state: 'error', error: 'Nope.' }, 'GitHub')).toEqual({ message: 'Nope.', recovery: 'retry' })
    expect(deviceFailure({ state: 'error' }, 'GitHub')?.message).toBe('Sign-in did not finish. Try again.')
  })

  it('a success ends done, also straight from starting', () => {
    expect(resultOf(withCode(), { state: 'authorized', account: 'mock@example.com' }).step).toBe('done')
    expect(resultOf(started(), { state: 'authorized' }).step).toBe('done')
  })

  it('cancel goes back to the start and the late cancelled result of that attempt changes nothing', () => {
    const s = deviceSignInReducer(withCode(), { type: 'reset' })
    expect(s).toBe(DEVICE_IDLE)
    expect(resultOf(s, err('cancelled'))).toBe(DEVICE_IDLE)
    expect(resultOf(s, err('expired'))).toBe(DEVICE_IDLE)
  })

  it("an older attempt's result never lands on a newer one", () => {
    const second = deviceSignInReducer(withCode(), { type: 'start', attempt: 2, target: T, at: START + 5000 })
    expect(resultOf(second, err('superseded'), 1)).toBe(second)
    expect(resultOf(second, { state: 'authorized' }, 1)).toBe(second)
    expect(deviceSignInReducer(second, { type: 'error', attempt: 1, message: 'x' })).toBe(second)
    expect(deviceSignInReducer(second, { type: 'error', attempt: 2, message: 'IPC failed' })).toEqual({ step: 'failed', message: 'IPC failed', recovery: 'retry' })
  })

  it('spells the code for a screen reader', () => {
    expect(spelledCode('MOCK-2468')).toBe('M O C K dash 2 4 6 8')
  })

  it('expiry: minutes rounded up, under a minute, then expired', () => {
    expect(deviceExpiryWords(START + 900_000, START)).toBe('Expires in 15 min.')
    expect(deviceExpiryWords(START + 61_000, START)).toBe('Expires in 2 min.')
    expect(deviceExpiryWords(START + 60_000, START)).toBe('Expires in 1 min.')
    expect(deviceExpiryWords(START + 59_999, START)).toBe('Expires in less than a minute.')
    expect(deviceExpiryWords(START, START)).toBe('This code has expired.')
    expect(deviceExpiryWords(Number.NaN, START)).toBe('This code has expired.')
    expect(deviceCodeExpired(withCode(), START + 900_000)).toBe(true)
    expect(deviceCodeExpired(withCode(), START + 899_999)).toBe(false)
    expect(deviceCodeExpired(started(), START + 10_000_000)).toBe(false)
  })

  it('links the verification page only when it is https on exactly the variant host and path', () => {
    const link = (uri: string, host?: string | null, path?: string | null): string | undefined =>
      verificationLink(uri, host === null ? undefined : (host ?? 'github.com'), path === null ? undefined : (path ?? '/login/device'))
    expect(link('https://github.com/login/device')).toBe('https://github.com/login/device')
    for (const bad of [
      'http://github.com/login/device',
      'https://github.com.evil.example/login/device',
      'https://evil.example/github.com',
      'https://user:pw@github.com/login/device',
      'https://github.com:8443/login/device',
      // The path, query and fragment must match main's check too.
      'https://github.com/',
      'https://github.com/login/oauth/authorize',
      'https://github.com/login/device/',
      'https://github.com/login/device?client_id=x',
      'https://github.com/login/device?',
      'https://github.com/login/device#code',
      'https://github.com/login/device\n',
      'javascript:alert(1)',
      'not a url',
      ''
    ]) {
      expect(link(bad), bad).toBeUndefined()
    }
    expect(link('https://github.com/login/device', null)).toBeUndefined()
    expect(link('https://github.com/login/device', '')).toBeUndefined()
    // No path to compare with: no link, never "any path on the host".
    expect(link('https://github.com/login/device', 'github.com', null)).toBeUndefined()
    expect(link('https://github.com/login/device', 'github.com', '')).toBeUndefined()
  })

  it('offers only a token variant with the same access, otherwise no button', () => {
    const gh = githubConnector('Ov23liAbCdEf123')
    expect(tokenFallbackVariant(gh.variants, { readOnly: true })?.id).toBe('readonly')
    expect(tokenFallbackVariant(gh.variants, { readOnly: false })?.id).toBe('full')
    // Never widen read-only to full access, or narrow full to read-only, on the user's behalf.
    expect(tokenFallbackVariant(gh.variants.filter((v) => v.id !== 'full'), { readOnly: false })).toBeUndefined()
    expect(tokenFallbackVariant(gh.variants.filter((v) => v.id !== 'readonly'), { readOnly: true })).toBeUndefined()
    expect(tokenFallbackVariant([], { readOnly: true })).toBeUndefined()
  })

  it('finds the verification page (host and path) only for a device sign-in variant in this catalog', () => {
    expect(deviceHostOf({ connectorId: 'github', connectorVariant: 'readonly' })).toBeUndefined()
    // The shipped catalogue has the client id, so the sign-in variants are in it.
    expect(deviceHostOf({ connectorId: 'github', connectorVariant: 'signin-readonly' })).toEqual({ host: 'github.com', path: '/login/device' })
    expect(deviceHostOf({})).toBeUndefined()
    // With a client id the variant carries host and path, and a token variant carries none.
    const gh = githubConnector('Ov23liAbCdEf123')
    expect(devicePageOf(gh.variants.find((v) => v.id === 'signin-readonly'))).toEqual({ host: 'github.com', path: '/login/device' })
    expect(devicePageOf(gh.variants.find((v) => v.id === 'readonly'))).toBeUndefined()
    expect(devicePageOf(undefined)).toBeUndefined()
  })

  it('a code stamped well before the attempt began is stale; clock jitter of a few milliseconds is not', () => {
    // Main and the window are two processes: their clocks can differ by a few ms (a strict at >= start lost a real code),
    // so only a stamp more than 2 s before the start belongs to an older sign-in.
    expect(deviceSignInReducer(started(), { type: 'code', update: update({ at: START - 2001 }) }).step).toBe('starting')
    expect(deviceSignInReducer(started(), { type: 'code', update: update({ at: START - 60_000 }) }).step).toBe('starting')
    expect(deviceSignInReducer(started(), { type: 'code', update: update({ at: START - 20 }) }).step).toBe('code')
    expect(deviceSignInReducer(started(), { type: 'code', update: update({ at: START + 1 }) }).step).toBe('code')
  })

  it('says the same words for a saved failure as right after the attempt', () => {
    const saved: McpAuthStatus = { state: 'error', error: "GitHub has not turned on device sign-in for OrgAI's app. Use a personal access token for now.", errorCode: 'deviceFlowDisabled' }
    expect(savedFailureWords(saved, 'GitHub')).toBe(deviceFailure(saved, 'GitHub')?.message)
    expect(savedFailureWords(saved, 'GitHub')).toMatch(/problem with OrgAI's sign-in app for GitHub/)
    expect(savedFailureWords({ state: 'error', error: 'Port busy' }, 'Notion')).toBe('Port busy')
    expect(savedFailureWords({ state: 'authorized' }, 'GitHub')).toBeUndefined()
    expect(savedFailureWords(undefined, 'GitHub')).toBeUndefined()
    // A saved cancel is not a failure to show.
    expect(savedFailureWords({ state: 'error', errorCode: 'cancelled' }, 'GitHub')).toBeUndefined()
  })
})

describe('device run gate', () => {
  const T = { libraryId: 'lib-1' }
  const T2 = { libraryId: 'lib-2' }

  it('refuses a second start while one is pending (key repeat) and numbers the attempts', () => {
    const g = createDeviceRunGate()
    expect(g.begin(T)).toBe(1)
    expect(g.begin(T)).toBeNull()
    expect(g.pending()).toEqual(T)
    g.end(1)
    expect(g.pending()).toBeNull()
    expect(g.begin(T)).toBe(2)
  })

  it('never starts after the surface went away, and hands back what was pending to cancel', () => {
    const g = createDeviceRunGate()
    expect(g.begin(T)).toBe(1)
    expect(g.dispose()).toEqual(T)
    // The dialog closed while connectors.add was still running: the call that follows must not reach IPC.
    expect(g.begin(T2)).toBeNull()
    expect(g.pending()).toBeNull()
    // Mounted again (a dev double mount): usable.
    g.mount()
    expect(g.begin(T2)).toBe(2)
    const idle = createDeviceRunGate()
    expect(idle.dispose()).toBeNull()
    expect(idle.begin(T)).toBeNull()
  })

  it('a cancel frees the gate at once and the cancelled attempt can no longer end a newer one', () => {
    const g = createDeviceRunGate()
    const first = g.begin(T)
    expect(g.cancel()).toEqual(T)
    expect(g.current(first as number)).toBe(false)
    const second = g.begin(T)
    // A cancel counts as an attempt of its own, so a late result of the first can never match the second.
    expect(second).toBe(3)
    // The late settle of the cancelled attempt leaves the newer one pending.
    g.end(first as number)
    expect(g.pending()).toEqual(T)
    expect(g.current(second as number)).toBe(true)
    expect(g.cancel()).toEqual(T)
    expect(g.cancel()).toBeNull()
  })
})
