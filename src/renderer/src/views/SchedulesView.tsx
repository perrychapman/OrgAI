import type { ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarClock } from 'lucide-react'
import type { Schedule, ScheduleDraftResult, ScheduleSaveInput, ScheduleTarget } from '@shared/types'
import { isVirtualProjectId } from '@shared/types'
import { SCHEDULES_PAUSED_BANNER, resultText, scheduleRows } from '@shared/view/schedules'
import { useAppStore } from '../store/useAppStore'
import AppNavigateBanner from '../components/AppNavigateBanner'
import { Banner } from '../components/ui/Banner'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { PageContext } from '../components/ui/PageContext'
import { ProgressSteps } from '../components/ui/ProgressSteps'
import { TopBar } from '../components/ui/TopBar'
import { useConfirm } from '../components/ui/ConfirmDialog'
import ScheduleEditor from '../components/schedules/ScheduleEditor'
import ScheduleDetail from '../components/schedules/ScheduleDetail'
import ScheduleAsk from '../components/schedules/ScheduleAsk'
import DraftCard from '../components/schedules/DraftCard'
import { SchedulesTable } from '../components/schedules/SchedulesTable'
import { useScheduleEstimates, useScheduleInsights } from '../components/schedules/useScheduleInsights'
import { useScheduleLibrary } from '../components/schedules/useScheduleLibrary'
import { saveSchedulesPaused, useSchedules } from '../components/schedules/useSchedules'
import { boardSummary, estimatedCostFigure, scheduleCostFigure, schedulesCount, summaryText, totalCostFigure, type CostFigure } from '../lib/schedulesBoard'
import { UNDO_MS, canUndo, defaultTarget, draftSteps, isRepeatOnSpending, newDraftRequestId, runChipText, type CreatedNotice, type DraftPhase, type EstimateState, type TargetProject } from '../lib/scheduleDraft'
import { cleanIpcError } from '../lib/ipcError'
import { folderName } from '../lib/paths'
import { formatDateTime } from '../lib/dates'
import { scrollWithin } from '../lib/scrollWithin'
import { showHidden } from '../lib/hiddenChars'
import { useNavButtons } from '../lib/useNavHistory'
import { pageClass } from '../components/ui/Page'
import '../styles/schedules.css'

/** The schedulesFocus request already handled; module level so a remount never replays an old request. */
let handledFocusSeq = -1

type Drafted = { result: ScheduleDraftResult; draft: ScheduleSaveInput; text: string }
type Flow =
  | { phase: 'idle' }
  | { phase: 'drafting'; requestId: string; step: DraftPhase; previous: Drafted | null }
  | { phase: 'drafted'; drafted: Drafted }

/**
 * What the page keeps while you are elsewhere (Connect a service, Manage library): the typed sentence, the target and a
 * draft waiting for Create. A draft in flight is stopped when the page goes (it would only spend for nothing).
 */
let kept: { text: string; target: ScheduleTarget | null; drafted: Drafted | null } = { text: '', target: null, drafted: null }

/**
 * The app-wide Schedules page (app redesign P5, docs/design/app-design-system/pages/Schedules.md): the context row (what
 * is true, Pause all, New schedule), the ask box that drafts a schedule from a sentence, one transient card (progress,
 * "Drafted for you" or "Scheduled" with Undo), the schedules table and the selected schedule's detail card. Nothing is
 * stored until Create; a draft and Run now spend, so they are explicit presses with a key-repeat guard and one call in
 * flight. Every IPC call may reject: the page shows main's sentence and keeps working. Action results go to one polite
 * live region; failures also show as a visible banner.
 */
export default function SchedulesView(): ReactElement {
  const data = useSchedules()
  const projects = useAppStore((s) => s.projects)
  const selectedProject = useAppStore((s) => s.selectedProjectId)
  const focus = useAppStore((s) => s.schedulesFocus)
  const nav = useNavButtons()
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [editor, setEditor] = useState<{ open: boolean; editing: Schedule | null; prompt?: string; draft?: ScheduleSaveInput }>({ open: false, editing: null })
  const [failure, setFailure] = useState<string | null>(null)
  const [pauseBusy, setPauseBusy] = useState(false)
  const [live, setLive] = useState('')
  const [historyKeys, setHistoryKeys] = useState<Record<string, number>>({})
  const { confirm, dialog: confirmDialog } = useConfirm()
  const nameRef = useRef<HTMLInputElement>(null)
  const library = useScheduleLibrary()

  const targets: TargetProject[] = useMemo(() => projects.filter((p) => !isVirtualProjectId(p.id)).map((p) => ({ id: p.id, name: p.name, permissionMode: p.permissionMode })), [projects])
  const [text, setText] = useState(kept.text)
  const [target, setTarget] = useState<ScheduleTarget>(() => kept.target ?? defaultTarget(selectedProject, targets))
  const [flow, setFlow] = useState<Flow>(() => (kept.drafted ? { phase: 'drafted', drafted: kept.drafted } : { phase: 'idle' }))
  const [draftError, setDraftError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [estimate, setEstimate] = useState<EstimateState>({ status: 'loading' })
  const [created, setCreated] = useState<CreatedNotice | null>(null)
  const inFlight = useRef<string | null>(null)
  const noticeHeld = useRef(false)
  /** Focus moves after the DOM is there: to the draft's name when it arrives, to a new row once the list has it. */
  const focusName = useRef(false)
  const focusRowId = useRef<string | null>(null)

  // Keep the sentence, target and a waiting draft across a trip to Settings; stop a draft in flight when the page goes.
  const flowRef = useRef(flow)
  flowRef.current = flow
  useEffect(() => {
    kept = { text, target, drafted: flow.phase === 'drafted' ? flow.drafted : flow.phase === 'drafting' ? flow.previous : null }
  }, [text, target, flow])
  useEffect(
    () => () => {
      const f = flowRef.current
      if (f.phase === 'drafting') void window.orgai.drafts.cancel(f.requestId).catch(() => undefined)
      inFlight.current = null
    },
    []
  )

  // The page's one h1 is focusable from script (after Delete, Undo, a failed focus request), never a tab stop.
  useEffect(() => {
    document.querySelector<HTMLElement>('[data-testid=schedules-view] h1')?.setAttribute('tabindex', '-1')
  }, [])

  // A target project that went away falls back to the default one.
  useEffect(() => {
    if (target.kind === 'team' && !targets.some((p) => p.id === target.projectId)) setTarget(defaultTarget(selectedProject, targets))
  }, [targets, target, selectedProject])

  // Relative next-run times stay current.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  // A schedules:changed push reloads the open histories of the schedules it names.
  useEffect(() => {
    if (data.changedSeq === 0) return
    setHistoryKeys((cur) => {
      const next = { ...cur }
      for (const id of data.changedIds) next[id] = (next[id] ?? 0) + 1
      return next
    })
  }, [data.changedSeq, data.changedIds])

  const say = useCallback((t: string) => {
    // Clear first so the same sentence twice is still announced.
    setLive('')
    requestAnimationFrame(() => setLive(t))
  }, [])

  const refs = useMemo(() => targets.map((p) => ({ id: p.id, name: p.name })), [targets])
  const rows = useMemo(() => (data.list ? scheduleRows(data.list, { now, projects: refs, globalPaused: !!data.paused, folderName }) : []), [data.list, now, refs, data.paused])
  const byId = useMemo(() => new Map((data.list ?? []).map((s) => [s.id, s])), [data.list])
  const [pickedId, setSelectedId] = useState<string | null>(null)
  // The picked schedule, else the first row. A deleted pick falls back.
  const selectedId = pickedId && byId.has(pickedId) ? pickedId : (rows[0]?.id ?? null)
  const selectedRow = rows.find((r) => r.id === selectedId) ?? null
  const selectedSchedule = selectedId ? (byId.get(selectedId) ?? null) : null
  const insights = useScheduleInsights(data.list)
  // A schedule with no run of its own shows the project's per-run estimate (the one its draft quoted), worded as an estimate.
  const estimates = useScheduleEstimates(data.list, insights.costs.report)
  const costFor = (id: string): CostFigure => {
    if (insights.costs.status === 'loading') return { text: 'Weekly cost…', basis: 'Loading the cost figure.', known: false }
    if (insights.costs.status === 'failed') return { text: 'Weekly cost unavailable', basis: 'The cost figures could not be loaded.', known: false }
    const own = insights.costs.report?.schedules.find((c) => c.scheduleId === id)
    return estimatedCostFigure(scheduleCostFigure(own), own, estimates[id])
  }
  const totalFigure = useMemo(() => {
    // Only schedules that are on count, as in main's own total.
    let usd = 0
    let count = 0
    for (const s of data.list ?? []) {
      if (!s.enabled) continue
      const own = insights.costs.report?.schedules.find((c) => c.scheduleId === s.id)
      const est = estimates[s.id]
      if (estimatedCostFigure(scheduleCostFigure(own), own, est).estimated && est && own && typeof own.runsPerWeek === 'number') {
        usd += est.median * own.runsPerWeek
        count += 1
      }
    }
    return totalCostFigure(insights.costs.report, { usd, count })
  }, [insights.costs.report, data.list, estimates])
  const summary = useMemo(() => boardSummary(data.list ?? [], !!data.paused), [data.list, data.paused])

  const focusRow = (id: string): void => {
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-testid="schedule-row"][data-schedule-id="${CSS.escape(id)}"]`)
      if (row) {
        scrollWithin(row, 'nearest')
        row.querySelector<HTMLElement>('[data-testid=schedule-select]')?.focus({ preventScroll: true })
      }
    })
  }
  const focusHeading = (): void => document.querySelector<HTMLElement>('[data-testid=schedules-view] h1')?.focus({ preventScroll: true })

  // Land on the page heading, or on one schedule's row (the run meta's "Scheduled:" label).
  useEffect(() => {
    if (!focus || focus.seq === handledFocusSeq) return
    // Wait for the list when a row is the target, unless it failed to load (then land on the heading).
    if (focus.scheduleId && !data.list && !data.error) return
    handledFocusSeq = focus.seq
    if (focus.scheduleId) setSelectedId(focus.scheduleId)
    requestAnimationFrame(() => {
      const row = focus.scheduleId ? document.querySelector<HTMLElement>(`[data-testid="schedule-row"][data-schedule-id="${CSS.escape(focus.scheduleId)}"]`) : null
      if (row) {
        scrollWithin(row, 'nearest')
        row.querySelector<HTMLElement>('[data-testid=schedule-select]')?.focus({ preventScroll: true })
      } else focusHeading()
    })
  }, [focus, data.list, data.error])

  // ---------- the draft card's cost estimate (runInsights.estimate, the target project's comparable runs) ----------
  const draftedTarget = flow.phase === 'drafted' ? flow.drafted.draft.target : null
  const estimateKey = draftedTarget ? (draftedTarget.kind === 'team' ? `${draftedTarget.projectId}:${draftedTarget.team ?? ''}` : 'ask') : null
  useEffect(() => {
    if (!draftedTarget || !estimateKey) return
    if (draftedTarget.kind !== 'team') {
      setEstimate({ status: 'none', why: 'A Chat schedule has no run history to estimate from yet.' })
      return
    }
    let liveCall = true
    setEstimate({ status: 'loading' })
    const api = window.orgai.runInsights
    if (!api || typeof api.estimate !== 'function') {
      setEstimate({ status: 'failed' })
      return
    }
    api.estimate({ projectId: draftedTarget.projectId, ...(draftedTarget.team ? { team: draftedTarget.team } : {}) }).then(
      (e) => liveCall && setEstimate(e && typeof e === 'object' ? { status: 'ok', estimate: e } : { status: 'failed' }),
      () => liveCall && setEstimate({ status: 'failed' })
    )
    return () => {
      liveCall = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the target
  }, [estimateKey])

  // ---------- drafting ----------
  /** Draft schedule / Draft again / Ctrl+Enter: one call in flight, spends only from an explicit press. */
  const startDraft = async (sentence: string, forTarget: ScheduleTarget): Promise<void> => {
    const clean = sentence.trim()
    if (!clean || inFlight.current) return
    const requestId = newDraftRequestId()
    inFlight.current = requestId
    const previous = flow.phase === 'drafted' ? flow.drafted : null
    const focusWasAsk = (): boolean => {
      const a = document.activeElement
      return !a || a === document.body || !!a.closest('[data-testid=schedules-ask], [data-testid=schedules-drafting], [data-testid=schedules-draft-card]')
    }
    setDraftError(null)
    setSaveError(null)
    setCreated(null)
    setFlow({ phase: 'drafting', requestId, step: 'call', previous })
    try {
      const result = await window.orgai.drafts.schedule({ text: clean, target: forTarget, requestId })
      if (inFlight.current !== requestId) return
      // Steps 1 to 3 are this one call; step 4, the estimate, is read by the card (the effect above), which says
      // "Estimating…" until it answers.
      const drafted: Drafted = { result, draft: { ...result.draft }, text: clean }
      inFlight.current = null
      focusName.current = focusWasAsk()
      setFlow({ phase: 'drafted', drafted })
      say('Draft ready. Nothing is scheduled until you create it.')
    } catch (e) {
      if (inFlight.current !== requestId) return
      inFlight.current = null
      setFlow(previous ? { phase: 'drafted', drafted: previous } : { phase: 'idle' })
      // Main's sentence as written (a reached cap, a draft already running, a model that did not answer, ...).
      setDraftError(cleanIpcError(e, 'The draft could not be made.'))
    }
  }
  const cancelDraft = (): void => {
    if (flow.phase !== 'drafting') return
    const { requestId, previous } = flow
    inFlight.current = null
    void window.orgai.drafts.cancel(requestId).catch(() => undefined)
    setFlow(previous ? { phase: 'drafted', drafted: previous } : { phase: 'idle' })
    say('Draft stopped. Nothing was scheduled.')
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid=schedules-ask-input]')?.focus())
  }
  const discard = (): void => {
    setFlow({ phase: 'idle' })
    setSaveError(null)
    say('Draft discarded. Nothing was scheduled.')
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid=schedules-ask-input]')?.focus())
  }
  const setDrafted = (next: ScheduleSaveInput): void => {
    if (flow.phase !== 'drafted') return
    setSaveError(null)
    setFlow({ phase: 'drafted', drafted: { ...flow.drafted, draft: next } })
  }

  // ---------- created: notice and Undo ----------
  const afterCreate = (saved: Schedule): void => {
    const until = Date.now() + UNDO_MS
    setCreated({ id: saved.id, name: saved.name, firstRun: typeof saved.nextRunAt === 'number' ? saved.nextRunAt : null, until })
    setSelectedId(saved.id)
    say(`${saved.name} created.${saved.nextRunAt ? ` Next run ${formatDateTime(saved.nextRunAt)}.` : ''} Undo is offered for ${UNDO_MS / 1000} seconds.`)
    focusRowId.current = saved.id
    // One attempt: if the reload fails or the row never shows, a later list change must not pull focus there.
    void data.reload().finally(() =>
      setTimeout(() => {
        if (focusRowId.current === saved.id) focusRowId.current = null
      }, 1500)
    )
  }
  useEffect(() => {
    if (flow.phase !== 'drafted' || !focusName.current) return
    focusName.current = false
    // Only when focus is still in the ask box or the progress card (it fell to the page when they changed).
    const a = document.activeElement
    if (!a || a === document.body || a.closest('[data-testid=schedules-ask], [data-testid=schedules-drafting]')) nameRef.current?.focus()
  }, [flow.phase])
  useEffect(() => {
    const id = focusRowId.current
    if (!id || !rows.some((r) => r.id === id)) return
    focusRowId.current = null
    focusRow(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the list has the new row
  }, [rows])
  useEffect(() => {
    if (!created) return undefined
    const tick = setInterval(() => {
      // Pointing at or focusing the notice keeps its Undo offered: its time moves on with the hold.
      if (noticeHeld.current) setCreated((c) => (c && c.until < Date.now() + 1000 ? { ...c, until: Date.now() + 1000 } : c))
      else if (Date.now() >= created.until) setCreated(null)
    }, 250)
    return () => clearInterval(tick)
  }, [created])
  // The notice can go while hovered or focused (Undo itself, a new draft): no leave event follows, so drop the hold.
  useEffect(() => {
    if (!created) noticeHeld.current = false
  }, [created])
  const holdNotice = (held: boolean): void => {
    noticeHeld.current = held
    // Reading or pointing at the notice keeps it; leaving gives it its full time again.
    if (!held) setCreated((c) => (c ? { ...c, until: Math.max(c.until, Date.now() + UNDO_MS) } : c))
  }

  const create = async (): Promise<void> => {
    if (flow.phase !== 'drafted' || creating || inFlight.current) return
    setCreating(true)
    setSaveError(null)
    try {
      // The same schedules.save and its checks as a hand-made schedule; main's refusal is shown as written.
      const { id: _id, expectedUpdatedAt: _stale, ...input } = flow.drafted.draft
      const saved = await window.orgai.schedules.save(input)
      setFlow({ phase: 'idle' })
      setText('')
      afterCreate(saved)
    } catch (e) {
      setSaveError(cleanIpcError(e, 'The schedule could not be created.'))
    } finally {
      setCreating(false)
    }
  }

  const act = async (id: string, what: () => Promise<string>, failText: string): Promise<void> => {
    if (busy[id]) return
    setBusy((b) => ({ ...b, [id]: true }))
    setFailure(null)
    try {
      say(await what())
      await data.reload()
    } catch (e) {
      // The danger Banner is role=alert: it is the one announcement of a failure.
      setFailure(cleanIpcError(e, failText))
    } finally {
      setBusy((b) => {
        const { [id]: _done, ...rest } = b
        return rest
      })
    }
  }

  const undo = async (): Promise<void> => {
    const n = created
    if (!n || !canUndo(n, n.id, Date.now())) {
      setCreated(null)
      say('Undo time is up. Use Delete in the details to remove the schedule.')
      return
    }
    const s = byId.get(n.id)
    // A schedule that already ran in those seconds has history: delete it the normal way, with the confirmation.
    if (s?.lastEntry) {
      setCreated(null)
      await remove(s)
      return
    }
    setCreated(null)
    await act(
      n.id,
      async () => {
        await window.orgai.schedules.remove(n.id)
        return `${n.name} removed. Undo deleted only the schedule just created.`
      },
      `${n.name} could not be removed.`
    )
    requestAnimationFrame(() => {
      if (!document.activeElement || document.activeElement === document.body) focusHeading()
    })
  }

  const runNow = (s: Schedule): void => {
    void act(
      s.id,
      async () => {
        const entry = await window.orgai.schedules.runNow(s.id)
        setHistoryKeys((k) => ({ ...k, [s.id]: (k[s.id] ?? 0) + 1 }))
        return entry?.result === 'started' ? `${s.name}: started a run.` : `${s.name}: ${resultText(entry)}`
      },
      `${s.name} could not run now.`
    )
  }
  const toggle = (s: Schedule, enable: boolean): void => {
    void act(
      s.id,
      async () => {
        await window.orgai.schedules.setEnabled({ id: s.id, enabled: enable })
        return enable ? `${s.name} resumed.` : `${s.name} paused.`
      },
      enable ? `${s.name} could not be resumed.` : `${s.name} could not be paused.`
    )
  }
  async function remove(s: Schedule): Promise<void> {
    const ok = await confirm({
      title: `Delete ${s.name}?`,
      body: 'The schedule and its history are deleted. Runs it already started stay in their projects.',
      confirmLabel: 'Delete schedule',
      danger: true,
      confirmTestId: 'schedule-delete-confirm'
    })
    if (!ok) return
    if (created?.id === s.id) setCreated(null)
    await act(
      s.id,
      async () => {
        await window.orgai.schedules.remove(s.id)
        return `${s.name} deleted.`
      },
      `${s.name} could not be deleted.`
    )
    // The row is gone: keep focus on the page, not on <body>.
    requestAnimationFrame(() => {
      if (!document.activeElement || document.activeElement === document.body) focusHeading()
    })
  }

  const setPausedAll = async (v: boolean): Promise<void> => {
    // The button stays focusable while saving (a disabled control drops keyboard focus); a second press waits.
    if (pauseBusy) return
    const before = !!data.paused
    data.setPausedLocal(v)
    setPauseBusy(true)
    setFailure(null)
    try {
      await saveSchedulesPaused(v)
      // The paused banner is a labelled region, not a live region: this is the one announcement.
      say(v ? 'All schedules paused.' : 'Schedules resumed.')
    } catch (e) {
      data.setPausedLocal(before)
      setFailure(cleanIpcError(e, 'The setting could not be saved.'))
    } finally {
      setPauseBusy(false)
    }
  }

  const openNew = (prompt?: string): void => setEditor({ open: true, editing: null, ...(prompt?.trim() ? { prompt: prompt.trim() } : {}) })
  const empty = !!data.list && data.list.length === 0
  const drafting = flow.phase === 'drafting'

  const sentence = data.list ? (
    <>
      <b>{data.list.length === 0 ? 'No schedules yet' : schedulesCount(data.list.length)}</b>
      {data.list.length === 0 && ' · a schedule spends tokens each time it runs'}
      {data.list.length > 0 && (
        <>
          {' · '}
          <span data-testid="schedules-summary">{summaryText(summary, now, !!data.paused)}</span>
          {' · '}
          <span className={totalFigure.known ? undefined : 'sched-unknown'} data-testid="schedules-cost" data-known={totalFigure.known} aria-describedby="schedules-cost-basis">
            {insights.costs.status === 'loading' ? 'Weekly cost…' : insights.costs.status === 'failed' ? 'Weekly cost could not be loaded' : totalFigure.text}
            <span id="schedules-cost-basis" className="sr-only">
              . {insights.costs.status === 'ok' ? totalFigure.basis : ''}
            </span>
          </span>
          {' · each run spends tokens'}
        </>
      )}
    </>
  ) : (
    'Loading schedules…'
  )

  return (
    <div
      className="sched-view"
      data-testid="schedules-view"
      aria-busy={data.loading && !data.list}
      onKeyDownCapture={(e) => {
        if (isRepeatOnSpending({ repeat: e.repeat, key: e.key, target: e.target })) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
    >
      <TopBar title="Schedules" back={nav.back} forward={nav.forward} />
      <AppNavigateBanner />
      <div className="sched-scroll">
        <div className={`${pageClass()} sched-page`}>
          <PageContext
            summary={sentence}
            actions={
              <>
                <Button onClick={() => void setPausedAll(!data.paused)} disabled={data.paused === null} ariaDescribedBy={data.paused === null ? 'schedules-pause-hint' : undefined} testId="schedules-pause-all" title={data.paused ? 'Let schedules run at their times again' : 'Hold every schedule: nothing runs until you resume'}>
                  {data.paused ? 'Resume all' : 'Pause all'}
                </Button>
                {data.paused === null && (
                  <span id="schedules-pause-hint" className="sched-hint" data-testid="schedules-pause-hint">
                    The pause setting could not be read.
                  </span>
                )}
                <Button onClick={() => openNew()} testId="schedules-new">
                  New schedule
                </Button>
              </>
            }
            testId="schedules-context"
          />
          {data.paused && (
            <Banner tone="warning" title="Schedules are paused" label="Schedules paused" testId="schedules-paused-banner">
              {SCHEDULES_PAUSED_BANNER}
            </Banner>
          )}
          {failure && (
            <Banner tone="danger" onDismiss={() => setFailure(null)} testId="schedules-action-error">
              {failure}
            </Banner>
          )}
          <ScheduleAsk
            text={text}
            onText={setText}
            target={target}
            onTarget={setTarget}
            projects={targets}
            drafting={drafting}
            onDraft={() => void startDraft(text, target)}
            onWrite={() => openNew(text)}
          />
          <p className="sched-intro" data-testid="schedules-intro">
            Runs only while OrgAI is open. Times use this computer&apos;s time zone.
          </p>
          {draftError && (
            <Banner tone="danger" onDismiss={() => setDraftError(null)} testId="schedules-draft-error">
              {draftError}
              {flow.phase === 'drafted' ? ' Your earlier draft is kept.' : ' Nothing was drafted.'}
            </Banner>
          )}
          {flow.phase === 'drafting' && (
            <section className="ui-card sched-progress motion-enter-lg" aria-labelledby="sched-progress-h" data-testid="schedules-drafting" data-step={flow.step}>
              <div className="ui-card-h">
                <h2 id="sched-progress-h">Drafting your schedule</h2>
                <div className="ui-card-act">
                  <Button variant="ghost" size="sm" onClick={cancelDraft} testId="schedules-draft-cancel">
                    Cancel
                  </Button>
                </div>
              </div>
              <div className="ui-card-b">
                <ProgressSteps steps={draftSteps(flow.step)} label="Drafting steps" testId="schedules-draft-steps" />
              </div>
            </section>
          )}
          {flow.phase === 'drafted' && (
            <DraftCard
              draft={flow.drafted.draft}
              result={flow.drafted.result}
              original={flow.drafted.result.draft}
              projects={targets}
              items={library.items}
              libFailed={library.failed}
              estimate={estimate}
              now={now}
              creating={creating}
              drafting={false}
              saveError={saveError}
              nameRef={nameRef}
              onChange={setDrafted}
              announce={say}
              onCreate={() => void create()}
              onAgain={() => void startDraft(flow.drafted.text, flow.drafted.draft.target)}
              onEdit={() => setEditor({ open: true, editing: null, draft: flow.drafted.draft })}
              onDiscard={discard}
            />
          )}
          {created && (
            <div
              className="banner is-notice sched-notice motion-enter"
              role="status"
              data-testid="schedules-created"
              onMouseEnter={() => holdNotice(true)}
              onMouseLeave={() => holdNotice(false)}
              onFocus={() => holdNotice(true)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) holdNotice(false)
              }}
            >
              <span className="sched-notice-word">Scheduled</span>
              <span>
                <b>{showHidden(created.name)}</b>
                {created.firstRun ? ` · first run ${runChipText(created.firstRun).replace(' · ', ' at ')}` : ''}
              </span>
              <span className="sched-gap" />
              <Button variant="ghost" size="sm" onClick={() => void undo()} testId="schedules-undo" ariaLabel={`Undo: delete ${showHidden(created.name)}`}>
                Undo
              </Button>
            </div>
          )}
          {data.error && !data.list ? (
            <EmptyState
              icon={CalendarClock}
              title="Schedules could not be loaded"
              description={data.error}
              testId="schedules-error"
              actions={
                <Button onClick={() => void data.reload()} testId="schedules-retry">
                  Try again
                </Button>
              }
            />
          ) : !data.list ? (
            <p className="muted" data-testid="schedules-loading">
              Loading schedules…
            </p>
          ) : empty ? (
            <EmptyState
              icon={CalendarClock}
              title="No schedules yet"
              description="Ask in Chat or create one with New schedule."
              testId="schedules-empty"
              actions={
                <Button onClick={() => void useAppStore.getState().openAssistant('quick', { fresh: true })} testId="schedules-empty-chat">
                  Open Chat
                </Button>
              }
            />
          ) : (
            <>
              {data.error && (
                <p className="field-error" data-testid="schedules-refresh-error">
                  {data.error} The list may be out of date.
                </p>
              )}
              <div className="ui-grid sched-grid">
                <div className="c8">
                  <SchedulesTable
                    rows={rows}
                    byId={byId}
                    selectedId={selectedId}
                    newId={created?.id ?? null}
                    busy={busy}
                    costFor={costFor}
                    histories={insights.histories}
                    items={library.items}
                    now={now}
                    onSelect={(id) => {
                      setSelectedId(id)
                      const s = byId.get(id)
                      if (s && id !== selectedId) say(`Showing ${s.name}.`)
                    }}
                    actions={{ runNow, toggle, edit: (s) => setEditor({ open: true, editing: s }), remove: (s) => void remove(s) }}
                  />
                </div>
                <div className="c4">
                  {selectedRow && selectedSchedule && (
                    <ScheduleDetail
                      schedule={selectedSchedule}
                      row={selectedRow}
                      cost={costFor(selectedRow.id)}
                      history={insights.histories[selectedRow.id]}
                      items={library.items}
                      busy={!!busy[selectedRow.id]}
                      historyKey={historyKeys[selectedRow.id] ?? 0}
                      now={now}
                      globalPaused={!!data.paused}
                      onRunNow={() => runNow(selectedSchedule)}
                      onToggle={() => toggle(selectedSchedule, selectedRow.toggle === 'Resume')}
                      onEdit={() => setEditor({ open: true, editing: selectedSchedule })}
                      onDelete={() => void remove(selectedSchedule)}
                      onHistoryOpened={() => {
                        // Main cleared unread while answering schedules:history; only then is a reload worth it.
                        if (selectedRow.unread > 0) void data.reload()
                      }}
                      announce={say}
                    />
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
      <ScheduleEditor
        open={editor.open}
        editing={editor.editing}
        initial={editor.prompt ? { prompt: editor.prompt, ...(target.kind === 'team' ? { projectId: target.projectId } : {}) } : undefined}
        draft={editor.draft}
        onClose={() => setEditor({ open: false, editing: null })}
        onSaved={(saved, wasNew) => {
          const fromDraft = !!editor.draft
          setEditor({ open: false, editing: null })
          if (wasNew) {
            if (fromDraft) setFlow({ phase: 'idle' })
            if (editor.prompt || fromDraft) setText('')
            afterCreate(saved)
            return
          }
          say(`${saved.name} saved.${saved.nextRunAt ? ` Next run ${formatDateTime(saved.nextRunAt)}.` : ''}`)
          void data.reload().then(() => useAppStore.getState().openSchedules({ scheduleId: saved.id }))
        }}
      />
      {confirmDialog}
      <p className="sr-only" role="status" aria-live="polite" data-testid="schedules-live">
        {live}
      </p>
    </div>
  )
}
