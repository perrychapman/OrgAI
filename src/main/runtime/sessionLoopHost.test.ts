import { mkdtempSync, rmSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, it, expect, vi } from 'vitest'
import type { Project, RunEvent } from '@shared/types'
import { RunStore } from '../store/runs'
import { readSessionLoop } from '../store/runSessionLoop'
import type { SetupService } from '../setup/service'
import { MockAdapter, specialistSteps } from './mock'
import { RunManager, continuedOverrides } from './runManager'
import { runOverridesArgs } from './runOverrides'
import { project } from './testHelpers'
import { harnessToolsFor } from './harnessTools'
import type { RuntimeContext } from './types'

vi.mock('../log', () => ({ logRunEvent: () => {}, logPermission: () => {}, log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => { for (const fn of cleanups.splice(0)) await fn() })

function fixture(kind: Project['kind']) {
  const dir = mkdtempSync(join(tmpdir(), 'orgai-specialist-host-'))
  const path = join(dir, 'work')
  mkdirSync(path)
  const data = join(dir, 'app')
  const store = new RunStore(data)
  const p = project({ kind, path, autoContinue: true, isolateWriters: false })
  const events: RunEvent[] = []
  const mock = new MockAdapter({ script: {
    delayMs: 0, work: specialistSteps('engineer').filter(s => s.type !== 'wait')
  } })
  const contexts: RuntimeContext[] = []
  const adapter = {
    id: 'mock' as const, start: async (ctx: RuntimeContext) => { contexts.push(ctx); return mock.start(ctx) },
    complete: mock.complete.bind(mock)
  }
  const manager = new RunManager({ mock: adapter }, e => { events.push(e) }, store, {} as SetupService, () => 5, { dataDir: data })
  cleanups.push(async () => {
    await manager.stopAll({ reason: 'quit' })
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })
  return { store, p, events, mock, manager, contexts }
}

it.each(['code','engagement'] as const)('automates %s work in one run, then restores display-only history', async kind => {
  const { store, p, events, mock, manager, contexts } = fixture(kind)
  const roles = structuredClone(p.roles)
  const run = await manager.start({ project: p, prompt: 'Compare the two regions', title: 'Regions' })
  const ctx = contexts[0]
  await vi.waitFor(() => expect(ctx.getPlan()?.status).toBe('done'), { timeout: 5000 })
  const history = events.flatMap(e => e.type === 'run.loop' ? [e.loop] : [])
  expect(history.map(snapshot => snapshot.specialists[0].phase)).toEqual(expect.arrayContaining([
    'preparing','ready','starting','running','checking','retry','accepted'
  ]))
  expect(history.at(-1)).toMatchObject({ methods: 1, reuses: 1, specialists: [
    { attempts: 2, phase: 'accepted', workers: ['mock-s1.1','mock-s1.2'] }, { attempts: 1, reusedFrom: 's1', phase: 'accepted' }
  ] })
  expect(mock.sessions[0].deliveredMessages.find(m => m.agentId === 'mock-s2.1')?.text).toContain('Apply corrections before')
  expect(events.some(e => e.type.endsWith('.request'))).toBe(false)
  expect(p.roles).toEqual(roles)
  const before = manager.get(run.id)?.sessionLoop
  ctx.emit({ type: 'run.loop', runId: run.id, loop: { specialists: [], methods: 999, reuses: 999 } })
  expect(manager.get(run.id)?.sessionLoop).toEqual(before)
  await manager.stop(run.id)
  await mock.sessions[0].finished
  const record = store.getRecord(run.id)!
  expect(record.sessionLoop).toMatchObject({ methods: 1, reuses: 1 })
  expect(JSON.stringify(record.sessionLoop)).not.toContain('Apply corrections before')
  expect(ctx.sessionLoop?.context()).toBe('')
  if (kind === 'engagement') expect(readdirSync(p.path)).toEqual([])
})

it('persists a per-run opt-out and does not register the tool for excluded runs', async () => {
  const { manager, contexts, p } = fixture('code')
  const overrides = runOverridesArgs({ proactive: false })
  expect(continuedOverrides(overrides, {}, p)).toMatchObject({ proactive: false })
  expect(() => runOverridesArgs({ proactive: true })).toThrow()
  await manager.start({ project: p, prompt: 'No specialists', overrides, title: 'Existing team' })
  expect(contexts[0].sessionLoop).toBeUndefined()
  expect(harnessToolsFor(contexts[0]).some(t => t.name === 'specialist')).toBe(false)
})

it('discards executable and malformed fields if a stored display snapshot is edited', () => {
  const row = { id: 's1', name: 'Comparison', role: 'reader', objective: 'Compare', check: 'Review', phase: 'accepted',
    waitingOn: ['p1',null,42], methods: 5, method: 'extra', instructions: 'data', launchToken: 'never replay',
    requested: { tier: 'fast', effort: 'bad', model: 'deployment-A', instructions: 'extra' }, conditional: true }
  expect(readSessionLoop({ specialists: [{ ...row, phase: 'unknown' }] })).toBeUndefined()
  const cleaned = readSessionLoop({ specialists: [null, row, row], methods: Infinity, reuses: 1000000 })
  expect(cleaned?.specialists).toHaveLength(1)
  expect(cleaned?.specialists[0].waitingOn).toEqual(['p1'])
  expect(cleaned?.specialists[0].requested).toEqual({ tier: 'fast', model: 'deployment-A' })
  expect(cleaned?.specialists[0].conditional).toBe(true)
  expect(JSON.stringify(cleaned)).not.toMatch(/never replay|instructions|extra/)
  expect(cleaned).toMatchObject({ methods: 0, reuses: 512 })
})
