// Pure ink helpers for the output pane (docs/design/outputs-viewer.md 4.4, 4.5, 4.8): thinning while a stroke is captured,
// simplifying it when it ends, the note caps, the keyboard rectangle, the erase hit test and the SVG path. Points are
// fractions 0..1 of the drawing, rounded to OUTPUT_NOTE_INK_DECIMALS. No DOM, no React.
import type { SlideBox } from '@shared/types'
import { OUTPUT_NOTE_INK_DECIMALS, OUTPUT_NOTE_INK_POINTS_MAX, OUTPUT_NOTE_INK_STROKES_MAX } from '@shared/types'
import { inkBounds } from './outputNotes'

export type InkPoint = [number, number]
export type InkStroke = InkPoint[]
export type InkTool = 'pen' | 'highlighter'

/** Points closer than this (as a fraction of the drawing) are dropped while capturing. */
export const INK_MIN_STEP = 0.002
/** Ramer-Douglas-Peucker tolerance applied when a stroke ends. */
export const INK_TOLERANCE = 0.0015
/** The highlighter's screen width in px (the keyboard box fills with strokes this far apart). */
export const HIGHLIGHTER_PX = 14
/** Keyboard highlighter boxes make at most this many strokes. */
export const INK_BOX_STROKES_MAX = 8

const SCALE = 10 ** OUTPUT_NOTE_INK_DECIMALS

/** Clamps to 0..1 and rounds to the stored precision; a non-finite number becomes null. */
function norm(n: number): number | null {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null
  return Math.round(Math.max(0, Math.min(1, n)) * SCALE) / SCALE
}

/** Clamps every point to 0..1 and rounds it; points that are not finite numbers are dropped. */
export function clampStroke(stroke: readonly (readonly [number, number])[]): InkStroke {
  const out: InkStroke = []
  for (const p of stroke) {
    const x = norm(p?.[0])
    const y = norm(p?.[1])
    if (x === null || y === null) continue
    out.push([x, y])
  }
  return out
}

/** Appends `p` to a stroke being captured unless it lies within `minStep` of the last kept point. Returns the same array when nothing was added. */
export function thinAppend(stroke: InkStroke, p: readonly [number, number], minStep = INK_MIN_STEP): InkStroke {
  const x = norm(p[0])
  const y = norm(p[1])
  if (x === null || y === null) return stroke
  const last = stroke[stroke.length - 1]
  if (last && Math.hypot(x - last[0], y - last[1]) < minStep) return stroke
  return [...stroke, [x, y]]
}

function distToSegment(p: readonly [number, number], a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1])
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

/** Ramer-Douglas-Peucker (iterative, so a 4,096 point stroke cannot overflow the stack). Keeps the first and last point. */
export function simplifyStroke(stroke: readonly (readonly [number, number])[], tolerance = INK_TOLERANCE): InkStroke {
  const pts = clampStroke(stroke)
  if (pts.length <= 2) return pts
  const keep = new Array<boolean>(pts.length).fill(false)
  keep[0] = true
  keep[pts.length - 1] = true
  const stack: Array<[number, number]> = [[0, pts.length - 1]]
  while (stack.length) {
    const [from, to] = stack.pop() as [number, number]
    let far = -1
    let farD = tolerance
    for (let i = from + 1; i < to; i++) {
      const d = distToSegment(pts[i], pts[from], pts[to])
      if (d > farD) {
        farD = d
        far = i
      }
    }
    if (far >= 0) {
      keep[far] = true
      stack.push([from, far], [far, to])
    }
  }
  return pts.filter((_, i) => keep[i])
}

export function countPoints(strokes: readonly (readonly unknown[])[]): number {
  let n = 0
  for (const s of strokes) n += s.length
  return n
}

/** True when the strokes are a valid ink note payload: 1..32 strokes, 1..4096 points in all, every stroke non-empty, every number finite in 0..1. */
export function fitsCaps(strokes: readonly (readonly (readonly [number, number])[])[]): boolean {
  if (strokes.length < 1 || strokes.length > OUTPUT_NOTE_INK_STROKES_MAX) return false
  let points = 0
  for (const s of strokes) {
    if (s.length < 1) return false
    points += s.length
    if (points > OUTPUT_NOTE_INK_POINTS_MAX) return false
    for (const p of s) {
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || p[0] < 0 || p[0] > 1 || p[1] < 0 || p[1] > 1) return false
    }
  }
  return true
}

/** The length of a stroke in fractions of the drawing. */
export function pathLength(stroke: readonly (readonly [number, number])[]): number {
  let n = 0
  for (let i = 1; i < stroke.length; i++) n += Math.hypot(stroke[i][0] - stroke[i - 1][0], stroke[i][1] - stroke[i - 1][1])
  return n
}

/** The bounding box of the strokes in fractions, or null when there is no point. */
export function boundsOf(strokes: readonly (readonly (readonly [number, number])[])[]): SlideBox | null {
  return inkBounds(strokes)
}

/**
 * The strokes a keyboard-placed box makes. Pen: the rectangle outline as one closed 5 point stroke. Highlighter: horizontal
 * strokes across the box, one every highlighter width (`heightPx` is the box's height on screen; when unknown a spacing of
 * 0.03 of the drawing is used), at most INK_BOX_STROKES_MAX, at least one.
 */
export function inkFromBox(box: SlideBox, tool: InkTool, heightPx = 0): InkStroke[] {
  const x1 = norm(box.x)
  const y1 = norm(box.y)
  const x2 = norm(box.x + box.w)
  const y2 = norm(box.y + box.h)
  if (x1 === null || y1 === null || x2 === null || y2 === null) return []
  if (tool === 'pen') {
    return [
      [
        [x1, y1],
        [x2, y1],
        [x2, y2],
        [x1, y2],
        [x1, y1]
      ]
    ]
  }
  const h = y2 - y1
  const raw = heightPx > 0 ? Math.ceil(heightPx / HIGHLIGHTER_PX) : Math.ceil(h / 0.03)
  const count = Math.max(1, Math.min(INK_BOX_STROKES_MAX, raw))
  const out: InkStroke[] = []
  for (let i = 0; i < count; i++) {
    const y = norm(y1 + (h * (i + 0.5)) / count) as number
    out.push([
      [x1, y],
      [x2, y]
    ])
  }
  return out
}

/**
 * The index of the first stroke within `tolerance` of `point`, or -1. `tolerance` is a fraction of the drawing, or one per
 * axis ({ x, y }) because 8 px is a different fraction of the width and of the height.
 */
export function hitStroke(
  strokes: readonly (readonly (readonly [number, number])[])[],
  point: { x: number; y: number },
  tolerance: number | { x: number; y: number }
): number {
  const tx = typeof tolerance === 'number' ? tolerance : tolerance.x
  const ty = typeof tolerance === 'number' ? tolerance : tolerance.y
  if (!(tx > 0) || !(ty > 0) || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return -1
  // Work in tolerance units so that "distance <= 1" is a hit on both axes.
  const P: [number, number] = [point.x / tx, point.y / ty]
  for (let i = 0; i < strokes.length; i++) {
    const s = strokes[i]
    if (s.length === 1) {
      if (Math.hypot(s[0][0] / tx - P[0], s[0][1] / ty - P[1]) <= 1) return i
      continue
    }
    for (let j = 1; j < s.length; j++) {
      const a: [number, number] = [s[j - 1][0] / tx, s[j - 1][1] / ty]
      const b: [number, number] = [s[j][0] / tx, s[j][1] / ty]
      if (distToSegment(P, a, b) <= 1) return i
    }
  }
  return -1
}

const fmt = (n: number): string => String(Math.round(n * SCALE) / SCALE)

/** An SVG path ("M x y L x y ...") for one stroke, built only from finite numbers clamped to 0..1; '' when there is no point. */
export function inkPath(stroke: readonly (readonly [number, number])[]): string {
  const pts = clampStroke(stroke)
  if (!pts.length) return ''
  // A single point draws as a zero-length segment so round caps show a dot.
  const list = pts.length === 1 ? [pts[0], pts[0]] : pts
  return list.map((p, i) => `${i === 0 ? 'M' : 'L'}${fmt(p[0])} ${fmt(p[1])}`).join(' ')
}
