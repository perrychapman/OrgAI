import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { exitProps, useExitPresence } from '../../lib/useExitPresence'

export type PopoverPlacement = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end'

const MARGIN = 8
const GAP = 6

/**
 * A panel on the native `popover` attribute (top layer, Esc and click-outside close come from the platform),
 * anchored to its own trigger button. The component renders the trigger so aria-expanded, aria-controls and
 * the focus return stay in one place. Children mount only while open; pass a function to get a `close()`.
 *
 * Positioning is plain JS (trigger rect, flipped and clamped into the viewport), not CSS anchor positioning,
 * so it does not depend on the Chromium version.
 */
export function Popover({
  trigger,
  triggerLabel,
  triggerTitle,
  triggerClassName = 'btn ghost sm',
  children,
  label,
  role = 'dialog',
  placement = 'bottom-start',
  className,
  testId,
  triggerTestId,
  triggerDescribedBy,
  triggerDisabled,
  hasPopup,
  panelStyle,
  onOpenChange
}: {
  /** Disables the trigger (a selector that cannot change right now). */
  triggerDisabled?: boolean
  /** aria-haspopup of the trigger when it is not the panel's own role (a listbox inside a `group` panel). `false` sets none. */
  hasPopup?: 'listbox' | 'menu' | 'dialog' | false
  /** Inline style of the panel (custom properties such as the selector's width). */
  panelStyle?: CSSProperties
  /** id of an element that describes the trigger (aria-describedby). */
  triggerDescribedBy?: string
  /** Content of the trigger button (icon and/or text). */
  trigger: ReactNode
  /** aria-label of the trigger when its content is an icon only. */
  triggerLabel?: string
  /** Tooltip of the trigger (e.g. the full name of a rail icon). */
  triggerTitle?: string
  /** Class of the trigger button. Defaults to a small ghost button; pass `icon-btn size-md` for an icon trigger. */
  triggerClassName?: string
  children: ReactNode | ((api: { close: () => void }) => ReactNode)
  /** Accessible name of the panel. */
  label: string
  role?: 'dialog' | 'menu' | 'listbox' | 'group'
  placement?: PopoverPlacement
  className?: string
  testId?: string
  triggerTestId?: string
  onOpenChange?: (open: boolean) => void
}): ReactElement {
  const id = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const onOpenChangeRef = useRef(onOpenChange)
  onOpenChangeRef.current = onOpenChange
  const [open, setOpen] = useState(false)
  const [placed, setPlaced] = useState(false)
  const [opening, setOpening] = useState(0)
  /** The panel size place() last measured; the ResizeObserver places again only when it differs. */
  const placedSize = useRef<{ w: number; h: number } | null>(null)

  const place = useCallback(() => {
    const t = triggerRef.current
    const p = panelRef.current
    if (!t || !p) return
    const r = t.getBoundingClientRect()
    const w = p.offsetWidth
    const h = p.offsetHeight
    placedSize.current = { w, h }
    const vw = window.innerWidth
    const vh = window.innerHeight
    let top = placement.startsWith('top') ? r.top - h - GAP : r.bottom + GAP
    // Flip when the preferred side overflows and the other one fits better.
    if (top + h > vh - MARGIN && r.top - h - GAP >= MARGIN) top = r.top - h - GAP
    else if (top < MARGIN && r.bottom + GAP + h <= vh - MARGIN) top = r.bottom + GAP
    let left = placement.endsWith('end') ? r.right - w : r.left
    left = Math.max(MARGIN, Math.min(left, vw - w - MARGIN))
    top = Math.max(MARGIN, Math.min(top, vh - h - MARGIN))
    p.style.top = `${Math.round(top)}px`
    p.style.left = `${Math.round(left)}px`
    // The enter scales from the trigger's side (motion.md 3.2): the panel's own side after the flip and clamp.
    const above = top < r.top
    p.dataset.side = above ? 'top' : 'bottom'
    p.style.transformOrigin = `${above ? 'bottom' : 'top'} ${placement.endsWith('end') ? 'right' : 'left'}`
    setPlaced(true)
  }, [placement])

  // Close synchronously: a close and reopen in one task can coalesce into one open toggle.
  useEffect(() => {
    const el = panelRef.current
    if (!el) return
    const onBeforeToggle = (e: Event): void => {
      if ((e as ToggleEvent).newState !== 'closed') return
      setOpen(false)
      onOpenChangeRef.current?.(false)
    }
    const onToggle = (e: Event): void => {
      const next = (e as ToggleEvent).newState === 'open'
      if (next) {
        setOpen(true)
        setOpening((revision) => revision + 1)
        onOpenChangeRef.current?.(true)
      } else {
        // `placed` stays true: hiding the panel here would cut the CSS exit short. It is positioned again on the next open.
        const active = document.activeElement
        if (!active || active === document.body || el.contains(active)) triggerRef.current?.focus()
      }
    }
    el.addEventListener('beforetoggle', onBeforeToggle)
    el.addEventListener('toggle', onToggle)
    return () => {
      el.removeEventListener('beforetoggle', onBeforeToggle)
      el.removeEventListener('toggle', onToggle)
    }
  }, [])

  useLayoutEffect(() => {
    if (open) place()
  }, [open, opening, place])

  // Content that grows after the first placement (a list that finishes loading) is placed again, so the panel never
  // runs past the window edge. Only a real size change places again: placing on the observer's first (unchanged)
  // report, or on a size that place() itself caused, would loop ("ResizeObserver loop completed" warnings).
  useEffect(() => {
    const p = panelRef.current
    if (!open || !p || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const last = placedSize.current
      if (last && last.w === p.offsetWidth && last.h === p.offsetHeight) return
      place()
    })
    ro.observe(p)
    return () => ro.disconnect()
  }, [open, place])

  // Focus moves in once the panel is placed: to the checked radio when there is one, else the first control. It waits
  // for a frame: on the first open the toggle event runs before the panel is rendered as an open popover, and focus()
  // on its (still display:none) content is silently dropped, which left keyboard users on the trigger. A control the
  // content already focused itself (the model picker's search box) is kept. Retried a few frames, never stolen back
  // once the user moved focus elsewhere in the panel.
  useEffect(() => {
    const el = panelRef.current
    if (!open || !placed || !el) return
    let frame = 0
    let timer = 0
    // A panel that is not open yet, or a control that would not take focus (still hidden, not laid out), is tried again on a
    // short timer for half a second, not only on the next few frames: CI macOS 2026-11-25 (run 45573883463) left focus on
    // the trigger of the permission picker for the whole 9 s the e2e check waited. The timer does not need a frame to fire.
    const until = Date.now() + 500
    const retry = (): void => {
      if (Date.now() < until) timer = window.setTimeout(focusIn, 40)
    }
    const focusIn = (): void => {
      if (!el.matches(':popover-open')) return retry()
      if (el.contains(document.activeElement) && document.activeElement !== el) return
      // A disabled control (or one inside a disabled fieldset) cannot take focus: fall through to the next target.
      const canFocus = (node: HTMLElement): boolean => !node.matches(':disabled')
      const first = (selector: string): HTMLElement | undefined =>
        Array.from(el.querySelectorAll<HTMLElement>(selector)).find(canFocus)
      const target =
        first('input[type=search]') ??
        first('input[type=radio]:checked') ??
        first('[data-popover-focus="true"]') ??
        first('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ??
        el
      target.focus()
      if (!el.contains(document.activeElement)) retry()
    }
    frame = requestAnimationFrame(focusIn)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [open, placed, opening])

  useEffect(() => {
    if (!open) return
    const onResize = (): void => place()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [open, place])

  const close = useCallback(() => {
    try {
      panelRef.current?.hidePopover()
    } catch {
      // Already closed.
    }
  }, [])

  // Children mount while open plus one exit duration; the last render stays up (inert) so the exit fades real content.
  const exit = useExitPresence(open)
  const lastContent = useRef<ReactNode>(null)
  const content = typeof children === 'function' ? children({ close }) : children
  if (open) lastContent.current = content
  // Cleared in an effect, not in render: the hook's first pass after a close still reports unmounted before it lingers.
  const exitMounted = exit.mounted
  useEffect(() => {
    if (!exitMounted) lastContent.current = null
  }, [exitMounted])

  return (
    <span className="popover-wrap">
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        // React 19 maps these to popovertarget / popovertargetaction; the platform toggles the panel and
        // keeps the invoker click from fighting the light dismiss.
        popoverTarget={id}
        popoverTargetAction="toggle"
        aria-expanded={open}
        aria-haspopup={hasPopup === undefined ? (role === 'group' ? undefined : role) : hasPopup || undefined}
        aria-controls={id}
        disabled={triggerDisabled}
        aria-label={triggerLabel}
        aria-describedby={triggerDescribedBy}
        title={triggerTitle}
        data-testid={triggerTestId}
      >
        {trigger}
      </button>
      <div
        ref={panelRef}
        id={id}
        popover="auto"
        role={role}
        aria-label={label}
        tabIndex={-1}
        className={className ? `popover-panel ${className}` : 'popover-panel'}
        data-placed={placed}
        style={panelStyle}
        data-testid={testId}
        {...(exit.mounted ? exitProps(exit.state) : {})}
      >
        {exit.mounted && (open ? content : lastContent.current)}
      </div>
    </span>
  )
}
