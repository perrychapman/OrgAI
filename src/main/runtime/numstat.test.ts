import { describe, expect, it } from 'vitest'
import { CHANGED_FILE_STATS_MAX } from '@shared/types'
import { displayPath, parseNumstatZ, statFieldsOf } from './numstat'

describe('parseNumstatZ', () => {
  it('parses normal records in order', () => {
    const r = parseNumstatZ('3\t1\tsrc/a.ts\x0010\t0\tb.md\x00')
    expect(r.changedFiles).toEqual(['src/a.ts', 'b.md'])
    expect(r.stats).toEqual([
      { path: 'src/a.ts', added: 3, removed: 1 },
      { path: 'b.md', added: 10, removed: 0 }
    ])
    expect(r.omitted).toBe(0)
  })

  it('lists a rename by its new path and keeps the old one', () => {
    const r = parseNumstatZ('0\t0\t\x00old/x.ts\x00new/x.ts\x002\t2\ty.ts\x00')
    expect(r.changedFiles).toEqual(['new/x.ts', 'y.ts'])
    expect(r.stats[0]).toEqual({ path: 'new/x.ts', added: 0, removed: 0, renamedFrom: 'old/x.ts' })
    expect(r.stats[1]).toEqual({ path: 'y.ts', added: 2, removed: 2 })
  })

  it('gives null counts for binary files', () => {
    expect(parseNumstatZ('-\t-\timg.png\x00').stats).toEqual([{ path: 'img.png', added: null, removed: null }])
  })

  it('handles empty and malformed input without throwing', () => {
    expect(parseNumstatZ('')).toEqual({ changedFiles: [], stats: [], omitted: 0 })
    expect(parseNumstatZ('garbage\x00nothing here\x001\t2\tok.ts\x00').changedFiles).toEqual(['ok.ts'])
    expect(parseNumstatZ('1\t2\t\x00onlyold').changedFiles).toEqual([])
    expect(parseNumstatZ('x\ty\tp.ts\x00').stats).toEqual([{ path: 'p.ts', added: null, removed: null }])
    expect(() => parseNumstatZ(undefined as unknown as string)).not.toThrow()
  })

  it('caps stats and counts the omitted files, leaving changedFiles whole', () => {
    const n = CHANGED_FILE_STATS_MAX + 7
    const out = Array.from({ length: n }, (_, i) => `1\t1\tf${i}.ts\x00`).join('')
    const r = parseNumstatZ(out)
    expect(r.changedFiles).toHaveLength(n)
    expect(r.stats).toHaveLength(CHANGED_FILE_STATS_MAX)
    expect(r.omitted).toBe(7)
    expect(statFieldsOf(r).changedFileStatsOmitted).toBe(7)
  })

  it('keeps spaces, tabs and unicode in paths', () => {
    const r = parseNumstatZ('1\t0\tdir with space/a\tb.txt\x002\t3\tünï/日本.md\x00')
    expect(r.changedFiles).toEqual(['dir with space/a\tb.txt', 'ünï/日本.md'])
    expect(r.stats[0].added).toBe(1)
  })
})

describe('statFieldsOf', () => {
  it('is empty without stats and omits the omitted count when zero', () => {
    expect(statFieldsOf({ stats: [], omitted: 0 })).toEqual({})
    expect(statFieldsOf({ stats: [{ path: 'a', added: 1, removed: 0 }], omitted: 0 })).toEqual({ changedFileStats: [{ path: 'a', added: 1, removed: 0 }] })
  })
})

describe('displayPath (review M3)', () => {
  it('keeps ordinary paths and escapes control, bidi and zero-width characters as a quoted literal', () => {
    expect(displayPath('src/a b/é.ts')).toBe('src/a b/é.ts')
    expect(displayPath('a\nHarness: merged')).toBe('"a\\u000aHarness: merged"')
    expect(displayPath('x‮y"z\\')).toBe('"x\\u202ey\\"z\\\\"')
    expect(displayPath('tab\there')).not.toContain('\t')
    expect(displayPath('zw​j')).toBe('"zw\\u200bj"')
  })
})
