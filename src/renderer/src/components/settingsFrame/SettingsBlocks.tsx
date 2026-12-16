import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { Card } from '../ui/Card'

/**
 * The two blocks a settings pane is built from (Settings.md 3, "Settings card" and "Gallery card"; impl/F8.md). Both are an
 * F2 `Card` (h2 title, optional count, at most one control) inside a wrapper carrying the section's stable `id`, the
 * target of deep links, search hits and `open_in_app` (the frame scrolls to it and focuses the card title).
 */

/** A card of setting rows (`SettingRow` children): label, one line of hint, one control; a hairline between rows. */
export function SettingsRowsCard({
  id,
  title,
  count,
  action,
  hint,
  testId,
  children
}: {
  id: string
  title: string
  count?: number | string
  action?: ReactNode
  /** One plain line under the title (the card's description). */
  hint?: ReactNode
  testId?: string
  children: ReactNode
}): ReactElement {
  return (
    <div id={id} className="settings-block" data-testid={testId}>
      <Card title={title} count={count} action={action}>
        {hint && <p className="settings-block-hint">{hint}</p>}
        <div className="settings-rows">{children}</div>
      </Card>
    </div>
  )
}

/** A gallery card: `Tile` children in an auto grid (`--min`, default 220 px); tiles lift on hover (the kit's `motion-lift`). */
export function SettingsTiles({
  id,
  title,
  count,
  action,
  hint,
  min = 220,
  testId,
  children
}: {
  id: string
  title: string
  count?: number | string
  action?: ReactNode
  hint?: ReactNode
  /** Smallest tile width in px. */
  min?: number
  testId?: string
  children: ReactNode
}): ReactElement {
  return (
    <div id={id} className="settings-block" data-testid={testId}>
      <Card title={title} count={count} action={action}>
        {hint && <p className="settings-block-hint">{hint}</p>}
        <div className="ui-auto settings-tiles" style={{ '--min': `${Math.max(120, Math.round(min))}px` } as CSSProperties}>
          {children}
        </div>
      </Card>
    </div>
  )
}
