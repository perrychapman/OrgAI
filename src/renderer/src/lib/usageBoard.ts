/**
 * The redesigned Usage page's pure model (app redesign stream P2, docs/design/app-design-system/pages/Usage.md): the
 * chart's bucket and slots (Today folded by the hour, B2), the Columns input, the change line of every figure at the same
 * point of the earlier period, the hero's monthly meter (B1) and the efficiency lanes drawn from medians (B3). No DOM,
 * no React, no store. Every cost word comes from `@shared/view/costFormat`; unknown cost is never zero.
 */
import type { Project, UsageOverviewRow, UsageOverviewTrendPoint, UsageProjectRollup } from '@shared/types'
import { isVirtualProjectId } from '@shared/types'
import { costFigure, costFrameText, formatDuration, formatTokens, type CostInput } from '@shared/view/costFormat'
import { median } from '@shared/view/usageInsights'
import type { ColumnSeries, ColumnSlot, ColumnSegment } from '../components/charts'
import type { Lane, LaneAxisTick, LaneBar, LaneKind } from '../components/charts'
import { axisLabel, bucketLabel, fillBuckets, OTHER_KEY, segmentsOf, barState, type BucketSlot, type Metric } from './usageCharts'
import {
  effectiveBucket,
  foldRows,
  rowFigures,
  rowMatches,
  type ChartBucket,
  type PeriodSpan,
  type UsageFilters,
  type UsagePeriod
} from './usageOverview'
import { periodBounds } from './usagePacing'
import { samePointIn } from './trends'

const tokenTotal = (t: { input: number; output: number; cacheRead: number; cacheWrite: number }): number => t.input + t.output + t.cacheRead + t.cacheWrite

// ---------- the chart's buckets ----------

/** Today is drawn by the hour (renderer only: main is still asked for days); every other period by its bucket in force. */
export function chartBucket(f: Pick<UsageFilters, 'period' | 'bucket'>, now: number): ChartBucket {
  return f.period.kind === 'today' ? 'hour' : effectiveBucket(f, now)
}

/**
 * Today's trend by the hour (B2): every listed run that passes the narrowings (the hour pick left out, so the chart keeps
 * its context) is credited wholly to the local hour it started, the rule main uses for days. Costs stay unknown where a
 * run has no price (`foldRows` keeps `costUnknownRuns`).
 */
export function hourTrend(rows: readonly UsageOverviewRow[], f: UsageFilters, connectionName: (id: string | null) => string): UsageOverviewTrendPoint[] {
  const g = { ...f, bucketPick: null }
  return foldRows(
    rows.filter((r) => rowMatches(r, g)),
    g,
    'hour',
    connectionName
  ).trend
}

/**
 * One slot per bucket of the span. An hour chart runs from 00:00 to the current hour (1 to 24 slots): later hours are not
 * drawn, they are not zero.
 */
export function chartSlots(trend: readonly UsageOverviewTrendPoint[], span: Pick<PeriodSpan, 'since' | 'until'>, bucket: ChartBucket): BucketSlot[] {
  return fillBuckets(trend, span.since, span.until, bucket)
}

/** The Columns series: the projects with a colour, then Other when any project folds into it. */
export function columnSeries(projects: readonly Pick<UsageProjectRollup, 'projectId' | 'projectName'>[], series: ReadonlyMap<string, number>): ColumnSeries[] {
  const own = projects
    .filter((p) => series.has(p.projectId))
    .map((p) => ({ key: p.projectId, name: p.projectName, index: series.get(p.projectId)! }))
    .sort((a, b) => a.index - b.index)
  const rest = projects.filter((p) => !series.has(p.projectId)).length
  return rest > 0 ? [...own, { key: OTHER_KEY, name: `Other (${rest} ${rest === 1 ? 'project' : 'projects'})`, index: -1 }] : own
}

/** The Columns slots for a metric: one stacked segment per series, the slot's state from its cost (unknown is hatched). */
export function columnSlots(slots: readonly BucketSlot[], series: ReadonlyMap<string, number>, metric: Metric, bucket: ChartBucket): ColumnSlot[] {
  return slots.map((s) => {
    const p = s.point
    const label = bucketLabel(s.start, bucket)
    if (!p || p.runs === 0) return { start: s.start, label, state: 'empty', segments: [], runs: 0, unpricedRuns: 0 }
    const costSegs = segmentsOf(p.byProject, series, 'cost')
    const segs = metric === 'cost' ? costSegs : segmentsOf(p.byProject, series, metric)
    const segments: ColumnSegment[] = segs.map((g) => ({
      key: g.key,
      value: g.value,
      state: g.state,
      runs: g.runs,
      unpricedRuns: (p.byProject.filter((b) => (series.has(b.projectId) ? b.projectId : OTHER_KEY) === g.key).reduce((n, b) => n + b.costUnknownRuns, 0))
    }))
    return { start: s.start, label, state: barState(costSegs, p.runs > 0), segments, runs: p.runs, unpricedRuns: p.costUnknownRuns }
  })
}

/**
 * Five x labels spread over the slots. The last says where "now" is: "Now" on the hour chart, "Today" while a day period
 * runs, the date once the period is over (Last month).
 */
export function xLabels(slots: readonly BucketSlot[], bucket: ChartBucket, period: UsagePeriod): string[] {
  const n = slots.length
  if (n === 0) return []
  const picks = n <= 5 ? slots.map((_, i) => i) : [0, 1, 2, 3, 4].map((k) => Math.round((k * (n - 1)) / 4))
  const uniq = [...new Set(picks)]
  const running = period.kind === 'today' || period.kind === 'this-month' || period.kind === 'days'
  return uniq.map((i, k) => {
    if (k === uniq.length - 1 && running) return bucket === 'hour' ? 'Now' : bucket === 'day' ? 'Today' : axisLabel(slots[i]!.start, bucket)
    return axisLabel(slots[i]!.start, bucket)
  })
}

/** The slot of the current bucket (the last one while the period runs), else undefined. */
export function nowIndex(slots: readonly BucketSlot[], now: number, bucketEndOf: (start: number) => number): number | undefined {
  const i = slots.findIndex((s) => now >= s.start && now < bucketEndOf(s.start))
  return i >= 0 ? i : undefined
}

// ---------- change lines at the same point ----------

export interface PointFigures {
  runs: number
  tokens: number
  wallMs: number
  /** Known cost of the runs before the point. */
  costUsd: number
  /** False when any run before the point has no price or only a lower bound. */
  costExact: boolean
  /** Median of the priced runs' costs; null with none. */
  medianCost: number | null
}

/** What a set of rows adds up to for the figures a tile shows (the model chip narrows to that model's own figures). */
export function pointFigures(rows: readonly UsageOverviewRow[], model: string | null, cutoff?: { since: number; until: number }): PointFigures {
  let runs = 0
  let tokens = 0
  let wallMs = 0
  let costUsd = 0
  let costExact = true
  const known: number[] = []
  for (const r of rows) {
    if (cutoff && (r.startedAt < cutoff.since || r.startedAt >= cutoff.until)) continue
    const fig = rowFigures(r, model)
    runs++
    tokens += tokenTotal(fig.tokens)
    wallMs += r.usage.wallMs
    const c = fig.cost
    if (c.costUsd === null || c.costSource === 'unknown') costExact = false
    else {
      costUsd += c.costUsd
      if (c.costPartial) costExact = false
      if (fig.known) known.push(c.costUsd)
    }
  }
  return { runs, tokens, wallMs, costUsd, costExact, medianCost: median(known) }
}

/** The earlier period's cut: from its start to the same elapsed time (the whole of it once this period is over). */
export function previousCut(period: UsagePeriod, prev: Pick<PeriodSpan, 'since' | 'until'>, now: number): { since: number; until: number } {
  const b = periodBounds(period, now)
  const ended = now >= b.end
  // By the calendar (same day number, same time of day), so a daylight saving change does not shift the cut an hour.
  return { since: prev.since, until: ended ? prev.until : Math.min(prev.until, samePointIn(prev.since, b.since, now)) }
}

export type ChangeDir = 'up' | 'down' | 'same'
export interface ChangeLine {
  dir: ChangeDir
  /**
   * "+0.7M vs the 7 days before", "−$9.40 vs the same days last month". The sign says the direction in the text itself
   * (the tile's arrow is a drawn glyph), so the direction never rests on the arrow or a colour.
   */
  text: string
}

/** An absolute change with its words; level within `eps` reads "Level with ...". */
export function changeLine(cur: number, prev: number, words: string, format: (n: number) => string, eps = 0): ChangeLine {
  const d = cur - prev
  if (Math.abs(d) <= eps) return { dir: 'same', text: `Level with ${words}` }
  return { dir: d > 0 ? 'up' : 'down', text: `${d > 0 ? '+' : '−'}${format(Math.abs(d))} vs ${words}` }
}

export interface StatChanges {
  cost: ChangeLine | null
  /** Why cost is not compared (a lower bound on either side), when it is not. */
  costNote: string | null
  tokens: ChangeLine | null
  runs: ChangeLine | null
  wall: ChangeLine | null
  perRun: ChangeLine | null
}

const NONE: StatChanges = { cost: null, costNote: null, tokens: null, runs: null, wall: null, perRun: null }

/**
 * Every tile's change line against the earlier period at the same point (Usage.md section 5 item 5). Nothing is compared
 * while a bucket is picked, when either side is a lower bound (folded from truncated rows) or the earlier rows are cut
 * short, or when the earlier period had no runs. Cost is not compared when any run on either side is unpriced.
 */
export function statChanges(i: {
  rows: readonly UsageOverviewRow[]
  lowerBound: boolean
  previousRows: readonly UsageOverviewRow[] | null
  previousTruncated: boolean
  previousSpan: Pick<PeriodSpan, 'since' | 'until'> | null
  period: UsagePeriod
  model: string | null
  picked: boolean
  words: string
  now: number
}): StatChanges {
  if (i.picked || i.lowerBound || !i.previousRows || !i.previousSpan || i.previousTruncated) return NONE
  const cut = previousCut(i.period, i.previousSpan, i.now)
  const cur = pointFigures(i.rows, i.model)
  const prev = pointFigures(i.previousRows, i.model, cut)
  if (prev.runs === 0) return { ...NONE, costNote: `No runs in ${i.words} to compare.` }
  const usd = (n: number): string => costFrameText(n)
  const costCompared = cur.costExact && prev.costExact
  return {
    cost: costCompared ? changeLine(cur.costUsd, prev.costUsd, i.words, usd, 0.005) : null,
    costNote: costCompared ? null : `Not compared with ${i.words}: some usage is not priced.`,
    tokens: changeLine(cur.tokens, prev.tokens, i.words, formatTokens),
    runs: changeLine(cur.runs, prev.runs, i.words, (n) => String(n)),
    wall: cur.wallMs > 0 || prev.wallMs > 0 ? changeLine(cur.wallMs, prev.wallMs, i.words, formatDuration, 999) : null,
    perRun: cur.medianCost !== null && prev.medianCost !== null ? changeLine(cur.medianCost, prev.medianCost, i.words, usd, 0.0005) : null
  }
}

// ---------- the hero's monthly meter (B1) ----------

export interface MonthMeter {
  /** 0..1+ of the limit; null = no meter. */
  value: number | null
  /** "24% of your $300 monthly caps" or "24% of the projected $222". */
  text: string
  kind: 'caps' | 'projection'
}

/**
 * The month's spend against a limit (NEW-FUNCTIONALITY B1). The limit is the sum of the stored monthly caps of the
 * projects in scope, used only when every project that spent this month has a cap of its own (a Chat or helper run has
 * none). Otherwise the spend is set against the month's projection, labelled as one. An unknown or lower-bound spend, or a
 * narrowing the caps do not follow (kinds, a model, a role, a connection, a day), draws no caps percentage.
 */
export function monthMeter(i: {
  spend: CostInput
  /** Projects that ran in the month (from the month's rollups). */
  spent: readonly Pick<UsageProjectRollup, 'projectId'>[]
  /** Stored projects (their caps). */
  projects: readonly Pick<Project, 'id' | 'maxMonthlyUsd'>[]
  /** filters.projectIds; empty = all. */
  scope: readonly string[]
  /** A narrowing the caps do not follow. */
  narrowed: boolean
  /** The month's projection when shown, else null. */
  projectedUsd: number | null
  /** Last month: the caps are today's values. */
  closed: boolean
}): MonthMeter | null {
  const f = costFigure(i.spend)
  if (f.kind === 'unknown' || f.kind === 'partial') return null
  const spend = f.value ?? 0
  const capOf = new Map(i.projects.map((p) => [p.id, p.maxMonthlyUsd]))
  const validCap = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
  const inScope = i.scope.length > 0 ? i.projects.filter((p) => i.scope.includes(p.id)) : i.projects.filter((p) => !isVirtualProjectId(p.id))
  const caps = inScope.map((p) => capOf.get(p.id)).filter(validCap)
  const everySpenderCapped = i.spent.length > 0 && i.spent.every((p) => validCap(capOf.get(p.projectId)))
  if (!i.narrowed && caps.length > 0 && everySpenderCapped) {
    const limit = caps.reduce((a, b) => a + b, 0)
    const pct = Math.round((spend / limit) * 100)
    return { value: spend / limit, kind: 'caps', text: `${pct}% of ${i.closed ? 'the' : 'your'} ${costFrameText(limit)} monthly ${caps.length === 1 ? 'cap' : 'caps'}${i.closed ? ' set now' : ''}` }
  }
  if (i.projectedUsd !== null && i.projectedUsd > 0 && !i.closed) {
    const pct = Math.round((spend / i.projectedUsd) * 100)
    return { value: spend / i.projectedUsd, kind: 'projection', text: `${pct}% of the projected ${costFrameText(i.projectedUsd)}` }
  }
  return null
}

// ---------- efficiency lanes from medians (B3) ----------

export interface LanesModel {
  /** Runs with reports the medians come from. */
  runs: number
  lanes: Lane[]
  axis: LaneAxisTick[]
  legend: LaneKind[]
  /** The role="img" sentence. */
  sentence: string
}

export const LANES_MIN_RUNS = 3
const MAX_REPORT_LANES = 3

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

function minutesTick(ms: number): string {
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`
  return `${+(ms / 3_600_000).toFixed(1)}h`
}

/**
 * A labelled schematic of the typical team run (B3), drawn from the medians of the runs that spawned reports, never
 * presented as one measured run: the lead works until the median first hand-off, waits, then works for the median time
 * after the last report; up to three report bars sized by the median report time, end to end when overlap is under 1.2
 * and side by side otherwise; the last report bar hatched when agents in these runs returned nothing. Null with fewer
 * than three such runs.
 */
export function lanesFromMedians(rows: readonly UsageOverviewRow[]): LanesModel | null {
  const team = rows.filter((r) => r.usage.efficiency && r.usage.efficiency.reports > 0 && r.usage.wallMs > 0)
  if (team.length < LANES_MIN_RUNS) return null
  const pick = (f: (r: UsageOverviewRow) => number | null): number | null => median(team.map(f).filter((v): v is number => v !== null && Number.isFinite(v)))
  const wall = pick((r) => r.usage.wallMs) ?? 0
  if (!(wall > 0)) return null
  const first = pick((r) => (finite(r.usage.efficiency!.firstSpawnMs) ? r.usage.efficiency!.firstSpawnMs : null)) ?? 0
  const after = pick((r) => (finite(r.usage.efficiency!.afterLastReportMs) ? r.usage.efficiency!.afterLastReportMs! : null))
  const reports = Math.max(1, Math.round(pick((r) => r.usage.efficiency!.reports) ?? 1))
  const each = pick((r) => (r.usage.efficiency!.reports > 0 ? r.usage.efficiency!.reportSumMs / r.usage.efficiency!.reports : null)) ?? 0
  const overlap = pick((r) => (r.usage.efficiency!.reportBusyMs > 0 ? r.usage.efficiency!.reportSumMs / r.usage.efficiency!.reportBusyMs : null)) ?? 1
  const noResult = team.some((r) => r.usage.agentsWithoutResult > 0)

  const f = clamp01(first / wall)
  const tail = after !== null ? clamp01(after / wall) : 0
  const lanesShown = Math.min(reports, MAX_REPORT_LANES)
  const side = overlap >= 1.2
  const d = clamp01(each / wall)
  const lead: LaneBar[] = []
  if (f > 0) lead.push({ from: 0, to: f, kind: 'lead' })
  const waitEnd = Math.max(f, 1 - tail)
  if (waitEnd > f) lead.push({ from: f, to: waitEnd, kind: 'wait' })
  if (tail > 0) lead.push({ from: waitEnd, to: 1, kind: 'lead' })
  const laneList: Lane[] = [{ key: 'lead', name: 'Lead', mark: { initials: 'L', hue: 1 }, bars: lead, pins: [{ n: 1, at: f }] }]
  let cursor = f
  for (let k = 0; k < lanesShown; k++) {
    const from = side ? f : cursor
    const to = clamp01(Math.min(waitEnd > f ? waitEnd : 1, from + Math.max(d, 0.02)))
    cursor = to
    const last = k === lanesShown - 1
    const kind: LaneKind = last && noResult ? 'none' : 'report'
    laneList.push({
      key: `report-${k + 1}`,
      name: `Report ${k + 1}`,
      mark: { initials: `R${k + 1}`, hue: ((k + 2) as 2 | 3 | 4) },
      bars: [{ from: Math.min(from, to), to, kind }],
      ...(k === 0 ? { pins: [{ n: 2, at: from }] } : {}),
      ...(last && noResult ? { pins: [{ n: 3, at: to }] } : {})
    })
  }
  const axis: LaneAxisTick[] = [0, 1 / 3, 2 / 3, 1].map((at) => ({ at, label: at === 0 ? '0' : minutesTick(wall * at) }))
  const legend: LaneKind[] = ['lead', 'report', 'wait', ...(noResult ? (['none'] as LaneKind[]) : [])]
  const more = reports > lanesShown ? `, ${reports - lanesShown} more not drawn` : ''
  const sentence =
    `A schematic of the typical team run, built from the medians of ${team.length} runs, not one measured run. ` +
    `It lasts ${formatDuration(wall)}. The lead works ${formatDuration(first)} before the first report starts` +
    `${after !== null ? ` and ${formatDuration(after)} after the last one ends` : ''}. ` +
    `${reports} ${reports === 1 ? 'report' : 'reports'} of about ${formatDuration(each)} each${more}, ${side ? 'side by side' : 'one after another'}` +
    `${noResult ? '; some agents in these runs returned nothing' : ''}.`
  return { runs: team.length, lanes: laneList, axis, legend, sentence }
}
