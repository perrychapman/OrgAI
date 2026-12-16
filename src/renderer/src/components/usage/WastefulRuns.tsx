import type { ReactElement } from 'react'
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Card } from '../ui/Card'
import { formatDateTime } from '../../lib/dates'
import { effectiveWastefulSort, runReasons, WASTEFUL_MORE, WASTEFUL_SHOWN, WASTEFUL_SORT_LABELS, wastefulRuns } from '../../lib/usageEfficiency'
import { reasonParts } from '../../lib/usageDefinitions'
import { rowCostInput, rowKindWord, rowName, rowStatusWord, rowTime } from '../../lib/usageRuns'
import type { UsageData } from '../../lib/usageOverview'
import { useAppStore } from '../../store/useAppStore'
import { Button } from '../ui/Button'
import DefinedTerm from './DefinedTerm'
import { CostValue } from './CostValue'
import type { WastefulSort } from './panelProps'
import { RunDetailRow, RunStatusMark, RunToggle, TableWrap } from './usageTableParts'

const SORTS: WastefulSort[] = ['no-result', 'cost', 'cache', 'retries', 'nudges', 'idle']
const COLS = 5

/**
 * Runs worth a look (Usage.md section 3): a table with Run, Project, Why, Time and Cost, sorted by the select. Each row
 * keeps its detail toggle with every reason, the "No result" tag and "Show N more". Run names and project names are plain
 * text.
 */
export default function WastefulRuns({ data, sort, onSort, focusSeq }: { data: UsageData; sort: WastefulSort; onSort: (s: WastefulSort) => void; focusSeq: number }): ReactElement {
  const openRun = useAppStore((s) => s.openUsageRun)
  const rootRef = useRef<HTMLDivElement>(null)
  const heading = (): HTMLElement | null => rootRef.current?.closest('section')?.querySelector<HTMLElement>('h2') ?? null
  const selectId = useId()
  const [expanded, setExpanded] = useState(false)
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set())
  const toggle = (id: string): void => {
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
    setTouched((s) => (s.has(id) ? s : new Set(s).add(id)))
  }

  // An efficiency value picked the sort: the heading takes focus (not on first mount).
  const seen = useRef(focusSeq)
  useEffect(() => {
    if (focusSeq !== seen.current) {
      seen.current = focusSeq
      const h = heading()
      if (h) {
        h.tabIndex = -1
        h.focus()
      }
    }
  }, [focusSeq])

  // "Show N more" takes the button away: focus the first newly shown row's open button, else the heading (never body).
  const focusAfterMore = useRef<string | null>(null)
  useEffect(() => {
    const id = focusAfterMore.current
    if (!id) return
    focusAfterMore.current = null
    const row = rootRef.current?.querySelector<HTMLElement>(`[data-testid="usage-wasteful-row"][data-run="${CSS.escape(id)}"]`)
    const h = heading()
    if (h) h.tabIndex = -1
    ;(row?.querySelector<HTMLElement>('.usage-run-open') ?? h)?.focus()
  }, [expanded])

  const effective = effectiveWastefulSort(sort, data.rows)
  const entries = useMemo(() => wastefulRuns(data.rows, effective), [data.rows, effective])
  const shown = entries.slice(0, expanded ? WASTEFUL_MORE : WASTEFUL_SHOWN)
  const more = Math.min(entries.length, WASTEFUL_MORE) - shown.length
  const options = effective === 'cost' && sort === 'no-result' ? SORTS.filter((s) => s !== 'no-result') : SORTS
  const anyUnknown = shown.some((e) => e.unknownCost)

  return (
    <Card
      title="Runs worth a look"
      testId="usage-wasteful"
      className="usage-wasteful"
      action={
        <span className="usage-card-tools">
          <label htmlFor={selectId} className="sr-only">
            Sort by
          </label>
          <select id={selectId} className="select usage-sm-select" aria-label="Sort by" data-testid="usage-wasteful-sort" value={effective} onChange={(e) => onSort(e.target.value as WastefulSort)}>
            {options.map((s) => (
              <option key={s} value={s}>
                {WASTEFUL_SORT_LABELS[s]}
              </option>
            ))}
          </select>
        </span>
      }
    >
      <div ref={rootRef}>
        <p className="usage-muted" data-testid="usage-wasteful-note">
          Where spend and results diverge most.
        </p>
        {entries.length === 0 ? (
          <p className="usage-muted" data-testid="usage-wasteful-empty">
            Nothing stands out in this period.
          </p>
        ) : (
          <>
            <TableWrap label="Runs worth a look">
              <table className="ui-table usage-wasteful-table">
                <caption className="sr-only">Runs worth a look, sorted by {WASTEFUL_SORT_LABELS[effective].toLowerCase()}</caption>
                <colgroup>
                  <col style={{ width: '38%' }} />
                  <col style={{ width: '20%' }} />
                  <col style={{ width: '22%' }} />
                  <col style={{ width: '10%' }} />
                  <col style={{ width: '10%' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Run</th>
                    <th scope="col">Project</th>
                    <th scope="col">Why</th>
                    <th scope="col" className="is-num">
                      Time
                    </th>
                    <th scope="col" className="is-num">
                      Cost
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((e) => {
                    const r = e.row
                    const name = rowName(r)
                    const status = rowStatusWord(r)
                    const nr = r.usage.noResultCostUsd
                    const isOpen = open.has(r.runId)
                    const detailId = `${uid}-detail-${r.runId}`
                    return (
                      <Fragment key={r.runId}>
                        <tr data-testid="usage-wasteful-row" data-run={r.runId} data-project={r.projectId}>
                          <th scope="row" className="usage-run-cell">
                            <RunToggle open={isOpen} detailId={detailId} mounted={touched.has(r.runId)} onToggle={() => toggle(r.runId)} name={name} />
                            {r.projectRemoved ? (
                              <span className="usage-run-name" title={name}>
                                {name}
                              </span>
                            ) : (
                              <button type="button" className="usage-run-open" data-testid="usage-run-open" title={`Open ${name}`} onClick={() => void openRun(r.projectId, r.runId)}>
                                {name}
                              </button>
                            )}
                            <span className="usage-line2">
                              <RunStatusMark status={status} /> · {rowKindWord(r)} · {formatDateTime(r.startedAt)}
                              {e.noResult && (
                                <>
                                  {' · '}
                                  <span className="usage-tag" data-testid="usage-no-result-tag">
                                    No result
                                  </span>
                                </>
                              )}
                            </span>
                          </th>
                          <td title={r.projectRemoved ? `${r.projectName}. Project removed` : r.projectName}>
                            <span className="usage-clip">{r.projectName}</span>
                            {r.projectRemoved && <span className="usage-line2">Project removed</span>}
                          </td>
                          <td className="usage-why" data-testid="usage-why">
                            <ul className="usage-why-list" aria-label="Reasons">
                              {runReasons(e, effective).map((reason) => {
                                const parts = reasonParts(reason.key, reason.text)
                                return (
                                  <li key={reason.key} data-testid="usage-why-reason" data-reason={reason.key}>
                                    {parts ? (
                                      <>
                                        {parts.before}
                                        <DefinedTerm text={parts.definition} align="end" floating testId="usage-why-term">
                                          {parts.term}
                                        </DefinedTerm>
                                        {parts.after}
                                      </>
                                    ) : (
                                      reason.text
                                    )}
                                  </li>
                                )
                              })}
                            </ul>
                          </td>
                          <td className="is-num">{rowTime(r)}</td>
                          <td className="is-num">
                            <CostValue value={rowCostInput(r)} />
                            {effective === 'no-result' && nr !== undefined && (
                              <span className="usage-line2">
                                no result: <CostValue value={{ costUsd: nr, costSource: nr === null ? 'unknown' : 'computed', ...(r.usage.noResultCostPartial ? { costPartial: true } : {}), sourceMixed: true }} />
                              </span>
                            )}
                          </td>
                        </tr>
                        {touched.has(r.runId) && <RunDetailRow id={detailId} colSpan={COLS} open={isOpen} row={r} />}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </TableWrap>
            {anyUnknown && <p className="usage-muted">Unpriced runs come last, by tokens.</p>}
            {more > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="usage-more-btn"
                testId="usage-wasteful-more"
                onClick={() => {
                  focusAfterMore.current = entries[WASTEFUL_SHOWN]?.row.runId ?? null
                  setExpanded(true)
                }}
              >
                Show {more} more
              </Button>
            )}
          </>
        )}
      </div>
    </Card>
  )
}
