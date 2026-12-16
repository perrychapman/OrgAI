import type { ReactElement, ReactNode } from 'react'
import { createContext, useContext, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { SettingsBarContext, settingsBarClass } from '../ui/SettingsBar'
import '../../styles/run-selectors.css'

/** The live row's notes line (see RunSettingsRow); null on the start page, where notes stay inside the wrapping row. */
const NoteHost = createContext<{ live: boolean; host: HTMLElement | null }>({ live: false, host: null })

/**
 * The run settings bar (docs/design/app-design-system/FOUNDATIONS.md "Selector with menu", "Selector banner"): Model, Effort,
 * Permissions, Planning (start only) and Goal as Selectors in the same fixed order, on the New run page (`surface="start"`,
 * a draft) and above the live composer (`surface="live"`, the running run). Each selector is one Tab stop; choosing applies at
 * once. It draws the SettingsBar look without forking it: the same context and class list as ui/SettingsBar, so the
 * Selectors inside know whether the menu opens up and whether the bar is the dock.
 *
 * The live bar is the dock variant (one line, items shrink, menus open upward) and has a notes line after it
 * (`.run-settings-notes`, a sibling of the bar, not a flex item of it): refusals, status regions and confirmation dialogs of
 * the selectors render there through `NoteSlot`. In the dock the bar is one nowrap line, so a note placed inside it was
 * squeezed into a few pixels of width and made the row hundreds of pixels tall. The start bar wraps and keeps its notes in
 * place. `up` opens the start bar's menus upward (the message box sits low in the window); the live bar always does.
 */
export function RunSettingsRow({ surface, children, up }: { surface: 'start' | 'live'; children: ReactNode; up?: boolean }): ReactElement {
  const [host, setHost] = useState<HTMLElement | null>(null)
  const live = surface === 'live'
  const opensUp = live || !!up
  // A stable value: every selector's NoteSlot (and the dialog portalled through it) re-renders only when the host or surface changes.
  const noteHost = useMemo(() => ({ live, host }), [live, host])
  const bar = useMemo(() => ({ up: opensUp, dock: live }), [opensUp, live])
  return (
    <>
      <NoteHost.Provider value={noteHost}>
        <SettingsBarContext.Provider value={bar}>
          <div className={settingsBarClass(live ? 'dock' : 'row', opensUp)} role="group" aria-label="Run settings" data-testid="run-settings" data-surface={surface}>
            {children}
          </div>
        </SettingsBarContext.Provider>
      </NoteHost.Provider>
      {live && <div className="run-settings-notes" ref={setHost} data-testid="run-settings-notes" />}
    </>
  )
}

/**
 * Where a selector's non-selector nodes go (notes, status regions, dialogs): the live bar's notes line, or in place when
 * there is none (the start page). In a live bar nothing is rendered until the host exists, one commit after the bar mounts.
 */
export function NoteSlot({ children }: { children: ReactNode }): ReactElement | null {
  const { live, host } = useContext(NoteHost)
  if (!live) return <>{children}</>
  return host ? createPortal(children, host) : null
}
