/**
 * Pure decisions behind the chart kit's figure parts (StatTile, Sparkline, HeroTile, Meter, RankedBars, OutcomeStrip;
 * docs/design/app-design-system/pages/Charts.md sections 4, 5, 7, 8, 10, 13). No DOM and no React so the tests pin them.
 */
import { NOT_PRICED } from '@shared/view/costFormat'
import { barFraction } from '../../lib/usageCharts'
import { scrubSlot, sparkShape, sparkXY, type SparkPoint } from '../../lib/usageDashboard'
import type { ChartColumn, ChartRow } from '../usage/ChartTable'

// ---------- Sparkline ----------

/** The Sparkline's viewBox: 100 wide, 28 high; y runs from 27 (low) to 3 (high). */
export const SPARK_W = 100
export const SPARK_H = 28
const SPARK_BASE = 27
const SPARK_SPAN = 24

export interface SparkPlot {
  /** SVG polyline `points` strings, one per run of drawable buckets. */
  lines: string[]
  /** Closed area paths (`d`), one per line, down to the baseline. */
  areas: string[]
  hollow: { x: number; y: number }[]
  partial: { x: number; y: number }[]
  last: { x: number; y: number } | null
}

const r1 = (n: number): number => Math.round(n * 10) / 10
/** `sparkShape` works in a 0..28 box from zero; the board's box keeps 1 unit under the baseline and 3 above the top. */
const remapY = (y: number): number => r1(SPARK_BASE - ((SPARK_H - y) * SPARK_SPAN) / SPARK_H)

/** Geometry in the 100 by 28 box, or null when fewer than two buckets carry a value (nothing is drawn). */
export function sparkPlot(points: readonly SparkPoint[]): SparkPlot | null {
  const s = sparkShape(points, SPARK_W, SPARK_H, 0)
  if (!s) return null
  const lines = s.lines.map((l) =>
    l
      .trim()
      .split(/\s+/)
      .map((p) => {
        const [x, y] = p.split(',')
        return `${x},${remapY(Number(y))}`
      })
      .join(' ')
  )
  const areas = lines.flatMap((l) => {
    const pts = l.split(' ')
    if (pts.length < 2) return []
    const first = pts[0].split(',')[0]
    const last = pts[pts.length - 1].split(',')[0]
    return [`M${first},${SPARK_BASE} L${pts.join(' L')} L${last},${SPARK_BASE} Z`]
  })
  const m = (p: { x: number; y: number }): { x: number; y: number } => ({ x: p.x, y: remapY(p.y) })
  return { lines, areas, hollow: s.hollow.map(m), partial: s.partial.map(m), last: s.last ? m(s.last) : null }
}

/** `bottom` of a dot at box y, as a percent of the sparkline's height. */
export function dotBottomPercent(y: number): number {
  return r1(((SPARK_H - y) / SPARK_H) * 100)
}

/** `left` of a dot at box x, as a percent of the sparkline's width. */
export function dotLeftPercent(x: number): number {
  return r1((x / SPARK_W) * 100)
}

/** The scrub dot for slot `i` in the same box, or null. */
export function scrubDot(points: readonly SparkPoint[], i: number): { x: number; y: number } | null {
  const p = sparkXY(points, i, SPARK_W, SPARK_H, 0)
  return p ? { x: p.x, y: remapY(p.y) } : null
}

/** The slot a pointer at `frac` (0..1 across the sparkline) reads, or null. Reports only a change from `prev`. */
export function scrubChange(frac: number, count: number, prev: number | null): { next: number | null } | null {
  const next = scrubSlot(frac, count)
  return next === prev ? null : { next }
}

// ---------- Meter ----------

export type MeterLevelProp = 'auto' | '' | 'warn' | 'over'
export type MeterLevelName = '' | 'warn' | 'over'

/** 'auto' warns at 80% and is over at 100%; an explicit level wins. Unknown never warns. */
export function meterLevel(value: number | null, level: MeterLevelProp = 'auto'): MeterLevelName {
  if (level !== 'auto') return level
  if (value === null || !Number.isFinite(value)) return ''
  if (value >= 1) return 'over'
  if (value >= 0.8) return 'warn'
  return ''
}

/** Fill width in percent (over 100% fills 100%, below 0 is 0), or null for an unknown value (no fill at all). */
export function meterFill(value: number | null): number | null {
  if (value === null || !Number.isFinite(value)) return null
  return Math.min(100, Math.max(0, value * 100))
}

/** `aria-valuenow`: 0..100, rounded; null for unknown (the attribute is left out). */
export function meterNow(value: number | null): number | null {
  const f = meterFill(value)
  return f === null ? null : Math.round(f)
}

/** The step the person is on: the one after the done ones, capped at the total. */
export function stepNumber(done: number, total: number): number {
  return Math.min(Math.max(1, Math.floor(done) + 1), Math.max(1, Math.floor(total)))
}

export function stepsText(done: number, total: number): string {
  return `Step ${stepNumber(done, total)} of ${Math.max(1, Math.floor(total))}`
}

/** Per-step state: done before `done`, the current one, then waiting. All done leaves no current step. */
export function stepStates(done: number, total: number): ('done' | 'now' | 'wait')[] {
  const t = Math.max(0, Math.floor(total))
  const d = Math.min(Math.max(0, Math.floor(done)), t)
  return Array.from({ length: t }, (_, i) => (i < d ? 'done' : i === d ? 'now' : 'wait'))
}

// ---------- RankedBars ----------

export interface RankRowLike {
  key: string
  name: string
  value: unknown
  share: number
  series?: number
  state?: 'known' | 'partial' | 'unknown'
  level?: '' | 'warn' | 'over'
  note?: string
}

/** Meter width in percent: share of the largest, at least 2% above 0, and 0 for an unknown row (never a $0 bar). */
export function rankWidth(share: number, state: 'known' | 'partial' | 'unknown' = 'known'): number {
  if (state === 'unknown') return 0
  return Math.round(barFraction(share, 1) * 1000) / 10
}

/** "42% of the largest", "the largest", or "no bar" for unknown. Said in words in the sr-only part of a row. */
export function rankShareText(share: number, state: 'known' | 'partial' | 'unknown' = 'known'): string {
  if (state === 'unknown') return ''
  const pct = Math.round(Math.min(1, Math.max(0, share)) * 100)
  return pct >= 100 ? 'the largest' : `${pct}% of the largest`
}

/** Window the rows: the first `limit` unless expanded. `hidden` is how many "Show N more" would reveal. */
export function windowRows<T>(rows: readonly T[], limit: number, expanded: boolean): { shown: T[]; hidden: number } {
  const n = Math.max(1, Math.floor(limit))
  if (expanded || rows.length <= n) return { shown: [...rows], hidden: 0 }
  return { shown: rows.slice(0, n), hidden: rows.length - n }
}

/**
 * The table alternative of a ranked list, shaped for ChartTable. Unknown rows sort last and read "Not priced" when the
 * caller's value is not text.
 */
export function rankedTable(
  rows: readonly RankRowLike[],
  caption?: string
): { caption?: string; columns: ChartColumn[]; rows: ChartRow[] } {
  const columns: ChartColumn[] = [
    { key: 'name', label: 'Name' },
    { key: 'value', label: 'Value', numeric: true },
    { key: 'share', label: 'Share of the largest', numeric: true }
  ]
  const out: ChartRow[] = rows.map((r) => {
    const unknown = r.state === 'unknown'
    const share = unknown ? null : Math.round(Math.min(1, Math.max(0, r.share)) * 100)
    const value = unknown && (r.value === null || r.value === undefined || r.value === '') ? NOT_PRICED : r.value
    return {
      key: r.key,
      cells: [r.note ? `${r.name} (${r.note})` : r.name, value as ChartRow['cells'][number], share === null ? '—' : `${share}%`],
      data: r.state ? { state: r.state } : undefined,
      sort: [r.name, unknown ? null : r.share, share]
    }
  })
  return caption ? { caption, columns, rows: out } : { columns, rows: out }
}

// ---------- OutcomeStrip ----------

export type OutcomeMark = 'done' | 'failed' | 'stopped' | 'running'

/**
 * "Last 10 runs: 8 finished, 1 failed, 1 stopped" for a caller that has no sentence of its own. Zero counts are left
 * out; `more` runs beyond the marks are mentioned, not counted by outcome.
 */
export function outcomeLabel(marks: readonly OutcomeMark[], more = 0): string {
  const n = marks.length
  if (n === 0 && !(more > 0)) return 'No runs yet'
  const count = (m: OutcomeMark): number => marks.filter((x) => x === m).length
  const parts: string[] = []
  const done = count('done')
  const failed = count('failed')
  const stopped = count('stopped')
  const running = count('running')
  if (done) parts.push(`${done} finished`)
  if (failed) parts.push(`${failed} failed`)
  if (stopped) parts.push(`${stopped} stopped`)
  if (running) parts.push(`${running} running`)
  const head = n === 1 ? 'Last run' : `Last ${n} runs`
  const tail = more > 0 ? `, and ${more} earlier` : ''
  return `${head}: ${parts.join(', ')}${tail}`
}

// ---------- shared ----------

/** The text of a counted frame: the caller's formatter on the frame, else the final text unchanged. */
export function frameText(shown: number | null, format: ((n: number) => string) | undefined, finalText: string): string {
  return shown === null || !format ? finalText : format(shown)
}
