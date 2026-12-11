import type { ReactElement } from 'react'
import { useEffect, useId } from 'react'
import type { Project, TeamReviewAuto } from '@shared/types'
import { DEFAULT_MAX_AUTO_CONTINUES } from '@shared/types'
import { MAX_AUTO_CONTINUES_LIMIT, projectKindOf, runMessagingOn, teamReviewOf } from '@shared/defaults'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { Switch } from '../ui/Switch'
import { SETTINGS_COPY, RUN_MESSAGING_ENGAGEMENT_DESCRIPTION, TEAM_ASSISTANT_COPY } from '../../lib/settingsCopy'
import { scrollWithin } from '../../lib/scrollWithin'
import { PROJECT_SECTION_EVENT, PROJECT_SETTINGS_SECTIONS, takeProjectSettingsSection } from '../../lib/settingsTarget'
import { ClampedNumber } from './ClampedNumber'
import { SettingsCard } from './SettingsCard'
import { SettingsSection } from './SettingsSection'

/** The Team tab's "Team assistant settings" link (settings-section-team-assistant): scroll to the select and focus it. */
function useTeamAssistantTarget(): void {
  useEffect(() => {
    const take = (): void => {
      if (takeProjectSettingsSection('runs') !== PROJECT_SETTINGS_SECTIONS.teamAssistant) return
      requestAnimationFrame(() => {
        const select = document.querySelector<HTMLElement>('[data-testid=team-assistant-select]')
        scrollWithin(select?.closest('.setting-row') ?? select, 'center')
        select?.focus({ preventScroll: true })
      })
    }
    take()
    window.addEventListener(PROJECT_SECTION_EVENT, take)
    return () => window.removeEventListener(PROJECT_SECTION_EVENT, take)
  }, [])
}

/**
 * Runs pane: how a run keeps going (run messaging, automatic continues, the Team assistant). These rows sat in
 * Permissions > Advanced before the six-pane layout; the page redesign (P15) lays the pane out again.
 */
export function RunsSection({ project, patch }: { project: Project; patch: (p: Partial<Project>) => void }): ReactElement {
  const id = useId()
  const row = (name: string): string => `${id}-${name}`
  const copy = SETTINGS_COPY
  const engagement = projectKindOf(project) === 'engagement'
  const review = teamReviewOf(project)
  const autoOn = project.autoContinue !== false
  useTeamAssistantTarget()
  return (
    <SettingsSection id="settings-section-runs" title="Runs">
      <SettingsCard>
        <SettingRow
          id={row('msg-row')}
          title={copy.runMessaging.label}
          description={engagement ? RUN_MESSAGING_ENGAGEMENT_DESCRIPTION : copy.runMessaging.description}
          control={
            <Switch
              checked={runMessagingOn(project)}
              label={copy.runMessaging.label}
              describedBy={settingDescId(row('msg-row'))}
              onChange={(next) => patch({ runMessaging: next })}
            />
          }
        />
        <SettingRow
          id={row('cont-row')}
          title={copy.maxAutoContinues.label}
          description={copy.maxAutoContinues.description}
          width="number"
          control={
            <ClampedNumber
              label={copy.maxAutoContinues.label}
              describedBy={settingDescId(row('cont-row'))}
              min={0}
              max={MAX_AUTO_CONTINUES_LIMIT}
              disabled={!autoOn}
              value={project.maxAutoContinues ?? DEFAULT_MAX_AUTO_CONTINUES}
              onCommit={(n) => patch({ maxAutoContinues: n })}
            />
          }
        />
        <SettingRow
          id={row('team-row')}
          title={copy.teamAssistant.label}
          description={TEAM_ASSISTANT_COPY[review.auto].description}
          width="select"
          control={
            // Native select so it can carry the testid (components/ui/Select has no testId prop).
            <select
              id={row('team')}
              className="select"
              data-testid="team-assistant-select"
              aria-label={copy.teamAssistant.label}
              aria-describedby={settingDescId(row('team-row'))}
              value={review.auto}
              onChange={(e) => patch({ teamReview: { ...review, auto: e.target.value as TeamReviewAuto } })}
            >
              {(['off', 'free', 'ai'] as const).map((v) => (
                <option key={v} value={v}>
                  {TEAM_ASSISTANT_COPY[v].label}
                </option>
              ))}
            </select>
          }
        />
        {!autoOn && (
          <SettingRow
            id={row('auto-row')}
            title={copy.autoContinue.label}
            description={copy.autoContinue.description}
            control={
              <Switch checked={false} label={copy.autoContinue.label} describedBy={settingDescId(row('auto-row'))} onChange={(v) => patch({ autoContinue: v })} />
            }
          />
        )}
      </SettingsCard>
    </SettingsSection>
  )
}
