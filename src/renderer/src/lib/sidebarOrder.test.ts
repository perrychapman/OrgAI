import { describe, expect, it } from 'vitest'
import { SIDEBAR_ORDER_KEY, edgeText, moveWithin, moveWithinSubset, movedText, orderProjects, pruneOrder, readSidebarOrder, resolveOrder, sameOrder, writeSidebarOrder } from './sidebarOrder'

const items = (...ids: string[]): { id: string }[] => ids.map((id) => ({ id }))
const ids = (xs: { id: string }[]): string[] => xs.map((x) => x.id)

const mem = (initial?: string): { v?: string; getItem(k: string): string | null; setItem(k: string, v: string): void } => {
  const s: { v?: string; getItem(k: string): string | null; setItem(k: string, v: string): void } = {
    v: initial,
    getItem: () => s.v ?? null,
    setItem: (_k, v) => {
      s.v = v
    }
  }
  return s
}

describe('orderProjects', () => {
  it('puts saved ids first in saved order', () => {
    expect(ids(orderProjects(items('a', 'b', 'c'), ['c', 'a', 'b']))).toEqual(['c', 'a', 'b'])
  })
  it('puts ids that are not saved first, in incoming order', () => {
    expect(ids(orderProjects(items('n1', 'a', 'n2', 'b'), ['b', 'a']))).toEqual(['n1', 'n2', 'b', 'a'])
  })
  it('skips saved ids that are gone and ignores repeats', () => {
    expect(ids(orderProjects(items('a', 'b'), ['x', 'b', 'b', 'a']))).toEqual(['b', 'a'])
  })
  it('keeps incoming order with nothing saved', () => {
    expect(ids(orderProjects(items('z', 'y', 'x'), []))).toEqual(['z', 'y', 'x'])
  })
})

describe('moveWithin', () => {
  it('moves one place and clamps', () => {
    expect(moveWithin(['a', 'b', 'c'], 'c', 1)).toEqual(['a', 'c', 'b'])
    expect(moveWithin(['a', 'b', 'c'], 'a', 9)).toEqual(['b', 'c', 'a'])
    expect(moveWithin(['a', 'b', 'c'], 'c', -4)).toEqual(['c', 'a', 'b'])
  })
  it('returns the same array when nothing changes or the id is missing', () => {
    const o = ['a', 'b']
    expect(moveWithin(o, 'a', 0)).toBe(o)
    expect(moveWithin(o, 'q', 1)).toBe(o)
  })
  it('moves inside a subset and leaves the other slots alone', () => {
    // a1 and a2 are one client; b1 sits between them in the list.
    expect(moveWithinSubset(['a1', 'b1', 'a2'], ['a1', 'a2'], 'a2', 0)).toEqual(['a2', 'b1', 'a1'])
    const o = ['a1', 'b1', 'a2']
    expect(moveWithinSubset(o, ['a1', 'a2'], 'a1', 0)).toBe(o)
  })
})

describe('pruneOrder and resolveOrder', () => {
  it('retains a separate company order across reload and project changes', () => {
    const storage = mem()
    writeSidebarOrder({ v: 1, clients: ['beta', 'acme'], code: [], engagement: ['a'] }, storage)
    const saved = readSidebarOrder(storage)
    expect(resolveOrder(saved, { code: [], engagement: ['b', 'a'], clients: ['acme', 'beta'] }).clients).toEqual(['beta', 'acme'])
    expect(resolveOrder(saved, { code: [], engagement: [], clients: [] }).clients).toEqual([])
  })
  it('drops ids that no longer exist', () => {
    expect(pruneOrder({ v: 1, code: ['a', 'gone', 'b'], engagement: ['gone2'] }, ['a', 'b'])).toEqual({ v: 1, code: ['a', 'b'], engagement: [] })
  })
  it('resolves new projects first and drops the vanished', () => {
    const saved = { v: 1 as const, code: ['b', 'a', 'x'], engagement: [] }
    const out = resolveOrder(saved, { code: ['n', 'a', 'b'], engagement: ['e2', 'e1'] })
    expect(out).toEqual({ v: 1, code: ['n', 'b', 'a'], engagement: ['e2', 'e1'] })
    expect(sameOrder(out, resolveOrder(out, { code: ['a', 'n', 'b'], engagement: ['e1', 'e2'] }))).toBe(true)
  })
})

describe('storage', () => {
  it('round-trips', () => {
    const m = mem()
    writeSidebarOrder({ v: 1, code: ['a'], engagement: ['b', 'c'] }, m)
    expect(readSidebarOrder(m)).toEqual({ v: 1, code: ['a'], engagement: ['b', 'c'] })
    expect(SIDEBAR_ORDER_KEY).toBe('orgai.sidebarOrder')
  })
  it('tolerates junk', () => {
    const empty = { v: 1, code: [], engagement: [] }
    expect(readSidebarOrder(mem('{nope'))).toEqual(empty)
    expect(readSidebarOrder(mem('[1]'))).toEqual(empty)
    expect(readSidebarOrder(mem('{"v":2,"code":["a"]}'))).toEqual(empty)
    expect(readSidebarOrder(mem('{"v":1,"code":["a",3,null,"a"],"engagement":"x"}'))).toEqual({ v: 1, code: ['a'], engagement: [] })
  })
  it('tolerates unavailable storage', () => {
    expect(readSidebarOrder(undefined)).toEqual({ v: 1, code: [], engagement: [] })
    expect(() =>
      writeSidebarOrder(
        { v: 1, code: ['a'], engagement: [] },
        {
          setItem: () => {
            throw new Error('full')
          }
        }
      )
    ).not.toThrow()
    expect(
      readSidebarOrder({
        getItem: () => {
          throw new Error('denied')
        }
      })
    ).toEqual({ v: 1, code: [], engagement: [] })
  })
})

describe('texts', () => {
  it('says where a row went', () => {
    expect(movedText('Quarry', 'up', 2, 4, 'Code projects')).toBe('Moved Quarry up. Position 2 of 4 in Code projects.')
    expect(edgeText('up', 'Acme')).toBe('Already first in Acme.')
    expect(edgeText('down', 'Code projects')).toBe('Already last in Code projects.')
  })
})
