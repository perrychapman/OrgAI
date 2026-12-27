import type { Effort, ModelTier, StaffingGoal } from './types'

export const tasks = ['lookup','mechanical','implementation','debugging','design','review','general'] as const
export type TaskKind = typeof tasks[number]
export interface TaskShape {
  kind: TaskKind
  complexity: 'small' | 'standard' | 'complex'
  risky: boolean
  ambiguous: boolean
  parallel: boolean
}
export type Autonomy = 'ask' | 'guided' | 'automatic'
export type LearningMode = 'off' | 'shadow' | 'adaptive'
export interface LearningPolicy {
  mode: LearningMode
  autonomy: Autonomy
  /** Preapproved destination on the same connection. Requires automatic mode and a finite run cap. */
  approved?: { connection: string; model: string; maxUsd: number }
  shareStats: boolean
}
export const DEFAULT_LEARNING: LearningPolicy = { mode: 'adaptive', autonomy: 'guided', shareStats: false }
export function approvedModel(policy:LearningPolicy | undefined, connection:string, model:string, cap?:number):boolean {
  const entry = policy?.approved
  return policy?.mode === 'adaptive' && policy.autonomy === 'automatic' && !!entry &&
    entry.connection === connection && entry.model === model && Number.isFinite(entry.maxUsd) &&
    cap !== undefined && Number.isFinite(cap) && cap > 0 && cap <= entry.maxUsd
}
export const failures = ['transient','context','dependency','workspace','permission','brief','reasoning','conflict','model','budget','ambiguous','unknown'] as const
export type Failure = typeof failures[number]
export type Outcome = 'passed' | 'failed' | 'unknown' | 'corrected'
export interface Observation {
  /** Project-local procedures and opaque source identities. Never pooled. */
  memory?: import('./projectMemory').ProjectMemory
  runId: string
  at: number
  task: TaskShape
  roleId: string
  model: string
  connection: string
  tier?: ModelTier
  effort?: Effort
  goal: StaffingGoal
  outcome: Outcome
  cost?: number
  duration?: number
  tokens?: number
  cached?: number
  tools?: number
  wait?: number
  agents: number
  depth?: number
  dependencies?: number
  retries: number
  interventions: number
  failure?: Failure
  recovered?: boolean
  shadow?: string
}
export interface PickResult {
  tier: ModelTier
  effort: Effort
  model: string
  confidence: number
  samples: number
  reason: string
}
export interface LearningSnapshot {
  policy: LearningPolicy
  entries: Observation[]
  shared: number
  lessons: string[]
}
export type LearningRequest = { projectId: string } & (
  | { action: 'read' | 'reset' | 'forgetShared' }
  | { action: 'save'; policy: LearningPolicy }
  | { action: 'correct' | 'forget' | 'accept'; runId: string }
)
