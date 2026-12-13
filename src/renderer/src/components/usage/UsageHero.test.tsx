import { describe, expect, it } from 'vitest'
import type { UsageStatus } from '@shared/types'
import type { LimitEntry } from '../limits/useLimitEntries'
import { limitRows } from './UsageHero'

// The Plan limits card cannot be seen under the mock adapter (e2e runs there), so its rows are pinned here.
const usage = (over: Partial<UsageStatus> = {}): UsageStatus =>
  ({
    authMode: 'subscription',
    available: true,
    windows: { fiveHour: { utilization: 42, resetsAt: null }, sevenDay: { utilization: 85, resetsAt: null } },
    ...over
  }) as UsageStatus

const entry = (over: Partial<LimitEntry> = {}): LimitEntry => ({ id: 'anthropic', kind: 'window', level: '', name: 'Anthropic plan', main: '', resets: '', pct: 42, title: '', usage: usage(), ...over })

describe('Plan limits rows (Usage.md section 5 item 7)', () => {
  it('lists every plan window of a connection, not only the tightest', () => {
    const rows = limitRows([entry()])
    expect(rows.map((r) => [r.value, r.level])).toEqual([
      ['42%', ''],
      ['85%', 'warn']
    ])
    expect(rows[0]!.name).toMatch(/· 5-hour window$/)
    expect(rows[1]!.name).toMatch(/· 7-day window$/)
    expect(rows[1]!.share).toBeCloseTo(0.85)
  })
  it('marks a limited window as over and words it', () => {
    const rows = limitRows([entry({ usage: usage({ status: 'rejected', limitedWindow: 'five_hour' }) })])
    expect(rows[0]).toMatchObject({ value: 'Limited', level: 'over' })
    expect(rows[0]!.sentence).toContain('limited')
  })
  it('a window with no figure is not reported, never 0%', () => {
    const rows = limitRows([entry({ usage: usage({ windows: { fiveHour: { utilization: null, resetsAt: null } } }) })])
    expect(rows[0]).toMatchObject({ value: 'Not reported', share: null })
  })
  it('a proxy budget is one row', () => {
    const rows = limitRows([entry({ id: 'proxy-1', kind: 'spend', name: 'Proxy budget', main: '$12.00 of $50.00', pct: 24, title: 'Proxy spend', usage: undefined })])
    expect(rows).toEqual([{ key: 'proxy-1:spend', name: 'Proxy budget', value: '$12.00 of $50.00', share: 0.24, level: '', sentence: 'Proxy spend' }])
  })
  it('nothing under the mock adapter or for API keys (useLimitEntries gives no entries)', () => {
    expect(limitRows([])).toEqual([])
  })
})
