/**
 * Pure helpers over the parsed `word/styles.xml` and `word/numbering.xml` of a .docx (xmlLite trees, never text), used
 * by editDocx.ts and docxTemplate.ts to make inserted Markdown look like the document it goes into: which style a
 * heading, a body paragraph, a list item, a table, a link or a code block should carry, and which existing list
 * definition a list may reuse. Nothing here reads or writes a package; every name and id is data from the file and is
 * only ever compared, never evaluated.
 *
 * Matching rules. A style is found by its `w:name` (case-insensitive, trimmed) or by its `w:styleId`, within the wanted
 * type (paragraph, character, table). The names tried are Word's canonical English names, which Word keeps in
 * styles.xml whatever the user interface language is. A "plain body paragraph" (the neighbour a new paragraph copies
 * its style from) is one with text, no list numbering, no outline level and a style that is not a heading, title,
 * caption, table of contents, list, header, footer, footnote, quote or similar, checked through the basedOn chain.
 * A list definition is reusable when its level 0 is a bullet, or a plain decimal "%1." / "%1)", and nothing links it to
 * a paragraph style or a numbering style (a heading numbering scheme must not number list items).
 */
import type { XmlEl } from './xmlLite'

export interface StyleInfo {
  name: string
  type: string
  basedOn?: string
  outline?: number
  /** `w:default="1"`: the default style of its type. */
  isDefault: boolean
  qFormat: boolean
  /** The style's own paragraph properties carry list numbering. */
  hasNumPr: boolean
}

/** Value of the attribute whose local name is `local` (any prefix). */
export function attrBy(el: XmlEl, local: string): string | undefined {
  if (local in el.attrs) return el.attrs[local]
  for (const k of Object.keys(el.attrs)) if (k.endsWith(`:${local}`)) return el.attrs[k]
  return undefined
}

export function indexStyles(root: XmlEl): Map<string, StyleInfo> {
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
    const def = (attrBy(s, 'default') ?? '').toLowerCase()
    out.set(id, {
      name: (nameEl ? attrBy(nameEl, 'val') : undefined) ?? '',
      type: (attrBy(s, 'type') ?? 'paragraph').toLowerCase(),
      basedOn: basedEl ? attrBy(basedEl, 'val') : undefined,
      outline: lvl !== undefined && Number.isInteger(lvl) ? lvl : undefined,
      isDefault: def === '1' || def === 'true' || def === 'on',
      qFormat: s.children.some((c) => c.name === 'qFormat'),
      hasNumPr: !!ppr?.children.some((c) => c.name === 'numPr')
    })
  }
  return out
}

export function headingLevelOfStyle(styles: Map<string, StyleInfo>, id: string): number | null {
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

const norm = (s: string): string => s.trim().toLowerCase()
const squash = (s: string): string => norm(s).replace(/\s+/g, '')

/**
 * The id of the first style of `type` that one of `names` names, trying the names in the order given (a name match, or
 * an id equal to the name without spaces: "ListParagraph" for "List Paragraph"). Null when none.
 */
export function findStyleByNames(index: Map<string, StyleInfo>, type: string, names: string[]): string | null {
  for (const want of names) {
    const w = norm(want)
    for (const [id, info] of index) if (info.type === type && norm(info.name) === w) return id
    const sq = squash(want)
    for (const [id, info] of index) if (info.type === type && id.toLowerCase() === sq) return id
  }
  return null
}

/** A style the agent named: by exact styleId first, then by name or id case-insensitively. Paragraph styles only. */
export function findParagraphStyle(index: Map<string, StyleInfo>, wanted: string): string | null {
  const w = norm(wanted)
  if (!w) return null
  const exact = index.get(wanted)
  if (exact && exact.type === 'paragraph') return wanted
  for (const [id, info] of index) if (info.type === 'paragraph' && norm(info.name) === w) return id
  for (const [id, info] of index) if (info.type === 'paragraph' && id.toLowerCase() === w) return id
  return null
}

/** Names of paragraph styles for a refusal listing: the ones Word shows in its gallery first, then the rest, file order. */
export function paragraphStyleNames(index: Map<string, StyleInfo>, limit: number): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const all = [...index.values()].filter((s) => s.type === 'paragraph' && s.name)
  for (const s of [...all.filter((x) => x.qFormat), ...all.filter((x) => !x.qFormat)]) {
    if (seen.has(s.name)) continue
    seen.add(s.name)
    out.push(s.name.slice(0, 120))
    if (out.length >= limit) break
  }
  return out
}

/** Paragraph style names that are never "plain body text". */
const NOT_BODY = /^(heading\b|title$|subtitle$|caption$|toc\b|table of (contents|figures|authorities)|list\b|header$|footer$|footnote|endnote|quote$|intense quote$|block text$|index\b|bibliography$|macro|annotation|comment|toa heading$|envelope|signature$)/i

/** True when a paragraph in this style (undefined = no pStyle) can serve as the model for new body paragraphs. */
export function isPlainBodyStyle(index: Map<string, StyleInfo>, id: string | undefined): boolean {
  if (id === undefined) return true
  let cur: string | undefined = id
  for (let hop = 0; cur && hop < 10; hop++) {
    const info = index.get(cur)
    if (!info) return hop === 0 ? false : true
    if (NOT_BODY.test(info.name.trim())) return false
    if (info.outline !== undefined && info.outline >= 0 && info.outline < 9) return false
    if (info.hasNumPr) return false
    cur = info.basedOn
  }
  return true
}

// ---------------------------------------------------------------------------------------------------------------------
// Numbering
// ---------------------------------------------------------------------------------------------------------------------

export interface NumberingFacts {
  /** abstractNumId -> what level 0 is, for definitions a list may reuse (bullet or plain decimal); others are absent. */
  reusable: Map<number, 'bullet' | 'decimal'>
  /** Every w:num in file order. */
  nums: Array<{ numId: number; abstractId: number }>
}

export function readNumbering(root: XmlEl): NumberingFacts {
  const reusable = new Map<number, 'bullet' | 'decimal'>()
  const nums: NumberingFacts['nums'] = []
  for (const c of root.children) {
    if (c.name === 'abstractNum') {
      const id = Number(attrBy(c, 'abstractNumId'))
      if (!Number.isInteger(id)) continue
      if (c.children.some((k) => k.name === 'numStyleLink' || k.name === 'styleLink')) continue
      const lvls = c.children.filter((k) => k.name === 'lvl')
      if (lvls.some((l) => l.children.some((k) => k.name === 'pStyle'))) continue
      const l0 = lvls.find((l) => attrBy(l, 'ilvl') === '0')
      if (!l0) continue
      const fmtEl = l0.children.find((k) => k.name === 'numFmt')
      const fmt = fmtEl ? attrBy(fmtEl, 'val') : undefined
      if (fmt === 'bullet') reusable.set(id, 'bullet')
      else if (fmt === 'decimal') {
        const txt = l0.children.find((k) => k.name === 'lvlText')
        if (txt && /^%1[.)]?$/.test(attrBy(txt, 'val') ?? '')) reusable.set(id, 'decimal')
      }
    } else if (c.name === 'num') {
      const numId = Number(attrBy(c, 'numId'))
      const ref = c.children.find((k) => k.name === 'abstractNumId')
      const abstractId = ref ? Number(attrBy(ref, 'val')) : NaN
      if (Number.isInteger(numId) && Number.isInteger(abstractId)) nums.push({ numId, abstractId })
    }
  }
  return { reusable, nums }
}

/** How many times each numId is used in the text of a part (a heuristic for picking the document's usual list). */
export function numIdUsage(partText: string): Map<number, number> {
  const out = new Map<number, number>()
  const re = /<(?:[\w.-]+:)?numId\s[^>]*?val\s*=\s*"(\d+)"/g
  for (let m = re.exec(partText); m; m = re.exec(partText)) out.set(Number(m[1]), (out.get(Number(m[1])) ?? 0) + 1)
  return out
}

/** The reusable list definition of this kind that the document uses most (first in the file on a tie), or null. */
export function pickListDefinition(facts: NumberingFacts, kind: 'bullet' | 'decimal', usage: Map<number, number>): { numId: number; abstractId: number } | null {
  let best: { numId: number; abstractId: number } | null = null
  let bestUse = -1
  for (const n of facts.nums) {
    if (facts.reusable.get(n.abstractId) !== kind) continue
    const use = usage.get(n.numId) ?? 0
    if (use > bestUse) {
      best = n
      bestUse = use
    }
  }
  return best
}
