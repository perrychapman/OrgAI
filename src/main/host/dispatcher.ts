/**
 * The host dispatcher (cli-spec 3.1, 3.3(3), Wave 1): every request handler, served to the desktop (ipcMain through
 * ipc.ts) and to RPC clients (Wave 2's socket server, the CLI's inproc host). Electron-free; relative imports only
 * (noElectronImport.test.ts).
 *
 * - `invoke` is the trusted in-process desktop path: no gate, and the handler's result is returned as is, so a sync
 *   handler stays sync and a sync throw stays a sync throw. Wave 7 (cli-standalone.md 4.3): a mutating channel (the
 *   registry's scope above 'read') is refused with host_draining while the host drains and holds an
 *   inFlightRpcMutations lease until its promise settles (mutationLease.ts runLeased), like the wire path.
 * - `invokeRpc` is the untrusted wire path: gate (scope, params), refuse transport-owned channels, refuse mutations
 *   while draining, hold an inFlightRpcMutations lease for mutations, await SecretStore.prepareWrite() when the
 *   channel's storesSecret predicate is true (Wave 7), map coded errors to HostRpcFailure.
 * - mcp:authorize (both paths) is refused while draining but holds no lease for its browser wait; McpService leases
 *   only its final commit (round 6 item 9, COMMIT_LEASED_CHANNELS).
 *
 * Pushes the handlers make (projects:engagementChanged) go on `events`; the desktop shell forwards them to windows.
 */
import type {
  AgentImportApplyInput,
  AgentImportApplyResult,
  AgentImportInput,
  AgentImportPreview,
  AgentImportScan,
  AppInfo,
  AppSettings,
  DecidedBy,
  DecisionLookup,
  DecisionOptions,
  DecisionOutcome,
  AppSettingsInfo,
  AuthStatusResult,
  CapabilityApplyResult,
  CapabilityDiscovery,
  CapabilityUndoResult,
  ConnectionId,
  ConnectionInfo,
  ConnectionLoginMethod,
  ConnectionLoginStart,
  ConnectionStatus,
  ProxyRemoveResult,
  ConnectorInfo,
  ContinueRunInput,
  DraftRequest,
  EngagementDocumentInfo,
  EngagementNote,
  EngagementNoteContent,
  FolderConfigReview,
  TeamFilesStatus,
  FocusRunTarget,
  HostRpcErrorCode,
  KitApplyResult,
  KitBundleExportResult,
  KitImportPreview,
  KnowledgeEdge,
  KnowledgeGraph,
  KnowledgeInferredResult,
  KnowledgeNode,
  McpAssistInput,
  McpAuthStatus,
  McpAuthTarget,
  McpAuthorizeInput,
  McpLibraryEntry,
  McpLibraryInfo,
  McpLinkLibraryInput,
  LiveRunChange,
  McpMutationResult,
  McpRegistrySearchInput,
  McpRegistrySearchResult,
  McpServerInfo,
  McpTestResult,
  McpUpsertInput,
  ModelPriceInfo,
  ModelPricesQuery,
  OrgExportResult,
  OrgTemplateInfo,
  PendingCards,
  PluginUpsertInput,
  Project,
  ProjectCreateInput,
  ProjectPathCheck,
  ProjectRemoveResult,
  ProviderModel,
  QuickRunPromoteResult,
  RemapModelsInput,
  RemapModelsOutput,
  RemapResult,
  RunOverrides,
  RunSummary,
  SecretsConfirmDeleteResult,
  SecretsInitResult,
  SecretsResetResult,
  SecretsStatusResult,
  SecretsUndeleteResult,
  SetupStartInput,
  SkillApplySuggestionInput,
  SkillContent,
  SkillCreateInput,
  SkillDraft,
  SkillEvaluationReport,
  SkillImportApplyInput,
  SkillImportApplyResult,
  SkillImportInput,
  SkillImportPreview,
  SkillInfo,
  SkillLibraryInfo,
  SkillLinkLibraryInput,
  SkillMutationResult,
  SkillUpdateInput,
  EvolutionHistory,
  EvolveAnalyzeResult,
  EvolveApplyResult,
  EvolvePostRunResult,
  EvolveRollbackResult,
  TeamRecommendations,
  TeamReview,
  UsageOverview,
  UsageOverviewQuery,
  UsageStats,
  UsageStatsQuery
} from '../../shared/types'
import {
  HARNESS_PROJECT_ID,
  HOST_IPC,
  HOST_METHODS,
  IPC,
  MCP_SCOPE_IPC,
  QUICK_PROJECT_ID,
  SCHEDULES_IPC,
  TODOS_IPC,
  SECRETS_IPC,
  SKILLS_PROJECT_ID,
  TEAM_FILES_IPC,
  EVOLVE_IPC,
  VIRTUAL_PROJECT_LABELS,
  isVirtualProjectId
} from '../../shared/types'
import { connectionName, isKnownConnection, projectConnection, projectKindOf } from '../../shared/defaults'
import type { UsageOverviewNames } from '../runtime/runUsage'
import { emptyKnowledgeGraph } from '../../shared/knowledge'
import { draftOrgChart } from '../ai/draft'
import { buildAppInfo, buildSettingsInfo } from '../appInfo'
import type { CapabilityServiceApi } from '../capabilities/types'
import { claudeAuthStatus } from '../connections/anthropicAuth'
import type { ConnectionService } from '../connections/service'
import { isPickedAgentFolder } from '../agentFolderPicks'
import type { AgentImportAccess } from '../setup/import/importer'
import { applyBundleArgs,exportBundleArgs, previewBundleArgs, type KitService } from '../kit/service'
import { log, logPath } from '../log'
import { assistPrompt, harnessProject as buildHarnessProject } from '../mcp/assist'
import type { McpService } from '../mcp/service'
import type { QuickRunService } from '../quick/quickRuns'
import { createScratchDir } from '../quick/scratch'
import { folderConfigReview } from '../runtime/folderConfigTrust'
import { addRules, listIgnoredRules, listRules, removeRule } from '../runtime/permissionRules'
import type { RunManager, StartUserChoice } from '../runtime/runManager'
import { VOICE_CONVERSATION } from '../runtime/voiceDelivery'
import type { HostItemChange, HostProjectChange } from '../runtime/hostChange'
import { terminalUpsertField, upsertFieldsOf } from '../runtime/hostChange'
import { lockedForProcess } from '../store/shared/storeSync'
import type { EvolveService } from '../evolve/service'
import { EVOLVE_AFTER_RUN_CHANNEL } from './jsonCodec'
import { overridesWidening } from '../runtime/runOverrides'
import type { TeamFilesService } from '../teamFiles/service'
import type { TemplateService } from '../setup/templates'
import { skillAssistPrompt, skillsProject } from '../skills/assist'
import { bundleArgs } from '../skills/files'
import { applySuggestion, type SkillEvaluationApi, type SkillServiceApi } from '../skills/types'
import { clearKnowledge, dismissKnowledgeLink, readKnowledge, readKnowledgeInferred, removeEdge, removeNode, saveEdge, saveNodeForUser, userSource } from '../store/knowledge'
import {
  listNotes,
  projectRulesFile,
  readEngagementDocumentInfo,
  readNote,
  removeNote,
  removeProjectData,
  removeSkillEvaluation,
  removeEvolutionLedger,
  retainRunProject,
  saveNote,
  updateEngagementDocument
} from '../store/projectData'
import { checkProjectPath, type ProjectStore } from '../store/projects'
import type { SettingsStore } from '../store/settings'
import { VAULT_MESSAGES, type SecretStoreApi } from '../store/vaultTypes'
import { checkRunTarget, isValidId } from '../windowScope'
import { noopActivity } from './activity'
import {
  capabilityArgs,
  installAnswerArgs,
  mergeDecideArgs,
  permissionDecideArgs,
  questionAnswerArgs,
  ruleDecideArgs,
  continueRunArgs,
  runMessageArgs,
  startRunArgs,
  setPermissionModeArgs,
  checkQuickContinue,
  connectionIdArg,
  folderConfigProjectArg,
  pathCheckWithTeamFiles,
  projectCreateInput,
  teamFilesArgs,
  evolveAnalyzeArgs,
  evolveHistoryArgs,
  evolveRollbackArgs,
  evolveAfterRunArgs,
  connectionSecretArgs,
  connectionUpdateArgs,
  proxyCreateArgs,
  proxyIdArg,
  connectorArgs,
  effectiveRemoveRuns,
  harnessProjectFor,
  knowledgeArgs,
  mcpAssistArgs,
  mcpCopyArgs,
  mcpLibrarySecretArgs,
  mcpOverridesArgs,
  mcpSecretArgs,
  modelsQueryArg,
  obj,
  permissionAddRefusal,
  permissionRuleArgs,
  presetRemoveArgs,
  projectIdArg,
  projectRemoveArgs,
  proposalDecideArgs,
  quickArgs,
  removalFacts,
  settingsSetArgs,
  appReferenceArgs,
  skillAssistArgs,
  templateEngagementArgs,
  withEffectiveDefault
} from './args'
import { HostEventBus } from './events'
import { desktopOnlyProjectChanges, desktopOnlyProjectMessage, desktopOnlySettingChanges, desktopOnlySettingMessage, guardedFieldsOf, removeCarriedMessage } from './projectSaveGuard'
import { COMMIT_LEASED_CHANNELS, LIFECYCLE_CHANNELS, drainingFailure, runLeased } from './mutationLease'
import { secretsConfirmDeleteArgs, secretsInitArgs, secretsResetArgs, secretsStatusArgs, secretsUndeleteArgs } from './secretsArgs'
import { HostRpcFailure, channelEntry, gateRequest, type GateFn, type StoresSecretHostView } from './registry'
import { registerOutputsHandlers } from './outputsHandlers'
import type { DesktopHooks, HostActivityTrackerApi, HostDispatchEnv, HostServices, InvokeContext, RpcInvokeContext } from './types'

/** One request handler: the call context, then the positional arguments (what ipcRenderer.invoke passed). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (ctx: InvokeContext, ...args: any[]) => unknown
type Register = (channel: string, fn: Handler) => void

/**
 * Every HostRpcErrorCode: an Error thrown by a service with one of these as its `code` (knowledge:saveNode
 * `stale_revision`, kit:applyBundle `stale_target_digest`) reaches the wire with that code.
 */
const RPC_ERROR_CODES: ReadonlySet<string> = new Set<HostRpcErrorCode>([
  'host_starting',
  'host_draining',
  'terminal_server_disabled',
  'unknown_channel',
  'desktop_unavailable',
  'agent_descendant_refused',
  'not_owner',
  'stale_target_digest',
  'stale_revision',
  'scope_denied',
  'frame_too_large',
  'bad_request',
  'auth_failed',
  'protocol_mismatch',
  'too_many_connections',
  'too_many_requests',
  'session_busy'
])

/** Used when no env is given (unit tests that only exercise other channels): app:info reports placeholders. */
const FALLBACK_ENV: HostDispatchEnv = {
  app: { getVersion: () => '0.0.0', getPath: () => '', isPackaged: false },
  platform: process.platform,
  logsDir: () => ''
}

function unknownChannel(channel: string): Error {
  const err = new Error(`Unknown channel: ${channel}`) as Error & { code: string }
  err.code = 'unknown_channel'
  return err
}

export class HostDispatcher {
  readonly events: HostEventBus
  private readonly activity: HostActivityTrackerApi
  private readonly env: HostDispatchEnv
  private readonly gate: GateFn
  private readonly handlers: Record<string, Handler>
  /** Aborted by quiesce(): the model calls handlers make for a caller (draft:orgChart) stop when the host drains. */
  private readonly quiesced = new AbortController()
  /**
   * Wave 7 (cli-standalone.md 5.6 Reset): RPC calls whose storesSecret predicate fired, from the start of their
   * prepareWrite() until their handler settled. secrets:reset is refused while any is in flight: a reset between the
   * preparation and the handler's set() would move secure storage aside under it (VaultNotReady on a Node host).
   */
  private secretWritesInFlight = 0

  constructor(
    private readonly services: HostServices,
    private readonly opts: { gate?: GateFn } = {}
  ) {
    this.events = services.events ?? new HostEventBus()
    this.activity = services.activity ?? noopActivity()
    this.env = services.env ?? FALLBACK_ENV
    this.gate = opts.gate ?? gateRequest
    this.handlers = buildHandlers(services, this.env, this.events, this.quiesced.signal, { secretWritesInFlight: () => this.secretWritesInFlight })
    // Wave 7 integration (5.6 Reset): the store itself refuses resetVault while an MCP sign-in, a token refresh or a
    // predicate-prepared secret write is in flight, whoever calls it (the secrets:reset handler checks the same first).
    const busy = (): boolean =>
      this.secretWritesInFlight > 0 || (services.mcp?.activeAuthorizationCount?.() ?? 0) > 0 || (services.mcp?.refreshingCount?.() ?? 0) > 0
    ;(services.secrets as { setResetBusyCheck?: (check: () => boolean) => void } | undefined)?.setResetBusyCheck?.(busy)
  }

  /**
   * The drain's quiesce step (bootstrap; round 6 item 9): abort the model calls a handler runs for a caller and nothing
   * else stops (draft:orgChart: a deep-tier completion with no timeout of its own), so a Quit never waits on one; its
   * mutation lease ends with the rejection. Later calls of those channels are refused anyway (host_draining).
   * Idempotent.
   */
  quiesce(): void {
    this.quiesced.abort()
  }

  /**
   * Desktop path: run the channel's handler with already-structured-cloned args. Returns the handler's result as is
   * (sync stays sync, a sync throw stays a sync throw). An unknown channel throws an Error with code 'unknown_channel'.
   * A mutating channel (isMutatingChannel) is refused with host_draining while the host drains and holds an
   * inFlightRpcMutations lease until its result settles (Wave 7, cli-standalone.md 4.3).
   */
  invoke(channel: string, args: unknown[], ctx: InvokeContext): unknown {
    const handler = this.lookup(channel)
    if (!handler) throw unknownChannel(channel)
    if (!isMutatingChannel(channel)) return handler(ctx, ...args)
    return runLeased(this.activity, channel, () => handler(ctx, ...args), { lease: !COMMIT_LEASED_CHANNELS.has(channel) })
  }

  /**
   * RPC path: gate (scope, params), refuse while draining, hold an inFlightRpcMutations lease for mutations (host.stop
   * excepted).
   */
  async invokeRpc(channel: string, params: unknown, ctx: RpcInvokeContext): Promise<unknown> {
    const g = this.gate(channel, params, { grantedScopes: ctx.grantedScopes, hostKind: this.env.hostKind ?? 'desktop' })
    if (g.entry.transport) throw new HostRpcFailure('bad_request', `${channel} is handled by the socket server.`)
    // host.stop is a lifecycle call, not store work: it holds no inFlightRpcMutations lease (its own lease would make
    // every drain without force refuse itself) and is never refused while draining (requestDrain joins the drain).
    const mutation = g.mutation && !LIFECYCLE_CHANNELS.has(g.channel)
    if (mutation && this.activity.state() === 'draining') throw drainingFailure()
    const handler = this.lookup(g.channel)
    if (!handler) throw new HostRpcFailure('unknown_channel', `Unknown channel: ${channel}`)
    // mcp:authorize leases only its final commit (McpService), not its browser wait (round 6 item 9).
    const leased = mutation && !COMMIT_LEASED_CHANNELS.has(g.channel)
    const release = leased ? this.activity.acquire('inFlightRpcMutations', channel) : undefined
    let writing = false
    // What the session guard holds for the length of this request (a project held alone while it is removed or moved).
    let guardDone: (() => void) | undefined
    try {
      // Several orgai sessions on this data folder: what the request names must be this session's to change.
      if (mutation) guardDone = this.services.sessionGuard?.(g.channel, g.args) || undefined
      // Wave 7 (cli-standalone.md 5.6): a call that will store a non-empty secret value prepares the vault first (Node /
      // inproc hosts create it lazily), inside the mutation lease, so the handler stays synchronous. Clears and calls
      // that store nothing never reach prepareWrite. The predicates live in storesSecret.ts. From the prepare until the
      // handler settles the call counts as a secret write in flight (secrets:reset refuses meanwhile).
      const secrets = this.services.secrets
      if (secrets && g.entry.storesSecret?.(g.args, this.storesSecretView(secrets))) {
        writing = true
        this.secretWritesInFlight += 1
        await secrets.prepareWrite()
      }
      return await handler(ctx, ...g.args)
    } catch (err) {
      throw rpcError(err)
    } finally {
      if (writing) this.secretWritesInFlight -= 1
      if (guardDone) guardDone()
      release?.()
    }
  }

  has(channel: string): boolean {
    return this.lookup(channel) !== undefined
  }

  /** Every channel (and host.* method) with a handler, in registration order. */
  channels(): string[] {
    void this.services
    void this.opts
    return Object.keys(this.handlers)
  }

  /** Read-only host state for the storesSecret predicates (never a secret value). */
  private storesSecretView(secrets: SecretStoreApi): StoresSecretHostView {
    const { projects, mcp, runs } = this.services
    return {
      project: (projectId) => projects.get(projectId),
      libraryEntry: (entryId) => mcp.libraryEntries().find((e) => e.id === entryId),
      secretKeys: (prefix) => secrets.keys(prefix),
      secretStatus: (key) => secrets.status(key),
      pendingProposal: (runId, proposalId) => runs.pendingCards(runId).proposals.find((p) => p.id === proposalId),
      pendingInstall: (runId, requestId) => {
        const request = runs.pendingCards(runId).mcpInstalls.find((r) => r.id === requestId)
        const projectId = runs.summary(runId)?.projectId
        return request && projectId ? { request, projectId } : undefined
      },
      authorizeTarget: (target) => mcp.authorizeTargetKind(target as unknown as McpAuthTarget)
    }
  }

  private lookup(channel: string): Handler | undefined {
    return typeof channel === 'string' && Object.prototype.hasOwnProperty.call(this.handlers, channel) ? this.handlers[channel] : undefined
  }
}

/**
 * A decision only the user's own surfaces make: the window or the in-process CLI / TUI (surface 'desktop' / 'inproc').
 * Any other surface (a socket client) is refused first, whatever scopes it holds.
 */
/** projects:previewImport / applyImport: what the importer needs to honour sourcePath / fromProjectId (desktop only, own picks only). */
function importAccess(ctx: InvokeContext): AgentImportAccess {
  return { surface: ctx.surface, isPickedFolder: (path) => isPickedAgentFolder(ctx.senderId, path) }
}

/**
 * What a service that saves a project on a client's behalf (an import or a template that replaces roles) checks first, for any
 * surface but the desktop window: the same widening rule as projects:save (projectSaveGuard.ts), so a replaced chart cannot
 * shed a role's cap or restriction. undefined on the desktop (no check).
 */
function widenGuard(ctx: InvokeContext): ((stored: Project, next: Project) => void) | undefined {
  if (ctx.surface === 'desktop') return undefined
  return (stored, next) => {
    const refused = desktopOnlyProjectChanges(stored, next)
    if (refused.length) throw new HostRpcFailure('scope_denied', desktopOnlyProjectMessage(refused))
  }
}

/**
 * Per-run root choices (model, effort, permission mode) of runs:start and, from F5 A1, of runs:startQuick, mcp:startAssist
 * and skills:startAssist: the desktop's, and the in-process CLI / TUI's with 'configure' (the user's own process); a socket
 * client that sends one is refused (fail closed), never ignored. They can raise spend (model, effort) or widen what the run
 * may do (permission mode). `chosen` names the fields sent. Exported for tests.
 */
export function checkStartChoiceSurface(ctx: Pick<InvokeContext, 'surface' | 'grantedScopes'>, chosen: readonly string[]): void {
  if (!chosen.length) return
  if (ctx.surface !== 'desktop' && ctx.surface !== 'inproc') throw new HostRpcFailure('bad_request', `These run options are available in the desktop app and the terminal UI only: ${chosen.join(', ')}.`)
  if (ctx.surface === 'inproc' && !ctx.grantedScopes?.includes('configure')) throw new HostRpcFailure('scope_denied', `Choosing ${chosen.join(', ')} for a run needs the configure scope.`)
}

/** The StartUserChoice of a Chat or helper start (F5 A1), with the names of the fields sent. */
function startChoiceOf(c: { modelSelection?: StartUserChoice['modelSelection']; effort?: StartUserChoice['effort']; permissionMode?: StartUserChoice['permissionMode'] } | undefined): { choice: StartUserChoice; chosen: string[] } {
  const choice: StartUserChoice = {
    ...(c?.modelSelection ? { modelSelection: c.modelSelection } : {}),
    ...(c?.effort ? { effort: c.effort } : {}),
    ...(c?.permissionMode ? { permissionMode: c.permissionMode } : {})
  }
  return { choice, chosen: Object.keys(choice) }
}

function refuseSocketDecision(ctx: InvokeContext, what: string): void {
  if (ctx.surface !== 'desktop' && ctx.surface !== 'inproc') throw new HostRpcFailure('scope_denied', `${what} is the user's own decision, made in the OrgAI window or the terminal UI.`)
}

/**
 * A channel whose call changes host state (Wave 7, cli-standalone.md 4.3): a registry request entry with a scope above
 * 'read' that is not a lifecycle call (host.stop). Desktop-only channels are leased by ipc.ts's own wrapper.
 */
export function isMutatingChannel(channel: string): boolean {
  const entry = channelEntry(channel)
  if (!entry || entry.direction !== 'request') return false
  if (entry.scope === 'read' || entry.scope === 'desktop_only') return false
  return !LIFECYCLE_CHANNELS.has(channel)
}

/** HostRpcFailure as is; an Error coded with a wire code becomes one; anything else is rethrown unchanged. */
function rpcError(err: unknown): unknown {
  if (err instanceof HostRpcFailure) return err
  if (err instanceof Error) {
    const code = (err as Error & { code?: unknown }).code
    if (typeof code === 'string' && RPC_ERROR_CODES.has(code)) return new HostRpcFailure(code as HostRpcErrorCode, err.message)
  }
  return err
}

/** Who resolves a card through this call (cli-spec 3.4(4)): the desktop, else the client's kind (default 'cli'). */
export function decidedByOf(ctx: InvokeContext): DecidedBy {
  return {
    surface: ctx.surface === 'desktop' ? 'desktop' : (ctx.clientKind ?? 'cli'),
    ...(ctx.pid ? { reportedPid: ctx.pid } : {})
  }
}

/**
 * The DecisionOptions every decision channel passes (cli-spec 3.4(4), 5.3): the card revision the client saw (absent =
 * not checked) and who decided. The handlers return RunManager's DecisionOutcome; desktop callers ignore it.
 */
export function decisionOpts(ctx: InvokeContext, input: { expectedRevision?: number }): DecisionOptions {
  return { ...(input.expectedRevision !== undefined ? { expectedRevision: input.expectedRevision } : {}), decidedBy: decidedByOf(ctx) }
}

/**
 * Headless run overrides at the RPC boundary (cli-spec 2 item 2, 6.2(1)). The desktop may set run preferences only. The
 * rest are dropped there. From a socket / inproc client every widening field needs the
 * 'configure' scope ('operate', the channel's own scope, may only narrow): without it the call is refused as
 * scope_denied naming the fields. `allowWidening` tells RunManager whether a widening value may apply.
 */
export function checkRunOverrides(
  ctx: InvokeContext,
  project: Project,
  overrides: RunOverrides | undefined
): { overrides?: RunOverrides; allowWidening: boolean } {
  if (!overrides) return { allowWidening: false }
  if (ctx.surface === 'desktop') {
    const preferences: RunOverrides = {}
    if (overrides.goal) preferences.goal = overrides.goal
    if (overrides.proactive === false) preferences.proactive = false
    if (overrides.extraVerification !== undefined) preferences.extraVerification = overrides.extraVerification
    return Object.keys(preferences).length ? { overrides: preferences, allowWidening: false } : { allowWidening: false }
  }
  const configure = !!ctx.grantedScopes?.includes('configure')
  if (!configure) {
    const widening = overridesWidening(project, overrides)
    if (widening.length) throw new HostRpcFailure('scope_denied', `These run options need the configure scope: ${widening.join(', ')}.`)
  }
  return { overrides, allowWidening: configure }
}

/**
 * Every request handler registerIpc and its register*Ipc helpers had, moved verbatim (same sync / async shape, same
 * error messages). The first handler argument is the InvokeContext instead of the IpcMainInvokeEvent.
 */
/** Dispatcher state a handler may read (never a secret). */
interface DispatcherState {
  /** RPC calls between their predicate-driven prepareWrite() and the end of their handler (HostDispatcher.invokeRpc). */
  secretWritesInFlight(): number
}

function buildHandlers(services: HostServices, env: HostDispatchEnv, events: HostEventBus, quiesced: AbortSignal, state: DispatcherState): Record<string, Handler> {
  const table: Record<string, Handler> = Object.create(null) as Record<string, Handler>
  const handle = (channel: string, fn: Handler): void => {
    table[channel] = fn
  }
  const { projects, runs, setup, maintenance, settings, connections, mcp, adapterIds, harnessProject, importer, skills, skillEvaluation, capabilities, quick, templates, kit, teamFiles, usage, desktop, host } = services
  const mock = adapterIds.includes('mock')
  const projectStep = <R>(fn: () => R): R => projectStepOf(projects, fn)
  // Always served: without a usage monitor the answer is null (nothing to refresh).
  handle(IPC.usageRefresh, () => usage?.refresh() ?? Promise.resolve(null))
  // app:reference (read scope): the user and terminal clients may see the secret-free status snapshot.
  handle(IPC.appReference, (_e, raw: unknown) => {
    const q = appReferenceArgs(raw)
    return services.reference ? services.reference.query(q, { status: true }) : Promise.resolve({ text: 'The reference is not available in this host.' })
  })
  // Schedules (docs/design/schedules.md 3): list / history are readable on every surface; save, remove, setEnabled and
  // runNow are the desktop's alone (the registry scope 'configure' / 'operate' only gates the params): a socket client or
  // the CLI's in-process host is refused with scope_denied as the handler's first step, before the handler parses its
  // input (on the RPC path the registry's scope and params gate in invokeRpc runs earlier). Every write rebuilds its input
  // (ScheduleService: cleanScheduleInput, then validate.ts) and refuses unknown ids.
  const scheduleService = (): NonNullable<HostServices['schedules']> => {
    if (!services.schedules) throw new Error('Schedules are not available in this host.')
    return services.schedules
  }
  const desktopOnly = (ctx: InvokeContext): void => {
    if (ctx.surface !== 'desktop') throw new HostRpcFailure('scope_denied', 'Schedules can be changed and run in the desktop app only.')
  }
  const scheduleId = (raw: unknown): string => {
    if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(raw)) throw new HostRpcFailure('bad_request', 'That schedule id is not valid.')
    return raw
  }
  handle(SCHEDULES_IPC.schedulesList, () => scheduleService().list())
  handle(SCHEDULES_IPC.schedulesHistory, (_ctx, raw: unknown) => scheduleService().history(scheduleId(raw)))
  handle(SCHEDULES_IPC.schedulesSave, (ctx, raw: unknown) => {
    desktopOnly(ctx)
    return scheduleService().save(raw)
  })
  handle(SCHEDULES_IPC.schedulesRemove, (ctx, raw: unknown) => {
    desktopOnly(ctx)
    scheduleService().remove(scheduleId(raw))
  })
  handle(SCHEDULES_IPC.schedulesSetEnabled, (ctx, raw: unknown) => {
    desktopOnly(ctx)
    const o = (raw && typeof raw === 'object' ? raw : {}) as { id?: unknown; enabled?: unknown }
    if (typeof o.enabled !== 'boolean') throw new HostRpcFailure('bad_request', 'Enabled must be on or off.')
    return scheduleService().setEnabled(scheduleId(o.id), o.enabled)
  })
  handle(SCHEDULES_IPC.schedulesRunNow, (ctx, raw: unknown) => {
    desktopOnly(ctx)
    return scheduleService().runNow(scheduleId(raw))
  })
  // To-dos (docs/design/todos.md): list is readable on every surface; save / remove / clearDone / linkRun are wired for
  // the desktop surface only for now (to-dos are not desktop-only by design; the CLI has no to-do surface yet), refused
  // with scope_denied before the input is read. TodoService rebuilds every input and checks the project, ids and caps;
  // linkRun checks the run exists and belongs to the item's list and only records the id (nothing starts a run here).
  const todoService = (): NonNullable<HostServices['todos']> => {
    if (!services.todos) throw new Error('To-dos are not available in this host.')
    return services.todos
  }
  const todosDesktop = (ctx: InvokeContext): void => {
    if (ctx.surface !== 'desktop') throw new HostRpcFailure('scope_denied', 'To-dos can be changed in the desktop app only for now.')
  }
  handle(TODOS_IPC.todosList, (_ctx, raw: unknown) => todoService().list(raw))
  handle(TODOS_IPC.todosSave, (ctx, raw: unknown) => {
    todosDesktop(ctx)
    return todoService().save(raw)
  })
  handle(TODOS_IPC.todosRemove, (ctx, raw: unknown) => {
    todosDesktop(ctx)
    todoService().remove(raw)
  })
  handle(TODOS_IPC.todosClearDone, (ctx, raw: unknown) => {
    todosDesktop(ctx)
    return todoService().clearDone(raw)
  })
  handle(TODOS_IPC.todosLinkRun, (ctx, raw: unknown) => {
    todosDesktop(ctx)
    return todoService().linkRun(raw)
  })
  /**
   * A stored project, or the display project of a virtual id (harness, quick = "Chat", skills). Never listed by
   * projects:list. The Chat's display project has no roles and creates no directory.
   */
  const projectOrHarness = (id: string): Project | null =>
    id === HARNESS_PROJECT_ID ? harnessProject()
    : id === QUICK_PROJECT_ID ? quick.displayProject()
    : id === SKILLS_PROJECT_ID ? skillsProject(connections.effectiveSettings(), settings.dataDir, { mock })
    : projects.get(id)
  handle(IPC.projectsList, () => projects.list())
  handle(IPC.projectsGet, (_e, id: string) => projectOrHarness(id))
  // Throws a readable message for a bad path (the form shows it) or a mock project without the mock adapter.
  handle(IPC.projectsCreate, (ctx, rawInput: ProjectCreateInput) => {
    // teamFiles is rebuilt to `{ digest }` (64 hex) and wins over importAgents and templateId; the folder's `.orgai`
    // agents never come through importAgents (projectCreateInput), over the socket either.
    const { input, teamArg } = projectCreateInput(rawInput, teamFiles)
    // Adopting a folder's own team files (its roles, tools, MCP servers, settings) is the desktop window's decision only,
    // like teamFiles:approve (cli-parity 3.4 / 7: a terminal cannot be told apart from one an agent drives). The
    // in-process CLI / TUI and socket clients create the project with the team files pending instead.
    if (teamArg && ctx.surface !== 'desktop') throw new HostRpcFailure('scope_denied', "Adopting a folder's team files is available in the desktop app only; create the project without them and they stay pending.")
    return projects.create(input, settings.get(), {
      mockAvailable: adapterIds.includes('mock'),
      prepare: (p) => connections.prepareNewProject(p),
      // After prepare: imported models map to the connection the project was put on.
      importRoles: (p, sources) => importer.rolesForNewProject(p, sources),
      // Only when importAgents produced no roles; after prepare so the template's models map to the project's connection.
      fromTemplate: (p, templateId) => templates.rolesForNewProject(p, templateId),
      // The team in the folder's .orgai as previewed; a stale digest or a problem rejects with a readable message.
      ...(teamArg && teamFiles ? { teamFiles: { build: (p: Project) => teamFiles.createFromFolder(p, teamArg.digest), adopted: (p: Project) => teamFiles.adopted(p.id) } } : {})
    })
  })
  // Never rejects: the agent scan and the existing-project lookup add fields only when they succeed.
  handle(IPC.projectsCheckPath, (_e, path: string): ProjectPathCheck => {
    const check = checkProjectPath(path)
    return pathCheckWithTeamFiles(check, importer.pathCheckExtras(path, check), teamFiles?.found(path, check))
  })
  // Agent import: read-only scans of the stored project's folder; the renderer supplies choices, never roles.
  handle(IPC.projectsScanAgents, (_e, path: string): AgentImportScan => importer.scan(path))
  // sourcePath / fromProjectId are honoured on the desktop surface only, and a folder only when this window picked it.
  handle(IPC.projectsPreviewImport, (ctx, input: AgentImportInput): AgentImportPreview => importer.preview(input, importAccess(ctx)))
  // The digest of the reviewed preview is required; apply refuses without it or when the folder changed since.
  // The widening check reads the stored project and the save follows it: one step under the write lock (see projects:save).
  handle(IPC.projectsApplyImport, (ctx, input: AgentImportApplyInput): AgentImportApplyResult => projectStep(() => importer.apply(input, importAccess(ctx), widenGuard(ctx))))
  handle(IPC.projectsExportOrg, (_e, projectId: string): OrgExportResult => importer.exportOrg(projectId))
  // The renderer's copy never changes mcpServers or plugins; those go through mcp:* and plugins:*.
  handle(IPC.projectsSave, (ctx, project: Project): Project | Promise<Project> => {
    if (typeof project?.id === 'string' && isVirtualProjectId(project.id)) throw new Error('This assistant project cannot be saved.')
    // Read BEFORE the save: the save ingests team files inside the service, and a live run must not see that as the user's edit.
    // A copy: nothing the save or its ingest does to the stored object may reach the comparison.
    const stored = ctx.surface === 'desktop' && typeof project?.id === 'string' ? projects.get(project.id) : null
    // The terminal's own orgai process shares its data folder with other orgai processes: the stored project can be
    // newer than the copy the user edited, and can change again before the save takes the write lock. There the edit
    // is read against the version the request was made from (ProjectStore.baseOf); unknown = no live change.
    const base = ctx.surface === 'inproc' && typeof projects.baseOf === 'function' ? projects.baseOf(project) : null
    const before = stored ? structuredClone(stored) : base
    // Spend and command settings (daily / monthly caps, test gate, schedules near the plan limit) are widened in the window only.
    // The check and the save are ONE step under the data folder's write lock (re-entrant with the store's own hold; plain
    // calls with one process per data folder): with several orgai sessions on the folder, another one could otherwise
    // lower a cap between the two, and the save would then raise it again from what the check had passed.
    const saved = projectStep(() => {
      if (ctx.surface !== 'desktop' && typeof project?.id === 'string') {
        const current = projects.get(project.id)
        const refused = current ? desktopOnlyProjectChanges(current, project) : []
        if (refused.length) throw new HostRpcFailure('scope_denied', desktopOnlyProjectMessage(refused))
      }
      return projects.saveFromRenderer(project)
    })
    // Sync for any other surface (and when there is nothing to compare against), exactly as before.
    if (!before) return saved
    return liveRunsOf(ctx, runs, saved.id, saved, { kind: 'projectSave', before, request: project }).then(() => saved)
  })
  // Folder config trust: what the folder's own agent config would do (read from disk now). The user's decision
  // (projects:setFolderConfigTrust) is desktop only and is served by ipc.ts alone: no socket handler exists for it.
  handle(IPC.projectsFolderConfig, (_e, id: unknown): FolderConfigReview => {
    const project = projects.get(folderConfigProjectArg(id))
    if (!project) throw new Error('Project not found')
    return folderConfigReview(project)
  })
  // A string id or ProjectRemoveInput. Facts are gathered before anything is deleted (removalFacts).
  handle(IPC.projectsRemove, async (ctx, input: unknown): Promise<ProjectRemoveResult> => {
    const { projectId: id, removeRuns: asked } = projectRemoveArgs(input)
    const stored = projects.get(id)
    if (!stored) throw new Error('Project not found')
    // Removing a project and creating one at the same path would start it with no limits: a project that carries any
    // guarded limit is removed in the OrgAI window only (a project with none removes from every surface, as before).
    if (ctx.surface !== 'desktop') {
      const carried = guardedFieldsOf(stored)
      if (carried.length) throw new HostRpcFailure('scope_denied', removeCarriedMessage(carried))
    }
    const removeRuns = effectiveRemoveRuns(projectKindOf(stored), asked)
    if (!removeRuns) retainRunProject(settings.dataDir, id)
    const facts = removalFacts({ dataDir: settings.dataDir, project: stored, runCount: (pid) => runs.list(pid).length }, id, removeRuns)
    const removed = await runs.removeProject(id, { removeRuns })
    mcp.removeProjectSecrets(id)
    skills.removeProjectFiles(id)
    capabilities.forgetProject(id)
    projects.remove(id)
    removeProjectData(settings.dataDir, id)
    removeSkillEvaluation(settings.dataDir, id)
    removeEvolutionLedger(settings.dataDir, id)
    // The project's to-do list goes with it (a failed write is logged; the orphan list is unreachable without the project).
    try {
      services.todos?.removeScope({ kind: 'project', projectId: id })
    } catch (e) {
      log.warn(`To-dos of project ${id} were not removed: ${(e as Error).message}`)
    }
    return { ...facts, runsRemoved: typeof removed === 'number' ? removed : facts.runsRemoved }
  })
  handle(IPC.projectsRemovePreview, (_e, input: unknown): ProjectRemoveResult => {
    const { projectId: id, removeRuns: asked } = projectRemoveArgs(input)
    const project = projects.get(id)
    if (!project) throw new Error('Project not found')
    return removalFacts({ dataDir: settings.dataDir, project, runCount: (pid) => runs.list(pid).length }, id, effectiveRemoveRuns(projectKindOf(project), asked))
  })

  handle(IPC.draftOrgChart, async (_e, req: DraftRequest) => {
    const project = projects.get(req.projectId)
    if (!project) throw new Error('Project not found')
    // Stopped by the drain's quiesce (HostDispatcher.quiesce), so Quit never waits on the model.
    return draftOrgChart(runs.adapterFor(project), project, req, connections.importModelContext(projectConnection(project)), quiesced)
  })

  handle(IPC.runsStart, async (ctx, raw: unknown) => {
    const input = startRunArgs(raw)
    if (input.voiceConversation && ctx.surface !== 'desktop') throw new HostRpcFailure('bad_request', 'Voice conversation starts in the desktop app.')
    const project = projects.get(input.projectId)
    if (!project) throw new Error('Project not found')
    const o = checkRunOverrides(ctx, project, input.overrides)
    // Per-run root choices are the desktop's alone: any other surface that sends one is refused (fail closed), never ignored.
    const { choice, chosen } = startChoiceOf(input)
    // The desktop and the in-process CLI / TUI with 'configure' may choose them; a socket client may not.
    checkStartChoiceSurface(ctx, chosen)
    // UI overhaul start choices (roles left out, a per-run spending limit) are the desktop window's alone: the socket, the
    // terminal UI and every other client are refused, never ignored (a limit that silently did not apply would look kept).
    const overhaul = [...(input.excludeRoleIds !== undefined ? ['excludeRoleIds'] : []), ...(input.maxBudgetUsd !== undefined ? ['maxBudgetUsd'] : []), ...(input.planning !== undefined ? ['planning'] : [])]
    if (overhaul.length && ctx.surface !== 'desktop') throw new HostRpcFailure('bad_request', `These run options are available in the desktop app only: ${overhaul.join(', ')}.`)
    // Team evolution after the run changes the team: the user's own surfaces only (an agent or another process must never
    // evolve it), and in-process only with 'configure', like org:evolveApply (the pass may apply, roll back or spend a model call).
    if (input.evolve !== undefined && input.evolve !== false) {
      if (ctx.surface !== 'desktop' && ctx.surface !== 'inproc') throw new HostRpcFailure('scope_denied', 'Evolving the team is the user\'s own decision, made in the OrgAI window or the terminal.')
      if (ctx.surface === 'inproc' && !ctx.grantedScopes?.includes('configure')) throw new HostRpcFailure('scope_denied', 'Evolving the team after a run needs the configure scope.')
    }
    const storedSettings = settings.get()
    const projectRunProvider = ctx.surface === 'desktop' ? storedSettings.projectRunProvider : undefined
    // A preview is a precondition only. Never let a request override the stored route.
    if (ctx.surface === 'desktop' && (
      (input.permissionMode != null && (!input.expectedPermissionMode || !input.expectedProjectUpdatedAt)) ||
      (input.expectedPermissionMode !== undefined && input.expectedPermissionMode !== project.permissionMode) ||
      (input.expectedProjectUpdatedAt !== undefined && input.expectedProjectUpdatedAt !== project.updatedAt)
    )) throw new HostRpcFailure('bad_request', 'Project settings changed. Review the permissions and model before starting.')
    if (ctx.surface === 'desktop' && (
      (input.expectedRunProvider ?? undefined) !== projectRunProvider ||
      (!projectRunProvider && input.expectedProjectConnection !== undefined && input.expectedProjectConnection !== projectConnection(project))
    )) {
      throw new HostRpcFailure('bad_request', 'The run provider changed. Check the provider shown and try again.')
    }
    if (projectRunProvider && project.provider.id !== 'mock' && !connections.isUsable(projectRunProvider)) {
      throw new Error(`Connect ${connectionName(projectRunProvider, storedSettings)} in Settings > AI providers, or choose Use project settings for new runs.`)
    }
    return runs.start({
      project,
      prompt: input.prompt,
      ...(input.voiceConversation ? { hiddenContext: VOICE_CONVERSATION } : {}),
      ...(projectRunProvider ? { projectRunProvider } : {}),
      ...(ctx.surface === 'desktop' && input.recommendedModel ? {recommendedModel:true} : {}),
      ...(ctx.surface === 'desktop' && input.useModelApproval ? { useModelApproval: true } : {}),
      ...(ctx.surface === 'desktop' && input.expectedPermissionMode ? {
        approvalBaseline: { permissionMode: input.expectedPermissionMode, updatedAt: input.expectedProjectUpdatedAt }
      } : {}),
      scaffold: input.scaffold,
      images: input.images,
      ...(input.team === 'single' ? { team: 'single' as const } : {}),
      ...(o.overrides ? { overrides: o.overrides, allowWidening: o.allowWidening } : {}),
      ...(chosen.length || overhaul.length
        ? { userChoice: { ...choice, ...(input.excludeRoleIds !== undefined ? { excludeRoleIds: input.excludeRoleIds } : {}), ...(input.maxBudgetUsd !== undefined ? { maxBudgetUsd: input.maxBudgetUsd } : {}), ...(input.planning !== undefined ? { planning: input.planning } : {}) } }
        : {}),
      ...(input.evolve !== undefined && input.evolve !== false ? { evolve: input.evolve, ...(input.evolveWindowRuns !== undefined ? { evolveWindowRuns: input.evolveWindowRuns } : {}) } : {})
    })
  })
  handle(IPC.runsGet, (_e, runId: string) => runs.get(runId))
  // Chat: every field is rebuilt (quickArgs); the folder is validated in main (QuickRunService), never trusted here.
  // Overrides (socket / inproc only) are checked against the quick project the run will see, inside QuickRunService.start.
  handle(IPC.runsStartQuick, (ctx, raw: unknown): Promise<RunSummary> => {
    const input = quickArgs.start(raw)
    // F5 A1: model, effort and permission mode as runs:start takes them (RunManager checks the values before a run exists).
    checkStartChoiceSurface(ctx, startChoiceOf(input).chosen)
    if (ctx.surface === 'desktop') delete input.overrides
    if (!input.overrides) return quick.start(input)
    const overrides = input.overrides
    return quick.start(input, { checkOverrides: (project) => checkRunOverrides(ctx, project, overrides).allowWidening })
  })
  handle(IPC.runsPromoteQuick, (_e, input: unknown): QuickRunPromoteResult => quick.promote(quickArgs.promote(input)))
  // Skill assistant: library scope on the virtual skills project, project scope on a stored project.
  handle(IPC.skillsStartAssist, async (ctx, input: unknown): Promise<RunSummary> => {
    const target = skillAssistArgs(input, (id) => !!projects.get(id))
    // F5 A1: model and effort (a permission mode was refused by skillAssistArgs).
    const { choice, chosen } = startChoiceOf(target.choice)
    checkStartChoiceSurface(ctx, chosen)
    const project = target.library ? skillsProject(connections.effectiveSettings(), settings.dataDir, { mock }) : projects.get(target.projectId)
    if (!project) throw new Error('Project not found')
    return runs.start({ project, kind: 'skill-assist', prompt: skillAssistPrompt(project, target.instruction), ...(chosen.length ? { userChoice: choice } : {}) })
  })

  handle(IPC.setupStart, async (_e, input: SetupStartInput) => {
    const existing = projects.get(input.projectId)
    if (!existing) throw new Error('Project not found')
    const project = await setup.prepare(existing)
    return runs.start({
      project,
      kind: 'setup',
      prompt: setup.displayPrompt(project, input.instruction),
      hiddenContext: setup.hiddenContext(project),
      // Only the literal 'team' is accepted: the Team tab's tray hosts the session (RunSummary.surface).
      ...(input?.surface === 'team' ? { surface: 'team' as const } : {})
    })
  })
  handle(IPC.setupRetro, async (_e, input: { projectId: string; runId: string }) => {
    const existing = projects.get(input.projectId)
    if (!existing) throw new Error('Project not found')
    const record = runs.get(input.runId)
    if (!record || record.summary.projectId !== existing.id) throw new Error('Run not found')
    const project = await setup.prepare(existing)
    const crossRun = await setup.retroEvolveContext(project.id)
    return runs.start({
      project,
      kind: 'setup',
      prompt: setup.retroPrompt(record),
      hiddenContext: `${setup.hiddenContext(project)}\n\n${setup.retroContext(record, project)}${crossRun ? `\n\n${crossRun}` : ''}`
    })
  })
  handle(
    IPC.setupDecide,
    (ctx, input: unknown): DecisionOutcome => {
      const i = proposalDecideArgs(input)
      return runs.decideProposal(i.runId, i.proposalId, i.decision, decisionOpts(ctx, i))
    }
  )
  handle(IPC.runsContinue, async (ctx, raw: unknown) => {
    const input: ContinueRunInput = continueRunArgs(raw)
    const from = runs.summary(input.runId)
    if (!from) throw new Error('Run not found')
    // A quick run continues as the project rebuilt from its own summary (folder, team, edits), never a stored one.
    checkQuickContinue(from, input.text, settings.dataDir)
    const existing = from.quick ? quick.projectFor(from)
      : from.projectId === HARNESS_PROJECT_ID ? harnessProjectFor(from, connections.effectiveSettings(), settings.dataDir, mock)
      : projectOrHarness(from.projectId)
    if (!existing) throw new Error('Project not found')
    // Setup runs re-profile the repo like setup:start so the Architect's hidden context is current.
    const project = from.kind === 'setup' ? await setup.prepare(existing) : existing
    // Headless fields only from socket / inproc clients; overrides are checked against the project the run continues as.
    if (ctx.surface === 'desktop') return runs.continueRun(project, input.runId, input.text, input.images, { desktop: true })
    if (!input.overrides && input.exec === undefined) {
      // A per-run permission mode the user chose in the terminal UI (permissionModeChosen) is carried for an in-process
      // client holding 'configure', exactly as on the desktop: `{ desktop: true }` trusts only that carry. Never
      // allowWidening here: the continued run's stored overrides (an exec's permissionMode, autoContinue, budget) must
      // re-clamp to the project as it is now (an operate-only resume never inherits a configure grant).
      if (ctx.surface === 'inproc' && ctx.grantedScopes?.includes('configure')) return runs.continueRun(project, input.runId, input.text, input.images, { desktop: true })
      return runs.continueRun(project, input.runId, input.text, input.images)
    }
    const o = checkRunOverrides(ctx, project, input.overrides)
    return runs.continueRun(project, input.runId, input.text, input.images, {
      ...(o.overrides ? { overrides: o.overrides } : {}),
      ...(input.exec !== undefined ? { exec: input.exec } : {}),
      allowWidening: !!ctx.grantedScopes?.includes('configure')
    })
  })
  handle(IPC.runsResumeNow, (ctx, runId: string) => (ctx.surface === 'desktop' ? runs.resumeNow(runId, { desktop: true }) : runs.resumeNow(runId)))
  handle(IPC.runsSwitchModel, (_e, raw: unknown) => runs.switchModel(raw as import('@shared/types').SwitchRunModelInput))
  // Desktop only: the registry scope ('configure') only gates the params; this refusal comes first, before any parsing.
  handle(IPC.runsSetPermissionMode, (ctx, raw: unknown) => {
    if (ctx.surface !== 'desktop' && ctx.surface !== 'inproc') throw new HostRpcFailure('scope_denied', "Changing a run's permission mode is available in the desktop app and the terminal UI only.")
    return runs.setPermissionMode(setPermissionModeArgs(raw))
  })
  handle(IPC.runsCancelAutoResume, (_e, runId: string) => runs.cancelAutoResume(runId))
  handle(
    IPC.setupAnswer,
    (ctx, raw: unknown): DecisionOutcome => {
      const input = questionAnswerArgs(raw)
      return runs.answerQuestion(input.runId, input.questionId, input.answer, decisionOpts(ctx, input))
    }
  )
  handle(IPC.runsSend, (ctx, raw: unknown) => {
    const input = runMessageArgs(raw)
    const from = runs.summary(input.runId)
    if (from) checkQuickContinue(from, input.text, settings.dataDir)
    const after = (raw as { voiceAfter?: unknown }).voiceAfter
    if (after !== undefined) {
      if (ctx.surface !== 'desktop' || typeof after !== 'string' || !after || after.length > 512 || input.images?.length) {
        throw new Error('Invalid voice turn.')
      }
      return runs.sendVoice(input.runId, input.text, after)
    }
    return runs.send(input.runId, input.text, input.images)
  })
  handle(IPC.runsInterrupt, (_e, runId: string) => runs.interrupt(runId))
  handle(IPC.runsStop, (_e, runId: string) => runs.stop(runId))
  handle(IPC.runsList, (ctx, projectId: string) => ctx.surface === 'desktop' && services.desktopRunList ? services.desktopRunList(projectId) : runs.list(projectId))
  handle(IPC.runsListLive, (): RunSummary[] => runs.liveRuns())
  handle(IPC.runsPendingCards, (_e, runId: unknown): PendingCards => {
    if (!isValidId(runId)) throw new Error('Invalid run id')
    return runs.pendingCards(runId)
  })
  handle(IPC.runsUsageStats, (_e, query: UsageStatsQuery): UsageStats => {
    const q = query && typeof query === 'object' ? query : ({} as UsageStatsQuery)
    if (!isValidId(q.projectId) || !projectOrHarness(q.projectId)) throw new Error('Project not found')
    return runs.usageStats(q)
  })
  handle(IPC.runsUsageCsv, (_e, query: UsageStatsQuery): string => {
    const q = query && typeof query === 'object' ? query : ({} as UsageStatsQuery)
    const project = isValidId(q.projectId) ? projectOrHarness(q.projectId) : null
    if (!project) throw new Error('Project not found')
    return runs.usageCsv(q, { project: project.name, client: project.client ?? '' })
  })
  /** Project and connection names for the app-wide usage overview (stored projects read as they are now). */
  const usageNames = (): UsageOverviewNames => {
    const view = connections.effectiveSettings()
    return {
      project: (id) => {
        if (isVirtualProjectId(id)) return { name: VIRTUAL_PROJECT_LABELS[id], kind: 'assistant' }
        const p = projects.get(id)
        if (!p) return null
        const kind = projectKindOf(p)
        return kind === 'engagement' && typeof p.client === 'string' && p.client ? { name: p.name, kind, client: p.client } : { name: p.name, kind }
      },
      connection: (id) => (isKnownConnection(view, id) ? connectionName(id, view) : 'Removed proxy')
    }
  }
  handle(IPC.runsUsageOverview, (_e, query?: UsageOverviewQuery): UsageOverview => runs.usageOverview(query, usageNames()))
  handle(IPC.runsUsageOverviewCsv, (_e, query?: UsageOverviewQuery): string => runs.usageOverviewCsv(query, usageNames()))
  registerTemplateEngagementIpc(handle, { projects, templates, dataDir: settings.dataDir, events })
  registerKnowledgeIpc(handle, { projects, dataDir: settings.dataDir, events })
  handle(IPC.windowOpenRun, (_e, input: FocusRunTarget): void => {
    const target = checkRunTarget(input, {
      project: (id) => projectOrHarness(id),
      runProject: (runId) => runs.summary(runId)?.projectId
    })
    if (!desktop) throw new HostRpcFailure('desktop_unavailable', 'Opening a run window needs the OrgAI desktop app.')
    desktop.openRunWindow(target)
  })
  handle(
    IPC.runsDecide,
    (ctx, raw: unknown): DecisionOutcome => {
      const input = permissionDecideArgs(raw)
      return runs.decide(input.runId, input.requestId, input.decision, decisionOpts(ctx, input))
    }
  )
  handle(IPC.mergesDecide, (ctx, raw: unknown): DecisionOutcome => {
    const input = mergeDecideArgs(raw)
    return runs.decideMerge(input.runId, input.reviewId, input.decision, decisionOpts(ctx, input))
  })
  // `orgai decide` lookup (socket only, scope 'read').
  handle(HOST_IPC.runsFindDecision, (_e, id: unknown): DecisionLookup => {
    if (!isValidId(id)) throw new Error('Invalid request id')
    return runs.findDecision(id)
  })

  handle(IPC.maintListWorktrees, (_e, projectId: string) => maintenance.listWorktrees(projectId))
  handle(IPC.maintIntegrate, (_e, input: { projectId: string; branch: string }) => maintenance.integrateWorktree(input.projectId, input.branch))
  handle(IPC.maintDiscard, (_e, input: { projectId: string; branch: string }) => maintenance.discardWorktree(input.projectId, input.branch))
  handle(IPC.maintUninstall, (_e, projectId: string) => maintenance.uninstallRepo(projectId))
  handle(IPC.maintDiff, (_e, input: { projectId: string; branch: string }) => maintenance.diffWorktree(input.projectId, input.branch))

  handle(IPC.authStatus, async (): Promise<AuthStatusResult> => {
    const auth = settings.get().providerAuth
    if (auth.kind === 'apiKey') {
      const envVarSet = !!process.env[auth.envVar]?.trim()
      return {
        loggedIn: envVarSet,
        method: 'API key',
        detail: envVarSet ? `Using ${auth.envVar}` : `${auth.envVar} is not set in OrgAI's environment`,
        mode: 'apiKey',
        envVar: auth.envVar,
        envVarSet
      }
    }
    // Only the AuthStatusResult fields cross IPC.
    const s = await claudeAuthStatus({ dataDir: settings.dataDir, signal: quiesced })
    return { loggedIn: s.loggedIn, method: s.method, detail: s.detail, mode: 'subscription' }
  })

  // settings.set() notifies SettingsStore listeners: index.ts applies the theme and broadcasts settings:changed.
  // defaultConnection is the effective default (connections.effectiveDefault()); the stored value stays main-only.
  const settingsInfo = (): AppSettingsInfo =>
    buildSettingsInfo(withEffectiveDefault(settings.get(), connections.effectiveDefault()), { dataDir: settings.dataDir, appVersion: env.app.getVersion() })
  handle(IPC.settingsGet, () => settingsInfo())
  handle(IPC.settingsSet, (ctx, next: unknown) => {
    const merged = settingsSetArgs(next, settings.get())
    // Start at login, close behaviour, keep awake and the spend warning change how the host lives and what it warns about:
    // the window only. A round trip that leaves them as stored passes.
    if (ctx.surface !== 'desktop') {
      const refused = desktopOnlySettingChanges(settings.get(), merged)
      if (refused.length) throw new HostRpcFailure('scope_denied', desktopOnlySettingMessage(refused))
    }
    settings.set(merged)
    return settingsInfo()
  })
  handle(IPC.appLogPath, () => logPath())
  handle(IPC.appInfo, (): AppInfo => buildAppInfo(env.app, { platform: env.platform, logsDir: env.logsDir(), adapterIds }))
  handle(IPC.permissionsList, (_e, projectId: string) => {
    const project = projects.get(projectId)
    if (!project) throw new Error('Project not found')
    return listRules({ file: projectRulesFile(project, settings.dataDir) })
  })
  handle(IPC.permissionsIgnored, (_e, projectId: string) => {
    const project = projects.get(projectId)
    if (!project) throw new Error('Project not found')
    return listIgnoredRules({ file: projectRulesFile(project, settings.dataDir) })
  })
  handle(IPC.permissionsRemove, (_e, raw: unknown) => {
    const input = permissionRuleArgs(raw)
    const project = projects.get(input.projectId)
    if (!project) throw new Error('Project not found')
    return removeRule({ file: projectRulesFile(project, settings.dataDir) }, input.rule)
  })
  handle(IPC.permissionsAdd, (_e, raw: unknown) => {
    const input = permissionRuleArgs(raw)
    const project = projects.get(input.projectId)
    if (!project) throw new Error('Project not found')
    const rule = input.rule
    const refusal = permissionAddRefusal(rule)
    if (refusal) throw new Error(refusal)
    return addRules({ file: projectRulesFile(project, settings.dataDir) }, [rule])
  })
  handle(
    IPC.permissionsDecideRequest,
    (ctx, raw: unknown): DecisionOutcome => {
      const input = ruleDecideArgs(raw)
      return runs.decideRules(input.runId, input.requestId, input.decision, decisionOpts(ctx, input))
    }
  )

  registerConnectionIpc(handle, projects, connections)
  registerMcpIpc(handle, runs, mcp, projectOrHarness, (id) => projects.get(id), { quick, settings, effectiveSettings: () => connections.effectiveSettings(), mock }, projects, desktop)
  registerSkillIpc(handle, skills, skillEvaluation, runs, (id) => projects.get(id))
  registerCapabilityIpc(handle, capabilities)
  if (teamFiles) registerTeamFilesIpc(handle, teamFiles)
  if (kit) registerKitBundleIpc(handle, kit)
  if (services.evolve) registerEvolveIpc(handle, services.evolve, runs)
  registerSecretsIpc(handle, services.secrets, mcp, state)
  registerOutputsHandlers(handle, { outputs: services.outputs, projects, events, dataDir: settings.dataDir, runs, watcher: services.outputWatcher })

  // ---- Host protocol methods the dispatcher answers (socket only; runs:subscribe / host.subscribe are transport) ----
  handle(HOST_METHODS.hostStatus, () => {
    if (!host) throw new HostRpcFailure('desktop_unavailable', 'This host does not report its status.')
    return host.status()
  })
  handle(HOST_METHODS.hostStop, (ctx, input?: unknown) => {
    if (!host) throw new HostRpcFailure('desktop_unavailable', 'This host cannot be stopped over RPC.')
    const i = input && typeof input === 'object' && !Array.isArray(input) ? (input as { force?: unknown }) : {}
    const stopping = host.stop({ force: i.force === true })
    // Over the socket, answer as soon as the drain has started: the drain ends by closing the socket server (inproc)
    // or quitting the app, so a reply sent only after it would never reach the client (it waits for daemon.json to
    // go instead). A refusal is answered as before; in-process callers still get the answer once the drain is done.
    if (ctx.surface === 'socket' && host.status().state === 'draining') {
      stopping.catch(() => undefined)
      return { stopping: true }
    }
    return stopping
  })
  return table
}

/** knowledge:* handlers: reads for any stored project (empty for code projects), writes for engagements only. */
function registerKnowledgeIpc(handle: Register, { projects, dataDir, events }: { projects: ProjectStore; dataDir: string; events: HostEventBus }): void {
  const stored = (id: string): Project => {
    const p = projects.get(id)
    if (!p) throw new Error('Project not found')
    return p
  }
  const engagement = (id: string): Project => {
    const p = stored(id)
    if (projectKindOf(p) !== 'engagement') throw new Error('Only engagements keep a knowledge graph.')
    return p
  }
  const changed = (projectId: string, ids?: string[]): void => events.emit(IPC.projectsEngagementChanged, { projectId, what: 'knowledge', ...(ids ? { ids } : {}) })
  handle(IPC.knowledgeGet, (_e, id: unknown): KnowledgeGraph => {
    const project = stored(knowledgeArgs.projectId(id))
    return projectKindOf(project) === 'engagement' ? readKnowledge(dataDir, project.id) : emptyKnowledgeGraph()
  })
  handle(IPC.knowledgeSaveNode, (_e, input: unknown): KnowledgeNode => {
    const { projectId, ...rest } = knowledgeArgs.saveNode(input)
    const node = saveNodeForUser(dataDir, engagement(projectId).id, rest)
    changed(projectId, [node.id])
    return node
  })
  handle(IPC.knowledgeRemoveNode, (_e, input: unknown): KnowledgeGraph => {
    const ref = knowledgeArgs.itemRef(input)
    if (!ref.nodeId) throw new Error('Entity not found')
    const project = engagement(ref.projectId)
    const before = readKnowledge(dataDir, project.id)
    const removedEdges = before.edges.filter((e) => e.from === ref.nodeId || e.to === ref.nodeId).map((e) => e.id)
    const graph = removeNode(dataDir, project.id, ref.nodeId)
    changed(project.id, [ref.nodeId, ...removedEdges])
    return graph
  })
  handle(IPC.knowledgeSaveEdge, (_e, input: unknown): KnowledgeEdge => {
    const { projectId, ...rest } = knowledgeArgs.saveEdge(input)
    const { edge } = saveEdge(dataDir, engagement(projectId).id, rest, userSource())
    changed(projectId, [edge.id])
    return edge
  })
  handle(IPC.knowledgeRemoveEdge, (_e, input: unknown): KnowledgeGraph => {
    const ref = knowledgeArgs.itemRef(input)
    if (!ref.edgeId) throw new Error('Relation not found')
    const graph = removeEdge(dataDir, engagement(ref.projectId).id, ref.edgeId)
    changed(ref.projectId, [ref.edgeId])
    return graph
  })
  handle(IPC.knowledgeClear, (_e, id: unknown): KnowledgeGraph => {
    const project = engagement(knowledgeArgs.projectId(id))
    const graph = clearKnowledge(dataDir, project.id)
    changed(project.id)
    return graph
  })
  handle(IPC.knowledgeInferredLinks, (_e, id: unknown): KnowledgeInferredResult => {
    const project = stored(knowledgeArgs.projectId(id))
    return projectKindOf(project) === 'engagement' ? readKnowledgeInferred(dataDir, project.id) : { links: [], appearances: {} }
  })
  handle(IPC.knowledgeDismissLink, (_e, input: unknown): KnowledgeInferredResult => {
    const { projectId, linkId } = knowledgeArgs.dismissLink(input)
    const result = dismissKnowledgeLink(dataDir, engagement(projectId).id, linkId)
    changed(projectId, [linkId])
    return result
  })
}

/**
 * A check that reads the stored project plus the save that follows it, as ONE step under the project store's write lock
 * (ProjectStore.locked: just the call with one process per data folder, or for a store without it, e.g. a test double).
 */
function projectStepOf<R>(projects: ProjectStore, fn: () => R): R {
  return typeof projects.locked === 'function' ? projects.locked(fn) : fn()
}

function registerTemplateEngagementIpc(handle: Register, { projects, templates, dataDir, events }: { projects: ProjectStore; templates: TemplateService; dataDir: string; events: HostEventBus }): void {
  const projectStep = <R,>(fn: () => R): R => projectStepOf(projects, fn)
  const stored = (id: string): Project => {
    const p = projects.get(id)
    if (!p) throw new Error('Project not found')
    return p
  }
  // The window's (and the CLI's) list leads with the two built-in starting teams (read-only); remove answers the same list.
  handle(IPC.templatesList, (): OrgTemplateInfo[] => templates.listWithBuiltIns())
  handle(IPC.templatesSaveFromProject, (_e, input: unknown): OrgTemplateInfo => templates.saveFromProject(templateEngagementArgs.saveTemplate(input)))
  handle(IPC.templatesRemove, (_e, id: unknown): OrgTemplateInfo[] => {
    templates.remove(templateEngagementArgs.templateId(id))
    return templates.listWithBuiltIns()
  })
  // Same as projects:applyImport: the check, the save and the apply count are one step under the write lock.
  handle(IPC.templatesApply, (ctx, input: unknown): AgentImportApplyResult => projectStep(() => templates.apply(templateEngagementArgs.applyTemplate(input), widenGuard(ctx))))

  handle(IPC.projectsEngagementDocument, (_e, id: unknown): EngagementDocumentInfo => {
    const project = stored(templateEngagementArgs.projectId(id))
    return projectKindOf(project) === 'engagement' ? readEngagementDocumentInfo(dataDir, project.id) : { text: '' }
  })
  handle(IPC.projectsUpdateEngagementDocument, (_e, input: unknown): EngagementDocumentInfo => {
    const i = templateEngagementArgs.updateDocument(input)
    const project = stored(i.projectId)
    if (projectKindOf(project) !== 'engagement') throw new Error('Only engagements keep their document in OrgAI.')
    const info = updateEngagementDocument(dataDir, project.id, i.text, i.expectedUpdatedAt)
    events.emit(IPC.projectsEngagementChanged, { projectId: project.id, what: 'document' })
    return info
  })
  handle(IPC.projectsListNotes, (_e, id: unknown): EngagementNote[] => listNotes(dataDir, stored(templateEngagementArgs.projectId(id)).id))
  handle(IPC.projectsGetNote, (_e, input: unknown): EngagementNoteContent => {
    const ref = templateEngagementArgs.noteRef(input)
    const note = readNote(dataDir, stored(ref.projectId).id, ref.noteId)
    if (!note) throw new Error('Note not found')
    return note
  })
  handle(IPC.projectsSaveNote, (_e, input: unknown): EngagementNote => {
    const i = templateEngagementArgs.saveNote(input)
    const note = saveNote(dataDir, stored(i.projectId).id, { noteId: i.noteId, title: i.title, text: i.text, retired: i.retired, expectedUpdatedAt: i.expectedUpdatedAt })
    events.emit(IPC.projectsEngagementChanged, { projectId: i.projectId, what: 'notes', ids: [note.id] })
    return note
  })
  handle(IPC.projectsRemoveNote, (_e, input: unknown): EngagementNote[] => {
    const ref = templateEngagementArgs.noteRef(input)
    const rest = removeNote(dataDir, stored(ref.projectId).id, ref.noteId)
    events.emit(IPC.projectsEngagementChanged, { projectId: ref.projectId, what: 'notes', ids: [ref.noteId] })
    return rest
  })
}

/** Project skills, the skill library, the repo import and evaluation: the services 1:1, ids checked first. */
/**
 * The user's own surface: the desktop window, or the terminal's own orgai process (surface 'inproc': the host runs
 * inside the `orgai` command the user typed and serves that process only). A save from either (projects:save, mcp:*,
 * skills:*) is the user's own action and may reach the project's live runs (the terminal's through
 * RunManagerOptions.liveUserSaves). A socket client is not.
 */
const isUsersOwnSurface = (ctx: InvokeContext): boolean => ctx.surface === 'desktop' || ctx.surface === 'inproc'

/**
 * Live work runs of the project and a change the user saved in the desktop window (RunManager.applyProjectChange).
 * The user's own surfaces only (isUsersOwnSurface); undefined for any other surface, an empty answer or a failure (the
 * save's own result and error are never affected).
 */
async function liveRunsOf(
  ctx: InvokeContext,
  runs: RunManager,
  projectId: string,
  saved: Project,
  change: HostProjectChange
): Promise<LiveRunChange[] | undefined> {
  if (!isUsersOwnSurface(ctx)) return undefined
  try {
    const live = await runs.applyProjectChange(projectId, saved, change, { source: 'user' })
    return Array.isArray(live) && live.length ? live : undefined
  } catch (e) {
    log.warn(`Live run change for project ${projectId} failed: ${(e as Error).message}`)
    return undefined
  }
}

const clampName = (name: string): string => (name.length > 80 ? `${name.slice(0, 79)}…` : name)
/** What the input set beyond the item list (hostChange.ts HostItemChange): definition fields and grants. */
type ItemScope = Pick<HostItemChange, 'fields' | 'grants'>
const mcpChange = (before: Project, ids: string[], names: string[], scope: ItemScope = {}): HostProjectChange => ({
  kind: 'mcp',
  ids,
  names,
  label: `the MCP server ${clampName(names[0] ?? ids[0] ?? '')}`,
  before,
  ...scope
})
const skillChange = (before: Project, ids: string[], names: string[], scope: ItemScope = {}): HostProjectChange => ({
  kind: 'skills',
  ids,
  names,
  label: `the skill ${clampName(names[0] ?? ids[0] ?? '')}`,
  before,
  ...scope
})
const uniq = (list: string[]): string[] => [...new Set(list.filter((s) => typeof s === 'string' && s))]
/** What a save handler did in its one locked step: the service's result and, when a live run may take it, the change. */
interface SavedStep<R> {
  result: R
  change?: HostProjectChange
}
/**
 * The read of the project before a save and the save itself as ONE step under the data folder's write lock
 * (lockedForProcess: re-entrant with the service's own hold; plain `fn()` with one process per data folder). Several
 * orgai processes share a data folder, and without it another one could save between the read and the save, so its
 * change would look like this save's. The live part (withLive) runs after the lock is released.
 */
const oneStep = <R>(fn: () => SavedStep<R>): SavedStep<R> => lockedForProcess(fn)
/**
 * The stored project BEFORE a save from the user's own surface (call it inside oneStep), as a copy (projects:save does the
 * same): the save and its team-file ingest change the store's object, and live runs take only what this save changed
 * against it (review M1). Null for any other surface.
 */
const beforeSave = (ctx: InvokeContext, getProject: (id: string) => Project | null, projectId: unknown): Project | null => {
  if (!isUsersOwnSurface(ctx) || typeof projectId !== 'string') return null
  const p = getProject(projectId)
  return p ? structuredClone(p) : null
}
/** Skill roleIds given in the input: the complete set of roles holding the skill afterwards (SkillService.setGrants). */
const skillGrants = (item: string, roleIds: unknown): ItemScope =>
  Array.isArray(roleIds) ? { grants: [{ item, roleIds: roleIds.filter((r): r is string => typeof r === 'string') }] } : {}

function registerSkillIpc(
  handle: Register,
  skills: SkillServiceApi,
  evaluation: SkillEvaluationApi,
  runs: RunManager,
  getProject: (id: string) => Project | null
): void {
  type ProjectSkill = { projectId: string; skillId: string }
  const projectSkill = (input: unknown): ProjectSkill => {
    const i = obj<ProjectSkill>(input)
    projectIdArg(i.projectId)
    if (!isValidId(i.skillId)) throw new Error('Skill not found')
    return { projectId: i.projectId, skillId: i.skillId }
  }
  const withProject = <T extends { projectId: string }>(input: unknown): T => {
    const i = obj<T>(input)
    projectIdArg(i.projectId)
    return i
  }
  const libraryArg = (input: unknown): { libraryId: string } => {
    const i = obj<{ libraryId: string }>(input)
    if (!isValidId(i.libraryId)) throw new Error('Library skill not found')
    return { libraryId: i.libraryId }
  }
  handle(IPC.skillsList, (_e, projectId: unknown): SkillInfo[] => skills.list(projectIdArg(projectId)))
  handle(IPC.skillsRead, (_e, input: unknown): SkillContent => skills.read(projectSkill(input)))
  /** Attach liveRuns (the user's own surfaces only, non-empty only) to a skills mutation result. */
  const withLive = (ctx: InvokeContext, result: SkillMutationResult, projectId: string, change: HostProjectChange): SkillMutationResult | Promise<SkillMutationResult> => {
    if (!isUsersOwnSurface(ctx)) return result
    return liveRunsOf(ctx, runs, projectId, result.project, change).then((live) => (live ? { ...result, liveRuns: live } : result))
  }
  const skillName = (p: Project | null | undefined, id: string): string | undefined => p?.skills?.find((s) => s.id === id)?.name
  handle(IPC.skillsCreate, (ctx, input: unknown): SkillMutationResult | Promise<SkillMutationResult> => {
    const i = withProject<SkillCreateInput>(input)
    const step = oneStep((): SavedStep<SkillMutationResult> => {
      const before = beforeSave(ctx, getProject, i.projectId)
      const result = skills.create(i)
      if (!before) return { result }
      // Review L1: the skill this call created (its name, new since before), never another new item of the same save.
      const had = new Set((before.skills ?? []).map((s) => s.id))
      const name = typeof i.draft?.name === 'string' ? i.draft.name.trim() : ''
      const made = result.project.skills?.find((s) => !had.has(s.id) && s.name === name)
      if (!made) return { result }
      return { result, change: skillChange(before, [made.id], [made.name], skillGrants(made.id, i.roleIds)) }
    })
    return step.change ? withLive(ctx, step.result, i.projectId, step.change) : step.result
  })
  handle(IPC.skillsUpdate, (ctx, input: unknown): SkillMutationResult | Promise<SkillMutationResult> => {
    const i = withProject<SkillUpdateInput>(input)
    const args = { ...i, ...projectSkill(i) }
    const step = oneStep((): SavedStep<SkillMutationResult> => {
      const before = beforeSave(ctx, getProject, i.projectId)
      const result = skills.update(args)
      if (!before) return { result }
      const names = uniq([skillName(before, args.skillId) ?? '', skillName(result.project, args.skillId) ?? ''])
      // A draft rewrites the skill (any field the save changed); otherwise only `enabled`, when given.
      const fields = i.draft !== undefined ? undefined : i.enabled !== undefined ? ['enabled'] : []
      return { result, change: skillChange(before, [args.skillId], names, { ...(fields ? { fields } : {}), ...skillGrants(args.skillId, i.roleIds) }) }
    })
    return step.change ? withLive(ctx, step.result, i.projectId, step.change) : step.result
  })
  handle(IPC.skillsRemove, (ctx, input: unknown): SkillMutationResult | Promise<SkillMutationResult> => {
    const i = projectSkill(input)
    const step = oneStep((): SavedStep<SkillMutationResult> => {
      const before = beforeSave(ctx, getProject, i.projectId)
      const result = skills.remove(i)
      if (!before) return { result }
      return { result, change: skillChange(before, [i.skillId], uniq([skillName(before, i.skillId) ?? i.skillId]), { fields: [] }) }
    })
    return step.change ? withLive(ctx, step.result, i.projectId, step.change) : step.result
  })
  handle(IPC.skillsLinkLibrary, (ctx, input: unknown): SkillMutationResult | Promise<SkillMutationResult> => {
    const i = withProject<SkillLinkLibraryInput>(input)
    const args = { ...i, ...libraryArg(i) }
    const step = oneStep((): SavedStep<SkillMutationResult> => {
      const before = beforeSave(ctx, getProject, i.projectId)
      const result = skills.linkLibrary(args)
      if (!before) return { result }
      // Review L1: the link this call made (its library id, new since before).
      const had = new Set((before.skills ?? []).map((s) => s.id))
      const linked = result.project.skills?.find((s) => s.libraryId === args.libraryId && !had.has(s.id))
      if (!linked) return { result }
      return { result, change: skillChange(before, uniq([args.libraryId, linked.id]), [linked.name], skillGrants(linked.id, i.roleIds)) }
    })
    return step.change ? withLive(ctx, step.result, i.projectId, step.change) : step.result
  })
  handle(IPC.skillsPromote, (_e, input: unknown): SkillMutationResult => skills.promote(projectSkill(input)))
  // Import: read-only scans of the stored project's folder; the renderer supplies choices and the preview digest.
  handle(IPC.skillsPreviewImport, (_e, input: unknown): SkillImportPreview => skills.previewImport(withProject<SkillImportInput>(input)))
  handle(IPC.skillsApplyImport, (_e, input: unknown): SkillImportApplyResult => skills.applyImport(withProject<SkillImportApplyInput>(input)))
  handle(IPC.skillsUndoImport, (_e, input: unknown): SkillMutationResult => {
    const i = withProject<{ projectId: string; undoId: string }>(input)
    if (!isValidId(i.undoId)) throw new Error('Nothing to undo')
    return skills.undoImport({ projectId: i.projectId, undoId: i.undoId })
  })
  handle(IPC.skillsEvaluate, (_e, projectId: unknown): Promise<SkillEvaluationReport> => evaluation.evaluate(projectIdArg(projectId)))
  handle(IPC.skillsLastEvaluation, (_e, projectId: unknown): SkillEvaluationReport | null => evaluation.last(projectIdArg(projectId)))
  handle(IPC.skillsApplySuggestion, (_e, input: unknown): SkillMutationResult => {
    const i = withProject<SkillApplySuggestionInput>(input)
    if (!isValidId(i.suggestionId)) throw new Error('Suggestion not found')
    return applySuggestion(skills, evaluation, i)
  })
  handle(IPC.skillLibraryList, (): SkillLibraryInfo[] => skills.libraryList())
  handle(IPC.skillLibraryRead, (_e, input: unknown): SkillContent => skills.libraryRead(libraryArg(input)))
  handle(IPC.skillLibraryCreate, (_e, draft: unknown): SkillLibraryInfo[] => skills.libraryCreate(obj<SkillDraft>(draft)))
  // Socket only (cli-spec 3.6): the bytes come with the call; bundleArgs rebuilds the input, readBundle checks content.
  handle(HOST_IPC.skillLibraryAddFromBundle, (_e, input: unknown): SkillLibraryInfo[] => skills.libraryAddFromBundle(bundleArgs(input)))
  handle(IPC.skillLibraryUpdate, (_e, input: unknown): SkillLibraryInfo[] => {
    const i = obj<{ libraryId: string; draft: SkillDraft }>(input)
    return skills.libraryUpdate({ ...libraryArg(i), draft: obj<SkillDraft>(i.draft) })
  })
  handle(IPC.skillLibraryRemove, (_e, input: unknown): SkillLibraryInfo[] => skills.libraryRemove(libraryArg(input)))
}

/** The Team assistant: CapabilityServiceApi 1:1, inputs rebuilt by capabilityArgs, the harness project refused. */
function registerCapabilityIpc(handle: Register, capabilities: CapabilityServiceApi): void {
  handle(IPC.capabilitiesDiscover, (_e, input: unknown): Promise<CapabilityDiscovery> => capabilities.discover(capabilityArgs.discover(input)))
  handle(IPC.capabilitiesRecommend, (_e, input: unknown): Promise<TeamRecommendations> => capabilities.recommend(capabilityArgs.recommend(input)))
  handle(IPC.capabilitiesCancel, (_e, input: unknown): void => {
    const i = obj<{ requestId?: unknown }>(input)
    if (isValidId(i.requestId)) capabilities.cancel(i.requestId)
  })
  handle(IPC.capabilitiesApply, (_e, input: unknown): Promise<CapabilityApplyResult> => capabilities.apply(capabilityArgs.apply(input)))
  handle(IPC.capabilitiesUndo, (_e, input: unknown): CapabilityUndoResult => capabilities.undo(capabilityArgs.undo(input)))
  handle(IPC.capabilitiesReview, (_e, input: unknown): Promise<TeamReview> => capabilities.review(capabilityArgs.review(input)))
  handle(IPC.capabilitiesLastReview, (_e, projectId: unknown): TeamReview | null => capabilities.lastReview(projectIdArg(projectId)))
  handle(IPC.capabilitiesDismiss, (_e, input: unknown): TeamReview => capabilities.dismiss(capabilityArgs.dismiss(input)))
  handle(IPC.capabilitiesRestore, (_e, input: unknown): TeamReview => capabilities.restore(capabilityArgs.restore(input)))
}

/** Connections, model catalog and remaps: ConnectionService 1:1. */
function registerConnectionIpc(handle: Register, projects: ProjectStore, connections: ConnectionService): void {
  handle(IPC.connectionsSetDefault, (_e, raw: unknown): Promise<ConnectionInfo[]> => {
    if (raw !== null) connectionIdArg(raw)
    return connections.setDefault(raw as ConnectionId | null)
  })
  handle(IPC.connectionsList, (): Promise<ConnectionInfo[]> => connections.list())
  handle(IPC.connectionsUpdate, (_e, connection: unknown): Promise<ConnectionInfo> =>
    connections.update(connectionUpdateArgs(connection), { requireExpectedRoute: true }))
  handle(IPC.connectionsSetSecret, (_e, input: unknown): Promise<ConnectionInfo> => connections.setSecret(connectionSecretArgs(input)))
  handle(IPC.connectionsCreateProxy, (_e, input: unknown): Promise<ConnectionInfo> => connections.createProxy(proxyCreateArgs(input)))
  handle(IPC.connectionsRemoveProxy, (_e, id: unknown): Promise<ProxyRemoveResult> => connections.removeProxy(proxyIdArg(id)))
  handle(IPC.connectionsTest, (_e, id: unknown): Promise<ConnectionStatus> => connections.test(connectionIdArg(id)))
  handle(IPC.connectionsConnect, (_e, id: unknown): Promise<ConnectionInfo> => connections.connect(connectionIdArg(id)))
  handle(IPC.connectionsLogin, (_e, id: 'openai', method?: ConnectionLoginMethod): Promise<ConnectionLoginStart> =>
    connections.login(id, method === 'deviceCode' ? 'deviceCode' : 'browser')
  )
  handle(IPC.connectionsCancelLogin, (_e, loginId: string): Promise<void> => connections.cancelLogin(loginId))
  handle(IPC.connectionsLogout, (_e, id: unknown): Promise<ConnectionInfo> => connections.logout(connectionIdArg(id)))
  handle(IPC.modelsList, (_e, query?: unknown): ProviderModel[] => connections.models(modelsQueryArg(query)))
  handle(IPC.modelsRefresh, (_e, query?: unknown): Promise<ProviderModel[]> => connections.refresh(modelsQueryArg(query)))
  handle(IPC.modelsPrices, (_e, query?: ModelPricesQuery): ModelPriceInfo[] => {
    const connection = query && typeof query === 'object' ? query.connection : undefined
    if (connection !== undefined) connectionIdArg(connection)
    return connections.prices(connection ? { connection } : undefined)
  })
  handle(IPC.projectsRemapModels, (_e, input: RemapModelsInput): RemapModelsOutput => {
    if (!projects.get(input.projectId)) throw new Error('Project not found')
    return connections.remapModels(input)
  })
  handle(IPC.projectsPreviewRemap, (_e, input: RemapModelsInput): RemapResult => connections.previewRemap(input))
}

/** MCP servers, plugins, registry search and install approvals: McpService 1:1, installs and the assistant via RunManager. */
function registerMcpIpc(
  handle: Register,
  runs: RunManager,
  mcp: McpService,
  projectOrHarness: (id: string) => Project | null,
  getProject: (id: string) => Project | null,
  assist: { quick: QuickRunService; settings: SettingsStore; effectiveSettings: () => AppSettings; mock: boolean },
  /** ProjectStore's rename bookkeeping (renamedSlugGrants); optional so fakes without it keep working. */
  projects?: Partial<Pick<ProjectStore, 'renamedAwaySlugs' | 'forgetRenamedServer'>>,
  /** The desktop shell's hooks; deviceSignIn sends a device sign-in's code to the calling window. */
  desktop?: Pick<DesktopHooks, 'deviceSignIn' | 'watchDeviceSignIn'>
): void {
  handle(IPC.mcpList, (_e, projectId: string): McpServerInfo[] => mcp.list(projectId))
  /** Attach liveRuns (the user's own surfaces only, non-empty only) to an MCP mutation result. */
  const withLive = (ctx: InvokeContext, result: McpMutationResult, projectId: string, change: HostProjectChange): McpMutationResult | Promise<McpMutationResult> => {
    if (!isUsersOwnSurface(ctx)) return result
    return liveRunsOf(ctx, runs, projectId, result.project, change).then((live) => (live ? { ...result, liveRuns: live } : result))
  }
  const serverName = (p: Project | null | undefined, id: string): string | undefined => p?.mcpServers?.find((s) => s.id === id)?.name
  handle(IPC.mcpUpsert, (ctx, input: McpUpsertInput): McpMutationResult | Promise<McpMutationResult> => {
    const step = oneStep((): SavedStep<McpMutationResult> => {
      const before = beforeSave(ctx, getProject, input?.projectId)
      // Third review: a renamed role's old slug that main moved to an id grant (ProjectStore renamedSlugGrants) and no role
      // holds now is not written back by a stale whole-spec copy; any other slug is kept as sent. The user acted on this
      // server, so main stops carrying its id grant into later renderer saves.
      if (typeof input?.projectId === 'string' && input.spec && typeof input.spec.id === 'string') {
        const away = projects?.renamedAwaySlugs?.(input.projectId)
        if (away?.size && Array.isArray(input.spec.roles) && input.spec.roles.some((s) => away.has(s))) input = { ...input, spec: { ...input.spec, roles: input.spec.roles.filter((s) => !away.has(s)) } }
        projects?.forgetRenamedServer?.(input.projectId, input.spec.id)
      }
      // The terminal's own host: the server as mcp:list answers it now, read before the save under the same lock
      // (hostChange.ts terminalUpsertField).
      const shown = before && ctx.surface === 'inproc' ? mcp.list(input.projectId).find((s) => s.spec.id === input.spec?.id)?.spec : undefined
      const result = mcp.upsert(input)
      if (!before) return { result }
      if (ctx.surface === 'inproc') {
        const field = terminalUpsertField(input.spec as unknown as Record<string, unknown>, shown as unknown as Record<string, unknown> | undefined)
        return field ? { result, change: mcpChange(before, [input.spec.id], [input.spec.name], { fields: [field] }) } : { result }
      }
      // The spec replaces the stored one: the fields it sets and the ones it leaves out (cleared). Grants are not named:
      // the run's grants to the server stay (review M1).
      const stored = before.mcpServers?.find((s) => s.id === input.spec.id)
      // Review L4: for a server linked to a library entry, library-sourced keys the input did not change against the
      // entry are not the user's edit (the saved copy is refreshed from the library; the raw `before` is not).
      const entry = stored?.libraryId ? mcp.libraryEntries().find((e) => e.id === stored.libraryId) : undefined
      const fields = upsertFieldsOf((input.spec ?? {}) as unknown as Record<string, unknown>, stored as unknown as Record<string, unknown> | undefined, entry as unknown as Record<string, unknown> | undefined)
      return { result, change: mcpChange(before, [input.spec.id], [input.spec.name], { fields }) }
    })
    return step.change ? withLive(ctx, step.result, input.projectId, step.change) : step.result
  })
  handle(IPC.mcpRemove, (ctx, input: { projectId: string; serverId: string }): McpMutationResult | Promise<McpMutationResult> => {
    const step = oneStep((): SavedStep<McpMutationResult> => {
      const before = beforeSave(ctx, getProject, input?.projectId)
      if (typeof input?.projectId === 'string' && typeof input.serverId === 'string') projects?.forgetRenamedServer?.(input.projectId, input.serverId)
      const result = mcp.remove(input)
      if (!before) return { result }
      return { result, change: mcpChange(before, [input.serverId], [serverName(before, input.serverId) ?? input.serverId], { fields: [] }) }
    })
    return step.change ? withLive(ctx, step.result, input.projectId, step.change) : step.result
  })
  handle(IPC.mcpSetSecret, (_e, input: unknown): McpMutationResult => mcp.setSecret(mcpSecretArgs(input)))
  handle(IPC.mcpTest, (_e, input: { projectId: string; serverId: string }): Promise<McpTestResult> => mcp.test(input))
  handle(IPC.mcpRegistrySearch, (_e, input: McpRegistrySearchInput): Promise<McpRegistrySearchResult> => mcp.registrySearch(input))
  handle(IPC.mcpAnswerInstall, (ctx, raw: unknown): DecisionOutcome => {
    const input = installAnswerArgs(raw)
    return runs.answerMcpInstall(input.runId, input.requestId, input.decision, decisionOpts(ctx, input))
  })
  // scope 'library' runs the assistant on the virtual harness project; RunManager and the harness tools treat a run
  // whose projectId is HARNESS_PROJECT_ID as library scope.
  // allowBuild (library scope only, literal true): the session works in its own scratch dir under <data>/quick, with
  // permission mode 'default' (harnessProject), and the run records it as buildWorkspace.
  handle(IPC.mcpStartAssist, async (ctx, input: McpAssistInput): Promise<RunSummary> => {
    const { library, projectId, instruction, allowBuild, choice: asked } = mcpAssistArgs(input)
    // F5 A1: model and effort (a permission mode was refused by mcpAssistArgs), checked before a scratch dir exists.
    const { choice, chosen } = startChoiceOf(asked)
    checkStartChoiceSurface(ctx, chosen)
    const userChoice = chosen.length ? { userChoice: choice } : {}
    if (!library && isVirtualProjectId(projectId)) throw new Error('Project not found')
    if (allowBuild) {
      const workspace = createScratchDir(assist.settings.dataDir)
      try {
        const project = buildHarnessProject(assist.effectiveSettings(), assist.settings.dataDir, { mock: assist.mock, allowBuild: true, workspace })
        return await runs.start({ project, kind: 'mcp-assist', prompt: assistPrompt(project, instruction), buildWorkspace: workspace, ...userChoice })
      } catch (e) {
        assist.quick.removeScratch(workspace)
        throw e
      }
    }
    const project = projectOrHarness(projectId)
    if (!project) throw new Error('Project not found')
    return runs.start({ project, kind: 'mcp-assist', prompt: assistPrompt(project, instruction), ...userChoice })
  })
  handle(IPC.mcpLinkLibrary, (ctx, input: McpLinkLibraryInput): McpMutationResult | Promise<McpMutationResult> => {
    const step = oneStep((): SavedStep<McpMutationResult> => {
      const before = beforeSave(ctx, getProject, input?.projectId)
      const result = mcp.linkLibrary(input)
      if (!before) return { result }
      // Review L1: the link this call made (its library id, new since before).
      const had = new Set((before.mcpServers ?? []).map((s) => s.id))
      const linked = result.project.mcpServers?.find((s) => s.libraryId === input.libraryId && !had.has(s.id))
      if (!linked) return { result }
      return { result, change: mcpChange(before, uniq([linked.id, input.libraryId]), [linked.name]) }
    })
    return step.change ? withLive(ctx, step.result, input.projectId, step.change) : step.result
  })
  handle(IPC.mcpPromote, (_e, input: { projectId: string; serverId: string }): McpMutationResult => mcp.promote(input))
  // Resolves when the browser flow ends (or fails, as state 'error'); client id and secret are write-only.
  // A device sign-in's code goes only to the surface that called: the calling window (mcp:deviceSignIn, desktop hook),
  // or a terminal call with announceUrl (the socket server routes that announcement to the calling socket alone). Any
  // other caller gets no code: McpService refuses the device sign-in ('surfaceRefused').
  handle(IPC.mcpAuthorize, (ctx, input: McpAuthorizeInput): Promise<McpAuthStatus> => {
    if (ctx.surface === 'desktop') {
      const senderId = ctx.senderId
      const send = desktop?.deviceSignIn
      const watch = desktop?.watchDeviceSignIn
      return mcp.authorize(
        input,
        send && typeof senderId === 'number'
          ? { onDeviceCode: (u) => send(senderId, u), ...(watch ? { watchSink: (cancel: () => void) => watch(senderId, cancel) } : {}) }
          : {}
      )
    }
    return mcp.authorize(input, { announceDevice: true })
  })
  handle(IPC.mcpCancelAuthorize, (_e, target: McpAuthTarget): void => mcp.cancelAuthorize(target))
  handle(IPC.mcpRevokeAuth, (_e, target: McpAuthTarget): McpAuthStatus => mcp.revokeAuth(target))
  handle(IPC.mcpLibraryList, (): McpLibraryInfo[] => mcp.libraryList())
  handle(IPC.mcpLibraryUpsert, (_e, entry: McpLibraryEntry): McpLibraryInfo[] => mcp.libraryUpsert(entry))
  handle(IPC.mcpLibraryRemove, (_e, input: { libraryId: string }): McpLibraryInfo[] => mcp.libraryRemove(input))
  handle(IPC.mcpLibrarySetSecret, (_e, input: unknown): McpLibraryInfo[] => mcp.librarySetSecret(mcpLibrarySecretArgs(input)))
  handle(IPC.mcpLibraryTest, (_e, input: { libraryId: string }): Promise<McpTestResult> => mcp.libraryTest(input))
  // Connectors: the renderer names a preset (and a variant); main builds the entry from src/shared/connectors.ts.
  handle(IPC.connectorsList, (): ConnectorInfo[] => mcp.connectorsList())
  handle(IPC.connectorsAdd, (_e, input: unknown): McpLibraryInfo => mcp.connectorsAdd(connectorArgs.add(input)))
  handle(IPC.connectorsSetToken, (_e, input: unknown): McpLibraryInfo => mcp.connectorsSetToken(connectorArgs.setToken(input)))
  handle(IPC.pluginsUpsert, (_e, input: PluginUpsertInput): Project => mcp.upsertPlugin(input))
  handle(IPC.pluginsRemove, (_e, input: { projectId: string; pluginId: string }): Project => mcp.removePlugin(input))

  // ---- MCP per-project secrets and custom connector presets ----
  handle(MCP_SCOPE_IPC.mcpCopyFromLibrary, (_e, input: unknown) => mcp.copyFromLibrary(mcpCopyArgs(input)))
  handle(MCP_SCOPE_IPC.mcpSetProjectOverrides, (ctx, input: unknown): McpMutationResult | Promise<McpMutationResult> => {
    const args = mcpOverridesArgs(input)
    const step = oneStep((): SavedStep<McpMutationResult> => {
      const before = beforeSave(ctx, getProject, args.projectId)
      const result = mcp.setProjectOverrides(args)
      if (!before) return { result }
      // Only the override maps the input gave (review M1): a stored launch change of the same server stays out.
      const fields = [...(args.env !== undefined ? ['envOverrides'] : []), ...(args.headers !== undefined ? ['headerOverrides'] : [])]
      return { result, change: mcpChange(before, [args.serverId], [serverName(result.project, args.serverId) ?? args.serverId], { fields }) }
    })
    return step.change ? withLive(ctx, step.result, args.projectId, step.change) : step.result
  })
  handle(MCP_SCOPE_IPC.connectorPresetsList, () => mcp.connectorPresetsList())
  // The service validates the whole definition (validateUserPreset); the handler passes the raw structured-clone input.
  handle(MCP_SCOPE_IPC.connectorPresetsUpsert, (_e, input: unknown) => mcp.connectorPresetsUpsert(input))
  handle(MCP_SCOPE_IPC.connectorPresetsRemove, (_e, input: unknown) => mcp.connectorPresetsRemove(presetRemoveArgs(input)))
}


/**
 * secrets:* (Wave 7, cli-standalone.md 5.6, 5.7) over the host's SecretStore: inputs rebuilt by secretsArgs.ts, never a
 * secret value either way. secrets:reset is refused while an MCP sign-in, a token refresh or a predicate-prepared secret
 * write (invokeRpc) is in flight (the store itself refuses while one of its own writes is, and takes its write queue for
 * the move).
 */
function registerSecretsIpc(
  handle: Register,
  secrets: SecretStoreApi | undefined,
  mcp: Partial<Pick<McpService, 'activeAuthorizationCount' | 'refreshingCount'>>,
  state: DispatcherState
): void {
  const store = (): SecretStoreApi => {
    if (!secrets) throw new HostRpcFailure('bad_request', 'This OrgAI host has no secret store.')
    return secrets
  }
  handle(SECRETS_IPC.secretsStatus, (_e, input?: unknown): Promise<SecretsStatusResult> => store().statusReport(secretsStatusArgs(input)))
  handle(SECRETS_IPC.secretsInit, (_e, input?: unknown): Promise<SecretsInitResult> => store().initVault(secretsInitArgs(input)))
  handle(SECRETS_IPC.secretsReset, (_e, input: unknown): Promise<SecretsResetResult> => {
    const i = secretsResetArgs(input)
    const s = store()
    // 5.6 Reset: refused while an OAuth flow, a token refresh or a secret write is in flight (a call whose storesSecret
    // predicate prepared the vault and whose handler has not settled yet); the store refuses while its own writes are.
    if ((mcp.activeAuthorizationCount?.() ?? 0) > 0 || (mcp.refreshingCount?.() ?? 0) > 0 || state.secretWritesInFlight() > 0) {
      throw new Error(VAULT_MESSAGES.resetBusy)
    }
    return s.resetVault(i)
  })
  handle(SECRETS_IPC.secretsUndelete, (_e, input: unknown): SecretsUndeleteResult => store().undelete(secretsUndeleteArgs(input)))
  handle(SECRETS_IPC.secretsConfirmDelete, (_e, input: unknown): SecretsConfirmDeleteResult => store().confirmDeletes(secretsConfirmDeleteArgs(input)))
}

/**
 * kit:*Bundle (socket only, cli-spec 3.6): the kit's bytes travel with the call as base64, so no main-process file
 * dialog is involved; the inputs are rebuilt by kit/service.ts. The dialog-backed kit channels stay in ipc.ts.
 */
/**
 * Team files (src/main/teamFiles/service.ts), the reads and the first-call write. The review decisions (approve, reject,
 * undo, enable, commit) are desktop only and live in ipc.ts. No service = the channels are not served.
 */
function registerTeamFilesIpc(handle: Register, svc: TeamFilesService): void {
  handle(TEAM_FILES_IPC.teamFilesStatus, async (_e, input: unknown): Promise<TeamFilesStatus> => svc.statusWithGit(teamFilesArgs(input).projectId))
  // With undo open, what Undo would bring back (read-only; the terminal's /approvals and `team files status` show it).
  handle(TEAM_FILES_IPC.teamFilesListAttention, async (): Promise<TeamFilesStatus[]> =>
    Promise.all(
      svc.listAttention().map((s) => {
        const back = s.undo ? svc.undoChanges(s.projectId) : []
        return svc.withGit(back.length ? { ...s, undoChanges: back } : s)
      })
    )
  )
}

/**
 * Team evolution (src/main/evolve/service.ts). Analyze and history are reads; apply, rollback and the post-run pass
 * change the team, so (like the team files decisions) a socket client is refused whatever scopes it holds.
 * `org:evolveAfterRun` returns the memoised pass RunManager started when a run begun with `evolve` ended (undefined when
 * the run was not started with evolve or no pass ran: a stopped run, a run still live).
 */
function registerEvolveIpc(handle: Register, svc: EvolveService, runs: RunManager): void {
  handle(EVOLVE_IPC.orgEvolveAnalyze, async (ctx, input: unknown): Promise<EvolveAnalyzeResult> => {
    const args = evolveAnalyzeArgs(input)
    // A hybrid analysis spends a model call: only the user's own surfaces holding 'configure' (the desktop window has every
    // scope) may ask for it. A read-only or socket client is refused, never silently downgraded.
    if (args.strategy === 'hybrid') {
      const own = ctx.surface === 'desktop' || (ctx.surface === 'inproc' && !!ctx.grantedScopes?.includes('configure'))
      if (!own) throw new HostRpcFailure('scope_denied', 'A hybrid analysis spends a model call: it needs the configure scope from the terminal or the OrgAI window.')
    }
    return svc.analyze(args)
  })
  handle(EVOLVE_IPC.orgEvolveHistory, async (_e, input: unknown): Promise<EvolutionHistory> => svc.history(evolveHistoryArgs(input).projectId))
  handle(EVOLVE_IPC.orgEvolveApply, async (ctx, input: unknown): Promise<EvolveApplyResult> => {
    refuseSocketDecision(ctx, 'Evolving the team')
    return svc.apply(evolveAnalyzeArgs(input, true))
  })
  handle(EVOLVE_IPC.orgEvolveRollback, async (ctx, input: unknown): Promise<EvolveRollbackResult> => {
    refuseSocketDecision(ctx, 'Rolling back a team evolution')
    return svc.rollback(evolveRollbackArgs(input))
  })
  handle(EVOLVE_AFTER_RUN_CHANNEL, async (ctx, input: unknown): Promise<EvolvePostRunResult | null> => {
    refuseSocketDecision(ctx, 'Evolving the team')
    const { runId } = evolveAfterRunArgs(input)
    return (await runs.awaitEvolvePass(runId)) ?? null
  })
}

function registerKitBundleIpc(handle: Register, kit: KitService): void {
  handle(HOST_IPC.kitExportBundle, (_e, input: unknown): KitBundleExportResult => kit.exportBundle(exportBundleArgs(input)))
  handle(HOST_IPC.kitPreviewBundle, (_e, input: unknown): KitImportPreview => kit.previewBundle(previewBundleArgs(input)))
  handle(HOST_IPC.kitApplyBundle, (_e, input: unknown): Promise<KitApplyResult> => kit.applyBundle(applyBundleArgs(input)))
}
