import { describe, expect, it } from 'vitest'
import type { Schedule, ScheduleHistoryEntry } from '@shared/types'
import { runBars, runBarsSummary, estimatedCostFigure, scheduleCostFigure, totalCostFigure, boardSummary, dayTimeWords, detailFacts, lastFive, mayChangeFiles, outcomeMarks, outcomeSentence, permissionText, schedulesCount, spendingLimit, summaryText, weekDays, weekStart, weeklyCell } from './schedulesBoard'

function sched(over: Partial<Schedule> = {}): Schedule {
  return {
    id: 'sch_a',
    name: 'Daily check',
    prompt: 'Check things',
    target: { kind: 'team', projectId: 'p1' },
    timing: { kind: 'daily', time: '06:00', days: [1, 2, 3, 4, 5] },
    enabled: true,
    missed: 'run-once',
    state: 'active',
    createdAt: 1,
    updatedAt: 1,
    createdBy: 'user',
    consecutiveFailures: 0,
    unread: 0,
    ...over
  }
}

// Wednesday 18 Nov 2026, 10:00 local.
const NOW = new Date(2026, 10, 18, 10, 0, 0).getTime()

describe('week strip', () => {
  it('starts on Monday', () => {
    expect(new Date(weekStart(NOW)).getDay()).toBe(1)
    expect(new Date(weekStart(NOW)).getDate()).toBe(16)
  })
  it('puts a weekday schedule on Mon..Fri and marks today', () => {
    const days = weekDays([sched()], NOW)
    expect(days.map((d) => d.chips.length)).toEqual([1, 1, 1, 1, 1, 0, 0])
    expect(days[2].today).toBe(true)
    expect(days[0].chips[0].time).toBe('06:00')
  })
  it('keeps turned-off schedules but flags them', () => {
    const days = weekDays([sched({ enabled: false, state: 'paused' })], NOW)
    expect(days[0].chips[0].off).toBe(true)
    expect(weekDays([sched()], NOW, true)[0].chips[0].off).toBe(true)
  })
  it('caps chips per day and counts the rest', () => {
    const many = Array.from({ length: 5 }, (_, i) => sched({ id: `s${i}`, name: `S${i}`, timing: { kind: 'daily', time: `0${i}:00` } }))
    const d = weekDays(many, NOW)[0]
    expect(d.chips).toHaveLength(3)
    expect(d.more).toBe(2)
    expect(d.label).toContain('04:00')
  })
  it('an interval schedule does not run away', () => {
    const d = weekDays([sched({ timing: { kind: 'interval', everyMinutes: 15, anchor: NOW } })], NOW)
    expect(d.reduce((n, x) => n + x.chips.length + x.more, 0)).toBeLessThanOrEqual(200)
  })
  it('a past one-off has no slot', () => {
    expect(weekDays([sched({ timing: { kind: 'once', at: NOW - 10 * 86_400_000 } })], NOW).every((d) => d.chips.length === 0)).toBe(true)
  })
})

describe('summary', () => {
  it('counts schedules that are on and finds the soonest', () => {
    const list = [sched({ id: 'a', nextRunAt: NOW + 5000 }), sched({ id: 'b', nextRunAt: NOW + 1000, name: 'B' }), sched({ id: 'c', enabled: false, state: 'paused', nextRunAt: NOW + 10 })]
    const s = boardSummary(list, false)
    expect(s.on).toBe(2)
    expect(s.nextName).toBe('B')
    expect(summaryText(s, NOW, false)).toMatch(/^2 on · next run today/)
  })
  it('says so when everything is paused or empty', () => {
    expect(summaryText(boardSummary([sched()], true), NOW, true)).toBe('1 on · all paused')
    expect(summaryText(boardSummary([], false), NOW, false)).toBe('No schedules yet')
    expect(summaryText(boardSummary([sched({ enabled: false, state: 'paused' })], false), NOW, false)).toBe('0 on · nothing due')
  })
  it('words tomorrow', () => {
    expect(dayTimeWords(NOW + 86_400_000, NOW)).toMatch(/^tomorrow /)
  })
})

describe('facts', () => {
  it('reads the contract, never invents', () => {
    expect(mayChangeFiles(sched({ target: { kind: 'ask', allowEdits: true } }))).toBe('Yes, in its folder')
    expect(mayChangeFiles(sched({ target: { kind: 'ask' } }))).toBe('No, it only reads')
    expect(mayChangeFiles(sched({ permissionMode: 'plan' }))).toBe('No, it only plans')
    expect(mayChangeFiles(sched())).toBe('As the project is set')
    expect(spendingLimit({ budgetUsd: 0.5 })).toBe('$0.500 a run')
    expect(spendingLimit({ budgetUsd: 3 })).toBe('$3.00 a run')
    expect(spendingLimit({})).toBe("The project's own limit")
    expect(spendingLimit({ target: { kind: 'ask' } })).toBe('No limit of its own')
    expect(detailFacts(sched({ target: { kind: 'team', projectId: 'p', team: 'single' } }), 'Every day').map((f) => f.value)[1]).toBe('One assistant')
  })
  it('shows the permission mode as stored', () => {
    expect(permissionText(sched())).toBe("The project's mode")
    expect(permissionText(sched({ target: { kind: 'ask' } }))).toBe('Chat default')
    expect(permissionText(sched({ permissionMode: 'plan' }))).not.toBe("The project's mode")
    expect(detailFacts(sched({ permissionMode: 'plan' }), 'x').some((f) => f.label === 'Permission mode')).toBe(true)
  })
  it('counts schedules in words', () => {
    expect(schedulesCount(1)).toBe('1 schedule')
    expect(schedulesCount(2)).toBe('2 schedules')
  })
})

describe('cost and last runs', () => {
  it('never turns unknown into zero', () => {
    expect(scheduleCostFigure(undefined).known).toBe(false)
    expect(scheduleCostFigure({ perRunUsd: null, sampleRuns: 0, runsPerWeek: 7, weeklyUsd: null }).text).toBe('Weekly cost unknown')
    expect(scheduleCostFigure({ perRunUsd: 0, sampleRuns: 3, runsPerWeek: 7, weeklyUsd: 0 }).text).toBe('$0.00 a week')
    expect(weeklyCell(scheduleCostFigure(undefined))).toBe('Unknown')
    expect(weeklyCell(scheduleCostFigure({ perRunUsd: 0.2, sampleRuns: 5, runsPerWeek: 7, weeklyUsd: 1.4 }))).toBe('$1.40')
  })
  it('states the basis', () => {
    const f = scheduleCostFigure({ perRunUsd: 0.2, sampleRuns: 5, runsPerWeek: 7, weeklyUsd: 1.4 })
    expect(f.text).toBe('$1.40 a week')
    expect(f.basis).toContain('last 5 runs')
  })
  it('total says what it leaves out', () => {
    expect(totalCostFigure({ weeklyTotalUsd: 3, unknownCount: 2 }).basis).toContain('excludes 2 schedules')
    expect(totalCostFigure({ weeklyTotalUsd: null, unknownCount: 1 }).known).toBe(false)
    expect(totalCostFigure({ weeklyTotalUsd: 9.4, unknownCount: 0 }).text).toBe('about $9.40 a week')
  })
  it('a schedule with no run of its own shows the per-run estimate its draft quoted, worded as one (walk 5 M5)', () => {
    const own = { perRunUsd: null, sampleRuns: 0, runsPerWeek: 7, weeklyUsd: null }
    const f = estimatedCostFigure(scheduleCostFigure(own), own, { median: 0.2, sampleRuns: 5 })
    expect(f).toMatchObject({ known: true, estimated: true, text: 'about $1.40 a week' })
    expect(f.basis).toMatch(/^Estimated, not measured/)
    expect(weeklyCell(f)).toBe('~$1.40')
  })
  it('the estimate never replaces an own figure, and never turns unknown into zero', () => {
    const measured = { perRunUsd: 0.2, sampleRuns: 5, runsPerWeek: 7, weeklyUsd: 1.4 }
    expect(estimatedCostFigure(scheduleCostFigure(measured), measured, { median: 9, sampleRuns: 5 }).estimated).toBeUndefined()
    const own = { perRunUsd: null, sampleRuns: 0, runsPerWeek: 7, weeklyUsd: null }
    expect(estimatedCostFigure(scheduleCostFigure(own), own, { median: 0, sampleRuns: 5 }).known).toBe(false)
    expect(estimatedCostFigure(scheduleCostFigure(own), own, null).known).toBe(false)
    const off = { perRunUsd: null, sampleRuns: 0, runsPerWeek: 0, weeklyUsd: null }
    expect(estimatedCostFigure(scheduleCostFigure(off), off, { median: 0.2, sampleRuns: 5 }).known).toBe(false)
    const untimed = { perRunUsd: null, sampleRuns: 0, runsPerWeek: null, weeklyUsd: null }
    expect(estimatedCostFigure(scheduleCostFigure(untimed), untimed, { median: 0.2, sampleRuns: 5 }).known).toBe(false)
  })
  it('the total counts estimated schedules and says so', () => {
    const t = totalCostFigure({ weeklyTotalUsd: null, unknownCount: 1 }, { usd: 1.4, count: 1 })
    expect(t.text).toBe('about $1.40 a week (estimated)')
    expect(t.known).toBe(true)
    expect(totalCostFigure({ weeklyTotalUsd: 3, unknownCount: 2 }, { usd: 1, count: 1 }).text).toBe('about $4.00 a week (estimated, excl. 1)')
    expect(totalCostFigure({ weeklyTotalUsd: null, unknownCount: 1 }, { usd: 0, count: 0 }).known).toBe(false)
  })
  it('keeps the newest seven started runs, oldest first, skipping skipped slots', () => {
    const mk = (i: number, o: Partial<ScheduleHistoryEntry> = {}): ScheduleHistoryEntry => ({ id: `e${i}`, scheduleId: 's', slotAt: i, at: i * 1000, trigger: 'timer', result: 'started', outcome: 'finished', costUsd: 0.1, ...o })
    const entries = [...Array.from({ length: 9 }, (_, i) => mk(i + 1)), mk(20, { result: 'skipped', reason: 'app-closed' }), mk(10, { result: 'failed', outcome: undefined, costUsd: null })]
    const bars = runBars(entries)
    expect(bars).toHaveLength(7)
    expect(bars[6].kind).toBe('error')
    expect(bars[6].costUsd).toBeNull()
    expect(bars[0].at).toBeLessThan(bars[1].at)
    expect(runBarsSummary(bars)).toContain('1 failed')
    expect(runBarsSummary([])).toBe('No runs yet.')
  })
  it('maps runs to outcome marks with every run in words', () => {
    const mk = (i: number, o: Partial<ScheduleHistoryEntry> = {}): ScheduleHistoryEntry => ({ id: `e${i}`, scheduleId: 's', slotAt: i, at: i * 1000, trigger: 'timer', result: 'started', outcome: 'finished', costUsd: 0.1, ...o })
    const bars = runBars([mk(1), mk(2, { outcome: 'error' }), mk(3, { outcome: 'needs-you' }), mk(4, { outcome: undefined }), mk(5, { outcome: 'stopped', costUsd: null }), mk(6, { result: 'failed', outcome: undefined })])
    expect(outcomeMarks(bars)).toEqual(['done', 'failed', 'stopped', 'running', 'stopped', 'failed'])
    const words = outcomeSentence(bars)
    expect(words).toContain('needed you')
    expect(words).toContain('still running')
    expect(words).toContain('cost unknown')
    expect(words).not.toContain('$0.00')
    expect(outcomeSentence([])).toBe('No runs yet.')
    expect(lastFive(bars)).toEqual({ done: 0, of: 5 })
    expect(lastFive(runBars([mk(1), mk(2)]))).toEqual({ done: 2, of: 2 })
    expect(lastFive([])).toBeNull()
  })
})
