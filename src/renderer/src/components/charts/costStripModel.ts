/**
 * Pure model of the cost distribution strip (Charts.md section 14): one 8 px dot per PRICED run on a log cost axis, stacked
 * up to four high where dots collide, a median line, outliers named in the key. A run with no price is never a dot at zero:
 * it is left out and counted (`unpricedCount`), and fewer than three priced runs draw nothing (`stripDrawable`), so the key
 * line says "Too few runs".
 */
import { costFrameText, NOT_PRICED } from '@shared/view/costFormat'
import { formatTick } from '../../lib/usageCharts'
import type { ChartColumn, ChartRow } from '../usage/ChartTable'

/** Fewer priced runs than this: no strip. */
export const MIN_STRIP_RUNS = 3
/** Dot heights above the baseline, px: four levels. */
export const STRIP_LEVELS: readonly number[] = [4, 14, 24, 34]
/** The strip's plot is padded so a dot at either end is not cut off, percent. */
const PAD = 2
/** Dots closer than this (percent of the axis, about 10 px on a 420 px strip) share a level only when they cannot stack. */
export const COLLIDE_PCT = 2.4
/** Default outlier rule: a run costing this many times the median. */
export const OUTLIER_FACTOR = 10

export interface StripRun {
  /** Dollars; null (or not above zero) = no price: left out and counted. */
  cost: number | null
}

export interface StripInput {
  runs: readonly StripRun[]
  /** Overrides the computed median. */
  median?: number | null
  /** Runs above this cost are outliers (warning colour). Default: more than ten times the median. */
  outlierAbove?: number | null
  /** Collision distance in percent of the axis. */
  collidePct?: number
}

export interface StripDot {
  cost: number
  /** `left`, percent of the strip. */
  l: number
  /** `bottom`, px. */
  b: number
  out: boolean
}

export interface StripAxisTick {
  at: number
  label: string
}

export interface StripModel {
  drawable: boolean
  pricedCount: number
  /** Runs left out because they have no price (never drawn at zero). */
  unpricedCount: number
  dots: StripDot[]
  median: number | null
  /** The median line's `left`, percent; null when there is no median or no strip. */
  medianL: number | null
  outlierCount: number
  outlierAbove: number | null
  min: number | null
  max: number | null
  axis: StripAxisTick[]
}

/** True when the strip draws (three or more priced runs). */
export const stripDrawable = (pricedCount: number): boolean => pricedCount >= MIN_STRIP_RUNS

const isPriced = (r: StripRun): r is { cost: number } => r.cost !== null && Number.isFinite(r.cost) && r.cost > 0

export function medianOf(sorted: readonly number[]): number | null {
  const n = sorted.length
  if (n === 0) return null
  const mid = Math.floor(n / 2)
  return n % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

export function stripModel(input: StripInput): StripModel {
  const priced = input.runs.filter(isPriced).map((r) => r.cost).sort((a, b) => a - b)
  const unpricedCount = input.runs.length - priced.length
  const drawable = stripDrawable(priced.length)
  const median = input.median !== undefined && input.median !== null && Number.isFinite(input.median) && input.median > 0 ? input.median : medianOf(priced)
  const outlierAbove =
    input.outlierAbove !== undefined ? input.outlierAbove : median !== null ? median * OUTLIER_FACTOR : null
  const base: StripModel = {
    drawable,
    pricedCount: priced.length,
    unpricedCount,
    dots: [],
    median,
    medianL: null,
    outlierCount: 0,
    outlierAbove,
    min: priced[0] ?? null,
    max: priced[priced.length - 1] ?? null,
    axis: []
  }
  if (!drawable) return base

  // The axis spans whole decades around the data, at least one decade wide.
  const lo = Math.floor(Math.log10(priced[0]!) + 1e-9)
  let hi = Math.ceil(Math.log10(priced[priced.length - 1]!) - 1e-9)
  if (hi <= lo) hi = lo + 1
  const pos = (cost: number): number => round(PAD + ((100 - 2 * PAD) * (Math.log10(cost) - lo)) / (hi - lo))
  const collide = input.collidePct ?? COLLIDE_PCT

  // Stack from left to right: the lowest level whose last dot is far enough away; with none free, the level whose last
  // dot is farthest (dots overlap a little rather than climb past the fourth level).
  const lastAt: number[] = STRIP_LEVELS.map(() => Number.NEGATIVE_INFINITY)
  const dots: StripDot[] = []
  let outlierCount = 0
  for (const cost of priced) {
    const l = pos(cost)
    let level = lastAt.findIndex((at) => l - at >= collide)
    if (level < 0) level = lastAt.indexOf(Math.min(...lastAt))
    lastAt[level] = l
    const out = outlierAbove !== null && cost > outlierAbove
    if (out) outlierCount++
    dots.push({ cost, l, b: STRIP_LEVELS[level]!, out })
  }

  const step = hi - lo > 5 ? 2 : 1
  const axis: StripAxisTick[] = []
  for (let d = lo; d <= hi; d += step) axis.push({ at: pos(10 ** d), label: formatTick(10 ** d, 'cost') })
  return { ...base, dots, medianL: median !== null ? pos(median) : null, outlierCount, axis }
}

const round = (n: number): number => Math.round(n * 10) / 10

/** The key line's note: "Too few runs" when the strip is hidden, plus how many runs have no price. */
export function stripNote(m: StripModel): string {
  const unpriced = m.unpricedCount > 0 ? `${m.unpricedCount} ${m.unpricedCount === 1 ? 'run has' : 'runs have'} no price and ${m.unpricedCount === 1 ? 'is' : 'are'} left out.` : ''
  if (!m.drawable) return `Too few runs.${unpriced ? ` ${unpriced}` : ''}`
  return unpriced
}

/** A default sentence for the strip: "Cost of each of 96 priced runs on a log scale. Median $0.63; 2 runs cost more than $6.00." */
export function stripSentence(m: StripModel): string {
  if (!m.drawable) return stripNote(m)
  const parts = [`Cost of each of ${m.pricedCount} priced runs on a log scale.`]
  if (m.median !== null) parts.push(`Median ${costFrameText(m.median)}.`)
  if (m.outlierCount > 0 && m.outlierAbove !== null) parts.push(`${m.outlierCount} ${m.outlierCount === 1 ? 'run costs' : 'runs cost'} more than ${costFrameText(m.outlierAbove)}.`)
  if (m.unpricedCount > 0) parts.push(`${m.unpricedCount} not priced, left out.`)
  return parts.join(' ')
}

export interface StripTable {
  caption: string
  columns: ChartColumn[]
  rows: ChartRow[]
}

/** The table alternative: the measures the picture shows. Unpriced runs read "Not priced" with no number. */
export function stripTable(m: StripModel, caption: string): StripTable {
  const money = (v: number | null): { text: string; sort: number | null } => (v === null ? { text: '—', sort: null } : { text: costFrameText(v), sort: v })
  const row = (key: string, label: string, v: { text: string; sort: number | null }): ChartRow => ({ key, cells: [label, v.text], sort: [label, v.sort] })
  return {
    caption,
    columns: [
      { key: 'measure', label: 'Measure' },
      { key: 'value', label: 'Value', numeric: true }
    ],
    rows: [
      row('priced', 'Runs with a price', { text: String(m.pricedCount), sort: m.pricedCount }),
      row('unpriced', `Runs ${NOT_PRICED.toLowerCase()}`, { text: String(m.unpricedCount), sort: m.unpricedCount }),
      row('min', 'Cheapest', money(m.min)),
      row('median', 'Median', money(m.median)),
      row('max', 'Dearest', money(m.max)),
      row('outliers', m.outlierAbove !== null ? `Runs above ${costFrameText(m.outlierAbove)}` : 'Outliers', { text: String(m.outlierCount), sort: m.outlierCount })
    ]
  }
}
