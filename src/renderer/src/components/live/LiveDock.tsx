import type { ReactElement, ReactNode } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { PanelRightOpen } from 'lucide-react'
import { IconButton } from '../ui/IconButton'
import { ResizeHandle } from '../layout/ResizeHandle'
import { DOCK_RAIL_BELOW, DOCK_W, dockArrivalWidth, dockBudget, readDockWidth, writeDockWidth } from '../../lib/liveDock'
import { isRunWindow } from '../../lib/runKnowledge'

/** The user's own Show / Hide choice. The key is the old side panel's, so a choice made before this change still holds. */
const PREF_KEY = 'orgai.sidePanel.run'

function readPref(): 'open' | 'closed' | null {
  try {
    const v = localStorage.getItem(PREF_KEY)
    return v === 'open' || v === 'closed' ? v : null
  } catch {
    return null
  }
}

/** A run window keeps its own width for its own life; the main window remembers it across restarts (Live.md N6). */
function widthStore(): Storage | undefined {
  try {
    return isRunWindow() ? window.sessionStorage : window.localStorage
  } catch {
    return undefined
  }
}

export interface DockReport {
  /** Hidden or a rail. */
  collapsed: boolean
  /** A rail only because the width does not fit. */
  noRoom: boolean
  /** Collapsed by the width rule alone (no saved choice). */
  auto: boolean
  /** 360 px fits beside a 280 px canvas: a Show can open the panel. When false, the run view shows the conversation another way. */
  fits: boolean
}

/**
 * The run view's side panel (Live.md 3.6, N6): a resizer in the gutter column, then the panel. 360 to 720 px wide,
 * 448 by default, double-click or Enter on the resizer resets; the width is remembered per window. States
 * (CLAUDE.md "Live run view"): open; hidden (only the user's own Hide, saved); a 40 px rail when the run view is under
 * 900 px with no saved choice, or when 360 px does not fit beside a 280 px canvas. Everything inside stays mounted while
 * hidden or railed, so the draft, the model switch and the decisions survive. Both elements are children of the split
 * grid (the parent), which this component measures and gives `--live-dock-w`.
 *
 * `children` gets `hide`, for the Hide button the panel draws at the end of its tab row.
 */
export function LiveDock({
  children,
  showRequest,
  hideFocus,
  onStateChange,
  revealOn,
  revealOnMount,
  arrival,
  onShowWithoutRoom
}: {
  children: (api: { hide: () => void }) => ReactNode
  /** A changed number opens the panel the way its Show button does (saved). The first value is ignored. */
  showRequest?: number
  /** Runs after the user's own Hide (the run view moves focus to its Conversation button). */
  hideFocus?: () => void
  onStateChange?: (state: DockReport) => void
  /** When this changes to a non-null value (a selected node), the panel opens without saving. */
  revealOn?: string | null
  /** Read at mount only: open now, as `revealOn` would on a change (unless the width says no room). */
  revealOnMount?: boolean
  /** A non-null value (a run id, on arrival from the Usage page) opens the panel at least 480 px wide for this visit. */
  arrival?: string | null
  /** The rail's Show when the panel cannot fit at all: the run view shows the conversation on the stage instead. */
  onShowWithoutRoom?: () => void
}): ReactElement {
  const ref = useRef<HTMLElement>(null)
  const [inner, setInner] = useState(() => readPref() === 'closed')
  const [autoNarrow, setAutoNarrow] = useState(false)
  const [saved, setSavedState] = useState<number | null>(() => readDockWidth(widthStore()))
  // A drag changes the width on every pointer move: the state follows at once, storage once the drag rests (and on unmount).
  const pendingWrite = useRef<{ w: number | null; timer: ReturnType<typeof setTimeout> } | null>(null)
  const flushWrite = (): void => {
    const p = pendingWrite.current
    if (!p) return
    clearTimeout(p.timer)
    pendingWrite.current = null
    writeDockWidth(widthStore(), p.w)
  }
  useEffect(() => flushWrite, [])
  const setSaved = (w: number | null): void => {
    setSavedState(w)
    if (pendingWrite.current) clearTimeout(pendingWrite.current.timer)
    pendingWrite.current = { w, timer: setTimeout(flushWrite, 200) }
  }
  const [parentW, setParentW] = useState(0)
  const [arrivedFor, setArrivedFor] = useState<string | null>(null)
  const arrivedWide = !!arrival && arrivedFor === arrival
  const budget = dockBudget(parentW, arrivedWide ? dockArrivalWidth(saved) : saved)
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement
    if (!parent) return undefined
    const measure = (): void => setParentW(parent.clientWidth)
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(measure)
    ro.observe(parent)
    return () => ro.disconnect()
  }, [])
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement
    if (!parent) return undefined
    parent.style.setProperty('--live-dock-w', `${budget.width}px`)
    return () => {
      parent.style.removeProperty('--live-dock-w')
    }
  }, [budget.width])
  // With no saved choice the panel follows the width of the run view: a rail below 900 px, open above. Window resizes
  // only (a drag of the sidebar or the resizer must not fold it), measured once the resize has settled.
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement
    if (!parent) return undefined
    const apply = (): void => {
      if (readPref()) return
      const narrow = parent.clientWidth < DOCK_RAIL_BELOW
      setAutoNarrow(narrow)
      setInner(narrow)
    }
    apply()
    let timer: ReturnType<typeof setTimeout> | undefined
    const onResize = (): void => {
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        apply()
      }, 120)
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [])
  // A panel only the width folded comes back as soon as the run view is wide enough again, by any growth.
  useLayoutEffect(() => {
    if (!autoNarrow || !inner || parentW < DOCK_RAIL_BELOW || readPref()) return
    setAutoNarrow(false)
    setInner(false)
  }, [parentW, autoNarrow, inner])
  // Declared after the width rule, so on mount an arrival wins over "a rail below 900 px".
  useLayoutEffect(() => {
    if (!arrival) return
    setArrivedFor(arrival)
    setInner(false)
  }, [arrival])
  useLayoutEffect(() => {
    if (!revealOnMount) return
    const parent = ref.current?.parentElement
    if (parent && parent.clientWidth < DOCK_RAIL_BELOW) return
    setInner(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const firstReveal = useRef(true)
  useEffect(() => {
    if (firstReveal.current) {
      firstReveal.current = false
      return
    }
    if (revealOn) setInner(false)
  }, [revealOn])
  const setCollapsed = (c: boolean): void => {
    setAutoNarrow(false)
    setInner(c)
    try {
      localStorage.setItem(PREF_KEY, c ? 'closed' : 'open')
    } catch {
      /* storage unavailable */
    }
  }
  const isCollapsed = inner || !budget.fits
  const noRoom = !inner && !budget.fits
  const auto = inner && autoNarrow
  // The Hide button unmounts under focus: after the user's own Hide focus goes where the run view says.
  const hideClicked = useRef(false)
  const hide = (): void => {
    hideClicked.current = true
    setCollapsed(true)
    requestAnimationFrame(() => {
      hideClicked.current = false
    })
  }
  useEffect(() => {
    if (!hideClicked.current || !isCollapsed) return
    hideClicked.current = false
    if (hideFocus) requestAnimationFrame(hideFocus)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCollapsed])
  // Before the first measure (parentW 0) the panel counts as fitting, so nothing switches away from it on mount.
  const fits = budget.fits || parentW === 0
  useLayoutEffect(() => {
    onStateChange?.({ collapsed: isCollapsed, noRoom, auto, fits })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCollapsed, noRoom, auto, fits])
  const firstShow = useRef(showRequest)
  useEffect(() => {
    if (showRequest === undefined || showRequest === firstShow.current) return
    firstShow.current = showRequest
    if (isCollapsed && budget.fits) setCollapsed(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showRequest])
  const railed = isCollapsed && (noRoom || auto)
  return (
    <>
      {!isCollapsed && (
        <div className="live-resizer motion-grip">
          <ResizeHandle
            label="Resize the side panel"
            edge="start"
            value={budget.width}
            min={DOCK_W.min}
            max={budget.max}
            onChange={(w) => {
              setArrivedFor(null)
              setSaved(w)
            }}
            onReset={() => {
              setArrivedFor(null)
              setSaved(null)
            }}
            testId="side-panel-resize"
          />
        </div>
      )}
      <aside ref={ref} className="live-dock" aria-label="Run panel" data-collapsed={isCollapsed ? 'true' : 'false'} data-testid="run-dock">
        {railed && (
          <div className="live-dock-rail">
            <IconButton
              icon={PanelRightOpen}
              label="Show run panel"
              size="sm"
              expanded={false}
              onClick={() => {
                // With no room for 360 px beside the canvas, opening would change nothing on screen: show the
                // conversation on the stage instead (the user's own action; "Show agents" switches back).
                if (!budget.fits && onShowWithoutRoom) onShowWithoutRoom()
                else setCollapsed(false)
              }}
            />
          </div>
        )}
        {/* Stays mounted while collapsed so the conversation, the decisions and their state survive. */}
        <div className="live-dock-body" hidden={isCollapsed}>
          {children({ hide })}
        </div>
      </aside>
    </>
  )
}
