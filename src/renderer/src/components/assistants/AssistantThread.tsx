import type { ReactElement } from 'react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { CalendarClock, ChevronLeft, FolderPlus, ShieldCheck } from 'lucide-react'
import { clampLabel } from '../../lib/clampLabel'
import { showHidden } from '../../lib/hiddenChars'
import type { McpInstallOutcome, McpInstallRequest, Project, Proposal, ProposalDecision, RunSummary, VirtualProjectId } from '@shared/types'
import { projectKindOf } from '@shared/defaults'
import { ASSISTANT_REPLY_LABEL, assistantModeLabel, canPromote, newSessionLabel, offersSaveAsProject } from '../../lib/assistants'
import { ASSISTANT_SCREEN_COPY, dayWord, sessionStatus } from '../../lib/assistantHome'
import { CHAT_ACCESS_ANNOUNCEMENT, CHAT_ACCESS_LABEL, CHAT_ACCESS_TITLE, chatAccessState } from '../../lib/chatPermissions'
import { CHAIN_EAGER_MEMBERS, canContinueIn, chainKeyOf, chainOf, continuedByIn, earlierMembersToLoad, endedComposerCopy, needsYou, sessionOpenRunId } from '../../lib/runChains'
import { mergeChainFeed } from '../../lib/transcriptRows'
import { displayRunName } from '../../lib/orgChange'
import { oneLine, permissionTitle, proposalKindLabel } from '../../lib/decisionTitle'
import { defaultDecisionIndex } from '../../lib/needsYou'
import { registerMenuHandler } from '../../lib/menuRegistry'
import { folderName } from '../../lib/paths'
import { runCostInput, sumCosts } from '../../lib/cost'
import { useAppStore, useProjectSummaries, type RunState } from '../../store/useAppStore'
import Composer from '../Composer'
import TranscriptPanel from '../TranscriptPanel'
import { RunStageTabs } from '../RunDetailTabs'
import DecisionTray, { type DecisionItem } from '../DecisionTray'
import { focusIsFree, keysAreHeld, typingElsewhere, whenKeysReleased } from '../DecisionCard'
import PermissionCard from '../PermissionCard'
import QuestionCard from '../QuestionCard'
import RuleRequestCard from '../RuleRequestCard'
import ProposalCard from '../ProposalCard'
import MergeReviewCard from '../MergeReviewCard'
import McpInstallCard from '../McpInstallCard'
import ProposalNextNote from '../proposals/ProposalNextNote'
import { RunHoldCard } from '../canvas/RunHoldCard'
import { LiveModelSwitch } from '../LiveModelSwitch'
import { RunSettingsRow } from '../runSettings/RunSettingsRow'
import { LiveEffortControl } from '../runSettings/LiveEffortControl'
import { LivePermissionMode } from '../runSettings/LivePermissionMode'
import { StaticSetting } from '../runSettings/StaticSetting'
import { Button, buttonClass } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { Cost } from '../ui/Cost'
import { Status } from '../ui/Status'
import { Icon } from '../ui/Icon'
import SaveAsProjectDialog from './SaveAsProjectDialog'
import { useSendKeyGuard } from './useSendKeyGuard'
import { HELPER_MODE_LINE } from './AssistantStartBox'

const HELPER_MODE_NOTE = 'The MCP and Skill assistants keep their own permission mode.'

/**
 * One assistant conversation, opened in place on the Chat or helper screen (Chat.md 3 "Thread"): the header ("‹ Chats",
 * the title, the status word, time and cost, End session, Save as project), the conversation with the stage tabs the run
 * view had (Usage, Logs, Plan, Files and Show thinking stay reachable), the decisions this session waits on, then the box
 * with the live selectors. The conversation is the root agent's merged chain feed, rendered by TranscriptPanel (Markdown
 * and the media parts through the existing safe renderers; nothing is fetched from a provider URL).
 *
 * Safety kept from the run view: only Send (or Enter) sends; choosing a model, effort or mode never sends; a decision card
 * never takes focus from a field the user is typing in (focusDecision); Stop interrupts the turn only.
 */
export default function AssistantThread({ id, project, runId, onBack }: { id: VirtualProjectId; project: Project; runId: string; onBack: (runId: string) => void }): ReactElement {
  const copy = ASSISTANT_SCREEN_COPY[id]
  const run = useAppStore((s) => s.runs[runId])
  const allRuns = useAppStore((s) => s.runs)
  const sendMessage = useAppStore((s) => s.sendMessage)
  const continueRun = useAppStore((s) => s.continueRun)
  const interrupt = useAppStore((s) => s.interrupt)
  const stopRun = useAppStore((s) => s.stopRun)
  const decide = useAppStore((s) => s.decide)
  const decideProposal = useAppStore((s) => s.decideProposal)
  const answerQuestion = useAppStore((s) => s.answerQuestion)
  const decideRules = useAppStore((s) => s.decideRules)
  const decideMerge = useAppStore((s) => s.decideMerge)
  const openRun = useAppStore((s) => s.openRun)
  const openDraft = useAppStore((s) => s.openDraft)
  const focusComposer = useAppStore((s) => s.focusComposer)
  const setSideTab = useAppStore((s) => s.setSideTab)
  const composerFocusToken = useAppStore((s) => s.composerFocusToken)
  const loadChain = useAppStore((s) => s.loadChain)
  const loadEarlierSessions = useAppStore((s) => s.loadEarlierSessions)
  const pendingFocus = useAppStore((s) => s.pendingDecisionFocus === runId)
  const clearDecisionFocus = useAppStore((s) => s.clearDecisionFocus)
  const historyLoaded = useAppStore((s) => s.historyByProject[project.id] !== undefined)
  const summaries = useProjectSummaries()
  const chainSummaries = useMemo(() => chainOf(summaries, runId), [summaries, runId])
  const chainIds = useMemo(() => {
    const ids = chainSummaries.map((r) => r.id).reverse()
    return ids.length > 0 ? ids : [runId]
  }, [chainSummaries, runId])
  const continueIntent = useAppStore((s) => s.continueIntent === chainIds[0])
  const chainLimit = useAppStore((s) => s.chainLoadLimit[chainIds[chainIds.length - 1]] ?? CHAIN_EAGER_MEMBERS)
  const [stageThinking, setStageThinking] = useState(false)
  const [sessionBlock, setSessionBlock] = useState<{ message: string; runId: string } | null>(null)
  const [pickedDecision, setPickedDecision] = useState<string | null>(null)
  const [dismissedInstalls, setDismissedInstalls] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [said, setSaid] = useState<{ text: string; n: number }>({ text: '', n: 0 })
  const say = useCallback((text: string) => setSaid((s) => ({ text, n: s.n + 1 })), [])
  const decisionsRef = useRef<HTMLElement>(null)
  const voiceCanvas = useRef<HTMLDivElement>(null)
  const loadEarlierRef = useRef<HTMLDivElement>(null)
  const guard = useSendKeyGuard()
  const endHelpId = useId()

  // Earlier sessions of this conversation load lazily (only the newest members at first, the rest behind "Load earlier").
  const chainMemberKey = chainIds.join(',')
  useEffect(() => {
    void loadChain(runId)
  }, [runId, chainMemberKey, historyLoaded, loadChain])
  useEffect(() => {
    if (continueIntent) useAppStore.setState({ continueIntent: null })
  }, [continueIntent])
  // Per-run local state starts clean when the viewed run changes (a continue keeps the conversation).
  const prevRunId = useRef(runId)
  useEffect(() => {
    if (prevRunId.current === runId) return
    prevRunId.current = runId
    setSessionBlock(null)
    setPickedDecision(null)
    setDismissedInstalls({})
  }, [runId])

  const members = useMemo(() => [...chainIds].reverse().map((rid) => allRuns[rid]).filter((r): r is RunState => !!r), [chainIds, allRuns])
  const upto = useMemo(() => {
    const at = members.findIndex((m) => m.summary.id === runId)
    return at >= 0 ? members.slice(0, at + 1) : run ? [run] : []
  }, [members, runId, run])
  const feed = useMemo(
    () =>
      mergeChainFeed(
        upto.map((m) => ({
          summary: m.summary,
          entries: m.transcript.filter((e) => e.agentId === (Object.values(m.agents).find((a) => a.parentId === null)?.id ?? 'root'))
        }))
      ),
    [upto]
  )
  const earlierToLoad = useMemo(() => {
    const at = chainSummaries.findIndex((m) => m.id === runId)
    const uptoViewed = at >= 0 ? chainSummaries.slice(0, at + 1) : chainSummaries
    return earlierMembersToLoad(uptoViewed, (rid) => !!allRuns[rid], Math.max(0, chainLimit - (chainSummaries.length - uptoViewed.length)))
  }, [chainSummaries, allRuns, chainLimit, runId])

  // The Chat access chip turning to "changes allowed this session" is said once, never on mount.
  const accessState = run?.summary.quick ? chatAccessState(run.summary.quick, !!run.sessionChanges) : null
  const lastAccess = useRef({ runId, state: accessState })
  useEffect(() => {
    const prev = lastAccess.current
    if (prev.runId === runId && accessState === 'session' && prev.state !== 'session') say(CHAT_ACCESS_ANNOUNCEMENT)
    lastAccess.current = { runId, state: accessState }
  }, [runId, accessState, say])

  // Every open decision as one card, from the same lists and the same cards as the run view (P3's cards, placed, not edited).
  const decisionItems: DecisionItem[] = []
  const openInstalls = run?.mcpInstalls ?? []
  const resolvedInstalls = Object.values(run?.mcpResolved ?? {}).filter((r) => !dismissedInstalls[r.request.id])
  if (run) {
    const who = (agentId: string): string => run.agents[agentId]?.name ?? 'An agent'
    const short = (t: string, n = 40): string => {
      const c = Array.from(oneLine(t, 10_000))
      return c.length > n ? `${c.slice(0, n - 1).join('')}…` : c.join('')
    }
    const trackProposal = async (p: Proposal, d: ProposalDecision): Promise<void> => {
      await decideProposal(p.id, d)
    }
    const cardItems: { request: McpInstallRequest; outcome?: McpInstallOutcome }[] = [
      ...openInstalls.map((request) => ({ request })),
      ...resolvedInstalls.map((r) => ({ request: r.request, outcome: r.outcome }))
    ]
    decisionItems.push(
      ...(run.ruleRequests ?? []).map((r) => ({ key: r.id, label: `Rules: ${short(r.rules.join(', '))}`, node: <RuleRequestCard runId={runId} request={r} who={who(r.agentId)} onDecide={(d) => decideRules(r.id, d)} /> })),
      ...(run.questions ?? []).map((q) => ({ key: q.id, label: `Question: ${short(q.question)}`, node: <QuestionCard runId={runId} question={q} who={who(q.agentId)} onAnswer={(a) => answerQuestion(q.id, a)} /> })),
      ...run.proposals.map((p) => ({
        key: p.id,
        label: `${proposalKindLabel(p.kind, projectKindOf(project))}: ${short(p.title)}`,
        node: <ProposalCard runId={runId} who={who(p.agentId)} agentId={p.agentId} proposal={p} currentRoles={project.roles} onDecide={(d) => trackProposal(p, d)} />
      })),
      ...(run.mergeReviews ?? []).map((m) => ({ key: m.id, label: `Merge ${short(m.agentName, 24)}`, node: <MergeReviewCard runId={runId} review={m} onDecide={(d) => decideMerge(m.id, d)} /> })),
      ...run.permissions.map((p) => ({ key: p.id, label: short(permissionTitle(p.toolName, p.input)), node: <PermissionCard runId={runId} request={p} who={who(p.agentId)} onDecide={(d) => decide(p.id, d)} /> })),
      ...cardItems.map((it) => ({
        key: it.request.id,
        label: `Install ${short(it.request.spec.name, 28)}`,
        node: <McpInstallCard runId={runId} request={it.request} agentName={who(it.request.agentId)} resolved={it.outcome} onDismiss={() => setDismissedInstalls((d) => ({ ...d, [it.request.id]: true }))} />
      }))
    )
  }
  const isRecord = (key: string): boolean => resolvedInstalls.some((r) => r.request.id === key)
  decisionItems.sort((a, b) => Number(isRecord(b.key)) - Number(isRecord(a.key)))
  const pickedAt = decisionItems.findIndex((d) => d.key === pickedDecision)
  const selectedDecision = pickedAt >= 0 ? pickedAt : defaultDecisionIndex(decisionItems.map((d) => d.key), isRecord)
  const shownKey = decisionItems[selectedDecision]?.key ?? null
  const pinShown = (): void => {
    if (shownKey && shownKey !== pickedDecision) setPickedDecision(shownKey)
  }
  // One short polite line when a new decision arrives (never for what was open when the conversation was opened).
  const decisionKeys = decisionItems.filter((d) => !isRecord(d.key)).map((d) => `${d.key}\n${d.label}`)
  const decisionKeyList = decisionKeys.join('\u0000')
  const seenDecisions = useRef<{ runId: string; keys: Set<string> } | null>(null)
  useEffect(() => {
    const prior = seenDecisions.current
    const now = new Set(decisionKeys)
    seenDecisions.current = { runId, keys: now }
    if (!prior || prior.runId !== runId) return
    const fresh = decisionKeys.find((k) => !prior.keys.has(k))
    if (fresh) say(`New decision: ${fresh.slice(fresh.indexOf('\n') + 1)}`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decisionKeyList, runId])

  // Focus the first decision button. While a key that started the jump is still down, focus rests on the region; the button
  // takes it after the key-up, and only when focus is still on the opener or the region (never out of a text field).
  const cancelLateFocus = useRef<(() => void) | null>(null)
  useEffect(() => () => cancelLateFocus.current?.(), [])
  // `explicit`: the user asked for it (Ctrl+. / Alt+D, the menu's Go to decision), so it may leave the box; the automatic
  // jump (a Needs you request) never takes focus from a field the user is typing in (Reviewer M2).
  const focusDecision = useCallback((explicit = false): void => {
    const region = decisionsRef.current
    if (!region) return
    cancelLateFocus.current?.()
    cancelLateFocus.current = null
    const take = (): void => {
      const details = region.querySelector<HTMLElement>('.decision-card[data-focus-details="true"] .decision-details')
      const foldedDetails = details && details.offsetParent !== null && details.getAttribute('aria-expanded') !== 'true' ? details : null
      const target = foldedDetails ?? region.querySelector<HTMLElement>('.decision-footer .btn.primary:not([disabled])') ?? region.querySelector<HTMLElement>('button:not([disabled]), textarea, input, select') ?? region
      target.focus()
      target.scrollIntoView?.({ block: 'nearest' })
    }
    if (!keysAreHeld()) {
      if (!explicit && typingElsewhere(region)) return
      take()
      return
    }
    const opener = document.activeElement
    region.focus({ preventScroll: true })
    cancelLateFocus.current = whenKeysReleased(() => {
      cancelLateFocus.current = null
      if (!region.isConnected || typingElsewhere(region) || !focusIsFree(document.activeElement, document.body, [opener, region])) return
      take()
    })
  }, [])
  // A jump from Needs you (Inbox, the sidebar bell) names this run: show its decision, then move focus into it.
  useEffect(() => {
    if (!pendingFocus) return
    const request = useAppStore.getState().pendingDecisionRequest
    if (request) setPickedDecision(request)
    const t = setTimeout(() => {
      focusDecision()
      clearDecisionFocus()
    }, request ? 60 : 0)
    return () => clearTimeout(t)
  }, [pendingFocus, clearDecisionFocus, focusDecision])
  // Ctrl+. or Alt+D (and the application menu's Go to decision) jump to the pending decision.
  const hasDecision = decisionItems.length > 0
  const hasDecisionRef = useRef(hasDecision)
  hasDecisionRef.current = hasDecision
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const jump = (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && e.key === '.') || (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && e.key.toLowerCase() === 'd')
      if (!jump || e.repeat) return
      e.preventDefault()
      if (hasDecisionRef.current) focusDecision(true)
      else say('No decision is waiting on this run.')
    }
    window.addEventListener('keydown', onKey)
    const off = registerMenuHandler('go-to-decision', () => {
      if (!hasDecisionRef.current) return 'No decision is waiting on this run.'
      focusDecision(true)
    })
    return () => {
      window.removeEventListener('keydown', onKey)
      off()
    }
  }, [focusDecision, say])

  const summary = run?.summary
  const status = summary?.status ?? 'finished'
  const sessionOpen = status === 'running' || status === 'idle' || status === 'starting'
  const canContinue = canContinueIn(chainSummaries, runId)
  const newestRun = chainSummaries[chainSummaries.length - 1]
  const successor = !sessionOpen ? continuedByIn(chainSummaries, runId) : undefined
  const canSave = !!summary && !sessionOpen && offersSaveAsProject(summary)
  const promote = summary ? canPromote(summary) : { ok: false, reason: undefined }
  // Application menu: Save chat as project, while it applies.
  const promoteRef = useRef(promote)
  promoteRef.current = promote
  useEffect(() => {
    if (!canSave) return undefined
    return registerMenuHandler('save-chat-as-project', () => {
      const p = promoteRef.current
      if (!p.ok) return p.reason ?? 'This chat cannot be saved as a project.'
      setSaving(true)
    })
  }, [canSave])

  if (!run || !summary) return <div className="chat-col chat-thread-col" data-testid="run-conversation" />

  const sendMode: 'reply' | 'continue' | 'new' = sessionOpen ? 'reply' : canContinue ? 'continue' : 'new'
  const endedCopy = sendMode === 'reply' ? undefined : endedComposerCopy(summary, { continuable: canContinue, cutWhile: run.cutWhile, errorShown: !!summary.error })
  const openCards = (run.ruleRequests?.length ?? 0) + (run.questions?.length ?? 0) + run.proposals.length + (run.mergeReviews?.length ?? 0) + run.permissions.length + (run.mcpInstalls?.length ?? 0)
  const modeLabel =
    sendMode === 'reply' ? assistantModeLabel({ status, openCards }) : status === 'paused' && sendMode === 'continue' ? 'Paused at a usage limit. Send to continue with its memory.' : (endedCopy?.modeLabel ?? '')
  const placeholder = sendMode === 'reply' ? ASSISTANT_REPLY_LABEL : (endedCopy?.placeholder ?? '')
  const rootAgent = Object.values(run.agents).find((a) => a.parentId === null)
  const first = chainSummaries[0] ?? summary
  const state = sessionStatus(summary, needsYou(run))
  const chainCost = sumCosts((chainSummaries.length > 0 ? chainSummaries : [summary]).map((m) => runCostInput(allRuns[m.id]?.summary ?? m)))
  const chat = id === 'quick'
  // Untrusted (a schedule's name): hidden characters shown, rendered as text.
  const scheduleName = showHidden(summary.scheduleName ?? '').trim() || 'Scheduled run'

  // A main-owned change (model switch, permission mode, effort) comes back as a RunSummary and no event: put it in the store.
  const onLiveRunChanged = (next: RunSummary): void => {
    if (next.id !== runId) {
      void openRun(next.id).then(() => focusComposer())
      return
    }
    useAppStore.setState((st) => {
      const current = st.runs[next.id]
      return current ? { runs: { ...st.runs, [next.id]: { ...current, summary: next } } } : {}
    })
  }
  const modelOnly = sendMode === 'new'
  const loadEarlierRow =
    earlierToLoad > 0 && feed[0]?.kind !== 'omitted' ? (
      <div className="chain-load-earlier" ref={loadEarlierRef}>
        <Button
          variant="ghost"
          size="sm"
          testId="chain-load-earlier"
          onClick={() => {
            if (loadingEarlier) return
            setLoadingEarlier(true)
            const host = loadEarlierRef.current?.closest<HTMLElement>('.conversation-list, .transcript')
            void loadEarlierSessions(runId).finally(() => {
              setLoadingEarlier(false)
              requestAnimationFrame(() => {
                if (!host?.isConnected || host.contains(document.activeElement)) return
                if (host.tabIndex < 0) host.tabIndex = -1
                host.focus({ preventScroll: true })
              })
            })
          }}
        >
          {loadingEarlier ? 'Loading earlier sessions…' : `Load earlier sessions (${earlierToLoad})`}
        </Button>
      </div>
    ) : null

  return (
    <div className="chat-col chat-thread-col" data-testid="chat-thread" data-run={runId} data-chain={chainKeyOf(summaries, runId)}>
      <header className="chat-head">
        <button type="button" className={buttonClass('ghost', 'sm', 'chat-back')} data-testid="assistant-back" onClick={() => onBack(runId)}>
          <Icon icon={ChevronLeft} size="sm" />
          {copy.backLabel}
        </button>
        <h2 className="chat-title" title={displayRunName(first)}>
          {displayRunName(first)}
        </h2>
        <Status state={state.state} testId="chat-status">
          {state.word}
        </Status>
        {accessState && (
          <span data-testid="run-meta-access" data-state={accessState} title={CHAT_ACCESS_TITLE[accessState]}>
            <Chip as="span" tone={accessState === 'asks' ? 'neutral' : 'needs'}>
              {CHAT_ACCESS_LABEL[accessState]}
              <span className="sr-only">. {CHAT_ACCESS_TITLE[accessState]}</span>
            </Chip>
          </span>
        )}
        {summary.scheduleId && (
          <button
            type="button"
            className={buttonClass('ghost', 'sm', 'chat-head-scheduled')}
            data-testid="run-meta-scheduled"
            title={`Started by the schedule ${scheduleName}. Opens Schedules.`}
            onClick={() => useAppStore.getState().openSchedules({ scheduleId: summary.scheduleId })}
          >
            <Icon icon={CalendarClock} size="xs" />
            Scheduled: {clampLabel(scheduleName, 40)}
            <span className="sr-only">; opens Schedules</span>
          </button>
        )}
        {summary.kind === 'mcp-assist' && summary.buildWorkspace && (
          <span data-testid="run-meta-workspace" title={summary.buildWorkspace}>
            <Chip as="span">Workspace {folderName(summary.buildWorkspace)}</Chip>
          </span>
        )}
        <span className="chat-head-spacer" />
        <span className="chat-head-meta" data-testid="chat-meta">
          {dayWord(summary.endedAt ?? summary.startedAt)} · <Cost value={chainCost} labelled />
        </span>
        {sessionOpen && (
          <>
            <Button size="sm" variant="ghost" onClick={() => void stopRun()} title="Optional. Stops the session and all its agents." ariaDescribedBy={endHelpId}>
              End session
            </Button>
            <span id={endHelpId} className="sr-only">
              Optional. Stops the session and all its agents.
            </span>
          </>
        )}
        {canSave &&
          (promote.ok ? (
            <Button size="sm" icon={FolderPlus} testId="run-save-as-project" title="Save this chat as a project in its folder" onClick={() => setSaving(true)}>
              Save as project
            </Button>
          ) : (
            <span className="chat-head-disabled" title={promote.reason}>
              <Button size="sm" icon={FolderPlus} testId="run-save-as-project" disabled ariaDescribedBy={`${endHelpId}-why`}>
                Save as project
              </Button>
              <span id={`${endHelpId}-why`} className="sr-only">
                {promote.reason}
              </span>
            </span>
          ))}
      </header>

      <div className="chat-thread-body" data-testid="run-conversation" ref={voiceCanvas}>
        <RunStageTabs
          runId={runId}
          agent={rootAgent}
          logs={run.logs ?? []}
          conversation={<TranscriptPanel variant="conversation" runId={runId} tagRunId={chainIds[chainIds.length - 1]} agent={rootAgent} entries={[]} feed={feed} lead={loadEarlierRow} logs={[]} showThinking={stageThinking} />}
          thinking={{ checked: stageThinking, onChange: setStageThinking }}
          onReply={() => say('New reply in the conversation')}
        />
      </div>

      <ProposalNextNote runId={summary.id} />
      {/* Named (a region) only while it holds a decision, so an empty landmark is never announced. */}
      <section className="chat-decisions" ref={decisionsRef} tabIndex={-1} aria-label={hasDecision ? 'Decisions' : undefined} data-testid="chat-decisions">
        <RunHoldCard runId={runId} canContinue={canContinue} sessionOpen={sessionOpen} onAnswer={() => focusComposer()} onShowPlan={() => setSideTab('plan')} onSwitchModel={() => document.querySelector<HTMLElement>('[data-testid="live-settings-bar"] button')?.focus()} />
        <DecisionTray items={decisionItems} selected={selectedDecision} onSelect={(i) => setPickedDecision(decisionItems[i].key)} onPin={pinShown} />
      </section>

      <div className="chat-live-box" onKeyDownCapture={guard}>
        {/* [branch, bar]: the bar keeps one stable position after the branch, so a model switch in flight that ends the session
            and swaps the composer for the ended line never remounts the picker (e2e/model-switch.mjs). */}
        {successor && newestRun && newestRun.id !== runId ? (
          <div className="chat-ended" data-testid="composer-superseded">
            <p className="chat-ended-text">This conversation continues in {displayRunName(newestRun)}.</p>
            <Button size="sm" testId="go-to-latest" onClick={() => void openRun(newestRun.id).then(() => focusComposer())}>
              Go to latest
            </Button>
          </div>
        ) : sendMode === 'new' ? (
          <div className="chat-ended" data-testid="assistant-ended">
            <p className="chat-ended-text">{chat ? 'This chat has ended.' : 'This session has ended.'}</p>
            <Button size="sm" testId="assistant-new-session" onClick={() => openDraft()}>
              {newSessionLabel(id)}
            </Button>
          </div>
        ) : (
          <Composer
            voiceCanvas={voiceCanvas}
            voiceRunId={sendMode === 'reply' && !openCards && !summary.hold ? runId : undefined}
            form="compact"
            iconSend
            draftKey={chainIds[chainIds.length - 1]}
            modeLabel={modeLabel}
            primaryLabel="Send"
            placeholder={placeholder}
            focusToken={composerFocusToken}
            autoFocus={continueIntent}
            stop={
              sendMode === 'reply' && status === 'running'
                ? {
                    label: 'Stop',
                    onStop: () => {
                      void interrupt().then(
                        () => say('Stopped'),
                        () => say('Could not stop the reply.')
                      )
                    }
                  }
                : undefined
            }
            notices={
              <>
                {endedCopy?.notice && (
                  <div className="composer-notice cut" data-testid="composer-cut-notice">
                    {endedCopy.notice}
                  </div>
                )}
                {sessionBlock && (
                  <div className="composer-notice" role="alert">
                    {sessionBlock.message}
                    <button type="button" className={buttonClass('link', 'sm')} onClick={() => void openRun(sessionBlock.runId)}>
                      Open that run
                    </button>
                  </div>
                )}
              </>
            }
            onSubmit={async (text, images) => {
              setSessionBlock(null)
              setSideTab('transcript')
              if (sendMode === 'reply') await sendMessage(text, images)
              else await continueRun(runId, text, images)
            }}
            onFail={(err) => {
              const message = err instanceof Error ? err.message : ''
              const liveId = sessionOpenRunId(message)
              if (!liveId) return false
              setSessionBlock({ message: message.replace(/^(Error invoking remote method '[^']*': )?(Error: )?/, ''), runId: liveId })
              return true
            }}
          />
        )}
        {!successor && (
          <div className="chat-live-bar" data-testid="live-settings-bar">
            <RunSettingsRow surface="live">
              <LiveModelSwitch key={runId} inRow run={summary} onRunChanged={onLiveRunChanged} />
              {!modelOnly && <LiveEffortControl key={`effort:${runId}`} run={summary} project={project} onRunChanged={onLiveRunChanged} />}
              {!modelOnly &&
                (chat ? (
                  <LivePermissionMode key={`mode:${runId}`} run={summary} project={project} onRunChanged={onLiveRunChanged} />
                ) : (
                  <StaticSetting label="Permissions" value="Set by the helper" title={HELPER_MODE_NOTE} testId="run-permission-static" note={HELPER_MODE_NOTE} icon={ShieldCheck} />
                ))}
            </RunSettingsRow>
            {!chat && !modelOnly && (
              <p className="chat-hint" data-testid="helper-mode-note">
                {HELPER_MODE_LINE}
              </p>
            )}
          </div>
        )}
      </div>
      {/* Always mounted; a repeated sentence still changes (a trailing no-break space on every other line). */}
      <p className="sr-only" role="status" aria-live="polite" data-testid="tray-announce">
        {said.text ? `${said.text}${said.n % 2 ? ' ' : ''}` : ''}
      </p>
      {saving && <SaveAsProjectDialog summary={summary} onClose={() => setSaving(false)} />}
    </div>
  )
}
