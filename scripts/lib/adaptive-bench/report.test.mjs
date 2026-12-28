import test from 'node:test'
import assert from 'node:assert/strict'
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
