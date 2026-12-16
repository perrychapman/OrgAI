import type { ReactElement, ReactNode } from 'react'
import { Card } from '../ui/Card'

/**
 * A project settings card whose body is not only setting rows (lists of folders, rules, branches, connection radios,
 * the permission tiles): the F2 `Card` inside a wrapper carrying the section's stable `id` (deep links, search,
 * `open_in_app` land on it and focus the card title), like the frame's `SettingsRowsCard` without the rows wrapper.
 * Lists inside use `.settings-bleed` to run to the card's edges, as the boards draw them.
 */
export function ProjectCard({
  id,
  title,
  count,
  action,
  hint,
  testId,
  countTestId,
  className,
  children
}: {
  id: string
  title: string
  count?: number | string
  countTestId?: string
  action?: ReactNode
  /** One plain line under the title. */
  hint?: ReactNode
  testId?: string
  className?: string
  children: ReactNode
}): ReactElement {
  return (
    <div id={id} className="settings-block" data-testid={testId}>
      <Card title={title} count={count} countTestId={countTestId} action={action} className={className}>
        {hint && <p className="settings-block-hint">{hint}</p>}
        {children}
      </Card>
    </div>
  )
}
