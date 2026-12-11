import type { CSSProperties, ReactElement } from 'react'
import { meterFill, meterLevel, meterNow, stepStates, stepsText, type MeterLevelProp } from './figuresModel'
import './charts.css'

export { meterLevel } from './figuresModel'

export interface MeterProps {
  /** 0..1; null = unknown (hatched track, no fill), never 0. */
  value: number | null
  /** 'auto' warns at 0.8 and is over at 1. */
  level?: MeterLevelProp
  size?: 'md' | 'sm'
  /** The plan-steps form: one segment per step. */
  steps?: { done: number; total: number }
  /** Text alternative: "42% of the 5-hour window, resets in 2 h". Steps form: empty falls back to "Step N of M". */
  label: string
  /** Grow from the left once (arrival). */
  draw: boolean
  testId?: string
}

/** Progress toward a limit, or plan steps. Decorative beside its sentence, but a real `meter` for assistive tech. */
export function Meter({ value, level = 'auto', size = 'md', steps, label, draw, testId }: MeterProps): ReactElement {
  if (steps) {
    const states = stepStates(steps.done, steps.total)
    return (
      <div
        className={`chart-meter is-steps${size === 'sm' ? ' is-sm' : ''}`}
        role="img"
        aria-label={label || stepsText(steps.done, steps.total)}
        data-testid={testId}
      >
        {states.map((s, i) => (
          <i key={i} className={s === 'done' ? 'is-done' : s === 'now' ? 'is-now motion-pulse' : ''} />
        ))}
      </div>
    )
  }
  const fill = meterFill(value)
  const lv = meterLevel(value, level)
  const now = meterNow(value)
  const cls = ['chart-meter', size === 'sm' ? 'is-sm' : '', lv ? `is-${lv}` : '', fill === null ? 'is-unknown' : '', draw ? 'is-draw' : '']
    .filter(Boolean)
    .join(' ')
  // An unknown value has no aria-valuenow, which role="meter" requires: it is an image named by its sentence instead.
  // The sentence is the name only (a meter needs a name), not also the valuetext, so it is read once.
  const known = now !== null && now !== undefined
  return (
    <div
      className={cls}
      role={known ? 'meter' : 'img'}
      aria-valuemin={known ? 0 : undefined}
      aria-valuemax={known ? 100 : undefined}
      aria-valuenow={known ? now : undefined}
      aria-label={label}
      data-level={lv || undefined}
      data-testid={testId}
    >
      {fill !== null && <span className="chart-glass" style={{ '--v': `${fill}%` } as CSSProperties} />}
    </div>
  )
}
