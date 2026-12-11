/**
 * The chart kit's one figure formatter (app redesign stream F3, docs/design/app-design-system/pages/Charts.md section
 * 2 and SPEC.md sections 4 and 8). Every figure on a dashboard, in a tooltip, a ranked row, a table cell or a hero tile
 * reads through here, so two pages never word or round the same cost differently (BUILD-PLAN.md rule 8).
 *
 * Rules:
 * - Unknown cost is never zero: it reads "Not priced" and has no number (`value` null), so nothing counts up to it.
 * - A lower bound ends in "+" ("$0.84+"); its screen-reader text says "At least $0.84".
 * - Nothing spent reads "Nothing spent" (a real zero, worded; it does not count either).
 * - A legacy figure (recorded before usage tracking) starts with "~".
 * - One precision for every known figure: `formatUsdPage` (2 decimals from $1 with thousands separated, 3 from $0.01,
 *   4 above zero, "< $0.0001" below that). Counted frames use the same rule (`costFrameText`), so the text never
 *   changes shape while it counts.
 * - Tokens and durations come from the same module as before (`formatTokens`, `formatDuration`), re-exported here so a
 *   chart part imports every formatter from one place.
 *
 * Pure: no DOM, no renderer imports (src/shared/view/noRendererImports.test.ts).
 */
import { costView, formatDuration, formatTokens, formatUsdFull, formatUsdPage, type CostInput } from './cost'

export { formatDuration, formatTokens, type CostInput }

export const NOT_PRICED = 'Not priced'
export const NOTHING_SPENT = 'Nothing spent'

export type CostKind = 'known' | 'partial' | 'unknown' | 'none'

export interface CostFigure {
  /** What the figure shows: "$71.60", "$0.84+", "~$1.20", "Not priced", "Nothing spent". */
  text: string
  /** What a screen reader hears once (the sr-only copy): "At least $0.84" for a lower bound, else `text`. */
  srText: string
  /** The longer explanation for a tooltip or table note (reported or computed, which models have no price). */
  title: string
  kind: CostKind
  /** The number behind a known or lower-bound figure; null for unknown and nothing spent (never counts, never tweens). */
  value: number | null
  /** True for a lower bound: draw the striped mark, never compare it in a change line. */
  lowerBound: boolean
}

/** Describes one cost figure for the chart kit. */
export function costFigure(input: CostInput): CostFigure {
  // The full view's title names the source and the unpriced models without repeating the rounded figure.
  const v = costView(input)
  if (v.kind === 'unknown') return { text: NOT_PRICED, srText: NOT_PRICED, title: v.title, kind: 'unknown', value: null, lowerBound: false }
  if (v.kind === 'none') return { text: NOTHING_SPENT, srText: NOTHING_SPENT, title: v.title, kind: 'none', value: null, lowerBound: false }
  const usd = input.costUsd ?? 0
  const lowerBound = v.kind === 'partial'
  const text = costFrameText(usd, { lowerBound, legacy: input.legacy })
  const plain = costFrameText(usd, { legacy: input.legacy })
  const srText = lowerBound ? `At least ${plain}` : plain
  // A lower bound's title already starts "At least $…"; a known figure gets its full value first when rounding hid digits.
  const full = formatUsdFull(usd)
  const title = lowerBound || plain === full || plain === `~${full}` ? v.title : `${full}. ${v.title}`
  return { text, srText, title, kind: v.kind, value: usd, lowerBound }
}

/** The text of a counted frame (or of any plain dollar amount) under the one precision rule. */
export function costFrameText(usd: number, opts?: { lowerBound?: boolean; legacy?: boolean }): string {
  return `${opts?.legacy ? '~' : ''}${formatUsdPage(Math.max(0, usd))}${opts?.lowerBound ? '+' : ''}`
}

/** "8 runs", "1 run". */
export function runsCount(n: number): string {
  return `${n} ${n === 1 ? 'run' : 'runs'}`
}

/**
 * The mono total line of a tooltip or table row: "$4.10 · 8 runs", "$4.10+ · 3 of 8 runs priced",
 * "Not priced · 8 runs". Runs with no price are counted in words, never as $0.
 */
export function costTotalLine(input: CostInput, runs: number, unpricedRuns = 0): string {
  const f = costFigure(input)
  if (runs <= 0) return f.kind === 'none' ? 'No runs' : f.text
  if (f.kind === 'unknown') return `${NOT_PRICED} · ${runsCount(runs)}`
  if (unpricedRuns > 0 && unpricedRuns < runs) return `${f.text} · ${runs - unpricedRuns} of ${runsCount(runs)} priced`
  return `${f.text} · ${runsCount(runs)}`
}

/** Sort key for a cost column: unknown sorts last (null), nothing spent is a real 0. */
export function costSortValue(input: CostInput): number | null {
  const f = costFigure(input)
  if (f.kind === 'unknown') return null
  return f.value ?? 0
}
