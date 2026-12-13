/** Pure decisions of the message box (Composer.tsx): which form it takes and what its primary button does. */

/** page: Chat and project Home. banner: New run (the settings bar is the box's foot). compact: the run view's region is the box. */
export type ComposerForm = 'page' | 'banner' | 'compact'

export interface ComposerStop {
  onStop: () => void
  label?: string
}

export interface PrimaryButton {
  label: string
  /** 'stop' calls onStop and is always enabled; 'send' sends the draft and follows `canSend`. */
  action: 'send' | 'stop'
  disabled: boolean
  variant: 'primary' | 'secondary'
}

/** How long after a menu closes the second click of a double click is not taken by the button under it. */
export const STRAY_CLICK_MS = 500

/**
 * Review M1: a selector menu opens upward over the foot row and closes on the first click of a double click, so the second click
 * lands on whatever lay under the menu, which can be Send. A second click (detail 2 or more) on the primary button within
 * STRAY_CLICK_MS of a menu closing is dropped, and so is a second click on Stop (it replaced Send under the pointer). Pure.
 */
export function isStrayPrimaryClick(detail: number, msSinceMenuClosed: number, action: PrimaryButton['action']): boolean {
  if (detail < 2) return false
  return action === 'stop' || msSinceMenuClosed < STRAY_CLICK_MS
}

/** What the primary button reads and does. Enter in the field sends in either case. */
export function primaryButton(args: {
  primaryLabel: string
  primaryVariant: 'primary' | 'secondary'
  canSend: boolean
  stop?: ComposerStop
}): PrimaryButton {
  if (args.stop) return { label: args.stop.label?.trim() || 'Stop', action: 'stop', disabled: false, variant: 'secondary' }
  return { label: args.primaryLabel, action: 'send', disabled: !args.canSend, variant: args.primaryVariant }
}
