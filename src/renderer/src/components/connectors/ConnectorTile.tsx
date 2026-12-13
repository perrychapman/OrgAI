import type { ReactElement } from 'react'
import { KeyRound, LogIn, UserRound, Wrench, Zap } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ConnectorEase, ConnectorInfo } from '@shared/types'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Status, type StatusState } from '../ui/Status'
import { tileClass } from '../ui/Tile'
import { EASE_BADGE, clampText, infoEase, stateChip, tileAction } from '../../lib/connectors'
import { isCustomConnector, presetOf } from '../../lib/mcpScope'
import { ConnectorLogo } from './ConnectorLogo'

const EASE_ICON: Record<ConnectorEase, LucideIcon> = { signIn: LogIn, none: Zap, token: KeyRound, ownApp: Wrench }
/** A service's state as the shared Status word and dot (the shape differs too, so colour is never the only signal). */
const STATE: Record<ConnectorInfo['state'], StatusState> = { connected: 'done', needsSetup: 'needs', error: 'failed', available: 'idle' }

/**
 * The method badge (icon and words): how much work connecting this service takes. In a dialog of a service that is not
 * connected (`state`), the chip sits beside "by <vendor>" and reads as the service's state, so it is neutral, never the
 * green of "connected", and the sign-in method says what is true: "Not signed in".
 */
export function EaseBadge({ ease, state }: { ease: ConnectorEase; state?: boolean }): ReactElement {
  const b = EASE_BADGE[ease]
  return (
    <Badge tone={state && b.tone === 'success' ? 'neutral' : b.tone} icon={EASE_ICON[ease]} testId="connector-ease">
      {state && ease === 'signIn' ? 'Not signed in' : b.label}
    </Badge>
  )
}

/** "Yours" (or "From a kit"): told apart from the curated services by text, not colour. */
export function CustomBadge({ info }: { info: ConnectorInfo }): ReactElement {
  const fromKit = presetOf(info)?.origin === 'kit'
  return (
    <Badge tone="neutral" icon={UserRound} testId="connector-custom-badge">
      {fromKit ? 'From a kit' : 'Yours'}
    </Badge>
  )
}

/**
 * One service in the Services card (Settings.md P3.2, a `Tile`): logo and name with the state at the right, one line of
 * description, and one button whose words follow the state (`tileAction`). A service not added yet shows how much work
 * connecting takes instead of a state, except where the button or the group title already says it. The name, the
 * description and the account come from the catalogue or the user: text nodes only.
 */
export function ConnectorTile({ info, onOpen, selected, easeInTitle }: { info: ConnectorInfo; onOpen: () => void; selected?: boolean; easeInTitle?: boolean }): ReactElement {
  const def = info.connector
  const isCustom = isCustomConnector(info)
  const ease = infoEase(info)
  const action = tileAction(info)
  const available = info.state === 'available'
  const chip = stateChip(info)
  const rawAccount = info.state === 'connected' ? info.library?.auth.account : undefined
  const account = rawAccount ? clampText(rawAccount, 200) : undefined
  return (
    <li
      className={tileClass({ selected, className: 'connector-tile' })}
      data-testid="connector-tile"
      data-connector={def.id}
      data-state={info.state}
      data-ease={ease}
      data-custom={isCustom ? 'true' : undefined}
    >
      <div className="connector-tile-head">
        <ConnectorLogo def={def} size="sm" />
        <span className="connector-name" title={def.name}>
          {def.name}
        </span>
        {!available && (
          <span className="connector-tile-state" data-testid="connector-state" data-tone={chip.tone}>
            <Status state={STATE[info.state]}>{account ? 'Connected' : chip.label}</Status>
          </span>
        )}
      </div>
      <span className="connector-desc" title={account ? `${def.description} · ${account}` : def.description}>
        {account ? `${account} · ${def.description}` : def.description}
      </span>
      <div className="connector-tile-act">
        <Button size="sm" variant={action.primary ? 'primary' : 'secondary'} testId="connector-action" ariaLabel={action.aria} onClick={onOpen}>
          {action.label}
        </Button>
        {/* A "Sign in" badge would repeat the "Sign in" button; under "Needs a token" or "Needs your own app" the group title already says the method. */}
        {available && !(ease === 'signIn' || easeInTitle) && (
          <span data-ease={ease} data-testid="connector-ease-wrap">
            <EaseBadge ease={ease} />
          </span>
        )}
        {isCustom && <CustomBadge info={info} />}
      </div>
    </li>
  )
}
