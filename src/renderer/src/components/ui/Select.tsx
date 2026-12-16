import type { ReactElement } from 'react'

/** Native single choice on the .select styles. Name it with a <label htmlFor={id}> or aria-label (or wrap it in Field). */
export function Select({
  id,
  value,
  options,
  onChange,
  label,
  disabled,
  describedBy,
  invalid,
  mono,
  testId,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid
}: {
  id?: string
  value: string
  options: { value: string; label: string; disabled?: boolean }[]
  onChange: (value: string) => void
  /** Accessible name when there is no <label htmlFor>. */
  label?: string
  disabled?: boolean
  /** Id of the element that describes this control (aria-describedby). */
  describedBy?: string
  /** Marks the select invalid (aria-invalid + danger border). */
  invalid?: boolean
  /** Monospace for concrete ids. */
  mono?: boolean
  testId?: string
  /** Set by Field. */
  'aria-describedby'?: string
  /** Set by Field. */
  'aria-invalid'?: boolean | 'true' | 'false'
}): ReactElement {
  const bad = invalid || ariaInvalid === true || ariaInvalid === 'true'
  return (
    <select
      id={id}
      className={`select${mono ? ' mono-select' : ''}${invalid ? ' invalid' : ''}`}
      value={value}
      aria-label={label}
      aria-describedby={describedBy ?? ariaDescribedBy}
      aria-invalid={bad || undefined}
      disabled={disabled}
      data-testid={testId}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  )
}
