import type { ReactElement } from 'react'
import { useId } from 'react'
import type { Project, ReviewPolicy, StaffingGoal, StaffingMode } from '@shared/types'
import {
  PROJECT_GOAL_OPTIONS,
  PROJECT_REVIEW_OPTIONS,
  PROJECT_STAFFING_OPTIONS,
  projectGoalText,
  projectReviewText,
  projectStaffingPatch,
  projectStaffingText,
  projectStaffingView
} from '../../lib/roleStaffing'
import { SegmentedControl } from '../ui/SegmentedControl'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { Switch } from '../ui/Switch'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import { LearningPanel } from './LearningPanel'

/**
 * Models > Run staffing (ProjectSettings.md 3.2): whether the harness picks each report's tier and effort, what it
 * optimizes for, when it asks for a review, and whether a retry may move to a stronger model without asking. A default
 * shows as selected while the field is unset; choosing the default clears the field. Turning "Ask before using a more
 * capable model" off can raise spend; main never changes it from a non-desktop surface (projectSaveGuard.ts).
 */
export function StaffingSettings({ project, patch }: { project: Project; patch: (p: Partial<Project>) => void }): ReactElement {
  const uid = useId()
  const view = projectStaffingView(project)
  const row = (name: string): string => `${uid}-${name}-row`
  return (
    <><SettingsRowsCard id="settings-section-staffing" title="Run staffing">
      <SettingRow
        id={row('staffing')}
        title="Staffing"
        description={projectStaffingText(view.staffing)}
        width="select"
        control={
          <div data-testid="project-staffing" aria-describedby={settingDescId(row('staffing'))}>
            <SegmentedControl<StaffingMode> label="Staffing" value={view.staffing} options={PROJECT_STAFFING_OPTIONS} onChange={(v) => patch(projectStaffingPatch('staffing', v))} />
          </div>
        }
      />
      <SettingRow
        id={row('goal')}
        title="Run preference"
        description={projectGoalText(view.goal)}
        width="select"
        control={
          <div data-testid="project-staffing-goal" aria-describedby={settingDescId(row('goal'))}>
            <SegmentedControl<StaffingGoal> label="Run preference" value={view.goal} options={PROJECT_GOAL_OPTIONS} onChange={(v) => patch(projectStaffingPatch('staffingGoal', v))} />
          </div>
        }
      />
      <SettingRow
        id={row('verify')}
        title="Extra verification"
        description="Ask the team to check the riskiest assumption a second way. Required checks always apply."
        control={<Switch checked={project.extraVerification === true} label="Extra verification" describedBy={settingDescId(row('verify'))} onChange={(v) => patch({ extraVerification: v || undefined })} />}
      />
      <SettingRow
        id={row('review')}
        title="Review"
        description={projectReviewText(view.review)}
        width="select"
        control={
          <div data-testid="project-review-policy" aria-describedby={settingDescId(row('review'))}>
            <SegmentedControl<ReviewPolicy> label="Review" value={view.review} options={PROJECT_REVIEW_OPTIONS} onChange={(v) => patch(projectStaffingPatch('reviewPolicy', v))} />
          </div>
        }
      />
      <SettingRow
        id={row('stronger')}
        title="Ask before using a more capable model"
        description="When a retry would use a stronger model than the role's."
        control={
          <Switch
            checked={project.askBeforeStrongerModel === true}
            label="Ask before using a more capable model"
            testId="ask-stronger-switch"
            describedBy={settingDescId(row('stronger'))}
            onChange={(v) => patch({ askBeforeStrongerModel: v ? true : undefined })}
          />
        }
      />
    </SettingsRowsCard>
    <LearningPanel key={project.id} projectId={project.id} /></>
  )
}
