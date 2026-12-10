/**
 * The layouts of an existing deck, read for edit_document append_slides and produce_output pptx `template`
 * (editPptx.ts decides which parts to read; this file only looks at XML text and decides). Pure: no zip, no file.
 *
 * `readMaster` / `readLayout` turn a master and a layout part into a `LayoutInfo`: the layout's `p:cSld@name` and `type`,
 * and its placeholders (`p:ph` type / idx / sz / orient, a role, and the box in EMU: the layout's own `a:xfrm`, else the
 * master's placeholder of the same kind). Parts are read with xmlLite (local names, hostile text assumed); an
 * unreadable part is simply not a layout.
 *
 * Matching (`pickLayout`): for each master, most used by the deck's existing slides first (else the first), the best
 * layout of that master that can take the slide wins, and the first master that has one decides, so a new slide keeps
 * the look of the deck's main master. A layout can take a slide when every part of the slide has a place: the title
 * needs a title placeholder, a title slide's subtitle a subtitle / body placeholder, text (bullets, body, a subtitle on
 * a content slide) a text placeholder, two-content two content placeholders. Tables, images and a blank slide's text
 * never need a placeholder (they are positioned at the body area). Rank: the layout's `type` first (title -> `title`;
 * section -> `secHead`; content -> `obj`, `tx`; two-content -> `twoObj`, `twoTxTwoObj`; image -> `picTx`, then any layout
 * with a picture placeholder, then `objOnly`, `obj`; blank -> `titleOnly` when there is a title, `blank`), then layouts
 * of any other (or no) type by their placeholder set, only when the slide fills every text / picture placeholder such a
 * layout has, then the order in the master's layout list. `title` and `secHead` layouts are never used for other kinds, vertical-text layouts and
 * vertical placeholders never. A named layout (`findLayoutByName`) is used as is: the placeholders it has are filled
 * and what has none is positioned at the body area.
 */
import type { NSlide } from './pptxWrite'
import { descend, parseXml, type XmlEl } from './xmlLite'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export type SlotRole = 'title' | 'ctrTitle' | 'subTitle' | 'body' | 'obj' | 'pic' | 'tbl' | 'footer' | 'other'

export interface PhSlot {
  role: SlotRole
  /** The `p:ph` attributes as the layout has them (copied to a slide's placeholder). */
  type?: string
  idx?: string
  sz?: string
  orient?: string
  /** Resolved position in EMU (the layout's, else the master's); null when neither says. */
  box: Rect | null
}

export interface LayoutInfo {
  part: string
  master: string
  /** `p:cSld@name` (file text; '' when the layout has none). */
  name: string
  /** `p:sldLayout@type` ('' when absent). */
  type: string
  slots: PhSlot[]
  /** Position in its master's layout list. */
  order: number
}

export type Kind = NSlide['layout']

export interface SlidePlan {
  layout: LayoutInfo
  title?: PhSlot
  /** Title / section slides: where the subtitle goes. */
  sub?: PhSlot
  /** Content / image / title / section slides: where the main text goes. */
  body?: PhSlot
  /** Two-content columns. */
  left?: PhSlot
  right?: PhSlot
  /** Picture placeholders (image slides), in layout order. */
  pics: PhSlot[]
}

export interface MasterInfo {
  title: Rect | null
  body: Rect | null
}

const SLOTS_MAX = 64
const ATTR_MAX = 32

const num = (v: string | undefined): number | null => {
  if (v === undefined || !/^-?\d{1,12}$/.test(v)) return null
  const n = Number(v)
  return Number.isSafeInteger(n) && Math.abs(n) <= 1e11 ? n : null
}

function readRect(spPr: XmlEl | undefined): Rect | null {
  const xf = descend(spPr, 'xfrm')
  const off = descend(xf, 'off')
  const ext = descend(xf, 'ext')
  if (!off || !ext) return null
  const x = num(off.attrs.x)
  const y = num(off.attrs.y)
  const w = num(ext.attrs.cx)
  const h = num(ext.attrs.cy)
  if (x === null || y === null || w === null || h === null || w <= 0 || h <= 0) return null
  return { x, y, w, h }
}

const roleOf = (type: string | undefined): SlotRole => {
  switch (type) {
    case undefined:
    case 'obj':
      return 'obj'
    case 'title':
    case 'ctrTitle':
    case 'subTitle':
    case 'body':
    case 'pic':
    case 'tbl':
      return type
    case 'dt':
    case 'ftr':
    case 'sldNum':
    case 'hdr':
      return 'footer'
    default:
      return 'other'
  }
}

/** The placeholder elements directly under a shape tree: `[element, its p:ph, its spPr]`. */
function phElements(tree: XmlEl | undefined): { ph: XmlEl; spPr: XmlEl | undefined }[] {
  const out: { ph: XmlEl; spPr: XmlEl | undefined }[] = []
  for (const el of tree?.children ?? []) {
    let ph: XmlEl | undefined
    let spPr: XmlEl | undefined
    if (el.name === 'sp') {
      ph = descend(el, 'nvSpPr', 'nvPr', 'ph')
      spPr = descend(el, 'spPr')
    } else if (el.name === 'pic') {
      ph = descend(el, 'nvPicPr', 'nvPr', 'ph')
      spPr = descend(el, 'spPr')
    } else if (el.name === 'graphicFrame') {
      ph = descend(el, 'nvGraphicFramePr', 'nvPr', 'ph')
      spPr = el
    }
    if (ph) out.push({ ph, spPr })
    if (out.length >= SLOTS_MAX) break
  }
  return out
}

const attrOf = (el: XmlEl, name: string): string | undefined => {
  const v = el.attrs[name]
  return v !== undefined && v.length > 0 && v.length <= ATTR_MAX ? v : undefined
}

function parseSafe(text: string): XmlEl | null {
  try {
    return parseXml(text, {}, { left: 300_000 })
  } catch {
    return null
  }
}

/** Where a master puts its title and body text (the boxes a layout placeholder without its own position inherits). */
export function readMaster(masterXml: string): MasterInfo | null {
  const root = parseSafe(masterXml)
  if (!root || root.name !== 'sldMaster') return null
  const info: MasterInfo = { title: null, body: null }
  for (const { ph, spPr } of phElements(descend(root, 'cSld', 'spTree'))) {
    const role = roleOf(ph.attrs.type)
    const box = readRect(spPr)
    if (!box) continue
    if ((role === 'title' || role === 'ctrTitle') && !info.title) info.title = box
    else if ((role === 'body' || role === 'obj') && !info.body) info.body = box
  }
  return info
}

/** A layout part as `LayoutInfo`; null when it is not a readable slide layout. */
export function readLayout(part: string, master: string, layoutXml: string, masterInfo: MasterInfo | null, order: number): LayoutInfo | null {
  const root = parseSafe(layoutXml)
  if (!root || root.name !== 'sldLayout') return null
  const slots: PhSlot[] = []
  for (const { ph, spPr } of phElements(descend(root, 'cSld', 'spTree'))) {
    const type = attrOf(ph, 'type')
    const role = roleOf(type)
    let box = readRect(spPr)
    if (!box && masterInfo) box = role === 'title' || role === 'ctrTitle' ? masterInfo.title : role === 'obj' || role === 'body' || role === 'subTitle' ? masterInfo.body : null
    const slot: PhSlot = { role, box }
    if (type !== undefined) slot.type = type
    const idx = attrOf(ph, 'idx')
    if (idx !== undefined) slot.idx = idx
    const sz = attrOf(ph, 'sz')
    if (sz !== undefined) slot.sz = sz
    const orient = attrOf(ph, 'orient')
    if (orient !== undefined) slot.orient = orient
    slots.push(slot)
  }
  const name = descend(root, 'cSld')?.attrs.name ?? ''
  return { part, master, name: name.length > 500 ? name.slice(0, 500) : name, type: (root.attrs.type ?? '').slice(0, 64), slots, order }
}

// ---------- choosing ----------

const isVertical = (l: LayoutInfo): boolean => /^vert/i.test(l.type)

const textual = (s: PhSlot): boolean => s.role === 'obj' || s.role === 'body'

/** Which placeholder takes which part of a slide of this kind (leftovers have none). `lenient`: a named layout, any placeholder will do. */
export function assign(kind: Kind, l: LayoutInfo, lenient: boolean): SlidePlan {
  const slots = l.slots.filter((s) => s.orient !== 'vert' && s.orient !== 'vert270')
  const first = (pick: (s: PhSlot) => boolean): PhSlot | undefined => slots.find(pick)
  const plan: SlidePlan = { layout: l, pics: [] }
  const pool = slots.filter((s) => textual(s) || s.role === 'subTitle')
  const title = kind === 'title' ? (first((s) => s.role === 'ctrTitle') ?? first((s) => s.role === 'title')) : (first((s) => s.role === 'title') ?? first((s) => s.role === 'ctrTitle'))
  if (title) plan.title = title
  switch (kind) {
    case 'title': {
      const sub = pool.find((s) => s.role === 'subTitle') ?? pool.find((s) => s.role === 'body') ?? pool.find((s) => s.role === 'obj')
      if (sub) plan.sub = sub
      const body = pool.find((s) => s !== sub && s.role !== 'subTitle')
      if (body) plan.body = body
      break
    }
    case 'section': {
      const sub = pool.find((s) => s.role === 'body') ?? pool.find((s) => s.role === 'subTitle') ?? pool.find((s) => s.role === 'obj')
      if (sub) plan.sub = sub
      const body = pool.find((s) => s !== sub && s.role !== 'subTitle')
      if (body) plan.body = body
      break
    }
    case 'content': {
      const body = pool.find(textual) ?? (lenient ? pool.find((s) => s.role === 'subTitle') : undefined)
      if (body) plan.body = body
      break
    }
    case 'two-content': {
      const objs = pool.filter((s) => s.role === 'obj')
      const cand = objs.length >= 2 ? objs : pool.filter(textual)
      const placed = cand.every((s) => s.box)
      const cols = placed ? [...cand].sort((a, b) => (a.box as Rect).x - (b.box as Rect).x || (a.box as Rect).y - (b.box as Rect).y) : cand
      if (cols[0]) plan.left = cols[0]
      if (cols[1]) plan.right = cols[1]
      break
    }
    case 'image': {
      plan.pics = slots.filter((s) => s.role === 'pic')
      const body = pool.find(textual)
      if (body) plan.body = body
      break
    }
    case 'blank':
      break
  }
  return plan
}

const hasText = (s: NSlide, blocks: NSlide['main']): boolean => blocks.some((b) => b.type === 'bullets' || b.type === 'body') || (s.subtitle !== undefined && s.subtitle !== '')

const TYPE_RANK: Record<Kind, string[]> = {
  title: ['title'],
  section: ['secHead'],
  content: ['obj', 'tx'],
  'two-content': ['twoObj', 'twoTxTwoObj'],
  image: ['picTx'],
  blank: []
}

/** Rank (lower is better) of a layout for a slide, or null when the slide does not fit it. */
export function rankLayout(s: NSlide, l: LayoutInfo): number | null {
  const kind = s.layout
  if (isVertical(l)) return null
  if ((l.type === 'title' && kind !== 'title') || (l.type === 'secHead' && kind !== 'section')) return null
  const plan = assign(kind, l, false)
  const mainText = s.main.some((b) => b.type === 'bullets' || b.type === 'body')
  let fits = true
  switch (kind) {
    case 'title':
    case 'section':
      if (s.title && !plan.title) fits = false
      if (s.subtitle && !plan.sub) fits = false
      if (mainText && !(plan.body ?? (s.subtitle ? undefined : plan.sub))) fits = false
      break
    case 'content':
      if (s.title && !plan.title) fits = false
      if (hasText(s, s.main) && !plan.body) fits = false
      break
    case 'two-content':
      if (s.title && !plan.title) fits = false
      if (!plan.left || !plan.right) fits = false
      break
    case 'image':
      if (s.title && !plan.title) fits = false
      if (hasText(s, s.main) && !plan.body) fits = false
      break
    case 'blank':
      break
  }
  if (!fits) return null
  const typed = TYPE_RANK[kind].indexOf(l.type)
  if (kind === 'blank') {
    if (s.title) return l.type === 'titleOnly' && plan.title ? 0 : l.type === 'blank' ? 1 : null
    return l.type === 'blank' ? 0 : l.type === 'titleOnly' ? 2 : null
  }
  if (typed >= 0) return typed
  if (kind === 'image') {
    if (plan.pics.length) return 5
    if (l.type === 'objOnly') return 8
    if (l.type === 'obj') return 9
  }
  // by placeholder set (a layout of another or no type): only when the slide fills every text / picture placeholder it has
  // (a subtitle never goes into a content placeholder here: the master would bullet it)
  if (kind === 'title' && (plan.title?.role !== 'ctrTitle' || (s.subtitle && plan.sub?.role === 'obj'))) return null
  if (kind === 'section' && (!plan.title || !plan.sub || plan.sub.role === 'obj')) return null
  const used = new Set<PhSlot>([plan.title, plan.sub, plan.body, plan.left, plan.right, ...plan.pics].filter((x): x is PhSlot => !!x))
  const unused = l.slots.filter((x) => (textual(x) || x.role === 'subTitle' || x.role === 'pic') && !used.has(x)).length
  return unused === 0 ? 100 : null
}

/** The best layout of each master (masters in preference order) that fits; null when none does. */
export function pickLayout(s: NSlide, layouts: LayoutInfo[], masters: string[]): SlidePlan | null {
  for (const m of masters) {
    let best: { l: LayoutInfo; rank: number } | null = null
    for (const l of layouts) {
      if (l.master !== m) continue
      const rank = rankLayout(s, l)
      if (rank === null) continue
      if (!best || rank < best.rank || (rank === best.rank && l.order < best.l.order)) best = { l, rank }
    }
    if (best) return assign(s.layout, best.l, false)
  }
  return null
}

const norm = (n: string): string => n.trim().toLowerCase()

/** The layout whose name equals `name` (case-insensitive, trimmed), masters in preference order; null when there is none. */
export function findLayoutByName(name: string, layouts: LayoutInfo[], masters: string[]): LayoutInfo | null {
  const want = norm(name)
  for (const m of masters) {
    const hit = layouts.filter((l) => l.master === m && l.name !== '' && norm(l.name) === want).sort((a, b) => a.order - b.order)[0]
    if (hit) return hit
  }
  return null
}

/** The distinct layout names of a deck (file text), in master preference order, for a refusal sentence. */
export function layoutNames(layouts: LayoutInfo[], masters: string[]): string[] {
  const out: string[] = []
  for (const m of masters) {
    for (const l of layouts.filter((x) => x.master === m).sort((a, b) => a.order - b.order)) {
      if (l.name && !out.includes(l.name)) out.push(l.name)
    }
  }
  return out
}
