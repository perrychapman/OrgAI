import type { ReactElement } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { TodoItem } from '@shared/types'
import { useAppStore } from '../../store/useAppStore'
import { initTodos, useTodosStore } from '../../store/todosStore'
import { openTodoRows, type TodoRow } from '../../lib/todayModel'
import { startSessionFromTodo } from '../../lib/todoStart'
import { cleanIpcError } from '../../lib/ipcError'
import { buttonClass } from '../ui/Button'
import { useConfirm } from '../ui/ConfirmDialog'
import { MoreLink } from './AttentionSection'
import { listCap } from './dashCaps'
import { DashSection, sectionHeadingId, useDashboard } from './DashboardContext'
import { focusLaterUnlessMoved } from '../../lib/laterFocus'
import { afterFirstPaint } from './projectQueue'

/**
 * To-dos (section id `todos`, app redesign pages/Main.md "Lists"): the open to-dos of Chat and every project, newest
 * update first. Each row is a Done checkbox, the title, the list it belongs to (and who added it) and Start. Start opens
 * New run (or a new Chat) with the to-do's text and asks before replacing unsent text; it never starts a run by itself.
 * The checkbox marks the to-do done through the same save the To-dos page uses. Not drawn without an open to-do. Reads
 * only lists that were loaded, three at a time after first paint; a list that fails to load stays unknown.
 */

const LOAD_AT_ONCE = 3

/** Loads the Chat list and each project's list, three at a time, after first paint. A failed list stays unknown. */
function useTodayTodos(projectIds: readonly string[]): void {
  const key = projectIds.join('\u0000')
  useEffect(() => {
    initTodos()
    const scopes = [{ kind: 'chat' as const }, ...projectIds.map((projectId) => ({ kind: 'project' as const, projectId }))]
    let live = true
    let next = 0
    const worker = async (): Promise<void> => {
      while (live && next < scopes.length) {
        const scope = scopes[next++]
        try {
          await useTodosStore.getState().load(scope)
        } catch {
          // Skipped silently.
        }
      }
    }
    const cancel = afterFirstPaint(() => {
      for (let i = 0; i < LOAD_AT_ONCE; i++) void worker()
    })
    return () => {
      live = false
      cancel()
    }
    // projectIds is rebuilt each render; its joined key is the identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}

/** Marks a to-do done (or open again) through todos:save, refusing a stale item; the store takes the saved copy. */
export async function setTodoDone(item: TodoItem, done: boolean): Promise<TodoItem> {
  const api = window.orgai?.todos
  if (!api?.save) throw new Error('To-dos are not available in this build.')
  const saved = await api.save({ id: item.id, scope: item.scope, status: done ? 'done' : 'open', expectedUpdatedAt: item.updatedAt })
  useTodosStore.getState().put(item.scope, saved)
  return saved
}

/** After a to-do row leaves: focus the checkbox now at its place, else the card heading (never the page body). */
export function focusAfterDone(listSelector: string, checkboxTestId: string, index: number, headingId: string): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const boxes = [...document.querySelectorAll<HTMLElement>(`${listSelector} [data-testid=${checkboxTestId}]`)]
      // Only when focus was lost with the row (the body, or a node no longer in the page): never pull it from where the person went.
      const active = document.activeElement
      if (active && active !== document.body && active !== document.documentElement && active.isConnected) return
      const target = boxes[Math.min(index, boxes.length - 1)] ?? document.getElementById(headingId) ?? document.querySelector<HTMLElement>('main h1')
      if (target && !target.hasAttribute('tabindex') && !target.matches('input, button, a')) target.tabIndex = -1
      target?.focus({ preventScroll: true })
    })
  )
}

/** The meta line of a to-do row: the list it is on, and who added it when an assistant did. */
export function todoMeta(row: Pick<TodoRow, 'list' | 'agentAdded'>): string {
  return row.agentAdded ? `${row.list} · Added by an assistant` : row.list
}

export function TodosSection(): ReactElement | null {
  const { caps, announce } = useDashboard()
  const projects = useAppStore((s) => s.projects)
  const byScope = useTodosStore((s) => s.byScope)
  const { confirm, dialog } = useConfirm()
  const [more, setMore] = useState(false)
  const [saving, setSaving] = useState<string | null>(null)
  const moreRef = useRef<HTMLButtonElement | null>(null)
  const rootRef = useRef<HTMLElement | null>(null)

  const projectIds = useMemo(() => projects.map((p) => p.id), [projects])
  useTodayTodos(projectIds)

  const todoRows = useMemo(() => openTodoRows(byScope, projects), [byScope, projects])
  const cap = listCap(caps, 'todos')
  const shown = more ? todoRows : todoRows.slice(0, cap)
  const hidden = todoRows.length - cap

  const startSession = async (row: TodoRow): Promise<void> => {
    const ok = await startSessionFromTodo(row.item, confirm)
    if (!ok) {
      // A declined confirm leaves focus where it was: put it back on this row's button.
      focusLaterUnlessMoved(() => rootRef.current?.querySelector<HTMLElement>(`[data-testid="dash-today-todo"][data-id="${CSS.escape(row.item.id)}"] [data-testid="dash-today-start"]`))
    }
  }
  const done = async (row: TodoRow, index: number): Promise<void> => {
    if (saving) return
    setSaving(row.item.id)
    try {
      await setTodoDone(row.item, true)
      announce(`Done: ${row.item.title.slice(0, 80)}.`)
      focusAfterDone('[data-testid=dash-todos]', 'dash-today-done', index, sectionHeadingId('todos'))
    } catch (err) {
      announce(cleanIpcError(err, 'The to-do could not be saved.'))
    } finally {
      setSaving(null)
    }
  }

  return (
    <>
      <DashSection
        id="todos"
        testId="dash-todos"
        list
        empty={todoRows.length === 0}
        count={todoRows.length}
        sectionRef={rootRef}
      >
        <ul className="ui-list hp-rows" data-testid="dash-today-todos">
          {shown.map((r, i) => (
            <li key={r.item.id} className="ui-row hp-li-row" data-testid="dash-today-todo" data-id={r.item.id}>
              <input
                type="checkbox"
                className="hp-check"
                checked={false}
                aria-disabled={saving === r.item.id || undefined}
                aria-label={`Done: ${r.item.title}`}
                data-testid="dash-today-done"
                onChange={() => void done(r, i)}
              />
              <span className="ui-row-main">
                <span className="ui-row-title" title={r.item.title}>
                  {r.item.title}
                </span>
                <span className="ui-row-meta">{todoMeta(r)}</span>
              </span>
              <span className="ui-row-end">
                <button type="button" className={buttonClass('secondary', 'sm')} data-testid="dash-today-start" aria-label={`Start session for ${r.item.title}`} onClick={() => void startSession(r)}>
                  Start
                </button>
              </span>
            </li>
          ))}
        </ul>
        {hidden > 0 || more ? (
          <MoreLink
            buttonRef={moreRef}
            expanded={more}
            hidden={Math.max(0, hidden)}
            testId="dash-today-more"
            onToggle={() => {
              const collapsing = more
              setMore(!more)
              if (collapsing) focusLaterUnlessMoved(() => moreRef.current)
            }}
          />
        ) : null}
      </DashSection>
      {dialog}
    </>
  )
}
