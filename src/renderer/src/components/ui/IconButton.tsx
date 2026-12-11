import type { MouseEvent, ReactElement } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Icon } from './Icon'

/** Class list of an icon button: `sm` is 28 x 28, `md` 32 x 32; `primary` is the accent fill (Send). */
export function iconButtonClass(size: 'sm' | 'md' = 'md', variant: 'ghost' | 'primary' = 'ghost', spin?: boolean): string {
  return ['icon-btn', `size-${size}`, variant === 'primary' ? 'primary' : '', spin ? 'spin' : ''].filter(Boolean).join(' ')
}

/** Icon-only button. `label` is required: it becomes the accessible name and the tooltip. */
export function IconButton({
  icon,
  label,
  onClick,
  disabled,
  inert,
  size = 'md',
  variant = 'ghost',
  expanded,
  controls,
  spin,
  testId,
  type = 'button'
}: {
  icon: LucideIcon
  label: string
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void
  disabled?: boolean
  /** Stays focusable (aria-disabled) and swallows clicks, for a button that reaches its limit while focused. */
  inert?: boolean
  size?: 'sm' | 'md'
  /** `ghost` (default) is transparent; `primary` is the accent fill, for the one main icon action (Send). */
  variant?: 'ghost' | 'primary'
  /** Sets aria-expanded for disclosure toggles. */
  expanded?: boolean
  /** Ids (space separated) of what a disclosure toggle shows or hides: aria-controls. */
  controls?: string
  spin?: boolean
  testId?: string
  type?: 'button' | 'submit'
}): ReactElement {
  return (
    <button
      type={type}
      className={iconButtonClass(size, variant, spin)}
      aria-label={label}
      title={label}
      aria-expanded={expanded}
      aria-controls={controls}
      disabled={disabled}
      aria-disabled={inert ? 'true' : undefined}
      onClick={inert ? (e) => e.preventDefault() : onClick}
      data-testid={testId}
    >
      <Icon icon={icon} size="sm" />
    </button>
  )
}
