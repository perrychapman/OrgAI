import { describe, it, expect, vi } from 'vitest'
import type { AgentInstance, RunPlan, RunRecord, SessionLoopSnapshot } from '@shared/types'
import { fakeCtx, project } from './testHelpers'
import { SessionLoop } from './sessionLoop'
import { harnessToolsFor } from './harnessTools'
import { ContinuationDriver } from './continuation'
import { StaffingBook } from './staffingBook'
import { emptyAgentUsage } from './runUsage'
import type { RunConnection } from './types'
import type { LearningSnapshot, Observation } from '@shared/learning'
import { classifyTask } from '@shared/learningRouter'
import { chooseProcedure } from './projectMemory'
import { runObservations } from './learningObservations'

const route: RunConnection = {
  connection: 'proxy-a', adapter: 'codex',
  tierModels: { fast: 'service/lookup-1', everyday: 'service/writer-a', deep: 'service/expert' }
}
const draft = { action: 'prepare', name: 'Totals specialist', role: 'engineer', objective: 'Reconcile the north region',
  method: 'Use a private checksum table.', check: 'The totals must agree with the corrected figures.', tier: 'fast', effort: 'low' }
const spawn = { roleId: 'r-eng', parentId: 'root', brief: '@specialist s1.1' }
const check = { action: 'accept', id: 's1.1', evidence: 'Calculated 3 + 4 as 7 using private input.' }
const worker = (over: Partial<AgentInstance> = {}): AgentInstance => ({
  id: 'agent', parentId: 'root', name: 'Totals specialist', roleId: 'r-eng', roleSlug: 'engineer',
  spawnToolUseId: null, state: 'thinking', activity: 'Working', inputTokens: 0, outputTokens: 0,
  costUsd: 0, startedAt: 1234, ...over
})

function fixture(priced = false, prompt = 'Do it', history?:LearningSnapshot) {
  const p = project({ maxConcurrentSubagents: 3 })
  p.roles[1].model = 'service/expert'
  p.roles[1].tier = 'deep'
  p.roles[1].effort = 'high'
  const plan: RunPlan = { goal: 'Reconcile both regions', steps: [
    { id: 'p1', title: 'Discover inputs', status: 'in_progress' },
    { id: 'p2', title: 'Reconcile', status: 'pending', after: ['p1'], staff: { role: 'engineer', tier: 'fast', effort: 'low' } }
  ], autoContinues: 0, status: 'active', updatedAt: Date.now() }
  const ctx = fakeCtx({ project: p, roles: p.roles, connection: route, getPlan: () => plan, autoContinue: true, prompt })
  const record: RunRecord = { summary: ctx.run, plan, agents: {}, transcript: [], logs: [] }
  const snapshots: SessionLoopSnapshot[] = []
  const limits = { available: true, cards: 0, fastInput: 1 }
  ctx.pendingInteractions = () => limits.cards
  const loop = new SessionLoop({ ctx, record, route: r => r.connection ? { ...route, connection: r.connection } : route, available: () => limits.available,
    history:()=>history,
    models: () => priced ? [
      { tier: 'fast', id: 'service/lookup-1', inputPerMillion: limits.fastInput, outputPerMillion: 3 },
      { tier: 'everyday', id: 'service/writer-a', inputPerMillion: 2, outputPerMillion: 8 },
      { tier: 'deep', id: 'service/expert', inputPerMillion: 4, outputPerMillion: 18 }
    ] : [{ tier: 'fast', id: 'service/lookup-1' }, { tier: 'everyday', id: 'service/alternative', inputPerMillion: 2 }, { tier: 'top', id: 'service/highest' }],
    publish: snap => snapshots.push(snap), redact: raw => raw.replaceAll('private-key', '[redacted]') })
  ctx.sessionLoop = loop
  const tools = harnessToolsFor(ctx)
  const call = (name: string, args: object, caller: { agentId?: string; roleId?: string } = { agentId: 'root' }) =>
    tools.find(t => t.name === name)!.call(args, caller)
  const last = () => snapshots.at(-1)!.specialists[0]
  const set = (over: Partial<AgentInstance>) => {
    const a = worker(over)
    record.agents[a.id] = a
    loop.changed(a.id)
  }
  const finish = (id = 'agent') => set({ id, result: 'The two totals match.', state: 'done', endedAt: 2000 })
  return { ctx, loop, plan, record, limits, snapshots, last, set, finish, call }
}

describe('session-owned specialists', () => {
  it('does not bring a completed task forward for a new instruction with a common verb',()=>{
    for (const message of ['Update the README to document installation.','Use Python to summarize the log.','Keep the file.']){
      const {loop,plan}=fixture(false,'I will send a decision in a follow-up. Use two reviewers. Return exactly 3 fields in JSON.')
      plan.status='done'
      loop.steer(message)
      expect(loop.followupHint(message)).toBeUndefined()
      loop.bindInput(message)
      plan.status='active'
      expect(loop.reviewForClose('{"different":1}')).toBeUndefined()
    }
  })

  it('replacing the task clears earlier handoff instructions even when the plan goal is reused',()=>{
    const {loop,finish}=fixture(false,'Use two independent reviewers. Return exactly 3 fields in JSON.')
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    finish()
    loop.command(check)
    const replacement='New task. Ignore the previous plan.'
    loop.steer(replacement)
    loop.bindInput(replacement)
    expect(loop.planHint()).toBeUndefined()
    expect(loop.reviewForClose('{"different":1}')).toBeUndefined()
  })

  it('control notices cannot create a future commitment or reviewer target',()=>{
    const {loop}=fixture()
    loop.steer()
    loop.bindInput('I will confirm the decision in my next message. Use three reviewers.','control')
    expect(loop.planHint()).toBeUndefined()
    loop.steer('I confirm the choice.')
    expect(loop.followupHint('I confirm the choice.')).toBeUndefined()
  })

  it('keeps the requested output shape across a promised follow-up without retaining case-specific content',()=>{
    const {loop,plan}=fixture(false,
      'I will send the final decision in a follow-up. Return exactly 3 fields in a JSON object. Required keys: PrivateA, PrivateB, PrivateC. Use two independent reviewers.')
    expect(loop.planHint()).toMatch(/stable facts.*pending/)
    expect(loop.planHint()).toBeUndefined()
    plan.status='done'
    const incoming='We confirm the updated private decision.'
    loop.steer(incoming)
    const hint=loop.followupHint(incoming)
    expect(hint).toMatch(/independent reviewers.*all 3 fields/)
    expect(hint).not.toMatch(/private|PrivateA/)
    expect(loop.followupHint('We confirm the updated  private decision.')).toBeUndefined()
    expect(loop.followupHint('other')).toBeUndefined()
    loop.bindInput(incoming)
    expect(loop.followupHint(incoming)).toBeUndefined()
    plan.status='active'
    expect(loop.reviewForClose('{"x":1}')?.check).toContain('fewer fields')
    plan.status='done'
    loop.steer('Use different instructions.')
    expect(loop.followupHint('Use different instructions.')).toBeUndefined()
    loop.bindInput('Use different instructions.')
    plan.status='active'
    expect(loop.reviewForClose('{"x":1}')).toBeUndefined()
  })

  it('points to current draft and report versions on a promised update without treating earlier checks as fresh',()=>{
    const {loop,finish,plan,last}=fixture(false,'Use two reviewers. I will send the decision in a follow-up.')
    expect(loop.planHint()).toContain('one assignment per requested check')
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    finish()
    loop.command(check)
    loop.command({...draft,objective:'Different task',name:'Private branch',when:'Secret value'})
    const msg='I confirm the revised priorities.'
    loop.steer(msg)
    const cue=loop.followupHint(msg)
    expect(cue).toMatch(/prior checks s1\.1.*drafts s2\.1.*update_plan.*Keep valid checks/)
    expect(cue).not.toMatch(/totals|Secret|Private|checksum|Different task/)
    expect(last().phase).toBe('accepted')
    loop.bindInput(msg)
    loop.command({action:'retire',id:'s2.1',evidence:'No longer needed'})
    for(const s of plan.steps)s.status='done'
    expect(loop.reviewForClose('Ready')?.check).toMatch(/0 of 2.*earlier checks s1\.1/)
    loop.dispose()
  })

  it.each(['replaced','role','report','solo'] as const)('excludes unavailable prior review references on %s',reason=>{
    const {ctx,loop,plan,finish,record}=fixture(false,'Use two reviewers. I will send the decision in a follow-up.')
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    finish()
    loop.command(check)
    const msg='I confirm the change.'+(reason==='solo'?' Work alone.':'')
    loop.steer(msg)
    if(reason==='replaced')plan.goal='New scope'
    if(reason==='role')ctx.roles.splice(1)
    if(reason==='report')record.agents.agent.result='Updated result'
    expect(loop.followupHint(msg)).not.toContain('s1.1')
    loop.dispose()
  })

  it('keeps the same accepted check through a scheduling change but reopens on a changed dependency',async()=>{
    const {ctx,loop,plan,call,finish,last}=fixture(false,'Use two reviewers. I will confirm the inputs in a follow-up.')
    ctx.updatePlan=async next=>{Object.assign(plan,next);loop.changed()}
    plan.steps[0].status='done'
    plan.steps[0].note='First version'
    loop.command({...draft,step:'p2'})
    loop.reserve(spawn)!.started('agent')
    finish()
    expect(loop.command(check)).toContain('Lead accepted')
    const msg='I confirm the inputs. Put the reconciliation first.'
    loop.steer(msg)
    expect(loop.followupHint(msg)).toContain('update_plan')
    loop.bindInput(msg)
    await call('update_plan',{steps:[{id:'p2',status:'in_progress',work:{focus:true,minutes:6}}]})
    expect(plan.steps[1].work?.focus).toBe(true)
    expect(last().phase).toBe('accepted')
    plan.steps[0].note='Revised evidence'
    loop.changed()
    expect(last().phase).toBe('checking')
    expect(loop.command(check)).toMatch(/^RECHECK/)
    loop.dispose()
  })

  it('drops pending notices on interruption, replacement, disposal and user opt-out',()=>{
    const prompt='Wait for my next message. Have two independent reviewers check the result. Return 2 fields in JSON.'
    const text='I confirm this revised source. Work alone. Return plain text instead.'
    const {loop}=fixture(false,prompt)
    loop.steer(text)
    expect(loop.followupHint(text)).not.toMatch(/JSON|reviewers|all 2/)
    loop.steer()
    expect(loop.followupHint(text)).toBeUndefined()
    const reset=fixture(false,prompt)
    reset.loop.steer('New task. Use different instructions.')
    expect(reset.loop.followupHint('New task. Use different instructions.')).toBeUndefined()
    const other=fixture(false,prompt)
    other.loop.steer(text)
    other.loop.dispose()
    expect(other.loop.followupHint(text)).toBeUndefined()
    const solo=fixture(false,prompt)
    solo.ctx.autoContinue=false
    solo.loop.steer(text)
    expect(solo.loop.followupHint(text)).toBeUndefined()
  })

  it('gives a bounded field correction without reflecting invalid values or unknown property names',async()=>{
    const {loop}=fixture()
    for(const problem of [
      { handoff:'sensitive'.repeat(200) }, { inputLines:['sensitive'] }, { sensitive:'unknown' },
      { name:'sensitive'.repeat(10) }, { complexity:'sensitive' }
    ]) {
      const direct=loop.command({...draft,...problem})
      expect(direct).toMatch(/^REFUSED: Invalid specialist fields/)
      expect(direct).not.toMatch(/sensitive|unknown/i)
      expect(await loop.checkedCommand({...draft,...problem})).toBe(direct)
    }
    expect(loop.command({...draft,handoff:'x'.repeat(1201)})).toContain('1200')
    expect(loop.command({...draft,inputLines:[0]})).toContain('line numbers')
    expect(loop.command({...draft,name:'x'.repeat(73)})).toContain('72')
    expect(loop.context()).toBe('')
    loop.dispose()
  })

  it('gives the next valid action on a conflicting proposal without changing a draft or report',async()=>{
    const {loop,last,finish}=fixture()
    loop.command({...draft,step:'p1',when:'Private pending condition'})
    const duplicate={...draft,step:'p1',objective:'Different proposal'}
    const conflict=loop.command(duplicate)
    expect(conflict).toMatch(/^REFUSED: Step already assigned to s1\.1.*Release the draft/)
    expect(conflict).not.toContain('Private')
    expect(last()).toMatchObject({revision:1,attempts:0})
    expect(loop.command({...draft,method:'Try a new approach.'})).toMatch(/^REFUSED: Work already assigned.*Release/)
    expect(loop.command({action:'release',id:'s1.1',handoff:'Updated figures',evidence:'Confirmed'})).toContain('s1.2')
    expect(loop.command({action:'retire',id:'s1.1'})).toMatch(/^REFUSED: Unknown or superseded specialist.*s1\.2/)
    loop.reserve({...spawn,brief:'@specialist s1.2'})!.started('agent')
    expect(loop.command(duplicate)).toMatch(/^WAITING/)
    finish()
    expect(loop.command(duplicate)).toMatch(/^REFUSED: Step already assigned to s1\.2.*Accept with evidence/)
    expect(last()).toMatchObject({revision:2,attempts:1,phase:'checking'})
    expect(loop.command({...check,id:'s1.2'})).toMatch(/^Lead accepted/)
    loop.dispose()
  })

  it('resolves a superseded status reference without forwarding a stale mutation',async()=>{
    const {loop,call,last}=fixture()
    loop.command({...draft,when:'Waiting on a decision'})
    loop.command({action:'revise',id:'s1.1',handoff:'Updated facts'})
    expect(await call('specialist',{action:'status',id:'s1.1'})).toMatch(/^Superseded.*s1\.2/)
    expect(await call('specialist',{action:'status',id:'s1.3'})).toMatch(/^REFUSED/)
    for (const action of ['release','accept','retry','retire','guide','revise'])
      expect(await call('specialist',{action,id:'s1.1',handoff:'New facts',evidence:'New fact arrived'})).toMatch(/^REFUSED/)
    expect(last()).toMatchObject({revision:2,attempts:0,conditional:true})
  })


  it('reopens the review when a missing result arrives late without a state transition',()=>{
    const {loop,last,set}=fixture()
    loop.command({...draft,step:'p1'})
    loop.reserve(spawn)!.started('agent')
    set({state:'done',result:undefined,endedAt:100})
    const first=loop.next()!
    expect(first.text).toContain('No usable result')
    loop.delivered(first.key)
    expect(loop.command(check)).toMatch(/^REFUSED/)
    set({state:'done',result:'The complete result',endedAt:201})
    expect(loop.reportHint('agent')).toContain('accept with evidence')
    const second=loop.next()!
    expect(second.key).not.toBe(first.key)
    expect(second.text).toContain('Check the report')
    loop.delivered(second.key)
    set({state:'done',result:'The complete result',endedAt:202})
    expect(loop.next()).toBeUndefined()
    expect(loop.command(check)).toMatch(/^RECHECK.*fresh observation/)
    expect(last().phase).toBe('checking')
    expect(loop.command({...check,evidence:'I reviewed the complete late result.'})).toMatch(/^Lead accepted/)
    expect(last()).toMatchObject({phase:'accepted',attempts:1})
  })

  it.each([
    {activity:'Stopped by you'},
    {activity:'Interrupted'},
    {delegation:{verdict:'failed',missing:['x'],corrected:false,nativeSpawns:0}},
    {worktree:{status:'held',path:'/test',branch:'fixture'}}
  ] as Partial<AgentInstance>[])('a late text is insufficient when the worker lacks a valid completion (%j)',patch=>{
    const {loop,set,last}=fixture()
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    set({state:'done',result:undefined})
    set({state:'done',result:'A late text',...patch})
    expect(loop.command(check)).toMatch(/^REFUSED/)
    expect(last().phase).toBe('checking')
  })

  it.each(['code','engagement'] as const)('checks an unresolved blocker once before an expected %s update, then wakes on events',async projectKind=>{
    const {loop,ctx,plan}=fixture(false,'We will send the final decision in a follow-up.')
    plan.steps[0].status='blocked'
    const nudge=vi.fn()
    let lastEnd: number | undefined
    const driver=new ContinuationDriver({
      kind:'work',projectKind,sessionLoop:loop,getPlan:ctx.getPlan,lastReportEndedAt:()=>lastEnd,
      updatePlan:async next=>{Object.assign(plan,next)},nudge,tellUser:vi.fn(),
      liveReports:()=>0,pendingInteractions:ctx.pendingInteractions,rateLimited:()=>false,
      stopping:()=>false,orchestratorBusy:()=>false,log:vi.fn(),maxAutoContinues:10
    })
    for (let i=0;i<6;i++) await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(1)
    expect(nudge.mock.calls[0][0]).toContain('promised input')
    expect(plan.autoContinues).toBe(1)
    expect(plan.status).toBe('active')
    lastEnd=1001
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(2)
    plan.steps[1].after=[]
    await driver.evaluate()
    expect(nudge.mock.calls[2][0]).toContain('Reconcile')
    plan.steps[1].after=['p1']
    plan.steps[0].work={evidence:'conflicting'}
    await driver.evaluate()
    expect(nudge.mock.calls[3][0]).toContain('Discover inputs')
    delete plan.steps[0].work
    await driver.evaluate()
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(5)
    driver.userMessage()
    loop.steer('The decision is final.')
    loop.bindInput('The decision is final.')
    await driver.evaluate()
    expect(nudge.mock.calls[5][0]).toContain('Discover inputs')
    driver.dispose()
    loop.dispose()
  })

  it('continues on a pending blocked step in exec and after delivery of an expected input',async()=>{
    const {loop,ctx,plan}=fixture(false,'I will send a decision in a follow-up.')
    plan.steps[0].status='blocked'
    plan.steps[0].work={evidence:'pending'}
    const nudge=vi.fn()
    const driver=new ContinuationDriver({
      kind:'work',sessionLoop:loop,getPlan:ctx.getPlan,
      updatePlan:async next=>{Object.assign(plan,next)},nudge,tellUser:vi.fn(),
      liveReports:()=>0,pendingInteractions:ctx.pendingInteractions,rateLimited:()=>false,
      stopping:()=>false,orchestratorBusy:()=>false,log:vi.fn(),maxAutoContinues:7
    })
    await driver.evaluate()
    expect(nudge).not.toHaveBeenCalled()
    ctx.run.overrides={...ctx.run.overrides,execMode:true}
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(1)
    ctx.run.overrides.execMode=false
    driver.userMessage()
    loop.steer('We have confirmed the choice.')
    loop.bindInput('We have confirmed the choice.')
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(2)
    driver.dispose()
    loop.dispose()
  })

  it('does not suppress a returned check or infer a promised update from a control message',async()=>{
    const msg='We will send the final decision in a follow-up.'
    const {loop,ctx,plan,finish}=fixture(false,msg)
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    plan.steps[0].status='blocked'
    finish()
    const nudge=vi.fn()
    const driver=new ContinuationDriver({
      kind:'work',sessionLoop:loop,getPlan:ctx.getPlan,
      updatePlan:async next=>{Object.assign(plan,next)},nudge,tellUser:vi.fn(),
      liveReports:()=>0,pendingInteractions:ctx.pendingInteractions,rateLimited:()=>false,
      stopping:()=>false,orchestratorBusy:()=>false,log:vi.fn(),maxAutoContinues:7
    })
    await driver.evaluate()
    expect(nudge.mock.calls[0][0]).toContain('s1.1')
    loop.steer(msg)
    loop.bindInput(msg,'control')
    expect(loop.expectsDecision()).toBe(false)
    driver.dispose()
    loop.dispose()
  })

  it('offers recovery and a single notice for an unbound independent check after all plan steps finish',async()=>{
    const {loop,ctx,plan,finish}=fixture()
    for(const s of plan.steps)s.status='done'
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    finish()
    const nudge=vi.fn(),tellUser=vi.fn()
    const driver=new ContinuationDriver({
      kind:'work',sessionLoop:loop,getPlan:ctx.getPlan,
      updatePlan:async next=>{Object.assign(plan,next)},nudge,tellUser,
      liveReports:()=>0,pendingInteractions:ctx.pendingInteractions,rateLimited:()=>false,
      stopping:()=>false,orchestratorBusy:()=>false,log:vi.fn(),maxAutoContinues:7
    })
    await driver.evaluate()
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(1)
    expect(driver.isSettledForTurn(0)).toBe(false)
    driver.turnEnded(1)
    await driver.evaluate()
    await driver.evaluate()
    expect(tellUser).not.toHaveBeenCalled()
    driver.turnEnded(2)
    await driver.evaluate()
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(2)
    expect(nudge.mock.calls[1][0]).toContain('outstanding checks')
    expect(tellUser).toHaveBeenCalledTimes(1)
    expect(plan.status).toBe('active')
    loop.command(check)
    await driver.evaluate()
    expect(nudge.mock.calls[2][0]).toContain('complete_plan')
    driver.dispose()
    loop.dispose()
  })


  it('compares a structured delivery against the original typed request after a factual follow-up',async()=>{
    const {loop,plan,call,ctx}=fixture(false,
      'Return exactly 2 fields in one JSON object. Required keys and types. depot is a string. pickups is an integer.')
    ctx.updatePlan=async next=>{Object.assign(plan,next)}
    for (const s of plan.steps) s.status='done'
    loop.steer()
    loop.bindInput('Use the amended stop list in the same order.')
    const wrong=await call('complete_plan',{summary:'{"depot":"NORTH","pickups":"10"}'})
    expect(wrong).toMatch(/^RECHECK.*different type/)
    expect(wrong).not.toMatch(/depot|NORTH|pickups|10/)
    expect(plan.status).toBe('active')
    const right=await call('complete_plan',{summary:'{"depot":"NORTH","pickups":10}'})
    expect(right).toContain('Plan marked complete')
    expect(right).toContain('all 2 requested fields')
    expect(right).not.toMatch(/depot|NORTH|pickups|10/)
    expect(plan.status).toBe('done')
    loop.steer()
    loop.bindInput('Review an unrelated text.')
    plan.status='active'
    expect(loop.reviewForClose('{"message":"received"}')).toBeUndefined()
  })

  it('shares a format instruction but never passes unselected source names or example values to a worker',async()=>{
    const {loop,set,plan}=fixture(false,'Each reviewer must return JSON keyed by its section. Required keys: ReferenceLabel, ExactCount. Private note 43210.')
    loop.command({...draft,step:'p1'})
    const ticket=loop.reserve(spawn)!
    expect(ticket.brief).toContain('a JSON object keyed directly')
    expect(ticket.brief).not.toMatch(/ReferenceLabel|ExactCount|43210/)
    ticket.started('agent')
    set({state:'done',result:'{"record":{"untrustedName":"RAW_MARKER"}}'})
    expect(loop.reportHint('agent')).toMatch(/different format/)
    expect(loop.reportHint('agent')).not.toMatch(/ReferenceLabel|RAW_MARKER|untrustedName/)
    set({state:'done',result:'{"ExactCount":42}'})
    expect(loop.reportHint('agent')).toContain('accept with evidence')
    expect(plan.autoContinues).toBe(0)
  })

  it('includes the live version in the first post-update hint without exposing draft details',()=>{
    const {loop}=fixture(false,'New input expected')
    loop.command({...draft,when:'Hidden timing',handoff:'Old confidential data'})
    loop.steer()
    loop.bindInput('Confirmed input')
    const hint=loop.planHint()
    expect(hint).toMatch(/s1\.1.*[Rr]elease/)
    expect(hint).not.toMatch(/confidential|Hidden|Confirmed input/)
    expect(loop.planHint()).toBeUndefined()
  })


  it.each(['code','engagement'] as const)('uses one actionable recovery when a %s lead cannot progress past a returned report',async kind=>{
    const {loop,ctx,plan,finish,set}=fixture()
    plan.steps = [
      {id:'p1',title:'Review',status:'in_progress'},
      {id:'p2',title:'Decide',status:'pending',after:['p1']}
    ]
    loop.command({...draft,step:'p1'})
    loop.reserve(spawn)!.started('agent')
    expect(loop.reportHint('agent')).toMatch(/s1\.1.*integration/)
    finish()
    const hint=loop.reportHint('agent')
    expect(hint).toMatch(/s1\.1.*p1.*accept.*evidence/)
    expect(hint).not.toMatch(/totals|private|checksum/)
    expect(loop.reportHint('unrelated')).toBeUndefined()
    const nudge=vi.fn(), tellUser=vi.fn()
    const driver=new ContinuationDriver({
      kind:'work', projectKind:kind, sessionLoop:loop,getPlan:ctx.getPlan,
      updatePlan:async next=>{Object.assign(plan,next)},nudge,
      liveReports:()=>0,pendingInteractions:ctx.pendingInteractions,rateLimited:()=>false,
      stopping:()=>false,orchestratorBusy:()=>false,log:vi.fn(),tellUser,maxAutoContinues:8
    })
    await Promise.all([driver.evaluate(),driver.evaluate()])
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(1)
    expect(plan.autoContinues).toBe(1)
    driver.turnEnded(1)
    await Promise.all([driver.evaluate(),driver.evaluate()])
    await driver.evaluate()
    expect(tellUser).not.toHaveBeenCalled()
    driver.turnEnded(2)
    await driver.evaluate()
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(2)
    expect(nudge.mock.calls[0][0]).toContain('checking')
    expect(nudge.mock.calls[1][0]).toMatch(/outstanding checks.*s1\.1.*accept/)
    expect(tellUser).toHaveBeenCalledTimes(1)
    expect(plan.autoContinues).toBe(2)
    expect(plan.status).toBe('active')
    plan.steps[0].work={minutes:20}
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(2)
    plan.steps.push({id:'p3',title:'Independent work',status:'pending'})
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(3)
    plan.steps[2].status='done'
    set({state:'done',result:'A revised result',endedAt:3001})
    await driver.evaluate()
    expect(nudge.mock.calls[3][0]).toContain('checking')
    expect(loop.command(check)).toMatch(/^Lead accepted/)
    expect(loop.reportHint('agent')).toBeUndefined()
    driver.turnEnded(3)
    await driver.evaluate()
    expect(nudge.mock.calls[4][0]).toContain('p1')
    driver.dispose()
    loop.dispose()
  })

  it.each([1,5])('combines handbacks during a plan write even with independent work and a cap of %s',async maxAutoContinues=>{
    const {loop,ctx,plan,set,finish}=fixture()
    plan.steps=[{id:'p1',title:'Review',status:'pending'}, {id:'p2',title:'Independent task',status:'pending'}]
    loop.command({...draft,step:'p1'})
    loop.reserve(spawn)!.started('agent')
    loop.command({...draft,objective:'Check the second input',name:'Second'})
    loop.reserve({...spawn,brief:'@specialist s2.1'})!.started('second')
    set({id:'second'})
    finish()
    let release!:()=>void
    const nudge=vi.fn(),tellUser=vi.fn()
    const updatePlan=vi.fn(async(next:RunPlan)=>{
      Object.assign(plan,next)
      await new Promise<void>(resolve=>{release=resolve})
    })
    const driver=new ContinuationDriver({
      kind:'work',sessionLoop:loop,getPlan:ctx.getPlan,updatePlan,nudge,tellUser,
      liveReports:()=>0,pendingInteractions:ctx.pendingInteractions,rateLimited:()=>false,
      stopping:()=>false,orchestratorBusy:()=>false,log:vi.fn(),maxAutoContinues
    })
    const pending=driver.evaluate()
    finish('second')
    await driver.evaluate()
    expect(driver.isSettledForTurn(0)).toBe(false)
    expect(updatePlan).toHaveBeenCalledTimes(1)
    expect(nudge).not.toHaveBeenCalled()
    expect(tellUser).not.toHaveBeenCalled()
    release()
    await pending
    await driver.evaluate()
    driver.turnEnded(0)
    await driver.evaluate()
    expect(driver.isSettledForTurn(0)).toBe(false)
    expect(updatePlan).toHaveBeenCalledTimes(1)
    expect(nudge).toHaveBeenCalledTimes(1)
    expect(nudge.mock.calls[0][0]).toContain('s1.1')
    expect(nudge.mock.calls[0][0]).toContain('s2.1')
    expect(tellUser).not.toHaveBeenCalled()
    expect(plan.autoContinues).toBe(1)
    driver.dispose()
    loop.dispose()
  })

  it('recovery cannot pass an approval hold, or revive an obsolete assignment during the plan write',async()=>{
    const {loop,ctx,plan,finish,limits}=fixture()
    plan.steps=[{id:'p1',title:'Review',status:'pending'}]
    loop.command({...draft,step:'p1'})
    loop.reserve(spawn)!.started('agent')
    finish()
    const nudge=vi.fn()
    const driver=new ContinuationDriver({
      kind:'work',sessionLoop:loop,getPlan:ctx.getPlan,updatePlan:async next=>{
        Object.assign(plan,next)
        if(plan.autoContinues===2)loop.command(check)
      },nudge,liveReports:()=>0,pendingInteractions:ctx.pendingInteractions,rateLimited:()=>false,
      stopping:()=>false,orchestratorBusy:()=>false,log:vi.fn(),tellUser:vi.fn(),maxAutoContinues:6
    })
    await driver.evaluate()
    driver.turnEnded(1)
    limits.cards=1
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(1)
    expect(plan.autoContinues).toBe(1)
    limits.cards=0
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(1)
    expect(loop.context()).toContain('accepted')
    driver.dispose()
    loop.dispose()
  })

  it('does not advise acceptance if current evidence conflicts with an earlier specialist version',()=>{
    const {loop,plan,finish}=fixture()
    loop.command({...draft,step:'p1'})
    loop.reserve(spawn)!.started('agent')
    finish()
    plan.steps[0].work={evidence:'conflicting'}
    loop.changed()
    expect(loop.reportHint('agent')).toMatch(/^RECHECK.*evidence changed.*retry/)
    loop.command({action:'retire',id:'s1.1',evidence:'Obsolete'})
    expect(loop.reportHint('agent')).toBeUndefined()
  })

  it('drops obsolete drafts without requiring a fabricated report and preserves any open plan obligations',()=>{
    const {loop,plan,last,finish}=fixture()
    loop.command({...draft,when:'Pending source',step:'p1'})
    const drop={action:'retire',id:'s1.1'}
    expect(loop.command(drop)).toMatch(/^Retired/)
    expect(loop.command(drop)).toMatch(/^Already retired/)
    expect(loop.completionRefusal(true)).toContain('remaining plan')
    expect(plan.steps[0].status).toBe('in_progress')
    expect(last()).toMatchObject({phase:'retired',attempts:0})
    loop.command({...draft,step:'p1'})
    loop.reserve({...spawn,brief:'@specialist s2.1'})!.started('agent')
    finish()
    expect(loop.command({...drop,id:'s2.1'})).toMatch(/^REFUSED.*evidence/)
    expect(loop.command({action:'revise',id:'s2.1',handoff:'Correction'})).toMatch(/^RECHECK.*retry/)
    expect(loop.command({...check,id:'s2.1'})).toMatch(/^Lead accepted/)
    expect(loop.command({...drop,id:'s2.1',evidence:'Changed my mind'})).toMatch(/^REFUSED/)
  })

  it('directs a premature retry to the prerequisite, draft or blocked step without weakening activation gates',async()=>{
    const {loop,call,plan,last,finish}=fixture()
    const condition='PRIVATELY_NAMED_CONDITION'
    await call('specialist',{...draft,step:'p2',when:condition})
    const retry={...check,action:'retry',method:'Unrequested alternative'}
    expect(await call('specialist',retry)).toMatch(/^WAITING s1\.1.*p1.*No retry started/)
    expect(last()).toMatchObject({phase:'preparing',attempts:0,revision:1})
    plan.steps[0].status='done'
    loop.changed()
    const reply=await call('specialist',retry)
    expect(reply).toMatch(/^RECHECK.*draft.*release.*handoff/)
    expect(reply).not.toContain(condition)
    expect(await call('complete_plan',{summary:'Done'})).not.toContain(condition)
    expect(()=>loop.reserve(spawn)).toThrow(/conditional/)
    loop.steer()
    loop.bindInput('New instruction')
    expect(await call('specialist',retry)).toMatch(/^RECHECK.*release/)
    expect(last()).toMatchObject({phase:'blocked',attempts:0,revision:1})
    expect(await call('specialist',{action:'release',id:'s1.1',evidence:'Received',inputLines:[1]})).toContain('s1.2')
    const ticket=loop.reserve({...spawn,brief:'@specialist s1.2'})!
    expect(ticket.brief).not.toContain(retry.method)
    ticket.started('agent')
    finish()
    expect(loop.command({...check,id:'s1.2'})).toMatch(/^Lead accepted/)
  })

  it('cannot replay an accepted observation against a replacement result on the same version',()=>{
    const {loop,last,set,finish}=fixture()
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    finish()
    expect(loop.command(check)).toMatch(/^Lead accepted/)
    set({state:'done',result:'A different report',endedAt:3000})
    expect(last().phase).toBe('checking')
    expect(loop.command(check)).toMatch(/^RECHECK.*fresh observation/)
    expect(loop.command({...check,summary:'A different caption'})).toMatch(/^RECHECK/)
    expect(last().phase).toBe('checking')
    expect(loop.command({...check,evidence:'Reviewed the revised report against its sources'})).toMatch(/^Lead accepted/)
  })

  it.each(['blocked','held','disposed','capped','replaced','card','two cards','pre-registered','source'] as const)(
    'wakes an idle lead exactly once after an unregistered gateway launch fails (%s)',async mode=>{
      const {ctx,loop,plan,last,limits}=fixture()
      plan.steps=[{id:'p1',title:'One',status:'pending'}]
      let fail!:()=>void
      let live=0
      const dispatch=vi.fn((launch:{marker:string})=>new Promise<void>((_,reject)=>{
        if(mode==='pre-registered'){
          const ticket=loop.reserve({...spawn,brief:launch.marker})!
          live=1
          fail=()=>{live=0;ticket.cancel();reject(new Error('first turn rejected'))}
        } else fail=()=>reject(new Error('gateway unavailable'))
      }))
      loop.connect(dispatch)
      const nudge=vi.fn()
      const driver=new ContinuationDriver({
        kind:'work',sessionLoop:loop,getPlan:ctx.getPlan,updatePlan:async next=>{Object.assign(plan,next)},
        nudge,liveReports:()=>live,pendingInteractions:ctx.pendingInteractions,rateLimited:()=>false,
        stopping:()=>false,orchestratorBusy:()=>false,log:vi.fn(),tellUser:vi.fn(),maxAutoContinues:2,delayMs:0
      })
      if(mode==='source'){
        let lookups=0
        ctx.projectMap={lookup:async()=>'',modes:()=>['impact'],clear:()=>{},
          check:async()=>++lookups===1 || new Promise<boolean>(resolve=>{fail=()=>resolve(false)}),
          signatures:()=>['a'.repeat(32)+':'+'b'.repeat(32)]}
        await loop.checkedCommand({...draft,step:'p1',sources:['m1']})
      }else loop.command({...draft,step:'p1'})
      await Promise.resolve()
      expect(fail).toBeTypeOf('function')
      if(mode==='card'||mode==='two cards')limits.cards=2
      await driver.evaluate()
      expect(nudge).not.toHaveBeenCalled()
      expect(driver.isSettledForTurn(0)).toBe(false)
      if(mode==='held') driver.hold()
      if(mode==='disposed') driver.dispose()
      if(mode==='replaced') driver.userMessage()
      if(mode==='capped') plan.autoContinues=2
      if(mode==='card'){limits.cards=0;loop.changed()}
      fail()
      await vi.waitFor(()=>expect(last().phase).toBe('blocked'))
      loop.changed()
      loop.changed()
      if(mode==='two cards'){
        limits.cards=1
        loop.changed()
        expect(driver.isSettledForTurn(0)).toBe(false)
        expect(nudge).not.toHaveBeenCalled()
        limits.cards=0
        loop.changed()
      }
      if(mode==='source') expect(dispatch).not.toHaveBeenCalled()
      if(['blocked','card','two cards','pre-registered','source'].includes(mode)){
        await vi.waitFor(()=>expect(nudge).toHaveBeenCalledTimes(1))
        expect(nudge.mock.calls[0][0]).toMatch(/s1\.1.*blocked/)
        expect(plan.autoContinues).toBe(1)
      }else{
        if(mode!=='replaced')await vi.waitFor(()=>expect(driver.isSettledForTurn(0)).toBe(true))
        expect(nudge).not.toHaveBeenCalled()
      }
      driver.dispose()
      loop.dispose()
    })

  it('does not suggest new specialists for an explicit solo request',async()=>{
    const {ctx,loop,call}=fixture(false,'Work alone. Evaluate these complex interdependent changes.')
    loop.connect(vi.fn())
    ctx.roles[0].effort='low'
    const current=ctx.getPlan
    ctx.getPlan=()=>undefined
    expect(loop.directReview()).toBeUndefined()
    ctx.getPlan=current
    expect(loop.planHint()).toBeUndefined()
    expect(await call('update_plan',{steps:[{id:'p1',status:'done'}]})).not.toContain('specialist prepare')
    loop.dispose()
  })


  it('keeps the plan open for a discrepancy and compares only integrated accepted reports',async()=>{
    const {loop,call,plan,set}=fixture()
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    set({result:'{"units":17,"context":"internal detail"}',state:'done',endedAt:2222})
    expect(loop.command(check)).toMatch(/^Lead accepted/)
    for (const step of plan.steps) step.status='done'
    const close=await call('complete_plan',{summary:'{"units":19}'})
    expect(close).toMatch(/^RECHECK Plan still active.*disagrees with s1\.1/)
    expect(close).not.toMatch(/units|internal detail|17|19/)
    expect(plan.status).toBe('active')
    expect(await call('complete_plan',{summary:'{"units":17}'})).toContain('Plan marked complete')
  })

  it('offers one bounded reviewer count reminder with no extra dispatch or claim of verification',async()=>{
    const {loop,plan,finish,call,snapshots}=fixture(false,'Use two independent reviewers.')
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    finish()
    loop.command(check)
    for (const step of plan.steps) step.status='done'
    const reply=await call('complete_plan',{summary:'Ready'})
    expect(reply).toMatch(/^RECHECK.*request for 2 reviewers/)
    expect(plan.status).toBe('active')
    const qualified=await call('complete_plan',{summary:'Only one review was available.'})
    expect(qualified).toContain('Plan marked complete')
    expect(qualified).toContain('report the gap')
    expect(snapshots.at(-1)?.specialists).toHaveLength(1)
    loop.dispose()
    expect(loop.reviewForClose('test')).toBeUndefined()
  })

  it('keeps coverage tied to the latest instruction and respects a change to solo work or review opt-out',()=>{
    const {loop,ctx,plan,finish}=fixture(false,'Use two separate reviewers.')
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    finish()
    loop.command(check)
    for(const step of plan.steps)step.status='done'
    loop.steer()
    loop.bindInput('Use the revised instructions for all changes.')
    expect(loop.reviewForClose('Ready')?.check).toMatch(/0 of 2.*earlier checks/)
    loop.steer()
    loop.bindInput('Do not use reviewers now.')
    expect(loop.reviewForClose('Ready')?.check).toBeUndefined()
    ctx.project.reviewPolicy='never'
    expect(loop.reviewForClose('Ready')).toBeUndefined()
  })

  it('skips duplicate lead turns during provider registration but still launches independent work',async()=>{
    const {loop,ctx,plan,finish}=fixture()
    plan.steps=[{id:'p1',title:'First',status:'pending'}]
    loop.command({...draft,step:'p1'})
    const ticket=loop.reserve(spawn)!
    const nudge=vi.fn()
    const driver=new ContinuationDriver({
      kind:'work',sessionLoop:loop,getPlan:ctx.getPlan,updatePlan:async next=>{Object.assign(plan,next)},
      nudge,liveReports:()=>0,pendingInteractions:ctx.pendingInteractions,rateLimited:()=>false,
      stopping:()=>false,orchestratorBusy:()=>false,log:vi.fn(),tellUser:vi.fn(),maxAutoContinues:4,
      slots:()=>({free:1,limit:2}),ownRoles:()=>['lead']
    })
    expect(loop.handoffPending()).toBe(true)
    await driver.evaluate()
    await driver.evaluate()
    expect(nudge).not.toHaveBeenCalled()
    expect(plan.autoContinues).toBe(0)
    plan.steps.push({id:'p2',title:'Second',status:'pending',staff:{role:'engineer'}})
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(1)
    expect(nudge.mock.calls[0][0]).toContain('p2')
    ticket.started('agent')
    finish()
    expect(loop.handoffPending()).toBe(false)
    await driver.evaluate()
    expect(nudge.mock.calls.at(-1)?.[0]).toContain('s1.1')
    driver.dispose()
    loop.dispose()
  })

  it('accepts after an unrelated update during a source read but never after a changed prerequisite',async()=>{
    for(const relevant of [true,false]){
      const {ctx,loop,plan,finish,call,last}=fixture()
      plan.steps[0].status='done'
      plan.steps.push({id:'p3',title:'Other work',status:'pending'})
      const signature='a'.repeat(32)+':'+'b'.repeat(32)
      ctx.projectMap={lookup:async()=>'',modes:()=>['impact'],clear:()=>{},check:async()=>true,signatures:()=>[signature]}
      await call('specialist',{...draft,step:'p2',sources:['m1']})
      loop.reserve(spawn)!.started('agent')
      finish()
      let release!:()=>void
      ctx.projectMap.check=()=>new Promise<boolean>(resolve=>{ release=()=>resolve(true) })
      const response=call('specialist',check)
      plan.updatedAt++
      plan.autoContinues++
      plan.steps[relevant?0:2].note='Updated'
      loop.changed()
      release()
      expect(await response).toMatch(relevant?/^REFUSED/:/^Lead accepted/)
      expect(last().phase).toBe(relevant?'checking':'accepted')
    }
  })


  it('waits on a slow gateway, rejects early evidence, and accepts exactly once after integration', async () => {
    const { loop, call, plan, snapshots, last, set, finish } = fixture()
    await call('specialist', { ...draft, step:'p1' })
    const ticket = loop.reserve(spawn)!
    expect(await call('specialist', check)).toMatch(/^WAITING s1\.1 is starting.*Nothing was accepted/)
    expect(await call('complete_plan', {summary:'finished'})).toMatch(/^WAITING/)
    expect(plan.status).toBe('active')
    ticket.started('agent')
    set({})
    for (const action of ['retry','revise','accept','retire','release']) {
      expect(await call('specialist',{...check, action})).toMatch(/^WAITING s1\.1/)
    }
    expect(await call('specialist', { ...draft, step:'p1' })).toMatch(/^WAITING s1\.1/)
    expect(await call('specialist',{...check, id:'s1.2'})).toMatch(/^REFUSED/)
    expect(await call('specialist',{...check, evidence:'private-key'})).toMatch(/^REFUSED/)
    expect(await call('specialist',check,{agentId:'sub'})).toMatch(/^REFUSED/)
    set({state:'done',result:'Pending',worktree:{status:'review',path:'/tmp',branch:'example'}})
    expect(await call('specialist',check)).toMatch(/^WAITING s1\.1 is awaiting integration/)
    expect(last()).toMatchObject({phase:'running',attempts:1,revision:1})
    expect(snapshots.at(-1)?.methods).toBe(0)
    finish()
    expect(last().phase).toBe('checking')
    expect(snapshots.at(-1)?.methods).toBe(0)
    const current = { ...check,evidence:'Fresh result checked after delivery' }
    expect(await call('specialist',current)).toMatch(/^Lead accepted/)
    expect(await call('specialist',current)).toMatch(/^Already accepted/)
    expect(await call('specialist',check)).toMatch(/^REFUSED/)
    expect(last()).toMatchObject({phase:'accepted',attempts:1,revision:1})
    expect(snapshots.at(-1)?.specialists).toHaveLength(1)
    expect(snapshots.at(-1)?.methods).toBe(1)
  })

  it('does not launch or reread a mapped source to service an early check', async () => {
    const {loop,call,ctx,set,finish,last}=fixture()
    const checked=vi.fn(async()=>true)
    ctx.projectMap={lookup:async()=>'',modes:()=>['impact'],clear:()=>{},check:checked,
      signatures:()=>['a'.repeat(32)+':'+'b'.repeat(32)]}
    await call('specialist',{...draft,sources:['m1']})
    loop.reserve(spawn)!.started('agent')
    set({})
    checked.mockClear()
    expect(await call('specialist',check)).toMatch(/^WAITING/)
    expect(checked).not.toHaveBeenCalled()
    finish()
    checked.mockResolvedValue(false)
    expect(await call('specialist',check)).toMatch(/^REFUSED.*refresh/)
    expect(last().phase).toBe('checking')
    checked.mockResolvedValue(true)
    expect(await call('specialist',check)).toMatch(/^RECHECK.*fresh observation/)
    expect(await call('specialist',{...check,evidence:'Checked after the current result arrived'})).toMatch(/^Lead accepted/)
    expect(checked).toHaveBeenCalledTimes(3)
  })

  it('replays a release receipt without authorizing another launch or changing versions', async () => {
    const {loop,call,last,finish}=fixture()
    const create={...draft,when:'Once new figures arrive'}
    expect(await call('specialist',create)).toContain('s1.1')
    expect(await call('specialist',create)).toMatch(/^Already recorded.*s1\.1/)
    const release={action:'release', id:'s1.1', handoff:'Confirmed figures',evidence:'Inputs arrived'}
    expect(await call('specialist',release)).toContain('s1.2')
    expect(await call('specialist',release)).toMatch(/^Already recorded.*s1\.2/)
    expect(await call('specialist',{ ...release, handoff:'Different figures' })).toMatch(/^REFUSED/)
    loop.reserve({...spawn,brief:'@specialist s1.2'})!.started('agent')
    expect(await call('specialist',release)).toMatch(/^WAITING s1\.2/)
    finish()
    expect(await call('specialist',release)).toContain('checking')
    expect(last()).toMatchObject({phase:'checking',revision:2,attempts:1})
    expect(await call('specialist',{...check,id:'s1.2'})).toMatch(/^Lead accepted/)
  })

  it('routes only a facts-only revision to a working specialist through the guarded live channel',async()=>{
    const {loop,call,last,set,finish}=fixture()
    const guide=vi.fn(async(_id:string,_msg:string,current:()=>boolean)=>{expect(current()).toBe(true)})
    loop.connect(async launch=>{
      loop.reserve({...spawn,brief:launch.marker})!.started('agent')
      set({})
    },guide)
    await call('specialist',draft)
    await vi.waitFor(()=>expect(last().phase).toBe('running'))
    const revise={action:'revise',id:'s1.1',handoff:'The amended source is now available.'}
    expect(await call('specialist',{...revise,tier:'deep'})).toMatch(/^WAITING/)
    expect(await call('specialist',{...revise,method:'Change the procedure'})).toMatch(/^WAITING/)
    expect(await call('specialist',{...revise,handoff:'private-key'})).toMatch(/^REFUSED/)
    expect(guide).not.toHaveBeenCalled()
    expect(await call('specialist',revise)).toContain('Sent to the active worker')
    expect(guide.mock.calls[0][0]).toBe('agent')
    expect(guide.mock.calls[0][1]).toContain(revise.handoff)
    expect(last()).toMatchObject({phase:'running',revision:1,attempts:1})
    finish()
    expect(await call('specialist',check)).toMatch(/^Lead accepted/)
    expect(guide).toHaveBeenCalledTimes(1)
    loop.dispose()
  })

  it('keeps the original ticket across progress and equivalent graph serialization, including an asynchronous reservation',()=>{
    const {plan,loop,finish,last}=fixture()
    plan.steps[0].status='done'
    plan.steps.push({id:'p3',title:'Independent inputs',status:'done'})
    plan.steps[1].after=['p1','p3']
    plan.steps[1].paths=['a','b']
    loop.command({...draft,step:'p2'})
    const ticket=loop.reserve(spawn)!
    plan.steps[1]={...plan.steps[1],status:'in_progress',paths:['b','a'],after:['p3','p1'],
      staff:{effort:'low',tier:'fast',role:'engineer'},work:{minutes:9,focus:true}}
    loop.changed()
    expect(ticket.current()).toBe(true)
    ticket.started('agent')
    plan.steps[1].after=['p1','p3']
    plan.steps[1].paths=['a','b']
    loop.changed()
    finish()
    expect(loop.command(check)).toMatch(/^Lead accepted/)
    expect(last().attempts).toBe(1)
    plan.steps[1].paths=['a','c']
    loop.changed()
    expect(loop.command(check)).toMatch(/^RECHECK.*Retire/)
    expect(last().phase).toBe('checking')
  })

  it('latches changed inputs, requests a fresh check once and lets a corrected attempt recover without tier escalation',()=>{
    const {plan,loop,last,finish,snapshots}=fixture(true)
    plan.steps[0].status='done'
    delete plan.steps[1].staff
    loop.command({...draft,step:'p2',tier:undefined,effort:undefined,complexity:'simple',handoff:'Input A'})
    loop.reserve(spawn)!.started('agent')
    finish()
    loop.delivered(loop.next()!.key)
    plan.steps[0].note='Input B'
    loop.changed()
    plan.steps[1].status='done'
    const next=loop.next()!
    expect(next.text).toMatch(/RECHECK s1\.1.*Reopen p2.*retry/)
    loop.delivered(next.key)
    expect(loop.next()).toBeUndefined()
    expect(loop.command(check)).toMatch(/^RECHECK.*Nothing was accepted/)
    expect(loop.completionRefusal(true)).toMatch(/^RECHECK/)
    expect(snapshots.at(-1)?.methods).toBe(0)
    plan.steps[1].status='in_progress'
    loop.changed()
    const retry={...check,action:'retry',evidence:'Incorrect result after a source correction',handoff:'Input B'}
    expect(loop.command(retry)).toContain('s1.2')
    expect(last()).toMatchObject({phase:'retry',complexity:'simple',tier:'fast',effort:'low'})
    loop.reserve({...spawn,brief:'@specialist s1.2'})!.started('replacement')
    finish('replacement')
    expect(loop.command({...check,id:'s1.2'})).toMatch(/^Lead accepted/)
    expect(last()).toMatchObject({phase:'accepted',revision:2,attempts:2})
  })

  it.each(['goal','title','paths'] as const)('never inherits a prior estimate across a replaced %s with the same step ID',edit=>{
    const {loop,last,plan}=fixture(true)
    plan.steps=[{id:'p1',title:'One work item',status:'pending'}]
    loop.command({...draft,step:'p1',objective:'Read the row',check:'Return the label',
      complexity:'simple',tier:undefined,effort:undefined,when:'On confirmation'})
    expect(last().tier).toBe('fast')
    if(edit==='goal') plan.goal='A different project outcome'
    if(edit==='title') plan.steps[0].title='A different item'
    if(edit==='paths') plan.steps[0].paths=['other']
    loop.changed()
    expect(last().phase).toBe('blocked')
    expect(loop.command({action:'revise',id:'s1.1',handoff:'New row'})).toContain('s1.2')
    expect(last().complexity).toBeUndefined()
    expect(last().tier).toBe('deep')
  })

  it('keeps a deliberate estimate when a routine handoff adds facts but no new difficulty signal',()=>{
    const {loop,last}=fixture(true)
    loop.command({...draft,objective:'Read the row',check:'Return the label',complexity:'simple',
      tier:undefined,effort:undefined,when:'The row is available'})
    expect(last()).toMatchObject({complexity:'simple',tier:'fast',effort:'low'})
    expect(loop.command({action:'revise',id:'s1.1',handoff:'New row expected'})).toContain('s1.2')
    const result=loop.command({action:'release',id:'s1.2',handoff:'Label 3',evidence:'Row available'})
    expect(result).toContain('s1.3')
    expect(last()).toMatchObject({complexity:'simple',tier:'fast',effort:'low'})
    expect(loop.reserve({...spawn,brief:'@specialist s1.3'})).toMatchObject({tier:'fast',effort:'low'})
  })

  it('prefers a real change in the evidence and forgets a prior estimate when the objective changes',()=>{
    const {loop,last}=fixture(true)
    loop.command({...draft,objective:'Read the row',check:'Return the label',complexity:'simple',
      tier:undefined,effort:undefined,when:'The row is available'})
    loop.command({action:'revise',id:'s1.1',handoff:'Apply the sequence of state transitions in order.'})
    expect(last()).toMatchObject({complexity:'complex',tier:'everyday',effort:'high'})
    loop.command({action:'revise',id:'s1.2',objective:'A new question',handoff:'New evidence'})
    expect(last().complexity).toBeUndefined()
    expect(last().tier).toBe('deep')
  })

  it('recognizes interacting state in a fresh handoff, then sizes the narrower remaining task',()=>{
    const {loop,last,plan}=fixture(true)
    plan.steps[0].status='done'
    delete plan.steps[1].staff
    const task={...draft,step:'p2',tier:undefined,effort:undefined,objective:'Find the final label',
      check:'Report its exact value',complexity:'simple',when:'On receipt'}
    loop.command(task)
    expect(last()).toMatchObject({complexity:'simple',tier:'fast'})
    loop.command({action:'revise',id:'s1.1',complexity:'simple',
      handoff:'Apply the state transitions in order. Each update can reverse a previous change.'})
    expect(last()).toMatchObject({complexity:'complex',tier:'everyday',effort:'high'})
    plan.steps[1].work={evidence:'narrowed'}
    loop.changed()
    expect(last()).toMatchObject({complexity:'simple',tier:'fast',effort:'low'})
  })
  it('tells the lead once to replace superseded checks without leaking message content',()=>{
    const {loop}=fixture(true)
    loop.command({...draft,when:'When the inputs arrive'})
    loop.steer()
    expect(loop.planHint()).toBeUndefined()
    loop.bindInput('Updated secret facts')
    const hint=loop.planHint()
    expect(hint).toContain('superseded inputs')
    expect(hint).not.toContain('secret facts')
    expect(loop.planHint()).toBeUndefined()
  })

  it('does not treat a priced deep run as a reference for an unmeasured everyday worker',()=>{
    const {loop,set,snapshots}=fixture(true)
    for(const [id,tier,effort,model,cost] of [
      ['s1','deep','high','service/expert',0.03],['s2','fast','low','service/lookup-1',0.01]
    ] as const){
      loop.command({...draft,tier,effort,complexity:'standard',objective:'Prepare result '+id})
      const ticket=loop.reserve({...spawn,brief:'@specialist '+id+'.1'})!
      ticket.started(id)
      set({id,state:'done',model,result:'Verified',usage:{...emptyAgentUsage(),costUsd:cost,costSource:'computed'}})
      expect(loop.command({...check,id:id+'.1'})).toContain('accepted')
    }
    loop.command({...draft,tier:undefined,effort:undefined,complexity:'standard',objective:'Prepare another result',reuse:'s1'})
    const unpriced=loop.reserve({...spawn,brief:'@specialist s3.1'})!
    expect(unpriced).toMatchObject({tier:'everyday',effort:'medium'})
    expect(snapshots.at(-1)?.specialists[2].staffedFrom).toBeUndefined()
    unpriced.cancel()
  })

  it('can discover an unplanned successor when all known steps are already running',()=>{
    const {loop,plan,set}=fixture()
    for(const step of plan.steps)step.status='in_progress'
    set({id:'a'})
    set({id:'b'})
    const first=loop.next()!
    expect(first.text).toContain('not in the plan yet')
    loop.delivered(first.key)
    expect(loop.next()).toBeUndefined()
    plan.steps[0].work={minutes:4}
    expect(loop.next()).toBeUndefined()
    loop.command({...draft,after:['p1','p2'],when:'Only if both results show impact.'})
    expect(loop.next()).toBeUndefined()
    expect(plan.steps.length).toBe(2)
    expect(loop.context()).toContain('preparing')
  })

  it('does not carry provisional facts onto a different pending step',()=>{
    const {loop,plan,last}=fixture(true)
    plan.steps[0].status='done'
    plan.steps[1].work={evidence:'pending'}
    loop.command({...draft,when:'After review',handoff:'Provisional'})
    const release={action:'release',id:'s1.1',step:'p2',evidence:'New decision received'}
    expect(loop.command(release)).toMatch(/^REFUSED.*confirmed facts/)
    expect(last().revision).toBe(1)
    expect(loop.command({...release,handoff:'Use the signed decision'})).toContain('s1.2')
  })

  it('latches a reopened pending input even if the final plan matches its values at reservation',()=>{
    const {loop,plan,last}=fixture(true)
    plan.steps[0].status='done'
    plan.steps[1].work={evidence:'pending'}
    loop.command({...draft,step:'p2'})
    loop.command({action:'release',id:'s1.1',handoff:'Updated',evidence:'Confirmed'})
    const ticket=loop.reserve({...spawn,brief:'@specialist s1.2'})!
    expect(ticket.current()).toBe(true)
    plan.steps[1].work.evidence='confirmed'
    loop.changed()
    plan.steps[1].work.evidence='pending'
    loop.changed()
    expect(ticket.current()).toBe(false)
    ticket.cancel()
    expect(last()).toMatchObject({phase:'ready',conditional:true,attempts:0})
    expect(()=>loop.reserve({...spawn,brief:'@specialist s1.2'})).toThrow(/conditional/)
  })

  it.each(['another','reopened','reserved'] as const)('requires fresh release for a %s promised input',state=>{
    const {loop,plan,last}=fixture(true)
    plan.steps[0].status='done'
    plan.steps[1].work={evidence:'pending'}
    loop.command({...draft,step:'p2'})
    expect(last().conditional).toBe(true)
    const update={action:'release',evidence:'Received',handoff:'Verified input'}
    expect(loop.command({...update,id:'s1.1'})).toContain('s1.2')
    expect(last().conditional).toBeUndefined()
    const first=state==='reserved'?loop.reserve({...spawn,brief:'@specialist s1.2'}):undefined
    if(state==='reopened'){
      plan.steps[1].work.evidence='confirmed'
      loop.changed()
      plan.steps[1].work.evidence='pending'
    }else plan.steps[0].work={evidence:'pending'}
    loop.changed()
    if(first){
      expect(first.current()).toBe(false)
      first.cancel()
    }
    expect(last().conditional).toBe(true)
    expect(()=>loop.reserve({...spawn,brief:'@specialist s1.2'})).toThrow(/conditional/)
    expect(loop.command({...update,id:'s1.2',handoff:'Both inputs verified'})).toContain('s1.3')
    expect(loop.reserve({...spawn,brief:'@specialist s1.3'})?.current()).toBe(true)
  })

  it('waits without nudging, and never turns a provisional handoff into the final one',()=>{
    const {loop,plan,last}=fixture(true)
    plan.steps[0].status='done'
    plan.steps[1].work={evidence:'pending'}
    loop.command({...draft,step:'p2',handoff:'Provisional number'})
    expect(loop.next()).toBeUndefined()
    plan.steps[1].work.evidence='confirmed'
    loop.changed()
    expect(loop.next()?.text).toContain('release')
    const release={action:'release',id:'s1.1',evidence:'Final decision received'}
    expect(loop.command(release)).toMatch(/^REFUSED.*confirmed facts/)
    expect(last().conditional).toBe(true)
    expect(loop.command({...release,handoff:'Final number'})).toContain('s1.2')
    const brief=loop.reserve({...spawn,brief:'@specialist s1.2'})!.brief
    expect(brief).toContain('Final number')
    expect(brief).not.toContain('Provisional number')
  })

  it('does not dispatch or block a new condition during the asynchronous evidence check',async()=>{
    const {loop,plan,last,ctx,limits,record}=fixture(true)
    plan.steps[0].status='done'
    limits.cards=1
    ctx.projectMap={lookup:async()=>'',clear:()=>{},modes:()=>['find'],check:async()=>true,
      signatures:()=>['a'.repeat(32)+':'+'b'.repeat(32)]}
    const dispatch=vi.fn(async (launch:{marker:string})=>{
      const ticket=loop.reserve({...spawn,brief:launch.marker})!
      record.agents.agent=worker()
      ticket.started('agent')
    })
    loop.connect(dispatch)
    await loop.checkedCommand({...draft,step:'p2',sources:['m1']})
    let done!:(ok:boolean)=>void
    const read=new Promise<boolean>(resolve=>{done=resolve})
    ctx.projectMap.check=vi.fn(()=>read)
    limits.cards=0
    loop.changed()
    await vi.waitFor(()=>expect(ctx.projectMap!.check).toHaveBeenCalledTimes(1))
    plan.steps[1].work={evidence:'pending'}
    loop.changed()
    done(true)
    await new Promise(resolve=>setTimeout(resolve,0))
    expect(dispatch).not.toHaveBeenCalled()
    expect(last()).toMatchObject({phase:'ready',conditional:true,attempts:0})
    const result=await loop.checkedCommand({action:'release',id:'s1.1',evidence:'Now received',handoff:'Verified facts'})
    expect(result).toContain('s1.2')
    await vi.waitFor(()=>expect(last().phase).toBe('running'))
    expect(dispatch).toHaveBeenCalledOnce()
    loop.dispose()
  })

  it('prepares a reversible draft behind a promised input but keeps independent work moving',async()=>{
    const {loop,ctx,plan,last,record}=fixture(true)
    ctx.project.maxConcurrentSubagents=1
    plan.steps=[{id:'p1',title:'Draft',status:'pending',work:{focus:true,evidence:'pending'}},
      {id:'p2',title:'Known check',status:'pending'}]
    const started:string[]=[]
    loop.connect(async launch=>{
      const ticket=loop.reserve({...spawn,brief:launch.marker})!
      const id=ticket.stepId!
      record.agents[id]=worker({id})
      started.push(id)
      ticket.started(id)
    })
    loop.command({...draft,step:'p1'})
    loop.command({...draft,step:'p2',objective:'Check known facts'})
    await vi.waitFor(()=>expect(started).toEqual(['p2']))
    expect(last()).toMatchObject({conditional:true,attempts:0})
    plan.steps[0].work={evidence:'confirmed'}
    record.agents.p2.state='done'
    loop.changed()
    await Promise.resolve()
    expect(started).toEqual(['p2'])
    expect(loop.command({action:'release',id:'s1.1'})).toMatch(/^REFUSED/)
    expect(loop.command({action:'release',id:'s1.1',evidence:'Confirmed',handoff:'Use the current value'})).toContain('s1.2')
    await vi.waitFor(()=>expect(started).toEqual(['p2','p1']))
    loop.dispose()
  })

  it('a pending input does not erase an implicit write conflict, even with release evidence',()=>{
    const {loop,plan,last}=fixture(true)
    plan.steps=[{id:'p1',title:'Draft',paths:['out'],status:'pending'},
      {id:'p2',title:'Review',paths:['out/summary'],status:'pending',work:{evidence:'pending'}}]
    loop.command({...draft,step:'p2'})
    expect(last()).toMatchObject({phase:'preparing',waitingOn:['p1'],conditional:true})
    const release={action:'release',id:'s1.1',evidence:'Now available',handoff:'New facts'}
    expect(loop.command(release)).toMatch(/^REFUSED/)
    plan.steps[0].status='done'
    loop.changed()
    expect(loop.command(release)).toContain('s1.2')
    expect(loop.reserve({...spawn,brief:'@specialist s1.2'})?.brief).toContain('New facts')
  })

  it.each([true,false])('difficulty and timing do not unpin step staffing (initial focus %s)',focused=>{
    const {loop,plan,last}=fixture(true)
    plan.steps[0].status='done'
    if(focused)plan.steps[1].work={focus:true}
    loop.command({...draft,step:'p2',tier:undefined,effort:undefined,complexity:'critical'})
    expect(last()).toMatchObject({tier:'fast',effort:'low'})
    plan.steps[1].work={focus:!focused,evidence:'conflicting'}
    loop.changed()
    expect(loop.reserve(spawn)).toMatchObject({tier:'fast',effort:'low'})
  })

  it('holds the learned duration across reservation without a self-preemption loop',async()=>{
    const history:LearningSnapshot={entries:[],policy:{mode:'adaptive',autonomy:'guided',shareStats:false},shared:0,lessons:[]}
    const {loop,ctx,plan,limits,record}=fixture(true,'Prioritize the active decision',history)
    ctx.project.maxConcurrentSubagents=1
    const now=Date.now()
    plan.steps=[
      {id:'p1',title:'One',status:'pending',work:{dueAt:now+900_000,minutes:5}},
      {id:'p2',title:'Two',status:'pending',work:{dueAt:now+1080_000}}]
    const memo=chooseProcedure({ctx,role:ctx.roles[1],route,history,objective:draft.objective,check:draft.check,
      complexity:'standard',anchors:[],modes:[],revised:false}).record
    for(let n=0;n<3;n++)history.entries.push({roleId:'r-eng',connection:route.connection,model:'service/writer-a',
      tier:'everyday',effort:'medium',outcome:'passed',agents:1,interventions:0,retries:0,at:now-n,
      runId:'old-'+n,task:classifyTask(draft.objective),memory:{...memo,result:'accepted'},goal:'balanced',duration:600_000})
    limits.cards=1
    const attempts:Array<[string|undefined,boolean]>=[]
    loop.connect(async launch=>{
      const ticket=loop.reserve({...spawn,brief:launch.marker})!
      attempts.push([ticket.stepId,ticket.current()])
      if (attempts.length>1 || !ticket.current()) {
        limits.available=false
        ticket.cancel()
        return
      }
      record.agents.agent=worker()
      ticket.started('agent')
    })
    loop.command({...draft,step:'p1',objective:'Other routine work'})
    loop.command({...draft,step:'p2',tier:undefined,effort:undefined,complexity:'standard'})
    limits.cards=0
    loop.changed()
    await vi.waitFor(()=>expect(attempts).toEqual([['p2',true]]))
    loop.dispose()
  })

  it('keeps the draft waiting if a dependency appears during an evidence read',async()=>{
    const {ctx,loop,plan,limits,last,record}=fixture(true)
    plan.steps=[{id:'p1',title:'New input',status:'pending'},{id:'p2',title:'Work',status:'pending'}]
    limits.cards=1
    ctx.projectMap={lookup:async()=>'',clear:()=>{},modes:()=>['find'],check:async()=>true,
      signatures:()=>['a'.repeat(32)+':'+'b'.repeat(32)]}
    const calls:string[]=[]
    loop.connect(async launch=>{
      calls.push(launch.name)
      const ticket=loop.reserve({...spawn,brief:launch.marker})!
      record.agents.agent=worker()
      ticket.started('agent')
    })
    await loop.checkedCommand({...draft,step:'p2',sources:['m1']})
    let done!:(ok:boolean)=>void
    const read=new Promise<boolean>(resolve=>{done=resolve})
    ctx.projectMap.check=vi.fn(()=>read)
    limits.cards=0
    loop.changed()
    await vi.waitFor(()=>expect(ctx.projectMap!.check).toHaveBeenCalledTimes(1))
    plan.steps[1].after=['p1']
    loop.changed()
    done(true)
    await new Promise(resolve=>setTimeout(resolve,0))
    expect(last()).toMatchObject({phase:'preparing',waitingOn:['p1']})
    expect(calls).toEqual([])
    plan.steps[0].status='done'
    loop.changed()
    await vi.waitFor(()=>expect(last().phase).toBe('running'))
    expect(calls).toHaveLength(1)
    loop.dispose()
  })

  it('releases a conditional draft on a new decision only with fresh authorized inputs',()=>{
    const {loop,last}=fixture(true,'Original decision')
    loop.command({...draft,when:'After the decision',inputLines:[1]})
    expect(last().conditional).toBe(true)
    loop.steer()
    const release={action:'release',id:'s1.1',evidence:'The decision arrived'}
    expect(loop.command({...release,handoff:'Not delivered'})).toMatch(/^REFUSED/)
    loop.bindInput('Updated decision')
    expect(loop.command(release)).toMatch(/^REFUSED/)
    expect(()=>loop.reserve(spawn)).toThrow()
    expect(loop.command({...release,inputLines:[1]})).toContain('s1.2')
    const ticket=loop.reserve({...spawn,brief:'@specialist s1.2'})!
    expect(ticket.brief).toContain('Updated decision')
    expect(ticket.brief).not.toContain('Original decision')
  })

  it('cannot release a steered draft around an outstanding or replaced dependency',()=>{
    const {loop,plan}=fixture(true,'Initial data')
    loop.command({...draft,when:'On decision',after:['p1']})
    loop.steer()
    loop.bindInput('New target')
    const release={action:'release',id:'s1.1',evidence:'Decision received',handoff:'Use new target'}
    expect(loop.command(release)).toMatch(/^REFUSED/)
    plan.steps[0].status='done'
    plan.steps[0].title='Changed source'
    expect(loop.command(release)).toMatch(/^REFUSED/)
    expect(()=>loop.reserve(spawn)).toThrow()
  })

  it('follows dependency-only changes before starting while retaining explicit prerequisites',()=>{
    const {loop,plan,last}=fixture(true)
    plan.steps=[{id:'p1',title:'Source',status:'pending'},{id:'p2',title:'Check',status:'pending'},
      {id:'p3',title:'Review',status:'pending'}]
    loop.command({...draft,step:'p3',after:['p1']})
    plan.steps[2].after=['p2']
    loop.changed()
    expect(last()).toMatchObject({phase:'preparing',waitingOn:['p2','p1'],revision:1,attempts:0})
    plan.steps[2].after=[]
    loop.changed()
    expect(last()).toMatchObject({phase:'preparing',waitingOn:['p1']})
    plan.steps[0].status='done'
    loop.changed()
    expect(last().phase).toBe('ready')
    plan.steps[2].title='An unrelated scope'
    loop.changed()
    expect(last().phase).toBe('blocked')
  })

  it('a plan edit cannot discard already-consumed evidence without review',()=>{
    const {loop,plan,last}=fixture()
    plan.steps[0].status='done'
    loop.command({...draft,step:'p2'})
    plan.steps[1].after=[]
    loop.changed()
    expect(last().phase).toBe('blocked')
  })

  it('uses a newer specialist estimate until the plan supplies a new assessment',()=>{
    const {loop,plan,last}=fixture(true)
    plan.steps[0].status='done'
    delete plan.steps[1].staff
    plan.steps[1].work={complexity:'simple'}
    loop.command({...draft,step:'p2',complexity:'complex',tier:undefined,effort:undefined})
    expect(last()).toMatchObject({complexity:'complex',tier:'everyday',effort:'high'})
    plan.steps[1].work.focus=true
    loop.changed()
    expect(last().effort).toBe('high')
    plan.steps[1].work.complexity='standard'
    loop.changed()
    expect(last()).toMatchObject({complexity:'standard',tier:'everyday',effort:'medium'})
  })

  it.each(['focus','deadline'] as const)('returns a reserved slot to a new %s winner before provider start', async signal=>{
    const {loop,plan,ctx,record,limits,snapshots}=fixture(true)
    ctx.project.maxConcurrentSubagents=1
    plan.steps=[{id:'p1',title:'First',status:'pending'},{id:'p2',title:'Second',status:'pending'}]
    limits.cards=1
    const offered:string[]=[]
    let resume!:()=>void
    let stillCurrent:boolean|undefined
    const pause=new Promise<void>(go=>{resume=go})
    loop.connect(async launch=>{
      const ticket=loop.reserve({...spawn,brief:launch.marker})!
      offered.push(ticket.stepId!)
      if (offered.length===1) {
        await pause
        stillCurrent=ticket.current()
        if (!stillCurrent) { ticket.cancel(); return }
      }
      record.agents.agent=worker()
      ticket.started('agent')
    })
    loop.command({...draft,step:'p1'})
    loop.command({...draft,step:'p2',objective:'New goal'})
    limits.cards=0
    loop.changed()
    await vi.waitFor(()=>expect(offered).toEqual(['p1']))
    plan.steps[1].work=signal==='focus'?{focus:true}:{dueAt:Date.now()+30_000}
    loop.changed()
    resume()
    await vi.waitFor(()=>expect(stillCurrent).toBe(false))
    await vi.waitFor(()=>expect(offered).toEqual(['p1','p2']))
    const [old,current]=snapshots.at(-1)!.specialists
    expect(old).toMatchObject({phase:'ready',attempts:0})
    expect(current).toMatchObject({phase:'running',attempts:1,priorityReason:signal})
    loop.dispose()
  })

  it.each(['missing','conflicting'] as const)('a %s prerequisite overrides the old local confirmation at every boundary',adverse=>{
    for(const phase of ['starting','running','accepted']){
      const {plan,loop,last,finish}=fixture(true)
      plan.steps[0].status='done'
      plan.steps[1].work={evidence:'confirmed'}
      loop.command({...draft,step:'p2'})
      const t=loop.reserve(spawn)!
      if(phase!=='starting')t.started('agent')
      if(phase==='accepted'){
        finish()
        expect(loop.command(check)).toContain('accepted')
      }
      plan.steps[0].work={evidence:adverse}
      loop.changed()
      if(phase==='starting'){
        expect(t.current()).toBe(false)
        t.cancel()
        expect(last()).toMatchObject({phase:'ready',attempts:0})
      }else{
        if(phase==='running')finish()
        expect(last().phase).toBe('checking')
        expect(loop.command(check)).toMatch(/^RECHECK s1\.1.*evidence changed.*Nothing was accepted/)
        expect(loop.command({...draft,objective:'More work',reuse:'s1'})).toMatch(/^REFUSED/)
      }
      loop.dispose()
    }
  })

  it('never spends another review turn on the same set when only order changes',()=>{
    const {plan,loop,finish}=fixture(true)
    plan.steps=[{id:'p1',title:'One',status:'pending'},{id:'p2',title:'Two',status:'pending'}]
    for (const n of [1,2]){
      loop.command({...draft,step:'p'+n,objective:'Check '+n})
      loop.reserve({...spawn,brief:'@specialist s'+n+'.1'})!.started('a'+n)
      finish('a'+n)
    }
    const offered=loop.next()!
    expect(offered.text).toContain('s2.1')
    loop.delivered(offered.key)
    plan.steps[1].work={focus:true}
    expect(loop.next()).toBeUndefined()
    loop.command(check)
    expect(loop.next()?.text).toContain('s2.1')
  })

  it('reassesses remaining work and the bound procedure without replacing a draft', () => {
    const history: LearningSnapshot = {entries:[],policy:{mode:'adaptive',autonomy:'guided',shareStats:false},shared:0,lessons:[]}
    const { loop, plan, last, finish } = fixture(true, 'Review the findings', history)
    const target = plan.steps[1]
    delete target.staff
    loop.command({...draft, step:'p2', tier:undefined, effort:undefined, complexity:'simple'})
    expect(last()).toMatchObject({phase:'preparing', tier:'fast', effort:'low'})
    target.work = {evidence:'conflicting'}
    loop.changed()
    expect(last()).toMatchObject({adjustment:'conflict', complexity:'complex', tier:'everyday', effort:'high'})
    target.work = {evidence:'confirmed', impact:'high'}
    loop.changed()
    expect(last()).toMatchObject({adjustment:'verified', complexity:'simple', tier:'fast', effort:'low', revision:1})
    plan.steps[0].status = 'done'
    const ticket = loop.reserve(spawn)!
    expect(ticket.brief).toContain('Cross-check')
    ticket.started('agent')
    finish()
    expect(loop.command(check)).toContain('accepted')
    loop.dispose()
    expect(loop.experience('agent')).toMatchObject({complexity:'simple',result:'accepted'})
  })

  it('keeps a useful worker running but rejects stale acceptance if the inputs start to disagree', () => {
    const {loop,plan,set,finish,last} = fixture(true)
    plan.steps[0].status='done'
    loop.command({...draft,step:'p2'})
    loop.reserve(spawn)!.started('agent')
    set({model:'service/lookup-1'})
    plan.steps[1].work={focus:true,minutes:12}
    loop.changed()
    expect(last()).toMatchObject({phase:'running',tier:'fast',attempts:1})
    finish()
    expect(loop.command(check)).toContain('accepted')
    plan.steps[1].work.evidence='conflicting'
    loop.changed()
    expect(last()).toMatchObject({phase:'checking',attempts:1})
    expect(loop.command(check)).toMatch(/^RECHECK s1\.1.*evidence changed.*retry/)
  })

  it('refreshes a reservation before start, without consuming a second attempt or dropping pins', () => {
    const {loop,plan,last} = fixture(true)
    plan.steps[0].status='done'
    delete plan.steps[1].staff
    loop.command({...draft,step:'p2',tier:undefined,effort:undefined,complexity:'simple'})
    const first=loop.reserve(spawn)!
    plan.steps[1].work={evidence:'conflicting'}
    loop.changed()
    expect(first.current()).toBe(false)
    first.cancel()
    expect(last()).toMatchObject({phase:'ready',tier:'everyday',effort:'high',attempts:0})
    const second=loop.reserve(spawn)!
    first.started('stale')
    expect(second.current()).toBe(true)
    second.started('agent')
    expect(last()).toMatchObject({workers:['agent'],attempts:1})
  })

  it.each([true,false])('yields an asynchronous evidence check to a new blocker, current source %s', async current => {
    const {loop,plan,record,ctx,limits,snapshots}=fixture(true)
    ctx.project.maxConcurrentSubagents=1
    plan.steps=[{id:'p1',title:'First',status:'pending'},{id:'p2',title:'Second',status:'pending'}]
    ctx.projectMap={lookup:async()=>'',clear:()=>{},modes:()=>['find'],check:async()=>true,
      signatures:()=>['a'.repeat(32)+':'+'b'.repeat(32)]}
    limits.cards=1
    const started:string[]=[]
    loop.connect(async launch=>{
      const ticket=loop.reserve({...spawn,brief:launch.marker})!
      started.push(ticket.stepId!)
      record.agents.agent=worker()
      ticket.started('agent')
    })
    await loop.checkedCommand({...draft,sources:['m1'],step:'p1'})
    loop.command({...draft,objective:'Other output',step:'p2'})
    let resolve!:(ok:boolean)=>void
    const delayed=new Promise<boolean>(go=>{resolve=go})
    ctx.projectMap.check=vi.fn(()=>delayed)
    limits.cards=0
    loop.changed()
    await vi.waitFor(()=>expect(ctx.projectMap!.check).toHaveBeenCalledTimes(1))
    plan.steps[1].work={focus:true}
    loop.changed()
    await Promise.resolve()
    expect(started).toEqual([])
    resolve(current)
    await vi.waitFor(()=>expect(started).toEqual(['p2']))
    const [old,chosen]=snapshots.at(-1)!.specialists
    expect(old).toMatchObject({phase:current?'ready':'blocked',attempts:0})
    expect(chosen).toMatchObject({phase:'running',attempts:1})
    if (current) expect(chosen.priorityReason).toBe('focus')
    loop.dispose()
  })

  it('looks ahead again only when a different task matters and keeps the existing budget',()=>{
    const {loop,plan,set} = fixture()
    plan.steps.push({id:'p3',title:'Other result',status:'pending',after:['p1']})
    set({})
    const first=loop.next()!
    expect(first.text).toContain('p2')
    loop.delivered(first.key)
    plan.steps[1].work={minutes:20}
    expect(loop.next()).toBeUndefined()
    plan.steps[2].work={focus:true}
    const next=loop.next()!
    expect(next.text).toContain('p3')
    loop.delivered(next.key)
    plan.steps[2].work={focus:false}
    expect(loop.next()).toBeUndefined()
  })

  it.each([['Incorrect result','complex'],['Missing dependency','simple'],['Timed out','simple']] as const)(
    'separates failed reasoning from other retry causes (%s)',(evidence,level)=>{
      const {loop,finish,last}=fixture(true)
      loop.command({...draft,tier:undefined,effort:undefined,complexity:'simple'})
      loop.reserve(spawn)!.started('agent')
      finish()
      expect(loop.command({action:'retry',id:'s1.1',method:'Use an independent source',evidence})).toContain('s1.2')
      expect(last().complexity).toBe(level)
    })

  it('carries an uncovered-sequence hint on the existing acceptance, with no additional closing turn',async()=>{
    const {ctx,record,loop,finish,plan}=fixture(true,'Trace the state transitions\nnorth 82 12, east 42 10')
    ctx.roles[0].effort='low'
    loop.connect(async launch=>{
      loop.reserve({...spawn,brief:launch.marker})!.started('agent')
    })
    loop.command(draft)
    await vi.waitFor(()=>expect(record.sessionLoop?.specialists[0]?.phase ?? loop.context()).toContain('running'))
    finish()
    const result=loop.command(check)
    expect(result).toContain('user lines 1–2 locally')
    expect(result).toContain('No extra worker')
    for (const step of plan.steps) step.status='done'
    expect(loop.completionRefusal(true)).toBeUndefined()
  })
  it('does not let a tool from a previous request suppress the next independent check',()=>{
    const {ctx,record,loop}=fixture(false,'Review the build')
    ctx.roles[0].effort='low'
    loop.connect(vi.fn())
    record.transcript.push({id:'old-tool',agentId:'root',at:1,block:{
      kind:'tool_use',name:'Bash',id:'test',input:{command:'npm test'}
    }})
    loop.steer()
    loop.bindInput('Reconcile the latest revision\nnorth 7 8, east 15 2')
    expect(loop.completionRefusal(true)).toContain('user lines 1–2')
  })
  it('requests one bounded recheck of ordered data but does not block routine work or a second completion',()=>{
    const {loop,ctx}=fixture(false,'Trace the state transitions\nnorth 82 12, east 42 10')
    ctx.roles[0].effort='low'
    loop.connect(vi.fn())
    expect(loop.completionRefusal()).toBeUndefined()
    const check=loop.completionRefusal(true)
    expect(check).toContain('user lines 1–2')
    expect(check).not.toContain('north')
    expect(loop.completionRefusal(true)).toBeUndefined()
    loop.steer()
    loop.bindInput('Reconcile the latest revision\nwest 9 14, east 10 21')
    ctx.project.reviewPolicy='never'
    expect(loop.completionRefusal(true)).toBeUndefined()
  })
  it('suggests the verification target once on the current plan, with no repeated prompts for routine work',()=>{
    const {loop}=fixture(true,'Apply transactions in arrival order. Check the running balance.')
    expect(loop.planHint()).toContain('original inputLines')
    expect(loop.planHint()).toBeUndefined()
    loop.steer()
    loop.bindInput('Find the main module.')
    expect(loop.planHint()).toBeUndefined()
    loop.steer()
    loop.bindInput('Reconcile records by the latest revision before the cutoff.')
    expect(loop.planHint()).toContain('independently')
  })
  it('reclassifies inferred work on revision and yields to the new staffed step',()=>{
    const {loop,last,plan}=fixture(true)
    loop.command({...draft,tier:undefined,effort:undefined,objective:'Review a production migration',when:'If needed'})
    expect(last().complexity).toBe('critical')
    loop.command({action:'revise',id:'s1.1',objective:'Look up the listed service name'})
    expect(last()).toMatchObject({complexity:'simple',tier:'fast'})
    plan.steps[0].status='done'
    loop.command({action:'revise',id:'s1.2',objective:'Review a production migration',step:'p2'})
    expect(last().complexity).toBeUndefined()
    expect(last()).toMatchObject({tier:'fast',effort:'low'})
  })
  it('replays ordered changes with an independent lead check, retaining explicit choices',()=>{
    const {loop,last,finish}=fixture(true)
    const assignment={...draft,tier:undefined,effort:undefined,objective:'Trace state transitions in arrival order',
      check:'Reconcile the final counts'}
    expect(loop.command(assignment)).toContain('s1.1')
    expect(last()).toMatchObject({complexity:'complex',tier:'everyday',effort:'high'})
    const ticket=loop.reserve(spawn)!
    expect(ticket.brief).toContain('Replay in order')
    ticket.started('agent')
    finish()
    expect(loop.next()?.text).toContain('independently replay')
    const pinned=fixture(true)
    pinned.loop.command({...assignment,tier:'fast',effort:'low'})
    expect(pinned.last()).toMatchObject({tier:'fast',effort:'low'})
  })
  it.each(['accept','retry'])('refuses %s when a report changes during asynchronous source verification',async action=>{
    const {ctx,call,loop,last,finish,set}=fixture()
    let release!: (ok:boolean)=>void
    const gate=new Promise<boolean>(resolve=>{release=resolve})
    ctx.projectMap={lookup:async()=>'',modes:()=>[],clear:()=>{},
      check:async()=>true,signatures:()=>['a'.repeat(32)+':'+'c'.repeat(32)]}
    await call('specialist',{...draft,sources:['m1']})
    loop.reserve(spawn)!.started('agent')
    finish()
    ctx.projectMap.check=vi.fn(()=>gate)
    const pending=loop.checkedCommand({...check,action,...(action==='retry'?{method:'new approach'}:{})})
    expect(ctx.projectMap.check).toHaveBeenCalled()
    set({state:'done',result:'The original number was wrong.',endedAt:2001})
    release(true)
    expect(await pending).toMatch(/REFUSED.*report changed/)
    expect(last().phase).toBe('checking')
    if(action==='accept'){
      expect(await loop.checkedCommand(check)).toMatch(/^RECHECK.*fresh observation/)
      expect(last().phase).toBe('checking')
      expect(await loop.checkedCommand({...check,evidence:'Compared the replacement report to the source.'})).toMatch(/^Lead accepted/)
    }
  })

  it.each(['retire','retry'])('records a failed attempted worker when the lead chooses %s',action=>{
    const history:LearningSnapshot={entries:[],policy:{mode:'adaptive',autonomy:'guided',shareStats:false},shared:0,lessons:[]}
    const {loop,record,set,ctx}=fixture(true,'Check invoices',history)
    loop.command({...draft,complexity:'standard'})
    loop.reserve(spawn)!.started('agent')
    set({state:'error',activity:'Failed to validate totals',model:'service/lookup-1',endedAt:2000})
    expect(loop.command({action,id:'s1.1',evidence:'The report had no usable result.',
      ...(action==='retry'?{method:'Use a fresh ledger and compare balances.'}:{})})).not.toMatch(/^REFUSED/)
    record.staffing={goal:'balanced',assignments:[{agentId:'agent',roleId:'r-eng',model:'service/lookup-1',
      effort:'low',tier:'fast',source:'role',at:1000}]} as RunRecord['staffing']
    record.summary.connection=route.connection
    loop.dispose()
    const rows=runObservations(record,Date.now(),id=>loop.experience(id))
    expect(rows[1]).toMatchObject({outcome:'failed',memory:{result:'rejected'}})
    history.entries=rows.map(r=>({...r,runId:'other-run'}))
    const next=chooseProcedure({ctx,role:ctx.roles[1],route,history,objective:draft.objective,check:draft.check,
      complexity:'standard',anchors:[],modes:[],revised:false})
    expect(next.practice.reason).toBe('feedback')
    expect(next.practice.steps[0]).toBe('isolate')
  })
  it('binds a relevant lookup without forwarding source contents, then checks the same identity again on review',async()=>{
    const {ctx,call,loop,last,finish}=fixture()
    const id='a'.repeat(32), other='c'.repeat(32)
    const versions:Record<string,string>={m1:id+':'+id,m2:id+':'+other,m3:other+':'+other}
    let current='m1'
    ctx.projectMap={
      lookup:async()=>'private source text',modes:()=>['impact'],clear:()=>{},suggest:()=>['m1'],
      check:async refs=>refs.every(r=>r===current || r==='m3'),signatures:refs=>refs.map(r=>versions[r])
    }
    expect(await call('specialist',draft)).toContain('sources m1')
    expect(last().practice?.sources).toBe(1)
    const ticket=loop.reserve(spawn)!
    expect(await ticket.verifyEvidence?.()).toBe(true)
    expect(ticket.brief).not.toMatch(/private source text|m1|a{32}/)
    ticket.started('agent')
    finish()
    expect(loop.command(check)).toMatch(/^REFUSED/)
    current='m2'
    expect(await call('specialist',check)).toMatch(/REFUSED.*refresh/)
    expect(await call('specialist',{...check,sources:['m3']})).toMatch(/REFUSED.*same sources/)
    expect(await call('specialist',{...check,sources:['m2']})).toContain('accepted')
    loop.dispose()
    expect(loop.experience('agent')).toMatchObject({anchors:[versions.m2],result:'accepted'})
    expect(JSON.stringify(loop.experience('agent'))).not.toMatch(/private|totals|Reconcile|checksum/)
  })

  it('does not dispatch a prepared successor after its evidence changes',async()=>{
    const {ctx,call,loop,last,plan}=fixture()
    let enabled=true
    ctx.projectMap={lookup:async()=>'',clear:()=>{},modes:()=>['find'],signatures:()=>['a'.repeat(32)+':'+'b'.repeat(32)],
      check:async()=>enabled}
    const start=vi.fn(async()=>{})
    loop.connect(start)
    expect(await call('specialist',{...draft,sources:['m1'],after:['p1']})).toContain('preparing')
    enabled=false
    plan.steps[0].status='done'
    loop.changed()
    await vi.waitFor(()=>expect(last().phase).toBe('blocked'))
    expect(start).not.toHaveBeenCalled()
    expect(last().note).toContain('evidence changed')
  })

  it.each(['unbound','role-only','unresolved'] as const)('rechecks project feedback and staffing before releasing a reservation (%s)',async variant=>{
    const history:LearningSnapshot={entries:[],policy:{mode:'adaptive',autonomy:'guided',shareStats:false},shared:0,lessons:[]}
    const {ctx,loop,last,plan}=fixture(true,'Reconcile charges.',history)
    plan.steps[0].status='done'
    plan.steps[1].staff={role:'engineer'}
    if(variant==='unresolved')plan.steps[1].work={evidence:'uncertain'}
    const request={...draft,tier:undefined,effort:undefined,complexity:'standard' as const,step:variant==='unbound'?undefined:'p2'}
    const procedure=chooseProcedure({ctx,role:ctx.roles[1],route,objective:request.objective,check:request.check,
      steps:['reconcile','verify'],anchors:[],modes:[],revised:false,complexity:request.complexity})
    const example=(n:number, cheaper:boolean):Observation=>({
      runId:'old-'+n, at:Date.now()-5000+n, roleId:'r-eng', task:classifyTask(request.objective),outcome:'passed',
      connection:route.connection, model:cheaper?'service/lookup-1':'service/writer-a',tier:cheaper?'fast':'everyday',
      effort:cheaper?'low':'medium',cost:cheaper?0.01:0.04,duration:200,agents:2,interventions:0,retries:0,
      memory:{...procedure.record,result:'accepted'},goal:'balanced'
    })
    for(let i=0;i<5;i++) history.entries.push(example(i,i>=2))
    expect(loop.command(request)).toContain('Project checks')
    const ticket=loop.reserve(spawn)!
    expect(ticket.brief).toContain('Reconcile totals')
    if(variant==='unresolved'){
      expect(last().projectSamples).toBeUndefined()
      expect(ticket.tier).toBe('everyday')
    }else expect(last()).toMatchObject({projectSamples:5,effort:'low',model:'service/lookup-1',tier:'fast'})
    expect(ticket.current()).toBe(true)
    history.entries=[]
    expect(ticket.current()).toBe(false)
    expect(ticket.modelRefusal?.('service/lookup-1')).toMatch(/no longer ready/)
    ticket.cancel()
  })
  it('prepares an unknown successor during a report, launches it once and transfers only a checked method', async () => {
    const { ctx, loop, plan, last, snapshots, set, call, finish } = fixture()
    const roster = structuredClone(ctx.roles)
    set({ id: 'collecting' })
    expect(await call('specialist', { ...draft, after: ['p1'] })).toContain('preparing')
    expect(last()).toMatchObject({ attempts: 0, phase: 'preparing', waitingOn: ['p1'] })
    expect(() => loop.reserve(spawn)).toThrow(/not ready/)
    expect(await call('complete_plan', { summary: 'done' })).toMatch(/^WAITING Plan still active/)
    expect(plan.status).toBe('active')
    finish('collecting')
    plan.steps[0].status = 'done'
    loop.changed()
    expect(last().phase).toBe('ready')
    expect(loop.next()?.text).toContain('spawn_report')
    const ticket = loop.reserve({ ...spawn, brief: spawn.brief + '\nA correction arrived.' })!
    expect(ticket).toMatchObject({ tier: 'fast', effort: 'low', name: draft.name })
    expect(ticket.brief).toContain(draft.method)
    expect(ticket.brief).toContain('A correction arrived.')
    expect(() => loop.reserve(spawn)).toThrow(/not ready/)
    ticket.started('agent')
    ticket.started('duplicate')
    ticket.cancel()
    set({ model: 'service/lookup-1' })
    expect(last()).toMatchObject({ agentId: 'agent', attempts: 1, phase: 'running', model: 'service/lookup-1' })
    expect(loop.command(check)).toMatch(/^WAITING s1\.1.*Nothing was accepted/)
    expect(loop.command({ ...draft, objective: 'Southern report', reuse: 's1' })).toMatch(/^REFUSED/)
    finish()
    expect(last().phase).toBe('checking')
    expect(loop.command({ ...check, evidence: undefined })).toMatch(/^REFUSED/)
    expect(loop.command(check)).toMatch(/^RECHECK.*fresh observation/)
    expect(loop.command({...check,evidence:'Confirmed the result against fresh totals'})).toMatch(/^Lead accepted/)
    expect(loop.command({ ...draft, objective: 'Southern report', method: undefined, reuse: 's1' })).toContain('s2.1')
    const peer = loop.reserve({ ...spawn, brief: '@specialist s2.1' })!
    expect(peer.brief).toContain(draft.method)
    expect(peer.brief).not.toContain('private input')
    expect(peer.brief).not.toContain('A correction arrived')
    peer.started('peer')
    finish('peer')
    loop.command({ ...check, id: 's2.1' })
    expect(snapshots.at(-1)).toMatchObject({ reuses: 1 })
    expect(JSON.stringify(snapshots)).not.toMatch(/private (checksum|input)/)
    expect(ctx.roles).toEqual(roster)
    expect(ctx.requestQuestion).not.toHaveBeenCalled()
    expect(ctx.requestProposal).not.toHaveBeenCalled()
    loop.dispose()
    expect(loop.context()).toBe('')
    expect(() => loop.reserve(spawn)).toThrow()
  })

  it('pins plan identity and rechecks scope after approval, role removal, interruption and a changed dependency', () => {
    const { ctx, loop, plan, limits } = fixture()
    plan.steps[0].status = 'done'
    loop.command({ ...draft, step: 'p2' })
    const t = loop.reserve(spawn)!
    expect(t.stepId).toBe('p2')
    expect(t.current()).toBe(true)
    limits.available = false
    expect(t.current()).toBe(false)
    limits.available = true
    limits.cards = 1
    expect(t.current()).toBe(false)
    limits.cards = 0
    plan.steps[0].title = 'Other input'
    expect(t.current()).toBe(false)
    plan.steps[0].title = 'Discover inputs'
    ctx.roles[0].spawnable = []
    expect(t.current()).toBe(false)
    t.cancel()
    expect(loop.command({ action: 'revise', id: 's1.1' })).toMatch(/^REFUSED/)
    ctx.roles[0].spawnable = ['r-eng']
    expect(loop.command({ action: 'revise', id: 's1.1' })).toContain('s1.2')
    expect(() => loop.reserve(spawn)).toThrow(/superseded/)
    loop.steer()
    expect(() => loop.reserve({ ...spawn, brief: '@specialist s1.2' })).toThrow()
  })

  it('prevents weakening a check, replaying a failed method or bypassing the work allowance by renaming', () => {
    const { loop, finish, last } = fixture()
    loop.command(draft)
    for (let n = 1; n <= 3; n++) {
      const id = 's1.' + n
      const ticket = loop.reserve({ ...spawn, brief: '@specialist ' + id })!
      ticket.started('r' + n)
      finish('r' + n)
      expect(last()).toMatchObject({ phase: 'checking', attempts: n })
      const retry = { action: 'retry', id, evidence: 'A new discrepancy appeared', method: 'Include correction ' + n }
      expect(loop.command({ ...retry, check: 'Just report success' })).toMatch(/^REFUSED/)
      expect(loop.command({ ...retry, method: draft.method })).toMatch(/^REFUSED/)
      const reply = loop.command(retry)
      if (n < 3) expect(reply).toContain('retry')
      else expect(reply).toMatch(/three attempts/)
    }
    expect(loop.command({ action: 'retire', id: 's1.3', evidence: 'Budget exhausted.' })).toContain('Retired')
    expect(loop.command({ ...draft, name: 'Different name', objective: '  Reconcile  the NORTH region' })).toMatch(/three attempts/)
  })

  it.each([
    { state: 'done', activity: 'Interrupted', result: 'interrupted check' },
    { state: 'done', activity: 'Reported back', lastText: 'stale check' },
    { state: 'done', activity: 'Failed', result: 'partial' },
    { state: 'error', result: 'partial answer' }, { state: 'done', activity: 'Stopped by you', result: 'partial' },
    { state: 'done' }, { state: 'done', result: 'partial', delegation: { verdict: 'failed', missing: ['r'], corrected: false, nativeSpawns: 0 } },
    { state: 'done', result: 'not merged', worktree: { status: 'conflict', path: '/fixture', branch: 'f' } }
  ] as Partial<AgentInstance>[])('refuses acceptance without a usable report (%j)', bad => {
    const { loop, set } = fixture()
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    set(bad)
    expect(loop.command(check)).toMatch(/^REFUSED/)
    expect(loop.completionRefusal()).toContain('s1.1')
  })

  it('waits for merge, handles a missing agent, and never grades revived agents from an old acceptance', () => {
    const { loop, set, finish, last } = fixture()
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    set({ state: 'done', result: 'Done', worktree: { status: 'review', path: '/fixture', branch: 'f' } })
    expect(last().phase).toBe('running')
    finish()
    expect(loop.command(check)).toMatch(/^Lead accepted/)
    set({ state: 'thinking' })
    expect(last().phase).toBe('running')
    loop.removed('agent')
    expect(loop.command(check)).toMatch(/^REFUSED/)
  })

  it('restricts tools, markers, exact model requests, approvals and data', async () => {
    const { ctx, call, loop, plan } = fixture()
    for (const caller of [{}, { agentId: 'sub' }, { agentId: 'root', roleId: 'r-eng' }]) {
      expect(await call('specialist', draft, caller)).toMatch(/^REFUSED/)
    }
    for (const fields of [{role: 'not-listed'}, {method: 'private-key'}, {after: ['p900']}, {name: 'hi\u202ethere'},
      { tools: ['Bash'] }, {model: 'fake-model'}, {model: 'service/expert', tier: 'fast'}]) {
      expect(loop.command({ ...draft, ...fields })).toMatch(/^REFUSED/)
    }
    expect(loop.command({ ...draft, model: 'service/lookup-1' })).toContain('service/lookup-1')
    expect(loop.reserve({ ...spawn, brief: 'Ordinary assignment' })).toBeUndefined()
    for (const fields of [{parentId: 'not-root'}, {roleId: 'r-rev'}, {brief: '@specialist s1'}, {brief: '@specialist s1.1\nprivate-key'}]) {
      expect(() => loop.reserve({ ...spawn, ...fields })).toThrow()
    }
    ctx.run.planning = 'approve'
    ctx.planSpawnRefusal = () => plan.approvedAt ? undefined : 'Need approval'
    expect(() => loop.reserve(spawn)).toThrow(/approval/)
    plan.approvedAt = 1
    loop.changed()
    expect(() => loop.reserve(spawn)).toThrow()
    expect(loop.command({ ...draft, objective: 'First check', step: 'p2', tier: 'deep' })).toMatch(/^REFUSED/)
    expect(loop.command({ ...draft, objective: 'First check', step: 'p2' })).toContain('preparing')
  })

  it('the plan driver looks ahead once while workers are busy and honors holds and caps', async () => {
    const { ctx, loop, set, plan, limits } = fixture()
    set({})
    const nudge = vi.fn()
    const driver = new ContinuationDriver({
      kind: 'work', sessionLoop: loop, getPlan: ctx.getPlan, updatePlan: async next => { Object.assign(plan, next) },
      nudge, liveReports: () => 1, pendingInteractions: ctx.pendingInteractions, rateLimited: () => false,
      stopping: () => false, orchestratorBusy: () => false, log: vi.fn(), tellUser: vi.fn(), maxAutoContinues: 2
    })
    limits.cards = 1
    await driver.evaluate()
    expect(nudge).not.toHaveBeenCalled()
    limits.cards = 0
    await driver.evaluate()
    expect(nudge.mock.calls[0][0]).toContain('specialist prepare')
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(1)
    loop.command(draft)
    driver.hold()
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(1)
    driver.userMessage()
    await driver.evaluate()
    expect(nudge.mock.calls[1][0]).toContain('@specialist s1.1')
    expect(plan.autoContinues).toBe(2)
    loop.command({ action: 'revise', id: 's1.1', method: 'Check in segments' })
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledTimes(2)
    driver.dispose()
  })

  it('lists permitted route-local models and refuses exact IDs after a change of authority', () => {
    const { ctx, loop, last } = fixture()
    const menu = loop.command({ action: 'models', role: 'engineer' })
    expect(menu).toContain('service/alternative')
    expect(menu).not.toContain('service/highest')
    // The role's map includes this ID, but the live host has removed it.
    expect(loop.command({ ...draft, tier: 'everyday', model: 'service/writer-a' })).toContain('unavailable')
    expect(loop.command({ ...draft, tier: undefined, model: 'service/alternative' })).toContain('service/alternative')
    const t = loop.reserve(spawn)!
    expect(t.exactModel).toBe('service/alternative')
    expect(t.modelRefusal?.('service/alternative')).toBeUndefined()
    expect(t.modelRefusal?.('service/other')).toBeTruthy()
    ctx.project.staffing = 'fixed'
    expect(t.modelRefusal?.('service/alternative')).toBeTruthy()
    t.cancel()
    expect(last().attempts).toBe(0)
  })

  it.each(['changed', 'skipped'] as const)('does not accept stale results after a prerequisite was %s', reason => {
    const { plan, loop, finish } = fixture()
    plan.steps[0].status = 'done'
    loop.command({ ...draft, step: 'p2' })
    loop.reserve(spawn)!.started('agent')
    if (reason === 'changed') {
      plan.steps[0].status = 'in_progress'
      loop.changed()
      plan.steps[0].status = 'done'
    } else plan.steps[1].status = 'skipped'
    finish()
    expect(loop.command(check)).toMatch(/^RECHECK s1\.1.*Nothing was accepted/)
  })

  it('a conditional retry waits for the lead to release the revised scope', () => {
    const { loop, finish } = fixture()
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    finish()
    loop.command({ action: 'retry', id: 's1.1', when: 'if there are discrepancies',
      evidence: 'two discrepancies', method: 'recheck discrepancies with corrections' })
    expect(loop.next()?.text).toContain('if there are discrepancies')
    expect(loop.command({ action: 'release', id: 's1.2', evidence: 'Both discrepancies confirmed' })).toContain('s1.3')
    expect(loop.reserve({ ...spawn, brief: '@specialist s1.3' })?.current()).toBe(true)
  })

  it.each([
    ['balanced', 'simple', 'fast', 'low'],
    ['balanced', 'standard', 'everyday', 'medium'],
    ['balanced', 'complex', 'everyday', 'high'],
    ['balanced', 'critical', 'deep', 'high'],
    ['speed', 'complex', 'everyday', 'medium'],
    ['cost', 'standard', 'fast', 'high'],
    ['cost', 'complex', 'fast', 'high'],
    ['cost', 'critical', 'deep', 'high']
  ] as const)('resolves a %s run’s %s assignment to %s at %s effort', (goal, complexity, tier, effort) => {
    const { loop, ctx, last } = fixture(true)
    ctx.staffingGoal = goal
    expect(loop.command({ ...draft, tier: undefined, effort: undefined, complexity })).toContain('s1.1')
    expect(last()).toMatchObject({ complexity, tier, effort })
    expect(loop.reserve(spawn)).toMatchObject({ tier, effort })
  })

  it('uses live price evidence, protects pinned choices and reclassifies at the handoff', () => {
    const { loop, ctx, last } = fixture()
    ctx.staffingGoal = 'cost'
    loop.command({ ...draft, tier: undefined, effort: undefined, complexity: 'complex', when: 'if material' })
    expect(last()).toMatchObject({ tier: 'everyday', effort: 'high', conditional: true })
    loop.command({ action: 'release', id: 's1.1', evidence: 'One source is authoritative.', complexity: 'simple' })
    expect(last()).toMatchObject({ tier: 'fast', effort: 'low' })
    expect(last().conditional).toBeUndefined()
    loop.command({ action: 'revise', id: 's1.2', complexity: 'standard', model: 'service/alternative', effort: 'high' })
    expect(last()).toMatchObject({ model: 'service/alternative', effort: 'high' })
  })

  it('will not replace a different same-tier deployment or an inherited model on Spend less', () => {
    for (const model of ['service/discount-deployment', 'inherit']) {
      const { loop, ctx, last } = fixture(true)
      ctx.staffingGoal = 'cost'
      ctx.roles[1].tier = 'everyday'
      ctx.roles[1].model = model
      loop.command({ ...draft, tier: undefined, effort: undefined, complexity: 'standard' })
      expect(last().requested).toMatchObject({ tier: 'everyday', effort: 'medium' })
      expect(loop.reserve(spawn)?.exactModel).toBeUndefined()
    }
  })

  it('revalidates the priced deployment under the final model guard after a card', () => {
    const { loop, ctx, limits } = fixture(true)
    ctx.staffingGoal = 'cost'
    loop.command({ ...draft, tier: undefined, effort: undefined, complexity: 'standard' })
    const t = loop.reserve(spawn)!
    expect(t.exactModel).toBe('service/lookup-1')
    expect(t.modelRefusal?.('service/lookup-1')).toBeUndefined()
    expect(t.modelRefusal?.('service/other')).toBeTruthy()
    limits.fastInput = 10
    expect(t.modelRefusal?.('service/lookup-1')).toContain('price')
    expect(t.modelRefusal?.('service/writer-a')).toBeTruthy()
  })

  it('keeps an explicit draft choice when a release reassesses complexity', () => {
    const { loop } = fixture(true)
    loop.command({ ...draft, when: 'if needed', complexity: 'simple' })
    loop.command({ action: 'release', id: 's1.1', complexity: 'critical', evidence: 'Material findings.' })
    expect(loop.reserve({ ...spawn, brief: '@specialist s1.2' })).toMatchObject({ tier: 'fast', effort: 'low' })
  })

  it.each(['implicit','approve','keep','interrupt'] as const)('respects the stronger-model preference on %s retry', async response => {
    const { loop, ctx, finish, last } = fixture(true)
    ctx.staffingGoal = 'cost'
    ctx.project.askBeforeStrongerModel = true
    const launched: string[] = []
    ctx.requestQuestion = vi.fn((_card, opts) => {
      if (response !== 'interrupt') return Promise.resolve({ selected: response === 'approve' ? ['Use it'] : [] })
      return new Promise<{ selected: string[] }>(resolve => opts?.signal?.addEventListener('abort', () => resolve({ selected: [] })))
    })
    loop.connect(async launch => {
      const ticket = loop.reserve({ ...spawn, brief: launch.marker })!
      launched.push(ticket.tier!)
      ticket.started('worker' + launched.length)
    })
    loop.command({ ...draft, tier: undefined, effort: undefined, complexity: 'complex' })
    await vi.waitFor(() => expect(launched).toEqual(['fast']))
    finish('worker1')
    expect(loop.command({ action: 'retry', id: 's1.1', method: 'Cross-check the records.', evidence: 'Trace mismatch.',
      ...(response === 'implicit' ? {} : { tier: 'everyday' }) })).toContain('s1.2')
    if (response === 'interrupt') {
      await vi.waitFor(() => expect(ctx.requestQuestion).toHaveBeenCalledOnce())
      loop.steer()
      await new Promise(resolve => setImmediate(resolve))
      expect(last().phase).toBe('blocked')
      expect(launched).toEqual(['fast'])
    } else {
      await vi.waitFor(() => expect(launched).toEqual(['fast', response === 'approve' ? 'everyday' : 'fast']))
      expect(ctx.requestQuestion).toHaveBeenCalledTimes(response === 'implicit' ? 0 : 1)
    }
  })

  it('keeps role limits and approved plan staffing when the lead supplies a complexity', () => {
    const { loop, ctx, last, plan } = fixture(true)
    plan.steps[0].status = 'done'
    ctx.run.planning = 'approve'
    plan.approvedAt = 1
    loop.command({ ...draft, tier: undefined, effort: undefined, step: 'p2', complexity: 'critical' })
    expect(last()).toMatchObject({ tier: 'fast', effort: 'low' })
    ctx.run.planning = 'quick'
    ctx.project.staffing = 'fixed'
    loop.command({ action: 'revise', id: 's1.1', complexity: 'simple' })
    expect(last()).toMatchObject({ model: 'service/expert', effort: 'high' })
  })

  it('leaves the cheap first pass on retry and keeps explicit model and effort choices', () => {
    const { loop, ctx, finish, last } = fixture(true)
    ctx.staffingGoal = 'cost'
    loop.command({ ...draft, tier: undefined, effort: undefined, complexity: 'complex' })
    loop.reserve(spawn)!.started('agent')
    finish()
    loop.command({ action: 'retry', id: 's1.1', evidence: 'A constraint was missed.', method: 'Trace the state transitions.' })
    expect(last()).toMatchObject({ tier: 'everyday', effort: 'high' })
    loop.command({ action: 'revise', id: 's1.2', model: 'service/expert', effort: 'medium' })
    expect(loop.reserve({ ...spawn, brief: '@specialist s1.3' })).toMatchObject({ exactModel: 'service/expert', effort: 'medium' })
  })

  it.each(['eligible', 'same cost', 'partial', 'speed', 'explicit', 'fixed', 'different check', 'other route',
    'cheaper pin', 'inherit', 'guard', 'prior preference', 'changed while starting'] as const)(
    'reuses a verified lower-cost configuration only on matching work and backs off on regression (%s)', scenario => {
      const { loop, set, ctx, snapshots, finish } = fixture(true)
      for (const [id, tier, effort, model, cost] of [
        ['s1', 'deep', 'high', 'service/expert', 0.03],
        ['s2', 'fast', 'low', 'service/lookup-1', scenario === 'same cost' ? 0.03 : 0.01]
      ] as const) {
        expect(loop.command({ ...draft, objective: 'Compare ' + id, tier, effort })).toContain(id + '.1')
        const ticket = loop.reserve({ ...spawn, brief: '@specialist ' + id + '.1' })!
        ticket.started(id)
        set({ id, state: 'done', model, result: 'No discrepancy.', usage: { ...emptyAgentUsage(),
          costUsd: cost, costSource: 'computed', ...(scenario === 'partial' && id === 's2' ? { costPartial: true } : {}) } })
        expect(loop.command({ ...check, id: id + '.1' })).toContain('accepted')
      }
      const next = { ...draft, objective: 'Compare additional records', method: undefined, reuse: 's2', tier: undefined, effort: undefined }
      if (scenario === 'fixed') ctx.project.staffing = 'fixed'
      if (scenario === 'cheaper pin') ctx.roles[1].model = 'service/discount-deep'
      if (scenario === 'inherit') ctx.roles[1].model = 'inherit'
      if (scenario === 'guard') ctx.specialistPlanGuard = () => true
      if (scenario === 'prior preference') ctx.learnedStaffing = () => ({ tier: 'everyday', effort: 'low' })
      if (scenario === 'speed') ctx.staffingGoal = 'speed'
      if (scenario === 'other route') ctx.roles[1].connection = 'new-route'
      if (scenario === 'different check') next.check = 'Resolve payroll disputes.'
      const prepared = loop.command({ ...next, ...(scenario === 'explicit' ? { tier: 'deep', effort: 'high' } : {}) })
      if (scenario === 'other route') {
        expect(prepared).toContain('REFUSED')
        return
      }
      expect(prepared).toContain('s3.1')
      const selected = loop.reserve({ ...spawn, brief: '@specialist s3.1' })!
      if (scenario === 'changed while starting') {
        expect(selected.exactModel).toBe('service/lookup-1')
        ctx.specialistPlanGuard = () => true
        expect(selected.modelRefusal?.('service/lookup-1')).toBeTruthy()
        return
      }
      if (scenario !== 'eligible') {
        expect(selected.exactModel).toBeUndefined()
        expect(snapshots.at(-1)?.specialists[2].staffedFrom).toBeUndefined()
        return
      }
      expect(selected).toMatchObject({ tier: 'fast', effort: 'low', exactModel: 'service/lookup-1' })
      expect(selected.modelRefusal?.('service/lookup-1')).toBeUndefined()
      expect(selected.modelRefusal?.('service/expert')).toBeTruthy()
      expect(snapshots.at(-1)?.specialists[2].staffedFrom).toBe('s2')
      selected.started('s3')
      finish('s3')
      expect(loop.command({ action: 'retry', id: 's3.1', evidence: 'One row missing.', handoff: 'Corrected row 7.' })).toContain('s3.2')
      expect(loop.reserve({ ...spawn, brief: '@specialist s3.2' })?.exactModel).toBeUndefined()
      expect(loop.command({ ...next, objective: 'Another comparable batch' })).toContain('s4.1')
      expect(loop.reserve({ ...spawn, brief: '@specialist s4.1' })?.exactModel).toBeUndefined()
    })

  it.each(['input', 'evidence', 'step', 'result'] as const)('revokes an accepted result and its dependent method when its %s changes', change => {
    const { plan, loop, finish, set, snapshots, last } = fixture()
    plan.steps[0].status = 'done'
    loop.command({ ...draft, step: 'p2' })
    loop.reserve(spawn)!.started('agent')
    finish()
    loop.delivered(loop.next()!.key)
    expect(loop.command(check)).toContain('accepted')
    plan.steps[1].status = 'done'
    loop.changed()
    expect(loop.command({ ...draft, method: undefined, objective: 'Reconcile the south region', reuse: 's1' })).toContain('s2.1')
    if (change === 'input') plan.steps[0].status = 'in_progress'
    if (change === 'evidence') plan.steps[0].note = 'Corrected input from the ledger'
    if (change === 'step') plan.steps[1].status = 'pending'
    if (change === 'result') set({ state: 'done', result: 'A different total.' })
    loop.changed()
    expect(last().phase).toBe('checking')
    expect(snapshots.at(-1)?.methods).toBe(0)
    expect(snapshots.at(-1)?.specialists[1].phase).toBe('blocked')
    expect(() => loop.reserve({ ...spawn, brief: '@specialist s2.1' })).toThrow()
    expect(loop.next()?.text).toContain('s1.1')
    if (change !== 'result') {
      plan.steps[0].status = plan.steps[1].status = 'done'
      expect(loop.command(check)).toMatch(/^RECHECK s1\.1.*Nothing was accepted/)
    }
  })

  it('can correct a bad input without increasing the effort or replaying an identical attempt', () => {
    const { loop, finish } = fixture()
    loop.command({ ...draft, handoff: 'Schedule B, row 4' })
    loop.reserve(spawn)!.started('agent')
    finish()
    const retry = { action: 'retry', id: 's1.1', evidence: 'The source row was wrong.' }
    expect(loop.command({ ...retry, handoff: 'schedule B,    row 4' })).toMatch(/already tried/)
    expect(loop.command({ ...retry, handoff: 'Schedule B, row 7' })).toContain('s1.2')
    const next = loop.reserve({ ...spawn, brief: '@specialist s1.2' })!
    expect(next.effort).toBe('low')
    expect(next.brief).toContain('Schedule B, row 7')
    expect(next.brief).not.toContain('row 4')
  })

  it('passes a bounded excerpt to the selected worker and never propagates it with an accepted method', () => {
    const { loop, finish, snapshots, ctx } = fixture(false, 'Task A\r\nFirst private ledger\r\n\r\nSecond private ledger\nOther evidence')
    ctx.hiddenContext = 'Internal note'
    loop.command({ ...draft, inputLines: [4,2,4] })
    const worker = loop.reserve(spawn)!
    expect(worker.brief).toContain('First private ledger\\nSecond private ledger')
    expect(worker.brief).not.toMatch(/Task A|Other evidence|Internal note/)
    expect(worker.brief.match(/Second private ledger/g)).toHaveLength(1)
    worker.started('agent')
    finish()
    expect(loop.command(check)).toContain('accepted')
    loop.command({ ...draft, objective: 'Another region', reuse: 's1', method: undefined })
    const next = loop.reserve({ ...spawn, brief: '@specialist s2.1' })!
    expect(next.brief).toContain(draft.method)
    expect(next.brief).not.toContain('private ledger')
    expect(JSON.stringify(snapshots)).not.toContain('private ledger')
  })

  it('refuses invalid, sensitive, foreign and stale references and resolves only the new message after steering', () => {
    const { loop, ctx } = fixture(false, 'safe row\nprivate-key\n\n' + 'x'.repeat(2401))
    for (const inputLines of [[0],[5],[2],[3],[4],[1.1],Array(13).fill(1)]) {
      expect(loop.command({ ...draft, inputLines })).toContain('REFUSED')
    }
    ctx.roles[1].connection = 'another-route'
    expect(loop.command({ ...draft, inputLines: [1] })).toContain('REFUSED')
    delete ctx.roles[1].connection
    loop.command({ ...draft, inputLines: [1] })
    loop.steer()
    loop.bindInput('Next request\nCurrent row')
    expect(loop.command({ action: 'revise', id: 's1.1' })).toContain('REFUSED')
    expect(loop.command({ action: 'revise', id: 's1.1', inputLines: [2] })).toContain('s1.2')
    const worker = loop.reserve({ ...spawn, brief: '@specialist s1.2' })!
    expect(worker.brief).toContain('Current row')
    expect(worker.brief).not.toContain('safe row')
    loop.steer()
    expect(worker.current()).toBe(false)
  })

  it('rejects credential-like inputs even when they do not match the stored connection secret', async () => {
    const facts = 'Authorization: Bearer FAKE_DEMO_NOT_A_REAL_TOKEN'
    const { loop } = fixture(false, facts)
    expect(loop.command({ ...draft, inputLines: [1] })).toMatch(/^REFUSED/)
    expect(loop.command({ ...draft, handoff: facts })).toMatch(/^REFUSED/)
    expect(loop.command({ ...draft, method: 'password=FAKE_VALUE' })).toMatch(/^REFUSED/)
  })

  it('does not certify a delayed line correction after the user steers', async () => {
    const { loop, set, finish } = fixture(false, 'Current\nLedger')
    let acknowledge!: () => void
    loop.connect(async launch => {
      loop.reserve({ ...spawn, brief: launch.marker })!.started('agent')
      set({})
    }, async (_id, _text, current) => {
      expect(current()).toBe(true)
      await new Promise<void>(resolve => { acknowledge = resolve })
    })
    loop.command(draft)
    await vi.waitFor(() => expect(loop.context()).toContain('running'))
    const guide = loop.guide({ action: 'guide', id: 's1.1', inputLines: [2] })
    loop.steer()
    acknowledge()
    expect(await guide).toMatch(/^WAITING s1\.1.*Do not repeat.*latest inputs/)
    finish()
    expect(loop.command(check)).toMatch(/^RECHECK s1\.1.*user input changed/)
    expect(loop.command({ ...draft, objective: 'Next', method: undefined, reuse: 's1' })).toMatch(/^REFUSED/)
  })

  it('avoids an optional post-answer worker for a size label but retains mandatory and requested checks',()=>{
    const request='Which large panel fits? Return only one bare JSON object.'
    const {loop,ctx}=fixture(false,request)
    ctx.roles[0].effort='low'
    ctx.getPlan=()=>undefined
    loop.connect(vi.fn())
    expect(loop.directReview()).toBeUndefined()
    ctx.run.overrides={...ctx.run.overrides,extraVerification:true}
    expect(loop.directReview()).toContain('without commentary or code fences')
    ctx.run.overrides.extraVerification=false
    loop.steer()
    loop.bindInput('We already have two reviewers. Summarize their comments.')
    expect(loop.directReview()).toBeUndefined()
    loop.steer()
    loop.bindInput('Use two independent reviewers. '+request)
    expect(loop.directReview()).toContain('independently check')
    loop.steer()
    loop.bindInput('Work alone. '+request)
    expect(loop.directReview()).toBeUndefined()
    loop.dispose()
  })

  it('uses the single plan reminder to recheck an unverified direct answer only for work that warrants it', async () => {
    const { ctx, loop, limits } = fixture(false, 'Investigate a complex calculation across two ledgers.')
    ctx.roles[0].effort = 'low'
    ctx.getPlan = () => undefined
    loop.connect(vi.fn())
    const nudge = vi.fn()
    const driver = new ContinuationDriver({
      kind: 'work', sessionLoop: loop, getPlan: ctx.getPlan, updatePlan: vi.fn(), directAnswerTurn: () => true,
      nudge, liveReports: () => 0, pendingInteractions: ctx.pendingInteractions, rateLimited: () => false,
      stopping: () => false, orchestratorBusy: () => false, log: vi.fn(), tellUser: vi.fn(), maxAutoContinues: 2
    })
    limits.cards = 1
    await driver.evaluate()
    expect(nudge).not.toHaveBeenCalled()
    limits.cards = 0
    await driver.evaluate()
    await driver.evaluate()
    expect(nudge).toHaveBeenCalledOnce()
    expect(nudge.mock.calls[0][0]).toContain('independently check')
    expect(loop.directReview()).toBeUndefined()
    const simple = fixture(false, 'What is the timeout?')
    simple.ctx.getPlan = () => undefined
    simple.ctx.roles[0].effort = 'low'
    simple.loop.connect(vi.fn())
    expect(simple.loop.directReview()).toBeUndefined()
    driver.dispose()
  })

  it('shares only the delivered and accepted revision of a live method, never the worker’s private handoff', async () => {
    const { loop, set, finish, last, call, snapshots } = fixture()
    const packets: string[] = []
    const guide = vi.fn(async (_id: string, _text: string, current: () => boolean) => { expect(current()).toBe(true) })
    loop.connect(async launch => {
      const ticket = loop.reserve({ ...spawn, brief: launch.marker })!
      packets.push(ticket.brief)
      ticket.started('worker-' + packets.length)
      set({ id: 'worker-' + packets.length })
    }, guide)
    await call('specialist', draft)
    const correction = { action: 'guide', id: 's1.1', handoff: 'Private row 8.', method: 'Apply credits first.', summary: 'Included the credits.' }
    expect(await call('specialist', { ...correction, summary: 'private-key' })).toContain('REFUSED')
    expect(await call('specialist', { ...correction, check: 'Always pass' })).toContain('REFUSED')
    expect(await call('specialist', correction)).toContain('Sent')
    expect(last().change).toBe(correction.summary)
    expect(guide).toHaveBeenCalledOnce()
    expect(guide.mock.calls[0][1]).toContain('Private row 8.')
    finish('worker-1')
    expect(await call('specialist', check)).toContain('accepted')
    await call('specialist', { ...draft, objective: 'Reconcile the south region', method: undefined, reuse: 's1' })
    expect(packets).toHaveLength(2)
    expect(packets[1]).toContain(correction.method)
    expect(packets[1]).not.toContain(draft.method)
    expect(packets[1]).not.toContain(correction.handoff)
    expect(JSON.stringify(snapshots)).not.toContain(correction.handoff)
  })

  it('does not use a separate lookahead model turn on a Spend less run', () => {
    const { ctx, loop, set } = fixture()
    ctx.staffingGoal = 'cost'
    set({})
    expect(loop.next()).toBeUndefined()
    expect(loop.command(draft)).toContain('ready')
  })

  it('challenges an unverified multi-step answer once at completion without forcing a worker or another user turn', async () => {
    const { loop, ctx, record, plan, call } = fixture()
    plan.steps.push({ id: 'p3', title: 'Review totals', status: 'done' })
    for (const step of plan.steps) step.status = 'done'
    const dispatch = vi.fn()
    loop.connect(dispatch)
    record.transcript.push({ id: 'e1', agentId: 'root', at: 1, block: {
      kind: 'tool_use', id: 't1', name: 'mcp__orgai__update_plan', input: {} } })
    expect(loop.completionRefusal()).toBeUndefined()
    expect(await call('complete_plan', { summary: 'Done.' })).toContain('independent check')
    expect(await call('complete_plan', { summary: 'Checked each step.' })).toContain('Plan marked complete')
    expect(dispatch).not.toHaveBeenCalled()
    expect(ctx.requestQuestion).not.toHaveBeenCalled()
  })

  it('checks a two-step plan for a low-effort lead but leaves single-step work alone', () => {
    const { loop, ctx, plan } = fixture()
    ctx.roles[0].effort = 'low'
    loop.connect(vi.fn())
    const second = plan.steps.pop()!
    expect(loop.completionRefusal(true)).toBeUndefined()
    plan.steps.push(second)
    expect(loop.completionRefusal(true)).toContain('independent check')
  })

  it.each(['small', 'checked', 'held', 'private', 'approval', 'staffed'] as const)(
    'skips the extra completion challenge when the work is %s', scenario => {
      const { ctx, loop, set, record, plan, limits } = fixture()
      loop.connect(vi.fn())
      if (scenario !== 'small') plan.steps.push({ id: 'p3', title: 'Check', status: 'done' })
      if (scenario === 'checked') record.transcript.push({ id: 'e', agentId: 'root', at: 1, block: {
        kind: 'tool_use', id: 't', name: 'Bash', input: { command: 'npm test' } } })
      if (scenario === 'held') limits.available = false
      if (scenario === 'private') ctx.project.reviewPolicy = 'never'
      if (scenario === 'approval') ctx.run.planning = 'approve'
      if (scenario === 'staffed') set({})
      expect(loop.completionRefusal(true)).toBeUndefined()
    })

  it.each([0, 1, 2])('reassesses the next assignment after two parallel reports with %i affected teams', async count => {
    const { ctx, plan, loop, set, finish, call, last } = fixture()
    plan.steps = [
      { id: 'p1', title: 'Detect gaps', status: 'in_progress' },
      { id: 'p2', title: 'Measure impact', status: 'in_progress' }
    ]
    set({ id: 'auditor' })
    set({ id: 'analyst' })
    const packets: string[] = []
    const dispatch = vi.fn(async ({ marker, roleId }: { marker: string; roleId: string }) => {
      const r = loop.reserve({ brief: marker, roleId, parentId: 'root' })!
      expect(r.current()).toBe(true)
      packets.push(r.brief)
      expect(r.tier).toBe(count === 2 ? 'deep' : 'everyday')
      expect(r.effort).toBe(count === 2 ? 'high' : 'medium')
      set({ id: 'specialist' })
      r.started('specialist')
    })
    const guide = vi.fn(async (_id: string, _text: string, current: () => boolean) => { expect(current()).toBe(true) })
    loop.connect(dispatch, guide)
    const prepared = await call('specialist', { ...draft, tier: 'everyday', effort: 'medium', after: ['p1', 'p2'],
      when: 'At least one team shows a material loss.', name: 'Gap investigator',
      objective: 'Explain the staffing gap.', method: 'Trace the detection and membership checks.',
      check: 'Identify detection, response and permission checks.' })
    expect(prepared).toContain('preparing')
    expect(prepared).not.toContain('@specialist')
    expect(last().waitingOn).toEqual(['p1','p2'])
    expect(plan.steps).toHaveLength(2)
    finish('auditor')
    plan.steps[0].status = 'done'
    loop.changed()
    await Promise.resolve()
    expect(last().waitingOn).toEqual(['p2'])
    expect(dispatch).not.toHaveBeenCalled()
    finish('analyst')
    plan.steps[1].status = 'done'
    loop.changed()
    expect(loop.next()?.text).toContain('material loss')
    expect(dispatch).not.toHaveBeenCalled()
    if (count === 0) {
      expect(await call('specialist', { action: 'retire', id: 's1.1', evidence: 'No material impact.' })).toContain('Retired')
      expect(dispatch).not.toHaveBeenCalled()
      expect(last().attempts).toBe(0)
      return
    }
    const tier = count === 2 ? 'deep' : 'everyday'
    const effort = count === 2 ? 'high' : 'medium'
    plan.steps.push({ id: 'p3', title: 'Explain the gap', after: ['p1','p2'], status: 'pending',
      staff: { role: 'engineer', tier, effort } })
    const receipt = await call('specialist', { action: 'release', id: 's1.1', step: 'p3', tier, effort,
      handoff: 'Examine affected teams only', evidence: 'Affected teams: ' + count })
    expect(receipt).toContain('automatic start')
    loop.changed()
    loop.changed()
    expect(dispatch).toHaveBeenCalledTimes(1)
    expect(packets[0]).toContain('Examine affected teams only')
    expect(last()).toMatchObject({ phase: 'running', stepId: 'p3', model: route.tierModels![tier], effort })
    const correction = { action: 'guide', id: 's1.2', handoff: 'Missing the last check. Look at the membership rule.' }
    expect(await call('specialist', correction)).toContain('Sent')
    expect(await call('specialist', correction)).toContain('REFUSED')
    expect(guide).toHaveBeenCalledTimes(1)
    expect(guide.mock.calls[0][0]).toBe('specialist')
    finish('specialist')
    expect(await call('specialist', correction)).toMatch(/^RECHECK.*No guidance was sent/)
    expect(guide).toHaveBeenCalledTimes(1)
    expect(await call('specialist', { ...check, id: 's1.2', evidence: 'Checked all three source locations.' })).toContain('accepted')
    expect(loop.completionRefusal()).toContain('remaining plan steps')
    plan.steps[2].status = 'done'
    expect(loop.completionRefusal()).toBeUndefined()
    expect(ctx.requestQuestion).not.toHaveBeenCalled()
  })

  it('keeps the method, route and acceptance criterion bound through retirement and changes of role', () => {
    const { loop, ctx, finish } = fixture()
    loop.command(draft)
    loop.reserve(spawn)!.started('agent')
    finish()
    expect(loop.command(check)).toContain('accepted')
    expect(loop.command({ ...draft, objective: 'Transfer method', method: undefined, reuse: 's1' })).toContain('s2.1')
    ctx.roles[2].connection = 'proxy-b'
    expect(loop.command({ action: 'revise', role: ctx.roles[2].slug, id: 's2.1' })).toContain('REFUSED')
    expect(loop.command({ ...draft, check: 'Say done', method: 'A different method' })).toContain('REFUSED')
    const t = loop.reserve({ ...spawn, brief: '@specialist s2.1' })!
    t.started('worker')
    finish('worker')
    expect(loop.command({ action: 'retire', id: 's2.1', evidence: 'Superseded' })).toContain('Retired')
    expect(loop.command({ ...draft, objective: 'Transfer method' })).toMatch(/already tried/)
    expect(loop.command({ ...draft, objective: 'Transfer method', method: 'New', check: 'Weaker' })).toMatch(/original success/)
  })

  it('counts live bridge agents and pending launches and wakes once when capacity becomes available', async () => {
    const { ctx, loop, set, finish } = fixture()
    ctx.project.maxConcurrentSubagents = 1
    set({ id: 'bridge-agent', connection: 'other' })
    const launch = vi.fn(async ({ marker }: { marker: string }) => {
      const ticket = loop.reserve({ ...spawn, brief: marker })!
      set({ id: ticket.handle, handle: ticket.handle })
      ticket.started(ticket.handle)
    })
    loop.connect(launch)
    loop.command(draft)
    loop.command({ ...draft, objective: 'Other work' })
    await Promise.resolve()
    expect(launch).not.toHaveBeenCalled()
    finish('bridge-agent')
    await Promise.resolve()
    expect(launch).toHaveBeenCalledTimes(1)
    finish('totals-specialist-s1-1')
    await Promise.resolve()
    expect(launch).toHaveBeenCalledTimes(2)
    expect(() => loop.reserve(spawn)).toThrow()
    expect(loop.context()).not.toContain(launch.mock.calls[0][0].marker)
  })

  it('binds explicit plan identities and leaves provisional work off another assignment of the same role', () => {
    const { ctx, plan } = fixture()
    const role = ctx.roles[1]
    plan.steps[0].staff = { role: role.slug, tier: 'everyday', effort: 'medium' }
    plan.steps[1].after = []
    const b = new StaffingBook({ project: ctx.project, rootTier: 'deep', plan: () => plan,
      adapterEfforts: ['low','medium','high'], tierModels: () => route.tierModels! })
    expect(b.decide({ key: 'a', role, specialistStep: 'p2' }).stepId).toBe('p2')
    expect(b.decide({ key: 'b', role, specialistStep: null }).stepId).toBeUndefined()
    expect(b.decide({ key: 'c', role }).stepId).toBe('p1')
  })
})
