// Pure helpers for the Files page (docs/design/app-design-system/pages/Files.md sections 3 and 5): the list's kind tag and
// "one fact" meta line, the context sentence, and the per-type preview bars (Outline, text size, Find, CSV filter and counts,
// the JSON tree, image backdrop and size line, slide grid). No React, no DOM, no store. Every input that comes from a file is
// treated as text: nothing here builds HTML, a selector or a style from it.
import type { OutputKind, OutputPreview, RunOutput } from '@shared/types'
import { relativeTime } from '@shared/view/runChains'
import { formatBytes, kindLabel, outputsCountLabel } from './outputs'

// ---------- List rows ----------

const KIND_TAG: Readonly<Record<OutputKind, string>> = {
  markdown: 'MD',
  docx: 'DOC',
  xlsx: 'XLS',
  pptx: 'DECK',
  mermaid: 'DGM',
  text: 'TXT',
  csv: 'CSV',
  json: 'JSON',
  svg: 'SVG',
  image: 'IMG',
  pdf: 'PDF',
  other: 'FILE'
}

/** The two- to four-letter tag on a row's kind tile ("MD", "DECK"). Decorative: the meta line names the kind in words. */
export function kindTag(kind: OutputKind): string {
  return KIND_TAG[kind] ?? 'FILE'
}

/** "1 open note", "3 open notes". */
function notesFact(n: number): string {
  return n === 1 ? '1 open note' : `${n} open notes`
}

/**
 * The row's one meta line: "Markdown · v3 · 2 h ago". The third part is one fact: open notes first (they ask for
 * something), then the count read from the loaded preview (slides, rows, pixels, lines; `fact`), else the age.
 */
export function rowFactLine(o: Pick<RunOutput, 'kind' | 'version' | 'openNoteCount' | 'createdAt' | 'updatedAt'>, fact: string | undefined, now: number): string {
  const notes = o.openNoteCount ?? 0
  const third = notes > 0 ? notesFact(notes) : fact || relativeTime(o.updatedAt ?? o.createdAt, now)
  return [kindLabel(o.kind), `v${o.version ?? 1}`, third].join(' · ')
}

/** The cache key a row's fact is kept under: a new version of the file is a new key, so an old count is never shown. */
export function factKey(o: Pick<RunOutput, 'id' | 'version' | 'updatedAt' | 'createdAt'>): string {
  return `${o.id}:${o.version ?? 1}:${o.updatedAt ?? o.createdAt}`
}

/** Lines in a text ("" is 0, a trailing newline does not count as a line). */
export function lineCount(text: string): number {
  if (!text) return 0
  let n = 1
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10 && i < text.length - 1) n++
  return n
}

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** "512 × 512" (whole pixels). */
export function pixelFact(w: number, h: number): string {
  return `${Math.round(w)} × ${Math.round(h)}`
}

/**
 * The fact a loaded preview gives a row, or null: "8 slides", "4 rows" (CSV, the header row not counted), "14 lines"
 * (JSON, text, Markdown). Images get theirs from the decoded picture (`pixelFact`); a cut preview gives no count.
 */
export function previewFact(p: OutputPreview, kind: OutputKind, csvRows?: number): string | null {
  if (p.kind === 'slides') return p.truncatedSlides ? null : plural(p.slides.length, 'slide', 'slides')
  if (p.kind !== 'text' || p.truncated) return null
  if (kind === 'csv') return csvRows === undefined ? null : plural(csvRows, 'row', 'rows')
  if (kind === 'json' || kind === 'text' || kind === 'markdown') return plural(lineCount(p.text), 'line', 'lines')
  return null
}

// ---------- Context row ----------

export interface FilesSummary {
  /** The bold part: "12 files" or "5 of 12 files". */
  lead: string
  /** The rest: " from 7 runs · 3 open notes" (empty parts left out). */
  rest: string
}

/** "12 files from 7 runs · 3 open notes", over what the filters leave ("5 of 12 files from 2 runs"). */
export function filesSummary(rows: readonly Pick<RunOutput, 'runId' | 'openNoteCount'>[], total: number): FilesSummary {
  const lead = rows.length === total ? outputsCountLabel(total) : `${rows.length} of ${outputsCountLabel(total)}`
  const runs = new Set(rows.map((o) => o.runId)).size
  const notes = rows.reduce((n, o) => n + (o.openNoteCount ?? 0), 0)
  return { lead, rest: `${runs > 0 ? ` from ${plural(runs, 'run', 'runs')}` : ''}${notes > 0 ? ` · ${notesFact(notes)}` : ''}` }
}

// ---------- Reading tools (Markdown, Word, text) ----------

/** Text size steps of the reading stage, as a scale of the look's own sizes. 1 is the look as designed. */
export const TEXT_SCALES: readonly number[] = [0.85, 0.92, 1, 1.08, 1.16, 1.25, 1.4]
export const TEXT_SCALE_KEY = 'orgai.outputsTextScale'

/** A stored scale, or 1 when it is missing or not one of the steps. */
export function readTextScale(raw: string | null): number {
  const n = Number(raw)
  return raw !== null && TEXT_SCALES.includes(n) ? n : 1
}

/** The next step up or down, held at the ends. */
export function stepTextScale(current: number, dir: -1 | 1): number {
  const at = TEXT_SCALES.indexOf(current)
  const from = at < 0 ? TEXT_SCALES.indexOf(1) : at
  return TEXT_SCALES[Math.min(TEXT_SCALES.length - 1, Math.max(0, from + dir))]
}

/** "Text size 108%". */
export function textScaleText(scale: number): string {
  return `Text size ${Math.round(scale * 100)}%`
}

export interface OutlineItem {
  /** 1 to 6. */
  level: number
  /** The heading's own text, trimmed and on one line. */
  text: string
  /** Its position among the stage's headings (the target to scroll to). */
  index: number
}

/** At most this many headings in the Outline menu. */
export const OUTLINE_MAX = 200

/** The Outline from the stage's headings in document order: empty headings dropped, capped, levels clamped to 1..6. */
export function outlineFrom(headings: readonly { level: number; text: string }[]): OutlineItem[] {
  const out: OutlineItem[] = []
  headings.forEach((h, index) => {
    const text = h.text.replace(/\s+/g, ' ').trim()
    if (!text || out.length >= OUTLINE_MAX) return
    out.push({ level: Math.min(6, Math.max(1, Math.round(h.level) || 1)), text: text.length > 120 ? `${text.slice(0, 119)}…` : text, index })
  })
  return out
}

export interface TextMatch {
  start: number
  end: number
}

/** At most this many Find matches are marked. */
export const FIND_MAX = 1000

/** Case-insensitive plain-text matches of `query` in `text` (no pattern syntax), not overlapping, at most `max`. */
export function findMatches(text: string, query: string, max = FIND_MAX): TextMatch[] {
  const q = query.toLocaleLowerCase()
  if (!q.trim()) return []
  const hay = text.toLocaleLowerCase()
  // Lower-casing can change a string's length (rare letters); then offsets would drift, so match on the original instead.
  const same = hay.length === text.length
  const src = same ? hay : text
  const needle = same ? q : query
  const out: TextMatch[] = []
  let at = src.indexOf(needle)
  while (at >= 0 && out.length < max) {
    out.push({ start: at, end: at + needle.length })
    at = src.indexOf(needle, at + needle.length)
  }
  return out
}

/** "2 of 14", "No matches", "" for an empty query; "1000+ matches" style when capped. */
export function findCountText(current: number, total: number, query: string, max = FIND_MAX): string {
  if (!query.trim()) return ''
  if (total === 0) return 'No matches'
  return `${current + 1} of ${total}${total >= max ? '+' : ''}`
}

/** The next match index going `dir` from `current`, wrapping. */
export function stepMatch(current: number, total: number, dir: -1 | 1): number {
  if (total <= 0) return 0
  return (((current + dir) % total) + total) % total
}

// ---------- CSV ----------

/** Rows whose cells contain `query` (case-insensitive). Row 0 is the file's header and always stays. Indices into `rows`. */
export function csvVisibleRows(rows: readonly (readonly string[])[], query: string): number[] {
  const q = query.trim().toLocaleLowerCase()
  const all = rows.map((_, i) => i)
  if (!q) return all
  return all.filter((i) => i === 0 || rows[i].some((c) => c.toLocaleLowerCase().includes(q)))
}

/** Data rows (every row after the header). */
export function csvDataRows(rows: readonly (readonly string[])[]): number {
  return Math.max(0, rows.length - 1)
}

/** "4 rows · 4 columns", or "2 of 4 rows · 4 columns" while a filter hides some. `more` adds "+" (the preview stopped). */
export function csvCountLine(rows: readonly (readonly string[])[], shown: number, more = false): string {
  const data = csvDataRows(rows)
  const cols = rows.reduce((n, r) => Math.max(n, r.length), 0)
  const shownData = Math.max(0, shown - (rows.length > 0 ? 1 : 0))
  const lead = shownData === data ? plural(data, 'row', 'rows') : `${shownData.toLocaleString('en-US')} of ${plural(data, 'row', 'rows')}`
  return `${lead}${more ? '+' : ''} · ${plural(cols, 'column', 'columns')}`
}

// ---------- JSON tree ----------

export type JsonValueKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null'

export interface JsonNode {
  /** A path id unique in the tree ("$", "$.0", "$.1.2"): positions only, never the file's keys. */
  id: string
  depth: number
  /** The member name in an object, the index in an array, null for the root. */
  key: string | number | null
  kind: JsonValueKind
  /** A leaf's text as JSON writes it (`"a"`, `12`, `true`, `null`); for a container its summary ("3 items", "2 keys"). */
  text: string
  children?: JsonNode[]
}

/** The tree view gives up past this many nodes or this much text (the Raw view still shows the file). */
export const JSON_TREE_MAX_NODES = 5000
export const JSON_TREE_MAX_CHARS = 1_000_000

export type JsonTreeResult = { ok: true; root: JsonNode; nodes: number } | { ok: false; reason: string }

/** Parses `text` and builds the tree. A parse error, a cut preview or a file past the caps gives a reason instead. */
export function buildJsonTree(text: string, truncated = false): JsonTreeResult {
  if (truncated) return { ok: false, reason: 'The preview of this file is cut short, so it shows as text.' }
  if (text.length > JSON_TREE_MAX_CHARS) return { ok: false, reason: 'This file is too large for the tree, so it shows as text.' }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'This file is not valid JSON, so it shows as text.' }
  }
  let count = 0
  const walk = (v: unknown, id: string, depth: number, key: string | number | null): JsonNode | null => {
    if (++count > JSON_TREE_MAX_NODES) return null
    if (Array.isArray(v)) {
      const children: JsonNode[] = []
      for (let i = 0; i < v.length; i++) {
        const c = walk(v[i], `${id}.${i}`, depth + 1, i)
        if (!c) return null
        children.push(c)
      }
      return { id, depth, key, kind: 'array', text: plural(v.length, 'item', 'items'), children }
    }
    if (v !== null && typeof v === 'object') {
      const entries = Object.entries(v as Record<string, unknown>)
      const children: JsonNode[] = []
      for (let i = 0; i < entries.length; i++) {
        const c = walk(entries[i][1], `${id}.${i}`, depth + 1, entries[i][0])
        if (!c) return null
        children.push(c)
      }
      return { id, depth, key, kind: 'object', text: plural(entries.length, 'key', 'keys'), children }
    }
    const kind: JsonValueKind = v === null ? 'null' : typeof v === 'string' ? 'string' : typeof v === 'number' ? 'number' : 'boolean'
    return { id, depth, key, kind, text: JSON.stringify(v) ?? String(v) }
  }
  const root = walk(value, '$', 0, null)
  if (!root) return { ok: false, reason: 'This file is too large for the tree, so it shows as text.' }
  return { ok: true, root, nodes: count }
}

/** Every container's id (what Expand all opens). */
export function jsonContainerIds(root: JsonNode): string[] {
  const out: string[] = []
  const walk = (n: JsonNode): void => {
    if (!n.children) return
    out.push(n.id)
    n.children.forEach(walk)
  }
  walk(root)
  return out
}

/** The ids open on arrival: the root and its direct containers (two levels shown). */
export function jsonDefaultOpen(root: JsonNode): Set<string> {
  const open = new Set<string>()
  if (root.children) {
    open.add(root.id)
    for (const c of root.children) if (c.children) open.add(c.id)
  }
  return open
}

/** The rows a reader sees: depth-first, children only under open containers. */
export function visibleJsonNodes(root: JsonNode, open: ReadonlySet<string>): JsonNode[] {
  const out: JsonNode[] = []
  const walk = (n: JsonNode): void => {
    out.push(n)
    if (n.children && open.has(n.id)) n.children.forEach(walk)
  }
  walk(root)
  return out
}

/** The parent id of a node id ("$.1.2" -> "$.1"), null for the root. */
export function jsonParentId(id: string): string | null {
  const at = id.lastIndexOf('.')
  return at < 0 ? null : id.slice(0, at)
}

// ---------- Image ----------

export type ImageBackdrop = 'checker' | 'dark' | 'light'
export const IMAGE_BACKDROP_KEY = 'orgai.outputsImageBackdrop'

export function readBackdrop(raw: string | null): ImageBackdrop {
  return raw === 'dark' || raw === 'light' ? raw : 'checker'
}

/** "512 × 512 · 18 KB"; either part alone when the other is unknown. */
export function imageSizeLine(natural: { w: number; h: number } | null, bytes: number | undefined): string {
  return [natural ? pixelFact(natural.w, natural.h) : '', bytes === undefined ? '' : formatBytes(bytes)].filter(Boolean).join(' · ')
}

// ---------- Deck ----------

/** The slide a Present key moves to from `at` of `count`, or null when the key is not one of Present's. */
export function presentKey(key: string, at: number, count: number): number | null {
  if (count <= 0) return null
  const last = count - 1
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
    case 'PageDown':
    case ' ':
    case 'Enter':
      return Math.min(last, at + 1)
    case 'ArrowLeft':
    case 'ArrowUp':
    case 'PageUp':
    case 'Backspace':
      return Math.max(0, at - 1)
    case 'Home':
      return 0
    case 'End':
      return last
    default:
      return null
  }
}
