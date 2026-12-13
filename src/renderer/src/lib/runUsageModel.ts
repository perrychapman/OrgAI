/**
 * The run Usage tab's figures (docs/design/app-design-system/pages/RunTabs.md Part C), drawn only with the chart kit
 * (components/charts). Inputs are the run's own data: the main-owned usage series (F5 A10: cumulative points, at most 8
 * named agents, the rest in `other`) and the agents' start and end times. Unknown cost stays unknown (a null value, an
 * 'unknown' segment), never 0; a lower bound stays a lower bound. Pure, no DOM.
 */
import type { RunUsagePoint, RunUsageSeries } from '@shared/types'
import type { ColumnSeries, ColumnSlot, Lane, LaneAxisTick } from '../components/charts'
import type { SparkPoint } from './usageDashboard'

export type UsageMetric = 'cost' | 'tokens'

/** The series a column stacks: the five agents with the most tokens at the last point, then Other. */
export function usageSeriesKeys(series: RunUsageSeries | undefined, nameOf: (agentId: string) => string): ColumnSeries[] {
  const last = series?.points[series.points.length - 1]
  if (!last) return []
  const top = [...last.agents].sort((a, b) => b.tokens - a.tokens).slice(0, 5)
  const out: ColumnSeries[] = top.map((a, i) => ({ key: a.agentId, name: nameOf(a.agentId), index: i }))
  const more = last.agents.length > 5 || !!last.other
  if (more) out.push({ key: 'other', name: 'Other', index: -1 })
  return out
}

/** "0m", "2m", "1h 5m": time from the run's start. */
export function elapsedLabel(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
}

interface AgentValue {
  tokens: number
  costUsd: number | null
  partial: boolean
}

function agentValues(p: RunUsagePoint, keys: readonly string[]): Map<string, AgentValue> {
  const out = new Map<string, AgentValue>()
  let otherTokens = p.other?.tokens ?? 0
  let otherCost: number | null = p.other ? p.other.costUsd : 0
  let otherPartial = !!p.other?.costPartial
  for (const a of p.agents) {
    if (keys.includes(a.agentId)) out.set(a.agentId, { tokens: a.tokens, costUsd: a.costUsd, partial: !!a.costPartial })
    else {
      otherTokens += a.tokens
      otherCost = otherCost === null || a.costUsd === null ? null : otherCost + a.costUsd
      otherPartial = otherPartial || !!a.costPartial
    }
  }
  out.set('other', { tokens: otherTokens, costUsd: otherCost, partial: otherPartial })
  return out
}

/**
 * One column per interval: what each series added since the point before (the first column counts from zero). A
 * segment whose cost is unknown at either end is 'unknown' (drawn hatched, value 0 on the scale, never read as $0).
 */
export function usageSlots(series: RunUsageSeries | undefined, keys: readonly ColumnSeries[], metric: UsageMetric, startedAt: number): ColumnSlot[] {
  const points = series?.points ?? []
  const ids = keys.map((k) => k.key)
  const slots: ColumnSlot[] = []
  let prev: Map<string, AgentValue> | null = null
  for (const p of points) {
    const now = agentValues(p, ids)
    const segments = keys.map((k) => {
      const a = now.get(k.key) ?? { tokens: 0, costUsd: 0, partial: false }
      const b = prev?.get(k.key) ?? { tokens: 0, costUsd: 0, partial: false }
      if (metric === 'tokens') {
        const v = Math.max(0, a.tokens - b.tokens)
        return { key: k.key, value: v, state: v > 0 ? ('known' as const) : ('none' as const) }
      }
      if (a.costUsd === null || b.costUsd === null) return { key: k.key, value: 0, state: 'unknown' as const }
      const v = Math.max(0, a.costUsd - b.costUsd)
      return { key: k.key, value: v, state: v > 0 ? (a.partial ? ('partial' as const) : ('known' as const)) : ('none' as const) }
    })
    const anyUnknown = segments.some((s) => s.state === 'unknown')
    const anyPartial = segments.some((s) => s.state === 'partial')
    const anyValue = segments.some((s) => s.value > 0)
    slots.push({
      start: p.at,
      label: `${elapsedLabel(p.at - startedAt)} after the start`,
      state: anyUnknown ? (anyValue ? 'partial' : 'unknown') : anyPartial ? 'partial' : anyValue ? 'known' : 'empty',
      segments,
      runs: 0,
      unpricedRuns: 0
    })
    prev = now
  }
  return slots
}

/** The x labels under the columns: the first, a few between, and "Now" for a live run's last column. */
export function usageXLabels(slots: readonly ColumnSlot[], startedAt: number, live: boolean): string[] {
  const n = slots.length
  const stride = Math.max(1, Math.ceil(n / 4))
  return slots.map((s, i) => (i === n - 1 && live ? 'Now' : i % stride === 0 ? elapsedLabel(s.start - startedAt) : ''))
}

/** A sparkline of what each interval added (tokens, or cost); an unknown cost is a gap, never 0. */
export function usageSpark(series: RunUsageSeries | undefined, metric: UsageMetric): SparkPoint[] {
  const points = series?.points ?? []
  return points.map((p, i) => {
    const prev = i > 0 ? points[i - 1] : null
    if (metric === 'tokens') {
      const v = Math.max(0, p.tokens - (prev?.tokens ?? 0))
      return { value: v, kind: v > 0 ? 'known' : 'empty' }
    }
    if (p.costUsd === null || (prev && prev.costUsd === null)) return { value: null, kind: 'gap' }
    const v = Math.max(0, p.costUsd - (prev?.costUsd ?? 0))
    return { value: v, kind: v > 0 ? (p.costPartial ? 'partial' : 'known') : 'empty' }
  })
}

/**
 * "On pace for about $X" (RunTabs.md N3): a straight-line projection of the cost so far over the share of the plan's
 * steps done. Only for a live run with a known (not lower-bound) cost and a plan between its first and last step;
 * otherwise null. Labelled a projection by the caller.
 */
export function onPace(input: { costUsd: number | null; partial: boolean; live: boolean; done: number; total: number }): number | null {
  const { costUsd, partial, live, done, total } = input
  if (!live || partial || costUsd === null || costUsd <= 0 || total <= 0 || done <= 0 || done >= total) return null
  return costUsd / (done / total)
}

/** The lanes of "Who worked when": the lead agent first, then each agent in start order, at most eight. */
export function usageLanes(
  agents: readonly { id: string; name: string; mark: string; parentId: string | null; startedAt: number; endedAt?: number; producedNothing?: boolean }[],
  runStart: number,
  runEnd: number
): { lanes: Lane[]; axis: LaneAxisTick[] } {
  const span = Math.max(1, runEnd - runStart)
  const at = (t: number): number => Math.min(1, Math.max(0, (t - runStart) / span))
  const sorted = [...agents].sort((a, b) => (a.parentId === null ? -1 : b.parentId === null ? 1 : a.startedAt - b.startedAt)).slice(0, 8)
  const lanes: Lane[] = sorted.map((a, i) => ({
    key: a.id,
    name: a.name,
    mark: { initials: a.mark, hue: ((i % 8) + 1) as Lane['mark']['hue'] },
    bars: [{ from: at(a.startedAt), to: at(a.endedAt ?? runEnd), kind: a.producedNothing ? 'none' : a.parentId === null ? 'lead' : 'report' }]
  }))
  const axis: LaneAxisTick[] = [0, 1 / 3, 2 / 3, 1].map((f) => ({ at: f, label: elapsedLabel(f * span) }))
  return { lanes, axis }
}
