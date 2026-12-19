import { expect,it } from 'vitest'
import type { Observation } from './learning'
import { classifyTask,learnedPick,teamAdvice } from './learningRouter'

/** Paired, offline policy experiments. All numbers are synthetic. Never feed them into user history. */
const now = Date.UTC(2026, 11, 1)
const task=classifyTask('Implement multiple independent export formats')
function cohort(model:string, agents:number,cost:number,duration:number,failures=0):Observation[]{
  return Array.from({length:10},(_,i)=>({
    runId:model+'-'+i,at:now-(10-i)*86400000,roleId:'root',task,goal:'balanced',connection:'local',
    model,tier:model==='large'?'deep':'everyday',effort:'medium',agents,retries:0,interventions:0,
    outcome:i<failures?'failed':'passed',cost,duration
  }))
}
it.each([
  ['cost',1,3000,2,1000,'small'],
  ['speed',1,3000,2,1000,'large'],
  ['balanced',4,3000,2,1000,'large'],
  ['cost',4,3000,2,1000,'large']
] as const)('paired %s trial with costs %s and durations %s', (goal,priceA,timeA,priceB,timeB,expected)=>{
  const data=[...cohort('small',3,priceA,timeA),...cohort('large',1,priceB,timeB)]
  expect(learnedPick(data,task,'root','local',goal,now)?.model).toBe(expected)
  expect(learnedPick([...data].reverse(),task,'root','local',goal,now)?.model).toBe(expected)
})
it('rejects a cheap but unreliable route, stale histories and unseen contexts',()=>{
  const data=[...cohort('small',2,0.01,100,4),...cohort('large',1,1,2000)]
  expect(learnedPick(data,task,'root','local','cost',now)?.model).toBe('large')
  expect(learnedPick(data,task,'root','local','cost',now+91*86400000)).toBeUndefined()
  expect(learnedPick(data,{...task,risky:true},'root','local','cost',now)).toBeUndefined()
})
it('changes staffing when the measured coordination cost exceeds parallel savings',()=>{
  const solo=cohort('large',1,1,1000)
  expect(teamAdvice([...solo,...cohort('small',3,2,2000)],task,'speed')).toContain('Suggest solo')
  expect(teamAdvice([...solo,...cohort('small',3,2,500)],task,'speed')).toContain('Suggest lead')
})
