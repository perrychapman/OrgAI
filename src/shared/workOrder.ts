import type { SpecialistComplexity } from './types'

export interface WorkSignals {
  focus?: boolean
  /** Unix time in milliseconds. */
  dueAt?: number
  /** Estimated minutes of work remaining on this task. */
  minutes?: number
  /** Pending means an outside input is expected. A missing input may be sought now. */
  evidence?: 'pending' | 'missing' | 'conflicting' | 'confirmed' | 'narrowed' | 'uncertain'
  impact?: 'normal' | 'high'
  complexity?: SpecialistComplexity
}

export const RANK_REASONS = ['deadline', 'focus', 'uncertainty', 'unlock', 'waiting', 'plan-order'] as const
export type RankReason = (typeof RANK_REASONS)[number]

const labels: Record<RankReason, string> = {
  deadline: 'Time is tight',
  focus: 'Advances the current goal',
  uncertainty: 'Reduces risk of rework',
  unlock: 'Unblocks downstream work',
  waiting: 'Has been waiting longer',
  'plan-order': 'Follows the plan order'
}

export function isRankReason(value: unknown): value is RankReason {
  return RANK_REASONS.some((reason) => reason === value)
}

export function rankLabel(reason: RankReason): string {
  return labels[reason]
}

interface RankableWork {
  id: string
  after?: readonly string[]
  work?: WorkSignals
  /** Unix time in milliseconds when the item began waiting. */
  waitingSince?: number
}

interface RankedWork<T> {
  task: T
  reason: RankReason
}

const MINUTE = 60_000
const DEFAULT_EFFORT = 5 * MINUTE
// Slack beyond 15 minutes is ample for dispatch. One-minute bands retain ordering for short commitments.
const DEADLINE_WINDOW = 15 * MINUTE
const WAIT_BAND = 5 * MINUTE
const MAX_WAIT_BANDS = 12
// At this point more fan-out adds no rank. This also bounds the size of each distinct-descendant set.
const MAX_DESCENDANTS = 4

function workDuration(minutes: number | undefined): number {
  const estimate = (minutes ?? 0) * MINUTE
  return estimate > 0 && estimate <= Number.MAX_SAFE_INTEGER ? estimate : DEFAULT_EFFORT
}

function deadlinePressure(latestStart: number, now: number): number {
  const slack = latestStart - now
  if (!Number.isFinite(now) || slack > DEADLINE_WINDOW) return 0
  return 1 + Math.floor((DEADLINE_WINDOW - Math.max(-DEADLINE_WINDOW, slack)) / MINUTE)
}

function waitingBands(since: number | undefined, now: number): number {
  if (since === undefined || !Number.isFinite(since) || !Number.isFinite(now)) return 0
  return Math.min(MAX_WAIT_BANDS, Math.floor(Math.max(0, now - since) / WAIT_BAND))
}

/** Rank the unfinished graph, including blocked work. The caller owns eligibility, gates and dispatch. */
export function rankWork<T extends RankableWork>(tasks: readonly T[], now: number): RankedWork<T>[] {
  const byId = new Map<string, number>()
  const nodes = tasks.map((task, index) => {
    if (!byId.has(task.id)) byId.set(task.id, index)
    const duration = workDuration(task.work?.minutes)
    const dueAt = task.work?.dueAt ?? Infinity
    return {
      dependents: [] as number[],
      prerequisites: 0,
      duration,
      pathDuration: duration,
      latestStart: Number.isFinite(dueAt) ? dueAt - duration : Infinity,
      focus: task.work?.focus === true,
      highImpact: task.work?.impact === 'high',
      unlocksHighImpact: false,
      descendants: new Set<number>()
    }
  })

  const topologicalOrder: number[] = []
  tasks.forEach((task, index) => {
    for (const id of new Set(task.after)) {
      const prerequisite = byId.get(id)
      if (prerequisite === undefined) continue
      nodes[prerequisite].dependents.push(index)
      nodes[index].prerequisites++
    }
    if (nodes[index].prerequisites === 0) topologicalOrder.push(index)
  })

  // A topological pass leaves cycles and everything still waiting on them out of downstream credit.
  for (let cursor = 0; cursor < topologicalOrder.length; cursor++) {
    for (const index of nodes[topologicalOrder[cursor]].dependents) {
      if (--nodes[index].prerequisites === 0) topologicalOrder.push(index)
    }
  }

  for (let cursor = topologicalOrder.length - 1; cursor >= 0; cursor--) {
    const node = nodes[topologicalOrder[cursor]]
    for (const index of node.dependents) {
      const dependent = nodes[index]
      if (dependent.prerequisites > 0) continue
      // The latest feasible start reserves time along each serial path. Parallel branches can overlap.
      node.latestStart = Math.min(node.latestStart, dependent.latestStart - node.duration)
      node.pathDuration = Math.max(node.pathDuration, node.duration + dependent.pathDuration)
      node.focus ||= dependent.focus
      node.unlocksHighImpact ||= dependent.highImpact || dependent.unlocksHighImpact
      if (node.descendants.size >= MAX_DESCENDANTS) continue
      node.descendants.add(index)
      for (const descendant of dependent.descendants) {
        if (node.descendants.size >= MAX_DESCENDANTS) break
        node.descendants.add(descendant)
      }
    }
  }

  return tasks.map((task, index) => {
    const node = nodes[index]
    const schedulable = node.prerequisites === 0
    const deadline = schedulable ? deadlinePressure(node.latestStart, now) : 0
    const focus = schedulable && node.focus ? 1 : 0
    const evidence = task.work?.evidence
    const unresolved = evidence === 'missing' || evidence === 'conflicting' || evidence === 'uncertain'
    const protectsWork = node.highImpact || node.unlocksHighImpact
      || node.pathDuration - node.duration >= Math.max(10 * MINUTE, 2 * node.duration)
    const uncertainty = schedulable && unresolved && protectsWork ? 1 : 0
    const unlock = Math.max(0, node.descendants.size - 1) + (node.unlocksHighImpact ? MAX_DESCENDANTS : 0)
    const waiting = waitingBands(task.waitingSince, now)
    let reason: RankReason = 'plan-order'
    if (focus) reason = 'focus'
    else if (deadline) reason = 'deadline'
    else if (uncertainty) reason = 'uncertainty'
    else if (unlock) reason = 'unlock'
    else if (waiting) reason = 'waiting'
    return { task, index, deadline, focus, uncertainty, unlock, waiting, reason }
  }).sort((a, b) => b.focus - a.focus
    || b.deadline - a.deadline
    || b.uncertainty - a.uncertainty
    || b.unlock - a.unlock
    || b.waiting - a.waiting
    || a.index - b.index
  ).map(({ task, reason }) => ({ task, reason }))
}
