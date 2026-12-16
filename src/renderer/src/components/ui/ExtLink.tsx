import type { ReactElement } from 'react'
import { ExternalLink } from 'lucide-react'
import { httpsUrl } from '../../lib/connectorFlow'
import { Icon } from './Icon'

/**
 * A link that leaves the app (the window-open handler sends it to the browser). Renders nothing unless `href` is https,
 * so a catalog or main-supplied string is never made into any other kind of link. `className` replaces the default
 * quiet text-link style (the device sign-in step uses a small button).
 */
export function ExtLink({
  href,
  children,
  className = 'connector-link',
  testId
}: {
  href: string
  children: string
  className?: string
  testId?: string
}): ReactElement | null {
  const safe = httpsUrl(href)
  if (!safe) return null
  return (
    <a className={className} href={safe} target="_blank" rel="noreferrer noopener" data-testid={testId}>
      {children}
      <Icon icon={ExternalLink} size="xs" />
    </a>
  )
}
