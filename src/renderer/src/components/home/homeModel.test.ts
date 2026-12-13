import { describe, expect, it } from 'vitest'
import type { ProjectSpend, RunSummary } from '@shared/types'
import {
  capReachedText,
  countDelta,
  cumulativePoints,
  engagementSentence,
  hasSpendCap,
  healthFigure,
  leadModelChip,
  monthCostInput,
  monthSpendLine,
  outcomeCounts,
  repoSentence,
  runLimitChip,
  runOutcome,
  runsThisMonth,
  startGate,
  todoFigures,
  type StartGateInput
} from './homeModel'
import { runOutcomeOfEntry, scheduleMeta } from './scheduleRows'

const open: StartGateInput = { virtual: false, setupPending: false, selected: true, startRefusal: null, capText: null, spendUnknownWithCap: false, openDecisions: 0, folderUntrusted: false }

const spend = (over: Partial<ProjectSpend> = {}): ProjectSpend => ({
  projectId: 'p',
  day: { spentUsd: 0, runs: 0, unknownRuns: 0, from: 0, until: 1 },
  month: { spentUsd: 0, runs: 0, unknownRuns: 0, from: 0, until: 1 },
  monthProjectionUsd: null,
  generatedAt: 0,
  ...over
})

describe('startGate (Project.md 5.1)', () => {
  it('starts at once only when nothing stands in the way', () => {
    expect(startGate(open)).toEqual({ kind: 'start' })
  })
  it('falls back to New run for each guard it cannot meet, with the reason in words', () => {
    const cases: [Partial<StartGateInput>, string][] = [
      [{ virtual: true }, 'virtual'],
      [{ setupPending: true }, 'setup'],
      [{ selected: false }, 'not-selected'],
      [{ startRefusal: 'This project cannot start: x.' }, 'refusal'],
      [{ capText: 'This project reached its daily spending limit of $5.00.' }, 'cap'],
      [{ spendUnknownWithCap: true }, 'unknown-spend'],
      [{ openDecisions: 1 }, 'decision'],
      [{ folderUntrusted: true }, 'folder-trust']
    ]
    for (const [over, reason] of cases) {
      const g = startGate({ ...open, ...over })
      expect(g.kind).toBe('configure')
      if (g.kind === 'configure') {
        expect(g.reason).toBe(reason)
        expect(g.text.length).toBeGreaterThan(10)
      }
    }
  })
  it("shows main's own cap sentence and keeps a refusal's words", () => {
    const g = startGate({ ...open, capText: 'This project reached its monthly spending limit of $150.00. It counts from zero again when the month ends, or you can raise the limit in Settings.' })
    expect(g).toMatchObject({ kind: 'configure', reason: 'cap', text: expect.stringContaining('monthly spending limit of $150.00') })
    expect(startGate({ ...open, startRefusal: 'This project cannot start: some roles use models this connection does not serve.' })).toMatchObject({ text: expect.stringContaining('some roles use models') })
  })
  it('while the spend is still read under a cap, Start run waits (no banner, a press is refused)', () => {
    expect(startGate({ ...open, spendLoadingWithCap: true })).toEqual({ kind: 'wait', text: expect.stringContaining('Checking') })
    expect(startGate({ ...open, spendLoadingWithCap: true, openDecisions: 1 })).toMatchObject({ kind: 'configure', reason: 'decision' })
  })
  it('setup pending wins over a cap (New run is where setup lives)', () => {
    expect(startGate({ ...open, setupPending: true, capText: 'x' })).toMatchObject({ reason: 'setup' })
  })
})

describe('capReachedText (mirrors main spendGuard)', () => {
  it('is null without caps, below them and without data', () => {
    expect(capReachedText(null)).toBeNull()
    expect(capReachedText(spend())).toBeNull()
    expect(capReachedText(spend({ maxDailyUsd: 5, day: { spentUsd: 4.99, runs: 1, unknownRuns: 0, from: 0, until: 1 } }))).toBeNull()
    expect(capReachedText(spend({ maxDailyUsd: 0, day: { spentUsd: 9, runs: 1, unknownRuns: 0, from: 0, until: 1 } }))).toBeNull()
  })
  it("words a reached cap as main does, day before month", () => {
    expect(capReachedText(spend({ maxDailyUsd: 5, day: { spentUsd: 5, runs: 1, unknownRuns: 0, from: 0, until: 1 } }))).toBe(
      'This project reached its daily spending limit of $5.00. It counts from zero again when the day ends, or you can raise the limit in Settings.'
    )
    const both = spend({ maxDailyUsd: 5, maxMonthlyUsd: 10, day: { spentUsd: 6, runs: 1, unknownRuns: 0, from: 0, until: 1 }, month: { spentUsd: 12, runs: 2, unknownRuns: 0, from: 0, until: 1 } })
    expect(capReachedText(both)).toContain('daily')
    expect(capReachedText(spend({ maxMonthlyUsd: 150, month: { spentUsd: 150.004, runs: 3, unknownRuns: 0, from: 0, until: 1 } }))).toContain('monthly spending limit of $150.00')
  })
  it('knows when a project has a cap', () => {
    expect(hasSpendCap({})).toBe(false)
    expect(hasSpendCap({ maxDailyUsd: 0 })).toBe(false)
    expect(hasSpendCap({ maxMonthlyUsd: 20 })).toBe(true)
  })
})

describe('default chips', () => {
  it('says the per-run limit or that there is none', () => {
    expect(runLimitChip(5)).toBe('$5.00 a run')
    expect(runLimitChip(undefined)).toBe('No run limit')
    expect(runLimitChip(0)).toBe('No run limit')
  })
  it('names the lead model', () => {
    expect(leadModelChip('Opus 5.5')).toBe('Opus 5.5 lead')
    expect(leadModelChip(null)).toBe('Default model lead')
  })
})

describe('spend this month', () => {
  it('never reads an unpriced month as $0', () => {
    expect(monthCostInput({ spentUsd: 0, runs: 3, unknownRuns: 3 })).toEqual({ costUsd: null, costSource: 'unknown' })
    expect(monthCostInput({ spentUsd: 4, runs: 3, unknownRuns: 1 })).toMatchObject({ costUsd: 4, costPartial: true })
    expect(monthCostInput({ spentUsd: 4, runs: 3, unknownRuns: 0 }).costPartial).toBeUndefined()
  })
  it('gives the limit share, or says there is no limit, and names unpriced runs', () => {
    expect(monthSpendLine(spend({ maxMonthlyUsd: 150, month: { spentUsd: 61.3, runs: 4, unknownRuns: 0, from: 0, until: 1 } }))).toMatchObject({ line: '41% of the $150 limit', hasLimit: true })
    expect(monthSpendLine(spend({ month: { spentUsd: 3, runs: 2, unknownRuns: 0, from: 0, until: 1 } }))).toEqual({ line: 'No limit set', meter: null, hasLimit: false })
    expect(monthSpendLine(spend({ month: { spentUsd: 3, runs: 2, unknownRuns: 1, from: 0, until: 1 } })).line).toBe('1 run has no known price')
    const allUnknown = monthSpendLine(spend({ maxMonthlyUsd: 10, month: { spentUsd: 0, runs: 2, unknownRuns: 2, from: 0, until: 1 } }))
    expect(allUnknown.meter).toBeNull()
    expect(allUnknown.line).toBe('2 runs have no known price')
  })
})

describe('figures', () => {
  const now = new Date(2026, 11, 13, 12).getTime()
  it('counts this month and last month', () => {
    const runs: Pick<RunSummary, 'startedAt' | 'kind'>[] = [
      { startedAt: new Date(2026, 11, 1, 9).getTime(), kind: 'work' as const },
      { startedAt: new Date(2026, 11, 12, 9).getTime(), kind: 'work' as const },
      { startedAt: new Date(2026, 11, 12, 10).getTime(), kind: 'setup' as const },
      { startedAt: new Date(2026, 10, 20).getTime(), kind: 'work' as const }
    ]
    const m = runsThisMonth(runs, now)
    expect(m.count).toBe(2)
    expect(m.previous).toBe(1)
    expect(m.points).toHaveLength(13)
    expect(m.points[11]).toEqual({ value: 1, kind: 'known' })
    expect(countDelta(2, 1, 'last month')).toEqual({ dir: 'up', text: '1 vs last month' })
    expect(countDelta(0, 0, 'last month')).toBeNull()
    expect(countDelta(3, 3, 'last month')).toEqual({ dir: 'same', text: 'Same as last month' })
  })
  it('counts open to-dos and those done this week', () => {
    const items = [
      { status: 'open' as const, updatedAt: now },
      { status: 'open' as const, updatedAt: now },
      { status: 'done' as const, updatedAt: now - 1000 },
      { status: 'done' as const, updatedAt: now - 9 * 24 * 3600 * 1000 }
    ]
    expect(todoFigures(items, now)).toEqual({ open: 2, doneThisWeek: 1, share: 1 / 3 })
    expect(todoFigures([], now).share).toBeNull()
  })
  it('reads health from the last 10 work runs, oldest first', () => {
    const run = (startedAt: number, status: 'finished' | 'error' | 'running', extra = {}) => ({ startedAt, kind: 'work' as const, status, ...extra })
    expect(healthFigure([])).toBeNull()
    const passing = healthFigure([run(3, 'finished'), run(2, 'error'), run(1, 'finished')])!
    expect(passing.value).toBe('Passing')
    expect(passing.marks).toEqual(['done', 'failed', 'done'])
    expect(passing.line).toBe('Last 3 runs · 1 failed')
    const bad = healthFigure([run(5, 'running'), run(4, 'error')])!
    expect(bad.value).toBe('Needs a look')
    expect(bad.marks).toEqual(['failed', 'running'])
    const many = healthFigure(Array.from({ length: 14 }, (_, i) => run(i, 'finished')))!
    expect(many.marks).toHaveLength(10)
    expect(many.line).toBe('Last 10 runs')
    expect(many.line).not.toMatch(/Tests ran/)
  })
  it('maps how a run ended to the outcome marks and counts them', () => {
    expect(runOutcome({ status: 'finished' })).toBe('done')
    expect(runOutcome({ status: 'finished', endedBy: 'user' })).toBe('stopped')
    expect(runOutcome({ status: 'error' })).toBe('failed')
    expect(runOutcome({ status: 'idle' })).toBe('running')
    expect(outcomeCounts(['done', 'stopped', 'done', 'stopped'])).toBe('2 finished, 2 stopped')
    expect(runOutcomeOfEntry({ result: 'skipped' })).toBe('stopped')
    expect(runOutcomeOfEntry({ result: 'started', outcome: 'finished' })).toBe('done')
    expect(runOutcomeOfEntry({ result: 'failed' })).toBe('failed')
  })
  it('builds a cumulative knowledge line', () => {
    const p = cumulativePoints([now - 3 * 24 * 3600 * 1000, now - 1000, Number.NaN], now, 5)
    expect(p.map((x) => x.value)).toEqual([0, 1, 1, 1, 2])
  })
  it('says when a schedule runs next or that it is paused', () => {
    expect(scheduleMeta({ id: 's', enabled: false, last: 'Finished' }, [])).toBe('paused · Finished')
    expect(scheduleMeta({ id: 's', enabled: true, last: '' }, [{ id: 's', nextRunAt: now + 3600_000 }], now)).toMatch(/^next today/)
  })
})

describe('context sentences', () => {
  const rel = (): string => '3 min ago'
  it('says what git answered, warning words for what needs attention', () => {
    expect(repoSentence(null, 0, rel, false)).toEqual([])
    const parts = repoSentence({ branch: 'main', lastMergeAt: 1, unmerged: { count: 0 }, dirtyFiles: 2 }, 0, rel, false)
    expect(parts.map((p) => p.text)).toEqual(['main', 'last commit 3 min ago', 'nothing unmerged', '2 files not committed'])
    expect(parts[0]).toMatchObject({ strong: true })
    expect(parts[3]).toMatchObject({ warn: true })
    expect(repoSentence({ branch: '', behind: 2 }, 0, rel, false).map((p) => p.text)).toEqual(['detached', '2 behind the remote'])
  })
  it('leaves out what the engagement does not have', () => {
    expect(engagementSentence({}).length).toBe(0)
    expect(engagementSentence({ client: 'Birch', startedText: '10 Dec', lastActivityText: '1 min ago' }).map((p) => p.text).join('')).toBe('For Birch · started 10 Dec · last activity 1 min ago')
    expect(engagementSentence({ startedText: '10 Dec' }).map((p) => p.text).join('')).toBe('started 10 Dec')
  })
})
