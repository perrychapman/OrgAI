import type { ReactElement } from 'react'
import { Workflow } from 'lucide-react'
import type { PlanStep, RunPlan } from '@shared/types'
import { planProgress } from '../../lib/layout'
import { Meter } from '../charts'
import { Icon } from '../ui/Icon'

/** The step the strip talks about: the one in progress, else the first blocked or pending one, else the last. */
export function currentStepIndex(steps: readonly Pick<PlanStep, 'status'>[]): number {
  let i = steps.findIndex((s) => s.status === 'in_progress')
  if (i < 0) i = steps.findIndex((s) => s.status === 'blocked')
  if (i < 0) i = steps.findIndex((s) => s.status === 'pending')
  return i < 0 ? steps.length - 1 : i
}

/** "Plan: 1 of 4 steps done, now: Add the cache layer". The text alternative of the whole strip. */
export function planStripSummary(plan: RunPlan): string {
  const { done, total } = planProgress(plan)
  const now = plan.steps[currentStepIndex(plan.steps)]
  const tail = plan.status === 'done' || done === total ? '' : now ? `, now: ${now.title}` : ''
  return `Plan: ${done} of ${total} ${total === 1 ? 'step' : 'steps'} done${tail}`
}

/**
 * The glass strip along the bottom of the run canvas (Live.md 3.5, the reference's og-planstrip): "Step 2 of 4" (or "All 4
 * steps done", "Blocked"), the step's title, the chart kit's stepped meter and "Plan". The whole strip is one button that
 * calls `onOpenPlan` (the Plan tab). Renders nothing without a plan. The test id and data-plan-status are kept.
 */
export function PlanStrip({ plan, signal, onOpenPlan }: { plan: RunPlan | undefined; signal?: string; onOpenPlan: () => void }): ReactElement | null {
  if (!plan || plan.steps.length === 0) return null
  const steps = plan.steps
  const cur = currentStepIndex(steps)
  const { done, total } = planProgress(plan)
  const allDone = done === total
  const lead = allDone ? `All ${total} ${total === 1 ? 'step' : 'steps'} done` : plan.status === 'done' ? 'Plan done' : plan.status === 'blocked' ? 'Blocked' : `Step ${cur + 1} of ${total}`
  return (
    <button type="button" className="plan-strip" data-testid="plan-strip" data-plan-status={plan.status} data-specialists={signal ? '' : undefined} onClick={onOpenPlan} title="Show the plan">
      <span className="sr-only">
        {plan.status === 'blocked' ? 'Plan blocked. ' : ''}
        {planStripSummary(plan)}. {signal && `${signal}. `}Show the plan.
      </span>
      <b className="plan-strip-lead" aria-hidden="true">
        {lead}
      </b>
      {!allDone && (
        <span className="plan-strip-title" aria-hidden="true">
          {steps[cur]?.title}
        </span>
      )}
      <span className="plan-strip-meter" aria-hidden="true">
        <Meter value={null} steps={{ done, total }} label={lead} draw={false} />
      </span>
      {signal && (
        <span className="plan-strip-signal" aria-hidden="true" data-testid="plan-specialist-signal">
          <Icon icon={Workflow} size="sm" />
          <span>{signal}</span>
        </span>
      )}
      <span className="plan-strip-link" aria-hidden="true">
        Plan
      </span>
    </button>
  )
}
