import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { useId } from 'react'

/**
 * One dashboard tile of the Home tab: a heading (h2) with an optional quiet note and one link on the right, an optional
 * headline figure, then the body. Tiles sit in the `.home-tiles` grid (styles/home.css): one chrome, aligned columns,
 * equal heights per row. `size` 'lead' marks the tiles that matter most right now (running now, waiting on you): they come
 * first, span two columns where there are two and carry a stronger edge; 'wide' spans two columns without the edge.
 * `enter` is the tile's place in the arrival order (a tile that appears after its data loaded rises in; the first paint
 * and reduced motion do not animate). Both Home kinds use it; the kind's own look comes from `.code-home` and `.eng-home`.
 */
export function HomeSection({
  title,
  note,
  action,
  figure,
  children,
  className,
  testId,
  enter,
  tone,
  size
}: {
  title: string
  note?: ReactNode
  action?: ReactNode
  /** The tile's headline number and the words after it ("2 open"); left out when the data has no such figure. */
  figure?: { value: ReactNode; label: ReactNode; testId?: string }
  children?: ReactNode
  className?: string
  testId?: string
  enter?: number
  tone?: 'waiting' | 'working'
  size?: 'lead' | 'wide'
}): ReactElement {
  const id = useId()
  const cls = ['home-section', 'home-tile', 'glass', size ? `home-tile--${size}` : '', enter !== undefined ? 'motion-enter' : '', className ?? ''].filter(Boolean).join(' ')
  return (
    <section className={cls} aria-labelledby={id} data-testid={testId} data-tone={tone} style={enter !== undefined ? ({ '--i': enter } as CSSProperties) : undefined}>
      <div className="home-section-head">
        <h2 id={id} className="home-section-title">
          {title}
        </h2>
        {note ? <span className="home-section-note">{note}</span> : null}
        {action}
      </div>
      {figure && (
        <p className="home-tile-figure">
          <span className="home-tile-value" data-testid={figure.testId}>
            {figure.value}
          </span>
          <span className="home-tile-label">{figure.label}</span>
        </p>
      )}
      {children}
    </section>
  )
}

/** A quiet text button that moves the user to another tab or page (the board's links). */
export function HomeLink({ children, onClick, testId, label }: { children: ReactNode; onClick: () => void; testId?: string; label?: string }): ReactElement {
  return (
    <button type="button" className="home-link" onClick={onClick} data-testid={testId} aria-label={label}>
      {children}
    </button>
  )
}
