import { tmpdir } from 'node:os'
import { defaultRun, ghEnv, parseRepoSource, RepoCloneService, type RunFn } from '../repoClone'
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

export async function prepareCiWatch(ctx: RuntimeContext, repo: string, runId: number, sha: string) {
  // Only a canonical github.com repository and a pinned workflow are eligible.
  const source = parseRepoSource('https://github.com/' + repo)
  if (!source.ok || !source.canFork || source.host !== 'github.com' || source.owner + '/' + source.repo !== repo)
    return 'CI watch needs a GitHub.com owner/repository.'
  const gh = await new RepoCloneService({ dataDir: tmpdir() }).resolveBinary('gh')
  if (!gh) return 'CI watch needs GitHub CLI on PATH.'
  let last: State | undefined
  const report = (state: State) => {
    if (state === last || (last && !['watching', 'running', 'queued', 'retrying'].includes(last))) return
    last = state
    ctx.emit({ type: 'run.ci', runId: ctx.run.id, watch: { repo, runId, sha, state } })
  }
  const poll = ciPoll(gh, repo, runId, sha, defaultRun, report)
  return Object.assign(poll, { report })
}
