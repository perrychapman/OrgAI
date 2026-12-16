import { describe, expect, it } from 'vitest'
import type { SparkPoint } from '../../lib/usageDashboard'
import {
  dotBottomPercent,
  meterFill,
  meterLevel,
  meterNow,
  outcomeLabel,
  rankShareText,
  rankWidth,
  rankedTable,
  scrubChange,
  sparkPlot,
  stepNumber,
  stepStates,
  stepsText,
  windowRows
} from './figuresModel'

const known = (v: number): SparkPoint => ({ value: v, kind: 'known' })

describe('meter', () => {
  it('switches level at 0.8 and 1', () => {
    expect(meterLevel(0.79)).toBe('')
    expect(meterLevel(0.8)).toBe('warn')
    expect(meterLevel(0.99)).toBe('warn')
    expect(meterLevel(1)).toBe('over')
    expect(meterLevel(1.4)).toBe('over')
  })
  it('an explicit level wins and unknown never warns', () => {
    expect(meterLevel(0.1, 'over')).toBe('over')
    expect(meterLevel(0.95, '')).toBe('')
    expect(meterLevel(null)).toBe('')
  })
  it('clamps the fill and leaves unknown without one', () => {
    expect(meterFill(null)).toBeNull()
    expect(meterFill(Number.NaN)).toBeNull()
    expect(meterFill(1.7)).toBe(100)
    expect(meterFill(-1)).toBe(0)
    expect(meterNow(0.425)).toBe(43)
    expect(meterNow(null)).toBeNull()
  })
  it('numbers steps', () => {
    expect(stepsText(1, 4)).toBe('Step 2 of 4')
    expect(stepsText(4, 4)).toBe('Step 4 of 4')
    expect(stepNumber(0, 0)).toBe(1)
    expect(stepStates(1, 3)).toEqual(['done', 'now', 'wait'])
    expect(stepStates(3, 3)).toEqual(['done', 'done', 'done'])
  })
})

describe('sparkPlot', () => {
  it('draws nothing under two drawable points', () => {
    expect(sparkPlot([])).toBeNull()
    expect(sparkPlot([known(3)])).toBeNull()
    expect(sparkPlot([known(3), { value: null, kind: 'unknown' }])).toBeNull()
  })
  it('puts the highest point at y 3 and zero on the baseline 27', () => {
    const p = sparkPlot([known(0), known(5), known(10)])
    expect(p?.lines[0]).toBe('0,27 50,15 100,3')
    expect(p?.last).toEqual({ x: 100, y: 3 })
    expect(dotBottomPercent(3)).toBeCloseTo((25 / 28) * 100, 0)
  })
  it('splits at an unknown bucket and marks it hollow on the baseline', () => {
    const p = sparkPlot([known(2), known(4), { value: null, kind: 'unknown' }, known(4), known(6)])
    expect(p?.lines.length).toBe(2)
    expect(p?.hollow).toEqual([{ x: 50, y: 27 }])
  })
  it('reports a scrub only when the slot changes', () => {
    expect(scrubChange(0.5, 5, null)).toEqual({ next: 2 })
    expect(scrubChange(0.5, 5, 2)).toBeNull()
  })
})

describe('ranked bars model', () => {
  it('width is the share of the largest, at least 2% above zero, zero when unknown', () => {
    expect(rankWidth(1)).toBe(100)
    expect(rankWidth(0.5)).toBe(50)
    expect(rankWidth(0.001)).toBe(2)
    expect(rankWidth(0)).toBe(0)
    expect(rankWidth(0.9, 'unknown')).toBe(0)
  })
  it('says the share in words', () => {
    expect(rankShareText(1)).toBe('the largest')
    expect(rankShareText(0.42)).toBe('42% of the largest')
    expect(rankShareText(0.42, 'unknown')).toBe('')
  })
  it('windows the rows', () => {
    const rows = Array.from({ length: 11 }, (_, i) => i)
    expect(windowRows(rows, 8, false)).toEqual({ shown: rows.slice(0, 8), hidden: 3 })
    expect(windowRows(rows, 8, true).hidden).toBe(0)
    expect(windowRows(rows.slice(0, 8), 8, false).hidden).toBe(0)
  })
  it('builds a table with unknown last and worded', () => {
    const t = rankedTable(
      [
        { key: 'a', name: 'Alpha', value: '$4.10', share: 1 },
        { key: 'b', name: 'Beta', value: '', share: 0, state: 'unknown' }
      ],
      'Spend by project'
    )
    expect(t.caption).toBe('Spend by project')
    expect(t.columns.map((c) => c.key)).toEqual(['name', 'value', 'share'])
    expect(t.rows[1].cells[1]).toBe('Not priced')
    expect(t.rows[1].cells[2]).toBe('—')
    expect(t.rows[1].sort?.[1]).toBeNull()
    expect(rankedTable([]).caption).toBeUndefined()
  })
})

describe('outcomeLabel', () => {
  it('builds the sentence', () => {
    const marks = ['done', 'done', 'done', 'done', 'done', 'done', 'done', 'done', 'failed', 'stopped'] as const
    expect(outcomeLabel(marks)).toBe('Last 10 runs: 8 finished, 1 failed, 1 stopped')
  })
  it('handles one, running, more and none', () => {
    expect(outcomeLabel(['running'])).toBe('Last run: 1 running')
    expect(outcomeLabel(['done', 'failed'], 3)).toBe('Last 2 runs: 1 finished, 1 failed, and 3 earlier')
    expect(outcomeLabel([])).toBe('No runs yet')
  })
})
