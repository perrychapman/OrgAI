import type { ReactElement } from 'react'
import { useId, useState } from 'react'
import { useViewMotion } from '../../lib/useViewMotion'
import { ChevronRight, Pencil, Play, Trash2 } from 'lucide-react'
import type { TodoRowView } from '@shared/view/todos'
import { Button } from '../ui/Button'
import { Checkbox } from '../ui/Checkbox'
import { Icon } from '../ui/Icon'
import { IconButton } from '../ui/IconButton'
import TodoEditForm, { type TodoEdits } from './TodoEditForm'
import type { TodoWho } from './todoBoard'

export interface TodoRunLink {
  id: string
  projectId: string
  /** The run's own label ("R2: Draft the invoice"), or "Session 2" (order started, oldest first) while it has no number. */
  label: string
  /** The run's own name, for the accessible name and the tooltip. */
  name: string
  /** Accessible name when `label` already carries the run's own label. */
  ariaLabel?: string
}

/**
 * One stored to-do on the board (`.ui-row`): the checkbox with the title, the meta line (who added it, then the state:
 * "conversation open" or "finished yesterday", and the run it came from as a link), the Details / Saved context
 * disclosure, the runs started from it, and a right cluster (Open conversation or Start session, Edit, Delete).
 * Everything an agent wrote (title, detail, role name) is drawn as plain text nodes: no Markdown, no links made from the
 * text, no HTML. The edit form replaces the row's text while it is open.
 */
export default function TodoRow({
  row,
  who,
  state,
  writable,
  editing,
  arrived,
  error,
  sourceLink,
  runLinks,
  onToggle,
  onEdit,
  onDelete,
  onStart,
  onOpenRun,
  onSave,
  onCancelEdit
}: {
  row: TodoRowView
  who: TodoWho
  /** The second part of the meta: "conversation open", "finished yesterday". */
  state?: string
  writable: boolean
  editing: boolean
  /** The row just moved here by the user's tick: it rises in once (motion-enter). */
  arrived?: boolean
  /** The last refusal of an action on this row (not of an edit: the form shows its own). */
  error?: string
  /** The run the item came from, while it exists. */
  sourceLink?: TodoRunLink
  /** Runs started from this item that still exist, oldest first. */
  runLinks: TodoRunLink[]
  onToggle: (row: TodoRowView, done: boolean) => Promise<void> | void
  onEdit: (row: TodoRowView) => void
  onDelete: (row: TodoRowView) => void
  onStart: (row: TodoRowView) => void
  onOpenRun: (link: TodoRunLink) => void
  onSave: (row: TodoRowView, edits: TodoEdits) => Promise<string | null>
  onCancelEdit: (row: TodoRowView) => void
}): ReactElement {
  const [showDetail, setShowDetail] = useState(false)
  const viewMotion = useViewMotion(editing ? 'edit' : showDetail ? 'detail' : 'summary')
  const detailId = useId()
  const done = row.item.status === 'done'
  // The box shows the user's choice at once (no snap back while main answers); main's answer or a refusal clears it.
  const [pending, setPending] = useState<boolean | null>(null)
  const toggle = (next: boolean): void => {
    setPending(next)
    void Promise.resolve(onToggle(row, next)).finally(() => setPending(null))
  }
  const agentText = row.item.createdBy === 'agent'
  const detailWord = agentText ? 'Saved context' : 'Details'
  // "Open conversation" opens the newest run started from the item; Start session stays beside it as an icon.
  const newest = runLinks[runLinks.length - 1]
  const startTitle = 'Fills the message box with this to-do. Nothing starts until you send it.'
  return (
    <li data-view-motion={viewMotion} className={`ui-row todos-item${arrived && !viewMotion ? ' motion-enter' : ''}`} data-testid="todo-row" data-todo-id={row.id} data-status={row.item.status}>
      {editing ? (
        <TodoEditForm title={row.item.title} detail={row.item.detail} onSave={(edits) => onSave(row, edits)} onCancel={() => onCancelEdit(row)} />
      ) : (
        <>
          <div className="ui-row-main todos-item-main">
            <Checkbox
              checked={pending ?? done}
              onChange={toggle}
              label={
                <span className="ui-row-title todos-item-title" data-testid="todo-title">
                  {row.title}
                </span>
              }
              disabled={!writable}
              testId="todo-check"
            />
            <p className="ui-row-meta todos-item-meta">
              <span data-testid="todo-source">
                {who.spokenPrefix && <span className="sr-only">{who.spokenPrefix}</span>}
                {who.text}
              </span>
              {who.fromTag &&
                (sourceLink ? (
                  <>
                    {' · '}
                    <Button variant="link" size="sm" className="todos-meta-link" testId="todo-source-link" ariaLabel={`Open conversation: ${row.checkLabel}`} title={sourceLink.name} onClick={() => onOpenRun(sourceLink)}>
                      {`from ${who.fromTag}`}
                    </Button>
                  </>
                ) : (
                  ` · from ${who.fromTag}`
                ))}
              {state && ` · ${state}`}
            </p>
            {row.detail && (
              <div className="todos-item-detail">
                <button
                  type="button"
                  className="todos-disclosure"
                  data-testid="todo-detail-toggle"
                  aria-label={`${detailWord}: ${row.checkLabel}`}
                  aria-expanded={showDetail}
                  aria-controls={showDetail ? detailId : undefined}
                  onClick={() => setShowDetail((v) => !v)}
                >
                  <span className="motion-chevron" data-open={showDetail ? 'true' : 'false'}>
                    <Icon icon={ChevronRight} size="sm" />
                  </span>
                  {detailWord}
                </button>
                {showDetail && (
                  <p className="todos-item-detail-text" id={detailId} data-testid="todo-detail">
                    {row.detail}
                  </p>
                )}
              </div>
            )}
            {runLinks.length > 0 && (
              <p className="ui-row-meta todos-item-meta" data-testid="todo-runs">
                Started from this:{' '}
                {runLinks.map((link, i) => (
                  <span key={link.id}>
                    {i > 0 && ', '}
                    <Button variant="link" size="sm" className="todos-meta-link" testId="todo-run-link" title={link.name} ariaLabel={link.ariaLabel ?? `Open ${link.label}: ${link.name}`} onClick={() => onOpenRun(link)}>
                      {link.label}
                    </Button>
                  </span>
                ))}
              </p>
            )}
            {error && (
              <p className="field-error" data-testid="todo-row-error">
                {error}
              </p>
            )}
          </div>
          <span className="ui-row-end todos-item-end">
            {row.canStart && newest && (
              <Button size="sm" ariaLabel={`Open conversation for ${row.checkLabel}`} title={newest.name} onClick={() => onOpenRun(newest)} testId="todo-open-conversation">
                Open conversation
              </Button>
            )}
            {row.canStart &&
              (newest ? (
                <IconButton icon={Play} label={`Start session for ${row.checkLabel}`} size="sm" onClick={() => onStart(row)} testId="todo-start" />
              ) : (
                <Button size="sm" icon={Play} ariaLabel={`Start session for ${row.checkLabel}`} title={startTitle} onClick={() => onStart(row)} testId="todo-start">
                  Start session
                </Button>
              ))}
            <IconButton icon={Pencil} label={`Edit ${row.checkLabel}`} size="sm" inert={!writable} onClick={() => onEdit(row)} testId="todo-edit" />
            <IconButton icon={Trash2} label={`Delete ${row.checkLabel}`} size="sm" inert={!writable} onClick={() => onDelete(row)} testId="todo-delete" />
          </span>
        </>
      )}
    </li>
  )
}
