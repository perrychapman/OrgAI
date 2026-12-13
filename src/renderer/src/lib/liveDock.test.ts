import { describe, expect, it } from 'vitest'
import { DOCK_W, DOCK_WIDTH_KEY, dockArrivalWidth, dockBudget, dockStateOf, readDockWidth, writeDockWidth } from './liveDock'

function memStore(): Storage {
  const m = new Map<string, string>()
  return {
    get length() {
      return m.size
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v))
  }
}

describe('dockBudget', () => {
  it('starts at 448 and never leaves 360 to 720', () => {
    expect(dockBudget(1400, null)).toEqual({ fits: true, max: 720, width: 448 })
    expect(dockBudget(1400, 100).width).toBe(360)
    expect(dockBudget(2400, 9000).width).toBe(720)
  })
  it('keeps the canvas minimum and the gutter beside the dock', () => {
    // 900 - 282 (280 of canvas and its border) - 16 = 602 px of room
    expect(dockBudget(900, 700)).toEqual({ fits: true, max: 602, width: 602 })
  })
  it('gives way from 448 so a small window keeps 480 px of canvas, never under 360', () => {
    // 936 - 482 - 16 = 438
    expect(dockBudget(936, null).width).toBe(438)
    expect(dockBudget(820, null).width).toBe(360)
    expect(dockBudget(936, 448).width).toBe(448)
  })
  it('does not fit when even 360 px leaves no canvas', () => {
    const b = dockBudget(600, null)
    expect(b.fits).toBe(false)
    expect(b.max).toBe(DOCK_W.min)
  })
  it('is unmeasured before layout', () => {
    expect(dockBudget(0, 500)).toEqual({ fits: true, max: 720, width: 500 })
  })
})

describe('dock width storage', () => {
  it('round-trips a clamped width under one key', () => {
    const s = memStore()
    writeDockWidth(s, 9999)
    expect(s.getItem(DOCK_WIDTH_KEY)).toBe('720')
    expect(readDockWidth(s)).toBe(720)
    writeDockWidth(s, null)
    expect(readDockWidth(s)).toBeNull()
  })
  it('ignores junk', () => {
    const s = memStore()
    s.setItem(DOCK_WIDTH_KEY, 'wide')
    expect(readDockWidth(s)).toBeNull()
    expect(readDockWidth(undefined)).toBeNull()
  })
})

describe('dockArrivalWidth and dockStateOf', () => {
  it('opens an arrival at least 480 wide', () => {
    expect(dockArrivalWidth(null)).toBe(480)
    expect(dockArrivalWidth(600)).toBe(600)
  })
  it('only the user hide is hidden; width alone is the rail', () => {
    expect(dockStateOf({ collapsed: false, noRoom: false, auto: false })).toBe('open')
    expect(dockStateOf({ collapsed: true, noRoom: false, auto: false })).toBe('hidden')
    expect(dockStateOf({ collapsed: true, noRoom: false, auto: true })).toBe('rail')
    expect(dockStateOf({ collapsed: false, noRoom: true, auto: false })).toBe('rail')
  })
})
