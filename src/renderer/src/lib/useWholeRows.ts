import { useLayoutEffect } from 'react'
import type { RefObject } from 'react'

/**
 * The rail's project list scrolls on its own (shell.css `.ui-side-groups`), and the room it gets is whatever the rows above and
 * below leave. That is rarely a whole number of rows, so a row sat half hidden at the edge (a decision waiting adds the bell row
 * above and took 36 px: Daily review M6). While `on`, the list's height is cut back to the last whole row that fits, and the
 * scroll snaps to row starts (shell.css), so every scroll position shows whole rows. Nothing changes when everything fits.
 *
 * The sidebar's other children are watched, not the list itself: they do not depend on the list's height, so setting its
 * `max-height` can never feed back into what is observed. `deps` re-measures when the rows change.
 */
export function useWholeRows(listRef: RefObject<HTMLElement | null>, on: boolean, deps: readonly unknown[]): void {
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return undefined
    if (!on) {
      list.style.maxHeight = ''
      return undefined
    }
    const fit = (): void => {
      list.style.maxHeight = ''
      const room = list.clientHeight
      if (room <= 0 || list.scrollHeight <= room + 1) return
      const origin = list.getBoundingClientRect().top - list.scrollTop
      let whole = 0
      for (const row of Array.from(list.querySelectorAll<HTMLElement>('.ui-nav-item, .ui-nav-rail-add'))) {
        const bottom = row.getBoundingClientRect().bottom - origin
        if (bottom <= room + 0.5) whole = Math.max(whole, bottom)
      }
      if (whole > 0) list.style.maxHeight = `${Math.ceil(whole)}px`
    }
    fit()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(fit)
    for (const sibling of Array.from(list.parentElement?.children ?? [])) if (sibling !== list) ro.observe(sibling)
    if (list.parentElement) ro.observe(list.parentElement)
    return () => {
      ro.disconnect()
      list.style.maxHeight = ''
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listRef, on, ...deps])
}
