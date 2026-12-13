import type { ReactElement } from 'react'
import { X } from 'lucide-react'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { chipClass } from '../ui/Chip'
import type { UsageChip } from '../../lib/usageOverview'

/**
 * The active narrowings under the context row: one chip per narrowing (model, role, day or hour, connection, kind,
 * project, "Cost: no price"), each with a remove button, then "Clear all filters". The line collapses to nothing when
 * empty, and the context row above it never moves. Chip text is plain text (names are untrusted).
 */
export default function UsageChips({ chips, onRemove, onClear }: { chips: readonly UsageChip[]; onRemove: (chip: UsageChip) => void; onClear: () => void }): ReactElement {
  const shown = chips.length > 0
  return (
    <div className="motion-collapse usage-chips-line" data-collapsed={shown ? 'false' : 'true'}>
      <div>
        {shown && (
          <ul className="usage-chips" data-testid="usage-chips" aria-label="Active filters">
            {chips.map((c) => (
              <li key={c.key} className={chipClass('neutral', false, 'usage-narrowing')} data-testid="usage-chip" data-kind={c.kind} data-chip={c.key} title={c.title}>
                <span className="usage-chip-text">{c.text}</span>
                <button type="button" className="usage-chip-remove" aria-label={c.removeLabel} data-testid="usage-chip-remove" data-chip={c.key} onClick={() => onRemove(c)}>
                  <Icon icon={X} size="xs" />
                </button>
              </li>
            ))}
            <li>
              <Button variant="ghost" size="sm" onClick={onClear} testId="usage-clear-all">
                Clear all filters
              </Button>
            </li>
          </ul>
        )}
      </div>
    </div>
  )
}
