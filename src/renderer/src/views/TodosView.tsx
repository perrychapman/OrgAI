import type { KeyboardEvent, ReactElement } from 'react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { Project, TodoScope, TodoSuggestion } from '@shared/types'
import { TODOS_MAX_PER_SCOPE } from '@shared/types'
import { cleanTodoText, todoScopeKey } from '@shared/todos'
import { clampLabel } from '@shared/view/clampLabel'
import { TODO_EMPTY_TEXT, TODO_UNAVAILABLE_TEXT, todoListView, todoScopeFor, type TodoRowView } from '@shared/view/todos'
import { useAppStore, useRunIndexes } from '../store/useAppStore'
import { runTag } from '../lib/runLabels'
import { useTodosStore } from '../store/todosStore'
import { Banner } from '../components/ui/Banner'
import { Button } from '../components/ui/Button'
import { Card } from '../components/ui/Card'
import { Page, Grid, GridCell } from '../components/ui/Page'
import { PageContext } from '../components/ui/PageContext'
import { useConfirm } from '../components/ui/ConfirmDialog'
import TodoRow, { type TodoRunLink } from '../components/todos/TodoRow'
import TodoAskBox from '../components/todos/TodoAskBox'
import TodoDraftCard from '../components/todos/TodoDraftCard'
import TodoSuggestionsCard from '../components/todos/TodoSuggestionsCard'
import type { TodoEdits } from '../components/todos/TodoEditForm'
import { doneThisWeek, finishedText, isHeldActivation, todoSummary, todoWho } from '../components/todos/todoBoard'
import { cleanIpcError } from '../lib/ipcError'
import { displayRunName } from '../lib/orgChange'
import { startSessionFromTodo } from '../lib/todoStart'
import { tokenMs } from '../lib/useExitPresence'
import '../styles/todos.css'

type FocusTarget = { kind: 'check' | 'edit'; id: string } | { kind: 'suggestion'; id: string } | { kind: 'add' }

/** The runs of one list that still exist, by id: `<projectId>|<name>`, or '' when the run is gone. Re-renders only on a change. */
function useRunInfo(historyProjectId: string, ids: readonly string[]): Map<string, { projectId: string; name: string }> {
  const flat = useAppStore(
    useShallow((s) =>
      ids.map((id) => {
        const summary = s.runs[id]?.summary ?? (s.historyByProject[historyProjectId] ?? []).find((h) => h.id === id)
        return summary ? `${summary.projectId || historyProjectId}|${displayRunName(summary)}` : ''
      })
    )
  )
  return useMemo(() => {
    const map = new Map<string, { projectId: string; name: string }>()
    ids.forEach((id, i) => {
      const entry = flat[i]
      if (!entry) return
      const cut = entry.indexOf('|')
      map.set(id, { projectId: entry.slice(0, cut), name: entry.slice(cut + 1) })
    })
    return map
  }, [ids, flat])
}

const todosApi = (): NonNullable<Window['orgai']['todos']> => {
  const api = window.orgai?.todos
  if (!api?.save) throw new Error(TODO_UNAVAILABLE_TEXT)
  return api
}

const EMPTY_SUGGESTIONS: TodoSuggestion[] = []

/**
 * The To-dos page of a project and of Chat (docs/design/app-design-system/pages/Todos.md). The list lives in main; this
 * view reads it through todosStore, writes through todos:save / remove / clearDone, and follows todos:changed. Two
 * things are proposed and never written until the user presses Add: the "Break it down" draft (drafts.todos, spends,
 * one call in flight, Cancel stops it) and the team's suggestions (todoSuggestions.accept / dismiss). Every text a model
 * or an agent wrote is a plain text node. One polite live region speaks the results; a refusal shows next to the control
 * it came from and keeps what the user typed. A held Enter or Space never presses a button twice.
 */
export default function TodosView({ project }: { project: Project }): ReactElement {
  const scope = useMemo(() => todoScopeFor(project.id), [project.id]) as TodoScope
  const key = todoScopeKey(scope)
  const items = useTodosStore((s) => s.byScope[key])
  const loadError = useTodosStore((s) => s.errorByScope[key])
  const loading = useTodosStore((s) => !!s.loadingByScope[key])
  const suggestions = useTodosStore((s) => s.suggestionsByScope[key]) ?? EMPTY_SUGGESTIONS
  const draft = useTodosStore((s) => s.draftByScope[key])
  const draftError = useTodosStore((s) => s.draftErrorByScope[key])
  const [addText, setAddText] = useState('')
  const [addError, setAddError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<{ id: string; at: number } | null>(null)
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({})
  const [actionError, setActionError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [live, setLive] = useState('')
  const [tick, setTick] = useState(0)
  const [arrivedId, setArrivedId] = useState<string | null>(null)
  const [draftBusy, setDraftBusy] = useState<'adding' | null>(null)
  const [draftAddError, setDraftAddError] = useState<string | null>(null)
  const [draftLeaving, setDraftLeaving] = useState(false)
  const [sugBusyId, setSugBusyId] = useState<string | null>(null)
  const [sugErrors, setSugErrors] = useState<Record<string, string>>({})
  const [sugLeaving, setSugLeaving] = useState<ReadonlySet<string>>(() => new Set())
  const { confirm, dialog: confirmDialog } = useConfirm()
  const rootRef = useRef<HTMLDivElement>(null)
  const focusRef = useRef<FocusTarget | null>(null)
  const busyIds = useRef(new Set<string>())
  const sugBusy = useRef(false)
  const draftAdding = useRef(false)
  const addBusy = useRef(false)
  const askingReplace = useRef(false)
  const addId = useId()

  useEffect(() => {
    void useTodosStore.getState().load(scope)
    void useTodosStore.getState().loadSuggestions(scope)
    // The source and started runs come from the project's history; make sure it is in.
    void useAppStore.getState().loadHistory().catch(() => undefined)
  }, [scope])

  const say = useCallback((text: string) => {
    // Clear first so the same sentence twice is still announced.
    setLive('')
    requestAnimationFrame(() => setLive(text))
  }, [])

  const askFocus = useCallback((target: FocusTarget) => {
    focusRef.current = target
    setTick((n) => n + 1)
  }, [])

  // Focus lands after the render that moved or removed the row, never before it.
  useEffect(() => {
    const target = focusRef.current
    if (!target) return
    focusRef.current = null
    let el: HTMLElement | null = null
    if (target.kind === 'suggestion') {
      el = rootRef.current?.querySelector<HTMLElement>(`[data-suggestion-id="${CSS.escape(target.id)}"] [data-testid="todo-suggestion-add"]`) ?? null
    } else if (target.kind !== 'add') {
      const testId = target.kind === 'check' ? 'todo-check' : 'todo-edit'
      el = rootRef.current?.querySelector<HTMLElement>(`[data-todo-id="${CSS.escape(target.id)}"] [data-testid="${testId}"]`) ?? null
    }
    ;(el ?? document.getElementById(addId))?.focus()
  }, [tick, items, editing, addId])

  // The "arrived" rise plays once per move; the class goes after the animation so a later render never replays it.
  useEffect(() => {
    if (!arrivedId) return undefined
    const t = window.setTimeout(() => setArrivedId(null), Math.max(tokenMs('--dur-base'), 0) + 400)
    return () => window.clearTimeout(t)
  }, [arrivedId])

  const list = items ?? []
  const ids = useMemo(() => {
    const out = new Set<string>()
    for (const i of list) {
      if (i.source?.runId) out.add(i.source.runId)
      for (const r of i.startedRunIds ?? []) out.add(r)
    }
    for (const s of suggestions) if (s.source?.runId) out.add(s.source.runId)
    return [...out]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, suggestions])
  const runIndexes = useRunIndexes()
  const runInfo = useRunInfo(scope.kind === 'chat' ? 'quick' : scope.projectId, ids)
  const view = useMemo(() => todoListView(list, { runExists: (id) => runInfo.has(id) }), [list, runInfo])
  const total = view.openCount + view.doneCount
  const tagOf = useCallback((runId: string): string | undefined => {
    const index = runIndexes.get(runId)
    return index ? runTag(index) : undefined
  }, [runIndexes])
  const now = Date.now()

  const writable = items !== undefined && !!window.orgai?.todos?.save
  const unavailable = loadError ?? (!window.orgai?.todos ? TODO_UNAVAILABLE_TEXT : undefined)

  // An open edit whose item was removed elsewhere closes, with a sentence.
  useEffect(() => {
    if (!editing || !items || items.some((i) => i.id === editing.id)) return
    setEditing(null)
    setNote('This to-do was removed elsewhere.')
    say('This to-do was removed elsewhere.')
    askFocus({ kind: 'add' })
  }, [items, editing, say, askFocus])

  // The full-list refusal goes once the list has room again (cleared done, deleted elsewhere).
  const fullListError = draftError?.startsWith(`This list already holds ${TODOS_MAX_PER_SCOPE} to-dos.`) ?? false
  useEffect(() => {
    if (fullListError && items && items.length < TODOS_MAX_PER_SCOPE) useTodosStore.getState().clearDraftError(scope)
  }, [fullListError, items, scope])

  const setRowError = (id: string, message: string | null): void =>
    setRowErrors((cur) => {
      if (message === null) {
        if (!(id in cur)) return cur
        const { [id]: _gone, ...rest } = cur
        return rest
      }
      return { ...cur, [id]: message }
    })

  const linkOf = (id: string, label: string, own = false): TodoRunLink | undefined => {
    const info = runInfo.get(id)
    if (!info) return undefined
    const name = clampLabel(info.name, 60)
    // The run's own label ("R2: Draft the invoice", as the sidebar and the run tab show it); "Session 1" only while it has no number.
    const index = own ? runIndexes.get(id) : undefined
    return index ? { id, projectId: info.projectId, label: `${runTag(index)}: ${clampLabel(info.name, 40)}`, name, ariaLabel: `Open ${runTag(index)}: ${name}` } : { id, projectId: info.projectId, label, name }
  }
  const runLinksOf = (row: TodoRowView): TodoRunLink[] => {
    const all = row.startedRuns
    // The list is newest first; "Session N" (oldest first) is the fallback when the run has no number.
    return all
      .map((r, i) => (r.exists ? linkOf(r.id, `Session ${all.length - i}`, true) : undefined))
      .filter((l): l is TodoRunLink => !!l)
      .reverse()
  }

  // ---------- Add as one to-do (free) ----------
  const add = async (): Promise<void> => {
    if (addBusy.current || !writable) return
    const cleaned = cleanTodoText({ title: addText })
    if (!cleaned.ok) {
      setAddError(cleaned.problem)
      say(cleaned.problem)
      return
    }
    addBusy.current = true
    setAdding(true)
    setAddError(null)
    setNote(null)
    try {
      const saved = await todosApi().save({ scope, title: cleaned.title })
      useTodosStore.getState().put(scope, saved)
      setAddText('')
      say(`Added “${clampLabel(saved.title, 80)}”.`)
    } catch (err) {
      const message = cleanIpcError(err, 'The to-do could not be added.')
      setAddError(message)
      say(message)
    } finally {
      addBusy.current = false
      setAdding(false)
    }
  }

  // ---------- Break it down (spends: one call in flight, explicit press only) ----------
  const breakDown = async (goalText?: string): Promise<void> => {
    if (!writable) return
    const goal = (goalText ?? addText).trim()
    if (!goal) {
      say('Type a goal first.')
      return
    }
    // A full list cannot take anything a draft proposes: refuse before the call, so nothing is spent.
    // Read now, not from the render: a confirm may have waited while the list changed.
    if ((useTodosStore.getState().byScope[key] ?? []).length >= TODOS_MAX_PER_SCOPE) {
      const message = `This list already holds ${TODOS_MAX_PER_SCOPE} to-dos. Clear done ones or delete some before you break down a goal.`
      useTodosStore.getState().setDraftError(scope, message)
      say(message)
      return
    }
    setDraftAddError(null)
    setDraftLeaving(false)
    if (useTodosStore.getState().draftByScope[key]?.status !== 'running') say('Drafting…')
    const out = await useTodosStore.getState().breakDown(scope, goal)
    if (out.kind === 'ready') say(out.count === 0 ? 'The draft is empty.' : `Draft ready, ${out.count} to-do${out.count === 1 ? '' : 's'}.`)
    else if (out.kind === 'failed') say(out.error)
  }
  const pressBreakDown = async (): Promise<void> => {
    // The draft card never takes focus from the text field; a press on the button hands focus back to it.
    document.getElementById(addId)?.focus()
    if (askingReplace.current) return
    // A draft waiting on the user is not dropped (and paid for again) without asking.
    if (useTodosStore.getState().draftByScope[key]?.status === 'ready' && !draftLeaving) {
      askingReplace.current = true
      const ok = await confirm({
        title: 'Replace the draft?',
        body: 'Break it down asks the model again, which may cost money. The rows in “Drafted for you” and your changes to them are dropped.',
        confirmLabel: 'Replace draft',
        confirmTestId: 'todo-replace-ai-draft-confirm'
      })
      askingReplace.current = false
      if (!ok) return
    }
    void breakDown()
  }
  const cancelDraft = (): void => {
    useTodosStore.getState().cancelDraft(scope)
    say('Stopped.')
    document.getElementById(addId)?.focus()
  }

  /** The draft card fades and collapses, then leaves the store. */
  const leaveDraft = (): void => {
    const ms = tokenMs('--dur-base')
    if (ms <= 0) {
      useTodosStore.getState().discardDraft(scope)
      return
    }
    const leaving = useTodosStore.getState().draftByScope[key]
    setDraftLeaving(true)
    window.setTimeout(() => {
      // Only the draft that was leaving: a new draft asked for meanwhile is never dropped (or cancelled) by this timer.
      if (useTodosStore.getState().draftByScope[key] === leaving) useTodosStore.getState().discardDraft(scope)
      setDraftLeaving(false)
    }, ms)
  }

  const addDrafts = async (): Promise<void> => {
    if (draftAdding.current || !writable || draft?.status !== 'ready') return
    const picked = draft.items.filter((r) => r.include)
    if (picked.length === 0) return
    if (list.length + picked.length > TODOS_MAX_PER_SCOPE) {
      const room = Math.max(0, TODOS_MAX_PER_SCOPE - list.length)
      const message = `This list holds at most ${TODOS_MAX_PER_SCOPE} to-dos and has room for ${room}. Untick some, or clear done ones first. Nothing was added.`
      setDraftAddError(message)
      say(message)
      return
    }
    draftAdding.current = true
    setDraftBusy('adding')
    setDraftAddError(null)
    const added: string[] = []
    const savedIds: string[] = []
    let failed = 0
    for (const r of picked) {
      try {
        const saved = await todosApi().save({ scope, title: r.title, ...(r.detail ? { detail: r.detail } : {}), fromDraft: r.draftId })
        useTodosStore.getState().put(scope, saved)
        added.push(r.draftId)
        savedIds.push(saved.id)
      } catch (err) {
        failed++
        useTodosStore.getState().updateDraftRow(scope, r.draftId, { error: cleanIpcError(err, 'This to-do could not be added.') })
      }
    }
    draftAdding.current = false
    setDraftBusy(null)
    const n = added.length
    if (n > 0) say(`Added ${n} to-do${n === 1 ? '' : 's'}.${failed ? ` ${failed} could not be added.` : ''}`)
    else say('Nothing was added.')
    // All ticked rows saved: the card leaves (unticked rows were the user's "leave these out"). Else the failed ones stay.
    if (failed === 0) leaveDraft()
    else useTodosStore.getState().dropDraftRows(scope, added)
    if (savedIds[0]) askFocus({ kind: 'check', id: savedIds[0] })
  }

  // ---------- Team suggestions (explicit Add / Dismiss) ----------
  const leaveSuggestion = (s: TodoSuggestion, nextId: string | undefined): void => {
    const ms = tokenMs('--dur-base')
    askFocus(nextId ? { kind: 'suggestion', id: nextId } : { kind: 'add' })
    if (ms <= 0) {
      useTodosStore.getState().dropSuggestion(scope, s.id)
      return
    }
    setSugLeaving((cur) => new Set(cur).add(s.id))
    window.setTimeout(() => {
      useTodosStore.getState().dropSuggestion(scope, s.id)
      setSugLeaving((cur) => {
        const next = new Set(cur)
        next.delete(s.id)
        return next
      })
    }, ms)
  }
  const nextSuggestion = (s: TodoSuggestion): string | undefined => {
    const remaining = suggestions.filter((x) => !sugLeaving.has(x.id))
    const at = remaining.findIndex((x) => x.id === s.id)
    return (remaining[at + 1] ?? remaining[at - 1])?.id
  }
  const answerSuggestion = async (s: TodoSuggestion, how: 'accept' | 'dismiss'): Promise<void> => {
    if (sugBusy.current || sugLeaving.has(s.id)) return
    const api = window.orgai?.todoSuggestions
    if (!api) return
    sugBusy.current = true
    setSugBusyId(s.id)
    setSugErrors((cur) => {
      const { [s.id]: _gone, ...rest } = cur
      return rest
    })
    const nextId = nextSuggestion(s)
    try {
      if (how === 'accept') {
        const item = await api.accept({ scope, id: s.id })
        useTodosStore.getState().put(scope, item)
        say(`Added “${clampLabel(item.title, 80)}”.`)
      } else {
        await api.dismiss({ scope, id: s.id })
        say(`Dismissed “${clampLabel(s.title, 80)}”.`)
      }
      leaveSuggestion(s, nextId)
    } catch (err) {
      // A suggestion answered elsewhere fails quietly: main's sentence, and the card reloads.
      const message = cleanIpcError(err, how === 'accept' ? 'The suggestion could not be added.' : 'The suggestion could not be dismissed.')
      setSugErrors((cur) => ({ ...cur, [s.id]: message }))
      say(message)
      await useTodosStore.getState().loadSuggestions(scope)
      if (!(useTodosStore.getState().suggestionsByScope[key] ?? []).some((x) => x.id === s.id)) {
        setNote(message)
        askFocus(nextId ? { kind: 'suggestion', id: nextId } : { kind: 'add' })
      }
    } finally {
      sugBusy.current = false
      setSugBusyId(null)
    }
  }

  // ---------- Stored rows ----------
  const toggle = async (row: TodoRowView, done: boolean): Promise<void> => {
    if (busyIds.current.has(row.id)) return
    busyIds.current.add(row.id)
    setRowError(row.id, null)
    setNote(null)
    setActionError(null)
    // Where focus goes when this row leaves the open list: the next open row, else the previous, else the add field.
    const at = view.open.findIndex((r) => r.id === row.id)
    const neighbour = view.open[at + 1] ?? view.open[at - 1]
    try {
      const saved = await todosApi().save({ id: row.id, scope, status: done ? 'done' : 'open', expectedUpdatedAt: row.item.updatedAt })
      useTodosStore.getState().put(scope, saved)
      setArrivedId(row.id)
      say(done ? `Marked “${row.checkLabel}” done.` : `Reopened “${row.checkLabel}”.`)
      if (!done) askFocus({ kind: 'check', id: row.id })
      else if (at >= 0) askFocus(neighbour ? { kind: 'check', id: neighbour.id } : { kind: 'add' })
    } catch (err) {
      const message = cleanIpcError(err, 'The to-do could not be changed.')
      setRowError(row.id, message)
      say(message)
      void useTodosStore.getState().load(scope)
    } finally {
      busyIds.current.delete(row.id)
    }
  }

  const saveEdit = async (row: TodoRowView, edits: TodoEdits): Promise<string | null> => {
    try {
      const expectedUpdatedAt = editing?.id === row.id ? editing.at : row.item.updatedAt
      const saved = await todosApi().save({ id: row.id, scope, ...edits, expectedUpdatedAt })
      useTodosStore.getState().put(scope, saved)
      setEditing(null)
      setNote(null)
      say(`Saved “${clampLabel(saved.title, 80)}”.`)
      askFocus({ kind: 'edit', id: row.id })
      return null
    } catch (err) {
      const message = cleanIpcError(err, 'The to-do could not be saved.')
      say(message)
      return message
    }
  }

  const remove = async (row: TodoRowView): Promise<void> => {
    const ok = await confirm({
      title: 'Delete this to-do?',
      body: `“${row.checkLabel}” is removed from the list. This cannot be undone.`,
      confirmLabel: 'Delete to-do',
      danger: true,
      confirmTestId: 'todo-delete-confirm'
    })
    if (!ok) return
    const group = row.item.status === 'done' ? view.done : view.open
    const at = group.findIndex((r) => r.id === row.id)
    const neighbour = group[at + 1] ?? group[at - 1]
    setRowError(row.id, null)
    try {
      await todosApi().remove({ scope, id: row.id })
      useTodosStore.getState().drop(scope, [row.id])
      setNote(null)
      say(`Deleted “${row.checkLabel}”.`)
      askFocus(neighbour ? { kind: 'check', id: neighbour.id } : { kind: 'add' })
    } catch (err) {
      const message = cleanIpcError(err, 'The to-do could not be deleted.')
      setRowError(row.id, message)
      say(message)
      void useTodosStore.getState().load(scope)
    }
  }

  const clearDone = async (): Promise<void> => {
    const n = view.doneCount
    if (n === 0 || !writable) return
    const ok = await confirm({
      title: 'Clear done to-dos?',
      body: `Remove ${n} done to-do${n === 1 ? '' : 's'} from this list? This cannot be undone.`,
      confirmLabel: 'Clear done',
      danger: true,
      confirmTestId: 'todo-clear-done-confirm'
    })
    if (!ok) return
    setActionError(null)
    try {
      const removed = await todosApi().clearDone(scope)
      await useTodosStore.getState().load(scope)
      setNote(null)
      say(`Removed ${removed} done to-do${removed === 1 ? '' : 's'}.`)
      askFocus({ kind: 'add' })
    } catch (err) {
      const message = cleanIpcError(err, 'The done to-dos could not be cleared.')
      setActionError(message)
      say(message)
    }
  }

  const start = async (row: TodoRowView): Promise<void> => {
    setRowError(row.id, null)
    setActionError(null)
    try {
      await startSessionFromTodo(row.item, confirm)
    } catch (err) {
      const message = cleanIpcError(err, 'The session could not be prepared.')
      setRowError(row.id, message)
      say(message)
    }
  }

  const rowProps = (row: TodoRowView): Parameters<typeof TodoRow>[0] => {
    const runLinks = runLinksOf(row)
    const done = row.item.status === 'done'
    return {
      row,
      who: todoWho(row.item, tagOf),
      state: done ? finishedText(row.item.doneAt, now) : runLinks.length > 0 ? 'conversation open' : undefined,
      writable,
      editing: editing?.id === row.id,
      arrived: arrivedId === row.id,
      error: rowErrors[row.id],
      sourceLink: row.sourceRunId ? linkOf(row.sourceRunId, 'Open conversation') : undefined,
      runLinks,
      onToggle: (r, next) => toggle(r, next),
      onEdit: (r) => {
        setNote(null)
        setRowError(r.id, null)
        setEditing({ id: r.id, at: r.item.updatedAt })
      },
      onDelete: (r) => void remove(r),
      onStart: (r) => void start(r),
      onOpenRun: (link) => void useAppStore.getState().focusRun(link.projectId, link.id),
      onSave: saveEdit,
      onCancelEdit: (r) => {
        setEditing(null)
        askFocus({ kind: 'edit', id: r.id })
      }
    }
  }

  // One press per key-down on every button of the page: a held Enter or Space never adds, drafts or dismisses twice.
  const guardHeldKeys = (e: KeyboardEvent<HTMLDivElement>): void => {
    const t = e.target as HTMLElement
    if (isHeldActivation(e) && (t.tagName === 'BUTTON' || (t instanceof HTMLInputElement && t.type === 'checkbox'))) e.preventDefault()
  }

  const summary = todoSummary({ total, open: view.openCount, doneWeek: doneThisWeek(list, now), suggested: suggestions.length })
  const readyDraft = draft?.status === 'ready' ? draft : null
  const visibleSuggestions = suggestions

  return (
    <div className="todos-board" data-testid="todos-view" aria-busy={loading && !items} ref={rootRef} onKeyDownCapture={guardHeldKeys}>
      <Page>
        <PageContext
          summary={
            items ? (
              <span data-testid="todos-counts">
                {summary.map((p, i) => (
                  <span key={p.text}>
                    {i > 0 && ' · '}
                    {p.strong ? <b>{p.text}</b> : p.text}
                  </span>
                ))}
              </span>
            ) : undefined
          }
          actions={
            <Button variant="ghost" inert={!writable || view.doneCount === 0} onClick={() => void clearDone()} testId="todo-clear-done">
              Clear done
            </Button>
          }
        />
        {unavailable && (
          <Banner
            tone="danger"
            testId="todos-error"
            actions={
              <Button size="sm" onClick={() => void useTodosStore.getState().load(scope)}>
                Try again
              </Button>
            }
          >
            {unavailable}
          </Banner>
        )}
        {actionError && (
          <p className="field-error" data-testid="todos-action-error">
            {actionError}
          </p>
        )}
        <Grid>
          <GridCell span={8}>
            <div className="ui-stack todos-col">
              <TodoAskBox
                id={addId}
                value={addText}
                onChange={(v) => {
                  setAddText(v)
                  if (addError) setAddError(null)
                  if (draftError) useTodosStore.getState().clearDraftError(scope)
                }}
                onAdd={() => void add()}
                onBreakDown={() => void pressBreakDown()}
                onCancel={cancelDraft}
                adding={adding}
                drafting={draft?.status === 'running'}
                disabled={!!unavailable && !items}
                writable={writable}
                error={addError}
                breakDownError={draftError ?? null}
              />
              {note && (
                <p className="todos-quiet" data-testid="todos-note">
                  {note}
                </p>
              )}
              {readyDraft && (
                <div className="motion-collapse todos-collapse" data-collapsed={draftLeaving ? 'true' : 'false'} inert={draftLeaving || undefined}>
                  <div>
                    <TodoDraftCard
                      items={readyDraft.items}
                      notes={readyDraft.notes}
                      costUsd={readyDraft.costUsd}
                      animate={now - readyDraft.arrivedAt < 1500}
                      busy={draftBusy}
                      writable={writable}
                      error={draftAddError}
                      onInclude={(id, include) => useTodosStore.getState().updateDraftRow(scope, id, { include, error: undefined })}
                      onEdit={(id, edits) =>
                        useTodosStore.getState().updateDraftRow(scope, id, {
                          ...(edits.title !== undefined ? { title: edits.title } : {}),
                          ...(edits.detail !== undefined ? { detail: edits.detail ?? undefined } : {}),
                          error: undefined
                        })
                      }
                      onAdd={() => void addDrafts()}
                      onDraftAgain={() => {
                        document.getElementById(addId)?.focus()
                        void breakDown(readyDraft.goal)
                      }}
                      onDiscard={() => {
                        say('Draft discarded.')
                        setDraftAddError(null)
                        askFocus({ kind: 'add' })
                        leaveDraft()
                      }}
                    />
                  </div>
                </div>
              )}
              {!items && !unavailable ? (
                <p className="todos-quiet" data-testid="todos-loading">
                  Loading to-dos…
                </p>
              ) : items && total === 0 ? (
                <p className="todos-quiet" data-testid="todos-empty">
                  {TODO_EMPTY_TEXT}
                </p>
              ) : items ? (
                <>
                  <Card title="Open" count={view.openCount} testId="todos-open-card">
                    {view.openCount > 0 ? (
                      <ul className="ui-list todos-items" aria-label="Open to-dos" data-testid="todo-list-open">
                        {view.open.map((row) => (
                          <TodoRow key={row.id} {...rowProps(row)} />
                        ))}
                      </ul>
                    ) : (
                      <p className="todos-quiet">Nothing open.</p>
                    )}
                  </Card>
                  {view.doneCount > 0 && (
                    <Card title="Done" count={view.doneCount} testId="todos-done-card">
                      <ul className="ui-list todos-items" aria-label="Done to-dos" data-testid="todo-list-done">
                        {view.done.map((row) => (
                          <TodoRow key={row.id} {...rowProps(row)} />
                        ))}
                      </ul>
                    </Card>
                  )}
                </>
              ) : null}
            </div>
          </GridCell>
          <GridCell span={4}>
            <div className="ui-stack todos-col">
              {visibleSuggestions.length > 0 && (
                <TodoSuggestionsCard
                  suggestions={visibleSuggestions}
                  leaving={sugLeaving}
                  busyId={sugBusyId}
                  errors={sugErrors}
                  writable={writable}
                  tagOf={tagOf}
                  now={now}
                  onAccept={(s) => void answerSuggestion(s, 'accept')}
                  onDismiss={(s) => void answerSuggestion(s, 'dismiss')}
                />
              )}
              <Card title="Ask in a conversation" testId="todos-ask-chat">
                <p className="todos-p">Say “add that to my to-dos” in Chat or in a run and it lands here, marked with who added it.</p>
                <div className="ui-line">
                  <Button size="sm" onClick={() => void useAppStore.getState().openAssistant('quick', { fresh: true })} testId="todos-open-chat">
                    Open Chat
                  </Button>
                </div>
              </Card>
            </div>
          </GridCell>
        </Grid>
      </Page>
      {confirmDialog}
      <p className="sr-only" role="status" aria-live="polite" data-testid="todos-status">
        {live}
      </p>
    </div>
  )
}
