import type { ReactElement } from 'react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Effort, PermissionMode, PlanningMode, Project, StaffingGoal } from '@shared/types'
import { isVirtualProjectId } from '@shared/types'
import { setupPending } from '@shared/setup'
import { projectKindOf } from '@shared/defaults'
import { APP_SETTINGS_SECTIONS, requestAppSettingsSection } from '../lib/settingsTarget'
import { useProjectRunProvider } from '../lib/useProjectRunProvider'
import { projectStartRefusal } from '../lib/remap'
import { Banner } from './ui/Banner'
import { newRunLead, projectKindCopy, projectNoun } from '../lib/projectKindCopy'
import { SegmentedControl } from './ui/SegmentedControl'
import { isRunLive, newRunDraftKey, otherRunsHeading, useAppStore, useRunIndexes } from '../store/useAppStore'
import { needsYou } from '../lib/runChains'
import { AudioLines } from 'lucide-react'
import type { NewRunVoice } from './voice/voiceLaunch'
import { useVoiceState } from './voice/voiceSession'
import { useNewRunStudio } from './voice/useStudio'
import { linkedStart, useTodoDraftLinked } from '../lib/todoStart'
import TodoDraftNote from './todos/TodoDraftNote'
import { promptLine, runTag } from '../lib/runLabels'
import { displayRunName, isOrgChangeRun } from '../lib/orgChange'
import { navBack, useNavState } from '../lib/useNavHistory'
import { Button } from './ui/Button'
import { Checkbox } from './ui/Checkbox'
import { recommendRun } from '../lib/recommendRun'
import { approvedModel, type LearningSnapshot } from '@shared/learning'
import { Card } from './ui/Card'
import { EmptyState } from './ui/EmptyState'
import { Page } from './ui/Page'
import { PageContext } from './ui/PageContext'
import { Row } from './ui/Row'
import TeamFilesPointer from './team/TeamFilesPointer'
import Composer from './Composer'
import { goalToSend, selectedGoal, showsGoalChoice } from '../lib/runGoal'
import { staffingGoalOf } from '@shared/defaults'
import { PlanningControl } from './runSettings/PlanningControl'
import { planningToSend, showsPlanningChoice, EMPTY_RUN_SETTINGS, defaultRunEffort, defaultRunModel, isWideningMode, newRunPermissionChoices, startChoicesToSend, wideningConfirmOptions } from '../lib/runSettings'
import { useConfirm } from './ui/ConfirmDialog'
import type { RunModel } from '../lib/runSettings'
import McpAuthNotice from './mcp/McpAuthNotice'
import FolderTrustNotice from './FolderTrustNotice'
import { RunSettingsRow } from './runSettings/RunSettingsRow'
import { StartModelControl } from './runSettings/StartModelControl'
import { EffortControl } from './runSettings/EffortControl'
import { PermissionModeControl } from './runSettings/PermissionModeControl'
import { GoalControl } from './runSettings/GoalControl'
import { PickUpList } from './newRun/PickUpList'
import { WhoWorksLine, useStrayClickGuard } from './newRun/WhoWorksLine'
import { SpendLimitSelector } from './newRun/SpendLimitSelector'
import { parseRunLimit, scheduleSeed, teamGroups, validExcluded } from './newRun/newRunData'
import ScheduleEditor from './schedules/ScheduleEditor'
import '../styles/new-run-page.css'

const SCAFFOLD_PROMPT =
  'The project folder is empty or nearly empty. If it is not a git repository yet, run git init and make an initial commit before delegating, so reports can work in isolated worktrees. Then scaffold the project according to .orgai/ARCHITECTURE.md: create the structure, tooling, build and test commands, and a minimal end-to-end slice that runs. Keep every decision consistent with the architecture document, and report what you created.'

/** Thrown from onSubmit when the user declines the confirmation at Start: the draft comes back and no error is shown. */
class DeclinedStart extends Error {}

type NewRunMode = 'team' | 'ask'
const newRunModeKey = (projectId: string): string => `orgai.newRunMode.${projectId}`
function readNewRunMode(projectId: string): NewRunMode {
  try {
    return localStorage.getItem(newRunModeKey(projectId)) === 'ask' ? 'ask' : 'team'
  } catch {
    return 'team'
  }
}

/**
 * The blank page behind "+": a draft of a new run (docs/design/app-design-system/pages/NewRun.md). One column: the context
 * row (nothing is sent until you start, Cancel), the task box with the banner of run settings as its foot (Model, Effort,
 * Permissions, Planning, Goal, Spending limit, Reset), then one line with who works on it, the likely cost and time and the
 * page's one Start. Nothing of any other run shows here; Start can only start a new run. Other open runs of the project are
 * listed as rows that switch tab.
 */
export default function NewRunPage({ project, voice }: { project: Project; voice?: NewRunVoice }): ReactElement {
  const voiceState = useVoiceState()
  const jarvis = voice?.launch
  const stage = useRef<HTMLDivElement>(null)
  const launching = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const todoNoteId = useId()
  const todoDrafted = useTodoDraftLinked(newRunDraftKey(project.id))
  const startRun = useAppStore((s) => s.startRun)
  const startSetup = useAppStore((s) => s.startSetup)
  const openRun = useAppStore((s) => s.openRun)
  const focusToken = useAppStore((s) => s.composerFocusToken)
  const runs = useAppStore((s) => s.runs)
  const others = useMemo(
    () =>
      Object.values(runs)
        .filter((r) => r.summary.projectId === project.id && isRunLive(r))
        .sort((a, b) => a.summary.startedAt - b.summary.startedAt)
        .map((r) => ({ id: r.summary.id, kind: r.summary.kind, prompt: r.summary.prompt, title: r.summary.title, waiting: needsYou(r) })),
    [runs, project.id]
  )
  const liveSetup = useMemo(() => [...others].reverse().find((o) => o.kind === 'setup'), [others])
  const indexes = useRunIndexes()
  const virtual = isVirtualProjectId(project.id)
  const { preview, blocked, retry, project: runProject, provider: runProvider, label: providerLabel, unavailable, connections, catalog, tierModels, quickRunModel } = useProjectRunProvider(project)
  const startRefusalText = useMemo(
    () => (virtual || setupPending(project) ? null : projectStartRefusal(runProject, connections, catalog ?? [])),
    [virtual, project, runProject, connections, catalog]
  )
  const [busy, setBusy] = useState(false)
  const [setupBusy, setSetupBusy] = useState(false)
  const needsSetup = setupPending(project)
  const kind = projectKindOf(project)
  const engagement = kind === 'engagement'
  const root = project.roles.find((r) => r.reportsTo === null)
  const rootName = root?.name ?? 'the orchestrator'
  const canChooseMode = !needsSetup && !isVirtualProjectId(project.id)
  useNewRunStudio(voiceState, !!voice && canChooseMode && !jarvis)
  // A caller (Home's Start) may ask for a mode for this opening only: read once, never written to the sticky choice.
  const [mode, setModeState] = useState<NewRunMode>(() => {
    const once = useAppStore.getState().newRunMode
    return once && once.projectId === project.id ? once.mode : readNewRunMode(project.id)
  })
  const projectSeen = useRef(project.id)
  useEffect(() => {
    if (projectSeen.current === project.id) return
    projectSeen.current = project.id
    setModeState(readNewRunMode(project.id))
  }, [project.id])
  const oneShotMode = useAppStore((s) => s.newRunMode)
  useEffect(() => {
    if (!oneShotMode || oneShotMode.projectId !== project.id) return
    setModeState(oneShotMode.mode)
    const consumed = useAppStore.getState().takeNewRunMode(project.id)
    // A Home shortcut opens the canvas only. Arming the microphone always
    // requires an explicit press on the foreground conversation control.
    if (consumed && canChooseMode && oneShotMode.jarvis) voice?.open()
  }, [oneShotMode, project.id, canChooseMode, voice?.open])
  const ask = canChooseMode && mode === 'ask'
  const setMode = (m: NewRunMode): void => {
    setModeState(m)
    try {
      localStorage.setItem(newRunModeKey(project.id), m)
    } catch {
      /* storage unavailable: the choice lasts for this page only */
    }
  }
  // Run settings for this draft only: not remembered across starts or projects, kept when a start is refused.
  const [pickedGoal, setPickedGoal] = useState<StaffingGoal | null>(null)
  const [extra, setExtra] = useState<boolean | null>(null)
  const [suggest, setSuggest] = useState(false)
  const [proactive, setProactive] = useState(true)
  const [history, setHistory] = useState<{id:string; data:LearningSnapshot}>()
  const learning = history?.id === project.id ? history.data : undefined
  useEffect(() => {
    if (!canChooseMode || !window.orgai.runs.learning) return
    let current = true
    void window.orgai.runs.learning({action:'read',projectId:project.id}).then(data => {
      if (current) setHistory({id:project.id,data})
    }).catch(() => { if (current) setHistory(undefined) })
    return () => { current=false }
  }, [project.id,canChooseMode])
  const [modelPick, setPickedModel] = useState<RunModel | null>(null)
  const pickedModel = !runProvider || modelPick?.connection === runProvider ? modelPick : null
  const [pickedEffort, setPickedEffort] = useState<Effort | null>(null)
  const [pickedMode, setPickedMode] = useState<PermissionMode | null>(null)
  // The project mode the staged mode was chosen against (and confirmed against, when it widened).
  const [pickedModeBaseline, setPickedModeBaseline] = useState<PermissionMode | null>(null)
  const { confirm, dialog } = useConfirm()
  const resetMode = (): void => {
    setPickedMode(null)
    setPickedModeBaseline(null)
  }
  // Who will work on it: the groups the user turned off (their roles and everyone below stay out of this run), and the
  // optional spending limit for this run only (the amount typed or chosen; `limitCustom` while the amount field is open).
  // Both belong to this draft like the picks above.
  const [offGroups, setOffGroups] = useState<string[]>([])
  const [limitText, setLimitText] = useState('')
  const [limitCustom, setLimitCustom] = useState(false)
  const groups = useMemo(() => teamGroups(project.roles), [project.roles])
  const excluded = useMemo(() => (ask ? [] : validExcluded(groups, offGroups)), [ask, groups, offGroups])
  const offersProactive = canChooseMode && !ask && project.autoContinue !== false && root?.canSpawn === true &&
    groups.some(group => !excluded.includes(group.id) && group.roleIds.some(id => root.spawnable.includes(id)))
  const limit = parseRunLimit(limitText, project.maxBudgetUsd)
  const [planning, setPlanning] = useState<PlanningMode>('quick')
  const showPlanning = showsPlanningChoice({ ask, canChooseMode })
  // Hidden for Ask and setup-like pages: a choice made before switching there must not ride along.
  useEffect(() => {
    if (!showPlanning) setPlanning('quick')
  }, [showPlanning])
  // Reset (and a start, and a project change): every pick of this draft back to the project's own settings. The task text stays.
  const resetPicks = (): void => {
    setPlanning('quick')
    setPickedGoal(null)
    setExtra(null)
    setSuggest(false)
    setProactive(true)
    setPickedModel(null)
    setPickedEffort(null)
    setOffGroups([])
    setLimitText('')
    setLimitCustom(false)
    resetMode()
  }
  useEffect(resetPicks, [project.id])
  // The project's own mode changed in its settings: a staged narrowing may now be a widening nobody confirmed.
  useEffect(resetMode, [project.permissionMode])
  const showGoal = canChooseMode && showsGoalChoice(project, ask)
  const goal = selectedGoal(project, pickedGoal)
  const defaultModel = useMemo(
    () => defaultRunModel(runProject, { ask, quickRunModel, tierModels, catalog }),
    [runProject, ask, quickRunModel, tierModels, catalog]
  )
  const defaultEffort = defaultRunEffort(runProject, ask)
  const runAdapter = (pickedModel ?? defaultModel)?.adapter ?? null
  const routingNow = useRef('')
  const routingKey = JSON.stringify([project.id, project.updatedAt, project.permissionMode, defaultModel, pickedModel, pickedEffort, pickedMode, goal, tierModels, catalog, suggest, offersProactive, proactive])
  routingNow.current = routingKey
  const permissionChoices = useMemo(() => newRunPermissionChoices(), [])
  const shownMode = pickedMode ?? project.permissionMode
  // Latest values for a start whose confirm dialog stays open while the project's mode or the pick changes.
  const modeNow = useRef({ project: project.permissionMode, picked: pickedMode })
  modeNow.current = { project: project.permissionMode, picked: pickedMode }
  const noun = projectNoun(kind)
  const hasReferences = (project.referenceDirectories?.length ?? 0) > 0
  const askLead = `One assistant answers, with no team. It uses this ${noun}'s folders, services and skills under the same permissions.${hasReferences ? ' It can read the reference folders but not change them.' : ''}`
  const providerSettings = <Button size="sm" onClick={() => requestAppSettingsSection(APP_SETTINGS_SECTIONS.connections)}>AI providers</Button>

  const beginSetup = async (): Promise<void> => {
    setSetupBusy(true)
    try {
      await startSetup()
    } finally {
      setSetupBusy(false)
    }
  }
  const scaffold = async (): Promise<void> => {
    if (launching.current || jarvis?.runId) return
    launching.current = true
    if (jarvis) jarvis.starting = true
    setBusy(true)
    try {
      await startRun(SCAFFOLD_PROMPT, { ...preview, scaffold: true })
    } finally {
      launching.current = false
      if (jarvis) jarvis.starting = false
      setBusy(false)
    }
  }

  // The banner, the line under the box and its Start: only where this page can choose how the run goes.
  const wide = canChooseMode
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const draftText = useAppStore((s) => s.composerDrafts[newRunDraftKey(project.id)]?.text ?? '')
  const startLabel = jarvis ? (ask ? 'Ask with Voice Assistant' : 'Start with Voice Assistant') : ask ? 'Ask' : 'Start run'
  const limitErrorId = useId()
  const guardBelow = useStrayClickGuard()
  // Cancel leaves the page; the draft text stays saved (composerDrafts). Back to the previous place, else the project's Home.
  const nav = useNavState()
  const cancel = (): void => {
    if (nav.canBack) navBack('button')
    else useAppStore.getState().setView('home')
  }

  const startLinked = linkedStart(newRunDraftKey(project.id), async (text, images) => {
    // A staged mode that asks less than the project's mode now and was not confirmed against it is confirmed first.
    if (canChooseMode && pickedMode && isWideningMode(project.permissionMode, pickedMode) && pickedModeBaseline !== project.permissionMode) {
      const accepted = await confirm(wideningConfirmOptions(project.permissionMode, pickedMode))
      if (!accepted) {
        resetMode()
        throw new DeclinedStart()
      }
      // The confirmation covered those two values only: if either moved meanwhile, nothing is sent.
      if (modeNow.current.project !== project.permissionMode || modeNow.current.picked !== pickedMode) throw new DeclinedStart()
    }
    // A limit that cannot apply is refused here, with its reason and the draft kept (main would only narrow it silently).
    if (canChooseMode && !limit.ok) throw new Error(limit.problem)
    const sendGoal = goalToSend(project, ask, pickedGoal)
    const teamRun = canChooseMode && !ask
    const proposal = showGoal && suggest && defaultModel && !pickedModel && !pickedEffort
      ? recommendRun({ text, goal, current: defaultModel, effort: defaultEffort, catalog: [...(catalog ?? [])], tierModels, learning })
      : null
    const useModelApproval = proposal && approvedModel(learning?.policy,proposal.model.connection,
      proposal.model.model,limit.ok && limit.usd !== null ? limit.usd : project.maxBudgetUsd)
    if (proposal && defaultModel && !useModelApproval) {
      const inherited = runProject.roles.filter((r) => r.reportsTo !== null && r.model === 'inherit' && !excluded.includes(r.id))
      const accepted = await confirm({
        title: 'Use the recommended model for this run?',
        body: <>
          <p>{proposal.reason}</p>
          <p>{defaultModel.model} ({defaultEffort ?? 'default effort'}) → {proposal.model.model} ({proposal.effort}) on {providerLabel || proposal.model.connection}.</p>
          {inherited.length > 0 && <p>Roles that inherit their parent’s model may change too: {inherited.map((r) => r.name).join(', ')}.</p>}
          <p>Cost may change. Your spending limits still apply. Cancel to keep editing or turn off recommendations.</p>
        </>,
        confirmLabel: 'Switch and start',
        confirmTestId: 'accept-run-recommendation'
      })
      if (!accepted) {
        setSuggest(false)
        throw new DeclinedStart()
      }
    }
    // Setup pending and virtual projects show no settings row, so nothing of the draft applies there.
    if ((proposal || pickedMode) && routingNow.current !== routingKey) throw new Error('The model or project settings changed. Review your choices and try again.')
    const choices = canChooseMode
      ? startChoicesToSend(
          { ...EMPTY_RUN_SETTINGS, model: pickedModel ? { model: pickedModel.model, connection: pickedModel.connection } : null, effort: pickedEffort, permissionMode: pickedMode },
          { model: defaultModel, effort: defaultEffort, permissionMode: project.permissionMode },
          runAdapter
        )
      : {}
    // The run this start opened (startRun shows it); unchanged means nothing started, so no to-do is linked.
    const shownBefore = useAppStore.getState().activeRunByProject[project.id]
    await startRun(text, {
      ...preview,
      ...(jarvis ? { voiceConversation: true } : {}),
      ...(useModelApproval ? {useModelApproval:true} : {}),
      ...(images ? { images } : {}),
      ...(ask ? { team: 'single' as const } : {}),
      ...(sendGoal ? { goal: sendGoal } : {}),
      ...(teamRun && extra !== null ? { extraVerification: extra } : {}),
      ...(offersProactive && !proactive ? { proactive: false as const } : {}),
      ...(proposal ? { recommendedModel:true, modelSelection: { model: proposal.model.model, connection: proposal.model.connection }, effort: proposal.effort } : {}),
      ...(proposal || (canChooseMode && pickedMode) ? {
        expectedPermissionMode: project.permissionMode, expectedProjectUpdatedAt: project.updatedAt } : {}),
      ...(canChooseMode && !ask && excluded.length > 0 ? { excludeRoleIds: excluded } : {}),
      ...(canChooseMode && limit.ok && limit.usd !== null ? { maxBudgetUsd: limit.usd } : {}),
      ...planningToSend(planning, showPlanning),
      ...choices
    }, jarvis ? id => { jarvis.runId = id } : undefined)
    // Started: the next draft begins from the project's defaults again. A refused start throws above and keeps every pick.
    resetPicks()
    const shown = useAppStore.getState().activeRunByProject[project.id]
    return shown !== shownBefore ? shown : undefined
  }, (runId) => runId)
  // The composer temporarily clears the draft while waiting for IPC. Typing
  // and speaking must share a synchronous lock, including during confirmations.
  const submitTask = async (text: string, images: Parameters<typeof startLinked>[1], spoken = false) => {
    if (launching.current || jarvis?.runId) throw new Error('A run is already starting.')
    launching.current = true
    if (jarvis) {
      jarvis.starting = true
      jarvis.typed = !spoken
    }
    setSubmitting(true)
    try {
      await startLinked(text, images)
    } finally {
      launching.current = false
      if (jarvis) jarvis.starting = false
      setSubmitting(false)
    }
  }
  useLayoutEffect(() => {
    if (jarvis && stage.current && voice) voice.register({
      canvas: stage.current, lead: ask ? 'Assistant' : rootName, opening: submitting || busy
    })
  }, [jarvis, voice?.register, ask, rootName, submitting, busy])

  useLayoutEffect(() => {
    if (!jarvis) return
    // Voice enters the exact same launch path as typing, including project,
    // provider, scope, permission, recommendation, spending and plan checks.
    jarvis.submit = async text => {
      const state = useAppStore.getState()
      const draft = state.composerDrafts[newRunDraftKey(project.id)]
      if (state.selectedProjectId !== project.id || !state.draftPage[project.id] || draft?.text || draft?.images.length ||
        busy || launching.current || setupBusy || blocked || !canChooseMode || !text.trim()) {
        throw new Error(blocked || 'Check your task and settings before starting the run.')
      }
      await submitTask(text, undefined, true)
      if (!jarvis.runId) throw new Error('The run did not start. Your request is in the draft.')
    }
    return () => { jarvis.submit = undefined }
  }, [jarvis, project.id, submitTask, busy, setupBusy, blocked, canChooseMode])

  return (
    // data-paste-scope: an image pasted anywhere on this page (focus on a setting, a button or nowhere) joins the draft.
    <div className="new-run nr-root" data-paste-scope="">
      <Page width="mid" testId="new-run-page">
        <PageContext
          summary={
            <>
              {jarvis ? 'Speak your first request or type it below.' : 'Nothing is sent until you start.'}
              {wide && (
                <>
                  {' '}
                  <span data-testid="run-settings-note">Settings apply to this run only.</span>
                </>
              )}
            </>
          }
          actions={
            virtual ? undefined : (
              <div className="nr-entry-actions">
              {voice && canChooseMode && voiceState?.phase === 'ready' && !!voiceState.speakers.length &&
                <Button icon={AudioLines} testId="new-run-jarvis" pressed={!!jarvis} className="nr-jarvis-launch"
                  inert={!jarvis && (submitting || busy)} onClick={jarvis ? voice.close : voice.open}>
                  {jarvis ? 'Close Voice Assistant' : 'Open Voice Assistant'}
                </Button>}
              <Button variant="ghost" onClick={cancel} testId="new-run-cancel" title="Leave this page. The task text stays saved.">
                Cancel
              </Button>
              </div>
            )
          }
        />
        <TeamFilesPointer projectId={project.id} />
        {needsSetup ? (
          <EmptyState
            title={project.setup?.state === 'pending' ? 'Set this project up with the Architect' : 'Setup is not finished'}
            description={
              !engagement && project.setup?.kind === 'new'
                ? 'The Architect asks about your idea, then proposes an architecture, an org chart and run settings. You approve each one.'
                : projectKindCopy(kind).setupLead
            }
            actions={
              // An open Architect session (setup or org change) is offered instead of a second one (UX re-walk M-new-2).
              liveSetup ? (
                <Button variant="primary" testId="new-run-open-setup" onClick={() => void openRun(liveSetup.id)}>
                  {isOrgChangeRun(liveSetup) ? 'Open the org change session' : 'Open the setup session'}
                </Button>
              ) : (
                <Button variant="primary" loading={setupBusy} onClick={() => void beginSetup()}>
                  {setupBusy ? 'Scanning…' : project.setup?.state === 'pending' ? 'Start setup' : 'Resume setup'}
                </Button>
              )
            }
          />
        ) : !wide ? (
          <EmptyState title={`Give ${rootName} something to do`} description={newRunLead(kind, rootName) ?? 'The orchestrator plans the task and hands parts to its team.'} />
        ) : null}

        <McpAuthNotice project={project} />
        <FolderTrustNotice project={project} />
        {blocked && !unavailable && <Banner tone="info">{blocked} {retry && <Button variant="link" size="sm" onClick={retry}>Retry</Button>}</Banner>}
        {runProvider && (
          <Banner tone={unavailable ? 'warning' : 'info'} testId="new-run-provider" actions={providerSettings}>
            {unavailable ?? `This run uses ${providerLabel} from AI provider settings.`}
          </Banner>
        )}
        {/* An Ask runs without the team's bridged roles. */}
        {startRefusalText && !ask && (
          <Banner tone="warning" testId="new-run-start-refusal" actions={runProvider ? undefined : providerSettings}>
            {startRefusalText} Start still tries; the run reports the same problem if it cannot begin.
          </Banner>
        )}

        {jarvis && <div className="nr-jarvis" data-testid="new-run-voice-stage" ref={stage} />}
        <div className={wide ? 'nr-task motion-enter-lg' : 'nr-task'}>
          <Composer
            form="banner"
            sendBlocked={submitting || busy ? 'Starting your request…' : blocked}
            settings={
              canChooseMode ? (
                <RunSettingsRow surface="start">
                  <StartModelControl picked={pickedModel} defaultModel={defaultModel} ask={ask} mockProject={project.provider.id === 'mock'} connection={runProvider} onChange={setPickedModel} />
                  <EffortControl picked={pickedEffort} defaultEffort={defaultEffort} adapter={runAdapter} onChange={setPickedEffort} />
                  <PermissionModeControl
                    value={shownMode}
                    choices={permissionChoices}
                    baseline={project.permissionMode}
                    isDefault={pickedMode === null}
                    defaultMode={project.permissionMode}
                    onChoose={(m) => {
                      const same = m === project.permissionMode
                      setPickedMode(same ? null : m)
                      setPickedModeBaseline(same ? null : project.permissionMode)
                    }}
                  />
                  {showPlanning && <PlanningControl value={planning} onChange={setPlanning} />}
                  {showGoal && <GoalControl goal={goal} isDefault={pickedGoal === null} onChange={(g) => setPickedGoal(g === staffingGoalOf(project) ? null : g)} />}
                  <SpendLimitSelector
                    text={limitText}
                    custom={limitCustom}
                    projectCapUsd={project.maxBudgetUsd}
                    errorId={limitErrorId}
                    onPick={(next) => {
                      setLimitText(next.text)
                      setLimitCustom(next.custom)
                    }}
                  />
                  <span className="nr-reset">
                    <Button variant="ghost" size="sm" onClick={resetPicks} testId="new-run-reset" title="Back to this project's settings. The task text stays.">
                      Reset
                    </Button>
                  </span>
                </RunSettingsRow>
              ) : undefined
            }
            draftKey={newRunDraftKey(project.id)}
            modeLabel={ask ? 'New question' : 'New run'}
            primaryLabel={ask ? 'Ask' : needsSetup ? 'Start without setup' : startLabel}
            primaryVariant={needsSetup ? 'secondary' : 'primary'}
            placeholder={ask ? 'Ask a question or give a small task' : 'What should the team do?'}
            fieldLabel={wide ? 'Task' : undefined}
            notices={
              needsSetup ? (
                <p className="ui-hint" data-testid="new-run-skip-setup">
                  Skips the Architect: the run uses the current team and settings.
                </p>
              ) : undefined
            }
            autoFocus
            pasteAnywhere
            describedBy={todoDrafted ? todoNoteId : undefined}
            focusToken={focusToken}
            sendInSide={wide}
            side={
              wide
                ? (api) => (
                    <WhoWorksLine
                      project={project}
                      mode={ask ? 'ask' : 'team'}
                      rootName={rootName}
                      excluded={excluded}
                      onToggleGroup={(id, on) => setOffGroups((cur) => (on ? cur.filter((x) => x !== id) : cur.includes(id) ? cur : [...cur, id]))}
                      send={api}
                      startLabel={startLabel}
                      limitUsd={limit.ok ? limit.usd : null}
                      onSchedule={() => setScheduleOpen(true)}
                      askLead={askLead}
                      proactive={offersProactive ? { checked: proactive, onChange: setProactive } : undefined}
                      modeSwitch={
                        <span className="nr-mode" data-testid="new-run-mode">
                          <SegmentedControl<NewRunMode>
                            label="Who does it"
                            value={mode}
                            options={[
                              { value: 'team', label: 'Team' },
                              { value: 'ask', label: 'Ask one assistant' }
                            ]}
                            onChange={setMode}
                          />
                        </span>
                      }
                      before={
                        !limit.ok ? (
                          // Not an alert: it updates while typing; the amount field points at it (aria-invalid, aria-describedby).
                          <p className="field-error nr-limit-error" id={limitErrorId} data-testid="new-run-limit-error">
                            {limit.problem}
                          </p>
                        ) : undefined
                      }
                    />
                  )
                : undefined
            }
            onFail={(err) => err instanceof DeclinedStart}
            onSubmit={submitTask}
          />
          {canChooseMode && !ask && (
            <div className="nr-preferences">
              <Checkbox label="Extra verification" testId="extra-verification" checked={extra ?? project.extraVerification === true} onChange={setExtra}
                title="Ask the team to check its highest-risk assumption a second way." />
              {showGoal && defaultModel && !pickedModel && !pickedEffort && (
                <Checkbox label="Recommend a model" checked={suggest} onChange={setSuggest} testId="recommend-model"
                  title="Check the task locally at start. Changes require confirmation unless you approved this model and spending limit in advance." />
              )}
              {showGoal && suggest && learning?.policy.mode === 'adaptive' && learning.policy.autonomy === 'automatic' && learning.policy.approved &&
                <small>Preapproved {learning.policy.approved.model} with a run limit up to ${learning.policy.approved.maxUsd}.</small>}
            </div>
          )}
          {todoDrafted && <TodoDraftNote id={todoNoteId} sendLabel={ask ? 'Ask' : needsSetup ? 'Start without setup' : startLabel} />}
        </div>

        {/* Under the banner's downward menus too: a stray second click never opens a run or fills the box from a to-do. */}
        <div className="nr-below" onClickCapture={guardBelow}>
        {canChooseMode && <PickUpList project={project} />}

        {others.length > 0 && (
          <Card title={otherRunsHeading(others.length, others.filter((o) => o.waiting).length)} testId="new-run-others">
            <div className="ui-list">
              {others.map((o) => (
                <Row
                  key={o.id}
                  as="button"
                  title={`${runTag(indexes.get(o.id))}: ${displayRunName(o)}${o.waiting ? ' (needs you)' : ''}`}
                  meta={promptLine(o.prompt)}
                  tone={o.waiting ? 'needs' : undefined}
                  onClick={() => void openRun(o.id)}
                />
              ))}
            </div>
          </Card>
        )}

        {!needsSetup && !engagement && project.setup?.kind === 'new' && project.setup.state === 'complete' && !project.setup.scaffoldedAt && (
          <Card
            title="Scaffold the project"
            testId="new-run-scaffold"
            action={
              <Button variant="primary" loading={busy} disabled={!!blocked || submitting} onClick={() => void scaffold()}>
                {busy ? 'Starting…' : 'Scaffold the project'}
              </Button>
            }
          >
            <p className="ui-hint">
              Setup is complete and the folder is empty. The team can build the initial structure from the approved architecture.{' '}
              {project.permissionMode === 'auto'
                ? "It goes ahead within the rules: the model's safety check approves each call and asks only when unsure."
                : project.permissionMode === 'acceptEdits'
                  ? 'File edits go ahead without asking; commands still ask.'
                  : 'Approvals follow the project permission mode.'}
            </p>
          </Card>
        )}
        </div>

        {dialog}
        {wide && (
          <ScheduleEditor
            open={scheduleOpen}
            editing={null}
            initial={scheduleSeed({
              projectId: project.id,
              prompt: draftText,
              single: ask,
              projectMode: project.permissionMode,
              pickedMode,
              pickedModel: pickedModel ? { model: pickedModel.model, connection: pickedModel.connection } : null,
              limitUsd: limit.ok ? limit.usd : null,
              excludedCount: excluded.length,
              pickedEffort: pickedEffort !== null,
              pickedGoal: pickedGoal !== null
            })}
            onClose={() => setScheduleOpen(false)}
            onSaved={(saved) => {
              setScheduleOpen(false)
              useAppStore.getState().openSchedules({ scheduleId: saved.id })
            }}
          />
        )}
      </Page>
    </div>
  )
}
