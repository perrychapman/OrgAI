/**
 * edit_document, the .xlsx editor. `editXlsx(buf, ops)` edits the workbook at the PART level, like editDocx.ts and
 * editPptx.ts: it opens the package with jszip, finds the workbook through `_rels/.rels`, its sheets through
 * workbook.xml and its rels, and applies every operation in order as a splice into the ORIGINAL XML text of the parts the
 * operations need (`xl/worksheets/sheetN.xml`, `xl/styles.xml`, `xl/workbook.xml`, its rels, `[Content_Types].xml`, a
 * table part). exceljs is not used on the edit path at all (no fallback): it rebuilt the whole package from a model and
 * lost whatever it did not model. Any problem throws EditRefusal and nothing is returned (all or nothing). The caller
 * (editDocument.ts) already ran zipGuard, the content-type, macro and encryption checks and that every op belongs to xlsx.
 *
 * Files: xlsxXml.ts (offset scanner, splices), xlsxPkg.ts (package, rels, content types), xlsxSheet.ts (one worksheet),
 * xlsxStyles.ts (styles.xml), xlsxBook.ts (sheets, tables, calculation, references), xlsxRef.ts (A1 helpers).
 *
 * ## What stays byte for byte
 * Every part no operation touches is written back as the same decompressed bytes in the same order (charts, drawings,
 * pictures, comments, VML, pivot tables and caches, slicers, external links, custom XML, `docProps/*` including
 * `custom.xml` (labels), theme, shared strings, VBA-free unknown parts, parts this module has never heard of). A part
 * an operation DOES touch is edited by splice, so inside it everything the operation did not name stays too: in a
 * sheet, column widths, merged cells, conditional formats, data validations (including x14 ones in `extLst`), table
 * parts, hyperlinks, drawings and legacy drawings, sheet views (frozen panes), protection, page setup, `extLst`, unknown
 * elements and every row and cell nobody wrote. Every changed or created part is parsed again with xmlLite before the
 * package is generated. `docProps/app.xml` (sheet titles) is NOT updated by add / rename / delete (Excel ignores it).
 *
 * ## Operations (decided one by one)
 * - set_cells: an overwritten cell keeps its `s` (style) index and loses its other attributes; a new cell in an existing
 *   row takes the row's `s` when the row has `customFormat`, else its column's `style` from `cols`, else none. Text is
 *   written as an INLINE string (`t="inlineStr"`), so `xl/sharedStrings.xml` is never touched (its counts may be a
 *   little high after an overwrite; Excel does not mind and rewrites it on save); a string is ALWAYS text, even
 *   "=cmd|..."; `{ formula }` goes only through editFormula.ts (`formulaProblem`, `stripLeadingEquals`), is written as
 *   `<f>` with no cached `<v>`. null clears a cell's value and keeps its style. Refused: a non-anchor cell of a merged
 *   range, any cell inside an array formula or what-if data table range, a shared-formula anchor (its dependents would
 *   break; a dependent may be overwritten), a cell with `cm` / `vm` (dynamic array or rich value), a header cell of an
 *   Excel table written to anything but the column's own name (names must match the header cells; a table's own range
 *   is otherwise fine to write into), a sheet protected with `sheetProtection sheet="1"`, rows or cells without an
 *   address or out of order.
 * - append_rows: after the last row that holds a value or formula (styled empty rows do not count). Unless `plain`, each
 *   new row takes the row above it: per cell its `s`, and the row's `s` / `customFormat` / a fixed height; an existing
 *   styled empty cell keeps its own style. `plain` keeps only the new-cell rule above. A table that ends at the last used
 *   row (no totals row, an ordinary worksheet table, the first new row has a value in one of its columns) is EXTENDED:
 *   its `ref` and its autoFilter `ref` (when equal) grow to the new last row; otherwise the rows are plain rows. Data
 *   validations and conditional formats are not extended.
 * - set_number_format / set_style: for each cell a new xf is derived from the cell's current one (number format, font,
 *   fill, border and alignment cloned and changed one at a time) and appended to styles.xml; identical entries are
 *   reused, so number format, font and the rest stay. A blank cell with a style is created where none exists. Borders:
 *   `all` thin on every edge of every cell, `outline` thin on the outer edges of the range, `bottom` thin under each
 *   cell, `none` clears every edge of each cell. `fill: null` removes the fill. Colours are `#rrggbb`. Merged and
 *   array cells may be styled.
 * - copy_format: the `s` of each source cell onto the target cells (a smaller source tiles the target; a source cell that
 *   does not exist gives its row / column default); values, merges, row heights and column widths are not copied. "from" is
 *   bounded like every range: more than EDIT_DOCUMENT_CELLS_MAX source cells refuse before anything is read, only the
 *   top-left min(source, target) cells that tile the target are read, and those are counted in the call's cell budget
 *   next to the target.
 * - set_column_width: splices `cols` (a `col` span is split when it covers more columns, its `style` is kept; width 0
 *   also sets `hidden`; a hidden column is not unhidden by a width above 0).
 * - add_sheet: a minimal worksheet part, rel, content-type override and `<sheet>` with a fresh `sheetId` and `r:id`;
 *   `localSheetId` of defined names and `activeTab` / `firstSheet` move so they stay on the same sheets. Refused when the
 *   workbook structure is protected (`workbookProtection lockStructure`).
 * - rename_sheet: `name` changes, and the sheet name inside defined names (print areas and titles, plain names) is
 *   rewritten exactly (a name with text in it or a 3-D reference refuses); it refuses while anything else refers to the old
 *   name (cell formulas, validations, conditional formats, x14 formulas and sparklines, hyperlinks, chart series, pivot
 *   caches, drawings, table formulas, internal rel targets): other references are NEVER rewritten, so a reference would
 *   break. A change of case alone always passes. delete_sheet: refused while anything refers to the sheet or to one of its
 *   tables (`Table[`); then the sheet part, its rels and the parts only it uses (drawing, charts, comments, VML, tables,
 *   printer settings, pictures; a part another sheet still uses stays) go with their overrides, names scoped to it go,
 *   later `localSheetId` and the open tab move, and it refuses when the sheet has a pivot table, query table, slicer or
 *   timeline, is a chart sheet, or is the last visible sheet.
 * - Calculation: whenever a value or formula changes (set_cells, append_rows, delete_sheet) `calcPr fullCalcOnLoad="1"`
 *   is set (added to an existing `calcPr`, else `<calcPr/>` is inserted at its schema position) and `xl/calcChain.xml`
 *   with its rel and override is dropped, so dependent cached values are recalculated on open, never silently stale;
 *   other calculation settings (manual mode, iteration) stay. Formatting-only and sheet-adding operations change neither.
 *
 * Caps kept from before: EDIT_DOCUMENT_CELLS_MAX cells per call (set_cells, append_rows and formatted / styled ranges
 * together), TOTAL_CHARS_MAX characters of text, 32,767 characters per cell, sheet name rules (1 to 31 characters,
 * none of []:*?/\, no edge apostrophe, not "History"), NUMFMT_MAX_CHARS, 255 sheets, text and formulas without XML-invalid
 * characters (they are removed and counted in a note), a result of at most 20 MB that passes zipGuard and the preview's
 * XML limits (8 MB per part, 16 MB read in one call).
 *
 * Not verified: real Excel files (none available here: fixtures are hand built with jszip in the tests), Excel or
 * LibreOffice opening an edited file, files with features the fixtures do not model, behaviour past the XML caps.
 */
import JSZip from 'jszip'
import {
  EDIT_DOCUMENT_CELLS_MAX,
  OUTPUT_COLOR_RE,
  OUTPUT_XLSX_CELL_MAX_CHARS,
  type DocumentCellStyle,
  type DocumentEditCell
} from '@shared/types'
import { hiddenCharIn } from '../capabilities/sanitize'
import { EditRefusal, opLabel, type EditResult, type XlsxEditOperation } from './editCommon'
import { formulaProblem } from './editFormula'
import { PREVIEW_MAX_ENTRY_BYTES, XLSX_PREVIEW_MAX_XML_BYTES } from './preview'
import { Book, type SheetInfo, type TableInfo } from './xlsxBook'
import { Pkg } from './xlsxPkg'
import { MAX_COL, MAX_ROW, addr, cellsIn, colLetters, colNumber, parseCellRef, parseRange, rangeText, sheetNameProblem, type Pos } from './xlsxRef'
import type { SheetDoc, WriteProblem } from './xlsxSheet'
import type { StyleChange } from './xlsxStyles'
import { zipInfo, zipMaxSize, zipSumSizes, zipVerifyEntries } from './zipGuard'

export { colLetters, sheetNameProblem }

// ---------- limits ----------

/** Excel's own limit for one cell's text (OUTPUT_XLSX_CELL_MAX_CHARS is 32768, one more than Excel keeps). */
const CELL_CHARS = Math.min(OUTPUT_XLSX_CELL_MAX_CHARS, 32_767)
/** All string characters one call may write: bounds memory (100,000 cells of 32 KB would be 3 GB). */
const TOTAL_CHARS_MAX = 4 * 1024 * 1024
/** Sheets in one workbook after the call. */
const SHEETS_MAX = 255
const NUMFMT_MAX_CHARS = 255
/** The largest workbook OrgAI previews (preview.ts DOC_MAX_BYTES); a result above it could not be read back. */
const RESULT_MAX_BYTES = 20 * 1024 * 1024

const refuse = (message: string, data: string[] = []): never => {
  throw new EditRefusal(message, data)
}

type Cell = DocumentEditCell
type Rows = Cell[][]
type Op = XlsxEditOperation

// ---------- validation (nothing here needs the workbook) ----------

interface Budget {
  cells: number
  chars: number
}

function spendCells(budget: Budget, n: number, at: string): void {
  budget.cells += n
  if (budget.cells > EDIT_DOCUMENT_CELLS_MAX) refuse(`${at} would take this call past ${EDIT_DOCUMENT_CELLS_MAX.toLocaleString('en-US')} cells; split the work over several calls.`)
}

function checkValue(v: unknown, at: string, budget: Budget): void {
  if (v === null || typeof v === 'boolean') return
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) refuse(`${at} holds a number that is not finite (NaN or Infinity).`)
    return
  }
  if (typeof v === 'string') {
    if (v.length > CELL_CHARS) refuse(`${at} holds text longer than ${CELL_CHARS} characters.`)
    budget.chars += v.length
    if (budget.chars > TOTAL_CHARS_MAX) refuse(`${at} would take this call past ${TOTAL_CHARS_MAX.toLocaleString('en-US')} characters of text; split the work over several calls.`)
    return
  }
  const proto = v && typeof v === 'object' ? Object.getPrototypeOf(v) : undefined
  if (v && typeof v === 'object' && !Array.isArray(v) && (proto === Object.prototype || proto === null)) {
    const keys = Object.keys(v)
    if (keys.length !== 1 || keys[0] !== 'formula') refuse(`${at} holds an object that is not { "formula": "..." }.`)
    const f = (v as { formula: unknown }).formula
    const p = formulaProblem(f)
    if (p) refuse(`${at} holds a formula that ${p}.`)
    budget.chars += (f as string).length
    return
  }
  refuse(`${at} must be text, a number, true / false, null or { "formula": "..." }.`)
}

function checkRows(rows: unknown, label: string, budget: Budget): asserts rows is Rows {
  if (!Array.isArray(rows) || rows.length < 1) refuse(`${label} needs a non-empty list of rows.`)
  const list = rows as unknown[]
  for (let r = 0; r < list.length; r++) {
    const row = list[r]
    if (!Array.isArray(row)) refuse(`${label} row ${r + 1} is not a list of cells.`)
    const cells = row as unknown[]
    if (cells.length > MAX_COL) refuse(`${label} row ${r + 1} is wider than Excel's ${MAX_COL} columns.`)
    spendCells(budget, cells.length, label)
    for (let c = 0; c < cells.length; c++) checkValue(cells[c], `${label} row ${r + 1}, column ${c + 1}`, budget)
  }
}

const widest = (rows: Rows): number => rows.reduce((m, r) => Math.max(m, r.length), 0)

/** The part of a copy_format source that is read: only its top-left min(source, target) cells tile the target. */
function tiledSource(from: { tl: Pos; br: Pos }, to: { tl: Pos; br: Pos }): number {
  const rows = Math.min(from.br.row - from.tl.row + 1, to.br.row - to.tl.row + 1)
  const cols = Math.min(from.br.col - from.tl.col + 1, to.br.col - to.tl.col + 1)
  return rows * cols
}

const STYLE_KEYS = ['bold', 'italic', 'color', 'fill', 'align', 'wrap', 'border'] as const

function checkStyle(style: unknown, label: string): DocumentCellStyle {
  if (!style || typeof style !== 'object' || Array.isArray(style)) return refuse(`${label}: "style" must be an object such as { "bold": true, "fill": "#ffee99" }.`)
  const s = style as Record<string, unknown>
  const keys = Object.keys(s)
  if (!keys.length) refuse(`${label}: "style" needs at least one of ${STYLE_KEYS.join(', ')}.`)
  for (const k of keys) if (!(STYLE_KEYS as readonly string[]).includes(k)) refuse(`${label}: "style" has an unknown field. It takes ${STYLE_KEYS.join(', ')}.`)
  for (const k of ['bold', 'italic', 'wrap'] as const) if (s[k] !== undefined && typeof s[k] !== 'boolean') refuse(`${label}: style "${k}" must be true or false.`)
  if (s.color !== undefined && !(typeof s.color === 'string' && OUTPUT_COLOR_RE.test(s.color))) refuse(`${label}: style "color" must be a colour such as "#1f2937".`)
  if (s.fill !== undefined && s.fill !== null && !(typeof s.fill === 'string' && OUTPUT_COLOR_RE.test(s.fill))) refuse(`${label}: style "fill" must be a colour such as "#ffee99", or null for no fill.`)
  if (s.align !== undefined && s.align !== 'left' && s.align !== 'center' && s.align !== 'right') refuse(`${label}: style "align" must be left, center or right.`)
  if (s.border !== undefined && s.border !== 'none' && s.border !== 'all' && s.border !== 'outline' && s.border !== 'bottom') refuse(`${label}: style "border" must be none, all, outline or bottom.`)
  return s as DocumentCellStyle
}

/** Everything that does not need the workbook: field types, references, caps. Throws on the first problem. */
function validateOps(ops: unknown): asserts ops is Op[] {
  if (!Array.isArray(ops) || ops.length < 1) refuse('There are no operations to apply.')
  const budget: Budget = { cells: 0, chars: 0 }
  ;(ops as unknown[]).forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') refuse(`${opLabel(i, 'operation')} is not an object.`)
    const o = raw as Record<string, unknown>
    const label = opLabel(i, String(o.op))
    const needText = (k: string): void => {
      if (typeof o[k] !== 'string' || !(o[k] as string)) refuse(`${label}: "${k}" must be text.`)
    }
    const needRange = (k: string): NonNullable<ReturnType<typeof parseRange>> => {
      const rg = parseRange(o[k])
      if (!rg) refuse(`${label}: "${k}" must be a cell or range such as "B2" or "B2:D9" inside Excel's limits.`)
      return rg as NonNullable<ReturnType<typeof parseRange>>
    }
    switch (o.op) {
      case 'set_cells': {
        needText('sheet')
        const start = parseCellRef(o.start)
        if (!start) refuse(`${label}: "start" must be a cell such as "B2" inside Excel's limits (columns A to XFD, rows 1 to ${MAX_ROW}).`)
        checkRows(o.values, label, budget)
        const rows = o.values as Rows
        if (start!.row + rows.length - 1 > MAX_ROW || start!.col + widest(rows) - 1 > MAX_COL) refuse(`${label}: the values would run past the last row or column of the sheet.`)
        return
      }
      case 'append_rows': {
        needText('sheet')
        if (o.plain !== undefined && typeof o.plain !== 'boolean') refuse(`${label}: "plain" must be true or false.`)
        checkRows(o.rows, label, budget)
        return
      }
      case 'add_sheet': {
        const p = sheetNameProblem(o.name)
        if (p) refuse(`${label}: the sheet name ${p}.`)
        if (o.index !== undefined && !(typeof o.index === 'number' && Number.isInteger(o.index) && o.index >= 0 && o.index <= SHEETS_MAX)) refuse(`${label}: "index" must be a whole number from 0.`)
        return
      }
      case 'rename_sheet': {
        needText('sheet')
        const p = sheetNameProblem(o.name)
        if (p) refuse(`${label}: the new sheet name ${p}.`)
        return
      }
      case 'delete_sheet':
        needText('sheet')
        return
      case 'set_number_format': {
        needText('sheet')
        const rg = needRange('range')
        const f = o.format
        if (typeof f !== 'string' || !f) refuse(`${label}: "format" must be text.`)
        const fmt = f as string
        if (fmt.length > NUMFMT_MAX_CHARS) refuse(`${label}: the number format is longer than ${NUMFMT_MAX_CHARS} characters.`)
        if (hiddenCharIn(fmt)) refuse(`${label}: the number format contains a control or hidden character.`)
        if ((fmt.match(/"/g) ?? []).length % 2 !== 0 || (fmt.match(/\[/g) ?? []).length !== (fmt.match(/]/g) ?? []).length) refuse(`${label}: the number format has an unbalanced quote or bracket.`)
        spendCells(budget, cellsIn(rg), label)
        return
      }
      case 'set_column_width': {
        needText('sheet')
        const c = o.column
        const col = typeof c === 'number' ? (Number.isInteger(c) && c >= 1 && c <= MAX_COL ? c : null) : typeof c === 'string' ? colNumber(c) : null
        if (col === null) refuse(`${label}: "column" must be a letter such as "C" (A to XFD) or a number from 1 to ${MAX_COL}.`)
        if (typeof o.width !== 'number' || !Number.isFinite(o.width) || o.width < 0 || o.width > 255) refuse(`${label}: "width" must be a number from 0 to 255.`)
        return
      }
      case 'set_style': {
        needText('sheet')
        const rg = needRange('range')
        checkStyle(o.style, label)
        spendCells(budget, cellsIn(rg), label)
        return
      }
      case 'copy_format': {
        needText('sheet')
        const from = needRange('from')
        const to = needRange('to')
        // The source is read before anything is written, so it is bounded like every other range: the whole source must fit
        // the cap (a range such as A1:XFD1048576 is refused before anything is read), and the part of it that tiles the
        // target is counted again in this call's cell budget besides the target itself.
        if (cellsIn(from) > EDIT_DOCUMENT_CELLS_MAX) refuse(`${label}: "from" covers more than ${EDIT_DOCUMENT_CELLS_MAX.toLocaleString('en-US')} cells; copy the format from a smaller range.`)
        spendCells(budget, cellsIn(to), label)
        spendCells(budget, tiledSource(from, to), label)
        return
      }
      default:
        refuse(`${label} is not a spreadsheet operation.`)
    }
  })
}

// ---------- the operations ----------

interface RunState {
  book: Book
  stripped: { n: number }
  formulas: boolean
  notes: string[]
}

function findSheet(book: Book, name: string, at: string): SheetInfo {
  const hit = book.find(name)
  if (!hit) return refuse(`${at} names a sheet that is not in this workbook. Its sheets are listed below.`, book.sheets().map((s) => s.name))
  return hit
}

/** The sheet's cells for an operation that changes it: refuses a protected sheet and a sheet with unaddressed rows. */
async function editableDoc(book: Book, info: SheetInfo, at: string): Promise<SheetDoc> {
  const doc = await book.doc(info)
  if (doc.isProtected) refuse(`${at} would change a sheet that is protected in Excel. OrgAI's editor does not override a protected sheet; ask the user to unprotect it.`, [info.name])
  doc.assertEditable()
  return doc
}

function problemText(p: WriteProblem, at: string, cell: string): string {
  switch (p.kind) {
    case 'merged':
      return `${at} would write into ${cell}, which is inside a merged range (the value would replace the range's top-left cell). Write to ${p.anchor} instead.`
    case 'array':
      return `${at} would write into ${cell}, which is part of an array formula.`
    case 'dataTable':
      return `${at} would write into ${cell}, which is part of a what-if data table.`
    case 'shared':
      return `${at} would overwrite ${cell}, the anchor of a shared formula that other cells use.`
    default:
      return `${at} would overwrite ${cell}, a dynamic-array or rich-value cell that OrgAI's editor cannot rewrite safely.`
  }
}

/** The tables by the row of their header, so a write checks only the tables whose header it can touch (not every table per cell). */
const headerIndexes = new WeakMap<readonly TableInfo[], Map<number, TableInfo[]>>()

function headerIndex(tables: readonly TableInfo[]): Map<number, TableInfo[]> {
  let idx = headerIndexes.get(tables)
  if (!idx) {
    idx = new Map()
    for (const t of tables) {
      if (t.headerRows < 1) continue
      const list = idx.get(t.ref.tl.row)
      if (list) list.push(t)
      else idx.set(t.ref.tl.row, [t])
    }
    headerIndexes.set(tables, idx)
  }
  return idx
}

function checkTableHeader(tables: readonly TableInfo[], row: number, col: number, v: Cell, at: string): void {
  for (const t of headerIndex(tables).get(row) ?? []) {
    if (col < t.ref.tl.col || col > t.ref.br.col) continue
    const want = t.columns[col - t.ref.tl.col]
    if (typeof v === 'string' && v === want) continue
    refuse(`${at} would change ${addr({ row, col })}, a header cell of an Excel table, to something other than its column name (a table's column names must match its header cells). Rename the column in Excel, or write below the header. The table is listed below.`, [t.name])
  }
}

function writeChecked(doc: SheetDoc, tables: readonly TableInfo[], row: number, col: number, v: Cell, fallback: number | undefined, at: string, st: RunState): void {
  const problem = doc.writeProblem(row, col)
  if (problem) refuse(problemText(problem, at, addr({ row, col })))
  checkTableHeader(tables, row, col, v, at)
  doc.put(row, col, v, fallback, st.stripped)
  if (v && typeof v === 'object') st.formulas = true
}

const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`

function borderFor(preset: NonNullable<DocumentCellStyle['border']>, rg: { tl: Pos; br: Pos }, row: number, col: number): StyleChange['border'] {
  switch (preset) {
    case 'none':
      return { clear: true }
    case 'all':
      return { left: true, right: true, top: true, bottom: true }
    case 'bottom':
      return { bottom: true }
    default:
      return { left: col === rg.tl.col, right: col === rg.br.col, top: row === rg.tl.row, bottom: row === rg.br.row }
  }
}

async function apply(op: Op, i: number, st: RunState): Promise<string> {
  const { book } = st
  const label = opLabel(i, op.op)
  switch (op.op) {
    case 'set_cells': {
      const info = findSheet(book, op.sheet, label)
      const doc = await editableDoc(book, info, label)
      const tables = await book.tables(info)
      const start = parseCellRef(op.start) as Pos
      let n = 0
      for (let r = 0; r < op.values.length; r++) {
        for (let c = 0; c < op.values[r].length; c++) {
          writeChecked(doc, tables, start.row + r, start.col + c, op.values[r][c], undefined, label, st)
          n++
        }
      }
      book.markCalcChanged()
      const end: Pos = { row: start.row + op.values.length - 1, col: start.col + widest(op.values) - 1 }
      return `Set ${plural(n, 'cell')} on "${info.name}" from ${addr(start)} to ${addr(end)}.`
    }
    case 'append_rows': {
      const info = findSheet(book, op.sheet, label)
      const doc = await editableDoc(book, info, label)
      const tables = await book.tables(info)
      const last = doc.lastUsedRow()
      const first = last + 1
      if (first + op.rows.length - 1 > MAX_ROW) refuse(`${label}: the rows would run past the last row of the sheet.`)
      // A table that ends at the last used row grows with the new rows (only when the first new row has a value in it).
      const grow = tables.filter(
        (t) => t.type === 'worksheet' && t.totalsRows === 0 && last > 0 && t.ref.br.row === last && op.rows[0].some((v, c) => v !== null && c + 1 >= t.ref.tl.col && c + 1 <= t.ref.br.col)
      )
      let n = 0
      for (let r = 0; r < op.rows.length; r++) {
        const row = first + r
        if (!op.plain && last > 0 && !doc.hasRow(row)) doc.createRowLike(row, row - 1)
        for (let c = 0; c < op.rows[r].length; c++) {
          const above = op.plain ? undefined : doc.styleAt(row - 1, c + 1)
          writeChecked(doc, tables, row, c + 1, op.rows[r][c], above, label, st)
          n++
        }
      }
      for (const t of grow) {
        const was = rangeText(t.ref)
        await book.extendTable(t, first + op.rows.length - 1)
        st.notes.push(`The table "${t.name}" now covers ${rangeText(t.ref)} (it was ${was}).`)
      }
      book.markCalcChanged()
      return `Appended ${plural(op.rows.length, 'row')} (${plural(n, 'cell')}) to "${info.name}" at rows ${first} to ${first + op.rows.length - 1}.`
    }
    case 'add_sheet': {
      book.assertStructureEditable(label)
      const all = book.sheets()
      if (all.some((s) => s.name.toLowerCase() === op.name.toLowerCase())) refuse(`${label}: a sheet with that name already exists (sheet names are not case sensitive). Its sheets are listed below.`, all.map((s) => s.name))
      if (all.length >= SHEETS_MAX) refuse(`${label}: the workbook would have more than ${SHEETS_MAX} sheets.`)
      if (op.index !== undefined && op.index > all.length) refuse(`${label}: "index" ${op.index} is past the end; the workbook has ${all.length} sheets (use 0 to ${all.length}).`)
      const pos = await book.addSheet(op.name, op.index)
      return `Added sheet "${op.name}" at position ${pos + 1}.`
    }
    case 'rename_sheet': {
      const info = findSheet(book, op.sheet, label)
      if (info.part) await editableDoc(book, info, label)
      book.assertStructureEditable(label)
      const all = book.sheets()
      if (all.some((s) => s.index !== info.index && s.name.toLowerCase() === op.name.toLowerCase())) refuse(`${label}: another sheet already has that name (sheet names are not case sensitive). Its sheets are listed below.`, all.map((s) => s.name))
      // Excel matches sheet names without regard to case, so a change of case leaves every reference valid.
      const caseOnly = info.name.toLowerCase() === op.name.toLowerCase()
      const mention = caseOnly ? null : await book.findMention(info.name, { skipNames: true })
      if (mention) refuse(`${label}: a formula or name still refers to this sheet by its old name and OrgAI's editor does not rewrite references. Change those first, or rename it in Excel. First one found is listed below.`, [mention])
      await book.renameSheet(info, op.name)
      return `Renamed sheet "${info.name}" to "${op.name}".`
    }
    case 'delete_sheet': {
      const info = findSheet(book, op.sheet, label)
      if (info.part) await editableDoc(book, info, label)
      book.assertStructureEditable(label)
      await book.deleteSheet(info, label)
      return `Deleted sheet "${info.name}".`
    }
    case 'set_number_format': {
      const info = findSheet(book, op.sheet, label)
      const doc = await editableDoc(book, info, label)
      const styles = await book.styles()
      const rg = parseRange(op.range) as NonNullable<ReturnType<typeof parseRange>>
      for (let r = rg.tl.row; r <= rg.br.row; r++) {
        for (let c = rg.tl.col; c <= rg.br.col; c++) {
          const base = doc.styleAt(r, c) ?? doc.newCellStyle(r, c) ?? 0
          doc.setStyle(r, c, styles.derive(base, { numFmt: op.format }))
        }
      }
      const n = cellsIn(rg)
      return `Set the number format of ${plural(n, 'cell')} on "${info.name}" (${addr(rg.tl)}${n > 1 ? `:${addr(rg.br)}` : ''}) to "${op.format}".`
    }
    case 'set_column_width': {
      const info = findSheet(book, op.sheet, label)
      const doc = await editableDoc(book, info, label)
      const col = typeof op.column === 'number' ? op.column : (colNumber(op.column) as number)
      doc.setColumnWidth(col, op.width)
      return `Set the width of column ${colLetters(col)} on "${info.name}" to ${op.width}.`
    }
    case 'set_style': {
      const info = findSheet(book, op.sheet, label)
      const doc = await editableDoc(book, info, label)
      const styles = await book.styles()
      const rg = parseRange(op.range) as NonNullable<ReturnType<typeof parseRange>>
      const st0 = op.style
      for (let r = rg.tl.row; r <= rg.br.row; r++) {
        for (let c = rg.tl.col; c <= rg.br.col; c++) {
          const ch: StyleChange = {}
          if (st0.bold !== undefined) ch.bold = st0.bold
          if (st0.italic !== undefined) ch.italic = st0.italic
          if (st0.color !== undefined) ch.color = st0.color
          if (st0.fill !== undefined) ch.fill = st0.fill
          if (st0.align !== undefined) ch.align = st0.align
          if (st0.wrap !== undefined) ch.wrap = st0.wrap
          if (st0.border !== undefined) {
            const b = borderFor(st0.border, rg, r, c)
            if (b && (b.clear || b.left || b.right || b.top || b.bottom)) ch.border = b
          }
          if (!Object.keys(ch).length) continue
          const base = doc.styleAt(r, c) ?? doc.newCellStyle(r, c) ?? 0
          doc.setStyle(r, c, styles.derive(base, ch))
        }
      }
      const n = cellsIn(rg)
      return `Styled ${plural(n, 'cell')} on "${info.name}" (${rangeText(rg)}).`
    }
    case 'copy_format': {
      const info = findSheet(book, op.sheet, label)
      const doc = await editableDoc(book, info, label)
      const from = parseRange(op.from) as NonNullable<ReturnType<typeof parseRange>>
      const to = parseRange(op.to) as NonNullable<ReturnType<typeof parseRange>>
      const h = from.br.row - from.tl.row + 1
      const w = from.br.col - from.tl.col + 1
      // Only the top-left min(source, target) cells of the source tile the target; the rest is never read (and never allocated).
      const th = Math.min(h, to.br.row - to.tl.row + 1)
      const tw = Math.min(w, to.br.col - to.tl.col + 1)
      if (th * tw > EDIT_DOCUMENT_CELLS_MAX) refuse(`${label}: the part of "from" that is read covers more than ${EDIT_DOCUMENT_CELLS_MAX.toLocaleString('en-US')} cells; copy the format from a smaller range.`)
      // Read every source format before writing, so overlapping ranges copy what was there.
      const src: number[][] = []
      for (let r = 0; r < th; r++) {
        src.push([])
        for (let c = 0; c < tw; c++) src[r].push(doc.styleAt(from.tl.row + r, from.tl.col + c) ?? doc.newCellStyle(from.tl.row + r, from.tl.col + c) ?? 0)
      }
      for (let r = to.tl.row; r <= to.br.row; r++) {
        for (let c = to.tl.col; c <= to.br.col; c++) doc.setStyle(r, c, src[(r - to.tl.row) % h % th][(c - to.tl.col) % w % tw])
      }
      const n = cellsIn(to)
      return `Copied the format of ${rangeText(from)} onto ${plural(n, 'cell')} on "${info.name}" (${rangeText(to)}).`
    }
    default:
      return refuse(`${label} is not supported yet.`)
  }
}

// ---------- entry ----------

/** Apply `ops` to an .xlsx buffer. Throws EditRefusal (nothing is returned) on any problem. */
export async function editXlsx(buf: Buffer, ops: XlsxEditOperation[]): Promise<EditResult> {
  validateOps(ops)

  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(buf)
  } catch {
    return refuse("OrgAI could not open this workbook's package to edit it.")
  }
  const pkg = new Pkg(zip, buf)
  const book = await Book.open(pkg)
  const st: RunState = { book, stripped: { n: 0 }, formulas: false, notes: [] }
  const summary: string[] = []
  for (let i = 0; i < ops.length; i++) summary.push(await apply(ops[i], i, st))
  const done = await book.finish()

  const notes = [...st.notes]
  if (st.formulas) notes.push('Formulas were written without a stored result; Excel calculates them when the file is opened.')
  if (st.stripped.n) notes.push(`${st.stripped.n} character${st.stripped.n === 1 ? '' : 's'} that XML cannot hold were removed from cell text.`)
  if (done.droppedCalcChain) notes.push('The calculation chain (xl/calcChain.xml) was dropped; Excel rebuilds it.')
  if (done.recalculates) notes.push('The workbook is set to recalculate fully when opened, so values that depend on the changed cells are not stale.')

  const out = await pkg.generate()
  if (out.length > RESULT_MAX_BYTES) refuse('The edited workbook would be larger than 20 MB, which OrgAI does not open or preview. Split the work or make the change in Excel.')
  const zi = zipInfo(out)
  const zv = zi.problem ? null : zipVerifyEntries(out)
  const xml = zipSumSizes(out, (n) => !/^xl\/media\//i.test(n))
  const biggest = zipMaxSize(out, () => true)
  if (zi.problem || zv || (xml !== null && xml > XLSX_PREVIEW_MAX_XML_BYTES) || (biggest !== null && biggest > PREVIEW_MAX_ENTRY_BYTES)) refuse('The edited workbook would be too large for OrgAI to open or preview again. Split the work or make the change in Excel.')
  return { buffer: out, summary, notes }
}

