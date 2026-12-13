import type { ReactElement } from 'react'
import { useMemo } from 'react'
import { useAppStore } from '../../store/useAppStore'
import { agentLabel } from '../../lib/agentTree'
import { changedFileRows } from '../../lib/liveFiles'
import { showHidden } from '../../lib/hiddenChars'

/**
 * "Changed in the repository" (RunTabs.md D, N1; F5 A12): every file the run's isolated reports changed, with line counts
 * from the integrator's numstat ("+6 −6"; none for a binary file) and "Renamed from <old>". Paths and agent names are
 * git's and the agents' text: plain text, never opened or resolved, with hidden and bidi characters made visible.
 * Hidden when nothing changed (an engagement run).
 */
export function ChangedFiles({ runId }: { runId: string }): ReactElement | null {
  const agents = useAppStore((s) => s.runs[runId]?.agents)
  const rows = useMemo(() => changedFileRows(Object.values(agents ?? {}).map((a) => ({ name: agentLabel(a), worktree: a.worktree }))), [agents])
  if (rows.files.length === 0) return null
  const n = rows.files.length + rows.omitted
  return (
    <section className="live-group" aria-labelledby={`changed-${runId}`} data-testid="run-changed-files">
      <h3 className="live-group-head" id={`changed-${runId}`}>
        Changed in the repository <span className="live-group-count">{n} {n === 1 ? 'file' : 'files'}</span>
      </h3>
      <ul className="live-rows">
        {rows.files.map((f, i) => {
          const path = showHidden(f.path)
          const agent = showHidden(f.agent)
          return (
            <li key={`${i}:${f.agent}/${f.path}`} className="live-row" data-testid="run-changed-file">
              <span className="live-row-main">
                <span className="live-row-title mono" title={path}>
                  {path}
                </span>
                <span className="live-row-meta">{f.renamedFrom ? `Renamed from ${showHidden(f.renamedFrom)} · ${agent}` : `Changed · ${agent}`}</span>
              </span>
              {f.counts && <span className="live-row-end mono">{f.counts}</span>}
            </li>
          )
        })}
      </ul>
      {rows.omitted > 0 && <p className="panel-note">{rows.omitted} more not listed.</p>}
    </section>
  )
}
