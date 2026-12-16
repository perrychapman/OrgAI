/**
 * Export writes what the Usage page shows (app redesign P2). Main writes the CSV for the period, kinds and projects
 * (runs:usageOverviewCsv, its own quoting and formula guard); the narrowings the page applies on top (a day or hour, a
 * connection, "no price", Ask / Chat inside work runs, a model or role) are applied here by keeping only the records of
 * the runs the page lists. Records are kept byte for byte; nothing is re-quoted. Pure.
 *
 * A record is matched to a run by its `started_utc` and `project` cells, counted as a multiset: as many records are kept
 * for a (start, project) pair as the page lists runs for it. Two runs of one project that started in the same millisecond
 * are told apart by nothing else, so when the page lists only one of them the first record is kept, which may be the
 * other run (the count is still right). Unknown cost stays as main wrote it: an empty `cost_usd` (never 0) and
 * `cost_partial` true for a lower bound.
 */
import type { UsageOverviewRow } from '@shared/types'

/** Splits CSV text into raw records (RFC 4180: a quoted field may hold commas, quotes and line breaks). */
export function csvRecords(text: string): string[] {
  const out: string[] = []
  let start = 0
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"') quoted = !quoted
    else if (!quoted && (ch === '\n' || ch === '\r')) {
      out.push(text.slice(start, i))
      if (ch === '\r' && text[i + 1] === '\n') i++
      start = i + 1
    }
  }
  if (start < text.length) out.push(text.slice(start))
  return out
}

/** The cells of one raw record, unquoted. */
export function csvCells(record: string): string[] {
  const cells: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < record.length; i++) {
    const ch = record[i]
    if (quoted) {
      if (ch === '"' && record[i + 1] === '"') {
        cur += '"'
        i++
      } else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      cells.push(cur)
      cur = ''
    } else cur += ch
  }
  cells.push(cur)
  return cells
}

/** The page's project name as main writes it in the `project` cell (a formula-looking name gets a leading apostrophe). */
function csvText(s: string): string {
  return /^[\t\r\n]/.test(s) || /^[=+\-@＝＋－＠]/.test(s.trimStart()) ? `'${s}` : s
}

/**
 * Keeps the header and the records of `rows` only. Returns the CSV (with the BOM main wrote, if any) and the number of
 * records kept. Without the two key columns the text is returned unchanged.
 */
export function narrowCsv(csv: string, rows: readonly Pick<UsageOverviewRow, 'startedAt' | 'projectName'>[]): { csv: string; kept: number } {
  const bom = csv.startsWith('﻿') ? '﻿' : ''
  const records = csvRecords(bom ? csv.slice(1) : csv)
  if (records.length === 0) return { csv, kept: 0 }
  const head = csvCells(records[0]!)
  const iStart = head.indexOf('started_utc')
  const iProject = head.indexOf('project')
  if (iStart < 0 || iProject < 0) return { csv, kept: records.length - 1 }
  const want = new Map<string, number>()
  for (const r of rows) {
    // Main writes an empty started_utc for a time it cannot format; so does this key (never a RangeError).
    const valid = Number.isFinite(r.startedAt) && Math.abs(r.startedAt) <= 8.64e15
    const k = `${valid ? new Date(r.startedAt).toISOString() : ''}\u0000${csvText(r.projectName)}`
    want.set(k, (want.get(k) ?? 0) + 1)
  }
  const kept: string[] = [records[0]!]
  for (const rec of records.slice(1)) {
    if (rec === '') continue
    const c = csvCells(rec)
    const k = `${c[iStart] ?? ''}\u0000${c[iProject] ?? ''}`
    const n = want.get(k) ?? 0
    if (n <= 0) continue
    want.set(k, n - 1)
    kept.push(rec)
  }
  return { csv: bom + kept.join('\r\n'), kept: kept.length - 1 }
}
