import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { Sparkles } from 'lucide-react'
import { Icon } from './Icon'

/**
 * Whether a key press in the ask field submits: Enter alone, not a held key (a repeat could ask twice and spend twice),
 * not while an input method is composing, not while disabled or busy, and not on an empty question.
 */
export function shouldSubmitAsk(e: { key: string; repeat: boolean; shiftKey?: boolean; isComposing?: boolean }, state: { value: string; disabled?: boolean; busy?: boolean }): boolean {
  if (e.key !== 'Enter' || e.repeat || e.shiftKey || e.isComposing) return false
  if (state.disabled || state.busy) return false
  return state.value.trim().length > 0
}

/**
 * The one-line ask box (Team assistant, To-dos, Schedules): a sparkle, a borderless field and an optional trailing
 * `action` (a Send button). The box, not the field, shows the focus border (the field has no outline of its own).
 * Enter submits once per press; `busy` keeps the text and blocks a second submit while the answer is coming.
 */
export function AskBar({
  value,
  onChange,
  onSubmit,
  placeholder,
  label,
  disabled,
  busy,
  action,
  testId,
  inputTestId
}: {
  value: string
  onChange: (next: string) => void
  onSubmit: () => void
  placeholder?: string
  /** The accessible name of the field (there is no visible label). */
  label: string
  disabled?: boolean
  busy?: boolean
  action?: ReactNode
  testId?: string
  inputTestId?: string
}): ReactElement {
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Enter') e.preventDefault()
    if (shouldSubmitAsk({ key: e.key, repeat: e.repeat, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing }, { value, disabled, busy })) onSubmit()
  }
  return (
    <div className="ui-askbox" data-testid={testId}>
      <div className="ui-askbar">
        <Icon icon={Sparkles} size="md" />
        <input
          type="text"
          className="ui-askbar-input"
          value={value}
          placeholder={placeholder}
          aria-label={label}
          aria-busy={busy ? true : undefined}
          disabled={disabled}
          autoComplete="off"
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          data-testid={inputTestId}
        />
        {action}
      </div>
    </div>
  )
}
