import type { ReactElement, ReactNode } from 'react'

export type StatusState = 'working' | 'needs' | 'done' | 'failed' | 'idle' | 'paused' | 'stopped'

/** The default word of each state; pass children to use a more exact one ("Running", "Waiting on a decision"). */
export const STATUS_WORDS: Record<StatusState, string> = {
  working: 'Running',
  needs: 'Needs you',
  done: 'Finished',
  failed: 'Failed',
  idle: 'Idle',
  paused: 'Paused',
  stopped: 'Stopped'
}

/**
 * Motion class of a state's dot. The classes come from styles/motion.css, which Pause motion
 * (`[data-motion-paused]`) and both reduced-motion switches already stop, so the dot rests at its still frame.
 */
export function dotMotion(state: StatusState): string {
  return state === 'working' ? 'motion-pulse' : state === 'needs' ? 'motion-breathe' : ''
}

export function dotClass(state: StatusState, size: 8 | 6 = 8): string {
  return ['ui-dot', `is-${state}`, size === 6 ? 'is-sm' : '', dotMotion(state)].filter(Boolean).join(' ')
}

/**
 * The state of a run, agent or connection as a word and a dot. Colour is never the only signal: the dot differs in
 * shape too (a square that breathes for "needs you", a hollow ring for failed) and the word always shows.
 */
export function Status({ state, children, testId }: { state: StatusState; children?: ReactNode; testId?: string }): ReactElement {
  return (
    <span className={`ui-status is-${state}`} data-state={state} data-testid={testId}>
      <span className={dotClass(state)} aria-hidden="true" />
      {children ?? STATUS_WORDS[state]}
    </span>
  )
}

/**
 * The dot alone, for dense places (a sidebar row, a tab). It is decorative (aria-hidden) unless `label` is given, in
 * which case it is an image with that name; a dot without a nearby word should always have a label.
 */
export function StatusDot({ state, size = 8, label, testId }: { state: StatusState; size?: 8 | 6; label?: string; testId?: string }): ReactElement {
  return (
    <span
      className={dotClass(state, size)}
      data-state={state}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-testid={testId}
    />
  )
}
