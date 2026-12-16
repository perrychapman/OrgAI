import { useViewMotion } from '../lib/useViewMotion'
import type { KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AppWindow, ExternalLink, Files, FolderPlus, History as HistoryIcon, Play } from 'lucide-react'
import { ContextMenu, useContextMenu, type MenuEntry } from './ui/ContextMenu'
import { openRunWindow } from '../lib/menuActions'
import type { RunSummary } from '@shared/types'
import { QUICK_PROJECT_ID, RUN_KIND_LABELS, isVirtualProjectId } from '@shared/types'
import { activeRun, selectedProject, useAppStore, useProjectSummaries, useRunIndexes } from '../store/useAppStore'
import { runCostInput, sumCosts } from '../lib/cost'
import { canContinueIn, chainGroups, isOpenStatus, type ChainGroup } from '../lib/runChains'
import { runTag } from '../lib/runLabels'
import { displayRunName } from '../lib/orgChange'
import { SegmentedControl } from './ui/SegmentedControl'
import { Button } from './ui/Button'
import { Card } from './ui/Card'
import { Chip } from './ui/Chip'
import { EmptyState } from './ui/EmptyState'
import { ListGroup } from './ui/Row'
import { Grid, GridCell, Page } from './ui/Page'
import { PageContext } from './ui/PageContext'
import { SearchField } from './ui/SearchField'
import { Select } from './ui/Select'
import { Table } from './ui/Table'
import UsageTrends from './UsageTrends'
import { outputsOfRuns } from '../lib/outputs'
import { revealDetailUnderList } from '../lib/revealDetail'
import SaveAsProjectDialog from './assistants/SaveAsProjectDialog'
import { canPromote, offersRetro, offersSaveAsProject, SCRATCH_PROMOTE_REASON } from '../lib/assistants'
import {
  BUCKET_LABEL,
  BUCKET_ORDER,
  PERIOD_OPTIONS,
  bucketCounts,
  bucketOf,
  groupByDay,
  inPeriod,
  isRunningNow,
  matchesQuery,
  runsLabel,
  scopeCounts,
  takeDays,
  type HistoryBucket,
  type OutputsPhase,
  type HistoryPeriod
} from '../lib/runHistory'
import { CostText, HistoryRow } from './history/HistoryRow'
import { HistoryDetail } from './history/HistoryDetail'
import { HistoryExport } from './history/HistoryExport'
import { groupStatus } from './history/groupStatus'
import { openChainOutputs } from './history/openChainOutputs'
import { historySummary, loopKeys } from './history/historyView'
import '../styles/history.css'

type Filter = 'all' | 'work' | 'ask' | 'setup'
type HistoryView = 'runs' | 'trends'
type BucketFilter = 'all' | HistoryBucket

/** Conversations listed before "Show N older runs" (a day is never cut). */
const PAGE = 25

interface Entry {
  group: ChainGroup<RunSummary>
  bucket: HistoryBucket
  word: string
  outputTitles: string[]
}

/**
 * The History tab (docs/design/app-design-system/pages/History.md): a context row (what is listed, Runs / Trends, the
 * scope, search, status chips, kind and period, Export), then one "Runs" card holding a native table with a group row
 * per local day (its run count and summed cost, unknown never as $0), and the selected conversation's detail card beside
 * it. Opening a row switches to Live on that chain. A chain of several sessions can be expanded to list them.
 */
export default function RunHistory(): ReactElement {
  const summaries = useProjectSummaries()
  const openRun = useAppStore((s) => s.openRun)
  const continueFromHistory = useAppStore((s) => s.continueFromHistory)
  const startRetro = useAppStore((s) => s.startRetro)
  const current = useAppStore(activeRun)
  const indexes = useRunIndexes()
  const [filter, setFilter] = useState<Filter>('all')
  const [bucket, setBucket] = useState<BucketFilter>('all')
  const [period, setPeriod] = useState<HistoryPeriod>('all')
  const [query, setQuery] = useState('')
  // The scope is remembered only while this view stays mounted (not across sessions); "All runs" is the default.
  const [scope, setScope] = useState<'all' | 'running'>('all')
  const [limit, setLimit] = useState(PAGE)
  const [view, setView] = useState<HistoryView>('runs')
  const viewMotion = useViewMotion([view, scope, filter, bucket, period].join(':'))
  const project = useAppStore(selectedProject)
  const isChat = project?.id === QUICK_PROJECT_ID
  const [saving, setSaving] = useState<RunSummary | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  // The outputs index feeds the "N files" buttons and the detail card; fetch it once when History opens and it is not loaded yet.
  const outputsLoaded = useAppStore((s) => (project ? s.outputsByProject[project.id] !== undefined : true))
  const loadOutputs = useAppStore((s) => s.loadOutputs)
  const outputsIndex = useAppStore((s) => (project ? s.outputsByProject[project.id] : undefined))
  // loadOutputs swallows a failure and leaves the index unset, so an unset index after it settles means it failed.
  const [failedFor, setFailedFor] = useState<string | null>(null)
  useEffect(() => {
    if (!project || outputsLoaded) return
    const id = project.id
    void loadOutputs(id).then(() => {
      if (useAppStore.getState().outputsByProject[id] === undefined) setFailedFor(id)
    })
  }, [project, outputsLoaded, loadOutputs])
  // Until the index is here "no files" would be a guess; a Chat or scratch project has no index to wait for.
  const outputsPhase: OutputsPhase = outputsLoaded || !project || isVirtualProjectId(project.id) ? 'ready' : failedFor === project.id ? 'failed' : 'loading'

  const groups = useMemo(() => chainGroups(summaries), [summaries])
  // The shared status word of every conversation, as one string so a store change that moves no status re-renders nothing here.
  const wordsKey = useAppStore((s) => groups.map((g) => groupStatus(s.runs[g.newest.id], g.newest, project).word).join('|'))
  const viewedKey = current ? groups.find((g) => g.members.some((m) => m.id === current.summary.id))?.key : undefined
  const now = useMemo(() => Date.now(), [groups, period])

  const entries = useMemo<Entry[]>(() => {
    const words = wordsKey.split('|')
    return groups.map((g, i) => {
      const word = words[i] as ReturnType<typeof groupStatus>['word']
      const ids = new Set(g.members.map((m) => m.id))
      const outs = g.first.kind === 'work' && !g.first.quick ? outputsOfRuns(outputsIndex, ids) : []
      return { group: g, bucket: bucketOf(word), word, outputTitles: outs.flatMap((o) => [o.title, o.fileName, o.relPath]) }
    })
  }, [groups, wordsKey, outputsIndex])

  // Kind, period and search narrow the list; the scope narrows it once more and the chips count what is left.
  const fitting = useMemo(
    () =>
      entries.map((e) => {
        const { group: g, word, outputTitles } = e
        const kindOk = filter === 'all' || (filter === 'ask' ? g.first.team === 'single' : filter === 'work' ? g.first.kind === 'work' && g.first.team !== 'single' : g.first.kind === 'setup')
        const fits = kindOk && inPeriod(g.newest.startedAt, period, now) && matchesQuery([displayRunName(g.first), g.first.prompt, g.newest.prompt, runTag(indexes.get(g.first.id)), word, g.newest.error, ...outputTitles], query)
        return { e, fits }
      }),
    [entries, filter, period, query, indexes, now]
  )
  const narrowed = useMemo(() => fitting.filter((f) => f.fits && (scope === 'all' || isRunningNow(f.e.word))).map((f) => f.e), [fitting, scope])
  // The scope counts are what each scope would list under the current choices (chips included).
  const scopeCount = useMemo(() => scopeCounts(fitting.map((f) => ({ word: f.e.word, bucket: f.e.bucket, fits: f.fits })), bucket), [fitting, bucket])
  const counts = useMemo(() => bucketCounts(narrowed.map((e) => e.bucket)), [narrowed])
  const shown = useMemo(() => (bucket === 'all' ? narrowed : narrowed.filter((e) => e.bucket === bucket)), [narrowed, bucket])
  const { days, hidden } = useMemo(() => {
    const all = groupByDay(shown, (e) => e.group.newest.startedAt, now)
    const t = takeDays(all, limit)
    return { days: t.shown, hidden: t.hidden }
  }, [shown, limit, now])
  const visible = useMemo(() => days.flatMap((d) => d.items), [days])
  const selected = visible.find((e) => e.group.key === selectedKey) ?? visible[0]
  const looping = useMemo(() => loopKeys(visible.map((e) => ({ key: e.group.key, word: e.word }))), [visible])

  // After "Show older runs" the button is gone: focus lands on the first row it revealed.
  useEffect(() => {
    if (!focusKey) return
    listRef.current?.querySelector<HTMLElement>(`tr[data-chain="${CSS.escape(focusKey)}"] [data-row-title]`)?.focus()
    setFocusKey(null)
  }, [focusKey, visible])

  const menu = useContextMenu<string>()
  // If the row unmounts under the menu (Save as project, Retrospective), focus lands on the first Open button.
  const fallbackFocus = (): HTMLElement | null => listRef.current?.querySelector<HTMLElement>('[data-row-open]') ?? listRef.current ?? null
  const tagOf = (key: string): string => {
    const g = groups.find((x) => x.key === key)
    return g ? runTag(indexes.get(g.first.id)) : 'run'
  }
  const menuItems = (key: string): MenuEntry[] => {
    const g = groups.find((x) => x.key === key)
    if (!g) return []
    const { first, newest, members } = g
    const open = isOpenStatus(newest.status)
    const st = useAppStore.getState()
    const outputCount = first.kind === 'work' && !first.quick ? outputsOfRuns(st.outputsByProject[first.projectId], members.map((m) => m.id)).length : 0
    const entries: MenuEntry[] = [{ id: 'open', label: 'Open', icon: ExternalLink, testId: 'history-menu-open', onSelect: () => void openRun(newest.id) }]
    entries.push({ id: 'window', label: 'Open in new window', icon: AppWindow, testId: 'history-menu-window', onSelect: () => openRunWindow(newest.projectId, newest.id) })
    if (canContinueIn(members, newest.id)) entries.push({ id: 'continue', label: 'Continue', icon: Play, testId: 'history-menu-continue', onSelect: () => void continueFromHistory(newest.id) })
    if (outputCount > 0) {
      entries.push({
        id: 'outputs',
        label: 'Open outputs',
        icon: Files,
        testId: 'history-menu-outputs',
        onSelect: () => openChainOutputs(newest.id, openRun)
      })
    }
    const save = isChat && offersSaveAsProject(newest) && !open
    const retro = offersRetro(newest)
    if (save || retro) entries.push('separator')
    if (save) {
      const ok = canPromote(newest).ok
      entries.push({
        id: 'save',
        label: 'Save as project',
        icon: FolderPlus,
        testId: 'history-save-as-project',
        disabled: !ok,
        disabledReason: ok ? undefined : SCRATCH_PROMOTE_REASON,
        onSelect: () => setSaving(newest)
      })
    }
    if (retro) entries.push({ id: 'retro', label: 'Retrospective', icon: HistoryIcon, testId: 'history-retro', title: 'The Architect reviews this run and revises the org chart', onSelect: () => void startRetro(newest.id) })
    return entries
  }

  // Up and Down move between the rows' title buttons; every other control keeps its own Tab stop, as before.
  const onListKeyDown = (e: ReactKeyboardEvent<HTMLElement>): void => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    if (e.altKey || e.ctrlKey || e.metaKey) return
    if (!(e.target instanceof HTMLElement) || !e.target.hasAttribute('data-row-title')) return
    const titles = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-row-title]') ?? [])]
    const next = titles[titles.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1)]
    if (next) {
      e.preventDefault()
      next.focus()
    }
  }

  const noRuns = summaries.length === 0
  const narrowing = filter !== 'all' || bucket !== 'all' || period !== 'all' || query.trim() !== ''
  const filtering = narrowing || scope !== 'all'
  const clearFilters = (): void => {
    setScope('all')
    setFilter('all')
    setBucket('all')
    setPeriod('all')
    setQuery('')
  }
  const showKind = !(project && isVirtualProjectId(project.id))
  // Select the (stable) live record, never the derived status object: a selector that returns a new object every time never settles.
  const selectedLive = useAppStore((s) => (selected ? s.runs[selected.group.newest.id] : undefined))
  const selectedStatus = useMemo(() => (selected ? groupStatus(selectedLive, selected.group.newest, project) : undefined), [selected, selectedLive, project])

  const viewSwitch = (
    <SegmentedControl<HistoryView>
      label="History view"
      size="sm"
      value={view}
      options={[
        { value: 'runs', label: 'Runs' },
        { value: 'trends', label: 'Trends' }
      ]}
      onChange={setView}
    />
  )
  /** Select a row. When the detail card sits under the list (a narrow window) its heading is brought into view (M2);
   * focus stays where it is. The card is keyed by the group, so the scroll waits for the new card to be drawn. */
  const selectRow = (key: string): void => {
    setSelectedKey(key)
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => revealDetailUnderList(listRef.current, document.querySelector('[data-testid=history-detail-title]')))
    })
  }
  const sum = historySummary(shown.length, scopeCount.running, noRuns)
  const cols = isChat ? 7 : 6

  if (view === 'trends') {
    return (
      <div data-view-motion={viewMotion} className="hist" data-testid="history">
        <Page>
          <PageContext filters={viewSwitch} />
        </Page>
        {project ? <UsageTrends projectId={project.id} /> : null}
      </div>
    )
  }

  return (
    <div data-view-motion={viewMotion} className="hist" data-testid="history">
      <Page>
        <PageContext
          summary={
            <>
              <b>{sum.lead}</b>
              {sum.rest ? ` · ${sum.rest}` : ''}
            </>
          }
          filters={
            <>
              {viewSwitch}
              {!noRuns && (
                <>
                  <div data-testid="history-scope">
                    <SegmentedControl<'all' | 'running'>
                      label="Which runs"
                      size="sm"
                      value={scope}
                      options={[
                        { value: 'running', label: `Running now · ${scopeCount.running}`, title: 'Working or waiting on you' },
                        { value: 'all', label: `All runs · ${scopeCount.all}` }
                      ]}
                      onChange={setScope}
                    />
                  </div>
                  <SearchField label="Search runs and what they changed" value={query} onChange={setQuery} testId="history-search" />
                  <div className="ui-line" role="group" aria-label="Show runs by status">
                    <Chip selected={bucket === 'all'} count={narrowed.length} onClick={() => setBucket('all')} data-testid="history-chip-all">
                      All
                    </Chip>
                    {BUCKET_ORDER.filter((b) => counts[b] > 0 || bucket === b).map((b) => (
                      <Chip key={b} selected={bucket === b} count={counts[b]} onClick={() => setBucket(bucket === b ? 'all' : b)} data-testid={`history-chip-${b}`}>
                        {BUCKET_LABEL[b]}
                      </Chip>
                    ))}
                  </div>
                  {showKind && (
                    <Select
                      label="Show runs of kind"
                      value={filter}
                      options={[
                        { value: 'all', label: 'All kinds' },
                        { value: 'work', label: RUN_KIND_LABELS.work },
                        { value: 'ask', label: 'Ask' },
                        { value: 'setup', label: RUN_KIND_LABELS.setup }
                      ]}
                      onChange={(v) => setFilter(v as Filter)}
                    />
                  )}
                  <Select label="Period" value={period} options={PERIOD_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} onChange={(v) => setPeriod(v as HistoryPeriod)} />
                </>
              )}
            </>
          }
          actions={project ? <HistoryExport projectId={project.id} projectName={project.name} period={period} disabled={noRuns} /> : undefined}
        />
        {noRuns ? (
          <EmptyState icon={HistoryIcon} title="No runs yet. Start one on the Live tab." testId="history-empty" />
        ) : (
          <>
            <p className="sr-only" role="status" data-testid="history-count">
              {narrowed.length === 0 ? 'No runs match.' : `${runsLabel(shown.length)} shown.`}
            </p>
            <Grid>
              <GridCell span={8}>
                <Card title="Runs" className="hist-runs">
                  {shown.length === 0 && scope === 'running' && !narrowing ? (
                    <EmptyState
                      inline
                      title="Nothing is running now."
                      testId="history-scope-empty"
                      actions={
                        <Button
                          size="sm"
                          onClick={() => {
                            setScope('all')
                            // The button leaves with the empty state: keep the keyboard in the scope control.
                            requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid=history-scope] input:checked')?.focus())
                          }}
                          testId="history-scope-clear"
                        >
                          Show all runs
                        </Button>
                      }
                    />
                  ) : shown.length === 0 ? (
                    <EmptyState
                      inline
                      title={filtering ? `No ${filter === 'all' ? '' : `${filter === 'work' ? RUN_KIND_LABELS.work.toLowerCase() : filter} `}runs match.` : 'No runs in this project.'}
                      actions={
                        filtering ? (
                          <Button size="sm" onClick={clearFilters} testId="history-clear">
                            Show all runs
                          </Button>
                        ) : undefined
                      }
                    />
                  ) : (
                    <div className="hist-list" ref={listRef} onKeyDown={onListKeyDown}>
                      <Table label="Runs of this project">
                        <thead className="sr-only">
                          <tr>
                            <th scope="col">Run</th>
                            {isChat && <th scope="col">Folder</th>}
                            <th scope="col">Agents and files</th>
                            <th scope="col">Status</th>
                            <th scope="col">Time</th>
                            <th scope="col">Cost</th>
                            <th scope="col">Actions</th>
                          </tr>
                        </thead>
                        {days.map((d) => {
                          const members = d.items.flatMap((e) => e.group.members)
                          return (
                            <tbody key={d.key} data-testid="history-day">
                              <tr className="hist-day">
                                <th scope="rowgroup" colSpan={cols}>
                                  <ListGroup
                                    label={d.label}
                                    total={
                                      <>
                                        {runsLabel(d.items.length)} {'·'} <CostText value={sumCosts(members.map(runCostInput))} />
                                      </>
                                    }
                                  />
                                </th>
                              </tr>
                              {d.items.map((e) => (
                                <HistoryRow
                                  key={e.group.key}
                                  group={e.group}
                                  indexes={indexes}
                                  viewed={viewedKey === e.group.key}
                                  selected={selected?.group.key === e.group.key}
                                  loop={looping.has(e.group.key)}
                                  isExpanded={!!expanded[e.group.key]}
                                  onToggle={() => setExpanded((x) => ({ ...x, [e.group.key]: !x[e.group.key] }))}
                                  onSelect={() => selectRow(e.group.key)}
                                  onOpen={(id) => openRun(id)}
                                  chat={isChat}
                                  outputsPhase={outputsPhase}
                                  menu={menu}
                                  fallbackFocus={fallbackFocus}
                                />
                              ))}
                            </tbody>
                          )
                        })}
                      </Table>
                      {hidden > 0 && (
                        <div className="hist-older">
                          <Button
                            variant="link"
                            size="sm"
                            testId="history-older"
                            onClick={() => {
                              setFocusKey(shown[visible.length]?.group.key ?? null)
                              setLimit(0)
                            }}
                          >
                            Show {hidden} older {hidden === 1 ? 'run' : 'runs'}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </Card>
              </GridCell>
              {selected && selectedStatus && (
                <GridCell span={4}>
                  <HistoryDetail
                    group={selected.group}
                    indexes={indexes}
                    status={selectedStatus}
                    outputs={selected.group.first.kind === 'work' && !selected.group.first.quick ? outputsOfRuns(outputsIndex, selected.group.members.map((m) => m.id)) : []}
                    outputsPhase={outputsPhase}
                    onOpen={(id) => void openRun(id)}
                    onContinue={(id) => void continueFromHistory(id)}
                    onOpenOutputs={(id) => openChainOutputs(id, openRun)}
                  />
                </GridCell>
              )}
            </Grid>
          </>
        )}
      </Page>
      <ContextMenu control={menu} label={(key) => `Actions for ${tagOf(key)}`} items={menuItems} testId="history-menu" />
      {saving && <SaveAsProjectDialog summary={saving} onClose={() => setSaving(null)} />}
    </div>
  )
}
