/**
 * The to-do service (docs/design/todos.md): every rule about who may change what lives here, on top of the TodoStore.
 * Electron-free. User calls (IPC) take `unknown` arguments and rebuild them; agent calls take a scope main chose and a
 * caller main filled. Every refusal is an Error with one plain sentence (the tool prints it after "REFUSED: ", the UI
 * shows it as is). The id, timestamps, createdBy, editedBy, statusBy, source and startedRunIds are never read from input.
 */
import { randomBytes } from 'node:crypto'
import { cleanTodoScope, cleanTodoText, sameTodoScope, sortTodos, todoScopeKey } from '../../shared/todos'
import { DRAFT_TEXT_MAX_CHARS, TODOS_MAX_PER_SCOPE, TODO_RUN_WRITES_MAX, TODO_STARTED_RUNS_MAX, TODO_SUGGESTIONS_MAX_PER_SCOPE } from '../../shared/types'
import type { TodoBreakDownResult, TodoDraftItem, TodoItem, TodoOrigin, TodoScope, TodoStatus, TodoSuggestion, TodosChangedEvent } from '../../shared/types'
import type { TodoProposeResult } from '../runtime/types'
import { BREAKDOWN_SYSTEM, buildBreakDownPrompt, parseBreakDown } from './breakDown'
import type { TodoStore } from './store'

export interface TodoCaller {
  runId: string
  agentId?: string
  roleName?: string
}

export interface TodoServiceDeps {
  store: TodoStore
  now(): number
  /** A stored, non-virtual project with this id exists. */
  projectExists(projectId: string): boolean
  /** The list a run belongs to (chat for a Chat run, its project otherwise); null when there is no such run. */
  runScope(runId: string): TodoScope | null
  changed?(event: TodosChangedEvent): void
  log?(message: string): void
  /** id generator for tests; default 'todo_' + 16 hex chars. */
  newId?(): string
  /**
   * A one-shot model call for "Break it down" (App redesign F5 A5), spend-capped by the caller. Its refusals are plain
   * sentences and are passed on unchanged. Missing = breaking a goal down is not available here.
   */
  complete?(scope: TodoScope, req: { system: string; prompt: string; signal: AbortSignal }): Promise<{ text: string; model?: string; costUsd: number | null }>
}

export type TodoWriteResult = { item: TodoItem; changed: boolean }

const ID_RE = /^todo_[0-9a-f]{8,64}$/
const REF_RE = /^[A-Za-z0-9_.:-]{1,128}$/
const SUGGESTION_ID_RE = /^tsg_[0-9a-f]{8,64}$/
const DRAFT_ID_RE = /^tdr_[0-9a-f]{16}$/
const ROLE_MAX = 120
/** How long a draft id can still be accepted, and how many are remembered (oldest dropped first). */
export const TODO_DRAFT_TTL_MS = 24 * 60 * 60 * 1000
export const TODO_DRAFT_REGISTRY_MAX = 200

interface CreateOptions {
  by: 'user' | 'agent'
  origin: TodoOrigin
  statusBy?: 'user' | 'agent'
  editedBy?: 'user' | 'agent'
  source?: TodoItem['source']
  /** Remove this suggestion in the same store write. */
  dropSuggestion?: { id: string }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export class TodoService {
  private readonly runWrites = new Map<string, number>()
  /** draftId -> the list it was issued for and when it stops being accepted. In memory only. */
  private readonly drafts = new Map<string, { key: string; expiresAt: number }>()

  constructor(private readonly deps: TodoServiceDeps) {}

  readOnlyReason(): string | null {
    return this.deps.store.readOnlyReason()
  }

  // ---------- user ----------

  list(scope: unknown): TodoItem[] {
    return sortTodos(this.deps.store.list(this.userScope(scope)))
  }

  save(input: unknown): TodoItem {
    if (!isRecord(input)) throw new Error('That is not a to-do.')
    const scope = this.userScope(input.scope)
    const status = input.status === undefined ? undefined : this.cleanStatus(input.status)
    const text = this.cleanText({ title: input.title, detail: input.detail })
    if (input.id === undefined) {
      // fromDraft only marks: a value main did not issue for this list (or already spent, or expired) is ignored. The id is
      // spent only once the item is stored, so a refused save (full list, read-only store) can be retried with it (review L3).
      const draft = this.draftFor(input.fromDraft, scope)
      const item = this.create(scope, text, status ?? 'open', { by: 'user', origin: draft ? 'assistant-draft' : 'user' })
      if (draft) this.drafts.delete(draft)
      return item
    }
    const id = this.cleanId(input.id)
    const prev = this.deps.store.get(scope, id)
    if (!prev) throw new Error('No such to-do.')
    // Present but not a number: refused, so a malformed field never skips the stale-edit check (review L1).
    if (input.expectedUpdatedAt !== undefined && (typeof input.expectedUpdatedAt !== 'number' || !Number.isFinite(input.expectedUpdatedAt))) throw new Error('That is not a to-do.')
    if (typeof input.expectedUpdatedAt === 'number' && input.expectedUpdatedAt !== prev.updatedAt) {
      throw new Error('This to-do changed since you opened it. Reload it and try again.')
    }
    return this.apply(scope, prev, text, status, 'user').item
  }

  remove(input: unknown): void {
    if (!isRecord(input)) throw new Error('That is not a to-do.')
    const scope = this.userScope(input.scope)
    const id = this.cleanId(input.id)
    if (!this.deps.store.get(scope, id)) throw new Error('No such to-do.')
    this.deps.store.update((d) => {
      const key = todoScopeKey(scope)
      d.lists[key] = (d.lists[key] ?? []).filter((i) => i.id !== id)
    })
    this.push({ scope, ids: [], removed: [id] })
  }

  clearDone(scope: unknown): number {
    const s = this.userScope(scope)
    const removed = this.deps.store.list(s).filter((i) => i.status === 'done').map((i) => i.id)
    if (removed.length === 0) return 0
    this.deps.store.update((d) => {
      const key = todoScopeKey(s)
      d.lists[key] = (d.lists[key] ?? []).filter((i) => i.status !== 'done')
    })
    this.push({ scope: s, ids: [], removed })
    return removed.length
  }

  linkRun(input: unknown): TodoItem {
    if (!isRecord(input)) throw new Error('That is not a to-do.')
    const scope = this.userScope(input.scope)
    const id = this.cleanId(input.id)
    if (typeof input.runId !== 'string' || !REF_RE.test(input.runId)) throw new Error('No such run.')
    const runId = input.runId
    const runScope = this.deps.runScope(runId)
    if (!runScope) throw new Error('No such run.')
    if (!sameTodoScope(runScope, scope)) throw new Error('That run does not belong to this list.')
    if (!this.deps.store.get(scope, id)) throw new Error('No such to-do.')
    const next = this.deps.store.update((d) => {
      const item = (d.lists[todoScopeKey(scope)] ?? []).find((i) => i.id === id)
      if (!item) throw new Error('No such to-do.')
      item.startedRunIds = [runId, ...(item.startedRunIds ?? []).filter((r) => r !== runId)].slice(0, TODO_STARTED_RUNS_MAX)
      return structuredClone(item)
    })
    this.push({ scope, ids: [id] })
    return next
  }

  /** The project was deleted: drop its whole list. No project-exists check. */
  removeScope(scope: TodoScope): number {
    const removed = this.deps.store.list(scope).map((i) => i.id)
    const gone = this.deps.store.suggestions(scope).map((x) => x.id)
    if (removed.length === 0 && gone.length === 0) return 0
    this.deps.store.update((d) => {
      delete d.lists[todoScopeKey(scope)]
      delete d.suggestions[todoScopeKey(scope)]
    })
    this.push({ scope, ids: [], removed, ...(gone.length > 0 ? { suggestionsRemoved: gone } : {}) })
    return removed.length
  }

  // ---------- break a goal down (App redesign F5 A5) ----------

  /** Nothing is saved. The input is rebuilt before any spend; the answer is data and is cleaned like to-do text. */
  async breakDown(input: unknown, signal: AbortSignal): Promise<TodoBreakDownResult> {
    if (!isRecord(input)) throw new Error('That is not a goal.')
    const scope = this.userScope(input.scope)
    if (typeof input.goal !== 'string') throw new Error('Describe the goal first.')
    const goal = input.goal.trim()
    if (!goal) throw new Error('Describe the goal first.')
    if (goal.length > DRAFT_TEXT_MAX_CHARS) throw new Error(`The goal is longer than ${DRAFT_TEXT_MAX_CHARS} characters. Shorten it and try again.`)
    const complete = this.deps.complete
    if (!complete) throw new Error('Breaking a goal down is not available here.')
    const ro = this.deps.store.readOnlyReason()
    if (ro) throw new Error(ro)
    const open = this.deps.store.list(scope).filter((i) => i.status === 'open').map((i) => i.title)
    const answer = await complete(scope, { system: BREAKDOWN_SYSTEM, prompt: buildBreakDownPrompt(goal, open), signal })
    const parsed = parseBreakDown(answer.text, open)
    const now = this.deps.now()
    const key = todoScopeKey(scope)
    const items: TodoDraftItem[] = parsed.items.map((it) => {
      const draftId = `tdr_${randomBytes(8).toString('hex')}`
      this.drafts.set(draftId, { key, expiresAt: now + TODO_DRAFT_TTL_MS })
      return { draftId, title: it.title, ...(it.why ? { why: it.why } : {}) }
    })
    while (this.drafts.size > TODO_DRAFT_REGISTRY_MAX) {
      const oldest = this.drafts.keys().next().value
      if (oldest === undefined) break
      this.drafts.delete(oldest)
    }
    return { items, notes: parsed.notes, costUsd: answer.costUsd, ...(answer.model ? { model: answer.model } : {}) }
  }

  // ---------- team suggestions (App redesign F5 A7) ----------

  /** Newest first. */
  suggestions(scope: unknown): TodoSuggestion[] {
    return this.deps.store.suggestions(this.userScope(scope)).sort((a, b) => b.createdAt - a.createdAt)
  }

  /**
   * Writes the suggestion as an open item (origin 'team-suggestion') and removes it, in one store write. createdBy stays
   * 'agent' (the text is the agent's, so todoStartPrompt fences it); editedBy is 'user', because the user approved this
   * text, so no later run may rewrite it through agentUpdate (review L4).
   */
  acceptSuggestion(input: unknown): TodoItem {
    const { scope, sug } = this.suggestionOf(input)
    const text = this.cleanText({ title: sug.title, ...(sug.detail !== undefined ? { detail: sug.detail } : {}) })
    return this.create(scope, text, 'open', { by: 'agent', editedBy: 'user', statusBy: 'user', origin: 'team-suggestion', source: sug.source, dropSuggestion: { id: sug.id } })
  }

  dismissSuggestion(input: unknown): void {
    const { scope, sug } = this.suggestionOf(input)
    this.deps.store.update((d) => {
      const key = todoScopeKey(scope)
      d.suggestions[key] = (d.suggestions[key] ?? []).filter((x) => x.id !== sug.id)
    })
    this.push({ scope, ids: [], suggestionsRemoved: [sug.id] })
  }

  // ---------- agent ----------

  agentList(scope: TodoScope): TodoItem[] {
    this.checkScope(scope)
    return sortTodos(this.deps.store.list(scope))
  }

  agentAdd(scope: TodoScope, text: { title: unknown; detail?: unknown }, caller: TodoCaller): TodoWriteResult {
    this.checkScope(scope)
    const cleaned = this.cleanText({ title: text.title, detail: text.detail })
    if (cleaned.title === undefined) throw new Error('Give the item a short title.')
    const key = cleaned.title.toLowerCase()
    const dup = this.deps.store.list(scope).find((i) => i.status === 'open' && i.title.toLowerCase() === key)
    if (dup) return { item: dup, changed: false }
    this.checkWriteLimit(caller)
    const item = this.create(scope, cleaned, 'open', { by: 'agent', origin: 'agent', source: this.sourceOf(caller) })
    this.countWrite(caller)
    return { item, changed: true }
  }

  /** An agent's own follow-up: waits for the user, writes nothing to the list. Counts as one agent write when stored. */
  agentPropose(scope: TodoScope, text: { title: unknown; detail?: unknown }, caller: TodoCaller): TodoProposeResult {
    this.checkScope(scope)
    const cleaned = this.cleanText({ title: text.title, detail: text.detail })
    if (cleaned.title === undefined) throw new Error('Give the item a short title.')
    const key = cleaned.title.toLowerCase()
    const dup = this.deps.store.list(scope).find((i) => i.status === 'open' && i.title.toLowerCase() === key)
    if (dup) return { changed: false, already: 'item', item: dup }
    const waiting = this.deps.store.suggestions(scope)
    const sameSug = waiting.find((x) => x.title.toLowerCase() === key)
    if (sameSug) return { changed: false, already: 'suggestion', suggestion: sameSug }
    if (waiting.length >= TODO_SUGGESTIONS_MAX_PER_SCOPE) {
      throw new Error(`The user already has ${TODO_SUGGESTIONS_MAX_PER_SCOPE} suggestions waiting; nothing was saved.`)
    }
    this.checkWriteLimit(caller)
    const sug: TodoSuggestion = {
      id: `tsg_${randomBytes(8).toString('hex')}`,
      scope,
      title: cleaned.title,
      createdAt: this.nextUpdatedAt(),
      source: this.sourceOf(caller) as TodoSuggestion['source']
    }
    if (typeof cleaned.detail === 'string') sug.detail = cleaned.detail
    this.deps.store.update((d) => {
      const k = todoScopeKey(scope)
      d.suggestions[k] = [...(d.suggestions[k] ?? []), sug]
    })
    this.countWrite(caller)
    this.push({ scope, ids: [], suggestionIds: [sug.id] })
    return { changed: true, suggestion: this.deps.store.suggestions(scope).find((x) => x.id === sug.id) ?? sug }
  }

  agentSetStatus(scope: TodoScope, id: unknown, status: 'open' | 'done', caller: TodoCaller): TodoWriteResult {
    this.checkScope(scope)
    const clean = this.cleanStatus(status)
    const prev = this.deps.store.get(scope, this.cleanId(id))
    if (!prev) throw new Error('No such to-do.')
    if (prev.status === clean) return { item: prev, changed: false }
    this.checkWriteLimit(caller)
    const result = this.apply(scope, prev, {}, clean, 'agent')
    this.countWrite(caller)
    return result
  }

  agentUpdate(scope: TodoScope, id: unknown, text: { title?: unknown; detail?: unknown }, caller: TodoCaller): TodoWriteResult {
    this.checkScope(scope)
    const prev = this.deps.store.get(scope, this.cleanId(id))
    if (!prev) throw new Error('No such to-do.')
    if (text.title === undefined && text.detail === undefined) throw new Error('Give a new title or detail.')
    const cleaned = this.cleanText(text)
    if (prev.createdBy === 'user' || prev.editedBy === 'user') throw new Error('Only the user can change that item; add a new one instead.')
    if (!this.textChanges(prev, cleaned)) return { item: prev, changed: false }
    this.checkWriteLimit(caller)
    const result = this.apply(scope, prev, cleaned, undefined, 'agent')
    this.countWrite(caller)
    return result
  }

  // ---------- internals ----------

  private userScope(value: unknown): TodoScope {
    const scope = cleanTodoScope(value)
    if (!scope) throw new Error('That is not a to-do list.')
    this.checkScope(scope)
    return scope
  }

  private checkScope(scope: TodoScope): void {
    if (scope.kind === 'project' && !this.deps.projectExists(scope.projectId)) throw new Error('That project no longer exists.')
  }

  private suggestionOf(input: unknown): { scope: TodoScope; sug: TodoSuggestion } {
    if (!isRecord(input)) throw new Error('That is not a suggestion.')
    const scope = this.userScope(input.scope)
    if (typeof input.id !== 'string' || !SUGGESTION_ID_RE.test(input.id)) throw new Error('No such suggestion.')
    const sug = this.deps.store.suggestions(scope).find((x) => x.id === input.id)
    if (!sug) throw new Error('No such suggestion.')
    return { scope, sug }
  }

  /** The draft id when main issued it for this list, unspent and unexpired; undefined for anything else. Does not spend it. */
  private draftFor(value: unknown, scope: TodoScope): string | undefined {
    if (typeof value !== 'string' || !DRAFT_ID_RE.test(value)) return undefined
    const entry = this.drafts.get(value)
    if (!entry) return undefined
    if (entry.expiresAt <= this.deps.now()) {
      this.drafts.delete(value)
      return undefined
    }
    return entry.key === todoScopeKey(scope) ? value : undefined
  }

  private cleanId(value: unknown): string {
    if (typeof value !== 'string' || !ID_RE.test(value)) throw new Error('No such to-do.')
    return value
  }

  private cleanStatus(value: unknown): TodoStatus {
    if (value !== 'open' && value !== 'done') throw new Error('The status must be open or done.')
    return value
  }

  private cleanText(input: { title?: unknown; detail?: unknown }): { title?: string; detail?: string | null } {
    const r = cleanTodoText(input)
    if (!r.ok) throw new Error(r.problem)
    return { ...(r.title !== undefined ? { title: r.title } : {}), ...(r.detail !== undefined ? { detail: r.detail } : {}) }
  }

  private textChanges(prev: TodoItem, text: { title?: string; detail?: string | null }): boolean {
    if (text.title !== undefined && text.title !== prev.title) return true
    if (text.detail !== undefined && (text.detail ?? undefined) !== prev.detail) return true
    return false
  }

  private sourceOf(caller: TodoCaller): TodoItem['source'] {
    const source: NonNullable<TodoItem['source']> = { runId: caller.runId }
    if (caller.agentId !== undefined) source.agentId = caller.agentId
    // The store drops a role name with hidden characters; drop it here too so the returned item equals the stored one (review L4).
    if (caller.roleName !== undefined) {
      const role = caller.roleName.slice(0, ROLE_MAX)
      if (role.trim() && cleanTodoText({ title: role }).ok) source.roleName = role
    }
    return source
  }

  private nextUpdatedAt(prev?: number): number {
    const now = this.deps.now()
    return prev === undefined ? now : Math.max(now, prev + 1)
  }

  private create(
    scope: TodoScope,
    text: { title?: string; detail?: string | null },
    status: TodoStatus,
    opts: CreateOptions
  ): TodoItem {
    const { by, source } = opts
    if (text.title === undefined) throw new Error('Give the item a short title.')
    const title = text.title
    if (this.deps.store.list(scope).length >= TODOS_MAX_PER_SCOPE) {
      throw new Error(`This list holds ${TODOS_MAX_PER_SCOPE} items, the most it can. Remove some or clear done items first.`)
    }
    const at = this.nextUpdatedAt()
    const item: TodoItem = {
      id: this.deps.newId ? this.deps.newId() : `todo_${randomBytes(8).toString('hex')}`,
      scope,
      title,
      status,
      createdAt: at,
      updatedAt: at,
      createdBy: by,
      editedBy: opts.editedBy ?? by,
      statusBy: opts.statusBy ?? by,
      origin: opts.origin
    }
    if (typeof text.detail === 'string') item.detail = text.detail
    if (status === 'done') item.doneAt = at
    if (source) item.source = source
    const stored = this.deps.store.update((d) => {
      const key = todoScopeKey(scope)
      d.lists[key] = [...(d.lists[key] ?? []), item]
      if (opts.dropSuggestion) d.suggestions[key] = (d.suggestions[key] ?? []).filter((x) => x.id !== opts.dropSuggestion?.id)
      return item
    })
    this.push({ scope, ids: [stored.id], ...(opts.dropSuggestion ? { suggestionsRemoved: [opts.dropSuggestion.id] } : {}) })
    // What the store kept after its sanitizer, not the draft (review L4).
    return this.deps.store.get(scope, stored.id) ?? structuredClone(stored)
  }

  /** Applies text and status changes to a stored item. No change at all returns it untouched (changed false). */
  private apply(
    scope: TodoScope,
    prev: TodoItem,
    text: { title?: string; detail?: string | null },
    status: TodoStatus | undefined,
    by: 'user' | 'agent'
  ): TodoWriteResult {
    const textChanged = this.textChanges(prev, text)
    const statusChanged = status !== undefined && status !== prev.status
    if (!textChanged && !statusChanged) return { item: prev, changed: false }
    const at = this.nextUpdatedAt(prev.updatedAt)
    const next = this.deps.store.update((d) => {
      const item = (d.lists[todoScopeKey(scope)] ?? []).find((i) => i.id === prev.id)
      if (!item) throw new Error('No such to-do.')
      if (textChanged) {
        if (text.title !== undefined) item.title = text.title
        if (text.detail !== undefined) {
          if (text.detail === null) delete item.detail
          else item.detail = text.detail
        }
        item.editedBy = by
      }
      if (statusChanged && status !== undefined) {
        item.status = status
        item.statusBy = by
        if (status === 'done') item.doneAt = at
        else delete item.doneAt
      }
      item.updatedAt = at
      return structuredClone(item)
    })
    this.push({ scope, ids: [prev.id] })
    return { item: this.deps.store.get(scope, prev.id) ?? next, changed: true }
  }

  private checkWriteLimit(caller: TodoCaller): void {
    if ((this.runWrites.get(caller.runId) ?? 0) >= TODO_RUN_WRITES_MAX) {
      throw new Error(`The to-do write limit for this run (${TODO_RUN_WRITES_MAX}) is reached; nothing was saved.`)
    }
  }

  private countWrite(caller: TodoCaller): void {
    this.runWrites.set(caller.runId, (this.runWrites.get(caller.runId) ?? 0) + 1)
  }

  private push(event: TodosChangedEvent): void {
    try {
      this.deps.changed?.(event)
    } catch (e) {
      this.deps.log?.(`todos: change push failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}
