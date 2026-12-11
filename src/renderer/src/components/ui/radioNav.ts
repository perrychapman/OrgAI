/**
 * Roving focus for a radio group built from buttons (ChoiceCards): the WAI-ARIA radio group keys. Pure so the keys are
 * unit-tested without a DOM.
 */
export type RadioKey = 'ArrowDown' | 'ArrowRight' | 'ArrowUp' | 'ArrowLeft' | 'Home' | 'End'

export function isRadioKey(key: string): key is RadioKey {
  return key === 'ArrowDown' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowLeft' || key === 'Home' || key === 'End'
}

/**
 * The index a key moves to, wrapping, over options of which some are `disabled` (skipped). `current` is the focused index
 * (-1 when none). Returns -1 when every option is disabled.
 */
export function nextRadioIndex(current: number, key: RadioKey, disabled: readonly boolean[]): number {
  const n = disabled.length
  if (n === 0) return -1
  const enabled = (i: number): boolean => !disabled[i]
  if (key === 'Home') return disabled.findIndex((_, i) => enabled(i))
  if (key === 'End') {
    for (let i = n - 1; i >= 0; i--) if (enabled(i)) return i
    return -1
  }
  const dir = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1
  const from = current < 0 || current >= n ? (dir === 1 ? -1 : n) : current
  for (let step = 1; step <= n; step++) {
    const i = (((from + dir * step) % n) + n) % n
    if (enabled(i)) return i
  }
  return -1
}

/** The index that holds tabindex 0: the checked option, else the first enabled one (-1 when none). */
export function tabStopIndex(checked: number, disabled: readonly boolean[]): number {
  if (checked >= 0 && checked < disabled.length && !disabled[checked]) return checked
  return disabled.findIndex((d) => !d)
}
