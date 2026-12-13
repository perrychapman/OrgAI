import type { ProjectSpendPeriod } from '@shared/types'
import { formatUsdCompact } from '../../lib/cost'

/** What the Spending limits hero's monthly meter shows (ProjectSettings.md 3.4, NEW-FUNCTIONALITY Part C row P15). */
export interface MonthMeterView {
  /** Share of the limit, 0..(any): null when the spend has no known price at all (the meter draws unknown, never 0). */
  share: number | null
  /** The sentence beside the meter and the meter's text alternative. */
  text: string
}

/**
 * The monthly meter: only when a monthly limit is set and this month's spend has been read. Unknown cost is never zero:
 * runs without a known price make the share a lower bound ("At least"), and a month whose spend is wholly unpriced has
 * no share at all. The figure is the same one the "One month" row says (`runInsights.projectSpend`), so the two agree.
 */
export function monthMeterView(month: ProjectSpendPeriod | undefined, limitUsd: number | undefined): MonthMeterView | null {
  if (!month || limitUsd === undefined || !(limitUsd > 0) || !Number.isFinite(limitUsd)) return null
  const limit = `the ${formatUsdCompact(limitUsd)} monthly limit`
  const unknown = month.unknownRuns > 0
  if (unknown && !(month.spentUsd > 0)) {
    const n = month.unknownRuns
    return { share: null, text: `Share of ${limit} not known: ${n} ${n === 1 ? 'run has' : 'runs have'} no known price.` }
  }
  const share = Math.max(0, month.spentUsd) / limitUsd
  const pct = Math.floor(share * 100)
  // A spend above zero never reads as 0%.
  if (share > 0 && pct === 0) {
    const n = month.unknownRuns
    return { share, text: `Under 1% of ${limit}${unknown ? `, plus ${n} ${n === 1 ? 'run' : 'runs'} with no known price` : ''}` }
  }
  return { share, text: `${unknown ? 'At least ' : ''}${pct}% of ${limit}` }
}
