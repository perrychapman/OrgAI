import { describe, expect, it } from 'vitest'
import type { LearningSnapshot, Observation } from '@shared/learning'
import { classifyTask } from '@shared/learningRouter'
import { fakeCtx, project } from './testHelpers'
import { chooseProcedure, measuredMinutes, measuredWorkers, previouslyUsed, procedureScope, suggestedComplexity, uncheckedSequences, type ProcedureRequest } from './projectMemory'

function setup(kind:'code'|'engagement'='code') {
  const p = project({ kind })
  const ctx = fakeCtx({project:p,roles:p.roles})
  const role = p.roles[1]
  const history: LearningSnapshot = {
    policy:{mode:'adaptive',autonomy:'guided',shareStats:false},entries:[],lessons:[],shared:0
  }
  const source = 'a'.repeat(32)+':'
  const anchors = [source+'1'.repeat(32)]
  const input:ProcedureRequest = {
    ctx,role,anchors,modes:['find'],revised:false,complexity:'standard',history,
    objective:'Reconcile freight charges for the May invoice', check:'The charge agrees with the rate band.',
    route:{ adapter:'codex',connection:'proxy-a',openaiBaseUrl:'https://gateway.example/v1' }
  }
  const reference = { model:'daily',tier:'everyday',effort:'medium' } as const
  const cheap = { model:'small',tier:'fast',effort:'low' } as const
  function add(over:Partial<Observation>={}, spec:ProcedureRequest=input) {
    const m = chooseProcedure({...spec, steps:['compare','reconcile','exceptions','verify']}).record
    const row: Observation = {
      runId:'run'+history.entries.length,at:1+history.entries.length,roleId:role.id,connection:'proxy-a',
      task:classifyTask(input.objective),memory:{...m,result:'accepted'},goal:'balanced',...reference,
      cost:0.04,duration:100,interventions:0,retries:0,agents:2,outcome:'passed',...over
    }
    history.entries.push(row)
    return row
  }
  const possible = () => measuredWorkers(history,chooseProcedure(input),reference,'proxy-a','balanced',10000)
  return { history,add,input,possible,reference,cheap,source }
}

describe('project procedures and evidence', () => {
  it.each(['code','engagement'] as const)('forecasts time only on matching reviewed %s evidence and forgets corrections',kind=>{
    const {add,input,history,reference,cheap}=setup(kind)
    const query=()=>measuredMinutes(history,chooseProcedure(input),reference,'proxy-a','balanced',1000)
    add({duration:240_000}); add({duration:600_000})
    add({duration:40_000,runId:'run1'})
    add({...cheap,duration:500})
    add({connection:'other',duration:600})
    add({duration:2000},{...input, handoff:'Different revision'})
    expect(query()).toBeUndefined()
    add({duration:300_000})
    expect(query()).toBe(4)
    history.policy.mode='shadow'
    expect(query()).toBeUndefined()
    history.policy.mode='adaptive'
    add({outcome:'corrected'})
    expect(query()).toBeUndefined()
    add({duration:180_000});add({duration:120_000});add({duration:90_000})
    expect(query()).toBe(2)
  })

  it('distinguishes presentation order from state changes that affect the next step',()=>{
    expect(suggestedComplexity('List the previous records in order','Keep the original headings')).not.toBe('complex')
    expect(suggestedComplexity('Sort the records in order','Return the earlier ones first')).toBe('standard')
    expect(suggestedComplexity('List state transitions in order','Replay each event')).toBe('complex')
  })

  it('keeps a one-field lookup at the same level when the subject changes',()=>{
    for(const subject of ['record','production line','event','payment','archive','service']) {
      expect(suggestedComplexity('Find the '+subject+' label','Return its exact name')).toBe('simple')
    }
    expect(suggestedComplexity('Find the production label and delete the record','Check deletion')).toBe('critical')
    expect(suggestedComplexity('Find the production label','Review the migration plan')).toBe('critical')
  })

  it('separates ordered sections without using answer keys or echoing their content',()=>{
    const a='1, 2, 3, 4, 5'
    const b='north 82 12, east 42 10'
    const request=['Compare summaries','Trace the state transitions',a,'Reconcile the latest revision',b,'Summarize'].join('\n')
    expect(uncheckedSequences(request,[])).toEqual(['2–3','4–5'])
    expect(uncheckedSequences(request,[a])).toEqual(['4–5'])
    expect(uncheckedSequences(request,[a,b])).toEqual([])
    expect(uncheckedSequences('Return a single value from the published data',[])).toEqual([])
  })
  it('keeps replay when a previously simpler task gains a sequence of revisions',()=>{
    const {input,add}=setup()
    input.complexity='complex'
    add()
    const result=chooseProcedure({...input,handoff:'Apply changes in arrival order. Reject duplicate updates.'})
    expect(result.practice.examples).toBe(1)
    expect(result.record.steps).toContain('replay')
    expect(result.record.steps).toContain('verify')
    expect(result.record.steps.length).toBeLessThanOrEqual(5)
  })
  it('separates single lookups, routine filtering, ordered changes and consequential decisions',()=>{
    expect(suggestedComplexity('Look up the default timeout','Report milliseconds')).toBe('simple')
    expect(suggestedComplexity('Rank unresolved issues by severity','Exclude waived items')).toBe('standard')
    expect(suggestedComplexity('Reconcile daily adjustments','Check the running balance')).toBe('complex')
    expect(suggestedComplexity('Review the access policy','Confirm permissions before a migration')).toBe('critical')
    expect(suggestedComplexity('Find the total','Compare all relevant inputs')).toBeUndefined()
    expect(suggestedComplexity('Reconcile invoices','Report cents','Apply the latest revision of each transaction')).toBe('complex')
  })
  it.each(['code','engagement'] as const)('adapts %s to an evolving source without keeping the old body, facts or raw instructions',kind=>{
    const {input,add,history,source}=setup(kind)
    const row=add({outcome:'unknown'})
    const current=chooseProcedure(input)
    expect(current.practice).toEqual({sources:1,examples:1,corrections:0,steps:row.memory!.steps,reason:'reuse'})
    expect(current.record.applied).toBe(true)
    expect(JSON.stringify(current)).not.toMatch(/charge|May|gateway|invoice|repo/)
    const scopes=new Set([current.record.scope])
    expect(previouslyUsed(history,scopes)).toEqual(input.anchors)
    const changed=chooseProcedure({...input,anchors:[source+'2'.repeat(32)]})
    expect(changed.practice.reason).toBe('changed')
    expect(changed.practice.steps[0]).toBe('compare')
    expect(changed.practice.steps).not.toContain('exceptions')
    expect(changed.version).not.toBe(current.version)
    expect(chooseProcedure({...input,anchors:[]}).record.applied).toBe(false)
    expect(chooseProcedure({...input,objective:'Prepare a tour of the office'}).record.applied).toBe(false)
    add({outcome:'corrected'})
    const repair=chooseProcedure(input)
    expect(repair.practice.reason).toBe('feedback')
    expect(repair.practice.steps[0]).toBe('isolate')
    expect(repair.practice.corrections).toBe(1)
    expect(previouslyUsed(history,scopes)).toEqual([])
    history.entries=[]
    expect(chooseProcedure(input).practice.examples).toBe(0)
  })

  it('limits reuse to current permissions, role definition, source set, provider, goal and enabled history',()=>{
    const {input,add,history}=setup()
    const row=add()
    const key=procedureScope(input.ctx,input.role,input.route)
    expect(previouslyUsed(history,new Set(['no']))).toEqual([])
    expect(chooseProcedure({...input,role:{...input.role,tools:[]}}).record.applied).toBe(false)
    expect(chooseProcedure({...input,role:{...input.role,prompt:'updated'}}).record.applied).toBe(false)
    expect(chooseProcedure({...input,complexity:'critical'}).record.applied).toBe(false)
    expect(chooseProcedure({...input,route:{...input.route!,openaiBaseUrl:'https://other.example/v1'}}).record.applied).toBe(false)
    expect(chooseProcedure({...input,route:{...input.route!,connection:'proxy-b'}}).record.applied).toBe(false)
    expect(chooseProcedure({...input,check:'Change the success condition'}).record.applied).toBe(false)
    expect(chooseProcedure({...input,steps:['trace']}).practice).toMatchObject({examples:0,steps:['trace']})
    row.runId=input.ctx.run.id
    expect(chooseProcedure(input).record.applied).toBe(false)
    row.runId='old'
    for (const mode of ['shadow','off'] as const) {
      history.policy.mode=mode
      expect(chooseProcedure(input).record.applied).toBe(false)
      expect(previouslyUsed(history,new Set([key]))).toEqual([])
    }
  })

  it('reuses a procedure for a similar objective with matching checks, excluding ambiguous or lower confidence evidence',()=>{
    const {input,add}=setup()
    add()
    const may={...input,objective:'Reconcile freight charges for the June invoice'}
    expect(chooseProcedure(may).record.applied).toBe(true)
    expect(chooseProcedure({...may,check:'Do something else entirely',anchors:[]}).record.applied).toBe(false)
    expect(chooseProcedure({...may,complexity:'critical'}).record.applied).toBe(false)
  })
})

describe('measured project staffing',()=>{
  it('requires two baseline and three cheaper independent runs and rechecks corrections and known prices',()=>{
    const {possible,add,cheap,history,input}=setup()
    add()
    add()
    add({...cheap,cost:0.02})
    const trial=add({...cheap,cost:0.01})
    add({...cheap,cost:0.01,runId:trial.runId})
    expect(possible()).toEqual([])
    const last=add({...cheap,cost:0.019})
    expect(possible()).toMatchObject([{request:cheap,examples:5}])
    input.handoff='New records for this invoice'
    expect(possible()).toEqual([])
    expect(chooseProcedure(input).practice.examples).toBe(5)
    delete input.handoff
    last.cost=0.04
    expect(possible()).toEqual([])
    delete last.cost
    expect(possible()).toEqual([])
    last.cost=0.02
    last.duration=101
    expect(possible()).toEqual([])
    last.duration=91
    last.outcome='unknown'
    expect(possible()).toEqual([])
    last.outcome='passed'
    history.policy.mode='shadow'
    expect(possible()).toEqual([])
    history.policy.mode='adaptive'
    add({...cheap,outcome:'corrected'})
    expect(possible()).toEqual([])
  })

  it('allows a lower measured effort on the same model, never a stronger configuration or a critical downgrade',()=>{
    const {possible,add,reference,input,history}=setup()
    add()
    add()
    for(let i=0;i<3;i++) add({effort:'low',cost:0.02})
    expect(possible()[0]?.request).toEqual({...reference,effort:'low'})
    for (const e of history.entries.filter(e=>e.effort==='low')) e.effort='high'
    expect(possible()).toEqual([])
    input.complexity='critical'
    for (const e of history.entries) {
      if(e.effort==='high') e.effort='low'
      e.memory!.complexity='critical'
    }
    expect(possible()).toEqual([])
  })
})
