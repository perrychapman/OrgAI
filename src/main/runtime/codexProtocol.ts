import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { ImageAttachment, McpServerSpec, PermissionMode } from '@shared/types'
import type { HarnessTool } from './harnessTools'
import type { ResolvedMcpServer, RunConnection } from './types'
import { safeMcpRedirectError } from './codexMcp'
import { mcpServerOfRule } from './ruleMatch'

/**
 * Every Codex app-server method name, notification and request shape the adapter uses, in one place,
 * with defensive parsers (a field the server leaves out or renames degrades to a default, never a crash).
 *
 * Source of truth: `codex app-server generate-ts --experimental` of @openai/codex 0.166.0 (token-free), re-generated
 * for 0.167.0 and diffed (2026-11-12): no shape used here changed; 0.167.0 adds the `humanCommand` command-approval
 * kind (parseCommandApproval), `InitializeCapabilities.requiredHumanApproval` (not sent), `thread/guardianReview`,
 * `thread/section/changed`, a `fileId` form of audio input and `ThreadSampleParams.interruptOnCancel` (none used).
 * Re-generated for 0.169.0 and diffed (2026-11-20): ServerRequest, ServerNotification and InitializeParams unchanged; only
 * additive fields and new client methods (agentMessage `moderation`, ItemCompleted `contentTokenCount`,
 * Thread `attachedToThreadId`, the `inferenceHookDenied` CodexErrorInfo, `modelProvider/list`, `thread/prepareApprovedPlan`;
 * none used, an unknown error info already reads as a plain failure).
 * Re-generated for 0.172.0 and diffed against 0.169.0 (2026-11-27): InitializeParams, thread/turn start and resume params,
 * approval params, SandboxPolicy and rate-limit shapes unchanged. ServerNotification adds `thread/search/partial`;
 * ServerRequest drops `currentTime/read` (never handled here). Additive fields: `environmentId` on mcpToolCall items and
 * MCP status updates, `AccountUpdatedNotification.reason`, `ThreadStartParams.daybreakProgramPropagationEnrolled`.
 * CodexErrorInfo adds `apiKeySpendLimitExceeded`, `projectSpendLimitExceeded`, `organizationSpendLimitExceeded` and
 * `bioPolicy`: read as plain failures, never as a usage-limit hold (a spend limit does not reset on a schedule).
 * agentMessage `moderation.display` changed from a flat object to a `mode` union (show / hide / block); not read here.
 * Re-generated for 0.174.0 and diffed against 0.172.0 (2026-12-11): ServerRequest, ServerNotification, InitializeParams,
 * thread start / resume params, approval params, SandboxPolicy, rate-limit shapes, ThreadItem and CodexErrorInfo
 * unchanged. Additive only: client methods `account/voiceSettings/read|write`, optional
 * `DynamicToolCallParams.supportedResultFormat` (`structuredContent`; the `{ contentItems, success }` reply sent here is
 * still one arm of the new `DynamicToolCallResult`), `durationMs` on MCP status updates, `promptWellbeingResults` in
 * agentMessage `moderation`, hook `onFailure`, `ListMcpServerStatusParams.connectorId`, image `imageMetadata`. Removed:
 * `Config.client_search_provider` and the realtime `voice` param (neither sent here). Changed: `thread/guardianReview`
 * now takes a `toolCall` (never called here). No mapping change.
 * 0.179.0 documents that eligible sessions may default to auto_review. Start and resume send the reviewer explicitly.
 * The added gatewaySpendLimitExceeded error is a lasting failure, outside the usage-limit hold path.
 * VERIFIED against that schema: names and field shapes below. UNVERIFIED (needs a model turn, see
 * scripts/smoke-codex.mjs): the order and exact content of notifications during a real turn.
 */

// ---------- method names ----------

export const METHOD = {
  threadStart: 'thread/start',
  threadResume: 'thread/resume',
  turnStart: 'turn/start',
  turnSteer: 'turn/steer',
  turnInterrupt: 'turn/interrupt',
  threadUnsubscribe: 'thread/unsubscribe',
  mcpReload: 'config/mcpServer/reload',
  mcpStatusList: 'mcpServerStatus/list',
  configValueWrite: 'config/value/write',
  configRead: 'config/read',
  skillsList: 'skills/list',
  skillsConfigWrite: 'skills/config/write',
  rateLimitsRead: 'account/rateLimits/read'
} as const

/** Server -> client requests. */
export const SERVER_REQUEST = {
  commandApproval: 'item/commandExecution/requestApproval',
  fileApproval: 'item/fileChange/requestApproval',
  permissionsApproval: 'item/permissions/requestApproval',
  toolCall: 'item/tool/call',
  userInput: 'item/tool/requestUserInput',
  mcpElicitation: 'mcpServer/elicitation/request',
  /** Legacy v1 approvals; answered with a denial in case a server still sends them. */
  legacyApplyPatch: 'applyPatchApproval',
  legacyExec: 'execCommandApproval'
} as const

// ---------- small guards ----------

export type Json = unknown
export type Rec = Record<string, unknown>

export function isRec(v: unknown): v is Rec {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}
export function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined
}
export function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : []
}

// ---------- items ----------

/** A ThreadItem: always has a type and an id; every other field is read defensively through the helpers. */
export interface CodexItem extends Rec {
  type: string
  id: string
}

export function parseItem(v: unknown): CodexItem | null {
  if (!isRec(v)) return null
  const type = str(v.type)
  const id = str(v.id)
  if (!type || !id) return null
  return v as CodexItem
}

// ---------- notifications ----------

export type CodexNotification =
  | { kind: 'itemStarted'; threadId: string; turnId: string; item: CodexItem }
  | { kind: 'itemCompleted'; threadId: string; turnId: string; item: CodexItem }
  | { kind: 'agentMessageDelta'; threadId: string; itemId: string; delta: string }
  | { kind: 'reasoningDelta'; threadId: string; itemId: string; delta: string }
  | { kind: 'turnStarted'; threadId: string; turnId: string }
  | { kind: 'turnCompleted'; threadId: string; turnId: string; status: string; error?: CodexTurnError }
  | { kind: 'tokenUsage'; threadId: string; input: number; output: number; cachedInput: number; contextWindow?: number }
  | { kind: 'error'; threadId: string; turnId?: string; willRetry: boolean; error: CodexTurnError }
  | { kind: 'plan'; threadId: string; explanation?: string; steps: { step: string; status: string }[] }
  | { kind: 'warning'; threadId?: string; message: string }
  | { kind: 'mcpStartupFailure'; serverName?: string; crossOriginRedirect: boolean; reauthenticationRequired: boolean }

export interface CodexTurnError {
  message: string
  /** The codexErrorInfo variant name (e.g. 'usageLimitExceeded'), when present. */
  info?: string
  httpStatus?: number
  details?: string
}

export function parseTurnError(v: unknown): CodexTurnError | undefined {
  if (!isRec(v)) return undefined
  const message = str(v.message) ?? 'Codex reported an error'
  let info: string | undefined
  let httpStatus: number | undefined
  const raw = v.codexErrorInfo
  if (typeof raw === 'string') info = raw
  else if (isRec(raw)) {
    info = Object.keys(raw)[0]
    const inner = info ? raw[info] : undefined
    if (isRec(inner)) httpStatus = num(inner.httpStatusCode)
  }
  return { message, ...(info ? { info } : {}), ...(httpStatus !== undefined ? { httpStatus } : {}), ...(str(v.additionalDetails) ? { details: str(v.additionalDetails) } : {}) }
}

/** Parse a server notification; null for the many we do not use. */
export function parseNotification(method: string, params: unknown): CodexNotification | null {
  if (!isRec(params)) return null
  const threadId = str(params.threadId)
  switch (method) {
    case 'item/started':
    case 'item/completed': {
      const item = parseItem(params.item)
      if (!item || !threadId) return null
      return { kind: method === 'item/started' ? 'itemStarted' : 'itemCompleted', threadId, turnId: str(params.turnId) ?? '', item }
    }
    case 'item/agentMessage/delta': {
      const itemId = str(params.itemId)
      return threadId && itemId ? { kind: 'agentMessageDelta', threadId, itemId, delta: str(params.delta) ?? '' } : null
    }
    case 'item/reasoning/summaryTextDelta':
    case 'item/reasoning/textDelta': {
      const itemId = str(params.itemId)
      return threadId && itemId ? { kind: 'reasoningDelta', threadId, itemId, delta: str(params.delta) ?? '' } : null
    }
    case 'turn/started': {
      const turn = isRec(params.turn) ? params.turn : {}
      return threadId ? { kind: 'turnStarted', threadId, turnId: str(turn.id) ?? str(params.turnId) ?? '' } : null
    }
    case 'turn/completed': {
      const turn = isRec(params.turn) ? params.turn : {}
      if (!threadId) return null
      const error = parseTurnError(turn.error)
      return { kind: 'turnCompleted', threadId, turnId: str(turn.id) ?? '', status: str(turn.status) ?? 'completed', ...(error ? { error } : {}) }
    }
    case 'thread/tokenUsage/updated': {
      const usage = isRec(params.tokenUsage) ? params.tokenUsage : {}
      const total = isRec(usage.total) ? usage.total : {}
      if (!threadId) return null
      const contextWindow = num(usage.modelContextWindow)
      return {
        kind: 'tokenUsage',
        threadId,
        input: num(total.inputTokens) ?? 0,
        output: num(total.outputTokens) ?? 0,
        cachedInput: num(total.cachedInputTokens) ?? 0,
        ...(contextWindow !== undefined ? { contextWindow } : {})
      }
    }
    case 'error': {
      const error = parseTurnError(params.error)
      if (!error || !threadId) return null
      return { kind: 'error', threadId, ...(str(params.turnId) ? { turnId: str(params.turnId) } : {}), willRetry: params.willRetry === true, error }
    }
    case 'turn/plan/updated': {
      if (!threadId) return null
      const steps = arr(params.plan).flatMap((s) => (isRec(s) && str(s.step) ? [{ step: str(s.step) as string, status: str(s.status) ?? 'pending' }] : []))
      return { kind: 'plan', threadId, ...(str(params.explanation) ? { explanation: str(params.explanation) } : {}), steps }
    }
    case 'warning':
      return { kind: 'warning', ...(threadId ? { threadId } : {}), message: str(params.message) ?? 'Codex warning' }
    case 'mcpServer/startupStatus/updated': {
      const name = str(params.name)
      const error = str(params.error)
      if (!name || (params.status !== 'failed' && !error)) return null
      return {
        kind: 'mcpStartupFailure',
        // An environment-scoped registration may use the same name as a launch-config server.
        ...(params.environmentId == null ? { serverName: name } : {}),
        crossOriginRedirect: error ? safeMcpRedirectError(error) !== undefined : false,
        reauthenticationRequired: params.failureReason === 'reauthenticationRequired'
      }
    }
    default:
      return null
  }
}

// ---------- server requests ----------

export interface CommandApproval {
  threadId: string
  itemId: string
  /** Callback ID. Codex 0.179 prefixes sandbox retries with "sandbox-retry:" and keeps the original itemId. */
  approvalId?: string
  command: string
  cwd?: string
  reason?: string
  /**
   * CommandExecutionApprovalKind when the server names one ("command", "writeStdin"; 0.167.0 adds "humanCommand", a
   * managed command checkpoint that needs a one-time decision from a person). Absent = "command" (older servers).
   */
  kind?: string
}
export function parseCommandApproval(params: unknown): CommandApproval | null {
  if (!isRec(params)) return null
  const threadId = str(params.threadId)
  const itemId = str(params.itemId)
  if (!threadId || !itemId) return null
  const kind = str(params.kind)
  const approvalId = str(params.approvalId)
  return {
    threadId,
    itemId,
    ...(approvalId ? { approvalId } : {}),
    command: str(params.command) ?? '',
    ...(str(params.cwd) ? { cwd: str(params.cwd) } : {}),
    ...(str(params.reason) ? { reason: str(params.reason) } : {}),
    ...(kind ? { kind } : {})
  }
}

/** Other callbacks, including execve and writeStdin, can also have approval IDs. */
export function isSandboxRetryApproval(req: Pick<CommandApproval, 'approvalId'>): boolean {
  return req.approvalId?.startsWith('sandbox-retry:') ?? false
}

/**
 * True when a command approval must be put to a person and answered for this call only: never by a saved or session
 * rule and never with acceptForSession. That is 0.167.0's "humanCommand" (managed command policy requires a fresh
 * human approval) and, failing closed, any kind this adapter does not know. "command", "writeStdin" and no kind keep
 * the normal path. OrgAI does not send InitializeCapabilities.requiredHumanApproval, and strings in the 0.167.0 binary
 * suggest Codex then refuses such a command itself ("requires automatic review"), so this is a guard (UNVERIFIED live).
 */
export function commandApprovalNeedsPerson(req: Pick<CommandApproval, 'kind'>): boolean {
  return req.kind !== undefined && req.kind !== 'command' && req.kind !== 'writeStdin'
}

export interface FileApproval {
  threadId: string
  itemId: string
  reason?: string
  grantRoot?: string
}
export function parseFileApproval(params: unknown): FileApproval | null {
  if (!isRec(params)) return null
  const threadId = str(params.threadId)
  const itemId = str(params.itemId)
  if (!threadId || !itemId) return null
  return { threadId, itemId, ...(str(params.reason) ? { reason: str(params.reason) } : {}), ...(str(params.grantRoot) ? { grantRoot: str(params.grantRoot) } : {}) }
}

export interface PermissionsApproval {
  threadId: string
  itemId: string
  reason?: string
  /** The requested profile with null members dropped, ready to echo back as the granted profile. */
  requested: Rec
}
export function parsePermissionsApproval(params: unknown): PermissionsApproval | null {
  if (!isRec(params)) return null
  const threadId = str(params.threadId)
  const itemId = str(params.itemId)
  if (!threadId || !itemId) return null
  const requested: Rec = {}
  if (isRec(params.permissions)) for (const [k, v] of Object.entries(params.permissions)) if (v !== null && v !== undefined) requested[k] = v
  return { threadId, itemId, ...(str(params.reason) ? { reason: str(params.reason) } : {}), requested }
}

export interface DynamicToolCall {
  threadId: string
  turnId: string
  callId: string
  namespace?: string
  tool: string
  arguments: unknown
}
export function parseToolCall(params: unknown): DynamicToolCall | null {
  if (!isRec(params)) return null
  const threadId = str(params.threadId)
  const tool = str(params.tool)
  if (!threadId || !tool) return null
  return { threadId, turnId: str(params.turnId) ?? '', callId: str(params.callId) ?? '', ...(str(params.namespace) ? { namespace: str(params.namespace) } : {}), tool, arguments: params.arguments ?? {} }
}

/** DynamicToolCallResponse: one text item plus a success flag. */
export function toolResponse(text: string, success: boolean): { contentItems: { type: 'inputText'; text: string }[]; success: boolean } {
  return { contentItems: [{ type: 'inputText', text }], success }
}

export interface UserInputQuestion {
  id: string
  header: string
  question: string
  isOther: boolean
  options: { label: string; description?: string }[]
}
export function parseUserInputQuestions(params: unknown): { threadId: string; questions: UserInputQuestion[] } | null {
  if (!isRec(params)) return null
  const threadId = str(params.threadId)
  if (!threadId) return null
  const questions = arr(params.questions).flatMap((q): UserInputQuestion[] => {
    if (!isRec(q) || !str(q.id)) return []
    const options = arr(q.options).flatMap((o) => (isRec(o) && str(o.label) ? [{ label: str(o.label) as string, ...(str(o.description) ? { description: str(o.description) } : {}) }] : []))
    return [{ id: str(q.id) as string, header: str(q.header) ?? '', question: str(q.question) ?? '', isOther: q.isOther === true, options }]
  })
  return { threadId, questions }
}

// ---------- thread / turn results ----------

export function parseThreadResult(v: unknown): { threadId: string; model?: string; cwd?: string } | null {
  if (!isRec(v) || !isRec(v.thread)) return null
  const threadId = str(v.thread.id)
  if (!threadId) return null
  return { threadId, ...(str(v.model) ? { model: str(v.model) } : {}), ...(str(v.cwd) ? { cwd: str(v.cwd) } : {}) }
}

export function parseTurnId(v: unknown): string | undefined {
  return isRec(v) && isRec(v.turn) ? str(v.turn.id) : isRec(v) ? str(v.turnId) : undefined
}

// ---------- user input ----------

export type UserInput = { type: 'text'; text: string; text_elements: unknown[] } | { type: 'image'; url: string }

/** Input items for a turn: images first (as data: URLs), then the text. */
export function userInput(text: string, images?: ImageAttachment[]): UserInput[] {
  const items: UserInput[] = (images ?? []).filter((i) => i.data).map((i) => ({ type: 'image' as const, url: `data:${i.mediaType};base64,${i.data}` }))
  if (text || items.length === 0) items.push({ type: 'text', text, text_elements: [] })
  return items
}

// ---------- permission modes ----------

export type ApprovalPolicy = 'untrusted' | 'on-request' | 'never'
export type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access'

export interface PolicyChoice {
  approvalPolicy: ApprovalPolicy
  sandbox: SandboxMode
  /** 'auto': Codex's own reviewer subagent approves or denies each request (ThreadStartParams.approvalsReviewer, UNSTABLE). */
  approvalsReviewer?: 'auto_review'
  /** acceptEdits: the harness accepts file-change approvals whose concrete paths are inside a free folder (codex.ts onFileApproval checks every path); anything else, and every command, asks. */
  autoAcceptEdits: boolean
  /** dontAsk / plan: any approval request that still arrives is declined. */
  denyApprovals: boolean
}

/**
 * Map the project's permission mode onto Codex's approval policy and sandbox.
 *   auto              on-request + workspace-write, Codex's auto_review reviewer decides, asks only when unsure
 *   acceptEdits       untrusted + workspace-write; the harness accepts file edits whose concrete paths are in free folders (path-checked), commands ask
 *   default           untrusted + workspace-write; everything not known-safe asks
 *   dontAsk           never + workspace-write; whatever the sandbox refuses stays refused (approvals declined)
 *   plan              never + read-only
 *   bypassPermissions never + danger-full-access
 * A role without any writing tool (`writes` false) and every setup-like run get read-only, unless the mode is stricter.
 *
 * referenceFolders: the run has read-only reference folders (RuntimeContext.referenceDirectories). They are kept out of
 * writable_roots, and codex.ts onFileApproval declines changes there, but that only works while writes outside the
 * workspace reach the client as approvals:
 *   - bypassPermissions: danger-full-access + never sends no approval at all, so it becomes workspace-write + untrusted.
 *   - auto: approvals route to the client; the approval policy and sandbox stay in place.
 *     The app-server schema does not say whether auto_review settles a file-change or escalation request without
 *     sending item/fileChange/requestApproval to the client, so OrgAI assumes it can (UNVERIFIED live; schema-read only).
 */
export function policyFor(mode: PermissionMode, opts: { writes: boolean; setupLike: boolean; quick?: boolean; setupWrites?: boolean; referenceFolders?: boolean }): PolicyChoice {
  // Quick runs and setup-like runs whose role can write (allowBuild MCP assistant) ask for every change: auto,
  // acceptEdits and bypass fall back to the asking default (mirrors claude.ts claudePermissionMode).
  // setupWrites: a build session (allowBuild MCP assistant) whose role has write tools; the Architect (Bash only) is not one.
  const setupWrites = opts.setupLike && opts.writes && !!opts.setupWrites
  if ((opts.quick || setupWrites) && (mode === 'auto' || mode === 'acceptEdits' || mode === 'bypassPermissions')) mode = 'default'
  let choice: PolicyChoice
  switch (mode) {
    case 'auto':
      choice = { approvalPolicy: 'on-request', sandbox: 'workspace-write', approvalsReviewer: 'auto_review', autoAcceptEdits: false, denyApprovals: false }
      break
    case 'acceptEdits':
      choice = { approvalPolicy: 'untrusted', sandbox: 'workspace-write', autoAcceptEdits: true, denyApprovals: false }
      break
    case 'dontAsk':
      choice = { approvalPolicy: 'never', sandbox: 'workspace-write', autoAcceptEdits: false, denyApprovals: true }
      break
    case 'plan':
      choice = { approvalPolicy: 'never', sandbox: 'read-only', autoAcceptEdits: false, denyApprovals: true }
      break
    case 'bypassPermissions':
      choice = { approvalPolicy: 'never', sandbox: 'danger-full-access', autoAcceptEdits: false, denyApprovals: false }
      break
    default:
      choice = { approvalPolicy: 'untrusted', sandbox: 'workspace-write', autoAcceptEdits: false, denyApprovals: false }
  }
  if (setupWrites) {
    // A build session may write its workspace; approvals stay on (never 'never'/auto) unless the mode itself denies.
    if (choice.sandbox === 'danger-full-access') choice = { ...choice, sandbox: 'workspace-write' }
  } else if (opts.setupLike) {
    // Like the Claude adapter, setup never edits files, so a plan-only project setting must not block reads and an
    // unattended project keeps its reviewer for the Architect's shell work.
    choice = { ...choice, sandbox: 'read-only', ...(mode === 'plan' ? { approvalPolicy: 'untrusted' as const, denyApprovals: false } : {}) }
  } else if (!opts.writes && choice.sandbox !== 'read-only') {
    choice = { ...choice, sandbox: 'read-only' }
  }
  if (opts.referenceFolders) {
    if (choice.sandbox === 'danger-full-access') choice = { ...choice, sandbox: 'workspace-write', approvalPolicy: 'untrusted' }
    if (choice.approvalsReviewer) {
      const { approvalsReviewer: _reviewer, ...rest } = choice
      void _reviewer
      choice = rest
    }
  }
  return choice
}

/** The temp-folder switches of a workspace-write SandboxPolicy (v2/SandboxPolicy.ts; both fields are required there). */
export type WorkspaceWriteTemp = { excludeTmpdirEnvVar: boolean; excludeSlashTmp: boolean }

/** Temp-folder switches when the effective settings are unknown: both temp folders excluded (the narrowest). */
export const TEMP_EXCLUDED: WorkspaceWriteTemp = { excludeTmpdirEnvVar: true, excludeSlashTmp: true }

/**
 * The temp-folder switches of the effective config from a `config/read` answer (v2/ConfigReadResponse.ts:
 * `config.sandbox_workspace_write: SandboxWorkspaceWrite | null`, snake_case fields; generate-ts of @openai/codex
 * 0.166.0). Only an explicit null (the key present, no section, as Codex documents it) means Codex's defaults (temp
 * folders writable: both false). A missing key (a Codex version that renamed or moved it), a value that is not a
 * boolean, or an answer without a config is unknown and excludes the folder (never wider than the user's setting).
 */
export function parseWorkspaceWriteTemp(res: unknown): WorkspaceWriteTemp {
  const config = isRec(res) && isRec(res.config) ? res.config : undefined
  if (!config) return TEMP_EXCLUDED
  const ww = config.sandbox_workspace_write
  if (ww === null) return { excludeTmpdirEnvVar: false, excludeSlashTmp: false }
  if (!isRec(ww)) return TEMP_EXCLUDED
  return {
    excludeTmpdirEnvVar: typeof ww.exclude_tmpdir_env_var === 'boolean' ? ww.exclude_tmpdir_env_var : true,
    excludeSlashTmp: typeof ww.exclude_slash_tmp === 'boolean' ? ww.exclude_slash_tmp : true
  }
}

/**
 * turn/start's SandboxPolicy object for a sandbox mode (TurnStartParams.sandboxPolicy, "for this turn and subsequent
 * turns"; generate-ts of @openai/codex 0.166.0, v2/SandboxPolicy.ts). thread/start takes the mode string, turn/start
 * only the object, whose workspace-write fields are all required, so each is chosen so it is never wider than what the
 * thread was launched with: `writableRoots` is the caller's (codex.ts passes the launch config's
 * sandbox_workspace_write.writable_roots that are still allowed now), `networkAccess` is always false (a user's own
 * network_access = true is narrowed), and the temp-folder switches are the effective config's (`temp`, from
 * config/read; TEMP_EXCLUDED when unknown). Live: unverified.
 */
export function sandboxPolicyFor(sandbox: SandboxMode, writableRoots: string[], temp: WorkspaceWriteTemp = TEMP_EXCLUDED): Record<string, unknown> {
  if (sandbox === 'read-only') return { type: 'readOnly', networkAccess: false }
  if (sandbox === 'danger-full-access') return { type: 'dangerFullAccess' }
  return {
    type: 'workspaceWrite',
    writableRoots: writableRoots.filter((r) => typeof r === 'string' && r.length > 0),
    networkAccess: false,
    excludeTmpdirEnvVar: temp.excludeTmpdirEnvVar,
    excludeSlashTmp: temp.excludeSlashTmp
  }
}

/**
 * The turn/start fields that move a thread from the policy it was started with (`from`) to `to`: approvalPolicy,
 * approvalsReviewer ('user' clears auto_review) and sandboxPolicy, each only when it differs. Empty = nothing to send.
 */
export function policyOverride(from: PolicyChoice, to: PolicyChoice, writableRoots: string[], temp: WorkspaceWriteTemp = TEMP_EXCLUDED): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (from.approvalPolicy !== to.approvalPolicy) out.approvalPolicy = to.approvalPolicy
  if ((from.approvalsReviewer ?? 'user') !== (to.approvalsReviewer ?? 'user')) out.approvalsReviewer = to.approvalsReviewer ?? 'user'
  if (from.sandbox !== to.sandbox) out.sandboxPolicy = sandboxPolicyFor(to.sandbox, writableRoots, temp)
  return out
}

/**
 * All three turn/start policy fields for `to`, unconditionally: for a thread whose Codex-side policy is unknown (a
 * turn/start that carried an override was rejected or timed out on OrgAI's side, so Codex may or may not hold it).
 */
export function fullPolicyOverride(to: PolicyChoice, writableRoots: string[], temp: WorkspaceWriteTemp = TEMP_EXCLUDED): Record<string, unknown> {
  return { approvalPolicy: to.approvalPolicy, approvalsReviewer: to.approvalsReviewer ?? 'user', sandboxPolicy: sandboxPolicyFor(to.sandbox, writableRoots, temp) }
}

// ---------- saved allow rules ----------

// The matcher is vendor-neutral and shared with the Claude adapter's PreToolUse hook.
export { matchesBashRule, matchesMcpToolRule, unwrapShellCommand } from './ruleMatch'

// ---------- dynamic tools ----------

/** Codex has its own tool named update_plan; the harness's plan tool of the same name is exposed under another name. */
export const CODEX_TOOL_RENAMES: Record<string, string> = { update_plan: 'orgai_update_plan' }
const REVERSE_RENAMES = Object.fromEntries(Object.entries(CODEX_TOOL_RENAMES).map(([k, v]) => [v, k]))

export function codexToolName(harnessName: string): string {
  return CODEX_TOOL_RENAMES[harnessName] ?? harnessName
}
export function harnessToolName(codexName: string): string {
  return REVERSE_RENAMES[codexName] ?? codexName
}

export interface DynamicToolSpec {
  type: 'function'
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

/** JSON Schema for a zod object, in the shape function tools take. */
export function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const out = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>
  delete out.$schema
  if (out.type === 'object' && out.properties === undefined) out.properties = {}
  return out
}

export function dynamicToolSpec(tool: Pick<HarnessTool, 'name' | 'description' | 'inputSchema'>): DynamicToolSpec {
  return { type: 'function', name: codexToolName(tool.name), description: tool.description, inputSchema: jsonSchemaOf(tool.inputSchema) }
}

// ---------- launch configuration ----------

/** TOML basic string (JSON string syntax is a valid TOML basic string). */
export function tomlString(s: string): string {
  return JSON.stringify(s)
}
export function tomlKey(k: string): string {
  return /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k)
}
function tomlArray(items: string[]): string {
  return `[${items.map(tomlString).join(', ')}]`
}
function tomlTable(entries: Record<string, string>): string {
  return `{ ${Object.entries(entries)
    .map(([k, v]) => `${tomlKey(k)} = ${tomlString(v)}`)
    .join(', ')} }`
}

/** Codex project trust to force for these folders (see folderTrustEntry). */
export interface FolderTrustConfig {
  level: 'untrusted' | 'trusted'
  paths: string[]
}

/**
 * The one `-c` entry that pins Codex's project trust: `projects={ "<p1>" = { trust_level = "untrusted" }, ... }`.
 * Checked token-free with scripts/probe-codex-trust.mjs on codex 0.166.0 (Windows, no turn started): the dotted form
 * `projects."<path>".trust_level=...` is NOT seen by the trust lookup (danger-full-access still wrote trust and loaded
 * the repo's model and mcp_servers), while this whole-table form keeps the project layer disabled (repo model and
 * mcp_servers absent, nothing written to CODEX_HOME/config.toml), also for a path with dots, with the path already
 * trusted in CODEX_HOME/config.toml and for a linked worktree thread; with "trusted" the layer loads (positive control).
 * Re-run on codex 0.167.0 (2026-11-12, same probe): the whole-table form still keeps the layer disabled in every case
 * (a path with dots, a path already trusted on disk, a linked worktree thread), and the positive control and the
 * no-override danger-full-access hazard behave as before. The dotted form was not re-checked.
 * Keys and values are TOML basic strings (tomlString), so backslashes and quotes in a path are escaped. Not checked on
 * macOS or Linux. Returns undefined when there is nothing to pin.
 */
export function folderTrustEntry(trust: FolderTrustConfig | undefined): string | undefined {
  if (!trust) return undefined
  const paths = [...new Set(trust.paths.filter((p) => typeof p === 'string' && p.length > 0))]
  if (!paths.length) return undefined
  return `projects={ ${paths.map((p) => `${tomlString(p)} = { trust_level = ${tomlString(trust.level)} }`).join(', ')} }`
}

export const API_KEY_ENV ='ORGAI_CODEX_API_KEY'
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1'

export interface LaunchConfig {
  /** `-c key=value` overrides for `codex app-server`. Never contains a secret value. */
  config: string[]
  /** Extra child environment: CODEX_HOME, the API key and forwarded MCP secrets. Never log. */
  env: Record<string, string>
  /** A secret-free description for the run log. */
  summary: string[]
  /** Servers that could not be configured, with the reason. */
  skipped: { name: string; reason: string }[]
}

/**
 * `-c` overrides and child environment for one app-server process.
 *
 * API key (codexAuth 'apiKey'): a custom provider `orgai` with env_key ORGAI_CODEX_API_KEY, so the key travels in
 * the child environment, never in argv. ChatGPT login (codexAuth 'chatgpt' or unset): nothing; the login lives in CODEX_HOME.
 *
 * MCP servers (keys checked as present in the codex 0.166.0 binary's RawMcpServerConfig: command, args, env,
 * env_vars, cwd, http_headers, env_http_headers, url, bearer_token, bearer_token_env_var, startup_timeout_sec,
 * tool_timeout_sec, required; semantics UNVERIFIED without a model turn):
 *   stdio  command + args + env (non-secret values); secret env names are forwarded with env_vars from the
 *          app-server's own environment (same name), so values are not in argv.
 *   http   url + http_headers (non-secret); each secret header becomes
 *          env_http_headers { Header = "ORGAI_MCP_<hex>_<n>_H<k>" }, `<hex>` being 16 random lowercase hex characters
 *          drawn once per call, so a command or stdio server inheriting the app-server's environment cannot target a
 *          name it can predict (the self-control gate also refuses words referencing ORGAI_MCP_; neither hides the
 *          values from a whole-environment dump). `opts.random` is injectable for tests and must return 8 bytes.
 *          An Authorization header of the form "Bearer x" is passed as bearer_token_env_var instead.
 * One app-server has one environment, so one secret env name can carry only one value per run. Two enabled stdio
 * servers that need the same secret name with the same value share it through env_vars. With different values the
 * later server is refused before launch (no config line at all, an entry in `skipped` naming the variable and the
 * server that forwarded it first); a secret value never goes into argv. The adapter logs each skipped entry as a run
 * warning. HTTP secret headers need no such check: their env names (ORGAI_MCP_<hex>_<n>_H<k>) are unique per server.
 */
/**
 * Which MCP tools Codex may run without asking, for the permission modes where it never asks (`approvalPolicy: never`).
 * - `all`: bypassPermissions, which allows everything (the Claude adapter runs MCP tools unasked in that mode too).
 * - `rules`: dontAsk, which runs only what a saved or session allow rule covers (`mcp__<server>`, `mcp__<server>__*`,
 *   `mcp__<server>__<tool>`), as the Claude adapter does.
 * Absent in every mode where Codex asks: those calls come back as approval requests and go through OrgAI's own decision
 * (onMcpElicitation). Verified on the installed Codex 0.179.0: `default_tools_approval_mode="approve"` on a server and
 * `tools.<tool>.approval_mode="approve"` each run an unannotated tool with no prompt.
 */
export interface McpApprovalMode { all?: boolean; rules?: readonly string[] }

export function mcpApprovalLines(base: string, server: string, mode: McpApprovalMode | undefined, agentInstalled = false): string[] {
  if (!mode) return []
  const whole = `${base}.default_tools_approval_mode="approve"`
  if (mode.all) return [whole]
  const lines: string[] = []
  const prefix = `mcp__${server}__`
  for (const raw of mode.rules ?? []) {
    const rule = raw.trim()
    // A server an agent installed keeps exact tool rules only, as onMcpElicitation and the Claude adapter do (review M3).
    if (!agentInstalled && mcpServerOfRule(rule) === server) return [whole]
    if (!rule.startsWith(prefix)) continue
    const tool = rule.slice(prefix.length)
    if (/^[A-Za-z0-9._-]{1,128}$/.test(tool)) lines.push(`${base}.tools.${tomlKey(tool)}.approval_mode="approve"`)
  }
  return [...new Set(lines)]
}

export function buildLaunchConfig(
  connection: RunConnection | undefined,
  servers: ResolvedMcpServer[],
  opts: {
    noProjectDocs?: boolean; writableRoots?: string[]; folderTrust?: FolderTrustConfig; random?: (size: number) => Uint8Array
    /** MCP tool approvals Codex never asks about (the `never` policy blocks an unannotated tool outright): see mcpApprovalLines. */
    mcpApproval?: McpApprovalMode
  } = {}
): LaunchConfig {
  const mcpEnvPrefix = `ORGAI_MCP_${Buffer.from((opts.random ?? randomBytes)(8)).toString('hex')}`
  const config: string[] = [...NATIVE_SKILL_CONFIG, ...NATIVE_AGENT_CONFIG, ...(opts.noProjectDocs ? NO_PROJECT_DOCS_CONFIG : [])]
  const trust = folderTrustEntry(opts.folderTrust)
  if (trust) config.push(trust)
  // Allowed folders become extra writable roots of the workspace-write sandbox (key found in the codex 0.166.0
  // binary; whether it takes effect with thread/start's sandbox mode string is unverified live).
  const roots = (opts.writableRoots ?? []).filter((r) => typeof r === 'string' && r.length > 0)
  if (roots.length) config.push(`sandbox_workspace_write.writable_roots=${tomlArray(roots)}`)
  const env: Record<string, string> = { ...(connection?.env ?? {}) }
  const summary: string[] = []
  const skipped: LaunchConfig['skipped'] = []

  if (connection?.codexAuth === 'apiKey' && connection.apiKey) {
    const base = connection.openaiBaseUrl?.trim() || DEFAULT_OPENAI_BASE_URL
    config.push(
      `model_provider=${tomlString('orgai')}`,
      `model_providers.orgai.name=${tomlString('OrgAI')}`,
      `model_providers.orgai.base_url=${tomlString(base)}`,
      `model_providers.orgai.env_key=${tomlString(API_KEY_ENV)}`,
      `model_providers.orgai.wire_api=${tomlString('responses')}`
    )
    env[API_KEY_ENV] = connection.apiKey
    summary.push(`provider orgai -> ${base} (API key from the environment)`)
  } else {
    summary.push('ChatGPT login from CODEX_HOME')
  }

  // Secret env name -> the value forwarded for it and the server that forwarded it first.
  const forwarded = new Map<string, { value: string; serverName: string }>()
  servers.forEach((srv, n) => {
    const { spec } = srv
    if (!spec.enabled) return
    const base = `mcp_servers.${tomlKey(spec.name)}`
    if (spec.transport === 'stdio') {
      if (!spec.command) {
        skipped.push({ name: spec.name, reason: 'no command' })
        return
      }
      const secretNames = new Set(spec.secretEnv ?? [])
      // Decide the clash before any config line is pushed, so a refused server leaves nothing behind.
      const clash = Object.entries(srv.env).find(
        ([k, v]) => secretNames.has(k) && forwarded.has(k) && forwarded.get(k)!.value !== v
      )
      if (clash) {
        const other = forwarded.get(clash[0])!.serverName
        skipped.push({
          name: spec.name,
          reason: `its secret ${clash[0]} has a different value than server "${other}" uses; one Codex run can pass only one value per name. Rename the variable in one server.`
        })
        summary.push(`mcp ${spec.name}: refused (secret ${clash[0]} clashes with server ${other})`)
        return
      }
      config.push(`${base}.command=${tomlString(spec.command)}`)
      if (spec.args?.length) config.push(`${base}.args=${tomlArray(spec.args)}`)
      const plain: Record<string, string> = {}
      const forward: string[] = []
      for (const [k, v] of Object.entries(srv.env)) {
        if (!secretNames.has(k)) {
          plain[k] = v
          continue
        }
        if (!forwarded.has(k)) forwarded.set(k, { value: v, serverName: spec.name })
        env[k] = v
        forward.push(k)
      }
      if (Object.keys(plain).length) config.push(`${base}.env=${tomlTable(plain)}`)
      if (forward.length) config.push(`${base}.env_vars=${tomlArray(forward)}`)
      summary.push(
        `mcp ${spec.name}: stdio ${spec.command}${forward.length ? ` (secrets forwarded: ${forward.join(', ')})` : ''}`
      )
    } else {
      if (!spec.url) {
        skipped.push({ name: spec.name, reason: 'no url' })
        return
      }
      config.push(`${base}.url=${tomlString(spec.url)}`)
      const secretNames = new Set(spec.secretHeaders ?? [])
      // A header is plain only when it is declared in spec.headers with this exact value. Everything else (stored
      // secrets, the OAuth access token resolve() injects as Authorization) goes through the environment, never argv.
      const declared = spec.headers ?? {}
      const plain: Record<string, string> = {}
      const fromEnv: Record<string, string> = {}
      // These env names carry the server's index, so they are unique per server and never clash between servers.
      let k = 0
      for (const [h, v] of Object.entries(srv.headers)) {
        if (!secretNames.has(h) && declared[h] === v) {
          plain[h] = v
          continue
        }
        const m = /^bearer\s+(.+)$/i.exec(v)
        const envName = `${mcpEnvPrefix}_${n}_H${k++}`
        if (h.toLowerCase() === 'authorization' && m) {
          env[envName] = m[1]
          config.push(`${base}.bearer_token_env_var=${tomlString(envName)}`)
        } else {
          env[envName] = v
          fromEnv[h] = envName
        }
      }
      if (Object.keys(plain).length) config.push(`${base}.http_headers=${tomlTable(plain)}`)
      if (Object.keys(fromEnv).length) config.push(`${base}.env_http_headers=${tomlTable(fromEnv)}`)
      summary.push(`mcp ${spec.name}: ${spec.transport}`)
    }
    config.push(...mcpApprovalLines(base, spec.name, opts.mcpApproval, spec.source === 'agent'))
  })
  return { config, env, summary, skipped }
}

/** A Codex request to approve one MCP tool call (a `mcpServer/elicitation/request` carrying `codex_approval_kind: "mcp_tool_call"`). */
export interface McpToolApproval {
  threadId: string
  server: string
  tool: string
  /** The call's arguments as Codex shows them; shown on the card, never executed by OrgAI. */
  params: Record<string, unknown>
}

/**
 * Parses that request, or null for anything else (another kind of elicitation, a malformed one, an unexpected name):
 * the caller declines those, as it always did. Verified against the installed Codex 0.179.0 (codexApproval.installed.test.ts):
 * Codex asks for every MCP tool that does not declare readOnlyHint; accept runs the tool, decline stops it ("user rejected
 * MCP tool call"). A `_meta.persist` in the answer would make Codex remember the grant, so the answer never carries one.
 */
export function parseMcpToolApproval(params: unknown): McpToolApproval | null {
  if (!params || typeof params !== 'object') return null
  const p = params as Record<string, unknown>
  const meta = p._meta
  if (p.mode !== 'form' || typeof p.threadId !== 'string' || !p.threadId || typeof p.serverName !== 'string') return null
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null
  const m = meta as Record<string, unknown>
  if (m.codex_approval_kind !== 'mcp_tool_call' || typeof m.tool_name !== 'string') return null
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]|_(?!_))*$/.test(p.serverName) || p.serverName.length > 64 || !/^[A-Za-z0-9._-]{1,128}$/.test(m.tool_name)) return null
  const args = m.tool_params
  return {
    threadId: p.threadId,
    server: p.serverName,
    tool: m.tool_name,
    params: args && typeof args === 'object' && !Array.isArray(args) ? { ...(args as Record<string, unknown>) } : {}
  }
}

/**
 * Per-thread config that turns off the launched MCP servers a role is not granted, so the thread's requests do not carry
 * their tool definitions (every thread of one app-server otherwise advertises every server's tools; the grant is only
 * enforced when a tool is called). Verified against the installed Codex 0.179.0, offline:
 * - a thread override is validated on its own, so each entry restates the server's transport (`command` or `url`) next to
 *   `enabled=false`; a disabled server never starts, so nothing secret is written;
 * - keys are dotted paths (names quoted by tomlKey): a nested `mcp_servers` object would replace the whole table.
 * Undefined when every launched server is granted.
 */
export function mcpScopeConfig(
  servers: readonly ResolvedMcpServer[],
  granted: (spec: McpServerSpec) => boolean
): Record<string, string | boolean> | undefined {
  const out: Record<string, string | boolean> = {}
  for (const { spec } of servers) {
    if (granted(spec)) continue
    const base = `mcp_servers.${tomlKey(spec.name)}`
    if (spec.transport === 'stdio') {
      if (!spec.command) continue
      out[`${base}.command`] = spec.command
    } else {
      if (!spec.url) continue
      out[`${base}.url`] = spec.url
    }
    out[`${base}.enabled`] = false
  }
  return Object.keys(out).length ? out : undefined
}

// ---------- native skill discovery ----------

/**
 * `-c` overrides that quiet Codex's own skill machinery. Both keys are accepted by codex 0.166.0 (VERIFIED token-free
 * with skills/list: no error). `skills.bundled.enabled=false` VERIFIED to drop the five built-in "system" skills from
 * skills/list. `skills.include_instructions=false` (do not put the skill list in the prompt) is accepted but its effect
 * on the prompt needs a model turn to confirm (UNVERIFIED). Neither stops discovery of repo, user or admin skills:
 * `skills.enabled=false` and `features.skip_host_skill_discovery=true` changed nothing in skills/list (VERIFIED), so
 * the per-cwd lock below is what disables those.
 */
/**
 * Stops Codex loading AGENTS.md from the working folder (an untrusted quick folder). `project_doc_max_bytes` is a
 * top-level config key (found in the 0.166.0 binary's config field list); 0 disables project docs.
 */
export const NO_PROJECT_DOCS_CONFIG: readonly string[] = ['project_doc_max_bytes=0']
export const NATIVE_SKILL_CONFIG: readonly string[] = ['skills.bundled.enabled=false', 'skills.include_instructions=false']

/**
 * Switches Codex's built-in multi-agent tools off (delegation-enforcement 5.1): their agents are invisible to OrgAI.
 * UNVERIFIED that every Codex build honours both keys; codex.ts detects and stops a native item regardless.
 */
export const NATIVE_AGENT_CONFIG: readonly string[] = ['features.multi_agent=false', 'features.multi_agent_v2=false']

/** Most skills one lock disables per call (a folder with more is warned about; the rest stay enabled). */
export const NATIVE_SKILL_DISABLE_LIMIT = 500

/** One skill from a skills/list result. */
export interface NativeSkillInfo {
  name: string
  path: string
  enabled: boolean
  scope?: string
}

/** The skills of a `skills/list` result ({ data: [{ cwd, skills: [{ name, path, enabled, scope }] }] }), deduplicated by path. */
export function parseSkillsList(v: unknown): NativeSkillInfo[] {
  if (!isRec(v) || !Array.isArray(v.data)) return []
  const seen = new Map<string, NativeSkillInfo>()
  for (const entry of v.data) {
    if (!isRec(entry) || !Array.isArray(entry.skills)) continue
    for (const s of entry.skills) {
      if (!isRec(s) || typeof s.path !== 'string' || !s.path) continue
      seen.set(s.path, { name: str(s.name) ?? '', path: s.path, enabled: s.enabled !== false, ...(str(s.scope) ? { scope: str(s.scope) } : {}) })
    }
  }
  return [...seen.values()]
}

/**
 * Disable every natively discovered skill for `cwd`: skills/list (cache bypassed), then one skills/config/write
 * { path, enabled: false } per enabled skill. VERIFIED token-free against codex 0.166.0: the write lands as a
 * `[[skills.config]]` entry in $CODEX_HOME/config.toml (OrgAI's own CODEX_HOME), takes effect at once and a later
 * skills/list reports enabled=false; the selector is the path, so a worktree copy of the same skill is a different
 * entry (call this for each thread's cwd), and a skill added later is enabled until the next call. UNVERIFIED: that a
 * disabled skill is absent from a model turn's prompt. Never throws; returns what it did.
 */
export async function lockNativeSkills(
  request: (method: string, params: unknown) => Promise<unknown>,
  cwd: string
): Promise<{ disabled: number; failed: number; skipped: number; error?: string }> {
  let listed: NativeSkillInfo[]
  try {
    listed = parseSkillsList(await request(METHOD.skillsList, { cwds: [cwd], forceReload: true }))
  } catch (e) {
    return { disabled: 0, failed: 0, skipped: 0, error: (e as Error).message }
  }
  const enabled = listed.filter((s) => s.enabled)
  const todo = enabled.slice(0, NATIVE_SKILL_DISABLE_LIMIT)
  let disabled = 0
  let failed = 0
  for (const s of todo) {
    try {
      await request(METHOD.skillsConfigWrite, { path: s.path, enabled: false })
      disabled++
    } catch {
      failed++
    }
  }
  return { disabled, failed, skipped: enabled.length - todo.length }
}

/** The prefix an agent uses for a server's tools. Codex names MCP tools mcp__<server>__<tool> (same convention as Claude Code; UNVERIFIED). */
export function mcpToolPrefix(serverName: string): string {
  return `mcp__${serverName}__`
}

// ---------- rate limits ----------

/**
 * When the exhausted usage window resets (epoch ms), from an `account/rateLimits/read` result
 * ({ rateLimits, rateLimitsByLimitId }; windows are { usedPercent, resetsAt (epoch seconds) }).
 * undefined when no window is at 100 percent or no reset time is given.
 */
export function untilFromRateLimits(v: unknown): number | undefined {
  if (!isRec(v)) return undefined
  const snapshots: Rec[] = []
  if (isRec(v.rateLimits)) snapshots.push(v.rateLimits)
  if (isRec(v.rateLimitsByLimitId)) for (const s of Object.values(v.rateLimitsByLimitId)) if (isRec(s)) snapshots.push(s)
  const resets = snapshots
    .flatMap((s) => [s.primary, s.secondary])
    .filter(isRec)
    .filter((w) => (num(w.usedPercent) ?? 0) >= 100 && num(w.resetsAt) !== undefined)
    .map((w) => num(w.resetsAt) as number)
  if (!resets.length) return undefined
  const latest = Math.max(...resets)
  return latest < 1e11 ? latest * 1000 : latest
}
