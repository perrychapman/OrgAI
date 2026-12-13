import { describe, expect, it } from 'vitest'
import type { EngagementNote, KnowledgeEdge, KnowledgeNode } from '@shared/types'
import { itemsOf, kindColor } from './knowledge'
import { WEEK_MS, addedThisWeek, ageText, agoText, boardMark, boardSummary, cardMetaLine, kindOptions, kindSeries, linkCounts, linkMeta, linkName, liveLinkCount, moreFiltersLabel, nodeColor, provenanceFacts, recordedBy, rowMeta } from './knowledgeBoard'

const NOW = 1_800_000_000_000
const agent = { by: 'agent' as const, runId: 'r1', role: 'Analyst', at: NOW - 3 * 86_400_000 }
const node = (id: string, kind: string, name: string, p: Partial<KnowledgeNode> = {}): KnowledgeNode => ({ id, kind, name, facts: [], source: agent, createdAt: agent.at, updatedAt: agent.at, ...p })
const edge = (id: string, from: string, to: string, relation: string, p: Partial<KnowledgeEdge> = {}): KnowledgeEdge => ({ id, from, to, relation, source: agent, createdAt: NOW, ...p }) as KnowledgeEdge
const note = (id: string, title: string, p: Partial<EngagementNote> = {}): EngagementNote => ({ id, title, excerpt: '', chars: 0, createdAt: NOW - 1000, updatedAt: NOW - 1000, ...p }) as EngagementNote

const acme = node('kn_a', 'organisation', 'Acme Corp', { noteIds: ['en_1'] })
const jane = node('kn_j', 'person', 'Jane Doe', { source: { by: 'user', at: NOW - 30 * 60_000 }, createdAt: NOW - 30 * 60_000 })
const old = node('kn_o', 'risk', 'Old risk', { retired: true, noteIds: ['en_1'] })
const graph = {
  nodes: [acme, jane, old],
  edges: [edge('ke_1', 'kn_j', 'kn_a', 'works-at'), edge('ke_2', 'kn_a', 'kn_o', 'has-risk'), edge('ke_3', 'kn_j', 'kn_a', 'met', { retired: true })]
}

describe('kind colours', () => {
  it('maps the five drawn kinds to the chart series and keeps every other kind on its own slot', () => {
    expect(kindSeries('person')).toBe('var(--chart-s2)')
    expect(kindSeries('organisation')).toBe('var(--chart-s1)')
    expect(kindSeries('decision')).toBe('var(--chart-s5)')
    expect(kindSeries('risk')).toBe('var(--chart-s4)')
    expect(kindSeries('note')).toBe('var(--chart-s3)')
    const slot = (k: string): string => `color-mix(in srgb, ${kindColor(k)} var(--neural-node-mix), var(--neural-node-ink))`
    expect(kindSeries('system')).toBe(slot('system'))
    expect(kindSeries('vendor')).toBe(slot('vendor'))
    // An inherited key is not a kind.
    expect(kindSeries('constructor')).toBe(slot('constructor'))
  })
  it('inks a graph node by the theme share', () => {
    expect(nodeColor('person')).toBe('color-mix(in srgb, var(--chart-s2) var(--neural-series-mix, 100%), var(--neural-node-ink))')
  })
  it('draws notes solid and keeps the shape of the other kinds', () => {
    expect(boardMark('note')).toBe('solid')
    expect(boardMark('person')).toBe('solid')
    expect(boardMark('meeting')).toBe('ring')
    expect(boardMark('vendor')).toBe('ring-dot')
  })
})

describe('counts', () => {
  it('counts live links between live items only', () => {
    expect(liveLinkCount(graph)).toBe(1)
  })
  it('counts links per item: relations both ways and the live nodes that link a note', () => {
    const c = linkCounts(graph)
    expect(c.get('kn_a')).toBe(1)
    expect(c.get('kn_j')).toBe(1)
    expect(c.has('kn_o')).toBe(false)
    // Linked by Acme (live), not by the retired risk.
    expect(c.get('en_1')).toBe(1)
  })
  it('counts the live items added in the last seven days', () => {
    const items = itemsOf(graph, [note('en_1', 'Kickoff'), note('en_2', 'Old', { createdAt: NOW - WEEK_MS - 1 })])
    // Acme (3 days), Jane (30 minutes), the note en_1; the retired risk and the old note are left out.
    expect(addedThisWeek(items, NOW)).toBe(3)
    expect(addedThisWeek([], NOW)).toBe(0)
  })
  it('writes the sentence, filtered or not, and leaves out a week with nothing added', () => {
    expect(boardSummary({ shown: 62, total: 62, filtered: false, links: 70, week: 5 })).toEqual({ lead: '62 items', rest: ['70 links', '5 added this week'] })
    expect(boardSummary({ shown: 3, total: 62, filtered: true, links: 1, week: 0 })).toEqual({ lead: '3 of 62 items', rest: ['1 link'] })
    // The graph draws no notes: it says how many only the list has (walk 5 M6).
    expect(boardSummary({ shown: 4, total: 4, filtered: false, links: 2, week: 5, notesOnlyInList: 1 })).toEqual({ lead: '4 items', rest: ['1 note is only in the list', '2 links', '5 added this week'] })
    expect(boardSummary({ shown: 4, total: 4, filtered: false, links: 2, week: 0, notesOnlyInList: 3 }).rest[0]).toBe('3 notes are only in the list')
    expect(boardSummary({ shown: 1, total: 1, filtered: false, links: 0, week: 1 })).toEqual({ lead: '1 item', rest: ['0 links', '1 added this week'] })
  })
})

describe('rows', () => {
  it('writes the age of a write', () => {
    expect(ageText(NOW - 10_000, NOW)).toBe('now')
    expect(ageText(NOW - 60_000, NOW)).toBe('1m')
    expect(ageText(NOW - 3 * 3_600_000, NOW)).toBe('3h')
    expect(ageText(NOW - 12 * 86_400_000, NOW)).toBe('12d')
    expect(ageText(NOW - 800 * 86_400_000, NOW)).toBe('2y')
    // Clock skew: a time ahead of the clock is "now", never negative.
    expect(ageText(NOW + 5000, NOW)).toBe('now')
    // Unknown is empty, never "0".
    expect(ageText(0, NOW)).toBe('')
    expect(ageText(Number.NaN, NOW)).toBe('')
    expect(agoText(NOW - 12 * 86_400_000, NOW)).toBe('12d ago')
    expect(agoText(NOW - 1000, NOW)).toBe('just now')
    expect(agoText(0, NOW)).toBe('')
  })
  it('says who recorded it, falling back to Agent for an unsafe role', () => {
    expect(recordedBy({ by: 'user', at: 1 })).toBe('You')
    expect(recordedBy({ by: 'agent', role: 'Analyst', at: 1 })).toBe('Analyst')
    expect(recordedBy({ by: 'agent', role: 'Ana‮lyst', at: 1 })).toBe('Agent')
  })
  it('writes the row meta: kind, who, links when there are any, Retired', () => {
    const [a, j, o] = itemsOf(graph, [])
    expect(rowMeta(a, 11)).toBe('Organisation · Analyst · 11 links')
    expect(rowMeta(j, 1)).toBe('Person · You · 1 link')
    // A row's number counts recorded links; inferred ones are named apart, as the details card lists them (walk 5 M6).
    expect(rowMeta(j, 1, 1)).toBe('Person · You · 1 recorded · 1 inferred')
    expect(rowMeta(a, 3, 2)).toBe('Organisation · Analyst · 3 recorded · 2 inferred')
    expect(rowMeta(j, 0, 2)).toBe('Person · You · 2 inferred links')
    expect(rowMeta(j, 1, 0)).toBe('Person · You · 1 link')
    expect(rowMeta(o, 0)).toBe('Risk · Analyst · Retired')
    expect(rowMeta(itemsOf({ nodes: [] }, [note('en_1', 'Kickoff', { source: 'user' } as Partial<EngagementNote>)])[0], 0)).toBe('Note · You')
  })
})

describe('details', () => {
  const runs = { indexes: new Map([['r1', 3]]), names: new Map([['r1', 'Summarise the kickoff']]) }
  const full = (at: number): string => `full ${at}`
  it('gives Recorded by, From (the run of origin) and Added; never a made-up "Used in"', () => {
    const [a, j] = itemsOf(graph, [])
    expect(provenanceFacts(a, runs, NOW, full)).toEqual([
      { label: 'Recorded by', value: 'Analyst' },
      { label: 'From', value: 'Summarise the kickoff', runId: 'r1' },
      { label: 'Added', value: '3d ago', title: `full ${agent.at}` }
    ])
    expect(provenanceFacts(j, runs, NOW, full).map((f) => [f.label, f.value])).toEqual([
      ['Recorded by', 'You'],
      ['From', 'Added by hand'],
      ['Added', '30m ago']
    ])
    // A run the project does not know reads by its tag; an agent write with no run has no From.
    expect(provenanceFacts(a, { indexes: new Map() }, NOW, full)[1]).toMatchObject({ label: 'From', value: 'R?' })
    const noRun = itemsOf({ nodes: [node('kn_x', 'person', 'X', { source: { by: 'agent', at: NOW } })] }, [])[0]
    expect(provenanceFacts(noRun, runs, NOW, full).map((f) => f.label)).toEqual(['Recorded by', 'Added'])
    expect(provenanceFacts(a, runs, NOW, full).some((f) => f.label === 'Used in')).toBe(false)
  })
  it('reads a link from this item\'s side and names Recorded or Inferred', () => {
    expect(linkMeta({ edge: graph.edges[0], other: acme, outgoing: true })).toBe('works at · Organisation')
    expect(linkMeta({ edge: graph.edges[0], other: jane, outgoing: false })).toBe('works at this item · Person')
    expect(linkMeta({ edge: graph.edges[0], other: undefined, outgoing: true })).toBe('works at · Removed')
    expect(linkName('Acme Corp', 'works at · Organisation', 'Recorded')).toBe('Acme Corp, works at · Organisation, Recorded')
    expect(linkName('Acme Corp', 'Named in a fact', 'Inferred')).toBe('Acme Corp, Named in a fact, Inferred')
  })
  it('writes the hover card line', () => {
    expect(cardMetaLine(acme, 14)).toBe('Organisation · 14 links · Analyst')
    expect(cardMetaLine(jane, 0)).toBe('Person · You')
    expect(cardMetaLine(old, 1)).toBe('Risk · 1 link · Analyst · Retired')
  })
  it('lists the kind options and the More filters label', () => {
    expect(kindOptions([{ kind: 'person', label: 'People', count: 8 }])).toEqual([
      { value: '', label: 'All kinds' },
      { value: 'person', label: 'People · 8' }
    ])
    expect(moreFiltersLabel(0)).toBe('More filters')
    expect(moreFiltersLabel(1)).toBe('More filters, 1 on')
  })
})
