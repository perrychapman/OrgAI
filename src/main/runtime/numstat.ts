import { CHANGED_FILE_STATS_MAX, type ChangedFileStat } from '@shared/types'

export interface ParsedNumstat {
  /** New paths in git's order (a rename lists its new path only); not capped. */
  changedFiles: string[]
  /** One entry per changed file, at most CHANGED_FILE_STATS_MAX. */
  stats: ChangedFileStat[]
  /** Files past the cap. */
  omitted: number
}

/** The two WorktreeInfo fields the stats travel in; empty when there are none. */
export interface ChangedFileStatFields {
  changedFileStats?: ChangedFileStat[]
  changedFileStatsOmitted?: number
}

function count(s: string): number | null {
  return /^\d+$/.test(s) ? Number(s) : null
}

/**
 * Parses `git diff --numstat -z` output. A record is `added\tremoved\tpath\0`; a rename or copy is
 * `added\tremoved\t\0old\0new\0`; a binary file shows `-` for both counts (null here). Bad records are skipped.
 */
export function parseNumstatZ(out: string): ParsedNumstat {
  const changedFiles: string[] = []
  const stats: ChangedFileStat[] = []
  let omitted = 0
  const parts = String(out ?? '').split('\0')
  for (let i = 0; i < parts.length; i++) {
    const head = parts[i]
    if (!head) continue
    const m = /^([^\t]*)\t([^\t]*)\t([\s\S]*)$/.exec(head)
    if (!m) continue
    let path = m[3]
    let renamedFrom: string | undefined
    if (path === '') {
      const from = parts[i + 1]
      const to = parts[i + 2]
      if (!from || !to) break
      renamedFrom = from
      path = to
      i += 2
    }
    changedFiles.push(path)
    if (stats.length < CHANGED_FILE_STATS_MAX) {
      stats.push({ path, added: count(m[1]), removed: count(m[2]), ...(renamedFrom ? { renamedFrom } : {}) })
    } else {
      omitted++
    }
  }
  return { changedFiles, stats, omitted }
}

/**
 * A git path for a sentence (merge message, tool result, run log): a path with control characters (a newline could
 * forge a "Harness:" line) or bidi / zero-width characters is written as a JSON string literal; any other path as is.
 * Git arguments keep the raw path.
 */
export function displayPath(path: string): string {
  if (!UNSAFE_PATH_CHAR.test(path)) return path
  const escaped = path.replace(/["\\]/g, '\\$&').replace(UNSAFE_PATH_CHARS, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
  return `"${escaped}"`
}
// eslint-disable-next-line no-control-regex
const UNSAFE_PATH_CHAR = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/
// eslint-disable-next-line no-control-regex
const UNSAFE_PATH_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

/** The WorktreeInfo fields for a parse: nothing when there are no stats. */
export function statFieldsOf(parsed: Pick<ParsedNumstat, 'stats' | 'omitted'>): ChangedFileStatFields {
  if (!parsed.stats.length) return {}
  return { changedFileStats: parsed.stats, ...(parsed.omitted > 0 ? { changedFileStatsOmitted: parsed.omitted } : {}) }
}
