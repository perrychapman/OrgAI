import type { ReactElement } from 'react'
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { formatTokens } from '../../lib/cost'
import { formatDateTime } from '../../lib/dates'
import { totalTokens } from '../../lib/trends'
import {
  RUN_ROW_PX,
  RUN_SORT_FIRST,
  RUNS_SHOWN,
  RUNS_WINDOW_AFTER,
  rowCacheHit,
  rowCostInput,
  rowKindWord,
  rowModels,
  rowName,
  rowStatusWord,
  rowTime,
  runsWindow,
  sortRunRows,
  type RunSortDir,
  type RunSortKey
} from '../../lib/usageRuns'
import { useAppStore } from '../../store/useAppStore'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import type { UsageData } from '../../lib/usageOverview'
import { CostValue as CostText } from './CostValue'
import { RunDetailRow, RunStatusMark, RunToggle, SortTh, useOverflowX } from './usageTableParts'

/** The card's heading (Card's h2), focusable for a fallback; never body. */
function runsHeading(): HTMLElement | null {
  const h = document.querySelector<HTMLElement>('[data-testid="usage-runs"] h2')
  if (h) h.tabIndex = -1
  return h
}

export interface AllRunsProps {
  data: UsageData
  /** The disclosure is open (a project drilldown or a deep link opens it, 4.8). */
  open: boolean
  onToggle: (open: boolean) => void
}

const COLUMNS = 10

function RunsTable({ rows }: { rows: ReturnType<typeof sortRunRows> }): ReactElement {
  const openRun = useAppStore((s) => s.openUsageRun)
  const [sort, setSort] = useState<{ key: RunSortKey; dir: RunSortDir }>({ key: 'when', dir: 'desc' })
  const [shown, setShown] = useState(RUNS_SHOWN)
  const sorted = useMemo(() => sortRunRows(rows, sort.key, sort.dir), [rows, sort])
  const visible = sorted.slice(0, shown)
  const windowed = visible.length > RUNS_WINDOW_AFTER

  // Row details (plan 2.7). The windowed list (more than RUNS_WINDOW_AFTER rows) assumes fixed 44 px rows, so it has
  // no expansion: the toggle is not drawn there and the Open run button on each row stays the way in.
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

  const wrapRef = useRef<HTMLDivElement>(null)
  const over = useOverflowX(wrapRef)
  const [scroll, setScroll] = useState({ top: 0, height: 560 })
  const frame = useRef(0)
  const onScroll = useCallback((): void => {
    if (!windowed || frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const el = wrapRef.current
      if (el) setScroll({ top: el.scrollTop, height: el.clientHeight })
    })
  }, [windowed])
  useEffect(() => {
    const el = wrapRef.current
    if (windowed && el) setScroll({ top: el.scrollTop, height: el.clientHeight })
    return () => {
      if (frame.current) cancelAnimationFrame(frame.current)
      frame.current = 0
    }
  }, [windowed, shown])

  // "Show N more" takes the button away: focus goes to the first newly shown row's open button (never body).
  const focusAfterMore = useRef<{ id: string; index: number } | null>(null)
  useEffect(() => {
    const want = focusAfterMore.current
    const wrap = wrapRef.current
    if (!want || !wrap) return
    focusAfterMore.current = null
    const find = (): HTMLElement | null => wrap.querySelector<HTMLElement>(`[data-run="${CSS.escape(want.id)}"] .usage-run-open`)
    const first = find()
    if (first) {
      first.focus()
      return
    }
    // A removed project's row has no button: the section heading is the stable fallback.
    if (wrap.querySelector(`[data-run="${CSS.escape(want.id)}"]`)) {
      runsHeading()?.focus()
      return
    }
    // Windowed: bring the row into the rendered window, then focus it once it exists.
    wrap.scrollTop = Math.max(0, want.index * RUN_ROW_PX - wrap.clientHeight / 2)
    setScroll({ top: wrap.scrollTop, height: wrap.clientHeight })
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => (find() ?? runsHeading())?.focus()))
  }, [shown])

  const win = windowed ? runsWindow(visible.length, scroll.top, scroll.height) : { start: 0, end: visible.length, before: 0, after: 0 }
  const onSort = (key: RunSortKey): void => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: RUN_SORT_FIRST[key] }))
  const remaining = sorted.length - shown

  return (
    <>
      <div
        ref={wrapRef}
        className="usage-scroll usage-runs-scroll"
        data-windowed={windowed ? 'true' : undefined}
        onScroll={onScroll}
        {...(over || windowed ? { tabIndex: 0, role: 'region', 'aria-label': 'All runs table' } : {})}
      >
        <table className="ui-table usage-runs-table" data-testid="usage-runs-table" {...(windowed ? { 'aria-rowcount': visible.length + 1 } : {})}>
          <caption className="sr-only">All runs, sorted by {sort.key} {sort.dir === 'asc' ? 'ascending' : 'descending'}</caption>
          <thead>
            <tr {...(windowed ? { 'aria-rowindex': 1 } : {})}>
              <SortTh label="Run" col="run" active={sort.key} dir={sort.dir} onSort={onSort} sticky />
              <th scope="col">Project</th>
              <th scope="col">Result</th>
              <SortTh label="When" col="when" active={sort.key} dir={sort.dir} onSort={onSort} />
              <th scope="col">Kind</th>
              <th scope="col">Models</th>
              <SortTh label="Tokens" col="tokens" active={sort.key} dir={sort.dir} onSort={onSort} num />
              <SortTh label="Cost" col="cost" active={sort.key} dir={sort.dir} onSort={onSort} num />
              <th scope="col" className="is-num">
                Cache hit
              </th>
              <th scope="col" className="is-num">
                Time
              </th>
            </tr>
          </thead>
          <tbody>
            {win.before > 0 && (
              <tr aria-hidden="true" className="usage-spacer" style={{ height: win.before }}>
                <td colSpan={COLUMNS} />
              </tr>
            )}
            {visible.slice(win.start, win.end).map((r, i) => {
              const name = rowName(r)
              const models = rowModels(r)
              const cache = rowCacheHit(r)
              const status = rowStatusWord(r)
              const isOpen = open.has(r.runId)
              const detailId = `${uid}-detail-${r.runId}`
              return (
                <Fragment key={r.runId}>
                <tr
                  className="usage-run-row"
                  data-testid="usage-run-row"
                  data-run={r.runId}
                  data-project={r.projectId}
                  style={{ height: RUN_ROW_PX }}
                  {...(windowed ? { 'aria-rowindex': win.start + i + 2 } : {})}
                >
                  <th scope="row" className="is-sticky usage-run-cell">
                    {!windowed && <RunToggle open={isOpen} detailId={detailId} mounted={touched.has(r.runId)} onToggle={() => toggle(r.runId)} name={rowName(r)} />}
                    {r.projectRemoved ? (
                      <span className="usage-run-name" title={name}>
                        {name}
                      </span>
                    ) : (
                      <button type="button" className="usage-run-open" data-testid="usage-run-open" title={`Open ${name}`} onClick={() => void openRun(r.projectId, r.runId)}>
                        {name}
                      </button>
                    )}
                  </th>
                  <td title={r.projectRemoved ? `${r.projectName}. Project removed` : r.projectName}>
                    <span className="usage-clip">{r.projectName}</span>
                    {r.projectRemoved && <span className="usage-line2">Project removed</span>}
                  </td>
                  <td className="usage-nowrap">
                    <RunStatusMark status={status} />
                  </td>
                  <td className="usage-nowrap">{formatDateTime(r.startedAt)}</td>
                  <td className="usage-nowrap">{rowKindWord(r)}</td>
                  <td title={models.title}>
                    <span className="usage-clip usage-mono">{models.text}</span>
                  </td>
                  <td className="is-num" title={`${totalTokens(r.usage.tokens).toLocaleString()} tokens`}>
                    {r.legacy || r.usage.legacy ? '~' : ''}
                    {formatTokens(totalTokens(r.usage.tokens))}
                  </td>
                  <td className="is-num">
                    <CostText value={rowCostInput(r)} />
                  </td>
                  <td className="is-num" title={cache.title}>
                    {cache.text}
                  </td>
                  <td className="is-num">{rowTime(r)}</td>
                </tr>
                {!windowed && touched.has(r.runId) && <RunDetailRow id={detailId} colSpan={COLUMNS} open={isOpen} row={r} />}
                </Fragment>
              )
            })}
            {win.after > 0 && (
              <tr aria-hidden="true" className="usage-spacer" style={{ height: win.after }}>
                <td colSpan={COLUMNS} />
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {remaining > 0 && (
        <Button variant="ghost" size="sm" className="usage-more-btn" testId="usage-runs-more" onClick={() => {
            const next = sorted[shown]
            if (next) focusAfterMore.current = { id: next.runId, index: shown }
            setShown(sorted.length)
          }}>
          Show {remaining.toLocaleString()} more
        </Button>
      )}
    </>
  )
}

/**
 * All runs (Usage.md section 3): the last card, with the count and a Show / Hide button that opens the full table in
 * place (the History page cannot take Usage's narrowings). A project drilldown, the no-price link or a deep link opens it.
 */
export default function AllRuns({ data, open, onToggle }: AllRunsProps): ReactElement {
  const count = data.rows.length
  const bodyId = useId()
  return (
    <Card
      title="All runs"
      count={count.toLocaleString('en-GB')}
      testId="usage-runs"
      className="usage-runs"
      action={
        <button type="button" className="btn sm" data-testid="usage-runs-summary" aria-expanded={open} aria-controls={bodyId} onClick={() => onToggle(!open)}>
          {open ? 'Hide' : 'Show'}
        </button>
      }
    >
      <div id={bodyId} hidden={!open}>
        {open && (count === 0 ? <p className="usage-muted">No runs in this view.</p> : <RunsTable rows={data.rows} />)}
      </div>
    </Card>
  )
}
