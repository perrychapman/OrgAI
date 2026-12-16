import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { lstatSync, realpathSync } from 'node:fs'
import { usablePath } from '../capabilities/paths'
import { readRegularCapped } from '../outputs/paths'
import { defaultRun, ghEnv, gitEnv, parseRepoSource, RepoCloneService, type RunFn } from '../repoClone'
import { gitExecutable } from '../host/systemBinaries'
import type { CiWatchStatus } from '@shared/types'
import type { RuntimeContext } from './types'

type State = CiWatchStatus['state']

const pending = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested'])
const conclusions = new Set(['success', 'failure', 'cancelled', 'skipped', 'timed_out', 'action_required', 'neutral', 'stale', 'startup_failure'])

/** Only fixed status words leave the harness. Never forward process output, job names or logs. */
export function ciPoll(gh: string, repo: string, runId: number, sha: string, run: RunFn = defaultRun, report?: (state: State) => void) {
  let errors = 0
  return async (signal: AbortSignal): Promise<string | undefined> => {
    const result = await run(gh, [
      'run', 'view', String(runId), '--repo', 'github.com/' + repo, '--json', 'databaseId,headSha,status,conclusion'
    ], { cwd: tmpdir(), env: ghEnv(process.env), timeoutMs: 15_000, signal })
    let row
    try {
      if (result.code === 0) row = JSON.parse(result.stdout)
    } catch {
      // Treat truncated JSON like a failed read. Never relay the parser's input.
    }
    if (!row || typeof row.databaseId !== 'number' || typeof row.headSha !== 'string' || typeof row.status !== 'string' ||
        (row.status === 'completed' && (typeof row.conclusion !== 'string' || !row.conclusion))) {
      if (++errors >= 3) return 'Status unknown after three failed checks. Verify GitHub CLI access.'
      report?.('retrying')
      return undefined
    }
    errors = 0
    if (row.databaseId !== runId || row.headSha !== sha) return 'Run ID or commit mismatch. Status unknown.'
    if (pending.has(row.status)) {
      report?.(row.status === 'in_progress' ? 'running' : 'queued')
      return undefined
    }
    if (row.status === 'completed' && conclusions.has(row.conclusion)) {
      report?.(row.conclusion)
      return 'Completed with conclusion ' + row.conclusion + '.'
    }
    return 'Unknown workflow status. Verify on GitHub.'
  }
}

/** Snapshot only the selected folder's origin. Ignore parent repositories, includes and URL rewrites. */
export async function projectCiOrigin(path: string): Promise<string | undefined> {
  try {
    if (!usablePath(path) || realpathSync.native(path) !== path) return
    const dir = join(path, '.git')
    const file = join(dir, 'config')
    if (!lstatSync(dir).isDirectory() || realpathSync.native(dir) !== dir) return
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1 || realpathSync.native(file) !== file) return
    const config = readRegularCapped(file, 256 * 1024, stat)
    // Parse the pinned bytes only. Git must never discover or open project metadata itself.
    const git = gitExecutable()
    if (!git) return
    const origin = await new Promise<string>((resolve) => {
      const child = execFile(git, ['config', '--file', '-', '--no-includes', '--get-all', 'remote.origin.url'],
        { cwd: tmpdir(), env: gitEnv(process.env), windowsHide: true, timeout: 3000, maxBuffer: 4096, encoding: 'utf8' },
        (error, stdout) => resolve(error ? '' : stdout))
      child.stdin?.on('error', () => resolve(''))
      child.stdin?.end(config)
    })
    return /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?(?:\r?\n)?$/i.exec(origin)?.[1].toLowerCase()
  } catch {
    return undefined
  }
}

export async function prepareCiWatch(ctx: RuntimeContext, repo: string, runId: number, sha: string) {
  // Only a canonical github.com repository and a pinned workflow are eligible.
  const source = parseRepoSource('https://github.com/' + repo)
  if (!source.ok || !source.canFork || source.host !== 'github.com' || source.owner + '/' + source.repo !== repo)
    return 'CI watch needs a GitHub.com owner/repository.'
  if (!ctx.publishCi || (await ctx.ciOrigin) !== repo.toLowerCase()) return 'CI watch requires the project’s GitHub origin.'
  const gh = await new RepoCloneService({ dataDir: tmpdir() }).resolveBinary('gh')
  if (!gh) return 'CI watch needs GitHub CLI on PATH.'
  let last: State | undefined
  const report = (state: State) => {
    if (state === last || (last && !['watching', 'running', 'queued', 'retrying'].includes(last))) return
    last = state
    ctx.publishCi?.({ repo, runId, sha, state })
  }
  const poll = ciPoll(gh, repo, runId, sha, defaultRun, report)
  return Object.assign(poll, { report })
}
