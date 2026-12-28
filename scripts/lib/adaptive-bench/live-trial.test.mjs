import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gradeDeliverable, fieldChecks, liveCase, readDeliverable } from './live-cases.mjs'
import { createLiveAdaptiveTrial, validateAdaptiveOptions } from './live-trial.mjs'

const check = (condition, code) => assert.ok(condition, code)
const record = (specialists = [], agents = {}, transcript = [], assignments = []) => ({
  sessionLoop: { specialists }, agents, transcript, staffing: { assignments }, plan: { status: 'done' }
})
const accepted = id => ({ id: 'specialist-' + id, agentId: id, workers: [id], phase: 'accepted', attempts: 1 })
const reply = value => ({ agentId: 'root', block: { kind: 'text', text: 'Handoff\n```json\n' + JSON.stringify(value) + '\n```' } })
const handback = result => ({ state: 'done', result: JSON.stringify(result), endedAt: Date.now() })
const setup = (variant = 'change', leadEffort = 'medium', kind = 'code') => {
  const telemetry = { estimatedCostUsd: 0.01 }
  const trial = createLiveAdaptiveTrial({ kind, provider: 'codex', model: 'gpt-6-luna', adaptive: variant, leadEffort }, telemetry, check)
  trial.markStarted()
  return { trial, telemetry }
}
const worker = (trial, id, model = 'gpt-6-luna', effort = 'low') => trial.bindContext({
  bridgedChild: { agentId: id }, roles: [{ model, effort }]
})

test('both outcome pairs reuse the same first user prompt and grade different authoritative inputs', () => {
  for (const kind of ['code', 'engagement']) {
    const stable = liveCase(kind, 'stable')
    const changed = liveCase(kind, 'change')
    assert.equal(stable.prompt, changed.prompt)
    assert.notEqual(stable.update, changed.update)
    assert.equal(stable.first, 'selected')
    assert.equal(changed.first, 'balances')
    assert.deepEqual(gradeDeliverable(stable.gold, changed.gold), {
      health: 'verified', policy: 'incorrect', selected: 'incorrect', balances: 'incorrect'
    })
  }
  assert.deepEqual(liveCase('code', 'change').gold.balances, { A: 2, B: 3, denied: 2 })
  assert.deepEqual(liveCase('engagement', 'stable').gold.balances, { A: 2, B: 1, denied: 2 })
})

test('bounded diagnostics distinguish rejected values without making the criterion looser',()=>{
  const f=liveCase('code','change')
  const x={policy:{name:'Private name Indigo',minimum:'12'},balances:f.draft.balances}
  const info=fieldChecks(x,f.gold,f.draft)
  assert.deepEqual(info.policy,{name:'extra-text',minimum:'number-as-string'})
  assert.equal(info.balances.A,'previous')
  assert.doesNotMatch(JSON.stringify(info),/Indigo|Private name|12/)
  assert.equal(gradeDeliverable(x,f.gold).policy,'incorrect')
})

test('structured verification permits prose and key ordering without credit for old or missing values', () => {
  const fixture = liveCase('code', 'change')
  const result = { balances: { denied: 2, B: 3, A: 2 }, health: 3, selected: ['K1', 'K2'], note: 'brace } and quote "' }
  const parsed = readDeliverable('Example {draft}\n```json\n' + JSON.stringify(result) + '\n```')
  // A quoted brace must not close the outer object.
  assert.ok(parsed)
  assert.deepEqual(gradeDeliverable(parsed, fixture.gold), {
    health: 'verified', policy: 'missing', selected: 'incorrect', balances: 'verified'
  })
  assert.equal(readDeliverable('A provider message without the deliverable'), undefined)
  assert.equal(readDeliverable('x'.repeat(24_001)), undefined)
})

test('changed scenario counts superseded and incomplete reports and requires independent post-update checks', () => {
  const { trial, telemetry } = setup()
  const gold = liveCase('code', 'change').gold
  const draft = liveCase('code', 'stable').gold
  worker(trial, 'private-preupdate-id')
  const initial = record([], {}, [reply(draft)])
  trial.beginUpdate(initial)
  trial.markUpdateSent()
  worker(trial, 'private-balances-id', 'gpt-6.2-astra', 'high')
  worker(trial, 'private-selection-id', 'gpt-6.2-sol', 'medium')
  worker(trial, 'private-incomplete-id')
  const specialists = ['private-preupdate-id', 'private-balances-id', 'private-selection-id'].map(accepted)
  const agents = {
    'private-preupdate-id': handback({ selected: draft.selected }),
    'private-balances-id': handback({ balances: gold.balances }),
    'private-selection-id': handback({ selected: gold.selected })
  }
  trial.snapshot(record(specialists, agents, [...initial.transcript, reply(gold)]))
  assert.equal(telemetry.verifiedCompletion, true)
  assert.equal(telemetry.independentChecks, true)
  assert.equal(telemetry.acceptedSuperseded, 1)
  assert.equal(telemetry.unverifiedAttempts, 2)
  assert.equal(telemetry.workerStarts, 4)
  assert.equal(telemetry.rank.firstVerifiedAssignmentStartedAfterUpdate, 'balances')
  assert.equal(telemetry.costPerVerifiedOutcomeUsd, 0.01)
  assert.deepEqual(telemetry.handoff.evidence, {
    selected: { comparableAccepted: 1, correctAccepted: 1, final: 'agrees' },
    balances: { comparableAccepted: 1, correctAccepted: 1, final: 'agrees' }
  })
  assert.doesNotMatch(JSON.stringify(telemetry), /private-|K2|Amber|Indigo/)
  trial.snapshot(record(specialists, agents, initial.transcript))
  assert.equal(telemetry.verifiedCompletion, false)
  assert.equal(telemetry.costPerVerifiedOutcomeUsd, null)
})

test('stable scenario credits carry-forward and still requires a post-update lead result', () => {
  const { trial, telemetry } = setup('stable')
  const gold = liveCase('code', 'stable').gold
  worker(trial, 'one')
  worker(trial, 'two')
  const specialists = ['one', 'two'].map(accepted)
  const agents = { one: handback({ selected: gold.selected }), two: handback({ balances: gold.balances }) }
  const initial = record(specialists, agents, [reply(gold)])
  trial.beginUpdate(initial)
  trial.markUpdateSent()
  trial.snapshot(initial)
  assert.equal(telemetry.independentChecks, true)
  assert.equal(telemetry.verifiedCompletion, false)
  trial.snapshot(record(specialists, agents, [...initial.transcript, reply(gold)]))
  assert.equal(telemetry.verifiedCompletion, true)
})

test('one report cannot serve as both independent reviewers', () => {
  const { trial, telemetry } = setup()
  const gold = liveCase('code', 'change').gold
  trial.beginUpdate(record())
  trial.markUpdateSent()
  worker(trial, 'one')
  trial.snapshot(record([accepted('one')], { one: handback(gold) }, [reply(gold)]))
  assert.equal(telemetry.verifiedCompletion, false)
  assert.equal(telemetry.independentChecks, false)
  assert.equal(telemetry.handoff.distinctReviewers, false)
  assert.equal(telemetry.handoff.evidence.selected.correctAccepted, 1)
  assert.equal(telemetry.handoff.evidence.balances.correctAccepted, 1)
  assert.equal(telemetry.rank.matched, null)
})

test('diagnostics time launch, useful work and settlement and flag a final answer that omits accepted evidence', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  for (const kind of ['code', 'engagement']) {
    const { trial, telemetry } = setup('change', 'medium', kind)
    const { gold } = liveCase(kind, 'change')
    t.mock.timers.tick(5)
    trial.beginUpdate(record())
    trial.markUpdateSent()
    t.mock.timers.tick(4)
    worker(trial, 'review-balances')
    t.mock.timers.tick(4)
    trial.claude({ bridgedChild: { agentId: 'review-balances' } }, { model: 'gpt-6-luna', effort: 'low' })
    t.mock.timers.tick(2)
    const interim = { ...reply({ health: gold.health }), at: Date.now() }
    t.mock.timers.tick(5)
    const balances = handback({ balances: gold.balances })
    worker(trial, 'review-selection')
    t.mock.timers.tick(10)
    const selection = handback({ selected: gold.selected })
    t.mock.timers.tick(10)
    const final = { ...reply({ balances: gold.balances, health: gold.health, policy: gold.policy }), at: Date.now() }
    t.mock.timers.tick(9)
    trial.snapshot(record(['review-balances','review-selection'].map(accepted),
      { 'review-balances': balances, 'review-selection': selection }, [interim, final]), Date.now(), true)
    assert.deepEqual(telemetry.handoff.timing, {
      firstWorkerLaunchMs: 9, firstWorkerRequestMs: 13, firstCorrectResultMs: 15, firstCorrectWorkerResultMs: 20,
      firstCorrectWorkerToFinalMs: 20, firstCorrectResultToSettlementMs: 34
    })
    assert.deepEqual(telemetry.handoff.evidence.selected, { comparableAccepted: 1, correctAccepted: 1, final: 'missing' })
    assert.equal(telemetry.handoff.evidence.balances.final, 'agrees')
    assert.equal(telemetry.handoff.distinctReviewers, true)
    assert.equal(telemetry.handoff.verifiedCompletion, false)
  }
})

test('agreement and oracle accuracy distinguish an overwritten review and conflicting accepted reviews', () => {
  const { trial, telemetry } = setup('change')
  const { gold, draft } = liveCase('code', 'change')
  trial.beginUpdate(record())
  trial.markUpdateSent()
  const ids = ['selection', 'ledger', 'incorrect-selection']
  for (const id of ids) worker(trial, id)
  const agents = {
    selection: handback({ selected: gold.selected }),
    ledger: handback({ balances: gold.balances }),
    'incorrect-selection': handback({ selected: draft.selected })
  }
  trial.snapshot(record(ids.slice(0, 2).map(accepted), agents, [reply(draft)]))
  assert.equal(telemetry.handoff.evidence.selected.final, 'disagrees')
  assert.equal(telemetry.handoff.evidence.balances.final, 'disagrees')
  trial.snapshot(record(ids.map(accepted), agents, [reply(gold)]))
  assert.deepEqual(telemetry.handoff.evidence.selected, { comparableAccepted: 2, correctAccepted: 1, final: 'conflict' })
  assert.equal(telemetry.handoff.verifiedCompletion, true)
  assert.equal(telemetry.handoff.alignedCompletion, false)
})

test('specialist calls separate waiting and rechecks from refused and successful commands without retaining text', () => {
  const { trial, telemetry } = setup()
  const emit = (block, agentId = 'root') => trial.observeTool({ type: 'transcript', entry: { agentId, at: Date.now(), block } })
  const tool = (id, action, content) => {
    emit({ kind: 'tool_use', id, name: 'mcp__orgai__specialist', input: { action, method: 'private method' } })
    if (content) emit({ kind: 'tool_result', toolUseId: id, content })
  }
  tool('private-active-id', 'accept', 'REFUSED: This specialist is active. Send a message or wait for its report.')
  tool('private-stale-id', 'retry', 'REFUSED: Use the current version from status, for example s1.1.')
  tool('private-obsolete-id', 'accept', 'REFUSED: Unknown or superseded specialist. Check status.')
  tool('private-wait-id', 'accept', 'WAITING: private result')
  tool('private-recheck-id', 'accept', 'RECHECK: private result')
  tool('private-refuse-id', 'retry', 'REFUSED: invalid specialist fields.')
  tool('private-ack-id', 'prepare', 'Prepared s2.1 for analysis.')
  tool('private-accept-id', 'accept', 'Lead accepted s2.1.')
  tool('private-pending-id', 'private invented-action')
  emit({ kind: 'tool_result', toolUseId: 'private-wait-id', content: 'Lead accepted s1.1.' })
  emit({ kind: 'tool_result', toolUseId: 'private-pending-id', content: 'Lead accepted s1.1.' }, 'reviewer')
  emit({ kind: 'tool_use', id: 'private-unrelated', name: 'mcp__orgai__update_plan', input: {} })
  trial.snapshot(record())
  assert.equal(telemetry.handoff.calls.attempted, 9)
  assert.equal(telemetry.handoff.calls.byAction.accept, 5)
  assert.equal(telemetry.handoff.calls.byAction.unknown, 1)
  assert.deepEqual(telemetry.handoff.calls.byOutcome, {
    accepted: 1, recorded: 1, waiting: 1, recheck: 1, 'refused-active': 1, 'refused-stale': 2, 'refused-other': 1, 'no-result': 1
  })
  assert.deepEqual(telemetry.handoff.calls.refusedByAction,{
    'accept/refused-active':1,'retry/refused-stale':1,'accept/refused-stale':1,'retry/definition':1
  })
  assert.equal(telemetry.handoff.calls.afterFirstCorrectWorker, 0)
  assert.doesNotMatch(JSON.stringify(telemetry.handoff), /private|s[12]\.1/)
})

test('worker-grade diagnostics use attributed full text across truncation without credit for a different speaker', () => {
  const { trial, telemetry } = setup()
  const gold = liveCase('code', 'change').gold
  trial.beginUpdate(record())
  trial.observe({ type: 'transcript', entry: { agentId: 'root', block: { kind: 'user', text: trial.update } } })
  worker(trial, 'review-balances')
  worker(trial, 'review-selection')
  worker(trial, 'no-structured-answer')
  trial.markUpdateSent()
  const item = (agentId, kind, text, source) => ({ agentId, block: { kind, text }, source })
  const workers = ['review-balances', 'review-selection', 'no-structured-answer']
  const agents = Object.fromEntries(workers.map(id => [id, { state: 'done', result: 'No complete object', endedAt: Date.now() }]))
  const transcript = [
    item('review-balances', 'user', '{"policy":{"name":"Indigo","minimum":12}}'),
    item('review-balances', 'text', 'Check work. '.repeat(100) + '\n```json\n{"balances":'),
    item('review-balances', 'text', '{"denied":2,"B":3,"A":2}}\n```'),
    item('review-selection', 'text', JSON.stringify(gold.selected)),
    item('no-structured-answer', 'text', JSON.stringify(gold), 'harness'),
    item('no-structured-answer', 'text', 'Could not verify from the supplied evidence. Should not leak.'),
    reply(gold)
  ]
  trial.snapshot(record(workers.map(accepted), agents, transcript))
  assert.equal(telemetry.verifiedCompletion, true)
  assert.deepEqual(telemetry.grades.map(g => [g.answerSource, g.answerFormat]), [
    ['transcript', 'named-json'], ['transcript', 'section-json'], ['transcript', 'unstructured']
  ])
  assert.equal(telemetry.grades[0].checks.policy, 'missing')
  assert.equal(telemetry.grades[2].checks.selected, 'missing')
  assert.doesNotMatch(JSON.stringify(telemetry), /Should not leak|Could not verify|Indigo|K2/)
})

test('an earlier worker result does not fill a later unanswered correction', () => {
  const { trial, telemetry } = setup()
  const gold = liveCase('code', 'change').gold
  trial.beginUpdate(record())
  trial.markUpdateSent()
  worker(trial, 'worker')
  const agent = handback(gold)
  const assistantText = { agentId: 'worker', block: { kind: 'text', text: agent.result } }
  const originalInput = { agentId: 'worker', block: { kind: 'user', text: 'First instructions' } }
  const laterInput = { agentId: 'worker', block: { kind: 'user', text: 'Later guidance' } }
  trial.snapshot(record([accepted('worker')], { worker: agent }, [originalInput, assistantText, laterInput, reply(gold)]))
  assert.equal(telemetry.grades[0].answerSource, 'none')
  assert.equal(telemetry.grades[0].checks.balances, 'missing')
  assert.equal(telemetry.independentChecks, false)
})

test('codex envelope admits the explicit lead effort and guards worker policy and turns', () => {
  for (const effort of ['low', 'medium', 'high']) {
    const { trial } = setup('change', effort)
    assert.equal(trial.codexThread({ model: 'gpt-6-luna' }), undefined)
    trial.codexThreadStarted(undefined, { model: 'gpt-6-luna' }, { thread: { id: 'lead' }, model: 'gpt-6-luna' })
    trial.codexTurn({ threadId: 'lead', effort }, 'turn/start')
    assert.throws(() => trial.codexTurn({ threadId: 'lead', approvalPolicy: 'on-request' }, 'turn/start'), /turn-policy/)
    assert.equal(trial.codexCanUseTool({ threadId: 'lead' }), true)
    worker(trial, 'child', 'gpt-6.2-sol', 'medium')
    const child = trial.codexThread({ model: 'gpt-6.2-sol' })
    assert.equal(child.id, 'child')
    trial.codexThreadStarted(child, { model: 'gpt-6.2-sol' }, { thread: { id: 'child-thread' } })
    assert.equal(trial.codexCanUseTool({ threadId: 'child-thread' }), false)
    trial.codexTurn({ threadId: 'child-thread', effort: 'medium' }, 'turn/start')
    trial.codexTurn({ threadId: 'child-thread' }, 'turn/steer')
    assert.throws(() => trial.codexTurn({ threadId: 'child-thread' }, 'turn/start'), /worker-turn-limit/)
    assert.throws(() => trial.codexThread({ model: 'gpt-6.2-sol' }), /thread-limit-or-route/)
  }
})

test('native Codex thread needs the current reservation and binds only the started attempt', () => {
  const { trial, telemetry } = setup()
  const lead = { model: 'gpt-6-luna' }
  const wire = { model: 'gpt-6.2-sol', effort: 'high' }
  trial.observe({type:'plan.updated',plan:{steps:[{id:'p2',staff:{tier:'everyday',role:'checker'}}]}})
  const reservation = { id: 's1', stepId:'p2', complexity:'complex', requested:{tier:'everyday',effort:'high'},
    revision: 2, attempts: 1, workers: ['old-attempt'], agentId: 'old-attempt',
    role: 'checker', phase: 'starting', waitingOn: [], ...wire }
  const loop = (...specialists) => trial.observe({ type: 'run.loop', loop: { specialists } })
  trial.codexThread(lead)
  trial.codexThreadStarted(undefined, lead, { thread: { id: 'lead' } })
  assert.throws(() => trial.codexThread(wire), /thread-limit-or-route/)
  loop({ ...reservation, waitingOn: ['p1'] })
  assert.throws(() => trial.codexThread(wire), /thread-limit-or-route/)
  loop(reservation)
  assert.throws(() => trial.codexThread(lead), /thread-limit-or-route/)
  const native = trial.codexThread(wire)
  assert.equal(native.id, undefined)
  assert.throws(() => trial.codexThread(wire), /thread-limit-or-route/)
  trial.codexThreadStarted(native, wire, { thread: { id: 'native' }, model: wire.model })
  assert.equal(trial.codexCanUseTool({ threadId: 'native' }), false)
  trial.codexTurn({ threadId: 'native', effort: 'high' }, 'turn/start')
  assert.equal(trial.ownsWorker('old-attempt'), false)
  const active = { ...reservation, phase: 'running', workers: ['old-attempt', 'native-id'], agentId: 'native-id', attempts: 2 }
  loop(active)
  assert.equal(trial.ownsWorker('native-id'), true)
  trial.snapshot(record([active], {}, [], [{ agentId: 'native-id', ...wire }]))
  assert.equal(telemetry.workerStarts, 1)
  assert.equal(telemetry.grades[0].wire, 'provider-confirmed')
  assert.equal(telemetry.grades[0].staffingMatches, true)
  assert.equal(telemetry.grades[0].route, 'native')
  assert.equal(telemetry.grades[0].initialLevel, 'complex')
  assert.equal(telemetry.grades[0].planPin,true)
  assert.equal(telemetry.grades[0].stepBound,true)
  assert.equal(telemetry.grades[0].tierRequested,'everyday')
  assert.equal(telemetry.grades[0].effortRequested,'high')
  assert.doesNotMatch(JSON.stringify(telemetry), /native-id|old-attempt/)
})

test('one wrong or mixed billed worker deployment invalidates the run even when every ID is priced', () => {
  for (const billed of [['gpt-6.2-astra'], ['gpt-6-luna', 'gpt-6.2-sol']]) {
    const { trial, telemetry } = setup()
    const gold = liveCase('code','change').gold
    trial.beginUpdate(record())
    trial.markUpdateSent()
    const ids = ['w-a','w-b']
    for (const id of ids) {
      worker(trial,id)
      trial.claude({ bridgedChild: { agentId:id } }, { model:'gpt-6-luna',effort:'low' })
    }
    const measured = record(ids.map(accepted), { 'w-a':handback({selected:gold.selected}), 'w-b':handback({balances:gold.balances}) },
      [reply(gold)],ids.map(agentId=>({agentId,model:'gpt-6-luna',effort:'low'})))
    trial.snapshot(measured)
    assert.equal(telemetry.verifiedCompletion,true)
    const usage = models => ({models:models.map(model=>({model,tokens:{output:1}}))})
    assert.equal(trial.checkWorkerUsage({id:'w-a',usage:usage(billed)}),false)
    measured.agents['w-a'].usage=usage(['gpt-6-luna'])
    trial.snapshot(measured)
    assert.equal(telemetry.grades[0].staffingMatches,false)
    assert.equal(telemetry.usageMismatches,1)
    assert.equal(telemetry.verifiedCompletion,false)
  }
})

test('the live option requires an explicit known variant and rejects mixing trials', () => {
  assert.equal(validateAdaptiveOptions(new Map(), check), undefined)
  assert.throws(()=>validateAdaptiveOptions(new Map([['--holdout',true]]),check), /holdout-requires-adaptive-trial/)
  const data={}
  const fresh=createLiveAdaptiveTrial({provider:'codex',model:'gpt-6-luna',kind:'engagement',adaptive:'change',holdout:true},data,check)
  assert.equal(data.holdout,true)
  assert.match(fresh.prompt,/museum exhibition/)
  assert.equal(validateAdaptiveOptions(new Map([['--adaptive-trial', 'stable'], ['--engagement', true]]), check), 'stable')
  assert.throws(() => validateAdaptiveOptions(new Map([['--adaptive-trial', 'foo']]), check), /invalid-adaptive-variant/)
  assert.throws(() => validateAdaptiveOptions(new Map([['--adaptive-trial', 'change'], ['--tier-trial', 'goal']]), check), /choose-one-live-test/)
})
