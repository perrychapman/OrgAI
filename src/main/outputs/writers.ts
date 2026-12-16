// The document libraries (exceljs, docx through markdownDoc, jszip through formats) load on first use, not with this module:
// outputsIpc.ts and thumb.ts import svgProblem from here, and a static import put every one of them on the app's startup
// path (docs/design/perf-benchmark-main.md, finding 2).
import type { OutputProduceInput, OutputSheetInput, OutputWorkbookInput } from '@shared/types'
import {
  OUTPUT_FILE_MAX_BYTES,
  OUTPUT_PRODUCE_KINDS,
  OUTPUT_TEMPLATE_KINDS,
  OUTPUT_TEXT_MAX_BYTES,
  OUTPUT_XLSX_CELL_MAX_CHARS,
  OUTPUT_XLSX_MAX_COLUMNS,
  OUTPUT_XLSX_MAX_ROWS,
  OUTPUT_XLSX_MAX_SHEETS,
  OUTPUT_XLSX_SHEET_NAME_MAX_CHARS
} from '@shared/types'
import { fenceDatum } from '@shared/knowledgeIndex'
import { hiddenCharIn } from '../capabilities/sanitize'
import { EditRefusal, type TemplateResult } from './editCommon'
import type { DeckImageReader } from './formats'
import type { SlideDeckInput } from '@shared/types'

/**
 * Per-kind validation and rendering of produce_output content. Every refusal is Error(one plain sentence).
 *
 * Residual risk (review L9 / L10): a .csv is written verbatim, so a cell starting with = + - or @ is a formula when the
 * user opens it in Excel (xlsx cells are written as values, not formulas). An SVG is checked as text, not rendered by
 * a full XML parser, so the check is a deny-by-default scan, not a proof; previews never run it as a document.
 */

// eslint-disable-next-line no-control-regex
const XML_BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g

export const utf8Bytes = (s: string): number => Buffer.byteLength(s, 'utf8')

function textContent(input: OutputProduceInput): string {
  if (typeof input.content !== 'string') throw new Error(`Content for a ${input.kind} file must be text.`)
  if (utf8Bytes(input.content) > OUTPUT_TEXT_MAX_BYTES) throw new Error(`The content is larger than ${Math.round(OUTPUT_TEXT_MAX_BYTES / 1024)} KB.`)
  return input.content
}

// ---------- mermaid ----------

const MERMAID_KEYWORDS = [
  'graph', 'flowchart', 'sequenceDiagram', 'classDiagram', 'classDiagram-v2', 'stateDiagram', 'stateDiagram-v2', 'erDiagram', 'journey',
  'gantt', 'pie', 'quadrantChart', 'requirementDiagram', 'gitGraph', 'C4Context', 'C4Container', 'C4Component', 'C4Dynamic', 'C4Deployment',
  'mindmap', 'timeline', 'sankey-beta', 'xychart-beta', 'block-beta', 'packet-beta', 'kanban', 'architecture-beta', 'radar-beta', 'treemap-beta'
]

/** Why this is not Mermaid source, or null. */
export function mermaidProblem(text: string): string | null {
  const lines = text.split(/\r\n|\r|\n/)
  let i = 0
  while (i < lines.length && !lines[i].trim()) i++
  if (i < lines.length && lines[i].trim() === '---') {
    let j = i + 1
    while (j < lines.length && lines[j].trim() !== '---') j++
    if (j >= lines.length) return 'The Mermaid front matter is not closed with "---".'
    i = j + 1
  }
  for (; i < lines.length; i++) {
    const t = lines[i].trim()
    if (!t || t.startsWith('%%')) continue
    const word = /^[A-Za-z0-9-]+/.exec(t)?.[0] ?? ''
    if (MERMAID_KEYWORDS.includes(word) && (t.length === word.length || /[\s;{(\[]/.test(t[word.length]))) return null
    return `Mermaid source must start with a diagram type such as "flowchart TD" or "sequenceDiagram"; found "${t.slice(0, 40)}".`
  }
  return 'The Mermaid source is empty.'
}

// ---------- svg ----------

const SVG_FORBIDDEN_ELEMENTS = new Set(['script', 'foreignobject', 'iframe', 'embed', 'object'])
const SVG_NS = 'http://www.w3.org/2000/svg'
/** Standard SVG 1.1 / 2 elements (lower case); anything else is refused so a foreign-namespace or HTML element cannot ride along. */
const SVG_ELEMENTS = new Set(
  (
    'svg g defs symbol use image path rect circle ellipse line polyline polygon text tspan textpath title desc metadata style ' +
    'lineargradient radialgradient stop pattern clippath mask marker filter switch view a animate animatetransform animatemotion set mpath ' +
    'feblend fecolormatrix fecomponenttransfer fecomposite feconvolvematrix fediffuselighting fedisplacementmap fedistantlight fedropshadow ' +
    'feflood fefunca fefuncb fefuncg fefuncr fegaussianblur feimage femerge femergenode femorphology feoffset fepointlight fespecularlighting ' +
    'fespotlight fetile feturbulence'
  ).split(' ')
)
/** Attributes (any namespace) that load or submit something. */
const SVG_FORBIDDEN_ATTRS = new Set(['src', 'srcset', 'action', 'formaction', 'data', 'poster', 'background'])
const NAME_CHAR = /[A-Za-z0-9_:.\-·À-￿]/
const ENTITY = /&(?:amp|lt|gt|quot|apos|#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6});/y
const SVG_MAX_DEPTH = 1000
const SVG_MAX_ATTRS = 2000

function entityProblem(s: string): boolean {
  let i = s.indexOf('&')
  while (i >= 0) {
    ENTITY.lastIndex = i
    if (!ENTITY.test(s)) return true
    i = s.indexOf('&', i + 1)
  }
  return false
}

function decodeEntities(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|apos|#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6});/g, (_m, e: string) => {
    switch (e) {
      case 'amp': return '&'
      case 'lt': return '<'
      case 'gt': return '>'
      case 'quot': return '"'
      case 'apos': return "'"
    }
    const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '�'
  })
}

/** True when the innermost open element's local name (prefix dropped, lowercased) is `style`. */
function inStyle(stack: string[]): boolean {
  const top = stack[stack.length - 1]
  return top !== undefined && top.slice(top.lastIndexOf(':') + 1).toLowerCase() === 'style'
}

/** CSS-ish text (style element or attribute value): no @import, no escapes, url() only to a fragment. */
function cssProblem(raw: string): string | null {
  const s = decodeEntities(raw)
  if (s.includes('\\')) return 'The SVG has a backslash escape in its style.'
  const lower = s.toLowerCase()
  if (lower.includes('image-set(')) return 'The SVG loads an image through image-set(), which is not allowed.'
  if (lower.includes('@import')) return 'The SVG imports an external style sheet (@import).'
  if (lower.includes('expression(') || lower.includes('javascript:')) return 'The SVG has a script in its style.'
  let i = lower.indexOf('url(')
  while (i >= 0) {
    let j = i + 4
    while (j < lower.length && (lower[j] === ' ' || lower[j] === '\t' || lower[j] === '\n' || lower[j] === '\r')) j++
    if (lower[j] === '"' || lower[j] === "'") {
      j++
      while (j < lower.length && (lower[j] === ' ' || lower[j] === '\t')) j++
    }
    if (lower[j] !== '#') return 'The SVG refers to an outside address with url(); only #fragments are allowed.'
    i = lower.indexOf('url(', i + 4)
  }
  return null
}

/**
 * Why this SVG is refused, or null when it is well formed, rooted at <svg> and holds nothing active or external:
 * no DOCTYPE / ENTITY / processing instruction (except a leading <?xml?>), no script, foreignObject, iframe, embed or
 * object, no on* attribute, href / xlink:href only to a #fragment, url() and @import only to a #fragment.
 * One linear pass; nothing is stripped, a failing SVG is refused whole.
 */
export function svgProblem(raw: string): string | null {
  const text = raw.replace(/^﻿/, '')
  const n = text.length
  if (hiddenCharIn(text, { multiline: true })) return 'The SVG contains a control or hidden character.'
  let i = 0
  const stack: string[] = []
  let sawRoot = false
  let rootClosed = false
  let first = true
  let attrTotal = 0
  /** Namespace bindings in scope per open element (prefix '' = default namespace). */
  const nsStack: Array<Map<string, string>> = []
  while (i < n) {
    const lt = text.indexOf('<', i)
    const between = text.slice(i, lt < 0 ? n : lt)
    if (between) {
      if (entityProblem(between)) return 'The SVG uses an entity that is not defined (only &amp; &lt; &gt; &quot; &apos; and numbers).'
      if (between.trim()) {
        if (!sawRoot || rootClosed) return 'The SVG has text outside its <svg> element.'
        if (inStyle(stack)) {
          const p = cssProblem(between)
          if (p) return p
        }
      }
    }
    if (lt < 0) break
    i = lt
    if (text.startsWith('<!--', i)) {
      const e = text.indexOf('-->', i + 4)
      if (e < 0) return 'The SVG has an unclosed comment.'
      if (text.slice(i + 4, e).includes('--')) return 'The SVG has a comment containing "--".'
      i = e + 3
      first = false
      continue
    }
    if (text.startsWith('<![CDATA[', i)) {
      const e = text.indexOf(']]>', i + 9)
      if (e < 0) return 'The SVG has an unclosed CDATA section.'
      if (!sawRoot || rootClosed) return 'The SVG has text outside its <svg> element.'
      if (inStyle(stack)) {
        const p = cssProblem(text.slice(i + 9, e))
        if (p) return p
      }
      i = e + 3
      first = false
      continue
    }
    if (text.startsWith('<!', i)) return 'The SVG has a DOCTYPE or ENTITY declaration, which is not allowed.'
    if (text.startsWith('<?', i)) {
      const e = text.indexOf('?>', i + 2)
      const body = e < 0 ? '' : text.slice(i + 2, e)
      if (!first || e < 0 || !/^xml[ \t\r\n]/.test(body)) return 'The SVG has a processing instruction, which is not allowed.'
      i = e + 2
      first = false
      continue
    }
    first = false
    if (text[i + 1] === '/') {
      let j = i + 2
      while (j < n && NAME_CHAR.test(text[j])) j++
      const name = text.slice(i + 2, j)
      while (j < n && /\s/.test(text[j])) j++
      if (text[j] !== '>' || !name) return 'The SVG has a malformed closing tag.'
      if (stack.pop() !== name) return `The SVG has a closing tag </${name}> that does not match.`
      nsStack.pop()
      if (!stack.length) rootClosed = true
      i = j + 1
      continue
    }
    // start tag
    let j = i + 1
    while (j < n && NAME_CHAR.test(text[j])) j++
    const name = text.slice(i + 1, j)
    if (!name || /^[0-9.\-]/.test(name)) return 'The SVG has a malformed tag.'
    const local = name.slice(name.lastIndexOf(':') + 1)
    const lowerLocal = local.toLowerCase()
    if (SVG_FORBIDDEN_ELEMENTS.has(lowerLocal)) return `The SVG contains a <${local}> element, which is not allowed.`
    if (!SVG_ELEMENTS.has(lowerLocal)) return `The SVG contains a <${local}> element, which is not a standard SVG element.`
    if (rootClosed) return 'The SVG has more than one root element.'
    if (!sawRoot) {
      if (local !== 'svg') return 'The root element must be <svg>.'
      sawRoot = true
    }
    let selfClose = false
    let attrName = ''
    let attributeNameValue = ''
    const decls: Array<[string, string]> = []
    for (;;) {
      const hadSpace = j < n && /\s/.test(text[j])
      while (j < n && /\s/.test(text[j])) j++
      if (j >= n) return 'The SVG ends inside a tag.'
      if (text[j] === '>') {
        j++
        break
      }
      if (text[j] === '/') {
        if (text[j + 1] !== '>') return 'The SVG has a malformed tag.'
        selfClose = true
        j += 2
        break
      }
      if (!hadSpace) return 'The SVG has attributes with no space between them.'
      const a0 = j
      while (j < n && NAME_CHAR.test(text[j])) j++
      attrName = text.slice(a0, j)
      if (!attrName) return 'The SVG has a malformed attribute.'
      while (j < n && /\s/.test(text[j])) j++
      if (text[j] !== '=') return `The SVG attribute ${attrName} has no quoted value.`
      j++
      while (j < n && /\s/.test(text[j])) j++
      const q = text[j]
      if (q !== '"' && q !== "'") return `The SVG attribute ${attrName} must have a quoted value.`
      const e = text.indexOf(q, j + 1)
      if (e < 0) return `The SVG attribute ${attrName} is not closed.`
      const value = text.slice(j + 1, e)
      j = e + 1
      if (value.includes('<')) return `The SVG attribute ${attrName} contains "<".`
      if (entityProblem(value)) return 'The SVG uses an entity that is not defined (only &amp; &lt; &gt; &quot; &apos; and numbers).'
      if (++attrTotal > SVG_MAX_ATTRS * 100) return 'The SVG has too many attributes.'
      const aLocal = attrName.slice(attrName.lastIndexOf(':') + 1).toLowerCase()
      if (attrName === 'xmlns') decls.push(['', decodeEntities(value).trim()])
      else if (attrName.startsWith('xmlns:')) decls.push([attrName.slice(6), decodeEntities(value).trim()])
      if (SVG_FORBIDDEN_ATTRS.has(aLocal)) return `The SVG has a ${attrName} attribute, which loads outside content and is not allowed.`
      if (aLocal.startsWith('on')) return `The SVG has an event attribute (${attrName}), which is not allowed.`
      const decoded = decodeEntities(value)
      if (aLocal === 'href' && !decoded.trim().startsWith('#')) return 'The SVG links to an outside address; only #fragments are allowed in href.'
      if (aLocal === 'attributename') attributeNameValue = decoded.trim().toLowerCase()
      const css = cssProblem(value)
      if (css) return css
    }
    const parentNs = nsStack[nsStack.length - 1] ?? new Map<string, string>()
    let ns = parentNs
    if (decls.length) {
      ns = new Map(parentNs)
      for (const [pfx, uri] of decls) {
        if (pfx === '' && uri !== SVG_NS) return 'The SVG changes its default namespace; only the SVG namespace is allowed.'
        ns.set(pfx, uri)
      }
    }
    const elPrefix = name.includes(':') ? name.slice(0, name.indexOf(':')) : ''
    if (elPrefix && ns.get(elPrefix) !== SVG_NS) return `The SVG contains <${name}>, an element outside the SVG namespace.`
    if (attributeNameValue && (lowerLocal === 'set' || lowerLocal === 'animate' || lowerLocal === 'animatetransform' || lowerLocal === 'animatemotion')) {
      const t = attributeNameValue.slice(attributeNameValue.lastIndexOf(':') + 1)
      if (t === 'href' || t.startsWith('on')) return 'The SVG animates a link or an event attribute, which is not allowed.'
    }
    if (!selfClose) {
      stack.push(name)
      nsStack.push(ns)
      if (stack.length > SVG_MAX_DEPTH) return 'The SVG is nested too deeply.'
    } else if (!stack.length) rootClosed = true
    i = j
  }
  if (!sawRoot) return 'The SVG has no <svg> element.'
  if (stack.length) return 'The SVG has a tag that is never closed.'
  return null
}

// ---------- xlsx ----------

export function sanitizeSheetNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((raw, idx) => {
    let name = raw.replace(/[:\\/?*[\]]/g, '-').replace(XML_BAD, '').replace(/^'+|'+$/g, '').trim()
    name = name.slice(0, OUTPUT_XLSX_SHEET_NAME_MAX_CHARS).replace(/^'+|'+$/g, '')
    if (!name) name = `Sheet${idx + 1}`
    if (name.toLowerCase() === 'history') name = 'History-'
    let candidate = name
    for (let n = 2; used.has(candidate.toLowerCase()); n++) {
      const suffix = ` (${n})`
      candidate = name.slice(0, OUTPUT_XLSX_SHEET_NAME_MAX_CHARS - suffix.length) + suffix
    }
    used.add(candidate.toLowerCase())
    return candidate
  })
}

function validateWorkbook(c: unknown): OutputWorkbookInput {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error('Spreadsheet content must be an object with a "sheets" list.')
  const sheets = (c as { sheets?: unknown }).sheets
  if (!Array.isArray(sheets) || sheets.length < 1) throw new Error('A spreadsheet needs at least one sheet.')
  if (sheets.length > OUTPUT_XLSX_MAX_SHEETS) throw new Error(`A spreadsheet can have at most ${OUTPUT_XLSX_MAX_SHEETS} sheets.`)
  sheets.forEach((s: unknown, si: number) => {
    const at = `Sheet ${si + 1}`
    if (!s || typeof s !== 'object') throw new Error(`${at} is not an object.`)
    const sh = s as OutputSheetInput
    if (typeof sh.name !== 'string') throw new Error(`${at} needs a name.`)
    if (!Array.isArray(sh.rows)) throw new Error(`${at} needs a "rows" list.`)
    if (sh.rows.length > OUTPUT_XLSX_MAX_ROWS) throw new Error(`${at} has more than ${OUTPUT_XLSX_MAX_ROWS} rows.`)
    let widest = 0
    for (let r = 0; r < sh.rows.length; r++) {
      const row = sh.rows[r]
      if (!Array.isArray(row)) throw new Error(`${at} row ${r + 1} is not a list of cells.`)
      if (row.length > OUTPUT_XLSX_MAX_COLUMNS) throw new Error(`${at} row ${r + 1} has more than ${OUTPUT_XLSX_MAX_COLUMNS} columns.`)
      widest = Math.max(widest, row.length)
      for (let k = 0; k < row.length; k++) {
        const v = row[k]
        if (v === null || typeof v === 'boolean') continue
        if (typeof v === 'number') {
          if (!Number.isFinite(v)) throw new Error(`${at} row ${r + 1} column ${k + 1} is not a finite number.`)
        } else if (typeof v === 'string') {
          if (v.length > OUTPUT_XLSX_CELL_MAX_CHARS) throw new Error(`${at} row ${r + 1} column ${k + 1} is longer than ${OUTPUT_XLSX_CELL_MAX_CHARS} characters.`)
        } else throw new Error(`${at} row ${r + 1} column ${k + 1} must be text, a number, true / false or null.`)
      }
    }
    if (sh.columns !== undefined) {
      if (!Array.isArray(sh.columns)) throw new Error(`${at} "columns" must be a list.`)
      if (sh.columns.length > OUTPUT_XLSX_MAX_COLUMNS) throw new Error(`${at} has more than ${OUTPUT_XLSX_MAX_COLUMNS} columns.`)
      for (const col of sh.columns) {
        if (!col || typeof col.header !== 'string') throw new Error(`${at} column headers must be text.`)
        if (col.header.length > OUTPUT_XLSX_CELL_MAX_CHARS) throw new Error(`${at} has a column header longer than ${OUTPUT_XLSX_CELL_MAX_CHARS} characters.`)
        if (col.width !== undefined && (typeof col.width !== 'number' || !Number.isFinite(col.width))) throw new Error(`${at} column widths must be numbers.`)
      }
    }
    if (sh.numberFormat !== undefined) {
      if (!Array.isArray(sh.numberFormat) || sh.numberFormat.length > OUTPUT_XLSX_MAX_COLUMNS) throw new Error(`${at} "numberFormat" must be a list of at most ${OUTPUT_XLSX_MAX_COLUMNS} formats.`)
      for (const f of sh.numberFormat) {
        if (f === null || f === undefined) continue
        if (typeof f !== 'string' || f.length > 64) throw new Error(`${at} number formats must be text of at most 64 characters.`)
        if (hiddenCharIn(f)) throw new Error(`${at} has a number format with a hidden character.`)
      }
    }
  })
  return c as OutputWorkbookInput
}

const cleanCell = (s: string): string => s.replace(XML_BAD, '')

async function renderWorkbook(c: unknown): Promise<Buffer> {
  const wb = validateWorkbook(c)
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  book.creator = 'OrgAI'
  const names = sanitizeSheetNames(wb.sheets.map((s) => s.name))
  wb.sheets.forEach((s, si) => {
    const ws = book.addWorksheet(names[si])
    let rowOffset = 0
    if (s.columns && s.columns.length) {
      const header = ws.addRow(s.columns.map((col) => cleanCell(col.header)))
      header.font = { bold: true }
      rowOffset = 1
      s.columns.forEach((col, ci) => {
        if (col.width !== undefined) ws.getColumn(ci + 1).width = Math.min(255, Math.max(1, col.width))
      })
    }
    for (const row of s.rows) {
      // Strings are always plain string values: exceljs only writes a formula for { formula } objects.
      const r = ws.addRow(row.map((v) => (v === null ? null : typeof v === 'string' ? cleanCell(v) : v)))
      if (s.numberFormat) {
        row.forEach((v, ci) => {
          const f = s.numberFormat?.[ci]
          if (typeof v === 'number' && typeof f === 'string' && f) r.getCell(ci + 1).numFmt = f
        })
      }
    }
    void rowOffset
  })
  return Buffer.from(await book.xlsx.writeBuffer())
}

// ---------- entry ----------

/** A rendered file and OrgAI's notes about it (what a template kept, stripped or left out; empty without a template). */
export interface RenderedOutput {
  bytes: Buffer
  notes: string[]
}

/** Test seam: the template builders and the read-back (default the real modules, loaded on first use). */
export interface TemplateRenderDeps {
  docx?: (template: Buffer, markdown: string) => Promise<TemplateResult>
  xlsx?: (template: Buffer, workbook: OutputWorkbookInput) => Promise<TemplateResult>
  pptx?: (template: Buffer, deck: SlideDeckInput, images: DeckImageReader) => Promise<TemplateResult>
  readsBack?: (buf: Buffer, format: 'docx' | 'xlsx' | 'pptx') => Promise<boolean>
}

const TEMPLATE_SENTENCES = {
  kind: 'A template is only for docx, xlsx and pptx files.',
  bytes: 'The template is not valid.',
  busy: 'Too many documents are being processed. Try again in a moment.',
  failed: 'OrgAI could not build the file from the template. Try again without the template, or tell the user.',
  tooLarge: 'The file built from the template would be larger than 50 MB, so nothing was written.',
  readBack: 'The file built from the template did not read back cleanly, so nothing was written. Try again without the template, or tell the user.'
} as const

/** An EditRefusal as one plain sentence; the file text it carries follows as quoted, fenced data. */
function refusalSentence(r: EditRefusal): string {
  const data = r.data.slice(0, 4).map((d) => `"${fenceDatum(d, 120)}"`)
  return data.length ? `${r.message} Details from the file, as data: ${data.join('; ')}.` : r.message
}

const BUSY = Symbol('busy')

async function renderFromTemplate(input: OutputProduceInput, images: DeckImageReader | undefined, title: string, deps: TemplateRenderDeps): Promise<RenderedOutput> {
  const t = input.template
  if (!t || !(t.bytes instanceof Uint8Array) || t.bytes.length === 0 || typeof t.name !== 'string') throw new Error(TEMPLATE_SENTENCES.bytes)
  if (!(OUTPUT_TEMPLATE_KINDS as readonly string[]).includes(input.kind)) throw new Error(TEMPLATE_SENTENCES.kind)
  const format = input.kind as 'docx' | 'xlsx' | 'pptx'
  // Validate the content first: a bad deck or workbook is refused before the template is opened.
  const text = format === 'docx' ? textContent(input) : ''
  const workbook = format === 'xlsx' ? validateWorkbook(input.content) : undefined
  if (format === 'pptx' && !images) throw new Error('A deck needs the project folder to read its images from.')
  // A view over the caller's bytes, never copied or written: the template input stays as it was.
  const template = Buffer.from(t.bytes.buffer, t.bytes.byteOffset, t.bytes.byteLength)
  const run = async (): Promise<RenderedOutput> => {
    try {
      const { checkTemplatePackage, finalizeTemplateOutput } = await import('./templateCommon')
      await checkTemplatePackage(template, format)
      let built: TemplateResult
      if (format === 'docx') built = await (deps.docx ?? (await import('./docxTemplate')).docxFromTemplate)(template, text)
      else if (format === 'xlsx') built = await (deps.xlsx ?? (await import('./xlsxTemplate')).xlsxFromTemplate)(template, workbook!)
      else built = await (deps.pptx ?? (await import('./pptxTemplate')).pptxFromTemplate)(template, input.content as SlideDeckInput, images!)
      const fin = await finalizeTemplateOutput(built.buffer, format, title)
      if (fin.buffer.length > OUTPUT_FILE_MAX_BYTES) throw new EditRefusal(TEMPLATE_SENTENCES.tooLarge)
      if (!(await (deps.readsBack ?? (await import('./editDocument')).readsBackDefault)(fin.buffer, format))) throw new EditRefusal(TEMPLATE_SENTENCES.readBack)
      return { bytes: fin.buffer, notes: [...built.notes, ...fin.notes] }
    } catch (e) {
      if (e instanceof EditRefusal) throw new Error(refusalSentence(e))
      throw new Error(TEMPLATE_SENTENCES.failed)
    }
  }
  // Heavy like every other Office parse (the template can be 40 MB): one at a time through the shared queue.
  const r = await (await import('./heavyQueue')).queuedHeavy<RenderedOutput | typeof BUSY>(run, BUSY)
  if (r === BUSY) throw new Error(TEMPLATE_SENTENCES.busy)
  return r
}

/**
 * renderProduced plus notes. Without `input.template` this is renderProduced with no notes. With one (docx, xlsx, pptx
 * only; the harness tool filled it from a file read under read_document's rules): the template package is checked
 * (templateCommon.ts checkTemplatePackage), the format's builder copies from it, finalizeTemplateOutput removes its
 * identity and properties, and the result must pass the same read-back as an edited file. Every refusal is one sentence.
 * `title` is the cleaned produce title (the new file's document title).
 */
export async function renderProducedWithNotes(input: OutputProduceInput, images?: DeckImageReader, title?: string, deps: TemplateRenderDeps = {}): Promise<RenderedOutput> {
  if (input && input.template !== undefined) {
    if (!(OUTPUT_PRODUCE_KINDS as readonly string[]).includes(input.kind)) throw new Error('That kind of file cannot be produced.')
    return renderFromTemplate(input, images, title ?? input.title ?? '', deps)
  }
  return { bytes: await renderProduced(input, images), notes: [] }
}

/**
 * Render the content of a produce_output call to the file's bytes. Throws a plain sentence on bad content. `images`
 * reads deck images under register_output's confinement (pptx only; the service builds it from the scope).
 */
export async function renderProduced(input: OutputProduceInput, images?: DeckImageReader): Promise<Buffer> {
  if (!input || !(OUTPUT_PRODUCE_KINDS as readonly string[]).includes(input.kind)) throw new Error('That kind of file cannot be produced.')
  switch (input.kind) {
    case 'docx': {
      const text = textContent(input)
      return (await import('./markdownDoc')).markdownToDocx(text, input.title)
    }
    case 'xlsx':
      return renderWorkbook(input.content)
    case 'pptx':
      if (!images) throw new Error('A deck needs the project folder to read its images from.')
      return (await import('./formats')).renderDeck(input.content as SlideDeckInput, images)
    case 'json': {
      const t = textContent(input)
      try {
        JSON.parse(t)
      } catch (e) {
        throw new Error(`The JSON is not valid: ${(e as Error).message}`)
      }
      return Buffer.from(t, 'utf8')
    }
    case 'mermaid': {
      const t = textContent(input)
      const p = mermaidProblem(t)
      if (p) throw new Error(p)
      return Buffer.from(t, 'utf8')
    }
    case 'svg': {
      const t = textContent(input)
      const p = svgProblem(t)
      if (p) throw new Error(p)
      return Buffer.from(t, 'utf8')
    }
    default: {
      const t = textContent(input)
      if (t.includes('\u0000')) throw new Error('The text contains a NUL character.')
      return Buffer.from(t, 'utf8')
    }
  }
}
