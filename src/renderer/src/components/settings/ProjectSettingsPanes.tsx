import type { ReactElement } from 'react'
import { useEffect } from 'react'
import type { Project } from '@shared/types'
import { projectKindOf } from '@shared/defaults'
import { useAppStore } from '../../store/useAppStore'
import { scrollWithin } from '../../lib/scrollWithin'
import { PROJECT_SECTION_EVENT, PROJECT_SETTINGS_SECTIONS, takeProjectSettingsSection, type ProjectSettingsPane } from '../../lib/settingsTarget'
import ProjectConnection, { MockAdapterCard, RoleModelsCard } from '../connections/ProjectConnection'
import RemapNotices from '../RemapNotices'
import { ContextNotesSection } from './ContextNotesSection'
import { EngagementPlanSection } from './EngagementPlanSection'
import { GeneralSection } from './GeneralSection'
import { LimitsSection } from './LimitsSection'
import { MaintenanceSection } from './MaintenanceSection'
import { PermissionsSection } from './PermissionsSection'
import { RunsSection } from './RunsSection'
import { StaffingSettings } from './StaffingSettings'
import { WorkCopiesSection } from './WorkCopiesSection'
import { BranchRulesSection } from './BranchRulesSection'

/**
 * Land a deep link on a section of the open pane: scroll inside the settings scroller only, then focus the card's title
 * (the `h2` of the F2 `Card`, given tabindex -1), or the pane heading when the section has no card title. The Team
 * tab's "Team assistant settings" link lands on the Team assistant select instead (ProjectSettings.md 3.5).
 */
export function landOnProjectSection(id: string): void {
  const section = document.getElementById(id)
  if (!section) return
  if (id === PROJECT_SETTINGS_SECTIONS.teamAssistant) {
    const select = section.querySelector<HTMLElement>('[data-testid=team-assistant-select]')
    scrollWithin(select?.closest('.setting-row') ?? section, 'center')
    select?.focus({ preventScroll: true })
    return
  }
  const heading = section.querySelector<HTMLElement>('.ui-card-h > h2') ?? document.querySelector<HTMLElement>('.settings-pane-title')
  scrollWithin(section, 'start')
  if (heading) {
    heading.setAttribute('tabindex', '-1')
    heading.focus({ preventScroll: true })
  }
}

/** Take a section request meant for this pane (on mount and on every later request) and land on it after paint. */
function useSectionLanding(pane: ProjectSettingsPane): void {
  useEffect(() => {
    const take = (): void => {
      const target = takeProjectSettingsSection(pane)
      if (!target) return
      // Two frames: the pane's cards (and a list a deep link points into) are laid out before the scroll.
      requestAnimationFrame(() => requestAnimationFrame(() => landOnProjectSection(target)))
    }
    take()
    window.addEventListener(PROJECT_SECTION_EVENT, take)
    return () => window.removeEventListener(PROJECT_SECTION_EVENT, take)
  }, [pane])
}

/**
 * A project's (or engagement's) six settings panes inside the Settings tab (app redesign, pages/ProjectSettings.md):
 * each pane is a stack of F2 cards of setting rows. Every edit goes through the store's debounced, tracked save of the
 * whole project (`projects.save`, the main-side guards in projectSaveGuard.ts), so the frame's "Saved" note shows
 * Saving… and Saved; fields that must land at once use `saveProjectNow`. The org chart lives on the Team tab.
 */
export function ProjectSettingsPanes({ project, pane }: { project: Project; pane: ProjectSettingsPane }): ReactElement {
  const updateProject = useAppStore((s) => s.updateProject)
  const patch = (p: Partial<Project>): void => updateProject({ ...project, ...p })
  const engagement = projectKindOf(project) === 'engagement'
  useSectionLanding(pane)
  return (
    <>
      {pane === 'general' && (
        <>
          <GeneralSection project={project} patch={patch} />
          {engagement && <EngagementPlanSection project={project} />}
          {engagement && <ContextNotesSection project={project} />}
        </>
      )}
      {pane === 'models' && (
        <>
          <RemapNotices projectId={project.id} />
          <ProjectConnection project={project} />
          <RoleModelsCard project={project} />
          <StaffingSettings project={project} patch={patch} />
          <MockAdapterCard project={project} />
        </>
      )}
      {pane === 'permissions' && <PermissionsSection project={project} patch={patch} />}
      {pane === 'limits' && <LimitsSection project={project} patch={patch} />}
      {pane === 'runs' && <RunsSection project={project} patch={patch} />}
      {pane === 'maintenance' && (
        <>
          <WorkCopiesSection project={project} patch={patch} />
          {!engagement && <BranchRulesSection project={project} patch={patch} />}
          <MaintenanceSection project={project} />
        </>
      )}
    </>
  )
}
