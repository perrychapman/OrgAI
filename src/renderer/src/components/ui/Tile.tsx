import type { ReactElement, ReactNode } from 'react'
import { isHashHref } from './Row'

/** Class names of a tile. */
export function tileClass({ selected, hero, className }: { selected?: boolean; hero?: boolean; className?: string }): string {
  return ['ui-tile', hero ? 'is-hero' : '', selected ? 'is-selected' : '', className ?? ''].filter(Boolean).join(' ')
}

/**
 * A small framed unit for a grid. A `div` by default; a `button` (with `onClick`, `selected` sets aria-pressed) or an
 * `a` (with `href`) when it opens something: those gain the hover border and a 2 px lift (none under reduced motion).
 */
export function Tile({
  as = 'div',
  selected,
  hero,
  onClick,
  href,
  label,
  children,
  testId,
  className
}: {
  as?: 'div' | 'button' | 'a'
  /** Draws the accent border and ring; on a button it is `aria-pressed`, on a link `aria-current`. */
  selected?: boolean
  hero?: boolean
  onClick?: () => void
  /** In-app hash link only (`#/path`). External links go through ExtLink; any other value renders a button or a plain tile. */
  href?: `#${string}`
  /** Accessible name when the content alone is not a good one. */
  label?: string
  children: ReactNode
  testId?: string
  className?: string
}): ReactElement {
  const cls = tileClass({ selected, hero, className })
  const isLink = as === 'a' && isHashHref(href)
  const asButton = as === 'button' || (as === 'a' && !isLink && !!onClick)
  if (asButton) {
    return (
      <button type="button" className={cls} onClick={onClick} aria-pressed={selected === undefined ? undefined : selected} aria-label={label} data-testid={testId}>
        {children}
      </button>
    )
  }
  if (isLink) {
    return (
      <a className={cls} href={href} onClick={onClick} aria-current={selected ? 'true' : undefined} aria-label={label} data-testid={testId}>
        {children}
      </a>
    )
  }
  return (
    <div className={cls} data-testid={testId}>
      {children}
    </div>
  )
}
