import type { ReactElement, ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Icon } from './Icon'
import { iconButtonClass } from './IconButton'

export interface TopBarNav {
  onClick: () => void
  /** Forward uses the native `disabled` attribute (it has nothing to go to); the same for Back. */
  disabled?: boolean
  /** Tooltip with the shortcut, e.g. "Back (Alt+Left)". The accessible name stays "Back" / "Forward". (F6) */
  title?: string
  /** `aria-keyshortcuts`, e.g. "Alt+ArrowLeft". (F6) */
  keys?: string
}

/**
 * The top bar: where you are. Back and Forward (28 px icon buttons in a "History" group), the page title as the page's
 * one h1, a `children` slot for tabs or the project name and its kind chip, and an `end` slot. 48 px minimum, glass,
 * sticky. Wiring Alt+Left / Alt+Right to `back` / `forward` is the shell's job (`useNavButtons` in lib/useNavHistory.ts);
 * this only draws the controls. `titleTip` is the h1's tooltip, for a title CSS may clip (a long project name).
 */
export function TopBar({
  title,
  titleTip,
  back,
  forward,
  children,
  end,
  testId
}: {
  title: string
  titleTip?: string
  back?: TopBarNav
  forward?: TopBarNav
  children?: ReactNode
  end?: ReactNode
  testId?: string
}): ReactElement {
  const navButton = (nav: TopBarNav, label: 'Back' | 'Forward', testIdOf: string): ReactElement => (
    <button type="button" className={iconButtonClass('sm')} aria-label={label} title={nav.title ?? label} aria-keyshortcuts={nav.keys} disabled={nav.disabled} onClick={nav.onClick} data-testid={testIdOf}>
      <Icon icon={label === 'Back' ? ChevronLeft : ChevronRight} size="sm" />
    </button>
  )
  return (
    <header className="ui-top" data-testid={testId}>
      {(back || forward) && (
        <div className="ui-top-nav" role="group" aria-label="History">
          {back && navButton(back, 'Back', 'topbar-back')}
          {forward && navButton(forward, 'Forward', 'topbar-forward')}
        </div>
      )}
      <h1 title={titleTip}>{title}</h1>
      {children && <div className="ui-top-slot">{children}</div>}
      {end && <div className="ui-top-end">{end}</div>}
    </header>
  )
}
