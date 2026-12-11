import { describe, expect, it } from 'vitest'
import { drawingEdgeIds, LINE_DRAW_MAX } from './lineDraw'

const edges = [
  { id: 'a-b', target: 'b' },
  { id: 'a-c', target: 'c' },
  { id: 'b-d', target: 'd' }
]

describe('drawingEdgeIds', () => {
  it('draws only lines whose target is new', () => {
    expect([...drawingEdgeIds(edges, (id) => id === 'c')]).toEqual(['a-c'])
  })
  it('draws nothing when no node is new (remount, layout switch, fold)', () => {
    expect(drawingEdgeIds(edges, () => false).size).toBe(0)
  })
  it('draws nothing under reduced motion', () => {
    expect(drawingEdgeIds(edges, () => true, { reduced: true }).size).toBe(0)
  })
  it('caps a burst', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `e${i}`, target: `n${i}` }))
    expect(drawingEdgeIds(many, () => true).size).toBe(LINE_DRAW_MAX)
    expect(drawingEdgeIds(many, () => true, { max: 3 }).size).toBe(3)
  })
})
