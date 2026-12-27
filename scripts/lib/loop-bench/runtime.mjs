import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const repository = fileURLToPath(new URL('../../../', import.meta.url))
const load = require('jiti').createJiti(import.meta.url, { fsCache: false, alias: { '@shared': join(repository, 'src/shared') } })
const source = path => load(join(repository, 'src', path))

const { SessionLoop } = source('main/runtime/sessionLoop.ts')
const { StaffingBook } = source('main/runtime/staffingBook.ts')
const { recordStaffing } = source('main/runtime/staffing.ts')
const { ContinuationDriver } = source('main/runtime/continuation.ts')
const { harnessToolsFor } = source('main/runtime/harnessTools.ts')
const { isLiveAgent } = source('main/runtime/activity.ts')
const { emptyAgentUsage } = source('main/runtime/runUsage.ts')
const { ROOT_AGENT_ID } = source('main/runtime/types.ts')
const { readySteps, stepViews } = source('shared/planGraph.ts')
const { effortOptionsFor, newProject } = source('shared/defaults.ts')

const connection = { connection: 'benchmark-fixture', adapter: 'codex', tierModels: { fast: 'fixture/lookup', everyday: 'fixture/general', deep: 'fixture/expert' } }

function role(slug, reportsTo, overrides = {}) {
  return {
    id: `role-${slug}`, slug, name: slug, description: '', prompt: '', responsibilities: [], tools: ['Read'],
    model: connection.tierModels.deep, tier: 'deep', effort: 'high', staffing: { mode: 'auto' },
    reportsTo, canSpawn: false, spawnable: [], position: { x: 0, y: 0 }, color: '#444444', ...overrides
  }
}

/** Only the adapter transport, model work and external decisions are fixtures. */
export function makeRuntime(kind, fixture, dir, capacity) {
  const lead = role('lead', null, { canSpawn: true })
  const collector = role('collector', lead.id)
  const analyst = role('analyst', lead.id)
  const specialist = role('specialist', lead.id, { tools: ['Read', 'Write'] })
  const roles = [lead, collector, analyst, specialist]
  lead.spawnable = roles.slice(1).map(item => item.id)
  const project = { ...newProject({ name: fixture.name, path: dir, brief: fixture.goal, kind }), roles, maxConcurrentSubagents: capacity }
  const savedRoster = structuredClone(roles)
  const run = { id: 'bench-run', projectId: project.id, kind: 'work', planning: 'quick', prompt: fixture.goal, status: 'running', totalCostUsd: 0, startedAt: 0 }
  const record = { summary: run, agents: {}, transcript: [], logs: [] }
  const messages = []
  const nudges = []
  const launches = []
  const failures = []
  const guides = []
  const unexpectedDecisions = []
  let cards = 0
  let now = 0
  let peak = 0
  let publications = 0
  let snapshot
  const liveReports = () => Object.values(record.agents).filter(isLiveAgent).length
  const emit = (type, body) => messages.push({ type, body: typeof body === 'string' ? body : JSON.stringify(body) })
  const unexpected = name => async () => { unexpectedDecisions.push(name); throw new Error(`Unexpected ${name}`) }
  const ctx = {
    run, project, roles, connection, prompt: fixture.goal, autoContinue: true, pendingInteractions: () => cards,
    requestQuestion: unexpected('question'), requestProposal: unexpected('proposal'), requestPermission: unexpected('permission'),
    liveReports, getPlan: () => record.plan, getStaffing: () => record.staffing,
    updatePlan: async plan => { record.plan = plan; loop.changed() },
    updateStaffing: async staffing => { record.staffing = staffing; loop.changed() }
  }
  const loop = new SessionLoop({ ctx, record, route: () => connection,
    models: () => Object.entries(connection.tierModels).map(([tier, id], i) => ({
      tier, id, inputPerMillion: i + 1, outputPerMillion: (i + 1) * 3
    })),
    publish(next) { snapshot = next; publications++ }, available: () => true, redact: text => text })
  ctx.sessionLoop = loop
  const tools = new Map(harnessToolsFor(ctx).map(tool => [tool.name, tool]))
  const book = new StaffingBook({ project, rootTier: 'deep', plan: ctx.getPlan, tierModels: () => connection.tierModels, adapterEfforts: effortOptionsFor(connection.adapter) })
  const driver = new ContinuationDriver({
    kind: 'work', projectKind: kind, autoContinue: true, maxAutoContinues: 12, sessionLoop: loop,
    getPlan: ctx.getPlan, updatePlan: ctx.updatePlan, liveReports,
    slots: () => ({ limit: capacity, free: capacity - liveReports() }), ownRoles: () => ['lead'],
    pendingInteractions: ctx.pendingInteractions, rateLimited: () => false, stopping: () => false, orchestratorBusy: () => false,
    nudge(text, _activity, summary) { nudges.push({ text, summary, tick: now, live: liveReports() }); emit('nudge', text) },
    log() {}, tellUser(text) { emit('notice', text) }
  })

  async function start(profile, id, step, request = {}) {
    assert.ok(liveReports() < capacity, 'a start needs room under the concurrency cap')
    const pick = book.decide({ key: id, role: profile, specialistStep: step ?? null, specialistModel: request.exactModel, onCall: { tier: request.tier, effort: request.effort } })
    assert.equal(pick.stepId, step, 'staffing binds to the intended step amid other steps for the same role')
    if (request.current) assert.ok(request.current(), 'assignment remains current at the adapter boundary')
    const model = pick.resolved.model ?? profile.model
    assert.equal(request.modelRefusal?.(model), undefined, 'actual model is eligible')
    const agent = { id, handle: id, name: request.name ?? profile.name, parentId: ROOT_AGENT_ID, roleId: profile.id, roleSlug: profile.slug,
      spawnToolUseId: null, model, state: 'thinking', activity: 'Working', inputTokens: 0, outputTokens: 0, costUsd: 0, startedAt: now }
    record.agents[id] = agent
    peak = Math.max(peak, liveReports())
    const row = book.started(id, id, now)
    assert.ok(row, 'staffing records the launched report')
    await recordStaffing(ctx, row)
    request.started?.(id)
    loop.changed(id)
    return row
  }

  loop.connect(async launch => {
    try {
      const ticket = loop.reserve({ roleId: launch.roleId, parentId: ROOT_AGENT_ID, brief: launch.marker })
      assert.ok(ticket, 'automatic dispatch receives a reservation')
      const row = await start(specialist, ticket.handle, ticket.stepId, ticket)
      launches.push({ agentId: ticket.handle, brief: ticket.brief, tick: now, step: row.stepId, tier: row.tier, model: row.model, effort: row.effort })
      emit('worker', ticket.brief)
    } catch (error) { failures.push(error); throw error }
  }, async (id, text, current) => {
    assert.equal(current(), true, 'live guidance rechecks its target at delivery')
    guides.push({ id, text })
    emit('worker', text)
  })

  const flush = async () => {
    await setImmediate()
    if (failures.length) throw failures[0]
  }
  const call = async (name, args, { probe = false } = {}) => {
    const tool = tools.get(name)
    assert.ok(tool, `missing harness tool ${name}`)
    emit(probe ? 'probe-call' : 'call', { name, args })
    const result = await tool.call(args, { agentId: ROOT_AGENT_ID, roleId: lead.id })
    emit(probe ? 'probe-reply' : 'reply', result)
    await flush()
    return result
  }
  return {
    loop, driver, record, call, flush, messages, nudges, launches, guides, emit,
    liveReports, peak: () => peak, snapshot: () => snapshot, publications: () => publications,
    version: item => `${item.id}.${item.revision}`,
    setClock(tick) { assert.ok(tick >= now); now = tick },
    setCards(count) { cards = count; loop.changed() },
    ready: () => readySteps(record.plan).map(s => s.id),
    waiting: id => stepViews(record.plan)[record.plan.steps.findIndex(step => step.id === id)]?.waitingOn,
    async startPrimary(index) {
      const step = `p${index}`
      assert.ok(readySteps(record.plan).some(item => item.id === step), `report ${step} is ready in the shared graph`)
      const profile = index === 1 ? collector : analyst
      return start(profile, `report-${index}`, step)
    },
    finish(id, result, costUsd) {
      const agent = record.agents[id]
      assert.ok(agent && isLiveAgent(agent), `${id} is live before its handback`)
      emit('handback', result)
      record.agents[id] = { ...agent, state: 'done', result, endedAt: now,
        ...(costUsd ? { usage: { ...emptyAgentUsage(), costUsd, costSource: 'computed' } } : {}) }
      book.ended(id)
      loop.changed(id)
    },
    async plan() {
      emit('brief', fixture.goal)
      await call('set_plan', { goal: fixture.goal, steps: fixture.sources.map((title, i) => ({ title, staff: { role: i === 0 ? collector.slug : analyst.slug, tier: 'fast', effort: 'low' } })) })
      assert.deepEqual(readySteps(record.plan).map(item => item.id), ['p1', 'p2'])
    },
    compact() {
      assert.equal(driver.compacted({ agentId: ROOT_AGENT_ID, name: 'Lead' }), false, 'one compaction does not stop the controller')
      const context = loop.context()
      assert.ok(context, 'active session exposes a compact status after a context reset')
      emit('compaction', `[OrgAI harness] Session specialist status (data): ${context}`)
      return context
    },
    dispose() {
      driver.dispose()
      loop.dispose()
      assert.deepEqual(roles, savedRoster, 'session specialists do not edit the project roster')
      assert.deepEqual(unexpectedDecisions, [], 'no unexpected question, proposal, or permission requests')
      assert.equal(loop.context(), '', 'ended session does not expose or replay active methods')
    }
  }
}
