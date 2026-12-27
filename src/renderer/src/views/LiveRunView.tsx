import { useViewMotion } from '../lib/useViewMotion'
import type { CSSProperties, ReactElement } from 'react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ReactFlow,
  MarkerType,
  getViewportForBounds,
  useReactFlow,
  useViewportStore,
  ReactFlowProvider,
  type Edge,
  type FitViewOptions,
  type NodeChange,
  type NodeMouseHandler,
  type OnNodesChange
} from '@xyflow/react'
import { CanvasBackdrop } from '../components/canvas/CanvasBackdrop'
import { CanvasMinimap } from '../components/canvas/CanvasMinimap'
import { OfficeScene, type OfficeSceneHandle } from '../components/canvas/office/OfficeScene'
import { FactoryScene, type FactorySceneHandle } from '../components/canvas/factory/FactoryScene'
import type { FactoryAgentInput } from '../lib/factory/types'
import { factoryAgent } from '../lib/factory/agentView'
import { officeAgentView } from '../lib/office/agentView'
import { runRoleColor } from '../lib/runRoster'
import { connectionLabel } from '../lib/connectionLabel'
import { useProjectRunProvider } from '../lib/useProjectRunProvider'
import { openNewRunWith } from '../components/home/startRun'
import { withOfficeDepartments } from '../lib/office/departments'
import { CanvasViewMenu } from '../components/canvas/CanvasViewMenu'
import { useVoiceState } from '../components/voice/voiceSession'
import { VoiceConversation } from '../components/voice/VoiceConversation'
import type { VoiceLaunch, VoiceSurface } from '../components/voice/voiceLaunch'
import { planToolbar, type ToolbarInput, type ToolbarPlan } from '../lib/canvasToolbar'
import { CanvasThemeMenu } from '../components/canvas/CanvasThemeMenu'
import { PlanStrip } from '../components/canvas/PlanStrip'
import { RunHoldCard } from '../components/canvas/RunHoldCard'
import AgentFocus from '../components/canvas/AgentFocus'
import { agentCounts, matchesAgentFilter, waitingAgentIds, type AgentFilterValue } from '../lib/canvasAgents'
import { onAgentFinder, openAgentFinder, RunStageTabs } from '../components/RunDetailTabs'
import { LiveRunContext } from '../components/live/liveRunContext'
import { saveCanvas } from '../lib/canvasSettings'
import { CANVAS_EDGE_TYPES } from '../components/canvas/RadialEdge'
import { STATION_CORNER_RADIUS, STATION_LINE_WIDTH } from '../lib/canvasShapes'
import { EDGE_TYPE, HEX_GAP, HEX_TILE, agentNodeSize, beginCanvasGlide, breatheIndex, edgeStroke, fitMs, groupNodeSize, handlesFor, isScenePresentation, reportingLineRole, ringStepFor, useCanvasOptions, useNodeArrival, useNodeDims, usesScenePalette, useReducedMotion } from '../lib/canvas'
import { zoomEaseMs } from '../lib/zoomMotion'
import { isLayoutMoving, onLayoutSettled } from '../lib/layoutMotion'
import { isWorkingAgent } from '../lib/agentActivity'
import type { AgentInstance, CanvasNodeStyle, McpInstallOutcome, McpInstallRequest, Project, Proposal, ProposalDecision, ProposalKind, RunOutput, RunSummary } from '@shared/types'
import { assistantModeLabel, ASSISTANT_REPLY_LABEL, hasRunSidePanel, runLayoutFor, speaksAsAssistant } from '../lib/assistants'
import { chainCanvas, earlierLabel, isEarlierKey } from '../lib/chainView'
import { foldFinished, groupParentOf, isSettledAt, nextSettleAt, settleTimerDelay } from '../lib/foldFinished'
import { agentFeed } from '../lib/agentTranscript'
import { displayRunName, isOrgChangeRun, orgChangeBannerTitle, setupBannerShows } from '../lib/orgChange'
import { registerMenuHandler, runMenuAction } from '../lib/menuRegistry'
import McpInstallCard from '../components/McpInstallCard'
import { ChevronLeft, ChevronRight, Info, MessageSquare, Minus, Network, PanelRightClose, Plus } from 'lucide-react'
import { Icon } from '../components/ui/Icon'
import { Popover } from '../components/ui/Popover'
import { readDrawerCollapsed, writeDrawerCollapsed, detailsOmit } from '../lib/runDetails'
import '../styles/live.css'
import { Banner } from '../components/ui/Banner'
import { IconButton } from '../components/ui/IconButton'
import { Chip } from '../components/ui/Chip'
import PermissionCard from '../components/PermissionCard'
import { focusIsFree, keysAreHeld, typingElsewhere, whenKeysReleased } from '../components/DecisionCard'
import DecisionTray, { type DecisionItem } from '../components/DecisionTray'
import { oneLine, permissionTitle, proposalKindLabel } from '../lib/decisionTitle'
import { projectKindOf, showThinkingOn } from '@shared/defaults'
import { defaultDecisionIndex } from '../lib/needsYou'
import RunActions, { RunDetailsActions } from '../components/RunActions'
import SaveAsProjectDialog from '../components/assistants/SaveAsProjectDialog'
import RunMeta, { RunMetaAnnouncer, RunSentence } from '../components/RunMeta'
import ProposalNextNote from '../components/proposals/ProposalNextNote'
import { useCssVar } from '../lib/useCssVar'
import { activeRun, newRunDraftKey, useAppStore, useProjectSummaries, type RunState } from '../store/useAppStore'
import { Button, buttonClass } from '../components/ui/Button'
import { CHAIN_EAGER_MEMBERS, canContinueIn, chainKeyOf, chainOf, continuedByIn, earlierMembersToLoad, endedComposerCopy, sessionOpenRunId } from '../lib/runChains'
import { AgentNode, type AgentFlowNode } from '../components/AgentNode'
import { messageSides, msgHandleId, type PlacedBox } from '../lib/canvasShapes'
import { fitOptions, legacyFitPadding } from '../lib/canvasFit'
import { DoneGroupNode, groupId, type DoneGroupFlowNode } from '../components/DoneGroupNode'
import type { FinishedGroup } from '../components/FinishedList'
import TranscriptPanel, { type StreamLine } from '../components/TranscriptPanel'
import ProposalCard from '../components/ProposalCard'
import QuestionCard from '../components/QuestionCard'
import RuleRequestCard from '../components/RuleRequestCard'
import MergeReviewCard from '../components/MergeReviewCard'
import { FrameProvider, useFrameAnnounce } from '../components/layout/frameAnnounce'
import { LiveDock, type DockReport } from '../components/live/LiveDock'
import { specialistSignal } from '../lib/sessionSpecialists'
import { DECISIONS_COMPACT_BELOW, DECISIONS_COMPACT_MARGIN, dockStateOf } from '../lib/liveDock'
import { stoppedAtLimit } from '../lib/runHold'
import { decisionsShown, interruptedText, lastBeforeIsYours, streamMarks } from '../lib/liveStream'
import { showsAgentsTab } from '../lib/runTabs'
import { useAnsweredEntries } from '../lib/inboxAnswered'
import RunTabs from '../components/RunTabs'
import NewRunPage from '../components/NewRunPage'
import Composer from '../components/Composer'
import { LiveModelSwitch } from '../components/LiveModelSwitch'
import { RunSettingsRow } from '../components/runSettings/RunSettingsRow'
import { LiveEffortControl } from '../components/runSettings/LiveEffortControl'
import { GoalReadOnly } from '../components/runSettings/GoalControl'
import { LivePreferences } from '../components/LivePreferences'
import { LivePermissionMode } from '../components/runSettings/LivePermissionMode'
import { liveGoal } from '../lib/runSettings'
import { VOLUME, initials, layoutCanvas, leadTally, usesVolumeLayout, volumeLayout, volumeRoles, type LayoutItem } from '../lib/layout'
import { drawingEdgeIds } from '../lib/lineDraw'
import { foldAtLeast, refoldable } from '../lib/liveFold'
import { agentLabel, normalizeParents } from '../lib/agentTree'
import OutputPane from '../components/outputs/pane/OutputPane'
import { addPeekArrival, OutputPeek, type PeekArrival } from '../components/outputs/pane/OutputPeek'
import { openOutputInPane } from '../components/outputs/pane/openOutputPane'
import { revealOutputsTab } from '../components/outputs/revealOutputsTab'

const nodeTypes = { agent: AgentNode, 'done-group': DoneGroupNode }
const LIVE_STATES = new Set(['starting', 'thinking', 'tool', 'delegating', 'waiting'])
/** The "Hide finished agents" switch (View menu); on by default. */
const COLLAPSE_KEY = 'orgai.collapseFinished'
/** An agent-to-agent message stays drawn this long. */
const MESSAGE_EDGE_MS = 12_000
/** Neutral role colour used when a role has none; resolved from a token at render time (React Flow cannot take var()). */
const NEUTRAL_ROLE_TOKEN = '--text-tertiary'

/**
 * Fit-to-view options. A stage under 300 px tall keeps nodes readable: zoom stays at 0.8 or more and the chart pans.
 * The radial layout fits with less padding. The drawer floats over the chart's top-left: the fit keeps the chart below it.
 */
function fitOpts(o: { duration: number }): FitViewOptions {
  const style = document.querySelector('.live-stage .agent-node[data-style]')?.getAttribute('data-style') as CanvasNodeStyle | null | undefined
  const stage = document.querySelector('.live-stage')
  const drawer = document.querySelector('.live-drawer[data-float="over"]')
  const topInset = stage && drawer ? drawer.getBoundingClientRect().bottom - stage.getBoundingClientRect().top + 8 : 0
  return fitOptions({
    stageHeight: stage?.clientHeight ?? 1000,
    radial: !!document.querySelector('.live-stage .react-flow[data-layout="radial"]'),
    nodeStyle: style ?? undefined,
    duration: o.duration,
    topInset
  })
}

/** The canvas controls, shared by the drawer's buttons, the canvas keys and the application menu handlers. */
function zoomInCanvas(rf: { zoomIn: (o?: { duration: number }) => unknown }, reduced: boolean): void {
  void rf.zoomIn({ duration: zoomEaseMs(reduced) })
}
function zoomOutCanvas(rf: { zoomOut: (o?: { duration: number }) => unknown }, reduced: boolean): void {
  void rf.zoomOut({ duration: zoomEaseMs(reduced) })
}
function fitCanvas(rf: { fitView: (o?: FitViewOptions) => unknown }, reduced: boolean): void {
  void rf.fitView(fitOpts({ duration: fitMs(reduced) }))
}

/** A message edge glows (Starfield) and is marked fresh for this long. */
const MESSAGE_FRESH_MS = 1500

type CanvasNode = AgentFlowNode | DoneGroupFlowNode

/** The "Fold N finished" pill under a lead the user unfolded. */
const refoldId = (key: string): string => `refold:${key}`

/** The fold's name for an agent (handle first, as its node shows it), or undefined when it is not known. */
function lookupLabel(a: AgentInstance | undefined): string | undefined {
  return a ? agentLabel(a) : undefined
}

function readCollapsePref(): boolean {
  try {
    return localStorage.getItem(COLLAPSE_KEY) !== 'off'
  } catch {
    return true
  }
}

/**
 * The project's run workspace (docs/design/app-design-system/pages/Live.md): the session tabs on top, then either one
 * run (context row, canvas, side panel, message box) or the blank New run page. The view is keyed by the run's session
 * chain, so a continue keeps it mounted; per-run local state resets when the viewed run changes. Chat and the helpers
 * have their own view (views/ChatView.tsx); a project-scope helper session still opens here.
 */
export default function LiveRunView({ project }: { project: Project }): ReactElement {
  const runId = useAppStore((s) => activeRun(s)?.summary.id)
  const panel = useRef<HTMLDivElement>(null)
  const [intent, setIntent] = useState<VoiceLaunch>()
  const [surface, setSurface] = useState<VoiceSurface>()
  const [voiceNotice, setVoiceNotice] = useState('')
  const mayContinue = useAppStore(s => {
    const run = activeRun(s)
    return !run || (['starting', 'running', 'idle'].includes(run.summary.status) && !run.summary.hold)
  })
  const entry = intent?.projectId === project.id && intent.runId === runId && mayContinue ? intent : undefined
  const closeJarvis = useCallback(() => {
    setIntent(undefined)
    setSurface(undefined)
  }, [])
  useLayoutEffect(() => { if (intent && !entry) closeJarvis() }, [entry, intent, closeJarvis])
  useEffect(() => setVoiceNotice(''), [project.id, runId])
  const hasWorkspace = useAppStore((s) => !!s.draftPage[project.id] || !!s.activeRunByProject[project.id])
  const ensureWorkspace = useAppStore((s) => s.ensureWorkspace)
  const summaries = useProjectSummaries()
  // One view per session chain: a continue keeps the same view mounted (layout, panel, focus).
  const chainKey = runId ? chainKeyOf(summaries, runId) : 'new'
  const viewMotion = useViewMotion(hasWorkspace ? chainKey : null)

  // A project opened without a workspace (e.g. straight after creation) picks its newest run or the New run page.
  useEffect(() => {
    if (!hasWorkspace) void ensureWorkspace()
  }, [project.id, hasWorkspace, ensureWorkspace])

  return (
    <div className="live-page">
      <div className="live-head" data-testid="run-strip">
        <RunTabs project={project} />
      </div>
      {/* Named, not labelled by a tab id: the tab carries the newest run of a chain, the view may show an earlier one. */}
      {voiceNotice && <Banner tone="warning" testId="jarvis-launch-notice" onDismiss={() => setVoiceNotice('')}>{voiceNotice}</Banner>}
      <div ref={panel} data-view-motion={viewMotion} className="live-panel" id="run-panel" role="tabpanel" aria-label={runId ? 'Session' : 'New run'}>
        {runId ? (
          <ReactFlowProvider key={`${project.id}:${chainKey}`}>
            <RunView project={project} runId={runId} registerJarvis={entry ? setSurface : undefined} />
          </ReactFlowProvider>
        ) : (
          <NewRunPage key={`new:${project.id}`} project={project} voice={{
            launch: entry, close: closeJarvis, register: setSurface,
            open: () => { setVoiceNotice(''); setIntent({ projectId: project.id }) }
          }} />
        )}
        {entry && surface && <VoiceConversation launch={entry} runId={runId ?? ''}
          draftKey={runId ?? newRunDraftKey(project.id)} canvas={surface.canvas} compactCanvas={surface.compact}
          lead={surface.lead} opening={surface.opening} origin={panel} close={closeJarvis} error={setVoiceNotice} />}
      </div>
    </div>
  )
}

function CiAnnouncement({ text }: { text: string }): null {
  const announce = useFrameAnnounce()
  useEffect(() => { announce?.(text) }, [announce, text])
  return null
}

const ciLabels = {
  watching: 'Checking', queued: 'Queued', running: 'Running', retrying: 'Retrying',
  stopped: 'Watch stopped', unknown: 'Status unknown', success: 'Passed', failure: 'Failed',
  cancelled: 'Cancelled', skipped: 'Skipped', timed_out: 'Timed out', action_required: 'Action required',
  neutral: 'Neutral', stale: 'Stale', startup_failure: 'Failed to start'
}

function RunView({ project, runId, registerJarvis }: {
  project: Project; runId: string; registerJarvis?: (surface: VoiceSurface) => void
}): ReactElement {
  const run = useAppStore((s) => s.runs[runId])
  const teamRun = run.summary.kind === 'work' && !run.summary.quick && run.summary.team !== 'single'
  const routing = useProjectRunProvider(project)
  const newRunProvider = routing.provider
  const runConnection = run.summary.connection
  const newRunOnAnotherProvider = teamRun && newRunProvider && runConnection && newRunProvider !== runConnection
  const selectedAgentId = useAppStore((s) => s.selectedAgentId)
  // Arriving from the Usage page in a window under 1100 px: the side panel opens wide so agent names are not clipped.
  const usageReturnRun = useAppStore((s) => s.usageReturn?.runId ?? null)
  const usageArrival = useMemo(() => (usageReturnRun === runId && window.innerWidth < 1100 ? runId : null), [usageReturnRun, runId])
  const selectAgent = useAppStore((s) => s.selectAgent)
  const startRun =useAppStore((s) => s.startRun)
  const sendMessage = useAppStore((s) => s.sendMessage)
  const decide = useAppStore((s) => s.decide)
  const decideProposal = useAppStore((s) => s.decideProposal)
  const continueRun = useAppStore((s) => s.continueRun)
  const composerFocusToken = useAppStore((s) => s.composerFocusToken)
  const answerQuestion = useAppStore((s) => s.answerQuestion)
  const decideRules = useAppStore((s) => s.decideRules)
  const decideMerge = useAppStore((s) => s.decideMerge)
  const openRun = useAppStore((s) => s.openRun)
  const setSideTab = useAppStore((s) => s.setSideTab)
  const focusComposer = useAppStore((s) => s.focusComposer)
  const summaries = useProjectSummaries()
  // The pick is kept for the conversation: the newest member's own choice, else an earlier member's.
  // The chain is worked out once per render; newest / canContinue / successor / key all derive from it.
  const chainSummaries = useMemo(() => chainOf(summaries, runId), [summaries, runId])
  const chainIds = useMemo(() => {
    const ids = chainSummaries.map((r) => r.id).reverse()
    return ids.length > 0 ? ids : [runId]
  }, [chainSummaries, runId])
  const chosenLayout = useAppStore((s) => {
    for (const id of chainIds) if (s.runLayoutByRun[id]) return s.runLayoutByRun[id]
    return undefined
  })
  const setRunLayout = useAppStore((s) => s.setRunLayout)
  // The stage fades in on a user's toggle between conversation and agents, never on first show (motion.md 3.20).
  const [toggledTo, setToggledTo] = useState<string | null>(null)
  const toggleTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(toggleTimer.current), [])
  const pendingFocus = useAppStore((s) => s.pendingDecisionFocus === runId)
  const clearDecisionFocus = useAppStore((s) => s.clearDecisionFocus)
  const { fitView, zoomIn, zoomOut, getViewport, getNodes, getNodesBounds, setViewport } = useReactFlow()
  const [fileLayout, setFileLayout] = useState<{ mode: 'beside' | 'takeover'; width: number } | null>(null)
  const [peek, setPeek] = useState<PeekArrival | null>(null)
  const onPeek = useCallback((output: RunOutput, fresh: boolean) => {
    setPeek((old) => addPeekArrival(old, output, fresh))
  }, [])
  const freeStageWidth = useRef<number | null>(null)
  const setView = useAppStore((s) => s.setView)
  const stopRun = useAppStore((s) => s.stopRun)
  const messageColor = useCssVar('--edge-message')
  const neutralRoleColor = useCssVar(NEUTRAL_ROLE_TOKEN)
  const edgeMix = useCssVar('--canvas-edge-role-mix')
  const edgeInk = useCssVar('--canvas-edge-ink')
  const edgeDoneOpacity = Number.parseFloat(useCssVar('--canvas-edge-done-opacity')) || 0.8
  const groupEdgeColor = useCssVar('--canvas-edge-group')
  const messageDash = useCssVar('--canvas-edge-message-dash') || '2 5'
  const options = useCanvasOptions()
  const officeRef = useRef<OfficeSceneHandle>(null)
  const officeModeRef = useRef(false)
  officeModeRef.current = options.presentation === 'pocket-office'
  const factoryRef = useRef<FactorySceneHandle>(null)
  const factoryModeRef = useRef(false)
  factoryModeRef.current = options.presentation === 'factory-floor'
  const sceneModeRef = useRef(false)
  sceneModeRef.current = isScenePresentation(options.presentation)
  const reducedMotion = useReducedMotion()
  const nodeDims = useNodeDims()
  // A scene or a collapsed stage has nothing to fit.
  const stageHidden = (): boolean => sceneModeRef.current || (canvasRef.current?.querySelector('.live-stage')?.clientHeight ?? 1) < 8
  // N2 (Live.md 5): once the user has panned, zoomed (wheel, pinch, drag, keys, buttons) or used the minimap, nothing fits
  // the view again by itself (new agents, decisions, resizes) until Fit (button, `0`, the menu). A new run view, a run
  // switch or a layout switch starts fitted again.
  const userMoved = useRef(false)
  const [viewportManual, setViewportManual] = useState(false)
  // M10: the agents that existed when the user first moved the view, and how many that arrived since sit outside it. A small cue
  // (never a move) says so until Fit; the view still never re-fits by itself.
  const agentIdsNow = useRef<string[]>([])
  agentIdsNow.current = Object.keys(run.agents)
  const movedAgents = useRef<Set<string> | null>(null)
  const [offscreenNew, setOffscreenNew] = useState(0)
  const offscreenRef = useRef(0)
  const markMoved = useCallback((): void => {
    userMoved.current = true
    setViewportManual(true)
    movedAgents.current ??= new Set(agentIdsNow.current)
  }, [])
  const fitFreeStage = (duration: number): boolean => {
    const stage = canvasRef.current?.querySelector<HTMLElement>('.live-stage')
    const width = freeStageWidth.current
    if (!stage || width === null) return false
    const ids = getNodes().filter((node) => !node.hidden).map((node) => node.id)
    if (ids.length === 0) return true
    const bounds = getNodesBounds(ids)
    if (bounds.width <= 0 || bounds.height <= 0) return true
    const top = (drawerRef.current?.offsetHeight ?? 0) + 24
    const bottom = canvasRef.current?.querySelector<HTMLElement>('.live-planstrip')?.offsetHeight ?? 0
    const height = Math.max(1, stage.clientHeight - top - (bottom ? bottom + 24 : 0))
    const next = getViewportForBounds(bounds, width, height, 0.08, 1, 0.18)
    void setViewport({ ...next, y: next.y + top }, { duration })
    return true
  }
  /** An automatic fit: only while the user has not moved the view. */
  const autoFit = (duration: number): void => {
    if (userMoved.current || stageHidden()) return
    if (!fitFreeStage(duration)) void fitView(fitOpts({ duration }))
  }
  /** The user's own Fit: fits and re-arms automatic fitting. */
  const userFit = (): void => {
    userMoved.current = false
    setViewportManual(false)
    movedAgents.current = null
    offscreenRef.current = 0
    setOffscreenNew(0)
    if (!stageHidden() && !fitFreeStage(fitMs(reducedMotion))) fitCanvas({ fitView }, reducedMotion)
  }
  const radial = options.layout === 'radial'
  const edgeType = radial ? 'radial' : EDGE_TYPE[options.edges]
  const agentSize = useMemo(() => agentNodeSize(options.nodeStyle, options.layout), [options.nodeStyle, options.layout])
  const groupSize = useMemo(() => groupNodeSize(options.nodeStyle, options.layout), [options.nodeStyle, options.layout])
  const station = options.nodeStyle === 'station'
  // Right angle lines turn with a rounded corner on the subway map.
  const roundedCorners = useMemo(() => (station && options.edges === 'orthogonal' && !radial ? { pathOptions: { borderRadius: STATION_CORNER_RADIUS } } : {}), [station, options.edges, radial])

  /** The runtime refused a Continue because the session is open in another live run. */
  const [sessionBlock, setSessionBlock] = useState<{ message: string; runId: string } | null>(null)
  const [preferenceError, setPreferenceError] = useState<{ message: string; runId: string } | null>(null)
  const allRuns = useAppStore((s) => s.runs)
  // Loaded members, oldest first (members whose records are not loaded yet are missing until loadChain fetches them).
  const members = useMemo(() => [...chainIds].reverse().map((id) => allRuns[id]).filter((r): r is RunState => !!r), [chainIds, allRuns])
  const historyLoaded = useAppStore((s) => s.historyByProject[project.id] !== undefined)
  const continueIntent = useAppStore((s) => s.continueIntent === chainIds[0])
  const loadChain = useAppStore((s) => s.loadChain)
  const loadEarlierSessions = useAppStore((s) => s.loadEarlierSessions)
  // M2: only the newest members load at first; the rest wait behind "Load earlier sessions" at the top of the feed.
  const chainLimit = useAppStore((s) => s.chainLoadLimit[chainIds[chainIds.length - 1]] ?? CHAIN_EAGER_MEMBERS)
  const earlierToLoad = useMemo(() => {
    // Count only members before the viewed run (the feed shows the chain up to it); the window counts from the newest.
    const at = chainSummaries.findIndex((m) => m.id === runId)
    const uptoViewed = at >= 0 ? chainSummaries.slice(0, at + 1) : chainSummaries
    return earlierMembersToLoad(uptoViewed, (id) => !!allRuns[id], Math.max(0, chainLimit - (chainSummaries.length - uptoViewed.length)))
  }, [chainSummaries, allRuns, chainLimit, runId])
  const loadEarlierRef = useRef<HTMLDivElement>(null)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const chainFocusRun = useAppStore((s) => s.chainFocusRun)
  const [collapseFinished, setCollapseFinished] = useState(readCollapsePref)
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean | number>>({})
  // The frame's one polite line: new decisions and "Showing N agents under X" after an expand.
  const [arrival, setArrival] = useState<{ text: string; n: number } | undefined>(undefined)
  // Thinking shows in the conversation when the project's stored setting is on (Settings > Runs); no control on the run view (owner, 2026-12-13).
  const stageThinking = showThinkingOn(project)
  // Save as project (a finished chat) is a button in the Run details popover; its dialog lives here so closing the popover keeps it.
  const [savingAsProject, setSavingAsProject] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [msgNow, setMsgNow] = useState(() => Date.now())
  const [pickedDecision, setPickedDecision] = useState<string | null>(null)
  const [dismissedInstalls, setDismissedInstalls] = useState<Record<string, boolean>>({})
  const [approvedKinds, setApprovedKinds] = useState<ProposalKind[]>([])
  const bodyRef = useRef<HTMLDivElement>(null)
  // The "Show" filter dims the chart's other nodes; one agent can take the stage (AgentFocus) and hands focus back to its opener.
  const [agentFilter, setAgentFilter] = useState<AgentFilterValue>('all')
  const [focusAgentId, setFocusAgentId] = useState<string | null>(null)
  const focusOpener = useRef<{ el: HTMLElement; testId: string | null } | null>(null)
  // The one-agent view belongs to the run it was opened in (the root id exists in every run).
  useEffect(() => {
    setFocusAgentId(null)
    focusOpener.current = null
    // A run switch starts fitted again (N2).
    userMoved.current = false
    setViewportManual(false)
    movedAgents.current = null
    offscreenRef.current = 0
    setOffscreenNew(0)
  }, [runId])

  // Turning "Hide finished agents" back on folds every expanded group again (the way back after expanding).
  const toggleCollapse = (): void => {
    const next = !collapseFinished
    try {
      localStorage.setItem(COLLAPSE_KEY, next ? 'on' : 'off')
    } catch {
      /* storage unavailable */
    }
    setCollapseFinished(next)
    if (next) setExpandedGroups({})
  }

  // Earlier sessions of this conversation load lazily; the view stays mounted when a continue changes the viewed run.
  // It re-runs when the set of known members changes or the history arrives: a run opened before history loaded gets its earlier members then.
  const chainMemberKey = chainIds.join(',')
  useEffect(() => {
    void loadChain(runId)
  }, [runId, chainMemberKey, historyLoaded, loadChain])
  // History's Continue asks for the composer: it takes focus once (the Composer sees autoFocus on mount), then the request is cleared.
  useEffect(() => {
    if (continueIntent) useAppStore.setState({ continueIntent: null })
  }, [continueIntent])
  const prevRunId = useRef(runId)
  useEffect(() => {
    const prev = prevRunId.current
    if (prev === runId) return
    prevRunId.current = runId
    // Per-run local state starts clean; the collapse preference, folded groups and the side panel tab carry over.
    setSessionBlock(null)
    setPickedDecision(null)
    setDismissedInstalls({})
    setApprovedKinds([])
    const st = useAppStore.getState()
    const tab = st.sideTabByRun[prev]
    if (tab && !st.sideTabByRun[runId]) useAppStore.setState({ sideTabByRun: { ...st.sideTabByRun, [runId]: tab } })
  }, [runId])

  const isSetupRun = run.summary.kind === 'setup'
  const rootName = project.roles.find((r) => r.reportsTo === null)?.name ?? 'the orchestrator'
  const status = run.summary.status
  const sessionOpen = status === 'running' || status === 'idle' || status === 'starting'
  // A stopped run with a provider session can be continued with its memory intact, but only the newest run of its
  // session chain: an older member points to the newest.
  const canContinue = canContinueIn(chainSummaries, runId)
  const newestRun = chainSummaries[chainSummaries.length - 1]
  const successor = !sessionOpen ? continuedByIn(chainSummaries, runId) : undefined
  // M6: an ended, continuable work run opened in a window under 1100 px starts as the conversation (decided once, at
  // open, so a live run that ends or a continue never flips the layout under the user). A saved choice always wins.
  const [endedNarrow] = useState(
    () => !sessionOpen && canContinue && run.summary.kind === 'work' && window.matchMedia('(max-width: 1099px)').matches
  )
  // Single-agent runs open as a conversation (the root agent's transcript is the stage); team runs open on the canvas.
  // Every run can switch, the choice is kept per conversation in the store.
  const layout = runLayoutFor(run.summary, chosenLayout, { endedNarrow })
  const conversation = layout === 'conversation'
  const asAssistant = speaksAsAssistant(run.summary)
  // The side panel exists only while the stage is the org chart. In the conversation layout, for every run kind, there is
  // none: its tabs sit above the conversation (RunStageTabs). Focus left on the panel or stage strip that just went goes
  // to the tab strip shown now.
  const sidePanel = hasRunSidePanel(layout)
  const hadSidePanel = useRef(sidePanel)
  useLayoutEffect(() => {
    if (hadSidePanel.current === sidePanel) return
    hadSidePanel.current = sidePanel
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    const strip = sidePanel ? '.live-dock [role=tab][aria-selected=true], .live-dock-rail button' : '[data-testid=run-stage-tabs] [role=tab][aria-selected=true]'
    bodyRef.current?.querySelector<HTMLElement>(strip)?.focus({ preventScroll: true })
  }, [sidePanel])

  // The side panel and the message box. LiveDock reports whether it is hidden; the drawer's Conversation button shows it
  // again. Everything inside stays mounted while hidden, so the draft, the model switch and its pending state survive.
  const [dockReport, setDockReport] = useState<DockReport>(() => {
    let closed = false
    try {
      closed = localStorage.getItem('orgai.sidePanel.run') === 'closed'
    } catch {
      /* storage unavailable */
    }
    return { collapsed: closed, noRoom: false, auto: false, fits: true }
  })
  // Only the user's own Hide (saved choice) is 'hidden', with the composer hidden too. A window too narrow for the dock
  // (no saved choice) or with no room at all is 'rail': the old layout, the composer and its settings row stay under the
  // canvas and the feed is behind the rail's Show button and the toolbar's Conversation button.
  const dockState: 'open' | 'hidden' | 'rail' | undefined = !sidePanel ? undefined : dockStateOf(dockReport)
  const dockHidden = dockState === 'hidden'
  // The feed is off screen (hidden, or the narrow-window rail that the toolbar button can still open).
  const dockClosed = dockHidden || (dockState === 'rail' && dockReport.auto && !dockReport.noRoom)
  const [dockShowRequest, setDockShowRequest] = useState(0)
  const [voiceRequest, setVoiceRequest] = useState(0)
  const voiceState = useVoiceState()
  // The canvas drawer (top-left of the stage): the user's collapse choice is kept for every run (lib/runDetails.ts).
  const [drawerCollapsed, setDrawerCollapsed] = useState(() => readDrawerCollapsed(typeof window === 'undefined' ? undefined : window.localStorage))
  const drawerBodyId = `canvas-drawer-${useId().replace(/:/g, '')}`
  // Focus follows a show only when the user asked by keyboard (the button was activated with Enter or Space).
  const focusAfterShow = useRef(false)
  // No room for a 360 px panel beside a 280 px canvas: a request to see the conversation (the rail's Show, the
  // "Needs you" line, Ctrl+. / Alt+D) shows it on the stage instead, the conversation layout ("Show agents" goes back).
  const dockCannotOpen = !!sidePanel && !dockReport.fits
  const showConversationOnStage = (): void => setRunLayout(runId, 'conversation')
  const showDock = (byKeyboard: boolean): void => {
    if (dockCannotOpen) {
      showConversationOnStage()
      return
    }
    if (!dockClosed) return
    focusAfterShow.current = byKeyboard
    setDockShowRequest((n) => n + 1)
  }
  const onDockState = useCallback(
    (s: DockReport) => setDockReport((was) => (was.collapsed === s.collapsed && was.noRoom === s.noRoom && was.auto === s.auto && was.fits === s.fits ? was : s)),
    []
  )
  const focusDockComposer = useCallback((): void => {
    const region = bodyRef.current?.querySelector<HTMLElement>('.live-composer-region')
    const field = region?.querySelector<HTMLElement>('.composer textarea') ?? region?.querySelector<HTMLElement>('button, input, textarea, select') ?? bodyRef.current?.querySelector<HTMLElement>('.live-dock [role=tab][aria-selected=true]')
    field?.focus({ preventScroll: true })
  }, [])
  const focusDockButton = useCallback((): void => {
    const target = bodyRef.current?.querySelector<HTMLElement>('[data-testid="dock-show"]') ?? bodyRef.current?.querySelector<HTMLElement>('[data-testid="canvas-drawer-toggle"]')
    target?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    if (dockState !== 'open' || !focusAfterShow.current) return
    focusAfterShow.current = false
    requestAnimationFrame(focusDockComposer)
  }, [dockState, focusDockComposer])
  // Anything that needs the composer or a tab (a decision answer, History's Continue, the plan strip, Find an agent) shows the dock first.
  const seenFocusToken = useRef(composerFocusToken)
  useEffect(() => {
    if (composerFocusToken === seenFocusToken.current) return
    seenFocusToken.current = composerFocusToken
    if (!dockHidden) return
    focusAfterShow.current = true
    setDockShowRequest((n) => n + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composerFocusToken])
  useEffect(() => onAgentFinder(() => showDock(false)))
  const showTab = (tab: Parameters<typeof setSideTab>[0]): void => {
    showDock(false)
    setSideTab(tab)
  }
  const openPlan = (): void => {
    const from = document.activeElement
    showTab('plan')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const active = document.activeElement
      if (active !== from && active !== document.body) return
      const tabs = bodyRef.current?.querySelectorAll<HTMLElement>('[data-testid="side-tab-plan"][aria-selected="true"]')
      Array.from(tabs ?? []).find((tab) => tab.getClientRects().length > 0)?.focus({ preventScroll: true })
    }))
  }
  // A tab asked for from elsewhere (a knowledge item opened in a run window, a file shown in the Files tab) shows the
  // panel first; the dock's own tab clicks happen while it is open, so they change nothing here.
  const storedTab = useAppStore((s) => s.sideTabByRun[runId])
  const seenTab = useRef(storedTab)
  useEffect(() => {
    if (storedTab === seenTab.current) return
    seenTab.current = storedTab
    if (storedTab) showDock(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedTab])

  // The chain up to the viewed run, oldest first (the viewed run is the newest in practice).
  const upto = useMemo(() => {
    const at = members.findIndex((m) => m.summary.id === runId)
    return at >= 0 ? members.slice(0, at + 1) : [run]
    // Earlier members are ended records: they change only when loaded; the viewed run changes with every event.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members.map((m) => `${m.summary.id}:${m.transcript.length}:${Object.keys(m.agents).length}`).join('|'), run.agents, run.transcript, run.summary])
  const chain = useMemo(() => chainCanvas(upto), [upto])
  const agentsById = run.agents
  const agents = useMemo(() => normalizeParents(chain.agents), [chain.agents])
  const agentLookup = useMemo(() => {
    const m = new Map<string, AgentInstance>()
    for (const a of agents) m.set(a.id, a)
    for (const g of chain.earlier) for (const a of g.agents) m.set(a.id, a)
    return m
  }, [agents, chain.earlier])
  const roleColor = useCallback(
    (roleId: string | null, slug: string): string =>
      runRoleColor(run.roster, project.roles, roleId, slug, neutralRoleColor),
    [run.roster, project.roles, neutralRoleColor]
  )

  // Finished reports fold after a short grace period (lib/foldFinished.ts). One timeout waits for the next agent to
  // come out of its grace period. It is keyed on that moment only, never on the agents array, so a run streaming
  // events faster than the timer still folds its reports while it is Running (ux-review-fold.md H1).
  const settleDue = collapseFinished ? nextSettleAt(agents, now) : undefined
  useEffect(() => {
    if (settleDue === undefined) return undefined
    // Never below the moment waited for: a timer that fires early or a clock set back would otherwise leave `now`
    // short of it, give the same moment again and never re-arm (review M-A).
    const t = setTimeout(() => setNow(Math.max(Date.now(), settleDue)), settleTimerDelay(settleDue, Date.now()))
    return () => clearTimeout(t)
  }, [settleDue])

  // Message edges fade after MESSAGE_EDGE_MS; tick while the newest one is still showing.
  const messages = run.messages
  useEffect(() => {
    const latest = messages?.length ? messages[messages.length - 1].at : 0
    if (!latest || Date.now() - latest > MESSAGE_EDGE_MS) return undefined
    setMsgNow(Date.now())
    const t = setInterval(() => {
      const n = Date.now()
      setMsgNow(n)
      if (n - latest > MESSAGE_EDGE_MS) clearInterval(t)
    }, 1000)
    return () => clearInterval(t)
  }, [messages])

  // Finished agents fold into one group per visible ancestor (lib/foldFinished.ts): a settled subtree is one group
  // under the agent still shown above it. Earlier sessions are one dashed "Earlier: N agents" group each, under the root.
  // `expandedGroups` is keyed by the group's key: the visible ancestor's id, or an earlier-session key.
  // N4: only three or more finished under one lead fold ("+ N finished"); smaller sets stay on the chart, quiet.
  const { visibleAgents, groups } = useMemo(
    () => foldAtLeast(foldFinished({ agents, isSettled: (a) => isSettledAt(a, now), expanded: expandedGroups, earlier: chain.earlier, collapse: collapseFinished }), isEarlierKey),
    [agents, chain.earlier, collapseFinished, expandedGroups, now]
  )
  // A lead the user unfolded offers "Fold N finished" while it still has three or more finished reports shown.
  const refolds = useMemo(
    () => (collapseFinished ? refoldable(visibleAgents, expandedGroups, (a) => isSettledAt(a, now), isEarlierKey) : new Map<string, number>()),
    [collapseFinished, visibleAgents, expandedGroups, now]
  )
  const foldAgain = useCallback((key: string): void => {
    setExpandedGroups((g) => {
      const next = { ...g }
      delete next[key]
      return next
    })
    requestAnimationFrame(() =>
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(groupId(key))}"]`)?.focus({ preventScroll: true }))
    )
  }, [])
  // N5: the many-agents layout on the top-down chart with the card style, decided on every current agent so a fold
  // never flips it.
  const volume = !isScenePresentation(options.presentation) && options.layout === 'top-down' && options.nodeStyle === 'card' && usesVolumeLayout(agents)

  // Pop-in only for nodes that arrive while the canvas is shown (motion.md 3.12, 2.2). A group is a node too (3.13).
  // The scope includes the loaded member count so earlier sessions loading in lazily are seen, not new.
  const arrivalIds = useMemo(() => [...visibleAgents.map((a) => a.id), ...[...groups.keys()].map((p) => groupId(p))], [visibleAgents, groups])
  const nodeArrival = useNodeArrival(arrivalIds, `${project.id}:${chainIds[0]}:${members.length}`)
  // Only the first 12 working nodes (node order) breathe; the rest keep their colour and word.
  const breathing = useMemo(() => breatheIndex(visibleAgents.map((a) => ({ id: a.id, working: isWorkingAgent(a.state) }))), [visibleAgents])

  // An expanded key whose agent has left the canvas (it finished and folded) is dropped, so expanding the group it is
  // now in shows that agent folded like its siblings (review L2). Earlier-session keys stay.
  useEffect(() => {
    const shown = new Set(visibleAgents.map((a) => a.id))
    const stale = Object.keys(expandedGroups).filter((k) => !isEarlierKey(k) && !shown.has(k))
    if (stale.length === 0) return
    setExpandedGroups((g) => {
      const next = { ...g }
      for (const k of stale) delete next[k]
      return next
    })
  }, [visibleAgents, expandedGroups])

  /** The agent a group node hangs under: the visible ancestor it is keyed by, or the root for an earlier session. */
  const groupParent = useCallback((key: string): string | null => groupParentOf(key, chain.rootId, isEarlierKey), [chain.rootId])
  const groupParentName = useCallback(
    (key: string): string => (isEarlierKey(key) ? 'an earlier session' : (lookupLabel(agentLookup.get(key)) ?? 'its parent')),
    [agentLookup]
  )

  // Expanding removes the group node (and the focused button in it): focus moves to the agent it hung under, a stale
  // group selection follows it, and the frame says what appeared (review M1).
  const expandGroup = useCallback(
    (key: string) => {
      const members = groups.get(key) ?? []
      const shownNow = isEarlierKey(key) ? members.length : members.filter((m) => m.parentId === key).length
      // The revealed reports pop (an expand is the user's own action; 3.13).
      nodeArrival.markArrived(isEarlierKey(key) ? members.map((m) => m.id) : members.filter((m) => m.parentId === key).map((m) => m.id))
      // A report group remembers when it was opened: reports that finish later fold again (ux-review-fold.md M1).
      setExpandedGroups((g) => ({ ...g, [key]: isEarlierKey(key) ? true : Date.now() }))
      const parent = groupParent(key)
      if (parent && useAppStore.getState().selectedAgentId === groupId(key)) selectAgent(parent)
      setArrival((a) => ({ text: `Showing ${shownNow} ${shownNow === 1 ? 'agent' : 'agents'} under ${groupParentName(key)}`, n: (a?.n ?? 0) + 1 }))
      if (parent) {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const el = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(parent)}"]`)
            el?.focus({ preventScroll: true })
          })
        )
      }
    },
    [groups, groupParent, groupParentName, selectAgent, nodeArrival.markArrived]
  )

  // Recompute the tree layout only when the set of shown nodes or their parent links change.
  const topologyKey = [
    ...visibleAgents.map((a) => `${a.id}>${a.parentId ?? ''}`),
    ...[...groups.keys()].map((p) => `${groupId(p)}>${p}`),
    ...[...refolds.keys()].map((p) => `${refoldId(p)}>${p}`)
  ]
    .sort()
    .join('|')
  // The layout, node style and topology decide where nodes sit and when to refit.
  const layoutKey = `${topologyKey}#${options.layout}#${options.nodeStyle}#${volume ? 'v' : ''}`
  // The items laid out: agents, folded groups and the "Fold N finished" pills, with the many-agents sizes when on.
  const layoutItems = useMemo((): LayoutItem[] => {
    const base: LayoutItem[] = [
      ...visibleAgents.map((a) => ({ id: a.id, parentId: a.parentId, width: agentSize.width, height: agentSize.height })),
      ...[...groups.keys()].map((p) => ({ id: groupId(p), parentId: groupParent(p), width: groupSize.width, height: groupSize.height })),
      ...[...refolds.keys()].map((p) => ({ id: refoldId(p), parentId: p, width: groupSize.width, height: groupSize.height }))
    ]
    if (!volume) return base
    const roles = volumeRoles(base)
    return base.map((i) => {
      const role = roles.get(i.id)
      return { ...i, width: role === 'root' ? VOLUME.rootW : role === 'lead' ? VOLUME.leadW : VOLUME.rowW, height: role === 'report' ? VOLUME.rowH : VOLUME.cardH }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey])
  const volumeRole = useMemo(() => (volume ? volumeRoles(layoutItems) : new Map<string, 'root' | 'lead' | 'report'>()), [volume, layoutItems])
  const placed = useMemo(
    () =>
      isScenePresentation(options.presentation)
        ? { positions: {} as Record<string, { x: number; y: number }>, rings: undefined }
        : volume
          ? { positions: volumeLayout(layoutItems), rings: undefined }
          : layoutCanvas(options.layout, layoutItems, { ringStep: ringStepFor(options.nodeStyle), ...(options.nodeStyle === 'hex' ? { honeycomb: { width: HEX_TILE.width, height: HEX_TILE.height, gap: HEX_GAP } } : {}) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layoutKey, options.presentation]
  )
  const positions = placed.positions
  const sizeOf = (id: string): { width: number; height: number } => {
    const it = layoutItems.find((i) => i.id === id)
    return it ? { width: it.width, height: it.height } : agentSize
  }

  // M10: while the user's own view is kept, count the agents that arrived since they moved it and lie (even partly) outside the
  // stage. Read when the layout changes (an agent arrived or moved); it only reports, it never moves the view.
  useEffect(() => {
    const seen = movedAgents.current
    if (!userMoved.current || !seen || sceneModeRef.current) {
      // Fitted again (Fit, a layout switch, a run switch): nothing is outside the view that the user has not been told about.
      if (offscreenRef.current !== 0) {
        offscreenRef.current = 0
        setOffscreenNew(0)
      }
      return
    }
    const stage = canvasRef.current?.querySelector<HTMLElement>('.live-stage')
    if (!stage) return
    const vp = getViewport()
    const w = stage.clientWidth
    const h = stage.clientHeight
    const out = Object.keys(run.agents).filter((id) => {
      if (seen.has(id)) return false
      const p = positions[id]
      if (!p) return false
      const size = sizeOf(id)
      const x = p.x * vp.zoom + vp.x
      const y = p.y * vp.zoom + vp.y
      return x < 0 || y < 0 || x + size.width * vp.zoom > w || y + size.height * vp.zoom > h
    }).length
    // The one polite sentence: when the first one appears, not again as more come.
    if (offscreenRef.current === 0 && out > 0) setArrival((a) => ({ text: `${out} new ${out === 1 ? 'agent' : 'agents'} outside the view. Fit to see ${out === 1 ? 'it' : 'them'}.`, n: (a?.n ?? 0) + 1 }))
    offscreenRef.current = out
    setOffscreenNew(out)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey])

  // Switching back to the canvas mounts a fresh React Flow: fit it once it has a size.
  const stageKey =`${layout}:${focusAgentId ? 'focus' : 'stage'}`
  const prevLayout = useRef(stageKey)
  useEffect(() => {
    if (prevLayout.current === stageKey) return undefined
    prevLayout.current = stageKey
    if (layout !== 'canvas' || focusAgentId) return undefined
    // A fresh stage starts fitted again (N2).
    userMoved.current = false
    setViewportManual(false)
    movedAgents.current = null
    offscreenRef.current = 0
    setOffscreenNew(0)
    const t = setTimeout(() => autoFit(0), 80)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageKey, fitView])
  // A layout or node-style switch starts fitted again (N2); a new agent alone does not.
  const shapeKey = `${options.layout}#${options.nodeStyle}`
  const prevShape = useRef(shapeKey)
  if (prevShape.current !== shapeKey) {
    prevShape.current = shapeKey
    userMoved.current = false
    setViewportManual(false)
    movedAgents.current = null
  }

  // Glide (motion.md 3.12): a change of layout, node style or topology moves the nodes with a transform transition
  // while the canvas carries data-canvas-gliding. The first layout of a canvas never glides; above 60 nodes it snaps.
  const glideSeen = useRef<string | null>(null)
  const glideUntil = useRef(0)
  useLayoutEffect(() => {
    if (sceneModeRef.current) { glideSeen.current = null; return }
    if (glideSeen.current === null) {
      glideSeen.current = layoutKey
      return
    }
    if (glideSeen.current === layoutKey) return
    glideSeen.current = layoutKey
    const total = beginCanvasGlide(canvasRef.current, arrivalIds.length)
    glideUntil.current = total ? Date.now() + total : 0
  }, [layoutKey, options.presentation])

  const lastTopology = useRef('')
  useEffect(() => {
    if (topologyKey && layoutKey !== lastTopology.current) {
      lastTopology.current = layoutKey
      // One refit, after the glide has ended (immediately when nothing glides).
      const left = glideUntil.current - Date.now()
      const t = setTimeout(() => autoFit(fitMs(reducedMotion)), left > 0 ? left + 10 : 60)
      return () => clearTimeout(t)
    }
    return undefined
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey, fitView])

  const waitingIds = useMemo(() => waitingAgentIds(run), [run.permissions, run.questions, run.ruleRequests, run.mergeReviews, run.mcpInstalls])
  const counts = useMemo(() => agentCounts([...agentLookup.values()], waitingIds), [agentLookup, waitingIds])
  const filterOn = agentFilter !== 'all'
  // The filter only dims nodes, so a screen reader hears how many are left in view: "12 of 40 agents shown".
  const changeAgentFilter = (value: AgentFilterValue): void => {
    setAgentFilter(value)
    const shown = value === 'all' ? counts.all : value === 'working' ? counts.working : value === 'waiting' ? counts.waiting : null
    if (shown !== null) setArrival((a) => ({ text: `${shown} of ${counts.all} agents shown`, n: (a?.n ?? 0) + 1 }))
  }

  const nodes: CanvasNode[] = useMemo(() => {
    // Each lead's reports as the volume tally counts them (its direct reports that are agents on the chart).
    const childrenOf = new Map<string, AgentInstance[]>()
    for (const a of visibleAgents) if (a.parentId) childrenOf.set(a.parentId, [...(childrenOf.get(a.parentId) ?? []), a])
    const agentNodes: CanvasNode[] = visibleAgents.map((agent) => {
      const role = volume ? volumeRole.get(agent.id) : undefined
      const size = sizeOf(agent.id)
      const kids = childrenOf.get(agent.id) ?? []
      const foldedUnder = groups.get(agent.id) ?? []
      const tally =
        role === 'lead'
          ? leadTally(agent, [...kids, ...foldedUnder].map((k) => ({ state: k.state, needs: waitingIds.has(k.id) })))
          : role === 'root'
            ? agent.state === 'done'
              ? 'Finished'
              : kids.length > 0 && isWorkingAgent(agent.state)
                ? `Watching ${kids.length} lead${kids.length === 1 ? '' : 's'}`
                : undefined
            : undefined
      return {
        id: agent.id,
        type: 'agent' as const,
        position: positions[agent.id] ?? { x: 0, y: 0 },
        selected: agent.id === selectedAgentId,
        draggable: false,
        ...(filterOn && !matchesAgentFilter(agent, agentFilter, waitingIds) ? { className: 'node-dim' } : {}),
        initialWidth: size.width,
        initialHeight: size.height,
        ...(nodeDims.dims[agent.id] ? { measured: nodeDims.dims[agent.id] } : {}),
        // Name tags, stations and hexes: the accessible name leads with the label the node shows (handle, then role name).
        ...(options.nodeStyle !== 'card' ? { ariaLabel: agentLabel(agent) === agent.name ? agent.name : `${agentLabel(agent)}, ${agent.name}` } : {}),
        data: {
          agent,
          color: roleColor(agent.roleId, agent.roleSlug),
          isRoot: agent.parentId === null,
          ...(nodeArrival.isNew(agent.id) ? { arrived: true } : {}),
          ...(breathing.has(agent.id) ? { breathe: breathing.get(agent.id) } : {}),
          ...(waitingIds.has(agent.id) ? { needs: true } : {}),
          ...(role ? { volume: role } : {}),
          ...(tally ? { tally } : {})
        }
      }
    })
    const groupNodes: CanvasNode[] = [...groups.entries()].map(([parentId, members]) => {
      const parent = agentLookup.get(groupParent(parentId) ?? '')
      const earlier = isEarlierKey(parentId)
      const size = sizeOf(groupId(parentId))
      return {
        id: groupId(parentId),
        type: 'done-group' as const,
        position: positions[groupId(parentId)] ?? { x: 0, y: 0 },
        selected: selectedAgentId === groupId(parentId) || members.some((m) => m.id === selectedAgentId),
        draggable: false,
        initialWidth: size.width,
        initialHeight: size.height,
        ...(nodeDims.dims[groupId(parentId)] ? { measured: nodeDims.dims[groupId(parentId)] } : {}),
        data: { parentId, parentName: groupParentName(parentId), agents: members, color: parent ? roleColor(parent.roleId, parent.roleSlug) : neutralRoleColor, onToggle: expandGroup, ...(volume ? { volume: true } : {}), ...(nodeArrival.isNew(groupId(parentId)) ? { arrived: true } : {}), ...(earlier ? { label: earlierLabel(members.length), earlier: true } : {}) }
      }
    })
    // "Fold N finished" under a lead the user unfolded (N4).
    const refoldNodes: CanvasNode[] = [...refolds.entries()].map(([key, count]) => {
      const lead = agentLookup.get(key)
      const size = sizeOf(refoldId(key))
      return {
        id: refoldId(key),
        type: 'done-group' as const,
        position: positions[refoldId(key)] ?? { x: 0, y: 0 },
        selectable: false,
        draggable: false,
        initialWidth: size.width,
        initialHeight: size.height,
        ...(nodeDims.dims[refoldId(key)] ? { measured: nodeDims.dims[refoldId(key)] } : {}),
        data: { parentId: key, parentName: groupParentName(key), agents: [], color: lead ? roleColor(lead.roleId, lead.roleSlug) : neutralRoleColor, onToggle: foldAgain, refold: count, ...(volume ? { volume: true } : {}) }
      }
    })
    return [...agentNodes, ...groupNodes, ...refoldNodes]
    // sizeOf reads layoutItems, listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleAgents, groups, refolds, positions, selectedAgentId, roleColor, agentLookup, groupParent, groupParentName, expandGroup, foldAgain, neutralRoleColor, layoutItems, volume, volumeRole, nodeDims.dims, options.nodeStyle, nodeArrival.arrivedKey, breathing, filterOn, agentFilter, waitingIds])

  const pickAgent = useCallback((id: string): void => {
    if (id.startsWith('refold:')) return
    selectAgent(id)
    setSideTab(id.startsWith('group:') ? 'agents' : 'transcript')
  }, [selectAgent, setSideTab])

  // Controlled nodes: keep React Flow's measured sizes so the minimap draws every node (H1).
  // Enter or Space on a focused node arrives as a 'select' change (React Flow's own key handler); it selects like a click.
  const onNodesChange = useCallback<OnNodesChange<CanvasNode>>(
    (changeset) => {
      // React Flow 13 hands over a NodeChangeset (iterable, `toArray()`), not a plain array.
      const changes = changeset.toArray()
      nodeDims.apply(changes as NodeChange[])
      const picked = changes.find((c) => c.type === 'select' && c.selected)
      if (picked && picked.type === 'select' && !picked.id.startsWith('refold:') && useAppStore.getState().selectedAgentId !== picked.id) pickAgent(picked.id)
    },
    [nodeDims.apply, pickAgent]
  )

  // N3: a line to a newly started agent draws in (at most 12, none under reduced motion); a line to a working agent turns
  // --working and carries the signal dot (at most 12, none under reduced motion or Pause motion), instead of a moving dash.
  const workingColor = useCssVar('--working')
  const motionPaused = typeof document !== 'undefined' && document.documentElement.hasAttribute('data-motion-paused')
  const runMoving = status === 'running' && !run.summary.hold
  const edges: Edge[] = useMemo(() => {
    const shown = new Set(visibleAgents.map((a) => a.id))
    const liveShape = volume ? 'smoothstep' : EDGE_TYPE[options.edges]
    let signals = 0
    const agentEdges: Edge[] = visibleAgents
      .filter((a) => a.parentId && shown.has(a.parentId))
      .map((a) => {
        // Role colour mixed toward the ink; the marker takes the same literal colour (section 5).
        const parentAgent = agentLookup.get(a.parentId as string)
        const color = edgeStroke(reportingLineRole(options.nodeStyle, parentAgent ? roleColor(parentAgent.roleId, parentAgent.roleSlug) : roleColor(a.roleId, a.roleSlug), roleColor(a.roleId, a.roleSlug)), edgeMix, edgeInk)
        const live = LIVE_STATES.has(a.state)
        const finished = a.state === 'done'
        if (station) {
          // Subway: one thick coloured line per lead; working shows on the station, never on the line.
          return {
            id: `e-${a.parentId}-${a.id}`,
            source: a.parentId as string,
            target: a.id,
            type: edgeType,
            style: { stroke: color, strokeWidth: STATION_LINE_WIDTH, strokeLinecap: 'round', strokeLinejoin: 'round', opacity: finished ? edgeDoneOpacity : 1 },
            ...roundedCorners
          }
        }
        // Only an agent that is working in a run that is moving gets the working colour and the dot: a waiting agent or a
        // held, paused or ended run shows what it is (Review M2).
        const working = isWorkingAgent(a.state) && runMoving
        const stroke = working && workingColor ? workingColor : color
        const signal = working && !reducedMotion && !motionPaused && signals < 12
        if (signal) signals++
        return {
          id: `e-${a.parentId}-${a.id}`,
          className: finished ? 'edge-done' : live ? 'edge-live' : undefined,
          source: a.parentId as string,
          target: a.id,
          type: radial ? edgeType : 'live',
          ...(radial ? {} : { data: { shape: volumeRole.get(a.id) === 'report' ? 'smoothstep' : liveShape, signal } }),
          style: { stroke, strokeWidth: live ? 2 : finished ? 1.4 : 1.6, opacity: finished ? edgeDoneOpacity : 1 },
          ...(volumeRole.get(a.id) === 'report' ? {} : { markerEnd: { type: MarkerType.ArrowClosed, color: stroke } })
        }
      })
    const groupEdges: Edge[] = [...groups.keys(), ...[...refolds.keys()].map((k) => `refold|${k}`)]
      .filter((p) => (p.startsWith('refold|') ? shown.has(p.slice(7)) : shown.has(groupParent(p) ?? '')))
      .map((p) => {
        const refold = p.startsWith('refold|')
        const source = refold ? p.slice(7) : (groupParent(p) as string)
        const target = refold ? refoldId(p.slice(7)) : groupId(p)
        const base = { id: `e-${source}-${target}`, source, target, type: radial || station ? edgeType : 'live', ...(radial || station ? {} : { data: { shape: volume ? 'smoothstep' : liveShape } }) }
        if (!station) return { ...base, style: { stroke: groupEdgeColor, strokeWidth: 1.4, strokeDasharray: '4 4' } }
        const lead = agentLookup.get(source)
        const color = edgeStroke(lead ? roleColor(lead.roleId, lead.roleSlug) : neutralRoleColor, edgeMix, edgeInk)
        return { ...base, style: { stroke: color, strokeWidth: STATION_LINE_WIDTH, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, opacity: edgeDoneOpacity }, ...roundedCorners }
      })
    // Lines to agents that just appeared draw in (lib/lineDraw.ts: at most 12, none under reduced motion).
    const drawing = drawingEdgeIds(agentEdges, nodeArrival.isNew, { reduced: reducedMotion })
    for (const e of agentEdges) if (drawing.has(e.id) && e.type === 'live') e.data = { ...(e.data ?? {}), draw: true }
    // Recent messages: a dashed, animated side-to-side edge. A folded agent's end attaches to its group node;
    // a message whose ends are not on the canvas (or land on the same node) is skipped.
    const groupOf = new Map<string, string>()
    for (const [parentId, members] of groups) for (const m of members) groupOf.set(m.id, parentId)
    const onCanvas = (id: string | null): string | null => {
      if (!id) return null
      if (shown.has(id)) return id
      const seen = new Set<string>()
      let cur: string | null = id
      while (cur && !seen.has(cur)) {
        seen.add(cur)
        const g = groupOf.get(cur)
        if (g !== undefined) return groupId(g)
        if (cur !== id && shown.has(cur)) return null
        cur = agentsById[cur]?.parentId ?? null
      }
      return null
    }
    const messageEdges = new Map<string, Edge>()
    const boxOf = (nodeId: string): PlacedBox | null => {
      const at = positions[nodeId]
      if (!at) return null
      const size = nodeId.startsWith('group:') ? groupSize : agentSize
      const m = nodeDims.dims[nodeId]
      return { x: at.x, y: at.y, width: m?.width ?? size.width, height: m?.height ?? size.height }
    }
    const parentOfNode = (nodeId: string): string | null => (nodeId.startsWith('group:') ? groupParent(nodeId.slice('group:'.length)) : (agentLookup.get(nodeId)?.parentId ?? null))
    for (const m of messages ?? []) {
      if (msgNow - m.at > MESSAGE_EDGE_MS) continue
      const source = onCanvas(m.from)
      const target = onCanvas(m.to)
      if (!source || !target || source === target) continue
      const id = `msg-${source}-${target}`
      // The side of each end that faces the other node, from the laid-out boxes; a parent and child take the axis
      // their reporting line does not use. Radial edges ignore handles (centre to centre, clipped at the shapes).
      const a = boxOf(source)
      const b = boxOf(target)
      const reportingAxis = parentOfNode(source) === target || parentOfNode(target) === source ? (handlesFor(options.layout).source === 'bottom' ? 'y' : 'x') : undefined
      const sides = a && b ? messageSides(a, b, reportingAxis) : null
      messageEdges.set(id, {
        id,
        source,
        target,
        sourceHandle: msgHandleId('out', sides?.out ?? 'right'),
        targetHandle: msgHandleId('in', sides?.in ?? 'left'),
        type: edgeType,
        data: { message: true },
        className: msgNow - m.at < MESSAGE_FRESH_MS ? 'msg-edge msg-fresh' : 'msg-edge',
        style: { stroke: messageColor, strokeWidth: 1.8, strokeDasharray: messageDash, strokeLinecap: 'round' },
        markerEnd: { type: MarkerType.ArrowClosed, color: messageColor }
      })
    }
    return [...agentEdges, ...groupEdges, ...messageEdges.values()]
  }, [visibleAgents, groups, refolds, groupParent, roleColor, messages, msgNow, agentsById, agentLookup, neutralRoleColor, edgeType, station, radial, roundedCorners, options.nodeStyle, options.edges, reducedMotion, motionPaused, runMoving, workingColor, volume, volumeRole, nodeArrival.arrivedKey, groupEdgeColor, messageColor, edgeMix, edgeInk, edgeDoneOpacity, messageDash, positions, agentSize, groupSize, nodeDims.dims, options.layout])

  const agentsTabShown = showsAgentsTab(run.summary, Object.keys(run.agents).length)
  const onNodeClick: NodeMouseHandler<CanvasNode> = useCallback((_e, node) => pickAgent(node.id), [pickAgent])
  /** Takes one agent onto the stage; focus goes back to what opened it when the view closes. */
  const openAgentView = useCallback((id: string): void => {
    const from = document.activeElement
    focusOpener.current = from instanceof HTMLElement && from !== document.body ? { el: from, testId: from.getAttribute('data-testid') } : null
    selectAgent(id)
    setFocusAgentId(id)
  }, [selectAgent])
  const closeAgentView = useCallback((): void => {
    const id = focusAgentId
    setFocusAgentId(null)
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const opener = focusOpener.current
        focusOpener.current = null
        // The opener may have re-mounted while the view was open (the panel's button): find it again by its test id.
        const again = opener?.el.isConnected ? opener.el : opener?.testId ? bodyRef.current?.querySelector<HTMLElement>(`[data-testid="${opener.testId}"]`) : null
        if (again) return again.focus({ preventScroll: true })
        const node = id ? document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`) : null
        ;(node ?? bodyRef.current?.querySelector<HTMLElement>('[data-testid="agent-focus-open"], .live-stage button'))?.focus({ preventScroll: true })
      })
    )
  }, [focusAgentId])
  const onNodeDoubleClick: NodeMouseHandler<CanvasNode> = useCallback((_e, node) => { if (!node.id.startsWith('group:')) openAgentView(node.id) }, [openAgentView])

  // A selected "done" group lists its reports in the side panel.
  const finishedGroup: FinishedGroup | undefined = useMemo(() => {
    if (!selectedAgentId?.startsWith('group:')) return undefined
    const parentId = selectedAgentId.slice('group:'.length)
    const members = groups.get(parentId)
    if (!members) return undefined
    return {
      parentName: groupParentName(parentId),
      agents: members,
      // Members deeper than a direct report say which agent they ran under (earlier sessions: never).
      underOf: (a) => (isEarlierKey(parentId) || !a.parentId || a.parentId === parentId ? undefined : (lookupLabel(agentLookup.get(a.parentId)) ?? 'an earlier agent')),
      onPick: (id) => selectAgent(id),
      onExpand: () => expandGroup(parentId)
    }
  }, [selectedAgentId, groups, selectAgent, expandGroup, groupParentName, agentLookup])
  const finishedCount = [...groups.values()].reduce((n, g) => n + g.length, 0)

  // What Send does (model 3): reply while the session is open; on the chain's newest ended run it continues the
  // conversation; a run with no saved session can only start a new run.
  const sendMode: 'reply' | 'continue' | 'new' = sessionOpen ? 'reply' : canContinue ? 'continue' : 'new'
  // L4: the danger Banner names the error, so the mode line does not repeat it.
  const endedCopy = sendMode === 'reply' ? undefined : endedComposerCopy(run.summary, { continuable: canContinue, cutWhile: run.cutWhile, errorShown: !!run.summary.error })
  const openCardCount = (run.ruleRequests?.length ?? 0) + (run.questions?.length ?? 0) + run.proposals.length + (run.mergeReviews?.length ?? 0) + run.permissions.length + (run.mcpInstalls?.length ?? 0)
  const modeLabel =
    sendMode === 'reply'
      ? asAssistant && !isSetupRun
        ? assistantModeLabel({ status, openCards: openCardCount })
        : isSetupRun
        ? 'Answering the Architect'
        : `Replying to ${rootName}`
      : status === 'paused' && sendMode === 'continue'
        ? 'Paused at a usage limit. Send to continue with its memory.'
        : // One word for a run that ended at its spending limit, as in the hold card, the status sentence and the agent card (walk M4).
          stoppedAtLimit(run.summary) && endedCopy?.mode === 'continue'
          ? 'Stopped at its spending limit. Send to continue with its memory.'
          : (endedCopy?.modeLabel ?? '')
  const primaryLabel = sendMode === 'new' ? 'Start' : 'Send'
  const placeholder =
    sendMode === 'reply'
      ? isSetupRun
        ? 'Your answer'
        : asAssistant
          ? ASSISTANT_REPLY_LABEL
          : 'Your reply'
      : (endedCopy?.placeholder ?? '')

  // The live run settings row (docs/design/ux-review-run-start-pre.md): Model, Effort, Permission, Goal in the composer.
  // A main-owned change (model switch, permission mode) comes back as a RunSummary and no event, so it goes into the store here.
  const onLiveRunChanged = (summary: RunSummary): void => {
    if (summary.id !== runId) {
      void openRun(summary.id).then(() => focusComposer())
      return
    }
    useAppStore.setState((state) => {
      const current = state.runs[summary.id]
      return current ? { runs: { ...state.runs, [summary.id]: { ...current, summary } } } : {}
    })
  }
  const liveGoalShown = liveGoal(run.summary, project)
  const liveRow = (
    <RunSettingsRow surface="live">
      {/* One key per control (they are siblings): a shared run-id key left stale copies behind after a run switch. */}
      <LiveModelSwitch key={`model:${runId}`} inRow run={run.summary} onRunChanged={onLiveRunChanged} />
      {sendMode !== 'new' && <LiveEffortControl key={`effort:${runId}`} run={run.summary} project={project} onRunChanged={onLiveRunChanged} />}
      {sendMode !== 'new' && <LivePermissionMode key={`permission:${runId}`} run={run.summary} project={project} onRunChanged={onLiveRunChanged} />}
      {liveGoalShown && (sendMode === 'reply' && !run.summary.overrides?.execMode
        ? <LivePreferences key={runId} goal={liveGoalShown} run={run.summary} project={project} plan={run.plan} catalog={routing.catalog}
            onRunChanged={onLiveRunChanged} onComplete={(message) => {
              setPreferenceError(message ? { message, runId } : null)
              requestAnimationFrame(() => {
                const state = useAppStore.getState()
                if (state.view === 'run' && activeRun(state)?.summary.id === runId) focusComposer()
              })
            }} />
        : <GoalReadOnly goal={liveGoalShown} />)}
    </RunSettingsRow>
  )

  // Install approval cards: open ones first (one expanded, the rest collapsed), answered ones until dismissed.
  const openInstalls = run.mcpInstalls ?? []
  const resolvedInstalls = Object.values(run.mcpResolved ?? {}).filter((r) => !dismissedInstalls[r.request.id])
  const cardItems: { request: McpInstallRequest; outcome?: McpInstallOutcome }[] = [
    ...openInstalls.map((request) => ({ request })),
    ...resolvedInstalls.map((r) => ({ request: r.request, outcome: r.outcome }))
  ]

  // The hold card and the "Needs you" line under the canvas resize it; re-fit once that settles (never after the user moved the view).
  const cardsKey =
    cardItems.map((c) => `${c.request.id}:${c.outcome ? 'r' : 'o'}`).join('|') +
    `/${run.permissions.length}.${run.proposals.length}.${run.questions?.length ?? 0}.${run.ruleRequests?.length ?? 0}.${run.mergeReviews?.length ?? 0}.${status === 'paused' ? 'p' : ''}`
  useEffect(() => {
    const t = setTimeout(() => {
      // A panel glide is still resizing the stage: refit once when it settles.
      if (isLayoutMoving()) {
        refitPending.current = true
        return
      }
      autoFit(fitMs(reducedMotion))
    }, 80)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardsKey, fitView])

  // The decisions live in the conversation (N7). A jump to one when the conversation is off screen (the panel hidden or
  // a rail, another tab, another stage tab) shows the panel and the Conversation tab first, then focuses.
  const revealDecisionsRef = useRef<() => boolean>(() => false)
  revealDecisionsRef.current = (): boolean => {
    const region = bodyRef.current?.querySelector<HTMLElement>('[data-testid="decisions"]')
    if (region && region.getClientRects().length > 0) return false
    if (sidePanel) showDock(false)
    setSideTab('transcript')
    return true
  }
  // Focus the first decision button (the primary one when there is one); the region itself is the fallback (tabIndex -1).
  // The jump is usually started with Enter (sidebar Needs you, Home, Inbox) or a shortcut, so a key is often still down when
  // it runs. The rule (DecisionCard.tsx): no decision is ever answered by a key press that began before the card's action
  // had focus. While a key is down focus rests on the region (not a button, named, so the user sees where they landed);
  // the target button takes focus after the last key-up, only when focus is still on the opener or the region.
  const cancelLateFocus = useRef<(() => void) | null>(null)
  useEffect(() => () => cancelLateFocus.current?.(), [])
  const focusDecision = useCallback((): void => {
    const go = (): void => {
      const region = bodyRef.current?.querySelector<HTMLElement>('[data-testid="decisions"]')
      if (!region) return
      cancelLateFocus.current?.()
      cancelLateFocus.current = null
      const take = (): void => {
        // A folded proposal lands on Details: the user must see what Approve covers first.
        const details = region.querySelector<HTMLElement>('.decision-card[data-focus-details="true"] .decision-details')
        const foldedDetails = details && details.offsetParent !== null && details.getAttribute('aria-expanded') !== 'true' ? details : null
        const target =
          foldedDetails ??
          region.querySelector<HTMLElement>('.decision-footer .btn.primary:not([disabled])') ??
          region.querySelector<HTMLElement>('button:not([disabled]), textarea, input, select') ??
          region
        target.focus()
        target.scrollIntoView?.({ block: 'nearest' })
      }
      if (!keysAreHeld()) {
        take()
        return
      }
      const opener = document.activeElement
      region.focus({ preventScroll: true })
      region.scrollIntoView?.({ block: 'nearest' })
      cancelLateFocus.current = whenKeysReleased(() => {
        cancelLateFocus.current = null
        if (!region.isConnected || typingElsewhere(region) || !focusIsFree(document.activeElement, document.body, [opener, region])) return
        take()
      })
    }
    if (revealDecisionsRef.current()) requestAnimationFrame(() => requestAnimationFrame(go))
    else go()
  }, [])

  // A jump from the sidebar's "Needs you" list asks the first decision of this run to take focus.
  useEffect(() => {
    if (!pendingFocus) return
    // A jump from the Needs-you list names the decision: show that card, then move focus into it.
    const request = useAppStore.getState().pendingDecisionRequest
    if (request) setPickedDecision(request)
    const t = setTimeout(
      () => {
        focusDecision()
        clearDecisionFocus()
      },
      request ? 60 : 0
    )
    return () => clearTimeout(t)
  }, [pendingFocus, clearDecisionFocus, focusDecision])

  // Ctrl+. or Alt+D jumps to the pending decision from anywhere on this run (spec 12.1, N4).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const jump = (e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && e.key === '.') || (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && e.key.toLowerCase() === 'd')
      // No guard here: with nothing waiting the registered handler answers "No decision is waiting on this run.".
      if (!jump) return
      e.preventDefault()
      runMenuAction('go-to-decision')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Application menu handlers (docs/design/ux-review-menu.md H2): the canvas actions only this view can run. The refs
  // carry the latest state so the registration happens once per mounted run view, not on every render.
  const menuRef = useRef({ conversation: false, hasDecision: false, toggleCollapse: () => {}, toggleLayout: () => {}, fit: () => {}, moved: () => {} })
  useEffect(() => {
    const NO_CANVAS = 'Open a run on Live to use the canvas.'
    const onCanvas = (run: () => void): string | void => {
      const m = menuRef.current
      if (m.conversation || (canvasRef.current?.querySelector('.live-stage')?.clientHeight ?? 1) < 8) return NO_CANVAS
      run()
    }
    const offs = [
      registerMenuHandler('canvas-zoom-in', () => onCanvas(() => (factoryModeRef.current ? factoryRef.current?.zoomIn() : officeModeRef.current ? officeRef.current?.zoomIn() : (menuRef.current.moved(), zoomInCanvas({ zoomIn }, reducedRef.current))))),
      registerMenuHandler('canvas-zoom-out', () => onCanvas(() => (factoryModeRef.current ? factoryRef.current?.zoomOut() : officeModeRef.current ? officeRef.current?.zoomOut() : (menuRef.current.moved(), zoomOutCanvas({ zoomOut }, reducedRef.current))))),
      registerMenuHandler('canvas-fit', () => onCanvas(() => (factoryModeRef.current ? factoryRef.current?.fit() : officeModeRef.current ? officeRef.current?.fit() : menuRef.current.fit()))),
      registerMenuHandler('toggle-hide-finished', () => factoryModeRef.current ? 'All agents are shown on the Factory Floor.' : officeModeRef.current ? 'All agents are shown in Pocket Office.' : onCanvas(() => menuRef.current.toggleCollapse())),
      registerMenuHandler('toggle-conversation', () => menuRef.current.toggleLayout()),
      registerMenuHandler('go-to-decision', () => {
        if (!menuRef.current.hasDecision || !bodyRef.current?.querySelector('[data-testid="decisions"]')) return 'No decision is waiting on this run.'
        focusDecision()
      })
    ]
    return () => offs.forEach((off) => off())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomIn, zoomOut, fitView, focusDecision])

  // Re-fit when the canvas itself changes size (window resize, side panel, the line under it), until the user moves the view.
  const canvasRef = useRef<HTMLDivElement>(null)
  const compactJarvis = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (registerJarvis && canvasRef.current) registerJarvis({
      canvas: canvasRef.current, compact: dockHidden ? undefined : compactJarvis.current ?? undefined
    })
  }, [registerJarvis, dockHidden])
  const reducedRef = useRef(reducedMotion)
  const refitPending = useRef(false)
  reducedRef.current = reducedMotion
  // The canvas width in 8 px steps decides which form each drawer control takes (lib/canvasToolbar.ts). Read before the
  // first paint, so the drawer never draws one form and then another.
  const [frameWidth, setFrameWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = canvasRef.current
    if (!el) return undefined
    const read = (w: number): void => setFrameWidth(Math.round(w / 8) * 8)
    read(el.getBoundingClientRect().width)
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.borderBoxSize?.[0]
      read(box ? box.inlineSize : el.getBoundingClientRect().width)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // What sits under the drawer (a scene's or the conversation's stage, the output pane) clears the drawer's real height:
  // in a narrow canvas its controls can wrap onto a second line.
  const drawerRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const drawer = drawerRef.current
    const canvas = canvasRef.current
    if (!drawer || !canvas) return undefined
    const apply = (): void => {
      const h = drawer.offsetHeight
      if (h > 0) canvas.style.setProperty('--live-drawer-clear', `${h + 24}px`)
      else canvas.style.removeProperty('--live-drawer-clear')
    }
    apply()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(apply)
    ro.observe(drawer)
    return () => {
      ro.disconnect()
      canvas.style.removeProperty('--live-drawer-clear')
    }
  }, [])
  const autoFitRef = useRef(autoFit)
  autoFitRef.current = autoFit
  useEffect(() => {
    const el = canvasRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let t: ReturnType<typeof setTimeout> | undefined
    let first = true
    const ro = new ResizeObserver(() => {
      if (first) {
        first = false
        return
      }
      clearTimeout(t)
      t = setTimeout(() => {
        // The sidebar or the panel is gliding: no refit per frame, one when it settles (lib/layoutMotion.ts).
        if (isLayoutMoving()) {
          refitPending.current = true
          return
        }
        autoFitRef.current(zoomEaseMs(reducedRef.current))
      }, 100)
    })
    const unsettled = onLayoutSettled(() => {
      if (!refitPending.current) return
      refitPending.current = false
      autoFitRef.current(zoomEaseMs(reducedRef.current))
    })
    ro.observe(el)
    return () => {
      clearTimeout(t)
      unsettled()
      ro.disconnect()
    }
  }, [fitView])

  // Keyboard zoom while the canvas has focus: + / - and 0 to fit (the drawer's buttons do the same).
  const onCanvasKey = (e: React.KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    // Enter / Space on a focused node select it even when it already looks selected (a done group holding the
    // selected agent): React Flow only emits a 'select' change for an unselected node. Buttons inside a node keep the key.
    const target = e.target as HTMLElement
    if ((e.key === 'Enter' || e.key === ' ') && target.classList.contains('react-flow__node')) {
      const nodeId = target.getAttribute('data-id')
      if (nodeId && useAppStore.getState().selectedAgentId !== nodeId) pickAgent(nodeId)
      return
    }
    if (e.key === '+' || e.key === '=') {
      markMoved()
      zoomInCanvas({ zoomIn }, reducedMotion)
    } else if (e.key === '-' || e.key === '_') {
      markMoved()
      zoomOutCanvas({ zoomOut }, reducedMotion)
    } else if (e.key === '0') userFit()
  }

  const selectedAgent = selectedAgentId ? agentLookup.get(selectedAgentId) : undefined
  const rootAgent = useMemo(() => agents.find((a) => a.parentId === null), [agents])
  const returnToOffice = (id: string): void => {
    selectAgent(null)
    requestAnimationFrame(() => {
      const body = bodyRef.current
      const person = body?.querySelector<HTMLElement>(`[data-office-worker-id="${CSS.escape(id)}"]`)
      if (person) { person.focus(); return }
      const entry = body?.querySelector<HTMLElement>(`[data-office-agent-id="${CSS.escape(id)}"]`)
      const directory = entry?.closest('details')
      if (directory) directory.open = true
      ;(entry ?? body?.querySelector<HTMLElement>('[data-testid="office-stage"]'))?.focus()
    })
  }
  /** Back to floor (and Escape in the panel): focus the worker's button on the floor; nothing in the run changes. */
  const returnToFloor = (id: string): void => {
    requestAnimationFrame(() => {
      if (factoryRef.current?.focusWorker(id)) return
      // An earlier-session agent is not on the floor: land on Find a worker instead.
      focusFactoryEntry()
    })
  }
  /** Find a worker through the scene handle (section 6.8); else the floor's first worker button. Focus never falls to the page body. */
  const focusFactoryEntry = (): void => {
    if (factoryRef.current?.focusFind()) return
    const body = bodyRef.current
    const target = body?.querySelector<HTMLElement>('[data-testid="factory-find"]') ?? body?.querySelector<HTMLElement>('[data-testid="factory-worker"]')
    target?.focus()
  }
  const factoryOn = options.presentation === 'factory-floor'
  const factoryAgents = useMemo<FactoryAgentInput[]>(
    () => (factoryOn ? [...agentLookup.values()].map((agent) => factoryAgent(agent, { session: chain.origin.has(agent.id) ? 'earlier' : 'current' })) : []),
    [factoryOn, agentLookup, chain.origin]
  )
  // The full conversation and the composer always address the lead.
  const subject = sidePanel && selectedAgent ? selectedAgent : rootAgent
  const origin = subject && chain.origin.get(subject.id)
  const subjectId = origin?.agentId ?? subject?.id ?? 'root'
  const session = origin?.runId ?? (subjectId === 'root' ? undefined : runId)
  const feed = useMemo(() => agentFeed(upto, subjectId, session), [upto, subjectId, session])
  const whoOf = useCallback(
    (memberId: string, agentId: string) => {
      const a = (useAppStore.getState().runs[memberId] ?? run).agents[agentId]
      if (!a) return undefined
      return { name: agentLabel(a), mark: initials(a.name), color: roleColor(a.roleId, a.roleSlug) }
    },
    [roleColor, run]
  )
  // Quiet lines by time (never invented): plan steps that started (main-owned startedAt), agents handed work, and
  // decisions answered in this app session (P3's journal of *.resolved events).
  const answered = useAnsweredEntries()
  const interruptedAt = useAppStore((s) => s.interruptedAt[runId])
  const streamLines = useMemo((): StreamLine[] => {
    if (session) return []
    const marks = streamMarks({
      steps: run.plan?.steps,
      agents: Object.values(run.agents).filter(a => !a.parentId || a.parentId === subjectId).map((a) => ({ id: a.id, parentId: a.parentId, startedAt: a.startedAt, label: agentLabel(a) })),
      labelOf: (id) => (run.agents[id] ? agentLabel(run.agents[id]) : undefined)
    })
    const answers = answered
      .filter((x) => !x.restored && x.item.runId === runId && x.item.answer)
      .map((x) => ({ key: `answered:${x.item.id}`, at: x.item.answer!.at, kind: 'answered' as const, text: `${x.item.answer!.text}${x.item.answer!.by ? ` (${x.item.answer!.by})` : ''} · ${x.item.title}` }))
    // "You stopped this turn" (M3): the Interrupt turn presses of this window, with only the facts the log has.
    const stops = (interruptedAt ?? []).map((at) => ({ key: `interrupted:${at}`, at, kind: 'interrupted' as const, text: interruptedText(lastBeforeIsYours(run.transcript, at)) }))
    return [...marks.map((m) => ({ key: m.key, at: m.at, kind: m.kind, text: m.text })), ...answers, ...stops]
  }, [run.plan?.steps, run.agents, run.transcript, answered, runId, interruptedAt, session, subjectId])
  // M-3: a feed already at its cap would cut what an earlier load adds, so the button is not offered then.
  const loadEarlierRow =
    earlierToLoad > 0 && feed[0]?.kind !== 'omitted' ? (
      <div className="chain-load-earlier" ref={loadEarlierRef}>
        <Button
          variant="ghost"
          size="sm"
          testId="chain-load-earlier"
          onClick={() => {
            // Never disabled while loading: a disabled button would drop keyboard focus.
            if (loadingEarlier) return
            setLoadingEarlier(true)
            // The feed's scroll area: focus lands there when the button goes away (everything loaded).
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
  // A new chain member to show (after Send, End session, History): clear the request when it has no divider to scroll to.
  useEffect(() => {
    if (!chainFocusRun) return undefined
    const t = setTimeout(() => useAppStore.setState((st) => (st.chainFocusRun === chainFocusRun ? { chainFocusRun: null } : {})), 2500)
    return () => clearTimeout(t)
  }, [chainFocusRun])

  // Every open decision as one card; the tray lists them all and shows one at a time. The newest is selected.
  const who = (agentId: string): string => run.agents[agentId]?.name ?? 'An agent'
  const short = (t: string, n = 40): string => {
    const c = Array.from(oneLine(t, 10_000))
    return c.length > n ? `${c.slice(0, n - 1).join('')}…` : c.join('')
  }
  const decisionItems: DecisionItem[] = [
    ...(run.ruleRequests ?? []).map((r) => ({
      key: r.id,
      label: `Rules: ${short(r.rules.join(', '))}`,
      node: <RuleRequestCard runId={runId} request={r} who={who(r.agentId)} onDecide={(d) => decideRules(r.id, d)} />
    })),
    ...(run.questions ?? []).map((q) => ({
      key: q.id,
      label: `Question: ${short(q.question)}`,
      node: <QuestionCard runId={runId} question={q} who={isSetupRun ? 'The Architect' : who(q.agentId)} onAnswer={(a) => answerQuestion(q.id, a)} />
    })),
    ...run.proposals.map((p) => ({
      key: p.id,
      label: `${proposalKindLabel(p.kind, projectKindOf(project))}: ${short(p.title)}`,
      node: <ProposalCard runId={runId} who={isSetupRun ? 'The Architect' : who(p.agentId)} agentId={isSetupRun ? undefined : p.agentId} proposal={p} currentRoles={project.roles} onDecide={(d) => trackProposal(p, d)} />
    })),
    ...(run.mergeReviews ?? []).map((m) => ({
      key: m.id,
      label: `Merge ${short(m.agentName, 24)}`,
      node: <MergeReviewCard runId={runId} review={m} onDecide={(d) => decideMerge(m.id, d)} />
    })),
    ...run.permissions.map((p) => ({
      key: p.id,
      label: short(permissionTitle(p.toolName, p.input)),
      node: <PermissionCard runId={runId} request={p} who={who(p.agentId)} onDecide={(d) => decide(p.id, d)} />
    })),
    ...cardItems.map((it) => ({
      key: it.request.id,
      label: `Install ${short(it.request.spec.name, 28)}`,
      node: (
        <McpInstallCard
          runId={runId}
          request={it.request}
          agentName={who(it.request.agentId)}
          resolved={it.outcome}
          onDismiss={() => setDismissedInstalls((d) => ({ ...d, [it.request.id]: true }))}
        />
      )
    }))
  ]
  // Answered install records sit first so a real decision is never hidden behind one.
  const isRecord = (key: string): boolean => resolvedInstalls.some((r) => r.request.id === key)
  decisionItems.sort((a, b) => Number(isRecord(b.key)) - Number(isRecord(a.key)))
  // Factory Floor: the agents the open decisions wait on, from the same lists the tray is built from (a DecisionItem
  // carries no agent id). Proposals count against the root; an answered install record is not a decision.
  const needsYouKey = factoryOn
    ? [
        ...(run.ruleRequests ?? []).map((r) => r.agentId),
        ...(run.questions ?? []).map((q) => q.agentId),
        ...(run.proposals.length > 0 ? [rootAgent?.id ?? 'root'] : []),
        ...(run.mergeReviews ?? []).map((m) => m.agentId),
        ...run.permissions.map((p) => p.agentId),
        ...cardItems.filter((it) => !it.outcome).map((it) => it.request.agentId)
      ].join('\n')
    : ''
  const needsYouIds = useMemo(() => (needsYouKey ? [...new Set(needsYouKey.split('\n'))] : []), [needsYouKey])
  const pickedAt = decisionItems.findIndex((d) => d.key === pickedDecision)
  // Until the user picks one, the tray shows the first open decision (blocking kinds first), not the newest arrival.
  const firstPending = defaultDecisionIndex(
    decisionItems.map((d) => d.key),
    isRecord
  )
  const selectedDecision = pickedAt >= 0 ? pickedAt : firstPending
  const shownKey = decisionItems[selectedDecision]?.key ?? null
  // The newest decision is shown until the user touches the tray; then that card stays put when later requests arrive.
  const pinShown = (): void => {
    if (shownKey && shownKey !== pickedDecision) setPickedDecision(shownKey)
  }

  // One short polite line when a new decision arrives. The tray itself is not a live region: expanding Details would
  // otherwise read a whole proposal body aloud.
  const seenDecisions = useRef<{ runId: string; keys: Set<string> } | null>(null)
  const decisionKeys = decisionItems.map((d) => d.key).join('|')
  const toggleRunLayout = (): void => {
    const next = conversation ? 'canvas' : 'conversation'
    setToggledTo(next)
    window.clearTimeout(toggleTimer.current)
    toggleTimer.current = window.setTimeout(() => setToggledTo(null), 400)
    setRunLayout(runId, next)
  }
  menuRef.current = { conversation, hasDecision: decisionItems.length > 0, toggleCollapse, toggleLayout: () => toggleRunLayout(), fit: userFit, moved: markMoved }
  useEffect(() => {
    const prior = seenDecisions.current
    const now = new Set(decisionItems.filter((d) => !isRecord(d.key)).map((d) => d.key))
    seenDecisions.current = { runId, keys: now }
    // First look at a run (or a different run in this view): what is already open is not an arrival.
    if (!prior || prior.runId !== runId) {
      setArrival(undefined)
      return
    }
    const seen = prior.keys
    const fresh = decisionItems.find((d) => now.has(d.key) && !seen.has(d.key))
    if (fresh) setArrival((a) => ({ text: `New decision: ${fresh.label}`, n: (a?.n ?? 0) + 1 }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decisionKeys, runId])

  // Unread while the dock is hidden, from real events only: a new reply from the root agent or a new open decision since
  // the dock was last on screen. Nothing is invented for a run that was already quiet.
  const rootAgentId = rootAgent?.id ?? 'root'
  const replyCount = useMemo(() => run.transcript.reduce((n, e) => (e.agentId === rootAgentId && e.block.kind === 'text' && e.source !== 'harness' ? n + 1 : n), 0), [run.transcript, rootAgentId])
  const openDecisionKeys = decisionItems.filter((d) => !isRecord(d.key)).map((d) => d.key)
  const openDecisionList = openDecisionKeys.join('|')
  const dockSeen = useRef({ replies: replyCount, keys: new Set(openDecisionKeys) })
  useEffect(() => {
    if (dockClosed) return
    dockSeen.current = { replies: replyCount, keys: new Set(openDecisionKeys) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dockClosed, replyCount, openDecisionList])
  const dockUnread = dockClosed && (replyCount > dockSeen.current.replies || openDecisionKeys.some((k) => !dockSeen.current.keys.has(k)))
  // A new reply while hidden is said once per hide period (a new decision is already announced above).
  const saidReply = useRef(false)
  useEffect(() => {
    if (!dockClosed) {
      saidReply.current = false
      return
    }
    if (replyCount > dockSeen.current.replies && !saidReply.current) {
      saidReply.current = true
      setArrival((a) => ({ text: 'New reply in the conversation', n: (a?.n ?? 0) + 1 }))
    }
  }, [dockClosed, replyCount])

  // What the user approved in this view; the setup banner only claims what was actually applied.
  const trackProposal = async (p: Proposal, d: ProposalDecision): Promise<void> => {
    await decideProposal(p.id, d)
    if (d.behavior === 'approve') setApprovedKinds((k) => (k.includes(p.kind) ? k : [...k, p.kind]))
  }

  // Walk M2 (ux-review-org-change-session-pre.md): never on a run cut off by a quit, and an org change needs an approval.
  const setupDone = setupBannerShows({ summary: run.summary,setupComplete: project.setup?.state === 'complete', cut: !!run.cutWhile, approved: approvedKinds })
  const orgChangeRun = isOrgChangeRun(run.summary)
  // A short run area shows the decisions compact (their bodies behind Details, a proposal opening on Details), as the old
  // tray did in a short frame. Measured on the split (canvas, panel and box), never on the conversation itself: compact
  // folds rows around the conversation, and measuring what it changes would flip it back and forth. Hysteresis on top.
  const [compactDecisions, setCompactDecisions] = useState(false)
  useEffect(() => {
    const el = bodyRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const read = (): void => {
      if (el.clientHeight === 0) return
      setCompactDecisions((was) => el.clientHeight < DECISIONS_COMPACT_BELOW + (was ? DECISIONS_COMPACT_MARGIN : 0))
    }
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [sidePanel, layout])
  // The decisions live at the end of the conversation (Live.md N7, OPEN-QUESTIONS 10): the same cards and answer paths as
  // before, one shown at a time (DecisionTray), after the newest item and outside its live log. Nothing here takes focus
  // by itself; the jump (Ctrl+. or Alt+D, Needs you, the line under the canvas) waits for key-up as before.
  const decisionsRegion = (
    <section className="live-decisions" data-testid="decisions" data-compact={compactDecisions ? 'true' : undefined} aria-label="Decisions" tabIndex={-1} title="Ctrl+. or Alt+D jumps to the first decision button" aria-keyshortcuts="Control+Period Alt+D">
      <DecisionTray items={decisionItems} selected={selectedDecision} onSelect={(i) => setPickedDecision(decisionItems[i].key)} onPin={pinShown} />
    </section>
  )
  const conversationFeed = <TranscriptPanel variant="conversation" runId={runId} tagRunId={chainIds[chainIds.length - 1]} key={subject?.id ?? 'root'} agent={subject} entries={[]} feed={feed} firstSession={session ?? upto[0]?.summary.id} lead={session ? null : loadEarlierRow} showThinking={stageThinking} tail={decisionsRegion} tailKey={decisionKeys} whoOf={whoOf} lines={streamLines} />
  // A hidden panel, a rail or another tab never hides a decision: a one-line "Needs you" under the canvas shows it.
  const decisionsVisible = decisionsShown({ layout, dockState, tab: storedTab })

  // Which drawer controls show, and in what form (lib/canvasToolbar.ts); everything not drawn in the row is in the View menu.
  const toolbarInput: ToolbarInput = {
    scene: isScenePresentation(options.presentation),
    conversation,
    agentView: !!focusAgentId,
    agentCount: counts.all,
    dockClosed,
    detailsOffScreen: false,
    earlierToLoad,
    canFold: agents.length > 1 || chain.earlier.length > 0,
    frameWidth
  }
  const toolbar: ToolbarPlan = planToolbar(toolbarInput)
  const chartShown = !conversation && !focusAgentId && !isScenePresentation(options.presentation)
  const chartFileWidth = chartShown && fileLayout?.mode === 'beside' ? fileLayout.width : null
  useLayoutEffect(() => {
    const stage = canvasRef.current?.querySelector<HTMLElement>('.live-stage')
    const hadFreeStage = freeStageWidth.current !== null
    freeStageWidth.current = stage && chartFileWidth !== null ? Math.max(1, stage.clientWidth - chartFileWidth - 24) : null
    if (chartShown && (hadFreeStage || freeStageWidth.current !== null)) {
      autoFitRef.current(reducedMotion || document.documentElement.hasAttribute('data-resizing') ? 0 : 260)
    }
  }, [chartShown, chartFileWidth, frameWidth, reducedMotion])
  // The run details (RunMeta) list in the context row's popover. Model and permission mode are left out while the
  // message box's settings row shows them (lib/runDetails.ts).
  const totalAgents = agents.length + chain.earlier.reduce((n, g) => n + g.agents.length, 0)
  const settingsRow = !successor
  const permissionControl = sendMode !== 'new'
  const popoverOmit = detailsOmit({ composerShown: !dockHidden, settingsRow, permissionControl })
  // A row in the Run details popover that opens a panel tab (plan, outputs) shows the panel; the popover then unmounts
  // with focus in it, so focus lands on the tab the row selected (unless the row's own path already moved it).
  const revealFromDetails = (): void => {
    if (!dockClosed) return
    showDock(false)
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const active = document.activeElement
        if (active && active !== document.body && active.isConnected) return
        bodyRef.current?.querySelector<HTMLElement>('.live-dock [role=tab][aria-selected=true]')?.focus({ preventScroll: true })
      })
    )
  }
  // The drawer floats over the org chart; over a scene, the conversation or the one-agent view (each has its own controls
  // along its top edge) the stage starts under it, so it never covers them.
  const drawerPlace: 'over' | 'above' = chartShown ? 'over' : 'above'
  const toggleDrawer = (): void => {
    const next = !drawerCollapsed
    writeDrawerCollapsed(window.localStorage, next)
    setDrawerCollapsed(next)
  }
  const loadEarlier = (): void => {
    if (loadingEarlier) return
    setLoadingEarlier(true)
    void loadEarlierSessions(runId).finally(() => {
      setLoadingEarlier(false)
      requestAnimationFrame(() => {
        if (factoryModeRef.current) { focusFactoryEntry(); return }
        const person = bodyRef.current?.querySelector<HTMLElement>('[data-office-worker-id]')
        if (person) { person.focus(); return }
        const directoryTarget = bodyRef.current?.querySelector<HTMLElement>('[data-office-agent-id]')
        const directory = directoryTarget?.closest('details')
        if (directory) directory.open = true
        directoryTarget?.focus()
      })
    })
  }
  const liveContext = useMemo(() => ({ openAgentView, finished: finishedGroup }), [openAgentView, finishedGroup])
  const ci = run.ciWatch
  const ciStatus = ci && (!sessionOpen && ['watching', 'queued', 'running', 'retrying'].includes(ci.state)
    ? ciLabels.stopped : ciLabels[ci.state])
  const sceneInspector = usesScenePalette(options.presentation) || factoryOn
  const planSignal = specialistSignal(run.sessionLoop, !sessionOpen)
  const voiceRunId = !registerJarvis && sendMode === 'reply' && !session && !run.summary.hold ? runId : undefined
  const officeMessages = usesScenePalette(options.presentation) && selectedAgent ? (messages ?? []).filter((m) => m.from === selectedAgent.id || m.to === selectedAgent.id) : []

  return (
    <FrameProvider announcement={arrival} compact={compactDecisions}>
    {ci && <CiAnnouncement key={runId} text={`CI · ${ciStatus} · ${ci.repo} #${ci.runId} · ${ci.sha.slice(0, 7)}`} />}
    <div className="live-view" data-kind={projectKindOf(project) === 'engagement' ? 'engagement' : undefined}>
      {setupDone && (
        <Banner
          tone="success"
          testId="setup-complete"
          title={orgChangeRun ? orgChangeBannerTitle(approvedKinds, projectKindOf(project)) : `Setup complete: ${[project.setup?.architecturePath ? 'architecture' : '', `${project.roles.length} role${project.roles.length === 1 ? '' : 's'}`, approvedKinds.includes('settings') ? 'settings applied' : ''].filter(Boolean).join(', ')}`}
          actions={
            <>
              <Button size="sm" variant="primary" onClick={() => setView('team')}>
                Open Team
              </Button>
              {sessionOpen && (
                <Button size="sm" onClick={() => void stopRun()} title="Ends the setup session.">
                  End session
                </Button>
              )}
            </>
          }
        >
          {orgChangeRun ? 'Review the changes on the Team tab.' : 'The Architect is done. Review the team on the Team tab.'}
        </Banner>
      )}
      {savingAsProject && <SaveAsProjectDialog summary={run.summary} onClose={() => setSavingAsProject(false)} />}
      <ProposalNextNote runId={run.summary.id} />
      <div className="live-split" ref={bodyRef} data-layout={layout} data-dock={dockState} data-specialists={planSignal ? '' : undefined}>
        <div className="live-main">
          <div className="live-canvas" ref={canvasRef} data-place={drawerPlace} data-testid="live-canvas" data-file-beside={chartFileWidth !== null || undefined} style={chartFileWidth === null ? undefined : { '--live-file-width': `${chartFileWidth}px` } as CSSProperties}>
            <RunMetaAnnouncer run={run} />
            <div ref={drawerRef} className="live-drawer" role="toolbar" aria-label="Canvas toolbar" data-testid="canvas-drawer" data-float={drawerPlace} data-collapsed={drawerCollapsed ? 'true' : 'false'}>
              <button
                type="button"
                className="icon-btn size-sm live-drawer-toggle"
                data-testid="canvas-drawer-toggle"
                aria-label="Canvas tools"
                aria-expanded={!drawerCollapsed}
                aria-controls={drawerBodyId}
                title={drawerCollapsed ? 'Show canvas tools' : 'Hide canvas tools'}
                onClick={toggleDrawer}
              >
                <Icon icon={drawerCollapsed ? ChevronRight : ChevronLeft} size="sm" />
              </button>
              {/* The Run details button only (owner, 2026-12-13: the tab's dot already shows the state): its popover holds
                  the status sentence first, then every fact (RunMeta). Outside the collapsible body, like the toggle. */}
              <div className="live-drawer-status" data-testid="run-meta">
                <Popover
                  trigger={<Icon icon={Info} size="sm" />}
                  triggerLabel="Run details"
                  triggerTitle="Run details: time, cost, agents, plan and more"
                  triggerClassName="icon-btn size-sm live-details-trigger"
                  label="Run details"
                  role="group"
                  placement="bottom-start"
                  className="live-details-panel"
                  testId="run-details-panel"
                  triggerTestId="run-details"
                >
                  {({ close }) => (
                  <>
                  <div className="live-details-sentence ui-sum live-sum" data-testid="run-sentence">
                    <RunSentence run={run} project={project} agentCount={totalAgents} volume={volume} />
                  </div>
                  <RunMeta run={run} project={project} agentCount={totalAgents} omit={popoverOmit} onReveal={revealFromDetails} />
                  <RunDetailsActions runId={runId} onSaveAsProject={() => setSavingAsProject(true)} onDone={close} />
                </>
                )}
                </Popover>
              </div>
              <div className="live-drawer-body" id={drawerBodyId} data-testid="canvas-drawer-body" hidden={drawerCollapsed}>
                {toolbar.scene !== 'none' && <CanvasThemeMenu compact={toolbar.scene === 'compact'} />}
                {toolbar.zoom !== 'none' && <CanvasZoom steps={toolbar.zoom === 'steps'} onMoved={markMoved} onFit={userFit} />}
                {toolbar.find === 'inline' && (
                  <Button variant="ghost" size="sm" testId="find-agent" ariaLabel="Find an agent" title="Find an agent: the Agents tab with its search" onClick={() => openAgentFinder()}>
                    Find
                  </Button>
                )}
                {toolbar.view !== 'none' && (
                  <CanvasViewMenu
                    openVoice={voiceRunId && voiceState?.phase === 'ready' && voiceState.speakers.length ? () => {
                      if (dockHidden) showDock(false)
                      setVoiceRequest(n => n + 1)
                    } : undefined}
                    plan={toolbar}
                    nodeStyle={options.nodeStyle}
                    counts={counts}
                    agentFilter={agentFilter}
                    onAgentFilter={changeAgentFilter}
                    onFind={() => openAgentFinder()}
                    fold={{ checked: collapseFinished, hidden: finishedCount, onChange: toggleCollapse }}
                    zoom={{
                      onOut: () => {
                        markMoved()
                        zoomOutCanvas({ zoomOut }, reducedMotion)
                      },
                      onIn: () => {
                        markMoved()
                        zoomInCanvas({ zoomIn }, reducedMotion)
                      }
                    }}
                    layout={{ conversation, onToggle: toggleRunLayout }}
                  />
                )}
                {toolbar.layoutToggle === 'inline' && (
                  <IconButton icon={conversation ? Network : MessageSquare} label={conversation ? 'Show agents' : 'Show conversation'} size="sm" testId="run-layout-toggle" onClick={toggleRunLayout} />
                )}
                {toolbar.loadEarlier && (
                  <Button size="sm" variant="ghost" loading={loadingEarlier} onClick={loadEarlier}>
                    Load earlier sessions ({earlierToLoad})
                  </Button>
                )}
                {volume && chartShown && (
                  <span className="live-drawer-counts" data-testid="canvas-counts">
                    <Chip as="span">{counts.all} {counts.all === 1 ? 'agent' : 'agents'}</Chip>
                    {counts.working > 0 && <Chip as="span" tone="working">{counts.working} working</Chip>}
                    {counts.waiting > 0 && <Chip as="span" tone="needs">{counts.waiting} needs you</Chip>}
                  </span>
                )}
              </div>
              {/* Outside the collapsible body: while the panel is closed the way back to the conversation (and its unread
                  cue) shows even on the collapsed handle, and the panel's Hide can always hand focus to it. */}
              {toolbar.dockShow !== 'none' && (
                <button
                  type="button"
                  className={buttonClass('ghost', 'sm', 'dock-show')}
                  data-testid="dock-show"
                  data-unread={dockUnread ? 'true' : undefined}
                  data-form={toolbar.dockShow}
                  aria-expanded={false}
                  aria-label={toolbar.dockShow === 'icon' ? (dockUnread ? 'Conversation (new)' : 'Conversation') : undefined}
                  title={toolbar.dockShow === 'icon' ? 'Show the conversation' : undefined}
                  onClick={(e) => showDock(e.detail === 0)}
                >
                  {dockUnread && <span className="dock-unread motion-breathe" aria-hidden="true" />}
                  <MessageSquare size={14} aria-hidden="true" />
                  {toolbar.dockShow === 'label' && 'Conversation'}
                  {toolbar.dockShow === 'label' && dockUnread && <span className="sr-only"> (new)</span>}
                </button>
              )}
            </div>
            {chartShown && offscreenNew > 0 && (
              // A still cue (no motion): agents arrived outside the view the user chose; Fit brings them in and clears this. The
              // sentence is said once, politely, by the frame's announcer when the first one arrives.
              <div className="live-newagents" data-testid="new-agents-cue">
                <span>
                  {offscreenNew} new {offscreenNew === 1 ? 'agent' : 'agents'} outside the view
                </span>
                <Button variant="link" size="sm" testId="new-agents-fit" onClick={userFit}>
                  Fit to see {offscreenNew === 1 ? 'it' : 'them'}
                </Button>
              </div>
            )}
            <div
              className="live-stage"
              // tokens.css gives a terminal backdrop the dark app tokens in a light theme through this attribute.
              data-canvas-thumb={options.pattern === 'terminal' ? 'terminal' : undefined}
              onPointerDownCapture={(e) => {
                // A drag or wheel on the minimap is the user's own move (N2).
                if ((e.target as HTMLElement).closest?.('.react-flow__minimap')) markMoved()
              }}
            >
              {conversation ? (
                <div className={`live-conversation-stage${toggledTo === 'conversation' ? ' motion-view' : ''}`} data-testid="run-conversation">
                  <RunStageTabs
                    runId={runId}
                    agent={rootAgent}
                    logs={run.logs ?? []}
                    conversation={conversationFeed}
                    onReply={() => setArrival((a) => ({ text: 'New reply in the conversation', n: (a?.n ?? 0) + 1 }))}
                  />
                </div>
              ) : focusAgentId ? (
                <AgentFocus runId={runId} agentId={focusAgentId} onClose={closeAgentView} onSelect={(id) => { selectAgent(id); setFocusAgentId(id) }} />
              ) : factoryOn ? (
                <FactoryScene
                  mode="live"
                  runId={runId}
                  controlRef={factoryRef}
                  agents={factoryAgents}
                  messages={messages ?? []}
                  plan={run.plan}
                  runStatus={status}
                  needsYouIds={needsYouIds}
                  selectedId={selectedAgentId ?? undefined}
                  onSelect={pickAgent}
                  onOpenPlan={() => showTab('plan')}
                  onUseGraph={() => void saveCanvas((c) => ({ ...c, presentation: 'graph' })).catch(() => setArrival((a) => ({ text: 'Could not switch to Graph.', n: (a?.n ?? 0) + 1 })))}
                />
              ) : options.presentation === 'pocket-office' ? (
                <OfficeScene mode="live" runId={runId} palette={options.scenePalette} controlRef={officeRef} agents={withOfficeDepartments([...agentLookup.values()].map((agent) => ({ ...officeAgentView(agent), parentId: agent.parentId, departmentContext: chain.origin.has(agent.id) ? `Earlier session ${chainSummaries.findIndex((m) => m.id === chain.origin.get(agent.id)?.runId) + 1}` : undefined, context: [chain.origin.has(agent.id) ? `Earlier session ${chainSummaries.findIndex((m) => m.id === chain.origin.get(agent.id)?.runId) + 1}` : 'Current session', agent.parentId ? `Reports to ${agentLookup.get(agent.parentId) ? agentLabel(agentLookup.get(agent.parentId)!) : 'lead'}` : 'Lead'].join(' · ') })))} messages={messages ?? []} selectedId={selectedAgentId ?? undefined} onSelect={pickAgent} />
              ) : (
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={nodeTypes}
                  edgeTypes={CANVAS_EDGE_TYPES}
                  data-layout={options.layout}
                  className={toggledTo === 'canvas' ? 'motion-view' : undefined}
                  onNodesChange={onNodesChange}
                  onNodeClick={onNodeClick}
                  onNodeDoubleClick={onNodeDoubleClick}
                  onPaneClick={() => selectAgent(null)}
                  onMoveStart={(e) => {
                    // A pan or zoom the user made (a wheel, a pinch, a drag) carries its DOM event; a fit does not.
                    if (e) markMoved()
                  }}
                  nodesConnectable={false}
                  elementsSelectable
                  fitView
                  fitViewOptions={{ padding: legacyFitPadding(radial ? 0.12 : 0.25), maxZoom: 1 }}
                  elevateEdgesOnSelect={false}
                  proOptions={{ hideAttribution: true }}
                  deleteKeyCode={null}
                  edgesFocusable={false}
                  minZoom={chartFileWidth !== null ? 0.08 : 0.3}
                  onKeyDown={onCanvasKey}
                >
                  <CanvasBackdrop rings={placed.rings} />
                  {(chartFileWidth === null || viewportManual) && <CanvasMinimap ariaLabel="Run minimap" />}
                </ReactFlow>
              )}
              <div className="live-stage-overlay">
                <OutputPane runId={runId} projectId={project.id} onLayoutChange={setFileLayout} onPeek={onPeek} />
                <OutputPeek arrival={peek} suppressed={fileLayout !== null} onFile={(output, keyboard) => openOutputInPane(runId, output.id, keyboard)} onFiles={() => {
                  useAppStore.getState().openRunOutput(runId, null)
                  revealOutputsTab()
                }} />
              </div>
            </div>
            {!conversation && !focusAgentId && run.plan && run.plan.steps.length > 0 && (
              <div className="live-planstrip" data-float={drawerPlace}>
                <PlanStrip plan={run.plan} signal={planSignal} onOpenPlan={openPlan} />
              </div>
            )}
          </div>
          <div className="live-below">
            <RunHoldCard
              runId={runId}
              canContinue={canContinue}
              sessionOpen={sessionOpen}
              onAnswer={() => focusComposer()}
              onShowPlan={() => showTab('plan')}
              onSwitchModel={() => {
                // A hidden panel holds the model switch: show it, then focus once it is drawn.
                showDock(false)
                requestAnimationFrame(() => requestAnimationFrame(() => bodyRef.current?.querySelector<HTMLElement>('[data-testid="live-settings-bar"] button')?.focus()))
              }}
            />
            {openDecisionKeys.length > 0 && !decisionsVisible && (
              <button type="button" className="live-needs-bar" data-testid="decisions-bar" onClick={() => focusDecision()}>
                <span className="live-needs-dot motion-breathe" aria-hidden="true" />
                <b>Needs you · {openDecisionKeys.length}</b>
                <span className="live-needs-what">{decisionItems.find((d) => !isRecord(d.key))?.label}</span>
                <span className="live-needs-go">Show</span>
              </button>
            )}
          </div>
        </div>
        {sidePanel && (
          <LiveDock showRequest={dockShowRequest} hideFocus={focusDockButton} onStateChange={onDockState} revealOn={selectedAgentId} revealOnMount={!hadSidePanel.current && sidePanel && !!selectedAgentId} arrival={usageArrival} onShowWithoutRoom={showConversationOnStage}>
            {({ hide }) => (
              <LiveRunContext.Provider value={liveContext}>
                <div
                  className="live-dock-inner"
                  data-office-palette={sceneInspector ? options.scenePalette : undefined}
                  onKeyDown={(event) => {
                    if (event.key !== 'Escape' || event.defaultPrevented || !selectedAgent) return
                    if (usesScenePalette(options.presentation)) {
                      event.preventDefault()
                      returnToOffice(selectedAgent.id)
                    } else if (factoryOn) {
                      event.preventDefault()
                      returnToFloor(selectedAgent.id)
                    }
                  }}
                >
                  {(sceneInspector || !agentsTabShown) && selectedAgent && (
                    <div className="live-inspector">
                      <span className="live-inspector-name">{agentLabel(selectedAgent)}</span>
                      {!agentsTabShown && !focusAgentId && (
                        <Button size="sm" variant="link" testId="agent-focus-open" onClick={() => openAgentView(selectedAgent.id)}>
                          Open agent view
                        </Button>
                      )}
                      {usesScenePalette(options.presentation) && (
                        <Button size="sm" testId="office-agent-back" onClick={() => returnToOffice(selectedAgent.id)}>
                          Back to office
                        </Button>
                      )}
                      {factoryOn && (
                        <Button size="sm" testId="factory-agent-back" onClick={() => returnToFloor(selectedAgent.id)}>
                          Back to floor
                        </Button>
                      )}
                    </div>
                  )}
                  {officeMessages.length > 0 && selectedAgent && (
                    <section className="office-inspector-messages" tabIndex={0} aria-label="Office messages">
                      <h3>Office messages</h3>
                      {officeMessages.map((message, i) => (
                        <p key={i}>
                          <strong>
                            {agentLookup.get(message.from)?.name ?? message.from} to {message.to ? (agentLookup.get(message.to)?.name ?? message.to) : 'team'}
                          </strong>
                          <br />
                          {message.text}
                        </p>
                      ))}
                    </section>
                  )}
                  <RunStageTabs
                    variant="dock"
                    runId={runId}
                    agent={rootAgent}
                    logs={run.logs ?? []}
                    conversation={conversationFeed}
                    end={<IconButton icon={PanelRightClose} label="Hide run panel" size="sm" expanded testId="dock-hide" onClick={hide} />}
                    onReply={() => setArrival((a) => ({ text: 'New reply in the conversation', n: (a?.n ?? 0) + 1 }))}
                  />
                </div>
              </LiveRunContext.Provider>
            )}
          </LiveDock>
        )}
        <div className="live-composer-region">
          {registerJarvis && <div className="jarvis-compact-host" ref={compactJarvis} />}
          {preferenceError?.runId === runId && (
            <div role="alert" className="ui-hint">
              {preferenceError.message}{' '}
              <Button variant="link" size="sm" onClick={() => { setPreferenceError(null); focusComposer() }}>Dismiss</Button>
            </div>
          )}
          {/* The region's children are [branch, bar]: a model switch in flight ends the session, which can swap the box for
              the superseded line, and the bar (with its picker) keeps one stable position after it, because moving it
              would cancel the switch (e2e/model-switch.mjs). */}
          {successor && newestRun && newestRun.id !== runId ? (
            <div className="live-superseded" data-testid="composer-superseded">
              <p className="live-superseded-text">This conversation continues in {displayRunName(newestRun)}.</p>
              <Button variant="secondary" size="sm" testId="go-to-latest" onClick={() => void openRun(newestRun.id).then(() => focusComposer())}>
                Go to latest
              </Button>
            </div>
          ) : (
            <Composer
              voiceRunId={voiceRunId}
              voiceCanvas={canvasRef}
              voiceRequest={voiceRequest}
              form="compact"
              draftKey={chainIds[chainIds.length - 1]}
              modeLabel={modeLabel}
              primaryLabel={primaryLabel}
              // Quiet icons left of Send (owner, 2026-12-13); Send is an arrow, but "Start" names an action that spends and stays text.
              iconSend={sendMode !== 'new'}
              sendBlocked={sendMode === 'new' ? routing.blocked : undefined}
              actions={<RunActions runId={runId} onSaveAsProject={() => setSavingAsProject(true)} />}
              placeholder={placeholder}
              focusToken={composerFocusToken}
              autoFocus={continueIntent}
              notices={
                <>
                  {ci && (
                    <div className="composer-notice info composer-ci" data-testid="ci-watch" title={ci.repo + ' · ' + ci.sha}>
                      CI · {ciStatus} · #{ci.runId} · {ci.sha.slice(0, 7)}
                    </div>
                  )}
                  {session && <div className="composer-notice">Viewing {subject?.name}. Messages go to {rootAgent?.name ?? 'the lead'}.</div>}
                  {sendMode === 'new' && routing.blocked && (
                    <div className="composer-notice">{routing.blocked} {routing.retry && <Button variant="link" size="sm" onClick={routing.retry}>Retry</Button>}</div>
                  )}
                  {newRunOnAnotherProvider && (
                    <div className="composer-notice" data-testid="run-provider-scope">
                      This run uses {connectionLabel(runConnection)}. New team runs use {connectionLabel(newRunProvider)}.{' '}
                      <Button variant="link" size="sm" onClick={() => openNewRunWith(project.id, '', 'team')}>
                        New team run on {connectionLabel(newRunProvider)}
                      </Button>
                    </div>
                  )}
                  {endedCopy?.notice && (
                    <div className="composer-notice cut" data-testid="composer-cut-notice">
                      {endedCopy.notice}
                    </div>
                  )}
                  {sessionBlock && (
                    <div className="composer-notice" role="alert">
                      {sessionBlock.message}{' '}
                      <Button variant="link" size="sm" onClick={() => void openRun(sessionBlock.runId)}>
                        Open that run
                      </Button>
                    </div>
                  )}
                </>
              }
              onSubmit={async (text, images) => {
                setSessionBlock(null)
                // The conversation is the first tab in both layouts: a send brings it back so the reply is seen.
                setSideTab('transcript')
                selectAgent(rootAgent?.id ?? 'root')
                if (sendMode === 'reply') await sendMessage(text, images)
                else if (sendMode === 'continue') await continueRun(runId, text, images)
                else await startRun(text, { images, ...routing.preview })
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
            <div className="live-composer-bar" data-testid="live-settings-bar">
              {liveRow}
            </div>
          )}
        </div>
      </div>
    </div>
    </FrameProvider>
  )
}

/**
 * Zoom out, the zoom figure, zoom in and Fit (Live.md 3.4, N1): one group in the drawer. Zoom out and in show only when
 * `steps` (otherwise the View menu has them). Every button is the user's own move (N2): the steps mark the view as moved,
 * Fit fits and re-arms automatic fitting. Eased `--dur-base`, none under reduced motion (lib/zoomMotion.ts).
 */
function CanvasZoom({ steps, onMoved, onFit }: { steps: boolean; onMoved: () => void; onFit: () => void }): ReactElement {
  const { zoomIn, zoomOut } = useReactFlow()
  const reduced = useReducedMotion()
  // The figure re-renders only when the rounded percent changes, not on every pan frame.
  const percent = useViewportStore((s) => Math.round(s.transform[2] * 100))
  return (
    <span className="live-zoom" role="group" aria-label="Canvas zoom">
      {steps && (
        <IconButton
          icon={Minus}
          label="Zoom out"
          size="sm"
          onClick={() => {
            onMoved()
            zoomOutCanvas({ zoomOut }, reduced)
          }}
        />
      )}
      <span className="live-zoom-figure" data-testid="canvas-zoom-figure" aria-label={`Zoom ${percent} percent`}>
        {percent}%
      </span>
      {steps && (
        <IconButton
          icon={Plus}
          label="Zoom in"
          size="sm"
          onClick={() => {
            onMoved()
            zoomInCanvas({ zoomIn }, reduced)
          }}
        />
      )}
      <Button variant="ghost" size="sm" ariaLabel="Fit to view" title="Fit to view (0)" onClick={onFit}>
        Fit
      </Button>
    </span>
  )
}
