import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentInstance, RunEvent, WorktreeInfo } from '@shared/types'
import { CodexAdapter, type CodexServerLike } from './codex'
import type { CodexAppServerOptions } from './codexAppServer'
import { fakeCtx, project, role } from './testHelpers'
import type { RuntimeContext, RuntimeSession } from './types'

/**
 * A lead (an isolated report that delegates) that ends its turn while its own reports still run is not finished
 * (integration.ts top comment, core-runtime.md "Leads that end a turn with work still running"): its branch is not merged
 * and its copy is not removed until that work has ended and it has finished. A report whose copy is gone has its tool calls
 * refused. The git layer is faked: worktrees are folders with a `.git` file, a merge removes the folder and is recorded.
 */

const git = vi.hoisted(() => ({
  /** [merge root, branch] of every integrateWorktree call, in order. */
  merges: [] as [string, string][]
}))

vi.mock('./worktrees', async (importOriginal) => {
  const orig = await importOriginal<typeof import('./worktrees')>()
  return {
    ...orig,
    isGitRepo: () => true,
    prepareRepo: async () => {},
    inspectPending: async () => [],
    findWorktree: async () => undefined,
    commitLeftovers: async () => ({ committed: false }),
    integrateWorktree: async (root: string, info: WorktreeInfo) => {
      git.merges.push([root, info.branch])
      rmSync(info.path, { recursive: true, force: true })
      return { info: { ...info, status: 'merged' }, message: `Merged ${info.branch}.` }
    }
  }
})

vi.mock('./codexAgents', async (importOriginal) => {
  const orig = await importOriginal<typeof import('./codexAgents')>()
  return {
    ...orig,
    createAgentWorktree: async (cwd: string, agentId: string) => {
      const path = join(cwd, '.claude', 'worktrees', `agent-${agentId}`)
      mkdirSync(path, { recursive: true })
      writeFileSync(join(path, '.git'), 'gitdir: fake')
      return { path, branch: `worktree-agent-${agentId}` }
    }
  }
})

/** A scripted app-server; turn ids are `<thread>-t<n>` so a test can complete the turn it means. */
class FakeServer implements CodexServerLike {
  requests: { method: string; params: any }[] = []
  private notify_: ((m: string, p: unknown) => void)[] = []
  private serverRequest_?: (m: string, p: unknown) => Promise<unknown>
  private threadCount = 0
  private turns = new Map<string, number>()
  readonly exited: Promise<void>
  private markExited!: () => void
  closed = false
  constructor(readonly options: CodexAppServerOptions) {
    this.exited = new Promise((r) => (this.markExited = r))
  }
  async start(): Promise<unknown> {
    return {}
  }
  async request<T>(method: string, params?: any): Promise<T> {
    this.requests.push({ method, params })
    switch (method) {
      case 'thread/start':
        return { thread: { id: `th-${++this.threadCount}` }, model: 'gpt-test' } as T
      case 'turn/start': {
        const n = (this.turns.get(params.threadId) ?? 0) + 1
        this.turns.set(params.threadId, n)
        return { turn: { id: `${params.threadId}-t${n}` } } as T
      }
      case 'turn/steer':
        return { turnId: params.expectedTurnId } as T
      default:
        return {} as T
    }
  }
  notify(): void {}
  onNotification(h: (m: string, p: unknown) => void): () => void {
    this.notify_.push(h)
    return () => void this.notify_.splice(this.notify_.indexOf(h), 1)
  }
  onServerRequest(h: (m: string, p: unknown) => Promise<unknown>): void {
    this.serverRequest_ = h
  }
  onExit(): () => void {
    return () => {}
  }
  close(): void {
    if (this.closed) return
    this.closed = true
    this.markExited()
  }
  push(method: string, params: unknown): void {
    for (const h of [...this.notify_]) h(method, params)
  }
  ask(method: string, params: unknown): Promise<any> {
    return this.serverRequest_!(method, params) as Promise<any>
  }
  turnStarts(threadId: string): any[] {
    return this.requests.filter((r) => r.method === 'turn/start' && r.params.threadId === threadId)
  }
  /** The last turn this server started on a thread (its id). */
  lastTurn(threadId: string): string {
    return `${threadId}-t${this.turns.get(threadId) ?? 0}`
  }
}

// Orchestrator -> team lead (writes, delegates) -> engineer (writes, isolated) + reviewer (read-only, shares the lead's copy).
const roles = [
  role({ id: 'r-orch', slug: 'orch', name: 'Orchestrator', canSpawn: true, spawnable: ['r-tl'] }),
  role({ id: 'r-tl', slug: 'tl', name: 'Team lead', tools: ['Read', 'Edit', 'Write'], canSpawn: true, spawnable: ['r-eng', 'r-rev'], reportsTo: 'r-orch' }),
  role({ id: 'r-eng', slug: 'engineer', name: 'Engineer', tools: ['Read', 'Edit', 'Write'], reportsTo: 'r-tl' }),
  role({ id: 'r-rev', slug: 'reviewer', name: 'Reviewer', tools: ['Read', 'Grep'], reportsTo: 'r-tl' })
]

describe('Codex lead finish (a lead with work still running is not integrated)', () => {
  let dir = ''
  let session: RuntimeSession | undefined
  beforeEach(() => {
    git.merges.length = 0
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-codex-lead-')))
  })
  afterEach(async () => {
    await session?.stop()
    session = undefined
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  })

  async function start(over: Partial<RuntimeContext> = {}) {
    const servers: FakeServer[] = []
    const adapter = new CodexAdapter({
      createServer: (options) => {
        const s = new FakeServer(options)
        servers.push(s)
        return s
      }
    })
    const ctx = fakeCtx({ roles, project: project({ path: dir, roles, isolateWriters: true }), continuationDelayMs: 5, autoContinue: false, ...over })
    session = await adapter.start(ctx)
    await vi.waitFor(() => expect(servers[0]?.turnStarts('th-1')).toHaveLength(1))
    return { s: servers[0]!, ctx }
  }

  const call = (s: FakeServer, threadId: string, callId: string, tool: string, args: Record<string, unknown>) =>
    s.ask('item/tool/call', { threadId, turnId: s.lastTurn(threadId), callId, namespace: null, tool, arguments: args })
  const finish = (s: FakeServer, threadId: string, text: string, status = 'completed') => {
    s.push('item/completed', { threadId, turnId: s.lastTurn(threadId), item: { type: 'agentMessage', id: `m-${threadId}-${s.lastTurn(threadId)}`, text, phase: 'final_answer' } })
    s.push('turn/completed', { threadId, turn: { id: s.lastTurn(threadId), status, items: [], error: null } })
  }
  const agentBy = (ctx: ReturnType<typeof fakeCtx>, handle: string): AgentInstance =>
    ctx.events.filter((e): e is Extract<RunEvent, { type: 'agent.upsert' }> => e.type === 'agent.upsert' && e.agent.handle === handle).pop()!.agent
  const rootRows = (ctx: ReturnType<typeof fakeCtx>, needle: string) =>
    ctx.events.filter((e) => e.type === 'transcript' && e.entry.agentId === 'root' && e.entry.block.kind === 'system' && e.entry.block.text.includes(needle))
  const settle = () => new Promise((r) => setTimeout(r, 40))

  /** Root spawns the lead (th-2); the lead spawns `childRole` (th-3). */
  async function leadWithChild(s: FakeServer, ctx: ReturnType<typeof fakeCtx>, childRole: 'engineer' | 'reviewer') {
    expect(await call(s, 'th-1', 'c1', 'spawn_report', { role: 'tl', brief: 'Lead the login work' })).toMatchObject({ success: true })
    const lead = agentBy(ctx, 'tl-1')
    expect(lead.worktree).toMatchObject({ status: 'active', mergeTarget: 'main' })
    expect(await call(s, 'th-2', 'c2', 'spawn_report', { role: childRole, brief: 'Do a part' })).toMatchObject({ success: true })
    const childStart = s.requests.filter((r) => r.method === 'thread/start')[2]!.params
    return { lead, childCwd: childStart.cwd as string }
  }

  it('an isolated child: the lead waits, the child merges into its copy, the hand-back resumes it, it merges once at its real finish', async () => {
    const { s, ctx } = await start()
    const { lead, childCwd } = await leadWithChild(s, ctx, 'engineer')
    const eng = agentBy(ctx, 'engineer-1')
    expect(childCwd.startsWith(lead.worktree!.path)).toBe(true)

    // The lead ends its turn while its engineer still runs: not integrated, nothing removed.
    finish(s, 'th-2', 'Delegated; waiting for the engineer')
    await settle()
    expect(agentBy(ctx, 'tl-1').worktree?.status).toBe('waiting-children')
    expect(git.merges).toEqual([])
    expect(existsSync(join(lead.worktree!.path, '.git'))).toBe(true)

    // The engineer finishes: it merges into the lead's copy, and its report resumes the lead, which is active again.
    finish(s, 'th-3', 'Engineer done')
    await vi.waitFor(() => expect(git.merges).toEqual([[lead.worktree!.path, eng.worktree!.branch]]))
    await vi.waitFor(() => expect(s.turnStarts('th-2')).toHaveLength(2))
    expect(JSON.stringify(s.turnStarts('th-2')[1].params.input)).toContain('Engineer done')
    await settle()
    expect(agentBy(ctx, 'tl-1').worktree?.status).toBe('active')
    // Its copy is still there while it works on the hand-back (the old code merged and removed it here).
    expect(git.merges.filter(([, b]) => b === lead.worktree!.branch)).toEqual([])
    expect(existsSync(lead.worktree!.path)).toBe(true)

    // The lead's real finish: integrated into the main checkout exactly once.
    finish(s, 'th-2', 'All done')
    await vi.waitFor(() => expect(agentBy(ctx, 'tl-1').worktree?.status).toBe('merged'))
    await settle()
    expect(git.merges.filter(([, b]) => b === lead.worktree!.branch)).toEqual([[dir, lead.worktree!.branch]])
  })

  it('a non-isolated child: the lead is not integrated until that child has ended and its report was handled', async () => {
    const { s, ctx } = await start()
    const { lead, childCwd } = await leadWithChild(s, ctx, 'reviewer')
    // The reviewer cannot write, so it works in the lead's copy and has no branch of its own.
    expect(childCwd).toBe(lead.worktree!.path)
    expect(agentBy(ctx, 'reviewer-1').worktree).toBeUndefined()

    finish(s, 'th-2', 'Waiting for the review')
    await settle()
    expect(agentBy(ctx, 'tl-1').worktree?.status).toBe('waiting-children')
    expect(git.merges).toEqual([])
    expect(existsSync(join(lead.worktree!.path, '.git'))).toBe(true)

    finish(s, 'th-3', 'Looks good')
    await vi.waitFor(() => expect(s.turnStarts('th-2')).toHaveLength(2))
    await settle()
    expect(agentBy(ctx, 'tl-1').worktree?.status).toBe('active')
    expect(git.merges).toEqual([])

    finish(s, 'th-2', 'Reviewed and done')
    await vi.waitFor(() => expect(git.merges).toEqual([[dir, lead.worktree!.branch]]))
    await settle()
    expect(git.merges).toHaveLength(1)
  })

  it('a waiting lead whose only child is interrupted (no hand-back) merges then: nothing waits forever', async () => {
    const { s, ctx } = await start()
    const { lead } = await leadWithChild(s, ctx, 'reviewer')
    finish(s, 'th-2', 'Waiting for the review')
    await settle()
    expect(agentBy(ctx, 'tl-1').worktree?.status).toBe('waiting-children')
    s.push('turn/completed', { threadId: 'th-3', turn: { id: s.lastTurn('th-3'), status: 'interrupted', items: [], error: null } })
    await vi.waitFor(() => expect(git.merges).toEqual([[dir, lead.worktree!.branch]]))
    expect(s.turnStarts('th-2')).toHaveLength(1)
  })

  it('a report that finished with nothing going merges at once, as before; then its calls are refused and the orchestrator is told once', async () => {
    const { s, ctx } = await start()
    expect(await call(s, 'th-1', 'c1', 'spawn_report', { role: 'tl', brief: 'Lead the login work' })).toMatchObject({ success: true })
    const lead = agentBy(ctx, 'tl-1')
    finish(s, 'th-2', 'Done')
    await vi.waitFor(() => expect(agentBy(ctx, 'tl-1').worktree?.status).toBe('merged'))
    expect(git.merges).toEqual([[dir, lead.worktree!.branch]])

    // It runs again anyway (a stray turn): every command, file change and tool call is declined with the refusal text.
    s.push('turn/started', { threadId: 'th-2', turn: { id: 'th-2-stray' } })
    const cmd = await s.ask('item/commandExecution/requestApproval', { threadId: 'th-2', turnId: 'th-2-stray', itemId: 'i1', command: 'git status', cwd: lead.worktree!.path, startedAtMs: 1 })
    expect(cmd).toEqual({ decision: 'decline' })
    expect(await s.ask('item/commandExecution/requestApproval', { threadId: 'th-2', turnId: 'th-2-stray', itemId: 'i2', command: 'git commit -am x', startedAtMs: 1 })).toEqual({ decision: 'decline' })
    expect(await s.ask('item/fileChange/requestApproval', { threadId: 'th-2', turnId: 'th-2-stray', itemId: 'f1', startedAtMs: 1 })).toEqual({ decision: 'decline' })
    const spawn = await s.ask('item/tool/call', { threadId: 'th-2', turnId: 'th-2-stray', callId: 'c9', namespace: null, tool: 'spawn_report', arguments: { role: 'engineer', brief: 'x' } })
    expect(spawn.success).toBe(false)
    expect(spawn.contentItems[0].text).toContain('Refused by the harness')
    expect(s.requests.filter((r) => r.method === 'thread/start')).toHaveLength(2)
    // The agent hears it once in its running turn; the user was never asked.
    const steers = s.requests.filter((r) => r.method === 'turn/steer' && r.params.threadId === 'th-2')
    expect(steers).toHaveLength(1)
    expect(JSON.stringify(steers[0].params.input)).toContain('Refused by the harness')
    expect(ctx.requestPermission).not.toHaveBeenCalled()
    await settle()
    expect(rootRows(ctx, 'ran again after')).toHaveLength(1)

    // A message to it is not delivered (it would start a turn in a copy that is gone).
    const before = s.turnStarts('th-2').length
    const msg = await call(s, 'th-1', 'c3', 'message_agent', { to: 'tl-1', message: 'One more thing' })
    expect(msg.success).toBe(false)
    expect(s.turnStarts('th-2')).toHaveLength(before)
  })

  it('a report whose working folder lost its .git is refused even while its copy is tracked as active; the root never is', async () => {
    const { s, ctx } = await start()
    expect(await call(s, 'th-1', 'c1', 'spawn_report', { role: 'tl', brief: 'Lead' })).toMatchObject({ success: true })
    const lead = agentBy(ctx, 'tl-1')
    rmSync(join(lead.worktree!.path, '.git'), { force: true })
    expect(await s.ask('item/commandExecution/requestApproval', { threadId: 'th-2', turnId: s.lastTurn('th-2'), itemId: 'i1', command: 'git status', startedAtMs: 1 })).toEqual({ decision: 'decline' })
    expect(ctx.requestPermission).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(rootRows(ctx, 'is no longer a git worktree')).toHaveLength(1))
    // The root is never refused: its command goes to the usual card.
    expect(await s.ask('item/commandExecution/requestApproval', { threadId: 'th-1', turnId: s.lastTurn('th-1'), itemId: 'i2', command: 'git status', cwd: dir, startedAtMs: 1 })).not.toEqual({ decision: 'decline' })
  })
})
