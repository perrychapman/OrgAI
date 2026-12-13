import type { ReactElement } from 'react'
import { Pause, Pencil, Play, Trash2, Zap } from 'lucide-react'
import type { Schedule } from '@shared/types'
import type { ScheduleRowView } from '@shared/view/schedules'
import { showHidden } from '../../lib/hiddenChars'
import { dayTimeWords, weeklyCell, type CostFigure } from '../../lib/schedulesBoard'
import type { LibraryItem } from '../../lib/scheduleLibrary'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { ContextMenu, useContextMenu, type MenuEntry } from '../ui/ContextMenu'
import { LastRuns } from './LastRuns'
import { UsesChips } from './UsesChips'
import { chipState } from './scheduleStatus'
import { Status } from '../ui/Status'
import type { HistoryState } from './useScheduleInsights'

const capital = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1)

export interface RowActions {
  runNow: (s: Schedule) => void
  toggle: (s: Schedule, enable: boolean) => void
  edit: (s: Schedule) => void
  remove: (s: Schedule) => void
}

/**
 * The Schedules table card (pages/Schedules.md "Table card"): one row per schedule, the name a button that selects it
 * (the detail card beside it holds the actions), When, Next run, Uses, Last runs (outcome strip) and Weekly. The row
 * keeps the context menu (Run now, Pause / Resume, Edit, Delete). Names, targets and library names are plain text.
 */
export function SchedulesTable({
  rows,
  byId,
  selectedId,
  newId,
  busy,
  costFor,
  histories,
  items,
  now,
  onSelect,
  actions
}: {
  now: number
  rows: readonly ScheduleRowView[]
  byId: ReadonlyMap<string, Schedule>
  selectedId: string | null
  /** The schedule just created (tag "New", green wash) while its notice shows. */
  newId: string | null
  busy: Readonly<Record<string, boolean>>
  costFor: (id: string) => CostFigure
  histories: Readonly<Record<string, HistoryState>>
  items: LibraryItem[] | null
  onSelect: (id: string) => void
  actions: RowActions
}): ReactElement {
  const menu = useContextMenu<string>()
  const fallbackFocus = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-testid=schedules-view] h1')
  const menuItems = (id: string): MenuEntry[] => {
    const s = byId.get(id)
    const row = rows.find((r) => r.id === id)
    if (!s || !row) return []
    const b = !!busy[id]
    const why = b ? 'Working on it' : undefined
    return [
      { id: 'run-now', label: 'Run now', icon: Zap, onSelect: () => actions.runNow(s), disabled: b, disabledReason: why, testId: 'schedule-menu-run-now' },
      ...(row.toggle ? [{ id: 'toggle', label: row.toggle, icon: row.toggle === 'Pause' ? Pause : Play, onSelect: () => actions.toggle(s, row.toggle === 'Resume'), disabled: b, disabledReason: why, testId: 'schedule-menu-toggle' }] : []),
      { id: 'edit', label: 'Edit', icon: Pencil, onSelect: () => actions.edit(s), disabled: b, disabledReason: why, testId: 'schedule-menu-edit' },
      'separator',
      { id: 'delete', label: 'Delete', icon: Trash2, onSelect: () => actions.remove(s), destructive: true, disabled: b, disabledReason: why, testId: 'schedule-menu-delete' }
    ]
  }
  return (
    <Card title="Schedules" count={rows.length} testId="schedules-list" className="sched-table-card">
      <div className="ui-scroll sched-scroll">
        <table className="ui-table sched-table">
          <caption className="sr-only">Schedules. Choose a name to see its details and actions beside the table.</caption>
          <colgroup>
            <col className="sched-col-name" />
            <col className="sched-col-when" />
            <col className="sched-col-next" />
            <col className="sched-col-uses" />
            <col className="sched-col-runs" />
            <col className="sched-col-cost" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Schedule</th>
              <th scope="col">When</th>
              <th scope="col">Next run</th>
              <th scope="col">Uses</th>
              <th scope="col">Last runs</th>
              <th scope="col" className="is-num">
                Weekly
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const s = byId.get(row.id)
              const selected = row.id === selectedId
              const isNew = row.id === newId
              const cost = costFor(row.id)
              // Due: "Tomorrow 07:30" in local time (the title has the full date); otherwise why nothing is due.
              const at = s?.nextRunAt
              const nextText = row.next.due && typeof at === 'number' ? capital(dayTimeWords(at, now)) : row.next.relative === 'Not scheduled while paused' ? 'Turned off' : row.next.relative
              return (
                <tr
                  key={row.id}
                  className={`${selected ? 'is-selected' : ''}${isNew ? ' is-new motion-enter' : ''}`.trim() || undefined}
                  data-testid="schedule-row"
                  data-schedule-id={row.id}
                  data-state={row.chip.label}
                  onClick={(e) => {
                    // A click anywhere on the row selects it (the name button is the keyboard path).
                    if (!(e.target instanceof HTMLElement) || !e.target.closest('button, a')) onSelect(row.id)
                  }}
                  onContextMenu={(e) => menu.onContextMenu(e, row.id, { fallbackFocus, invoker: e.currentTarget.querySelector<HTMLElement>('[data-testid=schedule-select]') ?? undefined })}
                  onKeyDown={(e) => {
                    if (e.target instanceof HTMLElement && e.target !== e.currentTarget) menu.onKeyDown(e, row.id, { anchor: e.target, invoker: e.target, fallbackFocus })
                  }}
                >
                  <th scope="row" className="sched-name-cell">
                    <span className="sched-name-line">
                      <button type="button" className="sched-name" aria-current={selected ? 'true' : undefined} onClick={() => onSelect(row.id)} data-testid="schedule-select" title={showHidden(row.name)}>
                        {showHidden(row.name)}
                      </button>
                      {isNew && (
                        <Chip as="span" tone="accent" data-testid="schedule-new-tag">
                          New
                        </Chip>
                      )}
                      {row.unread > 0 && (
                        <span className="sched-unread" data-testid="schedule-unread" title={`${row.unread} new in the history`}>
                          <span className="sched-unread-dot" aria-hidden="true" />
                          <span className="sr-only">{row.unread} new</span>
                        </span>
                      )}
                    </span>
                    <span className="sched-row-meta">
                      <span data-testid="schedule-target">{showHidden(row.target)}</span>
                      <span aria-hidden="true"> · </span>
                      <Status state={chipState(row.chip.label)} testId="schedule-state">
                        {row.chip.label}
                      </Status>
                      {row.fromAgent && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>Added from a chat</span>
                        </>
                      )}
                    </span>
                  </th>
                  <td data-testid="schedule-timing">{row.timing}</td>
                  <td>
                    <span data-testid="schedule-next" title={row.next.title || undefined}>
                      {nextText}
                    </span>
                  </td>
                  <td>
                    <UsesChips uses={s?.uses} items={items} testId="schedule-uses" />
                  </td>
                  <td>
                    <LastRuns state={histories[row.id]} testId="schedule-runbars" />
                  </td>
                  <td className="is-num">
                    <span data-testid="schedule-cost" data-known={cost.known} title={cost.basis}>
                      {weeklyCell(cost)}
                      <span className="sr-only">
                        {cost.known ? ' a week' : ' weekly cost'}. {cost.basis}
                      </span>
                    </span>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <ContextMenu control={menu} label={(id) => `Actions for ${showHidden(byId.get(id)?.name ?? 'schedule')}`} items={menuItems} testId="schedule-menu" />
    </Card>
  )
}
