// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { stepDuration } from './RunDetailTabs'

// Walk M8: a finished step shows how long it took, the running step how long so far, and a step with a missing time shows
// nothing: never "0s" for unknown.
describe('stepDuration', () => {
  const T0 = 1_000_000
  it('a finished step reads its duration from startedAt and endedAt', () => {
    expect(stepDuration({ status: 'done', startedAt: T0, endedAt: T0 + 72_000 })).toMatch(/1m/)
    expect(stepDuration({ status: 'skipped', startedAt: T0, endedAt: T0 + 5_000 })).toMatch(/5s/)
  })
  it('the running step reads its elapsed time so far', () => {
    expect(stepDuration({ status: 'in_progress', startedAt: T0 }, T0 + 4 * 60_000)).toMatch(/4m.*so far/)
  })
  it('says nothing when a time is missing, never 0s', () => {
    expect(stepDuration({ status: 'done' })).toBeNull()
    expect(stepDuration({ status: 'done', endedAt: T0 })).toBeNull()
    expect(stepDuration({ status: 'done', startedAt: T0 })).toBeNull()
    expect(stepDuration({ status: 'pending' })).toBeNull()
    expect(stepDuration({ status: 'blocked', startedAt: T0 })).toBeNull()
  })
})
