import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, posix, win32 } from 'node:path'
import { canonicalDeep, isInside } from '../quick/scratch'
import { canonicalDeepThisTurn } from './realPathTurn'
import { SHELL_TOOLS, segmentWords, splitCommand, unwrapShellCommand } from './ruleMatch'

/**
 * Reference folders (Project.referenceDirectories, RuntimeContext.referenceDirectories): agents may read them, never
 * change them. Provider-neutral helpers every adapter calls from its edit gate (Claude PreToolUse, Codex file
 * approvals, the mock).
 *
 * Edit tools are gated by path (referenceEditDenial). Shell commands are gated by naming (commandReferenceTouch): a
 * command touches a folder when the agent's working folder is at or under it, or any word of any segment names a path
 * at, under or above it (`rm -rf ..`, `del /s C:\Clients`, a glob's static prefix). Reads are not told apart from
 * writes: every touching command asks. A UNC or device word (\\host\share, //host/s, \\?\...) counts as touching with no
 * file-system access (resolving it would open a network connection). After a cd whose target cannot be tracked (`cd -`,
 * popd, a bare cd, a variable) a segment with a relative path word or no absolute path word asks. Commands over 32 KB
 * or with over 2,000 words or parts ask without any file-system access. Honest limits: a command that reaches a folder
 * through a variable ($VAR, %VAR%), a link created at run time, a program's own config or script files (a script that
 * deletes files, a makefile), or a provider deciding by itself for calls OrgAI never sees is not detected.
 *
 * ruleMatch.ts calls this module (shellRulesFor) and this module calls ruleMatch.ts (splitting): each side uses the
 * other only inside function bodies, never at module load.
 */

/** True for a path that starts with two separators (UNC, device and extended-length paths): never touched on disk. */
function isUncLike(p: string): boolean {
  return /^[\\/]{2}/.test(p)
}

/** Host names a Windows UNC path may use for this computer's own admin shares (`\\localhost\c$`). */
const LOCAL_UNC_HOSTS = /^(?:localhost|127(?:\.\d{1,3}){3}|::1|0:0:0:0:0:0:0:1|0--1\.ipv6-literal\.net|\.)$/i

/**
 * Review round 2 (self-control, win32): a UNC-like path that names a local drive, as that drive path, read lexically
 * with no file-system or network access: `\\?\C:\x` and `\\.\C:\x` (device and extended-length forms), and the
 * local admin shares `\\localhost\c$\x`, `\\127.0.0.1\c$\x` and `\\?\UNC\localhost\c$\x` give `C:\x`. Any
 * other UNC path (a remote host, `\\?\Volume{...}`, a pipe) gives null.
 */
export function localDrivePathOf(p: string): string | null {
  if (!isUncLike(p)) return null
  const parts = p.slice(2).split(/[\\/]/)
  let k = 0
  let host: string | undefined
  if (parts[0] === '?' || parts[0] === '.') {
    const next = parts[1] ?? ''
    if (/^[a-zA-Z]:$/.test(next)) return `${next.toUpperCase()}\\${parts.slice(2).join('\\')}`
    if (parts[0] !== '?' || next.toUpperCase() !== 'UNC') return null
    host = parts[2]
    k = 3
  } else {
    host = parts[0]
    k = 1
  }
  if (host === undefined || !LOCAL_UNC_HOSTS.test(host)) return null
  const share = /^([a-zA-Z])\$$/.exec(parts[k] ?? '')
  if (!share) return null
  return `${share[1].toUpperCase()}:\\${parts.slice(k + 1).join('\\')}`
}

/** The edit tools refused under a reference folder. */
export const REFERENCE_EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/** The one refusal text: "<folder> is a reference folder: agents may read it, not change it". */
export function referenceFolderMessage(folder: string): string {
  return `${folder} is a reference folder: agents may read it, not change it`
}

/**
 * The reference folder that contains `target`, or null. A relative target resolves against `cwd` (the agent's
 * working folder; without one a relative target is checked as given). Compared lexically and through the real path of
 * the nearest existing ancestor (scratch.ts canonicalDeep), against each folder as given and as its own real path, so
 * a link or junction into a reference folder is caught. A non-string or empty target returns null: callers that must
 * fail closed use referenceEditDenial.
 */
export function referenceFolderOf(target: unknown, refs: readonly string[], cwd?: string): string | null {
  if (typeof target !== 'string' || !target || target.includes('\0')) return null
  const usable = refs.filter((r) => typeof r === 'string' && r !== '' && isAbsolute(r))
  if (!usable.length) return null
  const abs = isAbsolute(target) ? target : cwd ? join(cwd, target) : target
  // A UNC or device path (\\host\share, //host/s, \\?\..., \\.\...) is never handed to the file system: resolving it
  // would open a network connection. On Windows it counts as inside the first reference folder (edit tools are denied).
  if (isUncLike(abs) || isUncLike(target)) {
    if (process.platform === 'win32') return usable[0]
  }
  let real = abs
  if (!isUncLike(abs)) {
    try {
      real = canonicalDeep(abs)
    } catch {
      // Unresolvable: the lexical check alone.
    }
  }
  for (const ref of usable) {
    let refReal = ref
    if (!isUncLike(ref)) {
      try {
        refReal = canonicalDeep(ref)
      } catch {
        // Keep the given spelling.
      }
    }
    if ([ref, refReal].some((r) => isInside(r, abs) || isInside(r, real))) return ref
  }
  return null
}

/** The path an edit tool's input names: NotebookEdit's notebook_path, else file_path (either key as a fallback). */
export function editTargetOf(toolName: string, input: unknown): unknown {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  return toolName === 'NotebookEdit' ? (i.notebook_path ?? i.file_path) : (i.file_path ?? i.notebook_path)
}

/**
 * Why this tool call must be refused, or null. Only the REFERENCE_EDIT_TOOLS and only when `refs` is non-empty:
 * a path under a reference folder is refused with referenceFolderMessage(folder); a missing, empty or non-string path
 * is refused too (fails closed) with a message naming the first reference folder.
 */
export function referenceEditDenial(toolName: string, input: unknown, refs: readonly string[] | undefined, cwd?: string): string | null {
  if (!REFERENCE_EDIT_TOOLS.has(toolName) || !refs?.length) return null
  const target = editTargetOf(toolName, input)
  if (typeof target !== 'string' || !target) return `${referenceFolderMessage(refs[0])}; this ${toolName} call names no file path, so it was refused`
  if (target.includes('\0')) return `${referenceFolderMessage(refs[0])}; this ${toolName} call names a path with a NUL character, so it was refused`
  const hit = referenceFolderOf(target, refs, cwd)
  return hit ? referenceFolderMessage(hit) : null
}

// ---- Shell commands ----------------------------------------------------------------------------------------------

export interface ReferenceCheckOptions {
  /** Path rules to apply; default process.platform. */
  platform?: NodeJS.Platform
  /** The shell reading the command; on win32 MSYS `/c/x` means `C:\x` only in bash. Missing = bash. */
  shell?: 'bash' | 'powershell'
  /** The home folder `~` expands to; default os.homedir(). */
  home?: string
  /**
   * 'reference' (default): the reference-folder rules above (a word naming a parent counts, limits and untrackable
   * cds fail closed). 'self-control' (selfControlGate.ts): only definite hits count. A word must name a path AT or
   * UNDER a folder (a parent such as the home folder or the data dir never counts), and the fail-closed answers
   * (an untrackable cd, UNC / device words, provider-qualified words) give null so the normal permission flow decides.
   * A scan limit (command over 32 KB, too many words or parts, a quoted word nested deeper than three levels) also
   * gives null here, but commandControlScan reports it as 'limit' and the gate denies the command. cd tracking stays on; after an untrackable cd relative words are
   * not resolved, absolute ones still are.
   */
  mode?: 'reference' | 'self-control'
  /**
   * Definite mode only (selfControlGate.ts, cli-standalone.md 8.4): protected by base name rather than as a folder. A
   * path counts when its first component below `dir` starts with one of `prefixes` (`<data>/vault.json.tmp`,
   * `<data>/secrets.json.corrupt-1`, and anything below such a name), lexically and through real paths, case folded on
   * win32 and darwin; `dir` itself and its other children never count. A glob counts when its components match `dir`'s
   * and the next one may match a name with such a prefix (`<data>/v*`, `<data>/*.json`, `<data>/*`), or a `**` comes
   * first. Ignored in reference mode.
   */
  prefixed?: readonly PrefixProtection[]
  /**
   * Definite mode only (selfControlGate.ts, owner report 2026-12, D): the text is one of the gate's extra spellings with
   * quotes read as spaces (pathScanVariants), so code or a jq / sed pattern that was quoted stands bare in it. A glob
   * group that spelling cannot read (an unclosed `[`, an unbalanced `(`) is then read as written instead of stopping the
   * scan unchecked; the command as given is still read with the strict rule.
   */
  groupsAsWritten?: boolean
  /**
   * Definite mode only: the folder listings deepTailReaches reads (one Map per self-control gate call, shared by every
   * spelling of the command, like realCache; review M4). Never keep one across calls.
   */
  treeCache?: Map<string, string[][] | null>
  /**
   * The real-path memo (absolute path -> canonicalDeep spelling) to use instead of a fresh one per check. The self-control
   * gate passes one Map per `checkSelfControlDenial` call so the protected paths' real spellings are read from disk once
   * per tool call, not once per command spelling, target or search root (perf-benchmark-main.md). Never keep one across
   * calls: a later call must see links created since.
   */
  realCache?: Map<string, string>
}

/** A folder whose direct children are protected by base-name prefix (ReferenceCheckOptions.prefixed). */
export interface PrefixProtection {
  dir: string
  prefixes: readonly string[]
  /**
   * Lowercase extensions no protected name ends with: a glob component ending in `.<ext>` with one of these (`*.md`)
   * never counts, though `*` could in principle match `vault.json.md`. Literal names are still matched by prefix.
   */
  safeExtensions?: ReadonlySet<string>
}

/** Words checked per command; past this the check fails closed (asks). */
const MAX_WORDS = 2000
/** Nested command texts (a word that itself holds a command) are scanned this deep. */
const MAX_NEST = 3
/** Parts (pieces of words) checked per command; past this the check fails closed. */
const MAX_PARTS = 2000
/** Longest command text checked; past this the check fails closed with no file-system access. */
const MAX_COMMAND_CHARS = 32 * 1024
/**
 * The self-control gate's limits (definite mode) are higher (review M3): there a limit denies the command outright, so
 * a long `git add` of many files must not hit it. Each new path costs one cached real-path lookup.
 */
const DEFINITE_MAX_WORDS = 20_000
const DEFINITE_MAX_PARTS = 40_000
const DEFINITE_MAX_COMMAND_CHARS = 256 * 1024
const CD_NAMES: ReadonlySet<string> = new Set(['cd', 'pushd', 'push-location', 'set-location', 'sl', 'chdir'])
/** These make the working folder unknown (the previous folder is not tracked). */
const POP_NAMES: ReadonlySet<string> = new Set(['popd', 'pop-location'])
/**
 * Words before a segment's command word that are not it (review 2026-12, H1 of the self-control gate): bash / zsh
 * reserved words and `!`, wrappers that run a builtin (`builtin cd`, `command cd`, `time`), PowerShell statement
 * keywords. Assignments and redirects are skipped as well (headIndex). A `(` or `{` glued to the word is dropped.
 */
const HEAD_SKIP: ReadonlySet<string> = new Set([
  'if', 'then', 'elif', 'else', 'fi', 'do', 'done', 'while', 'until', 'esac', '!', '{', '}', '(', 'time', '-p', 'builtin', 'command',
  'noglob', 'nocorrect', '-', 'elseif', 'try', 'finally', 'return', 'throw', 'exit', '-not'
])
const HEAD_REDIRECT = /^(?:\d+)?(?:&>>?|>>?\|?|<<<|<<-?|<>|<|[<>]&)/
const HEAD_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

/** A word as a command name: base name, lowercase, `.exe` / `.cmd` / `.bat` / `.ps1` dropped, leading `(` / `{` dropped. */
function headName(word: string): string {
  const w = word.replace(/^[({]+/, '')
  return (w.split(/[\\/]/).pop() ?? w).toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, '')
}

/** Index of a segment's command word after reserved words, wrappers, assignments and redirects (words.length when none). */
function headIndex(words: readonly string[]): number {
  let k = 0
  while (k < words.length) {
    const w = words[k]
    const bare = w.replace(/^[({]+/, '')
    if (bare === '' || HEAD_SKIP.has(bare.toLowerCase()) || HEAD_ASSIGNMENT.test(bare)) {
      k++
      continue
    }
    const r = HEAD_REDIRECT.exec(bare)
    if (r) {
      k += r[0] === bare ? 2 : 1
      continue
    }
    break
  }
  return Math.min(k, words.length)
}

/**
 * The segments of splitCommand with each one also split at unquoted newlines (a newline ends a command in bash and
 * PowerShell, so `cd <dir>` on one line moves the next line; review 2026-12). Quotes are read as splitCommand reads them.
 */
function commandSegments(text: string): string[] {
  const out: string[] = []
  for (const segment of splitCommand(text)) {
    if (!segment.includes('\n')) {
      out.push(segment)
      continue
    }
    let cur = ''
    let quote: string | null = null
    for (const ch of segment) {
      if (quote) {
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") quote = ch
      else if (ch === '\n') {
        out.push(cur.trim())
        cur = ''
        continue
      }
      cur += ch
    }
    out.push(cur.trim())
  }
  return out
}
const PUNCTUATION = /[<>|&;(){}`]|\$\(/
const GLOB_CHAR = /[*?[]/

interface ShellGlobGroup {
  start: number
  end: number
  alternatives: string[]
}

/** Bound repeated rescans while expanding nested shell glob groups. */
const MAX_SHELL_GLOB_GROUP_DEPTH = 64
const MAX_SHELL_GLOB_PARSE_WORK = 1_000_000
interface ShellGlobParseBudget {
  work: number
}

/** An unclosed class at `at` that is `[]` with no other `]` after it: the shell reads both characters literally. */
function literalEmptyBrackets(pattern: string, at: number): boolean {
  return pattern[at + 1] === ']' && pattern.indexOf(']', at + 2) < 0
}

/** Find one balanced zsh alternation or extglob group in a shell word. */
function shellGlobGroup(pattern: string, allowSimple: boolean, budget: ShellGlobParseBudget): ShellGlobGroup | 'unreadable' | null {
  let quote: string | null = null
  for (let i = 0; i < pattern.length; i++) {
    if (++budget.work > MAX_SHELL_GLOB_PARSE_WORK) return 'unreadable'
    const ch = pattern[i]
    if (quote) {
      if (ch === quote) quote = null
      else if (quote === '"' && ch === '\\') i++
      continue
    }
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '[') {
      const cls = parseGlobBracketClass(pattern, i)
      if (cls) {
        if (cls.unclosed) {
          // `[]` with no `]` after it is literal. With a later `]` the class may still close for the shell (bash reads
          // an unterminated `[:` inside it as a plain `[`: `[][:o]` matches `o`), so it stays unreadable (PR 70 review).
          if (literalEmptyBrackets(pattern, i)) {
            i++
            continue
          }
          return 'unreadable'
        }
        budget.work += cls.end - i
        if (budget.work > MAX_SHELL_GLOB_PARSE_WORK) return 'unreadable'
        i = cls.end
        continue
      }
    }
    if (ch !== '(') continue

    const before = pattern[i - 1] ?? ''
    const marker = /[?*+@!]/.test(before) ? before : ''
    const start = marker ? i - 1 : i
    // Not after `=`: zsh `=(...)` is process substitution, never a glob group.
    const zshContext = !!before && !/[\s;$|&()<>=]/.test(before)
    // A subshell, `$(...)`, `<(...)` or a parenthesis after a blank or operator is never a group (the test after the scan
    // below drops it): its text is not read here, so a jq filter or code inside it is no unreadable group (owner report
    // 2026-12, D: `J=$(gh ... --jq '.jobs[] | select(.name=="x (y)")')`).
    if (!marker && !zshContext && !allowSimple) continue
    let depth = 0
    let from = i + 1
    const alternatives: string[] = []
    let close = -1
    for (let j = i + 1; j < pattern.length; j++) {
      if (++budget.work > MAX_SHELL_GLOB_PARSE_WORK) return 'unreadable'
      const inner = pattern[j]
      if (inner === '\\') {
        j++
        continue
      }
      // Quoted text inside a group is literal: a bracket or parenthesis there opens nothing.
      if (inner === "'" || inner === '"') {
        let e = j + 1
        while (e < pattern.length && pattern[e] !== inner) {
          if (inner === '"' && pattern[e] === '\\') e++
          e++
        }
        if (e >= pattern.length) return 'unreadable'
        budget.work += e - j
        j = e
        continue
      }
      if (inner === '[') {
        const cls = parseGlobBracketClass(pattern, j)
        if (cls) {
          if (cls.unclosed) {
            if (literalEmptyBrackets(pattern, j)) {
              j++
              continue
            }
            return 'unreadable'
          }
          budget.work += cls.end - j
          if (budget.work > MAX_SHELL_GLOB_PARSE_WORK) return 'unreadable'
          j = cls.end
          continue
        }
      }
      if (inner === '(') {
        if (++depth > MAX_SHELL_GLOB_GROUP_DEPTH) return 'unreadable'
      }
      else if (inner === ')') {
        if (depth === 0) {
          alternatives.push(pattern.slice(from, j))
          close = j
          break
        }
        depth--
      } else if (inner === '|' && depth === 0) {
        alternatives.push(pattern.slice(from, j))
        from = j + 1
      }
    }
    const hasAlternation = alternatives.length > 1
    if (!marker && !(zshContext && hasAlternation) && !allowSimple) continue
    if (close < 0) return 'unreadable'

    let choices = alternatives
    if (marker === '?') choices = ['', ...alternatives]
    else if (marker === '*' || marker === '+' || marker === '!') choices = ['*']
    if (!marker && !hasAlternation && !allowSimple) continue
    return { start, end: close, alternatives: choices }
  }
  return null
}

/**
 * Expand bounded zsh alternation and optional extglob groups. Over-budget or unreadable groups return null so callers
 * can fail closed. Groups are found only inside a word; command substitutions and shell subshells stay with the shell parser.
 */
export function expandShellGlobAlternatives(pattern: string, limit = 64): string[] | null {
  const pending: { text: string; allowSimple: boolean }[] = [{ text: pattern, allowSimple: false }]
  const out: string[] = []
  const budget: ShellGlobParseBudget = { work: 0 }
  while (pending.length) {
    const current = pending.pop()!
    const group = shellGlobGroup(current.text, current.allowSimple, budget)
    if (group === 'unreadable') return null
    if (!group) {
      out.push(current.text)
      if (out.length + pending.length > limit) return null
      continue
    }
    for (const alternative of group.alternatives) {
      pending.push({ text: current.text.slice(0, group.start) + alternative + current.text.slice(group.end + 1), allowSimple: true })
      if (out.length + pending.length > limit) return null
    }
  }
  return out
}

type PathModule = typeof posix

interface RefEntry {
  ref: string
  abs: string
  real?: string
  /** A PrefixProtection entry: `abs` is the folder, and only children whose first component has one of these prefixes count. */
  prefixes?: readonly string[]
  /** PrefixProtection.safeExtensions. */
  safeExtensions?: ReadonlySet<string>
}

interface CheckState {
  p: PathModule
  platform: NodeJS.Platform
  shell: 'bash' | 'powershell'
  home: string | undefined
  refs: RefEntry[]
  real: boolean
  cache: Map<string, string>
  words: number
  parts: number
  /** mode 'self-control': only definite AT-or-UNDER hits, never a fail-closed answer. */
  definite: boolean
  /** Set (definite mode) when a fail-closed answer was reached: scanning stops and the command answers null. */
  stopped: boolean
  /**
   * Set (definite mode) when a scan limit was hit (command over 32 KB, too many words or parts, a quoted word nested
   * deeper than MAX_NEST): the scanner did not read the whole command, so selfControlGate.ts denies it.
   */
  limited: boolean
  /** deepTailReaches' folder listings (null: past the bound), and the entries listed so far in this check. */
  trees: Map<string, string[][] | null>
  treeEntries: number
  /** deepTailReaches' answers in this check, and how many it read. */
  deepMemo: Map<string, boolean>
  deepReads: number
}

function fold(s: CheckState, v: string): string {
  return s.platform === 'win32' || s.platform === 'darwin' ? v.toLowerCase() : v
}

/** True when `child` is `parent` or inside it (path.relative, never a string prefix). */
function within(s: CheckState, parent: string, child: string): boolean {
  const r = s.p.relative(fold(s, parent), fold(s, child))
  return r === '' || (r !== '..' && !r.startsWith(`..${s.p.sep}`) && !s.p.isAbsolute(r))
}

function realOf(s: CheckState, abs: string): string {
  const hit = s.cache.get(abs)
  if (hit !== undefined) return hit
  let real = abs
  if (!isUncLike(abs)) {
    try {
      // Shared with controlProtectedPaths, which the adapters call just before the check (realPathTurn.ts).
      real = canonicalDeepThisTurn(abs)
    } catch {
      // Unresolvable: the lexical spelling alone.
    }
  }
  s.cache.set(abs, real)
  return real
}

/**
 * True when `child` is covered by entry `r` read at `base` (its lexical or real spelling): at or under the folder, or
 * for a prefix entry a path whose first component below `base` starts with one of its prefixes.
 */
function covers(s: CheckState, r: RefEntry, base: string, child: string): boolean {
  if (!r.prefixes) return within(s, base, child)
  const rel = s.p.relative(fold(s, base), fold(s, child))
  if (rel === '' || rel === '..' || rel.startsWith(`..${s.p.sep}`) || s.p.isAbsolute(rel)) return false
  const first = rel.split(s.p.sep)[0]
  return r.prefixes.some((pre) => pre !== '' && first.startsWith(fold(s, pre)))
}

/** The reference folder `abs` is at or under (or, with `ancestor`, above), lexically and through real paths. */
function touchOf(s: CheckState, abs: string, ancestorWanted: boolean): string | null {
  const ancestor = ancestorWanted && !s.definite
  for (const r of s.refs) {
    if (covers(s, r, r.abs, abs) || (ancestor && within(s, abs, r.abs))) return r.ref
  }
  if (!s.real) return null
  const ra = realOf(s, abs)
  for (const r of s.refs) {
    r.real ??= realOf(s, r.abs)
    const rr = r.real
    if (covers(s, r, r.abs, ra) || covers(s, r, rr, abs) || covers(s, r, rr, ra)) return r.ref
    if (ancestor && (within(s, ra, r.abs) || within(s, abs, rr) || within(s, ra, rr))) return r.ref
  }
  return null
}

function trimDotsSpaces(part: string): string {
  let end = part.length
  while (end > 0 && (part.charCodeAt(end - 1) === 46 || part.charCodeAt(end - 1) === 32)) end--
  return end === part.length ? part : part.slice(0, end)
}

/**
 * Definite mode (self-control): a leading home variable read as the home folder: `$HOME`, `${HOME}`, PowerShell
 * `$env:HOME` / `$env:USERPROFILE` / `$HOME`, cmd `%USERPROFILE%` / `%HOME%`. These expand to a known
 * value, and `$HOME/...` is the ordinary way to spell OrgAI's default data folder. Reference mode keeps its documented
 * limit (variables are not followed).
 */
const HOME_VARIABLE = /^(?:\$\{HOME\}|\$HOME|\$env:(?:HOME|USERPROFILE)|%USERPROFILE%|%HOME%)(?=$|[\\/])/i

/** One word as an absolute path against `cwd`, or null when it names no resolvable path. */
function resolveWord(s: CheckState, raw: string, cwd: string | undefined): string | null {
  let w = raw
  if (!w || w.includes('\0')) return null
  if (s.definite) {
    const v = HOME_VARIABLE.exec(w)
    if (v) {
      if (!s.home || !s.p.isAbsolute(s.home)) return null
      w = s.p.join(s.home, w.slice(v[0].length))
    }
  }
  if (w === '~' || /^~[\\/]/.test(w)) {
    if (!s.home || !s.p.isAbsolute(s.home)) return null
    w = s.p.join(s.home, w.slice(1))
  }
  if (s.platform === 'win32') {
    if (s.shell !== 'powershell') {
      const msys = /^\/([a-zA-Z])(?:\/(.*))?$/.exec(w)
      if (msys) w = `${msys[1].toUpperCase()}:\\${(msys[2] ?? '').replace(/\//g, '\\')}`
    }
    // Other ':' (providers are screened in variantsOf): only a drive prefix is a path.
    if (w.replace(/^[a-zA-Z]:/, '').includes(':')) return null
    // win32 drops trailing dots and spaces from a name (`Acme.` opens `Acme`). A linear trim, never a backtracking regex.
    w = w
      .split(/[\\/]/)
      .map((part) => (part === '.' || part === '..' ? part : trimDotsSpaces(part) || part))
      .join('\\')
  }
  if (cwd && s.p.isAbsolute(cwd)) return s.p.resolve(cwd, w)
  const qualified = s.platform === 'win32' ? /^(?:[a-zA-Z]:[\\/]|[\\/]{2})/.test(w) : w.startsWith('/')
  return qualified ? s.p.resolve(w) : null
}

/** The static directory of a glob word (everything up to the last separator before the first glob character). */
function globDir(s: CheckState, w: string): string {
  const idx = w.search(GLOB_CHAR)
  const prefix = w.slice(0, idx)
  const sep = s.platform === 'win32' ? Math.max(prefix.lastIndexOf('/'), prefix.lastIndexOf('\\')) : prefix.lastIndexOf('/')
  return sep >= 0 ? prefix.slice(0, sep + 1) : '.'
}

/** PowerShell providers that are not the file system: a path in one touches no folder. */
const NON_FS_PROVIDERS: ReadonlySet<string> = new Set([
  'hkcu', 'hklm', 'hkcr', 'hku', 'hkcc', 'env', 'alias', 'function', 'variable', 'cert', 'wsman', 'registry'
])

/**
 * The spellings of a word to check: the word itself, a leading PowerShell `-Name:` parameter prefix removed, a
 * `(Microsoft.PowerShell.Core\)FileSystem::` prefix removed, and (bash) the word with `\x` unescaped to `x`. 'touch'
 * for a provider-qualified word that may be the file system; an empty list for a known non-file-system provider.
 */
function variantsOf(s: CheckState, raw: string): string[] | 'touch' {
  let w = raw
  const param = /^-[A-Za-z][A-Za-z0-9]*:(?=.)/.exec(w)
  if (param) w = w.slice(param[0].length)
  // A URL is never a file path (and its `https:/` would read as a provider). `//host/s` is not one.
  if (w.includes('://')) return []
  const fsPrefix = /^(?:microsoft\.powershell\.core\\)?filesystem::/i.exec(w)
  if (fsPrefix) w = w.slice(fsPrefix[0].length)
  else if (s.platform === 'win32' && s.shell === 'powershell') {
    // `Foo::bar` / `std::fs` are not paths (FileSystem:: is handled above); a PSDrive-looking `Name:\` word may be one.
    const named = /^([A-Za-z][\w.-]+):[\\/]/.exec(w)
    if (named) {
      const name = (named[1].split('\\').pop() ?? '').toLowerCase()
      return NON_FS_PROVIDERS.has(name) ? [] : 'touch'
    }
  }
  const out = [w]
  if (s.shell !== 'powershell' && w.includes('\\')) {
    const unescaped = w.replace(/\\(.)/g, '$1')
    if (unescaped !== w) out.push(unescaped)
  }
  return out
}

function checkPart(s: CheckState, raw: string, cwd: string | undefined): string | null {
  if (!raw) return null
  const variants = variantsOf(s, raw)
  if (variants === 'touch') return s.definite ? null : s.refs[0].ref
  for (const v of variants) {
    if (v.includes('://')) continue
    // A UNC or device word is never resolved (that would touch the network): it counts as naming a reference folder.
    // Definite mode reads a local drive spelled as a device path or an admin share as that drive (review round 2).
    if (s.platform === 'win32' && isUncLike(v)) {
      if (!s.definite) return s.refs[0].ref
      const local = localDrivePathOf(v)
      const hit = local ? checkWord(s, local, cwd) : null
      if (hit) return hit
      continue
    }
    const hit = checkWord(s, v, cwd)
    if (hit) return hit
  }
  return null
}

/** A parsed POSIX glob bracket expression. `source` is a JavaScript RegExp fragment for one character. */
export interface GlobBracketClass {
  end: number
  source: string
  /** The one case-folded literal this class can match, otherwise empty. */
  single: string
  /** True when shell matching cannot be modeled precisely; callers must fail closed. */
  ambiguous: boolean
  /** True when no closing `]` exists and the remainder is unreadable. */
  unclosed: boolean
}

function classLiteralSource(ch: string): string {
  if (ch === '\\') return '\\\\'
  if (ch === ']') return '\\]'
  if (ch === '^') return '\\^'
  if (ch === '-') return '\\-'
  if (ch === '\n') return '\\n'
  if (ch === '\r') return '\\r'
  if (ch === '\t') return '\\t'
  return ch
}

/**
 * Read one POSIX shell glob bracket expression, including the leading literal `]`, negation, escaped `]`, and
 * nested POSIX classes such as `[[:alpha:]]`. POSIX classes are locale-sensitive, and unknown collating/equivalence
 * classes and malformed or reversed ranges conservatively match any single character. An unmatched `[` consumes
 * the rest of the component as an ambiguous expression so it cannot narrow a protected-path check.
 */
export function parseGlobBracketClass(pattern: string, start: number): GlobBracketClass | null {
  if (pattern[start] !== '[') return null
  let i = start + 1
  let negate = false
  if (pattern[i] === '!' || pattern[i] === '^') {
    negate = true
    i++
  }
  const units: { literal?: string; unknown?: boolean }[] = []
  if (pattern[i] === ']') {
    units.push({ literal: ']' })
    i++
  }
  let close = -1
  while (i < pattern.length) {
    const ch = pattern[i]
    if (ch === ']') {
      close = i
      break
    }
    if (ch === '\\') {
      if (i + 1 >= pattern.length) break
      units.push({ literal: pattern[i + 1] })
      i += 2
      continue
    }
    if (ch === '[' && (pattern[i + 1] === ':' || pattern[i + 1] === '.' || pattern[i + 1] === '=')) {
      const marker = pattern[i + 1]
      const pair = `${marker}]`
      const end = pattern.indexOf(pair, i + 2)
      if (end < 0) break
      if (marker === ':') {
        // Even standard classes such as alpha vary by locale; allow every character rather than assuming ASCII.
        units.push({ unknown: true })
      } else {
        // Locale-dependent collating elements may contain more than one character.
        units.push({ unknown: true })
      }
      i = end + 2
      continue
    }
    if (ch >= '\uD800' && ch <= '\uDBFF' && pattern[i + 1] >= '\uDC00' && pattern[i + 1] <= '\uDFFF') {
      // Without Unicode regex mode one class token sees only one half of a non-BMP code point.
      units.push({ unknown: true })
      i += 2
      continue
    }
    units.push({ literal: ch })
    i++
  }

  if (close < 0) {
    return { end: pattern.length - 1, source: '[\\s\\S]', single: '', ambiguous: true, unclosed: true }
  }

  let ambiguous = false
  let content = ''
  const singles = new Set<string>()
  for (let k = 0; k < units.length; k++) {
    const unit = units[k]
    if (unit.unknown) {
      ambiguous = true
      continue
    }
    const lo = unit.literal ?? ''
    if (units[k + 1]?.literal === '-' && units[k + 2]?.literal !== undefined) {
      const hi = units[k + 2].literal ?? ''
      if (lo.codePointAt(0)! > hi.codePointAt(0)!) ambiguous = true
      content += `${classLiteralSource(lo)}-${classLiteralSource(hi)}`
      for (let code = lo.codePointAt(0)!; code <= hi.codePointAt(0)! && code - lo.codePointAt(0)! <= 256; code++) {
        singles.add(String.fromCodePoint(code).toLowerCase())
      }
      k += 2
    } else {
      content += classLiteralSource(lo)
      singles.add(lo.toLowerCase())
    }
  }
  if (ambiguous) return { end: close, source: '[\\s\\S]', single: '', ambiguous: true, unclosed: false }
  const single = !negate && singles.size === 1 ? [...singles][0] : ''
  return { end: close, source: `[${negate ? '^' : ''}${content}]`, single, ambiguous: false, unclosed: false }
}

/** One glob token: `*` (any run of characters) or a test for exactly one character (UTF-16 unit). */
export type GlobToken = { star: true } | { star: false; test: (ch: string) => boolean }

/** Matches every string (a glob the scanner cannot model, fail closed). */
export const MATCH_ANY: { test(s: string): boolean } = { test: () => true }

/**
 * Whole-string match of glob tokens without backtracking (review M2: a RegExp compiled from `*****...x` backtracks
 * combinatorially on a mismatching name). A set-of-states simulation: O(|s| * |tokens|), runs of `*` count once.
 */
export function matchGlobTokens(tokens: readonly GlobToken[], s: string): boolean {
  const toks: GlobToken[] = []
  for (const t of tokens) if (!(t.star && toks.length && toks[toks.length - 1].star)) toks.push(t)
  const m = toks.length
  let states = new Uint8Array(m + 1)
  const close = (set: Uint8Array): void => {
    for (let j = 0; j < m; j++) if (set[j] && toks[j].star) set[j + 1] = 1
  }
  states[0] = 1
  close(states)
  for (let i = 0; i < s.length; i++) {
    const next = new Uint8Array(m + 1)
    let alive = false
    for (let j = 0; j < m; j++) {
      if (!states[j]) continue
      const t = toks[j]
      if (t.star) next[j] = 1
      else if (!t.test(s[i])) continue
      else next[j + 1] = 1
      alive = true
    }
    if (!alive) return false
    close(next)
    states = next
  }
  return states[m] === 1
}

/** A one-character test from a bracket class's RegExp source (a source JavaScript cannot compile matches anything). */
export function classTest(source: string, flags = ''): (ch: string) => boolean {
  try {
    const re = new RegExp(`^${source}$`, flags)
    return (ch) => re.test(ch)
  } catch {
    return () => true
  }
}

/** One glob component (`*`, `?`, bracket expressions; everything else literal) as a linear matcher. */
function globComponentMatcher(c: string): { test(s: string): boolean } {
  const toks: GlobToken[] = []
  for (let i = 0; i < c.length; i++) {
    const ch = c[i]
    if (ch === '*') toks.push({ star: true })
    else if (ch === '?') toks.push({ star: false, test: (x) => x !== '/' && x !== '\\' })
    else if (ch === '[') {
      const cls = parseGlobBracketClass(c, i)
      if (cls) {
        // A class the scanner cannot model (or an unclosed one) makes the whole component match anything.
        if (cls.ambiguous) return MATCH_ANY
        toks.push({ star: false, test: classTest(cls.source) })
        i = cls.end
      }
    } else toks.push({ star: false, test: (x) => x === ch })
  }
  return { test: (s) => matchGlobTokens(toks, s) }
}

/**
 * True when one glob component (`*`, `?`, `[...]` / `[!...]`, literals) may match some name that starts with
 * `prefix`: the prefix is run through the pattern as a small NFA, and any state left alive means the rest of the name
 * can still match. Both are already case folded. An unreadable class counts as matching any character (fail closed).
 */
export function globMayStartWith(glob: string, prefix: string): boolean {
  type Tok = { kind: 'star' } | { kind: 'one'; test: (ch: string) => boolean }
  const toks: Tok[] = []
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]
    if (ch === '*') toks.push({ kind: 'star' })
    else if (ch === '?') toks.push({ kind: 'one', test: () => true })
    else if (ch === '[') {
      const cls = parseGlobBracketClass(glob, i)
      if (!cls) toks.push({ kind: 'one', test: () => true })
      else {
        if (cls.unclosed) return true
        let re: RegExp | null = null
        if (!cls.ambiguous) {
          try {
            re = new RegExp(`^${cls.source}$`)
          } catch {
            // Keep the class broad if JavaScript cannot model it.
          }
        }
        toks.push({ kind: 'one', test: (c) => (re ? re.test(c) : true) })
        i = cls.end
      }
    } else toks.push({ kind: 'one', test: (c) => c === ch })
  }
  const closure = (set: Set<number>): Set<number> => {
    for (const i of [...set].sort((a, b) => a - b)) {
      for (let j = i; j < toks.length && toks[j].kind === 'star'; j++) set.add(j + 1)
    }
    return set
  }
  let states = closure(new Set([0]))
  for (const c of prefix) {
    const next = new Set<number>()
    for (const i of states) {
      const t = toks[i]
      if (!t) continue
      if (t.kind === 'star') next.add(i)
      else if (t.test(c)) next.add(i + 1)
    }
    if (!next.size) return false
    states = closure(next)
  }
  return states.size > 0
}

/**
 * Definite mode: the protected folder a glob word can reach, else null. The glob's components are matched one by one
 * against each folder's: a glob as deep as the folder (or deeper) whose leading components all match names a path AT
 * or UNDER it (`<data>/r?n/daemon.secret`, `<data>/r*`); a `**` component reaches anything below. A shallower glob
 * only names a parent, which never counts. A prefix entry also needs the component after the folder's to be a `**`
 * or able to match a name with one of its prefixes (globMayStartWith).
 *
 * `lastStarStarIsOne` (a shell word in definite mode, owner report 2026-12, C): a `**` that is the glob's last component
 * names the entries of the folder before it, as `*` does (bash without globstar reads it so, and with it a folder named as
 * a whole is a parent, which never counts): `<data>/**` still reaches `<data>/secrets.json`, but a bare `/**` (a JS doc
 * comment in inline code) reaches nothing. A `**` with components after it (`/**\/daemon.secret`) still reaches below.
 */
function globReaches(s: CheckState, full: string, lastStarStarIsOne = false): string | null {
  const parts = (v: string): string[] => fold(s, v).split(/[\\/]+/).filter((x, i) => x !== '' || i === 0)
  const g = parts(full)
  for (const r of s.refs) {
    for (const spelling of r.real && r.real !== r.abs ? [r.abs, r.real] : [r.abs]) {
      const rc = parts(spelling)
      let ok = true
      let deep = false
      let k = 0
      for (; k < rc.length; k++) {
        const gc = g[k]
        if (gc === undefined) {
          ok = false
          break
        }
        if (gc === '**' && !(lastStarStarIsOne && k === g.length - 1)) {
          // A shell word (lastStarStarIsOne): components after the `**` must be able to end a path that is there, the
          // protected path itself or an entry under it (deepTailReaches; owner report 2026-12, C: on win32 the `\n` of a
          // `/**\n` doc-comment anchor in code reads as `/**/n`).
          deep = true
          if (lastStarStarIsOne && !deepTailReaches(s, r, spelling, rc, k, g.slice(k + 1))) ok = false
          break
        }
        if (!GLOB_CHAR.test(gc) ? gc !== rc[k] : !globComponentMatcher(gc).test(rc[k])) {
          ok = false
          break
        }
      }
      if (ok && r.prefixes && !deep) {
        const gc = g[k]
        const ext = gc === undefined ? null : /\.([A-Za-z0-9]+)$/.exec(gc)
        const safe = ext !== null && !!r.safeExtensions?.has(ext[1].toLowerCase())
        ok = gc !== undefined && (gc === '**' || (!safe && r.prefixes.some((pre) => pre !== '' && globMayStartWith(gc, fold(s, pre)))))
      }
      if (ok) return r.ref
    }
  }
  return null
}

/** Most entries deepTailReaches lists under the protected paths in one check; past it a deep glob counts (fail closed). */
const MAX_DEEP_TAIL_ENTRIES = 4096

/**
 * Definite mode, a shell word whose `**` component (after the components `rc[0..k-1]` it shares with the protected path
 * `spelling`) has components `tail` after it: true when some path that exists can end with them, the protected path
 * itself (`/**\/run`, `/**\/data/run`) or an entry at or under it (`/**\/daemon.secret`, `/**\/*.secret`), each tail
 * component matched as a glob, case folded on win32 and darwin. The folder is listed from disk without following links,
 * once per check (CheckState.trees), at most MAX_DEEP_TAIL_ENTRIES entries in all; past that, on another platform than
 * the host's, or with a `**` in the tail, the answer is true (fail closed). A prefix entry (the data folder's vault
 * names) lists only its children with a protected prefix.
 */
function deepTailReaches(s: CheckState, r: RefEntry, spelling: string, rc: readonly string[], k: number, tail: readonly string[]): boolean {
  if (!tail.length || tail.includes('**') || !s.real) return true
  const key = `${r.prefixes ? 'p' : 'f'}${k}\u0000${spelling}\u0000${tail.join('/')}`
  const known = s.deepMemo.get(key)
  if (known !== undefined) return known
  // Review M4: at most MAX_DEEP_TAIL_WORDS distinct deep globs read per check; past that every one counts (fail closed).
  if (++s.deepReads > MAX_DEEP_TAIL_WORDS) return true
  const matchers = tail.map((t) => (GLOB_CHAR.test(t) ? globComponentMatcher(t) : { test: (c: string): boolean => c === t }))
  // A path rc followed by rel ends with the tail, which starts at or after the `**` (index k).
  const matches = (rel: readonly string[]): boolean => {
    const len = rc.length + rel.length
    const from = len - tail.length
    if (from < k) return false
    for (let i = 0; i < tail.length; i++) {
      const at = from + i
      if (!matchers[i].test(at < rc.length ? rc[at] : rel[at - rc.length])) return false
    }
    return true
  }
  // The protected path itself (`/**\/data/run`); a parent of it never counts.
  let hit = !r.prefixes && matches([])
  if (!hit) {
    const entries = listTree(s, spelling, r.prefixes)
    hit = entries === null || entries.some((rel) => matches(rel))
  }
  s.deepMemo.set(key, hit)
  return hit
}

/** Most distinct deep globs deepTailReaches reads in one check (review M4). */
const MAX_DEEP_TAIL_WORDS = 256

/**
 * The entries at or under `dir` as component lists relative to it (folded), listed once per CheckState; with `prefixes`
 * only the children whose name starts with one and what is under them. Null past MAX_DEEP_TAIL_ENTRIES (shared by every
 * listing of the check). A folder that cannot be read gives what was read.
 */
function listTree(s: CheckState, dir: string, prefixes?: readonly string[]): string[][] | null {
  const key = `${prefixes ? 'p' : 'f'}${dir}`
  const known = s.trees.get(key)
  if (known !== undefined) return known
  const out: string[][] = []
  const stack: { abs: string; rel: string[] }[] = [{ abs: dir, rel: [] }]
  while (stack.length) {
    const { abs, rel } = stack.pop()!
    let names: { name: string; dir: boolean }[]
    try {
      names = readdirSync(abs, { withFileTypes: true }).map((d) => ({ name: d.name, dir: d.isDirectory() }))
    } catch {
      continue
    }
    for (const d of names) {
      const name = fold(s, d.name)
      if (!rel.length && prefixes && !prefixes.some((p) => name.startsWith(fold(s, p)))) continue
      if (++s.treeEntries > MAX_DEEP_TAIL_ENTRIES) {
        s.trees.set(key, null)
        return null
      }
      const next = [...rel, name]
      out.push(next)
      if (d.dir) stack.push({ abs: s.p.join(abs, d.name), rel: next })
    }
  }
  s.trees.set(key, out)
  return out
}

function checkWord(s: CheckState, part: string, cwd: string | undefined): string | null {
  if (!part) return null
  const full = resolveWord(s, part, cwd)
  if (GLOB_CHAR.test(part)) {
    if (full) {
      const hit = touchOf(s, full, false) ?? (s.definite ? globReaches(s, full, true) : null)
      if (hit) return hit
    }
    const dir = resolveWord(s, globDir(s, part), cwd)
    return dir ? touchOf(s, dir, true) : null
  }
  return full ? touchOf(s, full, true) : null
}

/** The pieces of a word a path may hide in: split on shell punctuation, plus the part after the first `=`. */
function partsOf(word: string): string[] {
  const out: string[] = []
  for (const piece of word.split(PUNCTUATION)) {
    if (piece) out.push(piece)
    const eq = piece.indexOf('=')
    if (eq >= 0 && eq < piece.length - 1) out.push(piece.slice(eq + 1))
  }
  return out
}

type Touch = { folder: string; how: 'names' | 'runs-in' }

/** The cd target among a cd segment's words after the command: the last non-flag word, `-Name:value` accepted. */
function cdTargetWord(words: readonly string[]): string | null {
  let target: string | null = null
  for (let i = 1; i < words.length; i++) {
    const w = words[i]
    const attached = /^-[A-Za-z][A-Za-z0-9]*:(?=.)/.exec(w)
    if (attached) target = w.slice(attached[0].length)
    else if (w === '-') target = '-'
    else if (w.startsWith('-')) continue
    else if (/^\/d$/i.test(w) && i < words.length - 1) continue
    else target = w
  }
  return target
}

/** The folder a cd segment moves to when it can be tracked (a plain path, not `-`, a variable or a glob), else null. */
function trackedTarget(s: CheckState, words: readonly string[], cwd: string | undefined): string | null {
  const arg = cdTargetWord(words)
  if (arg === null || arg === '-' || /[$%`()<>|&]/.test(arg) || GLOB_CHAR.test(arg)) return null
  const target = resolveWord(s, arg, cwd)
  return target && !(s.platform === 'win32' && isUncLike(target)) ? target : null
}

/** A fail-closed answer: as given, or (definite mode) null with scanning stopped. */
function stopOr(s: CheckState, touch: Touch): Touch | null {
  if (!s.definite) return touch
  s.stopped = true
  return null
}

/** A scan limit: as stopOr, and (definite mode) `limited` set so the self-control gate denies the command. */
function limitHit(s: CheckState, touch: Touch): Touch | null {
  if (s.definite) s.limited = true
  return stopOr(s, touch)
}

/**
 * `lines` (definite mode only, a second pass; review 2026-12): segments also end at unquoted newlines and a cd is found
 * after reserved words, wrappers, assignments and redirects (`if x; then cd <dir>; fi`, `{ cd <dir>; }`, `! cd <dir>`,
 * `cd <dir>` on its own line). Such a cd may be conditional, looped or inside a here-document body, so this pass is added
 * to the first one (which reads the first word only and keeps the folder), never put in its place: a hit in either counts.
 */
function scanCommand(s: CheckState, text: string, startCwd: string | undefined, depth: number, startUnknown = false, lines = false): Touch | null {
  let cwd = startCwd
  let unknown = startUnknown
  const first = s.refs[0].ref
  for (const segment of lines ? commandSegments(text) : splitCommand(text)) {
    const all = segmentWords(segment)
    if (!all.length) continue
    const at = lines ? headIndex(all) : 0
    const head = at < all.length ? (lines ? headName(all[at]) : (all[0].split(/[\\/]/).pop() ?? all[0]).toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, '')) : ''
    const isCd = CD_NAMES.has(head) || POP_NAMES.has(head)
    // Every word but the cd word itself is scanned, with the folder from before the cd.
    const words = isCd ? all.slice(at) : all
    const scanned = isCd ? [...all.slice(0, at), ...words.slice(1)] : all
    // Once the working folder is unknown (an untracked cd), every later segment fails closed until a tracked cd.
    // Definite mode goes on with no working folder: relative words resolve to nothing, absolute ones are checked.
    if (unknown && !s.definite && !(isCd && !POP_NAMES.has(head) && trackedTarget(s, words, cwd))) return { folder: first, how: 'runs-in' }
    for (const word of scanned) {
      if (++s.words > (s.definite ? DEFINITE_MAX_WORDS : MAX_WORDS)) return limitHit(s, { folder: first, how: 'names' })
      if (/\s/.test(word)) {
        if (depth < MAX_NEST) {
          const nested = scanCommand(s, word, cwd, depth + 1, unknown, lines)
          if (nested || s.stopped) return nested
        } else if (s.definite) {
          // A quoted word deeper than MAX_NEST is not split again, so a path inside it would go unread.
          return limitHit(s, { folder: first, how: 'names' })
        }
      }
      // `${HOME}` would be split at its braces (PUNCTUATION); definite mode reads it as `$HOME` (HOME_VARIABLE).
      for (const part of partsOf(s.definite ? word.replace(/\$\{HOME\}/gi, () => '$HOME') : word)) {
        if (++s.parts > (s.definite ? DEFINITE_MAX_PARTS : MAX_PARTS)) return limitHit(s, { folder: first, how: 'names' })
        const hit = checkPart(s, part, cwd)
        if (hit) return { folder: hit, how: 'names' }
      }
    }
    if (isCd) {
      // Words were scanned with the folder from before the cd (an ancestor of a reference folder counts as touching).
      const target = POP_NAMES.has(head) ? null : trackedTarget(s, words, cwd)
      if (target) {
        cwd = target
        unknown = false
      } else {
        cwd = undefined
        unknown = true
      }
    }
  }
  return null
}

/**
 * The reference folder a shell command touches and how: 'runs-in' when the effective working folder `cwd` is at or
 * under it, 'names' when a word of the command names a path at, under or above it (see the module comment for the
 * rules and limits). null when none, when `refs` has no usable absolute folder, or `command` is not a string.
 */
export function commandReferenceTouch(
  command: string,
  cwd: string | undefined,
  refs: readonly string[],
  opts: ReferenceCheckOptions = {}
): Touch | null {
  return scanReferenceTouch(command, cwd, refs, opts).touch
}

/**
 * The self-control gate's shell check (mode 'self-control'): 'touch' when the command definitely names (or runs
 * inside) a protected path, 'limit' when the scanner hit a limit before reading all of it (over 32 KB, over 2,000 words
 * or parts, a quoted word nested deeper than three levels), else null.
 */
export function commandControlScan(
  command: string,
  cwd: string | undefined,
  refs: readonly string[],
  opts: Omit<ReferenceCheckOptions, 'mode'> = {}
): 'touch' | 'limit' | null {
  const r = scanReferenceTouch(command, cwd, refs, { ...opts, mode: 'self-control' })
  return r.touch ? 'touch' : r.limited ? 'limit' : null
}

function scanReferenceTouch(
  command: string,
  cwd: string | undefined,
  refs: readonly string[],
  opts: ReferenceCheckOptions
): { touch: Touch | null; limited: boolean } {
  if (typeof command !== 'string' || !command.trim() || !Array.isArray(refs)) return { touch: null, limited: false }
  const platform = opts.platform ?? process.platform
  const p: PathModule = platform === 'win32' ? win32 : posix
  const entries = refEntries(p, refs, opts.mode === 'self-control' ? opts.prefixed : undefined)
  if (!entries.length) return { touch: null, limited: false }
  const s: CheckState = {
    p,
    platform,
    shell: opts.shell ?? 'bash',
    home: opts.home ?? homedir(),
    refs: entries,
    real: platform === process.platform,
    cache: opts.realCache ?? new Map(),
    words: 0,
    parts: 0,
    definite: opts.mode === 'self-control',
    stopped: false,
    limited: false,
    trees: opts.treeCache ?? new Map(),
    treeEntries: 0,
    deepMemo: new Map(),
    deepReads: 0
  }
  const done = (touch: Touch | null): { touch: Touch | null; limited: boolean } => ({ touch, limited: s.limited })
  if (command.length > (s.definite ? DEFINITE_MAX_COMMAND_CHARS : MAX_COMMAND_CHARS)) return done(limitHit(s, { folder: entries[0].ref, how: 'names' }))
  const startCwd = typeof cwd === 'string' && cwd !== '' && p.isAbsolute(cwd) ? p.resolve(cwd) : undefined
  if (startCwd && platform === 'win32' && isUncLike(startCwd)) return done(stopOr(s, { folder: entries[0].ref, how: 'runs-in' }))
  if (startCwd) {
    const hit = touchOf(s, startCwd, false)
    if (hit) return done({ folder: hit, how: 'runs-in' })
  }
  const texts = [command]
  const unwrapped = unwrapShellCommand(command)
  if (unwrapped && unwrapped !== command.trim()) texts.push(unwrapped)
  const scanTexts: string[] = []
  for (const text of texts) {
    const variants = expandShellGlobAlternatives(text)
    if (!variants) {
      if (s.definite && opts.groupsAsWritten) {
        scanTexts.push(text)
        continue
      }
      return done(limitHit(s, { folder: entries[0].ref, how: 'names' }))
    }
    scanTexts.push(...variants)
  }
  for (const text of scanTexts) {
    const hit = scanCommand(s, text, startCwd, 0)
    if (hit || s.stopped) return done(hit)
  }
  if (s.definite) {
    // The self-control gate's second pass (scanCommand `lines`), with its own word and part budgets: a long command
    // that fits them once still fits them here, and the total cost stays twice one pass.
    s.words = 0
    s.parts = 0
    for (const text of scanTexts) {
      const hit = scanCommand(s, text, startCwd, 0, false, true)
      if (hit || s.stopped) return done(hit)
    }
  }
  return done(null)
}

/** The usable entries: absolute `refs` as folders, then (definite mode) absolute `prefixed` folders with their prefixes. */
function refEntries(p: PathModule, refs: readonly string[], prefixed: readonly PrefixProtection[] | undefined): RefEntry[] {
  const entries: RefEntry[] = []
  for (const r of refs) {
    if (typeof r === 'string' && r !== '' && !r.includes('\0') && p.isAbsolute(r)) entries.push({ ref: r, abs: p.resolve(r) })
  }
  for (const x of Array.isArray(prefixed) ? prefixed : []) {
    const dir = x?.dir
    const prefixes = Array.isArray(x?.prefixes) ? x.prefixes.filter((v: unknown): v is string => typeof v === 'string' && v !== '') : []
    if (typeof dir === 'string' && dir !== '' && !dir.includes('\0') && p.isAbsolute(dir) && prefixes.length) entries.push({ ref: dir, abs: p.resolve(dir), prefixes, ...(x.safeExtensions ? { safeExtensions: x.safeExtensions } : {}) })
  }
  return entries
}

/** A definite-mode CheckState over `refs` (absolute ones only) and `opts.prefixed`, or null when none is usable. */
function definiteState(refs: readonly string[], opts: Pick<ReferenceCheckOptions, 'platform' | 'home' | 'prefixed' | 'realCache'>): CheckState | null {
  if (!Array.isArray(refs)) return null
  const platform = opts.platform ?? process.platform
  const p: PathModule = platform === 'win32' ? win32 : posix
  const entries = refEntries(p, refs, opts.prefixed)
  if (!entries.length) return null
  return {
    p,
    platform,
    shell: 'bash',
    home: opts.home ?? homedir(),
    refs: entries,
    real: platform === process.platform,
    cache: opts.realCache ?? new Map(),
    words: 0,
    parts: 0,
    definite: true,
    stopped: false,
    limited: false,
    trees: new Map(),
    treeEntries: 0,
    deepMemo: new Map(),
    deepReads: 0
  }
}

/**
 * `target` as an absolute path (`~` expanded, relative against cwd), or null (none, UNC / device, NUL). On win32 a
 * local drive spelled as a device path or an admin share (`\\?\C:\x`, `\\localhost\c$\x`) is read as that drive
 * (localDrivePathOf, review round 2).
 */
function definiteAbs(s: CheckState, target: unknown, cwd: string | undefined): string | null {
  if (typeof target !== 'string' || !target || target.includes('\0')) return null
  const local = s.platform === 'win32' ? localDrivePathOf(target) : null
  if (isUncLike(target) && !local) return null
  const p = s.p
  let w = local ?? target
  if (w === '~' || /^~[\\/]/.test(w)) {
    if (!s.home || !p.isAbsolute(s.home)) return null
    w = p.join(s.home, w.slice(1))
  }
  const base = typeof cwd === 'string' && cwd !== '' && p.isAbsolute(cwd) ? p.resolve(cwd) : undefined
  const abs = p.isAbsolute(w) ? p.resolve(w) : base ? p.resolve(base, w) : null
  return !abs || isUncLike(abs) ? null : abs
}

/** The folder of `refs` that is at or under `abs`, or inside its tree (`abs` an ancestor), lexically and through real paths. */
function reachesBelow(s: CheckState, abs: string): string | null {
  const hit = touchOf(s, abs, false)
  if (hit) return hit
  for (const r of s.refs) if (within(s, abs, r.abs)) return r.ref
  if (!s.real) return null
  const ra = realOf(s, abs)
  for (const r of s.refs) {
    r.real ??= realOf(s, r.abs)
    if (within(s, ra, r.abs) || within(s, abs, r.real) || within(s, ra, r.real)) return r.ref
  }
  return null
}

/**
 * The folder of `refs` that `target` is AT or UNDER (never above), else null: the definite check selfControlGate.ts
 * uses for file tools. `~` expands to opts.home, a relative target resolves against `cwd` (none: null), and the
 * comparison is lexical and through real paths, case folded on win32 and darwin. A UNC or device target, a NUL
 * character or a non-string gives null (never touched on disk).
 */
export function pathAtOrUnder(
  target: unknown,
  refs: readonly string[],
  cwd: string | undefined,
  opts: Pick<ReferenceCheckOptions, 'platform' | 'home' | 'prefixed' | 'realCache'> = {}
): string | null {
  const s = definiteState(refs, opts)
  if (!s) return null
  const abs = definiteAbs(s, target, cwd)
  return abs ? touchOf(s, abs, false) : null
}

/**
 * The folder of `refs` a file search can reach (selfControlGate.ts, Grep and Glob), else null. `root` is the search
 * folder (`~` expanded, relative against cwd). `pattern` undefined = a recursive search (Grep): it reaches every folder
 * at, under or BELOW the root, so a root that is the data dir or any ancestor of a protected path reaches it. A Glob
 * `pattern` (relative to the root, or absolute) reaches a folder when its components match the folder's (`*`, `?`,
 * `[...]`), or anything below its static folder once a `**` component appears; a glob shallower than the folder only
 * lists a parent and never counts.
 */
export function searchReaches(
  root: unknown,
  pattern: string | undefined,
  refs: readonly string[],
  cwd: string | undefined,
  opts: Pick<ReferenceCheckOptions, 'platform' | 'home' | 'prefixed' | 'realCache'> = {}
): string | null {
  const s = definiteState(refs, opts)
  if (!s) return null
  const base = definiteAbs(s, root, cwd)
  if (pattern === undefined) return base ? reachesBelow(s, base) : null
  const full = definiteAbs(s, pattern, base ?? undefined)
  if (!full) return null
  if (!GLOB_CHAR.test(pattern) && !/[{}]/.test(pattern)) return touchOf(s, full, false)
  const parts = full.split(/[\\/]+/)
  const deep = parts.findIndex((c) => c.includes('**') || /[{}]/.test(c))
  if (deep >= 0) {
    // Everything below the static folder before the first `**` (or brace set, not expanded here) may be reached.
    const staticDir = s.p.resolve(parts.slice(0, deep).join(s.p.sep) || s.p.sep)
    const head = parts.slice(0, deep).some((c) => GLOB_CHAR.test(c))
    return head ? (globReaches(s, full) ?? reachesBelow(s, s.p.resolve(globDir(s, full)))) : reachesBelow(s, staticDir)
  }
  return touchOf(s, full, false) ?? globReaches(s, full)
}

/** The reference folder a shell command touches (commandReferenceTouch's folder, as given in `refs`), else null. */
export function commandTouchesReference(
  command: string,
  cwd: string | undefined,
  refs: readonly string[],
  opts: ReferenceCheckOptions = {}
): string | null {
  return commandReferenceTouch(command, cwd, refs, opts)?.folder ?? null
}

/** The refusal / ask text for a command: "<folder> is a reference folder...; this command names it" or "...runs inside it". */
export function referenceCommandMessage(folder: string, how: 'names' | 'runs-in'): string {
  return `${referenceFolderMessage(folder)}; this command ${how === 'names' ? 'names it' : 'runs inside it'}`
}

/**
 * The reference folder a tool call touches, else null (also null for other tools and without folders). Shell tools go
 * through commandTouchesReference; edit tools by their target path; Read by file_path; Glob by path (missing = cwd)
 * and an absolute pattern's static prefix; Grep by path (missing = cwd).
 */
export function referenceTouchOf(
  toolName: string,
  input: unknown,
  refs: readonly string[],
  cwd: string | undefined,
  opts: ReferenceCheckOptions = {}
): string | null {
  if (!refs?.length) return null
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  if (SHELL_TOOLS.has(toolName)) {
    return typeof i.command === 'string'
      ? commandTouchesReference(i.command, cwd, refs, { ...opts, shell: toolName === 'PowerShell' ? 'powershell' : opts.shell })
      : null
  }
  if (REFERENCE_EDIT_TOOLS.has(toolName)) return referenceFolderOf(editTargetOf(toolName, input), refs, cwd)
  if (toolName === 'Read') return referenceFolderOf(i.file_path, refs, cwd)
  if (toolName === 'Glob' || toolName === 'Grep') {
    const where = typeof i.path === 'string' && i.path ? i.path : cwd
    const hit = referenceFolderOf(where, refs, cwd)
    if (hit || toolName === 'Grep') return hit
    const pattern = i.pattern
    if (typeof pattern === 'string' && isAbsolute(pattern)) {
      const idx = pattern.search(GLOB_CHAR)
      const prefix = idx < 0 ? pattern : pattern.slice(0, idx)
      const sep = Math.max(prefix.lastIndexOf('/'), prefix.lastIndexOf('\\'))
      return referenceFolderOf(idx < 0 ? pattern : sep >= 0 ? prefix.slice(0, sep + 1) : '', refs, cwd)
    }
  }
  return null
}

// Control, zero-width, bidi and other invisible characters (the set capabilities/sanitize.ts uses).
const HIDDEN_RUN = new RegExp(
  '[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]+',
  'gu'
)

/**
 * The one harness transcript row an adapter writes when it refuses a call under a reference folder:
 * `{ kind: 'system', text, detail }`. text names the file (last path segment, cleaned, at most 120 chars); detail is
 * the full cleaned target path (at most 1,024 chars) on one line, then referenceFolderMessage(folder). A missing or
 * non-string target gets the no-file text and the message alone.
 */
export function referenceRefusalEntry(target: unknown, folder: string): { text: string; detail: string } {
  const message = referenceFolderMessage(folder)
  const path = typeof target === 'string' ? target.replace(HIDDEN_RUN, '').replace(/\s+/g, ' ').trim() : ''
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? ''
  if (!name) return { text: 'Refused: an edit that names no file (reference folders are read only)', detail: message }
  const shown = name.length > 120 ? `${name.slice(0, 119)}…` : name
  return { text: `Refused: ${shown} is in a reference folder (read only)`, detail: `${path.slice(0, 1024)}\n${message}` }
}
