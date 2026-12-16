/**
 * The package side of the part-level xlsx editor: read parts with caps, keep changed parts in memory, write them back.
 * Parts that no operation changes are written as the same decompressed bytes in the same order (jszip). Every part that
 * is read is accepted by xmlLite.parseXml first; every part that is changed or created is parsed again before the
 * package is generated. Relationship and content-type edits are splices of the original text.
 */
import JSZip from 'jszip'
import { EditRefusal } from './editCommon'
import { XLSX_PREVIEW_MAX_XML_BYTES } from './preview'
import { parseXml } from './xmlLite'
import { zipEntrySize } from './zipGuard'
import { BROKEN, attrVal, attrsOf, escAttr, kidsOf, qname, rootOf } from './xlsxXml'

export const XML_LIMITS = { maxElements: 1_000_000 }
/** One part at most; the same bound the preview puts on all the XML of a workbook. */
const PART_MAX_BYTES = XLSX_PREVIEW_MAX_XML_BYTES
/** All parts one call reads at most (rename and delete read every sheet to look for references). */
const READ_MAX_BYTES = 2 * XLSX_PREVIEW_MAX_XML_BYTES

export const TOO_LARGE = 'This workbook is too large for OrgAI to edit safely; nothing was changed.'
export const NOT_UTF8 = 'A part of this workbook is not UTF-8 text, so OrgAI cannot edit it safely; nothing was changed.'

export const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
export const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
export const REL_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/'
export const CT_RELS = 'application/vnd.openxmlformats-package.relationships+xml'
export const CT_SHEET = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'
export const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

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
  // eslint-disable-next-line no-control-regex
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

export interface Rel {
  id: string
  /** Full type URI. */
  type: string
  /** The last path segment of the type ("worksheet", "table"). */
  kind: string
  target: string
  external: boolean
  /** The part the target names inside the package, or null (external, a fragment, or leaving the package). */
  part: string | null
}

export function parseRels(text: string, baseDir: string): Rel[] {
  const root = rootOf(text)
  const out: Rel[] = []
  for (const k of kidsOf(text, root)) {
    if (k.name !== 'Relationship') continue
    const a = attrsOf(text, k)
    const type = attrVal(a, 'Type') ?? ''
    const target = attrVal(a, 'Target') ?? ''
    const external = (attrVal(a, 'TargetMode') ?? '').toLowerCase() === 'external'
    out.push({ id: attrVal(a, 'Id') ?? '', type, kind: type.slice(type.lastIndexOf('/') + 1), target, external, part: external ? null : resolveTarget(baseDir, target) })
  }
  return out
}

/** The smallest `rIdN` not in `used`. */
export function freshId(used: Iterable<string>): string {
  const set = new Set(used)
  for (let n = 1; ; n++) if (!set.has(`rId${n}`)) return `rId${n}`
}

/** `relsText` (or a new Relationships part when null) with one relationship added at the end. */
export function addRelationship(relsText: string | null, rel: { id: string; type: string; target: string }): string {
  const el = `<Relationship Id="${escAttr(rel.id)}" Type="${escAttr(rel.type)}" Target="${escAttr(rel.target)}"/>`
  if (relsText === null) return `${XML_HEAD}<Relationships xmlns="${PKG_REL_NS}">${el}</Relationships>`
  const root = rootOf(relsText)
  if (root.selfClose) return relsText.slice(0, root.start) + relsText.slice(root.start, root.openEnd - 2).replace(/\s+$/, '') + `>${el}</${qname(root)}>` + relsText.slice(root.end)
  return relsText.slice(0, root.closeStart) + el + relsText.slice(root.closeStart)
}

export function removeRelationship(relsText: string, id: string): string {
  const root = rootOf(relsText)
  for (const k of kidsOf(relsText, root)) {
    if (k.name === 'Relationship' && attrVal(attrsOf(relsText, k), 'Id') === id) return relsText.slice(0, k.start) + relsText.slice(k.end)
  }
  return relsText
}

/** `[Content_Types].xml` with an Override added (kept in front of nothing in particular: at the end). */
export function addOverride(ct: string, part: string, contentType: string): string {
  const root = rootOf(ct)
  const el = `<Override PartName="/${escAttr(part)}" ContentType="${escAttr(contentType)}"/>`
  if (root.selfClose) return ct.slice(0, root.start) + ct.slice(root.start, root.openEnd - 2).replace(/\s+$/, '') + `>${el}</${qname(root)}>` + ct.slice(root.end)
  return ct.slice(0, root.closeStart) + el + ct.slice(root.closeStart)
}

/** The same text without the Override for `part` (and nothing else changed). */
export function removeOverride(ct: string, part: string): string {
  const root = rootOf(ct)
  for (const k of kidsOf(ct, root)) {
    if (k.name !== 'Override') continue
    const name = attrVal(attrsOf(ct, k), 'PartName') ?? ''
    if (name.replace(/^\//, '') === part) return ct.slice(0, k.start) + ct.slice(k.end)
  }
  return ct
}

export function hasOverride(ct: string, part: string): boolean {
  const root = rootOf(ct)
  return kidsOf(ct, root).some((k) => k.name === 'Override' && (attrVal(attrsOf(ct, k), 'PartName') ?? '').replace(/^\//, '') === part)
}

export class Pkg {
  readonly zip: JSZip
  private readonly texts = new Map<string, string>()
  private readonly parsed = new Set<string>()
  private readonly changed = new Set<string>()
  private readonly removed = new Set<string>()
  private readBytes = 0

  constructor(
    zip: JSZip,
    private readonly buf: Buffer
  ) {
    this.zip = zip
  }

  has(name: string): boolean {
    if (this.removed.has(name)) return false
    return this.texts.has(name) || this.zip.file(name) !== null
  }

  /** Every file in the package now (original order, then created parts). */
  names(): string[] {
    const all = Object.keys(this.zip.files).filter((n) => !this.zip.files[n].dir)
    for (const n of this.texts.keys()) if (!all.includes(n)) all.push(n)
    return all.filter((n) => !this.removed.has(n))
  }

  /** The part as text, capped by its declared size; null when absent. Not parsed. */
  async read(name: string): Promise<string | null> {
    if (this.removed.has(name)) return null
    const cached = this.texts.get(name)
    if (cached !== undefined) return cached
    const f = this.zip.file(name)
    if (!f) return null
    const declared = zipEntrySize(this.buf, name)
    if (declared === null || declared > PART_MAX_BYTES) throw new EditRefusal(TOO_LARGE)
    this.readBytes += declared
    if (this.readBytes > READ_MAX_BYTES) throw new EditRefusal(TOO_LARGE)
    const bytes = await f.async('nodebuffer')
    if (bytes.length > PART_MAX_BYTES) throw new EditRefusal(TOO_LARGE)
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

  /** The part as text after xmlLite accepted it; null when absent. Refuses a part that is not well formed. */
  async readXml(name: string): Promise<string | null> {
    const text = await this.read(name)
    if (text === null) return null
    if (!this.parsed.has(name)) {
      try {
        parseXml(text, XML_LIMITS)
      } catch {
        throw new EditRefusal(BROKEN, [name])
      }
      this.parsed.add(name)
    }
    return text
  }

  /** The same, refusing when the part is missing. */
  async need(name: string): Promise<string> {
    const t = await this.readXml(name)
    if (t === null) throw new EditRefusal('This workbook is missing a part OrgAI needs to edit it; nothing was changed.', [name])
    return t
  }

  set(name: string, text: string): void {
    this.texts.set(name, text)
    this.parsed.delete(name)
    this.changed.add(name)
    this.removed.delete(name)
  }

  remove(name: string): void {
    this.texts.delete(name)
    this.changed.delete(name)
    this.parsed.delete(name)
    this.removed.add(name)
  }

  changedNames(): string[] {
    return [...this.changed]
  }

  /** Re-parse every changed part, remove deleted entries, write changed ones and generate the package. */
  async generate(): Promise<Buffer> {
    for (const name of this.changed) {
      const text = this.texts.get(name) ?? ''
      if (/\.(?:xml|rels)$/i.test(name)) {
        try {
          parseXml(text, XML_LIMITS)
        } catch {
          throw new EditRefusal('OrgAI could not produce a valid part for the edited workbook; nothing was changed.', [name])
        }
      }
    }
    for (const name of this.removed) if (this.zip.file(name)) this.zip.remove(name)
    for (const name of this.changed) {
      const old = this.zip.files[name]
      const data = Buffer.from(this.texts.get(name) ?? '', 'utf8')
      this.zip.file(name, data, old ? { binary: true, date: old.date, createFolders: false } : { binary: true, createFolders: false })
    }
    return this.zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  }
}
