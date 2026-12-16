import type { KnowledgeGraph, KnowledgeNode } from '@shared/types'
import { runTag } from '@shared/view/runLabels'
import type { ItemSource, KindMark, KnowledgeItem, RelatedRow, RunFacts } from './knowledge'
import { NOTE_KIND, itemCreatedAt, itemKind, itemRetired, itemSource, keyWords, kindColor, kindLabel, kindMark, roleWord } from './knowledge'

/**
 * Pure helpers behind the Knowledge page of the app redesign (docs/design/app-design-system/pages/Knowledge.md): the
 * context-row sentence, row meta and age, the details card's provenance strip, the "Linked to" row words and the kind
 * colours on the chart palette. No DOM, no React. Item text passed in is untrusted: these helpers only join it into
 * strings that React renders as text.
 */

// ---- kind colours (SPEC 13.2: people s2, organisations s1, decisions s5, risks s4, notes s3) ----

const KIND_SERIES: Record<string, string> = {
  person: 'var(--chart-s2)',
  organisation: 'var(--chart-s1)',
  decision: 'var(--chart-s5)',
  risk: 'var(--chart-s4)',
  [NOTE_KIND]: 'var(--chart-s3)'
}

/**
 * The colour of a kind on this page: the five drawn kinds take the chart series; every other kind keeps its own slot
 * from `kindColor` (OPEN-QUESTIONS 36), mixed with the theme's node ink as before (`--neural-node-mix`, tokens.css) so a
 * light slot still reaches 3:1 on the light stage. `kindMark` still tells kinds that share a colour apart.
 */
export function kindSeries(kind: string): string {
  return Object.hasOwn(KIND_SERIES, kind) ? KIND_SERIES[kind] : `color-mix(in srgb, ${kindColor(kind)} var(--neural-node-mix), var(--neural-node-ink))`
}

/**
 * A graph node's fill: the kind's colour with a share of the theme's node ink (`--neural-series-mix`, knowledge-neural.css:
 * 100 % on dark, less on light) so every node reaches 3:1 on the stage. Resolved inside the graph's root element.
 */
export function nodeColor(kind: string): string {
  return `color-mix(in srgb, ${kindSeries(kind)} var(--neural-series-mix, 100%), var(--neural-node-ink))`
}

/** The mark's shape: notes have their own series colour, so a solid mark; every other kind as `kindMark` says. */
export function boardMark(kind: string): KindMark {
  return kind === NOTE_KIND ? 'solid' : kindMark(kind)
}

// ---- counts ----

const DAY_MS = 86_400_000
export const WEEK_MS = 7 * DAY_MS

/** Live recorded relations whose two ends are live items (retired links and links to retired items are left out). */
export function liveLinkCount(graph: Pick<KnowledgeGraph, 'nodes' | 'edges'>): number {
  const live = new Set(graph.nodes.filter((n) => !n.retired).map((n) => n.id))
  return graph.edges.filter((e) => !e.retired && live.has(e.from) && live.has(e.to)).length
}

/** Live items created in the seven days before `now`. */
export function addedThisWeek(items: readonly KnowledgeItem[], now: number): number {
  return items.filter((i) => !itemRetired(i) && itemCreatedAt(i) <= now && now - itemCreatedAt(i) < WEEK_MS).length
}

/**
 * Links per item: a node's live relations to live nodes, and for a note the live nodes that link it. Items with none
 * are absent (the row then says nothing about links).
 */
export function linkCounts(graph: Pick<KnowledgeGraph, 'nodes' | 'edges'>): Map<string, number> {
  const out = new Map<string, number>()
  const bump = (id: string): void => {
    out.set(id, (out.get(id) ?? 0) + 1)
  }
  const live = new Set(graph.nodes.filter((n) => !n.retired).map((n) => n.id))
  for (const e of graph.edges) {
    if (e.retired || !live.has(e.from) || !live.has(e.to)) continue
    bump(e.from)
    bump(e.to)
  }
  for (const n of graph.nodes) {
    if (n.retired) continue
    for (const noteId of new Set(n.noteIds ?? [])) bump(noteId)
  }
  return out
}

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString()} ${n === 1 ? one : many}`

/** The context-row sentence: the item count (bold), the links, and the week's additions when there are any. */
export interface BoardSummary {
  lead: string
  rest: string[]
}

/** "62 items · 70 links · 5 added this week"; filtered, the lead is "3 of 62 items". A week with nothing added is left out. */
export function boardSummary(p: { shown: number; total: number; filtered: boolean; links: number; week: number; notesOnlyInList?: number }): BoardSummary {
  const lead = p.filtered ? `${p.shown.toLocaleString()} of ${plural(p.total, 'item', 'items')}` : plural(p.total, 'item', 'items')
  // The graph draws items, not notes: it says how many notes only the list has, so its count can differ from the list's (walk 5 M6).
  const rest = p.notesOnlyInList && p.notesOnlyInList > 0 ? [`${plural(p.notesOnlyInList, 'note is', 'notes are')} only in the list`] : []
  rest.push(plural(p.links, 'link', 'links'))
  if (p.week > 0) rest.push(`${p.week.toLocaleString()} added this week`)
  return { lead, rest }
}

// ---- rows ----

/** "now", "4m", "3h", "12d", "2y": the age of a write at the right of a row. Empty for an unknown time. */
export function ageText(at: number, now: number): string {
  if (!Number.isFinite(at) || at <= 0 || !Number.isFinite(now)) return ''
  const d = Math.max(0, now - at)
  if (d < 60_000) return 'now'
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m`
  if (d < DAY_MS) return `${Math.floor(d / 3_600_000)}h`
  if (d < 365 * DAY_MS) return `${Math.floor(d / DAY_MS)}d`
  return `${Math.floor(d / (365 * DAY_MS))}y`
}

/** "12d ago" / "just now" for the details card; empty for an unknown time. */
export function agoText(at: number, now: number): string {
  const a = ageText(at, now)
  return a === '' ? '' : a === 'now' ? 'just now' : `${a} ago`
}

/** Who recorded it, as a word: "You" or the role ("Agent" when the role is missing or unsafe). */
export function recordedBy(s: ItemSource): string {
  return s.by === 'user' ? 'You' : roleWord(s.role)
}

/**
 * "Risk · Analyst · 11 links" (links left out when none; "Retired" last when retired). `links` counts recorded links
 * only. When the item also has inferred ones (found by matching names in the text) the row says which is which, as the
 * details card's "Linked to" list does: "1 recorded · 1 inferred", or "2 inferred links" with none recorded.
 */
export function rowMeta(item: KnowledgeItem, links: number, inferred = 0): string {
  const parts = [kindLabel(itemKind(item)), recordedBy(itemSource(item))]
  if (inferred > 0) {
    if (links > 0) parts.push(`${links.toLocaleString()} recorded`, `${inferred.toLocaleString()} inferred`)
    else parts.push(plural(inferred, 'inferred link', 'inferred links'))
  } else if (links > 0) parts.push(plural(links, 'link', 'links'))
  if (itemRetired(item)) parts.push('Retired')
  return parts.join(' · ')
}

// ---- details ----

export interface Fact {
  label: string
  value: string
  /** The run the value names (the From fact). */
  runId?: string
  /** A fuller value for a title (the Added date). */
  title?: string
}

/**
 * The provenance strip of the details card: Recorded by, From (the run of origin, "Added by hand", or left out when an
 * agent wrote it outside a known run) and Added. "Used in N runs" has no data source (NEW-FUNCTIONALITY B6): the run of
 * origin is the From fact, so no "Used in" figure is ever made up.
 */
export function provenanceFacts(item: KnowledgeItem, runs: RunFacts, now: number, fullDate: (at: number) => string): Fact[] {
  const s = itemSource(item)
  const out: Fact[] = [{ label: 'Recorded by', value: recordedBy(s) }]
  if (s.by === 'user') out.push({ label: 'From', value: 'Added by hand' })
  else if (s.runId) out.push({ label: 'From', value: runs.names?.get(s.runId) || runTag(runs.indexes.get(s.runId)), runId: s.runId })
  const ago = agoText(itemCreatedAt(item), now)
  if (ago) out.push({ label: 'Added', value: ago, title: fullDate(itemCreatedAt(item)) || undefined })
  return out
}

/**
 * The meta line of a recorded "Linked to" row, read from this item's side: "works at · Organisation" when this item is
 * the relation's subject, "decided by this item · Decision" when it is the object. A removed neighbour says so.
 */
export function linkMeta(row: Pick<RelatedRow, 'edge' | 'other' | 'outgoing'>): string {
  const relation = keyWords(row.edge.relation)
  const kind = row.other ? kindLabel(row.other.kind) : 'Removed'
  return row.outgoing ? `${relation} · ${kind}` : `${relation} this item · ${kind}`
}

/** The spoken name of a "Linked to" row's link: item, relation and Recorded or Inferred. */
export function linkName(name: string, meta: string, how: 'Recorded' | 'Inferred'): string {
  return `${name}, ${meta}, ${how}`
}

/** The hover card's first line: "Organisation · 14 links · Analyst" (links left out when none). */
export function cardMetaLine(node: Pick<KnowledgeNode, 'kind' | 'source' | 'retired'>, links: number): string {
  const parts = [kindLabel(node.kind)]
  if (links > 0) parts.push(plural(links, 'link', 'links'))
  parts.push(recordedBy(node.source.by === 'user' ? { by: 'user', at: node.source.at } : { by: 'agent', role: node.source.role, at: node.source.at }))
  if (node.retired) parts.push('Retired')
  return parts.join(' · ')
}

/** The Kind select's options in the list card: "All kinds", then "People · 8" per kind in use. */
export function kindOptions(kinds: readonly { kind: string; label: string; count: number }[]): { value: string; label: string }[] {
  return [{ value: '', label: 'All kinds' }, ...kinds.map((k) => ({ value: k.kind, label: `${k.label} · ${k.count.toLocaleString()}` }))]
}

/** "More filters" / "More filters, 1 on". */
export function moreFiltersLabel(on: number): string {
  return on > 0 ? `More filters, ${on} on` : 'More filters'
}
