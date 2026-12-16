import { describe, expect, it } from 'vitest'
import { medianOf, stripDrawable, stripModel, stripNote, stripSentence, stripTable, STRIP_LEVELS } from './costStripModel'

const runs = (...costs: (number | null)[]) => costs.map((cost) => ({ cost }))

describe('stripModel', () => {
  it('is drawable from three priced runs', () => {
    expect(stripDrawable(2)).toBe(false)
    expect(stripDrawable(3)).toBe(true)
    expect(stripModel({ runs: runs(0.5, 1) }).drawable).toBe(false)
    expect(stripModel({ runs: runs(0.5, 1, 2) }).drawable).toBe(true)
  })

  it('draws nothing and says so with fewer than three priced runs', () => {
    const m = stripModel({ runs: runs(0.5, 1, null, null) })
    expect(m.drawable).toBe(false)
    expect(m.dots).toEqual([])
    expect(m.axis).toEqual([])
    expect(m.medianL).toBeNull()
    expect(stripNote(m)).toBe('Too few runs. 2 runs have no price and are left out.')
  })

  it('leaves unpriced runs out and counts them, never a dot at zero', () => {
    const m = stripModel({ runs: runs(0.1, 1, 10, null, 0, Number.NaN, -3) })
    expect(m.pricedCount).toBe(3)
    expect(m.unpricedCount).toBe(4)
    expect(m.dots).toHaveLength(3)
    expect(m.dots.every((d) => d.cost > 0 && Number.isFinite(d.l))).toBe(true)
    expect(m.min).toBe(0.1)
    expect(m.max).toBe(10)
  })

  it('places dots on a log axis: decade ticks evenly spaced, the data inside the padding', () => {
    const m = stripModel({ runs: runs(0.1, 1, 10) })
    expect(m.axis.map((t) => t.label)).toEqual(['$0.10', '$1', '$10'])
    const [a, b, c] = m.dots
    expect(a!.l).toBeLessThan(b!.l)
    expect(b!.l - a!.l).toBeCloseTo(c!.l - b!.l, 0)
    expect(a!.l).toBeGreaterThanOrEqual(0)
    expect(c!.l).toBeLessThanOrEqual(100)
    expect(m.axis.map((t) => t.at)).toEqual(m.dots.map((d) => d.l))
  })

  it('pads a single-decade spread to at least one decade', () => {
    const m = stripModel({ runs: runs(2, 3, 4) })
    expect(m.axis.length).toBeGreaterThanOrEqual(2)
    expect(m.dots.every((d) => d.l >= 0 && d.l <= 100)).toBe(true)
  })

  it('stacks colliding dots up to four high at 4, 14, 24 and 34 px', () => {
    const m = stripModel({ runs: runs(1, 1.001, 1.002, 1.003, 1.004, 1.005, 100), collidePct: 2.4 })
    const bottoms = m.dots.map((d) => d.b)
    expect(bottoms.slice(0, 4)).toEqual([4, 14, 24, 34])
    expect(bottoms.every((b) => STRIP_LEVELS.includes(b))).toBe(true)
    // Far-apart dots go back to the baseline.
    expect(m.dots[m.dots.length - 1]!.b).toBe(4)
  })

  it('computes the median line from priced runs only', () => {
    expect(medianOf([1, 2, 3])).toBe(2)
    expect(medianOf([1, 2, 3, 4])).toBe(2.5)
    expect(medianOf([])).toBeNull()
    const m = stripModel({ runs: runs(1, 10, 100, null, null, null) })
    expect(m.median).toBe(10)
    expect(m.medianL).toBeCloseTo(m.dots[1]!.l, 1)
  })

  it('takes a given median over the computed one', () => {
    const m = stripModel({ runs: runs(1, 10, 100), median: 3 })
    expect(m.median).toBe(3)
  })

  it('names outliers: above ten times the median by default, or above the given limit', () => {
    const d = stripModel({ runs: runs(1, 1, 1, 1, 50) })
    expect(d.outlierAbove).toBe(10)
    expect(d.outlierCount).toBe(1)
    expect(d.dots.filter((x) => x.out).map((x) => x.cost)).toEqual([50])
    const o = stripModel({ runs: runs(1, 2, 3, 4), outlierAbove: 2.5 })
    expect(o.outlierCount).toBe(2)
    const none = stripModel({ runs: runs(1, 2, 3), outlierAbove: null })
    expect(none.outlierCount).toBe(0)
  })
})

describe('text', () => {
  it('writes the sentence with the median, outliers and the unpriced count', () => {
    const m = stripModel({ runs: runs(1, 1, 1, 1, 50, null) })
    expect(stripSentence(m)).toBe('Cost of each of 5 priced runs on a log scale. Median $1.00. 1 run costs more than $10.00. 1 not priced, left out.')
  })

  it('says too few runs for a hidden strip', () => {
    expect(stripSentence(stripModel({ runs: runs(1) }))).toBe('Too few runs.')
  })

  it('builds the table with unpriced runs as a count, never a price', () => {
    const t = stripTable(stripModel({ runs: runs(1, 2, 3, null) }), 'Cost per run')
    expect(t.caption).toBe('Cost per run')
    const byKey = Object.fromEntries(t.rows.map((r) => [r.key, r.cells]))
    expect(byKey.priced![1]).toBe('3')
    expect(byKey.unpriced![1]).toBe('1')
    expect(byKey.median![1]).toBe('$2.00')
    expect(byKey.min![1]).toBe('$1.00')
    expect(byKey.max![1]).toBe('$3.00')
  })

  it('shows an em dash, not $0, when there are no priced runs', () => {
    const t = stripTable(stripModel({ runs: runs(null, null) }), 'c')
    expect(t.rows.find((r) => r.key === 'median')!.cells[1]).toBe('—')
    expect(t.rows.find((r) => r.key === 'median')!.sort![1]).toBeNull()
  })
})
