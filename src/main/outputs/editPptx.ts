/**
 * edit_document, .pptx half: replace_text, append_slides, delete_slide and set_notes on an existing deck. Called only by
 * editDocument.ts, after zipGuard, the main content type check (presentationml presentation.main+xml) and the macro /
 * encryption checks. Operations apply in order to an in-memory copy (each sees the previous ones: delete slide 2, then
 * set_notes on slide 2 means the old slide 3) and the new bytes come back, or an EditRefusal is thrown and nothing exists
 * (all or nothing).
 *
 * Approach: the package is edited part by part with jszip. An entry no operation touches is never rewritten: its
 * decompressed bytes and its place in the archive stay as they were (the zip container itself is rewritten, so the
 * compressed bytes and the dates of untouched entries may differ). A part that is edited is changed by splicing text
 * into the original XML at positions found by a small offset-tracking scan (`parseSpans`), so everything around the
 * change (namespaces, extension lists, formatting, unknown elements) keeps its bytes. Every part is first read through
 * xmlLite.ts (no DOCTYPE, no entities, capped depth / elements); the scan only runs on text xmlLite accepted, and every
 * part that was changed or added is parsed by xmlLite again before the result is returned. XML read is capped at
 * OUTPUT_PPTX_PREVIEW_XML_MAX_BYTES (declared sizes, each part once). The presentation is found through `_rels/.rels`;
 * slide order is `p:sldIdLst` with the presentation's relationships; relationship targets may be relative or absolute.
 *
 * replace_text: exact, case-sensitive, inside one `a:p` paragraph of a slide's shapes, table cells and group shapes (any
 * `a:p` of the slide part). Text split over several runs is matched on the paragraph's concatenated `a:t` text; the
 * first affected run keeps its `a:rPr` and holds the replacement, the other affected runs only lose the matched part.
 * Fields (`a:fld`), line breaks (`a:br`) and any run with other content are opaque: a match never spans them. A newline
 * in `replace` becomes an `a:br` plus a run that copies the first affected run's formatting. NOT searched: speaker
 * notes, layouts, masters, charts, SmartArt, alt text. A paragraph in `mc:Fallback` is rewritten like its twin in
 * `mc:Choice` but not counted.
 *
 * append_slides: slides are validated by produce_output's own rules (pptxWrite.ts `validateSlideList`: caps, text and
 * image rules, images only through the reader) and drawn as positioned shapes sized to the deck's `p:sldSz`, using the
 * deck's own theme fonts and accent1. They use the first master's blank-type layout, else its first layout; only titles
 * are placeholders. Fresh part names, relationship ids, `p:sldId` ids (above every existing id, at least 256), media
 * names and content-type entries; the slides are also added to the last section when the deck has sections. Speaker
 * notes need a notes master: a deck without one refuses notes for new slides (no notes master is invented, because
 * that could not be checked in PowerPoint).
 *
 * delete_slide: the slide leaves `p:sldIdLst`, the presentation relationships and the section lists; every part that was
 * reachable through relationships only by way of that slide (its notes page, media, charts and the like) is removed with
 * its relationships and content-type entry, and a part another slide still uses stays. Refused when a custom show lists
 * the slide, when another part links to it (a "jump to slide" hyperlink) or when it is the last slide.
 *
 * set_notes: replaces the paragraphs of the notes page's body placeholder (rich formatting of the old notes is not
 * kept), creating the notes page when the deck has a notes master; an empty string clears the text.
 *
 * Limits: PowerPoint opening the result is UNVERIFIED (our own reader and structural checks only). docProps/app.xml
 * (slide count, titles of parts) is not updated; PowerPoint rebuilds it on save. Strict-namespace decks are read, but
 * new slides or notes pages are only written into transitional decks. A deck with a slide part listed twice, a slide
 * entry pointing nowhere or XML xmlLite refuses is not edited at all.
 */
import { createHash } from 'node:crypto'
import JSZip from 'jszip'
import {
  EDIT_DOCUMENT_OPERATIONS_MAX,
  EDIT_DOCUMENT_REPLACEMENTS_MAX,
  EDIT_DOCUMENT_TEXT_MAX_CHARS,
  OUTPUT_PPTX_MAX_SLIDES,
  OUTPUT_PPTX_PREVIEW_XML_MAX_BYTES,
  OUTPUT_PPTX_TOTAL_MAX_BYTES
} from '@shared/types'
import { hiddenCharProblem } from '../capabilities/sanitize'
import { EditRefusal, opLabel, type EditResult, type PptxEditOperation } from './editCommon'
import { notesSlideXml, renderSlideXml, rels as relsXml, validateSlideList, type DeckImageReader, type NSlide } from './pptxWrite'
import { decodeXmlText, parseXml, XmlLiteError, type XmlBudget } from './xmlLite'
import { zipEntrySize, zipInfo, zipVerifyEntries } from './zipGuard'

// ---------- constants ----------

const NS_A = new Set(['http://schemas.openxmlformats.org/drawingml/2006/main', 'http://purl.oclc.org/ooxml/drawingml/main'])
const NS_P = new Set(['http://schemas.openxmlformats.org/presentationml/2006/main', 'http://purl.oclc.org/ooxml/presentationml/main'])
const NS_R = new Set(['http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'http://purl.oclc.org/ooxml/officeDocument/relationships'])
const NS_P_TRANSITIONAL = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const NS_P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main'
const NS_MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
const NS_R_TRANSITIONAL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PML_CT = 'application/vnd.openxmlformats-officedocument.presentationml'
const CT_PART = '[Content_Types].xml'
const ELEMENTS_BUDGET = 1_500_000
const GROW_MAX_BYTES = 16 * 1024 * 1024
const LAYOUTS_READ_MAX = 60

const DIGITAL_SIGNATURE_ORIGIN = 'http://schemas.openxmlformats.org/package/2006/relationships/digital-signature/origin'

const refuse = (message: string, data: string[] = []): never => {
  throw new EditRefusal(message, data)
}

// ---------- offset-tracking scan (only ever run on text xmlLite accepted) ----------

interface SNode {
  full: string
  local: string
  prefix: string
  attrs: { name: string; value: string }[]
  decl: Record<string, string>
  parent: SNode | null
  /** Offset of "<". */
  start: number
  /** Offset just after the start tag's ">". */
  openEnd: number
  /** Offset of "</" (the same as `end` when self-closing). */
  closeStart: number
  /** Offset just after the element. */
  end: number
  selfClosing: boolean
  children: SNode[]
}

const isNameChar = (c: number): boolean => (c >= 48 && c <= 58) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 46 || c === 45
const isSpace = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13

function parseSpans(text: string): SNode {
  const n = text.length
  let i = 0
  let root: SNode | null = null
  const stack: SNode[] = []
  const bad = (): never => {
    throw new Error('The XML could not be scanned.')
  }
  while (i < n) {
    const lt = text.indexOf('<', i)
    if (lt < 0) break
    if (text.startsWith('<!--', lt)) {
      const e = text.indexOf('-->', lt + 4)
      if (e < 0) bad()
      i = e + 3
      continue
    }
    if (text.startsWith('<![CDATA[', lt)) {
      const e = text.indexOf(']]>', lt + 9)
      if (e < 0) bad()
      i = e + 3
      continue
    }
    if (text.startsWith('<?', lt)) {
      const e = text.indexOf('?>', lt + 2)
      if (e < 0) bad()
      i = e + 2
      continue
    }
    if (text.startsWith('<!', lt)) return bad()
    if (text.charCodeAt(lt + 1) === 47) {
      const gt = text.indexOf('>', lt)
      const top = stack.pop()
      if (gt < 0 || !top) return bad()
      top.closeStart = lt
      top.end = gt + 1
      i = gt + 1
      continue
    }
    let j = lt + 1
    while (j < n && isNameChar(text.charCodeAt(j))) j++
    const full = text.slice(lt + 1, j)
    if (!full) return bad()
    const colon = full.indexOf(':')
    const node: SNode = {
      full,
      local: colon < 0 ? full : full.slice(colon + 1),
      prefix: colon < 0 ? '' : full.slice(0, colon),
      attrs: [],
      decl: Object.create(null) as Record<string, string>,
      parent: stack[stack.length - 1] ?? null,
      start: lt,
      openEnd: 0,
      closeStart: 0,
      end: 0,
      selfClosing: false,
      children: []
    }
    for (;;) {
      while (j < n && isSpace(text.charCodeAt(j))) j++
      if (j >= n) return bad()
      const c = text.charCodeAt(j)
      if (c === 62) {
        j++
        break
      }
      if (c === 47) {
        if (text.charCodeAt(j + 1) !== 62) return bad()
        node.selfClosing = true
        j += 2
        break
      }
      const a0 = j
      while (j < n && isNameChar(text.charCodeAt(j))) j++
      const an = text.slice(a0, j)
      if (!an) return bad()
      while (j < n && isSpace(text.charCodeAt(j))) j++
      if (text[j] !== '=') return bad()
      j++
      while (j < n && isSpace(text.charCodeAt(j))) j++
      const q = text[j]
      if (q !== '"' && q !== "'") return bad()
      const e = text.indexOf(q, j + 1)
      if (e < 0) return bad()
      const value = decodeXmlText(text.slice(j + 1, e))
      node.attrs.push({ name: an, value })
      if (an === 'xmlns') node.decl[''] = value
      else if (an.startsWith('xmlns:')) node.decl[an.slice(6)] = value
      j = e + 1
    }
    node.openEnd = j
    if (node.selfClosing) {
      node.closeStart = j
      node.end = j
    }
    if (node.parent) node.parent.children.push(node)
    else if (root) return bad()
    else root = node
    if (!node.selfClosing) stack.push(node)
    i = j
  }
  if (!root || stack.length) return bad()
  return root
}

function nsOf(node: SNode | null, prefix: string): string | undefined {
  for (let n = node; n; n = n.parent) {
    const u = n.decl[prefix]
    if (u !== undefined) return u
  }
  return undefined
}

const uriOf = (n: SNode): string => nsOf(n, n.prefix) ?? ''
const isEl = (n: SNode | null | undefined, set: Set<string>, local: string): boolean => !!n && n.local === local && set.has(uriOf(n))
const kid = (n: SNode | null | undefined, set: Set<string>, local: string): SNode | undefined => n?.children.find((c) => isEl(c, set, local))
const kids = (n: SNode | null | undefined, set: Set<string>, local: string): SNode[] => (n ? n.children.filter((c) => isEl(c, set, local)) : [])
const attr = (n: SNode, name: string): string | undefined => n.attrs.find((a) => a.name === name)?.value

/** An attribute in the relationships namespace ("r:id"), whatever prefix the file binds to it. */
function attrR(n: SNode, local: string): string | undefined {
  for (const a of n.attrs) {
    const c = a.name.indexOf(':')
    if (c < 0 || a.name.slice(c + 1) !== local) continue
    const u = nsOf(n, a.name.slice(0, c))
    if (u && NS_R.has(u)) return a.value
  }
  return undefined
}

/** Every attribute value in the relationships namespace of one element. */
function attrsR(n: SNode): string[] {
  const out: string[] = []
  for (const a of n.attrs) {
    const c = a.name.indexOf(':')
    if (c < 0) continue
    const u = nsOf(n, a.name.slice(0, c))
    if (u && NS_R.has(u)) out.push(a.value)
  }
  return out
}

function descendants(root: SNode, pick: (n: SNode) => boolean): SNode[] {
  const out: SNode[] = []
  const stack: SNode[] = [root]
  while (stack.length) {
    const n = stack.pop() as SNode
    if (pick(n)) out.push(n)
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i])
  }
  return out
}

interface Splice {
  start: number
  end: number
  text: string
}

function splice(text: string, edits: Splice[]): string {
  let out = text
  for (const e of [...edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end)
  return out
}

/** The start tag of a self-closing element opened for children: `<a b="1"/>` becomes `<a b="1">`. */
const openTagOf = (text: string, n: SNode): string => (n.selfClosing ? `${text.slice(n.start, n.openEnd - 2).trimEnd()}>` : text.slice(n.start, n.openEnd))

// ---------- names and relationships ----------

const dirOf = (part: string): string => (part.includes('/') ? part.slice(0, part.lastIndexOf('/')) : '')
const baseOf = (part: string): string => part.slice(part.lastIndexOf('/') + 1)
const relsName = (part: string): string => (part === '' ? '_rels/.rels' : dirOf(part) ? `${dirOf(part)}/_rels/${baseOf(part)}.rels` : `_rels/${part}.rels`)

/** Resolve a relationship target to a package part name (relative to the source's folder, or absolute); null otherwise. */
function resolvePart(baseDir: string, target: string): string | null {
  if (!target || target.length > 512 || target.includes('\\') || target.includes('\0') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target)) return null
  const path = target.split('#')[0]
  const out = path.startsWith('/') || !baseDir ? [] : baseDir.split('/')
  for (const seg of path.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (!out.length) return null
      out.pop()
    } else out.push(seg)
  }
  return out.length ? out.join('/') : null
}

/** `to` as a path relative to the folder `fromDir`. */
function relPath(fromDir: string, to: string): string {
  const a = fromDir ? fromDir.split('/') : []
  const b = to.split('/')
  let i = 0
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++
  return [...Array<string>(a.length - i).fill('..'), ...b.slice(i)].join('/')
}

interface Rel {
  id: string
  /** Last segment of the relationship type ("slide", "notesSlide", "image"). */
  type: string
  target: string | null
  external: boolean
  node: SNode
}

interface SlideRef {
  /** Package part name of the slide. */
  part: string
  /** The presentation relationship id. */
  rid: string
  /** p:sldId id. */
  id: number
  node: SNode
}

const escText = (s: string): string =>
  s
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '�')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '�')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

// ---------- the package ----------

class Deck {
  readonly names: Set<string>
  /** Every name ever present or added (lower case), so a fresh name never collides, even case-insensitively. */
  private readonly lower = new Set<string>()
  private readonly counters = new Map<string, number>()
  private readonly texts = new Map<string, string>()
  private readonly trees = new Map<string, SNode>()
  /** Existing XML parts whose text changed, and new XML parts. */
  private readonly changed = new Set<string>()
  private readonly addedXml = new Set<string>()
  private readonly bin = new Map<string, Buffer>()
  private readonly removed = new Set<string>()
  private xmlRead = 0
  private readonly budget: XmlBudget = { left: ELEMENTS_BUDGET }
  mainPart = ''
  private layoutPart: { part: string; blank: boolean } | null = null

  private constructor(
    private readonly buf: Buffer,
    private readonly zip: JSZip
  ) {
    this.names = new Set(Object.keys(zip.files).filter((n) => !zip.files[n].dir))
    for (const n of Object.keys(zip.files)) this.lower.add(n.toLowerCase())
  }

  static async open(buf: Buffer): Promise<Deck> {
    let zip: JSZip
    try {
      zip = await JSZip.loadAsync(buf)
    } catch {
      return refuse('The deck could not be opened as a zip package, so it was not edited. It may be damaged; ask the user for a fresh copy.')
    }
    const deck = new Deck(buf, zip)
    await deck.refuseSigned()
    await deck.findMain()
    return deck
  }

  has(name: string): boolean {
    return this.names.has(name)
  }

  // ---- reading ----

  /** The text of an XML part (current state), checked by xmlLite, or null when there is no such part. */
  async xml(name: string): Promise<string | null> {
    if (this.removed.has(name)) return null
    const hit = this.texts.get(name)
    if (hit !== undefined) return hit
    if (!this.names.has(name)) return null
    const f = this.zip.file(name)
    if (!f) return null
    this.xmlRead += zipEntrySize(this.buf, name) ?? 0
    if (this.xmlRead > OUTPUT_PPTX_PREVIEW_XML_MAX_BYTES) refuse(this.tooLarge())
    let s = await f.async('string')
    if (this.xmlRead + s.length > OUTPUT_PPTX_PREVIEW_XML_MAX_BYTES * 2) refuse(this.tooLarge())
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1)
    try {
      parseXml(s, {}, this.budget)
    } catch (e) {
      if (!(e instanceof XmlLiteError)) throw e
      if (this.budget.left < 0) refuse(this.tooLarge())
      return refuse('A part of this deck is not XML OrgAI can read safely (its name is listed below), so the deck was not edited. Ask the user to open and save it in PowerPoint, or make a new deck.', [name])
    }
    this.texts.set(name, s)
    return s
  }

  private tooLarge(): string {
    return `This deck's slide and relationship XML is larger than ${OUTPUT_PPTX_PREVIEW_XML_MAX_BYTES / 1024 / 1024} MB, so it was not edited. Split the work into a smaller deck.`
  }

  async tree(name: string): Promise<SNode | null> {
    const hit = this.trees.get(name)
    if (hit) return hit
    const s = await this.xml(name)
    if (s === null) return null
    let root: SNode
    try {
      root = parseSpans(s)
    } catch {
      return refuse('A part of this deck could not be read (its name is listed below), so the deck was not edited.', [name])
    }
    this.trees.set(name, root)
    return root
  }

  /** Text and tree of a part that must exist. */
  async need(name: string): Promise<{ text: string; root: SNode }> {
    const text = await this.xml(name)
    const root = await this.tree(name)
    if (text === null || !root) return refuse('A part this deck needs is missing (its name is listed below), so it was not edited.', [name])
    return { text, root }
  }

  async relsOf(part: string): Promise<Rel[]> {
    const name = relsName(part)
    if (!this.names.has(name) || this.removed.has(name)) return []
    const root = await this.tree(name)
    if (!root) return []
    const out: Rel[] = []
    const seen = new Set<string>()
    for (const r of root.children) {
      if (r.local !== 'Relationship') continue
      const id = attr(r, 'Id')
      if (!id || seen.has(id)) continue
      seen.add(id)
      const raw = attr(r, 'Target') ?? ''
      const external = (attr(r, 'TargetMode') ?? '').toLowerCase() === 'external'
      out.push({ id, type: (attr(r, 'Type') ?? '').split('/').pop() ?? '', external, target: external ? null : resolvePart(dirOf(part), raw), node: r })
    }
    return out
  }

  /** A signed package would have its signature silently broken by any edit. */
  async refuseSigned(): Promise<void> {
    let signed = [...this.lower].some((n) => n.startsWith('_xmlsignatures/'))
    if (!signed) {
      for (const r of await this.relsOf('')) {
        if ((attr(r.node, 'Type') ?? '').toLowerCase() === DIGITAL_SIGNATURE_ORIGIN) signed = true
      }
    }
    if (signed) refuse('This deck is digitally signed; editing it would break the signature. Ask the user to remove the signature or edit it in PowerPoint.')
  }

  private async findMain(): Promise<void> {
    const rels = await this.relsOf('')
    const main = rels.find((r) => r.type === 'officeDocument')?.target ?? 'ppt/presentation.xml'
    if (!this.names.has(main)) return refuse('This file has no presentation part, so it is not a deck OrgAI can edit.')
    const root = await this.tree(main)
    if (!root || root.local !== 'presentation') return refuse('This deck is not laid out like a PowerPoint presentation, so it was not edited.')
    this.mainPart = main
  }

  // ---- writing ----

  /** Replace the text of an existing or added XML part. */
  set(name: string, text: string): void {
    this.texts.set(name, text)
    this.trees.delete(name)
    if (!this.addedXml.has(name)) this.changed.add(name)
  }

  addXml(name: string, text: string): void {
    this.names.add(name)
    this.lower.add(name.toLowerCase())
    this.addedXml.add(name)
    this.texts.set(name, text)
    this.trees.delete(name)
  }

  addBinary(name: string, data: Buffer): void {
    this.names.add(name)
    this.lower.add(name.toLowerCase())
    this.bin.set(name, data)
  }

  remove(name: string): void {
    if (!this.names.has(name)) return
    this.names.delete(name)
    this.removed.add(name)
    this.texts.delete(name)
    this.trees.delete(name)
    this.changed.delete(name)
    this.addedXml.delete(name)
    this.bin.delete(name)
  }

  /** A part name nothing has used: `ppt/slides/slide` + number + `.xml` with the number above every existing one. */
  fresh(prefix: string, ext: string): string {
    const key = `${prefix}|${ext}`
    let next = this.counters.get(key)
    if (next === undefined) {
      const re = new RegExp(`^${prefix.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)${ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
      let max = 0
      for (const n of this.lower) {
        const m = re.exec(n)
        if (m) max = Math.max(max, Number(m[1]))
      }
      next = max + 1
    }
    for (;;) {
      const name = `${prefix}${next}${ext}`
      next++
      if (!this.lower.has(name.toLowerCase())) {
        this.counters.set(key, next)
        this.lower.add(name.toLowerCase())
        return name
      }
    }
  }

  /** A new relationship in `part`'s relationships (the part is created when it has none); returns the new id. */
  async addRel(part: string, type: string, target: string): Promise<string> {
    const name = relsName(part)
    const typeUri = `${REL}/${type}`
    if (!this.names.has(name)) {
      this.addXml(name, relsXml([{ id: 'rId1', type, target }]))
      return 'rId1'
    }
    const { text, root } = await this.need(name)
    const used = new Set(root.children.map((r) => attr(r, 'Id') ?? ''))
    let max = 0
    for (const id of used) {
      const m = /^rId(\d+)$/.exec(id)
      if (m) max = Math.max(max, Number(m[1]))
    }
    let n = max + 1
    while (used.has(`rId${n}`)) n++
    const id = `rId${n}`
    const p = root.prefix ? `${root.prefix}:` : ''
    const el = `<${p}Relationship Id="${id}" Type="${typeUri}" Target="${target.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"/>`
    this.set(name, this.insertInto(text, root, el))
    return id
  }

  async removeRel(part: string, id: string): Promise<void> {
    const name = relsName(part)
    const { text, root } = await this.need(name)
    const r = root.children.find((c) => c.local === 'Relationship' && attr(c, 'Id') === id)
    if (r) this.set(name, splice(text, [{ start: r.start, end: r.end, text: '' }]))
  }

  /** `child` appended as the last child of `root`. */
  insertInto(text: string, root: SNode, child: string): string {
    if (root.selfClosing) return splice(text, [{ start: root.start, end: root.end, text: `${openTagOf(text, root)}${child}</${root.full}>` }])
    return splice(text, [{ start: root.closeStart, end: root.closeStart, text: child }])
  }

  // ---- content types ----

  async addOverride(part: string, type: string): Promise<void> {
    const { text, root } = await this.need(CT_PART)
    const pn = `/${part}`
    const edits: Splice[] = []
    for (const o of root.children) {
      if (o.local === 'Override' && (attr(o, 'PartName') ?? '').toLowerCase() === pn.toLowerCase()) {
        if (attr(o, 'ContentType') === type) return
        edits.push({ start: o.start, end: o.end, text: '' })
      }
    }
    let next = splice(text, edits)
    if (edits.length) {
      const again = parseSpans(next)
      next = this.insertInto(next, again, `<Override PartName="${pn}" ContentType="${type}"/>`)
    } else next = this.insertInto(text, root, `<Override PartName="${pn}" ContentType="${type}"/>`)
    this.set(CT_PART, next)
  }

  /** A Default for the extension, or (when the extension is declared with another type) an Override for the part. */
  async ensureMediaType(part: string, ext: string, type: string): Promise<void> {
    const { text, root } = await this.need(CT_PART)
    const d = root.children.find((c) => c.local === 'Default' && (attr(c, 'Extension') ?? '').toLowerCase() === ext.toLowerCase())
    if (d) {
      if ((attr(d, 'ContentType') ?? '').toLowerCase() === type) return
      await this.addOverride(part, type)
      return
    }
    this.set(CT_PART, this.insertInto(text, root, `<Default Extension="${ext}" ContentType="${type}"/>`))
  }

  async removeOverrides(parts: string[]): Promise<void> {
    if (!parts.length) return
    const { text, root } = await this.need(CT_PART)
    const gone = new Set(parts.map((p) => `/${p}`.toLowerCase()))
    const edits: Splice[] = []
    for (const o of root.children) if (o.local === 'Override' && gone.has((attr(o, 'PartName') ?? '').toLowerCase())) edits.push({ start: o.start, end: o.end, text: '' })
    if (edits.length) this.set(CT_PART, splice(text, edits))
  }

  // ---- the presentation ----

  async slideList(): Promise<SlideRef[]> {
    const { root } = await this.need(this.mainPart)
    const rels = await this.relsOf(this.mainPart)
    const out: SlideRef[] = []
    const seen = new Set<string>()
    for (const s of kids(kid(root, NS_P, 'sldIdLst'), NS_P, 'sldId')) {
      const rid = attrR(s, 'id') ?? ''
      const rel = rels.find((r) => r.id === rid)
      if (!rel || rel.type !== 'slide' || !rel.target || !this.names.has(rel.target)) {
        return refuse(`This deck's slide list has an entry (number ${out.length + 1}) that points to no slide part, so slide numbers cannot be trusted and it was not edited. Ask the user to open and save it in PowerPoint.`)
      }
      if (seen.has(rel.target)) return refuse('This deck lists the same slide part more than once, so slide numbers are ambiguous and it was not edited. Ask the user to open and save it in PowerPoint.')
      seen.add(rel.target)
      out.push({ part: rel.target, rid, id: Number(attr(s, 'id')), node: s })
    }
    return out
  }

  async slideSize(): Promise<{ W: number; H: number }> {
    const { root } = await this.need(this.mainPart)
    const sz = kid(root, NS_P, 'sldSz')
    const W = sz ? Number(attr(sz, 'cx')) : 0
    const H = sz ? Number(attr(sz, 'cy')) : 0
    if (!(W > 0 && H > 0 && W <= 1e9 && H <= 1e9) || !Number.isInteger(W) || !Number.isInteger(H)) return refuse("This deck's slide size is missing or not valid, so new slides cannot be drawn and it was not edited.")
    return { W, H }
  }

  async notesMaster(): Promise<string | null> {
    const { root } = await this.need(this.mainPart)
    const rels = await this.relsOf(this.mainPart)
    const nm = kid(kid(root, NS_P, 'notesMasterIdLst'), NS_P, 'notesMasterId')
    const rid = nm ? attrR(nm, 'id') : undefined
    const rel = rid ? rels.find((r) => r.id === rid) : undefined
    if (rel?.type === 'notesMaster' && rel.target && this.names.has(rel.target)) return rel.target
    const any = rels.find((r) => r.type === 'notesMaster' && r.target && this.names.has(r.target))
    return any?.target ?? null
  }

  async transitional(): Promise<boolean> {
    const { root } = await this.need(this.mainPart)
    return uriOf(root) === NS_P_TRANSITIONAL
  }

  /** The layout new slides use: the first master's blank-type layout, else its first layout. */
  async pickLayout(): Promise<{ part: string; blank: boolean }> {
    if (this.layoutPart) return this.layoutPart
    const { root } = await this.need(this.mainPart)
    const rels = await this.relsOf(this.mainPart)
    const m = kid(kid(root, NS_P, 'sldMasterIdLst'), NS_P, 'sldMasterId')
    const mrel = m ? rels.find((r) => r.id === attrR(m, 'id') && r.type === 'slideMaster') : rels.find((r) => r.type === 'slideMaster')
    const masterPart = mrel?.target
    if (!masterPart || !this.names.has(masterPart)) return refuse('This deck has no slide master, so new slides cannot be added to it.')
    const master = (await this.need(masterPart)).root
    const mrels = (await this.relsOf(masterPart)).filter((r) => r.type === 'slideLayout' && r.target && this.names.has(r.target))
    const ordered: string[] = []
    for (const l of kids(kid(master, NS_P, 'sldLayoutIdLst'), NS_P, 'sldLayoutId')) {
      const t = mrels.find((r) => r.id === attrR(l, 'id'))?.target
      if (t && !ordered.includes(t)) ordered.push(t)
    }
    for (const r of mrels) if (r.target && !ordered.includes(r.target)) ordered.push(r.target)
    if (!ordered.length) return refuse("This deck's slide master has no layouts, so new slides cannot be added to it.")
    for (const part of ordered.slice(0, LAYOUTS_READ_MAX)) {
      const l = (await this.need(part)).root
      if (attr(l, 'type') === 'blank') return (this.layoutPart = { part, blank: true })
    }
    return (this.layoutPart = { part: ordered[0], blank: false })
  }

  // ---- reachability through relationships ----

  /** Parts reachable from the package root. `skip` ignores one relationship (the one being removed). */
  async reach(skip?: { source: string; relId: string }): Promise<{ set: Set<string>; via: Map<string, string[]> }> {
    const set = new Set<string>()
    const via = new Map<string, string[]>()
    const queue: string[] = ['']
    const visited = new Set<string>([''])
    while (queue.length) {
      const source = queue.shift() as string
      for (const r of await this.relsOf(source)) {
        if (skip && skip.source === source && skip.relId === r.id) continue
        if (!r.target || !this.names.has(r.target)) continue
        set.add(r.target)
        const v = via.get(r.target)
        if (v) v.push(source)
        else via.set(r.target, [source])
        if (!visited.has(r.target)) {
          visited.add(r.target)
          queue.push(r.target)
        }
      }
    }
    return { set, via }
  }

  // ---- result ----

  async finish(): Promise<Buffer> {
    // everything that was written must still be well-formed XML
    for (const name of [...this.changed, ...this.addedXml]) {
      const s = this.texts.get(name)
      if (s === undefined) continue
      try {
        parseXml(s, {}, { left: ELEMENTS_BUDGET })
      } catch {
        return refuse('The edit would have produced a part that is not valid XML (its name is listed below), so nothing was changed. Try a smaller or simpler edit.', [name])
      }
    }
    for (const name of this.removed) this.zip.remove(name)
    for (const name of this.changed) {
      const old = this.zip.files[name]
      this.zip.file(name, this.texts.get(name) as string, { date: old?.date, createFolders: false, compression: 'DEFLATE' })
    }
    const now = new Date()
    for (const name of this.addedXml) this.zip.file(name, this.texts.get(name) as string, { date: now, createFolders: false, compression: 'DEFLATE' })
    for (const [name, data] of this.bin) this.zip.file(name, data, { date: now, createFolders: false, compression: 'STORE' })
    const out = await this.zip.generateAsync({ type: 'nodebuffer', platform: 'DOS', compression: 'DEFLATE', compressionOptions: { level: 6 } })
    if (out.length > OUTPUT_PPTX_TOTAL_MAX_BYTES) return refuse(`The edited deck would be larger than ${OUTPUT_PPTX_TOTAL_MAX_BYTES / 1024 / 1024} MB, so nothing was changed.`)
    const problem = zipInfo(out).problem ?? zipVerifyEntries(out)
    if (problem) return refuse('The edited package did not pass OrgAI\'s own zip check, so nothing was changed. Try a smaller edit.', [problem])
    return out
  }
}

// ---------- replace_text ----------

type Item = { br: true } | { text: string }

function normalise(items: Item[]): Item[] {
  const out: Item[] = []
  for (const it of items) {
    if ('br' in it) out.push(it)
    else if (it.text) {
      const last = out[out.length - 1]
      if (last && 'text' in last) last.text += it.text
      else out.push({ text: it.text })
    }
  }
  return out
}

interface Run {
  node: SNode
  rPr: SNode | null
  t: SNode
  text: string
}

function rawText(src: string, t: SNode): string | null {
  if (t.selfClosing) return ''
  const raw = src.slice(t.openEnd, t.closeStart)
  if (raw.indexOf('<') < 0) return decodeXmlText(raw)
  let out = ''
  let i = 0
  while (i < raw.length) {
    const lt = raw.indexOf('<', i)
    if (lt < 0) {
      out += decodeXmlText(raw.slice(i))
      break
    }
    out += decodeXmlText(raw.slice(i, lt))
    if (raw.startsWith('<![CDATA[', lt)) {
      const e = raw.indexOf(']]>', lt + 9)
      if (e < 0) return null
      out += raw.slice(lt + 9, e)
      i = e + 3
    } else if (raw.startsWith('<!--', lt)) {
      const e = raw.indexOf('-->', lt + 4)
      if (e < 0) return null
      i = e + 3
    } else return null
  }
  return out
}

function runOf(src: string, node: SNode): Run | null {
  let rPr: SNode | null = null
  let t: SNode | null = null
  for (const c of node.children) {
    if (isEl(c, NS_A, 'rPr') && !rPr) rPr = c
    else if (isEl(c, NS_A, 't') && !t) t = c
    else return null
  }
  if (!t || t.children.length) return null
  const text = rawText(src, t)
  return text === null ? null : { node, rPr, t, text }
}

/** Everything replace_text needs about one paragraph: its edits and how many matches it counted. */
function editParagraph(src: string, p: SNode, find: string, repl: Item[], counted: boolean, out: Splice[]): number {
  const segments: Run[][] = []
  let current: Run[] = []
  let opaque = false
  let hasEnd = false
  const flush = (): void => {
    if (current.length) segments.push(current)
    current = []
  }
  for (const c of p.children) {
    if (isEl(c, NS_A, 'pPr') || isEl(c, NS_A, 'extLst')) continue
    if (isEl(c, NS_A, 'endParaRPr')) {
      hasEnd = true
      continue
    }
    const run = isEl(c, NS_A, 'r') ? runOf(src, c) : null
    if (run) current.push(run)
    else {
      opaque = true
      flush()
    }
  }
  flush()
  const total = segments.reduce((n, s) => n + s.length, 0)
  let matches = 0
  const done: { run: Run; xml: string | null }[] = []
  for (const seg of segments) {
    const segText = seg.map((r) => r.text).join('')
    if (segText.indexOf(find) < 0) continue
    const found: { s: number; e: number }[] = []
    for (let at = segText.indexOf(find); at >= 0; at = segText.indexOf(find, at + find.length)) found.push({ s: at, e: at + find.length })
    matches += found.length
    let rs = 0
    for (const run of seg) {
      const re = rs + run.text.length
      if (re === rs) continue
      const items: Item[] = []
      let cursor = rs
      for (const m of found) {
        if (m.s >= re || m.e <= rs) continue
        if (m.s >= rs) {
          items.push({ text: segText.slice(cursor, m.s) })
          for (const it of repl) items.push('br' in it ? { br: true } : { text: it.text })
        }
        cursor = Math.max(cursor, Math.min(m.e, re))
      }
      items.push({ text: segText.slice(cursor, re) })
      const next = normalise(items)
      const was = normalise([{ text: run.text }])
      const same = next.length === was.length && next.every((it, i) => ('br' in it ? 'br' in was[i] : 'text' in was[i] && it.text === (was[i] as { text: string }).text))
      if (!same) {
        const px = run.node.prefix ? `${run.node.prefix}:` : ''
        const rPr = run.rPr ? src.slice(run.rPr.start, run.rPr.end) : ''
        const tOpen = openTagOf(src, run.t)
        const xml = next
          .map((it) =>
            'br' in it
              ? rPr
                ? `<${px}br>${rPr}</${px}br>`
                : `<${px}br/>`
              : `${src.slice(run.node.start, run.node.openEnd)}${rPr}${tOpen}${escText(it.text)}</${run.t.full}>${src.slice(run.node.closeStart, run.node.end)}`
          )
          .join('')
        done.push({ run, xml: next.length ? xml : null })
      }
      rs = re
    }
  }
  if (!done.length) return counted ? matches : 0
  const emptied = done.filter((d) => d.xml === null)
  const allGone = emptied.length === total && !opaque && !hasEnd && done.length === total
  for (const d of done) {
    let text = d.xml ?? ''
    if (d.xml === null && allGone && d === emptied[0] && d.run.rPr) {
      // a paragraph left with no text keeps the first run's formatting as its end-of-paragraph properties
      const r = d.run.rPr
      const raw = src.slice(r.start, r.end)
      const px = r.prefix ? `${r.prefix}:` : ''
      text = raw.replace(`<${r.full}`, `<${px}endParaRPr`).replace(new RegExp(`</${r.full.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}>$`), `</${px}endParaRPr>`)
    }
    out.push({ start: d.run.node.start, end: d.run.node.end, text })
  }
  return counted ? matches : 0
}

function paragraphsOf(root: SNode): { p: SNode; fallback: boolean }[] {
  const out: { p: SNode; fallback: boolean }[] = []
  const stack: { n: SNode; fb: boolean }[] = [{ n: root, fb: false }]
  while (stack.length) {
    const { n, fb } = stack.pop() as { n: SNode; fb: boolean }
    if (isEl(n, NS_A, 'p')) {
      out.push({ p: n, fallback: fb })
      continue
    }
    const nfb = fb || (n.local === 'Fallback' && uriOf(n) === NS_MC)
    for (let i = n.children.length - 1; i >= 0; i--) stack.push({ n: n.children[i], fb: nfb })
  }
  return out.sort((a, b) => a.p.start - b.p.start)
}

// ---------- the operations ----------

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

function slideNumber(v: unknown, count: number, label: string): number {
  if (!isInt(v) || v < 1 || v > count) return refuse(`${label}: slide must be a whole number from 1 to ${count}; the deck has ${plural(count, 'slide')}.`)
  return v
}

function textArg(v: unknown, what: string, label: string, min: number): string {
  if (typeof v !== 'string') return refuse(`${label}: ${what} must be text.`)
  if (v.length < min) return refuse(`${label}: ${what} cannot be empty.`)
  if (v.length > EDIT_DOCUMENT_TEXT_MAX_CHARS) return refuse(`${label}: ${what} is longer than ${EDIT_DOCUMENT_TEXT_MAX_CHARS} characters.`)
  const hidden = hiddenCharProblem(`${label} ${what}`, v, { prose: true })
  if (hidden) return refuse(hidden)
  if (LONE_SURROGATE.test(v)) return refuse(`${label}: ${what} has a broken character (an unpaired surrogate); remove it.`)
  return v
}

async function opReplace(deck: Deck, op: Extract<PptxEditOperation, { op: 'replace_text' }>, label: string): Promise<{ line: string; replaced: number }> {
  const find = textArg(op.find, 'find', label, 1)
  const replaceRaw = textArg(op.replace, 'replace', label, 0)
  if (/[\r\n]/.test(find)) return refuse(`${label}: find cannot hold a line break, because a match never crosses paragraphs. Search for the text of one line.`)
  if (op.expectCount !== undefined && (!isInt(op.expectCount) || op.expectCount < 0 || op.expectCount > EDIT_DOCUMENT_REPLACEMENTS_MAX)) {
    return refuse(`${label}: expectCount must be a whole number from 0 to ${EDIT_DOCUMENT_REPLACEMENTS_MAX}.`)
  }
  const slides = await deck.slideList()
  let targets = slides
  if (op.slide !== undefined) targets = [slides[slideNumber(op.slide, slides.length, label) - 1]]
  const lines = replaceRaw.replace(/\r\n?/g, '\n').split('\n')
  const repl: Item[] = []
  lines.forEach((l, i) => {
    if (i > 0) repl.push({ br: true })
    repl.push({ text: l })
  })
  const results: { part: string; text: string }[] = []
  let count = 0
  let touched = 0
  for (const ref of targets) {
    const { text, root } = await deck.need(ref.part)
    const edits: Splice[] = []
    let here = 0
    for (const { p, fallback } of paragraphsOf(root)) {
      here += editParagraph(text, p, find, repl, !fallback, edits)
      if (count + here > EDIT_DOCUMENT_REPLACEMENTS_MAX) return refuse(`${label}: the find text matches more than ${EDIT_DOCUMENT_REPLACEMENTS_MAX} times. Make it more specific or limit it to one slide.`)
      if (edits.length * (replaceRaw.length + 80) > GROW_MAX_BYTES) return refuse(`${label}: the replacements would make a slide larger than ${GROW_MAX_BYTES / 1024 / 1024} MB.`)
    }
    if (edits.length) results.push({ part: ref.part, text: splice(text, edits) })
    if (here) touched++
    count += here
  }
  const where = op.slide !== undefined ? `slide ${op.slide}` : `any of the ${plural(slides.length, 'slide')}`
  if (count === 0) {
    return refuse(`${label}: the find text was not found on ${where}. Matching is exact and case-sensitive and works inside one paragraph; speaker notes, layouts, masters, charts and SmartArt are not searched.`)
  }
  if (op.expectCount !== undefined && op.expectCount !== count) {
    return refuse(`${label}: expectCount is ${op.expectCount} but the find text matches ${count} time${count === 1 ? '' : 's'} on ${where}; nothing was changed. Check the number or make find more specific.`)
  }
  for (const r of results) deck.set(r.part, r.text)
  return { line: `Replaced ${plural(count, 'match', 'matches')} on ${plural(touched, 'slide')}.`, replaced: count }
}

async function opAppend(deck: Deck, op: Extract<PptxEditOperation, { op: 'append_slides' }>, label: string, images: DeckImageReader): Promise<{ line: string; notes: string[] }> {
  if (!Array.isArray(op.slides) || !op.slides.length) return refuse(`${label}: slides must be a list with at least one slide.`)
  const existing = await deck.slideList()
  if (existing.length + op.slides.length > OUTPUT_PPTX_MAX_SLIDES) {
    return refuse(`${label}: the deck has ${plural(existing.length, 'slide')} and this adds ${op.slides.length}; a deck can have at most ${OUTPUT_PPTX_MAX_SLIDES} slides.`)
  }
  if (!(await deck.transitional())) return refuse(`${label}: this deck uses the strict Office namespaces, so OrgAI does not add slides to it. Make a new deck with produce_output.`)
  let slides: NSlide[]
  try {
    slides = validateSlideList(op.slides, images)
  } catch (e) {
    return refuse(`${label}: ${e instanceof Error ? e.message : 'the slides are not valid.'}`)
  }
  const notesMaster = await deck.notesMaster()
  if (!notesMaster && slides.some((s) => s.notes?.some((l) => l.trim()))) {
    return refuse(`${label}: this deck has no notes master, so speaker notes cannot be added to new slides. Leave the notes out (the user can add them in PowerPoint) or make a new deck with produce_output.`)
  }
  const { W, H } = await deck.slideSize()
  const layout = await deck.pickLayout()
  const mainDir = dirOf(deck.mainPart)
  const mediaByHash = new Map<string, string>()
  const firstNo = existing.length + 1
  for (const s of slides) {
    const slidePart = deck.fresh('ppt/slides/slide', '.xml')
    const relList: { id: string; type: string; target: string }[] = [{ id: 'rId1', type: 'slideLayout', target: relPath(dirOf(slidePart), layout.part) }]
    const ridOf = new Map<string, string>()
    const newMedia: { name: string; ext: string; type: string }[] = []
    const xml = renderSlideXml(s, {
      W,
      H,
      addImage: (data, type) => {
        const key = createHash('sha256').update(data).digest('hex')
        let name = mediaByHash.get(key)
        if (!name) {
          const ext = type === 'jpeg' ? 'jpg' : type
          name = deck.fresh('ppt/media/image', `.${ext}`)
          mediaByHash.set(key, name)
          deck.addBinary(name, data)
          newMedia.push({ name, ext, type: `image/${type}` })
        }
        let rid = ridOf.get(name)
        if (!rid) {
          rid = `rId${relList.length + 1}`
          relList.push({ id: rid, type: 'image', target: relPath(dirOf(slidePart), name) })
          ridOf.set(name, rid)
        }
        return rid
      }
    })
    if (s.notes?.some((l) => l.trim()) && notesMaster) {
      const notesPart = deck.fresh('ppt/notesSlides/notesSlide', '.xml')
      relList.push({ id: `rId${relList.length + 1}`, type: 'notesSlide', target: relPath(dirOf(slidePart), notesPart) })
      deck.addXml(notesPart, notesSlideXml(s.notes))
      deck.addXml(
        relsName(notesPart),
        relsXml([
          { id: 'rId1', type: 'notesMaster', target: relPath(dirOf(notesPart), notesMaster) },
          { id: 'rId2', type: 'slide', target: relPath(dirOf(notesPart), slidePart) }
        ])
      )
      await deck.addOverride(notesPart, `${PML_CT}.notesSlide+xml`)
    }
    deck.addXml(slidePart, xml)
    deck.addXml(relsName(slidePart), relsXml(relList))
    await deck.addOverride(slidePart, `${PML_CT}.slide+xml`)
    for (const m of newMedia) await deck.ensureMediaType(m.name, m.ext, m.type)
    const rid = await deck.addRel(deck.mainPart, 'slide', relPath(mainDir, slidePart))
    await addSldId(deck, rid)
  }
  const total = existing.length + slides.length
  const range = slides.length === 1 ? `slide ${firstNo}` : `slides ${firstNo} to ${total}`
  return {
    line: `Appended ${plural(slides.length, 'slide')} (now ${range}; the deck has ${plural(total, 'slide')}).`,
    notes: [
      layout.blank
        ? "New slides use the deck's blank layout, with text boxes and tables placed by OrgAI and fonts and accent colour taken from the deck's theme."
        : "The deck has no blank layout, so new slides use the first layout of its first master, with text boxes and tables placed by OrgAI and fonts and accent colour taken from the deck's theme."
    ]
  }
}

/** Add one `p:sldId` to the end of the slide list (and to the last section, when the deck has sections). */
async function addSldId(deck: Deck, rid: string): Promise<void> {
  const { text, root } = await deck.need(deck.mainPart)
  const lst = kid(root, NS_P, 'sldIdLst')
  let max = 255
  for (const s of kids(lst, NS_P, 'sldId')) max = Math.max(max, Number(attr(s, 'id')) || 0)
  for (const s of descendants(root, (n) => n.local === 'sldId' && n.parent?.local === 'sldIdLst' && n.parent.parent?.local === 'section')) max = Math.max(max, Number(attr(s, 'id')) || 0)
  const id = max + 1
  if (id > 2147483647) refuse('This deck has no slide ids left for new slides, so it was not edited.')
  const edits: Splice[] = []
  // r: prefix visible at the list, else declared on the element itself
  const probe = lst ?? root
  let rPrefix = ''
  for (let n: SNode | null = probe; n && !rPrefix; n = n.parent) {
    for (const [pfx, uri] of Object.entries(n.decl)) if (pfx && NS_R.has(uri) && nsOf(probe, pfx) === uri) rPrefix = pfx
  }
  const rAttr = rPrefix ? `${rPrefix}:id="${rid}"` : `xmlns:r="${NS_R_TRANSITIONAL}" r:id="${rid}"`
  if (lst) {
    const px = lst.prefix ? `${lst.prefix}:` : ''
    const el = `<${px}sldId id="${id}" ${rAttr}/>`
    edits.push(lst.selfClosing ? { start: lst.start, end: lst.end, text: `${openTagOf(text, lst)}${el}</${lst.full}>` } : { start: lst.closeStart, end: lst.closeStart, text: el })
  } else {
    const sz = kid(root, NS_P, 'sldSz')
    if (!sz) return refuse('This deck has no slide size, so new slides cannot be added to it.')
    const px = root.prefix ? `${root.prefix}:` : ''
    edits.push({ start: sz.start, end: sz.start, text: `<${px}sldIdLst><${px}sldId id="${id}" ${rAttr}/></${px}sldIdLst>` })
  }
  // sections: the new slide joins the last section
  const sections = descendants(root, (n) => n.local === 'section' && n.parent?.local === 'sectionLst' && uriOf(n) === NS_P14)
  const last = sections[sections.length - 1]
  if (last) {
    const sl = last.children.find((c) => c.local === 'sldIdLst' && uriOf(c) === NS_P14)
    const px = last.prefix ? `${last.prefix}:` : ''
    if (sl) {
      const el = `<${sl.prefix ? `${sl.prefix}:` : ''}sldId id="${id}"/>`
      edits.push(sl.selfClosing ? { start: sl.start, end: sl.end, text: `${openTagOf(text, sl)}${el}</${sl.full}>` } : { start: sl.closeStart, end: sl.closeStart, text: el })
    } else if (last.selfClosing) {
      edits.push({ start: last.start, end: last.end, text: `${openTagOf(text, last)}<${px}sldIdLst><${px}sldId id="${id}"/></${px}sldIdLst></${last.full}>` })
    } else {
      edits.push({ start: last.closeStart, end: last.closeStart, text: `<${px}sldIdLst><${px}sldId id="${id}"/></${px}sldIdLst>` })
    }
  }
  deck.set(deck.mainPart, splice(text, edits))
}

async function opDelete(deck: Deck, op: Extract<PptxEditOperation, { op: 'delete_slide' }>, label: string): Promise<{ line: string; notes: string[] }> {
  const slides = await deck.slideList()
  const n = slideNumber(op.slide, slides.length, label)
  if (slides.length === 1) return refuse(`${label}: this is the only slide, and a deck needs at least one. Add the new slides first, then delete this one.`)
  const ref = slides[n - 1]
  const { text, root } = await deck.need(deck.mainPart)
  // custom shows list slides by relationship id
  for (const show of descendants(root, (x) => x.local === 'custShow' && NS_P.has(uriOf(x)))) {
    if (descendants(show, (x) => x.local === 'sld' && attrR(x, 'id') === ref.rid).length) {
      return refuse(`${label}: slide ${n} is part of a custom show (named below), so deleting it would change that show. Remove it from the show in PowerPoint first.`, [attr(show, 'name') ?? ''])
    }
  }
  for (const x of descendants(root, () => true)) {
    if (x === ref.node) continue
    if (attrsR(x).includes(ref.rid)) return refuse(`${label}: the presentation refers to slide ${n} somewhere besides the slide list (an element named ${x.local}), so it was not deleted. Remove that reference in PowerPoint first.`)
  }
  const before = await deck.reach()
  const after = await deck.reach({ source: deck.mainPart, relId: ref.rid })
  if (after.set.has(ref.part)) {
    const by = (after.via.get(ref.part) ?? []).filter((s) => s !== ref.part)
    const from = by.map((s) => slides.findIndex((x) => x.part === s)).find((i) => i >= 0)
    if (from !== undefined) return refuse(`${label}: slide ${from + 1} links to slide ${n} (a hyperlink or action), so deleting it would leave a broken link. Change that link in PowerPoint first.`)
    return refuse(`${label}: another part of the deck (named below) refers to slide ${n}, so deleting it would leave a broken reference. Remove that reference in PowerPoint first.`, by.filter(Boolean))
  }
  const orphans = [...before.set].filter((p) => !after.set.has(p))
  // the presentation: slide list entry, sections, relationship
  const edits: Splice[] = [{ start: ref.node.start, end: ref.node.end, text: '' }]
  for (const s of descendants(root, (x) => x.local === 'sldId' && x.parent?.local === 'sldIdLst' && x.parent.parent?.local === 'section' && uriOf(x) === NS_P14)) {
    if (Number(attr(s, 'id')) === ref.id) edits.push({ start: s.start, end: s.end, text: '' })
  }
  deck.set(deck.mainPart, splice(text, edits))
  await deck.removeRel(deck.mainPart, ref.rid)
  const gone: string[] = []
  for (const part of orphans) {
    gone.push(part)
    deck.remove(part)
    deck.remove(relsName(part))
  }
  await deck.removeOverrides(gone)
  const notesPages = gone.filter((p) => /^ppt\/notesSlides\//i.test(p)).length
  const media = gone.filter((p) => /^ppt\/media\//i.test(p)).length
  const other = gone.length - 1 - notesPages - media
  const also = [notesPages ? 'its notes page' : '', media ? plural(media, 'media file') : '', other > 0 ? plural(other, 'other part') : ''].filter(Boolean)
  return {
    line: `Deleted slide ${n}; the slides after it moved up by one.`,
    notes: also.length ? [`Deleting slide ${n} also removed ${also.join(', ')} that only that slide used.`] : []
  }
}

function notesParagraphs(lines: string[], px: string, declare: string): string {
  return lines
    .map((l) => (l ? `<${px}p${declare}><${px}r><${px}rPr lang="en-US" dirty="0"/><${px}t>${escText(l)}</${px}t></${px}r></${px}p>` : `<${px}p${declare}><${px}endParaRPr lang="en-US" dirty="0"/></${px}p>`))
    .join('')
}

async function opNotes(deck: Deck, op: Extract<PptxEditOperation, { op: 'set_notes' }>, label: string): Promise<string> {
  const slides = await deck.slideList()
  const n = slideNumber(op.slide, slides.length, label)
  const notes = textArg(op.notes, 'notes', label, 0)
  const lines = notes.replace(/\r\n?/g, '\n').split('\n')
  const clear = notes === ''
  const ref = slides[n - 1]
  const rels = await deck.relsOf(ref.part)
  const rel = rels.find((r) => r.type === 'notesSlide' && r.target && deck.has(r.target))
  if (!rel?.target) {
    if (clear) return `Slide ${n} has no notes, so there was nothing to clear.`
    const master = await deck.notesMaster()
    if (!master) return refuse(`${label}: this deck has no notes master, so speaker notes cannot be added. Ask the user to add notes in PowerPoint, or make a new deck with produce_output.`)
    if (!(await deck.transitional())) return refuse(`${label}: this deck uses the strict Office namespaces, so OrgAI does not add notes pages to it.`)
    const part = deck.fresh('ppt/notesSlides/notesSlide', '.xml')
    deck.addXml(part, notesSlideXml(lines))
    deck.addXml(
      relsName(part),
      relsXml([
        { id: 'rId1', type: 'notesMaster', target: relPath(dirOf(part), master) },
        { id: 'rId2', type: 'slide', target: relPath(dirOf(part), ref.part) }
      ])
    )
    await deck.addOverride(part, `${PML_CT}.notesSlide+xml`)
    await deck.addRel(ref.part, 'notesSlide', relPath(dirOf(ref.part), part))
    return `Set the notes of slide ${n} (${plural(lines.length, 'line')}).`
  }
  const { text, root } = await deck.need(rel.target)
  const tree = kid(root, NS_P, 'cSld')
  const sp = kids(kid(tree, NS_P, 'spTree'), NS_P, 'sp').find((s) => {
    const ph = kid(kid(kid(s, NS_P, 'nvSpPr'), NS_P, 'nvPr'), NS_P, 'ph')
    return !!ph && attr(ph, 'type') === 'body'
  })
  const body = kid(sp, NS_P, 'txBody')
  if (!sp || !body) return refuse(`${label}: the notes page of slide ${n} has no notes text box to fill, so it was not changed. Edit it in PowerPoint.`)
  const ps = kids(body, NS_A, 'p')
  const sample = body.children.find((c) => NS_A.has(uriOf(c)))
  const px = sample ? (sample.prefix ? `${sample.prefix}:` : '') : 'a:'
  const declare = sample ? '' : ` xmlns:a="${[...NS_A][0]}"`
  const xml = notesParagraphs(clear ? [''] : lines, px, declare)
  let next: string
  if (ps.length) next = splice(text, [{ start: ps[0].start, end: ps[ps.length - 1].end, text: xml }])
  else if (body.selfClosing) next = splice(text, [{ start: body.start, end: body.end, text: `${openTagOf(text, body)}${xml}</${body.full}>` }])
  else next = splice(text, [{ start: body.closeStart, end: body.closeStart, text: xml }])
  deck.set(rel.target, next)
  return clear ? `Cleared the notes of slide ${n}.` : `Set the notes of slide ${n} (${plural(lines.length, 'line')}).`
}

// ---------- entry ----------

/**
 * Apply `ops` to the deck in `buf` and return the new bytes. Throws EditRefusal (nothing changed) on any problem.
 * `images` is the only way a new slide's image is read.
 */
export async function editPptx(buf: Buffer, ops: PptxEditOperation[], images: DeckImageReader): Promise<EditResult> {
  if (!Array.isArray(ops) || !ops.length) return refuse('No operations were given.')
  if (ops.length > EDIT_DOCUMENT_OPERATIONS_MAX) return refuse(`At most ${EDIT_DOCUMENT_OPERATIONS_MAX} operations can be given in one call.`)
  const deck = await Deck.open(buf)
  const summary: string[] = []
  const notes: string[] = []
  let searched = false
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i] as PptxEditOperation | null
    const name = typeof op?.op === 'string' ? op.op : 'unknown'
    const label = opLabel(i, /^[a-z_]{1,32}$/.test(name) ? name : 'unknown')
    if (!op || typeof op !== 'object') return refuse(`${label} must be an object.`)
    switch (op.op) {
      case 'replace_text': {
        summary.push((await opReplace(deck, op, label)).line)
        searched = true
        break
      }
      case 'append_slides': {
        const r = await opAppend(deck, op, label, images)
        summary.push(r.line)
        for (const n of r.notes) if (!notes.includes(n)) notes.push(n)
        break
      }
      case 'delete_slide': {
        const r = await opDelete(deck, op, label)
        summary.push(r.line)
        notes.push(...r.notes)
        break
      }
      case 'set_notes':
        summary.push(await opNotes(deck, op, label))
        break
      default:
        return refuse(`${label} is not an operation for a deck (use replace_text, append_slides, delete_slide or set_notes).`)
    }
  }
  if (searched) notes.push('replace_text searches the text of slide shapes, tables and groups only; speaker notes, layouts, masters, charts and SmartArt are not searched.')
  return { buffer: await deck.finish(), summary, notes }
}
