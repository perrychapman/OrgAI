import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Bot, CalendarClock, ClipboardList, Clock, Cpu, Database, Files, Folder, ListChecks, Shield, ShieldAlert, ShieldOff } from 'lucide-react'
import { PLANNING_HELP, PLANNING_LABEL, planningChipLabel, metaPermission, modeInForce, modeInForceLabel, permissionModeHelp, permissionModeName, permissionSessionEnded, permissionTone } from '../lib/runSettings'
import '../styles/run-selectors.css'
import { outputsCountLabel, outputsOfRuns } from '../lib/outputs'
import { useOutputAnnouncements } from './outputs/useOutputAnnouncements'
import { chipLabel } from '../lib/outputRevise'
import { showHidden } from '../lib/hiddenChars'
import { clampLabel } from '../lib/clampLabel'
import { openOutputInPane, outputPaneAvailable } from './outputs/pane/openOutputPane'
import '../styles/outputs.css'
import '../styles/outputs-revise.css'
import type { Project } from '@shared/types'
import { isVirtualProjectId } from '@shared/types'
import { friendlyModelName } from '@shared/modelNames'
import { projectKindOf } from '@shared/defaults'
import { costFigure } from '@shared/view/costFormat'
import { folderName } from '../lib/paths'
import { breakdownKey, breakdownTotal, EMPTY_BREAKDOWN, parseBreakdownKey, parseBreakdownPartial, recordedBreakdown, recordedBreakdownText, recordedLabel, recordedTitle } from '../lib/knowledgeRun'
import { isRunWindow, revealKnowledgeTab } from '../lib/runKnowledge'
import { proposalNextAnnouncement } from '../lib/proposalNext'
import { useAppStore, useProjectSummaries, type RunState } from '../store/useAppStore'
import { planProgress } from '../lib/layout'
import { staffingCounts } from '../lib/planGraph'
import { isWorkingAgent } from '../lib/agentActivity'
import { agentCostInput, formatDuration, runCostInput, sumCosts, costView, type CostInput } from '../lib/cost'
import { Cost } from './ui/Cost'
import { chainOf, needsYou, relativeTime } from '../lib/runChains'
import { runTag, shortPrompt } from '../lib/runLabels'
import { autoContinueState, statusOfRun, statusText, type RunTone } from '../lib/runStatus'
import { connectionLabel } from '../lib/connectionLabel'
import { Icon } from './ui/Icon'
import { Status, type StatusState } from './ui/Status'
import TeamFilesPointer from './team/TeamFilesPointer'
import { quickFolderLabel } from '../lib/assistants'
import { CHAT_ACCESS_ANNOUNCEMENT, CHAT_ACCESS_LABEL, CHAT_ACCESS_TITLE, chatAccessState } from '../lib/chatPermissions'
import { useFrameAnnounce } from './layout/frameAnnounce'
import { isOrgChangeRun, ORG_CHANGE_KIND_LABEL } from '../lib/orgChange'
import { liveDuration, stepsLabel, wallTickMs, wallTimeLabel } from '../lib/runDetails'
import { useRunIndexes } from '../store/useAppStore'

/** The kit's status mark for each shared run tone. Words always come with the dot (never colour alone). */
const STATUS_STATE: Record<RunTone, StatusState> = {
  'is-running': 'working',
  warn: 'needs',
  paused: 'paused',
  idle: 'idle',
  ok: 'done',
  danger: 'failed',
  stopped: 'stopped'
}

/** Now, refreshed every `intervalMs`. */
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs])
  return now
}

/**
 * The run's cost over every session of its conversation (the host's run usage is the truth; before the first run.usage
 * event the total can lag the agent costs). Unknown stays unknown: never $0.
 */
export function useChainCost(run: RunState): CostInput {
  return useRunCosts(run).chain
}

/** This session's cost, the whole conversation's, and whether earlier sessions count in the second. */
export function useRunCosts(run: RunState): { own: CostInput; chain: CostInput; hasEarlier: boolean } {
  const summaries = useProjectSummaries()
  const { summary } = run
  const agentCosts = sumCosts(Object.values(run.agents).map(agentCostInput))
  const own = summary.usage ?? (agentCosts.costUsd !== null && agentCosts.costUsd > summary.totalCostUsd ? agentCosts : runCostInput(summary))
  const chain = chainOf(summaries, summary.id)
  const earlier = chain.filter((m) => m.id !== summary.id && m.startedAt <= summary.startedAt)
  return { own, chain: earlier.length > 0 ? sumCosts([...earlier.map(runCostInput), own]) : own, hasEarlier: earlier.length > 0 }
}

const usableLimit = (v: number | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)

/**
 * The limit the sentence names after the cost (OPEN-QUESTIONS 42): the run's own cap (set at start, already the lower of
 * it and the project's), else the project's per-run cap (Settings > Spending limits: every run of the project stops
 * there), else the conversation's; none: no "of". For one session they all read against the same cost.
 */
export function sentenceLimit(summary: { runBudgetUsd?: number; conversationBudgetUsd?: number }, projectRunCap?: number | null): number | null {
  return usableLimit(summary.runBudgetUsd) ?? usableLimit(projectRunCap ?? undefined) ?? usableLimit(summary.conversationBudgetUsd)
}

/**
 * Like against like once a conversation has earlier sessions (Review): a per-run cap (the run's own, on a continuation
 * the allowance it carried, else the project's) is read against this session's cost, the conversation's total cap
 * against the whole chain's. `scope` says which cost the caller shows.
 */
export function limitFor(summary: { runBudgetUsd?: number; conversationBudgetUsd?: number }, scope: 'session' | 'chain', hasEarlier: boolean, projectRunCap?: number | null): number | null {
  if (!hasEarlier) return sentenceLimit(summary, projectRunCap)
  return scope === 'session' ? (usableLimit(summary.runBudgetUsd) ?? usableLimit(projectRunCap ?? undefined)) : usableLimit(summary.conversationBudgetUsd)
}

/** The sentence's cost part: "$0.60 of $5"; a lower bound "$0.84+ of $5"; unknown "Not priced · limit $5" (never $0). */
export function sentenceCost(cost: CostInput, limit: number | null): string | null {
  const f = costFigure(cost)
  if (f.kind === 'none') return null
  if (limit === null) return f.text
  // The run's own limit stays on screen even when the cost so far is not priced (never read as $0 of it).
  if (f.kind === 'unknown') return `${f.text} · limit ${limitText(limit)}`
  return `${f.text} of ${limitText(limit)}`
}

/** A limit as the user set it: "$5", "$2.50". */
export function limitText(usd: number): string {
  return Number.isInteger(usd) ? `$${usd.toLocaleString('en-US')}` : `$${usd.toFixed(2)}`
}

function WallTime({ startedAt, endedAt, working }: { startedAt: number; endedAt?: number; working: boolean }): ReactElement | null {
  // Seconds only in the first minute (1 s tick); after that whole minutes on a 15 s tick (lib/runDetails.ts liveDuration).
  const now = useNow(endedAt ? 30_000 : wallTickMs(Date.now() - startedAt))
  const wallMs = (endedAt ?? now) - startedAt
  if (wallMs < 0) return null
  return (
    <span data-testid="run-meta-wall" title={`${endedAt ? 'Wall time' : 'Wall time so far'}: ${formatDuration(wallMs)} (${wallTimeLabel(endedAt ? formatDuration(wallMs) : liveDuration(wallMs), endedAt ? 'ended' : working ? 'working' : 'open')})`}>
      {endedAt ? formatDuration(wallMs) : liveDuration(wallMs)}
    </span>
  )
}

/**
 * The context row's status sentence (Live.md 3.2): "<status> R15 · step 2 of 4 · 4m 0s · $0.60 of $5". The status
 * word and dot (test id `run-meta-status`, `data-run-status`), the run tag, the plan step ("planning" before a plan on a
 * team run, "N agents" in the many-agents layout), the wall time and the chain's cost against the nearest limit.
 * Not a live region: the view's one announcer speaks changes.
 */
export function RunSentence({ run, project, agentCount, volume }: { run: RunState; project: Project; agentCount: number; volume?: boolean }): ReactElement {
  const { summary } = run
  const status = statusOfRun(run, project, needsYou(run))
  const statusWord = statusText(status)
  const index = useRunIndexes().get(summary.id)
  const summaries = useProjectSummaries()
  const first = chainOf(summaries, summary.id)[0]
  const tag = runTag(useRunIndexes().get(first?.id ?? summary.id) ?? index)
  const progress = run.plan ? planProgress(run.plan) : undefined
  const costs = useRunCosts(run)
  const cost = costs.chain
  const chainLimit = limitFor(summary, 'chain', costs.hasEarlier, project.maxBudgetUsd)
  // A continuation with only a per-run cap: the conversation's total, then this session against that cap.
  const sessionLimit = costs.hasEarlier && chainLimit === null ? limitFor(summary, 'session', true, project.maxBudgetUsd) : null
  const sessionText = sessionLimit !== null ? sentenceCost(costs.own, sessionLimit) : null
  const costText = sentenceCost(cost, chainLimit)
  const teamRun = summary.kind === 'work' && summary.team !== 'single' && !summary.quick
  const step = volume
    ? `${agentCount} agent${agentCount === 1 ? '' : 's'}`
    : progress && progress.total > 0
      ? progress.done === progress.total
        ? `${progress.total} step${progress.total === 1 ? '' : 's'} done`
        : `step ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`
      : teamRun && !summary.endedAt
        ? 'planning'
        : null
  return (
    <span className="live-sum-text">
      <span data-testid="run-meta-status" data-run-status={summary.status} data-tone={status.tone} title={status.note && status.note !== statusWord ? `${statusWord}: ${status.note}` : statusWord}>
        <Status state={STATUS_STATE[status.tone]}>{statusWord}</Status>
      </span>{' '}
      <b>{tag}</b>
      {step && <> · {step}</>}
      {' · '}
      <WallTime startedAt={summary.startedAt} endedAt={summary.endedAt} working={summary.status === 'running' || summary.status === 'starting'} />
      {costText && (
        <>
          {' · '}
          <span data-testid="run-sentence-cost" title={costFigure(cost).title}>
            {costText}
            {sessionText && <> · this session {sessionText}</>}
          </span>
        </>
      )}
    </span>
  )
}

function StartedChip({ startedAt, live }: { startedAt: number; live: boolean }): ReactElement {
  // relativeTime has minute steps ("just now" under 45 s): a 15 s tick is exact enough.
  const now = useNow(live ? 15_000 : 30_000)
  return (
    <span className="run-meta-item run-meta-started" title={new Date(startedAt).toLocaleString()}>
      <span className="run-meta-key">Started</span>
      {relativeTime(startedAt, now)}
    </span>
  )
}

function WallTimeChip({ startedAt, endedAt, working }: { startedAt: number; endedAt?: number; working: boolean }): ReactElement | null {
  const now = useNow(endedAt ? 30_000 : wallTickMs(Date.now() - startedAt))
  const wallMs = (endedAt ?? now) - startedAt
  if (wallMs < 0) return null
  return (
    <span className="run-meta-item run-meta-wall" title={`${endedAt ? 'Wall time' : 'Wall time so far'}: ${formatDuration(wallMs)}`}>
      <Icon icon={Clock} size="xs" />
      {wallTimeLabel(endedAt ? formatDuration(wallMs) : liveDuration(wallMs), endedAt ? 'ended' : working ? 'working' : 'open')}
    </span>
  )
}

/**
 * The run details' polite announcements, made through the canvas frame's one live line: Chat access turning to
 * "session", the note under the run header, new outputs. Rendered once per run view inside the FrameProvider (the drawer),
 * so they are said whether the details line is on screen (the dock), in a closed popover, or not drawn at all.
 */
export function RunMetaAnnouncer({ run }: { run: RunState }): null {
  const { summary } = run
  // The Chat access chip. Turning to 'session' is announced once, never on mount.
  const announce = useFrameAnnounce()
  const accessState = summary.quick ? chatAccessState(summary.quick, !!run.sessionChanges) : null
  // Keyed by run: the announcer is not remounted on a tab switch, so another run's state must never count as a change.
  const lastAccess = useRef({ runId: summary.id, state: accessState })
  useEffect(() => {
    const prev = lastAccess.current
    if (prev.runId === summary.id && accessState === 'session' && prev.state !== 'session') announce?.(CHAT_ACCESS_ANNOUNCEMENT)
    lastAccess.current = { runId: summary.id, state: accessState }
  }, [summary.id, accessState, announce])
  // The note under the run header (what an approved proposal did, an org chart the run took live): said once, politely, when
  // it appears. ProposalNextNote sits outside the frame, so this is where its announcement is made. A joined string keeps
  // the selector's result a stable primitive.
  const rosterNote = useAppStore((s) => proposalNextAnnouncement(s.proposalNextByRun[summary.id]))
  // Keyed by run like the chip above: a note already spoken for a run stays quiet when its tab is shown again.
  const lastRoster = useRef({ runId: summary.id, note: rosterNote })
  useEffect(() => {
    const prev = lastRoster.current
    if (prev.runId === summary.id && rosterNote && prev.note !== rosterNote) announce?.(rosterNote)
    lastRoster.current = { runId: summary.id, note: rosterNote }
  }, [summary.id, rosterNote, announce])
  useOutputAnnouncements(summary.id)
  return null
}

/**
 * The run's details, drawn as chips with plain-word labels (docs/design/ui-overhaul/impl-run-header.md "Canvas drawer"):
 * wall time, cost, files, agents, plan steps and the rest; model and permission mode only when the composer's settings
 * row is not on screen to show them (`omit`). Status is not here: it leads the context row's sentence (RunSentence).
 * One list, every fact a row with its label, in the context row's Run details popover (Live.md 3.3); nothing folds.
 */
export default function RunMeta({
  run,
  project,
  agentCount,
  omit,
  onReveal
}: {
  run: RunState
  project: Project
  agentCount: number
  /** Shows the conversation dock when a row opens one of its tabs (plan, outputs) while the dock is off screen. */
  onReveal?: () => void
  /** Facts the message box's settings row shows on screen right now (lib/runDetails.ts detailsOmit). */
  omit?: { model?: boolean; permission?: boolean }
}): ReactElement {
  const summaries = useProjectSummaries()
  const setSideTab = useAppStore((s) => s.setSideTab)
  const { summary } = run
  // The wall time and "Started" rows tick on their own: the list re-renders only for real changes.
  const live = !summary.endedAt
  const accessState = summary.quick ? chatAccessState(summary.quick, !!run.sessionChanges) : null
  // One conversation per session chain: the figure covers every session, like the root node on the canvas.
  const chain = chainOf(summaries, summary.id)
  const cost = useChainCost(run)
  const showCost = !costView(cost).empty
  const sessions = chain.length
  // Section 8: what the conversation recorded on the Knowledge tab (every member's harness write rows), engagements only.
  const engagement = projectKindOf(project) === 'engagement'
  // A joined string keeps the selector's result a stable primitive.
  const recordedKey = useAppStore((s) => {
    if (!engagement) return ''
    const sum = { ...EMPTY_BREAKDOWN }
    let partial = false
    for (const m of chain) {
      if (!s.runs[m.id]) partial = true
      const b = recordedBreakdown(s.runs[m.id]?.transcript ?? [])
      sum.items += b.items
      sum.updates += b.updates
      sum.relations += b.relations
      sum.notes += b.notes
      sum.retired += b.retired
    }
    return breakdownKey(sum, partial)
  })
  const breakdown = parseBreakdownKey(recordedKey)
  const recordedPartial = parseBreakdownPartial(recordedKey)
  const recorded = breakdownTotal(breakdown)
  const recordedText = recordedBreakdownText(breakdown)
  // A run window cannot reach the project's Knowledge tab: the run's own Knowledge side tab opens instead (spec 3.3).
  const openRecorded = (runId: string): void => {
    if (isRunWindow()) {
      onReveal?.()
      useAppStore.getState().openRunKnowledge(runId)
      revealKnowledgeTab()
    } else useAppStore.getState().openKnowledgeItem({ projectId: project.id })
  }
  // What the conversation produced (docs/design/outputs.md section 6): every member run, every agent.
  const outputCount = useAppStore((s) => (run.summary.kind === 'work' && !summary.quick ? outputsOfRuns(s.outputsByProject[project.id], chain.map((m) => m.id)).length : 0))
  // A revise request this window sent to any run of the chain, still waiting for the team's version (outputs-2 7).
  const revising = useAppStore((s) => {
    for (const m of chain) {
      const p = s.pendingRevisionsByRun[m.id]
      if (p && p.length > 0) return p[p.length - 1]
    }
    return undefined
  })
  // Agents working now and steps ready to start; both 0 (nothing shown) for runs without staffing data or a plan graph.
  const counts = staffingCounts({ agents: Object.values(run.agents), isWorking: isWorkingAgent, plan: run.plan, hasAssignments: (run.staffing?.assignments.length ?? 0) > 0 })
  const progress = run.plan ? planProgress(run.plan) : undefined
  const auto = autoContinueState({
    status: summary.status,
    plan: run.plan,
    autoContinue: project.autoContinue,
    maxAutoContinues: project.maxAutoContinues,
    kind: summary.kind
  })
  // An ended run shows what its next message uses, as the composer's chip does ("Next message: Plan only").
  const metaPerm = omit?.permission ? null : metaPermission(summary, project)
  const metaMode = metaPerm?.mode ?? null
  const metaNext = metaPerm?.next ?? false
  const metaPrefix = metaNext ? 'Next message: ' : ''
  // A session grant only exists while the session is live; an ended run shows the chip's value as it is.
  const metaEnded = permissionSessionEnded(summary.status)
  const metaTone = metaMode ? permissionTone(metaEnded ? metaMode : modeInForce(summary, metaMode)) : null
  const metaLabel = metaMode ? (metaEnded ? permissionModeName(metaMode) : modeInForceLabel(summary, metaMode)) : ''
  const scheduleName = showHidden(summary.scheduleName ?? '').trim() || 'Scheduled run'
  // The model with its exact id in the title, unless the composer's model switch is on screen.
  const modelId = omit?.model ? '' : (summary.modelSelection?.model ?? '')
  const modelCatalog = useAppStore((s) => (summary.modelSelection ? s.models[summary.modelSelection.connection] : undefined))
  const modelLabel = (modelId && modelCatalog?.find((m) => m.id === modelId)?.label) || friendlyModelName(modelId)
  const planChip = planningChipLabel(summary.planning)
  const costKnown = costView(cost).kind !== 'unknown'
  // The label each fact carries as a row of the Run details popover.
  const key = (word: string): ReactElement => <span className="run-meta-key">{word}</span>
  return (
    <div className="run-meta" data-testid="run-details-list" data-variant="list">
      {modelId && (
        <span className="run-meta-item run-meta-model" data-prio="5" data-testid="run-meta-model" title={`Model ${modelId} via ${connectionLabel(summary.modelSelection?.connection)}${modelLabel !== modelId ? ` (${modelLabel})` : ''}`}>
          <Icon icon={Cpu} size="xs" />
          {key('Model')}
          <span className="run-meta-model-name">{modelLabel}</span>
          {modelLabel !== modelId && <span className="sr-only"> ({modelId})</span>}
        </span>
      )}
      <WallTimeChip startedAt={summary.startedAt} endedAt={summary.endedAt} working={summary.status === 'running' || summary.status === 'starting'} />
      {showCost && (
        <span className="run-meta-item run-meta-cost" data-prio="2" data-testid="run-meta-cost">
          {/* "Cost $0.30"; an unpriced run reads "Cost unknown" (never $0), so the word is not doubled. */}
          {costKnown && <span className="run-meta-cost-word">Cost </span>}
          <Cost value={cost} labelled />
        </span>
      )}
      {!isVirtualProjectId(project.id) && (
        <span className="run-meta-wrap" data-prio="9">
          <TeamFilesPointer projectId={project.id} />
        </span>
      )}
      {summary.kind === 'setup' && (
        <span className="run-meta-item" data-prio="5" data-testid="run-meta-kind">
          {isOrgChangeRun(summary) ? `${ORG_CHANGE_KIND_LABEL} session` : 'Setup session'}
        </span>
      )}
      {summary.scheduleId && (
        <button
          type="button"
          className="run-meta-item run-meta-scheduled"
          data-prio="6"
          data-testid="run-meta-scheduled"
          title={`Started by the schedule ${scheduleName}. Opens Schedules.`}
          onClick={() => useAppStore.getState().openSchedules({ scheduleId: summary.scheduleId })}
        >
          <Icon icon={CalendarClock} size="xs" />
          <span className="run-meta-scheduled-text">Scheduled: {clampLabel(scheduleName, 40)}</span>
          <span className="sr-only">; opens Schedules</span>
        </button>
      )}
      {summary.quick && (
        <>
          <span className="run-meta-item run-meta-folder" data-prio="6" title={summary.quick.scratch ? 'A private scratch folder' : summary.quick.folder}>
            <Icon icon={Folder} size="xs" />
            {quickFolderLabel(summary.quick)}
          </span>
          {accessState && (
            <span className="run-meta-item run-meta-access" data-prio="3" data-testid="run-meta-access" data-state={accessState} title={CHAT_ACCESS_TITLE[accessState]}>
              {CHAT_ACCESS_LABEL[accessState]}
              <span className="sr-only">. {CHAT_ACCESS_TITLE[accessState]}</span>
            </span>
          )}
        </>
      )}
      {summary.kind === 'mcp-assist' && summary.buildWorkspace && (
        <span className="run-meta-item run-meta-folder" data-prio="6" title={summary.buildWorkspace} data-testid="run-meta-workspace">
          <Icon icon={Folder} size="xs" />
          {folderName(summary.buildWorkspace)}
        </span>
      )}
      <span className="run-meta-item run-meta-agents" data-prio="3">
        <Icon icon={Bot} size="xs" />
        {agentCount} agent{agentCount === 1 ? '' : 's'}
      </span>
      {metaMode && (
        // A safety cue: it never folds into the "more" menu. Under pressure it shortens to its icon (data-compact, set by
        // useMetaFold); the words stay in the accessible name and the title.
        <span
          className={`run-meta-item run-meta-permission${metaMode === 'auto' ? ' run-meta-unattended' : ''}`}
          data-prio="1"
          data-compactable=""
          data-testid="run-meta-permission"
          data-mode={metaMode}
          data-next={metaNext ? 'true' : undefined}
          data-tone={metaTone ?? undefined}
          title={`${metaPrefix}${metaLabel}${summary.permissionModeChosen ? ' (this run)' : ''}: ${
            metaMode === 'auto'
              ? "the model's safety check decides each call and asks when unsure. Saved rules never ask."
              : permissionModeHelp(metaMode)
          }`}
        >
          <Icon icon={metaTone === 'danger' ? ShieldOff : metaTone ? ShieldAlert : Shield} size="xs" />
          {key('Permission')}
          <span className="run-meta-permission-text">
            {metaPrefix}
            {metaLabel}
          </span>
          <span className="sr-only">
            {' '}
            (permission mode{summary.permissionModeChosen ? ', this run' : ''})
          </span>
        </span>
      )}
      {(counts.working > 0 || counts.ready > 0) && (
        <span className="run-meta-item run-meta-staffing" data-prio="7" data-testid="run-meta-staffing" title="Agents working now and plan steps ready to start">
          {counts.working > 0 && <span data-testid="run-meta-working">{counts.working} working</span>}
          {counts.ready > 0 && <span data-testid="run-meta-ready">{counts.ready} step{counts.ready === 1 ? '' : 's'} ready</span>}
        </span>
      )}
      {recorded > 0 && (
        <button type="button" className="run-meta-item run-meta-recorded" data-prio="8" data-testid="run-meta-recorded" title={recordedTitle(recordedText, sessions, recordedPartial)} onClick={() => openRecorded(summary.id)}>
          <Icon icon={Database} size="xs" />
          {recordedLabel(recorded, recordedPartial)}
          <span className="sr-only"> ({recordedText}{recordedPartial ? ', at least; some sessions are not loaded' : ''}; opens Knowledge)</span>
        </button>
      )}
      {outputCount > 0 && (
        <button
          type="button"
          className="run-meta-item run-meta-outputs"
          data-prio="4"
          data-testid="run-meta-outputs"
          title={outputsCountLabel(outputCount)}
          onClick={(e) => {
            // The pane is on the stage and needs no dock (outputs-viewer.md 3.4); only the Files tab fallback does.
            if (!outputPaneAvailable()) onReveal?.()
            openOutputInPane(summary.id, null, e.detail === 0)
          }}
        >
          <Icon icon={Files} size="xs" />
          <span className="run-meta-outputs-count">{outputCount}</span>
          <span className="run-meta-outputs-label">{outputCount === 1 ? 'file' : 'files'}</span>
          <span className="sr-only">; shows them beside the conversation</span>
        </button>
      )}
      {revising && (
        <button
          type="button"
          className="run-meta-item run-meta-revision"
          data-prio="5"
          data-testid="run-meta-revision"
          title={chipLabel(showHidden(revising.title))}
          onClick={(e) => {
            if (!outputPaneAvailable()) onReveal?.()
            openOutputInPane(summary.id, revising.outputId, e.detail === 0)
          }}
        >
          <Icon icon={Files} size="xs" />
          <span className="run-meta-revision-text">{chipLabel(showHidden(revising.title))}</span>
          <span className="sr-only">; shows it beside the conversation</span>
        </button>
      )}
      {sessions > 1 && (
        <span className="run-meta-item run-meta-sessions" data-prio="8" data-testid="run-meta-sessions" title="Figures cover every session of this conversation.">
          {sessions} sessions
        </span>
      )}
      {run.plan && progress && (
        <button
          type="button"
          className={`run-meta-item run-meta-steps ${run.plan.status}`}
          data-prio="5"
          data-testid="run-meta-steps"
          title={`Plan ${run.plan.status === 'active' ? 'in progress' : run.plan.status}: ${shortPrompt(run.plan.goal, 300)}. Click to open the plan.`}
          onClick={() => {
            onReveal?.()
            setSideTab('plan')
          }}
        >
          <Icon icon={ClipboardList} size="xs" />
          Plan: {stepsLabel(progress.done, progress.total)}
          {run.plan.status === 'done' && <span className="sr-only"> (plan done)</span>}
          {run.plan.status === 'blocked' && <span className="sr-only"> (plan blocked)</span>}
        </button>
      )}
      <StartedChip startedAt={summary.startedAt} live={live} />
      {auto.active && auto.count > 0 && (
        <span className="run-meta-item run-meta-auto" data-prio="9">
          {auto.count} of {auto.max} auto-continues
        </span>
      )}
      {summary.team === 'single' && !summary.quick && !isVirtualProjectId(summary.projectId) && (
        <span className="run-meta-item" data-prio="6" data-testid="run-meta-ask">
          Ask · one assistant
        </span>
      )}
      {planChip && (
        <span className="run-meta-item run-meta-planning" data-prio="6" data-testid="run-meta-planning" data-planning={summary.planning} title={`${PLANNING_LABEL[summary.planning ?? 'quick']}: ${PLANNING_HELP[summary.planning ?? 'quick']}`}>
          <Icon icon={ListChecks} size="xs" />
          {planChip}
        </span>
      )}
    </div>
  )
}
