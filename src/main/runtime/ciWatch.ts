import { tmpdir } from 'node:os'
import { defaultRun, ghEnv, parseRepoSource, RepoCloneService, type RunFn } from '../repoClone'
import { ROOT_AGENT_ID, type RuntimeContext } from './types'

const pending = new Set(['queued', 'in_progress', 'waiting', 'pending', 'requested'])
const conclusions = new Set(['success', 'failure', 'cancelled', 'skipped', 'timed_out', 'action_required', 'neutral', 'stale', 'startup_failure'])

/** Only fixed status words leave the harness. Never forward process output, job names or logs. */
export function ciPoll(gh: string, repo: string, runId: number, sha: string, run: RunFn = defaultRun) {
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
      return ++errors >= 3 ? 'Status unknown after three failed checks. Verify GitHub CLI access.' : undefined
    }
    errors = 0
    if (row.databaseId !== runId || row.headSha !== sha) return 'Run ID or commit mismatch. Status unknown.'
    if (pending.has(row.status)) return undefined
    if (row.status === 'completed' && conclusions.has(row.conclusion)) return 'Completed with conclusion ' + row.conclusion + '.'
    return 'Unknown workflow status. Verify on GitHub.'
  }
}

export async function prepareCiWatch(ctx: RuntimeContext, repo: string, runId: number, sha: string) {
  // Approve the exact repository shown on the card. Never discover a repository through local Git metadata.
  const source = parseRepoSource('https://github.com/' + repo)
  if (!source.ok || !source.canFork || source.host !== 'github.com' || source.owner + '/' + source.repo !== repo)
    return 'CI watch needs a GitHub.com owner/repository.'
  const decision = await ctx.requestPermission({
    agentId: ROOT_AGENT_ID,
    toolName: 'mcp__orgai__watch_ci',
    input: { repo, runId, sha },
    summary: 'Use local gh to read GitHub Actions run ' + runId + ' on ' + repo + ' every 30 seconds for up to two hours?'
  })
  if (decision.behavior !== 'allow') return 'CI watch declined.'
  const gh = await new RepoCloneService({ dataDir: tmpdir() }).resolveBinary('gh')
  if (!gh) return 'CI watch needs GitHub CLI on PATH.'
  return ciPoll(gh, repo, runId, sha)
}
