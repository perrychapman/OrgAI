import { SPECIALIST_COMPLEXITIES } from './types'
import type { WorkSignals } from './workOrder'

export const EVIDENCE_STATES = ['pending', 'missing', 'conflicting', 'confirmed', 'narrowed', 'uncertain'] as const
export const WORK_ADJUSTMENTS = ['conflict', 'narrowed', 'revised', 'retry', 'verified'] as const
export type WorkAdjustment = (typeof WORK_ADJUSTMENTS)[number]
export const adjustmentLabels: Record<WorkAdjustment, string> = {
  conflict: 'Sources disagree',
  narrowed: 'Only a simple check remains',
  revised: 'The estimate changed',
  retry: 'A prior check failed',
  verified: 'The evidence now agrees'
}

/** A plan can outlive a run. Rebuild only the small typed set of scheduling
 * facts on restore. No estimates carry over to another plan or project. */
export function cleanWorkSignals(raw: unknown): WorkSignals | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
  const value = raw as WorkSignals
  const work: WorkSignals = {}
  if (value.focus === true) work.focus = true
  if (typeof value.dueAt === 'number' && Number.isSafeInteger(value.dueAt) &&
      value.dueAt >= 1e12 && value.dueAt <= 8640000000000000) work.dueAt = value.dueAt
  if (typeof value.minutes === 'number' && value.minutes > 0 && value.minutes <= 525600) work.minutes = value.minutes
  if (value.evidence && EVIDENCE_STATES.includes(value.evidence)) work.evidence = value.evidence
  if (value.impact === 'high') work.impact = 'high'
  if (value.complexity && SPECIALIST_COMPLEXITIES.includes(value.complexity)) work.complexity = value.complexity
  return Object.keys(work).length ? work : undefined
}
