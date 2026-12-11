import { useId } from 'react'
import type { ReactElement, ReactNode } from 'react'

export type CardTone = 'needs' | 'hero'

/**
 * The only container. A labelled section: a head (the `h2` title, an optional count, at most one `action` control),
 * the body, and an optional `footer`. `tone="needs"` draws the warning edge and wash (something waits on you);
 * `tone="hero"` the two aura gradients (one per page at most). No shadow. The title is text, never HTML.
 */
export function Card({
  title,
  count,
  action,
  footer,
  tone,
  children,
  testId,
  countTestId,
  className
}: {
  title: string
  /** A plain number or short text next to the title; under `tone="needs"` it takes the warning colour. */
  count?: number | string
  /** One control at the end of the head (a Button, a link or a menu). */
  action?: ReactNode
  footer?: ReactNode
  tone?: CardTone
  children?: ReactNode
  testId?: string
  countTestId?: string
  className?: string
}): ReactElement {
  const id = useId()
  return (
    <section className={cardClass(tone, className)} aria-labelledby={id} data-testid={testId}>
      <div className="ui-card-h">
        <h2 id={id}>{title}</h2>
        {count !== undefined && (
          <span className={tone === 'needs' ? 'ui-count is-needs' : 'ui-count'} data-testid={countTestId}>
            {count}
          </span>
        )}
        {action && <div className="ui-card-act">{action}</div>}
      </div>
      {children !== undefined && children !== null && <div className="ui-card-b">{children}</div>}
      {footer && <div className="ui-card-f">{footer}</div>}
    </section>
  )
}

/** Class names of a card for a tone. */
export function cardClass(tone?: CardTone, className?: string): string {
  return ['ui-card', tone ? `is-${tone}` : '', className ?? ''].filter(Boolean).join(' ')
}
