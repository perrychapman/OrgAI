import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunEvent, TodoItem, TodoSuggestion } from '@shared/types'
import { RunManager, type RunManagerOptions } from './runManager'
import { RunStore } from '../store/runs'
import type { SetupService } from '../setup/service'
import type { RunManagerTodoHooks, RuntimeAdapter, RuntimeContext, RuntimeSession, TodoProposeResult } from './types'
import { project as makeProject } from './testHelpers'

vi.mock('../log', () => ({ logRunEvent: () => {}, logPermission: () => {}, log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } }))

// App redesign F5 A7: RuntimeTodoAccess.propose is bound by RunManager. One harness row (title only) when a suggestion was
// recorded, none for a duplicate; scheduled and setup runs still get no todos at all.

let dir: string
let events: RunEvent[]
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-todoprop-')))
  events = []
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const suggestion = (title: string): TodoSuggestion => ({ id: 'tsg_abc', scope: { kind: 'project', projectId: 'p1' }, title, createdAt: 1, source: { runId: 'r' } })

function rig(hooks: RunManagerTodoHooks) {
  const ctxs: RuntimeContext[] = []
  const adapter: RuntimeAdapter = {
    id: 'mock',
    complete: async () => '',
    start: async (ctx) => {
      ctxs.push(ctx)
      ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running' })
      const session: RuntimeSession = { send: async () => {}, interrupt: async () => {}, stop: async () => {}, finished: new Promise<void>(() => {}) }
      return session
    }
  }
  const setup = { applyProposal: vi.fn(), markScaffolded: vi.fn(), markArchitectureUpdated: vi.fn(), hiddenContext: vi.fn(() => ''), complete: vi.fn(), prepare: vi.fn(async (x) => x) } as unknown as SetupService
  const own = events
  const opts: RunManagerOptions = { dataDir: join(dir, 'data'), todos: hooks }
  const m = new RunManager({ mock: adapter }, (e) => void own.push(e), new RunStore(join(dir, 'data')), setup, () => 100, opts)
  const folder = join(dir, 'work')
  mkdirSync(folder, { recursive: true })
  return { m, ctxs, project: makeProject({ id: 'p1', path: folder }) }
}

const hooksOf = (propose: RunManagerTodoHooks['propose']): RunManagerTodoHooks => ({
  list: () => [] as TodoItem[],
  propose,
  add: vi.fn(),
  setStatus: vi.fn(),
  update: vi.fn()
})

/** The harness rows written on the run, as text. */
const rows = (): string[] =>
  events.flatMap((e) => (e.type === 'transcript' && e.entry.source === 'harness' && e.entry.block.kind === 'system' ? [e.entry.block.text] : []))

describe('RuntimeTodoAccess.propose', () => {
  it('calls the hook with the run scope and a caller filled from the run, and writes one row naming only the title', async () => {
    const propose = vi.fn((): TodoProposeResult => ({ suggestion: suggestion('Update the changelog'), changed: true }))
    const r = rig(hooksOf(propose))
    const run = await r.m.start({ project: r.project, prompt: 'go' })
    const todos = r.ctxs[0]!.todos!
    expect(todos).toBeDefined()
    const out = todos.propose({ title: 'Update the changelog', detail: 'before release' }, { agentId: 'someone-unknown' })
    expect(out).toMatchObject({ changed: true })
    expect(propose).toHaveBeenCalledWith({ kind: 'project', projectId: 'p1' }, { title: 'Update the changelog', detail: 'before release' }, expect.objectContaining({ runId: run.id, agentId: 'root' }))
    expect(rows()).toEqual(['Suggested "Update the changelog" for your to-dos'])
    expect(rows().join('')).not.toContain('tsg_abc')
    await r.m.stopAll()
  })

  it('writes no row for a duplicate', async () => {
    const propose = vi.fn((): TodoProposeResult => ({ changed: false, already: 'suggestion' }))
    const r = rig(hooksOf(propose))
    await r.m.start({ project: r.project, prompt: 'go' })
    const out = r.ctxs[0]!.todos!.propose({ title: 'Same' }, {})
    expect(out).toEqual({ changed: false, already: 'suggestion' })
    expect(propose).toHaveBeenCalledOnce()
    expect(rows()).toEqual([])
    await r.m.stopAll()
  })

  it('lets a hook refusal reach the tool as a thrown sentence', async () => {
    const r = rig(
      hooksOf(() => {
        throw new Error('This list already has 20 suggestions waiting. Ask the user to review them first.')
      })
    )
    await r.m.start({ project: r.project, prompt: 'go' })
    expect(() => r.ctxs[0]!.todos!.propose({ title: 'x' }, {})).toThrow(/20 suggestions/)
    expect(rows()).toEqual([])
    await r.m.stopAll()
  })

  it('still gives a scheduled run and a setup run no todos', async () => {
    const r = rig(hooksOf(vi.fn()))
    await r.m.start({ project: r.project, prompt: 'go', schedule: { id: 's1', name: 'Nightly' } })
    await r.m.start({ project: { ...r.project, id: 'p2' }, prompt: 'set up', kind: 'setup' })
    expect(r.ctxs).toHaveLength(2)
    for (const ctx of r.ctxs) expect(ctx.todos).toBeUndefined()
    await r.m.stopAll()
  })
})
