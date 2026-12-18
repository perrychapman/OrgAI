import { describe, expect, it } from 'vitest'
import { CLIENT_GROUPS_KEY, groupProjects, readCollapsedClients, writeCollapsedClients } from './clientGroups'

const eng = (id: string, client?: string): { id: string; kind: string; client?: string } => ({ id, kind: 'engagement', client })

describe('groupProjects', () => {
  it('keeps company order independent of new engagements and preserves each group’s rows', () => {
    const list = [eng('new', 'ACME'), eng('a', 'Acme'), eng('b', 'Beta'), eng('c', 'New')]
    const result = groupProjects(list, ['gone', 'beta', 'acme'])
    expect(result.engagement.groups.map((g) => g.items.map((p) => p.id))).toEqual([['b'], ['new', 'a'], ['c']])
  })
  it('splits code from engagements and keeps input order', () => {
    const g = groupProjects([{ id: 'c1' }, eng('a', 'Acme'), { id: 'c2' }, eng('b', 'Acme')])
    expect(g.code.map((x) => x.id)).toEqual(['c1', 'c2'])
    expect(g.engagement.items.map((x) => x.id)).toEqual(['a', 'b'])
  })
  it('shows client sub-groups only with two or more clients', () => {
    expect(groupProjects([eng('a', 'Acme'), { id: 'code' }]).engagement.showClients).toBe(false)
    expect(groupProjects([eng('a', 'Acme'), eng('n')]).engagement.showClients).toBe(false)
    const two = groupProjects([eng('a', 'Acme'), eng('n'), eng('b', 'Globex'), eng('c', 'ACME')])
    expect(two.engagement.showClients).toBe(true)
    expect(two.engagement.groups.map((x) => [x.label, x.items.map((i) => i.id)])).toEqual([
      ['Acme', ['a', 'c']],
      ['Globex', ['b']],
      ['Other', ['n']]
    ])
  })
  it('is empty for no projects', () => {
    const g = groupProjects([])
    expect(g.code).toEqual([])
    expect(g.engagement).toEqual({ items: [], showClients: false, groups: [] })
  })
})

describe('collapsed state', () => {
  const mem = (initial?: string): { getItem(k: string): string | null; setItem(k: string, v: string): void; v?: string } => {
    const s: { v?: string; getItem(k: string): string | null; setItem(k: string, v: string): void } = {
      v: initial,
      getItem: () => s.v ?? null,
      setItem: (_k, v) => {
        s.v = v
      }
    }
    return s
  }
  it('round-trips and tolerates junk', () => {
    const m = mem()
    writeCollapsedClients(new Set(['acme']), m)
    expect(m.v).toBe(JSON.stringify(['acme']))
    expect([...readCollapsedClients(m)]).toEqual(['acme'])
    expect(readCollapsedClients(mem('{nope')).size).toBe(0)
    expect(readCollapsedClients(mem('{"a":1}')).size).toBe(0)
    expect([...readCollapsedClients(mem('["a",3,null]'))]).toEqual(['a'])
    expect(CLIENT_GROUPS_KEY).toBe('orgai.sidebarClientGroups')
  })
})
