import type { ReactElement } from 'react'

export type StepState = 'now' | 'done' | 'off' | 'todo'
export interface ProgressStep {
  label: string
  state: StepState
}

/** The polite status sentence for the step in progress ("Step 2 of 4: Update the tests"), or '' when none is. */
export function currentStepText(steps: ProgressStep[]): string {
  const i = steps.findIndex((s) => s.state === 'now')
  return i < 0 ? '' : `Step ${i + 1} of ${steps.length}: ${steps[i].label}`
}

const STATE_WORD: Partial<Record<StepState, string>> = { done: 'done', off: 'skipped' }

/**
 * A list of steps with a 16 px mark each: the one in progress has a pulsing ring (the shared `.motion-pulse`, which
 * Pause motion and reduced motion stop), done is a green tick, skipped (`off`) a dash, upcoming an empty ring. The
 * current step carries `aria-current="step"`, the other states are spoken as hidden text, and a polite status line
 * (`statusLabel`, or "Step N of M: label") announces progress. `column` stacks them in one column.
 */
export function ProgressSteps({ steps, column, statusLabel, label, testId }: { steps: ProgressStep[]; column?: boolean; statusLabel?: string; label?: string; testId?: string }): ReactElement {
  const live = statusLabel ?? currentStepText(steps)
  return (
    <>
      <ol className={column ? 'ui-psteps is-col' : 'ui-psteps'} aria-label={label} data-testid={testId}>
        {steps.map((s, i) => (
          <li key={`${i}:${s.label}`} className={`ui-pstep is-${s.state}`} aria-current={s.state === 'now' ? 'step' : undefined}>
            <span className={s.state === 'now' ? 'ui-pstep-mark motion-pulse' : 'ui-pstep-mark'} aria-hidden="true" />
            <span>
              {s.label}
              {STATE_WORD[s.state] && <span className="sr-only">, {STATE_WORD[s.state]}</span>}
            </span>
          </li>
        ))}
      </ol>
      <p className="sr-only" role="status" aria-live="polite">
        {live}
      </p>
    </>
  )
}
