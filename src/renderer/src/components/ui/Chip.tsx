import type { ReactElement, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Icon } from './Icon'

/**
 * `needs` is the amber tag ("needs you"); `warning` stays as its alias. `warn-small` is the 18 px "Changes things" tag and
 * `dashed` the conditional tag (.og-cond). `success` and `danger` only tint the count.
 */
export type ChipTone = 'neutral' | 'accent' | 'working' | 'needs' | 'warning' | 'warn-small' | 'dashed' | 'success' | 'danger'

/** The class list of a chip, pure so a test can read it. */
export function chipClass(tone: ChipTone = 'neutral', selected?: boolean, className?: string): string {
  return ['ui-chip', `tone-${tone}`, selected ? 'is-selected' : '', className ?? ''].filter(Boolean).join(' ')
}

/**
 * Chip (FOUNDATIONS 2.3). By default a native toggle button: a filter chip. `selected` is announced through aria-pressed and
 * shown by the accent look (fill, accent text, weight), never colour alone. `as="span"` renders a tag: no button, no
 * aria-pressed, never focusable. `count` follows the label as text.
 */
export function Chip({
  as = 'button',
  selected,
  onClick,
  children,
  count,
  tone = 'neutral',
  disabled,
  className,
  title,
  icon,
  'aria-label': ariaLabel,
  'data-testid': testId
}: {
  /** A leading 12 px glyph (a state word never relies on colour alone). */
  icon?: LucideIcon
  /** `button` (default) is a filter or action chip; `span` is a static tag. */
  as?: 'button' | 'span'
  selected?: boolean
  onClick?: () => void
  children: ReactNode
  count?: number
  tone?: ChipTone
  disabled?: boolean
  className?: string
  title?: string
  /** A custom accessible name must contain the visible label text (WCAG 2.5.3 Label in Name); prefer omitting it. */
  'aria-label'?: string
  'data-testid'?: string
}): ReactElement {
  const cls = chipClass(tone, selected, className)
  const inner = (
    <>
      {icon && <Icon icon={icon} size="xs" />}
      <span className="ui-chip-label">{children}</span>
      {count !== undefined && <span className="ui-chip-count tabular">{count}</span>}
    </>
  )
  if (as === 'span') {
    return (
      <span className={cls} title={title} data-testid={testId}>
        {inner}
      </span>
    )
  }
  return (
    <button
      type="button"
      className={cls}
      aria-pressed={selected === undefined ? undefined : selected}
      aria-label={ariaLabel}
      title={title}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
    >
      {inner}
    </button>
  )
}
