import type { ReactElement } from 'react'
import { Target } from 'lucide-react'
import type { StaffingGoal } from '@shared/types'
import { useTriggerAttrs } from './triggerAttrs'
import { Selector } from '../ui/Selector'
import { useSettingsBar } from '../ui/SettingsBar'
import { StaticSetting } from './StaticSetting'
import { goalGroups } from './selectorOptions'
import { GOAL_HELP, GOAL_LABEL } from '../../lib/runGoal'
import '../../styles/run-selectors.css'

/** Live run: the goal the run started with, as a static chip (staffing was decided at start). */
export function GoalReadOnly({ goal }: { goal: StaffingGoal }): ReactElement {
  return (
    <StaticSetting
      label="Run preference"
      value={GOAL_LABEL[goal]}
      title={`${GOAL_HELP[goal]} Set when the run started.`}
      testId="run-goal-readonly"
      note="The goal was set when the run started; it cannot change during a run."
      icon={Target}
    />
  )
}

/**
 * The New run page's goal selector: what the lead should optimise staffing for. The wrapper keeps `new-run-goal` and the
 * footer line `new-run-goal-help` (existing e2e); each option carries its own help. `isDefault` is true while the shown goal is the
 * project's own.
 */
export function GoalControl({ goal, isDefault, onChange }: { goal: StaffingGoal; isDefault: boolean; onChange: (next: StaffingGoal) => void }): ReactElement {
  const { dock } = useSettingsBar()
  const attrs = useTriggerAttrs({ 'data-default': isDefault ? 'true' : 'false' })
  return (
    <span ref={attrs} className="run-setting run-setting--goal" data-testid="new-run-goal">
      <Selector
        label="Run preference"
        icon={Target}
        compact={dock}
        value={goal}
        valueLabel={GOAL_LABEL[goal]}
        valueTestId="run-goal-current"
        note={!isDefault && !dock ? 'Changed' : undefined}
        title={`${GOAL_HELP[goal]}${isDefault ? ' This is the project default.' : ''}`}
        testId="run-goal-change"
        menuTestId="run-goal-picker"
        groups={goalGroups()}
        footer={<span data-testid="new-run-goal-help">Required checks always apply. {isDefault ? 'This is the project default.' : 'Changed for this run only.'}</span>}
        onChange={(value) => onChange(value as StaffingGoal)}
      />
    </span>
  )
}
