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
