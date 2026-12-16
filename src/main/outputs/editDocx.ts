/**
 * edit_document, .docx half: `editDocx(buffer, operations)` applies replace_text, set_paragraph_style, append_markdown and
 * insert_markdown_after_heading in order to an in-memory copy and returns the new package, or throws EditRefusal and
 * nothing is written. Called only by editDocument.ts, after zipGuard, the main content-type check and the macro and
 * encryption checks. docxTemplate.ts (produce_output with a template) builds on the same session, renderer and package
 * classes, which is why some internals are exported; they are not an API for anything else.
 *
 * Approach. The package is opened with jszip and only the parts an operation needs are read (capped at
 * DOCX_PREVIEW_MAX_XML_BYTES each, DOCX_PREVIEW_MAX_XML_BYTES + DOCX_XML_ALLOWANCE together, by the central directory's
 * declared size). The main part is found through `_rels/.rels` (the officeDocument relationship), never by assuming
 * `word/document.xml`. Every part that is read is first validated by OrgAI's own tokenizer (xmlLite.parseXml: no DOCTYPE,
 * no entities, depth and element caps); a small offset scanner then runs over the validated text only to learn where
 * elements start and end. document.xml is NEVER re-serialised: an edit is a splice of a few spans of the original string
 * (one `w:t` element, one `w:pStyle`, or the place before the final `w:sectPr`, or after one paragraph), so everything
 * else in the part stays byte for byte. Parts no operation changes are written back as the same decompressed bytes in the
 * same order (jszip re-uses the compressed bytes when the method matches; a main part that no operation changed is not
 * rewritten). Everything written is escaped; every changed part is parsed again with xmlLite before the package is generated.
 *
 * replace_text. Exact, case-sensitive match on the concatenated text of ONE paragraph (never across paragraphs). `scope`
 * 'all' (the default) searches the main body and also the headers, footers, footnotes and endnotes that the main part's
 * relationships name; 'body' only the main body. A part that cannot be read safely (not UTF-8, a DOCTYPE, too large, an
 * unexpected root) is skipped and named in the notes, never guessed at. Footnote and endnote separator, continuation
 * separator and continuation notice entries are not text. In every part the paragraphs are body paragraphs, table cells and
 * text boxes (the `mc:Fallback` copy of a text box is left alone). The text of a paragraph is its `w:t` text, `w:tab` as a
 * tab and `w:br` / `w:cr` as a line break; anything else (pictures, symbols, field codes AND field results, footnote
 * reference marks, equations, `w:fldSimple`, unknown elements) is an opaque character no `find` can match across. Deleted
 * text (`w:delText`) and `w:instrText` are not text. The replacement goes into the first affected run, so it keeps that
 * run's properties; the other affected runs only lose the matched characters. A match that overlaps a tracked change
 * (`w:ins`, `w:del`, moves), a comment range or a content control (`w:sdt`), or that spans an element it cannot rewrite
 * faithfully, REFUSES the whole operation (a paragraph that merely contains such things elsewhere is fine). expectCount
 * and the replacement cap count the matches of all searched parts together; the summary names the count per part kind
 * when a match is outside the body. Not covered (left untouched, said in `notes`): comments, document properties. A run
 * left with no text keeps its `w:rPr` (valid, invisible). Tab in `find` is allowed; `replace` may hold tabs and line breaks
 * (`w:tab`, `w:br`); other control characters refuse.
 *
 * set_paragraph_style. Gives an existing PARAGRAPH style (named by `w:name`, case-insensitive, or by styleId) to every
 * body paragraph (body, table cells; not content controls or text boxes) whose text contains `find`, or to one heading
 * paragraph (`heading` text, `occurrence`, found as insert_markdown_after_heading finds it). A style the document lacks
 * refuses with up to 30 of its paragraph style names as data. Only `w:pPr/w:pStyle` is spliced (pPr added when missing,
 * pStyle replaced when present, the rest of the paragraph properties and the runs untouched); direct formatting the
 * paragraph already has still applies on top of the new style.
 *
 * append_markdown / insert_markdown_after_heading. The Markdown subset of markdownDoc.ts (`parseMarkdown`) is written as
 * WordprocessingML here, in the document's own styles where it has them (docxStyles.ts holds the pure matching rules) and
 * with OrgAI's own definitions only as the fallback; the notes say which styles were used and which pieces fell back:
 * headings use the styles named "heading N" (found by name through any styleId, else added to styles.xml, creating the
 * part when missing); body paragraphs copy the paragraph style of the plain body paragraph just before the insertion point
 * (else the one after it, else a few before it; a heading, list, title, caption, quote, empty or numbered paragraph is not a
 * model; none found = no pStyle, the default paragraph style); list items use "List Paragraph" (else "List Bullet" /
 * "List Number") and an existing `w:num` whose abstractNum level 0 is a bullet, or a plain decimal "%1." / "%1)", that
 * nothing links to a paragraph or numbering style (the one the body uses most), a numbered list getting its own `w:num`
 * that points at that abstractNum with a start override of 1; only when none fits an abstractNum and nums are added to
 * numbering.xml (creating the part, its content-type override and its relationship when missing); tables use the table
 * style an existing table of the document uses, else a table style named "Table Grid", else grid borders and a shaded,
 * repeating header row; external hyperlinks (relationship with TargetMode="External", http / https / mailto only; anything
 * else stays plain text) use the "Hyperlink" character style, else a blue underline; fenced code uses a paragraph style
 * named "HTML Preformatted" / "Source Code" / "Code" and inline code a character style named "HTML Code" / "Source Code
 * Char" / "Code Char", else shaded monospace; rules (paragraph bottom border) and page breaks are always written as
 * before. append goes before the body's last `w:sectPr` (a paragraph is added before a new table that would touch an
 * existing one); insert goes right after the chosen heading paragraph (pStyle Heading1-9, outlineLvl, or a style named
 * "heading N" through its basedOn chain), only for headings in the body or its tables (not content controls or text boxes).
 * Direct formatting of the neighbouring paragraph (alignment, indents) is not copied, only its style.
 *
 * Limits. Refused for the whole document: altChunk (embedded documents), a main part that is not UTF-8, strict OOXML, a
 * main part whose WordprocessingML namespace has no prefix (only for set_paragraph_style and the Markdown operations),
 * XML nested deeper than xmlLite allows, a result larger than the preview cap. Table-heavy or generated documents with
 * unusual structure may refuse more matches than Word itself would. Real Word documents and Word opening the result were
 * not available to the author: the output is checked by tests through OrgAI's own readers (mammoth through
 * previewDocxBuffer, readDocument) on a fixture laid out like Word's.
 */
import JSZip from 'jszip'
import { EDIT_DOCUMENT_MARKDOWN_MAX_BYTES, EDIT_DOCUMENT_REPLACEMENTS_MAX, EDIT_DOCUMENT_TEXT_MAX_CHARS } from '@shared/types'
import { EditRefusal, opLabel, type DocxEditOperation, type EditResult } from './editCommon'
import {
  attrBy,
  findParagraphStyle,
  findStyleByNames,
  headingLevelOfStyle,
  indexStyles,
  isPlainBodyStyle,
  numIdUsage,
  paragraphStyleNames,
  pickListDefinition,
  readNumbering,
  type NumberingFacts,
  type StyleInfo
} from './docxStyles'
import { parseMarkdown, type MdBlock, type Run } from './markdownDoc'
import { DOCX_PREVIEW_MAX_XML_BYTES, DOCX_XML_ALLOWANCE } from './preview'
import { decodeXmlText, parseXml, XmlLiteError, type XmlEl } from './xmlLite'
import { zipEntrySize } from './zipGuard'

export const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
export const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const STYLES_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml'
const NUMBERING_CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml'
const RELS_CT = 'application/vnd.openxmlformats-package.relationships+xml'
export const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

const DIGITAL_SIGNATURE_ORIGIN = 'http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin'
const TOO_LARGE ='This document is too large for OrgAI to edit safely; nothing was changed.'
const NOT_WORD = 'This file is not laid out like a Word document OrgAI can edit; nothing was changed.'
const NOT_UTF8 = 'A part of this document is not UTF-8 text, so OrgAI cannot edit it safely; nothing was changed.'
const NO_PREFIX = 'This document writes its Word elements without a namespace prefix, which OrgAI does not extend; nothing was changed.'
const GREW_TOO_LARGE = 'The edited document would be too large for OrgAI to read back (over 3 MB of text in a part); nothing was changed.'
const HEADING_LIST_MAX = 20

export const CAP = DOCX_PREVIEW_MAX_XML_BYTES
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

export const esc = (s: string): string => s.replace(XML_BAD, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const escAttr = (s: string): string => esc(s).replace(/"/g, '&quot;')

// ---------------------------------------------------------------------------------------------------------------------
// Offset scanner: runs only over text that parseXml already accepted
// ---------------------------------------------------------------------------------------------------------------------

export interface Node {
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

export function scanXml(text: string): Node {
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
export function attrOf(text: string, node: Node, local: string): string | undefined {
  const tag = text.slice(node.start, node.openEnd)
  const re = /([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  re.lastIndex = (node.prefix ? node.prefix.length + 1 : 0) + node.name.length + 1
  for (let m = re.exec(tag); m; m = re.exec(tag)) {
    if (m[1] === local || m[1].endsWith(`:${local}`)) return decodeXmlText(m[2] ?? m[3] ?? '')
  }
  return undefined
}

/** Character data of the content of [from, to): text, CDATA; comments skipped. */
export function charData(text: string, from: number, to: number): string {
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
export function expandRoot(text: string): string {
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

export interface Rel {
  id: string
  type: string
  target: string
  external: boolean
}

export function relsOf(part: string): string {
  const i = part.lastIndexOf('/')
  return i < 0 ? `_rels/${part}.rels` : `${part.slice(0, i)}/_rels/${part.slice(i + 1)}.rels`
}

export function dirOf(part: string): string {
  const i = part.lastIndexOf('/')
  return i < 0 ? '' : part.slice(0, i + 1)
}

/** Resolve a relationship target against the folder of its source part; null for anything leaving the package. */
export function resolveTarget(baseDir: string, target: string): string | null {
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

export function relativeTarget(fromDir: string, part: string): string {
  return part.startsWith(fromDir) ? part.slice(fromDir.length) : `/${part}`
}

export function parseRels(xml: string): Rel[] {
  const root = parseXml(xml)
  if (root.name !== 'Relationships') throw new EditRefusal(NOT_WORD)
  const out: Rel[] = []
  for (const c of root.children) {
    if (c.name !== 'Relationship') continue
    out.push({ id: c.attrs.Id ?? '', type: c.attrs.Type ?? '', target: c.attrs.Target ?? '', external: (c.attrs.TargetMode ?? '').toLowerCase() === 'external' })
  }
  return out
}

export class Pkg {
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

  /** Every file entry of the package (not folders), in package order. */
  names(): string[] {
    return Object.keys(this.zip.files).filter((n) => !this.zip.files[n].dir)
  }

  /** Take an entry out of the package (docxTemplate.ts only). */
  remove(name: string): void {
    this.zip.remove(name)
    this.texts.delete(name)
    this.changed.delete(name)
  }

  private extraBytes = 0

  /**
   * A small part (relationships) read outside the per-edit read budget: at most `cap` bytes by declared size, 4 MB of
   * these together. Same UTF-8 and encoding checks as read().
   */
  async readSmall(name: string, cap = 1024 * 1024): Promise<string | null> {
    const cached = this.texts.get(name)
    if (cached !== undefined) return cached
    const f = this.zip.file(name)
    if (!f) return null
    const declared = zipEntrySize(this.buf, name)
    if (declared === null || declared > cap) throw new EditRefusal(TOO_LARGE)
    this.extraBytes += declared
    if (this.extraBytes > 4 * 1024 * 1024) throw new EditRefusal(TOO_LARGE)
    const bytes = await f.async('nodebuffer')
    if (bytes.length > cap) throw new EditRefusal(TOO_LARGE)
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    } catch {
      throw new EditRefusal(NOT_UTF8)
    }
    this.texts.set(name, text)
    return text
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

export interface Doc {
  name: string
  /** WordprocessingML prefix as written ('' when it is the default namespace). */
  prefix: string
  /** Prefix bound to the relationships namespace at the root, or null. */
  relPrefix: string | null
  rels: Rel[]
}

export class Session {
  readonly pkg: Pkg
  main = ''
  /** The main part as it was read (an untouched main part is not written back). */
  mainAtOpen = ''
  /** Template only: the table style and the body paragraph style the template's own body used (it is cleared before rendering). */
  tableStyleHint: string | null = null
  bodyStyleHint: string | null = null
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
    facts: NumberingFacts | null
    bullet?: number
    /** abstractNumId the numbered lists of this call refer to (an existing one, or one added here). */
    ordered?: number
  } | null = null
  readonly notes: string[] = []
  private usedReplace = ''
  private styleIndexCache: Map<string, StyleInfo> | null = null
  /** Which of the document's own styles the Markdown used, and where OrgAI's own formatting stood in. */
  private readonly usedStyles = new Map<string, Set<string>>()
  private readonly fallbackKinds = new Set<string>()

  constructor(pkg: Pkg, doc: Doc) {
    this.pkg = pkg
    this.doc = doc
  }

  noteReplaceScope(scope: 'body' | 'all'): void {
    if (this.usedReplace === scope) return
    this.usedReplace = scope
    this.notes.push(
      scope === 'body'
        ? 'replace_text (scope body) changed the document body, its tables and its text boxes only. Headers, footers, footnotes, endnotes and comments were not changed.'
        : 'replace_text searched the document body, its tables and text boxes, headers, footers, footnotes and endnotes. Comments and document properties were not changed.'
    )
  }

  /** Remember that rendered Markdown used a document style (`label`), or fell back to OrgAI's own formatting (null). */
  useStyle(kind: string, label: string | null): void {
    if (label === null) {
      this.fallbackKinds.add(kind)
      return
    }
    const set = this.usedStyles.get(kind) ?? new Set<string>()
    set.add(label)
    this.usedStyles.set(kind, set)
  }

  /** Notes saying which styles of the document the inserted Markdown used and which it had to supply itself. */
  styleNotes(): string[] {
    const ORDER = ['headings', 'body text', 'list paragraphs', 'bullet lists', 'numbered lists', 'tables', 'links', 'inline code', 'code blocks']
    const rank = (k: string): number => (ORDER.includes(k) ? ORDER.indexOf(k) : ORDER.length)
    const out: string[] = []
    const used = [...this.usedStyles].sort((a, b) => rank(a[0]) - rank(b[0]))
    if (used.length) out.push(`Inserted text uses the document's own styles: ${used.map(([k, v]) => `${k}: ${[...v].join(', ')}`).join('; ')}.`)
    const fallback = [...this.fallbackKinds].sort((a, b) => rank(a) - rank(b))
    if (fallback.length) out.push(`The document has no matching style for ${fallback.join(', ')}, so OrgAI's own formatting was used there.`)
    return out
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

  private stylesPartName(): string | null {
    const rel = this.doc.rels.find((r) => r.type.endsWith('/styles') && !r.external)
    return rel ? resolveTarget(dirOf(this.doc.name), rel.target) : null
  }

  private async stylesInfo(): Promise<NonNullable<Session['stylesState']>> {
    if (this.stylesState) return this.stylesState
    const part = this.stylesPartName()
    const text = part ? await this.pkg.read(part) : null
    if (part && text !== null) {
      const root = parseXml(text)
      if (root.name !== 'styles') throw new EditRefusal(NOT_WORD)
      if (!root.prefix) throw new EditRefusal(NO_PREFIX)
      const index = this.styleIndexCache ?? indexStyles(root)
      this.styleIndexCache = index
      this.stylesState = { name: part, text, created: false, prefix: root.prefix, index, pending: [], ids: new Map() }
    } else {
      const name = this.freePartName('word/styles.xml')
      const index = this.styleIndexCache ?? new Map<string, StyleInfo>()
      this.styleIndexCache = index
      this.stylesState = {
        name,
        text: `${XML_HEAD}<w:styles xmlns:w="${W_NS}"></w:styles>`,
        created: true,
        prefix: 'w',
        index,
        pending: [],
        ids: new Map()
      }
    }
    return this.stylesState
  }

  /** The document's styles by id (read only; no part is created; styles OrgAI adds in this call show up too). */
  async styleIndex(): Promise<Map<string, StyleInfo>> {
    if (this.styleIndexCache) return this.styleIndexCache
    const part = this.stylesPartName()
    const text = part ? await this.pkg.read(part) : null
    this.styleIndexCache = text !== null ? indexStyles(parseXml(text)) : new Map<string, StyleInfo>()
    return this.styleIndexCache
  }

  /** The style id to use for a heading of this level; adds a definition when the document has none. */
  async headingStyle(level: number): Promise<string> {
    const s = await this.stylesInfo()
    const known = s.ids.get(level)
    if (known) return known
    for (const [id, info] of s.index) {
      if (info.type === 'paragraph' && info.name.trim().toLowerCase() === `heading ${level}`) {
        s.ids.set(level, id)
        this.useStyle('headings', `"${info.name}"`)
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
    s.index.set(id, { name: `heading ${level}`, type: 'paragraph', outline: level - 1, isDefault: false, qFormat: true, hasNumPr: false })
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
      this.numberingState = { name: part, text, created: false, prefix: root.prefix, nextAbstract, nextNum, abstracts: [], nums: [], facts: readNumbering(root) }
    } else {
      this.numberingState = {
        name: this.freePartName('word/numbering.xml'),
        text: `${XML_HEAD}<w:numbering xmlns:w="${W_NS}"></w:numbering>`,
        created: true,
        prefix: 'w',
        nextAbstract: 0,
        nextNum: 1,
        abstracts: [],
        nums: [],
        facts: null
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

  /** The numId of a bullet list: one the document already has when its level 0 is a bullet, else one OrgAI adds. */
  async bulletNum(): Promise<number> {
    const n = await this.numberingInfo()
    if (n.bullet !== undefined) return n.bullet
    const own = n.facts ? pickListDefinition(n.facts, 'bullet', numIdUsage(this.main)) : null
    if (own) {
      n.bullet = own.numId
      this.useStyle('bullet lists', `the document's own list definition (numId ${own.numId})`)
      return own.numId
    }
    const abs = n.nextAbstract++
    n.abstracts.push(this.abstractXml(n.prefix, abs, false))
    const num = n.nextNum++
    n.nums.push(`<${n.prefix}:num ${n.prefix}:numId="${num}"><${n.prefix}:abstractNumId ${n.prefix}:val="${abs}"/></${n.prefix}:num>`)
    n.bullet = num
    this.useStyle('bullet lists', null)
    return num
  }

  /**
   * A new numId for a numbered list that starts at 1 on the given level. It refers to the document's own decimal list
   * definition when there is one (so the numbers look like the document's own), else to one OrgAI adds.
   */
  async orderedNum(ilvl: number): Promise<number> {
    const n = await this.numberingInfo()
    if (n.ordered === undefined) {
      const own = n.facts ? pickListDefinition(n.facts, 'decimal', numIdUsage(this.main)) : null
      if (own) {
        n.ordered = own.abstractId
        this.useStyle('numbered lists', `the document's own list definition (abstractNumId ${own.abstractId})`)
      } else {
        n.ordered = n.nextAbstract++
        n.abstracts.push(this.abstractXml(n.prefix, n.ordered, true))
        this.useStyle('numbered lists', null)
      }
    }
    const p = n.prefix
    const num = n.nextNum++
    n.nums.push(
      `<${p}:num ${p}:numId="${num}"><${p}:abstractNumId ${p}:val="${n.ordered}"/><${p}:lvlOverride ${p}:ilvl="${ilvl}"><${p}:startOverride ${p}:val="1"/></${p}:lvlOverride></${p}:num>`
    )
    return num
  }

  // ---- styles of the document for the pieces of rendered Markdown ----

  /**
   * The style choices for one Markdown insertion: ids of the document's own styles, null where it has none (OrgAI then
   * writes its own formatting). `body` is the paragraph style of the neighbouring body text (null = default style).
   */
  async renderStyles(body: string | null, tableInUse: string | null): Promise<RenderStyles> {
    const index = await this.styleIndex()
    const named = (type: string, names: string[]): string | null => findStyleByNames(index, type, names)
    const nameOf = (id: string | null): string | null => (id ? (index.get(id)?.name || id) : null)
    const listPara = named('paragraph', ['List Paragraph'])
    const bulletPara = listPara ?? named('paragraph', ['List Bullet'])
    const numberPara = listPara ?? named('paragraph', ['List Number'])
    const codePara = named('paragraph', ['HTML Preformatted', 'Source Code', 'Code', 'Code Block', 'Preformatted Text'])
    const codeChar = named('character', ['HTML Code', 'Source Code Char', 'Code Char', 'Verbatim Char', 'Code', 'Inline Code'])
    const linkChar = named('character', ['Hyperlink'])
    const table = tableInUse && index.get(tableInUse)?.type === 'table' ? tableInUse : findStyleByNames(index, 'table', ['Table Grid'])
    return {
      body,
      bulletPara,
      numberPara,
      codePara,
      codeChar,
      link: linkChar,
      table,
      label: (kind: string, id: string | null) => this.useStyle(kind, id ? `"${nameOf(id) ?? id}"` : kind === 'body text' ? 'the default paragraph style' : null)
    }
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

/** The document's own style ids for the pieces of rendered Markdown; null = the document has none. */
export interface RenderStyles {
  body: string | null
  bulletPara: string | null
  numberPara: string | null
  codePara: string | null
  codeChar: string | null
  link: string | null
  table: string | null
  /** Record that a piece used the document's style `id`, or OrgAI's own formatting (null). */
  label: (kind: string, id: string | null) => void
}

const SAFE_URL = /^(?:https?:\/\/|mailto:)[^\s\u0000-\u001f\u007f]{1,2000}$/i
const MONO = 'Consolas'

class Renderer {
  private readonly w: string
  constructor(
    private readonly s: Session,
    private readonly wp: string,
    private readonly st: RenderStyles
  ) {
    this.w = `${wp}:`
  }

  /** Run properties. A document character style (link, code) replaces OrgAI's own look for that piece. */
  private rPr(o: { code?: boolean; bold?: boolean; italic?: boolean; strike?: boolean; link?: boolean; size?: number; plainCode?: boolean }): string {
    const w = this.w
    let x = ''
    const linkStyle = o.link ? this.st.link : null
    const codeStyle = o.code && !o.plainCode ? this.st.codeChar : null
    if (o.link) this.st.label('links', linkStyle)
    if (o.code && !o.plainCode) this.st.label('inline code', codeStyle)
    const style = linkStyle ?? codeStyle
    if (style) x += `<${w}rStyle ${w}val="${escAttr(style)}"/>`
    if (o.code && !codeStyle && !o.plainCode) x += `<${w}rFonts ${w}ascii="${MONO}" ${w}hAnsi="${MONO}" ${w}cs="${MONO}"/>`
    if (o.bold) x += `<${w}b/>`
    if (o.italic) x += `<${w}i/>`
    if (o.strike) x += `<${w}strike/>`
    if (o.link && !linkStyle) x += `<${w}color ${w}val="0563C1"/>`
    if (o.size) x += `<${w}sz ${w}val="${o.size}"/><${w}szCs ${w}val="${o.size}"/>`
    if (o.link && !linkStyle) x += `<${w}u ${w}val="single"/>`
    if (o.code && !codeStyle && !o.size && !o.plainCode) x += `<${w}shd ${w}val="clear" ${w}color="auto" ${w}fill="EEEEEE"/>`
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

  private pStyle(id: string | null): string {
    return id ? `<${this.w}pStyle ${this.w}val="${escAttr(id)}"/>` : ''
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
          this.st.label('body text', this.st.body)
          out += this.para(this.pStyle(this.st.body), await this.runs(b.runs))
          break
        case 'list': {
          const item = async (ilvl: number, num: number, runs: Run[], ordered: boolean): Promise<string> => {
            const ps = ordered ? this.st.numberPara : this.st.bulletPara
            if (ps) this.st.label('list paragraphs', ps)
            return this.para(`${this.pStyle(ps)}<${w}numPr><${w}ilvl ${w}val="${ilvl}"/><${w}numId ${w}val="${num}"/></${w}numPr>`, await this.runs(runs))
          }
          const num = b.ordered ? await this.s.orderedNum(0) : await this.s.bulletNum()
          for (const it of b.items) {
            out += await item(0, num, it.runs, b.ordered)
            if (it.children) {
              const cnum = it.children.ordered ? await this.s.orderedNum(1) : await this.s.bulletNum()
              for (const c of it.children.items) out += await item(1, cnum, c, it.children.ordered)
            }
          }
          break
        }
        case 'table': {
          const cols = Math.max(1, b.align.length)
          const gridW = Math.max(1, Math.floor(9000 / cols))
          const style = this.st.table
          this.st.label('tables', style)
          const border = (side: string): string => `<${w}${side} ${w}val="single" ${w}sz="4" ${w}space="0" ${w}color="808080"/>`
          let t =
            `<${w}tbl><${w}tblPr>` +
            (style
              ? `<${w}tblStyle ${w}val="${escAttr(style)}"/><${w}tblW ${w}w="5000" ${w}type="pct"/><${w}tblLook ${w}val="04A0" ${w}firstRow="1" ${w}lastRow="0" ${w}firstColumn="0" ${w}lastColumn="0" ${w}noHBand="0" ${w}noVBand="1"/>`
              : `<${w}tblW ${w}w="5000" ${w}type="pct"/><${w}tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</${w}tblBorders>`) +
            `</${w}tblPr><${w}tblGrid>${`<${w}gridCol ${w}w="${gridW}"/>`.repeat(cols)}</${w}tblGrid>`
          const cell = async (runs: Run[], i: number, head: boolean): Promise<string> => {
            const al = b.align[i]
            const jc = al === 'center' || al === 'right' ? `<${w}jc ${w}val="${al}"/>` : ''
            return (
              `<${w}tc><${w}tcPr><${w}tcW ${w}w="${gridW}" ${w}type="dxa"/>` +
              (head && !style ? `<${w}shd ${w}val="clear" ${w}color="auto" ${w}fill="E7E6E6"/>` : '') +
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
          const style = this.st.codePara
          this.st.label('code blocks', style)
          if (style) {
            for (const l of lines) out += this.para(this.pStyle(style), this.textRun(l, { code: true, plainCode: true }))
          } else {
            const pPr = `<${w}shd ${w}val="clear" ${w}color="auto" ${w}fill="F2F2F2"/><${w}spacing ${w}after="0"/>`
            for (const l of lines) out += this.para(pPr, this.textRun(l, { code: true, size: 20 }))
          }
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

type PartKind = 'body' | 'header' | 'footer' | 'footnotes' | 'endnotes'

/** One part replace_text searches: its text as it stands now, its Word prefix and its paragraphs. */
interface SearchPart {
  kind: PartKind
  name: string
  text: string
  wp: string
  paras: Para[]
}

interface Match {
  part: SearchPart
  para: Para
  start: number
  end: number
}

const AUX_PARTS: Array<[PartKind, string, string]> = [
  ['header', '/header', 'hdr'],
  ['footer', '/footer', 'ftr'],
  ['footnotes', '/footnotes', 'footnotes'],
  ['endnotes', '/endnotes', 'endnotes']
]
const NOTE_SEPARATORS = new Set(['separator', 'continuationSeparator', 'continuationNotice'])
const KIND_PHRASE: Record<PartKind, string> = { body: 'in the body', header: 'in headers', footer: 'in footers', footnotes: 'in footnotes', endnotes: 'in endnotes' }
const STYLE_NAME_LIST_MAX = 30
const STYLE_ARG_MAX = 200

export class Editor {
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

  /**
   * The parts a replace_text searches: the body, then (scope 'all') the headers, footers, footnotes and endnotes the main
   * part's relationships name. A part that cannot be read safely is skipped and said in the notes, never guessed at.
   */
  private async searchParts(scope: 'body' | 'all'): Promise<SearchPart[]> {
    const text = this.s.main
    const out: SearchPart[] = [{ kind: 'body', name: this.s.doc.name, text, wp: this.wp, paras: collectParagraphs(text, this.bodyOf(text), this.wp) }]
    if (scope === 'body') return out
    const seen = new Set<string>()
    for (const rel of this.s.doc.rels) {
      if (rel.external) continue
      const spec = AUX_PARTS.find(([, suffix]) => rel.type.endsWith(suffix))
      if (!spec) continue
      const name = resolveTarget(dirOf(this.s.doc.name), rel.target)
      if (!name || seen.has(name.toLowerCase()) || !this.s.pkg.has(name)) continue
      seen.add(name.toLowerCase())
      try {
        const partText = await this.s.pkg.read(name)
        if (partText === null) continue
        const root = parseXml(partText)
        const nsAttr = root.prefix ? `xmlns:${root.prefix}` : 'xmlns'
        if (root.name !== spec[2] || root.attrs[nsAttr] !== W_NS) throw new EditRefusal(NOT_WORD)
        const scanned = scanXml(partText)
        const notes = spec[0] === 'footnotes' || spec[0] === 'endnotes'
        const roots = notes
          ? scanned.kids.filter((k) => k.prefix === root.prefix && k.name === (spec[0] === 'footnotes' ? 'footnote' : 'endnote') && !NOTE_SEPARATORS.has(attrOf(partText, k, 'type') ?? ''))
          : [scanned]
        out.push({ kind: spec[0], name, text: partText, wp: root.prefix, paras: roots.flatMap((r) => collectParagraphs(partText, r, root.prefix)) })
      } catch (e) {
        if (!(e instanceof EditRefusal) && !(e instanceof XmlLiteError)) throw e
        this.s.notes.push(`The ${spec[0]} part "${name}" could not be read safely, so replace_text did not search it and left it unchanged.`)
      }
    }
    return out
  }

  async replaceText(i: number, op: Extract<DocxEditOperation, { op: 'replace_text' }>): Promise<string> {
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
    const scope = op.scope ?? 'all'
    if (scope !== 'body' && scope !== 'all') throw this.refuse(i, name, 'scope must be "body" or "all"; nothing was changed.')
    const parts = await this.searchParts(scope)
    const matches: Match[] = []
    for (const part of parts) {
      for (const para of part.paras) {
        if (para.text.length < find.length) continue
        for (let at = para.text.indexOf(find); at >= 0; at = para.text.indexOf(find, at + find.length)) {
          if (matches.length >= EDIT_DOCUMENT_REPLACEMENTS_MAX) {
            throw this.refuse(i, name, `The text to find appears more than ${EDIT_DOCUMENT_REPLACEMENTS_MAX} times, which is more than one operation may replace; nothing was changed.`)
          }
          matches.push({ part, para, start: at, end: at + find.length })
        }
      }
    }
    if (!matches.length) throw this.refuse(i, name, 'The text to find was not found; nothing was changed.')
    if (op.expectCount !== undefined && op.expectCount !== matches.length) {
      throw this.refuse(i, name, `The text to find appears ${matches.length} time${matches.length === 1 ? '' : 's'}, not ${op.expectCount}; nothing was changed.`)
    }
    const toks = replacementTokens(replace)
    const edits = new Map<SearchPart, Edit[]>()
    let k = 0
    while (k < matches.length) {
      const { part, para } = matches[k]
      const group: Match[] = []
      while (k < matches.length && matches[k].para === para) group.push(matches[k++])
      for (const m of group) this.checkMatch(i, name, m)
      const list = edits.get(part) ?? []
      this.paragraphEdits(para, group, toks, list, part.wp)
      edits.set(part, list)
    }
    for (const [part, list] of edits) {
      const next = applyEdits(part.text, list)
      if (part.kind === 'body') this.s.main = next
      else this.s.pkg.set(part.name, next)
    }
    this.s.noteReplaceScope(scope)
    const counts = new Map<PartKind, number>()
    for (const m of matches) counts.set(m.part.kind, (counts.get(m.part.kind) ?? 0) + 1)
    const elsewhere = matches.some((m) => m.part.kind !== 'body')
    const split = elsewhere ? ` (${[...counts].map(([kind, n]) => `${n} ${KIND_PHRASE[kind]}`).join(', ')})` : ''
    return `Replaced ${matches.length} match${matches.length === 1 ? '' : 'es'}${split}.`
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
  private paragraphEdits(para: Para, group: Match[], repl: Tok[], edits: Edit[], wp: string): void {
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
      edits.push({ start: seg.elStart, end: seg.elEnd, text: serializeTokens(toks, wp) })
    }
  }

  // ---- set_paragraph_style ----

  /** The paragraph node's `w:pPr` and `w:pStyle` children, if any. */
  private pPrOf(p: Node): { ppr: Node | undefined; style: Node | undefined } {
    const ppr = p.kids.find((k) => k.prefix === this.wp && k.name === 'pPr')
    return { ppr, style: ppr?.kids.find((k) => k.prefix === this.wp && k.name === 'pStyle') }
  }

  /** The splice that gives a paragraph `id` as its style, keeping the rest of its properties; null when it has it already. */
  private styleEdit(text: string, p: Node, id: string): Edit | null {
    const w = `${this.wp}:`
    const el = `<${w}pStyle ${w}val="${escAttr(id)}"/>`
    const { ppr, style } = this.pPrOf(p)
    if (!ppr) return { start: p.openEnd, end: p.openEnd, text: `<${w}pPr>${el}</${w}pPr>` }
    if (ppr.selfClose) return { start: ppr.start, end: ppr.end, text: `<${w}pPr>${el}</${w}pPr>` }
    if (style) return attrOf(text, style, 'val') === id ? null : { start: style.start, end: style.end, text: el }
    return { start: ppr.openEnd, end: ppr.openEnd, text: el }
  }

  async setParagraphStyle(i: number, op: Extract<DocxEditOperation, { op: 'set_paragraph_style' }>): Promise<string> {
    const name = 'set_paragraph_style'
    const bad = (s: unknown, max: number): boolean => typeof s !== 'string' || !s.trim() || s.length > max || CONTROL_NO_NL.test(s) || /[\n\r]/.test(s)
    if (!this.wp) throw this.refuse(i, name, NO_PREFIX)
    if (bad(op.style, STYLE_ARG_MAX)) {
      throw this.refuse(i, name, `The style must be the name or id of a paragraph style of the document, 1 to ${STYLE_ARG_MAX} characters with no control characters; nothing was changed.`)
    }
    const hasFind = op.find !== undefined
    const hasHeading = op.heading !== undefined
    if (hasFind === hasHeading) {
      throw this.refuse(i, name, 'Give exactly one of find (every paragraph containing that text) or heading (one heading paragraph); nothing was changed.')
    }
    if (hasFind) {
      if (bad(op.find, EDIT_DOCUMENT_TEXT_MAX_CHARS)) {
        throw this.refuse(i, name, `The text to find must be 1 to ${EDIT_DOCUMENT_TEXT_MAX_CHARS} characters with no control characters except tab; nothing was changed.`)
      }
      if (op.occurrence !== undefined) throw this.refuse(i, name, 'occurrence applies only together with heading; nothing was changed.')
      if (op.expectCount !== undefined && !(Number.isInteger(op.expectCount) && op.expectCount >= 1)) {
        throw this.refuse(i, name, 'expectCount must be a whole number of at least 1; nothing was changed.')
      }
    } else {
      if (op.expectCount !== undefined) throw this.refuse(i, name, 'expectCount applies only together with find; nothing was changed.')
      if (bad(op.heading, EDIT_DOCUMENT_TEXT_MAX_CHARS)) {
        throw this.refuse(i, name, `The heading must be 1 to ${EDIT_DOCUMENT_TEXT_MAX_CHARS} characters with no control characters except tab; nothing was changed.`)
      }
      if (op.occurrence !== undefined && !(Number.isInteger(op.occurrence) && op.occurrence >= 1)) {
        throw this.refuse(i, name, 'occurrence must be a whole number of at least 1; nothing was changed.')
      }
    }
    const index = await this.s.styleIndex()
    const id = findParagraphStyle(index, op.style.trim())
    if (!id) {
      const names = paragraphStyleNames(index, STYLE_NAME_LIST_MAX)
      throw this.refuse(
        i,
        name,
        names.length
          ? "The document has no paragraph style with that name or id; some of the document's paragraph styles are listed below; nothing was changed."
          : 'The document has no paragraph styles to apply; nothing was changed.',
        names
      )
    }
    const styleName = index.get(id)?.name || id
    const body = this.openBody()
    const cur = this.s.main
    const edits: Edit[] = []
    let summary: string
    if (hasFind) {
      const find = op.find as string
      const hits = collectParagraphs(cur, body, this.wp).filter((p) => p.block && p.text.includes(find))
      if (hits.length > EDIT_DOCUMENT_REPLACEMENTS_MAX) {
        throw this.refuse(i, name, `More than ${EDIT_DOCUMENT_REPLACEMENTS_MAX} paragraphs contain the text to find, which is more than one operation may change; nothing was changed.`)
      }
      if (!hits.length) throw this.refuse(i, name, 'The text to find was not found in a body paragraph; nothing was changed.')
      if (op.expectCount !== undefined && op.expectCount !== hits.length) {
        throw this.refuse(i, name, `${hits.length} paragraph${hits.length === 1 ? ' contains' : 's contain'} the text to find, not ${op.expectCount}; nothing was changed.`)
      }
      for (const h of hits) {
        const e = this.styleEdit(cur, h.node, id)
        if (e) edits.push(e)
      }
      const already = hits.length - edits.length
      summary = `Set the paragraph style "${styleName}" on ${edits.length} paragraph${edits.length === 1 ? '' : 's'}${already ? ` (${already} already had it)` : ''}.`
    } else {
      const wanted = (op.heading as string).trim()
      const hit = this.pickHeading(i, name, cur, body, wanted, op.occurrence, index)
      const e = this.styleEdit(cur, hit, id)
      if (e) edits.push(e)
      summary = `Set the paragraph style "${styleName}" on the heading "${wanted.slice(0, 80)}"${hit.occurrence ? ` (occurrence ${hit.occurrence})` : ''}${e ? '' : ' (it already had it)'}.`
    }
    this.s.main = applyEdits(cur, edits)
    return summary
  }

  // ---- Markdown ----

  private parseMd(i: number, name: string, markdown: unknown): MdBlock[] {
    if (typeof markdown !== 'string') throw this.refuse(i, name, 'The Markdown must be text; nothing was changed.')
    if (Buffer.byteLength(markdown, 'utf8') > EDIT_DOCUMENT_MARKDOWN_MAX_BYTES) {
      throw this.refuse(i, name, `The Markdown is larger than ${EDIT_DOCUMENT_MARKDOWN_MAX_BYTES / 1024} KB; nothing was changed.`)
    }
    if (!this.wp) throw this.refuse(i, name, NO_PREFIX)
    const blocks = parseMarkdown(markdown)
    if (!blocks.length) throw this.refuse(i, name, 'The Markdown has no content to add; nothing was changed.')
    return blocks
  }

  /** The id of the first table style a table of the document uses (one the styles part defines), else null. */
  private tableStyleInUse(text: string, root: Node, index: Map<string, StyleInfo>): string | null {
    const stack: Node[] = [root]
    const found: Node[] = []
    while (stack.length) {
      const n = stack.pop() as Node
      if (n.prefix === this.wp && n.name === 'tblStyle') found.push(n)
      else for (let k = n.kids.length - 1; k >= 0; k--) stack.push(n.kids[k])
    }
    found.sort((a, b) => a.start - b.start)
    for (const n of found) {
      const id = attrOf(text, n, 'val')
      if (id && index.get(id)?.type === 'table' && id.toLowerCase() !== 'tablenormal') return id
    }
    return null
  }

  /**
   * Template only, before the body is cleared: remember the table style its tables use and the paragraph style most of
   * its plain body text has, so the new content still looks like the template's body.
   */
  async rememberTemplateHints(): Promise<void> {
    const index = await this.s.styleIndex()
    const text = this.s.main
    const body = this.bodyOf(text)
    this.s.tableStyleHint = this.tableStyleInUse(text, body, index)
    const counts = new Map<string, number>()
    for (const para of collectParagraphs(text, body, this.wp)) {
      if (!para.block || para.text.replace(/\uFFFC/g, '').trim() === '') continue
      const { ppr, style } = this.pPrOf(para.node)
      if (ppr?.kids.some((k) => k.prefix === this.wp && ['numPr', 'outlineLvl', 'sectPr', 'framePr'].includes(k.name))) continue
      const id = style ? (attrOf(text, style, 'val') ?? '') : ''
      if (id && !index.has(id)) continue
      if (!isPlainBodyStyle(index, id || undefined)) continue
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    let best = ''
    let bestN = 0
    for (const [id, n] of counts) {
      if (n > bestN) {
        best = id
        bestN = n
      }
    }
    this.s.bodyStyleHint = best || null
  }

  /** True when the paragraph holds some visible text (a non-blank `w:t`). */
  private hasText(text: string, p: Node): boolean {
    const stack: Node[] = [...p.kids]
    while (stack.length) {
      const n = stack.pop() as Node
      if (n.prefix === this.wp && n.name === 't' && charData(text, n.openEnd, n.closeStart).trim()) return true
      for (const k of n.kids) stack.push(k)
    }
    return false
  }

  /**
   * The paragraph style new body paragraphs copy: the plain body paragraph just before the insertion point, else the one
   * after it, else the nearest few before (a heading, list, caption or table next to the insertion is not a model).
   * Null = the document's default paragraph style (no pStyle).
   */
  private neighbourBodyStyle(text: string, index: Map<string, StyleInfo>, before: Node[], after: Node[]): string | null {
    const order = [before[before.length - 1], after[0], ...before.slice(-6, -1).reverse(), ...after.slice(1, 3)].filter((n): n is Node => !!n)
    for (const n of order) {
      if (n.prefix !== this.wp || n.name !== 'p') continue
      const { ppr, style } = this.pPrOf(n)
      if (ppr?.kids.some((k) => k.prefix === this.wp && ['numPr', 'outlineLvl', 'sectPr', 'framePr'].includes(k.name))) continue
      const id = style ? attrOf(text, style, 'val') : undefined
      if (!isPlainBodyStyle(index, id) || !this.hasText(text, n)) continue
      return id && index.has(id) ? id : null
    }
    return this.s.bodyStyleHint
  }

  private async renderAt(blocks: MdBlock[], body: Node, before: Node[], after: Node[]): Promise<string> {
    const index = await this.s.styleIndex()
    const text = this.s.main
    const st = await this.s.renderStyles(this.neighbourBodyStyle(text, index, before, after), this.tableStyleInUse(text, body, index) ?? this.s.tableStyleHint)
    return new Renderer(this.s, this.wp, st).blocks(blocks)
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
    const blocks = this.parseMd(i, name, op.markdown)
    const body = this.openBody()
    const sect = [...body.kids].reverse().find((k) => k.name === 'sectPr' && k.prefix === this.wp)
    const at = sect ? sect.start : body.closeStart
    const before = body.kids.filter((k) => k.end <= at)
    const xml = await this.renderAt(blocks, body, before, [])
    this.splice(at, xml, before[before.length - 1])
    return `Added ${blocks.length} block${blocks.length === 1 ? '' : 's'} at the end of the document.`
  }

  /** The heading paragraphs of the body (not those in content controls or text boxes) with their visible text. */
  private headingParas(text: string, body: Node, index: Map<string, StyleInfo>): Array<{ para: Para; text: string }> {
    const headings: Array<{ para: Para; text: string }> = []
    for (const para of collectParagraphs(text, body, this.wp)) {
      if (!para.block) continue
      const { ppr, style: styleNode } = this.pPrOf(para.node)
      const lvlNode = ppr?.kids.find((k) => k.prefix === this.wp && k.name === 'outlineLvl')
      let level: number | null = null
      if (lvlNode) {
        const v = Number(attrOf(text, lvlNode, 'val'))
        if (Number.isInteger(v) && v >= 0 && v < 9) level = v + 1
      } else if (styleNode) {
        const id = attrOf(text, styleNode, 'val')
        level = id ? headingLevelOfStyle(index, id) : null
      }
      if (level === null) continue
      headings.push({ para, text: para.text.replace(/￼/g, '').replace(/\n/g, ' ').trim() })
    }
    return headings
  }

  /** The heading with this text (the occurrence-th when several have it), or a refusal that lists the headings. */
  private pickHeading(i: number, name: string, text: string, body: Node, wanted: string, occurrence: number | undefined, index: Map<string, StyleInfo>): Node & { occurrence?: number } {
    const headings = this.headingParas(text, body, index)
    const hits = headings.filter((h) => h.text === wanted)
    if (!hits.length) {
      throw this.refuse(
        i,
        name,
        headings.length ? 'No heading has that text; the document\'s headings are listed below; nothing was changed.' : 'The document has no headings to insert after; nothing was changed.',
        headings.slice(0, HEADING_LIST_MAX).map((h) => h.text.slice(0, 120))
      )
    }
    const occ = occurrence ?? 1
    if (occurrence === undefined && hits.length > 1) {
      throw this.refuse(i, name, `${hits.length} headings have that text; give occurrence (1 to ${hits.length}) to choose one; nothing was changed.`)
    }
    if (occ > hits.length) {
      throw this.refuse(i, name, `Only ${hits.length} heading${hits.length === 1 ? ' has' : 's have'} that text, so there is no occurrence ${occ}; nothing was changed.`)
    }
    return Object.assign(hits[occ - 1].para.node, hits.length > 1 ? { occurrence: occ } : {})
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
    const blocks = this.parseMd(i, name, op.markdown)
    const body = this.openBody()
    const index = await this.s.styleIndex()
    const target = this.pickHeading(i, name, this.s.main, body, wanted, op.occurrence, index)
    const sibs = target.parent ? target.parent.kids : [target]
    const at = sibs.indexOf(target)
    const xml = await this.renderAt(blocks, body, sibs.slice(0, at + 1), sibs.slice(at + 1))
    this.splice(target.end, xml, undefined)
    return `Added ${blocks.length} block${blocks.length === 1 ? '' : 's'} after the heading "${wanted.slice(0, 80)}"${target.occurrence ? ` (occurrence ${target.occurrence})` : ''}.`
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------------------------------------------------

/** `forTemplate`: the body is about to be thrown away, so tracked changes and embedded documents in it do not matter. */
export async function openDocx(buf: Buffer, opts: { forTemplate?: boolean } = {}): Promise<Session> {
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
    if (!opts.forTemplate && track && !['false', '0', 'off'].includes(val)) {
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
  if (hasAlt && !opts.forTemplate) throw new EditRefusal('This document embeds other documents (altChunk parts), which OrgAI cannot edit without losing them; nothing was changed.')
  const session = new Session(pkg, { name, prefix: root.prefix, relPrefix, rels })
  session.main = main
  session.mainAtOpen = main
  return session
}

/** Validate every changed part with the safe tokenizer and check the sizes. */
export function checkResult(pkg: Pkg): void {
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
          summary.push(await editor.replaceText(i, op))
          break
        case 'set_paragraph_style':
          summary.push(await editor.setParagraphStyle(i, op))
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
    if (session.main !== session.mainAtOpen) session.pkg.set(session.doc.name, session.main)
    await session.flush()
    checkResult(session.pkg)
    return { buffer: await session.pkg.generate(), summary, notes: [...session.notes, ...session.styleNotes()] }
  } catch (e) {
    if (e instanceof XmlLiteError) throw new EditRefusal(`A part of this document could not be read safely (${e.message}); nothing was changed.`)
    throw e
  }
}
