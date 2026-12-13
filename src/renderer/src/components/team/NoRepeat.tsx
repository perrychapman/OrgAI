import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { isRepeatActivation } from './suggestions'

/** Cancels a held Enter or Space before it reaches the button inside (its repeated keydown would press it again). */
export function stopRepeat(e: KeyboardEvent<HTMLElement>): void {
  if (isRepeatActivation(e)) e.preventDefault()
}

/**
 * Wraps controls whose press changes what a role may do or what the team gets (switches, Apply, Dismiss, role chips): a
 * held key presses them once, never again on every key repeat. `display: contents`, so layout is untouched. The kit's
 * Switch has no guard of its own (requested from F2).
 */
export function NoRepeat({ children }: { children: ReactNode }): ReactElement {
  return (
    <span className="team-norepeat" onKeyDownCapture={stopRepeat}>
      {children}
    </span>
  )
}
