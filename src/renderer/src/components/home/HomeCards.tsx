import type { ReactElement, ReactNode } from 'react'
import { useMemo, useState } from 'react'
import type { Project, TodoItem } from '@shared/types'
import { projectConnection } from '@shared/defaults'
import { waitingItems } from '@shared/view/needsYou'
import { useAppStore } from '../../store/useAppStore'
import { Meter, StatTile, type StatTileProps } from '../charts'
import { Avatar, avatarInitials } from '../ui/Avatar'
import { Button, buttonClass } from '../ui/Button'
import { cardClass } from '../ui/Card'
import { useConfirm } from '../ui/ConfirmDialog'
import { HomeCard, arriveProps } from '../dashboard/DashboardContext'
import { PAGE_HEADING } from '../dashboard/AttentionSection'
import { focusAfterDone, setTodoDone } from '../dashboard/TodosSection'
import { elapsedShort } from '../dashboard/RightNowBand'
import { startSessionFromTodo } from '../../lib/todoStart'
import { cleanIpcError } from '../../lib/ipcError'
import { displayRunName } from '../../lib/orgChange'
import { planCurrentText, planProgress } from '../../lib/dashboardBand'
import { homeTodos, isRunningNow, runningLine, runningNow, safeSquareColor, teamSummary, type RunningNowIn } from '../../lib/projectHome'
import { roleChipLabel } from '../../lib/roleModels'
import type { SectionSpan } from '../../lib/dashboardLayout'

/** The idle line of Running now (Project.md section 3: a neutral line; runs can go in parallel). */
export const RUNNING_IDLE = 'Nothing is running. Start a run above.'

/** After a row opened a run: the page heading unless focus already moved somewhere real (the live composer). */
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

/**
 * Running now (Project.md "Running now"): every open work run of this project, one row each (title; what it is doing,
 * and who is waiting on you; the plan as a stepped meter; how long it has been open). A row opens the run; "Open Live"
 * opens the Live tab. One neutral line when nothing runs.
 */
export function RunningNowCard({ project, span, arrive, now, kind }: { project: Project; span: SectionSpan; arrive?: number; now: number; kind: 'code' | 'engagement' }): ReactElement {
  const runs = useAppStore((s) => s.runs)
  const setView = useAppStore((s) => s.setView)
  const focusRun = useAppStore((s) => s.focusRun)
  const rows = useMemo(
    () =>
      Object.values(runs)
        .filter((r) => r.summary.projectId === project.id && r.summary.kind === 'work')
        .map((r): RunningNowIn => ({ summary: r.summary, agents: r.agents, plan: r.plan, decisions: waitingItems(r, kind).length }))
        .filter(isRunningNow)
        .sort((a, b) => b.summary.startedAt - a.summary.startedAt),
    [runs, project.id, kind]
  )
  return (
    <HomeCard
      title="Running now"
      headingId="home-h-running"
      testId="home-running"
      list
      span={span}
      arrive={arrive}
      count={rows.length}
      action={
        <Button variant="link" size="sm" testId="home-open-live" onClick={() => setView('run')}>
          Open Live
        </Button>
      }
    >
      {rows.length === 0 ? (
        <p className="ui-empty" data-testid="home-running-empty">
          {RUNNING_IDLE}
        </p>
      ) : (
        <ul className="ui-list hp-rows">
          {rows.map((r) => {
            const one = runningNow([r])
            const line = one ? runningLine(one) : { parts: [], waitingText: '', cost: '' }
            const meta = [...line.parts, line.waitingText].filter(Boolean).join(' · ')
            const plan = planProgress(r.plan)
            const title = displayRunName(r.summary)
            return (
              <li key={r.summary.id} className="hp-li">
                <button type="button" className="ui-row hp-run-row" data-testid="home-running-open" data-run={r.summary.id} title={one?.summary || undefined} onClick={() => void focusRun(project.id, r.summary.id).then(settleFocus)}>
                  <span className="ui-row-main">
                    <span className="ui-row-title">{title}</span>
                    {meta && (
                      <span className="ui-row-meta" data-testid="home-running-line" title={meta}>
                        {meta}
                      </span>
                    )}
                  </span>
                  <span className="ui-row-end">
                    {plan && (
                      <span className="hp-steps">
                        <Meter value={null} steps={{ done: plan.done, total: plan.total }} label={planCurrentText(plan)} draw={false} />
                      </span>
                    )}
                    <span className="hp-mono">{elapsedShort(r.summary.startedAt, now)}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </HomeCard>
  )
}

/**
 * One stat card (Charts.md section 4 anatomy: a card whose body is the kit's StatTile), with the tile's second line and
 * one picture (a meter or an outcome strip) under it, and at most one link. The second line is drawn here, not as the
 * tile's change line, because the kit draws a change line only for a known figure and these lines (a limit share, "N runs
 * have no known price") matter most when the figure is a lower bound or unknown.
 */
export function StatCard({
  testId,
  span = 3,
  arrive,
  tile,
  line,
  picture,
  link
}: {
  testId: string
  span?: 3 | 6 | 12
  arrive?: number
  tile: Omit<StatTileProps, 'arriving' | 'still' | 'drawSeq'> & { arriving: boolean; still: boolean }
  line?: ReactNode
  picture?: ReactNode
  link?: ReactNode
}): ReactElement {
  const a = arriveProps(arrive !== undefined, arrive ?? 0)
  return (
    <div className={[span === 12 ? '' : `c${span}`, a.className].filter(Boolean).join(' ') || undefined} style={a.style} data-testid={testId}>
      <div className={cardClass(undefined, 'hp-stat')}>
        <div className="ui-card-b">
          <StatTile {...tile} drawSeq={0} />
          {line && <span className="hp-stat-line">{line}</span>}
          {picture && <div className="hp-stat-pic">{picture}</div>}
          {link && <div className="hp-stat-link">{link}</div>}
        </div>
      </div>
    </div>
  )
}

/**
 * Team (Project.md "Team", Engagement.md "Team"): one row per role, the role's mark, its name and its model (the root
 * also says how the team asks for permission), with its group when it has one. "Edit" / "Open" opens the Team tab.
 */
export function TeamCard({ project, span, arrive, linkLabel, linkTestId, testId, permissionNote }: { project: Project; span: SectionSpan | 8; arrive?: number; linkLabel: string; linkTestId: string; testId: string; permissionNote?: string }): ReactElement {
  const setView = useAppStore((s) => s.setView)
  const catalog = useAppStore((s) => s.models[projectConnection(project)])
  const groups = useMemo(() => teamSummary(project.roles).groups, [project.roles])
  const groupOf = (id: string): string | undefined => {
    const byId = new Map(project.roles.map((r) => [r.id, r]))
    // A role's group is the one it leads, else the nearest ancestor that leads one (teamSummary: a lead heads its subtree).
    let at = byId.get(id)
    const seen = new Set<string>()
    while (at && !seen.has(at.id)) {
      seen.add(at.id)
      const g = groups.find((x) => x.id === at!.id)
      if (g) return g.name === at.name && at.id === id ? undefined : g.name
      at = at.reportsTo ? byId.get(at.reportsTo) : undefined
    }
    return undefined
  }
  const roles = project.roles.slice(0, 8)
  return (
    <HomeCard
      title="Team"
      headingId={`home-h-${testId}`}
      testId={testId}
      list
      span={span as SectionSpan}
      arrive={arrive}
      count={project.roles.length}
      action={
        <Button variant="link" size="sm" testId={linkTestId} onClick={() => setView('team')}>
          {linkLabel}
        </Button>
      }
    >
      <ul className="ui-list hp-rows" aria-label="Roles">
        {roles.map((r) => {
          const model = roleChipLabel(r, undefined, undefined, catalog)
          const group = groupOf(r.id)
          const meta = [model, r.reportsTo === null ? permissionNote : '', group].filter(Boolean).join(' · ')
          return (
            <li key={r.id} className="ui-row hp-li-row" data-testid="home-team-role">
              <span className="ui-row-lead">
                {/* A role colour is team-file data: only a hex colour reaches the style (safeSquareColor). */}
                <Avatar initials={avatarInitials(r.name)} hue={safeSquareColor(r.color)} />
              </span>
              <span className="ui-row-main">
                <span className="ui-row-title">{r.name}</span>
                {meta && <span className="ui-row-meta">{meta}</span>}
              </span>
            </li>
          )
        })}
      </ul>
      {project.roles.length > roles.length && (
        <p className="ui-card-f hp-muted">
          {project.roles.length - roles.length} more on the Team tab
        </p>
      )}
    </HomeCard>
  )
}

/**
 * To-dos (Project.md "To-dos"): the project's open to-dos (the team's first, then newest), each a Done checkbox, the
 * title, who added it and Start. Start opens New run with the to-do's text and asks before replacing unsent text; it
 * never starts a run by itself. "All to-dos" opens the To-dos tab.
 */
export function TodosCard({ items, span, arrive, onAnnounce }: { items: readonly TodoItem[]; span: SectionSpan; arrive?: number; onAnnounce?: (text: string) => void }): ReactElement | null {
  const setView = useAppStore((s) => s.setView)
  const { confirm, dialog } = useConfirm()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const todo = homeTodos(items)
  if (todo.open === 0) return null
  const run = async (item: TodoItem): Promise<void> => {
    setError(null)
    try {
      await startSessionFromTodo(item, confirm)
    } catch (e) {
      setError(cleanIpcError(e, 'The session could not be prepared.'))
    }
  }
  const done = async (item: TodoItem, index: number): Promise<void> => {
    if (saving) return
    setSaving(item.id)
    setError(null)
    try {
      await setTodoDone(item, true)
      onAnnounce?.(`Done: ${item.title.slice(0, 80)}.`)
      focusAfterDone('[data-testid=home-todos]', 'home-todo-done', index, 'home-h-todos')
    } catch (e) {
      setError(cleanIpcError(e, 'The to-do could not be saved.'))
    } finally {
      setSaving(null)
    }
  }
  return (
    <HomeCard
      title="To-dos"
      headingId="home-h-todos"
      testId="home-todos"
      list
      span={span}
      arrive={arrive}
      count={todo.open}
      countTestId="home-todos-count"
      action={
        <Button variant="link" size="sm" testId="home-todos-open" onClick={() => setView('todos')}>
          All to-dos
        </Button>
      }
    >
      <ul className="ui-list hp-rows" aria-label="Open to-dos">
        {todo.rows.map((r, i) => (
          <li key={r.id} className="ui-row hp-li-row" data-testid="home-todo">
            {/* aria-disabled while saving, not disabled: the focused box keeps focus until its row goes. */}
            <input type="checkbox" className="hp-check" checked={false} aria-disabled={saving === r.id || undefined} aria-label={`Done: ${r.title}`} data-testid="home-todo-done" onChange={() => void done(r.item, i)} />
            <span className="ui-row-main">
              <span className="ui-row-title" title={r.title}>
                {r.title}
              </span>
              <span className="ui-row-meta">{r.fromTeam ? 'Added by the team' : 'Added by you'}</span>
            </span>
            <span className="ui-row-end">
              <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => void run(r.item)} aria-label={`Start: ${r.title}`} data-testid="home-todo-run">
                Start
              </button>
            </span>
          </li>
        ))}
      </ul>
      {error && (
        <p className="hp-row-error" role="alert">
          {error}
        </p>
      )}
      {dialog}
    </HomeCard>
  )
}
