import type { ReactElement, ReactNode } from 'react'

export type PageWidth = 'default' | 'narrow' | 'mid' | 'full' | 'chat'
export type GridSpan = 3 | 4 | 5 | 6 | 7 | 8 | 9 | 12

/** Class suffix for a page width: `default` adds none (max 1320). */
export function pageClass(width: PageWidth = 'default'): string {
  return width === 'default' ? 'ui-page' : `ui-page is-${width}`
}

/** One page frame: max width by `width` (1320 / 860 / 1140 / none / chat), padding 12 24 32, one 16 px gutter between children. */
export function Page({ width = 'default', children, testId }: { width?: PageWidth; children: ReactNode; testId?: string }): ReactElement {
  return (
    <div className={pageClass(width)} data-testid={testId}>
      {children}
    </div>
  )
}

/** Twelve columns, one gutter. Children are `GridCell`s (or anything with a `c<N>` class); an unmarked child spans all 12. */
export function Grid({ children, testId }: { children: ReactNode; testId?: string }): ReactElement {
  return (
    <div className="ui-grid" data-testid={testId}>
      {children}
    </div>
  )
}

/** A grid child spanning `span` of 12 columns. Under 1100 px 3 becomes 6 and 4, 5, 7, 8, 9 become 12; under 760 px 3 and 6 become 12. */
export function GridCell({ span, children, testId }: { span: GridSpan; children: ReactNode; testId?: string }): ReactElement {
  return (
    <div className={span === 12 ? undefined : `c${span}`} data-testid={testId}>
      {children}
    </div>
  )
}
