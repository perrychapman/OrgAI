import { describe, expect, it } from 'vitest'
import { OUTPUT_NOTE_INK_POINTS_MAX, OUTPUT_NOTE_INK_STROKES_MAX } from '@shared/types'
import {
  boundsOf,
  clampStroke,
  countPoints,
  fitsCaps,
  hitStroke,
  inkFromBox,
  inkPath,
  pathLength,
  simplifyStroke,
  thinAppend,
  type InkStroke
} from './outputInk'

const line = (n: number): InkStroke => Array.from({ length: n }, (_, i) => [Math.min(1, i / 5000), 0.5] as [number, number])
const strokes = (count: number, pts = 2): InkStroke[] => Array.from({ length: count }, () => line(pts))

describe('fitsCaps', () => {
  it('accepts 31 and 32 strokes and refuses 33', () => {
    expect(fitsCaps(strokes(31))).toBe(true)
    expect(fitsCaps(strokes(OUTPUT_NOTE_INK_STROKES_MAX))).toBe(true)
    expect(fitsCaps(strokes(OUTPUT_NOTE_INK_STROKES_MAX + 1))).toBe(false)
  })
  it('accepts 4096 points in all and refuses 4097', () => {
    expect(fitsCaps([line(OUTPUT_NOTE_INK_POINTS_MAX)])).toBe(true)
    expect(fitsCaps([line(OUTPUT_NOTE_INK_POINTS_MAX - 1), line(1)])).toBe(true)
    expect(fitsCaps([line(OUTPUT_NOTE_INK_POINTS_MAX), line(1)])).toBe(false)
    expect(fitsCaps([line(OUTPUT_NOTE_INK_POINTS_MAX + 1)])).toBe(false)
  })
  it('refuses nothing, empty strokes and numbers outside 0..1 or not finite', () => {
    expect(fitsCaps([])).toBe(false)
    expect(fitsCaps([[]])).toBe(false)
    expect(fitsCaps([[[1.2, 0.5]]])).toBe(false)
    expect(fitsCaps([[[Number.NaN, 0.5]]])).toBe(false)
    expect(fitsCaps([[[0.2, 0.5]]])).toBe(true)
  })
})

describe('countPoints and boundsOf', () => {
  it('counts every point', () => {
    expect(countPoints([line(3), line(4)])).toBe(7)
    expect(countPoints([])).toBe(0)
  })
  it('gives the bounding box', () => {
    const b = boundsOf([[[0.2, 0.3], [0.6, 0.1]], [[0.4, 0.9]]])
    expect(b?.x).toBe(0.2)
    expect(b?.y).toBe(0.1)
    expect(b?.w).toBeCloseTo(0.4, 6)
    expect(b?.h).toBeCloseTo(0.8, 6)
    expect(boundsOf([])).toBeNull()
  })
})

describe('pathLength', () => {
  it('adds the segments', () => {
    expect(pathLength([[0, 0], [0.3, 0], [0.3, 0.4]])).toBeCloseTo(0.7, 9)
    expect(pathLength([[0.5, 0.5]])).toBe(0)
  })
})

describe('clampStroke and thinAppend', () => {
  it('clamps to 0..1, rounds to 4 decimals and drops non-finite points', () => {
    expect(clampStroke([[-0.5, 1.5], [0.123456, 0.5], [Number.NaN, 0.1]])).toEqual([[0, 1], [0.1235, 0.5]])
  })
  it('skips points closer than 0.002 to the last kept one', () => {
    let s: InkStroke = []
    s = thinAppend(s, [0.1, 0.1])
    const same = thinAppend(s, [0.1005, 0.1])
    expect(same).toBe(s)
    s = thinAppend(s, [0.103, 0.1])
    expect(s).toEqual([[0.1, 0.1], [0.103, 0.1]])
  })
})

describe('simplifyStroke', () => {
  it('turns a straight run of points into its two ends', () => {
    const s: InkStroke = Array.from({ length: 50 }, (_, i) => [i / 100, 0.5])
    expect(simplifyStroke(s)).toEqual([[0, 0.5], [0.49, 0.5]])
  })
  it('keeps a corner', () => {
    const s: InkStroke = [[0, 0], [0.25, 0], [0.5, 0], [0.5, 0.25], [0.5, 0.5]]
    expect(simplifyStroke(s)).toEqual([[0, 0], [0.5, 0], [0.5, 0.5]])
  })
  it('keeps a deviation larger than the tolerance and drops one smaller', () => {
    expect(simplifyStroke([[0, 0], [0.5, 0.01], [1, 0]]).length).toBe(3)
    expect(simplifyStroke([[0, 0], [0.5, 0.001], [1, 0]]).length).toBe(2)
  })
  it('leaves one and two point strokes alone and survives a very long stroke', () => {
    expect(simplifyStroke([[0.2, 0.2]])).toEqual([[0.2, 0.2]])
    expect(simplifyStroke([[0.2, 0.2], [0.3, 0.3]])).toEqual([[0.2, 0.2], [0.3, 0.3]])
    const zig: InkStroke = Array.from({ length: 4096 }, (_, i) => [i / 4096, i % 2 ? 0.6 : 0.4])
    const out = simplifyStroke(zig)
    expect(out.length).toBeGreaterThan(4000)
    expect(out.length).toBeLessThanOrEqual(4096)
  })
})

describe('inkFromBox', () => {
  const box = { x: 0.1, y: 0.2, w: 0.4, h: 0.3 }
  it('pen is one closed 5 point rectangle', () => {
    expect(inkFromBox(box, 'pen')).toEqual([[[0.1, 0.2], [0.5, 0.2], [0.5, 0.5], [0.1, 0.5], [0.1, 0.2]]])
  })
  it('highlighter is horizontal strokes inside the box, at most 8, at least 1', () => {
    const few = inkFromBox({ x: 0.1, y: 0.2, w: 0.4, h: 0.01 }, 'highlighter')
    expect(few.length).toBe(1)
    const many = inkFromBox({ x: 0, y: 0, w: 1, h: 1 }, 'highlighter', 2000)
    expect(many.length).toBe(8)
    for (const s of many) {
      expect(s.length).toBe(2)
      expect(s[0][1]).toBe(s[1][1])
      expect(s[0][0]).toBe(0)
      expect(s[1][0]).toBe(1)
    }
    const sized = inkFromBox(box, 'highlighter', 56)
    expect(sized.length).toBe(4)
    expect(sized.every((s) => s[0][1] > box.y && s[0][1] < box.y + box.h)).toBe(true)
    expect(fitsCaps(many)).toBe(true)
  })
  it('clamps a box that hangs out of the drawing', () => {
    expect(inkFromBox({ x: 0.8, y: 0.8, w: 0.5, h: 0.5 }, 'pen')[0][2]).toEqual([1, 1])
  })
})

describe('hitStroke', () => {
  const s: InkStroke[] = [[[0.1, 0.1], [0.5, 0.1]], [[0.5, 0.5], [0.9, 0.9]], [[0.2, 0.8]]]
  it('finds the stroke within the tolerance', () => {
    expect(hitStroke(s, { x: 0.3, y: 0.105 }, 0.01)).toBe(0)
    expect(hitStroke(s, { x: 0.7, y: 0.7 }, 0.01)).toBe(1)
    expect(hitStroke(s, { x: 0.2, y: 0.805 }, 0.01)).toBe(2)
  })
  it('misses outside the tolerance and past a segment end', () => {
    expect(hitStroke(s, { x: 0.3, y: 0.2 }, 0.01)).toBe(-1)
    expect(hitStroke(s, { x: 0.6, y: 0.1 }, 0.01)).toBe(-1)
  })
  it('takes a tolerance per axis', () => {
    expect(hitStroke(s, { x: 0.3, y: 0.14 }, { x: 0.01, y: 0.05 })).toBe(0)
    expect(hitStroke(s, { x: 0.3, y: 0.14 }, { x: 0.05, y: 0.01 })).toBe(-1)
  })
  it('refuses bad input', () => {
    expect(hitStroke(s, { x: Number.NaN, y: 0 }, 0.1)).toBe(-1)
    expect(hitStroke(s, { x: 0.3, y: 0.1 }, 0)).toBe(-1)
    expect(hitStroke([], { x: 0.3, y: 0.1 }, 0.1)).toBe(-1)
  })
})

describe('inkPath', () => {
  it('writes M then L commands from numbers only', () => {
    expect(inkPath([[0.1, 0.2], [0.3, 0.4], [0.5, 0.6]])).toBe('M0.1 0.2 L0.3 0.4 L0.5 0.6')
  })
  it('clamps, rounds and skips non-finite values', () => {
    expect(inkPath([[-1, 2], [0.123456, 0.5], [Number.NaN, 1]])).toBe('M0 1 L0.1235 0.5')
    expect(inkPath([['x' as unknown as number, 0.5], [0.2, 0.2]])).toBe('M0.2 0.2 L0.2 0.2')
  })
  it('draws one point as a zero length segment and nothing for no points', () => {
    expect(inkPath([[0.5, 0.5]])).toBe('M0.5 0.5 L0.5 0.5')
    expect(inkPath([])).toBe('')
    expect(inkPath([[0.5, 0.5]])).toMatch(/^[ML0-9. ]+$/)
  })
})
