import { describe, expect, it } from 'vitest'
import { runOverridesArgs } from './runOverrides'
import { preferenceBrief } from './runPreference'

describe('run preferences', () => {
  it('checks the whole-minute target and exact boolean at the host boundary', () => {
    for (const targetMinutes of [0, -1, 0.5, 1441, Infinity, '20']) expect(() => runOverridesArgs({ targetMinutes })).toThrow()
    expect(() => runOverridesArgs({ extraVerification: 'false' })).toThrow()
    expect(runOverridesArgs({ targetMinutes: 1440, extraVerification: false })).toEqual({ targetMinutes: 1440, extraVerification: false })
  })
  it('keeps required checks in every mode, independently of the optional second pass', () => {
    for (const goal of ['speed', 'cost', 'balanced'] as const) {
      expect(preferenceBrief(goal, false)).toContain('required reviews')
      expect(preferenceBrief(goal, true, 1000)).toContain('1970-01-01T00:00:01.000Z')
      expect(preferenceBrief(goal, true)).toContain('a second way')
    }
  })
})
