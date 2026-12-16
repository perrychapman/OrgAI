import { useId, useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import { CostStrip, LaneKey, RunLanes, stripModel, stripSentence, type LaneKeyLine } from '../charts'
import { Card } from '../ui/Card'
import { connectionLabel } from '../../lib/connectionLabel'
import { lanesFromMedians, LANES_MIN_RUNS } from '../../lib/usageBoard'
import { runCosts } from '../../lib/usagePage'
import {
  efficiencyByProject,
  efficiencyMeasures,
  sortEfficiencyRows,
  sortedByText,
  type EfficiencyColumn,
  type EfficiencyMeasure,
  type SortDir
} from '../../lib/usageEfficiency'
import type { UsageData } from '../../lib/usageOverview'
import DefinedTerm from './DefinedTerm'
import type { WastefulSort } from './panelProps'
import { SortTh, TableWrap } from './usageTableParts'

const COLUMNS: { col: EfficiencyColumn; label: string; num: boolean }[] = [
  { col: 'project', label: 'Project', num: false },
  { col: 'runs', label: 'Runs', num: true },
  { col: 'cost', label: 'Cost per run', num: true },
  { col: 'cache', label: 'Cache hit', num: true },
  { col: 'tokens-per-turn', label: 'Tokens per turn', num: true },
  { col: 'retries', label: 'Retries per 100 turns', num: true },
  { col: 'no-result', label: 'No-result share', num: true },
  { col: 'idle', label: 'Idle share', num: true }
]

/** The key's order (Usage.md section 3 "Efficiency"): time to first report, overlap, no result, median run. */
const ORDER: EfficiencyMeasure['key'][] = ['first-spawn', 'overlap', 'no-result', 'cost-per-run']
const KEY_NAME: Record<EfficiencyMeasure['key'], string> = {
  'first-spawn': 'Time to first report.',
  overlap: 'Overlap.',
  'no-result': 'No result.',
  'cost-per-run': 'Median run.'
}

function MeasureValue({ m, onPick }: { m: EfficiencyMeasure; onPick: (m: EfficiencyMeasure) => void }): ReactElement {
  const id = useId()
  if (m.value === null) {
    return (
      <span className="usage-eff-none" data-testid="usage-eff-value" data-enough="false">
        Too few runs
      </span>
    )
  }
  if (!m.sort) {
    return (
      <span data-testid="usage-eff-value" data-static="true">
        {m.value}
      </span>
    )
  }
  return (
    <>
      <button type="button" className="usage-eff-value" data-testid="usage-eff-value" aria-label={`${m.label}: ${m.value}. Sort Runs worth a look by it`} aria-describedby={`${id}-d`} onClick={() => onPick(m)}>
        {m.value}
      </button>
      <span id={`${id}-d`} hidden>
        {m.reading}
      </span>
    </>
  )
}

/**
 * Efficiency (Usage.md section 3 "Efficiency", NEW-FUNCTIONALITY B3): the typical team run as lanes drawn from the
 * medians and labelled as a schematic, the numbered key with today's four measures (a cost or no-result value sorts Runs
 * worth a look), the cost of every priced run on a log strip, and the by-project table behind the Table button.
 */
export function EfficiencyCard({ data, onPickSignal, announce, draw }: { data: UsageData; onPickSignal: (sort: WastefulSort) => void; announce: (t: string) => void; draw: boolean }): ReactElement {
  const opts = useMemo(() => ({ connectionName: (id: string) => connectionLabel(id), trend: data.trend }), [data.trend])
  const measures = useMemo(() => efficiencyMeasures(data.rows), [data.rows])
  const lanes = useMemo(() => lanesFromMedians(data.rows), [data.rows])
  const strip = useMemo(() => stripModel({ runs: runCosts(data.rows, null).known.map((cost) => ({ cost })) }), [data.rows])
  const byProject = useMemo(() => efficiencyByProject(data.rows, opts), [data.rows, opts])
  const [table, setTable] = useState(false)
  const tableId = useId()
  const [sort, setSort] = useState<{ col: EfficiencyColumn; dir: SortDir }>({ col: 'runs', dir: 'desc' })
  const sorted = useMemo(() => sortEfficiencyRows(byProject, sort.col, sort.dir), [byProject, sort])
  const pick = (m: EfficiencyMeasure): void => {
    if (!m.sort) return
    onPickSignal(m.sort)
    announce(sortedByText(m.sort))
  }
  const onSort = (col: EfficiencyColumn): void => setSort((s) => (s.col === col ? { col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { col, dir: col === 'project' ? 'asc' : 'desc' }))
  const lines: LaneKeyLine[] = ORDER.map((k, i) => {
    const m = measures.find((x) => x.key === k)!
    return {
      key: k,
      pin: i + 1,
      value: <MeasureValue m={m} onPick={pick} />,
      name: (
        <DefinedTerm text={m.definition} align="end" testId="usage-eff-term">
          {KEY_NAME[k]}
        </DefinedTerm>
      ),
      text: m.reading,
      ...(k === 'cost-per-run' && strip.drawable ? { children: <CostStrip model={strip} runs={[]} ariaLabel={stripSentence(strip)} testId="usage-cost-strip" /> } : {})
    }
  })
  return (
    <Card
      title="Efficiency"
      testId="usage-efficiency"
      className="usage-eff"
      action={
        byProject.length > 0 ? (
          <button type="button" className="btn ghost sm" data-testid="usage-eff-table-toggle" aria-expanded={table} aria-controls={tableId} onClick={() => setTable((v) => !v)}>
            {table ? 'Picture' : 'Table'}
          </button>
        ) : undefined
      }
    >
      {data.rows.length === 0 ? (
        <p className="usage-muted">No runs in this view.</p>
      ) : (
        <div className={`usage-eff-wrap${lanes ? '' : ' is-key-only'}`} hidden={table}>
          <div className="usage-eff-pic">
            {lanes ? (
              <>
                <p className="usage-eff-t" data-testid="usage-eff-caption">
                  The typical run of {lanes.runs}, built from medians: a schematic, not one measured run.
                </p>
                <RunLanes lanes={lanes.lanes} axis={lanes.axis} legend={lanes.legend} ariaLabel={lanes.sentence} draw={draw} testId="usage-eff-lanes" />
              </>
            ) : (
              <p className="usage-muted" data-testid="usage-eff-caption">
                The typical run is drawn once {LANES_MIN_RUNS} team runs have used reports.
              </p>
            )}
          </div>
          <div data-testid="usage-eff-main">
            <LaneKey lines={lines} testId="usage-eff-key" />
          </div>
        </div>
      )}
      <div id={tableId} hidden={!table}>
        {table && (
          <TableWrap label="Efficiency by project">
            <table className="ui-table" data-testid="usage-eff-table">
              <caption className="sr-only">Efficiency by project</caption>
              <thead>
                <tr>
                  {COLUMNS.map((c) => (
                    <SortTh key={c.col} label={c.label} col={c.col} active={sort.col} dir={sort.dir} onSort={onSort} num={c.num} sticky={c.col === 'project'} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.projectId} data-project={r.projectId}>
                    <th scope="row" className="is-sticky" title={r.project}>
                      <span className="usage-clip">{r.project}</span>
                      {r.removed && <span className="usage-line2">Project removed</span>}
                    </th>
                    <td className="is-num">{r.cells.runs}</td>
                    <td className="is-num">{r.cells.cost}</td>
                    <td className="is-num">{r.cells.cache}</td>
                    <td className="is-num">{r.cells['tokens-per-turn']}</td>
                    <td className="is-num">{r.cells.retries}</td>
                    <td className="is-num">{r.cells['no-result']}</td>
                    <td className="is-num">{r.cells.idle}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </div>
    </Card>
  )
}
