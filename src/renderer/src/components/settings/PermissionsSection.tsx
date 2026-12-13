import type { ReactElement } from 'react'
import { useEffect, useState } from 'react'
import type { PermissionMode, Project } from '@shared/types'
import PermissionRulesPanel from '../PermissionRulesPanel'
import { PERMISSION_TITLE } from '../../lib/permissionWords'
import { SETTINGS_COPY } from '../../lib/settingsCopy'
import { rulesApplyInMode } from '../../lib/permissionCopy'
import { PermissionModeCards } from './PermissionModeCards'
import { FolderTrustSection } from './FolderTrustSection'
import { useFolderTrustReview } from './useFolderTrustReview'
import { AllowedDirectoriesSection } from './AllowedDirectoriesSection'
import { ReferenceDirectoriesSection } from './ReferenceDirectoriesSection'

/** What still asks in each mode (renderer copy; provider-neutral, config-review spec 5). Behind "Learn more". */
const MODE_MORE =
  'Approval cards appear in every mode except Never ask and Bypass. "Always allow in this project" on a card saves its rules below and adds its folders to Allowed folders. For an edit on "Ask before risky actions" it also switches the project to Edit freely, ask for commands.'

/**
 * Permissions pane (ProjectSettings.md 3.3): the mode tiles and what the mode does, the folder's own agent settings,
 * the reference and allowed folders side by side, and the saved permission rules. Deep links to the pane, the folders
 * and the rules land through ProjectSettingsPanes (each card carries its section id); nothing is folded away any more.
 */
export function PermissionsSection({ project, patch }: { project: Project; patch: (p: Partial<Project>) => void }): ReactElement {
  const copy = SETTINGS_COPY

  // App default mode, shown as a plain fact only.
  const [appDefault, setAppDefault] = useState<PermissionMode | null>(null)
  useEffect(() => {
    let live = true
    window.orgai.settings
      .get()
      .then((s) => live && setAppDefault(s.defaultPermissionMode))
      .catch(() => live && setAppDefault(null))
    return () => {
      live = false
    }
  }, [])

  const trust = useFolderTrustReview(project)

  const notes = (
    <div className="settings-notes">
      <p className="settings-block-hint" data-testid="permission-mode-note">
        {rulesApplyInMode(project.permissionMode)
          ? 'Saved rules and allowed folders apply in every mode except Plan only and Skip all checks.'
          : 'Saved rules and allowed folders are not used in this mode.'}
      </p>
      {appDefault && (
        <p className="settings-block-hint" data-testid="permission-mode-default">
          App default for new projects: {PERMISSION_TITLE[appDefault] ?? appDefault}
        </p>
      )}
      <details className="setting-row-more" data-testid="permission-mode-learn-more">
        <summary>Learn more</summary>
        <div className="setting-row-more-body">{MODE_MORE}</div>
      </details>
    </div>
  )

  return (
    <>
      <PermissionModeCards
        mode={project.permissionMode}
        label={copy.permissionMode.label}
        projectName={project.name}
        onChange={(permissionMode) => patch({ permissionMode })}
        notes={notes}
      />
      <FolderTrustSection project={project} trust={trust} />
      <div className="ui-auto settings-pair">
        <ReferenceDirectoriesSection project={project} />
        <AllowedDirectoriesSection project={project} />
      </div>
      <PermissionRulesPanel project={project} />
    </>
  )
}
