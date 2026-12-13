import { describe, expect, it } from 'vitest'
import type { RunHold } from '@shared/types'
import { holdActionAsks, holdOf, stoppedAtLimit } from './runHold'

describe('hold actions that ask first', () => {
  it('every action that can spend or skip a gate asks, including Resume now', () => {
    for (const a of ['resume', 'addBudget', 'retry', 'skipReview'] as const) expect(holdActionAsks(a)).toBe(true)
    expect(holdActionAsks('switchModel')).toBe(false)
    expect(holdActionAsks('end')).toBe(false)
  })
})

const base = { status: 'running' as const }
const ended = { status: 'finished' as const }
const mk = (h: Partial<RunHold> & Pick<RunHold, 'kind'>): RunHold => ({ since: 1_000_000, reason: 'Because.', actions: [], ...h })

describe('holdOf fallbacks (no summary.hold)', () => {
  it('is null for a healthy run', () => {
    expect(holdOf(base, { status: 'active' })).toBeNull()
    expect(holdOf(undefined)).toBeNull()
  })
  it('describes a usage limit with auto-resume', () => {
    const now = 1_000_000
    const h = holdOf({ status: 'paused', pausedUntil: now + 12 * 60_000, autoResume: true }, null, { now })
    expect(h?.kind).toBe('usage-limit')
    expect(h?.facts).toContainEqual({ label: 'In', value: '12m' })
    expect(h?.facts).toContainEqual({ label: 'Auto-resume', value: 'On' })
    expect(h?.actions).toContain('resume')
  })
  it('says auto-resume is off', () => {
    const h = holdOf({ status: 'paused', autoResume: false }, null)
    expect(h?.facts).toEqual([{ label: 'Auto-resume', value: 'Off' }])
    expect(h?.text).toContain('Auto-resume is off')
  })
  it('a pause wins over a blocked plan', () => {
    expect(holdOf({ status: 'paused' }, { status: 'blocked' })?.kind).toBe('usage-limit')
  })
  it('describes a blocked plan', () => {
    const h = holdOf(base, { status: 'blocked', blockedReason: 'Pick a database' })
    expect(h).toMatchObject({ kind: 'plan-blocked', text: 'Pick a database' })
    expect(holdOf(base, { status: 'blocked' })?.text).toBe('It marked the plan blocked.')
  })
  it('describes a failed run only when the session is closed', () => {
    const s = { status: 'error' as const, error: 'boom' }
    expect(holdOf(s, null)).toMatchObject({ kind: 'failed', title: 'This run failed', text: 'boom', tone: 'failed' })
    expect(holdOf(s, null, { sessionOpen: true })).toBeNull()
  })
})

describe('holdOf with summary.hold', () => {
  it('budget: titles with the limit and scope, facts from the numbers', () => {
    const hold = mk({ kind: 'budget', reason: 'The run reached its limit.', budget: { scope: 'run', limitUsd: 5, spentUsd: 5.01 }, actions: ['addBudget', 'end'] })
    const h = holdOf({ ...ended, hold }, null)
    expect(h).toMatchObject({ kind: 'budget', word: 'Stopped', title: 'Stopped at the $5.00 limit for this run', safe: 'Your work so far is kept', text: 'The run reached its limit.', limitUsd: 5, actions: ['addBudget', 'end'] })
    expect(h?.facts).toContainEqual({ label: 'Spent', value: '$5.01' })
    expect(h?.facts).toContainEqual({ label: 'Limit', value: '$5.00' })
  })
  it('budget stopped on an unknown price: says so, shows the known cost, never "Paused at the $X limit"', () => {
    const hold = mk({ kind: 'budget', reason: 'No known price.', budget: { scope: 'run', limitUsd: 2.5, spentUsd: 0.007, unpriced: true }, actions: ['switchModel'] })
    const h = holdOf({ ...base, hold }, null)
    expect(h).toMatchObject({ kind: 'budget', word: 'Stopped', title: 'Stopped: part of this run has no known price', text: 'No known price.', limitUsd: 2.5, actions: ['switchModel'] })
    expect(h?.facts).toEqual([{ label: 'Known cost', value: '$0.01' }, { label: 'Limit', value: '$2.50' }, { label: 'Since', value: expect.any(String) }])
  })
  it('an unpriced stop with a known cost too small for two decimals says "under $0.01", and none at all stays $0.00', () => {
    const at = (spentUsd: number) => holdOf({ ...base, hold: mk({ kind: 'budget', budget: { scope: 'run', limitUsd: 2.5, spentUsd, unpriced: true }, actions: ['switchModel'] }) }, null)
    expect(at(0.003)?.facts[0]).toEqual({ label: 'Known cost', value: 'under $0.01' })
    expect(at(0.0049)?.facts[0]).toEqual({ label: 'Known cost', value: 'under $0.01' })
    expect(at(0.005)?.facts[0]).toEqual({ label: 'Known cost', value: '$0.01' })
    expect(at(0)?.facts[0]).toEqual({ label: 'Known cost', value: '$0.00' })
  })
  it('an unpriced stop never offers addBudget, even from a stale action list', () => {
    const hold = mk({ kind: 'budget', budget: { scope: 'run', limitUsd: 2.5, spentUsd: 1, unpriced: true }, actions: ['addBudget', 'switchModel'] })
    expect(holdOf({ ...base, hold }, null)?.actions).toEqual(['switchModel'])
  })
  it('M4: one word from the run status: Stopped for a session that ended at its limit, Paused only while the run is paused', () => {
    const hold = mk({ kind: 'budget', budget: { scope: 'run', limitUsd: 5, spentUsd: 5 }, actions: ['addBudget', 'switchModel'] })
    expect(holdOf({ ...ended, hold }, null)).toMatchObject({ word: 'Stopped', actions: ['addBudget', 'switchModel'] })
    expect(holdOf({ status: 'error' as const, hold }, null)).toMatchObject({ word: 'Stopped' })
    const spend = mk({ kind: 'spend-limit', budget: { scope: 'day', limitUsd: 20, spentUsd: 20 } })
    expect(holdOf({ status: 'paused' as const, hold: spend }, null)).toMatchObject({ word: 'Paused', title: 'Paused at the $20.00 limit for today' })
  })
  it('stoppedAtLimit is true only for a budget or spend-limit hold on a run that is not paused', () => {
    const budget = mk({ kind: 'budget' })
    expect(stoppedAtLimit({ status: 'finished', hold: budget })).toBe(true)
    expect(stoppedAtLimit({ status: 'error', hold: mk({ kind: 'spend-limit' }) })).toBe(true)
    expect(stoppedAtLimit({ status: 'paused', hold: budget })).toBe(false)
    expect(stoppedAtLimit({ status: 'finished', hold: mk({ kind: 'provider' }) })).toBe(false)
    expect(stoppedAtLimit({ status: 'finished' })).toBe(false)
    expect(stoppedAtLimit(undefined)).toBe(false)
  })
  it('spend-limit: day scope and a reset time', () => {
    const hold = mk({ kind: 'spend-limit', budget: { scope: 'day', limitUsd: 20, spentUsd: 20, resetsAt: 2_000_000 } })
    const h = holdOf({ ...ended, hold }, null)
    expect(h?.title).toBe('Stopped at the $20.00 limit for today')
    expect(h?.facts.map((f) => f.label)).toContain('Resets')
  })
  it('a budget hold without numbers invents none', () => {
    const h = holdOf({ ...ended, hold: mk({ kind: 'budget' }) }, null)
    expect(h?.title).toBe('Stopped at the spending limit')
    expect(h?.facts.map((f) => f.label)).toEqual(['Since'])
  })
  it('usage-limit keeps the paused facts and uses the hold reason', () => {
    const now = 1_000_000
    const h = holdOf({ status: 'paused', autoResume: true, pausedUntil: now + 60_000, hold: mk({ kind: 'usage-limit', reason: 'Plan window used.', actions: ['resume', 'switchModel'] }) }, null, { now })
    expect(h).toMatchObject({ kind: 'usage-limit', title: 'Waiting for your plan limit to reset', text: 'Plan window used.', actions: ['resume', 'switchModel'] })
    expect(h?.facts).toContainEqual({ label: 'In', value: '1m' })
  })
  it('provider: names the connection and the last answer', () => {
    const h = holdOf({ ...base, hold: mk({ kind: 'provider', provider: { connection: 'anthropic', error: 'Timed out', lastOkAt: 900_000 }, actions: ['retry', 'switchModel'] }) }, null)
    expect(h?.title).toBe("Can't reach Anthropic")
    expect(h?.facts).toContainEqual({ label: 'Last answer', value: 'Timed out' })
    expect(h?.actions).toEqual(['retry', 'switchModel'])
    // Connection and last worked are one fact, not two tiles.
    expect(h?.facts.filter((f) => f.label === 'Connection' || f.label === 'Last worked')).toHaveLength(1)
    expect(h?.facts[0]?.value).toMatch(/^Anthropic, last worked /)
  })
  it('provider: the generic first sentence is dropped, the way out stays', () => {
    const error = 'The provider could not be reached or answered with an error.'
    const h = holdOf({ ...base, hold: mk({ kind: 'provider', reason: `${error} Retry, or choose another model.`, provider: { connection: 'anthropic', error }, actions: ['retry'] }) }, null)
    expect(h?.text).toBe('Retry, or choose another model.')
    const auth = 'The provider did not accept the sign-in for this connection.'
    expect(holdOf({ ...base, hold: mk({ kind: 'provider', reason: `${auth} Sign in again, then retry.`, provider: { error: auth }, actions: ['retry'] }) }, null)?.text).toBe(`${auth} Sign in again, then retry.`)
  })
  it('agent-failed: agent name and cost', () => {
    const h = holdOf({ ...base, hold: mk({ kind: 'agent-failed', failed: { agentId: 'a1', name: 'Reviewer', costUsd: 0.5 }, actions: ['retry', 'skipReview'] }) }, null)
    expect(h).toMatchObject({ kind: 'agent-failed', tone: 'failed', title: 'Reviewer failed' })
    expect(h?.facts).toContainEqual({ label: 'Cost', value: '$0.50' })
  })
  it('plan-blocked: the blocked reason is the text', () => {
    const h = holdOf({ ...base, hold: mk({ kind: 'plan-blocked', plan: { blockedReason: 'Pick a database' } }) }, null)
    expect(h).toMatchObject({ kind: 'plan-blocked', title: 'The orchestrator needs your decision', text: 'Pick a database' })
  })
  it('the hold wins over the fallbacks', () => {
    const h = holdOf({ status: 'error', error: 'boom', hold: mk({ kind: 'provider' }) }, { status: 'blocked' })
    expect(h?.kind).toBe('provider')
  })
})
