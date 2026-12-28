import { test } from 'node:test'
import assert from 'node:assert/strict'
import { followupSettlement } from './settlement.mjs'

const idle = { rootTurnGen:3,rootIdle:true,quiescent:true,continuationSettled:true }
const record = () => ({summary:{status:'idle'},agents:{},sessionLoop:{specialists:[]},transcript:[]})
const newGate = () => {
  const gate=followupSettlement(agent=>agent.id!=='root'&&agent.state==='thinking')
  gate.markUpdate({...idle,rootTurnGen:2})
  return gate
}

test('a native child is separate from root quiescence and keeps the trial open',()=>{
  const trial=newGate(),r=record()
  r.agents.w={id:'w',state:'thinking'}
  assert.equal(trial.ready(r,idle,1000),false)
  assert.equal(trial.ready(r,idle,1800),false)
  r.agents.w.state='done'
  assert.equal(trial.ready(r,idle,1900),false)
  r.transcript.push({agentId:'root'})
  assert.equal(trial.ready(r,idle,2200),false)
  assert.equal(trial.ready(r,idle,2500),true)
  assert.equal(trial.metrics().waitedForHandoff,true)
})

test('the update must finish its own turn even when the adapter was previously idle',()=>{
  const trial=newGate(),r=record()
  for(const at of [1000,1900])assert.equal(trial.ready(r,{...idle,rootTurnGen:2},at),false)
  assert.equal(trial.ready(r,idle,2000),false)
  assert.equal(trial.ready(r,{...idle,continuationSettled:false},2500),false)
  assert.equal(trial.ready(r,idle,3000),false)
  assert.equal(trial.ready(r,idle,3300),true)
  assert.equal(trial.metrics().sawNewTurn,true)
  assert.throws(()=>trial.markUpdate(idle),/boundary/)
})

test('a starting reservation or running report cannot be graded or torn down',()=>{
  const trial=newGate(),r=record()
  const item={phase:'starting',attempts:0,revision:1}
  r.sessionLoop.specialists.push(item)
  assert.equal(trial.ready(r,idle,0),false)
  item.phase='running'
  assert.equal(trial.ready(r,idle,500),false)
  item.phase='checking'
  assert.equal(trial.ready(r,idle,600),false)
  item.phase='accepted'
  assert.equal(trial.ready(r,idle,1000),false)
  assert.equal(trial.ready(r,{...idle,rootIdle:false},1400),false)
  assert.equal(trial.ready(r,idle,1600),false)
  assert.equal(trial.ready(r,idle,2000),true)
})
