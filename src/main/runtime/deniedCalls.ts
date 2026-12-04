/**
 * Cards for calls the provider's auto mode blocked (provider-neutral, pure decision).
 *
 * In Claude's auto mode the model classifier can deny a tool call outright (no can-use-tool prompt). Without this the
 * agent had to remember request_permission_rules; now the adapter reports each such denial here and OrgAI itself raises
 * a request_permission_rules card (RuntimeContext.requestPermissionRules) with the narrowest rule permissionRules.ts
 * would suggest. A grant is a run (or project) rule like any other: the adapter's PreToolUse rule allow (ruleMatch.ts)
 * applies it, after every deny gate (self-control, reference folders, MCP grants...), so a card can never open a path
 * those gates close.
 *
 * Rules (see docs/agent-notes/permissions.md "Auto mode denials"):
 * - Only a denial whose reason type is 'classifier'. Never 'mode' (dontAsk: do not ask), 'rule' (a deny rule is the
 *   user's word), 'asyncAgent' (see AUTO_DENIAL_REASON_TYPES) or anything unknown.
 * - Never on a headless (exec) run, a trust-restricted run or a run that cannot grant rules; never for OrgAI's own
 *   harness tools, the spawn tools or the agent-network tools.
 * - The rules are the narrowest existing suggestion (chooseSuggestions with no provider suggestions); every rule must be
 *   valid, not blanket, not too broad and not destructive. One exception, ASKABLE_FLAGGED_PREFIXES: `git push`, which the
 *   card shows flagged (RunManager flags it) because it is the GitHub action users most need and the narrowest rule there
 *   is. If any rule is refused, no card (a partial set would not cover the call).
 * - No loops, no fatigue: one card per rule set per run, a denied set is never asked again, at most one open card per
 *   agent, and at most DENIED_CALL_CARD_CAP cards per run.
 * - The provider's reason text is untrusted: control characters and escape sequences stripped, one line, bounded, and
 *   shown quoted as the provider's note, never as OrgAI's own words.
 */
import { allowRuleStrings, chooseSuggestions, isBlanketAllowRule, isUnsafeAllowRule, segmentRulePrefix, tooBroadRuleRefusal, type SuggestOptions } from './permissionRules'
import { SHELL_TOOLS, isFreeCd, isValidRule, mcpServerOfRule, shellRulesFor, splitCommand, unwrapShellCommand } from './ruleMatch'

/** Cards this harness raises for auto mode denials in one run; after that it only notes them. */
export const DENIED_CALL_CARD_CAP = 12
/** Longest provider reason shown on a card (characters, after cleaning). */
export const DENIAL_REASON_MAX = 200
/** Longest call summary on a card or row (characters, after cleaning). */
export const CALL_SUMMARY_MAX = 120

/**
 * Reason types that get a card. 'classifier' only. 'asyncAgent' (a background report's ask auto-denied because it has
 * no prompt surface) is left out on purpose: the SDK reports it in place of the ask's own reason, so the ask may have
 * come from a safety check or a working-directory check that wants a per-call answer (classifier_approvable false);
 * a standing rule granted from a harness card would turn that per-call check into a blanket allow for later calls.
 */
export const AUTO_DENIAL_REASON_TYPES: ReadonlySet<string> = new Set(['classifier'])

/** Shell prefixes the card may offer although isUnsafeAllowRule flags them (the card shows them flagged). */
export const ASKABLE_FLAGGED_PREFIXES: ReadonlySet<string> = new Set(['git push'])

/** Tools that never get a card: spawning, agent messaging and session control (the harness tools go by prefix). */
const OWN_TOOLS: ReadonlySet<string> = new Set([
  'Agent', 'Task', 'SendMessage', 'ListAgents', 'SubagentHandback', 'Skill', 'ExitPlanMode', 'EnterPlanMode', 'AskUserQuestion',
  'TodoWrite', 'spawn_report', 'message_agent', 'list_team'
])
const HARNESS_TOOL_PREFIX = 'mcp__orgai__'

/** One denied call, as the adapter saw it. */
export interface DeniedCall {
  toolName: string
  toolInput: unknown
  /** The provider's reason discriminator (Claude: SDKPermissionDeniedMessage.decision_reason_type). */
  reasonType?: string
  /** The provider's reason text (untrusted). */
  reason?: string
  agentId: string
  /** The agent's display name (falls back to "An agent"). */
  agentName?: string
}

/** What the run allows. */
export interface DeniedCallRun {
  /** A headless (exec) run: nobody answers cards. */
  headless: boolean
  trustRestricted: boolean
  /** RuntimeContext.requestPermissionRules is present. */
  canAsk: boolean
  /** Suggestion options for this call; null when the run's folder lists cannot be read (no rule can be offered). */
  suggest: SuggestOptions | null
  /** True when a deny gate that runs before every allow path (self-control) refuses this call; it never gets a card. */
  gateDenies?: (toolName: string, input: unknown) => boolean
}

export type DeniedCallDecision =
  /** Not a denial OrgAI answers (another reason type, a run that cannot ask, its own tools): nothing is written. */
  | { kind: 'skip'; why: 'reason-type' | 'run' | 'own-tool' }
  /** A classifier denial with no card: one quiet harness row on the agent says why. */
  | { kind: 'note'; why: 'no-rule' | 'cap' | 'denied' | 'asked' | 'open'; text: string }
  /** Raise a card with these rules and this reason line. */
  | { kind: 'card'; key: string; rules: string[]; reason: string; summary: string }

/**
 * Zero-width, bidi, soft hyphen, word joiner, line / paragraph separators and BOM, built from code points so the source
 * stays plain ASCII: U+00AD, U+061C, U+180E, U+200B-U+200F, U+2028-U+202E, U+2060-U+206F, U+FEFF.
 */
const INVISIBLE_CHARS = new RegExp(
  `[${[[0xad], [0x61c], [0x180e], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff]]
    .map((r) => r.map((c) => `\\u${c.toString(16).padStart(4, '0')}`).join('-'))
    .join('')}]`,
  'g'
)

/** Remove escape sequences, control and invisible format characters; one line, collapsed spaces, at most `max` chars. */
export function cleanOneLine(text: unknown, max: number): string {
  if (typeof text !== 'string') return ''
  const s = text
    // CSI, OSC (BEL or ST terminated) and other two-character escape sequences.
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g, '')
    .replace(/\u001b[@-_]/g, '')
    .replace(/\u009b[0-?]*[ -/]*[@-~]/g, '')
    // Every other C0 / C1 control character (newlines, tabs, a lone ESC) becomes a space.
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    // They hide or reorder what the user reads.
    .replace(INVISIBLE_CHARS, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (s.length <= max) return s
  return `${s.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}

/** A bounded one-line summary of the call: `Bash: git push origin dev`, `WebFetch: https://x`, or the tool name. */
export function deniedCallSummary(toolName: string, input: unknown): string {
  const tool = cleanOneLine(toolName, 80) || 'a tool'
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const detail = [i.command, i.url, i.file_path, i.notebook_path, i.path, i.pattern, i.query].find((v) => typeof v === 'string' && v.trim())
  const text = detail ? `${tool}: ${cleanOneLine(detail, CALL_SUMMARY_MAX)}` : tool
  return cleanOneLine(text, CALL_SUMMARY_MAX + 10)
}

/** The rule set's dedupe key (sorted, one per line). */
export function ruleSetKey(rules: readonly string[]): string {
  return [...new Set(rules)].sort().join('\n')
}

function askableFlagged(rule: string): boolean {
  const m = /^(?:Bash|PowerShell)\((.*):\*\)$/.exec(rule.trim())
  return !!m && ASKABLE_FLAGGED_PREFIXES.has(m[1].trim())
}

/** True when a rule may be offered on an auto mode card. */
function offerable(rule: string): boolean {
  if (!isValidRule(rule) || isBlanketAllowRule(rule) || tooBroadRuleRefusal(rule) !== null) return false
  // Never the harness's own server, wholesale or by tool.
  if (/^mcp__orgai(?:__|$)/i.test(rule.trim()) || mcpServerOfRule(rule) === 'orgai') return false
  return !isUnsafeAllowRule(rule) || askableFlagged(rule)
}

/**
 * Shell rules for the command: the usual per-segment prefixes (shellRuleContents through chooseSuggestions), else the
 * same with an askable flagged prefix (`git push`) allowed for its segments. All or nothing, and the set must cover the
 * command under the matcher (shellRulesFor), so a granted set always lets this exact call through the hook.
 */
function shellCandidates(toolName: string, command: string, opts: SuggestOptions): string[] {
  const derived = allowRuleStrings(chooseSuggestions(toolName, { command }, undefined, false, opts))
  if (derived.length) return derived
  const shellOpts = { ...opts, shell: opts.shell ?? (toolName === 'PowerShell' ? ('powershell' as const) : ('bash' as const)) }
  const out: string[] = []
  for (const segment of splitCommand(unwrapShellCommand(command))) {
    if (!segment) return []
    if (isFreeCd(segment, shellOpts)) continue
    let prefix = segmentRulePrefix(toolName, segment)
    if (!prefix) {
      const words = segment.trim().split(/\s+/)
      const flagged = `${words[0] ?? ''} ${words[1] ?? ''}`
      if (!ASKABLE_FLAGGED_PREFIXES.has(flagged)) return []
      prefix = flagged
    }
    const rule = `${toolName}(${prefix}:*)`
    if (!out.includes(rule)) out.push(rule)
  }
  if (!out.length) return []
  return shellRulesFor(command, out, shellOpts) ? out : []
}

/** The narrowest offerable rules for the call, or [] when none can be offered. */
export function deniedCallRules(toolName: string, input: unknown, opts: SuggestOptions): string[] {
  let rules: string[]
  if (SHELL_TOOLS.has(toolName)) {
    const command = input && typeof input === 'object' ? (input as { command?: unknown }).command : undefined
    if (typeof command !== 'string' || !command.trim()) return []
    rules = shellCandidates(toolName, command, opts)
  } else {
    rules = allowRuleStrings(chooseSuggestions(toolName, input, undefined, false, opts))
  }
  rules = [...new Set(rules.map((r) => r.trim()))]
  if (!rules.length || !rules.every(offerable)) return []
  return rules
}

/** The card's reason line: OrgAI's words, then the provider's note quoted as data. */
export function deniedCallReason(agentName: string, summary: string, providerReason?: string): string {
  const who = cleanOneLine(agentName, 60) || 'An agent'
  const note = cleanOneLine(providerReason, DENIAL_REASON_MAX).replace(/"/g, "'")
  return `Auto mode blocked this call. ${who} needs it to continue: ${summary}.${note ? ` Auto mode's note (provider text, not OrgAI's): "${note}"` : ''}`
}

/** Per-run state: which rule sets were asked, denied or are open, and how many cards were raised. */
export class DeniedCallLedger {
  /** Rule set key -> 'open' | 'granted' | 'denied'. */
  readonly sets = new Map<string, 'open' | 'granted' | 'denied'>()
  /** Agent id -> the key of its open card. */
  readonly openByAgent = new Map<string, string>()
  raised = 0

  /** Record a raised card (after decide returned 'card'). */
  opened(agentId: string, key: string): void {
    this.sets.set(key, 'open')
    this.openByAgent.set(agentId, key)
    this.raised += 1
  }

  /** Record the user's answer (or a cancelled card, counted as denied: it is never asked again). */
  answered(agentId: string, key: string, granted: boolean): void {
    this.sets.set(key, granted ? 'granted' : 'denied')
    if (this.openByAgent.get(agentId) === key) this.openByAgent.delete(agentId)
  }

  /** The state of the card whose rules include every one of `rules` (an agent's own request for them), if any. */
  stateCovering(rules: readonly string[]): 'open' | 'granted' | 'denied' | undefined {
    const want = [...new Set(rules.map((r) => r.trim()))]
    if (!want.length) return undefined
    let found: 'open' | 'granted' | 'denied' | undefined
    for (const [key, state] of this.sets) {
      const have = new Set(key.split('\n'))
      if (!want.every((r) => have.has(r))) continue
      // A denial wins over anything else, then an open card.
      if (state === 'denied') return 'denied'
      if (state === 'open' || !found) found = state
    }
    return found
  }
}

/** Decide what to do about one denied call. Pure: reads the ledger, never changes it. */
export function decideDeniedCall(call: DeniedCall, run: DeniedCallRun, ledger: DeniedCallLedger): DeniedCallDecision {
  if (!call.reasonType || !AUTO_DENIAL_REASON_TYPES.has(call.reasonType)) return { kind: 'skip', why: 'reason-type' }
  if (run.headless || run.trustRestricted || !run.canAsk) return { kind: 'skip', why: 'run' }
  if (typeof call.toolName !== 'string' || !call.toolName || call.toolName.startsWith(HARNESS_TOOL_PREFIX) || OWN_TOOLS.has(call.toolName)) {
    return { kind: 'skip', why: 'own-tool' }
  }
  const summary = deniedCallSummary(call.toolName, call.toolInput)
  const blocked = `Auto mode blocked ${summary}.`
  const rules = run.suggest && !run.gateDenies?.(call.toolName, call.toolInput) ? deniedCallRules(call.toolName, call.toolInput, run.suggest) : []
  if (!rules.length) return { kind: 'note', why: 'no-rule', text: `${blocked} No rule could be offered for it, so OrgAI did not ask.` }
  const key = ruleSetKey(rules)
  const listed = rules.join(', ')
  const state = ledger.sets.get(key)
  if (state === 'denied') return { kind: 'note', why: 'denied', text: `${blocked} You denied ${listed} earlier in this run, so OrgAI did not ask again.` }
  if (state) return { kind: 'note', why: 'asked', text: `${blocked} OrgAI already asked about ${listed} in this run.` }
  if (ledger.openByAgent.has(call.agentId)) {
    return { kind: 'note', why: 'open', text: `${blocked} This agent already has a permission card open; OrgAI asks about one blocked call per agent at a time.` }
  }
  if (ledger.raised >= DENIED_CALL_CARD_CAP) {
    return { kind: 'note', why: 'cap', text: `${blocked} OrgAI has asked about ${DENIED_CALL_CARD_CAP} blocked calls in this run and stopped asking; add a rule in the rules panel if the call is needed.` }
  }
  return { kind: 'card', key, rules, summary, reason: deniedCallReason(call.agentName ?? '', summary, call.reason) }
}

/** The harness message for the agent that was blocked, once the user answered its card. */
export function deniedCallAnswerText(rules: readonly string[], summary: string, decision: { behavior: 'grant'; scope: 'run' | 'project' } | { behavior: 'deny'; message?: string }): string {
  const listed = rules.join(', ')
  if (decision.behavior === 'grant') {
    return `Harness: auto mode blocked your call (${summary}). The user allowed ${listed} ${decision.scope === 'project' ? '(saved for this project)' : '(this run only)'}. Retry the blocked call now.`
  }
  return (
    `Harness: auto mode blocked your call (${summary}) and the user denied ${listed}. Do not retry the call or work around the denial; ` +
    'find another route, or report the block (mark_blocked if you are the orchestrator, a message to your lead otherwise).'
  )
}

/** The harness message to the orchestrator about a report's card, once the user answered it. */
export function deniedCallLeadText(agentName: string, rules: readonly string[], summary: string, granted: boolean): string {
  const who = cleanOneLine(agentName, 60) || 'A report'
  const listed = rules.join(', ')
  return granted
    ? `Harness: auto mode blocked a call by ${who} (${summary}); the user allowed ${listed}. ${who} is told at its next step; if it already reported back, the call can be retried now (by it through SendMessage, or by another agent).`
    : `Harness: auto mode blocked a call by ${who} (${summary}) and the user denied ${listed}. Do not retry it or work around the denial; find another route or report the block.`
}
