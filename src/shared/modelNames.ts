/**
 * Friendly display names for model ids served by proxies and gateways. Pure, no imports, never throws. Display only:
 * the id stays exact everywhere it is stored, priced, permitted or run.
 */

const MAX = 200

const REGION = /^(?:us-gov|us|eu|apac|global|jp|au|ca|ap)\./
const VENDOR = /^(?:anthropic|amazon|meta|mistral|cohere|ai21|deepseek|openai|google|qwen|writer)\./

const CLAUDE_FAMILIES = new Set(['opus', 'sonnet', 'haiku', 'fable', 'instant'])

/** Lower-case families whose first token is `<name>` or `<name><digit>`: name -> display. */
const NAMED: Record<string, string> = {
  gemini: 'Gemini',
  llama: 'Llama',
  mistral: 'Mistral',
  deepseek: 'DeepSeek',
  qwen: 'Qwen',
  grok: 'Grok'
}

const title = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1)

/** A qualifier word: "high" -> "High", "70b" -> "70B", "r1" -> "R1"; undefined for anything else. */
function word(t: string, lowerSizes = false): string | undefined {
  if (lowerSizes && (t === 'mini' || t === 'nano')) return t
  if (/^\d+(?:\.\d+)?b$/.test(t)) return t.toUpperCase()
  if (/^[a-z]+$/.test(t) || /^[a-z]\d{1,2}$/.test(t)) return title(t)
  return undefined
}

/** Leading numeric tokens as a version ("4","5" -> "4.5"; "2.5" -> "2.5"). Returns the version and the remaining tokens. */
function takeVersion(tokens: string[]): { version: string; rest: string[] } {
  const nums: string[] = []
  let i = 0
  while (i < tokens.length && /^\d{1,2}(?:\.\d+)?$/.test(tokens[i]!)) {
    nums.push(tokens[i]!)
    i++
    if (nums[nums.length - 1]!.includes('.')) break
  }
  return { version: nums.join('.'), rest: tokens.slice(i) }
}

function words(tokens: string[], lowerSizes = false): string[] | undefined {
  const out: string[] = []
  for (const t of tokens) {
    const w = word(t, lowerSizes)
    if (w === undefined) return undefined
    out.push(w)
  }
  return out
}

function claude(tokens: string[]): string | undefined {
  // New order: claude-<family>-<version>[-qualifier]; old order: claude-<version>-<family>[-qualifier].
  const rest = tokens.slice(1)
  if (!rest.length) return undefined
  let family: string
  let version: string
  let tail: string[]
  if (/^[a-z]+$/.test(rest[0]!)) {
    family = rest[0]!
    ;({ version, rest: tail } = takeVersion(rest.slice(1)))
  } else {
    const v = takeVersion(rest)
    if (!v.version || !v.rest.length) return undefined
    version = v.version
    family = v.rest[0]!
    tail = v.rest.slice(1)
  }
  if (!CLAUDE_FAMILIES.has(family)) return undefined
  const q = words(tail)
  if (!q) return undefined
  return ['Claude', title(family), version, ...q].filter(Boolean).join(' ')
}

function gpt(tokens: string[]): string | undefined {
  const m = /^gpt-?(\d+(?:\.\d+)?o?)$/.exec(tokens[0]!) ?? (tokens[0] === 'gpt' && tokens[1] && /^\d+(?:\.\d+)?o?$/.test(tokens[1]) ? [tokens[0], tokens[1]] : null)
  if (!m) return undefined
  const rest = tokens.slice(tokens[0] === 'gpt' ? 2 : 1)
  const minor = /^\d{1,2}$/.test(rest[0] ?? '') && !m[1]!.includes('.') ? rest.shift() : undefined
  const q = words(rest, true)
  return q ? [`GPT-${m[1]}${minor ? `.${minor}` : ''}`, ...q].join(' ') : undefined
}

function named(tokens: string[]): string | undefined {
  const m = /^([a-z]+?)(\d(?:\.\d+)?)?$/.exec(tokens[0]!)
  const display = m ? NAMED[m[1]!] : undefined
  if (!m || !display) return undefined
  const { version, rest } = takeVersion(m[2] ? [m[2], ...tokens.slice(1)] : tokens.slice(1))
  const q = words(rest)
  if (!q) return undefined
  // Qwen is named only with a version ("qwen38" is an admin's alias); the others read fine without one.
  if (m[1] === 'qwen' && !version) return undefined
  return [display, version, ...q].filter(Boolean).join(' ')
}

function derive(raw: string): string | undefined {
  let s = raw.toLowerCase()
  // The services namespace can hold any family, including a single name, hyphens or a dotted
  // version. Elsewhere require an underscore alias so Bedrock routes and ordinary IDs stay intact.
  const gateway = /^[\w-]+\.services\.([a-z][\w-]*(?:\.\d+[\w-]*)*)$/i.exec(raw) ??
    /^[\w-]+\.[\w-]+\.([a-z][a-z0-9]*(?:_[a-z0-9]+)+)$/i.exec(raw)
  if (gateway) {
    const alias = gateway[1]!.replaceAll('_', '-')
    const latest = /-latest$/i.test(alias) ? ' (Latest)' : ''
    const base = latest ? alias.slice(0, -7) : alias
    const known = derive(base)
    const generic = base.split('-').filter(Boolean).map(part => /[A-Z]/.test(part) ? part : word(part) ?? title(part)).join(' ')
    return (known ?? generic) + latest
  }
  // Normalize only a recognized model suffix. A catalog or schema can itself contain a vendor or tier name.
  const alias = /(?:^|[/.])(?:databricks[-_])?((?:claude|gpt|grok|anthropic)[-_][a-z0-9_-]+)$/.exec(s)?.[1]
  const latest = alias && /[-_]latest$/.test(alias) ? ' (Latest)' : ''
  if (alias) s = alias.replaceAll('_', '-').replace(/^anthropic-(?:claude-)?/, 'claude-').replace(/-latest$/, '')
  const namedGpt = /^gpt-(astra|sol|terra|luna)$/.exec(s)
  if (namedGpt) return `GPT ${title(namedGpt[1]!)}${latest}`
  if (s === 'grok' && latest) return 'Grok (Latest)'
  let context = ''
  const ctx = /\[(\d+)m\]$/.exec(s)
  if (ctx) {
    context = ` (${ctx[1]}M context)`
    s = s.slice(0, ctx.index)
  }
  s = s.slice(s.lastIndexOf('/') + 1)
  s = s.replace(/@[^@]*$/, '')
  s = s.replace(/-v\d+:\d+$/, '').replace(/:\d+$/, '')
  s = s.replace(REGION, '').replace(VENDOR, '')
  // Enterprise catalogs often use catalog.schema.model or databricks-model aliases.
  // Only strip routes when a recognizable model family follows.
  s = s.replace(/^.*\.(?=(?:claude-|gpt-?\d|chatgpt-\d|o\d(?:-|$)))/, '')
  s = s.replace(/^databricks-(?=(?:claude-|gpt-?\d|chatgpt-\d|o\d(?:-|$)))/, '')
  s = s.replace(/-\d{4}-\d{2}-\d{2}$/, '').replace(/-\d{8}$/, '')
  if (!s || s.includes('[') || s.includes(':')) return undefined
  const tokens = s.split('-')
  if (tokens.some((t) => !t)) return undefined
  let out: string | undefined
  if (tokens[0] === 'claude') out = claude(tokens)
  else if (tokens[0] === 'chatgpt') {
    const v = /^\d+(?:\.\d+)?o?$/.test(tokens[1] ?? '') ? tokens[1] : undefined
    const q = v ? words(tokens.slice(2)) : undefined
    out = v && q ? [`ChatGPT-${v}`, ...q].join(' ') : undefined
  } else if (/^gpt/.test(tokens[0]!)) out = gpt(tokens)
  else if (/^o\d{1,2}$/.test(tokens[0]!)) {
    const q = words(tokens.slice(1), true)
    out = q ? [tokens[0]!, ...q].join(' ') : undefined
  } else out = named(tokens)
  return out ? out + latest + context : undefined
}

/**
 * A readable name for a model id: routing prefixes (provider routes, Bedrock regions and vendors, `-v1:0`, Vertex
 * `@date`) and trailing dates are dropped, known families are spelled ("claude-sonnet-4-5-20250929" -> "Claude Sonnet
 * 4.5"). An id that matches no known pattern (an admin's own alias) comes back trimmed and unchanged. At most 200 chars.
 */
export function friendlyModelName(id: string): string {
  try {
    const trimmed = typeof id === 'string' ? id.trim().slice(0, MAX) : ''
    if (!trimmed) return trimmed
    const out = derive(trimmed)
    return out && out.length <= MAX ? out : trimmed
  } catch {
    return typeof id === 'string' ? id.trim().slice(0, MAX) : ''
  }
}
