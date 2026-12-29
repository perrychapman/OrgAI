import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlanStep, RunPlan } from '@shared/types'
import {
  ContinuationDriver,
  continuationWaitMs,
  SET_PLAN_NUDGE,
  SET_PLAN_NUDGE_APPROVE,
  SET_PLAN_NUDGE_THOROUGH,
  SET_PLAN_SUMMARY,
  PLAN_APPROVAL_SPAWN_REFUSAL,
  planApprovalRefusal,
  drivablePlan,
  sameApprovedPlan,
  setPlanNudgeText,
  continueNudgeText,
  continueSummary,
  describePlanChange,
  limitReachedText,
  nextNudge,
  nextStep,
  nudgeBlocked,
  peerDeliveryBlocked,
  planNudgesApply,
  pathOverlaps,
  planProgressLabel,
  readyLine,
  readyReports,
  readySteps,
  remainingSteps,
  stepActivity,
  type ContinuationHost,
  type NudgeInput
} from './continuation'

const step = (id: string, title: string, status: PlanStep['status'] = 'pending', extra: Partial<PlanStep> = {}): PlanStep => ({ id, title, status, ...extra })

function plan(over: Partial<RunPlan> = {}): RunPlan {
  return {
    goal: 'Ship the feature',
    steps: [step('p1', 'Read the code', 'done'), step('p2', 'Implement it', 'in_progress'), step('p3', 'Verify: build and tests')],
    status: 'active',
    autoContinues: 0,
    updatedAt: 0,
    ...over
  }
}

function input(over: Partial<NudgeInput> = {}): NudgeInput {
  return {
    plan: plan(),
    kind: 'work',
    autoContinue: true,
    maxAutoContinues: 40,
    liveReports: 0,
    pendingInteractions: 0,
    rateLimited: false,
    stopping: false,
    turnsWithoutPlan: 0,
    ...over
  }
}

describe('nextNudge', () => {
  it('continues an active plan with steps left, with the exact reminder text', () => {
    const d = nextNudge(input())
    expect(d.kind).toBe('continue')
    expect(d.text).toBe(
      'Harness: plan 1 of 3 done. Remaining: p2 Implement it (in progress); p3 Verify: build and tests. ' +
        'Continue with the next step; mark steps with update_plan as you go. ' +
        "When all are done, run the project's verification (build/tests) and call complete_plan. " +
        'Stop only for a real decision: ask_user, or mark_blocked with the reason.'
    )
    expect(d.summary).toBe('Continuing: 1 of 3 steps done, next "Implement it".')
  })

  it('summarises a nudge in one human line', () => {
    expect(continueSummary(plan({ steps: [step('p1', 'A', 'done'), step('p2', 'B', 'pending')] }))).toBe('Continuing: 1 of 2 steps done, next "B".')
    expect(continueSummary(plan({ steps: [step('p1', 'A', 'done')] }))).toBe('Continuing: 1 of 1 step done, asked the orchestrator to verify and complete the plan.')
    const long = 'x'.repeat(120)
    expect(continueSummary(plan({ steps: [step('p1', long, 'pending')] }))).toBe(`Continuing: 0 of 1 step done, next "${'x'.repeat(79)}…".`)
    expect(limitReachedText(40)).toBe(
      'Automatic continues paused: this run reached its limit of 40. Reply to keep going, or raise "Max automatic continues per run" in project settings.'
    )
  })

  it('counts skipped steps as finished and marks blocked steps in the list', () => {
    const p = plan({ steps: [step('p1', 'A', 'skipped'), step('p2', 'B', 'blocked'), step('p3', 'C', 'done')] })
    expect(continueNudgeText(p)).toContain('plan 2 of 3 done. Remaining: p2 B (blocked).')
  })

  it('asks for verification and complete_plan when every step is done but the plan is still active', () => {
    const d = nextNudge(input({ plan: plan({ steps: [step('p1', 'A', 'done'), step('p2', 'B', 'skipped')] }) }))
    expect(d.kind).toBe('continue')
    expect(d.text).toContain('plan 2 of 2 done but not completed')
    expect(d.text).toContain('call complete_plan with a summary')
  })

  it('asks for a plan once, after the first completed turn without one', () => {
    expect(nextNudge(input({ plan: undefined, turnsWithoutPlan: 1 }))).toEqual({ kind: 'set-plan', text: SET_PLAN_NUDGE, summary: SET_PLAN_SUMMARY })
    // A pure direct answer on turn 1 needs no plan; later turns and live reports are unaffected.
    expect(nextNudge(input({ plan: undefined, turnsWithoutPlan: 1, directAnswerOnly: true }))).toEqual({ kind: 'none' })
    expect(nextNudge(input({ plan: undefined, turnsWithoutPlan: 1, directAnswerOnly: false }))).toEqual({ kind: 'set-plan', text: SET_PLAN_NUDGE, summary: SET_PLAN_SUMMARY })
    expect(nextNudge(input({ plan: undefined, turnsWithoutPlan: 1, directAnswerOnly: true, pendingInteractions: 1 })).kind).toBe('none')
    expect(SET_PLAN_NUDGE).toBe('Harness: before continuing, call set_plan with the goal and the concrete steps, then start every step that is ready together.')
    expect(nextNudge(input({ plan: undefined, turnsWithoutPlan: 2 })).kind).toBe('none')
    expect(nextNudge(input({ plan: undefined, turnsWithoutPlan: 0 })).kind).toBe('none')
  })

  it('Plan first: the set-plan nudge asks to finish investigating and plan, never to start a step early', () => {
    expect(nextNudge(input({ plan: undefined, turnsWithoutPlan: 1, planning: 'thorough' })).text).toBe(SET_PLAN_NUDGE_THOROUGH)
    expect(nextNudge(input({ plan: undefined, turnsWithoutPlan: 1, planning: 'approve' })).text).toBe(SET_PLAN_NUDGE_APPROVE)
    expect(setPlanNudgeText('quick')).toBe(SET_PLAN_NUDGE)
    expect(setPlanNudgeText(undefined)).toBe(SET_PLAN_NUDGE)
    for (const t of [SET_PLAN_NUDGE_THOROUGH, SET_PLAN_NUDGE_APPROVE]) {
      expect(t).toContain('read-only investigation')
      expect(t).not.toContain('start on step 1')
    }
    // A direct answer on turn 1 still needs no plan in these modes.
    expect(nextNudge(input({ plan: undefined, turnsWithoutPlan: 1, directAnswerOnly: true, planning: 'approve' })).kind).toBe('none')
  })

  it('Plan first: planApprovalRefusal refuses report spawns only in approve mode without an approved plan', () => {
    expect(planApprovalRefusal(undefined, undefined)).toBeUndefined()
    expect(planApprovalRefusal('thorough', undefined)).toBeUndefined()
    expect(planApprovalRefusal('approve', undefined)).toBe(PLAN_APPROVAL_SPAWN_REFUSAL)
    expect(planApprovalRefusal('approve', plan())).toBe(PLAN_APPROVAL_SPAWN_REFUSAL)
    expect(planApprovalRefusal('approve', plan({ approvedAt: 5 }))).toBeUndefined()
  })

  it("Plan first approve: an active plan without approvedAt is no plan to nudge (at most the one set-plan nudge)", () => {
    const wide = plan({ steps: [step('p1', 'A', 'pending', { staff: { role: 'engineer' } }), step('p2', 'B', 'pending', { paths: ['b'] })] })
    const slots = { free: 3, limit: 4 }
    // Never a continue or a ready nudge for the unapproved plan, with or without reports running.
    expect(nextNudge(input({ plan: plan(), planning: 'approve' }))).toEqual({ kind: 'none' })
    expect(nextNudge(input({ plan: wide, planning: 'approve', slots, liveReports: 1 }))).toEqual({ kind: 'none' })
    expect(nextNudge(input({ plan: wide, planning: 'approve', slots }))).toEqual({ kind: 'none' })
    // As no plan it earns the one set-plan nudge on the first plan-less turn, then nothing.
    expect(nextNudge(input({ plan: plan(), planning: 'approve', turnsWithoutPlan: 1 }))).toEqual({ kind: 'set-plan', text: SET_PLAN_NUDGE_APPROVE, summary: SET_PLAN_SUMMARY })
    expect(nextNudge(input({ plan: plan(), planning: 'approve', turnsWithoutPlan: 2 })).kind).toBe('none')
    // The same plan in the other modes is driven as before, and an approved one is too.
    expect(nextNudge(input({ plan: plan(), planning: 'thorough' })).kind).toBe('continue')
    expect(nextNudge(input({ plan: plan() })).kind).toBe('continue')
    expect(nextNudge(input({ plan: plan({ approvedAt: 5 }), planning: 'approve' })).kind).toBe('continue')
    expect(nextNudge(input({ plan: { ...wide, approvedAt: 5 }, planning: 'approve', slots })).kind).toBe('continue')
    expect(nextNudge(input({ plan: { ...wide, approvedAt: 5 }, planning: 'approve', slots, liveReports: 1 })).kind).toBe('ready')
    // A blocked or done unapproved plan stays blocked (no set-plan nudge over a user decision).
    expect(nextNudge(input({ plan: plan({ status: 'blocked' }), planning: 'approve', turnsWithoutPlan: 1 })).kind).toBe('none')
  })

  it('Plan first: drivablePlan and sameApprovedPlan', () => {
    const approved = plan({ approvedAt: 5, steps: [step('p1', 'A', 'pending', { staff: { role: 'e', tier: 'deep', effort: 'high' }, after: [], paths: ['a'] }), step('p2', 'B')] })
    expect(drivablePlan('approve', plan())).toBeUndefined()
    expect(drivablePlan('approve', approved)).toBe(approved)
    expect(drivablePlan('thorough', plan())).toBeDefined()
    expect(drivablePlan(undefined, undefined)).toBeUndefined()
    const blocked = plan({ status: 'blocked' })
    expect(drivablePlan('approve', blocked)).toBe(blocked)
    // Status, note, after and paths may change; goal, step ids, titles and staff may not.
    const moved = { ...approved, autoContinues: 4, steps: [step('p1', 'A', 'done', { staff: { role: 'e', tier: 'deep', effort: 'high' }, after: ['p2'], paths: ['z'], note: 'n' }), step('p2', 'B', 'in_progress')] }
    expect(sameApprovedPlan(approved, moved)).toBe(true)
    expect(sameApprovedPlan(approved, { ...moved, goal: 'other' })).toBe(false)
    expect(sameApprovedPlan(approved, { ...moved, steps: [...moved.steps, step('p3', 'C')] })).toBe(false)
    expect(sameApprovedPlan(approved, { ...moved, steps: [moved.steps[0], step('p2', 'B2')] })).toBe(false)
    expect(sameApprovedPlan(approved, { ...moved, steps: [{ ...moved.steps[0], staff: { role: 'e', tier: 'fast', effort: 'high' } }, moved.steps[1]] })).toBe(false)
    expect(sameApprovedPlan(approved, { ...moved, steps: [{ ...moved.steps[0], staff: undefined }, moved.steps[1]] })).toBe(false)
    expect(sameApprovedPlan(approved, { ...moved, steps: [moved.steps[0], { ...moved.steps[1], staff: { role: 'x' } }] })).toBe(false)
  })

  it('names the ready set and asks for it to start together when two or more steps are ready', () => {
    const wide = plan({
      steps: [
        step('p1', 'Design', 'done'),
        step('p2', 'API', 'pending', { staff: { role: 'implementer' } }),
        step('p3', 'UI', 'pending', { staff: { role: 'implementer' } }),
        step('p4', 'Docs', 'pending'),
        step('p5', 'Verify', 'pending', { after: ['p2', 'p3', 'p4'] })
      ]
    })
    expect(continueNudgeText(wide, 'code', { slots: { free: 6, limit: 8 }, ownRoles: ['lead'] })).toBe(
      'Harness: plan 1 of 5 done. Remaining: p2 API; p3 UI; p4 Docs; p5 Verify. ' +
        'Ready now: p2, p3, p4. Do not take them one by one: start the reports for p2, p3 together in one message (calls in one message run together); work on p4 yourself while they run. Mark steps with update_plan as you go. ' +
        "When all are done, run the project's verification (build/tests) and call complete_plan. " +
        'Stop only for a real decision: ask_user, or mark_blocked with the reason.'
    )
    expect(continueNudgeText(wide, 'code', { slots: { free: 1, limit: 8 }, ownRoles: ['lead'] })).toContain(
      'start the reports for p2 together in one message (calls in one message run together); start p3 when an agent slot frees up; work on p4 yourself while they run.'
    )
    expect(continueNudgeText(wide, 'code', { slots: { free: 0, limit: 8 }, ownRoles: ['lead'] })).toContain('start p2, p3 when an agent slot frees up; do p4 yourself, together where you can.')
    // The default input of nextNudge passes slots and own roles through.
    expect(nextNudge(input({ plan: wide, slots: { free: 6, limit: 8 }, ownRoles: ['lead'] })).text).toContain('Ready now: p2, p3, p4.')
  })

  it('keeps the one-step wording for a plan with no after, paths or staff (every step reads as ready there)', () => {
    const flat = plan({ steps: [step('p1', 'A'), step('p2', 'B'), step('p3', 'Verify')] })
    expect(continueNudgeText(flat)).toContain('Continue with the next step;')
    expect(nextNudge(input({ plan: flat, liveReports: 1, slots: { free: 6, limit: 8 }, ownRoles: ['lead'] })).kind).toBe('none')
  })

  it('caps the listed ready ids at 8 and counts the rest', () => {
    const many = plan({ steps: Array.from({ length: 11 }, (_, i) => step(`p${i + 1}`, `S${i + 1}`, 'pending', { paths: [`f${i}`] })) })
    expect(continueNudgeText(many)).toContain('Ready now: p1, p2, p3, p4, p5, p6, p7, p8 and 3 more. Do not take them one by one: do p1, p2, p3, p4, p5, p6, p7, p8 and 3 more yourself, together where you can.')
  })

  it('stays quiet for finished and blocked plans', () => {
    expect(nextNudge(input({ plan: plan({ status: 'done' }) })).kind).toBe('none')
    expect(nextNudge(input({ plan: plan({ status: 'blocked', blockedReason: 'Pick a database' }) })).kind).toBe('none')
  })

  it('stops at the automatic-continue limit and says so', () => {
    expect(nextNudge(input({ plan: plan({ autoContinues: 39 }) })).kind).toBe('continue')
    expect(nextNudge(input({ plan: plan({ autoContinues: 40 }) }))).toEqual({ kind: 'none', limitReached: true })
    expect(nextNudge(input({ maxAutoContinues: 0 }))).toEqual({ kind: 'none', limitReached: true })
  })

  it.each([
    ['setup runs', { kind: 'setup' as const }],
    ['autoContinue off', { autoContinue: false }],
    ['live reports', { liveReports: 2 }],
    ['pending cards', { pendingInteractions: 1 }],
    ['rate limits', { rateLimited: true }],
    ['stopping', { stopping: true }],
    ['a busy orchestrator', { orchestratorBusy: true }]
  ])('never nudges for %s', (_label, over) => {
    expect(nextNudge(input(over))).toEqual({ kind: 'none' })
    expect(nextNudge(input({ ...over, plan: undefined, turnsWithoutPlan: 1 }))).toEqual({ kind: 'none' })
    expect(nudgeBlocked(input(over))).not.toBeNull()
  })

  it('a blocked condition wins over the limit', () => {
    expect(nextNudge(input({ liveReports: 1, plan: plan({ autoContinues: 99 }) }))).toEqual({ kind: 'none' })
  })
})

describe('peerDeliveryBlocked', () => {
  const ok = { held: false, rateLimited: false, pendingInteractions: 0 }
  it('allows delivery to a run that is not waiting on its user', () => {
    expect(peerDeliveryBlocked(ok)).toBeNull()
  })
  it('holds messages for an interrupted, rate-limited or waiting run, the user stop first', () => {
    expect(peerDeliveryBlocked({ ...ok, held: true })).toBe('held')
    expect(peerDeliveryBlocked({ ...ok, rateLimited: true })).toBe('rate limited')
    expect(peerDeliveryBlocked({ ...ok, pendingInteractions: 2 })).toBe('waiting for the user')
    expect(peerDeliveryBlocked({ held: true, rateLimited: true, pendingInteractions: 1 })).toBe('held')
  })
})

describe('plan helpers', () => {
  it('reports progress, the next step and the step in progress', () => {
    const p = plan()
    expect(planProgressLabel(p)).toBe('1/3 steps')
    expect(remainingSteps(p).map((s) => s.id)).toEqual(['p2', 'p3'])
    expect(nextStep(p)?.id).toBe('p2')
    expect(nextStep(plan({ steps: [step('p1', 'A', 'done'), step('p2', 'B')] }))?.id).toBe('p2')
    expect(stepActivity(p)).toBe('Implement it')
    expect(stepActivity(plan({ status: 'done' }))).toBeUndefined()
    expect(stepActivity(undefined)).toBeUndefined()
  })

  it('describes plan changes and ignores bookkeeping', () => {
    const p = plan()
    expect(describePlanChange(undefined, p)).toBe('Plan set: Ship the feature (3 steps).')
    expect(describePlanChange(p, { ...p, autoContinues: 3, updatedAt: 9 })).toBeNull()
    expect(describePlanChange(p, { ...p, steps: p.steps.map((s) => ({ ...s, status: 'done' as const })) })).toBe('Plan updated: 3 of 3 steps done.')
    expect(describePlanChange(p, { ...p, status: 'done' })).toBe('Plan complete: 1 of 3 steps done.')
    expect(describePlanChange(p, { ...p, status: 'blocked', blockedReason: 'Need a key' })).toBe('Plan blocked: Need a key')
    expect(describePlanChange({ ...p, status: 'blocked' }, p)).toBe('Plan active again: 1 of 3 steps done.')
  })
})

describe('ContinuationDriver', () => {
  let current: RunPlan | undefined
  let host: ContinuationHost & { nudges: [string, string, string][]; told: string[]; logs: [string, string][] }

  beforeEach(() => {
    vi.useFakeTimers()
    current = plan()
    const nudges: [string, string, string][] = []
    const told: string[] = []
    const logs: [string, string][] = []
    host = {
      kind: 'work',
      autoContinue: true,
      maxAutoContinues: 2,
      delayMs: 1500,
      getPlan: () => current,
      updatePlan: vi.fn(async (p: RunPlan) => {
        current = p
      }),
      liveReports: () => 0,
      pendingInteractions: () => 0,
      rateLimited: () => false,
      stopping: () => false,
      orchestratorBusy: () => false,
      nudge: (text, activity, summary) => nudges.push([text, activity, summary]),
      log: (level, message) => logs.push([level, message]),
      tellUser: (text) => told.push(text),
      nudges,
      told,
      logs
    }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('treats blocked steps with explicitly pending evidence like pending ones, including downstream work', async () => {
    current = plan({ steps: [step('p1','Wait for measurements','blocked',{ work: { evidence: 'pending' } }),
      step('p2','Recompute','pending',{ after: ['p1'] }), step('p3','Check result','pending',{ after: ['p2'] })] })
    const d = new ContinuationDriver({ ...host, sessionLoop: {
      expectsDecision: () => true, next: () => undefined, delivered: vi.fn(), completionRefusal: () => undefined
    } })
    expect((await d.evaluate()).kind).toBe('none')
    expect(current.autoContinues).toBe(0)
    current.steps[1].status = 'in_progress'
    expect((await d.evaluate()).kind).toBe('continue')
    current.steps[1].status = 'pending'
    current.steps[0].work = { evidence: 'missing' }
    expect((await d.evaluate()).kind).toBe('continue')
    d.dispose()
  })

  it('keeps recovery active for an ordinary blocker with no pending external input', async () => {
    current = plan({ steps: [step('p1','Run checks','blocked')] })
    const d = new ContinuationDriver(host)
    expect((await d.evaluate()).kind).toBe('continue')
    expect((await d.evaluate()).kind).toBe('continue')
    expect(host.nudges.every(([message]) => message.includes('Run checks'))).toBe(true)
    d.dispose()
  })

  it.each([
    ['pending', false], ['blocked', false], ['pending', true], ['blocked', true]
  ] as const)('preserves a CI watch through %s evidence (already returned %s)', async (status,early) => {
    current = plan({ steps: [step('p1','Review CI',status,{ work: { evidence: 'pending' } })] })
    const d = new ContinuationDriver({ ...host, sessionLoop: {
      expectsDecision: () => true, next: () => undefined, delivered: vi.fn(), completionRefusal: () => undefined
    } })
    const poll = vi.fn(async ():Promise<string|undefined> => early ? 'Success.' : undefined)
    expect(d.watchCi(42,poll)).toContain('Watching')
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(2200)
    if (!early) {
      expect(host.nudges).toHaveLength(0)
      expect(d.isSettledForTurn(1)).toBe(false)
      expect(current.autoContinues).toBe(0)
      poll.mockResolvedValue('Success.')
      await vi.advanceTimersByTimeAsync(60_000)
    }
    expect(host.nudges).toHaveLength(1)
    expect(host.nudges[0][0]).toContain('run 42: Success.')
    expect(current.autoContinues).toBe(1)
    d.dispose()
  })

  it.each(['hold','steer','new-turn','card','disabled','handoff','report','unblocked','limit'] as const)(
    'withholds an outdated blocker reminder when %s arrives during the plan write', async change => {
      current = plan({ steps: [step('p1','Obtain evidence','blocked')] })
      let changed=false
      const d:ContinuationDriver = new ContinuationDriver({
        ...host, sessionLoop: {
          expectsDecision: () => true, next: () => undefined, delivered: vi.fn(), completionRefusal: () => undefined,
          handoffPending: () => changed && change==='handoff'
        },
        liveReports: () => Number(changed && change==='report'),
        pendingInteractions: () => Number(changed && change==='card'),
        get autoContinue() { return !(changed && change==='disabled') },
        get maxAutoContinues() { return changed && change==='limit' ? 0 : 3 },
        updatePlan: async p => {
          current=p
          changed=true
          if(change==='hold') d.hold()
          if(change==='steer') d.userMessage()
          if(change==='new-turn') d.turnEnded(2)
          if(change==='unblocked') current.steps[0].status='in_progress'
        }
      })
      expect((await d.evaluate()).kind).toBe('none')
      expect(host.nudges).toHaveLength(0)
      if (change === 'steer') expect(d.isSettledForTurn(0)).toBe(false)
      d.dispose()
    })

  it('lets the final permitted reminder through when the host updates the plan in place',async()=>{
    current = plan({ steps: [step('p1','Wait for reply','blocked')] })
    const d=new ContinuationDriver({ ...host, maxAutoContinues:1,
      updatePlan: async p=>{ Object.assign(current!,p) }, sessionLoop: {
        expectsDecision: () => true, next: () => undefined, delivered: vi.fn(), completionRefusal: () => undefined
      }
    })
    await d.evaluate()
    expect(host.nudges).toHaveLength(1)
    d.dispose()
  })

  it.each(['card','report','rate-limit','busy'] as const)('delivers a CI result once after a %s arrives during the last plan write', async change => {
    let blocked = false
    const updatePlan = vi.fn(async (p:RunPlan) => { current=p; blocked=true })
    const d=new ContinuationDriver({ ...host, maxAutoContinues:1, updatePlan,
      pendingInteractions: () => Number(blocked && change==='card'),
      liveReports: () => Number(blocked && change==='report'),
      rateLimited: () => blocked && change==='rate-limit',
      orchestratorBusy: () => blocked && change==='busy'
    })
    d.watchCi(42, async () => 'Passing.')
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(15000)
    expect(current?.autoContinues).toBe(1)
    expect(d.isSettledForTurn(1)).toBe(false)
    expect(host.nudges).toHaveLength(0)
    blocked=false
    await vi.advanceTimersByTimeAsync(30000)
    expect(updatePlan).toHaveBeenCalledTimes(1)
    expect(host.nudges).toHaveLength(1)
    expect(host.nudges[0][0]).toContain('run 42: Passing.')
    d.dispose()
  })

  it.each([1, 3])('shares a CI reservation across a turn ending mid-write at limit %s',async limit=>{
    let finish!:()=>void
    const updatePlan=vi.fn(async (p:RunPlan)=>{
      current=p
      await new Promise<void>(resolve=>{finish=resolve})
    })
    const d=new ContinuationDriver({...host,maxAutoContinues:limit,updatePlan})
    d.watchCi(42,async ()=>'Success.')
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(current?.autoContinues).toBe(1)
    d.turnEnded(2)
    await vi.advanceTimersByTimeAsync(8000)
    expect(host.nudges).toHaveLength(0)
    expect(d.isSettledForTurn(2)).toBe(false)
    finish()
    await vi.advanceTimersByTimeAsync(15000)
    expect(updatePlan).toHaveBeenCalledTimes(1)
    expect(host.nudges).toHaveLength(1)
    expect(host.nudges[0][0]).toContain('run 42: Success.')
    d.dispose()
  })

  it('rolls back only the reservation after a rejected CI counter write',async()=>{
    const updatePlan=vi.fn(async(p:RunPlan)=>{ current=p }).mockRejectedValueOnce(new Error('write refused'))
    const d=new ContinuationDriver({...host,maxAutoContinues:1,updatePlan})
    d.watchCi(42,async ()=>'Passing.')
    await vi.advanceTimersByTimeAsync(0)
    await expect(d.evaluate()).rejects.toThrow('write refused')
    expect(host.nudges).toHaveLength(0)
    await d.evaluate()
    expect(updatePlan).toHaveBeenCalledTimes(2)
    expect(current?.autoContinues).toBe(1)
    expect(host.nudges[0][0]).toContain('run 42: Passing.')
    d.dispose()
  })

  it.each(['steer','interrupt','cap'] as const)('honors %s during CI delivery and preserves only a valid watch',async change=>{
    let limit=1
    const d:ContinuationDriver=new ContinuationDriver({ ...host, get maxAutoContinues(){ return limit },
      updatePlan: async p=>{
        current=p
        if(change==='steer') d.userMessage()
        if(change==='interrupt') d.hold()
        if(change==='cap') limit=0
      }
    })
    d.watchCi(105,async ()=>'Review required.')
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(30000)
    expect(host.nudges).toHaveLength(0)
    d.turnEnded(2)
    await vi.advanceTimersByTimeAsync(30000)
    expect(host.nudges).toHaveLength(change==='steer' ? 1 : 0)
    if(change==='steer') expect(host.nudges[0][0]).toContain('run 105: Review required.')
    d.dispose()
  })

  it('keeps CI pending without spending turns, then resumes once with the result', async () => {
    const d = new ContinuationDriver(host)
    const poll = vi.fn(async (): Promise<string | undefined> => undefined)
    expect(d.watchCi(42, poll)).toContain('Watching')
    expect(d.watchCi(99, poll)).toContain('Already watching')
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(599_999)
    expect(poll).toHaveBeenCalledTimes(20)
    expect(host.updatePlan).not.toHaveBeenCalled()
    expect(host.nudges).toEqual([])
    expect(d.isSettledForTurn(1)).toBe(false)
    poll.mockResolvedValue('Completed with conclusion failure.')
    await vi.advanceTimersByTimeAsync(90_000)
    expect(host.nudges).toHaveLength(1)
    expect(host.nudges[0][0]).toContain('run 42: Completed with conclusion failure.')
    expect(current?.autoContinues).toBe(1)
    expect(poll).toHaveBeenCalledTimes(21)
  })

  it('keeps checking while chatting and delivers a result only after the reply', async () => {
    const d = new ContinuationDriver(host)
    const poll = vi.fn(async (): Promise<string | undefined> => undefined)
    d.watchCi(42, poll)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(2000)
    d.userMessage()
    poll.mockResolvedValue('Completed with conclusion success.')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(poll).toHaveBeenCalledTimes(2)
    expect(host.nudges).toEqual([])
    d.turnEnded(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(host.nudges).toHaveLength(1)
    expect(host.nudges[0][0]).toContain('run 42: Completed with conclusion success.')
  })

  it.each(['hold', 'dispose'] as const)('cancels in-flight CI on %s', async (action) => {
    const d = new ContinuationDriver(host)
    let finish!: (s: string) => void
    const poll = vi.fn((_signal: AbortSignal) => new Promise<string>((resolve) => { finish = resolve }))
    d.watchCi(42, poll)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(2000)
    d[action]()
    expect(poll.mock.calls[0][0].aborted).toBe(true)
    finish('success')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(host.nudges).toEqual([])
    expect(host.updatePlan).not.toHaveBeenCalled()
  })

  it('delivers buffered CI after transient provider recovery', async () => {
    const d = new ContinuationDriver({ ...host, recoveryDelaysMs: [100] })
    d.watchCi(42, async () => 'Completed with conclusion success.')
    expect(d.turnFailed(1, { transient: true })).toBe(true)
    await vi.advanceTimersByTimeAsync(200)
    expect(host.nudges).toHaveLength(1)
    d.turnEnded(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(host.nudges[1][0]).toContain('run 42: Completed with conclusion success.')
  })

  it('keeps CI when a report wakes the root before a retry', async () => {
    let busy = false
    const d = new ContinuationDriver({ ...host, orchestratorBusy: () => busy, recoveryDelaysMs: [100] })
    d.watchCi(42, async () => 'Completed with conclusion success.')
    expect(d.turnFailed(1, { transient: true })).toBe(true)
    busy = true
    await vi.advanceTimersByTimeAsync(200)
    expect(host.nudges).toHaveLength(0)
    busy = false
    d.turnEnded(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(host.nudges[0][0]).toContain('run 42: Completed with conclusion success.')
  })

  it('holds the result through reports and decisions until idle', async () => {
    let blocked = true
    const d = new ContinuationDriver({ ...host, liveReports: () => Number(blocked), pendingInteractions: () => Number(blocked) })
    const poll = vi.fn(async () => 'Completed with conclusion success.')
    d.watchCi(42, poll)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(12_000)
    expect(host.nudges).toEqual([])
    blocked = false
    await vi.advanceTimersByTimeAsync(12_000)
    expect(host.nudges).toHaveLength(1)
    expect(poll).toHaveBeenCalledTimes(1)
    expect(host.nudges[0][0]).toContain('run 42: Completed with conclusion success.')
  })

  it('shares a slow check across a peer wake and only resumes the latest turn', async () => {
    const d = new ContinuationDriver(host)
    let finish!: (s: string) => void
    const poll = vi.fn(() => new Promise<string>((resolve) => { finish = resolve }))
    d.watchCi(42, poll)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(2000)
    d.turnEnded(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(poll).toHaveBeenCalledTimes(1)
    finish('success')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(host.nudges).toHaveLength(1)
    expect(current?.autoContinues).toBe(1)
  })

  it('rechecks the budget before another poll and never overrides a disabled driver', async () => {
    let limit = 2
    const d = new ContinuationDriver({ ...host, get maxAutoContinues() { return limit } })
    const poll = vi.fn(async () => undefined)
    d.watchCi(42, poll)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(2000)
    limit = 0
    await vi.advanceTimersByTimeAsync(60_000)
    expect(poll).toHaveBeenCalledTimes(1)
    expect(d.isSettledForTurn(1)).toBe(true)
    expect(host.nudges).toEqual([])
    expect(d.watchCi(42, poll)).toContain('unavailable')
  })

  it('waits for the delay, then counts the continue and names the next step', async () => {
    const d = new ContinuationDriver(host)
    d.turnEnded()
    await vi.advanceTimersByTimeAsync(1400)
    expect(host.nudges).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(200)
    expect(host.nudges).toHaveLength(1)
    expect(host.nudges[0][0]).toContain('Harness: plan 1 of 3 done.')
    expect(host.nudges[0][1]).toBe('Continuing: Implement it')
    expect(host.nudges[0][2]).toBe('Continuing: 1 of 3 steps done, next "Implement it".')
    expect(current?.autoContinues).toBe(1)
    expect(host.logs.some(([l, m]) => l === 'info' && m.startsWith('Automatic continue 1 of 2'))).toBe(true)
  })

  it('re-checks the conditions after the delay', async () => {
    let busy = false
    host.orchestratorBusy = () => busy
    const d = new ContinuationDriver(host)
    d.turnEnded()
    busy = true // a report landed and woke the orchestrator meanwhile
    await vi.advanceTimersByTimeAsync(2000)
    expect(host.nudges).toHaveLength(0)
  })

  it('warns once at the limit and tells the user', async () => {
    current = plan({ autoContinues: 2 })
    const d = new ContinuationDriver(host)
    expect(await d.evaluate()).toEqual({ kind: 'none', limitReached: true })
    await d.evaluate()
    expect(host.told).toEqual([limitReachedText(2)])
    expect(host.logs.filter(([l]) => l === 'warn')).toHaveLength(1)
    expect(host.nudges).toHaveLength(0)
  })

  it("reads the host's planning mode for the set-plan nudge", async () => {
    current = undefined
    const d = new ContinuationDriver({ ...host, planning: 'thorough' })
    expect((await d.evaluate()).text).toBe(SET_PLAN_NUDGE_THOROUGH)
    expect(host.nudges[0][0]).toBe(SET_PLAN_NUDGE_THOROUGH)
  })

  it('Plan first approve: the driver treats an unapproved active plan as no plan and keeps an approved one on a bump', async () => {
    current = plan()
    const d = new ContinuationDriver({ ...host, planning: 'approve' })
    expect((await d.evaluate()).text).toBe(SET_PLAN_NUDGE_APPROVE)
    expect((await d.evaluate()).kind).toBe('none')
    expect(host.updatePlan).not.toHaveBeenCalled()
    expect(current?.autoContinues).toBe(0)
    // Approved: it continues, and the bump rewrites the plan with the approval still on it.
    current = plan({ approvedAt: 7 })
    const e = new ContinuationDriver({ ...host, planning: 'approve' })
    expect((await e.evaluate()).kind).toBe('continue')
    expect(current?.autoContinues).toBe(1)
    expect(current?.approvedAt).toBe(7)
  })

  it('asks for a plan once when there is none', async () => {
    current = undefined
    const d = new ContinuationDriver(host)
    expect((await d.evaluate()).kind).toBe('set-plan')
    expect(host.nudges[0]).toEqual([SET_PLAN_NUDGE, 'Planning the work…', SET_PLAN_SUMMARY])
    expect((await d.evaluate()).kind).toBe('none')
    expect(host.updatePlan).not.toHaveBeenCalled()
  })

  it('a blocked first turn does not use up the set-plan reminder', async () => {
    current = undefined
    let reports = 1
    host.liveReports = () => reports
    const d = new ContinuationDriver(host)
    expect((await d.evaluate()).kind).toBe('none')
    reports = 0
    expect((await d.evaluate()).kind).toBe('set-plan')
  })

  it('isHeld is true from hold until the next user message', () => {
    const d = new ContinuationDriver(host)
    expect(d.isHeld()).toBe(false)
    d.hold()
    expect(d.isHeld()).toBe(true)
    d.turnEnded()
    expect(d.isHeld()).toBe(true)
    d.userMessage()
    expect(d.isHeld()).toBe(false)
  })

  it('hold stops nudges until the user speaks; userMessage cancels a pending check', async () => {
    const d = new ContinuationDriver(host)
    d.hold()
    expect((await d.evaluate()).kind).toBe('none')
    d.userMessage()
    d.turnEnded()
    d.userMessage()
    await vi.advanceTimersByTimeAsync(3000)
    expect(host.nudges).toHaveLength(0)
    expect((await d.evaluate()).kind).toBe('continue')
  })

  it('does nothing for setup runs, with autoContinue off, or after dispose', async () => {
    for (const over of [{ kind: 'setup' as const }, { autoContinue: false }]) {
      const d = new ContinuationDriver({ ...host, ...over })
      d.turnEnded()
      await vi.advanceTimersByTimeAsync(2000)
    }
    const d = new ContinuationDriver(host)
    d.turnEnded()
    d.dispose()
    await vi.advanceTimersByTimeAsync(2000)
    expect(host.nudges).toHaveLength(0)
  })
})

describe('planNudgesApply (UX M5: a single-assistant Chat is a conversation)', () => {
  const quick = (team: 'single' | 'default') => ({ folder: '/w', team, allowEdits: false, gitRepo: false })

  it('applies to work runs and Chats with the default team only', () => {
    expect(planNudgesApply({ kind: 'work' })).toBe(true)
    expect(planNudgesApply({ kind: 'work', quick: quick('default') })).toBe(true)
    expect(planNudgesApply({ kind: 'work', quick: quick('single') })).toBe(false)
    expect(planNudgesApply({ kind: 'setup' })).toBe(false)
    expect(planNudgesApply({ kind: 'mcp-assist' })).toBe(false)
  })

  it('is off for a single-agent work run of a stored project (RunSummary.team)', () => {
    expect(planNudgesApply({ kind: 'work', team: 'single' })).toBe(false)
  })

  function driverFor(run: Parameters<typeof planNudgesApply>[0], current: RunPlan | undefined) {
    const nudges: string[] = []
    const d = new ContinuationDriver({
      kind: run.kind,
      autoContinue: planNudgesApply(run),
      delayMs: 10,
      getPlan: () => current,
      updatePlan: async () => {},
      liveReports: () => 0,
      pendingInteractions: () => 0,
      rateLimited: () => false,
      stopping: () => false,
      orchestratorBusy: () => false,
      nudge: (text) => nudges.push(text),
      log: () => {},
      tellUser: () => {}
    })
    return { d, nudges }
  }

  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('single: no set-plan or continue nudge at turn end, and the interrupt hold still works', async () => {
    for (const current of [undefined, plan()]) {
      const { d, nudges } = driverFor({ kind: 'work', quick: quick('single') }, current)
      d.turnEnded()
      await vi.advanceTimersByTimeAsync(100)
      expect(nudges).toEqual([])
      expect((await d.evaluate()).kind).toBe('none')
      d.hold()
      expect(d.isHeld()).toBe(true)
      d.userMessage()
      expect(d.isHeld()).toBe(false)
      d.dispose()
    }
  })

  it('default team: unchanged (asks for a plan, then continues one)', async () => {
    const first = driverFor({ kind: 'work', quick: quick('default') }, undefined)
    first.d.turnEnded()
    await vi.advanceTimersByTimeAsync(100)
    expect(first.nudges).toEqual([SET_PLAN_NUDGE])
    const second = driverFor({ kind: 'work', quick: quick('default') }, plan())
    second.d.turnEnded()
    await vi.advanceTimersByTimeAsync(100)
    expect(second.nudges).toHaveLength(1)
    expect(second.nudges[0]).toContain('Harness: plan 1 of 3 done.')
  })
})

describe('nudge wording per project kind', () => {
  it('code keeps the verification wording, engagements review the deliverables', () => {
    const code = nextNudge(input())
    expect(code.text).toContain("run the project's verification (build/tests)")
    const eng = nextNudge(input({ projectKind: 'engagement' }))
    expect(eng.text).toContain('review the deliverables against the brief')
    expect(eng.text).not.toMatch(/build\/tests|verification/)
    const done = plan({ steps: [step('p1', 'A', 'done')] })
    expect(nextNudge(input({ plan: done })).text).toContain("Run the project's verification (build/tests)")
    const finish = nextNudge(input({ plan: done, projectKind: 'engagement' })).text
    expect(finish).toContain('Review the deliverables against the brief and call complete_plan')
    expect(finish).not.toMatch(/build\/tests/)
  })

  it('the driver passes the host project kind to the decision and the activity line', async () => {
    vi.useFakeTimers()
    try {
      const nudges: [string, string, string][] = []
      const done = plan({ steps: [step('p1', 'A', 'done')] })
      const d = new ContinuationDriver({
        kind: 'work',
        maxAutoContinues: 5,
        delayMs: 10,
        projectKind: 'engagement',
        getPlan: () => done,
        updatePlan: async () => {},
        liveReports: () => 0,
        pendingInteractions: () => 0,
        rateLimited: () => false,
        stopping: () => false,
        orchestratorBusy: () => false,
        nudge: (text, activity, summary) => nudges.push([text, activity, summary]),
        log: () => {},
        tellUser: () => {}
      })
      d.turnEnded()
      await vi.advanceTimersByTimeAsync(50)
      expect(nudges).toHaveLength(1)
      expect(nudges[0][0]).toContain('Review the deliverables')
      expect(nudges[0][1]).toBe('Continuing: review')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ContinuationDriver turn-generation settlement (cli-spec 6.2(2))', () => {
  let current: RunPlan | undefined
  let host: ContinuationHost & { nudges: string[]; settled: number[] }

  beforeEach(() => {
    vi.useFakeTimers()
    current = plan()
    const nudges: string[] = []
    const settled: number[] = []
    host = {
      kind: 'work',
      autoContinue: true,
      maxAutoContinues: 5,
      delayMs: 1500,
      getPlan: () => current,
      updatePlan: async (p: RunPlan) => {
        current = p
      },
      liveReports: () => 0,
      pendingInteractions: () => 0,
      rateLimited: () => false,
      stopping: () => false,
      orchestratorBusy: () => false,
      nudge: (text) => nudges.push(text),
      log: () => undefined,
      tellUser: () => undefined,
      onSettled: (gen) => settled.push(gen),
      nudges,
      settled
    }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('settles at once when the driver is off (setup run, autoContinue false)', () => {
    for (const over of [{ kind: 'setup' as const }, { autoContinue: false }]) {
      const settled: number[] = []
      const d = new ContinuationDriver({ ...host, ...over, onSettled: (g) => settled.push(g) })
      expect(d.isSettledForTurn(1)).toBe(false)
      d.turnEnded(1)
      expect(d.isSettledForTurn(1)).toBe(true)
      expect(settled).toEqual([1])
      d.turnEnded(2)
      expect(d.isSettledForTurn(2)).toBe(true)
      expect(d.isSettledForTurn(1)).toBe(false)
    }
  })

  it('a missing turnGen counts up from the previous one', () => {
    const d = new ContinuationDriver({ ...host, autoContinue: false })
    d.turnEnded()
    d.turnEnded()
    expect(d.turnGen).toBe(2)
    expect(d.isSettledForTurn(2)).toBe(true)
  })

  it('is not settled while the timer is pending and settles after a none evaluation', async () => {
    current = plan({ status: 'done' })
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    expect(d.isSettledForTurn(1)).toBe(false)
    await vi.advanceTimersByTimeAsync(1400)
    expect(d.isSettledForTurn(1)).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    expect(d.isSettledForTurn(1)).toBe(true)
    expect(host.settled).toEqual([1])
    expect(host.nudges).toHaveLength(0)
  })

  it('is not settled while evaluate runs; a nudged turn stays unsettled', async () => {
    let release!: () => void
    host.updatePlan = (p: RunPlan) =>
      new Promise<void>((r) => {
        current = p
        release = r
      })
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1600)
    // The continue decision waits on updatePlan: the evaluation is in flight.
    expect(d.isSettledForTurn(1)).toBe(false)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(host.nudges).toHaveLength(1)
    expect(d.isSettledForTurn(1)).toBe(false)
    expect(host.settled).toEqual([])
  })

  it('a nudged turn stays unsettled until the next generation settles', async () => {
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges).toHaveLength(1)
    expect(d.isSettledForTurn(1)).toBe(false)
    current = { ...current!, status: 'done' }
    d.turnEnded(2)
    expect(d.isSettledForTurn(2)).toBe(false)
    await vi.advanceTimersByTimeAsync(1600)
    expect(d.isSettledForTurn(2)).toBe(true)
    expect(host.settled).toEqual([2])
  })

  it('a limit-reached evaluation settles the generation', async () => {
    current = plan({ autoContinues: 5 })
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges).toHaveLength(0)
    expect(d.isSettledForTurn(1)).toBe(true)
  })

  it('skipTurn settles a failed or interrupted turn without a timer or a nudge', async () => {
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    d.skipTurn(2)
    expect(d.isSettledForTurn(2)).toBe(true)
    expect(host.settled).toEqual([2])
    await vi.advanceTimersByTimeAsync(3000)
    expect(host.nudges).toHaveLength(0)
    expect(d.turnGen).toBe(2)
  })

  it('a turn-1 pure direct answer (no tools, no reports, no cards) gets no set-plan nudge and settles', async () => {
    current = undefined
    host.directAnswerTurn = () => true
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges).toHaveLength(0)
    expect(d.isSettledForTurn(1)).toBe(true)
    expect(d.nudgeTurn1Sent).toBe(true)
  })

  it('after a turn-1 direct answer, the next plan-less work turn still gets the set-plan nudge', async () => {
    current = undefined
    let direct = true
    host.directAnswerTurn = () => direct
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges).toHaveLength(0)
    // The user asks for work; the orchestrator uses tools and stops without a plan.
    d.userMessage()
    expect(d.nudgeTurn1Sent).toBe(false)
    direct = false
    d.turnEnded(2)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges).toHaveLength(1)
    expect(d.nudgeTurn1Sent).toBe(true)
    delete host.directAnswerTurn
  })

  it('a turn-1 answer that used tools, or a host without the signal, still gets the set-plan nudge', async () => {
    current = undefined
    host.directAnswerTurn = () => false
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges).toHaveLength(1)
    delete host.directAnswerTurn
    current = undefined
    const d2 = new ContinuationDriver(host)
    expect(d2.nudgeTurn1Sent).toBe(false)
  })

  it('nudgeTurn1Sent turns true once the set-plan nudge is sent', async () => {
    current = undefined
    const d = new ContinuationDriver(host)
    expect(d.nudgeTurn1Sent).toBe(false)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1600)
    expect(d.nudgeTurn1Sent).toBe(true)
    expect(d.isSettledForTurn(1)).toBe(false)
    d.turnEnded(2)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges).toHaveLength(1)
    expect(d.isSettledForTurn(2)).toBe(true)
  })

  it('userMessage cancels a pending timer and unsettles the generation', async () => {
    current = plan({ status: 'done' })
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1600)
    expect(d.isSettledForTurn(1)).toBe(true)
    d.userMessage()
    expect(d.isSettledForTurn(1)).toBe(false)
    d.turnEnded(2)
    d.userMessage()
    await vi.advanceTimersByTimeAsync(3000)
    expect(d.isSettledForTurn(2)).toBe(false)
    expect(host.settled).toEqual([1])
  })

  it('hold with a pending timer settles that generation', () => {
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    d.hold()
    expect(d.isSettledForTurn(1)).toBe(true)
  })

  it('reads autoContinue and maxAutoContinues through getters at every check', async () => {
    let auto = true
    let max = 5
    const live: ContinuationHost = {
      ...host,
      get autoContinue() {
        return auto
      },
      get maxAutoContinues() {
        return max
      }
    }
    const d = new ContinuationDriver(live)
    max = 0
    expect(await d.evaluate()).toEqual({ kind: 'none', limitReached: true })
    max = 5
    expect((await d.evaluate()).kind).toBe('continue')
    auto = false
    d.turnEnded(3)
    expect(d.isSettledForTurn(3)).toBe(true)
    await vi.advanceTimersByTimeAsync(3000)
    expect(host.nudges).toHaveLength(1)
  })
})

describe('continuationWaitMs', () => {
  const base = { delayMs: 1500, liveReports: 0, now: 100_000, known: true }
  it('waits the full delay when the host does not report report end times', () => {
    expect(continuationWaitMs({ ...base, known: false })).toBe(1500)
    expect(continuationWaitMs({ ...base, known: false, lastReportEndedAt: 100_000 })).toBe(1500)
  })
  it('waits 0 when no report ever ended', () => {
    expect(continuationWaitMs({ ...base })).toBe(0)
  })
  it('waits 0 when the newest report ended at least delayMs ago (boundary included)', () => {
    expect(continuationWaitMs({ ...base, lastReportEndedAt: 100_000 - 1500 })).toBe(0)
    expect(continuationWaitMs({ ...base, lastReportEndedAt: 100_000 - 9000 })).toBe(0)
  })
  it('waits the remainder of the window after a recent report', () => {
    expect(continuationWaitMs({ ...base, lastReportEndedAt: 100_000 - 400 })).toBe(1100)
    expect(continuationWaitMs({ ...base, lastReportEndedAt: 100_000 - 1499 })).toBe(1)
  })
  it('waits the full delay when a report ended this very moment', () => {
    expect(continuationWaitMs({ ...base, lastReportEndedAt: 100_000 })).toBe(1500)
  })
  it('waits the full delay with live reports, even when none ended', () => {
    expect(continuationWaitMs({ ...base, liveReports: 1 })).toBe(1500)
    expect(continuationWaitMs({ ...base, liveReports: 2, lastReportEndedAt: 1 })).toBe(1500)
  })
  it('waits the full delay when the clock went backwards (end time in the future)', () => {
    expect(continuationWaitMs({ ...base, lastReportEndedAt: 100_001 })).toBe(1500)
    expect(continuationWaitMs({ ...base, lastReportEndedAt: 500_000 })).toBe(1500)
  })
  it('keeps a host delay of 0 at 0', () => {
    expect(continuationWaitMs({ ...base, delayMs: 0 })).toBe(0)
    expect(continuationWaitMs({ ...base, delayMs: 0, liveReports: 3 })).toBe(0)
    expect(continuationWaitMs({ ...base, delayMs: 0, lastReportEndedAt: 100_001 })).toBe(0)
    expect(continuationWaitMs({ ...base, delayMs: 0, known: false })).toBe(0)
  })
})

describe('ContinuationDriver wait after the last report', () => {
  let current: RunPlan | undefined
  let nudges: string[]
  let live = 0
  let host: ContinuationHost

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    current = plan()
    nudges = []
    live = 0
    host = {
      kind: 'work',
      autoContinue: true,
      maxAutoContinues: 5,
      delayMs: 1500,
      getPlan: () => current,
      updatePlan: async (p: RunPlan) => {
        current = p
      },
      liveReports: () => live,
      lastReportEndedAt: () => undefined,
      pendingInteractions: () => 0,
      rateLimited: () => false,
      stopping: () => false,
      orchestratorBusy: () => false,
      nudge: (text) => nudges.push(text),
      log: () => undefined,
      tellUser: () => undefined
    }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('a host without lastReportEndedAt still waits the full delay', async () => {
    const { lastReportEndedAt: _omit, ...legacy } = host
    const d = new ContinuationDriver(legacy)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1499)
    expect(nudges).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(nudges).toHaveLength(1)
  })

  it('no report ever ended and none live: evaluates on the next timer tick and delivers a due nudge', async () => {
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    expect(nudges).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(nudges).toHaveLength(1)
  })

  it('a report that ended 400 ms ago leaves only the rest of the window', async () => {
    host.lastReportEndedAt = () => Date.now() - 400
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1099)
    expect(nudges).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(nudges).toHaveLength(1)
  })

  it('live reports keep the full delay', async () => {
    live = 1
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1499)
    expect(d.isSettledForTurn(1)).toBe(false)
    live = 0
    await vi.advanceTimersByTimeAsync(1)
    expect(nudges).toHaveLength(1)
  })

  it('is unsettled until the zero-delay evaluation ran, settled after it when no nudge was sent', async () => {
    current = plan({ status: 'done' })
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    expect(d.isSettledForTurn(1)).toBe(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(d.isSettledForTurn(1)).toBe(true)
    expect(nudges).toHaveLength(0)
  })

  it('userMessage, hold and dispose before the zero-delay tick still cancel it', async () => {
    for (const cancel of ['userMessage', 'hold', 'dispose'] as const) {
      const d = new ContinuationDriver(host)
      d.turnEnded(1)
      d[cancel]()
      await vi.advanceTimersByTimeAsync(2000)
      expect(nudges, cancel).toHaveLength(0)
      // userMessage unsettles; hold and dispose settle a turn end that was still waiting (as before this change).
      expect(d.isSettledForTurn(1), cancel).toBe(cancel !== 'userMessage')
    }
  })
})

const ids = (steps: PlanStep[]): string[] => steps.map((s) => s.id)
const mk = (steps: PlanStep[], over: Partial<RunPlan> = {}): RunPlan => plan({ steps, ...over })

describe('readySteps', () => {
  it('a step with no after is ready; done, in-progress, blocked and skipped steps are not', () => {
    const p = mk([step('p1', 'a', 'done'), step('p2', 'b', 'in_progress'), step('p3', 'c', 'blocked'), step('p4', 'd', 'skipped'), step('p5', 'e'), step('p6', 'f')])
    expect(ids(readySteps(p))).toEqual(['p5', 'p6'])
  })

  it('a chain releases one step at a time; done or skipped dependencies release', () => {
    const chain = (a: PlanStep['status'], b: PlanStep['status']): RunPlan => mk([step('p1', 'a', a), step('p2', 'b', b, { after: ['p1'] }), step('p3', 'c', 'pending', { after: ['p2'] })])
    expect(ids(readySteps(chain('pending', 'pending')))).toEqual(['p1'])
    expect(ids(readySteps(chain('in_progress', 'pending')))).toEqual([])
    expect(ids(readySteps(chain('done', 'pending')))).toEqual(['p2'])
    expect(ids(readySteps(chain('skipped', 'done')))).toEqual(['p3'])
  })

  it('a diamond releases both middle steps together, the join only after both', () => {
    const d = (b: PlanStep['status']): RunPlan =>
      mk([step('p1', 'a', 'done'), step('p2', 'b', b, { after: ['p1'] }), step('p3', 'c', 'pending', { after: ['p1'] }), step('p4', 'd', 'pending', { after: ['p2', 'p3'] })])
    expect(ids(readySteps(d('pending')))).toEqual(['p2', 'p3'])
    expect(ids(readySteps(d('done')))).toEqual(['p3'])
  })

  it('a cycle already broken by the cleaner leaves the earlier step ready', () => {
    const p = mk([step('p1', 'a'), step('p2', 'b', 'pending', { after: ['p1'] })])
    expect(ids(readySteps(p))).toEqual(['p1'])
  })

  it('orders steps that could run together and share a path by plan order', () => {
    const p = mk([step('p1', 'a', 'pending', { paths: ['src/api/'] }), step('p2', 'b', 'pending', { paths: ['./src\\api'] }), step('p3', 'c', 'pending', { paths: ['docs'] })])
    expect(ids(readySteps(p))).toEqual(['p1', 'p3'])
    p.steps[0].status = 'in_progress'
    expect(ids(readySteps(p))).toEqual(['p3'])
    p.steps[0].status = 'done'
    expect(ids(readySteps(p))).toEqual(['p2', 'p3'])
    p.steps[0].status = 'skipped'
    expect(ids(readySteps(p))).toEqual(['p2', 'p3'])
  })

  it('a folder is a prefix of the files inside it, but not of a sibling that merely starts with its name', () => {
    const p = mk([step('p1', 'a', 'pending', { paths: ['src/api'] }), step('p2', 'b', 'pending', { paths: ['src/api/routes.ts'] }), step('p3', 'c', 'pending', { paths: ['src/api-docs'] })])
    expect(ids(readySteps(p))).toEqual(['p1', 'p3'])
  })

  it('steps ordered by after (directly or through others) do not count as overlapping', () => {
    const p = mk([step('p1', 'a', 'pending', { paths: ['src'] }), step('p2', 'b', 'pending', { after: ['p1'] }), step('p3', 'c', 'pending', { after: ['p2'], paths: ['src/x.ts'] })])
    expect(pathOverlaps(p)).toEqual([])
    expect(ids(readySteps(p))).toEqual(['p1'])
  })
})

describe('pathOverlaps', () => {
  it('lists each pair once with the earlier step first and the shared folder', () => {
    const p = mk([step('p1', 'a', 'pending', { paths: ['src/api'] }), step('p2', 'b', 'pending', { paths: ['src/api/x.ts', 'web'] }), step('p3', 'c', 'pending', { paths: ['web/'] })])
    expect(pathOverlaps(p)).toEqual([
      { first: 'p1', second: 'p2', path: 'src/api' },
      { first: 'p2', second: 'p3', path: 'web' }
    ])
  })

  it('ignores finished steps and steps without paths', () => {
    const p = mk([step('p1', 'a', 'done', { paths: ['src'] }), step('p2', 'b', 'pending', { paths: ['src'] }), step('p3', 'c')])
    expect(pathOverlaps(p)).toEqual([])
  })
})

describe('readyReports and readyLine', () => {
  const staffed = mk([step('p1', 'lead work'), step('p2', 'a', 'pending', { staff: { role: 'implementer' } }), step('p3', 'b', 'pending', { staff: { role: 'Lead' } }), step('p4', 'c', 'pending', { staff: { role: 'researcher' } })])
  it('lists only ready steps that name a report other than the caller own role', () => {
    expect(ids(readyReports(staffed, ['lead', 'Lead']))).toEqual(['p2', 'p4'])
    expect(ids(readyReports(staffed))).toEqual(['p2', 'p3', 'p4'])
  })

  it('formats none, one, several, more than the free slots, and no free slot', () => {
    const [a, b, c] = readyReports(staffed)
    expect(readyLine([], { free: 3, limit: 8 })).toBe('')
    expect(readyLine([a], { free: 3, limit: 8 })).toBe('Ready now: p2 (implementer).')
    expect(readyLine([a, b, c], { free: 6, limit: 8 })).toBe('Ready now: p2 (implementer), p3 (Lead), p4 (researcher). 6 of 8 agent slots are free. Start them in one message: calls in one message run together.')
    expect(readyLine([a, b, c], { free: 2, limit: 8 })).toBe('Ready now: p2 (implementer), p3 (Lead), p4 (researcher). 2 of 8 agent slots are free, so only 2 fit now. Start those in one message: calls in one message run together.')
    expect(readyLine([a], { free: 0, limit: 8 })).toBe('Ready now: p2 (implementer). 0 of 8 agent slots are free; start it when a report ends.')
  })
})

describe('a staffed step is not ready', () => {
  const staffedPlan = mk([step('p1', 'a', 'in_progress', { staff: { role: 'implementer' } }), step('p2', 'b', 'pending', { staff: { role: 'implementer' } })])
  it('readyReports and readyLine skip the in_progress step and keep the unbound one', () => {
    expect(ids(readyReports(staffedPlan))).toEqual(['p2'])
    expect(readyLine(readyReports(staffedPlan), { free: 3, limit: 8 })).toContain('p2')
    expect(readyLine(readyReports(staffedPlan), { free: 3, limit: 8 })).not.toContain('p1')
  })
  it('the ready nudge is silent when only the staffed step is left, and names only the unbound one otherwise', () => {
    const only = mk([step('p1', 'a', 'in_progress', { staff: { role: 'implementer' } })])
    expect(nextNudge(input({ plan: only, liveReports: 1, slots: { free: 6, limit: 8 }, ownRoles: ['lead'] })).kind).toBe('none')
    const d = nextNudge(input({ plan: staffedPlan, liveReports: 1, slots: { free: 6, limit: 8 }, ownRoles: ['lead'] }))
    expect(d.kind).toBe('ready')
    expect(d.readySignature).toBe('p2')
  })
})

describe('nextNudge: ready', () => {
  const rp = (over: Partial<RunPlan> = {}): RunPlan =>
    mk([step('p1', 'Design', 'done'), step('p2', 'Build API', 'pending', { staff: { role: 'implementer' } }), step('p3', 'Build UI', 'pending', { staff: { role: 'implementer' } }), step('p4', 'Own work', 'pending')], over)
  const ri = (over: Partial<NudgeInput> = {}): NudgeInput => input({ plan: rp(), liveReports: 2, slots: { free: 6, limit: 8 }, ownRoles: ['lead', 'Lead'], ...over })

  it('uses no generic continuation for a promised input or its downstream work',()=>{
    const plan=rp()
    plan.steps[1].work={evidence:'pending'}
    plan.steps[2].after=['p2']
    plan.steps[3].after=['p3']
    expect(nextNudge(ri({plan,liveReports:0})).kind).toBe('none')
    plan.steps[3].after=[]
    expect(nextNudge(ri({plan,liveReports:0})).kind).toBe('continue')
    plan.steps[1].work.evidence='confirmed'
    expect(nextNudge(ri({plan,liveReports:0})).kind).toBe('continue')
  })

  it('keeps a promised input out of ready hints but can still seek missing evidence',()=>{
    const plan=rp()
    plan.steps[1].work={focus:true,evidence:'pending'}
    plan.steps[2].work={evidence:'missing'}
    expect(readyReports(plan).map(s=>s.id)).toEqual(['p3'])
    plan.steps[1].work.evidence='confirmed'
    expect(readyReports(plan).map(s=>s.id)).toEqual(['p2','p3'])
  })

  it('leaves steps with an existing specialist out of ordinary launch suggestions',()=>{
    const plan=rp()
    plan.steps[1].work={focus:true}
    const occupied=nextNudge(ri({plan,covered:['p2','p4']}))
    expect(occupied.readySignature).toBe('p3')
    expect(occupied.text).not.toContain('p2')
    expect(nextNudge(ri({plan,covered:['p2','p3','p4']})).kind).toBe('none')
    expect(nextNudge(ri({plan,covered:[],lastReadySignature:'p3'})).kind).toBe('ready')
  })

  it('renudges for a new winner among the same ready steps only if the slot is contested',()=>{
    const plan=rp()
    const slots={free:1,limit:2}
    const before=nextNudge(ri({plan,slots})).readySignature
    plan.steps[2].work={focus:true}
    const next=nextNudge(ri({plan,slots,lastReadySignature:before}))
    expect(next.text).toContain('Ready now: p3 (implementer), p2 (implementer)')
    plan.steps[2].work.minutes=5
    expect(nextNudge(ri({plan,slots,lastReadySignature:next.readySignature})).kind).toBe('none')
    expect(nextNudge(ri({plan,slots:{free:2,limit:3},lastReadySignature:before})).kind).toBe('none')
  })

  it('fires while reports run, naming the ready reports, the free slots and the root\'s own ready step', () => {
    const d = nextNudge(ri())
    expect(d.kind).toBe('ready')
    expect(d.readySignature).toBe('p2,p3,p4')
    expect(d.text).toBe(
      'Harness: Ready now: p2 (implementer), p3 (implementer). 6 of 8 agent slots are free. Start them in one message (calls in one message run together), or call update_plan if they should wait. ' +
        'Your own step p4 is ready: work on it yourself while reports run, marking it in_progress with update_plan.'
    )
    expect(d.summary).toBe('Continuing: p2, p3, p4 ready, asked the orchestrator to start the reports and work on its own step.')
  })

  it('reports only: the wording is unchanged', () => {
    const d = nextNudge(ri({ plan: mk([step('p1', 'Design', 'done'), step('p2', 'A', 'pending', { staff: { role: 'implementer' } }), step('p3', 'B', 'pending', { staff: { role: 'implementer' } })]) }))
    expect(d.readySignature).toBe('p2,p3')
    expect(d.summary).toBe('Continuing: p2, p3 ready, asked the orchestrator to start them.')
  })

  it("fires for the root's own or unstaffed ready step alone, with wording that says to work on it while reports run", () => {
    const own = mk([step('p1', 'Report work', 'in_progress', { staff: { role: 'implementer' } }), step('p2', 'Docs', 'pending'), step('p3', 'Mine', 'pending', { staff: { role: 'lead' } })])
    const d = nextNudge(ri({ plan: own, slots: { free: 0, limit: 8 } }))
    expect(d.kind).toBe('ready')
    expect(d.readySignature).toBe('p2,p3')
    expect(d.text).toBe('Harness: Your own steps p2, p3 are ready: work on them yourself while reports run, marking each in_progress with update_plan.')
    expect(d.summary).toBe('Continuing: p2, p3 ready, asked the orchestrator to work on them while reports run.')
    expect(nextNudge(ri({ plan: own, lastReadySignature: 'p2,p3' })).kind).toBe('none')
  })

  it('says how many fit when more steps are ready than slots are free', () => {
    expect(nextNudge(ri({ slots: { free: 1, limit: 8 } })).text).toContain('1 of 8 agent slots are free, so only 1 fit now. Start the first 1 in one message')
  })

  it('stays silent without slots info, without anything ready, or for the same set; no free slot leaves only own steps', () => {
    expect(nextNudge(ri({ slots: undefined })).kind).toBe('none')
    expect(nextNudge(ri({ slots: { free: 0, limit: 8 } })).readySignature).toBe('p4')
    expect(nextNudge(ri({ plan: mk([step('p1', 'a', 'in_progress', { staff: { role: 'implementer' } }), step('p2', 'b', 'pending', { after: ['p1'] })]) })).kind).toBe('none')
    expect(nextNudge(ri({ lastReadySignature: 'p2,p3,p4' })).kind).toBe('none')
    expect(nextNudge(ri({ lastReadySignature: 'p2' })).kind).toBe('ready')
  })

  it('respects every other blocker', () => {
    for (const over of [{ kind: 'setup' as const }, { autoContinue: false }, { stopping: true }, { rateLimited: true }, { pendingInteractions: 1 }, { orchestratorBusy: true }, { plan: rp({ status: 'blocked' }) }, { plan: rp({ status: 'done' }) }, { plan: undefined }]) {
      expect(nextNudge(ri(over)).kind, JSON.stringify(over)).toBe('none')
    }
  })

  it('counts against the limit: at the limit it sends nothing and reports the limit once the set is new', () => {
    const d = nextNudge(ri({ plan: rp({ autoContinues: 40 }) }))
    expect(d).toEqual({ kind: 'none', limitReached: true })
    expect(nextNudge(ri({ plan: rp({ autoContinues: 40 }), lastReadySignature: 'p2,p3,p4' }))).toEqual({ kind: 'none' })
  })

  it('with no report running the continue decision keeps precedence', () => {
    expect(nextNudge(ri({ liveReports: 0 })).kind).toBe('continue')
    expect(nextNudge(ri({ liveReports: 0, plan: undefined, turnsWithoutPlan: 1 })).kind).toBe('set-plan')
  })
})

describe('ContinuationDriver: ready nudge', () => {
  let current: RunPlan | undefined
  let live: number
  let host: ContinuationHost & { nudges: [string, string, string][]; settled: number[]; told: string[] }
  const readyPlan = (): RunPlan => mk([step('p1', 'Design', 'done'), step('p2', 'API', 'pending', { staff: { role: 'implementer' } }), step('p3', 'UI', 'pending', { staff: { role: 'implementer' } })])

  beforeEach(() => {
    vi.useFakeTimers()
    current = readyPlan()
    live = 1
    const nudges: [string, string, string][] = []
    const settled: number[] = []
    const told: string[] = []
    host = {
      kind: 'work',
      autoContinue: true,
      maxAutoContinues: 2,
      delayMs: 1500,
      getPlan: () => current,
      updatePlan: async (p: RunPlan) => {
        current = p
      },
      liveReports: () => live,
      slots: () => ({ free: 7, limit: 8 }),
      ownRoles: () => ['lead'],
      pendingInteractions: () => 0,
      rateLimited: () => false,
      stopping: () => false,
      orchestratorBusy: () => false,
      nudge: (t, a, s) => nudges.push([t, a, s]),
      log: () => undefined,
      tellUser: (t) => told.push(t),
      onSettled: (g) => settled.push(g),
      nudges,
      settled,
      told
    }
  })
  afterEach(() => vi.useRealTimers())

  it('nudges once per ready set while a report runs, counts it, and leaves the turn unsettled', async () => {
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges).toHaveLength(1)
    expect(host.nudges[0][0]).toContain('Ready now: p2 (implementer), p3 (implementer). 7 of 8 agent slots are free.')
    expect(host.nudges[0][1]).toBe('Starting ready steps: p2,p3')
    expect(current?.autoContinues).toBe(1)
    expect(d.isSettledForTurn(1)).toBe(false)
    expect(host.settled).toEqual([])
    d.turnEnded(2)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges).toHaveLength(1)
    expect(current?.autoContinues).toBe(1)
    expect(host.settled).toEqual([2])
    expect(d.isSettledForTurn(2)).toBe(true)
  })

  it('nudges again for a different ready set, up to the limit, then tells the user once', async () => {
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1600)
    current = { ...current!, steps: [...current!.steps, step('p4', 'Docs', 'pending', { staff: { role: 'researcher' } })] }
    d.turnEnded(2)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges).toHaveLength(2)
    expect(current?.autoContinues).toBe(2)
    current = { ...current!, steps: [...current!.steps, step('p5', 'More', 'pending', { staff: { role: 'researcher' } })] }
    d.turnEnded(3)
    await vi.advanceTimersByTimeAsync(1600)
    d.turnEnded(4)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges).toHaveLength(2)
    expect(host.told).toEqual([limitReachedText(2)])
  })

  it('does not fire without a slots member', async () => {
    const d = new ContinuationDriver({ ...host, slots: undefined })
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges).toHaveLength(0)
  })

  it('with no report running the continue nudge applies instead', async () => {
    live = 0
    const d = new ContinuationDriver(host)
    d.turnEnded(1)
    await vi.advanceTimersByTimeAsync(1600)
    expect(host.nudges[0][0]).toContain('Harness: plan 1 of 3 done.')
  })
})
