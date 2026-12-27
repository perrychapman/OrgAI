import { useId } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { Icon } from './Icon'

/**
 * A button-controlled disclosure: the head is a native button (aria-expanded, aria-controls) with a chevron that turns
 * 90 degrees in 100 ms; the body glides open with the shared `.motion-collapse` recipe (height and opacity; hidden
 * content leaves the tab order). Controlled: the caller keeps `open`. Reduced motion removes the glide and the turn.
 */
export function Disclosure({
  label,
  open,
  onToggle,
  children,
  testId,
  headTestId
}: {
  label: ReactNode
  open: boolean
  onToggle: (next: boolean) => void
  children: ReactNode
  testId?: string
  headTestId?: string
}): ReactElement {
  const bodyId = useId()
  return (
    <div className={open ? 'ui-disc is-open' : 'ui-disc'} data-testid={testId}>
      <button type="button" className="ui-disc-h" aria-expanded={open} aria-controls={bodyId} onClick={() => onToggle(!open)} data-testid={headTestId}>
        <span className="ui-disc-chev" aria-hidden="true">
          <Icon icon={ChevronRight} size="xs" />
        </span>
        {label}
      </button>
      <div id={bodyId} className="motion-collapse" data-collapsed={open ? 'false' : 'true'}>
        <div>
          <div className="ui-disc-b">{children}</div>
        </div>
      </div>
    </div>
  )
}
