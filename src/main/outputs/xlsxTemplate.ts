/**
 * produce_output xlsx with a `template`: `xlsxFromTemplate(template, workbook)` returns the template workbook with the
 * given sheets written into it. The bytes already passed the template checks (zipGuard, content types, macros,
 * encryption, signatures, external links, OLE, labels: templateCommon.ts) and docProps are rewritten afterwards by another
 * module, so this leaves docProps alone. It works on the template at the part level with the same internals as
 * editXlsx.ts (xlsxBook.ts, xlsxSheet.ts, xlsxStyles.ts): only the sheets it writes into, `xl/styles.xml` (new number
 * formats), `xl/workbook.xml` (recalculation), a table part and the bookkeeping parts change; every other part (theme,
 * charts, images, other sheets, defined names, shared strings) is the template's own bytes. The template buffer is never
 * modified (a new package is generated).
 *
 * Input rules are produce_output's own (OUTPUT_XLSX_MAX_SHEETS / _MAX_ROWS / _MAX_COLUMNS / _CELL_MAX_CHARS, names through
 * writers.ts `sanitizeSheetNames`): values are text, numbers, booleans and null; a string is ALWAYS text (never a
 * formula), there are no formulas in the input.
 *
 * A sheet whose (sanitized) name matches a template sheet, case-insensitively, FILLS that sheet:
 * - the header row is the template sheet's first row (within the first 50) that holds a value, else row 1; the first
 *   column with a value in it is where the data starts (column A when there is none);
 * - `columns[].header` overwrite the header cells and keep their styles (a header cell past the template's keeps the style
 *   of the cell to its left; template header cells past the given columns stay as they are); rows go from the next row
 *   down. A title banner above the real header counts as the header row, because it is the first row with a value;
 * - each column takes the style of the template's first data row (the first row below the header that has cells, within
 *   50 rows); a column with no style there keeps what the cell has;
 * - everything the template holds below the header in the data columns that the new rows do not overwrite is cleared
 *   (values AND formulas, styles kept), so old data never mixes with new. FORMULAS IN THE DATA AREA (a totals row, a
 *   calculated column) ARE CLEARED LIKE VALUES, never moved or adjusted: a produced workbook holds values only. A
 *   formula cell outside the data columns, above the header or on another sheet stays. A shared or array formula that
 *   reaches outside the cleared area, a merged cell or a dynamic-array cell in the data area refuses the call;
 * - an Excel table whose header row is that row has its `ref` (and autoFilter) resized to the new data (at least one data
 *   row) and its column names set to the new headers; a table with a totals row, or calculated columns when a header
 *   changes, refuses (OrgAI cannot move or rewrite them). Conditional formats, data validations, merged cells, hyperlinks,
 *   defined names, a sheet-level filter and formulas elsewhere keep their old ranges (a note says so);
 * - `numberFormat` per column is applied to the number cells of that column (like set_number_format); `columns[].width`
 *   is set like set_column_width (clamped to 1..255).
 * Any other sheet is ADDED after the template's sheets (template order is kept; the input order is not): header row 1 with
 * the header-row style, and column widths, of the first template sheet where it has them (a note says when it did).
 * Notes list what was kept, filled, added and cleared. A chart sheet cannot be filled. Full recalculation on open is
 * requested and the calculation chain dropped (values changed).
 *
 * ## Old data must not travel with the result (security review M1)
 * Clearing a cell leaves copies of its old content elsewhere in the package. In template mode only (edit_document keeps
 * `xl/sharedStrings.xml` and every other untouched part byte for byte) the filled result is therefore cleaned after the fill:
 * - shared strings: every `<si>` that no cell of any worksheet part refers to becomes `<si><t/></si>` (the indexes stay, so
 *   no cell changes; nothing else in the part changes);
 * - charts with a series that reads a filled sheet (or a name, which cannot be resolved here) lose their stored values
 *   (`numCache`, `strCache`, `multiLvlStrCache`, and the `lvl` of a chartEx data dimension); Excel rebuilds them;
 * - legacy comments in the data area (every cell below the header in the data columns, the area the fill owns) are removed
 *   with their VML note shape when exactly one shape names the cell; a comment whose shape cannot be found exactly keeps its
 *   place but loses its text; a comments part left empty, its relationship and the legacy drawing go with it. A threaded
 *   comment in that area refuses (OrgAI cannot remove it exactly);
 * - hyperlinks in the data area are removed, with the sheet relationships only they used (external URLs);
 * - a pivot cache built on a filled sheet refuses (its stored records are a copy of the old rows).
 * Not cleaned, and said in the notes: the other sheets of the template (hidden and very hidden too), the formulas and stored
 * results on them, defined names, conditional formats, validations and filter criteria, and anything outside the data area.
 *
 * ## Formulas that fetch or run code (security review M2)
 * Full recalculation is forced, so a kept formula runs when the file opens. After the fill, a template whose remaining
 * formulas (cells, defined names, validations, conditional formats, table formulas, on any sheet) call WEBSERVICE,
 * FILTERXML, RTD, CALL, REGISTER, REGISTER.ID, IMPORT*, CUBE* and the other functions below, name an add-in function
 * (`_xll.`), or use the DDE operator `|` refuses. A case-insensitive scan outside string literals and quoted names; editFormula.ts's
 * allowlist is for formulas an agent writes, this is the same idea for formulas a template already has.
 *
 * Not verified: real Excel templates and Excel or LibreOffice opening the result; all fixtures are hand built with jszip.
 */
import JSZip from 'jszip'
import {
  OUTPUT_XLSX_CELL_MAX_CHARS,
  OUTPUT_XLSX_MAX_COLUMNS,
  OUTPUT_XLSX_MAX_ROWS,
  OUTPUT_XLSX_MAX_SHEETS,
  type OutputSheetInput,
  type OutputWorkbookInput
} from '@shared/types'
import { hiddenCharIn } from '../capabilities/sanitize'
import { EditRefusal, type TemplateResult } from './editCommon'
import { PREVIEW_MAX_ENTRY_BYTES, XLSX_PREVIEW_MAX_XML_BYTES } from './preview'
import { Book, mentionPatterns, type SheetInfo, type TableInfo } from './xlsxBook'
import { Pkg, XML_LIMITS, dirOf, parseRels, relsOf, removeRelationship } from './xlsxPkg'
import { MAX_ROW, colLetters, inRange, parseCellRef, rangeText, type Rng } from './xlsxRef'
import { stripBad, type SheetDoc, type WriteProblem } from './xlsxSheet'
import type { StyleBook } from './xlsxStyles'
import { attrVal, attrsOf, applySplices, kidsOf, rootOf, type Node, type Splice } from './xlsxXml'
import { parseXml, type XmlEl } from './xmlLite'
import { sanitizeSheetNames } from './writers'
import { zipInfo, zipMaxSize, zipSumSizes, zipVerifyEntries } from './zipGuard'

const SHEETS_MAX = 255
const CELLS_MAX = 1_000_000
const HEADER_SCAN_ROWS = 50
const STYLE_SCAN_ROWS = 50
const RESULT_MAX_BYTES = 20 * 1024 * 1024

const refuse = (message: string, data: string[] = []): never => {
  throw new EditRefusal(message, data)
}

// ---------- input ----------

function validate(input: unknown): OutputWorkbookInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return refuse('Spreadsheet content must be an object with a "sheets" list.')
  const sheets = (input as { sheets?: unknown }).sheets
  if (!Array.isArray(sheets) || sheets.length < 1) return refuse('A spreadsheet needs at least one sheet.')
  if (sheets.length > OUTPUT_XLSX_MAX_SHEETS) return refuse(`A spreadsheet can have at most ${OUTPUT_XLSX_MAX_SHEETS} sheets.`)
  let cells = 0
  sheets.forEach((s: unknown, si: number) => {
    const at = `Sheet ${si + 1}`
    if (!s || typeof s !== 'object') refuse(`${at} is not an object.`)
    const sh = s as OutputSheetInput
    if (typeof sh.name !== 'string') refuse(`${at} needs a name.`)
    if (!Array.isArray(sh.rows)) refuse(`${at} needs a "rows" list.`)
    if (sh.rows.length > OUTPUT_XLSX_MAX_ROWS) refuse(`${at} has more than ${OUTPUT_XLSX_MAX_ROWS} rows.`)
    for (let r = 0; r < sh.rows.length; r++) {
      const row = sh.rows[r]
      if (!Array.isArray(row)) refuse(`${at} row ${r + 1} is not a list of cells.`)
      if (row.length > OUTPUT_XLSX_MAX_COLUMNS) refuse(`${at} row ${r + 1} has more than ${OUTPUT_XLSX_MAX_COLUMNS} columns.`)
      cells += row.length
      if (cells > CELLS_MAX) refuse(`A template workbook takes at most ${CELLS_MAX.toLocaleString('en-US')} cells; split the work over several files.`)
      for (let k = 0; k < row.length; k++) {
        const v = row[k]
        if (v === null || typeof v === 'boolean') continue
        if (typeof v === 'number') {
          if (!Number.isFinite(v)) refuse(`${at} row ${r + 1} column ${k + 1} is not a finite number.`)
        } else if (typeof v === 'string') {
          if (v.length > OUTPUT_XLSX_CELL_MAX_CHARS) refuse(`${at} row ${r + 1} column ${k + 1} is longer than ${OUTPUT_XLSX_CELL_MAX_CHARS} characters.`)
        } else refuse(`${at} row ${r + 1} column ${k + 1} must be text, a number, true / false or null.`)
      }
    }
    if (sh.columns !== undefined) {
      if (!Array.isArray(sh.columns)) refuse(`${at} "columns" must be a list.`)
      if (sh.columns.length > OUTPUT_XLSX_MAX_COLUMNS) refuse(`${at} has more than ${OUTPUT_XLSX_MAX_COLUMNS} columns.`)
      for (const col of sh.columns) {
        if (!col || typeof col.header !== 'string') refuse(`${at} column headers must be text.`)
        if (col.header.length > OUTPUT_XLSX_CELL_MAX_CHARS) refuse(`${at} has a column header longer than ${OUTPUT_XLSX_CELL_MAX_CHARS} characters.`)
        if (col.width !== undefined && (typeof col.width !== 'number' || !Number.isFinite(col.width))) refuse(`${at} column widths must be numbers.`)
      }
    }
    if (sh.numberFormat !== undefined) {
      if (!Array.isArray(sh.numberFormat) || sh.numberFormat.length > OUTPUT_XLSX_MAX_COLUMNS) refuse(`${at} "numberFormat" must be a list of at most ${OUTPUT_XLSX_MAX_COLUMNS} formats.`)
      for (const f of sh.numberFormat) {
        if (f === null || f === undefined) continue
        if (typeof f !== 'string' || f.length > 64) refuse(`${at} number formats must be text of at most 64 characters.`)
        if (hiddenCharIn(f)) refuse(`${at} has a number format with a hidden character.`)
        if ((f.match(/"/g) ?? []).length % 2 !== 0 || (f.match(/\[/g) ?? []).length !== (f.match(/]/g) ?? []).length) refuse(`${at} has a number format with an unbalanced quote or bracket.`)
      }
    }
  })
  return input as OutputWorkbookInput
}

const clampWidth = (w: number): number => Math.min(255, Math.max(1, w))

// ---------- the template's own layout ----------

interface Layout {
  headerRow: number
  col0: number
  lastHeaderCol: number
  /** Style of the header cell by column offset from col0 (0 when none). */
  headerStyles: number[]
  widths: Array<number | undefined>
}

function layoutOf(doc: SheetDoc): Layout {
  let headerRow = 1
  for (let r = 1; r <= HEADER_SCAN_ROWS; r++) {
    if (doc.hasRow(r) && doc.rowHasValue(r)) {
      headerRow = r
      break
    }
  }
  const withValue = doc.cellsOf(headerRow).filter((c) => c.info.hasValue)
  const col0 = withValue.length ? withValue[0].col : 1
  const lastHeaderCol = withValue.length ? withValue[withValue.length - 1].col : col0
  const headerStyles: number[] = []
  const widths: Array<number | undefined> = []
  for (let c = col0; c <= lastHeaderCol; c++) {
    headerStyles.push(doc.styleAt(headerRow, c) ?? 0)
    widths.push(doc.columnWidth(c))
  }
  return { headerRow, col0, lastHeaderCol, headerStyles, widths }
}

function checkWrite(doc: SheetDoc, row: number, col: number, region: Rng, at: string): void {
  const p: WriteProblem | null = doc.writeProblem(row, col)
  if (!p) return
  const cell = `${colLetters(col)}${row}`
  if (p.kind === 'merged' || p.kind === 'dynamic') {
    return refuse(`${at}: the template has a ${p.kind === 'merged' ? 'merged cell' : 'dynamic-array or rich-value cell'} at ${cell} in its header row or data area, which OrgAI cannot write into. Use a template whose data area has plain cells.`)
  }
  // An array, data table or shared formula may go only when all of it is inside the area being rewritten.
  const inside = p.ref.tl.row >= region.tl.row && p.ref.br.row <= region.br.row && p.ref.tl.col >= region.tl.col && p.ref.br.col <= region.br.col
  if (!inside) return refuse(`${at}: the template has a formula at ${cell} that reaches outside its data area (${rangeText(p.ref)}), which OrgAI cannot clear safely. Use a template without it.`)
}

interface Totals {
  clearedValues: number
  clearedFormulas: number
  stripped: { n: number }
}

// ---------- old data must not travel with the result (M1) ----------

const sentence = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

/** A shape of a legacy VML drawing that holds a cell note: its span in the text and the 0-based row and column it sits on. */
interface NoteShape {
  start: number
  end: number
  row: number
  col: number
}

/** The cell-note shapes of a VML part, found with two linear passes (no backtracking over a hostile file). */
function noteShapes(text: string): { shapes: NoteShape[]; total: number } {
  const events: Array<{ at: number; end: number; close: boolean; selfClose: boolean }> = []
  for (const m of text.matchAll(/<(?:[\w.-]+:)?shape\b[^>]*>/g)) events.push({ at: m.index, end: m.index + m[0].length, close: false, selfClose: m[0].endsWith('/>') })
  for (const m of text.matchAll(/<\/(?:[\w.-]+:)?shape\s*>/g)) events.push({ at: m.index, end: m.index + m[0].length, close: true, selfClose: false })
  events.sort((a, b) => a.at - b.at)
  const shapes: NoteShape[] = []
  let total = 0
  let open: { at: number; end: number } | null = null
  for (const e of events) {
    if (!e.close) {
      total++
      open = e.selfClose ? null : { at: e.at, end: e.end }
      continue
    }
    if (!open) continue
    const body = text.slice(open.end, e.at)
    if (/ObjectType\s*=\s*["']Note["']/i.test(body)) {
      const row = /<(?:[\w.-]+:)?Row>\s*(\d{1,7})\s*<\/(?:[\w.-]+:)?Row>/i.exec(body)
      const col = /<(?:[\w.-]+:)?Column>\s*(\d{1,5})\s*<\/(?:[\w.-]+:)?Column>/i.exec(body)
      if (row && col) shapes.push({ start: open.at, end: e.end, row: Number(row[1]), col: Number(col[1]) })
    }
    open = null
  }
  return { shapes, total }
}

/** Part names (other than `except`'s own rels) whose relationships point at `part`. */
async function referrersOf(pkg: Pkg, part: string, exceptRels: string): Promise<string[]> {
  const out: string[] = []
  for (const name of pkg.names()) {
    if (!name.endsWith('.rels') || name === exceptRels) continue
    const owner = name === '_rels/.rels' ? '' : name.replace(/_rels\/([^/]+)\.rels$/, '$1')
    if (parseRels(await pkg.need(name), dirOf(owner)).some((r) => r.part === part)) out.push(owner)
  }
  return out
}

/**
 * After a template sheet was filled: remove the comments and hyperlinks attached to cells of its data area (`region`), which
 * describe the old data. Exact or not at all: a part another part also uses refuses, a threaded comment there refuses.
 */
async function scrubSheet(book: Book, info: SheetInfo, doc: SheetDoc, region: Rng, at: string, notes: string[]): Promise<number> {
  const pkg = book.pkg
  const sheetPart = info.part as string
  const relsPart = relsOf(sheetPart)
  const relsText0 = pkg.has(relsPart) ? await pkg.need(relsPart) : null
  let relsText = relsText0
  const rels = relsText0 ? parseRels(relsText0, dirOf(sheetPart)) : []
  const dropRel = (id: string): void => {
    if (relsText !== null) relsText = removeRelationship(relsText, id)
  }

  // Threaded comments keep their text in a part of their own: OrgAI cannot take one out exactly.
  for (const r of rels.filter((x) => x.kind === 'threadedComment' && x.part && pkg.has(x.part))) {
    const text = await pkg.need(r.part as string)
    for (const k of kidsOf(text, rootOf(text))) {
      if (k.name !== 'threadedComment') continue
      const p = parseCellRef(attrVal(attrsOf(text, k), 'ref'))
      if (p && inRange(region, p.row, p.col)) refuse(`${at}: the template sheet "${info.name}" has a threaded comment in its data area, which OrgAI cannot remove exactly and which would carry the old data into the result. Use a template without it.`)
    }
  }

  // Legacy comments and their note shapes.
  const lrid = doc.topRid('legacyDrawing')
  const vmlRel = lrid ? rels.find((r) => r.id === lrid && r.part && pkg.has(r.part)) : undefined
  const vmlText = vmlRel ? await pkg.read(vmlRel.part as string) : null
  const vml = vmlText !== null ? noteShapes(vmlText) : { shapes: [], total: 0 }
  const goneShapes: NoteShape[] = []
  let removed = 0
  let emptied = 0
  for (const cr of rels.filter((x) => x.kind === 'comments' && x.part && pkg.has(x.part))) {
    const part = cr.part as string
    const text = await pkg.need(part)
    const list = kidsOf(text, rootOf(text)).find((k) => k.name === 'commentList')
    const items = list && !list.selfClose ? kidsOf(text, list).filter((k) => k.name === 'comment') : []
    const edits: Splice[] = []
    let removedHere = 0
    for (const k of items) {
      const p = parseCellRef(attrVal(attrsOf(text, k), 'ref'))
      if (!p || !inRange(region, p.row, p.col)) continue
      const shape = vml.shapes.filter((s) => s.row === p.row - 1 && s.col === p.col - 1)
      if (vmlRel && shape.length !== 1) {
        // Its note shape cannot be named exactly: keep the comment where it is, without its text.
        const px = k.prefix ? `${k.prefix}:` : ''
        if (!k.selfClose) edits.push({ start: k.openEnd, end: k.closeStart, text: `<${px}text><${px}t/></${px}text>` })
        emptied++
        continue
      }
      edits.push({ start: k.start, end: k.end, text: '' })
      if (shape.length === 1) goneShapes.push(shape[0])
      removedHere++
      removed++
    }
    if (!edits.length) continue
    if (removedHere === items.length) {
      if ((await referrersOf(pkg, part, relsPart)).length) refuse(`${at}: the comments of the template sheet "${info.name}" are also used by another part, so OrgAI cannot remove them. Use a template without it.`)
      await book.dropPart(part)
      dropRel(cr.id)
    } else pkg.set(part, applySplices(text, edits))
  }
  if (vmlRel && vmlText !== null && goneShapes.length) {
    const part = vmlRel.part as string
    const next = applySplices(vmlText, goneShapes.map((s) => ({ start: s.start, end: s.end, text: '' })))
    if (noteShapes(next).total === 0) {
      if ((await referrersOf(pkg, part, relsPart)).length) refuse(`${at}: the comment drawing of the template sheet "${info.name}" is also used by another part, so OrgAI cannot remove it. Use a template without it.`)
      await book.dropPart(part)
      dropRel(vmlRel.id)
      doc.removeTop('legacyDrawing')
    } else pkg.set(part, next)
  }
  if (removed) notes.push(`Removed ${sentence(removed, 'comment', 'comments')} from the data area of "${info.name}" (they described the old data).`)
  if (emptied) notes.push(`${sentence(emptied, 'comment', 'comments')} in the data area of "${info.name}" could not be removed exactly and ${emptied === 1 ? 'was' : 'were'} emptied of text; the empty note${emptied === 1 ? ' stays' : 's stay'}.`)

  // Hyperlinks, and the relationships only they used.
  const links = doc.removeHyperlinksIn(region)
  if (links.removed) {
    notes.push(`Removed ${sentence(links.removed, 'hyperlink', 'hyperlinks')} from the data area of "${info.name}" (they pointed from the old data).`)
    const after = doc.render()
    for (const id of new Set(links.rids)) if (!after.includes(`"${id}"`) && rels.some((r) => r.id === id)) dropRel(id)
  }
  if (relsText !== null && relsText !== relsText0) pkg.set(relsPart, relsText)
  return links.removed
}

/** A pivot cache that stores a copy of a filled sheet's rows would carry them into the result. */
async function refuseStoredCopies(book: Book, filled: SheetInfo[]): Promise<void> {
  const pkg = book.pkg
  const parts = pkg.names().filter((n) => /^xl\/pivotCache\/pivotCacheDefinition[^/]*\.xml$/i.test(n))
  if (!parts.length) return
  const sheets = new Set(filled.map((s) => s.name.toLowerCase()))
  const tables = new Set<string>()
  for (const s of filled) for (const t of await book.tables(s)) tables.add(t.name.toLowerCase())
  for (const part of parts) {
    const stack: XmlEl[] = [parseXml(await pkg.need(part), XML_LIMITS)]
    while (stack.length) {
      const el = stack.pop() as XmlEl
      if (el.name === 'worksheetSource') {
        const sheet = (el.attrs['sheet'] ?? '').toLowerCase()
        const name = (el.attrs['name'] ?? '').toLowerCase()
        if ((sheet && sheets.has(sheet)) || (name && tables.has(name))) refuse('The template has a pivot table built on a sheet OrgAI is filling. The pivot cache stores a copy of the old rows, which OrgAI cannot clear, so the old data would stay in the file. Use a template without a pivot table on that sheet.', [part])
      }
      for (const c of el.children) stack.push(c)
    }
  }
}

const SHEET_PART = /^xl\/(?:worksheets|macrosheets|dialogsheets)\/[^/]+\.xml$/i

/** Every worksheet part of the package (the listed ones and any other under the sheet folders), as part names. */
function sheetParts(book: Book): string[] {
  const out = new Set<string>(book.sheets().flatMap((s) => (s.part ? [s.part] : [])))
  for (const n of book.pkg.names()) if (SHEET_PART.test(n)) out.add(n)
  return [...out]
}

/** Blank every shared string no cell refers to. Returns how many were blanked. */
async function blankUnusedStrings(book: Book): Promise<number> {
  const pkg = book.pkg
  const rel = parseRels(await pkg.need(relsOf(book.wbPart)), dirOf(book.wbPart)).find((r) => r.kind === 'sharedStrings' && r.part && pkg.has(r.part))
  if (!rel?.part) return 0
  const used = new Set<number>()
  for (const part of sheetParts(book)) {
    const stack: XmlEl[] = [parseXml(await pkg.need(part), XML_LIMITS)]
    while (stack.length) {
      const el = stack.pop() as XmlEl
      if (el.name === 'c' && (el.attrs['t'] ?? '') === 's') {
        const v = el.children.find((k) => k.name === 'v')
        const n = v ? Number(v.text.trim()) : Number.NaN
        if (Number.isInteger(n) && n >= 0) used.add(n)
        continue
      }
      for (const c of el.children) stack.push(c)
    }
  }
  const text = await pkg.need(rel.part)
  const root = rootOf(text)
  const edits: Splice[] = []
  kidsOf(text, root)
    .filter((k) => k.name === 'si')
    .forEach((k, i) => {
      if (used.has(i)) return
      const p = k.prefix ? `${k.prefix}:` : ''
      const blank = `<${p}si><${p}t/></${p}si>`
      if (text.slice(k.start, k.end) !== blank) edits.push({ start: k.start, end: k.end, text: blank })
    })
  if (!edits.length) return 0
  pkg.set(rel.part, applySplices(text, edits))
  return edits.length
}

const CHART_CACHES = new Set(['numCache', 'strCache', 'multiLvlStrCache'])

function cacheEdits(text: string, node: Node, out: Splice[]): void {
  for (const k of kidsOf(text, node)) {
    if (CHART_CACHES.has(k.name) || (k.name === 'lvl' && (node.name === 'strDim' || node.name === 'numDim'))) out.push({ start: k.start, end: k.end, text: '' })
    else if (!k.selfClose) cacheEdits(text, k, out)
  }
}

/** Drop the stored values of every chart that reads a filled sheet (or a name). Returns how many chart parts changed. */
async function dropChartCaches(book: Book, filled: SheetInfo[]): Promise<number> {
  const pkg = book.pkg
  const pats = filled.map((s) => mentionPatterns(s.name)[0])
  let changed = 0
  for (const part of pkg.names()) {
    if (!/^xl\/charts\/[^/]+\.xml$/i.test(part)) continue
    const text = await pkg.need(part)
    if (!/Cache|<(?:[\w.-]+:)?lvl[\s>/]/.test(text)) continue
    let reads = false
    const stack: XmlEl[] = [parseXml(text, XML_LIMITS)]
    while (stack.length && !reads) {
      const el = stack.pop() as XmlEl
      if (el.name === 'f') reads = !el.text.includes('!') || pats.some((re) => re.test(el.text))
      for (const c of el.children) stack.push(c)
    }
    if (!reads) continue
    const edits: Splice[] = []
    cacheEdits(text, rootOf(text), edits)
    if (!edits.length) continue
    pkg.set(part, applySplices(text, edits))
    changed++
  }
  return changed
}

// ---------- formulas that fetch data or run code (M2) ----------

/** Names that are never plain worksheet math: refused as a call and as a bare name (`MAP(A1,WEBSERVICE)`). */
const FETCH_ALWAYS = new Set(['WEBSERVICE', 'FILTERXML', 'REGISTER.ID', 'SQL.REQUEST', 'EUROCONVERT'])
/** Names refused when called (a bare one may be a defined name or a sheet name). */
const FETCH_CALLS = new Set([
  'RTD', 'CALL', 'REGISTER', 'EXEC', 'RUN', 'EVALUATE', 'IMAGE', 'FOPEN', 'FREAD', 'FREADLN', 'FWRITE', 'FWRITELN', 'FCLOSE', 'FILES', 'DIRECTORY',
  'STOCKHISTORY', 'STOCKSERIES', 'FIELDVALUE', 'TRANSLATE', 'DETECTLANGUAGE', 'COPILOT', 'PY', 'DDE'
])
const FETCH_PREFIXES = ['IMPORT', 'CUBE']

/** `f` with string literals and quoted sheet names blanked (so text inside them never counts). Linear. */
function withoutQuoted(f: string): string {
  let out = ''
  let q = ''
  for (let i = 0; i < f.length; i++) {
    const c = f[i]
    if (q) {
      if (c === q) {
        if (f[i + 1] === q) i++
        else {
          q = ''
          out += c
        }
      }
      continue
    }
    if (c === '"' || c === "'") q = c
    out += c
  }
  return out
}

/** The name of a function a formula calls that fetches data or runs code, or null. */
export function riskyFormulaCall(formula: string): string | null {
  const f = withoutQuoted(formula)
  if (/_xll\./i.test(f)) return '_xll (an add-in function)'
  if (f.includes('|')) return 'a DDE reference ("|")'
  for (const m of f.matchAll(/(?<![\w.])((?:_xl[a-z]+\.)*)([A-Za-z_][\w.]*)(\s*\()?/gi)) {
    const name = m[2].toUpperCase()
    const called = m[3] !== undefined
    const listed = FETCH_ALWAYS.has(name) || (called && (FETCH_CALLS.has(name) || FETCH_PREFIXES.some((p) => name.startsWith(p))))
    if (listed || (/_xleta\./i.test(m[1]) && (FETCH_CALLS.has(name) || FETCH_PREFIXES.some((p) => name.startsWith(p))))) return name
  }
  return null
}

const FORMULA_ELEMENTS = new Set(['f', 'formula', 'formula1', 'formula2', 'definedName', 'calculatedColumnFormula', 'totalsRowFormula'])

/** Refuses when a formula that stays in the workbook calls a function that fetches data or runs code. */
async function refuseCodeFormulas(book: Book): Promise<void> {
  const pkg = book.pkg
  const names = new Map<string, string>(book.sheets().flatMap((s) => (s.part ? [[s.part, s.name] as [string, string]] : [])))
  const parts = [book.wbPart, ...sheetParts(book), ...pkg.names().filter((n) => /^xl\/tables\/[^/]+\.xml$/i.test(n))]
  for (const part of new Set(parts)) {
    const stack: XmlEl[] = [parseXml(await pkg.need(part), XML_LIMITS)]
    while (stack.length) {
      const el = stack.pop() as XmlEl
      if (FORMULA_ELEMENTS.has(el.name) && el.text) {
        const hit = riskyFormulaCall(el.text)
        if (hit) refuse(`The template has a formula that uses ${hit}, which can fetch data from outside the workbook or run code, and the workbook is set to recalculate when it opens. Use a template without it.`, [names.get(part) ?? part])
      }
      for (const c of el.children) stack.push(c)
    }
  }
}

async function fillSheet(book: Book, styles: StyleBook, info: SheetInfo, sheet: OutputSheetInput, at: string, tot: Totals, notes: string[]): Promise<void> {
  const doc = await book.doc(info)
  if (doc.isProtected) refuse(`${at}: the template sheet "${info.name}" is protected in Excel. OrgAI does not override a protected sheet; use an unprotected template.`)
  doc.assertEditable()
  const tables = await book.tables(info)
  const { headerRow, col0, lastHeaderCol } = layoutOf(doc)
  const headers = sheet.columns?.map((c) => c.header)
  const nrows = sheet.rows.length
  const ncols = Math.max(headers?.length ?? 0, sheet.rows.reduce((m, r) => Math.max(m, r.length), 0))
  const dataStart = headerRow + 1
  const lastUsed = doc.lastUsedRow()

  // Excel tables whose header row is this header row grow or shrink with the data.
  const tbls: TableInfo[] = tables.filter((t) => t.type === 'worksheet' && t.headerRows >= 1 && t.ref.tl.row === headerRow)
  for (const t of tbls) if (t.totalsRows > 0) refuse(`${at}: the template's table "${t.name}" has a totals row, which OrgAI cannot move below new data. Use a template whose table has no totals row.`)
  const renames = new Map<TableInfo, Map<number, string>>()
  if (headers) {
    for (const t of tbls) {
      const m = new Map<number, string>()
      headers.forEach((raw, i) => {
        const h = stripBad(raw, { n: 0 })
        const idx = col0 + i - t.ref.tl.col
        if (idx >= 0 && col0 + i <= t.ref.br.col && t.columns[idx] !== h) m.set(idx, h)
      })
      if (!m.size) continue
      if (t.calculated) refuse(`${at}: the template's table "${t.name}" has calculated columns, and new column names would break their formulas. Leave "columns" out or use the template's own headers.`)
      const names = t.columns.map((n, i) => m.get(i) ?? n)
      if (new Set(names.map((n) => n.toLowerCase())).size !== names.length || names.some((n) => !n.trim())) refuse(`${at}: the new column names would be empty or repeated inside the template's table "${t.name}". Table column names must be unique.`)
      renames.set(t, m)
    }
  }

  const lastCol = Math.max(col0 + ncols - 1, lastHeaderCol, ...tbls.map((t) => t.ref.br.col))
  const region: Rng = { tl: { row: dataStart, col: col0 }, br: { row: MAX_ROW, col: lastCol } }

  // The style of each data column: the template's first data row.
  let srcRow = 0
  for (let r = dataStart; r < dataStart + STYLE_SCAN_ROWS; r++) {
    if (doc.hasRow(r) && doc.cellsOf(r).length) {
      srcRow = r
      break
    }
  }
  const colStyle: Array<number | undefined> = []
  for (let c = 0; c < ncols; c++) colStyle.push(srcRow ? doc.styleAt(srcRow, col0 + c) : undefined)

  // Header cells.
  if (headers) {
    headers.forEach((h, i) => {
      const col = col0 + i
      checkWrite(doc, headerRow, col, { tl: { row: headerRow, col: col0 }, br: { row: headerRow, col: lastCol } }, at)
      const fallback = doc.getCell(headerRow, col) ? undefined : doc.styleAt(headerRow, col - 1)
      doc.put(headerRow, col, h, fallback, tot.stripped)
    })
  }

  // Rows: write, and clear what the template had where nothing is written.
  const written = (r: number, c: number): boolean => r >= 0 && r < nrows && c >= 0 && c < sheet.rows[r].length
  for (let r = 0; r < nrows; r++) {
    const row = dataStart + r
    for (let c = 0; c < sheet.rows[r].length; c++) {
      const col = col0 + c
      checkWrite(doc, row, col, region, at)
      const v = sheet.rows[r][c]
      doc.put(row, col, v, undefined, tot.stripped)
      const s = colStyle[c]
      if (s !== undefined) doc.setStyle(row, col, s)
      const fmt = sheet.numberFormat?.[c]
      if (typeof v === 'number' && typeof fmt === 'string' && fmt) doc.setStyle(row, col, styles.derive(doc.styleAt(row, col) ?? 0, { numFmt: fmt }))
    }
  }
  const lastRowToClear = Math.max(lastUsed, dataStart + nrows - 1)
  for (const row of doc.rowNumbers()) {
    if (row < dataStart || row > lastRowToClear) continue
    for (const { col, info: ci } of doc.cellsOf(row)) {
      if (col < col0 || col > lastCol) continue
      if (written(row - dataStart, col - col0)) continue
      if (!ci.hasValue && ci.t === undefined) continue
      checkWrite(doc, row, col, region, at)
      if (ci.hasValue) {
        if (ci.f) tot.clearedFormulas++
        else tot.clearedValues++
      }
      doc.clearValue(row, col)
    }
  }

  // Tables, widths.
  const newLast = headerRow + Math.max(1, nrows)
  for (const t of tbls) {
    const was = rangeText(t.ref)
    await book.extendTable(t, newLast)
    const m = renames.get(t)
    if (m) await book.renameTableColumns(t, m)
    notes.push(`The template's table "${t.name}" now covers ${rangeText(t.ref)} (it was ${was})${m ? ' and has the new column names' : ''}.`)
  }
  sheet.columns?.forEach((c, i) => {
    if (c.width !== undefined) doc.setColumnWidth(col0 + i, clampWidth(c.width))
  })
  // Comments and hyperlinks that sit in the data area describe the old data: they go (M1).
  const links = await scrubSheet(book, info, doc, region, at, notes)
  for (const part of ['conditionalFormatting', 'dataValidations', 'hyperlinks', 'mergeCells', 'autoFilter']) {
    if (part === 'hyperlinks' && links) continue
    if (doc.hasTop(part)) {
      notes.push(`On "${info.name}" the template's ${part === 'conditionalFormatting' ? 'conditional formats' : part === 'dataValidations' ? 'data validations' : part === 'mergeCells' ? 'merged cells' : part === 'autoFilter' ? 'sheet filter (with any values it filters on)' : 'hyperlinks'} keep their old cell ranges.`)
    }
  }
  notes.push(`Filled the template sheet "${info.name}": header row ${headerRow}, ${nrows} data row${nrows === 1 ? '' : 's'} from row ${dataStart}, starting at column ${colLetters(col0)}; the template's cell styles were kept.`)
}

async function addSheet(book: Book, styles: StyleBook, name: string, sheet: OutputSheetInput, lay: Layout | null, tot: Totals, notes: string[]): Promise<void> {
  await book.addSheet(name, undefined)
  const info = book.find(name) as SheetInfo
  const doc = await book.doc(info)
  const headers = sheet.columns?.map((c) => c.header)
  let styled = false
  headers?.forEach((h, i) => {
    const rel = lay && lay.headerStyles.length ? lay.headerStyles[Math.min(i, lay.headerStyles.length - 1)] : 0
    if (rel) styled = true
    doc.put(1, 1 + i, h, rel || undefined, tot.stripped)
    const w = sheet.columns?.[i]?.width ?? lay?.widths[i]
    if (w !== undefined) doc.setColumnWidth(1 + i, clampWidth(w))
  })
  const dataStart = headers ? 2 : 1
  sheet.rows.forEach((row, r) => {
    row.forEach((v, c) => {
      doc.put(dataStart + r, 1 + c, v, undefined, tot.stripped)
      const fmt = sheet.numberFormat?.[c]
      if (typeof v === 'number' && typeof fmt === 'string' && fmt) doc.setStyle(dataStart + r, 1 + c, styles.derive(doc.styleAt(dataStart + r, 1 + c) ?? 0, { numFmt: fmt }))
    })
  })
  notes.push(`Added the sheet "${name}" (not in the template) after the template's sheets${styled ? ', with the template header style' : ''}.`)
}

/** The template workbook with `workbook`'s sheets written into it. Throws EditRefusal. */
export async function xlsxFromTemplate(template: Buffer, workbook: OutputWorkbookInput): Promise<TemplateResult> {
  const input = validate(workbook)
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(template)
  } catch {
    return refuse("OrgAI could not open the template workbook's package.")
  }
  const pkg = new Pkg(zip, template)
  const book = await Book.open(pkg)
  const styles = await book.styles()
  const names = sanitizeSheetNames(input.sheets.map((s) => s.name))
  const templateSheets = book.sheets()
  const firstSheet = templateSheets.find((s) => s.part)
  const lay = firstSheet ? layoutOf(await book.doc(firstSheet)) : null
  const tot: Totals = { clearedValues: 0, clearedFormulas: 0, stripped: { n: 0 } }
  const notes: string[] = []
  const kept = new Set(templateSheets.map((s) => s.name))
  const filled: SheetInfo[] = []
  for (let i = 0; i < input.sheets.length; i++) {
    const at = `Sheet ${i + 1}`
    const name = names[i]
    const hit = templateSheets.find((s) => s.name.toLowerCase() === name.toLowerCase())
    if (hit) {
      if (!hit.part) refuse(`${at}: the template's sheet "${hit.name}" is not an ordinary worksheet (a chart sheet), so OrgAI cannot fill it.`)
      await fillSheet(book, styles, hit, input.sheets[i], at, tot, notes)
      kept.delete(hit.name)
      filled.push(hit)
    } else {
      if (book.sheets().length >= SHEETS_MAX) refuse(`${at}: the workbook would have more than ${SHEETS_MAX} sheets.`)
      await addSheet(book, styles, name, input.sheets[i], lay, tot, notes)
    }
  }
  if (filled.length) await refuseStoredCopies(book, filled)
  book.markCalcChanged()
  await book.finish()

  // Clean what the cleared cells left in other parts, then look at the formulas that stay (M1, M2).
  let blanked = 0
  let charts = 0
  if (filled.length) {
    blanked = await blankUnusedStrings(book)
    charts = await dropChartCaches(book, filled)
  }
  await refuseCodeFormulas(book)

  const parts = pkg.names()
  const keptBits: string[] = []
  if (kept.size) keptBits.push(`the other template sheets (${[...kept].map((n) => `"${n}"`).join(', ')}) untouched`)
  if (parts.some((p) => p.startsWith('xl/charts/'))) keptBits.push('charts')
  if (parts.some((p) => p.startsWith('xl/media/'))) keptBits.push('pictures')
  if (parts.some((p) => p.startsWith('xl/tables/'))) keptBits.push('tables')
  notes.unshift(`Kept from the template: its theme, cell styles, column widths and defined names${keptBits.length ? `, ${keptBits.join(', ')}` : ''}.`)
  if (tot.clearedValues || tot.clearedFormulas) {
    notes.push(
      `Cleared ${tot.clearedValues} old value${tot.clearedValues === 1 ? '' : 's'}${tot.clearedFormulas ? ` and ${tot.clearedFormulas} formula${tot.clearedFormulas === 1 ? '' : 's'}` : ''} the template held below the new data (cell styles kept; formulas in the data area are cleared, not moved).`
    )
  }
  if (blanked) notes.push(`Blanked ${blanked} shared string${blanked === 1 ? '' : 's'} that no cell uses any more (the text of cleared cells); the entries stay, empty, so every cell keeps its place.`)
  if (charts) notes.push(`${charts} chart${charts === 1 ? '' : 's'} that read${charts === 1 ? 's' : ''} a filled sheet lost the values stored in ${charts === 1 ? 'it' : 'them'}; Excel redraws from the new cells when the file is opened.`)
  else if (filled.length && parts.some((p) => p.startsWith('xl/charts/'))) notes.push('A chart in the template may still hold stored values of the old data until Excel redraws it.')
  const states = templateSheets.filter((s) => s.state !== 'visible' && !filled.some((f) => f.index === s.index)).map((s) => `"${s.name}"`)
  notes.push(
    `Old content that stays: the other template sheets${states.length ? ` (including the hidden ones ${states.join(', ')})` : ''}, the formulas and stored results on them, the defined names, conditional formats, data validations and filter values are exactly as in the template, so anything they hold about the old data is still in the file.`
  )
  notes.push('Excel recalculates all formulas when the file is opened.')
  if (tot.stripped.n) notes.push(`${tot.stripped.n} character${tot.stripped.n === 1 ? '' : 's'} that XML cannot hold were removed from cell text.`)

  const out = await pkg.generate()
  if (out.length > RESULT_MAX_BYTES) refuse('The workbook made from the template would be larger than 20 MB, which OrgAI does not open or preview.')
  const zi = zipInfo(out)
  const zv = zi.problem ? null : zipVerifyEntries(out)
  const xml = zipSumSizes(out, (n) => !/^xl\/media\//i.test(n))
  const biggest = zipMaxSize(out, () => true)
  if (zi.problem || zv || (xml !== null && xml > XLSX_PREVIEW_MAX_XML_BYTES) || (biggest !== null && biggest > PREVIEW_MAX_ENTRY_BYTES)) refuse('The workbook made from the template would be too large for OrgAI to open or preview again.')
  return { buffer: out, notes }
}
