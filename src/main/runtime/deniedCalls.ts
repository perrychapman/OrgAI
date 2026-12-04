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
 *   valid, not blanket, not too broad and not destructive. One exception (plainPushRule): an EXACT rule for a plain
 *   `git push [<remote> [<branch>]]` (no flags, refspecs, URLs or paths), which the card shows flagged (RunManager flags
 *   it). Never a `git push` prefix rule: it would cover --force, --mirror, --delete, any URL and --receive-pack=<cmd>.
 *   The push rule also needs PushFacts, read by the adapter in the push's folder, that keep the push plain
 *   (plainPushTarget: a configured remote with no pushurl / push refspec / mirror / receivepack, no pushInsteadOf, no
 *   ssh command, proxy, unsafe credential helper, sslVerify off, signing or push options, a plain URL form, and the
 *   current branch's own name as upstream for the forms without a branch); otherwise the quiet row says OrgAI could not
 *   confirm it. The card names what the push updates and says the repository's git hooks run on it. A granted card's
 *   push targets (ConfirmedPush) stay with the grant in the adapter's session: when the rule would allow a later call,
 *   the facts are read again and only the same target is allowed (confirmedPushStillHolds, review B1).
 *   If any rule is refused, no card (a partial set would not cover the call).
 * - No loops, no fatigue: one card per rule set per run, a denied set is never asked again, at most one open card per
 *   agent, and at most DENIED_CALL_CARD_CAP cards per run.
 * - The provider's reason text is untrusted: control characters and escape sequences stripped, one line, bounded, and
 *   shown quoted as the provider's note, never as OrgAI's own words. The agent's command is agent-controlled: it is
 *   cleaned the same way and always shown in quotes as the agent's command.
 */
import { allowRuleRefusal, allowRuleStrings, chooseSuggestions, isBlanketAllowRule, isUnsafeAllowRule, segmentRulePrefix, tooBroadRuleRefusal, type SuggestOptions } from './permissionRules'
import { posix, win32 } from 'node:path'
import { domainToASCII } from 'node:url'
import { SHELL_TOOLS, cdTarget, hasUnicodeSpace, isFreeCd, isValidRule, mcpServerOfRule, rulePrefix, shellRulesFor, splitCommand, unwrapShellCommand } from './ruleMatch'

/** Cards this harness raises for auto mode denials in one run; after that it only notes them. */
export const DENIED_CALL_CARD_CAP = 12
/** Longest provider reason shown on a card (characters, after cleaning). */
export const DENIAL_REASON_MAX = 200
/** Longest call summary on a card or row (characters, after cleaning). */
export const CALL_SUMMARY_MAX = 120
/** Longest deny note from the user passed on to the agent and its lead (characters, after cleaning). */
export const DENY_NOTE_MAX = 300
/** Longest input field a PreToolUse sighting keeps (characters); a longer one keeps no rule (sightingOf). */
export const SIGHTING_FIELD_MAX = 4096
/** The only input fields a sighting keeps: the ones the rule, gate and summary code reads. Never file contents. */
export const SIGHTING_FIELDS = ['command', 'url', 'file_path', 'notebook_path', 'path', 'pattern', 'query'] as const

/**
 * Reason types that get a card. 'classifier' only. 'asyncAgent' (a background report's ask auto-denied because it has
 * no prompt surface) is left out on purpose: the SDK reports it in place of the ask's own reason, so the ask may have
 * come from a safety check or a working-directory check that wants a per-call answer (classifier_approvable false);
 * a standing rule granted from a harness card would turn that per-call check into a blanket allow for later calls.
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
  /**
   * The run is held for the user (interrupt, window-share cap, usage limit): no card is raised and no turn started; the
   * quiet row says so.
   */
  held?: boolean
  /**
   * The repository facts for the call's plain pushes, read by the adapter in plainPushDir's folder (pushFacts.ts).
   * Missing or null (not read, not a repository, git missing, timeout): no push rule is offered, only the quiet row.
   */
  pushFacts?: PushFacts | null
}

export type DeniedCallDecision =
  /** Not a denial OrgAI answers (another reason type, a run that cannot ask, its own tools): nothing is written. */
  | { kind: 'skip'; why: 'reason-type' | 'run' | 'own-tool' }
  /** A classifier denial with no card: one quiet harness row on the agent says why. */
  | { kind: 'note'; why: 'no-rule' | 'push-unconfirmed' | 'cap' | 'denied' | 'asked' | 'open' | 'held'; text: string }
  /** Raise a card with these rules and this reason line. */
  | { kind: 'card'; key: string; rules: string[]; reason: string; summary: string; confirmed: ConfirmedPush[] }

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
 * longer than SIGHTING_FIELD_MAX is cut and `oversize` set: the adapter then offers no rule (a cut command or path is
 * not the call), only the quiet row.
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

/** A git remote name: letters, digits, `_` and inner `-` only (no path, URL, `+`, `:`, `=`, `.` or leading `-`). */
const PUSH_REMOTE = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/
/** A branch name: like a remote, plus inner `/` and `.` (never leading, doubled or after a `/`), no trailing `/` or `.`. */
const PUSH_BRANCH = /^[A-Za-z0-9_](?:[A-Za-z0-9_-]|[/.](?=[A-Za-z0-9_]))*$/

/**
 * The exact push command of a plain push segment (`git push`, `git push origin`, `git push origin feature/x`), else
 * null. The segment must be printable ASCII with no leading or trailing space (review M1: JavaScript's trim() drops
 * U+00A0 and other Unicode spaces a shell keeps in a word, so `git push origin<U+00A0>` is refused, not trimmed).
 * Words are split on single spaces only: any other whitespace, a flag (`-f`, `--force`, `--mirror`, `--delete`,
 * `--receive-pack=<cmd>`, `--exec=<cmd>`), a refspec (`a:b`, `:b`, `+b`), a URL or path remote, quoting, escapes or a
 * third word refuses it. The rule offered is the exact command (ruleMatch.ts matches exact rules by body === segment),
 * so it never covers the same push with a flag added or to another remote.
 */
export function plainPushCommand(segment: string): string | null {
  if (typeof segment !== 'string' || !/^[\x20-\x7e]+$/.test(segment)) return null
  const s = segment.replace(/^ +| +$/g, '')
  if (s !== segment) return null
  const words = s.split(' ')
  if (words.some((w) => !w) || words[0] !== 'git' || words[1] !== 'push' || words.length > 4) return null
  const [, , remote, branch] = words
  if (remote !== undefined && !PUSH_REMOTE.test(remote)) return null
  if (branch !== undefined && !PUSH_BRANCH.test(branch)) return null
  return s
}

/**
 * What the adapter read, read-only, from the repository a plain push runs in (pushFacts.ts gathers it; review M2): a
 * plain push is only as narrow as the repository's git config (a remote's pushurl, push refspecs, mirror or
 * receivepack, a pushInsteadOf, push.default matching all change what `git push origin` does).
 */
export interface PushFacts {
  /** The directory the facts were read in: plainPushDir's answer for the call. */
  dir: string
  /**
   * The real path of `dir` (pushFacts.ts reads it with the facts; review B1): a confirmed push target is kept and
   * compared by it. Missing (stub facts): `dir` stands in.
   */
  realDir?: string
  /** The effective config entries git printed (normal scopes, includes followed), keys as git prints them. */
  config: ReadonlyArray<readonly [string, string]>
  /** The checked-out branch (short name), or null when HEAD is detached. */
  branch: string | null
}

/**
 * Where a confirmed plain push goes: the remote name, its URL as host and path only (pushUrlDisplay, shown) and as
 * configured (rawUrl, never shown; compared when a granted rule is used again, review B1), the branch it updates on
 * the remote (dest) and, for `git push` / `git push <remote>` (whose source is the checked-out branch), that branch.
 */
export interface PushTarget {
  remote: string
  url: string
  rawUrl: string
  dest: string
  /** The checked-out branch the push depends on; null for `git push <remote> <branch>`, which names its own. */
  branch: string | null
}

/**
 * A push target the user confirmed on a granted card (review B1): the exact rule, the real path of the folder its
 * facts were read in, and the target. The adapter keeps it with the grant for the session and, when the rule would
 * allow a call later, reads the facts again and allows only the same target (confirmedPushStillHolds).
 */
export interface ConfirmedPush {
  rule: string
  dir: string
  target: PushTarget
}

/** Longest push URL shown on a card (characters, after cleaning): the host in full, the path cut to fit. */
export const PUSH_URL_MAX = 160
/** Longest host a push card shows (characters, after domainToASCII); a longer host gets no card (review B4). */
export const PUSH_HOST_MAX = 100

/** push.default values that push the current branch at most; `matching` (every same-named branch) and unknown refuse. */
const ONE_BRANCH_PUSH_DEFAULTS: ReadonlySet<string> = new Set(['simple', 'current', 'upstream', 'tracking', 'nothing'])
/** The only URL schemes a plain push may use (review B2); anything else (`foo://`, `git+ssh://`, `ext::`) is not plain. */
const PLAIN_PUSH_SCHEMES: ReadonlySet<string> = new Set(['https:', 'http:', 'ssh:', 'git:', 'file:'])

/** A host as shown: domainToASCII's answer when it is printable ASCII and at most PUSH_HOST_MAX long, else null. */
function shownHost(host: string): string | null {
  if (!host) return null
  let ascii: string
  try {
    ascii = domainToASCII(host)
  } catch {
    return null
  }
  if (!ascii || !/^[\x21-\x7e]+$/.test(ascii) || ascii.length > PUSH_HOST_MAX || /["'\\]/.test(ascii)) return null
  return ascii
}

/** The host in full, then the path cleaned and cut to what PUSH_URL_MAX leaves. */
function hostAndPath(host: string, path: string): string {
  const room = Math.max(1, PUSH_URL_MAX - host.length)
  return `${host}${cleanOneLine(path, room).replace(/"/g, "'")}`
}

/**
 * A remote URL as host and path only, cleaned and bounded: no userinfo (credentials), port, query or fragment. The host
 * is shown in full (punycode for an international name) and only the path is cut (review B4); a host that is not ASCII
 * after domainToASCII, or longer than PUSH_HOST_MAX, gives null. Only https, http, ssh, git and file URLs, scp-like
 * `[user@]host:path` and plain local paths are read (review B2); anything else gives null. A local path shows as itself.
 * Null means the push is not confirmed.
 */
export function pushUrlDisplay(url: string): string | null {
  const raw = url.trim()
  if (!raw || raw.includes('::')) return null
  let shown: string
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(raw)) {
    let u: URL
    try {
      u = new URL(raw)
    } catch {
      return null
    }
    if (!PLAIN_PUSH_SCHEMES.has(u.protocol.toLowerCase())) return null
    if (u.protocol.toLowerCase() === 'file:' && !u.hostname) {
      shown = cleanOneLine(u.pathname, PUSH_URL_MAX).replace(/"/g, "'")
    } else {
      // Non-special schemes (ssh, git) keep a non-ASCII host percent-encoded: decoded first, so domainToASCII judges it.
      let host = u.hostname
      try {
        host = decodeURIComponent(host)
      } catch {
        return null
      }
      const h = shownHost(host)
      if (!h) return null
      shown = hostAndPath(h, u.pathname)
    }
  } else if (/^[A-Za-z]:/.test(raw) || raw.startsWith('/') || raw.startsWith('.') || raw.startsWith('\\')) {
    // A local path (a drive letter, absolute, relative or UNC): git reads `C:x` as a path, never as host `C`.
    shown = cleanOneLine(raw, PUSH_URL_MAX).replace(/"/g, "'")
  } else {
    // scp-like `[user@]host:path` (git reads it so when no slash comes before the first colon).
    const m = /^(?:[^@/:]*@)?([^/:@]+):(.*)$/.exec(raw)
    if (m) {
      const h = shownHost(m[1])
      if (!h) return null
      shown = hostAndPath(h, `/${m[2].replace(/^\/+/, '')}`)
    } else if (!raw.includes('@') && !raw.includes(':')) shown = cleanOneLine(raw, PUSH_URL_MAX).replace(/"/g, "'")
    else return null
  }
  return shown || null
}

/** A git boolean that reads false (`false`, `no`, `off`, `0`); a key with no value reads true. */
function gitFalse(v: string): boolean {
  return ['false', 'no', 'off', '0'].includes(v.trim().toLowerCase())
}

/** A credential helper that runs a shell command (`!...`) or names a program by path (review B2). */
function unsafeCredentialHelper(v: string): boolean {
  const s = v.trim()
  return s.startsWith('!') || /[\\/]/.test(s) || /^[A-Za-z]:/.test(s) || s.startsWith('~') || s.startsWith('.')
}

/**
 * A config entry that makes any push run a configured program, go through a proxy, skip TLS checks, sign, carry push
 * options or push more than asked (reviews B2, B3), whatever the remote: then no push is plain.
 */
function pushRefusingEntry(key: string, value: string): boolean {
  const k = key.toLowerCase()
  if (k === 'core.sshcommand' || k === 'core.gitproxy') return true
  if (/^credential\.(?:.*\.)?helper$/.test(k) && unsafeCredentialHelper(value)) return true
  if (/^http\.(?:.*\.)?proxy$/.test(k) || /^remote\..*\.proxy$/.test(k)) return true
  if (/^http\.(?:.*\.)?sslverify$/.test(k) && gitFalse(value)) return true
  if (/^gpg\.(?:.*\.)?program$/.test(k) || k === 'gpg.ssh.defaultkeycommand') return true
  if (k === 'push.gpgsign' && !gitFalse(value)) return true
  if (k === 'push.pushoption' || k === 'push.followtags') return true
  return false
}

/**
 * Where a plain push (plainPushCommand's answer) goes when the repository's config keeps it plain, else null (no card).
 * Null when: no facts; any `url.*.pushInsteadOf`, or a `url.*.insteadOf` that rewrites the remote's URL; push
 * submodule recursion; an entry pushRefusingEntry refuses (core.sshCommand, core.gitProxy, a credential helper that is
 * a shell command or a path, any proxy, sslVerify off, a gpg program, push.gpgSign not false, push.pushOption,
 * push.followTags); the remote word is not a configured remote (exactly one `remote.<name>.url`); that remote has a
 * mirror, push, pushurl, receivepack or vcs setting or a URL pushUrlDisplay does not read (another scheme, a helper);
 * for `git push` or `git push <remote>` (no branch word) a detached HEAD, push.default `matching` (or unknown), or an
 * upstream that is not a configured remote plus `refs/heads/<the checked-out branch>` (review B3: the destination is the
 * current branch's own name; and, for a bare `git push`, a pushRemote / pushDefault setting); for
 * `git push <remote> <branch>` push.default `upstream` / `tracking` with a `branch.<branch>.merge` other than
 * `refs/heads/<branch>`.
 */
export function plainPushTarget(push: string, facts: PushFacts | null | undefined): PushTarget | null {
  if (!facts || plainPushCommand(push) !== push) return null
  const [, , remoteWord, branchWord] = push.split(' ')
  const entries = facts.config
  const all = (key: string): string[] => entries.filter(([k]) => k === key).map(([, v]) => v)
  const last = (key: string): string | undefined => all(key).at(-1)
  const has = (key: string): boolean => entries.some(([k]) => k === key)
  if (entries.some(([k]) => /^url\..*\.pushinsteadof$/i.test(k))) return null
  if (entries.some(([k, v]) => pushRefusingEntry(k, v))) return null
  // Submodule recursion (on-demand / only) pushes other repositories too. A key with no value reads as true.
  const recurse = last('push.recursesubmodules')
  if (recurse !== undefined && !['check', 'no', 'false', 'off', '0'].includes(recurse.toLowerCase())) return null
  const subRecurse = last('submodule.recurse')
  if (subRecurse !== undefined && !gitFalse(subRecurse)) return null
  const configured = (name: string): boolean => PUSH_REMOTE.test(name) && all(`remote.${name}.url`).length === 1
  const mode = (last('push.default') ?? 'simple').toLowerCase()
  let name = remoteWord
  let dest: string
  let branch: string | null = null
  if (branchWord === undefined) {
    // Pushes the current branch to its upstream (or a same-named branch): it must read as plain, and the upstream must
    // be the branch's own name, so the destination is the branch the card names.
    const b = facts.branch
    if (!b || !PUSH_BRANCH.test(b)) return null
    if (!ONE_BRANCH_PUSH_DEFAULTS.has(mode)) return null
    const upstreamRemote = all(`branch.${b}.remote`)
    const merge = all(`branch.${b}.merge`)
    if (upstreamRemote.length !== 1 || !configured(upstreamRemote[0]) || merge.length !== 1) return null
    if (merge[0] !== `refs/heads/${b}`) return null
    if (name === undefined) {
      if (has(`branch.${b}.pushremote`) || has('remote.pushdefault')) return null
      name = upstreamRemote[0]
    }
    dest = b
    branch = b
  } else {
    // push.default upstream / tracking sends a named branch to its upstream: refused unless that is its own name.
    if ((mode === 'upstream' || mode === 'tracking') && all(`branch.${branchWord}.merge`).some((m) => m !== `refs/heads/${branchWord}`)) return null
    dest = branchWord
  }
  if (name === undefined || !configured(name)) return null
  for (const v of ['mirror', 'push', 'pushurl', 'receivepack', 'vcs']) if (has(`remote.${name}.${v}`)) return null
  const url = all(`remote.${name}.url`)[0]
  for (const [k, v] of entries) if (/^url\..*\.insteadof$/i.test(k) && v && url.startsWith(v)) return null
  const shown = pushUrlDisplay(url)
  return shown ? { remote: name, url: shown, rawUrl: url, dest, branch } : null
}

/**
 * True when facts read again for a granted plain push still give the target the user confirmed (review B1): read in
 * the same folder (real path), the same remote, configured URL, destination and (for the forms without a branch word)
 * checked-out branch, and still plain. No facts (unreadable) is false.
 */
export function confirmedPushStillHolds(confirmed: ConfirmedPush, push: string, facts: PushFacts | null | undefined): boolean {
  if (!facts) return false
  if ((facts.realDir ?? facts.dir) !== confirmed.dir) return false
  const t = plainPushTarget(push, facts)
  const c = confirmed.target
  return !!t && t.remote === c.remote && t.rawUrl === c.rawUrl && t.url === c.url && t.dest === c.dest && t.branch === c.branch
}

/** The quiet row when a granted push rule was not applied because its target changed (review B1). */
export function pushTargetChangedText(rule: string, summary: string): string {
  return `OrgAI did not apply ${rule} to the agent's call ${summary}: the push target changed since it was approved (or could not be read again), so the call went to the normal permission flow.`
}

/** First words that can change the directory, environment or git setup a later push in the same command runs with. */
const PUSH_CONTEXT_WORDS: ReadonlySet<string> = new Set([
  'cd', 'chdir', 'pushd', 'popd', 'set-location', 'sl', 'push-location', 'pop-location', 'export', 'set', 'setx', 'unset',
  'source', '.', 'alias', 'eval', 'exec', 'env', 'declare', 'typeset', 'local', 'readonly', 'shopt', 'builtin', 'command',
  'set-item', 'si', 'new-item', 'ni', 'set-variable', 'sv', 'new-variable', 'nv', 'remove-item', 'ri'
])
/** git verbs that leave the remote, upstream, branch and config of a later push alone. */
const PUSH_SAFE_GIT_VERBS: ReadonlySet<string> = new Set(['add', 'commit', 'status', 'diff', 'log', 'show', 'fetch', 'merge', 'rebase', 'tag', 'stash', 'rm', 'mv', 'restore', 'rev-parse'])

/** True when a segment before a push may change where or how it pushes (directory, environment, git config, branch). */
function changesPushContext(segment: string): boolean {
  const words = segment.trim().split(/\s+/)
  const raw = words[0] ?? ''
  // An assignment (`GIT_DIR=/x`, `$env:GIT_DIR = 'x'`) before the program's base name is taken.
  if (!raw || raw.includes('=') || raw.startsWith('$')) return true
  const first = raw.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase()
  if (!first || PUSH_CONTEXT_WORDS.has(first)) return true
  if (first === 'git') return !PUSH_SAFE_GIT_VERBS.has(words[1] ?? '')
  return false
}

/** Each plain push segment of a shell command with the directory it runs in (null when that cannot be told). */
function pushSegments(toolName: string, command: string, opts: SuggestOptions): { push: string; dir: string | null }[] {
  const platform = opts.platform ?? process.platform
  const p = platform === 'win32' ? win32 : posix
  const shell = opts.shell ?? (toolName === 'PowerShell' ? 'powershell' : 'bash')
  const start = opts.effectiveCwd ?? opts.cwd
  let cur: string | null = start && p.isAbsolute(start) ? p.resolve(start) : null
  const out: { push: string; dir: string | null }[] = []
  for (const segment of splitCommand(unwrapShellCommand(command))) {
    const push = plainPushCommand(segment)
    if (push) {
      out.push({ push, dir: cur })
      continue
    }
    if (cur === null) continue
    const target = cdTarget(segment, platform)
    if (target !== null && isFreeCd(segment, { ...opts, shell })) {
      let t = target
      const msys = platform === 'win32' && shell !== 'powershell' ? /^\/([a-zA-Z])(?:\/(.*))?$/.exec(t) : null
      if (msys) t = `${msys[1].toUpperCase()}:\\${(msys[2] ?? '').replace(/\//g, '\\')}`
      cur = p.resolve(cur, t)
      continue
    }
    if (changesPushContext(segment)) cur = null
  }
  return out
}

/**
 * Each plain push segment of a shell call with the folder it runs in (null when that cannot be told), for the adapter's
 * check of a granted push rule (review B1). Pure string work: [] for any other tool, a command with no plain push, or
 * one with non-ASCII whitespace (no rule ever matches it).
 */
export function plainPushSegments(toolName: string, input: unknown, opts: SuggestOptions): { push: string; dir: string | null }[] {
  if (!SHELL_TOOLS.has(toolName)) return []
  const command = input && typeof input === 'object' ? (input as { command?: unknown }).command : undefined
  if (typeof command !== 'string' || !command.trim() || hasUnicodeSpace(command)) return []
  return pushSegments(toolName, command, opts)
}

/**
 * The directory every plain push of this shell call runs in, for the adapter to read PushFacts there: undefined when the
 * call has no plain push segment (no facts needed), null when it cannot be told (pushes in different folders, a
 * directory, environment or git setup change before a push, no absolute cwd), else the folder.
 */
export function plainPushDir(toolName: string, input: unknown, opts: SuggestOptions | null): string | null | undefined {
  if (!SHELL_TOOLS.has(toolName)) return undefined
  const command = input && typeof input === 'object' ? (input as { command?: unknown }).command : undefined
  if (typeof command !== 'string' || !command.trim()) return undefined
  // Never offered at all (deniedCallOffer, review M1): nothing to read.
  if (hasUnicodeSpace(command)) return undefined
  if (!opts) return null
  const pushes = pushSegments(toolName, command, opts)
  if (!pushes.length) return undefined
  const dir = pushes[0].dir
  return dir !== null && pushes.every((x) => x.dir === dir) ? dir : null
}

/** True for `Bash(<plain push>)` / `PowerShell(<plain push>)`: the one flagged rule an auto mode card may offer. */
export function isPlainPushRule(rule: string): boolean {
  const m = /^(?:Bash|PowerShell)\((.*)\)$/.exec(rule.trim())
  return !!m && m[1] === m[1].trim() && plainPushCommand(m[1]) === m[1]
}

/** True when a rule may be offered on an auto mode card. */
function offerable(rule: string): boolean {
  if (!isValidRule(rule) || isBlanketAllowRule(rule) || tooBroadRuleRefusal(rule) !== null) return false
  // Never the harness's own server, wholesale or by tool.
  if (/^mcp__orgai(?:__|$)/i.test(rule.trim()) || mcpServerOfRule(rule) === 'orgai') return false
  return !isUnsafeAllowRule(rule) || isPlainPushRule(rule)
}

/** What can be offered for a call: the rules (all or nothing), where its plain pushes go, and whether a push was refused. */
interface DeniedCallOffer {
  /** The candidate rules (all offerable); withheld by decideDeniedCall when unconfirmedPush. */
  rules: string[]
  targets: PushTarget[]
  /** Each confirmed push with its exact rule and the real folder its facts were read in (review B1). */
  confirmed: ConfirmedPush[]
  /** Every segment had a candidate rule but a plain push could not be confirmed against the repository (PushFacts). */
  unconfirmedPush: boolean
}

const NO_OFFER: DeniedCallOffer = { rules: [], targets: [], confirmed: [], unconfirmedPush: false }

/**
 * Shell rules for the command: the usual per-segment prefixes (shellRuleContents through chooseSuggestions), else the
 * same with an exact rule for each plain push segment (plainPushCommand) whose repository config keeps it plain
 * (plainPushTarget on facts read in that push's folder). All or nothing, and the set must cover the command under the
 * matcher (shellRulesFor), so a granted set always lets this exact call through the hook.
 */
function shellCandidates(toolName: string, command: string, opts: SuggestOptions, facts: PushFacts | null | undefined): DeniedCallOffer {
  const shellOpts = { ...opts, shell: opts.shell ?? (toolName === 'PowerShell' ? ('powershell' as const) : ('bash' as const)) }
  const derived = allowRuleStrings(chooseSuggestions(toolName, { command }, undefined, false, opts))
  if (derived.length) return shellRulesFor(command, derived, shellOpts) ? { ...NO_OFFER, rules: derived } : NO_OFFER
  const out: string[] = []
  for (const segment of splitCommand(unwrapShellCommand(command))) {
    if (!segment) return NO_OFFER
    if (isFreeCd(segment, shellOpts)) continue
    const prefix = segmentRulePrefix(toolName, segment)
    const push = prefix ? null : plainPushCommand(segment)
    if (!prefix && !push) return NO_OFFER
    const rule = prefix ? `${toolName}(${prefix}:*)` : `${toolName}(${push})`
    if (!out.includes(rule)) out.push(rule)
  }
  if (!out.length || !shellRulesFor(command, out, shellOpts)) return NO_OFFER
  const targets: PushTarget[] = []
  const confirmed: ConfirmedPush[] = []
  let unconfirmedPush = false
  for (const { push, dir } of pushSegments(toolName, command, opts)) {
    const rule = `${toolName}(${push})`
    if (!out.includes(rule)) continue
    const target = dir !== null && facts && facts.dir === dir ? plainPushTarget(push, facts) : null
    if (!target || !facts) {
      unconfirmedPush = true
      continue
    }
    if (!targets.some((t) => t.remote === target.remote && t.url === target.url && t.dest === target.dest)) targets.push(target)
    if (!confirmed.some((c) => c.rule === rule)) confirmed.push({ rule, dir: facts.realDir ?? facts.dir, target })
  }
  return { rules: out, targets, confirmed, unconfirmedPush }
}

/** The offer for the call (deniedCallRules' answer plus push targets and whether a push was unconfirmed). */
function deniedCallOffer(toolName: string, input: unknown, opts: SuggestOptions, pushFacts?: PushFacts | null): DeniedCallOffer {
  let offer: DeniedCallOffer
  if (SHELL_TOOLS.has(toolName)) {
    const command = input && typeof input === 'object' ? (input as { command?: unknown }).command : undefined
    if (typeof command !== 'string' || !command.trim()) return NO_OFFER
    // Non-ASCII whitespace (review M1): no shell rule ever matches it (ruleMatch.ts), so nothing is offered.
    if (hasUnicodeSpace(command)) return NO_OFFER
    offer = shellCandidates(toolName, command, opts, pushFacts)
  } else {
    offer = { ...NO_OFFER, rules: allowRuleStrings(chooseSuggestions(toolName, input, undefined, false, opts)) }
  }
  const rules = [...new Set(offer.rules.map((r) => r.trim()))]
  if (!rules.length || !rules.every(offerable)) return NO_OFFER
  // An unconfirmed push keeps its candidate rules so decideDeniedCall can check the ledger first (review B6); they are
  // never offered.
  return { ...offer, rules }
}

/**
 * The narrowest offerable rules for the call, or [] when none can be offered. A plain push rule needs `pushFacts` read
 * in the push's folder (plainPushDir) that keep it plain (plainPushTarget); without them no push rule is offered.
 */
export function deniedCallRules(toolName: string, input: unknown, opts: SuggestOptions, pushFacts?: PushFacts | null): string[] {
  const offer = deniedCallOffer(toolName, input, opts, pushFacts)
  return offer.unconfirmedPush ? [] : offer.rules
}

/**
 * The card's reason line: OrgAI's words, the agent's command quoted and labelled as the agent's, what a plain push
 * updates (destination branch, remote name and URL host and path from the repository's config, quoted) and that the
 * repository's own git hooks run on it (review B5), then the provider's note quoted as data. `summary` is
 * deniedCallSummary's (its agent text is already quoted).
 */
export function deniedCallReason(agentName: string, summary: string, providerReason?: string, pushTargets: readonly PushTarget[] = []): string {
  const who = cleanOneLine(agentName, 60).replace(/"/g, "'") || 'An agent'
  const note = cleanOneLine(providerReason, DENIAL_REASON_MAX).replace(/"/g, "'")
  const q = (s: string, max: number): string => cleanOneLine(s, max).replace(/"/g, "'")
  const where = pushTargets.length
    ? ` The push ${pushTargets.map((t) => `updates "${q(t.dest, 120)}" on remote "${q(t.remote, 60)}" at "${q(t.url, PUSH_URL_MAX)}"`).join(' and ')} (read from the repository's git config); the repository's own git hooks run on a push.`
    : ''
  return `Auto mode blocked this call. ${who} asked to run ${summary} (the agent's command, quoted as written).${where}${note ? ` Auto mode's note (provider text, not OrgAI's): "${note}"` : ''}`
}

/** Per-run state: which rule sets were asked, denied or are open, and how many cards were raised. */
export class DeniedCallLedger {
  /** Rule set key (ruleSetKey) -> 'open' | 'granted' | 'denied'. */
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
  const offer = run.suggest && !run.gateDenies?.(call.toolName, call.toolInput) ? deniedCallOffer(call.toolName, call.toolInput, run.suggest, run.pushFacts) : NO_OFFER
  const { rules } = offer
  if (!rules.length) return { kind: 'note', why: 'no-rule', text: `${blocked} No rule could be offered for it, so OrgAI did not ask.` }
  // The ledger is read before a push's facts matter (review B6): a set already asked, denied or capped needs no facts,
  // so an adapter that decides once without facts first (deniedCallNeedsFacts) never runs git for it.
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
  if (offer.unconfirmedPush) {
    return { kind: 'note', why: 'push-unconfirmed', text: `${blocked} OrgAI could not confirm this is a plain push to a configured remote (from the repository's git config), so it did not ask.` }
  }
  return { kind: 'card', key, rules, summary, reason: deniedCallReason(call.agentName ?? '', summary, call.reason, offer.targets), confirmed: offer.confirmed }
}

/**
 * True when the decision without facts is the "could not confirm" row: only then can reading the push's facts change
 * the answer (review B6). Every other outcome (a skip, a held run, no rule, a set already asked or denied, an open
 * card, the cap, a card with no push) is final without them.
 */
export function deniedCallNeedsFacts(decision: DeniedCallDecision): boolean {
  return decision.kind === 'note' && decision.why === 'push-unconfirmed'
}

export type DeniedCallAnswer = { behavior: 'grant'; scope: 'run' | 'project' } | { behavior: 'deny'; message?: string }

/** The user's deny note as quoted data (one line, at most DENY_NOTE_MAX, double quotes turned single), or ''. */
export function denyNoteText(answer: DeniedCallAnswer): string {
  if (answer.behavior !== 'deny') return ''
  const note = cleanOneLine(answer.message, DENY_NOTE_MAX).replace(/"/g, "'")
  return note ? ` The user's note: "${note}"` : ''
}

/**
 * Where a grant is in force, truthfully. A run grant: "this run only". A project grant: RunManager writes the rules to
 * the settings file, but a rule allowRuleRefusal refuses (a plain push rule: isUnsafeAllowRule classes `git push` as
 * destructive) is dropped on every later read (listRules / readableRule), so it is in force for this run only.
 */
export function grantScopeText(rules: readonly string[], scope: 'run' | 'project'): string {
  const listed = rules.join(', ')
  if (scope === 'run') return `${listed} (this run only)`
  const kept = rules.filter((r) => allowRuleRefusal(r) === null)
  const runOnly = rules.filter((r) => allowRuleRefusal(r) !== null)
  const runOnlyText = `${runOnly.join(', ')}, granted for this run (OrgAI does not keep push rules for a project)`
  if (!runOnly.length) return `${listed} (saved for this project)`
  if (!kept.length) return runOnlyText
  return `${kept.join(', ')} (saved for this project) and ${runOnlyText}`
}

/** The harness message for the agent that was blocked, once the user answered its card. */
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

/** The harness message to the orchestrator about a report's card, once the user answered it. */
export function deniedCallLeadText(agentName: string, rules: readonly string[], summary: string, decision: DeniedCallAnswer): string {
  const who = cleanOneLine(agentName, 60).replace(/"/g, "'") || 'A report'
  const listed = rules.join(', ')
  return decision.behavior === 'grant'
    ? `Harness: auto mode blocked the call ${summary} by ${who}; the user allowed ${grantScopeText(rules, decision.scope)}. ${who} is told at its next step; if it already reported back, the call can be retried now (by it through SendMessage, or by another agent).`
    : `Harness: auto mode blocked the call ${summary} by ${who} and the user denied ${listed}. Do not retry it or work around the denial; find another route or report the block.${denyNoteText(decision)}`
}
