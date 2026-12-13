import type { ReactElement, ReactNode } from 'react'
import { useLayoutEffect, useRef, useState } from 'react'
import { PanelRightClose, PanelRightOpen } from 'lucide-react'
import { Tabs, panelDomId, tabDomId } from '../ui/Tabs'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { ResizeHandle } from '../layout/ResizeHandle'
import { usePersistedWidth } from '../../lib/panelWidth'
import { clampDockWidth, DOCK_W } from './dockWidth'

export type PanelTab = 'role' | 'catalog'

const PANEL_TABS = [
  { id: 'role', label: 'Role', testId: 'team-panel-tab-role' },
  { id: 'catalog', label: 'Catalog', testId: 'team-panel-tab-catalog' }
]

/**
 * The Team page's dock (`.og-dock`, Team.md section 2): a card beside the chart with the Role / Catalog switch and "Hide
 * panel" in its header, then the panel body, which scrolls on its own. Only the user's own Hide hides it; a hidden dock
 * leaves a narrow rail with "Show team panel". The width is the user's (drag the handle, 360 to 720 px, default 448,
 * double-click resets; `orgai.teamDockW`); under 1100 px the dock sits under the chart at full width and the handle goes.
 */
export default function TeamDock({
  open,
  onOpenChange,
  tab,
  onTabChange,
  children
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  tab: PanelTab
  onTabChange: (tab: PanelTab) => void
  children: ReactNode
}): ReactElement {
  const ref = useRef<HTMLElement>(null)
  const [saved, setSaved] = usePersistedWidth('orgai.teamDockW')
  const width = clampDockWidth(saved)
  // The handle only exists while the dock sits beside the chart (the layout is two columns).
  const [beside, setBeside] = useState(true)
  useLayoutEffect(() => {
    const layout = ref.current?.parentElement
    if (!layout) return undefined
    layout.style.setProperty('--team-dock-w', `${width}px`)
    return () => {
      layout.style.removeProperty('--team-dock-w')
    }
  }, [width])
  useLayoutEffect(() => {
    const layout = ref.current?.parentElement
    if (!layout || typeof ResizeObserver === 'undefined') return undefined
    const measure = (): void => setBeside(getComputedStyle(layout).gridTemplateColumns.trim().split(/\s+/).length > 1)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(layout)
    return () => ro.disconnect()
  }, [])
  const hide = (): void => {
    onOpenChange(false)
    // The Hide button goes away under focus: the rail's Show button takes it.
    window.requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('.team-dock-rail button')?.focus({ preventScroll: true }))
  }
  if (!open) {
    return (
      <aside ref={ref} className="team-dock" id="team-panel" aria-label="Team panel" data-collapsed="true">
        <div className="team-dock-rail">
          <IconButton icon={PanelRightOpen} label="Show team panel" size="sm" expanded={false} onClick={() => onOpenChange(true)} testId="team-panel-show" />
        </div>
      </aside>
    )
  }
  return (
    <aside ref={ref} className="team-dock ui-card" id="team-panel" aria-label="Team panel" data-collapsed="false">
      {beside && (
        <ResizeHandle
          label="Resize team panel"
          edge="start"
          value={width}
          min={DOCK_W.min}
          max={DOCK_W.max}
          onChange={(w) => setSaved(w)}
          onReset={() => setSaved(null)}
          testId="team-panel-resize"
        />
      )}
      <div className="team-dock-head">
        <div className="team-panel-tabs" data-testid="team-panel-tabs">
          <Tabs tabs={PANEL_TABS} value={tab} onChange={(id) => onTabChange(id as PanelTab)} label="Panel shows" idPrefix="team-panel" compact />
        </div>
        <Button variant="ghost" size="sm" icon={PanelRightClose} onClick={hide} testId="team-panel-hide">
          Hide panel
        </Button>
      </div>
      <div className="team-dock-body" role="tabpanel" id={panelDomId('team-panel', tab)} aria-labelledby={tabDomId('team-panel', tab)}>
        {children}
      </div>
    </aside>
  )
}
