/**
 * Pure model of the stacked columns (Charts.md section 6): the slot pool, bar geometry, the keyboard reducer, the sentence
 * a screen reader hears for one slot, the tooltip content and the table view. No DOM and no React; Columns.tsx draws what
 * this decides and the tests pin it.
 *
 * Unknown is never zero: on the cost metric a bucket whose runs have no price is `unknown` (a hatched full-height slot,
 * never a bar of height 0), a partly priced one is `partial` (a striped bar and "+"), and a bucket with no runs is `empty`
 * (no bar; the slot stays so the axis never skips).
 */
import { costFigure, costSortValue, costTotalLine, formatTokens, NOT_PRICED, NOTHING_SPENT, runsCount, type CostInput } from '@shared/view/costFormat'
import { formatTick, niceTicks, seriesVar, type Metric, type Ticks } from '../../lib/usageCharts'
import type { ChartTooltipLine } from './ChartTooltip'
import type { ChartColumn, ChartRow } from '../usage/ChartTable'

/** Slots rendered when the data has fewer: enough for 31 days or 24 hours. */
export const COLUMN_POOL = 31

export type SlotState = 'known' | 'partial' | 'unknown' | 'empty'
export type SegmentKind = 'known' | 'partial' | 'unknown' | 'none'

export interface ColumnSegment {
  key: string
  /** The value on the scale: cost (known part), tokens or runs. 0 for unknown. */
  value: number
  state: SegmentKind
  /** Optional: runs in this segment. With them, a tooltip and sentence stay exact while a series is hidden. */
  runs?: number
  unpricedRuns?: number
}

export interface ColumnSlot {
  start: number
  /** The tooltip's date line: "Tue 9 Dec". */
  label: string
  state: SlotState
  segments: readonly ColumnSegment[]
  runs: number
  unpricedRuns: number
}

export interface ColumnSeries {
  key: string
  name: string
  /** 0..4 = `--chart-s1`..`-s5`; -1 = Other. */
  index: number
}

export interface ColumnsModelInput {
  slots: readonly ColumnSlot[]
  metric: Metric
  series: readonly ColumnSeries[]
  hidden?: ReadonlySet<string>
  highlight?: string | null
  nowIndex?: number
  previous?: readonly (ColumnSlot | null)[]
  pickedIndex?: number | null
  poolSize?: number
  /** The noun of the count metric ('runs'): "3 commits" instead of "3 runs". Default run / runs. */
  unit?: CountUnit
}

/** Singular and plural noun of a counted thing ("commit", "commits"). */
export interface CountUnit {
  one: string
  many: string
}

/** "1 run", "3 runs"; with a unit, "1 commit", "3 commits". */
export function countText(n: number, unit?: CountUnit): string {
  return unit ? `${n} ${n === 1 ? unit.one : unit.many}` : runsCount(n)
}

// ---------- one slot's figures ----------

export interface SlotFigure {
  state: SlotState
  /** Sum of the visible segments' values. */
  total: number
  runs: number
  unpricedRuns: number
  /** Visible segments that draw (value above 0) or say "Not priced" (cost metric). */
  segments: ColumnSegment[]
}

const finite = (n: number): number => (Number.isFinite(n) && n > 0 ? n : 0)

/** A slot's figures with the hidden series taken out of the stack, the total and the state. */
export function slotFigure(slot: ColumnSlot, metric: Metric, hidden: ReadonlySet<string> = new Set()): SlotFigure {
  const anyHidden = slot.segments.some((s) => hidden.has(s.key))
  const vis = slot.segments.filter((s) => !hidden.has(s.key))
  const total = vis.reduce((n, s) => n + finite(s.value), 0)
  // With a series hidden only the segments' own run counts are exact; without them the slot's totals are.
  // A caller that sends no per-segment runs gets the slot's own counts (a hidden series then leaves the run count as it was).
  const exact = anyHidden && slot.segments.some((s) => s.runs !== undefined)
  const runs = exact ? vis.reduce((n, s) => n + (s.runs ?? 0), 0) : slot.runs
  const unpricedRuns = exact ? vis.reduce((n, s) => n + (s.unpricedRuns ?? 0), 0) : slot.unpricedRuns
  const unknownSeg = vis.some((s) => s.state === 'unknown')
  const partialSeg = vis.some((s) => s.state === 'partial')
  let state: SlotState
  if (metric !== 'cost') state = total > 0 ? 'known' : 'empty'
  else if (!anyHidden) {
    state = slot.state
    if ((state === 'known' || state === 'partial') && total <= 0) state = unknownSeg || unpricedRuns > 0 ? 'unknown' : 'empty'
    else if (state === 'unknown' && total > 0) state = 'partial'
    else if (state === 'empty' && total > 0) state = unpricedRuns > 0 || partialSeg || unknownSeg ? 'partial' : 'known'
  } else if (total <= 0) state = unknownSeg || (runs > 0 && unpricedRuns >= runs) ? 'unknown' : 'empty'
  else state = partialSeg || unknownSeg || unpricedRuns > 0 ? 'partial' : 'known'
  // Nothing priced to draw while some runs have no price: unknown (hatched, "Not priced"), never "Nothing spent".
  if (metric === 'cost' && state === 'empty' && total <= 0 && (unknownSeg || partialSeg || unpricedRuns > 0)) state = 'unknown'
  const segments = vis.filter((s) => finite(s.value) > 0 || (metric === 'cost' && s.state === 'unknown'))
  return { state, total, runs, unpricedRuns, segments }
}

/** True when the slot draws a bar (known or partial); unknown draws the hatched slot, empty draws nothing. */
export const hasBar = (f: Pick<SlotFigure, 'state'>): boolean => f.state === 'known' || f.state === 'partial'

// ---------- geometry ----------

export interface SegmentView {
  key: string
  /** The segment's flex-grow: its value. */
  flex: number
  /** `var(--chart-sN)` or `var(--chart-other)`; single-series charts have one segment-less bar instead. */
  color: string
  /** A lower-bound segment is drawn striped. */
  striped: boolean
  /** Another series is highlighted: this one dims. */
  dim: boolean
}

export interface PreviousView {
  kind: 'rim' | 'hollow'
  /** Height of the dashed rim, percent of the plot. */
  heightPct: number
}

export interface SlotView {
  /** Pool position. */
  index: number
  /** False for pool slots past the data: `is-off`, collapsed. */
  on: boolean
  state: SlotState
  /** Bar height, percent of the plot; 0 unless the slot draws a bar. The CSS minimum is 2 px. */
  heightPct: number
  /** One series: the bar itself carries the colour (`--accent`; `--accent-text` for the current bucket). */
  single: boolean
  segments: SegmentView[]
  now: boolean
  picked: boolean
  /** A bucket is picked and this is not it. */
  dimmed: boolean
  previous: PreviousView | null
}

export interface ColumnsView {
  ticks: Ticks
  /** Five labels, top to bottom ("$16 $12 $8 $4 $0"). */
  yLabels: string[]
  slots: SlotView[]
  /** Data slots (the keyboard's range). */
  count: number
}

const clampPct = (n: number): number => Math.max(0, Math.min(100, n))

/** The axis maximum: the tallest visible stack of either period; unknown, partial-only-zero and empty add nothing. */
export function axisValue(input: ColumnsModelInput): number {
  const hidden = input.hidden ?? new Set<string>()
  let max = 0
  for (const s of input.slots) {
    const f = slotFigure(s, input.metric, hidden)
    if (hasBar(f)) max = Math.max(max, f.total)
  }
  for (const p of input.previous ?? []) {
    if (!p) continue
    const f = slotFigure(p, input.metric, hidden)
    if (hasBar(f)) max = Math.max(max, f.total)
  }
  return max
}

export function columnsView(input: ColumnsModelInput): ColumnsView {
  const hidden = input.hidden ?? new Set<string>()
  const pool = Math.max(input.poolSize ?? COLUMN_POOL, input.slots.length)
  const ticks = niceTicks(axisValue(input), input.metric === 'runs', { intervals: 4 })
  const single = input.series.length < 2
  const colorOf = (key: string): string => seriesVar(input.series.find((s) => s.key === key)?.index ?? -1)
  const picked = input.pickedIndex ?? null
  const slots: SlotView[] = []
  for (let i = 0; i < pool; i++) {
    const slot = input.slots[i]
    if (!slot) {
      slots.push({ index: i, on: false, state: 'empty', heightPct: 0, single, segments: [], now: false, picked: false, dimmed: false, previous: null })
      continue
    }
    const f = slotFigure(slot, input.metric, hidden)
    const bar = hasBar(f)
    const heightPct = bar ? clampPct((f.total / ticks.max) * 100) : 0
    const segs: SegmentView[] =
      bar && !single
        ? f.segments
            .filter((s) => finite(s.value) > 0)
            .map((s) => ({
              key: s.key,
              flex: finite(s.value),
              color: colorOf(s.key),
              striped: s.state === 'partial',
              dim: !!input.highlight && input.highlight !== s.key
            }))
        : []
    // A slot that is partial only through unpriced runs (no segment says so) stripes its top segment.
    if (f.state === 'partial' && segs.length > 0 && !segs.some((s) => s.striped)) segs[segs.length - 1]!.striped = true
    const prev = input.previous?.[i] ?? null
    let previous: PreviousView | null = null
    if (prev) {
      const pf = slotFigure(prev, input.metric, hidden)
      if (hasBar(pf)) previous = { kind: 'rim', heightPct: clampPct((pf.total / ticks.max) * 100) }
      else if (pf.state === 'unknown') previous = { kind: 'hollow', heightPct: 0 }
    }
    slots.push({
      index: i,
      on: true,
      state: f.state,
      heightPct,
      single,
      segments: segs,
      now: input.nowIndex === i,
      picked: picked === i,
      dimmed: picked !== null && picked !== i,
      previous
    })
  }
  return { ticks, yLabels: [...ticks.ticks].reverse().map((v) => formatTick(v, input.metric)), slots, count: input.slots.length }
}

// ---------- text: tooltip, sentence ----------

const costInput = (usd: number | null, partial: boolean): CostInput =>
  usd === null ? { costUsd: null, costSource: 'unknown' } : { costUsd: usd, costSource: 'computed', sourceMixed: true, ...(partial ? { costPartial: true } : {}) }

function segmentValue(s: ColumnSegment, metric: Metric, unit?: CountUnit): string {
  if (metric === 'runs') return countText(finite(s.value), unit)
  if (metric === 'tokens') return formatTokens(finite(s.value))
  if (s.state === 'unknown') return NOT_PRICED
  return costFigure(costInput(finite(s.value), s.state === 'partial')).text
}

/** The mono total line: "$4.10 · 8 runs", "$4.10+ · 3 of 8 runs priced", "Not priced · 8 runs", "No runs". */
export function totalLine(f: SlotFigure, metric: Metric, unit?: CountUnit): string {
  if (f.state === 'empty') return metric === 'cost' && f.runs > 0 ? `${NOTHING_SPENT} · ${runsCount(f.runs)}` : metric === 'runs' && unit ? `No ${unit.many}` : 'No runs'
  if (metric === 'runs') return countText(f.total, unit)
  if (metric === 'tokens') return `${formatTokens(f.total)} · ${runsCount(f.runs)}`
  if (f.state === 'unknown') return costTotalLine(costInput(null, false), f.runs, f.runs)
  return costTotalLine(costInput(f.total, f.state === 'partial'), f.runs, f.unpricedRuns)
}

/** What the tooltip shows for one slot: date, one line per series with a value (stacked only), the total. */
export function slotTooltip(input: ColumnsModelInput, i: number): { title: string; lines: ChartTooltipLine[]; total: string } | null {
  const slot = input.slots[i]
  if (!slot) return null
  const f = slotFigure(slot, input.metric, input.hidden)
  const stacked = input.series.length >= 2
  const lines: ChartTooltipLine[] = []
  if (stacked && f.state !== 'empty') {
    for (const s of f.segments) {
      const meta = input.series.find((x) => x.key === s.key)
      lines.push({
        series: meta?.index ?? -1,
        ...(s.state === 'unknown' && input.metric === 'cost' ? { mark: 'hatch' as const } : {}),
        name: meta?.name ?? 'Other',
        value: segmentValue(s, input.metric, input.unit)
      })
    }
  }
  const prev = input.previous?.[i]
  if (prev) lines.push({ mark: 'dashed', name: 'Previous', value: previousText(prev, input) })
  return { title: slot.label, lines, total: totalLine(f, input.metric, input.unit) }
}

/** "no runs", or "no commits" with a count unit. */
const noneText = (input: ColumnsModelInput): string => (input.metric === 'runs' && input.unit ? `no ${input.unit.many}` : 'no runs')

function previousText(prev: ColumnSlot, input: ColumnsModelInput): string {
  const f = slotFigure(prev, input.metric, input.hidden)
  if (f.state === 'empty') return noneText(input)
  if (input.metric === 'runs') return countText(f.total, input.unit)
  if (input.metric === 'tokens') return formatTokens(f.total)
  return f.state === 'unknown' ? NOT_PRICED : costFigure(costInput(f.total, f.state === 'partial')).text
}

/** The one sentence a screen reader hears for the focused slot: "Tue 9 Dec: $4.10, 8 runs. Billing $3.00, Docs $1.10." */
export function slotSentence(input: ColumnsModelInput, i: number): string {
  const slot = input.slots[i]
  if (!slot) return ''
  const f = slotFigure(slot, input.metric, input.hidden)
  let head: string
  if (f.state === 'empty') head = f.runs > 0 && input.metric === 'cost' ? `${NOTHING_SPENT}, ${runsCount(f.runs)}` : noneText(input)
  else if (input.metric === 'runs') head = countText(f.total, input.unit)
  else if (input.metric === 'tokens') head = `${formatTokens(f.total)} tokens, ${runsCount(f.runs)}`
  else if (f.state === 'unknown') head = `${NOT_PRICED}, ${runsCount(f.runs)}`
  else {
    const fig = costFigure(costInput(f.total, f.state === 'partial'))
    const priced = f.unpricedRuns > 0 && f.unpricedRuns < f.runs ? `${f.runs - f.unpricedRuns} of ${runsCount(f.runs)} priced` : runsCount(f.runs)
    head = `${fig.srText}, ${priced}`
  }
  const stacked = input.series.length >= 2 && f.state !== 'empty'
  const parts = stacked
    ? f.segments.map((s) => `${input.series.find((x) => x.key === s.key)?.name ?? 'Other'} ${segmentValue(s, input.metric, input.unit)}`)
    : []
  const prev = input.previous?.[i]
  const prevPart = prev ? ` Previous period: ${previousText(prev, input)}.` : ''
  return `${slot.label}: ${head}.${parts.length ? ` ${parts.join(', ')}.` : ''}${prevPart}`
}

// ---------- keyboard ----------

export interface ColumnsKeyState {
  /** The roving slot. */
  index: number
  /** The tooltip is showing. */
  tipVisible: boolean
  /** A bucket is picked (so Escape has something to clear). */
  hasPick: boolean
}

export type ColumnsKeyResult =
  | { handled: false }
  | { handled: true; index: number; tipVisible: boolean; effect?: 'pick' | 'clearPick' }

/**
 * The plot's key map: Left and Right move one slot, Home and End jump, Enter and Space pick the slot, Escape hides the
 * tooltip first and then clears a pick (focus never moves). Any move shows the tooltip again. Keys with a modifier and
 * every other key are not handled, so they keep their normal job.
 */
export function columnsKeyStep(s: ColumnsKeyState, key: string, n: number, mod = false): ColumnsKeyResult {
  if (mod || n <= 0) return { handled: false }
  const at = Math.max(0, Math.min(n - 1, s.index))
  switch (key) {
    case 'ArrowLeft':
      return { handled: true, index: Math.max(0, at - 1), tipVisible: true }
    case 'ArrowRight':
      return { handled: true, index: Math.min(n - 1, at + 1), tipVisible: true }
    case 'Home':
      return { handled: true, index: 0, tipVisible: true }
    case 'End':
      return { handled: true, index: n - 1, tipVisible: true }
    case 'Enter':
    case ' ':
      return { handled: true, index: at, tipVisible: s.tipVisible, effect: 'pick' }
    case 'Escape':
      if (s.tipVisible) return { handled: true, index: at, tipVisible: false }
      if (s.hasPick) return { handled: true, index: at, tipVisible: false, effect: 'clearPick' }
      return { handled: false }
    default:
      return { handled: false }
  }
}

/** The slot under x (plot coordinates): inside a slot, else the nearest ones; null when there is none. */
export function slotAtX(x: number, rects: readonly { left: number; width: number }[]): number | null {
  let best: number | null = null
  let bestD = Infinity
  rects.forEach((r, i) => {
    if (r.width <= 1) return
    const d = x < r.left ? r.left - x : x > r.left + r.width ? x - (r.left + r.width) : 0
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

// ---------- the hint ----------

/** The keyboard hint the plot is described by. */
export function columnsHint(unit: string, canPick: boolean): string {
  return `Left and Right move between ${unit}s, Home and End jump to the first and last${canPick ? `, Enter narrows the page to the ${unit}` : ''}, Escape hides the details. The Table button shows every value.`
}

// ---------- table view ----------

export interface ColumnsTable {
  caption: string
  columns: ChartColumn[]
  rows: ChartRow[]
}

/** The table alternative: one row per bucket with the total, the runs and (stacked) one column per series. */
export function columnsTable(input: ColumnsModelInput, caption: string, periodLabel = 'Period'): ColumnsTable {
  const hidden = input.hidden ?? new Set<string>()
  const stacked = input.series.length >= 2
  const shown = stacked ? input.series.filter((s) => !hidden.has(s.key)) : []
  const columns: ChartColumn[] = [
    { key: 'when', label: periodLabel },
    { key: 'total', label: input.metric === 'cost' ? 'Cost' : input.metric === 'tokens' ? 'Tokens' : input.unit ? capitalise(input.unit.many) : 'Runs', numeric: true },
    ...(input.metric === 'runs' ? [] : [{ key: 'runs', label: 'Runs', numeric: true }]),
    ...shown.map((s) => ({ key: `s:${s.key}`, label: s.name, numeric: true, optional: true }))
  ]
  const rows: ChartRow[] = input.slots.map((slot, i) => {
    const f = slotFigure(slot, input.metric, hidden)
    const totalCell = tableTotal(f, input.metric)
    const cells: string[] = [slot.label, totalCell.text]
    const sort: (number | string | null)[] = [slot.start, totalCell.sort]
    if (input.metric !== 'runs') {
      cells.push(String(f.runs))
      sort.push(f.runs)
    }
    for (const s of shown) {
      const seg = slot.segments.find((x) => x.key === s.key)
      if (!seg || (finite(seg.value) <= 0 && seg.state !== 'unknown')) {
        cells.push('—')
        sort.push(null)
      } else {
        cells.push(segmentValue(seg, input.metric, input.unit))
        sort.push(input.metric === 'cost' && seg.state === 'unknown' ? null : finite(seg.value))
      }
    }
    return { key: `${slot.start}-${i}`, cells, sort, data: { state: f.state } }
  })
  return { caption, columns, rows }
}

const capitalise = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s)

function tableTotal(f: SlotFigure, metric: Metric): { text: string; sort: number | null } {
  if (f.state === 'empty') return { text: metric === 'cost' && f.runs > 0 ? NOTHING_SPENT : '—', sort: metric === 'cost' && f.runs > 0 ? 0 : null }
  if (metric === 'runs') return { text: String(f.total), sort: f.total }
  if (metric === 'tokens') return { text: formatTokens(f.total), sort: f.total }
  if (f.state === 'unknown') return { text: NOT_PRICED, sort: costSortValue(costInput(null, false)) }
  const input = costInput(f.total, f.state === 'partial')
  return { text: costFigure(input).text, sort: costSortValue(input) }
}
