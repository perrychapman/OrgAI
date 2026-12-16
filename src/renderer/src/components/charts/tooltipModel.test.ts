import { describe, expect, it } from 'vitest'
import { placeTooltip } from './tooltipModel'

const bounds = { left: 0, right: 400 }

describe('placeTooltip', () => {
  it('sits right of the mark, clear of its half width and the gap', () => {
    const p = placeTooltip({ anchor: { x: 100, y: 20, half: 12 }, width: 120, height: 60, bounds })
    expect(p).toEqual({ side: 'right', left: 120, top: 20 })
  })

  it('flips to the mark\'s left near the right edge', () => {
    const p = placeTooltip({ anchor: { x: 360, y: 20, half: 12 }, width: 120, height: 60, bounds })
    expect(p.side).toBe('left')
    expect(p.left).toBe(360 - 12 - 8 - 120)
  })

  it('stays inside the plot when neither side has room', () => {
    const p = placeTooltip({ anchor: { x: 60, y: 0, half: 10 }, width: 300, height: 40, bounds: { left: 0, right: 200 } })
    expect(p.left).toBeGreaterThanOrEqual(0)
    expect(p.left + 300).toBeLessThanOrEqual(Math.max(200, 300))
  })

  it('keeps the tooltip inside vertically and lets the top limit win when it is taller than the room', () => {
    expect(placeTooltip({ anchor: { x: 50, y: 170, half: 12 }, width: 100, height: 60, bounds: { ...bounds, top: 0, bottom: 180 } }).top).toBe(120)
    expect(placeTooltip({ anchor: { x: 50, y: 10, half: 12 }, width: 100, height: 300, bounds: { ...bounds, top: 0, bottom: 100 } }).top).toBe(0)
    expect(placeTooltip({ anchor: { x: 50, y: -5, half: 12 }, width: 100, height: 20, bounds: { ...bounds, top: 0, bottom: 100 } }).top).toBe(0)
  })

  it('uses the anchor y as is without vertical bounds', () => {
    expect(placeTooltip({ anchor: { x: 50, y: 77, half: 12 }, width: 100, height: 20, bounds }).top).toBe(77)
  })
})
