import { describe, expect, it } from 'vitest'
import { foldAtLeast, refoldable } from './liveFold'

const a = (id: string, parentId: string | null = 'root') => ({ id, parentId })
const earlier = (k: string): boolean => k.startsWith('earlier:')

describe('foldAtLeast', () => {
  it('keeps groups of three or more and puts smaller ones back on the chart', () => {
    const r = foldAtLeast({ visibleAgents: [a('root', null)], groups: new Map([['root', [a('x'), a('y')]], ['lead', [a('p'), a('q'), a('r')]]]) }, earlier)
    expect([...r.groups.keys()]).toEqual(['lead'])
    expect(r.visibleAgents.map((v) => v.id)).toEqual(['root', 'x', 'y'])
  })
  it('never unfolds an earlier session', () => {
    const r = foldAtLeast({ visibleAgents: [], groups: new Map([['earlier:1', [a('x')]]]) }, earlier)
    expect([...r.groups.keys()]).toEqual(['earlier:1'])
  })
})

describe('refoldable', () => {
  it('offers Fold N finished for an expanded lead with three settled reports', () => {
    const vis = [a('root', null), a('l'), a('x', 'l'), a('y', 'l'), a('z', 'l'), a('w', 'l')]
    const settled = new Set(['x', 'y', 'z'])
    expect([...refoldable(vis, { l: 123 }, (v) => settled.has(v.id), earlier)]).toEqual([['l', 3]])
    expect(refoldable(vis, { l: 123 }, (v) => v.id === 'x', earlier).size).toBe(0)
    expect(refoldable(vis, { 'earlier:1': true }, () => true, earlier).size).toBe(0)
  })
})
