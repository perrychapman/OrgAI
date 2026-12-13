import { describe, expect, it } from 'vitest'
import { dragLayout } from './sidebarDrag'

// Three rows of 30 px with a 2 px gap: 0-30, 32-62, 64-94.
const rects = [
  { top: 0, bottom: 30 },
  { top: 32, bottom: 62 },
  { top: 64, bottom: 94 }
]

describe('dragLayout', () => {
  it('keeps the row in place before it passes a neighbour', () => {
    expect(dragLayout(rects, 0, 10, true)).toEqual({ target: 0, shifts: [0, 0, 0], lineY: null })
  })
  it('moves down past one row: that row shifts up, the line sits under it', () => {
    const l = dragLayout(rects, 0, 40, true)
    expect(l.target).toBe(1)
    expect(l.shifts).toEqual([0, -32, 0])
    expect(l.lineY).toBe(62)
  })
  it('moves down to the end', () => {
    const l = dragLayout(rects, 0, 100, true)
    expect(l.target).toBe(2)
    expect(l.shifts).toEqual([0, -32, -32])
    expect(l.lineY).toBe(94)
  })
  it('moves up: rows between shift down, the line sits above the landing row', () => {
    const l = dragLayout(rects, 2, -40, true)
    expect(l.target).toBe(1)
    expect(l.shifts).toEqual([0, 32, 0])
    expect(l.lineY).toBe(32)
  })
  it('returns the row when the pointer is outside the group', () => {
    expect(dragLayout(rects, 0, 100, false)).toEqual({ target: 0, shifts: [0, 0, 0], lineY: null })
  })
  it('a project carrying session rows lands where the grabbed point is, not by its whole height', () => {
    // Row 1 is a project with two session rows under it (32-126); grabbed on its head, 15 px from its top.
    const tall = [
      { top: 0, bottom: 30 },
      { top: 32, bottom: 126 },
      { top: 128, bottom: 158 }
    ]
    // The pointer moved 40 px up (47 -> 7), onto the top half of row 0: it lands first.
    expect(dragLayout(tall, 1, -40, true, 15).target).toBe(0)
    // By its middle (79 -> 39) the same move would leave it in place.
    expect(dragLayout(tall, 1, -40, true).target).toBe(1)
    // Down: the head has to pass the next row's middle (143).
    expect(dragLayout(tall, 1, 90, true, 15).target).toBe(1)
    expect(dragLayout(tall, 1, 100, true, 15).target).toBe(2)
  })
  it('copes with one row and a bad index', () => {
    expect(dragLayout([rects[0]], 0, 50, true).target).toBe(0)
    expect(dragLayout(rects, 7, 5, true).target).toBe(7)
  })
})
