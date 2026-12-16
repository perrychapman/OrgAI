import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import type { ConnectionInfo } from '@shared/types'
import { isProxyConnection } from '@shared/types'
import { Avatar, avatarInitials } from '../ui/Avatar'
import { Status } from '../ui/Status'
import { markOf, providerName, statusOf } from './providerModel'
import { useProvidersPane } from './providersPane'

/**
 * One layout for every provider (Providers.md 2 "Pop-up", orgai.css section 36), inside the app's Dialog (name and
 * subtitle in its head, focus trap, Escape, focus return to the opener): a status line, two columns (how it connects |
 * which models it gives) that scroll on their own, and one footer that stays. `connection-card` and its data attributes
 * sit on the section that holds all three, so the e2e scripts and the atlas find the same hooks as before.
 */
export function PopupFrame({
  info,
  detail,
  detailError,
  left,
  right,
  footStart,
  footEnd
}: {
  info: ConnectionInfo
  /** The status line's facts (`connection-status`): plain text from the code and from main. */
  detail: string
  detailError?: boolean
  left: ReactNode
  right: ReactNode
  footStart?: ReactNode
  footEnd: ReactNode
}): ReactElement {
  const pane = useProvidersPane()
  const id = info.connection.id
  const proxy = isProxyConnection(info.connection)
  const name = providerName(info)
  const status = statusOf(info, !!pane.testing[id])
  const mark = markOf(info)
  // A key being replaced (SecretField: Escape cancels the replace and drops the typed text) keeps its Escape: the
  // pop-up stays open. Everywhere else Escape closes the pop-up.
  const keepEscape = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key !== 'Escape') return
    const t = e.target
    if (t instanceof HTMLInputElement && t.type === 'password' && t.closest('[data-testid=secret-field][data-state=set]')) e.preventDefault()
  }
  return (
    <section
      className="pp"
      data-testid="connection-card"
      data-provider={id}
      data-kind={proxy ? 'proxy' : 'builtin'}
      data-name={name}
      aria-label={`${name} settings`}
      onKeyDownCapture={keepEscape}
    >
      <div className="pp-status">
        <Avatar initials={mark.initials || avatarInitials(name)} hue={mark.hue} />
        <Status state={status.state} testId="provider-status">
          {status.text}
        </Status>
        <p className={detailError ? 'pp-status-detail invalid-text' : 'pp-status-detail'} data-testid="connection-status" title={detail}>
          {detail}
        </p>
      </div>
      <div className="pp-b">
        <div className="pp-col">{left}</div>
        <div className="pp-col">{right}</div>
      </div>
      <div className="pp-f">
        <span className="ui-line pp-f-start">{footStart}</span>
        {footEnd}
      </div>
    </section>
  )
}
