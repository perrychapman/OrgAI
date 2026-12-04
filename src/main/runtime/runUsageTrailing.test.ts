import { describe, expect, it } from 'vitest'
import type { AgentInstance, RunRecord, RunSummary, RunUsage, TranscriptEntry } from '@shared/types'
import { runSummary } from './testHelpers'
import { adjustStoredUsage, computeRunEfficiency, computeRunUsage, effectiveRunEnd, legacySummaryUsage, normalizeRunRecord, sumRunUsage } from './runUsage'

function agent(over: Partial<AgentInstance> & { id: string }): AgentInstance {
  return { roleId: null, roleSlug: 'x', name: 'X', parentId: null, spawnToolUseId: null, state: 'done', activity: '', inputTokens: 0, outputTokens: 0, costUsd: 0, startedAt: 0, result: 'ok', ...over }
}

const inputs = (over: Partial<Parameters<typeof computeRunUsage>[2]> = {}) => ({ nudges: 0, waitingMs: 0, limitHoldMs: 0, idleMs: 0, now: 10_000, ...over })

describe('trailing quiet stretch', () => {
  const run = (over: Partial<RunSummary> = {}): RunSummary => ({ ...runSummary(), startedAt: 1000, ...over })
  const root = agent({ id: 'root', parentId: null, startedAt: 1000 })

  it('counts nothing for an idle interval that is still open', () => {
    const u = computeRunUsage(run(), [root], inputs({ now: 65_000, idleMs: 60_000, trailing: { from: 5000, idleMs: 60_000 } }))
    expect(u.wallMs).toBe(4000)
    expect(u.idleMs).toBe(0)
    expect(u.trailingIdleMs).toBe(60_000)
  })

  it('keeps the idle intervals that ended because work came back', () => {
    // 10 s idle in the middle (counted), then 50 s trailing.
    const u = computeRunUsage(run({ endedAt: 80_000 }), [root], inputs({ now: 80_000, idleMs: 60_000, trailing: { from: 30_000, idleMs: 50_000 } }))
    expect(u.idleMs).toBe(10_000)
    expect(u.wallMs).toBe(29_000)
    expect(u.trailingIdleMs).toBe(50_000)
  })

  it('marks a usage without a trailing stretch with trailingIdleMs 0 and ends at endedAt', () => {
    const u = computeRunUsage(run({ endedAt: 9000 }), [root], inputs({ idleMs: 500 }))
    expect(u).toMatchObject({ wallMs: 8000, idleMs: 500, trailingIdleMs: 0 })
  })

  it('clips waiting and limit hold to the time outside the stretch, never below 0', () => {
    const u = computeRunUsage(run({ endedAt: 20_000 }), [root], inputs({ now: 20_000, idleMs: 10_000, waitingMs: 3000, limitHoldMs: 8000, trailing: { from: 10_000, idleMs: 10_000, waitingMs: 1000, limitHoldMs: 9000 } }))
    expect(u).toMatchObject({ waitingMs: 2000, limitHoldMs: 0, idleMs: 0, wallMs: 9000 })
  })

  it('never lets the stretch exceed the idle total or start before the run', () => {
    const u = computeRunUsage(run({ endedAt: 20_000 }), [root], inputs({ now: 20_000, idleMs: 4000, trailing: { from: 0, idleMs: 9000 } }))
    expect(u.trailingIdleMs).toBe(4000)
    expect(u.idleMs).toBe(0)
    expect(u.wallMs).toBe(0)
  })

  it('ends the efficiency tail and after-last-report at the effective end', () => {
    const rep = agent({ id: 'a', parentId: 'root', startedAt: 2000, endedAt: 6000 })
    const u = computeRunUsage(run({ endedAt: 100_000 }), [root, rep], inputs({ now: 100_000, idleMs: 90_000, trailing: { from: 10_000, idleMs: 90_000 } }))
    expect(u.efficiency).toMatchObject({ tailMs: 4000, afterLastReportMs: 4000 })
  })

  it('computeRunEfficiency takes an explicit end', () => {
    const rep = agent({ id: 'a', parentId: 'root', startedAt: 2000, endedAt: 6000 })
    expect(computeRunEfficiency(run({ endedAt: 100_000 }), [root, rep], 100_000, undefined, 9000)).toMatchObject({ tailMs: 3000, afterLastReportMs: 3000 })
  })

  it('effectiveRunEnd ignores junk', () => {
    expect(effectiveRunEnd({ startedAt: 10, endedAt: 50 }, 99, { from: Number.NaN, idleMs: 1 })).toBe(50)
    expect(effectiveRunEnd({ startedAt: 10 }, 99)).toBe(99)
    expect(effectiveRunEnd({ startedAt: 10, endedAt: 50 }, 99, { from: 5, idleMs: 1 })).toBe(10)
  })

  it('sums trailingIdleMs only when a usage carries it and survives a structured clone', () => {
    const a = computeRunUsage(run({ endedAt: 9000 }), [root], inputs({ idleMs: 100, trailing: { from: 8000, idleMs: 100 } }))
    const b = legacySummaryUsage(run({ endedAt: 9000 }), 1)
    expect(sumRunUsage([a, a], 1).trailingIdleMs).toBe(200)
    expect(sumRunUsage([b], 1).trailingIdleMs).toBeUndefined()
    expect(structuredClone(a).trailingIdleMs).toBe(100)
  })

  describe('adjustStoredUsage', () => {
    const agents = [root, agent({ id: 'a', parentId: 'root', startedAt: 2000, endedAt: 6000 })]
    const old = (over: Partial<RunUsage> = {}): RunSummary => {
      const base = computeRunUsage(run({ endedAt: 100_000 }), agents, inputs({ now: 100_000, idleMs: 90_000, waitingMs: 95_000, limitHoldMs: 1000 }))
      const { trailingIdleMs: _t, ...usage } = base
      return run({ endedAt: 100_000, usage: { ...usage, ...over } as RunUsage })
    }
    const tr = (at: number, over: Partial<TranscriptEntry> = {}): TranscriptEntry => ({ id: String(at), agentId: 'root', at, block: { kind: 'text', text: 'x' } as TranscriptEntry['block'], ...over })

    it('removes the stretch after the last real activity and ignores harness and system lines', () => {
      const out = adjustStoredUsage(old(), agents, [tr(10_000), tr(50_000, { source: 'harness' }), tr(60_000, { block: { kind: 'system', text: 'n' } as TranscriptEntry['block'] })])!
      expect(out.trailingIdleMs).toBe(90_000)
      expect(out.wallMs).toBe(9000)
      expect(out.idleMs).toBe(0)
      expect(out.waitingMs).toBe(9000)
      // 94 s before (run end 100 s, report end 6 s) minus the 90 s stretch.
      expect(out.efficiency).toMatchObject({ tailMs: 4000, afterLastReportMs: 4000 })
    })

    it('clamps the estimate to idleMs and uses the later non-root agent end', () => {
      const out = adjustStoredUsage(old({ idleMs: 20_000 }), [root, agent({ id: 'a', parentId: 'root', startedAt: 2000, endedAt: 90_000 })], [tr(10_000)])!
      expect(out.trailingIdleMs).toBe(10_000)
      expect(out.idleMs).toBe(10_000)
      expect(out.wallMs).toBe(89_000)
    })

    it('is idempotent and leaves legacy usages, live runs and junk alone', () => {
      const s = old()
      const once = adjustStoredUsage(s, agents, [tr(10_000)])!
      expect(adjustStoredUsage({ ...s, usage: once }, agents, [tr(10_000)])).toBeUndefined()
      expect(adjustStoredUsage(old({ legacy: true }), agents, [tr(10_000)])).toBeUndefined()
      expect(adjustStoredUsage({ ...old(), endedAt: undefined }, agents, [tr(10_000)])).toBeUndefined()
      expect(adjustStoredUsage({ ...old(), usage: undefined }, agents, [])).toBeUndefined()
      expect(() => adjustStoredUsage(old(), [null, { endedAt: 'x' }] as never, [null, 7, { at: 'x' }, { at: 5 }] as never)).not.toThrow()
      expect(adjustStoredUsage(old(), undefined, undefined)!.trailingIdleMs).toBe(0)
      expect(adjustStoredUsage(null as never, agents, [])).toBeUndefined()
    })

    it('normalizeRunRecord applies it once', () => {
      const rec: RunRecord = { summary: old(), agents: { root, a: agents[1]! }, transcript: [tr(10_000)], logs: [] }
      const out = normalizeRunRecord(rec, 5)
      expect(out.summary.usage!.trailingIdleMs).toBe(90_000)
      expect(normalizeRunRecord(out, 6)).toBe(out)
    })
  })
})
