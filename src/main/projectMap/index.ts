import { createHash } from 'node:crypto'
import { setImmediate as yieldTurn } from 'node:timers/promises'
import { makePage, rankPages, words, type Page, type Ranked } from './rank'
import { catalogBuilder, selectCandidates, type Entry } from './catalog'
import { hasPrivateMapKey, isUnsafeMapText } from './privacy'
import type { MapSource, MapSources, MapAnchor, MapAnswer, MapRequest, MapMode } from './contracts'

export type OpenMap = () => Promise<MapSources | undefined>
export interface MapOptions {
  followed?: MapAnchor
  current?: () => boolean
  redact?: (text: string) => string
  /** A scoped directory of prior evidence digests. Only boost after validating current content. */
  recalled?: (id: string, revision: string) => 'current' | 'changed' | undefined
  reference?: (anchor: MapAnchor) => string
  maxBytes?: number
  maxFiles?: number
}

export const revisionOf = (body: string) => createHash('sha256').update(body).digest('hex')
const MAX_FILES = 4000
const MAX_BYTES = 48 * 1024 * 1024
const MAX_PARSED = 128
const clean = (s: string, options: MapOptions) => !isUnsafeMapText(s) && (!options.redact || s === options.redact(s))
const json = (result: unknown) => JSON.stringify(result).replace(/</g,'\\u003c').replace(/>/g,'\\u003e')
const safeLine = (raw: string, opts: MapOptions) => {
  const text = raw.trim()
  if (!text || raw.length > 1400 || !clean(raw, opts)) return ''
  return text.length > 320 ? text.slice(0, 319) + '…' : text
}

function snippetLines(body: string, opts: MapOptions, limit?: number): string[] {
  // A PEM header taints the block payload as well. Apply exact redaction to the original text so a
  // secret spanning several lines cannot survive as individual fragments.
  if (hasPrivateMapKey(body)) return []
  const redacted = opts.redact?.(body)
  if (redacted === undefined || redacted === body) return body.split(/\r\n?|\n/, limit)
  const lines = body.split(/\r\n?|\n/)
  const kept = redacted.split(/\r\n?|\n/)
  if (kept.length !== lines.length) return []
  if (limit !== undefined && lines.length > limit) lines.length = limit
  return lines.map((line, i) => line === kept[i] ? line : '')
}

function snippets(row: Ranked, lines: string[], query: string, mode: MapMode, opts: MapOptions, adjacent: ReadonlySet<string>,
  weights?: Map<string,number>) {
  const terms = new Set(words(query))
  const exact = (query.match(/[$_\p{L}][\p{L}\p{N}_$]*/gu) ?? []).filter(w => w.length > 2 && words(w, 1).length).slice(0, 24)
  const { structure } = row.page
  const names = new Set([...row.hints, ...adjacent])
  const defs = new Set<number>()
  const blocks = new Set<number>()
  const relevant = new Map<number,number>()
  for (const s of structure.symbols) {
    if (weights) {
      const match = words(s.name).filter(t => terms.has(t))
      const total = match.reduce((n,t) => n + (weights.get(t) ?? 0),0)
      if (total > 0) {
        relevant.set(s.line, (s.exported ? 2 : 1.5) * total)
        for (let n = s.line + 1; n <= Math.min(s.endLine, s.line+80); n++)
          relevant.set(n, Math.max(relevant.get(n) ?? 0, total * 0.65))
      }
    }
    if (names.has(s.name)) {
      defs.add(s.line)
      for (let n=s.line; n<=Math.min(s.endLine, s.line+24); n++) blocks.add(n)
    }
  }
  const matches: {line:number; score:number; text:string}[] = []
  for (let i=0; i<lines.length; i++) {
    const text = lines[i].trim()
    if (!text || text.length > 1400 || /^[{}();,[\]\s]+$/.test(text)) continue
    const n = i + 1
    let score = defs.has(n) ? (weights && !row.hints.length ? 3 : 24) : blocks.has(n) ? (weights ? 1 : 5) : 0
    score += relevant.get(n) ?? 0
    if (mode === 'outline') {
      if (/^(?:export|class |def |function |func |#|title:)/i.test(text)) score += 4
    } else {
      const set = words(text, 72)
      for (const t of set) if (terms.has(t)) score += weights ? 2 * (weights.get(t) ?? 0) : 4
      if (exact.some(s => text.includes(s))) score += weights ? 0.7 : 3
      if ([...names].some(s => text.includes(s))) score += weights ? 2 : 6
      if (weights && row.page.kind === 'code') {
        if (/^(?:import\s|export type |interface |type )/.test(text)) score *= 0.48
        if (/^(?:it|test|describe)(?:\.\w+)?\s*\(/.test(text)) score *= 1.75
        if (/^(?:if\s*\(|return |(?:const|let) .+? = \w+\()/.test(text)) score *= 1.28
      }
      if (row.page.kind !== 'code' && /^(?:#|[A-Z][^:]{1,44}:)/.test(text)) score += 0.5
    }
    if (row.page.kind === 'code' && /^(?:[/][/*]|\*)/.test(text)) score = score > 6 ? 1 : 0
    if (score > 0) matches.push({ line: n, score, text: lines[i] })
  }
  matches.sort((a,b) => b.score - a.score || a.line-b.line)
  const chosen = matches.slice(0, 18)
  if (!chosen.length) {
    for (const s of structure.symbols.filter(s => s.exported).slice(0,4))
      chosen.push({line:s.line,score:1,text:lines[s.line-1] ?? ''})
    if (!chosen.length && row.related) {
      const n = structure.imports[0]?.line ?? 1
      chosen.push({line:n,score:1,text:lines[n-1] ?? ''})
    }
  }
  return chosen.flatMap(m => {
    const text = safeLine(m.text, opts)
    return text ? [{line:m.line, text:`${m.line} ${text}`}] : []
  })
}

const safeInfo = (s: MapSource | undefined, opts: MapOptions): s is MapSource =>
  !!s && s.title.length <= 1024 && clean(s.title, opts)

function around(lines: string[], line: number, opts: MapOptions) {
  if (line > lines.length) return []
  const found = []
  for (let d = 0; d <= 24; d++) {
    for (const n of d ? [line-d,line+d] : [line]) {
      if (n < 1 || n > lines.length) continue
      const text = safeLine(lines[n-1],opts)
      if (text) found.push({line:n,text:n + ' ' + text})
    }
  }
  return found
}

/** Process-local parsing cache. There are no file contents in this cache.
 * Each request rediscovers visibility and reopens every returned source.
 * All edges are derived from this request's visible set. */
export class ProjectIndex {
  private pages = new Map<string, Entry>()
  private parsed = new Set<Entry>()

  clear() { this.pages.clear(); this.parsed.clear() }
  get size() { return this.pages.size }

  /** Keep only search fingerprints, file IDs and import candidates. Discard
   * every parsed symbol table, term string and rich metadata on release. */
  compact() {
    this.parsed.clear()
    let bytes = 0
    for (const [id,page] of this.pages) {
      delete page.page
      if (page.title !== id || page.kind !== 'code' && page.kind !== 'document' || page.by || page.links) {
        this.pages.delete(id)
        continue
      }
      bytes += page.terms.byteLength + page.spans.byteLength + page.starts.byteLength + 512 +
        (id.length + page.modules.join().length + page.titleTerms.join().length) * 2
    }
    return bytes
  }

  async query(open: OpenMap, request: MapRequest, opts: MapOptions = {}): Promise<MapAnswer> {
    const current = () => !opts.current || opts.current()
    const check = () => { if (!current()) throw new Error('Map request superseded.') }
    check()
    if ([request.query, request.file].some(value => value && !clean(value, opts)))
      throw new Error('Leave credentials and hidden characters out of map requests.')
    const source = await open()
    if (!source) throw new Error('Project sources are unavailable.')
    const query = request.query?.trim().slice(0, 500) ?? ''
    const mode = request.line ? 'find' : request.mode ?? (!query ? 'outline' :
      /\b(callers?|consumers?|affected|impact|depends on|dependents?|uses of|calls to)\b/i.test(query) ? 'impact' : 'find')
    const terms = words(query)
    const compact = mode === 'find' && terms.length <= 3
    const limit = Number.isFinite(request.budget) ? Math.min(6200, Math.max(480, Math.floor(request.budget!))) :
      compact ? 1300 : mode === 'outline' ? 1800 : 2650
    const direct = !!request.file && mode !== 'impact'
    const listing = direct ? {files:[request.file!],partial:false,stamps:undefined} : await source.list()
    check()
    const max = Math.min(MAX_FILES, opts.maxFiles ?? MAX_FILES)
    const bytes = Math.min(MAX_BYTES, opts.maxBytes ?? MAX_BYTES)
    let partial = listing.partial || listing.files.length > max
    let scanned = 0, parsed = 0, invalidated = 0
    let yielded = performance.now()
    const visible = new Set(listing.files)
    if (!direct) for (const key of this.pages.keys()) if (!visible.has(key)) this.pages.delete(key)
    const weight = (id:string) => {
      const tokens = new Set(words(id))
      return (id === request.file ? 100 : 0) + terms.reduce((sum,w) => sum + (tokens.has(w) ? 2 : 0), 0) +
        (/(?:^|\/)(?:main|index|readme|architecture)\./i.test(id) ? 1 : 0)
    }
    const ids = listing.files.map(id => ({id,weight:weight(id)})).sort((a,b) => b.weight-a.weight || a.id.localeCompare(b.id))
    const catalog: Entry[] = []
    const buildEntry = catalogBuilder()
    const remembered = new Set<string>()
    let inSlice = 0
    for (const {id} of ids.slice(0,max)) {
      const spent = performance.now()-yielded
      if (spent > 12 && (inSlice >= 6 || spent > 20)) {
        await yieldTurn()
        check()
        yielded = performance.now()
        inSlice = 0
      }
      inSlice++
      if (!id || id.length > 1024 || !clean(id, opts)) continue
      const info = source.info(id)
      if (!safeInfo(info, opts)) continue
      const stamp = listing.stamps?.get(id) ?? await source.stamp(id)
      if (!stamp) { this.pages.delete(id); continue }
      let entry = request.fresh ? undefined : this.pages.get(id)
      // Charge the same visible corpus on a cold and an incremental query.
      // Otherwise repeating a partial query gradually broadens its scope.
      if (scanned >= bytes) { partial = true; break }
      if (!entry || entry.stamp !== stamp || entry.title !== info.title || entry.kind !== info.kind) {
        const raw = source.readNow ? source.readNow(id) : await source.read(id)
        check()
        if (!raw) { this.pages.delete(id); continue }
        const size = Buffer.byteLength(raw.text)
        if (scanned + size > bytes) { partial = true; break }
        if (entry && entry.revision === raw.revision && entry.title === info.title && entry.kind === info.kind) {
          entry.stamp = stamp
        } else {
          entry = buildEntry(id,info,raw.text,raw.revision,stamp,size)
        }
        this.pages.delete(id)
        if (this.pages.size >= MAX_FILES) this.pages.delete(this.pages.keys().next().value!)
        this.pages.set(id,entry)
      }
      scanned += entry.bytes
      if (scanned > bytes) { partial = true; break }
      catalog.push(entry)
      const recall = opts.recalled?.(id, entry.revision)
      if (recall === 'current') remembered.add(id)
      if (recall === 'changed') invalidated++
    }
    check()
    const selection = selectCandidates(catalog,query,mode,request.file)
    const pages: Page[] = []
    for (const entry of selection.entries) {
      if (performance.now() - yielded > 12) { await yieldTurn(); check(); yielded = performance.now() }
      if (!entry.page) {
        const raw = source.readNow ? source.readNow(entry.id) : await source.read(entry.id)
        check()
        if (!raw || raw.revision !== entry.revision) { partial = true; continue }
        const info = source.info(entry.id)
        if (!safeInfo(info,opts)) continue
        entry.page = makePage(entry.id, info, raw.revision, raw.text, entry.stamp)
        parsed++
      }
      this.parsed.delete(entry)
      this.parsed.add(entry)
      if (this.parsed.size > MAX_PARSED) {
        const oldest = this.parsed.values().next().value!
        delete oldest.page
        this.parsed.delete(oldest)
      }
      pages.push(entry.page)
    }
    check()
    const ranked = rankPages(pages, request.line ? '' : query, request.line ? 'outline' : mode, remembered, selection)
    const top = ranked[0]
    const precise = mode === 'find' && top && top.hints.some(name =>
      (/^[A-Z][A-Z0-9_]+$/.test(name) || /\bdefin(?:ed|ition)\b/i.test(query)) && terms.every(t => words(name).includes(t)))
    const prose = top && top.page.kind !== 'code' && top.page.kind !== 'document'
    const definition = mode === 'find' && top?.exact && /\b(?:defines?|defined|definition|declar(?:es|ed|ation))\b/i.test(query)
    const focused = !selection.scores && mode !== 'outline'
    const floor = !focused ? (mode === 'impact' ? 0.12 : 0.23) : prose ? 0.38 :
      mode === 'impact' ? 0.29 : top?.exact ? 0.46 : 0.34
    const available = ranked.filter(r => mode === 'outline' || r.rank >= top.rank * floor)
    const count = mode === 'outline' ? 14 : precise ? 1 : definition ? 2 : prose && focused ? compact ? 2 : 5 :
      focused && mode === 'find' ? compact ? 3 : 5 : compact ? 4 : 8
    const targets = available.slice(0,count)
    if (direct && !targets.length && pages[0] && !query) targets.push(...rankPages(pages, '', 'outline'))
    const lookup = new Map(pages.map(p => [p.id,p]))
    // Only include edges to a source that was independently re-authorized.
    const fresh = await open()
    if (!fresh) throw new Error('Project sources changed before publication.')
    const bodies = new Map<string,string>()
    for (const row of targets) {
      check()
      const item = await fresh.read(row.page.id)
      if (!item || item.revision !== row.page.revision) { partial = true; continue }
      bodies.set(row.page.id,item.text)
    }
    check()
    const rows = targets.filter(t => bodies.has(t.page.id))
    const results: Record<string,unknown>[] = []
    const anchors: MapAnchor[] = []
    let recalled = 0
    const envelope = () => json({ data: 'Navigation only. Check current sources before edits or conclusions.',
      ...(partial ? { partial: true } : {}), results })
    const room = Math.max(1, Math.min(rows.length, mode === 'outline' ? 8 : compact ? 3 : 5))
    for (const row of rows) {
      if (anchors.length >= (mode === 'outline' ? 12 : 8)) break
      const page = row.page
      const related = row.links.filter(e => bodies.has(e.id)).slice(0, 4)
      const adjacent = new Set<string>()
      for (const e of related) {
        if (e.via !== 'imported by') continue
        const other = lookup.get(e.id)
        for (const imp of other?.structure.imports ?? []) {
          for (const name of imp.names) if (page.structure.symbols.some(s => s.name === name)) adjacent.add(name)
        }
      }
      const bodyLines = snippetLines(bodies.get(page.id)!,opts,request.line ? undefined : 24000)
      const lines = request.line ? around(bodyLines,request.line,opts) :
        snippets(row,bodyLines,query,mode,opts,adjacent,selection.weights)
      const first = lines[0]?.line ?? 1
      const symbols = page.structure.symbols.filter(s => s.exported && clean(s.name,opts)).slice(0,8)
      if (mode !== 'outline' && !lines.length && !symbols.length) continue
      const anchor: MapAnchor = { id:page.id, revision:page.revision, line:first, mode, label:page.title }
      const ref = opts.reference?.(anchor) ?? 'm' + (anchors.length+1)
      const result: Record<string,unknown> = { ref, file:page.id, ...(page.title !== page.id ? { title:page.title } : {}),
        ...(page.by ? {by:page.by} : {}), ...(row.recalled ? {previouslyUsed:true} : {}) }
      if (opts.followed?.id === page.id && opts.followed.revision !== page.revision) result.changed = true
      if (page.structure.partial) result.partial = true
      const selected: string[] = []
      const left = limit - envelope().length - 6
      const share = selection.scores && mode !== 'outline' ? room : Math.max(room,Math.min(rows.length,7))
      const allowance = Math.min(left, Math.max(245, Math.floor((limit-100)/share) + (anchors.length === 0 ? 95 : 0)))
      const names = symbols.map(s => s.name+':'+s.line)
      if (mode === 'outline' && names.length) result.defines = names
      if (related.length && mode !== 'find') result.links = related.map(e => [e.via,e.id])
      if (json(result).length > allowance) delete result.links
      if (json(result).length > allowance) delete result.defines
      if (!result.defines || mode !== 'outline') {
        result.lines = selected
        for (const l of lines) {
          const cap = request.line ? 32 : precise || definition ? 2 : page.kind === 'code' ?
            selection.scores ? 10 : 5 : focused ? (compact || anchors.length > 1 ? 2 : 3) : 4
          if (selected.length >= cap) break
          selected.push(l.text)
          if (json(result).length > (selected.length === 1 ? left : allowance)) selected.pop()
        }
        if (!selected.length && names.length && mode === 'outline') result.defines = names.slice(0,2)
        if (!selected.length && !result.defines) continue
      }
      if (json(result).length > left) continue
      // The citation names an actual line in the packet, even when a very
      // long high-ranked line was skipped to stay within the envelope.
      if (selected.length) anchor.line = Number.parseInt(selected[0],10)
      selected.sort((a,b) => Number.parseInt(a,10)-Number.parseInt(b,10))
      results.push(result)
      anchors.push(anchor)
      if (row.recalled) recalled++
    }
    check()
    return { text: envelope(), anchors, indexed:catalog.length, parsed, partial, recalled, invalidated }
  }
}
