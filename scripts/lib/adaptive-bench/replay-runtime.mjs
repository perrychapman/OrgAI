import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'

export const anchor = Date.UTC(2040, 0, 1, 12)
export const minute = 60_000
export const models = { fast: 'fixture/lookup', everyday: 'fixture/general', deep: 'fixture/expert' }
export const alternateModel = 'fixture/alternate'
const route = { connection: 'fixture', adapter: 'codex', tierModels: models }

export async function loadRuntime(root) {
  const entry = join(root, 'package.json')
  const { createJiti } = createRequire(entry)('jiti')
  const jiti = createJiti(entry, { fsCache: false, alias: { '@shared': join(root, 'src/shared') } })
  const source = path => jiti.import(join(root, 'src', path))
  return Object.assign({}, ...await Promise.all([
    source('main/runtime/sessionLoop.ts'), source('main/runtime/staffingBook.ts'),
    source('main/runtime/staffing.ts'), source('main/runtime/types.ts'), source('shared/defaults.ts'),
    source('main/runtime/projectMemory.ts'), source('shared/learningRouter.ts'), source('main/runtime/continuation.ts')
  ]))
}

// Stage policy inputs directly on the synthetic plan. The production loop and staffing book
// own dispatch, evidence checks, staffing, identity, reservations and review transitions.
export function replay(runtime, kind, goal, steps) {
  const { SessionLoop, StaffingBook, recordStaffing, newProject, effortOptionsFor, ROOT_AGENT_ID } = runtime
  const role = (slug, reportsTo) => ({
    id: slug, slug, name: slug, reportsTo, tools: ['Read'], model: models.deep, tier: 'deep', effort: 'high',
    staffing: { mode: 'auto' }, position: { x: 0, y: 0 }, color: '#444', canSpawn: !reportsTo,
    spawnable: reportsTo ? [] : ['worker'], description: '', responsibilities: [], prompt: ''
  })
  const roles = [role('lead', null), role('worker', 'lead')]
  const project = { ...newProject({ name: 'Adaptive dispatch replay', path: '', kind }), roles,
    maxConcurrentSubagents: 1, staffing: 'auto', staffingGoal: 'balanced' }
  const run = { id: 'replay', projectId: project.id, kind: 'work', connection: route.connection, planning: 'quick' }
  const plan = { goal, steps: structuredClone(steps), status: 'active', updatedAt: anchor, autoContinues: 0 }
  const record = { summary: run, plan, agents: {}, transcript: [], logs: [] }
  const gate = { available: true, cards: 0, currentEvidence: true }
  const launches = []
  const offers = []
  const checks = []
  const accepted = []
  let snapshot
  const check = (key, actual, expected) => {
    const passed = isDeepStrictEqual(actual, expected)
    checks.push({ key, passed, actual: actual ?? null, expected })
  }
  const ctx = {
    run, project, roles, connection: route, prompt: goal, autoContinue: true, staffingGoal: 'balanced',
    getPlan: () => plan, getStaffing: () => record.staffing, updateStaffing: async next => { record.staffing = next },
    updatePlan: async next => { Object.assign(plan, next); loop.changed() },
    pendingInteractions: () => gate.cards,
    projectMap: {
      check: async refs => gate.currentEvidence && refs.every(ref => ref === 'm1'),
      signatures: refs => refs.map(() => `${'a'.repeat(32)}:${'b'.repeat(32)}`), modes: () => ['find']
    }
  }
  const loop = new SessionLoop({
    ctx, record, history: () => gate.history, route: () => route, models: () => [
      ...Object.entries(models).map(([tier, id]) => ({ tier, id })), { id: alternateModel, tier: 'everyday' }
    ],
    available: () => gate.available, publish: next => { snapshot = next }, redact: text => text
  })
  const book = new StaffingBook({ project, rootTier: 'deep', plan: ctx.getPlan,
    tierModels: () => models, adapterEfforts: effortOptionsFor(route.adapter) })
  let dispatchError
  loop.connect(async launch => {
    offers.push(launch.name)
    try {
      const ticket = loop.reserve({ roleId: launch.roleId, parentId: ROOT_AGENT_ID, brief: launch.marker })
      assert.ok(ticket?.current(), 'adapter dispatch needs a current reservation')
      assert.ok(!ticket.verifyEvidence || await ticket.verifyEvidence(), 'adapter dispatch needs current evidence')
      assert.equal(Object.values(record.agents).filter(agent => agent.state === 'thinking').length, 0, 'dispatch exceeds one slot')
      const id = launch.handle
      assert.ok(!record.agents[id], 'duplicate launch')
      const pick = book.decide({ key: id, role: roles[1], specialistStep: ticket.stepId,
        specialistModel: ticket.exactModel, onCall: { tier: ticket.tier, effort: ticket.effort } })
      assert.equal(pick.stepId, ticket.stepId, 'staffing bound to a different step')
      assert.equal(ticket.modelRefusal(pick.resolved.model), undefined, 'staffing resolved an ineligible model')
      const agent = { id, handle: id, name: launch.name, parentId: ROOT_AGENT_ID, roleId: launch.roleId,
        state: 'thinking', activity: 'Working', model: pick.resolved.model, startedAt: Date.now() }
      record.agents[id] = agent
      const assignment = book.started(id, id, Date.now())
      assert.ok(assignment, 'missing staffing receipt')
      await recordStaffing(ctx, assignment)
      ticket.started(id)
      const { tier, model, effort } = assignment
      launches.push({ step: ticket.stepId, minute: (Date.now() - anchor) / minute, tier, model, effort })
    } catch (error) {
      dispatchError = error
      throw error
    }
  })
  const flush = async () => {
    await setImmediate()
    if (dispatchError) throw dispatchError
  }
  const item = id => snapshot?.specialists.find(entry => entry.stepId === id)
  const step = id => plan.steps.find(entry => entry.id === id)
  const command = (id, action, extra) => {
    const entry = item(id)
    return loop.checkedCommand({ action, id: `${entry.id}.${entry.revision}`, ...extra })
  }
  const criterion = 'Match the selection with the fixture evidence.'
  // Only the duration case has learned outcomes. Its clock and observations
  // are the same on each checkout. The ramp represents historic wall time.
  function learn(id, mode) {
    const history = gate.history = { entries:[], policy:{mode,autonomy:'guided',shareStats:false},shared:0,lessons:[] }
    const objective = step(id).title
    const memory = runtime.chooseProcedure({ctx,role:roles[1],route,history,objective,check:criterion,
      complexity:'standard',anchors:[],modes:[],revised:false}).record
    for (const minutes of [8,10,12]) history.entries.push({roleId:'worker',connection:route.connection,
      model:models.everyday,tier:'everyday',effort:'medium',outcome:'passed',agents:1,interventions:0,retries:0,
      runId:'older-'+minutes,at:anchor-minutes*minute,memory:{...memory,result:'accepted'},goal:'balanced',
      task:runtime.classifyTask(objective),duration:minutes*minute})
  }
  const prepare = async (id, args = {}) => {
    const result = await loop.checkedCommand({ action: 'prepare', role: 'worker', step: id, name: id,
      objective: step(id).title, method: 'Read the supplied fixture and record the selection.',
      check: criterion, ...args })
    assert.doesNotMatch(result, /^REFUSED/)
    await flush()
  }
  const completeWorker = id => {
    const agent = record.agents[item(id).agentId]
    assert.equal(agent.state, 'thinking')
    const result = `${kind} fixture result for ${id}`
    Object.assign(agent, { state: 'done', result, endedAt: Date.now() })
    book.ended(agent.id)
    loop.changed(agent.id)
  }
  const accept = async id => {
    const result = await command(id, 'accept', { evidence: `Fixture receipt matches ${id}.` })
    check(`review.${id}.accepted`, item(id).phase, 'accepted')
    if (result.startsWith('Lead accepted ') && item(id).phase === 'accepted') accepted.push(id)
    await flush()
  }
  const complete = async id => {
    completeWorker(id)
    await flush()
    await accept(id)
    step(id).status = 'done'
    loop.changed()
    await flush()
  }
  const active = () => snapshot?.specialists.find(entry => entry.phase === 'running')?.stepId
  const drain = async () => {
    for (let id = active(); id; id = active()) await complete(id)
  }
  return { loop, plan, step, item, gate, offers, launches, accepted, checks, check, flush,
    command, prepare, complete, completeWorker, accept, active, drain, learn }
}
