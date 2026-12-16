/**
 * The Files tab's "Changed in the repository" rows (RunTabs.md D, N1) from each report's worktree (F5 A12:
 * `changedFileStats` with null counts for a binary file, `changedFileStatsOmitted`; `changedFiles` names when no stats).
 * Pure.
 */
import type { WorktreeInfo } from '@shared/types'

export interface ChangedFileRow {
  path: string
  agent: string
  renamedFrom?: string
  /** "+6 −6"; null for a binary file or when only the name is known. */
  counts: string | null
}

export function countsText(added: number | null, removed: number | null): string | null {
  if (added === null || removed === null) return null
  return `+${added} −${removed}`
}

export function changedFileRows(agents: readonly { name: string; worktree?: WorktreeInfo }[]): { files: ChangedFileRow[]; omitted: number } {
  const files: ChangedFileRow[] = []
  let omitted = 0
  for (const a of agents) {
    const wt = a.worktree
    if (!wt) continue
    if (wt.changedFileStats && wt.changedFileStats.length > 0) {
      for (const f of wt.changedFileStats) files.push({ path: f.path, agent: a.name, ...(f.renamedFrom ? { renamedFrom: f.renamedFrom } : {}), counts: countsText(f.added, f.removed) })
      omitted += wt.changedFileStatsOmitted ?? 0
    } else {
      for (const p of wt.changedFiles ?? []) files.push({ path: p, agent: a.name, counts: null })
    }
  }
  return { files, omitted }
}
