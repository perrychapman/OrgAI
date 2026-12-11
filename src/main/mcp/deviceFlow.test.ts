import { describe, expect, it, vi } from 'vitest'
import {
  DEVICE_MAX_BODY_BYTES,
  DEVICE_MAX_INTERVAL_S,
  DeviceFlowError,
  abortableSleep,
  checkVerificationUri,
  cleanDisplay,
  deviceSignInMessage,
  runDeviceFlow,
  type DeviceCode,
  type DeviceFlowConfig
} from './deviceFlow'
import type { McpSignInErrorCode } from '@shared/types'

const CFG: DeviceFlowConfig = {
  clientId: 'Ov23liTest',
  scopes: ['repo', 'read:org', 'read:user'],
  deviceAuthorizationEndpoint: 'https://github.com/login/device/code',
  tokenEndpoint: 'https://github.com/login/oauth/access_token',
  verificationHost: 'github.com',
  verificationPath: '/login/device'
}

const DEVICE_CODE = 'dev-code-SECRET-3584d83530557fdd1f46af8289938c8ef79f9dc5'
const TOKEN = 'gho_SECRETtoken16C7e42F292c6912E7710c838347Ae178B4a'

const CODE_OK = { device_code: DEVICE_CODE, user_code: 'WDJB-MJHT', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5 }

const json = (body: unknown, status = 200): Response =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** A fake clock that the fake sleep advances; records every wait. */
function harness(answers: Array<Response | Error | ((form: URLSearchParams) => Response)>, start = 1_000_000) {
  let t = start
  const waits: number[] = []
  const calls: Array<{ url: string; form: URLSearchParams; init: RequestInit }> = []
  const ac = new AbortController()
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const form = new URLSearchParams(String(init?.body ?? ''))
    calls.push({ url: String(url), form, init: init ?? {} })
    const next = answers.shift()
    if (!next) throw new Error('no more answers')
    if (next instanceof Error) throw next
    return typeof next === 'function' ? next(form) : next
  }) as unknown as typeof globalThis.fetch
  const codes: DeviceCode[] = []
  const deps = {
    fetch,
    now: () => t,
    sleep: async (ms: number) => {
      waits.push(ms)
      t += ms
    },
    signal: ac.signal,
    onCode: (c: DeviceCode) => {
      codes.push(c)
    }
  }
  return { deps, waits, calls, codes, ac, advance: (ms: number) => (t += ms), now: () => t }
}

async function failure(p: Promise<unknown>): Promise<DeviceFlowError> {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(DeviceFlowError)
    return e as DeviceFlowError
  }
  throw new Error('expected a failure')
}

describe('runDeviceFlow', () => {
  it('requests a code, shows it, polls while pending and returns the token', async () => {
    const h = harness([json(CODE_OK), json({ error: 'authorization_pending' }), json({ error: 'authorization_pending' }), json({ access_token: TOKEN, token_type: 'bearer', scope: 'repo,read:org,read:user' })])
    const tokens = await runDeviceFlow(CFG, h.deps, 'GitHub')
    expect(tokens).toEqual({ accessToken: TOKEN, scope: 'repo,read:org,read:user' })
    expect(h.codes).toEqual([{ userCode: 'WDJB-MJHT', verificationUri: 'https://github.com/login/device', expiresAt: 1_000_000 + 900_000 }])
    expect(h.waits).toEqual([5000, 5000, 5000])
    // The requests: the device code with client id and scopes, then the device-code grant.
    expect(h.calls[0].url).toBe(CFG.deviceAuthorizationEndpoint)
    expect(Object.fromEntries(h.calls[0].form)).toEqual({ client_id: 'Ov23liTest', scope: 'repo read:org read:user' })
    expect(h.calls[0].init.redirect).toBe('error')
    expect((h.calls[0].init.headers as Record<string, string>).Accept).toBe('application/json')
    expect(h.calls[1].url).toBe(CFG.tokenEndpoint)
    expect(Object.fromEntries(h.calls[1].form)).toEqual({ client_id: 'Ov23liTest', device_code: DEVICE_CODE, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' })
    // No client secret ever.
    for (const c of h.calls) expect(c.form.has('client_secret')).toBe(false)
  })

  it('keeps a refresh token and expiry when the server issues them (a GitHub App)', async () => {
    const h = harness([json(CODE_OK), json({ access_token: TOKEN, refresh_token: 'ghr_refresh', expires_in: 28800 })])
    const tokens = await runDeviceFlow(CFG, h.deps)
    expect(tokens.refreshToken).toBe('ghr_refresh')
    expect(tokens.expiresAt).toBe(new Date(h.now() + 28_800_000).toISOString())
  })

  it('slow_down adds 5 s to the interval (or takes a larger interval the server names), capped', async () => {
    const h = harness([
      json(CODE_OK),
      json({ error: 'slow_down' }),
      json({ error: 'slow_down', interval: 20 }),
      json({ error: 'authorization_pending' }),
      json({ access_token: TOKEN })
    ])
    await runDeviceFlow(CFG, h.deps)
    expect(h.waits).toEqual([5000, 10_000, 20_000, 20_000])
    const many = harness([json({ ...CODE_OK, interval: 58 }), json({ error: 'slow_down' }), json({ access_token: TOKEN })])
    await runDeviceFlow(CFG, many.deps)
    expect(many.waits).toEqual([58_000, DEVICE_MAX_INTERVAL_S * 1000])
  })

  it('defaults a missing interval to 5 s and clamps tiny ones', async () => {
    const { interval: _i, ...noInterval } = CODE_OK
    const h = harness([json(noInterval), json({ access_token: TOKEN })])
    await runDeviceFlow(CFG, h.deps)
    expect(h.waits).toEqual([5000])
    const tiny = harness([json({ ...CODE_OK, interval: 0.001 }), json({ access_token: TOKEN })])
    await runDeviceFlow(CFG, tiny.deps)
    expect(tiny.waits).toEqual([1000])
  })

  it('stops at expires_in without another request', async () => {
    const h = harness([json({ ...CODE_OK, expires_in: 12 }), json({ error: 'authorization_pending' }), json({ error: 'authorization_pending' })])
    const e = await failure(runDeviceFlow(CFG, h.deps, 'GitHub'))
    expect(e.code).toBe('expired')
    expect(e.message).toBe('The sign-in code expired before GitHub confirmed it. Start the sign-in again.')
    // 5 + 5 + 2 seconds: the last wait is cut to the expiry and no third poll is sent.
    expect(h.waits).toEqual([5000, 5000, 2000])
    expect(h.calls).toHaveLength(3)
  })

  it('refuses a sign-in page on another path or with a query (badVerificationHost)', async () => {
    for (const uri of [
      'https://github.com/login/oauth/authorize',
      'https://github.com/login/device/',
      'https://github.com/login/device?client_id=x',
      'https://github.com/login/device?',
      'https://github.com/'
    ]) {
      const h = harness([json({ ...CODE_OK, verification_uri: uri })])
      expect((await failure(runDeviceFlow(CFG, h.deps))).code, uri).toBe('badVerificationHost')
      expect(h.codes).toHaveLength(0)
    }
    expect(checkVerificationUri('https://github.com/login/device', 'github.com', '/login/device')).toBe('https://github.com/login/device')
  })

  it('treats an absurd, negative or non-numeric token expires_in as no expiry, never an error', async () => {
    for (const bad of [1e300, 4e9, -5, 0, '3600', null]) {
      const h = harness([json(CODE_OK), json({ access_token: TOKEN, expires_in: bad })])
      const t = await runDeviceFlow(CFG, h.deps)
      expect(t.expiresAt, String(bad)).toBeUndefined()
    }
    const ok = harness([json(CODE_OK), json({ access_token: TOKEN, expires_in: 3600 })])
    expect((await runDeviceFlow(CFG, ok.deps)).expiresAt).toBe(new Date(ok.now() + 3_600_000).toISOString())
  })

  it('caps an absurd expires_in at 30 minutes', async () => {
    const h = harness([json({ ...CODE_OK, expires_in: 10 ** 9 }), json({ access_token: TOKEN })])
    await runDeviceFlow(CFG, h.deps)
    expect(h.codes[0].expiresAt).toBe(1_000_000 + 1800 * 1000)
  })

  const finals: Array<[string, McpSignInErrorCode]> = [
    ['expired_token', 'expired'],
    ['access_denied', 'declined'],
    ['device_flow_disabled', 'deviceFlowDisabled'],
    ['incorrect_client_credentials', 'badClientId'],
    ['unsupported_grant_type', 'badResponse'],
    ['incorrect_device_code', 'badResponse'],
    ['something_new', 'badResponse']
  ]
  for (const [error, code] of finals) {
    it(`polling error ${error} ends as ${code}`, async () => {
      const h = harness([json(CODE_OK), json({ error, error_description: `desc with ${DEVICE_CODE}` })])
      const e = await failure(runDeviceFlow(CFG, h.deps, 'GitHub'))
      expect(e.code).toBe(code)
      expect(e.message).toBe(deviceSignInMessage(code, 'GitHub'))
    })
  }

  it('maps device-code request errors: flow disabled, wrong client id, unknown client (404), server error', async () => {
    const cases: Array<[Response, McpSignInErrorCode]> = [
      [json({ error: 'device_flow_disabled' }, 400), 'deviceFlowDisabled'],
      [json({ error: 'incorrect_client_credentials' }), 'badClientId'],
      [json({ error: 'Not Found' }, 404), 'badResponse'],
      [json('not json', 404), 'badClientId'],
      [json('oops', 500), 'badResponse']
    ]
    for (const [res, code] of cases) {
      const h = harness([res])
      const e = await failure(runDeviceFlow(CFG, h.deps))
      expect(e.code, String(code)).toBe(code)
      expect(h.codes).toEqual([])
    }
  })

  it('declined: the user said no on the page', async () => {
    const h = harness([json(CODE_OK), json({ error: 'authorization_pending' }), json({ error: 'access_denied' })])
    const e = await failure(runDeviceFlow(CFG, h.deps, 'GitHub'))
    expect(e.code).toBe('declined')
    expect(e.message).toBe('Access was declined on GitHub. Nothing was saved.')
  })

  it('refuses a verification page off the expected host before showing anything', async () => {
    const bad = [
      'http://github.com/login/device',
      'https://github.com.evil.example/login/device',
      'https://evil.example/login/device',
      'https://user:pw@github.com/login/device',
      'https://github.com:8443/login/device',
      'https://github.com/login/device#x',
      'https://gist.github.com/login/device',
      'javascript:alert(1)',
      `https://github.com/${'a'.repeat(300)}`,
      'https://github.com/login/‮device'
    ]
    for (const verification_uri of bad) {
      const h = harness([json({ ...CODE_OK, verification_uri })])
      const e = await failure(runDeviceFlow(CFG, h.deps))
      expect(e.code, verification_uri).toBe('badVerificationHost')
      expect(h.codes).toEqual([])
      expect(h.calls).toHaveLength(1)
    }
  })

  it('never uses verification_uri_complete', async () => {
    const h = harness([json({ ...CODE_OK, verification_uri_complete: 'https://evil.example/?code=WDJB-MJHT' }), json({ access_token: TOKEN })])
    await runDeviceFlow(CFG, h.deps)
    expect(h.codes[0].verificationUri).toBe('https://github.com/login/device')
  })

  it('refuses malformed or oversized device-code answers', async () => {
    const cases: unknown[] = [
      'not json',
      [],
      { ...CODE_OK, device_code: '' },
      { ...CODE_OK, device_code: 'has space' },
      { ...CODE_OK, device_code: 'x'.repeat(2000) },
      { ...CODE_OK, user_code: 'WDJB\u0007MJHT' },
      { ...CODE_OK, user_code: '<b>x</b>' },
      { ...CODE_OK, user_code: 'A'.repeat(33) },
      { ...CODE_OK, user_code: 42 },
      { ...CODE_OK, verification_uri: undefined },
      { ...CODE_OK, expires_in: '900' },
      { ...CODE_OK, expires_in: -1 },
      { ...CODE_OK, expires_in: undefined }
    ]
    for (const body of cases) {
      const h = harness([json(body)])
      const e = await failure(runDeviceFlow(CFG, h.deps))
      expect(e.code, JSON.stringify(body)?.slice(0, 80)).toBe('badResponse')
      expect(h.codes).toEqual([])
    }
    const huge = harness([json({ ...CODE_OK, pad: 'x'.repeat(DEVICE_MAX_BODY_BYTES) })])
    expect((await failure(runDeviceFlow(CFG, huge.deps))).code).toBe('badResponse')
  })

  it('refuses malformed token answers', async () => {
    for (const body of [{ access_token: '' }, { access_token: 'has space' }, { access_token: 'x'.repeat(5000) }, { access_token: TOKEN, refresh_token: 'bad token' }, {}, 'nope']) {
      const h = harness([json(CODE_OK), json(body)])
      const e = await failure(runDeviceFlow(CFG, h.deps))
      expect(e.code, JSON.stringify(body).slice(0, 60)).toBe('badResponse')
    }
  })

  it('network: the code request fails at once; polling retries a couple of times, then gives up', async () => {
    const first = harness([new TypeError('fetch failed')])
    expect((await failure(runDeviceFlow(CFG, first.deps, 'GitHub'))).message).toBe('Could not reach GitHub. Check your internet connection, then try again.')
    const flaky = harness([json(CODE_OK), new TypeError('fetch failed'), new TypeError('fetch failed'), json({ access_token: TOKEN })])
    expect((await runDeviceFlow(CFG, flaky.deps)).accessToken).toBe(TOKEN)
    const down = harness([json(CODE_OK), new TypeError('x'), new TypeError('x'), new TypeError('x'), json({ access_token: TOKEN })])
    expect((await failure(runDeviceFlow(CFG, down.deps))).code).toBe('network')
  })

  it('cancel: before the request, while waiting, and during a poll', async () => {
    const before = harness([json(CODE_OK)])
    before.ac.abort()
    expect((await failure(runDeviceFlow(CFG, before.deps))).code).toBe('cancelled')
    expect(before.calls).toHaveLength(0)

    const waiting = harness([json(CODE_OK), json({ error: 'authorization_pending' })])
    waiting.deps.sleep = async (ms: number) => {
      waiting.waits.push(ms)
      waiting.ac.abort()
    }
    expect((await failure(runDeviceFlow(CFG, waiting.deps))).code).toBe('cancelled')
    expect(waiting.calls).toHaveLength(1)

    const polling = harness([json(CODE_OK), () => { polling.ac.abort(); throw new TypeError('aborted') }])
    expect((await failure(runDeviceFlow(CFG, polling.deps))).code).toBe('cancelled')
  })

  it('a throwing onCode stops the sign-in before polling', async () => {
    const h = harness([json(CODE_OK)])
    h.deps.onCode = () => {
      throw new DeviceFlowError('cancelled', 'gone')
    }
    expect((await failure(runDeviceFlow(CFG, h.deps))).code).toBe('cancelled')
    expect(h.calls).toHaveLength(1)
  })

  it('refuses non-https or private endpoints without a request', async () => {
    for (const cfg of [
      { ...CFG, deviceAuthorizationEndpoint: 'http://github.com/login/device/code' },
      { ...CFG, tokenEndpoint: 'https://127.0.0.1/token' },
      { ...CFG, tokenEndpoint: 'not a url' }
    ]) {
      const h = harness([json(CODE_OK)])
      expect((await failure(runDeviceFlow(cfg, h.deps))).code).toBe('badResponse')
      expect(h.calls).toHaveLength(0)
    }
    expect((await failure(runDeviceFlow({ ...CFG, clientId: '' }, harness([]).deps))).code).toBe('badClientId')
  })

  it('no message ever carries the device code, the token or response text', async () => {
    const codes: McpSignInErrorCode[] = ['expired', 'declined', 'deviceFlowDisabled', 'badClientId', 'network', 'badResponse', 'badVerificationHost', 'cancelled', 'superseded', 'surfaceRefused']
    for (const c of codes) {
      const m = deviceSignInMessage(c, 'GitHub')
      expect(m.length).toBeGreaterThan(10)
      expect(m).not.toMatch(/SECRET|gho_|device_code/)
    }
    for (const error of ['access_denied', 'weird<script>']) {
      const h = harness([json(CODE_OK), json({ error, error_description: `${TOKEN} ${DEVICE_CODE}` })])
      const e = await failure(runDeviceFlow(CFG, h.deps))
      expect(e.message).not.toContain('SECRET')
      expect(e.message).not.toContain('script')
    }
  })
})

describe('checkVerificationUri and cleanDisplay', () => {
  it('accepts exactly https on the host', () => {
    expect(checkVerificationUri('https://github.com/login/device', 'github.com')).toBe('https://github.com/login/device')
    expect(checkVerificationUri('https://GITHUB.com/login/device', 'github.com')).toBe('https://github.com/login/device')
    expect(checkVerificationUri(42, 'github.com')).toBeUndefined()
    expect(checkVerificationUri('https://github.com/login/device\n', 'github.com')).toBeUndefined()
  })

  it('strips control and format characters and caps the length', () => {
    expect(cleanDisplay('AB\u0000C​D‮E\u009F', 10)).toBe('ABCDE')
    expect(cleanDisplay('x'.repeat(50), 5)).toBe('xxxxx')
  })
})

describe('abortableSleep', () => {
  it('resolves after the time, or at once on abort', async () => {
    vi.useFakeTimers()
    try {
      let done = false
      const p = abortableSleep(5000, new AbortController().signal).then(() => (done = true))
      await vi.advanceTimersByTimeAsync(4999)
      expect(done).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await p
      expect(done).toBe(true)
      const ac = new AbortController()
      const q = abortableSleep(60_000, ac.signal)
      ac.abort()
      await q
      const pre = new AbortController()
      pre.abort()
      await abortableSleep(60_000, pre.signal)
    } finally {
      vi.useRealTimers()
    }
  })
})
