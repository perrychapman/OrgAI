import { describe, expect, it } from 'vitest'
import type { ProjectMemory } from '@shared/projectMemory'
import { memoryReview, practiceEvidence } from './projectMemoryView'

describe('project memory descriptions', () => {
  it('stays quiet on a routine assignment and labels only the action taken', () => {
    const prior = { steps: [], sources: 1, examples: 2, corrections: 0 }
    expect(practiceEvidence({ ...prior, examples:0 })).toBe('')
    expect(practiceEvidence(undefined)).toBe('')
    expect(practiceEvidence(prior)).toBe('Reused a prior check')
    expect(practiceEvidence({ ...prior, reason:'feedback' })).toBe('Applied previous feedback')
    expect(practiceEvidence({ ...prior, reason:'changed' })).toBe('Sources changed')
    expect(practiceEvidence({ ...prior, reason:'changed' }, true)).toBe('Rechecked changed sources')
  })

  it('summarizes final decisions without counting attempts twice', () => {
    const memory: ProjectMemory = { kind: 'code', complexity: 'standard', scope: '', topics: [], anchors: [], steps: [], result: 'rejected', applied: false }
    expect(memoryReview([memory])).toBe('No checks accepted by the lead')
    expect(memoryReview([memory,{ ...memory, result:'revised' }])).toBe('1 check accepted by the lead · 1 revised')
    expect(memoryReview([{ ...memory, result:'accepted' }])).toBe('1 check accepted by the lead')
  })
})
