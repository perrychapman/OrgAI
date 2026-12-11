/**
 * Pure model of the run lanes (Charts.md section 14): bar and pin geometry clamped onto the axis, the legend items and the
 * table view. Lanes are a labelled picture drawn from medians (NEW-FUNCTIONALITY B3), so the table says where a bar sits as
 * a share of the run, not in seconds. There is no "waiting on you" kind (B18): the hatch is "returned nothing".
 */
import type { ChartColumn, ChartRow } from '../usage/ChartTable'
import type { LegendItem } from './legendModel'

export type LaneKind = 'lead' | 'report' | 'wait' | 'none'

export interface LaneBar {
  /** 0..1 of the axis. */
  from: number
  to: number
  kind: LaneKind
}

export interface Lane {
  key: string
  name: string
  mark: { initials: string; hue: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 }
  bars: readonly LaneBar[]
  pins?: readonly { n: number; at: number }[]
}

export interface LaneAxisTick {
  at: number
  label: string
}

export interface RunLanesData {
  lanes: readonly Lane[]
  axis: readonly LaneAxisTick[]
  legend: readonly LaneKind[]
}

export const LANE_KIND_WORD: Record<LaneKind, string> = {
  lead: 'Lead working',
  report: 'Report working',
  wait: 'Lead waiting on reports',
  none: 'Returned nothing'
}

const unit = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0)

/** A bar's place on the lane in percent: clamped to the axis, never inverted; a bar with no finite end is dropped (null). */
export function barGeometry(b: LaneBar): { left: number; width: number; kind: LaneKind } | null {
  if (!Number.isFinite(b.from) || !Number.isFinite(b.to)) return null
  const from = unit(b.from)
  const to = Math.max(from, unit(b.to))
  return { left: round(from * 100), width: round((to - from) * 100), kind: b.kind }
}

/** A pin's place in percent (clamped). */
export const pinLeft = (at: number): number => round(unit(at) * 100)

/** An axis tick's `--at` (0..1): the label is shifted by that share of its own width, so the ends stay inside. */
export const tickAt = (t: LaneAxisTick): number => unit(t.at)

const round = (n: number): number => Math.round(n * 100) / 100

/** The legend row: lead and report are series colours, wait a line, none a hatch. Only the kinds asked for, in the given order. */
export function laneLegendItems(kinds: readonly LaneKind[]): LegendItem[] {
  const seen = new Set<LaneKind>()
  const out: LegendItem[] = []
  for (const k of kinds) {
    if (seen.has(k)) continue
    seen.add(k)
    out.push({
      key: k,
      name: LANE_KIND_WORD[k],
      ...(k === 'lead' ? { color: 'var(--accent-text)' } : k === 'report' ? { color: 'var(--accent)' } : { variant: k === 'wait' ? ('line' as const) : ('hatch' as const) })
    })
  }
  return out
}

const pct = (n: number): string => `${Math.round(unit(n) * 100)}%`

export interface LanesTable {
  caption: string
  columns: ChartColumn[]
  rows: ChartRow[]
}

/** The table alternative: one row per bar with the agent, what it was doing and where it starts and ends as a share of the run. */
export function lanesTable(data: Pick<RunLanesData, 'lanes'>, caption: string): LanesTable {
  const rows: ChartRow[] = []
  for (const lane of data.lanes) {
    lane.bars.forEach((b, i) => {
      const g = barGeometry(b)
      if (!g) return
      const from = unit(b.from)
      const to = Math.max(from, unit(b.to))
      rows.push({
        key: `${lane.key}-${i}`,
        cells: [lane.name, LANE_KIND_WORD[b.kind], pct(from), pct(to)],
        sort: [lane.name, LANE_KIND_WORD[b.kind], from, to],
        data: { kind: b.kind }
      })
    })
  }
  return {
    caption,
    columns: [
      { key: 'agent', label: 'Agent' },
      { key: 'what', label: 'Doing' },
      { key: 'from', label: 'Starts (share of the run)', numeric: true },
      { key: 'to', label: 'Ends (share of the run)', numeric: true }
    ],
    rows
  }
}
