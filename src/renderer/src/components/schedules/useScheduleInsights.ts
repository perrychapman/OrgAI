import { useEffect, useMemo, useState } from 'react'
import type { Schedule, ScheduleCostReport, ScheduleHistoryEntry } from '@shared/types'
import type { RunEstimateFigure } from '../../lib/schedulesBoard'

export type InsightStatus = 'loading' | 'ok' | 'failed'
export interface CostsState {
  status: InsightStatus
  /** Absent while loading, after a failure, or when main answers something that is not a report (unknown). */
  report?: ScheduleCostReport
}
export interface HistoryState {
  status: InsightStatus
  entries?: ScheduleHistoryEntry[]
}

/**
 * The per-run estimate (runInsights.estimate, the median of the project's comparable finished runs) for every schedule that
 * targets a project and has no per-run figure of its own yet: the draft card quoted this estimate, so the schedule created
 * from it shows it too until it has run (lib/schedulesBoard `estimatedCostFigure`). Keyed by schedule id; a schedule with
 * no estimate, a failed read or a Chat target is simply absent (unknown stays unknown).
 */
export function useScheduleEstimates(list: readonly Schedule[] | null, report: ScheduleCostReport | undefined): Record<string, RunEstimateFigure> {
  const [byKey, setByKey] = useState<Record<string, RunEstimateFigure | null>>({})
  // Which (project, team) pairs are needed: team targets with no own per-run figure.
  const needed = useMemo(() => {
    const keys = new Map<string, { projectId: string; team?: 'single' }>()
    if (!list || !report) return keys
    for (const s of list) {
      if (s.target.kind !== 'team') continue
      const own = report.schedules.find((c) => c.scheduleId === s.id)
      if (!own || typeof own.perRunUsd === 'number') continue
      keys.set(`${s.target.projectId}:${s.target.team ?? ''}`, { projectId: s.target.projectId, ...(s.target.team ? { team: s.target.team } : {}) })
    }
    return keys
  }, [list, report])
  const neededKey = [...needed.keys()].sort().join('|')

  useEffect(() => {
    const api = window.orgai.runInsights
    if (!api || typeof api.estimate !== 'function') return
    let live = true
    for (const [key, q] of needed) {
      api.estimate(q).then(
        (e) => {
          const m = e && e.basis === 'history' && e.costUsd && Number.isFinite(e.costUsd.median) && e.costUsd.median > 0 ? e.costUsd.median : null
          if (live) setByKey((b) => ({ ...b, [key]: m === null ? null : { median: m, sampleRuns: e.sampleRuns } }))
        },
        () => live && setByKey((b) => ({ ...b, [key]: null }))
      )
    }
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the pairs needed
  }, [neededKey])

  return useMemo(() => {
    const out: Record<string, RunEstimateFigure> = {}
    if (!list) return out
    for (const s of list) {
      if (s.target.kind !== 'team') continue
      const e = byKey[`${s.target.projectId}:${s.target.team ?? ''}`]
      if (e && needed.has(`${s.target.projectId}:${s.target.team ?? ''}`)) out[s.id] = e
    }
    return out
  }, [list, byKey, needed])
}

/** Changes whenever a schedule's stored figures could have: its last entry, update time, enabled state. */
function signature(list: readonly Schedule[]): string {
  return list.map((s) => `${s.id}:${s.updatedAt}:${s.lastEntry?.at ?? 0}:${s.lastEntry?.outcome ?? ''}:${s.enabled ? 1 : 0}`).join('|')
}

/**
 * Weekly cost figures and the last-runs peek for every schedule (runInsights.scheduleCosts / scheduleHistory). The
 * history call is a peek: it never clears the unread count. A rejected call is "failed", an answer of another shape
 * is treated as unknown (no report / no entries), never as zero.
 */
export function useScheduleInsights(list: readonly Schedule[] | null): { costs: CostsState; histories: Record<string, HistoryState> } {
  const [costs, setCosts] = useState<CostsState>({ status: 'loading' })
  const [histories, setHistories] = useState<Record<string, HistoryState>>({})
  const sig = useMemo(() => (list ? signature(list) : null), [list])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- recomputed only when the signature changes
  const ids = useMemo(() => (list ? list.map((s) => s.id) : []), [sig])

  useEffect(() => {
    if (sig === null) return
    let live = true
    const api = window.orgai.runInsights
    if (!api || typeof api.scheduleCosts !== 'function') {
      setCosts({ status: 'failed' })
      return
    }
    api.scheduleCosts().then(
      (r) => {
        if (!live) return
        const ok = !!r && typeof r === 'object' && Array.isArray((r as ScheduleCostReport).schedules)
        setCosts({ status: 'ok', report: ok ? r : undefined })
      },
      () => live && setCosts((c) => (c.report ? c : { status: 'failed' }))
    )
    return () => {
      live = false
    }
  }, [sig])

  useEffect(() => {
    if (sig === null) return
    let live = true
    const api = window.orgai.runInsights
    for (const id of ids) {
      if (!api || typeof api.scheduleHistory !== 'function') {
        setHistories((h) => ({ ...h, [id]: { status: 'failed' } }))
        continue
      }
      api.scheduleHistory(id).then(
        (e) => live && setHistories((h) => ({ ...h, [id]: { status: 'ok', entries: Array.isArray(e) ? e : undefined } })),
        () => live && setHistories((h) => (h[id]?.entries ? h : { ...h, [id]: { status: 'failed' } }))
      )
    }
    return () => {
      live = false
    }
  }, [sig, ids])

  return { costs, histories }
}
