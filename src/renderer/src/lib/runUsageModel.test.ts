import { describe, expect, it } from 'vitest'
import type { RunUsageSeries } from '@shared/types'
import { elapsedLabel, onPace, usageLanes, usageSeriesKeys, usageSlots, usageSpark, usageXLabels } from './runUsageModel'

const T0 = 1_000_000
const series: RunUsageSeries = {
  intervalMs: 30_000,
  points: [
    { at: T0 + 30_000, tokens: 100, costUsd: 0.1, agents: [{ agentId: 'root', tokens: 100, costUsd: 0.1 }] },
    { at: T0 + 60_000, tokens: 300, costUsd: null, agents: [{ agentId: 'root', tokens: 150, costUsd: 0.15 }, { agentId: 'a1', tokens: 150, costUsd: null }] }
  ]
}

describe('run usage model', () => {
  it('names the series by tokens at the last point', () => {
    const keys = usageSeriesKeys(series, (id) => id.toUpperCase())
    expect(keys.map((k) => k.key)).toEqual(['root', 'a1'])
    expect(keys[1].name).toBe('A1')
  })
  it('counts each interval from the point before; an unknown cost is unknown, never 0', () => {
    const keys = usageSeriesKeys(series, (id) => id)
    const cost = usageSlots(series, keys, 'cost', T0)
    expect(cost[0].segments[0]).toMatchObject({ key: 'root', state: 'known' })
    expect(cost[0].segments[0].value).toBeCloseTo(0.1)
    expect(cost[1].segments.find((s) => s.key === 'a1')?.state).toBe('unknown')
    expect(cost[1].state).toBe('partial')
    const tokens = usageSlots(series, keys, 'tokens', T0)
    expect(tokens[1].segments.find((s) => s.key === 'root')?.value).toBe(50)
  })
  it('labels the axis and the last live column Now', () => {
    const keys = usageSeriesKeys(series, (id) => id)
    expect(usageXLabels(usageSlots(series, keys, 'tokens', T0), T0, true)).toEqual(['1m', 'Now'])
    expect(elapsedLabel(65 * 60_000)).toBe('1h 5m')
  })
  it('leaves a gap in the cost sparkline where cost is unknown', () => {
    expect(usageSpark(series, 'cost').map((p) => p.kind)).toEqual(['known', 'gap'])
    expect(usageSpark(series, 'tokens').map((p) => p.value)).toEqual([100, 200])
  })
  it('projects pace only for a live, priced run part way through its plan', () => {
    expect(onPace({ costUsd: 1, partial: false, live: true, done: 1, total: 4 })).toBe(4)
    expect(onPace({ costUsd: 1, partial: true, live: true, done: 1, total: 4 })).toBeNull()
    expect(onPace({ costUsd: null, partial: false, live: true, done: 1, total: 4 })).toBeNull()
    expect(onPace({ costUsd: 1, partial: false, live: false, done: 1, total: 4 })).toBeNull()
    expect(onPace({ costUsd: 1, partial: false, live: true, done: 0, total: 4 })).toBeNull()
  })
  it('puts the lead first and marks an agent that returned nothing with the hatch kind', () => {
    const { lanes, axis } = usageLanes(
      [
        { id: 'a', name: 'A', mark: 'A', parentId: 'root', startedAt: T0 + 10, endedAt: T0 + 50, producedNothing: true },
        { id: 'root', name: 'Root', mark: 'R', parentId: null, startedAt: T0 }
      ],
      T0,
      T0 + 100
    )
    expect(lanes.map((l) => l.key)).toEqual(['root', 'a'])
    expect(lanes[1].bars[0]).toEqual({ from: 0.1, to: 0.5, kind: 'none' })
    expect(axis).toHaveLength(4)
  })
})
