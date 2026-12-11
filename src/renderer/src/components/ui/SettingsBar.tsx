import type { ReactElement, ReactNode } from 'react'
import { createContext, useContext, useMemo } from 'react'

/** What a SettingsBar tells the Selectors inside it: open upward, and the dock sizes. */
export interface SettingsBarContextValue {
  up: boolean
  dock: boolean
}

export const SettingsBarContext = createContext<SettingsBarContextValue>({ up: false, dock: false })

/** The bar's context for Selectors (read by Selector; a Selector outside any bar gets the defaults). */
export function useSettingsBar(): SettingsBarContextValue {
  return useContext(SettingsBarContext)
}

/** The class list of a bar, pure so a test can read it. */
export function settingsBarClass(variant: 'row' | 'dock', up: boolean): string {
  return ['ui-setbar', variant === 'dock' ? 'dock' : '', up ? 'up' : ''].filter(Boolean).join(' ')
}

/**
 * Row of Selectors under a composer or a form (.og-setbar): wraps at gap 6 with a hairline above, or `variant="dock"` for
 * the narrow dock, one line at gap 5 where the items shrink. `up` opens every Selector inside upward (the bar sits at the
 * bottom of the window). Each Selector is one Tab stop; the group is named by `label`.
 */
export function SettingsBar({
  label,
  variant = 'row',
  up = false,
  children,
  testId
}: {
  /** Accessible name of the group ("Run settings"). */
  label: string
  variant?: 'row' | 'dock'
  up?: boolean
  children: ReactNode
  testId?: string
}): ReactElement {
  const ctx = useMemo(() => ({ up, dock: variant === 'dock' }), [up, variant])
  return (
    <SettingsBarContext.Provider value={ctx}>
      <div className={settingsBarClass(variant, up)} role="group" aria-label={label} data-testid={testId}>
        {children}
      </div>
    </SettingsBarContext.Provider>
  )
}
