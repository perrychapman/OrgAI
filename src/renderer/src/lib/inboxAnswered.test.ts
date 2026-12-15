import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The answered journal against a fake event bridge and the real store: an answer is recorded from the item the store
 * held just before it dropped the card, a cancelled card is never an answer, an Always allow receipt attaches its rules
 * (before or after main's event) and "Remove the saved rule" removes only rules that are still saved.
 */
type Handler = (e: Record<string, unknown>) => void
let handler: Handler | null = null
const list = vi.fn<(projectId: string) => Promise<string[]>>()
const remove = vi.fn<(input: { projectId: string; rule: string }) => Promise<void>>()
const realWindow = (globalThis as { window?: unknown }).window

beforeAll(() => {
  ;(globalThis as { window?: unknown }).window = {
    orgai: {
      onRunEvent: (cb: Handler) => {
        handler = cb
        return () => undefined
      },
      permissions: { list, remove }
    },
    localStorage: undefined
  }
})
afterAll(() => {
  ;(globalThis as { window?: unknown }).window = realWindow
})

const run = (cards: Record<string, unknown>) => ({
  summary: { id: 'r1', projectId: 'p1', status: 'running', startedAt: 1, kind: 'work', prompt: 'x' },
  agents: { a1: { name: 'Tester' } },
  permissions: [],
  proposals: [],
  ...cards
})

describe('answered journal', async () => {
  const { useAppStore } = await import('../store/useAppStore')
  const journal = await import('./inboxAnswered')
  const { setAlwaysAllowReceipt } = await import('./decisionCard')

  const setCards = (cards: Record<string, unknown>): void => {
    useAppStore.setState({ runs: { r1: run(cards) } as never, projects: [{ id: 'p1', name: 'Notes API', path: 'C:/x', roles: [] }] as never })
  }
  const drop = (): void => setCards({})

  beforeEach(() => {
    journal.resetAnsweredJournalForTests()
    list.mockReset()
    remove.mockReset()
    setAlwaysAllowReceipt(null)
  })

  it('records an answer from the item the store held, after the store dropped the card', () => {
    journal.startAnsweredJournal()
    expect(handler).not.toBeNull()
    setCards({ permissions: [{ id: 'p', agentId: 'a1', toolName: 'Bash', input: { command: 'npm test' }, requestedAt: 5 }] })
    drop()
    handler?.({ type: 'permission.resolved', runId: 'r1', requestId: 'p', scope: 'once', decidedBy: { surface: 'desktop' } })
    const e = journal.answeredEntriesForTests()
    expect(e).toHaveLength(1)
    expect(e[0].item).toMatchObject({ id: 'a:r1/p', group: 'answered', who: 'Tester', projectName: 'Notes API', answer: { text: 'Allowed once', by: null } })
  })

  it('evicts cached decisions on host pruning, even after a promotion', () => {
    journal.startAnsweredJournal()
    setCards({ permissions: [{ id: 'p', agentId: 'a1', toolName: 'Read' }] })
    handler?.({ type: 'permission.resolved', runId: 'r1', requestId: 'p', scope: 'once' })
    handler?.({ type: 'run.moved', runId: 'r1', projectId: 'p1' })
    expect(journal.answeredEntriesForTests()).toHaveLength(1)
    handler?.({ type: 'run.removed', runId: 'r1', historyOnly: true })
    expect(journal.answeredEntriesForTests()).toHaveLength(1)
    handler?.({ type: 'run.removed', runId: 'r1' })
    expect(journal.answeredEntriesForTests()).toEqual([])
  })

  it('purges a removed project and ignores a late resolution for its other card', () => {
    journal.startAnsweredJournal()
    setCards({ permissions: ['done', 'late'].map(id => ({ id, agentId: 'a1', toolName: 'Read' })) })
    handler?.({ type: 'permission.resolved', runId: 'r1', requestId: 'done', scope: 'once' })
    expect(journal.answeredEntriesForTests()).toHaveLength(1)
    useAppStore.setState({ projects: [], runs: {} })
    handler?.({ type: 'permission.resolved', runId: 'r1', requestId: 'late', scope: 'once' })
    expect(journal.answeredEntriesForTests()).toEqual([])
  })

  it('never lists a cancelled card, and says who decided when it was not this window', () => {
    journal.startAnsweredJournal()
    setCards({ questions: [{ id: 'q', agentId: 'a1', question: 'Which size?' }], permissions: [{ id: 'p2', agentId: 'a1', toolName: 'Read', input: {} }] })
    drop()
    handler?.({ type: 'question.resolved', runId: 'r1', questionId: 'q', answer: { selected: [] }, cancelled: true })
    handler?.({ type: 'permission.resolved', runId: 'r1', requestId: 'p2', scope: 'session', decidedBy: { surface: 'policy' } })
    const e = journal.answeredEntriesForTests()
    expect(e.map((x) => x.item.id)).toEqual(['a:r1/p2'])
    expect(e[0].item.answer?.by).toBe('Decided by a saved rule')
  })

  it('attaches an Always allow receipt that came before or after the event, and removes only rules still saved', async () => {
    journal.startAnsweredJournal()
    setCards({ permissions: [{ id: 'p3', agentId: 'a1', toolName: 'Bash', input: { command: 'npm test' } }] })
    // The card reports its saved rules first...
    setAlwaysAllowReceipt({ runId: 'r1', projectId: 'p1', rules: ['Bash(npm test:*)', 'Read'], requestId: 'p3' })
    drop()
    // ...then main's event arrives.
    handler?.({ type: 'permission.resolved', runId: 'r1', requestId: 'p3', scope: 'project', savedToProject: true })
    expect(journal.answeredEntriesForTests()[0].saved?.rules).toEqual(['Bash(npm test:*)', 'Read'])
    // The run view's receipt already removed one of them.
    list.mockResolvedValue(['Bash(npm test:*)'])
    remove.mockResolvedValue(undefined)
    await journal.removeSavedRules('a:r1/p3')
    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith({ projectId: 'p1', rule: 'Bash(npm test:*)' })
    expect(journal.answeredEntriesForTests()[0].removal).toBe('removed')
    // Once removed it does nothing more.
    await journal.removeSavedRules('a:r1/p3')
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('a folder answer never says saved until main reports it', () => {
    journal.startAnsweredJournal()
    setCards({ permissions: [{ id: 'p4', agentId: 'a1', toolName: 'Read', input: {} }] })
    drop()
    handler?.({ type: 'permission.resolved', runId: 'r1', requestId: 'p4', scope: 'once' })
    setAlwaysAllowReceipt({ runId: 'r1', projectId: 'p1', rules: [], folder: 'C:/data', requestId: 'p4', saved: false })
    expect(journal.answeredEntriesForTests()[0].saved).toMatchObject({ folder: 'C:/data', folderSaved: false })
  })
})
