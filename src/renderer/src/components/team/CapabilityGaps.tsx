import type { ReactElement } from 'react'
import type { CapabilityGap, Role } from '@shared/types'
import { clampText } from '../../lib/capabilities'
import { Button } from '../ui/Button'

/**
 * Gaps (the Suggestions pop-up's side column): what a role needs that nothing in the library covers, with no apply of its
 * own. The text is the assistant's (untrusted) and shown as plain text.
 */
export function CapabilityGaps({
  gaps,
  roles,
  onDismiss,
  onAsk
}: {
  gaps: CapabilityGap[]
  roles: Role[]
  onDismiss: (index: number) => void
  /** Open the Architect to describe the need. */
  onAsk?: () => void
}): ReactElement | null {
  if (gaps.length === 0) return null
  return (
    <section className="team-side-block" aria-labelledby="capability-gaps-title" data-testid="capability-gaps">
      <h3 className="ui-sect-h team-side-h" id="capability-gaps-title" tabIndex={-1} data-testid="capability-gaps-title">
        Gaps <span className="ui-count">{gaps.length}</span>
      </h3>
      <p className="ui-hint">What a role needs that nothing in your library covers.</p>
      <ul className="team-gap-list">
        {gaps.map((g, i) => {
          const role = roles.find((r) => r.id === g.roleId)
          return (
            <li key={`${g.roleId}-${i}`} className="ui-tile team-gap" data-testid="capability-gap">
              <span className="team-gap-text">
                {role && <strong>{clampText(role.name, 40)}: </strong>}
                {clampText(g.need)}
              </span>
              <span className="ui-line">
                {onAsk && (
                  <Button size="sm" onClick={onAsk}>
                    Ask the Architect
                  </Button>
                )}
                <Button size="sm" variant="ghost" ariaLabel={`Dismiss gap: ${clampText(g.need, 60)}`} onClick={() => onDismiss(i)}>
                  Dismiss
                </Button>
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
