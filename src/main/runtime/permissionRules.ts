import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { IgnoredPermissionRule, PermissionDecision, PermissionRuleSpec, PermissionSuggestion } from '@shared/types'
import { isWholeToolRule } from '@shared/types'
import { hiddenCharIn, hiddenCharProblem } from '../capabilities/sanitize'
import { posix, win32 } from 'node:path'
import { homedir } from 'node:os'
import { cdTarget, isFreeCd, isFreeCdTarget, mcpServerOfRule, rulePrefix, shellRulesFor, splitCommand, unwrapShellCommand, type MatchOptions } from './ruleMatch'
import { referenceTouchOf } from './referenceDirectories'
import type { RuntimeContext } from './types'
import { lockedForProcess } from '../store/shared/storeSync'

/**
 * Saved "always allow in this project" rules. They live where Claude Code keeps per-user project
 * permissions, `<project>/.claude/settings.local.json`, under `permissions.allow`, so the CLI
 * honours them too. Every other key in the file is preserved.
 */

type LocalSettings = Record<string, unknown> & { permissions?: Record<string, unknown> & { allow?: unknown } }

export function settingsLocalPath(projectPath: string): string {
  return join(projectPath, '.claude', 'settings.local.json')
}

/**
 * Where saved rules are read and written: a project folder (its .claude/settings.local.json, code projects) or
 * `{ file }`, an explicit rules file of the same JSON shape (engagements: store/projectData.ts appRulesFile; build it
 * with projectRulesFile). Every function below takes either.
 */
export type RulesTarget = string | { file: string }

function rulesFileOf(target: RulesTarget): string {
  return typeof target === 'string' ? settingsLocalPath(target) : target.file
}

/** The parsed file, {} when it does not exist. Throws when it exists but is not a JSON object. */
export function readLocalSettings(target: RulesTarget): LocalSettings {
  const file = rulesFileOf(target)
  if (!existsSync(file)) return {}
  const text = readFileSync(file, 'utf8').replace(/^﻿/, '')
  if (!text.trim()) return {}
  const parsed = JSON.parse(text) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${file} is not a JSON object`)
  return parsed as LocalSettings
}

function writeLocalSettings(target: RulesTarget, settings: LocalSettings): void {
  const file = rulesFileOf(target)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(settings, null, 2) + '\n', 'utf8')
}

function allowOf(settings: LocalSettings): string[] {
  const allow = settings.permissions?.allow
  return Array.isArray(allow) ? allow.filter((r): r is string => typeof r === 'string') : []
}

/** Rules trimmed, empty ones dropped, duplicates removed (first kept): a bloated file (issue #14) behaves. */
function uniqueRules(rules: readonly string[]): string[] {
  return [...new Set(rules.map((r) => r.trim()).filter(Boolean))]
}

/**
 * A rule OrgAI will read from a rules file. The file may have come with a repository, so a rule is held to what OrgAI
 * itself would save (allowRuleRefusal: `Bash`, `Bash(rm:*)`, `Bash(python:*)`, `Bash(curl:*)`) and may not hold a hidden
 * character. A refused rule stays in the file and is simply never used.
 */
export function readableRule(rule: string): boolean {
  return !hiddenCharProblem('Permission rule', rule) && allowRuleRefusal(rule) === null
}

/**
 * Saved allow rules, trimmed and deduplicated, without any rule readableRule refuses (every project, every state). An
 * unreadable file yields no rules rather than failing the caller.
 */
export function listRules(target: RulesTarget): string[] {
  try {
    return uniqueRules(allowOf(readLocalSettings(target))).filter(readableRule)
  } catch {
    return []
  }
}

/** At most this many ignored rules are listed, and a longer rule text is cut (and marked `cut`). */
export const IGNORED_RULES_MAX = 200
export const IGNORED_RULE_MAX_CHARS = 1000
export const HIDDEN_CHAR_RULE_REASON = 'This rule contains a hidden or control character, so OrgAI ignores it.'

/**
 * Saved rules in the file that listRules drops, with OrgAI's own sentence for why (never text from the file; a refusal
 * that quotes the rule has the quote replaced). Same trim/dedupe as listRules, at most IGNORED_RULES_MAX, rule text
 * cut at IGNORED_RULE_MAX_CHARS (`cut: true`; a cut rule cannot be removed through permissions:remove). An unreadable
 * file yields [].
 */
export function listIgnoredRules(target: RulesTarget): IgnoredPermissionRule[] {
  try {
    const out: IgnoredPermissionRule[] = []
    for (const rule of uniqueRules(allowOf(readLocalSettings(target)))) {
      const hidden = hiddenCharProblem('Permission rule', rule) !== null
      const refusal = hidden ? null : allowRuleRefusal(rule)
      if (!hidden && refusal === null) continue
      if (out.length >= IGNORED_RULES_MAX) break
      const reason = hidden ? HIDDEN_CHAR_RULE_REASON : `${refusal!.split(`"${rule}"`).join('This rule')}`
      const item: IgnoredPermissionRule = { rule, reason }
      if (rule.length > IGNORED_RULE_MAX_CHARS) {
        item.rule = rule.slice(0, IGNORED_RULE_MAX_CHARS)
        item.cut = true
      }
      if (hidden) item.hiddenChar = true
      out.push(item)
    }
    return out
  } catch {
    return []
  }
}

/**
 * Merge rules into permissions.allow, creating the file if needed. Duplicates are removed on read and write (the
 * file is rewritten when it held any, even with nothing new). `added` lists only rules that were not there before.
 * Synchronous read-modify-write: no other write in this process can interleave.
 */
export function addRulesReport(target: RulesTarget, rules: string[]): { rules: string[]; added: string[] } {
  // One change of files that several orgai sessions may share: under the data folder's write lock (storeSync.ts).
  return lockedForProcess(() => addRulesReportUnlocked(target, rules))
}

function addRulesReportUnlocked(target: RulesTarget, rules: string[]): { rules: string[]; added: string[] } {
  const settings = readLocalSettings(target)
  const raw = allowOf(settings)
  const current = uniqueRules(raw)
  // Never write a rule with a hidden character (card suggestions, install-card edits and permissions:add alike).
  const clean = rules.filter((r) => {
    const problem = typeof r === 'string' ? hiddenCharProblem('Permission rule', r.trim()) : null
    if (problem) console.warn(`Skipped a permission rule: ${problem}`)
    return !problem
  })
  const added = uniqueRules(clean).filter((r) => !current.includes(r))
  const next = [...current, ...added]
  if (added.length || raw.length !== current.length || raw.some((r, i) => r !== current[i])) {
    settings.permissions = { ...(settings.permissions ?? {}), allow: next }
    writeLocalSettings(target, settings)
  }
  return { rules: next.filter(readableRule), added }
}

/** Merge rules into permissions.allow (addRulesReport). Returns the full list. */
export function addRules(target: RulesTarget, rules: string[]): string[] {
  return addRulesReport(target, rules).rules
}

/** Drop one rule from permissions.allow. Returns the remaining rules. */
export function removeRule(target: RulesTarget, rule: string): string[] {
  // One change of files that several orgai sessions may share: under the data folder's write lock (storeSync.ts).
  return lockedForProcess(() => removeRuleUnlocked(target, rule))
}

function removeRuleUnlocked(target: RulesTarget, rule: string): string[] {
  const settings = readLocalSettings(target)
  const raw = allowOf(settings)
  const wanted = rule.trim()
  if (!raw.some((r) => r.trim() === wanted)) return uniqueRules(raw).filter(readableRule)
  // Every copy goes (a bloated file may hold the rule many times, with stray whitespace).
  const next = uniqueRules(raw.filter((r) => r.trim() !== wanted))
  settings.permissions = { ...(settings.permissions ?? {}), allow: next }
  writeLocalSettings(target, settings)
  return next.filter(readableRule)
}

/** Shell rules that must never be saved as a blanket allow: destructive or privilege-raising commands. */
const DESTRUCTIVE_SHELL = /^(rm|rmdir|del|rd|ri|erase|sudo|su|chmod|chown|mkfs|dd|shutdown|reboot|git\s+push|git\s+reset|git\s+clean|git\s+checkout|git\s+restore|git\s+rebase|git\s+branch\s+-D|gh\s+[\w-]+\s+delete|Remove-Item|Clear-Content)(?![\w-])/i

/**
 * True for a rule the harness refuses to save from a proposal: a bare shell tool (every command), a
 * wildcard-only shell rule, or one whose command starts with a destructive verb (rm, sudo, git push, git reset, ...).
 */
export function isUnsafeAllowRule(rule: string): boolean {
  const r0 = rule.trim()
  if (/^mcp__[^()]*\*/.test(r0) || /^mcp__orgai$/i.test(r0)) return mcpServerOfRule(r0) === null
  const m = /^([\w-]+)(?:\((.*)\))?$/.exec(rule.trim())
  if (!m) return true
  const [, tool, content] = m
  if (content === undefined && EDIT_TOOLS.has(tool)) return true
  if (!SHELL_TOOLS.has(tool)) return false
  if (content === undefined) return true
  // `prefix:*` and `prefix *` are the same prefix rule (the CLI writes both).
  const command = content.trim().replace(/(?::\*| \*)$/, '').trim()
  return !command || command === '*' || DESTRUCTIVE_SHELL.test(command) || execWrapperOf(command) !== null
}

/** File-editing tools: a bare rule naming one would allow edits anywhere on disk. */
export const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/**
 * Shells, interpreters and exec wrappers: a prefix rule on one (`Bash(bash:*)`, `Bash(env:*)`, `Bash(xargs:*)`) runs
 * any command, so the harness never suggests or saves one.
 */
export const EXEC_WRAPPERS: ReadonlySet<string> = new Set([
  'bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd', 'env', 'xargs', 'eval', 'exec', 'source', '.',
  'nohup', 'timeout', 'time', 'nice', 'find', 'perl', 'ruby', 'php', 'awk', 'osascript', 'start', 'invoke-expression', 'iex',
  'start-process', 'invoke-command', 'wsl',
  // Unix exec helpers.
  'command', 'builtin', 'setsid', 'stdbuf', 'taskset', 'ionice', 'flock', 'watch', 'busybox', 'parallel', 'doas',
  // PowerShell aliases and jobs.
  'icm', 'saps', 'start-job', 'sajb', 'invoke-item', 'ii',
  // Windows script hosts and launchers.
  'forfiles', 'mshta', 'rundll32', 'wscript', 'cscript', 'regsvr32', 'msiexec', 'schtasks',
  // Node and version-manager launchers that run the command they are given (reviewer-4 M-3).
  'cross-env', 'dotenv', 'env-cmd', 'concurrently', 'nodemon', 'npm-run-all', 'run-p', 'run-s', 'corepack', 'volta', 'mise', 'asdf'
])

/** A command word's program name: base name, lowercase, `.exe` / `.cmd` / `.bat` / `.ps1` dropped. */
function programName(word: string): string {
  return (word.split(/[\\/]/).pop() ?? word).toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, '')
}

/**
 * Programs that run code they are handed (scripts, eval strings, packages): a launcher or runner whose target is one
 * (`npx tsx`, `uv run python`, `pnpm dlx tsx`, `bunx node`) is treated like an exec wrapper, and a one-word rule on
 * one (`python.exe:*`) is never derived.
 */
const CODE_RUNNERS: ReadonlySet<string> = new Set([
  ...EXEC_WRAPPERS, 'tsx', 'ts-node', 'node', 'nodejs', 'deno', 'bun', 'python', 'python3', 'py', 'pythonw', 'ipython', 'lua', 'r', 'rscript'
])

/** Whole-package runners: their second word is the program they run. */
const PACKAGE_RUNNERS: ReadonlySet<string> = new Set(['npx', 'bunx', 'pnpx', 'uvx', 'pipx'])

/**
 * Prefixes the harness never derives as a prefix rule (review re-check M2): the rule would grant far more than the
 * approved command. First words that write or move files or talk to the network (`cp`, `mv`, `curl`, `wget`, `ssh`,
 * `scp`, `rsync`) and pairs whose next words can run code or change tool config (`git config` with core.fsmonitor,
 * `npm pkg` / `npm config`, `gh api`, `deno eval`...). Such a command gets "allow once" (or the provider's exact rule).
 */
const NEVER_DERIVE_FIRST: ReadonlySet<string> = new Set([
  'cp', 'mv', 'curl', 'wget', 'ssh', 'scp', 'sftp', 'rsync', 'ftp', 'nc', 'netcat', 'socat', 'telnet',
  'copy-item', 'copy', 'cpi', 'move-item', 'move', 'mi', 'set-content', 'add-content', 'out-file', 'invoke-webrequest', 'iwr',
  'invoke-restmethod', 'irm',
  // Compose files can mount the host and run privileged (reviewer-3 H3), like `docker compose`.
  'docker-compose', 'podman-compose'
])
const NEVER_DERIVE_PAIRS: ReadonlySet<string> = new Set([
  'git config', 'git submodule', 'git bisect', 'git difftool', 'git filter-branch', 'npm pkg', 'npm config', 'npm set',
  'pnpm config', 'pnpm pkg', 'yarn config', 'yarn node', 'gh api', 'gh extension', 'gh alias', 'deno eval',
  // Containers (reviewer-3 H3): run / exec / compose / buildx can mount the host or run as root; podman and nerdctl alike.
  // reviewer-4 M-1: create (then start), service / stack / plugin / kube, cp (writes anywhere on the host).
  ...['docker', 'podman', 'nerdctl'].flatMap((c) =>
    ['run', 'container', 'compose', 'buildx', 'exec', 'create', 'service', 'stack', 'plugin', 'cp', 'kube', 'swarm'].map((s) => `${c} ${s}`)
  ),
  'kubectl apply', 'kubectl create', 'kubectl debug', 'kubectl cp', 'kubectl attach', 'kubectl replace', 'kubectl patch',
  // Credentials and package scaffolders that run any package (reviewer-3 M1).
  'gh auth', 'gh secret', 'gh ssh-key', 'gh gpg-key', 'gh codespace', 'npm init', 'npm create', 'pnpm create', 'yarn create', 'bun create',
  'uv tool', 'kubectl exec', 'kubectl run', 'kubectl delete', 'terraform destroy'
])

/** Launchers whose second word is only a command group: the rule takes the third word too (`gh pr list`, `aws s3 ls`). */
const THREE_WORD_LAUNCHERS: ReadonlySet<string> = new Set(['gh', 'aws', 'az', 'gcloud'])

/** True when a shell prefix (`npm test`, `npx tsx`) must never be derived or kept as a prefix rule. */
export function isTooBroadPrefix(prefix: string): boolean {
  const raw = prefix.trim().split(/\s+/)
  // A disguised first word (`FOO=1 curl`, `"curl"`, `'docker' run`) cannot be checked against the lists below, and
  // the matcher reads it as the plain program, so it counts as too broad (reviewer-5 L2).
  if (!PLAIN_WORD.test(raw[0] ?? '') || raw.slice(1, 3).some((w) => /["'`\\]/.test(w))) return true
  const words = raw.map(programName)
  const [first = '', second = '', third = ''] = words
  if (!first) return true
  if (NEVER_DERIVE_FIRST.has(first) || EXEC_WRAPPERS.has(first)) return true
  // A one-word rule on an interpreter (`python.exe:*`, `/usr/bin/node:*`) runs anything; on a launcher (`docker:*`,
  // `git:*`, `npx:*`) it covers every verb, `docker run --privileged` included (reviewer-4 M-2).
  if (words.length === 1 && (CODE_RUNNERS.has(first) || LAUNCHERS.has(first))) return true
  // gh / aws / az / gcloud: the group alone (`gh repo:*`) covers delete and auth verbs.
  if (words.length === 2 && THREE_WORD_LAUNCHERS.has(first)) return true
  if (second && NEVER_DERIVE_PAIRS.has(`${first} ${second}`)) return true
  // npx / bunx / pnpx / uvx / pipx run a package: an interpreter as the package runs anything.
  if (PACKAGE_RUNNERS.has(first) && CODE_RUNNERS.has(second)) return true
  // A runner word's target (`uv run python`, `pnpm dlx tsx`, `npm exec node`).
  if (RUNNER_WORDS.has(second) && CODE_RUNNERS.has(third)) return true
  return false
}

/**
 * Why a shell prefix rule grants far more than one command (its prefix isTooBroadPrefix: `curl:*`,
 * `docker compose:*`, `npx tsx *`), else null. Exact shell rules and other tools pass. Shared by permissions:add,
 * request_permission_rules cards and Architect proposals so all three use one wording (reviewer-4 M-2).
 */
export function tooBroadRuleRefusal(rule: string): string | null {
  const m = /^(?:Bash|PowerShell)\((.*)\)$/.exec(rule.trim())
  const prefix = m ? rulePrefix(m[1]) : null
  if (prefix === null || !isTooBroadPrefix(prefix)) return null
  return `"${rule}" would allow far more than one command (it writes, fetches, runs code or controls containers). Use an exact rule such as ${rule.trim().replace(/(?::\*| \*)\)$/, ')')} instead.`
}

/** Why an allow rule must not be saved: destructive or unbounded (isUnsafeAllowRule) or too broad (tooBroadRuleRefusal). */
export function allowRuleRefusal(rule: string): string | null {
  if (isUnsafeAllowRule(rule)) return `"${rule}" would allow a destructive or unbounded command. Allow the command once from its card instead.`
  return tooBroadRuleRefusal(rule)
}

/** The exec wrapper a shell rule's command starts with (base name, `.exe` dropped), else null. */
function execWrapperOf(command: string): string | null {
  const first = command.trim().split(/\s+/)[0] ?? ''
  const base = programName(first)
  return EXEC_WRAPPERS.has(base) ? base : null
}

/** The shell rule's command part (`npm test` from `Bash(npm test:*)`), else null. */
function shellRuleCommand(rule: string): string | null {
  const m = /^([\w-]+)\((.*)\)$/.exec(rule.trim())
  if (!m || !SHELL_TOOLS.has(m[1])) return null
  return m[2].trim().replace(/(?::\*| \*)$/, '').trim()
}

/**
 * True for a rule that would allow every command or edits anywhere on disk: a whole-tool rule on a shell or
 * file-editing tool (`Bash`, `Edit`, `Write`...), or a shell rule on an exec wrapper (`Bash(bash:*)`, `Bash(env:*)`).
 * Never saved to a project (rules panel, request_permission_rules project scope, "always allow for project").
 */
export function isBlanketAllowRule(rule: string): boolean {
  const r = rule.trim()
  if (SHELL_TOOLS.has(r) || EDIT_TOOLS.has(r)) return true
  const command = shellRuleCommand(r)
  return command !== null && execWrapperOf(command) !== null
}

/** The refusal shown when someone tries to save a blanket rule; null when the rule is not one. */
export function blanketRuleRefusal(rule: string): string | null {
  const r = rule.trim()
  if (EDIT_TOOLS.has(r)) {
    return `"${r}" on its own would allow edits anywhere on disk. Add the folder to the project's allowed folders, or set the project's permission mode to accept edits.`
  }
  if (SHELL_TOOLS.has(r)) return `"${r}" on its own would allow every command. Use a prefix rule such as ${r}(npm test:*).`
  const command = shellRuleCommand(r)
  const wrapper = command !== null ? execWrapperOf(command) : null
  if (wrapper) return `"${r}" would let "${wrapper}" run any other command. Allow the commands it runs instead, such as Bash(npm test:*).`
  return null
}

/**
 * The refusal for a path rule with one leading slash (`Edit(/src/x)`): Claude Code reads it as relative to the
 * project folder, and an absolute path needs two (`Edit(//home/me/x)`). Null for any other rule. Hygiene only: the
 * harness never matches path rules itself.
 */
export function pathRuleRefusal(rule: string): string | null {
  const m = /^(Edit|Write|Read|MultiEdit|NotebookEdit)\(\/(?!\/)(.*)\)$/.exec(rule.trim())
  if (!m) return null
  return `Claude Code reads ${m[1]}(/${m[2]}) as relative to the project folder. For an absolute path write ${m[1]}(//${m[2]}); for a project path write ${m[1]}(${m[2]}).`
}

/** Why a rule may not be saved through the rules panel (blanket or ambiguous path rule), or null. */
export function ruleSaveRefusal(rule: string): string | null {
  return blanketRuleRefusal(rule) ?? pathRuleRefusal(rule)
}

/** Re-exported for main-process callers; the renderer imports it from @shared/types. */
export { isWholeToolRule }

/** `Bash(npm test:*)` style string for a rule. */
export function ruleToString(rule: PermissionRuleSpec): string {
  return rule.ruleContent ? `${rule.toolName}(${rule.ruleContent})` : rule.toolName
}

/** The card label for a rule: server-level MCP forms read "All tools of <server>", everything else is the rule. */
export function ruleLabel(rule: string): string {
  const server = mcpServerOfRule(rule)
  return server ? `All tools of ${server}` : rule
}

/** Labels for the approval card, one per rule or directory the suggestions grant. */
export function suggestionLabels(suggestions: PermissionSuggestion[]): string[] {
  const labels: string[] = []
  for (const s of suggestions) {
    if (s.type === 'addRules' || s.type === 'replaceRules') {
      if (s.behavior === 'allow') labels.push(...s.rules.map((r) => ruleLabel(ruleToString(r))))
    } else if (s.type === 'addDirectories') labels.push(...s.directories.map((d) => `Edits and reads in ${d}`))
    else if (s.type === 'setMode') labels.push(s.mode === 'acceptEdits' ? 'Auto-accept file edits in this project' : `Permission mode: ${s.mode}`)
  }
  return [...new Set(labels)]
}

/** Allow rules (as strings) the suggestions add; what gets persisted for "always allow". */
export function allowRuleStrings(suggestions: PermissionSuggestion[]): string[] {
  const out: string[] = []
  for (const s of suggestions) {
    if ((s.type === 'addRules' || s.type === 'replaceRules') && s.behavior === 'allow') out.push(...s.rules.map(ruleToString))
  }
  return [...new Set(out)]
}

const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])

/** Commands whose first word alone says little: their rule is the first two words (`npm test`, `git status`). */
export const LAUNCHERS: ReadonlySet<string> = new Set([
  'npm', 'npx', 'pnpm', 'yarn', 'bun', 'git', 'go', 'cargo', 'dotnet', 'python', 'python3', 'pip', 'uv', 'node', 'deno', 'make', 'docker', 'gh',
  'py', 'pythonw', 'bunx', 'pnpx', 'uvx', 'pipx', 'poetry', 'pdm', 'hatch', 'pipenv', 'conda', 'rye', 'nix',
  // Containers and cloud CLIs (reviewer-3 H3 / M1): a one-word rule would cover every verb.
  'podman', 'nerdctl', 'kubectl', 'terraform', 'aws', 'az', 'gcloud', 'helm'
])

/** A launcher's second words that only say "run something": the rule takes the third word too. */
const RUNNER_WORDS: ReadonlySet<string> = new Set(['run', 'run-script', 'exec', 'x', 'dlx'])

/** A plain command word: no quotes, parentheses, variables, globs, assignments or redirects. */
const PLAIN_WORD = /^[\w.@/\\:+-]+$/

/**
 * The prefix rule content for one command segment (`npm test`), or null when the segment gives no safe rule: an
 * unusable first word (quotes, parentheses, `VAR=x`), a launcher without a plain subcommand (`git -C x status`), or a
 * destructive prefix (isUnsafeAllowRule).
 */
export function segmentRulePrefix(toolName: string, segment: string): string | null {
  const words = segment.trim().split(/\s+/)
  const first = words[0] ?? ''
  if (!first || !PLAIN_WORD.test(first)) return null
  let prefix = first
  if (LAUNCHERS.has(programName(first))) {
    const second = words[1] ?? ''
    if (!second || second.startsWith('-') || !PLAIN_WORD.test(second)) return null
    prefix = `${first} ${second}`
    // `npm run lint`, `docker exec x`, `uv run pytest`: the runner word alone would allow any script, so take the third.
    if (RUNNER_WORDS.has(second.toLowerCase()) || THREE_WORD_LAUNCHERS.has(programName(first))) {
      const third = words[2] ?? ''
      if (!third || third.startsWith('-') || !PLAIN_WORD.test(third)) return null
      prefix = `${prefix} ${third}`
    }
  }
  if (isUnsafeAllowRule(`${toolName}(${prefix}:*)`) || isTooBroadPrefix(prefix)) return null
  return prefix
}

/**
 * Per-segment prefix rules for a shell command, one per `&&` / `||` / `;` segment, free `cd` segments skipped (they
 * need no rule, see ruleMatch.ts MatchOptions), duplicates dropped: `cd wt && npm test && git status` gives
 * `npm test:*`, `git status:*`. All or nothing (issue #14): when any segment has syntax the matcher refuses (pipe,
 * redirect, `$(`, backtick, `&`, newline, ambiguous quoting) or gives no safe rule, the result is empty, never a
 * partial set. A non-empty result always covers the command (shellRulesFor).
 */
export function shellRuleContents(toolName: string, command: string, opts0?: MatchOptions): string[] {
  const opts = withShell(toolName, opts0)
  const out: string[] = []
  for (const segment of splitCommand(unwrapShellCommand(command))) {
    if (!segment) return []
    if (isFreeCd(segment, opts)) continue
    const prefix = segmentRulePrefix(toolName, segment)
    if (!prefix) return []
    if (!out.includes(`${prefix}:*`)) out.push(`${prefix}:*`)
  }
  if (!out.length) return []
  return shellRulesFor(command, out.map((c) => `${toolName}(${c})`), opts) ? out : []
}

/** The options with the shell reading the command: opts.shell (Codex on win32 sets 'powershell'), else from the tool name. */
function withShell(toolName: string, opts: MatchOptions | undefined): MatchOptions {
  return { ...(opts ?? {}), shell: opts?.shell ?? (toolName === 'PowerShell' ? 'powershell' : 'bash') }
}

function commandOf(input: unknown): string | undefined {
  const command = input && typeof input === 'object' ? (input as { command?: unknown }).command : undefined
  return typeof command === 'string' ? command : undefined
}

/** The file an edit tool call targets (`file_path`, or `notebook_path` for NotebookEdit). */
export function editTargetOf(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined
  const o = input as { file_path?: unknown; notebook_path?: unknown }
  const v = typeof o.file_path === 'string' && o.file_path ? o.file_path : o.notebook_path
  return typeof v === 'string' && v ? v : undefined
}

/** Options for chooseSuggestions / deriveSuggestions: matching plus what the card may offer. */
export interface SuggestOptions extends MatchOptions {
  /**
   * MCP servers the user configured (project or library; never one an agent installed this run, review M3), by the
   * name in their tool prefix. A call to one of their tools is offered the server-level rule `mcp__<server>`.
   * Missing = exact tool rules only.
   */
  userMcpServers?: readonly string[]
  /** The user's home folder (default os.homedir()); tests override it. */
  home?: string
  /**
   * The user's real Documents folder(s), wherever they are redirected (OneDrive for Business, `D:\Documents`). Default:
   * knownDocumentsDirs() (set once from RunManagerOptions.documentsDirs: Electron's app.getPath('documents') on the
   * desktop, resolved without Electron by the CLI host). Tests override it.
   */
  documentsDirs?: readonly string[]
  /**
   * PATH entries for the PATH rule of isOfferableDirectory. Default: `process.env.PATH` read at check time, split by
   * the platform's delimiter. Tests override it.
   */
  pathEntries?: readonly string[]
}

/** The user's real Documents folders (SuggestOptions.documentsDirs default), or a resolver run once on first use. */
let documentsDirsKnown: string[] | (() => readonly unknown[]) = []

/**
 * Set the Documents folders every isOfferableDirectory call without SuggestOptions.documentsDirs uses (RunManager's
 * constructor, from RunManagerOptions.documentsDirs). A function is called once, on the first check that needs it (the
 * CLI host's resolver reads the registry, which must not happen at boot); a throw counts as no folders. Non-absolute
 * and non-string entries are dropped.
 */
export function setKnownDocumentsDirs(dirs: readonly unknown[] | (() => readonly unknown[]) | undefined): void {
  documentsDirsKnown = typeof dirs === 'function' ? dirs : cleanDocumentsDirs(dirs)
}

function cleanDocumentsDirs(dirs: readonly unknown[] | undefined): string[] {
  return [...new Set((Array.isArray(dirs) ? dirs : []).filter((d): d is string => typeof d === 'string' && (win32.isAbsolute(d) || posix.isAbsolute(d))))]
}

/** The Documents folders set by setKnownDocumentsDirs (running a pending resolver once). */
export function knownDocumentsDirs(): string[] {
  if (typeof documentsDirsKnown === 'function') {
    const resolve = documentsDirsKnown
    documentsDirsKnown = []
    try {
      documentsDirsKnown = cleanDocumentsDirs(resolve())
    } catch {
      documentsDirsKnown = []
    }
  }
  return [...documentsDirsKnown]
}

/**
 * The legacy (pre folder offer) list of folders under home that hold credentials or agent configuration: a saved
 * allowed or reference folder inside one is dropped (isSafeSavedDirectory). Never widen this list: the store applies it
 * at boot to folders the user typed in by hand (folder offer review N4). Card-driven folders use HOME_CONFIG_DIRS.
 */
const SAVED_HOME_CONFIG_DIRS = [
  '.ssh', '.aws', '.gnupg', '.claude', '.codex', '.config', '.kube', '.docker', '.azure', '.npmrc', '.git-credentials',
  'AppData/Roaming', 'Library/Application Support', 'Library/Keychains',
  '.local/bin', '.cargo/bin', '.bun', 'go/bin', '.deno', '.npm-global', 'AppData/Local/Microsoft/WindowsApps', 'Library/LaunchAgents',
  'Documents/PowerShell', 'Documents/WindowsPowerShell', '.vscode', '.cursor', 'AppData/Local/Google/Chrome', 'AppData/Local/Microsoft/Edge',
  'AppData/Local/Mozilla', '.cargo/credentials', '.cargo/credentials.toml', '.password-store', '.local/share/keyrings', 'Library/Cookies'
]

/**
 * Folders under home that hold credentials or agent configuration, or whose files run later: never an extra directory
 * from a card, neither the folder, a folder inside it nor a folder CONTAINING it (review H1: `~/Documents` holds
 * Documents/PowerShell, `~/Library` LaunchAgents and Keychains, `~/AppData/Local` WindowsApps and browser profiles, so
 * none of them is offerable; a deeper folder such as `~/Documents/Clients/Acme` still is).
 */
const HOME_CONFIG_DIRS = [
  '.ssh', '.aws', '.gnupg', '.claude', '.codex', '.config', '.kube', '.docker', '.azure', '.npmrc', '.git-credentials',
  'AppData/Roaming', 'Library/Application Support', 'Library/Keychains',
  // On PATH or run at login: a file written there runs later outside any sandbox.
  '.local/bin', '.cargo/bin', '.bun', 'go/bin', '.deno', '.npm-global', 'AppData/Local/Microsoft/WindowsApps', 'Library/LaunchAgents',
  'AppData/Local/Programs', 'bin', 'scoop', '.volta', '.nvm', '.pyenv', '.rbenv', '.rustup', '.dotnet/tools', '.gem',
  // PowerShell profiles (run at every start), editor extensions (run code), browser profiles and credential stores.
  'Documents/PowerShell', 'Documents/WindowsPowerShell', 'OneDrive/Documents/PowerShell', 'OneDrive/Documents/WindowsPowerShell',
  '.vscode', '.cursor', 'AppData/Local/Google/Chrome', 'AppData/Local/Microsoft/Edge',
  'AppData/Local/Mozilla', '.cargo/credentials', '.cargo/credentials.toml', '.password-store', '.local/share/keyrings', 'Library/Cookies'
]

/**
 * System and PATH folders (review M3): never an extra directory, inside or containing. win32: these names on any drive.
 * POSIX (darwin and linux alike): absolute folders.
 */
const WIN32_SYSTEM_DIRS = ['Windows', 'Program Files', 'Program Files (x86)', 'ProgramData']
const POSIX_SYSTEM_DIRS = [
  '/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32', '/etc', '/boot', '/dev', '/proc', '/sys', '/snap',
  '/opt/homebrew', '/opt/local', '/System', '/Library', '/Applications', '/private/etc'
]

/**
 * A folder at or inside a `Documents/PowerShell` or `Documents/WindowsPowerShell` folder at any depth (OneDrive
 * redirected included). Only paths AT or INSIDE such a folder match; a folder CONTAINING one is refused by the OneDrive
 * rule, the Documents folders (SuggestOptions.documentsDirs) and isGrantableDirectory's file-system backstop.
 */
const POWERSHELL_PROFILE_SEGMENTS = /(?:^|[\\/])documents[\\/](?:windows)?powershell(?:[\\/]|$)/i

/** A direct child of home that OneDrive syncs (`OneDrive`, `OneDrive - Contoso`): its Documents may hold $PROFILE. */
const ONEDRIVE_FOLDER = /^OneDrive(?: - .+)?$/i

/** win32 spellings that name another folder: a segment ending in a dot or a space, or an 8.3 short name (`DOCUME~1`). */
function win32AliasSegment(abs: string): boolean {
  return abs
    .replace(/^[a-zA-Z]:/, '')
    .split(/[\\/]/)
    .some((seg) => seg.length > 0 && (/[. ]$/.test(seg) || /~\d/.test(seg)))
}

/** The PATH entries the PATH rule checks: absolute for `platform`, not a root, surrounding quotes removed. */
function pathEntriesFor(platform: NodeJS.Platform, given: readonly string[] | undefined): string[] {
  const p = platform === 'win32' ? win32 : posix
  let raw: readonly string[]
  if (given) raw = given
  else {
    const env = typeof process.env.PATH === 'string' ? process.env.PATH : typeof process.env.Path === 'string' ? process.env.Path : ''
    raw = env.split(platform === 'win32' ? ';' : ':')
  }
  const out: string[] = []
  for (const r of raw) {
    if (typeof r !== 'string') continue
    const e = r.trim().replace(/^"(.*)"$/, '$1')
    if (!e || e.includes('\0') || !p.isAbsolute(e) || /^[\\/]{2}/.test(e)) continue
    if (platform === 'win32' && !/^[a-zA-Z]:[\\/]/.test(e)) continue
    const abs = p.resolve(e)
    if (p.parse(abs).root === abs) continue
    out.push(abs)
  }
  return out
}

/** `abs` relative to `home` as segments (case folded on win32 and darwin), or null when `abs` is not inside home. */
function homeSegments(home: string, abs: string, platform: NodeJS.Platform): string[] | null {
  if (!within(home, abs, platform)) return null
  const p = platform === 'win32' ? win32 : posix
  const fold = platform === 'win32' || platform === 'darwin'
  const rel = p.relative(fold ? home.toLowerCase() : home, fold ? abs.toLowerCase() : abs)
  return rel ? rel.split(/[\\/]/).filter(Boolean) : []
}

/** The system and PATH folders (WIN32_SYSTEM_DIRS / POSIX_SYSTEM_DIRS) for `abs`'s drive or file system. */
function systemDirsFor(abs: string, platform: NodeJS.Platform): string[] {
  if (platform === 'win32') {
    const drive = /^([a-zA-Z]):/.exec(abs)?.[1]
    return drive ? WIN32_SYSTEM_DIRS.map((d) => `${drive}:\\${d}`) : []
  }
  return POSIX_SYSTEM_DIRS
}

/**
 * True when `child` is `parent` or inside it. Lexical; case-insensitive on win32 and on darwin (reviewer-3 M3: APFS and
 * HFS+ are case-insensitive by default, so `~/.SSH` is `~/.ssh`). Only used for refusals, so folding never frees more.
 */
export function isWithinDir(parent: string, child: string, platform: NodeJS.Platform): boolean {
  if (platform === 'darwin') return isFreeCdTarget(child.toLowerCase(), { freeDirs: [parent.toLowerCase()], platform })
  return isFreeCdTarget(child, { freeDirs: [parent], platform })
}
const within = isWithinDir

/**
 * The rule for folders the user saved by hand (Settings, `orgai permissions folders add`) and for clone destinations,
 * exactly as it was before folder offers (folder offer review N4: the store must not silently delete a folder the user
 * typed in, such as `~/Documents` or a reference folder there). Absolute, not a root, not UNC or a device path, not
 * touching a protected folder (MatchOptions.deniedDirs, OrgAI's data folder) in either direction, not home or a folder
 * containing it, not inside a credential / config folder under home (SAVED_HOME_CONFIG_DIRS), not a folder containing
 * the project (opts.cwd) and not touching a reference folder (opts.readOnlyDirs) in either direction. Lexical (case
 * folded on win32 and darwin). Used through allowedDirectories.ts allowedDirectoryRisk; never for a card.
 */
export function isSafeSavedDirectory(dir: string, opts: SuggestOptions = {}): boolean {
  const platform = opts.platform ?? process.platform
  const p = platform === 'win32' ? win32 : posix
  if (typeof dir !== 'string' || !dir || dir.includes('\0') || /^[\\/]{2}/.test(dir) || !p.isAbsolute(dir)) return false
  if (platform === 'win32' && !/^[a-zA-Z]:[\\/]/.test(dir)) return false
  const abs = p.resolve(dir)
  if (p.parse(abs).root === abs) return false
  for (const d of opts.deniedDirs ?? []) {
    if (typeof d === 'string' && p.isAbsolute(d) && (within(d, abs, platform) || within(abs, d, platform))) return false
  }
  const home = opts.home ?? homedir()
  if (home && p.isAbsolute(home)) {
    if (within(abs, home, platform)) return false
    if (SAVED_HOME_CONFIG_DIRS.some((c) => within(p.join(home, c), abs, platform))) return false
  }
  if (opts.cwd && p.isAbsolute(opts.cwd) && within(abs, opts.cwd, platform)) return false
  for (const r of opts.readOnlyDirs ?? []) {
    if (typeof r === 'string' && p.isAbsolute(r) && (within(r, abs, platform) || within(abs, r, platform))) return false
  }
  return true
}

/**
 * True for a folder a permission card may offer, show or grant as an extra directory (addDirectories, folder offers,
 * the folder a card answer saves). Everything isSafeSavedDirectory refuses, and also (folder offer reviews H1 / M3 /
 * N1-N3 / N6):
 * - a control, zero-width, bidi or other hidden character (sanitize.ts hiddenCharIn), so no such name reaches a card;
 * - on win32 a segment ending in a dot or a space, or holding `~` and a digit (an 8.3 short name): another spelling of
 *   some folder, which the lexical rules below could not judge;
 * - a system or PATH folder (WIN32_SYSTEM_DIRS / POSIX_SYSTEM_DIRS) inside or containing;
 * - a home config / credential / autorun folder (HOME_CONFIG_DIRS) inside or containing;
 * - a folder at or inside any `Documents/PowerShell` or `Documents/WindowsPowerShell`;
 * - a direct child of home named `OneDrive` or `OneDrive - <org>`, or its `Documents` (they contain $PROFILE);
 * - at or above a real Documents folder (opts.documentsDirs ?? knownDocumentsDirs()), or at or inside its `PowerShell`
 *   / `WindowsPowerShell`;
 * - inside or containing any PATH entry (opts.pathEntries ?? process.env.PATH at check time, case folded on win32);
 * - inside a dot-folder directly under home (`~/.oh-my-zsh`, `~/.m2`, `~/.vim` ...: their files run later).
 * Lexical apart from reading PATH: callers that grant use allowedDirectories.ts isGrantableDirectory, which adds the real
 * spelling, the canonical path and a file-system backstop.
 */
export function isOfferableDirectory(dir: string, opts: SuggestOptions = {}): boolean {
  const platform = opts.platform ?? process.platform
  const p = platform === 'win32' ? win32 : posix
  if (typeof dir !== 'string' || !dir || hiddenCharIn(dir) !== null) return false
  if (!isSafeSavedDirectory(dir, opts)) return false
  const abs = p.resolve(dir)
  if (platform === 'win32' && (win32AliasSegment(dir) || win32AliasSegment(abs))) return false
  if (systemDirsFor(abs, platform).some((s) => within(s, abs, platform) || within(abs, s, platform))) return false
  if (POWERSHELL_PROFILE_SEGMENTS.test(abs)) return false
  const home = opts.home ?? homedir()
  if (home && p.isAbsolute(home)) {
    // Inside a config folder, or containing one (review H1).
    if (HOME_CONFIG_DIRS.some((c) => within(p.join(home, c), abs, platform) || within(abs, p.join(home, c), platform))) return false
    const segs = homeSegments(home, abs, platform)
    if (segs && segs.length > 0) {
      // Any dot-folder directly under home, and everything inside it (review N3).
      if (segs[0].startsWith('.')) return false
      // OneDrive's Documents holds $PROFILE when Documents is redirected there (review N2): not at or above it.
      if (ONEDRIVE_FOLDER.test(segs[0]) && (segs.length === 1 || (segs.length === 2 && segs[1].toLowerCase() === 'documents'))) return false
    }
  }
  for (const d of opts.documentsDirs ?? knownDocumentsDirs()) {
    if (typeof d !== 'string' || !p.isAbsolute(d)) continue
    if (platform === 'win32' && !/^[a-zA-Z]:[\\/]/.test(d)) continue
    if (within(abs, d, platform)) return false
    if (['PowerShell', 'WindowsPowerShell'].some((s) => within(p.join(d, s), abs, platform))) return false
  }
  if (pathEntriesFor(platform, opts.pathEntries).some((e) => within(e, abs, platform) || within(abs, e, platform))) return false
  return true
}

/** The suggestion with only offerable directories (isOfferableDirectory); null when none is left. */
function offerableDirs(s: PermissionSuggestion, opts: SuggestOptions | undefined): PermissionSuggestion | null {
  if (s.type !== 'addDirectories') return s
  const directories = s.directories.filter((d) => isOfferableDirectory(d, opts))
  return directories.length ? { ...s, directories } : null
}

/**
 * Suggestions for an edit tool, mirroring what the CLI offers: auto-accept edits (setMode acceptEdits), plus the
 * file's folder (addDirectories) when the file is outside the project and the allowed directories and the folder is
 * offerable (isOfferableDirectory). Never a bare `Edit` / `Write` rule, which would allow edits anywhere on disk.
 */
export function editSuggestions(input: unknown, opts?: SuggestOptions): PermissionSuggestion[] {
  const out: PermissionSuggestion[] = [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }]
  const target = editTargetOf(input)
  if (!target) return out
  const p = (opts?.platform ?? process.platform) === 'win32' ? win32 : posix
  const abs = p.isAbsolute(target) ? p.resolve(target) : opts?.cwd && p.isAbsolute(opts.cwd) ? p.resolve(opts.cwd, target) : null
  if (!abs) return out
  const dir = p.dirname(abs)
  if (!isFreeCdTarget(dir, opts ?? {}) && isOfferableDirectory(dir, opts)) out.push({ type: 'addDirectories', directories: [dir], destination: 'session' })
  return out
}

/** Read-only file tools whose target folder can be offered (addDirectories) when it lies outside the free folders. */
export const READ_PATH_TOOLS: ReadonlySet<string> = new Set(['Read', 'Glob', 'Grep'])

/** A last path segment that reads as a file name (`a.ts`, `notes.md`): a Grep `path` naming a file offers its folder. */
const FILE_LIKE = /\.[A-Za-z0-9]{1,8}$/

/**
 * The folder a permission-asking call works in, for folder offers (addDirectories suggestions, RunManager's
 * folderOffer): an edit tool's file folder ('edit'); a Read's file folder, a Glob's `path` (or the fixed leading part of
 * an absolute pattern) and a Grep's `path` (its folder when the last segment looks like a file name) ('read'); a shell
 * command's leading `cd <dir>` target, else opts.effectiveCwd ('edit': a command can write). Relative paths resolve
 * against opts.effectiveCwd ?? opts.cwd only when that is absolute. Null when there is no concrete target, or for a UNC,
 * device, drive-relative path or one holding a control or hidden character (review N6). Pure and lexical (RunManager
 * re-checks real paths before granting).
 */
export function permissionTargetOf(toolName: string, input: unknown, opts: MatchOptions = {}): { dir: string; access: 'read' | 'edit' } | null {
  const platform = opts.platform ?? process.platform
  const p = platform === 'win32' ? win32 : posix
  const base = opts.effectiveCwd ?? opts.cwd
  const absolute = (raw: unknown): string | null => {
    // Review N6: a control, zero-width, bidi or other hidden character never reaches a card or a terminal confirm line.
    if (typeof raw !== 'string' || !raw || hiddenCharIn(raw) !== null || /^[\\/]{2}/.test(raw)) return null
    if (platform === 'win32' && (/^[a-zA-Z]:(?![\\/])/.test(raw) || raw.replace(/^[a-zA-Z]:(?=[\\/])/, '').includes(':'))) return null
    if (platform !== 'win32' && raw.includes(':')) return null
    if (p.isAbsolute(raw)) {
      if (platform === 'win32' && !/^[a-zA-Z]:[\\/]/.test(raw)) return null
      return p.resolve(raw)
    }
    if (!base || !p.isAbsolute(base)) return null
    return p.resolve(base, raw)
  }
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  if (EDIT_TOOLS.has(toolName)) {
    const abs = absolute(editTargetOf(input))
    return abs ? { dir: p.dirname(abs), access: 'edit' } : null
  }
  if (toolName === 'Read') {
    const abs = absolute(o.file_path)
    return abs ? { dir: p.dirname(abs), access: 'read' } : null
  }
  if (toolName === 'Glob') {
    if (typeof o.path === 'string' && o.path) {
      const abs = absolute(o.path)
      return abs ? { dir: abs, access: 'read' } : null
    }
    // An absolute pattern: its fixed leading folders (`/srv/x/**/*.md` -> /srv/x).
    if (typeof o.pattern === 'string' && p.isAbsolute(o.pattern)) {
      const parts = o.pattern.split(/[\\/]/)
      const fixed: string[] = []
      for (const part of parts) {
        if (/[*?[\]{}]/.test(part)) break
        fixed.push(part)
      }
      if (fixed.length === parts.length) fixed.pop()
      const abs = absolute(fixed.join(p.sep) || p.sep)
      return abs ? { dir: abs, access: 'read' } : null
    }
    return null
  }
  if (toolName === 'Grep') {
    const abs = absolute(o.path)
    if (!abs) return null
    return { dir: FILE_LIKE.test(p.basename(abs)) ? p.dirname(abs) : abs, access: 'read' }
  }
  if (SHELL_TOOLS.has(toolName)) {
    const command = commandOf(input)
    if (command === undefined) return null
    const first = splitCommand(unwrapShellCommand(command))[0]
    const cd = first ? cdTarget(first, platform) : null
    if (cd !== null) {
      const abs = absolute(cd)
      return abs ? { dir: abs, access: 'edit' } : null
    }
    const cwd = opts.effectiveCwd
    return cwd && p.isAbsolute(cwd) ? { dir: p.resolve(cwd), access: 'edit' } : null
  }
  return null
}

/**
 * The addDirectories suggestion for a call whose folder (permissionTargetOf) is outside the free folders
 * (MatchOptions.freeDirs) and offerable (isOfferableDirectory); null otherwise.
 */
export function folderSuggestionFor(toolName: string, input: unknown, opts?: SuggestOptions): PermissionSuggestion | null {
  const target = permissionTargetOf(toolName, input, opts ?? {})
  if (!target || isFreeCdTarget(target.dir, opts ?? {}) || !isOfferableDirectory(target.dir, opts)) return null
  // Inside the project (opts.cwd) is never "outside", whatever freeDirs says.
  if (opts?.cwd && isFreeCdTarget(target.dir, { ...opts, freeDirs: [opts.cwd] })) return null
  return { type: 'addDirectories', directories: [target.dir], destination: 'session' }
}

/** The server of an `mcp__<server>__<tool>` name when the user configured it (SuggestOptions.userMcpServers), else null. */
function userServerOf(toolName: string, opts: SuggestOptions | undefined): string | null {
  if (!opts?.userMcpServers?.length) return null
  const m = /^mcp__([A-Za-z0-9](?:[A-Za-z0-9-]|_(?!_))*)__./.exec(toolName)
  if (!m || mcpServerOfRule(`mcp__${m[1]}`) === null) return null
  return opts.userMcpServers.includes(m[1]) ? m[1] : null
}

/** A tool rule widened to its server-level rule when the server is the user's (issue #14 C); otherwise unchanged. */
function widenMcpRule(rule: PermissionRuleSpec, opts: SuggestOptions | undefined): PermissionRuleSpec {
  if (rule.ruleContent) return rule
  const server = userServerOf(rule.toolName, opts)
  return server ? { toolName: `mcp__${server}` } : rule
}

/**
 * Rules for when the provider offers none: shell tools get one prefix rule per command segment (shellRuleContents,
 * all or nothing), edit tools get editSuggestions, a user-configured MCP server's tool gets `mcp__<server>`, every
 * other tool is allowed by name (`WebSearch`, `mcp__x__y`).
 */
export function deriveSuggestions(toolName: string, input: unknown, opts?: SuggestOptions): PermissionSuggestion[] {
  if (EDIT_TOOLS.has(toolName)) return editSuggestions(input, opts)
  if (SHELL_TOOLS.has(toolName)) {
    const command = commandOf(input)
    // Without a usable rule, a bare tool-name rule would allow every command; offer no rule (the folder may still be).
    const contents = command ? shellRuleContents(toolName, command, opts) : []
    const folder = folderSuggestionFor(toolName, input, withShell(toolName, opts))
    const rules: PermissionSuggestion[] = contents.length ? [{ type: 'addRules', rules: contents.map((ruleContent) => ({ toolName, ruleContent })), behavior: 'allow', destination: 'session' }] : []
    return folder ? [...rules, folder] : rules
  }
  // A Read / Glob / Grep outside the free folders: only its folder, when offerable; never a whole-tool rule (which would
  // allow that tool anywhere on disk). Inside the free folders or with no concrete path: the tool rule, as before.
  if (READ_PATH_TOOLS.has(toolName)) {
    const target = permissionTargetOf(toolName, input, opts ?? {})
    if (target && !isFreeCdTarget(target.dir, opts ?? {})) {
      const folder = folderSuggestionFor(toolName, input, opts)
      return folder ? [folder] : []
    }
  }
  return [{ type: 'addRules', rules: [widenMcpRule({ toolName }, opts)], behavior: 'allow', destination: 'session' }]
}

const isAllowRules = (s: PermissionSuggestion): s is Extract<PermissionSuggestion, { rules: PermissionRuleSpec[] }> =>
  (s.type === 'addRules' || s.type === 'replaceRules') && s.behavior === 'allow'

/**
 * Suggestions to offer on an approval card: none when the provider forbids a "don't ask again" choice for this ask,
 * otherwise the provider's own suggestions, otherwise ones derived by the harness.
 * - Shell tools: the allow rules offered always cover the command (shellRulesFor with the free-cd options). The
 *   derived per-segment set wins when it covers the command (the provider's `Bash(cd x && npm test *)` never matches
 *   and its exact one-off rules bloat the file, issue #14); else the provider's rules if they cover it; else no rule
 *   at all (allow once only).
 * - MCP tools of a user-configured server get the server-level rule (`mcp__<server>`).
 * - addDirectories entries are kept only when offerable (isOfferableDirectory).
 */
export function chooseSuggestions(
  toolName: string,
  input: unknown,
  provided: PermissionSuggestion[] | undefined,
  suppressed = false,
  opts?: SuggestOptions
): PermissionSuggestion[] {
  if (suppressed) return []
  // Reference folders are read-only client material: nothing touching one is offered a "don't ask again" rule (a Read
  // there never offers "every Read call"; a command naming one never offers a prefix rule).
  if (opts?.readOnlyDirs?.length && referenceTouchOf(toolName, input, opts.readOnlyDirs, opts.effectiveCwd ?? opts.cwd, { platform: opts.platform, home: opts.home, shell: opts.shell }) !== null) return []
  if (!provided?.length) return deriveSuggestions(toolName, input, opts).map((s) => offerableDirs(s, opts)).filter((s): s is PermissionSuggestion => !!s)
  // A provider's blanket rule (bare Bash / Edit / Write, an exec wrapper) is never offered: a session grant of it would
  // become a PreToolUse bypass (review re-check L-d).
  // Only acceptEdits may come from a provider's setMode (never bypassPermissions, auto or dontAsk; review re-check L6),
  // and a provider's shell prefix rule that is too broad (isTooBroadPrefix, M2) is dropped like a blanket one.
  let out: PermissionSuggestion[] = provided
    .filter((s) => s.type !== 'setMode' || s.mode === 'acceptEdits')
    .map((s) => offerableDirs(s, opts))
    .filter((s): s is PermissionSuggestion => !!s)
    .map((s) => (isAllowRules(s) ? { ...s, rules: s.rules.filter((r) => !isBlanketAllowRule(ruleToString(r)) && !isTooBroadShellRule(r)) } : s))
    .filter((s) => !isAllowRules(s) || s.rules.length > 0)
  if (SHELL_TOOLS.has(toolName)) {
    const command = commandOf(input) ?? ''
    const derived = deriveSuggestions(toolName, input, opts)
    const providedRules = allowRuleStrings(out).filter((r) => r.startsWith(`${toolName}(`))
    const providedCovers = providedRules.length > 0 && !!command && shellRulesFor(command, providedRules, withShell(toolName, opts)) !== null
    // The derived folder (an outside cwd) replaces any provider addDirectories; it is offerable by construction.
    const derivedFolder = derived.find((s) => s.type === 'addDirectories')
    const others = out.filter((s) => !isAllowRules(s) && !(derivedFolder && s.type === 'addDirectories'))
    const template = out.find(isAllowRules)
    const rules = derived.flatMap((s) => (isAllowRules(s) ? s.rules : []))
    if (rules.length) {
      out = [...others, { ...(template ?? { type: 'addRules', behavior: 'allow', destination: 'session' }), rules } as PermissionSuggestion]
    } else if (!providedCovers) out = others
    return derivedFolder ? [...out.filter((s) => s.type !== 'addDirectories'), derivedFolder] : out
  }
  return out.map((s) => (isAllowRules(s) ? { ...s, rules: dedupeRules(s.rules.map((r) => widenMcpRule(r, opts))) } : s))
}

/** A shell prefix rule (`npm pkg:*`, `curl *`) whose prefix isTooBroadPrefix; exact shell rules and other tools pass. */
function isTooBroadShellRule(rule: PermissionRuleSpec): boolean {
  if (!SHELL_TOOLS.has(rule.toolName) || !rule.ruleContent) return false
  const prefix = rulePrefix(rule.ruleContent)
  return prefix !== null && isTooBroadPrefix(prefix)
}

function dedupeRules(rules: PermissionRuleSpec[]): PermissionRuleSpec[] {
  const seen = new Set<string>()
  return rules.filter((r) => {
    const k = ruleToString(r)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/** What a 'project' scope may persist besides rules (RuntimeContext; both missing on trust-restricted runs). */
export type AllowScopePersist = Pick<RuntimeContext, 'allowDirectories' | 'acceptEditsForProject' | 'saveProjectRules'>

/**
 * Apply an allow decision's scope. Returns the suggestions to grant for the rest of the session, or
 * null when the allow covers this call only. Project scope also saves the allow rules to the project (through
 * persist.saveProjectRules when given, else into `projectPath`'s .claude/settings.local.json), the
 * addDirectories folders through persist.allowDirectories and a setMode acceptEdits through
 * persist.acceptEditsForProject (RunManager logs both and switches the mode only from 'default'). "Saved" is logged
 * only for rules that were new; with `call` given, a shell command the saved rules still do not cover logs a warning.
 */
export function applyAllowScope(
  projectPath: string,
  decision: Extract<PermissionDecision, { behavior: 'allow' }>,
  suggestions: PermissionSuggestion[],
  log: (level: 'info' | 'warn', message: string) => void,
  persist?: AllowScopePersist,
  call?: { toolName: string; input: unknown; opts?: MatchOptions }
): PermissionSuggestion[] | null {
  const scope = decision.scope ?? 'once'
  if (scope === 'once' || suggestions.length === 0) return null
  if (scope === 'project') {
    const all = allowRuleStrings(suggestions)
    // A bare Bash / Edit / Write rule (or one on an exec wrapper) is never written to the project; it applies for this session.
    const rules = all.filter((r) => !isBlanketAllowRule(r))
    if (rules.length < all.length) log('warn', `Not saved for the project (too broad): ${all.filter((r) => isBlanketAllowRule(r)).join(', ')}. It applies to this session only.`)
    try {
      if (rules.length) {
        // RunManager's saveProjectRules writes where the project keeps its rules (OrgAI's data folder for engagements).
        const { rules: saved, added } = persist?.saveProjectRules ? persist.saveProjectRules(rules) : addRulesReport(projectPath, rules)
        if (added.length) log('info', `Saved permission rule${added.length === 1 ? '' : 's'} for this project: ${added.join(', ')}`)
        const command = call && SHELL_TOOLS.has(call.toolName) ? commandOf(call.input) : undefined
        if (command && shellRulesFor(command, saved.filter((r) => r.startsWith(`${call!.toolName}(`)), call!.opts) === null) {
          log('warn', `The saved rules do not cover this command, so it will ask again: ${command.slice(0, 120)}`)
        }
      }
    } catch (e) {
      log('warn', `Could not save permission rules: ${(e as Error).message}`)
    }
    const dirs = [...new Set(suggestions.flatMap((s) => (s.type === 'addDirectories' ? s.directories : [])))].filter((d) => typeof d === 'string' && d.length > 0)
    if (dirs.length && persist?.allowDirectories) {
      try {
        persist.allowDirectories(dirs)
      } catch (e) {
        log('warn', `Could not save allowed folders: ${(e as Error).message}`)
      }
    }
    if (persist?.acceptEditsForProject && suggestions.some((s) => s.type === 'setMode' && s.mode === 'acceptEdits')) {
      try {
        persist.acceptEditsForProject()
      } catch (e) {
        log('warn', `Could not save the permission mode: ${(e as Error).message}`)
      }
    }
  }
  return suggestions
}

