import { describe, expect, it } from 'vitest'
import type { Observation, TaskShape } from './learning'
import { classifyTask, directReviewSignal, learnedPick, teamAdvice } from './learningRouter'

describe('scope of a paid follow-up to a direct answer',()=>{
  it('keeps staffing estimates but treats relative size alone as weak evidence',()=>{
    for (const text of ['What is the ID of the large parcel?', 'Find the large-format version.', 'Which label says LARGE?']) {
      expect(classifyTask(text).complexity).toBe('complex')
      expect(directReviewSignal(text)).toBe(false)
    }
    expect(classifyTask('Choose the small part.').complexity).toBe('small')
  })
  it('keeps checks for risk, significant scope, explicit parallel work and stateful calculations',()=>{
    for (const text of ['Review the large file.', 'Coordinate a large-scale move.', 'What permissions apply?',
      'Compare across two periods.', 'Find multiple defects.', 'Fix a large input problem.', 'x'.repeat(1201)])
      expect(directReviewSignal(text)).toBe(true)
    expect(directReviewSignal('One large sequence',true)).toBe(true)
  })
})

const now = 1_800_000_000_000
const task: TaskShape = { kind: 'implementation', complexity: 'standard', risky: false, ambiguous: false, parallel: true }
function observations(model: string, count = 6): Observation[] {
  return Array.from({ length: count }, (_, i) => ({
    runId: `${model}-${i}`, at: now - i * 1000, task, roleId: 'root', model,
    connection: 'conn', tier: 'everyday', effort: 'medium', goal: 'balanced',
    outcome: 'passed', cost: 1, duration: 100, agents: 1, retries: 0, interventions: 0
  }))
}

describe('learning router', () => {
  it('classifies task kind, risk, complexity and parallel work', () => {
    expect(classifyTask('Implement a complex security migration across multiple independent components')).toEqual({
      kind: 'implementation', complexity: 'complex', risky: true, ambiguous: false, parallel: true
    })
    expect(classifyTask('fix it').ambiguous).toBe(true)
  })

  it('requires sufficient recent matching independent evidence and honors the whitelist', () => {
    const good = observations('v2')
    expect(learnedPick(good.slice(0, 4), task, 'root', 'conn', 'balanced', now)).toBeUndefined()
    expect(learnedPick(good, task, 'root', 'conn', 'balanced', now, [])).toBeUndefined()
    expect(learnedPick(good, { ...task, kind: 'design' }, 'root', 'conn', 'balanced', now)).toBeUndefined()
    expect(learnedPick(good, task, 'other', 'conn', 'balanced', now)).toBeUndefined()
    expect(learnedPick(good.map(e => ({ ...e, at: now - 100 * 86400000 })), task, 'root', 'conn', 'balanced', now)).toBeUndefined()
    expect(learnedPick(good.map(e => ({ ...e, runId: 'same' })), task, 'root', 'conn', 'balanced', now)).toBeUndefined()
    expect(learnedPick(good, task, 'root', 'conn', 'balanced', now, ['v2'])?.samples).toBe(6)
  })

  it('excludes uncertain and infrastructure outcomes and penalizes unreliable candidates', () => {
    const invalid = observations('bad').map(e => ({ ...e, outcome: 'failed' as const, failure: 'workspace' as const }))
    expect(learnedPick(invalid, task, 'root', 'conn', 'cost', now)).toBeUndefined()
    const uncertain = observations('bad').map(e => ({ ...e, outcome: 'unknown' as const }))
    expect(learnedPick(uncertain, task, 'root', 'conn', 'cost', now)).toBeUndefined()
    const mixed = observations('bad').map((e, i) => i < 2 ? { ...e, outcome: 'failed' as const, failure: 'reasoning' as const } : e)
    expect(learnedPick([...mixed, ...observations('good')], task, 'root', 'conn', 'balanced', now)?.model).toBe('good')
  })

  it('normalizes cost and time and keeps actual model versions separate', () => {
    const cheap = observations('model-v1').map(e => ({ ...e, cost: 1, duration: 1000 }))
    const fast = observations('model-v2').map(e => ({ ...e, cost: 100, duration: 100 }))
    expect(learnedPick([...cheap, ...fast], task, 'root', 'conn', 'cost', now)?.model).toBe('model-v1')
    expect(learnedPick([...cheap, ...fast], task, 'root', 'conn', 'speed', now)?.model).toBe('model-v2')
  })

  it('advises staffing and gates using only fixed text and comparable root counts', () => {
    const advice = teamAdvice(observations('untrusted model text'), { ...task, risky: true, complexity: 'complex' }, 'speed')
    expect(advice).toContain('lead')
    expect(advice).toContain('independent review')
    expect(advice).not.toContain('untrusted model text')
    expect(teamAdvice([], { ...task, complexity: 'small' }, 'cost')).toContain('solo')
    expect(teamAdvice([], { ...task, parallel: false }, 'cost', true)).not.toContain('solo')
    expect(teamAdvice([], { ...task, risky: true }, 'balanced', true)).toContain('Require independent review')
  })
})
