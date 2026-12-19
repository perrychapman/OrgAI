import { describe, expect, it } from 'vitest'
import { runOverridesArgs } from './runOverrides'
import { preferenceBrief } from './runPreference'

describe('run preferences', () => {
  it('checks the exact boolean at the host boundary', () => {
    expect(() => runOverridesArgs({ extraVerification: 'false' })).toThrow()
    expect(runOverridesArgs({ extraVerification: false })).toEqual({ extraVerification: false })
  })
  it('keeps required checks in every mode, independently of the optional second pass', () => {
    for (const goal of ['speed', 'cost', 'balanced'] as const) {
      expect(preferenceBrief(goal, false)).toContain('required reviews')
      expect(preferenceBrief(goal, true)).toContain('a second way')
    }
  })
})
