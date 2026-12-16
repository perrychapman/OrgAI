import { describe, expect, it } from 'vitest'
import { NARROW_CAPS, WIDE_CAPS, capsFor } from './dashCaps'

describe('dashCaps', () => {
  it('has columns above 760 px of window width (the grid is one column at 760 and under)', () => {
    expect(capsFor(760).wide).toBe(false)
    expect(capsFor(761).wide).toBe(true)
  })
  it('keeps quarter and third spans above 1100 px', () => {
    expect(capsFor(1100).pair).toBe(false)
    expect(capsFor(1101).pair).toBe(true)
    expect(capsFor(1101).wide).toBe(true)
    expect(capsFor(760).pair).toBe(false)
  })
  it('carries the overhaul caps (narrow / wide)', () => {
    expect([NARROW_CAPS.needs, WIDE_CAPS.needs]).toEqual([3, 5])
    expect([NARROW_CAPS.setup, WIDE_CAPS.setup]).toEqual([3, 5])
    expect([NARROW_CAPS.resume, WIDE_CAPS.resume]).toEqual([4, 6])
    expect([NARROW_CAPS.schedules, WIDE_CAPS.schedules]).toEqual([4, 6])
    expect([NARROW_CAPS.todos, WIDE_CAPS.todos]).toEqual([3, 5])
    expect([NARROW_CAPS.bandRuns, WIDE_CAPS.bandRuns]).toEqual([3, 5])
    expect([NARROW_CAPS.bandAgentsPerRun, WIDE_CAPS.bandAgentsPerRun]).toEqual([4, 6])
  })
})
