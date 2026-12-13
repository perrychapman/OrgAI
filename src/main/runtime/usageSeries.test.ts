import { describe, expect, it } from 'vitest'
import {
  RUN_USAGE_SAMPLE_INTERVAL_MS as IV,
  RUN_USAGE_SERIES_MAX_AGENTS,
  RUN_USAGE_SERIES_MAX_POINTS,
  type AgentInstance,
  type RunUsagePoint,
  type RunUsageSeries
} from '@shared/types'
import { appendUsagePoint, cleanUsageSeries, sameUsage, usagePointOf } from './usageSeries'

function agent(id: string, input: number, costUsd: number | null, partial = false): AgentInstance {
  return {
    id,
    usage: {
      tokens: { input, output: 0, cacheRead: 0, cacheWrite: 0 },
      models: [],
      costUsd,
      costSource: costUsd === null ? 'unknown' : 'computed',
      ...(partial ? { costPartial: true as const } : {}),
      turns: 1,
      toolCalls: 0,
      retries: 0
    }
  } as unknown as AgentInstance
}

const run = (input: number, costUsd: number | null, costPartial?: true) => ({
  tokens: { input, output: 0, cacheRead: 0, cacheWrite: 0 },
  costUsd,
  ...(costPartial ? { costPartial } : {})
})

const pt = (at: number, tokens: number, costUsd: number | null = tokens / 100): RunUsagePoint => ({
  at,
  tokens,
  costUsd,
  agents: []
})

describe('usagePointOf', () => {
  it('keeps unknown cost null at run and agent level, never 0', () => {
    const p = usagePointOf([agent('a', 100, null)], run(100, null), 5)
    expect(p.costUsd).toBeNull()
    expect(p.agents[0]).toEqual({ agentId: 'a', tokens: 100, costUsd: null })
    expect(p).not.toHaveProperty('costPartial')
    expect(p).not.toHaveProperty('other')
  })

  it('skips agents with no usage or nothing spent', () => {
    const none = { id: 'x' } as AgentInstance
    const p = usagePointOf([none, agent('z', 0, 0), agent('a', 10, 0.1)], run(10, 0.1), 1)
    expect(p.agents.map((a) => a.agentId)).toEqual(['a'])
  })

  it('carries partial', () => {
    const p = usagePointOf([agent('a', 10, 0.5, true)], run(10, 0.5, true), 1)
    expect(p.costPartial).toBe(true)
    expect(p.agents[0]!.costPartial).toBe(true)
  })

  it('caps agents, sorts by tokens then id and sums the rest in other', () => {
    const list = Array.from({ length: 11 }, (_, i) => agent(`a${String(i).padStart(2, '0')}`, i < 2 ? 500 : 100 + i, 1))
    const p = usagePointOf(list, run(5000, 11), 1)
    expect(p.agents).toHaveLength(RUN_USAGE_SERIES_MAX_AGENTS)
    expect(p.agents[0]!.agentId).toBe('a00')
    expect(p.agents[1]!.agentId).toBe('a01')
    expect(p.agents[2]!.tokens).toBeGreaterThanOrEqual(p.agents[3]!.tokens)
    expect(p.other).toEqual({ agents: 3, tokens: 102 + 103 + 104, costUsd: 3 })
  })

  it('other: null when all unknown, partial when mixed', () => {
    const base = Array.from({ length: 8 }, (_, i) => agent(`b${i}`, 1000, 1))
    const allUnknown = usagePointOf([...base, agent('c1', 5, null), agent('c2', 4, null)], run(1, 1), 1)
    expect(allUnknown.other).toEqual({ agents: 2, tokens: 9, costUsd: null })
    const mixed = usagePointOf([...base, agent('c1', 5, null), agent('c2', 4, 0.2)], run(1, 1), 1)
    expect(mixed.other).toEqual({ agents: 2, tokens: 9, costUsd: 0.2, costPartial: true })
  })
})

describe('sameUsage', () => {
  it('ignores at, sees everything else', () => {
    const a = usagePointOf([agent('a', 10, 1)], run(10, 1), 1)
    expect(sameUsage(a, { ...a, at: 99 })).toBe(true)
    expect(sameUsage(a, { ...a, tokens: 11 })).toBe(false)
    expect(sameUsage(a, { ...a, costUsd: null })).toBe(false)
    expect(sameUsage(a, { ...a, costPartial: true })).toBe(false)
    expect(sameUsage(a, usagePointOf([agent('a', 11, 1)], run(10, 1), 1))).toBe(false)
    expect(sameUsage(a, { ...a, other: { agents: 1, tokens: 1, costUsd: 0 } })).toBe(false)
  })
})

describe('appendUsagePoint', () => {
  it('starts a series', () => {
    const s = appendUsagePoint(undefined, pt(0, 10))
    expect(s).toEqual({ intervalMs: IV, points: [pt(0, 10)] })
  })

  it('skips same usage and too-close points, without mutating', () => {
    const s = appendUsagePoint(undefined, pt(0, 10))!
    const frozen = JSON.stringify(s)
    expect(appendUsagePoint(s, pt(IV * 2, 10))).toBeUndefined()
    expect(appendUsagePoint(s, pt(IV - 1, 20))).toBeUndefined()
    const next = appendUsagePoint(s, pt(IV, 20))!
    expect(next.points).toHaveLength(2)
    expect(JSON.stringify(s)).toBe(frozen)
  })

  it('appends a final point even when close, unless usage is the same', () => {
    const s = appendUsagePoint(undefined, pt(0, 10))!
    expect(appendUsagePoint(s, pt(5, 20), { final: true })!.points).toHaveLength(2)
    expect(appendUsagePoint(s, pt(5, 10), { final: true })).toBeUndefined()
  })

  it('a final point in the same millisecond replaces the last one, so a stored series still cleans whole', () => {
    const s = appendUsagePoint(appendUsagePoint(undefined, pt(0, 10))!, pt(30_000, 20))!
    const out = appendUsagePoint(s, pt(30_000, 35), { final: true })!
    expect(out.points.map((p) => [p.at, p.tokens])).toEqual([[0, 10], [30_000, 35]])
    expect(cleanUsageSeries(JSON.parse(JSON.stringify(out)))).toEqual(out)
  })

  it('thins on overflow: first and last kept, interval doubles, cap holds over 10000 appends', () => {
    let s: RunUsageSeries | undefined
    for (let i = 0; i < 10_000; i++) {
      const next = appendUsagePoint(s, pt(i * IV, i + 1))
      if (next) s = next
      expect(s!.points.length).toBeLessThanOrEqual(RUN_USAGE_SERIES_MAX_POINTS)
    }
    expect(s!.points[0]!.tokens).toBe(1)
    expect(s!.points[s!.points.length - 1]!.tokens).toBeGreaterThan(9_000)
    expect(s!.intervalMs).toBeGreaterThan(IV)
    expect(s!.intervalMs % IV).toBe(0)
    const ats = s!.points.map((p) => p.at)
    expect(ats).toEqual([...ats].sort((a, b) => a - b))
  })

  it('thins exactly once at 121 points', () => {
    let s: RunUsageSeries | undefined
    for (let i = 0; i <= RUN_USAGE_SERIES_MAX_POINTS; i++) s = appendUsagePoint(s, pt(i * IV, i + 1)) ?? s
    expect(s!.intervalMs).toBe(IV * 2)
    expect(s!.points[0]!.at).toBe(0)
    expect(s!.points[s!.points.length - 1]!.at).toBe(RUN_USAGE_SERIES_MAX_POINTS * IV)
    expect(s!.points).toHaveLength(61)
  })
})

describe('cleanUsageSeries', () => {
  it('rejects junk', () => {
    for (const v of [undefined, null, 5, 'x', [], {}, { points: 'no' }, { points: [] }, { points: [null, 1, {}] }]) {
      expect(cleanUsageSeries(v)).toBeUndefined()
    }
  })

  it('drops bad points, non-ascending times and bad agents', () => {
    const good = pt(10, 5)
    const s = cleanUsageSeries({
      intervalMs: 'x',
      points: [
        { ...good, at: -1 },
        { ...good, tokens: NaN },
        { ...good, costUsd: undefined },
        { ...good, costUsd: -2 },
        good,
        { ...pt(5, 6) },
        { ...pt(20, 7), agents: [{ agentId: 'x'.repeat(201), tokens: 1, costUsd: 1 }, { agentId: 'ok', tokens: 1, costUsd: null }, { agentId: 'n', tokens: -1, costUsd: 1 }] }
      ]
    })!
    expect(s.intervalMs).toBe(IV)
    expect(s.points.map((p) => p.at)).toEqual([10, 20])
    expect(s.points[1]!.agents).toEqual([{ agentId: 'ok', tokens: 1, costUsd: null }])
  })

  it('caps agents per point and thins an over-long series, keeping newest and oldest', () => {
    const agents = Array.from({ length: 20 }, (_, i) => ({ agentId: `a${i}`, tokens: 1, costUsd: 1 }))
    const points = Array.from({ length: 500 }, (_, i) => ({ ...pt(i, i + 1), agents }))
    const s = cleanUsageSeries({ intervalMs: IV, points })!
    expect(s.points.length).toBeLessThanOrEqual(RUN_USAGE_SERIES_MAX_POINTS)
    expect(s.points[0]!.at).toBe(0)
    expect(s.points[s.points.length - 1]!.at).toBe(499)
    expect(s.points.every((p) => p.agents.length === RUN_USAGE_SERIES_MAX_AGENTS)).toBe(true)
    expect(s.intervalMs).toBeGreaterThan(IV)
  })

  it('accepts its own output', () => {
    let s: RunUsageSeries | undefined
    const list = Array.from({ length: 10 }, (_, i) => agent(`a${i}`, 100 - i, i === 9 ? null : 1))
    for (let i = 0; i < 300; i++) {
      s = appendUsagePoint(s, usagePointOf(list, run(1000 + i, i % 2 ? null : 3, i % 3 ? undefined : true), i * IV)) ?? s
    }
    expect(cleanUsageSeries(JSON.parse(JSON.stringify(s)))).toEqual(s)
  })
})

describe('size', () => {
  // Measured worst case (64-char ids, 9-digit floats, every partial flag): about 146 KB, so the pinned bound is 160 KB.
  it('a full series stays under 160 KB and survives structuredClone', () => {
    const points: RunUsagePoint[] = Array.from({ length: RUN_USAGE_SERIES_MAX_POINTS }, (_, i) => ({
      at: 1_700_000_000_000 + i * IV,
      tokens: 1_234_567 + i,
      costUsd: 12.3456789 + i,
      costPartial: true,
      agents: Array.from({ length: RUN_USAGE_SERIES_MAX_AGENTS }, (_, j) => ({
        agentId: `${j}`.repeat(64),
        tokens: 123_456 + i,
        costUsd: 1.23456789 + j,
        costPartial: true as const
      })),
      other: { agents: 5, tokens: 99_999, costUsd: 0.123456, costPartial: true }
    }))
    const s: RunUsageSeries = { intervalMs: IV, points }
    expect(JSON.stringify(s).length).toBeLessThan(160 * 1024)
    expect(structuredClone(s)).toEqual(s)
  })
})
