import type { ReactElement } from 'react'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import type { DataNotes } from '../../lib/usagePage'

/** The truncation banner under the chips: warning, with "Use Week" when the period is longer than a week. */
export function TruncatedBanner({ note, onUseWeek }: { note: NonNullable<DataNotes['truncated']>; onUseWeek: () => void }): ReactElement {
  return (
    <Banner
      tone="warning"
      testId="usage-truncated"
      actions={
        note.offerWeek ? (
          <Button size="sm" onClick={onUseWeek} testId="usage-truncated-week">
            Use Week
          </Button>
        ) : undefined
      }
    >
      {note.text}
    </Banner>
  )
}

/** The unpriced note under the stat cards: quiet text, no banner. */
export function SummaryNotes({ notes }: { notes: Pick<DataNotes, 'partial' | 'unpriced'> }): ReactElement | null {
  if (!notes.partial && !notes.unpriced) return null
  return (
    <div className="usage-notes">
      {notes.unpriced && (
        <p className="usage-muted" data-testid="usage-unpriced-note">
          {notes.unpriced}
        </p>
      )}
      {notes.partial && (
        <p className="usage-muted" data-testid="usage-partial-note">
          {notes.partial}
        </p>
      )}
    </div>
  )
}

/** The legacy note in the footer. */
export function LegacyNote({ text }: { text: string | null }): ReactElement | null {
  if (!text) return null
  return (
    <p className="usage-muted" data-testid="usage-legacy-note">
      {text}
    </p>
  )
}
