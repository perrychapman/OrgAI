import type { ReactElement } from 'react'
import type { Project } from '@shared/types'
import { projectKindOf } from '@shared/defaults'
import { useAppStore } from '../store/useAppStore'
import { normalizeProjectPane } from '../lib/settingsTarget'
import { projectMenuPanes } from '../lib/settingsMenu'
import { SettingsFrame } from '../components/settingsFrame/SettingsFrame'
import { ProjectSettingsPanes } from '../components/settings/ProjectSettingsPanes'

/**
 * A project's Settings tab (F8 settings frame, docs/design/app-design-system/pages/ProjectSettings.md): only this
 * project's six panes (SPEC 6f: no App group here), under the project's own top bar. It opens on the project's remembered
 * pane (`projectSettingsPane`, old ids mapped by `normalizeProjectPane`); a deep link sets that pane and the section
 * components scroll to their section. The context row holds the pane's sentence, settings search (this project's
 * settings first, App settings after) and the "Saved" note for the project's debounced save.
 */
export default function SettingsView({ project }: { project: Project }): ReactElement {
  const stored = useAppStore((s) => s.projectSettingsPane[project.id])
  const pane = normalizeProjectPane(stored)
  const engagement = projectKindOf(project) === 'engagement'
  return (
    <div className="editor single">
      <SettingsFrame
        idBase="project-settings"
        group="project"
        navLabel={engagement ? 'Engagement settings' : 'Project settings'}
        navHeading={project.name}
        panes={projectMenuPanes(engagement)}
        active={pane}
        onSelect={(id: string) => useAppStore.getState().setProjectSettingsPane(project.id, id)}
      >
        <ProjectSettingsPanes project={project} pane={pane} />
      </SettingsFrame>
    </div>
  )
}
