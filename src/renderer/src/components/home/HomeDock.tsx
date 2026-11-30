import type { ReactElement, ReactNode } from 'react'
import { useId } from 'react'
import { newRunDraftKey } from '../../store/useAppStore'
import Composer from '../Composer'
import { openNewRunWith } from './startRun'

/** The keyboard hint beside the box's label: Enter hands over, it never sends. */
export const HOME_DOCK_HINT = 'Enter opens New run · Shift+Enter for a new line · paste or drop images'

/**
 * The message box docked at the bottom of the Home tab, below the scrolling tiles, like a chat composer. It is the shared
 * Composer on the project's New run draft (`newRunDraftKey`), so text and images typed, pasted, dropped or attached here
 * are the very draft the New run page shows. Its primary action and Enter never send: they open New run (`openNewRunWith`)
 * with the draft intact and focus in its box, where the user picks settings and starts. `mode` is the engagement's
 * one-shot Whole team / One assistant choice for that opening.
 */
export function HomeDock({
  projectId,
  testId,
  label,
  modeSwitch,
  placeholder,
  primaryLabel,
  primaryTestId,
  fieldTestId,
  mode,
  note,
  foot,
  fieldLabel
}: {
  /** The field's accessible name when the placeholder is a long sentence. */
  fieldLabel?: string
  projectId: string
  testId: string
  label: string
  modeSwitch?: ReactNode
  placeholder: string
  primaryLabel: string
  primaryTestId: string
  fieldTestId: string
  mode?: 'team' | 'ask'
  /** The plain sentence under the box (read as the field's description): what the primary action does. */
  note: ReactNode
  /** Controls beside the note (the code Home's quick starts). */
  foot?: ReactNode
}): ReactElement {
  const noteId = useId()
  return (
    <div className="home-dock" data-testid={testId}>
      <Composer
        draftKey={newRunDraftKey(projectId)}
        labelAs="h2"
        modeLabel={label}
        modeSwitch={modeSwitch}
        primaryLabel={primaryLabel}
        primaryTestId={primaryTestId}
        fieldTestId={fieldTestId}
        fieldLabel={fieldLabel}
        testId={`${testId}-composer`}
        placeholder={placeholder}
        plainPlaceholder
        hint={HOME_DOCK_HINT}
        describedBy={noteId}
        handoff
        pasteAnywhere
        onSubmit={async () => openNewRunWith(projectId, '', mode)}
      />
      <div className="home-dock-foot">
        {foot}
        <p id={noteId} className="home-hint home-dock-note">
          {note}
        </p>
      </div>
    </div>
  )
}
