// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEFAULT_LEARNING } from '@shared/learning'
import type { Observation } from '@shared/learning'
import { compareLearningRuns, LearningPanel, policyFromDraft, summarizeLearningRuns } from './LearningPanel'

const day = 86_400_000
const now = Date.UTC(2026, 11, 19)
const filters = { kind: 'debugging', complexity: 'standard', goal: 'balanced' }
const task: Observation['task'] = { kind: 'debugging', complexity: 'standard', risky: false, ambiguous: false, parallel: false }

function run(runId: string, changes: Partial<Observation> = {}): Observation {
  return {
    runId, at: now, task, roleId: 'root', model: 'model', connection: 'connection',
    goal: 'balanced', outcome: 'passed', agents: 1, retries: 0, interventions: 0,
    ...changes
  }
}

describe('LearningPanel', () => {
  it('renders a labelled card and a refresh action before loading project data', () => {
    const html = renderToStaticMarkup(<LearningPanel projectId="demo" />)
    expect(html).toContain('data-testid="learning-panel"')
    expect(html).toContain('Run learning</h2>')
    expect(html).toContain('Refresh learning</button>')
    expect(html).toContain('role="status"')
    expect(html).not.toContain('Save learning settings')
  })

  it('applies the same task filters to both periods and uses only run totals', () => {
    const entries = [
      run('recent'),
      run('recent-boundary', { at: now - 30 * day }),
      run('previous', { at: now - 30 * day - 1 }),
      run('previous-boundary', { at: now - 60 * day }),
      run('older', { at: now - 60 * day - 1 }),
      run('future', { at: now + 1 }),
      run('report', { roleId: 'reviewer' }),
      run('other-task', { task: { ...task, kind: 'review' } }),
      run('other-complexity', { task: { ...task, complexity: 'small' } }),
      run('other-preference', { goal: 'speed' })
    ]
    const { recent, previous } = compareLearningRuns(entries, now, filters)
    expect(recent.map((entry) => entry.runId)).toEqual(['recent', 'recent-boundary'])
    expect(previous.map((entry) => entry.runId)).toEqual(['previous', 'previous-boundary'])
  })

  it('includes unsuccessful runs and retries in spend and remembers missing observations', () => {
    const result = summarizeLearningRuns([
      run('passed', { cost: 2, duration: 8_000, wait: 0, agents: 3, retries: 2, recovered: true }),
      run('failed', { outcome: 'failed', cost: 4, duration: 12_000, wait: 4000, retries: 1, interventions: 2 }),
      run('corrected', { outcome: 'corrected', cost: 0 }),
      run('unknown', { outcome: 'unknown', cost: Number.NaN })
    ])
    expect(result).toEqual({
      runs: 4,
      passed: 1,
      corrected: 1,
      unknown: 1,
      retries: 3,
      interventions: 2,
      recovered: 1,
      recoveryUnknown: 1,
      agents: { value: 1.5, missing: 0 },
      duration: { value: 10_000, missing: 2 },
      wait: { value: 2000, missing: 2 },
      missingCosts: 1,
      costPerPass: 6
    })
    expect(summarizeLearningRuns([run('free', { cost: 0 })]).costPerPass).toBe(0)
    expect(summarizeLearningRuns([run('unknown-price')]).costPerPass).toBeNull()
    expect(summarizeLearningRuns([run('failed-only', { cost: 5, outcome: 'failed' })]).costPerPass).toBeNull()
  })
})

describe('learning preapproval', () => {
  const automatic = { ...DEFAULT_LEARNING, mode:'adaptive' as const, autonomy: 'automatic' as const }
  const ids = { connection: 'Proxy:East', model: 'vendor/Model-v3' }

  it('keeps exact IDs and requires a positive finite USD cap', () => {
    expect(policyFromDraft({ ...automatic, ...ids, maxUsd: '1.25' })).toEqual({
      policy: { ...automatic, approved: { ...ids, maxUsd: 1.25 } }
    })
    for (const bad of ['', '-3', '0', 'NaN', 'Infinity', '1e500', '0xff', '10 dollars']) {
      expect(policyFromDraft({ ...automatic, ...ids, maxUsd: bad })).toMatchObject({ field: 'maxUsd' })
    }
    expect(policyFromDraft({ ...automatic, ...ids, connection: ' ', maxUsd: '1' })).toMatchObject({ field: 'connection' })
    expect(policyFromDraft({ ...automatic, ...ids, model: '', maxUsd: '1' })).toMatchObject({ field: 'model' })
  })

  it('omits a blank approval and drops prior approval when leaving automatic', () => {
    expect(policyFromDraft({ ...automatic, connection: '', model: '', maxUsd: '' })).toEqual({ policy: automatic })
    for (const autonomy of ['ask', 'guided'] as const) {
      expect(policyFromDraft({ ...automatic, ...ids, autonomy, maxUsd: '1' })).toEqual({
        policy: { ...automatic, autonomy }
      })
    }
  })
})
