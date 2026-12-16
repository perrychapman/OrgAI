import type { ReactElement, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Icon } from './Icon'

/**
 * The count tones are `neutral`, `needs` (amber, "waiting on you") and `accent`. The word tones are kept for the pages that
 * still pass words: `success`, `info`, `danger`, `working`, and `attention` / `warning` (aliases of `needs`). New word labels
 * belong on `Chip as="span"` or `Status`.
 */
export type BadgeTone = 'neutral' | 'accent' | 'needs' | 'success' | 'attention' | 'info' | 'warning' | 'danger' | 'working'

/** A number (or "12+") is a count: it renders in the count shape (min 20 x 20, mono). Anything else is a word badge. */
export function isCountContent(children: ReactNode): boolean {
  if (typeof children === 'number') return Number.isFinite(children)
  return typeof children === 'string' && /^\d+\+?$/.test(children.trim())
}

/** The class list of a badge, pure so a test can read it. */
export function badgeClass(tone: BadgeTone, count: boolean): string {
  return ['badge', count ? 'is-count' : '', `tone-${tone}`].filter(Boolean).join(' ')
}

/**
 * Count (.og-count): a number in a 20 px pill, mono, `--tile` fill. Words and icons make a word badge with a soft fill.
 * Always pair a status tone with an icon or words; colour is never the only signal. `ping` plays the one-shot rise cue
 * (data-ping, motion.css); clear it from `onPingEnd`. Give the owning control an accessible name that includes the count.
 */
export function Badge({
  tone = 'neutral',
  icon,
  spin,
  title,
  children,
  testId,
  ping,
  onPingEnd
}: {
  tone?: BadgeTone
  icon?: LucideIcon
  /** Spin the icon (static under reduced motion). */
  spin?: boolean
  title?: string
  children: ReactNode
  testId?: string
  /** Rings once when the count rises (see lib/useBellCue). */
  ping?: boolean
  onPingEnd?: () => void
}): ReactElement {
  return (
    <span className={badgeClass(tone, isCountContent(children) && !icon)} title={title} data-testid={testId} data-ping={ping ? '' : undefined} onAnimationEnd={onPingEnd}>
      {icon && (
        <span className={spin ? 'badge-icon spin' : 'badge-icon'}>
          <Icon icon={icon} size="xs" />
        </span>
      )}
      {children}
    </span>
  )
}
