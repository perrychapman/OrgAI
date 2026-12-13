import type { ReactElement } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { BookOpen, Check, Plug, SquareTerminal } from 'lucide-react'
import type { ScheduleTarget, ScheduleUse } from '@shared/types'
import { SCHEDULE_USES_MAX } from '@shared/types'
import { useAppStore } from '../../store/useAppStore'
import { APP_SETTINGS_SECTIONS, requestAppSettingsSection } from '../../lib/settingsTarget'
import { showHidden } from '../../lib/hiddenChars'
import { LIBRARY_GROUPS, USES_LEFT_OUT_NOTE, filterLibrary, groupCounts, hasUse, inTargetProject, inUseText, toggleUse, type LibraryGroup, type LibraryItem } from '../../lib/scheduleLibrary'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { SearchField } from '../ui/SearchField'
import { Status } from '../ui/Status'

const GROUP_ICON = { services: Plug, tools: SquareTerminal, skills: BookOpen } as const

/**
 * "Add from your library" (pages/Schedules.md "Library pop-up"): services, own tools and skills as toggle tiles. It only
 * names items for `Schedule.uses`; it never links, installs, grants or enables anything (the footer note says so, and
 * that an item the project does not give to the run's team is left out when it runs). Choosing applies at once. Library
 * names and descriptions are imported text: plain text only. Native modal dialog: focus moves in, is trapped, Escape and
 * Done close it and return focus to the opener.
 */
export default function LibraryDialog({
  open,
  onClose,
  scheduleName,
  target,
  projectName,
  items,
  failed,
  uses,
  onChange,
  canManage = true
}: {
  open: boolean
  onClose: () => void
  scheduleName: string
  target: ScheduleTarget
  projectName?: string
  items: LibraryItem[] | null
  failed: boolean
  uses: readonly ScheduleUse[]
  onChange: (next: ScheduleUse[]) => void
  /** False inside the editor: going to Settings would close the editor and lose the form. */
  canManage?: boolean
}): ReactElement {
  const [group, setGroup] = useState<LibraryGroup | 'all'>('all')
  const [query, setQuery] = useState('')
  const [connectedOnly, setConnectedOnly] = useState(false)
  useEffect(() => {
    if (!open) return
    setGroup('all')
    setQuery('')
    setConnectedOnly(false)
  }, [open])

  const all = useMemo(() => items ?? [], [items])
  const counts = groupCounts(all)
  const shown = filterLibrary(all, { group, query, connectedOnly })
  const full = uses.length >= SCHEDULE_USES_MAX
  const manage = (): void => {
    onClose()
    requestAppSettingsSection(group === 'skills' ? APP_SETTINGS_SECTIONS.skillLibrary : APP_SETTINGS_SECTIONS.mcpLibrary)
    useAppStore.getState().setView('appSettings')
    window.dispatchEvent(new Event('orgai:settings-section'))
  }

  const navItem = (id: LibraryGroup | 'all', label: string, n: number): ReactElement => (
    <button key={id} type="button" className={`sched-lib-nav-item${group === id ? ' is-active' : ''}`} aria-current={group === id ? 'true' : undefined} onClick={() => setGroup(id)} data-testid="schedule-library-group" data-group={id}>
      <span>{label}</span>
      <span className="ui-count" aria-hidden="true">
        {n}
      </span>
      <span className="sr-only">, {n}</span>
    </button>
  )

  const tile = (item: LibraryItem): ReactElement => {
    const added = hasUse(uses, item.use)
    const inProject = inTargetProject(item, target)
    const status = item.connected === null ? 'Skill' : item.group === 'tools' ? (item.connected ? 'Ready' : 'Needs setup') : item.connected ? 'Connected' : 'Not connected'
    const blocked = !added && full
    return (
      <button
        key={item.key}
        type="button"
        className={`ui-tile sched-lib-tile${added ? ' is-selected' : ''}`}
        aria-pressed={added}
        aria-disabled={blocked || undefined}
        title={blocked ? `A schedule can use at most ${SCHEDULE_USES_MAX} skills and tools.` : undefined}
        onClick={() => {
          if (blocked) return
          onChange(toggleUse(uses, item.use))
        }}
        data-testid="schedule-library-tile"
        data-kind={item.use.kind}
        data-id={item.use.libraryId}
      >
        <span className="sched-lib-tile-top">
          <span className="ui-ico">
            <Icon icon={GROUP_ICON[item.group]} size="sm" />
          </span>
          <span className="sched-lib-tile-text">
            <span className="sched-lib-tile-name">{showHidden(item.name)}</span>
            {item.meta && <span className="sched-lib-tile-meta">{showHidden(item.meta)}</span>}
          </span>
        </span>
        {inProject === false && (
          <span className="sched-lib-tile-note" data-testid="schedule-library-not-in-project">
            Not in {projectName ? showHidden(projectName) : 'this project'}: left out when it runs
          </span>
        )}
        <span className="sched-lib-tile-foot">
          <Status state={item.connected ? 'done' : 'idle'}>{status}</Status>
          <span className={`sched-lib-add${added ? ' is-added' : ''}`} aria-hidden="true">
            {added ? (
              <>
                Added <Icon icon={Check} size="xs" />
              </>
            ) : (
              'Add'
            )}
          </span>
        </span>
      </button>
    )
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add from your library"
      description={`for “${showHidden(scheduleName.trim() || 'this schedule')}”`}
      size="modal"
      navLabel="Kinds"
      testId="schedule-library"
      nav={
        <div className="sched-lib-nav">
          {navItem('all', 'Everything', counts.all)}
          {LIBRARY_GROUPS.map((g) => navItem(g.id, g.label, counts[g.id]))}
          <span className="sched-lib-nav-gap" />
          {canManage ? (
            <Button variant="link" size="sm" onClick={manage} testId="schedule-library-manage">
              Manage library
            </Button>
          ) : (
            <span className="sched-lib-note">Manage your library in Settings › Tools and services and Settings › Skills.</span>
          )}
        </div>
      }
      footer={
        <>
          <span className="sched-lib-count" data-testid="schedule-library-count">
            {inUseText(uses.length)}
          </span>
          <Button variant="primary" onClick={onClose} testId="schedule-library-done">
            Done
          </Button>
        </>
      }
    >
      <div className="sched-lib" data-testid="schedule-library-body">
        <div className="ui-line sched-lib-tools">
          <SearchField value={query} onChange={setQuery} label="Search services, tools and skills" placeholder="Search services, tools and skills" testId="schedule-library-search" />
          <Chip selected={connectedOnly} onClick={() => setConnectedOnly((v) => !v)} data-testid="schedule-library-connected">
            Connected only
          </Chip>
        </div>
        <p className="sched-lib-note" data-testid="schedule-library-note">
          {USES_LEFT_OUT_NOTE}
        </p>
        {failed && (
          <p className="field-error" data-testid="schedule-library-error">
            Your library could not be read. Try again in a moment.
          </p>
        )}
        {full && <p className="sched-lib-note">A schedule can use at most {SCHEDULE_USES_MAX} skills and tools. Remove one to add another.</p>}
        {!items ? (
          <p className="muted">Loading your library…</p>
        ) : all.length === 0 ? (
          <p className="muted" data-testid="schedule-library-empty">
            Your library is empty. Add services in Settings › Tools and services, and skills in Settings › Skills.
          </p>
        ) : shown.length === 0 ? (
          <p className="muted">Nothing matches.</p>
        ) : (
          LIBRARY_GROUPS.filter((g) => shown.some((i) => i.group === g.id)).map((g) => (
            <section key={g.id} className="sched-lib-group" aria-labelledby={`sched-lib-${g.id}`}>
              <h3 id={`sched-lib-${g.id}`} className="ui-sect-h">
                {g.label}
              </h3>
              <div className="ui-auto sched-lib-grid">{shown.filter((i) => i.group === g.id).map(tile)}</div>
            </section>
          ))
        )}
      </div>
    </Dialog>
  )
}
