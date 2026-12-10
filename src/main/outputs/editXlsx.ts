/**
 * edit_document, the .xlsx editor. `editXlsx(buf, ops)` loads the workbook with preview.ts `loadXlsxWorkbook` (every
 * preview guard; never exceljs' streaming reader), applies every operation in order to that in-memory copy, writes it
 * with exceljs 4.4.0 `workbook.xlsx.writeBuffer()` and returns the new bytes, a one-line summary per operation and
 * notes. Any problem throws EditRefusal and nothing is returned (all or nothing). The caller (editDocument.ts) already
 * ran zipGuard, the content-type, macro and encryption checks and that every op belongs to xlsx.
 *
 * ## Why this module inspects the package first
 *
 * exceljs does not round-trip a workbook: it loads the parts it understands into a model and writes a NEW package.
 * Whatever it does not model is gone from the result. Writing that back over a user's file would silently destroy
 * content, so before touching anything this module refuses a workbook that holds something exceljs would drop or
 * damage, with one sentence naming the blocker and the next step ("Edit it in Excel, or ask the user to; read_document
 * still reads it."); part names / sheet numbers go in the refusal's `data`. Default deny: only what is on the lists
 * below passes. Every entry was found by experiment against exceljs 4.4.0 (hand-built packages with jszip, load, write,
 * diff of part names and XML), and each is pinned by a named test in editXlsx.test.ts (describe "blockers").
 *
 * ### Parts kept (allowlist; any other part refuses)
 * `[Content_Types].xml`, `_rels/.rels`, `docProps/app.xml`, `docProps/core.xml`, `xl/workbook.xml` and its rels,
 * `xl/worksheets/sheetN.xml` and rels, `xl/sharedStrings.xml`, `xl/styles.xml`, `xl/theme/themeN.xml`,
 * `xl/comments*.xml` (notes), `xl/drawings/vmlDrawing*.vml`, `xl/drawings/drawingN.xml` (pictures only, see below),
 * its rels and `xl/media/*.(png|jpg|jpeg|gif)`. Relationship types other than the matching ones (officeDocument,
 * core / extended properties, worksheet, theme, styles, sharedStrings, drawing, vmlDrawing, comments, image,
 * hyperlink, printerSettings, calcChain, thumbnail) refuse too (an external OLE link or `externalLink` has no part).
 * Test: "keeps everything an ordinary workbook has".
 *
 * ### Parts dropped with a note (pure caches or device data Excel rebuilds)
 * `xl/calcChain.xml` (Excel rebuilds it; fullCalcOnLoad is set), `xl/printerSettings/*` (device settings),
 * `docProps/thumbnail.*` (preview picture). Tests: "notes the cache parts it drops".
 *
 * ### Blockers (verified dropped or changed by exceljs 4.4.0; each refuses)
 * - charts `xl/charts/` (drawing part is rewritten without the graphicFrame), chartsheets `xl/chartsheets/`
 * - pivot tables and caches `xl/pivotTables/`, `xl/pivotCache/` (parts and the workbook `pivotCaches` all vanish)
 * - external links `xl/externalLinks/` (and the workbook `externalReferences`)
 * - slicers, slicer caches, timelines, timeline caches; threaded comments `xl/threadedComments/`, `xl/persons/`
 * - form controls `xl/ctrlProps/`, ActiveX `xl/activeX/`, embedded objects `xl/embeddings/`, query tables,
 *   `xl/connections.xml`, `xl/metadata.xml` (dynamic arrays), `xl/richData/` (pictures in cells, data types), the data
 *   model, web extensions, SmartArt, ink, macro and dialog sheets
 * - `customXml/` and `docProps/custom.xml` (sensitivity labels and other custom properties live there)
 * - Excel tables `xl/tables/`: exceljs reads a table without `headerRowCount` (Excel's own default of 1) as header
 *   row OFF and writes `headerRowCount="0"`, writes `hiddenButton="1"` on every filter column (hides the filter
 *   buttons), drops calculated-column formulas, sort state and column styles, and throws on a table without
 *   tableStyleInfo. Test: "refuses Excel tables".
 * - drawings that are not plain pictures (xdr:sp shapes and text boxes, grpSp groups, cxnSp connectors, graphicFrame,
 *   absoluteAnchor, mc:AlternateContent): exceljs keeps only `pic` in twoCellAnchor / oneCellAnchor and rebuilds each
 *   picture from a template, so crop (srcRect), rotation, flips, borders / effects (ln, effectLst), blip effects and
 *   picture hyperlinks are dropped; those refuse. A picture's alt text (descr / title) is also dropped: that one is a
 *   note, not a refusal. Tests: "refuses shapes ..." and "pictures with ...".
 * - a legacy drawing (VML) that holds anything but notes (form controls, buttons, picture shapes)
 * - a note (comment) on a cell that holds no value and no format: exceljs attaches notes to the cells it loads, so
 *   such a note vanishes from the written file (found by the round-trip diff: `legacyDrawing` disappears). Test:
 *   "refuses a note on an empty cell"
 * - any element of a sheet that exceljs does not write back, found at run time by writing the UNEDITED workbook once
 *   and diffing element paths outside `sheetData` (original vs round trip): `extLst` (x14 data validations,
 *   sparklines, x14 conditional formatting), `AlternateContent`, `controls`, `oleObjects`, `picture` (background),
 *   `legacyDrawingHF`, `scenarios`, `protectedRanges`, `customSheetViews`, `dataConsolidate`, `customProperties`,
 *   `smartTags`, `webPublishItems`, `tableParts` and anything unknown. Elements dropped with a note instead (layout or
 *   hint data, no content): ignoredErrors, phoneticPr, sheetCalcPr, cellWatches, sortState, rowBreaks, colBreaks.
 *   Attributes dropped from kept elements are listed in a note (names only). Test: "refuses sheet elements ...".
 * - cells with `cm` / `vm` attributes (dynamic array spill, rich values) and `t="dataTable"` formulas
 * - workbook.xml parts exceljs drops: `workbookProtection` (structure lock), `fileSharing`, `externalReferences`,
 *   `pivotCaches`, `customWorkbookViews`, `functionGroups`, `oleSize`, `webPublishing`, `smartTagPr`, an `extLst`
 *   whose `ext` is not Excel's harmless `x15:workbookPr`. `mc:AlternateContent` holding only `absPath` and
 *   `revisionPtr` are dropped silently (author's local path, revision pointer).
 * - defined names exceljs cannot keep exactly: it rebuilds names from a cell matrix, so a sheet-scoped name
 *   (`localSheetId`) becomes global, `hidden` / `comment` attributes vanish, a constant, formula, union, whole
 *   column or row, relative (no `$`) or external body is dropped or rewritten (`A!$A$1,A!$B$1` became `A!$A$1:$B$1`,
 *   `A!$A$1+1` became `A!$A$1`). Only `_xlnm.Print_Area` / `_xlnm.Print_Titles` (rebuilt from the sheet) and names
 *   with one absolute `Sheet!$A$1[:$B$2]` body and no other attribute pass; `_xlnm._FilterDatabase` (hidden, per
 *   sheet; exceljs would make it a visible global name) is removed before writing because Excel rebuilds it from
 *   the sheet's autoFilter. Test: "defined names".
 * - workbook `calcPr` calculation settings: exceljs writes only `calcId` and `fullCalcOnLoad` back, so the probe compares
 *   calcMode, iterate, iterateCount, iterateDelta, fullPrecision and refMode (absent = Excel's default) between the
 *   original and the unedited round trip and refuses when one would change (manual calculation, iteration, "precision
 *   as displayed" and R1C1 style would silently alter results). `fullCalcOnLoad` is OrgAI's own and expected.
 *   Test: "refuses a workbook whose calculation settings would change".
 * - styles `colors/indexedColors` (a custom palette: exceljs drops it, indexed colors would shift).
 *   Named cell styles other than Normal are flattened into plain cell formats: a note.
 * - sheet protection: an operation that changes a protected sheet is refused (never override the user's lock).
 *
 * Cell level: a string is ALWAYS text, even "=cmd|..." (set as a plain string; test reads it back as text and as a
 * shared string); `{ formula }` goes only through editFormula.ts (no cached result written, fullCalcOnLoad set).
 * Writing into a non-anchor cell of a merged range (exceljs would overwrite the anchor), into an array-formula range
 * or onto a shared-formula anchor (dependents would break) is refused. Renaming or deleting a sheet that any formula,
 * defined name, validation or conditional format still mentions is refused (exceljs does not rewrite references).
 * Dates are loaded as JS dates and written back as serial numbers; a stored time keeps millisecond precision only.
 * The result must stay within OrgAI's own preview limits (20 MB, 8 MB of XML) or it is refused.
 *
 * Not verified: real Excel files (none available here: the fixtures are hand-built and exceljs-built), Excel or
 * LibreOffice opening the result, any file with features outside the lists above.
 */
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { EDIT_DOCUMENT_CELLS_MAX, OUTPUT_XLSX_CELL_MAX_CHARS, type DocumentEditCell } from '@shared/types'
import { hiddenCharIn } from '../capabilities/sanitize'
import { EditRefusal, opLabel, type EditResult, type XlsxEditOperation } from './editCommon'
import { formulaProblem, stripLeadingEquals } from './editFormula'
import { PREVIEW_MAX_ENTRY_BYTES, XLSX_PREVIEW_MAX_XML_BYTES, loadXlsxWorkbook } from './preview'
import { parseXml, type XmlEl } from './xmlLite'
import { zipInfo, zipMaxSize, zipSumSizes, zipVerifyEntries } from './zipGuard'

// ---------- limits ----------

const MAX_ROW = 1_048_576
const MAX_COL = 16_384
/** Excel's own limit for one cell's text (OUTPUT_XLSX_CELL_MAX_CHARS is 32768, one more than Excel keeps). */
const CELL_CHARS = Math.min(OUTPUT_XLSX_CELL_MAX_CHARS, 32_767)
/** All string characters one call may write: bounds memory (100,000 cells of 32 KB would be 3 GB). */
const TOTAL_CHARS_MAX = 4 * 1024 * 1024
/** Sheets in one workbook after the call (Excel itself has no limit; exceljs and the preview do not like thousands). */
const SHEETS_MAX = 255
const NUMFMT_MAX_CHARS = 255
/** The largest workbook OrgAI previews (preview.ts DOC_MAX_BYTES); a result above it could not be read back. */
const RESULT_MAX_BYTES = 20 * 1024 * 1024

const WHAT_NEXT = "Edit it in Excel, or ask the user to; read_document still reads it."
const refuse = (message: string, data: string[] = []): never => {
  throw new EditRefusal(message, data)
}

// eslint-disable-next-line no-control-regex
const XML_BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g

// ---------- A1 helpers ----------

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

function colNumber(letters: string): number | null {
  if (!/^[A-Za-z]{1,3}$/.test(letters)) return null
  let n = 0
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n >= 1 && n <= MAX_COL ? n : null
}

interface Pos {
  row: number
  col: number
}

function parseCellRef(ref: unknown): Pos | null {
  if (typeof ref !== 'string') return null
  const m = /^([A-Za-z]{1,3})([1-9][0-9]{0,6})$/.exec(ref)
  if (!m) return null
  const col = colNumber(m[1])
  const row = Number(m[2])
  return col !== null && row >= 1 && row <= MAX_ROW ? { row, col } : null
}

const addr = (p: Pos): string => `${colLetters(p.col)}${p.row}`

function parseRange(ref: unknown): { tl: Pos; br: Pos } | null {
  if (typeof ref !== 'string') return null
  const parts = ref.split(':')
  if (parts.length > 2) return null
  const a = parseCellRef(parts[0])
  const b = parts.length === 2 ? parseCellRef(parts[1]) : a
  if (!a || !b) return null
  return { tl: { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) }, br: { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) } }
}

/** Why `name` cannot be a sheet name, or null. Excel rules: 1-31 characters, none of []:*?/\, no leading or trailing apostrophe. */
export function sheetNameProblem(name: unknown): string | null {
  if (typeof name !== 'string') return 'is not text'
  if (name.length < 1 || name.length > 31) return 'must be 1 to 31 characters'
  if (/[[\]:*?/\\]/.test(name)) return 'must not contain any of [ ] : * ? / \\'
  if (name.startsWith("'") || name.endsWith("'")) return "must not start or end with an apostrophe"
  if (hiddenCharIn(name)) return 'contains a hidden or control character'
  if (name.toLowerCase() === 'history') return 'is reserved by Excel ("History")'
  if (!name.trim()) return 'is blank'
  return null
}

// ---------- the package check ----------

class Blockers {
  private readonly nouns = new Map<string, string[]>()
  add(noun: string, ...items: string[]): void {
    const list = this.nouns.get(noun) ?? []
    for (const i of items) if (list.length < 40) list.push(i)
    this.nouns.set(noun, list)
  }
  get any(): boolean {
    return this.nouns.size > 0
  }
  throwIfAny(): void {
    if (!this.nouns.size) return
    const names = [...this.nouns.keys()]
    const what = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
    const data: string[] = []
    for (const items of this.nouns.values()) for (const i of items) if (data.length < 12 && !data.includes(i)) data.push(i)
    refuse(`This workbook has ${what}, which OrgAI's editor would drop or damage. ${WHAT_NEXT}`, data)
  }
}

/** [pattern, what the user would call it]: for the sentence only; order matters (first match wins). */
const PART_KINDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^xl\/charts\//, 'charts'],
  [/^xl\/chartsheets\//, 'chart sheets'],
  [/^xl\/(?:pivotTables|pivotCache)\//, 'pivot tables'],
  [/^xl\/externalLinks\//, 'links to other workbooks'],
  [/^xl\/(?:slicers|slicerCaches)\//, 'slicers'],
  [/^xl\/(?:timelines|timelineCaches)\//, 'timelines'],
  [/^xl\/(?:threadedComments|persons)\//, 'threaded comments'],
  [/^xl\/ctrlProps\//, 'form controls'],
  [/^xl\/activeX\//, 'ActiveX controls'],
  [/^customXml\//, 'custom XML data'],
  [/^docProps\/custom\.xml$/, 'custom document properties (such as a sensitivity label)'],
  [/^xl\/embeddings\//, 'embedded objects'],
  [/^xl\/(?:queryTables\/|connections\.xml$)/, 'data connections'],
  [/^xl\/tables\//, 'Excel tables'],
  [/^xl\/metadata\.xml$/, 'dynamic array formulas'],
  [/^xl\/richData\//, 'pictures in cells or data types'],
  [/^xl\/(?:vbaProject|macrosheets\/|dialogsheets\/)/, 'macros'],
  [/^xl\/diagrams\//, 'SmartArt diagrams'],
  [/^xl\/ink\//, 'ink drawings'],
  [/^xl\/(?:model\/|webextensions\/)/, 'a data model or add-in content'],
  [/^xl\/media\//, 'pictures in a format OrgAI cannot keep'],
  [/^xl\/revisions\//, 'tracked revisions']
]

const KEPT_PARTS: readonly RegExp[] = [
  /^\[Content_Types\]\.xml$/,
  /^_rels\/\.rels$/,
  /^docProps\/(?:app|core)\.xml$/,
  /^xl\/workbook\.xml$/,
  /^xl\/_rels\/workbook\.xml\.rels$/,
  /^xl\/worksheets\/sheet\d+\.xml$/,
  /^xl\/worksheets\/_rels\/sheet\d+\.xml\.rels$/,
  /^xl\/sharedStrings\.xml$/,
  /^xl\/styles\.xml$/,
  /^xl\/theme\/theme\d+\.xml$/,
  /^xl\/comments\d*\.xml$/,
  /^xl\/drawings\/vmlDrawing\d*\.vml$/,
  /^xl\/drawings\/drawing\d+\.xml$/,
  /^xl\/drawings\/_rels\/drawing\d+\.xml\.rels$/,
  /^xl\/media\/[^/]+\.(?:png|jpe?g|gif)$/i
]

/** Parts exceljs drops that Office rebuilds or that are device / preview data: [pattern, note]. */
const NOTED_PARTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^xl\/calcChain\.xml$/, "The calculation chain (xl/calcChain.xml) was dropped; Excel rebuilds it."],
  [/^xl\/printerSettings\//, 'Printer settings (xl/printerSettings) were dropped; they are device data.'],
  [/^docProps\/thumbnail\.[a-z]+$/i, 'The saved thumbnail (docProps/thumbnail) was dropped; Excel makes a new one.']
]

const KEPT_REL_TYPES: ReadonlySet<string> = new Set([
  'officeDocument', 'core-properties', 'extended-properties', 'worksheet', 'theme', 'styles', 'sharedStrings', 'drawing', 'vmlDrawing', 'comments', 'image',
  'hyperlink', 'printerSettings', 'calcChain', 'thumbnail'
])

const SHEET_NOTE_ELEMENTS: ReadonlySet<string> = new Set(['ignoredErrors', 'phoneticPr', 'sheetCalcPr', 'cellWatches', 'sortState', 'rowBreaks', 'colBreaks'])
const SHEET_ELEMENT_KINDS: Readonly<Record<string, string>> = {
  extLst: 'newer Excel features (sparklines, extended validation or conditional formats)',
  AlternateContent: 'form controls or newer drawing features',
  controls: 'form controls',
  oleObjects: 'embedded objects',
  legacyDrawingHF: 'header or footer pictures',
  drawingHF: 'header or footer pictures',
  picture: 'a sheet background picture',
  scenarios: 'scenarios',
  protectedRanges: 'protected ranges',
  customSheetViews: 'custom sheet views',
  tableParts: 'Excel tables',
  // exceljs attaches a note to a cell it loads; a note on a cell that holds no value or format is not loaded and vanishes.
  legacyDrawing: 'notes (comments) on empty cells, or other legacy drawing content'
}

const safeName = (s: string): string => (/^[A-Za-z][A-Za-z0-9._-]{0,40}$/.test(s) ? s : '(unnamed)')

const XML_LIMITS = { maxElements: 1_000_000 }

async function textOf(zip: JSZip, name: string): Promise<string> {
  const f = zip.file(name)
  if (!f) return refuse('This workbook is missing a part OrgAI needs to edit it.', [name])
  return f.async('string')
}

function parse(xml: string, what: string): XmlEl {
  try {
    return parseXml(xml, XML_LIMITS)
  } catch {
    return refuse(`OrgAI could not read the ${what} of this workbook well enough to edit it safely. ${WHAT_NEXT}`)
  }
}

interface SheetRef {
  name: string
  part: string
}

/** The sheets of a package in workbook order with their part names (rels resolved). */
async function sheetParts(zip: JSZip, wbRoot: XmlEl): Promise<SheetRef[]> {
  const rels = parse(await textOf(zip, 'xl/_rels/workbook.xml.rels'), 'relationships')
  const target = new Map<string, string>()
  for (const r of rels.children) {
    if (r.name !== 'Relationship') continue
    const id = r.attrs['Id']
    const t = r.attrs['Target']
    if (id && t) target.set(id, t.startsWith('/') ? t.slice(1) : `xl/${t}`.replace(/^xl\/\.\.\//, ''))
  }
  const sheets = wbRoot.children.find((c) => c.name === 'sheets')
  const out: SheetRef[] = []
  for (const s of sheets?.children ?? []) {
    if (s.name !== 'sheet') continue
    const part = target.get(s.attrs['r:id'] ?? '')
    if (!part) return refuse(`This workbook lists a sheet OrgAI cannot find. ${WHAT_NEXT}`)
    out.push({ name: s.attrs['name'] ?? '', part })
  }
  return out
}

/** The text of `xml` without its `<sheetData>` element, and the removed part (for the cell-level scan). */
function splitSheetData(xml: string): { rest: string; data: string } {
  const m = /<((?:[A-Za-z_][\w.-]*:)?)sheetData(?=[\s>/])/.exec(xml)
  if (!m) return { rest: xml, data: '' }
  const tagEnd = xml.indexOf('>', m.index)
  if (tagEnd < 0) return refuse(`OrgAI could not read a sheet of this workbook well enough to edit it safely. ${WHAT_NEXT}`)
  if (xml[tagEnd - 1] === '/') return { rest: xml.slice(0, m.index) + xml.slice(tagEnd + 1), data: '' }
  const close = `</${m[1]}sheetData>`
  const end = xml.indexOf(close, tagEnd)
  if (end < 0) return refuse(`OrgAI could not read a sheet of this workbook well enough to edit it safely. ${WHAT_NEXT}`)
  return { rest: xml.slice(0, m.index) + xml.slice(end + close.length), data: xml.slice(tagEnd, end) }
}

interface Shape {
  els: Set<string>
  attrs: Map<string, Set<string>>
}

const IGNORED_ATTRS: ReadonlySet<string> = new Set(['count', 'uniqueCount', 'spans'])

function shapeOf(root: XmlEl): Shape {
  const els = new Set<string>()
  const attrs = new Map<string, Set<string>>()
  const walk = (el: XmlEl, path: string): void => {
    const here = path ? `${path}/${el.name}` : el.name
    els.add(here)
    let set = attrs.get(here)
    for (const a of Object.keys(el.attrs)) {
      if (a.includes(':') || a === 'xmlns' || IGNORED_ATTRS.has(a)) continue
      if (!set) attrs.set(here, (set = new Set()))
      set.add(a)
    }
    for (const c of el.children) walk(c, here)
  }
  walk(root, '')
  return { els, attrs }
}

/** Every drawing part: only pictures that exceljs rebuilds without loss. Returns notes. */
function checkDrawing(root: XmlEl, part: string, b: Blockers, notes: Set<string>): void {
  const anchors = new Set(['twoCellAnchor', 'oneCellAnchor'])
  const inAnchor = new Set(['from', 'to', 'ext', 'pic', 'clientData'])
  const bad = (what: string): void => b.add(what, part)
  const picWhat = 'pictures with cropping, rotation, borders or other effects'
  for (const a of root.children) {
    if (!anchors.has(a.name)) {
      bad('shapes, text boxes, charts or other drawings (not plain pictures)')
      continue
    }
    for (const c of a.children) {
      if (!inAnchor.has(c.name)) {
        bad('shapes, text boxes, charts or other drawings (not plain pictures)')
        continue
      }
      if (c.name !== 'pic') continue
      for (const p of c.children) {
        if (p.name === 'nvPicPr') {
          for (const q of p.children) {
            if (q.name === 'cNvPr') {
              if (q.attrs['descr'] || q.attrs['title']) notes.add("A picture's alt text was not kept (OrgAI's editor rewrites pictures).")
              for (const k of Object.keys(q.attrs)) if (!['id', 'name', 'descr', 'title', 'hidden'].includes(k)) bad(picWhat)
              for (const k of q.children) if (k.name !== 'extLst') bad(picWhat)
            } else if (q.name === 'cNvPicPr') {
              if (Object.keys(q.attrs).length) bad(picWhat)
              for (const k of q.children) if (k.name !== 'picLocks') bad(picWhat)
            } else bad(picWhat)
          }
        } else if (p.name === 'blipFill') {
          for (const q of p.children) {
            if (q.name === 'blip') {
              if (q.children.length) bad(picWhat)
            } else if (q.name !== 'stretch') bad(picWhat)
            else for (const k of q.children) if (k.name !== 'fillRect' || Object.keys(k.attrs).length) bad(picWhat)
          }
        } else if (p.name === 'spPr') {
          for (const q of p.children) {
            if (q.name === 'xfrm') {
              if (Object.keys(q.attrs).length) bad(picWhat)
            } else if (q.name === 'prstGeom') {
              if (q.attrs['prst'] !== 'rect') bad(picWhat)
            } else bad(picWhat)
          }
        } else bad(picWhat)
      }
    }
  }
}

function checkVml(text: string, part: string, b: Blockers): void {
  const shapes = (text.match(/<(?:[A-Za-z0-9]+:)?shape[\s>]/g) ?? []).length
  const types = [...text.matchAll(/ObjectType\s*=\s*"([^"]*)"/g)].map((m) => m[1])
  const notes = types.filter((t) => t === 'Note').length
  if (types.length !== notes || shapes !== notes) b.add('form controls, buttons or pictures in a legacy drawing', part)
}

const DEFINED_NAME_BODY = /^(?:'(?:[^']|'')+'|[A-Za-z_\\][A-Za-z0-9_.]*)!\$[A-Z]{1,3}\$[0-9]+(?::\$[A-Z]{1,3}\$[0-9]+)?$/
const HARMLESS_WORKBOOK_EXT = new Set(['{140A7094-0E35-4892-8432-C4D2E57EDEB5}'])
const WORKBOOK_KINDS: Readonly<Record<string, string>> = {
  workbookProtection: 'workbook structure protection',
  fileSharing: 'a write-reservation or read-only recommendation',
  externalReferences: 'links to other workbooks',
  pivotCaches: 'pivot tables',
  customWorkbookViews: 'custom workbook views',
  functionGroups: 'custom function groups',
  oleSize: 'an embedded object size',
  webPublishing: 'web publishing settings',
  smartTagPr: 'smart tag settings'
}

interface Inspection {
  notes: string[]
  /** `_xlnm._FilterDatabase` names to remove from the loaded workbook (exceljs would make them visible and global). */
  dropFilterNames: boolean
  /** The attributes of the original workbook's calcPr (empty when it has none), compared with the round trip. */
  calcPr: Record<string, string>
}

/**
 * calcPr settings that change what a formula computes or how Excel recalculates, with Excel's defaults. exceljs 4.4.0
 * writes only `calcId` and `fullCalcOnLoad` and drops the rest, so a workbook that sets one of these would silently
 * change its results after an edit (manual calculation switched to automatic, iterative calculation off, rounding
 * "as displayed" turned into full precision, R1C1 reference style lost). `fullCalcOnLoad` is OrgAI's own setting.
 */
const CALC_SETTINGS: Array<{ attr: string; fallback: string; kind: 'text' | 'bool' | 'number' }> = [
  { attr: 'calcMode', fallback: 'auto', kind: 'text' },
  { attr: 'iterate', fallback: '0', kind: 'bool' },
  { attr: 'iterateCount', fallback: '100', kind: 'number' },
  { attr: 'iterateDelta', fallback: '0.001', kind: 'number' },
  { attr: 'fullPrecision', fallback: '1', kind: 'bool' },
  { attr: 'refMode', fallback: 'A1', kind: 'text' }
]

function calcValue(attrs: Record<string, string>, s: (typeof CALC_SETTINGS)[number]): string {
  const raw = (attrs[s.attr] ?? s.fallback).trim()
  if (s.kind === 'bool') return raw === '1' || raw.toLowerCase() === 'true' ? '1' : '0'
  if (s.kind === 'number') return String(Number(raw))
  return raw
}

/** The calcPr settings whose value would differ between the original workbook and what exceljs writes back. */
function calcPrLost(before: Record<string, string>, after: Record<string, string>): string[] {
  return CALC_SETTINGS.filter((s) => calcValue(before, s) !== calcValue(after, s)).map((s) => s.attr)
}

async function inspectPackage(zip: JSZip): Promise<Inspection & { sheets: SheetRef[]; sheetXml: string[] }> {
  const b = new Blockers()
  const notes = new Set<string>()
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir)

  // 1. part names
  const unknown: string[] = []
  for (const n of names) {
    if (KEPT_PARTS.some((re) => re.test(n))) continue
    const noted = NOTED_PARTS.find(([re]) => re.test(n))
    if (noted) {
      notes.add(noted[1])
      continue
    }
    const kind = PART_KINDS.find(([re]) => re.test(n))
    if (kind) b.add(kind[1], n)
    else unknown.push(n)
  }
  if (unknown.length) b.add("content OrgAI's editor does not know how to keep", ...unknown)

  // 2. relationship types (an external OLE link or hyperlink target has no part of its own)
  for (const n of names.filter((x) => x.endsWith('.rels'))) {
    const xml = await textOf(zip, n)
    for (const m of xml.matchAll(/\bType\s*=\s*"([^"]*)"/g)) {
      const last = m[1].slice(m[1].lastIndexOf('/') + 1)
      if (!KEPT_REL_TYPES.has(last)) b.add("relationships OrgAI's editor does not keep", `${n}: ${safeName(last)}`)
    }
  }

  // 3. workbook.xml
  const wbRoot = parse(await textOf(zip, 'xl/workbook.xml'), 'workbook settings')
  let dropFilterNames = false
  for (const c of wbRoot.children) {
    if (['fileVersion', 'workbookPr', 'bookViews', 'sheets', 'definedNames', 'calcPr', 'revisionPtr', 'fileRecoveryPr'].includes(c.name)) continue
    if (c.name === 'AlternateContent') {
      const ok = (e: XmlEl): boolean => ['AlternateContent', 'Choice', 'Fallback', 'absPath', 'revisionPtr'].includes(e.name) && e.children.every(ok)
      if (!ok(c)) b.add('settings in the workbook that OrgAI cannot keep', 'workbook.xml: AlternateContent')
      continue
    }
    if (c.name === 'extLst') {
      for (const e of c.children) if (!HARMLESS_WORKBOOK_EXT.has((e.attrs['uri'] ?? '').toUpperCase())) b.add('newer Excel features in the workbook (such as slicers or a data model)', 'workbook.xml: extLst')
      continue
    }
    b.add(WORKBOOK_KINDS[c.name] ?? 'workbook settings OrgAI cannot keep', `workbook.xml: ${safeName(c.name)}`)
  }
  const badNames: string[] = []
  for (const dn of wbRoot.children.find((c) => c.name === 'definedNames')?.children ?? []) {
    const name = dn.attrs['name'] ?? ''
    const body = dn.text.trim()
    const keys = Object.keys(dn.attrs).filter((k) => k !== 'name')
    if (name === '_xlnm._FilterDatabase') {
      dropFilterNames = true
      continue
    }
    if ((name === '_xlnm.Print_Area' || name === '_xlnm.Print_Titles') && keys.length === 1 && keys[0] === 'localSheetId') continue
    if (keys.length === 0 && DEFINED_NAME_BODY.test(body)) continue
    badNames.push(name)
  }
  if (badNames.length) b.add('named ranges or names that OrgAI cannot keep exactly (sheet-scoped, hidden, formulas, constants or unusual references)', ...badNames)

  // 4. styles
  const styles = parse(await textOf(zip, 'xl/styles.xml'), 'styles')
  if (styles.children.find((c) => c.name === 'colors')?.children.some((c) => c.name === 'indexedColors')) b.add('a custom color palette', 'xl/styles.xml')
  const named = styles.children.find((c) => c.name === 'cellStyles')?.children.filter((c) => c.attrs['name'] !== 'Normal').length ?? 0
  if (named > 0) notes.add('Named cell styles other than Normal were flattened into plain cell formatting (cells look the same).')

  // 5. sheets, drawings, legacy drawings
  const sheets = await sheetParts(zip, wbRoot)
  const sheetXml: string[] = []
  for (let i = 0; i < sheets.length; i++) {
    const xml = await textOf(zip, sheets[i].part)
    sheetXml.push(xml)
    const { data } = splitSheetData(xml)
    if (/<c\s[^>]*\s(?:cm|vm)\s*=/.test(data)) b.add('dynamic array or rich value cells', `sheet ${i + 1}`)
    if (/<f\s[^>]*\bt\s*=\s*"dataTable"/.test(data)) b.add('what-if data tables', `sheet ${i + 1}`)
  }
  for (const n of names) {
    if (/^xl\/drawings\/drawing\d+\.xml$/.test(n)) checkDrawing(parse(await textOf(zip, n), 'drawings'), n, b, notes)
    else if (/^xl\/drawings\/vmlDrawing\d*\.vml$/.test(n)) checkVml(await textOf(zip, n), n, b)
  }

  b.throwIfAny()
  const calcPr = wbRoot.children.find((c) => c.name === 'calcPr')?.attrs ?? {}
  return { notes: [...notes], dropFilterNames, calcPr, sheets, sheetXml }
}

/**
 * Compare what exceljs writes back for the UNEDITED workbook with the original sheets (everything outside sheetData):
 * an element path that disappears is a blocker (or a note for the hint elements), an attribute that disappears is a note.
 */
async function compareRoundTrip(original: { sheets: SheetRef[]; sheetXml: string[]; calcPr: Record<string, string> }, written: JSZip, notes: string[]): Promise<void> {
  const wbRoot = parse(await textOf(written, 'xl/workbook.xml'), 'workbook settings')
  const lostCalc = calcPrLost(original.calcPr, wbRoot.children.find((c) => c.name === 'calcPr')?.attrs ?? {})
  if (lostCalc.length) {
    refuse(`OrgAI's editor would change this workbook's calculation setting${lostCalc.length === 1 ? '' : 's'} (${lostCalc.join(', ')}), which would change what its formulas compute. ${WHAT_NEXT}`, lostCalc)
  }
  const outSheets = await sheetParts(written, wbRoot)
  if (outSheets.length !== original.sheets.length) refuse(`OrgAI's editor cannot keep all of this workbook's sheets. ${WHAT_NEXT}`)
  const b = new Blockers()
  const lostAttrs = new Set<string>()
  const lostNoted = new Set<string>()
  for (let i = 0; i < outSheets.length; i++) {
    const before = shapeOf(parse(splitSheetData(original.sheetXml[i]).rest, 'sheet'))
    const after = shapeOf(parse(splitSheetData(await textOf(written, outSheets[i].part)).rest, 'sheet'))
    for (const path of before.els) {
      if (after.els.has(path)) continue
      const segs = path.split('/')
      if (segs.some((s) => SHEET_NOTE_ELEMENTS.has(s))) {
        const top = segs.find((s) => SHEET_NOTE_ELEMENTS.has(s)) ?? ''
        lostNoted.add(safeName(top))
        continue
      }
      b.add(SHEET_ELEMENT_KINDS[segs[1] ?? ''] ?? 'sheet settings that OrgAI cannot keep', `sheet ${i + 1}: ${safeName(segs[segs.length - 1])}`)
    }
    for (const [path, set] of before.attrs) {
      if (!after.els.has(path)) continue
      const kept = after.attrs.get(path)
      for (const a of set) if (!kept?.has(a)) lostAttrs.add(`${safeName(path.slice(path.lastIndexOf('/') + 1))} ${safeName(a)}`)
    }
  }
  b.throwIfAny()
  if (lostNoted.size) notes.push(`Some sheet hints were dropped (${[...lostNoted].slice(0, 8).join(', ')}); they hold no cell content.`)
  if (lostAttrs.size) notes.push(`Some sheet settings were not kept (${[...lostAttrs].slice(0, 8).join(', ')}${lostAttrs.size > 8 ? ', ...' : ''}).`)
}

// ---------- operations ----------

type Cell = DocumentEditCell
type Rows = Cell[][]
type Op = XlsxEditOperation

/** What the pre-pass found out about the operations (counts only; values are checked again when written). */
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
        const rg = parseRange(o.range)
        if (!rg) refuse(`${label}: "range" must be a cell or range such as "B2" or "B2:D9" inside Excel's limits.`)
        const f = o.format
        if (typeof f !== 'string' || !f) refuse(`${label}: "format" must be text.`)
        const fmt = f as string
        if (fmt.length > NUMFMT_MAX_CHARS) refuse(`${label}: the number format is longer than ${NUMFMT_MAX_CHARS} characters.`)
        if (hiddenCharIn(fmt)) refuse(`${label}: the number format contains a control or hidden character.`)
        if ((fmt.match(/"/g) ?? []).length % 2 !== 0 || (fmt.match(/\[/g) ?? []).length !== (fmt.match(/]/g) ?? []).length) refuse(`${label}: the number format has an unbalanced quote or bracket.`)
        spendCells(budget, (rg!.br.row - rg!.tl.row + 1) * (rg!.br.col - rg!.tl.col + 1), label)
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
      default:
        refuse(`${label} is not a spreadsheet operation.`)
    }
  })
}

type Sheet = ExcelJS.Worksheet

const isVisible = (ws: Sheet): boolean => ws.state === undefined || ws.state === 'visible'

function findSheet(wb: ExcelJS.Workbook, name: string, at: string): Sheet {
  const lower = name.toLowerCase()
  const hit = wb.worksheets.find((w) => w.name.toLowerCase() === lower)
  if (!hit) return refuse(`${at} names a sheet that is not in this workbook. Its sheets are listed below.`, wb.worksheets.map((w) => w.name))
  return hit
}

const isProtected = (ws: Sheet): boolean => Boolean((ws as unknown as { sheetProtection?: { sheet?: boolean } }).sheetProtection?.sheet)

function refuseIfProtected(ws: Sheet, at: string): void {
  if (isProtected(ws)) refuse(`${at} would change a sheet that is protected in Excel. OrgAI's editor does not override a protected sheet; ask the user to unprotect it.`, [ws.name])
}

/** Cell value written to the file for one DocumentEditCell. Formulas have been through formulaProblem already. */
function plain(v: Cell, stripped: { n: number }): ExcelJS.CellValue {
  if (v === null || typeof v === 'boolean' || typeof v === 'number') return v
  if (typeof v === 'string') {
    const s = v.replace(XML_BAD, '').replace(LONE_SURROGATE, '�')
    if (s.length !== v.length) stripped.n += v.length - s.length
    return s // always text: exceljs writes only a { formula } object as a formula
  }
  return { formula: stripLeadingEquals(v.formula) } as ExcelJS.CellValue
}

interface SheetGuard {
  arrays: Array<{ tl: Pos; br: Pos }>
  sharedAnchors: Set<string>
}

const guards = new WeakMap<Sheet, SheetGuard>()

function guardOf(ws: Sheet): SheetGuard {
  let g = guards.get(ws)
  if (g) return g
  g = { arrays: [], sharedAnchors: new Set() }
  ws.eachRow({ includeEmpty: false }, (row) => {
    row.eachCell({ includeEmpty: false }, (cell) => {
      const v = cell.value as unknown
      if (v && typeof v === 'object' && 'shareType' in v) {
        const t = (v as { shareType?: string; ref?: string }).shareType
        const ref = (v as { ref?: string }).ref
        if (t === 'array' && ref) {
          const rg = parseRange(ref)
          if (rg) g!.arrays.push(rg)
        } else if (t === 'shared') g!.sharedAnchors.add(cell.address)
      }
    })
  })
  guards.set(ws, g)
  return g
}

function writeCell(ws: Sheet, p: Pos, v: Cell, at: string, stripped: { n: number }): void {
  const cell = ws.getCell(p.row, p.col)
  if (cell.isMerged && cell.master && cell.master.address !== cell.address) refuse(`${at} would write into ${addr(p)}, which is inside a merged range (the value would replace the range's top-left cell). Write to ${cell.master.address} instead.`)
  const g = guardOf(ws)
  if (g.arrays.some((a) => p.row >= a.tl.row && p.row <= a.br.row && p.col >= a.tl.col && p.col <= a.br.col)) refuse(`${at} would write into ${addr(p)}, which is part of an array formula.`)
  if (g.sharedAnchors.has(cell.address)) refuse(`${at} would overwrite ${addr(p)}, the anchor of a shared formula that other cells use.`)
  cell.value = plain(v, stripped)
}

function lastUsedRow(ws: Sheet): number {
  let last = 0
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n > last && row.hasValues) last = n
  })
  return last
}

/** Every text in the workbook that can name a sheet: formulas, defined names, validations, conditional formats, links. */
function sheetMentions(wb: ExcelJS.Workbook, name: string): string | null {
  const q = name.replace(/'/g, "''").replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const e = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // 'Name'! or Name! (or Name: of a 3-D range), and the end of a 3-D range 'First:Name'! ; every part is bounded in length.
  const re = new RegExp(`(?:'${q}'|(?<![\\w.'])${e})\\s*[:!]|'[^']{0,64}:${q}'!|(?<![\\w.'])[\\w.]{1,31}:${e}!`, 'i')
  const hit = (s: unknown): boolean => typeof s === 'string' && re.test(s)
  for (const ws of wb.worksheets) {
    let found: string | null = null
    ws.eachRow({ includeEmpty: false }, (row) => {
      row.eachCell({ includeEmpty: false }, (cell) => {
        if (found) return
        const v = cell.value as unknown
        if (v && typeof v === 'object') {
          const o = v as { formula?: unknown; hyperlink?: unknown }
          if (hit(o.formula) || hit(o.hyperlink)) found = `${ws.name}!${cell.address}`
        }
        const dv = cell.dataValidation as unknown as { formulae?: unknown[] } | undefined
        if (!found && dv?.formulae?.some(hit)) found = `${ws.name}!${cell.address}`
      })
    })
    if (found) return found
    const cfs = (ws as unknown as { conditionalFormattings?: Array<{ rules?: Array<{ formulae?: unknown[] }> }> }).conditionalFormattings ?? []
    if (cfs.some((c) => c.rules?.some((r) => r.formulae?.some(hit)))) return `${ws.name} (conditional formatting)`
  }
  const dn = (wb.definedNames as unknown as { model: Array<{ name: string; ranges: string[] }> }).model
  for (const d of dn) if (d.ranges.some(hit)) return `name ${d.name}`
  return null
}

function reorder(wb: ExcelJS.Workbook, ws: Sheet, index: number): void {
  const before = wb.worksheets
  const others = before.filter((w) => w !== ws)
  // The open tab and the first visible tab are stored as positions: keep them on the same sheets.
  const view = wb.views?.[0]
  const active = typeof view?.activeTab === 'number' ? others[view.activeTab] : undefined
  const first = typeof view?.firstSheet === 'number' ? others[view.firstSheet] : undefined
  others.splice(Math.min(index, others.length), 0, ws)
  others.forEach((w, i) => {
    ;(w as unknown as { orderNo: number }).orderNo = i + 1
  })
  if (view && active) view.activeTab = others.indexOf(active)
  if (view && first) view.firstSheet = others.indexOf(first)
}

/** Keep the open tab on a sheet that exists and is visible (a deleted active sheet would leave a dangling index). */
function fixActiveTab(wb: ExcelJS.Workbook): void {
  const list = wb.worksheets
  const firstVisible = Math.max(0, list.findIndex(isVisible))
  for (const v of wb.views ?? []) {
    if (typeof v.activeTab === 'number' && (v.activeTab >= list.length || !isVisible(list[v.activeTab]))) v.activeTab = firstVisible
    if (typeof v.firstSheet === 'number' && v.firstSheet >= list.length) v.firstSheet = 0
  }
}

interface RunState {
  stripped: { n: number }
  formulas: boolean
}

function apply(wb: ExcelJS.Workbook, op: Op, i: number, st: RunState): string {
  const label = opLabel(i, op.op)
  switch (op.op) {
    case 'set_cells': {
      const ws = findSheet(wb, op.sheet, label)
      refuseIfProtected(ws, label)
      const start = parseCellRef(op.start) as Pos
      let n = 0
      op.values.forEach((row, r) =>
        row.forEach((v, c) => {
          writeCell(ws, { row: start.row + r, col: start.col + c }, v, label, st.stripped)
          if (v && typeof v === 'object') st.formulas = true
          n++
        })
      )
      const end: Pos = { row: start.row + op.values.length - 1, col: start.col + widest(op.values) - 1 }
      return `Set ${n} cell${n === 1 ? '' : 's'} on "${ws.name}" from ${addr(start)} to ${addr(end)}.`
    }
    case 'append_rows': {
      const ws = findSheet(wb, op.sheet, label)
      refuseIfProtected(ws, label)
      const first = lastUsedRow(ws) + 1
      if (first + op.rows.length - 1 > MAX_ROW) refuse(`${label}: the rows would run past the last row of the sheet.`)
      let n = 0
      op.rows.forEach((row, r) =>
        row.forEach((v, c) => {
          writeCell(ws, { row: first + r, col: 1 + c }, v, label, st.stripped)
          if (v && typeof v === 'object') st.formulas = true
          n++
        })
      )
      return `Appended ${op.rows.length} row${op.rows.length === 1 ? '' : 's'} (${n} cell${n === 1 ? '' : 's'}) to "${ws.name}" at rows ${first} to ${first + op.rows.length - 1}.`
    }
    case 'add_sheet': {
      const clash = wb.worksheets.find((w) => w.name.toLowerCase() === op.name.toLowerCase())
      if (clash) refuse(`${label}: a sheet with that name already exists (sheet names are not case sensitive). Its sheets are listed below.`, wb.worksheets.map((w) => w.name))
      if (wb.worksheets.length >= SHEETS_MAX) refuse(`${label}: the workbook would have more than ${SHEETS_MAX} sheets.`)
      if (op.index !== undefined && op.index > wb.worksheets.length) refuse(`${label}: "index" ${op.index} is past the end; the workbook has ${wb.worksheets.length} sheets (use 0 to ${wb.worksheets.length}).`)
      const ws = wb.addWorksheet(op.name)
      if (op.index !== undefined) reorder(wb, ws, op.index)
      return `Added sheet "${ws.name}" at position ${wb.worksheets.indexOf(ws) + 1}.`
    }
    case 'rename_sheet': {
      const ws = findSheet(wb, op.sheet, label)
      refuseIfProtected(ws, label)
      if (wb.worksheets.some((w) => w !== ws && w.name.toLowerCase() === op.name.toLowerCase())) refuse(`${label}: another sheet already has that name (sheet names are not case sensitive). Its sheets are listed below.`, wb.worksheets.map((w) => w.name))
      const old = ws.name
      const caseOnly = old.toLowerCase() === op.name.toLowerCase()
      // Excel matches sheet names without regard to case, so a change of case leaves every reference valid.
      const mention = caseOnly ? null : sheetMentions(wb, old)
      if (mention) refuse(`${label}: a formula or name still refers to this sheet by its old name and OrgAI's editor does not rewrite references. Change those first, or rename it in Excel. First one found is listed below.`, [mention])
      // exceljs refuses a name that matches the sheet's own current name ignoring case: go through a temporary one.
      if (caseOnly) ws.name = `~${ws.id}-tmp`
      ws.name = op.name
      return `Renamed sheet "${old}" to "${ws.name}".`
    }
    case 'delete_sheet': {
      const ws = findSheet(wb, op.sheet, label)
      refuseIfProtected(ws, label)
      if (isVisible(ws) && wb.worksheets.filter(isVisible).length <= 1) refuse(`${label}: this is the last visible sheet, and a workbook needs one.`, [ws.name])
      const mention = sheetMentions(wb, ws.name)
      if (mention) refuse(`${label}: a formula or name still refers to this sheet and would break (OrgAI's editor does not rewrite references). Change those first, or delete it in Excel. First one found is listed below.`, [mention])
      const name = ws.name
      wb.removeWorksheet(ws.id)
      fixActiveTab(wb)
      return `Deleted sheet "${name}".`
    }
    case 'set_number_format': {
      const ws = findSheet(wb, op.sheet, label)
      refuseIfProtected(ws, label)
      const rg = parseRange(op.range) as { tl: Pos; br: Pos }
      for (let r = rg.tl.row; r <= rg.br.row; r++) for (let c = rg.tl.col; c <= rg.br.col; c++) ws.getCell(r, c).numFmt = op.format
      const n = (rg.br.row - rg.tl.row + 1) * (rg.br.col - rg.tl.col + 1)
      return `Set the number format of ${n} cell${n === 1 ? '' : 's'} on "${ws.name}" (${addr(rg.tl)}${n > 1 ? `:${addr(rg.br)}` : ''}) to "${op.format}".`
    }
    case 'set_column_width': {
      const ws = findSheet(wb, op.sheet, label)
      refuseIfProtected(ws, label)
      const col = typeof op.column === 'number' ? op.column : (colNumber(op.column) as number)
      ws.getColumn(col).width = op.width
      return `Set the width of column ${colLetters(col)} on "${ws.name}" to ${op.width}.`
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
  const inspected = await inspectPackage(zip)

  const loaded = await loadXlsxWorkbook(buf)
  if ('problem' in loaded) return refuse(loaded.problem)
  const wb = loaded.wb
  if (wb.worksheets.length !== inspected.sheets.length) refuse(`OrgAI's editor cannot keep all of this workbook's sheets. ${WHAT_NEXT}`)

  // exceljs would make the hidden per-sheet filter name visible and global; Excel rebuilds it from the autoFilter.
  if (inspected.dropFilterNames) {
    const names = wb.definedNames as unknown as { model: Array<{ name: string; ranges: string[] }> }
    names.model = names.model.filter((d) => d.name !== '_xlnm._FilterDatabase')
  }

  // Write the unedited workbook once and diff it against the original: whatever exceljs would lose is found here.
  const notes = [...inspected.notes]
  let probe: Buffer
  try {
    probe = Buffer.from(await wb.xlsx.writeBuffer())
  } catch {
    return refuse(`OrgAI's editor cannot write this workbook back without damaging it. ${WHAT_NEXT}`)
  }
  await compareRoundTrip(inspected, await JSZip.loadAsync(probe), notes)

  const st: RunState = { stripped: { n: 0 }, formulas: false }
  const summary = ops.map((op, i) => apply(wb, op, i, st))
  // New formulas carry no cached result: have Excel compute everything when the file is opened.
  wb.calcProperties = { ...(wb.calcProperties ?? {}), fullCalcOnLoad: true } as ExcelJS.CalculationProperties
  if (st.formulas) notes.push('Formulas were written without a stored result; Excel calculates them when the file is opened.')
  if (st.stripped.n) notes.push(`${st.stripped.n} character${st.stripped.n === 1 ? '' : 's'} that XML cannot hold were removed from cell text.`)

  let out: Buffer
  try {
    out = Buffer.from(await wb.xlsx.writeBuffer())
  } catch {
    return refuse("OrgAI's editor could not write the edited workbook.")
  }
  if (out.length > RESULT_MAX_BYTES) refuse('The edited workbook would be larger than 20 MB, which OrgAI does not open or preview. Split the work or make the change in Excel.')
  const zi = zipInfo(out)
  const zv = zi.problem ? null : zipVerifyEntries(out)
  const xml = zipSumSizes(out, (n) => !/^xl\/media\//i.test(n))
  const biggest = zipMaxSize(out, () => true)
  if (zi.problem || zv || (xml !== null && xml > XLSX_PREVIEW_MAX_XML_BYTES) || (biggest !== null && biggest > PREVIEW_MAX_ENTRY_BYTES)) refuse('The edited workbook would be too large for OrgAI to open or preview again. Split the work or make the change in Excel.')
  return { buffer: out, summary, notes }
}
