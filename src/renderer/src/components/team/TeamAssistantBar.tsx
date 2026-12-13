import type { ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
// The page owns whether the pop-up is open (TeamView), so the bar's slot is never hidden under an open pop-up.
import { Settings2 } from 'lucide-react'
import type { Project } from '@shared/types'
import { AskBar } from '../ui/AskBar'
import { Badge } from '../ui/Badge'
import { Button, buttonClass } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { openProjectSettings } from '../../lib/openProjectSettings'
import { PROJECT_SETTINGS_SECTIONS } from '../../lib/settingsTarget'
import { OrgChangePointer } from './OrgChangePointer'
import { useArchitectForm } from './ArchitectDialog'
import TeamSuggestions, { type TeamScope } from './TeamSuggestions'

/** Window event that opens the Suggestions pop-up (the role panel's "Ask the Team assistant"). */
export const TEAM_ASSISTANT_EXPAND = 'orgai:team-assistant-expand'

/** "Suggestions, 3 waiting" / "Suggestions": the button's accessible name names its count. Pure. */
export function suggestionsLabel(count: number): string {
  return count > 0 ? `Suggestions, ${count} waiting` : 'Suggestions'
}

/**
 * The Team assistant on the Team page: one slim bar under the chart (`.og-tray.is-slim`, Team.md section 3). The Ask
 * field starts or feeds an Architect session through `useArchitectForm` (nothing changes until the user approves a
 * proposal); Suggestions opens the pop-up with the count of open suggestions; the gear opens Project settings at the
 * Team assistant section. The pop-up stays mounted with the page so a running check keeps going while it is closed.
 */
export default function TeamAssistantBar({
  project,
  scope,
  onOpenArchitect,
  open,
  onOpenChange
}: {
  project: Project
  scope?: TeamScope
  onOpenArchitect: () => void
  /** The Suggestions pop-up is shown (the page keeps this, so a hidden bar never hides an open pop-up). */
  open: boolean
  onOpenChange: (open: boolean) => void
}): ReactElement {
  const form = useArchitectForm(project)
  const text = form.revision.trim()
  const ask = (): void => {
    if (text && !form.busy) void form.submit()
  }
  const setOpen = onOpenChange
  const [count, setCount] = useState(0)
  const onCount = useCallback((n: number) => setCount(n), [])
  const buttonRef = useRef<HTMLButtonElement>(null)
  const openRef = useRef(setOpen)
  openRef.current = setOpen
  useEffect(() => {
    const expand = (): void => openRef.current(true)
    window.addEventListener(TEAM_ASSISTANT_EXPAND, expand)
    return () => window.removeEventListener(TEAM_ASSISTANT_EXPAND, expand)
  }, [])
  return (
    <div className="team-bar" data-testid="team-assistant">
      <div className="team-bar-row">
        <div className="team-ask" data-testid="team-ask">
          <AskBar
            value={form.revision}
            onChange={form.setRevision}
            onSubmit={ask}
            busy={form.busy}
            label="Ask the Architect"
            placeholder="Ask the Architect to change the team"
            inputTestId="team-ask-input"
            action={
              <Button variant="primary" size="sm" loading={form.busy} disabled={!text} onClick={ask} testId="team-ask-send">
                Ask
              </Button>
            }
          />
        </div>
        <span className="team-bar-vr" aria-hidden="true" />
        <button
          ref={buttonRef}
          type="button"
          className={buttonClass('secondary', 'sm', 'team-suggestions-btn')}
          aria-label={suggestionsLabel(count)}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-testid="team-suggestions-open"
          onClick={() => setOpen(true)}
        >
          Suggestions
          {count > 0 && (
            <Badge tone="needs" testId="team-suggestions-count">
              {count}
            </Badge>
          )}
        </button>
        <IconButton icon={Settings2} size="sm" label="Team assistant settings" testId="team-assistant-settings" onClick={() => openProjectSettings(project.id, PROJECT_SETTINGS_SECTIONS.teamAssistant)} />
      </div>
      <span className="ui-hint team-bar-hint" id="team-ask-hint">
        {form.liveRunId ? 'A session is open, so this goes to it.' : `You approve every change. ${form.cost}`}
      </span>
      {form.error && (
        <p className="team-warn" role="alert" data-testid="team-ask-error">
          {form.error}
        </p>
      )}
      {/* An open org change session is always pointed at here (walk H1); the notice row says it too. */}
      <OrgChangePointer project={project} />
      {form.confirmDialog}
      <TeamSuggestions
        project={project}
        scope={scope}
        open={open}
        onClose={() => setOpen(false)}
        onDesign={() => {
          // The Architect dialog opens over the page; the pop-up closes first so focus returns cleanly.
          setOpen(false)
          onOpenArchitect()
        }}
        onCount={onCount}
      />
    </div>
  )
}
