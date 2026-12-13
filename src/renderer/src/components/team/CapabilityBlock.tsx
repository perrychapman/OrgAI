import type { ReactElement, ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '../ui/Button'

export type CapabilityKind = 'tools' | 'connections' | 'skills'

/**
 * One group of the Access tab (`.og-rgroup`): heading, the scoped Add control at the right, an optional one-line summary,
 * then the rows. An empty group is one line: heading, muted "None yet" and Add. `description` (what the group is) is the
 * heading's title text, so the long explanation stays out of the panel.
 */
export function CapabilityGroup({
  id,
  title,
  description,
  summary,
  helper,
  actions,
  empty,
  children,
  testId
}: {
  id: string
  title: string
  /** Longer explanation, shown as the heading's tooltip. */
  description?: string
  summary?: ReactNode
  helper?: string
  /** Right of the heading when the group has content (the "+ Add" button). */
  actions?: ReactNode
  /** Set when the group has nothing: one line with the Add button; replaces `children` and `actions`. */
  empty?: { addLabel: string; addTestId: string; onAdd: () => void }
  children?: ReactNode
  testId: string
}): ReactElement {
  return (
    <section className="role-group role-cap-group" aria-labelledby={`${id}-title`} aria-describedby={description ? `${id}-desc` : undefined} data-testid={testId} data-empty={empty ? 'true' : undefined}>
      <div className="role-group-h">
        <h3 className="ui-sect-h" id={`${id}-title`} title={description}>
          {title === 'Connections' ? 'Tools and services' : title}
        </h3>
        {empty && <span className="ui-hint role-cap-none">None yet</span>}
        {empty ? <AddButton label={empty.addLabel} testId={empty.addTestId} onClick={empty.onAdd} /> : actions}
      </div>
      {description && (
        <span className="sr-only" id={`${id}-desc`}>
          {description}
        </span>
      )}
      {summary && !empty && (
        <p className="ui-hint" data-testid={`${testId}-summary`}>
          {summary}
        </p>
      )}
      {helper && !empty && <p className="ui-hint">{helper}</p>}
      {!empty && children}
    </section>
  )
}

/** The "Add" button of a group (its accessible name says what and to whom). */
export function AddButton({ label, testId, onClick }: { label: string; testId: string; onClick: () => void }): ReactElement {
  return (
    <Button size="sm" icon={Plus} ariaLabel={label} testId={testId} onClick={onClick}>
      Add
    </Button>
  )
}
