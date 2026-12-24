import { allowlisted, ProviderToolNames, RESPONSE_HINTS, RESPONSE_PARAMS, startProviderToolGateway, type ClaudeToolGateway, type GatewayErrorInfo, type GatewayFailure, type ProviderGatewayOptions } from './claudeToolGateway'

type Json = Record<string, unknown>
const record = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)

/** Codex 0.179.0 maps this exact HTTP error to a lasting gatewaySpendLimitExceeded failure. */
function responsesHttpError(status: number, value: unknown) {
  // For an explicit tier budget, the same native terminal signal prevents Codex retrying a 429.
  if (status === 429 && tierBudgetCode(responseErrorInfo(value).upstreamCode)) {
    return { type: 'usage_limit_reached', code: 'spend_limit_reached', message: 'The model tier reached its gateway budget.' }
  }
  if (status !== 429 || !record(value) || !record(value.error)) return undefined
  if (value.error.type !== 'usage_limit_reached' || value.error.code !== 'spend_limit_reached') return undefined
  return { type: 'usage_limit_reached', code: 'spend_limit_reached', message: 'The proxy reached its spending limit.' }
}

/**
 * Responses error codes relayed to Codex as they are; any other code becomes `api_error`. Only codes whose effect in
 * the installed Codex (0.172.0, openai/codex tag rust-v0.172.0: codex-api `sse/responses_error.rs`, `error.rs`
 * `parse_terminal_provider_error`, protocol `error.rs` `retry_policy`) was read from its source and confirmed by the
 * offline installed-binary test in `codexInstalled.test.ts` are here (re-checked for 0.174.0 on 2026-12-11: those three
 * files and `sse/responses.rs` are identical at rust-v0.174.0 bar one `ErrorEvent` field, `rejected_audio_file_ids`,
 * dropped from `to_error_event`; the installed-binary test passes on 0.174.0):
 * - fail the turn at once, never retried (on `response.failed` and on an `error` event): context_length_exceeded,
 *   invalid_prompt, model_not_found, content_policy_violation and the api_key / project / organization spend-limit
 *   codes (`*SpendLimitExceeded`, which `codexEvents.ts` does not treat as a usage limit: the turn fails as lasting);
 * - rate_limit_exceeded and slow_down: retried with backoff (on `response.failed`; an `error` event with them is
 *   ignored by Codex, as with any unrecognised code).
 * Left out on purpose: server_is_overloaded and policy_capacity_unavailable are retried by Codex only on a
 * retry-after the gateway does not relay, so relaying them would turn a retried failure into a final one;
 * usage_not_included makes Codex tell the user to upgrade a ChatGPT plan, which is wrong on a proxy connection;
 * insufficient_quota and credit_balance_exhausted are log-only (`LOG_ONLY_RESPONSES_ERROR_CODES`).
 * The 0.179.0 gateway spend-limit error comes from the HTTP API bridge. The SSE allowlist still requires a known
 * mapping in the Responses error parser.
 */
export const RELAYED_RESPONSES_ERROR_CODES: ReadonlySet<string> = new Set([
  'context_length_exceeded', 'invalid_prompt',
  'model_not_found', 'content_policy_violation', 'api_key_spend_limit_exceeded', 'project_spend_limit_exceeded',
  'organization_spend_limit_exceeded', 'rate_limit_exceeded', 'slow_down', 'api_error'
])

/**
 * Codes reported and logged by name but relayed to Codex as `api_error`. Codex turns them into `usageLimitExceeded`,
 * which makes OrgAI pause the run for 5 minutes (no reset time) and auto-resume, again and again for a key that stays
 * out of quota; as `api_error` Codex retries, then the turn fails, as before issue #76.
 */
export const LOG_ONLY_RESPONSES_ERROR_CODES: ReadonlySet<string> = new Set(['insufficient_quota', 'credit_balance_exhausted'])

// A Databricks error_code or a proxy's explicit request rejection would otherwise look like a dropped stream.
// Use Codex's terminal request rejection only for known lasting errors. Keep the actual reason in the local log.
const invalid = 'Check the selected model and its supported settings. Try a new Ask run with default effort.'
const access = 'Check your workspace access to this model and the permission to query it with this token.'
const auth = 'Check that the token is current and belongs to the workspace configured for this connection.'
const missing = 'Check the gateway address and full model name. For Databricks, use the catalog.schema.model name.'
const tierBudget = 'This model reached its gateway budget. Select a different funded tier or wait for the budget to reset.'
export const TIER_BUDGET_MESSAGE = 'The gateway reported that the model tier budget is exhausted.'
const TIER_BUDGET_CODES = new Set(['MODEL_BUDGET_EXCEEDED', 'TIER_BUDGET_EXCEEDED', 'MODEL_TIER_BUDGET_EXCEEDED',
  'model_budget_exceeded', 'tier_budget_exceeded', 'model_tier_budget_exceeded'])
const tierBudgetCode = (code?: string): boolean => !!code && TIER_BUDGET_CODES.has(code)
const BUDGET_CODES = new Set(['BUDGET_EXCEEDED', 'budget_exceeded', 'BUDGET_LIMIT_EXCEEDED', 'budget_limit_exceeded'])
const budget = 'Check the scope of the gateway budget before retrying. Only model or tier budgets can switch automatically.'
const PROXY_REJECTIONS: Record<string, string> = {
  ...Object.fromEntries([...TIER_BUDGET_CODES].map(code => [code, tierBudget])),
  BUDGET_EXCEEDED: budget, budget_exceeded: budget, BUDGET_LIMIT_EXCEEDED: budget, budget_limit_exceeded: budget,
  INVALID_PARAMETER_VALUE: invalid, INVALID_ARGUMENT: invalid, BAD_REQUEST: invalid,
  invalid_request_error: invalid, invalid_request: invalid, unsupported_parameter: invalid, unsupported_value: invalid,
  UNAUTHENTICATED: auth, INVALID_ACCESS_TOKEN: auth, authentication_error: auth, invalid_api_key: auth,
  PERMISSION_DENIED: access, permission_error: access, insufficient_permissions: access,
  NOT_FOUND: missing, RESOURCE_DOES_NOT_EXIST: missing, ENDPOINT_NOT_FOUND: missing, not_found_error: missing,
  RESOURCE_EXHAUSTED: 'The gateway reported an exhausted resource or quota. Check capacity before retrying.'
}
export const PROXY_TRANSIENT: Record<string, string> = {
  TEMPORARILY_UNAVAILABLE: 'The gateway is temporarily unavailable. Wait before retrying.',
  INTERNAL_ERROR: 'The gateway encountered an internal error. Check service status if this continues.',
  DEADLINE_EXCEEDED: 'The gateway timed out. Check whether the request finished before starting it again.',
  REQUEST_LIMIT_EXCEEDED: 'The gateway is throttling requests. Reduce concurrent agents and try again later.',
  server_error: 'The upstream service failed to process the request. Check service status if this continues.'
}
export const REPORTED_RESPONSES_ERROR_CODES: ReadonlySet<string> = new Set([
  ...RELAYED_RESPONSES_ERROR_CODES, ...LOG_ONLY_RESPONSES_ERROR_CODES, ...Object.keys(PROXY_REJECTIONS), ...Object.keys(PROXY_TRANSIENT)
])

/** Some enterprise proxies provide only a message. A hint must never authorize a retry or model change. */
function messageHint(text: string): string | undefined {
  if (/budget[ _-](?:exhausted|exceeded|limit)|spend[ _-]limit|insufficient[ _-]quota/i.test(text)) return 'budget'
  if (/unauthenticated|(?:invalid|expired) (?:api key|token)|authentication failed/i.test(text)) return 'authentication'
  if (/permission[ _-]denied|access denied|not authorized|forbidden/i.test(text)) return 'permissions'
  if (/model[ _-]not[ _-]found|unknown model|model (?:is )?not available|endpoint[ _-]not[ _-]found/i.test(text)) return 'model availability'
  if (/unsupported|not supported|invalid[ _-](?:parameter|request)|unknown field/i.test(text)) return 'unsupported request'
  if (/rate[ _-]limit|too many requests|throttled/i.test(text)) return 'rate limit'
  return undefined
}

/** Only structured codes control retries. Never relay a supplied message, value, arbitrary path or tool name. */
function responseErrorInfo(value: unknown): GatewayErrorInfo {
  if (!record(value)) return {}
  const response = record(value.response) ? value.response : undefined
  const inner = response?.error ?? value.error
  const error = record(inner) ? inner : {}
  const codes = [value.code, error.code, error.error_code, value.error_code, response?.error_code, error.type]
  let upstreamCode: string | undefined
  for (const candidate of codes) {
    const code = allowlisted(REPORTED_RESPONSES_ERROR_CODES, candidate)
    if (!code) continue
    upstreamCode = code
    if (code !== 'api_error') break
  }
  // An ordinary 429, account quota or unscoped spend limit must never authorize a costlier tier.
  if (upstreamCode && (tierBudgetCode(upstreamCode) || BUDGET_CODES.has(upstreamCode))) {
    const parts = [value, response, value.error, response?.error].filter(record)
    const scopes = parts.flatMap(p => [p.budget_scope, p.scope]).filter(s => s !== undefined)
    const conflicts = parts.some(p => [p.code, p.error_code, p.type].some(c =>
      c != null && c !== 'error' && c !== 'response.failed' && c !== 'api_error' &&
      !(typeof c === 'string' && (TIER_BUDGET_CODES.has(c) || BUDGET_CODES.has(c)))))
    if (conflicts || scopes.some(s => s !== 'model' && s !== 'tier' && s !== 'model_tier')) {
      upstreamCode = 'BUDGET_EXCEEDED'
    } else if (scopes.length && BUDGET_CODES.has(upstreamCode)) upstreamCode = 'TIER_BUDGET_EXCEEDED'
  }
  let upstreamParam = allowlisted(RESPONSE_PARAMS, error.param) ?? allowlisted(RESPONSE_PARAMS, value.param)
  // Some gateways name the field only in their description. This hint cannot affect retry behaviour.
  const message = error.message ?? value.message ?? value.detail ?? inner
  const text = typeof message === 'string' ? message.slice(0, 1024) : ''
  if (!upstreamParam && text) {
    const match = /\b(?:unsupported|unknown|unrecognized|unexpected|invalid) (?:request )?(?:parameter|field|argument)(?: name)?[:\s]+[`'"]?([a-z_.]+)(?=[`'":,\s]|$)/i.exec(text)
    upstreamParam = allowlisted(RESPONSE_PARAMS, match?.[1])
  }
  const upstreamHint = !upstreamCode || upstreamCode === 'api_error' || upstreamCode === 'server_error' ? messageHint(text) : undefined
  return { ...(upstreamCode && { upstreamCode }), ...(upstreamParam && { upstreamParam }), ...(upstreamHint && { upstreamHint }) }
}

export function responsesErrorEvent(value: unknown): GatewayErrorInfo | undefined {
  if (!record(value)) return undefined
  if (value.type === 'error' || value.type === 'response.failed' ||
      (value.type === undefined && (value.error != null || value.error_code != null))) return responseErrorInfo(value)
  return undefined
}

const FAILED_MESSAGE = 'Provider request failed.'
interface Identity { name: string; namespace?: string }

/** Responses namespace+function pairs can exceed Bedrock's bound when a proxy joins them. Flatten at the wire only. */
export class CodexProviderTools {
  private registry = new ProviderToolNames()
  private name(identity: Identity): string {
    return this.registry.encode(identity.namespace === undefined ? identity.name : `orgai_fn_${JSON.stringify([identity.namespace, identity.name])}`)
  }

  request(body: Json): { body: Json; decode(value: unknown): unknown } {
    const names = new Map<string, Identity>()
    const tools: unknown[] = []
    const add = (tool: Json, namespace?: string): void => {
      if (typeof tool.name !== 'string') throw new Error('Invalid provider function name.')
      const identity = { name: tool.name, ...(namespace !== undefined ? { namespace } : {}) }
      const alias = this.name(identity)
      if (names.has(alias)) throw new Error('Duplicate provider function name.')
      names.set(alias, identity)
      tools.push({ ...tool, name: alias })
      if (tools.length > 10000) throw new Error('Provider tool definition limit exceeded.')
    }
    if (Array.isArray(body.tools)) {
      for (const tool of body.tools) {
        if (!record(tool)) throw new Error('Invalid provider tool.')
        if (tool.type === 'namespace') {
          if (typeof tool.name !== 'string' || !Array.isArray(tool.tools)) throw new Error('Invalid provider namespace.')
          for (const nested of tool.tools) {
            if (!record(nested) || nested.type !== 'function') throw new Error('Unsupported provider namespace tool.')
            add(nested, tool.name)
          }
        } else if (tool.type === 'function') add(tool)
        else tools.push(tool)
        if (tools.length > 10000) throw new Error('Provider tool definition limit exceeded.')
      }
    }
    const encode = (value: unknown): unknown => {
      if (!record(value)) return value
      if ((value.type === 'function_call' || value.type === 'function_call_output' || value.type === 'function') && typeof value.name === 'string') {
        const { namespace, ...rest } = value
        if (namespace !== undefined && typeof namespace !== 'string') throw new Error('Invalid provider call namespace.')
        return { ...rest, name: this.name({ name: value.name, ...(typeof namespace === 'string' ? { namespace } : {}) }) }
      }
      if (value.type === 'allowed_tools') {
        if (!Array.isArray(value.tools)) throw new Error('Invalid provider allowed-tools choice.')
        return { ...value, tools: value.tools.flatMap(choice => {
          if (record(choice) && choice.type === 'namespace') {
            const matches = [...names].filter(([, identity]) => identity.namespace === choice.name)
            if (!matches.length) throw new Error('Unknown provider namespace choice.')
            return matches.map(([name]) => ({ type: 'function', name }))
          }
          return [encode(choice)]
        }) }
      }
      if (value.type === 'namespace' || 'functions' in value) throw new Error('Unsupported provider tool choice.')
      return value
    }
    const decode = (value: unknown): unknown => {
      if (!record(value)) return value
      const failed = responsesErrorEvent(value)
      if (failed) {
        const rejection = failed.upstreamCode && Object.hasOwn(PROXY_REJECTIONS, failed.upstreamCode)
        const code = rejection ? 'invalid_prompt' : allowlisted(RELAYED_RESPONSES_ERROR_CODES, failed.upstreamCode) ?? 'api_error'
        const message = tierBudgetCode(failed.upstreamCode) ? TIER_BUDGET_MESSAGE
          : rejection ? `Gateway rejected the request (${failed.upstreamCode}${failed.upstreamParam ? `, field ${failed.upstreamParam}` : ''}).` : FAILED_MESSAGE
        // Codex reads an `error` event's code from the nested `error` object only; the top-level pair is the
        // Responses API's own shape and was what the gateway sent before.
        if (value.type !== 'response.failed') return { type: 'error', code, message, error: { code, message } }
        return { type: 'response.failed', response: { status: 'failed', error: { code, message } } }
      }
      if (value.type === 'function_call' || (value.type === 'response.function_call_arguments.done' && typeof value.name === 'string')) {
        if (typeof value.name !== 'string' || !names.has(value.name) || (value.namespace !== undefined && value.namespace !== null)) throw new Error('Unknown provider function call.')
        const { namespace: _namespace, ...rest } = value
        return { ...rest, ...names.get(value.name)! }
      }
      const out = { ...value }
      if (Array.isArray(value.output)) out.output = value.output.map(decode)
      if (record(value.item)) out.item = decode(value.item)
      if (record(value.response)) out.response = decode(value.response)
      return out
    }
    return { body: { ...body, ...(body.tools !== undefined ? { tools } : {}), ...(Array.isArray(body.input) ? { input: body.input.map(encode) } : {}), ...(record(body.tool_choice) ? { tool_choice: encode(body.tool_choice) } : {}) }, decode }
  }
}

/**
 * No `streamError`: a Responses stream the gateway itself fails after its first event is still cut (Codex retries a
 * dropped stream). An upstream `error` / `response.failed` event is relayed with its code when it is on
 * `RELAYED_RESPONSES_ERROR_CODES` (else `api_error`) and fixed text, and reported once as `upstream-error-event` with
 * its code when it is on `REPORTED_RESPONSES_ERROR_CODES`.
 */
export function startCodexToolGateway(base: string, apiKey: string, options: ProviderGatewayOptions & {
  /** Private request correlation only. The local model id never enters a gateway failure report. */
  onTierBudget?: (model: string) => void
} = {}): Promise<ClaudeToolGateway> {
  const tools = new CodexProviderTools()
  return startProviderToolGateway(base, { token: apiKey }, {
    route: /^responses(?:\/compact)?(?:\?[^#]*)?$/,
    request: body => {
      const model = body.model
      return { ...tools.request(body), onRejected(info) {
        if (info.route === 'responses' && tierBudgetCode(info.upstreamCode) && typeof model === 'string' &&
            (info.reason === 'upstream-error-event' || (info.reason === 'upstream-http-error' && info.status === 429))) {
          options.onTierBudget?.(model)
        }
      } }
    },
    httpError: responsesHttpError,
    httpErrorInfo: responseErrorInfo,
    errorEvent: responsesErrorEvent
  }, options)
}

/** What a user can do about each reported code, in plain words. */
const CODE_ADVICE: Record<string, string> = {
  ...PROXY_REJECTIONS, ...PROXY_TRANSIENT,
  context_length_exceeded: 'The conversation is longer than the model accepts: start a new session or pick a model with a larger context window.',
  insufficient_quota: 'The account or key behind the proxy is out of quota: check its billing or limits on the proxy, then send again. Codex retries briefly and the turn then fails; the run does not wait for the quota.',
  credit_balance_exhausted: 'The account or key behind the proxy is out of credit: add credit or check its billing on the proxy, then send again. Codex retries briefly and the turn then fails; the run does not wait for the credit.',
  api_key_spend_limit_exceeded: 'The key behind the proxy reached its spending limit: raise it or use another key.',
  project_spend_limit_exceeded: 'The provider project behind the proxy reached its spending limit: raise it on the provider.',
  organization_spend_limit_exceeded: 'The provider organization behind the proxy reached its spending limit: raise it on the provider.',
  invalid_prompt: 'The provider refused the request as invalid: check the proxy\'s logs for this request.',
  model_not_found: 'The proxy does not know this model: check the model names set for this connection.',
  content_policy_violation: 'The provider refused the request under its content policy.',
  rate_limit_exceeded: 'The proxy or its provider is rate limiting: Codex retries by itself; if that keeps failing, the run pauses (5 minutes unless a reset time is known) and resumes by itself. Lower the load or stop the run if it keeps pausing.',
  slow_down: 'The proxy or its provider asked to slow down: Codex retries by itself; if that keeps failing, the run pauses (5 minutes unless a reset time is known) and resumes by itself. Lower the load or stop the run if it keeps pausing.',
  api_error: 'The proxy reported a general provider error: Codex retries by itself; if it keeps failing, check the proxy\'s logs.'
}

/** A display name safe for one log line: no control or hidden characters, at most 80 characters. */
function lineName(name: string | undefined): string {
  const clean = (name ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
  return clean || 'proxy'
}

/**
 * The run-log line for an `upstream-error-event` on a Codex proxy connection: the connection's display name (never its
 * address or key) and the allowlisted code, or that the proxy gave no recognised code.
 */
export function upstreamErrorEventLine(connectionName: string | undefined, upstreamCode: string | undefined, upstreamParam?: string, upstreamHint?: string): string {
  const name = lineName(connectionName)
  const code = allowlisted(REPORTED_RESPONSES_ERROR_CODES, upstreamCode)
  const param = allowlisted(RESPONSE_PARAMS, upstreamParam)
  const hint = allowlisted(RESPONSE_HINTS, upstreamHint)
  const field = (param ? ` The gateway flagged the request field ${param}.` : '') +
    (hint ? ` Its message suggests a possible ${hint} issue.` : '')
  if (code === undefined) {
    return `The proxy connection ${name} answered with an error inside its response and gave no error code OrgAI recognises.${field} Check the model and Responses endpoint. If this repeats, give your gateway administrator the time of this failure.`
  }
  const advice = Object.prototype.hasOwnProperty.call(CODE_ADVICE, code) ? CODE_ADVICE[code] : ''
  return `The proxy connection ${name} answered with error code ${code}.${field} ${advice}`.trim()
}

/**
 * Logs stream errors and classified HTTP errors at most once per code and field per minute, and at most
 * `perMinute` (3) lines a minute in all; lines over that cap are counted and summed up once in the next window.
 */
export function upstreamErrorEventNotifier(log: (line: string) => void, connectionName: string | undefined, opts: { now?: () => number; perMinute?: number } = {}): (info: GatewayFailure) => void {
  const now = opts.now ?? Date.now
  const perMinute = opts.perMinute ?? 3
  const last = new Map<string, number>()
  let windowStart = -Infinity
  let logged = 0
  let suppressed = 0
  return info => {
    const code = allowlisted(REPORTED_RESPONSES_ERROR_CODES, info.upstreamCode)
    const param = allowlisted(RESPONSE_PARAMS, info.upstreamParam)
    const hint = allowlisted(RESPONSE_HINTS, info.upstreamHint)
    if (info.reason !== 'upstream-error-event' && !(info.reason === 'upstream-http-error' && (code || param || hint))) return
    const key = `${code ?? ''}:${param ?? ''}:${hint ?? ''}`
    const t = now()
    const previous = last.get(key)
    if (previous !== undefined && t - previous < 60_000) return
    if (t - windowStart >= 60_000) {
      if (suppressed) log(`The proxy connection ${lineName(connectionName)} answered with ${suppressed} more error event${suppressed === 1 ? '' : 's'} in the minute before that ${suppressed === 1 ? 'was' : 'were'} not logged.`)
      windowStart = t
      logged = 0
      suppressed = 0
    }
    if (logged >= perMinute) { suppressed++; return }
    logged++
    last.set(key, t)
    log(upstreamErrorEventLine(connectionName, code, param, hint))
  }
}
