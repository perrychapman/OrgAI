/**
 * edit_document, .docx half: `editDocx(buffer, operations)` applies replace_text, append_markdown and
 * insert_markdown_after_heading in order to an in-memory copy and returns the new package, or throws EditRefusal and
 * nothing is written. Called only by editDocument.ts, after zipGuard, the main content-type check and the macro and
 * encryption checks.
 *
 * Approach. The package is opened with jszip and only the parts an operation needs are read (capped at
 * DOCX_PREVIEW_MAX_XML_BYTES each, DOCX_PREVIEW_MAX_XML_BYTES + DOCX_XML_ALLOWANCE together, by the central directory's
 * declared size). The main part is found through `_rels/.rels` (the officeDocument relationship), never by assuming
 * `word/document.xml`. Every part that is read is first validated by OrgAI's own tokenizer (xmlLite.parseXml: no DOCTYPE,
 * no entities, depth and element caps); a small offset scanner then runs over the validated text only to learn where
 * elements start and end. document.xml is NEVER re-serialised: an edit is a splice of a few spans of the original string
 * (one `w:t` element, or the place before the final `w:sectPr`, or after one paragraph), so everything else in the part
 * stays byte for byte. Parts no operation changes are written back as the same decompressed bytes in the same order
 * (jszip re-uses the compressed bytes when the method matches). Everything written is escaped; every changed part is
 * parsed again with xmlLite before the package is generated.
 *
 * replace_text. Exact, case-sensitive match on the concatenated text of ONE paragraph (never across paragraphs) of the
 * main body: body paragraphs, table cells and text boxes (the `mc:Fallback` copy of a text box is left alone). The text
 * of a paragraph is its `w:t` text, `w:tab` as a tab and `w:br` / `w:cr` as a line break; anything else (pictures,
 * symbols, field codes AND field results, equations, `w:fldSimple`, unknown elements) is an opaque character no `find`
 * can match across. Deleted text (`w:delText`) and `w:instrText` are not text. The replacement goes into the first
 * affected run, so it keeps that run's properties; the other affected runs only lose the matched characters. A match
 * that overlaps a tracked change (`w:ins`, `w:del`, moves), a comment range or a content control (`w:sdt`), or that spans
 * an element it cannot rewrite faithfully, REFUSES the whole operation (a paragraph that merely contains such things
 * elsewhere is fine). Not covered (left untouched, said in `notes`): headers, footers, footnotes, endnotes, comments,
 * document properties. A run left with no text keeps its `w:rPr` (valid, invisible). Tab in `find` is allowed; `replace`
 * may hold tabs and line breaks (`w:tab`, `w:br`); other control characters refuse.
 *
 * append_markdown / insert_markdown_after_heading. The Markdown subset of markdownDoc.ts (`parseMarkdown`) is written as
 * WordprocessingML here: heading styles `Heading1..6` (found by style name "heading N" or created in styles.xml, or the
 * part itself is created, when missing), runs with bold / italic / strike / monospace (code) / link colour, bullet and
 * numbered lists (an abstractNum and nums added to numbering.xml, creating the part, its content-type override and its
 * relationship when missing; each numbered list gets its own `w:num` with a start override), tables (grid borders, header
 * row repeated), fenced code (shaded monospace paragraphs), rules (paragraph bottom border), page breaks and external
 * hyperlinks (relationship with TargetMode="External", http / https / mailto only; anything else stays plain text).
 * append goes before the body's last `w:sectPr` (a paragraph is added before a new table that would touch an existing
 * one); insert goes right after the chosen heading paragraph (pStyle Heading1-9, outlineLvl, or a style named
 * "heading N" through its basedOn chain), only for headings in the body or its tables (not content controls or text boxes).
 *
 * Limits. Refused for the whole document: altChunk (embedded documents), a main part that is not UTF-8, strict OOXML, a
 * main part whose WordprocessingML namespace has no prefix (only for the Markdown operations), XML nested deeper than
 * xmlLite allows, a result larger than the preview cap. Table-heavy or generated documents with unusual structure may
 * refuse more matches than Word itself would. Real Word documents and Word opening the result were not available to the
 * author: the output is checked by tests through OrgAI's own readers (mammoth through previewDocxBuffer, readDocument).
 */
import JSZip from 'jszip'
import { EDIT_DOCUMENT_MARKDOWN_MAX_BYTES, EDIT_DOCUMENT_REPLACEMENTS_MAX, EDIT_DOCUMENT_TEXT_MAX_CHARS } from '@shared/types'
import { EditRefusal, opLabel, type DocxEditOperation, type EditResult } from './editCommon'
import { parseMarkdown, type MdBlock, type Run } from './markdownDoc'
import { DOCX_PREVIEW_MAX_XML_BYTES, DOCX_XML_ALLOWANCE } from './preview'
import { decodeXmlText, parseXml, XmlLiteError, type XmlEl } from './xmlLite'
import { zipEntrySize } from './zipGuard'

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const STYLES_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml'
const NUMBERING_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml'
const RELS_CT = 'application/vnd.openxmlformats-package.relationships+xml'
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

const DIGITAL_SIGNATURE_ORIGIN = 'http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin'
const TOO_LARGE ='This document is too large for OrgAI to edit safely; nothing was changed.'
const NOT_WORD = 'This file is not laid out like a Word document OrgAI can edit; nothing was changed.'
const NOT_UTF8 = 'A part of this document is not UTF-8 text, so OrgAI cannot edit it safely; nothing was changed.'
const NO_PREFIX = 'This document writes its Word elements without a namespace prefix, which OrgAI does not extend; nothing was changed.'
const GREW_TOO_LARGE = 'The edited document would be too large for OrgAI to read back (over 3 MB of text in a part); nothing was changed.'
const HEADING_LIST_MAX = 20

const CAP = DOCX_PREVIEW_MAX_XML_BYTES
const TOTAL_CAP = DOCX_PREVIEW_MAX_XML_BYTES + DOCX_XML_ALLOWANCE

// ---------------------------------------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------------------------------------

// eslint-disable-next-line no-control-regex
const XML_BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g
// eslint-disable-next-line no-control-regex
const CONTROL_NO_NL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f￾￿]/
// eslint-disable-next-line no-control-regex
const CONTROL_NL_OK = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f￾￿]/

const esc = (s: string): string => s.replace(XML_BAD, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escAttr = (s: string): string => esc(s).replace(/"/g, '&quot;')

// ---------------------------------------------------------------------------------------------------------------------
// Offset scanner: runs only over text that parseXml already accepted
// ---------------------------------------------------------------------------------------------------------------------

interface Node {
  name: string
  prefix: string
  /** Offset of `<`. */
  start: number
  /** Offset just after the start tag's `>`. */
  openEnd: number
  /** Offset of the end tag's `<` (openEnd when the element has no content). */
  closeStart: number
  /** Offset just after the element. */
  end: number
  selfClose: boolean
  parent: Node | null
  kids: Node[]
}

function scanXml(text: string): Node {
  const n = text.length
  const stack: Node[] = []
  let root: Node | null = null
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const broken = (): never => {
    throw new EditRefusal('A part of this document could not be read as XML; nothing was changed.')
  }
  while (i < n) {
    const lt = text.indexOf('<', i)
    if (lt < 0) break
    if (text.startsWith('<!--', lt)) {
      const e = text.indexOf('-->', lt + 4)
      if (e < 0) broken()
      i = e + 3
      continue
    }
    if (text.startsWith('<![CDATA[', lt)) {
      const e = text.indexOf(']]>', lt + 9)
      if (e < 0) broken()
      i = e + 3
      continue
    }
    if (text.startsWith('<?', lt)) {
      const e = text.indexOf('?>', lt + 2)
      if (e < 0) broken()
      i = e + 2
      continue
    }
    if (text.charCodeAt(lt + 1) === 47) {
      const gt = text.indexOf('>', lt)
      const top = stack.pop()
      if (gt < 0 || !top) return broken()
      top.closeStart = lt
      top.end = gt + 1
      i = gt + 1
      continue
    }
    let j = lt + 1
    while (j < n) {
      const c = text.charCodeAt(j)
      if (c <= 32 || c === 47 || c === 62) break
      j++
    }
    const full = text.slice(lt + 1, j)
    let q = 0
    while (j < n) {
      const c = text.charCodeAt(j)
      if (q) {
        if (c === q) q = 0
      } else if (c === 34 || c === 39) q = c
      else if (c === 62) break
      j++
    }
    if (j >= n) broken()
    const colon = full.indexOf(':')
    const selfClose = text.charCodeAt(j - 1) === 47
    const node: Node = {
      name: colon < 0 ? full : full.slice(colon + 1),
      prefix: colon < 0 ? '' : full.slice(0, colon),
      start: lt,
      openEnd: j + 1,
      closeStart: j + 1,
      end: j + 1,
      selfClose,
      parent: stack.length ? stack[stack.length - 1] : null,
      kids: []
    }
    if (node.parent) node.parent.kids.push(node)
    else if (!root) root = node
    else broken()
    if (!selfClose) stack.push(node)
    i = j + 1
  }
  if (!root || stack.length) return broken()
  return root
}

/** Value of the attribute whose local name is `local` (any prefix) of a scanned element, decoded; undefined when absent. */
function attrOf(text: string, node: Node, local: string): string | undefined {
  const tag = text.slice(node.start, node.openEnd)
  const re = /([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  re.lastIndex = (node.prefix ? node.prefix.length + 1 : 0) + node.name.length + 1
  for (let m = re.exec(tag); m; m = re.exec(tag)) {
    if (m[1] === local || m[1].endsWith(`:${local}`)) return decodeXmlText(m[2] ?? m[3] ?? '')
  }
  return undefined
}

/** Character data of the content of [from, to): text, CDATA; comments skipped. */
function charData(text: string, from: number, to: number): string {
  let out = ''
  let i = from
  while (i < to) {
    const lt = text.indexOf('<', i)
    if (lt < 0 || lt >= to) {
      out += decodeXmlText(text.slice(i, to))
      break
    }
    if (lt > i) out += decodeXmlText(text.slice(i, lt))
    if (text.startsWith('<![CDATA[', lt)) {
      const e = text.indexOf(']]>', lt)
      out += text.slice(lt + 9, e)
      i = e + 3
    } else if (text.startsWith('<!--', lt)) {
      i = text.indexOf('-->', lt) + 3
    } else {
      throw new EditRefusal('A text element of this document holds other elements, so OrgAI cannot edit it safely; nothing was changed.')
    }
  }
  return out
}

/** Make `<x .../>` into `<x ...></x>`; other text unchanged. */
function expandRoot(text: string): string {
  const root = scanXml(text)
  if (!root.selfClose) return text
  const qn = root.prefix ? `${root.prefix}:${root.name}` : root.name
  const open = text.slice(root.start, root.openEnd - 2).replace(/\s+$/, '')
  return `${text.slice(0, root.start)}${open}></${qn}>${text.slice(root.end)}`
}

/** Insert `xml` as the last child of the root element. */
function appendToRoot(text: string, xml: string): string {
  const expanded = expandRoot(text)
  const root = scanXml(expanded)
  return expanded.slice(0, root.closeStart) + xml + expanded.slice(root.closeStart)
}

// ---------------------------------------------------------------------------------------------------------------------
// Package
// ---------------------------------------------------------------------------------------------------------------------

interface Rel {
  id: string
  type: string
  target: string
  external: boolean
}

function relsOf(part: string): string {
  const i = part.lastIndexOf('/')
  return i < 0 ? `_rels/${part}.rels` : `${part.slice(0, i)}/_rels/${part.slice(i + 1)}.rels`
}

function dirOf(part: string): string {
  const i = part.lastIndexOf('/')
  return i < 0 ? '' : part.slice(0, i + 1)
}

/** Resolve a relationship target against the folder of its source part; null for anything leaving the package. */
function resolveTarget(baseDir: string, target: string): string | null {
  if (!target || /[\u0000-\u001f\\]/.test(target) || target.includes('?') || target.includes('#')) return null
  const raw = target.startsWith('/') ? target.slice(1) : baseDir + target
  const out: string[] = []
  for (const seg of raw.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (!out.length) return null
      out.pop()
      continue
    }
    out.push(seg)
  }
  return out.length ? out.join('/') : null
}

function relativeTarget(fromDir: string, part: string): string {
  return part.startsWith(fromDir) ? part.slice(fromDir.length) : `/${part}`
}

function attrBy(el: XmlEl, local: string): string | undefined {
  if (local in el.attrs) return el.attrs[local]
  for (const k of Object.keys(el.attrs)) if (k.endsWith(`:${local}`)) return el.attrs[k]
  return undefined
}

function parseRels(xml: string): Rel[] {
  const root = parseXml(xml)
  if (root.name !== 'Relationships') throw new EditRefusal(NOT_WORD)
  const out: Rel[] = []
  for (const c of root.children) {
    if (c.name !== 'Relationship') continue
    out.push({ id: c.attrs.Id ?? '', type: c.attrs.Type ?? '', target: c.attrs.Target ?? '', external: (c.attrs.TargetMode ?? '').toLowerCase() === 'external' })
  }
  return out
}

class Pkg {
  readonly zip: JSZip
  private readonly texts = new Map<string, string>()
  private readonly changed = new Set<string>()
  private readBytes = 0
  constructor(
    zip: JSZip,
    private readonly buf: Buffer
  ) {
    this.zip = zip
  }

  has(name: string): boolean {
    return this.texts.has(name) || this.zip.file(name) !== null
  }

  /** The part as text, capped; null when the package has no such entry. */
  async read(name: string): Promise<string | null> {
    const cached = this.texts.get(name)
    if (cached !== undefined) return cached
    const f = this.zip.file(name)
    if (!f) return null
    const declared = zipEntrySize(this.buf, name)
    if (declared === null || declared > CAP) throw new EditRefusal(TOO_LARGE)
    this.readBytes += declared
    if (this.readBytes > TOTAL_CAP) throw new EditRefusal(TOO_LARGE)
    const bytes = await f.async('nodebuffer')
    if (bytes.length > CAP) throw new EditRefusal(TOO_LARGE)
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    } catch {
      throw new EditRefusal(NOT_UTF8)
    }
    const enc = /^﻿?<\?xml[^>]*?encoding\s*=\s*["']([^"']+)["']/i.exec(text.slice(0, 200))
    if (enc && !/^utf-?8$/i.test(enc[1])) throw new EditRefusal(NOT_UTF8)
    this.texts.set(name, text)
    return text
  }

  set(name: string, text: string): void {
    this.texts.set(name, text)
    this.changed.add(name)
  }

  changedNames(): string[] {
    return [...this.changed]
  }

  /** The text of a changed part. */
  get(name: string): string {
    return this.texts.get(name) ?? ''
  }

  /** Write the changed parts into the zip (same entry position for existing parts) and generate the package. */
  async generate(): Promise<Buffer> {
    for (const name of this.changed) {
      const old = this.zip.files[name]
      const data = Buffer.from(this.texts.get(name) ?? '', 'utf8')
      this.zip.file(name, data, old ? { binary: true, date: old.date, createFolders: false } : { binary: true, createFolders: false })
    }
    return this.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Paragraph model (replace_text and heading lookup)
// ---------------------------------------------------------------------------------------------------------------------

const F_TRACKED = 1
const F_CONTROL = 2
const F_COMMENT = 4

interface Seg {
  start: number
  end: number
  kind: 't' | 'tab' | 'br' | 'opaque'
  elStart: number
  elEnd: number
  text: string
  flags: number
}

interface Blocker {
  pos: number
  kind: 'tracked' | 'comment' | 'control' | 'field'
}

interface Para {
  node: Node
  text: string
  segs: Seg[]
  blockers: Blocker[]
  /** In the body or a table cell chain only (not a content control, text box or the like). */
  block: boolean
}

const OPAQUE = '￼'
const IGNORABLE = new Set(['pPr', 'bookmarkStart', 'bookmarkEnd', 'proofErr', 'permStart', 'permEnd', 'customXmlPr', 'smartTagPr', 'sdtPr', 'sdtEndPr', 'rPr'])
const TRANSPARENT = new Set(['hyperlink', 'smartTag', 'customXml', 'bdo', 'dir'])
const BLOCK_CHAIN = new Set(['body', 'tbl', 'tr', 'tc'])

function collectParagraphs(text: string, body: Node, wp: string): Para[] {
  const out: Para[] = []
  let fieldDepth = 0
  const open = new Set<string>()
  const isW = (n: Node, name: string): boolean => n.prefix === wp && n.name === name

  const commentId = (n: Node): string => attrOf(text, n, 'id') ?? ''

  const paragraph = (p: Node, control: boolean, block: boolean, nested: boolean): void => {
    const savedDepth = fieldDepth
    if (nested) fieldDepth = 0
    const para: Para = { node: p, text: '', segs: [], blockers: [], block }
    let len = 0
    const add = (kind: Seg['kind'], el: Node, s: string, flags: number): void => {
      para.segs.push({ start: len, end: len + s.length, kind, elStart: el.start, elEnd: el.end, text: s, flags: flags | (open.size ? F_COMMENT : 0) })
      len += s.length
      para.text += s
    }
    const run = (r: Node, flags: number): void => {
      for (const c of r.kids) {
        if (c.prefix !== wp) {
          if (fieldDepth === 0) add('opaque', c, OPAQUE, flags)
          continue
        }
        switch (c.name) {
          case 'rPr':
          case 'delText':
          case 'instrText':
          case 'lastRenderedPageBreak':
            break
          case 't': {
            if (fieldDepth > 0) break
            const s = charData(text, c.openEnd, c.closeStart)
            if (s) add('t', c, s, flags)
            break
          }
          case 'tab':
            if (fieldDepth === 0) add('tab', c, '\t', flags)
            break
          case 'br':
          case 'cr':
            if (fieldDepth === 0) add('br', c, '\n', flags)
            break
          case 'fldChar': {
            const type = attrOf(text, c, 'fldCharType')
            if (type === 'begin') {
              if (fieldDepth === 0) add('opaque', c, OPAQUE, flags)
              fieldDepth++
            } else if (type === 'end') {
              fieldDepth = Math.max(0, fieldDepth - 1)
              if (fieldDepth === 0) add('opaque', c, OPAQUE, flags)
            }
            break
          }
          default:
            if (fieldDepth === 0) add('opaque', c, OPAQUE, flags)
        }
      }
    }
    const inline = (parent: Node, flags: number): void => {
      for (const k of parent.kids) {
        if (k.prefix !== wp) {
          if (fieldDepth === 0) add('opaque', k, OPAQUE, flags)
          continue
        }
        if (IGNORABLE.has(k.name)) continue
        if (k.name === 'r') run(k, flags)
        else if (TRANSPARENT.has(k.name)) inline(k, flags)
        else if (k.name === 'ins' || k.name === 'moveTo') {
          para.blockers.push({ pos: k.start, kind: 'tracked' })
          inline(k, flags | F_TRACKED)
        } else if (k.name === 'del' || k.name === 'moveFrom' || /^move(From|To)Range(Start|End)$/.test(k.name)) {
          para.blockers.push({ pos: k.start, kind: 'tracked' })
        } else if (k.name === 'sdt') {
          para.blockers.push({ pos: k.start, kind: 'control' })
          for (const c of k.kids) if (isW(c, 'sdtContent')) inline(c, flags | F_CONTROL)
        } else if (k.name === 'fldSimple') {
          para.blockers.push({ pos: k.start, kind: 'field' })
          if (fieldDepth === 0) add('opaque', k, OPAQUE, flags)
        } else if (k.name === 'commentRangeStart') {
          open.add(commentId(k))
          para.blockers.push({ pos: k.start, kind: 'comment' })
        } else if (k.name === 'commentRangeEnd') {
          open.delete(commentId(k))
          para.blockers.push({ pos: k.start, kind: 'comment' })
        } else if (fieldDepth === 0) add('opaque', k, OPAQUE, flags)
      }
    }
    inline(p, control ? F_CONTROL : 0)
    if (para.segs.length) out.push(para)
    if (nested) fieldDepth = savedDepth
    // paragraphs inside this paragraph (text boxes), found through anything that is not a paragraph
    const stack = [...p.kids].reverse()
    while (stack.length) {
      const n = stack.pop() as Node
      if (n.prefix === 'mc' && n.name === 'Fallback') continue
      if (isW(n, 'p')) visit(n, control, false, true)
      else for (let k = n.kids.length - 1; k >= 0; k--) stack.push(n.kids[k])
    }
  }

  const visit = (n: Node, control: boolean, block: boolean, nested: boolean): void => {
    if (n.prefix === 'mc' && n.name === 'Fallback') return
    if (isW(n, 'p')) return paragraph(n, control, block, nested)
    if (isW(n, 'commentRangeStart')) open.add(commentId(n))
    else if (isW(n, 'commentRangeEnd')) open.delete(commentId(n))
    const nextControl = control || isW(n, 'sdt')
    const nextBlock = block && n.prefix === wp && BLOCK_CHAIN.has(n.name)
    for (const k of n.kids) visit(k, nextControl, nextBlock, nested)
  }

  visit(body, false, true, false)
  return out
}

// ---------------------------------------------------------------------------------------------------------------------
// The document and the session
// ---------------------------------------------------------------------------------------------------------------------

interface StyleInfo {
  name: string
  basedOn?: string
  outline?: number
}

function indexStyles(root: XmlEl): Map<string, StyleInfo> {
  const out = new Map<string, StyleInfo>()
  for (const s of root.children) {
    if (s.name !== 'style') continue
    const id = attrBy(s, 'styleId')
    if (!id) continue
    const nameEl = s.children.find((c) => c.name === 'name')
    const basedEl = s.children.find((c) => c.name === 'basedOn')
    const ppr = s.children.find((c) => c.name === 'pPr')
    const out0 = ppr?.children.find((c) => c.name === 'outlineLvl')
    const lvl = out0 ? Number(attrBy(out0, 'val')) : undefined
    out.set(id, { name: (nameEl ? attrBy(nameEl, 'val') : undefined) ?? '', basedOn: basedEl ? attrBy(basedEl, 'val') : undefined, outline: lvl !== undefined && Number.isInteger(lvl) ? lvl : undefined })
  }
  return out
}

function headingLevelOfStyle(styles: Map<string, StyleInfo>, id: string): number | null {
  let cur: string | undefined = id
  for (let hop = 0; cur && hop < 10; hop++) {
    const info = styles.get(cur)
    if (!info) {
      const m = /^heading([1-9])$/i.exec(cur)
      return m ? Number(m[1]) : null
    }
    const m = /^heading ([1-9])$/i.exec(info.name.trim())
    if (m) return Number(m[1])
    if (info.outline !== undefined && info.outline >= 0 && info.outline < 9) return info.outline + 1
    cur = info.basedOn
  }
  return null
}

interface Doc {
  name: string
  /** WordprocessingML prefix as written ('' when it is the default namespace). */
  prefix: string
  /** Prefix bound to the relationships namespace at the root, or null. */
  relPrefix: string | null
  rels: Rel[]
}

class Session {
  readonly pkg: Pkg
  main = ''
  doc: Doc
  // lazily loaded helpers, flushed once at the end
  private relsPart: { name: string; text: string; exists: boolean; ids: Set<string>; pending: string[]; next: number } | null = null
  private linkIds = new Map<string, string>()
  private stylesState: { name: string; text: string; created: boolean; prefix: string; index: Map<string, StyleInfo>; pending: string[]; ids: Map<number, string> } | null = null
  private numberingState: {
    name: string
    text: string
    created: boolean
    prefix: string
    nextAbstract: number
    nextNum: number
    abstracts: string[]
    nums: string[]
    bullet?: number
    ordered?: number
  } | null = null
  readonly notes: string[] = []
  private usedReplace = false
  private stylesIndexForHeadings: Map<string, StyleInfo> | null = null

  constructor(pkg: Pkg, doc: Doc) {
    this.pkg = pkg
    this.doc = doc
  }

  noteReplaceScope(): void {
    if (this.usedReplace) return
    this.usedReplace = true
    this.notes.push('replace_text changes the document body, its tables and its text boxes. Headers, footers, footnotes, endnotes and comments were not changed.')
  }

  // ---- relationships of the main part ----

  private async relsInfo(): Promise<NonNullable<Session['relsPart']>> {
    if (this.relsPart) return this.relsPart
    const name = relsOf(this.doc.name)
    const text = await this.pkg.read(name)
    const exists = text !== null
    const body = text ?? `${XML_HEAD}<Relationships xmlns="${PKG_REL_NS}"></Relationships>`
    const ids = new Set(this.doc.rels.map((r) => r.id))
    let next = 1
    for (const id of ids) {
      const m = /^rId(\d+)$/.exec(id)
      if (m) next = Math.max(next, Number(m[1]) + 1)
    }
    this.relsPart = { name, text: body, exists, ids, pending: [], next }
    return this.relsPart
  }

  async addRel(type: string, target: string, external: boolean): Promise<string> {
    const r = await this.relsInfo()
    let id = `rId${r.next++}`
    while (r.ids.has(id)) id = `rId${r.next++}`
    r.ids.add(id)
    r.pending.push(`<Relationship Id="${id}" Type="${escAttr(type)}" Target="${escAttr(target)}"${external ? ' TargetMode="External"' : ''}/>`)
    return id
  }

  /** The id of an external hyperlink relationship for this URL (one per URL per session). */
  async linkId(url: string): Promise<string> {
    const known = this.linkIds.get(url)
    if (known) return known
    const id = await this.addRel(`${R_NS}/hyperlink`, url, true)
    this.linkIds.set(url, id)
    return id
  }

  // ---- styles ----

  private async stylesInfo(): Promise<NonNullable<Session['stylesState']>> {
    if (this.stylesState) return this.stylesState
    const rel = this.doc.rels.find((r) => r.type.endsWith('/styles') && !r.external)
    const part = rel ? resolveTarget(dirOf(this.doc.name), rel.target) : null
    const text = part ? await this.pkg.read(part) : null
    if (part && text !== null) {
      const root = parseXml(text)
      if (root.name !== 'styles') throw new EditRefusal(NOT_WORD)
      if (!root.prefix) throw new EditRefusal(NO_PREFIX)
      this.stylesState = { name: part, text, created: false, prefix: root.prefix, index: indexStyles(root), pending: [], ids: new Map() }
    } else {
      const name = this.freePartName('word/styles.xml')
      this.stylesState = {
        name,
        text: `${XML_HEAD}<w:styles xmlns:w="${W_NS}"></w:styles>`,
        created: true,
        prefix: 'w',
        index: new Map(),
        pending: [],
        ids: new Map()
      }
    }
    return this.stylesState
  }

  /** Style index for heading detection (read only; no part is created). */
  async headingStyles(): Promise<Map<string, StyleInfo>> {
    if (this.stylesIndexForHeadings) return this.stylesIndexForHeadings
    if (this.stylesState) return (this.stylesIndexForHeadings = this.stylesState.index)
    const rel = this.doc.rels.find((r) => r.type.endsWith('/styles') && !r.external)
    const part = rel ? resolveTarget(dirOf(this.doc.name), rel.target) : null
    const text = part ? await this.pkg.read(part) : null
    const index = text !== null ? indexStyles(parseXml(text)) : new Map<string, StyleInfo>()
    this.stylesIndexForHeadings = index
    return index
  }

  /** The style id to use for a heading of this level; adds a definition when the document has none. */
  async headingStyle(level: number): Promise<string> {
    const s = await this.stylesInfo()
    const known = s.ids.get(level)
    if (known) return known
    for (const [id, info] of s.index) {
      if (info.name.trim().toLowerCase() === `heading ${level}`) {
        s.ids.set(level, id)
        return id
      }
    }
    let id = `Heading${level}`
    if (s.index.has(id)) id = `OrgAIHeading${level}`
    const p = s.prefix
    const size = [32, 28, 26, 24, 22, 22][level - 1]
    const normal = s.index.has('Normal')
    s.pending.push(
      `<${p}:style ${p}:type="paragraph" ${p}:styleId="${id}"><${p}:name ${p}:val="heading ${level}"/>` +
        (normal ? `<${p}:basedOn ${p}:val="Normal"/><${p}:next ${p}:val="Normal"/>` : '') +
        `<${p}:uiPriority ${p}:val="9"/><${p}:qFormat/><${p}:pPr><${p}:keepNext/><${p}:keepLines/><${p}:spacing ${p}:before="240" ${p}:after="80"/>` +
        `<${p}:outlineLvl ${p}:val="${level - 1}"/></${p}:pPr><${p}:rPr><${p}:b/><${p}:bCs/><${p}:sz ${p}:val="${size}"/><${p}:szCs ${p}:val="${size}"/></${p}:rPr></${p}:style>`
    )
    s.index.set(id, { name: `heading ${level}`, outline: level - 1 })
    s.ids.set(level, id)
    this.notes.push(`Added the style "heading ${level}" (${id}), which the document did not have.`)
    return id
  }

  // ---- numbering ----

  private async numberingInfo(): Promise<NonNullable<Session['numberingState']>> {
    if (this.numberingState) return this.numberingState
    const rel = this.doc.rels.find((r) => r.type.endsWith('/numbering') && !r.external)
    const part = rel ? resolveTarget(dirOf(this.doc.name), rel.target) : null
    const text = part ? await this.pkg.read(part) : null
    if (part && text !== null) {
      const root = parseXml(text)
      if (root.name !== 'numbering') throw new EditRefusal(NOT_WORD)
      if (!root.prefix) throw new EditRefusal(NO_PREFIX)
      let nextAbstract = 0
      let nextNum = 1
      for (const c of root.children) {
        if (c.name === 'abstractNum') nextAbstract = Math.max(nextAbstract, (Number(attrBy(c, 'abstractNumId')) || 0) + 1)
        else if (c.name === 'num') nextNum = Math.max(nextNum, (Number(attrBy(c, 'numId')) || 0) + 1)
      }
      this.numberingState = { name: part, text, created: false, prefix: root.prefix, nextAbstract, nextNum, abstracts: [], nums: [] }
    } else {
      this.numberingState = {
        name: this.freePartName('word/numbering.xml'),
        text: `${XML_HEAD}<w:numbering xmlns:w="${W_NS}"></w:numbering>`,
        created: true,
        prefix: 'w',
        nextAbstract: 0,
        nextNum: 1,
        abstracts: [],
        nums: []
      }
    }
    return this.numberingState
  }

  private abstractXml(p: string, id: number, ordered: boolean): string {
    const lvl = (ilvl: number, fmt: string, text: string, left: number): string =>
      `<${p}:lvl ${p}:ilvl="${ilvl}"><${p}:start ${p}:val="1"/><${p}:numFmt ${p}:val="${fmt}"/><${p}:lvlText ${p}:val="${text}"/><${p}:lvlJc ${p}:val="left"/>` +
      `<${p}:pPr><${p}:ind ${p}:left="${left}" ${p}:hanging="360"/></${p}:pPr></${p}:lvl>`
    return (
      `<${p}:abstractNum ${p}:abstractNumId="${id}"><${p}:multiLevelType ${p}:val="hybridMultilevel"/>` +
      (ordered ? lvl(0, 'decimal', '%1.', 720) + lvl(1, 'lowerLetter', '%2.', 1440) : lvl(0, 'bullet', '•', 720) + lvl(1, 'bullet', '◦', 1440)) +
      `</${p}:abstractNum>`
    )
  }

  /** The numId of a bullet list (shared by every bullet list this call writes). */
  async bulletNum(): Promise<number> {
    const n = await this.numberingInfo()
    if (n.bullet !== undefined) return n.bullet
    const abs = n.nextAbstract++
    n.abstracts.push(this.abstractXml(n.prefix, abs, false))
    const num = n.nextNum++
    n.nums.push(`<${n.prefix}:num ${n.prefix}:numId="${num}"><${n.prefix}:abstractNumId ${n.prefix}:val="${abs}"/></${n.prefix}:num>`)
    n.bullet = num
    return num
  }

  /** A new numId for a numbered list that starts at 1 on the given level. */
  async orderedNum(ilvl: number): Promise<number> {
    const n = await this.numberingInfo()
    if (n.ordered === undefined) {
      n.ordered = n.nextAbstract++
      n.abstracts.push(this.abstractXml(n.prefix, n.ordered, true))
    }
    const p = n.prefix
    const num = n.nextNum++
    n.nums.push(
      `<${p}:num ${p}:numId="${num}"><${p}:abstractNumId ${p}:val="${n.ordered}"/><${p}:lvlOverride ${p}:ilvl="${ilvl}"><${p}:startOverride ${p}:val="1"/></${p}:lvlOverride></${p}:num>`
    )
    return num
  }

  private freePartName(wanted: string): string {
    if (!this.pkg.has(wanted)) return wanted
    for (let i = 1; i < 1000; i++) {
      const alt = wanted.replace(/(\.xml)$/, `${i}$1`)
      if (!this.pkg.has(alt)) return alt
    }
    throw new EditRefusal(NOT_WORD)
  }

  // ---- flush everything the Markdown operations asked for ----

  async flush(): Promise<void> {
    const overrides: Array<[string, string]> = []
    const n = this.numberingState
    if (n && (n.abstracts.length || n.nums.length)) {
      let text = expandRoot(n.text)
      if (n.abstracts.length) {
        const root = scanXml(text)
        const firstNum = root.kids.find((k) => k.name === 'num' && k.prefix === n.prefix) ?? root.kids.find((k) => k.name === 'numIdMacAtCleanup')
        const at = firstNum ? firstNum.start : root.closeStart
        text = text.slice(0, at) + n.abstracts.join('') + text.slice(at)
      }
      if (n.nums.length) {
        const root = scanXml(text)
        const cleanup = root.kids.find((k) => k.name === 'numIdMacAtCleanup')
        const at = cleanup ? cleanup.start : root.closeStart
        text = text.slice(0, at) + n.nums.join('') + text.slice(at)
      }
      this.pkg.set(n.name, text)
      if (n.created) {
        await this.addRel(`${R_NS}/numbering`, relativeTarget(dirOf(this.doc.name), n.name), false)
        overrides.push([n.name, NUMBERING_CT])
        this.notes.push('Added a numbering definition for the lists (the document had none).')
      }
    }
    const s = this.stylesState
    if (s && (s.pending.length || s.created)) {
      if (s.pending.length || s.created) this.pkg.set(s.name, appendToRoot(s.text, s.pending.join('')))
      if (s.created) {
        await this.addRel(`${R_NS}/styles`, relativeTarget(dirOf(this.doc.name), s.name), false)
        overrides.push([s.name, STYLES_CT])
      }
    }
    const r = this.relsPart
    if (r && r.pending.length) {
      this.pkg.set(r.name, appendToRoot(r.text, r.pending.join('')))
      if (!r.exists) overrides.push(['', RELS_CT])
    }
    if (overrides.length) await this.addContentTypes(overrides)
  }

  private async addContentTypes(items: Array<[string, string]>): Promise<void> {
    const text = await this.pkg.read('[Content_Types].xml')
    if (text === null) throw new EditRefusal(NOT_WORD)
    const root = parseXml(text)
    if (root.name !== 'Types') throw new EditRefusal(NOT_WORD)
    const p = root.prefix ? `${root.prefix}:` : ''
    let add = ''
    for (const [part, ct] of items) {
      if (part === '') {
        const has = root.children.some((c) => c.name === 'Default' && (c.attrs.Extension ?? '').toLowerCase() === 'rels')
        if (!has) add += `<${p}Default Extension="rels" ContentType="${RELS_CT}"/>`
      } else {
        const has = root.children.some((c) => c.name === 'Override' && (c.attrs.PartName ?? '').toLowerCase() === `/${part}`.toLowerCase())
        if (!has) add += `<${p}Override PartName="/${escAttr(part)}" ContentType="${ct}"/>`
      }
    }
    if (add) this.pkg.set('[Content_Types].xml', appendToRoot(text, add))
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Markdown -> WordprocessingML
// ---------------------------------------------------------------------------------------------------------------------

const SAFE_URL = /^(?:https?:\/\/|mailto:)[^\s\u0000-\u001f\u007f]{1,2000}$/i
const MONO = 'Consolas'

class Renderer {
  private readonly w: string
  constructor(
    private readonly s: Session,
    private readonly wp: string
  ) {
    this.w = `${wp}:`
  }

  private rPr(o: { code?: boolean; bold?: boolean; italic?: boolean; strike?: boolean; link?: boolean; size?: number }): string {
    const w = this.w
    let x = ''
    if (o.code) x += `<${w}rFonts ${w}ascii="${MONO}" ${w}hAnsi="${MONO}" ${w}cs="${MONO}"/>`
    if (o.bold) x += `<${w}b/>`
    if (o.italic) x += `<${w}i/>`
    if (o.strike) x += `<${w}strike/>`
    if (o.link) x += `<${w}color ${w}val="0563C1"/>`
    if (o.size) x += `<${w}sz ${w}val="${o.size}"/><${w}szCs ${w}val="${o.size}"/>`
    if (o.link) x += `<${w}u ${w}val="single"/>`
    if (o.code && !o.size) x += `<${w}shd ${w}val="clear" ${w}color="auto" ${w}fill="EEEEEE"/>`
    return x ? `<${w}rPr>${x}</${w}rPr>` : ''
  }

  private textRun(text: string, props: Parameters<Renderer['rPr']>[0]): string {
    const w = this.w
    let inner = ''
    text.split('\t').forEach((piece, i) => {
      if (i > 0) inner += `<${w}tab/>`
      if (piece) inner += `<${w}t xml:space="preserve">${esc(piece)}</${w}t>`
    })
    return inner ? `<${w}r>${this.rPr(props)}${inner}</${w}r>` : ''
  }

  private async runs(runs: Run[], extra: { bold?: boolean } = {}): Promise<string> {
    const w = this.w
    let out = ''
    for (const r of runs) {
      const props = { code: !!r.code, bold: !!r.bold || !!extra.bold, italic: !!r.italic, strike: !!r.strike }
      if (r.href && SAFE_URL.test(r.href)) {
        const id = await this.s.linkId(r.href)
        const rp = this.s.doc.relPrefix
        const decl = rp === null ? ` xmlns:orgai_r="${R_NS}"` : ''
        const attr = `${rp === null ? 'orgai_r' : rp}:id`
        const inner = this.textRun(r.text, { ...props, link: true })
        if (inner) out += `<${w}hyperlink ${attr}="${id}" ${w}history="1"${decl}>${inner}</${w}hyperlink>`
      } else out += this.textRun(r.text, props)
    }
    return out
  }

  private para(pPr: string, inner: string): string {
    const w = this.w
    return `<${w}p>${pPr ? `<${w}pPr>${pPr}</${w}pPr>` : ''}${inner}</${w}p>`
  }

  async blocks(blocks: MdBlock[]): Promise<string> {
    const w = this.w
    let out = ''
    for (const b of blocks) {
      switch (b.type) {
        case 'heading': {
          const id = await this.s.headingStyle(b.level)
          out += this.para(`<${w}pStyle ${w}val="${escAttr(id)}"/>`, await this.runs(b.runs))
          break
        }
        case 'paragraph':
          out += this.para('', await this.runs(b.runs))
          break
        case 'list': {
          const num = b.ordered ? await this.s.orderedNum(0) : await this.s.bulletNum()
          for (const it of b.items) {
            out += this.para(`<${w}numPr><${w}ilvl ${w}val="0"/><${w}numId ${w}val="${num}"/></${w}numPr>`, await this.runs(it.runs))
            if (it.children) {
              const cnum = it.children.ordered ? await this.s.orderedNum(1) : await this.s.bulletNum()
              for (const c of it.children.items) out += this.para(`<${w}numPr><${w}ilvl ${w}val="1"/><${w}numId ${w}val="${cnum}"/></${w}numPr>`, await this.runs(c))
            }
          }
          break
        }
        case 'table': {
          const cols = Math.max(1, b.align.length)
          const gridW = Math.max(1, Math.floor(9000 / cols))
          const border = (side: string): string => `<${w}${side} ${w}val="single" ${w}sz="4" ${w}space="0" ${w}color="808080"/>`
          let t =
            `<${w}tbl><${w}tblPr><${w}tblW ${w}w="5000" ${w}type="pct"/><${w}tblBorders>` +
            ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('') +
            `</${w}tblBorders></${w}tblPr><${w}tblGrid>${`<${w}gridCol ${w}w="${gridW}"/>`.repeat(cols)}</${w}tblGrid>`
          const cell = async (runs: Run[], i: number, head: boolean): Promise<string> => {
            const al = b.align[i]
            const jc = al === 'center' || al === 'right' ? `<${w}jc ${w}val="${al}"/>` : ''
            return (
              `<${w}tc><${w}tcPr><${w}tcW ${w}w="${gridW}" ${w}type="dxa"/>` +
              (head ? `<${w}shd ${w}val="clear" ${w}color="auto" ${w}fill="E7E6E6"/>` : '') +
              `</${w}tcPr>${this.para(jc, await this.runs(runs, { bold: head }))}</${w}tc>`
            )
          }
          let head = ''
          for (let i = 0; i < b.header.length; i++) head += await cell(b.header[i], i, true)
          t += `<${w}tr><${w}trPr><${w}tblHeader/></${w}trPr>${head}</${w}tr>`
          for (const row of b.rows) {
            let cells = ''
            for (let i = 0; i < row.length; i++) cells += await cell(row[i], i, false)
            t += `<${w}tr>${cells}</${w}tr>`
          }
          out += `${t}</${w}tbl>${this.para('', '')}`
          break
        }
        case 'code': {
          const lines = b.lines.length ? b.lines : ['']
          const pPr = `<${w}shd ${w}val="clear" ${w}color="auto" ${w}fill="F2F2F2"/><${w}spacing ${w}after="0"/>`
          for (const l of lines) out += this.para(pPr, this.textRun(l, { code: true, size: 20 }))
          out += this.para('', '')
          break
        }
        case 'rule':
          out += this.para(`<${w}pBdr><${w}bottom ${w}val="single" ${w}sz="6" ${w}space="1" ${w}color="999999"/></${w}pBdr>`, '')
          break
        case 'pageBreak':
          out += this.para('', `<${w}r><${w}br ${w}type="page"/></${w}r>`)
          break
      }
    }
    return out
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------------------------------------------------

type Tok = { k: 't'; s: string } | { k: 'tab' } | { k: 'br' }

function replacementTokens(replace: string): Tok[] {
  const out: Tok[] = []
  let cur = ''
  const flush = (): void => {
    if (cur) out.push({ k: 't', s: cur })
    cur = ''
  }
  for (let i = 0; i < replace.length; i++) {
    const c = replace[i]
    if (c === '\t') {
      flush()
      out.push({ k: 'tab' })
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && replace[i + 1] === '\n') i++
      flush()
      out.push({ k: 'br' })
    } else cur += c
  }
  flush()
  return out
}

function serializeTokens(toks: Tok[], wp: string): string {
  const w = wp ? `${wp}:` : ''
  let out = ''
  let cur = ''
  const flush = (): void => {
    if (cur) out += `<${w}t xml:space="preserve">${esc(cur)}</${w}t>`
    cur = ''
  }
  for (const t of toks) {
    if (t.k === 't') cur += t.s
    else {
      flush()
      out += t.k === 'tab' ? `<${w}tab/>` : `<${w}br/>`
    }
  }
  flush()
  return out
}

interface Edit {
  start: number
  end: number
  text: string
}

function applyEdits(text: string, edits: Edit[]): string {
  const sorted = [...edits].sort((a, b) => a.start - b.start)
  let out = ''
  let pos = 0
  for (const e of sorted) {
    if (e.start < pos) throw new EditRefusal('The edit would touch the same part of the document twice, so nothing was changed.')
    out += text.slice(pos, e.start) + e.text
    pos = e.end
  }
  return out + text.slice(pos)
}

interface Match {
  para: Para
  start: number
  end: number
}

class Editor {
  constructor(private readonly s: Session) {}

  private get wp(): string {
    return this.s.doc.prefix
  }

  private bodyOf(text: string): Node {
    const root = scanXml(text)
    const body = root.kids.find((k) => k.name === 'body' && k.prefix === this.wp)
    if (!body) throw new EditRefusal(NOT_WORD)
    return body
  }

  private refuse(i: number, op: string, sentence: string, data: string[] = []): EditRefusal {
    return new EditRefusal(`${opLabel(i, op)}: ${sentence}`, data)
  }

  // ---- replace_text ----

  replaceText(i: number, op: Extract<DocxEditOperation, { op: 'replace_text' }>): string {
    const name = 'replace_text'
    const { find, replace } = op
    if ((op as { slide?: unknown }).slide !== undefined) throw this.refuse(i, name, 'slide applies to presentations, not Word documents; nothing was changed.')
    if (typeof find !== 'string' || find.length < 1 || find.length > EDIT_DOCUMENT_TEXT_MAX_CHARS || CONTROL_NO_NL.test(find) || /[\n\r]/.test(find)) {
      throw this.refuse(i, name, `The text to find must be 1 to ${EDIT_DOCUMENT_TEXT_MAX_CHARS} characters with no control characters except tab; nothing was changed.`)
    }
    if (typeof replace !== 'string' || replace.length > EDIT_DOCUMENT_TEXT_MAX_CHARS || CONTROL_NL_OK.test(replace)) {
      throw this.refuse(i, name, `The replacement must be at most ${EDIT_DOCUMENT_TEXT_MAX_CHARS} characters with no control characters except tab and line breaks; nothing was changed.`)
    }
    if (op.expectCount !== undefined && !(Number.isInteger(op.expectCount) && op.expectCount >= 1)) {
      throw this.refuse(i, name, 'expectCount must be a whole number of at least 1; nothing was changed.')
    }
    const text = this.s.main
    const wp = this.wp
    const paras = collectParagraphs(text, this.bodyOf(text), wp)
    const matches: Match[] = []
    for (const para of paras) {
      if (para.text.length < find.length) continue
      for (let at = para.text.indexOf(find); at >= 0; at = para.text.indexOf(find, at + find.length)) {
        if (matches.length >= EDIT_DOCUMENT_REPLACEMENTS_MAX) {
          throw this.refuse(i, name, `The text to find appears more than ${EDIT_DOCUMENT_REPLACEMENTS_MAX} times, which is more than one operation may replace; nothing was changed.`)
        }
        matches.push({ para, start: at, end: at + find.length })
      }
    }
    if (!matches.length) throw this.refuse(i, name, 'The text to find was not found; nothing was changed.')
    if (op.expectCount !== undefined && op.expectCount !== matches.length) {
      throw this.refuse(i, name, `The text to find appears ${matches.length} time${matches.length === 1 ? '' : 's'}, not ${op.expectCount}; nothing was changed.`)
    }
    const toks = replacementTokens(replace)
    const edits: Edit[] = []
    let k = 0
    while (k < matches.length) {
      const para = matches[k].para
      const group: Match[] = []
      while (k < matches.length && matches[k].para === para) group.push(matches[k++])
      for (const m of group) this.checkMatch(i, name, m)
      this.paragraphEdits(para, group, toks, edits)
    }
    this.s.main = applyEdits(text, edits)
    this.s.noteReplaceScope()
    return `Replaced ${matches.length} match${matches.length === 1 ? '' : 'es'}.`
  }

  private checkMatch(i: number, name: string, m: Match): void {
    // segments are sorted and contiguous: binary search the first one ending after the match start
    const segs = m.para.segs
    let lo0 = 0
    let hi0 = segs.length
    while (lo0 < hi0) {
      const mid = (lo0 + hi0) >> 1
      if (segs[mid].end > m.start) hi0 = mid
      else lo0 = mid + 1
    }
    const hit: Seg[] = []
    for (let x = lo0; x < segs.length && segs[x].start < m.end; x++) hit.push(segs[x])
    const tail = '; nothing was changed.'
    for (const sg of hit) {
      if (sg.kind === 'opaque') throw this.refuse(i, name, `A match includes something that is not plain text (a picture, symbol, field or similar), so it was not replaced${tail}`)
      if (sg.flags & F_TRACKED) throw this.refuse(i, name, `A match is inside tracked changes (an insertion, deletion or move), so it was not replaced${tail}`)
      if (sg.flags & F_CONTROL) throw this.refuse(i, name, `A match is inside a content control, so it was not replaced${tail}`)
      if (sg.flags & F_COMMENT) throw this.refuse(i, name, `A match overlaps text a comment is attached to, so it was not replaced${tail}`)
    }
    if (hit.length > 1) {
      const lo = hit[0].elStart
      const hi = hit[hit.length - 1].elEnd
      const bl = m.para.blockers
      let b0 = 0
      let b1 = bl.length
      while (b0 < b1) {
        const mid = (b0 + b1) >> 1
        if (bl[mid].pos > lo) b1 = mid
        else b0 = mid + 1
      }
      for (let x = b0; x < bl.length && bl[x].pos < hi; x++) {
        const b = bl[x]
        const what = b.kind === 'tracked' ? 'tracked changes (an insertion, deletion or move)' : b.kind === 'comment' ? "a comment's range" : b.kind === 'control' ? 'a content control' : 'a field'
        throw this.refuse(i, name, `A match runs across ${what}, so it was not replaced${tail}`)
      }
    }
  }

  /** Edits for one paragraph's matches: the replacement goes where the first match starts; the rest of the match goes. */
  private paragraphEdits(para: Para, group: Match[], repl: Tok[], edits: Edit[]): void {
    let g = 0
    for (const seg of para.segs) {
      while (g < group.length && group[g].end <= seg.start) g++
      if (g >= group.length) break
      if (group[g].start >= seg.end) continue
      const toks: Tok[] = []
      const orig = (a: number, b: number): void => {
        if (b <= a) return
        if (seg.kind === 'tab') toks.push({ k: 'tab' })
        else toks.push({ k: 't', s: seg.text.slice(a - seg.start, b - seg.start) })
      }
      let cursor = seg.start
      for (let x = g; x < group.length && group[x].start < seg.end; x++) {
        const m = group[x]
        const ms = Math.max(m.start, seg.start)
        const me = Math.min(m.end, seg.end)
        orig(cursor, ms)
        if (m.start >= seg.start) toks.push(...repl)
        cursor = me
      }
      orig(cursor, seg.end)
      edits.push({ start: seg.elStart, end: seg.elEnd, text: serializeTokens(toks, this.wp) })
    }
  }

  // ---- Markdown ----

  private async markdownXml(i: number, name: string, markdown: unknown): Promise<{ xml: string; blocks: number }> {
    if (typeof markdown !== 'string') throw this.refuse(i, name, 'The Markdown must be text; nothing was changed.')
    if (Buffer.byteLength(markdown, 'utf8') > EDIT_DOCUMENT_MARKDOWN_MAX_BYTES) {
      throw this.refuse(i, name, `The Markdown is larger than ${EDIT_DOCUMENT_MARKDOWN_MAX_BYTES / 1024} KB; nothing was changed.`)
    }
    if (!this.wp) throw this.refuse(i, name, NO_PREFIX)
    const blocks = parseMarkdown(markdown)
    if (!blocks.length) throw this.refuse(i, name, 'The Markdown has no content to add; nothing was changed.')
    return { xml: await new Renderer(this.s, this.wp).blocks(blocks), blocks: blocks.length }
  }

  /** The body, expanded when it was written as `<w:body/>`. */
  private openBody(): Node {
    let text = this.s.main
    let body = this.bodyOf(text)
    if (body.selfClose) {
      const qn = `${body.prefix}:${body.name}`
      text = `${text.slice(0, body.start)}${text.slice(body.start, body.openEnd - 2).replace(/\s+$/, '')}></${qn}>${text.slice(body.end)}`
      this.s.main = text
      body = this.bodyOf(text)
    }
    return body
  }

  /** Put new blocks at `at`; a paragraph goes first when a new table would otherwise touch the table before it. */
  private splice(at: number, xml: string, prev: Node | undefined): void {
    const tbl = `<${this.wp}:tbl`
    const lead = prev && prev.prefix === this.wp && prev.name === 'tbl' && xml.startsWith(tbl) ? `<${this.wp}:p/>` : ''
    this.s.main = this.s.main.slice(0, at) + lead + xml + this.s.main.slice(at)
  }

  async appendMarkdown(i: number, op: Extract<DocxEditOperation, { op: 'append_markdown' }>): Promise<string> {
    const name = 'append_markdown'
    const { xml, blocks } = await this.markdownXml(i, name, op.markdown)
    const body = this.openBody()
    const sect = [...body.kids].reverse().find((k) => k.name === 'sectPr' && k.prefix === this.wp)
    const at = sect ? sect.start : body.closeStart
    const before = body.kids.filter((k) => k.end <= at)
    this.splice(at, xml, before[before.length - 1])
    return `Added ${blocks} block${blocks === 1 ? '' : 's'} at the end of the document.`
  }

  async insertAfterHeading(i: number, op: Extract<DocxEditOperation, { op: 'insert_markdown_after_heading' }>): Promise<string> {
    const name = 'insert_markdown_after_heading'
    const wanted = typeof op.heading === 'string' ? op.heading.trim() : ''
    if (!wanted || wanted.length > EDIT_DOCUMENT_TEXT_MAX_CHARS || CONTROL_NO_NL.test(wanted) || /[\n\r]/.test(wanted)) {
      throw this.refuse(i, name, `The heading must be 1 to ${EDIT_DOCUMENT_TEXT_MAX_CHARS} characters with no control characters except tab; nothing was changed.`)
    }
    if (op.occurrence !== undefined && !(Number.isInteger(op.occurrence) && op.occurrence >= 1)) {
      throw this.refuse(i, name, 'occurrence must be a whole number of at least 1; nothing was changed.')
    }
    const { xml, blocks } = await this.markdownXml(i, name, op.markdown)
    const body = this.openBody()
    const text = this.s.main
    const styles = await this.s.headingStyles()
    const headings: Array<{ para: Para; text: string }> = []
    for (const para of collectParagraphs(text, body, this.wp)) {
      if (!para.block) continue
      const ppr = para.node.kids.find((k) => k.prefix === this.wp && k.name === 'pPr')
      const lvlNode = ppr?.kids.find((k) => k.prefix === this.wp && k.name === 'outlineLvl')
      const styleNode = ppr?.kids.find((k) => k.prefix === this.wp && k.name === 'pStyle')
      let level: number | null = null
      if (lvlNode) {
        const v = Number(attrOf(text, lvlNode, 'val'))
        if (Number.isInteger(v) && v >= 0 && v < 9) level = v + 1
        else level = null
      } else if (styleNode) {
        const id = attrOf(text, styleNode, 'val')
        level = id ? headingLevelOfStyle(styles, id) : null
      }
      if (level === null) continue
      headings.push({ para, text: para.text.replace(/￼/g, '').replace(/\n/g, ' ').trim() })
    }
    const hits = headings.filter((h) => h.text === wanted)
    if (!hits.length) {
      throw this.refuse(
        i,
        name,
        headings.length ? 'No heading has that text; the document\'s headings are listed below; nothing was changed.' : 'The document has no headings to insert after; nothing was changed.',
        headings.slice(0, HEADING_LIST_MAX).map((h) => h.text.slice(0, 120))
      )
    }
    const occ = op.occurrence ?? 1
    if (op.occurrence === undefined && hits.length > 1) {
      throw this.refuse(i, name, `${hits.length} headings have that text; give occurrence (1 to ${hits.length}) to choose one; nothing was changed.`)
    }
    if (occ > hits.length) {
      throw this.refuse(i, name, `Only ${hits.length} heading${hits.length === 1 ? ' has' : 's have'} that text, so there is no occurrence ${occ}; nothing was changed.`)
    }
    const target = hits[occ - 1].para.node
    this.splice(target.end, xml, undefined)
    return `Added ${blocks} block${blocks === 1 ? '' : 's'} after the heading "${wanted.slice(0, 80)}"${hits.length > 1 ? ` (occurrence ${occ})` : ''}.`
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------------------------------------------------

async function openDocx(buf: Buffer): Promise<Session> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(buf, { checkCRC32: true })
  } catch {
    throw new EditRefusal('This document could not be opened as a Word package; nothing was changed.')
  }
  const pkg = new Pkg(zip, buf)
  const pkgRels = await pkg.read('_rels/.rels')
  if (pkgRels === null) throw new EditRefusal(NOT_WORD)
  const pkgRelList = parseRels(pkgRels)
  if (
    Object.keys(zip.files).some((n) => n.toLowerCase().startsWith('_xmlsignatures/')) ||
    pkgRelList.some((r) => r.type.toLowerCase() === DIGITAL_SIGNATURE_ORIGIN)
  ) {
    throw new EditRefusal('This document is digitally signed; editing it would break the signature. Ask the user to remove the signature or edit it in Word.')
  }
  const mainRel = pkgRelList.find((r) => r.type.endsWith('/officeDocument') && !r.external)
  const name = mainRel ? resolveTarget('', mainRel.target) : null
  if (!name) throw new EditRefusal(NOT_WORD)
  const main = await pkg.read(name)
  if (main === null) throw new EditRefusal(NOT_WORD)
  const root = parseXml(main)
  const nsAttr = root.prefix ? `xmlns:${root.prefix}` : 'xmlns'
  if (root.name !== 'document' || root.attrs[nsAttr] !== W_NS) throw new EditRefusal(NOT_WORD)
  let relPrefix: string | null = null
  for (const [k, v] of Object.entries(root.attrs)) if (v === R_NS && k.startsWith('xmlns:')) relPrefix = k.slice(6)
  const relsText = await pkg.read(relsOf(name))
  const rels = relsText === null ? [] : parseRels(relsText)
  const settingsRel = rels.find((r) => r.type.endsWith('/settings') && !r.external)
  const settingsPart = settingsRel ? resolveTarget(dirOf(name), settingsRel.target) : null
  const settingsText = settingsPart ? await pkg.read(settingsPart) : null
  if (settingsText !== null) {
    const track = parseXml(settingsText).children.find((c) => c.name === 'trackRevisions')
    const valKey = track ? Object.keys(track.attrs).find((k) => k === 'val' || k.endsWith(':val')) : undefined
    const val = track && valKey ? track.attrs[valKey].trim().toLowerCase() : ''
    if (track && !['false', '0', 'off'].includes(val)) {
      throw new EditRefusal(
        "Track changes is on in this document, and OrgAI's edits would not be tracked. Ask the user to accept the changes and turn tracking off, or to edit it in Word."
      )
    }
  }
  const alt = rels.some((r) => /\/aFChunk$/i.test(r.type))
  const scanned = scanXml(main)
  const stack = [scanned]
  let hasAlt = alt
  while (!hasAlt && stack.length) {
    const n = stack.pop() as Node
    if (n.name === 'altChunk') hasAlt = true
    for (const k of n.kids) stack.push(k)
  }
  if (hasAlt) throw new EditRefusal('This document embeds other documents (altChunk parts), which OrgAI cannot edit without losing them; nothing was changed.')
  const session = new Session(pkg, { name, prefix: root.prefix, relPrefix, rels })
  session.main = main
  return session
}

/** Validate every changed part with the safe tokenizer and check the sizes. */
function checkResult(pkg: Pkg): void {
  for (const name of pkg.changedNames()) {
    const text = pkg.get(name)
    if (Buffer.byteLength(text, 'utf8') > CAP) throw new EditRefusal(GREW_TOO_LARGE)
    try {
      parseXml(text)
    } catch (e) {
      if (e instanceof XmlLiteError) throw new EditRefusal('The edit would have produced a part OrgAI could not verify as safe XML, so nothing was changed.')
      throw e
    }
  }
}

export async function editDocx(buf: Buffer, ops: DocxEditOperation[]): Promise<EditResult> {
  if (!Array.isArray(ops) || !ops.length) throw new EditRefusal('There are no operations to apply; nothing was changed.')
  try {
    const session = await openDocx(buf)
    const editor = new Editor(session)
    const summary: string[] = []
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i]
      switch (op.op) {
        case 'replace_text':
          summary.push(editor.replaceText(i, op))
          break
        case 'append_markdown':
          summary.push(await editor.appendMarkdown(i, op))
          break
        case 'insert_markdown_after_heading':
          summary.push(await editor.insertAfterHeading(i, op))
          break
        default:
          throw new EditRefusal(`${opLabel(i, String((op as { op?: unknown }).op))}: This operation does not apply to Word documents; nothing was changed.`)
      }
    }
    session.pkg.set(session.doc.name, session.main)
    await session.flush()
    checkResult(session.pkg)
    return { buffer: await session.pkg.generate(), summary, notes: session.notes }
  } catch (e) {
    if (e instanceof XmlLiteError) throw new EditRefusal(`A part of this document could not be read safely (${e.message}); nothing was changed.`)
    throw e
  }
}
