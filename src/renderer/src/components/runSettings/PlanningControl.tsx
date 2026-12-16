import type { ReactElement } from 'react'
import { ListChecks } from 'lucide-react'
import type { PlanningMode } from '@shared/types'
import { useTriggerAttrs } from './triggerAttrs'
import { Selector } from '../ui/Selector'
import { useSettingsBar } from '../ui/SettingsBar'
import { planningGroups } from './selectorOptions'
import { PLANNING_HELP, PLANNING_LABEL, PLANNING_NOTE } from '../../lib/runSettings'
import '../../styles/run-selectors.css'

/**
 * The New run page's planning selector: how much the lead plans before it works. Start surface only, so it is never on a
 * live run (RunMeta shows the choice as a fact chip). Three options, each with its help line as the description, and the
 * note under them that this is not the permission mode "Plan only". Arrow keys move through the choices, Enter or Space
 * chooses, and choosing closes.
 */
export function PlanningControl({ value, onChange }: { value: PlanningMode; onChange: (next: PlanningMode) => void }): ReactElement {
  const { dock } = useSettingsBar()
  const isDefault = value === 'quick'
  const attrs = useTriggerAttrs({ 'data-default': isDefault ? 'true' : 'false' })
  return (
    <span ref={attrs} className="run-setting run-setting--planning" data-testid="new-run-planning">
      <Selector
        label="Planning"
        icon={ListChecks}
        compact={dock}
        value={value}
        valueLabel={PLANNING_LABEL[value]}
        valueTestId="run-planning-current"
        note={!isDefault && !dock ? 'Changed' : undefined}
        title={`${PLANNING_HELP[value]} ${PLANNING_NOTE}`}
        testId="run-planning-change"
        menuTestId="run-planning-picker"
        groups={planningGroups()}
        footer={<span data-testid="run-planning-help">{PLANNING_NOTE}</span>}
        onChange={(next) => onChange(next as PlanningMode)}
      />
    </span>
  )
}
