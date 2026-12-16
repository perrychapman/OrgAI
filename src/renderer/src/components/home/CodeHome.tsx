import type { ReactElement } from 'react'
import { useMemo } from 'react'
import type { Project } from '@shared/types'
import { costFigure, costFrameText } from '@shared/view/costFormat'
import { useAppStore } from '../../store/useAppStore'
import { Button } from '../ui/Button'
import { Grid } from '../ui/Page'
import { PageContext } from '../ui/PageContext'
import { Meter, OutcomeStrip } from '../charts'
import { useSchedules } from '../schedules/useSchedules'
import { HomeCard } from '../dashboard/DashboardContext'
import { NeedsYouCard } from '../dashboard/AttentionColumn'
import { useDashCaps } from '../dashboard/dashCaps'
import { useNow } from '../dashboard/useDashboardData'
import { useLiveKey, useProjectGit, useProjectHistory, useProjectSpend, useProjectTodos, useScheduleOutcomes } from './useHomeData'
import { HomeAskBox } from './HomeAskBox'
import { RunningNowCard, StatCard, TeamCard, TodosCard } from './HomeCards'
import { openNewRunWith } from './startRun'
import { capMoney, countDelta, healthFigure, monthCostInput, monthSpendLine, repoSentence, runsThisMonth, todoFigures, type SentencePart } from './homeModel'
import { QUICK_STARTS, permissionWords, projectSchedules } from '../../lib/projectHome'
import { gitAttention, mergedRows } from '../../lib/projectHomeGit'
import { relativeTime } from '../../lib/runChains'
import { runOutcomeOfEntry, scheduleMeta } from './scheduleRows'
import { useHomeArrival, useHomeAnnouncer, useProjectDecisionCount } from './useHomeArrival'

/** The context row sentence: bold branch, warning words for what needs attention (the words say it, never colour alone). */
export function Sentence({ parts, testId }: { parts: SentencePart[]; testId: string }): ReactElement {
  return (
    <span data-testid={testId}>
      {parts.map((p, i) => {
        const sep = i > 0 && !parts[i - 1]!.text.endsWith(' ') && !p.text.startsWith(' ') ? ' · ' : ''
        return (
          <span key={i}>
            {sep}
            {p.strong ? <b>{p.text}</b> : p.warn ? <span className="hp-warn">{p.text}</span> : p.text}
          </span>
        )
      })}
    </span>
  )
}

/**
 * Project home, code project (app redesign pages/Project.md): the context row (the repository in one sentence, Open
 * folder), the ask box that starts a run at once with the project's defaults (HomeAskBox, section 5.1), Needs you and
 * Running now, four stat tiles (Spend this month, Runs this month, Open to-dos, Health), Merged lately and Team, To-dos and
 * Scheduled. A card with nothing to say is not drawn. Commit subjects, branch names and run titles are plain text.
 */
export default function CodeHome({ project }: { project: Project }): ReactElement {
  const setView = useAppStore((s) => s.setView)
  const setProjectSettingsPane = useAppStore((s) => s.setProjectSettingsPane)
  const openSchedules = useAppStore((s) => s.openSchedules)
  const now = useNow()
  const caps = useDashCaps()
  const liveKey = useLiveKey(project.id)
  const gitState = useProjectGit(project.id, liveKey)
  const git = gitState.kind === 'ready' ? gitState.git : null
  const spend = useProjectSpend(project.id, liveKey)
  const todos = useProjectTodos(project.id)
  const schedules = useSchedules()
  const history = useProjectHistory(project.id)
  const { arriving, still } = useHomeArrival('project', project.id, history)
  const { say, live } = useHomeAnnouncer()
  const decisionsHere = useProjectDecisionCount(project.id) > 0

  const sentence = repoSentence(git, now, relativeTime, gitAttention(git, now).staleBranches)
  const merged = mergedRows(git, now)
  const month = useMemo(() => runsThisMonth(history, now), [history, now])
  const health = useMemo(() => healthFigure(history), [history])
  const todo = todos ? todoFigures(todos, now) : null
  const mySchedules = useMemo(() => projectSchedules(schedules.list, project.id), [schedules.list, project.id])
  const runCount = history.filter((h) => (h.kind ?? 'work') === 'work').length
  const a = (i: number): number | undefined => (arriving ? i : undefined)

  const openFolder = (): void => {
    window.orgai.app
      .openPath(project.path)
      .then((err) => {
        if (err) say(err)
      })
      .catch(() => say('OrgAI could not open the folder.'))
  }

  const spendFigure = spend ? costFigure(monthCostInput(spend.month)) : null
  const spendLine = spend ? monthSpendLine(spend) : null

  return (
    // data-paste-scope: an image pasted anywhere on Home (focus on a card's button, or nowhere) joins the box's draft.
    <div className="hp-scroll" data-testid="project-home" data-kind="code" data-paste-scope="">
      {live}
      <div className="ui-page hp-page" data-motion-paused={still ? '' : undefined}>
        <PageContext
          testId="home-context"
          summary={
            gitState.kind === 'none' ? (
              <span data-testid="home-git-none">No git information for this folder.</span>
            ) : gitState.kind === 'failed' ? (
              <span className="hp-warn" data-testid="home-git-failed">
                Git information could not be read.
              </span>
            ) : sentence.length > 0 ? (
              <Sentence parts={sentence} testId="home-repo" />
            ) : null
          }
          actions={
            <Button variant="secondary" testId="home-open-folder" onClick={openFolder} title={project.path}>
              Open folder
            </Button>
          }
        />
        <Grid testId="home-tiles-region">
          <div className={arriving ? 'motion-arrive-band' : undefined}>
            <HomeAskBox
              project={project}
              spend={spend}
              modeLabel="New run"
              placeholder="What should the team build or fix?"
              testId="home-new-run"
              fieldTestId="home-new-run-text"
              startTestId="home-start-run"
              configureTestId="home-configure-run"
              after={
                <span className="ui-line hp-quick" role="group" aria-label="Ways to start">
                  {/* Quick starts fill the box through New run (as today); they never start a run. */}
                  {QUICK_STARTS.filter((q) => runCount > 0 || q !== 'Review my last change').map((q) => (
                    <button key={q} type="button" className="ui-chip" onClick={() => openNewRunWith(project.id, q)} data-testid="home-quick">
                      {q}
                    </button>
                  ))}
                </span>
              }
            />
          </div>
          <NeedsYouCard cap={caps.needs} onAnnounce={say} projectId={project.id} span={6} arrive={a(1)} fallbackFocus={() => document.getElementById('home-h-running')} />
          <RunningNowCard project={project} span={decisionsHere ? 6 : 12} arrive={a(1)} now={now} kind="code" />

          {spend === null && (
            <HomeCard title="Spend this month" headingId="home-h-spend" testId="home-spend-section-failed" span={3} arrive={a(2)}>
              <p className="hp-stat-line" role="status" data-testid="home-spend-failed">
                This month's spend could not be read.
              </p>
            </HomeCard>
          )}
          {spend && spendFigure && spendLine && (
            <StatCard
              testId="home-spend"
              arrive={a(2)}
              tile={{
                label: 'Spend this month',
                value: spend.month.runs > 0 ? spendFigure.text : 'Nothing spent',
                valueNumber: spend.month.runs > 0 ? spendFigure.value : null,
                format: (n) => costFrameText(n, { lowerBound: spendFigure.lowerBound }),
                state: spend.month.runs === 0 ? 'known' : spendFigure.kind === 'unknown' ? 'unknown' : spendFigure.lowerBound ? 'lower-bound' : 'known',
                title: spendFigure.title,
                arriving,
                still,
                testId: 'home-spend-figure'
              }}
              line={<span data-testid="home-spend-line">{spendLine.line}</span>}
              picture={spendLine.meter !== null ? <Meter value={spendLine.meter} label={`${spendLine.line}${spend.maxMonthlyUsd ? `, limit ${capMoney(spend.maxMonthlyUsd)}` : ''}`} draw={arriving && !still} /> : undefined}
              link={
                <Button
                  variant="link"
                  size="sm"
                  testId="home-spend-limits"
                  onClick={() => {
                    setProjectSettingsPane(project.id, 'limits')
                    setView('settings')
                  }}
                >
                  Limits
                </Button>
              }
            />
          )}
          {runCount > 0 && (
            <StatCard
              testId="home-runs-month"
              arrive={a(2)}
              tile={{
                label: 'Runs this month',
                value: String(month.count),
                valueNumber: month.count,
                format: (n) => String(Math.round(n)),
                delta: countDelta(month.count, month.previous, 'last month'),
                sparkline: month.points.length >= 2 ? { points: month.points, draw: arriving && !still } : null,
                arriving,
                still
              }}
            />
          )}
          {todo && todo.open + todo.doneThisWeek > 0 && (
            <StatCard
              testId="home-todos-figure"
              arrive={a(2)}
              tile={{ label: 'Open to-dos', value: String(todo.open), valueNumber: todo.open, format: (n) => String(Math.round(n)), arriving, still }}
              line={`${todo.doneThisWeek} done this week`}
              picture={todo.share !== null ? <Meter value={todo.share} level="" label={`${todo.doneThisWeek} of ${todo.open + todo.doneThisWeek} to-dos done this week`} draw={arriving && !still} /> : undefined}
            />
          )}
          {health && (
            <StatCard
              testId="home-health"
              arrive={a(2)}
              tile={{ label: 'Health', value: health.value, arriving, still }}
              line={health.line}
              picture={<OutcomeStrip marks={health.marks} label={`${health.line}: ${health.marks.map((m) => (m === 'done' ? 'finished' : m)).join(', ')}, oldest first`} testId="home-health-marks" />}
            />
          )}

          {merged.length > 0 && (
            <HomeCard
              title="Merged lately"
              headingId="home-h-merged"
              testId="home-merged"
              list
              span={8}
              arrive={a(3)}
              action={
                <Button variant="link" size="sm" testId="home-all-runs" onClick={() => setView('history')}>
                  All runs
                </Button>
              }
            >
              <ul className="ui-list hp-rows" aria-label="Recent commits">
                {merged.map((m) => (
                  <li key={m.key} className="hp-li">
                    <button type="button" className="ui-row" data-testid="home-merged-row" onClick={() => setView('history')}>
                      <span className="ui-row-main">
                        {/* Untrusted repository text: plain text, one line, ellipsis (normalised by projectHomeGit). */}
                        <span className="ui-row-title" title={m.subject}>
                          {m.subject}
                        </span>
                        <span className="ui-row-meta">{[m.sha ? m.sha.slice(0, 7) : '', m.when].filter(Boolean).join(' · ')}</span>
                      </span>
                      {(m.added !== undefined || m.removed !== undefined) && (
                        <span className="ui-row-end hp-mono">
                          {m.added !== undefined && `+${m.added}`}
                          {m.added !== undefined && m.removed !== undefined && ' '}
                          {m.removed !== undefined && `−${m.removed}`}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </HomeCard>
          )}
          <TeamCard project={project} span={merged.length > 0 ? 4 : 12} arrive={a(3)} linkLabel="Edit" linkTestId="home-team-edit" testId="home-team" permissionNote={permissionWords(project.permissionMode)} />

          {todos && <TodosCard onAnnounce={say} items={todos} span={mySchedules.length > 0 ? 6 : 12} arrive={a(4)} />}
          {mySchedules.length > 0 && (
            <HomeCard
              title="Scheduled"
              headingId="home-h-schedules"
              testId="home-schedules"
              list
              span={todos && todos.some((t) => t.status === 'open') ? 6 : 12}
              arrive={a(4)}
              count={mySchedules.length}
              action={
                <Button variant="link" size="sm" testId="home-schedules-open" onClick={() => openSchedules()}>
                  Schedules
                </Button>
              }
            >
              <ul className="ui-list hp-rows" aria-label="Schedules">
                {mySchedules.map((s) => (
                  <ScheduleRow key={s.id} id={s.id} name={s.name} meta={scheduleMeta(s, schedules.list)} refreshKey={liveKey} onOpen={() => openSchedules({ scheduleId: s.id })} />
                ))}
              </ul>
            </HomeCard>
          )}
        </Grid>
      </div>
    </div>
  )
}

/** One schedule: its name, when it runs and what happened last, and the outcomes of its last 5 runs (read through the peek channel, so Home never clears the Schedules unread count). */
function ScheduleRow({ id, name, meta, refreshKey, onOpen }: { id: string; name: string; meta: string; refreshKey: string; onOpen: () => void }): ReactElement {
  const entries = useScheduleOutcomes(id, refreshKey)
  const marks = (entries ?? []).slice(0, 5).map(runOutcomeOfEntry).reverse()
  return (
    <li className="hp-li">
      <button type="button" className="ui-row" data-testid="home-schedule-row" onClick={onOpen}>
        <span className="ui-row-main">
          <span className="ui-row-title">{name}</span>
          {meta && <span className="ui-row-meta">{meta}</span>}
        </span>
        {marks.length > 0 && (
          <span className="ui-row-end">
            <OutcomeStrip marks={marks} label={`Last ${marks.length} ${marks.length === 1 ? 'run' : 'runs'}: ${marks.map((m) => (m === 'done' ? 'finished' : m)).join(', ')}, oldest first`} testId="home-nightly" />
          </span>
        )}
      </button>
    </li>
  )
}
