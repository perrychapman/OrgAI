import { describe, expect, it } from 'vitest'
import type { RunRecord } from '../../shared/types'
import { runObservations } from './learningObservations'

function record(): RunRecord {
  return {
    summary: { id: 'r1', projectId: 'p', kind: 'work', prompt: 'implement feature', status: 'finished', startedAt: 0, totalCostUsd: 0, connection: 'openai' },
    agents: {
      root: { id: 'root', roleId: null, roleSlug: 'root', name: 'root', parentId: null, spawnToolUseId: null, state: 'done', activity: '', model: 'root-model', inputTokens: 0, outputTokens: 0, costUsd: 0, startedAt: 0 },
      child: { id: 'child', roleId: 'dev', roleSlug: 'dev', name: 'dev', parentId: 'root', spawnToolUseId: null, state: 'done', activity: '', model: 'actual', connection: 'proxy-12345678', inputTokens: 0, outputTokens: 0, costUsd: 0, startedAt: 10, endedAt: 40 }
    },
    transcript: [], logs: [],
    plan: { goal: 'secret plan', status: 'done', autoContinues: 0, updatedAt: 40, steps: [{ id: 's1', title: 'implement feature', status: 'done', after: ['s0'] }] },
    staffing: { goal: 'cost', assignments: [{ agentId: 'child', stepId: 's1', roleId: 'dev', model: 'configured', tier: 'fast', effort: 'low', source: 'role', at: 10 }] }
  } as RunRecord
}

describe('runObservations', () => {
  it('does not assume a green workflow verified the final revision',()=>{
    const run=record()
    run.ciWatch={repo:'org/repo',runId:12,sha:'a'.repeat(40),state:'success'}
    expect(runObservations(run,100)[0].outcome).toBe('unknown')
  })
  it('keeps successful process completion and unknown cost unverified', () => {
    const observations = runObservations(record(), 100)
    expect(observations.map((o) => o.outcome)).toEqual(['unknown', 'unknown'])
    expect(observations[0].cost).toBeUndefined()
    expect(observations[1]).toMatchObject({ model: 'actual', connection: 'proxy-12345678', roleId: 'dev', duration: 30, dependencies: 1, depth: 1 })
    expect(JSON.stringify(observations)).not.toContain('secret plan')
  })

  it('requires a delivered nonempty receipt for a verified step', () => {
    const run = record()
    run.delegation = { strict: true, obligations: {}, problems: [], agents: {}, receipts: [{ childId: 'child', parentId: 'root', roleId: 'dev', completedAt: 40, verdict: 'ok', delivered: false, reportChars: 12 }] }
    expect(runObservations(run, 100)[1].outcome).toBe('unknown')
    run.delegation.receipts[0].delivered = true
    expect(runObservations(run, 100)[1].outcome).toBe('passed')
    run.delegation.receipts[0].verdict = 'failed'
    expect(runObservations(run, 100)[1].outcome).toBe('failed')
  })
})
