import type { ReactElement, ReactNode, Ref } from 'react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { FrameProvider, useFrameCompact, type FrameAnnouncement } from './frameAnnounce'
import { beginLayoutMotion } from '../../lib/layoutMotion'
import { exitProps, tokenMs, useExitPresence } from '../../lib/useExitPresence'

/** Frame height under which the tray's cards switch to their compact layout (data-compact on section.frame-tray). */
export const COMPACT_FRAME_HEIGHT = 570
/**
 * A compact frame stays compact until it is this much taller than the threshold. An expanded proposal folds the composer
 * under the frame, which grows the frame by up to ~60 px; without the margin that growth would end compact mode, unfold
 * the composer and shrink the frame again, forever.
 */
export const COMPACT_EXIT_MARGIN = 64
/** A tray that opens this soon after the frame mounted is treated as present at first paint (no arrival motion). */
const TRAY_ARRIVAL_GRACE_MS = 1000

/** The announcer and the compact flag live in frameAnnounce.tsx (the run view uses them without this frame); re-exported here. */
export { FrameProvider, joinAnnouncement, useAnnounceOnce, useFrameAnnounce, useFrameCompact, type FrameAnnouncement } from './frameAnnounce'


/**
 * Canvas region with named slots. Nothing is positioned over the canvas: every slot is a grid area.
 *
 *   <CanvasFrame>
 *     <FrameToolbar>...</FrameToolbar>   row above the canvas (actions, status pills, run strip)
 *     <FrameStage>...</FrameStage>       the React Flow canvas or an empty state
 *     <FrameTray>...</FrameTray>         decision tray; under the stage, beside it only in a frame of 1100x560 or more.
 *                                        Sets data-compact="true" while the frame is under 480px high (cards read it).
 *     <FrameFooter>...</FrameFooter>     hint row under the stage (the org chart; the run view uses the toolbar legend)
 *   </CanvasFrame>
 *
 * Every slot is optional. FrameTray and FrameToolbar render nothing (no gap) when they have no children.
 * The frame is a container (name "frame"), so layout follows its own width, not the window.
 */
export function CanvasFrame({
  children,
  frameRef,
  testId,
  announcement
}: {
  children: ReactNode
  frameRef?: Ref<HTMLDivElement>
  testId?: string
  announcement?: FrameAnnouncement
}): ReactElement {
  const inner = useRef<HTMLDivElement | null>(null)
  const [compact, setCompact] = useState(false)
  const setRef = useCallback(
    (el: HTMLDivElement | null) => {
      inner.current = el
      if (typeof frameRef === 'function') frameRef(el)
      else if (frameRef) (frameRef as { current: HTMLDivElement | null }).current = el
    },
    [frameRef]
  )
  useEffect(() => {
    const el = inner.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const read = (): void => setCompact((was) => el.clientHeight < COMPACT_FRAME_HEIGHT + (was ? COMPACT_EXIT_MARGIN : 0))
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <FrameProvider compact={compact} announcement={announcement}>
      <div className="canvas canvas-frame" ref={setRef} data-testid={testId}>
        <div className="frame-grid">{children}</div>
      </div>
    </FrameProvider>
  )
}

function hasContent(children: ReactNode): boolean {
  if (children === null || children === undefined || children === false || children === true || children === '') return false
  if (Array.isArray(children)) return children.some(hasContent)
  return true
}

/**
 * `dense` is the run view's single-line toolbar. `float` makes it the run view's canvas drawer (canvas-drawer.css): a
 * rounded glass bar at the stage's top-left instead of a full-width row. 'over' lets the stage run under it (the org
 * chart); 'above' starts the stage below it (a scene, the conversation or the one-agent view, each with controls along
 * its top edge). This is the one slot that sits over the canvas. `collapsed` marks the drawer folded to its handle.
 */
export function FrameToolbar({
  children,
  label = 'Canvas toolbar',
  dense,
  float,
  collapsed
}: {
  children?: ReactNode
  label?: string
  dense?: boolean
  float?: 'over' | 'above'
  collapsed?: boolean
}): ReactElement | null {
  if (!hasContent(children)) return null
  const cls = `frame-toolbar${dense ? ' frame-toolbar-dense' : ''}${float ? ' frame-toolbar-float' : ''}`
  return (
    <div className={cls} role="toolbar" aria-label={label} data-float={float} data-collapsed={float ? (collapsed ? 'true' : 'false') : undefined} data-testid={float ? 'canvas-drawer' : undefined}>
      {children}
    </div>
  )
}

/**
 * The stage. `overlay` (the output pane, docs/design/outputs-viewer.md 1.1) renders after the content in
 * `.frame-stage-overlay` (absolute, inset 0, pointer-events none; its child takes pointer events), so the content is
 * covered, never resized, and Tab reaches the overlay after the content.
 */
export function FrameStage({ children, overlay }: { children?: ReactNode; overlay?: ReactNode }): ReactElement {
  return (
    <div className="frame-stage">
      {children}
      {overlay ? <div className="frame-stage-overlay">{overlay}</div> : null}
    </div>
  )
}

/** Decision tray. `label` names the region for assistive tech; arrivals are announced by CanvasFrame's `announcement`. */
export function FrameTray({
  children,
  label = 'Decisions',
  shortcutHint,
  shortcutKeys
}: {
  children?: ReactNode
  label?: string
  /** Tooltip naming the keyboard shortcut that moves focus into the tray. */
  shortcutHint?: string
  /** `aria-keyshortcuts` value for that shortcut. */
  shortcutKeys?: string
}): ReactElement | null {
  const compact = useFrameCompact()
  const has = hasContent(children)
  // Resolve: the emptied tray stays one --dur-fast (fade and fold, inert) with its last cards, then goes. An empty tray
  // that has finished leaving still renders nothing, so the docking selector (.frame-tray:not(:empty)) and the blank-column
  // rule are unchanged.
  const exit = useExitPresence(has)
  const last = useRef<ReactNode>(null)
  if (has) last.current = children
  // Arrival rule: a tray present at the first render (relaunch, pending cards) never animates; one that opens later does.
  // Pending cards that reach the store just after the run view mounted (relaunch, run switch) count as present at first
  // paint: a tray opening within TRAY_ARRIVAL_GRACE_MS of mount never animates (review L).
  const mountedAt = useRef(Date.now())
  const wasEmpty = useRef(!has)
  if (!has) wasEmpty.current = true
  const arriving = has && wasEmpty.current && Date.now() - mountedAt.current > TRAY_ARRIVAL_GRACE_MS
  if (has && !arriving && Date.now() - mountedAt.current <= TRAY_ARRIVAL_GRACE_MS) wasEmpty.current = false
  const prevHas = useRef(has)
  const sectionRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    // The emptied tray is kept (inert) for its exit: focus must never stay on a control in it. Whoever resolved the card
    // moves focus on in the same tick; if nothing did, drop it to the document rather than a dying button.
    if (has) return
    const a = document.activeElement
    if (a && a !== document.body && sectionRef.current?.contains(a)) (a as HTMLElement).blur?.()
  }, [has])
  useEffect(() => {
    // The stage resizes while the tray opens or folds shut: tell the canvas to refit once afterwards, not every frame.
    if (prevHas.current !== has) beginLayoutMotion(tokenMs('--dur-base'))
    prevHas.current = has
  }, [has])
  if (!has && !exit.mounted) return null
  return (
    // tabIndex -1: a programmatic jump can land on the region itself when it holds no button.
    <section
      ref={sectionRef}
      className="frame-tray"
      data-compact={compact ? 'true' : undefined}
      data-arrive={arriving ? 'true' : undefined}
      aria-label={label}
      tabIndex={-1}
      title={shortcutHint}
      aria-keyshortcuts={shortcutKeys}
      {...(has ? {} : exitProps(exit.state))}
    >
      {has ? children : last.current}
    </section>
  )
}

/**
 * The run view's plan strip slot: a glass bar floating over the stage's bottom edge (canvas-drawer.css "Plan strip"), the
 * counterpart of the drawer at the top. 'over' lets the org chart run under it; 'above' ends the stage above it (a scene,
 * whose own controls run along the bottom edge). Its height is measured into `--plan-strip-clear` on the grid.
 */
export function FrameFloat({ children, float }: { children?: ReactNode; float: 'over' | 'above' }): ReactElement | null {
  const ref = useRef<HTMLDivElement | null>(null)
  const present = hasContent(children)
  useLayoutEffect(() => {
    const el = ref.current
    const grid = el?.parentElement
    if (!el || !grid) return undefined
    const read = (): void => grid.style.setProperty('--plan-strip-h', `${Math.ceil(el.getBoundingClientRect().height)}px`)
    read()
    if (typeof ResizeObserver === 'undefined') return () => grid.style.removeProperty('--plan-strip-h')
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => {
      ro.disconnect()
      grid.style.removeProperty('--plan-strip-h')
    }
  }, [present])
  if (!present) return null
  return (
    <div className="frame-plan-float" data-float={float} ref={ref}>
      {children}
    </div>
  )
}

export function FrameFooter({ children }: { children?: ReactNode }): ReactElement | null {
  if (!hasContent(children)) return null
  return <div className="frame-footer">{children}</div>
}
