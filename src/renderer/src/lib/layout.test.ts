import { describe, expect, it } from 'vitest'
import type { AgentState } from '@shared/types'
import { acyclicParents, formatElapsed, initials, layoutCanvas, radialLayout, treeLayout, usesVolumeLayout } from './layout'

describe('usesVolumeLayout', () => {
  const agent = (id: string, parentId: string | null, state: AgentState = 'thinking') => ({ id, parentId, state })

  it('restores cards below nine active agents even with finished, failed and idle agents still visible', () => {
    const team = [agent('root', null, 'delegating'), ...Array.from({ length: 8 }, (_, i) => agent(String(i), 'root'))]
    team.push(agent('failed', 'root', 'error'), agent('idle', 'root', 'idle'))
    expect(usesVolumeLayout(team)).toBe(true)
    team[1].state = 'done'
    expect(usesVolumeLayout(team)).toBe(false)
    expect(usesVolumeLayout(team.map((a) => ({ ...a, state: 'done' })))).toBe(false)
  })

  it('counts five active descendants through finished ancestors and ignores history under the same lead', () => {
    const team = [
      agent('root', null), agent('lead', 'root', 'done'), agent('middle', 'lead', 'done'),
      agent('a', 'lead', 'starting'), agent('b', 'lead', 'tool'), agent('c', 'middle', 'delegating'),
      agent('d', 'middle', 'thinking'), agent('e', 'middle', 'waiting')
    ]
    expect(usesVolumeLayout(team)).toBe(true)
    team[3].state = 'done'
    expect(usesVolumeLayout(team)).toBe(false)
  })
})

describe('initials', () => {
  it('uses the first letters of the first two words', () => {
    expect(initials('Code reviewer')).toBe('CR')
    expect(initials('frontend-dev')).toBe('FD')
    expect(initials('orchestrator')).toBe('OR')
    expect(initials('')).toBe('?')
  })

  it('keeps the default when nothing collides', () => {
    expect(initials('Reviewer', ['Writer'])).toBe('RE')
  })

  it('takes a later letter of the slug on a collision', () => {
    const names = ['Reviewer', 'Researcher']
    expect(initials('Reviewer', names)).toBe('RV')
    expect(initials('Researcher', names)).toBe('RS')
  })

  it('never collides with a third role', () => {
    const names = ['Reviewer', 'Researcher', 'Release']
    const out = names.map((n) => initials(n, names))
    expect(new Set(out).size).toBe(3)
  })
})

const item = (id: string, parentId: string | null) => ({ id, parentId, width: 100, height: 50 })

describe('treeLayout', () => {
  it('lays out a tree', () => {
    const pos = treeLayout([item('a', null), item('b', 'a'), item('c', 'a')])
    expect(pos.b.y).toBeGreaterThan(pos.a.y)
    expect(pos.b.x).not.toBe(pos.c.x)
  })

  it('survives a cyclic reportsTo graph', () => {
    const items = [item('root', null), item('a', 'b'), item('b', 'a'), item('c', 'c')]
    const pos = treeLayout(items)
    expect(Object.keys(pos).sort()).toEqual(['a', 'b', 'c', 'root'])
    for (const p of Object.values(pos)) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true)
  })

  it('drops unknown parents and keeps valid ones', () => {
    const parents = acyclicParents([item('r', null), item('a', 'r'), item('b', 'ghost')])
    expect(parents.get('a')).toBe('r')
    expect(parents.has('b')).toBe(false)
  })
})

describe('radialLayout', () => {
  const W = 160
  const H = 40
  const n = (id: string, parentId: string | null) => ({ id, parentId, width: W, height: H })
  const centreOf = (p: { x: number; y: number }) => ({ x: p.x + W / 2, y: p.y + H / 2 })
  const tree = [n('r', null), n('a', 'r'), n('b', 'r'), n('c', 'r'), n('a1', 'a'), n('a2', 'a'), n('b1', 'b')]

  it('handles empty and single inputs', () => {
    expect(radialLayout([])).toEqual({ positions: {}, rings: { cx: 0, cy: 0, radii: [] } })
    const one = radialLayout([n('r', null)])
    expect(centreOf(one.positions.r)).toEqual({ x: 0, y: 0 })
    expect(one.rings?.radii).toEqual([])
  })

  it('puts the root at the centre and each depth on its ring', () => {
    const out = radialLayout(tree, { ringStep: 200 })
    expect(centreOf(out.positions.r)).toEqual({ x: 0, y: 0 })
    const depth: Record<string, number> = { a: 1, b: 1, c: 1, a1: 2, a2: 2, b1: 2 }
    expect(out.rings?.radii.length).toBe(2)
    for (const [id, d] of Object.entries(depth)) {
      const c = centreOf(out.positions[id])
      expect(Math.abs(Math.hypot(c.x, c.y) - (out.rings?.radii[d - 1] ?? -1))).toBeLessThan(1)
    }
    expect(out.rings!.radii[1] - out.rings!.radii[0]).toBeGreaterThanOrEqual(200)
  })

  it('starts at 12 o clock and runs clockwise in input order', () => {
    const out = radialLayout([n('r', null), n('a', 'r'), n('b', 'r'), n('c', 'r'), n('d', 'r')])
    const a = centreOf(out.positions.a)
    const b = centreOf(out.positions.b)
    expect(a.y).toBeLessThan(0)
    expect(a.x).toBeGreaterThan(0)
    expect(b.x).toBeGreaterThan(0)
    expect(b.y).toBeGreaterThan(0)
  })

  it('keeps children inside their parent sector', () => {
    const out = radialLayout(tree)
    const ang = (id: string): number => {
      const c = centreOf(out.positions[id])
      return (Math.atan2(c.x, -c.y) + 2 * Math.PI) % (2 * Math.PI)
    }
    // a owns 2 of 4 leaves: [0, PI).
    expect(ang('a1')).toBeLessThan(Math.PI)
    expect(ang('a2')).toBeLessThan(Math.PI)
    expect(ang('b1')).toBeGreaterThan(ang('a2'))
  })

  it('never overlaps nodes on a full ring', () => {
    const kids = Array.from({ length: 24 }, (_, i) => n(`k${i}`, 'r'))
    const out = radialLayout([n('r', null), ...kids])
    for (let i = 0; i < kids.length; i++) {
      for (let j = i + 1; j < kids.length; j++) {
        const p = out.positions[kids[i].id]
        const q = out.positions[kids[j].id]
        const apart = Math.abs(p.x - q.x) >= W || Math.abs(p.y - q.y) >= H
        expect(apart).toBe(true)
      }
    }
  })

  it('treats extra roots as children of the first and survives cycles', () => {
    const out = radialLayout([n('r', null), n('s', null), n('x', 'y'), n('y', 'x')])
    const c = centreOf(out.positions.s)
    expect(Math.hypot(c.x, c.y)).toBeGreaterThan(0)
    expect(Object.keys(out.positions).sort()).toEqual(['r', 's', 'x', 'y'])
  })
})

describe('layoutCanvas', () => {
  it('puts a child right of its parent in left to right', () => {
    const items = [{ id: 'r', parentId: null, width: 100, height: 40 }, { id: 'a', parentId: 'r', width: 100, height: 40 }]
    const out = layoutCanvas('left-right', items)
    expect(out.positions.a.x).toBeGreaterThan(out.positions.r.x + 100)
    expect(out.rings).toBeUndefined()
  })
  it('returns rings for radial', () => {
    const items = [{ id: 'r', parentId: null, width: 100, height: 40 }, { id: 'a', parentId: 'r', width: 100, height: 40 }]
    expect(layoutCanvas('radial', items, { ringStep: 300 }).rings?.radii).toEqual([300])
  })
})

describe('honeycomb layout', () => {
  const hex = { width: 120, height: 104, gap: 12 }
  const tile = (id: string, parentId: string | null) => ({ id, parentId, width: 120, height: 104 })
  const run = (items: ReturnType<typeof tile>[]) => layoutCanvas('radial', items, { ringStep: 116, honeycomb: hex })
  const centre = (out: ReturnType<typeof run>, id: string) => ({ x: out.positions[id].x + 60, y: out.positions[id].y + 52 })
  const tree = (n: number) => [tile('r', null), ...Array.from({ length: n }, (_, i) => tile(`c${i}`, 'r'))]

  it('puts the root on cell (0, 0) and returns no rings', () => {
    const out = run(tree(3))
    expect(centre(out, 'r')).toEqual({ x: 0, y: 0 })
    expect(out.rings).toBeUndefined()
  })
  it('puts a node with six reports on the six neighbour cells', () => {
    const out = run(tree(6))
    const cells = new Set<string>()
    for (let i = 0; i < 6; i++) {
      const c = centre(out, `c${i}`)
      expect(Math.hypot(c.x, c.y)).toBeCloseTo(116, 0)
      cells.add(`${Math.round(c.x)},${Math.round(c.y)}`)
    }
    expect(cells.size).toBe(6)
  })
  it('never shares a cell and keeps every centre on the lattice', () => {
    const items = [tile('r', null)]
    for (let i = 0; i < 5; i++) {
      items.push(tile(`a${i}`, 'r'))
      for (let j = 0; j < 4; j++) items.push(tile(`b${i}${j}`, `a${i}`))
    }
    const out = run(items)
    const seen = new Set<string>()
    const dx = 0.75 * 120 + 12 * Math.cos(Math.PI / 6)
    for (const it of items) {
      const c = centre(out, it.id)
      const col = Math.round(c.x / dx)
      const y = c.y - (Math.abs(col) % 2 === 1 ? 58 : 0)
      expect(Math.abs(c.x - col * dx)).toBeLessThan(1e-6)
      expect(Math.abs(y / 116 - Math.round(y / 116))).toBeLessThan(1e-6)
      const key = `${col},${Math.round(y / 116)}`
      expect(seen.has(key)).toBe(false)
      seen.add(key)
    }
    expect(seen.size).toBe(items.length)
  })
  it('is stable across calls', () => {
    expect(run(tree(9))).toEqual(run(tree(9)))
  })
})

describe('formatElapsed', () => {
  it('shows nothing for a missing start, never a time since the epoch', () => {
    expect(formatElapsed(0)).toBe('')
    expect(formatElapsed(0, 5000)).toBe('')
    expect(formatElapsed(Number.NaN)).toBe('')
    expect(formatElapsed(-5)).toBe('')
  })
  it('formats a real span and rejects an end before the start', () => {
    expect(formatElapsed(1000, 6000)).toBe('5s')
    expect(formatElapsed(1000, 1000 + 125_000)).toBe('2m 5s')
    expect(formatElapsed(1000, 1000 + 3_700_000)).toBe('1h 1m')
    expect(formatElapsed(9000, 1000)).toBe('')
  })
})
