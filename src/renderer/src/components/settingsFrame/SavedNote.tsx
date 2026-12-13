import type { ReactElement } from 'react'
import { useEffect, useState } from 'react'
import { Check, CircleAlert, LoaderCircle } from 'lucide-react'
import { useAppStore } from '../../store/useAppStore'
import { Icon } from '../ui/Icon'
import { savedNoteView } from './frameModel'

/**
 * The settings context row's "Saved" note (Settings.md 3, "Saved note"), driven by the store's `saveStatus`: "Saving…",
 * then "Saved" rising in and fading after two seconds (the time is in the title), or "Save failed: <message>" that stays
 * until the next save. One polite status region, mounted while idle so announcements are not lost.
 */
export function SavedNote(): ReactElement {
  const status = useAppStore((s) => s.saveStatus)
  const [now, setNow] = useState(() => Date.now())
  // A new status re-reads the clock, so a fresh save is measured from now.
  useEffect(() => setNow(Date.now()), [status])
  const view = savedNoteView(status, now)
  useEffect(() => {
    if (view.nextInMs === undefined) return undefined
    const t = setTimeout(() => setNow(Date.now()), view.nextInMs + 10)
    return () => clearTimeout(t)
  }, [view.phase, view.nextInMs])
  const stateClass = view.phase === 'fading' ? 'saved' : view.phase
  return (
    <span className={`save-indicator settings-saved is-${stateClass}`} role="status" aria-live="polite" data-testid="save-indicator" title={view.title}>
      {view.phase === 'saving' && (
        <span>
          <Icon icon={LoaderCircle} size="sm" /> {view.text}
        </span>
      )}
      {(view.phase === 'saved' || view.phase === 'fading') && (
        // Keyed by the save time so each save rises in again; fading keeps the element and drops its opacity.
        <span key={status.at} className="motion-enter motion-exit" data-state={view.phase === 'fading' ? 'out' : undefined}>
          <Icon icon={Check} size="sm" /> {view.text}
        </span>
      )}
      {view.phase === 'error' && (
        <span>
          <Icon icon={CircleAlert} size="sm" /> {view.text}
        </span>
      )}
    </span>
  )
}
