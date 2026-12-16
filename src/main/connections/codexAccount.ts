import type { CodexAppServer } from '../runtime/codexAppServer'

/**
 * Account, login, model and rate-limit calls against `codex app-server`. Every method name and shape for
 * these lives here. Shapes come from `codex app-server generate-ts --experimental` (@openai/codex 0.166.0;
 * re-generated for 0.167.0 with no change to the account, login, model or rate-limit shapes; for 0.169.0 (2026-11-20)
 * only additive optional fields: `GetAccountResponse.userId`, `ModelListParams.modelProvider`, neither used; for 0.172.0
 * (2026-11-27) account, model and rate-limit shapes unchanged, login adds only an optional Bedrock `providerId`, and
 * `account/updated` a `reason` field, neither used; for 0.174.0 (2026-12-11) unchanged, new `account/voiceSettings/*`
 * methods are not used).
 * VERIFIED live (token-free): initialize + account/read on an empty CODEX_HOME -> { account: null,
 * requiresOpenaiAuth: true }. UNVERIFIED live (need a login): account/login/start, account/login/completed,
 * model/list, account/rateLimits/read. All parsing is defensive: unknown or missing fields degrade, never throw.
 */

/** The slice of CodexAppServer this module needs; tests pass a fake. */
export type CodexRpc = Pick<CodexAppServer, 'request' | 'onNotification'>

export type CodexAccount =
  | { type: 'chatgpt'; email: string | null; planType: string | null }
  | { type: 'apiKey' }
  | { type: 'other'; kind: string }

export interface CodexAccountState {
  account: CodexAccount | null
  requiresOpenaiAuth: boolean
}

export type CodexLoginStart =
  | { method: 'browser'; loginId: string; authUrl: string }
  | { method: 'deviceCode'; loginId: string; verificationUrl: string; userCode: string; expiresAt?: number }

export interface CodexLoginResult {
  loginId: string | null
  success: boolean
  error: string | null
}

export interface CodexModelInfo {
  /** The slug to put in a role's model (Model.model, falling back to Model.id). */
  id: string
  label: string
  description?: string
  hidden: boolean
  isDefault: boolean
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

export function parseAccountState(raw: unknown): CodexAccountState {
  const r = obj(raw)
  const a = r.account ? obj(r.account) : null
  let account: CodexAccount | null = null
  if (a) {
    const type = str(a.type)
    if (type === 'chatgpt') account = { type, email: str(a.email) ?? null, planType: str(a.planType) ?? null }
    else if (type === 'apiKey') account = { type }
    else account = { type: 'other', kind: type ?? 'unknown' }
  }
  return { account, requiresOpenaiAuth: r.requiresOpenaiAuth === true }
}

/**
 * Device-code expiry, epoch ms. Unverified: the app-server docs do not show an expiry field, so this accepts
 * `expiresAt` (ISO string, epoch seconds or ms) or `expiresIn` / `expiresInSecs` (seconds) and ignores anything else.
 */
export function expiryOf(r: Record<string, unknown>, now: number): number | undefined {
  const at = r.expiresAt
  if (typeof at === 'string') {
    const t = Date.parse(at)
    if (Number.isFinite(t)) return t
  }
  if (typeof at === 'number' && Number.isFinite(at) && at > 0) return at < 1e12 ? at * 1000 : at
  const inSecs = typeof r.expiresIn === 'number' ? r.expiresIn : typeof r.expiresInSecs === 'number' ? r.expiresInSecs : undefined
  if (inSecs !== undefined && Number.isFinite(inSecs) && inSecs > 0) return now + inSecs * 1000
  return undefined
}

export function parseLoginStart(raw: unknown): CodexLoginStart {
  const r = obj(raw)
  const loginId = str(r.loginId)
  if (r.type === 'chatgpt' && loginId && str(r.authUrl)) return { method: 'browser', loginId, authUrl: str(r.authUrl)! }
  if (r.type === 'chatgptDeviceCode' && loginId && str(r.verificationUrl) && str(r.userCode)) {
    const expiresAt = expiryOf(r, Date.now())
    return { method: 'deviceCode', loginId, verificationUrl: str(r.verificationUrl)!, userCode: str(r.userCode)!, ...(expiresAt ? { expiresAt } : {}) }
  }
  throw new Error('Codex did not return a login URL')
}

export function parseLoginCompleted(params: unknown): CodexLoginResult {
  const p = obj(params)
  return { loginId: str(p.loginId) ?? null, success: p.success === true, error: str(p.error) ?? null }
}

export const MODEL_ID_MAX = 200
export const MODEL_TEXT_MAX = 300
export const MODEL_LIST_MAX = 2000
const MODEL_ID_RE = /^[!-~]+$/

/**
 * True for a model id that is safe to pass on as options.model, an env value (ANTHROPIC_DEFAULT_*_MODEL) or a CLI
 * argument: printable ASCII with no whitespace or control characters, 1 to 200 chars, and no leading '-' (it could
 * read as an option). Applied to every provider's discovered ids, stored catalogs and saved tier models.
 */
export function validModelId(id: unknown): id is string {
  return typeof id === 'string' && id.length <= MODEL_ID_MAX && MODEL_ID_RE.test(id) && !id.startsWith('-')
}

export function parseModelPage(raw: unknown): { models: CodexModelInfo[]; nextCursor: string | null } {
  const r = obj(raw)
  const data = Array.isArray(r.data) ? r.data : []
  const models: CodexModelInfo[] = []
  for (const item of data) {
    const m = obj(item)
    const id = str(m.model) ?? str(m.id)
    if (!id || !validModelId(id)) continue
    const description = str(m.description)?.slice(0, MODEL_TEXT_MAX)
    models.push({
      id,
      label: (str(m.displayName) ?? id).slice(0, MODEL_TEXT_MAX),
      ...(description ? { description } : {}),
      hidden: m.hidden === true,
      isDefault: m.isDefault === true
    })
  }
  return { models, nextCursor: str(r.nextCursor) ?? null }
}

export async function readAccount(rpc: CodexRpc): Promise<CodexAccountState> {
  return parseAccountState(await rpc.request('account/read', { refreshToken: false }))
}

export async function startLogin(rpc: CodexRpc, method: 'browser' | 'deviceCode'): Promise<CodexLoginStart> {
  const params = method === 'browser' ? { type: 'chatgpt' } : { type: 'chatgptDeviceCode' }
  return parseLoginStart(await rpc.request('account/login/start', params))
}

export async function cancelLogin(rpc: CodexRpc, loginId: string): Promise<void> {
  await rpc.request('account/login/cancel', { loginId })
}

export async function logoutAccount(rpc: CodexRpc): Promise<void> {
  await rpc.request('account/logout')
}

/** Subscribe to account/login/completed. Returns an unsubscribe function. */
export function onLoginCompleted(rpc: CodexRpc, cb: (r: CodexLoginResult) => void): () => void {
  return rpc.onNotification((method, params) => {
    if (method === 'account/login/completed') cb(parseLoginCompleted(params))
  })
}

/** All pages of model/list (hidden models excluded by the server unless asked for). Capped at 20 pages. */
export async function listModels(rpc: CodexRpc): Promise<CodexModelInfo[]> {
  const out: CodexModelInfo[] = []
  let cursor: string | null = null
  for (let page = 0; page < 20; page++) {
    const raw: unknown = await rpc.request('model/list', cursor ? { cursor } : {})
    const parsed = parseModelPage(raw)
    for (const m of parsed.models) if (out.length < MODEL_LIST_MAX) out.push(m)
    if (out.length >= MODEL_LIST_MAX || !parsed.nextCursor) break
    cursor = parsed.nextCursor
  }
  return out.filter((m) => !m.hidden)
}

/** Raw account/rateLimits/read result; codexUsage.ts maps it. */
export function readRateLimits(rpc: CodexRpc): Promise<unknown> {
  return rpc.request('account/rateLimits/read')
}
