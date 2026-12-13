import type { CSSProperties, ReactElement } from 'react'
import { useState } from 'react'
import { clampLabel } from '@shared/view/clampLabel'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Checkbox } from '../ui/Checkbox'
import type { TodoDraftRow } from '../../store/todosStore'
import TodoEditForm, { type TodoEdits } from './TodoEditForm'
import { addCountLabel, draftCostText } from './todoBoard'

/**
 * "Drafted for you" (pages/Todos.md section 3): what "Break it down" proposed. Nothing here is on the list: a tick means
 * "include in Add", Edit changes the text before it is added, and only "Add N to-dos" writes (the view saves each ticked
 * row through `todos.save({ fromDraft })`). Titles and reasons are model text, drawn as plain text nodes. The cost is
 * main's figure, "Not priced" when it has none. Rows arrive together, staggered (motion-enter, `--i` capped in CSS).
 */
export default function TodoDraftCard({
  items,
  notes,
  costUsd,
  animate,
  busy,
  writable,
  error,
  onInclude,
  onEdit,
  onAdd,
  onDraftAgain,
  onDiscard
}: {
  items: TodoDraftRow[]
  notes: string[]
  costUsd: number | null
  /** Rows rise in (they just arrived); false when the card is drawn again later (no replay). */
  animate: boolean
  /** Adding or drafting again is under way: the foot's buttons wait. */
  busy: 'adding' | 'drafting' | null
  writable: boolean
  /** A refusal of the whole Add (the list would pass its cap): main-style sentence, nothing was added. */
  error?: string | null
  onInclude: (draftId: string, include: boolean) => void
  onEdit: (draftId: string, edits: TodoEdits) => void
  onAdd: () => void
  onDraftAgain: () => void
  onDiscard: () => void
}): ReactElement {
  const [editing, setEditing] = useState<string | null>(null)
  const ticked = items.filter((r) => r.include).length
  const foot = (
    <div className="ui-line">
      <Button variant="primary" loading={busy === 'adding'} inert={ticked === 0 || !writable || busy !== null} onClick={onAdd} testId="todo-draft-add">
        {addCountLabel(ticked)}
      </Button>
      <Button inert={busy !== null} onClick={onDraftAgain} title="Asks the model again. It may cost money." testId="todo-draft-again">
        Draft again
      </Button>
      <Button variant="ghost" inert={busy === 'adding'} onClick={onDiscard} testId="todo-draft-discard">
        Discard
      </Button>
    </div>
  )
  return (
    <Card
      title="Drafted for you"
      count={items.length}
      testId="todo-draft"
      action={
        <span className="todos-draft-cost" data-testid="todo-draft-cost">
          {`by the assistant · ${draftCostText(costUsd)}`}
        </span>
      }
      footer={foot}
    >
      {error && (
        <p className="field-error" role="alert" data-testid="todo-draft-error">
          {error}
        </p>
      )}
      {items.length === 0 ? (
        <p className="todos-quiet" data-testid="todo-draft-empty">
          The assistant found nothing new to add. Try other words, or add it as one to-do.
        </p>
      ) : (
        <ul className="ui-list todos-items" aria-label="Drafted to-dos" data-testid="todo-draft-list">
          {items.map((r, i) => (
            <li
              key={r.draftId}
              className={`ui-row todos-item${animate ? ' motion-enter' : ''}`}
              style={animate ? ({ '--i': Math.min(i, 5) } as CSSProperties) : undefined}
              data-testid="todo-draft-row"
              data-draft-id={r.draftId}
            >
              {editing === r.draftId ? (
                <TodoEditForm
                  title={r.title}
                  detail={r.detail}
                  onSave={async (edits) => {
                    onEdit(r.draftId, edits)
                    setEditing(null)
                    return null
                  }}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <>
                  <div className="ui-row-main todos-item-main">
                    <Checkbox
                      checked={r.include}
                      onChange={(next) => onInclude(r.draftId, next)}
                      label={
                        <>
                          <span className="sr-only">Add </span>
                          <span className="ui-row-title todos-item-title" data-testid="todo-draft-title">
                            {r.title}
                          </span>
                        </>
                      }
                      disabled={busy === 'adding'}
                      testId="todo-draft-check"
                    />
                    {r.why && (
                      <p className="ui-row-meta todos-item-meta" data-testid="todo-draft-why">
                        {r.why}
                      </p>
                    )}
                    {r.detail && <p className="ui-row-meta todos-item-meta">{`Details: ${r.detail}`}</p>}
                    {r.error && (
                      <p className="field-error" data-testid="todo-draft-row-error">
                        {r.error}
                      </p>
                    )}
                  </div>
                  <span className="ui-row-end">
                    <Button variant="ghost" size="sm" ariaLabel={`Edit ${clampLabel(r.title, 80)}`} inert={busy === 'adding'} onClick={() => setEditing(r.draftId)} testId="todo-draft-edit">
                      Edit
                    </Button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {notes.length > 0 && (
        <ul className="todos-notes" data-testid="todo-draft-notes">
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      )}
    </Card>
  )
}
