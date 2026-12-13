import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { SavedNote } from './SavedNote'
import { SettingsSearch } from './SettingsSearch'
import { navKeyTarget, scrollLeftToShow } from './frameModel'

/** One pane of a settings area: its id (atlas pane id), nav label and the context row's sentence. */
export interface SettingsFramePane {
  id: string
  label: string
  description: string
}

/** DOM id of a pane's tab. Stable so the tabpanel can point at it. */
export const settingsTabId = (idBase: string, group: string, pane: string): string => `${idBase}-tab-${group}-${pane}`
/** DOM id of the area's tabpanel. */
export const settingsPanelId = (idBase: string): string => `${idBase}-panel`

const NARROW = '(max-width: 760px)'

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(NARROW).matches)
  useEffect(() => {
    const mq = window.matchMedia?.(NARROW)
    if (!mq) return undefined
    const on = (): void => setNarrow(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return narrow
}

/**
 * The nav card (`.og-setnav`): one native tablist (roving tabindex, all four arrows, Home, End; picking follows focus),
 * a column beside the pane, a horizontal scrolling row at 760 px and under, where the active tab is kept in view.
 */
function SettingsNavCard({
  label,
  heading,
  group,
  panes,
  active,
  idBase,
  onSelect
}: {
  label: string
  heading?: string
  group: string
  panes: readonly SettingsFramePane[]
  active: string
  idBase: string
  onSelect: (pane: string) => void
}): ReactElement {
  const narrow = useNarrow()
  const listRef = useRef<HTMLDivElement>(null)
  // Keep the active tab inside a horizontal row (a deep link to the last pane, a pointer pick near the edge). Only the
  // row's own scrollLeft moves; nothing outside it scrolls.
  useLayoutEffect(() => {
    const list = listRef.current
    const tab = list ? document.getElementById(settingsTabId(idBase, group, active)) : null
    if (!list || !tab || list.scrollWidth <= list.clientWidth) return
    const next = scrollLeftToShow(list.scrollLeft, list.clientWidth, tab.offsetLeft, tab.offsetWidth)
    if (next !== null) list.scrollLeft = next
  }, [active, narrow, idBase, group])
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const from = panes.findIndex((p) => document.activeElement?.id === settingsTabId(idBase, group, p.id))
    const next = navKeyTarget(e.key, from, panes.length)
    if (next === null) return
    e.preventDefault()
    onSelect(panes[next].id)
    document.getElementById(settingsTabId(idBase, group, panes[next].id))?.focus()
  }
  return (
    <nav className="ui-card settings-navcard" aria-label={label}>
      {heading && (
        <p className="settings-navcard-label" title={heading}>
          {heading}
        </p>
      )}
      <div ref={listRef} className="settings-navcard-tabs" role="tablist" aria-label={`${label} sections`}aria-orientation={narrow ? 'horizontal' : 'vertical'} onKeyDown={onKeyDown}>
        {panes.map((p) => {
          const on = p.id === active
          return (
            <button
              key={p.id}
              type="button"
              role="tab"
              id={settingsTabId(idBase, group, p.id)}
              className={`settings-navcard-tab${on ? ' is-active' : ''}`}
              aria-selected={on}
              aria-controls={on ? settingsPanelId(idBase) : undefined}
              tabIndex={on ? 0 : -1}
              data-testid={`settings-tab-${group}-${p.id}`}
              onClick={() => onSelect(p.id)}
            >
              {p.label}
            </button>
          )
        })}
      </div>
    </nav>
  )
}

/**
 * The settings frame both areas share (Settings.md and ProjectSettings.md, the frame parts; impl/F8.md): a context row
 * (the pane's sentence as the area's focusable `h2.settings-pane-title`, settings search, the "Saved" note, optional
 * actions) that stays put, then the scroller with the page: the nav card in 3 columns and the active pane in 9. Only the
 * active pane renders, inside the one `tabpanel`. A pane picked by the user fades in (`motion-view`); first render and
 * deep links swap with no motion. `top` is the area's top bar (App settings draws one; a project tab has the project's).
 */
export function SettingsFrame({
  idBase,
  group,
  navLabel,
  navHeading,
  panes,
  active,
  onSelect,
  top,
  banner,
  actions,
  error,
  children
}: {
  /** Namespaces the tab, panel and heading ids ('app-settings', 'project-settings'). */
  idBase: string
  /** 'app' or 'project': the tab test ids read `settings-tab-<group>-<pane>`. */
  group: 'app' | 'project'
  /** Accessible name of the nav and its tablist ("Settings", "Project settings"). */
  navLabel: string
  /** Visible label above the tabs (the project's name); none in App settings. */
  navHeading?: string
  panes: readonly SettingsFramePane[]
  active: string
  onSelect: (pane: string) => void
  top?: ReactNode
  /** A notice between the top bar and the context row (App settings' navigate banner). */
  banner?: ReactNode
  /** At most one primary action for the pane, at the right of the context row. */
  actions?: ReactNode
  /** A failed page-level load or save, shown above the first card. Plain text. */
  error?: string | null
  children: ReactNode
}): ReactElement {
  const scroller = useRef<HTMLDivElement>(null)
  // Only a pane the user picked arrives with the view recipe; first render and deep links swap with no motion.
  const [picked, setPicked] = useState<string | null>(null)
  const pane = panes.find((p) => p.id === active) ?? panes[0]
  // Any pane change (a pick, a deep link, a search hit) starts the new pane at the top; a section landing scrolls after.
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0
  }, [active])
  return (
    <div className="settings-frame" data-area={group}>
      {top}
      {banner}
      <div className="settings-ctx-wrap">
        <div className="ui-ctx settings-ctx">
          <h2 className="ui-sum settings-pane-title" id={`${idBase}-pane-title`} tabIndex={-1}>
            <span className="sr-only">{pane?.label}: </span>
            {pane?.description}
          </h2>
          <SettingsSearch area={group} />
          <SavedNote />
          {actions && <div className="ui-ctx-actions">{actions}</div>}
        </div>
      </div>
      <div className="settings-scroll" ref={scroller}>
        <div className="ui-page settings-page">
          <div className="ui-grid settings-grid-frame">
            <div className="c3 settings-navcell">
              <SettingsNavCard
                label={navLabel}
                heading={navHeading}
                group={group}
                panes={panes}
                active={pane?.id ?? active}
                idBase={idBase}
                onSelect={(id) => {
                  if (id === active) return
                  if (scroller.current) scroller.current.scrollTop = 0
                  setPicked(id)
                  onSelect(id)
                }}
              />
            </div>
            <div
              key={active}
              className={`c9 settings-pane${picked === active ? ' motion-view' : ''}`}
              role="tabpanel"
              id={settingsPanelId(idBase)}
              aria-labelledby={settingsTabId(idBase, group, pane?.id ?? active)}
              data-pane={active}
              data-group={group}
            >
              {error && (
                <p className="field-error settings-pane-error" role="alert">
                  {error}
                </p>
              )}
              {children}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
