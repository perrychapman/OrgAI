import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { AgentInstance, WorktreeInfo } from '@shared/types'
import { WorktreeIntegrator } from './integration'
import { prepareRepo } from './worktrees'
import { fakeCtx, project } from './testHelpers'

vi.mock('../log', () => ({ logRunEvent: () => {}, logPermission: () => {}, log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } }))

// The lead-finish sequence against real git (core-runtime.md "Leads that end a turn with work still running", 2026-12-12):
// a lead whose child still runs ends its turn; nothing is merged or removed; the child merges into the lead's copy; the lead
// is resumed and then really finishes; one merge into the main checkout and a clean removal of both copies.

let root: string

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Lead', '-c', 'user.email=lead@orgai.local', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}
function put(dir: string, rel: string, content: string): void {
  const full = join(dir, rel)
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content, 'utf8')
}
const norm = (p: string): string => p.replace(/\\/g, '/').toLowerCase()
const listed = (): string[] => git(root, 'worktree', 'list', '--porcelain').split(/\r?\n/).filter((l) => l.startsWith('worktree ')).map((l) => norm(l.slice(9)))
const branches = (): string[] => git(root, 'branch', '--format=%(refname:short)').split(/\r?\n/).filter(Boolean).sort()

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-leadgit-')))
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'user.name', 'Lead')
  git(root, 'config', 'user.email', 'lead@orgai.local')
  git(root, 'config', 'core.autocrlf', 'false')
  put(root, 'package.json', '{"name":"fixture"}\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'initial')
})

afterEach(() => {
  try {
    git(root, 'worktree', 'prune')
  } catch {
    /* ignore */
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

describe('a lead whose report still runs when its turn ends (real git)', () => {
  it('is merged once, after it really finished, and both copies are removed cleanly', async () => {
    await prepareRepo(root)
    // Where Claude Code puts them: the lead in the main checkout's .claude/worktrees, its report inside the lead's copy.
    const leadPath = join(root, '.claude', 'worktrees', 'agent-lead')
    git(root, 'worktree', 'add', '-q', '-b', 'worktree-agent-lead', leadPath)
    const childPath = join(leadPath, '.claude', 'worktrees', 'agent-c1')
    git(leadPath, 'worktree', 'add', '-q', '-b', 'worktree-agent-c1', childPath)
    put(leadPath, 'src/lead.js', 'export const lead = 1\n')
    put(childPath, 'src/child.js', 'export const child = 1\n')

    const ctx = fakeCtx({ project: project({ path: root }) })
    const agent = (id: string, name: string): AgentInstance => ({ id, roleId: null, roleSlug: name, name, parentId: 'root', spawnToolUseId: null, state: 'done', activity: '', inputTokens: 0, outputTokens: 0, costUsd: 0, startedAt: 0 })
    const agents = new Map([
      ['lead', agent('lead', 'Lead')],
      ['c1', agent('c1', 'Engineer')]
    ])
    const busy = new Map<string, string>()
    const notes: string[] = []
    const integrator = new WorktreeIntegrator(ctx, { agent: (id) => agents.get(id), setWorktree: () => {}, notify: (t) => notes.push(t), busyWith: (id) => busy.get(id) ?? null })
    const lead: WorktreeInfo = { path: leadPath, branch: 'worktree-agent-lead', status: 'active', mergeTarget: 'main' }
    integrator.track('lead', lead)
    integrator.track('c1', { path: childPath, branch: 'worktree-agent-c1', status: 'active', mergeTarget: 'parent', parentAgentId: 'lead', parentBranch: lead.branch })

    // 1. The lead's turn ends while its report runs.
    busy.set('lead', '1 report still running')
    await integrator.onSubagentFinished('lead')
    expect(integrator.worktreeOf('lead')?.status).toBe('waiting-children')
    expect(existsSync(join(leadPath, '.git'))).toBe(true)
    expect(existsSync(join(root, 'src', 'lead.js'))).toBe(false)
    expect(listed()).toContain(norm(leadPath))

    // 2. The report ends and merges into the lead's copy; the lead is about to be resumed with its hand-back.
    busy.set('lead', 'a hand-back it is about to be resumed with')
    await integrator.onSubagentFinished('c1')
    expect(integrator.worktreeOf('c1')?.status).toBe('merged')
    expect(existsSync(join(leadPath, 'src', 'child.js'))).toBe(true)
    expect(existsSync(childPath)).toBe(false)
    // Before the fix the lead was merged into main and its copy removed right here, while it was being resumed.
    expect(integrator.worktreeOf('lead')?.status).toBe('waiting-children')
    expect(existsSync(join(root, 'src', 'child.js'))).toBe(false)
    expect(git(leadPath, 'rev-parse', '--show-toplevel').toLowerCase()).toBe(norm(leadPath))

    // 3. Resumed: its copy is its own, it keeps working there.
    integrator.agentResumed('lead')
    busy.delete('lead')
    expect(integrator.toolRefusal('lead', leadPath)).toBeNull()
    put(leadPath, 'src/lead2.js', 'export const more = 1\n')

    // 4. It really finishes: one merge into the main checkout, then a clean removal.
    await integrator.onSubagentFinished('lead')
    expect(integrator.worktreeOf('lead')?.status).toBe('merged')
    for (const f of ['lead.js', 'lead2.js', 'child.js']) expect(existsSync(join(root, 'src', f))).toBe(true)
    expect(existsSync(leadPath)).toBe(false)
    expect(listed()).toEqual([norm(root)])
    expect(branches()).toEqual(['main'])
    // No folder was left beside it (a removal moved aside and stopped part way would leave one).
    expect(readdirSync(join(root, '.claude', 'worktrees'))).toEqual([])
    expect(notes.filter((n) => /Lead's report was merged into the main checkout/.test(n))).toHaveLength(1)
    expect(notes.join('\n')).not.toMatch(/could not be removed/)

    // 5. A late tool call from the lead is refused: its copy is gone, and from there git would reach the main checkout.
    expect(integrator.toolRefusal('lead', leadPath)).toMatch(/was already merged and its copy removed/)
  })
})
