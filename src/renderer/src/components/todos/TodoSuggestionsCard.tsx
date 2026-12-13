import type { ReactElement } from 'react'
import type { TodoSuggestion } from '@shared/types'
import { clampLabel } from '@shared/view/clampLabel'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { suggestionMeta } from './todoBoard'

/**
 * "Suggested by the team" (pages/Todos.md section 3): to-dos an agent proposed during a run (todo_list `propose`). Nothing
 * here is on the list. Add writes it (main's `todoSuggestions.accept`), Dismiss drops it; each is one explicit press.
 * Title, detail and role name are agent text, drawn as plain text nodes. A row the user just answered collapses away
 * (`leaving`, motion-collapse); a refusal stays on its row in main's words.
 */
export default function TodoSuggestionsCard({
  suggestions,
  leaving,
  busyId,
  errors,
  writable,
  tagOf,
  now,
  onAccept,
  onDismiss
}: {
  suggestions: TodoSuggestion[]
  /** Ids the user just accepted or dismissed: drawn collapsing, inert, until they go. */
  leaving: ReadonlySet<string>
  busyId: string | null
  errors: Record<string, string>
  writable: boolean
  tagOf: (runId: string) => string | undefined
  now: number
  onAccept: (s: TodoSuggestion) => void
  onDismiss: (s: TodoSuggestion) => void
}): ReactElement {
  const shown = suggestions.filter((s) => !leaving.has(s.id)).length
  return (
    <Card title="Suggested by the team" count={shown} testId="todo-suggestions">
      <ul className="ui-list todos-items" aria-label="Suggested to-dos">
        {suggestions.map((s) => {
          const gone = leaving.has(s.id)
          const name = clampLabel(s.title, 80)
          return (
            <li key={s.id} className="todos-collapse motion-collapse" data-collapsed={gone ? 'true' : 'false'} inert={gone || undefined} aria-hidden={gone || undefined}>
              <div className="ui-row todos-item" data-testid="todo-suggestion" data-suggestion-id={s.id}>
                <div className="ui-row-main todos-item-main">
                  <span className="ui-row-title" title={s.title} data-testid="todo-suggestion-title">
                    {s.title}
                  </span>
                  <span className="ui-row-meta" data-testid="todo-suggestion-meta">
                    {suggestionMeta(s, tagOf, now)}
                  </span>
                  {s.detail && <span className="ui-row-meta todos-suggestion-detail">{s.detail}</span>}
                  {errors[s.id] && (
                    <p className="field-error" data-testid="todo-suggestion-error">
                      {errors[s.id]}
                    </p>
                  )}
                </div>
                <span className="ui-row-end">
                  <Button size="sm" ariaLabel={`Add ${name}`} loading={busyId === s.id} inert={!writable || (busyId !== null && busyId !== s.id)} onClick={() => onAccept(s)} testId="todo-suggestion-add">
                    Add
                  </Button>
                  <Button variant="ghost" size="sm" ariaLabel={`Dismiss ${name}`} inert={busyId !== null} onClick={() => onDismiss(s)} testId="todo-suggestion-dismiss">
                    Dismiss
                  </Button>
                </span>
              </div>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
