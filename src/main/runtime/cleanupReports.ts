import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { isValidBranchName, REPORT_BRANCH_PREFIX } from './branchNames'
import { pathKey } from './repoLock'
import type { Project } from '@shared/types'
import {
  agentCopyLocationRefusal, COPY_STATUS_ARGS, defaultBranchNames, gitGuarded as guarded, GIT_NULL_FILE, hasPlainGitDir, listWorktreeEntries,
  MERGED_COPY_MIN_IDLE_MS, sameBranchName, unfinishedGitStateRefusal, withRepoLock, readOnlyGitEnv, removeWorktree, safeCleanupTree
} from './worktrees'

// Replacement objects and legacy grafts are independent ways to forge a merge relationship.
function gitGuarded(root: string, args: string[], opts: Parameters<typeof guarded>[2] = {}) {
  return guarded(root, args, { ...opts, env: { ...opts.env, GIT_GRAFT_FILE: GIT_NULL_FILE } })
}

interface Candidate {
  branch: string
  tip: string
  copy?: string
}

/** Pin both sides of the worktree link before asking Git about the copy. Never run a repository filter. */
async function cleanCopy(root: string, copy: string, branch: string, tip: string): Promise<boolean> {
  try {
    const link = join(copy, '.git')
    const file = lstatSync(link)
    if (!file.isFile() || file.nlink !== 1 || file.size > 4096) return false
    const dir = /^gitdir: (.+)$/.exec(readFileSync(link, 'utf8').trim())?.[1]
    const parent = join(root, '.git', 'worktrees')
    if (!dir || !isAbsolute(dir) || resolve(dirname(dir)) !== parent || realpathSync.native(dir) !== resolve(dir)) return false
    if (!safeCleanupTree(dir)) return false
    for (const name of ['commondir', 'gitdir', 'HEAD', 'index']) {
      const stat = lstatSync(join(dir, name))
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > (name === 'index' ? 32 * 1024 * 1024 : 4096)) return false
    }
    if (readFileSync(join(dir, 'commondir'), 'utf8').trim() !== '../..' ||
        pathKey(readFileSync(join(dir, 'gitdir'), 'utf8').trim()) !== pathKey(link) ||
        readFileSync(join(dir, 'HEAD'), 'utf8').trim() !== 'ref: refs/heads/' + branch ||
        existsSync(join(dir, 'locked')) || existsSync(join(dir, 'config.worktree')) || existsSync(join(root, '.git', 'config.worktree'))) return false
    const opts = { neutral: true, env: { ...readOnlyGitEnv(root), GIT_DIR: dir, GIT_WORK_TREE: copy } }
    const config = await gitGuarded(root, ['config', '--name-only', '--null', '--includes', '--list'], opts)
    if (!config.ok || config.out.split('\0').some(k => /^(filter\.|extensions\.worktreeconfig$|include(if)?\.|core\.worktree$)/i.test(k))) return false
    const head = await gitGuarded(root, ['rev-parse', '--verify', 'HEAD'], opts)
    if (!head.ok || head.out !== tip) return false
    // Only ordinary cached entries. Lowercase tags hide edits via assume-unchanged, S via skip-worktree.
    const files = await gitGuarded(root, ['ls-files', '-v', '-z'], { ...opts, maxBuffer: 8 * 1024 * 1024 })
    if (!files.ok || files.out.split('\0').some(line => line && !line.startsWith('H '))) return false
    const status = await gitGuarded(root, ['--no-optional-locks', ...COPY_STATUS_ARGS, '--ignored'], opts)
    return status.ok && !status.out && safeCleanupTree(dir)
  } catch {
    return false
  }
}

/** Only ordinary local report refs. A missing reflog is insufficient evidence of age. */
async function scan(root: string, main: string | undefined, unused: (branch: string) => boolean, now: number, only?: string): Promise<Candidate[]> {
  if (!hasPlainGitDir(root)) return []
  const entries = await listWorktreeEntries(root)
  if (!entries?.length || resolve(entries[0].path) !== resolve(root)) return []
  const origin = await gitGuarded(root, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'])
  const integration = main?.trim() || (origin.ok ? origin.out.replace(/^refs\/remotes\/origin\//, '') : 'main')
  if (!isValidBranchName(integration)) return []
  const protectedNames = [...await defaultBranchNames(root), integration]
  const refs = await gitGuarded(root, ['for-each-ref', '--merged=refs/heads/' + integration, '--sort=committerdate',
    '--format=%(refname:strip=2) %(objectname) %(committerdate:unix) %(upstream)', 'refs/heads/' + (only ?? REPORT_BRANCH_PREFIX + '*')])
  if (!refs.ok) return []
  const result: Candidate[] = []
  for (const line of refs.out.split(/\r?\n/)) {
    const [branch, tip, date, upstream] = line.split(' ')
    if (!/^worktree-agent-[a-zA-Z0-9_-]{1,100}$/.test(branch) || upstream || (only && branch !== only)) continue
    if (!/^[a-f0-9]{40,64}$/.test(tip) || !(now - Number(date) * 1000 >= MERGED_COPY_MIN_IDLE_MS)) continue
    if (protectedNames.some(n => sameBranchName(n, branch)) || !unused(branch)) continue
    const recent = await gitGuarded(root, ['reflog', 'show', '-1', '--date=unix', '--format=%gD', 'refs/heads/' + branch])
    const changed = recent.ok && /@\{(\d+)\}$/.exec(recent.out)
    if (!changed || now - Number(changed[1]) * 1000 < MERGED_COPY_MIN_IDLE_MS) continue
    // Require both the saved integration branch and this checkout to contain the tip before moving any copy.
    if (!(await gitGuarded(root, ['merge-base', '--is-ancestor', tip, 'HEAD'])).ok) continue
    const copies = entries.filter(e => e.branch && sameBranchName(e.branch, branch))
    const entry = copies[0]
    if (entry) {
      if (copies.length !== 1 || entry === entries[0] || entry.locked !== undefined || entry.branch !== branch) continue
      if (basename(entry.path) !== branch.slice('worktree-'.length) || agentCopyLocationRefusal(entry.path, { anchors: [root] })) continue
      const st = lstatSync(entry.path, { throwIfNoEntry: false })
      if (!st?.isDirectory() || st.isSymbolicLink() || now - st.mtimeMs < MERGED_COPY_MIN_IDLE_MS) continue
      if (!safeCleanupTree(entry.path) || !await cleanCopy(root, entry.path, branch, tip)) continue
      if (await unfinishedGitStateRefusal([root, entry.path], 'keep report')) continue
    }
    result.push({ branch, tip, copy: entry?.path })
    if (result.length >= 12) break
  }
  return result
}

/** The caller supplies the saved project, never an agent-selected directory or git argument. */
export async function cleanupReports(
  project: Pick<Project, 'path' | 'mainBranch'>,
  action: 'preview' | 'remove',
  unused: (branch: string) => boolean,
  approve: (branches: string[]) => Promise<boolean>,
  now = Date.now()
): Promise<string> {
  const root = realpathSync.native(project.path)
  const candidates = await scan(root, project.mainBranch, unused, now)
  if (!candidates.length) return 'No eligible stale report branches found.'
  if (action === 'preview') return 'Merged local reports idle for at least 24 hours (up to 12):\n' +
    candidates.map(c => c.branch + (c.copy ? ' with clean worktree' : ' branch only')).join('\n')
  if (!await approve(candidates.map(c => c.copy ? c.branch + ' and ' + c.copy : c.branch))) return 'DENIED: no cleanup performed.'
  const results: string[] = []
  for (const item of candidates) {
    const { branch, tip, copy } = item
    const outcome = await withRepoLock(root, async () => {
      if (realpathSync.native(project.path) !== root) return 'kept (project changed)'
      const [fresh] = await scan(root, project.mainBranch, unused, now, branch)
      if (!fresh || fresh.tip !== tip || fresh.copy !== copy || !unused(branch)) return 'kept (changed or in use)'
      if (await unfinishedGitStateRefusal([root], 'keep report')) return 'kept (unfinished Git operation)'
      // No force and no orphan sweep. Git enforces its own lock, cleanliness and merged checks too.
      if (copy) {
        const removal = await removeWorktree(root, copy, { strict: {
          branch, clean: async path => await cleanCopy(root, path, branch, tip) && unused(branch)
        } })
        if (!removal.removed) return removal.error?.startsWith('Inspect the aside') ? removal.error : 'kept (worktree changed or Git refused)'
      }
      const current = await gitGuarded(root, ['rev-parse', '--verify', 'refs/heads/' + branch])
      if (current.ok && current.out === tip && unused(branch) && (await gitGuarded(root, ['branch', '-d', '--', branch])).ok) return 'removed'
      return copy ? 'copy removed, branch kept' : 'branch kept'
    })
    results.push(branch + ': ' + outcome)
  }
  return results.join('\n')
}
