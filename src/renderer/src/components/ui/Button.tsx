import type { ReactElement, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { LoaderCircle } from 'lucide-react'
import { Icon } from './Icon'

/** `link` is the accent text button with no chrome (.og-link): a `button` that acts, never an `a` that navigates. */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link'

/** Class list of a Button, shared so tests and callers that need the look on another element read one rule. */
export function buttonClass(variant: ButtonVariant = 'secondary', size: 'sm' | 'md' = 'md', extra?: string): string {
  return ['btn', variant === 'secondary' ? '' : variant, size === 'sm' ? 'sm' : '', extra ?? ''].filter(Boolean).join(' ')
}

/** Text button on the .btn styles. `loading` keeps the label, shows a spinner and sets aria-busy. */
export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  loading,
  disabled,
  onClick,
  children,
  title,
  testId,
  className,
  type = 'button',
  autoFocusDialog,
  ariaLabel,
  inert,
  ariaDescribedBy,
  id,
  pressed
}: {
  /** Toggle button state (aria-pressed); leave unset for a plain button. */
  pressed?: boolean
  /** DOM id, for code that moves focus here. */
  id?: string
  /** Looks disabled and ignores click, Enter and Space, but stays focusable so its reason can be heard (aria-disabled). */
  inert?: boolean
  /** Id of the element that says why (read after the name). */
  ariaDescribedBy?: string
  /** Accessible name when the visible text alone is ambiguous (e.g. repeated "Remove" in a list). */
  ariaLabel?: string
  variant?: ButtonVariant
  size?: 'sm' | 'md'
  icon?: LucideIcon
  loading?: boolean
  disabled?: boolean
  onClick?: () => void
  children: ReactNode
  title?: string
  testId?: string
  /** Extra class for styling hooks and tests. */
  className?: string
  type?: 'button' | 'submit'
  /** Dialog focuses this control when it opens. */
  autoFocusDialog?: boolean
}): ReactElement {
  const cls = buttonClass(variant, size, className)
  return (
    <button
      id={id}
      type={type}
      className={cls}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      title={title}
      aria-label={ariaLabel}
      aria-disabled={inert ? 'true' : undefined}
      aria-pressed={pressed}
      aria-describedby={ariaDescribedBy}
      onClick={inert ? (e) => e.preventDefault() : onClick}
      data-testid={testId}
      data-autofocus={autoFocusDialog ? '' : undefined}
    >
      {loading ? (
        <span className="spin">
          <Icon icon={LoaderCircle} size="sm" />
        </span>
      ) : (
        icon && <Icon icon={icon} size="sm" />
      )}
      {children}
    </button>
  )
}
