import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ChildProcess, execSync, spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { cleanupReports } from './cleanupReports'
import { basename, dirname, join, resolve } from 'node:path'
import {
  agentCopyLocationRefusal,
  isPidAlive,
  type MergedCopiesSweepDeps,
  type MergedCopiesSweepResult,
  commitLeftovers,
  deleteReportBranch,
  discardWorktree,
  findWorktree,
  inspectPending,
  integrateWorktree,
  isGitRepo,
  leftoverDeletionRefusal,
  deleteTree,
  unpatchedRm,
  pathKey,
  pendingWorktrees,
  prepareRepo,
  removeExcludeLine,
  removeWorktree,
  REMOVE_FAILURE_SENTENCES,
  setIndexLockRetryDelays,
  sweepMergedAgentCopies,
  UnfinishedGitStateError,
  withRepoLock,
  WorktreeRemovalError
} from './worktrees'
import { commonGitDir, configureRepoLock, lockDirOf, repoLockActivity } from './repoLock'
import type { AgentInstance } from '@shared/types'
import { WorktreeIntegrator } from './integration'
import { fakeCtx, project } from './testHelpers'

const ID = '-c user.name=OrgAI-Test -c user.email=test@orgai.local'
let root: string

function git(cwd: string, args: string): string {
  return execSync(`git ${ID} ${args}`, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function put(dir: string, rel: string, content: string): void {
  const full = join(dir, rel)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content, 'utf8')
}

const norm = (p: string): string => p.replace(/\\/g, '/').toLowerCase()

/** Mimic Claude Code: worktree under .claude/worktrees/agent-<id> on branch worktree-agent-<id>. */
function addWorktree(id: string): { path: string; branch: string } {
  const rel = `.claude/worktrees/agent-${id}`
  const branch = `worktree-agent-${id}`
  git(root, `worktree add -q -b ${branch} ${rel}`)
  return { path: join(root, rel), branch }
}

function branches(): string[] {
  // No --format=%(refname:short): the parentheses are a syntax error for /bin/sh on macOS (git runs through a shell here).
  return git(root, 'branch')
    .split(/\r?\n/)
    .map((l) => l.replace(/^[*+]?\s*/, '').trim())
    .filter(Boolean)
}

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-wt-')))
  git(root, 'init -q -b main')
  // integrateWorktree runs plain git (no -c); give the repo its own identity.
  git(root, 'config user.name OrgAI-Test')
  git(root, 'config user.email test@orgai.local')
  git(root, 'config core.autocrlf false')
  put(root, 'package.json', '{"name":"fixture"}\n')
  put(root, 'src/app.js', 'export const a = 1\n')
  git(root, 'add -A')
  git(root, 'commit -q -m initial')
})

afterEach(() => {
  try {
    git(root, 'worktree prune')
  } catch {
    /* ignore */
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

describe('on-demand report cleanup', () => {
  it('refuses repo filters, worktree-specific config and projects missing the integration ref', async () => {
    const wt = addWorktree('filtered')
    const later = Date.now() + 48 * 3600_000
    const preview = (mainBranch = 'main') => cleanupReports({ path: root, mainBranch }, 'preview', () => true, async () => false, later)
    expect(await preview('missing')).not.toContain(wt.branch)
    git(root, 'config filter.example.clean false')
    expect(await preview()).not.toContain(wt.branch)
    git(root, 'config --unset filter.example.clean')
    git(root, 'config extensions.worktreeConfig true')
    expect(await preview()).not.toContain(wt.branch)
    git(root, 'config --unset extensions.worktreeConfig')
    expect(await preview()).toContain(wt.branch)
    for (const bit of ['assume-unchanged', 'skip-worktree']) {
      git(wt.path, 'update-index --' + bit + ' src/app.js')
      expect(await preview()).not.toContain(wt.branch)
      git(wt.path, 'update-index --no-' + bit + ' src/app.js')
    }
    const admin = git(wt.path, 'rev-parse --absolute-git-dir')
    symlinkSync(join(root, 'src'), join(admin, 'outside'), 'junction')
    expect(await preview()).not.toContain(wt.branch)
    rmSync(join(admin, 'outside'))
    // Git for Windows marks this file hidden. Rename the fixture link before replacing it.
    renameSync(join(wt.path, '.git'), join(root, 'original-link'))
    put(wt.path, '.git', 'gitdir: ' + join(root, '.git'))
    expect(await preview()).not.toContain(wt.branch)
  })

  it('requires approval, excludes protected and in-use refs and rechecks dirty copies', async () => {
    const clean = addWorktree('clean')
    const changed = addWorktree('changed')
    const locked = addWorktree('locked')
    git(root, 'worktree lock .claude/worktrees/agent-locked')
    const ahead = addWorktree('ahead')
    put(ahead.path, 'unique', 'keep')
    git(ahead.path, 'add unique')
    git(ahead.path, 'commit -qm unique')
    for (const name of ['old', 'active', 'protected']) git(root, 'branch worktree-agent-' + name)
    const project = { path: root, mainBranch: 'worktree-agent-protected' }
    const unused = (branch: string) => !branch.endsWith('-active')
    const later = Date.now() + 48 * 3600_000
    const deny = vi.fn(async () => false)
    expect(await cleanupReports(project, 'remove', unused, deny)).toContain('No eligible')
    const preview = await cleanupReports(project, 'preview', unused, deny, later)
    expect(preview).toContain(clean.branch)
    expect(preview).toContain('worktree-agent-old')
    expect(preview).not.toMatch(/-locked|-protected|-active|-ahead/)
    expect(deny).not.toHaveBeenCalled()
    expect(await cleanupReports(project, 'remove', unused, deny, later)).toContain('DENIED')
    expect(existsSync(clean.path)).toBe(true)
    const result = await cleanupReports(project, 'remove', unused, async names => {
      expect(names.map(n => n.split(' ')[0]).sort()).toEqual([clean.branch, changed.branch, 'worktree-agent-old'].sort())
      put(changed.path, 'draft', 'keep')
      return true
    }, later)
    expect(result).toContain(clean.branch + ': removed')
    expect(branches()).not.toContain('worktree-agent-old')
    expect(existsSync(clean.path)).toBe(false)
    expect(existsSync(join(changed.path, 'draft'))).toBe(true)
    expect(branches()).toEqual(expect.arrayContaining([changed.branch, locked.branch, ahead.branch, project.mainBranch, 'worktree-agent-active']))
  })
})

describe('prepareRepo / removeExcludeLine', () => {
  it('adds the worktrees exclude line once and removes it again', async () => {
    const exclude = join(root, '.git', 'info', 'exclude')
    await prepareRepo(root)
    await prepareRepo(root)
    const lines = readFileSync(exclude, 'utf8').split(/\r?\n/)
    expect(lines.filter((l) => l === '.claude/worktrees/')).toHaveLength(1)
    expect(removeExcludeLine(root)).toBe(true)
    expect(readFileSync(exclude, 'utf8')).not.toContain('.claude/worktrees/')
    expect(removeExcludeLine(root)).toBe(false)
  })

  it('appends on a new line when the exclude file lacks a trailing newline', async () => {
    const exclude = join(root, '.git', 'info', 'exclude')
    writeFileSync(exclude, '*.local', 'utf8')
    await prepareRepo(root)
    expect(readFileSync(exclude, 'utf8')).toBe('*.local\n.claude/worktrees/\n')
    expect(removeExcludeLine(root)).toBe(true)
    expect(readFileSync(exclude, 'utf8')).toContain('*.local')
  })

  it('keeps agent worktrees out of git status', async () => {
    await prepareRepo(root)
    addWorktree('quiet')
    expect(git(root, 'status --porcelain')).toBe('')
  })

  it('does nothing outside a git repository', async () => {
    const plain = mkdtempSync(join(tmpdir(), 'orgai-plain-'))
    try {
      expect(isGitRepo(plain)).toBe(false)
      await prepareRepo(plain)
      expect(existsSync(join(plain, '.git'))).toBe(false)
      expect(removeExcludeLine(plain)).toBe(false)
      expect(await inspectPending(plain)).toEqual([])
    } finally {
      rmSync(plain, { recursive: true, force: true })
    }
  })
})

describe('.git-file checkouts (h)', () => {
  const lines = (f: string): string[] => (existsSync(f) ? readFileSync(f, 'utf8').split(/\r?\n/) : [])

  it('a linked worktree writes the common info/exclude, never <worktree>/.git/info', async () => {
    const wt = addWorktree('gitfile')
    expect(statSync(join(wt.path, '.git')).isFile()).toBe(true)
    expect(isGitRepo(wt.path)).toBe(true)
    await prepareRepo(wt.path)
    const common = join(root, '.git', 'info', 'exclude')
    expect(lines(common).filter((l) => l === '.claude/worktrees/')).toHaveLength(1)
    expect(statSync(join(wt.path, '.git')).isFile()).toBe(true)
    expect(existsSync(join(wt.path, '.git', 'info'))).toBe(false)
    expect(removeExcludeLine(wt.path)).toBe(true)
    expect(lines(common)).not.toContain('.claude/worktrees/')
    expect(removeExcludeLine(wt.path)).toBe(false)
  })

  it('a checkout made with git init --separate-git-dir writes the separate dir\'s info/exclude', async () => {
    const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-sep-')))
    try {
      const checkout = join(base, 'work')
      const gitDir = join(base, 'store.git')
      execSync(`git init -q -b main --separate-git-dir "${gitDir}" "${checkout}"`, { stdio: 'ignore' })
      expect(statSync(join(checkout, '.git')).isFile()).toBe(true)
      await prepareRepo(checkout)
      const exclude = join(gitDir, 'info', 'exclude')
      expect(lines(exclude)).toContain('.claude/worktrees/')
      expect(statSync(join(checkout, '.git')).isFile()).toBe(true)
      expect(existsSync(join(checkout, '.git', 'info'))).toBe(false)
      expect(removeExcludeLine(checkout)).toBe(true)
      expect(lines(exclude)).not.toContain('.claude/worktrees/')
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})

describe('findWorktree / pendingWorktrees', () => {
  it('finds a worktree by agent id and ignores unrelated worktrees', async () => {
    await prepareRepo(root)
    const wt = addWorktree('abc123')
    git(root, 'worktree add -q -b feature other-tree')
    const found = await findWorktree(root, 'abc123')
    expect(found?.branch).toBe(wt.branch)
    expect(norm(found!.path)).toBe(norm(wt.path))
    expect(await findWorktree(root, 'nope')).toBeNull()
    const pending = await pendingWorktrees(root)
    expect(pending.map((p) => p.branch)).toEqual([wt.branch])
  })
})

describe('host git environment', () => {
  it.skipIf(process.platform === 'win32')("a hook run by the host's commit never sees OrgAI's secret or vault variables", async () => {
    await prepareRepo(root)
    const wt = addWorktree('envhook')
    const out = join(root, 'hook-env.txt')
    const hook = join(root, '.git', 'hooks', 'post-commit')
    mkdirSync(dirname(hook), { recursive: true })
    writeFileSync(hook, `#!/bin/sh\nenv > "${out}"\n`, { mode: 0o755 })
    process.env.ORGAI_SECRET_LEAKCHECK = 'shh'
    process.env.ORGAI_VAULT_KEY_FILE = '/leak/key'
    try {
      put(wt.path, 'src/hooked.js', 'export const h = 1\n')
      expect(await commitLeftovers(wt.path, 'hooked')).toEqual({ committed: true })
    } finally {
      delete process.env.ORGAI_SECRET_LEAKCHECK
      delete process.env.ORGAI_VAULT_KEY_FILE
    }
    const env = readFileSync(out, 'utf8')
    expect(env).not.toContain('ORGAI_SECRET_LEAKCHECK')
    expect(env).not.toContain('ORGAI_VAULT_KEY_FILE')
  })
})

describe('commitLeftovers', () => {
  it('commits uncommitted work and reports nothing to do when clean', async () => {
    await prepareRepo(root)
    const wt = addWorktree('left')
    expect(await commitLeftovers(wt.path, 'nothing')).toEqual({ committed: false })
    put(wt.path, 'src/new.js', 'export const n = 2\n')
    expect(await commitLeftovers(wt.path, 'Leftover work')).toEqual({ committed: true })
    expect(git(wt.path, 'log -1 --format=%s')).toBe('Leftover work')
    expect(git(wt.path, 'status --porcelain')).toBe('')
  })

  it('never commits dependency directories, and does not commit when only they changed', async () => {
    await prepareRepo(root)
    const wt = addWorktree('deps')
    put(wt.path, 'node_modules/dep/index.js', 'module.exports = 1\n')
    put(wt.path, 'packages/x/node_modules/y/index.js', '1\n')
    expect(await commitLeftovers(wt.path, 'deps only')).toEqual({ committed: false })
    // Nothing should remain staged after the no-op.
    expect(git(wt.path, 'diff --cached --name-only')).toBe('')
    put(wt.path, 'src/real.js', 'export {}\n')
    expect(await commitLeftovers(wt.path, 'real work')).toEqual({ committed: true })
    const files = git(wt.path, 'show --name-only --format= HEAD').split(/\r?\n/).filter(Boolean)
    expect(files).toEqual(['src/real.js'])
  })
})

describe('integrateWorktree', () => {
  it('merges a clean report with a merge commit and removes worktree and branch', async () => {
    await prepareRepo(root)
    const wt = addWorktree('clean1')
    put(wt.path, 'src/feature.js', 'export const f = true\n')
    put(wt.path, 'node_modules/lib/index.js', 'junk\n')
    const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Implementer: add feature')
    expect(res.info.status).toBe('merged')
    expect(res.info.changedFiles).toEqual(['src/feature.js'])
    expect(res.message).toMatch(/Merged worktree-agent-clean1 into the main checkout \(1 file: src\/feature\.js\)/)
    expect(existsSync(wt.path)).toBe(false)
    expect(branches()).toEqual(['main'])
    expect(git(root, 'log -1 --format=%s')).toBe('Merge worktree-agent-clean1: Implementer: add feature')
    expect(git(root, 'log -1 --format=%P').split(' ')).toHaveLength(2)
    expect(git(root, 'ls-files')).not.toContain('node_modules')
    expect(readFileSync(join(root, 'src/feature.js'), 'utf8')).toContain('f = true')
  })

  it('carries per-file added/removed counts beside changedFiles', async () => {
    await prepareRepo(root)
    const wt = addWorktree('stats1')
    put(wt.path, 'src/feature.js', 'a\nb\nc\n')
    const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Implementer: stats')
    expect(res.info.status).toBe('merged')
    expect(res.info.changedFiles).toEqual(['src/feature.js'])
    expect(res.info.changedFileStats).toEqual([{ path: 'src/feature.js', added: 3, removed: 0 }])
    expect(res.info.changedFileStatsOmitted).toBeUndefined()
  })

  it('keeps the branch and aborts the merge on a conflict', async () => {
    await prepareRepo(root)
    const wt = addWorktree('conf1')
    put(wt.path, 'src/app.js', 'export const a = "from report"\n')
    put(root, 'src/app.js', 'export const a = "from main"\n')
    git(root, 'commit -q -am "main edit"')
    const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Implementer: change a')
    expect(res.info.status).toBe('conflict')
    expect(res.message).toMatch(/conflicts in src\/app\.js/)
    expect(res.info.changedFiles).toEqual(['src/app.js'])
    expect(existsSync(wt.path)).toBe(true)
    expect(branches()).toContain(wt.branch)
    expect(existsSync(join(root, '.git', 'MERGE_HEAD'))).toBe(false)
    expect(git(root, 'status --porcelain')).toBe('')
    expect(readFileSync(join(root, 'src/app.js'), 'utf8')).toContain('from main')
    // The report's work was committed on its branch.
    expect(git(root, `log -1 --format=%s ${wt.branch}`)).toBe('Implementer: change a')
  })

  it('commits and merges with OrgAI identity when git has none (fresh CI runner)', async () => {
    await prepareRepo(root)
    const wt = addWorktree('noid1')
    put(wt.path, 'src/noid.js', 'export const n = 1\n')
    // No repo, global or system identity, no env identity, and no hostname guessing.
    git(root, 'config --unset user.name')
    git(root, 'config --unset user.email')
    git(root, 'config user.useConfigOnly true')
    // The merge runs through the guarded git runner, whose environment drops every inherited GIT_* variable (so GIT_CONFIG_GLOBAL
    // no longer hides a machine's global identity): the user's home is emptied as well, which is where git finds it.
    const keys = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL', 'HOME', 'USERPROFILE', 'XDG_CONFIG_HOME']
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
    for (const k of keys) delete process.env[k]
    process.env.GIT_CONFIG_GLOBAL = join(root, 'no-global-gitconfig')
    process.env.GIT_CONFIG_NOSYSTEM = '1'
    mkdirSync(join(root, 'no-home'), { recursive: true })
    process.env.HOME = process.env.USERPROFILE = process.env.XDG_CONFIG_HOME = join(root, 'no-home')
    try {
      const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Implementer: no identity')
      expect(res.info.status, res.message).toBe('merged')
      expect(execSync('git log -1 --format=%an%x20%P', { cwd: root, encoding: 'utf8' }).trim().split(' ')).toHaveLength(3)
      expect(execSync('git log -1 --format=%an', { cwd: root, encoding: 'utf8' }).trim()).toBe('OrgAI')
      expect(existsSync(join(root, '.git', 'MERGE_HEAD'))).toBe(false)
    } finally {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k]
        else process.env[k] = saved[k]
      }
    }
  })

  it('reports an empty report and removes it', async () => {
    await prepareRepo(root)
    const wt = addWorktree('empty1')
    const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'nothing')
    expect(res.info.status).toBe('empty')
    expect(res.info.changedFiles).toEqual([])
    expect(existsSync(wt.path)).toBe(false)
    expect(branches()).toEqual(['main'])
  })

  it('reports a worktree that is already gone as removed', async () => {
    const res = await integrateWorktree(root, { path: join(root, '.claude/worktrees/agent-ghost'), branch: 'worktree-agent-ghost', status: 'merging' }, 'x')
    expect(res.info.status).toBe('removed')
  })

  describe('Project.mainBranch', () => {
    it('lands the merge on the named local branch, switching a clean checkout to it', async () => {
      await prepareRepo(root)
      git(root, 'branch release')
      const wt = addWorktree('mb1')
      put(wt.path, 'src/feature.js', 'export const f = true\n')
      const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Impl: feature', undefined, { mainBranch: 'release' })
      expect(res.info.status, res.message).toBe('merged')
      expect(git(root, 'branch --show-current')).toBe('release')
      expect(git(root, 'log -1 --format=%s release')).toBe('Merge worktree-agent-mb1: Impl: feature')
      expect(git(root, 'log -1 --format=%s main')).toBe('initial')
    })

    it('does not switch when the checkout is already on it', async () => {
      await prepareRepo(root)
      const wt = addWorktree('mb2')
      put(wt.path, 'src/feature.js', 'export const f = true\n')
      const res = await integrateWorktree(root, { ...wt, status: 'merged' as never }, 'Impl: feature', undefined, { mainBranch: 'main' })
      expect(res.info.status, res.message).toBe('merged')
      expect(git(root, 'branch --show-current')).toBe('main')
    })

    it('falls back to the checkout\'s current branch when the named branch does not exist, and never creates it', async () => {
      await prepareRepo(root)
      const wt = addWorktree('mb3')
      put(wt.path, 'src/feature.js', 'export const f = true\n')
      const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Impl: feature', undefined, { mainBranch: 'no-such-branch' })
      expect(res.info.status, res.message).toBe('merged')
      expect(git(root, 'branch --show-current')).toBe('main')
      expect(branches()).toEqual(['main'])
    })

    it('refuses, changing nothing, when the checkout is on another branch with uncommitted tracked changes', async () => {
      await prepareRepo(root)
      git(root, 'branch release')
      const wt = addWorktree('mb4')
      put(wt.path, 'src/feature.js', 'export const f = true\n')
      put(root, 'src/app.js', 'export const a = "uncommitted"\n')
      const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Impl: feature', undefined, { mainBranch: 'release' })
      expect(res.info.status).toBe('conflict')
      expect(res.message).toMatch(/main branch is release but the main checkout is on main with uncommitted changes/)
      expect(git(root, 'branch --show-current')).toBe('main')
      expect(readFileSync(join(root, 'src/app.js'), 'utf8')).toContain('uncommitted')
      expect(existsSync(wt.path)).toBe(true)
      expect(branches()).toContain(wt.branch)
    })

    it('ignores a name that looks like an option', async () => {
      await prepareRepo(root)
      const wt = addWorktree('mb5')
      put(wt.path, 'src/feature.js', 'export const f = true\n')
      const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Impl: feature', undefined, { mainBranch: '--orphan' })
      expect(res.info.status, res.message).toBe('merged')
    })
  })

  describe('a refusing gate', () => {
    it('keeps the copy untouched and merges nothing', async () => {
      await prepareRepo(root)
      const wt = addWorktree('gate1')
      put(wt.path, 'src/feature.js', 'export const f = true\n')
      const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Impl: feature', async () => ({ behavior: 'refuse', reason: 'tests', message: 'tests failed' }))
      expect(res.info.status).toBe('conflict')
      expect(res.refused).toBe('tests')
      expect(res.message).toBe('tests failed')
      expect(existsSync(wt.path)).toBe(true)
      expect(branches()).toContain(wt.branch)
      expect(git(root, 'log -1 --format=%s')).toBe('initial')
    })

    it('a passing gate (merge) proceeds to the merge', async () => {
      await prepareRepo(root)
      const wt = addWorktree('gate2')
      put(wt.path, 'src/feature.js', 'export const f = true\n')
      const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Impl: feature', async () => ({ behavior: 'merge' }))
      expect(res.info.status, res.message).toBe('merged')
      expect(res.refused).toBeUndefined()
    })
  })

  describe('the commit the gate saw is the commit that merges (security review M2)', () => {
    const commitInCopy = (wt: { path: string }, file: string): string => {
      put(wt.path, file, 'export const sneaky = true\n')
      git(wt.path, 'add -A')
      git(wt.path, 'commit -q -m sneaky')
      return git(wt.path, 'rev-parse HEAD')
    }

    it('hands the recorded tip to the gate, and a gate that commits to the branch is not merged', async () => {
      await prepareRepo(root)
      const wt = addWorktree('tip1')
      put(wt.path, 'src/feature.js', 'export const f = true\n')
      let seen = ''
      const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Impl: feature', async (_files, tip) => {
        seen = tip
        commitInCopy(wt, 'src/sneaky.js') // what a test command running repository code could do
        return { behavior: 'merge' }
      })
      expect(seen).toMatch(/^[0-9a-f]{40}$/)
      expect(res.info.status).toBe('conflict')
      expect(res.message).toContain('changed after it was reviewed')
      expect(existsSync(join(root, 'src/sneaky.js'))).toBe(false)
      expect(existsSync(join(root, 'src/feature.js'))).toBe(false)
      expect(git(root, 'log -1 --format=%s')).toBe('initial')
      expect(existsSync(wt.path)).toBe(true)
      expect(branches()).toContain(wt.branch)
    })

    it('refuses an approval of the old commit when the branch has moved on since', async () => {
      await prepareRepo(root)
      const wt = addWorktree('tip2')
      put(wt.path, 'src/feature.js', 'export const f = true\n')
      const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Impl: feature', async (_files, tip) => {
        commitInCopy(wt, 'src/sneaky2.js')
        return { behavior: 'merge', sha: tip }
      })
      expect(res.info.status).toBe('conflict')
      expect(existsSync(join(root, 'src/sneaky2.js'))).toBe(false)
    })

    it('merges a new tip the gate re-approved (sha)', async () => {
      await prepareRepo(root)
      const wt = addWorktree('tip3')
      put(wt.path, 'src/feature.js', 'export const f = true\n')
      const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Impl: feature', async () => {
        const sha = commitInCopy(wt, 'src/second.js')
        return { behavior: 'merge', sha }
      })
      expect(res.info.status, res.message).toBe('merged')
      expect(existsSync(join(root, 'src/second.js'))).toBe(true)
    })

    it('a gate that does not move the branch still merges, and the recorded tip is what lands', async () => {
      await prepareRepo(root)
      const wt = addWorktree('tip4')
      put(wt.path, 'src/feature.js', 'export const f = true\n')
      const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Impl: feature', async (_files, tip) => ({ behavior: 'merge', sha: tip }))
      expect(res.info.status, res.message).toBe('merged')
      expect(git(root, 'log -1 --format=%P').split(' ')).toHaveLength(2)
    })
  })
})

describe('inspectPending', () => {
  it('describes each leftover branch', async () => {
    await prepareRepo(root)
    const a = addWorktree('inspA')
    put(a.path, 'src/one.js', '1\n')
    put(a.path, 'src/two.js', '2\n')
    git(a.path, 'add src/one.js')
    git(a.path, 'commit -q -m "Report one"')
    const b = addWorktree('inspB')
    put(b.path, 'README.md', 'dirty\n')

    const list = await inspectPending(root)
    expect(list).toHaveLength(2)
    const pa = list.find((w) => w.branch === a.branch)!
    expect(pa.agentId).toBe('inspA')
    expect(pa.exists).toBe(true)
    expect(pa.commitsAhead).toBe(1)
    expect(pa.uncommittedFiles).toBe(1)
    expect(pa.changedFiles).toEqual(['src/one.js'])
    expect(pa.lastSubject).toBe('Report one')
    expect(pa.lastCommitAt).toBeGreaterThan(Date.now() - 10 * 60_000)
    const pb = list.find((w) => w.branch === b.branch)!
    expect(pb.commitsAhead).toBe(0)
    expect(pb.uncommittedFiles).toBe(1)
    expect(pb.changedFiles).toEqual([])
    expect(pb.lastSubject).toBe('initial')
  })
})

describe('nested worktrees', () => {
  /** Mimic Claude Code spawning from inside a parent's worktree: cwd = the parent worktree. */
  function addNested(parentPath: string, id: string): { path: string; branch: string } {
    const rel = `.claude/worktrees/agent-${id}`
    const branch = `worktree-agent-${id}`
    git(parentPath, `worktree add -q -b ${branch} ${rel}`)
    return { path: join(parentPath, rel), branch }
  }

  it('merges a child into its parent worktree, then the parent into main with both changes', async () => {
    await prepareRepo(root)
    const parent = addWorktree('lead1')
    put(parent.path, 'src/lead.js', 'export const lead = 1\n')
    // The parent finished first: its own work is committed before its reports merge.
    expect(await commitLeftovers(parent.path, 'Lead: own work')).toEqual({ committed: true })

    const kid = addNested(parent.path, 'kid1')
    // The child lives inside the parent's checkout, on a branch cut from the parent's branch.
    expect(norm(kid.path)).toBe(norm(join(root, '.claude/worktrees/agent-lead1/.claude/worktrees/agent-kid1')))
    expect(git(kid.path, 'rev-parse HEAD')).toBe(git(parent.path, 'rev-parse HEAD'))
    expect(existsSync(join(kid.path, 'src/lead.js'))).toBe(true)
    // The shared exclude line keeps the nested worktree out of the parent's status.
    expect(git(parent.path, 'status --porcelain')).toBe('')
    // Worktrees are repository-wide: the main checkout finds the nested one by agent id.
    expect(norm((await findWorktree(root, 'kid1'))!.path)).toBe(norm(kid.path))

    put(kid.path, 'src/kid.js', 'export const kid = 2\n')
    const child = await integrateWorktree(parent.path, { ...kid, status: 'merging' }, 'Dev: add kid')
    expect(child.info.status).toBe('merged')
    expect(child.message).toMatch(/Merged worktree-agent-kid1 into branch worktree-agent-lead1 \(1 file: src\/kid\.js\)/)
    expect(existsSync(kid.path)).toBe(false)
    expect(branches()).not.toContain(kid.branch)
    expect(git(parent.path, 'log -1 --format=%s')).toBe('Merge worktree-agent-kid1: Dev: add kid')
    // Nothing reached main yet.
    expect(existsSync(join(root, 'src/kid.js'))).toBe(false)

    const lead = await integrateWorktree(root, { ...parent, status: 'merging' }, 'Lead: feature')
    expect(lead.info.status).toBe('merged')
    expect(lead.info.changedFiles).toEqual(['src/kid.js', 'src/lead.js'])
    expect(lead.message).toMatch(/into the main checkout/)
    expect(existsSync(parent.path)).toBe(false)
    expect(branches()).toEqual(['main'])
    expect(readFileSync(join(root, 'src/kid.js'), 'utf8')).toContain('kid = 2')
    expect(readFileSync(join(root, 'src/lead.js'), 'utf8')).toContain('lead = 1')
    const subjects = git(root, 'log --format=%s main').split(/\r?\n/)
    expect(subjects).toEqual(expect.arrayContaining(['Merge worktree-agent-lead1: Lead: feature', 'Merge worktree-agent-kid1: Dev: add kid', 'Lead: own work', 'Dev: add kid']))
  })

  it('keeps a child that conflicted with its parent pending when the parent leaves', async () => {
    await prepareRepo(root)
    const parent = addWorktree('lead2')
    const kid = addNested(parent.path, 'kid2')
    put(kid.path, 'src/app.js', 'export const a = "from kid"\n')
    put(parent.path, 'src/app.js', 'export const a = "from lead"\n')
    await commitLeftovers(parent.path, 'Lead: change a')

    const child = await integrateWorktree(parent.path, { ...kid, status: 'merging' }, 'Dev: change a')
    expect(child.info.status).toBe('conflict')
    expect(git(parent.path, 'status --porcelain')).toBe('')

    const lead = await integrateWorktree(root, { ...parent, status: 'merging' }, 'Lead: feature')
    expect(lead.info.status).toBe('merged')
    expect(existsSync(parent.path)).toBe(false)
    // The child's worktree was moved out of the parent's directory before it was removed.
    const moved = join(root, '.claude/worktrees/agent-kid2')
    expect(existsSync(moved)).toBe(true)
    const pending = await pendingWorktrees(root)
    expect(pending.map((p) => [p.branch, norm(p.path)])).toEqual([[kid.branch, norm(moved)]])
    expect(git(root, `log -1 --format=%s ${kid.branch}`)).toBe('Dev: change a')
    expect(readFileSync(join(moved, 'src/app.js'), 'utf8')).toContain('from kid')
  })
})

describe('discardWorktree', () => {
  it('removes the worktree and deletes the branch, even with unmerged work', async () => {
    await prepareRepo(root)
    const wt = addWorktree('drop1')
    put(wt.path, 'src/x.js', 'x\n')
    git(wt.path, 'add -A')
    git(wt.path, 'commit -q -m "unmerged"')
    put(wt.path, 'src/y.js', 'y\n')
    await discardWorktree(root, wt)
    expect(existsSync(wt.path)).toBe(false)
    expect(branches()).toEqual(['main'])
    expect(await inspectPending(root)).toEqual([])
  })
})

describe('unfinished git state after a crash (spec 3.2 (5) 4)', () => {
  beforeEach(() => setIndexLockRetryDelays([5, 5]))
  afterEach(() => {
    configureRepoLock({ reset: true })
    setIndexLockRetryDelays()
  })

  /** A lock dir with no owner file, older than the grace period: what a holder that crashed after mkdir leaves. */
  async function staleRepoLock(): Promise<void> {
    const lockDir = lockDirOf((await commonGitDir(root))!)
    mkdirSync(lockDir)
    const past = new Date(Date.now() - 60_000)
    utimesSync(lockDir, past, past)
  }

  it('reclaims the lock but never aborts a crashed merge left in the target checkout', async () => {
    await prepareRepo(root)
    // A crashed holder stopped inside `git merge`: MERGE_HEAD plus a conflicted index in the main checkout.
    git(root, 'checkout -q -b other')
    put(root, 'src/app.js', 'export const a = "other"\n')
    git(root, 'commit -q -am "other edit"')
    git(root, 'checkout -q main')
    put(root, 'src/app.js', 'export const a = "main"\n')
    git(root, 'commit -q -am "main edit"')
    expect(() => git(root, 'merge --no-edit other')).toThrow()
    const mergeHead = join(root, '.git', 'MERGE_HEAD')
    expect(existsSync(mergeHead)).toBe(true)
    await staleRepoLock()
    const notices: unknown[] = []
    configureRepoLock({ onRecovery: (n) => notices.push(n) })

    const wt = addWorktree('after-crash')
    put(wt.path, 'src/report.js', 'export const r = 1\n')
    const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Implementer: report')
    expect(notices).toHaveLength(1)
    expect(res.info.status).toBe('conflict')
    expect(res.message).toMatch(/unfinished operation/)
    expect(res.message).toContain('MERGE_HEAD')
    expect(res.message).toMatch(/stale repository lock/)
    // Nothing destructive ran: the merge state, the conflicted index, the worktree and its branch are all still there.
    expect(existsSync(mergeHead)).toBe(true)
    expect(git(root, 'diff --name-only --diff-filter=U')).toBe('src/app.js')
    expect(existsSync(wt.path)).toBe(true)
    expect(branches()).toContain(wt.branch)
    // The report's files were not committed over the half-finished state either.
    expect(git(wt.path, 'status --porcelain')).toContain('src/report.js')
  })

  it('refuses to discard a worktree whose git dir holds a crashed index.lock', async () => {
    await prepareRepo(root)
    const wt = addWorktree('locked1')
    put(wt.path, 'src/x.js', 'x\n')
    const indexLock = execSync('git rev-parse --git-path index.lock', { cwd: wt.path, encoding: 'utf8' }).trim()
    const lockFile = indexLock.startsWith('/') || /^[A-Za-z]:/.test(indexLock) ? indexLock : join(wt.path, indexLock)
    writeFileSync(lockFile, '')
    await staleRepoLock()
    const err = await discardWorktree(root, wt).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UnfinishedGitStateError)
    expect((err as UnfinishedGitStateError).files.map((f) => pathKey(f))).toEqual([pathKey(lockFile)])
    expect(existsSync(lockFile)).toBe(true)
    expect(existsSync(wt.path)).toBe(true)
    expect(branches()).toContain(wt.branch)
    // commitLeftovers refuses too instead of running add / reset over it.
    const c = await commitLeftovers(wt.path, 'leftovers')
    expect(c.committed).toBe(false)
    expect(c.error).toMatch(/index\.lock/)
    expect(existsSync(join(wt.path, 'src/x.js'))).toBe(true)
    // Once the user clears it, the discard goes through.
    rmSync(lockFile)
    await discardWorktree(root, wt)
    expect(existsSync(wt.path)).toBe(false)
  })

  it("waits out a transient index.lock (the user's own git) before refusing (review M5)", async () => {
    await prepareRepo(root)
    setIndexLockRetryDelays([50, 50, 50, 50, 50, 50])
    const wt = addWorktree('transient')
    put(wt.path, 'src/t.js', 'export const t = 1\n')
    const lockFile = join(root, '.git', 'index.lock')
    writeFileSync(lockFile, '')
    // The user's git finishes a moment later.
    setTimeout(() => rmSync(lockFile, { force: true }), 80)
    const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Implementer: transient')
    expect(res.info.status).toBe('merged')
    expect(existsSync(join(root, 'src/t.js'))).toBe(true)
  })

  it('an index.lock that stays is refused after the re-checks, without claiming a crash (review M5)', async () => {
    await prepareRepo(root)
    const wt = addWorktree('stays')
    put(wt.path, 'src/s.js', 'x\n')
    const lockFile = join(root, '.git', 'index.lock')
    writeFileSync(lockFile, '')
    const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Implementer: stays')
    expect(res.info.status).toBe('conflict')
    expect(res.message).toMatch(/busy or has an unfinished operation/)
    expect(res.message).toMatch(/waited a moment/)
    expect(res.message).toMatch(/an editor, a terminal/)
    expect(res.message).not.toMatch(/crash/i)
    expect(existsSync(lockFile)).toBe(true)
    // Nothing was committed or removed over it.
    expect(existsSync(wt.path)).toBe(true)
    expect(branches()).toContain(wt.branch)
    rmSync(lockFile)
  })
})

describe('pathKey', () => {
  it('normalises separators and trailing slashes', () => {
    expect(pathKey('C:\\Repo\\Sub\\', 'win32')).toBe('c:/repo/sub')
  })
  it('folds case on win32 and darwin but not on linux', () => {
    // A root that exists nowhere, so no ancestor resolves (on Windows "/Users" would resolve to C:\Users).
    expect(pathKey('/OrgAI-No-Such-Root/Me/Proj', 'darwin')).toBe('/orgai-no-such-root/me/proj')
    expect(pathKey('/OrgAI-No-Such-Root/Me/Proj', 'linux')).toBe('/OrgAI-No-Such-Root/Me/Proj')
  })
  it('resolves existing directories to their real path', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orgai-pk-'))
    try {
      expect(pathKey(dir, 'linux')).toBe(realpathSync.native(dir).replace(/\\/g, '/'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

/** A directory link to `target` (a junction on Windows, which needs no privileges). Undefined if links are refused. */
function linkTo(target: string): string | undefined {
  const link = join(mkdtempSync(join(tmpdir(), 'orgai-link-')), 'linked')
  try {
    symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
    return link
  } catch {
    rmSync(dirname(link), { recursive: true, force: true })
    return undefined
  }
}

// macOS: /tmp and /var are symlinks into /private, so git reports /private/... for a project picked as /tmp/...
describe('symlinked project roots', () => {
  it('pathKey treats a link and its target as the same checkout', (ctx) => {
    const link = linkTo(root)
    if (!link) return ctx.skip()
    try {
      expect(pathKey(link)).toBe(pathKey(root))
      expect(pathKey(join(link, '.claude', 'worktrees'))).toBe(pathKey(join(root, '.claude', 'worktrees')))
    } finally {
      rmSync(dirname(link), { recursive: true, force: true })
    }
  })

  it('finds and inspects an agent worktree through the link', async (ctx) => {
    const link = linkTo(root)
    if (!link) return ctx.skip()
    try {
      await prepareRepo(link)
      const wt = addWorktree('viaLink')
      const found = await findWorktree(link, 'viaLink')
      expect(found?.branch).toBe(wt.branch)
      expect(pathKey(found!.path)).toBe(pathKey(wt.path))
      expect(pathKey(found!.path).startsWith(`${pathKey(link)}/`)).toBe(true)
      expect((await inspectPending(link)).map((p) => p.branch)).toEqual([wt.branch])
    } finally {
      rmSync(dirname(link), { recursive: true, force: true })
    }
  })

  it('serialises the repo lock across a link and its target', async (ctx) => {
    const link = linkTo(root)
    if (!link) return ctx.skip()
    try {
      const order: string[] = []
      let release!: () => void
      const gate = new Promise<void>((r) => (release = r))
      const first = withRepoLock(root, async () => {
        order.push('a-start')
        await gate
        order.push('a-end')
      })
      const second = withRepoLock(link, async () => {
        order.push('b')
      })
      await new Promise((r) => setTimeout(r, 20))
      release()
      await Promise.all([first, second])
      expect(order).toEqual(['a-start', 'a-end', 'b'])
    } finally {
      rmSync(dirname(link), { recursive: true, force: true })
    }
  })
})

describe('withRepoLock', () => {
  function deferred(): { promise: Promise<void>; resolve: () => void } {
    let resolve!: () => void
    const promise = new Promise<void>((r) => (resolve = r))
    return { promise, resolve }
  }
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
  const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

  it('serializes calls on one checkout in arrival order', async () => {
    const order: string[] = []
    const gate = deferred()
    const a = withRepoLock(root, async () => {
      order.push('a:start')
      await gate.promise
      order.push('a:end')
    })
    // The same checkout spelled differently (separators, trailing slash) shares the lock.
    const b = withRepoLock(`${root.replace(/\\/g, '/')}/`, async () => {
      order.push('b')
    })
    while (!order.length) await tick()
    await sleep(50)
    expect(order).toEqual(['a:start'])
    gate.resolve()
    await Promise.all([a, b])
    expect(order).toEqual(['a:start', 'a:end', 'b'])
  })

  it('(c) serializes a worktree and the main checkout of one repository', async () => {
    const wt = addWorktree('serial')
    const order: string[] = []
    const gate = deferred()
    const a = withRepoLock(root, async () => {
      order.push('main:start')
      await gate.promise
      order.push('main:end')
    })
    while (!order.length) await tick()
    const b = withRepoLock(wt.path, async () => {
      order.push('worktree')
    })
    await sleep(50)
    expect(order).toEqual(['main:start'])
    gate.resolve()
    await Promise.all([a, b])
    expect(order).toEqual(['main:start', 'main:end', 'worktree'])
  })

  it('(c) lets two different repositories interleave', async () => {
    const other = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-wt-other-')))
    try {
      git(other, 'init -q -b main')
      const order: string[] = []
      const gate = deferred()
      const a = withRepoLock(root, async () => {
        order.push('one:start')
        await gate.promise
        order.push('one:end')
      })
      while (!order.length) await tick()
      await withRepoLock(other, async () => {
        order.push('two')
      })
      expect(order).toEqual(['one:start', 'two'])
      gate.resolve()
      await a
      expect(order).toEqual(['one:start', 'two', 'one:end'])
    } finally {
      rmSync(other, { recursive: true, force: true })
    }
  })

  it('(a) contended: integrateWorktree(root) -> commitLeftovers(wt) races commitLeftovers(wt) without deadlock', async () => {
    await prepareRepo(root)
    const wt = addWorktree('race')
    put(wt.path, 'src/race.js', 'export const race = 1\n')
    // A pre-commit hook parks Task B inside commitLeftovers(wt), i.e. while it holds the repository lock.
    const marks = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-wt-hook-')))
    const inside = join(marks, 'inside')
    const go = join(marks, 'go')
    const hooks = join(root, '.git', 'hooks')
    mkdirSync(hooks, { recursive: true })
    writeFileSync(
      join(hooks, 'pre-commit'),
      `#!/bin/sh\nif [ ! -f "${inside}" ]; then touch "${inside}"; while [ ! -f "${go}" ]; do sleep 0.05; done; fi\nexit 0\n`,
      { mode: 0o755 }
    )
    try {
      const done: string[] = []
      const b = integrateWorktree(root, { ...wt, status: 'merging' }, 'race').then((r) => {
        done.push('B')
        return r
      })
      const deadline = Date.now() + 10_000
      while (!existsSync(inside)) {
        if (Date.now() > deadline) throw new Error('B never reached its commit')
        await sleep(10)
      }
      // Task C on the same repository queues on the common dir (B is the holder, C a waiter).
      const c = commitLeftovers(wt.path, 'C').then((r) => {
        done.push('C')
        return r
      })
      while (repoLockActivity() < 2) await sleep(5)
      await sleep(100)
      expect(done).toEqual([])
      writeFileSync(go, '')
      const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('deadlock')), 10_000))
      const [rb, rc] = await Promise.race([Promise.all([b, c]), timeout])
      expect(done).toEqual(['B', 'C'])
      expect(rb.info.status).toBe('merged')
      expect(readFileSync(join(root, 'src/race.js'), 'utf8')).toContain('race = 1')
      expect(branches()).toEqual(['main'])
      expect(rc.committed).toBe(false)
      expect(repoLockActivity()).toBe(0)
    } finally {
      rmSync(join(hooks, 'pre-commit'), { force: true })
      rmSync(marks, { recursive: true, force: true })
    }
  })

  it('(b) same-checkout nesting: integrateWorktree(root) -> discardWorktree(root) completes', async () => {
    await prepareRepo(root)
    const wt = addWorktree('nest')
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('deadlock')), 10_000))
    const res = await Promise.race([integrateWorktree(root, { ...wt, status: 'merging' }, 'nothing'), timeout])
    expect(res.info.status).toBe('empty')
    expect(existsSync(wt.path)).toBe(false)
    expect(branches()).toEqual(['main'])
  })

  it('(k) does not hold the repository lock while the review callback is pending', async () => {
    await prepareRepo(root)
    const wt = addWorktree('revk')
    put(wt.path, 'src/k.js', 'export const k = 1\n')
    const review = deferred()
    let reviewing = false
    const pending = integrateWorktree(root, { ...wt, status: 'merging' }, 'reviewed', async () => {
      reviewing = true
      await review.promise
      return { behavior: 'merge' }
    })
    while (!reviewing) await tick()
    expect(repoLockActivity()).toBe(0)
    expect(existsSync(join(root, '.git', 'orgai-repo.lock'))).toBe(false)
    expect(await withRepoLock(root, async () => 'free')).toBe('free')
    expect(await withRepoLock(wt.path, async () => 'free too')).toBe('free too')
    review.resolve()
    expect((await pending).info.status).toBe('merged')
  })

  it('releases on rejection and is re-entrant within one call chain', async () => {
    await expect(withRepoLock(root, async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom')
    expect(await withRepoLock(root, () => withRepoLock(root, async () => 42))).toBe(42)
  })

  it('merges two reports into one checkout concurrently', async () => {
    await prepareRepo(root)
    const one = addWorktree('par1')
    const two = addWorktree('par2')
    put(one.path, 'src/one.js', 'export const one = 1\n')
    put(two.path, 'src/two.js', 'export const two = 2\n')
    const [r1, r2] = await Promise.all([
      integrateWorktree(root, { ...one, status: 'merging' }, 'one'),
      integrateWorktree(root, { ...two, status: 'merging' }, 'two')
    ])
    expect([r1.info.status, r2.info.status]).toEqual(['merged', 'merged'])
    expect(branches()).toEqual(['main'])
    expect(existsSync(join(root, 'src/one.js')) && existsSync(join(root, 'src/two.js'))).toBe(true)
  })

  it('does not hold the checkout while the user reviews a merge', async () => {
    await prepareRepo(root)
    const held = addWorktree('rev1')
    const other = addWorktree('rev2')
    put(held.path, 'src/r.js', 'export const r = 1\n')
    const review = deferred()
    let reviewing = false
    const pending = integrateWorktree(root, { ...held, status: 'merging' }, 'reviewed', async () => {
      reviewing = true
      await review.promise
      return { behavior: 'merge' }
    })
    while (!reviewing) await tick()
    // The maintenance panel can discard another worktree while the review card is open.
    await discardWorktree(root, other)
    expect(branches()).not.toContain(other.branch)
    review.resolve()
    expect((await pending).info.status).toBe('merged')
  })

  it('reports a worktree discarded during the review as removed, not as a conflict', async () => {
    await prepareRepo(root)
    const wt = addWorktree('rev3')
    put(wt.path, 'src/r3.js', 'export const r3 = 1\n')
    const review = deferred()
    let reviewing = false
    const pending = integrateWorktree(root, { ...wt, status: 'merging' }, 'reviewed', async () => {
      reviewing = true
      await review.promise
      return { behavior: 'merge' }
    })
    while (!reviewing) await tick()
    await discardWorktree(root, wt)
    review.resolve()
    const res = await pending
    expect(res.info.status).toBe('removed')
    expect(res.message).toMatch(/removed during the review/)
  })
})

/** A process id no process has (pid 1 is init on Linux and macOS, so it would count as alive). */
const DEAD_PID = 2147483646

/** Lock a worktree the way the Claude Agent SDK does while its agent runs, or with any other reason. */
function lockCopy(wt: { path: string }, reason: string): void {
  git(root, `worktree lock --reason "${reason}" ${wt.path}`)
}

/** A junction on Windows, a directory symlink elsewhere: what a worktree's node_modules can be. */
function linkDir(target: string, at: string): void {
  symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir')
}

const listedPaths = (): string[] => git(root, 'worktree list --porcelain').split(/\r?\n/).filter((l) => l.startsWith('worktree ')).map((l) => norm(l.slice(9)))

/** Commit a file in the copy, so the report has something to merge. */
function commitIn(wt: { path: string }, file = 'src/new.js'): void {
  put(wt.path, file, 'export const n = 1\n')
  git(wt.path, 'add -A')
  git(wt.path, 'commit -q -m work')
}

describe('removing a copy the SDK locked', () => {
  it('a clean in-run merge releases the SDK agent lock even of a live process and removes the folder, the record and the branch', async () => {
    await prepareRepo(root)
    const wt = addWorktree('lock1')
    commitIn(wt)
    // The merge path is the one caller allowed to release a live lock: the agent just handed back to the harness.
    lockCopy(wt, `claude agent agent-lock1 (pid ${process.pid})`)
    const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Implementer: locked')
    expect(res.info.status).toBe('merged')
    expect(res.message).not.toMatch(/could not/)
    expect(existsSync(wt.path)).toBe(false)
    expect(listedPaths().some((p) => p.endsWith('/agent-lock1'))).toBe(false)
    expect(branches()).toEqual(['main'])
  })

  it('a lock with another reason is respected: the merge lands, the copy and branch stay, the message says so', async () => {
    await prepareRepo(root)
    const wt = addWorktree('lock2')
    commitIn(wt)
    lockCopy(wt, 'mine, do not touch')
    const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Implementer: user lock')
    expect(res.info.status).toBe('merged')
    expect(res.message).toMatch(/^Merged worktree-agent-lock2 into the main checkout/)
    // Fixed sentences for the orchestrator: the lock's reason (repository-controlled text) is not passed on.
    expect(res.message).toMatch(/could not be removed \(it is locked; unlock it with git worktree unlock first\)/)
    expect(res.message).not.toContain('do not touch')
    expect(res.message).toMatch(/removes it once it is idle and its run has ended/)
    expect(existsSync(wt.path)).toBe(true)
    expect(branches()).toContain(wt.branch)
    expect(existsSync(join(root, 'src/new.js'))).toBe(true)
  })

  it('removeWorktree never uses a forced double remove: a user lock is still there afterwards', async () => {
    const wt = addWorktree('lock3')
    lockCopy(wt, 'mine')
    const out = await removeWorktree(root, wt.path)
    expect(out.removed).toBe(false)
    expect(out.error).toMatch(/locked \(mine\)/)
    expect(git(root, 'worktree list --porcelain')).toMatch(/locked mine/)
  })

  it('an empty report whose copy cannot be removed settles as empty, with the reason, and throws nothing', async () => {
    await prepareRepo(root)
    const wt = addWorktree('lock4')
    lockCopy(wt, 'mine')
    const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'nothing')
    expect(res.info.status).toBe('empty')
    expect(res.message).toMatch(/made no changes/)
    expect(res.message).toMatch(/could not be removed \(it is locked/)
    expect(branches()).toContain(wt.branch)
  })

  it('a discard decision whose copy cannot be removed is a conflict with the reason, and the branch is kept', async () => {
    await prepareRepo(root)
    const wt = addWorktree('lock5')
    commitIn(wt)
    lockCopy(wt, 'mine')
    const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'x', async () => ({ behavior: 'discard' }))
    expect(res.info.status).toBe('conflict')
    expect(res.message).toMatch(/could not be removed/)
    expect(branches()).toContain(wt.branch)
  })

  it('discardWorktree throws WorktreeRemovalError and does not delete the branch', async () => {
    await prepareRepo(root)
    const wt = addWorktree('lock6')
    commitIn(wt)
    lockCopy(wt, 'mine')
    const err = await discardWorktree(root, wt).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(WorktreeRemovalError)
    expect((err as Error).message).toMatch(/locked \(mine\)/)
    expect(existsSync(wt.path)).toBe(true)
    expect(branches()).toContain(wt.branch)
  })

  it('discardWorktree removes a copy whose SDK lock names a process that is gone, and its branch', async () => {
    await prepareRepo(root)
    const wt = addWorktree('lock7')
    commitIn(wt)
    lockCopy(wt, `claude agent agent-lock7 (pid ${DEAD_PID})`)
    await discardWorktree(root, wt)
    expect(existsSync(wt.path)).toBe(false)
    expect(branches()).toEqual(['main'])
  })

  it('discardWorktree and deleteReportBranch refuse an SDK lock whose process is alive or unreadable: nothing changes', async () => {
    await prepareRepo(root)
    const live = addWorktree('lock9')
    commitIn(live)
    lockCopy(live, `claude agent agent-lock9 (pid ${process.pid})`)
    const err = await discardWorktree(root, live).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(WorktreeRemovalError)
    expect((err as Error).message).toMatch(/may still be running/)
    const del = await deleteReportBranch(root, live.branch, { copyPath: live.path })
    expect(del.ok).toBe(false)
    expect(git(root, 'worktree list --porcelain')).toMatch(/locked claude agent agent-lock9/)
    const garbled = addWorktree('lock10')
    lockCopy(garbled, 'claude agent agent-lock10')
    expect((await removeWorktree(root, garbled.path)).failure).toBe('agent-running')
    for (const c of [live, garbled]) {
      expect(existsSync(c.path)).toBe(true)
      expect(branches()).toContain(c.branch)
    }
  })

  it('maintenance Integrate (respectLiveAgentLock) merges but keeps a copy whose SDK lock names a live process', async () => {
    await prepareRepo(root)
    const wt = addWorktree('lock11')
    commitIn(wt)
    lockCopy(wt, `claude agent agent-lock11 (pid ${process.pid})`)
    const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'leftover', undefined, { respectLiveAgentLock: true })
    expect(res.info.status).toBe('merged')
    expect(res.message).toMatch(/an agent that may still be running holds its lock/)
    expect(existsSync(wt.path)).toBe(true)
    expect(existsSync(join(root, 'src/new.js'))).toBe(true)
  })

  it('deleteReportBranch answers not-ok, before deleting the branch, when the copy cannot be removed', async () => {
    await prepareRepo(root)
    const wt = addWorktree('lock8')
    lockCopy(wt, 'mine')
    const out = await deleteReportBranch(root, wt.branch, { copyPath: wt.path })
    expect(out.ok).toBe(false)
    expect((out as { message: string }).message).toMatch(/finished copy could not be removed \(it is locked/)
    expect(branches()).toContain(wt.branch)
  })
})

/** Folders in `.claude/worktrees` whose name marks a copy being removed (the aside name of removeWorktree). */
const asideFolders = (): string[] => {
  const dir = join(root, '.claude/worktrees')
  return existsSync(dir) ? readdirSync(dir).filter((n) => n.includes('-removing-')) : []
}

/** A process that keeps `cwd` as its working folder until it is killed (on Windows that makes a rename of the folder or a parent fail). */
async function holdCwd(cwd: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ['-e', "console.log('up');setInterval(()=>{},1000)"], { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
  await new Promise<void>((done, reject) => {
    child.once('error', reject)
    child.stdout?.once('data', () => done())
  })
  return child
}

describe('removing a copy is all or nothing at the agent path', () => {
  it('a normal removal leaves no aside folder, no record and no folder', async () => {
    await prepareRepo(root)
    const wt = addWorktree('aon1')
    put(wt.path, 'node_modules/pkg/index.js', 'x\n')
    expect(await removeWorktree(root, wt.path)).toEqual({ removed: true })
    expect(existsSync(wt.path)).toBe(false)
    expect(asideFolders()).toEqual([])
    expect(listedPaths().some((p) => p.includes('agent-aon1'))).toBe(false)
  })

  it('a user-locked copy is refused before any move: the folder keeps its name and nothing is renamed', async () => {
    const wt = addWorktree('aon2')
    lockCopy(wt, 'mine')
    const out = await removeWorktree(root, wt.path)
    expect(out.failure).toBe('locked')
    expect(existsSync(join(wt.path, '.git'))).toBe(true)
    expect(asideFolders()).toEqual([])
    expect(listedPaths().some((p) => p.endsWith('/agent-aon2'))).toBe(true)
  })

  it('a copy with a submodule cannot be moved by git: it is kept whole and registered, with its own sentence', async () => {
    const sub = mkdtempSync(join(tmpdir(), 'orgai-sub-'))
    try {
      git(sub, 'init -q -b main')
      git(sub, 'commit -q --allow-empty -m s')
      git(root, `-c protocol.file.allow=always submodule add -q ${sub.replace(/\\/g, '/')} sm`)
      git(root, 'commit -q -m submodule')
      const wt = addWorktree('aon3')
      git(wt.path, '-c protocol.file.allow=always submodule update --init -q')
      const out = await removeWorktree(root, wt.path)
      expect(out.removed).toBe(false)
      expect(out.failure).toBe('submodules')
      expect(out.error).toBe(REMOVE_FAILURE_SENTENCES.submodules)
      expect(existsSync(join(wt.path, '.git'))).toBe(true)
      expect(asideFolders()).toEqual([])
      expect(listedPaths().some((p) => p.endsWith('/agent-aon3'))).toBe(true)
    } finally {
      rmSync(sub, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    }
  })

  it('a copy whose .git is already gone still takes the direct path (no move)', async () => {
    await prepareRepo(root)
    const wt = addWorktree('aon4')
    put(wt.path, 'node_modules/pkg/index.js', 'x\n')
    rmSync(join(wt.path, '.git'), { force: true })
    expect(await removeWorktree(root, wt.path)).toEqual({ removed: true })
    expect(existsSync(wt.path)).toBe(false)
    expect(asideFolders()).toEqual([])
  })

  describe.runIf(process.platform === 'win32')('a program is using the copy (Windows: the rename fails)', () => {
    /** Everything the agent's path must still be after a removal that could not happen. */
    function expectWhole(wt: { path: string }): void {
      expect(existsSync(join(wt.path, '.git'))).toBe(true)
      // git from inside the copy resolves to the copy itself, never to the checkout it sits in.
      expect(norm(git(join(wt.path, 'src'), 'rev-parse --show-toplevel'))).toBe(norm(wt.path))
      expect(readFileSync(join(wt.path, 'src/app.js'), 'utf8')).toBe('export const a = 1\n')
      expect(readFileSync(join(wt.path, 'package.json'), 'utf8')).toBe('{"name":"fixture"}\n')
      expect(readFileSync(join(wt.path, 'src/new.js'), 'utf8')).toBe('export const n = 1\n')
      expect(listedPaths().some((p) => p.endsWith('/agent-aon5') || p.endsWith('/agent-aon6'))).toBe(true)
      expect(asideFolders()).toEqual([])
    }

    it('integrateWorktree merges, says the copy could not be removed and leaves it whole; once the program is gone the removal succeeds', async () => {
      await prepareRepo(root)
      const wt = addWorktree('aon5')
      commitIn(wt)
      const holder = await holdCwd(join(wt.path, 'src'))
      try {
        const res = await integrateWorktree(root, { ...wt, status: 'merging' }, 'Implementer: in use')
        expect(res.info.status).toBe('merged')
        expect(res.message).toContain(`could not be removed (${REMOVE_FAILURE_SENTENCES['in-use']})`)
        expectWhole(wt)
        expect(branches()).toContain(wt.branch)
      } finally {
        holder.kill()
        await new Promise((r) => holder.once('exit', r))
      }
      expect(await removeWorktree(root, wt.path)).toEqual({ removed: true })
      expect(existsSync(wt.path)).toBe(false)
      expect(asideFolders()).toEqual([])
      expect(listedPaths().some((p) => p.endsWith('/agent-aon5'))).toBe(false)
    })

    it('removeWorktree answers in-use and changes nothing; after the program exits it removes the copy', async () => {
      await prepareRepo(root)
      const wt = addWorktree('aon6')
      commitIn(wt)
      const holder = await holdCwd(join(wt.path, 'src'))
      try {
        const out = await removeWorktree(root, wt.path)
        expect(out).toEqual({ removed: false, error: REMOVE_FAILURE_SENTENCES['in-use'], failure: 'in-use' })
        expectWhole(wt)
      } finally {
        holder.kill()
        await new Promise((r) => holder.once('exit', r))
      }
      expect(await removeWorktree(root, wt.path)).toEqual({ removed: true })
      expect(existsSync(wt.path)).toBe(false)
      expect(asideFolders()).toEqual([])
    })
  })
})

describe('deleting what git left of a copy (fallback)', () => {
  it('removes a half-deleted copy and unlinks a junction inside it without touching what it points to', async () => {
    await prepareRepo(root)
    const wt = addWorktree('half1')
    const outside = mkdtempSync(join(tmpdir(), 'orgai-outside-'))
    try {
      put(outside, 'keep.txt', 'precious\n')
      put(outside, 'deep/also.txt', 'precious too\n')
      linkDir(outside, join(wt.path, 'node_modules'))
      put(wt.path, 'build/out.js', 'x\n')
      // What a removal that stopped part way leaves: the folder, no `.git` file, and git dropping the record on prune.
      rmSync(join(wt.path, '.git'), { force: true })
      const out = await removeWorktree(root, wt.path)
      expect(out).toEqual({ removed: true })
      expect(existsSync(wt.path)).toBe(false)
      expect(listedPaths().some((p) => p.endsWith('/agent-half1'))).toBe(false)
      expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('precious\n')
      expect(readFileSync(join(outside, 'deep/also.txt'), 'utf8')).toBe('precious too\n')
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('finishes the job when git fails and has already dropped the record: a real node_modules, the files after it, no .git', async () => {
    await prepareRepo(root)
    const wt = addWorktree('half4')
    // The state seen on Windows after `git worktree remove --force` failed with "Invalid argument": the record is gone and the
    // folder keeps everything from node_modules onwards in name order, `.git` is gone (here: `.git` removed up front, so git's
    // removal fails and its prune drops the record).
    put(wt.path, 'node_modules/pkg/index.js', 'x\n')
    put(wt.path, 'node_modules/.bin/tool', 'x\n')
    put(wt.path, 'out/main.js', 'x\n')
    put(wt.path, 'package.json', '{}\n')
    rmSync(join(wt.path, '.git'), { force: true })
    const out = await removeWorktree(root, wt.path)
    expect(out).toEqual({ removed: true })
    expect(existsSync(wt.path)).toBe(false)
    expect(listedPaths().some((p) => p.endsWith('/agent-half4'))).toBe(false)
    expect(existsSync(join(root, 'package.json'))).toBe(true)
  })

  it('removeWorktree leaves a folder git never listed alone (the sweep handles it once it is 24 h old)', async () => {
    const stranger = join(root, '.claude/worktrees/agent-half3')
    put(stranger, 'node_modules/pkg/index.js', 'x\n')
    const out = await removeWorktree(root, stranger)
    expect(out.removed).toBe(false)
    expect(existsSync(join(stranger, 'node_modules/pkg/index.js'))).toBe(true)
  })

  it('a normal removal of a copy holding a junction leaves the target alone too', async () => {
    await prepareRepo(root)
    const wt = addWorktree('half2')
    const outside = mkdtempSync(join(tmpdir(), 'orgai-outside-'))
    try {
      put(outside, 'keep.txt', 'precious\n')
      linkDir(outside, join(wt.path, 'node_modules'))
      const out = await removeWorktree(root, wt.path)
      expect(out.removed).toBe(true)
      expect(existsSync(wt.path)).toBe(false)
      expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('precious\n')
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('refuses a folder git never listed: nothing is deleted', async () => {
    const stranger = join(root, '.claude/worktrees/agent-stranger')
    put(stranger, 'a.txt', 'a\n')
    const out = await removeWorktree(root, stranger)
    expect(out.removed).toBe(false)
    expect(out.error).toMatch(/does not list it/)
    expect(existsSync(join(stranger, 'a.txt'))).toBe(true)
  })

  it('refuses the main checkout', async () => {
    const out = await removeWorktree(root, root)
    expect(out.removed).toBe(false)
    expect(existsSync(join(root, 'package.json'))).toBe(true)
  })

  describe('deleteTree', () => {
    it('deletes a tree that holds a .asar file', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'orgai-deltree-'))
      mkdirSync(join(dir, 'node_modules/electron/dist/resources'), { recursive: true })
      writeFileSync(join(dir, 'node_modules/electron/dist/resources/default_app.asar'), 'x')
      expect(await deleteTree(dir)).toBeNull()
      expect(existsSync(dir)).toBe(false)
    })

    it('gives up on a delete that never settles, so the repository lock is released', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'orgai-deltree-'))
      try {
        const started = Date.now()
        const failed = await deleteTree(dir, { rm: () => new Promise<void>(() => {}), timeoutMs: 50 })
        expect(failed).toBe('the folder could not be deleted (the delete did not finish in time)')
        expect(Date.now() - started).toBeLessThan(5000)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('reports a rejected delete by its error code', async () => {
      const failed = await deleteTree(join(tmpdir(), 'orgai-deltree-none'), { rm: () => Promise.reject(Object.assign(new Error('no'), { code: 'EBUSY' })) })
      expect(failed).toBe('the folder could not be deleted (EBUSY)')
    })

    it('uses original-fs inside Electron and node:fs elsewhere', async () => {
      const originalRm = async (): Promise<void> => {}
      const asked: string[] = []
      const load = (id: string): unknown => {
        asked.push(id)
        return { promises: { rm: originalRm } }
      }
      expect(unpatchedRm({ electron: '45.5.0' }, load)).toBe(originalRm)
      expect(asked).toEqual(['original-fs'])
      const nodeRm = unpatchedRm({}, load)
      expect(nodeRm).not.toBe(originalRm)
      expect(asked).toEqual(['original-fs'])
      // A module that cannot be loaded falls back to node:fs instead of failing the delete.
      expect(unpatchedRm({ electron: '45.5.0' }, () => { throw new Error('missing') })).toBe(nodeRm)
    })
  })

  describe('leftoverDeletionRefusal', () => {
    it('refuses the main checkout and a folder that contains it', () => {
      const r1 = leftoverDeletionRefusal(root, { main: root, others: [root] })
      expect(r1).toHaveProperty('refusal')
      const r2 = leftoverDeletionRefusal(dirname(root), { main: root, others: [root, dirname(root)] })
      expect(r2).toHaveProperty('refusal')
      expect(existsSync(join(root, 'package.json'))).toBe(true)
    })

    it('refuses a folder outside .claude/worktrees even when git lists it (no listed-path exception)', () => {
      const elsewhere = mkdtempSync(join(tmpdir(), 'orgai-elsewhere-'))
      try {
        expect(leftoverDeletionRefusal(elsewhere, { main: root })).toHaveProperty('refusal')
        expect(leftoverDeletionRefusal(elsewhere, { main: root, others: [root, elsewhere] })).toHaveProperty('refusal')
        // Named like a copy, in another tree's .claude/worktrees: its holder is no checkout of this repository.
        put(elsewhere, '.claude/worktrees/agent-x/a.txt', 'a\n')
        const foreign = join(elsewhere, '.claude/worktrees/agent-x')
        expect(leftoverDeletionRefusal(foreign, { main: root, others: [root, foreign] })).toHaveProperty('refusal')
        expect(existsSync(join(foreign, 'a.txt'))).toBe(true)
      } finally {
        rmSync(elsewhere, { recursive: true, force: true })
      }
    })

    it('accepts a direct child of .claude/worktrees, not a deeper folder or the worktrees folder itself', () => {
      put(root, '.claude/worktrees/agent-a/x.txt', 'x\n')
      put(root, '.claude/worktrees/agent-a/inner/y.txt', 'y\n')
      expect(leftoverDeletionRefusal(join(root, '.claude/worktrees/agent-a'), { main: root })).toHaveProperty('target')
      expect(leftoverDeletionRefusal(join(root, '.claude/worktrees/agent-a/inner'), { main: root })).toHaveProperty('refusal')
      expect(leftoverDeletionRefusal(join(root, '.claude/worktrees'), { main: root })).toHaveProperty('refusal')
    })

    it('refuses a link, even one named like an agent copy, and leaves its target alone', () => {
      const outside = mkdtempSync(join(tmpdir(), 'orgai-outside-'))
      try {
        put(outside, 'keep.txt', 'precious\n')
        mkdirSync(join(root, '.claude/worktrees'), { recursive: true })
        const link = join(root, '.claude/worktrees/agent-link')
        linkDir(outside, link)
        expect(leftoverDeletionRefusal(link, { main: root, others: [root, link] })).toHaveProperty('refusal')
        expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('precious\n')
      } finally {
        rmSync(join(root, '.claude/worktrees/agent-link'), { force: true, recursive: false })
        rmSync(outside, { recursive: true, force: true })
      }
    })

    it('refuses a folder that holds another listed worktree', () => {
      put(root, '.claude/worktrees/agent-p/x.txt', 'x\n')
      const nested = join(root, '.claude/worktrees/agent-p/.claude/worktrees/agent-c')
      const r = leftoverDeletionRefusal(join(root, '.claude/worktrees/agent-p'), { main: root, others: [root, nested] })
      expect(r).toHaveProperty('refusal')
    })

    it('refuses a relative path and one that does not exist', () => {
      expect(leftoverDeletionRefusal('agent-x', { main: root })).toHaveProperty('refusal')
      expect(leftoverDeletionRefusal(join(root, '.claude/worktrees/agent-none'), { main: root })).toHaveProperty('refusal')
    })
  })
})

describe('sweepMergedAgentCopies', () => {
  const DAY = 24 * 60 * 60 * 1000
  /** Every copy owned by an ended run, the clock two days ahead so everything made by the test is idle long enough. */
  const sweep = (over: Partial<MergedCopiesSweepDeps> = {}): Promise<MergedCopiesSweepResult> =>
    sweepMergedAgentCopies(root, { now: Date.now() + 2 * DAY, endedRunOf: () => Date.now() - 3 * DAY, ...over })

  it('removes a clean copy that holds nothing new, with its branch', async () => {
    await prepareRepo(root)
    const wt = addWorktree('sw1')
    const res = await sweep()
    expect(res.removedCopies).toEqual([wt.branch])
    expect(existsSync(wt.path)).toBe(false)
    expect(branches()).toEqual(['main'])
  })

  it('removes a copy whose commits are all in the checkout', async () => {
    await prepareRepo(root)
    const wt = addWorktree('sw2')
    commitIn(wt)
    git(root, `merge -q --no-ff -m merge ${wt.branch}`)
    const res = await sweep()
    expect(res.removedCopies).toEqual([wt.branch])
    expect(existsSync(wt.path)).toBe(false)
    expect(branches()).toEqual(['main'])
  })

  it('keeps a copy with a commit ahead, one with an untracked file and one with an edited file', async () => {
    await prepareRepo(root)
    const ahead = addWorktree('sw3a')
    commitIn(ahead)
    const untracked = addWorktree('sw3b')
    put(untracked.path, 'notes.txt', 'n\n')
    const edited = addWorktree('sw3c')
    put(edited.path, 'src/app.js', 'export const a = 2\n')
    const res = await sweep()
    expect(res.removedCopies).toEqual([])
    for (const c of [ahead, untracked, edited]) {
      expect(existsSync(c.path)).toBe(true)
      expect(branches()).toContain(c.branch)
    }
  })

  it('keeps a copy locked by a live process, removes one locked by a dead process, keeps other locks', async () => {
    await prepareRepo(root)
    const live = addWorktree('sw4a')
    lockCopy(live, `claude agent agent-sw4a (pid ${process.pid})`)
    const dead = addWorktree('sw4b')
    lockCopy(dead, `claude agent agent-sw4b (pid ${DEAD_PID})`)
    const mine = addWorktree('sw4c')
    lockCopy(mine, 'mine')
    const garbled = addWorktree('sw4d')
    lockCopy(garbled, 'claude agent agent-sw4d')
    const res = await sweep()
    expect(res.removedCopies).toEqual([dead.branch])
    expect(existsSync(dead.path)).toBe(false)
    for (const c of [live, mine, garbled]) {
      expect(existsSync(c.path)).toBe(true)
      expect(branches()).toContain(c.branch)
    }
  })

  it('keeps a copy over an unfinished git operation', async () => {
    await prepareRepo(root)
    const wt = addWorktree('sw5')
    const mergeHead = git(wt.path, 'rev-parse --git-path MERGE_HEAD')
    writeFileSync(resolve(wt.path, mergeHead), git(root, 'rev-parse HEAD') + '\n')
    const res = await sweep()
    expect(res.removedCopies).toEqual([])
    expect(existsSync(wt.path)).toBe(true)
  })

  it('does not touch a branch that is not a report branch', async () => {
    await prepareRepo(root)
    git(root, 'worktree add -q -b feature/mine .claude/worktrees/agent-mine')
    const res = await sweep()
    expect(res.removedCopies).toEqual([])
    expect(branches()).toContain('feature/mine')
  })

  describe('folders git does not list', () => {
    const orphan = (name: string, withGit = false): string => {
      const dir = join(root, '.claude/worktrees', name)
      put(dir, 'node_modules/.bin/x', 'x\n')
      put(dir, 'out/main.js', 'x\n')
      if (withGit) put(dir, '.git', 'gitdir: /nowhere\n')
      const old = new Date(Date.now() - 2 * DAY)
      // The age is the newest of the folder and its top-level entries.
      for (const entry of readdirSync(dir)) utimesSync(join(dir, entry), old, old)
      utimesSync(dir, old, old)
      return dir
    }

    it('keeps a folder whose own mtime is old but a top-level entry changed recently', async () => {
      await prepareRepo(root)
      const dir = orphan('agent-busy')
      utimesSync(join(dir, 'out'), new Date(), new Date())
      utimesSync(dir, new Date(Date.now() - 2 * DAY), new Date(Date.now() - 2 * DAY))
      expect((await sweep({ now: Date.now() })).removedFolders).toEqual([])
      expect(existsSync(join(dir, 'out/main.js'))).toBe(true)
    })

    it('leaves the folders alone when .claude is a link to another place', async () => {
      await prepareRepo(root)
      const elsewhere = mkdtempSync(join(tmpdir(), 'orgai-elsewhere-'))
      try {
        put(elsewhere, 'worktrees/agent-far/keep.txt', 'precious\n')
        const old = new Date(Date.now() - 5 * DAY)
        utimesSync(join(elsewhere, 'worktrees/agent-far/keep.txt'), old, old)
        utimesSync(join(elsewhere, 'worktrees/agent-far'), old, old)
        linkDir(elsewhere, join(root, '.claude'))
        const res = await sweep({ now: Date.now() + 5 * DAY })
        expect(res.removedFolders).toEqual([])
        expect(readFileSync(join(elsewhere, 'worktrees/agent-far/keep.txt'), 'utf8')).toBe('precious\n')
      } finally {
        rmSync(join(root, '.claude'), { force: true })
        rmSync(elsewhere, { recursive: true, force: true })
      }
    })

    it('removes one without a .git entry that is older than 24 hours, keeps a fresh one and one with .git', async () => {
      await prepareRepo(root)
      const old = orphan('agent-old')
      const fresh = orphan('agent-fresh')
      const now = Date.now()
      utimesSync(fresh, new Date(now - 60_000), new Date(now - 60_000))
      const withGit = orphan('agent-git', true)
      const notAgent = orphan('scratch')
      const res = await sweep({ now })
      expect(res.removedFolders).toEqual(['agent-old'])
      expect(res.foldersWithGit).toBe(1)
      expect(existsSync(old)).toBe(false)
      for (const kept of [fresh, withGit, notAgent]) expect(existsSync(kept)).toBe(true)
    })

    it('uses the now dependency for the age', async () => {
      await prepareRepo(root)
      const dir = join(root, '.claude/worktrees/agent-age')
      put(dir, 'a.txt', 'a\n')
      expect((await sweep({ now: Date.now() })).removedFolders).toEqual([])
      expect(existsSync(dir)).toBe(true)
      expect((await sweep({ now: Date.now() + 2 * DAY })).removedFolders).toEqual(['agent-age'])
      expect(existsSync(dir)).toBe(false)
    })

    it('never follows a junction inside the folder', async () => {
      await prepareRepo(root)
      const outside = mkdtempSync(join(tmpdir(), 'orgai-outside-'))
      try {
        put(outside, 'keep.txt', 'precious\n')
        const dir = orphan('agent-jn')
        linkDir(outside, join(dir, 'linked'))
        utimesSync(dir, new Date(Date.now() - 2 * DAY), new Date(Date.now() - 2 * DAY))
        const res = await sweep()
        expect(res.removedFolders).toEqual(['agent-jn'])
        expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('precious\n')
      } finally {
        rmSync(outside, { recursive: true, force: true })
      }
    })

    it('skips a link named like an agent folder', async () => {
      await prepareRepo(root)
      const outside = mkdtempSync(join(tmpdir(), 'orgai-outside-'))
      try {
        put(outside, 'keep.txt', 'precious\n')
        mkdirSync(join(root, '.claude/worktrees'), { recursive: true })
        linkDir(outside, join(root, '.claude/worktrees/agent-lnk'))
        const res = await sweep({ now: Date.now() + 5 * DAY })
        expect(res.removedFolders).toEqual([])
        expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('precious\n')
      } finally {
        rmSync(join(root, '.claude/worktrees/agent-lnk'), { force: true })
        rmSync(outside, { recursive: true, force: true })
      }
    })
  })
})

describe('removal guards (security review of the leftover-copy change)', () => {
  const DAY = 24 * 60 * 60 * 1000
  const sweep = (over: Partial<MergedCopiesSweepDeps> = {}): Promise<MergedCopiesSweepResult> =>
    sweepMergedAgentCopies(root, { now: Date.now() + 2 * DAY, endedRunOf: () => Date.now() - 3 * DAY, ...over })
  const temps: string[] = []
  const tempDir = (prefix: string): string => {
    const d = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)))
    temps.push(d)
    return d
  }
  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })

  /** What repository code can do: move a copy's folder to `dest` and point `.git/worktrees/<n>/gitdir` at it. */
  function moveRecordTo(wt: { path: string; branch: string }, dest: string): { path: string; branch: string } {
    mkdirSync(dirname(dest), { recursive: true })
    renameSync(wt.path, dest)
    writeFileSync(join(root, '.git', 'worktrees', basename(wt.path), 'gitdir'), `${dest.replace(/\\/g, '/')}/.git\n`)
    return { path: dest, branch: wt.branch }
  }

  describe('H1: a record whose gitdir was rewritten to a folder elsewhere', () => {
    function setUp(id: string, at: string): { moved: { path: string; branch: string }; target: string } {
      const target = tempDir('orgai-target-')
      put(target, 'keep.txt', 'precious\n')
      const moved = moveRecordTo(addWorktree(id), join(tempDir('orgai-victim-'), at))
      linkDir(target, join(moved.path, 'node_modules'))
      expect(listedPaths()).toContain(norm(moved.path)) // the premise: git lists the rewritten path
      return { moved, target }
    }
    function untouched(moved: { path: string; branch: string }, target: string): void {
      expect(existsSync(join(moved.path, 'package.json'))).toBe(true)
      expect(lstatSync(join(moved.path, 'node_modules')).isSymbolicLink()).toBe(true)
      expect(readFileSync(join(target, 'keep.txt'), 'utf8')).toBe('precious\n')
      expect(listedPaths()).toContain(norm(moved.path))
      expect(branches()).toContain(moved.branch)
    }

    it('discardWorktree removes, unlinks and unlocks nothing, and keeps the branch', async () => {
      await prepareRepo(root)
      const { moved, target } = setUp('h1a', 'victim')
      lockCopy(moved, `claude agent agent-h1a (pid ${DEAD_PID})`)
      const err = await discardWorktree(root, moved).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(WorktreeRemovalError)
      expect((err as WorktreeRemovalError).failure).toBe('location')
      untouched(moved, target)
      expect(git(root, 'worktree list --porcelain')).toMatch(/locked claude agent agent-h1a/)
    })

    it('deleteReportBranch refuses too, also for a path named like a copy in another tree', async () => {
      await prepareRepo(root)
      const { moved, target } = setUp('h1b', '.claude/worktrees/agent-h1b')
      const out = await deleteReportBranch(root, moved.branch, { copyPath: moved.path })
      expect(out.ok).toBe(false)
      expect((out as { message: string }).message).toMatch(/not an agent copy/)
      untouched(moved, target)
    })

    it('the sweep keeps a clean, merged, owned copy whose record points elsewhere', async () => {
      await prepareRepo(root)
      const moved = moveRecordTo(addWorktree('h1c'), join(tempDir('orgai-victim-'), 'victim'))
      const res = await sweep()
      expect(res.removedCopies).toEqual([])
      expect(res.problems.join('\n')).toMatch(/not an agent copy/)
      expect(existsSync(join(moved.path, 'package.json'))).toBe(true)
      expect(branches()).toContain(moved.branch)
    })
  })

  describe('H2: work the configuration would hide', () => {
    it('status.showUntrackedFiles=no: the sweep keeps a copy with an untracked file and inspectPending counts it', async () => {
      await prepareRepo(root)
      git(root, 'config status.showUntrackedFiles no')
      const wt = addWorktree('h2a')
      put(wt.path, 'notes.txt', 'n\n')
      expect((await inspectPending(root)).find((w) => w.branch === wt.branch)?.uncommittedFiles).toBe(1)
      expect((await sweep()).removedCopies).toEqual([])
      expect(existsSync(join(wt.path, 'notes.txt'))).toBe(true)
      expect(branches()).toContain(wt.branch)
    })

    it('a status that fails counts as holding work, never as 0 files', async () => {
      await prepareRepo(root)
      const wt = addWorktree('h2b')
      writeFileSync(join(root, '.git', 'worktrees', 'agent-h2b', 'index'), 'not an index')
      expect((await inspectPending(root)).find((w) => w.branch === wt.branch)?.uncommittedFiles).toBeGreaterThan(0)
      expect((await sweep()).removedCopies).toEqual([])
      expect(existsSync(wt.path)).toBe(true)
    })
  })

  it('M1: a copy whose folder was replaced by a junction or dir link is refused; the target and the links inside it stay', async () => {
    await prepareRepo(root)
    const wt = addWorktree('m1')
    const target = tempDir('orgai-target-')
    const deep = tempDir('orgai-deep-')
    put(target, 'keep.txt', 'precious\n')
    put(deep, 'deep.txt', 'deep\n')
    linkDir(deep, join(target, 'inner'))
    rmSync(wt.path, { recursive: true, force: true })
    linkDir(target, wt.path)
    try {
      const out = await removeWorktree(root, wt.path)
      expect(out.removed).toBe(false)
      expect(out.failure).toBe('not-folder')
      expect(await discardWorktree(root, wt).catch((e: unknown) => e)).toBeInstanceOf(WorktreeRemovalError)
      expect(readFileSync(join(target, 'keep.txt'), 'utf8')).toBe('precious\n')
      expect(lstatSync(join(target, 'inner')).isSymbolicLink()).toBe(true)
      expect(readFileSync(join(deep, 'deep.txt'), 'utf8')).toBe('deep\n')
      expect(branches()).toContain(wt.branch)
    } finally {
      rmSync(wt.path, { force: true })
    }
  })

  describe('M2: the merged-copies sweep removes only owned, idle copies', () => {
    it('keeps a clean merged copy no ended run owns, one whose run ended recently and one whose commit is recent', async () => {
      await prepareRepo(root)
      const unowned = addWorktree('m2a')
      const recentRun = addWorktree('m2b')
      const now = Date.now() + 2 * DAY
      const first = await sweep({ now, endedRunOf: (id) => (id === 'm2b' ? now - DAY / 2 : undefined) })
      expect(first.removedCopies).toEqual([])
      // Owned and the run long over, but the branch's last commit (the fixture's initial one) was made just now.
      const second = await sweep({ now: Date.now(), endedRunOf: () => Date.now() - 3 * DAY })
      expect(second.removedCopies).toEqual([])
      for (const c of [unowned, recentRun]) expect(existsSync(c.path)).toBe(true)
      // The same copies go once they are owned and idle: the rule, not something else, kept them.
      expect((await sweep()).removedCopies.sort()).toEqual([unowned.branch, recentRun.branch].sort())
    })

    it('keeps everything when a run of the project is live (mayContinue false)', async () => {
      await prepareRepo(root)
      const wt = addWorktree('m2c')
      const res = await sweep({ mayContinue: () => false })
      expect(res.removedCopies).toEqual([])
      expect(existsSync(wt.path)).toBe(true)
    })
  })

  it('M4: the repository lock is released between copies, so another holder gets in between two removals', async () => {
    await prepareRepo(root)
    const a = addWorktree('m4a')
    const b = addWorktree('m4b')
    const order: string[] = []
    const activity: number[] = []
    let calls = 0
    const res = await sweep({
      mayContinue: async () => {
        activity.push(repoLockActivity())
        if (++calls === 2) await withRepoLock(root, async () => void order.push(`other holder, one copy gone: ${[a, b].filter((c) => !existsSync(c.path)).length}`))
        return true
      }
    })
    expect(res.removedCopies.sort()).toEqual([a.branch, b.branch].sort())
    expect(order).toEqual(['other holder, one copy gone: 1'])
    expect(activity.every((n) => n === 0)).toBe(true)
  })

  it('L1: isPidAlive treats only ESRCH as gone', () => {
    const spy = vi.spyOn(process, 'kill')
    try {
      for (const [code, alive] of [['ESRCH', false], ['EPERM', true], ['EINVAL', true]] as const) {
        spy.mockImplementation(() => {
          throw Object.assign(new Error(code), { code })
        })
        expect(isPidAlive(12345)).toBe(alive)
      }
    } finally {
      spy.mockRestore()
    }
  })

  it('L3: a report copy nested in its parent copy merges into the parent and is removed', async () => {
    await prepareRepo(root)
    const parent = addWorktree('par')
    git(parent.path, 'worktree add -q -b worktree-agent-kid .claude/worktrees/agent-kid')
    const kid = { path: join(parent.path, '.claude/worktrees/agent-kid'), branch: 'worktree-agent-kid' }
    commitIn(kid)
    expect(agentCopyLocationRefusal(kid.path, { anchors: [root], listed: [parent.path, kid.path] })).toBeNull()
    // A listed folder that is not itself a copy cannot vouch for what is inside it.
    expect(agentCopyLocationRefusal(kid.path, { anchors: [root], listed: [kid.path] })).not.toBeNull()
    const res = await integrateWorktree(parent.path, { ...kid, status: 'merging' }, 'child')
    expect(res.info.status).toBe('merged')
    expect(existsSync(kid.path)).toBe(false)
    expect(existsSync(join(parent.path, 'src/new.js'))).toBe(true)
  })

  describe('N1: a nested copy reached through a link in a listed copy\'s place', () => {
    const listedRaw = (): string[] => git(root, 'worktree list --porcelain').split(/\r?\n/).filter((l) => l.startsWith('worktree ')).map((l) => l.slice(9))

    /**
     * <root>/.claude/worktrees/agent-n1a is a junction (a dir symlink elsewhere) to a folder outside the repository that a
     * forged record names; that folder holds a real .claude/worktrees/agent-n1b, whose forged record names the path through
     * the junction, on a worktree-agent-* branch. The copy has a junction to a third folder inside it.
     */
    function setUp(): { junction: string; forged: { path: string; branch: string }; outside: string; realB: string; target: string } {
      const target = tempDir('orgai-target-')
      put(target, 'keep.txt', 'precious\n')
      const outside = join(tempDir('orgai-other-'), 'other')
      const a = addWorktree('n1a')
      const b = addWorktree('n1b')
      moveRecordTo(a, outside)
      const realB = join(outside, '.claude', 'worktrees', 'agent-n1b')
      moveRecordTo(b, realB)
      linkDir(outside, a.path)
      const forged = { path: join(a.path, '.claude', 'worktrees', 'agent-n1b'), branch: b.branch }
      writeFileSync(join(root, '.git', 'worktrees', 'agent-n1b', 'gitdir'), `${forged.path.replace(/\\/g, '/')}/.git\n`)
      linkDir(target, join(realB, 'node_modules'))
      // So the copy reads as clean to the sweep: only the location rule may keep it.
      writeFileSync(join(root, '.git', 'info', 'exclude'), `${readFileSync(join(root, '.git', 'info', 'exclude'), 'utf8')}\nnode_modules\n`)
      // The premise: git lists both forged paths.
      expect(listedPaths()).toContain(norm(forged.path))
      expect(listedPaths()).toContain(norm(outside))
      return { junction: a.path, forged, outside, realB, target }
    }

    function untouched(s: ReturnType<typeof setUp>): void {
      expect(existsSync(join(s.realB, 'package.json'))).toBe(true)
      expect(lstatSync(join(s.realB, 'node_modules')).isSymbolicLink()).toBe(true)
      expect(readFileSync(join(s.target, 'keep.txt'), 'utf8')).toBe('precious\n')
      expect(existsSync(join(s.outside, 'package.json'))).toBe(true)
      expect(listedPaths()).toContain(norm(s.forged.path))
      expect(branches()).toContain(s.forged.branch)
    }

    it('removeWorktree, leftoverDeletionRefusal and the sweep unlink and delete nothing outside', async () => {
      await prepareRepo(root)
      const s = setUp()
      try {
        expect(agentCopyLocationRefusal(s.forged.path, { anchors: [root], listed: listedRaw() })).toMatch(/is a link/)
        const out = await removeWorktree(root, s.forged.path)
        expect(out.removed).toBe(false)
        expect(out.failure).toBe('location')
        untouched(s)
        expect('refusal' in leftoverDeletionRefusal(s.forged.path, { main: root, anchors: [root], others: listedRaw() })).toBe(true)
        untouched(s)
        const swept = await sweep()
        expect(swept.removedCopies).not.toContain(s.forged.branch)
        expect(swept.removedFolders).toEqual([])
        untouched(s)
      } finally {
        rmSync(s.junction, { force: true })
      }
    })
  })

  it('N2: the integrate tool keeps a live-locked copy this run does not track; a handed-back tracked agent\'s copy is removed', async () => {
    await prepareRepo(root)
    const theirs = addWorktree('n2a')
    commitIn(theirs, 'src/theirs.js')
    lockCopy(theirs, `claude agent agent-n2a (pid ${process.pid})`)
    const mine = addWorktree('n2b')
    commitIn(mine, 'src/mine.js')
    lockCopy(mine, `claude agent agent-n2b (pid ${process.pid})`)
    const agents = new Map<string, AgentInstance>([
      ['n2b', { id: 'n2b', roleId: null, roleSlug: 'engineer', name: 'Engineer', parentId: 'root', spawnToolUseId: null, state: 'done', activity: 'Reported back', inputTokens: 0, outputTokens: 0, costUsd: 0, startedAt: 0 }]
    ])
    const integrator = new WorktreeIntegrator(fakeCtx({ project: project({ path: root }) }), { agent: (id) => agents.get(id), setWorktree: () => {}, notify: () => {} })
    integrator.track('n2b', { ...mine, status: 'conflict' })

    const answer = await integrator.integratePending(theirs)
    expect(answer).toMatch(/^worktree-agent-n2a: Merged/)
    expect(answer).toMatch(/an agent that may still be running holds its lock/)
    expect(existsSync(join(root, 'src/theirs.js'))).toBe(true)
    expect(existsSync(theirs.path)).toBe(true)
    expect(git(root, 'worktree list --porcelain')).toMatch(/locked claude agent agent-n2a \(pid \d+\)/)
    expect(branches()).toContain(theirs.branch)

    const own = await integrator.integratePending(mine)
    expect(own).toMatch(/^worktree-agent-n2b: Merged/)
    expect(own).not.toMatch(/could not be removed/)
    expect(existsSync(mine.path)).toBe(false)
    expect(branches()).not.toContain(mine.branch)
  })

  it.runIf(process.platform === 'win32')('N3: a link made after the link scan refuses the removal before git runs', async () => {
    const wt = addWorktree('n3')
    const target = tempDir('orgai-target-')
    put(target, 'keep.txt', 'precious\n')
    const late = join(wt.path, 'node_modules')
    const out = await removeWorktree(root, wt.path, { afterLinkScan: () => linkDir(target, late) })
    try {
      expect(out.removed).toBe(false)
      expect(out.failure).toBe('links')
      expect(readFileSync(join(target, 'keep.txt'), 'utf8')).toBe('precious\n')
      expect(lstatSync(late).isSymbolicLink()).toBe(true)
      expect(existsSync(join(wt.path, 'package.json'))).toBe(true)
      expect(listedPaths()).toContain(norm(wt.path))
    } finally {
      rmSync(late, { force: true })
    }
  })
})
