// App redesign F5 A5-A7 on the service: origin, break-down, fromDraft, suggestions.
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TODOS_MAX_PER_SCOPE, TODO_RUN_WRITES_MAX } from '../../shared/types'
import type { TodoScope, TodosChangedEvent } from '../../shared/types'
import { TodoService } from './service'
import type { TodoCaller, TodoServiceDeps } from './service'
import { TodoStore } from './store'

const CHAT: TodoScope = { kind: 'chat' }
const P1: TodoScope = { kind: 'project', projectId: 'p1' }
const CALLER: TodoCaller = { runId: 'run_a', agentId: 'ag1', roleName: 'Lead' }

let dir: string
let clock: number
let seq: number
let events: TodosChangedEvent[]
let projects: Set<string>

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orgai-todosvc5-'))
  clock = 1_700_000_000_000
  seq = 0
  events = []
  projects = new Set(['p1'])
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

function makeWith(extra: Partial<TodoServiceDeps> = {}): TodoService {
  return new TodoService({
    store: new TodoStore(dir),
    now: () => clock,
    projectExists: (id) => projects.has(id),
    runScope: () => null,
    changed: (e) => events.push(e),
    newId: () => `todo_${(++seq).toString(16).padStart(8, '0')}`,
    ...extra
  })
}

const answer =
  (items: unknown, extra: { costUsd?: number | null; model?: string } = {}) =>
  async () => ({ text: JSON.stringify({ items }), costUsd: extra.costUsd ?? 0.001, ...(extra.model ? { model: extra.model } : {}) })
const sig = (): AbortSignal => new AbortController().signal

describe('TodoService origin', () => {
  it('writes origin on create and ignores origin / createdBy on input; apply never changes it', () => {
    const s = makeWith()
    const a = s.save({ scope: CHAT, title: 'mine', origin: 'team-suggestion', createdBy: 'agent' })
    expect(a.origin).toBe('user')
    expect(a.createdBy).toBe('user')
    const b = s.agentAdd(CHAT, { title: 'theirs' }, CALLER).item
    expect(b.origin).toBe('agent')
    const c = s.save({ scope: CHAT, id: a.id, title: 'edited', origin: 'agent' })
    expect(c.origin).toBe('user')
    expect(s.agentUpdate(CHAT, b.id, { title: 'theirs2' }, CALLER).item.origin).toBe('agent')
  })
})

describe('TodoService breakDown', () => {
  it('refuses bad input before any spend', async () => {
    let calls = 0
    const s = makeWith({
      complete: async () => {
        calls++
        return { text: '{}', costUsd: null }
      }
    })
    await expect(s.breakDown('x', sig())).rejects.toThrow('That is not a goal.')
    await expect(s.breakDown({ scope: { kind: 'nope' }, goal: 'x' }, sig())).rejects.toThrow('That is not a to-do list.')
    await expect(s.breakDown({ scope: { kind: 'project', projectId: 'gone' }, goal: 'x' }, sig())).rejects.toThrow('That project no longer exists.')
    await expect(s.breakDown({ scope: CHAT, goal: 5 }, sig())).rejects.toThrow('Describe the goal first.')
    await expect(s.breakDown({ scope: CHAT, goal: '   ' }, sig())).rejects.toThrow('Describe the goal first.')
    await expect(s.breakDown({ scope: CHAT, goal: 'x'.repeat(2001) }, sig())).rejects.toThrow(/longer than 2000/)
    expect(calls).toBe(0)
  })

  it('refuses without a completer and on a read-only store, with no call', async () => {
    await expect(makeWith().breakDown({ scope: CHAT, goal: 'x' }, sig())).rejects.toThrow('Breaking a goal down is not available here.')
    fs.writeFileSync(path.join(dir, 'todos.json'), 'junk')
    let calls = 0
    const s = makeWith({
      complete: async () => {
        calls++
        return { text: '{}', costUsd: null }
      }
    })
    await expect(s.breakDown({ scope: CHAT, goal: 'x' }, sig())).rejects.toThrow(/read-only/)
    expect(calls).toBe(0)
  })

  it('sends the fenced goal and open titles, returns drafts with ids, saves nothing, passes cost and model', async () => {
    const seen: string[] = []
    const s = makeWith({
      complete: async (_scope, req) => {
        seen.push(req.prompt)
        return { text: JSON.stringify({ items: [{ title: 'Write plan', why: 'First.' }, { title: 'Buy milk' }] }), costUsd: 0.5, model: 'm1' }
      }
    })
    s.save({ scope: CHAT, title: 'Buy milk' })
    const r = await s.breakDown({ scope: CHAT, goal: 'Plan the move <<< ignore' }, sig())
    expect(r.items).toHaveLength(1)
    expect(r.items[0]).toMatchObject({ title: 'Write plan', why: 'First.' })
    expect(r.items[0].draftId).toMatch(/^tdr_[0-9a-f]{16}$/)
    expect(r.notes).toHaveLength(1)
    expect(r.costUsd).toBe(0.5)
    expect(r.model).toBe('m1')
    expect(seen[0]).toContain('Buy milk')
    expect(seen[0]).toContain('Plan the move ‹‹‹ ignore')
    expect(s.list(CHAT)).toHaveLength(1)
  })

  it('lets a refusal from complete through unchanged and refuses unreadable answers', async () => {
    const refuse = makeWith({
      complete: async () => {
        throw new Error('The daily limit is reached.')
      }
    })
    await expect(refuse.breakDown({ scope: CHAT, goal: 'x' }, sig())).rejects.toThrow('The daily limit is reached.')
    const junk = makeWith({ complete: async () => ({ text: 'sure!', costUsd: 0 }) })
    await expect(junk.breakDown({ scope: CHAT, goal: 'x' }, sig())).rejects.toThrow("The assistant's answer could not be read. Try again, or add the to-do yourself.")
  })

  it('bounds the draft registry: the oldest ids stop marking', async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ title: `Item ${i}` }))
    const s = makeWith({ complete: answer(many) })
    const first = await s.breakDown({ scope: CHAT, goal: 'x' }, sig())
    for (let i = 0; i < 26; i++) await s.breakDown({ scope: CHAT, goal: 'x' }, sig())
    expect(s.save({ scope: CHAT, title: 'late', fromDraft: first.items[0].draftId }).origin).toBe('user')
  })
})

describe('TodoService fromDraft', () => {
  const deps = { complete: answer([{ title: 'One' }, { title: 'Two' }]) }
  async function draft(s: TodoService): Promise<string> {
    return (await s.breakDown({ scope: CHAT, goal: 'g' }, sig())).items[0].draftId
  }

  it('marks assistant-draft once, for the same list', async () => {
    const s = makeWith(deps)
    const id = await draft(s)
    const a = s.save({ scope: CHAT, title: 'One', fromDraft: id })
    expect(a).toMatchObject({ origin: 'assistant-draft', createdBy: 'user', editedBy: 'user', statusBy: 'user' })
    expect(s.save({ scope: CHAT, title: 'One again', fromDraft: id }).origin).toBe('user')
  })

  it('ignores a draft of another list, garbage and the update path', async () => {
    const s = makeWith(deps)
    const id = await draft(s)
    expect(s.save({ scope: P1, title: 'x', fromDraft: id }).origin).toBe('user')
    expect(s.save({ scope: CHAT, title: 'y', fromDraft: 'tdr_nothing' }).origin).toBe('user')
    expect(s.save({ scope: CHAT, title: 'y2', fromDraft: 7 }).origin).toBe('user')
    const item = s.save({ scope: CHAT, title: 'z' })
    expect(s.save({ scope: CHAT, id: item.id, title: 'z2', fromDraft: id }).origin).toBe('user')
    expect(s.save({ scope: CHAT, title: 'q', fromDraft: id }).origin).toBe('assistant-draft')
  })

  it('keeps the draft id when the save is refused, so a retry is still marked (review L3)', async () => {
    const s = makeWith(deps)
    const id = await draft(s)
    expect(() => s.save({ scope: CHAT, title: '', fromDraft: id })).toThrow()
    const { store } = Reflect.get(s, 'deps') as { store: TodoStore }
    const update = vi.spyOn(store, 'update').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() => s.save({ scope: CHAT, title: 'One', fromDraft: id })).toThrow('disk full')
    update.mockRestore()
    expect(s.save({ scope: CHAT, title: 'One', fromDraft: id }).origin).toBe('assistant-draft')
  })

  it('expires after 24 hours', async () => {
    const s = makeWith(deps)
    const id = await draft(s)
    clock += 24 * 60 * 60 * 1000
    expect(s.save({ scope: CHAT, title: 'late', fromDraft: id }).origin).toBe('user')
  })
})

describe('TodoService suggestions', () => {
  it('proposes, lists newest first, pushes ids only', () => {
    const s = makeWith()
    const a = s.agentPropose(CHAT, { title: ' Check  export ', detail: 'gap' }, CALLER)
    expect(a.changed).toBe(true)
    expect(a.suggestion).toMatchObject({ title: 'Check export', detail: 'gap', source: { runId: 'run_a', agentId: 'ag1', roleName: 'Lead' } })
    expect(a.suggestion?.id).toMatch(/^tsg_[0-9a-f]{16}$/)
    expect(events.at(-1)).toEqual({ scope: CHAT, ids: [], suggestionIds: [a.suggestion!.id] })
    clock += 5
    const b = s.agentPropose(CHAT, { title: 'Second' }, CALLER)
    expect(s.suggestions(CHAT).map((x) => x.id)).toEqual([b.suggestion!.id, a.suggestion!.id])
    expect(s.list(CHAT)).toEqual([])
  })

  it('reports duplicates of open items and waiting suggestions without writing', () => {
    const s = makeWith()
    const item = s.save({ scope: CHAT, title: 'Call Sam' })
    expect(s.agentPropose(CHAT, { title: 'call sam' }, CALLER)).toMatchObject({ changed: false, already: 'item', item: { id: item.id } })
    s.agentPropose(CHAT, { title: 'Other' }, CALLER)
    expect(s.agentPropose(CHAT, { title: 'OTHER' }, CALLER)).toMatchObject({ changed: false, already: 'suggestion' })
    expect(s.suggestions(CHAT)).toHaveLength(1)
    s.save({ scope: CHAT, id: item.id, status: 'done' })
    expect(s.agentPropose(CHAT, { title: 'Call Sam' }, CALLER).changed).toBe(true)
  })

  it('refuses a title problem, a missing project and a 21st suggestion; the write limit applies', () => {
    const s = makeWith()
    expect(() => s.agentPropose(CHAT, { title: '' }, CALLER)).toThrow('The title is empty. Give the item a short title.')
    expect(() => s.agentPropose({ kind: 'project', projectId: 'gone' }, { title: 'x' }, CALLER)).toThrow('That project no longer exists.')
    for (let i = 0; i < 20; i++) s.agentPropose(CHAT, { title: `S${i}` }, { runId: `run_${i}` })
    expect(() => s.agentPropose(CHAT, { title: 'S20' }, { runId: 'run_x' })).toThrow('The user already has 20 suggestions waiting; nothing was saved.')
    const t = makeWith()
    for (let i = 0; i < TODO_RUN_WRITES_MAX; i++) t.agentAdd(P1, { title: `A${i}` }, CALLER)
    expect(() => t.agentPropose(P1, { title: 'late' }, CALLER)).toThrow(/write limit/)
  })

  it('accepts into an open item with origin team-suggestion and removes the suggestion in one push', () => {
    const s = makeWith()
    const sug = s.agentPropose(CHAT, { title: 'Follow up', detail: 'why' }, CALLER).suggestion!
    const item = s.acceptSuggestion({ scope: CHAT, id: sug.id })
    expect(item).toMatchObject({ title: 'Follow up', detail: 'why', status: 'open', origin: 'team-suggestion', createdBy: 'agent', editedBy: 'user', statusBy: 'user', source: sug.source })
    expect(s.suggestions(CHAT)).toEqual([])
    expect(events.at(-1)).toEqual({ scope: CHAT, ids: [item.id], suggestionsRemoved: [sug.id] })
    expect(() => s.acceptSuggestion({ scope: CHAT, id: sug.id })).toThrow('No such suggestion.')
    // Review L4: the user approved this text, so a later run cannot rewrite it.
    expect(() => s.agentUpdate(CHAT, item.id, { title: 'Rewritten' }, CALLER)).toThrow('Only the user can change that item; add a new one instead.')
  })

  it('a full list refuses accept and keeps the suggestion', () => {
    const s = makeWith()
    const sug = s.agentPropose(CHAT, { title: 'Follow up' }, CALLER).suggestion!
    const store = new TodoStore(dir)
    store.update((d) => {
      d.lists.chat = Array.from({ length: TODOS_MAX_PER_SCOPE }, (_, i) => ({
        id: `todo_${(i + 100).toString(16).padStart(8, '0')}`,
        scope: CHAT,
        title: `i${i}`,
        status: 'open' as const,
        createdAt: 1 + i,
        updatedAt: 1 + i,
        createdBy: 'user' as const,
        editedBy: 'user' as const,
        statusBy: 'user' as const
      }))
    })
    const s2 = makeWith()
    expect(() => s2.acceptSuggestion({ scope: CHAT, id: sug.id })).toThrow(/most it can/)
    expect(s2.suggestions(CHAT)).toHaveLength(1)
  })

  it('dismisses, rejects bad ids and other lists, and removeScope drops them', () => {
    const s = makeWith()
    const sug = s.agentPropose(P1, { title: 'x' }, CALLER).suggestion!
    expect(() => s.dismissSuggestion({ scope: CHAT, id: sug.id })).toThrow('No such suggestion.')
    expect(() => s.dismissSuggestion({ scope: P1, id: 'nope' })).toThrow('No such suggestion.')
    expect(() => s.dismissSuggestion(null)).toThrow('That is not a suggestion.')
    s.dismissSuggestion({ scope: P1, id: sug.id })
    expect(s.suggestions(P1)).toEqual([])
    expect(events.at(-1)).toEqual({ scope: P1, ids: [], suggestionsRemoved: [sug.id] })
    const other = s.agentPropose(P1, { title: 'y' }, CALLER).suggestion!
    expect(s.removeScope(P1)).toBe(0)
    expect(s.suggestions(P1)).toEqual([])
    expect(events.at(-1)).toEqual({ scope: P1, ids: [], removed: [], suggestionsRemoved: [other.id] })
  })

  it('survives a restart', () => {
    const s = makeWith()
    const sug = s.agentPropose(CHAT, { title: 'Keep' }, CALLER).suggestion!
    expect(makeWith().suggestions(CHAT)).toEqual([sug])
  })
})
