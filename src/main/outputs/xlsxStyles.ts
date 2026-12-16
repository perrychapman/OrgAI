/**
 * xl/styles.xml for the part-level xlsx editor. A cell's look is its `s` index into `cellXfs`; a new look is a NEW xf
 * derived from the cell's current one (number format, font, fill, border and alignment are cloned and changed one at a
 * time), appended at the end of `cellXfs` (and of `fonts`, `fills`, `borders`, `numFmts` when a new entry is needed).
 * Existing entries are never changed or renumbered, so every other cell keeps its look. Identical entries are reused
 * (an existing identical xf, font, fill, border or number format code is found by its text), so a repeated call adds
 * nothing. When nothing new is needed the part is not rewritten at all. Only the `count` attribute of a list that grew
 * changes. Named cell styles (`cellStyleXfs`, `cellStyles`), `dxfs`, `colors`, `tableStyles` and `extLst` are never read
 * for change.
 *
 * Number formats: the language-neutral built-ins (General, 0, 0.00, #,##0, #,##0.00, 0%, 0.00%, @) use their built-in
 * ids exactly as Excel writes them; any other code is a `numFmt` with the next id from 164 (an identical existing code
 * is reused).
 */
import { EditRefusal } from './editCommon'
import { attrVal, attrsOf, escAttr, kidsOf, qname, rootOf, tagString, withAttr, type Attr, type Node, type Splice } from './xlsxXml'

export interface StyleChange {
  numFmt?: string
  bold?: boolean
  italic?: boolean
  /** #rrggbb */
  color?: string
  /** #rrggbb, or null for no fill. */
  fill?: string | null
  align?: 'left' | 'center' | 'right'
  wrap?: boolean
  border?: { clear?: boolean; left?: boolean; right?: boolean; top?: boolean; bottom?: boolean }
}

const BUILTIN_FORMATS: Readonly<Record<string, number>> = { General: 0, '0': 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '0%': 9, '0.00%': 10, '@': 49 }

const FONT_ORDER = ['b', 'i', 'strike', 'condense', 'extend', 'outline', 'shadow', 'u', 'vertAlign', 'sz', 'color', 'name', 'family', 'charset', 'scheme']
const BORDER_ORDER = ['start', 'end', 'left', 'right', 'top', 'bottom', 'diagonal', 'vertical', 'horizontal']
const XF_ORDER = ['alignment', 'protection', 'extLst']

const EDIT_REFUSALS = {
  stylesMissing: "This workbook's style table has no list OrgAI needs to change formatting; nothing was changed.",
  fontMissing: "A cell refers to a font that is not in this workbook's style table, so OrgAI cannot change its formatting; nothing was changed.",
  borderMissing: "A cell refers to a border that is not in this workbook's style table, so OrgAI cannot change its formatting; nothing was changed.",
  xfMissing: "A cell refers to a cell format that is not in this workbook's style table, so OrgAI cannot change its formatting; nothing was changed."
} as const

const argb = (hex: string): string => `FF${hex.slice(1).toUpperCase()}`

/** A list of raw child elements of one container with a text index for reuse. */
class RawList {
  readonly items: string[]
  readonly added: string[] = []
  private readonly index = new Map<string, number>()
  constructor(
    items: string[],
    readonly node: Node | undefined
  ) {
    this.items = items
    items.forEach((raw, i) => {
      if (!this.index.has(raw)) this.index.set(raw, i)
    })
  }
  add(raw: string): number {
    const hit = this.index.get(raw)
    if (hit !== undefined) return hit
    this.items.push(raw)
    this.added.push(raw)
    this.index.set(raw, this.items.length - 1)
    return this.items.length - 1
  }
}

interface Child {
  name: string
  raw: string
}

function childrenOf(raw: string): { attrs: Attr[]; qn: string; kids: Child[] } {
  const root = rootOf(raw)
  return { attrs: attrsOf(raw, root), qn: qname(root), kids: kidsOf(raw, root).map((k) => ({ name: k.name, raw: raw.slice(k.start, k.end) })) }
}

function ranked(kids: Child[], order: readonly string[]): Child[] {
  const rank = (n: string): number => {
    const i = order.indexOf(n)
    return i < 0 ? order.length : i
  }
  return kids.map((k, i) => ({ k, i })).sort((a, b) => rank(a.k.name) - rank(b.k.name) || a.i - b.i).map((x) => x.k)
}

export class StyleBook {
  private readonly text: string
  private readonly pre: string
  private readonly fonts: RawList
  private readonly fills: RawList
  private readonly borders: RawList
  private readonly xfs: RawList
  private readonly numFmtNode: Node | undefined
  private readonly numFmtItems: string[]
  private readonly numFmts = new Map<string, number>()
  private readonly numFmtAdded: string[] = []
  private nextFmtId = 164
  private readonly firstContainer: Node | undefined
  private readonly derived = new Map<string, number>()
  private readonly root: Node

  constructor(text: string) {
    this.text = text
    this.root = rootOf(text)
    this.pre = this.root.prefix ? `${this.root.prefix}:` : ''
    const top = kidsOf(text, this.root)
    const list = (name: string): RawList => {
      const node = top.find((k) => k.name === name)
      if (!node) throw new EditRefusal(EDIT_REFUSALS.stylesMissing, [name])
      return new RawList(kidsOf(text, node).map((k) => text.slice(k.start, k.end)), node)
    }
    this.fonts = list('fonts')
    this.fills = list('fills')
    this.borders = list('borders')
    this.xfs = list('cellXfs')
    this.numFmtNode = top.find((k) => k.name === 'numFmts')
    this.firstContainer = top.find((k) => k.name === 'fonts')
    this.numFmtItems = []
    if (this.numFmtNode) {
      for (const k of kidsOf(text, this.numFmtNode)) {
        const a = attrsOf(text, k)
        const id = Number(attrVal(a, 'numFmtId'))
        const code = attrVal(a, 'formatCode')
        this.numFmtItems.push(text.slice(k.start, k.end))
        if (Number.isInteger(id) && code !== undefined) {
          if (!this.numFmts.has(code)) this.numFmts.set(code, id)
          if (id >= this.nextFmtId) this.nextFmtId = id + 1
        }
      }
    }
  }

  get xfCount(): number {
    return this.xfs.items.length
  }

  get dirty(): boolean {
    return this.xfs.added.length > 0 || this.fonts.added.length > 0 || this.fills.added.length > 0 || this.borders.added.length > 0 || this.numFmtAdded.length > 0
  }

  /** The `numFmtId` for a format code (existing, built-in or a new custom one). */
  private formatId(code: string): number {
    const builtin = BUILTIN_FORMATS[code]
    if (builtin !== undefined) return builtin
    const hit = this.numFmts.get(code)
    if (hit !== undefined) return hit
    const id = this.nextFmtId++
    this.numFmts.set(code, id)
    this.numFmtAdded.push(`<${this.pre}numFmt numFmtId="${id}" formatCode="${escAttr(code)}"/>`)
    return id
  }

  private fontWith(fontId: number, ch: StyleChange): number {
    const raw = this.fonts.items[fontId]
    if (raw === undefined) throw new EditRefusal(EDIT_REFUSALS.fontMissing, [String(fontId)])
    const { attrs, qn, kids } = childrenOf(raw)
    let list = kids
    let touched = false
    const set = (name: string, el: string | null): void => {
      const old = list.find((k) => k.name === name)
      if (el === null ? !old : old?.raw === el) return
      touched = true
      list = list.filter((k) => k.name !== name)
      if (el !== null) list.push({ name, raw: el })
    }
    if (ch.bold !== undefined) set('b', ch.bold ? `<${this.pre}b/>` : null)
    if (ch.italic !== undefined) set('i', ch.italic ? `<${this.pre}i/>` : null)
    if (ch.color !== undefined) set('color', `<${this.pre}color rgb="${argb(ch.color)}"/>`)
    if (!touched) return fontId
    return this.fonts.add(`${tagString(qn, attrs, false)}${ranked(list, FONT_ORDER).map((k) => k.raw).join('')}</${qn}>`)
  }

  private fillWith(fill: string | null): number {
    if (fill === null) {
      const first = this.fills.items[0]
      if (first !== undefined && /patternType\s*=\s*["']none["']/.test(first)) return 0
      return this.fills.add(`<${this.pre}fill><${this.pre}patternFill patternType="none"/></${this.pre}fill>`)
    }
    const p = this.pre
    return this.fills.add(`<${p}fill><${p}patternFill patternType="solid"><${p}fgColor rgb="${argb(fill)}"/><${p}bgColor indexed="64"/></${p}patternFill></${p}fill>`)
  }

  private borderWith(borderId: number, ch: NonNullable<StyleChange['border']>): number {
    const p = this.pre
    const side = (n: string): string => `<${p}${n} style="thin"><${p}color indexed="64"/></${p}${n}>`
    if (ch.clear) {
      const empty = `<${p}border><${p}left/><${p}right/><${p}top/><${p}bottom/><${p}diagonal/></${p}border>`
      const first = this.borders.items[0]
      if (first !== undefined && first.replace(/\s+/g, '') === empty.replace(/\s+/g, '')) return 0
      return this.borders.add(empty)
    }
    const raw = this.borders.items[borderId]
    if (raw === undefined) throw new EditRefusal(EDIT_REFUSALS.borderMissing, [String(borderId)])
    const { attrs, qn, kids } = childrenOf(raw)
    let list = kids
    for (const n of ['left', 'right', 'top', 'bottom'] as const) {
      if (!ch[n]) continue
      list = list.filter((k) => k.name !== n)
      list.push({ name: n, raw: side(n) })
    }
    const next = `${tagString(qn, attrs, false)}${ranked(list, BORDER_ORDER).map((k) => k.raw).join('')}</${qn}>`
    return next === raw ? borderId : this.borders.add(next)
  }

  /** The index of the cell format that is `baseIndex` with `ch` applied (a new one appended when no existing one matches). */
  derive(baseIndex: number, ch: StyleChange): number {
    const key = `${baseIndex}|${JSON.stringify(ch)}`
    const memo = this.derived.get(key)
    if (memo !== undefined) return memo
    const baseRaw = this.xfs.items[baseIndex]
    if (baseRaw === undefined) throw new EditRefusal(EDIT_REFUSALS.xfMissing, [String(baseIndex)])
    const { attrs: a0, qn, kids } = childrenOf(baseRaw)
    let attrs = a0
    const num = (name: string): number => {
      const n = Number(attrVal(attrs, name) ?? '0')
      return Number.isInteger(n) && n >= 0 ? n : 0
    }
    const set = (name: string, v: string): void => {
      attrs = withAttr(attrs, name, v)
    }
    let list = kids
    const setId = (idAttr: string, applyAttr: string, value: number): void => {
      if (num(idAttr) === value && attrVal(attrs, idAttr) !== undefined) return
      set(idAttr, String(value))
      set(applyAttr, '1')
    }
    if (ch.numFmt !== undefined) setId('numFmtId', 'applyNumberFormat', this.formatId(ch.numFmt))
    if (ch.bold !== undefined || ch.italic !== undefined || ch.color !== undefined) setId('fontId', 'applyFont', this.fontWith(num('fontId'), ch))
    if (ch.fill !== undefined) setId('fillId', 'applyFill', this.fillWith(ch.fill))
    if (ch.border) setId('borderId', 'applyBorder', this.borderWith(num('borderId'), ch.border))
    if (ch.align !== undefined || ch.wrap !== undefined) {
      const old = list.find((k) => k.name === 'alignment')
      const before = old ? attrsOf(old.raw, rootOf(old.raw)) : []
      let al = before
      if (ch.align !== undefined) al = withAttr(al, 'horizontal', ch.align)
      if (ch.wrap !== undefined) al = ch.wrap ? withAttr(al, 'wrapText', '1') : al.filter((x) => x.name !== 'wrapText')
      const same = al.length === before.length && al.every((a, i) => a.name === before[i].name && a.raw === before[i].raw)
      if (!same) {
        list = list.filter((k) => k.name !== 'alignment')
        if (al.length) list.push({ name: 'alignment', raw: tagString(`${this.pre}alignment`, al, true) })
        set('applyAlignment', '1')
      }
    }
    const sorted = ranked(list, XF_ORDER)
    const next = sorted.length ? `${tagString(qn, attrs, false)}${sorted.map((k) => k.raw).join('')}</${qn}>` : tagString(qn, attrs, true)
    const idx = next === baseRaw ? baseIndex : this.xfs.add(next)
    this.derived.set(key, idx)
    return idx
  }

  /** The styles part with every added entry spliced in; the same text when nothing was added. */
  render(): string {
    if (!this.dirty) return this.text
    const out: Splice[] = []
    const grow = (list: RawList): void => {
      const node = list.node
      if (!node || !list.added.length) return
      const attrs = withAttr(attrsOf(this.text, node), 'count', String(list.items.length))
      const added = list.added.join('')
      if (node.selfClose) out.push({ start: node.start, end: node.end, text: `${tagString(qname(node), attrs, false)}${added}</${qname(node)}>` })
      else {
        out.push({ start: node.start, end: node.openEnd, text: tagString(qname(node), attrs, false) })
        out.push({ start: node.closeStart, end: node.closeStart, text: added })
      }
    }
    grow(this.fonts)
    grow(this.fills)
    grow(this.borders)
    grow(this.xfs)
    if (this.numFmtAdded.length) {
      const node = this.numFmtNode
      const total = this.numFmtItems.length + this.numFmtAdded.length
      if (node) {
        const attrs = withAttr(attrsOf(this.text, node), 'count', String(total))
        if (node.selfClose) out.push({ start: node.start, end: node.end, text: `${tagString(qname(node), attrs, false)}${this.numFmtAdded.join('')}</${qname(node)}>` })
        else {
          out.push({ start: node.start, end: node.openEnd, text: tagString(qname(node), attrs, false) })
          out.push({ start: node.closeStart, end: node.closeStart, text: this.numFmtAdded.join('') })
        }
      } else if (this.firstContainer) {
        out.push({ start: this.firstContainer.start, end: this.firstContainer.start, text: `<${this.pre}numFmts count="${total}">${this.numFmtAdded.join('')}</${this.pre}numFmts>` })
      }
    }
    let result = this.text
    for (const s of out.sort((a, b) => b.start - a.start || b.end - a.end)) result = result.slice(0, s.start) + s.text + result.slice(s.end)
    return result
  }
}
