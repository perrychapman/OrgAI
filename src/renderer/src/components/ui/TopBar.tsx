import type { ReactElement, ReactNode } from 'react'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { IconButton } from './IconButton'

export interface TopBarNav {
  onClick: () => void
  /** Forward uses the native `disabled` attribute (it has nothing to go to); the same for Back. */
  disabled?: boolean
}

/**
 * The top bar: where you are. Back and Forward (28 px icon buttons), the page title as the page's one h1, a `children`
 * slot for tabs or the project name and its kind chip, and an `end` slot. 48 px minimum, glass, sticky.
 * Wiring Alt+Left / Alt+Right to `back` / `forward` is the shell's job; this only draws the controls.
 */
export function TopBar({
  title,
  back,
  forward,
  children,
  end,
  testId
}: {
  title: string
  back?: TopBarNav
  forward?: TopBarNav
  children?: ReactNode
  end?: ReactNode
  testId?: string
}): ReactElement {
  return (
    <header className="ui-top" data-testid={testId}>
      {(back || forward) && (
        <div className="ui-top-nav">
          {back && <IconButton icon={ArrowLeft} label="Back" size="sm" onClick={back.onClick} disabled={back.disabled} testId="topbar-back" />}
          {forward && <IconButton icon={ArrowRight} label="Forward" size="sm" onClick={forward.onClick} disabled={forward.disabled} testId="topbar-forward" />}
        </div>
      )}
      <h1>{title}</h1>
      {children && <div className="ui-top-slot">{children}</div>}
      {end && <div className="ui-top-end">{end}</div>}
    </header>
  )
}
