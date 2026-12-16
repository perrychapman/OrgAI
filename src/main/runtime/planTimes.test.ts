import { describe, expect, it } from 'vitest'
import type { PlanStep, PlanStepStatus, RunPlan } from '@shared/types'
import { stampPlanStepTimes } from './planTimes'

const step = (id: string, status: PlanStepStatus, extra: Partial<PlanStep> = {}): PlanStep => ({ id, title: `Step ${id}`, status, ...extra })
const plan = (...steps: PlanStep[]): RunPlan => ({ goal: 'g', steps, status: 'active', autoContinues: 0, updatedAt: 1 })

describe('stampPlanStepTimes (F5 A11)', () => {
  it('stamps the start when a step goes in_progress and the end when it is done', () => {
    const p1 = stampPlanStepTimes(undefined, plan(step('p1', 'pending'), step('p2', 'pending')), 1000)
    expect(p1.steps.map((s) => [s.startedAt, s.endedAt])).toEqual([[undefined, undefined], [undefined, undefined]])
    const p2 = stampPlanStepTimes(p1, plan(step('p1', 'in_progress'), step('p2', 'pending')), 2000)
    expect(p2.steps[0]).toMatchObject({ startedAt: 2000 })
    expect(p2.steps[0].endedAt).toBeUndefined()
    const p3 = stampPlanStepTimes(p2, plan(step('p1', 'done'), step('p2', 'in_progress')), 5000)
    expect(p3.steps[0]).toMatchObject({ startedAt: 2000, endedAt: 5000 })
    expect(p3.steps[1]).toMatchObject({ startedAt: 5000 })
    // A later write keeps both times.
    const p4 = stampPlanStepTimes(p3, plan(step('p1', 'done'), step('p2', 'in_progress')), 9000)
    expect(p4.steps[0]).toMatchObject({ startedAt: 2000, endedAt: 5000 })
    expect(p4.steps[1]).toMatchObject({ startedAt: 5000 })
  })

  it('drops times an agent put in the plan tool input', () => {
    const forged = plan(step('p1', 'done', { startedAt: 1, endedAt: 2 }), step('p2', 'pending', { startedAt: 3 }))
    const out = stampPlanStepTimes(undefined, forged, 1000)
    expect(out.steps[0].startedAt).toBeUndefined()
    expect(out.steps[0].endedAt).toBeUndefined()
    expect(out.steps[1].startedAt).toBeUndefined()
    const prev = stampPlanStepTimes(undefined, plan(step('p1', 'in_progress')), 100)
    const again = stampPlanStepTimes(prev, plan(step('p1', 'done', { startedAt: 7, endedAt: 8 })), 400)
    expect(again.steps[0]).toMatchObject({ startedAt: 100, endedAt: 400 })
  })

  it('a reopened step keeps its first start, loses its end and gets a new end when finished again', () => {
    let p = stampPlanStepTimes(undefined, plan(step('p1', 'in_progress')), 100)
    p = stampPlanStepTimes(p, plan(step('p1', 'done')), 200)
    p = stampPlanStepTimes(p, plan(step('p1', 'in_progress')), 300)
    expect(p.steps[0].startedAt).toBe(100)
    expect(p.steps[0].endedAt).toBeUndefined()
    p = stampPlanStepTimes(p, plan(step('p1', 'blocked')), 350)
    expect(p.steps[0]).toMatchObject({ startedAt: 100 })
    expect(p.steps[0].endedAt).toBeUndefined()
    p = stampPlanStepTimes(p, plan(step('p1', 'skipped')), 400)
    expect(p.steps[0]).toMatchObject({ startedAt: 100, endedAt: 400 })
  })

  it('a step done straight from pending has an end but no start', () => {
    let p = stampPlanStepTimes(undefined, plan(step('p1', 'pending')), 100)
    p = stampPlanStepTimes(p, plan(step('p1', 'done')), 200)
    expect(p.steps[0].startedAt).toBeUndefined()
    expect(p.steps[0].endedAt).toBe(200)
  })

  it('a step that first appears already done, or one replaced under the same id with a new title, starts fresh', () => {
    let p = stampPlanStepTimes(undefined, plan(step('p1', 'in_progress')), 100)
    p = stampPlanStepTimes(p, plan({ id: 'p1', title: 'Something else', status: 'done' }), 200)
    expect(p.steps[0].startedAt).toBeUndefined()
    expect(p.steps[0].endedAt).toBeUndefined()
  })

  it('never invents a time for a step stored before times existed', () => {
    const old = plan(step('p1', 'in_progress'), step('p2', 'done'))
    const p = stampPlanStepTimes(old, plan(step('p1', 'in_progress'), step('p2', 'done')), 900)
    expect(p.steps[0].startedAt).toBeUndefined()
    expect(p.steps[1].endedAt).toBeUndefined()
  })

  it('does not mutate its inputs and keeps the other plan fields', () => {
    const prev = stampPlanStepTimes(undefined, plan(step('p1', 'in_progress')), 100)
    const next: RunPlan = { ...plan(step('p1', 'done', { owner: 'impl', after: [] })), approvedAt: 5, autoContinues: 2 }
    const frozen = JSON.stringify(next)
    const out = stampPlanStepTimes(prev, next, 200)
    expect(JSON.stringify(next)).toBe(frozen)
    expect(out).toMatchObject({ approvedAt: 5, autoContinues: 2, goal: 'g' })
    expect(out.steps[0]).toMatchObject({ owner: 'impl', startedAt: 100, endedAt: 200 })
    expect(structuredClone(out)).toEqual(out)
  })
})
