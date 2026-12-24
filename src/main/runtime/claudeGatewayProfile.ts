export const DATABRICKS_CODING_AGENT_HEADER = 'x-databricks-use-coding-agent-mode'

/** Public workspace URLs and private DNS aliases share this exact Unity AI Gateway route. */
export function isDatabricksClaudeGateway(baseUrl: string | undefined): boolean {
  if (!baseUrl) return false
  const url = URL.parse(baseUrl)
  return !!url && url.protocol === 'https:' && !url.username && !url.password && !url.href.includes('?') && !url.href.includes('#') &&
    (url.pathname === '/ai-gateway/anthropic' || url.pathname === '/ai-gateway/anthropic/')
}

// Databricks manual PAT setup: https://docs.databricks.com/aws/en/ai-gateway/coding-agent-claude
const gatewayEnv = {
  CLAUDE_CODE_USE_GATEWAY: '1',
  ENABLE_PROMPT_CACHING_1H: '1',
  ENABLE_TOOL_SEARCH: 'true'
}
const scopedVariables = new Set([...Object.keys(gatewayEnv), 'ANTHROPIC_CUSTOM_HEADERS'])

/** Install only application-owned switches. The local relay owns the header when present. */
export function scopeClaudeGatewayEnv(env: Record<string, string | undefined>, baseUrl: string | undefined, direct = false): void {
  for (const key of Object.keys(env)) if (scopedVariables.has(key.toUpperCase())) delete env[key]
  if (!isDatabricksClaudeGateway(baseUrl)) return
  Object.assign(env, gatewayEnv)
  if (direct) env.ANTHROPIC_CUSTOM_HEADERS = `${DATABRICKS_CODING_AGENT_HEADER}: true`
}

type Json = Record<string, unknown>
const record = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)

/** A single conservative fallback for Claude Code's optional reasoning profile on Unity Gateway.
 * Never run on success, rate limits, permission refusals, or arbitrary 400s. No upstream text is returned.
 * Keep the required Claude Code header, classifier safeguards, tools, cache controls and history intact.
 */
export function claudeCompatibilityRequest(
  request: Json, beta: string | undefined, failure: unknown, field?: string
): { body: Json; beta: string } | undefined {
  if (!record(failure) || !beta || !record(request.thinking) ||
      (request.thinking.type !== 'adaptive' && request.thinking.type !== 'enabled')) return
  const error = record(failure.error) ? failure.error : failure
  const allowed = new Set(['error', 'bad_request', 'invalid_request_error', 'invalid_request',
    'invalid_parameter_value', 'invalid_argument', 'unsupported_parameter', 'unsupported_value'])
  const codes = [failure.type, failure.error_code, failure.code, error.type, error.error_code, error.code].filter(c => c != null)
  if (!codes.length || !codes.some(c => c !== 'error') ||
      codes.some(c => typeof c !== 'string' || !allowed.has(c.toLowerCase()))) return
  const fields = [field, error.param, error.field, error.parameter, failure.param, failure.field, failure.parameter]
  if (fields.some(f => f != null && (typeof f !== 'string' || !['betas', 'anthropic-beta', 'thinking', 'thinking.type', 'thinking.display',
    'output_config', 'output_config.effort', 'context_management'].includes(f)))) return
  const headers = beta.split(',').map(item => item.trim()).filter(Boolean)
  const has = (name: string) => headers.some(item => item.startsWith(name + '-'))
  if (error.message != null && typeof error.message !== 'string') return
  const message = typeof error.message === 'string' ? error.message.slice(0, 1024).trim() : ''
  if (request.thinking.type === 'enabled') {
    // Claude Code sends a budgeted `enabled` profile for service names it does not recognise, and newer models reject it.
    // Only that exact rejection qualifies; the budget is not mapped, so the model's default effort applies.
    if (!/thinking\.type\.enabled\W{0,3}\s+is not supported/i.test(message)) return
    return { body: { ...request, thinking: { type: 'adaptive' } }, beta }
  }
  if (/safeguard|dangerous-tool-use|permission|denied|unauthori[sz]ed|quota|budget|rate.limit|not found|policy|authentication/i.test(message)) return
  const effort = record(request.output_config) && typeof request.output_config.effort === 'string'
  const profile = effort && has('effort') && has('interleaved-thinking') && has('afk-mode')
  const generic = !message || /^(?:bad request|invalid request|invalid request body)[.!]?$/i.test(message)
  const named = fields.some(f => f != null && f !== 'betas' && f !== 'anthropic-beta') ||
    /(?:thinking\.(?:display|type)|adaptive thinking|output_config\.effort|context_management)/i.test(message)
  const body = { ...request }
  const rejectedBeta = headers.filter(item => /^(?:interleaved-thinking|effort|afk-mode)-\d{4}-\d\d-\d\d$/.test(item) &&
    message.includes(item))
  if (!rejectedBeta.length && !named && !(profile && generic)) return
  // When the server identifies only an individual beta, remove just that beta and its paired field.
  const target = rejectedBeta.length ? rejectedBeta : undefined
  const omit = (name: string) => !target || target.some(item => item.startsWith(name + '-'))
  if (!target && Object.keys(request.thinking).every(k => k === 'type' || k === 'display')) delete body.thinking
  if (omit('effort') && record(request.output_config)) {
    const { effort: _effort, ...rest } = request.output_config
    if (Object.keys(rest).length) body.output_config = rest
    else delete body.output_config
  }
  const context = request.context_management
  if (!target && record(context) && Object.keys(context).length === 1 && Array.isArray(context.edits) &&
      context.edits.every(e => record(e) && typeof e.type === 'string' && /^clear_thinking_/.test(e.type))) {
    delete body.context_management
  }
  const kept = headers.filter(item => {
    if (target) return !target.includes(item)
    if (item.startsWith('context-management-') && !body.context_management) return false
    return !/^(?:interleaved-thinking|effort|afk-mode)-\d{4}-\d\d-\d\d$/.test(item)
  })
  if (kept.length === headers.length && body.thinking === request.thinking &&
      body.context_management === request.context_management && !effort) return
  return { body, beta: kept.join(',') }
}
