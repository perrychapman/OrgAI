import type { PlanStep, PlanStepStatus, RunPlan } from '@shared/types'

/**
 * F5 A11: main-owned start and end times on plan steps (PlanStep.startedAt / endedAt). RunManager calls this on every
 * plan it stores (storePlan: set_plan, update_plan, complete_plan, mark_blocked, the plan approval and the continuation
 * driver's writes). Whatever the incoming plan says about times is dropped: only the stored plan's times and `now` count.
 *
 * Rules (a step is the same step when its id AND title match the stored one; anything else starts fresh):
 * - startedAt: the stored value, else `now` when the step goes in_progress (it was not in_progress, or is new). Kept
 *   through a reopen (the first start).
 * - endedAt: while done or skipped, the stored value if the stored step had already ended, else `now` when a stored step
 *   moves into done or skipped. Any other status (pending, in_progress, blocked) has no endedAt, so a reopened step
 *   loses it and gets a new one when it ends again.
 * - A step that reaches done or skipped without ever being in_progress in a stored plan gets no startedAt; a step that
 *   first appears already done or skipped gets neither time (main did not see it happen).
 */
const ENDED: ReadonlySet<PlanStepStatus> = new Set<PlanStepStatus>(['done', 'skipped'])

export function stampPlanStepTimes(previous: RunPlan | undefined, next: RunPlan, now: number): RunPlan {
  const before = new Map<string, PlanStep>()
  for (const s of previous?.steps ?? []) before.set(s.id, s)
  const steps = next.steps.map((step) => {
    const { startedAt: _ignoredStart, endedAt: _ignoredEnd, ...rest } = step
    const old = before.get(step.id)
    const same = old && old.title === step.title ? old : undefined
    const out: PlanStep = { ...rest }
    // A time is only written for a change main sees now; a step that was already in that state without a time (a plan
    // stored before times existed) stays without one rather than getting a late, invented time.
    const startedAt = validTime(same?.startedAt) ?? (step.status === 'in_progress' && same?.status !== 'in_progress' ? now : undefined)
    if (startedAt !== undefined) out.startedAt = startedAt
    if (ENDED.has(step.status)) {
      const endedAt = same && ENDED.has(same.status) ? validTime(same.endedAt) : same ? now : undefined
      if (endedAt !== undefined) out.endedAt = endedAt
    }
    return out
  })
  return { ...next, steps }
}

const validTime = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)
