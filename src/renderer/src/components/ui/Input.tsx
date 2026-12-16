import type { InputHTMLAttributes, ReactElement } from 'react'

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'className' | 'size'> & {
  /** Receives the new text, not the event. */
  onChange: (value: string) => void
  /** Monospace for paths, ids and commands. */
  mono?: boolean
  /** Marks the field invalid (aria-invalid + danger border). Pair with a message referenced by aria-describedby. */
  invalid?: boolean
  /** `title` is the rename field of a page header or modal: no chrome, the display face (.og-title-in). */
  variant?: 'field' | 'title'
  /** Title size only: `md` is 20/28, `sm` 16/24. */
  size?: 'sm' | 'md'
}

/** The class list of an input, pure so a test can read it. */
export function inputClass(opts: { mono?: boolean; invalid?: boolean; variant?: 'field' | 'title'; size?: 'sm' | 'md' }): string {
  return [
    'input',
    opts.variant === 'title' ? 'is-title' : '',
    opts.variant === 'title' && opts.size === 'sm' ? 'size-sm' : '',
    opts.mono ? 'mono' : '',
    opts.invalid ? 'is-invalid' : ''
  ]
    .filter(Boolean)
    .join(' ')
}

/** Single-line text field on the .input styles. Name it with a <label htmlFor={id}> or aria-label (or wrap it in Field). */
export function Input({ onChange, mono, invalid, variant = 'field', size = 'md', type = 'text', ...rest }: InputProps): ReactElement {
  const bad = invalid || rest['aria-invalid'] === true || rest['aria-invalid'] === 'true'
  return (
    <input
      {...rest}
      type={type}
      className={inputClass({ mono, invalid, variant, size })}
      aria-invalid={bad || undefined}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}
