import { describe, expect, it } from 'vitest'
import { mockChangedFileStats } from './mock'

describe('mockChangedFileStats', () => {
  it('returns one deterministic entry per file, in order', () => {
    const files = ['src/a.ts', 'src/b.ts']
    const stats = mockChangedFileStats(files)
    expect(stats.map((s) => s.path)).toEqual(files)
    expect(stats).toEqual(mockChangedFileStats(files))
    for (const s of stats) {
      expect(typeof s.added).toBe('number')
      expect(typeof s.removed).toBe('number')
    }
  })

  it('marks binaries with null counts and renames with renamedFrom', () => {
    const [bin, ren] = mockChangedFileStats(['assets/logo.png', 'src/old.ts => src/new.ts'])
    expect(bin).toEqual({ path: 'assets/logo.png', added: null, removed: null })
    expect(ren.path).toBe('src/new.ts')
    expect(ren.renamedFrom).toBe('src/old.ts')
  })
})
