import { describe, expect, it } from 'vitest'
import { CHANGED_FILE_STATS_MAX } from '@shared/types'
import { mockChangedFileStats, mockWorktreeFileFields } from './mock'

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

describe('mockWorktreeFileFields', () => {
  it('uses the new path of a rename in changedFiles', () => {
    const f = mockWorktreeFileFields(['a.ts', 'src/old.ts => src/new.ts'])
    expect(f.changedFiles).toEqual(['a.ts', 'src/new.ts'])
    expect(f.changedFileStats?.[1]).toMatchObject({ path: 'src/new.ts', renamedFrom: 'src/old.ts' })
    expect(f.changedFileStatsOmitted).toBeUndefined()
  })

  it('leaves stats absent for an empty list', () => {
    const f = mockWorktreeFileFields([])
    expect(f.changedFiles).toEqual([])
    expect('changedFileStats' in f).toBe(false)
  })

  it('caps stats and reports the remainder', () => {
    const files = Array.from({ length: CHANGED_FILE_STATS_MAX + 5 }, (_, i) => `f${i}.ts`)
    const f = mockWorktreeFileFields(files)
    expect(f.changedFiles).toHaveLength(files.length)
    expect(f.changedFileStats).toHaveLength(CHANGED_FILE_STATS_MAX)
    expect(f.changedFileStatsOmitted).toBe(5)
  })
})
