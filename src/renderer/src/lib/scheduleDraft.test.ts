import { describe, expect, it } from 'vitest'
import type { RunEstimate, ScheduleSaveInput } from '@shared/types'
import {
  UNDO_MS,
  canUndo,
  dayChoice,
  dayWords,
  defaultTarget,
  draftCallCost,
  draftKeyAction,
  draftModeKey,
  draftSteps,
  estimateLine,
  isRepeatOnSpending,
  limitWords,
  newDraftRequestId,
  nextRuns,
  runsPerWeek,
  targetFromValue,
  targetValue,
  targetWords,
  timingWords,
  withDay,
  withLimit,
  withTarget,
  withTime
} from './scheduleDraft'

const NOW = new Date(2026, 11, 13, 10, 0, 0).getTime()
const draft = (over: Partial<ScheduleSaveInput> = {}): ScheduleSaveInput => ({
  name: 'Monday support summary',
  prompt: 'Summarise',
  target: { kind: 'team', projectId: 'p1' },
  timing: { kind: 'daily', time: '09:00', days: [1] },
  enabled: true,
  ...over
})
const projects = [
  { id: 'p1', name: 'Notes API', permissionMode: 'default' as const },
  { id: 'p2', name: 'Bypasser', permissionMode: 'bypassPermissions' as const }
]

describe('progress steps', () => {
  it('ticks from the real phases, one step working at a time', () => {
    expect(draftSteps('call').map((s) => s.state)).toEqual(['now', 'todo', 'todo', 'todo'])
    expect(draftSteps('estimate').map((s) => s.state)).toEqual(['done', 'done', 'done', 'now'])
  })
  it('makes cancellable request ids main accepts', () => {
    const id = newDraftRequestId()
    expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
    expect(newDraftRequestId()).not.toBe(id)
  })
})

describe('key guards', () => {
  const btn = (spends: boolean) => ({ closest: (sel: string) => (spends && sel === '.sched-spends' ? {} : null) })
  it('swallows a held Enter or Space on a spending button only', () => {
    expect(isRepeatOnSpending({ repeat: true, key: 'Enter', target: btn(true) })).toBe(true)
    expect(isRepeatOnSpending({ repeat: true, key: ' ', target: btn(true) })).toBe(true)
    expect(isRepeatOnSpending({ repeat: false, key: 'Enter', target: btn(true) })).toBe(false)
    expect(isRepeatOnSpending({ repeat: true, key: 'Enter', target: btn(false) })).toBe(false)
    expect(isRepeatOnSpending({ repeat: true, key: 'a', target: btn(true) })).toBe(false)
    expect(isRepeatOnSpending({ repeat: true, key: 'Enter', target: null })).toBe(false)
  })
  it('drafts on the first Ctrl+Enter only', () => {
    expect(draftKeyAction({ key: 'Enter', ctrlKey: true, metaKey: false, repeat: false })).toBe('draft')
    expect(draftKeyAction({ key: 'Enter', ctrlKey: false, metaKey: true, repeat: false })).toBe('draft')
    expect(draftKeyAction({ key: 'Enter', ctrlKey: true, metaKey: false, repeat: true })).toBe('swallow')
    expect(draftKeyAction({ key: 'Enter', ctrlKey: true, metaKey: false, repeat: false, isComposing: true })).toBe('swallow')
    expect(draftKeyAction({ key: 'Enter', ctrlKey: false, metaKey: false, repeat: false })).toBeNull()
    expect(draftKeyAction({ key: 'a', ctrlKey: true, metaKey: false, repeat: false })).toBeNull()
  })
})

describe('runs as', () => {
  it('round-trips targets', () => {
    expect(targetFromValue(targetValue({ kind: 'ask' }))).toEqual({ kind: 'ask' })
    expect(targetFromValue(targetValue({ kind: 'team', projectId: 'p1' }))).toEqual({ kind: 'team', projectId: 'p1' })
    expect(targetFromValue(targetValue({ kind: 'team', projectId: 'p1', team: 'single' }))).toEqual({ kind: 'team', projectId: 'p1', team: 'single' })
    expect(targetFromValue('junk')).toBeNull()
  })
  it('words the target', () => {
    expect(targetWords({ kind: 'team', projectId: 'p1' }, projects)).toBe('the Notes API team')
    expect(targetWords({ kind: 'team', projectId: 'p1', team: 'single' }, projects)).toBe('one assistant in Notes API')
    expect(targetWords({ kind: 'ask' }, projects)).toBe('one assistant in Chat')
    expect(targetWords({ kind: 'team', projectId: 'gone' }, projects)).toContain('no longer exists')
  })
  it('defaults to the open project, else the first, else Chat', () => {
    expect(defaultTarget('p2', projects)).toEqual({ kind: 'team', projectId: 'p2' })
    expect(defaultTarget('virtual', projects)).toEqual({ kind: 'team', projectId: 'p1' })
    expect(defaultTarget(null, [])).toEqual({ kind: 'ask' })
  })
  it('a new target drops the pinned mode, never leaves bypass', () => {
    const d = draft({ permissionMode: 'plan' })
    expect(withTarget(d, d.target, projects)).toBe(d)
    expect(withTarget(d, { kind: 'team', projectId: 'p1', team: 'single' }, projects).permissionMode).toBeUndefined()
    expect(withTarget(d, { kind: 'team', projectId: 'p2' }, projects).permissionMode).toBe('default')
    expect(withTarget(d, { kind: 'ask' }, projects).target).toEqual({ kind: 'ask' })
  })
  it('shows only a mode the target accepts', () => {
    expect(draftModeKey(draft({ permissionMode: 'plan' }))).toBe('plan')
    expect(draftModeKey(draft())).toBeNull()
    expect(draftModeKey(draft({ permissionMode: 'bypassPermissions' }))).toBeNull()
  })
})

describe('day and time', () => {
  it('reads and writes daily timings', () => {
    expect(dayChoice({ kind: 'daily', time: '09:00', days: [1] })).toBe('1')
    expect(dayChoice({ kind: 'daily', time: '09:00' })).toBe('daily')
    expect(dayChoice({ kind: 'daily', time: '09:00', days: [5, 4, 3, 2, 1] })).toBe('weekdays')
    expect(dayChoice({ kind: 'daily', time: '09:00', days: [1, 3] })).toBeNull()
    expect(dayChoice({ kind: 'interval', everyMinutes: 240 })).toBeNull()
    expect(dayWords('1')).toBe('Monday')
    expect(dayWords('weekdays')).toBe('weekday')
    expect(dayWords('daily')).toBe('day')
    expect(withDay({ kind: 'daily', time: '09:00', days: [1] }, 'weekdays')).toEqual({ kind: 'daily', time: '09:00', days: [1, 2, 3, 4, 5] })
    expect(withDay({ kind: 'daily', time: '09:00', days: [1] }, 'daily')).toEqual({ kind: 'daily', time: '09:00' })
    expect(withTime({ kind: 'daily', time: '09:00' }, '17:30')).toEqual({ kind: 'daily', time: '17:30' })
    const bad = { kind: 'daily' as const, time: '09:00' }
    expect(withTime(bad, '25:00')).toBe(bad)
  })
  it('counts runs and words other timings', () => {
    expect(nextRuns({ kind: 'daily', time: '09:00', days: [1] }, NOW)).toHaveLength(3)
    expect(nextRuns({ kind: 'cron', expression: '* * * * *' }, NOW)).toEqual([])
    expect(runsPerWeek({ kind: 'daily', time: '09:00', days: [1] }, NOW)).toBe(1)
    expect(runsPerWeek({ kind: 'daily', time: '09:00' }, NOW)).toBe(7)
    expect(runsPerWeek({ kind: 'cron', expression: '* * * * *' }, NOW)).toBeNull()
    expect(timingWords({ kind: 'interval', everyMinutes: 240 })).toMatch(/4 hours/)
  })
})

describe('cost words', () => {
  it('never shows unknown as $0', () => {
    expect(draftCallCost(null)).toBe('Not priced')
    expect(draftCallCost(undefined)).toBe('Not priced')
    expect(draftCallCost(Number.NaN)).toBe('Not priced')
    expect(draftCallCost(0.012)).toBe('$0.012')
    const none: RunEstimate = { basis: 'none', sampleRuns: 1, costUsd: null, minutes: null, note: 'Too few runs.' }
    expect(estimateLine({ status: 'ok', estimate: none }, 1)).toEqual({ text: 'No estimate yet', known: false, note: 'Too few runs.' })
    expect(estimateLine({ status: 'failed' }, 1).text).toBe('No estimate yet')
    expect(estimateLine({ status: 'none', why: 'Chat' }, 1).text).toBe('No estimate yet')
    const hist: RunEstimate = { basis: 'history', sampleRuns: 5, costUsd: { low: 0.2, median: 0.4, high: 0.6 }, minutes: null, note: 'From 5 runs.' }
    expect(estimateLine({ status: 'ok', estimate: hist }, 2).text).toBe('$0.400 a run · about $0.800 a week')
    expect(estimateLine({ status: 'ok', estimate: hist }, null).text).toBe('$0.400 a run')
  })
  it('limit words and values', () => {
    expect(limitWords(1, true)).toBe('stops at $1.00 a run')
    expect(limitWords(undefined, true)).toBe("the project's own limit")
    expect(limitWords(null, false)).toBe('no limit of its own')
    expect(withLimit(draft(), '2').budgetUsd).toBe(2)
    expect('budgetUsd' in withLimit(draft({ budgetUsd: 2 }), '')).toBe(false)
  })
})

describe('undo', () => {
  it('only the schedule just created, only while offered', () => {
    const n = { id: 's1', name: 'x', firstRun: null, until: NOW + UNDO_MS }
    expect(canUndo(n, 's1', NOW)).toBe(true)
    expect(canUndo(n, 's2', NOW)).toBe(false)
    expect(canUndo(n, 's1', NOW + UNDO_MS)).toBe(false)
    expect(canUndo(null, 's1', NOW)).toBe(false)
  })
})
