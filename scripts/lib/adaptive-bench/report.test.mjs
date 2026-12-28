import test from 'node:test'
import assert from 'node:assert/strict'
import { specialistActions, specialistOutcomes } from './handoff.mjs'
import { scoreTrials } from './report.mjs'

const suite = {round:'round1',effort:'medium',holdout:true}
function good(name) {
  const [,,provider,kind,variant]=name.split('-')
  return { provider,kind,variant,leadEffort:'medium',holdout:true,contract:2,userUpdates:1,
    result:'adaptive-measured',grades:[{model:'fixture',observedModel:'fixture',staffingMatches:true,wire:'request-checked'},
      {model:'fixture',observedModel:'fixture',staffingMatches:true,wire:'request-checked'}],workerStarts:2,
    tokens:{input:12,cacheRead:10,cacheWrite:1,output:2},wallMs:750,estimatedCostUsd:0.007,
    answerChecks:{health:'verified',policy:'verified',selected:'verified',balances:'verified'},
    independentChecks:true,deliverableVerified:true,verifiedCompletion:true,rank:{comparable:true,matched:true}}
}

test('missing and stopped sessions stay in planned scores and out of both matched arms',()=>{
  const score=scoreTrials([suite],name=>{
    if(name === 'round1-new-claude-engagement-stable-medium.json')return
    if(name === 'round1-base-codex-code-change-medium.json')return {...good(name),result:'refused-or-failed'}
    return good(name)
  }).results
  const all=score.all
  assert.equal(all.planned,8)
  assert.equal(all.matched,6)
  for(const arm of [all.base,all.new]) {
    assert.equal(arm.final,7)
    assert.equal(arm.fields,28)
    assert.equal(arm.matched.fields,24)
    assert.equal(arm.matched.tokens,150)
  }
  assert.equal(all.new.unpriced,1)
  assert.equal(all.base.unpriced,0)
  assert.equal(score.code.matched,3)
  assert.equal(score.claude.matched,3)
})

test('cost, time, evidence and ranking have their own denominators',()=>{
  const {results:{all}}=scoreTrials([suite],name=>{
    const row=good(name)
    if(name.includes('-base-'))return row
    return {...row, tokens:undefined,estimatedCostUsd:null,independentChecks:false,rank:{comparable:false,matched:true}}
  })
  assert.equal(all.matched,8)
  assert.equal(all.priced,0)
  assert.equal(all.metered,0)
  assert.equal(all.timed,8)
  assert.equal(all.new.matched.seconds,6)
  assert.equal(all.new.final,8)
  assert.equal(all.new.verified,0)
  assert.equal(all.new.first,0)
  assert.equal(all.new.opportunities,0)
})

test('wrong arm, wrong worker and duplicated cohorts cannot increase a score',()=>{
  const {results:{all}}=scoreTrials([suite],name=>{
    const r=good(name)
    if(name.includes('-base-'))r.holdout=false
    else r.grades[1].observedModel='different'
    return r
  })
  assert.equal(all.base.measured,0)
  assert.equal(all.new.measured,0)
  assert.throws(()=>scoreTrials([suite,suite],good))
  assert.throws(()=>scoreTrials([{...suite,round:'../another'}],good))
})

test('optional handoff diagnostics compare matching cells and keep distinct timing denominators', () => {
  const { results: { all }, pairs } = scoreTrials([suite], name => {
    const row = good(name)
    if (name.includes('-base-codex-code-change-')) return row
    const base = name.includes('-base-')
    const outcome = base ? 'refused-active' : 'waiting'
    const timing = { firstWorkerLaunchMs: name.includes('-new-codex-engagement-change-') ? null : base ? 110 : 75,
      firstCorrectResultToSettlementMs: base ? 400 : 340 }
    const agreement = base ? 'disagrees' : 'agrees'
    const evidence = { selected: { comparableAccepted: 1, correctAccepted: 1, final: agreement },
      balances: { comparableAccepted: 1, correctAccepted: 1, final: 'agrees' } }
    row.handoff = { version: 1, timing, evidence, distinctReviewers: true, verifiedCompletion: true,
      alignedCompletion: !base, staffingEscalations: base ? 1 : 0,
      calls: { attempted: 1, afterFirstCorrectWorker: 1,
        byAction: Object.fromEntries(specialistActions.map(action => [action, Number(action === 'accept')])),
        byOutcome: Object.fromEntries(specialistOutcomes.map(key => [key, Number(key === outcome)])) },
      unknownField: 'private assessment' }
    if (name.includes('-new-claude-engagement-change-')) row.result = 'refused-or-failed'
    return row
  })
  assert.equal(all.matched, 7)
  assert.deepEqual(all.handoff.observed, { base: 7, new: 8 })
  assert.equal(all.handoff.matched, 6)
  assert.equal(all.handoff.timingPairs.firstWorkerLaunchMs, 5)
  assert.equal(all.handoff.timingPairs.firstCorrectResultToSettlementMs, 6)
  assert.equal(all.handoff.base.meanTimingMs.firstWorkerLaunchMs, 110)
  assert.equal(all.handoff.new.meanTimingMs.firstWorkerLaunchMs, 75)
  assert.equal(all.handoff.base.meanTimingMs.firstWorkerRequestMs, null)
  assert.equal(all.handoff.base.calls.byOutcome['refused-active'], 6)
  assert.equal(all.handoff.new.calls.byOutcome.waiting, 6)
  assert.equal(all.handoff.base.evidence.final.disagrees, 6)
  assert.equal(all.handoff.new.evidence.correctSections, 12)
  assert.equal(all.handoff.new.evidence.alignedCompletion, 6)
  assert.equal(pairs.find(pair => pair.new.status === 'stopped').new.handoff.calls.attempted, 1)
  assert.doesNotMatch(JSON.stringify(pairs), /private assessment|unknownField/)
})
