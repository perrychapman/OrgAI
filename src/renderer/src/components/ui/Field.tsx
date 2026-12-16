import type { ReactElement, ReactNode } from 'react'
import { cloneElement, isValidElement, useId } from 'react'

/** The ids a Field wires: the control gets `id`, and `aria-describedby` lists the hint and the error that exist. */
export function fieldIds(base: string, hint?: ReactNode, error?: ReactNode): { control: string; hint?: string; error?: string; describedBy?: string } {
  const control = `${base}-control`
  const hintId = hint ? `${base}-hint` : undefined
  const errorId = error ? `${base}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined
  return { control, hint: hintId, error: errorId, describedBy }
}

/**
 * Label, control and hint in one column (.og-field). The control is the one child element: Field gives it `id` (so the
 * label's htmlFor reaches it), `aria-describedby` (hint, then error) and `aria-invalid` while an error shows. A child that
 * already sets its own id keeps it. Pass a function to wire the ids yourself: `{(p) => <Select {...p} />}` receives
 * `{ id, 'aria-describedby', 'aria-invalid' }`.
 */
export function Field({
  label,
  hint,
  error,
  children,
  className,
  testId
}: {
  label: ReactNode
  hint?: ReactNode
  /** Validation message; it is announced through aria-describedby and marks the control aria-invalid. */
  error?: ReactNode
  children: ReactElement | ((props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactElement)
  className?: string
  testId?: string
}): ReactElement {
  const base = useId()
  const ids = fieldIds(base, hint, error)
  let controlId = ids.control
  let control: ReactNode
  if (typeof children === 'function') {
    control = children({ id: ids.control, 'aria-describedby': ids.describedBy, 'aria-invalid': error ? true : undefined })
  } else if (isValidElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>(children)) {
    const existing = children.props.id
    if (existing) controlId = existing
    control = cloneElement(children, {
      id: controlId,
      'aria-describedby': [children.props['aria-describedby'], ids.describedBy].filter(Boolean).join(' ') || undefined,
      ...(error ? { 'aria-invalid': true } : {})
    })
  } else {
    control = children
  }
  return (
    <div className={className ? `ui-field ${className}` : 'ui-field'} data-testid={testId}>
      <label className="ui-label" htmlFor={controlId}>
        {label}
      </label>
      {control}
      {hint && (
        <span id={ids.hint} className="ui-hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={ids.error} className="ui-error">
          {error}
        </span>
      )}
    </div>
  )
}
