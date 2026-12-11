import type { ReactElement, ReactNode } from 'react'

export type RowTone = 'needs' | 'new'

/** Class names of a row. */
export function rowClass({ selected, tone, className }: { selected?: boolean; tone?: RowTone; className?: string }): string {
  return ['ui-row', selected ? 'is-selected' : '', tone ? `is-${tone}` : '', className ?? ''].filter(Boolean).join(' ')
}

/** True for an in-app hash link. Runtime guard behind the `#${string}` type. */
export function isHashHref(href: string | undefined): href is `#${string}` {
  return typeof href === 'string' && href.startsWith('#')
}

/**
 * One line of a list: `lead` (avatar, dot, icon), a `title` (600, one line, ellipsis) with an optional `meta` line under
 * it, and an `end` (status, count, button). `title` and `meta` are plain text nodes, so untrusted names stay text.
 * `as="a"` (with `href`) or `as="button"` makes the whole row the target and adds the hover wash; put no buttons in
 * `end` of such a row (nesting interactive elements is invalid), use a `div` row for that. `selected` is aria-pressed on
 * a button and aria-current on a link. `tone="needs"` draws a warning edge, `tone="new"` an accent wash.
 */
export function Row({
  as = 'div',
  title,
  meta,
  lead,
  end,
  selected,
  tone,
  href,
  onClick,
  label,
  testId,
  className
}: {
  as?: 'div' | 'a' | 'button'
  title: string
  meta?: ReactNode
  lead?: ReactNode
  end?: ReactNode
  selected?: boolean
  tone?: RowTone
  /** In-app hash link only (`#/path`). External links go through ExtLink; any other value renders a button or a plain row. */
  href?: `#${string}`
  onClick?: () => void
  /** Accessible name when the title and meta alone are not a good one. */
  label?: string
  testId?: string
  className?: string
}): ReactElement {
  const cls = rowClass({ selected, tone, className })
  const body = (
    <>
      {lead && <span className="ui-row-lead">{lead}</span>}
      <span className="ui-row-main">
        <span className="ui-row-title">{title}</span>
        {meta !== undefined && meta !== null && meta !== '' && <span className="ui-row-meta">{meta}</span>}
      </span>
      {end && <span className="ui-row-end">{end}</span>}
    </>
  )
  // A link row only takes in-app hash links; anything else falls back to a button (with onClick) or a plain row.
  const isLink = as === 'a' && isHashHref(href)
  const asButton = as === 'button' || (as === 'a' && !isLink && !!onClick)
  if (asButton) {
    return (
      <button type="button" className={cls} onClick={onClick} aria-pressed={selected === undefined ? undefined : selected} aria-label={label} data-testid={testId}>
        {body}
      </button>
    )
  }
  if (isLink) {
    return (
      <a className={cls} href={href} onClick={onClick} aria-current={selected ? 'true' : undefined} aria-label={label} data-testid={testId}>
        {body}
      </a>
    )
  }
  return (
    <div className={cls} data-testid={testId}>
      {body}
    </div>
  )
}

/** A stack of rows. `flush` drops the 6 px of bottom padding (the list ends on a card edge or another control). */
export function List({ flush, children, label, testId }: { flush?: boolean; children: ReactNode; label?: string; testId?: string }): ReactElement {
  return (
    <div className={flush ? 'ui-list is-flush' : 'ui-list'} role={label ? 'group' : undefined} aria-label={label} data-testid={testId}>
      {children}
    </div>
  )
}

/** A plain-text group header inside a List: `label` on the left, an optional `total` (mono) on the right. */
export function ListGroup({ label, total, testId }: { label: string; total?: ReactNode; testId?: string }): ReactElement {
  return (
    <div className="ui-group" data-testid={testId}>
      <span>{label}</span>
      {total !== undefined && total !== null && <span className="ui-group-total">{total}</span>}
    </div>
  )
}
