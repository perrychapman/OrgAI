import { useEffect, useRef } from 'react'

/**
 * The settings frame draws a pane's primary actions in its context row, outside the pane's own section component
 * (Settings.md 3, "Primary action"). The buttons there ask the section to act through this small channel: the section
 * that owns the dialog or the list subscribes while it is mounted. Renderer only; nothing crosses IPC.
 */
export type PaneAction = 'skill-new' | 'skill-add-folder' | 'service-add'

const EVENT = 'orgai:settings-pane-action'

/** Ask the mounted pane section to run `action`. Does nothing when no section listens (the pane is not open). */
export function requestPaneAction(action: PaneAction): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<PaneAction>(EVENT, { detail: action }))
}

/** Run `handler` when a context-row button asks for `action`. The latest handler is used; subscribe once per mount. */
export function usePaneAction(action: PaneAction, handler: () => void): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    const on = (e: Event): void => {
      if ((e as CustomEvent<PaneAction>).detail === action) ref.current()
    }
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [action])
}
