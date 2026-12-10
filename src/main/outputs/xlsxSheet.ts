/**
 * One worksheet part for the part-level xlsx editor. The part's text is never re-serialised: `sheetData` is cut into
 * rows and cells by offsets, a row nobody touched is written back as the very same text, a touched row is rebuilt from
 * its own cells (untouched cells keep their text, so styles, `cm` / `vm`, shared formulas and everything else on them
 * stay), and everything outside `sheetData` (merged cells, conditional formats, data validations including x14 in
 * `extLst`, drawings, table parts, hyperlinks, sheet views, page setup, unknown elements) is never read for change. Only
 * `dimension` (grown, never shrunk) and `cols` (set_column_width) are edited outside `sheetData`.
 *
 * Cells written by OrgAI: numbers as `<v>`, booleans as `t="b"`, text as inline strings (`t="inlineStr"`, so the shared
 * string table stays byte for byte; Excel turns them into shared strings the next time it saves), formulas as `<f>` with
 * no cached `<v>`. An overwritten cell keeps its `s` and loses its other attributes and children. A string is ALWAYS text.
 *
 * Per-cell checks do not scan the sheet's lists: merges, array formulas and data tables sit in a RangeIndex (one sorted
 * list per row, a binary search per lookup; tall ranges in a short scanned list), `cols` is sorted once and bisected. A sheet
 * whose merges (or arrays, data tables, `col` spans) overlap, or that has more of them than the index bounds, refuses with a
 * sentence the first time it is checked (security review M4). Template mode (xlsxTemplate.ts) can also remove hyperlinks
 * and top-level elements by splice (`removeHyperlinksIn`, `removeTop`).
 */
import type { DocumentEditCell } from '@shared/types'
import { EditRefusal } from './editCommon'
import { stripLeadingEquals } from './editFormula'
import { MAX_COL, addr, colLetters, colNumber, inRange, parseFileRange, parseRange, type Pos, type Rng } from './xlsxRef'
import {
  LONE_SURROGATE,
  XML_BAD,
  attrVal,
  attrsFromTag,
  attrsOf,
  escText,
  kidsOf,
  qname,
  rootOf,
  scanChildren,
  tagString,
  withAttr,
  withAttrAfter,
  withoutAttr,
  type Attr,
  type Node,
  type Splice
} from './xlsxXml'

const NOT_SHEET = 'A sheet of this workbook is not laid out like an Excel worksheet OrgAI can edit; nothing was changed.'
const IMPLICIT = 'A sheet of this workbook writes rows or cells without their addresses, or out of order, which OrgAI does not edit; nothing was changed.'

export interface CellInfo {
  attrs: Attr[]
  /** Style index (0 when the cell has none). */
  s: number
  t: string | undefined
  hasValue: boolean
  f: { attrs: Attr[]; hasText: boolean } | undefined
  cm: boolean
  vm: boolean
}

const VALUE_RE = /<(?:[\w.-]+:)?v>[^<]|<(?:[\w.-]+:)?(?:is|f)[\s>/]/
const F_SPECIAL_RE = /<(?:[\w.-]+:)?f\s[^>]*\bt\s*=\s*["'](?:array|shared|dataTable)["']/

export function cellInfo(raw: string): CellInfo {
  const n = rootOf(raw)
  const attrs = attrsOf(raw, n)
  const kids = kidsOf(raw, n)
  const fn = kids.find((k) => k.name === 'f')
  const v = kids.find((k) => k.name === 'v')
  const hasValue = kids.some((k) => k.name === 'is' || k.name === 'f') || Boolean(v && v.closeStart > v.openEnd)
  const sRaw = Number(attrVal(attrs, 's') ?? '0')
  return {
    attrs,
    s: Number.isInteger(sRaw) && sRaw >= 0 ? sRaw : 0,
    t: attrVal(attrs, 't'),
    hasValue,
    f: fn ? { attrs: attrsOf(raw, fn), hasText: fn.closeStart > fn.openEnd } : undefined,
    cm: attrVal(attrs, 'cm') !== undefined,
    vm: attrVal(attrs, 'vm') !== undefined
  }
}

interface CellState {
  col: number
  raw: string
}

interface RowState {
  r: number
  open: string
  attrs: Attr[] | null
  cells: CellState[]
  tail: string
  /** The original text of an untouched row. */
  clean: string | null
}

interface ColState {
  min: number
  max: number
  attrs: Attr[]
  raw: string | null
}

export type WriteProblem =
  | { kind: 'merged'; anchor: string }
  | { kind: 'array'; ref: Rng }
  | { kind: 'dataTable'; ref: Rng }
  | { kind: 'shared'; ref: Rng }
  | { kind: 'dynamic' }

const REF_RE = /^([A-Za-z]{1,3})([0-9]{1,7})$/

function posOf(ref: string | undefined): Pos | null {
  if (!ref) return null
  const m = REF_RE.exec(ref)
  if (!m) return null
  const col = colNumber(m[1])
  const row = Number(m[2])
  return col !== null && row >= 1 ? { row, col } : null
}

const keyOf = (row: number, col: number): number => row * (MAX_COL + 1) + col

const OVERLAP = 'A sheet of this workbook has merged cells, array formulas, data tables or column settings that overlap, which Excel does not allow, so OrgAI cannot check a change against them; nothing was changed.'
const TOO_MANY = 'A sheet of this workbook has more merged cells, array formulas or data tables than OrgAI can check quickly; nothing was changed.'
/** A range taller than this is kept in a short list scanned in full; every other range is indexed row by row. */
const TALL_ROWS = 256
/** At most this many tall ranges per index (each is scanned per write). */
const TALL_MAX = 2_000
/** At most this many (row, range) entries per index (a sheet of 50,000 two-row merges uses 100,000). */
const INDEX_ENTRIES_MAX = 2_000_000

/**
 * Point lookup over the ranges of one kind (merges, array formulas, data tables) without scanning them per cell: each
 * short range is listed under every row it covers, sorted by its first column, so a lookup is a binary search over one
 * row's list. Ranges of one kind do not overlap in a valid file (Excel repairs one that does), so an overlap inside the
 * index refuses the sheet instead of giving a wrong answer; tall ranges (rare) are scanned in full, at most TALL_MAX.
 */
class RangeIndex {
  private readonly byRow = new Map<number, Rng[]>()
  private readonly tall: Rng[] = []

  constructor(ranges: readonly Rng[]) {
    let entries = 0
    for (const r of ranges) {
      const h = r.br.row - r.tl.row + 1
      if (h > TALL_ROWS) {
        this.tall.push(r)
        if (this.tall.length > TALL_MAX) throw new EditRefusal(TOO_MANY)
        continue
      }
      entries += h
      if (entries > INDEX_ENTRIES_MAX) throw new EditRefusal(TOO_MANY)
      for (let row = r.tl.row; row <= r.br.row; row++) {
        const list = this.byRow.get(row)
        if (list) list.push(r)
        else this.byRow.set(row, [r])
      }
    }
    for (const list of this.byRow.values()) {
      if (list.length < 2) continue
      list.sort((a, b) => a.tl.col - b.tl.col)
      for (let i = 1; i < list.length; i++) if (list[i - 1].br.col >= list[i].tl.col) throw new EditRefusal(OVERLAP)
    }
  }

  /** The first range holding (row, col) that `accept` takes, or undefined. */
  find(row: number, col: number, accept: (r: Rng) => boolean = () => true): Rng | undefined {
    const list = this.byRow.get(row)
    if (list) {
      let lo = 0
      let hi = list.length - 1
      let at = -1
      while (lo <= hi) {
        const mid = (lo + hi) >> 1
        if (list[mid].tl.col <= col) {
          at = mid
          lo = mid + 1
        } else hi = mid - 1
      }
      if (at >= 0 && list[at].br.col >= col && accept(list[at])) return list[at]
    }
    for (const r of this.tall) if (inRange(r, row, col) && accept(r)) return r
    return undefined
  }
}

/** `s` without characters XML cannot hold (counted in `stripped`). */
export function stripBad(s: string, stripped: { n: number }): string {
  const t = s.replace(XML_BAD, '').replace(LONE_SURROGATE, '�')
  if (t.length !== s.length) stripped.n += s.length - t.length
  return t
}

/** Cell text as written to the file. Excel reads _xHHHH_ as an escaped character: a literal one is written as _x005F_xHHHH_. */
export function cleanText(s: string, stripped: { n: number }): string {
  return stripBad(s, stripped).replace(/_(x[0-9A-Fa-f]{4}_)/g, '_x005F_$1')
}

export class SheetDoc {
  readonly pre: string
  dirty = false
  readonly merges: Rng[] = []
  readonly isProtected: boolean
  private readonly rows = new Map<number, RowState>()
  private readonly root: Node
  private readonly sheetData: Node
  private readonly tops: Node[]
  private implicit = false
  private arrays: RangeIndex | null = null
  private dataTables: RangeIndex | null = null
  private mergeIndex: RangeIndex | null = null
  private sharedAnchors: Map<number, Rng> | null = null
  private cols: ColState[] | null = null
  private colsNode: Node | undefined
  private colsDirty = false
  private readonly topEdits: Splice[] = []
  private box: { r1: number; r2: number; c1: number; c2: number } | null = null

  private constructor(readonly text: string) {
    this.root = rootOf(text)
    if (this.root.name !== 'worksheet') throw new EditRefusal(NOT_SHEET)
    this.pre = this.root.prefix ? `${this.root.prefix}:` : ''
    this.tops = kidsOf(text, this.root)
    const sd = this.tops.find((k) => k.name === 'sheetData')
    if (!sd) throw new EditRefusal(NOT_SHEET)
    this.sheetData = sd
    const prot = this.tops.find((k) => k.name === 'sheetProtection')
    const sheetAttr = prot ? attrVal(attrsOf(text, prot), 'sheet') : undefined
    this.isProtected = sheetAttr === '1' || sheetAttr === 'true'
    const mc = this.tops.find((k) => k.name === 'mergeCells')
    if (mc) {
      for (const m of kidsOf(text, mc)) {
        if (m.name !== 'mergeCell') continue
        const r = parseFileRange(attrVal(attrsOf(text, m), 'ref'))
        if (r) this.merges.push(r)
      }
    }
    this.colsNode = this.tops.find((k) => k.name === 'cols')
    this.scanRows()
  }

  static parse(text: string): SheetDoc {
    return new SheetDoc(text)
  }

  private scanRows(): void {
    const { text, sheetData } = this
    if (sheetData.selfClose) return
    let prev = 0
    for (const r of scanChildren(text, sheetData.openEnd, sheetData.closeStart)) {
      if (r.name !== 'row') {
        this.implicit = true
        continue
      }
      const open = text.slice(r.start, r.openEnd)
      const rm = /\sr\s*=\s*["']([0-9]+)["']/.exec(open)
      const rn = rm ? Number(rm[1]) : 0
      if (!rm || rn <= prev) this.implicit = true
      const row: RowState = { r: rn || prev + 1, open, attrs: null, cells: [], tail: '', clean: text.slice(r.start, r.end) }
      prev = row.r
      if (!r.selfClose) {
        let pc = 0
        for (const c of scanChildren(text, r.openEnd, r.closeStart)) {
          if (c.name !== 'c') {
            row.tail += text.slice(c.start, c.end)
            continue
          }
          const cm = /\sr\s*=\s*["']([A-Za-z]+)[0-9]+["']/.exec(text.slice(c.start, c.openEnd))
          const col = cm ? colNumber(cm[1]) : null
          if (col === null || col <= pc) {
            this.implicit = true
            continue
          }
          pc = col
          row.cells.push({ col, raw: text.slice(c.start, c.end) })
        }
      }
      this.rows.set(row.r, row)
    }
  }

  /** Refuses a sheet whose rows or cells cannot be addressed one by one (never written by Excel). */
  assertEditable(): void {
    if (this.implicit) throw new EditRefusal(IMPLICIT)
  }

  // ---------- reading ----------

  private rowAttrs(row: RowState): Attr[] {
    if (!row.attrs) row.attrs = attrsFromTag(row.open)
    return row.attrs
  }

  hasRow(r: number): boolean {
    return this.rows.has(r)
  }

  rowNumbers(): number[] {
    return [...this.rows.keys()].sort((a, b) => a - b)
  }

  private find(row: RowState, col: number): number {
    let lo = 0
    let hi = row.cells.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const c = row.cells[mid].col
      if (c === col) return mid
      if (c < col) lo = mid + 1
      else hi = mid - 1
    }
    return -(lo + 1)
  }

  getCell(row: number, col: number): CellInfo | undefined {
    const rs = this.rows.get(row)
    if (!rs) return undefined
    const i = this.find(rs, col)
    return i >= 0 ? cellInfo(rs.cells[i].raw) : undefined
  }

  /** The `s` of the cell, or undefined when there is no such cell. */
  styleAt(row: number, col: number): number | undefined {
    return this.getCell(row, col)?.s
  }

  rowAttr(row: number, name: string): string | undefined {
    const rs = this.rows.get(row)
    return rs ? attrVal(this.rowAttrs(rs), name) : undefined
  }

  /** The cells of a row in column order. */
  cellsOf(row: number): Array<{ col: number; info: CellInfo }> {
    const rs = this.rows.get(row)
    return rs ? rs.cells.map((c) => ({ col: c.col, info: cellInfo(c.raw) })) : []
  }

  rowHasValue(row: number): boolean {
    const rs = this.rows.get(row)
    return Boolean(rs && rs.cells.some((c) => VALUE_RE.test(c.raw)))
  }

  /** The last row that holds a value or a formula (0 for an empty sheet); styled empty cells do not count. */
  lastUsedRow(): number {
    const keys = this.rowNumbers()
    for (let i = keys.length - 1; i >= 0; i--) if (this.rowHasValue(keys[i])) return keys[i]
    return 0
  }

  /** The style a new cell in this place takes: the row's own format when `customFormat`, else the column's. */
  newCellStyle(row: number, col: number): number | undefined {
    const rs = this.rows.get(row)
    if (rs) {
      const a = this.rowAttrs(rs)
      const cf = attrVal(a, 'customFormat')
      if (cf === '1' || cf === 'true') {
        const s = Number(attrVal(a, 's'))
        if (Number.isInteger(s) && s > 0) return s
      }
    }
    const c = this.colAt(col)
    if (c) {
      const s = Number(attrVal(c.attrs, 'style'))
      if (Number.isInteger(s) && s > 0) return s
    }
    return undefined
  }

  /** Index of the `col` span covering `col` (the spans are sorted and do not overlap), or -1; a binary search, not a scan per cell. */
  private colIndex(col: number): number {
    const cols = this.colStates()
    let lo = 0
    let hi = cols.length - 1
    let at = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (cols[mid].min <= col) {
        at = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    return at >= 0 && cols[at].max >= col ? at : -1
  }

  private colAt(col: number): ColState | undefined {
    const i = this.colIndex(col)
    return i < 0 ? undefined : this.cols![i]
  }

  /** True when the worksheet has this top-level element (`autoFilter`, `hyperlinks`, `conditionalFormatting`...). */
  hasTop(name: string): boolean {
    return this.tops.some((k) => k.name === name)
  }

  /** The width of the column (from the `col` span covering it) and whether it was set by hand, or undefined. */
  columnWidth(col: number): number | undefined {
    const c = this.colAt(col)
    if (!c) return undefined
    const w = Number(attrVal(c.attrs, 'width'))
    return Number.isFinite(w) && attrVal(c.attrs, 'width') !== undefined ? w : undefined
  }

  private colStates(): ColState[] {
    if (this.cols) return this.cols
    const out: ColState[] = []
    const node = this.colsNode
    if (node && !node.selfClose) {
      for (const k of kidsOf(this.text, node)) {
        if (k.name !== 'col') continue
        const attrs = attrsOf(this.text, k)
        const min = Number(attrVal(attrs, 'min'))
        const max = Number(attrVal(attrs, 'max'))
        if (Number.isInteger(min) && Number.isInteger(max) && min >= 1 && max >= min) out.push({ min, max, attrs, raw: this.text.slice(k.start, k.end) })
      }
    }
    // Excel writes the spans in column order without overlap; sort so a lookup can bisect (a stable sort keeps a sorted file as it is).
    out.sort((a, b) => a.min - b.min)
    for (let i = 1; i < out.length; i++) if (out[i - 1].max >= out[i].min) throw new EditRefusal(OVERLAP)
    this.cols = out
    return out
  }

  // ---------- guards ----------

  private ensureGuards(): void {
    if (this.arrays) return
    const arrays: Rng[] = []
    const dataTables: Rng[] = []
    const shared = new Map<number, Rng>()
    for (const rs of this.rows.values()) {
      for (const c of rs.cells) {
        if (!F_SPECIAL_RE.test(c.raw)) continue
        const f = cellInfo(c.raw).f
        if (!f) continue
        const t = attrVal(f.attrs, 't')
        const ref = parseFileRange(attrVal(f.attrs, 'ref'))
        if (t === 'array' && ref) arrays.push(ref)
        else if (t === 'dataTable' && ref) dataTables.push(ref)
        else if (t === 'shared' && f.hasText) shared.set(keyOf(rs.r, c.col), ref ?? { tl: { row: rs.r, col: c.col }, br: { row: rs.r, col: c.col } })
      }
    }
    this.sharedAnchors = shared
    this.dataTables = new RangeIndex(dataTables)
    this.arrays = new RangeIndex(arrays)
  }

  /** Why a value may not be written at row, col (merged non-anchor, array formula, data table, shared formula anchor, dynamic array), or null. */
  writeProblem(row: number, col: number): WriteProblem | null {
    if (!this.mergeIndex) this.mergeIndex = new RangeIndex(this.merges)
    const m = this.mergeIndex.find(row, col, (r) => !(r.tl.row === row && r.tl.col === col))
    if (m) return { kind: 'merged', anchor: addr(m.tl) }
    this.ensureGuards()
    const arr = this.arrays!.find(row, col)
    if (arr) return { kind: 'array', ref: arr }
    const dt = this.dataTables!.find(row, col)
    if (dt) return { kind: 'dataTable', ref: dt }
    const sh = this.sharedAnchors!.get(keyOf(row, col))
    if (sh) return { kind: 'shared', ref: sh }
    const c = this.getCell(row, col)
    if (c && (c.cm || c.vm)) return { kind: 'dynamic' }
    return null
  }

  // ---------- writing ----------

  private rowFor(r: number): RowState {
    let rs = this.rows.get(r)
    if (!rs) {
      rs = { r, open: `<${this.pre}row r="${r}">`, attrs: [{ name: 'r', raw: String(r) }], cells: [], tail: '', clean: null }
      this.rows.set(r, rs)
    }
    rs.clean = null
    this.dirty = true
    return rs
  }

  private touch(row: number, col: number): void {
    const b = this.box
    if (!b) this.box = { r1: row, r2: row, c1: col, c2: col }
    else {
      b.r1 = Math.min(b.r1, row)
      b.r2 = Math.max(b.r2, row)
      b.c1 = Math.min(b.c1, col)
      b.c2 = Math.max(b.c2, col)
    }
  }

  /** A new empty row that copies the layout of `from` (format and a fixed height), when `row` does not exist yet. */
  createRowLike(row: number, from: number): void {
    if (this.rows.has(row)) return
    const src = this.rows.get(from)
    const rs = this.rowFor(row)
    if (!src) return
    const a = this.rowAttrs(src)
    let attrs = this.rowAttrs(rs)
    for (const n of ['s', 'customFormat']) {
      const v = attrVal(a, n)
      if (v !== undefined) attrs = withAttr(attrs, n, v)
    }
    const ch = attrVal(a, 'customHeight')
    const ht = attrVal(a, 'ht')
    if ((ch === '1' || ch === 'true') && ht !== undefined) attrs = withAttr(withAttr(attrs, 'ht', ht), 'customHeight', '1')
    rs.attrs = attrs
  }

  private cellRaw(ref: string, s: number, v: DocumentEditCell, stripped: { n: number }): string {
    const p = this.pre
    const sAttr = s > 0 ? ` s="${s}"` : ''
    if (v === null) return `<${p}c r="${ref}"${sAttr}/>`
    if (typeof v === 'number') return `<${p}c r="${ref}"${sAttr}><${p}v>${Object.is(v, -0) ? '0' : String(v)}</${p}v></${p}c>`
    if (typeof v === 'boolean') return `<${p}c r="${ref}"${sAttr} t="b"><${p}v>${v ? 1 : 0}</${p}v></${p}c>`
    if (typeof v === 'string') {
      const t = cleanText(v, stripped)
      const keep = /^\s|\s$|[\n\t]|  /.test(t) ? ' xml:space="preserve"' : ''
      return `<${p}c r="${ref}"${sAttr} t="inlineStr"><${p}is><${p}t${keep}>${escText(t)}</${p}t></${p}is></${p}c>`
    }
    const f = stripBad(stripLeadingEquals(v.formula), stripped)
    return `<${p}c r="${ref}"${sAttr}><${p}f>${escText(f)}</${p}f></${p}c>`
  }

  /**
   * Write one cell's value. An existing cell keeps its `s`; a new cell (or an existing one with no style) takes
   * `fallback`, else the row's / column's format. A null on a cell with no style removes the cell.
   */
  put(row: number, col: number, v: DocumentEditCell, fallback: number | undefined, stripped: { n: number }): void {
    // Clearing a cell that is not there changes nothing (and must not create an empty row).
    if (v === null && this.getCell(row, col) === undefined) return
    const rs = this.rowFor(row)
    const i = this.find(rs, col)
    const old = i >= 0 ? cellInfo(rs.cells[i].raw) : undefined
    let s = old?.s ?? 0
    if (!s) s = fallback ?? (old ? 0 : (this.newCellStyle(row, col) ?? 0))
    if (v === null && !s) {
      if (i >= 0) rs.cells.splice(i, 1)
      return
    }
    const raw = this.cellRaw(`${colLetters(col)}${row}`, s, v, stripped)
    if (i >= 0) rs.cells[i] = { col, raw }
    else rs.cells.splice(-(i + 1), 0, { col, raw })
    this.touch(row, col)
  }

  /** Remove a cell's value and formula but keep its style (a cell with no style goes away). */
  clearValue(row: number, col: number): void {
    const rs = this.rows.get(row)
    if (!rs) return
    const i = this.find(rs, col)
    if (i < 0) return
    const info = cellInfo(rs.cells[i].raw)
    if (!info.hasValue && info.t === undefined && !info.cm && !info.vm) return
    this.rowFor(row)
    if (!info.s) rs.cells.splice(i, 1)
    else rs.cells[i] = { col, raw: `<${this.pre}c r="${colLetters(col)}${row}" s="${info.s}"/>` }
  }

  /** Give a cell the format `s` (a blank cell is created when the cell is absent and s > 0). Values stay. */
  setStyle(row: number, col: number, s: number): void {
    const rs0 = this.rows.get(row)
    const i0 = rs0 ? this.find(rs0, col) : -1
    if (i0 < 0 && s === 0) return
    if (i0 >= 0 && rs0) {
      const n = rootOf(rs0.cells[i0].raw)
      const attrs = attrsOf(rs0.cells[i0].raw, n)
      const cur = Number(attrVal(attrs, 's') ?? '0') || 0
      if (cur === s) return
    }
    const rs = this.rowFor(row)
    const i = this.find(rs, col)
    if (i < 0) {
      rs.cells.splice(-(i + 1), 0, { col, raw: `<${this.pre}c r="${colLetters(col)}${row}" s="${s}"/>` })
    } else {
      const raw = rs.cells[i].raw
      const n = rootOf(raw)
      const attrs = s === 0 ? withoutAttr(attrsOf(raw, n), 's') : withAttrAfter(attrsOf(raw, n), 's', String(s), 'r')
      rs.cells[i] = { col, raw: tagString(qname(n), attrs, n.selfClose) + raw.slice(n.openEnd) }
    }
    this.touch(row, col)
  }

  // ---------- template mode: removing what is attached to cells that were cleared ----------

  /** The relationship id (`r:id`) a top-level element such as `legacyDrawing` names, or undefined. */
  topRid(name: string): string | undefined {
    const n = this.tops.find((k) => k.name === name)
    if (!n) return undefined
    for (const a of attrsOf(this.text, n)) if (a.name === 'r:id' || a.name.endsWith(':id')) return attrVal([a], a.name)
    return undefined
  }

  /** Remove a top-level element (its text goes at `render`); false when there is none. */
  removeTop(name: string): boolean {
    const n = this.tops.find((k) => k.name === name)
    if (!n) return false
    this.topEdits.push({ start: n.start, end: n.end, text: '' })
    this.dirty = true
    return true
  }

  /**
   * Remove every `hyperlink` whose `ref` touches `region` (and the whole `hyperlinks` element when none is left). Returns
   * the relationship ids of the removed ones (external targets live in the sheet's rels; the caller drops those that
   * nothing uses any more) and how many went.
   */
  removeHyperlinksIn(region: Rng): { removed: number; rids: string[] } {
    const hl = this.tops.find((k) => k.name === 'hyperlinks')
    if (!hl || hl.selfClose) return { removed: 0, rids: [] }
    const kids = kidsOf(this.text, hl).filter((k) => k.name === 'hyperlink')
    const gone: Node[] = []
    const rids: string[] = []
    for (const k of kids) {
      const a = attrsOf(this.text, k)
      const ref = parseFileRange(attrVal(a, 'ref'))
      if (!ref || ref.br.row < region.tl.row || ref.tl.row > region.br.row || ref.br.col < region.tl.col || ref.tl.col > region.br.col) continue
      gone.push(k)
      for (const x of a) if (x.name === 'r:id' || x.name.endsWith(':id')) rids.push(attrVal([x], x.name) ?? '')
    }
    if (!gone.length) return { removed: 0, rids: [] }
    if (gone.length === kids.length && kidsOf(this.text, hl).length === kids.length) this.topEdits.push({ start: hl.start, end: hl.end, text: '' })
    else for (const k of gone) this.topEdits.push({ start: k.start, end: k.end, text: '' })
    this.dirty = true
    return { removed: gone.length, rids: rids.filter(Boolean) }
  }

  /** Set a column's width: a `col` span is split when it covers more than this column; its style is kept. */
  setColumnWidth(col: number, width: number): void {
    const cols = this.colStates()
    const w = String(width)
    const mk = (base: Attr[], min: number, max: number, withWidth: boolean): ColState => {
      let a = withAttr(withAttr(base, 'min', String(min)), 'max', String(max))
      if (withWidth) {
        a = withAttr(withAttr(a, 'width', w), 'customWidth', '1')
        if (width === 0) a = withAttr(a, 'hidden', '1')
      }
      return { min, max, attrs: a, raw: null }
    }
    const i = this.colIndex(col)
    if (i >= 0) {
      const c = cols[i]
      const pieces: ColState[] = []
      if (c.min < col) pieces.push(mk(c.attrs, c.min, col - 1, false))
      pieces.push(mk(c.attrs, col, col, true))
      if (c.max > col) pieces.push(mk(c.attrs, col + 1, c.max, false))
      cols.splice(i, 1, ...pieces)
    } else {
      const at = cols.findIndex((c) => c.min > col)
      const fresh = mk([], col, col, true)
      if (at < 0) cols.push(fresh)
      else cols.splice(at, 0, fresh)
    }
    this.colsDirty = true
    this.dirty = true
  }

  // ---------- output ----------

  private rowText(rs: RowState): string {
    if (rs.clean !== null) return rs.clean
    const qn = `${this.pre}row`
    const attrs = withoutAttr(this.rowAttrs(rs), 'spans')
    const inner = rs.cells.map((c) => c.raw).join('') + rs.tail
    return inner ? `${tagString(qn, attrs, false)}${inner}</${qn}>` : tagString(qn, attrs, true)
  }

  render(): string {
    if (!this.dirty) return this.text
    const { text, sheetData } = this
    const out: Splice[] = [...this.topEdits]
    const rowsText = this.rowNumbers().map((r) => this.rowText(this.rows.get(r)!)).join('')
    const sdq = qname(sheetData)
    const open = sheetData.selfClose ? text.slice(sheetData.start, sheetData.openEnd - 2).replace(/\s+$/, '') + '>' : text.slice(sheetData.start, sheetData.openEnd)
    out.push({ start: sheetData.start, end: sheetData.end, text: `${open}${rowsText}</${sdq}>` })
    if (this.colsDirty && this.cols) {
      const cq = `${this.pre}cols`
      const items = this.cols.map((c) => c.raw ?? tagString(`${this.pre}col`, c.attrs, true)).join('')
      const el = `<${cq}>${items}</${cq}>`
      if (this.colsNode) out.push({ start: this.colsNode.start, end: this.colsNode.end, text: this.cols.length ? el : '' })
      else if (this.cols.length) out.push({ start: sheetData.start, end: sheetData.start, text: el })
    }
    const dim = this.tops.find((k) => k.name === 'dimension')
    if (dim && this.box) {
      const a = attrsOf(text, dim)
      const old = parseRange(attrVal(a, 'ref') ?? '')
      const b = this.box
      const next: Rng = old
        ? { tl: { row: Math.min(old.tl.row, b.r1), col: Math.min(old.tl.col, b.c1) }, br: { row: Math.max(old.br.row, b.r2), col: Math.max(old.br.col, b.c2) } }
        : { tl: { row: b.r1, col: b.c1 }, br: { row: b.r2, col: b.c2 } }
      const ref = next.tl.row === next.br.row && next.tl.col === next.br.col ? addr(next.tl) : `${addr(next.tl)}:${addr(next.br)}`
      if (ref !== attrVal(a, 'ref')) out.push({ start: dim.start, end: dim.openEnd, text: tagString(qname(dim), withAttr(a, 'ref', ref), dim.selfClose) })
    }
    let result = text
    for (const s of out.sort((x, y) => y.start - x.start || y.end - x.end)) result = result.slice(0, s.start) + s.text + result.slice(s.end)
    return result
  }
}
