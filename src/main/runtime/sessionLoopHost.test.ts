import { mkdtempSync, rmSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, it, expect, vi } from 'vitest'
import type { Project, RunEvent, TranscriptEntry } from '@shared/types'
import { modelHandoff } from './modelHandoff'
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

it('acknowledges a desktop Skip without interpreting its note as new requirements',async()=>{
  const {manager,p,contexts,mock}=fixture('code')
  const run=await manager.start({project:p,title:'Requested reviewers',prompt:'Have two independent reviewers check this.'})
  const ctx=contexts[0]
  await vi.waitFor(()=>expect(ctx.getPlan()?.status).toBe('done'),{timeout:5000})
  await ctx.updatePlan({...ctx.getPlan()!,status:'active'})
  expect(ctx.sessionLoop?.suggestSpecialists?.()).toBe(true)
  await manager.skipReview({runId:run.id,note:'I will send my decision in a follow-up. Use three reviewers.'})
  expect(ctx.sessionLoop?.suggestSpecialists?.()).toBe(false)
  expect(ctx.sessionLoop?.reviewForClose?.('Done')?.check).toBeUndefined()
  expect(ctx.sessionLoop?.completionRefusal(true)).toBeUndefined()
  await manager.send(run.id,'We confirm the decision.')
  expect(mock.sessions[0].deliveredMessages.at(-1)?.text).not.toContain('Apply this update')
  await manager.stop(run.id)
})

it('excludes routed worker messages from confirmation and later carry-forward', async()=>{
  const {manager,p,contexts,mock}=fixture('engagement')
  const run=await manager.start({project:p,title:'Routed reply',
    prompt:'I will send a decision in a follow-up. Use two independent reviewers and return exactly 2 fields in JSON.'})
  const ctx=contexts[0]
  await vi.waitFor(()=>expect(ctx.getPlan()?.status).toBe('done'),{timeout:5000})
  await manager.messageAgent({runId:run.id,agentId:'mock-s1.2',text:'We confirm. I will provide another update in a follow-up.'})
  expect(mock.sessions[0].deliveredMessages.at(-1)?.text).not.toContain('Apply this update')
  await manager.send(run.id,'We confirm the choice.')
  expect(mock.sessions[0].deliveredMessages.at(-1)?.text).not.toContain('Apply this update')
  await manager.stop(run.id)
})

it.each(['code','engagement'] as const)('carries the format in %s follow-ups without exposing model reminders as user input', async kind=>{
  const {manager,p,events,contexts,mock,store}=fixture(kind)
  const run=await manager.start({project:p,title:'Comparison',
    prompt:'Return exactly 2 fields in JSON. Required keys: BriefSecret, AnswerId. I will confirm the rule in my next message.'})
  const ctx=contexts[0]
  await vi.waitFor(()=>expect(ctx.getPlan()?.status).toBe('done'),{timeout:5000})
  const text='The new decision is confirmed.'
  await manager.send(run.id,text)
  const sent=mock.sessions[0].deliveredMessages.at(-1)!.text
  expect(sent.startsWith(text)).toBe(true)
  expect(sent).toContain('return all 2 fields together')
  expect(sent).not.toMatch(/BriefSecret|AnswerId/)
  expect(ctx.sessionLoop?.followupHint?.(text)).toBeUndefined()
  await ctx.updatePlan({...ctx.getPlan()!, status:'active'})
  const request = { action:'prepare',name:'Sanity check',role:'engineer',objective:'Check the instruction',
    method:'Read user-selected material',check:'Match the source',inputLines:[2],when:'If relevant'}
  expect(ctx.sessionLoop?.command(request)).toMatch(/^REFUSED/)
  await manager.stop(run.id)
  const record=store.getRecord(run.id)!
  const entry=record.transcript.findLast(r=>r.block.kind==='user')
  expect(entry?.block).toMatchObject({kind:'user',text})
  expect(JSON.stringify(record)).not.toContain('return all 2 fields together')
  expect(JSON.stringify(events)).not.toContain('return all 2 fields together')
})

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

it('drops the old message before send, ignores a late acknowledgement and never restores input after interrupt', async () => {
  const { manager, contexts, p, mock } = fixture('code')
  const run = await manager.start({ project: p, prompt: 'First request\nStale data', title: 'Lines' })
  const ctx = contexts[0]
  await vi.waitFor(() => expect(ctx.getPlan()?.status).toBe('done'), { timeout: 5000 })
  await ctx.updatePlan({ ...ctx.getPlan()!, status: 'active' })
  const waiting: (() => void)[] = []
  vi.spyOn(mock.sessions[0], 'send').mockImplementation(() => new Promise<void>(resolve => waiting.push(resolve)))
  const prepare = { action: 'prepare', name: 'Line checker', role: 'engineer', inputLines: [2],
    objective: 'Check current text', method: 'Check the supplied line', check: 'Match its source', when: 'If relevant' }
  const older = manager.send(run.id, 'Older delivery, one line')
  expect(ctx.sessionLoop!.command(prepare)).toContain('REFUSED')
  const newer = manager.send(run.id, 'Latest message\nCurrent data')
  waiting[1]()
  await newer
  waiting[0]()
  await older
  expect(ctx.sessionLoop!.command(prepare)).toContain('s3.1')
  const pending = manager.send(run.id, 'Interrupted message\nDiscard me')
  await manager.interrupt(run.id)
  waiting[2]()
  await pending
  expect(ctx.sessionLoop!.command({ ...prepare, objective: 'Interrupted lines' })).toContain('REFUSED')
  await manager.stop(run.id)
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

it('keeps specialist packets out of broadcasts, run history and handoffs from older records', async () => {
  const { store, p, manager, contexts, events } = fixture('engagement')
  const run = await manager.start({ project: p, prompt: 'Audit the two regions', title: 'Scope' })
  const ctx = contexts[0]
  await vi.waitFor(() => expect(ctx.getPlan()?.status).toBe('done'), { timeout: 5000 })
  const raw: TranscriptEntry[] = []
  for (const name of ['specialist', 'mcp__orgai__specialist', 'orgai_specialist']) {
    const entry = { agentId: 'root', at: Date.now() }
    raw.push({ ...entry, id: 'in-' + name, block: { kind: 'tool_use', id: name, name,
      input: { action: 'guide', id: 's1.2', method: 'PRIVATE_METHOD', handoff: 'PRIVATE_INPUT', evidence: 'PRIVATE_FACT' } } })
    raw.push({ ...entry, id: 'out-' + name, block: { kind: 'tool_result', toolUseId: name, isError: false,
      content: 'PRIVATE_CONDITION', parts: [{ type: 'text', text: 'PRIVATE_PART' }] } })
  }
  const statuses = [
    ['WAITING',false,'Waiting for the specialist.'],
    ['RECHECK',false,'Updated inputs need a fresh check.'],
    ['REFUSED:',true,'Specialist request declined.']
  ] as const
  for (const [status] of statuses) {
    const entry = {agentId:'root',at:Date.now()}
    raw.push({...entry,id:'early-'+status,block:{kind:'tool_use',id:status,name:'mcp__orgai__specialist',
      input:{action:'accept',id:'s1.2',evidence:'PRIVATE_EVIDENCE'}}})
    raw.push({...entry,id:'receipt-'+status,block:{kind:'tool_result',toolUseId:status,isError:false,
      content:status+' s1.2 PRIVATE_RESULT',parts:[{type:'text',text:'PRIVATE_PART'}]}})
  }
  for (const entry of raw) ctx.emit({ type: 'transcript', runId: run.id, entry })
  await manager.stop(run.id)
  const record = store.getRecord(run.id)!
  expect(JSON.stringify(events)).not.toContain('PRIVATE_')
  expect(JSON.stringify(record)).not.toContain('PRIVATE_')
  expect(JSON.stringify(record)).not.toContain('Apply corrections before comparing')
  expect(record.transcript.find(e => e.id === 'in-specialist')?.block).toMatchObject({ input: { action: 'guide', id: 's1.2' } })
  for (const [status,isError,content] of statuses) {
    expect(record.transcript.find(e=>e.id==='receipt-'+status)?.block).toEqual({
      kind:'tool_result',toolUseId:status,isError,content
    })
  }
  const transferred = modelHandoff([{ ...record, transcript: raw }])
  expect(transferred).toContain('guide')
  expect(transferred).not.toContain('PRIVATE_')
  expect(JSON.stringify(raw)).toContain('PRIVATE_METHOD')
})
