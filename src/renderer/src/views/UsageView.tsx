import { useViewMotion } from '../lib/useViewMotion'
import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { VIRTUAL_PROJECT_LABELS, USAGE_REMOVED_PROJECT_NAME, isVirtualProjectId } from '@shared/types'
import { costFrameText, type CostInput } from '@shared/view/costFormat'
import { useAppStore } from '../store/useAppStore'
import AppNavigateBanner from '../components/AppNavigateBanner'
import { TopBar } from '../components/ui/TopBar'
import { joinAnnouncement } from '../components/layout/frameAnnounce'
import { connectionLabel } from '../lib/connectionLabel'
import { scrollWithin } from '../lib/scrollWithin'
import { useNavButtons } from '../lib/useNavHistory'
import { usePageArrival } from '../lib/usePageArrival'
import { useReducedMotion } from '../lib/canvas'
import { pacingModel, periodBounds } from '../lib/usagePacing'
import { allUnpriced, assignSeries, OTHER_KEY, type Metric, type SeriesState } from '../lib/usageCharts'
import { metricAnnouncement, resolveMetric, seriesAnnouncement, sparkSeries, toggleSeries } from '../lib/usageDashboard'
import { chartBucket, chartSlots, columnSeries, columnSlots, hourTrend, lanesFromMedians, monthMeter, nowIndex, statChanges, xLabels } from '../lib/usageBoard'
import {
  PAGE_PERIODS,
  USAGE_KINDS,
  addedChips,
  bucketEnd,
  bucketPickOf,
  choiceOfPeriod,
  clearedFilters,
  effectiveBucket,
  narrowFilters,
  pageFilters,
  periodLabel,
  periodWord,
  previousPeriodWords,
  previousSpan,
  queryKey,
  usageChips,
  usageData,
  withoutChip,
  type UsageChip,
  type UsageFilters,
  type UsageNarrowing
} from '../lib/usageOverview'
import {
  ANNOUNCE_GAP_MS,
  dataNotes,
  emptyModel,
  filterAnnouncement,
  liveNote,
  loadFailedAnnouncement,
  loadedAnnouncement,
  periodDates,
  projectOptionGroups,
  refreshFailedText,
  scopeLine,
  updatedText
} from '../lib/usagePage'
import { overlayDisabledReason } from '../lib/usageSpend'
import type { WastefulSort } from '../components/usage/panelProps'
import { UsageContext } from '../components/usage/UsageContext'
import UsageChips from '../components/usage/UsageChips'
import { CostHero, PlanLimitsCard, usePlanLimitRows } from '../components/usage/UsageHero'
import { UsageStats } from '../components/usage/UsageStats'
import { SpendCard } from '../components/usage/SpendCard'
import { WhereCard } from '../components/usage/WhereCard'
import { EfficiencyCard } from '../components/usage/EfficiencyCard'
import WastefulRuns from '../components/usage/WastefulRuns'
import { TierCard } from '../components/usage/TierCard'
import AllRuns from '../components/usage/AllRuns'
import { LegacyNote, SummaryNotes, TruncatedBanner } from '../components/usage/UsageNotes'
import { EmptyAll, EmptyFiltered, LoadError, LoadingSkeleton, RefreshFailed } from '../components/usage/UsageStates'
import { useUsageCsv } from '../components/usage/useUsageCsv'
import { useUsageOverview } from '../components/usage/useUsageOverview'

/** The usageFocus request already handled; module level so a remount never replays an old request. */
let handledFocusSeq = -1
/** The usageFocus metric already pressed (Home hand-off); module level for the same reason. */
let handledMetricSeq = -1

/** Stages the page's arrival once the data is on screen (lib/usePageArrival), decided from the data signature. */
function ArrivalScope({ signature, children }: { signature: string; children: (arriving: boolean) => ReactNode }): ReactElement {
  const arriving = usePageArrival('usage', signature)
  return <>{children(arriving)}</>
}

/** A grid cell that rises with its reading-order slot while the page arrives (`motion-arrive-band`, at most six steps). */
function Cell({ span, slot, arriving, children, testId }: { span: 3 | 4 | 8 | 12; slot: number; arriving: boolean; children: ReactNode; testId?: string }): ReactElement {
  const cls = [span === 12 ? '' : `c${span}`, arriving ? 'motion-arrive-band' : ''].filter(Boolean).join(' ')
  return (
    <div className={cls || undefined} style={arriving ? ({ '--i': slot } as CSSProperties) : undefined} data-testid={testId}>
      {children}
    </div>
  )
}

const connectionName = (id: string | null): string => (id ? connectionLabel(id) : 'Unknown connection')

/** The cost the page says and announces: a total folded from cut-short rows is a lower bound ("at least"). */
const spokenCost = (d: { lowerBound: boolean; totals: { cost: CostInput } }): CostInput => (d.lowerBound && d.totals.cost.costUsd !== null ? { ...d.totals.cost, costPartial: true } : d.totals.cost)

interface Pending {
  /** queryKey the change waits for. */
  key: string
  lead: { kind: 'added' | 'removed' | 'cleared'; chip: string | null } | null
  /** The element that had focus when the change was made, kept if it is still connected. */
  focusEl: Element | null
  chipKey: string | null
}

/**
 * The app-wide Usage page (app redesign P2, docs/design/app-design-system/pages/Usage.md): top bar, context row, chips,
 * then the 12-column grid (estimated cost and plan limits, four stat cards, spend over time and where it went,
 * efficiency, runs worth a look and cost by tier, all runs). Owns the filters' effects (announcements, focus, narrowing),
 * the states and the live policy; the cards get their data and callbacks. Figures and charts come only from the chart
 * kit; unknown cost is never zero.
 */
export default function UsageView(): ReactElement {
  const stored = useAppStore((s) => s.usageFilters)
  const setStoreFilters = useAppStore((s) => s.setUsageFilters)
  const projects = useAppStore((s) => s.projects)
  const focusReq = useAppStore((s) => s.usageFocus)
  // A stored or linked 30 days or months range is shown as Month (or Last month for a picked day there): the page has
  // four periods only. The store follows once, so the CSV, chips and a reload agree.
  const filters = useMemo(() => pageFilters(stored, Date.now()), [stored])
  useEffect(() => {
    if (filters !== stored) setStoreFilters(filters)
  }, [filters, stored, setStoreFilters])
  const state = useUsageOverview(filters)
  const { overview, context } = state
  const nav = useNavButtons()
  // Reduced motion (the OS switch, Appearance or Pause motion): every figure shows its end state at once.
  const still = useReducedMotion()
  const limitRowsList = usePlanLimitRows()

  const rootRef = useRef<HTMLDivElement>(null)
  const ctxRef = useRef<HTMLDivElement>(null)
  const [wastefulSort, setWastefulSort] = useState<WastefulSort>('no-result')
  const [wastefulFocus, setWastefulFocus] = useState(0)
  const [runsOpen, setRunsOpen] = useState(filters.projectIds.length > 0)
  const [chosenMetric, setChosenMetric] = useState<Metric | null>(null)
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const [overlay, setOverlay] = useState(false)
  const [pointed, setHighlight] = useState<string | null>(null)
  // A hidden series is never "highlighted": pressing its legend chip to hide it must not dim the rest.
  const highlight = pointed !== null && hidden.has(pointed) ? null : pointed
  const seriesRef = useRef<SeriesState | null>(null)
  const pending = useRef<Pending | null>(null)
  const pendingFocus = useRef<{ chipKey: string | null } | null>(null)
  const loadedSaid = useRef(false)
  // A button that disappears when it is used (Retry, Use Month, Use Week) hands focus to the page heading, never to body.
  const focusHeading = useCallback(() => {
    const h = rootRef.current?.querySelector<HTMLElement>('h1')
    if (!h) return
    h.tabIndex = -1
    h.focus({ preventScroll: true })
  }, [])

  // ---- one polite region, at most one announcement per 2 s ----
  const [said, setSaid] = useState<{ text: string; seq: number }>({ text: '', seq: 0 })
  const lastSaid = useRef(0)
  const queued = useRef<string | null>(null)
  const sayTimer = useRef<number | null>(null)
  const emit = useCallback((text: string) => {
    lastSaid.current = Date.now()
    setSaid((s) => ({ text, seq: s.seq + 1 }))
  }, [])
  const say = useCallback(
    (text: string) => {
      const wait = ANNOUNCE_GAP_MS - (Date.now() - lastSaid.current)
      if (wait <= 0 && queued.current === null) {
        emit(text)
        return
      }
      // Within the gap: join with what is already waiting and say it all once, when the gap is over.
      queued.current = queued.current === null ? text : joinAnnouncement({ text: queued.current, at: Date.now() }, text, Date.now())
      if (sayTimer.current === null) {
        sayTimer.current = window.setTimeout(() => {
          sayTimer.current = null
          const t = queued.current
          queued.current = null
          if (t) emit(t)
        }, Math.max(0, wait))
      }
    },
    [emit]
  )
  useEffect(
    () => () => {
      if (sayTimer.current !== null) window.clearTimeout(sayTimer.current)
    },
    []
  )

  // ---- names ----
  const names = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of overview?.projects ?? []) m.set(p.projectId, p.projectName)
    for (const [id, p] of state.projectStats) m.set(id, p.projectName)
    for (const p of projects) if (!isVirtualProjectId(p.id)) m.set(p.id, p.name)
    for (const [id, label] of Object.entries(VIRTUAL_PROJECT_LABELS)) m.set(id, label)
    return m
  }, [overview, state.projectStats, projects])
  const projectName = useCallback((id: string) => names.get(id) ?? USAGE_REMOVED_PROJECT_NAME, [names])
  const chipNames = useMemo(() => ({ project: projectName, connection: (id: string) => connectionLabel(id) }), [projectName])

  // ---- data ----
  const now = useMemo(() => context?.now ?? Date.now(), [context])
  const barNow = useMemo(() => Date.now(), [filters.period, filters.bucket])
  const data = useMemo(() => (overview ? usageData(overview, filters, connectionName) : null), [overview, filters])
  // With the overview cut at 2,000 rows and no narrowing, main's CSV (also the newest 2,000) is what the page lists.
  const csv = useUsageCsv(filters, data && !(overview?.truncated && !data.folded) ? data.rows : null, context?.now ?? null)
  const previousData = useMemo(
    () => (state.previous ? { data: usageData(state.previous.overview, { ...filters, bucketPick: null }, connectionName), truncated: !!state.previous.overview.truncated, overview: state.previous.overview } : null),
    [state.previous, filters]
  )
  const series = useMemo(() => {
    if (!overview) return new Map<string, number>()
    seriesRef.current = assignSeries(seriesRef.current, overview.projects, JSON.stringify(filters.period))
    return seriesRef.current.map
  }, [overview, filters.period])
  const chips = useMemo(() => usageChips(filters, chipNames), [filters, chipNames])
  // The period is the Period control's own state and the summary says it, so it gets no chip.
  const shownChips = useMemo(() => chips.filter((c) => c.kind !== 'period'), [chips])
  const groups = useMemo(() => projectOptionGroups(projects, state.projectStats), [projects, state.projectStats])

  // Does any run exist at all? Asked once, and only when the current answer is empty.
  const [anyRuns, setAnyRuns] = useState<{ has: boolean; lastAt: number | null } | null>(null)
  const emptyStamp = overview && overview.matchedRuns === 0 ? overview.generatedAt : null
  useEffect(() => {
    if (overview && overview.matchedRuns > 0) {
      setAnyRuns({ has: true, lastAt: null })
      return
    }
    if (emptyStamp === null) return
    let live = true
    window.orgai.runs
      .usageOverview({ limit: 1, bucket: 'month' })
      .then((o) => {
        if (live) setAnyRuns({ has: o.matchedRuns > 0, lastAt: o.runs[0]?.startedAt ?? null })
      })
      .catch(() => {
        if (live) setAnyRuns({ has: true, lastAt: null })
      })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emptyStamp, overview?.matchedRuns])
  const emptyAll = !!overview && overview.matchedRuns === 0 && anyRuns?.has === false

  // Draw triggers: only a filter or metric change the person made, and the page arrival; never a background refresh.
  const [filterSeq, setFilterSeq] = useState(0)
  const [metricSeq, setMetricSeq] = useState(0)
  const viewMotion = useViewMotion(`${filterSeq}:${metricSeq}:${wastefulSort}`)

  // ---- filter changes ----
  const applyFilters = useCallback(
    (next: UsageFilters, opts?: { cleared?: boolean }) => {
      setFilterSeq((k) => k + 1)
      const after = usageChips(next, chipNames)
      const added = addedChips(chips, after)
      const removed = addedChips(after, chips)
      const periodMoved = JSON.stringify(next.period) !== JSON.stringify(filters.period)
      const periodText = `Period: ${PAGE_PERIODS.find((p) => p.value === choiceOfPeriod(next.period))?.label ?? ''}`
      const nonPeriod = (cs: UsageChip[]): UsageChip[] => cs.filter((c) => c.kind !== 'period')
      const lead: Pending['lead'] = opts?.cleared
        ? { kind: 'cleared', chip: null }
        : periodMoved
          ? { kind: 'added', chip: periodText }
          : nonPeriod(added).length > 0
            ? { kind: 'added', chip: nonPeriod(added)[0]!.text }
            : nonPeriod(removed).length > 0
              ? { kind: 'removed', chip: nonPeriod(removed)[0]!.text }
              : null
      const active = document.activeElement
      pending.current = {
        key: queryKey(next, Date.now()),
        lead,
        focusEl: active && active !== document.body ? active : null,
        chipKey: nonPeriod(added)[0]?.key ?? null
      }
      setStoreFilters(next)
    },
    [chips, chipNames, filters, setStoreFilters]
  )

  const onNarrow = useCallback(
    (n: UsageNarrowing) => {
      const next = narrowFilters(useAppStore.getState().usageFilters, n)
      // Only the "no price" narrowing opens All runs (it asks for those runs); a row or bar narrowing leaves the page where it is.
      if (n.noPrice) setRunsOpen(true)
      applyFilters(next)
    },
    [applyFilters]
  )

  const onRemoveChip = useCallback(
    (chip: UsageChip) => {
      const visible = (cs: UsageChip[]): UsageChip[] => cs.filter((c) => c.kind !== 'period')
      const i = visible(chips).findIndex((c) => c.key === chip.key)
      const next = withoutChip(filters, chip)
      const after = visible(usageChips(next, chipNames))
      pendingFocus.current = { chipKey: after.length > 0 ? after[Math.min(i, after.length - 1)]!.key : null }
      applyFilters(next)
    },
    [chips, filters, chipNames, applyFilters]
  )

  const onClearAll = useCallback(() => {
    pendingFocus.current = { chipKey: null }
    applyFilters(clearedFilters(filters), { cleared: true })
  }, [filters, applyFilters])

  const useMonth = useCallback(() => {
    applyFilters({ ...filters, period: { kind: 'this-month' }, bucketPick: null })
    focusHeading()
  }, [filters, applyFilters, focusHeading])
  const useWeek = useCallback(() => {
    applyFilters({ ...filters, period: { kind: 'days', days: 7 }, bucketPick: null })
    focusHeading()
  }, [filters, applyFilters, focusHeading])
  const retry = useCallback(() => {
    focusHeading()
    state.retry()
  }, [focusHeading, state])

  // Escape at bucket level clears the day or hour chip with the chip-removal focus and announcement path.
  const onClearBucket = useCallback(() => {
    const chip = chips.find((c) => c.kind === 'bucket')
    if (chip) onRemoveChip(chip)
  }, [chips, onRemoveChip])

  // Focus after a removal: the next chip's remove button, else the context row's first control; never body.
  useLayoutEffect(() => {
    const f = pendingFocus.current
    if (!f) return
    pendingFocus.current = null
    const root = rootRef.current
    const chipBtn = f.chipKey ? root?.querySelector<HTMLElement>(`[data-testid="usage-chip-remove"][data-chip="${CSS.escape(f.chipKey)}"]`) : null
    const first = ctxRef.current?.querySelector<HTMLElement>('[data-testid="usage-period"] input:checked, button, select')
    ;(chipBtn ?? first)?.focus({ preventScroll: true })
  }, [filters])

  // The data caught up with a change: announce it once, and keep focus on the chip a narrowing added.
  useEffect(() => {
    const p = pending.current
    if (!p || !data || state.settledKey !== p.key) return
    pending.current = null
    if (p.lead) say(filterAnnouncement(p.lead.kind, p.lead.chip, data.matchedRuns, spokenCost(data)))
    if (p.chipKey && p.focusEl && !p.focusEl.isConnected) {
      rootRef.current?.querySelector<HTMLElement>(`[data-testid="usage-chip-remove"][data-chip="${CSS.escape(p.chipKey)}"]`)?.focus({ preventScroll: true })
    }
  }, [data, state.settledKey, say])

  // First load and failures.
  useEffect(() => {
    if (data && !loadedSaid.current) {
      loadedSaid.current = true
      say(loadedAnnouncement(data.matchedRuns, spokenCost(data)))
    }
  }, [data, say])
  useEffect(() => {
    if (state.error || state.refreshFailedFrom !== null) {
      pending.current = null
      say(loadFailedAnnouncement)
    }
  }, [state.error, state.refreshFailedFrom, say])

  // A deep link to a section (usageFocus): its heading takes focus once the data rendered; "All runs" opens first.
  useEffect(() => {
    if (!focusReq || focusReq.seq === handledFocusSeq || !data) return
    handledFocusSeq = focusReq.seq
    const section = focusReq.section
    if (!section) return
    if (section === 'usage-runs') setRunsOpen(true)
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => {
        const h = rootRef.current?.querySelector<HTMLElement>(`[data-testid="${section}"] h2`)
        if (!h) return
        h.tabIndex = -1
        scrollWithin(h)
        h.focus({ preventScroll: true })
      })
    )
  }, [focusReq, data])

  // ---- derived view state ----
  const span = context?.span
  const scope = scopeLine(filters, data ? data.matchedRuns : null, projectName, barNow)
  const noRuns = !!data && data.matchedRuns === 0
  const notes = useMemo(
    () =>
      data && overview && span
        ? dataNotes({ data, truncated: !!overview.truncated, ...(overview.oldestIncludedAt !== undefined ? { oldestIncludedAt: overview.oldestIncludedAt } : {}), matchedRuns: overview.matchedRuns, spanDays: span.days, now })
        : null,
    [data, overview, span, now]
  )

  // ---- the chart: buckets (Today by the hour), slots, series ----
  const bucket = chartBucket(filters, barNow)
  const chartTrend = useMemo(() => {
    if (!overview || !data) return null
    if (bucket === 'hour') return hourTrend(overview.runs, filters, connectionName)
    return filters.bucketPick ? usageData(overview, { ...filters, bucketPick: null }, connectionName).trend : data.trend
  }, [overview, data, filters, bucket])
  const slots = useMemo(() => (chartTrend && span ? chartSlots(chartTrend, span, bucket) : []), [chartTrend, span, bucket])
  const unpriced = useMemo(() => (chartTrend ? allUnpriced(chartTrend) : false), [chartTrend])
  const metric = resolveMetric(chosenMetric, unpriced)
  const colSeries = useMemo(() => (data ? columnSeries(data.projects, series) : []), [data, series])
  const colSlots = useMemo(() => columnSlots(slots, series, metric, bucket), [slots, series, metric, bucket])
  const prevSpan = useMemo(() => (context ? previousSpan(filters.period, context.now) : null), [context, filters.period])
  const previousCols = useMemo(() => {
    // The hour chart folds listed rows: a cut-short earlier day would draw a short outline, so it is not drawn.
    if (!overlay || !previousData || previousData.data.lowerBound || !prevSpan || (bucket === 'hour' && previousData.truncated)) return null
    const trend = bucket === 'hour' ? hourTrend(previousData.overview.runs, filters, connectionName) : previousData.data.trend
    const prev = columnSlots(chartSlots(trend, prevSpan, bucket), series, metric, bucket)
    return colSlots.map((_, i) => prev[i] ?? null)
  }, [overlay, previousData, prevSpan, bucket, filters, series, metric, colSlots])
  const pickedIndex = filters.bucketPick ? slots.findIndex((s) => s.start === filters.bucketPick!.start) : -1
  const labels = useMemo(() => xLabels(slots, bucket, filters.period), [slots, bucket, filters.period])
  const nowIdx = nowIndex(slots, Date.now(), (s) => bucketEnd(s, bucket))
  const spark = useMemo(
    () => ({ tokens: sparkSeries(slots, 'tokens'), runs: sparkSeries(slots, 'runs'), wall: sparkSeries(slots, 'wall'), cost: sparkSeries(slots, 'cost') }),
    [slots]
  )
  const onPick = useCallback(
    (i: number, key?: string) => {
      const s = slots[i]
      if (!s) return
      if (!s.point || s.point.runs === 0) {
        say(`${colSlots[i]?.label ?? ''}: no runs.`)
        return
      }
      onNarrow({ bucket: bucketPickOf({ start: s.start }, bucket), ...(key && key !== OTHER_KEY ? { projectId: key } : {}) })
    },
    [slots, colSlots, bucket, onNarrow, say]
  )

  // ---- change lines, hero meter and pace ----
  const words = previousPeriodWords(filters.period, barNow)
  const changes = useMemo(
    () =>
      data && context
        ? statChanges({
            rows: data.rows,
            lowerBound: data.lowerBound || (!!overview?.truncated && !data.folded),
            previousRows: previousData ? previousData.data.rows : null,
            previousTruncated: !!previousData && (previousData.truncated || previousData.data.lowerBound),
            previousSpan: prevSpan,
            period: filters.period,
            model: filters.model,
            picked: !!filters.bucketPick,
            words,
            now: context.now
          })
        : null,
    [data, overview, context, previousData, prevSpan, filters.period, filters.model, filters.bucketPick, words]
  )
  const monthOverview = filters.period.kind === 'this-month' || filters.period.kind === 'last-month' ? overview : state.month
  const monthData = useMemo(() => (monthOverview ? usageData(monthOverview, { ...filters, bucketPick: null }, connectionName) : null), [monthOverview, filters])
  const hero = useMemo(() => {
    if (!monthData || !context) return { meter: null, pace: null as string | null }
    const closed = filters.period.kind === 'last-month'
    const month = closed ? { kind: 'last-month' as const } : { kind: 'this-month' as const }
    const b = periodBounds(month, context.now)
    const c = monthData.totals.cost
    const known = c.costUsd !== null && c.costSource !== 'unknown'
    const allPriced = known && !c.costPartial && monthData.totals.costUnknownRuns === 0 && !monthData.lowerBound
    const pacing = pacingModel({
      since: b.since,
      end: b.end,
      now: context.now,
      spendUsd: c.costSource === 'none' ? 0 : known ? c.costUsd : null,
      allPriced: allPriced || c.costSource === 'none',
      truncated: monthData.lowerBound,
      previous: null,
      previousWords: words
    })
    const pace = closed ? 'Month closed' : pacing.state === 'shown' && pacing.projectedUsd !== null ? `On pace for ${costFrameText(pacing.projectedUsd)}` : pacing.projectionText
    const narrowed = (filters.kinds.length > 0 && filters.kinds.length < USAGE_KINDS.length) || !!filters.model || !!filters.role || !!filters.connection || filters.noPrice
    const spend: CostInput = monthData.lowerBound && c.costUsd !== null ? { ...c, costPartial: true } : c
    const meter = monthMeter({
      spend,
      spent: monthData.projects,
      projects,
      scope: filters.projectIds,
      narrowed,
      projectedUsd: pacing.state === 'shown' ? pacing.projectedUsd : null,
      closed
    })
    // On Today and Week the meter still describes the calendar month: it says so.
    const monthOnly = filters.period.kind === 'today' || filters.period.kind === 'days'
    return { meter: meter && monthOnly ? { ...meter, text: `This month: ${meter.text}` } : meter, pace }
  }, [monthData, context, filters, projects, words])
  const heroCost: CostInput | null = data ? spokenCost(data) : null

  // ---- chart interactions ----
  const onMetric = useCallback(
    (m: Metric) => {
      setChosenMetric(m)
      setMetricSeq((k) => k + 1)
      say(metricAnnouncement(m))
    },
    [say]
  )
  // Home hand-off: arriving from a Your week figure presses that figure's metric once (not announced twice).
  useEffect(() => {
    if (!focusReq || !data || focusReq.seq === handledMetricSeq) return
    handledMetricSeq = focusReq.seq
    if (focusReq.metric) setChosenMetric(focusReq.metric)
  }, [focusReq, data])
  const legendKeys = useMemo(() => colSeries.map((s) => s.key), [colSeries])
  const onToggleSeries = useCallback(
    (key: string, name: string) => {
      const r = toggleSeries(hidden, key, legendKeys)
      setHidden(r.hidden)
      say(seriesAnnouncement(name, r.hidden.has(key), r.refused))
    },
    [hidden, legendKeys, say]
  )
  const onRefuseSeries = useCallback((_key: string, name: string) => say(seriesAnnouncement(name, false, true)), [say])
  const projectsKey = filters.projectIds.join('\u0000')
  const periodKey = JSON.stringify(filters.period)
  useEffect(() => {
    setHidden(new Set())
    setHighlight(null)
  }, [periodKey, projectsKey])
  const onOverlay = useCallback(
    (on: boolean) => {
      setOverlay(on)
      say(on ? 'Previous period shown as dashed outlines.' : 'Previous period hidden.')
    },
    [say]
  )
  const overlayWhy = previousData && !previousData.data.lowerBound && !(bucket === 'hour' && previousData.truncated) ? null : overlayDisabledReason(false)
  // Today's hour chart is folded from the listed rows: with more than 2,000 runs today it is a lower bound and says so.
  const chartNote = bucket === 'hour' && overview?.truncated ? 'More runs today than the list holds: the chart counts the newest 2,000, so it shows at least these figures.' : null
  const lanesReady = useMemo(() => (data ? lanesFromMedians(data.rows) !== null : false), [data])

  const range = filters.period.kind === 'today' ? periodLabel(filters.period, barNow) : periodDates(filters.period, barNow)
  return (
    <div className="usage-view" ref={rootRef} data-testid="usage-view" aria-busy={state.busy}>
      <TopBar title="Usage" {...nav} />
      <AppNavigateBanner />
      <div className="usage-main">
        <div className="ui-page usage-page" data-stale={state.busy && !!overview ? 'true' : undefined}>
          {emptyAll ? (
            <EmptyAll onDashboard={() => useAppStore.getState().setView('projects')} />
          ) : (
            <>
              <UsageContext
                range={range}
                runs={data ? data.matchedRuns : null}
                scope={scope}
                filters={filters}
                onChange={(next) => applyFilters(next)}
                groups={groups}
                connections={overview?.connections ?? []}
                projectName={projectName}
                csv={csv}
                exportDisabled={!data || noRuns}
                updated={state.updatedAt ? updatedText(state.updatedAt) : null}
                liveNote={data ? liveNote(data.totals.liveRuns) : null}
                rowRef={ctxRef}
              />
              <UsageChips chips={shownChips} onRemove={onRemoveChip} onClear={onClearAll} />
              {notes?.truncated && <TruncatedBanner note={notes.truncated} onUseWeek={useWeek} />}
              {state.refreshFailedFrom !== null && <RefreshFailed text={refreshFailedText(state.refreshFailedFrom)} onRetry={retry} />}
              {state.error && !overview && <LoadError message={state.error} onRetry={retry} />}
              {!overview && !state.error && (
                <>
                  <LoadingSkeleton />
                  <p className="usage-muted" role="status" data-testid="usage-loading">
                    Loading usage...
                  </p>
                </>
              )}
              {data && overview && span && notes && heroCost && changes && (
                <ArrivalScope signature={`${state.settledKey ?? ''}|${data.matchedRuns}|${data.totals.cost.costUsd ?? 'unknown'}`}>
                  {(arriving) => {
                    const drawSeq = filterSeq + metricSeq
                    // Reduced motion and Pause motion show end states: nothing draws.
                    const draw = (arriving || drawSeq > 0) && !still
                    if (noRuns) {
                      return <EmptyFiltered model={emptyModel(filters, chips, anyRuns?.lastAt ?? null, barNow)} onClear={onClearAll} onUseMonth={useMonth} />
                    }
                    return (
                      <div data-view-motion={viewMotion} className="ui-grid usage-board">
                        <Cell span={limitRowsList.length > 0 ? 8 : 12} slot={1} arriving={arriving}>
                          <CostHero
                            label={data.modelCost ? 'Model cost' : 'Estimated cost'}
                            periodWord={periodWord(filters.period)}
                            cost={heroCost}
                            change={changes.cost}
                            changeNote={filters.bucketPick ? null : changes.costNote}
                            meter={hero.meter}
                            pace={hero.pace}
                            arriving={arriving}
                            still={still}
                            drawSeq={filterSeq}
                          />
                        </Cell>
                        {limitRowsList.length > 0 && (
                          <Cell span={4} slot={1} arriving={arriving}>
                            <PlanLimitsCard rows={limitRowsList} draw={draw} />
                          </Cell>
                        )}
                        <UsageStats
                          data={data}
                          model={filters.model}
                          changes={changes}
                          spark={spark}
                          arriving={arriving}
                          still={still}
                          drawSeq={filterSeq}
                          truncated={!!overview.truncated}
                          cell={(child, i) => (
                            <Cell key={i} span={3} slot={2} arriving={arriving}>
                              <div className="ui-card usage-tilecard">
                                <div className="ui-card-b">{child}</div>
                              </div>
                            </Cell>
                          )}
                        />
                        <Cell span={12} slot={2} arriving={arriving}>
                          <SummaryNotes notes={{ partial: notes.partial, unpriced: notes.unpriced }} />
                        </Cell>
                        <Cell span={8} slot={3} arriving={arriving}>
                          <SpendCard
                            slots={colSlots}
                            bucket={bucket}
                            series={colSeries}
                            metric={metric}
                            onMetric={onMetric}
                            hidden={hidden}
                            onToggleSeries={onToggleSeries}
                            onRefuseSeries={onRefuseSeries}
                            highlight={highlight}
                            onHighlight={setHighlight}
                            xLabels={labels}
                            {...(nowIdx !== undefined ? { nowIndex: nowIdx } : {})}
                            pickedIndex={pickedIndex >= 0 ? pickedIndex : null}
                            onPick={onPick}
                            {...(filters.bucketPick ? { onClearPick: onClearBucket } : {})}
                            previous={previousCols}
                            overlay={overlay}
                            overlayWhy={overlayWhy}
                            onOverlay={onOverlay}
                            groupBy={bucket === 'hour' ? null : { value: effectiveBucket(filters, barNow), days: span.days, onChange: (b) => applyFilters({ ...filters, bucket: b, bucketPick: null }) }}
                            draw={draw}
                            drawKey={drawSeq}
                            announce={say}
                            note={chartNote}
                          />
                        </Cell>
                        <Cell span={4} slot={3} arriving={arriving}>
                          <WhereCard data={data} series={series} onNarrow={onNarrow} highlight={highlight} onHighlight={setHighlight} draw={draw} announce={say} />
                        </Cell>
                        <Cell span={12} slot={4} arriving={arriving} testId={lanesReady ? 'usage-eff-cell' : undefined}>
                          <EfficiencyCard
                            data={data}
                            announce={say}
                            draw={draw}
                            onPickSignal={(s) => {
                              setWastefulSort(s)
                              setWastefulFocus((n) => n + 1)
                            }}
                          />
                        </Cell>
                        <Cell span={8} slot={5} arriving={arriving}>
                          <WastefulRuns data={data} sort={wastefulSort} onSort={setWastefulSort} focusSeq={wastefulFocus} />
                        </Cell>
                        <Cell span={4} slot={5} arriving={arriving}>
                          <TierCard data={data} truncated={!!overview.truncated} filters={filters} draw={draw} announce={say} />
                        </Cell>
                        <Cell span={12} slot={5} arriving={arriving}>
                          <AllRuns data={data} open={runsOpen} onToggle={setRunsOpen} />
                        </Cell>
                      </div>
                    )
                  }}
                </ArrivalScope>
              )}
              <LegacyNote text={notes?.legacy ?? null} />
            </>
          )}
        </div>
      </div>
      <p className="sr-only" role="status" aria-live="polite" data-testid="usage-live">
        <span key={said.seq}>{said.text}</span>
      </p>
    </div>
  )
}
