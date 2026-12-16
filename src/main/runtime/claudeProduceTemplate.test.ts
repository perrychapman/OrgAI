import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { OUTPUT_TOOLS } from '@shared/types'

// Only `query` is faked; the in-process harness server is the real SDK module.
const sdk = vi.hoisted(() => {
  type Msg = Record<string, unknown>
  class FakeQuery {
    private waiters: ((r: IteratorResult<Msg>) => void)[] = []
    private out: Msg[] = []
    private done = false
    constructor(
      prompt: AsyncIterable<Msg>,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      readonly options: Record<string, any>
    ) {
      void (async () => {
        for await (const _ of prompt) void _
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
    close(): void {
      this.end()
    }
  }
  return { FakeQuery, queries: [] as FakeQuery[], callers: [] as unknown[] }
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

// The real read_document definition lands separately in harnessTools; until then the run offers a recording stand-in.

import { HarnessCallerTracker, PRODUCE_TEMPLATE_NO_READ_DENIAL, ClaudeSession, buildHarnessServer } from './claude'
import type { HarnessTool } from './harnessTools'
const PRODUCE = OUTPUT_TOOLS.produce
import { fakeCtx, orgChart, project, role } from './testHelpers'
import { ROOT_AGENT_ID } from './types'

type Fake = InstanceType<typeof sdk.FakeQuery>
type HookOut = { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } }

/** A stand-in for the real read_document definition: it only records who called it. */
const stub = (): HarnessTool & { seen: unknown[] } => {
  const seen: unknown[] = []
  return {
    seen,
    name: OUTPUT_TOOLS.produce,
    description: 'stub',
    audience: 'all',
    inputSchema: z.object({ template: z.string().optional() }),
    call: async (_args, caller) => {
      seen.push(caller)
      return 'STUB-TEXT'
    }
  }
}

const sessions: ClaudeSession[] = []
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.stop()
  sdk.queries.length = 0
})

const roles = () => [...orgChart(), role({ id: 'r-scribe', slug: 'scribe', name: 'Scribe', tools: ['Grep'], reportsTo: 'r-lead' })]

function start() {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-claude-readdoc-')))
  const rs = roles()
  const ctx = fakeCtx({ project: project({ path: dir, roles: rs, isolateWriters: false }), roles: rs, autoContinue: false })
  const session = new ClaudeSession(ctx)
  sessions.push(session)
  return { ctx, dir }
}
async function firstQuery(): Promise<Fake> {
  await vi.waitFor(() => expect(sdk.queries).toHaveLength(1))
  return sdk.queries[0]!
}
const hook = (q: Fake, input: Record<string, unknown>, id: string, agent?: { id: string; type?: string }) =>
  (q.options.hooks.PreToolUse[0].hooks[0] as (i: unknown, id: string, o: unknown) => Promise<HookOut>)(
    {
      hook_event_name: 'PreToolUse',
      session_id: 's',
      transcript_path: '',
      cwd: '/repo',
      tool_name: `mcp__orgai__${PRODUCE}`,
      tool_input: input,
      tool_use_id: id,
      ...(agent ? { agent_id: agent.id, ...(agent.type ? { agent_type: agent.type } : {}) } : {})
    },
    'x',
    {}
  )
const spawn = async (q: Fake, ctx: ReturnType<typeof start>['ctx'], taskId: string, slug: string) => {
  q.emit({ type: 'system', subtype: 'task_started', task_id: taskId, task_type: 'local_agent', subagent_type: slug, tool_use_id: `tu-spawn-${taskId}`, description: 'work', session_id: 's', uuid: `u-${taskId}` })
  await vi.waitFor(() => expect(ctx.events.some((e) => e.type === 'agent.upsert' && e.agent.id === taskId)).toBe(true))
}

describe('produce_output with a template: PreToolUse gate (fake query)', () => {
  it('denies a template call from a role without Read and an unresolved report; allows one with Read; ignores calls without a template', async () => {
    const { ctx } = start()
    const q = await firstQuery()
    await spawn(q, ctx, 'a-scribe', 'scribe')
    await spawn(q, ctx, 'a-eng', 'engineer')
    const t = { template: 'tpl.docx' }

    expect(PRODUCE_TEMPLATE_NO_READ_DENIAL).toBe('Your role has no Read tool, so produce_output cannot read a template for you. Call it without template.')
    expect((await hook(q, t, 'tu-1', { id: 'a-scribe', type: 'scribe' })).hookSpecificOutput).toMatchObject({ permissionDecision: 'deny', permissionDecisionReason: PRODUCE_TEMPLATE_NO_READ_DENIAL })
    expect((await hook(q, t, 'tu-2', { id: 'ghost' })).hookSpecificOutput).toMatchObject({ permissionDecision: 'deny', permissionDecisionReason: PRODUCE_TEMPLATE_NO_READ_DENIAL })
    // A role with Read is not stopped by this gate (another gate may still apply to the tool for that role).
    expect((await hook(q, t, 'tu-3', { id: 'a-eng', type: 'engineer' })).hookSpecificOutput?.permissionDecisionReason).not.toBe(PRODUCE_TEMPLATE_NO_READ_DENIAL)
    expect((await hook(q, t, 'tu-4')).hookSpecificOutput?.permissionDecision).not.toBe('deny')

    // No template (absent, empty or not a string): this gate does not fire for the role without Read.
    for (const [i, input] of [{}, { template: '' }, { template: 5 }].entries()) {
      const out = await hook(q, input, `tu-n${i}`, { id: 'a-scribe', type: 'scribe' })
      expect(out.hookSpecificOutput?.permissionDecisionReason).not.toBe(PRODUCE_TEMPLATE_NO_READ_DENIAL)
    }
  })
})

describe('buildHarnessServer caller for produce_output', () => {
  const call = (server: ReturnType<typeof buildHarnessServer>, args: Record<string, unknown>, id?: string) => {
    const handler = (server as unknown as { instance: { _registeredTools: Record<string, { handler: (a: unknown, e: unknown) => Promise<unknown> }> } }).instance._registeredTools[PRODUCE]!
    return handler.handler(args, id ? { _meta: { 'claudecode/toolUseId': id } } : {})
  }
  const build = () => {
    const tool = stub()
    const tracker = new HarnessCallerTracker()
    const server = buildHarnessServer([tool], tracker, () => true, undefined, (id) => (id === 'a1' ? 'r-eng' : undefined), (id) => `/work/${id}`)
    return { tool, tracker, server }
  }
  const name = `mcp__orgai__${PRODUCE}`

  it('with a template, a report carries its agent id, role and cwd', async () => {
    const { tool, tracker, server } = build()
    tracker.record(name, 'tu-r', 'a1')
    await call(server, { template: 't.docx' }, 'tu-r')
    expect(tool.seen).toEqual([{ agentId: 'a1', roleId: 'r-eng', cwd: '/work/a1' }])
  })

  it('with a template, an unattributable call is {} and never the root', async () => {
    const { tool, tracker, server } = build()
    tracker.record(name, 'tu-x', undefined)
    await call(server, { template: 't.docx' })
    await call(server, { template: 't.docx' }, 'never-seen')
    expect(tool.seen).toEqual([{}, {}])
  })

  it('without a template (absent or empty) it is resolved as before: no role, no cwd', async () => {
    const { tool, tracker, server } = build()
    tracker.record(name, 'tu-r', 'a1')
    await call(server, {}, 'tu-r')
    tracker.record(name, 'tu-r2', 'a1')
    await call(server, { template: '' }, 'tu-r2')
    expect(tool.seen).toEqual([{ agentId: 'a1' }, { agentId: 'a1' }])
  })
})

