import { posix } from 'node:path'
import type { MapMode, MapSource } from './contracts'
import { extractSymbols, type SymbolExtraction } from './symbols'
import type { Selection } from './catalog'

/** A current, non-executable view. Keep only terms and structure in memory,
 * never file bodies, statements, literals, prompts, or embeddings. */
export interface Page extends MapSource {
  id: string
  revision: string
  stamp?: string
  structure: SymbolExtraction
  terms: Set<string>
  titleTerms: Set<string>
  test: boolean
}
const STOP = new Set(('the this that with where what who when for are into and from exported export const let var function class ' +
  'is an by to or as if be of on do at we in it he me up was each them much line return using while would could please name ' +
  'how should which when will can does use its our your has have file files please give find could there these those ' +
  'before after return public private static async await current values value includes includes module code source ' +
  'what about using need show every only new true false current existing through each other while able their them ' +
  'defined definition locate constructed behavior including per like trace identify also such deciding ' +
  'effect affect affects changes change generated reaches appropriate containing').split(' '))

function stem(t: string): string {
  if (t.length > 5 && t.endsWith('ies')) return t.slice(0,-3) + 'y'
  if (t.length > 4 && t.endsWith('s') && !/(?:ss|us|is)$/.test(t)) t = t.replace(/(sh|ch|x|z|ss)es$/, '$1').replace(/(?<!s)s$/, '')
  // One spelling per component. Multiple independent hits for a single
  // suffix ("restricted", "restrict", ...) badly inflate document scores.
  if (t.length > 6) t = t.replace(/isation$|ization$/, 'ize').replace(/ise([ds]?)$/, 'ize$1').replace(/ly$/, '')
  if (t.length > 5) t = t.replace(/(?:ing|ed)$/, '')
  if (t.length > 5 && t.endsWith('er') && !t.endsWith('ter')) t = t.slice(0,-1)
  if (t.length >= 5 && t.endsWith('e')) return t.slice(0,-1)
  return t
}

/** Include both whole identifiers and their components. A full symbol is
 * a much stronger signal than a common word such as "run". */
export function words(input: string, limit = 24): string[] {
  const seen = new Set<string>()
  for (const m of input.matchAll(/\b([a-z]{2,})-([a-z]{2,})\b/ig)) {
    if (seen.size < limit) seen.add(stem((m[1] + m[2]).toLowerCase()))
  }
  for (const raw of input.matchAll(/[\p{L}\p{N}_$]+/gu)) {
    const token = raw[0]
    if (token.length > 90) continue
    const parts = token.replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2').replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2').split(/[ _$]+/)
    for (const s of [token, ...parts]) {
      if (s.length < 2 || /^\d+$/.test(s)) continue
      const t = s.toLowerCase()
      if (!STOP.has(t)) {
        seen.add(stem(t))
      }
      if (seen.size >= limit) return [...seen]
    }
  }
  return [...seen]
}

export function makePage(id: string, info: MapSource, revision: string, text: string, stamp?: string): Page {
  const code = info.kind === 'code'
  const structure: SymbolExtraction = code ? extractSymbols(id, text) : { symbols: [], imports: [], partial: false }
  return { id, ...info, revision, stamp, structure, test: /(?:^|[./_-])(?:test[s]?|spec[s]?|__tests__)(?:[./_-]|$)/i.test(id),
    titleTerms: new Set(words(info.title, 40)),
    terms: new Set(words(text.slice(0, 100_000), code ? 420 : 640)) }
}

const ext = /\.(?:[cm]?[jt]sx?|pyi?|rs|go|cs|java|mdx?|rst)$/i
export function moduleKey(key: string) { return key.replace(ext, '').replace(/\/index$/, '') }
export function targets(path: string, file: string): string[] {
  if (path.startsWith('.')) return [moduleKey(posix.join(posix.dirname(file), path))]
  if (path.startsWith('@/')) return ['src/' + moduleKey(path.slice(2))]
  if (/^@(shared|main|renderer|preload)\//.test(path)) return ['src/' + moduleKey(path.slice(1))]
  return []
}

export type Link = 'imports' | 'imported by' | 'calls' | 'used by' | 'linked' | 'mentioned by'
export interface Ranked {
  page: Page
  rank: number
  match: number
  exact: number
  related?: { id: string; via: Link }
  hints: string[]
  links: { id: string; via: Link }[]
  recalled: boolean
}

function count(tokens: Set<string>, weights: Map<string,number>) {
  let sum = 0
  for (const [word, weight] of weights) if (tokens.has(word)) sum += weight
  return sum
}

/** Local edges only. Resolve actual imports before ambiguous unqualified
 * names. Relationships describe static candidates, never runtime certainty. */
export function rankPages(
  pages: Page[], query: string, mode: MapMode, remembered: ReadonlySet<string> = new Set(), selection?: Selection
): Ranked[] {
  const q = words(query)
  const exact = new Set((query.match(/[$_\p{L}][\p{L}\p{N}_$]*/gu) ?? []).filter(w => !STOP.has(w.toLowerCase()) && w.length > 1))
  const weights = new Map<string,number>()
  for (const word of q) {
    let n = 0
    for (const page of pages) if (page.terms.has(word) || page.titleTerms.has(word)) n++
    weights.set(word, selection?.weights ? selection.weights.get(word) ?? 0 :
      1 + Math.min(3, Math.log((pages.length + 1)/(n + 1))))
  }
  const rows = new Map<string,Ranked>()
  const modules = new Map<string,string | null>()
  const defs = new Map<string,string | null>()
  const seenKey = (map: Map<string,string | null>, key: string, id: string) =>
    map.set(key, map.has(key) && map.get(key) !== id ? null : id)
  for (const page of pages) {
    const { id, structure } = page
    if (page.kind === 'code') seenKey(modules, moduleKey(id), id)
    let strength = 0
    let symbolScore = 0
    const hints: string[] = []
    for (const sym of structure.symbols) {
      if (sym.exported && sym.kind !== 'alias') seenKey(defs, sym.name, id)
      if (sym.kind === 'alias' && mode === 'find') continue
      const literal = exact.has(sym.name) && (!selection?.weights || (weights.get(stem(sym.name.toLowerCase())) ?? 0) > 1.8)
      if (literal) {
        strength = Math.max(strength, sym.exported ? 2 : 1)
        if (hints.length < 6) hints.push(sym.name)
      }
      const relevance = count(new Set(words(sym.name, 14)), weights)
      if (relevance > 0) symbolScore = Math.max(symbolScore, relevance * (sym.exported ? 2.5 : 1.6))
    }
    const title = count(page.titleTerms, weights)
    const person = page.kind !== 'code' && /\bwho\b/i.test(query) &&
      /\b(?:owner[s]?|roles?|contacts?|responsibilit(?:y|ies)|people|team)\b/i.test(page.title.replace(/[._-]/g,' '))
    const body = selection?.scores?.get(id)
    const bodyScore = count(page.terms, weights)
    const match = (body === undefined ? bodyScore + title * 1.35 + symbolScore + strength * 9 +
      (page.kind === 'brief' && title ? 1 : 0) : body + symbolScore * 0.28 + strength * 7) +
      (person && bodyScore ? Math.min(3,bodyScore*0.6) : 0)
    const recalled = remembered.has(id) && match > 0
    const testPenalty = !selection?.scores && page.test && !q.some(t => t === 'test' || t === 'spec') ? 0.45 : 1
    rows.set(id, { page, rank: (match + (recalled ? 3 : 0)) * testPenalty, match, exact: strength, hints, links: [], recalled })
  }
  const edge = (from: Ranked, id: string | null | undefined, via: Link, reverse: Link) => {
    if (!id || id === from.page.id || from.links.length >= 72) return
    const to = rows.get(id)
    if (!to || from.links.some(e => e.id === id)) return
    from.links.push({id,via})
    if (to.links.length < 120 && !to.links.some(e => e.id === from.page.id)) to.links.push({id:from.page.id,via:reverse})
  }
  for (const row of rows.values()) {
    const {page} = row
    for (const id of page.links ?? []) edge(row, id, 'linked', 'mentioned by')
    const bindings = new Set<string>()
    for (const imp of page.structure.imports) {
      for (const name of imp.names) bindings.add(name)
      for (const key of targets(imp.path, page.id)) edge(row, modules.get(key), 'imports', 'imported by')
    }
    for (const sym of page.structure.symbols) for (const name of sym.refs) {
      if (name.length > 4 && !bindings.has(name)) edge(row, defs.get(name), 'calls', 'used by')
    }
  }
  const sorted = (a: Ranked,b: Ranked) => b.rank - a.rank || b.exact - a.exact || a.page.id.localeCompare(b.page.id)
  const ordered = [...rows.values()].sort(sorted)
  if (mode === 'outline') {
    // Degree and weighted inbound links identify central modules. A small
    // test penalty leaves space for the production entry points.
    for (const row of ordered) {
      row.rank += 0.1 + Math.log2(1 + row.links.reduce((n,e) => n + (e.via === 'imported by' ? 2 : 1), 0))
      if (/^(?:index|main|app|readme|architecture)\./i.test(posix.basename(row.page.id))) row.rank += 3
      if (row.page.kind === 'brief') row.rank += 6
      if (row.page.test) row.rank *= 0.55
    }
  }
  // Homonyms are common in multi-package repositories. When two named
  // symbols are connected, favor that neighborhood over a disconnected
  // definition of the same name. Preserve alternatives when ambiguous.
  const exactRows = ordered.filter(x=>x.exact)
  if (exactRows.length > 1 && mode !== 'outline') {
    const connected = new Set(exactRows.filter(row => row.links.some(e =>
      rows.get(e.id)?.hints.some(h => !row.hints.includes(h)))))
    const anchored = new Set([...connected].flatMap(r => r.hints))
    for (const row of exactRows) {
      if (!connected.has(row) && row.hints.every(h => anchored.has(h))) row.rank *= 0.22
    }
  }
  const seeds = ordered.filter(x => x.rank > 0 && (!ordered[0]?.exact || x.exact && x.rank >= ordered[0].rank * 0.35))
    .sort(sorted).slice(0, 4)
  // Follow each direction separately. Walking from a consumer down to a
  // common helper and back up to unrelated consumers bloats small answers.
  const boost = new Map<string,number>()
  for (const start of seeds) {
    let frontier = [{ node:start, forward:true }]
    const seen = new Set<string>([start.page.id])
    for (let depth = 1; depth <= 2; depth++) {
      const next: typeof frontier = []
      for (const {node:row,forward} of frontier) {
        for (const e of row.links) {
          if (seen.has(e.id)) continue
          const neighbor = rows.get(e.id)!
          const caller = e.via === 'used by' || e.via === 'imported by'
          const direction = caller === (mode === 'impact') || e.via === 'linked' || e.via === 'mentioned by'
          if (depth > 1 && (!direction || !forward)) continue
          seen.add(e.id)
          let weight = (direction ? 1 : 0.22) * (depth === 1 ? 0.7 : 0.45)
          if (e.via === 'calls' || e.via === 'used by') weight *= 0.68
          if (neighbor.page.test && mode !== 'impact' && !q.includes('test')) weight *= 0.45
          const score = Math.min(30, start.rank) * weight
          if (score > (boost.get(e.id) ?? 0)) {
            neighbor.related = { id: row.page.id, via: e.via }
            boost.set(e.id, score)
          }
          if (next.length < 24) next.push({node:neighbor,forward:direction})
        }
      }
      frontier = next
    }
  }
  for (const row of ordered) row.rank += boost.get(row.page.id) ?? 0
  return ordered.filter(row => row.rank > 0).sort(sorted)
}
