import { describe, expect, it } from 'vitest'
import { barGeometry, laneLegendItems, lanesTable, LANE_KIND_WORD, pinLeft, tickAt, type Lane } from './lanesModel'

describe('barGeometry', () => {
  it('puts a bar at its share of the axis', () => {
    expect(barGeometry({ from: 0.07, to: 0.46, kind: 'report' })).toEqual({ left: 7, width: 39, kind: 'report' })
  })

  it('clamps to 0..1 and never inverts', () => {
    expect(barGeometry({ from: -0.2, to: 1.4, kind: 'lead' })).toEqual({ left: 0, width: 100, kind: 'lead' })
    expect(barGeometry({ from: 0.6, to: 0.2, kind: 'wait' })).toEqual({ left: 60, width: 0, kind: 'wait' })
  })

  it('drops a bar with a non-finite end', () => {
    expect(barGeometry({ from: Number.NaN, to: 0.5, kind: 'lead' })).toBeNull()
    expect(barGeometry({ from: 0.1, to: Infinity, kind: 'lead' })).toBeNull()
  })
})

describe('pins and ticks', () => {
  it('clamps a pin and a tick', () => {
    expect(pinLeft(0.465)).toBe(46.5)
    expect(pinLeft(2)).toBe(100)
    expect(pinLeft(-1)).toBe(0)
    expect(tickAt({ at: 0.5, label: '3m' })).toBe(0.5)
    expect(tickAt({ at: 9, label: 'x' })).toBe(1)
    expect(tickAt({ at: Number.NaN, label: 'x' })).toBe(0)
  })
})

describe('laneLegendItems', () => {
  it('maps the kinds to colour, line and hatch items in order, once each', () => {
    const items = laneLegendItems(['lead', 'report', 'wait', 'none', 'lead'])
    expect(items.map((i) => i.name)).toEqual(['Lead working', 'Report working', 'Lead waiting on reports', 'Returned nothing'])
    expect(items[0]).toMatchObject({ color: 'var(--accent-text)' })
    expect(items[1]).toMatchObject({ color: 'var(--accent)' })
    expect(items[2]).toMatchObject({ variant: 'line' })
    expect(items[3]).toMatchObject({ variant: 'hatch' })
  })

  it('has no "waiting on you" kind', () => {
    expect(Object.values(LANE_KIND_WORD).join(' ')).not.toMatch(/you/i)
  })
})

describe('lanesTable', () => {
  const lanes: Lane[] = [
    { key: 'l', name: 'Lead', mark: { initials: 'OR', hue: 8 }, bars: [{ from: 0, to: 0.06, kind: 'lead' }, { from: 0.06, to: 0.88, kind: 'wait' }] },
    { key: 'r3', name: 'Report 3', mark: { initials: 'TE', hue: 6 }, bars: [{ from: 0.75, to: 0.87, kind: 'none' }, { from: Number.NaN, to: 1, kind: 'report' }] }
  ]
  const t = lanesTable({ lanes }, 'The typical run')

  it('lists one row per drawable bar with words and shares of the run', () => {
    expect(t.caption).toBe('The typical run')
    expect(t.rows.map((r) => r.cells)).toEqual([
      ['Lead', 'Lead working', '0%', '6%'],
      ['Lead', 'Lead waiting on reports', '6%', '88%'],
      ['Report 3', 'Returned nothing', '75%', '87%']
    ])
    expect(t.rows[2]!.sort).toEqual(['Report 3', 'Returned nothing', 0.75, 0.87])
  })

  it('names its columns', () => {
    expect(t.columns.map((c) => c.label)).toEqual(['Agent', 'Doing', 'Starts (share of the run)', 'Ends (share of the run)'])
  })
})
