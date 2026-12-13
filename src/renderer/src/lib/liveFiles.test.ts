import { describe, expect, it } from 'vitest'
import type { WorktreeInfo } from '@shared/types'
import { changedFileRows, countsText } from './liveFiles'

const wt = (extra: Partial<WorktreeInfo>): WorktreeInfo => ({ path: '/w', branch: 'b', status: 'merged', ...extra }) as WorktreeInfo

describe('changed files', () => {
  it('reads counts, renames and binary files', () => {
    const r = changedFileRows([
      { name: 'Implementer', worktree: wt({ changedFileStats: [{ path: 'a.ts', added: 6, removed: 6 }, { path: 'img.png', added: null, removed: null }, { path: 'new.ts', added: 1, removed: 0, renamedFrom: 'old.ts' }], changedFileStatsOmitted: 2 }) },
      { name: 'Tester', worktree: wt({ changedFiles: ['t.ts'] }) },
      { name: 'Root' }
    ])
    expect(r.files.map((f) => [f.path, f.counts, f.renamedFrom ?? ''])).toEqual([
      ['a.ts', '+6 −6', ''],
      ['img.png', null, ''],
      ['new.ts', '+1 −0', 'old.ts'],
      ['t.ts', null, '']
    ])
    expect(r.omitted).toBe(2)
  })
  it('shows no counts when either side is unknown', () => {
    expect(countsText(null, 3)).toBeNull()
  })
})
