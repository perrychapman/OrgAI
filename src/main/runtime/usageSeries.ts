import { totalTokens } from '@shared/defaults'
import {
  RUN_USAGE_SAMPLE_INTERVAL_MS,
  RUN_USAGE_SERIES_MAX_AGENTS,
  RUN_USAGE_SERIES_MAX_POINTS,
  type AgentInstance,
  type RunUsage,
  type RunUsageAgentPoint,
  type RunUsagePoint,
  type RunUsageSeries
} from '@shared/types'

/** F5 A10: pure building and bounding of a run's usage time series. No timers, no clock: time is passed in. */

const MAX_AGENT_ID = 200

interface Cost {
  costUsd: number | null
  costPartial?: true
}

/**
 * Sum costs of parts that spent tokens: unknown (null) parts add nothing; null when none is known, costPartial when a
 * part was partial or some (not all) were unknown.
 */
function sumCosts(parts: readonly Cost[]): Cost {
  let known = 0
  let sum = 0
  let partial = false
  for (const p of parts) {
    if (p.costPartial) partial = true
    if (p.costUsd === null || !Number.isFinite(p.costUsd)) continue
    known++
    sum += p.costUsd
  }
  if (known === 0) return { costUsd: null }
  const out: Cost = { costUsd: sum }
  if (partial || known < parts.length) out.costPartial = true
  return out
}

export function usagePointOf(
  agents: readonly AgentInstance[],
  run: Pick<RunUsage, 'tokens' | 'costUsd' | 'costPartial'>,
  at: number
): RunUsagePoint {
  const rows: RunUsageAgentPoint[] = []
  for (const a of agents) {
    const u = a.usage
    if (!u) continue
    const tokens = totalTokens(u.tokens)
    if (tokens <= 0 && (u.costUsd === null || u.costUsd === 0)) continue
    const row: RunUsageAgentPoint = { agentId: a.id, tokens, costUsd: u.costUsd }
    if (u.costPartial) row.costPartial = true
    rows.push(row)
  }
  rows.sort((x, y) => y.tokens - x.tokens || (x.agentId < y.agentId ? -1 : x.agentId > y.agentId ? 1 : 0))
  const named = rows.slice(0, RUN_USAGE_SERIES_MAX_AGENTS)
  const rest = rows.slice(RUN_USAGE_SERIES_MAX_AGENTS)
  const point: RunUsagePoint = { at, tokens: totalTokens(run.tokens), costUsd: run.costUsd, agents: named }
  if (run.costPartial) point.costPartial = true
  if (rest.length > 0) {
    const c = sumCosts(rest)
    point.other = { agents: rest.length, tokens: rest.reduce((n, r) => n + r.tokens, 0), costUsd: c.costUsd }
    if (c.costPartial) point.other.costPartial = true
  }
  return point
}

function sameCost(a: Cost, b: Cost): boolean {
  return a.costUsd === b.costUsd && (a.costPartial ?? false) === (b.costPartial ?? false)
}

/** Equal except `at`. */
export function sameUsage(a: RunUsagePoint, b: RunUsagePoint): boolean {
  if (a.tokens !== b.tokens || !sameCost(a, b) || a.agents.length !== b.agents.length) return false
  for (let i = 0; i < a.agents.length; i++) {
    const x = a.agents[i]!
    const y = b.agents[i]!
    if (x.agentId !== y.agentId || x.tokens !== y.tokens || !sameCost(x, y)) return false
  }
  if (!a.other || !b.other) return !a.other && !b.other
  return a.other.agents === b.other.agents && a.other.tokens === b.other.tokens && sameCost(a.other, b.other)
}

/** Keep the first point, every other point after it, and always the last. */
function thin(points: readonly RunUsagePoint[]): RunUsagePoint[] {
  const out = points.filter((_, i) => i % 2 === 0)
  const last = points[points.length - 1]
  if (last && out[out.length - 1] !== last) out.push(last)
  return out
}

function bound(points: RunUsagePoint[], intervalMs: number): RunUsageSeries {
  let pts = points
  let iv = intervalMs
  while (pts.length > RUN_USAGE_SERIES_MAX_POINTS) {
    pts = thin(pts)
    iv *= 2
  }
  return { intervalMs: iv, points: pts }
}

/**
 * The series with `point` added, or undefined when nothing changes: same usage as the last point, or (not final) closer
 * than intervalMs to it. A final point is appended whenever its usage differs, however close (one at or before the last
 * point's time replaces it, keeping its time). Never mutates the input.
 */
export function appendUsagePoint(
  series: RunUsageSeries | undefined,
  point: RunUsagePoint,
  opts?: { final?: boolean }
): RunUsageSeries | undefined {
  const last = series?.points[series.points.length - 1]
  if (!series || !last) return { intervalMs: RUN_USAGE_SAMPLE_INTERVAL_MS, points: [point] }
  if (sameUsage(last, point)) return undefined
  if (!opts?.final && point.at - last.at < series.intervalMs) return undefined
  // A final point in the same millisecond as the last one (or a clock that went back) replaces it, so `at` keeps rising.
  if (point.at <= last.at) return { intervalMs: series.intervalMs, points: [...series.points.slice(0, -1), { ...point, at: last.at }] }
  return bound([...series.points, point], series.intervalMs)
}

function num(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0
}

function cleanCost(o: Record<string, unknown>): Cost | undefined {
  const c = o.costUsd
  if (c !== null && !num(c)) return undefined
  const out: Cost = { costUsd: c }
  if (o.costPartial === true) out.costPartial = true
  return out
}

function cleanAgent(v: unknown): RunUsageAgentPoint | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  if (typeof o.agentId !== 'string' || o.agentId.length === 0 || o.agentId.length > MAX_AGENT_ID) return undefined
  if (!num(o.tokens)) return undefined
  const c = cleanCost(o)
  if (!c) return undefined
  return { agentId: o.agentId, tokens: o.tokens, ...c }
}

function cleanPoint(v: unknown): RunUsagePoint | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  if (!num(o.at) || !num(o.tokens)) return undefined
  const c = cleanCost(o)
  if (!c) return undefined
  const agents: RunUsageAgentPoint[] = []
  if (Array.isArray(o.agents)) {
    for (const a of o.agents) {
      const r = cleanAgent(a)
      if (r) agents.push(r)
      if (agents.length >= RUN_USAGE_SERIES_MAX_AGENTS) break
    }
  }
  const point: RunUsagePoint = { at: o.at, tokens: o.tokens, ...c, agents }
  const ot = o.other
  if (ot && typeof ot === 'object') {
    const q = ot as Record<string, unknown>
    const oc = cleanCost(q)
    if (num(q.agents) && num(q.tokens) && oc) {
      point.other = { agents: Math.floor(q.agents), tokens: q.tokens, ...oc }
    }
  }
  return point
}

/**
 * Validate a stored (untrusted) series. Bad points are dropped, as is any point whose `at` does not rise; agents past
 * the cap are dropped. Over the point cap the series is thinned (first and last kept, intervalMs doubled), never
 * truncated, so the whole run stays visible. undefined when no point is valid.
 */
export function cleanUsageSeries(v: unknown): RunUsageSeries | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  if (!Array.isArray(o.points)) return undefined
  const points: RunUsagePoint[] = []
  for (const raw of o.points) {
    const p = cleanPoint(raw)
    if (!p) continue
    const prev = points[points.length - 1]
    if (prev && p.at <= prev.at) continue
    points.push(p)
  }
  if (points.length === 0) return undefined
  const iv = typeof o.intervalMs === 'number' && Number.isFinite(o.intervalMs) && o.intervalMs >= 1
    ? Math.min(Math.round(o.intervalMs), 2 ** 40)
    : RUN_USAGE_SAMPLE_INTERVAL_MS
  return bound(points, iv)
}
