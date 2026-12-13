import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Role, RunEvent, WorktreeInfo, WorktreeStatus } from '@shared/types'

// A lead (an isolated report that delegates) whose turn ends while its own work still runs is not finished
// (core-runtime.md "Leads that end a turn with work still running", 2026-12-12): its branch is not merged and its copy not
// removed until that work has ended and it has really finished. Before this, the interim stop merged the lead's branch and
// removed its copy while the CLI was about to resume it, and the resumed lead's git commands ran in the main checkout.
// A scripted stand-in for the CLI and a stand-in git layer; no tokens, no git.
const sdk = vi.hoisted(() => {
  type Msg = Record<string, unknown>
  class FakeQuery {
    inputs: Msg[] = []
    stopped: string[] = []
    private waiters: ((r: IteratorResult<Msg>) => void)[] = []
    private out: Msg[] = []
    private done = false
    constructor(
      prompt: AsyncIterable<Msg>,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      readonly options: Record<string, any>
    ) {
      void (async () => {
        for await (const m of prompt) this.inputs.push(m)
        this.end()
      })()
    }
    emit(m: Msg): void {
      const w = this.waiters.shift()
      if (w) w({ value: m, done: false })
      else this.out.push(m)
    }
    end(): void {
      this.done = true
      for (const w of this.waiters.splice(0)) w({ value: undefined as never, done: true })
    }
    [Symbol.asyncIterator](): AsyncIterator<Msg> {
      return {
        next: () => {
          if (this.out.length) return Promise.resolve({ value: this.out.shift()!, done: false })
          if (this.done) return Promise.resolve({ value: undefined as never, done: true })
          return new Promise((resolve) => this.waiters.push(resolve))
        }
      }
    }
    async setMcpServers() {
      return { added: [], removed: [], errors: {} }
    }
    async mcpServerStatus() {
      return []
    }
    async interrupt() {}
    async stopTask(id: string) {
      this.stopped.push(id)
    }
    async supportedModels() {
      return []
    }
    async getContextUsage() {
      return { rawMaxTokens: 200_000 }
    }
    close(): void {
      this.end()
    }
  }
  return { FakeQuery, queries: [] as FakeQuery[] }
})
vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@anthropic-ai/claude-agent-sdk')>()
  return {
    ...orig,
    query: (args: { prompt: AsyncIterable<Record<string, unknown>>; options: Record<string, unknown> }) => {
      const q = new sdk.FakeQuery(args.prompt, args.options)
      sdk.queries.push(q)
      return q
    }
  }
})

// The git layer: every merge is recorded (where it ran, which branch) and lands as `outcome` says (merged by default).
const git = vi.hoisted(() => ({ merges: [] as { root: string; branch: string }[], outcome: new Map<string, string>() }))
vi.mock('./worktrees', async (importOriginal) => {
  const orig = await importOriginal<typeof import('./worktrees')>()
  return {
    ...orig,
    isGitRepo: () => true,
    prepareRepo: async () => {},
    findWorktree: async () => null,
    inspectPending: async () => [],
    commitLeftovers: async () => ({ committed: false }),
    integrateWorktree: async (root: string, info: WorktreeInfo) => {
      git.merges.push({ root, branch: info.branch })
      const status = (git.outcome.get(info.branch) ?? 'merged') as WorktreeStatus
      return { info: { ...info, status }, message: `${status} message` }
    }
  }
})

import { BACKGROUND_HANDBACK_WAIT_MS, ClaudeSession, TOOL_REFUSAL_CHECK_FAILED } from './claude'
import { fakeCtx, project, role, runSummary } from './testHelpers'

type Fake = InstanceType<typeof sdk.FakeQuery>
type HookOut = Record<string, any>
type Hook = (i: unknown, id: string, o: unknown) => Promise<HookOut>

const sessions: ClaudeSession[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const s of sessions.splice(0)) await s.stop()
  sdk.queries.length = 0
  git.merges.length = 0
  git.outcome.clear()
})

// orchestrator -> lead (writes, delegates) -> engineer (writes: isolated, nested) and reader (read-only: shares the lead's copy).
const roles = (): Role[] => [
  role({ id: 'r-orch', slug: 'orch', name: 'Orchestrator', canSpawn: true, spawnable: ['r-lead', 'r-eng'] }),
  role({ id: 'r-lead', slug: 'lead', name: 'Lead', tools: ['Read', 'Edit', 'Write', 'Bash'], canSpawn: true, spawnable: ['r-eng', 'r-rdr'], reportsTo: 'r-orch' }),
  role({ id: 'r-eng', slug: 'engineer', name: 'Engineer', tools: ['Read', 'Edit', 'Write'], reportsTo: 'r-lead' }),
  role({ id: 'r-rdr', slug: 'reader', name: 'Reader', tools: ['Read'], reportsTo: 'r-lead' })
]

/** A git worktree as git leaves it: a folder with a `.git` entry (worktreeGuard reads only that). */
function copyAt(path: string): string {
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, '.git'), 'gitdir: elsewhere')
  return path
}

async function start() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-lead-finish-')))
  const leadCopy = copyAt(join(dir, '.claude', 'worktrees', 'agent-L'))
  const childCopy = copyAt(join(leadCopy, '.claude', 'worktrees', 'agent-C'))
  const engCopy = copyAt(join(dir, '.claude', 'worktrees', 'agent-E'))
  const rs = roles()
  const ctx = fakeCtx({ project: project({ path: dir, roles: rs, isolateWriters: true }), roles: rs, run: runSummary(), autoContinue: false })
  const session = new ClaudeSession(ctx)
  sessions.push(session)
  await vi.waitFor(() => expect(sdk.queries).toHaveLength(1))
  const q = sdk.queries[0]!
  q.emit({ type: 'system', subtype: 'init', model: 'claude-opus', session_id: 's', claude_code_version: 'x', uuid: 'i-1' })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const integrator = (session as any).integrator as { worktreeOf(id: string): WorktreeInfo | undefined }
  const status = (id: string): WorktreeStatus | undefined => integrator.worktreeOf(id)?.status
  return { dir, leadCopy, childCopy, engCopy, ctx, session, q, status }
}

const hooksOf = (q: Fake, name: string): Hook => q.options.hooks[name][0].hooks[0]
const pre = (q: Fake, input: { agent_id?: string; agent_type?: string; tool_name: string; tool_input: Record<string, unknown>; tool_use_id: string; cwd: string }): Promise<HookOut> =>
  hooksOf(q, 'PreToolUse')({ session_id: 's', transcript_path: '', hook_event_name: 'PreToolUse', ...input }, 'x', {})
/** An Agent call by `caller` (the root when undefined). */
const spawn = (q: Fake, caller: { id: string; type: string } | undefined, type: string, tu: string, cwd: string, name?: string): Promise<HookOut> =>
  pre(q, { ...(caller ? { agent_id: caller.id, agent_type: caller.type } : {}), tool_name: 'Agent', tool_input: { subagent_type: type, prompt: 'work', ...(name ? { name } : {}) }, tool_use_id: tu, cwd })
const subagentStop = (q: Fake, id: string, type: string, last = 'report'): Promise<HookOut> =>
  hooksOf(q, 'SubagentStop')({ session_id: 's', transcript_path: '', cwd: '/', hook_event_name: 'SubagentStop', agent_id: id, agent_type: type, last_assistant_message: last, stop_hook_active: false }, 'x', {})
const lastAgent = (ctx: { events: RunEvent[] }, id: string) => ctx.events.filter((e) => e.type === 'agent.upsert' && e.agent.id === id).map((e) => (e as Extract<RunEvent, { type: 'agent.upsert' }>).agent).at(-1)
async function started(ctx: { events: RunEvent[] }, q: Fake, id: string, tu: string, type: string, parent?: string): Promise<void> {
  q.emit({ type: 'system', subtype: 'task_started', task_id: id, tool_use_id: tu, subagent_type: type, description: 'work', task_type: 'local_agent', ...(parent ? { parent_task_id: parent } : {}), session_id: 's', uuid: `ts-${id}-${tu}` })
  await vi.waitFor(() => expect(lastAgent(ctx, id)?.spawnToolUseId).toBe(tu))
}
// The CLI's notification for a lead that stopped with background work of its own still running (text from the bundled CLI, SDK 0.3.339).
const INTERIM =
  'This agent stopped with background work of its own still running. It may resume on its own when that work completes or reports, and the same task-id notifies again if it does; the result below may be interim.'
const notify = (q: Fake, id: string, tu: string, summary = INTERIM) =>
  q.emit({ type: 'system', subtype: 'task_notification', task_id: id, tool_use_id: tu, status: 'completed', output_file: '', summary, session_id: 's', uuid: `n-${id}-${tu}-${Math.random()}` })
/** Let queued stream messages and integrator promises run (no timers involved, so it works under fake timers too). */
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r))
}
const harnessInputs = (q: Fake): string[] => q.inputs.map((m) => JSON.stringify(m))

/** The orchestrator spawns the lead L (isolated, handle lead-1) and its task starts. */
async function leadUp(t: Awaited<ReturnType<typeof start>>): Promise<void> {
  await spawn(t.q, undefined, 'lead', 'tu-L', t.dir, 'lead-1')
  await started(t.ctx, t.q, 'L', 'tu-L', 'lead')
  expect(t.status('L')).toBe('active')
}

describe('Claude: a lead that ends its turn with work of its own still running is not integrated', () => {
  it('waits for its isolated child, through the hand-back, and merges once after it really finishes', async () => {
    const t = await start()
    const { q, ctx, status } = t
    await leadUp(t)
    await spawn(q, { id: 'L', type: 'lead' }, 'engineer', 'tu-C', t.leadCopy)
    await started(ctx, q, 'C', 'tu-C', 'engineer', 'L')
    expect(status('C')).toBe('active')
    // The lead ends its turn while C runs in the background: SubagentStop, then the CLI's interim notification.
    await subagentStop(q, 'L', 'lead', 'Interim: C is still working')
    notify(q, 'L', 'tu-L')
    await settle()
    expect(status('L')).toBe('waiting-children')
    expect(git.merges).toEqual([])
    // C finishes: it merges into the lead's copy, and the lead is not integrated while the CLI may resume it with C's report.
    await subagentStop(q, 'C', 'engineer', 'C done')
    await vi.waitFor(() => expect(git.merges).toEqual([{ root: t.leadCopy, branch: 'worktree-agent-C' }]))
    expect(status('C')).toBe('merged')
    await settle()
    expect(status('L')).toBe('waiting-children')
    expect(git.merges).toHaveLength(1)
    // The lead resumes (its next tool call): active again, and the call is not refused.
    const out = await pre(q, { agent_id: 'L', agent_type: 'lead', tool_name: 'Read', tool_input: { file_path: 'a.ts' }, tool_use_id: 'tu-r1', cwd: t.leadCopy })
    expect(out.hookSpecificOutput?.permissionDecision).not.toBe('deny')
    expect(status('L')).toBe('active')
    // It stops again with nothing of its own going: integrated exactly once, into the main checkout.
    await subagentStop(q, 'L', 'lead', 'Final report')
    await vi.waitFor(() => expect(git.merges).toHaveLength(2))
    expect(git.merges[1]).toEqual({ root: t.dir, branch: 'worktree-agent-L' })
    notify(q, 'L', 'tu-L', 'Final report')
    await settle()
    expect(git.merges).toHaveLength(2)
    expect(status('L')).toBe('merged')
  })

  it('a non-isolated reader child holds the lead until it ends and the hand-back wait passes; then the lead merges once', async () => {
    const t = await start()
    const { q, ctx, status } = t
    await leadUp(t)
    await spawn(q, { id: 'L', type: 'lead' }, 'reader', 'tu-R', t.leadCopy)
    await started(ctx, q, 'R', 'tu-R', 'reader', 'L')
    // The reader shares the lead's copy: the integrator does not track it.
    expect(status('R')).toBeUndefined()
    await subagentStop(q, 'L', 'lead', 'Interim')
    notify(q, 'L', 'tu-L')
    await settle()
    expect(status('L')).toBe('waiting-children')
    expect(git.merges).toEqual([])
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    await subagentStop(q, 'R', 'reader', 'Read it')
    await settle()
    await vi.advanceTimersByTimeAsync(BACKGROUND_HANDBACK_WAIT_MS - 1000)
    await settle()
    expect(git.merges).toEqual([])
    expect(status('L')).toBe('waiting-children')
    await vi.advanceTimersByTimeAsync(1000)
    vi.useRealTimers()
    await vi.waitFor(() => expect(git.merges).toEqual([{ root: t.dir, branch: 'worktree-agent-L' }]))
    await settle()
    expect(git.merges).toHaveLength(1)
  })

  it('a background command the lead owns holds it until the command ends and the hand-back wait passes', async () => {
    const t = await start()
    const { q, session, status } = t
    await leadUp(t)
    q.emit({ type: 'system', subtype: 'task_started', task_id: 'b1', tool_use_id: 'tu-bash', task_type: 'local_bash', parent_task_id: 'L', owned_by_subagent: true, is_backgrounded: true, description: 'sleep 60', session_id: 's', uuid: 'ts-b1' })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await vi.waitFor(() => expect((session as any).backgroundTasks.has('b1')).toBe(true))
    await subagentStop(q, 'L', 'lead', 'Interim')
    notify(q, 'L', 'tu-L')
    await settle()
    expect(status('L')).toBe('waiting-children')
    expect(git.merges).toEqual([])
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    q.emit({ type: 'system', subtype: 'task_notification', task_id: 'b1', tool_use_id: 'tu-bash', status: 'completed', output_file: '', summary: 'sleep 60', session_id: 's', uuid: 'n-b1' })
    await settle()
    await vi.advanceTimersByTimeAsync(BACKGROUND_HANDBACK_WAIT_MS - 1000)
    await settle()
    expect(git.merges).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    vi.useRealTimers()
    await vi.waitFor(() => expect(git.merges).toEqual([{ root: t.dir, branch: 'worktree-agent-L' }]))
    await settle()
    expect(git.merges).toHaveLength(1)
  })

  it("the CLI's level set of background tasks holds the lead while one it launched is listed; ambient tasks never do", async () => {
    const t = await start()
    const { q, status } = t
    await leadUp(t)
    const level = (tasks: Record<string, unknown>[], n: number) => q.emit({ type: 'system', subtype: 'background_tasks_changed', tasks, session_id: 's', uuid: `lvl-${n}` })
    level([{ task_id: 'm1', task_type: 'monitor', description: 'watch', parent_task_id: 'L' }, { task_id: 'w1', task_type: 'local_bash', description: 'watcher', parent_task_id: 'L', ambient: true }], 1)
    await settle()
    await subagentStop(q, 'L', 'lead', 'Interim')
    await settle()
    expect(status('L')).toBe('waiting-children')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    // REPLACE semantics: m1 left the set (only the ambient watcher is still listed).
    level([{ task_id: 'w1', task_type: 'local_bash', description: 'watcher', parent_task_id: 'L', ambient: true }], 2)
    await settle()
    await vi.advanceTimersByTimeAsync(BACKGROUND_HANDBACK_WAIT_MS - 1000)
    await settle()
    expect(git.merges).toEqual([])
    await vi.advanceTimersByTimeAsync(1000)
    vi.useRealTimers()
    await vi.waitFor(() => expect(git.merges).toEqual([{ root: t.dir, branch: 'worktree-agent-L' }]))
  })

  it('an interrupt ends the hand-back wait at once: the lead is integrated without waiting it out', async () => {
    const t = await start()
    const { q, ctx, session, status } = t
    await leadUp(t)
    await spawn(q, { id: 'L', type: 'lead' }, 'reader', 'tu-R', t.leadCopy)
    await started(ctx, q, 'R', 'tu-R', 'reader', 'L')
    await subagentStop(q, 'L', 'lead', 'Interim')
    await subagentStop(q, 'R', 'reader', 'Read it')
    await settle()
    expect(status('L')).toBe('waiting-children')
    expect(session.settlement().quiescent).toBe(false)
    await session.interrupt()
    await vi.waitFor(() => expect(git.merges).toEqual([{ root: t.dir, branch: 'worktree-agent-L' }]))
  })

  it('a message sent to a stopped lead holds it until it resumes or the wait passes', async () => {
    const t = await start()
    const { q, ctx, status } = t
    await leadUp(t)
    await spawn(q, { id: 'L', type: 'lead' }, 'reader', 'tu-R', t.leadCopy)
    await started(ctx, q, 'R', 'tu-R', 'reader', 'L')
    await subagentStop(q, 'L', 'lead', 'Interim')
    await settle()
    expect(status('L')).toBe('waiting-children')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    await subagentStop(q, 'R', 'reader', 'Read it')
    await settle()
    await vi.advanceTimersByTimeAsync(20_000)
    // The orchestrator messages the stopped lead: the CLI resumes it with the message, so the wait starts again.
    await pre(q, { tool_name: 'SendMessage', tool_input: { to: 'lead-1', message: 'One more thing' }, tool_use_id: 'tu-msg', cwd: t.dir })
    await settle()
    await vi.advanceTimersByTimeAsync(BACKGROUND_HANDBACK_WAIT_MS - 1000)
    await settle()
    expect(git.merges).toEqual([])
    expect(status('L')).toBe('waiting-children')
    await vi.advanceTimersByTimeAsync(1000)
    vi.useRealTimers()
    await vi.waitFor(() => expect(git.merges).toEqual([{ root: t.dir, branch: 'worktree-agent-L' }]))
  })
})

describe('Claude: tool calls of a report whose copy is gone are refused', () => {
  it('a report whose branch was already merged is denied with the refusal; the orchestrator is told once', async () => {
    const t = await start()
    const { q, ctx, status } = t
    await spawn(q, undefined, 'engineer', 'tu-E', t.dir)
    await started(ctx, q, 'E', 'tu-E', 'engineer')
    await subagentStop(q, 'E', 'engineer', 'Done')
    await vi.waitFor(() => expect(status('E')).toBe('merged'))
    const call = (tu: string) => pre(q, { agent_id: 'E', agent_type: 'engineer', tool_name: 'Bash', tool_input: { command: 'git status' }, tool_use_id: tu, cwd: t.engCopy })
    const first = await call('tu-e1')
    expect(first.hookSpecificOutput).toMatchObject({ permissionDecision: 'deny' })
    expect(first.hookSpecificOutput.permissionDecisionReason).toContain('Refused by the harness')
    expect(first.hookSpecificOutput.permissionDecisionReason).toContain('already merged')
    const second = await call('tu-e2')
    expect(second.hookSpecificOutput).toMatchObject({ permissionDecision: 'deny' })
    await vi.waitFor(() => expect(harnessInputs(q).filter((m) => m.includes('ran again after')).length).toBe(1))
    await settle()
    expect(harnessInputs(q).filter((m) => m.includes('ran again after')).length).toBe(1)
    expect(ctx.events.some((e) => e.type === 'log' && e.level === 'warn' && e.message.includes('Refused a tool call'))).toBe(true)
  })

  it('a report whose copy lost its .git entry is refused even before the integrator moved it; its hand-back is not', async () => {
    const t = await start()
    const { q, ctx } = t
    await spawn(q, undefined, 'engineer', 'tu-E', t.dir)
    await started(ctx, q, 'E', 'tu-E', 'engineer')
    const gutted = join(t.dir, '.claude', 'worktrees', 'agent-G')
    mkdirSync(gutted, { recursive: true })
    const out = await pre(q, { agent_id: 'E', agent_type: 'engineer', tool_name: 'Read', tool_input: { file_path: 'a.ts' }, tool_use_id: 'tu-g1', cwd: gutted })
    expect(out.hookSpecificOutput).toMatchObject({ permissionDecision: 'deny' })
    expect(out.hookSpecificOutput.permissionDecisionReason).toContain('no longer a git worktree')
    const handback = await pre(q, { agent_id: 'E', agent_type: 'engineer', tool_name: 'SubagentHandback', tool_input: { message: 'what is left' }, tool_use_id: 'tu-g2', cwd: gutted })
    expect(handback.hookSpecificOutput?.permissionDecision).not.toBe('deny')
  })

  it('a copy check that throws denies the call with a fixed text and logs no error text', async () => {
    const t = await start()
    const { q, ctx } = t
    await spawn(q, undefined, 'engineer', 'tu-E', t.dir)
    await started(ctx, q, 'E', 'tu-E', 'engineer')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const integrator = (t.session as any).integrator as { toolRefusal(...a: unknown[]): string | null }
    const spy = vi.spyOn(integrator, 'toolRefusal').mockImplementation(() => {
      throw new Error('C:\\secret\\repo exploded')
    })
    const out = await pre(q, { agent_id: 'E', agent_type: 'engineer', tool_name: 'Read', tool_input: { file_path: 'a.ts' }, tool_use_id: 'tu-t1', cwd: t.engCopy })
    expect(spy).toHaveBeenCalled()
    expect(out.hookSpecificOutput).toMatchObject({ permissionDecision: 'deny', permissionDecisionReason: TOOL_REFUSAL_CHECK_FAILED })
    const warns = () => ctx.events.filter((e) => e.type === 'log' && e.level === 'warn' && e.message.includes('Refused a tool call'))
    await vi.waitFor(() => expect(warns().length).toBeGreaterThan(0))
    expect(warns().every((e) => (e as { message: string }).message.includes('the copy check failed'))).toBe(true)
    expect(JSON.stringify(warns())).not.toContain('exploded')
  })
})

describe('Claude: harness notes for one report ride on its next tool call', () => {
  it("a lead hears that its child's branch was kept on a conflict, on its next tool call", async () => {
    const t = await start()
    const { q, ctx, status } = t
    git.outcome.set('worktree-agent-C', 'conflict')
    await leadUp(t)
    await spawn(q, { id: 'L', type: 'lead' }, 'engineer', 'tu-C', t.leadCopy)
    await started(ctx, q, 'C', 'tu-C', 'engineer', 'L')
    await subagentStop(q, 'L', 'lead', 'Interim')
    await settle()
    await subagentStop(q, 'C', 'engineer', 'C done')
    await vi.waitFor(() => expect(status('C')).toBe('conflict'))
    const out = await pre(q, { agent_id: 'L', agent_type: 'lead', tool_name: 'Read', tool_input: { file_path: 'a.ts' }, tool_use_id: 'tu-r1', cwd: t.leadCopy })
    expect(out.hookSpecificOutput?.additionalContext).toContain('could not be merged into your branch')
    // Delivered once.
    const again = await pre(q, { agent_id: 'L', agent_type: 'lead', tool_name: 'Read', tool_input: { file_path: 'b.ts' }, tool_use_id: 'tu-r2', cwd: t.leadCopy })
    expect(again.hookSpecificOutput?.additionalContext ?? '').not.toContain('could not be merged')
  })
})
