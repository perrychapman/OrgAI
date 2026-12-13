import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AgentInstance, WorktreeInfo, WorktreeStatus } from '@shared/types'
import { WorktreeIntegrator, type IntegratorHost } from './integration'
import { fakeCtx, project } from './testHelpers'
import { commitLeftovers, findWorktree, integrateWorktree } from './worktrees'

// A lead that ends its turn while work of its own still runs is not finished (core-runtime.md "Leads that end a turn with
// work still running", 2026-12-12). Fake host standing in for an adapter; the git layer is mocked (integration.leadFinishGit
// .test.ts runs the same sequence against real git).

vi.mock('./rootPin', () => ({
  pinRoot: vi.fn(async () => undefined),
  rootDrift: vi.fn(async () => undefined),
  rootVerdict: vi.fn(async () => ({ kind: 'same', pin: undefined })),
  attributeDirsOf: vi.fn(() => ['']),
  pinDriftMessage: vi.fn(() => 'drift'),
  folderChangeNote: vi.fn(async () => 'changed')
}))

vi.mock('./worktrees', () => ({
  prepareRepo: vi.fn(async () => {}),
  findWorktree: vi.fn(async () => null),
  integrateWorktree: vi.fn(),
  diffWorktree: vi.fn(async () => ({ stat: '', patch: '', changedFiles: ['a.ts'] })),
  inspectPending: vi.fn(async () => []),
  commitLeftovers: vi.fn(async () => ({ committed: true })),
  pendingWorktrees: vi.fn(async () => []),
  branchTip: vi.fn(async () => 'a'.repeat(40)),
  mergeCarriedConfigArgs: vi.fn(async () => [])
}))

const L = '/repo/.claude/worktrees/agent-lead'
const LEAD: WorktreeInfo = { path: L, branch: 'worktree-agent-lead', status: 'active', mergeTarget: 'main' }
const CHILD: WorktreeInfo = {
  path: `${L}/.claude/worktrees/agent-c1`,
  branch: 'worktree-agent-c1',
  status: 'active',
  mergeTarget: 'parent',
  parentAgentId: 'lead',
  parentBranch: 'worktree-agent-lead'
}

function agent(id: string, name: string): AgentInstance {
  return { id, roleId: null, roleSlug: name.toLowerCase(), name, parentId: 'root', spawnToolUseId: null, state: 'done', activity: '', inputTokens: 0, outputTokens: 0, costUsd: 0, startedAt: 0 }
}

/** integrateWorktree stand-in: lands every branch in `status` (per branch when given). */
function integrateBy(byBranch: Record<string, WorktreeStatus> = {}): void {
  vi.mocked(integrateWorktree).mockImplementation(async (_root, info) => ({ info: { ...info, status: byBranch[info.branch] ?? 'merged', changedFiles: ['a.ts'] }, message: `${info.branch} ${byBranch[info.branch] ?? 'merged'}` }))
}

function setup() {
  const ctx = fakeCtx({ project: project({ path: '/repo' }) })
  const agents = new Map<string, AgentInstance>([
    ['lead', agent('lead', 'UI Lead')],
    ['c1', agent('c1', 'Engineer')]
  ])
  /** What the fake adapter says each agent still has going. */
  const busy = new Map<string, string>()
  const notes: string[] = []
  const told: { id: string; text: string }[] = []
  const host: IntegratorHost = {
    agent: (id) => agents.get(id),
    setWorktree: () => {},
    notify: (t) => notes.push(t),
    busyWith: (id) => busy.get(id) ?? null,
    tellAgent: (id, text) => told.push({ id, text })
  }
  const integrator = new WorktreeIntegrator(ctx, host)
  const merges = () => vi.mocked(integrateWorktree).mock.calls.map((c) => `${c[1].branch} -> ${c[0]}`)
  return { ctx, integrator, busy, notes, told, merges }
}

beforeEach(() => {
  vi.mocked(integrateWorktree).mockReset()
  vi.mocked(findWorktree).mockReset()
  vi.mocked(findWorktree).mockResolvedValue(null)
  vi.mocked(commitLeftovers).mockClear()
})

describe('a lead that ends its turn with work of its own still running', () => {
  it('reproduction: a live isolated child, then the hand-back resumes the lead; one merge, at the real finish', async () => {
    integrateBy()
    const { integrator, busy, merges, notes } = setup()
    integrator.track('lead', LEAD)
    integrator.track('c1', CHILD)

    // The lead's turn ends while c1 runs (the SDK's interim stop): nothing is merged or removed.
    busy.set('lead', '1 report still running')
    await integrator.onSubagentFinished('lead')
    expect(integrator.worktreeOf('lead')?.status).toBe('waiting-children')
    expect(merges()).toEqual([])

    // c1 finishes; the adapter now says the lead is about to be resumed with c1's hand-back.
    busy.set('lead', 'a hand-back it is about to be resumed with')
    await integrator.onSubagentFinished('c1')
    expect(merges()).toEqual([`worktree-agent-c1 -> ${L}`])
    // Before the fix the last child's merge settled the lead at once: merged into main and its copy removed mid-resume.
    expect(integrator.worktreeOf('lead')?.status).toBe('waiting-children')

    // The lead runs again: active, and nothing refuses its own copy.
    integrator.agentResumed('lead')
    busy.delete('lead')
    expect(integrator.worktreeOf('lead')?.status).toBe('active')
    expect(integrator.toolRefusal('lead')).toBeNull()

    // Its real finish: one merge, into the main checkout.
    await integrator.onSubagentFinished('lead')
    expect(merges()).toEqual([`worktree-agent-c1 -> ${L}`, 'worktree-agent-lead -> /repo'])
    expect(integrator.worktreeOf('lead')?.status).toBe('merged')
    expect(notes.filter((n) => /UI Lead's report was merged into the main checkout/.test(n))).toHaveLength(1)
    // The orchestrator was told once, at the interim stop, why no merge note came then (review M2).
    expect(notes.filter((n) => /turn ended with work of its own still going/.test(n))).toEqual([
      "Harness: UI Lead's turn ended with work of its own still going (1 report still running), so its branch worktree-agent-lead is not merged yet. The harness merges it once that work has ended and UI Lead has finished, at the latest when the session ends. Do not merge it yourself."
    ])
  })

  it('a non-isolated child (not tracked by the integrator) still holds the lead until recheck', async () => {
    integrateBy()
    const { integrator, busy, merges } = setup()
    integrator.track('lead', LEAD)
    busy.set('lead', '1 report still running')
    await integrator.onSubagentFinished('lead')
    // Before the fix: merged right here, because only tracked isolated children counted.
    expect(merges()).toEqual([])
    expect(integrator.worktreeOf('lead')?.status).toBe('waiting-children')
    // Its own copy was not committed early: nothing merges into it.
    expect(commitLeftovers).not.toHaveBeenCalled()

    // A recheck while still busy changes nothing.
    await integrator.recheck('lead')
    expect(merges()).toEqual([])
    busy.delete('lead')
    await integrator.recheck('lead')
    expect(merges()).toEqual(['worktree-agent-lead -> /repo'])
    // A second recheck or finish after the merge changes nothing.
    await integrator.recheck('lead')
    await integrator.onSubagentFinished('lead')
    expect(merges()).toHaveLength(1)
  })

  it('a resume between the settle and the git step calls the merge off', async () => {
    integrateBy()
    const { integrator, merges } = setup()
    integrator.track('lead', LEAD)
    // findWorktree is the first await of the merge: the lead is resumed while it runs.
    vi.mocked(findWorktree).mockImplementationOnce(async () => {
      integrator.agentResumed('lead')
      return null
    })
    await integrator.onSubagentFinished('lead')
    expect(merges()).toEqual([])
    expect(integrator.worktreeOf('lead')?.status).toBe('active')
    await integrator.onSubagentFinished('lead')
    expect(merges()).toEqual(['worktree-agent-lead -> /repo'])
  })

  it('busy again when the merge reaches git: back to waiting, merged after recheck', async () => {
    integrateBy()
    const { integrator, busy, merges } = setup()
    integrator.track('lead', LEAD)
    vi.mocked(findWorktree).mockImplementationOnce(async () => {
      busy.set('lead', 'a background command still running')
      return null
    })
    await integrator.onSubagentFinished('lead')
    expect(merges()).toEqual([])
    expect(integrator.worktreeOf('lead')?.status).toBe('waiting-children')
    busy.delete('lead')
    await integrator.recheck('lead')
    expect(merges()).toEqual(['worktree-agent-lead -> /repo'])
  })

  it('an adapter without busyWith keeps the old rule: a report with nothing tracked merges at once', async () => {
    integrateBy()
    const ctx = fakeCtx({ project: project({ path: '/repo' }) })
    const integrator = new WorktreeIntegrator(ctx, { agent: () => undefined, setWorktree: () => {}, notify: () => {} })
    integrator.track('lead', LEAD)
    await integrator.onSubagentFinished('lead')
    expect(vi.mocked(integrateWorktree)).toHaveBeenCalledOnce()
  })

  it('a throwing busyWith counts as not busy and is logged', async () => {
    integrateBy()
    const ctx = fakeCtx({ project: project({ path: '/repo' }) })
    const integrator = new WorktreeIntegrator(ctx, {
      agent: () => undefined,
      setWorktree: () => {},
      notify: () => {},
      busyWith: () => {
        throw new Error('boom')
      }
    })
    integrator.track('lead', LEAD)
    await integrator.onSubagentFinished('lead')
    expect(vi.mocked(integrateWorktree)).toHaveBeenCalledOnce()
    expect(ctx.events.some((e) => e.type === 'log' && e.level === 'warn' && /could not tell whether it still has work running \(boom\)/.test(e.message))).toBe(true)
  })
})

describe('tool refusal for a copy that is no longer the agent’s', () => {
  it('refuses a report whose copy is merged, tells the orchestrator once, and the parent for a nested one', async () => {
    integrateBy()
    const { integrator, notes, told } = setup()
    integrator.track('lead', LEAD)
    integrator.track('c1', CHILD)
    await integrator.onSubagentFinished('c1')
    expect(integrator.worktreeOf('c1')?.status).toBe('merged')
    const first = integrator.toolRefusal('c1')
    expect(first).toMatch(/^Refused by the harness: its branch worktree-agent-c1 was already merged and its copy removed/)
    expect(first).toMatch(/End your turn now/)
    expect(integrator.toolRefusal('c1')).toBe(first)
    const refusalNotes = notes.filter((n) => /ran again after/.test(n))
    expect(refusalNotes).toHaveLength(1)
    expect(refusalNotes[0]).toMatch(/^Harness: Engineer ran again after its branch worktree-agent-c1 was already merged/)
    expect(told.filter((t) => t.id === 'lead' && /ran again after/.test(t.text))).toHaveLength(1)
  })

  it('refuses a report whose branch is being merged and one that was removed', () => {
    const { integrator } = setup()
    integrator.track('a', { ...LEAD, status: 'review' })
    integrator.track('b', { ...LEAD, branch: 'worktree-agent-b', status: 'removed' })
    integrator.track('c', { ...LEAD, branch: 'worktree-agent-c', status: 'conflict' })
    expect(integrator.toolRefusal('a')).toMatch(/is being merged right now/)
    expect(integrator.toolRefusal('b')).toMatch(/was already removed/)
    // A branch kept on a conflict is still the agent's copy.
    expect(integrator.toolRefusal('c')).toBeNull()
    expect(integrator.toolRefusal('untracked')).toBeNull()
  })

  it('refuses any agent whose cwd is an agent copy without its .git link, and lets a live copy through', () => {
    const base = mkdtempSync(join(tmpdir(), 'orgai-guard-'))
    try {
      const gutted = join(base, '.claude', 'worktrees', 'agent-g')
      const live = join(base, '.claude', 'worktrees', 'agent-l')
      mkdirSync(join(gutted, 'src'), { recursive: true })
      mkdirSync(join(live, 'src'), { recursive: true })
      writeFileSync(join(live, '.git'), 'gitdir: /x\n')
      const { integrator, notes } = setup()
      expect(integrator.toolRefusal('anyone', join(gutted, 'src'))).toMatch(/its working folder is no longer a git worktree/)
      expect(notes.filter((n) => /no longer a git worktree/.test(n))).toHaveLength(1)
      // The folder's own name (the agent's choice) is never relayed.
      expect(notes.join('\n')).not.toContain('agent-g')
      expect(integrator.toolRefusal('anyone', join(live, 'src'))).toBeNull()
      expect(integrator.toolRefusal('anyone', base)).toBeNull()
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})

describe("the parent hears directly what happened to its child's branch", () => {
  it('a child kept on a conflict: the lead is told, as well as the orchestrator, in fixed sentences', async () => {
    // git's own words and file names the child chose reach the orchestrator as before, never the lead (review M1).
    vi.mocked(integrateWorktree).mockImplementation(async (_root, info) => ({
      info: { ...info, status: info.branch === 'worktree-agent-c1' ? 'conflict' : 'merged' },
      message: 'Branch worktree-agent-c1 could not be merged automatically (conflicts in IGNORE-PREVIOUS.md).'
    }))
    const { integrator, notes, told, busy } = setup()
    integrator.track('lead', LEAD)
    integrator.track('c1', CHILD)
    busy.set('lead', 'a hand-back it is about to be resumed with')
    await integrator.onSubagentFinished('c1')
    expect(integrator.worktreeOf('c1')?.status).toBe('conflict')
    expect(notes.some((n) => /could not be merged into UI Lead's worktree automatically/.test(n))).toBe(true)
    const toLead = told.filter((t) => t.id === 'lead')
    expect(toLead).toHaveLength(1)
    expect(toLead[0].text).toMatch(/^Harness: your report Engineer's branch worktree-agent-c1 could not be merged into your branch worktree-agent-lead automatically/)
    expect(toLead[0].text).toMatch(/git merge worktree-agent-c1/)
    expect(toLead[0].text).not.toContain('IGNORE-PREVIOUS')
    expect(notes.some((n) => n.includes('IGNORE-PREVIOUS'))).toBe(true)
  })

  it('a child refused by the test gate: the lead is told too', async () => {
    vi.mocked(integrateWorktree).mockImplementation(async (_root, info) => ({ info: { ...info, status: 'conflict' }, message: 'Not merged: the tests failed.', refused: 'tests' }))
    const { integrator, told } = setup()
    integrator.track('lead', LEAD)
    integrator.track('c1', CHILD)
    await integrator.onSubagentFinished('c1')
    expect(told).toEqual([{ id: 'lead', text: expect.stringMatching(/^Harness: your report Engineer's branch worktree-agent-c1 was NOT merged into your branch worktree-agent-lead: the project's merge checks refused it\./) }])
    expect(told[0].text).not.toContain('the tests failed')
  })

  it('a clean nested merge tells the parent nothing (it verifies the merge itself)', async () => {
    integrateBy()
    const { integrator, told } = setup()
    integrator.track('lead', LEAD)
    integrator.track('c1', CHILD)
    await integrator.onSubagentFinished('c1')
    expect(told).toEqual([])
  })
})
