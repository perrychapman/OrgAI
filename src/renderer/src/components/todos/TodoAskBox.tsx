import type { KeyboardEvent, ReactElement } from 'react'
import { useId } from 'react'
import { VoiceInput } from '../voice/VoiceInput'
import { Plus, Sparkles } from 'lucide-react'
import { Button } from '../ui/Button'
import { isBreakDownKey } from './todoBoard'

/**
 * The To-dos ask box (`.ui-composer` look, pages/Todos.md section 3): one field for a to-do or a goal. Enter adds the text
 * as one to-do (free); Shift+Enter is a new line; "Break it down" (or Ctrl+Enter, one draft per key press) asks the model
 * for several and spends. The hint says so before the press. While a draft runs, Break it down is busy and Cancel stops
 * it. The add error shows above the hint (the cost line never goes) and keeps the text. Results are spoken by the page's
 * one live region, so the error lines here are not alerts.
 */
export default function TodoAskBox({
  id,
  value,
  onChange,
  onAdd,
  onBreakDown,
  onCancel,
  adding,
  drafting,
  disabled,
  writable,
  error,
  breakDownError
}: {
  id: string
  value: string
  onChange: (next: string) => void
  onAdd: () => void
  onBreakDown: () => void
  onCancel: () => void
  adding: boolean
  drafting: boolean
  /** The list is unavailable and not loaded: the field is off. */
  disabled: boolean
  writable: boolean
  error: string | null
  /** Main's sentence for a refused or failed draft. */
  breakDownError: string | null
}): ReactElement {
  const hintId = useId()
  const errorId = useId()
  const reasonId = useId()
  const draftErrorId = useId()
  const empty = value.trim().length === 0
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault()
      if (isBreakDownKey({ key: e.key, repeat: e.repeat, ctrlKey: e.ctrlKey, metaKey: e.metaKey })) onBreakDown()
      return
    }
    if (e.shiftKey) return
    e.preventDefault()
    // A held Enter adds once.
    if (!e.repeat) onAdd()
  }
  const describedBy = [error ? errorId : '', hintId, breakDownError ? draftErrorId : ''].filter(Boolean).join(' ')
  return (
    <div className="todos-ask">
      <div className="ui-composer todos-ask-box">
        <textarea
          id={id}
          data-testid="todo-add-input"
          aria-label="To-do or goal"
          rows={2}
          value={value}
          placeholder="Add a to-do, or describe a goal and let the assistant break it down"
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy || undefined}
          aria-keyshortcuts="Control+Enter"
          spellCheck
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {error && (
          <p className="field-error todos-ask-error" id={errorId} data-testid="todo-add-error">
            {error}
          </p>
        )}
        <div className="ui-line">
          <p className="ui-hint todos-ask-hint" id={hintId} data-testid="todo-add-hint">
            Break it down asks the model and may cost money. Nothing is added until you accept the draft.
          </p>
          <span className="todos-ask-actions">
            <VoiceInput value={value} onChange={onChange} disabled={disabled || adding || drafting || !writable} />
            <Button icon={Plus} inert={disabled || adding || !writable} onClick={onAdd} testId="todo-add">
              Add as one to-do
            </Button>
            {drafting ? (
              <>
                <Button variant="primary" icon={Sparkles} loading testId="todo-breakdown">
                  Break it down
                </Button>
                <Button variant="ghost" onClick={onCancel} testId="todo-breakdown-cancel">
                  Cancel
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                icon={Sparkles}
                inert={disabled || empty || !writable}
                ariaDescribedBy={empty ? `${reasonId} ${hintId}` : hintId}
                onClick={onBreakDown}
                testId="todo-breakdown"
              >
                Break it down
              </Button>
            )}
          </span>
        </div>
        {empty && !drafting && (
          <span className="sr-only" id={reasonId}>
            Type a goal first.
          </span>
        )}
      </div>
      {breakDownError && (
        <p className="field-error" id={draftErrorId} data-testid="todo-breakdown-error">
          {breakDownError}
        </p>
      )}
    </div>
  )
}
