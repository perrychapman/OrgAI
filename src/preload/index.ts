import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  AppSettings,
  AppSettingsInfo,
  CapabilityProgressEvent,
  ConnectionEvent,
  ContinueRunInput,
  EngagementChangedEvent,
  DraftRequest,
  FocusRunTarget,
  McpDeviceSignInUpdate,
  McpLibraryInfo,
  MenuActionEvent,
  MenuState,
  OrgAIApi,
  OutputsChangedEvent,
  SkillLibraryInfo,
  PermissionDecision,
  Project,
  RepoCloneProgress,
  RunEvent,
  SendRunInput,
  StartRunInput,
  TeamFilesStatus,
  TeamReviewSummary
} from '../shared/types'
import { VOICE_AUDIO, VOICE_IPC, type VoiceAudio } from '../shared/types'
import { IPC, isMenuAction } from '../shared/types'
import { SELF_KNOWLEDGE_IPC, type AppNavigateEvent, type AppReferenceQuery } from '../shared/types'
import { isAtlasSurfaceId } from '../shared/view/atlas'
import { KIT_IPC, MCP_SCOPE_IPC, OUTPUTS_IPC, SCHEDULES_IPC, SECRETS_IPC, TEAM_FILES_IPC } from '../shared/types'
import type { SchedulesChangedEvent } from '../shared/types'
import { TODOS_IPC, type TodosChangedEvent } from '../shared/types'
import { UPDATES_IPC, type UpdateState } from '../shared/types'
import { OVERHAUL_IPC } from '../shared/types'
import type { ScheduleTarget, TodoScope } from '../shared/types'

/** A TodoScope rebuilt from its two known fields (main checks the values). */
const todoScopeArg = (scope: TodoScope | undefined): TodoScope | undefined =>
  scope && typeof scope === 'object' ? ({ kind: scope.kind, ...(scope.kind === 'project' ? { projectId: scope.projectId } : {}) } as TodoScope) : scope

/** A ScheduleTarget rebuilt from its known fields (main checks the values). */
const scheduleTargetArg = (target: ScheduleTarget | undefined): ScheduleTarget | undefined => {
  if (!target || typeof target !== 'object') return target
  if (target.kind === 'team') return { kind: 'team', projectId: target.projectId, ...(target.team !== undefined ? { team: target.team } : {}) }
  return { kind: target.kind, ...(target.folder !== undefined ? { folder: target.folder } : {}), ...(target.allowEdits !== undefined ? { allowEdits: target.allowEdits } : {}) } as ScheduleTarget
}

// Only the trusted click dispatch (including keyboard activation) can request a microphone grant.
let dictationClick = false
let voiceStreamId = 0
// The preload is compiled with the Node tsconfig, without browser globals.
type CaptureClick = { isTrusted: boolean; target?: { closest?(selector: string): unknown } }
const frame = globalThis as unknown as {
  addEventListener(type: 'click', listener: (event: CaptureClick) => void, capture: true): void
}
frame.addEventListener('click', event => {
  dictationClick = event.isTrusted &&
    !!event.target?.closest?.('button:is([data-testid="voice-dictate"],[data-testid="voice-turn-start"]):not([aria-disabled="true"]):not(:disabled)')
  if (dictationClick) setTimeout(() => { dictationClick = false }, 0)
}, true)

const api: OrgAIApi = {
  projects: {
    list: () => ipcRenderer.invoke(IPC.projectsList),
    get: (id: string) => ipcRenderer.invoke(IPC.projectsGet, id),
    create: (input) => ipcRenderer.invoke(IPC.projectsCreate, input),
    save: (project: Project) => ipcRenderer.invoke(IPC.projectsSave, project),
    remove: (input) => ipcRenderer.invoke(IPC.projectsRemove, input),
    pickDirectory: () => ipcRenderer.invoke(IPC.projectsPickDir),
    checkPath: (path: string) => ipcRenderer.invoke(IPC.projectsCheckPath, path),
    remapModels: (input) => ipcRenderer.invoke(IPC.projectsRemapModels, input),
    previewRemap: (input) => ipcRenderer.invoke(IPC.projectsPreviewRemap, input),
    scanAgents: (path: string) => ipcRenderer.invoke(IPC.projectsScanAgents, path),
    previewImport: (input) => ipcRenderer.invoke(IPC.projectsPreviewImport, input),
    applyImport: (input) => ipcRenderer.invoke(IPC.projectsApplyImport, input),
    exportOrg: (projectId: string) => ipcRenderer.invoke(IPC.projectsExportOrg, projectId),
    commitActivity: () => ipcRenderer.invoke(IPC.projectsCommitActivity)
  },
  connections: {
    list: () => ipcRenderer.invoke(IPC.connectionsList),
    update: (connection) => ipcRenderer.invoke(IPC.connectionsUpdate, connection),
    setSecret: (input) => ipcRenderer.invoke(IPC.connectionsSetSecret, input),
    createProxy: (input) => ipcRenderer.invoke(IPC.connectionsCreateProxy, input),
    removeProxy: (id) => ipcRenderer.invoke(IPC.connectionsRemoveProxy, id),
    test: (id) => ipcRenderer.invoke(IPC.connectionsTest, id),
    connect: (id) => ipcRenderer.invoke(IPC.connectionsConnect, id),
    login: (id, method) => ipcRenderer.invoke(IPC.connectionsLogin, id, method),
    cancelLogin: (loginId) => ipcRenderer.invoke(IPC.connectionsCancelLogin, loginId),
    logout: (id) => ipcRenderer.invoke(IPC.connectionsLogout, id),
    setDefault: (id) => ipcRenderer.invoke(IPC.connectionsSetDefault, id)
  },
  models: {
    list: (query) => ipcRenderer.invoke(IPC.modelsList, query),
    refresh: (query) => ipcRenderer.invoke(IPC.modelsRefresh, query),
    prices: (query) => ipcRenderer.invoke(IPC.modelsPrices, query)
  },
  onConnectionEvent: (cb) => {
    const listener = (_e: IpcRendererEvent, event: ConnectionEvent): void => cb(event)
    ipcRenderer.on(IPC.connectionsEvent, listener)
    return () => ipcRenderer.removeListener(IPC.connectionsEvent, listener)
  },
  mcp: {
    list: (projectId) => ipcRenderer.invoke(IPC.mcpList, projectId),
    upsert: (input) => ipcRenderer.invoke(IPC.mcpUpsert, input),
    remove: (input) => ipcRenderer.invoke(IPC.mcpRemove, input),
    setSecret: (input) => ipcRenderer.invoke(IPC.mcpSetSecret, input),
    test: (input) => ipcRenderer.invoke(IPC.mcpTest, input),
    registrySearch: (input) => ipcRenderer.invoke(IPC.mcpRegistrySearch, input),
    answerInstall: (input) => ipcRenderer.invoke(IPC.mcpAnswerInstall, input),
    startAssist: (input) => ipcRenderer.invoke(IPC.mcpStartAssist, input),
    linkLibrary: (input) => ipcRenderer.invoke(IPC.mcpLinkLibrary, input),
    promote: (input) => ipcRenderer.invoke(IPC.mcpPromote, input),
    authorize: (input) => ipcRenderer.invoke(IPC.mcpAuthorize, input),
    cancelAuthorize: (target) => ipcRenderer.invoke(IPC.mcpCancelAuthorize, target),
    revokeAuth: (target) => ipcRenderer.invoke(IPC.mcpRevokeAuth, target),
    onDeviceSignIn: (cb) => {
      const listener = (_e: IpcRendererEvent, update: McpDeviceSignInUpdate): void => cb(update)
      ipcRenderer.on(IPC.mcpDeviceSignIn, listener)
      return () => ipcRenderer.removeListener(IPC.mcpDeviceSignIn, listener)
    }
  },
  mcpLibrary: {
    list: () => ipcRenderer.invoke(IPC.mcpLibraryList),
    upsert: (entry) => ipcRenderer.invoke(IPC.mcpLibraryUpsert, entry),
    remove: (input) => ipcRenderer.invoke(IPC.mcpLibraryRemove, input),
    setSecret: (input) => ipcRenderer.invoke(IPC.mcpLibrarySetSecret, input),
    test: (input) => ipcRenderer.invoke(IPC.mcpLibraryTest, input)
  },
  onMcpLibraryChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, entries: McpLibraryInfo[]): void => cb(entries)
    ipcRenderer.on(IPC.mcpLibraryChanged, listener)
    return () => ipcRenderer.removeListener(IPC.mcpLibraryChanged, listener)
  },
  connectors: {
    list: () => ipcRenderer.invoke(IPC.connectorsList),
    add: (input) => ipcRenderer.invoke(IPC.connectorsAdd, input),
    setToken: (input) => ipcRenderer.invoke(IPC.connectorsSetToken, input)
  },
  skills: {
    list: (projectId) => ipcRenderer.invoke(IPC.skillsList, projectId),
    read: (input) => ipcRenderer.invoke(IPC.skillsRead, input),
    create: (input) => ipcRenderer.invoke(IPC.skillsCreate, input),
    update: (input) => ipcRenderer.invoke(IPC.skillsUpdate, input),
    remove: (input) => ipcRenderer.invoke(IPC.skillsRemove, input),
    linkLibrary: (input) => ipcRenderer.invoke(IPC.skillsLinkLibrary, input),
    promote: (input) => ipcRenderer.invoke(IPC.skillsPromote, input),
    previewImport: (input) => ipcRenderer.invoke(IPC.skillsPreviewImport, input),
    applyImport: (input) => ipcRenderer.invoke(IPC.skillsApplyImport, input),
    undoImport: (input) => ipcRenderer.invoke(IPC.skillsUndoImport, input),
    startAssist: (input) => ipcRenderer.invoke(IPC.skillsStartAssist, input),
    evaluate: (projectId) => ipcRenderer.invoke(IPC.skillsEvaluate, projectId),
    lastEvaluation: (projectId) => ipcRenderer.invoke(IPC.skillsLastEvaluation, projectId),
    applySuggestion: (input) => ipcRenderer.invoke(IPC.skillsApplySuggestion, input)
  },
  skillLibrary: {
    list: () => ipcRenderer.invoke(IPC.skillLibraryList),
    read: (input) => ipcRenderer.invoke(IPC.skillLibraryRead, input),
    create: (draft) => ipcRenderer.invoke(IPC.skillLibraryCreate, draft),
    addFromFolder: (input) => ipcRenderer.invoke(IPC.skillLibraryAddFromFolder, input),
    update: (input) => ipcRenderer.invoke(IPC.skillLibraryUpdate, input),
    remove: (input) => ipcRenderer.invoke(IPC.skillLibraryRemove, input)
  },
  onSkillLibraryChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, entries: SkillLibraryInfo[]): void => cb(entries)
    ipcRenderer.on(IPC.skillLibraryChanged, listener)
    return () => ipcRenderer.removeListener(IPC.skillLibraryChanged, listener)
  },
  capabilities: {
    discover: (input) => ipcRenderer.invoke(IPC.capabilitiesDiscover, input),
    recommend: (input) => ipcRenderer.invoke(IPC.capabilitiesRecommend, input),
    cancel: (input) => ipcRenderer.invoke(IPC.capabilitiesCancel, { requestId: input?.requestId }),
    apply: (input) => ipcRenderer.invoke(IPC.capabilitiesApply, input),
    undo: (input) => ipcRenderer.invoke(IPC.capabilitiesUndo, input),
    review: (input) => ipcRenderer.invoke(IPC.capabilitiesReview, input),
    lastReview: (projectId: string) => ipcRenderer.invoke(IPC.capabilitiesLastReview, projectId),
    dismiss: (input) => ipcRenderer.invoke(IPC.capabilitiesDismiss, input),
    restore: (input) => ipcRenderer.invoke(IPC.capabilitiesRestore, input)
  },
  onTeamReviewUpdated: (cb) => {
    const listener = (_e: IpcRendererEvent, summary: TeamReviewSummary): void => cb(summary)
    ipcRenderer.on(IPC.capabilitiesReviewUpdated, listener)
    return () => ipcRenderer.removeListener(IPC.capabilitiesReviewUpdated, listener)
  },
  onCapabilityProgress: (cb) => {
    const listener = (_e: IpcRendererEvent, event: CapabilityProgressEvent): void => cb(event)
    ipcRenderer.on(IPC.capabilitiesProgress, listener)
    return () => ipcRenderer.removeListener(IPC.capabilitiesProgress, listener)
  },
  plugins: {
    upsert: (input) => ipcRenderer.invoke(IPC.pluginsUpsert, input),
    remove: (input) => ipcRenderer.invoke(IPC.pluginsRemove, input)
  },
  draft: {
    orgChart: (req: DraftRequest) => ipcRenderer.invoke(IPC.draftOrgChart, req)
  },
  runs: {
    start: (input: StartRunInput) => ipcRenderer.invoke(IPC.runsStart, input),
    send: (input: SendRunInput) => ipcRenderer.invoke(IPC.runsSend, input),
    interrupt: (runId: string) => ipcRenderer.invoke(IPC.runsInterrupt, runId),
    stop: (runId: string) => ipcRenderer.invoke(IPC.runsStop, runId),
    list: (projectId: string) => ipcRenderer.invoke(IPC.runsList, projectId),
    get: (runId: string) => ipcRenderer.invoke(IPC.runsGet, runId),
    previewMedia: input => ipcRenderer.invoke(IPC.runsPreviewMedia, input),
    decide: (input: { runId: string; requestId: string; decision: PermissionDecision }) =>
      ipcRenderer.invoke(IPC.runsDecide, input),
    continue: (input: ContinueRunInput) => ipcRenderer.invoke(IPC.runsContinue, input),
    decideMerge: (input) => ipcRenderer.invoke(IPC.mergesDecide, input),
    resumeNow: (runId: string) => ipcRenderer.invoke(IPC.runsResumeNow, runId),
    switchModel: (input) => ipcRenderer.invoke(IPC.runsSwitchModel, input),
    setPermissionMode: (input) => ipcRenderer.invoke(IPC.runsSetPermissionMode, input),
    // F5 A2: a desktop-only channel (main/overhaulIpc.ts); only the three known fields cross.
    setEffort: (input) => ipcRenderer.invoke(OVERHAUL_IPC.runsSetEffort, { runId: input?.runId, expectedRunId: input?.expectedRunId, effort: input?.effort }),
    applyPreferences: (input) => ipcRenderer.invoke(OVERHAUL_IPC.runsApplyPreferences, input),
    beginPreferences: (runId) => ipcRenderer.invoke(OVERHAUL_IPC.runsBeginPreferences, runId),
    learning: (input) => ipcRenderer.invoke(OVERHAUL_IPC.runsLearning, input),
    cancelAutoResume: (runId: string) => ipcRenderer.invoke(IPC.runsCancelAutoResume, runId),
    listLive: () => ipcRenderer.invoke(IPC.runsListLive),
    pendingCards: (runId: string) => ipcRenderer.invoke(IPC.runsPendingCards, runId),
    usageStats: (query) => ipcRenderer.invoke(IPC.runsUsageStats, query),
    usageCsv: (query) => ipcRenderer.invoke(IPC.runsUsageCsv, query),
    usageOverview: (query) => ipcRenderer.invoke(IPC.runsUsageOverview, query),
    usageOverviewCsv: (query) => ipcRenderer.invoke(IPC.runsUsageOverviewCsv, query),
    startQuick: (input) => ipcRenderer.invoke(IPC.runsStartQuick, input),
    promoteQuick: (input) => ipcRenderer.invoke(IPC.runsPromoteQuick, input)
  },
  window: {
    // Only the two ids cross; main validates them against the stores before opening anything.
    openRun: (target: FocusRunTarget) => ipcRenderer.invoke(IPC.windowOpenRun, { projectId: target?.projectId, runId: target?.runId })
  },
  setup: {
    start: (input) => ipcRenderer.invoke(IPC.setupStart, input),
    retro: (input) => ipcRenderer.invoke(IPC.setupRetro, input),
    decide: (input) => ipcRenderer.invoke(IPC.setupDecide, input),
    answer: (input) => ipcRenderer.invoke(IPC.setupAnswer, input)
  },
  maintenance: {
    listWorktrees: (projectId: string) => ipcRenderer.invoke(IPC.maintListWorktrees, projectId),
    integrateWorktree: (input) => ipcRenderer.invoke(IPC.maintIntegrate, input),
    discardWorktree: (input) => ipcRenderer.invoke(IPC.maintDiscard, input),
    uninstallRepo: (projectId: string) => ipcRenderer.invoke(IPC.maintUninstall, projectId),
    diffWorktree: (input) => ipcRenderer.invoke(IPC.maintDiff, input)
  },
  permissions: {
    list: (projectId: string) => ipcRenderer.invoke(IPC.permissionsList, projectId),
    ignored: (projectId: string) => ipcRenderer.invoke(IPC.permissionsIgnored, projectId),
    remove: (input) => ipcRenderer.invoke(IPC.permissionsRemove, input),
    add: (input) => ipcRenderer.invoke(IPC.permissionsAdd, input),
    decideRequest: (input) => ipcRenderer.invoke(IPC.permissionsDecideRequest, input)
  },
  onRunEvent: (cb) => {
    const listener = (_e: IpcRendererEvent, event: RunEvent): void => cb(event)
    ipcRenderer.on(IPC.runEvent, listener)
    return () => ipcRenderer.removeListener(IPC.runEvent, listener)
  },
  auth: {
    status: () => ipcRenderer.invoke(IPC.authStatus)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    set: (s: AppSettings) => ipcRenderer.invoke(IPC.settingsSet, s)
  },
  onSettingsChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, settings: AppSettingsInfo): void => cb(settings)
    ipcRenderer.on(IPC.settingsChanged, listener)
    return () => ipcRenderer.removeListener(IPC.settingsChanged, listener)
  },
  app: {
    openPath: (path: string) => ipcRenderer.invoke(IPC.appOpenPath, path),
    openLogs: () => ipcRenderer.invoke(IPC.appOpenLogs),
    logPath: () => ipcRenderer.invoke(IPC.appLogPath),
    info: () => ipcRenderer.invoke(IPC.appInfo),
    cliCommandStatus: () => ipcRenderer.invoke(IPC.appCliCommandStatus),
    installCliCommand: () => ipcRenderer.invoke(IPC.appInstallCliCommand),
    cancelCliInstall: () => ipcRenderer.invoke(IPC.appCancelCliInstall),
    removeOldCliShim: () => ipcRenderer.invoke(IPC.appRemoveOldCliShim),
    reference: (query: AppReferenceQuery) => ipcRenderer.invoke(SELF_KNOWLEDGE_IPC.appReference, query)
  },
  onFocusRun: (cb) => {
    const listener = (_e: IpcRendererEvent, target: FocusRunTarget): void => cb(target)
    ipcRenderer.on(IPC.appFocusRun, listener)
    return () => ipcRenderer.removeListener(IPC.appFocusRun, listener)
  },
  onMenuAction: (cb) => {
    const listener = (_e: IpcRendererEvent, event: MenuActionEvent): void => {
      const action = event && typeof event === 'object' ? event.action : undefined
      if (isMenuAction(action)) cb(action)
    }
    ipcRenderer.on(IPC.menuAction, listener)
    return () => ipcRenderer.removeListener(IPC.menuAction, listener)
  },
  menu: {
    setState: (state: MenuState) =>
      ipcRenderer.invoke(IPC.menuSetState, {
        hasProject: state?.hasProject === true,
        hasRun: state?.hasRun === true,
        runLive: state?.runLive === true,
        chatRun: state?.chatRun === true,
        hasDecision: state?.hasDecision === true
      })
  },
  usage: {
    refresh: () => ipcRenderer.invoke(IPC.usageRefresh)
  },
  notifications: {
    /** @deprecated Mirrors into AppSettings.notifications; removed with NotificationsToggle in phase 1. */
    setEnabled: (enabled: boolean) => ipcRenderer.invoke(IPC.appSetNotifications, enabled)
  },
  // ---- Team templates, engagement context (runs.usageCsv sits in runs) ----
  templates: {
    list: () => ipcRenderer.invoke(IPC.templatesList),
    saveFromProject: (input) => ipcRenderer.invoke(IPC.templatesSaveFromProject, input),
    remove: (templateId: string) => ipcRenderer.invoke(IPC.templatesRemove, templateId),
    apply: (input) => ipcRenderer.invoke(IPC.templatesApply, input)
  },
  engagement: {
    document: (projectId: string) => ipcRenderer.invoke(IPC.projectsEngagementDocument, projectId),
    updateDocument: (input) => ipcRenderer.invoke(IPC.projectsUpdateEngagementDocument, input),
    listNotes: (projectId: string) => ipcRenderer.invoke(IPC.projectsListNotes, projectId),
    getNote: (ref) => ipcRenderer.invoke(IPC.projectsGetNote, ref),
    saveNote: (input) => ipcRenderer.invoke(IPC.projectsSaveNote, input),
    removeNote: (ref) => ipcRenderer.invoke(IPC.projectsRemoveNote, ref)
  },
  projectRemoval: {
    preview: (input) => ipcRenderer.invoke(IPC.projectsRemovePreview, input)
  },
  // ---- Engagement knowledge graph (every write pushes onEngagementChanged 'knowledge') ----
  knowledge: {
    get: (projectId: string) => ipcRenderer.invoke(IPC.knowledgeGet, projectId),
    saveNode: (input) => ipcRenderer.invoke(IPC.knowledgeSaveNode, input),
    removeNode: (ref) => ipcRenderer.invoke(IPC.knowledgeRemoveNode, ref),
    saveEdge: (input) => ipcRenderer.invoke(IPC.knowledgeSaveEdge, input),
    removeEdge: (ref) => ipcRenderer.invoke(IPC.knowledgeRemoveEdge, ref),
    clear: (projectId: string) => ipcRenderer.invoke(IPC.knowledgeClear, projectId),
    inferredLinks: (projectId: string) => ipcRenderer.invoke(IPC.knowledgeInferredLinks, projectId),
    dismissLink: (input) => ipcRenderer.invoke(IPC.knowledgeDismissLink, input)
  },
  onEngagementChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, event: EngagementChangedEvent): void => cb(event)
    ipcRenderer.on(IPC.projectsEngagementChanged, listener)
    return () => ipcRenderer.removeListener(IPC.projectsEngagementChanged, listener)
  },
  // ---- MCP per-project secrets and custom connector presets ----
  mcpProject: {
    copyFromLibrary: (input) => ipcRenderer.invoke(MCP_SCOPE_IPC.mcpCopyFromLibrary, input),
    setOverrides: (input) => ipcRenderer.invoke(MCP_SCOPE_IPC.mcpSetProjectOverrides, input)
  },
  connectorPresets: {
    list: () => ipcRenderer.invoke(MCP_SCOPE_IPC.connectorPresetsList),
    upsert: (def) => ipcRenderer.invoke(MCP_SCOPE_IPC.connectorPresetsUpsert, def),
    remove: (input) => ipcRenderer.invoke(MCP_SCOPE_IPC.connectorPresetsRemove, input)
  },
  // ---- Practice kit ----
  kit: {
    pickExportPath: () => ipcRenderer.invoke(KIT_IPC.kitPickExportPath),
    pickImportPath: () => ipcRenderer.invoke(KIT_IPC.kitPickImportPath),
    export: (input) => ipcRenderer.invoke(KIT_IPC.kitExport, input),
    previewImport: (input) => ipcRenderer.invoke(KIT_IPC.kitPreviewImport, input),
    applyImport: (input) => ipcRenderer.invoke(KIT_IPC.kitApplyImport, input)
  },
  // ---- Folder config trust ----
  folderConfig: {
    review: (projectId: string) => ipcRenderer.invoke(IPC.projectsFolderConfig, projectId),
    setTrust: (input) => ipcRenderer.invoke(IPC.projectsSetFolderConfigTrust, input)
  },
  // ---- Start a project from a repository (clone or fork) ----
  repos: {
    parseSource: (text: string) => ipcRenderer.invoke(IPC.projectsParseRepoSource, text),
    tools: () => ipcRenderer.invoke(IPC.projectsRepoTools),
    clone: (input) => ipcRenderer.invoke(IPC.projectsCloneRepo, input),
    cancelClone: (requestId: string) => ipcRenderer.invoke(IPC.projectsCancelClone, requestId)
  },
  onRepoCloneProgress: (cb) => {
    const listener = (_e: IpcRendererEvent, event: RepoCloneProgress): void => cb(event)
    ipcRenderer.on(IPC.projectsCloneProgress, listener)
    return () => ipcRenderer.removeListener(IPC.projectsCloneProgress, listener)
  },
  // ---- Team files ----
  teamFiles: {
    status: (input) => ipcRenderer.invoke(TEAM_FILES_IPC.teamFilesStatus, input),
    listAttention: () => ipcRenderer.invoke(TEAM_FILES_IPC.teamFilesListAttention),
    approve: (input) => ipcRenderer.invoke(TEAM_FILES_IPC.teamFilesApprove, input),
    reject: (input) => ipcRenderer.invoke(TEAM_FILES_IPC.teamFilesReject, input),
    undo: (input) => ipcRenderer.invoke(TEAM_FILES_IPC.teamFilesUndo, input),
    commit: (input) => ipcRenderer.invoke(TEAM_FILES_IPC.teamFilesCommit, input),
    enable: (input) => ipcRenderer.invoke(TEAM_FILES_IPC.teamFilesEnable, input)
  },
  onTeamFilesChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, status: TeamFilesStatus): void => cb(status)
    ipcRenderer.on(TEAM_FILES_IPC.teamFilesChanged, listener)
    return () => ipcRenderer.removeListener(TEAM_FILES_IPC.teamFilesChanged, listener)
  },
  secrets: {
    status: (input) => ipcRenderer.invoke(SECRETS_IPC.secretsStatus, input ?? {}),
    undelete: (input) => ipcRenderer.invoke(SECRETS_IPC.secretsUndelete, input),
    confirmDelete: (input) => ipcRenderer.invoke(SECRETS_IPC.secretsConfirmDelete, input),
    init: (input) => ipcRenderer.invoke(SECRETS_IPC.secretsInit, input ?? {}),
    reset: (input) => ipcRenderer.invoke(SECRETS_IPC.secretsReset, input)
  },
  onAppNavigate: (cb) => {
    // Main validated the event; the renderer still gets only a known surface id and plain strings.
    const listener = (_e: IpcRendererEvent, event: AppNavigateEvent): void => {
      if (!event || typeof event !== 'object' || !isAtlasSurfaceId(event.surfaceId)) return
      if (typeof event.runId !== 'string' || typeof event.agentLabel !== 'string') return
      if (event.projectId !== undefined && typeof event.projectId !== 'string') return
      cb({ surfaceId: event.surfaceId, runId: event.runId, agentLabel: event.agentLabel, ...(event.projectId !== undefined ? { projectId: event.projectId } : {}) })
    }
    ipcRenderer.on(SELF_KNOWLEDGE_IPC.appNavigate, listener)
    return () => ipcRenderer.removeListener(SELF_KNOWLEDGE_IPC.appNavigate, listener)
  },
  // ---- Run outputs ----
  outputs: {
    list: (projectId) => ipcRenderer.invoke(OUTPUTS_IPC.outputsList, projectId),
    preview: (input) => ipcRenderer.invoke(OUTPUTS_IPC.outputsPreview, input),
    open: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsOpen, ref),
    reveal: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsReveal, ref),
    saveAs: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsSaveAs, ref),
    forget: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsForget, ref),
    delete: (input) => ipcRenderer.invoke(OUTPUTS_IPC.outputsDelete, input),
    deletePreview: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsDeletePreview, ref),
    versions: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsVersions, ref),
    readSource: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsReadSource, ref),
    thumb: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsThumb, ref),
    compare: (input) => ipcRenderer.invoke(OUTPUTS_IPC.outputsCompare, input),
    notes: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsNotes, ref),
    revisions: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsRevisions, ref),
    reviseOptions: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsReviseOptions, ref),
    saveEdit: (input) => ipcRenderer.invoke(OUTPUTS_IPC.outputsSaveEdit, input),
    restore: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsRestore, ref),
    update: (input) => ipcRenderer.invoke(OUTPUTS_IPC.outputsUpdate, input),
    noteAdd: (input) => ipcRenderer.invoke(OUTPUTS_IPC.outputsNoteAdd, input),
    noteUpdate: (input) => ipcRenderer.invoke(OUTPUTS_IPC.outputsNoteUpdate, input),
    noteRemove: (input) => ipcRenderer.invoke(OUTPUTS_IPC.outputsNoteRemove, input),
    revise: (input) => ipcRenderer.invoke(OUTPUTS_IPC.outputsRevise, input),
    watch: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsWatch, ref),
    unwatch: (ref) => ipcRenderer.invoke(OUTPUTS_IPC.outputsUnwatch, ref),
    saveImage: (input) => ipcRenderer.invoke(OUTPUTS_IPC.outputsSaveImage, input)
  },
  onOutputsChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, event: OutputsChangedEvent): void => cb(event)
    ipcRenderer.on(OUTPUTS_IPC.outputsChanged, listener)
    return () => ipcRenderer.removeListener(OUTPUTS_IPC.outputsChanged, listener)
  },
  schedules: {
    list: () => ipcRenderer.invoke(SCHEDULES_IPC.schedulesList),
    history: (scheduleId) => ipcRenderer.invoke(SCHEDULES_IPC.schedulesHistory, scheduleId),
    save: (input) => ipcRenderer.invoke(SCHEDULES_IPC.schedulesSave, input),
    remove: (scheduleId) => ipcRenderer.invoke(SCHEDULES_IPC.schedulesRemove, scheduleId),
    setEnabled: (input) => ipcRenderer.invoke(SCHEDULES_IPC.schedulesSetEnabled, input),
    runNow: (scheduleId) => ipcRenderer.invoke(SCHEDULES_IPC.schedulesRunNow, scheduleId)
  },
  onSchedulesChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, event: SchedulesChangedEvent): void => cb(event)
    ipcRenderer.on(SCHEDULES_IPC.schedulesChanged, listener)
    return () => ipcRenderer.removeListener(SCHEDULES_IPC.schedulesChanged, listener)
  },
  todos: {
    list: (scope) => ipcRenderer.invoke(TODOS_IPC.todosList, scope),
    save: (input) => ipcRenderer.invoke(TODOS_IPC.todosSave, input),
    remove: (input) => ipcRenderer.invoke(TODOS_IPC.todosRemove, input),
    clearDone: (scope) => ipcRenderer.invoke(TODOS_IPC.todosClearDone, scope),
    linkRun: (input) => ipcRenderer.invoke(TODOS_IPC.todosLinkRun, input)
  },
  onTodosChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, event: TodosChangedEvent): void => cb(event)
    ipcRenderer.on(TODOS_IPC.todosChanged, listener)
    return () => ipcRenderer.removeListener(TODOS_IPC.todosChanged, listener)
  },
  // Desktop updater: no argument carries a URL, path or version; install sends only { force: true } when confirmed.
  voice: {
    status: () => ipcRenderer.invoke(VOICE_IPC.status),
    install: pack => ipcRenderer.invoke(VOICE_IPC.install, pack),
    remove: pack => ipcRenderer.invoke(VOICE_IPC.remove, pack),
    arm: detectSpeech => {
      if (!dictationClick) return Promise.reject(new Error('Choose Dictate message to use the microphone.'))
      dictationClick = false
      return ipcRenderer.invoke(VOICE_IPC.arm, detectSpeech === true)
    },
    activity: samples => ipcRenderer.invoke(VOICE_IPC.activity, samples),
    endActivity: () => ipcRenderer.invoke(VOICE_IPC.endActivity),
    cancel: () => ipcRenderer.invoke(VOICE_IPC.cancel),
    transcribe: samples => ipcRenderer.invoke(VOICE_IPC.transcribe, samples),
    speak: input => ipcRenderer.invoke(VOICE_IPC.speak, input),
    warm: () => ipcRenderer.invoke(VOICE_IPC.warm),
    stream: async (input, onAudio) => {
      const id = ++voiceStreamId
      const listener = (_event: IpcRendererEvent, key: number, audio: VoiceAudio) => {
        if (key === id) onAudio(audio)
      }
      ipcRenderer.on(VOICE_AUDIO, listener)
      try {
        await ipcRenderer.invoke(VOICE_IPC.stream, { id, input })
      } finally {
        ipcRenderer.off(VOICE_AUDIO, listener)
      }
    }
  },
  updates: {
    get: () => ipcRenderer.invoke(UPDATES_IPC.updatesGet),
    check: () => ipcRenderer.invoke(UPDATES_IPC.updatesCheck),
    download: () => ipcRenderer.invoke(UPDATES_IPC.updatesDownload),
    install: (input) => ipcRenderer.invoke(UPDATES_IPC.updatesInstall, input?.force === true ? { force: true } : {}),
    openReleasePage: () => ipcRenderer.invoke(UPDATES_IPC.updatesOpenReleasePage)
  },
  onUpdatesChanged: (cb) => {
    const listener = (_e: IpcRendererEvent, state: UpdateState): void => cb(state)
    ipcRenderer.on(UPDATES_IPC.updatesChanged, listener)
    return () => ipcRenderer.removeListener(UPDATES_IPC.updatesChanged, listener)
  },
  // ---- UI overhaul (desktop-only channels, main/overhaulIpc.ts) ----
  runInsights: {
    estimate: (query) => ipcRenderer.invoke(OVERHAUL_IPC.runsEstimate, query),
    scheduleCosts: () => ipcRenderer.invoke(OVERHAUL_IPC.schedulesCosts),
    scheduleHistory: (scheduleId) => ipcRenderer.invoke(OVERHAUL_IPC.schedulesPeekHistory, scheduleId),
    projectSpend: (projectId) => ipcRenderer.invoke(OVERHAUL_IPC.projectsSpend, projectId)
  },
  runActions: {
    hold: (runId) => ipcRenderer.invoke(OVERHAUL_IPC.runsHold, runId),
    addBudget: (input) => ipcRenderer.invoke(OVERHAUL_IPC.runsAddBudget, input),
    retry: (input) => ipcRenderer.invoke(OVERHAUL_IPC.runsRetry, input),
    skipReview: (input) => ipcRenderer.invoke(OVERHAUL_IPC.runsSkipReview, input),
    messageAgent: (input) => ipcRenderer.invoke(OVERHAUL_IPC.runsMessageAgent, input),
    stopAgent: (input) => ipcRenderer.invoke(OVERHAUL_IPC.runsStopAgent, { runId: input?.runId, agentId: input?.agentId }),
    retryAgent: (input) => ipcRenderer.invoke(OVERHAUL_IPC.runsRetryAgent, { runId: input?.runId, agentId: input?.agentId, tier: input?.tier })
  },
  skillsExtra: {
    duplicate: (input) => ipcRenderer.invoke(OVERHAUL_IPC.skillsDuplicate, { projectId: input?.projectId, skillId: input?.skillId }),
    export: (input) => ipcRenderer.invoke(OVERHAUL_IPC.skillsExport, { projectId: input?.projectId, skillId: input?.skillId })
  },
  maintenanceExtra: {
    finishedCopiesSize: (projectId) => ipcRenderer.invoke(OVERHAUL_IPC.maintFinishedCopiesSize, projectId),
    deleteBranch: (input) => ipcRenderer.invoke(OVERHAUL_IPC.maintDeleteBranch, { projectId: input?.projectId, branch: input?.branch })
  },
  gitInfo: {
    summary: (projectId) => ipcRenderer.invoke(OVERHAUL_IPC.gitSummary, projectId),
    branches: (projectId) => ipcRenderer.invoke(OVERHAUL_IPC.gitBranches, projectId)
  },
  importSources: {
    pickAgentFolder: () => ipcRenderer.invoke(OVERHAUL_IPC.pickAgentFolder)
  },
  templatesExtra: {
    duplicate: (templateId) => ipcRenderer.invoke(OVERHAUL_IPC.templatesDuplicate, templateId)
  },
  about: {
    supportDetails: () => ipcRenderer.invoke(OVERHAUL_IPC.aboutSupportDetails),
    reportProblem: () => ipcRenderer.invoke(OVERHAUL_IPC.aboutReportProblem),
    openLicences: () => ipcRenderer.invoke(OVERHAUL_IPC.aboutOpenLicences)
  },
  // F5 A3 / A5 / A7: desktop-only channels (main/overhaulIpc.ts); arguments are rebuilt field by field, main checks every value.
  drafts: {
    schedule: (input) =>
      ipcRenderer.invoke(OVERHAUL_IPC.draftsSchedule, {
        text: input?.text,
        target: scheduleTargetArg(input?.target),
        ...(input?.requestId !== undefined ? { requestId: input.requestId } : {})
      }),
    todos: (input) =>
      ipcRenderer.invoke(OVERHAUL_IPC.draftsTodos, {
        scope: todoScopeArg(input?.scope),
        goal: input?.goal,
        ...(input?.requestId !== undefined ? { requestId: input.requestId } : {})
      }),
    cancel: (requestId: string) => ipcRenderer.invoke(OVERHAUL_IPC.draftsCancel, requestId)
  },
  todoSuggestions: {
    list: (scope) => ipcRenderer.invoke(OVERHAUL_IPC.todoSuggestionsList, todoScopeArg(scope)),
    accept: (input) => ipcRenderer.invoke(OVERHAUL_IPC.todoSuggestionsAccept, { scope: todoScopeArg(input?.scope), id: input?.id }),
    dismiss: (input) => ipcRenderer.invoke(OVERHAUL_IPC.todoSuggestionsDismiss, { scope: todoScopeArg(input?.scope), id: input?.id })
  }
}

contextBridge.exposeInMainWorld('orgai', api)
