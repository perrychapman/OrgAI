import { describe, expect, it } from 'vitest'
import { previousTrendsSpan, rangeSince, trendsPeriodWords, trendsPreviousWords, trendsRunning, usagePeriodOfRange } from './trends'

const NOW = new Date(2026, 11, 10, 14, 0).getTime()

describe('Trends change lines and the Usage link (P2)', () => {
  it('the period before starts the same length earlier and is cut at the same point while the range runs', () => {
    const p = previousTrendsSpan({ kind: 'days', days: 30 }, NOW)
    // 30 days from 11 Nov to 10 Dec 14:00; the 30 before start on 12 Oct and stop at the same point, 10 Nov 14:00.
    expect(p.since).toBe(new Date(2026, 9, 12).getTime())
    expect(p.until).toBe(new Date(2026, 10, 10, 14, 0).getTime())
    expect(p.until).toBeLessThanOrEqual(rangeSince(NOW, 30))
    // A running month compares with the same days of the month before; a closed month with all of it.
    expect(previousTrendsSpan({ kind: 'month', month: '2026-12' }, NOW)).toEqual({ since: new Date(2026, 10, 1).getTime(), until: new Date(2026, 10, 10, 14, 0).getTime() })
    expect(previousTrendsSpan({ kind: 'month', month: '2026-03' }, NOW)).toEqual({ since: new Date(2026, 1, 1).getTime(), until: new Date(2026, 2, 1).getTime() })
    expect(trendsPreviousWords({ kind: 'month', month: '2026-12' }, NOW)).toBe('the same days last month')
  })
  it('words', () => {
    expect(trendsPreviousWords({ kind: 'days', days: 7 })).toBe('the 7 days before')
    expect(trendsPreviousWords({ kind: 'month', month: '2026-11' }, NOW)).toBe('the month before')
    expect(trendsPeriodWords({ kind: 'days', days: 90 })).toBe('in the last 90 days')
  })
  it('opens Usage on one of its four periods', () => {
    expect(usagePeriodOfRange({ kind: 'days', days: 7 }, NOW)).toEqual({ kind: 'days', days: 7 })
    expect(usagePeriodOfRange({ kind: 'days', days: 30 }, NOW)).toEqual({ kind: 'this-month' })
    expect(usagePeriodOfRange({ kind: 'month', month: '2026-11' }, NOW)).toEqual({ kind: 'last-month' })
    expect(usagePeriodOfRange({ kind: 'month', month: '2026-12' }, NOW)).toEqual({ kind: 'this-month' })
  })
  it('a range runs while its last bucket is today', () => {
    expect(trendsRunning({ kind: 'days', days: 7 }, NOW)).toBe(true)
    expect(trendsRunning({ kind: 'month', month: '2026-12' }, NOW)).toBe(true)
    expect(trendsRunning({ kind: 'month', month: '2026-11' }, NOW)).toBe(false)
  })
})
