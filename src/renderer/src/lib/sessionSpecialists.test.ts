import { describe, expect, it } from 'vitest'
import type { SessionSpecialist, SpecialistPhase } from '@shared/types'
import { specialistChangeReason, specialistLabel, specialistSignal, specialistStatus, specialistSummary } from './sessionSpecialists'

function specialist(phase: SpecialistPhase, updatedAt = 1): SessionSpecialist {
  return { id: 's' + updatedAt, name: 'Reviewer', role: 'reviewer', objective: 'Check the totals',
    check: 'Compare sources', phase, waitingOn: [], attempts: 1, revision: 1, updatedAt }
}

describe('Plan specialist signal', () => {
  it('shows one reason only when work changed', () => {
    const item = specialist('preparing')
    expect(specialistChangeReason(item)).toBeUndefined()
    expect(specialistChangeReason({ ...item, priorityReason: 'focus' })).toBe('Advances the current goal')
    expect(specialistChangeReason({ ...item, priorityReason: 'focus', adjustment: 'conflict' }))
      .toBe('Sources disagree')
  })
  it('leaves the Plan strip as it is before any specialist is prepared', () => {
    expect(specialistSignal({ specialists: [], methods: 0, reuses: 0 })).toBeUndefined()
  })

  it('talks about the latest work that can progress, with a distinct dependency status', () => {
    const waiting = { ...specialist('preparing', 2), waitingOn: ['p1'] }
    const loop = { specialists: [specialist('running'), waiting, specialist('retired', 3)], methods: 0, reuses: 0 }
    expect(specialistSignal(loop)).toBe('A specialist is waiting on a plan step')
    expect(specialistStatus(waiting)).toBe('Waiting on a step')
  })

  it('distinguishes an unlaunched draft and a lead decision from work that ran', () => {
    const ready = { ...specialist('ready'), conditional: true as const, attempts: 0 }
    const summary = { specialists: [ready, { ...specialist('accepted', 2), attempts: 2 }], methods: 1, reuses: 1 }
    expect(specialistStatus(ready)).toBe('Awaiting lead review')
    expect(specialistSignal(summary)).toContain('reviewing the handoff')
    expect(specialistSummary(summary)).toBe('1 specialist · 1 prepared · 1 retry · Method reused')
    expect(specialistSignal({ ...summary, specialists: [specialist('blocked')] })).toContain('blocked')
  })

  it('labels lead acceptance and accurately summarizes completed method reuse', () => {
    const accepted = specialist('accepted')
    expect(specialistStatus(accepted)).toBe('Accepted by lead')
    expect(specialistSignal({ specialists: [accepted], methods: 1, reuses: 1 })).toBe('The team reused a method')
  })

  it('keeps the attempt identity consistent on the canvas and in Agents', () => {
    const retry = { ...specialist('accepted'), attempts: 2, workers: ['first', 'second'] }
    expect(specialistLabel(retry, 'first')).toBe('Reviewer · Attempt 1')
    expect(specialistLabel(retry, 'second')).toBe('Reviewer · Attempt 2')
    expect(specialistLabel({ ...retry, workers: ['first'] }, 'first')).toBe('Reviewer')
  })

  it('describes a saved ended session without implying an unfinished worker is active', () => {
    const loop = { specialists: [specialist('checking')], methods: 0, reuses: 0 }
    expect(specialistSignal(loop, true)).toBe('Specialists were prepared for this session')
  })
})
