import type { ReactElement } from 'react'
import { useId, useState } from 'react'
import { Pencil, Trash2, Zap } from 'lucide-react'
import type { Schedule } from '@shared/types'
import type { ScheduleRowView } from '@shared/view/schedules'
import { cardClass } from '../ui/Card'
import { Button } from '../ui/Button'
import { Disclosure } from '../ui/Disclosure'
import { Status } from '../ui/Status'
import { Switch } from '../ui/Switch'
import { dayTimeWords, detailFacts, lastFive, runBars, weekDays, type CostFigure } from '../../lib/schedulesBoard'
import type { LibraryItem } from '../../lib/scheduleLibrary'
import { showHidden } from '../../lib/hiddenChars'
import ScheduleHistory from './ScheduleHistory'
import { LastRuns } from './LastRuns'
import { UsesChips } from './UsesChips'
import { chipState } from './scheduleStatus'
import type { HistoryState } from './useScheduleInsights'

/**
 * The selected schedule beside the table (pages/Schedules.md "Detail card", OPEN-QUESTIONS 29): name and state, the
 * reason when it needs attention, the prompt, what it uses, the weekly cost and last five runs, the actions (Run now,
 * Edit, Delete), its on / off switch, the facts as stored (who, permission mode, limit, next run), this week's run times
 * and the History disclosure (opening it clears the unread count in main). Model and user text is plain text.
 */
export default function ScheduleDetail({
  schedule,
  row,
  cost,
  history,
  items,
  busy,
  historyKey,
  now,
  globalPaused,
  onRunNow,
  onToggle,
  onEdit,
  onDelete,
  onHistoryOpened,
  announce
}: {
  schedule: Schedule
  row: ScheduleRowView
  cost: CostFigure
  history: HistoryState | undefined
  items: LibraryItem[] | null
  /** An action of this schedule is in flight. */
  busy: boolean
  /** Bumped when schedules:changed names this schedule. */
  historyKey: number
  now: number
  globalPaused: boolean
  onRunNow: () => void
  onToggle: () => void
  onEdit: () => void
  onDelete: () => void
  onHistoryOpened: () => void
  announce: (text: string) => void
}): ReactElement {
  const uid = useId()
  const [historyOpen, setHistoryOpen] = useState<string | null>(null)
  const open = historyOpen === schedule.id
  const why = busy ? 'Working on it' : undefined
  const at = schedule.nextRunAt
  const next =
    row.next.due && typeof at === 'number'
      ? `${dayTimeWords(at, now).replace(/^./, (c) => c.toUpperCase())} (${row.next.relative})`
      : row.next.relative === 'Not scheduled while paused'
        ? 'Turned off'
        : `${row.next.relative}${row.next.absolute ? ` · ${row.next.absolute}` : ''}`
  const facts = [...detailFacts(schedule, row.timing), { label: 'Next run', value: next }]
  const bars = history?.status === 'ok' && history.entries ? runBars(history.entries) : []
  const five = lastFive(bars)
  const week = weekDays([schedule], now, globalPaused)
  const headingId = `${uid}-name`
  return (
    <section className={cardClass(undefined, 'sched-detail')} aria-labelledby={headingId} data-testid="schedule-detail" data-schedule-id={schedule.id}>
      <div className="ui-card-h">
        <h2 id={headingId} tabIndex={-1} data-testid="schedule-detail-name" title={showHidden(schedule.name)}>
          {showHidden(schedule.name)}
        </h2>
        <div className="ui-card-act">
          <Status state={chipState(row.chip.label)} testId="schedule-detail-state">
            {row.chip.label}
          </Status>
        </div>
      </div>
      <div className="ui-card-b motion-view" key={schedule.id}>
        <p className="sched-detail-sub">{showHidden(row.target)}</p>
        {row.chip.reason && (
          <p className={`sched-reason${row.chip.label === 'Needs attention' ? ' is-warning' : ''}`} data-testid="schedule-state-reason">
            {row.chip.reason}
          </p>
        )}
        <p className="sched-prompt" data-testid="schedule-detail-task">
          {showHidden(schedule.prompt)}
        </p>
        <div className="sched-detail-uses">
          <span className="sched-label">Uses</span>
          <UsesChips uses={schedule.uses} items={items} withKind empty={schedule.target.kind === 'ask' ? 'Nothing from your library (Chat schedule)' : 'Nothing from your library'} testId="schedule-detail-uses" />
        </div>
        <div className="sched-tiles">
          <div className="ui-tile">
            <span className="sched-label">Weekly cost</span>
            <span className={`sched-figure${cost.known ? '' : ' is-unknown'}`} data-testid="schedule-detail-cost" data-known={cost.known} title={cost.basis}>
              {cost.known ? cost.text.replace(/ a week$/, '') : cost.text === 'Weekly cost…' ? '…' : 'Unknown'}
              <span className="sr-only">. {cost.basis}</span>
            </span>
            {cost.estimated && (
              <span className="ui-row-meta" data-testid="schedule-detail-cost-note" title={cost.basis}>
                Estimated, not run yet
              </span>
            )}
          </div>
          <div className="ui-tile">
            <span className="sched-label">{five ? `Last ${five.of} ${five.of === 1 ? 'run' : 'runs'}` : 'Last runs'}</span>
            {five ? (
              <span className="sched-figure" data-testid="schedule-detail-runbars-readout">
                {five.done} of {five.of}
                <span className="sched-figure-note"> finished</span>
              </span>
            ) : null}
            <LastRuns state={history} testId="schedule-detail-runbars" />
          </div>
        </div>
        <div className="ui-line sched-actions" role="group" aria-label={`Actions for ${showHidden(schedule.name)}`}>
          <Button variant="primary" size="sm" icon={Zap} inert={busy} title={why ?? 'Starts a run now. It spends like any run.'} onClick={onRunNow} testId="schedule-run-now" ariaLabel={`Run now: ${showHidden(schedule.name)}`} className="sched-spends">
            Run now
          </Button>
          <Button size="sm" icon={Pencil} inert={busy} title={why} onClick={onEdit} testId="schedule-edit" ariaLabel={`Edit: ${showHidden(schedule.name)}`}>
            Edit
          </Button>
          <span className="sched-gap" />
          <Button size="sm" variant="ghost" icon={Trash2} inert={busy} title={why} onClick={onDelete} testId="schedule-delete" ariaLabel={`Delete: ${showHidden(schedule.name)}`} className="sched-delete">
            Delete
          </Button>
        </div>
        <p className="sched-hint">Each run spends tokens. Run now starts one at once.</p>
        {row.toggle && (
          <div className="sched-switch">
            <Switch checked={row.toggle === 'Pause'} onChange={() => !busy && onToggle()} disabled={busy} title={why} label={`${showHidden(schedule.name)}, ${row.toggle === 'Pause' ? 'on' : 'off'}`} describedBy={`${uid}-switch`} testId="schedule-toggle" />
            <span id={`${uid}-switch`}>{row.toggle === 'Pause' ? 'On: runs at its times' : 'Off: does not run until you turn it on'}</span>
          </div>
        )}
        <dl className="ui-facts sched-facts">
          {facts.map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd>{showHidden(f.value)}</dd>
            </div>
          ))}
        </dl>
        <section className="sched-week" aria-labelledby={`${uid}-week`} data-testid="schedule-week">
          <h3 id={`${uid}-week`} className="sched-label">
            This week
          </h3>
          <ol className="sched-week-days">
            {week.map((d) => (
              <li key={d.index} className={`sched-week-day${d.today ? ' is-today' : ''}`} data-testid="schedule-week-day" aria-label={d.label} aria-current={d.today ? 'date' : undefined}>
                <span className="sched-week-name" aria-hidden="true">
                  {d.name}
                </span>
                <span className="sched-week-times" aria-hidden="true">
                  {d.chips.length === 0 ? '·' : d.chips.map((c) => <span key={c.at} className={c.off ? 'is-off' : undefined}>{c.time}</span>)}
                  {d.more > 0 && <span>+{d.more}</span>}
                </span>
              </li>
            ))}
          </ol>
        </section>
        <p className="sched-last" data-testid="schedule-detail-note">
          Last result: <span data-testid="schedule-last">{row.lastResult}</span>
        </p>
        <Disclosure label={`History${row.unread > 0 ? ` (${row.unread} new)` : ''}`} open={open} onToggle={(v) => setHistoryOpen(v ? schedule.id : null)} headTestId="schedule-history-toggle">
          {open && <ScheduleHistory scheduleId={schedule.id} scheduleName={schedule.name} reloadKey={historyKey} announce={announce} onLoaded={onHistoryOpened} />}
        </Disclosure>
      </div>
    </section>
  )
}
