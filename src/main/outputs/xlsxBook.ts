/**
 * The workbook level of the part-level xlsx editor: which sheets there are (workbook.xml + its relationships), their
 * parts, tables, the style book, adding / renaming / deleting a sheet, and the calculation settings. Every change is a
 * splice of the original workbook.xml, rels or [Content_Types].xml text; nothing is regenerated.
 *
 * add_sheet: a minimal worksheet part (`<sheetData/>`) with a fresh part name, relationship id and `sheetId`, a content
 * type override and a `<sheet>` element at the asked position; `localSheetId` of defined names and `activeTab` /
 * `firstSheet` of the book views are moved so they stay on the same sheets.
 * rename_sheet: only the `name` attribute changes, and only when nothing refers to the old name (cell formulas, defined
 * names, validations, conditional formats, sparklines, hyperlinks, chart series, pivot caches, drawings, table
 * formulas): references are never rewritten, so a reference would break. A change of case alone is always fine.
 * delete_sheet: refused while anything refers to the sheet (or to one of its tables by a structured reference); the sheet
 * part, its relationships and the parts only it uses (drawing, charts, comments, legacy drawing, tables, printer
 * settings, pictures) are removed with their content-type overrides, defined names scoped to it go, later `localSheetId`
 * values and the open tab are moved. A sheet with a pivot table, query table, slicer or timeline refuses.
 */
import { EditRefusal } from './editCommon'
import { StyleBook } from './xlsxStyles'
import { SheetDoc } from './xlsxSheet'
import { parseFileRange, type Rng, rangeText } from './xlsxRef'
import {
  CT_SHEET,
  Pkg,
  REL_BASE,
  addOverride,
  addRelationship,
  dirOf,
  freshId,
  parseRels,
  relativeTarget,
  relsOf,
  removeOverride,
  removeRelationship,
  XML_HEAD,
  XML_LIMITS,
  type Rel
} from './xlsxPkg'
import { decodeXmlText, parseXml, type XmlEl } from './xmlLite'
import { attrVal, attrsOf, escAttr, escText, kidsOf, qname, rootOf, tagString, withAttr, type Node } from './xlsxXml'

const CT = '[Content_Types].xml'

export interface SheetInfo {
  name: string
  sheetId: number
  rid: string
  state: string
  /** The worksheet part, or null when the sheet is not a worksheet (a chart sheet) or its part is missing. */
  part: string | null
  kind: string
  index: number
}

export interface TableInfo {
  part: string
  name: string
  ref: Rng
  headerRows: number
  totalsRows: number
  columns: string[]
  type: string
  /** Some column has a calculated-column formula (it names other columns). */
  calculated: boolean
}

const SHEET_AFTER_CALC = ['oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst', 'AlternateContent']
/** Relationship kinds of a sheet that mean the sheet cannot be deleted. */
const DELETE_BLOCKING = new Set(['pivotTable', 'queryTable', 'slicer', 'timeline', 'sheetMetadata'])
const REFERENCE_PARTS = /^xl\/(?:charts|chartsheets|drawings|pivotCache|pivotTables|slicers|slicerCaches|timelines|timelineCaches|ctrlProps|queryTables|tables|diagrams)\/.+\.xml$|^xl\/connections\.xml$/
const CLOSURE_MAX = 500

const refuse = (message: string, data: string[] = []): never => {
  throw new EditRefusal(message, data)
}

function rid(attrs: ReturnType<typeof attrsOf>): { name: string; value: string } | undefined {
  for (const a of attrs) if (a.name === 'r:id' || a.name.endsWith(':id')) return { name: a.name, value: attrVal([a], a.name) ?? '' }
  return undefined
}

export function mentionPatterns(name: string, tables: readonly string[] = []): RegExp[] {
  const q = name.replace(/'/g, "''").replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const e = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // 'Name'! or Name! (or Name: of a 3-D range), and the end of a 3-D range 'First:Name'! ; every part is bounded in length.
  const out = [new RegExp(`(?:'${q}'|(?<![\\w.'])${e})\\s*[:!]|'[^']{0,64}:${q}'!|(?<![\\w.'])[\\w.]{1,31}:${e}!`, 'i')]
  for (const t of tables) out.push(new RegExp(`(?<![\\w.])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\[`, 'i'))
  return out
}

/** A 3-D reference that has the sheet at either end (`Name:Other!A1`, `Other:Name!A1`): never rewritten. */
function threeDPattern(name: string): RegExp {
  const meta = /[.*+?^${}()|[\]\\]/g
  const q = name.replace(/'/g, "''").replace(meta, '\\$&')
  const e = name.replace(meta, '\\$&')
  return new RegExp(`(?:'${q}'|(?<![\\w.'])${e})\\s*:|'[^']{0,64}:${q}'!|(?<![\\w.'])[\\w.]{1,31}:${e}!`, 'i')
}

export class Book {
  private wbText: string
  private relsText: string
  private ctText: string | null = null
  private readonly relsPart: string
  private readonly docs = new Map<string, SheetDoc>()
  private readonly tableCache = new Map<string, TableInfo[]>()
  private styleBook: StyleBook | null = null
  private stylesPart: string | null = null
  private calcDirty = false
  private wbChanged = false
  private relsChanged = false
  private ctChanged = false

  private constructor(
    readonly pkg: Pkg,
    readonly wbPart: string,
    wbText: string,
    relsText: string
  ) {
    this.wbText = wbText
    this.relsText = relsText
    this.relsPart = relsOf(wbPart)
  }

  static async open(pkg: Pkg): Promise<Book> {
    const root = await pkg.need('_rels/.rels')
    const main = parseRels(root, '').find((r) => r.kind === 'officeDocument' && r.part)
    if (!main?.part) return refuse('This file has no workbook part OrgAI can edit; nothing was changed.')
    const wbText = await pkg.need(main.part)
    if (rootOf(wbText).name !== 'workbook') return refuse('This file has no workbook part OrgAI can edit; nothing was changed.')
    const relsText = await pkg.need(relsOf(main.part))
    return new Book(pkg, main.part, wbText, relsText)
  }

  private rels(): Rel[] {
    return parseRels(this.relsText, dirOf(this.wbPart))
  }

  private async ct(): Promise<string> {
    if (this.ctText === null) this.ctText = await this.pkg.need(CT)
    return this.ctText
  }

  // ---------- sheets ----------

  private wbNodes(): { root: Node; sheets: Node; sheet: Node[] } {
    const root = rootOf(this.wbText)
    const sheets = kidsOf(this.wbText, root).find((k) => k.name === 'sheets')
    if (!sheets) return refuse('This workbook lists no sheets, so OrgAI cannot edit it; nothing was changed.')
    return { root, sheets, sheet: kidsOf(this.wbText, sheets).filter((k) => k.name === 'sheet') }
  }

  sheets(): SheetInfo[] {
    const { sheet } = this.wbNodes()
    const rels = this.rels()
    return sheet.map((n, index) => {
      const a = attrsOf(this.wbText, n)
      const r = rid(a)
      const rel = rels.find((x) => x.id === (r?.value ?? ''))
      const id = Number(attrVal(a, 'sheetId'))
      return {
        name: attrVal(a, 'name') ?? '',
        sheetId: Number.isInteger(id) ? id : 0,
        rid: r?.value ?? '',
        state: attrVal(a, 'state') ?? 'visible',
        part: rel?.kind === 'worksheet' && rel.part ? rel.part : null,
        kind: rel?.kind ?? '',
        index
      }
    })
  }

  find(name: string): SheetInfo | undefined {
    const lower = name.toLowerCase()
    return this.sheets().find((s) => s.name.toLowerCase() === lower)
  }

  async doc(info: SheetInfo): Promise<SheetDoc> {
    if (!info.part) return refuse(`That sheet is not an ordinary worksheet (it may be a chart sheet), so OrgAI cannot change its cells. Its name is listed below.`, [info.name])
    let d = this.docs.get(info.part)
    if (!d) {
      d = SheetDoc.parse(await this.pkg.need(info.part))
      this.docs.set(info.part, d)
    }
    return d
  }

  /** Workbook structure lock (`workbookProtection lockStructure`) stops adding, renaming and deleting sheets. */
  assertStructureEditable(at: string): void {
    const root = rootOf(this.wbText)
    const p = kidsOf(this.wbText, root).find((k) => k.name === 'workbookProtection')
    const v = p ? attrVal(attrsOf(this.wbText, p), 'lockStructure') : undefined
    if (v === '1' || v === 'true') refuse(`${at} would change the sheets of a workbook whose structure is protected in Excel. OrgAI's editor does not override that lock; ask the user to unprotect the workbook structure.`)
  }

  // ---------- tables ----------

  async tables(info: SheetInfo): Promise<TableInfo[]> {
    if (!info.part) return []
    const cached = this.tableCache.get(info.part)
    if (cached) return cached
    const out: TableInfo[] = []
    const relsPart = relsOf(info.part)
    if (this.pkg.has(relsPart)) {
      for (const r of parseRels(await this.pkg.need(relsPart), dirOf(info.part))) {
        if (r.kind !== 'table' || !r.part || !this.pkg.has(r.part)) continue
        const text = await this.pkg.need(r.part)
        const root = rootOf(text)
        const a = attrsOf(text, root)
        const ref = parseFileRange(attrVal(a, 'ref'))
        if (!ref) continue
        const cols = kidsOf(text, root).find((k) => k.name === 'tableColumns')
        const colNodes = cols ? kidsOf(text, cols).filter((k) => k.name === 'tableColumn') : []
        const columns = colNodes.map((k) => attrVal(attrsOf(text, k), 'name') ?? '')
        const calculated = colNodes.some((k) => kidsOf(text, k).some((c) => c.name === 'calculatedColumnFormula'))
        out.push({
          part: r.part,
          name: attrVal(a, 'displayName') ?? attrVal(a, 'name') ?? '',
          ref,
          headerRows: Number(attrVal(a, 'headerRowCount') ?? '1') || 0,
          totalsRows: Number(attrVal(a, 'totalsRowCount') ?? '0') || 0,
          columns,
          type: attrVal(a, 'tableType') ?? 'worksheet',
          calculated
        })
      }
    }
    this.tableCache.set(info.part, out)
    return out
  }

  /** Give a table (and its autoFilter, when that covered the same rows) a new last row. */
  async extendTable(t: TableInfo, lastRow: number): Promise<void> {
    const text = await this.pkg.need(t.part)
    const root = rootOf(text)
    const old = rangeText(t.ref)
    const next = rangeText({ tl: t.ref.tl, br: { row: lastRow, col: t.ref.br.col } })
    const edits: Array<{ start: number; end: number; text: string }> = []
    edits.push({ start: root.start, end: root.openEnd, text: tagString(qname(root), withAttr(attrsOf(text, root), 'ref', next), root.selfClose) })
    const af = kidsOf(text, root).find((k) => k.name === 'autoFilter')
    if (af) {
      const a = attrsOf(text, af)
      if ((attrVal(a, 'ref') ?? '').replace(/\$/g, '') === old) edits.push({ start: af.start, end: af.openEnd, text: tagString(qname(af), withAttr(a, 'ref', next), af.selfClose) })
    }
    let out = text
    for (const e of edits.sort((x, y) => y.start - x.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end)
    this.pkg.set(t.part, out)
    t.ref = { tl: t.ref.tl, br: { row: lastRow, col: t.ref.br.col } }
  }

  /** Rename table columns (by position) in the table part; header cells are the caller's business. */
  async renameTableColumns(t: TableInfo, names: Map<number, string>): Promise<void> {
    if (!names.size) return
    const text = await this.pkg.need(t.part)
    const root = rootOf(text)
    const cols = kidsOf(text, root).find((k) => k.name === 'tableColumns')
    if (!cols) return
    const nodes = kidsOf(text, cols).filter((k) => k.name === 'tableColumn')
    let out = text
    for (const [i, name] of [...names].sort((a, b) => b[0] - a[0])) {
      const n = nodes[i]
      if (!n) continue
      out = out.slice(0, n.start) + tagString(qname(n), withAttr(attrsOf(text, n), 'name', name), n.selfClose) + out.slice(n.openEnd)
      t.columns[i] = name
    }
    this.pkg.set(t.part, out)
  }

  // ---------- styles ----------

  async styles(): Promise<StyleBook> {
    if (this.styleBook) return this.styleBook
    const rel = this.rels().find((r) => r.kind === 'styles' && r.part)
    if (!rel?.part) return refuse('This workbook has no style table OrgAI can extend, so it cannot change formatting; nothing was changed.')
    this.stylesPart = rel.part
    this.styleBook = new StyleBook(await this.pkg.need(rel.part))
    return this.styleBook
  }

  // ---------- calculation ----------

  /** Values or formulas changed: Excel must recalculate on open, and the stored calculation chain no longer matches. */
  markCalcChanged(): void {
    this.calcDirty = true
  }

  private setFullCalc(): void {
    const text = this.wbText
    const root = rootOf(text)
    const kids = kidsOf(text, root)
    const calc = kids.find((k) => k.name === 'calcPr')
    if (calc) {
      const a = attrsOf(text, calc)
      if (attrVal(a, 'fullCalcOnLoad') === '1') return
      this.wbText = text.slice(0, calc.start) + tagString(qname(calc), withAttr(a, 'fullCalcOnLoad', '1'), calc.selfClose) + text.slice(calc.openEnd)
    } else {
      const p = root.prefix ? `${root.prefix}:` : ''
      const later = kids.find((k) => SHEET_AFTER_CALC.includes(k.name))
      const at = later ? later.start : root.closeStart
      this.wbText = text.slice(0, at) + `<${p}calcPr fullCalcOnLoad="1"/>` + text.slice(at)
    }
    this.wbChanged = true
  }

  private async dropCalcChain(): Promise<void> {
    const rels = this.rels()
    const hit = rels.find((r) => r.kind === 'calcChain')
    if (!hit) return
    this.relsText = removeRelationship(this.relsText, hit.id)
    this.relsChanged = true
    if (hit.part) {
      this.ctText = removeOverride(await this.ct(), hit.part)
      this.ctChanged = true
      this.pkg.remove(hit.part)
    }
  }

  /**
   * Remove a part from the package together with its content-type override (template mode: a comments part whose every
   * comment sat in the cleared area). Its relationship is the caller's business. The part's own `_rels` part goes too.
   */
  async dropPart(part: string): Promise<void> {
    this.ctText = removeOverride(await this.ct(), part)
    this.ctChanged = true
    this.pkg.remove(part)
    const r = relsOf(part)
    if (this.pkg.has(r)) this.pkg.remove(r)
  }

  /** True when the calculation chain part is still in the package (so a note can say it was dropped). */
  hasCalcChain(): boolean {
    return this.rels().some((r) => r.kind === 'calcChain')
  }

  // ---------- add / rename / delete ----------

  private definedNameNodes(): Node[] {
    const root = rootOf(this.wbText)
    const dn = kidsOf(this.wbText, root).find((k) => k.name === 'definedNames')
    return dn ? kidsOf(this.wbText, dn).filter((k) => k.name === 'definedName') : []
  }

  /** Re-point `localSheetId` of defined names and the book view's open tab after sheets moved. */
  private shiftIndexes(change: (localSheetId: number) => number | null, view: (idx: number) => number): void {
    const text = this.wbText
    const edits: Array<{ start: number; end: number; text: string }> = []
    for (const n of this.definedNameNodes()) {
      const a = attrsOf(text, n)
      const v = attrVal(a, 'localSheetId')
      if (v === undefined) continue
      const next = change(Number(v))
      if (next === null) edits.push({ start: n.start, end: n.end, text: '' })
      else if (next !== Number(v)) edits.push({ start: n.start, end: n.openEnd, text: tagString(qname(n), withAttr(a, 'localSheetId', String(next)), n.selfClose) })
    }
    const root = rootOf(text)
    const bv = kidsOf(text, root).find((k) => k.name === 'bookViews')
    if (bv) {
      for (const w of kidsOf(text, bv)) {
        if (w.name !== 'workbookView') continue
        let a = attrsOf(text, w)
        let changed = false
        for (const name of ['activeTab', 'firstSheet']) {
          // firstSheet is only the scroll position of the tab bar: leave it alone when the file does not set it.
          if (name === 'firstSheet' && attrVal(a, name) === undefined) continue
          const cur = Number(attrVal(a, name) ?? '0') || 0
          const next = view(cur)
          if (next !== cur) {
            a = withAttr(a, name, String(next))
            changed = true
          }
        }
        if (changed) edits.push({ start: w.start, end: w.openEnd, text: tagString(qname(w), a, w.selfClose) })
      }
    }
    let out = text
    for (const e of edits.sort((x, y) => y.start - x.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end)
    if (out !== text) {
      this.wbText = out
      this.wbChanged = true
    }
  }

  async addSheet(name: string, index: number | undefined): Promise<number> {
    const { root, sheets, sheet } = this.wbNodes()
    const pos = index === undefined || index >= sheet.length ? sheet.length : index
    const rels = this.rels()
    const used = new Set(this.pkg.names())
    let n = sheet.length + 1
    while (used.has(`xl/worksheets/sheet${n}.xml`) || rels.some((r) => r.part === `xl/worksheets/sheet${n}.xml`)) n++
    const part = `xl/worksheets/sheet${n}.xml`
    const id = freshId(rels.map((r) => r.id))
    const sheetId = Math.max(0, ...this.sheets().map((s) => s.sheetId)) + 1
    const first = sheet.length ? rid(attrsOf(this.wbText, sheet[0])) : undefined
    const ridName = first?.name ?? 'r:id'
    const p = root.prefix ? `${root.prefix}:` : ''
    const el = `<${p}sheet name="${escAttr(name)}" sheetId="${sheetId}" ${ridName}="${id}"/>`
    const at = pos >= sheet.length ? sheets.closeStart : sheet[pos].start
    if (sheets.selfClose) refuse('This workbook lists no sheets, so OrgAI cannot edit it; nothing was changed.')
    this.wbText = this.wbText.slice(0, at) + el + this.wbText.slice(at)
    this.wbChanged = true
    if (pos < sheet.length) this.shiftIndexes((l) => (l >= pos ? l + 1 : l), (v) => (v >= pos ? v + 1 : v))
    this.relsText = addRelationship(this.relsText, { id, type: `${REL_BASE}worksheet`, target: relativeTarget(dirOf(this.wbPart), part) })
    this.relsChanged = true
    this.ctText = addOverride(await this.ct(), part, CT_SHEET)
    this.ctChanged = true
    this.pkg.set(
      part,
      `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData/></worksheet>`
    )
    return pos
  }

  /**
   * Rename: the `name` attribute, and the sheet name inside defined names (a print area, print titles or a plain name such
   * as `Sheet!$A$1:$B$2`), which are rewritten exactly. A name whose body holds text, a 3-D reference or anything else that
   * is not a plain `Sheet!ref` prefix refuses. Other references are checked by the caller (findMention).
   */
  async renameSheet(info: SheetInfo, newName: string): Promise<void> {
    const { sheet } = this.wbNodes()
    const n = sheet[info.index]
    const a = attrsOf(this.wbText, n)
    const edits: Array<{ start: number; end: number; text: string }> = [{ start: n.start, end: n.openEnd, text: tagString(qname(n), withAttr(a, 'name', newName), n.selfClose) }]
    if (info.name.toLowerCase() !== newName.toLowerCase()) {
      const meta = /[.*+?^${}()|[\]\\]/g
      const plain = info.name.replace(meta, '\\$&')
      const quotedOld = info.name.replace(/'/g, "''").replace(meta, '\\$&')
      const prefix = new RegExp(`(?:'${quotedOld}'|(?<![\\w.'])${plain})(?=!)`, 'gi')
      const quoted = `'${newName.replace(/'/g, "''")}'`
      const [mention] = mentionPatterns(info.name)
      const threeD = threeDPattern(info.name)
      for (const d of this.definedNameNodes()) {
        const body = decodeXmlText(this.wbText.slice(d.openEnd, d.closeStart))
        if (!mention.test(body)) continue
        const next = body.replace(prefix, () => quoted)
        if (body.includes('"') || threeD.test(body) || mention.test(next)) refuse("A defined name refers to this sheet in a way OrgAI's editor cannot rewrite exactly. Change it first, or rename the sheet in Excel. The name is listed below.", [attrVal(attrsOf(this.wbText, d), 'name') ?? ''])
        edits.push({ start: d.openEnd, end: d.closeStart, text: escText(next) })
      }
    }
    let out = this.wbText
    for (const e of edits.sort((x, y) => y.start - x.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end)
    this.wbText = out
    this.wbChanged = true
  }

  /** Every part only this sheet uses (and the sheet part itself), after a safety check of its relationship kinds. */
  private async exclusiveParts(info: SheetInfo, at: string): Promise<Set<string>> {
    const sheetPart = info.part as string
    const own = new Set<string>([sheetPart])
    const queue = [sheetPart]
    const referrers = new Map<string, Set<string>>()
    const owners = new Map<string, Rel[]>()
    for (const name of this.pkg.names()) {
      if (!name.endsWith('.rels')) continue
      const owner = name === '_rels/.rels' ? '' : name.replace(/_rels\/([^/]+)\.rels$/, '$1')
      const rels = parseRels(await this.pkg.need(name), dirOf(owner))
      owners.set(owner, rels)
      for (const r of rels) {
        if (!r.part) continue
        let s = referrers.get(r.part)
        if (!s) referrers.set(r.part, (s = new Set()))
        s.add(owner)
      }
    }
    while (queue.length) {
      const cur = queue.shift() as string
      for (const r of owners.get(cur) ?? []) {
        if (cur === sheetPart && DELETE_BLOCKING.has(r.kind)) refuse(`${at}: this sheet has a pivot table, query table, slicer or timeline, which OrgAI's editor does not remove with it. Delete it in Excel.`, [info.name])
        if (!r.part || !this.pkg.has(r.part) || own.has(r.part)) continue
        own.add(r.part)
        queue.push(r.part)
        if (own.size > CLOSURE_MAX) refuse(`${at}: this sheet is connected to too many parts for OrgAI to remove it safely. Delete it in Excel.`, [info.name])
      }
    }
    // A part that something else still uses stays (and so does everything only it reaches): repeat until nothing changes.
    for (let changed = true; changed; ) {
      changed = false
      for (const p of [...own]) {
        if (p === sheetPart) continue
        const refs = referrers.get(p)
        if (refs && [...refs].some((o) => !own.has(o))) {
          own.delete(p)
          changed = true
        }
      }
    }
    return own
  }

  async deleteSheet(info: SheetInfo, at: string): Promise<void> {
    const all = this.sheets()
    if (info.part === null) refuse(`${at}: that sheet is not an ordinary worksheet, so OrgAI cannot delete it. Delete it in Excel.`, [info.name])
    const visible = (s: SheetInfo): boolean => s.state === 'visible'
    if (visible(info) && all.filter(visible).length <= 1) refuse(`${at}: this is the last visible sheet, and a workbook needs one.`, [info.name])
    const gone = await this.exclusiveParts(info, at)
    const tableNames: string[] = []
    for (const t of await this.tables(info)) if (gone.has(t.part)) tableNames.push(t.name)
    const skip = new Set<string>([...gone, ...[...gone].map(relsOf)])
    const hit = await this.findMention(info.name, { skip, scopedTo: info.index, tables: tableNames })
    if (hit) refuse(`${at}: a formula, name or other content still refers to this sheet and would break (OrgAI's editor does not rewrite references). Change those first, or delete it in Excel. First one found is listed below.`, [hit])
    // workbook.xml: the sheet, its scoped names, later indexes, the open tab
    const { sheet } = this.wbNodes()
    const n = sheet[info.index]
    const remaining = all.filter((s) => s.index !== info.index)
    const firstVisible = Math.max(0, remaining.findIndex(visible))
    this.wbText = this.wbText.slice(0, n.start) + this.wbText.slice(n.end)
    this.wbChanged = true
    this.shiftIndexes(
      (l) => (l === info.index ? null : l > info.index ? l - 1 : l),
      (v) => (v === info.index ? firstVisible : v > info.index ? v - 1 : Math.min(v, remaining.length - 1))
    )
    // relationships, content types, parts
    const rel = this.rels().find((r) => r.id === info.rid)
    if (rel) {
      this.relsText = removeRelationship(this.relsText, rel.id)
      this.relsChanged = true
    }
    let ct = await this.ct()
    for (const p of gone) {
      ct = removeOverride(ct, p)
      this.pkg.remove(p)
      const r = relsOf(p)
      if (this.pkg.has(r)) this.pkg.remove(r)
      this.docs.delete(p)
      this.tableCache.delete(p)
    }
    this.ctText = ct
    this.ctChanged = true
    this.markCalcChanged()
  }

  // ---------- references ----------

  /**
   * The first place that refers to the sheet `name` (a location for the user, never OrgAI text), or null. Looks at defined
   * names, every worksheet (cell formulas, validations, conditional formats, sparklines, hyperlinks), and charts, drawings,
   * pivot caches, tables, slicers and connections. `skip` parts are ignored, names scoped to `scopedTo` are ignored, and
   * `tables` are table names whose structured references (`Name[`) count too.
   */
  async findMention(name: string, opts: { skip?: Set<string>; scopedTo?: number; tables?: string[]; skipNames?: boolean } = {}): Promise<string | null> {
    const skip = opts.skip ?? new Set<string>()
    const pats = mentionPatterns(name, opts.tables)
    const hit = (s: string | undefined): boolean => s !== undefined && s !== '' && pats.some((re) => re.test(s))
    for (const n of opts.skipNames ? [] : this.definedNameNodes()) {
      const a = attrsOf(this.wbText, n)
      const scoped = attrVal(a, 'localSheetId')
      if (opts.scopedTo !== undefined && scoped !== undefined && Number(scoped) === opts.scopedTo) continue
      const body = this.wbText.slice(n.openEnd, n.closeStart)
      if (hit(decodeXmlText(body))) return `name ${attrVal(a, 'name') ?? ''}`
    }
    const lowerName = name.toLowerCase()
    for (const s of this.sheets()) {
      if (!s.part || skip.has(s.part)) continue
      const open = this.docs.get(s.part)
      const text = open?.dirty ? open.render() : await this.pkg.need(s.part)
      const tree = parseXml(text, XML_LIMITS)
      const found = this.walkSheet(tree, s.name, hit)
      if (found) return found
    }
    for (const p of this.pkg.names()) {
      if (skip.has(p) || !REFERENCE_PARTS.test(p)) continue
      const tree = parseXml(await this.pkg.need(p), XML_LIMITS)
      const stack: XmlEl[] = [tree]
      while (stack.length) {
        const el = stack.pop() as XmlEl
        if (hit(el.text)) return p
        for (const v of Object.values(el.attrs)) if (hit(v)) return p
        if (el.name === 'worksheetSource' && (el.attrs['sheet'] ?? '').toLowerCase() === lowerName) return p
        for (let i = el.children.length - 1; i >= 0; i--) stack.push(el.children[i])
      }
    }
    for (const p of this.pkg.names()) {
      if (!p.endsWith('.rels') || skip.has(p)) continue
      const t = await this.pkg.need(p)
      for (const k of kidsOf(t, rootOf(t))) {
        const target = attrVal(attrsOf(t, k), 'Target') ?? ''
        if (target.startsWith('#') && hit(target.slice(1))) return p
      }
    }
    return null
  }

  private walkSheet(tree: XmlEl, sheetName: string, hit: (s: string | undefined) => boolean): string | null {
    const stack: Array<{ el: XmlEl; cell: string }> = [{ el: tree, cell: '' }]
    while (stack.length) {
      const { el, cell } = stack.pop() as { el: XmlEl; cell: string }
      const here = el.name === 'c' ? (el.attrs['r'] ?? '') : cell
      if (el.name === 'f' || el.name === 'formula' || el.name === 'formula1' || el.name === 'formula2') {
        if (hit(el.text)) return here ? `${sheetName}!${here}` : `${sheetName} (formula, validation or conditional format)`
      } else if (el.name === 'hyperlink' && hit(el.attrs['location'])) {
        return `${sheetName}!${el.attrs['ref'] ?? ''}`
      }
      for (let i = el.children.length - 1; i >= 0; i--) stack.push({ el: el.children[i], cell: here })
    }
    return null
  }

  // ---------- finish ----------

  /** Write every changed piece back into the package. Call once, after the last operation. */
  async finish(): Promise<{ droppedCalcChain: boolean; recalculates: boolean }> {
    let droppedCalcChain = false
    if (this.calcDirty) {
      this.setFullCalc()
      if (this.hasCalcChain()) {
        droppedCalcChain = true
        await this.dropCalcChain()
      }
    }
    for (const [part, d] of this.docs) if (d.dirty && this.pkg.has(part)) this.pkg.set(part, d.render())
    if (this.styleBook?.dirty && this.stylesPart) this.pkg.set(this.stylesPart, this.styleBook.render())
    if (this.wbChanged) this.pkg.set(this.wbPart, this.wbText)
    if (this.relsChanged) this.pkg.set(this.relsPart, this.relsText)
    if (this.ctChanged && this.ctText !== null) this.pkg.set(CT, this.ctText)
    return { droppedCalcChain, recalculates: this.calcDirty }
  }
}
