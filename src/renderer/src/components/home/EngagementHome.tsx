import type { ReactElement } from 'react'
import { useEffect, useMemo, useState } from 'react'
import type { Project } from '@shared/types'
import { formatDate } from '@shared/view/dates'
import { costFigure, costFrameText } from '@shared/view/costFormat'
import { runCostInput, sumCosts } from '@shared/view/cost'
import { itemCreatedAt, itemRetired } from '@shared/view/knowledge'
import { waitingItems } from '@shared/view/needsYou'
import { useAppStore } from '../../store/useAppStore'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { Grid } from '../ui/Page'
import { PageContext } from '../ui/PageContext'
import { OutcomeStrip, type OutcomeStripProps } from '../charts'
import { HomeCard } from '../dashboard/DashboardContext'
import { NeedsYouCard } from '../dashboard/AttentionColumn'
import { useDashCaps } from '../dashboard/dashCaps'
import { useNow } from '../dashboard/useDashboardData'
import { openProjectSettings } from '../../lib/openProjectSettings'
import { PROJECT_SETTINGS_SECTIONS } from '../../lib/settingsTarget'
import { relativeTime } from '../../lib/runChains'
import { permissionWords } from '../../lib/projectHome'
import { connectionRows, folderRows, knowledgeHome, latestFiles, purposeOf, recentRuns, type RecentRunIn, type RecentTone } from '../../lib/projectHomeEngagement'
import { useEngagementData, useProjectHistory, useProjectMcp, useProjectSpend, useLiveKey } from './useHomeData'
import { HomeAskBox } from './HomeAskBox'
import { StatCard, TeamCard } from './HomeCards'
import { Sentence } from './CodeHome'
import { capMoney, cumulativePoints, engagementSentence, outcomeCounts, runOutcome } from './homeModel'
import { useHomeArrival, useHomeAnnouncer, useProjectDecisionCount } from './useHomeArrival'
import { Status, type StatusState } from '../ui/Status'

type Mode = 'team' | 'ask'

const TONE_STATE: Record<RecentTone, StatusState> = { working: 'working', waiting: 'needs', ok: 'done', bad: 'failed', muted: 'stopped' }

/**
 * Project home, engagement (app redesign pages/Engagement.md): the same order and parts as the code home. The context
 * row says who it is for, when it started and the last activity, with Edit description; the ask box starts a run at once
 * with the engagement's defaults (HomeAskBox, Project.md section 5.1), in Whole team or One assistant mode; then what this
 * engagement is for (its folders and connections as chips) beside Needs you, four figures, recent work and what the team
 * knows, the team and the latest files. With no runs and no files the first steps take the place of the work cards.
 * Descriptions, knowledge titles, file names, run titles and client names are the user's or agents' text: plain text.
 */
export default function EngagementHome({ project }: { project: Project }): ReactElement {
  const now = useNow()
  const caps = useDashCaps()
  const setView = useAppStore((s) => s.setView)
  const focusRun = useAppStore((s) => s.focusRun)
  const openOutputItem = useAppStore((s) => s.openOutputItem)
  const openProjectMcp = useAppStore((s) => s.openProjectMcp)
  const loadOutputs = useAppStore((s) => s.loadOutputs)
  const outputs = useAppStore((s) => s.outputsByProject[project.id])
  const runs = useAppStore((s) => s.runs)
  const liveKey = useLiveKey(project.id)
  const spend = useProjectSpend(project.id, liveKey)
  const history = useProjectHistory(project.id)
  // The saved history is in (until then, or if it never loads, figures are a dash and never read as zero or nothing spent).
  const historyReady = useAppStore((s) => s.historyByProject[project.id] !== undefined)
  const { document, items } = useEngagementData(project.id)
  const mcp = useProjectMcp(project)
  const { arriving, still } = useHomeArrival('engagement', project.id, history)
  const { say, live } = useHomeAnnouncer()
  const decisions = useProjectDecisionCount(project.id)
  // One-shot for this page (Start run and Configure run); never written to New run's sticky Team / Ask choice.
  const [mode, setMode] = useState<Mode>('team')
  const a = (i: number): number | undefined => (arriving ? i : undefined)

  useEffect(() => {
    void loadOutputs(project.id)
  }, [project.id, loadOutputs])

  const mine = useMemo(() => Object.values(runs).filter((r) => r.summary.projectId === project.id), [runs, project.id])
  const recent = useMemo(() => {
    const live = new Map(mine.map((r) => [r.summary.id, r]))
    const inputs: RecentRunIn[] = history.map((h) => {
      const r = live.get(h.id)
      return { summary: r?.summary ?? h, agents: r?.agents, plan: r?.plan, decisions: r ? waitingItems(r, 'engagement').length : 0 }
    })
    return recentRuns(inputs, now)
  }, [history, mine, now])

  const purpose = purposeOf(document)
  const files = latestFiles(outputs ?? [], now)
  const knowledge = items ? knowledgeHome(items, now) : null
  const connections = connectionRows(mcp ?? undefined)
  const folders = folderRows(project)
  const work = history.filter((h) => (h.kind ?? 'work') === 'work')
  const spent = costFigure(sumCosts(work.map((r) => runCostInput(r))))
  const runMarks = work.slice(0, 10).map(runOutcome).reverse()
  const created = Date.parse(project.createdAt)
  const activity = [...history.map((r) => r.endedAt ?? r.startedAt), ...(outputs ?? []).map((o) => o.updatedAt ?? o.createdAt)].filter((t) => Number.isFinite(t) && t > 0)
  const sentence = engagementSentence({
    client: project.client,
    startedText: Number.isFinite(created) ? formatDate(created) : undefined,
    lastActivityText: activity.length > 0 ? relativeTime(Math.max(...activity), now) : undefined
  })
  const knowledgeDates = useMemo(() => (items ?? []).filter((i) => !itemRetired(i)).map(itemCreatedAt), [items])
  const editDescription = (): void => openProjectSettings(project.id, PROJECT_SETTINGS_SECTIONS.engagementPlan)
  // First use: nothing running, nothing finished, no files. The first steps then take the work cards' place.
  const firstUse = historyReady && decisions === 0 && recent.length === 0 && files.length === 0
  const focusStart = (): void => globalThis.document.querySelector<HTMLTextAreaElement>('[data-testid=eng-start-text]')?.focus()

  const outcomeLabel = (marks: OutcomeStripProps['marks']): string => `${outcomeCounts(marks)}, oldest first`

  return (
    // data-paste-scope: an image pasted anywhere on Home (focus on a card's button, or nowhere) joins the box's draft.
    <div className="hp-scroll" data-testid="engagement-home" data-kind="engagement" data-paste-scope="">
      {live}
      <div className="ui-page hp-page" data-motion-paused={still ? '' : undefined}>
        <PageContext
          testId="eng-context"
          summary={sentence.length > 0 ? <Sentence parts={sentence} testId="eng-facts" /> : null}
          actions={
            <Button variant="secondary" testId="eng-edit-description" onClick={editDescription}>
              {purpose ? 'Edit description' : 'Add a description'}
            </Button>
          }
        />
        <Grid testId="home-tiles-region">
          <div className={arriving ? 'motion-arrive-band' : undefined}>
            <HomeAskBox
              project={project}
              spend={spend}
              ask={mode === 'ask'}
              modeLabel={mode === 'team' ? 'New run' : 'Ask one assistant'}
              modeSwitch={
                <span role="group" aria-label="Who does it" className="seg hp-mode">
                  {(
                    [
                      ['team', 'Whole team'],
                      ['ask', 'One assistant']
                    ] as const
                  ).map(([m, label]) => (
                    <button key={m} type="button" aria-pressed={mode === m} className={`seg-item${mode === m ? ' on' : ''}`} onClick={() => setMode(m)} data-testid={`eng-mode-${m}`}>
                      {label}
                    </button>
                  ))}
                </span>
              }
              placeholder="What do you need?"
              fieldLabel={mode === 'team' ? 'What do you need? Describe a piece of work' : 'What do you need? Ask a question or give a small task'}
              testId="eng-start"
              fieldTestId="eng-start-text"
              startTestId="eng-start-button"
              configureTestId="eng-configure-run"
              after={
                mode === 'ask' ? (
                  <p className="hp-muted hp-ask-note" data-testid="eng-start-who">
                    One assistant · works with this engagement’s folders, services and skills
                  </p>
                ) : undefined
              }
            />
          </div>

          <HomeCard title="What this engagement is for" headingId="eng-h-about" testId="eng-about" span={decisions > 0 ? 8 : 12} arrive={a(1)}>
            {purpose ? (
              <p className="hp-purpose" data-testid="eng-purpose">
                {purpose.text}
              </p>
            ) : document !== undefined ? (
              <p className="hp-purpose hp-muted" data-testid="eng-purpose">
                No description yet.
              </p>
            ) : null}
            <div className="ui-line hp-chips">
              <span className="ui-line hp-chips" data-testid="eng-folders" role="list" aria-label="Folders">
                {folders.map((f) => (
                  <span key={f.path} role="listitem" title={f.path}>
                    <Chip as="span">
                      {f.name} · {f.writes ? 'team writes here' : 'read only'}
                    </Chip>
                  </span>
                ))}
              </span>
              {mcp !== null && mcp !== undefined && (
                <span className="ui-line hp-chips" data-testid="eng-connections" role="list" aria-label="Connections">
                  {connections.length > 0 ? (
                    connections.map((c) => (
                      <span key={c.id} role="listitem">
                        <Chip onClick={() => openProjectMcp(project.id)} tone={c.tone === 'warn' ? 'warning' : 'neutral'} title={`${c.name}: ${c.status}. Manage connections`}>
                          {c.name} · {c.status}
                        </Chip>
                      </span>
                    ))
                  ) : (
                    <span role="listitem">
                      <Chip onClick={() => openProjectMcp(project.id)} title="Manage connections" data-testid="eng-manage-connections">
                        No connections yet
                      </Chip>
                    </span>
                  )}
                </span>
              )}
            </div>
          </HomeCard>
          <NeedsYouCard cap={caps.needs} onAnnounce={say} projectId={project.id} span={4} arrive={a(1)} testId="eng-waiting" rowOpenTestId="eng-review" fallbackFocus={() => globalThis.document.getElementById('eng-h-about')} />

          <StatCard
            testId="eng-spent"
            arrive={a(2)}
            tile={{
              label: 'Spent so far',
              value: work.length > 0 ? spent.text : 'Nothing spent',
              valueNumber: work.length > 0 ? spent.value : null,
              format: (n) => costFrameText(n, { lowerBound: spent.lowerBound }),
              state: !historyReady ? 'loading' : work.length === 0 ? 'known' : spent.kind === 'unknown' ? 'unknown' : spent.lowerBound ? 'lower-bound' : 'known',
              title: spent.title,
              arriving,
              still
            }}
            line={typeof project.maxMonthlyUsd === 'number' && project.maxMonthlyUsd > 0 ? `Monthly limit ${capMoney(project.maxMonthlyUsd)}` : 'No limit set'}
          />
          <StatCard
            testId="eng-runs"
            arrive={a(2)}
            tile={{ label: 'Runs', value: String(work.length), valueNumber: work.length, format: (n) => String(Math.round(n)), arriving, still, state: historyReady ? 'known' : 'loading' }}
            line={!historyReady ? undefined : runMarks.length > 0 ? outcomeCounts(runMarks) : 'No runs yet'}
            picture={runMarks.length > 0 ? <OutcomeStrip marks={runMarks} label={outcomeLabel(runMarks)} testId="eng-runs-marks" /> : undefined}
          />
          {items !== undefined && items !== null && (
            <StatCard
              testId="eng-knowledge-figure"
              arrive={a(2)}
              tile={{
                label: 'What the team knows',
                value: <span data-testid="eng-knowledge-count">{knowledge?.count ?? 0}</span>,
                arriving,
                still,
                delta: knowledge && knowledge.addedThisWeek > 0 ? { dir: 'up', text: `${knowledge.addedThisWeek} added this week` } : null,
                sparkline: knowledgeDates.length > 0 ? { points: cumulativePoints(knowledgeDates, now), draw: arriving && !still } : null
              }}
              line={knowledge && knowledge.addedThisWeek > 0 ? undefined : knowledge ? 'Nothing added this week' : 'Nothing recorded yet'}
            />
          )}
          <StatCard
            testId="eng-files-figure"
            arrive={a(2)}
            tile={{ label: 'Files', value: String((outputs ?? []).filter((o) => !o.missing).length), valueNumber: (outputs ?? []).filter((o) => !o.missing).length, format: (n) => String(Math.round(n)), arriving, still }}
            line={files[0] ? `Latest ${files[0].note.split(' · ').pop()}` : 'No files yet'}
          />

          {firstUse && <FirstSteps onStart={focusStart} onNotes={() => openProjectSettings(project.id, PROJECT_SETTINGS_SECTIONS.contextNotes)} onFolders={() => openProjectSettings(project.id, PROJECT_SETTINGS_SECTIONS.allowedFolders)} arrive={a(3)} />}

          {recent.length > 0 && (
            <HomeCard
              title="Recent work"
              headingId="eng-h-recent"
              testId="eng-recent"
              list
              span={items ? 8 : 12}
              arrive={a(3)}
              action={
                <Button variant="link" size="sm" testId="eng-all-runs" onClick={() => setView('history')}>
                  All runs
                </Button>
              }
            >
              <ul className="ui-list hp-rows" aria-label="Recent runs">
                {recent.map((r) => (
                  <li key={r.id} className="hp-li">
                    <button type="button" className="ui-row" onClick={() => void focusRun(project.id, r.id)} data-testid="eng-run" data-tone={r.tone} title={r.result}>
                      <span className="ui-row-main">
                        <span className="ui-row-title">{r.title}</span>
                        <span className="ui-row-meta">{[r.who, r.when].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="ui-row-end">
                        <Status state={TONE_STATE[r.tone]}>{r.result.split(' · ')[0]}</Status>
                        {r.result.includes(' · $') && <span className="hp-mono">{r.result.split(' · ').pop()}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </HomeCard>
          )}
          {items !== undefined && items !== null && (
            <HomeCard
              title="What the team knows"
              headingId="eng-h-knowledge"
              testId="eng-knowledge"
              list
              span={recent.length > 0 ? 4 : 12}
              arrive={a(3)}
              action={
                <Button variant="link" size="sm" testId="eng-open-knowledge" onClick={() => setView('knowledge')}>
                  Open Knowledge
                </Button>
              }
              footer={
                <Button variant="link" size="sm" testId="eng-add-knowledge" onClick={() => setView('knowledge')}>
                  Add to what the team knows
                </Button>
              }
            >
              {knowledge ? (
                <ul className="ui-list hp-rows" aria-label="Latest knowledge">
                  {knowledge.latest.map((l) => (
                    <li key={l.id} className="hp-li">
                      <button type="button" className="ui-row" onClick={() => setView('knowledge')} data-testid="eng-know">
                        <span className="ui-row-main">
                          <span className="ui-row-title">{l.name}</span>
                          <span className="ui-row-meta">
                            {l.kindLabel} · {l.when}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="ui-empty">Nothing recorded yet.</p>
              )}
            </HomeCard>
          )}

          <TeamCard project={project} span={files.length > 0 ? 6 : 12} arrive={a(4)} linkLabel="Open" linkTestId="eng-open-team" testId="eng-team" permissionNote={permissionWords(project.permissionMode)} />
          {files.length > 0 && (
            <HomeCard
              title="Latest files"
              headingId="eng-h-files"
              testId="eng-files"
              list
              span={6}
              arrive={a(4)}
              action={
                <Button variant="link" size="sm" testId="eng-all-files" onClick={() => setView('outputs')}>
                  All files
                </Button>
              }
            >
              <ul className="ui-list hp-rows" aria-label="Latest files">
                {files.map((f) => (
                  <li key={f.id} className="hp-li">
                    <button type="button" className="ui-row" onClick={() => openOutputItem({ projectId: project.id, outputId: f.id })} data-testid="eng-file">
                      <span className="ui-row-main">
                        <span className="ui-row-title">{f.name}</span>
                        <span className="ui-row-meta">
                          {f.kind} · {f.note}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </HomeCard>
          )}
        </Grid>
      </div>
    </div>
  )
}

// ---------- First steps (an engagement with no work yet; not designed: kept, under the purpose card) ----------

function FirstSteps({ onStart, onNotes, onFolders, arrive }: { onStart: () => void; onNotes: () => void; onFolders: () => void; arrive?: number }): ReactElement {
  const steps: Array<{ id: string; title: string; text: string; action: string; onClick: () => void }> = [
    { id: 'start', title: 'Start a piece of work', text: 'Describe what you need in the box above.', action: 'Go to the box', onClick: onStart },
    { id: 'notes', title: 'Add notes', text: 'Background the team should always have.', action: 'Add notes', onClick: onNotes },
    { id: 'folders', title: 'Add reference folders', text: 'Material the team may read but never change.', action: 'Add folders', onClick: onFolders }
  ]
  return (
    <HomeCard title="How to begin" headingId="eng-h-first" testId="eng-first-steps" list span={8} arrive={arrive}>
      <ol className="ui-list hp-rows" aria-label="First steps">
        {steps.map((st) => (
          <li key={st.id} className="ui-row hp-li-row">
            <span className="ui-row-main">
              <span className="ui-row-title">{st.title}</span>
              <span className="ui-row-meta">{st.text}</span>
            </span>
            <span className="ui-row-end">
              <Button variant="secondary" size="sm" onClick={st.onClick} ariaLabel={`${st.action}: ${st.title}`} testId={`eng-first-${st.id}`}>
                {st.action}
              </Button>
            </span>
          </li>
        ))}
      </ol>
    </HomeCard>
  )
}
