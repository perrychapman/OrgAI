/** A1 references, ranges and sheet-name rules for the xlsx editor (pure). */
import { hiddenCharIn } from '../capabilities/sanitize'

export const MAX_ROW = 1_048_576
export const MAX_COL = 16_384

export interface Pos {
  row: number
  col: number
}

export interface Rng {
  tl: Pos
  br: Pos
}

export function colLetters(col: number): string {
  let n = col
  let s = ''
  while (n > 0) {
    const r = (n - 1) % 26
    s = String.fromCharCode(65 + r) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

export function colNumber(letters: string): number | null {
  if (!/^[A-Za-z]{1,3}$/.test(letters)) return null
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n >= 1 && n <= MAX_COL ? n : null
}

export function parseCellRef(ref: unknown): Pos | null {
  if (typeof ref !== 'string') return null
  const m = /^([A-Za-z]{1,3})([1-9][0-9]{0,6})$/.exec(ref)
  if (!m) return null
  const col = colNumber(m[1])
  const row = Number(m[2])
  return col !== null && row >= 1 && row <= MAX_ROW ? { row, col } : null
}

export const addr = (p: Pos): string => `${colLetters(p.col)}${p.row}`

export function parseRange(ref: unknown): Rng | null {
  if (typeof ref !== 'string') return null
  const parts = ref.split(':')
  if (parts.length > 2) return null
  const a = parseCellRef(parts[0])
  const b = parts.length === 2 ? parseCellRef(parts[1]) : a
  if (!a || !b) return null
  return { tl: { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) }, br: { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) } }
}

/** A range from a file's `ref` / `sqref` text that may use `$` signs; null when it is not one plain range. */
export function parseFileRange(ref: string | undefined): Rng | null {
  return parseRange(ref === undefined ? undefined : ref.replace(/\$/g, ''))
}

export const rangeText = (r: Rng): string => (r.tl.row === r.br.row && r.tl.col === r.br.col ? addr(r.tl) : `${addr(r.tl)}:${addr(r.br)}`)

export const inRange = (r: Rng, row: number, col: number): boolean => row >= r.tl.row && row <= r.br.row && col >= r.tl.col && col <= r.br.col

export const cellsIn = (r: Rng): number => (r.br.row - r.tl.row + 1) * (r.br.col - r.tl.col + 1)

/** Why `name` cannot be a sheet name, or null. Excel rules: 1-31 characters, none of []:*?/\, no leading or trailing apostrophe. */
export function sheetNameProblem(name: unknown): string | null {
  if (typeof name !== 'string') return 'is not text'
  if (name.length < 1 || name.length > 31) return 'must be 1 to 31 characters'
  if (/[[\]:*?/\\]/.test(name)) return 'must not contain any of [ ] : * ? / \\'
  if (name.startsWith("'") || name.endsWith("'")) return 'must not start or end with an apostrophe'
  if (hiddenCharIn(name)) return 'contains a hidden or control character'
  if (name.toLowerCase() === 'history') return 'is reserved by Excel ("History")'
  if (!name.trim()) return 'is blank'
  return null
}
