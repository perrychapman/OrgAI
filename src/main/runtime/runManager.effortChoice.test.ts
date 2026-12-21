// App redesign F5 A1 and A2 on RunManager with recording fake adapters (no tokens).
// A1: Chat (quick) runs and the MCP / Skill assistants take the start choices (model, effort, permission mode for Chat)
//     with the same checks as runs:start, record them on RunSummary and carry them on continuation.
// A2: runs:setEffort changes the root's effort live at an idle safe boundary, or saves it for the next continuation,
//     with the live model switch's rules.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Effort, Project, ProviderId, ProviderModel, QuickRunInfo, RunEvent, RunKind } from '@shared/types'
import { HARNESS_PROJECT_ID, QUICK_PROJECT_ID, SKILLS_PROJECT_ID } from '@shared/types'
import { RunManager, type RunManagerOptions } from './runManager'
import { RunStore } from '../store/runs'
import type { SetupService } from '../setup/service'
import type { RuntimeAdapter, RuntimeContext, RuntimeSession } from './types'
import { ROOT_AGENT_ID } from './types'
import { EFFORT_WAITS_FOR_NEXT_MESSAGE, EffortChangeRefusal } from './permissionModeRefusal'
import { project as makeProject, role } from './testHelpers'

vi.mock('../log', () => ({ logRunEvent: () => {}, logPermission: () => {}, log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } }))

let dir: string
let events: RunEvent[]

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'orgai-effortchoice-')))
  events = []
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const model = (id: string, connection: string, adapter: ProviderId): ProviderModel => ({ id, label: id, connection, family: adapter === 'codex' ? 'openai' : 'claude', adapter, source: 'builtin' })
const CATALOG: ProviderModel[] = [model('claude-opus-4-5', 'anthropic', 'claude'), model('claude-sonnet-4-5', 'anthropic', 'claude'), model('mystery-model', 'anthropic', 'claude'), model('gpt-5', 'openai', 'codex')]

/** Recording adapters, one per provider id. `control.setEffort` (when set) becomes each new session's setEffort. */
function rig(options: RunManagerOptions = {}) {
  const settle: (() => void)[] = []
  const started: { adapter: ProviderId; ctx: RuntimeContext; session: RuntimeSession }[] = []
  const control: { setEffort?: RuntimeSession['setEffort'] } = {}
  const make = (id: ProviderId): RuntimeAdapter => ({
    id,
    complete: async () => '',
    start: async (ctx) => {
      ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: `s-${started.length + 1}` })
      const session: RuntimeSession = {
        send: vi.fn(async () => {}),
        interrupt: async () => {},
        stop: async () => {},
        finished: new Promise<void>((resolve) => { settle.push(resolve) }),
        ...(control.setEffort ? { setEffort: control.setEffort } : {})
      }
      started.push({ adapter: id, ctx, session })
      return session
    }
  })
  const setup = { applyProposal: vi.fn(), markScaffolded: vi.fn(), markArchitectureUpdated: vi.fn(), hiddenContext: vi.fn(() => ''), complete: vi.fn() } as unknown as SetupService
  const store = new RunStore(join(dir, 'data'))
  const own = events
  const m = new RunManager({ mock: make('mock'), claude: make('claude'), codex: make('codex') }, (e) => void own.push(e), store, setup, () => 100, {
    dataDir: join(dir, 'data'),
    catalog: () => CATALOG,
    ...options
  })
  const runsMap = (): Map<string, Record<string, unknown> & { pendingQuestions: Map<string, unknown>; record: { agents: Record<string, unknown> } }> => Reflect.get(m, 'runs')
  return { m, store, started, control, runsMap, settle, ctx: (i = 0) => started[i].ctx }
}

const folder = (name = 'work'): string => {
  const p = join(dir, name)
  mkdirSync(p, { recursive: true })
  return p
}
const rootOf = (ctx: RuntimeContext) => ctx.roles.find((r) => r.reportsTo === null)!
const finish = (ctx: RuntimeContext): void => ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' })
const idle = (ctx: RuntimeContext): void => ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'idle' })

/** A Chat (quick) run's project and info, on the mock provider (the default test project's). */
const chat = (team: QuickRunInfo['team'] = 'default'): { project: Project; quick: QuickRunInfo } => {
  const f = folder('chat')
  return { project: makeProject({ id: QUICK_PROJECT_ID, path: f, permissionMode: 'default' }), quick: { folder: f, team, allowEdits: false, gitRepo: false } }
}
/** A Claude-provider project, so a chosen model can route a run to Codex. */
const claudeOf = (p: Project): Project => ({ ...p, provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' } }, roles: [role({ id: 'r-lead', slug: 'lead', name: 'Lead', model: 'claude-sonnet-4-5' })] })
/** The project and kind of each MCP / Skill assistant start (library scope). */
const helper = (kind: 'mcp-assist' | 'skill-assist'): { project: Project; kind: RunKind } => ({
  project: makeProject({ id: kind === 'mcp-assist' ? HARNESS_PROJECT_ID : SKILLS_PROJECT_ID, path: folder(kind), permissionMode: 'default' }),
  kind
})

const SEL = { model: 'claude-opus-4-5', connection: 'anthropic' }

describe('team preferences', () => {
  it('only accepts the approved model and connection under the saved run cap',async()=>{
    const fastModel=vi.fn(()=> 'title-helper')
    const r=rig({fastModel})
    const project=makeProject({path:folder(),maxBudgetUsd:4,provider:{id:'claude',label:'Claude',auth:{kind:'subscription'}}})
    const input={project,prompt:'work',useModelApproval:true,recommendedModel:true,userChoice:{modelSelection:SEL},
      approvalBaseline:{permissionMode:project.permissionMode,updatedAt:project.updatedAt}}
    await expect(r.m.start(input)).rejects.toThrow(/approval/)
    const policy={mode:'adaptive' as const, autonomy:'automatic' as const,shareStats:false}
    for (const approved of [{...SEL,maxUsd:3},{...SEL,maxUsd:4,connection:'openai'},{...SEL,maxUsd:4,model:'another'}]) {
      r.m.learning({projectId:project.id,action:'save',policy:{...policy,approved}})
      await expect(r.m.start(input)).rejects.toThrow(/approval/)
    }
    expect(r.started).toHaveLength(0)
    r.m.learning({projectId:project.id,action:'save',policy:{...policy,approved:{...SEL,maxUsd:4}}})
    const run=await r.m.start(input)
    expect(run.modelSelection?.model).toBe(SEL.model)
    expect(run.modelPinned).not.toBe(true)
    expect(run.title).toBe('work')
    expect(fastModel).not.toHaveBeenCalled()
    expect(r.ctx().prepareAssignment).toBeDefined()
    expect(r.ctx().learnedStaffing).toBeDefined()
  })
  it('revokes a pending assignment before a report stop RPC returns',async()=>{
    const r=rig()
    const project=makeProject({path:folder()})
    r.m.learning({action:'save',projectId:project.id,policy:{mode:'shadow',autonomy:'ask',shareStats:false}})
    const run=await r.m.start({project,prompt:'work'})
    const ctx=r.ctx()
    const active=r.runsMap().get(run.id)!
    active.record.agents.rep={id:'rep',parentId:'root',roleId:'r-eng',roleSlug:'engineer',name:'Engineer',
      spawnToolUseId:null,state:'thinking',activity:'Working',inputTokens:0,outputTokens:0,costUsd:0,startedAt:Date.now()}
    let stopped!: (value:boolean)=>void
    r.started[0].session.stopAgent=()=>new Promise<boolean>(resolve=>{stopped=resolve})
    const pending=ctx.prepareAssignment!({roleId:'r-rev',parentId:'rep',brief:'review'})
    expect(active.pendingQuestions.size).toBe(1)
    const end=r.m.stopAgent({runId:run.id,agentId:'rep'})
    expect(active.pendingQuestions.size).toBe(0)
    expect(ctx.callerCurrent?.('rep')).toBe(false)
    expect((await pending).denial).toBeDefined()
    stopped(true)
    expect(await end).toMatchObject({stopped:true})
    finish(ctx)
    r.settle[0]()
    await vi.waitFor(()=>expect(r.runsMap().size).toBe(0))
  })
  it('fences descendants throughout overlapping failed stops without reviving earlier assignments', async () => {
    const r = rig()
    const project = makeProject({ path: folder() })
    r.m.learning({ action:'save', projectId:project.id, policy:{mode:'shadow',autonomy:'guided',shareStats:false} })
    const run = await r.m.start({project,prompt:'work'})
    const ctx = r.ctx()
    const agents = r.runsMap().get(run.id)!.record.agents
    const parent = {id:'rep',parentId:'root',roleId:'r-eng',roleSlug:'engineer',name:'Engineer',
      spawnToolUseId:null,state:'thinking',activity:'Working',inputTokens:0,outputTokens:0,costUsd:0,startedAt:Date.now()}
    agents.rep = parent
    agents.child = {...parent,id:'child',parentId:'rep'}
    const pending: Array<(result:boolean)=>void> = []
    r.started[0].session.stopAgent = () => new Promise<boolean>(resolve => pending.push(resolve))
    const input = {roleId:'r-rev',parentId:'child',brief:'review'}
    const lease = await ctx.prepareAssignment!(input)
    expect(lease.current?.()).toBe(true)
    const first = r.m.stopAgent({runId:run.id,agentId:'rep'})
    expect(ctx.callerCurrent?.('child')).toBe(false)
    const second = r.m.stopAgent({runId:run.id,agentId:'child'})
    pending[0](false)
    await first
    expect(ctx.callerCurrent?.('rep')).toBe(true)
    expect(ctx.callerCurrent?.('child')).toBe(false)
    pending[1](false)
    await second
    expect(ctx.callerCurrent?.('child')).toBe(true)
    expect(lease.current?.()).toBe(false)
    lease.release()
    const fresh = await ctx.prepareAssignment!(input)
    expect(fresh.current?.()).toBe(true)
    fresh.release()
    agents.sibling = {...parent,id:'sibling',parentId:'rep'}
    r.started[0].session.stopAgent = async (_id, onStopped) => {
      onStopped?.('sibling')
      return true
    }
    expect((await r.m.stopAgent({runId:run.id,agentId:'rep'})).stopped).toBe(true)
    expect(ctx.callerCurrent?.('rep')).toBe(false)
    expect(ctx.callerCurrent?.('sibling')).toBe(false)
    expect(ctx.callerCurrent?.('child')).toBe(true)
    finish(ctx)
    r.settle[0]()
    await vi.waitFor(()=>expect(r.runsMap().size).toBe(0))
  })
  it('still asks before assigning when the learning policy cannot be read',async()=>{
    const r=rig()
    vi.spyOn(r.m,'learning').mockImplementation(()=>{throw new Error('unavailable')})
    await r.m.start({project:makeProject({path:folder()}),prompt:'work'})
    const ctx=r.ctx()
    const waiting=ctx.prepareAssignment!({roleId:'r-eng',brief:'write'})
    expect(events.some(e=>e.type==='question.request')).toBe(true)
    finish(ctx)
    expect((await waiting).denial).toBeDefined()
  })
  it('captures run evidence, permits correction and respects opt out',async()=>{
    const r=rig()
    const project=makeProject({path:folder()})
    const read=()=>r.m.learning({projectId:project.id,action:'read'})
    const run=await r.m.start({project,prompt:'Implement the settings dashboard'})
    expect(read().policy).toEqual({ mode: 'adaptive', autonomy: 'guided', shareStats: false })
    expect(r.ctx().learnedStaffing).toBeTypeOf('function')
    finish(r.ctx())
    r.settle[0]()
    await vi.waitFor(()=>expect(read().entries[0]?.runId).toBe(run.id))
    expect(read().entries[0].task.kind).toBe('implementation')
    r.m.learning({projectId:project.id,action:'correct',runId:run.id})
    expect(read().entries[0].outcome).toBe('corrected')
    r.m.learning({projectId:project.id,action:'save',policy:{...read().policy,mode:'off'}})
    await r.m.start({project,prompt:'A second assignment'})
    expect(r.ctx(1).learnedStaffing).toBeUndefined()
    finish(r.ctx(1))
    r.settle[1]()
    await vi.waitFor(()=>expect(r.runsMap().size).toBe(0))
    expect(read().entries).toHaveLength(1)
  })
  it('checks the approved permission baseline after refreshing team files', async () => {
    const project = makeProject({ path: folder(), permissionMode: 'acceptEdits' })
    const r = rig({ teamFiles: { beforeRun: () => ({ project: { ...project, permissionMode: 'plan' } }) } })
    await expect(r.m.start({ project, prompt: 'work', approvalBaseline: { permissionMode: 'acceptEdits' },
      userChoice: { permissionMode: 'default' } })).rejects.toThrow('Project settings changed')
    expect(r.started).toHaveLength(0)
    expect(r.store.list(project.id)).toEqual([])
  })

  it('rechecks spend after the adapter parks a follow-up and reports saved preferences separately', async () => {
    const project = makeProject({ path: folder(), maxDailyUsd: 5 })
    const r = rig()
    const run = await r.m.start({ project, prompt: 'work' })
    idle(r.ctx())
    const dispatch = vi.fn()
    r.started[0].session.send = async (_text, _images, guard) => {
      await Promise.resolve()
      r.store.upsert({ ...run, id: 'sibling', status: 'finished', totalCostUsd: 7, usage: { ...run.usage!, costUsd: 7, costSource: 'provider' } })
      guard?.()
      dispatch()
    }
    await expect(r.m.applyPreferences({ runId: run.id, expectedModel: run.modelSelection?.model, consentId: r.m.beginPreferences(run.id),
      goal: 'cost', extraVerification: true })).resolves.toMatchObject({ preferenceError: expect.stringContaining('Preferences saved'), overrides: { goal: 'cost' } })
    expect(dispatch).not.toHaveBeenCalled()
    expect(r.m.summary(run.id)).toMatchObject({ status: 'idle', overrides: { goal: 'cost' } })
  })
  it.each(['plan', 'generation', 'busy', 'timeout'])('checks parked handoff and reports delivery uncertainty for %s', async (change) => {
    const r = rig()
    const run = await r.m.start({ project: makeProject({ path: folder() }), prompt: 'work' })
    const ctx = r.ctx()
    idle(ctx)
    const session = r.started[0].session
    const state = { rootIdle: true, rootTurnGen: 1, continuationSettled: true, nudgeTurn1Sent: false, quiescent: true }
    session.settlement = () => state
    const dispatch = vi.fn()
    session.send = async (_text, _images, guard) => {
      await Promise.resolve()
      if (change === 'generation') state.rootTurnGen++
      if (change === 'busy') state.rootIdle = false
      if (change === 'plan') ctx.emit({ type: 'plan.updated', runId: run.id, plan: {
        goal: 'changed', status: 'active', steps: [], updatedAt: 12, autoContinues: 0
      } })
      guard?.()
      dispatch()
      throw new Error('private provider details')
    }
    const result = await r.m.applyPreferences({ runId: run.id, expectedModel: run.modelSelection?.model,
      consentId: r.m.beginPreferences(run.id), goal: 'cost', extraVerification: false })
    expect(dispatch).toHaveBeenCalledTimes(change === 'timeout' ? 1 : 0)
    expect(result.preferenceError).toContain('Preferences saved')
    expect(result.preferenceError).not.toContain('private provider details')
    expect(result.status).toBe(change === 'busy' || change === 'timeout' ? 'running' : 'idle')
  })
  it('requests conversational delivery only for a guarded spoken follow-up', async () => {
    const r = rig()
    const run = await r.m.start({ project: makeProject({ path: folder() }), prompt: 'work' })
    const ctx = r.ctx()
    ctx.emit({ type: 'transcript', runId: run.id, entry: {
      id: 'voice-anchor', agentId: 'root', at: Date.now(), block: { kind: 'text', text: 'Ready.' }
    } })
    idle(ctx)
    const sent: unknown[] = []
    r.started[0].session.send = async (text, _images, guard, delivery) => {
      guard?.()
      sent.push({ text, delivery })
    }
    await r.m.sendVoice(run.id, 'Check the build', 'voice-anchor')
    idle(ctx)
    await r.m.send(run.id, 'Show the full report')
    expect(sent).toEqual([{ text: 'Check the build', delivery: 'voice' }, { text: 'Show the full report', delivery: undefined }])
  })
  it('refuses a stale voice reply and checks the provider again at dispatch', async () => {
    const r = rig()
    const run = await r.m.start({ project: makeProject({ path: folder() }), prompt: 'work' })
    const ctx = r.ctx()
    ctx.emit({ type: 'transcript', runId: run.id, entry: {
      id: 'last', agentId: 'root', at: Date.now(), block: { kind: 'text', text: 'Ready.' }
    } })
    idle(ctx)
    const session = r.started[0].session
    const state = { rootIdle: true, rootTurnGen: 1, continuationSettled: true, nudgeTurn1Sent: false, quiescent: true }
    session.settlement = () => state
    const dispatch = vi.fn()
    session.send = async (_text, _images, guard) => {
      state.rootTurnGen++
      guard?.()
      dispatch()
    }
    await expect(r.m.sendVoice(run.id, 'test', 'earlier')).rejects.toThrow(/conversation changed/)
    await expect(r.m.sendVoice(run.id, 'test', 'last')).rejects.toThrow(/conversation changed/)
    expect(state.rootTurnGen).toBe(2)
    expect(dispatch).not.toHaveBeenCalled()
  })
  it('keeps verification separate from speed across continuations', async () => {
    const r = rig()
    const project = makeProject({ path: folder(), extraVerification: true })
    const run = await r.m.start({ project, prompt: 'check this', kind: 'work', overrides: { goal: 'speed' } })
    expect(r.ctx().hiddenContext).toContain('Finish sooner')
    expect(r.ctx().hiddenContext).toContain('Extra verification requested')
    finish(r.ctx())
    const next = await r.m.continueRun(project, run.id, 'resume')
    expect(next.overrides).toMatchObject({ extraVerification: true, goal: 'speed' })
  })

  it('rejects busy and stale actions and continues only once on a confirmed preference change', async () => {
    const r = rig()
    const project = makeProject({ path: folder(), extraVerification: true })
    const run = await r.m.start({ project, prompt: 'work', kind: 'work', overrides: { extraVerification: false } })
    expect(r.ctx().hiddenContext).not.toContain('Extra verification requested')
    const input = { runId: run.id, consentId: 'stale', goal: 'cost' as const, extraVerification: true, expectedModel: run.modelSelection?.model }
    await expect(r.m.applyPreferences(input)).rejects.toThrow(/idle/)
    idle(r.ctx())
    await expect(r.m.applyPreferences({ ...input, consentId: r.m.beginPreferences(run.id), planUpdatedAt: 42 })).rejects.toThrow(/idle/)
    await expect(r.m.applyPreferences({ ...input, consentId: r.m.beginPreferences(run.id), model: 'other' })).rejects.toThrow(/plan/)
    input.consentId = r.m.beginPreferences(run.id)
    const first = r.m.applyPreferences(input)
    await expect(r.m.applyPreferences(input)).rejects.toThrow()
    expect((await first).overrides).toMatchObject({ goal: 'cost', extraVerification: true })
    expect(r.ctx().staffingGoal).toBe('cost')
    expect(r.started[0].session.send).toHaveBeenCalledTimes(1)
    idle(r.ctx())
    await expect(r.m.applyPreferences(input)).rejects.toThrow(/Reopen/)
    expect(r.started[0].session.send).toHaveBeenCalledTimes(1)
  })

  it('does not reuse consent across an intervening turn or spend after a sibling reaches the daily cap', async () => {
    const project = makeProject({ path: folder(), maxDailyUsd: 5 })
    const r = rig()
    const run = await r.m.start({ project, prompt: 'work' })
    idle(r.ctx())
    const input = { runId: run.id, goal: 'balanced' as const, extraVerification: true, expectedModel: run.modelSelection?.model, consentId: r.m.beginPreferences(run.id) }
    r.ctx().emit({ type: 'run.status', runId: run.id, status: 'running' })
    idle(r.ctx())
    await expect(r.m.applyPreferences(input)).rejects.toThrow(/Reopen/)
    input.consentId = r.m.beginPreferences(run.id)
    r.store.upsert({ ...run, id: 'sibling', status: 'finished', totalCostUsd: 7, usage: { ...run.usage!, costUsd: 7, costSource: 'provider' } })
    await expect(r.m.applyPreferences(input)).rejects.toThrow(/limit|daily|cap/i)
    expect(r.started[0].session.send).not.toHaveBeenCalled()
  })

  it.each([false, true])('serializes the switch and checks sibling spend before dispatch (cap reached %s)', async (exhausted) => {
    const r = rig()
    const project = makeProject({ path: folder(), maxMonthlyUsd: 5 })
    const run = await r.m.start({ project, prompt: 'work' })
    const ctx = r.ctx()
    ctx.emit({ type: 'plan.updated', runId: run.id, plan: { goal: 'test', status: 'active', steps: [{ id: 'p1', title: 'Investigate', status: 'pending' }], updatedAt: 10, autoContinues: 0 } })
    idle(ctx)
    let release!: () => void
    const session = r.started[0].session
    session.switchModel = vi.fn(() => new Promise<void>((resolve) => { release = resolve }))
    const model = run.modelSelection?.model === SEL.model ? 'claude-sonnet-4-5' : SEL.model
    const apply = r.m.applyPreferences({ runId: run.id, goal: 'speed', extraVerification: true, consentId: r.m.beginPreferences(run.id), expectedModel: run.modelSelection?.model, planUpdatedAt: 10, model })
    await expect(r.m.send(run.id, 'new turn')).rejects.toThrow(/changing/)
    await expect(r.m.setEffort({ runId: run.id, effort: 'high' })).rejects.toThrow(/changing/)
    await expect(r.m.setPermissionMode({ runId: run.id, mode: 'plan' })).rejects.toThrow(/changing/)
    expect(session.send).not.toHaveBeenCalled()
    if (exhausted) r.store.upsert({ ...run, id: 'second', status: 'finished', totalCostUsd: 6, usage: { ...run.usage!, costUsd: 6, costSource: 'provider' } })
    release()
    if (exhausted) {
      await expect(apply).resolves.toMatchObject({ preferenceError: expect.stringContaining('Model changed. Preferences unchanged'), modelSelection: { model } })
      expect(session.send).not.toHaveBeenCalled()
      return
    }
    expect((await apply).modelSelection?.model).toBe(model)
    expect(session.send).toHaveBeenCalledTimes(1)
  })
})

describe('F5 A1: a Chat run takes model, effort and permission mode before the first message', () => {
  it('records all three, puts them on the root and ctx.project, and the stored quick project is not touched', async () => {
    const r = rig()
    const { project, quick } = chat()
    const run = await r.m.start({ project, prompt: 'go', kind: 'work', quick, userChoice: { modelSelection: SEL, effort: 'max', permissionMode: 'plan' } })
    const ctx = r.ctx()
    expect(rootOf(ctx)).toMatchObject({ model: 'claude-opus-4-5', effort: 'max' })
    expect(ctx.project.permissionMode).toBe('plan')
    expect(run).toMatchObject({ modelSelection: SEL, rootEffort: 'max', permissionMode: 'plan', permissionModeChosen: true })
    expect(r.store.get(run.id)).toMatchObject({ modelSelection: SEL, rootEffort: 'max', permissionMode: 'plan', permissionModeChosen: true })
    expect(project.permissionMode).toBe('default')
    await r.m.stopAll()
  })

  it('the chosen model beats the Chat model setting on the single assistant', async () => {
    const r = rig({ appSettings: () => ({ quickRunModel: 'sonnet' }) as never })
    const { project, quick } = chat('single')
    const run = await r.m.start({ project, prompt: 'go', kind: 'work', quick, userChoice: { modelSelection: SEL } })
    // (The real quick project has one role; this test project keeps three. The root is what counts.)
    expect(rootOf(r.ctx()).model).toBe('claude-opus-4-5')
    expect(run.modelSelection?.model).toBe('claude-opus-4-5')
    await r.m.stopAll()
  })

  it('stays trust-restricted: a mode that asks less than Default is refused, leaving no run', async () => {
    const r = rig()
    const { project, quick } = chat()
    for (const mode of ['acceptEdits', 'auto', 'bypassPermissions'] as const) {
      await expect(r.m.start({ project, prompt: 'go', kind: 'work', quick, userChoice: { permissionMode: mode } })).rejects.toThrow('This run cannot use that permission mode.')
    }
    for (const mode of ['default', 'dontAsk', 'plan'] as const) {
      const run = await r.m.start({ project, prompt: 'go', kind: 'work', quick, userChoice: { permissionMode: mode } })
      expect(run.permissionMode).toBe(mode)
      await r.m.stop(run.id)
    }
    expect(r.started).toHaveLength(3)
    await r.m.stopAll()
  })

  it('refuses an unknown or unavailable model (never replaced), and an effort the chosen model\'s adapter does not take', async () => {
    const r = rig()
    const { project, quick } = chat()
    const refuse = async (userChoice: NonNullable<Parameters<RunManager['start']>[0]['userChoice']>, message: string, p = project): Promise<void> => {
      await expect(r.m.start({ project: p, prompt: 'go', kind: 'work', quick, userChoice })).rejects.toThrow(message)
      expect(r.store.list(QUICK_PROJECT_ID)).toEqual([])
      expect(r.runsMap().size).toBe(0)
      expect(r.started).toEqual([])
    }
    await refuse({ modelSelection: { model: 'no-such-model', connection: 'anthropic' } }, 'This model is not available on that connection. Choose another model.')
    await refuse({ modelSelection: { model: 'gpt-5', connection: 'anthropic' } }, 'This model is not available on that connection. Choose another model.')
    await refuse({ modelSelection: { model: 'gpt-5', connection: 'openai' }, effort: 'xhigh' }, 'This model does not take the xhigh effort level.', claudeOf(project))
    await refuse({ effort: 'huge' as Effort }, 'Invalid effort level')
  })

  it('holds the caps: an unpriced chosen model under the quick project\'s budget is refused before the run exists', async () => {
    const r = rig()
    const { project, quick } = chat()
    await expect(r.m.start({ project: { ...project, maxBudgetUsd: 5 }, prompt: 'go', kind: 'work', quick, userChoice: { modelSelection: { model: 'mystery-model', connection: 'anthropic' } } })).rejects.toThrow('no known price')
    expect(r.started).toEqual([])
  })

  it('a continuation carries the model, the effort and the chosen (narrowing) mode', async () => {
    const r = rig()
    const { project, quick } = chat()
    const first = await r.m.start({ project, prompt: 'go', kind: 'work', quick, userChoice: { modelSelection: SEL, effort: 'high', permissionMode: 'dontAsk' } })
    finish(r.ctx(0))
    const next = await r.m.continueRun(project, first.id, 'more')
    expect(next).toMatchObject({ modelSelection: SEL, rootEffort: 'high', permissionMode: 'dontAsk', permissionModeChosen: true, quick: { folder: quick.folder } })
    expect(rootOf(r.ctx(1))).toMatchObject({ model: 'claude-opus-4-5', effort: 'high' })
    expect(r.ctx(1).project.permissionMode).toBe('dontAsk')
    await r.m.stopAll()
  })
})

describe('F5 A1: the MCP and Skill assistants take model and effort, never a permission mode', () => {
  it.each(['mcp-assist', 'skill-assist'] as const)('%s records the model and effort and keeps its own mode', async (k) => {
    const r = rig()
    const { project, kind } = helper(k)
    const run = await r.m.start({ project, prompt: 'go', kind, userChoice: { modelSelection: SEL, effort: 'low' } })
    expect(rootOf(r.ctx())).toMatchObject({ model: 'claude-opus-4-5', effort: 'low' })
    expect(run).toMatchObject({ modelSelection: SEL, rootEffort: 'low' })
    expect(run.permissionMode).toBeUndefined()
    expect(run.permissionModeChosen).toBeUndefined()
    await r.m.stopAll()
  })

  it.each(['mcp-assist', 'skill-assist'] as const)('%s refuses any permission mode, leaving no run', async (k) => {
    const r = rig()
    const { project, kind } = helper(k)
    for (const mode of ['plan', 'default', 'bypassPermissions'] as const) {
      await expect(r.m.start({ project, prompt: 'go', kind, userChoice: { permissionMode: mode } })).rejects.toThrow('This run cannot use that permission mode.')
    }
    expect(r.started).toEqual([])
  })

  it.each(['mcp-assist', 'skill-assist'] as const)('review H1: %s on a project with a daily cap refuses a chosen model with no known price, leaving no run', async (kind) => {
    const r = rig()
    const project = claudeOf(makeProject({ id: 'p1', path: folder('capped'), permissionMode: 'default', maxDailyUsd: 5 }))
    await expect(r.m.start({ project, prompt: 'go', kind, userChoice: { modelSelection: { model: 'mystery-model', connection: 'anthropic' } } })).rejects.toThrow('has no known price, so the limit cannot be enforced')
    expect(r.started).toEqual([])
    expect(r.store.list('p1')).toEqual([])
    // A priced choice under the same cap starts.
    const run = await r.m.start({ project, prompt: 'go', kind, userChoice: { modelSelection: { model: 'claude-sonnet-4-5', connection: 'anthropic' } } })
    expect(run.modelSelection?.model).toBe('claude-sonnet-4-5')
    // Control: without a choice the builtin assistant model is priced, so the refusal above came from the selection.
    await r.m.start({ project, prompt: 'go', kind })
    expect(r.started).toHaveLength(2)
    await r.m.stopAll()
  })

  it.each(['mcp-assist', 'skill-assist'] as const)('%s continuation carries the model and the effort', async (k) => {
    const r = rig()
    const { project, kind } = helper(k)
    const first = await r.m.start({ project, prompt: 'go', kind, userChoice: { modelSelection: SEL, effort: 'xhigh' } })
    finish(r.ctx(0))
    const next = await r.m.continueRun(project, first.id, 'more')
    expect(next).toMatchObject({ kind, modelSelection: SEL, rootEffort: 'xhigh' })
    expect(rootOf(r.ctx(1)).effort).toBe('xhigh')
    await r.m.stopAll()
  })
})

describe('F5 A2: runs:setEffort (RunManager.setEffort)', () => {
  const team = (): Project => makeProject({ id: 'p1', path: folder(), permissionMode: 'default' })

  /** A live idle team run whose session has setEffort (the fake records calls). */
  async function liveIdle(r: ReturnType<typeof rig>, over: { project?: Project; userChoice?: NonNullable<Parameters<RunManager['start']>[0]['userChoice']> } = {}) {
    const calls: Effort[] = []
    r.control.setEffort = vi.fn(async (e: Effort) => void calls.push(e))
    const run = await r.m.start({ project: over.project ?? team(), prompt: 'go', ...(over.userChoice ? { userChoice: over.userChoice } : {}) })
    const ctx = r.started[r.started.length - 1].ctx
    idle(ctx)
    return { run, ctx, calls, active: r.runsMap().get(run.id)! }
  }

  it('applies at an idle boundary: the session is told, the root role and summary move, one run.effort; never sends', async () => {
    const r = rig()
    const { run, ctx, calls } = await liveIdle(r)
    const budget = r.m.summary(run.id)?.conversationBudgetUsd
    const result = await r.m.setEffort({ runId: run.id, effort: 'max' })
    expect(result).toMatchObject({ applied: true, run: { id: run.id, rootEffort: 'max' } })
    expect(result.reason).toBeUndefined()
    expect(calls).toEqual(['max'])
    expect(rootOf(ctx).effort).toBe('max')
    // Reports keep their own effort (staffing decides theirs).
    expect(ctx.roles.filter((x) => x.reportsTo !== null).every((x) => x.effort !== 'max')).toBe(true)
    expect(r.store.get(run.id)?.rootEffort).toBe('max')
    expect(r.m.summary(run.id)?.conversationBudgetUsd).toBe(budget)
    expect(events.filter((e) => e.type === 'run.effort')).toEqual([{ type: 'run.effort', runId: run.id, effort: 'max' }])
    expect(r.started[0].session.send).not.toHaveBeenCalled()
    await r.m.stopAll()
  })

  it('a continuation of a run changed live carries the new effort', async () => {
    const r = rig()
    const project = team()
    const { run, ctx } = await liveIdle(r, { project, userChoice: { effort: 'low' } })
    await r.m.setEffort({ runId: run.id, effort: 'high' })
    finish(ctx)
    const next = await r.m.continueRun(project, run.id, 'more')
    expect(next.rootEffort).toBe('high')
    expect(rootOf(r.ctx(1)).effort).toBe('high')
    await r.m.stopAll()
  })

  it('refuses at an unsafe boundary without calling the session or changing anything: running, open card, live report', async () => {
    const r = rig()
    const { run, ctx, calls, active } = await liveIdle(r, { userChoice: { effort: 'low' } })
    const unchanged = async (reason: string): Promise<void> => {
      const out = await r.m.setEffort({ runId: run.id, effort: 'max' })
      expect(out).toMatchObject({ applied: false, reason })
      expect(calls).toEqual([])
      expect(rootOf(ctx).effort).toBe('low')
      expect(r.m.summary(run.id)?.rootEffort).toBe('low')
      expect(events.some((e) => e.type === 'run.effort')).toBe(false)
    }
    ctx.emit({ type: 'run.status', runId: run.id, status: 'running' })
    await unchanged('Change the effort when the reply has finished.')
    idle(ctx)
    active.pendingQuestions.set('q1', {})
    await unchanged('Answer the open decisions first, then change the effort.')
    active.pendingQuestions.delete('q1')
    // A whole-enough agent record (name, roleSlug): a throttled usage publish can fire after this test under load and
    // computeRunUsage reads the name (a bare record once surfaced as a stray "reading 'replace'" exception in a wide run).
    const rep = { id: 'a-rep', parentId: ROOT_AGENT_ID, name: 'Reviewer', roleSlug: 'reviewer' }
    active.record.agents['a-rep'] = { ...rep, state: 'working' }
    await unchanged('Change the effort when the reports have finished.')
    active.record.agents['a-rep'] = { ...rep, state: 'done' }
    expect((await r.m.setEffort({ runId: run.id, effort: 'max' })).applied).toBe(true)
    await r.m.stopAll()
  })

  it('a session refusal changes nothing and the reason is a fixed sentence, never the adapter\'s text', async () => {
    const r = rig()
    const { run, ctx } = await liveIdle(r, { userChoice: { effort: 'low' } })
    ;(r.started[0].session as { setEffort: unknown }).setEffort = vi.fn(async () => {
      throw new Error('provider said: secret internals')
    })
    const out = await r.m.setEffort({ runId: run.id, effort: 'high' })
    expect(out.applied).toBe(false)
    expect(out.reason).toBe('The session could not change its effort now. Wait until the agents are idle and every decision is answered, then try again.')
    expect(out.reason).not.toContain('secret')
    expect(rootOf(ctx).effort).toBe('low')
    expect(r.m.summary(run.id)?.rootEffort).toBe('low')
    await r.m.stopAll()
  })

  it("a typed refusal (EffortChangeRefusal, the Claude adapter's wait for the next message) is the reason as written; nothing changes", async () => {
    const r = rig()
    const { run, ctx } = await liveIdle(r, { userChoice: { effort: 'low' } })
    ;(r.started[0].session as { setEffort: unknown }).setEffort = vi.fn(async () => {
      throw new EffortChangeRefusal(EFFORT_WAITS_FOR_NEXT_MESSAGE)
    })
    const out = await r.m.setEffort({ runId: run.id, effort: 'high' })
    expect(out).toMatchObject({ applied: false, reason: EFFORT_WAITS_FOR_NEXT_MESSAGE })
    expect(rootOf(ctx).effort).toBe('low')
    expect(r.m.summary(run.id)?.rootEffort).toBe('low')
    await r.m.stopAll()
  })

  it('a typed refusal is cleaned and bounded like a PermissionModeRefusal: control characters go, at most 300 characters', async () => {
    const r = rig()
    const { run, ctx } = await liveIdle(r, { userChoice: { effort: 'low' } })
    const session = r.started[0].session as { setEffort: unknown }
    session.setEffort = vi.fn(async () => {
      throw new EffortChangeRefusal(`Wait\u0007 for\u001b[31m the\n\nnext\u009b message. ${'x'.repeat(400)}`)
    })
    const out = await r.m.setEffort({ runId: run.id, effort: 'high' })
    expect(out.applied).toBe(false)
    expect(out.reason).toBe(`Wait for [31m the next message. ${'x'.repeat(400)}`.slice(0, 300))
    expect(out.reason).toHaveLength(300)
    expect(out.reason).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/)
    // Only control characters and spaces: nothing is left, so the fixed sentence is shown.
    session.setEffort = vi.fn(async () => {
      throw new EffortChangeRefusal('\u0001\u0002 \n')
    })
    const blank = await r.m.setEffort({ runId: run.id, effort: 'high' })
    expect(blank.reason).toBe('The session could not change its effort now. Wait until the agents are idle and every decision is answered, then try again.')
    expect(rootOf(ctx).effort).toBe('low')
    await r.m.stopAll()
  })

  it('serializes per run: a second change while one waits on the session is refused', async () => {
    const r = rig()
    const { run } = await liveIdle(r)
    let release: () => void = () => {}
    ;(r.started[0].session as { setEffort: unknown }).setEffort = vi.fn(() => new Promise<void>((res) => (release = res)))
    const first = r.m.setEffort({ runId: run.id, effort: 'high' })
    const second = await r.m.setEffort({ runId: run.id, effort: 'low' })
    expect(second).toMatchObject({ applied: false, reason: 'Another effort change for this run is still in progress. Try again in a moment.' })
    release()
    expect((await first).applied).toBe(true)
    expect(r.m.summary(run.id)?.rootEffort).toBe('high')
    await r.m.stopAll()
  })

  it('review L2: a session that never answers releases the run after the timeout; a late success is still recorded', async () => {
    const r = rig({ effortChangeTimeoutMs: 20 })
    const { run, ctx } = await liveIdle(r, { userChoice: { effort: 'low' } })
    let release: () => void = () => {}
    ;(r.started[0].session as { setEffort: unknown }).setEffort = vi.fn(() => new Promise<void>((res) => (release = res)))
    const first = await r.m.setEffort({ runId: run.id, effort: 'high' })
    expect(first).toMatchObject({ applied: false, reason: 'The session did not answer in time, so the effort may not have changed. Check the run, then try again.' })
    expect(r.m.summary(run.id)?.rootEffort).toBe('low')
    // Not held: the next change reaches the session.
    ;(r.started[0].session as { setEffort: unknown }).setEffort = vi.fn(async () => {})
    expect((await r.m.setEffort({ runId: run.id, effort: 'medium' })).applied).toBe(true)
    // The first, late answer: the session now runs at 'high', and main says so.
    release()
    await vi.waitFor(() => expect(r.m.summary(run.id)?.rootEffort).toBe('high'))
    expect(rootOf(ctx).effort).toBe('high')
    await r.m.stopAll()
  })

  it('a live session without setEffort: applied false, nothing saved', async () => {
    const r = rig()
    const run = await r.m.start({ project: team(), prompt: 'go' })
    idle(r.ctx())
    const out = await r.m.setEffort({ runId: run.id, effort: 'high' })
    expect(out).toMatchObject({ applied: false, reason: 'This session cannot change its effort. End the session, then choose the effort before you continue.' })
    expect(r.m.summary(run.id)?.rootEffort).toBeUndefined()
    await r.m.stopAll()
  })

  it('a spent conversation budget refuses (switching never resets it)', async () => {
    const r = rig()
    const { run, calls, active } = await liveIdle(r)
    active.execBudget = 1
    active.chainPriorCostUsd = 2
    const out = await r.m.setEffort({ runId: run.id, effort: 'max' })
    expect(out).toMatchObject({ applied: false, reason: 'The conversation budget is spent; changing the effort does not reset it.' })
    expect(calls).toEqual([])
    await r.m.stopAll()
  })

  it('an ended run saves the effort for its next continuation (applied false) without a session', async () => {
    const r = rig()
    const project = team()
    const { run, ctx, calls } = await liveIdle(r, { project })
    finish(ctx)
    const out = await r.m.setEffort({ runId: run.id, effort: 'xhigh' })
    expect(out).toMatchObject({ applied: false, reason: 'The effort will be used when the run continues.', run: { rootEffort: 'xhigh' } })
    expect(calls).toEqual([])
    expect(events.filter((e) => e.type === 'run.effort')).toEqual([{ type: 'run.effort', runId: run.id, effort: 'xhigh' }])
    const next = await r.m.continueRun(project, run.id, 'more')
    expect(next.rootEffort).toBe('xhigh')
    await r.m.stopAll()
  })

  it('refuses an effort the adapter does not take (live Codex, or a saved selection routed to Codex)', async () => {
    const r = rig()
    const project = claudeOf(team())
    const { run, ctx } = await liveIdle(r, { project, userChoice: { modelSelection: { model: 'gpt-5', connection: 'openai' } } })
    expect(r.started[0].adapter).toBe('codex')
    await expect(r.m.setEffort({ runId: run.id, effort: 'xhigh' })).rejects.toThrow('This model does not take the xhigh effort level.')
    expect((await r.m.setEffort({ runId: run.id, effort: 'high' })).applied).toBe(true)
    finish(ctx)
    await expect(r.m.setEffort({ runId: run.id, effort: 'max' })).rejects.toThrow('does not take the max effort level')
    await r.m.stopAll()
  })

  it('refuses bad input, unknown runs and exec runs; lands on the newest run of the chain; honours expectedRunId', async () => {
    const r = rig()
    const project = team()
    await expect(r.m.setEffort({ runId: 'nope', effort: 'high' })).rejects.toThrow('Run not found')
    await expect(r.m.setEffort({ runId: 'x', effort: 'huge' as Effort })).rejects.toThrow('Invalid effort level')
    await expect(r.m.setEffort(null as never)).rejects.toThrow('Invalid effort level')
    const { run, ctx, calls } = await liveIdle(r, { project })
    await expect(r.m.setEffort({ runId: run.id, expectedRunId: '../bad', effort: 'high' })).rejects.toThrow('Invalid expected run id')
    finish(ctx)
    const next = await r.m.continueRun(project, run.id, 'more')
    idle(r.ctx(1))
    const stale = await r.m.setEffort({ runId: run.id, expectedRunId: run.id, effort: 'high' })
    expect(stale).toMatchObject({ applied: false, reason: 'The conversation has continued; choose the effort again.', run: { id: next.id } })
    const landed = await r.m.setEffort({ runId: run.id, effort: 'high' })
    expect(landed).toMatchObject({ applied: true, run: { id: next.id, rootEffort: 'high' } })
    expect(r.store.get(run.id)?.rootEffort).toBeUndefined()
    expect(calls).toEqual(['high'])
    const exec = await r.m.start({ project: { ...project, id: 'p2', path: folder('two') }, prompt: 'go', overrides: { execMode: true } })
    await expect(r.m.setEffort({ runId: exec.id, effort: 'high' })).rejects.toThrow('A headless run keeps the effort it was started with.')
    await r.m.stopAll()
  })

  it('an adapter-emitted run.effort is dropped', async () => {
    const r = rig()
    const { run, ctx } = await liveIdle(r, { userChoice: { effort: 'low' } })
    ctx.emit({ type: 'run.effort', runId: run.id, effort: 'max' })
    expect(events.some((e) => e.type === 'run.effort')).toBe(false)
    expect(r.m.summary(run.id)?.rootEffort).toBe('low')
    await r.m.stopAll()
  })
})
