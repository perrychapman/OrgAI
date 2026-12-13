import type { ReactElement } from 'react'
import type { Project, RunSummary } from '@shared/types'
import { EffortReadOnly } from './EffortControl'
import { liveEffort } from '../../lib/runSettings'
// THROWAWAY STUB (f7-messagebox): replaced by f7-selectors' real file; never committed.
export function LiveEffortControl({ run, project }: { run: RunSummary; project: Project; onRunChanged: (run: RunSummary) => void }): ReactElement | null {
  return run.kind === 'work' ? <EffortReadOnly effort={liveEffort(run, project)} /> : null
}
