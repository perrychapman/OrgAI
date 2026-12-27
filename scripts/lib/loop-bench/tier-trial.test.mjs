import assert from 'node:assert/strict'
import test from 'node:test'
import { tierTrial } from './tier-trial.mjs'

const enforce = (ok, message) => { if (!ok) throw Error(message) }
const root = 'gpt-6-luna'
const deep = 'gpt-6.2-astra'
const open = (trial = 'auto', telemetry = {}) => tierTrial({ kind: 'code', provider: 'codex', model: root, trial }, telemetry, enforce)

test('refuses an unknown arm, a redirected lead or a stronger lead turn', () => {
  assert.throws(() => open('unknown'), /invalid-tier-trial/)
  const routed = open()
  assert.throws(() => routed.codexThread({ model: root }, { thread: { id: 'lead' }, model: deep }), /redirected/)
  routed.codexThread({ model: root }, { thread: { id: 'lead' }, model: root })
  assert.throws(() => routed.codexTurn({ threadId: 'lead', model: deep }), /unexpected-lead-model/)
  assert.throws(() => routed.codexTurn({ threadId: 'lead', model: root, effort: 'high' }), /unexpected-lead-effort/)
  assert.throws(() => routed.codexTurn({ threadId: 'lead' }), /unexpected-lead-effort/)
  routed.codexTurn({ threadId: 'lead', model: root, effort: 'low' })
  routed.codexTurn({ threadId: 'lead' })
  assert.throws(() => routed.codexTurn({ threadId: 'lead', effort: 'medium' }), /unexpected-lead-effort/)
  assert.throws(() => routed.claude({}, { model: deep }), /unexpected-lead-model/)
})

test('a bounded comparison records sent effort, denies extra turns and blocks live guidance', async () => {
  const log = {}
  const run = open('fast-high', log)
  const calls = []
  const sessionLoop = { command: args => { calls.push(args); return 'Queued' }, guide: () => { throw Error('should never reach the worker') } }
  run.bind({ sessionLoop })
  sessionLoop.command({ action: 'prepare', step: 'p1', method: 'answer included', tier: 'deep', effort: 'low' })
  assert.equal(calls[0].tier, 'fast')
  assert.equal(calls[0].effort, 'high')
  assert.notEqual(calls[0].method, 'answer included')
  assert.match(sessionLoop.command({ action: 'prepare', step: 'p1' }), /^REFUSED/)
  assert.match(await sessionLoop.guide({ handoff: 'answer included' }), /^REFUSED/)
  run.codexThread({ model: root }, { thread: { id: 'lead' }, model: root })
  run.codexThread({ model: root }, { thread: { id: 'worker' }, model: root })
  run.codexTurn({ threadId: 'worker', effort: 'high' })
  assert.deepEqual(log.wires, [{ model: root, effort: 'high', confirmedModel: root }])
  assert.throws(() => run.codexTurn({ threadId: 'worker', effort: 'high' }), /repeated-worker-turn/)
})

test('auto preserves the lead classification and does not supply the expected answer', () => {
  const run = open()
  assert.throws(() => run.codexTurn({ threadId: 'unknown' }), /unknown-thread/)
  const sent = []
  const bound = { command: args => { sent.push(args); return 'Queued' } }
  run.bind({ sessionLoop: bound })
  bound.command({ action: 'prepare', step: 'p3', complexity: 'complex' })
  assert.equal(sent[0].complexity, 'complex')
  assert.equal(sent[0].tier, undefined)
  assert.equal(sent[0].effort, undefined)
  assert.doesNotMatch(JSON.stringify(sent), /"accepted":9/)
})

test('the goal-only check leaves the live controller intact and grades the final answer independently', () => {
  const telemetry = {}
  const trial = open('goal', telemetry)
  const sessionLoop = { command: () => {}, guide: () => {} }
  const before = { ...sessionLoop }
  trial.bind({ sessionLoop })
  assert.deepEqual(sessionLoop, before)
  assert.doesNotMatch(trial.prompt, /set_plan|specialist|checker|tier|effort|delegat/i)
  const record = { summary: { status: 'idle' }, transcript: [{ agentId: 'root', block: { kind: 'text',
    text: '{"A":{"timeout":45},"B":{"accepted":4},"C":{"x":10,"y":4,"accepted":9,"rejected":3}}' } }] }
  assert.equal(trial.assess(record), true)
  assert.deepEqual(telemetry.answerChecks, [true, false, true])
  assert.equal(telemetry.attempts, 0)
  assert.equal(telemetry.planCompleted, false)
  assert.equal(trial.assess({ ...record, sessionLoop: { specialists: [{ phase: 'running', waitingOn: [] }] } }), false)
})
