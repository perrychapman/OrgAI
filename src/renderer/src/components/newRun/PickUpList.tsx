import type { ReactElement } from 'react'
import { useMemo } from 'react'
import type { Project } from '@shared/types'
import { todoScopeKey } from '@shared/todos'
import { todoScopeFor } from '@shared/view/todos'
import { useAppStore, useProjectSummaries } from '../../store/useAppStore'
import { useTodosStore } from '../../store/todosStore'
import { startSessionFromTodo } from '../../lib/todoStart'
import { displayRunName } from '../../lib/orgChange'
import { relativeTime } from '../../lib/runChains'
import { useConfirm } from '../ui/ConfirmDialog'
import { Card } from '../ui/Card'
import { Row } from '../ui/Row'
import { Button } from '../ui/Button'
import { pickUpRuns } from './newRunData'

const TODO_LIMIT = 2

/**
 * "Or pick up from": the project's earlier work runs (Open shows the run) and its open to-dos (Start session fills this
 * page's message box; nothing is sent). Built only from records the renderer already holds; nothing shows when there are
 * none. Run titles and to-do titles are plain text.
 */
export function PickUpList({ project }: { project: Project }): ReactElement | null {
  const summaries = useProjectSummaries()
  const openRun = useAppStore((s) => s.openRun)
  const scope = todoScopeFor(project.id)
  const key = scope ? todoScopeKey(scope) : ''
  const todos = useTodosStore((s) => (key ? s.byScope[key] : undefined))
  const { confirm, dialog } = useConfirm()
  const runs = useMemo(() => pickUpRuns(summaries, 3), [summaries])
  const open = useMemo(() => (todos ?? []).filter((t) => t.status !== 'done').slice(0, TODO_LIMIT), [todos])
  if (runs.length === 0 && open.length === 0) return null
  return (
    <Card title="Or pick up from" count={runs.length + open.length} testId="new-run-pickup">
      <div className="ui-list">
        {runs.map((r) => {
          const name = displayRunName(r.summary)
          return (
            <Row
              key={r.id}
              title={name}
              meta={`Earlier run · ${relativeTime(r.at)}`}
              end={
                <Button size="sm" testId="new-run-pickup-run" ariaLabel={`Open ${name}`} onClick={() => void openRun(r.id)}>
                  Open
                </Button>
              }
            />
          )
        })}
        {open.map((t) => (
          <Row
            key={t.id}
            title={t.title}
            meta="To-do · fills the message box, nothing is sent"
            end={
              <Button size="sm" testId="new-run-pickup-todo" ariaLabel={`Start session from ${t.title}`} onClick={() => void startSessionFromTodo(t, confirm)}>
                Start session
              </Button>
            }
          />
        ))}
      </div>
      {dialog}
    </Card>
  )
}
