import { allowlisted, ProviderToolNames, startProviderToolGateway, type ClaudeToolGateway, type GatewayFailure, type ProviderGatewayOptions } from './claudeToolGateway'

type Json = Record<string, unknown>
const record = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)

/** Codex 0.179.0 maps this exact HTTP error to a lasting gatewaySpendLimitExceeded failure. */
function responsesHttpError(status: number, value: unknown) {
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

/** Codes that may appear as `upstreamCode` in a report, the logger line and the user line: relayed plus log-only. */
export const REPORTED_RESPONSES_ERROR_CODES: ReadonlySet<string> = new Set([...RELAYED_RESPONSES_ERROR_CODES, ...LOG_ONLY_RESPONSES_ERROR_CODES])

/**
 * A Responses in-stream error event (`error`: top-level `code`, else `error.code`; `response.failed`:
 * `response.error.code`), with the code when it is on `REPORTED_RESPONSES_ERROR_CODES`. Undefined for other events.
 */
export function responsesErrorEvent(value: unknown): { upstreamCode?: string } | undefined {
  if (!record(value)) return undefined
  let upstreamCode: string | undefined
  if (value.type === 'error') {
    upstreamCode = allowlisted(REPORTED_RESPONSES_ERROR_CODES, value.code)
      ?? allowlisted(REPORTED_RESPONSES_ERROR_CODES, record(value.error) ? value.error.code : undefined)
  } else if (value.type === 'response.failed') {
    upstreamCode = allowlisted(REPORTED_RESPONSES_ERROR_CODES, record(value.response) && record(value.response.error) ? value.response.error.code : undefined)
  } else return undefined
  return upstreamCode !== undefined ? { upstreamCode } : {}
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
        // Only a relayed code reaches Codex; a log-only or unknown one becomes api_error.
        const code = allowlisted(RELAYED_RESPONSES_ERROR_CODES, failed.upstreamCode) ?? 'api_error'
        // Codex reads an `error` event's code from the nested `error` object only; the top-level pair is the
        // Responses API's own shape and was what the gateway sent before.
        if (value.type === 'error') return { type: 'error', code, message: FAILED_MESSAGE, error: { code, message: FAILED_MESSAGE } }
        return { type: 'response.failed', response: { status: 'failed', error: { code, message: FAILED_MESSAGE } } }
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
export function startCodexToolGateway(base: string, apiKey: string, options: ProviderGatewayOptions = {}): Promise<ClaudeToolGateway> {
  const tools = new CodexProviderTools()
  return startProviderToolGateway(base, { token: apiKey }, {
    route: /^responses(?:\/compact)?(?:\?[^#]*)?$/,
    request: body => tools.request(body),
    httpError: responsesHttpError,
    errorEvent: responsesErrorEvent
  }, options)
}

/** What a user can do about each reported code, in plain words. */
const CODE_ADVICE: Record<string, string> = {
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
export function upstreamErrorEventLine(connectionName: string | undefined, upstreamCode: string | undefined): string {
  const name = lineName(connectionName)
  const code = allowlisted(REPORTED_RESPONSES_ERROR_CODES, upstreamCode)
  if (code === undefined) {
    return `The proxy connection ${name} answered with an error inside its response and gave no error code OrgAI recognises. Codex treats this as a dropped response and retries; if it keeps failing, check the proxy's own logs for these requests.`
  }
  const advice = Object.prototype.hasOwnProperty.call(CODE_ADVICE, code) ? CODE_ADVICE[code] : ''
  return `The proxy connection ${name} answered with error code ${code}. ${advice}`.trim()
}

/**
 * Calls `log` with `upstreamErrorEventLine` for each `upstream-error-event`: at most once per code a minute, and at most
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
    if (info.reason !== 'upstream-error-event') return
    const code = allowlisted(REPORTED_RESPONSES_ERROR_CODES, info.upstreamCode)
    const key = code ?? ''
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
    log(upstreamErrorEventLine(connectionName, code))
  }
}
