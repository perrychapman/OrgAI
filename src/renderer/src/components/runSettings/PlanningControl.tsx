import type { ReactElement } from 'react'
import { ChevronDown } from 'lucide-react'
import { PLANNING_MODES, type PlanningMode } from '@shared/types'
import { useTriggerAttrs } from './triggerAttrs'
import { Icon } from '../ui/Icon'
import { Popover } from '../ui/Popover'
import { SegmentedControl } from '../ui/SegmentedControl'
import { PLANNING_HELP, PLANNING_LABEL, PLANNING_NOTE } from '../../lib/runSettings'
import '../../styles/run-settings.css'

/**
 * The New run page's planning chip: how much the lead plans before it works. Start surface only, so it is never on a live
 * run (RunMeta shows the choice as a fact chip). A native radio group in a popover, like Effort and Goal: arrow keys
 * step through the three choices, each has its name visible, and the help line follows the choice. This is not the
 * permission mode "Plan only": the note says so.
 */
export function PlanningControl({ value, onChange }: { value: PlanningMode; onChange: (next: PlanningMode) => void }): ReactElement {
  const isDefault = value === 'quick'
  const attrs = useTriggerAttrs({ 'data-default': isDefault ? 'true' : 'false' })
  return (
    <span ref={attrs} className="run-setting run-setting--planning" data-testid="new-run-planning">
      <Popover
        placement="bottom-start"
        label="Planning for this run"
        triggerTestId="run-planning-change"
        testId="run-planning-picker"
        className="run-planning-picker"
        triggerClassName="run-chip"
        triggerTitle={`${PLANNING_HELP[value]} ${PLANNING_NOTE}`}
        trigger={
          <>
            <span className="run-chip__label">Planning:</span>
            <span className="run-chip__value" data-testid="run-planning-current">
              {PLANNING_LABEL[value]}
            </span>
            {!isDefault && <span className="run-chip__state">Changed</span>}
            <Icon icon={ChevronDown} size="xs" />
          </>
        }
      >
        <div className="run-popover-stack">
          <SegmentedControl<PlanningMode>
            label="Planning"
            value={value}
            options={PLANNING_MODES.map((m) => ({ value: m, label: PLANNING_LABEL[m] }))}
            onChange={onChange}
          />
          <p className="run-popover-help" data-testid="run-planning-help">
            {PLANNING_HELP[value]}
          </p>
          <p className="run-popover-help">{PLANNING_NOTE}</p>
        </div>
      </Popover>
    </span>
  )
}
