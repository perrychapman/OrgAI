import { basename } from 'node:path'
import { PROPOSAL_TOOLS } from '@shared/setup'
import type { ActivityKind, AgentInstance, AgentState, ConnectionId, RunStatus } from '@shared/types'
import { BRIDGE_HARNESS_TOOLS, MCP_HARNESS_TOOLS, PERMISSION_HARNESS_TOOLS, RUN_HARNESS_TOOLS, TODO_TOOL, isActivityKind, isBuiltinConnectionId } from '@shared/types'
import { toolKindOf } from '@shared/view/activityKind'
import { PLAN_TOOLS } from './continuation'

/**
 * One-line activity strings for agent nodes, keyed by bare tool name. Vendor-neutral: an adapter that
 * namespaces the harness's own tools (Claude: mcp__orgai__<name>) strips its prefix and passes
 * `{ harness: true }`.
 */

/** Activity labels for the harness's own tools. */
export const HARNESS_TOOL_ACTIVITY: Record<string, string> = {
  [PROPOSAL_TOOLS.architecture]: 'Proposing the architecture…',
  [PROPOSAL_TOOLS.orgChart]: 'Proposing the org chart…',
  [PROPOSAL_TOOLS.settings]: 'Proposing run settings…',
  [PROPOSAL_TOOLS.complete]: 'Wrapping up setup…',
  [PROPOSAL_TOOLS.question]: 'Asking you a question…',
  [PROPOSAL_TOOLS.orgChange]: 'Proposing an org chart change…',
  [PLAN_TOOLS.set]: 'Writing the plan…',
  [PLAN_TOOLS.update]: 'Updating the plan…',
  [PLAN_TOOLS.complete]: 'Completing the plan…',
  [PLAN_TOOLS.blocked]: 'Marking the plan blocked…',
  [MCP_HARNESS_TOOLS.listServers]: 'Checking the MCP servers…',
  [MCP_HARNESS_TOOLS.searchRegistry]: 'Searching the MCP registry…',
  [MCP_HARNESS_TOOLS.requestInstall]: 'Asking you to add an MCP server…',
  [MCP_HARNESS_TOOLS.proposeServers]: 'Proposing MCP servers…',
  [PERMISSION_HARNESS_TOOLS.request]: 'Asking you for a permission rule…',
  [RUN_HARNESS_TOOLS.list]: 'Checking other runs…',
  [RUN_HARNESS_TOOLS.message]: 'Messaging another run…',
  [RUN_HARNESS_TOOLS.close]: 'Requesting an end to another session…',
  [RUN_HARNESS_TOOLS.cleanup]: 'Checking stale worktrees…',
  [BRIDGE_HARNESS_TOOLS.delegate]: 'Delegating to a report on another connection…',
  [TODO_TOOL]: 'Using your to-dos…'
}

/** Short, single-line, length-capped text from untrusted tool input. */
function snippet(v: unknown, max = 40): string | undefined {
  if (typeof v !== 'string') return undefined
  const t = v.replace(/\s+/g, ' ').trim()
  if (!t) return undefined
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** Harness tool labels that name their subject when the input carries one. */
function harnessToolDetail(name: string, input: unknown): string | undefined {
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  if (name === BRIDGE_HARNESS_TOOLS.delegate) {
    const role = snippet(i.role)
    return role ? `Delegating to ${role} on another connection…` : undefined
  }
  if (name === TODO_TOOL) {
    // Never the item id: the line names what changes, in the user's words.
    const title = snippet(i.title)
    switch (i.action) {
      case 'list':
        return 'Reading your to-dos…'
      case 'add':
        return title ? `Adding "${title}" to your to-dos…` : 'Adding to your to-dos…'
      case 'propose':
        return title ? `Suggesting "${title}" for your to-dos…` : 'Suggesting a to-do…'
      case 'complete':
        return 'Completing a to-do…'
      case 'reopen':
        return 'Reopening a to-do…'
      case 'update':
        return title ? `Updating "${title}"…` : 'Updating a to-do…'
      default:
        return undefined
    }
  }
  if (name === MCP_HARNESS_TOOLS.searchRegistry) {
    const q = snippet(i.query)
    return q ? `Searching the MCP registry for "${q}"…` : undefined
  }
  if (name === MCP_HARNESS_TOOLS.requestInstall) {
    const reg = i.registry && typeof i.registry === 'object' ? (i.registry as Record<string, unknown>) : undefined
    const man = i.manual && typeof i.manual === 'object' ? (i.manual as Record<string, unknown>) : undefined
    const server = snippet(reg?.name) ?? snippet(man?.name)
    return server ? `Asking you to add the ${server} MCP server…` : undefined
  }
  return undefined
}

// ---------- Activity kinds (F5 A9) ----------

/** Most activity strings whose kind is remembered (oldest dropped first). */
export const ACTIVITY_KIND_MEMO_MAX = 512
/** Longest activity string whose kind is remembered. */
export const ACTIVITY_KIND_MEMO_MAX_CHARS = 300
const kindByActivity = new Map<string, ActivityKind>()

/**
 * Records the kind of an activity string this module just wrote, so RunManager can read the same decision back when the
 * adapter's agent.upsert carries the string (`activityKindFor`). Adapters only pass the string through; they never
 * choose a kind. Bounded; a string seen again moves to the newest end.
 */
function withKind(activity: string, kind: ActivityKind): string {
  // A string this long is not kept (its agent reads 'other'): the memo holds short lines only.
  if (activity.length > ACTIVITY_KIND_MEMO_MAX_CHARS) return activity
  kindByActivity.delete(activity)
  kindByActivity.set(activity, kind)
  if (kindByActivity.size > ACTIVITY_KIND_MEMO_MAX) {
    const oldest = kindByActivity.keys().next().value
    if (oldest !== undefined) kindByActivity.delete(oldest)
  }
  return activity
}

/**
 * The kind of an agent's activity, for AgentInstance.activityKind. In order: the previous record's kind while the
 * activity string is unchanged; the kind recorded when this module wrote the string (describeTool, harnessToolActivity,
 * skillActivity); 'thinking' when the adapter says the agent is starting or thinking; otherwise the neutral 'other'.
 * Never parsed from the text.
 */
export function activityKindFor(agent: Pick<AgentInstance, 'activity' | 'state'>, previous?: Pick<AgentInstance, 'activity' | 'activityKind'>): ActivityKind {
  if (previous && previous.activity === agent.activity && isActivityKind(previous.activityKind)) return previous.activityKind
  const known = kindByActivity.get(agent.activity)
  if (known) return known
  if (agent.state === 'thinking' || agent.state === 'starting') return 'thinking'
  return 'other'
}

/** Test seam: forget every remembered kind. */
export function resetActivityKindsForTest(): void {
  kindByActivity.clear()
}

/** Label for one of the harness's own tools (bare name). */
export function harnessToolActivity(name: string): string {
  return withKind(HARNESS_TOOL_ACTIVITY[name] ?? 'Talking to the harness', toolKindOf(name))
}

export function describeTool(name: string, input: unknown, opts: { harness?: boolean } = {}): string {
  if (opts.harness) {
    const detail = harnessToolDetail(name, input)
    return detail ? withKind(detail, toolKindOf(name)) : harnessToolActivity(name)
  }
  return withKind(describeBuiltinTool(name, input), toolKindOf(name))
}

/**
 * One provider item that changes several files at once (Codex fileChange): "Writing 3 files" when every change adds a
 * file, else "Editing 3 files", with the edit kind. One file reads as describeTool('Write' | 'Edit').
 */
export function describeFileChanges(count: number, allAdds: boolean): string {
  return withKind(`${allAdds ? 'Writing' : 'Editing'} ${count} files`, 'edit')
}

function describeBuiltinTool(name: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>
  const str = (k: string): string => (typeof i[k] === 'string' ? (i[k] as string) : '')
  const file = (): string => basename(str('file_path') || str('path') || str('notebook_path') || '')
  switch (name) {
    case 'Read':
      return `Reading ${file()}`
    case 'Edit':
      return `Editing ${file()}`
    case 'Write':
      return `Writing ${file()}`
    case 'NotebookEdit':
      return `Editing notebook ${file()}`
    case 'Bash':
      return `$ ${str('command').replace(/\s+/g, ' ').slice(0, 70)}`
    case 'Grep':
      return `Searching for "${str('pattern').slice(0, 40)}"`
    case 'Glob':
      return `Finding ${str('pattern').slice(0, 50)}`
    case 'WebSearch':
      return `Searching the web: ${str('query').slice(0, 50)}`
    case 'WebFetch':
      return `Fetching ${str('url').slice(0, 60)}`
    case 'Agent':
    case 'Task':
      return `Delegating to ${str('subagent_type') || 'a subagent'}`
    case 'TodoWrite':
      return 'Updating task list'
    case 'SendMessage':
      return `Messaging ${str('to') || 'an agent'}`
    case 'ListAgents':
      return 'Checking who is running'
    default:
      return `Using ${name}`
  }
}

// ---------- Skills ----------

/** Activity line while an agent loads a skill (`skill.used`). The name is single-lined and length-capped. */
export function skillActivity(name: string): string {
  return withKind(`Using skill ${snippet(name, 60) ?? 'a skill'}`, 'skill')
}

/**
 * The agent with its activity set to `skillActivity(name)`, for a counted `skill.used` event. Only a live agent is
 * relabelled (a finished or failed agent keeps its label); returns the same object when nothing changes.
 */
export function withSkillActivity(agent: AgentInstance, name: string): AgentInstance {
  if (!isLiveAgent(agent)) return agent
  const activity = skillActivity(name)
  return activity === agent.activity ? agent : { ...agent, activity }
}

// ---------- Terminal labels ----------

/** How a run ended, for agent labels: one vocabulary with the run strip (Finished, Stopped, Failed). */
export type RunOutcome = 'finished' | 'stopped' | 'failed'

export const TERMINAL_ACTIVITY: Record<RunOutcome, string> = { finished: 'Finished', stopped: 'Stopped', failed: 'Failed' }

/**
 * The root's activity after a turn ended on a provider or API error (provider recovery, continuation.ts). Never the
 * provider's own text. While a retry is scheduled the root shows PROVIDER_RECOVERY_ACTIVITY instead.
 */
export const PROVIDER_FAILED_ACTIVITY = 'Provider connection failed'
/** A provider error a new try cannot fix (a bad request, an unknown model, an account state). */
export const PROVIDER_ERROR_ACTIVITY = 'The provider returned an error'

/** The outcome of a terminal run.status, or null while the run lives (and for 'paused', which continues later). */
export function runOutcome(status: RunStatus, userStopped: boolean): RunOutcome | null {
  if (status === 'error') return 'failed'
  if (status === 'finished') return userStopped ? 'stopped' : 'finished'
  return null
}

/** Still working (not done, not error). */
export const isLiveAgent = (a: Pick<AgentInstance, 'state'>): boolean => a.state !== 'done' && a.state !== 'error'
const live = isLiveAgent

/**
 * How an agent should read once its run ended, so no node keeps saying "Waiting for you" or "Needs approval".
 * The root always takes the run's label. A report that was cut off (`cutOff`: it was still live when the run
 * ended, as the caller tracks it; a live `agent` always counts) reads Stopped, or Failed on a failed run; reports
 * that had already finished keep their own label ("Reported back"). Live states become done (error on a failed
 * run). Returns the same object when nothing changes.
 */
export function settleAgent(agent: AgentInstance, cutOff: boolean, outcome: RunOutcome, rootId: string): AgentInstance {
  // The label check covers adapters that mark agents done before the terminal status (Codex).
  const wasLive = cutOff || live(agent) || /^(Needs approval|Waiting for you)/.test(agent.activity)
  let activity = agent.activity
  if (agent.id === rootId) activity = TERMINAL_ACTIVITY[outcome]
  else if (wasLive) activity = outcome === 'failed' ? TERMINAL_ACTIVITY.failed : TERMINAL_ACTIVITY.stopped
  const state: AgentState = live(agent) ? (outcome === 'failed' ? 'error' : 'done') : agent.state
  if (activity === agent.activity && state === agent.state) return agent
  const endedAt = agent.endedAt ?? (state !== agent.state ? Date.now() : undefined)
  return { ...agent, activity, state, ...(endedAt !== undefined ? { endedAt } : {}) }
}

// ---------- Authentication failures ----------

/**
 * How the Claude Code CLI's own auth-failure text starts ("Invalid API key · Please run /login", "API Error: 401
 * {...authentication_error...}"). Anchored, and trusted only when the adapter reports an auth-related error
 * (`isError`), so a model reply such as "Invalid API key handling is fixed" never matches.
 */
const AUTH_FAILURE_LEAD = /^(?:invalid api key|please run \/login|api error: 401\b|oauth token (?:has )?expired|failed to authenticate|invalid bearer token)/i
/**
 * The CLI's bare logged-out reply, which arrives as an ordinary (non-error) assistant message. The whole text must
 * be exactly this phrase (separator "·", "-" or "."), so it is the one text match that needs no error flag.
 */
const AUTH_FAILURE_BARE = /^invalid api key\s*[·.-]\s*please run \/login\s*$/i
/** Anywhere in the text, trusted only when the adapter knows the turn errored (`isError`). */
const AUTH_FAILURE_ANYWHERE = /invalid api key|please run \/login|authentication_error|invalid bearer token|oauth token (?:has )?expired|invalid x-api-key|\b401\b|unauthori[sz]ed/i
/** Longer text is a model's own answer, which may well discuss API keys. */
const AUTH_FAILURE_MAX_CHARS = 400

/**
 * True when a turn's outcome is an authentication failure rather than a reply: the SDK's assistant error code
 * 'authentication_failed'; the CLI's exact bare reply "Invalid API key · Please run /login"; short text that
 * STARTS with the CLI's auth wording when the adapter reports an auth-related error (`isError`); or short
 * text containing auth wording, a 401 or "unauthorized" only with `isError`. Adapters set `isError` only for
 * errors about authentication (or an errored result). Vendor-neutral: adapters pass what their SDK reports.
 */
export function isAuthFailure(input: { errorCode?: string | null; text?: string | null; isError?: boolean }): boolean {
  if (input.errorCode === 'authentication_failed') return true
  const text = (input.text ?? '').trim()
  if (!text || text.length > AUTH_FAILURE_MAX_CHARS) return false
  if (AUTH_FAILURE_BARE.test(text)) return true
  if (input.isError && AUTH_FAILURE_LEAD.test(text)) return true
  return !!input.isError && AUTH_FAILURE_ANYWHERE.test(text)
}

/**
 * Raw provider text for a harness transcript detail: key-like tokens (sk-..., pk-..., Bearer ...) masked, because
 * gateways echo a masked key fragment that exact-value redaction cannot match. One line, at most 400 characters.
 */
export function scrubAuthDetail(text: string): string {
  return text
    .replace(/\bBearer\s+\S+/gi, 'Bearer ***')
    .replace(/\b(?:sk|pk|rk)-[\w.*-]{3,}/gi, '***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, AUTH_FAILURE_MAX_CHARS)
}

// ---------- Proxy connection errors ----------

/**
 * How the Claude Code CLI words a lost connection to its base URL: "API Error: Connection dropped (ECONNRESET). Check
 * the gateway set in ANTHROPIC_BASE_URL, then try again.", "Connection lost before a response was produced",
 * "Connection lost mid-response". Anchored at the start (after an optional "API Error:"), or "API Error:" at the start
 * with the CLI's own closing hint at the end; trusted only when the adapter reports the message as an error (`isError`).
 */
const CONNECTION_ERROR_LEAD = /^(?:api error:\s*)?(?:connection dropped \([^()\n]{1,40}\)|connection lost before a response was produced|connection lost mid-response)/i
const CONNECTION_ERROR_HINT = /^api error:[^\n]{0,200}check the gateway set in anthropic_base_url, then try again\.?$/i
/** Longer text is a model's own answer (the CLI's messages are one short line). */
const CONNECTION_ERROR_MAX_CHARS = 400

/**
 * True when an errored message is the CLI's connection-error text rather than a reply. Vendor-neutral: the adapter
 * passes the message text and whether its SDK flagged the message as an error (Claude: an assistant `error` code or a
 * result with `is_error`). Without `isError` it is never true, so a reply that quotes the wording is left alone.
 */
export function isProviderConnectionError(input: { text?: string | null; isError?: boolean }): boolean {
  if (!input.isError) return false
  const text = (input.text ?? '').trim()
  if (!text || text.length > CONNECTION_ERROR_MAX_CHARS || text.includes('\n')) return false
  return CONNECTION_ERROR_LEAD.test(text) || CONNECTION_ERROR_HINT.test(text)
}

/**
 * Transcript text for a connection error on a proxy connection, in place of the CLI's hint (which names an environment
 * variable the user never set: on a proxy connection it points at OrgAI's own gateway). Names the connection.
 */
export function providerConnectionErrorMessage(name?: string): string {
  const label = snippet(name, 60)
  return `The proxy connection ${label ? `${label} ` : ''}dropped the response. OrgAI retries this by itself; if it keeps happening, check the proxy or the network in front of it.`
}

/**
 * The one-line run error for an authentication failure on `connection`. It names the connection and says where
 * to fix it. Never includes the raw provider text (it may echo a key fragment).
 */
export function authFailureMessage(connection: ConnectionId | undefined, name?: string): string {
  if (connection !== undefined && !isBuiltinConnectionId(connection)) {
    const label = name?.trim() || (connection === 'litellm' ? 'LiteLLM' : 'proxy')
    return `The ${label} connection was refused: the proxy did not accept the API key. Check the key and base URL in Settings > Connections.`
  }
  switch (connection) {
    case 'openai':
      return 'The OpenAI connection was refused: sign in again or check the API key in Settings > Connections.'
    default:
      return 'The Anthropic connection was refused: Claude Code is not logged in for OrgAI. Run claude and /login on this machine, set an API key, or choose another connection in Settings > Connections.'
  }
}
