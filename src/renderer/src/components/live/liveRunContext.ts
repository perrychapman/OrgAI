import { createContext, useContext } from 'react'
import type { FinishedGroup } from '../FinishedList'

/**
 * What the run view hands the panel's tabs that the store does not hold: opening the one-agent view (the Agents tab's
 * "Open agent view") and the selected "+ N finished" group (its reports listed in the Agents tab). Absent outside the
 * run view (Chat), where the tabs draw without them.
 */
export interface LiveRunContextValue {
  openAgentView?: (agentId: string) => void
  finished?: FinishedGroup
}

export const LiveRunContext = createContext<LiveRunContextValue>({})

export function useLiveRun(): LiveRunContextValue {
  return useContext(LiveRunContext)
}
