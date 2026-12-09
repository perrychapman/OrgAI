import type { ReactElement } from 'react'
import { CircleAlert, CircleCheck, CircleDashed, KeyRound, LogIn, TriangleAlert, UserRound, Wrench, Zap } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ConnectorEase, ConnectorInfo } from '@shared/types'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { EASE_BADGE, clampText, infoEase, stateChip, tileAction } from '../../lib/connectors'
import { isCustomConnector, presetOf } from '../../lib/mcpScope'
import { ConnectorLogo } from './ConnectorLogo'

const CHIP_ICON = { success: CircleCheck, warning: TriangleAlert, danger: CircleAlert, neutral: CircleDashed }
const EASE_ICON: Record<ConnectorEase, LucideIcon> = { signIn: LogIn, none: Zap, token: KeyRound, ownApp: Wrench }

/** The method badge (icon and words): how much work connecting this service takes. */
export function EaseBadge({ ease }: { ease: ConnectorEase }): ReactElement {
  const b = EASE_BADGE[ease]
  return (
    <Badge tone={b.tone} icon={EASE_ICON[ease]} testId="connector-ease">
      {b.label}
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

/** One service in the gallery: logo, name, one line, and one badge plus one button. */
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
      className={`connector-tile${selected ? ' is-selected' : ''}`}
      data-testid="connector-tile"
      data-connector={def.id}
      data-state={info.state}
      data-ease={ease}
      data-custom={isCustom ? 'true' : undefined}
    >
      <ConnectorLogo def={def} />
      <div className="connector-tile-main">
        <span className="connector-name-row">
          <span className="connector-name" title={isCustom ? def.name : undefined}>
            {def.name}
          </span>
          {isCustom && <CustomBadge info={info} />}
        </span>
        {/* A "Sign in" status badge would repeat the "Sign in" button below it; under "Needs a token" or "Needs your own app" the section title already says the method. */}
        {!(available && (ease === 'signIn' || easeInTitle)) && <span className="connector-meta">
          {available ? (
            <span data-ease={ease} data-testid="connector-ease-wrap">
              <EaseBadge ease={ease} />
            </span>
          ) : (
            <span className="connector-state" data-testid="connector-state" data-tone={chip.tone}>
              <Badge tone={chip.tone === 'warning' ? 'attention' : chip.tone} icon={CHIP_ICON[chip.tone]}>
                {account ? 'Connected' : chip.label}
              </Badge>
              {account && (
                <span className="connector-account" title={account}>
                  {account}
                </span>
              )}
            </span>
          )}
        </span>}
        <span className="connector-desc" title={def.description}>
          {def.description}
        </span>
      </div>
      <div className="connector-tile-act">
        <Button size="sm" variant={action.primary ? 'primary' : 'secondary'} testId="connector-action" ariaLabel={action.aria} onClick={onOpen}>
          {action.label}
        </Button>
      </div>
    </li>
  )
}
