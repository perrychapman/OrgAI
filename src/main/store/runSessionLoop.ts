import type { SessionLoopSnapshot, SessionSpecialist } from '@shared/types'
import { isEffort, isModelTier, SPECIALIST_COMPLEXITIES } from '@shared/types'
import { PROCEDURE_STEPS, type ProcedureStep } from '@shared/projectMemory'
import { WORK_ADJUSTMENTS } from '@shared/adaptiveWork'
import { isRankReason } from '@shared/workOrder'

const phases: readonly SessionSpecialist['phase'][] = [
  'preparing', 'ready', 'starting', 'running', 'checking', 'retry', 'accepted', 'retired', 'blocked'
]
const one = (s: unknown, limit: number) => typeof s === 'string' && s.trim() &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s) ? s.trim().slice(0, limit) : undefined
const strings = (raw: unknown, count: number, size: number) => Array.isArray(raw)
  ? raw.slice(0, count).flatMap(x => one(x, size) ?? []) : []
const count = (n: unknown, max: number) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? Math.min(n, max) : 0

/** History is display-only. Rebuild a bounded allowlist and ignore malformed
 * rows, legacy records and any injected dispatch or instruction fields. */
export function readSessionLoop(raw: unknown): SessionLoopSnapshot | undefined {
  if (!raw || typeof raw !== 'object' || !('specialists' in raw) || !Array.isArray(raw.specialists)) return
  const specialists: SessionSpecialist[] = []
  for (const candidate of raw.specialists.slice(0, 32)) {
    if (!candidate || typeof candidate !== 'object' || !phases.includes(candidate.phase)) continue
    const id = one(candidate.id, 32)
    const name = one(candidate.name, 72)
    const objective = one(candidate.objective, 600)
    const check = one(candidate.check, 500)
    const role = one(candidate.role, 120)
    if (!id || !/^s\d+$/.test(id) || !name || !role || !objective || !check || specialists.some(s => s.id === id)) continue
    const row: SessionSpecialist = {
      id, name, objective, check, role, phase: candidate.phase,
      waitingOn: strings(candidate.waitingOn, 40, 32),
      attempts: count(candidate.attempts, 3), revision: count(candidate.revision, 10000),
      updatedAt: count(candidate.updatedAt, Number.MAX_SAFE_INTEGER)
    }
    if (isModelTier(candidate.tier)) row.tier = candidate.tier
    const p = candidate.practice
    if (p && Array.isArray(p.steps) && p.steps.length > 0 && p.steps.length <= 5 &&
        new Set(p.steps).size === p.steps.length && [...p.steps].every((s:ProcedureStep) => PROCEDURE_STEPS.includes(s))) {
      const examples = count(p.examples,8)
      row.practice = { steps:[...p.steps], examples, corrections:count(p.corrections,examples), sources:count(p.sources,6) }
      if (examples && ['reuse','changed','feedback'].includes(p.reason)) row.practice.reason = p.reason
    }
    if (isEffort(candidate.effort)) row.effort = candidate.effort
    if (count(candidate.projectSamples,200) >= 5) row.projectSamples = count(candidate.projectSamples,200)
    if (candidate.conditional === true) row.conditional = true
    if (SPECIALIST_COMPLEXITIES.includes(candidate.complexity)) row.complexity = candidate.complexity
    if (WORK_ADJUSTMENTS.includes(candidate.adjustment)) row.adjustment = candidate.adjustment
    if (isRankReason(candidate.priorityReason)) row.priorityReason = candidate.priorityReason
    if (typeof candidate.staffedFrom === 'string' && /^s[1-9]\d{0,2}$/.test(candidate.staffedFrom)) row.staffedFrom = candidate.staffedFrom
    const pick = candidate.requested
    if (pick && typeof pick === 'object') {
      const model = one(pick.model, 200)
      if (model || isModelTier(pick.tier) || isEffort(pick.effort)) row.requested = {
        ...(model ? { model } : {}), ...(isModelTier(pick.tier) ? { tier: pick.tier } : {}),
        ...(isEffort(pick.effort) ? { effort: pick.effort } : {})
      }
    }
    const workers = strings(candidate.workers, 3, 180)
    if (workers.length) row.workers = workers
    for (const [key, max] of [['agentId',180],['note',400],['change',140],['model',200],['stepId',32],['reusedFrom',32]] as const) {
      const text = one(candidate[key], max)
      if (text) row[key] = text
    }
    specialists.push(row)
  }
  if (!specialists.length) return
  return {
    specialists,
    methods: count('methods' in raw && raw.methods, specialists.length),
    reuses: count('reuses' in raw && raw.reuses, 512)
  }
}
