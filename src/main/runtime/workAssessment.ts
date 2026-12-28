import type { WorkAdjustment } from '@shared/adaptiveWork'
import type { WorkSignals } from '@shared/workOrder'
import type { PlanStep, RunPlan, SpecialistComplexity, StaffingGoal } from '@shared/types'
import { orderedWork, suggestedComplexity } from './projectMemory'

type Difficulty = SpecialistComplexity | undefined
export interface Assessment {
  complexity: Difficulty
  adjustment?: WorkAdjustment
}

/** Only the lead's structured estimates, its own task description and checked
 * plan notes inform this decision. Raw worker/tool output has no authority to
 * elevate staffing, set focus, change a check or approve work. */
export function evidenceState(step: PlanStep | undefined, plan: RunPlan, after: Iterable<string> = []) {
  let evidence = step?.work?.evidence
  const levels = { conflicting:4, pending:3, missing:2, uncertain:1, confirmed:0, narrowed:0 }
  const promised = new Set<string>()
  const adverse = new Map<string,WorkSignals['evidence']>()
  const ids = new Set([...(step?.after ?? []), ...after])
  // Keep distinct dependencies even if their strongest combined signal
  // doesn't change. A local confirmation can't clear an upstream conflict.
  for (const source of plan.steps) {
    const value = source.work?.evidence
    if (!value || (source !== step && (source.status !== 'done' || !ids.has(source.id)))) continue
    if (levels[value] > 0) {
      if (value === 'pending') promised.add(source.id)
      adverse.set(source.id,value)
      if (!evidence || levels[value] > levels[evidence]) evidence = value
    }
  }
  return {evidence,adverse,promised}
}

export function workEvidence(step: PlanStep | undefined, plan: RunPlan, after?: Iterable<string>) {
  return evidenceState(step,plan,after).evidence
}

/** Replaying state is a structural signal even when the requested result
 * is only one value. A presentation order alone does not imply this work. */
export function needsReplay(objective: string, check: string, handoff?: string) {
  const text = [objective, check, handoff].join(' ')
  return orderedWork(text) && /\b(?:replay|stateful|state transitions?|revisions?|running (?:balance|total)|prior|previous(?:ly)?|earlier|chronological(?:ly)?|reversal|reverse|undo|restore|rollback|carry forward|supersede[ds]?)\b/i.test(text)
}

export function assessWork(
  initial: Difficulty,
  work: WorkSignals | undefined,
  evidence = work?.evidence,
  retryReasoning = false,
  stateful = false
): Assessment {
  const level = work?.complexity ?? initial
  if (evidence === 'conflicting' && level !== 'critical')
    return { complexity:'complex', adjustment:'conflict' }
  if (retryReasoning && level !== 'critical' && level !== 'complex')
    return { complexity:'complex', adjustment:'retry' }
  if (evidence === 'narrowed' && level !== 'critical')
    return { complexity:'simple', adjustment:'narrowed' }
  if (stateful && level !== 'critical' && level !== 'complex')
    return { complexity:'complex', adjustment:'revised' }
  if (work?.complexity && level !== initial) return { complexity:level, adjustment:'revised' }
  return { complexity:level }
}

/** Fill only missing fields in the request. The shared staffing resolver is
 * still the authority for ceilings, fixed roles, effort support and caps. */
export function assessmentRequest(level: SpecialistComplexity, goal?: StaffingGoal) {
  const tier = level === 'simple' ? 'fast' : level === 'critical' ? 'deep' : 'everyday'
  const effort = level === 'simple' ? 'low' : level === 'standard' || (level === 'complex' && goal === 'speed') ? 'medium' : 'high'
  return { tier, effort } as const
}

/** The lead can supply a more precise assessment than a task title. No
 * fallback from title text alone for ordinary reports without work metadata. */
export function planAssessment(step: PlanStep, plan: RunPlan) {
  const evidence = workEvidence(step, plan)
  const work = step.work
  if (!work?.complexity && evidence !== 'conflicting' && evidence !== 'narrowed') return
  const base = work?.complexity ?? suggestedComplexity(step.title, '')
  return assessWork(base, work, evidence).complexity
}
