import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { ChartColumn } from 'lucide-react'
import type { RunKind, UsageStats, UsageStatsQuery, UsageTrendPoint } from '@shared/types'
import { USAGE_STATS_MAX_LIMIT } from '@shared/types'
import { costFigure, costFrameText, formatDuration, formatTokens, type CostInput } from '@shared/view/costFormat'
import { useAppStore, useProjectSummaries } from '../store/useAppStore'
import { Banner } from './ui/Banner'
import { Button } from './ui/Button'
import { Card } from './ui/Card'
import { EmptyState } from './ui/EmptyState'
import { SegmentedControl } from './ui/SegmentedControl'
import { ChartLegend, Columns, Meter, StatTile, columnsHint, columnsTable, type ColumnSlot, type LegendItem } from './charts'
import { ChartTable } from './usage/ChartTable'
import { CostValue } from './usage/CostValue'
import { ExportMenu } from './usage/ExportMenu'
import { cleanIpcError } from '../lib/ipcError'
import { useReducedMotion } from '../lib/canvas'
import { usePageArrival } from '../lib/usePageArrival'
import type { SparkPoint } from '../lib/usageDashboard'
import { changeLine, type ChangeLine } from '../lib/usageBoard'
import { axisLabel } from '../lib/usageCharts'
import {
  chartSpan,
  copiedText,
  csvFileName,
  csvRowCount,
  fillBuckets,
  formatShare,
  groupByKind,
  loadRange,
  mergeRoleRows,
  monthOptions,
  previousTrendsSpan,
  rangeSince,
  rangeToKey,
  saveRange,
  shares,
  totalTokens,
  trendsPeriodWords,
  trendsPreviousWords,
  trendsRunning,
  usagePeriodOfRange,
  type TrendsRange,
  type TrendBucket,
  type TrendMetric
} from '../lib/trends'

type RangeChoice = '7' | '30' | '90' | 'month'

const ALL_KINDS: RunKind[] = ['work', 'setup', 'mcp-assist', 'skill-assist']

/**
 * The runs:usageStats / usageCsv query of a range; every run kind is counted. The same row limit for the page and the
 * CSV (the most main allows), so Export writes the runs the page counts.
 */
function queryFor(projectId: string, range: TrendsRange, now: number): UsageStatsQuery {
  const base = { projectId, kinds: ALL_KINDS, limit: USAGE_STATS_MAX_LIMIT }
  return range.kind === 'month' ? { ...base, range: { month: range.month } } : { ...base, since: rangeSince(now, range.days) }
}

/** One Columns slot per bucket: a single series, the cost state from the bucket's prices (unknown is never zero). */
function trendSlots(points: readonly UsageTrendPoint[], metric: TrendMetric, bucket: TrendBucket): ColumnSlot[] {
  return points.map((p) => {
    const label = new Date(p.start).toLocaleDateString('en-GB', bucket === 'week' ? { day: 'numeric', month: 'short' } : { weekday: 'short', day: 'numeric', month: 'short' })
    const title = bucket === 'week' ? `Week of ${label}` : label
    if (p.runs === 0) return { start: p.start, label: title, state: 'empty', segments: [], runs: 0, unpricedRuns: 0 }
    const state: ColumnSlot['state'] = p.costUsd === null ? 'unknown' : p.costUnknownRuns > 0 ? 'partial' : 'known'
    const value = metric === 'tokens' ? totalTokens(p.tokens) : (p.costUsd ?? 0)
    const segState = metric === 'tokens' ? 'known' : state === 'unknown' ? 'unknown' : state === 'partial' ? 'partial' : 'known'
    return { start: p.start, label: title, state, segments: [{ key: 'all', value, state: segState, runs: p.runs, unpricedRuns: p.costUnknownRuns }], runs: p.runs, unpricedRuns: p.costUnknownRuns }
  })
}

const unpricedRunsOf = (s: UsageStats): number => s.runs.filter((r) => r.usage.costUsd === null || r.usage.costSource === 'unknown' || r.usage.costPartial).length

/** The four change lines against the period before; none when either side is cut short or the earlier one had no runs. */
function trendsChanges(cur: UsageStats, prev: UsageStats | null, words: string): { runs: ChangeLine | null; tokens: ChangeLine | null; cost: ChangeLine | null } {
  if (!prev || prev.truncated || cur.truncated || prev.runs.length === 0) return { runs: null, tokens: null, cost: null }
  const priced = (s: UsageStats): boolean => unpricedRunsOf(s) === 0 && s.totals.costUsd !== null
  return {
    runs: changeLine(cur.runs.length, prev.runs.length, words, (n) => String(n)),
    tokens: changeLine(totalTokens(cur.totals.tokens), totalTokens(prev.totals.tokens), words, formatTokens),
    cost: priced(cur) && priced(prev) ? changeLine(cur.totals.costUsd ?? 0, prev.totals.costUsd ?? 0, words, (n) => costFrameText(n), 0.005) : null
  }
}

function sparkOf(points: readonly UsageTrendPoint[], k: 'runs' | 'tokens' | 'cost'): SparkPoint[] {
  return points.map((p) => {
    if (p.runs === 0) return { value: 0, kind: 'empty' }
    if (k === 'runs') return { value: p.runs, kind: 'known' }
    if (k === 'tokens') return { value: totalTokens(p.tokens), kind: 'known' }
    if (p.costUsd === null) return { value: null, kind: 'unknown' }
    return { value: p.costUsd, kind: p.costUnknownRuns > 0 ? 'partial' : 'known' }
  })
}

/** Five x labels spread over the buckets; the last reads "Today" while the range runs. */
function trendLabels(points: readonly UsageTrendPoint[], bucket: TrendBucket, running: boolean): string[] {
  const n = points.length
  if (n === 0) return []
  const picks = [...new Set(n <= 5 ? points.map((_, i) => i) : [0, 1, 2, 3, 4].map((k) => Math.round((k * (n - 1)) / 4)))]
  return picks.map((i, k) => (k === picks.length - 1 && running && bucket === 'day' ? 'Today' : axisLabel(points[i]!.start, bucket)))
}

/**
 * History > Trends (app redesign P2, docs/design/app-design-system/pages/Trends.md): the project's usage over a range.
 * A context row (sentence, range, month, group by, See all projects, Export), four stat tiles with change lines and
 * sparklines, one Columns chart per day or week with its table, and By role and By kind tables with share meters. Figures
 * and the chart come only from the chart kit; unknown cost is never $0.
 */
export default function UsageTrends({
  projectId,
  viewSwitch
}: {
  projectId: string
  /** History's Runs / Trends switch (RunHistory owns it); drawn first in the filters of Trends' context row (Trends.md section 2). */
  viewSwitch?: ReactNode
}): ReactElement {
  const [range, setRange] = useState<TrendsRange>(() => loadRange(projectId))
  const [bucket, setBucket] = useState<TrendBucket>('day')
  const [metric, setMetric] = useState<TrendMetric>('tokens')
  const [stats, setStats] = useState<UsageStats | null>(null)
  const [prev, setPrev] = useState<UsageStats | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [drawSeq, setDrawSeq] = useState(0)
  const [csvStatus, setCsvStatus] = useState<{ text: string; failed: boolean } | null>(null)
  const [csvBusy, setCsvBusy] = useState(false)
  const openUsage = useAppStore((s) => s.openUsage)
  const projectName = useAppStore((s) => s.projects.find((p) => p.id === projectId)?.name ?? '')
  const months = useMemo(() => monthOptions(Date.now()), [])
  const rangeKey = rangeToKey(range)
  const monthId = useId()

  useEffect(() => {
    setRange(loadRange(projectId))
  }, [projectId])

  useEffect(() => {
    setCsvStatus(null)
  }, [projectId, rangeKey])

  const pickRange = useCallback(
    (choice: RangeChoice) => {
      const next: TrendsRange = choice === 'month' ? { kind: 'month', month: months[0].value } : { kind: 'days', days: Number(choice) as 7 | 30 | 90 }
      setRange(next)
      saveRange(projectId, next)
      setDrawSeq((n) => n + 1)
    },
    [months, projectId]
  )
  const pickMonth = useCallback(
    (month: string) => {
      const next: TrendsRange = { kind: 'month', month }
      setRange(next)
      saveRange(projectId, next)
      setDrawSeq((n) => n + 1)
    },
    [projectId]
  )

  const noRuns = !!stats && stats.runs.length === 0

  const copyCsv = useCallback(async () => {
    setCsvBusy(true)
    try {
      const csv = await window.orgai.runs.usageCsv(queryFor(projectId, range, Date.now()))
      // No BOM on the clipboard: pasted text would start with an invisible character.
      await navigator.clipboard.writeText(csv.replace(/^﻿/, ''))
      setCsvStatus({ text: copiedText(csvRowCount(csv)), failed: false })
    } catch (e) {
      setCsvStatus({ text: `Could not copy: ${cleanIpcError(e)}`, failed: true })
    } finally {
      setCsvBusy(false)
    }
  }, [projectId, range])

  const saveCsv = useCallback(async () => {
    setCsvBusy(true)
    try {
      const csv = await window.orgai.runs.usageCsv(queryFor(projectId, range, Date.now()))
      // Exactly one BOM (main already writes one) keeps spreadsheet apps from misreading non-ASCII titles.
      const url = URL.createObjectURL(new Blob(['﻿', csv.replace(/^﻿/, '')], { type: 'text/csv;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url
      a.download = csvFileName(projectName, range)
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
      // The renderer cannot see where or whether the download finishes, so the notice says only what is known.
      setCsvStatus({ text: 'Your browser is saving the CSV.', failed: false })
    } catch (e) {
      setCsvStatus({ text: `Could not save: ${cleanIpcError(e)}`, failed: true })
    } finally {
      setCsvBusy(false)
    }
  }, [projectId, range, projectName])

  useEffect(() => {
    let live = true
    setLoading(true)
    setError(null)
    const now = Date.now()
    window.orgai.runs
      .usageStats({ ...queryFor(projectId, range, now), bucket })
      .then((s) => {
        if (live) setStats(s)
      })
      .catch((e: unknown) => {
        if (live) setError(cleanIpcError(e))
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    // The period before, for the change lines; a failure leaves them out.
    const p = previousTrendsSpan(range, now)
    window.orgai.runs
      .usageStats({ projectId, kinds: ALL_KINDS, since: p.since, until: p.until, bucket, limit: USAGE_STATS_MAX_LIMIT })
      .then((s) => {
        if (live) setPrev(s)
      })
      .catch(() => {
        if (live) setPrev(null)
      })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, rangeKey, bucket, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const sentence = stats ? (
    <>
      <b>
        {stats.runs.length}
        {stats.truncated ? '+' : ''} {stats.runs.length === 1 ? 'run' : 'runs'}
      </b>{' '}
      {trendsPeriodWords(range)} · every kind of run
    </>
  ) : (
    <>{trendsPeriodWords(range)} · every kind of run</>
  )

  return (
    <div className="ut" data-testid="usage-trends">
      <div className="ui-ctx" data-testid="trends-controls">
        <p className="ui-sum" data-testid="trends-scope">
          {sentence}
        </p>
        <div className="ui-ctx-filters">
          {viewSwitch}
          <SegmentedControl<RangeChoice>
            label="Range"
            value={range.kind === 'month' ? 'month' : (String(range.days) as RangeChoice)}
            options={[
              { value: '7', label: '7 days' },
              { value: '30', label: '30 days' },
              { value: '90', label: '90 days' },
              { value: 'month', label: 'Month' }
            ]}
            onChange={pickRange}
          />
          {range.kind === 'month' && (
            <>
              <label className="sr-only" htmlFor={monthId}>
                Month
              </label>
              <select id={monthId} className="select" aria-label="Month" data-testid="trends-month" value={range.month} onChange={(e) => pickMonth(e.target.value)}>
                {months.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </>
          )}
          <SegmentedControl<TrendBucket>
            label="Group by"
            value={bucket}
            options={[
              { value: 'day', label: 'Day' },
              { value: 'week', label: 'Week' }
            ]}
            onChange={(b) => {
              setBucket(b)
              setDrawSeq((n) => n + 1)
            }}
          />
        </div>
        <div className="ui-ctx-actions">
          <Button variant="link" size="sm" testId="trends-see-all" onClick={() => openUsage({ projectIds: [projectId], period: usagePeriodOfRange(range, Date.now()) })}>
            See all projects
          </Button>
          <ExportMenu onCopy={() => void copyCsv()} onSave={() => void saveCsv()} disabled={!stats || noRuns} busy={csvBusy} testId="trends-export" copyTestId="trends-copy-csv" saveTestId="trends-save-csv" />
        </div>
      </div>
      <p key={csvStatus?.failed ? 'failed' : 'ok'} className={`usage-csv-status${csvStatus?.failed ? ' is-failed' : ''}`} role={csvStatus?.failed ? 'alert' : 'status'} data-testid="trends-csv-status">
        {csvStatus?.text ?? ''}
      </p>
      <div className="ut-body" aria-busy={loading} data-stale={loading && !!stats ? 'true' : undefined}>
        {error ? (
          <Banner
            tone="danger"
            title="Could not load usage"
            actions={
              <Button size="sm" onClick={retry}>
                Retry
              </Button>
            }
            testId="trends-error"
          >
            {error}
          </Banner>
        ) : !stats ? (
          <p className="usage-muted" role="status" data-testid="trends-loading">
            Loading usage...
          </p>
        ) : stats.runs.length === 0 ? (
          <EmptyState compact icon={ChartColumn} title="No runs in this range" description="Try another range." testId="trends-empty" />
        ) : (
          <TrendsBody stats={stats} prev={prev} range={range} bucket={bucket} metric={metric} onMetric={(m) => {
              setMetric(m)
              setDrawSeq((n) => n + 1)
            }} drawSeq={drawSeq} />
        )}
      </div>
    </div>
  )
}

function TrendsArrival({ signature, children }: { signature: string; children: (arriving: boolean) => ReactNode }): ReactElement {
  const arriving = usePageArrival('trends', signature)
  return <>{children(arriving)}</>
}

function TrendsBody({
  stats,
  prev,
  range,
  bucket,
  metric,
  onMetric,
  drawSeq
}: {
  stats: UsageStats
  prev: UsageStats | null
  range: TrendsRange
  bucket: TrendBucket
  metric: TrendMetric
  onMetric: (m: TrendMetric) => void
  drawSeq: number
}): ReactElement {
  const { totals } = stats
  const still = useReducedMotion()
  const [table, setTable] = useState(false)
  const tableId = useId()
  const points = useMemo(() => {
    const span = chartSpan(range, stats.generatedAt)
    return fillBuckets(stats.trend, span.since, span.until, bucket)
  }, [stats, range, bucket])
  const summaries = useProjectSummaries()
  const summaryById = useMemo(() => new Map(summaries.map((s) => [s.id, s])), [summaries])
  const kinds = useMemo(() => groupByKind(stats.runs, (id) => summaryById.get(id)), [stats.runs, summaryById])
  const roles = useMemo(() => mergeRoleRows(stats.roles).sort((a, b) => totalTokens(b.tokens) - totalTokens(a.tokens)), [stats.roles])
  const roleShares = useMemo(() => shares(roles.map((r) => totalTokens(r.tokens))), [roles])
  const kindShares = useMemo(() => shares(kinds.map((k) => totalTokens(k.tokens))), [kinds])
  const words = trendsPreviousWords(range, stats.generatedAt)
  const changes = useMemo(() => trendsChanges(stats, prev, words), [stats, prev, words])
  const lb = !!stats.truncated
  const unpriced = unpricedRunsOf(stats)
  const totalCost: CostInput = { ...totals, sourceMixed: true, ...(lb && totals.costUsd !== null ? { costPartial: true } : {}) }
  const costFig = costFigure(totalCost)
  const slots = useMemo(() => trendSlots(points, metric, bucket), [points, metric, bucket])
  const unit = bucket === 'week' ? 'week' : 'day'
  const running = trendsRunning(range, stats.generatedAt)
  const labels = trendLabels(points, bucket, running)
  const nowIdx = running ? points.length - 1 : undefined
  const anyPriceGap = metric === 'cost' && slots.some((s) => s.state === 'unknown' || s.state === 'partial')
  const legend: LegendItem[] = anyPriceGap ? [{ key: 'unpriced', name: 'Some runs not priced', variant: 'stripe' }] : []
  const busiest = points.reduce<UsageTrendPoint | null>((b, p) => (!b || totalTokens(p.tokens) > totalTokens(b.tokens) ? p : b), null)
  const series = [{ key: 'all', name: metric === 'tokens' ? 'Tokens' : 'Cost', index: 0 }]
  const tableData = columnsTable({ slots, metric, series }, `Usage per ${unit}`, bucket === 'week' ? 'Week of' : 'Day')
  const lbTitle = 'A lower bound: more runs matched than the list holds, so the figures count only the newest 2,000.'
  const costValue = (
    <>
      <span aria-hidden="true">{costFig.text}</span>
      <span className="sr-only">{costFig.srText}</span>
    </>
  )
  const tokenTitle = `Input ${formatTokens(totals.tokens.input)}, output ${formatTokens(totals.tokens.output)}, cache read ${formatTokens(totals.tokens.cacheRead)}, cache write ${formatTokens(totals.tokens.cacheWrite)}`
  return (
    <TrendsArrival signature={`${rangeToKey(range)}|${bucket}|${stats.runs.length}`}>
      {(arriving) => {
        const draw = (arriving || drawSeq > 0) && !still
        const common = { arriving, still, drawSeq, size: 'card' as const }
        const band = (slot: number): { className?: string; style?: CSSProperties } => (arriving ? { className: 'motion-arrive-band', style: { '--i': slot } as CSSProperties } : {})
        const sp = (k: 'runs' | 'tokens' | 'cost', id: string) => ({ points: sparkOf(points, k), draw, drawKey: drawSeq, testId: id })
        return (
          <div className="ui-grid ut-grid" data-testid="trends-totals">
            {lb && (
              <div>
                <Banner tone="warning" variant="notice" testId="trends-truncated">
                  More runs matched than the list holds: every figure counts only the newest 2,000 runs, so it is a lower bound. Pick a shorter range to see all.
                </Banner>
              </div>
            )}
            <div className={`c3 ui-card usage-tilecard is-bare ${band(1).className ?? ''}`.trim()} style={band(1).style}>
              <StatTile {...common} label="Runs" value={`${stats.runs.length}${lb ? '+' : ''}`} valueNumber={stats.runs.length} format={(n) => `${Math.round(n)}${lb ? '+' : ''}`} state={lb ? 'lower-bound' : 'known'} {...(lb ? { title: lbTitle } : {})} delta={changes.runs} sparkline={sp('runs', 'trends-spark-runs')} testId="trends-stat-runs" />
            </div>
            <div className={`c3 ui-card usage-tilecard is-bare ${band(1).className ?? ''}`.trim()} style={band(1).style}>
              <StatTile {...common} label="Tokens" value={`${formatTokens(totalTokens(totals.tokens))}${lb ? '+' : ''}`} valueNumber={totalTokens(totals.tokens)} format={(n) => `${formatTokens(Math.round(n))}${lb ? '+' : ''}`} state={lb ? 'lower-bound' : 'known'} title={lb ? lbTitle : tokenTitle} delta={changes.tokens} sparkline={sp('tokens', 'trends-spark-tokens')} testId="trends-stat-tokens" />
            </div>
            <div className={`c3 ui-card usage-tilecard is-bare ${band(1).className ?? ''}`.trim()} style={band(1).style}>
              <StatTile
                {...common}
                label="Estimated cost"
                value={costValue}
                valueNumber={costFig.value}
                format={(n) => costFrameText(n, { lowerBound: costFig.lowerBound })}
                state={costFig.kind === 'unknown' ? 'unknown' : 'known'}
                title={costFig.title}
                delta={unpriced > 0 ? { dir: 'same', text: `${unpriced} ${unpriced === 1 ? 'run' : 'runs'} not priced` } : changes.cost}
                sparkline={sp('cost', 'trends-spark-cost')}
                testId="trends-stat-cost"
              />
            </div>
            <div className={`c3 ui-card usage-tilecard is-bare ${band(1).className ?? ''}`.trim()} style={band(1).style}>
              <StatTile
                {...common}
                label="Run time"
                value={`${formatDuration(totals.wallMs)}${lb ? '+' : ''}`}
                valueNumber={totals.wallMs}
                format={(n) => `${formatDuration(Math.round(n))}${lb ? '+' : ''}`}
                {...(lb ? { title: lbTitle } : {})}
                delta={{ dir: 'same', text: `${formatDuration(totals.waitingMs)}${lb ? '+' : ''} waiting on you` }}
                testId="trends-stat-time"
              />
            </div>
            <div {...band(2)}>
              <Card
                title={`Per ${unit}`}
                testId="trends-chart-card"
                action={
                  <span className="usage-card-tools">
                    <SegmentedControl<TrendMetric>
                      size="sm"
                      label="Chart shows"
                      value={metric}
                      options={[
                        { value: 'tokens', label: 'Tokens' },
                        { value: 'cost', label: 'Cost' }
                      ]}
                      onChange={onMetric}
                    />
                    <button type="button" className="btn ghost sm" aria-pressed={table} aria-controls={tableId} data-testid="trends-table-toggle" onClick={() => setTable((v) => !v)}>
                      Table
                    </button>
                  </span>
                }
              >
                <ChartLegend items={legend} label="Chart key" testId="trends-legend" />
                <div hidden={table} data-testid="trends-chart">
                  <Columns
                    slots={slots}
                    metric={metric}
                    series={series}
                    height={200}
                    xLabels={labels}
                    {...(nowIdx !== undefined ? { nowIndex: nowIdx } : {})}
                    ariaLabel={`${metric === 'tokens' ? 'Tokens' : 'Cost'} per ${unit} for ${points.length} ${unit}s.${busiest && busiest.runs > 0 ? ` Busiest ${unit} ${axisLabel(busiest.start, bucket)}, ${formatTokens(totalTokens(busiest.tokens))} tokens.` : ''}`}
                    hint={columnsHint(unit, false)}
                    draw={draw}
                    drawKey={drawSeq}
                    poolSize={Math.max(31, points.length)}
                    plotTestId="trends-plot"
                    tooltipTestId="trends-tooltip"
                  />
                </div>
                <ChartTable open={table} id={tableId} testId="trends-table" caption={tableData.caption} columns={tableData.columns} rows={tableData.rows} />
              </Card>
            </div>
            <div className={`c6 ${band(3).className ?? ''}`.trim()} style={band(3).style}>
              <Card title="By role" testId="trends-roles-card">
                <div className="usage-scroll">
                  <table className="ui-table ut-table" aria-label="Usage per role" data-testid="trends-roles">
                    <thead>
                      <tr>
                        <th scope="col">Role</th>
                        <th scope="col" className="is-num">
                          Tokens
                        </th>
                        <th scope="col" className="is-num">
                          Cost
                        </th>
                        <th scope="col" className="is-num">
                          Runs
                        </th>
                        <th scope="col">Share</th>
                      </tr>
                    </thead>
                    <tbody>
                      {roles.map((r, i) => (
                        <tr key={r.roleId ?? r.roleSlug}>
                          <th scope="row">{r.roleName}</th>
                          <td className="is-num">{formatTokens(totalTokens(r.tokens))}</td>
                          <td className="is-num">
                            <CostValue value={{ ...r, sourceMixed: true, ...(lb && r.costUsd !== null ? { costPartial: true } : {}) }} />
                          </td>
                          <td className="is-num">{r.runs}</td>
                          <td className="ut-share">
                            <Meter value={roleShares[i] ?? 0} level="" size="sm" label={`${formatShare(roleShares[i] ?? 0)} of tokens`} draw={draw} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
            <div className={`c6 ${band(3).className ?? ''}`.trim()} style={band(3).style}>
              <Card title="By kind" testId="trends-kinds-card">
                <div className="usage-scroll">
                  <table className="ui-table ut-table" aria-label="Usage per kind of run" data-testid="trends-kinds">
                    <thead>
                      <tr>
                        <th scope="col">Kind</th>
                        <th scope="col" className="is-num">
                          Tokens
                        </th>
                        <th scope="col" className="is-num">
                          Cost
                        </th>
                        <th scope="col" className="is-num">
                          Runs
                        </th>
                        <th scope="col">Share</th>
                      </tr>
                    </thead>
                    <tbody>
                      {kinds.map((k, i) => (
                        <tr key={k.label} data-kind={k.label}>
                          <th scope="row">{k.label}</th>
                          <td className="is-num">{formatTokens(totalTokens(k.tokens))}</td>
                          <td className="is-num">
                            <CostValue
                              value={k.costUsd === null ? { costUsd: null, costSource: 'unknown' } : { costUsd: k.costUsd, costSource: 'provider', sourceMixed: true, ...(k.costUnknownRuns > 0 || lb ? { costPartial: true } : {}) }}
                            />
                          </td>
                          <td className="is-num">{k.runs}</td>
                          <td className="ut-share">
                            <Meter value={kindShares[i] ?? 0} level="" size="sm" label={`${formatShare(kindShares[i] ?? 0)} of tokens`} draw={draw} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          </div>
        )
      }}
    </TrendsArrival>
  )
}

