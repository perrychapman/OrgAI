/**
 * Read-only repository facts for an auto mode push card (review M2, 2026-12-04; deniedCalls.ts PushFacts and
 * plainPushTarget decide, this module only reads). A plain `git push origin dev` is only as narrow as the repository's
 * git config: a pushurl, push refspec, mirror, receivepack, pushInsteadOf or `push.default=matching` changes what it does.
 *
 * Two `execFile` calls of the git binary found by absolute path (gitExecutable; no shell, fixed argument arrays), run in
 * parallel in the push's folder, each with a PUSH_FACTS_TIMEOUT_MS timeout and a PUSH_FACTS_MAX_BYTES output cap:
 * - `git symbolic-ref --quiet HEAD`: exit 0 is a branch, 1 a detached HEAD, anything else (128: not a repository, or one
 *   git refuses for its owner) means no facts;
 * - `git config --null --get-regexp ^(remote|url|push|branch|submodule|core|credential|http|gpg)\.`: exit 0 or 1
 *   (nothing set) are read (review B2 added core, credential, http and gpg: ssh commands, proxies, credential helpers,
 *   TLS checks and signing programs; the caps still apply, and a config past them gives no facts).
 * The folder's real path (fs realpath) is read beside them (PushFacts.realDir, review B1); failing to read it gives no
 * facts.
 * The environment is the one the adapters' own git calls use (worktrees.ts `git`: scrubControlEnv(process.env)) plus no
 * prompts and no optional locks. Unlike the merge (NEUTRAL_ENV) it reads the EFFECTIVE config on purpose: system, global,
 * repository, worktree and command scopes, includes followed, and inherited GIT_* variables kept, since the agent's push
 * sees them all. HOSTILE_CONFIG_OVERRIDES are passed as defence in depth (neither command runs a configured program);
 * the config read gets only those outside the sections it reports (CONFIG_READ_OVERRIDES), so it never reads OrgAI's
 * own `-c core.*` values as the repository's.
 * Any failure (git missing, timeout, output too long, an unreadable answer) gives null: no push rule is offered.
 */
import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { scrubControlEnv } from './childEnv'
import { gitExecutable } from '../host/systemBinaries'
import { trackChildProcess } from '../host/shutdown'
import { HOSTILE_CONFIG_OVERRIDES } from './worktrees'
import type { PushFacts } from './deniedCalls'

/** Each git call's timeout (ms). */
export const PUSH_FACTS_TIMEOUT_MS = 2000
/** Each git call's output cap (bytes); more is an error, so no facts. */
export const PUSH_FACTS_MAX_BYTES = 64 * 1024
/** Most config entries kept; more gives no facts (a config that large is not read as plain). */
export const PUSH_FACTS_MAX_ENTRIES = 500

/** The config sections a push reads (keys as git prints them: section and name lowercased, subsection as written). */
const CONFIG_PATTERN = '^(remote|url|push|branch|submodule|core|credential|http|gpg)\\.'

export interface PushFactsOptions {
  /** The git binary (tests); default gitExecutable(). */
  gitBin?: string
  timeoutMs?: number
}

type GitAnswer = { code: number; out: string } | null

/**
 * HOSTILE_CONFIG_OVERRIDES without the pairs in the sections the config read reports (core.sshCommand, core.hooksPath...):
 * a `-c` value is command scope, so the read would print OrgAI's own override (core.sshCommand=false) as if the agent's
 * push saw it, and refuse every repository (review B2). `git config` runs no configured program, so nothing is lost.
 */
export const CONFIG_READ_OVERRIDES: readonly string[] = (() => {
  const out: string[] = []
  const sections = new RegExp(CONFIG_PATTERN, 'i')
  for (let i = 0; i + 1 < HOSTILE_CONFIG_OVERRIDES.length; i += 2) {
    if (HOSTILE_CONFIG_OVERRIDES[i] !== '-c' || sections.test(HOSTILE_CONFIG_OVERRIDES[i + 1])) continue
    out.push('-c', HOSTILE_CONFIG_OVERRIDES[i + 1])
  }
  return out
})()

function runGit(bin: string, overrides: readonly string[], args: string[], cwd: string, timeoutMs: number): Promise<GitAnswer> {
  const env = { ...scrubControlEnv(process.env), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat' }
  return new Promise((resolve) => {
    let child: ReturnType<typeof execFile> | undefined
    try {
      child = execFile(
        bin,
        [...overrides, ...args],
        { cwd, env, windowsHide: true, timeout: timeoutMs, maxBuffer: PUSH_FACTS_MAX_BYTES, encoding: 'utf8' },
        (error, stdout) => {
          if (!error) return resolve({ code: 0, out: String(stdout) })
          // A numeric code is git's exit status; anything else (ENOENT, a timeout kill, the output cap) is no answer.
          const code = (error as { code?: unknown }).code
          resolve(typeof code === 'number' && !(error as { killed?: boolean }).killed ? { code, out: String(stdout ?? '') } : null)
        }
      )
    } catch {
      resolve(null)
      return
    }
    trackChildProcess(child, 'git')
  })
}

/** `key\nvalue\0` records of `git config --null --get-regexp` (a key with no value has no newline). Null when unreadable. */
export function parseConfigNull(out: string): Array<[string, string]> | null {
  const entries: Array<[string, string]> = []
  for (const record of out.split('\0')) {
    if (!record) continue
    const nl = record.indexOf('\n')
    const key = nl < 0 ? record : record.slice(0, nl)
    const value = nl < 0 ? '' : record.slice(nl + 1)
    if (!key || /\s/.test(key)) return null
    entries.push([key, value])
    if (entries.length > PUSH_FACTS_MAX_ENTRIES) return null
  }
  return entries
}

/** The push facts of the repository at `dir`, or null when they cannot be read (see the module note). Never throws. */
export async function gatherPushFacts(dir: string, opts: PushFactsOptions = {}): Promise<PushFacts | null> {
  try {
    const bin = opts.gitBin ?? gitExecutable()
    if (!bin || !dir) return null
    const timeoutMs = opts.timeoutMs ?? PUSH_FACTS_TIMEOUT_MS
    const [head, config, realDir] = await Promise.all([
      runGit(bin, HOSTILE_CONFIG_OVERRIDES, ['symbolic-ref', '--quiet', 'HEAD'], dir, timeoutMs),
      runGit(bin, CONFIG_READ_OVERRIDES, ['config', '--null', '--get-regexp', CONFIG_PATTERN], dir, timeoutMs),
      realpath(dir).catch(() => null)
    ])
    if (!realDir) return null
    if (!head || (head.code !== 0 && head.code !== 1)) return null
    if (!config || (config.code !== 0 && config.code !== 1)) return null
    let branch: string | null = null
    if (head.code === 0) {
      const m = /^refs\/heads\/(\S+)\s*$/.exec(head.out)
      if (!m) return null
      branch = m[1]
    }
    const entries = config.code === 1 ? [] : parseConfigNull(config.out)
    if (!entries) return null
    return { dir, realDir, config: entries, branch }
  } catch {
    return null
  }
}
