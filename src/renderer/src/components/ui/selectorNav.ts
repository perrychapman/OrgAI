import type { ReactElement } from 'react'
import type { LucideIcon } from 'lucide-react'
import { nextRadioIndex } from './radioNav'

/**
 * Pure helpers of the Selector (components/ui/Selector.tsx): filtering, flattening and the listbox keyboard rules, so they
 * are unit-tested without a DOM. Option text is plain text; nothing here builds markup.
 */
export interface SelectorOption {
  value: string
  label: string
  /** One line under the name (12/16 tertiary). */
  description?: string
  disabled?: boolean
  /** data-testid of the option button. */
  testId?: string
  /** F7: a 14 px glyph before the name (a permission mode that asks less carries a warning shield: never colour alone). */
  icon?: LucideIcon
  /** Optional decorative preview. The label remains the accessible name. */
  preview?: ReactElement
  /** F7: `data-tone` on the option (warning, danger), for a mode that asks less; the icon and the words say it too. */
  tone?: 'warning' | 'danger'
}
export interface SelectorGroup {
  /** Group label (600 11/16 tertiary). Omit for options that sit outside any group. */
  label?: string
  options: SelectorOption[]
}

/** The options that match `query` (case-insensitive, each word must appear in the label, description or value); empty groups drop out. */
export function filterGroups(groups: readonly SelectorGroup[], query: string): SelectorGroup[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return groups.map((g) => ({ ...g, options: [...g.options] }))
  const out: SelectorGroup[] = []
  for (const g of groups) {
    const options = g.options.filter((o) => {
      const hay = `${o.label} ${o.description ?? ''} ${o.value}`.toLocaleLowerCase()
      return words.every((w) => hay.includes(w))
    })
    if (options.length > 0) out.push({ ...g, options })
  }
  return out
}

/** Every option in display order. */
export function flattenGroups(groups: readonly SelectorGroup[]): SelectorOption[] {
  return groups.flatMap((g) => g.options)
}

/** The label of the option with `value`, or undefined. */
export function labelFor(groups: readonly SelectorGroup[], value: string): string | undefined {
  return flattenGroups(groups).find((o) => o.value === value)?.label
}

/** What the trigger shows as its value: the caller's `valueLabel`, else the chosen option's label, else `fallback`. */
export function triggerValue(groups: readonly SelectorGroup[], value: string, valueLabel?: string, fallback = ''): string {
  return valueLabel ?? labelFor(groups, value) ?? fallback
}

/** Where focus is inside an open selector: the search field, or the option at `index` of the flat list. */
export type SelectorFocus = { in: 'search' } | { in: 'option'; index: number }

export type SelectorKeyAction = { type: 'focus-option'; index: number } | { type: 'focus-search' } | { type: 'close' } | { type: 'none' }

/** What the DOM says about Tab: the direction and whether a tabbable element lies after / before the focus inside the menu body. */
export interface SelectorTabContext {
  shift?: boolean
  hasTabbableAfter?: boolean
  hasTabbableBefore?: boolean
}

/** The option indices type-ahead may land on: disabled options never match (their label is blanked). Pure. */
export function typeAheadLabels(options: readonly SelectorOption[]): string[] {
  return options.map((o) => (o.disabled ? '' : o.label))
}

/**
 * The listbox keys. Arrows, Home and End move among enabled options (wrapping); from the search field ArrowDown enters the
 * list, and ArrowUp from the first enabled option goes back to the field. Home and End in the field stay caret keys. Tab
 * and Shift+Tab close (the caller returns focus to the trigger) only when no tabbable element (a footer control) is left in
 * that direction inside the body; otherwise they do nothing here and the browser moves focus. Enter and Space are not handled here: they click the focused option.
 * Escape closes through the platform's popover light dismiss.
 */
export function selectorKeyAction(
  key: string,
  at: SelectorFocus,
  disabled: readonly boolean[],
  hasSearch: boolean,
  tab: SelectorTabContext = {}
): SelectorKeyAction {
  if (key === 'Tab') {
    // Close only when the browser's next stop would leave the menu body; otherwise Tab moves natively (into the footer).
    const staysInside = tab.shift ? !!tab.hasTabbableBefore : !!tab.hasTabbableAfter
    return staysInside ? { type: 'none' } : { type: 'close' }
  }
  if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return { type: 'none' }
  if (at.in === 'search') {
    if (key === 'ArrowDown') {
      const i = nextRadioIndex(-1, 'ArrowDown', disabled)
      return i >= 0 ? { type: 'focus-option', index: i } : { type: 'none' }
    }
    return { type: 'none' }
  }
  if (key === 'ArrowUp' && hasSearch) {
    const first = nextRadioIndex(-1, 'ArrowDown', disabled)
    if (at.index <= first) return { type: 'focus-search' }
  }
  const i = nextRadioIndex(at.index, key, disabled)
  return i >= 0 ? { type: 'focus-option', index: i } : { type: 'none' }
}

/**
 * The option that carries tabIndex 0: the one that last had focus, else the initial one. The stop follows focus so Tab from
 * any option goes on to the footer (or closes the menu) instead of landing on the chosen option.
 */
export function rovingTabStop(focused: number | null, initial: number, count: number): number {
  return focused !== null && focused >= 0 && focused < count ? focused : initial
}

/**
 * F7: a held Enter or Space never chooses. Holding Enter on a trigger opens the menu and moves focus to the chosen option, and
 * the repeats would then click it (re-applying a permission mode ends a session's edit grant). True when the key must be eaten.
 */
export function isRepeatActivation(key: string, repeat: boolean): boolean {
  return repeat && (key === 'Enter' || key === ' ')
}

/** The flat index that holds focus when the list opens without a search field: the chosen option, else the first enabled. */
export function initialOptionIndex(options: readonly SelectorOption[], value: string): number {
  const chosen = options.findIndex((o) => o.value === value && !o.disabled)
  return chosen >= 0 ? chosen : options.findIndex((o) => !o.disabled)
}
