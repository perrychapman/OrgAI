import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ConnectorInfo, McpLibraryInfo, SkillLibraryInfo } from '@shared/types'
import { libraryItems, type LibraryItem } from '../../lib/scheduleLibrary'

export interface ScheduleLibraryState {
  /** null until the first read; an empty list is a real empty library. */
  items: LibraryItem[] | null
  failed: boolean
  reload: () => void
}

/**
 * The app-wide library for `Schedule.uses`: read-only list channels (skillLibrary, mcpLibrary, connectors), refreshed on
 * their change pushes. A failed read keeps what was there and says so; it never writes anything.
 */
export function useScheduleLibrary(): ScheduleLibraryState {
  const [raw, setRaw] = useState<{ skills: SkillLibraryInfo[] | null; mcp: McpLibraryInfo[] | null; connectors: ConnectorInfo[] | null } | null>(null)
  const [failed, setFailed] = useState(false)
  const [seq, setSeq] = useState(0)
  const reload = useCallback(() => setSeq((n) => n + 1), [])

  useEffect(() => {
    let live = true
    const api = window.orgai
    const safe = <T,>(p: (() => Promise<T>) | undefined): Promise<T | null> => (typeof p === 'function' ? p().catch(() => null) : Promise.resolve(null))
    void Promise.all([safe(() => api.skillLibrary.list()), safe(() => api.mcpLibrary.list()), safe(() => api.connectors.list())]).then(([skills, mcp, connectors]) => {
      if (!live) return
      const ok = Array.isArray(skills) && Array.isArray(mcp)
      setFailed(!ok)
      setRaw((cur) => (ok || !cur ? { skills: Array.isArray(skills) ? skills : null, mcp: Array.isArray(mcp) ? mcp : null, connectors: Array.isArray(connectors) ? connectors : null } : cur))
    })
    return () => {
      live = false
    }
  }, [seq])

  useEffect(() => {
    const offs: (() => void)[] = []
    try {
      offs.push(window.orgai.onMcpLibraryChanged(() => reload()))
      offs.push(window.orgai.onSkillLibraryChanged(() => reload()))
    } catch {
      /* an older preload: the list refreshes when the pop-up opens */
    }
    return () => offs.forEach((off) => off())
  }, [reload])

  const items = useMemo(() => (raw ? libraryItems(raw) : null), [raw])
  return { items, failed, reload }
}
