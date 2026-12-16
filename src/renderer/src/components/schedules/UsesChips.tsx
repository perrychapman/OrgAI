import type { ReactElement } from 'react'
import { BookOpen, Plug, SquareTerminal } from 'lucide-react'
import type { ScheduleUse } from '@shared/types'
import { showHidden } from '../../lib/hiddenChars'
import { useLabels, type LibraryItem } from '../../lib/scheduleLibrary'
import { Chip } from '../ui/Chip'

const KIND_ICON = { skill: BookOpen, service: Plug, tool: SquareTerminal } as const

/**
 * A schedule's uses as static chips, in stored order (library names as plain text). `withKind` writes the kind after a
 * dot ("Release notes · skill"), as the detail card does. Nothing: a muted dash, or `empty` when given.
 */
export function UsesChips({ uses, items, withKind, icons, empty, testId = 'schedule-uses' }: { uses: readonly ScheduleUse[] | undefined; items: LibraryItem[] | null; withKind?: boolean; icons?: boolean; empty?: string; testId?: string }): ReactElement {
  const labels = useLabels(uses, items)
  if (labels.length === 0) {
    return (
      <span className="sched-uses-none" data-testid={testId} data-count={0}>
        {empty ?? <span aria-label="None">—</span>}
      </span>
    )
  }
  return (
    <ul className="sched-uses" data-testid={testId} data-count={labels.length} aria-label="Uses">
      {labels.map((l) => (
        <li key={l.key}>
          <Chip as="span" tone={l.missing ? 'dashed' : 'neutral'} icon={icons && !l.missing ? KIND_ICON[l.kind as keyof typeof KIND_ICON] : undefined} title={l.missing ? 'This item left your library. Runs leave it out.' : undefined}>
            {showHidden(l.name)}
            {withKind || l.missing ? ` · ${l.kind}` : ''}
          </Chip>
        </li>
      ))}
    </ul>
  )
}
