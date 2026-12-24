type Json = Record<string, unknown>
const record = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)

export const TIER_BUDGET_CODES: ReadonlySet<string> = new Set([
  'MODEL_BUDGET_EXCEEDED', 'TIER_BUDGET_EXCEEDED', 'MODEL_TIER_BUDGET_EXCEEDED',
  'model_budget_exceeded', 'tier_budget_exceeded', 'model_tier_budget_exceeded'
])
export const BUDGET_CODES: ReadonlySet<string> = new Set([
  'BUDGET_EXCEEDED', 'budget_exceeded', 'BUDGET_LIMIT_EXCEEDED', 'budget_limit_exceeded'
])
export const tierBudgetCode = (code?: string): boolean => !!code && TIER_BUDGET_CODES.has(code)
const allowedTypes = new Set(['error', 'response.failed', 'api_error'])
const modelScopes = new Set(['model', 'tier', 'model_tier'])

/** Classify structured budget signals only, keeping ambiguous reports distinct from model-tier rejections. */
export function structuredBudgetCode(value: unknown): string | undefined {
  if (!record(value)) return undefined
  const response = record(value.response) ? value.response : undefined
  const parts = [value, response, value.error, response?.error].filter(record)
  const codes = parts.flatMap(part => [part.code, part.error_code, part.type]).filter(c => c != null)
  const tier = [...TIER_BUDGET_CODES].find(code => codes.includes(code))
  const generic = [...BUDGET_CODES].find(code => codes.includes(code))
  if (!tier && !generic) return undefined
  const scopes = parts.flatMap(part => [part.budget_scope, part.scope]).filter(scope => scope !== undefined)
  const conflict = codes.some(code => typeof code !== 'string' ||
    !(allowedTypes.has(code) || TIER_BUDGET_CODES.has(code) || BUDGET_CODES.has(code)))
  if (conflict || scopes.some(scope => typeof scope !== 'string' || !modelScopes.has(scope))) return 'BUDGET_EXCEEDED'
  return tier ?? (scopes.length ? 'TIER_BUDGET_EXCEEDED' : generic)
}

export function isProxyError(value: unknown): boolean {
  return record(value) && (value.type === 'error' || value.type === 'response.failed' ||
    (value.type === undefined && (value.error != null || value.error_code != null)))
}
