/**
 * Cards for calls the provider's auto mode blocked (provider-neutral, pure decision).
 *
 * In Claude's auto mode the model classifier can deny a tool call outright (no can-use-tool prompt). Without this the
 * agent had to remember request_permission_rules; now the adapter reports each such denial here and OrgAI asks the
 * user itself, in one of two ways:
 * - 'card': a request_permission_rules card (RuntimeContext.requestPermissionRules) with the narrowest rule
 *   permissionRules.ts would suggest. A grant is a run (or project) rule like any other: the adapter's PreToolUse rule
 *   allow (ruleMatch.ts) applies it, after every deny gate (self-control, reference folders, MCP grants...).
 * - 'once': for a shell or MCP call with no offerable rule (`git push`, `rm -rf x`, a pipe into a shell...), the
 *   ordinary permission card (RuntimeContext.requestPermission) with PermissionRequest.autoModeDenial set: only Allow
 *   once and Deny. An allow is a one-shot allowance the adapter keeps for this session: the same agent, the same tool,
 *   the identical input (onceCanonical: the full command, or the full MCP input) in the same real folder, within
 *   ONCE_ALLOWANCE_MS. PreToolUse consumes it after every deny gate, at the place the rule allow happens.
 *
 * Rules (see docs/agent-notes/permissions.md "Auto mode denials"):
 * - Only a denial whose reason type is 'classifier'. Never 'mode' (dontAsk: do not ask), 'rule' (a deny rule is the
 *   user's word), 'asyncAgent' (see AUTO_DENIAL_REASON_TYPES) or anything unknown.
 * - Never on a headless (exec) run, a trust-restricted run or a run that cannot grant rules; never for OrgAI's own
 *   harness tools, the spawn tools or the agent-network tools; never for a call a deny gate refuses (gateDenies).
 * - A rule is offered only when valid, not blanket, not too broad and not refused by allowRuleRefusal (destructive or
 *   unbounded, isUnsafeAllowRule). No exception: `git push` never gets a rule, only the 'once' card.
 *   If any rule is refused, no rule card (a partial set would not cover the call).
 * - No loops, no fatigue: one card per rule set (or exact call) per run, a denied set or call is never asked again,
 *   at most one open card per agent, and at most DENIED_CALL_CARD_CAP cards (both kinds together) per run. An exact
 *   call allowed once may be asked again later (a fresh decision).
 * - The provider's reason text is untrusted: control characters and escape sequences stripped, one line, bounded, and
 *   shown quoted as the provider's note, never as OrgAI's own words. The agent's command is agent-controlled: it is
 *   cleaned the same way and always shown in quotes as the agent's command.
 */
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { allowRuleRefusal, allowRuleStrings, chooseSuggestions, isBlanketAllowRule, isUnsafeAllowRule, segmentRulePrefix, tooBroadRuleRefusal, type SuggestOptions } from './permissionRules'
import { SHELL_TOOLS, hasUnicodeSpace, isFreeCd, isValidRule, mcpServerOfRule, rulePrefix, shellRulesFor, splitCommand, unwrapShellCommand } from './ruleMatch'

/** Cards this harness raises for auto mode denials in one run (rule cards and allow-once cards); after that it only notes them. */
export const DENIED_CALL_CARD_CAP = 12
/** Longest provider reason shown on a card (characters, after cleaning). */
export const DENIAL_REASON_MAX = 200
/** Longest PermissionRequest.autoModeDenial.reason (characters). */
export const AUTO_DENIAL_CARD_REASON_MAX = 400
/** Longest call summary on a card or row (characters, after cleaning). */
export const CALL_SUMMARY_MAX = 120
/** Longest deny note from the user passed on to the agent and its lead (characters, after cleaning). */
export const DENY_NOTE_MAX = 300
/** Longest input field a PreToolUse sighting keeps (characters); a longer one keeps no rule and no allowance (sightingOf). */
export const SIGHTING_FIELD_MAX = 4096
/** The only input fields a sighting keeps: the ones the rule, gate and summary code reads. Never file contents. */
export const SIGHTING_FIELDS = ['command', 'url', 'file_path', 'notebook_path', 'path', 'pattern', 'query'] as const
/** How long an allow-once answer stays usable (from the answer). */
export const ONCE_ALLOWANCE_MS = 5 * 60_000
/** What the agent is told after Allow once (the exact wording the brief fixed). */
export const ALLOWED_ONCE_TEXT = 'ALLOWED ONCE: retry the blocked call now, unchanged (same command, same folder); it is allowed for one run within 5 minutes.'

/**
 * Reason types that get a card. 'classifier' only. 'asyncAgent' (a background report's ask auto-denied because it has
 * no prompt surface) is left out on purpose: the SDK reports it in place of the ask's own reason, so the ask may have
 * come from a safety check or a working-directory check that wants a per-call answer (classifier_approvable false).
 */
export const AUTO_DENIAL_REASON_TYPES: ReadonlySet<string> = new Set(['classifier'])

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
  /**
   * onceFingerprint of the call as PreToolUse saw it (tool, full input, real cwd); null or missing when the sighting is
   * missing or was cut (no allow-once card then, only the quiet row).
   */
  fingerprint?: string | null
}

/** What the run allows. */
export interface DeniedCallRun {
  /** A headless (exec) run: nobody answers cards. */
  headless: boolean
  trustRestricted: boolean
  /** RuntimeContext.requestPermissionRules is present. */
  canAsk: boolean
  /** Suggestion options for this call; null when the run's folder lists cannot be read (nothing can be offered). */
  suggest: SuggestOptions | null
  /**
   * True when a deny gate that runs before every allow path (self-control, MCP grants, reference folders...) refuses or
   * asks about this call; it never gets a card or an allowance.
   */
  gateDenies?: (toolName: string, input: unknown) => boolean
  /**
   * The run is held for the user (interrupt, window-share cap, usage limit): no card is raised and no turn started; the
   * quiet row says so.
   */
  held?: boolean
}

export type DeniedCallDecision =
  /** Not a denial OrgAI answers (another reason type, a run that cannot ask, its own tools): nothing is written. */
  | { kind: 'skip'; why: 'reason-type' | 'run' | 'own-tool' }
  /** A classifier denial with no card: one quiet harness row on the agent says why. */
  | { kind: 'note'; why: 'no-rule' | 'unseen' | 'cap' | 'denied' | 'asked' | 'open' | 'held'; text: string }
  /** Raise a request_permission_rules card with these rules and this reason line. */
  | { kind: 'card'; key: string; rules: string[]; reason: string; summary: string }
  /** Raise the ordinary permission card with autoModeDenial { reason }: Allow once or Deny, for this exact call. */
  | { kind: 'once'; key: string; reason: string; summary: string }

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

/**
 * A bounded one-line summary of the call with the agent's text quoted as data: `Bash "git push origin dev"`,
 * `WebFetch "https://x"`, or the tool name alone. Double quotes inside the agent's text become single quotes, so the
 * quote cannot be closed early.
 */
export function deniedCallSummary(toolName: string, input: unknown): string {
  const tool = cleanOneLine(toolName, 80).replace(/"/g, "'") || 'a tool'
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const detail = [i.command, i.url, i.file_path, i.notebook_path, i.path, i.pattern, i.query].find((v) => typeof v === 'string' && v.trim())
  return detail ? `${tool} "${cleanOneLine(detail, CALL_SUMMARY_MAX).replace(/"/g, "'")}"` : tool
}

/**
 * The input a PreToolUse sighting keeps: only SIGHTING_FIELDS that are strings (never Write / Edit contents). A field
 * longer than SIGHTING_FIELD_MAX is cut and `oversize` set: the adapter then offers no rule and no allowance (a cut
 * command or path is not the call), only the quiet row.
 */
export function sightingOf(input: unknown): { input: Record<string, string>; oversize: boolean } {
  const i = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const out: Record<string, string> = {}
  let oversize = false
  for (const k of SIGHTING_FIELDS) {
    const v = i[k]
    if (typeof v !== 'string') continue
    if (v.length > SIGHTING_FIELD_MAX) oversize = true
    out[k] = v.slice(0, SIGHTING_FIELD_MAX)
  }
  return { input: out, oversize }
}

/** True for an MCP tool of a server other than OrgAI's own (`mcp__<server>__<tool>`). */
function isOnceMcpTool(toolName: string): boolean {
  const m = /^mcp__([A-Za-z0-9](?:[A-Za-z0-9-]|_(?!_))*)__[^\s*]+$/.exec(toolName)
  return !!m && !m[1].endsWith('_') && m[1].toLowerCase() !== 'orgai'
}

/** JSON with object keys sorted at every level (a canonical form), or null when the value cannot be written. */
function stableJson(value: unknown): string | null {
  const sort = (v: unknown, depth: number): unknown => {
    if (depth > 32) throw new Error('too deep')
    if (Array.isArray(v)) return v.map((x) => sort(x, depth + 1))
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {}
      for (const k of Object.keys(v as Record<string, unknown>).sort()) out[k] = sort((v as Record<string, unknown>)[k], depth + 1)
      return out
    }
    return v
  }
  try {
    const s = JSON.stringify(sort(value ?? {}, 0))
    return typeof s === 'string' ? s : null
  } catch {
    return null
  }
}

/**
 * The exact call an allow-once answer covers, as one string, or null when no allowance can be given for it: for a
 * shell tool the tool name and the full command (at most SIGHTING_FIELD_MAX, never cut); for a non-OrgAI MCP tool the
 * tool name and its full input as canonical JSON (at most SIGHTING_FIELD_MAX). Every other tool: null.
 */
export function onceCanonical(toolName: string, input: unknown): string | null {
  if (typeof toolName !== 'string') return null
  if (SHELL_TOOLS.has(toolName)) {
    const command = input && typeof input === 'object' ? (input as { command?: unknown }).command : undefined
    if (typeof command !== 'string' || !command.trim() || command.length > SIGHTING_FIELD_MAX) return null
    // An unsandboxed call never gets a card or an allowance (and never matches one): null here.
    if ((input as { dangerouslyDisableSandbox?: unknown }).dangerouslyDisableSandbox === true) return null
    const background = (input as { run_in_background?: unknown }).run_in_background === true
    return `${toolName}\n${background ? 'bg\n' : ''}${command}`
  }
  if (isOnceMcpTool(toolName)) {
    const json = stableJson(input)
    return json !== null && json.length <= SIGHTING_FIELD_MAX ? `${toolName}\n${json}` : null
  }
  return null
}

/**
 * The input the allow-once card shows for the call: `{ command }` for a shell tool, the full input for an MCP tool;
 * null when onceCanonical gives null.
 */
export function onceCardInput(toolName: string, input: unknown): Record<string, unknown> | null {
  const canonical = onceCanonical(toolName, input)
  if (canonical === null) return null
  if (SHELL_TOOLS.has(toolName)) {
    const shell = input as { command: string; run_in_background?: unknown }
    return shell.run_in_background === true ? { command: shell.command, run_in_background: true } : { command: shell.command }
  }
  return JSON.parse(canonical.slice(toolName.length + 1)) as Record<string, unknown>
}

/** The dedupe key and allowance match of an exact call: sha256 of onceCanonical's string and the real cwd. */
export function fingerprintOf(canonical: string | null | undefined, realCwd: string | null | undefined): string | null {
  if (typeof canonical !== 'string' || !canonical || typeof realCwd !== 'string' || !realCwd) return null
  return createHash('sha256').update(canonical).update('\u0000').update(realCwd).digest('hex')
}

/**
 * A folder by its real path (links and short names resolved), else lexically resolved when it cannot be read. Reads
 * the disk: the adapters call it for the cwd of an allow-once fingerprint.
 */
export function realFolder(p: string): string {
  try {
    return realpathSync.native(p)
  } catch {
    return resolve(p)
  }
}

/** onceCanonical then fingerprintOf. */
export function onceFingerprint(toolName: string, input: unknown, realCwd: string | null | undefined): string | null {
  return fingerprintOf(onceCanonical(toolName, input), realCwd)
}

/**
 * One rule's comparison form: trimmed, and a shell prefix rule written `X *` or `X:*` as `X:*` (the matcher reads both
 * the same, ruleMatch.ts rulePrefix).
 */
export function normalizeRule(rule: string): string {
  const r = rule.trim()
  const m = /^(Bash|PowerShell)\((.*)\)$/.exec(r)
  if (!m) return r
  const prefix = rulePrefix(m[2])
  return prefix !== null ? `${m[1]}(${prefix}:*)` : `${m[1]}(${m[2].trim()})`
}

/** The rule set's dedupe key (normalised, sorted, one per line). */
export function ruleSetKey(rules: readonly string[]): string {
  return [...new Set(rules.map(normalizeRule))].sort().join('\n')
}

/**
 * True when a rule may be offered on an auto mode card: valid, not blanket, not too broad, not refused by
 * allowRuleRefusal (destructive or unbounded), never OrgAI's own server. No exception.
 */
function offerable(rule: string): boolean {
  if (!isValidRule(rule) || isBlanketAllowRule(rule) || tooBroadRuleRefusal(rule) !== null) return false
  if (isUnsafeAllowRule(rule) || allowRuleRefusal(rule) !== null) return false
  // Never the harness's own server, wholesale or by tool.
  return !/^mcp__orgai(?:__|$)/i.test(rule.trim()) && mcpServerOfRule(rule) !== 'orgai'
}

/**
 * Shell rules for the command: the usual per-segment prefixes (shellRuleContents through chooseSuggestions), else one
 * prefix rule per segment (segmentRulePrefix). All or nothing, and the set must cover the command under the matcher
 * (shellRulesFor), so a granted set always lets this exact call through the hook.
 */
function shellCandidates(toolName: string, command: string, opts: SuggestOptions): string[] {
  const shellOpts = { ...opts, shell: opts.shell ?? (toolName === 'PowerShell' ? ('powershell' as const) : ('bash' as const)) }
  const derived = allowRuleStrings(chooseSuggestions(toolName, { command }, undefined, false, opts))
  if (derived.length) return shellRulesFor(command, derived, shellOpts) ? derived : []
  const out: string[] = []
  for (const segment of splitCommand(unwrapShellCommand(command))) {
    if (!segment) return []
    if (isFreeCd(segment, shellOpts)) continue
    const prefix = segmentRulePrefix(toolName, segment)
    if (!prefix) return []
    const rule = `${toolName}(${prefix}:*)`
    if (!out.includes(rule)) out.push(rule)
  }
  return out.length && shellRulesFor(command, out, shellOpts) ? out : []
}

/** The narrowest offerable rules for the call, or [] when none can be offered. */
export function deniedCallRules(toolName: string, input: unknown, opts: SuggestOptions): string[] {
  let rules: string[]
  if (SHELL_TOOLS.has(toolName)) {
    const command = input && typeof input === 'object' ? (input as { command?: unknown }).command : undefined
    if (typeof command !== 'string' || !command.trim()) return []
    // Non-ASCII whitespace (review M1): no shell rule ever matches it (ruleMatch.ts), so nothing is offered.
    if (hasUnicodeSpace(command)) return []
    rules = shellCandidates(toolName, command, opts)
  } else {
    rules = allowRuleStrings(chooseSuggestions(toolName, input, undefined, false, opts))
  }
  const out = [...new Set(rules.map((r) => r.trim()))]
  return out.length && out.every(offerable) ? out : []
}

/** Agent name as shown: cleaned, one line, at most 60 characters, no double quotes. */
function shownAgent(agentName: string, fallback: string): string {
  return cleanOneLine(agentName, 60).replace(/"/g, "'") || fallback
}

/** The provider's note, quoted as data, or '' when there is none. */
function providerNote(providerReason: string | undefined, max: number): string {
  const note = max > 0 ? cleanOneLine(providerReason, max).replace(/"/g, "'") : ''
  return note ? ` Auto mode's note (provider text, not OrgAI's): "${note}"` : ''
}

/**
 * The rule card's reason line: OrgAI's words, the agent's command quoted and labelled as the agent's, then the
 * provider's note quoted as data. `summary` is deniedCallSummary's (its agent text is already quoted).
 */
export function deniedCallReason(agentName: string, summary: string, providerReason?: string): string {
  return `Auto mode blocked this call. ${shownAgent(agentName, 'An agent')} asked to run ${summary} (the agent's command, quoted as written).${providerNote(providerReason, DENIAL_REASON_MAX)}`
}

/**
 * PermissionRequest.autoModeDenial.reason for an allow-once card: OrgAI's line, then the provider's note quoted and
 * attributed, the whole at most AUTO_DENIAL_CARD_REASON_MAX characters (the note is cut to fit). The card shows the
 * exact call itself (PermissionRequest.input / summary), so the line does not repeat it.
 */
export function onceReason(agentName: string, providerReason?: string): string {
  const base = `Auto mode blocked this call. ${shownAgent(agentName, 'An agent')} asked to run it; allowing lets it run once, exactly as shown.`
  const wrapper = ` Auto mode's note (provider text, not OrgAI's): ""`.length
  const out = `${base}${providerNote(providerReason, Math.min(DENIAL_REASON_MAX, AUTO_DENIAL_CARD_REASON_MAX - base.length - wrapper))}`
  return out.length <= AUTO_DENIAL_CARD_REASON_MAX ? out : base.slice(0, AUTO_DENIAL_CARD_REASON_MAX)
}

/** Per-run state: which rule sets and exact calls were asked, denied or are open, and how many cards were raised. */
export class DeniedCallLedger {
  /** Rule set key (ruleSetKey) -> 'open' | 'granted' | 'denied'. */
  readonly sets = new Map<string, 'open' | 'granted' | 'denied'>()
  /** Exact call fingerprint (onceFingerprint) -> 'open' | 'denied'. An allowed call is forgotten: it may be asked again. */
  readonly calls = new Map<string, 'open' | 'denied'>()
  /** Agent id -> the key of its open card (a rule set key or a call fingerprint). */
  readonly openByAgent = new Map<string, string>()
  /** Cards raised in this run, both kinds (DENIED_CALL_CARD_CAP). */
  raised = 0

  /** Record a raised rule card (after decide returned 'card'). */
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

  /** Record a raised allow-once card (after decide returned 'once'). */
  openedOnce(agentId: string, key: string): void {
    this.calls.set(key, 'open')
    this.openByAgent.set(agentId, key)
    this.raised += 1
  }

  /** Record the answer to an allow-once card: a deny (or a card that failed) is remembered, an allow is forgotten. */
  answeredOnce(agentId: string, key: string, allowed: boolean): void {
    if (allowed) this.calls.delete(key)
    else this.calls.set(key, 'denied')
    if (this.openByAgent.get(agentId) === key) this.openByAgent.delete(agentId)
  }

  /**
   * Whether an agent's own request_permission_rules for `rules` repeats a card OrgAI raised: the state of a set equal to
   * the request (any state), else of an open or granted set that contains every requested rule. Never because the
   * request is a subset of a denied set: a narrower request after a denial is a new question for the user. Rules are
   * compared normalised (normalizeRule: `Bash(npm test *)` is `Bash(npm test:*)`).
   */
  stateCovering(rules: readonly string[]): 'open' | 'granted' | 'denied' | undefined {
    const want = [...new Set(rules.map(normalizeRule).filter(Boolean))]
    if (!want.length) return undefined
    const equal = this.sets.get(ruleSetKey(want))
    if (equal) return equal
    let found: 'open' | 'granted' | undefined
    for (const [key, state] of this.sets) {
      if (state === 'denied') continue
      const have = new Set(key.split('\n'))
      if (!want.every((r) => have.has(r))) continue
      if (state === 'open') return 'open'
      found = state
    }
    return found
  }
}

/** True for a tool whose exact call may get an allow-once card: a shell tool or a non-OrgAI MCP tool. */
function onceTool(toolName: string): boolean {
  return SHELL_TOOLS.has(toolName) || isOnceMcpTool(toolName)
}

/** Decide what to do about one denied call. Pure: reads the ledger, never changes it. */
export function decideDeniedCall(call: DeniedCall, run: DeniedCallRun, ledger: DeniedCallLedger): DeniedCallDecision {
  if (!call.reasonType || !AUTO_DENIAL_REASON_TYPES.has(call.reasonType)) return { kind: 'skip', why: 'reason-type' }
  if (run.headless || run.trustRestricted || !run.canAsk) return { kind: 'skip', why: 'run' }
  if (typeof call.toolName !== 'string' || !call.toolName || call.toolName.startsWith(HARNESS_TOOL_PREFIX) || OWN_TOOLS.has(call.toolName)) {
    return { kind: 'skip', why: 'own-tool' }
  }
  const summary = deniedCallSummary(call.toolName, call.toolInput)
  const blocked = `Auto mode blocked the agent's call ${summary}.`
  if (run.held) {
    return { kind: 'note', why: 'held', text: `${blocked} The run is paused for you, so OrgAI did not ask; add a rule in the rules panel if the call is needed.` }
  }
  const noRule: DeniedCallDecision = { kind: 'note', why: 'no-rule', text: `${blocked} No rule could be offered for it, so OrgAI did not ask.` }
  if (run.gateDenies?.(call.toolName, call.toolInput)) return noRule
  const capped: DeniedCallDecision = {
    kind: 'note',
    why: 'cap',
    text: `${blocked} OrgAI has asked about ${DENIED_CALL_CARD_CAP} blocked calls in this run and stopped asking; add a rule in the rules panel if the call is needed.`
  }
  const open: DeniedCallDecision = { kind: 'note', why: 'open', text: `${blocked} This agent already has a permission card open; OrgAI asks about one blocked call per agent at a time.` }
  // A shell or MCP call whose sighting is missing or cut is not known exactly: no rule and no allowance.
  if (onceTool(call.toolName) && !call.fingerprint) {
    return { kind: 'note', why: 'unseen', text: `${blocked} OrgAI could not see the whole call, so it did not ask.` }
  }
  const rules = run.suggest ? deniedCallRules(call.toolName, call.toolInput, run.suggest) : []
  if (rules.length) {
    const key = ruleSetKey(rules)
    const listed = rules.join(', ')
    const state = ledger.sets.get(key)
    if (state === 'denied') return { kind: 'note', why: 'denied', text: `${blocked} You denied ${listed} earlier in this run, so OrgAI did not ask again.` }
    if (state) return { kind: 'note', why: 'asked', text: `${blocked} OrgAI already asked about ${listed} in this run.` }
    if (ledger.openByAgent.has(call.agentId)) return open
    if (ledger.raised >= DENIED_CALL_CARD_CAP) return capped
    return { kind: 'card', key, rules, summary, reason: deniedCallReason(call.agentName ?? '', summary, call.reason) }
  }
  // No standing rule can be offered: the exact call, once (a shell or MCP call only, with readable folder lists).
  if (!run.suggest || !onceTool(call.toolName) || !call.fingerprint) return noRule
  const key = call.fingerprint
  const state = ledger.calls.get(key)
  if (state === 'denied') return { kind: 'note', why: 'denied', text: `${blocked} You denied this exact call earlier in this run, so OrgAI did not ask again.` }
  if (state === 'open') return { kind: 'note', why: 'asked', text: `${blocked} OrgAI already asked about this exact call in this run.` }
  if (ledger.openByAgent.has(call.agentId)) return open
  if (ledger.raised >= DENIED_CALL_CARD_CAP) return capped
  return { kind: 'once', key, summary, reason: onceReason(call.agentName ?? '', call.reason) }
}

export type DeniedCallAnswer = { behavior: 'grant'; scope: 'run' | 'project' } | { behavior: 'deny'; message?: string }

/** The user's deny note as quoted data (one line, at most DENY_NOTE_MAX, double quotes turned single), or ''. */
export function denyNoteText(answer: { behavior: string; message?: unknown }): string {
  if (answer.behavior !== 'deny') return ''
  const note = cleanOneLine(answer.message, DENY_NOTE_MAX).replace(/"/g, "'")
  return note ? ` The user's note: "${note}"` : ''
}

/**
 * Where a grant is in force. A run grant: "this run only". A project grant: saved for this project (every offered rule
 * passes allowRuleRefusal, so RunManager's later reads keep it).
 */
export function grantScopeText(rules: readonly string[], scope: 'run' | 'project'): string {
  return `${rules.join(', ')} (${scope === 'run' ? 'this run only' : 'saved for this project'})`
}

/** The harness message for the agent that was blocked, once the user answered its rule card. */
export function deniedCallAnswerText(rules: readonly string[], summary: string, decision: DeniedCallAnswer): string {
  const listed = rules.join(', ')
  if (decision.behavior === 'grant') {
    return `Harness: auto mode blocked your call ${summary}. The user allowed ${grantScopeText(rules, decision.scope)}. Retry the blocked call now.`
  }
  return (
    `Harness: auto mode blocked your call ${summary} and the user denied ${listed}. Do not retry the call or work around the denial; ` +
    `find another route, or report the block (mark_blocked if you are the orchestrator, a message to your lead otherwise).${denyNoteText(decision)}`
  )
}

/** The harness message to the orchestrator about a report's rule card, once the user answered it. */
export function deniedCallLeadText(agentName: string, rules: readonly string[], summary: string, decision: DeniedCallAnswer): string {
  const who = shownAgent(agentName, 'A report')
  const listed = rules.join(', ')
  return decision.behavior === 'grant'
    ? `Harness: auto mode blocked the call ${summary} by ${who}; the user allowed ${grantScopeText(rules, decision.scope)}. ${who} is told at its next step; if it already reported back, the call can be retried now (by it through SendMessage, or by another agent).`
    : `Harness: auto mode blocked the call ${summary} by ${who} and the user denied ${listed}. Do not retry it or work around the denial; find another route or report the block.${denyNoteText(decision)}`
}

/** An allow-once card's answer as the adapter reads it: any allow is once. */
export type OnceAnswer = { allowed: true } | { allowed: false; message?: string }

/**
 * The harness message for the agent after an allow-once card. `kept` false: the user allowed it, but the run was paused
 * or ended before the answer arrived, so no allowance was kept.
 */
export function onceAnswerText(summary: string, answer: OnceAnswer, kept = true): string {
  if (answer.allowed) {
    return kept
      ? `Harness: auto mode blocked your call ${summary}. ${ALLOWED_ONCE_TEXT}`
      : `Harness: auto mode blocked your call ${summary}. The user allowed it once, but the run was paused before the answer arrived, so the allowance was not kept and the call stays blocked.`
  }
  return (
    `Harness: auto mode blocked your call ${summary} and the user denied it. Do not retry the call or work around the denial; ` +
    `find another route, or report the block (mark_blocked if you are the orchestrator, a message to your lead otherwise).${denyNoteText({ behavior: 'deny', message: answer.message })}`
  )
}

/** The harness message to the orchestrator about a report's allow-once card. */
export function onceLeadText(agentName: string, summary: string, answer: OnceAnswer, kept = true): string {
  const who = shownAgent(agentName, 'A report')
  if (answer.allowed && !kept) {
    return `Harness: auto mode blocked the call ${summary} by ${who}; the user allowed it once, but the run was paused before the answer arrived, so the allowance was not kept and the call stays blocked.`
  }
  return answer.allowed
    ? `Harness: auto mode blocked the call ${summary} by ${who}; the user allowed it once, for ${who} only, unchanged, within 5 minutes. ${who} is told at its next step.`
    : `Harness: auto mode blocked the call ${summary} by ${who} and the user denied it. Do not retry it or work around the denial; find another route or report the block.${denyNoteText({ behavior: 'deny', message: answer.message })}`
}

/** One allow-once answer an adapter keeps for its session (at most one per agent). */
export interface OnceAllowance {
  toolName: string
  /** onceFingerprint of the allowed call (tool, full input, real cwd). */
  fingerprint: string
  /** Epoch ms after which it never allows. */
  expiresAt: number
}

/**
 * The per-session store of allow-once answers: at most one per agent; taken (deleted) by the first identical call from
 * the same agent before it expires; cleared on stop, hold and model switch. Never shared between sessions.
 */
export class OnceAllowances {
  private readonly byAgent = new Map<string, OnceAllowance>()

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** Keep an allowance for `agentId` (replacing any it had), valid for ONCE_ALLOWANCE_MS from now. */
  grant(agentId: string, toolName: string, fingerprint: string): void {
    this.byAgent.set(agentId, { toolName, fingerprint, expiresAt: this.now() + ONCE_ALLOWANCE_MS })
  }

  /** True when `agentId` holds an allowance that has not expired (an expired one is dropped). */
  has(agentId: string): boolean {
    const a = this.byAgent.get(agentId)
    if (!a) return false
    if (this.now() > a.expiresAt) {
      this.byAgent.delete(agentId)
      return false
    }
    return true
  }

  /**
   * Consume the agent's allowance when this call is the allowed one (same tool, same fingerprint, not expired): deleted
   * before returning true. Any other call leaves it in place; an expired one is dropped.
   */
  take(agentId: string, toolName: string, fingerprint: string | null): boolean {
    if (!this.has(agentId) || !fingerprint) return false
    const a = this.byAgent.get(agentId)!
    if (a.toolName !== toolName || a.fingerprint !== fingerprint) return false
    this.byAgent.delete(agentId)
    return true
  }

  clear(): void {
    this.byAgent.clear()
  }

  get size(): number {
    return this.byAgent.size
  }
}
