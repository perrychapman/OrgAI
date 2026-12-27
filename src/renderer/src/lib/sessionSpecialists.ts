import type { SessionLoopSnapshot, SessionSpecialist, SpecialistPhase } from '@shared/types'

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
  return specialist.phase === 'preparing' && specialist.waitingOn.length > 0
    ? 'Waiting on prerequisites'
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

function activeSignal(item: SessionSpecialist): string | undefined {
  if (item.phase === 'preparing' && item.waitingOn.length > 0) return 'A specialist is waiting on a plan step'
  return ACTIVE_SIGNAL[item.phase]
}

/** One sentence for the existing Plan strip, based on the most recently updated work that can still progress. */
export function specialistSignal(loop?: SessionLoopSnapshot, ended = false): string | undefined {
  if (!loop?.specialists.length) return undefined
  if (!ended) {
    const current = loop.specialists
      .filter((item) => activeSignal(item))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (current) return activeSignal(current)
  }
  if (loop.reuses > 0) return loop.reuses === 1 ? 'The team reused a method' : `The team reused earlier work ${loop.reuses} times`
  if (loop.specialists.some(({ phase }) => phase === 'accepted')) return 'The lead accepted specialist work'
  if (!ended && loop.specialists.some(({ phase }) => phase === 'blocked')) return 'A specialist is blocked'
  return ended ? 'Specialists were prepared for this session' : 'Specialist work was retired'
}
