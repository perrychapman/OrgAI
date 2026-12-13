import type { ReactElement, ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { PageContext } from '../ui/PageContext'
import { NameControl, useDisplayName } from './NameControl'
import { SetupGaps } from './SetupGaps'
import { useAllSummaries, useBandSnapshot, useDecisionTotal, useNow } from './useDashboardData'
import { useAppStore } from '../../store/useAppStore'
import { clockLabel, pausedRuns } from '../../lib/dashboard'
import { bandWorkFacts } from '../../lib/dashboardBand'
import { salutation, statusParts } from '../../lib/dashboardBrief'
import { sinceSentence, sinceSummary } from '../../lib/sinceSummary'

/**
 * Home's context row (app redesign pages/Main.md "Context row"): one status sentence ("**Good evening, Sam.** 3 agents
 * are working in 2 runs. 3 decisions need you."), then the name control and the "things to set up" popover folded in
 * beside it (not on the board: kept as popovers on the sentence), then the page's actions (New chat, New project,
 * Customise), passed in by DashboardView. What changed since the last visit is the sentence's last part. The person's
 * name is shown only here and in the edit fields: it never goes into a log, an error string or an announcement.
 *
 * The sentence (`dash-greeting-brief`, tabIndex -1) is where focus lands when the last decision is answered and no run
 * is open. It is not a live region: the page's one live region (`dashboard-live`) speaks only what `announce` says.
 */
export function HomeContext({
  firstLaunch,
  onAnnounce,
  actions,
  lastSeen,
  firstVisit
}: {
  firstLaunch: boolean
  onAnnounce: (text: string) => void
  actions?: ReactNode
  lastSeen: number
  firstVisit: boolean
}): ReactElement {
  const now = useNow()
  const summaries = useAllSummaries()
  const snapshot = useBandSnapshot()
  const decisions = useDecisionTotal()
  const projects = useAppStore((s) => s.projects)
  const history = useAppStore((s) => s.historyByProject)
  const [name, setName] = useDisplayName()
  // After a save the control may change (Add becomes Edit and back): focus whichever exists now.
  const [focusSeq, setFocusSeq] = useState(0)

  const ready = projects.every((p) => p.id in history)
  const status = useMemo(() => {
    const work = bandWorkFacts(snapshot.runs, snapshot.projects, snapshot.virtualProjects)
    const paused = pausedRuns(summaries)
    const resumes = paused.flatMap((r) => (r.autoResume && typeof r.pausedUntil === 'number' ? [r.pausedUntil] : []))
    const until = resumes.length > 0 ? clockLabel(Math.min(...resumes)) : ''
    return statusParts({
      firstLaunch,
      ready,
      anyRunEver: summaries.length > 0,
      decisions,
      awaitingReply: work.awaitingReply,
      workingAgents: work.workingAgents,
      workingRuns: work.counts.working,
      paused: paused.length,
      ...(until ? { pausedUntilLabel: until } : {})
    })
  }, [snapshot, summaries, decisions, firstLaunch, ready])
  const since = useMemo(() => (firstLaunch ? null : sinceSummary({ summaries, lastSeen, now, firstVisit, ready })), [summaries, lastSeen, now, firstVisit, ready, firstLaunch])

  const greeting = salutation(new Date(now).getHours(), name, firstLaunch)
  const saved = useCallback(
    (next: string | undefined): void => {
      setName(next)
      setFocusSeq((n) => n + 1)
      onAnnounce(next ? 'Name saved.' : 'Name removed.')
    },
    [onAnnounce, setName]
  )
  useEffect(() => {
    if (focusSeq === 0) return
    const frame = requestAnimationFrame(() => {
      const testId = name ? 'dash-name-edit' : 'dash-name-add'
      document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.focus()
    })
    return () => cancelAnimationFrame(frame)
    // Only a save moves focus; a later settings:changed must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSeq])

  return (
    <PageContext
      testId="dashboard-hero"
      summary={
        <>
          <b>
            <span data-testid="dash-greeting-salutation">{greeting}</span>.
          </b>{' '}
          <span data-testid="dash-greeting-brief" tabIndex={-1}>
            {status.map((p, i) => (
              <span key={i} className={p.attention ? 'hp-attn' : undefined}>
                {i > 0 ? ' ' : ''}
                {p.text}
              </span>
            ))}
          </span>
          {since && (
            <span className="hp-since" data-testid="dash-since">
              {' '}
              {sinceSentence(since)}
            </span>
          )}
        </>
      }
      filters={
        <>
          <NameControl name={name} onSaved={saved} />
          {!firstLaunch && <SetupGaps />}
        </>
      }
      actions={actions}
    />
  )
}
