import { scrollWithin } from './scrollWithin'

/**
 * A list page (History, Files) lays its detail card beside the list when there is room and under it when there is not.
 * Under the list the card is below the fold after a click on a row (ux-review-app-redesign-tabs M2), so the click
 * brings the card's heading into view. Beside the list nothing moves.
 */

/** True when the detail sits under the list (its top is at or below the list's bottom). Pure; rects are viewport rects. */
export function detailIsUnderList(list: { bottom: number }, detail: { top: number }): boolean {
  return detail.top >= list.bottom - 1
}

/**
 * True when a heading at `top` (viewport px) is not comfortably in view: above the window, or in its lower half where
 * the card's first lines would sit under the fold. A heading already in the upper half stays where it is (no jump). Pure.
 */
export function headingNeedsReveal(top: number, viewportHeight: number): boolean {
  return top < 0 || top > viewportHeight / 2
}

/**
 * Scroll `heading` to the top of its scroll container when its card sits under `list` and the heading is not already in
 * the upper half of the window. The scroll is an instant jump (so reduced motion needs no other path) and never moves
 * focus: a keyboard user stays on the row they pressed. Returns whether it scrolled.
 */
export function revealDetailUnderList(list: Element | null | undefined, heading: Element | null | undefined): boolean {
  if (!list || !heading) return false
  const h = heading.getBoundingClientRect()
  if (!detailIsUnderList(list.getBoundingClientRect(), h) || !headingNeedsReveal(h.top, window.innerHeight)) return false
  scrollWithin(heading, 'start')
  return true
}
