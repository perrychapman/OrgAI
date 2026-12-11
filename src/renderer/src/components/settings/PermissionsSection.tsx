import type { ReactElement } from 'react'
import { useCallback, useEffect, useId, useState } from 'react'
import { flushSync } from 'react-dom'
import type { PermissionMode, Project } from '@shared/types'
import PermissionRulesPanel from '../PermissionRulesPanel'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { PERMISSION_TITLE } from '../../lib/permissionWords'
import { PERMISSION_MODE_SHORT, SETTINGS_COPY } from '../../lib/settingsCopy'
import { foldersSummary } from '../../lib/folderLists'
import { PERMISSION_MODE_TRADEOFF, collapseRules, rulesApplyInMode } from '../../lib/permissionCopy'
import { scrollWithin } from '../../lib/scrollWithin'
import {
  PROJECT_SECTION_EVENT,
  PROJECT_SETTINGS_SECTIONS,
  takeProjectSettingsSection,
  type ProjectSettingsSection
} from '../../lib/settingsTarget'
import { PermissionModeCards } from './PermissionModeCards'
import { FolderTrustSection } from './FolderTrustSection'
import { useFolderTrustReview } from './useFolderTrustReview'
import { AllowedDirectoriesSection } from './AllowedDirectoriesSection'
import { ReferenceDirectoriesSection } from './ReferenceDirectoriesSection'
import { SettingsCard } from './SettingsCard'
import { SettingsSection } from './SettingsSection'

/** Short names live in lib/settingsCopy.ts (one table for both settings pages); re-exported for existing imports. */
export { PERMISSION_MODE_SHORT }

/** What still asks in each mode (renderer copy; provider-neutral, config-review spec 5). */
const MODE_MORE =
  'Approval cards appear in every mode except Never ask and Bypass. "Always allow in this project" on a card saves its rules below and adds its folders to Allowed folders. For an edit on "Ask before risky actions" it also switches the project to Edit freely, ask for commands.'

/** "3 rules and 1 folder you allowed" / "2 reference folders, 1 folder you allowed"; null while the rule count is loading. */
export function allowedSummary(rules: number | null, folders: number, reference = 0): string | null {
  return foldersSummary(rules, folders, reference)
}

/**
 * Scroll to and focus a section a deep link asked for, inside the settings scroller only. Rules and folders open the
 * "Rules and folders you allowed" disclosure first.
 */
function useSectionTarget(openSummary: () => void): void {
  useEffect(() => {
    const take = (): void => {
      const target: ProjectSettingsSection | null = takeProjectSettingsSection('permissions')
      if (!target) return
      if (target !== PROJECT_SETTINGS_SECTIONS.permissions) flushSync(openSummary)
      requestAnimationFrame(() => {
        const section = document.getElementById(target)
        const h3 = section?.querySelector<HTMLElement>('h3')
        // A section whose title is hidden (it repeats the pane title) hands focus to the pane heading; a visible one takes it.
        const heading = h3?.checkVisibility() ? h3 : section?.closest('[role=tabpanel]')?.querySelector<HTMLElement>('.settings-pane-title')
        scrollWithin(section, 'start')
        if (heading) {
          heading.setAttribute('tabindex', '-1')
          heading.focus({ preventScroll: true })
        }
      })
    }
    take()
    window.addEventListener(PROJECT_SECTION_EVENT, take)
    return () => window.removeEventListener(PROJECT_SECTION_EVENT, take)
  }, [openSummary])
}

/** Permissions pane: the mode and what you allowed (disclosed in the flow). */
export function PermissionsSection({ project, patch }: { project: Project; patch: (p: Partial<Project>) => void }): ReactElement {
  const id = useId()
  const row = (name: string): string => `${id}-${name}`
  const copy = SETTINGS_COPY
  const [summaryOpen, setSummaryOpen] = useState(false)
  const openSummary = useCallback(() => setSummaryOpen(true), [])
  useSectionTarget(openSummary)

  // App default mode, shown as a hint only.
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

  // Rule count: the same preload call the rules panel makes, refreshed through its change callback.
  const [ruleCount, setRuleCount] = useState<number | null>(null)
  useEffect(() => {
    let live = true
    window.orgai.permissions
      .list(project.id)
      .then((r) => live && setRuleCount(collapseRules(r).length))
      .catch(() => live && setRuleCount(0))
    return () => {
      live = false
    }
  }, [project.id])
  const onRulesChange = useCallback((r: string[]) => setRuleCount(collapseRules(r).length), [])
  const folderCount = (project.allowedDirectories ?? []).length
  const referenceCount = (project.referenceDirectories ?? []).length

  const currentTitle = PERMISSION_TITLE[project.permissionMode]
  // Run messaging, continues and the Team assistant moved to the Runs pane (RunsSection).
  // Worktree isolation and merge review moved to the Branches pane (WorkCopiesSection, Branches board).
  const trust = useFolderTrustReview(project)
  // The folder's own settings have their own row below (FolderTrustSection); this row is only the saved rules and folders.
  const summary = allowedSummary(ruleCount, folderCount, referenceCount)
  const bodyId = row('summary-body')

  return (
    <>
      <SettingsSection
        id={PROJECT_SETTINGS_SECTIONS.permissions}
        title="How much the team asks you"
        description={`Applies to new runs in ${project.name}.`}
      >
        <SettingsCard className="perm-mode-card">
          <div className="perm-mode-head" id={row('mode-row')}>
            <PermissionModeCards mode={project.permissionMode} label={copy.permissionMode.label} projectName={project.name} onChange={(permissionMode) => patch({ permissionMode })} />
            <p className="perm-mode-now">
              <span className="sr-only">Now: </span>
              <span className="perm-mode-tradeoff" data-testid="permission-mode-tradeoff">
                {PERMISSION_MODE_TRADEOFF[project.permissionMode] ?? currentTitle}
              </span>
              {appDefault && (
                <span className="perm-mode-default" data-testid="permission-mode-default">
                  App default for new projects: {PERMISSION_TITLE[appDefault] ?? appDefault}
                </span>
              )}
            </p>
          </div>
          <p className="perm-mode-note" data-testid="permission-mode-note">
            {rulesApplyInMode(project.permissionMode)
              ? 'Saved rules and allowed folders apply in every mode except Plan only and Skip all checks.'
              : 'Saved rules and allowed folders are not used in this mode.'}
          </p>
          <div data-testid="permissions-summary">
            <SettingRow
              id={row('summary-row')}
              title="Rules and folders you allowed"
              description={summary ?? 'Loading…'}
              control={
                <button
                  type="button"
                  className="btn"
                  data-testid="permissions-summary-toggle"
                  aria-expanded={summaryOpen}
                  aria-controls={bodyId}
                  aria-label={`${summaryOpen ? 'Hide' : 'Show'} rules and folders you allowed`}
                  aria-describedby={settingDescId(row('summary-row'))}
                  onClick={() => setSummaryOpen((o) => !o)}
                >
                  {summaryOpen ? 'Hide' : 'Show'}
                </button>
              }
            />
          </div>
        </SettingsCard>
        <FolderTrustSection project={project} trust={trust} />
        <div id={bodyId} className="perm-summary-body" hidden={!summaryOpen}>
          <p>{MODE_MORE}</p>
          <ReferenceDirectoriesSection project={project} />
          <AllowedDirectoriesSection project={project} />
          <PermissionRulesPanel project={project} onRulesChange={onRulesChange} />
        </div>
      </SettingsSection>
    </>
  )
}

