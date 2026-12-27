import { posix } from 'node:path'
import type { MapMode, MapSource } from './contracts'
import { moduleKey, targets, words, type Page } from './rank'

/** Cheap first pass for repositories with thousands of files. The values
 * are lossy search keys, never used for identity, authorization or display.
 * Store only the histogram, relative module keys and checked metadata.
 * Rich analysis is reserved for the strongest candidates and neighbors. */
export interface Entry extends MapSource {
  id: string
  stamp: string
  revision: string
  bytes: number
  terms: Uint32Array
  starts: Uint16Array
  spans: Uint16Array
  titleTerms: string[]
  modules: string[]
  page?: Page
}

const MAX_TERMS = 4096
const MAX_VOCAB = 40000
const FRONTIER = 28
const PAIR = /\.(?:spec|test)s?\./i
const OTHER_TEST = /(?:^|\/)(?:test[s]?|__tests__)\//i
const TEST_TERMS = new Set(['test','tested','testcase','spec','regression','coverage','cover'])
const stripped = (id: string) => moduleKey(id.replace(PAIR, '.'))

function tokenKey(term: string): number {
  let value = 2166136261
  for (let i = 0; i < term.length; i++) value = Math.imul(value ^ term.charCodeAt(i), 16777619)
  return (value >>> 8) * 256
}

function position(entry: Entry, key: number) {
  const terms = entry.terms
  let left = 0, right = terms.length
  while (left < right) {
    const mid = (left + right) >>> 1
    if (terms[mid] < key) left = mid + 1
    else right = mid
  }
  return left < terms.length && terms[left] < key + 256 ? left : -1
}

/** Short-lived, per-build vocabulary avoids repeatedly splitting the same
 * identifiers. Released before any result is retained by the service. */
export function catalogBuilder() {
  const vocabulary = new Map<string,number[]>()
  return (id: string, info: MapSource, text: string, revision: string, stamp: string, bytes: number): Entry => {
    const counts = new Map<number,number[]>()
    let cursor = 0, size = 0
    const re = /[\p{L}\p{N}_$]+/gu
    let m
    while ((m = re.exec(text)) !== null) {
      const token = m[0]
      if (token.length < 2 || token.length > 90) continue
      let keys = vocabulary.get(token)
      if (!keys) {
        keys = words(token, 16).map(tokenKey)
        if (vocabulary.size < MAX_VOCAB) vocabulary.set(token, keys)
      }
      const group = cursor++ >>> 4
      for (const key of keys) {
        const prior = counts.get(key)
        if (prior) {
          if (prior.length < 12 && prior[prior.length-1] !== group) { prior.push(group); size++ }
        } else if (counts.size < MAX_TERMS) {
          counts.set(key,[group])
          size++
        }
      }
    }
    const terms = Uint32Array.from(counts.keys()).sort()
    const starts = new Uint16Array(terms.length + 1)
    const spans = new Uint16Array(size)
    for (let i = 0; i < terms.length; i++) {
      const places = counts.get(terms[i])!
      spans.set(places,starts[i])
      starts[i+1] = starts[i] + places.length
      terms[i] += places.length
    }
    const modules: string[] = []
    if (info.kind === 'code') {
      // A lexical candidate may nominate an import for the second pass.
      // Only the language parser may publish it as an actual relationship.
      for (const match of text.matchAll(/\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)["']([.@][\w./@-]{1,175})["']/g)) {
        if (modules.length >= 64) break
        modules.push(...targets(match[1], id))
      }
    }
    return { ...info, id, revision, stamp, bytes, terms, starts, spans,
      titleTerms: words(info.title, 40), modules }
  }
}

export interface Selection {
  entries: Entry[]
  scores?: Map<string,number>
  weights?: Map<string,number>
}

/** Use a length-normalized, inverse-document-frequency search for the
 * first pass. Include implementation/test pairs and immediate neighbors
 * before parsing so small wrappers don't crowd out their dependencies. */
export function selectCandidates(entries: Entry[], query: string, mode: MapMode, file?: string): Selection {
  if (entries.length <= FRONTIER * 2) return { entries }
  const terms = words(query, 36)
  const wantTests = terms.some(t => TEST_TERMS.has(t))
  const weights = new Map<string,number>()
  const scores = new Map<string,number>()
  const imports = new Map<string,string[]>()
  const groups = new Map<string,Entry[]>()
  const byKey = new Map<string,Entry>()
  let total = 0
  for (const entry of entries) {
    total += entry.terms.length
    const k = stripped(entry.id)
    const siblings = groups.get(k) ?? []
    siblings.push(entry)
    groups.set(k, siblings)
    byKey.set(moduleKey(entry.id), entry)
    for (const dep of entry.modules) {
      const relatives = imports.get(dep) ?? []
      relatives.push(entry.id)
      imports.set(dep, relatives)
    }
  }
  const avg = Math.max(1, total / entries.length)
  const raw = new Float64Array(entries.length)
  const proximity: Map<number,number>[] = []
  let termIndex = 0
  for (const term of terms) {
    let df = 0
    const key = tokenKey(term)
    const hits = new Int16Array(entries.length)
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]
      hits[i] = position(entry,key)
      if (hits[i] >= 0 || entry.titleTerms.includes(term)) df++
    }
    if (!df) continue
    const weight = (TEST_TERMS.has(term) ? 0.08 : 1) * Math.log(1 + (entries.length - df + 0.5) / (df + 0.5))
    weights.set(term, weight)
    termIndex++
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]
      const p = hits[i]
      if (p >= 0) {
        const freq = entry.terms[p] & 255
        raw[i] += weight * 2.2 * freq / (freq + 1.2 * (0.45 + 0.55 * entry.terms.length / avg))
        if (weight > 0.3) {
          // Reward terms clustered in a passage. The overlapping windows
          // contain positions only and can't become future conversation text.
          const scores = proximity[i] ??= new Map()
          let last = -2
          for (let j = entry.starts[p]; j < entry.starts[p+1]; j++) {
            const span = entry.spans[j]
            if (span - 1 !== last) scores.set(span-1, (scores.get(span-1) ?? 0) + weight)
            scores.set(span, (scores.get(span) ?? 0) + weight)
            last = span
          }
        }
      }
      if (entry.titleTerms.includes(term)) raw[i] += weight * 2
    }
  }
  const test = (id:string) => PAIR.test(id) || OTHER_TEST.test(id)
  for (let i = 0; i < entries.length; i++) {
    const {id, kind} = entries[i]
    let score = raw[i]
    if (termIndex > 1 && proximity[i]) score += Math.max(0,...proximity[i].values()) * 2.5
    if (mode === 'outline') {
      score += Math.log2(1 + (imports.get(moduleKey(id))?.length ?? 0))
      if (/^(?:index|main|app|readme|architecture)\./i.test(posix.basename(id))) score += 3
      if (kind === 'brief') score += 8
    }
    if (file === id) score += 100
    if (test(id) && !wantTests) score *= 0.44
    scores.set(id, score)
  }
  const rawScores = new Map(scores)
  const nudge = (id: string | undefined, bonus: number) => {
    if (!id || !scores.has(id)) return
    scores.set(id, Math.max(scores.get(id)!, rawScores.get(id)! + bonus))
  }
  for (const entry of entries) {
    const score = rawScores.get(entry.id)!
    if (!score) continue
    for (const sibling of groups.get(stripped(entry.id))!) {
      if (entry !== sibling && (wantTests || test(entry.id))) nudge(sibling.id, score * 0.58)
    }
    for (const key of entry.modules) {
      const fanIn = imports.get(key)?.length ?? 0
      nudge(byKey.get(key)?.id, score * (mode === 'impact' ? 0.12 : 0.28) / Math.max(1,Math.log2(1 + fanIn) / 3))
    }
    if (mode === 'impact') for (const id of imports.get(moduleKey(entry.id)) ?? []) nudge(id, score * 0.48)
    for (const id of entry.links ?? []) nudge(id, score * 0.48)
  }
  const sorted = (a:Entry,b:Entry) => scores.get(b.id)! - scores.get(a.id)! || a.id.localeCompare(b.id)
  const ordered = entries.filter(e => scores.get(e.id)! > 0).sort(sorted)
  const selected = new Set(ordered.slice(0, FRONTIER - 8))
  const origin = new Set(ordered.slice(0, 3).map(e => e.id))
  const neighbors = new Set<string>()
  for (const entry of selected) {
    if (!origin.has(entry.id)) continue
    for (const key of entry.modules) {
      const other = byKey.get(key)
      if (other) neighbors.add(other.id)
    }
    for (const id of imports.get(moduleKey(entry.id)) ?? []) neighbors.add(id)
    for (const id of entry.links ?? []) neighbors.add(id)
  }
  for (const entry of ordered) {
    if (selected.size >= FRONTIER) break
    if (neighbors.has(entry.id)) selected.add(entry)
  }
  for (const entry of ordered) {
    if (selected.size >= FRONTIER) break
    selected.add(entry)
  }
  return { scores, weights, entries: [...selected].sort(sorted) }
}
