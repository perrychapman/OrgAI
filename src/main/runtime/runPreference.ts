import type { StaffingGoal } from '@shared/types'

const guidance: Record<StaffingGoal, string> = {
  balanced: 'Balanced. Spend more only for meaningful time savings or lower risk of rework.',
  speed: 'Finish sooner. Minimize time to a verified result. Overlap independent work when it shortens the critical path.',
  cost: 'Spend less. Minimize total spend including retries and coordination. Reuse evidence and combine related work where permitted.'
}

export function preferenceBrief(goal: StaffingGoal, extra: boolean, targetAt?: number): string {
  return [
    'Run preference: ' + guidance[goal],
    'For substantial tradeoffs compare feasible plans and briefly explain your choice. Pass the preference to leads. Respect role limits, budget, approvals and all required reviews and checks.',
    extra ? 'Extra verification requested. Identify the highest-risk assumption and check it a second way. Report the evidence or explain what remains unverified.' : '',
    targetAt ? 'Aim to finish by ' + new Date(targetAt).toISOString() + '. Warn early if at risk. Ask before cutting scope. This target never overrides checks or spending limits.' : ''
  ].filter(Boolean).join(' ')
}
