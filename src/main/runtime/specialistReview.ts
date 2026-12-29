import { isDeepStrictEqual } from 'node:util'
import { checkFields, deliveryNote, matchingFields, type DeliveryIntent } from './deliveryIntent'

/** A cue about the user's own request, never an authorization to delegate.
 * Anything ambiguous is left for the lead. No worker or file can set this. */
export function requestedReviewers(request: string): number | undefined {
  const text = request.slice(0, 4096)
  if (/\b(?:work (?:alone|solo)|handle (?:it|this) yourself|no need (?:to (?:use|ask|assign)|for) (?:\w+ ){0,3}(?:reviewers?|agents?|workers?)|no (?:more |additional |extra )?(?:reviews?|reviewers?|workers?|agents?|subagents?|delegation)|(?:do not|don't|never) (?:delegate|spawn|(?:use|ask|require|need|assign) (?:\w+ ){0,3}(?:reviewers?|agents?|subagents?|workers?))|skip (?:the )?(?:review|checks?))\b/i.test(text)) return 0
  const explicit = /(?:\b(?:use|assign|engage|ask|require|get|need)|(?:^|[.!?\n])\s*(?:please\s+)?have)\s+(?:at least\s+)?(two|three|four|[2-8])\s+(?:(?:separate|independent|different|distinct)\s+){0,3}(?:reviewers|verifiers)\b/i.exec(text) ??
    /\b(two|three|four|[2-8])\s+(?:(?:separate|independent|different|distinct)\s+){0,3}(?:reviewers|verifiers)\s+(?:must|should|shall|are required to)\b/i.exec(text)
  if (explicit) {
    const n = explicit[1].toLowerCase()
    return n === 'two' ? 2 : n === 'three' ? 3 : n === 'four' ? 4 : Number(n)
  }
  if (/\b(?:need[s]?|require[sd]?|perform|obtain|request|provide) (?:two )?independent (?:reviews?|checks?)\b[^.!?\n]{0,200}\b(?:different|distinct|separate) reviewers\b/i.test(text)) return 2
  return undefined
}

export interface CheckedReport {
  version: string
  worker: string
  current: boolean
  result: string
}

export function fields(text: string): Record<string, unknown> | undefined {
  if (text.length > 12_000) return
  const raw = text.trim()
  const body = /^```(?:json)?\s*([\s\S]+?)\s*```$/i.exec(raw)?.[1] ?? raw
  if (!body.startsWith('{') || !body.endsWith('}')) return
  try {
    const parsed = JSON.parse(body)
    if (Object.keys(parsed).length <= 64) return parsed
  } catch { /* Prose and incomplete values do not constitute a comparison. */ }
}

/** Distinct workers may verify the same field. Count a worker at most
 * once and match it to a separate requested section when possible.
 * Only explicit per-section review requests use this advisory comparison. */
function distinctSections(intent: DeliveryIntent, checks: readonly CheckedReport[]) {
  const coverage = new Map<string, Set<string>>()
  for (const c of checks) {
    const value = fields(c.result)
    if (!value) continue
    const keys = coverage.get(c.worker) ?? new Set<string>()
    for (const key of matchingFields(intent,value)) keys.add(key)
    coverage.set(c.worker,keys)
  }
  const matched = new Map<string,string>()
  const assign = (worker: string, seen: Set<string>): boolean => {
    for (const key of coverage.get(worker) ?? []) {
      if (seen.has(key)) continue
      seen.add(key)
      const prior = matched.get(key)
      if (prior === undefined || assign(prior,seen)) {
        matched.set(key,worker)
        return true
      }
    }
    return false
  }
  for (const worker of coverage.keys()) assign(worker,new Set())
  return matched.size
}

/** Never reflect field names, report values, filenames or worker prose in
 * the receipt. Even well-formed JSON is just data. A mismatch tells the
 * lead to check the source, not which answer to prefer. */
export function reviewHandoff(summary: string, checks: readonly CheckedReport[], expected?: number, intent?: DeliveryIntent) {
  const candidate = fields(summary)
  const current = checks.filter(c => c.current)
  const mismatches = candidate ? current.filter(c => {
    const report = fields(c.result)
    if (!report) return false
    try {
      return Object.keys(report).some(k => Object.hasOwn(candidate, k) && !isDeepStrictEqual(report[k], candidate[k]))
    } catch { return false } // Ignore pathologically nested values.
  }) : []
  const distinct = new Set(current.map(c => c.worker)).size
  const gaps: string[] = []
  const issue = intent && candidate && checkFields(intent, candidate, false)
  if (issue === 'missing') gaps.push('The proposed JSON has fewer fields than requested or has a different key. Check the original output requirements.')
  if (issue === 'type') gaps.push('A proposed field has a different type from the requested output. Check values and array ordering.')
  if (mismatches.length) {
    const versions = mismatches.slice(0, 4).map(c => c.version).join(', ')
    gaps.push('The proposed summary disagrees with ' + versions + '. Compare the differing fields against the current source and resolve or explain the difference.')
  }
  if (expected && distinct < expected) {
    const earlier = checks.filter(c => !c.current).slice(-4).map(c => c.version)
    gaps.push('Check the request for ' + expected + ' reviewers. Current specialist coverage is ' + distinct + ' of ' + expected + '.' +
      (earlier.length ? ' Compare earlier checks ' + earlier.join(', ') + ' against current inputs before reassigning.' : '') +
      ' Account for any separate reviews or report the gap. Do not repeat valid work.')
  } else if (expected && intent?.separateSections && intent.types.size >= expected &&
      distinctSections(intent,current) < expected) {
    gaps.push('The reports do not establish checks of separate sections. Verify coverage against the original request or flag the unresolved part. Keep valid checks.')
  }
  const note = current.length
    ? 'Reconcile the final answer with ' + current.slice(-4).map(c => c.version).join(', ') + ' and the latest user direction.'
    : checks.length ? 'Previous checks predate the latest direction. Verify changed conclusions before reporting.' : undefined
  const format = intent && deliveryNote(intent)
  return { gap: gaps.join(' ') || undefined, note: [note, format].filter(Boolean).join(' ') || undefined }
}
