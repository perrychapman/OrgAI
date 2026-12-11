import type { ReactElement } from 'react'
import { useId } from 'react'

/** The next value for a step: moved by `step` and clamped to the bounds. */
export function stepValue(value: number, direction: 1 | -1, opts: { min?: number; max?: number; step?: number }): number {
  const step = opts.step ?? 1
  let next = value + direction * step
  if (opts.min !== undefined && next < opts.min) next = opts.min
  if (opts.max !== undefined && next > opts.max) next = opts.max
  return next
}

/** Which buttons are at a bound (and so disabled). */
export function stepperBounds(value: number, opts: { min?: number; max?: number }): { atMin: boolean; atMax: boolean } {
  return { atMin: opts.min !== undefined && value <= opts.min, atMax: opts.max !== undefined && value >= opts.max }
}

/**
 * Number stepper (.og-stepper): a group named `label` with a minus button, the value and a plus button. The buttons are
 * named "Decrease <label>" and "Increase <label>". At a bound a button is `aria-disabled="true"` (it stays focusable and
 * ignores the click); only a `disabled` stepper uses the real attribute. The value is a polite live region, so a press
 * announces the new value.
 */
export function Stepper({
  value,
  min,
  max,
  step = 1,
  onChange,
  label,
  format,
  testId,
  disabled
}: {
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (value: number) => void
  /** Accessible name of the group and part of both button names ("Decrease <label>"). */
  label: string
  /** How the value reads (default the plain number). */
  format?: (value: number) => string
  testId?: string
  disabled?: boolean
}): ReactElement {
  const valueId = useId()
  const { atMin, atMax } = stepperBounds(value, { min, max })
  return (
    <div className="ui-stepper" role="group" aria-label={label} aria-describedby={valueId} data-testid={testId}>
      <button
        type="button"
        aria-label={`Decrease ${label}`}
        disabled={disabled}
        aria-disabled={atMin && !disabled ? 'true' : undefined}
        onClick={() => {
          if (!atMin) onChange(stepValue(value, -1, { min, max, step }))
        }}
      >
        <span aria-hidden="true">{'−'}</span>
      </button>
      <b id={valueId} className="ui-stepper-value tabular" aria-live="polite" aria-atomic="true">
        {format ? format(value) : value}
      </b>
      <button
        type="button"
        aria-label={`Increase ${label}`}
        disabled={disabled}
        aria-disabled={atMax && !disabled ? 'true' : undefined}
        onClick={() => {
          if (!atMax) onChange(stepValue(value, 1, { min, max, step }))
        }}
      >
        <span aria-hidden="true">+</span>
      </button>
    </div>
  )
}
