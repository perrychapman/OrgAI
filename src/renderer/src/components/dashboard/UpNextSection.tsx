import type { ReactElement } from 'react'
import { useMemo, useRef, useState } from 'react'
import { useAppStore } from '../../store/useAppStore'
import { clockLabel } from '../../lib/dashboard'
import { upNextName, upNextRows } from '../../lib/upNext'
import { Button } from '../ui/Button'
import { saveSchedulesPaused, useSchedules } from '../schedules/useSchedules'
import { focusAfterRemoval, MoreLink } from './AttentionSection'
import { focusLaterUnlessMoved } from '../../lib/laterFocus'
import { listCap } from './dashCaps'
import { DashSection, useDashboard } from './DashboardContext'
import { useNow } from './useDashboardData'

/**
 * Up next (section id `upnext`, app redesign pages/Main.md "Lists"): the next schedule firings, read through the hook the
 * Schedules page uses. A row is the schedule's name, its project and the time in mono ("Tomorrow 07:30"); it opens the
 * schedule on the Schedules page. "Pause all" (the same setting the Schedules page switches) is offered while schedules
 * exist; while they are paused one line says so in place of the rows, with the way back. Not drawn without schedules, or
 * without a firing to show.
 */
export function UpNextSection(): ReactElement | null {
  const { caps, announce } = useDashboard()
  const projects = useAppStore((s) => s.projects)
  const openSchedules = useAppStore((s) => s.openSchedules)
  const sched = useSchedules()
  // Minute-fresh times; the figures are never announced.
  const now = useNow(30_000)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const moreRef = useRef<HTMLButtonElement | null>(null)

  const paused = sched.paused === true
  const total = sched.list?.length ?? 0
  const rows = useMemo(() => (sched.list && !paused ? upNextRows(sched.list, now, projects, clockLabel) : []), [sched.list, paused, now, projects])
  const empty = total === 0 || (!paused && rows.length === 0)
  const cap = listCap(caps, 'schedules')
  const shown = more ? rows : rows.slice(0, cap)
  const hidden = rows.length - cap

  const setPaused = async (v: boolean): Promise<void> => {
    // The button stays focusable while saving (a disabled control drops keyboard focus); a second press waits.
    if (busy) return
    const before = sched.paused === true
    // The pressed button unmounts (Pause all becomes Resume schedules and back): focus moves to its counterpart, and on a
    // failed save back to the original, unless the person has already moved on to something real.
    const counterpart = v ? 'dash-upnext-resume' : 'dash-upnext-pause'
    const original = v ? 'dash-upnext-pause' : 'dash-upnext-resume'
    const focusIfLost = (testId: string, from: string): void => {
      requestAnimationFrame(() => {
        const a = document.activeElement
        if (a && a !== document.body && a !== document.documentElement && a.getAttribute('data-testid') !== from) return
        const target = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
        if (target) target.focus({ preventScroll: true })
        else if (!a || a === document.body) focusAfterRemoval(null)
      })
    }
    sched.setPausedLocal(v)
    focusIfLost(counterpart, original)
    setBusy(true)
    try {
      await saveSchedulesPaused(v)
      announce(v ? 'All schedules paused.' : 'Schedules resumed.')
    } catch {
      sched.setPausedLocal(before)
      focusIfLost(original, counterpart)
      announce(v ? 'Schedules could not be paused. Try again.' : 'Schedules could not be resumed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <DashSection
      id="upnext"
      testId="dash-upnext"
      list
      empty={empty}
      count={paused ? undefined : rows.length}
      action={
        paused ? undefined : (
          <Button variant="ghost" size="sm" testId="dash-upnext-pause" ariaLabel="Pause all schedules" onClick={() => void setPaused(true)}>
            Pause all
          </Button>
        )
      }
    >
      {paused ? (
        <div className="ui-empty hp-paused" data-testid="dash-upnext-paused">
          <p>Schedules are paused. Nothing starts until you resume them.</p>
          <Button variant="secondary" size="sm" testId="dash-upnext-resume" onClick={() => void setPaused(false)}>
            Resume schedules
          </Button>
        </div>
      ) : (
        <>
          <ul className="ui-list hp-rows" data-testid="dash-upnext-list">
            {shown.map((r) => (
              <li key={r.schedule.id} className="hp-li" data-testid="dash-upnext-row" data-id={r.schedule.id} data-soon={r.soon ? '' : undefined}>
                <button type="button" className="ui-row" data-testid="dash-upnext-open" data-row-main="" aria-label={upNextName(r)} title={`${r.schedule.name}. ${r.kind} on ${r.project}`} onClick={() => openSchedules({ scheduleId: r.schedule.id })}>
                  <span className="ui-row-main">
                    <span className="ui-row-title">{r.schedule.name}</span>
                    <span className="ui-row-meta">{r.project}</span>
                  </span>
                  <span className="ui-row-end hp-mono" aria-hidden="true">
                    {r.day} {r.clock}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {hidden > 0 || more ? (
            <MoreLink
              buttonRef={moreRef}
              expanded={more}
              hidden={Math.max(0, hidden)}
              testId="dash-upnext-more"
              onToggle={() => {
                const collapsing = more
                setMore(!more)
                if (collapsing) focusLaterUnlessMoved(() => moreRef.current)
              }}
            />
          ) : null}
        </>
      )}
    </DashSection>
  )
}
