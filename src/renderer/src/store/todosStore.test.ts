import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TodoBreakDownResult, TodoScope } from '@shared/types'
import { draftCostOf, draftRowsOf, newDraftRequestId, useTodosStore } from './todosStore'

const scope: TodoScope = { kind: 'project', projectId: 'p1' }
const key = 'project:p1'

interface Pending {
  resolve: (r: TodoBreakDownResult) => void
  reject: (e: Error) => void
}

let pending: Pending[] = []
const calls: { goal: string; requestId?: string }[] = []
const cancels: string[] = []
const g = globalThis as unknown as { window?: unknown }

beforeEach(() => {
  pending = []
  calls.length = 0
  cancels.length = 0
  g.window = {
    orgai: {
      drafts: {
        todos: (input: { goal: string; requestId?: string }) => {
          calls.push(input)
          return new Promise<TodoBreakDownResult>((resolve, reject) => pending.push({ resolve, reject }))
        },
        cancel: async (id: string) => {
          cancels.push(id)
          return true
        }
      },
      todoSuggestions: {
        list: vi.fn(async () => [{ id: 'tsg_1', scope, title: 'T', createdAt: 1, source: { runId: 'r' } }])
      }
    }
  }
  useTodosStore.setState({ draftByScope: {}, draftErrorByScope: {}, suggestionsByScope: {} })
})
afterEach(() => {
  delete g.window
})

describe('draft helpers', () => {
  it('ticks every item and keeps model text as given', () => {
    expect(draftRowsOf({ items: [{ draftId: 'tdr_1', title: '<b>x</b>', why: 'because' }, { draftId: 'tdr_2', title: 'y' }], notes: [], costUsd: null })).toEqual([
      { draftId: 'tdr_1', title: '<b>x</b>', why: 'because', include: true },
      { draftId: 'tdr_2', title: 'y', include: true }
    ])
  })
  it('never turns an unknown cost into zero', () => {
    expect(draftCostOf({ items: [], notes: [], costUsd: null })).toBeNull()
    expect(draftCostOf({ items: [], notes: [], costUsd: Number.NaN })).toBeNull()
    expect(draftCostOf({ items: [], notes: [], costUsd: 0.02 })).toBe(0.02)
  })
  it('makes request ids main accepts', () => {
    expect(newDraftRequestId()).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
  })
})

describe('breakDown', () => {
  it('runs one call per scope at a time', async () => {
    const first = useTodosStore.getState().breakDown(scope, 'Ship it')
    const second = await useTodosStore.getState().breakDown(scope, 'Ship it')
    expect(second).toEqual({ kind: 'busy' })
    expect(calls).toHaveLength(1)
    pending[0]!.resolve({ items: [{ draftId: 'tdr_1', title: 'A' }], notes: ['One dropped.'], costUsd: null })
    expect(await first).toEqual({ kind: 'ready', count: 1 })
    const d = useTodosStore.getState().draftByScope[key]
    expect(d?.status).toBe('ready')
    if (d?.status === 'ready') {
      expect(d.costUsd).toBeNull()
      expect(d.notes).toEqual(['One dropped.'])
      expect(d.goal).toBe('Ship it')
    }
  })
  it('shows main refusal as its sentence and keeps no draft', async () => {
    const run = useTodosStore.getState().breakDown(scope, 'Ship it')
    pending[0]!.reject(new Error("Error invoking remote method 'drafts:todos': Error: The daily spending limit is reached."))
    expect(await run).toEqual({ kind: 'failed', error: 'The daily spending limit is reached.' })
    expect(useTodosStore.getState().draftByScope[key]).toBeUndefined()
    expect(useTodosStore.getState().draftErrorByScope[key]).toBe('The daily spending limit is reached.')
  })
  it('cancel calls drafts.cancel and drops a late answer', async () => {
    const run = useTodosStore.getState().breakDown(scope, 'Ship it')
    useTodosStore.getState().cancelDraft(scope)
    expect(cancels).toEqual([calls[0]!.requestId])
    expect(useTodosStore.getState().draftByScope[key]).toBeUndefined()
    pending[0]!.resolve({ items: [{ draftId: 'tdr_1', title: 'A' }], notes: [], costUsd: 0.01 })
    expect(await run).toEqual({ kind: 'stopped' })
    expect(useTodosStore.getState().draftByScope[key]).toBeUndefined()
  })
  it('edits and drops rows; the draft goes with its last row', async () => {
    const run = useTodosStore.getState().breakDown(scope, 'Ship it')
    pending[0]!.resolve({ items: [{ draftId: 'tdr_1', title: 'A' }, { draftId: 'tdr_2', title: 'B' }], notes: [], costUsd: 0.01 })
    await run
    useTodosStore.getState().updateDraftRow(scope, 'tdr_1', { include: false, title: 'A2' })
    const d = useTodosStore.getState().draftByScope[key]
    expect(d?.status === 'ready' && d.items[0]).toMatchObject({ title: 'A2', include: false })
    useTodosStore.getState().dropDraftRows(scope, ['tdr_2'])
    useTodosStore.getState().dropDraftRows(scope, ['tdr_1'])
    expect(useTodosStore.getState().draftByScope[key]).toBeUndefined()
  })
})

describe('suggestions', () => {
  it('loads and drops', async () => {
    await useTodosStore.getState().loadSuggestions(scope)
    expect(useTodosStore.getState().suggestionsByScope[key]?.map((s) => s.id)).toEqual(['tsg_1'])
    useTodosStore.getState().dropSuggestion(scope, 'tsg_1')
    expect(useTodosStore.getState().suggestionsByScope[key]).toEqual([])
  })
})
