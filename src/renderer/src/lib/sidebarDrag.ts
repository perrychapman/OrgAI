import { flushSync } from 'react-dom'

/**
 * Pointer drag to reorder the sidebar's project rows (pages/Shell.md "Sidebar drag and reorder").
 *
 * The geometry is pure (`dragLayout`, unit tested). `pressRow` is the DOM side: it starts on a primary-button press,
 * waits for 4 px of travel (a plain click still opens the project), then makes the row follow the pointer exactly while
 * the other rows of its (sub)group slide by `--reorder-shift` (styles/motion.css `.motion-reorder-item`) and a drop line
 * shows where it lands. It writes only inline custom properties and data attributes the row wrappers do not render
 * themselves, so React never clobbers them. Escape or a drop outside the group's rows returns the row.
 */

export const DRAG_THRESHOLD_PX = 4
/** Auto-scroll starts this close to the scroll container's edge. */
export const EDGE_PX = 24
/** The pointer may leave the first and last row by this much and still count as inside the group. */
const SLACK_PX = 10

export interface RowBox {
  top: number
  bottom: number
}

export interface DragLayout {
  /** Index the dragged row lands on (its own index when it stays or the pointer is outside). */
  target: number
  /** translateY in px for each row (0 for the dragged row and rows that stay). */
  shifts: number[]
  /** Where the drop line sits in the same frame as `rects`, or null when the row stays. */
  lineY: number | null
}

/**
 * Where a dragged row lands. `rects` are the rows' boxes when the drag started (any single frame), `from` the dragged
 * row's index, `dy` how far it has moved in that frame. `anchor` is the point of the dragged row that is compared with the
 * neighbours' middles, as an offset from its top: the point the pointer grabbed, so a project carrying session rows lands
 * where the pointer is (default: the row's middle). Neighbours that make way shift by the dragged row's height plus the
 * gap between rows. Pure.
 */
export function dragLayout(rects: readonly RowBox[], from: number, dy: number, inside: boolean, anchor?: number): DragLayout {
  const n = rects.length
  const none: DragLayout = { target: from, shifts: rects.map(() => 0), lineY: null }
  if (from < 0 || from >= n || !inside) return none
  const me = rects[from]
  const center = (anchor === undefined ? (me.top + me.bottom) / 2 : me.top + anchor) + dy
  let target = 0
  for (let i = 0; i < n; i++) {
    if (i === from) continue
    if ((rects[i].top + rects[i].bottom) / 2 < center) target++
  }
  if (target === from) return none
  const gap = from + 1 < n ? rects[from + 1].top - me.bottom : from > 0 ? me.top - rects[from - 1].bottom : 0
  const step = me.bottom - me.top + gap
  const shifts = rects.map((_, i) => {
    if (target > from && i > from && i <= target) return -step
    if (target < from && i >= target && i < from) return step
    return 0
  })
  return { target, shifts, lineY: target > from ? rects[target].bottom : rects[target].top }
}

let suppressUntil = 0
/** True once after a pointer drag ended: the click that follows it must not open the project. */
export function consumeDragClick(): boolean {
  if (performance.now() < suppressUntil) {
    suppressUntil = 0
    return true
  }
  return false
}

export interface PressResult {
  kind: 'moved' | 'cancelled' | 'stayed'
  id: string
  group: string
  from: number
  to: number
}

export interface PressOptions {
  event: PointerEvent | { pointerId: number; clientX: number; clientY: number }
  /** The row's button (the element that got the press). */
  button: HTMLElement
  /** Runs inside flushSync: write the new order. */
  commit: (info: { group: string; ids: string[]; id: string; from: number; to: number }) => void
  /** After the drag ended in any way (not for a plain click). */
  done: (result: PressResult) => void
}

/** Starts tracking a press on a project row. Call from pointerdown (primary button, mouse or pen, not rail, not collapsed). */
export function pressRow(opts: PressOptions): void {
  const { button } = opts
  const wrapper = button.closest<HTMLElement>('[data-reorder-id]')
  const container = wrapper?.parentElement
  const aside = button.closest<HTMLElement>('#sidebar')
  const scrollEl = button.closest<HTMLElement>('.ui-side-groups')
  if (!wrapper || !container || !aside) return
  const id = wrapper.dataset.reorderId ?? ''
  const group = container.dataset.orderGroup ?? ''
  const pid = opts.event.pointerId
  const startX = opts.event.clientX
  const startY = opts.event.clientY
  let last = { x: startX, y: startY }
  let active = false
  let items: HTMLElement[] = []
  let rects: RowBox[] = []
  let from = -1
  let anchor = 0
  let scroll0 = 0
  let containerTop = 0
  let line: HTMLElement | null = null
  let layout: DragLayout = { target: -1, shifts: [], lineY: null }
  let inside = false
  let raf = 0

  const scrollTop = (): number => scrollEl?.scrollTop ?? 0

  const apply = (): void => {
    const dy = last.y - startY + (scrollTop() - scroll0)
    wrapper.style.setProperty('--drag-y', `${dy}px`)
    const asideBox = aside.getBoundingClientRect()
    const contentY = last.y + scrollTop()
    inside = contentY >= rects[0].top - SLACK_PX && contentY <= rects[rects.length - 1].bottom + SLACK_PX && last.x >= asideBox.left && last.x <= asideBox.right
    layout = dragLayout(rects, from, dy, inside, anchor)
    items.forEach((el, i) => {
      if (i !== from) el.style.setProperty('--reorder-shift', `${layout.shifts[i]}px`)
    })
    if (line) {
      if (layout.lineY === null) line.dataset.visible = 'false'
      else {
        line.style.top = `${layout.lineY - containerTop}px`
        line.dataset.visible = 'true'
      }
    }
  }

  const tick = (): void => {
    if (scrollEl) {
      const box = scrollEl.getBoundingClientRect()
      const fromTop = EDGE_PX - (last.y - box.top)
      const fromBottom = EDGE_PX - (box.bottom - last.y)
      if (fromTop > 0) scrollEl.scrollTop -= Math.min(14, Math.ceil(fromTop / 2) + 2)
      else if (fromBottom > 0) scrollEl.scrollTop += Math.min(14, Math.ceil(fromBottom / 2) + 2)
    }
    apply()
    raf = requestAnimationFrame(tick)
  }

  const activate = (): void => {
    items = Array.from(container.children).filter((c): c is HTMLElement => c instanceof HTMLElement && c.dataset.reorderId !== undefined)
    from = items.indexOf(wrapper)
    if (from < 0) return
    scroll0 = scrollTop()
    rects = items.map((el) => {
      const r = el.getBoundingClientRect()
      return { top: r.top + scroll0, bottom: r.bottom + scroll0 }
    })
    // The grabbed point, clamped into the row: the pointer's offset from the wrapper's top at the press.
    anchor = Math.min(Math.max(startY + scroll0 - rects[from].top, 0), rects[from].bottom - rects[from].top)
    containerTop = container.getBoundingClientRect().top + scroll0
    line = container.querySelector<HTMLElement>(':scope > .ui-dropline')
    active = true
    aside.dataset.dragging = 'true'
    wrapper.dataset.dragging = 'true'
    try {
      button.setPointerCapture(pid)
    } catch {
      // The pointer is gone already; the window listeners still end the drag.
    }
    raf = requestAnimationFrame(tick)
  }

  const clearVars = (): void => {
    delete wrapper.dataset.dragging
    wrapper.style.removeProperty('--drag-y')
    for (const el of items) el.style.removeProperty('--reorder-shift')
    if (line) line.dataset.visible = 'false'
  }

  const detach = (): void => {
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onCancel, true)
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('blur', onCancel)
    cancelAnimationFrame(raf)
  }

  const finish = (mode: 'drop' | 'cancel'): void => {
    detach()
    if (!active) return
    suppressUntil = performance.now() + 400
    try {
      button.releasePointerCapture(pid)
    } catch {
      // Already released.
    }
    delete aside.dataset.dragging
    const to = layout.target
    if (mode === 'drop' && inside && to >= 0 && to !== from && wrapper.isConnected) {
      const before = wrapper.getBoundingClientRect()
      const ids = items.map((el) => el.dataset.reorderId ?? '')
      // No slide while the DOM is rearranged: the rows already stand where they will be.
      for (const el of items) el.style.transition = 'none'
      clearVars()
      flushSync(() => opts.commit({ group, ids, id, from, to }))
      const mine = container.querySelector<HTMLElement>(`:scope > [data-reorder-id="${CSS.escape(id)}"]`) ?? wrapper
      const after = mine.getBoundingClientRect()
      const delta = (before.top + before.bottom) / 2 - (after.top + after.bottom) / 2
      mine.style.setProperty('--reorder-shift', `${delta}px`)
      void mine.offsetHeight
      for (const el of Array.from(container.children)) if (el instanceof HTMLElement) el.style.removeProperty('transition')
      mine.style.setProperty('--reorder-shift', '0px')
      window.setTimeout(() => mine.style.removeProperty('--reorder-shift'), 400)
      opts.done({ kind: 'moved', id, group, from, to })
      return
    }
    // Back to where it was: the same 160 ms slide, no change saved.
    clearVars()
    opts.done({ kind: mode === 'cancel' ? 'cancelled' : 'stayed', id, group, from, to: from })
  }

  const onMove = (ev: PointerEvent): void => {
    if (ev.pointerId !== pid) return
    last = { x: ev.clientX, y: ev.clientY }
    if (!active) {
      if (Math.hypot(last.x - startX, last.y - startY) < DRAG_THRESHOLD_PX) return
      activate()
      if (!active) {
        detach()
        return
      }
    }
    apply()
  }
  const onUp = (ev: PointerEvent): void => {
    if (ev.pointerId !== pid) return
    finish('drop')
  }
  const onCancel = (): void => finish('cancel')
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape') return
    ev.preventDefault()
    ev.stopPropagation()
    finish('cancel')
  }

  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onCancel, true)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('blur', onCancel)
}
