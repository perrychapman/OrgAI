import type { ProjectKind, SpecialistComplexity } from './types'

/** Cross-run methods use a finite vocabulary. Model-authored prose, example
 * records, paths and source contents never become future instructions. */
export const PROCEDURE_STEPS = [
  'locate', 'trace', 'compare', 'reproduce', 'isolate', 'reconcile', 'exceptions', 'replay', 'verify', 'cite'
] as const
export type ProcedureStep = typeof PROCEDURE_STEPS[number]
export const STEP_LABEL: Record<ProcedureStep, string> = {
  locate: 'Locate sources',
  trace: 'Trace dependencies',
  compare: 'Compare revisions',
  reproduce: 'Reproduce the problem',
  isolate: 'Isolate the discrepancy',
  reconcile: 'Reconcile totals',
  replay: 'Replay transitions in order',
  exceptions: 'Check exceptions',
  verify: 'Verify the result',
  cite: 'Cite sources'
}

/** The part of a practice the UI may present as a reusable workflow. */
export interface Practice {
  reason?: 'reuse' | 'changed' | 'feedback'
  steps: ProcedureStep[]
  sources: number
  examples: number
  /** Number of earlier runs whose corrections informed this version. */
  corrections: number
}

/** Stored with its run observation, scoped by a digest of project, role and
 * provider. Each anchor is a digest pair (source identity and revision). */
export interface ProjectMemory {
  kind: ProjectKind
  complexity: SpecialistComplexity
  scope: string
  topics: string[]
  anchors: string[]
  steps: ProcedureStep[]
  result: 'accepted' | 'revised' | 'rejected'
  applied: boolean
}
