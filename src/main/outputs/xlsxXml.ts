/**
 * Offset scanner and text helpers for the part-level xlsx editor (editXlsx.ts and its xlsx*.ts helpers). Every part
 * is first accepted by xmlLite.parseXml (no DOCTYPE, no entities, caps); the scanner then runs only over that validated
 * text to learn where elements start and end, so an edit can be a splice of a few spans and everything else stays byte
 * for byte. Nothing here re-serialises a part. Element names are matched by local name; the prefix is kept so new
 * elements can be written with the prefix the file already uses.
 */
import { decodeXmlText } from './xmlLite'
import { EditRefusal } from './editCommon'

export const BROKEN = 'A part of this workbook could not be read as XML well enough to edit it safely; nothing was changed.'

export interface Node {
  /** Local name. */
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
}

const broken = (): never => {
  throw new EditRefusal(BROKEN)
}

/** The direct children of the content [from, to) as nodes (their own children are not scanned). */
export function scanChildren(text: string, from: number, to: number): Node[] {
  const out: Node[] = []
  let depth = 0
  let cur: Node | null = null
  let i = from
  while (i < to) {
    const lt = text.indexOf('<', i)
    if (lt < 0 || lt >= to) break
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
      if (gt < 0 || depth === 0) return broken()
      depth--
      if (depth === 0 && cur) {
        cur.closeStart = lt
        cur.end = gt + 1
        cur = null
      }
      i = gt + 1
      continue
    }
    let j = lt + 1
    while (j < to) {
      const c = text.charCodeAt(j)
      if (c <= 32 || c === 47 || c === 62) break
      j++
    }
    const full = text.slice(lt + 1, j)
    let q = 0
    while (j < to) {
      const c = text.charCodeAt(j)
      if (q) {
        if (c === q) q = 0
      } else if (c === 34 || c === 39) q = c
      else if (c === 62) break
      j++
    }
    if (j >= to) broken()
    const selfClose = text.charCodeAt(j - 1) === 47
    if (depth === 0) {
      const colon = full.indexOf(':')
      cur = {
        name: colon < 0 ? full : full.slice(colon + 1),
        prefix: colon < 0 ? '' : full.slice(0, colon),
        start: lt,
        openEnd: j + 1,
        closeStart: j + 1,
        end: j + 1,
        selfClose
      }
      out.push(cur)
      if (selfClose) cur = null
    }
    if (!selfClose) depth++
    i = j + 1
  }
  if (depth !== 0) broken()
  return out
}

/** The root element of a validated part. */
export function rootOf(text: string): Node {
  const roots = scanChildren(text, text.charCodeAt(0) === 0xfeff ? 1 : 0, text.length)
  if (roots.length !== 1) return broken()
  return roots[0]
}

export function kidsOf(text: string, node: Node): Node[] {
  return node.selfClose ? [] : scanChildren(text, node.openEnd, node.closeStart)
}

export function kidNamed(text: string, node: Node, name: string): Node | undefined {
  return kidsOf(text, node).find((k) => k.name === name)
}

export const qname = (n: Node): string => (n.prefix ? `${n.prefix}:${n.name}` : n.name)

export interface Attr {
  name: string
  /** As written in the file (escaped). */
  raw: string
}

/** The attributes of a node's start tag, in order. */
export function attrsOf(text: string, node: Node): Attr[] {
  return attrsFromTag(text.slice(node.start, node.openEnd))
}

/** The attributes of a start tag given as text (`<c r="A1" s="2">`). */
export function attrsFromTag(tag: string): Attr[] {
  const out: Attr[] = []
  const re = /([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let j = 1
  while (j < tag.length && !/[\s/>]/.test(tag[j])) j++
  re.lastIndex = j
  for (let m = re.exec(tag); m; m = re.exec(tag)) {
    out.push({ name: m[1], raw: m[2] !== undefined ? m[2] : (m[3] ?? '').replace(/"/g, '&quot;') })
  }
  return out
}

export function attrVal(attrs: readonly Attr[], name: string): string | undefined {
  for (const a of attrs) if (a.name === name) return decodeXmlText(a.raw)
  return undefined
}

/** `attrs` with `name` set to the decoded value (replaced in place or appended). */
export function withAttr(attrs: readonly Attr[], name: string, value: string): Attr[] {
  const raw = escAttr(value)
  let hit = false
  const out = attrs.map((a) => {
    if (a.name !== name) return a
    hit = true
    return { name, raw }
  })
  if (!hit) out.push({ name, raw })
  return out
}

/** `attrs` with `name` set; a new attribute goes right after `after` (else first), the way Excel orders `r` and `s`. */
export function withAttrAfter(attrs: readonly Attr[], name: string, value: string, after: string): Attr[] {
  if (attrs.some((a) => a.name === name)) return withAttr(attrs, name, value)
  const at = attrs.findIndex((a) => a.name === after)
  const out = [...attrs]
  out.splice(at + 1, 0, { name, raw: escAttr(value) })
  return out
}

export function withoutAttr(attrs: readonly Attr[], name: string): Attr[] {
  return attrs.filter((a) => a.name !== name)
}

export function tagString(qn: string, attrs: readonly Attr[], selfClose: boolean): string {
  return `<${qn}${attrs.map((a) => ` ${a.name}="${a.raw}"`).join('')}${selfClose ? '/>' : '>'}`
}

// eslint-disable-next-line no-control-regex
export const XML_BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g
export const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g

/** Text for element content. A carriage return is written as a character reference so it survives a reader's line-end normalisation. */
export const escText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;')
export const escAttr = (s: string): string => escText(s).replace(/"/g, '&quot;').replace(/\n/g, '&#10;').replace(/\t/g, '&#9;')

export interface Splice {
  start: number
  end: number
  text: string
}

/** Apply non-overlapping splices (any order). */
export function applySplices(text: string, splices: readonly Splice[]): string {
  const sorted = [...splices].sort((a, b) => a.start - b.start || a.end - b.end)
  let out = ''
  let pos = 0
  for (const s of sorted) {
    if (s.start < pos) throw new EditRefusal(BROKEN)
    out += text.slice(pos, s.start) + s.text
    pos = s.end
  }
  return out + text.slice(pos)
}

/** `<x .../>` into `<x ...></x>` for a node (the open tag text without its slash). */
export function expandedOpen(text: string, node: Node): string {
  return text.slice(node.start, node.openEnd - 2).replace(/\s+$/, '') + '>'
}
