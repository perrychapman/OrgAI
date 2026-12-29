import { randomBytes } from 'node:crypto'
import { gatewayFailureLogger, startClaudeToolGateway, type ClaudeToolGateway } from './claudeToolGateway'
import { scopeClaudeGatewayEnv } from './claudeGatewayProfile'
import { claudeRouteForMlflow } from '@shared/databricksRoutes'
import { gatewayBudgetOptions } from './proxyBudget'
import { obligationsFor } from './delegation'
import { normalizeTranscriptContent, normalizeTranscriptMedia } from './transcriptMedia'
import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { validModelId } from '../connections/codexAccount'
import { newerClaudeModel } from '../connections/catalog'
import { ordinal } from '@shared/view/compactionText'
import {
  createSdkMcpServer,
  query,
  tool,
  type AgentDefinition,
  type HookCallback,
  type HookJSONOutput,
  type McpSdkServerConfigWithInstance,
  type McpServerConfig,
  type SdkPluginConfig,
  type ModelUsage,
  type Options,
  type PermissionResult,
  type PermissionUpdate,
  type PreToolUseHookInput,
  type PostToolUseHookInput,
  type PostToolUseFailureHookInput,
  type SessionStartHookInput,
  type SubagentStartHookInput,
  type SubagentStopHookInput,
  type SDKMessage,
  type SDKPartialAssistantMessage,
  type SDKPermissionDeniedMessage,
  type SDKUserMessage,
  type Query
} from '@anthropic-ai/claude-agent-sdk'
import {
  DeniedCallLedger,
  OnceAllowances,
  deniedCallAnswerText,
  deniedCallLeadText,
  decideDeniedCall,
  fingerprintOf,
  onceAnswerText,
  onceCanonical,
  onceCardInput,
  onceLeadText,
  realFolder,
  sightingOf,
  type OnceAnswer
} from './deniedCalls'
import type { AgentInstance, Effort, ImageAttachment, McpServerSpec, ModelTier, PluginSpec, Project, RunSummary, Role, RunEvent, StaffingAssignment, TranscriptBlock, UsageStatus, WorktreeInfo } from '@shared/types'
import type { PermissionDecision, PermissionMode, PermissionRuleDecision, PermissionSuggestion, ProviderAuth } from '@shared/types'
import { BRIDGE_HARNESS_TOOLS, DEFAULT_MAX_AUTO_CONTINUES, EDIT_DOCUMENT_TOOL, KNOWLEDGE_RECALL_TOOL, OUTPUT_TOOLS, PERMISSION_HARNESS_TOOLS, READ_DOCUMENT_TOOL, SPAWN_TOOL, isBuiltinConnectionId, isEffort, isModelTier, isPermissionMode } from '@shared/types'
import { ANTHROPIC_BUILTIN_MODELS, compareEffort, connectionName, effectiveRoleStaffing, effortOptionsFor, projectConnection, roleConnection, effectiveSubagentLimits, isolateWritersOn, mcpServersForRole, newId, planGuardEngaged, planGuardOf, projectKindOf, settingTier, staffingGoalOf, staffingModeOf, tierForModel } from '@shared/defaults'
import { CLAUDE_TIER_ALIAS, STRONGER_MODEL_ASK_TIMEOUT_MS, decideWithStrongerGate, recordStaffing, roleModelTier } from './staffing'

/**
 * PreToolUse hook timeout (seconds) while Project.askBeforeStrongerModel is on: the spawn hook may wait for the user's
 * answer. The shared wait (STRONGER_MODEL_ASK_TIMEOUT_MS, staffing.ts) must end before it, so a hook timeout can never
 * let the stronger spawn through.
 */
const STRONGER_MODEL_HOOK_TIMEOUT_S = 600
if (STRONGER_MODEL_ASK_TIMEOUT_MS >= STRONGER_MODEL_HOOK_TIMEOUT_S * 1000) throw new Error('STRONGER_MODEL_ASK_TIMEOUT_MS must stay below the spawn hook timeout')
import { StaffingBook, staffingOutcome } from './staffingBook'
import { EFFORT_WAITS_FOR_NEXT_MESSAGE, EffortChangeRefusal, PermissionModeRefusal } from './permissionModeRefusal'
import { ROOT_AGENT_ID, isSetupLikeRun, type AdapterModelInfo,type BridgedRole, type BridgeSpawnResult, type RunSkill, type CompletionInput, type RunConnection, type ResolvedMcpServer, type RuntimeAdapter, type PeerMessage, type RuntimeContext, type RuntimeSession, type RootTurnEnd, type SessionSettlement, type ExecActivityReason } from './types'
import { isTrustRestrictedRun, isWorkspaceConfigPath, pathKey } from '../quick/scratch'
import { LIVE_FOLDER_EDIT_TOOLS, LIVE_FOLDER_READ_TOOLS, liveFolderCovers, revocableTarget, unrevokedDirs } from './claudeLiveFolders'
import { isGrantableDirectory, revokedFolderOf } from './allowedDirectories'
import { quickEditCard, quickEditFree } from './quickEditCard'
import { hiddenCharIn } from '../capabilities/sanitize'
import { allowRuleStrings, applyAllowScope, chooseSuggestions, listRules, suggestionLabels, type AllowScopePersist, type SuggestOptions } from './permissionRules'
import { isGitRepo } from './worktrees'
import { costOf, rateFor, ratesFromModelUsage, sumByModel, weighted, type CostRates, type TokenMix } from './claudeCost'
import { costFromPrice, priceFor } from './pricing'
import { canNarrowPermissionMode, projectBudgetUsd } from './runOverrides'
import { countUsage, setModelTokens } from './runUsage'
import { requireClaudeExecutable } from './claudeBinary'
import { PartialText } from './claudePartial'
import { buildSkillPlugin, livePluginNames, pluginStale, skillGate, type SkillPlugin } from './claudeSkills'
import { HOST_CHANGE_LEAD } from './hostConfigNotice'
import { SETUP_TOOLS_INSTRUCTIONS, bridgedResultText, datum, harnessToolsFor, isBlockingHarnessTool, type BackgroundReport, type ConfigChange, type ConfigChangeResult, type HarnessTool, type HarnessToolAudience, type HarnessToolCaller, type McpAttachResult } from './harnessTools'
import { agentInstalledServers, isMcpGated, mcpCallDenial, rolesGrantedServer, withoutServerRules } from './mcpGrants'
import {
  REFERENCE_EDIT_TOOLS,
  commandReferenceTouch,
  editTargetOf,
  referenceCommandMessage,
  referenceEditDenial,
  referenceFolderOf,
  referenceRefusalEntry,
  referenceTouchOf
} from './referenceDirectories'
import { SHELL_TOOLS, isUnsafeSegment, matchOptionsFor, matchingRule, programRunsProgram, ruleCoversButRefused, splitCommand, unwrapShellCommand, type MatchOptions } from './ruleMatch'
import { ContinuationDriver, PROVIDER_RECOVERY_ACTIVITY, agentSlots, compactionStateText, nextNudge, rootRoleNames, stepActivity } from './continuation'
import { LIST_AGENTS_TOOL, MESSAGE_TOOL, buildRolePrompt, peerMessageText, canWrite, composeFirstMessage, isArchitectureFile } from './prompts'
import { VOICE_CONVERSATION } from './voiceDelivery'
import { staffingProfileDep, withRootStaffingBrief } from '../store/staffingProfile'
import { firstMessageHiddenContext, spawnKnowledge, userMessageKnowledge, withSpawnKnowledge, withUserMessageKnowledge } from './knowledgeDelivery'
import { HandleNamer, mapSendMessage, messageTranscriptText, spawnHandle } from './network'
import { PROVIDER_ERROR_ACTIVITY, PROVIDER_FAILED_ACTIVITY, authFailureMessage, describeTool, isAuthFailure, isProviderConnectionError, providerConnectionErrorMessage, scrubAuthDetail } from './activity'
import { isolateClaudeEnv, scrubControlEnv } from './childEnv'
import { StreamingSecretRedactor } from './streamRedactor'
import { SELF_CONTROL_PATHS_UNAVAILABLE_LOG, SELF_CONTROL_REFUSAL_TEXT, checkSelfControlDenial, cliReadsAllowedForRun, readControlProtectedPaths, selfControlLogLine } from './selfControlGate'
import { WorktreeIntegrator } from './integration'
import { CLAUDE_HOOK_CONTEXT_INLINE_MAX, ReadTextStore, briefFiles, buildContextPackFromTexts, completeReadText, contextPackBlock, contextPackRefusal, contextPackResultLine, contextPackRoots, type ContextPack } from './contextPack'
import { waitingNote, waitingNoteExcluded } from './waitingNote'
import { resolveParent } from './agentTree'
import { agentBriefOf, spawnCapRefusal } from './spawnCaps'
import type { SpecialistLaunch, SpecialistReservation } from './sessionLoopApi'
import {
  mapRateLimitEvent,
  mapUsageResponse,
  mergeUsage,
  shareUsed,
  shouldSteerToEveryday,
  trackShare,
  windowShareExceeded,
  type AuthMode,
  type RateLimitInfoLike,
  type ShareTracker,
  type UsageResponseLike
} from './usage'

/** How often a live session asks for plan usage. */
const USAGE_POLL_MS = 60_000
const USAGE_METHOD = 'usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET'
const DEFAULT_OPUS_GUARD = 80
const SPECIALIST_TOOL = 'specialist'
const SPECIALIST_COMPACTION_CHARS = 2_000
const SPECIALIST_MARKER = /^\s*@specialist\b/i

type UserContent = SDKUserMessage['message']['content']

/**
 * Content for a user turn. Plain string when there are no images; otherwise image blocks first, then the
 * text block (left out when the text is empty).
 */
export function userContent(text: string, images?: ImageAttachment[]): UserContent {
  if (!images?.length) return text
  const blocks: Exclude<UserContent, string> = images.map((i) => ({
    type: 'image' as const,
    source: { type: 'base64' as const, media_type: i.mediaType, data: i.data }
  }))
  if (text) blocks.push({ type: 'text', text })
  return blocks
}

/** The transcript block for a user message; `images` is left off when there are none. */
function userBlock(text: string, images?: ImageAttachment[]): TranscriptBlock {
  return images?.length ? { kind: 'user', text, images } : { kind: 'user', text }
}

/** Whether a model setting (tier name, alias or concrete id) is on the deep or top tier, or is one of the connection's deep/top models. */
export function isDeepOrTopModel(model: string | undefined, tierModels: RunConnection['tierModels']): boolean {
  const m = model?.trim()
  if (!m) return false
  const tier = settingTier(m) ?? tierForModel(m)
  if (tier === 'deep' || tier === 'top') return true
  return m === tierModels?.deep?.trim() || m === tierModels?.top?.trim()
}

/** The model a steered spawn runs on: the connection's everyday model, else the anthropic builtin everyday entry. */
export function everydayReplacement(tierModels: RunConnection['tierModels']): string | undefined {
  return tierModels?.everyday?.trim() || ANTHROPIC_BUILTIN_MODELS.find((m) => m.tier === 'everyday')?.id
}

/**
 * The only `model` values an Agent call may carry (CLAUDE_TIER_ALIAS): the SDK rejects anything else there, a full id
 * included (docs/agent-notes/sdk-facts.md, "Verified against v0.3.318 by scripts/smoke-staffing.mjs").
 */
const SPAWN_MODEL_ALIASES: ReadonlySet<string> = new Set(Object.values(CLAUDE_TIER_ALIAS))

/** Why the spawn hook rewrote an Agent call (countSpawn): a key it set, or 'drop' for a key it removed. */
type SpawnRewriteReason = 'name' | 'isolation' | 'model' | 'effort' | 'prompt' | 'background' | 'drop'
const SPAWN_REWRITE_KEYS: Record<string, SpawnRewriteReason> = {
  name: 'name',
  isolation: 'isolation',
  model: 'model',
  effort: 'effort',
  prompt: 'prompt',
  run_in_background: 'background'
}

/**
 * The run staffing tier map of a Claude session: the connection's tierModels, and on the Anthropic connection (or none)
 * each unmapped tier filled from ANTHROPIC_BUILTIN_MODELS, where an alias resolves natively to its family (as
 * everydayReplacement does for the plan guard). A proxy keeps only its own map. Pure.
 */
export function claudeStaffingTierModels(ctx: Pick<RuntimeContext, 'connection'>): Partial<Record<ModelTier, string>> {
  const own: Partial<Record<ModelTier, string>> = { ...(ctx.connection?.tierModels ?? {}) }
  if (usesProxy(ctx)) return own
  for (const m of ANTHROPIC_BUILTIN_MODELS) if (m.tier && !own[m.tier]?.trim()) own[m.tier] = m.id
  return own
}

/**
 * What the session's models resolve to, for one log line at run start, and what looks stale. `list` is the CLI's
 * supportedModels() for this session (token-free; with the connection's ANTHROPIC_DEFAULT_*_MODEL variables in force it
 * reports the forced ids). `rootModel` is what the session's init named. Warnings: an alias the variables moved onto an
 * older model of its family than the catalog or the CLI list knows, and a role pinned to such an older id (older Claude
 * models can have a fifth of the context window, so they compact much sooner). Pure.
 */
export function modelTierReport(input: {
  list: readonly { value: string; resolvedModel?: string }[]
  env?: Record<string, string | undefined>
  roles: readonly Pick<Role, 'name' | 'model'>[]
  catalog?: readonly string[]
  rootModel?: string
}): { line: string; warnings: string[] } {
  const known = [...input.list.flatMap((m) => [{ id: m.value }, ...(m.resolvedModel ? [{ id: m.resolvedModel }] : [])]), ...(input.catalog ?? []).map((id) => ({ id }))]
  const parts: string[] = []
  const warnings: string[] = []
  for (const alias of Object.values(CLAUDE_TIER_ALIAS)) {
    const entry = input.list.find((m) => m.value === alias)
    const forced = input.env?.[`ANTHROPIC_DEFAULT_${alias.toUpperCase()}_MODEL`]?.trim()
    const resolved = entry?.resolvedModel ?? forced
    if (!resolved) continue
    parts.push(`${alias} -> ${resolved}${forced ? ` (ANTHROPIC_DEFAULT_${alias.toUpperCase()}_MODEL)` : ''}`)
    const newer = newerClaudeModel(resolved, known)
    if (forced && newer) warnings.push(`The ${alias} alias runs on ${resolved}, older than ${newer} (set by the connection's tier mapping); older models can have a much smaller context window and compact sooner.`)
  }
  for (const r of input.roles) {
    const newer = r.model ? newerClaudeModel(r.model, known) : undefined
    if (newer) warnings.push(`${r.name} is pinned to ${r.model}, older than ${newer}; older models can have a much smaller context window and compact sooner.`)
  }
  const line = `Models this session resolves: ${input.rootModel ? `orchestrator ${input.rootModel}; ` : ''}${parts.join(', ') || 'no aliases listed'}.`
  return { line, warnings }
}

/**
 * The tier a role's AgentDefinition runs on when a spawn sets no `model`: buildAgents writes `role.model` (or 'inherit',
 * the main thread's model, here `rootTier`). An alias or tier name says its tier; a concrete id runs on the role's chart
 * tier, else the tier its family names: staffing.ts roleModelTier, the same reading the resolver's ceiling uses.
 * Undefined = unknown. Pure.
 */
export function definitionTier(role: Pick<Role, 'model' | 'tier'>, rootTier: ModelTier | undefined): ModelTier | undefined {
  const model = role.model && validModelId(role.model) ? role.model : 'inherit'
  if (model === 'inherit') return rootTier
  return roleModelTier({ model, tier: role.tier }, true)
}

/**
 * The tier a model value runs on: a tier name or Claude alias, a Claude id by its family, else the tier the connection
 * maps that exact id to. Undefined for 'inherit', an empty value or an id nothing describes. Pure.
 */
export function modelRefTier(model: string | undefined, tierModels: Partial<Record<ModelTier, string>> | undefined): ModelTier | undefined {
  const m = model?.trim()
  if (!m || m === 'inherit') return undefined
  const own = settingTier(m) ?? tierForModel(m)
  if (own) return own
  for (const [tier, id] of Object.entries(tierModels ?? {})) if (isModelTier(tier) && id?.trim() === m) return tier
  return undefined
}

/** Map a supportedModels() response (untrusted) to AdapterModelInfo rows. */
export function mapSupportedModels(raw: unknown): AdapterModelInfo[] {
  if (!Array.isArray(raw)) return []
  const out: AdapterModelInfo[] = []
  const seen = new Set<string>()
  for (const row of raw) {
    if (out.length >= 200) break
    if (!row || typeof row !== 'object') continue
    const r = row as Record<string, unknown>
    if (typeof r.value !== 'string') continue
    const id = r.value.trim()
    if (!validModelId(id) || id.toLowerCase() === 'default' || seen.has(id)) continue
    seen.add(id)
    const info: AdapterModelInfo = { id }
    if (typeof r.displayName === 'string' && r.displayName.trim()) info.label = r.displayName.trim().slice(0, 300)
    if (typeof r.description === 'string' && r.description.trim()) info.description = r.description.trim().slice(0, 300)
    if (typeof r.resolvedModel === 'string' && validModelId(r.resolvedModel.trim())) info.resolvedModel = r.resolvedModel.trim()
    out.push(info)
  }
  return out
}

/**
 * The Claude adapter: maps Claude Agent SDK messages and hooks onto normalized RunEvents. Everything
 * that is not SDK mechanics lives in the shared runtime modules: harness tools (harnessTools.ts),
 * role prompts (prompts.ts), activity strings (activity.ts), worktree integration (integration.ts)
 * and permission scopes (permissionRules.ts).
 */

/**
 * The Claude executable for this query (cli-standalone 6.1): claudeBinary.ts resolves it per call (ORGAI_CLAUDE_PATH,
 * the packaged app's unpacked native package, the SDK's per-platform package) and it is always passed explicitly, so
 * runs, probes and completions use the same binary as the connection probe. Throws the resolver's sentence when there
 * is none (a run fails with it; probes answer null).
 */
function executableOption(): { pathToClaudeCodeExecutable: string } {
  return { pathToClaudeCodeExecutable: requireClaudeExecutable(process.env) }
}

const ROOT_ID = ROOT_AGENT_ID

type ClaudeTokenFields = Partial<Record<'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens', number | null>>
type ClaudeTokenSample = { model?: string; mix: TokenMix; assistant?: boolean }

function claudeTokenMix(usage: ClaudeTokenFields, earlier?: TokenMix): TokenMix {
  const cumulative = (tokens: number | null | undefined, previous = 0): number =>
    typeof tokens === 'number' && Number.isFinite(tokens) ? Math.max(tokens, previous) : previous
  return {
    input: cumulative(usage.input_tokens, earlier?.input),
    output: cumulative(usage.output_tokens, earlier?.output),
    cacheRead: cumulative(usage.cache_read_input_tokens, earlier?.cacheRead),
    cacheCreation: cumulative(usage.cache_creation_input_tokens, earlier?.cacheCreation)
  }
}

function mergeClaudeTokenSample(samples: Map<string, ClaudeTokenSample>, id: string, next: ClaudeTokenSample): boolean {
  const previous = samples.get(id)
  if (!previous) {
    samples.set(id, next)
    return true
  }
  const mix = {
    input: Math.max(next.mix.input, previous.mix.input),
    output: Math.max(next.mix.output, previous.mix.output),
    cacheRead: Math.max(next.mix.cacheRead, previous.mix.cacheRead),
    cacheCreation: Math.max(next.mix.cacheCreation, previous.mix.cacheCreation)
  }
  const model = next.model || previous.model
  const assistant = next.assistant || previous.assistant
  if (model === previous.model && assistant === previous.assistant &&
    mix.input === previous.mix.input && mix.output === previous.mix.output &&
    mix.cacheRead === previous.mix.cacheRead && mix.cacheCreation === previous.mix.cacheCreation) return false
  samples.set(id, { model, mix, assistant })
  return true
}
/** MCP server name for the harness's own tools; tool names surface as mcp__orgai__<name>. */
const ORGAI_MCP = 'orgai'
const ORGAI_TOOL_PREFIX = `mcp__${ORGAI_MCP}__`

/**
 * The built-in tool a subagent reports through on SDK 0.3.318 in permission mode 'auto' (input `{ message }`). Its turn
 * ends on the call, so SubagentStop then carries no last_assistant_message (sdk-facts, SubagentHandback).
 */
const HANDBACK_TOOL = 'SubagentHandback'
/** Denial text when the harness could not check whether a report's copy is still its own (the check threw). */
export const TOOL_REFUSAL_CHECK_FAILED =
  'Refused by the harness: it could not check that this copy is still yours. End your turn now and say in your report what is left to do.'
/** The harness row after a reply the CLI kept although it was cut short (SDKAssistantMessage.aborted). */
export const ABORTED_REPLY_NOTE = 'This reply was cut off before it finished.'
/** PreToolUse sightings kept for matching a later permission_denied message (deniedSightings). */
const DENIED_CALL_SIGHTINGS = 200

/**
 * A call as PreToolUse saw it after every deny gate (deniedSightings): the capped fields the rule and summary code reads
 * (sightingOf), the exact call for an allow-once answer (onceCanonical: the full command or MCP input, null when it
 * cannot be given one) with the input the card shows, the hook's agent id and cwd.
 */
interface DeniedSighting {
  toolName: string
  input: Record<string, string>
  oversize: boolean
  canonical: string | null
  cardInput: Record<string, unknown> | null
  agentId: string
  /** The hook's agent_type (for the MCP grant gate's caller role). */
  agentType?: string
  cwd: string
}
/** Handbacks captured and not yet consumed by a SubagentStop; a run can have many agents. */
const HANDBACK_CAPTURE_LIMIT = 200

/** A SubagentHandback result that delivered the report (`{ success: true }`); a refused call answers success false. */
function handbackDelivered(response: unknown): boolean {
  if (response && typeof response === 'object') return (response as { success?: unknown }).success === true
  if (typeof response === 'string') {
    try {
      return (JSON.parse(response) as { success?: unknown }).success === true
    } catch {
      return false
    }
  }
  return false
}

/** An Agent result whose child never handed its report back ('withheld'): nothing reached the caller. */
function handbackWithheld(response: unknown): boolean {
  return !!response && typeof response === 'object' && (response as { handback?: unknown }).handback === 'withheld'
}

/** Activity string for an SDK tool name; harness tools lose their MCP prefix first. */
/** The Agent tool's answer to a background spawn ('async_launched'): the child has not reported yet. */
function isAsyncLaunch(response: unknown): boolean {
  if (typeof response === 'string') return response.includes('async_launched')
  if (Array.isArray(response)) return JSON.stringify(response).includes('async_launched')
  if (response && typeof response === 'object') return (response as { status?: unknown }).status === 'async_launched'
  return false
}

function describe(name: string, input: unknown): string {
  if (name.startsWith(ORGAI_TOOL_PREFIX)) return describeTool(name.slice(ORGAI_TOOL_PREFIX.length), input, { harness: true })
  return describeTool(name, input)
}

/** A push-based async iterable used as the SDK's streaming prompt input. */
class PushStream<T> implements AsyncIterable<T> {
  private queue: T[] = []
  private waiters: ((r: IteratorResult<T>) => void)[] = []
  private closed = false

  constructor(private readonly accept: (value: T) => boolean) {}

  push(value: T): void {
    if (this.closed) return
    if (!this.waiters.length) this.queue.push(value)
    else if (this.accept(value)) this.waiters.shift()?.({ value, done: false })
  }

  discard(matches: (value: T) => boolean): void {
    this.queue = this.queue.filter((value) => !matches(value))
  }

  end(): void {
    this.closed = true
    for (const w of this.waiters.splice(0)) w({ value: undefined as never, done: true })
  }

  /** Take every value pushed but not yet read (a restart moves them to the next query's stream). */
  drain(): T[] {
    return this.queue.splice(0)
  }

  /** The values pushed but not yet read, left in place. */
  peek(): T[] {
    return [...this.queue]
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        while (this.queue.length) {
          const value = this.queue.shift() as T
          if (this.accept(value)) return Promise.resolve({ value, done: false })
        }
        if (this.closed) return Promise.resolve({ value: undefined as never, done: true })
        return new Promise((resolve) => this.waiters.push(resolve))
      }
    }
  }
}

/**
 * Server-level tool rule for an MCP server inside an AgentDefinition.tools whitelist. Verified for a main-thread agent
 * in scripts/smoke-mcp-midrun.mjs ('mcp__alpha' admits mcp__alpha__ping; 'mcp__*' admits nothing and makes a
 * subagent spawn fail with "unrecognized [mcp__*]"). Whitelists are fixed for the query: a server attached later
 * reaches a whitelisted agent only after the query is re-created (ClaudeSession.maybeRestartForMcp).
 */
export function mcpToolRule(serverName: string): string {
  return `mcp__${serverName}`
}

/** Wait after the orchestrator's turn ends before an MCP restart, so a report hand-back the SDK is about to resume with goes first. */
export const MCP_RESTART_DELAY_MS = 1500
/**
 * Exec settlement: after a report finishes, the SDK resumes the orchestrator with its result by itself (no input from
 * OrgAI). Until that turn's init arrives, or this long after the report (or after the root turn that ended later), the
 * session is not quiescent, so an exec run never settles in that gap. Matches DEFAULT_CONTINUATION_DELAY_MS.
 */
export const REPORT_HANDBACK_GRACE_MS = 1500
/**
 * A background report ended while the orchestrator was idle: the CLI resumes the orchestrator with the report by
 * itself (sdk-facts check 12). Until that turn's init arrives, at most this long, the session is not quiescent.
 */
export const BACKGROUND_HANDBACK_WAIT_MS = 30_000
/** Background tasks tracked per launching report (ownedTasks) and in the CLI's level set (levelTasks); the oldest goes first. */
const OWNED_TASKS_MAX = 1000
/** Harness notes held for one report until its next tool call (IntegratorHost.tellAgent), how long each may be, and for how many reports. */
const AGENT_NOTES_PER_AGENT = 5
const AGENT_NOTE_MAX_CHARS = 4000
const AGENT_NOTES_AGENTS_MAX = 200
/** How deep busyWith follows reports under reports, and how far a recheck walks up the parents. */
const REPORT_TREE_DEPTH_MAX = 32
/**
 * SubagentStart carries the agent id but not the Agent call's tool_use_id; task_started carries both and is sent just
 * before it, but stream messages and hook calls reach the session unordered. The hook waits this long for the link.
 */
export const SPAWN_LINK_WAIT_MS = 2000
/** PreToolUse denial for any tool call of a background report the harness stopped (interrupt, session end). */
export const STOPPED_REPORT_DENIAL = 'OrgAI stopped this report (the run was interrupted or its session ended). Stop now; do not call more tools.'
/** task_started links (agent id -> Agent tool_use id) kept for SubagentStart; the oldest is dropped. */
export const TOOL_USE_BY_TASK_MAX = 1000
/** tool_use ids, per agent, a task_notification may end that agent's activation under (its spawn, its resumes). */
const REPORT_END_IDS_PER_AGENT = 20
/** How long addMcpServer polls mcpServerStatus for the new server's tool names. */
const MCP_STATUS_WAIT_MS = 5000
/** If the old query has not ended this long after its input closed for a restart, it is closed. */
const MCP_RESTART_CLOSE_MS = 15_000
/**
 * Most folders a session keeps from permission cards' addDirectories updates (ClaudeSession.cardDirs, review L-4): the
 * newest are kept; an older one dropped from the list is asked for again after a query rebuild.
 */
export const CARD_DIRS_MAX = 50

/** setEffort's refusal: the "waits for the next message" sentence is typed so RunManager shows it; others stay plain. */
function effortRefusalError(reason: string): Error {
  return reason === EFFORT_WAITS_FOR_NEXT_MESSAGE ? new EffortChangeRefusal(reason) : new Error(reason)
}
/** A run whose restarted query cannot start at all is paused this long, then RunManager resumes it. */
export const MCP_RESTART_PAUSE_MS = 5 * 60 * 1000
/** Smallest budget a restarted query is given; below that nothing is left and the restart is skipped. */
export const MCP_RESTART_MIN_BUDGET_USD = 0.01
/** Tool names an MCP server reports that the harness repeats to the orchestrator: plain identifiers only. */
const MCP_TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/
/** At most this many tool names per server in the attach notice. */
export const MCP_NOTICE_TOOL_CAP = 20

/** The query an MCP restart starts once the current one has ended. */
interface NextQuery {
  options: Options
  /** Servers it attaches (announced once it runs). */
  servers: string[]
  /** Tool names per server reported before the restart (the notice's fallback). */
  tools: Map<string, string[]>
  /** Set when these servers were left out after failed starts: the orchestrator is told they could not be attached. */
  dropped?: string[]
  /**
   * The skill plugin this query loads (a config change rebuilt it): installed as the session's plugin when the query
   * starts; the one it replaces is removed only after a query's init. undefined = the current plugin; null = none.
   */
  plugin?: SkillPlugin | null
  /** The plugin in use before this restart rebuilt it (a fallback after failed starts returns to it). */
  prevPlugin?: SkillPlugin | null
  /** Set when the restart applies an approved config change (propose_mcp_servers / propose_skills): what the notice names. */
  config?: RestartConfig
  /** Set when a rebuilt skill plugin was left out after failed starts: the orchestrator is told the skill changes wait. */
  droppedSkills?: boolean
}

/** The parts of approved config changes a restart brings into the session (ConfigChange, after the adapter sorted it). */
interface RestartConfig {
  /** Existing servers whose roles changed so some role's whitelist grows. */
  regranted: string[]
  /** Servers removed or turned off (already denied by the gate; named in the notice). */
  removed: string[]
  /** The skills or skill grants changed. */
  skills: boolean
  /** Approved org changes (ConfigChange.roles, role ids, accumulated): definitions and the root's prompt / tools to rebuild. */
  roles?: { added: string[]; changed: string[]; removed: string[] }
  /** Some of it came from the user's change in OrgAI (hostConfigChanged). */
  host?: boolean
  /** Some of it came from this run's own tool calls (an approved proposal or request_mcp_install). */
  tool?: boolean
}

/** How a host change's notice reads: 'only' = the user's change alone (held while the orchestrator is idle), 'also' = with this run's. */
function hostPart(c: Pick<RestartConfig, 'host' | 'tool'> | undefined): 'only' | 'also' | undefined {
  if (!c?.host) return undefined
  return c.tool ? 'also' : 'only'
}

/** Root turn ends with a config restart due but blocked before the run says so in a warning, and then every this many more. */
export const RESTART_WAIT_WARN_TURNS = 3
export const RESTART_WAIT_REPEAT_TURNS = 5

/** What a spawn runs on, as staffSpawn sent it (or the definition carries it): the staffing row's tier, model and effort. */
type StaffingRan = { model: string; tier?: ModelTier; effort?: Effort }

/** One skill in the config notice: its qualified name and the roles granted it. */
type SkillNoticeEntry = { name: string; roles: Pick<Role, 'name' | 'slug'>[] }

/** Per role slug: the tools and MCP servers its AgentDefinition whitelists (fixed for the life of a query). */
export type GrantSnapshot = Map<string, { tools: Set<string>; mcp: Set<string> }>

/** The whitelists of a query's agent definitions. Pure. */
export function grantSnapshot(agents: Record<string, AgentDefinition>): GrantSnapshot {
  const out: GrantSnapshot = new Map()
  for (const [slug, def] of Object.entries(agents)) {
    const mcp = (def.mcpServers ?? []).map((s) => (typeof s === 'string' ? s : Object.keys(s).join(',')))
    out.set(slug, { tools: new Set(def.tools ?? []), mcp: new Set(mcp) })
  }
  return out
}

/**
 * True when `after` lets some role use a tool or MCP server that `before` did not: only a re-created query can give
 * it (whitelists are exact and fixed per query). Losses never count, the PreToolUse gates enforce them at the next
 * call. A missing `before` counts as gained. Pure.
 */
export function grantsGained(before: GrantSnapshot | undefined, after: GrantSnapshot): boolean {
  if (!before) return true
  for (const [slug, now] of after) {
    const was = before.get(slug)
    if (!was) return true
    for (const t of now.tools) if (!was.tools.has(t)) return true
    for (const m of now.mcp) if (!was.mcp.has(m)) return true
  }
  return false
}

/** What decides whether an upserted server was (re)defined: everything that changes what runs or where it connects. */
export function mcpDefinitionKey(spec: McpServerSpec): string {
  const sorted = (r?: Record<string, string>) => Object.entries(r ?? {}).sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify([
    spec.transport,
    spec.command ?? null,
    spec.args ?? [],
    spec.url ?? null,
    sorted(spec.env),
    sorted(spec.headers),
    [...(spec.secretEnv ?? [])].sort(),
    [...(spec.secretHeaders ?? [])].sort(),
    spec.libraryId ?? null
  ])
}

/** What decides whether a session may be re-created now to attach MCP servers. */
export interface McpRestartState {
  /** The run is ending, stopped or failed. */
  stopping: boolean
  /** Interrupted (or stopped by the window cap) and waiting for the user. */
  held: boolean
  /** The provider rejected a request on a usage limit. */
  limited: boolean
  /** The orchestrator's turn has ended (no root turn in flight: a turn the CLI started counts from its init). */
  rootIdle: boolean
  /**
   * A background report ended while the orchestrator was idle and the CLI has not started the turn that hands its
   * report back yet (bounded, BACKGROUND_HANDBACK_WAIT_MS). Closing the input then could lose that hand-back.
   */
  handingBack?: boolean
  /** Reports still running. */
  liveReports: number
  /** Open decision cards. */
  pendingInteractions: number
  /** Background tasks that are not subagents (background Bash, monitors, MCP tasks) still running; a restart would kill them. */
  backgroundTasks: number
}

/** Why an MCP restart must wait (or never happen), or undefined when it may go ahead now. Pure. */
export function mcpRestartBlocker(s: McpRestartState): string | undefined {
  if (s.stopping) return 'the run is ending'
  if (s.held) return 'the run is held for the user'
  if (s.limited) return 'the run is at a usage limit'
  if (!s.rootIdle) return 'the orchestrator is mid-turn'
  if (s.handingBack) return 'a finished report is being handed back to the orchestrator'
  if (s.liveReports > 0) return 'reports are still running'
  if (s.pendingInteractions > 0) return 'a decision card is open'
  if (s.backgroundTasks > 0) return 'background tasks are still running'
  return undefined
}

/** Tool names reported by an MCP server (untrusted) that may be repeated to the orchestrator: plain identifiers, at most 64 chars. */
export function safeMcpToolNames(names: readonly unknown[]): string[] {
  return names.filter((t): t is string => typeof t === 'string' && MCP_TOOL_NAME.test(t))
}

/**
 * The harness message that tells the orchestrator which MCP servers are attached, with their full tool names and the
 * roles granted them. Tool names come from the server (untrusted): only plain identifiers are listed, at most
 * MCP_NOTICE_TOOL_CAP per server, and every name (server, tools, roles) goes through datum().
 */
export function mcpAttachedNotice(servers: { name: string; tools: string[]; roles?: Pick<Role, 'name' | 'slug'>[]; regranted?: boolean }[]): string {
  const roleList = (roles: Pick<Role, 'name' | 'slug'>[]): string =>
    roles.slice(0, MCP_NOTICE_TOOL_CAP).map((r) => `${datum(r.name, 60)} (${datum(r.slug, 60)})`).join(', ') + (roles.length > MCP_NOTICE_TOOL_CAP ? `, and ${roles.length - MCP_NOTICE_TOOL_CAP} more` : '')
  const parts = servers.map((s) => {
    const name = datum(s.name, 64)
    const prefix = `mcp__${name}__`
    const safe = safeMcpToolNames(s.tools)
    // datum keeps the whole name (the pattern allows 64 chars, so a 60-char cut would name a tool that does not exist).
    const listed = safe.slice(0, MCP_NOTICE_TOOL_CAP).map((t) => prefix + datum(t, 64)).join(', ')
    const more = safe.length > MCP_NOTICE_TOOL_CAP ? `, and ${safe.length - MCP_NOTICE_TOOL_CAP} more` : ''
    const tools = safe.length ? `Its tools: ${listed}${more}.` : `Its tool names start with ${prefix}.`
    // roles undefined: the grants could not be read (announceAttached failed); the PreToolUse gate still enforces them.
    const roles = !s.roles
      ? 'Only roles the org chart grants it may call it.'
      : s.roles.length
        ? `Roles that may use it: ${roleList(s.roles)}.`
        : 'No role in the org chart is granted it, so no agent can call it in this run.'
    // regranted: attached already with the same definition; only which roles may use it changed (an ungrant included).
    const lead = s.regranted ? `The MCP server ${name} was already attached; which roles may use it changed.` : `The MCP server ${name} is attached now.`
    return `${lead} ${tools} ${roles}`
  })
  return `[OrgAI harness] ${parts.join(' ')} Calls to it may still ask the user for permission under the project's permission mode. Reports you spawn from now on get it if their role is granted it.`
}

export { HOST_CHANGE_LEAD }

/**
 * The harness message after a restart that applied an approved config change: the attached or re-granted servers (as
 * mcpAttachedNotice), the servers removed or turned off, and the skills now in the session. `skills` undefined = no
 * skill change; null = the skills changed but the list could not be read. Every name goes through datum(); at most
 * MCP_NOTICE_TOOL_CAP skills are listed.
 */
export function configChangeNotice(c: {
  servers: Parameters<typeof mcpAttachedNotice>[0]
  removed: string[]
  skills?: { name: string; roles: Pick<Role, 'name' | 'slug'>[] }[] | null
  /** An approved org change is in the session now (RosterNotice). */
  roster?: RosterNotice
  /**
   * The user changed the project in OrgAI (hostConfigChanged), not a proposal this run made: 'only' = nothing else is in
   * this notice, 'also' = it comes with changes approved in this run.
   */
  host?: 'only' | 'also'
}): string {
  const fallback = c.host === 'only' ? 'It is in effect now.' : 'The configuration change approved this run is in effect now.'
  let text = c.servers.length ? mcpAttachedNotice(c.servers) : `[OrgAI harness] ${fallback}`
  if (c.host) {
    const lead = c.host === 'only' ? HOST_CHANGE_LEAD : `${HOST_CHANGE_LEAD} This notice also covers changes approved in this run.`
    text = text.replace(/^\[OrgAI harness\] /, `[OrgAI harness] ${lead} `)
  }
  if (c.removed.length) {
    const one = c.removed.length === 1
    const more = c.removed.length > MCP_NOTICE_TOOL_CAP ? `, and ${c.removed.length - MCP_NOTICE_TOOL_CAP} more` : ''
    text += ` The MCP server${one ? '' : 's'} ${c.removed.slice(0, MCP_NOTICE_TOOL_CAP).map((n) => datum(n, 64)).join(', ')}${more} ${one ? 'was' : 'were'} removed or turned off: ${one ? 'its' : 'their'} tools are no longer available.`
  }
  if (c.skills === null) text += ' The project\'s skills changed and are loaded in this session now; load one with the Skill tool and its full name.'
  else if (c.skills && !c.skills.length) text += ' No skills are granted in this session now.'
  else if (c.skills) {
    const listed = c.skills.slice(0, MCP_NOTICE_TOOL_CAP).map((s) => {
      const roles = s.roles.length
        ? s.roles.slice(0, MCP_NOTICE_TOOL_CAP).map((r) => `${datum(r.name, 60)} (${datum(r.slug, 60)})`).join(', ') + (s.roles.length > MCP_NOTICE_TOOL_CAP ? `, and ${s.roles.length - MCP_NOTICE_TOOL_CAP} more` : '')
        : 'no role'
      return `${datum(s.name, 140)} for ${roles}`
    })
    const more = c.skills.length > MCP_NOTICE_TOOL_CAP ? `, and ${c.skills.length - MCP_NOTICE_TOOL_CAP} more` : ''
    text += ` Skills in this session now: ${listed.join('; ')}${more}. Agents load one with the Skill tool and its full name, prefix included.`
  }
  if (c.roster) text += ` ${rosterNoticeText(c.roster)}`
  // mcpAttachedNotice already ends with its own sentence on new reports.
  if (!c.servers.length) text += ' Reports you spawn from now on get the new configuration.'
  return text
}

/** The org chart part of the config notice: what an approved org change made available in this session. */
export type RosterNotice = {
  /** Added or changed reports whose agent definitions the session holds now. */
  roles: Pick<Role, 'name' | 'slug'>[]
  /** The root's own prompt and tools changed. */
  root: boolean
  /** Names of roles removed from this run. */
  removed: string[]
}

/** The roster sentences of the config notice; every name goes through datum(), at most MCP_NOTICE_TOOL_CAP roles listed. Pure. */
export function rosterNoticeText(r: RosterNotice): string {
  const parts = ['The approved org chart is in place in this session now.']
  if (r.roles.length) {
    const listed = r.roles.slice(0, MCP_NOTICE_TOOL_CAP).map((x) => `${datum(x.name, 60)} (${datum(x.slug, 60)})`)
    const more = r.roles.length > MCP_NOTICE_TOOL_CAP ? `, and ${r.roles.length - MCP_NOTICE_TOOL_CAP} more` : ''
    parts.push(`Added or changed roles you can delegate to now (where the chart lets you): ${listed.join(', ')}${more}.`)
  }
  if (r.root) parts.push("Your own role's instructions and tools are the new chart's now.")
  if (r.removed.length) parts.push(`Removed from this run (no new agents of these): ${r.removed.slice(0, MCP_NOTICE_TOOL_CAP).map((n) => datum(n, 60)).join(', ')}.`)
  return parts.join(' ')
}

/** Names of the MCP servers a role may use (mcpServersForRole), root included. */
export function agentMcpServerNames(project: Pick<Project, 'mcpServers'>, role: Pick<Role, 'slug' | 'mcpServers'>): string[] {
  return mcpServersForRole(project, role).map((s) => s.name)
}

/** SDK server configs for the resolved MCP servers, keyed by spec.name. Entries missing their command or url are skipped. */
export function toClaudeMcpServers(resolved: ResolvedMcpServer[]): Record<string, McpServerConfig> {
  const out: Record<string, McpServerConfig> = {}
  for (const r of resolved) {
    const { spec } = r
    if (spec.transport === 'stdio') {
      if (!spec.command) continue
      out[spec.name] = {
        type: 'stdio',
        command: spec.command,
        ...(spec.args?.length ? { args: [...spec.args] } : {}),
        ...(Object.keys(scrubControlEnv(r.env)).length ? { env: scrubControlEnv(r.env) } : {})
      }
    } else {
      if (!spec.url) continue
      out[spec.name] = {
        type: spec.transport,
        url: spec.url,
        ...(Object.keys(r.headers).length ? { headers: { ...r.headers } } : {})
      }
    }
  }
  return out
}

/**
 * toClaudeMcpServers for the query's start options (cli-standalone R3). SDK options.mcpServers travelled in the claude
 * child's argv (`--mcp-config {...}`) until SDK 0.3.339; the session now sets `mcpServersDelivery: 'initialize'` (stdin),
 * and the placeholders stay as defence in depth: a secret env value, a secret header and the OAuth bearer become
 * `${ORGAI_MCP_<hex>_<n>_<k>}` placeholders (Claude Code expands `${VAR}` in env and args from its own environment under
 * both deliveries: token-free probe on the bundled Claude Code 2.1.339, 2026-12-11; url and headers from docs only) and
 * the real values go to `env`, which the caller merges into options.env. Plain values stay inline. `<hex>` is 16 random lowercase hex characters drawn once per call (one per
 * query build), so an agent's Bash or another MCP server inheriting that environment cannot target a name it can
 * predict; the self-control gate also refuses words that reference `ORGAI_MCP_`. This does not hide the values from
 * a process that dumps its whole environment. `random` is injectable for tests and must return 8 bytes.
 * Servers attached later through setMcpServers (a control message, not argv) use toClaudeMcpServers.
 */
export function toClaudeMcpServersForArgv(
  resolved: ResolvedMcpServer[],
  random: (size: number) => Uint8Array = randomBytes
): { servers: Record<string, McpServerConfig>; env: Record<string, string> } {
  const env: Record<string, string> = {}
  const servers = toClaudeMcpServers(resolved)
  const prefix = `ORGAI_MCP_${Buffer.from(random(8)).toString('hex')}`
  let n = 0
  for (const r of resolved) {
    const cfg = servers[r.spec.name] as { env?: Record<string, string>; headers?: Record<string, string> } | undefined
    if (!cfg) continue
    n++
    let k = 0
    const place = (value: string): string => {
      const name = `${prefix}_${n}_${k++}`
      env[name] = value
      return '${' + name + '}'
    }
    if (cfg.env) {
      const secret = new Set(r.spec.secretEnv ?? [])
      const declared = r.spec.env ?? {}
      cfg.env = Object.fromEntries(Object.entries(cfg.env).map(([key, v]) => [key, secret.has(key) || declared[key] !== v ? place(v) : v]))
    }
    if (cfg.headers) {
      const secret = new Set(r.spec.secretHeaders ?? [])
      const declared = r.spec.headers ?? {}
      cfg.headers = Object.fromEntries(Object.entries(cfg.headers).map(([key, v]) => [key, secret.has(key) || declared[key] !== v ? place(v) : v]))
    }
  }
  return { servers, env }
}

/** Enabled project plugins as SDK plugin configs. Note: strictMcpConfig also stops plugin-declared MCP servers from loading. */
export function toClaudePlugins(plugins: PluginSpec[] | undefined): SdkPluginConfig[] {
  return (plugins ?? []).filter((p) => p.enabled).map((p) => ({ type: 'local' as const, path: p.path }))
}

/** Secret values to keep out of logs: resolved MCP secrets plus the connection's tokens and key. */
export function collectSecrets(resolved: ResolvedMcpServer[], connection: RuntimeContext['connection']): string[] {
  const out = new Set<string>()
  for (const r of resolved) {
    for (const n of r.spec.secretEnv ?? []) if (r.env[n]) out.add(r.env[n])
    for (const n of r.spec.secretHeaders ?? []) if (r.headers[n]) out.add(r.headers[n])
    // Headers resolve() added (the OAuth bearer) are secrets too, though no secretHeaders entry names them.
    for (const [n, v] of Object.entries(r.headers)) if (v && r.spec.headers?.[n] !== v) out.add(v)
  }
  for (const [k, v] of Object.entries(connection?.env ?? {})) if (v && /TOKEN|KEY|SECRET|PASSWORD/i.test(k)) out.add(v)
  if (connection?.apiKey) out.add(connection.apiKey)
  return [...out].filter((v) => v.length >= 4)
}

/** Replace every secret value in a log line. Longest first so a secret containing another is fully hidden. */
export function redactSecrets(text: string, secrets: Iterable<string>): string {
  let out = text
  for (const v of [...secrets].sort((a, b) => b.length - a.length)) if (v) out = out.split(v).join('***')
  return out
}

/** True when the run reaches its models through a proxy connection (any id that is not a built-in one). */
export function usesProxy(ctx: Pick<RuntimeContext, 'connection'>): boolean {
  return !!ctx.connection && !isBuiltinConnectionId(ctx.connection.connection)
}

/**
 * Links an external signal to a fresh AbortController. Throws 'Completion cancelled' if the signal is already
 * aborted. `dispose` removes the listener.
 */
export function linkAbortSignal(signal: AbortSignal): { controller: AbortController; dispose: () => void } {
  if (signal.aborted) throw new Error('Completion cancelled')
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  signal.addEventListener('abort', onAbort, { once: true })
  return { controller, dispose: () => signal.removeEventListener('abort', onAbort) }
}

export function completionEnv(connection: RunConnection | undefined, base: NodeJS.ProcessEnv = process.env): Record<string, string | undefined> {
  // No connection (drafts): isolated from routing vars, but the legacy inherited key still works.
  const proxy = usesProxy({ connection })
  const env = { ...isolateClaudeEnv(base, { proxy, keepApiKey: !connection }), ...scrubControlEnv(connection?.env ?? {}) }
  if (proxy) scopeClaudeGatewayEnv(env, connection?.env?.ANTHROPIC_BASE_URL, true)
  return env
}

/**
 * Child-process environment: the isolated base (no inherited routing, model or gateway vars, no stray API key),
 * OrgAI's settings, the project's API key on the anthropic path, then the connection's env. A non-anthropic
 * connection authenticates with its own token only.
 */
export function buildEnv(
  ctx: RuntimeContext,
  base: NodeJS.ProcessEnv = process.env,
  /** `limitRoles`: the roles the automatic depth is derived from (a session passes its start-time roles); default ctx.roles. */
  opts: { limitRoles?: readonly Pick<Role, 'id' | 'reportsTo'>[] } = {}
): Record<string, string | undefined> {
  const { project } = ctx
  const proxy = usesProxy(ctx)
  // Explicit project limits win; otherwise derived from the roles this run actually has (setup runs: the Architect's).
  const limits = effectiveSubagentLimits({ ...project, roles: opts.limitRoles ?? ctx.roles })
  const env: Record<string, string | undefined> = {
    ...isolateClaudeEnv(base, { proxy, keepApiKey: false }),
    CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: String(limits.depth),
    CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: String(limits.concurrency),
    // Only org-chart roles may be spawned; drop the SDK's built-in general-purpose default.
    CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: '1'
  }
  // Bundled skills (and any not granted) must not be offered; set after isolation, which strips CLAUDE_CODE_DISABLE_*.
  // The verified route is the env var (disableBundledSkills is a Settings field, not an Options field).
  if (!isSetupLikeRun(ctx.run.kind)) env.CLAUDE_CODE_DISABLE_BUNDLED_SKILLS = '1'
  // A bridged child on another connection than the project's must not inherit the project's API key: only its own
  // RunConnection.env authenticates it.
  const foreignChild = !!ctx.bridgedChild && !!ctx.connection && projectConnection(project) !== ctx.connection.connection
  if (!proxy && !foreignChild && project.provider.auth.kind === 'apiKey') {
    const key = base[project.provider.auth.envVar]
    if (key) env.ANTHROPIC_API_KEY = key
  }
  // OrgAI's control variables stay out even when the connection names one (cli-spec 3.4(3)).
  if (ctx.connection?.env) Object.assign(env, scrubControlEnv(ctx.connection.env))
  if (proxy) scopeClaudeGatewayEnv(env, ctx.connection?.env?.ANTHROPIC_BASE_URL)
  return env
}

/** Provider auth-failure text safe for the transcript and log: exact secrets redacted, then key-like tokens masked. */
export function authFailureDetail(raw: string, secrets: Iterable<string>): string {
  return scrubAuthDetail(redactSecrets(raw, secrets))
}

/**
 * SDK assistant error codes that mean the credentials are the problem (re-login or fix the key). Only these let
 * the loose text match in isAuthFailure apply. oauth_org_not_allowed is included (the login is rejected for this
 * organization). account_on_hold, verification_required and billing_error are account states, not credentials, and
 * rate_limit, overloaded and the rest are transient or unrelated, so they never end a run as an auth failure.
 */
export const AUTH_ERROR_CODES: ReadonlySet<string> = new Set(['authentication_failed', 'oauth_org_not_allowed', 'cloud_credential_error'])

/**
 * The raw text of an authentication failure in an SDK message, or null when the message is not one. An
 * assistant message with error 'authentication_failed', short CLI auth wording, or a result with is_error.
 * The matcher and wording live in activity.ts.
 */
export function authFailureFrom(msg: SDKMessage): string | null {
  if (msg.type === 'assistant') {
    const text = msg.message.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim()
    return isAuthFailure({ errorCode: msg.error, text, isError: !!msg.error && AUTH_ERROR_CODES.has(msg.error) }) ? text : null
  }
  if (msg.type === 'result' && msg.subtype === 'success') {
    // An unchecked auto mode denial's result carries the model's own final text with is_error (uncheckedAutoModeResult):
    // never read as an auth failure, whatever words that text holds.
    if (uncheckedAutoModeResult(msg)) return null
    return isAuthFailure({ text: msg.result, isError: msg.is_error }) ? msg.result : null
  }
  return null
}

/**
 * SDK 0.3.337+: a turn in which auto mode refused a call because its safety check could not run (behind a gateway that
 * drops the check, or an outage) ends with a 'success' result whose `is_error` is true, whose `result` is the final
 * assistant text (not an error text) and whose `permission_denials` list the call with `auto_mode_unchecked`
 * ('no_check_in_session' | 'no_verdict'; sdk.d.ts SDKResultSuccess / SDKPermissionDenial, typings only, unverified live).
 * That is neither a provider error (a new try would hit the same refusal and spend again) nor an auth failure: the turn
 * ended normally with a refused call, as before 0.3.337, and the permission_denied message still raises the card.
 */
export function uncheckedAutoModeResult(msg: SDKMessage): boolean {
  if (msg.type !== 'result' || msg.subtype !== 'success' || msg.is_error !== true) return false
  const denials = (msg as { permission_denials?: unknown }).permission_denials
  return Array.isArray(denials) && denials.some((d) => !!d && typeof d === 'object' && typeof (d as { auto_mode_unchecked?: unknown }).auto_mode_unchecked === 'string')
}

/**
 * An unchecked auto mode result (uncheckedAutoModeResult) that nothing else ties to the provider: no `api_error_status`
 * and no root assistant error this turn. `permission_denials` covers the whole turn, so a turn with an unchecked denial
 * that then ended on a 529, a 5xx or a dropped connection with an assistant error is still a provider error (review M1).
 * Only this narrower form exempts a result from provider recovery.
 */
export function uncheckedAutoModeOnly(msg: SDKMessage, lastAssistantError: string | null | undefined): boolean {
  if (!uncheckedAutoModeResult(msg)) return false
  const status = (msg as { api_error_status?: number | null }).api_error_status
  return status == null && !lastAssistantError
}

/** Assistant error codes a new try can fix (provider recovery). 'rate_limit' counts only when it is not a usage limit. */
export const TRANSIENT_ASSISTANT_ERRORS: ReadonlySet<string> = new Set(['server_error', 'overloaded', 'unknown'])

/** HTTP statuses a new try can fix; 429 only when the session is not usage-limited, and every 5xx (529 included). */
function transientStatus(status: number, limited: boolean): boolean {
  if (status === 408 || status === 409 || status === 425) return true
  if (status === 429) return !limited
  return status >= 500 && status <= 599
}

/**
 * Provider recovery: whether a result ends the root turn on a provider or API error after the CLI's own retries gave
 * up, and whether a new try can fix it. Null when it is no API error: an ok result, an auth failure (failAuth handles
 * it), an unchecked auto mode denial with no provider signal (uncheckedAutoModeOnly), an interrupted turn, or a harness-side limit (error_max_turns, error_max_budget_usd,
 * error_max_structured_output_retries). An API error is a 'success' result with `is_error` true, or
 * 'error_during_execution' when not interrupted and the turn shows a provider side: an `api_error_status`, a root
 * assistant error, or an `api_retry` this turn (`providerRetried`). 'error_during_execution' with none of them is a
 * CLI-internal failure, not the provider's: null (review follow-up 2). Transient: `api_error_status` 408, 409, 425, 429
 * (not while `limited`), 5xx; with no status (a connection error, e.g. the Claude CLI giving up on "Connection dropped
 * (ECONNRESET)" behind a proxy: 'success', is_error, api_error_status null) unless the last root assistant error names a
 * lasting cause (invalid_request, model_not_found, billing_error, account_on_hold, verification_required,
 * max_output_tokens, an auth code, or rate_limit while limited). Pure; never reads the provider's text beyond the auth check.
 */
export function apiErrorFrom(
  msg: SDKMessage,
  lastAssistantError: string | null | undefined,
  opts: { limited?: boolean; interrupted?: boolean; providerRetried?: boolean } = {}
): { transient: boolean } | null {
  if (msg.type !== 'result') return null
  if (msg.subtype === 'success') {
    if (msg.is_error !== true || uncheckedAutoModeOnly(msg, lastAssistantError)) return null
  } else if (msg.subtype !== 'error_during_execution' || opts.interrupted) return null
  if (authFailureFrom(msg) !== null) return null
  const limited = !!opts.limited
  const status = (msg as { api_error_status?: number | null }).api_error_status
  if (typeof status === 'number' && Number.isFinite(status)) return { transient: transientStatus(status, limited) }
  if (!lastAssistantError) {
    // No status, no assistant error: the dropped-connection 'success' shape is the provider's; an
    // error_during_execution is only when the CLI was retrying the provider this turn.
    if (msg.subtype === 'success' || opts.providerRetried) return { transient: true }
    return null
  }
  if (TRANSIENT_ASSISTANT_ERRORS.has(lastAssistantError)) return { transient: true }
  if (lastAssistantError === 'rate_limit') return { transient: !limited }
  return { transient: false }
}

/**
 * The run's bridged roles (RuntimeContext.bridge, read at call time); none inside a bridged child. Fails closed: when
 * bridge.roles() throws, every non-root role whose roleConnection differs from this session's connection counts as
 * bridged (no AgentDefinition, native spawn denied), so an unreadable bridge never lets the CLI run a role on the
 * wrong connection.
 */
export function bridgedRolesOf(ctx: RuntimeContext): BridgedRole[] {
  if (!ctx.bridge || ctx.bridgedChild) return []
  try {
    return ctx.bridge.roles()
  } catch {
    const own = ctx.connection?.connection ?? projectConnection(ctx.project)
    return ctx.roles
      .filter((r) => r.reportsTo !== null && roleConnection(r, ctx.project) !== own)
      .map((r) => {
        const connection = roleConnection(r, ctx.project)
        return {
          roleId: r.id,
          slug: r.slug,
          name: r.name,
          connection,
          connectionName: connectionName(connection),
          adapter: connection === 'openai' ? 'codex' : 'claude'
        }
      })
  }
}

/**
 * The PreToolUse denial for a native Agent / Task spawn of a bridged role (its subagent_type is that role's slug), or
 * undefined. Bridged roles have no AgentDefinition; delegate_agent is their only path.
 */
export function bridgedSpawnDenial(ctx: RuntimeContext, subagentType: string): string | undefined {
  const hit = bridgedRolesOf(ctx).find((b) => b.slug === subagentType)
  return hit ? `${hit.name} runs on ${hit.connectionName}: call ${BRIDGE_HARNESS_TOOLS.delegate} instead` : undefined
}

/**
 * The effort the Claude CLI uses when nothing sets one: `medium`, observed for haiku and sonnet roots and subagents in
 * `scripts/smoke-staffing.mjs` (SDK 0.3.318, docs/agent-notes/sdk-facts.md, "default level was medium"; check 8b
 * shows a report with no effort inherits `Options.effort` instead).
 */
export const CLAUDE_SDK_DEFAULT_EFFORT: Effort = 'medium'

/**
 * The work session's `Options.effort`: the root role's effort, or undefined (no key at all). The SDK ignores an
 * `AgentDefinition.effort` on the agent chosen by `Options.agent` (smoke check 5), so this is the only way the
 * root's chart effort applies (check 8). The value is passed as is: the CLI downgrades a level a model does not take,
 * as it does for definitions. Pure.
 */
export function sessionEffort(root: Pick<Role, 'effort'> | undefined): Effort | undefined {
  return root?.effort || undefined
}

/**
 * The `AgentDefinition.effort` for a role: its own effort when it has one; else, only when the session carries an
 * `Options.effort`, the SDK default, so a report without an effort keeps running at the default instead of
 * inheriting the root's (check 8b); else undefined (definition unchanged). Written regardless of the role's model:
 * a definition effort on a model without effort levels (claude-haiku-4-5-20251001) spawns normally and reports no
 * effort (check 9), and the adapter does not know per-model effort support at run time. Pure.
 */
export function reportEffort(role: Pick<Role, 'effort'>, session: Effort | undefined): Effort | undefined {
  if (role.effort) return role.effort
  return session ? CLAUDE_SDK_DEFAULT_EFFORT : undefined
}

/** The effort ceiling of an automatic role that sets neither `effort` nor `staffing.maxEffort` (staffing.ts UNSET_EFFORT_CEILING). */
const AUTO_EFFORT_CEILING: Effort = 'high'

/**
 * The effort run staffing gives an automatic role when nothing asks for one: no plan step pick, no value on the call,
 * no profile default, no retry (staffing.ts resolveStaffing rules 3, 4 and the cap below the default, then staffSpawn's
 * CLAUDE_SDK_DEFAULT_EFFORT for "none"): the role's own effort brought under its effort ceiling, else the default,
 * else the ceiling when that is lower. It does not depend on the tier, the parent or the connection, so an agent
 * definition can carry it and an unrequested spawn needs no `effort` rewrite. Pure.
 */
export function autoDefaultEffort(role: Pick<Role, 'model' | 'tier' | 'effort' | 'staffing'>, project: Pick<Project, 'staffing'>): Effort {
  const ceiling = effectiveRoleStaffing(role, project).maxEffort ?? AUTO_EFFORT_CEILING
  const own = isEffort(role.effort) ? role.effort : undefined
  if (own) return compareEffort(own, ceiling) > 0 ? ceiling : own
  return compareEffort(ceiling, CLAUDE_SDK_DEFAULT_EFFORT) < 0 ? ceiling : CLAUDE_SDK_DEFAULT_EFFORT
}

/**
 * The `AgentDefinition.effort` of a role, and what staffSpawn compares the resolved effort with: a report the project
 * staffs automatically carries autoDefaultEffort (what the resolver picks when nothing is asked), so only a pick,
 * profile default or retry that moves it is written at spawn; the root and fixed roles keep reportEffort. Pure.
 */
export function definitionEffort(
  role: Pick<Role, 'model' | 'tier' | 'effort' | 'staffing' | 'reportsTo'>,
  project: Pick<Project, 'staffing'>,
  session: Effort | undefined
): Effort | undefined {
  if (role.reportsTo !== null && effectiveRoleStaffing(role, project).mode === 'auto') return autoDefaultEffort(role, project)
  return reportEffort(role, session)
}

/**
 * The AgentDefinitions for a run. The root gets every harness tool, a canSpawn role the 'spawners' ones; each
 * role gets a server-level rule and an mcpServers entry for every MCP server granted to it.
 */
export function buildAgents(
  ctx: RuntimeContext,
  harness: Pick<HarnessTool, 'name' | 'audience'>[],
  isolation: boolean,
  mcpSpecs: Pick<Project, 'mcpServers'> = ctx.project,
  /** Run skills actually loaded in the run plugin, keyed by qualified name ("<plugin>:<name>"; empty = none). */
  skills: Map<string, RunSkill> = new Map(),
  /**
   * cliReads: the session's orgai read allowance (cliReadsAllowedForRun, read once per query start by the session),
   * so the prompts say what the self-control gate will let through. Missing: no allowance.
   * session: the root effort the session passes as Options.effort (ClaudeSession.buildOptions, a live setEffort
   * included), so the definitions and Options.effort always agree. Missing: the root role's own (sessionEffort).
   */
  extra: { cliReads?: boolean; session?: { effort: Effort | undefined } } = {}
): Record<string, AgentDefinition> {
  const isSetup = isSetupLikeRun(ctx.run.kind)
  const engagementDocument = ctx.engagementDocument?.()
  // Constant for the run (RunManager computes it once), so a restarted query's prompts stay cacheable.
  const knowledgeBrief = ctx.knowledgeBrief?.()
  // Bridged reports run in their own child session (runtime/bridge.ts): no AgentDefinition, so the CLI cannot spawn them.
  const bridgedRoles = bridgedRolesOf(ctx)
  const bridgedIds = new Set(bridgedRoles.map((b) => b.roleId))
  const agents: Record<string, AgentDefinition> = {}
  // The root's effort goes on Options.effort (buildOptions, same root as ClaudeSession's constructor picks).
  const session = extra.session ? extra.session.effort : sessionEffort(ctx.roles.find((r) => r.reportsTo === null) ?? ctx.roles[0])
  for (const role of ctx.roles) {
    const isRoot = role.reportsTo === null
    if (!isRoot && bridgedIds.has(role.id)) continue
    const tools: string[] = [...role.tools]
    for (const t of harness) if ((isRoot && !ctx.bridgedChild) || t.audience === 'all' || (role.canSpawn && t.audience === 'spawners')) tools.push(`${ORGAI_TOOL_PREFIX}${t.name}`)
    if (role.canSpawn) tools.push(SPAWN_TOOL)
    // A lead addresses its running reports by handle, so it always gets the messaging tools on work runs.
    if (role.canSpawn && !isSetup) for (const t of [MESSAGE_TOOL, LIST_AGENTS_TOOL]) if (!tools.includes(t)) tools.push(t)
    const mcp = agentMcpServerNames(mcpSpecs, role)
    for (const name of mcp) if (!tools.includes(mcpToolRule(name))) tools.push(mcpToolRule(name))
    // Roles with a grant get the native Skill tool; the PreToolUse gate limits it to their own orgai:<name> skills.
    // AgentDefinition.skills is deliberately not set: it preloads full skill content on every spawn and grants nothing.
    const granted = isSetup ? [] : [...skills.entries()].filter(([, s]) => s.roleIds.includes(role.id))
    if (granted.length && !tools.includes('Skill')) tools.push('Skill')
    const def: AgentDefinition = {
      description: role.description,
      prompt: buildRolePrompt(role, ctx.roles, ctx.project, {
        isSetup,
        sessionLoop: isRoot && !!ctx.sessionLoop && !!ctx.dispatchSpecialist,
        projectMap: isRoot && !!ctx.projectMap,
        isolation,
        // The orgai read allowance, the same value the session's self-control gate checks with.
        ...(extra.cliReads === true ? { cliReads: true } : {}),
        ...(ctx.run.overrides?.strictDelegation ? { strictDelegation: true } : {}),
        ...(ctx.run.quick ? { quick: ctx.run.quick } : {}),
        // Run staffing: the rubric paragraph names the run's goal (the per-run override included).
        ...(ctx.staffingGoal ? { staffingGoal: ctx.staffingGoal } : {}),
        // Single-agent work runs ('single'): the prompt drops delegation and plan wording.
        ...(ctx.run.team ? { team: ctx.run.team } : {}),
        // The run's allowed directories, so agents know where a plain `cd` and edits need no approval.
        ...(ctx.allowedDirectories?.().length ? { allowedDirectories: ctx.allowedDirectories() } : {}),
        // Read-only reference folders, so agents read them and never try to change them.
        ...(ctx.referenceDirectories?.().length ? { referenceDirectories: ctx.referenceDirectories() } : {}),
        // Engagements: the approved engagement document, read now (a restart rebuilds agents and re-reads it).
        ...(engagementDocument ? { engagementDocument } : {}),
        ...(knowledgeBrief ? { knowledgeBrief } : {}),
        // To-dos: the root of a run with todo_list gets the paragraph; prompts.ts keeps it off reports, and a bridged child is a report.
        ...(ctx.todos && !ctx.bridgedChild ? { todos: true } : {}),
        ...(granted.length ? { skills: granted.map(([q, s]) => ({ name: q, description: s.description })), skillTool: 'Skill' as const } : {}),
        // Multi-provider org charts: bridged reports are marked "delegate with delegate_agent"; a bridged child's root is a report.
        ...(bridgedRoles.length ? { bridgedRoles, bridgeVia: 'delegate_agent' as const } : {}),
        ...(ctx.bridgedChild ? { bridged: true } : {}),
        // The Agent call fields the spawn hook would otherwise write (a rewrite costs an auto mode classifier request).
        spawnCallFields: true,
        // A report that is not required may run in the background (the hook never rewrites run_in_background: true
        // for one; the session tracks it to its hand-back), so the root keeps a piece while its reports run.
        workBesideReports: true,
        // Context pack: the brief's last line names the files (contextPack.ts briefFiles), delivered at SubagentStart.
        ...(contextPackRefusal(ctx.run, isSetup) ? {} : { spawnFiles: 'brief' as const })
      }),
      tools,
      model: role.model && validModelId(role.model) ? role.model : 'inherit'
    }
    if (mcp.length) def.mcpServers = mcp
    const effort = definitionEffort(role, ctx.project, session)
    if (effort) def.effort = effort
    agents[role.slug] = def
  }
  return agents
}

/** True for a setup-like run whose root role was given write tools (allowBuild MCP assistant). */
function setupRunCanWrite(ctx: RuntimeContext): boolean {
  if (!isSetupLikeRun(ctx.run.kind)) return false
  const root = ctx.roles.find((r) => r.reportsTo === null) ?? ctx.roles[0]
  return !!root && root.tools.some((t) => t === 'Edit' || t === 'Write' || t === 'Bash' || t === 'NotebookEdit')
}

/**
 * Permission mode of a run. Setup-like runs normally never edit and run in acceptEdits (or auto); a setup-like run whose
 * role holds Edit/Write/Bash (allowBuild MCP assistant) and every quick run keep the project's mode ('default'), so each
 * call asks. Nothing here upgrades a quick or build run to auto or acceptEdits. `mode` defaults to the project's; a live
 * switch (setPermissionMode) passes the requested one, because RunManager sets ctx.project only after a widening applied.
 */
export function claudePermissionMode(ctx: RuntimeContext, mode: PermissionMode = ctx.project.permissionMode): Options['permissionMode'] {
  const askOnly = (): Options['permissionMode'] => (mode === 'auto' || mode === 'acceptEdits' || mode === 'bypassPermissions' ? 'default' : mode)
  if (isTrustRestrictedRun(ctx.run)) return askOnly()
  if (isSetupLikeRun(ctx.run.kind)) return setupRunCanWrite(ctx) ? askOnly() : mode === 'auto' ? 'auto' : 'acceptEdits'
  return mode
}

export function claudeAllowsBypass(ctx: RuntimeContext, mode: PermissionMode = ctx.project.permissionMode): boolean {
  return !isSetupLikeRun(ctx.run.kind) && !isTrustRestrictedRun(ctx.run) && mode === 'bypassPermissions'
}

/** True when a report that started under `spawned` (every mode that may have been in force then) is no wider than `mode`. */
export function reportWithin(spawned: readonly PermissionMode[] | undefined, mode: PermissionMode): boolean {
  return !!spawned && spawned.length > 0 && spawned.every((m) => canNarrowPermissionMode(mode, m))
}

/** Plain names for a permission mode in a refusal the user reads. */
const PERMISSION_MODE_NAMES: Record<PermissionMode, string> = {
  default: 'Ask mode',
  acceptEdits: 'Accept edits mode',
  plan: 'Plan mode',
  dontAsk: "Don't ask mode",
  auto: 'Auto mode',
  bypassPermissions: 'Bypass permissions mode'
}

/**
 * Reads the CLI's answer to Query.setPermissionMode (SDK 0.3.339 typings: it may name the mode now in effect; older CLIs
 * and other hosts answer with nothing). 'same': the requested mode. 'narrower': a known mode no wider than the requested
 * one (canNarrowPermissionMode). 'wider': a known mode wider than, or not comparable to, the requested one. 'unknown' /
 * 'missing': an unrecognised value or no mode at all; `inEffect` then stays the requested mode. Typings only, unverified live.
 */
export function permissionModeAnswer(
  answer: unknown,
  requested: PermissionMode
): { inEffect: PermissionMode; outcome: 'same' | 'narrower' | 'wider' | 'unknown' | 'missing'; raw?: string } {
  const raw = answer && typeof answer === 'object' ? (answer as { mode?: unknown }).mode : undefined
  if (raw === undefined || raw === null) return { inEffect: requested, outcome: 'missing' }
  if (!isPermissionMode(raw)) return { inEffect: requested, outcome: 'unknown', raw: String(raw).replace(/[^\w-]/g, '').slice(0, 40) }
  if (raw === requested) return { inEffect: raw, outcome: 'same' }
  return { inEffect: raw, outcome: canNarrowPermissionMode(requested, raw) ? 'narrower' : 'wider' }
}

/**
 * Whether the CLI loads the working folder's `.claude/settings.json` (settingSources ['project']). Not for a quick run's
 * folder or a build session's scratch dir (trust-restricted), and not for any run of an engagement: its folder is
 * often a client share, so its hooks, rules and MCP servers must not load (OrgAI keeps an engagement's rules in its
 * own data folder, ctx.savedRules). Every reader of that file (claudeSettingSources, cliProjectSettings) uses this.
 */
export function projectSettingsLoad(ctx: Pick<RuntimeContext, 'run' | 'project'> & Pick<Partial<RuntimeContext>, 'folderConfigLoads'>): boolean {
  if (isTrustRestrictedRun(ctx.run) || projectKindOf(ctx.project) === 'engagement') return false
  // Folder config trust: false = the folder's own agent config must not load this run (sticky). It re-hashes files, so
  // callers read it when a query is built (buildOptions keeps the answer), never per tool call. Every run kind asks,
  // setup runs included. Absent = no gate.
  return ctx.folderConfigLoads?.() !== false
}

/** settingSources for a run: ['project'] only when projectSettingsLoad (never for a restricted run or an engagement). */
export function claudeSettingSources(ctx: Pick<RuntimeContext, 'run' | 'project'> & Pick<Partial<RuntimeContext>, 'folderConfigLoads'>): Options['settingSources'] {
  return projectSettingsLoad(ctx) ? ['project'] : []
}

/**
 * Saved "always allow" rules: ctx.savedRules() (wherever the project keeps them; OrgAI's data folder for engagements),
 * else the project folder's file; none for a trust-restricted run (its grants come from allowedRules()).
 */
export function claudeSavedRules(ctx: RuntimeContext): string[] {
  if (isTrustRestrictedRun(ctx.run)) return []
  return ctx.savedRules ? ctx.savedRules() : listRules(ctx.project.path)
}

/**
 * The saved rules handed to the CLI as `options.allowedTools`: every shell rule (`Bash`, `Bash(...)`, `PowerShell`,
 * `PowerShell(...)`) is left out, because the PreToolUse hook evaluates those itself through ruleMatch.ts and the CLI's
 * own prefix match would approve commands the harness refuses (`npm test --script-shell=calc` under
 * `Bash(npm test:*)`, reviewer-4 H-A). Rules the harness cannot evaluate (other tools, content rules) are kept. Pure.
 */
export function cliAllowedTools(rules: readonly string[]): string[] {
  return rules.filter((r) => !isShellRule(r))
}

function isShellRule(rule: string): boolean {
  const r = rule.trim()
  for (const tool of SHELL_TOOLS) if (r === tool || r.startsWith(`${tool}(`)) return true
  return false
}

/** Largest `<project>/.claude/settings.json` the PreToolUse hook reads (review M3); a bigger file counts as unreadable. */
export const CLI_SETTINGS_MAX_BYTES = 256 * 1024

/**
 * `permissions.allow` of `<project>/.claude/settings.json`, which settingSources ['project'] makes the CLI load and
 * match on its own (wrapper and env stripping, mid wildcards, no-space prefixes: shapes ruleMatch.ts does not model).
 * `failed` means the file exists but OrgAI could not read it (not a regular file, a symlink or FIFO, over
 * CLI_SETTINGS_MAX_BYTES, unreadable, not a JSON object): the hook then treats it as holding unknown shell rules.
 */
export interface CliProjectSettings {
  rules: string[]
  failed: boolean
}

const NO_CLI_SETTINGS: CliProjectSettings = { rules: [], failed: false }
const CLI_SETTINGS_FAILED: CliProjectSettings = { rules: [], failed: true }
const cliSettingsCache = new Map<string, { mtimeMs: number; size: number; result: CliProjectSettings }>()

/**
 * Reads `<project>/.claude/settings.json` for the PreToolUse ask check, never as an allow source. The file is untrusted
 * and read synchronously on the main process: lstat first (a symlink, FIFO or directory is refused without opening it),
 * at most CLI_SETTINGS_MAX_BYTES, a leading BOM stripped, cached by path + mtimeMs + size. A missing file (or project
 * path) is no rules. When the CLI does not load the file (projectSettingsLoad false: a trust-restricted run or an
 * engagement, settingSources []) it holds no rules the CLI could apply, so it is not read and forces no 'ask'.
 */
export function cliProjectSettings(ctx: Pick<RuntimeContext, 'run' | 'project'> & Pick<Partial<RuntimeContext>, 'folderConfigLoads'>, loaded?: boolean): CliProjectSettings {
  // `loaded` is what the running query was given (the session snapshot taken in buildOptions): the file's rules matter
  // exactly while that CLI holds them, even if the folder's digest has changed since. Without it, ask the context.
  if (!(loaded ?? projectSettingsLoad(ctx)) || !ctx.project.path) return NO_CLI_SETTINGS
  const file = join(ctx.project.path, '.claude', 'settings.json')
  let st
  try {
    st = lstatSync(file)
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    return code === 'ENOENT' || code === 'ENOTDIR' ? NO_CLI_SETTINGS : CLI_SETTINGS_FAILED
  }
  if (!st.isFile() || st.size > CLI_SETTINGS_MAX_BYTES) return CLI_SETTINGS_FAILED
  const cached = cliSettingsCache.get(file)
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) return cached.result
  const result = readCliSettings(file, st)
  if (cliSettingsCache.size >= 200) cliSettingsCache.clear()
  cliSettingsCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, result })
  return result
}

function readCliSettings(file: string, st: { ino: number; dev: number }): CliProjectSettings {
  let fd: number | undefined
  try {
    fd = openSync(file, 'r')
    // The path may have been swapped between lstat and open: the opened file must be the same regular file.
    const fst = fstatSync(fd)
    if (!fst.isFile() || fst.size > CLI_SETTINGS_MAX_BYTES || fst.ino !== st.ino || fst.dev !== st.dev) return CLI_SETTINGS_FAILED
    const buf = Buffer.alloc(CLI_SETTINGS_MAX_BYTES + 1)
    let len = 0
    for (;;) {
      const n = readSync(fd, buf, len, buf.length - len, null)
      if (n <= 0) break
      len += n
      if (len > CLI_SETTINGS_MAX_BYTES) return CLI_SETTINGS_FAILED
    }
    const text = buf.subarray(0, len).toString('utf8').replace(/^\uFEFF/, '')
    const parsed = JSON.parse(text) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return CLI_SETTINGS_FAILED
    const allow = (parsed as { permissions?: { allow?: unknown } }).permissions?.allow
    return { rules: Array.isArray(allow) ? allow.filter((r): r is string => typeof r === 'string') : [], failed: false }
  } catch {
    return CLI_SETTINGS_FAILED
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** The settings.json allow rules only (none when unreadable); see cliProjectSettings. */
export function cliProjectSettingsRules(ctx: Pick<RuntimeContext, 'run' | 'project'>): string[] {
  return cliProjectSettings(ctx).rules
}

/** A rule for this shell tool: bare `Bash` / `PowerShell` or `Tool(...)`. */
function isRuleForTool(rule: string, toolName: string): boolean {
  const r = rule.trim()
  return r === toolName || r.startsWith(`${toolName}(`)
}

/** A rule as it may appear in a reason or a log line: bounded and quoting-safe (review L1). */
function ruleForDisplay(rule: string): string {
  return datum(rule.trim(), 120)
}

/**
 * The PreToolUse 'ask' reason for a shell call that no rule allowed but whose command (or one of its segments) a rule's
 * text appears to cover (ruleMatch.ts `ruleCoversButRefused`): "OrgAI: <rule> does not cover this command (<why>);
 * asking", naming the first such rule. Undefined when no rule covers it. Callers pass rules without hidden characters.
 * Pure.
 */
export function refusedShellReason(toolName: string, input: unknown, rules: readonly string[], opts?: MatchOptions): string | undefined {
  if (!SHELL_TOOLS.has(toolName) || !ruleCoversButRefused(toolName, input, rules, opts)) return undefined
  const rule = rules.find((r) => ruleCoversButRefused(toolName, input, [r], opts)) ?? rules.find((r) => r.trim().startsWith(`${toolName}(`)) ?? toolName
  const command = String((input as { command?: unknown }).command ?? '')
  // The why comes from the segments the rule covers but refuses on their own; none means the rule's segment is fine
  // and some other segment has no rule.
  const shell = toolName === 'PowerShell' ? 'powershell' : 'bash'
  const segments = splitCommand(unwrapShellCommand(command))
    .map((s) => s.trim())
    .filter((s) => s && ruleCoversButRefused(toolName, { command: s }, [rule], opts))
  const why = segments.some((s) => programRunsProgram(s))
    ? 'it can run another program'
    : segments.some((s) => isUnsafeSegment(s, shell))
      ? 'it uses shell syntax or an expansion OrgAI does not approve'
      : 'another part of the command is not covered'
  return `OrgAI: ${ruleForDisplay(rule)} does not cover this command (${why}); asking`
}

/** Reason when settings.json exists but could not be read: every shell call the hook did not allow is asked (M3). */
export const CLI_SETTINGS_UNREADABLE_REASON = "OrgAI could not read this project's .claude/settings.json; asking"

/**
 * The PreToolUse 'ask' reason for a shell call the hook did not allow, from the rules the CLI itself holds: only
 * `<project>/.claude/settings.json` (review M2; settings.local.json is not loaded under settingSources ['project'], and
 * run and session grants never reach the CLI as shell rules). Review M1: the CLI's matcher honours shapes ruleMatch.ts
 * does not model (wrapper and env stripping, `Bash(npm test*)`, `Bash(git * main)`, bare `Bash`), so any rule for the
 * called tool makes every such call ask, unless ruleMatch itself accepts the command under one of those `Tool(...)`
 * rules (the CLI's approval is then one OrgAI would give too, so undefined: the call goes on). An unreadable file asks
 * for every call (M3). Undefined when the file holds no rule for the tool. A rule with a hidden character counts but is
 * never named or matched (L1). Pure apart from its input.
 */
export function cliShellAskReason(toolName: string, input: unknown, settings: CliProjectSettings, opts?: MatchOptions): string | undefined {
  if (!SHELL_TOOLS.has(toolName)) return undefined
  if (settings.failed) return CLI_SETTINGS_UNREADABLE_REASON
  const forTool = settings.rules.filter((r) => isRuleForTool(r, toolName))
  if (!forTool.length) return undefined
  const clean = forTool.filter((r) => !hiddenCharIn(r))
  const scoped = clean.filter((r) => r.trim().startsWith(`${toolName}(`))
  if (scoped.length && matchingRule(toolName, input, scoped, opts) !== undefined) return undefined
  const specific = refusedShellReason(toolName, input, scoped, opts)
  if (specific) return specific
  const named = clean[0]
  return named
    ? `OrgAI: this project's .claude/settings.json allows ${ruleForDisplay(named)}, which OrgAI cannot check for this command; asking`
    : `OrgAI: this project's .claude/settings.json has a ${toolName} rule OrgAI cannot check for this command; asking`
}

/**
 * Options.additionalDirectories for a run: RuntimeContext.allowedDirectories() plus referenceDirectories() read now,
 * deduped (both absent on trust-restricted runs = none; a restricted run gets none here either way). The CLI treats
 * them like the cwd for read-only `cd` and acceptEdits (docs; unverified live); reference folders are kept read-only
 * by the PreToolUse reference gate, which runs before any allow path, acceptEdits included.
 */
export function claudeAdditionalDirectories(ctx: Pick<RuntimeContext, 'allowedDirectories' | 'referenceDirectories' | 'run'>): string[] {
  if (isTrustRestrictedRun(ctx.run)) return []
  const out: string[] = []
  for (const d of [...(ctx.allowedDirectories?.() ?? []), ...(ctx.referenceDirectories?.() ?? [])]) {
    if (typeof d === 'string' && d.length > 0 && !out.includes(d)) out.push(d)
  }
  return out
}

/**
 * What a 'project' scope may persist besides rules: the ctx hooks bound to ctx, each left out when absent. Restricted
 * runs never get there (quickSafeDecision turns project into session) and RunManager leaves the hooks out on them.
 */
export function allowScopePersist(ctx: RuntimeContext): AllowScopePersist {
  return {
    ...(ctx.allowDirectories ? { allowDirectories: (dirs: string[]) => ctx.allowDirectories!(dirs) } : {}),
    ...(ctx.acceptEditsForProject ? { acceptEditsForProject: () => ctx.acceptEditsForProject!() } : {}),
    ...(ctx.saveProjectRules ? { saveProjectRules: (rules: string[]) => ctx.saveProjectRules!(rules) } : {})
  }
}

/**
 * Card suggestions for a run: a trust-restricted run (quick run, build session) never gets a setMode suggestion, so
 * "allow for session" cannot switch it to acceptEdits and it stays ask-only.
 */
export function restrictedSafeSuggestions(ctx: Pick<RuntimeContext, 'run'>, suggestions: PermissionSuggestion[]): PermissionSuggestion[] {
  return isTrustRestrictedRun(ctx.run) ? suggestions.filter((s) => s.type !== 'setMode') : suggestions
}

/**
 * MCP servers whose tool cards may offer the server-level rule `mcp__<server>` (SuggestOptions.userMcpServers): the
 * run's enabled servers by the name in their tool prefix (the mcpServers record key), minus every server an agent
 * installed this run (review M3: those keep exact tool rules) and never the harness's own `orgai`.
 */
export function userMcpServerNames(live: readonly McpServerSpec[], agentInstalled: ReadonlySet<string>): string[] {
  const out = new Set<string>()
  for (const s of live) if (s.enabled && s.name !== ORGAI_MCP && !agentInstalled.has(s.name)) out.add(s.name)
  return [...out]
}

/** A quick or build run's "project" scope becomes "session": nothing is ever written into the user's folder. */
export function quickSafeDecision(
  ctx: RuntimeContext,
  decision: Extract<PermissionDecision, { behavior: 'allow' }>
): Extract<PermissionDecision, { behavior: 'allow' }> {
  return isTrustRestrictedRun(ctx.run) && decision.scope === 'project' ? { ...decision, scope: 'session' } : decision
}

const BUILD_CONFIG_WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
export const BUILD_CONFIG_DENY = 'Build sessions cannot write OrgAI or Claude settings under .claude/ in the workspace.'

/** Deny reason when a build session's file tool targets <workspace>/.claude (a missing path is denied too); undefined otherwise. */
export function buildConfigWriteDenial(run: Pick<RunSummary, 'buildWorkspace'>, toolName: string, toolInput: unknown): string | undefined {
  const ws = run.buildWorkspace
  if (!ws || !BUILD_CONFIG_WRITE_TOOLS.has(toolName)) return undefined
  const i = (toolInput ?? {}) as Record<string, unknown>
  const target = toolName === 'NotebookEdit' ? (i.notebook_path ?? i.file_path) : (i.file_path ?? i.notebook_path)
  return isWorkspaceConfigPath(ws, target) || typeof target !== 'string' || !target ? BUILD_CONFIG_DENY : undefined
}

/**
 * Who called a harness tool. PreToolUse sees every call with its tool_use_id and agent_id (absent for the
 * root); the MCP handler may only see the tool name, so calls are matched by tool_use_id when the handler's
 * request metadata carries it, otherwise first-in-first-out per tool name.
 */
export class HarnessCallerTracker {
  private byToolUse = new Map<string, string | undefined>()
  private queues = new Map<string, Array<{ toolUseId?: string; agentId?: string }>>()

  /** Record a PreToolUse sighting. agentId is the SDK agent id (undefined for the root). */
  record(toolName: string, toolUseId: string | undefined, agentId: string | undefined): void {
    if (toolUseId) this.byToolUse.set(toolUseId, agentId)
    this.queues.set(toolName, [...(this.queues.get(toolName) ?? []), { toolUseId, agentId }])
  }

  /** Resolve and consume the caller; undefined means the root (or unknown). Never throws. */
  resolve(toolName: string, meta?: unknown): string | undefined {
    return this.take(toolName, meta).agentId
  }

  /**
   * Like resolve, for a tool that must tell a real root call from an unknown caller: ROOT_AGENT_ID for a known root,
   * the agent id for a known report, undefined for unknown. A tool_use id match is known. A first-in-first-out match is
   * a guess: it counts only as the root, and only while no report is live (nothing else could have made the call).
   */
  resolveKnown(toolName: string, meta: unknown, reportsLive: boolean): string | undefined {
    const id = toolUseIdFromMeta(meta)
    if (id && !this.queues.get(toolName)?.some((call) => call.toolUseId === id)) return undefined
    const { agentId, how } = this.take(toolName, meta)
    if (how === 'id') return agentId ?? ROOT_ID
    return how === 'queue' && agentId === undefined && !reportsLive ? ROOT_ID : undefined
  }

  private take(toolName: string, meta: unknown): { agentId?: string; how: 'id' | 'queue' | 'none' } {
    try {
      const id = toolUseIdFromMeta(meta)
      const queue = this.queues.get(toolName) ?? []
      if (id && this.byToolUse.has(id)) {
        const agentId = this.byToolUse.get(id)
        this.byToolUse.delete(id)
        const i = queue.findIndex((e) => e.toolUseId === id)
        if (i >= 0) queue.splice(i, 1)
        return { agentId, how: 'id' }
      }
      const next = queue.shift()
      if (!next) return { how: 'none' }
      if (next.toolUseId) this.byToolUse.delete(next.toolUseId)
      return { agentId: next.agentId, how: 'queue' }
    } catch {
      return { how: 'none' }
    }
  }
}

/**
 * Pull a tool_use id out of MCP request _meta. The bundled CLI 2.1.312 sets "claudecode/toolUseId" on tools/call (read
 * from the binary's text); that it reaches an in-process SDK server is unverified at runtime.
 */
export function toolUseIdFromMeta(meta: unknown): string | undefined {
  if (!meta || typeof meta !== 'object') return undefined
  const m = meta as Record<string, unknown>
  for (const key of ['claudecode/toolUseId', 'toolUseId', 'tool_use_id']) {
    const v = m[key]
    if (typeof v === 'string' && v) return v
  }
  return undefined
}

/** The in-process harness server inside built options (mcpServers.orgai). */
function harnessServerOf(options: Options): McpSdkServerConfigWithInstance | undefined {
  const s = options.mcpServers?.[ORGAI_MCP]
  return s && s.type === 'sdk' ? (s as McpSdkServerConfigWithInstance) : undefined
}

/** The harness's tools as an in-process MCP server; the model sees them as mcp__orgai__<name>. */
export function buildHarnessServer(
  tools: HarnessTool[],
  callers: HarnessCallerTracker,
  reportsLive: () => boolean,
  instructions?: string,
  /** The role id recorded for a report's agent id (delegate_agent passes it as parentRoleId so RunManager checks spawnable). */
  roleOf?: (agentId: string) => string | undefined,
  /** An agent's working folder (its worktree when isolated, else the project folder); read_document and edit_document resolve relative paths against it. */
  cwdOf?: (agentId: string) => string | undefined
): McpSdkServerConfigWithInstance {
  // In-process tool calls are "effectively unbounded by default" (0.3.312 sdk.d.ts createSdkMcpServer: options.timeout,
  // else MCP_TOOL_TIMEOUT), so a long delegate_agent (a whole bridged report) is not cut; no timeout is set here.
  return createSdkMcpServer({
    name: ORGAI_MCP,
    version: '1.0.0',
    ...(instructions ? { instructions } : {}),
    tools: tools.map((t) =>
      tool(t.name, t.description, t.inputSchema.shape, async (args, extra) => {
        const meta = (extra as { _meta?: unknown } | undefined)?._meta
        // knowledge_recall dedupes per agent, so a guessed caller must read as unknown (no agentId), never as the root.
        // read_document and edit_document gate on the caller's role, so they too must never see a guessed caller as the root.
        // produce_output with a template reads an existing file the way read_document does, so it is resolved the same way;
        // without a template it is resolved as before.
        const doc = t.name === READ_DOCUMENT_TOOL || t.name === EDIT_DOCUMENT_TOOL || (t.name === OUTPUT_TOOLS.produce && hasTemplateArg(args))
        const specialistDelegate = t.name === BRIDGE_HARNESS_TOOLS.delegate && isSpecialistBrief(args)
        const known = t.name === KNOWLEDGE_RECALL_TOOL || t.name === SPECIALIST_TOOL || t.name === 'project_map' || specialistDelegate || doc
        const agentId = known ? callers.resolveKnown(ORGAI_TOOL_PREFIX + t.name, meta, reportsLive()) : callers.resolve(ORGAI_TOOL_PREFIX + t.name, meta)
        if (specialistDelegate && agentId !== ROOT_ID) {
          return { content: [{ type: 'text' as const, text: 'REFUSED: only the identified run lead can launch specialists.' }] }
        }
        // delegate_agent, read_document and edit_document: the calling report's role too (missing = the root role, which is right for the root).
        const wantsRole = t.name === BRIDGE_HARNESS_TOOLS.delegate || doc
        const roleId = wantsRole && agentId && agentId !== ROOT_ID ? roleOf?.(agentId) : undefined
        // read_document and edit_document only: the caller's working folder, used to resolve a relative path (never a root).
        const cwd = doc && agentId ? cwdOf?.(agentId) : undefined
        // An unknown caller on a role-gated tool is an explicit {} (never a guess); the handler then applies the root role,
        // which is safe only because the PreToolUse hook has already denied every report that lacks Read (read_document)
        // or both Edit and Write (edit_document).
        const caller = agentId ? { agentId, ...(roleId ? { roleId } : {}), ...(cwd ? { cwd } : {}) } : known ? {} : undefined
        return { content: [{ type: 'text' as const, text: await t.call(args, caller) }] }
      })
    )
  })
}

function isSpecialistBrief(args: unknown): boolean {
  const brief = (args as { brief?: unknown } | null | undefined)?.brief
  return typeof brief === 'string' && SPECIALIST_MARKER.test(brief)
}

/** True when a tool's arguments carry a non-empty string `template` (read as unknown input). */
function hasTemplateArg(args: unknown): boolean {
  const t = (args as { template?: unknown } | null | undefined)?.template
  return typeof t === 'string' && t.length > 0
}

/** The deny text for produce_output with a template from a role whose tools do not include Read. */
export const PRODUCE_TEMPLATE_NO_READ_DENIAL = 'Your role has no Read tool, so produce_output cannot read a template for you. Call it without template.'

/** The deny text for read_document from a role whose tools do not include Read. */
export const READ_DOCUMENT_NO_READ_DENIAL = 'Your role has no Read tool, so read_document is not available to you.'

/** The deny text for edit_document from a role whose tools include neither Edit nor Write. */
export const EDIT_DOCUMENT_NO_WRITE_DENIAL = 'Your role has no Edit or Write tool, so edit_document is not available to you.'

/** Appended to the deny text an agent gets for an edit under a reference folder (referenceFolderMessage stays as is). */
export const REFERENCE_COPY_HINT = '; write a copy in the working folder instead'

function permissionKey(toolName: string, input: unknown): string {
  try {
    return `${toolName}\u0000${JSON.stringify(input ?? {})}`
  } catch {
    return toolName
  }
}

export class ClaudeSession implements RuntimeSession {
  private toolGateway?: Promise<ClaudeToolGateway>
  readonly finished: Promise<void>
  private input = this.newInput()
  private guardedSends = new Map<SDKUserMessage, { dispatch: () => void; reject: (error: unknown) => void }>()
  private submittedGuardedSends = new WeakSet<SDKUserMessage>()
  private abort = new AbortController()
  private q!: Query
  private agents = new Map<string, AgentInstance>()
  /** tool_use id -> agent that issued it */
  private toolUseIssuer = new Map<string, string>()
  /** Agent tool_use id -> spawned task/agent id */
  private taskByToolUse = new Map<string, string>()
  /** Subagent id -> the report its SubagentHandback delivered in its current activation (consumed at SubagentStop). */
  private handbacks = new Map<string, string>()
  /** Agents task_started has already reported to the delegation gate (noteSpawn); a later task_started for one is a resume. */
  private gateKnown = new Set<string>()
  /** tool name -> last agent seen requesting it (permission attribution fallback) */
  private lastToolAgent = new Map<string, string>()
  /**
   * tool name + input -> agents that issued exactly that call and have not been through
   * canUseTool yet. PreToolUse fires before the permission check and carries agent_id;
   * canUseTool carries neither an agent nor a tool_use id, so the call is matched by content.
   */
  private pendingPermissionIssuers = new Map<string, string[]>()
  private harnessCallers = new HarnessCallerTracker()
  /**
   * Every slug a role of this run has had -> its role id (start-time roles, then each org change's), so a running agent
   * of a role an org change renamed or removed still resolves a name (roleOfSlug). Never used to allow a spawn.
   */
  private slugIds = new Map<string, string>()
  /**
   * RuntimeSession.liveRoster: configChanged handles ConfigChange.roles (definitions rebuilt at the idle restart, spawn
   * gate on the live roster, removed and not-yet-defined roles refused at once). Team work runs only.
   */
  readonly liveRoster: boolean
  /** The root role's id (fixed: an org change never moves the root). The live object is read from ctx.roles (root). */
  private rootId: string
  /** The root role as the session started, for the rare case ctx.roles has lost it (never by an org change). */
  private rootAtStart: Role
  /** A live model switch (switchModel): the root's model and tier now; the chart's other fields stay live. */
  private switchedRoot?: { model: string; tier?: ModelTier }
  /**
   * A live effort change (setEffort, F5 A2): the root's effort now, set once the rebuilt query is committed. The `root`
   * getter carries it, so that query and every later buildOptions (restart, resume, a failed start's retry) pass it as
   * Options.effort and build the agent definitions against it.
   */
  private liveEffort?: Effort
  /**
   * The root effort the running query was built with (its Options.effort, and the `session` its agent definitions were
   * built against; buildOptions -> rosterQueryStarted). Undefined = no query built yet (staffSpawn then reads the root).
   * Between setEffort's commit and the rebuilt query's start the old query still runs with its own definitions.
   */
  private queryBuilt?: { effort: Effort | undefined }
  /**
   * Folders a Claude permission card's session or project allow sent to the CLI as an addDirectories update
   * (allowWithScope). The CLI holds them only in the running query's session state, which a resumed query is not known
   * to keep (unverified), so every later build adds them to Options.additionalDirectories again (carriedCardDirs: still
   * grantable, never a revoked one, never on a trust-restricted run). Session state only: a continuation starts without
   * them. Oldest first, at most CARD_DIRS_MAX (a folder granted again moves to the end).
   */
  private cardDirs: string[] = []
  /**
   * A live effort change (setEffort) committed its rebuilt query and that query has not had its init yet: it starts its
   * first turn with the next message. Set at the commit, cleared at the next init. While set and no init is seen,
   * setPermissionMode takes a narrowing into the waiting query and refuses everything else, like switchModel and a second
   * setEffort, with EFFORT_WAITS_FOR_NEXT_MESSAGE (review M-1).
   */
  private effortRebuildWaiting = false
  /**
   * Required-delegation obligations as the run started (role id -> required report ids). An org change never moves them
   * (RunManager defers what would break one; a new or changed role's requiredReports count from the next run).
   */
  private startObligations: Record<string, string[]>
  /** The roles' id / reportsTo as the session started: the automatic subagent depth stays as the run started. */
  private limitRoles: Pick<Role, 'id' | 'reportsTo'>[]
  /**
   * Org changes in the same run: role id -> configGen of the change that added or changed it (set by rosterApplied in
   * the tick RunManager moves ctx.roles, and again by configChanged). Such a role's agent
   * definition in the running query is missing or stale, so the spawn gate refuses it until a query built at or after
   * that generation starts (startRestartedQuery). Cleared for removed roles (the live roster refuses them anyway).
   */
  private rosterStale = new Map<string, { gen: number; added: boolean }>()
  /**
   * Built options -> the configGen read before the build began (an org change at or below it is in its definitions)
   * and the root slug it was built for, and its root effort (Options.effort and the definitions' `session`).
   */
  private optionRoster = new WeakMap<Options, { gen: number; rootSlug: string; effort: Effort | undefined }>()
  /**
   * The running query's Options.additionalDirectories (pathKey spellings), set when it starts: the CLI already treats
   * these as working folders, so liveFolderAllow frees only allowed folders added after (a restart takes them in).
   * It only ever narrows liveFolderAllow; it never frees anything. A folder the user removes mid-run stays a CLI
   * working folder until the query restarts: the PreToolUse hook asks for file tools under it (revokedFolderAsk), but
   * shell commands there are the CLI's own decision.
   */
  private queryDirs = new Set<string>()
  /** The running query's root slug as built (its whitelist is queryGrants under it): the root's lost tools are refused until a restart. */
  private queryRootSlug?: string
  /** The root's whitelist under the live roster, as of the latest org change that changed the root (rootLostToolDenial). */
  private rootToolsLive?: Set<string>
  private isSetup: boolean
  /** Writing reports get their own git worktree. Only for work runs inside a git repository. */
  private isolation: boolean
  /** Whether the running query was given settingSources ['project'] (set by buildOptions; undefined before the first build). */
  private cliSettingsLoaded: boolean | undefined
  /** Agent tool_use ids that were given isolation:"worktree" -> the spawning agent's id (ROOT_ID for the orchestrator). */
  private isolatedSpawns = new Map<string, string>()
  /** Commits and merges isolated reports' branches; tells the orchestrator through notifyOrchestrator. */
  private integrator: WorktreeIntegrator
  private sessionLogged = false
  /** The CLI is compacting the orchestrator's conversation (between status 'compacting' and its end). */
  private rootCompacting = false
  /** Compactions of the orchestrator's conversation in this session (compact_boundary). */
  private compactions = 0
  /** Root compactions started (status 'compacting'); the state block is re-attached once per value. */
  private compactSeq = 0
  private reattachedSeq = 0
  /** The orchestrator's context window as the CLI measures it (getContextUsage), read once at the first compaction. */
  private contextWindow?: Promise<number | undefined>
  /** The in-process harness MCP server; kept so setMcpServers can send it again. */
  private harnessServer?: McpSdkServerConfigWithInstance
  /** Secret values (MCP env/headers, connection tokens) redacted from logged lines. Never emitted. */
  private secrets = new Set<string>()
  private stderrRedactor = new StreamingSecretRedactor('***')
  /** Generates report handles (implementer-1, implementer-2) for spawns that did not name themselves. */
  private handles = new HandleNamer()
  /** Agent tool_use id -> the handle the report was spawned with; stored on the agent at task_started. */
  private spawnHandles = new Map<string, string>()
  /** Specialist handles are unique even when a native Agent call supplies its own name. */
  private specialistHandles = new Set<string>()
  /** Native spawns this session let through and how many the hook rewrote, by reason (countSpawn). */
  private spawnStats = { spawns: 0, rewritten: 0, reasons: new Map<SpawnRewriteReason, number>(), summarized: false }
  /** Agent id -> distinct SDK message id (or root result adjustment) -> observed usage. */
  private usageByMessage = new Map<string, Map<string, ClaudeTokenSample>>()
  /** Usage can arrive before task_started, or from a worker that never declares its task id. */
  private pendingWorkerUsage = new Map<string, Map<string, ClaudeTokenSample>>()
  /** A tagged assistant frame can identify its parent tool's worker before task_started does. */
  private workerUsageOwners = new Map<string, string>()
  /** Root response ids since the last result. Sealed root samples ignore replay after reconciliation. */
  private rootUsageMessages = new Set<string>()
  private usageResults = new Set<string>()
  /** Anthropic message_delta has no message id. Join it to message_start within the same stream lane. */
  private usageStreams = new Map<string, { messageId: string; model: string; mix: TokenMix }>()
  /** Per-model USD rates from the latest result message; applied to new tokens until the next result. */
  private costRates: CostRates | null = null
  private lastPricedTotal = -1
  private lastUnattributedCost = { usd: 0, partial: false }
  /** Streamed text per agent, throttled into agent.partial events. */
  private partial = new PartialText((agentId, text) => this.emit({ type: 'agent.partial', runId: this.ctx.run.id, agentId, text }))
  private seenBlocks = new Set<string>()
  private seenToolUses = new Set<string>()
  /** `agentId:messageId` pairs already counted as a turn. */
  private turnIds = new Set<string>()
  /** Resumed sessions only: tool results already shown, in case the SDK replays history. */
  private seenToolResults = new Set<string>()
  /** Resumed sessions only: subtracted from the SDK's cumulative cost; null until the first result. */
  private resumeCostBase: number | null = null
  // ---------- subscription usage ----------
  private authMode: AuthMode
  /** The automatic plan guard's one "now active" log line was written (planGuardArmed). */
  private planGuardAutoLogged = false
  private usage: UsageStatus | null = null
  private usageTimer: ReturnType<typeof setInterval> | null = null
  private usageUnavailableLogged = false
  /** This run's share of the five-hour window, for project.maxWindowShare. */
  private share: ShareTracker | null = null
  private capTripped = false
  /** Why the window cap stopped the run; sent to the orchestrator with the user's next message. */
  private pendingCapNote: string | null = null
  /** Set once the provider rejected a request on a usage limit. */
  private limited = false
  /** The `error` of the root's newest assistant message in this turn (provider recovery's classifier reads it). */
  private lastRootAssistantError: string | undefined
  private ending = false
  /** The CLI refused the credentials; the run ends 'error' with a readable message. */
  private authFailed = false
  /** The last `provider.retry` attempt emitted, while the CLI is retrying a failed API call (0 = not retrying). */
  private providerRetryAttempt = 0
  /** Unattended execution: re-engages the orchestrator when a turn ends with plan steps left. */
  private continuation: ContinuationDriver
  /** Root turn ends so far (every result, failures and auth failures included): RootTurnEnd.turnGen. */
  private rootTurnGen = 0
  /** A root turn is running (a message was pushed, or the query emitted init, and no result since). */
  private turnInFlight = false
  /** Invalidates assignment preflights even when a user message clears the interrupt hold. */
  private assignmentInterruptGeneration = 0
  /** interrupt() was called during a root turn; the next root result is that turn's (interrupted) end. */
  private interruptPending = false
  /**
   * A report finished and the SDK has not started the root turn that reads it: when (ms) the grace window started.
   * Cleared by the next root init; restarted when a root turn ends with it still set (REPORT_HANDBACK_GRACE_MS).
   */
  private handBackSince?: number
  /** The generation of the turn end held back in turnEndDeferred. */
  private deferredTurnGen = 0
  /** The run-scoped orgai skills plugin of the current query (work runs with granted skills). */
  private skillPlugin?: SkillPlugin
  /**
   * Every skill plugin this session built. A config change may rebuild the plugin for a restart: the replaced one is
   * removed once a query using another has sent its init (retirePlugins), and all of them at stop and teardown.
   */
  private plugins = new Set<SkillPlugin>()
  /** A plugin maybeRestartForMcp built and has not handed to a next query or dropped yet. */
  private pluginInFlight?: SkillPlugin
  /** Approved config changes waiting for a restart (pendingMcp holds the servers whose tools are announced). */
  private pendingConfig: RestartConfig & { due: boolean } = { due: false, regranted: [], removed: [], skills: false }
  /** Counts configChanged and rosterApplied calls, so a restart built before a later change leaves that change pending. */
  private configGen = 0
  /** Server name -> mcpDefinitionKey as this session last saw it: a new or changed definition counts as installed this run. */
  private knownDefs = new Map<string, string>()
  /** The whitelists of the running query, and of the live config as of the latest config change. */
  private queryGrants?: GrantSnapshot
  private liveGrants?: GrantSnapshot
  /** Built options -> their whitelists, read when that query starts. */
  private optionGrants = new WeakMap<Options, GrantSnapshot>()
  /** Tool calls the root made this session (built-in, harness or spawn); a pure direct-answer turn 1 has none. */
  private rootToolCalls = 0
  /** Skill tool_use ids the gate allowed, until PostToolUse confirms the call ran (then skill.used is emitted). */
  private gatedSkillCalls = new Map<string, { agentId: string; skill: RunSkill }>()
  /**
   * Auto mode denials (deniedCalls.ts): tool_use id -> the call as PreToolUse saw it after every deny gate passed (newest
   * DENIED_CALL_SIGHTINGS kept). The SDK's permission_denied message names the reason type but not the input; this
   * supplies the input, the agent and its cwd for the card's rule.
   */
  private deniedSightings = new Map<string, DeniedSighting>()
  /** Which auto mode rule sets and exact calls were asked, answered or are open in this run, and how many cards were raised. */
  private deniedLedger = new DeniedCallLedger()
  /** Report agent id -> answers to its auto mode cards, delivered as PreToolUse additionalContext on its next call. */
  private deniedAnswers = new Map<string, string[]>()
  /**
   * Allow-once answers to auto mode cards (deniedCalls.ts OnceAllowances): at most one per agent, consumed by the
   * identical call at PreToolUse after every deny gate, expired after five minutes, cleared on stop, interrupt, a usage
   * limit and a model switch. Never carried to another session.
   */
  private onceAllowances = new OnceAllowances()
  /**
   * tool_use id -> the cwd PreToolUse saw for the call (newest DENIED_CALL_SIGHTINGS kept), for canUseTool's
   * self-control backstop; dropped at PostToolUse / PostToolUseFailure.
   */
  private hookCwds = new Map<string, string>()
  /**
   * The run's orgai read allowance (selfControlGate.ts cliReadsAllowedForRun): computed at each query start
   * (buildOptions: session start, resume, restart), so the gate and the agents' prompts always agree. False until then.
   */
  private cliReads = false
  /** The harness tools of this run, bound once (prepare()); a restart re-serves the same tools. */
  private harnessTools: HarnessTool[] = []
  /** Harness tool name -> audience, for the PreToolUse MCP gate. */
  private harnessAudiences = new Map<string, HarnessToolAudience>()
  /** The SDK session id from init; a restart resumes it. */
  private sessionId?: string
  /** Interrupted by the user (until their next message). An MCP restart never fires while held. */
  private held = false
  /** MCP servers attached with setMcpServers whose tools reach the agents only after a restart: name -> tool names. */
  private pendingMcp = new Map<string, string[]>()
  private restarting = false
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  private restartCloseTimer: ReturnType<typeof setTimeout> | null = null
  /** Options of the query that replaces the current one once it has ended (an MCP restart). */
  private nextQuery?: NextQuery
  /** Queries re-created for MCP restarts so far. */
  private restarts = 0
  /** The latest restart's servers and their tool names (a retried restart announces them again). */
  private lastRestart: Omit<NextQuery, 'options' | 'dropped' | 'droppedSkills'> = { servers: [], tools: new Map() }
  /** The latest restart (or its fallback) came from a config change: the pause wording names that. */
  private restartForConfig = false
  /**
   * The latest restart carried only the user's own change in OrgAI (hostConfigChanged), nothing this run asked for: if
   * it cannot start, the run waits for the user rather than auto-resuming into a turn nobody asked for (endPausedAfterRestart).
   */
  private restartHostOnly = false
  /** Restarted queries that failed before their init since the last one that started (reset at init). */
  private restartFailures = 0
  /**
   * Restarted queries that died before their init. Marked before recoverRestart awaits the next build, while `this.q`
   * still points at the dead one: an attach notice for it that resolves late (announceAttached waits on its
   * mcpServerStatus) must not land after dropFailedRestartNotes ran, or the retry / fallback adds a second notice.
   */
  private deadQueries = new WeakSet<Query>()
  /** Servers left out of every later query after a restart with them could not start. */
  private droppedMcp = new Set<string>()
  /** The latest successful turn end was held back from the continuation driver because an MCP restart was due. */
  private turnEndDeferred = false
  /** Every server attached mid-run through addMcpServer (agent installs): server-level rules never approve them. */
  private attachedMcp = new Set<string>()
  /**
   * Allow rules granted from a card for the rest of this session (session and project scope). Non-shell ones also go to
   * the CLI as updatedPermissions (shell rules never do, review H1), but the PreToolUse hook matches them itself (ruleMatch.ts), so a per-segment shell grant or
   * a server-level `mcp__<server>` grant holds whatever the CLI's own matcher does, and survives a restarted query.
   */
  private sessionRules = new Set<string>()
  /**
   * tool_use id (and permissionKey + agent as the fallback) -> the reference folder touch the PreToolUse hook found for
   * a shell call it asked about (null folder: the list could not be read), so canUseTool's card names the folder even
   * when the hook's cwd differs from the fallback cwd canUseTool has. Taken by canUseTool, dropped at PostToolUse
   * (review L6: identical calls from different agents never take each other's finding). At most 100 entries.
   */
  private referenceTouches = new Map<string, { folder: string | null; alt?: string; id?: string }>()
  /** permissionKey -> edit calls the PreToolUse hook refused under a reference folder (their refusal row is written). */
  private refusedEdits = new Map<string, number>()
  /** Open non-subagent tasks (task_started with another task_type) until their notification: restart blockers. */
  private backgroundTasks = new Set<string>()
  /**
   * The root's foreground shell calls (Bash / PowerShell tool_use ids, not run_in_background) from their assistant
   * block until their tool_result, with where a backgroundTasks(id) request for each stands: undefined (not asked),
   * 'asking', 'wanted' (answered false while still in flight: not a registered task yet, asked again at its
   * task_started), 'done' or 'failed' (rejected: not asked again for this call). See backgroundRootShells.
   */
  private rootShellCalls = new Map<string, 'asking' | 'wanted' | 'done' | 'failed' | undefined>()
  /** A root shell call's tool_use id -> its task id (its task_started), until that task ends. */
  private rootShellTasks = new Map<string, string>()
  /** Root shell calls (tool_use ids) the harness moved to the background, until their task ends or an interrupt stops them. */
  private harnessBackgroundedShells = new Set<string>()
  /**
   * Harness messages pushed to the input, by kind. When an interrupt holds the run across a restart, unread plan nudges
   * are dropped and other unread harness notices wait for the user's next message (dropHeldHarnessMessages).
   */
  private harnessMessages = new WeakMap<SDKUserMessage, { nudge: boolean; text: string; restart?: boolean }>()
  /** Attach notices that arrived while the run was held: prepended to the user's next message. */
  private heldNotices: string[] = []
  /**
   * Notices about a change the user made in OrgAI (hostConfigChanged) that arrived while the orchestrator was idle: they
   * never start a turn of their own and come with the next message to the orchestrator (the user's, or a harness one).
   */
  private hostNotices: string[] = []
  /**
   * Notices of the restart being started that wait in heldNotices / hostNotices (or rode on a message) until the restarted
   * query's init; a query that dies before it drops them (dropFailedRestartNotes), and the retry sends its own.
   */
  private restartNotes = new Set<string>()
  /** Messages that carry waiting notices ahead of their own text: which notices, and how to compose them without some. */
  private noteCarriers = new WeakMap<SDKUserMessage, { notes: string[]; rebuild: (notes: string[]) => SDKUserMessage['message']['content'] }>()
  /** Where the changes waiting for the next restart came from (RestartConfig.host / tool); reset when a restart takes them. */
  private restartOrigin = { host: false, tool: false }
  /** Root turn ends in a row with a restart due but blocked (RESTART_WAIT_WARN_TURNS). */
  private restartWaits = 0
  /** Bridged reports delegate_agent started in the background and still working (not in `agents`): agent id -> report. */
  private bridgedLive = new Map<string, BackgroundReport>()
  /** Epoch ms the newest background bridged report ended; bookkeeping for the continuation wait. */
  private lastBridgedEndedAt?: number
  /** The session ended paused (a restarted query could not start); emitEnd is skipped. */
  private pausedEnd = false
  /** The current query has emitted its init message. */
  private queryInitSeen = false
  /** The current query was built with allowDangerouslySkipPermissions (fixed for its life; a live switch cannot add it). */
  private queryBypass = false
  /**
   * The mode the current query was built with (Options.permissionMode, fixed for its life). Always one of the modes a
   * report may start under: whether a Task report spawned after Query.setPermissionMode inherits the new session mode or
   * the build-time one is not documented (review M1a).
   */
  private queryMode?: PermissionMode
  /** The mode the root session last applied live (setPermissionMode); undefined = the start-time mode from ctx.project. */
  private liveMode?: PermissionMode
  /** The mode a live switch is applying right now (set across Query.setPermissionMode's await): old and new both count. */
  private pendingMode?: PermissionMode
  /** An MCP restart check found a live mode change in flight and stood down; the change schedules it again. */
  private restartHeldByMode = false
  /** A card granted a setMode acceptEdits for this session (the CLI's session mode moved with it). */
  private acceptEditsGranted = false
  /** How many setMode acceptEdits grants reached the CLI (a live switch re-issues its mode when one lands during its await). */
  private acceptEditsGrants = 0
  /** Report agent id -> every permission mode that may have been in force when it started (a live switch compares these). */
  private reportModes = new Map<string, PermissionMode[]>()
  /**
   * Agent tool_use id -> the modes in force when the hook approved the spawn (its caller's included), until task_started
   * moves them onto the report or the call comes back as an error. Approved spawns not started yet are counted too.
   * `caller` is the agent whose Agent call it is. A spawn cut before task_started without an error result (review L4)
   * goes at a query restart (dropSpawnsAtRestart) or after an interrupt (sweepCutSpawns).
   */
  private spawnModes = new Map<string, {
    modes: PermissionMode[]
    caller: string
    roleId?: string
    brief?: string
    release?: (agentId?: string) => void
    specialist?: SpecialistReservation
  }>()
  /** Specialists reserved by hooks that are still waiting for assignment approval. */
  private preparingSpecialists = new Map<string, () => void>()
  /** Approved, unstarted spawns that existed when interrupt() was called: swept once their caller's turn is over. */
  private spawnsCutByInterrupt = new Set<string>()
  /**
   * Every message the current query may have read before its init (review N2): what was queued when it started plus
   * everything pushed since. A restarted query that dies before init may have read some of them; recoverRestart
   * re-pushes them into the fresh stream. Cleared at init, so nothing is delivered twice.
   */
  private preInit: SDKUserMessage[] = []
  /** Cost of this run reported by earlier queries of the session (restarts), and the SDK total last seen. */
  private priorQueriesCost = 0
  private lastRunCost = 0
  private lastSdkTotal = 0
  private prevQuerySdkTotal = 0
  /**
   * Run staffing (orchestration-efficiency 4.3): binds each native spawn to a plan step and resolves its tier and effort
   * (spawn hook), records the row at task_started, forgets a refused spawn, notes ended reports. Lives on the session,
   * so it survives query restarts; a resume in a new process starts with an empty book.
   */
  private staffingBook: StaffingBook
  /** Agent tool_use id -> the line the spawn's caller reads in its tool result when staffing moved off what was asked. */
  private staffingNotes = new Map<string, string>()
  /** Agent tool_use id -> what the spawn runs on (written values, else the definition's), for its row at task_started. */
  private staffingRan = new Map<string, StaffingRan>()
  /** Agent tool_use id -> what the spawn's PostToolUse needs for the waiting note: role, bound plan step, caller. */
  private spawnMeta = new Map<string, { roleId: string; stepId?: string; byRoot: boolean }>()
  /**
   * Context pack (split-execution 3.2): Agent tool_use id -> the files named on the brief's last line, read at
   * PreToolUse, until the report's SubagentStart delivers the block (`delivered`) and the call's PostToolUse tells the
   * lead what was inlined. `done` settles true once delivered, false when the spawn was refused.
   */
  private spawnPacks = new Map<string, { agentType: string; pack: ContextPack; block: string; delivered: boolean; done: Promise<boolean>; settle: (ok: boolean) => void }>()
  /** task_started's link, agent id -> its Agent tool_use id (the reverse of taskByToolUse). */
  private toolUseByTask = new Map<string, string>()
  /** SubagentStart hooks waiting for their agent's task_started (stream messages and hooks arrive unordered). */
  private taskStartWaiters = new Map<string, Array<(toolUseId: string) => void>>()
  /**
   * Background reports (split-execution 3.3): agent id -> Agent tool_use id, from the call's async_launched result until
   * their task_notification (matched by that tool_use_id) or until the harness stops them (interrupt, session end).
   */
  private backgroundReports = new Map<string, string>()
  /**
   * Background reports the harness settled itself (interrupt, session end): every tool call they make is denied, and a
   * later stop, hand-back or notification changes nothing, until a SendMessage resume (task_started) makes one live.
   */
  private stoppedBackground = new Set<string>()
  /**
   * Background reports the harness stopped before their first task_started was handled: agent id -> the activity they
   * were settled with. Their late task_started records them settled, never as a live report.
   */
  private stoppedBeforeStart = new Map<string, string>()
  /**
   * Leads that end a turn with work still running (core-runtime.md, 2026-12-12). Reports whose activation ended (their
   * SubagentStop, or the notification that finished them) and that have shown no sign of a new one since (task_started's
   * resume, a hook carrying their agent_id). A stream message is no such sign: stream messages reach the session after
   * hooks, so an assistant message of the activation that just ended can arrive after its SubagentStop.
   */
  private stoppedReports = new Set<string>()
  /** Background tasks (shell, monitor, MCP, workflow) a report launched: task id -> that report (task_started parent_task_id), until the task ends. */
  private ownedTasks = new Map<string, string>()
  /**
   * The CLI's level set of live background tasks that a report launched (system background_tasks_changed, REPLACE
   * semantics, sdk.d.ts; not seen live): task id -> the launching report, and whether the task is a subagent. Reset when
   * the CLI process restarts. A task's end edge (task_updated, task_notification) takes it out as well.
   */
  private levelTasks = new Map<string, { owner: string; agent: boolean }>()
  /**
   * Stopped reports the CLI may be about to resume (work of theirs ended, or a SendMessage was sent to them): busy until
   * they resume or BACKGROUND_HANDBACK_WAIT_MS passes, then rechecked. Timers are unref'd and cleared on resume, interrupt
   * and session end.
   */
  private resumeWaits = new Map<string, { why: 'handback' | 'message'; timer: ReturnType<typeof setTimeout> }>()
  /** Harness notes for one report (IntegratorHost.tellAgent): ride on its next tool call as additional context. */
  private agentNotes = new Map<string, string[]>()
  /**
   * Context pack on Claude:each agent's complete text Reads (contextPack.ts ReadTextStore, bounded per agent), the
   * only source of a pack; dropped when the agent ends.
   */
  private readTexts = new ReadTextStore()
  /**
   * agent id -> the tool_use ids a task_notification may end it under besides its row's spawnToolUseId: its Agent call
   * and each resume's (the resume's task_started and the SendMessage calls addressed to it).
   */
  private reportEndIds = new Map<string, Set<string>>()
  /** A background report ended while the orchestrator was idle; cleared by the turn the CLI resumes it with. */
  private backgroundHandBackSince?: number
  /** The one-report-and-waiting note was given (waitingNote.ts, at most once per run). */
  private waitingNoteShown = false

  constructor(private ctx: RuntimeContext) {
    const root = ctx.roles.find((r) => r.reportsTo === null) ?? ctx.roles[0]
    if (!root) throw new Error('Project has no roles')
    this.rootId = root.id
    this.rootAtStart = root
    for (const r of ctx.roles) this.slugIds.set(r.slug, r.id)
    this.startObligations = obligationsFor(ctx.roles, ctx.run.overrides?.strictDelegation === true)
    this.limitRoles = ctx.roles.map((r) => ({ id: r.id, reportsTo: r.reportsTo }))
    this.staffingBook = new StaffingBook({
      // Live: RunManager may replace ctx.project; only `staffing` is read.
      project: {
        get staffing() {
          return ctx.project.staffing
        }
      },
      // Live: switchModel replaces this.root.
      rootTier: () => this.liveRootTier(),
      tierModels: () => claudeStaffingTierModels(ctx),
      adapterEfforts: effortOptionsFor('claude'),
      plan: () => ctx.getPlan(),
      goal: () => staffingGoalOf(ctx.project, ctx.staffingGoal),
      // The project profile's default pick for an unrequested spawn (spec 4.5); none on a fixed project.
      ...staffingProfileDep(ctx)
    })
    this.isSetup = isSetupLikeRun(ctx.run.kind)
    // Approved spawns that have no agent yet, read live by the bridge's cap checks (RuntimeContext.spawnCapPending).
    ctx.spawnCapPending?.(() => [...this.spawnModes.values()].map((e) => e.roleId))
    // Org changes in the same run (configChanged with `roles`): team work runs only; a bridged child is one report.
    this.liveRoster = ctx.run.kind === 'work' && !this.isSetup && !ctx.bridgedChild && !ctx.run.quick && ctx.run.team !== 'single'
    this.isolation =!this.isSetup && isolateWritersOn(ctx.project) && isGitRepo(ctx.project.path)
    // A proxy connection (LiteLLM) has no subscription plan windows: treat it like an API key.
    this.authMode = usesProxy(ctx) || ctx.project.provider.auth.kind === 'apiKey' ? 'apiKey' : 'unknown'
    this.integrator = new WorktreeIntegrator(ctx, {
      agent: (id) => this.agents.get(id),
      verifiedFailure: (id, failed) => this.staffingBook.verifiedFailure(id, failed),
      setWorktree: (id, info) => {
        const a = this.agents.get(id)
        if (!a) return
        a.worktree = info
        this.upsert(a)
      },
      notify: (text) => this.notifyOrchestrator(text),
      busyWith: (id) => this.busyWith(id),
      tellAgent: (id, text) => this.tellAgent(id, text)
    })
    // Background bridged reports (delegate_agent background: true) are not subagents of this session but still count.
    const live = (): number => this.liveReportCount()
    // The plan tools count free agent slots from ctx.liveReports; only this adapter knows its live threads.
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
      liveReports: live,
      // Interactive work runs only: a headless exec run has nobody to read a turn-1 text-only reply ("I'll look at the
      // tests"), so it keeps the set-plan nudge rather than settling as completed-unplanned.
      directAnswerTurn: () => this.directAnswerTurn(this.continuation.turnGen),
      slots: () => agentSlots(ctx, live()),
      ownRoles: () => rootRoleNames(ctx.roles),
      lastReportEndedAt: () => {
        let last = this.lastBridgedEndedAt
        for (const a of this.agents.values()) if (a.id !== ROOT_ID && a.endedAt !== undefined && (last === undefined || a.endedAt > last)) last = a.endedAt
        return last
      },
      pendingInteractions: () => ctx.pendingInteractions(),
      sessionLoop: ctx.sessionLoop,
      rateLimited: () => this.limited,
      // A window-cap stop waits for the user like an interrupt does.
      stopping: () => this.ending || this.capTripped || this.abort.signal.aborted,
      // A root whose turn failed ('error') is not in a turn (provider recovery waits for exactly that state); a turn the
      // CLI started by itself (a report hand-back) is, from its init on, even while the root row still shows 'error'
      // (turnInFlight, review follow-up 3).
      orchestratorBusy: () => this.rootBusy(),
      nudge: (text, activity, summary) => {
        // A provider recovery try starts a turn from a failed root ('error'): it shows as thinking like any nudge.
        const root = this.agents.get(ROOT_ID)
        if (root?.state === 'error') root.state = 'idle'
        this.notifyOrchestrator(text, activity, { summary, nudge: true })
        this.emit({ type: 'run.status', runId: this.ctx.run.id, status: 'running' })
      },
      log: (level, message) => this.log(level, message),
      tellUser: (text) => this.transcript(ROOT_ID, { kind: 'system', text }, { source: 'harness' }),
      onSettled: () => this.noteActivity('continuation'),
      ...(ctx.providerRecoveryDelaysMs ? { recoveryDelaysMs: ctx.providerRecoveryDelaysMs } : {}),
      recoveryDropped: () => {
        const root = this.agents.get(ROOT_ID)
        if (root && root.state === 'error' && root.activity === PROVIDER_RECOVERY_ACTIVITY) {
          root.activity = PROVIDER_FAILED_ACTIVITY
          this.upsert(root)
        }
      }
    })
    this.finished = this.run()
    if (this.liveRoster && ctx.dispatchSpecialist) {
      ctx.specialistRootModel = () => this.liveRootModel()
      ctx.specialistPlanGuard = () => this.planGuardSteers()
      ctx.sessionLoop?.connect?.((launch) => this.launchSpecialist(launch), ctx.guideSpecialist)
    }
  }

  // ---------- public API ----------

  async send(text: string, images?: ImageAttachment[], beforeDispatch?: () => void, delivery?: 'voice'): Promise<void> {
    if (this.ending || this.abort.signal.aborted) throw new Error('The Claude session has ended.')
    const message: SDKUserMessage = { type: 'user', message: { role: 'user', content: [] }, parent_tool_use_id: null }
    if (beforeDispatch) {
      // The SDK may read this only after a query restart. Settle the send when the input reaches the SDK.
      return new Promise<void>((resolve, reject) => {
        this.guardedSends.set(message, {
          dispatch: () => {
            beforeDispatch()
            this.prepareUserInput(message, text, images, delivery)
            this.turnInFlight = true
            this.setState(ROOT_ID, 'thinking', 'Thinking…')
            this.backgroundRootShells()
            resolve()
          },
          reject
        })
        if (!this.queryInitSeen) this.preInit.push(message)
        this.input.push(message)
      })
    }
    this.prepareUserInput(message, text, images, delivery)
    this.pushInput(message, { userTurn: true })
    this.setState(ROOT_ID, 'thinking', 'Thinking…')
  }

  private prepareUserInput(message: SDKUserMessage, text: string, images?: ImageAttachment[], delivery?: 'voice'): void {
    this.continuation.userMessage()
    this.held = false
    // After a window-cap stop, the orchestrator learns why with the user's next message, and the cap
    // measures afresh from here.
    // Attach notices that arrived while the run was held come with it too.
    // So do notices about changes the user made in OrgAI while the orchestrator was idle (hostConfigChanged).
    const notes = [this.pendingCapNote, ...this.heldNotices.splice(0), ...this.hostNotices.splice(0)].filter((n): n is string => !!n)
    const note = notes.length ? notes.join('\n\n') : null
    this.pendingCapNote = null
    if (this.capTripped) {
      this.capTripped = false
      this.share = null
    }
    // The transcript entry is what the user typed; the knowledge block's own row follows it.
    this.transcript(ROOT_ID, userBlock(text, images))
    const forModel = composeFirstMessage(text,
      delivery === 'voice' ? VOICE_CONVERSATION : this.ctx.sessionLoop?.followupHint?.(text))
    const body = withUserMessageKnowledge(forModel, userMessageKnowledge(this.ctx, text, (m) => this.log('warn', m)))
    const compose = (parts: string[]) => {
      const n = parts.length ? parts.join('\n\n') : null
      return userContent(n ? (body ? `${n}\n\n---\n${body}` : n) : body, images)
    }
    message.message.content = compose(notes)
    if (note) this.noteCarriers.set(message, { notes, rebuild: compose })
  }

  private newInput(): PushStream<SDKUserMessage> {
    return new PushStream<SDKUserMessage>((message) => {
      const guarded = this.guardedSends.get(message)
      if (!guarded) return true
      this.guardedSends.delete(message)
      try {
        guarded.dispatch()
        this.submittedGuardedSends.add(message)
        return true
      } catch (error) {
        this.preInit = this.preInit.filter((queued) => queued !== message)
        guarded.reject(error)
        return false
      }
    })
  }

  private cancelGuardedSends(error: Error): void {
    if (!this.guardedSends.size) return
    this.input.discard((message) => this.guardedSends.has(message))
    this.preInit = this.preInit.filter((message) => !this.guardedSends.has(message))
    for (const send of this.guardedSends.values()) send.reject(error)
    this.guardedSends.clear()
  }

  async interrupt(): Promise<void> {
    this.assignmentInterruptGeneration += 1
    this.cancelSpecialistPreparations()
    this.cancelGuardedSends(new Error('The Claude send was interrupted.'))
    // An interrupted turn waits for the user; no automatic continue (and no MCP restart) until they reply.
    this.continuation.hold()
    this.held = true
    // Allow-once answers never outlive a hold (deniedCalls.ts OnceAllowances).
    this.onceAllowances.clear()
    // Harness messages queued but not read yet would start a turn once the interrupted one ends: unread plan nudges go,
    // other unread notices (their rows are written) wait for the user's next message. User messages stay queued.
    this.dropHeldHarnessMessages()
    // The result that ends this turn reports it as interrupted (RootTurnEnd.interrupted), never as a failed turn.
    if (this.turnInFlight) this.interruptPending = true
    // Approved spawns the interrupt may cut before task_started (review L4): swept when their caller's turn is over.
    for (const id of this.spawnModes.keys()) this.spawnsCutByInterrupt.add(id)
    if (!this.turnInFlight) this.sweepCutSpawns()
    try {
      await this.q?.interrupt()
    } catch (e) {
      this.log('warn', `Interrupt failed: ${(e as Error).message}`)
    }
    // Background reports stop with the interrupt, as every Codex thread does: without perTaskStopAffordance the CLI's
    // interrupt kills them (sdk.d.ts, not checked live), and stopTask makes sure. They are settled here, not integrated.
    this.stopBackgroundReports('Interrupted', true)
    this.stopHarnessBackgroundedShells()
    // No hand-back resumes a stopped report after an interrupt: the waits end now and their reports are rechecked.
    this.dropResumeWaits()
  }

  /**
   * UI overhaul runs:stopAgent: stop one running report and the reports under it with the SDK's per-task stop
   * (Query.stopTask(taskId); an agent's task id is its agent id, sdk-facts). Never the root; false for an unknown or
   * ended agent, when the query has no stopTask, or when the CLI refuses it (already gone). Each stopped agent is settled
   * as an interrupted background report is (done, "Stopped by you", ledger entry and staffing row closed, branch neither
   * merged nor held), so the task_notification or SubagentStop that follows changes nothing. Whether the CLI stops a
   * foreground report mid-call and what its parent's Agent call then returns is not verified live.
   */
  async stopAgent(agentId: string): Promise<boolean> {
    if (typeof agentId !== 'string' || agentId === ROOT_ID) return false
    const target = this.agents.get(agentId)
    if (!target || target.state === 'done' || target.state === 'error') return false
    const q = this.q as Partial<Query> | undefined
    if (typeof q?.stopTask !== 'function') return false
    // Deepest first: a child is stopped before the report that spawned it.
    const tree: string[] = []
    const visit = (id: string, depth: number): void => {
      if (depth > 50) return
      for (const a of this.agents.values()) if (a.parentId === id && a.id !== ROOT_ID && !tree.includes(a.id)) visit(a.id, depth + 1)
      if (!tree.includes(id)) tree.push(id)
    }
    visit(agentId, 0)
    for (const id of tree) {
      const a = this.agents.get(id)
      if (!a || a.state === 'done' || a.state === 'error') continue
      try {
        await q.stopTask.call(this.q, id)
      } catch (e) {
        // The target itself refusing means nothing was stopped; a descendant that is already gone is expected.
        if (id === agentId) {
          this.log('warn', `Could not stop ${a.handle ?? a.name ?? id}: ${(e as Error).message}`)
          return false
        }
      }
      this.settleBackground(id, 'Stopped by you')
    }
    this.log('info', `${target.handle ?? target.name ?? agentId} was stopped${tree.length > 1 ? ` with ${tree.length - 1} report${tree.length === 2 ? '' : 's'} under it` : ''}.`)
    return true
  }

  /**
   * Review L4: an approved spawn cut by an interrupt never reaches task_started and may never get an is_error result, so
   * its spawnModes entry would count forever. Called at the root result after interrupt() (and at once when no root turn
   * was running), and at every root result after that while candidates are left. A candidate goes when its caller's
   * turn is over: the root's (a root result has arrived; task_started precedes the Agent call's result and so the turn's
   * result), or a report that is no longer running (done, error, or unknown). A candidate whose caller is a report still
   * running stays: its Agent call may still start (genuinely pending). Spawns approved after the interrupt are never
   * candidates.
   */
  private sweepCutSpawns(): void {
    for (const id of [...this.spawnsCutByInterrupt]) {
      const entry = this.spawnModes.get(id)
      if (!entry) {
        this.spawnsCutByInterrupt.delete(id)
        continue
      }
      const caller = entry.caller === ROOT_ID ? undefined : this.agents.get(entry.caller)
      const callerRunning = !!caller && caller.state !== 'done' && caller.state !== 'error'
      if (entry.caller !== ROOT_ID && callerRunning) continue
      if (entry.specialist) this.staffingRefused(id)
      else this.finishPendingSpawn(id)
    }
  }

  private finishPendingSpawn(id: string, agentId?: string): void {
    const entry = this.spawnModes.get(id)
    this.spawnModes.delete(id)
    this.spawnsCutByInterrupt.delete(id)
    try {
      entry?.release?.(agentId)
    } finally {
      const specialist = entry?.specialist
      if (specialist && agentId) specialist.started(agentId)
      else if (specialist) {
        this.specialistHandles.delete(specialist.handle.toLowerCase())
        this.spawnHandles.delete(id)
        this.isolatedSpawns.delete(id)
        specialist.cancel()
      }
    }
  }

  private clearPendingSpawns(): void {
    this.cancelSpecialistPreparations()
    for (const [id, entry] of this.spawnModes) {
      if (entry.specialist) this.staffingRefused(id)
      else this.finishPendingSpawn(id)
    }
  }

  private cancelSpecialistPreparations(): void {
    for (const cancel of this.preparingSpecialists.values()) cancel()
    this.preparingSpecialists.clear()
  }

  /** A message from another run's orchestrator. RunManager writes the transcript block, so none is written here. */
  async receive(message: PeerMessage): Promise<void> {
    if (this.abort.signal.aborted) return
    this.notifyOrchestrator(peerMessageText(message), 'Reading a message from another run…', { transcript: false })
  }

  /** Switch only the root at an idle boundary, preserving the existing conversation and grants. */
  async switchModel(input: { model: string; connection?: RunConnection }): Promise<void> {
    if (this.ctx.bridgedChild) throw new Error('Only the run root can switch models.')
    if (!validModelId(input.model)) throw new Error('Invalid model id.')
    if (input.connection && (input.connection.adapter !== this.ctx.connection?.adapter || input.connection.connection !== this.ctx.connection?.connection)) {
      throw new Error('Switching connections requires transporting the conversation and is not supported by this session.')
    }
    if (this.inEffortRebuildWindow()) throw new Error(EFFORT_WAITS_FOR_NEXT_MESSAGE)
    if (this.ending || this.abort.signal.aborted || !this.queryInitSeen) throw new Error('This session is not live; continue the run before switching models.')
    const state = this.settlement()
    if (!state.rootIdle || !state.quiescent || this.ctx.pendingInteractions() > 0 || [...this.agents.values()].some((a) => a.id !== ROOT_ID && a.state !== 'done' && a.state !== 'error')) {
      throw new Error('Switch models when the agents are idle and all decision cards are answered.')
    }
    await this.q.setModel(input.model)
    // An allow-once answer was given to the old model's call: it does not carry over.
    this.onceAllowances.clear()
    // The chart's tier described the old model; the root's tier now is the new model's (liveRootTier).
    const tier = modelRefTier(input.model, this.ctx.connection?.tierModels)
    this.switchedRoot = { model: input.model, ...(tier ? { tier } : {}) }
    const root = this.agents.get(ROOT_ID)
    if (root) {
      root.model = input.model
      this.upsert(root)
    }
  }

  /**
   * Live root effort change (RuntimeSession.setEffort, F5 A2; RunManager.setEffort is the only caller). Same safe boundary
   * as switchModel, checked before anything changes and again after the options are built. Applied by REBUILDING the
   * query at the idle boundary (review M1): the same session is resumed with Options.effort = `effort`, through the
   * restart path config and MCP changes use (nextQuery, swapInput, run() starts it once the old query has ended). No
   * flag settings layer is involved (Query.applyFlagSettings is never called): whether a flag-layer effortLevel reaches a
   * report resumed through SendMessage, or overrides an AgentDefinition.effort, is undocumented. buildAgents writes an
   * explicit effort into every report definition whenever the session has one (reportEffort / definitionEffort), so a
   * report spawned or resumed in the rebuilt query runs at its own definition's effort, never the root's.
   * Nothing is sent and no turn starts (the rebuilt query reads only what is queued: nothing, at a quiescent boundary);
   * the conversation is the resumed session; the budget is what is left (restartBudget, as every restart). What a
   * restart keeps: the hook-side session rules (sessionRules), allow-once answers (onceAllowances), folders granted for
   * the session through RunManager (ctx.allowedDirectories) and through a card's addDirectories (cardDirs; never on a
   * trust-restricted run, carriedCardDirs), and a card's accept-edits grant (ctx.project follows it). Refusals and a
   * failed build throw with nothing changed; a rebuilt query that then fails to start is retried and, failing again,
   * pauses the run like any restart (recoverRestart, endPausedAfterRestart, worded as the user's change in OrgAI so it
   * never auto-resumes into a turn nobody asked for). From the commit until the rebuilt query's init (the next message,
   * effortRebuildWaiting, review M-1): a second setEffort (typed EffortChangeRefusal), switchModel and a setPermissionMode
   * that would ask less are refused with EFFORT_WAITS_FOR_NEXT_MESSAGE; a narrowing setPermissionMode is taken.
   */
  async setEffort(effort: Effort): Promise<void> {
    if (this.ctx.bridgedChild) throw new Error('Only the run root can change its effort.')
    if (!effortOptionsFor('claude').includes(effort)) throw new Error('This provider does not take that effort.')
    const refusal = this.effortRefusal()
    if (refusal) throw effortRefusalError(refusal)
    const budget = this.restartBudget()
    if (budget === null) throw new Error('This run has used its budget, so the session cannot be resumed with a new effort.')
    const q = this.q
    const sessionId = this.sessionId!
    // buildOptions re-reads these for the query it builds; an abandoned build must leave the running query's values.
    const reads = { cliReads: this.cliReads, cliSettingsLoaded: this.cliSettingsLoaded }
    const abandon = (): void => {
      this.restarting = false
      this.cliReads = reads.cliReads
      this.cliSettingsLoaded = reads.cliSettingsLoaded
      // An MCP or config change that arrived while this build ran stood down for it (restarting): let it check again.
      if (this.restartDue() && !this.ending && !this.abort.signal.aborted && !this.rootBusy()) this.scheduleMcpRestart()
    }
    // A restart is under way from here: MCP restarts, permission mode changes and a second change stand down.
    this.restarting = true
    let built: Options
    try {
      built = await this.buildOptions(sessionId, { maxBudgetUsd: budget, effort })
    } catch (e) {
      abandon()
      throw new Error(`The session could not be prepared with the new effort: ${redactSecrets((e as Error)?.message ?? String(e), this.secrets)}`)
    }
    this.restarting = false
    // Something may have started meanwhile (a user message, a nudge, a report, a card, another restart).
    const late = this.q !== q ? 'The session restarted while the effort was changing; try again.' : this.effortRefusal()
    if (late) {
      abandon()
      throw effortRefusalError(late)
    }
    this.liveEffort = effort
    // Until the rebuilt query's init (the next message) other live changes get their own answer (review M-1).
    this.effortRebuildWaiting = true
    // A start that fails is the user's own change in OrgAI: the pause waits for them (endPausedAfterRestart).
    this.restartForConfig = true
    this.restartHostOnly = true
    this.nextQuery = { options: built, servers: [], tools: new Map() }
    this.log('info', `Resuming the session to apply the ${effort} effort to the orchestrator; nothing is sent to the model.`)
    this.noteActivity('restart')
    this.swapInput()
    this.armRestartClose()
  }

  /**
   * Why a live effort change cannot happen now (setEffort, before and after its build), else undefined: the session is
   * ending, stopped, signed out, at a usage limit or its query has not started (init); the root is mid-turn; anything is
   * open or pending (settlement().quiescent: a restart under way or due, background tasks, a hand-back, queued input); a
   * decision card is open; a report is still working; or a permission mode change is in flight.
   */
  private effortRefusal(): string | undefined {
    if (this.ending || this.abort.signal.aborted || this.authFailed || this.limited || !this.sessionId || !this.q) {
      return 'This session is not live; continue the run before changing the effort.'
    }
    // An earlier change's rebuilt query waits for the next message (review M-1).
    if (this.inEffortRebuildWindow()) return EFFORT_WAITS_FOR_NEXT_MESSAGE
    if (!this.queryInitSeen) return 'This session is not live; continue the run before changing the effort.'
    const state = this.settlement()
    if (
      !state.rootIdle ||
      !state.quiescent ||
      this.pendingMode !== undefined ||
      this.ctx.pendingInteractions() > 0 ||
      [...this.agents.values()].some((a) => a.id !== ROOT_ID && a.state !== 'done' && a.state !== 'error')
    ) {
      return 'Change the effort when the agents are idle and all decision cards are answered.'
    }
    return undefined
  }

  /**
   * A live effort change's rebuilt query is committed (nextQuery) or started, and has not had its init (review M-1): it
   * starts with the next message. Not while the session ends.
   */
  private inEffortRebuildWindow(): boolean {
    return this.effortRebuildWaiting && !this.ending && !this.abort.signal.aborted && (!this.queryInitSeen || !!this.nextQuery)
  }

  /**
   * How a live permission mode change reports the reports it cannot change (setPermissionMode's answer): every report,
   * finished ones included (SendMessage resumes one), and every approved spawn not started yet whose modes may be wider.
   */
  private modeChangeAnswer(mode: PermissionMode): true | { applied: true; reportsUnchanged: number } {
    let reportsUnchanged = 0
    for (const a of this.agents.values()) {
      if (a.id === ROOT_ID) continue
      // Finished reports count too (review M1c): SendMessage resumes a finished report, which may keep its old mode.
      if (!reportWithin(this.reportModes.get(a.id), mode)) reportsUnchanged += 1
    }
    // Spawns the hook approved whose report has not started yet (review M1a).
    for (const { modes } of this.spawnModes.values()) if (!reportWithin(modes, mode)) reportsUnchanged += 1
    return reportsUnchanged ? { applied: true, reportsUnchanged } : true
  }

  /**
   * Live permission mode switch (RuntimeSession.setPermissionMode; RunManager.setPermissionMode is the only caller).
   * Everything is derived from `mode`, never from ctx.project (RunManager may set it before this call). The root's
   * query gets the mapped mode through Query.setPermissionMode (SDK 0.3.318 sdk.d.ts, `Query.setPermissionMode(mode)`,
   * streaming input only), which is the session's mode. buildAgents sets no per-agent permissionMode, but whether a Task
   * report picks up a session mode changed after the query was built is not documented, so `reportsUnchanged` counts
   * every report (and every approved spawn not started yet) unless each mode it may run under is no wider than `mode`.
   * Those modes (modesInForce, recorded at the hook's spawn approval and at task_started) are the query's build-time
   * mode, the live and pending modes, a card's accept-edits grant and the parent report's modes (sdk-tools.d.ts
   * AgentInput.mode: subagents inherit "the parent session's" mode, which for a nested report may be its spawner's).
   * Finished reports count too: SendMessage resumes one. Bridged
   * reports are separate sessions RunManager tracks (BridgedSessions); they are not counted here. Bypass is honoured
   * only where claudeAllowsBypass honours it and only when this query was built with allowDangerouslySkipPermissions.
   * Open cards and session rules are untouched; the CLI's session mode (a card's accept-edits grant included) is
   * replaced, and re-issued once when a grant reached the CLI while the change was in flight (review M2).
   */
  async setPermissionMode(mode: PermissionMode): Promise<boolean | { applied: true; reportsUnchanged: number }> {
    if (this.ctx.bridgedChild) throw new PermissionModeRefusal('Only the run root can change the permission mode.')
    if (isSetupLikeRun(this.ctx.run.kind)) throw new PermissionModeRefusal('This run keeps its own permission mode.')
    if (this.ending || this.abort.signal.aborted || !this.q) throw new PermissionModeRefusal('This session is not live. The mode will apply when the run continues.')
    // A restarted query that died before its init (run() marks it in deadQueries before it awaits recoverRestart, and
    // this.q points at it until the recovered query starts): the recovery build is a restart under way, never a query to
    // send the change to (A2 review M1). The recovered query builds from ctx.project, which RunManager narrows first.
    if (this.deadQueries.has(this.q)) throw new PermissionModeRefusal('The session is starting or restarting. Try again in a moment.')
    // A live effort change's rebuilt query waits for the next message (review M-1): a narrowing is taken below; a build
    // under way (this.restarting, or a recovery above) is a real restart.
    const effortWindow = !this.restarting && this.inEffortRebuildWindow()
    if (!effortWindow && (!this.queryInitSeen || this.restarting || this.nextQuery)) throw new PermissionModeRefusal('The session is starting or restarting. Try again in a moment.')
    if (this.pendingMode) throw new PermissionModeRefusal('A permission mode change is already in progress. Try again in a moment.')
    const mapped = claudePermissionMode(this.ctx, mode)
    if (mapped !== mode) throw new PermissionModeRefusal('This run asks before each change, so it cannot use that permission mode.')
    if (mode === 'bypassPermissions') {
      if (!claudeAllowsBypass(this.ctx, mode)) throw new PermissionModeRefusal('This run cannot use Bypass permissions.')
      if (!this.queryBypass) throw new PermissionModeRefusal('This session started without Bypass permissions, so it applies from the next session. End the session, then choose it before you continue.')
    }
    if (effortWindow) {
      // Only a change that asks no less than every mode the waiting query (or the one it replaces) may run under is
      // taken; anything wider waits for the next message. ctx.project is left out: RunManager narrows it before this call.
      const from = [this.nextQuery?.options.permissionMode, this.queryMode, this.liveMode, this.acceptEditsGranted ? 'acceptEdits' : undefined]
        .filter((m): m is PermissionMode => typeof m === 'string')
      if (!from.every((m) => canNarrowPermissionMode(m, mode))) throw new PermissionModeRefusal(EFFORT_WAITS_FOR_NEXT_MESSAGE)
      const next = this.nextQuery
      if (next) {
        // Not started yet: it starts in the narrower mode (startRestartedQuery reads Options.permissionMode into
        // queryMode). The old query's input is closed and nothing runs on it (setEffort's boundary). A retry after a
        // failed start builds from ctx.project, which RunManager has narrowed.
        next.options.permissionMode = mapped
        this.liveMode = mode
        this.onceAllowances.clear()
        this.acceptEditsGranted = false
        this.log('info', `The resumed session starts in the ${mode} permission mode.`)
        return this.modeChangeAnswer(mode)
      }
      // Started, waiting for its first message: the change goes to that query below, like any live change.
    }
    const q = this.q
    const grantsBefore = this.acceptEditsGrants
    // Reports registered while the CLI applies the change may start under either mode (review M1a); an MCP restart
    // waits (maybeRestartForMcp) so the query cannot be rebuilt in between (review L2).
    this.pendingMode = mode
    try {
      let answer: unknown
      try {
        // SDK 0.3.339 typings: the answer may name the mode now in effect, which can differ from the one asked for
        // (`claude -p` names it; other hosts may answer with nothing). trackModeAnswer tracks the mode in effect and
        // refuses a wider one (review M2; typings only, unverified live; see the 0.3.339 move in docs/agent-notes/sdk-facts.md).
        answer = await q.setPermissionMode(mapped)
      } catch (e) {
        // The raw text stays in the run log (redacted); the user sees a plain reason.
        this.log('warn', `The CLI refused the permission mode change: ${redactSecrets(String((e as Error)?.message ?? e), this.secrets)}`)
        throw new Error('The session could not change its permission mode now.')
      }
      // The query changed under the await (a restart): the change reached a query that is gone (review L2).
      if (this.ending || this.abort.signal.aborted) throw new PermissionModeRefusal('This session is not live. The mode will apply when the run continues.')
      // Also when the query died before its init while the change was in flight (A2 review M1): the recovery builds a new
      // one from ctx.project; the answer came from a query that is gone.
      if (this.q !== q || this.restarting || this.nextQuery || this.deadQueries.has(q)) throw new PermissionModeRefusal('The session is starting or restarting. Try again in a moment.')
      const refused = this.trackModeAnswer(answer, mode)
      // An allow-once answer was given under the old mode: it does not carry over.
      this.onceAllowances.clear()
      // A wider mode in effect: liveMode already tracks it; RunManager must not show the requested mode as applied.
      if (refused) throw new PermissionModeRefusal(refused)
      if (this.acceptEditsGrants !== grantsBefore) {
        // A card's accept-edits grant reached the CLI while the change was in flight and may have landed after it
        // (review M2): apply the chosen mode once more. If that fails or another grant lands, the flag stays set.
        const again = this.acceptEditsGrants
        let refusedAgain: string | undefined
        try {
          const answerAgain = await q.setPermissionMode(mapped)
          // The re-issue's answer is checked the same way (review M2): a wider mode in effect is tracked and refused.
          if (this.q === q) refusedAgain = this.trackModeAnswer(answerAgain, mode)
          if (!refusedAgain && this.acceptEditsGrants === again && this.q === q) this.acceptEditsGranted = false
        } catch (e) {
          this.log('warn', `Accept-edits from a permission card may still be in force: the CLI refused the permission mode change again (${redactSecrets(String((e as Error)?.message ?? e), this.secrets)}).`)
        }
        if (refusedAgain) throw new PermissionModeRefusal(refusedAgain)
      } else {
        // The CLI's session mode is the new one now; a card's earlier accept-edits grant went with the old mode.
        this.acceptEditsGranted = false
      }
    } finally {
      this.pendingMode = undefined
      if (this.restartHeldByMode) {
        this.restartHeldByMode = false
        if (!this.ending && !this.abort.signal.aborted) this.scheduleMcpRestart()
      }
    }
    return this.modeChangeAnswer(mode)
  }

  /**
   * Tracks the CLI's answer to a live mode change (permissionModeAnswer; review M2). liveMode becomes the mode in effect,
   * so agentModes, modesInForce and the card grant check follow what the CLI runs, not what OrgAI asked for. A narrower
   * mode is tracked and logged; an unknown or missing answer keeps the requested mode with a warning; a wider or
   * not comparable mode is tracked and its refusal text returned, for the caller to throw as a PermissionModeRefusal.
   */
  private trackModeAnswer(answer: unknown, requested: PermissionMode): string | undefined {
    const a = permissionModeAnswer(answer, requested)
    this.liveMode = a.inEffect
    if (a.outcome === 'same') return undefined
    if (a.outcome === 'missing') {
      this.log('warn', `The CLI did not say which permission mode is in effect; OrgAI assumes ${requested}, the mode it asked for.`)
      return undefined
    }
    if (a.outcome === 'unknown') {
      this.log('warn', `The CLI reports an unknown permission mode (${a.raw ?? ''}) after OrgAI asked for ${requested}; OrgAI assumes ${requested}.`)
      return undefined
    }
    this.log('warn', `The CLI reports permission mode ${a.inEffect} in effect after OrgAI asked for ${requested}; OrgAI now tracks ${a.inEffect}.`)
    return a.outcome === 'wider' ? `The session kept ${PERMISSION_MODE_NAMES[a.inEffect]}, which allows more than the mode you chose. Try again, or end the session and choose the mode before you continue.` : undefined
  }

  /** Headless exec settlement view (cli-spec 6.2(2)). */
  settlement(): SessionSettlement {
    const root = this.agents.get(ROOT_ID)
    const rootIdle = !this.turnInFlight && (!root || root.state === 'idle' || root.state === 'done' || root.state === 'error')
    const quiescent =
      !this.turnEndDeferred &&
      !this.restartTimer &&
      !this.restartCloseTimer &&
      this.pendingMcp.size === 0 &&
      !this.pendingConfig.due &&
      !this.restarting &&
      !this.nextQuery &&
      this.backgroundTasks.size === 0 &&
      this.bridgedLive.size === 0 &&
      // A background report keeps the session busy while the orchestrator is idle, and until the CLI resumes the
      // orchestrator with its report (a bridged child or an exec run must not end in between).
      this.liveBackgroundReports().length === 0 &&
      !this.backgroundHandBackPending() &&
      this.heldNotices.length === 0 &&
      this.input.peek().length === 0 &&
      !this.integrator.hasPendingWork() &&
      // A stopped report the CLI may be about to resume (bounded): its branch merges after that, so the run is not over yet.
      this.resumeWaits.size === 0 &&
      !this.handBackPending()
    return {
      rootTurnGen: this.rootTurnGen,
      rootIdle,
      continuationSettled: this.continuation.isSettledForTurn(this.rootTurnGen),
      nudgeTurn1Sent: this.continuation.nudgeTurn1Sent,
      quiescent
    }
  }

  async stop(): Promise<void> {
    this.onceAllowances.clear()
    this.logSpawnSummary()
    this.continuation.dispose()
    this.clearRestartTimers()
    this.stopUsagePolling()
    // The session's end (run()'s finally) rechecks every report; no wait outlives the session.
    for (const w of this.resumeWaits.values()) clearTimeout(w.timer)
    this.resumeWaits.clear()
    this.cancelGuardedSends(new Error('The Claude session has ended.'))
    this.input.end()
    this.abort.abort()
    this.clearPendingSpawns()
    this.cleanupPlugins()
    if (this.toolGateway) await this.toolGateway.then(gateway => gateway.close(), () => {})
  }

  // ---------- internals ----------

  private emit(e: RunEvent): void {
    this.ctx.emit(e)
  }

  private log(level: 'info' | 'warn' | 'error', message: string): void {
    this.emit({ type: 'log', runId: this.ctx.run.id, level, message })
  }

  /** A finished report's result may still be on its way to the orchestrator (REPORT_HANDBACK_GRACE_MS). */
  private handBackPending(): boolean {
    if (this.handBackSince === undefined) return false
    const grace = this.ctx.continuationDelayMs ?? REPORT_HANDBACK_GRACE_MS
    if (Date.now() - this.handBackSince < grace) return true
    this.handBackSince = undefined
    return false
  }

  /** A report finished: the SDK will hand its result to the orchestrator in a turn of its own. */
  /** One line at run start naming the concrete model each alias resolves to, and warnings for stale ones (token-free). */
  private async logModelTiers(rootModel: string): Promise<void> {
    try {
      const q = this.q as Query & { supportedModels?: () => Promise<{ value: string; resolvedModel?: string }[]> }
      if (typeof q.supportedModels !== 'function') return
      const list = await q.supportedModels()
      const report = modelTierReport({ list, env: this.ctx.connection?.env, roles: this.ctx.roles, catalog: this.ctx.connection?.models, rootModel })
      this.log('info', report.line)
      for (const w of report.warnings) this.log('warn', w)
    } catch (e) {
      this.log('info', `Could not list the session's models: ${redactSecrets((e as Error)?.message ?? String(e), this.secrets).slice(0, 200)}`)
    }
  }

  // ---------- compaction of the orchestrator's conversation ----------

  /** The CLI started summarizing the orchestrator's conversation (system status 'compacting'). */
  private onRootCompacting(): void {
    if (!this.rootCompacting) this.compactSeq += 1
    this.rootCompacting = true
    const root = this.agents.get(ROOT_ID)
    if (root && root.state !== 'done' && root.state !== 'error') this.setState(ROOT_ID, 'thinking', 'Compacting the conversation…')
  }

  /** The compaction is over (system status null with compact_result). A failed one leaves the conversation as it was. */
  private onRootCompactEnd(result: 'success' | 'failed', error?: string): void {
    this.rootCompacting = false
    if (result === 'failed') this.log('warn', `Compacting the orchestrator's conversation failed${error ? `: ${redactSecrets(error, this.secrets).slice(0, 300)}` : ''}.`)
  }

  /** compact_boundary: the orchestrator's conversation was replaced by a summary. */
  private onRootCompacted(meta: { trigger: 'manual' | 'auto'; pre_tokens: number; post_tokens?: number }): void {
    this.rootCompacting = false
    this.compactions += 1
    const k = (n: number): string => `${Math.round(n / 1000)}k`
    const size = `${k(meta.pre_tokens)}${meta.post_tokens !== undefined ? ` to ${k(meta.post_tokens)}` : ''} tokens`
    this.log('info', `Compaction ${this.compactions} of the orchestrator's conversation (${meta.trigger}): ${size}.`)
    this.transcript(ROOT_ID, { kind: 'system', text: `The conversation was compacted (${ordinal(this.compactions)} time, ${size}).` }, { source: 'harness' })
    this.emit({
      type: 'agent.compacted',
      runId: this.ctx.run.id,
      agentId: ROOT_ID,
      at: Date.now(),
      trigger: meta.trigger,
      tokensBefore: meta.pre_tokens,
      ...(meta.post_tokens !== undefined ? { tokensAfter: meta.post_tokens } : {})
    })
    // The thrash guard (continuation.ts): never a nudge of its own, and three compactions without a finished plan step
    // stop the automatic continues.
    if (this.isSetup) return
    const root = this.agents.get(ROOT_ID)
    void this.readContextWindow().then((contextWindow) =>
      this.continuation.compacted({ agentId: ROOT_ID, name: root?.name ?? this.root.name, ...(root?.model ? { model: root.model } : {}), ...(contextWindow ? { contextWindow } : {}) })
    )
  }

  /** The window the CLI measures the orchestrator's context against (token-free control request), once per session. */
  private readContextWindow(): Promise<number | undefined> {
    this.contextWindow ??= (async () => {
      try {
        const q = this.q as Partial<Pick<Query, 'getContextUsage'>>
        if (typeof q.getContextUsage !== 'function') return undefined
        const usage = await q.getContextUsage()
        return typeof usage?.rawMaxTokens === 'number' && usage.rawMaxTokens > 0 ? usage.rawMaxTokens : undefined
      } catch {
        return undefined
      }
    })()
    return this.contextWindow
  }

  /**
   * The block the orchestrator gets right after its own compaction (SessionStart source 'compact'): plan, live reports
   * and required reports not delivered yet (compactionStateText, bounded).
   */
  private compactionState(): string {
    const live = [...this.agents.values()]
      .filter((a) => a.id !== ROOT_ID && a.state !== 'done' && a.state !== 'error' && !this.stoppedBackground.has(a.id))
      .map((a) => ({ name: a.handle ? `${a.handle} (${a.name})` : a.name, ...(a.activity ? { activity: a.activity } : {}) }))
    const required = this.startObligations[this.rootId] ?? []
    const delivered = new Set([...this.agents.values()].filter((a) => a.id !== ROOT_ID && a.state === 'done' && !!a.result).map((a) => a.roleId))
    const owed = required.filter((id) => !delivered.has(id)).map((id) => this.roleOfId(id)?.name ?? id)
    const specialists = this.ctx.sessionLoop?.context().trim().slice(0, SPECIALIST_COMPACTION_CHARS)
    return [compactionStateText({ plan: this.ctx.getPlan(), live, owed }), specialists].filter(Boolean).join('\n\n')
  }

  private reportFinished(agentId?: string): void {
    this.handBackSince = Date.now()
    // A background report that ends while the orchestrator is idle is handed back by a turn the CLI starts itself; its
    // task_notification (backgroundReported) may come after the restart check reportSettled schedules, so the wait for
    // that hand-back starts here already (the restart must not close the input before it).
    if (agentId && this.backgroundReports.has(agentId) && !this.turnInFlight && !this.ending && !this.abort.signal.aborted) this.backgroundHandBackSince = Date.now()
    this.noteActivity('report')
    this.reportSettled()
  }

  // ---------- background reports (split-execution 3.3) ----------

  /** Background reports still working (one task_started has not reached yet counts as working). */
  private liveBackgroundReports(): string[] {
    return [...this.backgroundReports.keys()].filter((id) => {
      const a = this.agents.get(id)
      return !a || (a.state !== 'done' && a.state !== 'error')
    })
  }

  /** A background report ended while the orchestrator was idle and the CLI has not resumed it yet (bounded). */
  private backgroundHandBackPending(): boolean {
    if (this.backgroundHandBackSince === undefined) return false
    if (Date.now() - this.backgroundHandBackSince < BACKGROUND_HANDBACK_WAIT_MS) return true
    this.backgroundHandBackSince = undefined
    this.log('warn', 'A background report ended but the orchestrator was not resumed with it; the session no longer waits for that.')
    return false
  }

  /**
   * The Agent call `toolUseId` returned async_launched: its agent runs in the background. The id comes from task_started,
   * else from the launch result's agentId (sdk-facts check 12).
   */
  private noteBackgroundLaunch(toolUseId: string, response: unknown): void {
    const fromResponse = response && typeof response === 'object' ? (response as { agentId?: unknown }).agentId : undefined
    const agentId = this.taskByToolUse.get(toolUseId) ?? (typeof fromResponse === 'string' && fromResponse ? fromResponse : undefined)
    if (!agentId) {
      this.log('warn', 'A background spawn launched without an agent id; it is not tracked as a background report.')
      return
    }
    this.backgroundReports.set(agentId, toolUseId)
    const a = this.agents.get(agentId)
    this.log('info', `${a?.handle ?? a?.name ?? agentId} runs in the background; its report arrives when it finishes.`)
  }

  /**
   * Settle a background report the harness stops (interrupt, session end) as Codex settles an interrupted thread: done,
   * with `activity`, its ledger entry ended and its staffing row closed, its branch neither merged nor held. A later
   * SubagentStop or task_notification for it changes nothing (stoppedBackground).
   */
  private settleBackground(agentId: string, activity: string): void {
    this.backgroundReports.delete(agentId)
    this.readTexts.forget(agentId)
    const a = this.agents.get(agentId)
    // Its first task_started has not been handled yet (the launch result named it, or SubagentStart drew it): that late
    // task_started must record it settled, not start a live report (the ledger and staffing book do not know it yet).
    if (!this.gateKnown.has(agentId)) {
      if (this.stoppedBeforeStart.size >= 100) this.stoppedBeforeStart.delete(this.stoppedBeforeStart.keys().next().value!)
      this.stoppedBeforeStart.set(agentId, activity)
    }
    if (!a) {
      this.stoppedBackground.add(agentId)
      return
    }
    if (a.state === 'done' || a.state === 'error') return
    this.stoppedBackground.add(agentId)
    this.stoppedReports.delete(agentId)
    this.clearResumeWait(agentId)
    this.ctx.delegation?.ended(agentId)
    this.staffingBook.ended(agentId, 'stopped')
    this.handbacks.delete(agentId)
    this.partial.clear(agentId, true)
    a.state = 'done'
    a.activity = activity
    a.endedAt = Date.now()
    this.upsert(a)
    this.noteActivity('report')
    // A report of its lead's that is no longer running: the lead may be waiting on it.
    this.workEnded(a.parentId)
  }

  /**
   * A background report's task_notification (matched by its Agent tool_use_id): its report reached the orchestrator
   * inside the CLI, so the ledger's receipt counts as delivered; an idle orchestrator is resumed with it by the CLI.
   */
  private backgroundReported(agentId: string, status: string): void {
    if (status === 'completed') this.ctx.delegation?.delivered(agentId)
    if (!this.turnInFlight && !this.ending && !this.abort.signal.aborted) this.backgroundHandBackSince = Date.now()
  }

  /** Settle every live background report (interrupt, session end); `stop` also asks the CLI to stop each task. */
  private stopBackgroundReports(activity: string, stop: boolean): void {
    const ids = this.liveBackgroundReports()
    this.backgroundHandBackSince = undefined
    if (!ids.length) return
    for (const id of ids) {
      this.settleBackground(id, activity)
      const q = this.q as Partial<Query> | undefined
      // Already gone when the interrupt killed it: the refusal is expected and ignored.
      if (stop && typeof q?.stopTask === 'function') void q.stopTask.call(this.q, id).catch(() => {})
    }
    this.log('info', `${activity}: ${ids.length} background report${ids.length === 1 ? '' : 's'} stopped before reporting.`)
  }

  // ---------- reports that end a turn with work still running (core-runtime.md, 2026-12-12) ----------

  /**
   * IntegratorHost.busyWith: what `agentId` still has going, or null. A report whose turn ends with any of these is not
   * finished (its branch is not merged, its copy not removed), and each one ends on its own: (a) reports it spawned that
   * are running, or stopped with work of their own going (isolated or not); (b) background tasks it launched (task_started
   * parent_task_id, and the CLI's level set background_tasks_changed; ambient tasks never count); (c, d) a bounded wait for
   * the CLI to resume it with a hand-back or a SendMessage (resumeWaits). A report the harness stopped is never busy.
   */
  private busyWith(agentId: string, depth = 0): string | null {
    if (agentId === ROOT_ID || depth > REPORT_TREE_DEPTH_MAX || this.stoppedBackground.has(agentId)) return null
    const reports = new Set<string>()
    for (const c of this.agents.values()) {
      if (c.parentId !== agentId || c.id === agentId || c.id === ROOT_ID || this.stoppedBackground.has(c.id)) continue
      if (this.reportRunning(c) || this.busyWith(c.id, depth + 1)) reports.add(c.id)
    }
    let commands = 0
    for (const [taskId, t] of this.levelTasks) {
      if (t.owner !== agentId || taskId === agentId) continue
      if (t.agent) {
        if (!this.stoppedBackground.has(taskId)) reports.add(taskId)
      } else if (!this.ownedTasks.has(taskId)) commands += 1
    }
    for (const owner of this.ownedTasks.values()) if (owner === agentId) commands += 1
    const parts: string[] = []
    if (reports.size) parts.push(`${reports.size} report${reports.size === 1 ? '' : 's'} still running`)
    if (commands) parts.push(commands === 1 ? 'a background command still running' : `${commands} background commands still running`)
    const wait = this.resumeWaits.get(agentId)
    if (wait) parts.push(wait.why === 'message' ? 'a message it is about to be resumed with' : 'a hand-back it is about to be resumed with')
    return parts.length ? parts.join(', ') : null
  }

  /** A report's activation is running: not ended (stoppedReports) and its row neither done nor failed. */
  private reportRunning(a: AgentInstance): boolean {
    return !this.stoppedReports.has(a.id) && a.state !== 'done' && a.state !== 'error'
  }

  /**
   * Something `agentId` had going ended (a report it spawned, a background task, a wait). A report that has stopped may be
   * resumed with it by the CLI, so it is busy for a bounded wait (resumeWaits); it and the reports above it are rechecked
   * (the integrator ignores any that are not waiting).
   */
  private workEnded(agentId: string | null | undefined): void {
    if (!agentId || agentId === ROOT_ID) return
    if (this.stoppedReports.has(agentId) && !this.stoppedBackground.has(agentId)) this.startResumeWait(agentId, 'handback')
    this.recheckUp(agentId)
  }

  /** integrator.recheck for `agentId` and every report above it (a parent may be waiting on what changed below it). */
  private recheckUp(agentId: string | null | undefined): void {
    const seen = new Set<string>()
    let id = agentId
    while (id && id !== ROOT_ID && !seen.has(id) && seen.size < REPORT_TREE_DEPTH_MAX) {
      seen.add(id)
      void this.integrator.recheck(id)
      id = this.agents.get(id)?.parentId
    }
  }

  /** The CLI may be about to resume the stopped report `agentId`: busy until it does, or BACKGROUND_HANDBACK_WAIT_MS passes. */
  private startResumeWait(agentId: string, why: 'handback' | 'message'): void {
    if (this.ending || this.abort.signal.aborted) return
    const prior = this.resumeWaits.get(agentId)
    if (prior) clearTimeout(prior.timer)
    else if (this.resumeWaits.size >= OWNED_TASKS_MAX) {
      // Bounded: the oldest wait ends now (rechecked) rather than the map growing.
      const [oldest, w] = this.resumeWaits.entries().next().value!
      clearTimeout(w.timer)
      this.resumeWaits.delete(oldest)
      this.recheckUp(oldest)
    }
    const timer = setTimeout(() => {
      if (this.resumeWaits.get(agentId)?.timer !== timer) return
      this.resumeWaits.delete(agentId)
      this.recheckUp(agentId)
    }, BACKGROUND_HANDBACK_WAIT_MS)
    // Never keeps the process alive by itself.
    ;(timer as { unref?: () => void }).unref?.()
    this.resumeWaits.delete(agentId)
    this.resumeWaits.set(agentId, { why, timer })
  }

  private clearResumeWait(agentId: string): void {
    const w = this.resumeWaits.get(agentId)
    if (!w) return
    clearTimeout(w.timer)
    this.resumeWaits.delete(agentId)
  }

  /** Interrupt: every wait ends now and its report is rechecked (no hand-back resumes a report after it). */
  private dropResumeWaits(): void {
    const ids = [...this.resumeWaits.keys()]
    for (const w of this.resumeWaits.values()) clearTimeout(w.timer)
    this.resumeWaits.clear()
    for (const id of ids) this.recheckUp(id)
  }

  /**
   * The session ended: the CLI process is gone, so nothing runs in the background and nothing resumes. Every tracked task
   * and wait is dropped and every report rechecked, so a report waiting only on those is integrated now and none waits
   * for ever (one whose isolated reports are still unsettled keeps waiting for them, as before).
   */
  private endWorkTracking(): void {
    for (const w of this.resumeWaits.values()) clearTimeout(w.timer)
    this.resumeWaits.clear()
    this.ownedTasks.clear()
    this.levelTasks.clear()
    this.agentNotes.clear()
    for (const a of this.agents.values()) if (a.id !== ROOT_ID) void this.integrator.recheck(a.id)
  }

  /** A background task a report launched started (task_started with parent_task_id; ambient tasks are left out). */
  private noteOwnedTask(taskId: string, owner: string | undefined): void {
    if (!owner || owner === ROOT_ID || owner === taskId) return
    this.ownedTasks.delete(taskId)
    if (this.ownedTasks.size >= OWNED_TASKS_MAX) {
      const [oldest, was] = this.ownedTasks.entries().next().value!
      this.ownedTasks.delete(oldest)
      this.recheckUp(was)
    }
    this.ownedTasks.set(taskId, owner)
  }

  /** A task ended (task_updated end, task_notification): the report that launched it may be waiting on it. */
  private ownedTaskEnded(taskId: string): void {
    const owners = new Set<string>()
    const owned = this.ownedTasks.get(taskId)
    if (owned !== undefined) {
      this.ownedTasks.delete(taskId)
      owners.add(owned)
    }
    const level = this.levelTasks.get(taskId)
    if (level) {
      this.levelTasks.delete(taskId)
      owners.add(level.owner)
    }
    for (const o of owners) this.workEnded(o)
  }

  /**
   * system background_tasks_changed (sdk.d.ts SDKBackgroundTasksChangedMessage, not seen live): the full set of live
   * background tasks, REPLACE semantics. Only tasks a report launched are kept (parent_task_id), never ambient ones; a
   * report whose task left the set may be waiting on it.
   */
  private backgroundLevel(tasks: unknown): void {
    const next = new Map<string, { owner: string; agent: boolean }>()
    for (const raw of Array.isArray(tasks) ? tasks : []) {
      if (next.size >= OWNED_TASKS_MAX) break
      if (!raw || typeof raw !== 'object') continue
      const t = raw as { task_id?: unknown; task_type?: unknown; parent_task_id?: unknown; ambient?: unknown }
      // background_tasks_changed entries carry no skip_transcript field; the typings define ambient as "every skip_transcript
      // task plus every live-update watcher", so this is the same notion of activity as task_started's (ambient || skip_transcript).
      if (typeof t.task_id !== 'string' || !t.task_id || t.ambient === true) continue
      if (typeof t.parent_task_id !== 'string' || !t.parent_task_id || t.parent_task_id === ROOT_ID || t.parent_task_id === t.task_id) continue
      next.set(t.task_id, { owner: t.parent_task_id, agent: t.task_type === 'local_agent' })
    }
    const left = new Set<string>()
    for (const [id, t] of this.levelTasks) if (!next.has(id)) left.add(t.owner)
    this.levelTasks = next
    for (const owner of left) this.workEnded(owner)
  }

  /** The CLI process restarted (a rebuilt query): its level set starts empty (sdk.d.ts); reports that waited on it are rechecked. */
  private resetBackgroundLevel(): void {
    const owners = new Set([...this.levelTasks.values()].map((t) => t.owner))
    this.levelTasks = new Map()
    for (const o of owners) this.recheckUp(o)
  }

  /**
   * The first sign of a new activation of a report that had stopped (a hook carrying its agent_id, task_started's resume):
   * it is not waiting for a resume any more, its branch is active again (WorktreeIntegrator.agentResumed: a report waiting
   * for its work, or set to merge before git started, merges at its next finish; a delegation-held branch is unheld), the
   * delegation ledger counts it as working again (as at task_started's resume) and its row shows it working.
   */
  private noteResumed(agentId: string): void {
    if (agentId === ROOT_ID || this.stoppedBackground.has(agentId) || !this.stoppedReports.has(agentId)) return
    this.resumedNow(agentId)
    this.setState(agentId, 'thinking', 'Thinking…')
  }

  /** What every resume does (noteResumed, task_started's resume branch). */
  private resumedNow(agentId: string): void {
    this.stoppedReports.delete(agentId)
    this.clearResumeWait(agentId)
    this.integrator.agentResumed(agentId)
    this.staffingBook.verifiedFailure(agentId, false)
    this.handbacks.delete(agentId)
    this.ctx.delegation?.resumed(agentId)
  }

  /**
   * IntegratorHost.tellAgent: a harness note for one report (its child's branch kept on a conflict, held, refused or
   * discarded; a resumed report of its refused). Rides on its next tool call as additional context (bounded per report and
   * in all) and is shown on its transcript; if it never calls a tool again, the orchestrator was told anyway.
   */
  private tellAgent(agentId: string, text: string): void {
    if (!agentId || agentId === ROOT_ID || this.ending || typeof text !== 'string' || !text) return
    let notes = this.agentNotes.get(agentId)
    if (!notes) {
      if (this.agentNotes.size >= AGENT_NOTES_AGENTS_MAX) this.agentNotes.delete(this.agentNotes.keys().next().value!)
      notes = []
      this.agentNotes.set(agentId, notes)
    }
    if (notes.length >= AGENT_NOTES_PER_AGENT) notes.shift()
    const note = text.slice(0, AGENT_NOTE_MAX_CHARS)
    notes.push(note)
    if (this.agents.has(agentId)) this.transcript(agentId, { kind: 'system', text: note }, { source: 'harness' })
  }

  /** Remember `toolUseId` as one a task_notification may end `agentId` under (bounded per agent and in all). */
  private noteReportEndId(agentId: string, toolUseId: string): void {
    let ids = this.reportEndIds.get(agentId)
    if (!ids) {
      if (this.reportEndIds.size >= TOOL_USE_BY_TASK_MAX) this.reportEndIds.delete(this.reportEndIds.keys().next().value!)
      ids = new Set()
      this.reportEndIds.set(agentId, ids)
    }
    if (ids.size >= REPORT_END_IDS_PER_AGENT) ids.delete(ids.values().next().value!)
    ids.add(toolUseId)
  }

  /** The spawn's Agent tool_use id for `agentId` once its task_started is handled, or undefined after `ms`. */
  private waitTaskStarted(agentId: string, ms: number): Promise<string | undefined> {
    const known = this.toolUseByTask.get(agentId)
    if (known) return Promise.resolve(known)
    return new Promise((resolve) => {
      const list = this.taskStartWaiters.get(agentId) ?? []
      const done = (toolUseId: string | undefined): void => {
        clearTimeout(timer)
        resolve(toolUseId)
      }
      const timer = setTimeout(() => {
        const rest = (this.taskStartWaiters.get(agentId) ?? []).filter((w) => w !== done)
        if (rest.length) this.taskStartWaiters.set(agentId, rest)
        else this.taskStartWaiters.delete(agentId)
        resolve(undefined)
      }, ms)
      list.push(done)
      this.taskStartWaiters.set(agentId, list)
    })
  }

  /** task_started linked `agentId` to its Agent call: remember it and wake the SubagentStart hooks waiting for it. */
  private linkTask(agentId: string, toolUseId: string): void {
    // Bounded: the newest links are kept (a SubagentStart follows its task_started within moments).
    this.toolUseByTask.delete(agentId)
    if (this.toolUseByTask.size >= TOOL_USE_BY_TASK_MAX) this.toolUseByTask.delete(this.toolUseByTask.keys().next().value!)
    this.toolUseByTask.set(agentId, toolUseId)
    const waiters = this.taskStartWaiters.get(agentId)
    this.taskStartWaiters.delete(agentId)
    for (const w of waiters ?? []) w(toolUseId)
  }

  /**
   * A Read by `agentId` reached its PostToolUse (the CLI ran it, so its own deny and ask rules let it through): when the
   * response holds the whole file as text (completeReadText), keep that text for the context pack, keyed by the path as
   * written resolved lexically against `cwd` and by the file's real path now. Nothing else is read from the file.
   */
  private noteRead(agentId: string, toolInput: unknown, response: unknown, cwd: string): void {
    const text = completeReadText(response)
    if (text === undefined) return
    const fp = toolInput && typeof toolInput === 'object' ? (toolInput as { file_path?: unknown }).file_path : undefined
    if (typeof fp !== 'string' || !fp || fp.includes('\0')) return
    const abs = isAbsolute(fp) ? resolve(fp) : resolve(cwd, fp)
    let real = abs
    try {
      real = realpathSync.native(abs)
    } catch {
      /* gone already: the lexical spelling stands for it */
    }
    this.readTexts.record(agentId, [abs, real], { text, real })
  }

  /**
   * Context pack (split-execution 3.2) for a spawn whose brief ends with a `Files:` line, built now (spawn time) from
   * the texts the spawning agent's own complete Reads returned this session (buildContextPackFromTexts: no file system
   * read; the CLI's own Read deny and ask rules, project settings and managed policy, are unknown to the harness, and a
   * file they stopped was never read), with Codex's limits plus the CLI's inline limit for hook context. Relative paths resolve from the
   * hook's cwd (`relativeFrom`), never a root: the roots are the folders the harness knows (the project, the caller's
   * working folder as the harness tracks it, where the report starts and its worktree is cut from, allowed and
   * reference folders). A role without the Read tool gets no pack. Kept until SubagentStart.
   */
  private preparePack(toolUseId: string, target: Role, files: string[], relativeFrom: string, callerId: string): void {
    const { paths, unavailable } = readControlProtectedPaths(this.ctx.controlProtectedPaths?.bind(this.ctx))
    const agentType = target.slug
    const pack = buildContextPackFromTexts(files, {
      callerCwd: relativeFrom,
      readRoots: contextPackRoots(this.ctx, [this.agentCwd(callerId)]),
      protectedPaths: paths,
      pathsUnavailable: unavailable,
      refuseAll: contextPackRefusal(this.ctx.run, this.isSetup) ?? (target.tools.includes('Read') ? undefined : `${target.name} has no Read tool`),
      blockMaxChars: CLAUDE_HOOK_CONTEXT_INLINE_MAX,
      lookup: (abs) => this.readTexts.get(callerId, abs)
    })
    let settle: (ok: boolean) => void = () => {}
    const done = new Promise<boolean>((resolve) => (settle = resolve))
    // A pack holds up to 10,000 characters; only the newest spawns are kept (an older one is never delivered).
    if (this.spawnPacks.size >= 50) {
      const [oldest, entry] = this.spawnPacks.entries().next().value!
      this.spawnPacks.delete(oldest)
      entry.settle(false)
    }
    this.spawnPacks.set(toolUseId, { agentType, pack, block: contextPackBlock(pack), delivered: false, done, settle })
  }

  /**
   * SubagentStart: the context pack block of the spawn that started `agentId`, once. The link is task_started's (agent
   * id -> tool_use_id, exact for parallel spawns); when the hook comes first it waits for it, only while a pack for this
   * role is pending.
   */
  private async packAtStart(agentId: string, agentType: string): Promise<string | undefined> {
    if (!this.spawnPacks.size) return undefined
    let toolUseId = this.toolUseByTask.get(agentId)
    if (!toolUseId) {
      if (![...this.spawnPacks.values()].some((p) => !p.delivered && p.agentType === agentType)) return undefined
      toolUseId = await this.waitTaskStarted(agentId, SPAWN_LINK_WAIT_MS)
    }
    const entry = toolUseId ? this.spawnPacks.get(toolUseId) : undefined
    if (!entry) {
      if (!toolUseId) this.log('warn', `Could not link the start of ${agentType} to its spawn; files named in its brief were not inlined.`)
      return undefined
    }
    if (entry.delivered) return undefined
    entry.delivered = true
    entry.settle(true)
    if (entry.block) this.log('info', `Inlined ${entry.pack.files.length} file${entry.pack.files.length === 1 ? '' : 's'} (${entry.block.length} characters) into the start of ${agentType}.`)
    return entry.block || undefined
  }

  /**
   * The Agent call's PostToolUse line about its context pack (contextPackResultLine), or '' when the brief named no
   * files. Waits briefly for the SubagentStart that delivers it (a background launch's PostToolUse follows it at once);
   * a pack that never reached the report is reported as not inlined.
   */
  private async packResultLine(toolUseId: string): Promise<string> {
    const entry = this.spawnPacks.get(toolUseId)
    if (!entry) return ''
    let timer: ReturnType<typeof setTimeout> | undefined
    const delivered = entry.delivered || (await Promise.race([entry.done, new Promise<boolean>((r) => (timer = setTimeout(() => r(false), SPAWN_LINK_WAIT_MS + 500)))]))
    if (timer) clearTimeout(timer)
    this.spawnPacks.delete(toolUseId)
    if (delivered) return contextPackResultLine(entry.pack)
    const lost = entry.pack.files.map((f) => ({ path: f.path, reason: "it could not be attached to the report's start" }))
    return contextPackResultLine({ files: [], skipped: [...lost, ...entry.pack.skipped] })
  }

  /**
   * The one-report-and-waiting note (waitingNote.ts, split-execution 3.6) for a background spawn by the root, at most
   * once per run. Only on a background launch: a foreground spawn's PostToolUse fires when its report is back.
   */
  private waitingNoteFor(toolUseId: string): string | undefined {
    const meta = this.spawnMeta.get(toolUseId)
    if (!meta) return undefined
    // noteBackgroundLaunch ran first, so the launched report is in backgroundReports under this call.
    const agentId = [...this.backgroundReports].find(([, t]) => t === toolUseId)?.[0]
    const running = [...this.agents.values()].filter((a) => a.id !== ROOT_ID && a.state !== 'done' && a.state !== 'error')
    const ids = new Set(running.map((a) => a.id))
    const rootReports = new Set(running.filter((a) => a.parentId === ROOT_ID).map((a) => a.id))
    if (agentId) {
      ids.add(agentId)
      rootReports.add(agentId)
    }
    for (const b of this.bridgedLive.values()) {
      ids.add(b.agentId)
      if (!b.parentAgentId || b.parentAgentId === ROOT_ID) rootReports.add(b.agentId)
    }
    // The new report's own row may not be recorded yet: its plan step counts as bound to it.
    const assignments = [...(this.ctx.getStaffing?.()?.assignments ?? [])]
    if (meta.stepId && agentId && !assignments.some((a) => a.agentId === agentId)) assignments.push({ roleId: meta.roleId, agentId, stepId: meta.stepId } as StaffingAssignment)
    const note = waitingNote({
      callerIsRoot: meta.byRoot,
      callerRunningReports: rootReports.size,
      spawnedRoleId: meta.roleId,
      requiredRoleIds: this.startObligations[this.rootId] ?? [],
      plan: this.ctx.getPlan(),
      assignments,
      runningAgentIds: ids,
      shown: this.waitingNoteShown,
      excludedRun: waitingNoteExcluded(this.ctx.run, this.isSetup)
    })
    if (note) this.waitingNoteShown = true
    return note
  }

  /** Exec settlement: adapter-internal activity (a listener's throw never breaks the session). */
  private noteActivity(reason: ExecActivityReason): void {
    try {
      this.ctx.noteActivity?.(reason)
    } catch {
      /* ignore */
    }
  }

  /**
   * A root turn ended (any outcome): count it and tell RunManager BEFORE run.status 'idle' is emitted (cli-spec
   * 6.2(2)). Returns the new generation; the caller hands it to the continuation driver (turnEnded or skipTurn).
   */
  private reportRootTurnEnd(e: Omit<RootTurnEnd, 'turnGen'>): number {
    this.turnInFlight = false
    // A report that finished during this turn is handed back in the next one, which the SDK starts after this result.
    if (this.handBackSince !== undefined) this.handBackSince = Date.now()
    this.rootTurnGen += 1
    const turnGen = this.rootTurnGen
    try {
      this.ctx.onRootTurnEnded?.({ turnGen, ...e })
    } catch (err) {
      this.log('warn', `Root turn end listener failed: ${(err as Error)?.message ?? String(err)}`)
    }
    return turnGen
  }

  private transcript(agentId: string, block: TranscriptBlock, opts?: { source?: 'harness' }): void {
    this.emit({
      type: 'transcript',
      runId: this.ctx.run.id,
      entry: { id: newId('t'), agentId, at: Date.now(), block, ...(opts?.source ? { source: opts.source } : {}) }
    })
  }

  private upsert(agent: AgentInstance): void {
    this.agents.set(agent.id, agent)
    this.emit({ type: 'agent.upsert', runId: this.ctx.run.id, agent: { ...agent, ...(agent.usage ? { usage: structuredClone(agent.usage) } : {}) } })
  }

  private ensureAgent(id: string, init?: Partial<AgentInstance>): AgentInstance {
    let a = this.agents.get(id)
    if (!a) {
      const slug = init?.roleSlug ?? 'general-purpose'
      const role = this.roleOfSlug(slug)
      a = {
        id,
        roleId: role?.id ?? null,
        roleSlug: slug,
        name: role?.name ?? slug,
        parentId: id === ROOT_ID ? null : ROOT_ID,
        spawnToolUseId: null,
        state: 'starting',
        activity: 'Starting…',
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        startedAt: Date.now(),
        ...init
      }
      if (id !== ROOT_ID) this.noteReportModes(id, this.modesInForce(), this.parentModes(a.parentId))
      this.upsert(a)
    }
    return a
  }

  /**
   * Every permission mode that may be in force for a report starting now: the run's mode as RunManager holds it, the
   * mode the current query was built with, the mode last applied live, a change in flight and a session accept-edits
   * grant. Over-counting is the safe direction: a mode listed here only makes a later narrowing report it unchanged.
   */
  private modesInForce(): PermissionMode[] {
    const modes = new Set<PermissionMode>([this.ctx.project.permissionMode])
    if (this.queryMode) modes.add(this.queryMode)
    if (this.liveMode) modes.add(this.liveMode)
    if (this.pendingMode) modes.add(this.pendingMode)
    if (this.acceptEditsGranted) modes.add('acceptEdits')
    return [...modes]
  }

  /** A parent report's recorded modes (a nested report may inherit its spawner's mode, review M1b); none for the root. */
  private parentModes(parentId: string | null | undefined): PermissionMode[] | undefined {
    return parentId && parentId !== ROOT_ID ? this.reportModes.get(parentId) : undefined
  }

  /** Add modes to what a report may run under (never removes one). */
  private noteReportModes(id: string, ...lists: (readonly PermissionMode[] | undefined)[]): void {
    const modes = new Set<PermissionMode>(this.reportModes.get(id) ?? [])
    for (const l of lists) for (const m of l ?? []) modes.add(m)
    this.reportModes.set(id, [...modes])
  }

  private setState(id: string, state: AgentInstance['state'], activity?: string): void {
    // A background report the harness stopped stays settled, even if the CLI lets its last calls through.
    if (this.stoppedBackground.has(id)) return
    const a = this.ensureAgent(id)
    a.state = state
    if (activity !== undefined) a.activity = activity
    if (state === 'done' || state === 'error') a.endedAt = Date.now()
    this.upsert(a)
  }

  private countAssistantTurn(a: AgentInstance, id: string): void {
    const turnId = `${a.id}:${id}`
    if (this.turnIds.has(turnId)) return
    this.turnIds.add(turnId)
    countUsage(a, 'turns')
  }

  private recordMessageUsage(a: AgentInstance | undefined, parentToolId: string | null, id: string, sample: ClaudeTokenSample): boolean {
    if (!a) {
      if (!parentToolId) return false
      const pending = this.pendingWorkerUsage.get(parentToolId) ?? new Map<string, ClaudeTokenSample>()
      if (mergeClaudeTokenSample(pending, id, sample)) {
        this.pendingWorkerUsage.set(parentToolId, pending)
        if (this.proxyMetered()) this.emitPricedTotal()
      }
      return false
    }
    const samples = this.usageByMessage.get(a.id) ?? new Map<string, ClaudeTokenSample>()
    if (a.id === ROOT_ID) {
      if (samples.has(id) && !this.rootUsageMessages.has(id)) return false
      this.rootUsageMessages.add(id)
    }
    if (!mergeClaudeTokenSample(samples, id, sample)) return false
    this.usageByMessage.set(a.id, samples)
    this.syncModelUsage(a, samples)
    if (this.costRates || this.litellmPricing()) a.costUsd = this.agentCost(samples.values())
    if (this.proxyMetered()) this.emitPricedTotal()
    return true
  }

  private attachPendingWorkerUsage(parentToolId: string, agent: AgentInstance): void {
    this.workerUsageOwners.set(parentToolId, agent.id)
    const pending = this.pendingWorkerUsage.get(parentToolId)
    if (!pending) return
    this.pendingWorkerUsage.delete(parentToolId)
    const samples = this.usageByMessage.get(agent.id) ?? new Map<string, ClaudeTokenSample>()
    for (const [id, sample] of pending) {
      mergeClaudeTokenSample(samples, id, sample)
      if (sample.assistant) this.countAssistantTurn(agent, id)
    }
    this.usageByMessage.set(agent.id, samples)
    this.syncModelUsage(agent, samples)
    if (this.costRates || this.litellmPricing()) agent.costUsd = this.agentCost(samples.values())
    // Publish the pending subtotal's removal before the caller publishes the worker's updated usage.
    if (this.proxyMetered()) this.emitPricedTotal()
  }

  private recordStreamUsage(msg: SDKPartialAssistantMessage, agentId: string | undefined): void {
    const event = msg.event
    const lane = msg.parent_tool_use_id ?? agentId ?? ROOT_ID
    const a = agentId ? this.agents.get(agentId) : undefined
    if (event.type === 'message_start') {
      const mix = claudeTokenMix(event.message.usage ?? {})
      const { id, model } = event.message
      this.usageStreams.set(lane, { messageId: id, model, mix })
      // A cut response may never emit a delta. The start still reports the worker's input spend.
      if (lane !== ROOT_ID && this.recordMessageUsage(a, msg.parent_tool_use_id, id, { model, mix }) && a) this.upsert(a)
    } else if (event.type === 'message_delta') {
      const current = this.usageStreams.get(lane)
      if (!current) return
      current.mix = claudeTokenMix(event.usage, current.mix)
      const changed = this.recordMessageUsage(a, msg.parent_tool_use_id, current.messageId, { model: current.model, mix: current.mix })
      if (changed && a) this.upsert(a)
    } else if (event.type === 'message_stop') {
      this.usageStreams.delete(lane)
    }
  }

  /** The result's per-turn main-loop usage can fill missing root tokens when the turn used one known model. */
  private reconcileRootUsage(usage: ClaudeTokenFields | undefined, resultId: string): void {
    if (this.usageResults.has(resultId)) return
    this.usageResults.add(resultId)
    const samples = this.usageByMessage.get(ROOT_ID)
    const turn = samples ? sumByModel([...this.rootUsageMessages].map((id) => samples.get(id)!), null) : undefined
    this.rootUsageMessages.clear()
    this.usageStreams.delete(ROOT_ID)
    if (!samples || !turn || turn.size !== 1 || !usage) return
    const entry = turn.entries().next()
    if (entry.done) return
    const [model, observed] = entry.value
    if (model === 'unknown') return
    const total = claudeTokenMix(usage, observed.mix)
    const mix: TokenMix = {
      input: total.input - observed.mix.input,
      output: total.output - observed.mix.output,
      cacheRead: total.cacheRead - observed.mix.cacheRead,
      cacheCreation: total.cacheCreation - observed.mix.cacheCreation
    }
    if (weighted(mix) > 0) samples.set(`result:${resultId}`, { model, mix })
  }

  /** Refresh token totals and split SDK cost using the cumulative result's per-model effective rates. */
  private apportionCost(modelUsage: Record<string, ModelUsage> | undefined): void {
    const rates = ratesFromModelUsage(modelUsage)
    if (rates) {
      // After a reset the SDK lists only the new conversation's models. Earlier usage is still part of this run.
      this.costRates = this.costRates
        ? { byModel: new Map([...this.costRates.byModel, ...rates.byModel]), blended: rates.blended }
        : rates
    }
    for (const [agentId, perAgent] of this.usageByMessage) {
      const a = this.agents.get(agentId)
      if (!a) continue
      const cost = this.agentCost(perAgent.values())
      const before = JSON.stringify(a.usage?.models)
      this.syncModelUsage(a, perAgent)
      if (Math.abs(cost - a.costUsd) < 1e-9 && before === JSON.stringify(a.usage?.models)) continue
      a.costUsd = cost
      this.upsert(a)
    }
  }

  /**
   * Report the agent's per-model token sums. providerCostUsd is only the CLI/SDK-derived cost (costRates); a model
   * priced from LiteLLM's catalog gets none, RunManager prices it from RunConnection.pricing.
   */
  private syncModelUsage(a: AgentInstance, perAgent: Map<string, ClaudeTokenSample>): void {
    const pricing = this.litellmPricing()
    for (const [model, e] of sumByModel(perAgent.values(), this.costRates, a.model)) {
      const cost = pricing && priceFor(pricing, model) ? undefined : e.costUsd ?? undefined
      setModelTokens(a, model, { input: e.mix.input, output: e.mix.output, cacheRead: e.mix.cacheRead, cacheWrite: e.mix.cacheCreation }, cost)
    }
  }

  /** Per-token prices when this run goes through a proxy with a priced catalog, else undefined (keyed on pricing, not the id). */
  private litellmPricing() {
    const c = this.ctx.connection
    return c && !isBuiltinConnectionId(c.connection) ? c.pricing : undefined
  }

  private proxyMetered() {
    const c = this.ctx.connection
    return !!c && !isBuiltinConnectionId(c.connection) && (!!c.pricing || !!this.ctx.pendingWorkerPrice)
  }

  /**
   * Cost of an agent's messages. With LiteLLM pricing each message is priced from its model's per-token price;
   * a model without a price falls back to the CLI-derived rates, else 0. Otherwise the CLI rates apply.
   */
  private agentCost(messages: Iterable<ClaudeTokenSample>): number {
    const pricing = this.litellmPricing()
    if (!pricing) return this.costRates ? costOf(messages, this.costRates) : 0
    let usd = 0
    for (const m of messages) {
      const price = priceFor(pricing, m.model)
      if (price) usd += costFromPrice(m.mix, price)
      else if (this.costRates) usd += weighted(m.mix) * rateFor(this.costRates, m.model)
    }
    return usd
  }

  /** Unmapped worker spend is priced only from its actual model; a blended SDK rate cannot identify the cost. */
  private emitPricedTotal(cliFallback = 0): void {
    let total = 0
    for (const perAgent of this.usageByMessage.values()) total += this.agentCost(perAgent.values())
    const pricing = this.litellmPricing()
    let pendingUsd = 0
    let pendingPartial = false
    for (const samples of this.pendingWorkerUsage.values()) {
      for (const { model, mix } of samples.values()) {
        const tokens = weighted(mix)
        if (!(tokens > 0)) continue
        const price = priceFor(pricing, model)
        const rate = model ? this.costRates?.byModel.get(model) : undefined
        if (this.ctx.pendingWorkerPrice && this.ctx.connection) {
          let charge:number|null=null
          if (model) {
            try {
              charge=this.ctx.pendingWorkerPrice(this.ctx.connection.connection,model,{
                input:mix.input,output:mix.output,cacheRead:mix.cacheRead,cacheWrite:mix.cacheCreation
              },!price && rate!==undefined ? tokens*rate : undefined)
            } catch { /* Missing pricing must stop a capped run. */ }
          }
          if (charge === null || !Number.isFinite(charge) || charge < 0) pendingPartial=true
          else pendingUsd+=charge
        } else if (price) pendingUsd += costFromPrice(mix, price)
        else if (rate !== undefined) pendingUsd += tokens * rate
        else pendingPartial = true
      }
    }
    total += pendingUsd
    if (!(total > 0)) total = cliFallback
    // When the host has already priced outstanding samples, that price
    // wins over a CLI estimate including the same samples.
    const proxyResultUsd = !pricing && !pendingUsd && cliFallback > 0 ? cliFallback : undefined
    if (proxyResultUsd === undefined && total <= this.lastPricedTotal + 1e-12 && pendingUsd === this.lastUnattributedCost.usd &&
      pendingPartial === this.lastUnattributedCost.partial) return
    this.lastPricedTotal = Math.max(this.lastPricedTotal, total)
    this.lastUnattributedCost = { usd: pendingUsd, partial: pendingPartial }
    this.emit({ type: 'run.cost', runId: this.ctx.run.id, totalCostUsd: this.lastPricedTotal,
      ...(proxyResultUsd ? {proxyResultUsd} : {}),
      unattributedCostUsd: pendingUsd, unattributedCostPartial: pendingPartial })
  }

  /** Required delegation: `target` is an obligation of `caller`, or has obligations itself (run-start roles, strict mode). */
  private receiptBearingSpawn(caller: Role | undefined, target: Role): boolean {
    if (!this.ctx.delegation) return false
    // As the run started: an org change never adds or drops an obligation in this run.
    const obligations = this.startObligations
    return (!!caller && !!obligations[caller.id]?.includes(target.id)) || (obligations[target.id]?.length ?? 0) > 0
  }

  /**
   * delegate_agent background: true runs in the foreground (and says why) unless the caller is the orchestrator (harness
   * messages reach only the root) and the report is no required delegation (its receipt needs the tool result).
   */
  private backgroundBlocker(caller: HarnessToolCaller, roleId: string): string | undefined {
    if (caller.agentId !== undefined && caller.agentId !== ROOT_ID) return 'only the orchestrator can delegate in the background'
    // The caller is a first-in-first-out guess: no agent id is the root only while no report that may delegate is live.
    if (caller.agentId === undefined) {
      const spawnerLive = [...this.agents.values()].some((a) => a.id !== ROOT_ID && a.state !== 'done' && a.state !== 'error' && !!a.roleId && !!this.roleOfId(a.roleId)?.canSpawn)
      if (spawnerLive) return 'the caller could not be confirmed as the orchestrator'
    }
    const target = this.ctx.roles.find((r) => r.id === roleId)
    if (target && this.receiptBearingSpawn(this.root, target)) return 'required delegations run in the foreground'
    return undefined
  }

  /** The controller authorized a ready specialist. The host owns reservation and provider start. */
  private async launchSpecialist(launch: SpecialistLaunch): Promise<void> {
    const dispatch = this.ctx.dispatchSpecialist
    const runStatus = this.ctx.run.status
    if (!dispatch || this.ending || this.abort.signal.aborted || this.held || this.interruptPending || this.capTripped || this.limited || this.authFailed ||
        runStatus === 'stopping' || runStatus === 'finished' || runStatus === 'paused' || runStatus === 'error' ||
        this.ctx.autoContinue === false || this.ctx.callerCurrent?.(ROOT_ID) === false || !this.agents.has(ROOT_ID) || this.ctx.pendingInteractions()) {
      throw new Error('Specialist launch is unavailable while the run is held or stopping.')
    }
    const planRefusal = this.ctx.planSpawnRefusal?.()
    if (planRefusal) throw new Error(planRefusal)
    if (this.ctx.getPlan()?.status !== 'active') throw new Error('Specialists need an active plan.')
    const root = this.ctx.roles.find((role) => role.id === this.rootId && role.reportsTo === null)
    const target = this.ctx.roles.find((role) => role.id === launch.roleId && role.slug === launch.role)
    if (!target || !root?.canSpawn || !root.spawnable.includes(target.id)) {
      throw new Error('The run lead no longer has access to this specialist profile.')
    }

    return new Promise<void>((resolve, reject) => {
      let report: BackgroundReport | undefined
      let ended = false
      const finish = (result: BridgeSpawnResult) => {
        if (ended) return
        ended = true
        if (!report) {
          reject(new Error(result.ok ? 'The specialist finished without registering a worker.' : redactSecrets(result.text, this.secrets)))
          return
        }
        this.backgroundEnded(report, result, bridgedResultText(result, report.roleName))
      }
      const failed = (error: unknown) => {
        const text = redactSecrets(error instanceof Error ? error.message : 'The specialist could not start.', this.secrets)
        finish({ agentId: report?.agentId ?? '', handle: report?.handle ?? launch.handle, ok: false, text })
      }
      try {
        void dispatch({
          role: target.id, brief: launch.marker, name: launch.handle, description: launch.name,
          parentAgentId: ROOT_ID, parentRoleId: root.id,
          onStarted: ({ agentId, handle }) => {
            if (ended || report) return
            report = { agentId, handle, roleName: launch.name, parentAgentId: ROOT_ID }
            this.bridgedLive.set(agentId, report)
            resolve()
            this.noteActivity('subagent')
          }
        }, () => this.planGuardSteers()).then(finish, failed).catch(() => this.log('warn', 'Could not deliver a specialist result.'))
      } catch (error) {
        failed(error)
      }
    })
  }

  /**
   * A background bridged report ended: it stops counting as live and its result (bridgedResultText) goes to the
   * orchestrator as a harness message. While the run is held (interrupt, window cap) or when the harness stopped the
   * child (an interrupt stops bridged reports before the session's own interrupt lands), the result waits for the
   * user's next message instead of starting a turn. Once the session is ending nothing is delivered.
   */
  private backgroundEnded(report: BackgroundReport, result: BridgeSpawnResult, text: string): void {
    this.bridgedLive.delete(report.agentId)
    this.lastBridgedEndedAt = Date.now()
    this.noteActivity('report')
    if (this.ending || this.abort.signal.aborted) {
      this.log('info', `Bridged report ${report.handle} ended after the session stopped; its report was not delivered.`)
      return
    }
    const message = `Harness: ${text}`
    const summary = result.stopped ? `${report.handle} was stopped.` : result.ok ? `${report.handle} reported back.` : `${report.handle} failed.`
    if (result.stopped || this.held || this.capTripped || this.limited) this.holdNotice(message, summary)
    else {
      const hint = report.parentAgentId === ROOT_ID && this.ctx.sessionLoop?.reportHint?.(report.agentId)
      this.notifyOrchestrator(hint ? `Harness: ${hint}\n\n${message}` : message, 'Reading a report…', { summary })
      if (result.ok) this.ctx.delegation?.delivered(report.agentId)
    }
  }

  /** RuntimeSession.nudge: the root's one delegation correction. A harness message, never counted as an auto-continue. */
  async nudge(text: string): Promise<void> {
    this.notifyOrchestrator(text, 'Reading a harness reminder…')
  }

  /** Queue a harness message for the orchestrator; it starts a new turn if the orchestrator is idle. */
  private notifyOrchestrator(
    text: string,
    activity = 'Integrating a report…',
    opts: { transcript?: boolean; summary?: string; nudge?: boolean; restart?: boolean } = {}
  ): void {
    // Notices about the user's own changes waiting for the next message ride on this one (their rows are written). A
    // restart notice is re-sent by a retried restart without them, so they wait for the next message instead.
    const host = opts.restart ? [] : this.hostNotices.splice(0)
    const compose = (notes: string[]) => (notes.length ? `${notes.join('\n\n')}\n\n---\n${text}` : text)
    const content = compose(host)
    const message: SDKUserMessage = { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null }
    if (host.length) this.noteCarriers.set(message, { notes: host, rebuild: compose })
    // A plan nudge carrying host notices is no longer only a nudge: a held run keeps it for the user's next message.
    this.harnessMessages.set(message, { nudge: !!opts.nudge && !host.length, text: content, ...(opts.restart ? { restart: true } : {}) })
    this.pushInput(message)
    this.noteActivity('message')
    if (opts.transcript !== false) {
      this.transcript(ROOT_ID, { kind: 'system', text: opts.summary ?? text, ...(opts.summary ? { detail: text } : {}) }, { source: 'harness' })
    }
    const root = this.agents.get(ROOT_ID)
    if (root && (root.state === 'idle' || root.state === 'done')) this.setState(ROOT_ID, 'thinking', activity)
  }

  /**
   * Push to the current input stream; before the query's init the message is also kept for a restart replay (N2).
   * Only a user's message marks a root turn in flight at once (review M4): a harness notice counts as a turn once the
   * query's init for it arrives, so a notice the SDK drops leaves turnInFlight clear (an interrupt then is not taken
   * for that turn's end). The root shows 'thinking' meanwhile; RunManager's stall watchdog ceiling
   * (EXEC_STALL_BUSY_ROUNDS) ends an exec run that stays busy with no activity.
   */
  private pushInput(message: SDKUserMessage, opts: { userTurn?: boolean } = {}): void {
    if (opts.userTurn) this.turnInFlight = true
    this.input.push(message)
    if (!this.queryInitSeen) this.preInit.push(message)
    // The CLI reads queued input only at the root's next tool round: a foreground shell call must not hold it back.
    this.backgroundRootShells()
  }

  /**
   * A message was queued for the root (user send, peer message, harness notice): move each of the root's foreground
   * shell calls to the background so the message is read now rather than when the command returns or times out.
   * Query.backgroundTasks(toolUseId) (sdk.d.ts, typings only, not checked live) makes that call return at once with a
   * "running in the background" tool_result; the command continues as a task (task_started is already counted in
   * backgroundTasks, its task_notification ends it). Always by id: a call without one would also background the
   * root's foreground Agent calls, which required delegation and receipt-bearing spawns rely on. Never awaited and
   * never throws: a rejection or false is logged and the message stays queued as before.
   */
  private backgroundRootShells(): void {
    for (const [id, state] of this.rootShellCalls) if (state === undefined || state === 'wanted') this.backgroundRootShell(id)
  }

  private backgroundRootShell(toolUseId: string): void {
    const q = this.q as Partial<Query> | undefined
    if (typeof q?.backgroundTasks !== 'function') return
    this.rootShellCalls.set(toolUseId, 'asking')
    let request: Promise<boolean>
    try {
      request = q.backgroundTasks.call(this.q, toolUseId)
    } catch (e) {
      request = Promise.reject(e)
    }
    request.then(
      (moved) => {
        if (moved) {
          if (this.rootShellCalls.has(toolUseId)) this.rootShellCalls.set(toolUseId, 'done')
          this.harnessBackgroundedShells.add(toolUseId)
          this.log('info', 'A shell command was moved to the background so the orchestrator can read a new message.')
          return
        }
        // Finished in the meantime: nothing to do. Still running: not registered as a task yet, retried at its task_started.
        if (!this.rootShellCalls.has(toolUseId)) {
          this.rootShellTasks.delete(toolUseId)
          return
        }
        this.rootShellCalls.set(toolUseId, 'wanted')
        this.log('warn', 'A running shell command could not be moved to the background yet; the new message waits for it.')
      },
      (e: unknown) => {
        if (this.rootShellCalls.has(toolUseId)) this.rootShellCalls.set(toolUseId, 'failed')
        else this.rootShellTasks.delete(toolUseId)
        this.log('warn', `Could not move a running shell command to the background; the new message waits for it: ${e instanceof Error ? e.message : String(e)}`)
      }
    )
  }

  /**
   * An interrupt stops the shell commands the harness backgrounded (as it would have stopped them in the foreground);
   * commands the agent itself started in the background are left as before.
   */
  private stopHarnessBackgroundedShells(): void {
    const q = this.q as Partial<Query> | undefined
    for (const toolUseId of [...this.harnessBackgroundedShells]) {
      this.harnessBackgroundedShells.delete(toolUseId)
      const taskId = this.rootShellTasks.get(toolUseId)
      if (!taskId || !this.backgroundTasks.has(taskId)) continue
      if (typeof q?.stopTask === 'function') {
        void q.stopTask.call(this.q, taskId).catch((e: Error) => this.log('warn', `Could not stop a backgrounded shell command: ${e.message}`))
      }
    }
  }

  /** A subagent's SubagentHandback delivered its report: kept until its SubagentStop (newest wins; the map stays bounded). */
  private noteHandback(agentId: string, message: string): void {
    this.handbacks.delete(agentId)
    if (this.handbacks.size >= HANDBACK_CAPTURE_LIMIT) this.handbacks.delete(this.handbacks.keys().next().value!)
    this.handbacks.set(agentId, message)
  }

  /**
   * The provisional delegation check for a subagent's SubagentHandback: the wait or correction text when its required
   * reports are missing (the call is then denied and the agent keeps going), else undefined (allow and fail are decided
   * at SubagentStop, which records the verdict).
   */
  private handbackDenial(agentId: string, agentType: string | undefined, toolInput: unknown): string | undefined {
    const gate = this.ctx.delegation
    if (!gate) return undefined
    const message = ((toolInput ?? {}) as { message?: unknown }).message
    const decision = gate.completion(agentId, { canCorrect: true, canWait: true, reportText: typeof message === 'string' ? message : '', provisional: true })
    if ((decision.action !== 'wait' && decision.action !== 'correct') || !decision.text) return undefined
    const a = this.ensureAgent(agentId, { roleSlug: agentType })
    this.transcript(a.id, { kind: 'system', text: decision.text }, { source: 'harness' })
    this.log('info', `${a.name}: ${decision.action === 'wait' ? 'told to wait for its required reports' : 'corrected: required reports are missing'} before handing back.`)
    return decision.text
  }

  /** An agent called SendMessage: draw it on the canvas and keep a copy in the sender's transcript. */
  private onAgentMessage(fromId: string, toolInput: Record<string, unknown>, toolUseId?: string): void {
    const m = mapSendMessage(fromId, toolInput, this.agents.values())
    if (!m) return
    // A SendMessage to a finished report resumes it; its activation's notification may come under this call.
    if (toolUseId && m.to && m.to !== ROOT_ID && this.agents.has(m.to)) this.noteReportEndId(m.to, toolUseId)
    // The CLI resumes a stopped report with a message sent to it: it is not finished until it runs or the wait passes.
    if (m.to && m.to !== ROOT_ID && m.to !== fromId && this.stoppedReports.has(m.to) && !this.stoppedBackground.has(m.to)) this.startResumeWait(m.to, 'message')
    this.emit({ type: 'agent.message', runId: this.ctx.run.id, ...m })
    this.transcript(fromId, { kind: 'system', text: messageTranscriptText(m) })
  }

  /** Pop the issuer of a pending call. With an agent id, removes that agent's entry; otherwise the oldest. */
  private takeIssuer(key: string, agentId?: string): string | undefined {
    const queue = this.pendingPermissionIssuers.get(key)
    if (!queue?.length) return undefined
    const idx = agentId ? queue.indexOf(agentId) : 0
    if (idx === -1) return undefined
    const [issuer] = queue.splice(idx, 1)
    if (!queue.length) this.pendingPermissionIssuers.delete(key)
    return issuer
  }

  private reportedAgentId(msg: { agent_id?: string; parent_tool_use_id: string | null }): string | undefined {
    if (msg.agent_id) return msg.agent_id
    if (msg.parent_tool_use_id) return this.taskByToolUse.get(msg.parent_tool_use_id) ?? this.workerUsageOwners.get(msg.parent_tool_use_id)
    return ROOT_ID
  }

  private resolveAgentId(msg: { agent_id?: string; parent_tool_use_id: string | null }): string {
    return this.reportedAgentId(msg) ?? ROOT_ID
  }

  // ---------- subscription usage ----------

  private startUsagePolling(): void {
    if (this.usageTimer) return
    if (this.authMode === 'apiKey') {
      // API keys have no plan windows; say so once so the meter can show it.
      if (!this.usage) this.applyUsage(mapUsageResponse(null, 'apiKey'))
      return
    }
    void this.pollUsage()
    this.usageTimer = setInterval(() => void this.pollUsage(), USAGE_POLL_MS)
  }

  private stopUsagePolling(): void {
    if (this.usageTimer) clearInterval(this.usageTimer)
    this.usageTimer = null
  }

  /** Ask the SDK for plan usage. The method is experimental: missing or failing means "unavailable", never a run error. */
  private async pollUsage(): Promise<void> {
    let resp: UsageResponseLike | null = null
    try {
      const fn = (this.q as unknown as Record<string, unknown> | undefined)?.[USAGE_METHOD]
      if (typeof fn !== 'function') throw new Error('this SDK has no usage method')
      resp = (await (fn as (o: { skipBehaviors: boolean }) => Promise<unknown>).call(this.q, { skipBehaviors: true })) as UsageResponseLike
    } catch (e) {
      if (!this.usageUnavailableLogged) {
        this.usageUnavailableLogged = true
        this.log('info', `Plan usage is unavailable: ${(e as Error).message}`)
      }
    }
    if (this.ending && !this.usageTimer) return
    const report = mapUsageResponse(resp, this.authMode)
    if (report.available && this.authMode === 'unknown') this.authMode = 'subscription'
    this.applyUsage(mergeUsage(this.usage, report))
  }

  private applyUsage(usage: UsageStatus): void {
    this.usage = usage
    this.emit({ type: 'usage.status', runId: this.ctx.run.id, usage })
    this.checkWindowShare()
    this.planGuardArmed()
  }

  /**
   * Whether the plan guard may steer spawns in this run: never on setup runs, proxies or API keys; otherwise
   * planGuardOf / planGuardEngaged over the latest usage report (probe merged with rate_limit_event). Under 'auto'
   * the first time it engages writes one run log line.
   */
  private planGuardArmed(): boolean {
    if (this.isSetup || usesProxy(this.ctx) || this.authMode === 'apiKey') return false
    const mode = planGuardOf(this.ctx.project)
    if (!planGuardEngaged(mode, this.usage)) return false
    if (mode === 'auto' && !this.planGuardAutoLogged) {
      this.planGuardAutoLogged = true
      const threshold = this.ctx.opusGuardThreshold ?? DEFAULT_OPUS_GUARD
      this.log('info', `Plan guard is automatic and now active: this plan reports a weekly limit, so new deep and top reports move to the everyday tier at ${threshold}% of it.`)
    }
    return true
  }

  /** project.maxWindowShare: interrupt the run once it has used that many points of the five-hour window. */
  private checkWindowShare(): void {
    const cap = this.ctx.project.maxWindowShare
    const util = this.usage?.windows.fiveHour?.utilization
    if (this.isSetup || !cap || typeof util !== 'number') return
    this.share = trackShare(this.share, util)
    if (this.capTripped || !windowShareExceeded(0, shareUsed(this.share), cap)) return
    this.capTripped = true
    const used = Math.round(shareUsed(this.share))
    this.log('warn', `This run used ${used}% of the five-hour usage window (cap ${cap}%); interrupting it.`)
    void this.interrupt()
    const note =
      `[OrgAI harness] The run was interrupted because it used ${used}% of the plan's five-hour usage window, ` +
      `above the project's cap of ${cap}%. Reports in flight may have been cut off. Pick up from where things stand, ` +
      'and keep the remaining work lean.'
    this.pendingCapNote = note
    this.transcript(ROOT_ID, { kind: 'system', text: note }, { source: 'harness' })
    this.setState(ROOT_ID, 'idle', `Stopped: used ${used}% of the five-hour window`)
    this.emit({ type: 'run.status', runId: this.ctx.run.id, status: 'idle' })
  }

  /** The provider rejected a request on a usage limit. The session ends at the next result and the run pauses. */
  private onRateLimited(until: number | undefined, window: string | undefined): void {
    if (this.authMode === 'apiKey') return
    if (!this.limited) {
      this.limited = true
      this.onceAllowances.clear()
      const when = until ? new Date(until).toLocaleString() : 'unknown'
      this.log('warn', `Usage limit reached${window ? ` (${window.replace(/_/g, ' ')} window)` : ''}; resets ${when}. The run pauses and continues then.`)
    }
    this.ctx.rateLimited({ ...(until ? { until } : {}), ...(window ? { window } : {}) })
  }

  /**
   * The plan guard steers new spawns now: armed (planGuardArmed, which writes its one engage line) and the weekly window
   * is over the threshold. staffing.ts resolveStaffing makes the deep/top -> everyday decision from it.
   */
  private planGuardSteers(): boolean {
    return this.planGuardArmed() && shouldSteerToEveryday(this.usage, this.ctx.opusGuardThreshold ?? DEFAULT_OPUS_GUARD)
  }

  /**
   * The tier the root runs on now: its model (the chart's alias, tier name or id, or what switchModel set), else the
   * model the session reported at init. The parentTier of the root's spawns and the tier 'inherit' resolves to; read
   * live by the StaffingBook at every decision.
   */
  private liveRootTier(): ModelTier | undefined {
    return definitionTier(this.root, undefined) ?? modelRefTier(this.agents.get(ROOT_ID)?.model, claudeStaffingTierModels(this.ctx))
  }

  /** The tier of the agent that spawns (the book's, else the root's live tier for a spawn by the root). */
  private parentTierOf(parentAgentId: string | undefined): ModelTier | undefined {
    return parentAgentId ? this.staffingBook.tierOf(parentAgentId) : this.liveRootTier()
  }

  /**
   * The model a spawn's `model: CLAUDE_TIER_ALIAS[tier]` makes the CLI run on this connection, or undefined when the
   * alias would not resolve to a model the connection serves. The connection's ANTHROPIC_DEFAULT_<ALIAS>_MODEL variable
   * when set; else on a proxy the tier's mapped model (the variables come only from that map: without it the CLI would
   * send its own native id to the proxy); else, on the Anthropic connection, the alias itself: without the variable the
   * CLI resolves the alias natively, whatever concrete id the tier map names (a mapped id the session does not carry
   * as a variable is not what runs, so the row must not name it).
   */
  private aliasTarget(tier: ModelTier): string | undefined {
    const alias = CLAUDE_TIER_ALIAS[tier]
    const fromEnv = this.ctx.connection?.env?.[`ANTHROPIC_DEFAULT_${alias.toUpperCase()}_MODEL`]?.trim()
    if (fromEnv) return fromEnv
    if (usesProxy(this.ctx)) return this.ctx.connection?.tierModels?.[tier]?.trim() || undefined
    return alias
  }

  /** The model the root runs on now: its own (switchModel included), else what the session reported at init, else 'inherit'. */
  private liveRootModel(): string {
    const own = this.root.model?.trim()
    if (own && own !== 'inherit' && validModelId(own)) return own
    return this.agents.get(ROOT_ID)?.model?.trim() || 'inherit'
  }

  /**
   * Run staffing for a native spawn that is going to be allowed (orchestration-efficiency 4.3): StaffingBook.decide under
   * the Agent call's tool_use_id, then the call's final `model` and `effort`. Returns what to set and which keys the
   * model wrote that must go.
   * - `model`: CLAUDE_TIER_ALIAS[resolved tier], only when the connection resolves that alias (aliasTarget), when:
   *   the plan guard steered the spawn or an automatic role is moved off the tier its definition runs on
   *   (definitionTier); or an automatic or steered 'inherit' role has a known tier the resolver did not fall back from
   *   (adjustment 'unmapped'), except that a report the root spawns on the root's own live tier gets none. For a spawn
   *   by the root, 'inherit' is the main model under either reading of the SDK typings, so it keeps the root's exact
   *   model (a pinned id included); for a nested spawn it is unverified whether 'inherit' follows the main thread or
   *   the spawning agent, so the alias settles it. Otherwise none, so the definition's model applies. Any other `model`
   *   the call carried is dropped (the SDK rejects a full id; an alias is only a request).
   * - `effort`: an automatic role always runs at an explicit effort, never one the CLI chose (its per-model default or a
   *   project `effortLevel`): the resolved effort, else CLAUDE_SDK_DEFAULT_EFFORT (resolveStaffing already returns the
   *   cap when the role's effort ceiling is below it), written unless the definition carries it (reportEffort). A fixed
   *   role writes none: the definition's effort applies (a live setEffort rebuilds the query, whose definitions then
   *   carry an explicit effort, so the root's new level is never inherited).
   * A fixed role, and every role of a project whose staffing is fixed, runs exactly as configured: an alias and an
   * effort on the call are dropped (the caller is told in one sentence), only the plan guard may write `sonnet`.
   * What was sent is kept under `key` for the row (staffingStarted): a written alias as aliasTarget, else the
   * definition's model (an 'inherit' report of the root: the root's live model; a nested one: 'inherit').
   */
  private async staffSpawn(
    key: string,
    parentAgentId: string | undefined,
    target: Role,
    toolInput: Record<string, unknown>,
    specialist?: SpecialistReservation
  ): Promise<{ model?: string; effort?: Effort; drop: Array<'model' | 'effort'>; stepId?: string }> {
    const callModel = !specialist && typeof toolInput.model === 'string' ? toolInput.model.trim() : undefined
    const callAlias = callModel && SPAWN_MODEL_ALIASES.has(callModel) ? callModel : undefined
    if (!specialist && 'model' in toolInput && !callAlias) {
      const shown = callModel && validModelId(callModel) ? `the model "${callModel}"` : 'an invalid model'
      this.log('warn', `Dropped ${shown} on a spawn of ${target.slug}: a spawn takes only ${[...SPAWN_MODEL_ALIASES].join(', ')}.`)
    }
    const callTier = specialist ? specialist.tier : callModel ? settingTier(callModel) : undefined
    const callEffort = specialist ? specialist.effort : isEffort(toolInput.effort) ? toolInput.effort : undefined
    const onCall = callTier || callEffort ? { ...(callTier ? { tier: callTier } : {}), ...(callEffort ? { effort: callEffort } : {}) } : undefined
    const planGuard = this.planGuardSteers()
    // Project.askBeforeStrongerModel: a result on a stronger model than the role's own waits for the user's answer here
    // (the spawn hook is async); "keep" re-decides on the role's tier. Off: one decide, as before.
    const decision = await decideWithStrongerGate({
      role: target,
      project: this.ctx.project,
      ...(this.parentTierOf(parentAgentId) ? { parentTier: this.parentTierOf(parentAgentId) } : {}),
      decide: (keepTier) => {
        const call = keepTier ? { ...onCall, tier: keepTier } : onCall
        return this.staffingBook.decide({
          key,
          role: target,
          ...(parentAgentId ? { parentAgentId } : {}),
          ...(call ? { onCall: call } : {}),
          ...(specialist ? { specialistStep: specialist.stepId ?? null } : {}),
          planGuard
        })
      },
      cancel: () => this.staffingBook.cancel(key),
      ask: (card, signal) => this.ctx.requestQuestion({ agentId: ROOT_ID, ...card }, { signal }),
      log: (level, text) => this.log(level, text)
    })
    const resolved = decision.resolved
    const auto = resolved.mode === 'auto'
    const inherit = !(target.model && validModelId(target.model)) || target.model === 'inherit'
    const rootTier = this.liveRootTier()
    const defTier = definitionTier(target, rootTier)
    const steered = resolved.source === 'plan-guard'
    const byRoot = !parentAgentId
    let model: string | undefined
    let sentModel: string | undefined
    if (resolved.tier && (steered || auto)) {
      const write = inherit
        ? resolved.adjustment !== 'unmapped' && !(byRoot && resolved.tier === rootTier)
        : resolved.tier !== defTier
      sentModel = write ? this.aliasTarget(resolved.tier) : undefined
      if (sentModel) model = CLAUDE_TIER_ALIAS[resolved.tier]
    }
    // An alias the call wrote that runs the same model as writing none is left on the call (no rewrite, so auto mode's
    // own verdict on the call stands): it must be the resolved tier's alias, resolvable on this connection, and the
    // model the spawn runs without it must be that alias (or tier name) or what the alias resolves to. A report of the
    // root that would inherit a pinned root id keeps it (the alias is dropped); a nested 'inherit' report is not
    // compared (whether it follows the main thread or its parent is unverified).
    if (model === undefined && callAlias && resolved.tier && callAlias === CLAUDE_TIER_ALIAS[resolved.tier]) {
      const resolvesTo = this.aliasTarget(resolved.tier)
      const unwritten = inherit ? (byRoot ? this.liveRootModel() : undefined) : target.model.trim()
      if (resolvesTo && unwritten && (settingTier(unwritten) === resolved.tier || unwritten === resolvesTo)) {
        model = callAlias
        sentModel = resolvesTo
      }
    }

    // The effort the running query's definition of `target` carries: built against the root effort that query started
    // with (queryBuilt), not the root's effort now. A live setEffort rebuilds the query (F5 A2), so the running query's
    // Options.effort and its definitions always agree; a definition with no effort exists only in a query with no root
    // effort, where it runs at the CLI default as it always did.
    const defEffort = definitionEffort(target, this.ctx.project, this.queryBuilt ? this.queryBuilt.effort : sessionEffort(this.root))
    let effort: Effort | undefined
    let runEffort = defEffort
    if (auto) {
      runEffort = resolved.effort ?? CLAUDE_SDK_DEFAULT_EFFORT
      if (runEffort !== defEffort) effort = runEffort
    }
    // An effort the call wrote that equals what runs stays on the call (no rewrite).
    if (effort === undefined && callEffort !== undefined && callEffort === runEffort) effort = callEffort

    // The row records what was sent: the written alias as the connection resolves it, else the definition's model.
    const ran: StaffingRan =
      model && sentModel
        ? { model: sentModel, ...(resolved.tier ? { tier: resolved.tier } : {}) }
        : !inherit
          ? { model: target.model, ...(defTier ? { tier: defTier } : {}) }
          : byRoot
            ? { model: this.liveRootModel(), ...(rootTier ? { tier: rootTier } : {}) }
            : { model: 'inherit', ...(resolved.tier ? { tier: resolved.tier } : {}) }
    if (runEffort) ran.effort = runEffort
    if (specialist?.verifyEvidence && !await specialist.verifyEvidence())
      throw new Error('Project evidence changed before dispatch. Reassess the assignment.')
    const refusal = specialist?.modelRefusal?.(ran.model)
    if (refusal) throw new Error(refusal)
    if (this.staffingRan.size >= 100) this.staffingRan.delete(this.staffingRan.keys().next().value!)
    this.staffingRan.set(key, ran)

    if (steered && model !== undefined) {
      const from = target.model && !inherit ? target.model : this.root.model && this.root.model !== 'inherit' ? this.root.model : (this.agents.get(ROOT_ID)?.model ?? '')
      this.log('info', `Spawning ${target.name} on the everyday tier (${model}) instead of ${from || 'its configured model'}: the weekly usage window is near its limit.`)
    }
    this.log('info', `Staffing ${target.name}: ${decision.label}${decision.stepId ? ` (plan step ${decision.stepId})` : ''}.`)
    // A fixed role (or project) drops what the call asked for; say so when it would have changed something.
    const ignored: string[] = []
    if (!auto) {
      if (callAlias && callTier !== ran.tier) ignored.push(`model ${callAlias}`)
      if (callEffort && callEffort !== runEffort) ignored.push(`effort ${callEffort}`)
    }
    if (resolved.adjustment || steered || ignored.length) {
      const base = `[OrgAI harness] ${target.name} was spawned on ${decision.label}`
      const why = staffingModeOf(this.ctx.project) === 'fixed' ? "this project's staffing is fixed" : 'the role is fixed'
      const line = ignored.length ? `${base}: ${why}, so the ${ignored.join(' and ')} on the call ${ignored.length > 1 ? 'were' : 'was'} ignored.` : `${base}.`
      if (this.staffingNotes.size >= 100) this.staffingNotes.delete(this.staffingNotes.keys().next().value!)
      this.staffingNotes.set(key, line)
    }
    const drop: Array<'model' | 'effort'> = []
    if ('model' in toolInput && model === undefined) drop.push('model')
    if ('effort' in toolInput && effort === undefined) drop.push('effort')
    const out: { model?: string; effort?: Effort; drop: Array<'model' | 'effort'>; stepId?: string } = { drop, ...(decision.stepId ? { stepId: decision.stepId } : {}) }
    if (model !== undefined) out.model = model
    if (effort !== undefined) out.effort = effort
    return out
  }

  /**
   * Count a native spawn that passed every denial, and whether the hook rewrote it (orchestration-efficiency 4.6, the
   * spawn check under auto): an updatedInput that changes an Agent call voids the API's safety verdict on it, and the
   * CLI then sends one auto mode classifier request of its own (docs/agent-notes/permissions.md). One info line per
   * rewritten spawn names the reasons; stop() writes the run's summary.
   */
  private countSpawn(slug: string, updates: Record<string, unknown>, drop: ReadonlySet<string>): void {
    this.spawnStats.spawns++
    const reasons: SpawnRewriteReason[] = []
    for (const k of Object.keys(updates)) {
      const reason = SPAWN_REWRITE_KEYS[k]
      if (reason) reasons.push(reason)
    }
    if (drop.size && [...drop].some((k) => !(k in updates))) reasons.push('drop')
    if (!reasons.length) return
    this.spawnStats.rewritten++
    for (const r of reasons) this.spawnStats.reasons.set(r, (this.spawnStats.reasons.get(r) ?? 0) + 1)
    this.log('info', `Spawn of ${slug} rewritten by the harness (${reasons.join(', ')}); under auto mode this costs one classifier request.`)
  }

  /** The run's spawn rewrite summary (countSpawn), once, when there was a spawn. */
  private logSpawnSummary(): void {
    const { spawns, rewritten, reasons } = this.spawnStats
    if (!spawns || this.spawnStats.summarized) return
    this.spawnStats.summarized = true
    const by = [...reasons.entries()].map(([r, n]) => `${r} ${n}`).join(', ')
    this.log('info', `Spawns: ${spawns}, rewritten by the harness: ${rewritten}${by ? ` (${by})` : ''}.`)
  }

  /** The spawn decided under `toolUseId` started as `agentId`: record its staffing row (a failure is logged, never thrown). */
  private staffingStarted(toolUseId: string, agentId: string): void {
    const booked = this.staffingBook.started(toolUseId, agentId, Date.now())
    const ran = this.staffingRan.get(toolUseId)
    this.staffingRan.delete(toolUseId)
    if (!booked) return
    // The book's row says what was resolved; the adapter knows what was sent (staffSpawn), which is what runs.
    const row: StaffingAssignment = { ...booked }
    if (ran) {
      row.model = ran.model
      if (ran.tier) row.tier = ran.tier
      else delete row.tier
      if (ran.effort) row.effort = ran.effort
      else delete row.effort
    }
    try {
      void recordStaffing(this.ctx, row).catch((e) => this.log('warn', `Could not record the staffing of ${agentId}: ${(e as Error).message}`))
    } catch (e) {
      this.log('warn', `Could not record the staffing of ${agentId}: ${(e as Error).message}`)
    }
  }

  /** A spawn's Agent call came back as an error before its agent started: forget its staffing decision. */
  private staffingRefused(toolUseId: string): void {
    this.finishPendingSpawn(toolUseId)
    this.staffingBook.cancel(toolUseId)
    this.staffingNotes.delete(toolUseId)
    this.staffingRan.delete(toolUseId)
    this.spawnMeta.delete(toolUseId)
    // Its context pack never reaches a report.
    this.spawnPacks.get(toolUseId)?.settle(false)
    this.spawnPacks.delete(toolUseId)
  }

  /** The run's reference folders now (live): undefined when the run has no list, 'unreadable' when reading it throws. */
  private referenceList(): string[] | 'unreadable' | undefined {
    if (!this.ctx.referenceDirectories) return undefined
    try {
      return this.ctx.referenceDirectories().filter((r) => typeof r === 'string' && r.length > 0)
    } catch (e) {
      this.log('warn', `Could not read the run's reference folders: ${(e as Error).message}`)
      return 'unreadable'
    }
  }

  /**
   * matchOptionsFor(ctx) now, or null when a folder list (allowed, reference, protected) cannot be read (review L1):
   * the hook then asks for a shell call and gives other tools no rule allow, and canUseTool's card has no suggestions
   * (shell: an allow grants this call only). Never a rejected promise.
   */
  /**
   * cardDirs a new query may be given again as Options.additionalDirectories: each still passes isGrantableDirectory
   * with the run's folder lists now (its own real spelling, offerable, no protected folder) and none is under a folder
   * the user removed (unrevokedDirs). Fails closed: a list that cannot be read carries none (they ask again).
   */
  private carriedCardDirs(): string[] {
    // A trust-restricted run (Chat, build session) gets no extra folders (review L-1).
    if (!this.cardDirs.length || isTrustRestrictedRun(this.ctx.run)) return []
    let opts: MatchOptions
    try {
      opts = matchOptionsFor(this.ctx)
    } catch (e) {
      this.log('warn', `Could not read the run's folders, so folders allowed on permission cards earlier in this session will ask again: ${(e as Error).message}`)
      return []
    }
    return unrevokedDirs(this.cardDirs, this.ctx).filter((d) => isGrantableDirectory(d, opts))
  }

  /** Record a card's addDirectories folder (newest last; one entry per folder; at most CARD_DIRS_MAX, review L-4). */
  private noteCardDir(dir: string): void {
    const at = this.cardDirs.findIndex((x) => pathKey(x) === pathKey(dir))
    if (at >= 0) this.cardDirs.splice(at, 1)
    this.cardDirs.push(dir)
    if (this.cardDirs.length > CARD_DIRS_MAX) this.cardDirs.splice(0, this.cardDirs.length - CARD_DIRS_MAX)
  }

  private safeMatchOptions(toolName: string): MatchOptions | null {
    try {
      return matchOptionsFor(this.ctx)
    } catch (e) {
      this.log('warn', `Could not read the run's folders for ${toolName}, so it needs your approval: ${(e as Error).message}`)
      return null
    }
  }

  /**
   * Live allowed folders (claudeLiveFolders.ts): the allow reason for a Read / Glob / Grep / edit call whose every
   * target is under a folder that joined ctx.allowedDirectories() after the running query started (the CLI reads
   * Options.additionalDirectories only at query start, so it would still ask), else null. Called only after every deny
   * gate (self-control, build config, reference folders, MCP). Treated like the project folder:
   * - reads need no card;
   * - edits need no card only when every mode this agent may run under is accept-edits (or a bypass the run allows), or
   *   'default' with a card's accept-edits grant in force; plan, dontAsk and auto leave them to the CLI (it asks, or
   *   auto mode's classifier decides);
   * - never on a trust-restricted run, never for an edit on a setup-like run, never when a folder list cannot be read
   *   (`opts` null: nothing is freed), never under a reference or protected folder, a symlink or junction below the
   *   folder, or a protected segment (.git, .claude, .codex, .agents, ...).
   */
  private liveFolderAllow(agentId: string, toolName: string, input: Record<string, unknown>, cwd: string, opts: MatchOptions | null): string | null {
    if (!opts || isTrustRestrictedRun(this.ctx.run)) return null
    if (!LIVE_FOLDER_READ_TOOLS.has(toolName) && !LIVE_FOLDER_EDIT_TOOLS.has(toolName)) return null
    const project = pathKey(this.ctx.project.path)
    const folders = (opts.freeDirs ?? []).filter((d) => typeof d === 'string' && d.length > 0 && pathKey(d) !== project && !this.queryDirs.has(pathKey(d)))
    if (!folders.length) return null
    // Never under a folder the user removed (review M2), whatever folder lists or queryDirs say.
    if (this.revokedFolderAsk(agentId, toolName, input, cwd)) return null
    let hit: ReturnType<typeof liveFolderCovers>
    try {
      hit = liveFolderCovers(toolName, input, cwd, { folders, readOnly: opts.readOnlyDirs ?? [], denied: opts.deniedDirs ?? [] })
    } catch (e) {
      this.log('warn', `Could not check the allowed folders for ${toolName}: ${(e as Error).message}`)
      return null
    }
    if (!hit) return null
    if (hit.access === 'edit' && !this.editsAccepted(agentId)) return null
    return `OrgAI: ${hit.access === 'edit' ? 'edits' : 'reads'} in the allowed folder ${hit.folder} (allowed during this run)`
  }

  /** Every permission mode this agent may run under now (the root's project, live and pending modes; a report's recorded ones). */
  private agentModes(agentId: string): PermissionMode[] {
    return agentId === ROOT_ID
      ? [this.ctx.project.permissionMode, this.liveMode ?? this.ctx.project.permissionMode, ...(this.pendingMode ? [this.pendingMode] : [])]
      : [...(this.reportModes.get(agentId) ?? [])]
  }

  /**
   * Removed allowed folders (review M2): the 'ask' reason for a Read / Glob / Grep / Edit / Write / MultiEdit /
   * NotebookEdit whose folder (claudeLiveFolders.ts revocableTarget, relative paths against `cwd`) lies under a folder
   * the user removed from the allowed folders while this run runs (ctx.revokedDirectories, read now), else null. The
   * running query may still hold that folder as a CLI working folder (start-time Options.additionalDirectories, or a
   * card's addDirectories session update), where the CLI would read it, and edit it in accept-edits, on its own; so the
   * hook asks before every allow path. keep = the project plus allowedDirectories() now (plus referenceDirectories() for
   * the read tools): a path also inside one of those is not affected. Not when every mode this agent may run under is
   * an allowed bypassPermissions (the CLI allows every call everywhere there). Fails closed: a list that cannot be read
   * asks for any target outside the project.
   */
  private revokedFolderAsk(agentId: string, toolName: string, input: Record<string, unknown>, cwd: string): string | null {
    if (!this.ctx.revokedDirectories) return null
    if (!LIVE_FOLDER_READ_TOOLS.has(toolName) && !LIVE_FOLDER_EDIT_TOOLS.has(toolName)) return null
    const modes = this.agentModes(agentId)
    if (modes.length && modes.every((m) => claudePermissionMode(this.ctx, m) === 'bypassPermissions' && claudeAllowsBypass(this.ctx, m))) return null
    const target = revocableTarget(toolName, input, cwd)
    let revoked: string[]
    let keep: string[]
    try {
      revoked = this.ctx.revokedDirectories()
      if (!revoked.length) return null
      keep = [this.ctx.project.path, ...(this.ctx.allowedDirectories?.() ?? []), ...(LIVE_FOLDER_READ_TOOLS.has(toolName) ? (this.ctx.referenceDirectories?.() ?? []) : [])]
    } catch (e) {
      this.log('warn', `Could not read the run's removed folders for ${toolName}: ${(e as Error).message}`)
      if (target && revokedFolderOf(target.dir, [target.dir], [this.ctx.project.path]) === null) return null
      return 'OrgAI could not check the removed allowed folders, so this needs your approval.'
    }
    // No judgeable target (a UNC or drive-relative path): only the CLI's own check stands, so ask.
    const folder = target ? revokedFolderOf(target.dir, revoked, keep) : revoked[0]
    return folder ? `OrgAI: ${folder} was removed from the allowed folders, so this needs your approval.` : null
  }

  /** Whether the CLI would accept an edit in its working folders without asking for this agent now (liveFolderAllow). */
  private editsAccepted(agentId: string): boolean {
    if (isSetupLikeRun(this.ctx.run.kind)) return false
    const modes = this.agentModes(agentId)
    if (!modes.length) return false
    return modes.every((m) => {
      const mapped = claudePermissionMode(this.ctx, m)
      if (mapped === 'acceptEdits') return true
      if (mapped === 'bypassPermissions') return claudeAllowsBypass(this.ctx, m)
      return mapped === 'default' && agentId === ROOT_ID && this.acceptEditsGranted
    })
  }

  /**
   * Where the hook stashes a reference finding: the tool_use id when the SDK gives one (canUseTool's
   * permOptions.toolUseID is the same id; sdk.d.ts 0.3.312 CanUseTool options, typings only), else the call's
   * permissionKey plus the agent.
   */
  private referenceTouchKey(permKey: string, agentId: string): string {
    return `key\u0000${permKey}\u0000${agentId}`
  }

  /** Stash a hook finding for canUseTool, under the tool_use id and the key + agent fallback (newest 100 calls kept). */
  private stashReferenceTouch(toolUseId: string | undefined, permKey: string, agentId: string, folder: string | null): void {
    const alt = this.referenceTouchKey(permKey, agentId)
    const id = typeof toolUseId === 'string' && toolUseId ? `id\u0000${toolUseId}` : undefined
    for (const k of [id, alt]) {
      if (!k) continue
      this.referenceTouches.delete(k)
      while (this.referenceTouches.size >= 100) this.referenceTouches.delete(this.referenceTouches.keys().next().value!)
      this.referenceTouches.set(k, { folder, ...(k === id ? { alt } : id ? { id } : {}) })
    }
  }

  /** Take (and drop) the stashed finding for a call: by tool_use id when given, else by key + agent. */
  private takeReferenceTouch(toolUseId: string | undefined, permKey: string, agentId: string): { folder: string | null } | undefined {
    const k = typeof toolUseId === 'string' && toolUseId ? `id\u0000${toolUseId}` : this.referenceTouchKey(permKey, agentId)
    const hit = this.referenceTouches.get(k)
    if (!hit) return undefined
    this.referenceTouches.delete(k)
    if (hit.alt) this.referenceTouches.delete(hit.alt)
    if (hit.id) this.referenceTouches.delete(hit.id)
    return { folder: hit.folder }
  }

  /** The working folder of an agent when the provider does not say: its worktree, else the project folder. */
  private agentCwd(agentId: string): string {
    return this.integrator.worktreeOf(agentId)?.path ?? this.ctx.project.path
  }

  /** Set once the "self-control gate skipped" line was logged for this run. */
  private selfControlSkipLogged = false

  /**
   * The pre-mode self-control gate (selfControlGate.ts, cli-spec 3.4(1)): the gate's denial (SELF_CONTROL_DENIAL_MESSAGE,
   * or SELF_CONTROL_UNCHECKED_MESSAGE for a command too long to check) when this call runs the orgai command or opens
   * OrgAI's control files, else null. On a hit it logs a warning and writes one harness
   * row on the calling agent. An empty or unreadable protected list denies shell commands (review M2: they cannot be
   * checked against the control files) and leaves file tools to the normal flow; logged once per run.
   */
  private selfControlDenial(agentId: string, toolName: string, toolInput: unknown, cwd: string): string | null {
    // A context without the hook (tests, drafts) skips the path check quietly.
    const { paths, unavailable } = readControlProtectedPaths(this.ctx.controlProtectedPaths?.bind(this.ctx))
    if (unavailable && !this.selfControlSkipLogged) {
      this.selfControlSkipLogged = true
      this.log('warn', SELF_CONTROL_PATHS_UNAVAILABLE_LOG)
    }
    const denial = checkSelfControlDenial(toolName, toolInput, this.selfControlContext(paths, unavailable, cwd, toolName))
    if (!denial) return null
    this.log('warn', selfControlLogLine(toolName, this.agents.get(agentId)?.name ?? agentId))
    this.transcript(agentId, { kind: 'system', text: SELF_CONTROL_REFUSAL_TEXT }, { source: 'harness' })
    return denial
  }

  /**
   * The gate's context, the same for every check of this session (the hook, canUseTool's backstop and the auto mode
   * card's "would the gate refuse" test): the run's orgai read allowance (cliReads, opted in for this adapter) with the
   * project folder it is bounded by. `cwd` is the agent's real current folder (the hook's cwd, else its worktree or the
   * project), so a report in a worktree outside the project folder gets no read allowance.
   */
  private selfControlContext(paths: string[], unavailable: boolean, cwd: string, toolName: string): Parameters<typeof checkSelfControlDenial>[2] {
    return {
      protectedPaths: paths,
      pathsUnavailable: unavailable,
      cwd,
      shell: toolName === 'PowerShell' ? 'powershell' : 'bash',
      allowCliReads: this.cliReads,
      cliReadsFolder: this.ctx.project.path
    }
  }

  /** The self-control gate's verdict alone (no log, no row): true when it would refuse this call. */
  private selfControlled(toolName: string, toolInput: unknown, cwd: string): boolean {
    const { paths, unavailable } = readControlProtectedPaths(this.ctx.controlProtectedPaths?.bind(this.ctx))
    return checkSelfControlDenial(toolName, toolInput, this.selfControlContext(paths, unavailable, cwd, toolName)) !== null
  }

  /**
   * The SDK's permission_denied message (SDKPermissionDeniedMessage; best-effort, it carries agent_id and
   * decision_reason_type but not the input): when auto mode's classifier blocked a call, OrgAI asks the user itself
   * (deniedCalls.ts decides how): a request_permission_rules card with the narrowest safe rule, or, when no rule can be
   * offered for a shell or MCP call, the ordinary permission card with autoModeDenial (Allow once / Deny for this exact
   * call). The input, agent and cwd come from the call's PreToolUse sighting (matched by tool_use id), which exists only
   * for calls every deny gate let through; without one nothing is offered. Decided synchronously, so two denials for the
   * same call arriving together raise one card. The card is raised asynchronously, never inside a hook (a blocking
   * PermissionDenied hook would rely on hook timeouts that are unverified): the denial reaches the model as usual and
   * the answer follows as a harness message. A rule grant or an allow-once answer is applied by PreToolUse after every
   * deny gate, so it never opens a path those gates close.
   */
  private permissionDenied(msg: SDKPermissionDeniedMessage): void {
    const seen = this.deniedSightings.get(msg.tool_use_id)
    this.deniedSightings.delete(msg.tool_use_id)
    try {
      this.decideDenied(msg, seen)
    } catch (e) {
      this.log('warn', `Could not handle a call auto mode blocked: ${(e as Error)?.message ?? String(e)}`)
    }
  }

  /** True when a deny gate (or the reference shell guard, which always asks) would stop this call before any allow path. */
  private deniedCallGated(seen: DeniedSighting, toolName: string, input: unknown): boolean {
    if (this.selfControlled(toolName, input, seen.cwd)) return true
    if (buildConfigWriteDenial(this.ctx.run, toolName, input)) return true
    const record = (input ?? {}) as Record<string, unknown>
    if (this.referenceEditRefusal(toolName, input, seen.cwd)) return true
    if (SHELL_TOOLS.has(toolName) && this.shellReferenceTouch(toolName, record, seen.cwd)) return true
    if (isMcpGated(toolName)) {
      const hookInput = { tool_name: toolName, tool_input: input, ...(seen.agentId !== ROOT_ID ? { agent_id: seen.agentId } : {}), ...(seen.agentType ? { agent_type: seen.agentType } : {}) }
      if (this.mcpGateDenial(hookInput as PreToolUseHookInput)) return true
    }
    return false
  }

  /** One denial: decided against the ledger, then a rule card, an allow-once card or a quiet row. */
  private decideDenied(msg: SDKPermissionDeniedMessage, seen: DeniedSighting | undefined): void {
    const sdkAgent = seen?.agentId ?? msg.agent_id ?? ROOT_ID
    const agentId = this.agents.has(sdkAgent) ? sdkAgent : ROOT_ID
    const toolName = seen?.toolName ?? msg.tool_name
    const cwd = seen?.cwd ?? this.agentCwd(agentId)
    // A cut field (sightingOf) is not the call: no rule, only the quiet row.
    const suggest = seen && !seen.oversize ? this.suggestOptions(toolName, cwd) : null
    // Held for the user (interrupt, window-share cap; the same test every harness notice uses, holdNotice) or on a
    // usage limit (RunManager's limitHold; the session ends at the next result): a card would be an open decision on a
    // paused run, so the quiet row only.
    const held = this.held || this.capTripped || this.limited || this.ending || this.abort.signal.aborted
    const agentName = this.agents.get(agentId)?.name ?? 'An agent'
    // The exact call for an allow-once answer: its canonical form and the hook's cwd by real path. Missing or cut: none.
    // Only when the hook's agent is the one the card names (an agent not yet known would name the root): else the quiet row.
    const fingerprint = seen && !seen.oversize && seen.toolName === toolName && seen.agentId === agentId ? fingerprintOf(seen.canonical, realFolder(seen.cwd)) : null
    const decision = decideDeniedCall(
      { toolName, toolInput: seen?.input, reasonType: msg.decision_reason_type, reason: msg.decision_reason, agentId, agentName, fingerprint },
      {
        headless: !!this.ctx.run.overrides?.execMode,
        trustRestricted: isTrustRestrictedRun(this.ctx.run),
        canAsk: typeof this.ctx.requestPermissionRules === 'function',
        suggest,
        gateDenies: (tool, input) => (seen ? this.deniedCallGated(seen, tool, input) : this.selfControlled(tool, input, cwd)),
        held
      },
      this.deniedLedger
    )
    if (decision.kind === 'skip') return
    if (decision.kind === 'note') {
      this.transcript(agentId, { kind: 'system', text: decision.text }, { source: 'harness' })
      return
    }
    if (decision.kind === 'once') {
      // decideDeniedCall gives 'once' only with a fingerprint, which needs the sighting.
      if (!seen || !seen.cardInput) return
      this.askOnce(agentId, seen.agentId, toolName, seen.cardInput, decision.key, decision.summary, decision.reason)
      return
    }
    const { key, rules, summary } = decision
    this.deniedLedger.opened(agentId, key)
    this.log('info', `Asked the user about a call auto mode blocked for ${agentName}: ${rules.join(', ')}`)
    let answer: Promise<PermissionRuleDecision>
    try {
      answer = this.ctx.requestPermissionRules!({ agentId, rules, reason: decision.reason })
    } catch (e) {
      answer = Promise.reject(e)
    }
    answer.then(
      (d) => this.deniedCallAnswered(agentId, key, rules, summary, d),
      (e) => {
        // A card that could not be raised or answered counts as denied: it is never asked again.
        this.deniedLedger.answered(agentId, key, false)
        this.log('warn', `The permission card for a call auto mode blocked failed: ${(e as Error)?.message ?? String(e)}`)
      }
    )
  }

  /**
   * The allow-once card: the ordinary permission request (the one canUseTool raises) with autoModeDenial set, so
   * RunManager offers only Allow once and Deny. `hookAgent` is the agent id PreToolUse saw (the allowance is matched by
   * it). Any allow is read as once; it is kept only when the run is not paused or ending by then.
   */
  private askOnce(agentId: string, hookAgent: string, toolName: string, input: Record<string, unknown>, key: string, summary: string, reason: string): void {
    this.deniedLedger.openedOnce(agentId, key)
    const agentName = this.agents.get(agentId)?.name ?? 'An agent'
    this.log('info', `Asked the user to allow once a call auto mode blocked for ${agentName}: ${summary}`)
    let answer: Promise<PermissionDecision>
    try {
      answer = this.ctx.requestPermission({ agentId, toolName, input, summary: describe(toolName, input), autoModeDenial: { reason } })
    } catch (e) {
      answer = Promise.reject(e)
    }
    answer.then(
      (d) => {
        const allowed = d?.behavior === 'allow'
        this.deniedLedger.answeredOnce(agentId, key, allowed)
        const paused = this.held || this.capTripped || this.limited || this.ending || this.abort.signal.aborted
        if (allowed && !paused) this.onceAllowances.grant(hookAgent, toolName, key)
        const a: OnceAnswer = allowed ? { allowed: true } : { allowed: false, ...(d && 'message' in d && typeof d.message === 'string' ? { message: d.message } : {}) }
        this.onceAnswered(agentId, summary, a, !paused)
      },
      (e) => {
        // A card that could not be raised or answered counts as denied: this exact call is never asked again.
        this.deniedLedger.answeredOnce(agentId, key, false)
        this.log('warn', `The permission card for a call auto mode blocked failed: ${(e as Error)?.message ?? String(e)}`)
      }
    )
  }

  /** Tell the agent (and a report's orchestrator) the answer to an allow-once card, as deniedCallAnswered does. */
  private onceAnswered(agentId: string, summary: string, answer: OnceAnswer, kept: boolean): void {
    if (this.ending || this.abort.signal.aborted) return
    const text = onceAnswerText(summary, answer, kept)
    const short = answer.allowed
      ? kept
        ? `Allowed once: the call auto mode blocked may run once, unchanged, within 5 minutes.`
        : `Allowed once, but the run was paused, so the allowance was not kept.`
      : `Denied: the call auto mode blocked stays blocked.`
    const tell = (message: string, row: string): void => {
      if (this.held || this.capTripped) this.holdNotice(message, row)
      else this.notifyOrchestrator(message, 'Reading a permission answer…', { summary: row })
    }
    if (agentId === ROOT_ID) {
      tell(text, short)
      return
    }
    const a = this.agents.get(agentId)
    this.transcript(agentId, { kind: 'system', text: short, detail: text }, { source: 'harness' })
    if (a && a.state !== 'done' && a.state !== 'error') this.deniedAnswers.set(agentId, [...(this.deniedAnswers.get(agentId) ?? []), text])
    const name = a?.name ?? 'A report'
    tell(onceLeadText(name, summary, answer, kept), `${name}: ${short}`)
  }

  /**
   * The user answered an auto mode card. The root is told through the harness-message path (held: kept for the user's
   * next message, like any harness notice); a report gets the answer on its next tool call (PreToolUse additional
   * context) and its orchestrator a harness message, since the report may already have reported back.
   */
  private deniedCallAnswered(agentId: string, key: string, rules: string[], summary: string, d: PermissionRuleDecision): void {
    const granted = d?.behavior === 'grant'
    this.deniedLedger.answered(agentId, key, granted)
    if (this.ending || this.abort.signal.aborted) return
    const decision: PermissionRuleDecision = granted ? d : { behavior: 'deny', ...(d && 'message' in d && typeof d.message === 'string' ? { message: d.message } : {}) }
    const text = deniedCallAnswerText(rules, summary, decision)
    const short = granted ? `Allowed ${rules.join(', ')}: the call auto mode blocked can be retried.` : `Denied ${rules.join(', ')}: the call auto mode blocked stays blocked.`
    const tell = (message: string, row: string): void => {
      if (this.held || this.capTripped) this.holdNotice(message, row)
      else this.notifyOrchestrator(message, 'Reading a permission answer…', { summary: row })
    }
    if (agentId === ROOT_ID) {
      tell(text, short)
      return
    }
    const a = this.agents.get(agentId)
    this.transcript(agentId, { kind: 'system', text: short, detail: text }, { source: 'harness' })
    if (a && a.state !== 'done' && a.state !== 'error') this.deniedAnswers.set(agentId, [...(this.deniedAnswers.get(agentId) ?? []), text])
    const name = a?.name ?? 'A report'
    tell(deniedCallLeadText(name, rules, summary, decision), `${name}: ${short}`)
  }

  /**
   * PreToolUse, after every deny gate: true when this call is the one the agent was allowed once (same hook agent, same
   * tool, identical input, same real cwd, within five minutes), which consumes the allowance. Never on a paused or
   * ending run (the allowance is dropped then). Costs nothing when the agent holds no allowance.
   */
  private takeOnceAllowance(agentId: string, toolName: string, toolInput: unknown, hookCwd: string): boolean {
    if (!this.onceAllowances.has(agentId)) return false
    if (this.held || this.capTripped || this.limited || this.ending || this.abort.signal.aborted) {
      this.onceAllowances.clear()
      return false
    }
    return this.onceAllowances.take(agentId, toolName, fingerprintOf(onceCanonical(toolName, toolInput), realFolder(hookCwd)))
  }

  /** PreToolUse refusal for an agent's request_permission_rules that an auto mode card already covers, else undefined. */
  private deniedRequestRefusal(toolInput: unknown): string | undefined {
    const raw = toolInput && typeof toolInput === 'object' ? (toolInput as { rules?: unknown }).rules : undefined
    const rules = Array.isArray(raw) ? raw.filter((r): r is string => typeof r === 'string') : []
    const state = this.deniedLedger.stateCovering(rules)
    if (state === 'open') return 'OrgAI already asked the user about these rules for you after auto mode blocked the call. Wait for the harness message with the answer; do not ask again.'
    if (state === 'denied') return 'The user already denied these rules in this run. Do not retry the call or work around the denial; find another route, or report the block.'
    if (state === 'granted') return 'These rules are already allowed in this run. Retry the blocked call now.'
    return undefined
  }

  /**
   * referenceDirectories.ts referenceEditDenial for an edit tool call, with the deny text the agent gets (plus
   * REFERENCE_COPY_HINT) and the harness transcript row (referenceRefusalEntry). An unreadable list refuses an edit tool.
   */
  private referenceEditRefusal(toolName: string, toolInput: unknown, cwd: string): { reason: string; entry: { text: string; detail: string } } | null {
    if (!REFERENCE_EDIT_TOOLS.has(toolName)) return null
    const refs = this.referenceList()
    if (refs === undefined) return null
    if (refs === 'unreadable') {
      return { reason: 'OrgAI could not check the reference folders, so this edit was refused. Try again shortly.', entry: referenceRefusalEntry(undefined, 'a reference folder') }
    }
    const denial = referenceEditDenial(toolName, toolInput, refs, cwd)
    if (!denial) return null
    const target = editTargetOf(toolName, toolInput)
    const hit = referenceFolderOf(target, refs, cwd)
    return { reason: `${denial}${REFERENCE_COPY_HINT}`, entry: referenceRefusalEntry(hit ? target : undefined, hit ?? refs[0] ?? 'a reference folder') }
  }

  /** The one harness row for a refused edit under a reference folder, on the calling agent. */
  private referenceRefusalRow(agentId: string, entry: { text: string; detail: string }): void {
    this.transcript(agentId, { kind: 'system', ...entry }, { source: 'harness' })
  }

  /**
   * The reference folder a shell call touches from `cwd` (commandReferenceTouch), `{ folder: null }` when the list cannot
   * be read (the call is asked), null when it touches none or the run has no reference folders.
   */
  private shellReferenceTouch(toolName: string, toolInput: Record<string, unknown>, cwd: string): { folder: string | null; how?: 'names' | 'runs-in' } | null {
    if (!SHELL_TOOLS.has(toolName)) return null
    const refs = this.referenceList()
    if (refs === undefined) return null
    if (refs === 'unreadable') return { folder: null }
    if (!refs.length || typeof toolInput.command !== 'string') return null
    return commandReferenceTouch(toolInput.command, cwd, refs, { shell: toolName === 'PowerShell' ? 'powershell' : 'bash' })
  }

  /**
   * For canUseTool's card: the reference folder a shell, Read, Glob or Grep call touches. The hook's finding for this
   * call (its cwd is the real one) wins; otherwise recomputed from the agent's worktree or the project folder.
   * `{ folder: null }`: the list could not be read. null: no reference folder involved.
   */
  private cardReferenceTouch(
    call: { key: string; agentId: string; toolUseId?: string },
    toolName: string,
    input: Record<string, unknown>,
    cwd: string
  ): { folder: string | null } | null {
    const stashed = this.takeReferenceTouch(call.toolUseId, call.key, call.agentId)
    if (stashed) return stashed
    if (!SHELL_TOOLS.has(toolName) && toolName !== 'Read' && toolName !== 'Glob' && toolName !== 'Grep') return null
    const refs = this.referenceList()
    if (refs === undefined || (Array.isArray(refs) && !refs.length)) return null
    if (refs === 'unreadable') return { folder: null }
    const folder = referenceTouchOf(toolName, input, refs, cwd, { shell: toolName === 'PowerShell' ? 'powershell' : 'bash' })
    return folder ? { folder } : null
  }

  private buildHooks(): Options['hooks'] {
    const hookAllow = (reason: string): HookJSONOutput => ({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: reason }
    })
    const preToolUse: HookCallback = async (raw, _toolUseId, options) => {
      const input = raw as PreToolUseHookInput
      const agentId = input.agent_id ?? ROOT_ID
      if (input.tool_name === `${ORGAI_TOOL_PREFIX}project_map` && (input.agent_id || this.ctx.bridgedChild)) {
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Only the project lead may access the project map.' } }
      }
      if (input.tool_name === `${ORGAI_TOOL_PREFIX}${SPECIALIST_TOOL}` && input.agent_id) {
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Only the run lead can manage session specialists.' } }
      }
      // A projected child runs as the query's main thread, but its backing report still owns its built-in tool grants.
      if (this.ctx.bridgedChild && this.ctx.beginAssignment && !input.agent_id && !isMcpGated(input.tool_name)) {
        const tools = this.queryGrants?.get(this.root.slug)?.tools
        const toolName = input.tool_name === 'Task' ? SPAWN_TOOL : input.tool_name
        if (!tools?.has(toolName)) {
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'This tool is outside the specialist’s access profile.' } }
        }
      }
      // A hook from a report that had stopped is the first sign of its new activation (hooks reach the session in the
      // CLI's order, so it follows that report's SubagentStop): its branch is active again before this call is judged.
      // Bookkeeping only, no allow path.
      if (input.agent_id) this.noteResumed(input.agent_id)
      // Self-control gate first (cli-spec 3.4(1)): the orgai command and OrgAI's control files are denied before every
      // other check, rule, hook-allow path and permission mode (bypassPermissions included).
      const selfCwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : this.agentCwd(agentId)
      const selfDenial = this.selfControlDenial(agentId, input.tool_name, input.tool_input, selfCwd)
      if (selfDenial) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: selfDenial } }
      // A report whose copy is being merged or is gone, or whose working folder is an agent copy that is no longer a git
      // worktree, may not act: from such a folder git walks up to another checkout (WorktreeIntegrator.toolRefusal, which
      // tells the orchestrator and the parent once). Every tool, the Agent spawn included; only its hand-back is let
      // through, so it can end and report what is left. A report the harness stopped is denied further down. Never the root.
      if (input.agent_id && input.tool_name !== HANDBACK_TOOL && !this.stoppedBackground.has(input.agent_id)) {
        // The folder test reads only the hook's own cwd (where the CLI runs this agent), never a guessed worktree path.
        // SDK hook errors are non-blocking, so a throwing check must deny, never fall through to an allow path.
        let refusal: string | null | undefined
        try {
          refusal = this.integrator.toolRefusal(input.agent_id, typeof input.cwd === 'string' && input.cwd ? input.cwd : undefined)
        } catch {
          this.log('warn', `Refused a tool call of ${this.agents.get(agentId)?.name ?? agentId} (${input.tool_name}): the copy check failed.`)
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: TOOL_REFUSAL_CHECK_FAILED } }
        }
        if (refusal) {
          this.log('warn', `Refused a tool call of ${this.agents.get(agentId)?.name ?? agentId} (${input.tool_name}): its copy is no longer its own.`)
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: refusal } }
        }
      }
      if (typeof input.tool_use_id === 'string' && input.tool_use_id) {
        if (this.hookCwds.size >= DENIED_CALL_SIGHTINGS) this.hookCwds.delete(this.hookCwds.keys().next().value!)
        this.hookCwds.set(input.tool_use_id, selfCwd)
      }
      // read_document reads files like the Read tool does, so a role without Read (and a report whose role cannot be
      // resolved) is refused here, before any allow path. Reports see the harness tools whatever their whitelist holds.
      if (input.tool_name === `${ORGAI_TOOL_PREFIX}${READ_DOCUMENT_TOOL}`) {
        const role = this.callerRole(input)
        if (!role || !role.tools.includes('Read')) {
          this.log('warn', `Blocked ${input.tool_name} by ${this.agents.get(agentId)?.name ?? agentId}: no Read tool in its role`)
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: READ_DOCUMENT_NO_READ_DENIAL } }
        }
      }
      // produce_output with a template reads that file like read_document, so the same Read gate applies; without a
      // template it is untouched.
      if (input.tool_name === `${ORGAI_TOOL_PREFIX}${OUTPUT_TOOLS.produce}` && hasTemplateArg(input.tool_input)) {
        const role = this.callerRole(input)
        if (!role || !role.tools.includes('Read')) {
          this.log('warn', `Blocked ${input.tool_name} with a template by ${this.agents.get(agentId)?.name ?? agentId}: no Read tool in its role`)
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: PRODUCE_TEMPLATE_NO_READ_DENIAL } }
        }
      }
      // edit_document changes files like Edit / Write do, so a role with neither (and an unresolved report) is refused
      // here, before any allow path.
      if (input.tool_name === `${ORGAI_TOOL_PREFIX}${EDIT_DOCUMENT_TOOL}`) {
        const role = this.callerRole(input)
        if (!role || !(role.tools.includes('Edit') || role.tools.includes('Write'))) {
          this.log('warn', `Blocked ${input.tool_name} by ${this.agents.get(agentId)?.name ?? agentId}: no Edit or Write tool in its role`)
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: EDIT_DOCUMENT_NO_WRITE_DENIAL } }
        }
      }
      // A background report the harness stopped (interrupt, session end) is settled and shown as stopped: it may not keep
      // acting, whatever the tool (its hand-back included), until a SendMessage resume makes it live again.
      if (input.agent_id && this.stoppedBackground.has(input.agent_id)) {
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: STOPPED_REPORT_DENIAL } }
      }
      // Build sessions never write their own .claude settings (hooks, rules): denied before any allow rule or hook-allow path.
      const configDenial = buildConfigWriteDenial(this.ctx.run, input.tool_name, input.tool_input)
      if (configDenial) {
        this.log('warn', `Blocked ${input.tool_name} by ${this.agents.get(agentId)?.name ?? agentId}: ${configDenial}`)
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: configDenial } }
      }
      // Reference folders are read-only: edit tools under one (or naming no path while any exist) are denied before
      // any allow path (saved rules, acceptEdits, auto). The list is live, read at call time; relative paths resolve
      // against the calling agent's cwd (a worktree for isolated agents), else the project folder.
      // The refusal also writes one harness row on the calling agent ("Refused: <file> is in a reference folder (read
      // only)"), counted per call so canUseTool's backstop never writes it twice.
      const hookCwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : this.agentCwd(agentId)
      const editRefusal = this.referenceEditRefusal(input.tool_name, input.tool_input, hookCwd)
      if (editRefusal) {
        this.log('warn', `Blocked ${input.tool_name} by ${this.agents.get(agentId)?.name ?? agentId}: ${editRefusal.reason}`)
        const refusedKey = permissionKey(input.tool_name, (input.tool_input ?? {}) as Record<string, unknown>)
        // A hook deny normally never reaches canUseTool, so entries are kept only for the newest calls.
        if (this.refusedEdits.size >= 100) this.refusedEdits.delete(this.refusedEdits.keys().next().value!)
        this.refusedEdits.set(refusedKey, (this.refusedEdits.get(refusedKey) ?? 0) + 1)
        this.referenceRefusalRow(agentId, editRefusal.entry)
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: editRefusal.reason } }
      }
      // Per-role MCP grants on every MCP call, from the LIVE server list (run-scoped installs and the install card's
      // roles included), before any rule or hook-allow path. Whitelists alone do not restrict: def.mcpServers grants
      // nothing exclusive (scripts/smoke-mcp-midrun.mjs c), and a restart widens definitions. The MCP resource tools
      // are gated on input.server. Only MCP calls read the live list; if it cannot be read the call is denied.
      const mcpDenial = isMcpGated(input.tool_name) ? this.mcpGateDenial(input) : undefined
      if (mcpDenial) {
        this.log('warn', `Blocked ${input.tool_name} by ${this.agents.get(agentId)?.name ?? agentId}: ${mcpDenial}`)
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: mcpDenial } }
      }
      // An approved org change took a tool off the root's role: the running query's whitelist still has it until the
      // restart at idle, so the root's call is refused now, before any allow path (an org change never widens).
      const lostDenial = input.agent_id ? undefined : this.rootLostToolDenial(input.tool_name)
      if (lostDenial) {
        this.log('warn', `Blocked ${input.tool_name} by the orchestrator: ${lostDenial}`)
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: lostDenial } }
      }
      // delegate_agent's own caller is a first-in-first-out guess (HarnessCallerTracker), so the org chart is enforced
      // here from the hook's agent_type, before any allow path.
      if (input.tool_name === `${ORGAI_TOOL_PREFIX}${BRIDGE_HARNESS_TOOLS.delegate}`) {
        if (this.ctx.dispatchSpecialist && this.ctx.sessionLoop?.connect && isSpecialistBrief(input.tool_input)) {
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'OrgAI launches ready specialists automatically.' } }
        }
        const delegateDenial = this.delegateDenial(input)
        if (delegateDenial) {
          this.log('warn', `Blocked ${input.tool_name} by ${this.agents.get(agentId)?.name ?? agentId}: ${delegateDenial}`)
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: delegateDenial } }
        }
      }
      // The Skill gate comes first: no saved rule, auto-allow or later path may let an ungranted skill through.
      // It reads the LIVE grants (ctx.skills()), so an ungrant or a removal approved mid-run applies at the next call.
      if (input.tool_name === 'Skill') {
        let names: Map<string, RunSkill>
        try {
          names = this.skillNamesFor(this.skillPlugin)
        } catch (e) {
          const reason = 'OrgAI could not check which skills this agent may use, so the call was refused. Try again shortly.'
          this.log('warn', `Could not read the run's skills for a Skill call: ${(e as Error).message}`)
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }
        }
        const verdict = skillGate(input.tool_input, this.callerRole(input)?.id ?? '', names)
        if (!verdict.allow) {
          this.log('warn', `Blocked Skill call by ${this.agents.get(agentId)?.name ?? agentId}: ${verdict.reason}`)
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: verdict.reason } }
        }
        // skill.used is emitted from PostToolUse for this tool_use id, i.e. only once the call actually ran.
        this.gatedSkillCalls.set(input.tool_use_id, { agentId, skill: verdict.skill })
      }
      // Required delegation on SDK 0.3.318: SubagentHandback delivers the report to the caller when it runs, before
      // SubagentStop, and a block at SubagentStop after it is ignored (the agent ends anyway). So a report with missing
      // required reports is told here, provisionally, and its handback denied; SubagentStop records the verdict. Only a
      // subagent has a handback contract: the root's call (no agent_id) is left to the CLI, which refuses it.
      if (input.tool_name === HANDBACK_TOOL && input.agent_id) {
        const reason = this.handbackDenial(input.agent_id, input.agent_type, input.tool_input)
        if (reason) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }
      }
      // An agent asking for rules OrgAI already asked about after an auto mode block (deniedCalls.ts): no second card.
      if (input.tool_name === `${ORGAI_TOOL_PREFIX}${PERMISSION_HARNESS_TOOLS.request}`) {
        const reason = this.deniedRequestRefusal(input.tool_input)
        if (reason) return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }
      }
      this.lastToolAgent.set(input.tool_name, agentId)
      if (input.tool_name.startsWith(ORGAI_TOOL_PREFIX)) this.harnessCallers.record(input.tool_name, input.tool_use_id, input.agent_id)
      const toolInput = (input.tool_input ?? {}) as Record<string, unknown>
      const key = permissionKey(input.tool_name, toolInput)
      this.pendingPermissionIssuers.set(key, [...(this.pendingPermissionIssuers.get(key) ?? []), agentId])

      if (input.tool_name === SPAWN_TOOL || input.tool_name === 'Task') {
        // Split execution without a rewrite (any rewrite of a well-formed spawn costs one auto mode classifier request,
        // permissions.md "spawns without a rewrite"): the context pack is read here from the brief's `Files:` line and
        // delivered at SubagentStart; the one-report-and-waiting note goes on a background launch's PostToolUse; a
        // model-written run_in_background: true for a report that is not required is left as written (sdk-facts 12-14).
        const parentSlug = input.agent_type ?? this.root.slug
        const requested = String(toolInput.subagent_type ?? '')
        const denySpawn = (reason: string): HookJSONOutput => {
          this.log('warn', `Blocked spawn: ${parentSlug} -> ${requested || '(unspecified)'}: ${reason}`)
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }
        }
        const checkSpawn = (excludePending?: string): { denial: string } | { parentRole: Role; target: Role } => {
          // A running caller of a retired role keeps that role. Its targets must come from the live roster.
          const parentRole = input.agent_type ? this.callerRole(input) : this.root
          const bridgedDenial = bridgedSpawnDenial(this.ctx, requested)
          if (bridgedDenial) return { denial: bridgedDenial }
          const removedDenial = this.removedRoleDenial(requested)
          if (removedDenial) return { denial: removedDenial }
          const bridgedSlugs = new Set(bridgedRolesOf(this.ctx).map((b) => b.slug))
          const allowedRoles = parentRole
            ? this.ctx.roles.filter((r) => parentRole.spawnable.includes(r.id) && !bridgedSlugs.has(r.slug))
            : []
          const target = allowedRoles.find((r) => r.slug === requested)
          if (!parentRole?.canSpawn || !target) {
            const allowedSlugs = allowedRoles.map((r) => r.slug)
            return { denial: parentRole?.canSpawn
              ? `The org chart does not let ${parentSlug} spawn "${requested || '(unspecified)'}". Allowed subagent_type values: ${allowedSlugs.join(', ') || 'none'}.`
              : `The org chart does not let ${parentSlug} spawn subagents. Do the work yourself.` }
          }
          // A newly added or changed role needs the agent definition from the next query.
          const pendingDenial = this.pendingRoleDenial(requested)
          if (pendingDenial) return { denial: pendingDenial }
          const planDenial = this.ctx.planSpawnRefusal?.()
          if (planDenial) return { denial: planDenial }
          // Approved spawns without an agent yet count toward the live caps.
          const extra = this.ctx.spawnCapAgents?.() ?? []
          const pending = [...this.spawnModes].filter(([id]) => id !== excludePending).map(([, entry]) => entry.roleId)
          // The native SDK cannot see agents executing in other queries.
          // Pending approved launches occupy capacity until task_started.
          const outside = extra.filter(a => a.state !== 'done' && a.state !== 'error' && !this.agents.has(a.id))
          if (outside.length && this.ctx.sessionLoop) {
            const local = [...this.agents.values()].filter(a => a.id !== ROOT_ID && a.state !== 'done' && a.state !== 'error')
            if (local.length + outside.length + pending.length >= effectiveSubagentLimits({ ...this.ctx.project, roles: this.ctx.roles }).concurrency)
              return { denial: 'All report slots are occupied or reserved. Wait for the next handoff.' }
          }
          const capDenial = spawnCapRefusal({
            project: this.ctx.project, roles: this.ctx.roles, roleId: target.id, agents: this.agents.values(),
            extraAgents: extra, pending
          })
          return capDenial ? { denial: capDenial } : { parentRole, target }
        }
        const checked = checkSpawn()
        if ('denial' in checked) return denySpawn(checked.denial)
        let { parentRole, target } = checked
        const requestedBrief = typeof toolInput.prompt === 'string' ? toolInput.prompt : ''
        const sessionLoop = this.ctx.sessionLoop
        if (sessionLoop?.connect && this.ctx.dispatchSpecialist && SPECIALIST_MARKER.test(requestedBrief)) {
          return denySpawn('OrgAI launches ready specialists automatically.')
        }
        if (!sessionLoop && SPECIALIST_MARKER.test(requestedBrief)) return denySpawn('Session specialists are unavailable in this run.')
        if (this.spawnModes.get(input.tool_use_id)?.specialist || this.preparingSpecialists.has(input.tool_use_id)) return denySpawn('This specialist spawn is already pending.')
        let specialist: SpecialistReservation | undefined
        try {
          specialist = sessionLoop?.reserve({ roleId: target.id, parentId: agentId, brief: requestedBrief })
        } catch (error) {
          return denySpawn(error instanceof Error ? datum(error.message, 300) : 'OrgAI could not reserve this specialist.')
        }
        const brief = specialist?.brief ?? requestedBrief
        const specialistHandle = specialist?.handle.toLowerCase()
        let guidance: string | undefined
        let release: ((agentId?: string) => void) | undefined
        let assignmentCurrent: (() => boolean) | undefined
        let cancelled: (() => boolean | undefined) | undefined
        let handleReserved = false
        let pendingRegistered = false
        let preparationCancelled = false
        const cancelPreparation = () => {
          if (!specialist || preparationCancelled) return
          preparationCancelled = true
          if (specialistHandle && handleReserved) this.specialistHandles.delete(specialistHandle)
          specialist.cancel()
        }
        const cancelledDenial = 'The assignment was cancelled before the report could start.'
        try {
          try {
            if (specialist && specialistHandle) {
              if (this.specialistHandles.has(specialistHandle) || [...this.spawnHandles.values()].some((handle) => handle.toLowerCase() === specialistHandle)) {
                return denySpawn('This specialist handle is already in use.')
              }
              this.specialistHandles.add(specialistHandle)
              this.handles.reserve(specialist.handle)
              handleReserved = true
              this.preparingSpecialists.set(input.tool_use_id, cancelPreparation)
              options?.signal?.addEventListener('abort', cancelPreparation, { once: true })
            }
            if (this.ctx.prepareAssignment || specialist) {
              const interruptGeneration = this.assignmentInterruptGeneration
              const restarts = this.restarts
              cancelled = () => options?.signal?.aborted || this.abort.signal.aborted || this.ending ||
                this.held || this.interruptPending || this.capTripped || this.limited ||
                this.assignmentInterruptGeneration !== interruptGeneration || this.restarts !== restarts ||
                preparationCancelled || specialist?.current() === false || assignmentCurrent?.() === false
              if (cancelled()) return denySpawn(cancelledDenial)
            }
            if (this.ctx.prepareAssignment) {
              const assignment = await this.ctx.prepareAssignment({
                roleId: target.id, brief, ...(input.agent_id ? { parentId: input.agent_id } : {})
              })
              release = assignment.release
              if (specialist) assignmentCurrent = assignment.current
              if (cancelled?.()) return denySpawn(cancelledDenial)
              if (input.agent_id && this.stoppedBackground.has(input.agent_id)) return denySpawn(STOPPED_REPORT_DENIAL)
              if (assignment.denial) return denySpawn(assignment.denial)
              const callerDenial = input.agent_id
                ? this.integrator.toolRefusal(input.agent_id, typeof input.cwd === 'string' && input.cwd ? input.cwd : undefined)
                : this.rootLostToolDenial(input.tool_name)
              if (callerDenial) return denySpawn(callerDenial)
              const current = checkSpawn()
              if ('denial' in current) return denySpawn(current.denial)
              if (current.target.id !== target.id) return denySpawn('The role changed while OrgAI prepared the assignment. Try again.')
              parentRole = current.parentRole
              target = current.target
              guidance = assignment.guidance
            }
            // Once registered, the pending spawn owns the slot and its permission snapshot until task_started.
            const spawnBrief = agentBriefOf(brief)
            this.spawnModes.set(input.tool_use_id, {
              modes: [...new Set([...this.modesInForce(), ...(this.parentModes(agentId) ?? [])])],
              caller: agentId,
              roleId: target.id,
              ...(spawnBrief ? { brief: spawnBrief } : {}),
              ...(release ? { release } : {}),
              ...(specialist ? { specialist } : {})
            })
            pendingRegistered = true
            release = undefined
          } finally {
            try {
              release?.()
            } finally {
              if (specialist) {
                if (this.preparingSpecialists.get(input.tool_use_id) === cancelPreparation) this.preparingSpecialists.delete(input.tool_use_id)
                options?.signal?.removeEventListener('abort', cancelPreparation)
                if (!pendingRegistered) cancelPreparation()
              }
            }
          }
        } catch {
          // SDK hook errors are non-blocking. Refuse the call if we could not complete preflight.
          this.finishPendingSpawn(input.tool_use_id)
          return denySpawn('OrgAI could not prepare the assignment, so the spawn was refused. Try again shortly.')
        }
        this.setState(agentId, 'delegating', describe(input.tool_name, toolInput))
        // Writing reports get their own worktree when their parent is the orchestrator or is itself
        // isolated (nested isolation). A nested spawn runs from the parent's worktree, so Claude Code
        // cuts the child's branch from the parent's branch; the integrator merges it back into the
        // parent's worktree (see worktrees.ts). Writers under a non-isolated parent share its checkout.
        const parentIsolated = !input.agent_id || !!this.integrator.worktreeOf(input.agent_id)
        const updates: Record<string, unknown> = {}
        // Every report gets a handle so peers and its lead can reach it with SendMessage({to: handle}).
        const requestedHandle = typeof toolInput.name === 'string' && this.specialistHandles.has(toolInput.name.trim().toLowerCase()) ? undefined : toolInput.name
        const { handle, generated } = specialist ? { handle: specialist.handle, generated: true } : spawnHandle(this.handles, requested, requestedHandle)
        this.spawnHandles.set(input.tool_use_id, handle)
        if (generated && toolInput.name !== handle) updates.name = handle
        if (specialist) updates.prompt = brief
        // A call that already asks for the worktree is left as it is (the prompt tells the model to), but it is tracked
        // the same way, so the integrator merges its branch.
        const drop = new Set<string>()
        if (this.isolation && parentIsolated && canWrite(target)) {
          this.isolatedSpawns.set(input.tool_use_id, agentId)
          if (toolInput.isolation !== 'worktree') updates.isolation = 'worktree'
        } else if ('isolation' in toolInput) {
          // Isolation is the harness's decision: a worktree it does not track is never merged back, and a reader in one
          // does not see the checkout's uncommitted work. So an isolation the call wrote on its own is removed.
          drop.add('isolation')
          this.log('warn', `Dropped isolation on a spawn of ${requested}: the harness decides which reports get a worktree.`)
        }
        // Run staffing (orchestration-efficiency 4.3): the resolver decides the call's model alias and effort, the plan
        // guard included (near the weekly limit deep/top reports run on the everyday tier). Values the model wrote that
        // the resolver did not confirm are dropped. Decided only here, after every denial above.
        const staff = await this.staffSpawn(input.tool_use_id, input.agent_id, target, toolInput, specialist)
        if (cancelled && (cancelled() || !this.spawnModes.has(input.tool_use_id) ||
            (input.agent_id && this.stoppedBackground.has(input.agent_id)))) {
          this.staffingRefused(input.tool_use_id)
          return denySpawn(cancelledDenial)
        }
        if (specialist) {
          const current = checkSpawn(input.tool_use_id)
          if ('denial' in current || current.target.id !== target.id) {
            this.staffingRefused(input.tool_use_id)
            return denySpawn('denial' in current ? current.denial : cancelledDenial)
          }
        }
        for (const k of staff.drop) drop.add(k)
        // A value the call already carries is left as it is (no updatedInput for an unchanged call).
        if (staff.model !== undefined && staff.model !== toolInput.model) updates.model = staff.model
        if (staff.effort !== undefined && staff.effort !== toolInput.effort) updates.effort = staff.effort
        // For the waiting note at the call's PostToolUse (a background launch by the run's root).
        if (this.spawnMeta.size >= 100) this.spawnMeta.delete(this.spawnMeta.keys().next().value!)
        this.spawnMeta.set(input.tool_use_id, { roleId: target.id, byRoot: !input.agent_id && !this.ctx.bridgedChild, ...(staff.stepId ? { stepId: staff.stepId } : {}) })
        // Context pack (split-execution 3.2): read the Files line from the original brief before adding guidance.
        const named = briefFiles(brief)
        if (named.length) this.preparePack(input.tool_use_id, target, named, hookCwd, agentId)
        // Known items named in the brief go beside it. The new agent's id is unknown until task_started and the block
        // must be in this input, so no id is passed: no dedupe, and the row lands on the root (RuntimeContext.knowledgeContext).
        const knownItems = spawnKnowledge(this.ctx, brief, undefined, (m) => this.log('warn', m))
        if (knownItems) updates.prompt = withSpawnKnowledge(brief, knownItems)
        if (guidance) updates.prompt = [updates.prompt ?? brief, guidance].filter(Boolean).join('\n\n')
        // Required delegation (spec 5.4): a spawn that earns a receipt runs in the foreground, so the child's report and
        // the receipt reach the caller in one tool result. Adaptive spawns keep the SDK default (background).
        if (this.receiptBearingSpawn(parentRole, target) && toolInput.run_in_background !== false) updates.run_in_background = false
        this.countSpawn(requested, updates, drop)
        if (!Object.keys(updates).length && !drop.size) return {}
        const updated: Record<string, unknown> = { ...toolInput, ...updates }
        for (const k of drop) if (!(k in updates)) delete updated[k]
        return {
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            updatedInput: updated
          }
        }
      }

      // The first tool call from an isolated agent reveals its real worktree path.
      this.integrator.reportCwd(agentId, input.cwd)

      if (input.tool_name === MESSAGE_TOOL) this.onAgentMessage(agentId, toolInput, input.tool_use_id)

      // Proposal tools block on the user, so the node shows "waiting" until they decide; plan tools return at once.
      const harness = input.tool_name.startsWith(ORGAI_TOOL_PREFIX)
      const state = harness && isBlockingHarnessTool(input.tool_name.slice(ORGAI_TOOL_PREFIX.length)) ? 'waiting' : 'tool'
      this.setState(agentId, state, describe(input.tool_name, toolInput))
      // A hook 'allow' bypasses the permission system (mode, classifier and canUseTool alike; verified in
      // scripts/smoke-permission-hook.mjs). The harness's own tools carry their approval inside their round-trip,
      // and rules granted while the run is live (request_permission_rules, the rules panel) apply without a restart.
      if (harness) return hookAllow('OrgAI harness tool')
      // Every deny gate above let this call through: should auto mode's classifier deny it next, the permission_denied
      // message finds the input here (permissionDenied). Spawns returned above and never get an auto mode card.
      // Only the capped fields the rule and summary code reads (sightingOf), never Write / Edit contents, plus the exact
      // call for an allow-once answer (onceCanonical: the full shell command or MCP input, bounded; none for other tools);
      // PostToolUse and PostToolUseFailure drop the sighting of a call that ran.
      if (this.deniedSightings.size >= DENIED_CALL_SIGHTINGS) this.deniedSightings.delete(this.deniedSightings.keys().next().value!)
      this.deniedSightings.set(input.tool_use_id, {
        toolName: input.tool_name,
        ...sightingOf(toolInput),
        canonical: onceCanonical(input.tool_name, toolInput),
        cardInput: onceCardInput(input.tool_name, toolInput),
        agentId,
        ...(input.agent_type ? { agentType: input.agent_type } : {}),
        cwd: hookCwd
      })
      // Removed allowed folders (review M2): a file call under a folder the user removed while the run runs is asked
      // before every allow path below (quick edits, rules, allow-once, live folders), since the CLI may still hold the
      // folder as a working folder and would allow it on its own. canUseTool's card follows, as for any outside folder.
      const revokedAsk = this.revokedFolderAsk(agentId, input.tool_name, toolInput, hookCwd)
      if (revokedAsk) {
        this.log('info', `Asking about ${input.tool_name} by ${this.agents.get(agentId)?.name ?? agentId}: ${revokedAsk}`)
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: revokedAsk } }
      }
      // Chat (quick) session edit grant: after every deny gate above (self-control, build config, reference folders, MCP
      // grants), an edit whose every file is inside the chat's folder (quick/sessionEdits.ts; never .git, .claude, other
      // protected folders or config files, judged lexically and by real path) needs no card once the user answered
      // "Allow for session" on a covered edit (RunManager owns the flag). Relative paths resolve against the agent's cwd.
      if (quickEditFree(this.ctx, input.tool_name, toolInput, hookCwd)) return hookAllow("OrgAI: file edits in this chat's folder are allowed for this session")
      // Reference folders (H1): a shell command that runs inside one or names a path at, under or above one never takes
      // an allow path (saved, run or session rules, the CLI's settings rules, acceptEdits / auto pre-approval): it is
      // asked, and canUseTool's card names the folder with no suggestions. The cwd is the hook's (the CLI's current
      // folder for this agent), else the agent's worktree, else the project. An unreadable list asks too.
      if (SHELL_TOOLS.has(input.tool_name)) {
        const touch = this.shellReferenceTouch(input.tool_name, toolInput, hookCwd)
        if (touch) {
          this.stashReferenceTouch(input.tool_use_id, key, agentId, touch.folder)
          const reason = touch.folder
            ? referenceCommandMessage(touch.folder, touch.how ?? 'names')
            : 'OrgAI could not check the reference folders, so this command needs your approval.'
          this.log('info', `Asking about ${input.tool_name} by ${this.agents.get(agentId)?.name ?? agentId}: ${reason}`)
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason } }
        }
      }
      const baseOpts = this.safeMatchOptions(input.tool_name)
      if (!baseOpts) {
        // The folder lists could not be read (review L1): a shell call is asked (its card names no folder and an allow
        // grants this call only, like an unreadable reference list); other tools get no rule allow and go to the
        // normal permission flow.
        if (!SHELL_TOOLS.has(input.tool_name)) return {}
        this.stashReferenceTouch(input.tool_use_id, key, agentId, null)
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'OrgAI could not check the run\'s folders, so this command needs your approval.' } }
      }
      const matchOpts: MatchOptions = { ...baseOpts, effectiveCwd: hookCwd }
      // Matched even with no rules: a command made only of `cd` segments into the project or an allowed directory
      // runs nothing and needs no rule (ruleMatch.ts FREE_CD_LABEL).
      // Allow sources: RunManager's allowedRules (saved settings.local.json rules plus run grants; the run's grants only
      // on a trust-restricted run) and this session's card grants. Saved rules are read directly only when a context has
      // no allowedRules (review L4). Shell rules never reach the CLI (cliAllowedTools, toSdkSessionUpdates), so this is
      // their only allow path.
      const rules = [...new Set([...(this.ctx.allowedRules ? this.ctx.allowedRules() : claudeSavedRules(this.ctx)), ...this.sessionRules])]
      // A server an agent installed this run is never approved wholesale by a server-level rule (M3): its calls
      // ask per call unless an exact tool rule covers them.
      const usable = rules.length && input.tool_name.startsWith('mcp__') ? withoutServerRules(rules, this.agentInstalledMcp()) : rules
      const hit = matchingRule(input.tool_name, toolInput, usable, matchOpts)
      if (hit) return hookAllow(`OrgAI: allowed by saved rule ${hit}`)
      // An allow-once answer to an auto mode card (deniedCalls.ts): only here, after every deny gate above and beside the
      // rule allow. The identical call from the same agent in the same real folder consumes it (deleted first).
      if (this.takeOnceAllowance(agentId, input.tool_name, toolInput, hookCwd)) {
        this.log('info', `Allowed once by the user after auto mode blocked it: ${describe(input.tool_name, toolInput)} by ${this.agents.get(agentId)?.name ?? agentId}`)
        return hookAllow('OrgAI: allowed once by the user after auto mode blocked this exact call')
      }
      // A folder that joined the allowed folders after this query started (a folder offer card, the Allowed folders
      // panel): reads under it, and edits when the mode accepts edits, as for the project (liveFolderAllow). After every
      // deny gate above; uses the folder lists read for this call (baseOpts).
      const liveFolder = this.liveFolderAllow(agentId, input.tool_name, toolInput, hookCwd, baseOpts)
      if (liveFolder) return hookAllow(liveFolder)
      // Reviewer-4 H-A and its follow-up review (H1, M1-M3): the only shell allow rules the CLI still holds are those of
      // <project>/.claude/settings.json, and its matcher approves shapes ruleMatch refuses (`timeout 5 npm test
      // --script-shell=calc` under `Bash(npm test:*)`). When that file has a rule for this tool (or cannot be read), a
      // call the hook did not allow is asked, never left to the CLI's own match. A refused command under a saved, run or
      // session rule gets {}: the mode, the classifier and canUseTool decide, since the CLI holds none of those.
      // Per the Claude Code hooks docs, PreToolUse 'ask' prompts the user; that 'ask' beats a settings allow rule is
      // UNVERIFIED live (scripts/smoke-permission-hook.mjs could check it; it spends tokens and needs the user's consent).
      if (SHELL_TOOLS.has(input.tool_name)) {
        const reason = cliShellAskReason(input.tool_name, toolInput, cliProjectSettings(this.ctx, this.cliSettingsLoaded), matchOpts)
        if (reason) {
          this.log('info', reason)
          return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason } }
        }
      }
      return {}
    }

    const postToolUse: HookCallback = async (raw) => {
      const input = raw as PostToolUseHookInput
      const agentId = input.agent_id ?? ROOT_ID
      // The call ran: auto mode did not block it, so its sighting is not needed (deniedSightings).
      this.deniedSightings.delete(input.tool_use_id)
      this.hookCwds.delete(input.tool_use_id)
      const gated = this.gatedSkillCalls.get(input.tool_use_id)
      if (gated) {
        this.gatedSkillCalls.delete(input.tool_use_id)
        this.emit({ type: 'skill.used', runId: this.ctx.run.id, agentId: gated.agentId, skillId: gated.skill.id, name: gated.skill.name, at: Date.now() })
      }
      // Calls that never needed a permission prompt still leave an issuer queued; drop it now.
      const doneKey = permissionKey(input.tool_name, (input.tool_input ?? {}) as Record<string, unknown>)
      this.takeIssuer(doneKey, agentId)
      this.takeReferenceTouch(input.tool_use_id, doneKey, agentId)
      this.takeReferenceTouch(undefined, doneKey, agentId)
      const archPath = this.ctx.project.setup?.architecturePath
      if (!this.isSetup && archPath && (input.tool_name === 'Edit' || input.tool_name === 'Write')) {
        const filePath = ((input.tool_input ?? {}) as Record<string, unknown>).file_path
        if (isArchitectureFile(filePath, archPath)) {
          this.log('info', `${this.agents.get(agentId)?.name ?? agentId} updated ${archPath}`)
          void this.ctx.noteArchitectureUpdated().catch((e) => this.log('warn', `Could not record the architecture update: ${(e as Error).message}`))
        }
      }
      // Context pack (Claude): the files an agent read with Read, so the pack inlines only those (contextPack readPaths).
      if (input.tool_name === 'Read') this.noteRead(agentId, input.tool_input, input.tool_response, typeof input.cwd === 'string' && input.cwd ? input.cwd : this.agentCwd(agentId))
      // A subagent's report delivered through SubagentHandback is its report text at SubagentStop (this hook runs first).
      // A stopped report's hand-back is denied at PreToolUse; should one still run, it is not its report.
      if (input.tool_name === HANDBACK_TOOL && input.agent_id && !this.stoppedBackground.has(input.agent_id) && handbackDelivered(input.tool_response)) {
        const message = ((input.tool_input ?? {}) as { message?: unknown }).message
        if (typeof message === 'string') this.noteHandback(input.agent_id, message)
      }
      const a = this.agents.get(agentId)
      // Between tool calls the orchestrator's node shows the plan step it is on.
      const activity = (agentId === ROOT_ID && !this.isSetup ? stepActivity(this.ctx.getPlan()) : undefined) ?? 'Thinking…'
      if (a && a.state !== 'done' && a.state !== 'error') this.setState(agentId, 'thinking', activity)
      // A completed (foreground) spawn: the report reached the caller. Confirm it and hand the caller the receipt.
      const gate = this.ctx.delegation
      // Run staffing: when the spawn runs on other values than were asked (a clamp, the plan guard), its caller reads
      // one line about it beside the result (with the receipt, when there is one).
      const staffingNote = this.staffingNotes.get(input.tool_use_id)
      if (staffingNote) this.staffingNotes.delete(input.tool_use_id)
      if (input.tool_name !== SPAWN_TOOL && input.tool_name !== 'Task') {
        return staffingNote ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: staffingNote } } : {}
      }
      const launched = isAsyncLaunch(input.tool_response)
      // A background spawn (async_launched): its report arrives later through the CLI; track it until then.
      if (launched) this.noteBackgroundLaunch(input.tool_use_id, input.tool_response)
      let receipt: string | undefined
      if (gate) {
        const child = this.taskByToolUse.get(input.tool_use_id)
        // 'withheld': the child ended without handing its report back, so the caller got none (no delivery, no receipt).
        if (child && !launched && !handbackWithheld(input.tool_response)) {
          gate.delivered(child)
          receipt = gate.receiptText(child)
        }
      }
      // What was inlined from the brief's Files: line and what was left out (for a foreground spawn this arrives with
      // the report, late but still telling the lead which files the report had to read itself).
      const packLine = await this.packResultLine(input.tool_use_id)
      // The waiting note only where waiting is still ahead: a background launch (a foreground spawn's PostToolUse fires
      // once the report is back).
      const waiting = launched ? this.waitingNoteFor(input.tool_use_id) : undefined
      this.spawnMeta.delete(input.tool_use_id)
      const context = [receipt, staffingNote, packLine, waiting].filter((t): t is string => !!t).join('\n\n')
      return context ? { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: context } } : {}
    }

    // Note: the toolUseID passed to SubagentStart is a hook invocation id, not the Agent
    // tool_use id. The parent link comes from the task_started system message, which
    // arrives first and carries task_id (= agent_id), tool_use_id and subagent_type.
    const subagentStart: HookCallback = async (raw) => {
      const input = raw as SubagentStartHookInput
      // A report the harness stopped before it started stays settled: no live row, no pack.
      if (this.stoppedBackground.has(input.agent_id)) return {}
      // Should the CLI start a resumed report with this hook too (not seen live), that is a sign of its new activation.
      this.noteResumed(input.agent_id)
      const role = this.roleOfSlug(input.agent_type)
      const existing = this.agents.get(input.agent_id)
      if (!existing) this.noteActivity('subagent')
      this.upsert({
        ...(existing ?? this.ensureAgent(input.agent_id, { roleSlug: input.agent_type, parentId: ROOT_ID })),
        roleId: role?.id ?? null,
        roleSlug: input.agent_type,
        name: existing?.handle && this.specialistHandles.has(existing.handle.toLowerCase()) ? existing.name : role?.name ?? input.agent_type,
        state: 'thinking',
        activity: existing?.activity && existing.activity !== 'Starting…' ? existing.activity : 'Reading the brief…'
      })
      // Context pack: the files the lead named reach the report as this hook's additional context (sdk-facts check 13:
      // it reaches the subagent and is no spawn rewrite).
      const block = await this.packAtStart(input.agent_id, input.agent_type)
      return block ? { hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: block } } : {}
    }

    const subagentStop: HookCallback = async (raw) => {
      const input = raw as SubagentStopHookInput
      // A background report the harness already stopped (interrupt, session end): settled, nothing to record.
      if (this.stoppedBackground.has(input.agent_id)) return {}
      // The CLI's compaction summarizer runs as a nameless fork and stops like a subagent (agent_type '', never started
      // through task_started or SubagentStart; sdk-facts "Compaction"). It is not a report.
      if (!input.agent_type && !this.agents.has(input.agent_id)) return {}
      const a = this.ensureAgent(input.agent_id, { roleSlug: input.agent_type })
      // A repeated stop of an activation that already finished (the CLI asking it again to hand back): nothing new to record.
      if (a.state === 'done' && input.stop_hook_active) return {}
      // A stop of a report still counted as stopped: an activation ran that showed no sign of starting (no task_started, no
      // tool call). It ran all the same, so it is not waiting for a resume, and its branch is judged afresh below.
      if (this.stoppedReports.has(a.id)) {
        this.stoppedReports.delete(a.id)
        this.clearResumeWait(a.id)
        this.integrator.agentResumed(a.id)
      }
      // The report is what SubagentHandback delivered in this activation, else the closing text. A handed-back report has
      // already reached the caller and a block would be ignored, so the verdict is final (PreToolUse made the provisional one).
      const handback = this.handbacks.get(a.id)
      this.handbacks.delete(a.id)
      const reportText = handback ?? input.last_assistant_message ?? ''
      const open = handback === undefined
      const decision = this.ctx.delegation?.completion(a.id, { canCorrect: open, canWait: open, reportText })
      if (open && (decision?.action === 'wait' || decision?.action === 'correct') && decision.text) {
        // The subagent keeps going and gets the reason as a new turn (verified, sdk-facts). Not done, nothing integrated.
        this.transcript(a.id, { kind: 'system', text: decision.text }, { source: 'harness' })
        this.log('info', `${a.name}: ${decision.action === 'wait' ? 'told to wait for its required reports' : 'corrected: required reports are missing'}.`)
        return { decision: 'block', reason: decision.text }
      }
      const failed = decision?.action === 'fail'
      a.result = reportText
      a.state = 'done'
      a.activity = failed ? 'Skipped required reports' : 'Reported back'
      a.endedAt = Date.now()
      this.readTexts.forget(a.id)
      this.staffingBook.ended(a.id, staffingOutcome(failed ? 'failed' : 'completed', reportText))
      this.partial.clear(a.id, true)
      this.upsert(a)
      this.stoppedReports.add(a.id)
      this.reportFinished(a.id)
      // Its lead may be waiting on it: the lead's wait for a hand-back starts before this report's own merge settles it.
      this.workEnded(a.parentId)
      // Integrated only when nothing of its own is still going (IntegratorHost.busyWith); otherwise it waits, not finished.
      if (failed) void this.integrator.holdFailed(a.id, decision.missing ?? 'required reports missing')
      else void this.integrator.onSubagentFinished(a.id)
      return {}
    }

    const stop: HookCallback = async () => {
      this.setState(ROOT_ID, 'idle', 'Waiting for you')
      return {}
    }

    // After a compaction of the orchestrator's conversation (the stream said 'compacting'; a subagent's compaction runs
    // the same hook without an agent id and without that message, sdk-facts "Compaction"): the run's state, once.
    const sessionStart: HookCallback = async (raw) => {
      const input = raw as SessionStartHookInput
      if (input.source !== 'compact' || !this.rootCompacting || this.isSetup || this.reattachedSeq === this.compactSeq) return {}
      this.reattachedSeq = this.compactSeq
      const text = this.compactionState()
      if (!text) return {}
      this.log('info', `Re-attached the run's state after the compaction (${text.length} characters).`)
      return { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }
    }

    // A report's answered auto mode cards ride on its next tool call as additional context (whatever the decision; a
    // deny stays a deny). The root gets its answers as harness messages instead (deniedCallAnswered). So do harness notes
    // for that report (tellAgent: what happened to its own report's branch).
    const preToolUseWithAnswers: HookCallback = async (raw, toolUseId, options) => {
      const input = raw as PreToolUseHookInput
      const id = input.tool_use_id
      const out = await preToolUse(raw, toolUseId, options).catch((error: unknown): HookJSONOutput => {
        const prompt = (input.tool_input as { prompt?: unknown } | undefined)?.prompt
        const specialist = (input.tool_name === SPAWN_TOOL || input.tool_name === 'Task') && typeof prompt === 'string' && SPECIALIST_MARKER.test(prompt)
        // Hook errors alone do not block an SDK tool call. A specialist without a valid preflight must be denied.
        if (!this.spawnModes.has(id) && !specialist) throw error
        this.staffingRefused(id)
        return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Assignment preparation failed.' } }
      })
      const agentId = input.agent_id
      if (!agentId) return out
      const notes = [...(this.deniedAnswers.get(agentId) ?? []), ...(this.agentNotes.get(agentId) ?? [])]
      if (!notes.length) return out
      this.deniedAnswers.delete(agentId)
      this.agentNotes.delete(agentId)
      const prior = 'hookSpecificOutput' in out && out.hookSpecificOutput?.hookEventName === 'PreToolUse' ? out.hookSpecificOutput : { hookEventName: 'PreToolUse' as const }
      return { ...out, hookSpecificOutput: { ...prior, additionalContext: notes.join('\n\n') } }
    }

    // Review L1 (2026-12-04): a call that ran and failed reaches PostToolUseFailure instead of PostToolUse; it was not
    // blocked by auto mode either, so its sighting goes too (deniedSightings). That the CLI never fires this hook for a
    // permission denial is from the typings ("excludes permission-prompt time") and sdk-facts.md check 16 (a deny-rule
    // denial fired no hook); a classifier denial is UNVERIFIED live. Nothing else happens here.
    const postToolUseFailure: HookCallback = async (raw) => {
      const input = raw as PostToolUseFailureHookInput
      if (typeof input.tool_use_id === 'string') {
        this.deniedSightings.delete(input.tool_use_id)
        this.hookCwds.delete(input.tool_use_id)
        if (this.spawnModes.get(input.tool_use_id)?.specialist) this.staffingRefused(input.tool_use_id)
      }
      return {}
    }

    return {
      PreToolUse: [{ hooks: [preToolUseWithAnswers], ...(this.ctx.project.askBeforeStrongerModel === true ? { timeout: STRONGER_MODEL_HOOK_TIMEOUT_S } : {}) }],
      PostToolUse: [{ hooks: [postToolUse] }],
      PostToolUseFailure: [{ hooks: [postToolUseFailure] }],
      SubagentStart: [{ hooks: [subagentStart] }],
      SubagentStop: [{ hooks: [subagentStop] }],
      Stop: [{ hooks: [stop] }],
      SessionStart: [{ hooks: [sessionStart] }]
    }
  }

  /**
   * The SDK's total_cost_usd is cumulative for the query() and, on resume, may start from the
   * total the resumed transcript saved. Report only this run's spend. If the first result is below
   * the earlier run's cost, the SDK evidently did not carry the old total, so nothing is subtracted.
   */
  private runCost(sdkTotal: number): number {
    // Startup/crash results can omit accumulated spend. Preserve the last positive snapshot for this query.
    if (!Number.isFinite(sdkTotal) || sdkTotal <= 0 || (this.resumeCostBase !== null && sdkTotal <= this.lastSdkTotal)) return this.lastRunCost
    if (this.resumeCostBase === null) {
      // A restarted query resumes this run's own session: whether its total carries the earlier query's is unverified,
      // so the earlier total is subtracted only when the new one is at least that large.
      const base = this.restarts > 0 ? this.prevQuerySdkTotal : this.ctx.resumeSessionId ? (this.ctx.resumeBaseCostUsd ?? 0) : 0
      this.resumeCostBase = sdkTotal >= base ? base : 0
    }
    this.lastSdkTotal = sdkTotal
    this.lastRunCost = this.priorQueriesCost + Math.max(0, sdkTotal - this.resumeCostBase)
    return this.lastRunCost
  }

  private noteSecrets(resolved: ResolvedMcpServer[]): void {
    for (const s of collectSecrets(resolved, this.ctx.connection)) this.secrets.add(s)
  }

  /** Every server of the session: the harness's own plus the resolved MCP servers. */
  private mcpRecord(resolved: ResolvedMcpServer[], harnessServer = this.harnessServer, forArgv?: { env: Record<string, string> }): Record<string, McpServerConfig> {
    let record: Record<string, McpServerConfig>
    if (forArgv) {
      const split = toClaudeMcpServersForArgv(resolved)
      record = split.servers
      Object.assign(forArgv.env, split.env)
    } else record = toClaudeMcpServers(resolved)
    if (harnessServer) record[ORGAI_MCP] = harnessServer
    return record
  }

  /** The run's MCP servers with secrets, minus any a restarted query could not start with (droppedMcp). */
  private async resolvedServers(): Promise<ResolvedMcpServer[]> {
    const all = (await this.ctx.resolvedMcpServers?.()) ?? []
    if (this.ctx.bridgedChild && this.ctx.beginAssignment) {
      const granted = new Set(this.liveMcpServers().map((spec) => spec.name))
      return all.filter((server) => granted.has(server.spec.name) && !this.droppedMcp.has(server.spec.name))
    }
    return this.droppedMcp.size ? all.filter((r) => !this.droppedMcp.has(r.spec.name)) : all
  }

  /** The run's MCP servers as they are now (project servers plus run-scoped installs, with the card's roles). */
  private liveMcpServers(): McpServerSpec[] {
    const servers = this.ctx.mcpServers ? this.ctx.mcpServers() : (this.ctx.project.mcpServers ?? [])
    if (this.ctx.bridgedChild && this.ctx.beginAssignment) {
      return servers.filter((spec) => rolesGrantedServer(this.ctx.roles, servers, spec.name).length > 0)
    }
    return servers
  }

  /**
   * The role of the agent behind a hook call, for the MCP gate and the Skill gate alike: the root when there is no
   * agent_id; else the hook's own agent_type; else the role recorded for that agent id (task_started / SubagentStart).
   * agent_type comes first because the CLI states it on this very call for the agent making it, and it is the
   * subagent_type the spawn gate approved. The record is second-hand: ensureAgent() creates an entry with the guessed
   * slug 'general-purpose' when a message arrives before task_started, so it may be a guess until task_started lands
   * (stream messages and hook calls are not ordered against each other). Neither value comes from the model.
   * Exception (defence in depth): when the recorded role id is one an org change retired, the agent is judged on that
   * retired copy, so a later role reusing its slug never lends its canSpawn, spawnable or grants to an older agent.
   */
  private callerRole(input: { agent_id?: string; agent_type?: string }): Role | undefined {
    if (!input.agent_id) return this.root
    const recorded = this.agents.get(input.agent_id)?.roleId
    const retired = recorded ? this.retiredRoles().find((r) => r.id === recorded) : undefined
    if (retired) return retired
    const byType = input.agent_type ? this.roleOfSlug(input.agent_type) : undefined
    if (byType) return byType
    const roleId = this.agents.get(input.agent_id)?.roleId
    return roleId ? this.roleOfId(roleId) : undefined
  }

  /**
   * The root role now: the live ctx.roles object (an org change rewrites its prompt, tools and spawnable in place), with
   * the model and tier a live model switch chose. Read at call time; never cache it.
   */
  private get root(): Role {
    const live = this.ctx.roles.find((r) => r.id === this.rootId) ?? this.rootAtStart
    if (!this.switchedRoot && !this.liveEffort) return live
    const effort = this.liveEffort ? { effort: this.liveEffort } : {}
    if (!this.switchedRoot) return { ...live, ...effort }
    const { tier: _chartTier, ...rest } = live
    return { ...rest, model: this.switchedRoot.model, ...(this.switchedRoot.tier ? { tier: this.switchedRoot.tier } : {}), ...effort }
  }

  /** A role of the live roster by slug: the only lookup a spawn may be allowed from. */
  private liveRoleBySlug(slug: string): Role | undefined {
    return this.ctx.roles.find((r) => r.slug === slug)
  }

  /** A role by id: live first, else as an org change retired it (running agents of it finish on their start-time role). */
  private roleOfId(id: string): Role | undefined {
    return this.ctx.roles.find((r) => r.id === id) ?? this.retiredRoles().find((r) => r.id === id)
  }

  /**
   * The role behind an agent_type for attribution and the caller gates: the live role with that slug; else the role that
   * had that slug earlier in this run (renamed by an org change: its live object; removed: its retired copy). Never for
   * allowing a spawn (liveRoleBySlug).
   */
  private roleOfSlug(slug: string): Role | undefined {
    const live = this.liveRoleBySlug(slug)
    if (live) return live
    const id = this.slugIds.get(slug)
    return (id ? this.roleOfId(id) : undefined) ?? this.retiredRoles().find((r) => r.slug === slug)
  }

  /** Roles an org change removed from this run (ctx.retiredRoles); [] when unreadable. */
  private retiredRoles(): readonly Role[] {
    try {
      return this.ctx.retiredRoles?.() ?? []
    } catch {
      return []
    }
  }

  /**
   * The org-chart check for a delegate_agent call: the caller (callerRole: the root for the main thread) must have
   * canSpawn and list the bridged role named by tool_input.role (slug or id) in its spawnable. A role that is not
   * bridged falls through (the tool refuses it itself).
   */
  private delegateDenial(input: PreToolUseHookInput): string | undefined {
    const raw = (input.tool_input ?? {}) as Record<string, unknown>
    const wanted = typeof raw.role === 'string' ? raw.role.trim() : ''
    if (!wanted) return undefined
    const target = bridgedRolesOf(this.ctx).find((b) => b.slug === wanted || b.roleId === wanted)
    if (!target) return undefined
    const caller = this.callerRole(input)
    if (caller?.canSpawn && caller.spawnable.includes(target.roleId)) return undefined
    const callerName = caller?.name ?? input.agent_type ?? input.agent_id ?? 'this agent'
    return `Role ${callerName} may not delegate to ${target.name}.`
  }

  /** A native spawn of a role an approved org change removed from this run (its slug is not in the live roster). */
  private removedRoleDenial(slug: string): string | undefined {
    if (!slug || this.liveRoleBySlug(slug)) return undefined
    const id = this.slugIds.get(slug)
    const retired = this.retiredRoles().find((r) => r.slug === slug || (!!id && r.id === id && !this.ctx.roles.some((x) => x.id === id)))
    if (!retired) return undefined
    return `${datum(retired.name, 60)} was removed from the org chart in this run: no new agents of this role start (running ones finish as they started). Delegate to a role the chart still has, or do the work yourself.`
  }

  /** A native spawn of a role added or changed by an org change the running query's agent definitions do not hold yet. */
  private pendingRoleDenial(slug: string): string | undefined {
    const role = this.liveRoleBySlug(slug)
    const mark = role ? this.rosterStale.get(role.id) : undefined
    if (!role || !mark) return undefined
    const what = mark.added ? 'joined this run\'s org chart' : 'changed in this run\'s org chart'
    return `${datum(role.name, 60)} ${what}; it can be delegated to once the agents are idle and the session restarts, and the harness will message you then. Until then delegate to another role or carry on yourself.`
  }

  /**
   * A root call to a tool an approved org change took off the root's role while the running query (built before it)
   * still whitelists it: refused until the restart brings the root's definition in line. Only while the root's change
   * is pending, and only exact whitelist entries (MCP and Skill calls have their own live gates).
   */
  private rootLostToolDenial(toolName: string): string | undefined {
    if (!this.rosterStale.has(this.rootId) || !this.rootToolsLive || !this.queryRootSlug) return undefined
    const was = this.queryGrants?.get(this.queryRootSlug)?.tools
    if (!was?.has(toolName) || this.rootToolsLive.has(toolName)) return undefined
    return `The approved org chart took ${toolName} off the orchestrator's role, so it is not available in this run any more.`
  }

  /** The MCP gate for one call (mcp__ tools and the resource tools). Fails closed if the live server list cannot be read. */
  private mcpGateDenial(input: PreToolUseHookInput): string | undefined {
    try {
      return mcpCallDenial(input.tool_name, { role: this.callerRole(input), isRoot: !input.agent_id && !this.ctx.bridgedChild }, this.liveMcpServers(), this.harnessAudiences, input.tool_input)
    } catch (e) {
      this.log('warn', `Could not read the run's MCP servers for ${input.tool_name}: ${(e as Error).message}`)
      return 'OrgAI could not check which MCP servers this agent may use, so the call was refused. Try again shortly.'
    }
  }

  /** Match options plus the user's MCP servers (server-level card rules) for chooseSuggestions. */
  private suggestOptions(toolName: string, effectiveCwd?: string): SuggestOptions | null {
    const base = this.safeMatchOptions(toolName)
    if (!base) return null
    let live: McpServerSpec[] = []
    try {
      live = this.liveMcpServers()
    } catch {
      /* no server-level offers */
    }
    return { ...base, ...(effectiveCwd ? { effectiveCwd } : {}), userMcpServers: userMcpServerNames(live, this.agentInstalledMcp()) }
  }

  /** Servers agents installed during this run (attached mid-run, or run-scoped 'agent' installs): no server-level rule approves them. */
  private agentInstalledMcp(): Set<string> {
    let live: McpServerSpec[] = []
    try {
      live = this.liveMcpServers()
    } catch {
      /* the attached set alone */
    }
    return agentInstalledServers(live, this.ctx.project.mcpServers, this.attachedMcp)
  }

  /**
   * An install was approved mid-run. setMcpServers attaches the server to the live session at once (connection
   * errors surface here, and mcpServerStatus names its tools), but AgentDefinition.tools whitelists are exact and
   * fixed for the query (scripts/smoke-mcp-midrun.mjs a, b), so no whitelisted agent can call the tools yet. The
   * session is therefore re-created with resume and widened definitions once the orchestrator's turn has ended and
   * no report is running (maybeRestartForMcp), and the orchestrator is told then: availability 'after-idle'.
   */
  private async addMcpServer(spec: McpServerSpec): Promise<McpAttachResult> {
    // Every server an agent asked for counts as installed this run, attached or not (server-level rules skip it).
    this.attachedMcp.add(spec.name)
    this.knownDefs.set(spec.name, mcpDefinitionKey(spec))
    const resolved = await this.resolvedServers()
    this.noteSecrets(resolved)
    if (!resolved.some((r) => r.spec.name === spec.name)) throw new Error(`MCP server "${spec.name}" is not configured for this run.`)
    if (!this.q) throw new Error('The session is not running yet.')
    let result
    try {
      result = await this.q.setMcpServers(this.mcpRecord(resolved))
    } catch (e) {
      throw new Error(redactSecrets((e as Error).message ?? String(e), this.secrets))
    }
    const error = result.errors?.[spec.name]
    if (error) throw new Error(redactSecrets(error, this.secrets))
    const tools = await this.serverTools(spec.name, MCP_STATUS_WAIT_MS)
    this.pendingMcp.set(spec.name, tools)
    this.restartOrigin.tool = true
    this.log('info', `MCP server ${spec.name} is connected; the agents get its tools once the orchestrator's turn ends and no report is running (the session is resumed with the new tools).`)
    return { prefix: `mcp__${spec.name}__`, availability: 'after-idle', ...(tools.length ? { tools } : {}) }
  }

  /**
   * An approved propose_mcp_servers / propose_skills changed this run's project; ctx already returns the new config.
   * - MCP: setMcpServers with the live resolved list at once (an added or redefined server connects, a removed one is
   *   dropped from the session's dynamic servers), and the tool names of new servers are read when cheap. A removed
   *   server leaves every attach record (pendingMcp, a pending regrant, the latest restart, droppedMcp, attachedMcp), so
   *   no restart or fallback brings it back. A new or redefined server counts as installed this run (no saved
   *   server-level rule approves it, as for request_mcp_install).
   * - Skills: the Skill gate reads the live grants on every call, so an ungrant or a removal needs nothing more. A skill
   *   the run plugin does not hold (or whose files changed) needs a rebuilt plugin, i.e. a restart.
   * - Whitelists: the live agent definitions are compared with the running query's (grantsGained). A role that gains a
   *   tool rule, an MCP server or the Skill tool needs the query re-created at idle (the same restart as addMcpServer:
   *   idle detection, the withheld turn end, the budget floor, retries, fallback and pause).
   * Answers 'after-idle' when this change gains something only a restart gives (the orchestrator is told when it is in
   * effect), else 'now': removals, ungrants, turning a server off, a redefinition whose name every granted role already
   * whitelists, and a skill grant the plugin and the role's Skill tool already cover (the gate allows it at once; the
   * role's prompt lists it from the next restart or run). Rejects (the tool then says "from the next run") when the
   * session is not running or the live config cannot be read.
   */
  private async configChanged(change: ConfigChange): Promise<ConfigChangeResult> {
    return (await this.applyConfigChange(change, 'tool')).result
  }

  /**
   * RuntimeSession.hostConfigChanged: the user changed this run's project in OrgAI (or approved it in another session)
   * and RunManager has already moved ctx (project, roles, grants; rosterApplied for roles), exactly as before
   * configChanged. Applied the same way (setMcpServers now, a restart at idle when a whitelist grows, the skill plugin is
   * stale or the roster needs definitions; the live gates follow an ungrant or removal at once), with two differences:
   * - The orchestrator did not ask, so it is told: one harness message naming what changed and what is callable now
   *   (names through datum(), tool names through safeMcpToolNames, capped). When a restart is needed the restart notice
   *   carries it (one notice).
   * - It never starts a turn: the notice is never pushed to the input on its own, mid-turn or idle. It waits for the
   *   next message that goes to the orchestrator anyway (the user's, or a harness message the run itself causes such as
   *   a report hand-back or a plan nudge), and a restart notice that holds only the user's change waits the same way. A
   *   held run keeps it for the user's next message. The SDK writes every pushed message to the CLI at once
   *   (Query.streamInput in sdk.mjs loops over the prompt), so a notice pushed mid-turn could not be taken back if the
   *   turn ended before the CLI read it: the CLI would run it as a turn of its own. The orchestrator therefore learns of
   *   the change only with its next message, although the gates follow it at once. A restart still happens at once
   *   when the run is idle with nothing running.
   * Rejects for a setup-like or ending session and a session that is not running (the change applies from the next run).
   */
  async hostConfigChanged(change: ConfigChange): Promise<ConfigChangeResult> {
    if (this.ending || this.authFailed || this.abort.signal.aborted) throw new Error('The session is ending; the change applies from the next run.')
    const applied = await this.applyConfigChange(change, 'host')
    if (applied.restart) return applied.result
    let text: string
    try {
      text = this.hostNowNotice(change, applied)
    } catch (e) {
      // Never fails the change itself (the gates already follow it): a plain notice without the lists.
      this.log('warn', `Could not list the changed configuration for the orchestrator: ${redactSecrets((e as Error)?.message ?? String(e), this.secrets)}`)
      text = configChangeNotice({ servers: [], removed: [], host: 'only' })
    }
    this.deliverHostNotice(text, 'The user changed the configuration; in effect now')
    return applied.result
  }

  /** The 'now' notice of a host change: what it attached, removed or regranted, the skills and roles in the session now. */
  private hostNowNotice(change: ConfigChange, applied: { tools: Record<string, string[]>; upserted: string[]; lost: string[]; regranted: string[] }): string {
    const live = this.liveMcpServers()
    const on = new Set(live.filter((s) => s.enabled && !this.droppedMcp.has(s.name)).map((s) => s.name))
    // A server whose definition did not change only had its grants changed (an ungrant included): not "attached now".
    const servers = applied.upserted
      .filter((n) => on.has(n) && !applied.lost.includes(n))
      .map((name) => ({ name, tools: applied.tools[name] ?? [], roles: rolesGrantedServer(this.ctx.roles, live, name), ...(applied.regranted.includes(name) ? { regranted: true } : {}) }))
    let skills: SkillNoticeEntry[] | null | undefined
    if (change.skills) {
      try {
        skills = [...this.skillNamesFor(this.skillPlugin)]
          .filter(([, s]) => s.roleIds.length)
          .map(([name, s]) => ({ name, roles: this.ctx.roles.filter((r) => s.roleIds.includes(r.id)) }))
      } catch {
        skills = null
      }
    }
    return configChangeNotice({
      servers,
      removed: applied.lost,
      ...(skills !== undefined ? { skills } : {}),
      ...(change.roles ? { roster: this.rosterNotice(change.roles) } : {}),
      host: 'only'
    })
  }

  /** The orchestrator is in a turn (or one is about to start for a message already queued). */
  private rootBusy(): boolean {
    const root = this.agents.get(ROOT_ID)
    return this.turnInFlight || (!!root && root.state !== 'idle' && root.state !== 'done' && root.state !== 'error')
  }

  /**
   * Deliver a notice about the user's own change without starting a turn (review H1, third round): it is never pushed to
   * the input on its own, because the SDK hands every pushed message to the CLI at once (Query.streamInput) and the CLI
   * runs one that arrives after a turn's last tool round as a turn of its own. Held runs keep it for the user's next
   * message; otherwise it waits in hostNotices for the next message to the orchestrator. `restart`: the notice of the
   * restarted query being started (dropped again if that query dies before its init, dropFailedRestartNotes).
   */
  private deliverHostNotice(text: string, summary: string, opts: { restart?: boolean } = {}): void {
    if (opts.restart) this.noteRestartNotice(text)
    if (this.held || this.capTripped) {
      this.holdNotice(text, summary)
      return
    }
    this.hostNotices.push(text)
    this.transcript(ROOT_ID, { kind: 'system', text: summary, detail: text }, { source: 'harness' })
    this.log('info', 'The user changed the configuration; the orchestrator is told with the next message to it.')
  }

  /** A notice of the restarted query being started waits (held or for the next message): remember it until its init. */
  private noteRestartNotice(text: string): void {
    // After the restarted query's init the notice belongs to a query that started: no later failure takes it back.
    if (this.restarts > 0 && !this.queryInitSeen) this.restartNotes.add(text)
  }

  /**
   * A restarted query died before its init (review L, third round): the notices its restart left waiting (in heldNotices
   * or hostNotices, or carried by a message the dead query may have read) are taken out, so a retry's notice is the only
   * one and a fallback's "could not be applied" never follows an "in effect" for the same change.
   */
  private dropFailedRestartNotes(): void {
    const drop = this.restartNotes
    if (!drop.size) return
    this.restartNotes = new Set()
    this.heldNotices = this.heldNotices.filter((t) => !drop.has(t))
    this.hostNotices = this.hostNotices.filter((t) => !drop.has(t))
    for (const m of new Set([...this.preInit, ...this.input.peek()])) {
      const carrier = this.noteCarriers.get(m)
      if (!carrier) continue
      const kept = carrier.notes.filter((t) => !drop.has(t))
      if (kept.length === carrier.notes.length) continue
      const content = carrier.rebuild(kept)
      m.message.content = content
      this.noteCarriers.set(m, { ...carrier, notes: kept })
      const h = this.harnessMessages.get(m)
      if (h && typeof content === 'string') h.text = content
    }
  }

  /**
   * configChanged's work for both callers (`origin`): the tool path (an approved proposal of this run) and the host path
   * (hostConfigChanged). `restart` = this change made a config restart due (its notice will say what is in effect).
   */
  private async applyConfigChange(
    change: ConfigChange,
    origin: 'tool' | 'host'
  ): Promise<{ result: ConfigChangeResult; restart: boolean; tools: Record<string, string[]>; upserted: string[]; lost: string[]; regranted: string[] }> {
    if (this.isSetup) throw new Error('Setup-like runs do not take project config changes.')
    if (!this.q) throw new Error('The session is not running yet.')
    if (change.roles && !this.liveRoster) throw new Error('This session does not take org chart changes; they apply from the next run.')
    this.configGen += 1
    // Normally rosterApplied has marked the roles already (same tick as ctx.roles moved); marking again is idempotent
    // and covers a RunManager that did not call it.
    const roster = change.roles ? this.noteRosterChange(change.roles) : undefined
    const upserted = [...new Set(change.mcp?.upserted ?? [])]
    const removedNames = [...new Set(change.mcp?.removed ?? [])]
    const live = this.liveMcpServers()
    const byName = new Map(live.map((s) => [s.name, s]))
    const lost: string[] = []
    const fresh: string[] = []
    const regranted: string[] = []
    for (const name of removedNames) {
      this.forgetServer(name)
      lost.push(name)
    }
    for (const name of upserted) {
      const spec = byName.get(name)
      // Not in the run's list (e.g. a secret slot is still empty, so it never starts): treated like a removal.
      if (!spec) {
        this.forgetServer(name)
        lost.push(name)
        continue
      }
      // The user approved this definition: a server an earlier failed restart left out gets another try.
      this.droppedMcp.delete(name)
      const key = mcpDefinitionKey(spec)
      const known = this.knownDefs.get(name)
      this.knownDefs.set(name, key)
      if (!spec.enabled) {
        this.pendingMcp.delete(name)
        this.pendingConfig.regranted = this.pendingConfig.regranted.filter((n) => n !== name)
        lost.push(name)
        continue
      }
      if (known !== key) {
        this.attachedMcp.add(name)
        fresh.push(name)
      } else regranted.push(name)
    }

    const tools: Record<string, string[]> = {}
    if (upserted.length || removedNames.length) await this.syncMcpServers(fresh, tools)

    // Whitelists and the skill plugin: what only a re-created query can bring.
    const skillsPending = !!change.skills || this.pendingConfig.skills
    const stale = skillsPending && pluginStale(this.skillPlugin, this.ctx.skills?.() ?? [])
    const now = this.grantsNow()
    if (roster?.root) this.rootToolsLive = new Set(now.get(this.root.slug)?.tools ?? [])
    // Org changes: definitions for added / changed roles (and none for removed ones) and the root's prompt and tools
    // only come with a re-created query, so any roster change still waiting for one keeps a restart due.
    const gainedNow = grantsGained(this.liveGrants, now) || (!!change.skills && stale) || !!roster?.needsDefinitions
    const needRestart = grantsGained(this.queryGrants, now) || stale || !!this.pendingConfig.roles || !!roster
    this.liveGrants = now
    if (needRestart) {
      this.pendingConfig.due = true
      this.restartOrigin[origin] = true
      for (const n of fresh) this.pendingMcp.set(n, tools[n] ?? [])
      for (const n of regranted) if (!this.pendingConfig.regranted.includes(n)) this.pendingConfig.regranted.push(n)
      for (const n of lost) if (!this.pendingConfig.removed.includes(n)) this.pendingConfig.removed.push(n)
      if (change.skills) this.pendingConfig.skills = true
      if (change.roles) {
        const acc = (this.pendingConfig.roles ??= { added: [], changed: [], removed: [] })
        for (const k of ['added', 'changed', 'removed'] as const) for (const id of change.roles[k]) if (!acc[k].includes(id)) acc[k].push(id)
        // A role removed after it was added or changed in the same wait is only removed (and a re-added one only added).
        acc.added = acc.added.filter((id) => !change.roles!.removed.includes(id))
        acc.changed = acc.changed.filter((id) => !change.roles!.removed.includes(id))
        acc.removed = acc.removed.filter((id) => !change.roles!.added.includes(id))
      }
      this.log('info', 'A configuration change was approved; the agents get it once the orchestrator\'s turn ends and no report is running (the session is resumed with the new config).')
      // Normally the orchestrator is mid-turn (it called the proposal tool); if it is already idle, check now.
      if (!mcpRestartBlocker(this.restartState())) this.scheduleMcpRestart()
    } else {
      // Nothing a restart would add: an earlier pending config restart is not needed any more.
      this.pendingConfig = { due: false, regranted: [], removed: [], skills: false }
      if (!this.restartDue()) {
        this.restartOrigin = { host: false, tool: false }
        this.releaseTurnEnd()
      }
    }
    return {
      result: { availability: gainedNow ? 'after-idle' : 'now', ...(Object.keys(tools).length ? { tools } : {}) },
      restart: needRestart,
      tools,
      upserted,
      lost,
      regranted
    }
  }

  /**
   * Send the live resolved server list to the running query (setMcpServers), then read the tool names of `fresh`
   * servers into `tools`. A failure is logged (redacted) and never thrown: the next restart builds from the live list.
   * Skipped while a restart is under way (the old query is closing; the change is applied by a later restart).
   */
  private async syncMcpServers(fresh: string[], tools: Record<string, string[]>): Promise<void> {
    const resolved = await this.resolvedServers()
    this.noteSecrets(resolved)
    if (this.restarting || this.nextQuery) {
      this.log('info', 'A restart is under way; the MCP change reaches the session with a later restart.')
      return
    }
    let errors: Record<string, string> = {}
    try {
      const result = await this.q.setMcpServers(this.mcpRecord(resolved))
      errors = result.errors ?? {}
    } catch (e) {
      this.log('warn', `Could not update the session's MCP servers now (${redactSecrets((e as Error)?.message ?? String(e), this.secrets)}); the change applies when the session is re-created.`)
      return
    }
    for (const [name, err] of Object.entries(errors)) {
      if (fresh.includes(name)) this.log('warn', `MCP server ${name} did not connect: ${redactSecrets(String(err), this.secrets)}`)
    }
    const names = fresh.filter((n) => !errors[n] && resolved.some((r) => r.spec.name === n))
    const lists = await Promise.all(names.map((n) => this.serverTools(n, MCP_STATUS_WAIT_MS)))
    names.forEach((n, i) => {
      if (lists[i]!.length) tools[n] = lists[i]!
    })
  }

  /**
   * An approved org change (ConfigChange.roles; RunManager already rewrote ctx.roles in place): added and changed roles
   * are marked stale for the running query (the spawn gate refuses them until a query built after this generation
   * starts), removed ones need no mark (the live roster refuses them), and every live slug is remembered so running
   * agents of a renamed role still resolve a name.
   */
  private noteRosterChange(roles: NonNullable<ConfigChange['roles']>): { root: boolean; needsDefinitions: boolean } {
    this.markRoster(roles)
    this.log('info', 'An org chart change was approved: the added and changed roles can be delegated to once the session restarts at idle; removed roles start no new agents from now on.')
    return { root: roles.changed.includes(this.rootId), needsDefinitions: roles.added.length + roles.changed.length > 0 }
  }

  /**
   * RuntimeSession.rosterApplied: RunManager has just rewritten ctx.roles in place (same tick, before configChanged).
   * The spawn gate learns of the change here, so an added role (no agent definition in the running query) and a changed
   * one (a stale definition) are refused from this moment, and the root's lost tools with them. Synchronous, never
   * throws and never touches the query: a configChanged that later throws (or never comes) leaves these marks in place,
   * so the roles stay refused until a query built after this point starts (as the give-up path).
   */
  rosterApplied(change: { added: string[]; changed: string[]; removed: string[] }): void {
    try {
      // A new generation: a restart whose options are being built now does not count as holding this change.
      this.configGen += 1
      this.markRoster(change)
    } catch (e) {
      this.log('warn', `Could not note an approved org chart change: ${(e as Error)?.message ?? String(e)}`)
    }
  }

  /**
   * Mark added and changed roles stale for the running query at the current configGen (idempotent: a role keeps its
   * "added" flag), drop marks of removed ones (the live roster refuses them), remember every live slug, and, when the
   * root changed, read the root's whitelist under the live roster for rootLostToolDenial.
   */
  private markRoster(roles: { added: readonly string[]; changed: readonly string[]; removed: readonly string[] }): void {
    for (const r of this.ctx.roles) this.slugIds.set(r.slug, r.id)
    for (const id of [...roles.added, ...roles.changed]) {
      if (!this.ctx.roles.some((r) => r.id === id)) continue
      const added = roles.added.includes(id) || (this.rosterStale.get(id)?.added ?? false)
      this.rosterStale.set(id, { gen: this.configGen, added })
    }
    for (const id of roles.removed) this.rosterStale.delete(id)
    if (roles.changed.includes(this.rootId)) this.rootToolsLive = this.rootToolsUnderLiveRoster()
  }

  /**
   * The root's whitelist under the live roster. If the live MCP or skill config cannot be read, the role's own tools
   * and harness tools without them, keeping the old whitelist's MCP and Skill entries (those calls have their own live
   * gates); if even that fails, the previous value stays.
   */
  private rootToolsUnderLiveRoster(): Set<string> | undefined {
    try {
      return new Set(this.grantsNow().get(this.root.slug)?.tools ?? [])
    } catch {
      try {
        const own = grantSnapshot(buildAgents(this.ctx, this.harnessTools, this.isolation, { mcpServers: [] })).get(this.root.slug)?.tools ?? new Set<string>()
        const was = this.queryRootSlug ? this.queryGrants?.get(this.queryRootSlug)?.tools : undefined
        for (const t of was ?? []) if (t === 'Skill' || t.startsWith('mcp__')) own.add(t)
        return own
      } catch (e) {
        this.log('warn', `Could not read the orchestrator's tools under the approved org chart: ${(e as Error)?.message ?? String(e)}`)
        return this.rootToolsLive
      }
    }
  }

  /** A server left the project: drop it from every attach record so no restart, fallback or rule path brings it back. */
  private forgetServer(name: string): void {
    this.pendingMcp.delete(name)
    this.pendingConfig.regranted = this.pendingConfig.regranted.filter((n) => n !== name)
    this.lastRestart = {
      ...this.lastRestart,
      servers: this.lastRestart.servers.filter((n) => n !== name),
      tools: new Map([...this.lastRestart.tools].filter(([n]) => n !== name))
    }
    this.droppedMcp.delete(name)
    this.attachedMcp.delete(name)
    this.knownDefs.delete(name)
  }

  /** The whitelists the live config gives (live servers minus droppedMcp, the plugin's skills with live grants). */
  private grantsNow(plugin = this.skillPlugin): GrantSnapshot {
    const servers = this.liveMcpServers().filter((s) => !this.droppedMcp.has(s.name))
    return grantSnapshot(buildAgents(this.ctx, this.harnessTools, this.isolation, { mcpServers: servers }, this.skillNamesFor(plugin)))
  }

  /** A plugin's skills with the live grants (livePluginNames). Throws when ctx.skills() does. */
  private skillNamesFor(plugin: SkillPlugin | undefined): Map<string, RunSkill> {
    if (!plugin) return new Map()
    return this.ctx.skills ? livePluginNames(plugin, this.ctx.skills()) : new Map(plugin.names)
  }

  /** A restart is due: servers to attach (addMcpServer or a config change) or a config change that needs one. */
  private restartDue(): boolean {
    return this.pendingMcp.size > 0 || this.pendingConfig.due
  }

  /** Remove every plugin except the current query's (after its init) or all of them (stop, teardown). */
  private retirePlugins(): void {
    // The old query re-emits init on later turns: a plugin built for a restart that has not started yet stays.
    const keep = new Set([this.skillPlugin, this.pluginInFlight, this.nextQuery?.plugin])
    for (const p of this.plugins) {
      if (keep.has(p)) continue
      p.cleanup()
      this.plugins.delete(p)
    }
  }

  private cleanupPlugins(): void {
    for (const p of this.plugins) p.cleanup()
    this.skillPlugin?.cleanup()
  }

  /** Tool names (no prefix) a connected server reports through mcpServerStatus, polled for up to `waitMs`; [] when unknown. */
  private async serverTools(name: string, waitMs: number, q: Query | undefined = this.q): Promise<string[]> {
    if (!q || typeof q.mcpServerStatus !== 'function') return []
    const until = Date.now() + waitMs
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        const status = await Promise.race([
          q.mcpServerStatus(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('mcpServerStatus timed out')), Math.max(250, until - Date.now()))
          })
        ])
        const s = status.find((x) => x.name === name)
        // Tool names are the server's (untrusted): only plain identifiers are kept (review M1).
        if (s?.status === 'connected') return safeMcpToolNames((s.tools ?? []).map((t) => t.name)).slice(0, 200)
        if (s?.status === 'failed' || s?.status === 'needs-auth' || s?.status === 'disabled') return []
      } catch {
        return []
      } finally {
        clearTimeout(timer)
      }
      if (Date.now() >= until || this.abort.signal.aborted) return []
      await new Promise((r) => setTimeout(r, 250))
    }
  }

  private restartState(): McpRestartState {
    const root = this.agents.get(ROOT_ID)
    return {
      stopping: this.ending || this.authFailed || this.abort.signal.aborted,
      held: this.held || this.capTripped,
      limited: this.limited,
      // A turn the CLI started on its own (a report hand-back) shows as idle until its first assistant message arrives;
      // turnInFlight is set from its init, so the restart never closes the input under it.
      rootIdle: !!root && root.state === 'idle' && !this.turnInFlight,
      handingBack: this.backgroundHandBackPending(),
      liveReports: [...this.agents.values()].filter((a) => a.id !== ROOT_ID && a.state !== 'done' && a.state !== 'error').length,
      pendingInteractions: this.ctx.pendingInteractions(),
      backgroundTasks: this.backgroundTasks.size
    }
  }

  private clearRestartTimers(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer)
    if (this.restartCloseTimer) clearTimeout(this.restartCloseTimer)
    this.restartTimer = null
    this.restartCloseTimer = null
  }

  /**
   * A successful turn ended. With an MCP restart due and nothing blocking it, the continuation driver does not hear
   * of this turn end (its nudge would wake the orchestrator and starve the restart, review H1): the attach notice
   * re-engages the orchestrator instead, and the turn after it nudges normally. If the restart then does not happen,
   * the held turn end is handed to the driver (releaseTurnEnd), so the run never stalls.
   */
  private onTurnEnded(turnGen: number): void {
    if (this.restartDue() && !mcpRestartBlocker(this.restartState())) {
      this.turnEndDeferred = true
      this.deferredTurnGen = turnGen
      return
    }
    this.turnEndDeferred = false
    this.continuation.turnEnded(turnGen)
  }

  /** A non-subagent task ended; the last one to end lets a waiting MCP restart go ahead. */
  private backgroundTaskEnded(taskId: string): void {
    // A report that launched it may be waiting on it (busyWith).
    this.ownedTaskEnded(taskId)
    for (const [toolUseId, id] of this.rootShellTasks) {
      if (id !== taskId) continue
      this.rootShellTasks.delete(toolUseId)
      this.harnessBackgroundedShells.delete(toolUseId)
    }
    if (!this.backgroundTasks.delete(taskId)) return
    if (!this.backgroundTasks.size && this.restartDue()) this.scheduleMcpRestart()
  }

  /**
   * A report reached done / error. If it was the last thing holding a due restart back while the orchestrator is idle,
   * nothing else may come to check again (the CLI need not start a turn for it), so check shortly.
   */
  private reportSettled(): void {
    // Mid-turn the turn's own end checks again.
    if (this.rootBusy() || !this.restartDue() || this.ending || this.abort.signal.aborted || this.restarting || this.nextQuery) return
    this.scheduleMcpRestart()
  }

  /**
   * A root turn ended with a restart due: count the turn ends it could not happen at, and say so in the run log
   * (RESTART_WAIT_WARN_TURNS, then every RESTART_WAIT_REPEAT_TURNS) rather than wait silently. An unattended orchestrator
   * that keeps reports or background tasks running at every turn end never reaches the safe point.
   */
  private noteRestartWait(): void {
    if (!this.restartDue()) {
      this.restartWaits = 0
      return
    }
    const why = mcpRestartBlocker(this.restartState())
    if (!why) return
    this.restartWaits += 1
    const n = this.restartWaits
    if (n === RESTART_WAIT_WARN_TURNS || (n > RESTART_WAIT_WARN_TURNS && (n - RESTART_WAIT_WARN_TURNS) % RESTART_WAIT_REPEAT_TURNS === 0)) {
      this.log(
        'warn',
        `An approved configuration change has waited ${n} turns for the session to restart (${why}). It reaches the agents once the orchestrator ends a turn with no report, background task or decision card open.`
      )
    }
  }

  /** Give the continuation driver the turn end held back for a restart that did not happen. */
  private releaseTurnEnd(): void {
    if (!this.turnEndDeferred) return
    this.turnEndDeferred = false
    // A later turn end already reached the driver (a failed or skipped one clears the hold too): handing it this older
    // ok end would reset a provider failure streak and move its generation backwards (review follow-up 4).
    if (this.deferredTurnGen < this.continuation.turnGen) return
    this.continuation.turnEnded(this.deferredTurnGen)
  }

  /** Check for an MCP restart shortly after a turn ends (a report hand-back the SDK resumes with goes first). */
  private scheduleMcpRestart(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      void this.maybeRestartForMcp()
        .then((started) => {
          if (started) return
          // Waiting on the CLI to hand a finished background report back (bounded, BACKGROUND_HANDBACK_WAIT_MS): check
          // again, so a hand-back that never comes cannot leave the restart waiting for an event that never fires.
          if (this.restartDue() && !this.ending && !this.abort.signal.aborted && this.backgroundHandBackPending()) {
            this.scheduleMcpRestart()
            return
          }
          this.releaseTurnEnd()
        })
        .catch((e) => {
          this.log('warn', `MCP restart check failed: ${redactSecrets((e as Error).message ?? String(e), this.secrets)}`)
          this.releaseTurnEnd()
        })
    }, MCP_RESTART_DELAY_MS)
  }

  /**
   * The budget a restarted query may spend: the project's maxBudgetUsd minus what this run has cost so far (each query
   * would otherwise get the whole budget again, review M2). undefined = no budget set; null = nothing is left.
   */
  private restartBudget(): number | undefined | null {
    // An exec run's budget (ctx.budgetUsd, 0 allowed) replaces the project's; 0 is a real budget, never "none".
    // A project cap <= 0 is "no cap" (projectBudgetUsd), as it always was for desktop runs.
    const max = this.ctx.budgetUsd !== undefined ? this.ctx.budgetUsd : projectBudgetUsd(this.ctx.project)
    if (max === undefined || this.isSetup) return undefined
    const left = max - Math.max(0, this.lastRunCost, this.lastPricedTotal)
    // Below the minimum counts as nothing left: rounding it up would overshoot the budget (review N7).
    if (!(left >= MCP_RESTART_MIN_BUDGET_USD)) return null
    return left
  }

  /**
   * Re-create the query so the attached MCP servers reach every granted role: same session (resume), definitions
   * rebuilt from the live ctx.mcpServers(), hooks, harness tools, skills plugin, worktree state and agents kept. Only
   * when mcpRestartBlocker allows it; otherwise the next turn end tries again. If the new options cannot be built or
   * no budget is left, the old query keeps running with a run warning and the orchestrator is told the server waits
   * for the next run. Resolves true when the restart was set in motion.
   */
  private async maybeRestartForMcp(): Promise<boolean> {
    // A live permission mode change in flight holds the restart (review L2); it schedules the check again when done.
    if (this.pendingMode && this.restartDue()) {
      this.restartHeldByMode = true
      return false
    }
    if (!this.restartDue() || this.restarting || this.nextQuery || !this.sessionId) return false
    if (mcpRestartBlocker(this.restartState())) return false
    const budget = this.restartBudget()
    if (budget === null) {
      this.giveUpPendingMcp('this run has used its budget')
      return false
    }
    this.restarting = true
    // What this restart covers; anything a config change adds while the options are built stays pending (next restart).
    const pending = new Map(this.pendingMcp)
    const gen = this.configGen
    const pendingRoles = this.pendingConfig.roles
    const config: RestartConfig | undefined = this.pendingConfig.due
      ? {
          regranted: [...this.pendingConfig.regranted],
          removed: [...this.pendingConfig.removed],
          skills: this.pendingConfig.skills,
          ...(pendingRoles ? { roles: { added: [...pendingRoles.added], changed: [...pendingRoles.changed], removed: [...pendingRoles.removed] } } : {}),
          // Servers request_mcp_install attached count as the run's own (addMcpServer sets restartOrigin.tool).
          ...(this.restartOrigin.host ? { host: true } : {}),
          ...(this.restartOrigin.tool ? { tool: true } : {})
        }
      : undefined
    let plugin: SkillPlugin | null | undefined
    let built: Options
    try {
      // A skill change the run plugin does not cover: a fresh plugin from the live skills. The old one stays until a
      // query using the new one has started (retirePlugins at init), so a fallback can still load it.
      if (config?.skills) {
        const live = this.ctx.skills?.() ?? []
        if (pluginStale(this.skillPlugin, live)) plugin = this.newSkillPlugin(live)
        this.pluginInFlight = plugin ?? undefined
      }
      built = await this.buildOptions(this.sessionId, { maxBudgetUsd: budget, plugin })
    } catch (e) {
      this.restarting = false
      this.pluginInFlight = undefined
      this.dropUnusedPlugin(plugin)
      this.giveUpPendingMcp(redactSecrets((e as Error).message ?? String(e), this.secrets))
      return false
    }
    // Something may have started meanwhile (a user message, a nudge, a report); the next turn end tries again.
    this.pluginInFlight = undefined
    if (mcpRestartBlocker(this.restartState()) || !this.restartDue()) {
      this.restarting = false
      this.dropUnusedPlugin(plugin)
      return false
    }
    // Off the pending list now (review L1): a result while the notice is prepared cannot start a second restart.
    const tools = pending
    const servers = [...tools.keys()]
    for (const [name, t] of pending) if (this.pendingMcp.get(name) === t) this.pendingMcp.delete(name)
    if (this.configGen === gen) {
      this.pendingConfig = { due: false, regranted: [], removed: [], skills: false }
      this.restartOrigin = { host: false, tool: false }
    }
    this.restartWaits = 0
    this.restartForConfig = !!config
    this.restartHostOnly = !!config?.host && !config.tool
    this.nextQuery = {
      options: built,
      servers,
      tools,
      ...(plugin !== undefined ? { plugin, prevPlugin: this.skillPlugin ?? null } : {}),
      ...(config ? { config } : {})
    }
    this.restarting = false
    if (config) this.log('info', `Resuming the session to apply the approved configuration change${servers.length ? ` (MCP server${servers.length === 1 ? '' : 's'} ${servers.join(', ')})` : ''}.`)
    else this.log('info', `Resuming the session to attach the MCP server${servers.length === 1 ? '' : 's'} ${servers.join(', ')}.`)
    this.noteActivity('restart')
    // Close the old query's input: it ends once the CLI exits; anything pushed but unread moves to the next query.
    this.swapInput()
    this.armRestartClose()
    return true
  }

  /** After swapInput for a restart: close the old query if it has not ended on its own within MCP_RESTART_CLOSE_MS. */
  private armRestartClose(): void {
    const oldQ = this.q
    this.restartCloseTimer = setTimeout(() => {
      this.restartCloseTimer = null
      if (this.q !== oldQ || !this.nextQuery) return
      this.log('warn', 'The previous query did not end after its input closed; closing it.')
      try {
        oldQ.close()
      } catch {
        /* already closed */
      }
    }, MCP_RESTART_CLOSE_MS)
  }

  /**
   * Give the next query a fresh input stream: messages pushed but unread move over, and the old stream ends, so a query
   * that is closing (or died with a read still pending) cannot swallow a message meant for its successor.
   */
  private swapInput(): void {
    const old = this.input
    this.input = this.newInput()
    for (const m of old.drain()) this.input.push(m)
    old.end()
  }

  /**
   * A restarted query died before its init (review N2): give the next one a fresh stream holding every message the dead
   * query may have read (preInit) plus anything still unread, each once. Attach / not-attached notices of the dead
   * query are left out: startRestartedQuery sends them again.
   */
  private replayInput(): void {
    const old = this.input
    const unread = old.drain()
    old.end()
    this.input = this.newInput()
    const replay = [...this.preInit, ...unread.filter((m) => !this.preInit.includes(m))]
    for (const m of replay) {
      // Guarded sends already handed to the SDK are one-shot. Unread sends keep their original guard.
      if (!this.harnessMessages.get(m)?.restart && !this.submittedGuardedSends.has(m)) this.input.push(m)
    }
    this.preInit = []
  }

  /** A fresh run plugin from the live skills granted to some role; null when none is granted. Tracked for cleanup. */
  private newSkillPlugin(live: RunSkill[]): SkillPlugin | null {
    const granted = live.filter((s) => s.roleIds.length)
    if (!granted.length) return null
    const plugin = buildSkillPlugin(granted, this.ctx.run.id, (m) => this.log('warn', m))
    this.plugins.add(plugin)
    return plugin
  }

  /** A plugin built for a restart that did not happen: remove it (never the current one). */
  private dropUnusedPlugin(plugin: SkillPlugin | null | undefined): void {
    if (!plugin || plugin === this.skillPlugin) return
    plugin.cleanup()
    this.plugins.delete(plugin)
  }

  /** The pending servers and config changes cannot reach this session: warn, and tell the orchestrator they wait for the next run. */
  private giveUpPendingMcp(why: string): void {
    const names = [...this.pendingMcp.keys()]
    this.pendingMcp.clear()
    const config = this.pendingConfig
    this.pendingConfig = { due: false, regranted: [], removed: [], skills: false }
    const origin = this.restartOrigin
    this.restartOrigin = { host: false, tool: false }
    this.restartWaits = 0
    const other = config.due ? { regranted: config.regranted.filter((n) => !names.includes(n)), skills: config.skills, roles: !!config.roles } : undefined
    if (!names.length && !other?.regranted.length && !other?.skills && !other?.roles) return
    this.tellNotAttached(names, why, false, other, hostPart(origin))
  }

  /**
   * Warn and tell the orchestrator (or, while held, the user's next message) that servers could not be attached, or
   * that the role changes (`other.regranted`) and skill changes of an approved config change could not be applied.
   */
  private tellNotAttached(names: string[], why: string, restart = false, other?: { regranted: string[]; skills: boolean; roles?: boolean }, host?: 'only' | 'also'): void {
    const plural = names.length === 1 ? '' : 's'
    const parts: string[] = []
    if (other?.regranted.length) parts.push(`the role changes for the MCP server${other.regranted.length === 1 ? '' : 's'} ${other.regranted.map((n) => datum(n, 64)).join(', ')}`)
    if (other?.skills) parts.push('the skill changes')
    // The spawn gate keeps refusing the added and changed roles (rosterStale), so "from the next run" stays true.
    if (other?.roles) parts.push('the org chart changes (added or changed roles)')
    const rest = parts.join(' and ')
    // The user's change alone was not approved in this run (review L3).
    const whose = host === 'only' ? 'the user made in OrgAI' : 'approved this run'
    let text: string
    let summary: string
    if (names.length) {
      this.log('warn', `Could not attach the MCP server${plural} ${names.join(', ')} to this session: ${why}`)
      text = `[OrgAI harness] The MCP server${plural} ${names.map((n) => datum(n, 64)).join(', ')} could not be attached to this session (${datum(why, 300)}). It is available from the next run; continue without it.`
      if (rest) text += ` ${rest[0]!.toUpperCase()}${rest.slice(1)} ${whose} could not be applied either; they apply from the next run.`
      summary = `Could not attach the MCP server${plural} ${names.join(', ')}`
    } else {
      this.log('warn', `Could not apply the ${host === 'only' ? '' : 'approved '}configuration change to this session: ${why}`)
      text = `[OrgAI harness] ${rest[0]!.toUpperCase()}${rest.slice(1)} ${whose} could not be applied to this session (${datum(why, 300)}). They apply from the next run; continue without them.`
      summary = 'Could not apply the configuration change to this session'
    }
    if (host) text = text.replace(/^\[OrgAI harness\] /, `[OrgAI harness] ${HOST_CHANGE_LEAD} `)
    // The user's change alone never starts a turn (hostConfigChanged).
    if (host === 'only') {
      this.deliverHostNotice(text, summary, { restart })
      this.releaseTurnEnd()
    } else if (this.held || this.capTripped) {
      if (restart) this.noteRestartNotice(text)
      this.holdNotice(text, summary)
    } else this.notifyOrchestrator(text, 'Thinking…', { summary, restart })
  }

  /**
   * A restarted query failed before its init (review M4). First failure: resume once more with the same servers.
   * Second: resume without the newly attached servers (they may be what breaks the start; the orchestrator is told).
   * Third, or no budget left: no next query, and run() ends the session paused instead of failing the run.
   * Options that cannot be built count as a failed start too (review M2): each throw is one more failure, so this
   * gives up after at most three and never throws. `why` is the latest failure, already redacted.
   */
  private async recoverRestart(why: string): Promise<{ next?: NextQuery; why: string }> {
    for (;;) {
      this.restartFailures += 1
      const budget = this.restartBudget()
      if (budget === null || !this.sessionId) return { why }
      const { servers, tools, plugin, prevPlugin, config } = this.lastRestart
      // A rebuilt plugin is part of what may break the start: the fallback returns to the plugin it replaced.
      const rebuilt = plugin !== undefined
      let next: Omit<NextQuery, 'options'>
      if (this.restartFailures === 1) {
        this.log('warn', `The resumed session failed to start (${why}); trying once more.`)
        next = { servers, tools, ...(rebuilt ? { plugin, prevPlugin } : {}), ...(config ? { config } : {}) }
      } else if (this.restartFailures === 2 && (servers.length || rebuilt)) {
        for (const n of servers) this.droppedMcp.add(n)
        const left = [
          ...(servers.length ? [`the MCP server${servers.length === 1 ? '' : 's'} ${servers.join(', ')}`] : []),
          ...(rebuilt ? ['the rebuilt skills'] : [])
        ].join(' and ')
        this.log('warn', `The resumed session failed to start again (${why}); resuming without ${left}.`)
        next = {
          servers: [],
          tools: new Map(),
          dropped: servers,
          ...(rebuilt ? { plugin: prevPlugin ?? null, droppedSkills: true } : {}),
          // Definitions come from the live roster in every build, so an org change is in the fallback too. The origin
          // stays with it either way: a fallback for the user's change alone never starts a turn with its notice.
          ...(config ? { config: { regranted: [], removed: [], skills: false, ...(config.roles ? { roles: config.roles } : {}), ...(config.host ? { host: true } : {}), ...(config.tool ? { tool: true } : {}) } } : {})
        }
      } else return { why }
      try {
        return { next: { ...next, options: await this.buildOptions(this.sessionId, { maxBudgetUsd: budget, plugin: next.plugin }) }, why }
      } catch (e) {
        why = redactSecrets((e as Error)?.message ?? String(e), this.secrets)
        this.log('warn', `Could not prepare the resumed session (${why}).`)
      }
    }
  }

  /**
   * User messages a dead restarted query may have read before its init, or that still wait unread (review M1): they
   * never reached a query that started. Harness messages (notices, nudges, peer messages) are left out.
   */
  private undeliveredUserMessages(): number {
    const pending = new Set([...this.preInit, ...this.input.peek()])
    let n = 0
    for (const m of pending) if (!this.harnessMessages.has(m)) n += 1
    return n
  }

  /**
   * Before a restarted query starts (review L7): if an interrupt landed in the restart window, unread plan nudges are
   * dropped and other unread harness notices (already in the transcript) wait for the user's next message, so the
   * new query does not start a turn the user stopped. User messages stay queued.
   */
  private dropHeldHarnessMessages(): void {
    if (!this.held && !this.capTripped) return
    const queued = this.input.drain()
    let dropped = 0
    const moved = new Set<SDKUserMessage>()
    for (const m of queued) {
      const h = this.harnessMessages.get(m)
      if (!h) {
        this.input.push(m)
        continue
      }
      moved.add(m)
      if (h.nudge) dropped += 1
      else {
        // A restart notice moved here is sent again by a retried restart: the failed one's copy goes (dropFailedRestartNotes).
        if (h.restart) this.noteRestartNotice(h.text)
        // The notices it carried are kept one by one, so a failed restart can still take its own back.
        const carrier = this.noteCarriers.get(m)
        const own = carrier?.rebuild([])
        if (carrier && typeof own === 'string') this.heldNotices.push(...carrier.notes, own)
        else this.heldNotices.push(h.text)
      }
    }
    // Taken out of the input, so a restarted query that dies before its init must not replay them too (review L, third
    // round: the same notice reached heldNotices twice).
    if (moved.size) this.preInit = this.preInit.filter((m) => !moved.has(m))
    if (dropped) this.log('info', `Dropped ${dropped} queued plan nudge${dropped === 1 ? '' : 's'}: the run is held for the user.`)
  }

  /** Start the query that replaces the one an MCP restart ended, then tell the orchestrator what is attached. */
  private startRestartedQuery(next: NextQuery): void {
    this.dropHeldHarnessMessages()
    // The old query has ended: an Agent call it approved but never started cannot start in the new one (review L4).
    // Reports that did start keep their modes (reportModes); only these unstarted entries go.
    this.clearPendingSpawns()
    this.restarts += 1
    // A new CLI process: its level set of background tasks starts empty (sdk.d.ts background_tasks_changed).
    this.resetBackgroundLevel()
    this.queryInitSeen = false
    // No turn of the old query is running any more (review M2): the new query's init marks the next one.
    this.turnInFlight = false
    this.interruptPending = false
    // What the new query may read before its init: everything queued now plus what is pushed until then.
    this.preInit = this.input.peek()
    // A hand-back turn the CLI ran on the closing query left the root working / thinking, and that query's result is
    // skipped (nextQuery): no turn of the old query runs any more, so the root is idle (review M, third round), unless a
    // message already waits for the new query. Otherwise restartState().rootIdle stayed false and no restart came again.
    const root = this.agents.get(ROOT_ID)
    if (root && root.state !== 'idle' && root.state !== 'done' && root.state !== 'error' && !this.preInit.length) {
      const reportsRunning = [...this.agents.values()].some((x) => x.id !== ROOT_ID && x.state !== 'done' && x.state !== 'error')
      this.setState(ROOT_ID, 'idle', reportsRunning ? 'Waiting on reports…' : 'Waiting for you')
    }
    this.lastRestart = {
      servers: next.servers,
      tools: next.tools,
      ...(next.plugin !== undefined ? { plugin: next.plugin, prevPlugin: next.prevPlugin } : {}),
      ...(next.config ? { config: next.config } : {})
    }
    this.priorQueriesCost = this.lastRunCost
    this.prevQuerySdkTotal = this.lastSdkTotal
    this.resumeCostBase = null
    this.usageStreams.clear()
    this.rootUsageMessages.clear()
    this.harnessServer = harnessServerOf(next.options)
    // The plugin this query loads becomes the session's (the gate's names); the replaced one is removed at its init.
    if (next.plugin !== undefined) this.skillPlugin = next.plugin ?? undefined
    this.queryGrants = this.optionGrants.get(next.options)
    this.liveGrants = this.queryGrants
    this.rosterQueryStarted(next.options)
    this.queryBypass = next.options.allowDangerouslySkipPermissions === true
    this.queryMode = next.options.permissionMode ?? this.ctx.project.permissionMode
    this.q = query({ prompt: this.input, options: next.options })
    this.noteActivity('restart')
    const config = next.config
    if (next.dropped?.length || next.droppedSkills) {
      const why = `the resumed session would not start with ${(next.dropped?.length ?? 0) + (next.droppedSkills ? 1 : 0) === 1 ? 'it' : 'them'}`
      this.tellNotAttached(next.dropped ?? [], why, true, next.droppedSkills ? { regranted: [], skills: true } : undefined, hostPart(config))
      // The fallback is built from the live roster too: an org change it carries is in place, and the orchestrator hears so.
      if (config?.roles) this.sendAttachNotice(this.q, [], [], { removed: [], roster: this.rosterNotice(config.roles), ...(hostPart(config) ? { host: hostPart(config) } : {}) })
    } else if (next.servers.length || config) {
      const q = this.q
      // Never left unhandled (review N4): a failure still sends a notice with the known tool names and releases a
      // deferred turn end, so an unattended run does not stall.
      void this.announceAttached(next.servers, next.tools, q, config).catch((e) => {
        // A query that died before its init: its retry or fallback announces (and releases the turn end) instead.
        if (this.deadQueries.has(q)) return
        this.log('warn', `Could not read the attached MCP servers' grants: ${redactSecrets((e as Error)?.message ?? String(e), this.secrets)}`)
        try {
          const names = [...new Set([...next.servers, ...(config?.regranted ?? [])])]
          this.sendAttachNotice(q, names.map((name) => ({ name, tools: next.tools.get(name) ?? [] })), next.servers, config && { removed: config.removed, skills: config.skills ? null : undefined, ...(config.roles ? { roster: this.rosterNotice(config.roles) } : {}), ...(hostPart(config) ? { host: hostPart(config) } : {}) })
        } catch (e2) {
          this.log('warn', `Could not send the MCP attach notice: ${redactSecrets((e2 as Error)?.message ?? String(e2), this.secrets)}`)
        } finally {
          this.releaseTurnEnd()
        }
      })
    }
  }

  /** The run is held for the user: show a harness notice in the transcript and deliver it with the user's next message. */
  private holdNotice(text: string, summary: string): void {
    this.heldNotices.push(text)
    this.transcript(ROOT_ID, { kind: 'system', text: summary, detail: text }, { source: 'harness' })
  }

  /** After a restart: name the attached servers' tools (from the new query's mcpServerStatus) to the orchestrator. */
  private async announceAttached(servers: string[], known: Map<string, string[]>, q: Query, config?: RestartConfig): Promise<void> {
    const live = this.liveMcpServers()
    const liveNames = new Set(live.filter((s) => s.enabled).map((s) => s.name))
    // A config restart also names the re-granted servers; a server removed since is left out of the list.
    const names = [...new Set([...servers, ...(config?.regranted ?? [])])].filter((n) => !config || liveNames.has(n))
    const entries: { name: string; tools: string[]; roles: Role[] }[] = []
    for (const name of names) {
      const fresh = await this.serverTools(name, MCP_STATUS_WAIT_MS, q)
      entries.push({ name, tools: fresh.length ? fresh : (known.get(name) ?? []), roles: rolesGrantedServer(this.ctx.roles, live, name) })
    }
    let extra: Parameters<ClaudeSession['sendAttachNotice']>[3]
    if (config) {
      let skills: SkillNoticeEntry[] | null | undefined
      if (config.skills) {
        try {
          skills = [...this.skillNamesFor(this.skillPlugin)]
            .filter(([, s]) => s.roleIds.length)
            .map(([name, s]) => ({ name, roles: this.ctx.roles.filter((r) => s.roleIds.includes(r.id)) }))
        } catch {
          skills = null
        }
      }
      extra = {
        removed: config.removed.filter((n) => !liveNames.has(n)),
        ...(skills !== undefined ? { skills } : {}),
        ...(config.roles ? { roster: this.rosterNotice(config.roles) } : {}),
        ...(hostPart(config) ? { host: hostPart(config) } : {})
      }
    }
    this.sendAttachNotice(q, entries, servers, extra)
  }

  /**
   * What the post-restart notice says about an org change: the added / changed reports the new query holds definitions
   * for (live, not still marked stale by a later change), whether the root changed, and the removed roles' names.
   */
  private rosterNotice(ids: NonNullable<RestartConfig['roles']>): RosterNotice {
    const roles: Role[] = []
    for (const id of new Set([...ids.added, ...ids.changed])) {
      const r = this.ctx.roles.find((x) => x.id === id)
      if (r && r.id !== this.rootId && !this.rosterStale.has(r.id)) roles.push(r)
    }
    const live = new Set(this.ctx.roles.map((r) => r.id))
    const removed = ids.removed.filter((id) => !live.has(id)).map((id) => this.retiredRoles().find((r) => r.id === id)?.name ?? id)
    return { roles: roles.map((r) => ({ name: r.name, slug: r.slug })), root: ids.changed.includes(this.rootId) && !this.rosterStale.has(this.rootId), removed }
  }

  /**
   * Deliver the attach notice for query q (dropped if q is no longer current); while held it waits for the user. With
   * `extra` (a config restart) the notice is configChangeNotice: removed servers and the skills in the session too.
   */
  private sendAttachNotice(
    q: Query,
    entries: Parameters<typeof mcpAttachedNotice>[0],
    servers: string[],
    extra?: { removed: string[]; skills?: SkillNoticeEntry[] | null; roster?: RosterNotice; host?: 'only' | 'also' }
  ): void {
    if (this.abort.signal.aborted || this.q !== q || this.deadQueries.has(q)) return
    let text: string
    let summary: string
    if (extra) {
      text = configChangeNotice({
        servers: entries,
        removed: extra.removed,
        ...(extra.skills !== undefined ? { skills: extra.skills } : {}),
        ...(extra.roster ? { roster: extra.roster } : {}),
        ...(extra.host ? { host: extra.host } : {})
      })
      const parts = [
        ...(entries.length ? [`MCP server${entries.length === 1 ? '' : 's'} ${entries.map((e) => e.name).join(', ')} attached`] : []),
        ...(extra.removed.length ? [`${extra.removed.join(', ')} removed`] : []),
        ...(extra.skills !== undefined ? ['skills updated'] : []),
        ...(extra.roster ? ['org chart in place'] : [])
      ]
      summary = `Configuration change in effect${parts.length ? `: ${parts.join('; ')}` : ''}`
    } else {
      text = mcpAttachedNotice(entries)
      summary = `MCP server${servers.length === 1 ? '' : 's'} ${servers.join(', ')} attached`
    }
    // Only the user's own change (hostConfigChanged): never a turn of its own. The turn end held back for this restart
    // goes to the continuation driver, whose nudge (if any) then carries the notice.
    if (extra?.host === 'only') {
      this.deliverHostNotice(text, summary, { restart: true })
      this.releaseTurnEnd()
      return
    }
    // Held by an interrupt meanwhile: no new turn now; the notice goes with the user's next message.
    if (this.held || this.capTripped) {
      this.noteRestartNotice(text)
      this.holdNotice(text, summary)
      return
    }
    this.notifyOrchestrator(text, extra ? 'Using the new configuration…' : 'Using a new MCP server…', { summary, restart: true })
  }

  /** What lives for the whole run: the skills plugin and the bound harness tools. Called once, before the first query. */
  private prepare(): void {
    // Granted skills become a run-scoped plugin (orgai:<name>). Setup-like runs get none.
    if (!this.isSetup) {
      const granted = this.ctx.skills?.() ?? []
      if (granted.length) {
        this.skillPlugin = buildSkillPlugin(granted, this.ctx.run.id, (m) => this.log('warn', m))
        if (!this.skillPlugin.names.size) {
          this.skillPlugin.cleanup()
          this.skillPlugin = undefined
        } else this.plugins.add(this.skillPlugin)
      }
    }
    // The server definitions this session starts with; a config change that redefines one counts it as installed.
    try {
      for (const s of this.liveMcpServers()) this.knownDefs.set(s.name, mcpDefinitionKey(s))
    } catch {
      /* unknown: every upserted server then counts as new */
    }
    // The harness tools for this kind of run (setup / mcp-assist / work); the audience decides who sees which.
    this.harnessTools = harnessToolsFor(this.ctx, {
      watchCi: (runId, poll) => this.continuation.watchCi(runId, poll),
      integratePending: (wt) => this.integrator.integratePending(wt),
      onPlanUpdated: (plan) => {
        const root = this.agents.get(ROOT_ID)
        const activity = stepActivity(plan)
        if (root && activity && root.state !== 'done' && root.state !== 'error') this.setState(ROOT_ID, root.state, activity)
      },
      onDecided: () => {
        const a = this.agents.get(ROOT_ID)
        if (a && a.state === 'waiting') this.setState(ROOT_ID, 'thinking', 'Thinking…')
      },
      addMcpServer: (spec) => this.addMcpServer(spec),
      configChanged: (change) => this.configChanged(change),
      backgroundDelegation: {
        blocker: (caller, roleId) => this.backgroundBlocker(caller, roleId),
        started: (report) => {
          this.bridgedLive.set(report.agentId, report)
          this.noteActivity('subagent')
        },
        ended: (report, result, text) => this.backgroundEnded(report, result, text)
      }
    }, { nativeSkills: true })
    this.harnessAudiences = new Map(this.harnessTools.map((t) => [t.name, t.audience]))
  }

  /**
   * Query options. `resume` is the session to resume (an MCP restart); otherwise the run's own resumeSessionId.
   * A fresh in-process harness server is built each time (same bound tools, mcpServers.orgai); the caller installs
   * it as this.harnessServer when its query starts (harnessServerOf). Agent definitions come from the live server list.
   * `opts.maxBudgetUsd` replaces the project's budget (a restart passes what is left of it, restartBudget()).
   * `opts.plugin` is the skill plugin the query loads (a config restart's rebuilt one; null = none; undefined = the
   * session's current one). Its skills carry the live grants; a skill removed since it was copied is left out.
   * `opts.effort` is the root effort to build with instead of the root's own (setEffort's rebuild, before it commits).
   */
  private async buildOptions(resume?: string, opts: { maxBudgetUsd?: number; plugin?: SkillPlugin | null; effort?: Effort } = {}): Promise<Options> {
    const { project } = this.ctx
    // Read before any await: an org change approved while this build runs counts as not in it (rosterQueryStarted).
    const rosterGen = this.configGen
    // Resolved first and per build (cli-standalone 6.1): no runtime fails the run before anything else is set up.
    const executable = requireClaudeExecutable(process.env)
    // The automatic subagent depth stays as the run started: an org change never moves the subagent limits.
    const env = buildEnv(this.ctx, process.env, { limitRoles: this.limitRoles })
    if (usesProxy(this.ctx) && env.ANTHROPIC_BASE_URL) {
      if (!this.toolGateway && claudeRouteForMlflow(env.ANTHROPIC_BASE_URL)) {
        this.log('warn', 'Claude is using the Databricks MLflow route. In Settings > AI providers, open this proxy, choose Set Claude route, save and reconnect. Testing the model list does not test Claude messages.')
      }
      this.toolGateway ??= startClaudeToolGateway(env.ANTHROPIC_BASE_URL, {
        token: env.ANTHROPIC_AUTH_TOKEN, apiKey: env.ANTHROPIC_API_KEY
      }, {
        onFailure: gatewayFailureLogger((line) => this.log('warn', line)),
        allowClaudeCompatibilityRetry: () => {
          if (this.ending || this.abort.signal.aborted || this.held || this.limited || this.capTripped || this.ctx.assignmentCurrent?.() === false) return false
          this.log('warn', 'Databricks returned HTTP 400. Retrying the same Claude model once with fewer optional reasoning settings and beta headers.')
          return true
        },
        ...gatewayBudgetOptions(this.ctx, () => this.ending || this.abort.signal.aborted || this.held || this.limited || this.capTripped)
      })
      const gateway = await this.toolGateway
      this.secrets.add(gateway.baseUrl)
      this.secrets.add(new URL(gateway.baseUrl).pathname.slice(1))
      if (this.abort.signal.aborted || this.ending) { gateway.close(); throw new Error('Session ended.') }
      env.ANTHROPIC_BASE_URL = gateway.baseUrl
    }
    const plugin = opts.plugin === undefined ? this.skillPlugin : (opts.plugin ?? undefined)
    const skillMap = this.skillNamesFor(plugin)
    const skillNames = [...skillMap.keys()]
    const tools = this.harnessTools
    const reportsLive = (): boolean => [...this.agents.values()].some((a) => a.id !== ROOT_ID && a.state !== 'done' && a.state !== 'error')
    const harnessServer = buildHarnessServer(tools, this.harnessCallers, reportsLive, this.isSetup ? SETUP_TOOLS_INSTRUCTIONS : undefined, (id) => this.agents.get(id)?.roleId ?? undefined, (id) => this.agentCwd(id))

    // MCP servers: the project's (plus run-scoped installs) with secrets filled in, only these load (strictMcpConfig).
    // Servers a restarted query could not start with stay out of this session (recoverRestart).
    const resolved = (await this.resolvedServers())
    this.noteSecrets(resolved)
    const liveServers = this.liveMcpServers().filter((s) => !this.droppedMcp.has(s.name))

    // One read per query: a restarted query asks again, so an agent's mid-run edit gets settingSources [] on the restart.
    const settingSources = claudeSettingSources(this.ctx)
    this.cliSettingsLoaded = (settingSources?.length ?? 0) > 0
    // The orgai read allowance, read once per query (it reads the folder's config files): a resume or restart after the
    // project became untrusted (or an engagement) loses it, and the gate and the agents' prompts change together.
    // Never on a setup-like run (setup, org change, assistants): they keep the plain refusal.
    this.cliReads = !isSetupLikeRun(this.ctx.run.kind) && cliReadsAllowedForRun(this.ctx.run, this.ctx.project)
    // The root's effort (a live setEffort included): Options.effort below and the definitions' `session` are this one value.
    const rootEffort = opts.effort ?? sessionEffort(this.root)
    const options: Options = {
      cwd: project.path,
      agents: buildAgents(this.ctx, tools, this.isolation, { mcpServers: liveServers }, skillMap, { cliReads: this.cliReads, session: { effort: rootEffort } }),
      agent: this.root.slug,
      // Setup never edits files, so a plan-only project setting must not block the Architect's read tools.
      // An unattended ('auto') project keeps the classifier for the Architect's shell work too.
      permissionMode: claudePermissionMode(this.ctx),
      allowDangerouslySkipPermissions: claudeAllowsBypass(this.ctx),
      settingSources,
      hooks: this.buildHooks(),
      // stream_event messages drive the live "agent.partial" text; transcripts still come from complete messages.
      includePartialMessages: true,
      // Subagent text and thinking are not forwarded by default; the nested transcripts need them.
      forwardSubagentText: true,
      abortController: this.abort,
      env,
      stderr: (data) => {
        const line = this.stderrRedactor.push(data, this.secrets).trim()
        if (line) this.log('warn', line)
      },
      canUseTool: async (toolName, input, permOptions) => {
        // The harness's own tools carry their approval inside the proposal round-trip.
        if (toolName.startsWith(ORGAI_TOOL_PREFIX)) return { behavior: 'allow', updatedInput: input }
        const key = permissionKey(toolName, input)
        const agentId = this.takeIssuer(key) ?? this.lastToolAgent.get(toolName) ?? ROOT_ID
        const cwd = this.agentCwd(agentId)
        const toolUseId = typeof permOptions.toolUseID === 'string' && permOptions.toolUseID ? permOptions.toolUseID : undefined
        // Backstop for the PreToolUse self-control gate (a call that reached canUseTool without the hook). The hook's cwd
        // for this call (stashed by tool_use id) is the CLI's real one; the agent's worktree or the project otherwise.
        const selfDenial = this.selfControlDenial(agentId, toolName, input, (toolUseId && this.hookCwds.get(toolUseId)) || cwd)
        if (selfDenial) return { behavior: 'deny', message: selfDenial }
        // Backstop for the PreToolUse reference gate: never a card for an edit under a reference folder. The refusal row
        // is written here only when the hook did not already refuse (and write it for) this call.
        const edit = this.referenceEditRefusal(toolName, input, cwd)
        if (edit) {
          const refused = this.refusedEdits.get(key) ?? 0
          if (refused > 1) this.refusedEdits.set(key, refused - 1)
          else if (refused === 1) this.refusedEdits.delete(key)
          else this.referenceRefusalRow(agentId, edit.entry)
          return { behavior: 'deny', message: edit.reason }
        }
        // Removed allowed folders (review M2): a call under one is never auto-allowed here either; it gets the card.
        const revoked = this.revokedFolderAsk(agentId, toolName, input, (toolUseId && this.hookCwds.get(toolUseId)) || cwd) !== null
        // Backstop for the hook's quick session edit pre-approval (a covered edit after "Allow for session").
        if (!revoked && quickEditFree(this.ctx, toolName, input, cwd)) return { behavior: 'allow', updatedInput: input }
        // Backstop for the hook's live allowed folder allow (a read, or an accepted edit, under a folder granted after
        // this query started), should the CLI ask without the hook's allow; relative paths resolve against the hook's cwd.
        if (!revoked && this.liveFolderAllow(agentId, toolName, input, (toolUseId && this.hookCwds.get(toolUseId)) || cwd, this.safeMatchOptions(toolName))) {
          return { behavior: 'allow', updatedInput: input }
        }
        // A shell, Read, Glob or Grep call touching a reference folder: the card names the folder, offers no rule
        // (RunManager narrows any allow to 'once'), and an allow grants this call only.
        // The hook's finding for this exact call: keyed by tool_use id (permOptions.toolUseID, 0.3.312 typings), else
        // permissionKey + agent (review L6).
        let ref = this.cardReferenceTouch({ key, agentId, ...(toolUseId ? { toolUseId } : {}) }, toolName, input, cwd)
        // Folder lists unreadable now (review L1): no suggestions; a shell call is asked like an unreadable reference
        // list (an allow grants this call only).
        const suggestOpts = ref ? null : this.suggestOptions(toolName, cwd)
        if (!ref && !suggestOpts && SHELL_TOOLS.has(toolName)) ref = { folder: null }
        this.setState(agentId, 'waiting', `Needs approval: ${describe(toolName, input)}`)
        // The SDK can forbid a "don't ask again" choice for asks whose rule would grant too much.
        // A trust-restricted run never gets a setMode suggestion (it stays ask-only after "allow for session").
        const suggestions = !suggestOpts
          ? []
          : restrictedSafeSuggestions(
              this.ctx,
              chooseSuggestions(
                toolName,
                input,
                permOptions.suggestions?.length ? fromSdkSuggestions(permOptions.suggestions) : undefined,
                !!permOptions.suppressAlwaysAllowRule,
                suggestOpts
              )
            )
        // A Chat (quick) run's covered edit also offers "Allow for session" (quick/sessionEdits.ts). That suggestion is on
        // the card only: allowWithScope gets `suggestions` without it, so it never becomes updatedPermissions or a mode.
        const card = ref ? { suggestions, ruleLabels: suggestionLabels(suggestions) } : quickEditCard(this.ctx.run, toolName, input, cwd, suggestions)
        const decision = await this.ctx.requestPermission({
          agentId,
          toolName,
          input,
          summary: describe(toolName, input),
          ...(card.suggestions.length ? { suggestions: card.suggestions, ruleLabels: card.ruleLabels } : {}),
          ...(ref?.folder ? { referenceFolder: ref.folder } : {})
        })
        const a = this.agents.get(agentId)
        if (a && a.state === 'waiting') this.setState(agentId, 'tool', describe(toolName, input))
        if (decision.behavior === 'allow' && ref) return { behavior: 'allow', updatedInput: input }
        if (decision.behavior === 'allow') return this.allowWithScope(decision, suggestions, input, toolName, suggestOpts)
        return { behavior: 'deny', message: decision.message }
      }
    }
    // Allowed and reference directories (live: folders granted during the run join the next build, a config restart
    // included). Reference folders are readable here and kept read-only by the PreToolUse reference gate.
    const dirs = claudeAdditionalDirectories(this.ctx)
    // Folders a card's session or project allow gave the CLI in an earlier query of this session (a restart must not
    // drop them): still grantable now, never a revoked one.
    for (const d of this.carriedCardDirs()) if (!dirs.some((x) => pathKey(x) === pathKey(d))) dirs.push(d)
    if (dirs.length) options.additionalDirectories = dirs
    options.pathToClaudeCodeExecutable = executable
    const mcpSecretEnv: Record<string, string> = {}
    options.mcpServers = this.mcpRecord(resolved, harnessServer, { env: mcpSecretEnv })
    if (Object.keys(mcpSecretEnv).length) options.env = { ...env, ...mcpSecretEnv }
    options.strictMcpConfig = true
    // Servers go over stdin in the initialize request, off the claude child's command line (the SDK default since
    // 0.3.339, set here so a later default cannot move them back to argv). Needs Claude Code 2.1.326+: an older one named
    // by ORGAI_CLAUDE_PATH fails at startup. The ${VAR} placeholders still apply (token-free probe on the bundled 2.1.339).
    options.mcpServersDelivery = 'initialize'
    const plugins = toClaudePlugins(this.ctx.plugins?.())
    if (plugin && skillNames.length) {
      plugins.push({ type: 'local', path: plugin.path, skipMcpDiscovery: true })
      // Options.skills only adds Skill(<name>) allow rules (verified in sdk.mjs); the PreToolUse gate is the filter.
      options.skills = skillNames
      options.settings = { disableBundledSkills: true }
    }
    // Repo skills load under settingSources ['project']; never run their inline !`cmd` shell injection
    // (Settings.disableSkillShellExecution, present in sdk.d.ts and the bundled claude.exe).
    options.settings = { ...(options.settings as object | undefined), disableSkillShellExecution: true }
    if (plugins.length) options.plugins = plugins
    // "Always allow (project)" rules live in .claude/settings.local.json, which settingSources ['project'] does not load.
    // A quick run never reads the user's folder for rules: its grants arrive through allowedRules() (the PreToolUse hook).
    // A server an agent installed this run is never approved wholesale by a saved server-level rule (review M3).
    // Shell rules stay with the PreToolUse hook (ruleMatch.ts), never the CLI's prefix match (reviewer-4 H-A).
    const savedRules = cliAllowedTools(withoutServerRules(claudeSavedRules(this.ctx), this.agentInstalledMcp()))
    if (savedRules.length) options.allowedTools = savedRules
    if (this.root.model && this.root.model !== 'inherit') {
      if (validModelId(this.root.model)) options.model = this.root.model
      else this.log('warn', 'The root role has an invalid model id; using the CLI default.')
    }
    // The root's chart effort: an AgentDefinition.effort does not reach the Options.agent root (smoke check 5).
    // Built here, so every restart and resume (they all come through buildOptions) keeps it, a live setEffort included.
    if (rootEffort) options.effort = rootEffort
    if (opts.maxBudgetUsd !== undefined) options.maxBudgetUsd = opts.maxBudgetUsd
    else if (!this.isSetup) {
      // ctx.budgetUsd (exec runs, the chain's prior cost already taken off) wins; 0 is a real budget (cli-spec 6.2(3)).
      // A project cap <= 0 means no cap (projectBudgetUsd).
      const budget = this.ctx.budgetUsd !== undefined ? this.ctx.budgetUsd : projectBudgetUsd(project)
      if (budget !== undefined) options.maxBudgetUsd = budget
    }
    const resumeId = resume ?? this.ctx.resumeSessionId
    if (resumeId) options.resume = resumeId
    if (options.agents) this.optionGrants.set(options, grantSnapshot(options.agents))
    this.optionRoster.set(options, { gen: rosterGen, rootSlug: options.agent ?? this.root.slug, effort: rootEffort })
    return options
  }

  /**
   * A query built from `options` is starting: its agent definitions hold every org change up to the generation read
   * before its build, so those roles may be spawned from now on; later ones stay refused until the next restart. Its
   * additionalDirectories become queryDirs (liveFolderAllow).
   */
  private rosterQueryStarted(options: Options): void {
    this.queryDirs = new Set((options.additionalDirectories ?? []).filter((d) => typeof d === 'string' && d.length > 0).map((d) => pathKey(d)))
    const built = this.optionRoster.get(options)
    // The new query carries its root effort in its own build (Options.effort and the definitions built against it).
    this.queryBuilt = built ? { effort: built.effort } : undefined
    if (!built) return
    this.queryRootSlug = built.rootSlug
    for (const [id, mark] of this.rosterStale) if (mark.gen <= built.gen) this.rosterStale.delete(id)
  }

  /** Allow result for a decision; session and project scopes add the suggested rules for the rest of the session. */
  private allowWithScope(
    decision: Extract<PermissionDecision, { behavior: 'allow' }>,
    suggestions: PermissionSuggestion[],
    input: Record<string, unknown>,
    toolName: string,
    cardOpts: SuggestOptions | null
  ): PermissionResult {
    // Folder lists unreadable now (review L1): this call only, no rule kept.
    const opts = suggestions.length ? this.safeMatchOptions(toolName) : null
    if (!opts) return { behavior: 'allow', updatedInput: input }
    // Folder offer review N1: a folder the session or the project gets must be grantable by the card's own options
    // (real spelling, real path offerable, no PowerShell profile folder inside); missing options grant no folder.
    const { kept, left } = grantableSuggestions(suggestions, cardOpts)
    if (left) this.log('info', `Left ${left} folder${left === 1 ? '' : 's'} out of the permission grant: not its real spelling, or a protected folder.`)
    const granted = applyAllowScope(
      this.ctx.project.path,
      quickSafeDecision(this.ctx, decision),
      kept,
      (level, message) => this.log(level, message),
      allowScopePersist(this.ctx),
      { toolName, input, opts }
    )
    if (!granted) return { behavior: 'allow', updatedInput: input }
    for (const r of allowRuleStrings(granted)) this.sessionRules.add(r)
    // Shell rules stay in sessionRules (the hook's allow path, kept across a restarted query) and never reach the CLI (H1).
    let updates = toSdkSessionUpdates(granted)
    // Folders the CLI is given for this session: a restarted query gets them again (cardDirs, carriedCardDirs).
    for (const u of updates) {
      if (u.type !== 'addDirectories') continue
      for (const d of u.directories) if (typeof d === 'string' && d.length > 0) this.noteCardDir(d)
    }
    // A card raised under a wider mode and answered after (or while) the run narrowed to plan or dontAsk must not move
    // the CLI out of it (review M2): the setMode part is dropped, the rules stay. A 'default' run keeps the grant
    // (RunManager raises such a run to acceptEdits when the grant is allowed).
    const modesNow = [this.pendingMode, this.liveMode ?? this.ctx.project.permissionMode]
    const held = modesNow.find((m) => m === 'plan' || m === 'dontAsk')
    if (held && updates.some((u) => u.type === 'setMode')) {
      updates = updates.filter((u) => u.type !== 'setMode')
      this.log('info', `Kept the run in ${held === 'plan' ? 'Plan' : "Don't ask"} mode: the permission card's mode change was not applied.`)
    }
    // The CLI's session mode moves with a setMode update: reports started from now on may run in accept-edits.
    if (updates.some((u) => u.type === 'setMode' && u.mode === 'acceptEdits')) {
      this.acceptEditsGranted = true
      this.acceptEditsGrants += 1
      // RunManager lays acceptEdits over a narrower mode for the rest of this session (RuntimeContext.acceptEditsGranted).
      this.ctx.acceptEditsGranted?.()
    }
    return {
      behavior: 'allow',
      updatedInput: input,
      ...(updates.length ? { updatedPermissions: updates } : {}),
      decisionClassification: 'user_permanent'
    }
  }

  private async run(): Promise<void> {
    const runId = this.ctx.run.id
    this.ensureAgent(ROOT_ID, {
      roleId: this.root.id,
      roleSlug: this.root.slug,
      name: this.root.name,
      parentId: null,
      state: 'thinking',
      activity: 'Reading your request…'
    })
    if (this.ctx.resumeSessionId) {
      this.transcript(ROOT_ID, { kind: 'system', text: `Continued from run ${this.ctx.run.resumedFrom ?? this.ctx.resumeSessionId}` }, { source: 'harness' })
    }
    this.transcript(ROOT_ID, userBlock(this.ctx.prompt, this.ctx.images))

    let firstMessage = composeFirstMessage(this.ctx.prompt, firstMessageHiddenContext(withRootStaffingBrief(this.ctx), (m) => this.log('warn', m)))

    try {
      if (this.isolation) {
        const leftover = await this.integrator.start()
        if (leftover) firstMessage += `\n\n---\n${leftover}`
      }
      this.input.push({
        type: 'user',
        message: { role: 'user', content: userContent(firstMessage, this.ctx.images) },
        parent_tool_use_id: null
      })
      this.prepare()
      const first = await this.buildOptions()
      this.harnessServer = harnessServerOf(first)
      this.queryGrants = this.optionGrants.get(first)
      this.liveGrants = this.queryGrants
      this.rosterQueryStarted(first)
      this.queryBypass = first.allowDangerouslySkipPermissions === true
      this.queryMode = first.permissionMode ?? this.ctx.project.permissionMode
      if (this.ctx.verifyAssignmentEvidence && !await this.ctx.verifyAssignmentEvidence())
        throw new Error('Project evidence changed before the report could start.')
      if (this.ctx.assignmentCurrent?.() === false) throw new Error('The assignment was cancelled before the report could start.')
      this.ctx.beginAssignment?.(first.model)
      this.q = query({ prompt: this.input, options: first })
      for (;;) {
        try {
          for await (const msg of this.q) this.handle(msg)
        } catch (e) {
          if (this.abort.signal.aborted) throw e
          if (this.nextQuery) {
            // The old query was closed for an MCP restart; the next one takes over below.
          } else if (this.restarts > 0 && !this.queryInitSeen && this.sessionId) {
            // A restarted query failed before it started: never fail the run for it (review M4). The notices its restart
            // left waiting go; a retry sends its own, a fallback says what could not be applied. The dead query is marked
            // first: its attach notice may still be on its way (announceAttached) while this.q points at it.
            if (this.q) this.deadQueries.add(this.q)
            this.dropFailedRestartNotes()
            const { next, why } = await this.recoverRestart(redactSecrets((e as Error).message ?? String(e), this.secrets))
            if (!next) {
              this.endPausedAfterRestart(why)
              break
            }
            this.replayInput()
            this.nextQuery = next
          } else throw e
        }
        const next = this.nextQuery
        this.nextQuery = undefined
        if (!next || this.abort.signal.aborted || this.ending) break
        this.clearRestartTimers()
        this.startRestartedQuery(next)
      }
      if (!this.pausedEnd) this.emitEnd()
    } catch (e) {
      if (this.abort.signal.aborted) {
        this.emitEnd()
      } else {
        const message = redactSecrets((e as Error).message ?? String(e), this.secrets)
        this.log('error', message)
        this.setState(ROOT_ID, 'error', message.slice(0, 80))
        this.emit({ type: 'run.status', runId, status: 'error', error: message })
      }
    } finally {
      const trailingStderr = this.stderrRedactor.push('', this.secrets, true).trim()
      if (trailingStderr) this.log('warn', trailingStderr)
      this.ending = true
      this.clearPendingSpawns()
      this.cancelGuardedSends(new Error('The Claude session has ended.'))
      this.continuation.dispose()
      this.stopUsagePolling()
      this.cleanupPlugins()
      if (this.toolGateway) await this.toolGateway.then(gateway => gateway.close(), () => {})
      this.partial.clearAll()
      // Background reports still working end with the session: their ledger entries and staffing rows are closed.
      this.stopBackgroundReports('Stopped: the session ended', false)
      for (const s of this.spawnPacks.values()) s.settle(false)
      this.spawnPacks.clear()
      for (const a of this.agents.values()) {
        if (a.state !== 'done' && a.state !== 'error') {
          a.state = 'done'
          a.endedAt = Date.now()
          this.upsert(a)
        }
      }
      // Nothing runs or resumes after the session: no report waits for its background work for ever.
      this.endWorkTracking()
    }
  }

  /**
   * No restarted query could start (recoverRestart gave up): end the session paused, not failed. Unless the user held
   * the run (interrupt or window cap) or a message of theirs never reached a started query, RunManager resumes it at
   * pausedUntil (a fresh resume of the same session, without this run's run-scoped servers). Otherwise autoResume is
   * false with no pausedUntil and the run waits for the user. An undelivered message is never replayed (review M1):
   * the pause reason asks the user to send it again, so it cannot arrive twice and RESUME_TEXT never replaces it.
   */
  private endPausedAfterRestart(why: string): void {
    // A restart for the user's own change in OrgAI alone, with no message waiting for the orchestrator and no turn end
    // held back for it that the continuation driver would have nudged for: nothing was going to start a turn, so an
    // automatic resume (RESUME_TEXT) would be a turn nobody asked for (review H1; a deferred turn end of a run with no
    // plan left, auto-continue off or the limit reached counts as nothing). It waits for the user like a held run.
    // Asked before `ending` is set: the driver's inputs would read it as stopping.
    const wouldNudge = this.turnEndDeferred && this.deferredTurnWouldNudge()
    this.pausedEnd = true
    this.ending = true
    const undelivered = this.undeliveredUserMessages()
    const unreadHarness = [...new Set([...this.preInit, ...this.input.peek()])].filter((m) => this.harnessMessages.has(m)).length
    const hostOnly = this.restartHostOnly && !wouldNudge && unreadHarness === 0 && undelivered === 0
    // A run the user interrupted (or the window cap stopped) waits for the user, never auto-resumes (review N1).
    const autoResume = !(this.held || this.capTripped || undelivered > 0 || hostOnly)
    const pausedUntil = autoResume ? Date.now() + MCP_RESTART_PAUSE_MS : undefined
    const base = hostOnly
      ? 'The session could not be resumed after the change you made in OrgAI.'
      : this.restartForConfig
        ? 'The session could not be resumed after a configuration change.'
        : 'The session could not be resumed after attaching an MCP server.'
    const resend = undelivered
      ? ` ${undelivered === 1 ? 'Your last message was' : `Your last ${undelivered} messages were`} not delivered; send ${undelivered === 1 ? 'it' : 'them'} again to continue.`
      : hostOnly
        ? ' Your change could not be applied to this session; the run waits for your next message.'
        : ''
    const reason = base + resend
    const when = pausedUntil ? `it resumes at ${new Date(pausedUntil).toLocaleString()} or when you continue it` : 'it waits until you continue it'
    this.log('error', `${base} Pausing the run; ${when}. Last error: ${why}`)
    this.transcript(ROOT_ID, { kind: 'system', text: `${base} The run is paused.${resend}`, detail: why }, { source: 'harness' })
    this.setState(ROOT_ID, 'idle', 'Paused')
    this.emit({ type: 'run.status', runId: this.ctx.run.id, status: 'paused', ...(pausedUntil ? { pausedUntil } : {}), pauseReason: reason, autoResume })
  }

  /** Reports still working: subagents of this session plus background bridged reports (the driver's liveReports). */
  private liveReportCount(): number {
    return [...this.agents.values()].filter((a) => a.id !== ROOT_ID && a.state !== 'done' && a.state !== 'error').length + this.bridgedLive.size
  }

  /**
   * The root turn `gen` was a pure direct answer (the driver's directAnswerTurn). Interactive work runs only: a headless
   * exec run has nobody to read a turn-1 text-only reply ("I'll look at the tests"), so it keeps the set-plan nudge.
   */
  private directAnswerTurn(gen: number): boolean {
    return (
      this.ctx.run.kind === 'work' && !this.ctx.run.overrides?.execMode && !this.isSetup && gen === 1 && this.rootToolCalls === 0 && this.liveReportCount() === 0 &&
      this.ctx.pendingInteractions() === 0 && (this.startObligations[this.rootId]?.length ?? 0) === 0
    )
  }

  /**
   * Would the continuation driver have nudged for the turn end held back for a restart (turnEndDeferred)? Asked purely
   * through nextNudge with the driver's inputs as they are now: nothing is consumed, counted or sent. Plan-less turns
   * count as the first only while the driver has not sent its set-plan nudge (it counts them the same way). Call before
   * the session is marked ending (stopping would read true).
   */
  private deferredTurnWouldNudge(): boolean {
    const ctx = this.ctx
    const liveReports = this.liveReportCount()
    const decision = nextNudge({
      plan: ctx.getPlan(),
      kind: ctx.run.kind,
      autoContinue: ctx.autoContinue !== false,
      maxAutoContinues: ctx.maxAutoContinues ?? DEFAULT_MAX_AUTO_CONTINUES,
      liveReports,
      pendingInteractions: ctx.pendingInteractions(),
      rateLimited: this.limited,
      stopping: this.continuation.isHeld() || this.ending || this.capTripped || this.abort.signal.aborted,
      turnsWithoutPlan: this.continuation.nextTurnsWithoutPlan,
      ...(this.continuation.readySignatureSent !== undefined ? { lastReadySignature: this.continuation.readySignatureSent } : {}),
      orchestratorBusy: false,
      projectKind: projectKindOf(ctx.project),
      slots: agentSlots(ctx, liveReports),
      ownRoles: rootRoleNames(ctx.roles),
      ...(this.directAnswerTurn(this.deferredTurnGen) ? { directAnswerOnly: true } : {}),
      ...(this.continuation.compactionStopped ? { compactionThrash: true } : {})
    })
    return decision.kind !== 'none'
  }

  /** The run's closing status: 'error' with the readable message after an auth failure, else 'finished'. */
  private emitEnd(): void {
    const runId = this.ctx.run.id
    if (this.authFailed) this.emit({ type: 'run.status', runId, status: 'error', error: authFailureMessage(this.ctx.connection?.connection, this.ctx.connection?.name) })
    else this.emit({ type: 'run.status', runId, status: 'finished' })
  }

  /** An agent's turn was an auth failure: say so once, mark the root and end the session. */
  /**
   * Proxy sessions: OrgAI's wording for the CLI's connection-error text in a message the SDK flagged as an error, or
   * null when it is not one. The CLI's own text (it names ANTHROPIC_BASE_URL, which on a proxy connection is OrgAI's
   * gateway) goes to the log only, redacted. The SDK message itself is untouched, so retry classification
   * (apiErrorFrom, lastRootAssistantError) sees what it always saw.
   */
  private proxyConnectionCopy(agentId: string, text: string): string | null {
    if (!usesProxy(this.ctx) || !isProviderConnectionError({ text, isError: true })) return null
    this.log('warn', `Provider connection error${agentId === ROOT_ID ? '' : ` for ${agentId}`}: ${authFailureDetail(text, this.secrets)}`)
    return providerConnectionErrorMessage(this.ctx.connection?.name)
  }

  private failAuth(raw: string): void {
    if (this.authFailed) return
    this.authFailed = true
    const message = authFailureMessage(this.ctx.connection?.connection, this.ctx.connection?.name)
    const detail = authFailureDetail(raw, this.secrets)
    this.transcript(ROOT_ID, { kind: 'system', text: message, ...(detail ? { detail } : {}) }, { source: 'harness' })
    this.log('error', `Authentication failed${detail ? `: ${detail}` : ''}`)
    this.partial.clearAll()
    this.setState(ROOT_ID, 'error', 'Connection refused')
    // Every root turn end is reported, an auth failure included (the result that follows is ignored).
    this.continuation.skipTurn(this.reportRootTurnEnd({ ok: false, isAuthError: true, ...(this.limited ? { limited: true } : {}) }))
    this.ending = true
    void this.stop()
  }

  private handle(msg: SDKMessage): void {
    if (this.authFailed) return
    const runId = this.ctx.run.id
    switch (msg.type) {
      case 'system': {
        if (msg.subtype === 'init') {
          // The trailing init of a query closed for a restart (sdk-facts check 12): no turn starts on it. Taking it as one
          // would leave turnInFlight set (rootBusy for ever) if the close timer kills the query before its result.
          if (this.nextQuery) break
          const root = this.ensureAgent(ROOT_ID)
          root.model = msg.model
          this.upsert(root)
          this.sessionId = msg.session_id
          this.turnInFlight = true
          this.handBackSince = undefined
          this.backgroundHandBackSince = undefined
          this.queryInitSeen = true
          // A live effort change's rebuilt query has started its turn: live changes are judged as usual again.
          this.effortRebuildWaiting = false
          this.preInit = []
          // The restarted query started: the notices its restart left waiting are its own now.
          this.restartNotes.clear()
          // A restarted query that starts clears the failure count, so a later restart gets its own retries.
          this.restartFailures = 0
          // A query that started holds its own plugin: plugins it replaced (or a failed restart built) can go now.
          this.retirePlugins()
          this.emit({ type: 'run.status', runId, status: 'running', sessionId: msg.session_id })
          // The SDK re-emits init on every resumed turn (reports landing, harness messages); log it once.
          if (!this.sessionLogged) {
            this.sessionLogged = true
            this.log('info', `Session ${msg.session_id} started with Claude Code ${msg.claude_code_version} (${msg.model})`)
            void this.logModelTiers(msg.model)
          }
          this.startUsagePolling()
        } else if (msg.subtype === 'task_started') {
          if ((!msg.task_type || msg.task_type === 'local_agent') && !this.agents.has(msg.task_id)) this.noteActivity('subagent')
          // Background shell commands and MCP calls are tasks too; only subagents belong on the chart. The others are
          // counted until they end, because an MCP restart would kill them (review M5). Ambient tasks (watchers,
          // housekeeping) are left out: the SDK says they are not activity, and some never end.
          if (msg.task_type && msg.task_type !== 'local_agent') {
            if (!msg.ambient && !msg.skip_transcript) {
              this.backgroundTasks.add(msg.task_id)
              // Launched by a report (sdk-facts check 12: owned_by_subagent, parent_task_id): that report is not finished
              // while it runs, even if its turn ends (busyWith).
              this.noteOwnedTask(msg.task_id, msg.parent_task_id)
            }
            // A root shell call's task: kept for an interrupt, and asked again when a message is waiting on it.
            if (msg.tool_use_id && this.rootShellCalls.has(msg.tool_use_id)) {
              this.rootShellTasks.set(msg.tool_use_id, msg.task_id)
              if (this.rootShellCalls.get(msg.tool_use_id) === 'wanted' && msg.is_backgrounded !== true) this.backgroundRootShell(msg.tool_use_id)
            }
            break
          }
          // A SendMessage to a finished subagent resumes it with parent_task_id = the messenger (possibly its own
          // descendant); resolveParent keeps an existing agent's parent so the tree can never gain a cycle.
          const candidate = msg.parent_task_id ?? (msg.tool_use_id ? this.toolUseIssuer.get(msg.tool_use_id) : undefined)
          const parentId = resolveParent(this.agents, msg.task_id, candidate, ROOT_ID)
          if (msg.tool_use_id) {
            this.taskByToolUse.set(msg.tool_use_id, msg.task_id)
            // The SubagentStart hook may be waiting for this link (context pack).
            this.linkTask(msg.task_id, msg.tool_use_id)
            // Its spawn's, or a resume's, notification ends this activation under this id.
            this.noteReportEndId(msg.task_id, msg.tool_use_id)
          }
          // Run staffing: the spawn decided under this Agent call started; its row is recorded once.
          if (msg.tool_use_id) this.staffingStarted(msg.tool_use_id, msg.task_id)
          const slug = msg.subagent_type ?? 'general-purpose'
          const role = this.roleOfSlug(slug)
          const existing = this.agents.get(msg.task_id)
          if (msg.description) this.integrator.noteBrief(msg.task_id, msg.description)
          const handle = (msg.tool_use_id ? this.spawnHandles.get(msg.tool_use_id) : undefined) ?? existing?.handle
          // Claude Code creates the worktree itself at a known path; the first tool call confirms the real cwd.
          // A nested spawn's worktree lands inside its parent's worktree; integration re-locates it with git either way.
          const spawner = msg.tool_use_id ? this.isolatedSpawns.get(msg.tool_use_id) : undefined
          const parentWt = spawner && spawner !== ROOT_ID ? this.integrator.worktreeOf(spawner) : undefined
          const worktree: WorktreeInfo | undefined =
            this.integrator.worktreeOf(msg.task_id) ??
            (spawner
              ? this.integrator.track(msg.task_id, {
                  path: join(parentWt?.path ?? this.ctx.project.path, '.claude', 'worktrees', `agent-${msg.task_id}`),
                  branch: `worktree-agent-${msg.task_id}`,
                  status: 'active',
                  ...(parentWt
                    ? { mergeTarget: 'parent' as const, parentAgentId: spawner, parentBranch: parentWt.branch }
                    : { mergeTarget: 'main' as const })
                })
              : undefined)
          // AgentInstance.brief: what the parent wrote on the Agent call, set once on the call's own task_started.
          const spawn = msg.tool_use_id ? this.spawnModes.get(msg.tool_use_id) : undefined
          const spawnBrief = spawn?.brief
          const worker: AgentInstance = {
            // The brief goes into the creation too, so the agent.upsert that first creates the agent already carries it.
            ...(existing ?? this.ensureAgent(msg.task_id, { roleSlug: slug, parentId, ...(spawnBrief ? { brief: spawnBrief } : {}) })),
            ...(spawnBrief && !existing?.brief ? { brief: spawnBrief } : {}),
            roleId: role?.id ?? null,
            roleSlug: slug,
            name: spawn?.specialist?.name ?? (existing?.handle && this.specialistHandles.has(existing.handle.toLowerCase()) ? existing.name : role?.name ?? slug),
            parentId,
            spawnToolUseId: msg.tool_use_id ?? null,
            activity: msg.description?.slice(0, 90) || existing?.activity || 'Starting…',
            ...(worktree ? { worktree } : {}),
            ...(handle ? { handle } : {})
          }
          if (msg.tool_use_id) this.attachPendingWorkerUsage(msg.tool_use_id, worker)
          this.upsert(worker)
          // The modes fixed when the hook approved the spawn and the parent's (review M1a/b) join the report's.
          const spawnSnapshot = spawn?.modes
          if (msg.tool_use_id) this.finishPendingSpawn(msg.tool_use_id, msg.task_id)
          const resumed = this.gateKnown.has(msg.task_id)
          this.noteReportModes(msg.task_id, spawnSnapshot, this.parentModes(parentId), resumed ? this.modesInForce() : undefined)
          // A resumed report may keep the mode it first started under (review M1c): say so when that is wider than now.
          if (resumed && this.liveMode && !reportWithin(this.reportModes.get(msg.task_id), this.liveMode)) {
            const name = this.agents.get(msg.task_id)?.handle ?? this.agents.get(msg.task_id)?.name ?? msg.task_id
            this.log('warn', `${name} resumed. It started under a wider permission mode than the run's current one and may still use it.`)
          }
          if (!resumed) {
            this.gateKnown.add(msg.task_id)
            if (role) this.ctx.delegation?.noteSpawn(msg.task_id, parentId ?? ROOT_ID, role.id)
            // Stopped by the harness before this first task_started arrived: recorded settled, never a live report.
            const stoppedAs = this.stoppedBeforeStart.get(msg.task_id)
            if (stoppedAs !== undefined) {
              this.stoppedBeforeStart.delete(msg.task_id)
              this.stoppedBackground.add(msg.task_id)
              this.ctx.delegation?.ended(msg.task_id)
              this.staffingBook.ended(msg.task_id, 'stopped')
              const a = this.agents.get(msg.task_id)
              if (a) {
                a.state = 'done'
                a.activity = stoppedAs
                a.endedAt ??= Date.now()
                this.upsert(a)
              }
            }
          } else {
            // A resume (SendMessage to a finished subagent, or the CLI resuming a report with its own work's hand-back): its
            // branch is active again (agentResumed: a report waiting for its work, or set to merge before git started, merges
            // at its next finish; a delegation-held branch is unheld); the gate is asked at its next stop. A background report
            // the harness stopped is a live agent again too. A hook of the same activation may have seen the resume first
            // (stream messages lag hooks; noteResumed): then it is not done twice.
            const wasStopped = this.stoppedBackground.delete(msg.task_id)
            if (wasStopped || this.stoppedReports.has(msg.task_id)) this.resumedNow(msg.task_id)
            this.setState(msg.task_id, 'thinking', 'Thinking…')
          }
        } else if (msg.subtype === 'permission_denied') {
          if (this.spawnModes.has(msg.tool_use_id)) this.staffingRefused(msg.tool_use_id)
          this.permissionDenied(msg)
        } else if (msg.subtype === 'status') {
          // The CLI's own compaction of the orchestrator's conversation (subagent compactions emit nothing here; sdk-facts
          // "Compaction"): 'compacting' while the summary is written, null with compact_result when it is over.
          if (msg.status === 'compacting') this.onRootCompacting()
          else if (msg.compact_result) this.onRootCompactEnd(msg.compact_result, msg.compact_error)
        } else if (msg.subtype === 'compact_boundary') {
          this.onRootCompacted(msg.compact_metadata)
        } else if (msg.subtype === 'api_retry') {
          // SDKAPIRetryMessage carries no agent fields, so a retry counts against the root.
          const root = this.ensureAgent(ROOT_ID)
          countUsage(root, 'retries')
          this.upsert(root)
          // Numbers only, never the provider's error text. The attempt is 1-based and strictly rising within one streak.
          const attempt = Math.max(Math.floor(Number(msg.attempt)) || 0, this.providerRetryAttempt + 1)
          this.providerRetryAttempt = attempt
          const delay = Number(msg.retry_delay_ms)
          this.emit({
            type: 'provider.retry',
            runId,
            attempt,
            ...(Number.isFinite(delay) && delay >= 0 ? { nextTryAt: Date.now() + delay } : {})
          })
        } else if (msg.subtype === 'task_updated') {
          const st = msg.patch?.status
          if (st === 'completed' || st === 'failed' || st === 'killed') this.backgroundTaskEnded(msg.task_id)
        } else if (msg.subtype === 'background_tasks_changed') {
          this.backgroundLevel(msg.tasks)
        } else if (msg.subtype === 'task_notification') {
          this.backgroundTaskEnded(msg.task_id)
          // A notification is a report's end only under its own Agent call: a report's own background Bash notifies too,
          // under that Bash call's tool_use_id (sdk-facts check 12).
          const candidate = this.agents.get(msg.task_id)
          // Its own: no id, its row's spawn id, or an id it was spawned or resumed under (a SendMessage resume may notify
          // under the SendMessage call, so its report text is kept).
          const own = !msg.tool_use_id || !candidate?.spawnToolUseId || msg.tool_use_id === candidate.spawnToolUseId || !!this.reportEndIds.get(msg.task_id)?.has(msg.tool_use_id)
          const a = candidate && own ? candidate : undefined
          const hb = msg as { handback?: unknown; handback_report?: { text?: unknown } }
          const notified = typeof hb.handback_report?.text === 'string' && hb.handback_report.text ? hb.handback_report.text : undefined
          const background = a && msg.tool_use_id && this.backgroundReports.get(a.id) === msg.tool_use_id
          if (background) this.backgroundReports.delete(a.id)
          if (a && this.stoppedBackground.has(a.id)) {
            // The harness stopped it (interrupt, session end): settled already.
            this.noteActivity('report')
          } else if (a && a.state === 'done') {
            // SubagentStop already finished it (and the gate and integrator saw it): never finish it a second time.
            // A background report that ended without a handback capture keeps the notification's report text.
            if (!a.result && notified) {
              a.result = notified
              this.upsert(a)
            }
            if (background) this.backgroundReported(a.id, msg.status)
            this.noteActivity('report')
          } else if (a) {
            const firstFinish = a.state !== 'error'
            if (msg.status !== 'completed') this.ctx.delegation?.ended(a.id)
            a.state = msg.status === 'completed' ? 'done' : 'error'
            a.activity = msg.status === 'completed' ? 'Reported back' : `Task ${msg.status}`
            // With a handback the summary is a harness note, not the report: the report is the captured handback, else
            // the notification's handback_report (an internal field of 0.3.318, not in the typings).
            const captured = this.handbacks.get(a.id)
            this.handbacks.delete(a.id)
            const report = captured ?? notified ?? a.result
            a.result = report ?? (hb.handback === undefined ? msg.summary : undefined)
            // A failed report whose summary is the CLI's connection-error text reads in OrgAI's words (proxy sessions).
            if (msg.status !== 'completed' && a.result) a.result = this.proxyConnectionCopy(a.id, a.result) ?? a.result
            a.endedAt = Date.now()
            this.readTexts.forget(a.id)
            this.staffingBook.ended(a.id, staffingOutcome(msg.status, report))
            this.upsert(a)
            this.stoppedReports.add(a.id)
            if (firstFinish) this.reportFinished(a.id)
            else this.noteActivity('report')
            // As at SubagentStop: its lead's wait first, then its own branch, merged only when nothing of its own is going.
            this.workEnded(a.parentId)
            void this.integrator.onSubagentFinished(a.id)
            if (background) this.backgroundReported(a.id, msg.status)
          }
        }
        break
      }
      case 'assistant': {
        const authRaw = authFailureFrom(msg)
        if (authRaw !== null) {
          this.failAuth(authRaw)
          break
        }
        // The next answer that is not an API error ends a retry streak: one `ok` for it.
        if (this.providerRetryAttempt > 0 && !msg.error) {
          const attempt = this.providerRetryAttempt
          this.providerRetryAttempt = 0
          this.emit({ type: 'provider.retry', runId, attempt, ok: true })
        }
        const usageAgentId = this.reportedAgentId(msg)
        const agentId = usageAgentId ?? ROOT_ID
        if (agentId === ROOT_ID) this.lastRootAssistantError = msg.error ?? undefined
        const a = this.ensureAgent(agentId)
        const messageId = msg.message.id || msg.uuid
        if (msg.agent_id && msg.parent_tool_use_id) this.attachPendingWorkerUsage(msg.parent_tool_use_id, a)
        if (usageAgentId) this.countAssistantTurn(a, messageId)
        if (msg.message.usage || !usageAgentId) {
          this.recordMessageUsage(usageAgentId ? a : undefined, msg.parent_tool_use_id, messageId, {
            model: msg.message.model || (usageAgentId ? a.model : undefined),
            mix: claudeTokenMix(msg.message.usage ?? {}),
            assistant: true
          })
        }
        if (usageAgentId && msg.message.model) a.model = msg.message.model
        // A background report can wake an idle orchestrator into a new turn. A report that stopped stays shown as stopped:
        // its new activation starts at task_started or a hook (noteResumed), and a message reaching the session after its
        // SubagentStop is one of the activation that just ended (stream messages lag hooks).
        if ((a.state === 'idle' || a.state === 'done') && !this.stoppedBackground.has(agentId) && !this.stoppedReports.has(agentId)) {
          a.state = 'thinking'
          a.activity = 'Thinking…'
          if (agentId === ROOT_ID) this.emit({ type: 'run.status', runId: this.ctx.run.id, status: 'running' })
        }
        for (const [index, block] of msg.message.content.entries()) {
          // Streamed tool blocks can share a message id and all arrive at index zero. Their tool ids also survive replay.
          const blockKey = `${agentId}:${messageId}:${index}:${block.type}`
          if (block.type !== 'tool_use' && this.seenBlocks.has(blockKey)) continue
          if (block.type === 'text' && block.text.trim()) {
            this.seenBlocks.add(blockKey)
            // Only an errored message (msg.error) is checked, so a reply quoting the CLI's wording is shown as written.
            const copy = msg.error ? this.proxyConnectionCopy(agentId, block.text) : null
            a.lastText = (copy ?? block.text.trim()).slice(0, 200)
            if (copy) this.transcript(agentId, { kind: 'system', text: copy }, { source: 'harness' })
            else this.transcript(agentId, { kind: 'text', text: block.text })
          } else if (['image', 'audio', 'video'].includes(block.type)) {
            this.seenBlocks.add(blockKey)
            this.transcript(agentId, { kind: 'media', media: normalizeTranscriptMedia(block) })
          } else if (block.type === 'thinking' && block.thinking?.trim()) {
            this.seenBlocks.add(blockKey)
            this.transcript(agentId, { kind: 'thinking', text: block.thinking })
          } else if (block.type === 'tool_use') {
            if (this.seenToolUses.has(block.id)) continue
            this.seenToolUses.add(block.id)
            countUsage(a, 'toolCalls')
            if (agentId === ROOT_ID) this.rootToolCalls++
            this.toolUseIssuer.set(block.id, agentId)
            // A root foreground shell call holds back queued input until it returns (backgroundRootShells).
            // Only the root's own calls: a subagent's message names its Agent call even before its task is known.
            if (agentId === ROOT_ID && !msg.parent_tool_use_id && !(msg as { agent_id?: string }).agent_id && SHELL_TOOLS.has(block.name) && (block.input as { run_in_background?: unknown } | undefined)?.run_in_background !== true) {
              this.rootShellCalls.set(block.id, undefined)
            }
            this.transcript(agentId, { kind: 'tool_use', id: block.id, name: block.name, input: block.input })
          }
        }
        // A reply cut short (SDKAssistantMessage.aborted: an interrupt, or since SDK 0.3.339 a broken stream; typings only,
        // unverified live) is kept with what was streamed. Its text is shown as written, once, then one harness row says
        // it was cut off, so a retry's full answer (a new message id) that follows reads as a new reply, not a duplicate.
        if ((msg as { aborted?: unknown }).aborted === true && msg.message.content.some((b) => b.type === 'text' && b.text.trim())) {
          const cutKey = `${agentId}:${messageId}:aborted`
          if (!this.seenBlocks.has(cutKey)) {
            this.seenBlocks.add(cutKey)
            this.transcript(agentId, { kind: 'system', text: ABORTED_REPLY_NOTE }, { source: 'harness' })
          }
        }
        if (msg.error) this.log('warn', `Assistant message error: ${JSON.stringify(msg.error)}`)
        if (msg.error === 'rate_limit' && !this.limited) {
          // No rejected rate_limit_event came first; fall back to the last known reset of the limiting window.
          const w = this.usage?.windows.fiveHour
          const until = this.usage?.limitedUntil ?? (w && w.utilization !== null && w.utilization >= 100 ? w.resetsAt ?? undefined : undefined)
          this.onRateLimited(until, this.usage?.limitedWindow)
        }
        // The completed text block replaces whatever was streamed for it.
        if (msg.message.content.some((b) => b.type === 'text')) this.partial.clear(agentId)
        this.upsert(a)
        break
      }
      case 'stream_event': {
        const agentId = this.reportedAgentId(msg)
        this.partial.onEvent(agentId ?? ROOT_ID, msg.event)
        this.recordStreamUsage(msg, agentId)
        break
      }
      case 'user': {
        const agentId = this.resolveAgentId(msg)
        const content = msg.message.content
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block.type === 'tool_result') {
              // A root shell call returned (or was moved to the background): no longer holding back input.
              // Its task id stays while a background request may have moved it (the placeholder result can come first).
              const shellState = this.rootShellCalls.get(block.tool_use_id)
              if (this.rootShellCalls.delete(block.tool_use_id) && shellState !== 'asking' && shellState !== 'done' && !this.harnessBackgroundedShells.has(block.tool_use_id)) {
                this.rootShellTasks.delete(block.tool_use_id)
              }
              // An Agent call that failed before its agent started (refused, rejected input): forget its staffing.
              if (block.is_error) {
                this.staffingRefused(block.tool_use_id)
              }
              // A resumed session (continued run or MCP restart) may replay history; show each result once.
              if ((this.ctx.resumeSessionId || this.restarts > 0) && this.seenToolResults.has(block.tool_use_id)) continue
              this.seenToolResults.add(block.tool_use_id)
              this.transcript(agentId, {
                kind: 'tool_result',
                toolUseId: block.tool_use_id,
                ...normalizeTranscriptContent(block.content),
                isError: !!block.is_error
              })
            }
          }
        }
        break
      }
      case 'result': {
        const cliCost = this.runCost(msg.total_cost_usd)
        const proxyPricing = this.proxyMetered()
        if (!proxyPricing) this.emit({ type: 'run.cost', runId, totalCostUsd: cliCost })
        this.reconcileRootUsage(msg.usage, msg.uuid ?? `${this.rootTurnGen}`)
        // modelUsage includes sidechains and previous turns. Use it for rates after reconciling attributed tokens.
        this.apportionCost(msg.modelUsage)
        // The CLI estimate stands in only when none of the observed samples can be priced.
        if (proxyPricing) this.emitPricedTotal(cliCost)
        this.partial.clear(ROOT_ID, true)
        // Read once per result: the next turn starts without the error of this one.
        const lastAssistantError = this.lastRootAssistantError
        this.lastRootAssistantError = undefined
        // Read before the reset below: an api_retry this turn is the provider-side signal apiErrorFrom needs for an
        // error_during_execution with no status (review follow-up 2).
        const providerRetried = this.providerRetryAttempt > 0
        if (this.providerRetryAttempt > 0) {
          // A turn that ends after retries: success is the next successful answer; a failure emits no `ok` (RunManager sees the failed end).
          // A 'success' result with is_error is the CLI giving up on the provider, not an answer.
          const attempt = this.providerRetryAttempt
          this.providerRetryAttempt = 0
          if (msg.subtype === 'success' && (msg.is_error !== true || uncheckedAutoModeOnly(msg, lastAssistantError))) this.emit({ type: 'provider.retry', runId, attempt, ok: true })
        }
        const authRaw = authFailureFrom(msg)
        if (authRaw !== null) {
          this.failAuth(authRaw)
          break
        }
        // A query whose input was closed for a restart emits one more init and an empty result as it exits (sdk-facts
        // check 12): no turn of the session's, so no turn end is reported, counted or nudged (review M2).
        if (this.nextQuery) {
          this.rootShellCalls.clear()
          break
        }
        const root = this.ensureAgent(ROOT_ID)
        // The turn is over, so none of its shell calls is still in the foreground.
        this.rootShellCalls.clear()
        const interrupted = this.interruptPending
        this.interruptPending = false
        // The interrupted turn (or a later one) is over: spawns it cut before task_started stop counting (review L4).
        if (this.spawnsCutByInterrupt.size) this.sweepCutSpawns()
        // Provider recovery (continuation.ts): a turn the provider ended with an error is a failed turn, never an answer.
        // At a usage limit the existing pause path stays as it was.
        const apiError = this.limited ? null : apiErrorFrom(msg, lastAssistantError, { interrupted, limited: this.limited, providerRetried })
        const retrying = apiError ? this.continuation.wouldRecover({ transient: apiError.transient }) : false
        if (apiError) {
          // The provider's text is already in the transcript (the assistant message); root.result never carries it.
          root.state = 'error'
          root.activity = retrying ? PROVIDER_RECOVERY_ACTIVITY : apiError.transient ? PROVIDER_FAILED_ACTIVITY : PROVIDER_ERROR_ACTIVITY
          this.log('warn', `Turn ended on a provider error (${msg.subtype === 'success' ? 'api_error' : msg.subtype}${apiError.transient ? ', transient' : ''})${retrying ? '; retrying' : ''}.`)
        } else if (msg.subtype === 'success') {
          if (uncheckedAutoModeOnly(msg, lastAssistantError)) this.log('warn', "Auto mode's safety check could not run this turn, so it refused a call; the turn ended normally and is not retried.")
          root.result = msg.result
          root.state = 'idle'
          const reportsRunning = [...this.agents.values()].some(
            (x) => x.id !== ROOT_ID && x.state !== 'done' && x.state !== 'error'
          )
          root.activity = reportsRunning ? 'Waiting on reports…' : 'Waiting for you'
        } else if (interrupted && msg.subtype !== 'error_max_budget_usd') {
          // The user's interrupt ends the turn with a non-success subtype (unverified live which one); not an error.
          root.state = 'idle'
          root.activity = 'Interrupted'
          this.log('info', `Turn interrupted (${msg.subtype})`)
        } else {
          root.state = 'error'
          root.activity = msg.subtype.replace(/^error_/, '').replace(/_/g, ' ')
          this.log('error', `Run ended: ${msg.subtype}`)
        }
        this.upsert(root)
        // Exec settlement (cli-spec 6.2(2)): every root turn end is reported before 'idle', failed and interrupted
        // ones included (an interrupted turn is held by RunManager, never finalized as failed).
        const ok = msg.subtype === 'success' && !apiError
        const turnGen = this.reportRootTurnEnd({
          ok,
          ...(ok ? {} : { errorSubtype: msg.subtype === 'success' ? 'api_error' : msg.subtype }),
          ...(apiError ? { apiError: true as const } : {}),
          ...(retrying ? { retrying: true as const } : {}),
          ...(interrupted ? { interrupted: true } : {}),
          ...(this.limited ? { limited: true } : {})
        })
        this.emit({ type: 'run.status', runId, status: 'idle' })
        // Unattended execution: after a short delay (a report that just landed wakes the orchestrator
        // first), remind it of the plan's remaining steps. The driver re-checks every condition then.
        // With an MCP restart due, the restart's notice re-engages the orchestrator instead (onTurnEnded, review H1).
        // A failed turn is never nudged; its generation is settled at once (skipTurn). A provider error may get a
        // bounded recovery try instead (turnFailed; delivered through the nudge path). Either way an ok turn end still
        // held for an MCP restart is superseded by this one and never released (review follow-up 4).
        if (!ok) this.turnEndDeferred = false
        if (apiError) this.continuation.turnFailed(turnGen, { transient: apiError.transient })
        else if (!ok) this.continuation.skipTurn(turnGen)
        else if (this.isSetup) this.continuation.turnEnded(turnGen)
        else this.onTurnEnded(turnGen)
        // MCP servers approved this turn reach the agents through a restart once everything is idle.
        if (this.restartDue()) this.scheduleMcpRestart()
        this.noteRestartWait()
        if (this.limited && !this.ending) {
          // Every further request would be rejected too. End the session; the run manager pauses the
          // run and continues it when the window resets.
          this.ending = true
          this.log('info', 'Ending the session at the usage limit; it continues when the window resets.')
          void this.stop()
        }
        break
      }
      case 'conversation_reset': {
        // The SDK starts a new cumulative cost counter. Prior spend still belongs to the OrgAI run.
        this.priorQueriesCost = this.lastRunCost
        this.lastSdkTotal = 0
        this.resumeCostBase = 0
        this.rootUsageMessages.clear()
        this.usageStreams.clear()
        break
      }
      case 'rate_limit_event': {
        const info = msg.rate_limit_info as RateLimitInfoLike
        const next = mapRateLimitEvent(info, this.usage)
        if (this.authMode === 'apiKey') next.authMode = 'apiKey'
        else this.authMode = 'subscription'
        this.applyUsage(next)
        if (info.status === 'rejected') this.onRateLimited(next.limitedUntil, next.limitedWindow)
        break
      }
      default:
        break
    }
  }
}

export class ClaudeAdapter implements RuntimeAdapter {
  readonly id = 'claude' as const

  async start(ctx: RuntimeContext): Promise<RuntimeSession> {
    return new ClaudeSession(ctx)
  }

  /**
   * Plan usage without a run. A query whose input never yields still answers the usage control
   * request within a second of starting (verified in scripts/smoke-usage-probe.mjs), so this
   * spends nothing: no prompt is sent and the process is aborted right after the answer.
   */
  async probeUsage(auth: ProviderAuth): Promise<UsageStatus | null> {
    if (auth.kind === 'apiKey') return mapUsageResponse(null, 'apiKey')
    const abort = new AbortController()
    let release: ((r: IteratorResult<SDKUserMessage>) => void) | undefined
    const never: AsyncIterable<SDKUserMessage> = {
      [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<SDKUserMessage>>((r) => (release = r)) })
    }
    const finish = (): void => {
      abort.abort()
      release?.({ value: undefined as never, done: true })
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const q = query({ prompt: never, options: probeQueryOptions(abort, isolateClaudeEnv(process.env)) })
      // Drain the stream in the background so the process keeps running until we abort it.
      const drain = (async () => {
        try {
          for await (const _ of q as AsyncIterable<unknown>) void _
        } catch {
          /* aborted */
        }
      })()
      const fn = (q as unknown as Record<string, unknown>)[USAGE_METHOD]
      if (typeof fn !== 'function') {
        finish()
        await drain
        return null
      }
      const resp = (await Promise.race([
        (fn as (o: { skipBehaviors: boolean }) => Promise<unknown>).call(q, { skipBehaviors: true }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('usage probe timed out')), 10_000)
        })
      ])) as UsageResponseLike
      finish()
      await drain
      return mapUsageResponse(resp, 'subscription')
    } catch {
      finish()
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * The models the CLI offers, without a run. supportedModels() returns the initialize response, so like
   * probeUsage it answers with no prompt and no model call. Null on any error or timeout; never throws.
   */
  async listModels(auth: ProviderAuth): Promise<AdapterModelInfo[] | null> {
    const abort = new AbortController()
    let release: ((r: IteratorResult<SDKUserMessage>) => void) | undefined
    const never: AsyncIterable<SDKUserMessage> = {
      [Symbol.asyncIterator]: () => ({ next: () => new Promise<IteratorResult<SDKUserMessage>>((r) => (release = r)) })
    }
    const finish = (): void => {
      abort.abort()
      release?.({ value: undefined as never, done: true })
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const env: Record<string, string | undefined> = isolateClaudeEnv(process.env)
      if (auth.kind === 'apiKey') {
        const key = process.env[auth.envVar]
        if (key) env.ANTHROPIC_API_KEY = key
      }
      const q = query({ prompt: never, options: probeQueryOptions(abort, env) })
      const drain = (async () => {
        try {
          for await (const _ of q as AsyncIterable<unknown>) void _
        } catch {
          /* aborted */
        }
      })()
      const fn = (q as unknown as Record<string, unknown>).supportedModels
      if (typeof fn !== 'function') {
        finish()
        await drain
        return null
      }
      const resp = await Promise.race([
        (fn as () => Promise<unknown>).call(q),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('model list timed out')), 10_000)
        })
      ])
      clearTimeout(timer)
      finish()
      await drain
      return mapSupportedModels(resp)
    } catch {
      clearTimeout(timer)
      finish()
      return null
    }
  }

  async complete(input: CompletionInput): Promise<string> {
    const options = buildCompletionOptions(input)
    const link = input.signal ? linkAbortSignal(input.signal) : undefined
    if (link) options.abortController = link.controller
    let text = ''
    let reported = false
    try {
      for await (const msg of query({ prompt: input.prompt, options })) {
        if (msg.type === 'result' && !reported && input.onUsage) {
          reported = true
          const u = msg.usage
          input.onUsage({
            tokens: { input: u?.input_tokens ?? 0, output: u?.output_tokens ?? 0, cacheRead: u?.cache_read_input_tokens ?? 0, cacheWrite: u?.cache_creation_input_tokens ?? 0 },
            costUsd: msg.total_cost_usd,
            model: input.model
          })
        }
        if (msg.type === 'assistant') {
          for (const block of msg.message.content) if (block.type === 'text') text += block.text
        } else if (msg.type === 'result' && msg.subtype !== 'success') {
          throw new Error(`Completion failed: ${msg.subtype}`)
        }
        if (authFailureFrom(msg) !== null) throw new Error(authFailureMessage(input.connection?.connection, input.connection?.name))
      }
    } catch (err) {
      if (input.signal?.aborted) throw new Error('Completion cancelled')
      throw err
    } finally {
      link?.dispose()
    }
    if (input.signal?.aborted) throw new Error('Completion cancelled')
    if (isAuthFailure({ text })) throw new Error(authFailureMessage(input.connection?.connection, input.connection?.name))
    return text
  }
}

/** Options for the token-free discovery and usage probes. strictMcpConfig + empty mcpServers keep repo and user-scope MCP servers from starting. */
export function probeQueryOptions(abort: AbortController, env: Record<string, string | undefined>): Options {
  return { cwd: tmpdir(), settingSources: [], abortController: abort, tools: [], strictMcpConfig: true, mcpServers: {}, env, ...executableOption() }
}

/** Query options for one-shot completions. strictMcpConfig + empty mcpServers keep a cloned repo's .mcp.json from loading. */
export function buildCompletionOptions(input: CompletionInput): Options {
  const options: Options = {
    cwd: input.cwd,
    systemPrompt: { type: 'custom', prompt: input.system },
    tools: [],
    maxTurns: 1,
    settingSources: [],
    permissionMode: 'dontAsk',
    strictMcpConfig: true,
    mcpServers: {},
    ...executableOption()
  }
  if (input.model && validModelId(input.model)) options.model = input.model
  options.env = completionEnv(input.connection)
  return options
}

/** Copy SDK permission updates into the structured-clone-safe shared shape. */
function fromSdkSuggestions(updates: PermissionUpdate[]): PermissionSuggestion[] {
  return updates.map((u): PermissionSuggestion => {
    switch (u.type) {
      case 'addRules':
      case 'replaceRules':
      case 'removeRules':
        return {
          type: u.type,
          rules: u.rules.map((r) => (r.ruleContent ? { toolName: r.toolName, ruleContent: r.ruleContent } : { toolName: r.toolName })),
          behavior: u.behavior,
          destination: u.destination
        }
      case 'addDirectories':
      case 'removeDirectories':
        return { type: u.type, directories: [...u.directories], destination: u.destination }
      case 'setMode':
        return { type: 'setMode', mode: u.mode, destination: u.destination }
    }
  })
}

/**
 * Shared suggestions back to SDK updates, all scoped to this session (persistence is the harness's job). Allow rules for
 * Bash / PowerShell are left out of addRules / replaceRules (review H1): the CLI's matcher strips wrappers (timeout,
 * nice, nohup, ...) and leading env assignments, so a session `Bash(npm test:*)` would approve `timeout 5 npm test
 * --script-shell=calc`, which the PreToolUse hook (the only shell allow path, through sessionRules) refuses. A rules
 * update left empty is dropped. Pure.
 */
export function toSdkSessionUpdates(suggestions: PermissionSuggestion[]): PermissionUpdate[] {
  const out: PermissionUpdate[] = []
  for (const s of suggestions) {
    if (s.type === 'setMode') out.push({ type: 'setMode', mode: s.mode as SdkPermissionMode, destination: 'session' })
    else if ('directories' in s) out.push({ type: s.type, directories: [...s.directories], destination: 'session' })
    else {
      const dropShell = s.behavior === 'allow' && s.type !== 'removeRules'
      const rules = dropShell ? s.rules.filter((r) => cliAllowedTools([ruleText(r)]).length > 0) : s.rules
      if (dropShell && !rules.length) continue
      out.push({ type: s.type, rules: rules.map((r) => ({ ...r })), behavior: s.behavior, destination: 'session' })
    }
  }
  return out
}

/**
 * Folder offer review N1: the suggestions with every addDirectories folder that is not grantable
 * (allowedDirectories.ts isGrantableDirectory with the card's SuggestOptions) taken out, and an addDirectories
 * suggestion left with none dropped. `opts` null (the card's options could not be built): every addDirectories is
 * dropped (fails closed). `left` counts the folders taken out. Shared by the Claude, Codex and mock adapters; reads
 * the file system.
 */
export function grantableSuggestions(suggestions: readonly PermissionSuggestion[], opts: SuggestOptions | null | undefined): { kept: PermissionSuggestion[]; left: number } {
  const kept: PermissionSuggestion[] = []
  let left = 0
  for (const s of suggestions) {
    if (s.type !== 'addDirectories') {
      kept.push(s)
      continue
    }
    const all = Array.isArray(s.directories) ? s.directories : []
    const directories = opts ? all.filter((d) => typeof d === 'string' && d.length > 0 && isGrantableDirectory(d, opts)) : []
    left += all.length - directories.length
    if (directories.length) kept.push({ ...s, directories })
  }
  return { kept, left }
}

function ruleText(r: { toolName: string; ruleContent?: string }): string {
  return r.ruleContent === undefined ? r.toolName : `${r.toolName}(${r.ruleContent})`
}

type SdkPermissionMode = Extract<PermissionUpdate, { type: 'setMode' }>['mode']
