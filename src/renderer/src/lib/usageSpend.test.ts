import { describe, expect, it } from 'vitest'
import { overlayDisabledReason, tooltipPlacement } from './usageSpend'

describe('overlayDisabledReason', () => {
  it('explains a disabled overlay', () => {
    expect(overlayDisabledReason(false)).toBe('No previous period to compare with.')
    expect(overlayDisabledReason(true)).toBeNull()
  })
})

describe('tooltipPlacement', () => {
  const base = { half: 10, width: 120, viewLeft: 0, viewRight: 600 }
  it('sits right of the column, clear of its own bar', () => {
    expect(tooltipPlacement({ ...base, cx: 100 })).toEqual({ side: 'right', left: 118 })
  })
  it('flips to the left near the right edge and stays inside the view', () => {
    const p = tooltipPlacement({ ...base, cx: 560 })
    expect(p.side).toBe('left')
    expect(p.left + base.width).toBeLessThanOrEqual(560 - base.half)
    expect(p.left).toBeGreaterThanOrEqual(0)
  })
  it('clamps inside a view too narrow for either side', () => {
    const p = tooltipPlacement({ cx: 80, half: 10, width: 120, viewLeft: 0, viewRight: 160 })
    expect(p.left).toBeGreaterThanOrEqual(0)
    expect(p.left + 120).toBeLessThanOrEqual(160)
  })
  it('uses the scrolled view as its bounds', () => {
    expect(tooltipPlacement({ cx: 900, half: 10, width: 120, viewLeft: 400, viewRight: 1000 }).side).toBe('left')
    expect(tooltipPlacement({ cx: 500, half: 10, width: 120, viewLeft: 400, viewRight: 1000 }).side).toBe('right')
  })
})
