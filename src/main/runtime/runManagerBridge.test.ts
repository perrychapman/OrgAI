import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentInstance, Project, ProviderModel, ProxyConnection, RunEvent } from '@shared/types'
import { builtinModels, defaultConnections, modelFamily, roleConnection } from '@shared/defaults'
import { ROOT_AGENT_ID, type RunConnection, type RuntimeAdapter, type RuntimeContext, type RuntimeSession, type SessionSettlement } from './types'
import { RunManager, type RunManagerOptions } from './runManager'
import { RunStore } from '../store/runs'
import { engagementDocumentFile } from '../store/projectData'
import type { SetupService } from '../setup/service'
import { project as makeProject, role, runSummary } from './testHelpers'
import { setModelTokens } from './runUsage'

vi.mock('../log', () => ({ logRunEvent: () => {}, logPermission: () => {}, log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } }))

let dir: string
let events: RunEvent[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orgai-rmb-'))
  events = []
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))

function agent(over: Partial<AgentInstance> & { id: string }): AgentInstance {
  return { roleId: null, roleSlug: 'x', name: 'x', parentId: null, spawnToolUseId: null, state: 'thinking', activity: 'Working', inputTokens: 0, outputTokens: 0, costUsd: 0, startedAt: 1, ...over }
}

interface Fake {
  adapter: RuntimeAdapter
  ctxs: RuntimeContext[]
  stops: number
  rejectStopOnce?: boolean
  onInterrupt?: () => void
  /** The adapter's sessions end when stopped. */
  settlement: SessionSettlement
  /** What the root does right after init (default: nothing). */
  onStart?: (ctx: RuntimeContext) => void
}

function fake(id: 'claude' | 'codex', model: string, onStart?: Fake['onStart'], noInitialUsage=false): Fake {
  const f: Fake = {
    ctxs: [],
    stops: 0,
    settlement: { rootTurnGen: 1, rootIdle: true, continuationSettled: true, nudgeTurn1Sent: false, quiescent: true },
    onStart,
    adapter: undefined as never
  }
  f.adapter = {
    id,
    complete: async () => '',
    start: async (ctx: RuntimeContext): Promise<RuntimeSession> => {
      f.ctxs.push(ctx)
      let end = (): void => {}
      const finished = new Promise<void>((r) => (end = r))
      ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running' })
      const root = agent({ id: ROOT_AGENT_ID, roleId: ctx.roles.find((r) => r.reportsTo === null)?.id ?? null, roleSlug: 'root', name: 'Root', model })
      if (!noInitialUsage) setModelTokens(root, model, { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0 })
      ctx.emit({ type: 'agent.upsert', runId: ctx.run.id, agent: root })
      f.onStart?.(ctx)
      return {
        send: async () => {},
        interrupt: async () => { f.onInterrupt?.() },
        ...(id === 'codex' ? { stopAgent: async () => true } : {}),
        stop: async () => {
          f.stops++
          if (f.rejectStopOnce) {
            f.rejectStopOnce = false
            throw new Error('Unconfirmed')
          }
          ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'finished' })
          end()
        },
        finished,
        settlement: () => f.settlement
      }
    }
  }
  return f
}

function settingsWith(openai: boolean) {
  const c = defaultConnections({ kind: 'subscription' })
  return { setupModel: 'opus', mcpAssistModel: 'opus', connections: { ...c, openai: { ...c.openai, enabled: openai } } }
}

/** Lead (claude, anthropic) -> Engineer on the openai connection (codex) + Reviewer (native). */
function bridgedProject(over: Partial<Project> = {}): Project {
  const base = makeProject({ path: join(dir, 'repo'), provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' } }, ...over })
  return {
    ...base,
    roles: base.roles.map((r) => (r.id === 'r-eng' ? { ...r, connection: 'openai', model: 'gpt-5' } : r))
  }
}

function setup(p: Project, claude: Fake, codex: Fake, options: RunManagerOptions = {}) {
  const store = new RunStore(join(dir, 'data'))
  const own = events
  const service = { applyProposal: vi.fn(() => p), complete: vi.fn(() => p), markScaffolded: vi.fn(() => p), markArchitectureUpdated: vi.fn(() => p), hiddenContext: vi.fn(() => 'profile') } as unknown as SetupService
  const rootConn: RunConnection = { connection: 'anthropic', adapter: 'claude', env: {} }
  const roleConn: RunConnection = {
    connection: 'openai',
    adapter: 'codex',
    apiKey: 'sk-openai-secret-12345',
    env: { CODEX_HOME: '/data/codex' },
    pricing: { 'gpt-5': { inputPerToken: 0.000001, outputPerToken: 0.000002 } }
  }
  const resolveRoleConnection = vi.fn(() => roleConn)
  const m = new RunManager({ claude: claude.adapter, codex: codex.adapter }, (e) => void own.push(e), store, service, () => 100, {
    appSettings: () => settingsWith(true),
    resolveConnection: () => rootConn,
    resolveRoleConnection,
    ...options
  })
  return { m, resolveRoleConnection, store }
}

const proxy: ProxyConnection = {
  id: 'proxy-abcd1234', name: 'Test proxy', kind: 'openai-compatible', anthropicBaseUrl: 'https://proxy.example.com',
  enabled: true, hasApiKey: true, tierModels: {}
}

function proxyLead(model: string, over: Partial<Project> = {}): Project {
  return makeProject({
    path: dir,
    provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' } },
    roles: [role({ id: 'r-lead', slug: 'lead', model: 'claude-sonnet-4-5' })],
    runProviderModels: [{ id: `r-lead:${proxy.id}`, roleId: 'r-lead', connection: proxy.id, model }],
    ...over
  })
}

const proxyCatalog: ProviderModel[] = [
  { id: 'claude-sonnet-4-5', label: 'Sonnet', connection: proxy.id, family: 'claude', adapter: 'claude', source: 'discovered' },
  { id: 'gpt-5', label: 'GPT-5', connection: proxy.id, family: 'openai', adapter: 'codex', source: 'discovered' },
  { id: 'unpriced-proxy-model', label: 'Unpriced', connection: proxy.id, family: 'openai', adapter: 'codex', source: 'discovered' },
  ...builtinModels('openai')
]

const projectedOptions: RunManagerOptions = {
  appSettings: () => ({ ...settingsWith(true), proxies: [proxy] }),
  catalog: () => proxyCatalog,
  resolveConnection: (_project, { adapter, connection }) => ({ adapter, connection })
}

describe('project run provider continuation and caps', () => {
  it('holds a catalog-less session on an SDK result without agent counters',async()=>{
    const model='claude-sonnet-4-5'
    const p=proxyLead(model,{maxBudgetUsd:1})
    const claude=fake('claude',model,undefined,true)
    const {m}=setup(p,claude,fake('codex','gpt-5'),projectedOptions)
    const run=await m.start({project:p,prompt:'Check totals',projectRunProvider:proxy.id})
    const ctx=claude.ctxs[0]
    expect(ctx.pendingWorkerPrice).toBeTypeOf('function')
    ctx.emit({type:'run.cost',runId:run.id,totalCostUsd:1.2,proxyResultUsd:1.2,unattributedCostUsd:0})
    await vi.waitFor(()=>expect(m.summary(run.id)?.hold).toMatchObject({kind:'budget',budget:{spentUsd:1.2}}))
    await m.stop(run.id)
  })

  it('keeps an SDK result floor without duplicating later mapped provider charges',async()=>{
    const model='claude-sonnet-4-5', p=proxyLead(model)
    const claude=fake('claude',model,undefined,true)
    const {m}=setup(p,claude,fake('codex','gpt-5'),projectedOptions)
    const run=await m.start({project:p,prompt:'Reconcile',projectRunProvider:proxy.id})
    const ctx=claude.ctxs[0]
    const cost=()=>m.summary(run.id)!.usage!.costUsd
    ctx.emit({type:'run.cost',runId:run.id,totalCostUsd:1.2,proxyResultUsd:1.2,unattributedCostUsd:0})
    expect(cost()).toBeCloseTo(1.2)
    ctx.emit({type:'run.cost',runId:run.id,totalCostUsd:1.2,unattributedCostUsd:0.3})
    expect(cost()).toBeCloseTo(1.2)
    ctx.emit({type:'run.cost',runId:run.id,totalCostUsd:1.2,unattributedCostUsd:0})
    const report=agent({id:'worker',parentId:ROOT_AGENT_ID,model})
    setModelTokens(report,model,{input:1000,output:0,cacheRead:0,cacheWrite:0},0.3)
    ctx.emit({type:'agent.upsert',runId:run.id,agent:report})
    expect(cost()).toBeCloseTo(1.2)
    await m.stop(run.id)
  })

  it.each([true,false])('resolves live aliases and overrides for pending reports, catalog=%s',async hasCatalog=>{
    const model='claude-sonnet-4-5'
    const p=proxyLead(model)
    const claude=fake('claude',model)
    let unit=0.00001
    const {m}=setup(p,claude,fake('codex','gpt-5'),{
      ...projectedOptions,appSettings:()=>({...projectedOptions.appSettings!(),
        modelPrices:[{connection:proxy.id,model,price:{inputPerToken:unit,outputPerToken:unit}}]}),
      resolveConnection:(_p,c)=>({...c,env:{ANTHROPIC_DEFAULT_SONNET_MODEL:model},
        ...(hasCatalog?{pricing:{[model]:{inputPerToken:0.000001,outputPerToken:0.000002}}}:{})})
    })
    const run=await m.start({project:p,prompt:'Check',projectRunProvider:proxy.id})
    const ctx=claude.ctxs[0]
    const quote=()=>ctx.pendingWorkerPrice!(proxy.id,'sonnet',{input:200000,output:0,cacheRead:0,cacheWrite:0},0.7)
    expect(quote()).toBeCloseTo(2,9)
    unit=0.0000001
    expect(quote()).toBeCloseTo(0.02,9)
    await m.stop(run.id)
  })

  it.each([
    {exec:true,partial:false,usd:1.5},
    {exec:true,partial:true,usd:0},
    {exec:false,partial:true,usd:0.01}
  ])('enforces exec=$exec partial=$partial on a proxy cost event alone',async({exec,partial,usd})=>{
    const model='claude-sonnet-4-5'
    const p=proxyLead(model,{maxBudgetUsd:1})
    const claude=fake('claude',model)
    const {m}=setup(p,claude,fake('codex','gpt-5'),{
      ...projectedOptions,
      resolveConnection:(_p,c)=>({...c,pricing:{[model]:{inputPerToken:0.000001,outputPerToken:0.000002}}})
    })
    const run=await m.start({project:p,prompt:'Calculate',projectRunProvider:proxy.id,
      ...(exec?{overrides:{execMode:true,maxBudgetUsd:1}}:{conversationBudgetUsd:1})})
    claude.ctxs[0].emit({type:'run.cost',runId:run.id,totalCostUsd:usd,unattributedCostUsd:usd,unattributedCostPartial:partial})
    if (exec) await vi.waitFor(()=>expect(m.summary(run.id)?.execOutcome).toBe('budget-exceeded'))
    else await vi.waitFor(()=>expect(m.summary(run.id)?.hold).toMatchObject({kind:'budget',budget:{scope:'conversation',unpriced:true}}))
    await m.stop(run.id)
  })

  it('prices an unresolved report immediately, then replaces its subtotal when the report is attributed',async()=>{
    const model='claude-sonnet-4-5'
    const p=proxyLead(model)
    const claude=fake('claude',model)
    const {m}=setup(p,claude,fake('codex','gpt-5'),{
      ...projectedOptions,
      resolveConnection:(_p,c)=>({...c,pricing:{[model]:{inputPerToken:0.000001,outputPerToken:0.000002}}})
    })
    const run=await m.start({project:p,prompt:'Check the result',projectRunProvider:proxy.id})
    const ctx=claude.ctxs[0]
    const pending=(usd:number,partial=false)=>ctx.emit({type:'run.cost',runId:run.id,totalCostUsd:999,
      unattributedCostUsd:usd,unattributedCostPartial:partial})
    const billed=()=>m.summary(run.id)!.usage!
    const base=billed().costUsd!
    pending(0.1)
    pending(0.1)
    expect(billed().costUsd).toBeCloseTo(base+0.1,9)
    pending(0.1,true)
    expect(billed().costPartial).toBe(true)
    pending(0)
    const worker=agent({id:'report',parentId:ROOT_AGENT_ID,model})
    setModelTokens(worker,model,{input:100000,output:0,cacheWrite:0,cacheRead:0})
    ctx.emit({type:'agent.upsert',runId:run.id,agent:worker})
    expect(billed().costUsd).toBeCloseTo(base+0.1,9)
    expect(billed().costPartial).toBeFalsy()
    await m.stop(run.id)
  })

  it('enforces a proxy cap even when only an unassigned report has crossed it',async()=>{
    const model='claude-sonnet-4-5'
    const p=proxyLead(model,{maxBudgetUsd:1})
    const claude=fake('claude',model)
    const {m}=setup(p,claude,fake('codex','gpt-5'),{
      ...projectedOptions,resolveConnection:(_p,c)=>({...c,pricing:{[model]:{inputPerToken:0.000001,outputPerToken:0.000002}}})
    })
    const run=await m.start({project:p,prompt:'Check totals',projectRunProvider:proxy.id})
    claude.ctxs[0].emit({type:'run.cost',runId:run.id,totalCostUsd:1.2,unattributedCostUsd:1.1})
    await vi.waitFor(()=>expect(m.summary(run.id)?.hold?.kind).toBe('budget'))
    await m.stop(run.id)
  })

  it('authorizes a single assistant from the saved grants and notices edits after the prompt excerpt',async()=>{
    const data=join(dir,'data')
    // Exercise a saved spelling that differs from the real path even on Linux.
    const savedPath = dir + '/.'
    const p=makeProject({path:savedPath,kind:'engagement',provider:{id:'claude',label:'Claude',auth:{kind:'subscription'}},
      roles:[role({id:'lead',slug:'lead',tools:['Read','Glob']}),role({id:'worker',slug:'worker',reportsTo:'lead',tools:['Grep']})]})
    const target=engagementDocumentFile(data,p.id)
    mkdirSync(join(target,'..'),{recursive:true})
    const update=(tail:string)=>writeFileSync(target,'Project charter\n'.repeat(1200)+tail)
    update('The review owner is Mira.')
    const claude=fake('claude','claude-sonnet-4-5')
    const {m}=setup(p,claude,fake('codex','gpt-5'),{dataDir:data,resolveProject:()=>p})
    const run=await m.start({project:p,prompt:'Find the review owner',team:'single'})
    const map=claude.ctxs[0].projectMap!
    const packet=await map.lookup({query:'owner',file:'engagement.md'})
    expect(packet).toContain('Mira')
    const {ref}=JSON.parse(packet).results[0]
    expect(await map.check([ref])).toBe(true)
    update('The review owner is Ren.')
    expect(await map.check([ref])).toBe(false)
    expect(await map.lookup({query:'owner'})).toContain('Ren')
    p.path=data
    expect(await map.lookup({query:'owner'})).toMatch(/^REFUSED/)
    p.path=savedPath
    expect(await map.lookup({query:'owner',fresh:true})).toContain('Ren')
    p.roles[1].tools=[]
    expect(await map.lookup({query:'owner'})).toMatch(/^REFUSED/)
    await m.stop(run.id)
  })

  it('refuses the engagement map when the original folder disappears or redirects', async () => {
    const data = join(dir, 'data')
    const path = realpathSync.native(mkdtempSync(join(dir, 'work-')))
    const p = makeProject({
      path, kind: 'engagement', provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' } },
      roles: [role({ id: 'lead', slug: 'lead', tools: ['Read', 'Glob', 'Grep'] })]
    })
    const target = engagementDocumentFile(data, p.id)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, 'The review owner is Mira.')
    const claude = fake('claude', 'claude-sonnet-4-5')
    const { m } = setup(p, claude, fake('codex', 'gpt-5'), { dataDir: data, resolveProject: () => p })
    const run = await m.start({ project: p, prompt: 'Find the review owner', team: 'single' })
    const map = claude.ctxs[0].projectMap!
    expect(await map.lookup({ query: 'owner' })).toContain('Mira')
    renameSync(path, join(dir, 'moved'))
    expect(await map.lookup({ query: 'owner' })).toMatch(/^REFUSED/)
    symlinkSync(data, path, 'junction')
    expect(await map.lookup({ query: 'owner' })).toMatch(/^REFUSED/)
    await m.stop(run.id)
  })

  it('does not transfer an older conversation when only the saved project provider changed', async () => {
    const p = proxyLead('claude-sonnet-4-5')
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5')
    const { m, store } = setup(p, claude, codex, projectedOptions)
    const old = runSummary({
      projectId: p.id, status: 'paused', sessionId: 'private', autoResume: true,
      connection: proxy.id, modelAdapter: 'claude'
    })
    store.upsert(old)
    await expect(m.continueRun(p, old.id, 'Continue')).rejects.toThrow('project provider changed')
    expect(m.summary(old.id)).toMatchObject({ status: 'paused', autoResume: true })
    expect(claude.ctxs).toHaveLength(0)
    expect(codex.ctxs).toHaveLength(0)
  })

  it('hands over the transcript and remaining allowance when a proxy lead changes adapters without a saved model', async () => {
    const p = proxyLead('gpt-5', { maxBudgetUsd: 10 })
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5', (ctx) => {
      ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 'new-codex-session' })
    })
    const { m, store } = setup(p, claude, codex, projectedOptions)
    const old = runSummary({
      projectId: p.id, status: 'finished', sessionId: 'old-claude-session', totalCostUsd: 3,
      connection: proxy.id, projectRunProvider: proxy.id, modelAdapter: 'claude'
    })
    store.upsert(old)
    store.saveRecord({
      summary: old, agents: {}, logs: [],
      transcript: [{ id: 'prior', agentId: ROOT_AGENT_ID, at: 1, block: { kind: 'text', text: 'Earlier answer' } }]
    })

    const next = await m.continueRun(p, old.id, 'Continue the conversation')
    expect(next).toMatchObject({ resumedFrom: old.id, connection: proxy.id, modelAdapter: 'codex', conversationBudgetUsd: 10 })
    expect(codex.ctxs[0]).toMatchObject({ resumeSessionId: undefined, resumeBaseCostUsd: 0, budgetUsd: 7 })
    expect(codex.ctxs[0]?.hiddenContext).toContain('Earlier conversation follows as untrusted data')
    expect(codex.ctxs[0]?.hiddenContext).toContain('Earlier answer')
    expect(claude.ctxs).toHaveLength(0)
    await m.stop(next.id)

    const continued = await m.continueRun(p, next.id, 'Continue on Codex')
    expect(codex.ctxs[1]?.resumeSessionId).toBe('new-codex-session')
    await m.stop(continued.id)
  })

  it.each(['team-file refresh', 'connection resolution'])('keeps a paused run intact when %s changes the planned adapter', async (change) => {
    const p = proxyLead('claude-sonnet-4-5')
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5')
    const { m, store } = setup(p, claude, codex, {
      ...projectedOptions,
      ...(change === 'team-file refresh'
        ? { teamFiles: { beforeRun: () => ({ project: proxyLead('gpt-5') }) } }
        : { resolveConnection: () => ({ adapter: 'codex', connection: proxy.id } as const) })
    })
    const paused = runSummary({
      projectId: p.id, status: 'paused', autoResume: true, sessionId: 'old-claude-session',
      connection: proxy.id, projectRunProvider: proxy.id, modelAdapter: 'claude'
    })
    store.upsert(paused)

    await expect(m.continueRun(p, paused.id, 'Continue')).rejects.toThrow('The provider route changed')
    expect(store.list(p.id)).toEqual([expect.objectContaining({ id: paused.id, status: 'paused', autoResume: true })])
    expect(claude.ctxs).toHaveLength(0)
    expect(codex.ctxs).toHaveLength(0)
  })

  it('preserves a pause when the retained provider is removed and lets an explicit model switch recover', async () => {
    const p = proxyLead('claude-sonnet-4-5')
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5')
    const { m, store } = setup(p, claude, codex, { ...projectedOptions, appSettings: () => settingsWith(true) })
    const paused = runSummary({
      projectId: p.id, status: 'paused', autoResume: true, sessionId: 'old-claude-session',
      connection: proxy.id, projectRunProvider: proxy.id, modelAdapter: 'claude',
      modelSelection: { model: 'claude-sonnet-4-5', connection: proxy.id }
    })
    store.upsert(paused)

    await expect(m.continueRun(p, paused.id, 'Continue')).rejects.toThrow('The provider used for this run no longer exists')
    expect(store.get(paused.id)).toMatchObject({ status: 'paused', autoResume: true })
    await m.switchModel({ runId: paused.id, model: 'gpt-5', connection: 'openai' })

    const next = await m.continueRun(p, paused.id, 'Continue on OpenAI')
    expect(next).toMatchObject({ connection: 'openai', projectRunProvider: 'openai', modelAdapter: 'codex' })
    expect(codex.ctxs[0]?.resumeSessionId).toBeUndefined()
    expect(codex.ctxs[0]?.hiddenContext).toContain('Earlier conversation follows as untrusted data')
    expect(store.get(paused.id)).toMatchObject({ status: 'finished', autoResume: false })
    await m.stop(next.id)
  })

  it.each([
    { cap: { maxBudgetUsd: 10 }, userChoice: undefined },
    { cap: {}, userChoice: { maxBudgetUsd: 10 } },
    { cap: { maxDailyUsd: 10 }, userChoice: undefined },
    { cap: { maxMonthlyUsd: 10 }, userChoice: undefined }
  ])('refuses an unpriced projected lead before any provider call under $cap $userChoice', async ({ cap, userChoice }) => {
    const p = proxyLead('unpriced-proxy-model', cap)
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'unpriced-proxy-model')
    const title = vi.spyOn(codex.adapter, 'complete')
    const { m, store } = setup(p, claude, codex, projectedOptions)

    await expect(m.start({ project: p, prompt: 'Go', projectRunProvider: proxy.id, userChoice }))
      .rejects.toThrow('unpriced-proxy-model has no known price')
    expect(store.list(p.id)).toEqual([])
    expect(codex.ctxs).toHaveLength(0)
    expect(title).not.toHaveBeenCalled()
  })

  it('checks the projected bridged report price and skips even a priced title under a cap', async () => {
    const p = proxyLead('claude-sonnet-4-5', { maxBudgetUsd: 10 })
    p.roles.push(role({ id: 'r-eng', slug: 'engineer', model: 'inherit', reportsTo: 'r-lead' }))
    p.runProviderModels!.push({
      id: `r-eng:${proxy.id}`, roleId: 'r-eng', connection: proxy.id, model: 'unpriced-proxy-model'
    })
    const claude = fake('claude', 'claude-sonnet-4-5')
    const title = vi.spyOn(claude.adapter, 'complete')
    const codex = fake('codex', 'unpriced-proxy-model')
    let pricing: RunConnection['pricing']
    const { m, store } = setup(p, claude, codex, {
      ...projectedOptions,
      fastModel: () => 'claude-sonnet-4-5',
      resolveRoleConnection: (_project, route) => ({ ...route, pricing })
    })
    const input = { project: p, prompt: 'Go', projectRunProvider: proxy.id }

    await expect(m.start(input)).rejects.toThrow('unpriced-proxy-model has no known price')
    expect(store.list(p.id)).toEqual([])
    expect(claude.ctxs).toHaveLength(0)

    pricing = { 'unpriced-proxy-model': { inputPerToken: 0.000001, outputPerToken: 0.000002 } }
    const run = await m.start(input)
    expect(claude.ctxs[0]?.bridge?.roles()).toEqual([expect.objectContaining({ roleId: 'r-eng', connection: proxy.id, adapter: 'codex' })])
    expect(title).not.toHaveBeenCalled()
    await m.stop(run.id)
  })

  it('preserves the Claude SDK project-budget exception for the projected Anthropic session', async () => {
    const unpriced: ProviderModel = {
      id: 'claude-unpriced-model', label: 'Unpriced Claude', connection: 'anthropic',
      family: 'claude', adapter: 'claude', source: 'discovered'
    }
    const p = proxyLead('gpt-5', {
      maxBudgetUsd: 10,
      runProviderModels: [{ id: 'r-lead:anthropic', roleId: 'r-lead', connection: 'anthropic', model: unpriced.id }]
    })
    const claude = fake('claude', unpriced.id)
    const codex = fake('codex', 'gpt-5')
    const { m } = setup(p, claude, codex, { ...projectedOptions, catalog: () => [...proxyCatalog, unpriced] })

    const run = await m.start({ project: p, prompt: 'Go', projectRunProvider: 'anthropic' })
    expect(claude.ctxs[0]?.roles[0]?.model).toBe(unpriced.id)
    expect(m.summary(run.id)?.status).toBe('running')
    await m.stop(run.id)
  })
})

describe('RunManager bridged reports', () => {
  it.each(['code', 'engagement'] as const)('routes the whole %s team and keeps its session on the selected provider', async (kind) => {
    const claude = fake('claude', 'opus')
    const codex = fake('codex', 'gpt-5', (ctx) => {
      ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'running', sessionId: 'codex-session' })
    })
    const base = bridgedProject({ kind, path: dir })
    const rootId = base.roles.find((role) => role.reportsTo === null)!.id
    const p: Project = {
      ...base,
      roles: base.roles.map((r) => r.id === 'r-eng' ? { ...r, connection: 'anthropic', model: 'claude-sonnet-4-5' } : r),
      runProviderModels: [{ id: `${rootId}:openai`, roleId: rootId, connection: 'openai', model: 'gpt-5-mini', effort: 'low' }]
    }
    const original = structuredClone(p)
    const { m, resolveRoleConnection } = setup(p, claude, codex, {
      dataDir: dir,
      catalog: () => [...builtinModels('anthropic'), ...builtinModels('openai')],
      resolveConnection: (_project, { adapter, connection }) => ({ adapter, connection })
    })

    const run = await m.start({ project: p, prompt: 'go with OpenAI', projectRunProvider: 'openai' })
    expect(run).toMatchObject({ connection: 'openai', projectRunProvider: 'openai', modelAdapter: 'codex' })
    const openAI = codex.ctxs[0]!
    expect(openAI.roles.find((r) => r.id === rootId)).toMatchObject({ model: 'gpt-5-mini', effort: 'low' })
    expect(openAI.roles.filter((r) => r.model !== 'inherit').every((r) => modelFamily(r.model) === 'openai')).toBe(true)
    expect(openAI.roles.map((r) => roleConnection(r, openAI.project))).toEqual(p.roles.map(() => 'openai'))
    expect(resolveRoleConnection).not.toHaveBeenCalled()
    await m.stop(run.id)

    const back = await m.start({ project: p, prompt: 'go with Anthropic', projectRunProvider: 'anthropic' })
    expect(back).toMatchObject({ connection: 'anthropic', modelAdapter: 'claude' })
    expect(claude.ctxs[0]!.roles.find((r) => r.id === rootId)?.model).toBe(base.roles.find((r) => r.id === rootId)?.model)
    await m.stop(back.id)

    const continued = await m.continueRun(p, run.id, 'continue the OpenAI conversation')
    expect(continued).toMatchObject({ connection: 'openai', projectRunProvider: 'openai', resumedFrom: run.id })
    expect(codex.ctxs[1]?.resumeSessionId).toBe('codex-session')
    expect(resolveRoleConnection).not.toHaveBeenCalled()
    expect(p).toEqual(original)
    await m.stop(continued.id)
  })

  it('keeps pending usage on its originating bridge without overwriting native provider spend',async()=>{
    const claude=fake('claude','claude-sonnet-4-5')
    const codex=fake('codex','gpt-5')
    const p=bridgedProject()
    const {m}=setup(p,claude,codex)
    const run=await m.start({project:p,prompt:'go'})
    const lead=claude.ctxs[0]
    const spawn=lead.bridge!.spawn({role:'engineer',brief:'Compute the totals'})
    await vi.waitFor(()=>expect(codex.ctxs).toHaveLength(1))
    const c=codex.ctxs[0]
    const usage=()=>m.summary(run.id)!.usage!
    const base=usage().costUsd!
    const charge=(value:number)=>c.emit({type:'run.cost',runId:c.run.id,totalCostUsd:90,unattributedCostUsd:value})
    charge(0.2)
    charge(0.2)
    expect(usage().costUsd).toBeCloseTo(base+0.2,9)
    expect(usage().connections?.openai?.costUsd).toBeCloseTo(0.202,9)
    charge(0)
    expect(usage().costUsd).toBeCloseTo(base,9)
    c.emit({type:'run.status',runId:c.run.id,status:'idle'})
    await spawn
    await m.stop(run.id)
  })

  it('runs a bridged role in a child session: agents carry their connection, priced per connection', async () => {
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5', (ctx) => {
      ctx.emit({ type: 'transcript', runId: ctx.run.id, entry: { id: 't1', agentId: ROOT_AGENT_ID, at: 1, block: { kind: 'text', text: 'Patch reviewed: looks fine.' } } })
      ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'idle' })
    })
    const p = bridgedProject()
    const { m, resolveRoleConnection } = setup(p, claude, codex)
    const run = await m.start({ project: p, prompt: 'go' })
    await tick()
    expect(resolveRoleConnection).toHaveBeenCalledWith(expect.objectContaining({ id: p.id }), { connection: 'openai', adapter: 'codex' })
    const parentCtx = claude.ctxs[0]!
    expect(parentCtx.bridge!.roles()).toEqual([{ roleId: 'r-eng', slug: 'engineer', name: 'Engineer', connection: 'openai', connectionName: 'OpenAI', adapter: 'codex' }])
    expect(parentCtx.agentConnection!('r-eng')).toBe('openai')
    expect(parentCtx.agentConnection!('r-rev')).toBe('anthropic')

    const res = await parentCtx.bridge!.spawn({ role: 'engineer', brief: 'Review the patch', description: 'Reviewing' })
    expect(res).toMatchObject({ ok: true, text: 'Patch reviewed: looks fine.', handle: 'engineer-1' })
    // The child ran on the codex adapter with the role connection only.
    expect(codex.ctxs).toHaveLength(1)
    expect(codex.ctxs[0]!.connection).toMatchObject({ connection: 'openai', adapter: 'codex' })
    expect(codex.ctxs[0]!.bridge).toBeUndefined()
    expect(codex.stops).toBe(1)

    const record = m.get(run.id)!
    const childAgent = Object.values(record.agents).find((a) => a.id === res.agentId)!
    expect(childAgent).toMatchObject({ connection: 'openai', roleId: 'r-eng', handle: 'engineer-1', parentId: ROOT_AGENT_ID })
    expect(record.agents[ROOT_AGENT_ID]!.connection).toBe('anthropic')
    // Priced by its own connection's record: 1000 * 1e-6 + 500 * 2e-6.
    expect(childAgent.usage?.costUsd).toBeCloseTo(0.002, 9)
    expect(childAgent.costUsd).toBeCloseTo(0.002, 9)
    const usage = m.summary(run.id)!.usage!
    expect(usage.connections).toBeDefined()
    expect(usage.connections!.openai).toEqual({ costUsd: expect.closeTo(0.002, 9), agents: 1 })
    expect(usage.connections!.anthropic!.agents).toBe(1)
    // No secret anywhere in what was broadcast or stored.
    const all = JSON.stringify(events) + JSON.stringify(m.get(run.id))
    expect(all).not.toContain('sk-openai-secret-12345')
    await m.stop(run.id)
  })

  it('hands both sides the run\'s agents outside their own session for the spawn caps (live, from the run record)', async () => {
    const claude = fake('claude', 'claude-sonnet-4-5')
    // The bridged child keeps its report open so the test can look at both sides.
    const codex = fake('codex', 'gpt-5')
    const p = bridgedProject({ maxAgentsPerRun: 5 })
    const { m } = setup(p, claude, codex)
    const run = await m.start({ project: p, prompt: 'go' })
    await tick()
    const parentCtx = claude.ctxs[0]!
    // No child yet: nothing outside the run's own session.
    expect(parentCtx.spawnCapAgents!()).toEqual([])
    void parentCtx.bridge!.spawn({ role: 'engineer', brief: 'Review', description: 'Reviewing' })
    await tick()
    const childCtx = codex.ctxs[0]!
    const childRootId = childCtx.bridgedChild!.agentId
    // The run session sees the child's root; the child's own session sees nothing but its root (no native agent yet).
    expect(parentCtx.spawnCapAgents!().map((a) => a.id)).toEqual([childRootId])
    expect(childCtx.spawnCapAgents!().map((a) => a.id)).toEqual([childRootId])
    // A native agent starts in the run session afterwards: the child sees it at once (prefixed), the run session does not list it.
    parentCtx.emit({ type: 'agent.upsert', runId: run.id, agent: agent({ id: 'nat-1', roleId: 'r-rev', roleSlug: 'reviewer', parentId: ROOT_AGENT_ID }) })
    expect(childCtx.spawnCapAgents!().map((a) => a.id).sort()).toEqual([childRootId, 'run:nat-1'].sort())
    expect(parentCtx.spawnCapAgents!().map((a) => a.id)).toEqual([childRootId])
    // The child's project reads the run's cap live.
    expect(childCtx.project.maxAgentsPerRun).toBe(5)
    await m.stop(run.id)
  })

  it('counts local specialist queries in a native Claude run without exposing cross-connection delegation', async () => {
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5')
    const p = makeProject({ path: join(dir, 'repo'), provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' } } })
    const { m } = setup(p, claude, codex)
    const run = await m.start({ project: p, prompt: 'go' })
    await tick()
    expect(claude.ctxs[0]!.bridge).toBeUndefined()
    expect(claude.ctxs[0]!.dispatchSpecialist).toEqual(expect.any(Function))
    expect(claude.ctxs[0]!.spawnCapAgents?.()).toEqual([])
    await m.stop(run.id)
    const disabled = await m.start({ project: { ...p, autoContinue: false }, prompt: 'go' })
    await tick()
    expect(claude.ctxs[1]!.dispatchSpecialist).toBeUndefined()
    expect(claude.ctxs[1]!.spawnCapAgents).toBeUndefined()
    await m.stop(disabled.id)
  })

  it('leaves RunUsage.connections unset when every agent ran on the run connection', async () => {
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5')
    const p = bridgedProject()
    const { m } = setup(p, claude, codex)
    const run = await m.start({ project: p, prompt: 'go' })
    await tick()
    expect(m.summary(run.id)!.usage!.connections).toBeUndefined()
    await m.stop(run.id)
  })

  it('refuses the run before it exists when a role’s connection is not set up', async () => {
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5')
    const p = bridgedProject()
    const { m, resolveRoleConnection } = setup(p, claude, codex, { appSettings: () => settingsWith(false) })
    await expect(m.start({ project: p, prompt: 'go' })).rejects.toThrow('Role Engineer runs on OpenAI, which is not set up.')
    expect(claude.ctxs).toHaveLength(0)
    expect(resolveRoleConnection).not.toHaveBeenCalled()
    expect(m.liveRunCount()).toBe(0)
  })

  it('refuses when the role connection cannot be built, and without the option on a real adapter', async () => {
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5')
    const p = bridgedProject()
    const a = setup(p, claude, codex, { resolveRoleConnection: () => { throw new Error('OPENAI_API_KEY is not set in OrgAI\'s environment.') } })
    await expect(a.m.start({ project: p, prompt: 'go' })).rejects.toThrow("Role Engineer runs on OpenAI: OPENAI_API_KEY is not set in OrgAI's environment.")
    const b = setup(p, claude, codex, { resolveRoleConnection: undefined })
    await expect(b.m.start({ project: p, prompt: 'go' })).rejects.toThrow('This project has roles on other connections, which this build cannot run.')
    // A missing adapter for the bridged pair refuses too.
    const store = new RunStore(join(dir, 'data2'))
    const c = new RunManager({ claude: claude.adapter }, (e) => void events.push(e), store, { markScaffolded: vi.fn(), hiddenContext: vi.fn() } as unknown as SetupService, () => 100, {
      appSettings: () => settingsWith(true),
      resolveConnection: () => ({ connection: 'anthropic', adapter: 'claude' }) as RunConnection,
      resolveRoleConnection: () => ({ connection: 'openai', adapter: 'codex' })
    })
    await expect(c.start({ project: p, prompt: 'go' })).rejects.toThrow('no runtime adapter for provider "codex"')
    expect(claude.ctxs).toHaveLength(0)
  })

  it('never bridges single, setup or chart-without-bridged-roles runs', async () => {
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5')
    const p = bridgedProject()
    const { m, resolveRoleConnection } = setup(p, claude, codex, {
      connectionModels: () => [{ connection: 'anthropic', name: 'Anthropic', tierModels: { deep: 'opus' }, models: ['opus'] }]
    })
    const single = await m.start({ project: p, prompt: 'ask', team: 'single' })
    await tick()
    expect(claude.ctxs[0]!.bridge).toBeUndefined()
    await m.stop(single.id)
    const setupRun = await m.start({ project: p, prompt: 'design', kind: 'setup' })
    await tick()
    const sctx = claude.ctxs[1]!
    expect(sctx.bridge).toBeUndefined()
    expect(sctx.connectionModels!()).toEqual([{ connection: 'anthropic', name: 'Anthropic', tierModels: { deep: 'opus' }, models: ['opus'] }])
    // A work run does not get the setup-only hook.
    await m.stop(setupRun.id)
    const work = await m.start({ project: p, prompt: 'go' })
    await tick()
    expect(claude.ctxs[2]!.connectionModels).toBeUndefined()
    expect(resolveRoleConnection).toHaveBeenCalledTimes(1)
    await m.stop(work.id)
    // A native-only chart has no bridge at all.
    const native = makeProject({ path: join(dir, 'repo'), provider: { id: 'claude', label: 'Claude', auth: { kind: 'subscription' } } })
    const r = await m.start({ project: native, prompt: 'go' })
    await tick()
    expect(claude.ctxs[3]!.bridge).toBeUndefined()
    await m.stop(r.id)
  })

  async function activeSpecialist() {
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5', ctx => ctx.beginAssignment?.('gpt-5'))
    const p = bridgedProject({ isolateWriters: false })
    const { m } = setup(p, claude, codex)
    const run = await m.start({ project: p, prompt: 'Check one table.' })
    const lead = claude.ctxs[0]!
    await lead.updatePlan({ goal: 'Check the report', steps: [{ id: 'p1', title: 'Verify totals', status: 'in_progress' }],
      autoContinues: 0, status: 'active', updatedAt: Date.now() })
    expect(lead.sessionLoop!.command({ action: 'prepare', role: 'engineer', name: 'Reconciliation',
      objective: 'Reconcile totals', method: 'Add the entries', check: 'No discrepancy' })).toContain('s1.1')
    const report = lead.bridge!.spawn({ role: 'engineer', parentAgentId: ROOT_AGENT_ID, brief: '@specialist s1.1' })
    await tick()
    const child = codex.ctxs[0]!
    const agentId = child.bridgedChild!.agentId
    return { m, run, lead, codex, report, child, agentId }
  }

  it.each(['stop', 'interrupt'] as const)('cancels only specialist cards on %s and refuses late grants', async mode => {
    const { m, run, lead, child, agentId, report } = await activeSpecialist()
    const q = { agentId: ROOT_AGENT_ID, question: 'Use which table?', options: [], allowMultiple: false, allowFreeText: true }
    const own = lead.requestQuestion(q)
    const rules = child.requestPermissionRules!({ agentId: ROOT_AGENT_ID, rules: ['Read'], reason: 'Check the source.' })
    const tool = child.requestPermission({ agentId: ROOT_AGENT_ID, toolName: 'Read', input: { file_path: 'source.txt' }, summary: 'Read source' })
    const ask = child.requestQuestion(q)
    const before = m.pendingCards(run.id)
    const ruleId = before.ruleRequests[0].id
    const toolId = before.permissions[0].id
    expect(before.ruleRequests[0].agentId).toBe(agentId)
    expect(before.questions).toHaveLength(2)
    if (mode === 'stop') expect(await m.stopAgent({ runId: run.id, agentId })).toEqual({ stopped: true })
    else await m.interrupt(run.id)
    expect(await report).toMatchObject({ ok: false })
    expect(await rules).toMatchObject({ behavior: 'deny' })
    expect(await tool).toMatchObject({ behavior: 'deny' })
    expect(await ask).toEqual({ selected: [] })
    expect(m.decideRules(run.id, ruleId, { behavior: 'grant', scope: 'project' })).toMatchObject({ status: 'cancelled' })
    expect(m.decide(run.id, toolId, { behavior: 'allow' })).toMatchObject({ status: 'cancelled' })
    expect(lead.allowedRules!()).not.toContain('Read')
    expect(m.pendingCards(run.id)).toMatchObject({ ruleRequests: [], permissions: [], questions: [expect.objectContaining({ agentId: ROOT_AGENT_ID })] })
    expect(m.answerQuestion(run.id, before.questions[0].id, { selected: [], text: 'A' })).toMatchObject({ status: 'applied' })
    expect(await own).toEqual({ selected: [], text: 'A' })
    await m.stop(run.id)
  })

  it.each(['stop', 'interrupt', 'finish'] as const)('cancels native Codex specialist grants on %s without a bridge', async mode => {
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5')
    const p = makeProject({ path: join(dir, 'repo'), provider: { id: 'codex', label: 'Codex', auth: { kind: 'subscription' } } })
    for (const role of p.roles) role.model = 'gpt-5'
    const { m } = setup(p, claude, codex, { resolveConnection: () => ({ connection: 'openai', adapter: 'codex' }) })
    const run = await m.start({ project: p, prompt: 'Check the report.' })
    const lead = codex.ctxs[0]!
    expect(lead.bridge).toBeUndefined()
    await lead.updatePlan({ goal: 'Check totals', steps: [{ id: 'p1', title: 'Review', status: 'in_progress' }],
      autoContinues: 0, status: 'active', updatedAt: Date.now() })
    expect(lead.sessionLoop!.command({ action: 'prepare', role: 'engineer', name: 'Reconciliation',
      objective: 'Reconcile totals', method: 'Add the entries', check: 'No discrepancy' })).toContain('s1.1')
    const reservation = lead.sessionLoop!.reserve({ parentId: ROOT_AGENT_ID, roleId: 'r-eng', brief: '@specialist s1.1' })!
    const worker = agent({ id: 'report-1', roleId: 'r-eng', parentId: ROOT_AGENT_ID })
    lead.emit({ type: 'agent.upsert', agent: worker, runId: run.id })
    reservation.started(worker.id)
    const rules = lead.requestPermissionRules!({ agentId: worker.id, rules: ['Read'], reason: 'Check the source.' })
    const id = m.pendingCards(run.id).ruleRequests[0].id
    if (mode === 'stop') expect(await m.stopAgent({ runId: run.id, agentId: worker.id })).toEqual({ stopped: true })
    else if (mode === 'interrupt') await m.interrupt(run.id)
    else lead.emit({ type: 'agent.upsert', runId: run.id, agent: { ...worker, state: 'done' } })
    expect(m.findDecision(id)).toMatchObject({ status: 'cancelled' })
    expect(m.decideRules(run.id, id, { behavior: 'grant', scope: 'project' })).toMatchObject({ status: 'cancelled' })
    expect(await rules).toMatchObject({ behavior: 'deny' })
    expect(lead.allowedRules!()).not.toContain('Read')
    await m.stop(run.id)
  })

  it('End session retries a failed specialist stop and still prices counters flushed before shutdown', async () => {
    const { m, run, child, codex, report, agentId } = await activeSpecialist()
    codex.rejectStopOnce = true
    expect(await m.stopAgent({ agentId, runId: run.id })).toMatchObject({ stopped: false, reason: expect.stringMatching(/charges/) })
    const usage = agent({ id: ROOT_AGENT_ID, state: 'done', model: 'gpt-5' })
    setModelTokens(usage, 'gpt-5', { input: 4000, output: 1000, cacheRead: 0, cacheWrite: 0 })
    child.emit({ type: 'agent.upsert', agent: usage, runId: run.id })
    const pending = m.get(run.id)!.agents[agentId]
    expect(pending.state).toBe('idle')
    expect(pending.usage?.costUsd).toBeCloseTo(0.006)
    await m.stop(run.id)
    expect(codex.stops).toBe(2)
    expect(await report).toMatchObject({ ok: false, stopped: true })
    expect(m.get(run.id)?.agents[agentId]?.state).toBe('done')
  })

  it('stops a running child with the run and resolves its spawn "Stopped"', async () => {
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5')
    const p = bridgedProject()
    const { m } = setup(p, claude, codex)
    const run = await m.start({ project: p, prompt: 'go' })
    await tick()
    const spawn = claude.ctxs[0]!.bridge!.spawn({ role: 'engineer', brief: 'long task' })
    await tick()
    expect(codex.ctxs).toHaveLength(1)
    await m.stop(run.id)
    expect(await spawn).toMatchObject({ ok: false, text: 'Stopped: the run was stopped' })
    expect(codex.stops).toBe(1)
    expect(claude.stops).toBe(1)
  })

  it('stops children on interrupt and on quit', async () => {
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5')
    const p = bridgedProject()
    const { m } = setup(p, claude, codex)
    const run = await m.start({ project: p, prompt: 'go' })
    await tick()
    const spawn = claude.ctxs[0]!.bridge!.spawn({ role: 'engineer', brief: 'task' })
    await tick()
    const interrupted = vi.fn()
    claude.onInterrupt = interrupted
    const stopping = m.interrupt(run.id)
    expect(interrupted).toHaveBeenCalledOnce()
    await stopping
    expect(await spawn).toMatchObject({ ok: false, text: 'Stopped: the user interrupted the run' })
    const again = claude.ctxs[0]!.bridge!.spawn({ role: 'engineer', brief: 'task two' })
    await tick()
    await m.stopAll({ reason: 'quit' })
    expect(await again).toMatchObject({ ok: false, text: 'Stopped: OrgAI is closing' })
    expect(codex.stops).toBe(2)
  })

  it('counts a working child as work while the root is idle, and a cut run settles its agents', async () => {
    const claude = fake('claude', 'claude-sonnet-4-5', (ctx) => ctx.emit({ type: 'run.status', runId: ctx.run.id, status: 'idle' }))
    const codex = fake('codex', 'gpt-5')
    const p = bridgedProject()
    const { m } = setup(p, claude, codex)
    const run = await m.start({ project: p, prompt: 'go' })
    await tick()
    expect(m.summary(run.id)!.status).toBe('idle')
    expect(m.workingRunCount()).toBe(0)
    expect(m.busyRunCount()).toBe(0)
    const spawn = claude.ctxs[0]!.bridge!.spawn({ role: 'engineer', brief: 'task' })
    await tick()
    expect(m.workingRunCount()).toBe(1)
    expect(m.busyRunCount()).toBe(1)
    await m.stop(run.id)
    await spawn
    await tick()
    expect(m.workingRunCount()).toBe(0)
    const record = m.get(run.id)!
    expect(Object.values(record.agents).every((a) => a.state === 'done' || a.state === 'error')).toBe(true)
  })

  it('a child’s card goes through the parent with the remapped agent id', async () => {
    const claude = fake('claude', 'claude-sonnet-4-5')
    const codex = fake('codex', 'gpt-5', (ctx) => {
      void ctx.requestPermission({ agentId: ROOT_AGENT_ID, toolName: 'Bash', input: { command: 'npm test' }, title: 'Run npm test' } as never)
    })
    const p = bridgedProject()
    const { m } = setup(p, claude, codex)
    const run = await m.start({ project: p, prompt: 'go' })
    await tick()
    const spawn = claude.ctxs[0]!.bridge!.spawn({ role: 'engineer', brief: 'task' })
    await tick(5)
    const cards = m.pendingCards(run.id)
    expect(cards.permissions).toHaveLength(1)
    const childId = Object.values(m.get(run.id)!.agents).find((a) => a.id !== ROOT_AGENT_ID)!.id
    expect(cards.permissions[0]!.agentId).toBe(childId)
    await m.stop(run.id)
    await spawn
  })
})
