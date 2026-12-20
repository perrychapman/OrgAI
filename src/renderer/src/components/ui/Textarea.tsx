import type { ReactElement, TextareaHTMLAttributes } from 'react'
import { VoiceInput } from '../voice/VoiceInput'

export type TextareaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'className'> & {
  /** Receives the new text, not the event. */
  onChange: (value: string) => void
  mono?: boolean
  dictate?: boolean
  invalid?: boolean
}

/** Multi-line text field on the .textarea styles (min 72 px, vertical resize). Name it with a <label htmlFor={id}> or aria-label. */
export function Textarea({ onChange, mono, invalid, dictate, rows = 3, ...rest }: TextareaProps): ReactElement {
  const bad = invalid || rest['aria-invalid'] === true || rest['aria-invalid'] === 'true'
  return (
    <>
    <textarea
      {...rest}
      rows={rows}
      className={`textarea${mono ? ' mono' : ''}${invalid ? ' is-invalid' : ''}`}
      aria-invalid={bad || undefined}
      onChange={(e) => onChange(e.target.value)}
    />
    {dictate && typeof rest.value === 'string' && <VoiceInput key={rest.id} value={rest.value}
      onChange={onChange} maxLength={rest.maxLength} disabled={rest.disabled || rest.readOnly} />}
    </>
  )
}
