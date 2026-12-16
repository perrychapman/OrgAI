import { useId, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { tierForModel } from '@shared/defaults'
import { costFrameText, NOT_PRICED } from '@shared/view/costFormat'
import { RankedBars, type RankedRow } from '../charts'
import { Card } from '../ui/Card'
import { ChartTable } from './ChartTable'
import { TRUNCATED_LIMIT_LABEL } from '../../lib/usagePage'
import { minutesText, percentText } from '../../lib/usageEfficiency'
import { rowFigures, type UsageData, type UsageFilters } from '../../lib/usageOverview'
import { costByTier, leadComparison, makeTierOf } from '../../lib/usageStaffing'
import { useAppStore } from '../../store/useAppStore'

const runsWord = (n: number): string => `${n.toLocaleString('en-GB')} ${n === 1 ? 'run' : 'runs'}`

/**
 * Cost by tier (Usage.md section 3): ranked bars in the accent hue (the list is not a legend), each tier's cost and share
 * of the priced cost, then two muted lines comparing runs the lead did alone with runs that used reports (medians over
 * team runs). Unpriced runs are left out of the split and the card says how many. The donut is gone.
 */
export function TierCard({ data, truncated, filters, draw, announce }: { data: UsageData; truncated: boolean; filters: UsageFilters; draw: boolean; announce: (t: string) => void }): ReactElement {
  const connections = useAppStore((s) => s.connections)
  const tierOf = useMemo(() => makeTierOf((connections ?? []).map((c) => ({ id: c.connection.id, tierModels: c.connection.tierModels ?? {} })), tierForModel), [connections])
  const [table, setTable] = useState(false)
  const tableId = useId()
  // The rows are the newest N runs when main cut the list; the total then has to be theirs too, or the rest would read as "no tier".
  const rowsOnly = truncated && !data.folded
  const total = useMemo(() => {
    if (!rowsOnly) return data.totals.cost.costUsd
    let sum = 0
    let any = false
    for (const r of data.rows) {
      const c = rowFigures(r, filters.model).cost.costUsd
      if (c !== null) {
        sum += c
        any = true
      }
    }
    return any ? sum : null
  }, [rowsOnly, data.totals.cost.costUsd, data.rows, filters.model])
  const parts = useMemo(() => costByTier(data.rows, total, tierOf, filters.model), [data.rows, total, tierOf, filters.model])
  const cmp = useMemo(() => leadComparison(data.rows), [data.rows])
  const unpriced = data.totals.costUnknownRuns
  const max = parts ? parts.reduce((m, p) => Math.max(m, p.costUsd), 0) : 0
  const rows: RankedRow[] = (parts ?? [])
    .filter((p) => p.costUsd > 0)
    .map((p) => ({ key: p.key, name: p.label, value: `${costFrameText(p.costUsd)} · ${percentText(p.share)}`, share: max > 0 ? p.costUsd / max : 0 }))
  const median = (usd: number | null): string => (usd === null ? NOT_PRICED : costFrameText(usd))
  const line = (label: string, g: { runs: number; medianCostUsd: number | null; medianWallMs: number | null }): string =>
    `${label}: ${runsWord(g.runs)}${g.runs > 0 ? `, median ${median(g.medianCostUsd)}${g.medianWallMs !== null ? `, ${minutesText(g.medianWallMs)}` : ''}` : ''}`
  return (
    <Card
      title="Cost by tier"
      testId="usage-staffing"
      className="usage-tier"
      action={
        rows.length > 0 ? (
          <button type="button" className="btn ghost sm" data-testid="usage-tier-table-toggle" aria-expanded={table} aria-controls={tableId} onClick={() => setTable((v) => !v)}>
            {table ? 'List' : 'Table'}
          </button>
        ) : undefined
      }
    >
      <div hidden={table}>
        <RankedBars rows={rows} draw={draw} empty="Not enough priced runs to split by tier." ariaLabel="Cost by tier" testId="usage-tier-list" />
      </div>
      <ChartTable
        open={table}
        id={tableId}
        testId="usage-tier-table"
        caption="Cost by tier"
        columns={[
          { key: 'tier', label: 'Tier' },
          { key: 'cost', label: 'Cost', numeric: true },
          { key: 'share', label: 'Share', numeric: true }
        ]}
        rows={(parts ?? []).map((p) => ({ key: p.key, data: { tier: p.key }, cells: [p.label, costFrameText(p.costUsd), percentText(p.share)], sort: [p.label, p.costUsd, p.share] }))}
        announce={announce}
      />
      {rowsOnly && parts && <p className="usage-muted">From the newest {TRUNCATED_LIMIT_LABEL} runs.</p>}
      {unpriced > 0 && (
        <p className="usage-muted" data-testid="usage-tier-unpriced">
          {runsWord(unpriced)} unpriced, left out of this split.
        </p>
      )}
      {(cmp.alone.runs > 0 || cmp.withReports.runs > 0) && (
        <div className="usage-lead" data-testid="usage-lead-compare">
          <p className="usage-muted" data-testid="usage-lead-row" data-group="alone">
            {line('Lead alone', cmp.alone)}
          </p>
          <p className="usage-muted" data-testid="usage-lead-row" data-group="reports">
            {line('With reports', cmp.withReports)}
          </p>
        </div>
      )}
    </Card>
  )
}
