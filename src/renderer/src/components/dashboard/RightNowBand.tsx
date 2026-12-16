import type { ReactElement } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '../../store/useAppStore'
import { Meter } from '../charts'
import { costView, runCostInput } from '../../lib/cost'
import { formatDuration } from '@shared/view/costFormat'
import { bandModel, holdBandOrder, planCurrentText, runHeadName, type BandRun } from '../../lib/dashboardBand'
import { nextSettleAt, settleTimerDelay } from '../../lib/foldFinished'
import { HomeCard, sectionHeadingId } from './DashboardContext'
import { PAGE_HEADING, useAttentionList, MoreLink, rowMotionProps, type RowMotion } from './AttentionSection'
import type { DashCaps } from './dashCaps'
import { useBandSnapshot, useNow } from './useDashboardData'
import type { SectionSpan } from '../../lib/dashboardLayout'

/** The line under Working now when nothing is running (today's `home-empty-now` text). */
export const NOTHING_RUNNING = 'Nothing is running.'

/** After a row opens a run: the topbar heading unless focus is already somewhere real (the live composer). */
function settleFocus(): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const active = document.activeElement
      if (active && active !== document.body) return
      const h = document.querySelector<HTMLElement>(PAGE_HEADING)
      if (!h) return
      h.tabIndex = -1
      h.focus({ preventScroll: true })
    })
  )
}

/** "6m", "1h 20m": how long a run has been open. */
export function elapsedShort(startedAt: number, now: number): string {
  return formatDuration(Math.max(0, now - startedAt))
}

/** The row's meta: project, then what the run is doing ("Implementer is updating the tests") or its status word. */
export function runMeta(run: Pick<BandRun, 'projectLabel' | 'line2' | 'suffix' | 'word'>): string {
  const doing = `${run.line2}${run.suffix}`.replace(/^ · /, '').trim()
  return [run.projectLabel, doing || run.word].filter(Boolean).join(' · ')
}

/**
 * Working now (app redesign pages/Main.md "Working now"): one row per open run, newest first within its group (working,
 * waiting, idle): the run's title, the project and what it is doing, the plan as a stepped meter and how long it has
 * been open. The row opens the run. Fixed region: never hidden, reordered or listed in Customise; when nothing runs it
 * is one muted line. Runs keep their places while the same runs are shown (`holdBandOrder`). The per-agent strip of the
 * old band is not drawn (not on the board): its summary is the row's tooltip.
 */
export function RightNowBand({ caps, span, arrive }: { caps: DashCaps; span: SectionSpan; arrive?: number }): ReactElement {
  const snap = useBandSnapshot()
  const now = useNow()
  const [tick, setTick] = useState(0)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const sectionRef = useRef<HTMLElement>(null)

  // Agents leave their grace period on a timer, not on an event (same pattern as the Live view).
  const settleDue = useMemo(() => {
    let due: number | undefined
    const at = Date.now()
    for (const r of snap.runs) {
      const d = nextSettleAt(Object.values(r.agents), at)
      if (d !== undefined && (due === undefined || d < due)) due = d
    }
    return due
  }, [snap, tick])
  useEffect(() => {
    if (settleDue === undefined) return
    const id = window.setTimeout(() => setTick((t) => t + 1), settleTimerDelay(settleDue, Date.now()))
    return () => window.clearTimeout(id)
  }, [settleDue])

  // Rows do not reorder while the person reads: the order is taken afresh only when a run joins or leaves.
  const heldOrder = useRef<string[] | null>(null)
  const model = useMemo(
    () => {
      const held = holdBandOrder(bandModel(snap.runs, snap.projects, snap.virtualProjects, Date.now(), caps, { showAllRuns: true }), heldOrder.current)
      heldOrder.current = held.order
      return held.model
    },
    // `tick` re-evaluates the agents' grace periods (bandModel reads the clock).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snap, caps, tick]
  )
  const runs = useMemo(() => model.projects.flatMap((p) => p.runs), [model])
  const list = useAttentionList<BandRun>({ items: runs, cap: caps.bandRuns, itemKey: (r) => r.id, arrive: true, headingRef, sectionRef })

  const open = (run: BandRun): void => {
    void useAppStore.getState().focusRun(run.projectId, run.id).then(settleFocus)
  }

  return (
    <HomeCard
      title="Working now"
      headingId={sectionHeadingId('now')}
      testId="dash-now"
      list
      span={span}
      arrive={arrive}
      count={model.total}
      countTestId="dash-now-totals"
      sectionRef={sectionRef}
      headingRef={headingRef}
      sectionData={{ 'data-working': model.counts.working, 'data-waiting': model.counts.waiting, 'data-idle': model.counts.idle }}
    >
      {model.total === 0 ? (
        <p className="ui-empty" data-testid="home-empty-now">
          {NOTHING_RUNNING}
        </p>
      ) : (
        <>
          <ul className="ui-list hp-rows" ref={list.listRef} onFocus={list.onFocus} onBlur={list.onBlur}>
            {list.rows.map((r) => {
              const run = r.item
              const motion: RowMotion = r.leaving ? { arrived: false, index: 0, leaving: true } : (list.motionOf.get(run.id) as RowMotion)
              return <RunRow key={run.id} run={run} now={now} motion={motion} onOpen={() => open(run)} />
            })}
          </ul>
          {list.hiddenCount > 0 && <MoreLink id={list.moreId} expanded={list.expanded} hidden={list.hiddenCount} onToggle={list.toggle} testId="dash-now-more" />}
        </>
      )}
    </HomeCard>
  )
}

function RunRow({ run, now, motion, onOpen }: { run: BandRun; now: number; motion: RowMotion; onOpen: () => void }): ReactElement {
  const cost = costView(runCostInput(run.summary), { compact: true })
  const meta = runMeta(run)
  const li = rowMotionProps(motion, 'hp-li')
  return (
    <li {...li} data-row-key={run.id}>
      <button
        type="button"
        className="ui-row hp-run-row"
        data-row-main=""
        data-testid="dash-running-row"
        data-status={run.status.word}
        data-run={run.id}
        data-project={run.projectId}
        data-needs={run.decisions > 0 ? run.decisions : undefined}
        data-group={run.group}
        title={run.marksSummary || undefined}
        aria-label={runHeadName(run, cost.empty ? '' : cost.text, now)}
        onClick={onOpen}
      >
        <span className="ui-row-main">
          <span className="ui-row-title" title={run.name}>
            {run.name}
          </span>
          <span className="ui-row-meta" title={meta}>
            {meta}
          </span>
        </span>
        <span className="ui-row-end">
          {run.plan && (
            <span className="hp-steps" data-testid="dash-now-plan" data-done={run.plan.done} data-total={run.plan.total} data-blocked={run.plan.blocked ? 'true' : undefined}>
              <Meter value={null} steps={{ done: run.plan.done, total: run.plan.total }} label={planCurrentText(run.plan)} draw={false} />
            </span>
          )}
          <span className="hp-mono">{elapsedShort(run.startedAt, now)}</span>
        </span>
      </button>
    </li>
  )
}
