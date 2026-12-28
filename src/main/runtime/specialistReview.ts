import { isDeepStrictEqual } from 'node:util'

/** A cue about the user's own request, never an authorization to delegate.
 * Anything ambiguous is left for the lead. No worker or file can set this. */
export function requestedReviewers(request: string): number | undefined {
  const text = request.slice(0, 4096)
  if (/\b(?:work (?:alone|solo)|handle (?:it|this) yourself|no (?:more |additional |extra )?(?:reviews?|reviewers?|workers?|agents?|subagents?|delegation)|(?:do not|don't|never) (?:delegate|spawn|(?:use|ask|require|need|assign) (?:\w+ ){0,3}(?:reviewers?|agents?|subagents?|workers?))|skip (?:the )?(?:review|checks?))\b/i.test(text)) return 0
  const explicit = /\b(?:use|assign|engage|ask|require|get|have|need)\s+(?:at least\s+)?(two|three|four|[2-8])\s+(?:(?:separate|independent|different|distinct)\s+)?(?:reviewers|verifiers)\b/i.exec(text) ??
    /\b(two|three|four|[2-8])\s+(?:(?:separate|independent|different|distinct)\s+)?(?:reviewers|verifiers)\s+(?:must|should|shall|are required to)\b/i.exec(text)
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

function fields(text: string): Record<string, unknown> | undefined {
  if (text.length > 12_000) return
  const raw = text.trim()
  const body = /^```(?:json)?\s*([\s\S]+?)\s*```$/i.exec(raw)?.[1] ?? raw
  if (!body.startsWith('{') || !body.endsWith('}')) return
  try {
    const parsed = JSON.parse(body)
    if (Object.keys(parsed).length <= 64) return parsed
  } catch { /* Prose and incomplete values do not constitute a comparison. */ }
}

/** Never reflect field names, report values, filenames or worker prose in
 * the receipt. Even well-formed JSON is just data. A mismatch tells the
 * lead to check the source, not which answer to prefer. */
export function reviewHandoff(summary: string, checks: readonly CheckedReport[], expected?: number) {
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
  if (mismatches.length) {
    const versions = mismatches.slice(0, 4).map(c => c.version).join(', ')
    gaps.push('The proposed summary disagrees with ' + versions + '. Compare the differing fields against the current source and resolve or explain the difference.')
  }
  if (expected && distinct < expected) {
    gaps.push('Check the request for ' + expected + ' reviewers. Current specialist coverage is ' + distinct + ' of ' + expected + '.' +
      (current.length < checks.length ? ' Keep earlier checks only where the inputs still apply.' : '') +
      ' Account for any separate reviews or report the gap. Do not repeat valid work.')
  }
  const note = current.length
    ? 'Reconcile the final answer with ' + current.slice(-4).map(c => c.version).join(', ') + ' and the latest user direction.'
    : checks.length ? 'Previous checks predate the latest direction. Verify changed conclusions before reporting.' : undefined
  return { gap: gaps.join(' ') || undefined, note }
}
