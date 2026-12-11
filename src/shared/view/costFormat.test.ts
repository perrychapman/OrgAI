import { describe, expect, it } from 'vitest'
import { costFigure, costFrameText, costSortValue, costTotalLine, formatDuration, formatTokens, NOT_PRICED, NOTHING_SPENT, runsCount } from './costFormat'

describe('costFigure', () => {
  it('never shows an unknown cost as zero', () => {
    const f = costFigure({ costUsd: null, costSource: 'unknown' })
    expect(f).toMatchObject({ text: NOT_PRICED, srText: NOT_PRICED, kind: 'unknown', value: null, lowerBound: false })
    expect(f.text).not.toMatch(/\$0/)
    // A source of unknown wins over a stray number.
    expect(costFigure({ costUsd: 0, costSource: 'unknown' }).text).toBe(NOT_PRICED)
  })

  it('words nothing spent and gives it no number to count', () => {
    expect(costFigure({ costUsd: 0, costSource: 'none' })).toMatchObject({ text: NOTHING_SPENT, kind: 'none', value: null })
    expect(costFigure({ costUsd: null, costSource: 'none' }).text).toBe(NOTHING_SPENT)
  })

  it('marks a lower bound with + and says "At least" to a screen reader', () => {
    const f = costFigure({ costUsd: 0.84, costSource: 'computed', costPartial: true })
    expect(f).toMatchObject({ text: '$0.840+', srText: 'At least $0.840', kind: 'partial', value: 0.84, lowerBound: true })
    expect(f.title).toMatch(/^At least/)
  })

  it('uses the one page precision for every known figure', () => {
    expect(costFigure({ costUsd: 71.6, costSource: 'provider' }).text).toBe('$71.60')
    expect(costFigure({ costUsd: 1234.5, costSource: 'provider' }).text).toBe('$1,234.50')
    expect(costFigure({ costUsd: 0.0421, costSource: 'provider' }).text).toBe('$0.042')
    expect(costFigure({ costUsd: 0.0057, costSource: 'provider' }).text).toBe('$0.0057')
    expect(costFigure({ costUsd: 0.00001, costSource: 'provider' }).text).toBe('< $0.0001')
  })

  it('prefixes a legacy figure with ~ and keeps the full value in the title when rounding hid digits', () => {
    const f = costFigure({ costUsd: 1.234567, costSource: 'provider', legacy: true })
    expect(f.text).toBe('~$1.23')
    expect(f.title).toMatch(/^\$1\.234567\. /)
    expect(costFigure({ costUsd: 2.5, costSource: 'provider' }).title).toBe('Reported by the provider')
  })
})

describe('costFrameText', () => {
  it('formats counted frames with the same rule as the final text', () => {
    expect(costFrameText(35.8)).toBe('$35.80')
    expect(costFrameText(35.8, { lowerBound: true })).toBe('$35.80+')
    expect(costFrameText(-1)).toBe('$0.00')
  })
})

describe('costTotalLine', () => {
  it('reads the tooltip total line', () => {
    expect(costTotalLine({ costUsd: 4.1, costSource: 'computed' }, 8)).toBe('$4.10 · 8 runs')
    expect(costTotalLine({ costUsd: 4.1, costSource: 'computed', costPartial: true }, 8, 5)).toBe('$4.10+ · 3 of 8 runs priced')
    expect(costTotalLine({ costUsd: null, costSource: 'unknown' }, 8, 8)).toBe('Not priced · 8 runs')
    expect(costTotalLine({ costUsd: 0, costSource: 'none' }, 0)).toBe('No runs')
    expect(runsCount(1)).toBe('1 run')
  })
})

describe('costSortValue', () => {
  it('sorts unknown last and nothing spent as zero', () => {
    expect(costSortValue({ costUsd: null, costSource: 'unknown' })).toBeNull()
    expect(costSortValue({ costUsd: 0, costSource: 'none' })).toBe(0)
    expect(costSortValue({ costUsd: 3, costSource: 'provider' })).toBe(3)
  })
})

it('re-exports the token and duration formatters', () => {
  expect(formatTokens(1200)).toBe('1.2k')
  expect(formatDuration(80_000)).toBe('1m 20s')
})
