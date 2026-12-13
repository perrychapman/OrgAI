import { describe, expect, it } from 'vitest'
import type { ProjectSpendPeriod } from '@shared/types'
import { monthMeterView } from './monthMeter'

const month = (spentUsd: number, unknownRuns = 0, runs = 3): ProjectSpendPeriod => ({ spentUsd, runs, unknownRuns, from: 0, until: 1 })

describe('monthMeterView', () => {
  it('shows no meter without a monthly limit or before the spend is read', () => {
    expect(monthMeterView(month(10), undefined)).toBeNull()
    expect(monthMeterView(month(10), 0)).toBeNull()
    expect(monthMeterView(undefined, 150)).toBeNull()
  })

  it('says the share of the limit', () => {
    expect(monthMeterView(month(61.3), 150)).toEqual({ share: 61.3 / 150, text: '40% of the $150.00 monthly limit' })
    expect(monthMeterView(month(0), 150)).toEqual({ share: 0, text: '0% of the $150.00 monthly limit' })
  })

  it('a partly priced month is a lower bound, never a plain share', () => {
    const v = monthMeterView(month(20, 2), 100)
    expect(v?.share).toBe(0.2)
    expect(v?.text).toBe('At least 20% of the $100.00 monthly limit')
  })

  it('a month with no known price has no share: unknown, never 0%', () => {
    const v = monthMeterView(month(0, 1), 100)
    expect(v?.share).toBeNull()
    expect(v?.text).not.toMatch(/0%/)
    expect(v?.text).toBe('Share of the $100.00 monthly limit not known: 1 run has no known price.')
  })

  it('a small known spend never reads as 0%', () => {
    expect(monthMeterView(month(0.4), 150)?.text).toBe('Under 1% of the $150.00 monthly limit')
    expect(monthMeterView(month(0.4, 1), 150)?.text).toBe('Under 1% of the $150.00 monthly limit, plus 1 run with no known price')
  })

  it('over the limit reads above 100%', () => {
    expect(monthMeterView(month(120), 100)?.text).toBe('120% of the $100.00 monthly limit')
  })
})
