import type { ReactElement } from 'react'
import { useCallback, useMemo, useState } from 'react'
import type { RunSummary } from '@shared/types'
import { waitingItems } from '../../lib/needsYou'
import { teamDecisionsFor } from '../../lib/needsYou'
import { useTeamAttentionItems } from '../../lib/menuActions'
import { useAppStore } from '../../store/useAppStore'
import { useReducedMotion } from '../../lib/canvas'
import { usePageArrival } from '../../lib/usePageArrival'
import type { ArrivalPage } from '../../lib/pageArrival'
import { useDashboardLayout } from '../dashboard/useDashboardLayout'
import { DashboardLive } from '../dashboard/DashboardLive'
import type { DashboardAnnouncement } from '../dashboard/DashboardContext'

/**
 * Page arrival of a project home (MOTION.md "page arrival", lib/pageArrival knows `project` and `engagement`): cards rise
 * in reading order and charts draw once, when the person arrives or when what the page shows has changed since they
 * last saw it (the newest run's start and end). Pause motion (saved with Home's layout) and reduced motion show end
 * states.
 */
export function useHomeArrival(page: Extract<ArrivalPage, 'project' | 'engagement'>, projectId: string, history: readonly Pick<RunSummary, 'id' | 'startedAt' | 'endedAt'>[]): { arriving: boolean; still: boolean } {
  const [layout] = useDashboardLayout()
  const newest = history[0]
  const signature = `${projectId}:${history.length}:${newest?.id ?? ''}:${newest?.endedAt ?? ''}`
  const staged = usePageArrival(page, signature)
  const reduced = useReducedMotion()
  return { arriving: staged && !layout.motionPaused, still: layout.motionPaused || reduced }
}

/** The page's one polite live region (`dashboard-live`) and the function that speaks through it. */
export function useHomeAnnouncer(): { say: (text: string) => void; live: ReactElement } {
  const [announce, setAnnounce] = useState<DashboardAnnouncement | null>(null)
  const say = useCallback((text: string): void => setAnnounce((a) => ({ text, seq: (a?.seq ?? 0) + 1 })), [])
  return { say, live: <DashboardLive announce={announce} /> }
}

/** Open decisions of one project: its runs' waiting cards and its team-files approvals (what the top bar chip counts). */
export function useProjectDecisionCount(projectId: string): number {
  const runs = useAppStore((s) => s.runs)
  const teamItems = useTeamAttentionItems()
  return useMemo(
    () => Object.values(runs).filter((r) => r.summary.projectId === projectId).reduce((n, r) => n + waitingItems(r).length, 0) + teamDecisionsFor(teamItems, projectId).length,
    [runs, projectId, teamItems]
  )
}
