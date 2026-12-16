import { describe, expect, it } from 'vitest'
import type { RunUsage, UsageOverviewRow } from '@shared/types'
import { chartBucket, chartSlots, changeLine, columnSeries, columnSlots, hourTrend, lanesFromMedians, monthMeter, pointFigures, previousCut, statChanges, xLabels } from './usageBoard'
import { bucketEnd, bucketPickOf, defaultUsageFilters, foldRows, periodSpan, pageFilters, pagePeriod, previousPeriodWords, previousSpan, periodLabel, periodWord } from './usageOverview'
import { costTotalLine } from '@shared/view/costFormat'

const NOW = new Date(2026, 11, 10, 14, 20).getTime()
const f0 = defaultUsageFilters()
const conn = (id: string | null): string => id ?? 'Unknown connection'

function usage(over: Partial<RunUsage> = {}): RunUsage {
  return {
    tokens: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 },
    costUsd: 1,
    costSource: 'computed',
    models: [{ model: 'sonnet-x', tokens: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 }, costUsd: 1, priceSource: 'builtin' }],
    roles: [],
    wallMs: 60_000,
    turns: 2,
    toolCalls: 1,
    retries: 0,
    agents: 1,
    agentsWithoutResult: 0,
    noResultTokens: 0,
    nudges: 0,
    waitingMs: 0,
    limitHoldMs: 0,
    idleMs: 0,
    updatedAt: NOW,
    ...over
  }
}

function row(id: string, startedAt: number, over: Partial<UsageOverviewRow> = {}): UsageOverviewRow {
  return { runId: id, kind: 'work', status: 'finished', prompt: id, startedAt, usage: usage(), projectId: 'p1', projectName: 'Billing', projectKind: 'code', connection: 'anthropic', ...over }
}

const at = (h: number, m = 0, d = 10): number => new Date(2026, 11, d, h, m).getTime()
const unpriced = (over: Partial<RunUsage> = {}): RunUsage => usage({ costUsd: null, costSource: 'unknown', models: [{ model: 'mystery', tokens: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0 }, costUsd: null, priceSource: 'unknown' }], ...over })

describe('periods (P2)', () => {
  it('Today runs from local midnight; its previous period is yesterday', () => {
    const s = periodSpan({ kind: 'today' }, NOW)
    expect(s.since).toBe(new Date(2026, 11, 10).getTime())
    expect(s.days).toBe(1)
    const p = previousSpan({ kind: 'today' }, NOW)
    expect(p).toEqual({ since: new Date(2026, 11, 9).getTime(), until: new Date(2026, 11, 10).getTime(), days: 1 })
  })
  it('Week is the last 7 days including today; Month is month to date', () => {
    expect(periodSpan({ kind: 'days', days: 7 }, NOW).since).toBe(new Date(2026, 11, 4).getTime())
    expect(periodSpan({ kind: 'this-month' }, NOW).since).toBe(new Date(2026, 11, 1).getTime())
    expect(periodSpan({ kind: 'last-month' }, NOW)).toMatchObject({ since: new Date(2026, 10, 1).getTime(), until: new Date(2026, 11, 1).getTime() })
  })
  it('words: change lines, hero word and labels', () => {
    expect(previousPeriodWords({ kind: 'today' }, NOW)).toBe('yesterday by this time')
    expect(previousPeriodWords({ kind: 'days', days: 7 }, NOW)).toBe('the 7 days before')
    expect(previousPeriodWords({ kind: 'this-month' }, NOW)).toBe('the same days last month')
    expect(previousPeriodWords({ kind: 'last-month' }, NOW)).toBe('October')
    expect(periodWord({ kind: 'today' })).toBe('today, by the hour')
    expect(periodLabel({ kind: 'today' }, NOW)).toBe('Today, 10 Dec')
  })
  it('maps retired periods onto the four: 30 days and months to Month, a picked day in last month to Last month', () => {
    expect(pagePeriod({ kind: 'days', days: 30 }, NOW)).toEqual({ kind: 'this-month' })
    expect(pagePeriod({ kind: 'months', from: '2026-09', to: '2026-10' }, NOW)).toEqual({ kind: 'this-month' })
    expect(pagePeriod({ kind: 'days', days: 30 }, NOW, new Date(2026, 10, 20).getTime())).toEqual({ kind: 'last-month' })
    const f = { ...f0, period: { kind: 'days' as const, days: 7 as const } }
    expect(pageFilters(f, NOW)).toBe(f)
    expect(pageFilters({ ...f0, period: { kind: 'days', days: 30 }, bucket: 'month' }, NOW)).toMatchObject({ period: { kind: 'this-month' }, bucket: null })
  })
})

describe('Today by the hour (B2)', () => {
  it('folds each run into the local hour it started, unknown cost kept unknown', () => {
    const rows = [row('a', at(9, 5)), row('b', at(9, 55)), row('c', at(13, 1), { usage: unpriced() })]
    const f = { ...f0, period: { kind: 'today' as const } }
    expect(chartBucket(f, NOW)).toBe('hour')
    const t = hourTrend(rows, f, conn)
    expect(t.map((p) => [new Date(p.start).getHours(), p.runs])).toEqual([
      [9, 2],
      [13, 1]
    ])
    expect(t[1]!.costUsd).toBeNull()
    expect(t[1]!.costUnknownRuns).toBe(1)
    const slots = chartSlots(t, periodSpan(f.period, NOW), 'hour')
    // 00:00 to the current hour (14:00): 15 slots; later hours are not drawn.
    expect(slots).toHaveLength(15)
    expect(slots[9]!.point?.runs).toBe(2)
    expect(slots[14]!.point).toBeNull()
    expect(xLabels(slots, 'hour', f.period)).toEqual(['00:00', '04:00', '07:00', '11:00', 'Now'])
  })
  it('sums to the same totals as the day fold (the rule main uses for days)', () => {
    const rows = [row('a', at(1)), row('b', at(9, 30), { usage: unpriced() }), row('c', at(23, 59)), row('d', at(12), { usage: usage({ costUsd: 2.5 }) })]
    const byHour = foldRows(rows, f0, 'hour', conn).trend
    const byDay = foldRows(rows, f0, 'day', conn).trend
    expect(byHour.reduce((n, p) => n + p.runs, 0)).toBe(byDay[0]!.runs)
    expect(byHour.reduce((n, p) => n + (p.costUsd ?? 0), 0)).toBeCloseTo(byDay[0]!.costUsd ?? 0)
    expect(byHour.reduce((n, p) => n + p.costUnknownRuns, 0)).toBe(byDay[0]!.costUnknownRuns)
  })
  it('hour starts come from local time: every instant of every day of the year falls in one of that day\'s hour slots (daylight saving safe)', () => {
    for (let d = new Date(2026, 0, 1); d.getFullYear() === 2026; d.setDate(d.getDate() + 1)) {
      const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
      const starts: number[] = []
      for (let s = midnight; s < next && starts.length <= 30; s = bucketEnd(s, 'hour')) starts.push(s)
      // One slot per local clock hour: 24, or 23 on the spring-forward day; a repeated autumn hour folds into its label.
      const labels = new Set(starts.map((s) => new Date(s).getHours()))
      expect(starts.length).toBe(labels.size)
      expect(starts.length).toBeGreaterThanOrEqual(23)
      expect(starts.length).toBeLessThanOrEqual(24)
      const set = new Set(starts)
      for (let t = midnight; t < next; t += 15 * 60_000) expect(set.has(bucketPickOf({ start: t }, 'hour').start)).toBe(true)
    }
  })
})

describe('Columns input', () => {
  it('stacks the series, keeps unknown slots hatched and empty slots empty', () => {
    const rows = [row('a', at(9)), row('b', at(9), { projectId: 'p2', projectName: 'Docs', usage: unpriced() }), row('c', at(11), { projectId: 'p3', projectName: 'Ops' })]
    const series = new Map([
      ['p1', 0],
      ['p2', 1]
    ])
    const slots = chartSlots(foldRows(rows, f0, 'hour', conn).trend, { since: at(9), until: at(12) }, 'hour')
    const cols = columnSlots(slots, series, 'cost', 'hour')
    expect(cols.map((c) => c.state)).toEqual(['partial', 'empty', 'known'])
    expect(cols[0]!.segments.find((s) => s.key === 'p2')?.state).toBe('unknown')
    expect(cols[2]!.segments[0]!.key).toBe('other')
    expect(columnSeries([{ projectId: 'p1', projectName: 'Billing' }, { projectId: 'p3', projectName: 'Ops' }], series)).toEqual([
      { key: 'p1', name: 'Billing', index: 0 },
      { key: 'other', name: 'Other (1 project)', index: -1 }
    ])
    // A slot of unpriced runs is never "$0".
    expect(costTotalLine({ costUsd: null, costSource: 'unknown' }, 1)).toBe('Not priced · 1 run')
  })
  it('labels the last tick by where now is', () => {
    const days = chartSlots([], { since: new Date(2026, 11, 1).getTime(), until: NOW }, 'day')
    expect(xLabels(days, 'day', { kind: 'this-month' }).at(-1)).toBe('Today')
    const nov = chartSlots([], { since: new Date(2026, 10, 1).getTime(), until: new Date(2026, 11, 1).getTime() }, 'day')
    expect(xLabels(nov, 'day', { kind: 'last-month' })).toEqual(['1 Nov', '8 Nov', '16 Nov', '23 Nov', '30 Nov'])
  })
})

describe('change lines at the same point (section 5 item 5)', () => {
  it('compares every figure with the earlier period cut at the same time of day', () => {
    const today = [row('a', at(9)), row('b', at(10))]
    const yesterday = [row('y1', at(8, 0, 9)), row('y2', at(20, 0, 9), { usage: usage({ costUsd: 5 }) })]
    const c = statChanges({ rows: today, lowerBound: false, previousRows: yesterday, previousTruncated: false, previousSpan: previousSpan({ kind: 'today' }, NOW), period: { kind: 'today' }, model: null, picked: false, words: 'yesterday by this time', now: NOW })
    // Yesterday up to 14:20 had one run ($1): the 20:00 run is after the point.
    expect(c.runs).toEqual({ dir: 'up', text: '+1 vs yesterday by this time' })
    expect(c.cost).toEqual({ dir: 'up', text: '+$1.00 vs yesterday by this time' })
    expect(c.perRun).toEqual({ dir: 'same', text: 'Level with yesterday by this time' })
    expect(previousCut({ kind: 'today' }, previousSpan({ kind: 'today' }, NOW), NOW).until).toBe(at(14, 20, 9))
  })
  it('does not compare a lower bound, unpriced cost, a picked bucket or an empty earlier period', () => {
    const base = { previousTruncated: false, previousSpan: previousSpan({ kind: 'today' }, NOW), period: { kind: 'today' as const }, model: null, words: 'w', now: NOW }
    const cur = [row('a', at(9))]
    expect(statChanges({ ...base, rows: cur, lowerBound: true, previousRows: [row('y', at(8, 0, 9))], picked: false }).tokens).toBeNull()
    expect(statChanges({ ...base, rows: cur, lowerBound: false, previousRows: [row('y', at(8, 0, 9))], picked: true }).tokens).toBeNull()
    const un = statChanges({ ...base, rows: [row('a', at(9), { usage: unpriced() })], lowerBound: false, previousRows: [row('y', at(8, 0, 9))], picked: false })
    expect(un.cost).toBeNull()
    expect(un.costNote).toBe('Not compared with w: some usage is not priced.')
    expect(un.tokens).not.toBeNull()
    expect(statChanges({ ...base, rows: cur, lowerBound: false, previousRows: [], picked: false }).costNote).toBe('No runs in w to compare.')
  })
  it('never counts an unpriced run as zero cost', () => {
    const f = pointFigures([row('a', at(9), { usage: unpriced() }), row('b', at(10))], null)
    expect(f.costExact).toBe(false)
    expect(f.costUsd).toBe(1)
    expect(f.medianCost).toBe(1)
    expect(changeLine(2, 3, 'w', String)).toEqual({ dir: 'down', text: '−1 vs w' })
  })
})

describe('hero meter (B1)', () => {
  const projects = [
    { id: 'p1', maxMonthlyUsd: 100 },
    { id: 'p2', maxMonthlyUsd: 200 },
    { id: 'p3' }
  ]
  const spend = (usd: number) => ({ costUsd: usd, costSource: 'computed' as const })
  it('uses the sum of the stored monthly caps when every project that spent has one', () => {
    const m = monthMeter({ spend: spend(72), spent: [{ projectId: 'p1' }, { projectId: 'p2' }], projects, scope: [], narrowed: false, projectedUsd: 222, closed: false })
    expect(m).toEqual({ value: 0.24, kind: 'caps', text: '24% of your $300.00 monthly caps' })
  })
  it('falls back to the projection, labelled as one, when a spender has no cap or a narrowing applies', () => {
    expect(monthMeter({ spend: spend(72), spent: [{ projectId: 'p3' }], projects, scope: [], narrowed: false, projectedUsd: 240, closed: false })).toEqual({ value: 0.3, kind: 'projection', text: '30% of the projected $240.00' })
    expect(monthMeter({ spend: spend(72), spent: [{ projectId: 'p1' }], projects, scope: [], narrowed: true, projectedUsd: null, closed: false })).toBeNull()
  })
  it('draws no percentage for an unknown or lower-bound spend', () => {
    expect(monthMeter({ spend: { costUsd: null, costSource: 'unknown' }, spent: [{ projectId: 'p1' }], projects, scope: [], narrowed: false, projectedUsd: 100, closed: false })).toBeNull()
    expect(monthMeter({ spend: { costUsd: 50, costSource: 'computed', costPartial: true }, spent: [{ projectId: 'p1' }], projects, scope: [], narrowed: false, projectedUsd: 100, closed: false })).toBeNull()
  })
  it('scopes the caps to the chosen projects and says when the caps are today\'s for a closed month', () => {
    const m = monthMeter({ spend: spend(81), spent: [{ projectId: 'p1' }], projects, scope: ['p1'], narrowed: false, projectedUsd: null, closed: true })
    expect(m?.text).toBe('81% of the $100.00 monthly cap set now')
  })
})

describe('efficiency lanes from medians (B3)', () => {
  const team = (id: string, over: Partial<RunUsage['efficiency']> = {}, rest: Partial<RunUsage> = {}): UsageOverviewRow =>
    row(id, at(9), { usage: usage({ wallMs: 600_000, efficiency: { reports: 2, firstSpawnMs: 60_000, reportSumMs: 240_000, reportBusyMs: 240_000, maxParallel: 1, tailMs: 120_000, afterLastReportMs: 120_000, ...over }, ...rest }) })
  it('needs three runs with reports', () => {
    expect(lanesFromMedians([team('a'), team('b')])).toBeNull()
  })
  it('draws the lead, the wait and reports end to end, and says it is a schematic', () => {
    const m = lanesFromMedians([team('a'), team('b'), team('c')])!
    expect(m.runs).toBe(3)
    expect(m.lanes.map((l) => l.name)).toEqual(['Lead', 'Report 1', 'Report 2'])
    expect(m.lanes[0]!.bars.map((b) => b.kind)).toEqual(['lead', 'wait', 'lead'])
    expect(m.lanes[0]!.bars[0]).toEqual({ from: 0, to: 0.1, kind: 'lead' })
    expect(m.lanes[1]!.bars[0]!.from).toBeCloseTo(0.1)
    expect(m.lanes[2]!.bars[0]!.from).toBeCloseTo(0.3)
    expect(m.sentence).toContain('not one measured run')
    expect(m.legend).not.toContain('none')
  })
  it('puts reports side by side from an overlap of 1.2 and hatches the last when agents returned nothing', () => {
    const rows = [team('a', { reportBusyMs: 120_000 }), team('b', { reportBusyMs: 120_000 }), team('c', { reportBusyMs: 120_000 }, { agentsWithoutResult: 1 })]
    const m = lanesFromMedians(rows)!
    expect(m.lanes[1]!.bars[0]!.from).toBeCloseTo(m.lanes[2]!.bars[0]!.from)
    expect(m.lanes[2]!.bars[0]!.kind).toBe('none')
    expect(m.legend).toContain('none')
  })
})
