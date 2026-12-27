/**
 * The run detail tabs, one implementation for both places they appear: the run side panel (TranscriptPanel, first tab
 * "Transcript"; only while the stage is the org chart) and the strip above the conversation (RunStageTabs, first tab
 * "Conversation"; the conversation layout of any run kind has no side panel, see hasRunSidePanel). The tab list and fallback rule are lib/runTabs.ts; the selection is
 * `sideTabByRun` in the store either way, so Plan buttons, navigation targets and the Usage return land in both.
 */
import { useViewMotion } from '../lib/useViewMotion'
import type { ReactElement, ReactNode, RefObject } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Circle, CircleDot, MinusCircle, type LucideIcon } from 'lucide-react'
import type { AgentInstance, PlanStep } from '@shared/types'
import { DEFAULT_MAX_AUTO_CONTINUES } from '@shared/types'
import { projectKindOf } from '@shared/defaults'
import { selectedProject, useAppStore, useProjectSummaries, type LogLine, type SideTab } from '../store/useAppStore'
import { chainOf } from '../lib/runChains'
import { outputsCountLabel, outputsOfRuns } from '../lib/outputs'
import { planProgress } from '../lib/layout'
import { planHasGraph, stepViews, waitingOnText } from '../lib/planGraph'
import { stepRanLabel } from '../lib/runStaffing'
import { rolesForRun } from '../lib/runRoster'
import { stoppedAtLimit } from '../lib/runHold'
import { autoContinueLine } from '../lib/transcriptRows'
import { formatDuration } from '../lib/cost'
import { Meter } from './charts'
import { Button } from './ui/Button'
import { useTranscriptFollow } from '../lib/useTranscriptFollow'
import { useReducedMotion } from '../lib/canvas'
import { countReplies, replyArrived, resolveRunTab, runTabIds, showsAgentsTab, showsKnowledgeTab, showsOutputsTab, showsPlanTab, type ReplyMark } from '../lib/runTabs'
import { agentCounts, waitingAgentIds, type AgentFilterValue } from '../lib/canvasAgents'
import { useLiveRun } from './live/liveRunContext'
import { AgentDetails } from './live/AgentDetails'
import { PlanSpecialists } from './live/SessionSpecialists'
import { specialistLabel, specialistSummary } from '../lib/sessionSpecialists'
import { Disclosure } from './ui/Disclosure'
import { ChangedFiles } from './live/ChangedFiles'
import FinishedList from './FinishedList'
import { SegmentedControl } from './ui/SegmentedControl'
import { AgentList } from './canvas/AgentList'
import RunKnowledge from './knowledge/RunKnowledge'
import RunOutputs from './outputs/RunOutputs'
import UsagePanel from './UsagePanel'
import { Markdown } from './Markdown'
import { Badge } from './ui/Badge'
import { Switch } from './ui/Switch'
import { Icon } from './ui/Icon'
import { TabPanel, Tabs, panelDomId, tabDomId, type TabItem } from './ui/Tabs'

const STEP_ICONS: Record<PlanStep['status'], LucideIcon> = {
  pending: Circle,
  in_progress: CircleDot,
  done: CheckCircle2,
  blocked: AlertTriangle,
  skipped: MinusCircle
}

const STEP_LABELS: Record<PlanStep['status'], string> = {
  pending: 'Not started',
  in_progress: 'In progress',
  done: 'Done',
  blocked: 'Blocked',
  skipped: 'Skipped'
}

/**
 * "Find an agent": the run view's toolbar button calls `openAgentFinder()`. It selects the Agents tab of the shown run
 * and asks its search field to take focus. The request outlives the tab switch (the panel mounts a moment later) but
 * not a long wait, so a request nobody could show (no side panel) never steals focus later.
 */
const FINDER_TTL_MS = 1500
let finderAt = 0
let finderSeq = 0
const finderListeners = new Set<() => void>()
export function openAgentFinder(): void {
  finderAt = Date.now()
  finderSeq++
  useAppStore.getState().setSideTab('agents')
  for (const l of [...finderListeners]) l()
}
/** Runs `l` whenever "Find an agent" is asked for (the run view shows its hidden dock first). Returns the unsubscribe. */
export function onAgentFinder(l: () => void): () => void {
  return subscribeFinder(l)
}
function subscribeFinder(l: () => void): () => void {
  finderListeners.add(l)
  return () => finderListeners.delete(l)
}

/** The Agents tab's body: the flat agent list over the run's agents, wired to the store (selection is the canvas selection). */
function AgentsPanel({ runId }: { runId: string }): ReactElement {
  const byId = useAppStore((s) => s.runs[runId]?.agents)
  const loop = useAppStore((s) => s.runs[runId]?.sessionLoop)
  const assignments = useMemo(() => {
    if (!loop) return undefined
    const labels = new Map<string, string>()
    for (const item of loop.specialists) {
      const workers = item.workers ?? (item.agentId ? [item.agentId] : [])
      workers.forEach(id => labels.set(id, specialistLabel(item, id)))
    }
    return labels
  }, [loop])
  const permissions = useAppStore((s) => s.runs[runId]?.permissions)
  const questions = useAppStore((s) => s.runs[runId]?.questions)
  const ruleRequests = useAppStore((s) => s.runs[runId]?.ruleRequests)
  const mergeReviews = useAppStore((s) => s.runs[runId]?.mergeReviews)
  const mcpInstalls = useAppStore((s) => s.runs[runId]?.mcpInstalls)
  const selectedId = useAppStore((s) => s.selectedAgentId)
  const selectAgent = useAppStore((s) => s.selectAgent)
  const agents = useMemo(() => Object.values(byId ?? {}), [byId])
  const waitingIds = useMemo(
    () => waitingAgentIds({ permissions, questions, ruleRequests, mergeReviews, mcpInstalls }),
    [permissions, questions, ruleRequests, mergeReviews, mcpInstalls]
  )
  // A find request made just before this mounted, or while it is open, focuses the search field.
  const [focusKey, setFocusKey] = useState<number | undefined>(() => (Date.now() - finderAt < FINDER_TTL_MS ? finderSeq : undefined))
  useEffect(() => subscribeFinder(() => setFocusKey(finderSeq)), [])
  const onSelect = useCallback((id: string) => selectAgent(id), [selectAgent])
  // RunTabs.md A3: a segmented filter with counts (All, Working, Finished, and Needs you while anything waits).
  const [filter, setFilter] = useState<AgentFilterValue>('all')
  const counts = useMemo(() => agentCounts(agents, waitingIds), [agents, waitingIds])
  const options = [
    { value: 'all' as const, label: `All ${counts.all}` },
    { value: 'working' as const, label: `Working ${counts.working}` },
    { value: 'done' as const, label: `Finished ${counts.done}` },
    ...(counts.waiting > 0 || filter === 'waiting' ? [{ value: 'waiting' as const, label: `Needs you ${counts.waiting}` }] : [])
  ]
  const { openAgentView, finished } = useLiveRun()
  const atLimit = useAppStore((s) => stoppedAtLimit(s.runs[runId]?.summary))
  const selected = selectedId && byId ? byId[selectedId] : undefined
  return (
    <div className="live-agents">
      <AgentList
        assignments={assignments}
        agents={agents}
        waitingIds={waitingIds}
        selectedId={selectedId}
        onSelect={onSelect}
        focusSearchKey={focusKey}
        filter={filter}
        stoppedAtLimit={atLimit}
        filterBar={<SegmentedControl size="sm" label="Show agents" value={filter} options={options} onChange={setFilter} />}
      />
      {finished && <FinishedList group={finished} />}
      {selected && !finished && <AgentDetails runId={runId} agent={selected} onOpen={openAgentView} />}
    </div>
  )
}

/** "2m", "4m so far": a step's duration from its main-owned start and end (F5 A11); none without a start. */
export function stepDuration(step: Pick<PlanStep, 'startedAt' | 'endedAt' | 'status'>, now = Date.now()): string | null {
  if (typeof step.startedAt !== 'number') return null
  const end = typeof step.endedAt === 'number' ? step.endedAt : step.status === 'in_progress' ? now : null
  if (end === null) return null
  const text = formatDuration(Math.max(0, end - step.startedAt))
  return step.status === 'in_progress' && typeof step.endedAt !== 'number' ? `${text} so far` : text
}

/**
 * The orchestrator's plan (RunTabs.md Part B): goal and the auto-continue line, then "Step 2 of 4", the stepped meter and
 * "N done", the blocked reason, one row per step (title; owner and duration or what it waits on; the step's status word
 * with its icon), notes and staff lines, and the closing summary. Plan text is untrusted plain text (the summary goes
 * through Markdown, as before).
 */
function PlanView({ runId, idPrefix }: { runId: string; idPrefix: string }): ReactElement {
  const project = useAppStore(selectedProject)
  const plan = useAppStore((s) => s.runs[runId]?.plan)
  const staffing = useAppStore((s) => s.runs[runId]?.staffing)
  const loop = useAppStore((s) => s.runs[runId]?.sessionLoop)
  const roster = useAppStore((s) => s.runs[runId]?.roster)
  const selectAgent = useAppStore((s) => s.selectAgent)
  const setTab = useAppStore((s) => s.setSideTab)
  // The running step's elapsed time moves while the tab is open (every 5 s is enough for "4m so far").
  const running = !!plan?.steps.some((s) => s.status === 'in_progress' && typeof s.startedAt === 'number' && typeof s.endedAt !== 'number')
  const [now, setNow] = useState(() => Date.now())
  const [showContinue, setShowContinue] = useState(false)
  useEffect(() => {
    if (!running) return undefined
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 5000)
    return () => clearInterval(t)
  }, [running])
  const viewAgent = (id: string): void => {
    const from = document.activeElement
    selectAgent(id)
    setTab('agents')
    requestAnimationFrame(() => {
      const active = document.activeElement
      if (active === from || active === document.body) {
        document.getElementById(tabDomId(idPrefix, 'agents'))?.focus({ preventScroll: true })
      }
    })
  }
  const specialists = loop?.specialists ?? []
  const stepNames = new Map(plan?.steps.map(({ id, title }) => [id, title]))
  const rowProps = {
    runId, onViewAgent: viewAgent,
    roles: new Map(rolesForRun(roster, project?.roles).map(({ slug, name }) => [slug, name])),
    related: new Map(specialists.map(({ id, name }) => [id, name])),
    steps: stepNames
  }
  const followups = specialists.filter(({ stepId }) => !stepId || !stepNames.has(stepId))
  const relatedWork = followups.length > 0 && (
    <section className="live-plan-related" data-testid="plan-specialist-followups">
      <h2>Related work</h2>
      <PlanSpecialists {...rowProps} specialists={followups} />
    </section>
  )
  if (!plan) {
    return (
      <div className="live-plan" data-testid="run-plan">
        <p className="panel-note">No plan yet. The orchestrator writes one first.</p>
        {relatedWork}
      </div>
    )
  }
  const { done, total } = planProgress(plan)
  const max = project?.maxAutoContinues ?? DEFAULT_MAX_AUTO_CONTINUES
  const auto = project?.autoContinue !== false
  const cont = autoContinueLine(auto, plan.autoContinues, max)
  const status = plan.status === 'active' ? 'In progress' : plan.status === 'done' ? 'Done' : 'Blocked'
  // Ready / waiting lines only for a plan that uses the graph (after, paths or staff); older plans look as they always did.
  const views = planHasGraph(plan) ? stepViews(plan) : null
  const cur = plan.steps.findIndex((s) => s.status === 'in_progress')
  const lead = done === total ? `All ${total} ${total === 1 ? 'step' : 'steps'} done` : `Step ${Math.min((cur >= 0 ? cur : done) + 1, total)} of ${total}`
  return (
    <div className="live-plan" data-testid="run-plan">
      <div className="live-plan-heading">
        <p className="live-plan-goal">{plan.goal}</p>
        <Badge tone={plan.status === 'done' ? 'success' : plan.status === 'blocked' ? 'attention' : 'info'}>{status}</Badge>
      </div>
      <div className="live-plan-progress">
        <b>{lead}</b>
        <span className="live-plan-meter">
          <Meter value={null} steps={{ done, total }} label={lead} draw={false} />
        </span>
        {done !== total && <span className="mono">{done} done</span>}
      </div>
      {loop && specialists.length > 0 && (
        <div className="live-plan-specialist-summary" data-testid="plan-specialist-summary">{specialistSummary(loop)}</div>
      )}
      {plan.status === 'blocked' && plan.blockedReason && <div className="live-plan-blocked ui-tile">Blocked: {plan.blockedReason}</div>}
      <ol className="live-plan-steps">
        {plan.steps.map((s, i) => {
          const view = views?.[i]
          const assigned = specialists.filter(({ stepId }) => stepId === s.id)
          const stateText =
            view?.state === 'running' ? 'Running now' : view?.state === 'ready' ? 'Ready to start' : view?.state === 'waiting' ? waitingOnText(plan, view.waitingOn) : ''
          // A finished step's duration from main's startedAt and endedAt, the running step's elapsed time; nothing at all when a
          // time is missing (never "0s" for unknown). It sits beside the status word: "Done · 2m", "In progress · 4m so far".
          const duration = stepDuration(s, now)
          const meta = s.owner ?? ''
          return (
            <li key={s.id} className={`live-plan-step is-${s.status}`} data-plan-step-id={s.id} aria-current={s.status === 'in_progress' ? 'step' : undefined}>
              <span className="live-plan-icon" title={STEP_LABELS[s.status]} role="img" aria-label={STEP_LABELS[s.status]}>
                <Icon icon={STEP_ICONS[s.status]} size="sm" />
              </span>
              <div className="live-plan-body">
                <div className="live-plan-title">{s.title}</div>
                {meta && (
                  <div className="live-plan-meta" data-testid="plan-step-meta">
                    {meta}
                  </div>
                )}
                {s.note && <div className="live-plan-meta">{s.note}</div>}
                {stateText && view?.state !== 'running' && (
                  <div className="live-plan-meta" data-testid="plan-step-state" data-state={view?.state} title={view?.state === 'waiting' ? stateText : undefined}>
                    {stateText}
                  </div>
                )}
                {s.staff && !assigned.length && (
                  <div className="live-plan-meta" data-testid="plan-step-staff">
                    {stepRanLabel(s.staff, staffing, s.id)}
                  </div>
                )}
              </div>
              <span className="live-plan-word" data-testid="plan-step-word">
                {STEP_LABELS[s.status]}
                {duration ? ` · ${duration}` : ''}
              </span>
              <PlanSpecialists {...rowProps} specialists={assigned} />
            </li>
          )
        })}
      </ol>
      {relatedWork}
      {plan.summary && (
        <div className="live-plan-summary">
          <Markdown text={plan.summary} />
        </div>
      )}
      <div className="live-plan-auto">
        <Disclosure open={showContinue} onToggle={setShowContinue} label={cont.pill} headTestId="plan-auto-continue">
          {cont.explain}
        </Disclosure>
      </div>
    </div>
  )
}

/** The Logs tab's level filter (RunTabs.md Part F). */
export type LogFilter = 'all' | 'warn' | 'error'
export function filterLogs(logs: readonly LogLine[], f: LogFilter): LogLine[] {
  return f === 'all' ? [...logs] : logs.filter((l) => l.level === f)
}
/** The shown lines as plain text, one per line: "21:54:02 warn message". Never HTML. */
export function logsText(logs: readonly LogLine[]): string {
  return logs.map((l) => `${new Date(l.at).toLocaleTimeString()} ${l.level} ${l.message}`).join('\n')
}

/**
 * The run's log (RunTabs.md Part F): All / Warnings / Errors with counts, Copy (the shown lines as plain text), then one row
 * per line (time, level, message), newest at the bottom, following the end while the user has not scrolled up.
 */
function LogsView({ logs, bottom }: { logs: readonly LogLine[]; bottom: RefObject<HTMLDivElement | null> }): ReactElement {
  const [filter, setFilter] = useState<LogFilter>('all')
  const [said, setSaid] = useState('')
  const onCopied = (text: string): void => {
    setSaid('')
    requestAnimationFrame(() => setSaid(text))
  }
  const warns = logs.filter((l) => l.level === 'warn').length
  const errors = logs.filter((l) => l.level === 'error').length
  const shown = filterLogs(logs, filter)
  const copy = (): void => {
    void navigator.clipboard
      ?.writeText(logsText(shown))
      .then(() => onCopied(`Copied ${shown.length} line${shown.length === 1 ? '' : 's'}`))
      .catch(() => onCopied('Could not copy the lines'))
  }
  return (
    <>
      <div className="live-logs-bar">
        <SegmentedControl
          size="sm"
          label="Show log lines"
          value={filter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'warn', label: `Warnings · ${warns}` },
            { value: 'error', label: `Errors · ${errors}` }
          ]}
          onChange={setFilter}
        />
        <Button variant="ghost" size="sm" testId="logs-copy" disabled={shown.length === 0} onClick={copy}>
          Copy
        </Button>
      </div>
      <div className="live-logs" role="log" aria-label="Run log">
        {shown.length === 0 && <p className="panel-note">{logs.length === 0 ? 'No log lines yet.' : 'No lines at this level.'}</p>}
        {shown.map((l, i) => (
          <div key={i} className={`live-log is-${l.level}`} data-testid="log-line" data-level={l.level}>
            <span className="live-log-time">{new Date(l.at).toLocaleTimeString()}</span>
            <span className="live-log-level">{l.level}</span>
            <span className="live-log-text">{l.message}</span>
          </div>
        ))}
        <div ref={bottom} />
      </div>
      <span className="sr-only" role="status">
        {said}
      </span>
    </>
  )
}

/**
 * The run's tabs and the one shown. `first` names the first tab: the side panel's "Transcript" or the stage's
 * "Conversation". A stored tab the run no longer has shows as the first tab (resolveRunTab).
 */
export function useRunTabs(
  runId: string,
  logs: readonly LogLine[],
  first: { label: string; testId: string },
  opts: { stage?: boolean; newReply?: boolean } = {}
): { tabs: TabItem[]; tab: SideTab; setTab: (tab: SideTab) => void } {
  const { stage, newReply } = opts
  const selected = useAppStore((s) => s.sideTabByRun[runId])
  const setTab = useAppStore((s) => s.setSideTab)
  const projectId = useAppStore((s) => s.runs[runId]?.summary.projectId)
  const plan = useAppStore((s) => s.runs[runId]?.plan)
  const showPlan = useAppStore((s) => {
    const run = s.runs[runId]
    return !!run && showsPlanTab({ kind: run.summary.kind, hasPlan: !!run.plan, stage, quick: run.summary.quick, team: run.summary.team })
  })
  const agentCount = useAppStore((s) => {
    const agents = s.runs[runId]?.agents
    return agents ? Object.keys(agents).length : 0
  })
  const showAgents = useAppStore((s) => showsAgentsTab(s.runs[runId]?.summary, agentCount))
  const showOutputs = useAppStore((s) => showsOutputsTab(s.runs[runId]?.summary))
  const showKnowledge = useAppStore((s) => {
    const run = s.runs[runId]?.summary
    const project = run ? s.projects.find((p) => p.id === run.projectId) : undefined
    return showsKnowledgeTab(run, project ? projectKindOf(project) : undefined)
  })
  // The Outputs tab's count: the same list RunOutputs shows (every member run of the chain).
  const outputsAll = useAppStore((s) => (projectId && showOutputs ? s.outputsByProject[projectId] : undefined))
  const chainSummaries = useProjectSummaries()
  const outputsCount = useMemo(() => outputsOfRuns(outputsAll, chainOf(chainSummaries, runId).map((m) => m.id)).length, [outputsAll, chainSummaries, runId])
  const errorCount = logs.filter((l) => l.level === 'error').length
  const ids = runTabIds({ plan: showPlan, outputs: showOutputs, knowledge: showKnowledge, agents: showAgents })
  const item: Record<SideTab, TabItem> = {
    transcript: { id: 'transcript', label: first.label, testId: first.testId, dot: newReply, dotLabel: newReply ? 'new reply' : undefined },
    agents: { id: 'agents', label: 'Agents', count: agentCount, countLabel: `${agentCount} agents`, countTestId: 'side-tab-agents-count', testId: 'side-tab-agents' },
    plan: { id: 'plan', label: 'Plan', icon: plan?.status === 'blocked' ? AlertTriangle : undefined, testId: 'side-tab-plan' },
    usage: { id: 'usage', label: 'Usage', testId: 'side-tab-usage' },
    outputs: { id: 'outputs', label: 'Files', count: outputsCount, countLabel: outputsCountLabel(outputsCount), countTestId: 'side-tab-outputs-count', testId: 'side-tab-outputs' },
    knowledge: { id: 'knowledge', label: 'Knowledge', testId: 'side-tab-knowledge' },
    logs: { id: 'logs', label: 'Logs', count: errorCount, testId: 'side-tab-logs' }
  }
  return { tabs: ids.map((id) => item[id]), tab: resolveRunTab(selected, ids), setTab }
}

/** The body of every tab but the first: Agents, Plan, Usage, Outputs (labelled Files), Knowledge and Logs. Renders nothing for 'transcript'. */
export function RunTabBody({ runId, tab, idPrefix, agent, logs, className }: { runId: string; tab: SideTab; idPrefix: string; agent: AgentInstance | undefined; logs: readonly LogLine[]; className?: string }): ReactElement | null {
  const projectId = useAppStore((s) => s.runs[runId]?.summary.projectId)
  const bottom = useRef<HTMLDivElement>(null)
  // The log list follows its end like the transcript (lib/useTranscriptFollow.ts): any user scroll releases it, and it
  // resumes after a quiet spell. Only the tab panel scrolls (scrollIntoView would also scroll every ancestor).
  const reduced = useReducedMotion()
  useTranscriptFollow({
    find: () => (tab === 'logs' ? (bottom.current?.closest<HTMLElement>('.live-tabs-panel, .live-logs-panel') ?? null) : null),
    attachKey: tab === 'logs' ? 'logs' : 'off',
    resetKey: runId,
    contentKey: String(logs.length),
    reducedMotion: reduced
  })
  const cls = (own?: string): string | undefined => [own, className].filter(Boolean).join(' ') || undefined
  switch (tab) {
    case 'agents':
      return (
        <TabPanel idPrefix={idPrefix} id="agents" value={tab} className={cls('run-agents-panel')}>
          <AgentsPanel runId={runId} />
        </TabPanel>
      )
    case 'plan':
      return (
        <TabPanel idPrefix={idPrefix} id="plan" value={tab} className={cls()}>
          <PlanView runId={runId} idPrefix={idPrefix} />
        </TabPanel>
      )
    case 'usage':
      return (
        <TabPanel idPrefix={idPrefix} id="usage" value={tab} className={cls()}>
          <UsagePanel runId={runId} agent={agent} />
        </TabPanel>
      )
    case 'outputs':
      return projectId ? (
        <TabPanel idPrefix={idPrefix} id="outputs" value={tab} className={cls('run-outputs-panel')}>
          <ChangedFiles runId={runId} />
          <RunOutputs runId={runId} projectId={projectId} />
        </TabPanel>
      ) : null
    case 'knowledge':
      return projectId ? (
        <TabPanel idPrefix={idPrefix} id="knowledge" value={tab} className={cls('run-knowledge-panel')}>
          <RunKnowledge runId={runId} projectId={projectId} />
        </TabPanel>
      ) : null
    case 'logs':
      return (
        <TabPanel idPrefix={idPrefix} id="logs" value={tab} className={cls('live-logs-panel')}>
          <LogsView logs={logs} bottom={bottom} />
        </TabPanel>
      )
    default:
      return null
  }
}

/**
 * The conversation stage of any run, which has no side panel (hasRunSidePanel): one tab strip above the conversation.
 * "Conversation" shows `conversation` (the stage's own transcript, which has its own focusable scroll area, so its tab
 * panel is not a tab stop); every other tab replaces it with the same body the side panel shows.
 */
export function RunStageTabs({
  runId,
  agent,
  logs,
  conversation,
  thinking,
  onReply,
  details,
  variant = 'stage',
  end
}: {
  /** A line above the tabs (unused by the run view since the context row carries the run's facts; kept for callers). */
  details?: ReactNode
  /**
   * 'stage': the strip above the conversation (the conversation layout, Chat). 'dock': the run view's side panel
   * (Live.md 3.6): the first tab keeps the side panel's test id `side-tab-transcript`, and `end` (the Hide button)
   * sits at the right of the tab row.
   */
  variant?: 'stage' | 'dock'
  /** Drawn at the right end of the tab row (the panel's Hide button). */
  end?: ReactNode
  runId: string
  agent: AgentInstance | undefined
  logs: readonly LogLine[]
  conversation: ReactNode
  /**
   * The "Show thinking" switch, shown at the right end of the strip while Conversation is selected. Only Chat and the
   * helpers pass it (they have no stored project settings); a project run shows thinking by `Project.showThinking`.
   */
  thinking?: { checked: boolean; onChange: (next: boolean) => void }
  /** Called once per new-reply cue, for the view's polite announcement. */
  onReply?: () => void
}): ReactElement {
  const [cue, setCue] = useState(false)
  const selected = useAppStore((s) => s.sideTabByRun[runId])
  const replies = useAppStore((s) => countReplies(s.runs[runId]?.transcript ?? []))
  const idle = useAppStore((s) => s.runs[runId]?.summary.status === 'idle')
  const dock = variant === 'dock'
  const { tabs, tab, setTab } = useRunTabs(runId, logs, { label: 'Conversation', testId: dock ? 'side-tab-transcript' : 'run-tab-conversation' }, { stage: !dock, newReply: cue })
  const viewMotion = useViewMotion(tab)
  // A reply that lands (or "your turn") while another tab is open marks Conversation; selecting it clears the mark.
  const prev = useRef<{ runId: string } & ReplyMark>({ runId, replies, idle })
  const tabNow = useRef(tab)
  tabNow.current = tab
  const onReplyRef = useRef(onReply)
  onReplyRef.current = onReply
  useEffect(() => {
    const before = prev.current
    prev.current = { runId, replies, idle }
    if (before.runId !== runId) {
      setCue(false)
      return
    }
    if (replyArrived(before, { replies, idle }) && tabNow.current !== 'transcript') {
      setCue(true)
      onReplyRef.current?.()
    }
  }, [runId, replies, idle])
  useEffect(() => {
    if (tab === 'transcript') setCue(false)
  }, [tab, selected])
  const idPrefix = `${dock ? 'side' : 'stage'}-${runId}`
  return (
    <div className="live-tabs" data-variant={variant} data-testid={dock ? 'run-panel-tabs' : 'run-stage-tabs'}>
      {details && <div className="live-tabs-details">{details}</div>}
      <div className="live-tabs-row">
        <Tabs tabs={tabs} value={tab} onChange={(id) => setTab(id as SideTab)} label={dock ? 'Run panel' : 'Session details'} idPrefix={idPrefix} variant="inset" />
        {end && <span className="live-tabs-end">{end}</span>}
      </div>
      {thinking && tab === 'transcript' && (
        <div className="live-tabs-tools">
          {/* The kit Switch, like every other on/off setting (owner, 2026-12-13); a project run reads its stored setting instead. */}
          <label className="live-thinking">
            <Switch checked={thinking.checked} onChange={thinking.onChange} label="Show thinking" testId={dock ? 'dock-show-thinking' : 'run-stage-show-thinking'} />
            <span>Show thinking</span>
          </label>
        </div>
      )}
      {/* The conversation stays mounted (hidden) under the other tabs: its scroll position, its follow state and the
          decisions at its end survive a tab switch. */}
      <div role="tabpanel" id={panelDomId(idPrefix, 'transcript')} aria-labelledby={tabDomId(idPrefix, 'transcript')} data-view-motion={tab === 'transcript' ? viewMotion : undefined} className="live-tabs-conversation" hidden={tab !== 'transcript'}>
        {conversation}
      </div>
      {tab !== 'transcript' && <RunTabBody runId={runId} tab={tab} idPrefix={idPrefix} agent={agent} logs={logs} className="live-tabs-panel motion-view" />}
    </div>
  )
}
