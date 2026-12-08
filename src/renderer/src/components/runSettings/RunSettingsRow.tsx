import type { ReactElement, ReactNode } from 'react'
import { createContext, useContext, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import '../../styles/run-settings.css'

/** The live row's notes line (see RunSettingsRow); null on the start page, where notes stay inside the wrapping row. */
const NoteHost = createContext<{ live: boolean; host: HTMLElement | null }>({ live: false, host: null })

/**
 * The run settings row (docs/design/ux-review-run-start-pre.md): Model, Effort, Permission, Planning (start only), Goal chips in
 * that fixed order, on the New run page (`surface="start"`, a draft) and above the live composer (`surface="live"`, the running
 * run). Each chip is one Tab stop; the row wraps at narrow widths instead of shrinking the chips.
 *
 * The live row has a notes line after it (`.run-settings-notes`, a sibling of the row, not a flex item of it): refusals,
 * status regions and confirmation dialogs of the chips render there through `NoteSlot`. In the open dock the row is one
 * nowrap line, so a note placed inside it was squeezed into a few pixels of width and made the row hundreds of pixels tall.
 */
export function RunSettingsRow({ surface, children }: { surface: 'start' | 'live'; children: ReactNode }): ReactElement {
  const [host, setHost] = useState<HTMLElement | null>(null)
  // A stable value: every chip's NoteSlot (and the dialog portalled through it) re-renders only when the host or surface changes.
  const noteHost = useMemo(() => ({ live: surface === 'live', host }), [surface, host])
  return (
    <>
      <NoteHost.Provider value={noteHost}>
        <div className="run-settings-row" role="group" aria-label="Run settings" data-testid="run-settings" data-surface={surface}>
          {children}
        </div>
      </NoteHost.Provider>
      {surface === 'live' && <div className="run-settings-notes" ref={setHost} data-testid="run-settings-notes" />}
    </>
  )
}

/**
 * Where a chip's non-chip nodes go (notes, status regions, dialogs): the live row's notes line, or in place when there is
 * none (the start page). In a live row nothing is rendered until the host exists, one commit after the row mounts.
 */
export function NoteSlot({ children }: { children: ReactNode }): ReactElement | null {
  const { live, host } = useContext(NoteHost)
  if (!live) return <>{children}</>
  return host ? createPortal(children, host) : null
}
