import { describe, expect, it } from 'vitest'
import { legendLabel, legendPress, legendVisible, toggleable, type LegendItem } from './legendModel'

const s = (key: string, extra: Partial<LegendItem> = {}): LegendItem => ({ key, name: key, series: 0, ...extra })

describe('legendVisible', () => {
  it('needs two or more series', () => {
    expect(legendVisible([])).toBe(false)
    expect(legendVisible([s('a')])).toBe(false)
    expect(legendVisible([s('a'), s('b')])).toBe(true)
  })

  it('is drawn for a hatch, stripe or line explanation even with one series', () => {
    expect(legendVisible([s('a'), s('u', { variant: 'hatch' })])).toBe(true)
    expect(legendVisible([s('a'), s('p', { variant: 'stripe' })])).toBe(true)
    expect(legendVisible([s('w', { variant: 'line' })])).toBe(true)
  })
})

describe('legendPress', () => {
  it('hides a visible series when another stays', () => {
    expect(legendPress([s('a'), s('b')], 'a')).toBe('toggle')
  })

  it('shows a hidden series', () => {
    expect(legendPress([s('a', { hidden: true }), s('b')], 'a')).toBe('toggle')
  })

  it('refuses to hide the last visible series', () => {
    expect(legendPress([s('a', { hidden: true }), s('b')], 'b')).toBe('refuse')
  })

  it('does not count explanation items as visible series, and ignores pressing one', () => {
    const items = [s('a', { hidden: true }), s('b'), s('u', { variant: 'hatch' })]
    expect(legendPress(items, 'b')).toBe('refuse')
    expect(legendPress(items, 'u')).toBe('ignore')
    expect(legendPress(items, 'zzz')).toBe('ignore')
    expect(toggleable(items).map((i) => i.key)).toEqual(['a', 'b'])
  })
})

describe('legendLabel', () => {
  it('says the legend can be pressed only when it can', () => {
    expect(legendLabel(true)).toMatch(/Press a name/)
    expect(legendLabel(false)).toBe('Chart legend')
  })
})
