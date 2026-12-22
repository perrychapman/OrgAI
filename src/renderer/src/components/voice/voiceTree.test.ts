import { describe, expect, it } from 'vitest'
import type { AgentState } from '@shared/types'
import { voiceTree, wirePath } from './voiceTree'

const agent = (id: string, parentId: string | null, startedAt = 0, state: AgentState = 'thinking') =>
  ({ id, parentId, startedAt, state })
const team = [
  agent('lead', null), agent('build', 'lead', 1), agent('review', 'lead', 2),
  agent('test', 'build', 3), agent('package', 'build', 4), agent('notes', 'review', 5), agent('ux', 'review', 6)
]

describe('Voice Assistant team canvas', () => {
  it('keeps a single root centered without invented agents', () => {
    const { branches, hidden, center } = voiceTree(team.slice(0, 1), 'lead', 800, 400)
    expect(branches).toEqual([])
    expect(hidden).toBe(0)
    expect(center.x).toBe(400)
  })
  it.each([[480, 264], [708, 469], [1140, 625]])('routes nested reports outward on a %i by %i stage', (w, h) => {
    const { branches, center, radius, compact } = voiceTree(team, 'lead', w, h)
    expect(branches).toHaveLength(6)
    for (const b of branches) {
      expect(b.from).toBe(team.find(a => a.id === b.id)?.parentId)
      const origin = b.from === 'lead' ? center : branches.find(a => a.id === b.from)!
      expect(Math.abs(b.x - center.x)).toBeGreaterThan(Math.abs(origin.x - center.x))
      expect(b.x - b.width / 2).toBeGreaterThan(0)
      expect(b.x + b.width / 2).toBeLessThan(w)
      expect(b.y).toBeGreaterThan(40)
      expect(b.y).toBeLessThan(h - 60)
      expect(wirePath(origin, b, radius, b.from === 'lead', compact, center)).not.toMatch(/(NaN|Infinity)/)
      for (const other of branches) if (b.id !== other.id) {
        expect(Math.abs(other.x - b.x) >= (b.width + other.width) / 2 || Math.abs(other.y - b.y) >= 89).toBe(true)
      }
    }
  })
  it('keeps a waiting report and its manager in view on a crowded stage', () => {
    const agents = [agent('lead', null), agent('manager', 'lead', 1, 'idle'),
      ...Array.from({ length: 80 }, (_, i) => agent('other-' + i, 'lead', i, 'done')),
      agent('help', 'manager', 4, 'waiting')]
    const { branches, hidden, center, radius, compact } = voiceTree(agents, 'lead', 310, 160)
    expect(branches.map(b => b.id)).toEqual(['manager', 'help'])
    expect(branches.find(b => b.id === 'help')?.from).toBe('manager')
    expect(hidden).toBe(80)
    expect(wirePath(branches[0], branches[1], radius, false, compact, center)).toContain(' Q')
  })
  it('does not create a false connection to the lead for missing or cyclic ancestry', () => {
    const { branches } = voiceTree([agent('lead', null), agent('a', 'b'), agent('b', 'a'), agent('lost', 'missing')], 'lead', 700, 460)
    expect(branches).toHaveLength(3)
    expect(branches.some(b => b.from === 'lead' || b.from === 'missing')).toBe(false)
    expect(branches.filter(b => b.from !== null)).toHaveLength(1)
  })
})
