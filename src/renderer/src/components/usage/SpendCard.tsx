import { useId, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { ChartLegend, Columns, columnsHint, columnsTable, type ColumnSeries, type ColumnSlot, type LegendItem } from '../charts'
import { Card } from '../ui/Card'
import { SegmentedControl } from '../ui/SegmentedControl'
import { Popover } from '../ui/Popover'
import { Checkbox } from '../ui/Checkbox'
import { Icon } from '../ui/Icon'
import { ChartTable } from './ChartTable'
import { METRIC_WORD } from '../../lib/usageDashboard'
import type { Metric } from '../../lib/usageCharts'
import { bucketRefusal, type ChartBucket, type UsageBucket } from '../../lib/usageOverview'

const BUCKETS: { value: UsageBucket; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' }
]

/** Group by Day / Week / Month (a choice the span refuses is inert, with its reason), in the Chart options popover. */
function BucketControl({ value, days, onChange }: { value: UsageBucket; days: number; onChange: (b: UsageBucket) => void }): ReactElement {
  const name = useId()
  return (
    <fieldset className="usage-opts-group">
      <legend>Group by</legend>
      <div className="seg size-sm" role="radiogroup" aria-label="Group by" data-testid="usage-bucket">
        {BUCKETS.map((b) => {
          const why = bucketRefusal(b.value, days)
          const reasonId = `${name}-${b.value}`
          return (
            <label key={b.value} className={`seg-item${value === b.value ? ' on' : ''}${why ? ' is-inert' : ''}`} title={why ?? undefined}>
              <input
                type="radio"
                name={name}
                value={b.value}
                checked={value === b.value}
                aria-disabled={why ? 'true' : undefined}
                aria-describedby={why ? reasonId : undefined}
                onChange={() => {
                  if (!why) onChange(b.value)
                }}
              />
              {b.label}
              {why && (
                <span id={reasonId} className="sr-only">
                  {why}
                </span>
              )}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

export interface SpendCardProps {
  slots: ColumnSlot[]
  bucket: ChartBucket
  series: ColumnSeries[]
  metric: Metric
  onMetric: (m: Metric) => void
  hidden: ReadonlySet<string>
  onToggleSeries: (key: string, name: string) => void
  onRefuseSeries: (key: string, name: string) => void
  highlight: string | null
  onHighlight: (key: string | null) => void
  xLabels: string[]
  nowIndex?: number
  pickedIndex: number | null
  onPick: (i: number, seriesKey?: string) => void
  onClearPick?: () => void
  /** The earlier period, slot for slot, while Compare is on. */
  previous: (ColumnSlot | null)[] | null
  overlay: boolean
  /** Why Compare cannot be turned on; null when it can. */
  overlayWhy: string | null
  onOverlay: (on: boolean) => void
  /** The bucket the person chose (Chart options); null on Today (the hour chart has no choice). */
  groupBy: { value: UsageBucket; days: number; onChange: (b: UsageBucket) => void } | null
  draw: boolean
  drawKey: number
  announce: (text: string) => void
  /** A line under the chart when its figures are a lower bound (Today folded from cut-short rows). */
  note?: string | null
}

/**
 * Spend over time (Usage.md section 3): the kit's Columns, stacked by project, with the metric switch, the Table button
 * (one Tab before the plot: the exact alternative a screen reader in browse mode can always reach, impl/F3.md M4) and one
 * Chart options popover holding Compare and Group by.
 */
export function SpendCard(p: SpendCardProps): ReactElement {
  const [table, setTable] = useState(false)
  const tableId = useId()
  const unit = p.bucket === 'hour' ? 'hour' : p.bucket
  const stacked = p.series.length >= 2
  const anyUnknown = p.metric === 'cost' && p.slots.some((s) => s.state === 'unknown')
  const anyPartial = p.metric === 'cost' && p.slots.some((s) => s.state === 'partial')
  const legend: LegendItem[] = useMemo(
    () => [
      ...(stacked ? p.series.map((s) => ({ key: s.key, name: s.name, series: s.index, hidden: p.hidden.has(s.key) })) : []),
      ...(anyPartial ? [{ key: 'partial', name: 'Partly priced (at least)', variant: 'stripe' as const }] : []),
      ...(anyUnknown ? [{ key: 'unknown', name: 'Not priced', variant: 'hatch' as const }] : []),
      ...(p.previous ? [{ key: 'previous', name: 'Previous period', variant: 'line' as const }] : [])
    ],
    [stacked, p.series, p.hidden, anyPartial, anyUnknown, p.previous]
  )
  const nameOf = (key: string): string => p.series.find((s) => s.key === key)?.name ?? key
  const model = { slots: p.slots, metric: p.metric, series: p.series, hidden: p.hidden }
  const tableData = columnsTable(model, `Spend over time by project, ${METRIC_WORD[p.metric].toLowerCase()} per ${unit}`, p.bucket === 'hour' ? 'Hour' : 'Period')
  return (
    <Card
      title="Spend over time"
      testId="usage-spend"
      className="usage-spend"
      action={
        <div className="usage-card-tools">
          <div data-testid="usage-spend-metric">
            <SegmentedControl<Metric>
              size="sm"
              label="Chart shows"
              value={p.metric}
              options={[
                { value: 'cost', label: METRIC_WORD.cost },
                { value: 'tokens', label: METRIC_WORD.tokens },
                { value: 'runs', label: METRIC_WORD.runs }
              ]}
              onChange={p.onMetric}
            />
          </div>
          <Popover
            trigger={<Icon icon={SlidersHorizontal} size="sm" />}
            triggerLabel="Chart options"
            triggerTitle="Chart options"
            triggerClassName="icon-btn size-sm"
            triggerTestId="usage-spend-options"
            label="Chart options"
            placement="bottom-end"
            className="usage-opts-panel"
            testId="usage-spend-options-panel"
          >
            <div className="usage-opts">
              <div className="usage-opts-group" data-testid="usage-spend-overlay-row">
                <Checkbox
                  checked={p.overlay}
                  disabled={p.overlayWhy !== null && !p.overlay}
                  onChange={(on) => p.onOverlay(on)}
                  label="Compare with the previous period"
                  description={p.overlayWhy ?? 'Drawn as a dashed outline over each slot.'}
                  testId="usage-spend-overlay"
                />
              </div>
              {p.groupBy ? <BucketControl {...p.groupBy} /> : <p className="usage-muted">Today is drawn by the hour.</p>}
            </div>
          </Popover>
          {/* Last in the head, so the table view is the Tab stop right before the plot (Shift+Tab from the plot). */}
          <button type="button" className="btn ghost sm" data-testid="usage-spend-table-toggle" aria-expanded={table} aria-controls={tableId} onClick={() => setTable((v) => !v)}>
            {table ? 'Chart' : 'Table'}
          </button>
        </div>
      }
    >
      <div hidden={table}>
        <Columns
          slots={p.slots}
          metric={p.metric}
          series={p.series}
          hidden={p.hidden}
          highlight={p.highlight}
          height={220}
          xLabels={p.xLabels}
          {...(p.nowIndex !== undefined ? { nowIndex: p.nowIndex } : {})}
          {...(p.previous ? { previous: p.previous } : {})}
          pickedIndex={p.pickedIndex}
          onPick={p.onPick}
          {...(p.onClearPick ? { onClearPick: p.onClearPick } : {})}
          ariaLabel={`${METRIC_WORD[p.metric]} stacked by project for the chosen period: by ${unit}`}
          hint={columnsHint(unit, true)}
          draw={p.draw}
          drawKey={p.drawKey}
          poolSize={31}
          testId="usage-spend-chart"
          plotTestId="usage-spend-plot"
          tooltipTestId="usage-chart-tooltip"
        />
      </div>
      {/* The legend follows the plot (deviation from the board, which draws it under the title): its toggles would
          otherwise sit between the Table button and the plot in the Tab order. */}
      <ChartLegend
        items={legend}
        onToggle={stacked ? (key) => p.onToggleSeries(key, nameOf(key)) : undefined}
        onRefuse={(key) => p.onRefuseSeries(key, nameOf(key))}
        onHighlight={p.onHighlight}
        testId="usage-spend-legend"
      />
      {p.note && (
        <p className="usage-muted" data-testid="usage-spend-note">
          {p.note}
        </p>
      )}
      <ChartTable open={table} id={tableId} testId="usage-spend-table" caption={tableData.caption} columns={tableData.columns} rows={tableData.rows} announce={p.announce} />
    </Card>
  )
}
