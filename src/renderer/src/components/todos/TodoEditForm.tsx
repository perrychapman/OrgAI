import type { FormEvent, KeyboardEvent, ReactElement } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { TODO_DETAIL_MAX_CHARS, TODO_TITLE_MAX_CHARS } from '@shared/types'
import { cleanTodoText } from '@shared/todos'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Input } from '../ui/Input'
import { Textarea } from '../ui/Textarea'

export interface TodoEdits {
  title?: string
  detail?: string | null
}

/**
 * Inline edit of one to-do, or of one drafted to-do before it is added. It keeps the text as it was when the edit opened:
 * the diff comes from that snapshot (the caller keeps `expectedUpdatedAt` from the same moment, so a change made elsewhere
 * meanwhile is refused by main instead of being overwritten). A refusal shows under the fields and keeps what was typed.
 * Enter in the title saves, Escape cancels.
 */
export default function TodoEditForm({
  title: initialTitle,
  detail: initialDetail,
  onSave,
  onCancel
}: {
  title: string
  detail?: string
  /** Resolves to a plain sentence when the save was refused, or null when it went through (the form then closes). */
  onSave: (edits: TodoEdits) => Promise<string | null>
  onCancel: () => void
}): ReactElement {
  const snapshot = useRef({ title: initialTitle, detail: initialDetail ?? null }).current
  const [title, setTitle] = useState(snapshot.title)
  const [detail, setDetail] = useState(snapshot.detail ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const titleId = useId()
  const errorId = useId()

  useEffect(() => {
    const el = document.getElementById(titleId) as HTMLInputElement | null
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [titleId])

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (busy) return
    const cleaned = cleanTodoText({ title, detail })
    if (!cleaned.ok) {
      setError(cleaned.problem)
      return
    }
    const edits: TodoEdits = {}
    if (cleaned.title !== undefined && cleaned.title !== snapshot.title) edits.title = cleaned.title
    if ((cleaned.detail ?? null) !== snapshot.detail) edits.detail = cleaned.detail ?? null
    if (edits.title === undefined && edits.detail === undefined) {
      onCancel()
      return
    }
    setBusy(true)
    setError(null)
    const problem = await onSave(edits)
    setBusy(false)
    if (problem) setError(problem)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
    }
  }

  return (
    <form className="todos-edit" onSubmit={(e) => void submit(e)} onKeyDown={onKeyDown} noValidate>
      <Field label="Title">
        <Input id={titleId} data-testid="todo-edit-title" value={title} onChange={setTitle} invalid={!!error} aria-describedby={error ? errorId : undefined} autoComplete="off" spellCheck />
      </Field>
      <Field label="Details" hint={`Title up to ${TODO_TITLE_MAX_CHARS} characters, details up to ${TODO_DETAIL_MAX_CHARS.toLocaleString()}.`}>
        <Textarea data-testid="todo-edit-detail" value={detail} rows={4} onChange={setDetail} invalid={!!error} aria-describedby={error ? errorId : undefined} />
      </Field>
      {error && (
        <p className="field-error" id={errorId} data-testid="todo-row-error" role="alert">
          {error}
        </p>
      )}
      <div className="ui-line">
        <Button type="submit" variant="primary" size="sm" loading={busy} testId="todo-edit-save">
          Save
        </Button>
        <Button size="sm" onClick={onCancel} testId="todo-edit-cancel">
          Cancel
        </Button>
      </div>
    </form>
  )
}
