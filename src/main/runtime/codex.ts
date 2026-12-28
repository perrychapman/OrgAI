import { ordinal } from '@shared/view/compactionText'
import { showHidden } from '@shared/view/hiddenChars'
import type { AgentInstance, AgentMessage, Effort, ImageAttachment, McpServerSpec, PermissionMode, Role, RunEvent, TranscriptBlock, WorktreeInfo } from '@shared/types'
import { canNarrowPermissionMode } from './runOverrides'
import { EDIT_DOCUMENT_TOOL, KNOWLEDGE_RECALL_TOOL, OUTPUT_TOOLS, READ_DOCUMENT_TOOL, SKILL_HARNESS_TOOLS, isBuiltinConnectionId, isModelTier } from '@shared/types'
import { connectorById } from '@shared/connectors'
import { effectiveSubagentLimits, effortOptionsFor, isolateWritersOn, isValidMcpServerName, mcpServersForRole, newId, projectKindOf, settingTier, staffingGoalOf } from '@shared/defaults'
import { validModelId } from '../connections/codexAccount'
import { PermissionModeRefusal } from './permissionModeRefusal'
import { StopUnconfirmed } from './recoveryPolicy'
import { PeerDeliveryHeld, ROOT_AGENT_ID, isSetupLikeRun, type BridgeSpawnResult,type BridgedRole, type CompletionInput, type PeerMessage, type RunConnection, type RuntimeAdapter, type RuntimeContext, type RuntimeSession, type RootTurnEnd, type SessionSettlement, type ExecActivityReason } from './types'
import { CodexAppServer, CodexRpcError, codexExitMessage, codexStartLockKey, maskKeyLike, redactSecrets, withCodexStartLock, type CodexAppServerOptions } from './codexAppServer'
import { catalogStartFailure, nativeAgentsCatalogConfig, rejectNativeCatalog, type NativeCatalogInput, type NativeCatalogResult } from './codexNativeCatalog'
import { safeMcpRedirectError } from './codexMcp'
import { startCodexToolGateway, upstreamErrorEventNotifier } from './codexToolGateway'
import { gatewayBudgetOptions } from './proxyBudget'
import { gatewayFailureLogger, type ClaudeToolGateway } from './claudeToolGateway'
import {
  METHOD,
  SERVER_REQUEST,
  buildLaunchConfig,
  codexToolName,
  harnessToolName,
  lockNativeSkills,
  matchesBashRule,
  mcpScopeConfig,
  mcpToolPrefix,
  type McpApprovalMode,
  matchesMcpToolRule,
  parseMcpToolApproval,
  parseCommandApproval,
  isSandboxRetryApproval,
  commandApprovalNeedsPerson,
  parseFileApproval,
  parsePermissionsApproval,
  parseThreadResult,
  parseToolCall,
  parseTurnId,
  parseUserInputQuestions,
  fullPolicyOverride,
  parseWorkspaceWriteTemp,
  policyFor,
  policyOverride,
  TEMP_EXCLUDED,
  toolResponse,
  untilFromRateLimits,
  userInput,
  type DynamicToolSpec,
  type FolderTrustConfig,
  type LaunchConfig,
  type PolicyChoice,
  type WorkspaceWriteTemp
} from './codexProtocol'
import { countUsage, setModelTokens } from './runUsage'
import { CodexEventMapper, NETWORK_TOOLS, ThrottledPartial, fileChangeTargets, fileChanges, imageViewMedia, type CodexUpdate } from './codexEvents'
import { costFromPrice, openAiMix, priceFor } from './pricing'
import {
  CodexAgentNetwork,
  bridgedReceipt,
  callNetworkTool,
  childFirstMessage,
  codexToolNotes,
  NATIVE_RULE_NOTE,
  createAgentWorktree,
  canonicalNetworkTool,
  codexToolsFor,
  networkToolNames,
  reportMessage,
  type NetworkHost,
  type SpawnedReport,
  type SpawnRequest
} from './codexAgents'
import { SETUP_TOOLS_INSTRUCTIONS, bridgedResultText, datum, harnessToolsFor, isBlockingHarnessTool, type ConfigChange, type ConfigChangeResult, type HarnessTool, type HarnessToolHooks, type McpAttachResult } from './harnessTools'
import { ContinuationDriver, PROVIDER_RECOVERY_ACTIVITY, agentSlots, rootRoleNames, stepActivity } from './continuation'
import { HOST_CHANGE_LEAD, HOST_NOTICE_LIST_CAP, hostChangeNotice } from './hostConfigNotice'
import { obligationsFor } from './delegation'
import { buildRolePrompt, peerMessageText, canWrite, composeFirstMessage, isArchitectureFile } from './prompts'
import { VOICE_CONVERSATION } from './voiceDelivery'
import { staffingProfileDep, withRootStaffingBrief } from '../store/staffingProfile'
import { firstMessageHiddenContext, spawnKnowledge, userMessageKnowledge, withSpawnKnowledge, withUserMessageKnowledge } from './knowledgeDelivery'
import { PROVIDER_FAILED_ACTIVITY, describeTool, isAuthFailure } from './activity'
import { WorktreeIntegrator } from './integration'
import { orphanedAgentCopy } from './worktreeGuard'
import { StaffingBook, staffingOutcome, type StaffingOutcome } from './staffingBook'
import { decideWithStrongerGate, recordStaffing } from './staffing'
import type { SpecialistLaunch, SpecialistReservation } from './sessionLoopApi'
import { buildContextPack, contextPackRefusal, contextPackResultLine, contextPackRoots, isolatedPackSummary, withContextPack, type ContextPack, type ProtectedDeepCache } from './contextPack'
import { waitingNote, waitingNoteExcluded } from './waitingNote'
import { allowRuleStrings, applyAllowScope, chooseSuggestions, listRules, suggestionLabels } from './permissionRules'
import { isGrantableDirectory } from './allowedDirectories'
import { unrevokedDirs } from './claudeLiveFolders'
import { isFreeCdTarget, matchOptionsFor, mcpServerOfRule, type MatchOptions } from './ruleMatch'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isGitRepo } from './worktrees'
import { canonicalDeep, isInsideEither, isNetworkPath, isTrustRestrictedRun, isWorkspaceConfigPath } from '../quick/scratch'
import { lstatSync } from 'node:fs'
import { quickEditCard, quickEditFree } from './quickEditCard'
import { hasDotSegment } from '../quick/sessionEdits'
import { commandReferenceTouch, referenceCommandMessage, referenceFolderMessage, referenceFolderOf, referenceRefusalEntry } from './referenceDirectories'

/**
 * sandbox_workspace_write.writable_roots for a run: the allowed folders only, never on a trust-restricted run, and
 * never a reference folder: an allowed folder that is, is inside or contains a reference folder is left out (writes
 * inside writable roots need no approval, so the reference gate in onFileApproval would never see them).
 */
export function codexWritableRoots(ctx: Pick<RuntimeContext, 'allowedDirectories' | 'referenceDirectories' | 'run'>): string[] {
  if (isTrustRestrictedRun(ctx.run)) return []
  const allowed = (ctx.allowedDirectories?.() ?? []).filter((d) => typeof d === 'string' && d.length > 0)
  const refs = (ctx.referenceDirectories?.() ?? []).filter((r) => typeof r === 'string' && r.length > 0)
  if (!refs.length) return allowed
  return allowed.filter((d) => !referenceFolderOf(d, refs) && !refs.some((r) => referenceFolderOf(r, [d])))
}

/** Most parent folders folderTrustPaths climbs looking for a `.git` entry. */
const REPO_ROOT_CLIMB_MAX = 40

/** The nearest ancestor of `start` (itself included) holding a `.git` entry, by lstat only; undefined for a network path or none. */
function nearestGitRoot(start: string): string | undefined {
  if (!start || isNetworkPath(start)) return undefined
  let dir = start
  for (let i = 0; i < REPO_ROOT_CLIMB_MAX; i++) {
    try {
      lstatSync(join(dir, '.git'))
      return dir
    } catch {
      // not here
    }
    const up = dirname(dir)
    if (up === dir) return undefined
    dir = up
  }
  return undefined
}

/**
 * The folders Codex's project-layer lookup may use for this run: the project path, its real (canonicalDeep) spelling
 * when different, and for 'untrusted' also the nearest ancestor holding a `.git` entry (Codex also looks the repo root up).
 * An empty project path gives none. Never touches the file system for a network path.
 */
export function folderTrustPaths(projectPath: string, level: 'untrusted' | 'trusted'): string[] {
  if (!projectPath) return []
  const out = new Set<string>([projectPath])
  let real = projectPath
  try {
    real = canonicalDeep(projectPath)
  } catch {
    // keep the lexical spelling only
  }
  out.add(real)
  if (level === 'untrusted') {
    const root = nearestGitRoot(projectPath)
    if (root) out.add(root)
    const realRoot = real !== projectPath ? nearestGitRoot(real) : undefined
    if (realRoot) out.add(realRoot)
  }
  return [...out]
}

/**
 * Codex project trust to pin for a run (see folderTrustEntry for how the config form was checked). 'untrusted' for a
 * trust-restricted run, an engagement, or when ctx.folderConfigLoads() is false; 'trusted' only when the project's
 * stored trust is 'trusted' and ctx.folderConfigLoads() is true (the user accepted it; Codex then writes nothing to the
 * shared CODEX_HOME); otherwise undefined (no gate: today's behaviour). A run with no folder path (setup-like
 * assistants on virtual projects) pins nothing. Read when a launch config is built, never per tool call.
 */
export function codexFolderTrust(ctx: Pick<RuntimeContext, 'run' | 'project' | 'folderConfigLoads'>): FolderTrustConfig | undefined {
  const loads = ctx.folderConfigLoads?.()
  const level: 'untrusted' | 'trusted' | undefined =
    isTrustRestrictedRun(ctx.run) || projectKindOf(ctx.project) === 'engagement' || loads === false
      ? 'untrusted'
      : ctx.project.folderConfigTrust?.state === 'trusted' && loads === true
        ? 'trusted'
        : undefined
  if (!level) return undefined
  const paths = folderTrustPaths(ctx.project.path, level)
  return paths.length ? { level, paths } : undefined
}

/** Launch options for the trust pin: the entry itself, and no AGENTS.md whenever the level is 'untrusted'. */
function trustLaunchOpts(ctx: RuntimeContext): { folderTrust?: FolderTrustConfig; noProjectDocs: boolean } {
  const folderTrust = codexFolderTrust(ctx)
  return { ...(folderTrust ? { folderTrust } : {}), noProjectDocs: isTrustRestrictedRun(ctx.run) || folderTrust?.level === 'untrusted' }
}

const PROTECTED_SEGMENTS =new Set(['.git', '.codex', '.agents', '.claude'])
/** True when a path has a .git, .codex, .agents or .claude segment (case-insensitive, either separator). */
export function hasProtectedSegment(p: string): boolean {
  return p.split(/[\\/]+/).some((seg) => PROTECTED_SEGMENTS.has(seg.toLowerCase()))
}

import { tmpdir } from 'node:os'
import { scrubControlEnv } from './childEnv'
import { SELF_CONTROL_PATHS_UNAVAILABLE_LOG, SELF_CONTROL_REFUSAL_TEXT, checkSelfControlDenial, cliReadsAllowedForRun, readControlProtectedPaths, selfControlLogLine } from './selfControlGate'
import type { ResolvedMcpServer } from './types'
import { agentBriefOf } from './spawnCaps'

/** Codex error infos (`codexErrorInfo`) a new try can fix: the connection, the response stream, the server's side. */
export const CODEX_TRANSIENT_ERROR_INFOS: ReadonlySet<string> = new Set([
  'httpConnectionFailed',
  'responseStreamConnectionFailed',
  'responseStreamDisconnected',
  'internalServerError',
  'serverOverloaded',
  'responseTooManyFailedAttempts'
])

/**
 * Provider recovery on Codex (review follow-up 1): whether a failed root turn is one a new try can fix. Transient only
 * with no error info at all (no cause named) or one of CODEX_TRANSIENT_ERROR_INFOS; every other info is lasting
 * (spend limits, bioPolicy, contextWindowExceeded, badRequest, unauthorized, sandboxError, and any name added later).
 * Auth failures and usage limits are decided before this. Pure; reads only the info name, never the provider's text.
 */
export function codexFailureTransient(error: { info?: string } | undefined): boolean {
  const info = error?.info
  if (!info) return true
  return CODEX_TRANSIENT_ERROR_INFOS.has(info)
}

/** Root turn ends with a restart pending but blocked by other turns before the run says so in a warning. */
export const CODEX_RESTART_WAIT_WARN_TURNS = 3

/**
 * MCP servers without OrgAI's control variables in their env (cli-spec 3.4(3)): plain values go into the `-c
 * mcp_servers.<name>.env` config, which the app-server env scrub never sees.
 */
function withoutControlEnv(servers: ResolvedMcpServer[]): ResolvedMcpServer[] {
  return servers.map((s) => ({ ...s, env: scrubControlEnv(s.env ?? {}) }))
}

/**
 * The Codex adapter: drives `codex app-server` (JSON-RPC over stdio, codexAppServer.ts) and maps its threads,
 * turns and items onto the same RunEvents the Claude adapter produces. Event mapping lives in codexEvents.ts,
 * protocol shapes in codexProtocol.ts, harness-side subagents in codexAgents.ts. Shared behaviour (harness
 * tools, role prompts, activity strings, worktree integration, continuation, permission rules) comes from the
 * provider-neutral modules, never from here.
 *
 * Shape of a run
 *   one app-server process per run, env = connection.env (CODEX_HOME = OrgAI's own Codex home) over process.env
 *   root thread    thread/start { developerInstructions = role prompt, dynamicTools, cwd, approvalPolicy, sandbox }
 *   subagents      Codex has no spawn the harness can govern, so the dynamic tool spawn_report starts another thread
 *                  per report (own prompt, model, worktree); its final message goes to the parent as a harness message
 *   approvals      item/*\/requestApproval server requests -> ctx.requestPermission (or saved rules / the mode's policy)
 *   harness tools  dynamicTools on thread/start, answered through the item/tool/call server request
 * Nothing here spends tokens until a turn starts; see scripts/smoke-codex.mjs for what a real turn verifies.
 */

/** The slice of CodexAppServer the adapter uses; tests inject a fake. */
export interface CodexServerLike {
  start(clientVersion?: string): Promise<unknown>
  request<T = unknown>(method: string, params?: unknown, timeoutMs?: number): Promise<T>
  notify(method: string, params?: unknown): void
  onNotification(handler: (method: string, params: unknown) => void): () => void
  onServerRequest(handler: (method: string, params: unknown) => Promise<unknown>): void
  onExit(handler: (code: number | null, error?: Error) => void): () => void
  close(): void
  readonly exited: Promise<void>
  /** The app-server's last stderr lines, secrets redacted, for exit errors. Optional for test fakes. */
  stderrTail?(): string
}

export interface CodexAdapterOptions {
  /** Create the app-server client (tests inject a fake). Default: a real CodexAppServer. */
  createServer?: (options: CodexAppServerOptions) => CodexServerLike
  /** Version string sent in `initialize`. */
  clientVersion?: string
  /**
   * How complete() reaches the models. complete() has no RuntimeContext, so the lead wires this to the
   * connection service (same RunConnection RunManager builds: CODEX_HOME env, API key). Missing = the process
   * environment, which means the user's own CODEX_HOME: wire it in production.
   */
  completionConnection?: () => RunConnection | undefined | Promise<RunConnection | undefined>
  /** Turn-request timeout for complete(), ms. Default 180 s. */
  completionTimeoutMs?: number
  /**
   * The model catalog override that switches Codex's built-in multi-agent tools off (codexNativeCatalog.ts), run by the
   * app-server start once the binary is known. Tests inject it; default nativeAgentsCatalogConfig.
   */
  nativeCatalog?: (input: NativeCatalogInput) => Promise<NativeCatalogResult>
  /**
   * The Codex home OrgAI assigns its connections (codexHomeDir(dataDir), as the connection service builds it). The catalog
   * override is written only when the run's CODEX_HOME resolves to it; missing = no override.
   */
  codexHome?: string
}

/** CodexAppServerOptions.prepareConfig for the catalog override: never throws, reports the result. */
function catalogPreparer(options: CodexAdapterOptions, models: () => string[], onResult: (r: NativeCatalogResult) => void): NonNullable<CodexAppServerOptions['prepareConfig']> {
  return async (input) => {
    let r: NativeCatalogResult
    try {
      r = await (options.nativeCatalog ?? nativeAgentsCatalogConfig)({ ...input, models: models(), ...(options.codexHome ? { expectedHome: options.codexHome } : {}) })
    } catch (e) {
      r = { status: 'failed', config: [], reason: String((e as Error)?.message ?? e).slice(0, 120), ms: 0 }
    }
    try {
      onResult(r)
    } catch {
      // reporting never blocks the launch
    }
    return r.config
  }
}

/**
 * Start an app-server under its Codex home's start lock (codexAppServer.ts withCodexStartLock): held from before the
 * version check and the catalog step until initialize settles, the server closes, `signal` aborts or the cap passes.
 */
function lockedStart(server: CodexServerLike, env: Record<string, string | undefined> | undefined, clientVersion: string | undefined, signal?: AbortSignal): Promise<unknown> {
  return withCodexStartLock(codexStartLockKey(env), () => server.start(clientVersion), { released: server.exited, ...(signal ? { signal } : {}) })
}

/** A failed start's text for catalogStartFailure: the error message and the app-server's (redacted) stderr tail. */
function startFailureText(e: unknown, server: CodexServerLike): string {
  let tail = ''
  try {
    tail = server.stderrTail?.() ?? ''
  } catch {
    // a fake without a tail
  }
  return `${String((e as Error)?.message ?? e)}\n${tail}`
}

/** The first line of a start error for a run warning, shortened. */
function startFailureReason(e: unknown): string {
  const message = String((e as Error)?.message ?? e)
  if (safeMcpRedirectError(message)) return 'Codex blocked an MCP HTTP redirect to a different origin'
  return message.split('\n')[0]!.slice(0, 200)
}

/**
 * The tier the root runs on now, the ceiling of an 'inherit' report: its chart tier, or after a model switch
 * (`override`, switchModel) the tier that model names or the connection maps it to. Undefined = unknown, so an
 * 'inherit' report runs as configured rather than on a stale ceiling. Pure.
 */
export function codexRootTier(root: Pick<Role, 'model' | 'tier'>, override: string | undefined, tierModels: Partial<Record<string, string>> | undefined): ReturnType<typeof settingTier> {
  const model = override?.trim()
  if (!model) return (isModelTier(root.tier) ? root.tier : undefined) ?? settingTier(root.model)
  const named = settingTier(model)
  if (named) return named
  for (const [tier, id] of Object.entries(tierModels ?? {})) if (isModelTier(tier) && id?.trim() === model) return tier
  return undefined
}

const ORGAI_SERVICE = 'orgai'
const CLAUDE_ALIASES = new Set(['fable', 'opus', 'sonnet', 'haiku'])
/** How long a restart waits for the old process to exit. */
const EXIT_WAIT_MS = 3000

/**
 * A concrete model id for Codex. Bare legacy aliases require an exact match in the active Codex proxy catalog.
 */
export function codexModelFor(model: string | undefined, connection?: RunConnection): string | undefined {
  const m = typeof model === 'string' ? model.trim() : undefined
  if (!validModelId(m) || m === 'inherit' || isModelTier(m.toLowerCase())) return undefined
  const proxy = connection?.adapter === 'codex' && !isBuiltinConnectionId(connection.connection) &&
    connection.codexAuth === 'apiKey' && !!connection.apiKey && !!connection.openaiBaseUrl?.trim()
  if (CLAUDE_ALIASES.has(m.toLowerCase())) return proxy && connection.models?.includes(m) ? m : undefined
  return m
}

/** Same strings in any order. */
function sameList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const set = new Set(b)
  return a.every((x) => set.has(x))
}

function userBlock(text: string, images?: ImageAttachment[]): TranscriptBlock {
  return images?.length ? { kind: 'user', text, images } : { kind: 'user', text }
}

function describePermission(toolName: string, input: unknown): string {
  return describeTool(toolName, input)
}

interface ReportFirstTurn {
  authorize(): void
  accepted: boolean
  onAccepted?: () => void
  acceptanceWaiter?: () => void
}

function acceptReportFirstTurn(firstTurn: ReportFirstTurn | undefined): void {
  if (!firstTurn || firstTurn.accepted) return
  firstTurn.accepted = true
  firstTurn.acceptanceWaiter?.()
  firstTurn.onAccepted?.()
}

type NativeSpawnRequest = SpawnRequest & { specialist?: SpecialistReservation }

interface StoppingTurn {
  awaitingEnd?: boolean
  interruptInFlight?: boolean
  tellParent: boolean
  acknowledged: boolean
  onStopped?: (id: string) => void
}

interface RetiredReportThread {
  server: CodexServerLike
  unsubscribed: boolean
  interrupts: Set<string>
}

class ReportStopPending extends Error {
  constructor(readonly settled: Promise<void>) {
    super('A report Stop request is pending.')
  }
}

interface ThreadInfo {
  startUnconfirmed?: boolean
  agentId: string
  policy: PolicyChoice
  /** The app-server that acknowledged loading this thread. */
  server: CodexServerLike
  /** Present for an acknowledged isolated thread, even when it has no tools. */
  isolatedTools?: readonly string[]
  /** Tracks the first turn/start through the RPC and timeout reconciliation. */
  firstTurn?: ReportFirstTurn
}

const ISOLATED_POLICY: PolicyChoice = { approvalPolicy: 'never', sandbox: 'read-only', autoAcceptEdits: false, denyApprovals: true }

function confirmsIsolatedThread(value: unknown): boolean {
  const result = value as {
    isolatedDynamicTools?: unknown
    thread?: { ephemeral?: unknown; path?: unknown }
    approvalPolicy?: unknown
    sandbox?: { type?: unknown; networkAccess?: unknown }
    instructionSources?: unknown
  } | null
  return result?.isolatedDynamicTools === true && result.thread?.ephemeral === true && result.thread.path === null &&
    result.approvalPolicy === ISOLATED_POLICY.approvalPolicy &&
    result.sandbox?.type === 'readOnly' && result.sandbox.networkAccess === false &&
    Array.isArray(result.instructionSources) && result.instructionSources.length === 0
}

/** Turns in which one agent may use Codex's built-in multi-agent tools before it fails (the third one fails it). */
const NATIVE_STRIKE_LIMIT = 3
const NATIVE_FAIL_ACTIVITY = 'Used native multi-agent tools'
/** The activity of a report the user stopped one by one (stopAgent), as in the Claude adapter. */
const STOPPED_ACTIVITY = 'Stopped by you'
const INTERRUPTED_ACTIVITY = 'Interrupted'
const NATIVE_AGENTS_NOTICE =
  `Harness: Codex's built-in multi-agent tools are not available in OrgAI and their agents do not count. Delegate with spawn_report (role exactly as listed); the harness records only those reports. ${NATIVE_RULE_NOTE}`

/** sendToRoot's rejection when the root thread does not exist yet (already logged). */
const ROOT_DROPPED = new Error('the root thread does not exist yet')
const SEND_INTERRUPTED = new Error('Codex delivery was interrupted before it could continue.')
const SEND_ENDED = new Error('The Codex session has ended.')

type ParkedSend = { dispatch: (threadId: string) => void; cancel: (held: boolean) => void; restartPriority?: boolean }
type HeldDelivery = { parentId: string; text: string; onDelivered?: () => void }
type ThreadSendOptions = {
  verifyEvidence?: () => Promise<boolean>
  agentMessage?: boolean
  firstTurn?: ReportFirstTurn
  beforeRestart?: boolean
  kind?: 'user' | 'peer'
  hostNotes?: boolean
  onHeld?: () => void
  checkDelivery?: () => void
  restartPriority?: boolean
}
/**
 * policyPending sentinel: a turn/start that carried a policy override was rejected (or timed out on OrgAI's side), so
 * Codex may or may not hold that policy. The thread's next turn/start sends all three policy fields (review M1).
 */
const POLICY_UNKNOWN = 'unknown' as const

class CodexSession implements RuntimeSession {
  readonly finished: Promise<void>
  /** configChanged handles ConfigChange.roles (RuntimeSession.liveRoster): see configChanged. */
  readonly liveRoster = true
  private server!: CodexServerLike
  private unsubscribers: (() => void)[] = []
  /** The Codex version warning (ORGAI_CODEX_PATH outside the tested range) was shown for this session. */
  private versionWarned = false
  private metadataWarned = false
  private toolGateway?: Promise<ClaudeToolGateway>
  private gatewaySecrets: string[] = []
  /** Env and header values of the MCP servers this session launched with (redact): they may echo in an error. */
  private mcpSecretValues = new Set<string>()
  private agents = new Map<string, AgentInstance>()
  private threads = new Map<string, ThreadInfo>()
  private agentThread = new Map<string, string>()
  /** threadId -> id of the turn running now. */
  private activeTurn = new Map<string, string>()
  private completedTurns = new Set<string>()
  /** Per-thread FIFO of turn/start and turn/steer requests, so a message never races a turn boundary. */
  private queues = new Map<string, Promise<unknown>>()
  /** Unsent messages parked at an idle restart boundary, in FIFO order after retirement handbacks. */
  private restartSends = new Map<string, ParkedSend[]>()
  private interruptGeneration = 0
  private mapper: CodexEventMapper
  private partial: ThrottledPartial
  private net: CodexAgentNetwork
  private integrator: WorktreeIntegrator
  private continuation: ContinuationDriver
  private root: Role
  /** Run staffing: binds each spawn_report to its plan step and resolves what it may run on (never above the role's ceiling). */
  private staffing: StaffingBook
  /** threadId -> the effort every message to that thread carries (only reports whose staffing overrides the chart). */
  private threadEffort = new Map<string, string>()
  /** agentId -> the model a staffed report's thread runs on, kept for thread/resume after an MCP restart. */
  private staffedModel = new Map<string, string>()
  private setupLike: boolean
  private isolation: boolean
  /**
   * The run's orgai read allowance (selfControlGate.ts cliReadsAllowedForRun), read once when the session starts (it
   * reads the folder's config files): the self-control gate and every thread's instructions use this one value. A
   * continuation or resume is a new session, so it is read again then; a mid-session trust change applies from the next
   * session (the gate and the prompts keep agreeing until then).
   */
  private cliReads: boolean
  private harness: HarnessTool[] = []
  private harnessByCodexName = new Map<string, HarnessTool>()
  private rootThreadId = ''
  private rootModelOverride?: string
  /** A single early server-error recovery per delegated turn, after the client's own retry. */
  private readonly reportRecovery = new Map<string, {
    turnId: string; failedModel?: string; retried?: boolean; blocked?: boolean; switched?: string
  }>()
  private readonly restoreReportModel = new Set<string>()
  /**
   * A live effort change (setEffort): every later root turn/start carries it (TurnStartParams.effort holds "for this turn
   * and subsequent turns"). Root thread only: report threads keep threadEffort / their role's effort (staffing).
   */
  private rootEffortOverride?: Effort
  /** App-server usage totals are cumulative for the thread, including turns on earlier models. */
  private threadTokenTotals = new Map<string, { input: number; output: number; cacheRead: number }>()
  /** Thread id -> the context window Codex measures it against (thread/tokenUsage/updated modelContextWindow). */
  private contextWindows = new Map<string, number>()
  /** Agent id -> compactions of its thread in this session (log wording only; RunManager keeps the run's count). */
  private compactionCounts = new Map<string, number>()
  /** Consecutive `error` notifications with willRetry the app-server sent without output since (0 = not retrying). */
  private providerRetryAttempt = 0
  /** Messages the user sent before the root thread existed. */
  private earlySends: ParkedSend[] = []
  /** Rules granted with "allow for this run". */
  private sessionRules: string[] = []
  /** A session (or project) grant of a setMode acceptEdits suggestion: edits inside free folders need no card. */
  private sessionAcceptEdits = false
  /** The mode last applied live (setPermissionMode); undefined = the start-time mode from ctx.project. */
  private liveMode?: PermissionMode
  /**
   * Threads whose Codex-side policy still differs from ThreadInfo.policy after a live mode switch: thread id -> the
   * policy Codex holds. Their next turn/start carries the difference (policyOverride), then the entry goes.
   * POLICY_UNKNOWN: an override's turn/start failed, so the next one carries the full policy (fullPolicyOverride).
   */
  private policyPending = new Map<string, PolicyChoice | typeof POLICY_UNKNOWN>()
  /** Thread id -> the mode its ThreadInfo.policy was derived from by a live switch (what a turn/start override sends). */
  private policyMode = new Map<string, PermissionMode>()
  /** sandbox_workspace_write.writable_roots of the current app-server's launch config (a turn/start override never adds one). */
  private launchWritableRoots: string[] = []
  /** The effective config's workspace-write temp-folder switches (config/read right after each app-server's initialize, for turn/start overrides). */
  private workspaceTemp?: Promise<WorkspaceWriteTemp>
  /** Thread id -> every permission mode that may hold on Codex's side for it (a live switch compares these). */
  private threadModes = new Map<string, PermissionMode[]>()
  /** The reference-folder policy downgrade warning was logged (once per run). */
  private warnedReferencePolicy = false
  /**
   * Folders granted through an addDirectories suggestion for this session (also free for `cd` and edits while the user
   * has not removed them from the allowed folders since: matchOpts filters them through ctx.revokedDirectories at every
   * check). Never read directly for a free check.
   */
  private sessionDirs: string[] = []
  private limited = false
  private ending = false
  /** Bridged reports started through spawn_report and still working: harness agent id -> who they report to. */
  /** Epoch ms the newest bridged report finished (bridged reports are not in `agents`); bookkeeping for the continuation wait. */
  private lastBridgedEndedAt?: number
  private bridgedLive = new Map<string, { handle: string; roleSlug: string; connectionName: string; parentId: string }>()
  private ended = false
  private launch: LaunchConfig = { config: [], env: {}, summary: [], skipped: [] }
  /** The model catalog override is in effect for the current app-server: Codex offers no built-in multi-agent tools. */
  private nativeAgentsOff = false
  /** The catalog override's failure was logged (once per run). */
  private nativeCatalogWarned = false
  /** Codex did not start with the catalog override: no override for the rest of this session. */
  private nativeCatalogRejected = false
  /** A start with the catalog override failed and was recovered: its one warning was logged (once per session). */
  private nativeCatalogStartWarned = false
  /** The catalog file an app-server was launched with (set by its prepareConfig, before the spawn). */
  private catalogOf = new WeakMap<CodexServerLike, string>()
  /** The app-server whose first start (with the override) is in flight: its exit is retried, not a run failure. */
  private retryableStart?: CodexServerLike
  /** Report handbacks and notices deferred until the user's next message. */
  private heldDeliveries: HeldDelivery[] = []
  /**
   * Notices about a change the user made in OrgAI (hostConfigChanged) that arrived while the orchestrator was idle: they
   * never start a turn and come with the next message to the orchestrator (the user's, or a harness message).
   */
  private hostNotes: string[] = []
  /** Where the changes the next restart applies came from: this run's tools, the user's change in OrgAI, or both. */
  private restartOrigin = { host: false, tool: false }
  /** Root turn ends in a row with a restart pending while other turns kept it from starting. */
  private restartWaits = 0
  private mcpRestartPending = false
  /** Launched MCP server names and their preset display names, if any. These are callable until the next restart. */
  private launchedMcp = new Map<string, string | undefined>()
  /** The servers the running app-server launched (enabled, not skipped): the base of each thread's MCP scope. */
  private launchedServers: ResolvedMcpServer[] = []
  /** Codex refused a thread's MCP scope once: every later thread of this run starts without it. */
  private mcpScopeRejected = false
  /** Roles whose MCP scope was already logged this run (one line each, not one per thread or resume). */
  private mcpScopeLogged = new Set<string>()
  /**
   * The waiting notice that told the orchestrator removed servers stay reachable until the restart (stillReachable); the
   * restart's own notice replaces it, so it is taken back if still unsent then.
   */
  private reachableNotes: { names: string[]; text: string }[] = []
  /**
   * An approved org chart (configChanged roles) left the root thread's developer instructions behind the live roster:
   * the next restart at idle resumes the root with instructions rebuilt from ctx.roles, then messages the orchestrator.
   */
  private rosterRestartPending = false
  /** Role ids added or changed by roster changes still waiting for that restart (named in the harness message). */
  private pendingRosterRoles: string[] = []
  /** threadId -> the developer instructions Codex last received for it (thread/start or thread/resume). */
  private sentInstructions = new Map<string, string>()
  /** The root thread's network and harness tool names at thread start (Codex cannot change a thread's dynamic tools). */
  private rootToolNames?: string[]
  /** agentId -> its role as it was when its thread started (spawnChildNow), for pinning after an org change. */
  private startRoles = new Map<string, Role>()
  /**
   * Agents whose role an org change rewrote or removed while their thread existed: they keep their start-time definition
   * (the role snapshot and the instructions they were given) through any later restart. New threads use ctx.roles.
   */
  private pinnedAgents = new Set<string>()
  /** Root turn ends so far (completed, failed and interrupted): RootTurnEnd.turnGen. */
  private rootTurnGen = 0
  /** Tool calls the root made this session (any kind, spawns included); a pure direct-answer turn 1 has none. */
  private rootToolCalls = 0
  /** thread/start or thread/resume requests in flight. */
  private threadStarts = 0
  /** Updates of threads OrgAI has not bound yet, held while a thread start is in flight and re-dispatched after it. */
  private heldUpdates: CodexUpdate[] = []
  /** Server requests of unbound threads waiting for a thread start to resolve. */
  private bindWaiters: (() => void)[] = []
  /** Foreign threads whose turn was already interrupted. */
  private foreignInterrupted = new Set<string>()
  /** Reports the user stopped one by one (stopAgent) whose interrupted turn is still to complete: agent id -> tell its parent. */
  private userStopped = new Map<string, StoppingTurn>()
  private spawnStops = new Map<string, { generation: number; pending: number; settled?: Promise<void> }>()
  private retiredReportThreads = new Map<string, RetiredReportThread>()
  /** Native multi-agent items seen this run (Phase 3 wires it into the run summary). */
  private nativeItems = 0
  /** Strikes per agent: turns in which it used Codex's built-in multi-agent tools. */
  private nativeStrikes = new Map<string, number>()
  /** threadId -> the turn already struck (several native items in one turn are one strike). */
  private struckTurn = new Map<string, string>()
  /** threadId -> the strike whose interrupted turn is still to complete; that turnCompleted skips normal handling. */
  private nativeTag = new Map<string, { strike: number }>()
  /** Delegation gate: reports held back for 'wait' (parked) or 'correct' (still working), by agent id. */
  private heldReports = new Map<string, { result: string | undefined; waiting: boolean }>()
  /** The folder each report's thread was started in (its own worktree, its isolated parent's, or the project folder). */
  private agentCwd = new Map<string, string>()
  /** Reports already told, in their running turn, that their tool calls are refused (integrator.toolRefusal): once each. */
  private refusalSteered = new Set<string>()
  private restarting = false
  private pendingMcpPrefixes: string[] = []
  private reportChangeWaiters = new Map<string, Set<(reason: 'changed' | 'interrupted') => void>>()
  private closeSignal!: () => void
  private readonly closed: Promise<void>

  constructor(
    private ctx: RuntimeContext,
    private options: CodexAdapterOptions
  ) {
    const root = ctx.roles.find((r) => r.reportsTo === null) ?? ctx.roles[0]
    if (!root) throw new Error('Project has no roles')
    this.root = root
    this.setupLike = isSetupLikeRun(ctx.run.kind)
    // Never on a setup-like run (setup, org change, assistants): they keep the plain refusal.
    this.cliReads = !this.setupLike && cliReadsAllowedForRun(ctx.run, ctx.project)
    this.isolation =!this.setupLike && isolateWritersOn(ctx.project) && isGitRepo(ctx.project.path)
    // Explicit project limits win; otherwise derived from the roles this run actually has (effectiveSubagentLimits).
    const limits = effectiveSubagentLimits({ ...ctx.project, roles: ctx.roles })
    this.staffing = new StaffingBook({
      project: ctx.project,
      // Live: switchModel moves the root to another model mid-run.
      rootTier: () => codexRootTier(this.root, this.rootModelOverride, this.ctx.connection?.tierModels),
      tierModels: () => ctx.connection?.tierModels ?? {},
      adapterEfforts: effortOptionsFor('codex'),
      plan: () => ctx.getPlan(),
      goal: () => staffingGoalOf(ctx.project, ctx.staffingGoal),
      // The project profile's default pick for an unrequested spawn (spec 4.5); none on a fixed project.
      ...staffingProfileDep(ctx)
    })
    // `project` is read at each spawn: Project.maxAgentsPerRun can change mid-run (Role.maxConcurrent comes with the live roles).
    this.net = new CodexAgentNetwork({ roles: ctx.roles, root, maxDepth: limits.depth, maxConcurrent: limits.concurrency, project: () => this.ctx.project, extraAgents: () => this.ctx.spawnCapAgents?.() ?? [], planRefusal: () => this.ctx.planSpawnRefusal?.() })
    this.closed = new Promise((resolve) => (this.closeSignal = resolve))
    this.partial = new ThrottledPartial((agentId, text) => this.emit({ type: 'agent.partial', runId: ctx.run.id, agentId, text }))

    const hooks: HarnessToolHooks = {
      watchCi: (runId, poll) => this.continuation.watchCi(runId, poll),
      onDecided: () => {
        const a = this.agents.get(ROOT_AGENT_ID)
        if (a && a.state === 'waiting') this.setState(ROOT_AGENT_ID, 'thinking', 'Thinking…')
      },
      integratePending: (wt) => this.integrator.integratePending(wt),
      onPlanUpdated: (plan) => {
        const rootAgent = this.agents.get(ROOT_AGENT_ID)
        const activity = stepActivity(plan)
        if (rootAgent && activity && rootAgent.state !== 'done' && rootAgent.state !== 'error') this.setState(ROOT_AGENT_ID, rootAgent.state, activity)
      },
      addMcpServer: (spec) => this.addMcpServer(spec),
      configChanged: (change) => this.configChanged(change)
    }
    // Bridged reports go through spawn_report (spawnBridged), so no delegate_agent here.
    this.harness = harnessToolsFor(ctx, hooks, { bridgeThroughSpawn: true })
    for (const t of this.harness) this.harnessByCodexName.set(codexToolName(t.name), t)
    this.mapper = new CodexEventMapper({
      harnessToolNames: this.harnessByCodexName.keys(),
      isBlockingTool: (codexName) => isBlockingHarnessTool(harnessToolName(codexName))
    })

    this.integrator = new WorktreeIntegrator(ctx, {
      agent: (id) => this.agents.get(id),
      verifiedFailure: (id, failed) => this.staffing.verifiedFailure(id, failed),
      setWorktree: (id, info) => {
        const a = this.agents.get(id)
        if (!a) return
        a.worktree = info
        this.upsert(a)
      },
      // After the session ended (a lead merged at session end) there is no turn to start: the run log keeps the notice.
      notify: (text) => (this.ended ? this.log('info', text) : this.notifyOrchestrator(text)),
      // A report whose turn ended with work of its own still going is not finished (integration.ts top comment).
      busyWith: (id) => this.busyWith(id),
      // deliverTo refuses a report whose copy is merged, removed or being merged, so this never restarts work there.
      tellAgent: (id, text) => {
        if (this.ending) return
        this.deliverTo(id, text).catch((e: Error) => this.log('warn', `Could not tell ${this.agents.get(id)?.handle ?? id} about its report's branch: ${e.message}`))
      }
    })
    const live = (): number => [...this.agents.values()].filter((a) => a.id !== ROOT_AGENT_ID && a.state !== 'done' && a.state !== 'error').length + this.bridgedLive.size
    // The plan tools count free agent slots from ctx.liveReports; only this adapter knows its live threads, bridged ones included.
    // A child or fake context without it reads as zero live reports.
    ctx.liveReports = live
    this.continuation = new ContinuationDriver({
      kind: ctx.run.kind,
      projectKind: projectKindOf(ctx.project),
      // Getters: RunManager's setLive re-clamp of ctx reaches the live driver.
      get autoContinue() {
        return ctx.autoContinue
      },
      get maxAutoContinues() {
        return ctx.maxAutoContinues
      },
      get planning() {
        return ctx.run.planning
      },
      delayMs: ctx.continuationDelayMs,
      getPlan: () => ctx.getPlan(),
      updatePlan: (plan) => ctx.updatePlan(plan),
      sessionLoop: ctx.sessionLoop,
      // Bridged reports are not threads of this session but still count as working reports.
      liveReports: live,
      // Interactive work runs only (see claude.ts): a headless exec run keeps the set-plan nudge.
      directAnswerTurn: () =>
        ctx.run.kind === 'work' && !ctx.run.overrides?.execMode && !this.setupLike && this.continuation.turnGen === 1 && this.rootToolCalls === 0 && live() === 0 && ctx.pendingInteractions() === 0 &&
        (obligationsFor(ctx.roles, ctx.run.overrides?.strictDelegation === true)[this.root.id]?.length ?? 0) === 0,
      slots: () => agentSlots(ctx, live()),
      ownRoles: () => rootRoleNames(ctx.roles),
      lastReportEndedAt: () => {
        let last = this.lastBridgedEndedAt
        for (const a of this.agents.values()) if (a.id !== ROOT_AGENT_ID && a.endedAt !== undefined && (last === undefined || a.endedAt > last)) last = a.endedAt
        return last
      },
      pendingInteractions: () => ctx.pendingInteractions(),
      rateLimited: () => this.limited,
      stopping: () => this.ending || this.restarting,
      orchestratorBusy: () => {
        const r = this.agents.get(ROOT_AGENT_ID)
        // A root whose turn failed ('error') is not in a turn (provider recovery waits for exactly that state).
        return !!r && r.state !== 'idle' && r.state !== 'done' && r.state !== 'error'
      },
      nudge: (text, activity, summary) => {
        // A provider recovery try starts a turn from a failed root ('error'): it shows as thinking like any nudge.
        const r = this.agents.get(ROOT_AGENT_ID)
        if (r?.state === 'error') r.state = 'idle'
        this.notifyOrchestrator(text, activity, { summary })
        this.emit({ type: 'run.status', runId: ctx.run.id, status: 'running' })
      },
      log: (level, message) => this.log(level, message),
      tellUser: (text) => this.transcript(ROOT_AGENT_ID, { kind: 'system', text }, { source: 'harness' }),
      onSettled: () => this.noteActivity('continuation'),
      ...(ctx.providerRecoveryDelaysMs ? { recoveryDelaysMs: ctx.providerRecoveryDelaysMs } : {}),
      recoveryDropped: () => {
        const r = this.agents.get(ROOT_AGENT_ID)
        if (r && r.state === 'error' && r.activity === PROVIDER_RECOVERY_ACTIVITY) {
          r.activity = PROVIDER_FAILED_ACTIVITY
          this.upsert(r)
        }
      }
    })
    ctx.sessionLoop?.connect?.((launch) => this.dispatchSpecialist(launch), async (id, text, current) => {
      if (this.bridgedLive.has(id) && ctx.guideSpecialist) return ctx.guideSpecialist(id, text, current)
      const checkDelivery = () => {
        if (!current() || !this.net.isLive(id) || this.reportStopped(id) || this.ending || this.continuation.isHeld())
          throw SEND_INTERRUPTED
      }
      checkDelivery()
      await this.deliverTo(id, text, { agentMessage: true, transcript: false, checkDelivery })
    })
    this.finished = this.run()
  }

  // ---------- public API ----------

  async send(text: string, images?: ImageAttachment[], beforeDispatch?: () => void, delivery?: 'voice'): Promise<void> {
    if (this.ending) throw SEND_ENDED
    const generation = this.interruptGeneration
    if (!beforeDispatch) this.transcript(ROOT_AGENT_ID, userBlock(text, images))
    // The transcript keeps what the user typed; the knowledge block goes only to the model.
    const forModel = composeFirstMessage(text,
      delivery === 'voice' ? VOICE_CONVERSATION : this.ctx.sessionLoop?.followupHint?.(text))
    const typed = withUserMessageKnowledge(forModel, userMessageKnowledge(this.ctx, text, (m) => this.log('warn', m)))
    let recorded = false
    const checkDelivery = beforeDispatch && (() => {
      beforeDispatch()
      if (!recorded) {
        this.transcript(ROOT_AGENT_ID, userBlock(text, images))
        recorded = true
      }
    })
    const dispatch = (threadId: string) => this.sendToThread(threadId, typed, images, {}, { kind: 'user', checkDelivery }, generation)
    if (this.rootThreadId) return dispatch(this.rootThreadId)
    return new Promise<void>((resolve, reject) => {
      this.earlySends.push({ dispatch: (id) => { void dispatch(id).then(resolve, reject) }, cancel: (held) => reject(held ? SEND_INTERRUPTED : SEND_ENDED) })
    })
  }

  private prepareUserMessage(typed: string, onDelivered: (() => void)[]): string {
    this.continuation.userMessage()
    // Take notices at dispatch, when the replacement server has finished recording its handbacks.
    const held = this.heldDeliveries.splice(0)
    const rootNotes = [...held.filter((h) => h.parentId === ROOT_AGENT_ID).map((h) => h.text), ...this.hostNotes.splice(0)]
    this.setState(ROOT_AGENT_ID, 'thinking', 'Thinking…')
    for (const h of held) {
      if (h.parentId !== ROOT_AGENT_ID) this.deliverReport(h, { transcript: false })
      else if (h.onDelivered) onDelivered.push(h.onDelivered)
    }
    return rootNotes.length ? (typed ? `${rootNotes.join('\n\n')}\n\n---\n${typed}` : rootNotes.join('\n\n')) : typed
  }

  async interrupt(): Promise<void> {
    // An interrupted turn waits for the user; no automatic continue until they reply.
    this.interruptGeneration += 1
    this.continuation.hold()
    this.cancelParkedSends(true)
    this.nativeTag.clear()
    this.wakeReportWaiters('all', 'interrupted')
    await this.interruptAll()
  }

  /**
   * UI overhaul runs:stopAgent: stop one running report and the reports under it. Never the root; false for an unknown,
   * bridged (no thread here) or ended agent, or when the app-server refuses the interrupt of the target's turn. A
   * report in a turn gets turn/interrupt (its turn then completes as interrupted and the usual path ends it, "Stopped by
   * you", its ledger entry and staffing slot closed, branch neither merged nor held). A report waiting on its children
   * is settled here if no turn start is outstanding. The parent is told once so it does not wait for a report that
   * will not come.
   */
  async stopAgent(agentId: string, onStopped?: (id: string) => void): Promise<boolean> {
    if (typeof agentId !== 'string' || agentId === ROOT_AGENT_ID || this.ending || !this.server) return false
    const target = this.agents.get(agentId)
    const pendingStop = this.userStopped.get(agentId)
    if (pendingStop?.awaitingEnd) {
      const threadId = this.agentThread.get(agentId)
      const turnId = threadId && this.activeTurn.get(threadId)
      if (threadId && turnId) void this.interruptPendingStop(threadId, turnId, pendingStop)
      throw new StopUnconfirmed()
    }
    if (!target || target.state === 'done' || target.state === 'error' || this.userStopped.has(agentId)) return false
    const threadOf = (id: string): string | undefined => [...this.threads].find(([, t]) => t.agentId === id)?.[0]
    if (!threadOf(agentId)) return false
    const tree: string[] = []
    const visit = (id: string, depth: number): void => {
      if (depth > 50 || tree.includes(id)) return
      for (const a of this.agents.values()) if (a.parentId === id && a.id !== ROOT_AGENT_ID) visit(a.id, depth + 1)
      tree.push(id)
    }
    visit(agentId, 0)
    if (tree.some((id) => this.stopPending(id))) return false
    for (const id of tree) {
      const a = this.agents.get(id)
      const threadId = threadOf(id)
      if (!a || a.state === 'done' || a.state === 'error' || this.userStopped.has(id) ||
          !threadId || !this.threads.get(threadId)?.startUnconfirmed || this.activeTurn.has(threadId)) continue
      this.userStopped.set(id, { awaitingEnd: true, acknowledged: false, tellParent: true, onStopped })
      this.setState(id, a.state, 'Stop pending…')
    }
    if (tree.some((id) => this.userStopped.get(id)?.awaitingEnd)) throw new StopUnconfirmed()
    let release!: () => void
    const settled = new Promise<void>((resolve) => { release = resolve })
    const fences = tree.map((id) => {
      const fence = this.spawnStops.get(id) ?? { generation: 0, pending: 0, settled: undefined }
      fence.generation++
      fence.pending++
      fence.settled = settled
      this.spawnStops.set(id, fence)
      return fence
    })
    try {
      for (const id of tree) {
        let a = this.agents.get(id)
        if (!a || a.state === 'done' || a.state === 'error' || this.userStopped.has(id)) continue
        const threadId = threadOf(id)
        if (!threadId) continue
        const turnId = this.activeTurn.get(threadId)
        if (turnId) {
          const stop: StoppingTurn = { tellParent: id === agentId, acknowledged: false, onStopped }
          this.userStopped.set(id, stop)
          try {
            await this.server.request(METHOD.turnInterrupt, { threadId, turnId })
          } catch (e) {
            if (this.agents.get(id)?.activity === STOPPED_ACTIVITY) continue
            this.userStopped.delete(id)
            this.log('warn', `Could not stop ${a.handle ?? a.name ?? id}: ${(e as Error).message}`)
            if (id === agentId) return false
            continue
          }
          if (this.userStopped.get(id) === stop) {
            stop.acknowledged = true
            onStopped?.(id)
            continue
          }
          a = this.agents.get(id)
          if (a?.activity === STOPPED_ACTIVITY) continue
          if (!a || a.state === 'done' || a.state === 'error') {
            if (id === agentId) return false
            continue
          }
        }
        this.settleStoppedReport(threadId, a, id === agentId, onStopped)
      }
      if (!this.reportStopped(agentId)) return false
      this.log('info', `${target.handle ?? target.name ?? agentId} was stopped${tree.length > 1 ? ` with ${tree.length - 1} report${tree.length === 2 ? '' : 's'} under it` : ''}.`)
      return true
    } finally {
      for (const fence of fences) {
        fence.pending--
        delete fence.settled
      }
      release()
      void settled.then(() => {
        for (const id of tree) this.recheckLead(id)
      })
      void this.maybeRestartForMcp()
    }
  }

  private stopPending(agentId: string): Promise<void> | undefined {
    return this.spawnStops.get(agentId)?.settled
  }

  private settleStoppedReport(threadId: string, child: AgentInstance, tellParent: boolean, onStopped?: (id: string) => void): void {
    const isolated = this.retireStoppedReportThread(threadId, child.id)
    this.partial.clear(child.id)
    this.ctx.delegation?.ended(child.id)
    this.heldReports.delete(child.id)
    this.finishAgent(child.id, 'stopped')
    child.state = 'done'
    child.activity = STOPPED_ACTIVITY
    child.endedAt = Date.now()
    onStopped?.(child.id)
    this.upsert(child)
    this.noteActivity('report')
    this.wakeReportWaiters(child.parentId ?? ROOT_AGENT_ID, isolated ? 'interrupted' : 'changed')
    if (isolated) this.holdStoppedIsolatedReport(child)
    else {
      if (tellParent) this.tellParentStopped(child)
      this.recheckParent(child)
    }
    this.recheckLead(child.parentId)
  }

  /** Tell a stopped report's parent it will not report (the user stopped it), as a harness message. */
  private tellParentStopped(child: AgentInstance): void {
    if (this.ending) return
    const parentId = child.parentId ?? ROOT_AGENT_ID
    const who = `${child.handle ?? child.roleSlug} (${child.name})`
    const text = `Harness: ${who} was stopped by the user before it finished, so it sent no report. Carry on without its work, or ask the user how to proceed.`
    this.deliverTo(parentId, text).catch((e: Error) => this.log('warn', `Could not tell ${this.agents.get(parentId)?.handle ?? parentId} that ${who} was stopped: ${e.message}`))
  }

  /** A message from another run's orchestrator. RunManager writes the transcript block, so none is written here. */
  async receive(message: PeerMessage, checkDelivery?: () => void): Promise<void> {
    if (this.ending) throw SEND_ENDED
    if (this.continuation.isHeld()) throw new PeerDeliveryHeld()
    const send = this.sendToRoot(peerMessageText(message), 'Reading a message from another run…', { transcript: false, kind: 'peer', hostNotes: true, checkDelivery })
    this.noteActivity('message')
    await send
  }

  /** Switch only the root at an idle boundary, preserving the existing conversation and grants. */
  async switchModel(input: { model: string; connection?: RunConnection }): Promise<void> {
    if (this.ctx.bridgedChild) throw new Error('Only the run root can switch models.')
    if (!validModelId(input.model)) throw new Error('Invalid model id.')
    if (input.connection && (input.connection.adapter !== this.ctx.connection?.adapter || input.connection.connection !== this.ctx.connection?.connection)) {
      throw new Error('Switching connections requires transporting the conversation and is not supported by this session.')
    }
    if (this.ending || this.ended || !this.rootThreadId) throw new Error('This session is not live; continue the run before switching models.')
    const state = this.settlement()
    if (!state.rootIdle || !state.quiescent || this.ctx.pendingInteractions() > 0 || this.bridgedLive.size > 0 || [...this.agents.values()].some((a) => a.id !== ROOT_AGENT_ID && a.state !== 'done' && a.state !== 'error')) {
      throw new Error('Switch models when the root is idle and all decision cards are answered.')
    }
    this.rootModelOverride = input.model
    const root = this.agents.get(ROOT_AGENT_ID)
    if (root) {
      root.model = input.model
      this.upsert(root)
    }
  }

  /**
   * Live root effort change (RuntimeSession.setEffort; RunManager.setEffort is the only caller). Same safe boundary as
   * switchModel. Nothing is sent now: the root's next turn/start carries `effort` (sendToThread), which Codex keeps "for
   * this turn and subsequent turns" (TurnStartParams.effort, generate-ts of @openai/codex). Report threads are untouched:
   * their first turn carries threadEffort (staffing) or their role's own effort, as before; spawn_report never reads the
   * root's effort. Codex takes low / medium / high only (effortOptionsFor('codex')); anything else is refused here too.
   */
  async setEffort(effort: Effort): Promise<void> {
    if (this.ctx.bridgedChild) throw new Error('Only the run root can change its effort.')
    if (!effortOptionsFor('codex').includes(effort)) throw new Error('Codex takes only low, medium or high effort.')
    if (this.ending || this.ended || !this.rootThreadId) throw new Error('This session is not live; continue the run before changing the effort.')
    const state = this.settlement()
    if (!state.rootIdle || !state.quiescent || this.ctx.pendingInteractions() > 0 || this.bridgedLive.size > 0 || [...this.agents.values()].some((a) => a.id !== ROOT_AGENT_ID && a.state !== 'done' && a.state !== 'error')) {
      throw new Error('Change the effort when the root is idle and all decision cards are answered.')
    }
    this.rootEffortOverride = effort
  }

  /**
   * Live permission mode switch (RuntimeSession.setPermissionMode; RunManager.setPermissionMode is the only caller).
   * Everything is derived from `mode` (RunManager sets ctx.project before this call only for a narrowing). The
   * app-server cannot change a running turn's sandbox or approval policy: TurnSettingsUpdateParams carries only
   * reviewer / model / effort, and thread/settings/update is experimental-only (generate-ts of @openai/codex 0.166.0, unchanged in 0.167.0).
   * TurnStartParams.approvalPolicy / approvalsReviewer / sandboxPolicy hold "for this turn and subsequent turns", so:
   *   - the root must be between turns (else refused): its next turn/start carries the new policy;
   *   - every thread's OrgAI-side policy (ThreadInfo.policy: declined approvals, accepted edits) changes at once;
   *   - a report between turns gets the new policy on its next turn/start (covered); a report inside a turn or with a
   *     turn/start in flight (the serialized queue) keeps what Codex holds until that turn ends, and is counted in
   *     `reportsUnchanged` unless every mode it may run under is no wider than `mode`, whatever its agent state says;
   *   - policyPending always holds what Codex holds: a turn/start answered after another switch leaves the entry on the
   *     policy it sent, so the next turn/start corrects it (settlePolicy, review H1);
   *   - a thread whose role cannot be resolved keeps its policy and is counted (review L3);
   *   - reports spawned from now on start with the new policy (policyFor reads `mode` through ctx.project / liveMode).
   * Bridged reports are separate sessions RunManager tracks (BridgedSessions); not counted here. Bypass is refused where
   * policyFor would not honour it (a quick run, reference folders). A mode other than acceptEdits, auto or bypass clears
   * a card's session accept-edits grant. Open cards stay open; session rules are untouched.
   */
  async setPermissionMode(mode: PermissionMode): Promise<boolean | { applied: true; reportsUnchanged: number }> {
    if (this.ctx.bridgedChild) throw new PermissionModeRefusal('Only the run root can change the permission mode.')
    if (this.setupLike) throw new PermissionModeRefusal('This run keeps its own permission mode.')
    if (this.ending || this.ended || !this.rootThreadId || !this.threads.has(this.rootThreadId)) throw new PermissionModeRefusal('This session is not live. The mode will apply when the run continues.')
    if (this.restarting || this.mcpRestartPending || this.rosterRestartPending || this.threadStarts > 0) throw new PermissionModeRefusal('The session is starting a thread or restarting. Try again in a moment.')
    if (isTrustRestrictedRun(this.ctx.run) && (mode === 'auto' || mode === 'acceptEdits' || mode === 'bypassPermissions')) {
      throw new PermissionModeRefusal('This run asks before each change, so it cannot use that permission mode.')
    }
    if (mode === 'bypassPermissions' && this.hasReferenceFolders()) throw new PermissionModeRefusal('Reference folders keep this run asking before writes outside the project, so it cannot use Bypass permissions.')
    if (this.activeTurn.has(this.rootThreadId) || this.queues.has(this.rootThreadId)) {
      throw new PermissionModeRefusal('Codex applies a new permission mode when a turn starts. Interrupt the run or wait until the orchestrator is idle, then change it.')
    }
    let reportsUnchanged = 0
    for (const [threadId, info] of this.threads) {
      if (info.isolatedTools) continue
      const role = info.agentId === ROOT_AGENT_ID ? this.root : this.net.roleOf(info.agentId)
      // policyPending always holds what Codex holds for the thread (kept across switches until a turn/start moves it).
      if (!this.policyPending.has(threadId)) this.policyPending.set(threadId, info.policy)
      if (!role) {
        // No role to derive a policy from (review L3): the thread keeps its policy on both sides, so it is counted.
        if (info.agentId !== ROOT_AGENT_ID) reportsUnchanged += 1
        continue
      }
      // A turn running or a turn/start in flight (the serialized queue) can act whatever the agent's state says. A
      // thread whose Codex-side policy is unknown (an override's turn/start failed, review M1) keeps every mode it may
      // hold until a turn/start succeeds.
      const inTurn = this.activeTurn.has(threadId) || this.queues.has(threadId) || this.policyPending.get(threadId) === POLICY_UNKNOWN
      info.policy = this.policyFor(role, mode)
      this.policyMode.set(threadId, mode)
      if (inTurn) {
        // Codex keeps the old policy until this turn ends (or until a turn/start lands): the thread may run under either mode.
        const modes = new Set([...(this.threadModes.get(threadId) ?? []), mode])
        this.threadModes.set(threadId, [...modes])
        if (info.agentId !== ROOT_AGENT_ID && !(this.threadModes.get(threadId) ?? []).every((m) => canNarrowPermissionMode(mode, m))) reportsUnchanged += 1
      } else {
        this.threadModes.set(threadId, [mode])
      }
    }
    // RuntimeSession.setPermissionMode contract: a mode other than acceptEdits, auto or bypass drops the session grant.
    if (mode !== 'acceptEdits' && mode !== 'auto' && mode !== 'bypassPermissions') this.sessionAcceptEdits = false
    this.liveMode = mode
    return reportsUnchanged ? { applied: true, reportsUnchanged } : true
  }

  /**
   * After a turn/start that carried a live switch's override: Codex now holds `sent` (derived from `sentMode`) "for this
   * turn and subsequent turns". If another switch changed ThreadInfo.policy while the request was in flight (review H1),
   * the entry stays, now holding `sent`, so the thread's next turn/start moves it again, and the thread counts under both
   * modes until then. Only when the thread's policy still matches what was sent does the entry go.
   */
  private settlePolicy(threadId: string, sent: PolicyChoice, sentMode: PermissionMode | undefined): void {
    const now = this.threads.get(threadId)?.policy
    if (now && Object.keys(policyOverride(sent, now, [], TEMP_EXCLUDED)).length === 0) {
      this.policyPending.delete(threadId)
      if (sentMode) this.threadModes.set(threadId, [sentMode])
      return
    }
    this.policyPending.set(threadId, sent)
    const modes = new Set<PermissionMode>(this.threadModes.get(threadId) ?? [])
    if (sentMode) modes.add(sentMode)
    if (this.liveMode) modes.add(this.liveMode)
    this.threadModes.set(threadId, [...modes])
  }

  /**
   * A turn/start that carried an override was rejected or timed out on OrgAI's side (review M1): Codex may have applied
   * it anyway (a timed-out request it still processed) or not. The thread's Codex-side policy is unknown until a
   * turn/start succeeds, so its next turn/start sends the full policy, and it counts under the sent mode as well as the
   * modes it already had (setPermissionMode keeps them while the sentinel stands).
   */
  private policyUnknown(threadId: string, sentMode: PermissionMode | undefined): void {
    this.policyPending.set(threadId, POLICY_UNKNOWN)
    const modes = new Set<PermissionMode>(this.threadModes.get(threadId) ?? [])
    if (sentMode) modes.add(sentMode)
    if (this.liveMode) modes.add(this.liveMode)
    this.threadModes.set(threadId, [...modes])
  }

  /**
   * Writable roots for a turn/start sandboxPolicy (review L1): the launch config's roots that are still writable roots
   * now (codexWritableRoots read live), so an override is never wider than the launch nor than the current folders.
   */
  private overrideWritableRoots(): string[] {
    const live = new Set(codexWritableRoots(this.ctx))
    return this.launchWritableRoots.filter((r) => live.has(r))
  }

  /**
   * The effective config's workspace-write temp-folder switches, read through config/read right after the app-server's
   * initialize (run() and the MCP restart call this once per app-server, before any thread starts, so the answer is the
   * config the threads start with, not a config.toml edited later; review L2). Stable in generate-ts of @openai/codex
   * 0.166.0; cwd = the project folder so project layers count. A failed or unreadable answer excludes both temp folders
   * (parseWorkspaceWriteTemp / TEMP_EXCLUDED): never wider than the user's. Not awaited at launch: a turn/start
   * override awaits the stored answer.
   */
  private readWorkspaceTempAtLaunch(server: CodexServerLike): void {
    const cwd = this.ctx.project.path
    const answer = server
      .request(METHOD.configRead, { includeLayers: false, ...(typeof cwd === 'string' && cwd.length > 0 ? { cwd } : {}) })
      .then(parseWorkspaceWriteTemp, (e: Error) => {
        this.log('info', `Could not read Codex's sandbox settings (${e?.message ?? e}); a mode change keeps temp folders out of writable roots.`)
        return TEMP_EXCLUDED
      })
    this.workspaceTemp = answer
  }

  /** The launch-time temp switches (readWorkspaceTempAtLaunch); TEMP_EXCLUDED when no read was made for this app-server. */
  private readWorkspaceTemp(): Promise<WorkspaceWriteTemp> {
    return this.workspaceTemp ?? Promise.resolve(TEMP_EXCLUDED)
  }

  /**
   * A session / project allow's setMode acceptEdits: edits inside free folders need no card from now on, and RunManager
   * lays acceptEdits over a narrower mode for the rest of this session (RuntimeContext.acceptEditsGranted). A card raised
   * under a wider mode and answered after the run moved to plan or dontAsk does not take the run out of it (as claude.ts
   * allowWithScope); the card's rules still apply. Called once per applied grant.
   */
  private grantAcceptEdits(): void {
    const now = this.liveMode ?? this.ctx.project.permissionMode
    if (now === 'plan' || now === 'dontAsk') {
      this.log('info', `Kept the run in ${now === 'plan' ? 'Plan' : "Don't ask"} mode: the permission card's mode change was not applied.`)
      return
    }
    this.sessionAcceptEdits = true
    this.ctx.acceptEditsGranted?.()
  }

  /** Every permission mode that may hold for a thread starting now (ctx.project, the live mode, a session accept-edits grant). */
  private modesInForce(): PermissionMode[] {
    const modes = new Set<PermissionMode>([this.ctx.project.permissionMode])
    if (this.liveMode) modes.add(this.liveMode)
    if (this.sessionAcceptEdits) modes.add('acceptEdits')
    return [...modes]
  }

  /** Headless exec settlement view (cli-spec 6.2(2)). */
  settlement(): SessionSettlement {
    const root = this.agents.get(ROOT_AGENT_ID)
    const rootIdle =
      (!this.rootThreadId || !this.activeTurn.has(this.rootThreadId)) && (!root || root.state === 'idle' || root.state === 'done' || root.state === 'error')
    const quiescent =
      !this.mcpRestartPending && !this.rosterRestartPending && !this.restarting && this.queues.size === 0 && this.threadStarts === 0 && this.earlySends.length === 0 && this.bridgedLive.size === 0 && !this.integrator.hasPendingWork()
    return {
      rootTurnGen: this.rootTurnGen,
      rootIdle,
      continuationSettled: this.continuation.isSettledForTurn(this.rootTurnGen),
      nudgeTurn1Sent: this.continuation.nudgeTurn1Sent,
      quiescent
    }
  }

  async stop(): Promise<void> {
    if (this.ending) return
    this.ending = true
    this.cancelParkedSends(false)
    this.continuation.dispose()
    this.nativeTag.clear()
    this.wakeReportWaiters('all', 'interrupted')
    await this.interruptAll()
    this.server?.close()
    if (this.toolGateway) await this.toolGateway.then(gateway => gateway.close(), () => {})
    this.closeSignal()
  }

  /** RunManager's one delegation correction: a harness message to the root, never an auto-continue. */
  async nudge(text: string): Promise<void> {
    if (this.ending) return
    await this.sendToRoot(text, 'Reading a harness notice…')
    this.emit({ type: 'run.status', runId: this.ctx.run.id, status: 'running' })
  }

  // ---------- plumbing ----------

  private scrubGateway(value: unknown): unknown {
    // Native JSON-RPC errors can contain reqwest URLs, including the loopback authentication path.
    const scrub = (value: unknown): unknown => {
      if (typeof value === 'string') {
        for (const secret of this.gatewaySecrets) value = (value as string).split(secret).join('[redacted]')
        return value
      }
      if (Array.isArray(value)) return value.map(scrub)
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrub(item)]))
      return value
    }
    return this.gatewaySecrets.length ? scrub(value) : value
  }

  private emit(e: RunEvent): void {
    this.ctx.emit(this.scrubGateway(e) as RunEvent)
  }

  /** An error text fit for the run log: the connection key, gateway path, MCP env / header values and key-like tokens masked. */
  private redact(text: string): string {
    const secrets = [this.ctx.connection?.apiKey ?? '', ...this.gatewaySecrets, ...this.mcpSecretValues]
    return safeMcpRedirectError(text) ?? maskKeyLike(redactSecrets(text, secrets))
  }

  private noteMcpSecrets(servers: readonly ResolvedMcpServer[]): void {
    for (const s of servers) {
      // Only the secret slots: plain env values (paths, flags) would mangle ordinary words in a message.
      const values = [...(s.spec.secretEnv ?? []).map((k) => s.env?.[k]), ...(s.spec.secretHeaders ?? []).map((k) => s.headers?.[k])]
      for (const v of values) if (typeof v === 'string' && v.length >= 4) this.mcpSecretValues.add(v)
    }
  }

  /**
   * Every run log line is redacted here (this.redact: connection key, gateway path, MCP secret slot values, key-like
   * tokens), so an error text a call site passes through (a refused thread/resume, an app-server error, a failed
   * delivery) never reaches the log raw. Redacting an already redacted text again changes nothing.
   */
  private log(level: 'info' | 'warn' | 'error', message: string): void {
    this.emit({ type: 'log', runId: this.ctx.run.id, level, message: this.redact(message) })
  }

  /** Exec settlement: adapter-internal activity (a listener's throw never breaks the session). */
  private noteActivity(reason: ExecActivityReason): void {
    try {
      this.ctx.noteActivity?.(reason)
    } catch {
      /* ignore */
    }
  }

  private transcript(agentId: string, block: TranscriptBlock, opts?: { source?: 'harness' }): void {
    this.emit({ type: 'transcript', runId: this.ctx.run.id, entry: { id: newId('t'), agentId, at: Date.now(), block, ...(opts?.source ? { source: opts.source } : {}) } })
  }

  /** Set once the "self-control gate skipped" line was logged for this run. */
  private selfControlSkipLogged = false

  /**
   * The pre-mode self-control gate (selfControlGate.ts, cli-spec 3.4(1)) for one approval request: true when it must
   * be declined (the orgai command, OrgAI's control files). On a hit it logs a warning and writes one harness row on
   * the calling agent. An empty or unreadable protected list declines every shell command (review M2: it cannot be
   * checked against the control files) and leaves file changes to the normal flow (logged once per run). Commands
   * Codex runs inside its own sandbox without an approval request never reach this gate: they are governed by Codex's
   * sandbox policy (policyFor in codexProtocol.ts), not by OrgAI.
   */
  private selfControlDenied(agentId: string, checks: ReadonlyArray<{ toolName: string; input: unknown; label?: string }>, cwd: string): boolean {
    const { paths: protectedPaths, unavailable } = readControlProtectedPaths(this.ctx.controlProtectedPaths?.bind(this.ctx))
    if (unavailable && !this.selfControlSkipLogged) {
      this.selfControlSkipLogged = true
      this.log('warn', SELF_CONTROL_PATHS_UNAVAILABLE_LOG)
    }
    const shell = process.platform === 'win32' ? 'powershell' : 'bash'
    // The run's orgai read allowance (cliReads, opted in for this adapter) bounded by the project folder: `cwd` is the
    // command's own folder (an approval's cwd), so a report whose worktree is outside the project folder gets none.
    const hit = checks.find((c) =>
      checkSelfControlDenial(c.toolName, c.input, { protectedPaths, pathsUnavailable: unavailable, cwd, shell, allowCliReads: this.cliReads, cliReadsFolder: this.ctx.project.path })
    )
    if (!hit) return false
    this.log('warn', selfControlLogLine(hit.label ?? hit.toolName, this.agents.get(agentId)?.name ?? agentId))
    this.transcript(agentId, { kind: 'system', text: SELF_CONTROL_REFUSAL_TEXT }, { source: 'harness' })
    return true
  }

  /**
   * LiteLLM only: the agent's cost from the thread's cumulative token totals at its model's /model/info price
   * (RunConnection.pricing). undefined = no estimate (other connections, no pricing, or an unpriced model), so the
   * cost stays 0 as on a ChatGPT plan.
   */
  private estimateCost(agent: AgentInstance, u: { input: number; output: number; cachedInput: number }): number | undefined {
    const conn = this.ctx.connection
    if (!conn || isBuiltinConnectionId(conn.connection) || !conn.pricing) return undefined
    const price = priceFor(conn.pricing, agent.model ?? this.agents.get(ROOT_AGENT_ID)?.model)
    return price ? costFromPrice(openAiMix(u.input, u.cachedInput, u.output), price) : undefined
  }

  private totalCost(): number {
    let usd = 0
    for (const a of this.agents.values()) usd += a.costUsd
    return usd
  }

  private upsert(agent: AgentInstance): void {
    this.agents.set(agent.id, agent)
    this.emit({ type: 'agent.upsert', runId: this.ctx.run.id, agent: { ...agent, ...(agent.usage ? { usage: structuredClone(agent.usage) } : {}) } })
  }

  private setState(id: string, state: AgentInstance['state'], activity?: string): void {
    const a = this.agents.get(id)
    if (!a) return
    a.state = state
    if (activity !== undefined) a.activity = activity
    if (state === 'done' || state === 'error') a.endedAt = Date.now()
    this.upsert(a)
  }

  private newAgent(id: string, role: Role | undefined, over: Partial<AgentInstance> = {}): AgentInstance {
    const a: AgentInstance = {
      id,
      roleId: role?.id ?? null,
      roleSlug: role?.slug ?? 'agent',
      name: role?.name ?? 'agent',
      parentId: id === ROOT_AGENT_ID ? null : ROOT_AGENT_ID,
      spawnToolUseId: null,
      state: 'starting',
      activity: 'Starting…',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      startedAt: Date.now(),
      ...over
    }
    this.upsert(a)
    return a
  }

  /** The agent of a thread OrgAI started; undefined for a thread that is not part of this run's org chart. */
  private agentOf(threadId: string): string | undefined {
    return this.threads.get(threadId)?.agentId
  }

  /**
   * While a start is in flight, requests for an unbound thread wait until the adapter has checked the response.
   */
  private async threadForRequest(threadId: string): Promise<ThreadInfo | undefined> {
    while (!this.retiredReportThreads.has(threadId) && !this.threads.has(threadId) && this.threadStarts > 0) await new Promise<void>((resolve) => this.bindWaiters.push(resolve))
    const info = this.threads.get(threadId)
    if (info && info.server === this.server && !this.ending) return info
    this.log('warn', `Refused a request from thread ${threadId}: it is not part of this run's org chart.`)
    return undefined
  }

  private wakeBindWaiters(): void {
    for (const w of this.bindWaiters.splice(0)) w()
  }

  /** Re-dispatch held updates of `threadId` (now bound), or every held update when the starts have all resolved. */
  private flushHeld(threadId?: string): void {
    const held = this.heldUpdates.filter((u) => (threadId ? 'threadId' in u && u.threadId === threadId : true))
    if (!held.length) return
    this.heldUpdates = this.heldUpdates.filter((u) => !held.includes(u))
    for (const u of held) this.apply(u, true)
  }

  private serialized<T>(threadId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(threadId) ?? Promise.resolve()
    const next = prev.then(fn, fn)
    const tail = next.catch(() => undefined)
    this.queues.set(threadId, tail)
    void tail.then(() => {
      if (this.queues.get(threadId) !== tail) return
      this.queues.delete(threadId)
      // A delivery to a report ended (its turn started, or it failed): busyWith counted it, so a waiting lead is looked at again.
      this.recheckLead(this.agentOf(threadId))
      void this.maybeRestartForMcp()
    })
    return next
  }

  /**
   * IntegratorHost.busyWith: what a report still has going, or null. Its live reports (isolated or not, bridged ones too),
   * a turn of its own running, a message being delivered to it (its thread's queue), a report held for it until the user's
   * next message, or its own report held by the delegation check. Each of these ends on its own (a report ends, a turn
   * completes, a delivery settles, the session ends) and recheckLead is called then. The root is never asked; once the
   * session has ended nothing is pending any more.
   */
  private busyWith(agentId: string): string | null {
    if (agentId === ROOT_AGENT_ID || this.ended) return null
    if (this.reportStopped(agentId)) return 'the report was stopped'
    if (this.stopPending(agentId)) return 'a Stop request is pending'
    const parts: string[] = []
    let reports = 0
    for (const a of this.agents.values()) if (a.parentId === agentId && a.id !== ROOT_AGENT_ID && a.state !== 'done' && a.state !== 'error') reports++
    for (const b of this.bridgedLive.values()) if (b.parentId === agentId) reports++
    if (reports) parts.push(`${reports} report${reports === 1 ? '' : 's'} still running`)
    const threadId = this.agentThread.get(agentId)
    if (threadId && this.activeTurn.has(threadId)) parts.push('a turn of its own running')
    else if (threadId && (this.queues.has(threadId) || this.restartSends.has(threadId))) parts.push('a message being delivered to it')
    const held = this.heldDeliveries.filter((h) => h.parentId === agentId).length
    if (held) parts.push(`${held} report${held === 1 ? '' : 's'} held for it until the user's next message`)
    if (this.heldReports.has(agentId)) parts.push('its report held by the delegation check')
    return parts.length ? parts.join(', ') : null
  }

  /** Something busyWith counted for `agentId` ended: a report of it waiting in 'waiting-children' that is now finished merges. */
  private recheckLead(agentId: string | null | undefined): void {
    if (!agentId || agentId === ROOT_AGENT_ID || !this.integrator.worktreeOf(agentId)) return
    this.integrator.recheck(agentId).catch((e: Error) => this.log('warn', `Could not integrate ${this.agents.get(agentId)?.handle ?? agentId}: ${e?.message ?? String(e)}`))
  }

  /** A report starts a new turn (integration.ts agentResumed): never the root, never an untracked agent. */
  private noteResumed(agentId: string | undefined): void {
    if (!agentId || agentId === ROOT_AGENT_ID || !this.integrator.worktreeOf(agentId)) return
    this.integrator.agentResumed(agentId)
    this.staffing.verifiedFailure(agentId, false)
  }

  /** The folder a report works in: its own worktree, else the folder its thread was started in, else the project folder. */
  private cwdOf(agentId: string): string {
    return this.integrator.worktreeOf(agentId)?.path ?? this.agentCwd.get(agentId) ?? this.ctx.project.path
  }

  /**
   * The containment gate (integration.ts toolRefusal) for a report's command, file change, extra-permissions request or
   * tool call: the refusal text when its copy is merged, removed or being merged, or its folder is an agent copy that is no
   * longer a git worktree; null otherwise. Never for the root. The integrator tells the orchestrator (and the parent) once;
   * here the agent gets one harness row and, once, the text steered into its running turn (an approval answer carries no
   * text), without ever starting a new turn.
   */
  private toolRefused(agentId: string, threadId: string, cwd?: string): string | null {
    if (agentId === ROOT_AGENT_ID) return null
    // The folder the request names (a command's cwd) and the folder the agent works in: either one orphaned refuses.
    const own = this.cwdOf(agentId)
    const named = cwd && isAbsolute(cwd) && cwd !== own ? cwd : undefined
    const text = this.integrator.toolRefusal(agentId, own) ?? (named ? this.integrator.toolRefusal(agentId, named) : null)
    if (!text) return null
    if (this.refusalSteered.has(agentId)) return text
    this.refusalSteered.add(agentId)
    this.transcript(agentId, { kind: 'system', text }, { source: 'harness' })
    const turnId = this.activeTurn.get(threadId)
    if (turnId && this.server) {
      this.server.request(METHOD.turnSteer, { threadId, input: userInput(text), expectedTurnId: turnId }).catch((e: Error) => this.log('info', `Could not tell ${this.agents.get(agentId)?.handle ?? agentId} its tool calls are refused: ${e?.message ?? String(e)}`))
    }
    return text
  }

  /**
   * Why a message must not reach this report, or null: its tracked copy is being merged or is gone, or its folder is an agent
   * copy that is no longer a git worktree. A new turn there would run against another checkout (git walks up).
   */
  private copyGone(agentId: string): string | null {
    if (agentId === ROOT_AGENT_ID) return null
    const wt = this.integrator.worktreeOf(agentId)
    if (wt && (wt.status === 'merging' || wt.status === 'review')) return `its branch ${wt.branch} is being merged`
    if (wt && (wt.status === 'merged' || wt.status === 'empty' || wt.status === 'removed')) return `its copy (branch ${wt.branch}) was already ${wt.status === 'merged' ? 'merged and ' : ''}removed`
    const orphan = orphanedAgentCopy(this.cwdOf(agentId))
    return orphan ? `its working folder ${orphan} is no longer a git worktree` : null
  }

  /** Steer the running turn of a thread, or start a new one. */
  /**
   * The effort a thread's first turn carries (TurnStartParams.effort holds "for this turn and subsequent turns", so
   * the later turns keep it): the role's own when Codex takes it (low / medium / high); with none set,
   * `medium` in a work run (the same default the Claude adapter writes, CLAUDE_SDK_DEFAULT_EFFORT) so Codex's own
   * default does not decide; none for setup-like runs and quick chats. A role effort Codex does not take (xhigh, max)
   * stays unset as before.
   */
  private turnEffort(own: string | undefined): { effort?: string } {
    if (own) return ['low', 'medium', 'high'].includes(own) ? { effort: own } : {}
    return this.setupLike || this.ctx.run.quick ? {} : { effort: 'medium' }
  }

  private flushRestartSends(): void {
    const sends = this.restartSends
    this.restartSends = new Map()
    for (const [id, queue] of sends) {
      // A user send can already be parked when launch preparation reaches retirement.
      for (const send of queue) if (send.restartPriority) send.dispatch(id)
      for (const send of queue) if (!send.restartPriority) send.dispatch(id)
    }
  }

  private cancelParkedSends(held: boolean): void {
    const sends = this.restartSends
    this.restartSends = new Map()
    for (const send of this.earlySends.splice(0)) send.cancel(held)
    for (const queue of sends.values()) for (const send of queue) send.cancel(held)
  }

  private reportWorkBlocked(agentId: string): boolean {
    return this.ending || this.reportStopped(agentId) || this.stopPending(agentId) !== undefined
  }

  private requestThreadCurrent(threadId: string, info: ThreadInfo): boolean {
    return info.server === this.server && this.threads.get(threadId) === info && !this.reportWorkBlocked(info.agentId)
  }

  private reportStopped(agentId: string): boolean {
    return this.userStopped.has(agentId) || this.agents.get(agentId)?.activity === STOPPED_ACTIVITY
  }

  private sendToThread(threadId: string, text: string, images?: ImageAttachment[], extra: Record<string, unknown> = {}, opts: ThreadSendOptions & { activity?: string } = {}, generation = this.interruptGeneration): Promise<void> {
    const info = this.threads.get(threadId)
    const isolated = info?.isolatedTools ? info : undefined
    const { firstTurn, beforeRestart } = opts
    let submitted = false
    let input: ReturnType<typeof userInput> | undefined
    const onDelivered: (() => void)[] = []
    const held = () => generation !== this.interruptGeneration || (opts.kind !== 'user' && this.continuation.isHeld())
    const heldError = (): Error => {
      if (!submitted) {
        opts.onHeld?.()
        if (opts.kind === 'peer') return new PeerDeliveryHeld()
      }
      return SEND_INTERRUPTED
    }
    const check = (): void => {
      if (this.ending) throw SEND_ENDED
      if (info) {
        const pending = this.stopPending(info.agentId)
        if (pending) {
          if (opts.agentMessage) throw SEND_INTERRUPTED
          throw new ReportStopPending(pending)
        }
        if (this.reportStopped(info.agentId)) throw SEND_INTERRUPTED
      }
      if (held()) throw heldError()
      if (!info || this.threads.get(threadId) !== info) throw new Error('The Codex thread is no longer available.')
      if (info.agentId !== ROOT_AGENT_ID) {
        const target = this.agents.get(info.agentId)
        if (!target || target.state === 'error' || this.copyGone(info.agentId)) {
          throw new Error(isolated ? 'The isolated report thread is no longer available.' : 'The report thread is no longer available.')
        }
      }
    }
    const prepareInput = () => {
      if (input) return input
      let body = text
      if (opts.kind === 'user') body = this.prepareUserMessage(text, onDelivered)
      else if (opts.hostNotes && this.hostNotes.length) body = `${this.hostNotes.splice(0).join('\n\n')}\n\n---\n${text}`
      const activity = opts.activity
      if (activity) {
        const root = this.agents.get(ROOT_AGENT_ID)
        if (root?.state === 'idle' || root?.state === 'done') {
          this.setState(ROOT_AGENT_ID, 'thinking', activity)
          this.emit({ type: 'run.status', runId: this.ctx.run.id, status: 'running' })
        }
      }
      return input = userInput(body, images)
    }
    const submit = async (defer: () => boolean): Promise<void> => {
      check()
      if (defer()) return
      if (info?.server !== this.server || (isolated && this.restarting)) throw new Error('The Codex thread is no longer available.')
      const turnId = this.activeTurn.get(threadId)
      if (turnId) {
        if (opts.verifyEvidence) {
          if (!await opts.verifyEvidence()) throw new Error('Project evidence changed before the report could start.')
          check()
          if (defer()) return
          if (info?.server !== this.server) throw new Error('The Codex thread is no longer available.')
        }
        firstTurn?.authorize()
        // Check at dispatch, before consuming host notes and outside the RPC's fallback handler.
        opts.checkDelivery?.()
        const input = prepareInput()
        submitted = true
        try {
          await this.server.request(METHOD.turnSteer, { threadId, input, expectedTurnId: turnId })
          acceptReportFirstTurn(firstTurn)
          return
        } catch (e) {
          if (this.ending || held()) throw e
          check()
          this.log('info', `Could not steer the running turn (${(e as Error).message}).`)
        }
      }
      const staffedEffort = this.threadEffort.get(threadId)
      // A live root effort change (setEffort) goes on every later root turn/start, after the first turn's own effort.
      const rootEffort = threadId === this.rootThreadId && this.rootEffortOverride ? { effort: this.rootEffortOverride } : {}
      // A live permission mode switch reaches Codex's side here: turn/start's policy fields hold "for this turn and subsequent turns".
      const temp = this.policyPending.has(threadId) ? await this.readWorkspaceTemp() : TEMP_EXCLUDED
      if (opts.verifyEvidence && !await opts.verifyEvidence())
        throw new Error('Project evidence changed before the report could start.')
      // A steer may have missed the ending turn. Release the FIFO before waiting for a restart, since in-flight requests block it.
      check()
      if (defer()) return
      const pending = this.policyPending.get(threadId)
      const target = this.threads.get(threadId)?.policy
      const sentMode = this.policyMode.get(threadId) ?? this.liveMode
      const override = !pending || !target
        ? {}
        : pending === POLICY_UNKNOWN
          ? fullPolicyOverride(target, this.overrideWritableRoots(), temp)
          : policyOverride(pending, target, this.overrideWritableRoots(), temp)
      let res: unknown
      firstTurn?.authorize()
      opts.checkDelivery?.()
      const input = prepareInput()
      if (info && firstTurn) info.firstTurn = firstTurn
      submitted = true
      const server = this.server
      if (info) info.startUnconfirmed = true
      try {
        res = await server.request(METHOD.turnStart, { threadId, input, ...(staffedEffort ? { effort: staffedEffort } : {}), ...extra, ...rootEffort, ...override, ...(threadId === this.rootThreadId && this.rootModelOverride ? { model: this.rootModelOverride } : {}) })
      } catch (e) {
        const retired = this.retiredReportThreads.get(threadId)
        if (e instanceof CodexRpcError && info) {
          info.startUnconfirmed = false
          if (this.userStopped.get(info.agentId)?.awaitingEnd && !this.activeTurn.has(threadId)) this.userStopped.delete(info.agentId)
          if (retired?.server === server && retired.interrupts.size === 0) this.unsubscribeRetiredReport(threadId, retired)
        }
        if (retired?.server === server) throw SEND_INTERRUPTED
        // Codex may have applied the override even though OrgAI saw a failure (a timeout): unknown until one succeeds.
        if (Object.keys(override).length > 0) this.policyUnknown(threadId, sentMode)
        if (firstTurn && !firstTurn.accepted && e instanceof Error && !(e instanceof CodexRpcError) &&
            /^turn\/start timed out after \d+ s$/.test(e.message)) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 1000)
            firstTurn.acceptanceWaiter = () => {
              clearTimeout(timer)
              resolve()
            }
          })
          delete firstTurn.acceptanceWaiter
        }
        throw e
      } finally {
        if (info && firstTurn) delete info.firstTurn
      }
      const id = parseTurnId(res)
      const retired = this.retiredReportThreads.get(threadId)
      if (retired?.server === server) {
        if (id) this.cancelRetiredTurn(threadId, id, retired)
        throw SEND_INTERRUPTED
      }
      if (isolated && (this.ending || isolated.server !== this.server || this.threads.get(threadId) !== isolated)) {
        throw new Error('The isolated report thread is no longer available.')
      }
      if (pending && target) this.settlePolicy(threadId, target, sentMode)
      if (id) {
        acceptReportFirstTurn(firstTurn)
        this.trackTurnStart(threadId, id)
      }
      // A report runs again: a lead waiting in 'waiting-children' is active again and merges at its next finish.
      if (info && !this.reportStopped(info.agentId)) this.noteResumed(info.agentId)
    }
    const attempt = async (): Promise<void> => {
      let deferred: Promise<void> | undefined
      const defer = (): boolean => {
        if (beforeRestart || isolated) return false
        const queue = this.restartSends.get(threadId)
        const idleRestart = !this.activeTurn.size && (this.mcpRestartPending || this.rosterRestartPending)
        if (!queue && !this.restarting && !idleRestart) return false
        const sends = queue ?? []
        deferred = new Promise<void>((resolve, reject) => {
          sends.push({
            dispatch: () => { void attempt().then(resolve, reject) },
            cancel: (held) => reject(held ? heldError() : SEND_ENDED),
            restartPriority: opts.restartPriority
          })
        })
        this.restartSends.set(threadId, sends)
        return true
      }
      if (this.restarting && !this.stopPending(info?.agentId ?? ROOT_AGENT_ID)) {
        check()
        if (defer()) return deferred
      }
      await this.serialized(threadId, async () => {
        for (;;) {
          try {
            await submit(defer)
            return
          } catch (e) {
            if (!(e instanceof ReportStopPending)) throw e
            await e.settled
          }
        }
      })
      return deferred
    }
    return attempt().then(() => {
      for (const delivered of onDelivered) delivered()
    }, (error: unknown) => {
      // Once a request could have reached Codex, main must treat this as an ordinary delivery failure.
      if (submitted && error instanceof PeerDeliveryHeld) throw SEND_INTERRUPTED
      throw error
    })
  }

  /**
   * Queue a harness message for the orchestrator; it starts a new turn if the orchestrator is idle. The transcript
   * row is a harness row (`summary` as its text and the full message in `detail` when a summary is given), except for
   * `agentMessage` deliveries: those carry another agent's words and stay unmarked, like Claude's native SendMessage.
   */
  private notifyOrchestrator(text: string, activity = 'Integrating a report…', opts: ThreadSendOptions & { transcript?: boolean; summary?: string; agentMessage?: boolean } = {}): void {
    // Notices about the user's own changes that waited for the next message ride on a harness message (their rows are
    // written already); another agent's words stay as they are.
    this.sendToRoot(text, activity, { ...opts, hostNotes: !opts.agentMessage }).catch((e: Error) => {
      if (e !== ROOT_DROPPED && (e !== SEND_INTERRUPTED || !opts.onHeld)) this.log('warn', `Could not deliver a harness message to the orchestrator: ${this.redact(e?.message ?? String(e))}`)
    })
    this.noteActivity('message')
  }

  /** notifyOrchestrator's work, returning the real send promise (it rejects when the message did not reach the root thread). */
  private sendToRoot(text: string, activity = 'Integrating a report…', opts: ThreadSendOptions & { transcript?: boolean; summary?: string; agentMessage?: boolean } = {}): Promise<void> {
    if (opts.transcript !== false) {
      this.transcript(
        ROOT_AGENT_ID,
        { kind: 'system', text: opts.summary ?? text, ...(opts.summary ? { detail: text } : {}) },
        opts.agentMessage ? undefined : { source: 'harness' }
      )
    }
    if (!this.rootThreadId) {
      this.log('warn', 'A harness message for the orchestrator was dropped: the root thread does not exist yet.')
      return Promise.reject(ROOT_DROPPED)
    }
    return this.sendToThread(this.rootThreadId, text, undefined, {}, { ...opts, activity })
  }

  private trackTurnStart(threadId: string, turnId: string): void {
    if (this.completedTurns.has(turnId)) return
    this.activeTurn.set(threadId, turnId)
    const info = this.threads.get(threadId)
    if (this.ctx.connection?.reportServerFallback && info && (info.agentId !== ROOT_AGENT_ID || this.ctx.bridgedChild) &&
        this.reportRecovery.get(threadId)?.turnId !== turnId) this.reportRecovery.set(threadId, { turnId })
    if (!info?.startUnconfirmed) return
    info.startUnconfirmed = false
    const stop = this.userStopped.get(info.agentId)
    if (!this.ending && stop?.awaitingEnd) void this.interruptPendingStop(threadId, turnId, stop)
  }

  private async interruptPendingStop(threadId: string, turnId: string, stop: StoppingTurn): Promise<void> {
    if (stop.interruptInFlight) return
    stop.interruptInFlight = true
    try {
      await this.server.request(METHOD.turnInterrupt, { threadId, turnId })
    } catch (e) {
      this.log('warn', `Report stop still pending: ${(e as Error).message}`)
    } finally {
      delete stop.interruptInFlight
    }
  }

  private async interruptAll(): Promise<void> {
    if (!this.server) return
    if (!this.ending && [...this.userStopped.values()].some((stop) => stop.awaitingEnd))
      this.log('warn', 'A report stop is still pending.')
    const pending = [...this.activeTurn].map(([threadId, turnId]) =>
      Promise.race([this.server.request(METHOD.turnInterrupt, { threadId, turnId }).catch((e: Error) => this.log('warn', `Interrupt failed: ${e.message}`)), new Promise((r) => setTimeout(r, 2000))])
    )
    await Promise.all(pending)
  }

  // ---------- start ----------

  /**
   * The thread policy for a role, derived from the project's mode read now (so the MCP restart re-derives it). With
   * reference folders (read live; an unreadable list counts as having some) bypass and auto are downgraded so writes
   * outside the workspace still reach onFileApproval (codexProtocol.ts policyFor); one run warning says so.
   */
  private policyFor(role: Role, mode: PermissionMode = this.ctx.project.permissionMode): PolicyChoice {
    const base = { writes: canWrite(role), setupLike: this.setupLike, quick: !!this.ctx.run.quick, setupWrites: typeof this.ctx.run.buildWorkspace === 'string' }
    if (!this.hasReferenceFolders()) return policyFor(mode, base)
    const choice = policyFor(mode, { ...base, referenceFolders: true })
    const plain = policyFor(mode, base)
    if (!this.warnedReferencePolicy && (plain.sandbox !== choice.sandbox || plain.approvalsReviewer !== choice.approvalsReviewer)) {
      this.warnedReferencePolicy = true
      this.log('warn', plain.sandbox === 'danger-full-access' ? 'Reference folders keep this Codex run asking before writes outside the project.' : "Reference folders turn off Codex's auto reviewer for this run; OrgAI decides each approval.")
    }
    return choice
  }

  private hasReferenceFolders(): boolean {
    if (!this.ctx.referenceDirectories) return false
    try {
      return this.ctx.referenceDirectories().some((r) => typeof r === 'string' && r.length > 0)
    } catch {
      return true
    }
  }

  private toolsFor(role: Role, isRoot: boolean): { specs: DynamicToolSpec[]; names: string[] } {
    return codexToolsFor(this.harness, role, isRoot, { setupLike: this.setupLike })
  }

  private instructionsFor(role: Role, isRoot: boolean): string {
    const isSetup = this.setupLike
    const hasSkillTool = this.harness.some((t) => t.name === SKILL_HARNESS_TOOLS.load)
    const skills = hasSkillTool && !isSetup ? (this.ctx.skills?.() ?? []).filter((s) => s.roleIds.includes(role.id)).map((s) => ({ name: s.name, description: s.description })) : []
    // Engagements: the approved engagement document, read at prompt-build time (each new thread re-reads it).
    const engagementDocument = this.ctx.engagementDocument?.()
    // Constant for the run (RunManager computes it once), so every thread's instructions carry the same index.
    const knowledgeBrief = this.ctx.knowledgeBrief?.()
    // spawnFiles: spawn_report takes `files` (contextPack.ts); only where a pack can be inlined (contextPackRefusal).
    const base = buildRolePrompt(role, this.ctx.roles, this.ctx.project, { isSetup, projectMap: isRoot && !!this.ctx.projectMap, sessionLoop: isRoot && !!this.ctx.sessionLoop, isolation: this.isolation, ...(this.cliReads ? { cliReads: true } : {}),...(this.ctx.run.overrides?.strictDelegation ? { strictDelegation: true } : {}), ...(this.ctx.staffingGoal ? { staffingGoal: this.ctx.staffingGoal } : {}), ...(this.ctx.run.quick ? { quick: this.ctx.run.quick } : {}), ...(this.ctx.run.team ? { team: this.ctx.run.team } : {}), ...(this.ctx.allowedDirectories?.().length ? { allowedDirectories: this.ctx.allowedDirectories() } : {}), ...(this.ctx.referenceDirectories?.().length ? { referenceDirectories: this.ctx.referenceDirectories() } : {}), ...(engagementDocument ? { engagementDocument } : {}), ...(knowledgeBrief ? { knowledgeBrief } : {}), ...(this.ctx.todos && !this.ctx.bridgedChild ? { todos: true } : {}), ...(skills.length ? { skills, skillTool: 'load_skill' as const } : {}), ...this.bridgeFlags(), ...(contextPackRefusal(this.ctx.run, isSetup) ? {} : { spawnFiles: true }) })
    const { names } = this.toolsFor(role, isRoot)
    const notes = codexToolNotes(names, { renamedPlanTool: names.includes('orgai_update_plan'), nativeRule: !this.nativeAgentsOff })
    const parts = [base]
    if (isSetup && isRoot && this.ctx.run.kind === 'setup') parts.push(SETUP_TOOLS_INSTRUCTIONS)
    if (notes) parts.push(notes)
    return parts.join('\n\n')
  }

  private threadParams(role: Role, isRoot: boolean, cwd: string, parentModel?: string, modelOverride?: string, isolatedTools?: DynamicToolSpec[]): Record<string, unknown> {
    const own = codexModelFor(role.model, this.ctx.connection)
    if (!own && typeof role.model === 'string' && role.model.trim() && !validModelId(role.model.trim())) {
      this.log('warn', `Ignoring the invalid model of ${String(role.name).replace(/[^ -~]/g, "?").slice(0, 80)}; it uses the ${parentModel ? "parent's" : 'default'} model.`)
    }
    const model = modelOverride ?? own ?? (validModelId(parentModel) ? parentModel : undefined)
    if (isolatedTools) {
      return {
        cwd,
        ...(model ? { model } : {}),
        ephemeral: true,
        isolatedDynamicTools: true,
        environments: [],
        approvalPolicy: ISOLATED_POLICY.approvalPolicy,
        approvalsReviewer: 'user',
        sandbox: ISOLATED_POLICY.sandbox,
        baseInstructions: 'You are an OrgAI specialist. Use the brief, attached evidence, and messages sent to you to prepare your report.',
        developerInstructions: role.prompt.trim(),
        dynamicTools: isolatedTools
      }
    }
    const policy = this.policyFor(role)
    const mcpScope = this.mcpScopeFor(role)
    return {
      cwd,
      ...(model ? { model } : {}),
      approvalPolicy: policy.approvalPolicy,
      sandbox: policy.sandbox,
      approvalsReviewer: policy.approvalsReviewer ?? 'user',
      developerInstructions: this.instructionsFor(role, isRoot),
      dynamicTools: this.toolsFor(role, isRoot).specs,
      ...(mcpScope ? { config: mcpScope } : {}),
      serviceName: ORGAI_SERVICE
    }
  }

  /**
   * The per-thread config that keeps a role's requests to the MCP servers it is granted. One app-server advertises every
   * launched server's tools to every thread; the grant (mcpServersForRole, the same rule mcpCallDenial applies to the root
   * and to reports alike) is otherwise only checked when a tool is called. A report on a project with nine servers sent about
   * 365 tool definitions (440 KiB) in every request, which the gateway's smaller models answered with server_error.
   * ORGAI_CODEX_MCP_SCOPE=0 turns this off.
   */
  private mcpScopeFor(role: Role): Record<string, string | boolean> | undefined {
    if (process.env.ORGAI_CODEX_MCP_SCOPE === '0' || this.mcpScopeRejected || !this.launchedServers.length) return undefined
    const scope = mcpScopeConfig(this.launchedServers, (spec) => mcpServersForRole({ mcpServers: [spec] }, role).length > 0)
    if (!this.mcpScopeLogged.has(role.slug)) {
      this.mcpScopeLogged.add(role.slug)
      const kept = this.launchedServers.filter(({ spec }) => mcpServersForRole({ mcpServers: [spec] }, role).length > 0).map(({ spec }) => spec.name)
      const off = this.launchedServers.length - kept.length
      if (off > 0) this.log('info', `${role.name}: its tools include only the MCP servers its role is granted (${kept.join(', ') || 'none'}); ${off} other${off === 1 ? '' : 's'} left out of its requests.`)
    }
    return scope
  }

  /** Start or resume with an explicit reviewer, including when falling back from the auto reviewer. */
  private async startThread(params: Record<string, unknown>, method: string = METHOD.threadStart, authorize?: () => void): Promise<{ threadId: string; model?: string }> {
    this.threadStarts += 1
    try {
      const started = await this.startThreadNow(params, method, authorize)
      if (params.isolatedDynamicTools !== true && typeof params.developerInstructions === 'string') this.sentInstructions.set(started.threadId, params.developerInstructions)
      return started
    } finally {
      this.threadStarts -= 1
      if (this.threadStarts === 0) {
        // The caller binds the thread right after this returns; whatever is still unbound after that is foreign.
        setImmediate(() => {
          if (this.threadStarts === 0) this.flushHeld()
          this.wakeBindWaiters()
          void this.maybeRestartForMcp()
        })
      }
    }
  }

  private async startThreadNow(params: Record<string, unknown>, method: string, authorize?: () => void): Promise<{ threadId: string; model?: string }> {
    const isolated = params.isolatedDynamicTools === true
    const resuming = method === METHOD.threadResume
    const requestParams = resuming ? { ...params, excludeTurns: true } : params
    let res: unknown
    // Codex discovers skills itself (repo .agents/skills, the user's and the admin folders); OrgAI hands out only the
    // granted ones through load_skill. Isolated startup already excludes native skills and their instructions.
    if (!isolated && typeof params.cwd === 'string') {
      const lock = await lockNativeSkills((m, p) => this.server.request(m, p), params.cwd)
      if (lock.error || lock.failed || lock.skipped) {
        this.log('warn', `Codex native skills could not all be disabled (${lock.error ?? `${lock.failed} failed, ${lock.skipped} over the limit`}); the agent may see skills the role was not granted.`)
      }
    }
    const send = async (sent: Record<string, unknown>): Promise<unknown> => {
      authorize?.()
      try {
        return await this.server.request(method, sent)
      } catch (e) {
        if (isolated || !(e instanceof CodexRpcError) || params.approvalsReviewer !== 'auto_review') throw e
        this.log('warn', `Codex rejected the auto reviewer (${e.message}); routing approvals through OrgAI.`)
        authorize?.()
        return await this.server.request(method, { ...sent, approvalsReviewer: 'user' })
      }
    }
    try {
      res = await send(requestParams)
    } catch (e) {
      // Fail open: a rejected per-role MCP scope must never cost a thread. Start it with every server, as before the scope,
      // and leave the scope off for the rest of this run so the same rejection is not repeated.
      if (isolated || !(e instanceof CodexRpcError) || requestParams.config === undefined || !/mcp_servers/i.test(e.message)) throw e
      this.mcpScopeRejected = true
      this.log('warn', `Codex rejected the per-role MCP scope (${this.redact(e.message)}); this thread starts with every MCP server and the scope stays off for this run.`)
      const { config: _scope, ...unscoped } = requestParams
      res = await send(unscoped)
    }
    const parsed = parseThreadResult(res)
    if (!parsed) throw new Error(`${method} returned no thread id`)
    if (resuming && parsed.threadId !== params.threadId) throw new Error('Codex returned a different thread during resume.')
    if (!resuming && (this.threads.has(parsed.threadId) || this.retiredReportThreads.has(parsed.threadId))) throw new Error('Codex returned an already bound thread during startup.')
    if (isolated && !confirmsIsolatedThread(res)) {
      this.unsubscribeReportThread(this.server, parsed.threadId)
      throw new Error('Codex did not confirm the isolated thread policy. The report was not started.')
    }
    return parsed
  }

  private bindThread(threadId: string, agentId: string, policy: PolicyChoice, isolatedTools?: readonly string[]): void {
    if (this.threads.has(threadId)) throw new Error('Codex returned an already bound thread during startup.')
    this.threads.set(threadId, { agentId, policy, server: this.server, isolatedTools })
    if (!isolatedTools) this.threadModes.set(threadId, this.modesInForce())
    this.agentThread.set(agentId, threadId)
    this.flushHeld(threadId)
    this.wakeBindWaiters()
  }

  private createServer(launch: LaunchConfig): CodexServerLike {
    let created: CodexServerLike | undefined
    let mcpRedirectWarned = false
    const options: CodexAppServerOptions = {
      cwd: this.ctx.project.path,
      env: launch.env,
      config: launch.config,
      // startServer holds this home's start lock around the whole start (lockedStart).
      startLockHeld: true,
      redact: this.gatewaySecrets,
      onStderr: (line) => {
        if (safeMcpRedirectError(line)) {
          if (!mcpRedirectWarned && created === this.server && !this.ending) {
            mcpRedirectWarned = true
            this.log('warn', 'Codex blocked an MCP HTTP redirect to a different origin. Check the named MCP startup warnings in this run to identify the affected service, then verify its endpoint and sign-in in Tools and services.')
          }
          return
        }
        // The CLI's tracing output is chatty; only surface real problems.
        if ((line.includes('Model metadata for `') && line.includes('not found. Defaulting to fallback metadata;')) ||
          (line.includes('Unknown model ') && line.includes(' is used. This will use fallback model metadata.'))) {
          if (this.metadataWarned) return
          this.metadataWarned = true
          this.log('warn', `codex: ${line.slice(0, 300)}`)
          this.log('warn', 'Codex is using fallback model metadata. The exact configured model ID is unchanged; this warning alone does not mean the model is unavailable. Ask the proxy administrator for authoritative Codex model catalog metadata (model_catalog_json); OrgAI does not invent model capabilities or context limits.')
          return
        }
        if (/\b(error|fatal|panic)\b/i.test(line)) this.log('warn', `codex: ${line.slice(0, 300)}`)
      },
      // Codex chosen through ORGAI_CODEX_PATH outside the tested version (cli-standalone 6.2): one run warning, not one
      // per app-server restart.
      onWarning: (message) => {
        if (this.versionWarned) return
        this.versionWarned = true
        this.log('warn', message)
      },
      // Codex's built-in multi-agent tools off through the model catalog (fails open: one warning, the prompt keeps its
      // fallback sentence and the native-item strikes stay in force).
      // After Codex refused to start with it, never again in this session.
      ...(this.nativeCatalogRejected ? {} : { prepareConfig: catalogPreparer(this.options, () => this.namedModels(), (r) => this.onNativeCatalog(r, created)) })
    }
    const server = this.options.createServer ? this.options.createServer(options) : new CodexAppServer(options)
    created = server
    if (!this.gatewaySecrets.length) return server
    const request = server.request.bind(server)
    server.request = async <T>(...args: Parameters<CodexServerLike['request']>): Promise<T> => {
      try { return await request(...args) as T }
      catch (error) {
        if (error instanceof CodexRpcError) throw new CodexRpcError(error.method, this.scrubGateway(error.error) as typeof error.error)
        if (error instanceof Error) {
          error.message = this.scrubGateway(error.message) as string
          if (error.stack) error.stack = this.scrubGateway(error.stack) as string
        }
        throw error instanceof Error ? error : this.scrubGateway(error)
      }
    }
    return server
  }

  /**
   * Create, adopt (assign and wire) and start an app-server, one start at a time per Codex home (lockedStart). When a
   * start with the catalog override in effect fails:
   * - with a transient text (catalogStartFailure: Codex's sqlite start race) it is started once more WITH the override;
   * - otherwise (or when that retry fails too) once more without it, and the session drops the override (the prompt
   *   keeps the fallback sentence). The catalog is rejected for the process (rejectNativeCatalog, never deleted) only
   *   when that start without it succeeds and the failure text names the catalog or the configuration; otherwise the
   *   next session offers it again.
   * One warning per session says which case happened. A failure without the override, or after the fallback, is thrown.
   */
  private async startServer(launch: LaunchConfig, adopt: (server: CodexServerLike) => void): Promise<CodexServerLike> {
    let failure: { path: string; text: string; reason: string } | undefined
    let transientRetried = false
    for (;;) {
      const server = this.createServer(launch)
      adopt(server)
      this.retryableStart = server
      try {
        await lockedStart(server, launch.env, this.options.clientVersion)
      } catch (e) {
        const catalog = this.catalogOf.get(server)
        if (!catalog || this.ending) throw e
        this.unwire()
        server.close()
        failure = { path: catalog, text: startFailureText(e, server), reason: startFailureReason(e) }
        if (!transientRetried && catalogStartFailure(failure.text) === 'transient') transientRetried = true
        else {
          this.nativeCatalogRejected = true
          this.nativeAgentsOff = false
        }
        continue
      } finally {
        if (this.retryableStart === server) this.retryableStart = undefined
      }
      if (failure) this.noteCatalogStartRecovery(failure, this.catalogOf.has(server))
      return server
    }
  }

  /** The app-server started after a failed start with the catalog override: one warning per session naming the case. */
  private noteCatalogStartRecovery(failure: { path: string; text: string; reason: string }, withCatalog: boolean): void {
    const rejected = !withCatalog && catalogStartFailure(failure.text) === 'catalog'
    if (rejected) rejectNativeCatalog(failure.path)
    if (this.nativeCatalogStartWarned) return
    this.nativeCatalogStartWarned = true
    const still = "Agents still see Codex's built-in multi-agent tools and are told to delegate with spawn_report."
    if (withCatalog) this.log('warn', `Codex did not start on the first try (${failure.reason}); it was started again with the model catalog override, which stays in effect.`)
    else if (rejected) this.log('warn', `Codex did not start with the model catalog override (${failure.reason}); it was started again without it, and the catalog is not used again until OrgAI restarts. ${still}`)
    else this.log('warn', `Codex did not start with the model catalog override (${failure.reason}); it was started again without it for this session (the failure does not name the catalog, so later sessions use it again). ${still}`)
  }

  /** Every concrete model id this run names (roles and the connection's tier mapping): the catalog override checks them. */
  private namedModels(): string[] {
    const { connection } = this.ctx
    const bridged = this.bridgedRoles()
    const roleModels = this.ctx.roles.filter((role) => !bridged.some((entry) => entry.roleId === role.id)).map((role) => role.model)
    const ids = [...roleModels, ...Object.values(connection?.tierModels ?? {})].map((model) => codexModelFor(model, connection))
    return [...new Set(ids.filter((m): m is string => !!m))]
  }

  private onNativeCatalog(r: NativeCatalogResult, server: CodexServerLike | undefined): void {
    this.nativeAgentsOff = r.status === 'written' || r.status === 'cached'
    if (server && (r.status === 'written' || r.status === 'cached')) this.catalogOf.set(server, r.path)
    if (this.nativeAgentsOff) this.log('info', `Codex: built-in multi-agent tools off (model catalog ${r.status === 'cached' ? 'reused' : 'written'}, ${r.ms} ms)`)
    else if (r.status === 'skipped') this.log('info', `Codex: model catalog override skipped (${r.reason}); agents are told to delegate with spawn_report.`)
    else if (r.status === 'failed' && !this.nativeCatalogWarned) {
      this.nativeCatalogWarned = true
      this.log('warn', `Codex's built-in multi-agent tools could not be switched off (${r.reason}); agents still see them and are told to delegate with spawn_report.`)
    }
  }

  private buildLaunch(servers: Parameters<typeof buildLaunchConfig>[1], opts: Parameters<typeof buildLaunchConfig>[2]): LaunchConfig | Promise<LaunchConfig> {
    const connection = this.ctx.connection
    if (connection && !isBuiltinConnectionId(connection.connection) && connection.codexAuth === 'apiKey' && connection.apiKey && connection.openaiBaseUrl) {
      if (!this.toolGateway) {
        const logFailure = gatewayFailureLogger((line) => this.log('warn', line))
        const notifyUser = upstreamErrorEventNotifier((line) => this.log('warn', line), connection.name)
        const stopped = () => this.ending || this.limited || this.continuation.isHeld() || this.ctx.assignmentCurrent?.() === false
        const current = (threadId?: string) => {
          const thread = threadId && this.threads.get(threadId)
          if (!thread || !threadId || thread.server !== this.server || this.restarting || !this.activeTurn.has(threadId) ||
              this.retiredReportThreads.has(threadId) || this.reportStopped(thread.agentId) || this.stopPending(thread.agentId)) return false
          const agent = this.agents.get(thread.agentId)
          return !!agent && agent.state !== 'done' && agent.state !== 'error'
        }
        const selected = (model: string, threadId?: string) => {
          const thread = threadId && this.threads.get(threadId)
          if (!thread || !current(threadId)) throw SEND_INTERRUPTED
          const agent = this.agents.get(thread.agentId)!
          const report = threadId && this.reportRecovery.get(threadId)
          if (threadId && report && report.switched) {
            report.switched = model
            this.restoreReportModel.add(threadId)
          }
          if (agent.model === model) return
          agent.model = model
          // A bridged report also calls its local lead "root". Its temporary server-error
          // choice belongs to this turn only and must not replace the next turn's requested model.
          if (thread.agentId === ROOT_AGENT_ID && !(report && report.switched)) this.rootModelOverride = model
          this.upsert(agent)
        }
        const reportPolicy = this.ctx.gatewayBudget
        const reportOptions = connection.reportServerFallback && reportPolicy?.reportAlternative ? {
          onReportServerError: (model: string, threadId: string, canReplay: boolean) => {
            const state = this.reportRecovery.get(threadId)
            if (!state || !current(threadId) || stopped()) return
            if (!canReplay) state.blocked = true
            if (state.blocked || state.switched || state.turnId !== this.activeTurn.get(threadId)) return
            if (state.failedModel !== model) {
              state.failedModel = model
              state.retried = false
              this.log('warn', 'A delegated Codex request returned server_error before any output. Waiting for the Codex retry.')
              return
            }
            if (!state.retried) return
            state.blocked = true
            const next = reportPolicy.reportAlternative!(connection, model)
            if (!next) return
            state.switched = next
            selected(next, threadId)
            return next
          },
          reportModel: (model: string, threadId: string) => {
            const state = this.reportRecovery.get(threadId)
            if (state && !state.switched && this.restoreReportModel.has(threadId) && current(threadId) && connection.models?.includes(model)) {
              // The previous turn's private override no longer applies. Attribute new usage to the wire model.
              selected(model, threadId)
              this.restoreReportModel.delete(threadId)
            }
            if (!state?.switched || state.failedModel !== model) return
            if (!current(threadId) || stopped() || !reportPolicy.reportAlternative!(connection, model, state.switched)) throw SEND_INTERRUPTED
            return state.switched
          },
          onResponseProgress: (threadId: string) => {
            const state = this.reportRecovery.get(threadId)
            if (state) state.blocked = true
          }
        } : {}
        this.toolGateway = startCodexToolGateway(connection.openaiBaseUrl, connection.apiKey, {
          onFailure: (info) => { logFailure(info); notifyUser(info) },
          ...gatewayBudgetOptions(this.ctx, stopped, selected, current),
          ...reportOptions
        })
      }
      return this.toolGateway.then(gateway => {
        this.gatewaySecrets = [gateway.baseUrl, new URL(gateway.baseUrl).pathname.slice(1)]
        if (this.ending) { gateway.close(); throw new Error('Session ended.') }
        const launch = buildLaunchConfig({ ...connection, openaiBaseUrl: gateway.baseUrl }, servers, opts)
        launch.summary = launch.summary.map(line => line.startsWith('provider orgai ->') ? 'provider orgai through the tool-name gateway (API key from the environment)' : line)
        return launch
      })
    }
    return buildLaunchConfig(connection, servers, opts)
  }

  private wire(server: CodexServerLike): void {
    this.unsubscribers.push(server.onNotification((method, params) => {
      if (server === this.server && !this.ending) this.onNotification(method, params)
    }))
    server.onServerRequest(async (method, params) => {
      if (server !== this.server || this.ending) throw new Error('This Codex server is no longer active.')
      return this.onServerRequest(method, params)
    })
    this.unsubscribers.push(
      server.onExit((code, error) => {
        // A first start with the catalog override that dies is retried without it (startServer).
        if (this.restarting || this.ending || (server === this.retryableStart && this.catalogOf.has(server))) return
        const message = error?.message ?? codexExitMessage(code, server.stderrTail?.())
        this.fail(message)
      })
    )
  }

  private unwire(): void {
    for (const u of this.unsubscribers.splice(0)) u()
  }

  /** The run ended because the process died or startup failed. */
  private fail(raw: string): void {
    if (this.ended) return
    // The text also becomes the root's activity and the run's error (run.status), not only a log line.
    const message = this.redact(raw)
    this.log('error', message)
    this.setState(ROOT_AGENT_ID, 'error', message.slice(0, 80))
    this.endRun(message)
  }

  private endRun(error?: string, paused?: { reason: string }): void {
    if (this.ended) return
    this.ended = true
    this.ending = true
    this.cancelParkedSends(false)
    this.continuation.dispose()
    this.wakeReportWaiters('all', 'interrupted')
    this.partial.clearAll()
    for (const a of this.agents.values()) {
      if (a.state !== 'done' && a.state !== 'error') {
        a.state = 'done'
        a.endedAt = Date.now()
        this.upsert(a)
      }
    }
    // Paused for the user (never auto-resumed, no pausedUntil): the run waits for their next message.
    if (paused) this.emit({ type: 'run.status', runId: this.ctx.run.id, status: 'paused', pauseReason: paused.reason, autoResume: false })
    else this.emit(error ? { type: 'run.status', runId: this.ctx.run.id, status: 'error', error } : { type: 'run.status', runId: this.ctx.run.id, status: 'finished' })
    this.server?.close()
    if (this.toolGateway) void this.toolGateway.then(gateway => gateway.close(), () => {})
    this.closeSignal()
    // Nothing is pending any more (busyWith answers null once ended): a lead left waiting on its own work is looked at again.
    for (const a of this.agents.values()) if (this.integrator.worktreeOf(a.id)?.status === 'waiting-children') this.recheckLead(a.id)
  }

  private async run(): Promise<void> {
    const { ctx } = this
    const generation = this.interruptGeneration
    const runId = ctx.run.id
    this.newAgent(ROOT_AGENT_ID, this.root, { state: 'thinking', activity: 'Reading your request…', parentId: null })
    if (ctx.resumeSessionId) this.transcript(ROOT_AGENT_ID, { kind: 'system', text: `Continued from run ${ctx.run.resumedFrom ?? ctx.resumeSessionId}` }, { source: 'harness' })
    this.transcript(ROOT_AGENT_ID, userBlock(ctx.prompt, ctx.images))

    try {
      let firstMessage = composeFirstMessage(ctx.prompt, firstMessageHiddenContext(withRootStaffingBrief(ctx), (m) => this.log('warn', m)))
      if (this.isolation) {
        const leftover = await this.integrator.start()
        if (leftover) firstMessage += `\n\n---\n${leftover}`
      }
      const servers = withoutControlEnv(ctx.resolvedMcpServers ? await ctx.resolvedMcpServers() : [])
      this.noteMcpSecrets(servers)
      const writableRoots = codexWritableRoots(ctx)
      const launch = this.buildLaunch(servers, { ...trustLaunchOpts(ctx), writableRoots, mcpApproval: this.mcpApprovalMode() })
      this.launch = launch instanceof Promise ? await launch : launch
      this.noteLaunchedMcp(servers, this.launch)
      this.launchWritableRoots = writableRoots
      for (const s of this.launch.skipped) this.log('warn', `MCP server ${s.name} was skipped: ${s.reason}`)
      for (const line of this.launch.summary) this.log('info', `Codex: ${line}`)
      await this.startServer(this.launch, (server) => {
        this.server = server
        this.wire(server)
      })
      // End session during the start (the version check, the handshake): no thread, no prompt to the model.
      if (this.ending) return
      this.readWorkspaceTempAtLaunch(this.server)

      const policy = this.policyFor(this.root)
      const params = this.threadParams(this.root, true, ctx.project.path)
      this.rootToolNames = this.toolsFor(this.root, true).names
      let started: { threadId: string; model?: string } | undefined
      if (ctx.resumeSessionId) {
        try {
          const { dynamicTools: _tools, serviceName: _service, ...resumeParams } = params
          void _tools
          void _service
          started = await this.startThread({ threadId: ctx.resumeSessionId, ...resumeParams }, METHOD.threadResume)
        } catch (e) {
          this.log('warn', `Could not resume Codex thread ${ctx.resumeSessionId} (${this.redact((e as Error)?.message ?? String(e))}); starting a new thread.`)
          this.transcript(ROOT_AGENT_ID, { kind: 'system', text: 'The earlier Codex conversation could not be resumed; this run starts a new one.' }, { source: 'harness' })
        }
      }
      if (!started) started = await this.startThread(params)
      this.rootThreadId = started.threadId
      this.bindThread(started.threadId, ROOT_AGENT_ID, policy)
      const rootAgent = this.agents.get(ROOT_AGENT_ID)!
      if (started.model) rootAgent.model = started.model
      this.upsert(rootAgent)
      this.emit({ type: 'run.status', runId, status: 'running', sessionId: started.threadId })
      this.log('info', `Codex thread ${started.threadId} started${started.model ? ` (${started.model})` : ''}`)

      const effort = this.turnEffort(this.root.effort)
      try {
        await this.sendToThread(started.threadId, firstMessage, ctx.images, effort, {
          beforeRestart: true,
          verifyEvidence:ctx.verifyAssignmentEvidence,
          checkDelivery: () => {
            if (ctx.assignmentCurrent?.() === false) throw new Error('The assignment was cancelled before the report could start.')
            ctx.beginAssignment?.(started.model)
          }
        }, generation)
      } catch (e) {
        if (e !== SEND_INTERRUPTED) throw e
        if (this.continuation.isHeld()) this.setState(ROOT_AGENT_ID, 'idle', INTERRUPTED_ACTIVITY)
      }
      for (const send of this.earlySends.splice(0)) send.dispatch(started.threadId)
      await this.closed
    } catch (e) {
      if (!this.ending) this.fail((e as Error).message ?? String(e))
    } finally {
      this.endRun()
      this.unwire()
    }
  }

  // ---------- notifications ----------

  private onNotification(method: string, params: unknown): void {
    for (const u of this.mapper.handle(method, params)) this.apply(u)
  }

  private apply(u: CodexUpdate, replayed = false): void {
    if (u.type === 'log') return this.log(u.level, u.message)
    if (u.type === 'mcpStartupFailure') return this.logMcpStartupFailure(u)
    const retired = this.retiredReportThreads.get(u.threadId)
    if (retired) {
      if (retired.server === this.server) {
        if (u.type === 'turnStarted' && u.turnId) this.cancelRetiredTurn(u.threadId, u.turnId, retired)
        else if (u.type === 'turnCompleted' && u.turnId) {
          this.completedTurns.add(u.turnId)
          if (retired.interrupts.has(u.turnId)) this.unsubscribeRetiredReport(u.threadId, retired)
        }
      }
      return
    }
    // Turn tracking first, for any thread (a replayed update was tracked when it first arrived).
    if (!replayed) {
      if (u.type === 'turnStarted' && u.turnId) {
        acceptReportFirstTurn(this.threads.get(u.threadId)?.firstTurn)
        this.trackTurnStart(u.threadId, u.turnId)
      } else if (u.type === 'turnCompleted') {
        const info = this.threads.get(u.threadId)
        if (info && this.userStopped.get(info.agentId)?.awaitingEnd) {
          const active = this.activeTurn.get(u.threadId)
          if (!u.turnId || this.completedTurns.has(u.turnId) || (active && active !== u.turnId)) return
          info.startUnconfirmed = false
        }
        if (u.turnId) this.completedTurns.add(u.turnId)
        if (this.activeTurn.get(u.threadId) === u.turnId || !u.turnId) this.activeTurn.delete(u.threadId)
      }
    }
    const agentId = this.agentOf(u.threadId)
    if (agentId === undefined) {
      // A thread OrgAI did not start. While a start is in flight it may be that one: hold the update and re-dispatch it.
      if (this.threadStarts > 0 && !replayed) {
        this.heldUpdates.push(u)
        return
      }
      this.applyForeign(u)
      return
    }
    if (this.reportStopped(agentId) && u.type !== 'turnCompleted' && u.type !== 'tokens') return
    const recovery = this.reportRecovery.get(u.threadId)
    if (recovery) {
      if (u.type === 'turnCompleted' && (!u.turnId || recovery.turnId === u.turnId)) this.reportRecovery.delete(u.threadId)
      else if (u.type === 'error' && recovery.failedModel && u.retryTurnId === recovery.turnId &&
          u.retryTurnId === this.activeTurn.get(u.threadId)) recovery.retried = true
      else if (u.type === 'text' || u.type === 'thinking' || (u.type === 'partial' && u.text) ||
               u.type === 'toolUse' || u.type === 'toolResult' || u.type === 'imageView' ||
               (u.type === 'tokens' && (u.input || u.output || u.cachedInput))) recovery.blocked = true
    }
    const agent = this.agents.get(agentId)
    // Output after a retried error is the next successful answer: one `ok` ends the streak.
    if (this.providerRetryAttempt > 0 && (u.type === 'text' || u.type === 'partial' || u.type === 'thinking' || u.type === 'toolUse' || (u.type === 'turnCompleted' && u.status === 'completed'))) {
      const attempt = this.providerRetryAttempt
      this.providerRetryAttempt = 0
      this.emit({ type: 'provider.retry', runId: this.ctx.run.id, attempt, ok: true })
    }
    switch (u.type) {
      case 'text':
        if (agent) {
          agent.lastText = u.text.slice(0, 200)
          this.upsert(agent)
        }
        this.transcript(agentId, { kind: 'text', text: u.text })
        return
      case 'partial':
        this.partial.set(agentId, u.text)
        return
      case 'imageView':
        this.transcript(agentId, { kind: 'media', media: imageViewMedia(u.path, this.cwdOf(agentId), this.ctx.project.path) })
        return
      case 'thinking':
        this.transcript(agentId, { kind: 'thinking', text: u.text })
        return
      case 'toolUse':
        this.transcript(agentId, { kind: 'tool_use', id: u.id, name: u.name, input: u.input })
        if (agent) countUsage(agent, 'toolCalls')
        if (agentId === ROOT_AGENT_ID) this.rootToolCalls++
        this.setState(agentId, u.state, u.activity)
        return
      case 'toolResult': {
        this.transcript(agentId, { kind: 'tool_result', toolUseId: u.toolUseId, content: u.content, ...(u.parts ? { parts: u.parts } : {}), isError: u.isError })
        this.noteArchitectureEdit(agentId, u.toolUseId)
        if (agent && agent.state !== 'done' && agent.state !== 'error') {
          const activity = (agentId === ROOT_AGENT_ID && !this.setupLike ? stepActivity(this.ctx.getPlan()) : undefined) ?? 'Thinking…'
          this.setState(agentId, 'thinking', activity)
        }
        return
      }
      case 'compacted':
        this.onCompacted(agentId, u.threadId)
        return
      case 'tokens':
        if (u.contextWindow) this.contextWindows.set(u.threadId, u.contextWindow)
        if (agent) {
          agent.inputTokens = u.input
          agent.outputTokens = u.output
          const model = agent.model ?? this.agents.get(ROOT_AGENT_ID)?.model ?? 'unknown'
          let tokens = {
            input: Math.max(0, u.input - u.cachedInput),
            output: u.output,
            cacheRead: Math.min(u.cachedInput, u.input),
            cacheWrite: 0
          }
          if (agentId === ROOT_AGENT_ID || this.ctx.connection?.budgetFallback || this.ctx.connection?.reportServerFallback) {
            const previous = agent.usage?.models.find((m) => m.model === model)?.tokens
            const total = tokens
            const prior = this.threadTokenTotals.get(u.threadId)
            tokens = {
              input: (previous?.input ?? 0) + Math.max(0, total.input - (prior?.input ?? 0)),
              output: (previous?.output ?? 0) + Math.max(0, total.output - (prior?.output ?? 0)),
              cacheRead: (previous?.cacheRead ?? 0) + Math.max(0, total.cacheRead - (prior?.cacheRead ?? 0)),
              cacheWrite: 0
            }
            this.threadTokenTotals.set(u.threadId, total)
          }
          setModelTokens(agent, model, tokens)
          const conn = this.ctx.connection
          const cost = ((agentId === ROOT_AGENT_ID && this.rootModelOverride) || conn?.budgetFallback || conn?.reportServerFallback) && conn?.pricing && !isBuiltinConnectionId(conn.connection)
            ? agent.usage?.models.reduce((sum, m) => {
              const price = priceFor(conn.pricing!, m.model)
              return sum + (price ? costFromPrice({ input: m.tokens.input, output: m.tokens.output, cacheRead: m.tokens.cacheRead, cacheCreation: m.tokens.cacheWrite }, price) : 0)
            }, 0)
            : this.estimateCost(agent, u)
          const moved = cost !== undefined && Math.abs(cost - agent.costUsd) > 1e-12
          if (moved) agent.costUsd = cost
          this.upsert(agent)
          if (moved) this.emit({ type: 'run.cost', runId: this.ctx.run.id, totalCostUsd: this.totalCost() })
        }
        return
      case 'turnStarted':
        // Before any approval of this turn is decided (its requests come after this notification).
        this.noteResumed(agentId)
        if (agent && (agent.state === 'idle' || agent.state === 'done')) {
          this.setState(agentId, 'thinking', 'Thinking…')
          if (agentId === ROOT_AGENT_ID) this.emit({ type: 'run.status', runId: this.ctx.run.id, status: 'running' })
        }
        return
      case 'turnCompleted': {
        this.partial.clear(agentId)
        if (agent) countUsage(agent, 'turns')
        const tag = this.nativeTag.get(u.threadId)
        if (tag) {
          this.nativeTag.delete(u.threadId)
          // A failed turn is the ordinary failure path; an interrupted or finished one was cut short by the strike.
          if (u.status !== 'failed' && !this.userStopped.has(agentId)) {
            this.nativeStrikeEnded(agentId, tag.strike, u)
            void this.maybeRestartForMcp()
            return
          }
        }
        if (agentId === ROOT_AGENT_ID) this.rootTurnCompleted(u)
        else this.childTurnCompleted(agentId, u)
        void this.maybeRestartForMcp()
        return
      }
      case 'nativeSpawn':
        this.onNativeSpawn(agentId, u)
        return
      case 'error':
        this.log(u.willRetry ? 'info' : 'warn', `Codex: ${u.message}${u.willRetry ? ' (retrying)' : ''}`)
        if (u.willRetry && agent) {
          countUsage(agent, 'retries')
          this.upsert(agent)
        }
        if (u.willRetry) {
          // The app-server reports neither an attempt number nor a delay: count the retried errors, send no nextTryAt, never the message.
          this.providerRetryAttempt += 1
          this.emit({ type: 'provider.retry', runId: this.ctx.run.id, attempt: this.providerRetryAttempt })
        } else this.providerRetryAttempt = 0
        if (u.usageLimit && !u.willRetry && this.threads.get(u.threadId)?.server === this.server) void this.onUsageLimit(u.threadId)
        return
    }
  }

  /**
   * Codex compacted an agent's thread: one log line, a transcript row on the root, agent.compacted for RunManager's
   * count, and the continuation's thrash guard (a compaction never nudges by itself).
   */
  private onCompacted(agentId: string, threadId: string): void {
    const agent = this.agents.get(agentId)
    const n = (this.compactionCounts.get(agentId) ?? 0) + 1
    this.compactionCounts.set(agentId, n)
    const name = agent?.name ?? agentId
    this.log('info', `Compaction ${n} of ${agentId === ROOT_AGENT_ID ? "the orchestrator's" : `${name}'s`} conversation (Codex).`)
    if (agentId === ROOT_AGENT_ID) this.transcript(agentId, { kind: 'system', text: `The conversation was compacted (${ordinal(n)} time).` }, { source: 'harness' })
    this.emit({ type: 'agent.compacted', runId: this.ctx.run.id, agentId, at: Date.now(), trigger: 'auto' })
    if (this.setupLike) return
    const contextWindow = this.contextWindows.get(threadId)
    this.continuation.compacted({ agentId, name, ...(agent?.model ? { model: agent.model } : {}), ...(contextWindow ? { contextWindow } : {}) })
    const context = agentId === ROOT_AGENT_ID && this.ctx.sessionLoop?.context()
    if (context) void this.steerRootWithHostNotice(`[OrgAI harness] Session specialist status (data): ${context}`, 'the specialist context after compaction')
  }

  /** An update of a thread that is not part of this run: never attributed to an agent. */
  private applyForeign(u: Extract<CodexUpdate, { threadId: string }>): void {
    switch (u.type) {
      case 'turnStarted':
        this.log('warn', `Thread ${u.threadId} is not part of this run's org chart; interrupting its turn.`)
        if (u.turnId && !this.foreignInterrupted.has(u.turnId)) {
          this.foreignInterrupted.add(u.turnId)
          void this.server?.request(METHOD.turnInterrupt, { threadId: u.threadId, turnId: u.turnId }).catch((e: Error) => this.log('warn', `Could not interrupt thread ${u.threadId}: ${e.message}`))
        }
        return
      case 'toolUse':
        this.log('info', `Foreign thread ${u.threadId} used ${u.name}.`)
        return
      case 'nativeSpawn':
        this.log('info', `Foreign thread ${u.threadId} used ${u.tool}.`)
        return
      case 'error':
        this.log('info', `Foreign thread ${u.threadId}: ${u.message}`)
        return
      default:
        return
    }
  }

  /** Codex's built-in multi-agent tools were used (item started): interrupt the turn, one strike per turn. */
  private onNativeSpawn(agentId: string, u: Extract<CodexUpdate, { type: 'nativeSpawn' }>): void {
    this.nativeItems += 1
    this.ctx.delegation?.nativeStrike(agentId)
    this.log('warn', `${this.agents.get(agentId)?.name ?? agentId} used Codex's built-in multi-agent tool ${u.tool} (${this.nativeItems} native item${this.nativeItems === 1 ? '' : 's'} this run).`)
    const turnId = this.activeTurn.get(u.threadId)
    if (!turnId || this.struckTurn.get(u.threadId) === turnId) return
    this.struckTurn.set(u.threadId, turnId)
    const strike = (this.nativeStrikes.get(agentId) ?? 0) + 1
    this.nativeStrikes.set(agentId, strike)
    this.nativeTag.set(u.threadId, { strike })
    void this.server.request(METHOD.turnInterrupt, { threadId: u.threadId, turnId }).catch((e: Error) => this.log('warn', `Interrupt failed: ${e.message}`))
  }

  /** The struck turn is over. Strikes 1 and 2 tell the agent; strike 3 fails it. */
  private nativeStrikeEnded(agentId: string, strike: number, u: Extract<CodexUpdate, { type: 'turnCompleted' }>): void {
    const agent = this.agents.get(agentId)
    if (!agent || this.ending) return
    if (strike >= NATIVE_STRIKE_LIMIT) {
      this.failNative(agent, u.result)
      return
    }
    this.setState(agentId, 'thinking', 'Reading a harness notice…')
    this.deliverTo(agentId, NATIVE_AGENTS_NOTICE).catch((e) => this.log('warn', `Could not deliver the native-tools notice: ${(e as Error).message}`))
  }

  /** Strike 3: end the agent with an error. A child frees its network slot and reports the failure; the root ends the session. */
  private failNative(agent: AgentInstance, result?: string): void {
    const message = `${agent.name} kept using Codex's built-in multi-agent tools, which are not available in OrgAI.`
    this.log('error', message)
    if (agent.id === ROOT_AGENT_ID) {
      this.setState(ROOT_AGENT_ID, 'error', NATIVE_FAIL_ACTIVITY)
      this.endRun(message)
      return
    }
    this.ctx.delegation?.ended(agent.id)
    this.heldReports.delete(agent.id)
    this.finishAgent(agent.id, 'failed')
    this.wakeReportWaiters(agent.parentId ?? ROOT_AGENT_ID, 'changed')
    if (result) agent.result = result
    agent.state = 'error'
    agent.activity = NATIVE_FAIL_ACTIVITY
    agent.endedAt = Date.now()
    this.upsert(agent)
    this.noteActivity('report')
    const text = reportMessage(agent, { status: 'failed', result, error: 'it used Codex\'s built-in multi-agent tools, which are not available in OrgAI' })
    this.deliverTo(agent.parentId ?? ROOT_AGENT_ID, text).catch((e) => this.log('warn', `Could not report the failure of ${agent.handle ?? agent.id}: ${(e as Error).message}`))
    this.recheckParent(agent)
    // After the hand-off was queued: a waiting lead that gets it is busy with that delivery, one that does not merges now.
    this.recheckLead(agent.parentId)
  }

  private noteArchitectureEdit(agentId: string, itemId: string): void {
    const archPath = this.ctx.project.setup?.architecturePath
    const item = this.mapper.item(itemId)
    if (this.setupLike || !archPath || !item || item.type !== 'fileChange' || item.status !== 'completed') return
    if (!fileChangeTargets(fileChanges(item)).some((p) => p !== '' && isArchitectureFile(p, archPath))) return
    this.log('info', `${this.agents.get(agentId)?.name ?? agentId} updated ${archPath}`)
    void this.ctx.noteArchitectureUpdated().catch((e) => this.log('warn', `Could not record the architecture update: ${(e as Error).message}`))
  }

  private rootTurnCompleted(u: Extract<CodexUpdate, { type: 'turnCompleted' }>): void {
    const root = this.agents.get(ROOT_AGENT_ID)
    if (!root) return
    // Provider recovery (continuation.ts): a failed turn that is no auth failure and no usage limit is an API error; only
    // a transient one (codexFailureTransient: connection, stream, 5xx, overload) gets a bounded retry.
    const isAuthError = u.status === 'failed' && isAuthFailure({ text: u.error?.message ?? '', isError: true })
    const apiError = u.status === 'failed' && !this.limited && !isAuthError
    const transient = apiError && codexFailureTransient(u.error)
    const retrying = transient && this.continuation.wouldRecover({ transient: true })
    if (u.status === 'failed' && this.limited) {
      root.state = 'idle'
      root.activity = 'Usage limit reached'
    } else if (u.status === 'failed') {
      root.state = 'error'
      root.activity = retrying ? PROVIDER_RECOVERY_ACTIVITY : this.redact(u.error?.message ?? 'Turn failed').slice(0, 80)
      this.log('error', `Run turn failed: ${u.error?.message ?? 'unknown error'}${retrying ? ' (retrying)' : ''}`)
    } else {
      if (u.result) root.result = u.result
      root.state = 'idle'
      const reportsRunning = [...this.agents.values()].some((x) => x.id !== ROOT_AGENT_ID && x.state !== 'done' && x.state !== 'error') || this.bridgedLive.size > 0
      root.activity = u.status === 'interrupted' ? 'Interrupted' : reportsRunning ? 'Waiting on reports…' : 'Waiting for you'
    }
    this.upsert(root)
    // Exec settlement (cli-spec 6.2(2)): every root turn end is reported before 'idle', failed and interrupted ones included.
    this.rootTurnGen += 1
    const turnGen = this.rootTurnGen
    const end: RootTurnEnd =
      u.status === 'failed'
        ? { turnGen, ok: false, errorSubtype: 'failed', isAuthError, ...(apiError ? { apiError: true as const } : {}), ...(retrying ? { retrying: true as const } : {}) }
        : { turnGen, ok: true, ...(u.status === 'interrupted' ? { interrupted: true } : {}) }
    if (this.limited) end.limited = true
    try {
      this.ctx.onRootTurnEnded?.(end)
    } catch (e) {
      this.log('warn', `Root turn end listener failed: ${(e as Error)?.message ?? String(e)}`)
    }
    this.emit({ type: 'run.status', runId: this.ctx.run.id, status: 'idle' })
    // Only a completed turn may be nudged; a failed or interrupted one is settled at once.
    if (u.status === 'completed') this.continuation.turnEnded(turnGen)
    else if (apiError) this.continuation.turnFailed(turnGen, { transient })
    else this.continuation.skipTurn(turnGen)
    this.noteRestartWait()
    if (this.limited && !this.ending) {
      this.log('info', 'Ending the session at the usage limit; it continues when the window resets.')
      void this.stop()
    }
  }

  private childTurnCompleted(agentId: string, u: Extract<CodexUpdate, { type: 'turnCompleted' }>): void {
    const child = this.agents.get(agentId)
    if (!child) return
    const stop = this.userStopped.get(agentId)
    this.userStopped.delete(agentId)
    if (stop && (stop.awaitingEnd || u.status === 'interrupted' || stop.acknowledged)) {
      const threadId = this.agentThread.get(agentId)
      if (threadId) {
        if (u.result && u.status === 'interrupted') child.result = u.result
        this.settleStoppedReport(threadId, child, stop.tellParent, stop.acknowledged ? undefined : stop.onStopped)
        return
      }
    }
    if (u.status === 'completed' && this.ctx.delegation && !this.ending) {
      this.evaluateChild(child, u.result)
      return
    }
    // Interrupted or failed: no accepted completion.
    const threadId = this.agentThread.get(agentId)
    if (u.status !== 'completed') this.ctx.delegation?.ended(agentId)
    this.heldReports.delete(agentId)
    this.finishAgent(agentId, staffingOutcome(u.status, u.result))
    this.wakeReportWaiters(child.parentId ?? ROOT_AGENT_ID, 'changed')
    if (u.status === 'completed' || u.result) child.result = u.result
    if (u.status === 'interrupted') {
      child.state = 'done'
      child.activity = INTERRUPTED_ACTIVITY
    } else if (u.status === 'failed') {
      child.state = 'error'
      child.activity = this.redact(u.error?.message ?? 'Failed').slice(0, 80)
    } else {
      child.state = 'done'
      child.activity = 'Reported back'
    }
    child.endedAt = Date.now()
    this.upsert(child)
    this.noteActivity('report')
    if (u.status === 'completed') void this.integrator.onSubagentFinished(child.id)
    if (u.status === 'interrupted') {
      const awaitingRestart = threadId && this.threads.get(threadId)?.isolatedTools &&
        (this.mcpRestartPending || this.rosterRestartPending)
      if (!awaitingRestart) this.recheckParent(child)
      this.recheckLead(child.parentId)
      return
    }
    const text = reportMessage(child, u.status === 'failed' ? { status: 'failed', result: u.result, error: u.error?.message === undefined ? undefined : this.redact(u.error.message) } : { status: 'completed', result: u.result })
    const parentId = child.parentId ?? ROOT_AGENT_ID
    this.deliverReport({ parentId, text: this.withReviewHint(parentId, child.id, text) })
    this.recheckParent(child)
    // After the hand-off was queued (busyWith counts it), so a waiting lead is never merged ahead of its child's report.
    this.recheckLead(child.parentId)
  }

  /** A child's completed turn, asked of the delegation gate (spec 5.5): wait, correct, or hand the report over. */
  private evaluateChild(child: AgentInstance, result: string | undefined): void {
    const gate = this.ctx.delegation
    if (!gate) return
    const d = gate.completion(child.id, { canCorrect: true, canWait: true, reportText: result ?? '' })
    child.result = result
    if (d.action === 'wait') {
      this.heldReports.set(child.id, { result, waiting: true })
      this.net.park(child.id)
      child.endedAt = undefined
      this.upsert(child)
      this.setState(child.id, 'waiting', 'Waiting for reports')
      return
    }
    if (d.action === 'correct') {
      this.heldReports.set(child.id, { result, waiting: false })
      this.setState(child.id, 'thinking', 'Reading a harness notice…')
      if (d.text) this.deliverTo(child.id, d.text, { correction: true }).catch((e: Error) => this.log('warn', `Could not deliver the delegation correction to ${child.handle ?? child.id}: ${e.message}`))
      return
    }
    this.heldReports.delete(child.id)
    const failed = d.action === 'fail'
    this.finishAgent(child.id, staffingOutcome(failed ? 'failed' : 'completed', result))
    this.wakeReportWaiters(child.parentId ?? ROOT_AGENT_ID, 'changed')
    child.state = 'done'
    child.endedAt = Date.now()
    child.activity = failed ? 'Skipped required reports' : 'Reported back'
    this.upsert(child)
    this.noteActivity('report')
    if (failed) void this.integrator.holdFailed(child.id, d.missing ?? 'it skipped its required reports')
    else void this.integrator.onSubagentFinished(child.id)
    const receipt = d.action === 'none' ? undefined : gate.receiptText(child.id)
    const text = (receipt ? `${receipt}\n\n` : '') + reportMessage(child, failed
      ? { status: 'failed', error: 'It skipped required reports', result }
      : { status: 'completed', result })
    const parentId = child.parentId ?? ROOT_AGENT_ID
    this.deliverReport({
      parentId,
      text: this.withReviewHint(parentId, child.id, text),
      onDelivered: () => {
        if (d.action === 'none' || this.agents.get(parentId)?.state === 'error') return
        gate.delivered(child.id)
      }
    })
    this.recheckParent(child)
    this.recheckLead(parentId)
  }

  /** A child reached a terminal state: a waiting parent with no running child left is evaluated again with its held report. */
  private recheckParent(child: AgentInstance): void {
    const parentId = child.parentId
    if (!parentId || this.ending) return
    const held = this.heldReports.get(parentId)
    if (!held?.waiting) return
    const pending = this.stopPending(parentId)
    if (pending) {
      void pending.then(() => this.recheckParent(child))
      return
    }
    if (this.reportStopped(parentId)) return
    const running = [...this.agents.values()].some((a) => a.parentId === parentId && a.id !== child.id && a.state !== 'done' && a.state !== 'error') || [...this.bridgedLive.values()].some((b) => b.parentId === parentId)
    if (running) return
    const parent = this.agents.get(parentId)
    if (!parent) return
    this.heldReports.delete(parentId)
    this.net.unpark(parentId)
    this.evaluateChild(parent, held.result)
  }

  /**
   * Hand a message to an agent (the orchestrator gets the full notifyOrchestrator treatment). Harness-written
   * messages (report hand-offs) get a harness row; `agentMessage` deliveries (send_message) carry another
   * agent's words and stay unmarked.
   */
  private deliverTo(agentId: string, text: string, opts: ThreadSendOptions & { correction?: boolean; transcript?: boolean } = {}, generation = this.interruptGeneration): Promise<void> {
    if (this.ending) return Promise.reject(SEND_ENDED)
    const pending = this.stopPending(agentId)
    if (pending) {
      if (opts.agentMessage) return Promise.reject(SEND_INTERRUPTED)
      return pending.then(() => this.deliverTo(agentId, text, opts, generation))
    }
    if (this.reportStopped(agentId)) return Promise.reject(SEND_INTERRUPTED)
    if (generation !== this.interruptGeneration || (agentId !== ROOT_AGENT_ID && this.continuation.isHeld())) {
      opts.onHeld?.()
      return Promise.reject(SEND_INTERRUPTED)
    }
    if (this.agents.get(agentId)?.state === 'error') {
      this.log('warn', `Did not deliver a message to ${this.agents.get(agentId)?.handle ?? agentId}: it ended with an error.`)
      return Promise.resolve()
    }
    if (agentId === ROOT_AGENT_ID) {
      const sent = this.sendToRoot(text, undefined, opts)
      this.noteActivity('message')
      return sent
    }
    const threadId = this.agentThread.get(agentId)
    const target = this.agents.get(agentId)
    if (!threadId || !target) {
      this.net.finish(agentId)
      return Promise.reject(new Error(`${agentId} has no thread`))
    }
    // The report runs again: a lead waiting in 'waiting-children' (or whose merge has not reached git yet) is active again
    // before this message can start its turn. A copy already merged, removed or being merged is never woken: a new turn
    // there would run against another checkout.
    this.noteResumed(agentId)
    const gone = this.copyGone(agentId)
    if (gone) {
      const who = target.handle ?? target.name ?? agentId
      this.log('warn', `Did not deliver a message to ${who}: ${gone}.`)
      return Promise.reject(new Error(`${who} cannot take messages any more: ${gone}`))
    }
    if (opts.transcript !== false) this.transcript(agentId, { kind: 'system', text }, opts.agentMessage ? undefined : { source: 'harness' })
    const held = this.heldReports.get(agentId)
    if (held && !opts.correction) {
      // A hand-off (or message) starts a new turn: the held report is dropped and that turn is evaluated again.
      this.heldReports.delete(agentId)
      this.net.unpark(agentId)
      if (held.waiting) this.setState(agentId, 'thinking', 'Reading a message…')
    }
    if (target.state === 'done' || target.state === 'idle') {
      if (target.state === 'done') this.ctx.delegation?.resumed(agentId)
      target.endedAt = undefined
      this.setState(agentId, 'thinking', 'Reading a message…')
    }
    return this.sendToThread(threadId, text, undefined, {}, opts, generation)
  }

  private async onUsageLimit(threadId: string): Promise<void> {
    if (this.limited) return
    this.limited = true
    let until: number | undefined
    try {
      const res = await Promise.race([this.server.request(METHOD.rateLimitsRead, { threadId }), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))])
      until = untilFromRateLimits(res)
    } catch {
      // unknown reset time
    }
    this.log('warn', `Codex usage limit reached${until ? `; resets ${new Date(until).toLocaleString()}` : ''}. The run pauses and continues then.`)
    this.ctx.rateLimited({ ...(until ? { until } : {}), window: 'codex' })
  }

  // ---------- server requests ----------

  private async onServerRequest(method: string, params: unknown): Promise<unknown> {
    switch (method) {
      case SERVER_REQUEST.toolCall:
        return this.onToolCall(params)
      case SERVER_REQUEST.commandApproval:
        return this.onCommandApproval(params)
      case SERVER_REQUEST.fileApproval:
        return this.onFileApproval(params)
      case SERVER_REQUEST.permissionsApproval:
        return this.onPermissionsApproval(params)
      case SERVER_REQUEST.userInput:
        return this.onUserInput(params)
      case SERVER_REQUEST.mcpElicitation:
        return this.onMcpElicitation(params)
      case SERVER_REQUEST.legacyApplyPatch:
      case SERVER_REQUEST.legacyExec:
        return { decision: 'denied' }
      default:
        throw new Error(`OrgAI does not handle ${method}`)
    }
  }

  private async onToolCall(params: unknown): Promise<unknown> {
    const call = parseToolCall(params)
    if (!call) return toolResponse('Malformed tool call.', false)
    const info = await this.threadForRequest(call.threadId)
    if (!info || !this.requestThreadCurrent(call.threadId, info)) return toolResponse('This report thread is unavailable.', false)
    const { agentId, isolatedTools } = info
    if (isolatedTools) {
      const namespace = (params as { namespace?: unknown }).namespace
      const roleId = this.startRoles.get(agentId)?.id
      const role = this.ctx.roles.find((r) => r.id === roleId)
      if (this.userStopped.has(agentId) || this.ending || this.restarting || info.server !== this.server || this.threads.get(call.threadId) !== info ||
          namespace != null || !isolatedTools.includes(call.tool) ||
          !role || !networkToolNames(role, { setupLike: this.setupLike, isolated: true }).includes(call.tool)) {
        return toolResponse('This tool is unavailable to the isolated report.', false)
      }
      if (this.copyGone(agentId)) return toolResponse('The report’s working copy is no longer available.', false)
      const out = await callNetworkTool(this.net, this.networkHost, agentId, call.callId, call.tool, call.arguments)
      return toolResponse(out.text, out.success)
    }
    // Containment first (spawn_report and message tools included): a report whose copy is gone does nothing more.
    const refused = this.toolRefused(agentId, call.threadId)
    if (refused) return toolResponse(refused, false)
    const role = this.net.roleOf(agentId) ?? this.root
    const networkTool = canonicalNetworkTool(call.tool)
    if (networkTool) {
      if (!networkToolNames(role, { setupLike: this.setupLike }).includes(networkTool)) return toolResponse(`${role.slug} may not use ${call.tool}.`, false)
      const out = await callNetworkTool(this.net, this.networkHost, agentId, call.callId, networkTool, call.arguments)
      return toolResponse(out.text, out.success)
    }
    const tool = this.harnessByCodexName.get(call.tool)
    if (!tool || !(agentId === ROOT_AGENT_ID || tool.audience === 'all' || (role.canSpawn && tool.audience === 'spawners'))) return toolResponse(`Unknown tool ${call.tool}.`, false)
    if (isBlockingHarnessTool(tool.name)) this.setState(agentId, 'waiting', describeTool(tool.name, call.arguments, { harness: true }))
    try {
      // The role id is passed only when the thread resolves to a role (or is the root): skills never fall back to the root's.
      const resolved = agentId === ROOT_AGENT_ID ? this.root : this.net.roleOf(agentId)
      // knowledge_recall dedupes per agent, so a thread OrgAI never bound reads as unknown (no agentId), not as the root.
      const unknownCaller = (tool.name === KNOWLEDGE_RECALL_TOOL || tool.name === 'project_map') && !this.threads.has(call.threadId)
      // read_document and edit_document also get the folder the thread runs in (its worktree when isolated, else the
      // project folder; the same value the thread was started with), only to resolve a relative path.
      // produce_output gets it only when it carries a template (read like read_document).
      const hasTemplate = tool.name === OUTPUT_TOOLS.produce && typeof (call.arguments as { template?: unknown } | null)?.template === 'string' && !!(call.arguments as { template: string }).template
      const cwd = tool.name === READ_DOCUMENT_TOOL || tool.name === EDIT_DOCUMENT_TOOL || hasTemplate ? { cwd: this.integrator.worktreeOf(agentId)?.path ?? this.ctx.project.path } : {}
      const text = await tool.call(call.arguments, unknownCaller ? {} : resolved ? { agentId, roleId: resolved.id, ...cwd } : { agentId, ...cwd })
      return toolResponse(text, true)
    } catch (e) {
      return toolResponse(`${tool.name} failed: ${(e as Error).message}`, false)
    } finally {
      const a = this.agents.get(agentId)
      if (a && a.state === 'waiting') this.setState(agentId, 'thinking', 'Thinking…')
    }
  }

  /**
   * matchOptionsFor(ctx) now, or null when a folder list (allowed, reference, protected) cannot be read (review L1):
   * callers then ask with no rule allow and no suggestions, and an allow accepts that one call.
   */
  private safeMatchOptions(): MatchOptions | null {
    try {
      return matchOptionsFor(this.ctx)
    } catch (e) {
      this.log('warn', `Could not read the run's folders, so this needs your approval: ${(e as Error).message}`)
      return null
    }
  }

  /**
   * MatchOptions right now (null: see safeMatchOptions): the project, the allowed folders (live) and the folders granted
   * for this session, minus any session folder the user has since removed from the allowed folders
   * (ctx.revokedDirectories read now, claudeLiveFolders.ts unrevokedDirs; review M2). Every free check (free `cd`,
   * editPathsFree, rule matching) goes through here. On win32 Codex runs commands through PowerShell, so MSYS `/c/...`
   * cd targets are never free (review re-check L7).
   */
  private matchOpts(cwd?: string): MatchOptions | null {
    const base = this.safeMatchOptions()
    if (!base) return null
    return {
      ...base,
      ...(cwd && isAbsolute(cwd) ? { cwd, effectiveCwd: cwd } : {}),
      freeDirs: [...(base.freeDirs ?? []), ...unrevokedDirs(this.sessionDirs, this.ctx)],
      ...(process.platform === 'win32' ? { shell: 'powershell' as const } : {})
    }
  }

  /**
   * Free to edit without a card: every path is concrete, has no protected segment, and sits in a free dir lexically
   * and by real path. Only MatchOptions.freeDirs count (reference folders live in readOnlyDirs); as a defence in case
   * the lists ever overlap, a path under a reference folder (read live; an unreadable list frees nothing) is never free.
   */
  private editPathsFree(paths: readonly string[]): boolean {
    if (!paths.length) return false
    // Read the reference list first: matchOptionsFor reads it too, unguarded.
    let refs: string[] = []
    if (this.ctx.referenceDirectories) {
      try {
        refs = this.ctx.referenceDirectories().filter((r) => typeof r === 'string' && r.length > 0)
      } catch {
        return false
      }
    }
    const opts = this.matchOpts()
    if (!opts) return false
    return paths.every((p) => {
      // A raw `.` / `..` segment is never free: a lexical check collapses it before the kernel follows a link (NL1).
      if (typeof p !== 'string' || !p || !isAbsolute(p) || hasProtectedSegment(p) || hasDotSegment(p)) return false
      if (refs.length && referenceFolderOf(p, refs, this.ctx.project.path)) return false
      if (!isFreeCdTarget(dirname(p), opts)) return false
      let real: string
      try {
        real = canonicalDeep(p)
      } catch {
        return false
      }
      return (opts.freeDirs ?? []).some((d) => typeof d === 'string' && isAbsolute(d) && isInsideEither(d, real))
    })
  }

  /**
   * Saved rules when ctx.allowedRules is absent: ctx.savedRules() (wherever the project keeps them), else the project
   * folder's file; none on a trust-restricted run.
   */
  private savedRules(): string[] {
    if (isTrustRestrictedRun(this.ctx.run)) return []
    return this.ctx.savedRules ? this.ctx.savedRules() : listRules(this.ctx.project.path)
  }

  /**
   * The MCP tools Codex runs unasked in this run's permission mode (see McpApprovalMode). Only the `never` policy needs it:
   * every other mode makes Codex ask, and the answer comes from onMcpElicitation. Read when the app-server launches, so a mode
   * or rule change reaches it at the next restart.
   */
  private mcpApprovalMode(): McpApprovalMode | undefined {
    const mode = this.liveMode ?? this.ctx.project.permissionMode
    const policy = this.policyFor(this.root, mode)
    if (policy.approvalPolicy !== 'never') return undefined
    if (!policy.denyApprovals) return { all: true }
    // dontAsk runs what an allow rule covers; plan (also approval-denying, read-only) keeps every unannotated tool blocked.
    return mode === 'dontAsk' ? { rules: [...(this.ctx.allowedRules?.() ?? this.savedRules()), ...this.sessionRules] } : undefined
  }

  /**
   * Reference-folder calls (including unreadable lists) and sandbox retries get no suggestions or grants.
   */
  private async ask(
    agentId: string,
    toolName: string,
    input: Record<string, unknown>,
    cwd?: string,
    opts?: { referenceFolder?: string | null; sandboxRetry?: boolean; userMcpServers?: readonly string[] }
  ) {
    const { referenceFolder, sandboxRetry, userMcpServers } = opts ?? {}
    const summary = sandboxRetry
      ? 'This command hit a sandbox restriction. Retrying uses broader permissions and may run the command outside the sandbox.'
      : describePermission(toolName, input)
    this.setState(agentId, 'waiting', `Needs approval: ${summary}`)
    const restricted = isTrustRestrictedRun(this.ctx.run)
    const onceOnly = referenceFolder !== undefined || sandboxRetry
    // Unreadable folder lists (null) also ask with no suggestions or grants.
    const matched = onceOnly ? undefined : (this.matchOpts(cwd) ?? undefined)
    // An MCP tool's card may offer the server-level rule, as the Claude adapter's does (userMcpServerNames).
    const callOpts = matched && userMcpServers ? { ...matched, userMcpServers } : matched
    const chosen = callOpts ? chooseSuggestions(toolName, input, undefined, false, callOpts) : []
    // A restricted run never turns on accept-edits: its folder is not the user's project.
    const suggestions = restricted ? chosen.filter((s) => s.type !== 'setMode') : chosen
    // A Chat (quick) run's covered edit also offers "Allow for session" (quick/sessionEdits.ts). Card only: applyAllowScope
    // below gets `suggestions` without it, so it never sets sessionAcceptEdits or an acceptForSession answer.
    const card = onceOnly
      ? { suggestions, ruleLabels: suggestionLabels(suggestions) }
      : quickEditCard(this.ctx.run, toolName, input, this.integrator.worktreeOf(agentId)?.path ?? this.ctx.project.path, suggestions)
    try {
      const stopGeneration = this.spawnStops.get(agentId)?.generation
      const decision = await this.ctx.requestPermission({
        agentId,
        // The desktop hides the summary on Bash cards. Put the permission change in the title as well.
        toolName: sandboxRetry ? 'Codex with broader permissions' : toolName,
        input,
        // The generic tool preview is clipped. Also show the full escaped command in the retry summary.
        summary: sandboxRetry ? `${summary} Command: ${showHidden(JSON.stringify(input.command) ?? '')}` : summary,
        ...(sandboxRetry ? { sandboxRetry: true as const } : {}),
        ...(card.suggestions.length ? { suggestions: card.suggestions, ruleLabels: card.ruleLabels } : {}),
        ...(referenceFolder ? { referenceFolder } : {})
      })
      if (this.reportWorkBlocked(agentId) || this.spawnStops.get(agentId)?.generation !== stopGeneration) {
        return { decision: { behavior: 'deny' as const }, granted: false }
      }
      let granted = false
      if (decision.behavior === 'allow' && callOpts) {
        // Never write rules into an untrusted folder: a 'project' grant becomes a run grant (RunManager downgrades first).
        const safe = isTrustRestrictedRun(this.ctx.run) && decision.scope === 'project' ? { ...decision, scope: 'session' as const } : decision
        const persist = {
          ...(this.ctx.allowDirectories ? { allowDirectories: this.ctx.allowDirectories.bind(this.ctx) } : {}),
          ...(this.ctx.acceptEditsForProject ? { acceptEditsForProject: this.ctx.acceptEditsForProject.bind(this.ctx) } : {}),
          // Where the project keeps its rules (OrgAI's data folder for engagements); absent = the folder's file.
          ...(this.ctx.saveProjectRules ? { saveProjectRules: this.ctx.saveProjectRules.bind(this.ctx) } : {})
        }
        // Folder offer review N1: only grantable folders (allowedDirectories.ts isGrantableDirectory with the card's own
        // options: real spelling, real path offerable, no PowerShell profile folder inside) reach the session folders or
        // the project's saved folders. A suggestion left with no folder is dropped.
        let left = 0
        const kept: typeof suggestions = []
        for (const s of suggestions) {
          if (s.type !== 'addDirectories') {
            kept.push(s)
            continue
          }
          const dirs = s.directories.filter((d) => typeof d === 'string' && d.length > 0 && isGrantableDirectory(d, callOpts))
          left += s.directories.length - dirs.length
          if (dirs.length) kept.push({ ...s, directories: dirs })
        }
        if (left) this.log('info', `Left ${left} folder${left === 1 ? '' : 's'} out of the permission grant: not its real spelling, or a protected folder.`)
        const scoped = applyAllowScope(this.ctx.project.path, safe, kept, (level, message) => this.log(level, message), persist, { toolName, input, opts: callOpts })
        if (scoped) {
          granted = true
          this.sessionRules.push(...allowRuleStrings(scoped))
          const offer = this.safeMatchOptions()
          for (const s of scoped) {
            if (s.type === 'setMode' && s.mode === 'acceptEdits' && !restricted) this.grantAcceptEdits()
            if (s.type === 'addDirectories' && offer) {
              // Grantable with the run's own folders too (reviewer-3 M3, review N1: a link, a junction, an 8.3 or
              // trailing-dot spelling, or another case spelling of ~/.ssh).
              for (const d of s.directories) if (typeof d === 'string' && d && !this.sessionDirs.includes(d) && isGrantableDirectory(d, offer)) this.sessionDirs.push(d)
            }
          }
        }
      }
      return { decision, granted }
    } finally {
      const a = this.agents.get(agentId)
      if (a && a.state === 'waiting') this.setState(agentId, 'tool', summary)
    }
  }

  /**
   * Codex asks to approve an MCP tool call when the tool does not declare readOnlyHint (installed 0.179.0, pinned by
   * codexApproval.installed.test.ts); an answer of decline is the "user rejected MCP tool call" an agent then sees. The adapter
   * used to decline every one, which made such tools (a Quick read, any unannotated tool) unusable from Codex. Now the call
   * goes through the same decision as the Claude adapter's: the role must hold the server (the grant), a saved or session
   * allow rule covers it, or the user is asked on a card whose "always allow" offers the server-level rule for a server the
   * user configured. Any other elicitation, and any call in a mode that denies approvals, is still declined. The answer
   * never carries `_meta.persist`, so Codex remembers nothing and every call comes back through here.
   */
  private async onMcpElicitation(params: unknown): Promise<unknown> {
    const accept = { action: 'accept', content: {}, _meta: null }
    const decline = { action: 'decline', content: null, _meta: null }
    const req = parseMcpToolApproval(params)
    if (!req) return decline
    const info = await this.threadForRequest(req.threadId)
    if (!info || info.isolatedTools || !this.requestThreadCurrent(req.threadId, info)) return decline
    const { agentId } = info
    if (this.toolRefused(agentId, req.threadId)) return decline
    // The live list when the run has one; otherwise the servers this app-server launched with.
    const live = this.ctx.mcpServers ? this.ctx.mcpServers() : this.launchedServers.map(({ spec }) => spec)
    const spec = live.find((s) => s.name === req.server)
    const role = this.resumeRoleOf(agentId)
    const who = this.agents.get(agentId)?.name ?? agentId
    if (!spec || !spec.enabled) {
      this.log('info', `Declined an MCP tool call by ${who}: the server ${req.server} is not configured or is turned off.`)
      return decline
    }
    if (!mcpServersForRole({ mcpServers: [spec] }, role).length) {
      this.log('info', `Declined an MCP tool call by ${who}: its role is not granted the server ${req.server}.`)
      return decline
    }
    const policy = this.threads.get(req.threadId)?.policy
    if (policy?.denyApprovals) {
      this.log('info', `Declined an MCP tool call in ${this.ctx.project.permissionMode} mode: ${req.server} ${req.tool}`)
      return decline
    }
    // A server an agent installed this run keeps exact tool rules only (Claude: withoutServerRules, review M3).
    const rules = [...(this.ctx.allowedRules?.() ?? this.savedRules()), ...this.sessionRules]
    const usable = spec.source === 'agent' ? rules.filter((r) => mcpServerOfRule(r) === null) : rules
    if (matchesMcpToolRule(req.server, req.tool, usable)) return accept
    const userMcpServers = live.filter((s) => s.enabled && s.source !== 'agent' && s.name !== 'orgai').map((s) => s.name)
    const { decision } = await this.ask(agentId, `mcp__${req.server}__${req.tool}`, req.params, undefined, { userMcpServers })
    return decision.behavior === 'allow' ? accept : decline
  }

  private async onCommandApproval(params: unknown): Promise<unknown> {
    const req = parseCommandApproval(params)
    if (!req) return { decision: 'decline' }
    const info = await this.threadForRequest(req.threadId)
    if (!info || info.isolatedTools || !this.requestThreadCurrent(req.threadId, info)) return { decision: 'decline' }
    const { agentId } = info
    // Containment first: a report whose copy is merged, removed or being merged, or whose folder is no longer a git
    // worktree, is declined (git would walk up to another checkout). The root is never refused here.
    if (this.toolRefused(agentId, req.threadId, typeof req.cwd === 'string' ? req.cwd : undefined)) return { decision: 'decline' }
    // Self-control gate first (cli-spec 3.4(1)): declined without a card before the policy, reference checks and rules.
    // A missing or relative approval cwd: the agent's worktree (else the project), a relative one resolved against it.
    const baseCwd = this.integrator.worktreeOf(agentId)?.path ?? this.ctx.project.path
    const selfCwd = typeof req.cwd === 'string' && req.cwd ? (isAbsolute(req.cwd) ? req.cwd : resolve(baseCwd, req.cwd)) : baseCwd
    if (this.selfControlDenied(agentId, [{ toolName: process.platform === 'win32' ? 'PowerShell' : 'Bash', input: { command: req.command } }], selfCwd)) {
      return { decision: 'decline' }
    }
    const policy = this.threads.get(req.threadId)?.policy
    if (policy?.denyApprovals) {
      this.log('info', `Declined a command in ${this.ctx.project.permissionMode} mode: ${req.command.slice(0, 120)}`)
      return { decision: 'decline' }
    }
    const input = { command: req.command, ...(req.cwd ? { cwd: req.cwd } : {}), ...(req.reason ? { reason: req.reason } : {}) }
    if (isSandboxRetryApproval(req)) {
      if (!req.command.trim()) return { decision: 'decline' }
      // The earlier attempt may have matched a rule (or had its own approval). This callback needs a fresh decision.
      const touch = this.referenceTouchOfCommand(req.command, req.cwd)
      const { decision } = await this.ask(agentId, 'Bash', input, req.cwd, { sandboxRetry: true, referenceFolder: touch?.folder })
      const allowedOnce = decision.behavior === 'allow' && (decision.scope === undefined || decision.scope === 'once')
      return { decision: allowedOnce ? 'accept' : 'decline' }
    }
    // A managed command checkpoint (0.167.0 "humanCommand", or a kind this adapter does not know): after the deny gates
    // above, always a card with no suggestions, and an allow accepts this call only (no rule, no acceptForSession).
    if (commandApprovalNeedsPerson(req)) {
      this.log('info', `Codex asks for a one-time human approval (${req.kind}) of a command by ${this.agents.get(agentId)?.name ?? agentId}.`)
      const { decision } = await this.ask(agentId, 'Bash', input, req.cwd, { referenceFolder: null })
      return { decision: decision.behavior === 'allow' ? 'accept' : 'decline' }
    }
    // Reference folders (H1): a command that runs inside one (req.cwd) or names a path at, under or above one is never
    // accepted by a rule; it is asked with the folder named and no suggestions, and an allow accepts this command only.
    // An unreadable list asks the same way (no folder named).
    const touch = this.referenceTouchOfCommand(req.command, req.cwd)
    if (touch) {
      this.log('info', `Asking about a command by ${this.agents.get(agentId)?.name ?? agentId}: ${touch.folder ? referenceCommandMessage(touch.folder, touch.how ?? 'names') : 'the reference folders could not be read'}`)
      const { decision } = await this.ask(agentId, 'Bash', input, req.cwd, { referenceFolder: touch.folder })
      return { decision: decision.behavior === 'allow' ? 'accept' : 'decline' }
    }
    // Saved rules plus anything granted while the run is live (request_permission_rules, the rules panel).
    const rules = [...(this.ctx.allowedRules?.() ?? this.savedRules()), ...this.sessionRules]
    const opts = this.matchOpts(req.cwd)
    if (!opts) {
      // The folder lists could not be read (review L1): asked like an unreadable reference list, this command only.
      const { decision } = await this.ask(agentId, 'Bash', input, req.cwd, { referenceFolder: null })
      return { decision: decision.behavior === 'allow' ? 'accept' : 'decline' }
    }
    if (req.command && matchesBashRule(req.command, rules, opts)) return { decision: 'accept' }
    const { decision } = await this.ask(agentId, 'Bash', input, req.cwd)
    // Codex caches acceptForSession by command and sandbox permissions. An earlier explicitly escalated command
    // could populate the same cache key as a later retry. Keep grants in OrgAI so the retry still reaches this gate.
    return { decision: decision.behavior === 'allow' ? 'accept' : 'decline' }
  }

  /**
   * A file-change card can return 'acceptForSession' when the live reference-folder list is empty. Otherwise, Codex
   * could reuse a cached approval for a later call in a reference folder (review M4). OrgAI checks its own rules after
   * the reference check on each call.
   */
  private sessionDecision(granted: boolean): 'accept' | 'acceptForSession' {
    return granted && !this.hasReferenceFolders() ? 'acceptForSession' : 'accept'
  }

  /**
   * The reference folder a command approval touches (commandReferenceTouch from req.cwd, else the project folder; the
   * shell is PowerShell on win32), `{ folder: null }` when the list cannot be read, null when none.
   */
  private referenceTouchOfCommand(command: string, cwd: string | undefined): { folder: string | null; how?: 'names' | 'runs-in' } | null {
    if (!this.ctx.referenceDirectories) return null
    let refs: string[]
    try {
      refs = this.ctx.referenceDirectories().filter((r) => typeof r === 'string' && r.length > 0)
    } catch (e) {
      this.log('warn', `Could not read the run's reference folders: ${(e as Error).message}`)
      return { folder: null }
    }
    if (!refs.length || typeof command !== 'string') return null
    const from = typeof cwd === 'string' && cwd && isAbsolute(cwd) ? cwd : this.ctx.project.path
    return commandReferenceTouch(command, from, refs, { shell: process.platform === 'win32' ? 'powershell' : 'bash' })
  }

  /**
   * Why a file-change approval must be declined because of a reference folder, or null. Only when the run has
   * reference folders (read live): a changed path under one, a grantRoot under one or containing one, a change with no
   * usable path, or a request naming neither changes nor a grantRoot (fails closed). Relative paths resolve against
   * the agent's worktree, else the project folder.
   */
  private referenceChangeDenial(
    agentId: string,
    changes: ReadonlyArray<{ path: string }>,
    grantRoot: string | undefined
  ): { reason: string; entry: { text: string; detail: string } } | null {
    if (!this.ctx.referenceDirectories) return null
    let refs: string[]
    try {
      refs = this.ctx.referenceDirectories().filter((r) => typeof r === 'string' && r.length > 0)
    } catch (e) {
      this.log('warn', `Could not read the run's reference folders: ${(e as Error).message}`)
      return { reason: 'OrgAI could not check the reference folders, so this change was declined.', entry: referenceRefusalEntry(undefined, 'a reference folder') }
    }
    if (!refs.length) return null
    const cwd = this.integrator.worktreeOf(agentId)?.path ?? this.ctx.project.path
    const unnamed = { reason: `${referenceFolderMessage(refs[0]!)}; this change names no file path, so it was declined`, entry: referenceRefusalEntry(undefined, refs[0]!) }
    if (!changes.length && !grantRoot) return unnamed
    for (const c of changes) {
      if (typeof c.path !== 'string' || !c.path) return unnamed
      const hit = referenceFolderOf(c.path, refs, cwd)
      if (hit) return { reason: referenceFolderMessage(hit), entry: referenceRefusalEntry(c.path, hit) }
    }
    if (grantRoot) {
      const hit = referenceFolderOf(grantRoot, refs, cwd) ?? refs.find((r) => referenceFolderOf(r, [isAbsolute(grantRoot) ? grantRoot : join(cwd, grantRoot)]))
      if (hit) return { reason: referenceFolderMessage(hit), entry: referenceRefusalEntry(grantRoot, hit) }
    }
    return null
  }

  private async onFileApproval(params: unknown): Promise<unknown> {
    const req = parseFileApproval(params)
    if (!req) return { decision: 'decline' }
    const info = await this.threadForRequest(req.threadId)
    if (!info || info.isolatedTools || !this.requestThreadCurrent(req.threadId, info)) return { decision: 'decline' }
    const { agentId } = info
    // Containment first (see onCommandApproval).
    if (this.toolRefused(agentId, req.threadId)) return { decision: 'decline' }
    const item = this.mapper.item(req.itemId)
    const changes = item ? fileChanges(item) : []
    // Every path the change writes: each source path and each move destination (`kind.move_path`, review H1). Every
    // check below judges these, never the source paths alone; a malformed destination is '' and fails each check.
    const targets = fileChangeTargets(changes)
    // Self-control gate first (cli-spec 3.4(1)): every changed path and the grantRoot as edit targets, declined without
    // a card. A change with no usable path is left to the checks below.
    const selfChecks = [...targets, ...(req.grantRoot ? [req.grantRoot] : [])]
      .filter((p): p is string => typeof p === 'string' && p.length > 0)
      .map((p) => ({ toolName: 'Edit', input: { file_path: p } }))
    if (selfChecks.length && this.selfControlDenied(agentId, selfChecks, this.integrator.worktreeOf(agentId)?.path ?? this.ctx.project.path)) {
      return { decision: 'decline' }
    }
    const policy = this.threads.get(req.threadId)?.policy
    if (policy?.denyApprovals) return { decision: 'decline' }
    // Reference folders are read-only: declined without a card, before the accept-edits auto-accept and any rule.
    const refDenial = this.referenceChangeDenial(agentId, targets.map((path) => ({ path })), req.grantRoot)
    if (refDenial) {
      // One harness row on the calling agent: "Refused: <file> is in a reference folder (read only)" (H2). The decline
      // itself carries no text to the agent (the approval answer is a bare decision).
      this.log('warn', `Declined a file change by ${this.agents.get(agentId)?.name ?? agentId}: ${refDenial.reason}`)
      this.transcript(agentId, { kind: 'system', ...refDenial.entry }, { source: 'harness' })
      return { decision: 'decline' }
    }
    const buildWorkspace = this.ctx.run.buildWorkspace
    if (buildWorkspace && (targets.length ? targets.some((p) => isWorkspaceConfigPath(buildWorkspace, p)) : req.grantRoot ? isWorkspaceConfigPath(buildWorkspace, req.grantRoot) : false)) {
      this.log('warn', 'Declined a change under .claude/ in the build workspace.')
      this.transcript(agentId, { kind: 'system', text: 'Build sessions cannot write settings under .claude/ in the workspace.' }, { source: 'harness' })
      return { decision: 'decline' }
    }
    const saved = this.ctx.allowedRules?.() ?? this.savedRules()
    const paths = targets
    // Settings, hooks and VCS folders are never accepted silently, whatever rule or mode is in force.
    // Lexical and real path both (a link inside the project can name a protected folder elsewhere). A raw `.` / `..`
    // segment counts as protected (review NL1): resolving it lexically hides where a link in front of it leads, so such
    // a change always asks, never a silent accept by rule or mode.
    const protectedPath = (p: string): boolean => {
      if (hasProtectedSegment(p) || hasDotSegment(p)) return true
      try {
        return hasProtectedSegment(canonicalDeep(p))
      } catch {
        return true
      }
    }
    const touchesProtected = paths.some(protectedPath) || (req.grantRoot ? protectedPath(req.grantRoot) : false)
    // A saved bare Edit / Write rule (legacy files) covers concrete changed files only, never a grantRoot request
    // (write access to a whole folder, possibly / or home: review re-check Medium).
    if (!touchesProtected && paths.length > 0 && paths.every((p) => p !== '') && [...saved, ...this.sessionRules].some((r) => r === 'Edit' || r === 'Write')) return { decision: 'accept' }
    // Accept edits (the project's mode, read now: RunManager refreshes ctx.project, or the thread's policy) or a
    // session grant of it: concrete changed files inside the project, an allowed folder or a granted folder, by lexical
    // and real path, need no card. A grantRoot alone, or anything outside, asks.
    const mode = this.ctx.project.permissionMode
    const restricted = isTrustRestrictedRun(this.ctx.run)
    if (policy?.autoAcceptEdits || mode === 'acceptEdits' || mode === 'auto' || (this.sessionAcceptEdits && !restricted)) {
      if (!touchesProtected && this.editPathsFree(paths)) return { decision: 'accept' }
    }
    const input: Record<string, unknown> = {
      file_path: changes[0]?.path ?? req.grantRoot ?? '',
      ...(changes.length ? { changes } : {}),
      ...(req.reason ? { reason: req.reason } : {}),
      ...(req.grantRoot ? { grantRoot: req.grantRoot } : {})
    }
    // Chat (quick) session edit grant, after every decline above: concrete changed files all inside the chat's folder
    // (quick/sessionEdits.ts; a grantRoot or no changes never counts) are accepted for this call only ('accept', never
    // acceptForSession, so Codex keeps asking OrgAI for the next change). A change carrying `movePath` is never covered
    // and never offered the session grant (quickEditCard.ts); `input.changes` carries it so the card shows the move.
    if (quickEditFree(this.ctx, 'Edit', input, this.integrator.worktreeOf(agentId)?.path ?? this.ctx.project.path)) return { decision: 'accept' }
    const { decision, granted } = await this.ask(agentId, 'Edit', input)
    if (decision.behavior === 'deny') return { decision: 'decline' }
    return { decision: this.sessionDecision(granted) }
  }

  private async onPermissionsApproval(params: unknown): Promise<unknown> {
    const req = parsePermissionsApproval(params)
    if (!req) return { permissions: {}, scope: 'turn' }
    const info = await this.threadForRequest(req.threadId)
    if (!info || info.isolatedTools || !this.requestThreadCurrent(req.threadId, info)) return { permissions: {}, scope: 'turn' }
    const { agentId } = info
    // Containment first (see onCommandApproval).
    if (this.toolRefused(agentId, req.threadId)) return { permissions: {}, scope: 'turn' }
    const policy = this.threads.get(req.threadId)?.policy
    if (policy?.denyApprovals) return { permissions: {}, scope: 'turn' }
    // Self-control gate (cli-spec 3.4(1)): a requested folder at, under or above OrgAI's control files (the data dir,
    // home...) would let Codex read or write them inside its own sandbox with no further approval. Declined without a
    // card; the search-root rule (Grep: at, under or an ancestor) is the one that fits a granted root.
    const paths = requestedPaths(req.requested)
    const cwd = this.integrator.worktreeOf(agentId)?.path ?? this.ctx.project.path
    if (paths.length && this.selfControlDenied(agentId, paths.map((path) => ({ toolName: 'Grep', input: { pattern: '.', path }, label: 'extra permissions' })), cwd)) {
      return { permissions: {}, scope: 'turn' }
    }
    const input = { command: `Extra permissions: ${req.reason ?? JSON.stringify(req.requested)}`, permissions: req.requested }
    const { decision } = await this.ask(agentId, 'Bash', input)
    if (decision.behavior === 'deny') return { permissions: {}, scope: 'turn' }
    return { permissions: req.requested, scope: 'turn' }
  }

  private async onUserInput(params: unknown): Promise<unknown> {
    const req = parseUserInputQuestions(params)
    const answers: Record<string, { answers: string[] }> = {}
    if (!req) return { answers }
    const info = await this.threadForRequest(req.threadId)
    if (!info || info.isolatedTools || !this.requestThreadCurrent(req.threadId, info)) return { answers }
    const { agentId } = info
    const stopGeneration = this.spawnStops.get(agentId)?.generation
    for (const q of req.questions) {
      this.setState(agentId, 'waiting', 'Asking you a question…')
      const answer = await this.ctx.requestQuestion({
        agentId,
        question: q.header ? `${q.header}: ${q.question}` : q.question,
        options: q.options.length >= 2 ? q.options : [{ label: 'Yes' }, { label: 'No' }],
        allowMultiple: false,
        allowFreeText: q.isOther || q.options.length < 2
      })
      if (!this.requestThreadCurrent(req.threadId, info) || this.spawnStops.get(agentId)?.generation !== stopGeneration) return { answers: {} }
      answers[q.id] = { answers: [...answer.selected, ...(answer.text?.trim() ? [answer.text.trim()] : [])] }
    }
    const a = this.agents.get(agentId)
    if (a && a.state === 'waiting') this.setState(agentId, 'thinking', 'Thinking…')
    return { answers }
  }

  // ---------- subagents ----------

  private async dispatchSpecialist({ roleId, role, name, handle, marker }: SpecialistLaunch): Promise<void> {
    const threadId = this.rootThreadId
    const thread = threadId && this.threads.get(threadId)
    const lead = this.agents.get(ROOT_AGENT_ID)
    if (!threadId || !thread || thread.agentId !== ROOT_AGENT_ID || !this.requestThreadCurrent(threadId, thread) ||
        !lead || lead.state === 'error' || this.ctx.bridgedChild || !this.ctx.sessionLoop || this.limited ||
        this.restarting || this.mcpRestartPending || this.rosterRestartPending || this.continuation.isHeld() ||
        this.ctx.callerCurrent?.(ROOT_AGENT_ID) === false) {
      throw new Error('The Codex session is unavailable for specialist launch.')
    }
    const parent = this.ctx.roles.find((r) => r.reportsTo === null)
    const target = this.ctx.roles.find((r) => r.slug.toLowerCase() === role.toLowerCase())
    if (parent?.id !== this.root.id || !networkToolNames(parent, { setupLike: this.setupLike }).includes(NETWORK_TOOLS.spawn) ||
        target?.id !== roleId || !parent.spawnable.includes(roleId)) {
      throw new Error('The current team roles do not authorize this specialist launch.')
    }
    if (this.ctx.pendingInteractions() > 0) throw new Error('Resolve the pending decision before launching this specialist.')
    if (!/^\s*@specialist\b/i.test(marker)) throw new Error('The specialist launch marker is invalid.')
    const outcome = await callNetworkTool(this.net, this.networkHost, ROOT_AGENT_ID, newId('specialist'), NETWORK_TOOLS.spawn, {
      role, name: handle, description: name, brief: marker
    })
    if (!outcome.success) throw new Error(this.redact(outcome.text))
  }

  private networkHost: NetworkHost = {
    agents: () => this.agents.values(),
    spawn: (req) => this.spawnChild(req),
    deliver: (toAgentId, text) => this.deliverTo(toAgentId, text, { agentMessage: true }),
    announce: (m: AgentMessage, text: string) => {
      this.emit({ type: 'agent.message', runId: this.ctx.run.id, ...m })
      this.transcript(m.from, { kind: 'system', text })
    },
    bridgedRole: (role) => {
      const b = this.bridgedRoles().find((x) => x.roleId === role.id)
      return b ? { connectionName: b.connectionName } : undefined
    },
    spawnBridged: (req) => this.spawnBridged(req),
    bridgedAgents: () => this.bridgedLive.values(),
    waitForReportChange: (callerId) => this.waitForReportChange(callerId),
    afterSpawn: (callerId, roleId) => this.waitingNoteFor(callerId, roleId)
  }

  private wakeReportWaiters(parentId: string | 'all', reason: 'changed' | 'interrupted'): void {
    if (parentId === 'all') {
      for (const set of this.reportChangeWaiters.values()) for (const fn of set) fn(reason)
      this.reportChangeWaiters.clear()
      return
    }
    const set = this.reportChangeWaiters.get(parentId)
    if (!set) return
    this.reportChangeWaiters.delete(parentId)
    for (const fn of set) fn(reason)
  }

  private async waitForReportChange(callerId: string): Promise<'changed' | 'interrupted'> {
    if (this.ending || this.continuation.isHeld()) return 'interrupted'
    if (this.net.liveChildren(callerId).length === 0) return 'changed'
    this.setState(callerId, 'waiting', 'Waiting on reports…')
    try {
      return await new Promise<'changed' | 'interrupted'>((resolve) => {
        let set = this.reportChangeWaiters.get(callerId)
        if (!set) this.reportChangeWaiters.set(callerId, (set = new Set()))
        set.add(resolve)
      })
    } finally {
      const a = this.agents.get(callerId)
      if (a && a.state === 'waiting') this.setState(callerId, 'thinking', 'Thinking…')
    }
  }

  /** Set once the one-report-and-waiting note was given (at most once per run). */
  private waitingNoteShown = false

  /** The one-report-and-waiting note (waitingNote.ts, split-execution 3.6) for a spawn by `callerId`, at most once per run. */
  private waitingNoteFor(callerId: string, roleId: string): string | undefined {
    const strict = this.ctx.run.overrides?.strictDelegation === true
    const note = waitingNote({
      callerIsRoot: callerId === ROOT_AGENT_ID && !this.ctx.bridgedChild,
      callerRunningReports: this.net.liveChildren(callerId).length,
      spawnedRoleId: roleId,
      requiredRoleIds: obligationsFor(this.ctx.roles, strict)[this.root.id] ?? [],
      plan: this.ctx.getPlan(),
      assignments: this.ctx.getStaffing()?.assignments ?? [],
      runningAgentIds: this.net.liveIds(),
      shown: this.waitingNoteShown,
      excludedRun: waitingNoteExcluded(this.ctx.run, this.setupLike)
    })
    if (note) this.waitingNoteShown = true
    return note
  }

  /** The run's deep protected set for the context pack where handles are not pinned (Windows): walked once per run. */
  private packDeepCache: ProtectedDeepCache = {}

  /** The context pack for a spawn (contextPack.ts, split-execution 3.2): read checks as a Read by the report would pass. */
  private contextPackFor(files: string[] | undefined, callerCwd: string, reportCwd: string): ContextPack {
    if (!files?.length) return { files: [], skipped: [] }
    const { paths, unavailable } = readControlProtectedPaths(this.ctx.controlProtectedPaths?.bind(this.ctx))
    return buildContextPack(files, {
      callerCwd,
      readRoots: contextPackRoots(this.ctx, [callerCwd, reportCwd]),
      protectedPaths: paths,
      pathsUnavailable: unavailable,
      refuseAll: contextPackRefusal(this.ctx.run, this.setupLike),
      deepCache: this.packDeepCache
    })
  }

  /** The run's bridged roles (RuntimeContext.bridge, read at call time); none in a bridged child or when unreadable. */
  private bridgedRoles(): BridgedRole[] {
    if (!this.ctx.bridge || this.ctx.bridgedChild) return []
    try {
      return this.ctx.bridge.roles()
    } catch (e) {
      this.log('warn', `Could not read the run's bridged roles: ${(e as Error).message}`)
      return []
    }
  }

  /** PromptFlags for bridged reports: their marks (started through spawn_report) and a bridged child's report prompt. */
  private bridgeFlags(): { bridgedRoles?: BridgedRole[]; bridgeVia?: 'spawn'; bridged?: boolean } {
    const roles = this.bridgedRoles()
    return { ...(roles.length ? { bridgedRoles: roles, bridgeVia: 'spawn' as const } : {}), ...(this.ctx.bridgedChild ? { bridged: true } : {}) }
  }

  /**
   * spawn_report for a bridged role: RuntimeContext.bridge.spawn starts it in its own child session (the harness remaps
   * its events into this run). Resolves once the child exists (onStarted), so the tool call is answered at once; when
   * the child's final text arrives it goes to the parent like a native report's (deliverTo, a harness message), fenced
   * through bridgedResultText. A refusal before the child exists rejects with RunManager's message.
   */
  private spawnBridged(req: SpawnRequest & { name?: string }): Promise<{ agentId: string; handle: string }> {
    if (req.isolated) return Promise.reject(new Error('Isolated reports must run in this Codex session.'))
    const bridge = this.ctx.bridge
    if (!bridge) return Promise.reject(new Error('no report in this run runs on another connection'))
    const b = this.bridgedRoles().find((x) => x.roleId === req.role.id)
    const connectionName = b?.connectionName ?? 'another connection'
    const parentRole = this.net.roleOf(req.parentId) ?? this.root
    return new Promise((resolve, reject) => {
      let started: { agentId: string; handle: string } | undefined
      const adopt = (info: { agentId: string; handle: string }): void => {
        if (started) return
        started = { agentId: info.agentId, handle: info.handle }
        this.net.adopt(req.id, info.agentId, info.handle)
        this.bridgedLive.set(info.agentId, { handle: info.handle, roleSlug: req.role.slug, connectionName, parentId: req.parentId })
        this.noteActivity('subagent')
        resolve(started)
      }
      let pending: Promise<BridgeSpawnResult>
      try {
        pending = bridge.spawn({
          role: req.role.id,
          brief: req.brief,
          ...(req.name ? { name: req.name } : {}),
          ...(req.description ? { description: req.description } : {}),
          ...(req.onCall?.tier ? { tier: req.onCall.tier } : {}),
          ...(req.onCall?.effort ? { effort: req.onCall.effort } : {}),
          parentAgentId: req.parentId,
          parentRoleId: parentRole.id,
          ...(req.callId ? { toolUseId: req.callId } : {}),
          onStarted: adopt
        })
      } catch (e) {
        reject(e)
        return
      }
      pending.then(
        (r) => {
          adopt({ agentId: r.agentId, handle: r.handle })
          this.bridgedFinished(r, req.role.name)
        },
        (e) => {
          if (!started) reject(e)
          else {
            this.log('warn', `Bridged report ${started.handle} ended without a result: ${this.redact((e as Error)?.message ?? String(e))}`)
            this.bridgedFinished({ ...started, ok: false, text: this.redact((e as Error)?.message ?? 'It ended without a result.') }, req.role.name)
          }
        }
      )
    })
  }

  /**
   * A bridged report finished: hand its final text (or failure) to the agent that spawned it. A child the harness stopped
   * (RunManager stops bridged reports first when the user interrupts, before this session's own interrupt lands) and any
   * result that lands while the run is held for the user wait for the user's next message (send) instead of starting a
   * turn, like the Claude adapter's held notices: the transcript row shows now, the delivery waits.
   */
  private bridgedFinished(r: BridgeSpawnResult, roleName: string): void {
    const live = this.bridgedLive.get(r.agentId)
    this.bridgedLive.delete(r.agentId)
    this.lastBridgedEndedAt = Date.now()
    this.net.finish(r.agentId)
    this.noteActivity('report')
    const parentId = live?.parentId ?? ROOT_AGENT_ID
    const blocked = r.stopped || this.continuation.isHeld()
    this.wakeReportWaiters(parentId, blocked ? 'interrupted' : 'changed')
    if (this.ending) return
    // The bridge's text (a failed report's error, or a result) came from another run: redact it before any event or log.
    const body = this.redact(`Harness: ${bridgedResultText(r, roleName)}`)
    const status = r.stopped ? 'stopped' : r.ok ? 'completed' : 'failed'
    const text = `${body}\n\n${bridgedReceipt(r.agentId, status)}`
    if (blocked) {
      const summary = r.stopped ? `${r.handle} was stopped.` : r.ok ? `${r.handle} reported back.` : `${r.handle} failed.`
      this.holdReport(parentId, text, summary)
      return
    }
    this.deliverReport({ parentId, text: this.withReviewHint(parentId, r.agentId, text) })
    if (r.ok) this.ctx.delegation?.delivered(r.agentId)
    const parent = this.agents.get(parentId)
    if (parent && this.heldReports.get(parentId)?.waiting) this.recheckParent({ ...parent, id: r.agentId, parentId } as AgentInstance)
    this.recheckLead(parentId)
  }

  /** Include a specialist's version in the existing handback. Preserve the
   * terminal receipt and result length, including for truncated reports. */
  private withReviewHint(parent: string, id: string, text: string): string {
    const hint = parent === ROOT_AGENT_ID && !this.continuation.isHeld() && this.ctx.sessionLoop?.reportHint?.(id)
    return hint ? `Harness: ${hint}\n\n${text}` : text
  }

  /** A report's turn ended: free its network slot and record the kind of outcome. */
  private finishAgent(agentId: string, outcome: StaffingOutcome): void {
    this.net.finish(agentId)
    this.staffing.ended(agentId, outcome)
  }

  private holdReport(parentId: string, text: string, summary: string): void {
    if (this.ending) return
    const pending = this.stopPending(parentId)
    if (pending) {
      void pending.then(() => { if (!this.ending) this.holdReport(parentId, text, summary) })
      return
    }
    if (this.reportStopped(parentId)) return
    this.heldDeliveries.push({ parentId, text })
    this.transcript(this.agents.has(parentId) ? parentId : ROOT_AGENT_ID, { kind: 'system', text: summary, detail: text }, { source: 'harness' })
  }

  /** Queue a handback, retaining it for the next user message if interrupted before dispatch. */
  private deliverReport(delivery: HeldDelivery, opts: { transcript?: boolean; restartPriority?: boolean } = {}): void {
    const { parentId, text, onDelivered } = delivery
    if (this.ending) return
    void this.deliverTo(parentId, text, { ...opts, onHeld: () => this.heldDeliveries.push(delivery) }).then(onDelivered).catch((e: Error) => {
      if (e !== SEND_INTERRUPTED) this.log('warn', `Could not deliver a report to ${this.agents.get(parentId)?.handle ?? parentId}: ${e.message}`)
    })
  }

  private holdStoppedIsolatedReport(child: AgentInstance): void {
    if (this.ending) return
    this.holdReport(child.parentId ?? ROOT_AGENT_ID, reportMessage(child, { status: 'stopped' }), `${child.handle ?? child.name} was stopped.`)
  }

  private async spawnChild(req: NativeSpawnRequest): Promise<SpawnedReport> {
    const roleAtStart = req.role
    if (req.isolated) req = { ...req, role: structuredClone(req.role) }
    const stopGeneration = this.spawnStops.get(req.parentId)?.generation ?? 0
    let assignment: import('./recoveryPolicy').Reservation | undefined
    const generation = this.interruptGeneration
    const server = this.server
    const slug = req.role.slug
    const assertAvailable = (): void => {
      if (this.ending || this.limited || this.restarting || server !== this.server) throw SEND_ENDED
      if (generation !== this.interruptGeneration || this.continuation.isHeld() || this.reportStopped(req.parentId)) throw SEND_INTERRUPTED
      const stop = this.spawnStops.get(req.parentId)
      if (stop?.pending || (stop?.generation ?? 0) !== stopGeneration ||
          this.ctx.callerCurrent?.(req.parentId) === false || assignment?.current?.() === false) throw SEND_INTERRUPTED
      if (req.specialist?.current() === false) throw new Error('The specialist assignment changed before startup. Request its current launch details.')
      const parent = this.net.roleOf(req.parentId)
      const role = this.ctx.roles.find((r) => r.id === req.role.id)
      if (role !== roleAtStart || role.slug !== slug || !parent?.canSpawn || !parent.spawnable.includes(role.id) ||
          this.copyGone(req.parentId) || this.bridgedRoles().some((r) => r.roleId === role.id)) {
        throw new Error('The parent is no longer authorized to start this report.')
      }
      const denial = this.ctx.planSpawnRefusal?.()
      if (denial) throw new Error(denial)
    }
    assertAvailable()
    if (!this.ctx.sessionLoop && /^\s*@specialist\b/i.test(req.brief)) throw new Error('Session specialists are unavailable in this run.')
    const specialist = this.ctx.sessionLoop?.reserve({ roleId: req.role.id, parentId: req.parentId, brief: req.brief })
    let started = false
    try {
      if (specialist) {
        req = {
          ...req,
          specialist,
          brief: specialist.brief,
          handle: this.net.preferHandle(req, specialist.handle, this.agents.values()),
          description: specialist.name,
          onCall: {
            ...(specialist.tier ? { tier: specialist.tier } : {}),
            ...(specialist.effort ? { effort: specialist.effort } : {})
          }
        }
        assertAvailable()
      }
      if (this.ctx.prepareAssignment) {
        assignment = await this.ctx.prepareAssignment({
          roleId: req.role.id,
          brief: req.brief,
          ...(req.parentId !== ROOT_AGENT_ID ? { parentId: req.parentId } : {})
        })
      }
      if (assignment?.denial) throw new Error(assignment.denial)
      assertAvailable()
      return await this.spawnStaffedChild(req, assignment?.guidance, assertAvailable, () => {
        started = true
        specialist?.started(req.id)
      })
    } finally {
      if (!started) specialist?.cancel()
      assignment?.release(started ? req.id : undefined)
    }
  }

  private async spawnStaffedChild(
    req: NativeSpawnRequest,
    guidance: string | undefined,
    assertAvailable: () => void,
    onStarted: () => void
  ): Promise<SpawnedReport> {
    const parent = this.agents.get(req.parentId)
    const parentRole = this.net.roleOf(req.parentId) ?? this.root
    // Run staffing: bind to the plan step and resolve tier / effort before anything is created (cancelled below on failure).
    // Project.askBeforeStrongerModel: a result on a stronger model than the role's own waits for the user's answer
    // (spawn_report is an async tool call); "keep" re-decides on the role's tier. Off: one decide, as before.
    const parentTier = req.parentId !== ROOT_AGENT_ID ? this.staffing.tierOf(req.parentId) : codexRootTier(this.root, this.rootModelOverride, this.ctx.connection?.tierModels)
    const decision = await decideWithStrongerGate({
      role: req.role,
      project: this.ctx.project,
      ...(parentTier ? { parentTier } : {}),
      decide: (keepTier) => {
        const call = keepTier ? { ...req.onCall, tier: keepTier } : req.onCall
        return this.staffing.decide({
          key: req.id,
          role: req.role,
          ...(req.parentId !== ROOT_AGENT_ID ? { parentAgentId: req.parentId } : {}),
          ...(req.specialist ? { specialistStep: req.specialist.stepId ?? null } : {}),
          ...(req.specialist?.exactModel && !keepTier ? { specialistModel: req.specialist.exactModel } : {}),
          ...(call ? { onCall: call } : {})
        })
      },
      cancel: () => this.staffing.cancel(req.id),
      ask: (card, signal) => this.ctx.requestQuestion({ agentId: ROOT_AGENT_ID, ...card }, { signal }),
      log: (level, text) => this.log(level, text)
    })
    // The model only when the tier changed, the effort only when the effort changed: an effort-only pick keeps the
    // model the role would run on anyway (its own, or its parent's when it inherits).
    const { resolved } = decision
    const staffedModel = (resolved.tierChanged || req.specialist?.exactModel === resolved.model) &&
      validModelId(resolved.model) ? resolved.model : undefined
    const staffedEffort = resolved.effortChanged ? resolved.effort : undefined
    let pack: ContextPack | undefined
    try {
      // `started` runs only once the first message was accepted, so a spawn that did not start leaves no row and no attempt.
      pack = await this.spawnChildNow(req, parent, parentRole, { model: staffedModel, effort: staffedEffort }, () => {
        onStarted()
        const row = this.staffing.started(req.id, req.id, Date.now())
        if (row) recordStaffing(this.ctx, row).catch((e: Error) => this.log('warn', `Could not record the staffing of ${req.handle}: ${e.message}`))
      }, guidance, assertAvailable)
    } catch (e) {
      this.staffing.cancel(req.id)
      this.threadEffort.delete(this.agentThread.get(req.id) ?? '')
      this.staffedModel.delete(req.id)
      throw e
    }
    const ignored = resolved.mode === 'fixed' && (req.onCall?.tier || req.onCall?.effort)
    const packLine = pack && (req.isolated ? isolatedPackSummary(pack) : contextPackResultLine(pack))
    return {
      handle: req.handle,
      ...(packLine ? { pack: packLine } : {}),
      ...(resolved.mode === 'auto' ? { staffing: decision.label } : {}),
      ...(ignored ? { note: `It runs on its configured model and effort; the ${req.onCall?.tier && req.onCall?.effort ? 'tier and effort' : req.onCall?.tier ? 'tier' : 'effort'} you gave ${req.onCall?.tier && req.onCall?.effort ? 'were' : 'was'} ignored.` } : {})
    }
  }

  /** Isolated startup must still be authorized by the live roster when the brief is sent. */
  private authorizeIsolatedSpawn(req: SpawnRequest, parentRoleId: string, server: CodexServerLike): void {
    if (this.ending || this.restarting || this.limited || this.continuation.isHeld() || server !== this.server) {
      throw new Error('The isolated report thread is no longer available.')
    }
    const target = this.ctx.roles.find((r) => r.id === req.role.id)
    if (!target || target.canSpawn || canWrite(target) || !isDeepStrictEqual(target, req.role)) {
      throw new Error('The isolated report role changed before startup completed.')
    }
    const parent = this.agents.get(req.parentId)
    const liveParent = this.ctx.roles.find((r) => r.id === parentRoleId)
    if (!parent || parent.state === 'error' || parent.activity === STOPPED_ACTIVITY || this.userStopped.has(req.parentId) ||
        this.copyGone(req.parentId) || !liveParent?.canSpawn || !liveParent.spawnable.includes(target.id)) {
      throw new Error('The parent is no longer authorized to spawn this isolated report.')
    }
    const planRefusal = this.ctx.planSpawnRefusal?.()
    if (planRefusal) throw new Error(planRefusal)
    if (this.ctx.bridge && !this.ctx.bridgedChild) {
      // Read directly: an unreadable bridge roster must refuse isolated startup too.
      let roles: BridgedRole[]
      try {
        roles = this.ctx.bridge.roles()
      } catch {
        throw new Error('Could not confirm the isolated report is on this connection.')
      }
      if (roles.some((r) => r.roleId === target.id || r.roleId === parentRoleId)) {
        throw new Error('The isolated report and its parent must remain on this connection.')
      }
    }
  }

  private async spawnChildNow(
    req: NativeSpawnRequest,
    parent: AgentInstance | undefined,
    parentRole: Role,
    staffed: { model?: string; effort?: string },
    onStarted: () => void,
    guidance?: string,
    assertAvailable?: () => void
  ): Promise<ContextPack> {
    const server = this.server
    const authorize = (): void => {
      assertAvailable?.()
      if (req.isolated) {
        this.authorizeIsolatedSpawn(req, parentRole.id, server)
      } else {
        const caller = this.agents.get(req.parentId)
        if (!caller || caller.state === 'error' || this.reportStopped(req.parentId)) throw SEND_INTERRUPTED
      }
    }
    if (req.isolated && this.setupLike) throw new Error('Isolated reports are unavailable for this kind of run.')
    authorize()
    // Writing reports get their own worktree when their parent is the orchestrator or is itself isolated.
    const parentWt = req.parentId === ROOT_AGENT_ID ? undefined : this.integrator.worktreeOf(req.parentId)
    const parentIsolated = req.parentId === ROOT_AGENT_ID || !!parentWt
    let worktree: WorktreeInfo | undefined
    let cwd = this.ctx.project.path
    if (this.isolation && parentIsolated && canWrite(req.role)) {
      const created = await createAgentWorktree(parentWt?.path ?? this.ctx.project.path, req.id)
      cwd = created.path
      worktree = this.integrator.track(req.id, {
        path: created.path,
        branch: created.branch,
        status: 'active',
        ...(parentWt ? { mergeTarget: 'parent' as const, parentAgentId: req.parentId, parentBranch: parentWt.branch } : { mergeTarget: 'main' as const })
      })
    } else if (parentWt) {
      cwd = parentWt.path // a non-writing or non-isolated report works in its isolated parent's checkout
    }
    this.integrator.noteBrief(req.id, req.description ?? req.brief.slice(0, 100))
    this.agentCwd.set(req.id, cwd)
    const parentLabel = req.parentId === ROOT_AGENT_ID ? 'the orchestrator' : (parent?.handle ?? parentRole.slug)
    const policy = req.isolated ? ISOLATED_POLICY : this.policyFor(req.role)
    const isolatedSpecs = req.isolated ? codexToolsFor([], req.role, false, { setupLike: this.setupLike, isolated: true }).specs : undefined
    let registered = false
    let accepted = false
    let startedThreadId: string | undefined
    const noteStarted = (): void => {
      if (accepted) return
      accepted = true
      onStarted()
    }
    try {
      if (req.specialist) authorize()
      const params = this.threadParams(req.role, false, cwd, parent?.model, staffed.model, isolatedSpecs)
      const refusal = req.specialist?.modelRefusal?.(typeof params.model === 'string' ? params.model : undefined)
      if (refusal) throw new Error(refusal)
      // The definition this thread starts on (taken with its params): an org change later pins it (configChanged roles).
      this.startRoles.set(req.id, structuredClone(req.role))
      const started = await this.startThread(params, METHOD.threadStart, req.specialist ? authorize : undefined)
      startedThreadId = started.threadId
      if (req.specialist?.verifyEvidence && !await req.specialist.verifyEvidence())
        throw new Error('Project evidence changed before dispatch. Reassess the assignment.')
      authorize()
      const resolvedRefusal = req.specialist?.modelRefusal?.(started.model ?? (typeof params.model === 'string' ? params.model : undefined))
      if (resolvedRefusal) throw new Error(resolvedRefusal)
      this.bindThread(started.threadId, req.id, policy, isolatedSpecs?.map((spec) => spec.name))
      if (staffed.model) this.staffedModel.set(req.id, staffed.model)
      if (staffed.effort) this.threadEffort.set(started.threadId, staffed.effort)
      this.noteActivity('subagent')
      this.newAgent(req.id, req.role, {
        parentId: req.parentId,
        spawnToolUseId: req.callId || null,
        handle: req.handle,
        ...(req.specialist ? { name: req.specialist.name } : {}),
        state: 'thinking',
        activity: (req.description ?? req.brief).replace(/\s+/g, ' ').slice(0, 90) || 'Reading the brief…',
        // AgentInstance.brief: what the parent wrote on spawn_report (before known items or a context pack are added).
        ...(agentBriefOf(req.specialist?.publicBrief ?? req.brief) ? { brief: agentBriefOf(req.specialist?.publicBrief ?? req.brief) } : {}),
        ...(started.model ?? parent?.model ? { model: started.model ?? parent?.model } : {}),
        ...(worktree ? { worktree } : {})
      })
      registered = true
      this.ctx.delegation?.noteSpawn(req.id, req.parentId, req.role.id)
      this.transcript(req.id, { kind: 'user', text: req.specialist?.publicBrief ?? req.brief })
      const effort = staffed.effort ? { effort: staffed.effort } : this.turnEffort(req.role.effort)
      // After newAgent, so the "Added N known items" row lands on the report; the block stays out of its transcript entry.
      const prompt = guidance ? `${req.brief}\n\n${guidance}` : req.brief
      const brief = req.isolated ? prompt : withSpawnKnowledge(prompt, spawnKnowledge(this.ctx, req.brief, req.id, (m) => this.log('warn', m)))
      // Context pack: the lead's paths resolve against its own working folder; the block stays out of the transcript entry.
      const pack = this.contextPackFor(req.files, parentWt?.path ?? this.ctx.project.path, cwd)
      const firstTurn: ReportFirstTurn = { authorize, accepted: false, ...(req.specialist ? { onAccepted: noteStarted } : {}) }
      try {
        await this.sendToThread(started.threadId, withContextPack(childFirstMessage(parentLabel, brief), pack), undefined, effort,
          { firstTurn, beforeRestart: true, verifyEvidence:req.specialist?.verifyEvidence })
      } catch (e) {
        if (this.retiredReportThreads.has(started.threadId) && !req.specialist) return pack
        if (!firstTurn.accepted) throw e
      }
      if (this.retiredReportThreads.has(started.threadId)) {
        if (req.specialist) throw SEND_INTERRUPTED
        return pack
      }
      if (req.specialist && !firstTurn.accepted) throw new Error('Codex did not confirm the specialist’s first turn.')
      noteStarted()
      return pack
    } catch (e) {
      if (this.userStopped.get(req.id)?.awaitingEnd || (req.specialist && startedThreadId && this.retiredReportThreads.has(startedThreadId))) throw e
      const threadId = this.agentThread.get(req.id)
      if (req.specialist && threadId) {
        this.retireStoppedReportThread(threadId, req.id)
      } else if (req.isolated || req.specialist) {
        if (threadId) this.detachReportThread(threadId, req.id)
        else this.startRoles.delete(req.id)
        if (startedThreadId && !this.threads.has(startedThreadId)) {
          this.unsubscribeReportThread(server, startedThreadId)
        }
      }
      if (this.agents.delete(req.id)) this.emit({ type: 'agent.remove', runId: this.ctx.run.id, agentId: req.id })
      const gate = this.ctx.delegation
      if (registered) gate?.ended(req.id)
      // An obligated writer's branch is held rather than merged (its report never came).
      const obligated = !!gate && (obligationsFor(this.ctx.roles, this.ctx.run.overrides?.strictDelegation === true)[req.role.id]?.length ?? 0) > 0
      if (worktree) void (obligated ? this.integrator.holdFailed(req.id, 'its first message could not be sent') : this.integrator.onSubagentFinished(req.id))
      this.agentCwd.delete(req.id)
      // A lead that ended its turn while this spawn was starting counted it as a live report.
      this.recheckLead(req.parentId)
      throw e
    }
  }

  private detachReportThread(threadId: string, agentId: string): void {
    this.threads.delete(threadId)
    this.threadTokenTotals.delete(threadId)
    this.reportRecovery.delete(threadId)
    this.restoreReportModel.delete(threadId)
    this.agentThread.delete(agentId)
    this.agentCwd.delete(agentId)
    this.startRoles.delete(agentId)
    this.pinnedAgents.delete(agentId)
    this.staffedModel.delete(agentId)
    this.threadEffort.delete(threadId)
    this.activeTurn.delete(threadId)
  }

  private unsubscribeReportThread(server: CodexServerLike, threadId: string): void {
    void server.request(METHOD.threadUnsubscribe, { threadId }).catch(() => undefined)
  }

  private retireStoppedReportThread(threadId: string, agentId: string): boolean {
    const info = this.threads.get(threadId)
    if (!info) return false
    const retired: RetiredReportThread = { server: info.server, unsubscribed: false, interrupts: new Set() }
    this.retiredReportThreads.set(threadId, retired)
    this.detachReportThread(threadId, agentId)
    this.staffing.cancel(agentId)
    if (!info.startUnconfirmed) this.unsubscribeRetiredReport(threadId, retired)
    return !!info.isolatedTools
  }

  private unsubscribeRetiredReport(threadId: string, retired: RetiredReportThread): void {
    if (retired.unsubscribed) return
    retired.unsubscribed = true
    this.unsubscribeReportThread(retired.server, threadId)
  }

  private cancelRetiredTurn(threadId: string, turnId: string, retired: RetiredReportThread): void {
    if (retired.server !== this.server || this.ending) return
    if (this.completedTurns.has(turnId)) {
      this.unsubscribeRetiredReport(threadId, retired)
      return
    }
    if (retired.interrupts.has(turnId)) return
    retired.interrupts.add(turnId)
    void retired.server.request(METHOD.turnInterrupt, { threadId, turnId }).then(
      () => this.unsubscribeRetiredReport(threadId, retired),
      (e: Error) => {
        retired.interrupts.delete(turnId)
        this.log('warn', `Could not interrupt a late turn on stopped thread ${threadId}: ${e.message}`)
      }
    )
  }

  /** Record terminal handbacks as soon as the old server is retired, even if the replacement fails to start. */
  private retireIsolatedReports(): { parentId: string; text: string }[] {
    const deliveries: { parentId: string; text: string }[] = []
    for (const [threadId, info] of this.threads) {
      if (!info.isolatedTools) continue
      this.detachReportThread(threadId, info.agentId)
      const child = this.agents.get(info.agentId)
      // An interrupted report can take a later message, but has not sent a terminal handback yet.
      if (!child || child.state === 'error' || (child.state === 'done' && child.activity !== INTERRUPTED_ACTIVITY)) continue
      this.heldReports.delete(child.id)
      this.ctx.delegation?.ended(child.id)
      this.finishAgent(child.id, 'failed')
      this.setState(child.id, 'error', 'Isolated report ended when Codex restarted')
      const parentId = child.parentId ?? ROOT_AGENT_ID
      const text = reportMessage(child, { status: 'failed', error: 'Codex restarted' })
      this.transcript(parentId, { kind: 'system', text: `${child.handle ?? child.name} failed.`, detail: text }, { source: 'harness' })
      deliveries.push({ parentId, text })
    }
    return deliveries
  }

  // ---------- MCP ----------

  /**
   * request_mcp_install was approved: RunManager added the server to the run. Codex reads MCP servers when the
   * app-server starts (`-c mcp_servers.*`, with secrets forwarded through its environment), so a server added
   * mid-run needs a restart. The restart waits until no turn is running (it would cut the install call itself
   * short otherwise), re-launches with every server and thread/resumes each thread; the orchestrator is then
   * told the server is connected. Returns the prefix with availability 'after-idle': the tools appear after the restart, never now.
   */
  private async addMcpServer(spec: McpServerSpec): Promise<McpAttachResult> {
    if (!this.ctx.resolvedMcpServers) throw new Error('This run cannot attach MCP servers; the server is available from the next run.')
    this.mcpRestartPending = true
    this.restartOrigin.tool = true
    this.pendingMcpPrefixes.push(mcpToolPrefix(spec.name))
    this.log('info', `MCP server ${spec.name} will be attached when the agents are idle (Codex reads MCP servers at start-up).`)
    void this.maybeRestartForMcp()
    return { prefix: mcpToolPrefix(spec.name), availability: 'after-idle' }
  }

  /**
   * An approved propose_mcp_servers / propose_skills changed the run's own project and RunManager already updated
   * ctx.mcpServers() / resolvedMcpServers() / skills(). An MCP change marks the same restart-at-idle pending as
   * addMcpServer (the restart rebuilds the launch config from the live list, so a removed or disabled server is simply
   * not in it) and answers 'after-idle'. A skills-only change is 'now': list_skills / load_skill read ctx.skills() at
   * call time. Codex's native skill lock is not redone here: a newly linked skill is not re-locked natively, which
   * only matters for native skills, and those stay locked.
   *
   * Roles (an approved org chart, ConfigChange.roles; RunManager already rewrote ctx.roles in place): spawn_report reads
   * the live roster at call time (CodexAgentNetwork holds ctx.roles itself and the root's Role object), so the next spawn
   * already uses it and a removed or unknown role is refused at once. Threads that exist keep their start-time
   * definition (pinRosterAgents). The root thread's developer instructions (its prompt, the reports it lists, the tool
   * notes) were fixed at thread start: when instructionsFor(root) now differs from what Codex last received, the root
   * is resumed with the new ones at the next restart at idle (shared with MCP, coalesced) and told once it is in place:
   * 'after-idle'. When they are the same, 'now'. A change of the root's own tool list (canSpawn flipped) cannot reach a
   * running thread (Codex fixes dynamic tools at thread/start). RunManager never moves the root's canSpawn mid-run, so
   * this is a defensive path only: rejected, so the tool says the chart applies from the next run (were ctx.roles moved
   * anyway, the spawn gate already follows it).
   * The combined answer is 'after-idle' when any part is.
   */
  private async configChanged(change: ConfigChange): Promise<ConfigChangeResult> {
    return this.applyConfigChange(change, 'tool')
  }

  /**
   * RuntimeSession.hostConfigChanged: the user changed this run's project in OrgAI (or approved it in another session);
   * RunManager already moved ctx (project, servers, skills, roles; rosterApplied for roles) as for configChanged, and it
   * is applied the same way. The orchestrator did not ask, so it is told once, never with a turn of its own:
   * - 'after-idle' (an MCP change, or a roster change the root's instructions must take): the restart at idle (at once
   *   when nothing runs) carries the notice; a restart that holds only the user's change keeps it for the next message.
   * - 'now' (skills: list_skills / load_skill read ctx.skills() at call time; a roster change the root's instructions
   *   already match): one notice naming the skills and roles in effect, in line while the orchestrator is in a turn,
   *   else with the next message to it (the user's, or a harness message). A held run keeps it for the user's next message.
   * Rejects for a setup-like or ending session (the change applies from the next run).
   */
  async hostConfigChanged(change: ConfigChange): Promise<ConfigChangeResult> {
    if (this.setupLike) throw new Error('Setup-like runs do not take project config changes.')
    if (this.ending || this.ended) throw new Error('The session is ending; the change applies from the next run.')
    const result = await this.applyConfigChange(change, 'host')
    if (result.availability === 'after-idle') return result
    let text: string
    try {
      const skills = change.skills
        ? (this.ctx.skills?.() ?? []).filter((s) => s.roleIds.length).map((s) => ({ name: s.name, roles: this.ctx.roles.filter((r) => s.roleIds.includes(r.id)) }))
        : undefined
      const roster = change.roles
        ? {
            roles: [...change.roles.added, ...change.roles.changed].map((id) => this.ctx.roles.find((r) => r.id === id)).filter((r): r is Role => !!r && r.reportsTo !== null),
            removed: change.roles.removed.filter((id) => !this.ctx.roles.some((r) => r.id === id)).map((id) => this.ctx.retiredRoles?.().find((r) => r.id === id)?.name ?? id)
          }
        : undefined
      text = hostChangeNotice({ prefix: 'Harness:', ...(skills ? { skills, skillTool: SKILL_HARNESS_TOOLS.load } : {}), ...(roster ? { roster } : {}) })
    } catch (e) {
      this.log('warn', `Could not list the changed configuration for the orchestrator: ${this.redact((e as Error)?.message ?? String(e))}`)
      text = hostChangeNotice({ prefix: 'Harness:' })
    }
    this.deliverHostNotice(text, 'The user changed the configuration; in effect now')
    return result
  }

  /** The orchestrator is in a turn (or one is starting for a message already sent). */
  private rootBusy(): boolean {
    const root = this.agents.get(ROOT_AGENT_ID)
    return (!!this.rootThreadId && this.activeTurn.has(this.rootThreadId)) || (!!root && root.state !== 'idle' && root.state !== 'done' && root.state !== 'error')
  }

  /**
   * Deliver a notice about the user's own change without starting a turn: a held run keeps it for the user's next
   * message, a busy orchestrator reads it in line, an idle one gets it with the next message to it. True when it waits.
   */
  private deliverHostNotice(text: string, summary: string): boolean {
    if (this.continuation.isHeld()) {
      this.heldDeliveries.push({ parentId: ROOT_AGENT_ID, text })
      this.transcript(ROOT_AGENT_ID, { kind: 'system', text: summary, detail: text }, { source: 'harness' })
      return true
    }
    if (this.rootBusy()) {
      // Steer only (review M1): sendToThread falls back to turn/start when the steer fails or no turn is running, which
      // would start a turn of its own. Not steerable: the notice waits for the next message to the orchestrator.
      this.transcript(ROOT_AGENT_ID, { kind: 'system', text: summary, detail: text }, { source: 'harness' })
      this.noteActivity('message')
      void this.steerRootWithHostNotice(text)
      return false
    }
    this.hostNotes.push(text)
    this.transcript(ROOT_AGENT_ID, { kind: 'system', text: summary, detail: text }, { source: 'harness' })
    this.log('info', 'The user changed the configuration while the orchestrator was idle; it is told with the next message.')
    return true
  }

  /**
   * Put a host notice into the root's running turn with turn/steer, in the root thread's FIFO (so a turn/start queued
   * before it has its id by then). Never turn/start: with no running root turn, or when the steer is refused, the
   * notice waits in hostNotes for the next message to the orchestrator (or, once the run is held, the user's next message).
   */
  private steerRootWithHostNotice(text: string, notice = 'the configuration change'): Promise<void> {
    const threadId = this.rootThreadId
    const generation = this.interruptGeneration
    const wait = (): void => {
      if (this.ending) return
      if (this.continuation.isHeld()) this.heldDeliveries.push({ parentId: ROOT_AGENT_ID, text })
      else this.hostNotes.push(text)
    }
    if (!threadId) {
      wait()
      return Promise.resolve()
    }
    return this.serialized(threadId, async () => {
      const turnId = this.activeTurn.get(threadId)
      if (turnId && !this.ending && !this.continuation.isHeld() && generation === this.interruptGeneration) {
        try {
          await this.server.request(METHOD.turnSteer, { threadId, input: userInput(text), expectedTurnId: turnId })
          return
        } catch (e) {
          this.log('info', `Could not steer the running turn with ${notice} (${this.redact((e as Error)?.message ?? String(e))}); it is told with the next message.`)
        }
      }
      wait()
    }).catch((e: unknown) => {
      this.log('warn', `Could not deliver ${notice}: ${this.redact((e as Error)?.message ?? String(e))}`)
      wait()
    })
  }

  /** configChanged's work for the tool path and the host path (`origin`, which the restart notice names). */
  private async applyConfigChange(change: ConfigChange, origin: 'tool' | 'host'): Promise<ConfigChangeResult> {
    let after = false
    if (change.roles) after = this.rosterChanged(change.roles) || after
    if (change.mcp) {
      if (!this.ctx.resolvedMcpServers) throw new Error('This run cannot attach MCP servers; the change applies from the next run.')
      const live = new Set((this.ctx.mcpServers?.() ?? []).map((s) => s.name))
      for (const name of change.mcp.upserted) {
        const prefix = mcpToolPrefix(name)
        if (live.has(name) && !this.pendingMcpPrefixes.includes(prefix)) this.pendingMcpPrefixes.push(prefix)
      }
      this.mcpRestartPending = true
      this.log('info', 'The MCP configuration changed; Codex is restarted to apply it when the agents are idle.')
      after = true
      this.stillReachable(change.mcp, origin)
    }
    if (after) {
      this.restartOrigin[origin] = true
      void this.maybeRestartForMcp()
    }
    return { availability: after ? 'after-idle' : 'now' }
  }

  /** Record which MCP servers the app-server being started runs (enabled and not skipped by buildLaunchConfig). */
  private noteLaunchedMcp(servers: readonly ResolvedMcpServer[], launch: LaunchConfig): void {
    const skipped = new Set(launch.skipped.map((s) => s.name))
    this.launchedServers = servers.filter(({ spec }) => spec.enabled && !skipped.has(spec.name))
    this.launchedMcp = new Map(servers
      .filter(({ spec }) => spec.enabled && !skipped.has(spec.name))
      .map(({ spec }) => [spec.name, spec.connectorId ? connectorById(spec.connectorId)?.name : undefined]))
  }

  private logMcpStartupFailure(failure: Extract<CodexUpdate, { type: 'mcpStartupFailure' }>): void {
    const name = failure.serverName
    let subject = 'An MCP server'
    if (name && isValidMcpServerName(name) && this.launchedMcp.has(name)) {
      const connector = this.launchedMcp.get(name)
      subject = `MCP server ${name}${connector ? ` (${connector})` : ''}`
    }
    const reauthorize = 'Codex reported that this service needs reauthorization. Reconnect it in Tools and services and start a new session.'
    if (failure.crossOriginRedirect) {
      const checkEndpoint = "Check that the configured URL in Tools and services is the service's direct MCP endpoint."
      const checkAuth = failure.reauthenticationRequired ? reauthorize : 'If the service redirects to sign-in, check its authorization in Tools and services.'
      this.log('warn', `${subject}: Codex blocked an HTTP redirect to a different origin during startup. ${checkEndpoint} ${checkAuth}`)
    } else if (failure.reauthenticationRequired) {
      this.log('warn', `${subject} failed to start. ${reauthorize}`)
    } else {
      this.log('warn', `${subject} failed to start. Check its setup in Tools and services.`)
    }
  }

  /**
   * An MCP change removed or switched off servers the running app-server has. Codex runs MCP tools inside its app-server:
   * the app-server protocol (0.167.0 typings) sends OrgAI no request before a native MCP tool call runs (its server
   * requests are command / file / permission approvals, OrgAI's own dynamic tools, user input and MCP elicitations an
   * MCP server starts; item/started is a notification), and thread/settings/update has no MCP or tool fields. So OrgAI
   * cannot refuse such a call before the restart at idle, and says so plainly: a run warning, and for the user's change
   * a notice to the orchestrator (never a turn of its own) asking it not to call them. Codex does not enforce per-role
   * grants either (review M6), so an ungrant changes nothing here before or after the restart.
   */
  private stillReachable(mcp: NonNullable<ConfigChange['mcp']>, origin: 'tool' | 'host'): void {
    let liveEnabled: Set<string>
    try {
      liveEnabled = new Set((this.ctx.mcpServers?.() ?? []).filter((s) => s.enabled).map((s) => s.name))
    } catch {
      liveEnabled = new Set()
    }
    const names = [...new Set([...mcp.removed, ...mcp.upserted])].filter((n) => this.launchedMcp.has(n) && !liveEnabled.has(n))
    if (!names.length) return
    const list = names.slice(0, HOST_NOTICE_LIST_CAP).join(', ') + (names.length > HOST_NOTICE_LIST_CAP ? `, and ${names.length - HOST_NOTICE_LIST_CAP} more` : '')
    this.log(
      'warn',
      `MCP server${names.length === 1 ? '' : 's'} ${list} ${names.length === 1 ? 'was' : 'were'} removed or turned off, but ${names.length === 1 ? 'stays' : 'stay'} reachable to every agent of this run until Codex restarts when the agents are idle: Codex runs MCP tools itself and gives OrgAI no point to refuse a call before it runs.`
    )
    if (origin !== 'host') return
    const text = hostChangeNotice({ prefix: 'Harness:', reachableUntilRestart: names })
    this.reachableNotes.push({ names: [...names], text })
    this.deliverHostNotice(text, `MCP server${names.length === 1 ? '' : 's'} ${list} removed; reachable until Codex restarts`)
  }

  /** configChanged's roles part. True when the root must be brought in line at the next restart ('after-idle'). Throws when it cannot. */
  private rosterChanged(roles: NonNullable<ConfigChange['roles']>): boolean {
    if (this.setupLike) throw new Error('This run keeps its own roles; the org chart applies from the next run.')
    const toolNames = this.toolsFor(this.root, true).names
    // Defensive: RunManager keeps the root's canSpawn as the run started, so this only fires on a caller that did not.
    if (this.rootToolNames && !sameList(toolNames, this.rootToolNames)) {
      throw new Error("the orchestrator's own tools would change, which a running Codex thread cannot take")
    }
    this.pinRosterAgents([...roles.changed, ...roles.removed])
    for (const id of [...roles.added, ...roles.changed]) if (!this.pendingRosterRoles.includes(id)) this.pendingRosterRoles.push(id)
    if (!this.rootInstructionsStale()) {
      // Nothing the root was told moved: in effect now. An earlier change's pending refresh still sends its message
      // (maybeRestartForMcp skips the restart itself once the root is in line).
      if (!this.rosterRestartPending) this.pendingRosterRoles = []
      this.log('info', 'The org chart changed; new reports use it now.')
      return false
    }
    this.rosterRestartPending = true
    this.log('info', "The org chart changed; the orchestrator's instructions are updated when the agents are idle (Codex restart).")
    return true
  }

  /** The root thread's developer instructions differ from what instructionsFor builds from the live roster now. */
  private rootInstructionsStale(): boolean {
    if (!this.rootThreadId) return false // the root thread starts with the live roster
    const sent = this.sentInstructions.get(this.rootThreadId)
    return sent === undefined || sent !== this.instructionsFor(this.root, true)
  }

  /** Threads of these roles that exist now keep their start-time definition (never the root). */
  private pinRosterAgents(roleIds: string[]): void {
    const ids = new Set(roleIds)
    for (const info of this.threads.values()) {
      if (info.agentId === ROOT_AGENT_ID) continue
      const roleId = this.startRoles.get(info.agentId)?.id ?? this.agents.get(info.agentId)?.roleId
      if (roleId && ids.has(roleId)) this.pinnedAgents.add(info.agentId)
    }
  }

  /** The role a thread is resumed with after a restart: a pinned agent's start-time snapshot, else the live one. */
  private resumeRoleOf(agentId: string): Role {
    if (agentId === ROOT_AGENT_ID) return this.root
    const pinned = this.pinnedAgents.has(agentId) ? this.startRoles.get(agentId) : undefined
    if (pinned) {
      // Grants still follow the live role (grant changes reach running agents); nothing else moves. Both are taken from
      // the live role as they are, absent included: a full ungrant deletes the field, and the pin must never restore it.
      const live = this.net.roleOf(agentId)
      const role: Role = { ...pinned }
      delete role.mcpServers
      delete role.skills
      if (live?.mcpServers) role.mcpServers = [...live.mcpServers]
      if (live?.skills) role.skills = [...live.skills]
      return role
    }
    return this.net.roleOf(agentId) ?? this.root
  }

  /** The harness message once a roster refresh is in place, or '' when none was pending. */
  private rosterNotice(ids: string[]): string {
    const names = ids
      .map((id) => this.ctx.roles.find((r) => r.id === id))
      .filter((r): r is Role => !!r && r.reportsTo !== null)
      .map((r) => datum(r.name, 60))
    return `Harness: the org chart change is in place now: your instructions list the roles as they are in this run.${names.length ? ` You can delegate to ${names.join(', ')}.` : ''}`
  }

  /** Where the pending restart's changes came from; reset, since the restart about to run takes them all. */
  private takeRestartOrigin(): { host: boolean; tool: boolean } {
    const origin = this.restartOrigin
    this.restartOrigin = { host: false, tool: false }
    this.restartWaits = 0
    // A change of the run's own with no recorded origin (an older caller) counts as the run's.
    return origin.host || origin.tool ? origin : { host: false, tool: true }
  }

  /**
   * The message after a restart (or a roster refresh that needed none). The run's own change was promised a message, so
   * it starts a turn when the orchestrator is idle; while the run is held for the user it waits for their next message
   * (review fix: it used to start a turn against the interrupt). The user's change alone (hostConfigChanged) never starts
   * a turn (deliverHostNotice). Returns true when the notice waits.
   */
  private deliverRestartNotice(text: string, activity: string, origin: { host: boolean; tool: boolean }): boolean {
    const body = origin.host ? text.replace(/^Harness: /, `Harness: ${HOST_CHANGE_LEAD}${origin.tool ? ' This message also covers changes approved in this run.' : ''} `) : text
    const summary = origin.host ? 'The user changed the configuration; in effect now' : 'Configuration change in effect'
    if (origin.host && !origin.tool) return this.deliverHostNotice(body, summary)
    if (this.continuation.isHeld()) {
      this.heldDeliveries.push({ parentId: ROOT_AGENT_ID, text: body })
      this.transcript(ROOT_AGENT_ID, { kind: 'system', text: summary, detail: body }, { source: 'harness' })
      return true
    }
    this.notifyOrchestrator(body, activity, { beforeRestart: true, onHeld: () => this.heldDeliveries.push({ parentId: ROOT_AGENT_ID, text: body }) })
    return false
  }

  /**
   * A root turn ended with a restart pending that other turns (reports still working) keep from starting: count it and,
   * after a few, say so in the run log rather than wait silently (the Claude adapter's noteRestartWait).
   */
  private noteRestartWait(): void {
    if (!(this.mcpRestartPending || this.rosterRestartPending) || this.restarting || this.activeTurn.size === 0) {
      if (!(this.mcpRestartPending || this.rosterRestartPending)) this.restartWaits = 0
      return
    }
    this.restartWaits += 1
    const n = this.restartWaits
    if (n === CODEX_RESTART_WAIT_WARN_TURNS || (n > CODEX_RESTART_WAIT_WARN_TURNS && (n - CODEX_RESTART_WAIT_WARN_TURNS) % 5 === 0)) {
      this.log('warn', `An approved configuration change has waited ${n} turns for Codex to restart (reports are still working). It reaches the agents once no agent is in a turn.`)
    }
  }

  private async maybeRestartForMcp(): Promise<void> {
    if ([...this.userStopped.values()].some((stop) => stop.awaitingEnd)) return
    if ([...this.spawnStops.values()].some((stop) => stop.pending > 0) || !(this.mcpRestartPending || this.rosterRestartPending) || this.restarting || this.ending || this.activeTurn.size > 0 || this.threadStarts > 0 || this.queues.size > 0) return
    // A roster-only restart that an earlier restart already covered (the root was resumed with the live roster): no
    // restart, just the message the tool promised.
    if (!this.mcpRestartPending && !this.rootInstructionsStale()) {
      this.rosterRestartPending = false
      const origin = this.takeRestartOrigin()
      this.deliverRestartNotice(this.rosterNotice(this.pendingRosterRoles.splice(0)), 'Reading the new org chart…', origin)
      this.flushRestartSends()
      return
    }
    const mcpRestart = this.mcpRestartPending
    const rosterRestart = this.rosterRestartPending
    const origin = this.takeRestartOrigin()
    this.restarting = true
    this.mcpRestartPending = false
    this.rosterRestartPending = false
    this.noteActivity('restart')
    // End session can land during any await below. stop() / endRun() close whatever `this.server` is at that moment,
    // so a server this restart created after that would never be closed: check `ending` before creating one, and close
    // the one we made when the run ended while it started (review round 2).
    let created: CodexServerLike | undefined
    let notified = false
    const abandon = (): void => {
      this.restarting = false
      if (created) {
        this.unwire()
        created.close()
      }
    }
    try {
      // A roster-only restart of a run without resolvedMcpServers relaunches with what the run started with: none.
      const servers = withoutControlEnv(this.ctx.resolvedMcpServers ? await this.ctx.resolvedMcpServers() : [])
      this.noteMcpSecrets(servers)
      if (this.ending) return abandon()
      const writableRoots = codexWritableRoots(this.ctx)
      const launch = await this.buildLaunch(servers, {
        ...trustLaunchOpts(this.ctx),
        writableRoots,
        mcpApproval: this.mcpApprovalMode()
      })
      if (this.ending) return abandon()
      const old = this.server
      this.unwire()
      old.close()
      for (const handback of this.retireIsolatedReports()) {
        const deferReport = this.continuation.isHeld() || (origin.host && !origin.tool)
        if (deferReport) this.heldDeliveries.push(handback)
        else this.deliverReport(handback, { transcript: false, restartPriority: true })
        this.wakeReportWaiters(handback.parentId, deferReport ? 'interrupted' : 'changed')
        this.recheckLead(handback.parentId)
      }
      await Promise.race([old.exited, new Promise((r) => setTimeout(r, EXIT_WAIT_MS))])
      if (this.ending) return abandon()
      this.launch = launch
      this.noteLaunchedMcp(servers, launch)
      this.launchWritableRoots = writableRoots
      this.workspaceTemp = undefined
      await this.startServer(launch, (server) => {
        created = server
        this.server = server
        this.wire(server)
      })
      if (this.ending) return abandon()
      this.readWorkspaceTempAtLaunch(this.server)
      for (const [threadId, info] of this.threads) {
        if (this.ending) return abandon()
        // A thread whose role an org change rewrote or removed keeps its start-time definition (resumeRoleOf); the root
        // and every other thread are resumed from the live roster.
        const role = this.resumeRoleOf(info.agentId)
        const wt = this.integrator.worktreeOf(info.agentId)
        // threadParams re-derives the policy (mode and reference folders read now); the thread keeps the new one.
        const { dynamicTools: _t, serviceName: _s, ...resume } = this.threadParams(role, info.agentId === ROOT_AGENT_ID, wt?.path ?? this.ctx.project.path, undefined, this.staffedModel.get(info.agentId))
        void _t
        void _s
        const pinnedText = this.pinnedAgents.has(info.agentId) ? this.sentInstructions.get(threadId) : undefined
        if (pinnedText !== undefined) resume.developerInstructions = pinnedText
        info.policy = this.policyFor(role)
        try {
          await this.startThread({ threadId, ...resume }, METHOD.threadResume)
          info.server = this.server
        } catch (e) {
          if (info.agentId === ROOT_AGENT_ID) throw e
          this.log('warn', `Could not resume the thread of ${this.agents.get(info.agentId)?.name ?? info.agentId}: ${this.redact((e as Error)?.message ?? String(e))}`)
          this.setState(info.agentId, 'error', 'Lost its session in a restart')
          this.recheckLead(this.agents.get(info.agentId)?.parentId)
        }
      }
      if (this.ending) return abandon()
      this.activeTurn.clear()
      // The removed servers are gone now: a "still reachable until the restart" notice nobody read yet is out of date, and
      // this restart's notice says what is in place.
      // A note whose server this app-server was launched with is still true (the removal landed after the server list was
      // read): the unsent ones are merged into one fresh notice naming only those servers, and one more restart is due.
      let stillLaunched = false
      if (this.reachableNotes.length) {
        const notes = this.reachableNotes.splice(0)
        const kept = new Set<string>()
        for (const note of notes) {
          const live = note.names.filter((n) => this.launchedMcp.has(n))
          if (live.length) stillLaunched = true
          const unsent = this.hostNotes.includes(note.text) || this.heldDeliveries.some((m) => m.text === note.text)
          this.hostNotes = this.hostNotes.filter((t) => t !== note.text)
          this.heldDeliveries = this.heldDeliveries.filter((m) => m.text !== note.text)
          if (unsent) for (const n of live) kept.add(n)
        }
        if (kept.size) {
          const names = [...kept]
          const text = hostChangeNotice({ prefix: 'Harness:', reachableUntilRestart: names })
          this.reachableNotes.push({ names, text })
          const list = names.slice(0, HOST_NOTICE_LIST_CAP).join(', ') + (names.length > HOST_NOTICE_LIST_CAP ? `, and ${names.length - HOST_NOTICE_LIST_CAP} more` : '')
          this.deliverHostNotice(text, `MCP server${names.length === 1 ? '' : 's'} ${list} removed; reachable until Codex restarts`)
        }
        if (stillLaunched) {
          this.mcpRestartPending = true
          this.restartOrigin.host = true
        }
      }
      this.log('info', `Codex restarted with ${servers.filter((s) => s.spec.enabled).length} MCP server(s).`)
      // One harness message for everything this restart brought in (MCP and / or the roster).
      const parts: string[] = []
      if (mcpRestart) {
        const prefixes = this.pendingMcpPrefixes.splice(0)
        const whose = origin.tool ? ' you requested' : ''
        parts.push(
          prefixes.length
            ? `Harness: the MCP server${prefixes.length === 1 ? '' : 's'}${whose} ${prefixes.length === 1 ? 'is' : 'are'} connected now. Tool names start with ${prefixes.join(' and ')}. Calls may still ask the user for permission.`
            : stillLaunched
              ? 'Harness: the MCP configuration change is in place now.'
              : 'Harness: the MCP configuration change is in place now. Tools of servers that were disabled or removed are gone.'
        )
      }
      // The root was resumed with instructions built from the live roster just now. A roster change that landed during
      // this restart is either already in them (told now) or still stale (rosterRestartPending stays for the next one).
      if ((rosterRestart || this.rosterRestartPending) && !this.rootInstructionsStale()) {
        this.rosterRestartPending = false
        parts.push(this.rosterNotice(this.pendingRosterRoles.splice(0)))
      }
      // A held run, or a restart for the user's change alone, starts no turn: the notice waits (deliverRestartNotice).
      notified = parts.length > 0 && !this.deliverRestartNotice(parts.join('\n\n'), mcpRestart ? 'Using a new MCP server…' : 'Reading the new org chart…', origin)
    } catch (e) {
      // stop() closed the new server while it started: the run is ending, not failing.
      if (this.ending) return abandon()
      this.restarting = false
      const why = this.redact((e as Error)?.message ?? String(e))
      if (origin.host && !origin.tool) {
        // Only the user's own change in OrgAI asked for this restart (review M3): a desktop save must not fail the run.
        // The old app-server is gone, so the session ends paused and waits for the user (no automatic resume: nothing
        // was going to start a turn, as on Claude).
        this.log('warn', `Could not restart Codex to apply the change you made in OrgAI: ${why}. The run is paused until you continue it.`)
        this.transcript(ROOT_AGENT_ID, { kind: 'system', text: 'The session could not be restarted after the change you made in OrgAI. The run is paused.', detail: why }, { source: 'harness' })
        this.setState(ROOT_AGENT_ID, 'idle', 'Paused')
        this.endRun(undefined, { reason: 'The session could not be restarted after the change you made in OrgAI. Your change could not be applied to this session; the run waits for your next message.' })
        return
      }
      this.fail(`Could not restart Codex to ${mcpRestart ? 'attach the MCP server' : 'apply the org chart change'}: ${why}`)
      return
    }
    this.restarting = false
    this.flushRestartSends()
    this.noteActivity('restart')
    // A change that arrived while this restart ran is not lost: the root turn the message starts ends in
    // maybeRestartForMcp (turnCompleted); with no message there is no turn, so check now.
    if ((!notified || this.reachableNotes.length > 0) && (this.mcpRestartPending || this.rosterRestartPending)) void this.maybeRestartForMcp()
  }
}

export class CodexAdapter implements RuntimeAdapter {
  readonly id = 'codex' as const

  constructor(private options: CodexAdapterOptions = {}) {}

  async start(ctx: RuntimeContext): Promise<RuntimeSession> {
    return new CodexSession(ctx, this.options)
  }

  /**
   * One-shot completion on an ephemeral, tool-less thread: read-only sandbox, approvals never, the system text as
   * developer instructions. Returns the final agent message.
   */
  async complete(input: CompletionInput): Promise<string> {
    const connection = input.connection ?? (await this.options.completionConnection?.())
    const model = codexModelFor(input.model, connection)
    // One-shot completions never run in the project folder: its AGENTS.md must not reach the model (project docs off,
    // empty temp dir as cwd). Nothing in a tool-less read-only thread needs the folder.
    const launch = buildLaunchConfig(connection, [], { noProjectDocs: true })
    const scratchCwd = tmpdir()
    // The catalog override here too: a tool-less thread would otherwise still carry Codex's multi-agent tools and rule.
    // A failed start with it follows startServer's rules: a transient failure is retried once with it, anything else once
    // without it, and the catalog is rejected for the process only when that worked and the failure names the catalog.
    let catalog: string | undefined
    const open = (withCatalog: boolean): CodexServerLike => {
      catalog = undefined
      const options: CodexAppServerOptions = {
        cwd: scratchCwd,
        env: launch.env,
        config: launch.config,
        startLockHeld: true,
        ...(withCatalog
          ? {
              prepareConfig: catalogPreparer(this.options, () => model ? [model] : [], (r) => {
                if (r.status === 'written' || r.status === 'cached') catalog = r.path
              })
            }
          : {})
      }
      const s = this.options.createServer ? this.options.createServer(options) : new CodexAppServer(options)
      listen(s)
      return s
    }
    let server!: CodexServerLike
    let starting = true
    let text = ''
    let final = ''
    let failure: string | undefined
    let tokens: { input: number; output: number; cachedInput: number } | undefined
    let done!: () => void
    const completed = new Promise<void>((resolve) => (done = resolve))
    const mapper = new CodexEventMapper()
    const listen = (s: CodexServerLike): void => {
      s.onNotification((method, params) => {
        if (s !== server) return
        for (const u of mapper.handle(method, params)) {
          // thread/tokenUsage/updated carries the thread's running total; the last one is the completion's spend.
          if (u.type === 'tokens') tokens = { input: u.input, output: u.output, cachedInput: u.cachedInput }
          if (u.type === 'text') text += (text ? '\n\n' : '') + u.text
          if (u.type === 'turnCompleted') {
            final = u.result ?? ''
            if (u.status === 'failed') failure = u.error?.message ?? 'the turn failed'
            done()
          }
        }
      })
      s.onServerRequest(async (method) => {
        // Nothing may run: decline every approval and tool call.
        if (method === SERVER_REQUEST.toolCall) return toolResponse('No tools are available.', false)
        if (method === SERVER_REQUEST.mcpElicitation) return { action: 'decline', content: null, _meta: null }
        return { decision: 'decline' }
      })
      s.onExit((code, error) => {
        // An abandoned app-server, or a first start with the catalog override (retried below), is not the completion's failure.
        if (s !== server || (starting && catalog)) return
        failure ??= error?.message ?? codexExitMessage(code, s.stderrTail?.())
        done()
      })
    }
    server = open(true)
    let timer: ReturnType<typeof setTimeout> | undefined
    // The caller gave up (run-title timeout, run stopped): end the turn wait, kill the app-server at once so pending
    // requests reject, and settle whichever step is awaited (start, thread/start, turn/start) even if one hangs.
    let cancel!: (e: Error) => void
    const cancelled = new Promise<never>((_, reject) => (cancel = reject))
    cancelled.catch(() => {})
    const step = <T>(p: Promise<T>): Promise<T> => Promise.race([p, cancelled])
    const onAbort = (): void => {
      failure ??= 'the completion was cancelled'
      done()
      cancel(new Error('Completion cancelled'))
      server.close()
    }
    if (input.signal?.aborted) throw new Error('Completion cancelled')
    input.signal?.addEventListener('abort', onAbort, { once: true })
    try {
      // One start at a time per Codex home (lockedStart); an abort leaves the lock queue whether waiting or holding.
      const startOnce = (s: CodexServerLike): Promise<unknown> => step(lockedStart(s, launch.env, this.options.clientVersion, input.signal))
      try {
        let failed: { path: string; text: string } | undefined
        let transientRetried = false
        for (;;) {
          try {
            await startOnce(server)
          } catch (e) {
            if (!catalog || input.signal?.aborted) throw e
            failed = { path: catalog, text: startFailureText(e, server) }
            server.close()
            const transient = !transientRetried && catalogStartFailure(failed.text) === 'transient'
            if (transient) transientRetried = true
            server = open(transient)
            continue
          }
          break
        }
        if (failed && !catalog && catalogStartFailure(failed.text) === 'catalog') rejectNativeCatalog(failed.path)
      } finally {
        starting = false
      }
      if (input.signal?.aborted) throw new Error('Completion cancelled')
      const res = await step(server.request(METHOD.threadStart, {
        ephemeral: true,
        approvalPolicy: 'never',
        approvalsReviewer: 'user',
        sandbox: 'read-only',
        developerInstructions: input.system,
        cwd: scratchCwd,
        ...(model ? { model } : {}),
        serviceName: ORGAI_SERVICE
      }))
      const thread = parseThreadResult(res)
      if (!thread) throw new Error('thread/start returned no thread id')
      await step(server.request(METHOD.turnStart, { threadId: thread.threadId, input: userInput(input.prompt) }))
      await Promise.race([completed, new Promise<never>((_, rej) => (timer = setTimeout(() => rej(new Error('Completion timed out')), this.options.completionTimeoutMs ?? 180_000)))])
      if (failure) throw new Error(`Completion failed: ${failure}`)
      if (tokens && input.onUsage) {
        // Codex's input count includes cached tokens (same split as a run's agents).
        try {
          input.onUsage({
            tokens: { input: Math.max(0, tokens.input - tokens.cachedInput), output: tokens.output, cacheRead: Math.min(tokens.cachedInput, tokens.input), cacheWrite: 0 },
            ...(model ? { model } : {})
          })
        } catch {
          // A reporting failure never fails the completion.
        }
      }
      return final || text
    } finally {
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', onAbort)
      server.close()
    }
  }
}

/**
 * The path-looking strings anywhere in a Codex permissions request (absolute, `~`), at most 64 of them and 8 levels
 * deep: the folders a granted profile would open (writable or readable roots).
 */
export function requestedPaths(requested: unknown): string[] {
  const out: string[] = []
  const visit = (v: unknown, depth: number): void => {
    if (out.length >= 64 || depth > 8) return
    if (typeof v === 'string') {
      if (/^(?:\/|~(?:$|[\\/])|[a-zA-Z]:[\\/]|\\\\)/.test(v)) out.push(v)
      return
    }
    if (Array.isArray(v)) for (const x of v) visit(x, depth + 1)
    else if (v && typeof v === 'object') for (const x of Object.values(v as Record<string, unknown>)) visit(x, depth + 1)
  }
  visit(requested, 0)
  return out
}
