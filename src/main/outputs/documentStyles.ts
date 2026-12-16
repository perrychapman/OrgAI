/**
 * documentStyles: read_document `view: "styles"`, a bounded line summary of how an Office file is formatted, so an agent
 * can match it (edit_document set_style / copy_format / set_paragraph_style, append_slides layoutName, produce_output
 * `template`). The caller (readDocument.ts) already read the bytes from an open handle; this touches no file system.
 *
 * Same guards as the previews: zipGuard (zipProblem, zipVerifyEntries) first, one JSZip read of the same buffer (no second
 * unzip library), each part read only after its declared size passed a cap, every part parsed by xmlLite under its caps
 * (an over-large or hostile part is skipped with a note, never partly trusted). Nothing is fetched, evaluated or
 * resolved: names in the file are data. The text is cut at READ_DOCUMENT_MAX_BYTES and marked truncated; the caller fences
 * it like the text view, and every name from the file also goes through fenceDatum here. Never throws; every problem is
 * { refused: <one sentence> } (readDocument.ts words damaged / too large files the same way).
 *
 * docx: paragraph / character / table styles in use (resolved names, counts), the defined styles, default font, page size
 * and margins, headers / footers / footnotes, numbering formats in use. pptx: slide size, masters, each layout's name,
 * type and placeholders, theme fonts and accent colours, the layout of each slide. xlsx: per sheet custom column widths,
 * frozen panes, merged ranges, number formats, conditional formats, tables, and for the requested window each non-default
 * cell as `B2 bold fill #FFEECC numFmt "0.00%"` (at most READ_DOCUMENT_STYLE_CELLS_MAX cells); defined names.
 */
import JSZip from 'jszip'
import { fenceDatum } from '@shared/knowledgeIndex'
import { READ_DOCUMENT_COLUMNS_MAX, READ_DOCUMENT_MAX_BYTES, READ_DOCUMENT_ROWS_DEFAULT, READ_DOCUMENT_ROWS_MAX, READ_DOCUMENT_STYLE_CELLS_MAX } from '@shared/types'
import type { DocumentText, DocumentWindow } from './readDocument'
import { child, childrenNamed, parseXml, type XmlEl } from './xmlLite'
import { zipEntryNames, zipEntrySize, zipProblem, zipVerifyEntries } from './zipGuard'

export type StylesFormat = 'xlsx' | 'docx' | 'pptx'

/** Declared size of one XML part this view reads, and the sum of the sheet parts of one workbook. */
const PART_MAX_BYTES = 4 * 1024 * 1024
const DOCUMENT_PART_MAX_BYTES = 6 * 1024 * 1024
const SHEET_XML_BUDGET_BYTES = 8 * 1024 * 1024
const SHEETS_SUMMARISED_MAX = 50
const LIST_MAX = 40
const SLIDES_LISTED_MAX = 200
const LAYOUTS_LISTED_MAX = 60
const XML_LIMITS = { maxElements: 1_000_000, maxTextChars: 8 * 1024 * 1024 }
const SMALL_XML_LIMITS = { maxElements: 100_000, maxTextChars: 2 * 1024 * 1024 }

const refusal = (s: string): { refused: string } => ({ refused: s })
const num = (n: number): string => n.toLocaleString('en-US')
/** A name from the file as one quoted line of data. */
const q = (s: string | undefined, max = 80): string => `"${fenceDatum(s ?? '', max)}"`
const fmt = (n: number): string => String(Math.round(n * 100) / 100)

// ---------- the package ----------

interface Pkg {
  buf: Buffer
  zip: JSZip
  names: Set<string>
  /** Notes for the reader: parts that were skipped and why. */
  notes: string[]
}

async function openPackage(buf: Buffer): Promise<Pkg | { refused: string }> {
  const problem = zipProblem(buf) ?? zipVerifyEntries(buf)
  if (problem) return refusal('This file failed OrgAI\'s archive safety check, so its formatting was not read. Ask the user for a fresh copy.')
  const names = zipEntryNames(buf)
  if (names.some((n) => /(^|\/)vba(Project\.bin|Data\.xml)$/i.test(n))) return refusal('This file contains macros, so OrgAI does not read it. Ask the user for a copy saved without macros.')
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(buf)
  } catch {
    return refusal('This looks like an Office file but OrgAI could not open it: it may be damaged. Ask the user for a fresh copy.')
  }
  return { buf, zip, names: new Set(names), notes: [] }
}

/** One XML part parsed, or null when it is missing, over `max` declared bytes or not well formed (a note says which). */
async function xmlPart(p: Pkg, name: string, max = PART_MAX_BYTES, limits: Partial<typeof XML_LIMITS> = SMALL_XML_LIMITS, quiet = false): Promise<XmlEl | null> {
  if (!p.names.has(name)) return null
  const size = zipEntrySize(p.buf, name)
  if (size === null) return null
  if (size > max) {
    if (!quiet) p.notes.push(`The part ${name} is larger than OrgAI summarises (${Math.round(max / 1024 / 1024)} MB), so it is left out.`)
    return null
  }
  const file = p.zip.file(name)
  if (!file) return null
  try {
    return parseXml(await file.async('string'), limits)
  } catch {
    if (!quiet) p.notes.push(`The part ${name} could not be read as XML, so it is left out.`)
    return null
  }
}

interface Rel {
  id: string
  type: string
  target: string
}

/** The relationships of the part `owner` (`<dir>/_rels/<base>.rels`), targets resolved to package paths. */
async function relsOf(p: Pkg, owner: string): Promise<Rel[]> {
  const slash = owner.lastIndexOf('/')
  const dir = slash < 0 ? '' : owner.slice(0, slash)
  const base = owner.slice(slash + 1)
  const root = await xmlPart(p, `${dir ? `${dir}/` : ''}_rels/${base}.rels`, PART_MAX_BYTES, SMALL_XML_LIMITS, true)
  if (!root) return []
  const out: Rel[] = []
  for (const r of childrenNamed(root, 'Relationship')) {
    if (r.attrs.TargetMode === 'External') continue
    const target = resolvePath(dir, r.attrs.Target ?? '')
    if (target) out.push({ id: r.attrs.Id ?? '', type: (r.attrs.Type ?? '').replace(/^.*\//, ''), target })
  }
  return out
}

/** `target` relative to the folder `dir` as a package path, or null when it climbs out of the package. */
function resolvePath(dir: string, target: string): string | null {
  const parts = target.startsWith('/') ? [] : dir.split('/').filter(Boolean)
  for (const seg of target.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (!parts.length) return null
      parts.pop()
    } else parts.push(seg)
  }
  return parts.join('/')
}

// ---------- the text, bounded ----------

class Lines {
  readonly lines: string[] = []
  truncated = false
  private bytes = 0
  add(line: string): void {
    if (this.truncated) return
    const b = Buffer.byteLength(line, 'utf8') + 1
    if (this.bytes + b > READ_DOCUMENT_MAX_BYTES) {
      this.truncated = true
      return
    }
    this.bytes += b
    this.lines.push(line)
  }
}

function result(format: StylesFormat, l: Lines, notes: string[]): Extract<DocumentText, { text: string }> {
  const all = [...notes]
  if (l.truncated) all.push(`The formatting summary was cut at the ${READ_DOCUMENT_MAX_BYTES / 1024} KB size limit.`)
  return { format, text: l.lines.join('\n'), truncated: l.truncated, notes: all }
}

/** `counts` as `"name" x 3, "other" x 1`, most used first, at most `max` names. */
function countList(counts: Map<string, number>, max = LIST_MAX): string {
  const items = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const shown = items.slice(0, max).map(([k, v]) => `${q(k)} x ${num(v)}`)
  if (items.length > max) shown.push(`and ${items.length - max} more`)
  return shown.length ? shown.join(', ') : 'none'
}

function bump(m: Map<string, number>, k: string): void {
  m.set(k, (m.get(k) ?? 0) + 1)
}

/** Every element below `root` (document order), without recursion. */
function walk(root: XmlEl, visit: (el: XmlEl, parent: XmlEl | null) => void): void {
  const stack: Array<[XmlEl, XmlEl | null]> = [[root, null]]
  while (stack.length) {
    const [el, parent] = stack.pop()!
    visit(el, parent)
    for (let i = el.children.length - 1; i >= 0; i--) stack.push([el.children[i]!, el])
  }
}

// ---------- entry ----------

/** The formatting summary of one Office package. `window` picks the sheet window of a workbook. */
export async function documentStyles(buf: Buffer, format: StylesFormat, window: DocumentWindow): Promise<DocumentText> {
  try {
    const pkg = await openPackage(buf)
    if ('refused' in pkg) return pkg
    if (format === 'docx') return await docxStyles(pkg)
    if (format === 'pptx') return await pptxStyles(pkg)
    return await xlsxStyles(pkg, window)
  } catch (e) {
    return { refused: 'OrgAI could not summarise this file\'s formatting. The error from the reader is listed below as data.', data: [`Reader error: ${e instanceof Error ? e.message : String(e)}`] }
  }
}

// ---------- docx ----------

interface DocxStyle {
  id: string
  type: string
  name: string
  isDefault: boolean
}

const twipsText = (tw: number): string => `${fmt(tw / 566.929)} cm (${fmt(tw / 1440)} in)`

function wval(el: XmlEl | undefined): string | undefined {
  return el?.attrs['w:val']
}

async function docxStyles(p: Pkg): Promise<DocumentText> {
  const doc = await xmlPart(p, 'word/document.xml', DOCUMENT_PART_MAX_BYTES, XML_LIMITS)
  if (!doc) return refusal('This document\'s main part could not be read, so its formatting is not listed.')
  const stylesRoot = await xmlPart(p, 'word/styles.xml')
  const defs: DocxStyle[] = []
  let docDefaults = ''
  if (stylesRoot) {
    for (const s of childrenNamed(stylesRoot, 'style')) {
      defs.push({ id: s.attrs['w:styleId'] ?? '', type: s.attrs['w:type'] ?? 'paragraph', name: wval(child(s, 'name')) ?? s.attrs['w:styleId'] ?? '', isDefault: s.attrs['w:default'] === '1' || s.attrs['w:default'] === 'true' })
    }
    const rpr = child(child(child(stylesRoot, 'docDefaults'), 'rPrDefault'), 'rPr')
    const font = child(rpr, 'rFonts')
    const size = Number(wval(child(rpr, 'sz')))
    const fontName = font?.attrs['w:ascii'] ?? font?.attrs['w:asciiTheme']
    if (fontName || Number.isFinite(size)) docDefaults = `${fontName ? q(fontName) : 'default font'}${Number.isFinite(size) && size > 0 ? `, ${fmt(size / 2)} pt` : ''}`
  }
  const nameOf = (type: string, id: string | undefined): string => {
    if (id === undefined) return defs.find((d) => d.type === type && d.isDefault)?.name ?? (type === 'paragraph' ? 'Normal' : type === 'table' ? 'Normal Table' : 'Default')
    return defs.find((d) => d.type === type && d.id === id)?.name ?? id
  }

  const numbering = await xmlPart(p, 'word/numbering.xml')
  const numFormats = new Map<string, string>() // `${numId}:${ilvl}` -> format
  if (numbering) {
    const abstract = new Map<string, XmlEl>()
    for (const a of childrenNamed(numbering, 'abstractNum')) abstract.set(a.attrs['w:abstractNumId'] ?? '', a)
    for (const n of childrenNamed(numbering, 'num')) {
      const a = abstract.get(wval(child(n, 'abstractNumId')) ?? '')
      if (!a) continue
      for (const lvl of childrenNamed(a, 'lvl')) numFormats.set(`${n.attrs['w:numId'] ?? ''}:${lvl.attrs['w:ilvl'] ?? '0'}`, wval(child(lvl, 'numFmt')) ?? 'decimal')
    }
  }

  const paragraphs = new Map<string, number>()
  const characters = new Map<string, number>()
  const tables = new Map<string, number>()
  const lists = new Map<string, number>()
  let paragraphCount = 0
  let tableCount = 0
  let sections = 0
  let lastSect = undefined as XmlEl | undefined
  walk(doc, (el, parent) => {
    if (el.name === 'p') {
      paragraphCount++
      const ppr = child(el, 'pPr')
      bump(paragraphs, nameOf('paragraph', wval(child(ppr, 'pStyle'))))
      const numPr = child(ppr, 'numPr')
      const numId = wval(child(numPr, 'numId'))
      if (numId && numId !== '0') bump(lists, `${numFormats.get(`${numId}:${wval(child(numPr, 'ilvl')) ?? '0'}`) ?? 'list'} (level ${(Number(wval(child(numPr, 'ilvl')) ?? '0') || 0) + 1})`)
    } else if (el.name === 'r') {
      const rs = wval(child(child(el, 'rPr'), 'rStyle'))
      if (rs) bump(characters, nameOf('character', rs))
    } else if (el.name === 'tbl') {
      tableCount++
      bump(tables, nameOf('table', wval(child(child(el, 'tblPr'), 'tblStyle'))))
    } else if (el.name === 'sectPr') {
      sections++
      if (parent?.name === 'body') lastSect = el
    }
  })

  const l = new Lines()
  l.add(`Document: ${num(paragraphCount)} paragraphs, ${num(tableCount)} tables, ${num(sections)} section${sections === 1 ? '' : 's'}.`)
  if (docDefaults) l.add(`Default text: ${docDefaults}.`)
  const pgSz = child(lastSect, 'pgSz')
  const pgMar = child(lastSect, 'pgMar')
  if (pgSz) {
    const w = Number(pgSz.attrs['w:w'])
    const h = Number(pgSz.attrs['w:h'])
    if (w > 0 && h > 0) l.add(`Page: ${twipsText(w)} wide by ${twipsText(h)} high${pgSz.attrs['w:orient'] === 'landscape' ? ', landscape' : ''}.`)
  }
  if (pgMar) {
    const side = (k: string): string => {
      const v = Number(pgMar.attrs[`w:${k}`])
      return Number.isFinite(v) ? `${k} ${twipsText(v)}` : ''
    }
    const text = ['top', 'bottom', 'left', 'right'].map(side).filter(Boolean).join(', ')
    if (text) l.add(`Margins: ${text}.`)
  }
  const countNames = (re: RegExp): number => [...p.names].filter((n) => re.test(n)).length
  l.add(`Headers: ${countNames(/^word\/header\d*\.xml$/)}, footers: ${countNames(/^word\/footer\d*\.xml$/)}, footnotes: ${p.names.has('word/footnotes.xml') ? 'yes' : 'no'}, endnotes: ${p.names.has('word/endnotes.xml') ? 'yes' : 'no'}.`)
  l.add(`Paragraph styles in use: ${countList(paragraphs)}.`)
  l.add(`Character styles in use: ${countList(characters)}.`)
  l.add(`Table styles in use: ${countList(tables)}.`)
  l.add(`Lists in use: ${countList(lists)}.`)
  const listDefined = (type: string, max: number): string => {
    const names = defs.filter((d) => d.type === type).map((d) => d.name)
    return `${names.slice(0, max).map((n) => q(n)).join(', ') || 'none'}${names.length > max ? `, and ${names.length - max} more` : ''}`
  }
  l.add(`Paragraph styles defined (use the name with set_paragraph_style): ${listDefined('paragraph', 60)}.`)
  l.add(`Table styles defined: ${listDefined('table', 30)}.`)
  l.add(`Character styles defined: ${listDefined('character', 30)}.`)
  return result('docx', l, p.notes)
}

// ---------- pptx ----------

const EMU_PER_CM = 360_000
const EMU_PER_IN = 914_400

async function pptxStyles(p: Pkg): Promise<DocumentText> {
  const pres = await xmlPart(p, 'ppt/presentation.xml')
  if (!pres) return refusal('This deck\'s main part could not be read, so its formatting is not listed.')
  const l = new Lines()
  const sz = child(pres, 'sldSz')
  const cx = Number(sz?.attrs.cx)
  const cy = Number(sz?.attrs.cy)
  if (cx > 0 && cy > 0) l.add(`Slide size: ${fmt(cx / EMU_PER_CM)} x ${fmt(cy / EMU_PER_CM)} cm (${fmt(cx / EMU_PER_IN)} x ${fmt(cy / EMU_PER_IN)} in)${sz?.attrs.type ? `, type ${q(sz.attrs.type, 20)}` : ''}.`)
  const masters = [...p.names].filter((n) => /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(n)).sort(byNumber)
  const layoutNames = [...p.names].filter((n) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(n)).sort(byNumber)
  l.add(`Masters: ${masters.length}, layouts: ${layoutNames.length}.`)

  // The layouts: name, type, master and placeholders.
  const layoutNameByPart = new Map<string, string>()
  let shown = 0
  for (const part of layoutNames) {
    const root = await xmlPart(p, part)
    if (!root) continue
    const name = child(root, 'cSld')?.attrs.name ?? ''
    layoutNameByPart.set(part, name)
    if (shown >= LAYOUTS_LISTED_MAX) continue
    shown++
    const masterRel = (await relsOf(p, part)).find((r) => r.type === 'slideMaster')
    const masterNo = masterRel ? masters.indexOf(masterRel.target) + 1 : 0
    const holders: string[] = []
    walk(root, (el) => {
      if (el.name !== 'ph') return
      holders.push(`${el.attrs.type ?? 'body'}${el.attrs.idx ? `#${fenceDatum(el.attrs.idx, 12)}` : ''}`)
    })
    l.add(`Layout ${shown} ${q(name)} (type ${root.attrs.type ? q(root.attrs.type, 24) : 'none'}${masterNo ? `, master ${masterNo}` : ''}): placeholders ${holders.length ? holders.slice(0, 30).map((h) => fenceDatum(h, 40)).join(', ') : 'none'}.`)
  }
  if (layoutNames.length > LAYOUTS_LISTED_MAX) l.add(`and ${layoutNames.length - LAYOUTS_LISTED_MAX} more layouts.`)

  // The theme of the first master.
  let themePart = 'ppt/theme/theme1.xml'
  if (masters[0]) {
    const t = (await relsOf(p, masters[0])).find((r) => r.type === 'theme')
    if (t) themePart = t.target
  }
  const theme = await xmlPart(p, themePart)
  if (theme) {
    const scheme = child(child(child(theme, 'themeElements'), 'fontScheme'), 'majorFont')
    const minor = child(child(child(theme, 'themeElements'), 'fontScheme'), 'minorFont')
    const major = child(scheme, 'latin')?.attrs.typeface
    const body = child(minor, 'latin')?.attrs.typeface
    if (major || body) l.add(`Theme fonts: headings ${q(major)}, body ${q(body)}.`)
    const clr = child(child(theme, 'themeElements'), 'clrScheme')
    const colours: string[] = []
    for (let i = 1; i <= 6; i++) {
      const el = child(clr, `accent${i}`)
      const c = child(el, 'srgbClr')?.attrs.val ?? child(el, 'sysClr')?.attrs.lastClr
      if (c && /^[0-9A-Fa-f]{6}$/.test(c)) colours.push(`accent${i} #${c.toUpperCase()}`)
    }
    if (colours.length) l.add(`Theme colours: ${colours.join(', ')}.`)
  }

  // Which layout each slide uses, in slide order.
  const presRels = await relsOf(p, 'ppt/presentation.xml')
  const slideIds = childrenNamed(child(pres, 'sldIdLst'), 'sldId')
  let listed = 0
  for (const sid of slideIds) {
    if (listed >= SLIDES_LISTED_MAX) break
    const slidePart = presRels.find((r) => r.id === sid.attrs['r:id'])?.target
    if (!slidePart) continue
    const layout = (await relsOf(p, slidePart)).find((r) => r.type === 'slideLayout')?.target
    listed++
    l.add(`Slide ${listed}: layout ${layout ? q(layoutNameByPart.get(layout) ?? (await layoutName(p, layout))) : 'none'}.`)
  }
  if (slideIds.length > listed) l.add(`and ${slideIds.length - listed} more slides.`)
  l.add("Use a layout's name as layoutName on a slide in append_slides or in a produce_output deck.")
  return result('pptx', l, p.notes)
}

async function layoutName(p: Pkg, part: string): Promise<string> {
  const root = await xmlPart(p, part, PART_MAX_BYTES, SMALL_XML_LIMITS, true)
  return child(root ?? undefined, 'cSld')?.attrs.name ?? ''
}

function byNumber(a: string, b: string): number {
  return Number(/(\d+)\.xml$/.exec(a)?.[1] ?? 0) - Number(/(\d+)\.xml$/.exec(b)?.[1] ?? 0)
}

// ---------- xlsx ----------

const BUILTIN_NUMFMT: Record<number, string> = {
  0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??',
  14: 'm/d/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yyyy h:mm',
  37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@'
}

function colLetter(n: number): string {
  let s = ''
  let c = n
  while (c > 0) {
    const r = (c - 1) % 26
    s = String.fromCharCode(65 + r) + s
    c = Math.floor((c - 1) / 26)
  }
  return s
}

function colNumber(letters: string): number {
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n
}

function splitRef(ref: string): { col: number; row: number } | null {
  const m = /^([A-Z]{1,3})(\d{1,7})$/.exec(ref)
  return m ? { col: colNumber(m[1]!), row: Number(m[2]) } : null
}

function argb(el: XmlEl | undefined): string {
  if (!el) return ''
  const rgb = el.attrs.rgb
  if (rgb && /^[0-9A-Fa-f]{8}$/.test(rgb)) return `#${rgb.slice(2).toUpperCase()}`
  if (rgb && /^[0-9A-Fa-f]{6}$/.test(rgb)) return `#${rgb.toUpperCase()}`
  if (el.attrs.theme !== undefined) return `theme ${fenceDatum(el.attrs.theme, 4)}`
  if (el.attrs.indexed !== undefined) return `indexed ${fenceDatum(el.attrs.indexed, 4)}`
  return ''
}

/** What a cell style (a cellXfs entry) looks like, relative to the workbook's default font; '' = nothing worth saying. */
interface XlsxStyles {
  describe(s: number): string
  numFmtOf(s: number): string
}

function xlsxStyleTable(root: XmlEl | null): XlsxStyles {
  const fonts = childrenNamed(child(root ?? undefined, 'fonts'), 'font')
  const fills = childrenNamed(child(root ?? undefined, 'fills'), 'fill')
  const borders = childrenNamed(child(root ?? undefined, 'borders'), 'border')
  const xfs = childrenNamed(child(root ?? undefined, 'cellXfs'), 'xf')
  const custom = new Map<number, string>()
  for (const n of childrenNamed(child(root ?? undefined, 'numFmts'), 'numFmt')) custom.set(Number(n.attrs.numFmtId), n.attrs.formatCode ?? '')
  const base = fonts[0]
  const baseSize = child(base, 'sz')?.attrs.val
  const baseName = child(base, 'name')?.attrs.val
  const cache = new Map<number, { text: string; numFmt: string }>()
  const compute = (s: number): { text: string; numFmt: string } => {
    const hit = cache.get(s)
    if (hit) return hit
    const xf = xfs[s]
    const parts: string[] = []
    let numFmt = ''
    if (xf) {
      const font = fonts[Number(xf.attrs.fontId)]
      if (font) {
        if (child(font, 'b') && child(font, 'b')?.attrs.val !== '0') parts.push('bold')
        if (child(font, 'i') && child(font, 'i')?.attrs.val !== '0') parts.push('italic')
        if (child(font, 'u') && child(font, 'u')?.attrs.val !== 'none') parts.push('underline')
        const c = argb(child(font, 'color'))
        if (c && c !== '#000000' && c !== 'theme 1') parts.push(`color ${c}`)
        const size = child(font, 'sz')?.attrs.val
        if (size && size !== baseSize) parts.push(`size ${fenceDatum(size, 6)}`)
        const name = child(font, 'name')?.attrs.val
        if (name && name !== baseName) parts.push(`font ${q(name, 40)}`)
      }
      const fill = child(fills[Number(xf.attrs.fillId)], 'patternFill')
      if (fill && fill.attrs.patternType && fill.attrs.patternType !== 'none' && fill.attrs.patternType !== 'gray125') {
        const c = argb(child(fill, 'fgColor'))
        if (c) parts.push(`fill ${c}`)
      }
      const al = child(xf, 'alignment')
      if (al?.attrs.horizontal && al.attrs.horizontal !== 'general') parts.push(`align ${fenceDatum(al.attrs.horizontal, 16)}`)
      if (al?.attrs.wrapText === '1' || al?.attrs.wrapText === 'true') parts.push('wrap')
      const border = borders[Number(xf.attrs.borderId)]
      if (border) {
        const edges = ['left', 'right', 'top', 'bottom'].map((e) => child(border, e)?.attrs.style).filter((v): v is string => !!v)
        if (edges.length) parts.push(`border ${[...new Set(edges)].map((e) => fenceDatum(e, 16)).join('/')}`)
      }
      const id = Number(xf.attrs.numFmtId)
      const code = custom.get(id) ?? BUILTIN_NUMFMT[id]
      if (code !== undefined && code !== 'General' && Number.isFinite(id) && id !== 0) {
        numFmt = code
        parts.push(`numFmt ${q(code, 60)}`)
      }
    }
    const out = { text: parts.join(' '), numFmt }
    cache.set(s, out)
    return out
  }
  return { describe: (s) => compute(s).text, numFmtOf: (s) => compute(s).numFmt }
}

function intIn(v: number | undefined, def: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return def
  return Math.max(min, Math.min(max, Math.floor(v)))
}

async function xlsxStyles(p: Pkg, window: DocumentWindow): Promise<DocumentText> {
  const wb = await xmlPart(p, 'xl/workbook.xml')
  if (!wb) return refusal('This workbook\'s main part could not be read, so its formatting is not listed.')
  const rels = await relsOf(p, 'xl/workbook.xml')
  const styles = xlsxStyleTable(await xmlPart(p, 'xl/styles.xml', PART_MAX_BYTES, XML_LIMITS))
  const sheets = childrenNamed(child(wb, 'sheets'), 'sheet').map((s) => ({ name: s.attrs.name ?? '', state: s.attrs.state ?? 'visible', part: rels.find((r) => r.id === s.attrs['r:id'])?.target ?? '' }))
  if (!sheets.length) return refusal('This workbook has no sheets to read.')
  const l = new Lines()
  const notes: string[] = []

  // The sheet whose cells are listed: the one asked for, else the first (same matching as the text view).
  let target = sheets[0]!
  if (window.sheet !== undefined) {
    const want = window.sheet
    const found = sheets.find((s) => s.name === want) ?? sheets.find((s) => s.name.toLowerCase() === want.toLowerCase())
    if (!found) return { refused: 'This workbook has no sheet with the name you gave. Its sheet names, which come from the file, are listed below.', data: [`Sheets: ${sheets.slice(0, 50).map((s) => q(s.name)).join(', ')}`] }
    target = found
  }
  if (sheets.length > 1 && window.sheet === undefined) notes.push(`The workbook has ${sheets.length} sheets; cell formatting is listed for the first. Use sheet to list another.`)

  const startRow = intIn(window.startRow, 1, 1, Number.MAX_SAFE_INTEGER)
  const rowsCount = Math.min(intIn(window.rows, READ_DOCUMENT_ROWS_DEFAULT, 1, Number.MAX_SAFE_INTEGER), READ_DOCUMENT_ROWS_MAX)
  const startCol = intIn(window.startColumn, 1, 1, Number.MAX_SAFE_INTEGER)
  const colsCount = Math.min(intIn(window.columns, READ_DOCUMENT_COLUMNS_MAX, 1, Number.MAX_SAFE_INTEGER), READ_DOCUMENT_COLUMNS_MAX)
  const endRow = startRow + rowsCount - 1
  const endCol = startCol + colsCount - 1

  l.add(`Workbook: ${sheets.length} sheet${sheets.length === 1 ? '' : 's'}.`)
  const names = childrenNamed(child(wb, 'definedNames'), 'definedName')
  if (names.length) {
    const shownNames = names.slice(0, LIST_MAX).map((n) => `${q(n.attrs.name, 60)} = ${q(n.text, 100)}${n.attrs.hidden === '1' ? ' (hidden)' : ''}`)
    l.add(`Defined names: ${shownNames.join('; ')}${names.length > LIST_MAX ? `; and ${names.length - LIST_MAX} more` : ''}.`)
  }

  let budget = SHEET_XML_BUDGET_BYTES
  const cellLines: string[] = []
  let cellsListed = 0
  let cellsCut = false
  for (const [index, sh] of sheets.entries()) {
    if (index >= SHEETS_SUMMARISED_MAX) {
      l.add(`and ${sheets.length - SHEETS_SUMMARISED_MAX} more sheets not summarised.`)
      break
    }
    const head = `Sheet ${index + 1} ${q(sh.name)}${sh.state !== 'visible' ? ` (${fenceDatum(sh.state, 16)})` : ''}`
    const size = sh.part ? zipEntrySize(p.buf, sh.part) : null
    if (size === null) {
      l.add(`${head}: its part is missing, so its formatting is not listed.`)
      continue
    }
    if (size > budget) {
      l.add(`${head}: too large to summarise (OrgAI reads at most ${SHEET_XML_BUDGET_BYTES / 1024 / 1024} MB of sheet XML for one summary), so its formatting is not listed.`)
      continue
    }
    budget -= size
    const root = await xmlPart(p, sh.part, SHEET_XML_BUDGET_BYTES, XML_LIMITS)
    if (!root) {
      l.add(`${head}: its formatting could not be read.`)
      continue
    }
    const facts: string[] = []
    const dim = child(root, 'dimension')?.attrs.ref
    if (dim) facts.push(`used range ${fenceDatum(dim, 24)}`)
    const widths: string[] = []
    for (const c of childrenNamed(child(root, 'cols'), 'col')) {
      const min = Number(c.attrs.min)
      const max = Number(c.attrs.max)
      if (!(min >= 1) || !(max >= min)) continue
      const w = Number(c.attrs.width)
      if (c.attrs.hidden === '1') widths.push(`${colLetter(min)}${max > min ? `-${colLetter(max)}` : ''} hidden`)
      else if ((c.attrs.customWidth === '1' || c.attrs.customWidth === 'true') && Number.isFinite(w)) widths.push(`${colLetter(min)}${max > min ? `-${colLetter(max)}` : ''} ${fmt(w)}`)
    }
    if (widths.length) facts.push(`custom column widths ${widths.slice(0, 40).join(', ')}${widths.length > 40 ? `, and ${widths.length - 40} more` : ''}`)
    const pane = child(child(child(root, 'sheetViews'), 'sheetView'), 'pane')
    if (pane && pane.attrs.state !== undefined && /frozen/.test(pane.attrs.state)) facts.push(`frozen panes at ${pane.attrs.topLeftCell ? fenceDatum(pane.attrs.topLeftCell, 12) : 'the split'} (${Number(pane.attrs.xSplit ?? 0) || 0} columns, ${Number(pane.attrs.ySplit ?? 0) || 0} rows)`)
    const merged = childrenNamed(child(root, 'mergeCells'), 'mergeCell')
    if (merged.length) facts.push(`${num(merged.length)} merged range${merged.length === 1 ? '' : 's'}${merged.length <= 8 ? ` (${merged.map((m) => fenceDatum(m.attrs.ref ?? '', 24)).join(', ')})` : ''}`)
    const cond = childrenNamed(root, 'conditionalFormatting').length
    if (cond) facts.push(`${cond} conditional format range${cond === 1 ? '' : 's'}`)
    const tableRels = (await relsOf(p, sh.part)).filter((r) => r.type === 'table')
    const tables: string[] = []
    for (const t of tableRels.slice(0, 20)) {
      const tr = await xmlPart(p, t.target, PART_MAX_BYTES, SMALL_XML_LIMITS, true)
      if (tr) tables.push(`${q(tr.attrs.displayName ?? tr.attrs.name, 60)} ${fenceDatum(tr.attrs.ref ?? '', 30)}`)
    }
    if (tables.length) facts.push(`tables ${tables.join(', ')}`)

    // Cells: the number formats in use over the whole sheet, and the window's non-default cells (only for the target sheet).
    const formats = new Map<string, number>()
    const isTarget = sh === target
    const sheetData = child(root, 'sheetData')
    for (const row of childrenNamed(sheetData, 'row')) {
      const rowNo = Number(row.attrs.r)
      for (const c of childrenNamed(row, 'c')) {
        if (c.attrs.s === undefined) continue
        const s = Number(c.attrs.s)
        const nf = styles.numFmtOf(s)
        if (nf) bump(formats, nf)
        if (!isTarget || cellsCut) continue
        const text = styles.describe(s)
        if (!text) continue
        const ref = c.attrs.r ?? ''
        const at = splitRef(ref)
        if (!at) continue
        if ((Number.isFinite(rowNo) ? rowNo : at.row) < startRow || at.row > endRow || at.col < startCol || at.col > endCol) continue
        if (cellsListed >= READ_DOCUMENT_STYLE_CELLS_MAX) {
          cellsCut = true
          continue
        }
        cellsListed++
        cellLines.push(`${ref} ${text}`)
      }
    }
    if (formats.size) facts.push(`number formats ${countList(formats, 12)}`)
    l.add(`${head}: ${facts.length ? facts.join('; ') : 'no custom formatting found'}.`)
  }
  l.add(`Cells with formatting on ${q(target.name)}, rows ${num(startRow)} to ${num(endRow)}, columns ${colLetter(startCol)} to ${colLetter(Math.min(endCol, 16384))} (a cell not listed has the default look):`)
  for (const line of cellLines) l.add(line)
  if (!cellLines.length) l.add('(none in this window)')
  if (cellsCut) notes.push(`More than ${num(READ_DOCUMENT_STYLE_CELLS_MAX)} formatted cells are in the window; the first ${num(READ_DOCUMENT_STYLE_CELLS_MAX)} are listed. Read a smaller window with startRow, rows, startColumn and columns.`)
  const out = result('xlsx', l, [...notes, ...p.notes])
  return out.truncated || !cellsCut ? out : { ...out, truncated: true }
}
