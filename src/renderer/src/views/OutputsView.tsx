import { useViewMotion } from '../lib/useViewMotion'
import type { KeyboardEvent, ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { OutputKind, Project, RunOutput } from '@shared/types'
import { runName } from '@shared/view/runLabels'
import { overlayOwnsEscape } from '../lib/outputToolbar'
import type { OutputsFilter, OutputsSort, OutputsViewMode, UpdatedVersion } from '../lib/outputsList'
import { OUTPUTS_SORT_OPTIONS, outputsSortKey, readSortMode, sortOutputs } from '../lib/outputsList'
import { EMPTY_OUTPUTS_FILTER, OUTPUTS_COUNT_ANNOUNCE_MS, OUTPUTS_PRODUCED_ANNOUNCE_MS, countLine, deletedText, filterOutputs, idAfterRemoval, isOutputsFilterActive, kindCounts, newOutputIds, outputsViewKey, producedText, readViewMode, resolveOutputFocus, runOptions, selectedText, updatedText, updatedVersions } from '../lib/outputsList'
import { filesSummary } from '../lib/outputViewTools'
import { cardClass } from '../components/ui/Card'
import { useAppStore, useProjectSummaries, useRunIndexes } from '../store/useAppStore'
import { focusLaterUnlessMoved, mayRestoreFocus } from '../lib/laterFocus'
import { revealDetailUnderList } from '../lib/revealDetail'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { PageContext } from '../components/ui/PageContext'
import { SearchField } from '../components/ui/SearchField'
import { SegmentedControl } from '../components/ui/SegmentedControl'
import { Select } from '../components/ui/Select'
import { useDeleteOutputs } from '../components/outputs/DeleteOutputs'
import OutputDetail, { confirmLeaveOutput } from '../components/outputs/OutputDetail'
import { OutputsGrid } from '../components/outputs/OutputsGrid'
import { OutputsList, type OutputsListHandle } from '../components/outputs/OutputsList'
import { stepKeyHandler } from '../components/outputs/OutputStepper'
import '../styles/outputs-page.css'

const HEADING_ID = 'output-detail-heading'
const EMPTY: readonly RunOutput[] = []
const NOTICE_MS = 8000
const NOW_TICK_MS = 60_000
/** How long typing in the search box waits before the list filters. */
const SEARCH_DEBOUNCE_MS = 150
const VIEW_OPTIONS: { value: OutputsViewMode; label: string }[] = [
  { value: 'list', label: 'List' },
  { value: 'grid', label: 'Grid' }
]

/**
 * Focus whatever `find` returns once the DOM has settled (two frames: React commit, then layout), unless the person has
 * moved focus on in the meantime (a busy window runs the frames late; lib/laterFocus.ts).
 */
function focusLater(find: () => HTMLElement | null | undefined): void {
  focusLaterUnlessMoved(find, 2)
}

const visible = (el: HTMLElement | null): el is HTMLElement => !!el && el.getClientRects().length > 0
const searchBox = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid=outputs-search]')
const selectToggle = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid=outputs-select-toggle]')

/**
 * The project's Files page (docs/design/app-design-system/pages/Files.md): the context row (what is true, search, Kind,
 * Run, List / Grid, Select), then two cards: the file list on the left and the selected file filling the rest. Only the
 * list and the viewer's stage scroll. The list comes from the store (`outputsByProject`, kept fresh by `output.created` and
 * `outputs:changed`), so a live arrival is inserted without moving focus or selection; the view only announces it, at
 * most once per 5 s. A store focus request (`outputsFocus`) selects an output and moves focus to its heading.
 */
export default function OutputsView({ project }: { project: Project }): ReactElement {
  const projectId = project.id
  const list = useAppStore((s) => s.outputsByProject[projectId])
  const loadOutputs = useAppStore((s) => s.loadOutputs)
  const setOutputs = useAppStore((s) => s.setOutputs)
  const seen = useAppStore((s) => s.outputSeenVersion)
  const outputsFocus = useAppStore((s) => s.outputsFocus)
  const clearOutputsFocus = useAppStore((s) => s.clearOutputsFocus)
  const indexes = useRunIndexes()
  const summaries = useProjectSummaries()
  const names = useMemo(() => new Map(summaries.map((s) => [s.id, runName(s)])), [summaries])
  const all = list ?? EMPTY
  const loaded = list !== undefined
  // Ages in the rows are judged against a minute-level clock, not Date.now() per render.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), NOW_TICK_MS)
    return () => window.clearInterval(t)
  }, [])

  useEffect(() => {
    void loadOutputs(projectId)
  }, [projectId, loadOutputs])

  // ---- filters ----
  const [filter, setFilter] = useState<OutputsFilter>(EMPTY_OUTPUTS_FILTER)
  const changeFilter = useCallback((next: Partial<OutputsFilter>): void => setFilter((f) => ({ ...f, ...next })), [])
  const clearFilters = useCallback((): void => setFilter(EMPTY_OUTPUTS_FILTER), [])
  const filterActive = isOutputsFilterActive(filter)
  // The search box keeps its own text and filters after a short pause; "Clear the filters" empties it too.
  const [query, setQuery] = useState('')
  const queryTimer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (filter.query === '') setQuery('')
  }, [filter.query])
  useEffect(() => () => window.clearTimeout(queryTimer.current), [])
  const typeQuery = (value: string, atOnce = false): void => {
    setQuery(value)
    window.clearTimeout(queryTimer.current)
    if (atOnce) changeFilter({ query: value })
    else queryTimer.current = window.setTimeout(() => changeFilter({ query: value }), SEARCH_DEBOUNCE_MS)
  }
  // ---- sort (a view preference kept per project) ----
  const [sort, setSort] = useState<OutputsSort>(() => {
    try {
      return readSortMode(localStorage.getItem(outputsSortKey(projectId)))
    } catch {
      return 'newest'
    }
  })
  const changeSort = useCallback(
    (next: string): void => {
      const mode = readSortMode(next)
      setSort(mode)
      try {
        localStorage.setItem(outputsSortKey(projectId), mode)
      } catch {
        /* storage unavailable: the choice lasts for this window */
      }
    },
    [projectId]
  )
  const rows = useMemo(() => sortOutputs(filterOutputs(all, filter), sort), [all, filter, sort])
  const kinds = useMemo(() => kindCounts(all, filter), [all, filter])
  const runs = useMemo(() => runOptions(all, indexes, names), [all, indexes, names])
  const countText = countLine(rows.length, all.length)
  const summary = filesSummary(rows, all.length)
  // A run filter whose run has no outputs any more (all forgotten) must not hide the whole list.
  useEffect(() => {
    if (filter.runId && loaded && !all.some((o) => o.runId === filter.runId)) setFilter((f) => ({ ...f, runId: '' }))
  }, [all, filter.runId, loaded])

  // ---- announcements (one polite region) ----
  const [status, setStatus] = useState('')
  const announce = useCallback((text: string): void => {
    // Clear first so the same sentence twice is spoken twice.
    setStatus('')
    requestAnimationFrame(() => setStatus(text))
  }, [])
  const countArmed = useRef(false)
  useEffect(() => {
    if (loaded) countArmed.current = true
  }, [loaded])
  useEffect(() => {
    if (!countArmed.current) return undefined
    const t = window.setTimeout(() => announce(countText), OUTPUTS_COUNT_ANNOUNCE_MS)
    return () => window.clearTimeout(t)
    // Spoken on filter changes only (the text follows the filter and the data).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter])
  // New outputs: counted and spoken at most once per OUTPUTS_PRODUCED_ANNOUNCE_MS.
  const prevAll = useRef<readonly RunOutput[] | null>(null)
  const pendingNew = useRef(0)
  const pendingUpdated = useRef(new Map<string, UpdatedVersion>())
  const lastSpoken = useRef(0)
  const spokenTimer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!loaded) return
    const prev = prevAll.current
    prevAll.current = all
    if (!prev) return
    const fresh = newOutputIds(prev, all).length
    // A new version of a listed output never moves its row; it is only spoken ("Updated Project plan to version 3").
    for (const u of updatedVersions(prev, all)) pendingUpdated.current.set(u.id, u)
    if (fresh === 0 && pendingUpdated.current.size === 0) return
    pendingNew.current += fresh
    const flush = (): void => {
      const n = pendingNew.current
      const updated = [...pendingUpdated.current.values()]
      pendingNew.current = 0
      pendingUpdated.current.clear()
      spokenTimer.current = undefined
      lastSpoken.current = Date.now()
      const text = [n > 0 ? producedText(n) : '', updatedText(updated)].filter(Boolean).join('. ')
      if (text) announce(text)
    }
    if (spokenTimer.current !== undefined) return
    const wait = lastSpoken.current + OUTPUTS_PRODUCED_ANNOUNCE_MS - Date.now()
    if (wait <= 0) flush()
    else spokenTimer.current = window.setTimeout(flush, wait)
  }, [all, loaded, announce])
  useEffect(() => () => window.clearTimeout(spokenTimer.current), [])

  // ---- selection ----
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const listRef = useRef<OutputsListHandle>(null)
  const selected = selectedId ? (all.find((o) => o.id === selectedId) ?? null) : null

  const focusHeading = useCallback((): void => {
    focusLater(() => {
      const heading = document.getElementById(HEADING_ID)
      if (visible(heading)) return heading
      const body = document.querySelector<HTMLElement>('[data-testid=outputs-detail-body]')
      return visible(body) ? body : null
    })
  }, [])
  /** Under 1100 px the viewer sits under the list: choosing a file brings the viewer's heading into view (M2). Focus is
   * not touched here (Enter or a click already moves it to the heading; Space keeps it on the row). */
  const revealViewer = useCallback((): void => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          revealDetailUnderList(
            document.querySelector('[data-testid=outputs-list-card]'),
            document.getElementById(HEADING_ID) ?? document.querySelector('[data-testid=outputs-detail]')
          )
        )
      )
    )
  }, [])
  const focusRow = useCallback((id: string | null): void => {
    const from = document.activeElement
    requestAnimationFrame(() => {
      if (mayRestoreFocus(from, document.activeElement, document.body)) listRef.current?.focusRow(id)
    })
  }, [])
  useEffect(() => {
    if (!notice) return undefined
    const t = window.setTimeout(() => setNotice(''), NOTICE_MS)
    return () => window.clearTimeout(t)
  }, [notice])
  // Moving to another output asks first while the shown one has unsaved edits (outputs-2 9, dirty guard).
  const selectedRef = useRef<string | null>(null)
  selectedRef.current = selectedId
  const leaveThen = useCallback((to: string | null, then: () => void): void => {
    if (to === selectedRef.current) {
      then()
      return
    }
    void confirmLeaveOutput().then((ok) => {
      if (ok) then()
    })
  }, [])
  const selectItem = useCallback(
    (id: string | null): void =>
      leaveThen(id, () => {
        setSelectedId(id)
        setNotice('')
        if (id) revealViewer()
      }),
    [leaveThen, revealViewer]
  )
  const openItem = useCallback(
    (id: string): void =>
      leaveThen(id, () => {
        setSelectedId(id)
        setNotice('')
        focusHeading()
        revealViewer()
      }),
    [focusHeading, leaveThen, revealViewer]
  )

  // ---- list or grid (kept per project) ----
  const [view, setView] = useState<OutputsViewMode>(() => {
    try {
      return readViewMode(localStorage.getItem(outputsViewKey(projectId)))
    } catch {
      return 'list'
    }
  })
  const changeView = useCallback(
    (next: OutputsViewMode): void => {
      setView(next)
      try {
        localStorage.setItem(outputsViewKey(projectId), next)
      } catch {
        /* storage unavailable: the choice lasts for this window */
      }
    },
    [projectId]
  )

  // ---- select mode and bulk delete (docs/design/outputs-2.md 12.4) ----
  const { deleteOutputs, dialog: deleteDialog } = useDeleteOutputs()
  const [selectMode, setSelectMode] = useState(false)
  const viewMotion = useViewMotion(JSON.stringify([view, sort, filter.kinds, filter.runId, selectMode]))
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  // The last bulk delete's outcome: "Deleted 3 outputs." and one line per refusal, visible until the next bulk action
  // or 12 s pass (refusals stay until dismissed by the next action).
  const [bulkResult, setBulkResult] = useState<{ lines: string[]; problems: boolean } | null>(null)
  useEffect(() => {
    if (!bulkResult || bulkResult.problems) return undefined
    const t = window.setTimeout(() => setBulkResult(null), 12_000)
    return () => window.clearTimeout(t)
  }, [bulkResult])
  // Only what is still in the list counts as selected (a filter or a delete elsewhere can remove checked ids).
  const checkedRows = useMemo(() => all.filter((o) => checked.has(o.id)), [all, checked])
  const toggleChecked = useCallback((id: string): void => {
    setChecked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])
  const leaveSelect = useCallback((focus: boolean): void => {
    setSelectMode(false)
    setChecked(new Set())
    if (focus) focusLaterUnlessMoved(selectToggle)
  }, [])
  const onMainKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'Escape' || !selectMode || e.defaultPrevented) return
    if ((e.target as HTMLElement).closest('[popover], dialog, [role=dialog]')) return
    e.preventDefault()
    leaveSelect(true)
  }
  const bulkDelete = async (): Promise<void> => {
    if (checkedRows.length === 0 || busy) return
    setBulkResult(null)
    setBusy(true)
    try {
      const outcome = await deleteOutputs(checkedRows)
      if (!outcome) return
      if (outcome.list) setOutputs(projectId, outcome.list)
      else void loadOutputs(projectId)
      const gone = new Set(outcome.deleted)
      const lines = [outcome.deleted.length > 0 ? deletedText(outcome.deleted.length, outcome.deleted.length === 1 ? checkedRows.find((o) => o.id === outcome.deleted[0])?.title : undefined) : '', ...outcome.problems].filter(Boolean)
      // Shown and spoken once by the visible result region (never also through the hidden status line).
      setBulkResult({ lines, problems: outcome.problems.length > 0 })
      setNotice('')
      if (outcome.problems.length === 0) {
        setSelectMode(false)
        setChecked(new Set())
      } else {
        setChecked((prev) => new Set([...prev].filter((id) => !gone.has(id))))
      }
      // Focus: the next row that stays, else the list, else the search box (the empty state has nothing focusable).
      const left = new Set((outcome.list ?? all).map((o) => o.id))
      const at = rows.findIndex((o) => gone.has(o.id))
      const stays = (o: RunOutput): boolean => !gone.has(o.id) && left.has(o.id)
      const next = rows.slice(at < 0 ? 0 : at).find(stays) ?? [...rows].reverse().find(stays)
      if (next) focusRow(next.id)
      else focusLater(searchBox)
    } finally {
      setBusy(false)
    }
  }
  // The shown item left the index (Remove from list, Delete file, or a change elsewhere): the next row takes the
  // selection, else the previous one; focus moves only when it was inside this view's list or viewer (it just unmounted).
  const prevRows = useRef<RunOutput[]>(rows)
  useEffect(() => {
    const before = prevRows.current
    prevRows.current = rows
    if (!selectedId || !loaded || all.some((o) => o.id === selectedId)) return
    const next = idAfterRemoval(before, selectedId)
    const target = next && rows.some((o) => o.id === next) ? next : (rows[0]?.id ?? null)
    // The "Deleted X." notice stays: only a selection by the user (or the timer) clears it.
    setSelectedId(target)
    const active = document.activeElement
    const lost = !active || active === document.body || !!active.closest('[data-testid=outputs-detail]') || !!active.closest('[data-testid=outputs-list], [data-testid=outputs-grid]')
    if (!lost) return
    if (target) focusRow(target)
    else focusLater(searchBox)
  }, [all, rows, selectedId, loaded, focusRow])
  // ---- default selection: entering the page shows the first file of the list (no focus move, no announcement) ----
  const defaulted = useRef(false)
  useEffect(() => {
    if (defaulted.current || !loaded || rows.length === 0 || selectedId) return
    if (outputsFocus && outputsFocus.projectId === projectId) return
    defaulted.current = true
    setSelectedId(rows[0].id)
  }, [loaded, rows, selectedId, outputsFocus, projectId])
  // ---- a deep link (store.openOutputItem) ----
  useEffect(() => {
    if (!outputsFocus || outputsFocus.projectId !== projectId || !loaded) return
    const target = resolveOutputFocus(all, outputsFocus.outputId)
    clearOutputsFocus()
    if (!target) return
    // A filter that hides the item steps aside for it.
    if (!filterOutputs(all, filter).some((o) => o.id === target.id)) setFilter(EMPTY_OUTPUTS_FILTER)
    openItem(target.id)
  }, [outputsFocus, projectId, loaded, all, filter, clearOutputsFocus, openItem])

  // Alt+Left / Alt+Right in the viewer step to the previous / next file and put focus on its heading (the on-screen
  // stepper is gone: the list is the way to move; stepKeyHandler prevents the event, so the app's Back / Forward skip it).
  const step = useCallback(
    (to: string, viaKeyboard: boolean): void =>
      leaveThen(to, () => {
        setSelectedId(to)
        setNotice('')
        if (viaKeyboard) focusHeading()
      }),
    [focusHeading, leaveThen]
  )
  const onStepKey = stepKeyHandler(rows, selectedId, step)

  // Esc in the viewer returns to the row (a popover that is open takes its own Esc first).
  const onPaneKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    onStepKey(e)
    if (e.key !== 'Escape' || e.defaultPrevented || !selectedId) return
    const t = e.target as HTMLElement
    try {
      if (t.closest('[popover]:popover-open') || t.closest('[role=dialog], dialog')) return
      if (overlayOwnsEscape(t, (id) => document.getElementById(id)?.hasAttribute('popover') === true)) return
    } catch {
      /* :popover-open unsupported */
    }
    // Esc inside an editor never jumps to the list (it would leave unsaved changes behind without asking): the editor's
    // own Close editor asks first. The Find field closes itself first.
    if (t.closest('[data-testid=output-editor], [data-testid=output-diagram-edit], [data-testid=output-edit-bar], [data-testid=output-find]')) return
    e.preventDefault()
    focusRow(selectedId)
  }

  const empty = loaded && all.length === 0
  const noMatch = loaded && all.length > 0 && rows.length === 0
  const listProps = { rows, now, selectedId, seen, selectMode, checked, onToggle: toggleChecked, onSelect: selectItem, onOpen: openItem, onNotice: setNotice }
  const kindValue = filter.kinds.length === 1 ? filter.kinds[0] : ''
  return (
    <div className="ui-page is-full outputs-page" data-testid="outputs-view" data-project={projectId}>
      <PageContext
        testId="outputs-filters"
        summary={
          <span data-testid="outputs-count">
            <b>{summary.lead}</b>
            {summary.rest}
          </span>
        }
        filters={
          <>
            <SearchField
              value={query}
              onChange={(v) => typeQuery(v)}
              label="Search files"
              placeholder="Title, file, kind or role"
              testId="outputs-search"
              onKeyDown={(e) => {
                if (e.key === 'Escape' && query) {
                  e.preventDefault()
                  e.stopPropagation()
                  typeQuery('', true)
                }
              }}
            />
            <Select
              label="Kind"
              testId="outputs-kind-filter"
              value={kindValue}
              options={[{ value: '', label: 'All kinds' }, ...kinds.map((k) => ({ value: k.kind, label: `${k.label} · ${k.count}` }))]}
              onChange={(v) => changeFilter({ kinds: v ? [v as OutputKind] : [] })}
            />
            <Select label="Run" testId="outputs-run-filter" value={filter.runId} options={[{ value: '', label: 'All runs' }, ...runs]} onChange={(runId) => changeFilter({ runId })} />
            <span data-testid="outputs-view-switch">
              <SegmentedControl<OutputsViewMode> label="View" value={view} options={VIEW_OPTIONS} onChange={changeView} />
            </span>
          </>
        }
        actions={
          <Button testId="outputs-select-toggle" pressed={selectMode} disabled={!loaded || all.length === 0} onClick={() => (selectMode ? leaveSelect(true) : setSelectMode(true))}>
            Select
          </Button>
        }
      />
      <div className="outputs-body" data-testid="outputs-main" data-view={view} onKeyDown={onMainKeyDown}>
        <section className={cardClass(undefined, 'outputs-list-card')} aria-labelledby="outputs-list-title" data-testid="outputs-list-card">
          <div className="ui-card-h">
            <h2 id="outputs-list-title">Files</h2>
            <span className="ui-count">{all.length}</span>
            <div className="ui-card-act" data-testid="outputs-sort">
              <Select label="Sort files" value={sort} options={[...OUTPUTS_SORT_OPTIONS]} onChange={changeSort} />
            </div>
          </div>
          <div data-view-motion={viewMotion} className="outputs-list-body">
            {!loaded ? (
              <p className="ui-empty outputs-loading">Looking…</p>
            ) : empty ? (
              <EmptyState inline testId="outputs-empty" title="No files yet." description="Files agents produce appear here." />
            ) : noMatch ? (
              <EmptyState
                inline
                testId="outputs-empty-filter"
                title="No files match."
                actions={
                  filterActive ? (
                    <Button size="sm" variant="link" testId="outputs-clear-filters" onClick={clearFilters}>
                      Clear the filters
                    </Button>
                  ) : undefined
                }
              />
            ) : view === 'grid' ? (
              <OutputsGrid ref={listRef} {...listProps} />
            ) : (
              <OutputsList ref={listRef} {...listProps} sort={sort} />
            )}
          </div>
          <div className="outputs-bulk-result" role="status" data-testid="outputs-bulk-result" data-problems={bulkResult?.problems ? 'true' : undefined}>
            {bulkResult?.lines.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
          {selectMode && (
            <div className="ui-line outputs-bulk-bar" data-testid="outputs-bulk-bar">
              <span className="outputs-bulk-count" role="status" data-testid="outputs-bulk-count">
                {selectedText(checkedRows.length)}
              </span>
              <Button size="sm" testId="outputs-select-all" onClick={() => setChecked(new Set(rows.map((o) => o.id)))} disabled={rows.length === 0 || checkedRows.length === rows.length}>
                Select all shown
              </Button>
              <Button size="sm" variant="danger" testId="outputs-bulk-delete" disabled={checkedRows.length === 0 || busy} onClick={() => void bulkDelete()}>
                Delete
              </Button>
              <Button size="sm" testId="outputs-select-cancel" onClick={() => leaveSelect(true)}>
                Cancel
              </Button>
            </div>
          )}
        </section>
        <section className={cardClass(undefined, 'outputs-viewer')} aria-label="File preview" data-testid="outputs-detail" data-kind={selected?.kind}>
          <div className="outputs-detail-body" data-testid="outputs-detail-body" tabIndex={-1} onKeyDown={onPaneKeyDown}>
            {selected ? (
              // Keyed by the file: the viewer fades in once per pick (motion-view), never when the same file updates.
              <div className="outputs-viewer-pane motion-view" key={selected.id}>
                <OutputDetail
                  output={selected}
                  autoFocus={false}
                  // The list update drives the next selection (the effect above); refetch so it cannot be missed.
                  onRemoved={() => void loadOutputs(projectId)}
                  onNotice={(text) => setNotice(text)}
                />
              </div>
            ) : (
              <p className="ui-empty outputs-pick">{loaded && all.length === 0 ? 'Files agents produce appear here.' : 'Select a file to preview it.'}</p>
            )}
            <p className="outputs-notice" role="status" data-testid="output-notice">
              {notice}
            </p>
          </div>
        </section>
      </div>
      <p className="sr-only" role="status" data-testid="outputs-status">
        {status}
      </p>
      {deleteDialog}
    </div>
  )
}
