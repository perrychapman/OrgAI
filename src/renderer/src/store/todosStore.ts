import { useEffect } from 'react'
import { create } from 'zustand'
import type { TodoBreakDownResult, TodoItem, TodoScope, TodoSuggestion } from '@shared/types'
import { todoScopeKey } from '@shared/todos'
import { TODO_UNAVAILABLE_TEXT } from '@shared/view/todos'
import { cleanIpcError } from '../lib/ipcError'

/** One drafted to-do waiting on the user (App redesign P6). Nothing here is on the list until the user adds it. */
export interface TodoDraftRow {
  /** Main-issued; passed back as `todos.save({ fromDraft })` so main marks the item's origin. */
  draftId: string
  /** Model text, possibly edited by the user. Plain text only. */
  title: string
  why?: string
  /** Details the user typed in the draft's editor (the model never writes this field). */
  detail?: string
  /** Ticked: added by "Add N to-dos". */
  include: boolean
  /** The last refusal of this row's save (kept in the card with the row). */
  error?: string
}

export type TodoDraftState =
  | { status: 'running'; goal: string; requestId: string }
  | { status: 'ready'; goal: string; items: TodoDraftRow[]; notes: string[]; costUsd: number | null; arrivedAt: number }

export type BreakDownOutcome = { kind: 'ready'; count: number } | { kind: 'failed'; error: string } | { kind: 'busy' } | { kind: 'stopped' }

/**
 * The renderer's copy of the to-do lists (docs/design/todos.md), one list per scope key. Separate from useAppStore.
 * `load(scope)` keeps only the newest answer per scope. `initTodos()` follows main's `todos:changed` push and reloads
 * the scope it names when that list was ever asked for. A missing API (an older main) is the same as a load error.
 *
 * App redesign P6 adds two slices per scope: the team's suggestions (`todoSuggestions.list`, reloaded on the same push)
 * and the "Break it down" draft. The draft lives here, not in the view, so a draft the user paid for survives leaving the
 * tab; it is never written to the list by the store (the view saves accepted rows through `todos.save({ fromDraft })`).
 */
interface TodosStore {
  byScope: Record<string, TodoItem[]>
  /** The last load failed: one plain sentence. The previous items (if any) stay in byScope. */
  errorByScope: Record<string, string>
  /** A load is in flight and nothing is known yet for the scope. */
  loadingByScope: Record<string, boolean>
  load(scope: TodoScope): Promise<void>
  /** Writes what main answered to an action into the list now (a load already in flight is dropped as older). */
  put(scope: TodoScope, item: TodoItem): void
  drop(scope: TodoScope, ids: readonly string[]): void

  /** Team suggestions per scope, newest first. Absent until loaded; an API that is missing or fails reads as none. */
  suggestionsByScope: Record<string, TodoSuggestion[]>
  loadSuggestions(scope: TodoScope): Promise<void>
  dropSuggestion(scope: TodoScope, id: string): void

  /** The "Break it down" draft of a scope: running, or ready with its rows. Absent when there is none. */
  draftByScope: Record<string, TodoDraftState>
  /** The last draft refusal or failure (main's sentence), shown next to the ask box. Cleared by the next draft. */
  draftErrorByScope: Record<string, string>
  /**
   * Asks main for a draft. One call per scope at a time: a second call while one runs answers `busy` and spends nothing.
   * A draft that was cancelled or discarded meanwhile is dropped when its answer comes.
   */
  breakDown(scope: TodoScope, goal: string): Promise<BreakDownOutcome>
  /** Stops the running draft (`drafts.cancel`); the draft slot clears at once. */
  cancelDraft(scope: TodoScope): void
  discardDraft(scope: TodoScope): void
  clearDraftError(scope: TodoScope): void
  /** Shows a refusal the renderer decided before any call (nothing was spent). */
  setDraftError(scope: TodoScope, message: string): void
  updateDraftRow(scope: TodoScope, draftId: string, patch: Partial<Omit<TodoDraftRow, 'draftId'>>): void
  /** Removes rows (added to the list); the draft goes when its last row does. */
  dropDraftRows(scope: TodoScope, draftIds: readonly string[]): void
}

const seqByScope = new Map<string, number>()
const suggestionSeq = new Map<string, number>()
const requested = new Set<string>()
const suggestionsRequested = new Set<string>()

/** A request id main accepts (1..64 of [A-Za-z0-9_-]). */
export function newDraftRequestId(): string {
  const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2)
  return `tdd_${rand}`.slice(0, 64)
}

/** The draft rows of a result: every item ticked. */
export function draftRowsOf(result: TodoBreakDownResult): TodoDraftRow[] {
  const items = Array.isArray(result?.items) ? result.items : []
  const seen = new Set<string>()
  return items
    .filter((i) => i && typeof i.draftId === 'string' && typeof i.title === 'string' && !seen.has(i.draftId) && !!seen.add(i.draftId))
    .map((i) => ({ draftId: i.draftId, title: i.title, ...(typeof i.why === 'string' && i.why ? { why: i.why } : {}), include: true }))
}

/** A cost main returned: a finite number, else null ("Not priced"). Never turns unknown into 0. */
export function draftCostOf(result: TodoBreakDownResult): number | null {
  return typeof result?.costUsd === 'number' && Number.isFinite(result.costUsd) && result.costUsd >= 0 ? result.costUsd : null
}

const without = <T>(rec: Record<string, T>, key: string): Record<string, T> => {
  if (!(key in rec)) return rec
  const { [key]: _gone, ...rest } = rec
  return rest
}

export const useTodosStore = create<TodosStore>((set, get) => ({
  byScope: {},
  errorByScope: {},
  loadingByScope: {},
  suggestionsByScope: {},
  draftByScope: {},
  draftErrorByScope: {},
  put(scope, item) {
    const key = todoScopeKey(scope)
    const list = get().byScope[key]
    if (!list) return
    // A load in flight is not invalidated: it may be newer than this answer (a push for an agent's add); its result wins.
    set((s) => ({ byScope: { ...s.byScope, [key]: list.some((i) => i.id === item.id) ? list.map((i) => (i.id === item.id ? item : i)) : [...list, item] } }))
  },
  drop(scope, ids) {
    const key = todoScopeKey(scope)
    const list = get().byScope[key]
    if (!list) return
    set((s) => ({ byScope: { ...s.byScope, [key]: list.filter((i) => !ids.includes(i.id)) } }))
  },
  async load(scope) {
    const key = todoScopeKey(scope)
    requested.add(key)
    const mine = (seqByScope.get(key) ?? 0) + 1
    seqByScope.set(key, mine)
    const api = typeof window !== 'undefined' ? window.orgai?.todos : undefined
    if (!api?.list) {
      set((s) => ({ errorByScope: { ...s.errorByScope, [key]: TODO_UNAVAILABLE_TEXT }, loadingByScope: { ...s.loadingByScope, [key]: false } }))
      return
    }
    if (get().byScope[key] === undefined) set((s) => ({ loadingByScope: { ...s.loadingByScope, [key]: true } }))
    try {
      const list = await api.list(scope)
      if (seqByScope.get(key) !== mine) return
      set((s) => ({ byScope: { ...s.byScope, [key]: Array.isArray(list) ? list : [] }, errorByScope: without(s.errorByScope, key), loadingByScope: { ...s.loadingByScope, [key]: false } }))
    } catch (e) {
      if (seqByScope.get(key) !== mine) return
      set((s) => ({ errorByScope: { ...s.errorByScope, [key]: cleanIpcError(e, 'The to-dos could not be loaded.') }, loadingByScope: { ...s.loadingByScope, [key]: false } }))
    }
  },

  async loadSuggestions(scope) {
    const key = todoScopeKey(scope)
    suggestionsRequested.add(key)
    const mine = (suggestionSeq.get(key) ?? 0) + 1
    suggestionSeq.set(key, mine)
    const api = typeof window !== 'undefined' ? window.orgai?.todoSuggestions : undefined
    if (!api?.list) return
    try {
      const list = await api.list(scope)
      if (suggestionSeq.get(key) !== mine) return
      set((s) => ({ suggestionsByScope: { ...s.suggestionsByScope, [key]: Array.isArray(list) ? list : [] } }))
    } catch {
      // A gone project or an older main: no suggestions to show. The list's own load reports the problem.
      if (suggestionSeq.get(key) !== mine) return
      set((s) => ({ suggestionsByScope: { ...s.suggestionsByScope, [key]: [] } }))
    }
  },
  dropSuggestion(scope, id) {
    const key = todoScopeKey(scope)
    const list = get().suggestionsByScope[key]
    if (!list) return
    set((s) => ({ suggestionsByScope: { ...s.suggestionsByScope, [key]: list.filter((x) => x.id !== id) } }))
  },

  async breakDown(scope, goal) {
    const key = todoScopeKey(scope)
    // Synchronous guard: one draft in flight per scope, whatever the button or key repeat did.
    if (get().draftByScope[key]?.status === 'running') return { kind: 'busy' }
    const api = typeof window !== 'undefined' ? window.orgai?.drafts : undefined
    if (!api?.todos) {
      set((s) => ({ draftErrorByScope: { ...s.draftErrorByScope, [key]: 'Break it down is not available in this version.' } }))
      return { kind: 'failed', error: 'Break it down is not available in this version.' }
    }
    const requestId = newDraftRequestId()
    set((s) => ({ draftByScope: { ...s.draftByScope, [key]: { status: 'running', goal, requestId } }, draftErrorByScope: without(s.draftErrorByScope, key) }))
    const current = (): boolean => {
      const d = get().draftByScope[key]
      return d?.status === 'running' && d.requestId === requestId
    }
    try {
      const result = await api.todos({ scope, goal, requestId })
      if (!current()) return { kind: 'stopped' }
      const items = draftRowsOf(result)
      const notes = Array.isArray(result?.notes) ? result.notes.filter((n): n is string => typeof n === 'string' && n.length > 0) : []
      set((s) => ({ draftByScope: { ...s.draftByScope, [key]: { status: 'ready', goal, items, notes, costUsd: draftCostOf(result), arrivedAt: Date.now() } } }))
      return { kind: 'ready', count: items.length }
    } catch (e) {
      if (!current()) return { kind: 'stopped' }
      const error = cleanIpcError(e, 'The draft could not be made. Try again.')
      set((s) => ({ draftByScope: without(s.draftByScope, key), draftErrorByScope: { ...s.draftErrorByScope, [key]: error } }))
      return { kind: 'failed', error }
    }
  },
  cancelDraft(scope) {
    const key = todoScopeKey(scope)
    const d = get().draftByScope[key]
    if (d?.status !== 'running') return
    set((s) => ({ draftByScope: without(s.draftByScope, key) }))
    void window.orgai?.drafts?.cancel?.(d.requestId)?.catch(() => undefined)
  },
  discardDraft(scope) {
    const key = todoScopeKey(scope)
    if (get().draftByScope[key]?.status === 'running') return get().cancelDraft(scope)
    set((s) => ({ draftByScope: without(s.draftByScope, key) }))
  },
  clearDraftError(scope) {
    const key = todoScopeKey(scope)
    set((s) => ({ draftErrorByScope: without(s.draftErrorByScope, key) }))
  },
  setDraftError(scope, message) {
    const key = todoScopeKey(scope)
    set((s) => ({ draftErrorByScope: { ...s.draftErrorByScope, [key]: message } }))
  },
  updateDraftRow(scope, draftId, patch) {
    const key = todoScopeKey(scope)
    const d = get().draftByScope[key]
    if (d?.status !== 'ready') return
    set((s) => ({ draftByScope: { ...s.draftByScope, [key]: { ...d, items: d.items.map((r) => (r.draftId === draftId ? { ...r, ...patch } : r)) } } }))
  },
  dropDraftRows(scope, draftIds) {
    const key = todoScopeKey(scope)
    const d = get().draftByScope[key]
    if (d?.status !== 'ready') return
    const items = d.items.filter((r) => !draftIds.includes(r.draftId))
    set((s) => ({ draftByScope: items.length === 0 ? without(s.draftByScope, key) : { ...s.draftByScope, [key]: { ...d, items } } }))
  }
}))

let started = false

/** Installs the todos:changed subscription once for the life of the window. Safe to call again. */
export function initTodos(): void {
  if (started) return
  started = true
  try {
    window.orgai?.onTodosChanged?.((event) => {
      const scope = event?.scope
      if (!scope) return
      const key = todoScopeKey(scope)
      if (requested.has(key)) void useTodosStore.getState().load(scope)
      if (suggestionsRequested.has(key)) void useTodosStore.getState().loadSuggestions(scope)
    })
  } catch {
    // An older preload without the push: the view still refreshes after its own actions.
  }
}

/** Open items of one list, or null while unknown (not loaded yet, failed, no list). Loads the list the first time it is needed. */
export function useOpenTodoCount(scope: TodoScope | null): number | null {
  const key = scope ? todoScopeKey(scope) : ''
  const items = useTodosStore((s) => (scope ? s.byScope[key] : undefined))
  useEffect(() => {
    if (scope && !requested.has(key)) void useTodosStore.getState().load(scope)
    // The scope object is rebuilt each render; its key is the identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  if (!items) return null
  return items.filter((i) => i.status !== 'done').length
}
