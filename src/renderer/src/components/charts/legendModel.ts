/**
 * Pure rules of the chart legend (Charts.md section 12): when it is drawn, and what pressing an item does. The caller owns
 * the hidden set and the live region; the legend only decides toggle or refuse.
 */

export interface LegendItem {
  key: string
  name: string
  /** Series colour index (0..4, -1 Other). */
  series?: number
  /** Any colour expression ("var(--accent-text)") for a mark that is not a series. Wins over `series`. */
  color?: string
  /** Mono value after the name. */
  value?: string
  /** Hidden by the legend toggle: struck and dimmed. */
  hidden?: boolean
  /** A shape instead of a colour: a 2 px line, a hatch (unknown or "returned nothing"), a stripe (lower bound). */
  variant?: 'line' | 'hatch' | 'stripe'
}

/** Whether an item explains a shape rather than naming a series. */
export const isExplanation = (i: LegendItem): boolean => i.variant === 'hatch' || i.variant === 'stripe' || i.variant === 'line'

/**
 * A legend is drawn for two or more series; one series needs none. Items that explain a shape (hatch, stripe, line) are
 * drawn whenever one exists, because without them a hatched bar has no words.
 */
export function legendVisible(items: readonly LegendItem[]): boolean {
  if (items.length === 0) return false
  const series = items.filter((i) => !isExplanation(i)).length
  return series >= 2 || items.some(isExplanation)
}

/** The items that can be hidden: series only, never an explanation. */
export const toggleable = (items: readonly LegendItem[]): LegendItem[] => items.filter((i) => !isExplanation(i))

/**
 * What pressing `key` does: show a hidden item, hide a visible one, or refuse because it is the last visible series (an
 * empty chart answers nothing; lib/usageDashboard.ts `toggleSeries` holds the same rule for the caller's set).
 */
export function legendPress(items: readonly LegendItem[], key: string): 'toggle' | 'refuse' | 'ignore' {
  const item = items.find((i) => i.key === key)
  if (!item || isExplanation(item)) return 'ignore'
  if (item.hidden) return 'toggle'
  const visible = toggleable(items).filter((i) => !i.hidden)
  return visible.length <= 1 ? 'refuse' : 'toggle'
}

/** The legend's group name. */
export function legendLabel(canToggle: boolean): string {
  return canToggle ? 'Chart legend. Press a name to hide or show it.' : 'Chart legend'
}
