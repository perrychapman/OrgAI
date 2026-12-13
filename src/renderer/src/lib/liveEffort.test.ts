import { describe, expect, it } from 'vitest'
import type { Effort, RunSummary } from '@shared/types'
import { EFFORT_CONTINUED_ELSEWHERE, effortBlockMessage, effortInterruptConfirm, effortOutcome, effortSessionEnded, liveEffortFooter, liveEffortMode, liveEffortShown, liveEffortText } from './liveEffort'

const run = (over: Partial<RunSummary> = {}): RunSummary => ({ id: 'r1', kind: 'work', status: 'idle', ...over }) as RunSummary
const answer = (over: Partial<RunSummary>, applied: boolean, reason?: string): { run: RunSummary; applied: boolean; reason?: string } => ({ run: run(over), applied, reason })

describe('liveEffortMode', () => {
  it('lets work runs and the MCP and Skill helpers change their effort', () => {
    expect(liveEffortMode({ kind: 'work' })).toBe('editable')
    expect(liveEffortMode({ kind: 'mcp-assist' })).toBe('editable')
    expect(liveEffortMode({ kind: 'skill-assist' })).toBe('editable')
  })
  it('shows nothing for a setup run, which takes no effort at start', () => {
    expect(liveEffortMode({ kind: 'setup' })).toBe('none')
  })
  it('keeps a headless run read-only, whatever its kind', () => {
    expect(liveEffortMode({ kind: 'work', overrides: { execMode: true } })).toBe('readonly')
    expect(liveEffortMode({ kind: 'mcp-assist', overrides: { execMode: true } })).toBe('readonly')
    expect(liveEffortMode({ kind: 'setup', overrides: { execMode: true } })).toBe('none')
  })
})

describe('liveEffortText and liveEffortShown', () => {
  it('names the level, or Model default when none is set', () => {
    expect(liveEffortText('xhigh', false)).toBe('Extra high')
    expect(liveEffortText(undefined, false)).toBe('Model default')
  })
  it('marks a saved change for the next message', () => {
    expect(liveEffortText('high', true)).toBe('Next message: High')
  })
  it('says Next message only for a saved change on a session that is over', () => {
    const project = { roles: [] }
    expect(liveEffortShown(run({ rootEffort: 'high', status: 'finished' }), project, 'high')).toEqual({ effort: 'high', next: true })
    expect(liveEffortShown(run({ rootEffort: 'high', status: 'paused' }), project, 'high')).toEqual({ effort: 'high', next: true })
    // Untouched on an ended run: just its value.
    expect(liveEffortShown(run({ rootEffort: 'high', status: 'finished' }), project, null)).toEqual({ effort: 'high', next: false })
    // A live run never says Next message, even with a stale saved value.
    expect(liveEffortShown(run({ rootEffort: 'high', status: 'idle' }), project, 'high')).toEqual({ effort: 'high', next: false })
    // A later change from elsewhere makes the saved word stale.
    expect(liveEffortShown(run({ rootEffort: 'low', status: 'finished' }), project, 'high')).toEqual({ effort: 'low', next: false })
  })
  it('reads only the run record for a helper (no root role effort)', () => {
    const project = { roles: [{ id: 'a', reportsTo: null, effort: 'max' }] } as never
    expect(liveEffortShown(run({ kind: 'mcp-assist' }), project, null).effort).toBeUndefined()
  })
})

describe('effortOutcome (the F5 A2 answer table)', () => {
  it('applied: the new value from the next turn', () => {
    const o = effortOutcome(answer({ rootEffort: 'high' }, true), 'high', 'r1')
    expect(o.tone).toBe('ok')
    expect(o.message).toBe('Effort is now High. It applies from the next turn.')
  })
  it('not applied but the run now records it: saved for the next message', () => {
    const o = effortOutcome(answer({ rootEffort: 'low', status: 'finished' }, false, 'The effort will be used when the run continues.'), 'low', 'r1')
    expect(o.tone).toBe('saved')
    expect(o.message).toBe('Low applies from your next message.')
  })
  it('not applied otherwise: nothing changed and the reason is shown', () => {
    const o = effortOutcome(answer({ rootEffort: 'medium' }, false, 'Change the effort when the reply has finished.'), 'high', 'r1')
    expect(o).toEqual({ tone: 'refused', message: 'Change the effort when the reply has finished.' })
  })
  it('not applied with no reason: a plain fallback sentence', () => {
    expect(effortOutcome(answer({}, false), 'high', 'r1')).toEqual({ tone: 'refused', message: 'The effort was not changed.' })
    expect(effortOutcome(answer({}, false, '   '), 'high', 'r1').message).toBe('The effort was not changed.')
  })
  it('an answer for another run is never a success, even when it records the level', () => {
    const o = effortOutcome({ run: run({ id: 'r2', rootEffort: 'high' }), applied: true }, 'high', 'r1')
    expect(o).toEqual({ tone: 'refused', message: EFFORT_CONTINUED_ELSEWHERE })
  })
})

describe('guards and words', () => {
  it('knows which statuses are an ended session', () => {
    expect(['finished', 'error', 'paused'].every((s) => effortSessionEnded(s as RunSummary['status']))).toBe(true)
    expect(['idle', 'running', 'starting', 'stopping'].some((s) => effortSessionEnded(s as RunSummary['status']))).toBe(false)
  })
  it('turns the model switch block sentences into effort words', () => {
    expect(effortBlockMessage('Answer the open decisions before changing models.')).toBe('Answer the open decisions before changing the effort.')
    expect(effortBlockMessage('Wait for the active reports to finish before changing models.')).toBe('Wait for the active reports to finish before changing the effort.')
    expect(effortBlockMessage('Wait for the session to finish changing state, then try again.')).toBe('Wait for the session to finish changing state, then try again.')
  })
  it('the interrupt confirmation names the level, says the draft is not sent and keeps its test id', () => {
    const c = effortInterruptConfirm('xhigh' as Effort)
    expect(c.title).toBe('Interrupt the reply and change effort?')
    expect(c.body).toContain('Extra high')
    expect(c.body).toContain('draft stays unsent')
    expect(c.confirmLabel).toBe('Interrupt and change')
    expect(c.confirmTestId).toBe('run-effort-interrupt-confirm')
  })
})


describe('liveEffortFooter (walk M1)', () => {
  const base = { status: 'running' as const, openCards: 0, activeReports: 0, next: false, unset: false }
  it('says what choosing does in each state, from the facts the choose handler checks' , () => {
    expect(liveEffortFooter({ ...base, status: 'idle' })).toBe('Choosing a level applies it from the next turn. Your draft stays unsent.')
    expect(liveEffortFooter(base)).toMatch(/asks first, then stops the current reply/)
    expect(liveEffortFooter({ ...base, activeReports: 2 })).toMatch(/Reports are still working. A change is refused until they finish/)
    expect(liveEffortFooter({ ...base, openCards: 1, activeReports: 2 })).toMatch(/decision is waiting/)
    expect(liveEffortFooter({ ...base, status: 'finished' })).toMatch(/saves it for your next message/)
    expect(liveEffortFooter({ ...base, status: 'stopping' })).toMatch(/changing state/)
  })
  it('never promises an interrupt it will refuse, and a Model default adds the one line about picking a level', () => {
    expect(liveEffortFooter({ ...base, activeReports: 1 })).not.toMatch(/interrupt|stops the current reply/)
    expect(liveEffortFooter({ ...base, unset: true })).toMatch(/model default; pick a level/)
    expect(liveEffortFooter({ ...base, unset: false })).not.toMatch(/model default/)
  })
})
