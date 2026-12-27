import { describe, expect, it } from 'vitest'
import type { SessionSpecialist, SpecialistPhase } from '@shared/types'
import { specialistSignal, specialistStatus } from './sessionSpecialists'

function specialist(phase: SpecialistPhase, updatedAt = 1): SessionSpecialist {
  return { id: 's' + updatedAt, name: 'Reviewer', role: 'reviewer', objective: 'Check the totals',
    check: 'Compare sources', phase, waitingOn: [], attempts: 1, revision: 1, updatedAt }
}

describe('Plan specialist signal', () => {
  it('leaves the Plan strip as it is before any specialist is prepared', () => {
    expect(specialistSignal({ specialists: [], methods: 0, reuses: 0 })).toBeUndefined()
  })

  it('talks about the latest work that can progress, with a distinct dependency status', () => {
    const waiting = { ...specialist('preparing', 2), waitingOn: ['p1'] }
    const loop = { specialists: [specialist('running'), waiting, specialist('retired', 3)], methods: 0, reuses: 0 }
    expect(specialistSignal(loop)).toBe('A specialist is waiting on a plan step')
    expect(specialistStatus(waiting)).toBe('Waiting on prerequisites')
  })

  it('labels lead acceptance and accurately summarizes completed method reuse', () => {
    const accepted = specialist('accepted')
    expect(specialistStatus(accepted)).toBe('Accepted by lead')
    expect(specialistSignal({ specialists: [accepted], methods: 1, reuses: 1 })).toBe('The team reused a method')
  })

  it('describes a saved ended session without implying an unfinished worker is active', () => {
    const loop = { specialists: [specialist('checking')], methods: 0, reuses: 0 }
    expect(specialistSignal(loop, true)).toBe('Specialists were prepared for this session')
  })
})
