import { describe, expect, it, vi } from 'vitest'
import {
  ENGAGEMENT_NOTE_MAX_CHARS, QUICK_PROJECT_ID,
  type EngagementNoteContent, type KnowledgeGraph, type KnowledgeNode, type KnowledgeSource
} from '@shared/types'
import { fakeCtx, project, runSummary } from '../runtime/testHelpers'
import type { RuntimeContext } from '../runtime/types'
import { openEngagementSources } from './engagement'

const user: KnowledgeSource = { by: 'user', at: 10 }
const agent: KnowledgeSource = { by: 'agent', at: 11 }

function node(id: string, name: string, extra: Partial<KnowledgeNode> = {}): KnowledgeNode {
  return { id, name, kind: 'system', source: user, createdAt: 10, updatedAt: 10, facts: [], ...extra }
}

function fixture() {
  const note: EngagementNoteContent = {
    id: 'note_one', title: 'Kickoff decisions', excerpt: 'Kickoff', chars: 12, text: 'Kickoff text',
    createdAt: 10, updatedAt: 20, source: 'agent', updatedBy: 'user'
  }
  const systems = [
    node('kn_intake', 'Intake', {
      noteIds: [note.id, 'note_archived', 'note_missing'],
      facts: [
        { id: 'kf_one', text: 'Form accepts customer IDs', source: user },
        { id: 'kf_two', text: 'Retired intake detail', retired: true, source: agent }
      ]
    }),
    node('kn_ledger', 'Ledger', { source: agent, aliases: ['Intake'] }),
    node('kn_archived', 'Retired system', { retired: true }),
    node('kn_other', 'Other system', { summary: 'Mentions Intake' })
  ]
  const graph: KnowledgeGraph = {
    version: 1,
    nodes: systems,
    edges: [
      { id: 'ke_live', from: 'kn_intake', to: 'kn_ledger', relation: 'feeds', note: 'Approved handoff', source: agent, createdAt: 11 },
      { id: 'ke_retired', from: 'kn_ledger', to: 'kn_intake', relation: 'reconciles', retired: true, source: agent, createdAt: 11 },
      { id: 'ke_archived', from: 'kn_intake', to: 'kn_archived', relation: 'feeds', note: 'Retired target detail', source: agent, createdAt: 11 }
    ]
  }
  const charter = vi.fn<() => string | undefined>(() => '## Charter\nProtect customer data')
  const read = vi.fn<(id: string) => EngagementNoteContent | null>((id) => id === note.id ? { ...note } : null)
  const list = vi.fn(() => [{ ...note }, { ...note, id: 'note_archived', retired: true }, { ...note, id: 'note_missing' }])
  const ctx = fakeCtx({
    project: project({ kind: 'engagement', brief: 'Different brief', referenceDirectories: ['Z:/reference'] }),
    engagementDocument: vi.fn(() => 'Cached charter'),
    engagementNotes: { list, read, save: vi.fn() },
    knowledge: { graph: vi.fn(() => graph), upsertNode: vi.fn(), link: vi.fn(), retire: vi.fn() }
  })
  return { ctx, note, graph, charter, read, list }
}

describe('engagement map sources', () => {
  it('indexes only current explicit sources and attributes recorded relationships', async () => {
    const { ctx, charter, read } = fixture()
    const sources = openEngagementSources(ctx, () => true, charter)!
    expect(await sources.list()).toEqual({
      files: ['engagement.md', 'entity:kn_intake', 'entity:kn_ledger', 'entity:kn_other', 'note:note_one'],
      partial: true
    })
    expect((await sources.read('engagement.md'))?.text).toBe('## Charter\nProtect customer data')
    expect(ctx.engagementDocument).not.toHaveBeenCalled()
    expect(sources.info('note:note_one')).toEqual({ title: 'Kickoff decisions', kind: 'note', by: 'mixed' })
    expect(sources.info('entity:kn_intake')).toEqual({
      title: 'Intake', kind: 'entity', by: 'mixed', links: ['note:note_one', 'entity:kn_ledger']
    })
    expect(sources.info('entity:kn_ledger')?.links).toEqual(['entity:kn_intake'])
    expect(sources.info('entity:kn_other')?.links).toEqual([])
    const intake = await sources.read('entity:kn_intake')
    expect(intake?.text).toContain('Fact (user): Form accepts customer IDs')
    expect(intake?.text).toContain('Outgoing (agent): Intake — feeds → Ledger — Approved handoff')
    expect(intake?.text).not.toMatch(/Retired|reconciles/)
    expect(await sources.stamp('entity:kn_intake')).toBe(intake?.revision)
    expect((await sources.read('note:note_one'))?.text).toBe('Kickoff text')
    expect(await sources.stamp('note:note_one')).toMatch(/^[a-f0-9]{64}$/)
    expect(read.mock.calls).toEqual([['note_one'], ['note_missing']])
    for (const id of ['entity:kn_archived', 'note:note_archived', 'note:note_missing', 'note:note_unlisted', '../ENGAGEMENT.md']) {
      expect(await sources.read(id)).toBeUndefined()
      expect(await sources.stamp(id)).toBeUndefined()
      expect(sources.info(id)).toBeUndefined()
    }
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('refreshes stamps for new text, relationships, and removals even with unchanged timestamps', async () => {
    const { ctx, charter, graph, note, list } = fixture()
    const open = () => openEngagementSources(ctx, () => true, charter)!
    const original = open()
    const noteStamp = await original.stamp('note:note_one')
    const entityStamp = await original.stamp('entity:kn_intake')
    const charterStamp = await original.stamp('engagement.md')
    note.text = 'Edited text at the same time'
    graph.edges[0].note = 'Updated handoff'
    charter.mockReturnValue('## Charter\nRevised charter')
    const edited = open()
    expect(await edited.stamp('note:note_one')).not.toBe(noteStamp)
    expect(await edited.stamp('entity:kn_intake')).not.toBe(entityStamp)
    expect(await edited.stamp('engagement.md')).not.toBe(charterStamp)

    const editedEntityStamp = await edited.stamp('entity:kn_intake')
    graph.nodes[0].facts[0].retired = true
    expect(await open().stamp('entity:kn_intake')).not.toBe(editedEntityStamp)

    graph.nodes[1].retired = true
    list.mockReturnValue([])
    charter.mockReturnValue(undefined)
    const removed = open()
    expect(await removed.stamp('note:note_one')).toBeUndefined()
    expect(await removed.stamp('entity:kn_ledger')).toBeUndefined()
    expect(await removed.stamp('engagement.md')).toBeUndefined()
    expect(removed.info('entity:kn_intake')?.links).toEqual([])
    expect(removed.info('entity:kn_intake')?.by).toBe('user')
  })

  it('fails closed on inaccessible or invalid sources and after current authorization ends', async () => {
    const { ctx, charter, read, graph, note } = fixture()
    let current = true
    charter.mockReturnValue('Charter with a hidden \u202e control')
    read.mockImplementation((id) => {
      if (id !== 'note_one') throw new Error('file unreadable')
      return { ...note, text: 'a'.repeat(ENGAGEMENT_NOTE_MAX_CHARS + 1) }
    })
    graph.nodes[0].facts[0].text = 'Invalid \u0000 fact'
    graph.edges[0].note = 'Invalid \u0000 note'
    const sources = openEngagementSources(ctx, () => current, charter)!
    expect(await sources.list()).toEqual({ files: ['entity:kn_intake', 'entity:kn_ledger', 'entity:kn_other'], partial: true })
    expect((await sources.read('entity:kn_intake'))?.text).toBe('Intake\nKind: system')
    current = false
    expect(await sources.list()).toEqual({ files: [], partial: true })
    expect(await sources.read('entity:kn_intake')).toBeUndefined()
    expect(await sources.stamp('entity:kn_intake')).toBeUndefined()
    expect(sources.info('entity:kn_intake')).toBeUndefined()
    vi.mocked(ctx.knowledge!.graph).mockImplementation(() => { throw new Error('unavailable') })
    expect(openEngagementSources(ctx, () => true, charter)).toBeUndefined()
  })

  it('refuses before opening sources outside a trusted saved engagement work run', () => {
    const { ctx, charter, list } = fixture()
    const wrongContexts: Partial<RuntimeContext>[] = [
      { project: project({ kind: 'code' }) },
      { project: project({ kind: 'engagement', folderConfigTrust: { state: 'untrusted' } }) },
      { project: project({ kind: 'engagement', id: 'another' }) },
      { run: runSummary({ kind: 'setup' }) },
      { run: runSummary({ buildWorkspace: 'build' }) },
      { run: runSummary({ quick: { folder: 'quick', team: 'single', allowEdits: false, gitRepo: false } }) },
      { project: project({ kind: 'engagement', id: QUICK_PROJECT_ID }), run: runSummary({ projectId: QUICK_PROJECT_ID }) }
    ]
    for (const change of wrongContexts) expect(openEngagementSources({ ...ctx, ...change }, () => true, charter)).toBeUndefined()
    expect(openEngagementSources(ctx, () => false, charter)).toBeUndefined()
    expect(charter).not.toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()
    expect(ctx.knowledge?.graph).not.toHaveBeenCalled()
  })
})
