import type { SessionLoopSnapshot, SessionSpecialist, SpecialistPhase } from '@shared/types'
import { adjustmentLabels } from '@shared/adaptiveWork'
import { rankLabel } from '@shared/workOrder'

/** Show one explanation only when the controller recorded an actual change. */
export function specialistChangeReason(item: SessionSpecialist): string | undefined {
  if (item.adjustment) return adjustmentLabels[item.adjustment]
  if (item.priorityReason) return rankLabel(item.priorityReason)
  return undefined
}

const PHASE_LABEL: Record<SpecialistPhase, string> = {
  preparing: 'Preparing',
  ready: 'Ready to start',
  starting: 'Starting',
  running: 'Working',
  checking: 'Lead is checking',
  retry: 'Ready to retry',
  accepted: 'Accepted by lead',
  retired: 'Retired',
  blocked: 'Blocked'
}

export function specialistStatus(specialist: SessionSpecialist): string {
  if (specialist.conditional && ['ready', 'retry'].includes(specialist.phase)) return 'Awaiting lead review'
  return specialist.phase === 'preparing' && specialist.waitingOn.length > 0
    ? 'Waiting on a step'
    : PHASE_LABEL[specialist.phase]
}

const ACTIVE_SIGNAL: Partial<Record<SpecialistPhase, string>> = {
  preparing: 'The lead is preparing a specialist',
  ready: 'A specialist is ready to start',
  starting: 'A specialist is starting',
  running: 'A specialist is working',
  checking: 'The lead is checking a result',
  retry: 'A specialist is ready to retry'
}

export function specialistAttempt(item: SessionSpecialist, id: string): string | undefined {
  const index = item.workers?.indexOf(id) ?? -1
  return index >= 0 && (item.workers?.length ?? 0) > 1 ? `Attempt ${index + 1}` : undefined
}

export function specialistLabel(item: SessionSpecialist, id: string): string {
  return [item.name, specialistAttempt(item, id)].filter(Boolean).join(' · ')
}

function activeSignal(item: SessionSpecialist): string | undefined {
  if (item.conditional && ['ready', 'retry'].includes(item.phase)) return 'The lead is reviewing the handoff'
  if (item.phase === 'preparing' && item.waitingOn.length > 0) return 'A specialist is waiting on a plan step'
  return ACTIVE_SIGNAL[item.phase]
}

/** Count logical assignments separately from attempts, including drafts
 * that never took a worker slot. Keep a single readable line at dock width. */
export function specialistSummary(loop: SessionLoopSnapshot): string {
  const started = loop.specialists.filter(s => s.attempts > 0).length
  const prepared = loop.specialists.filter(s => !s.attempts && s.phase !== 'retired').length
  const retries = loop.specialists.reduce((n, s) => n + Math.max(0, s.attempts - 1), 0)
  if (prepared && !started) return `${prepared} specialist${prepared === 1 ? '' : 's'} prepared`
  return [
    started && `${started} specialist${started === 1 ? '' : 's'}`,
    prepared && `${prepared} prepared`,
    retries && `${retries} ${retries === 1 ? 'retry' : 'retries'}`,
    loop.reuses && (loop.reuses === 1 ? 'Method reused' : `Method reused ${loop.reuses} times`)
  ].filter(Boolean).join(' · ') || 'No specialists launched'
}

/** One sentence for the existing Plan strip, based on the most recently updated work that can still progress. */
export function specialistSignal(loop?: SessionLoopSnapshot, ended = false): string | undefined {
  if (!loop?.specialists.length) return undefined
  if (!ended) {
    const current = loop.specialists
      .filter((item) => activeSignal(item))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (current) return activeSignal(current)
    if (loop.specialists.some(({ phase }) => phase === 'blocked')) return 'A specialist is blocked'
  }
  if (loop.reuses > 0) return loop.reuses === 1 ? 'The team reused a method' : `The team reused earlier work ${loop.reuses} times`
  if (loop.specialists.some(({ phase }) => phase === 'accepted')) return 'The lead accepted specialist work'
  return ended ? 'Specialists were prepared for this session' : 'Specialist work was retired'
}
