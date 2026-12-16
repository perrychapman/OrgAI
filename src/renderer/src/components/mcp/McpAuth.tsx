import type { ReactElement } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { Bot, CircleAlert, Package, ShieldAlert, ShieldCheck, ShieldX, User } from 'lucide-react'
import type { McpAuthStatus, McpAuthTarget, McpServerSource } from '@shared/types'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { clampLabel } from '../../lib/clampLabel'
import { type DevicePage, spelledCode } from '../../lib/connectorFlow'
import { DeviceCodeStep, focusIsLost, useDeviceSignIn } from './DeviceSignIn'
import { errMessage } from './mcpHelpers'
import { relativeTime } from './mcpLibraryHelpers'

/** Authorization state as icon + words (never color alone). Renders nothing for servers that need no sign-in. */
export function AuthChip({ auth }: { auth: McpAuthStatus }): ReactElement | null {
  if (auth.state === 'notRequired') return null
  const expiry = auth.state === 'authorized' ? relativeTime(auth.expiresAt) : undefined
  return (
    <span className="mcp-auth" data-testid="mcp-auth-status" data-state={auth.state}>
      {auth.state === 'notAuthorized' && (
        <Badge tone="warning" icon={ShieldAlert}>
          Not authorized
        </Badge>
      )}
      {auth.state === 'authorized' && (
        <Badge tone="success" icon={ShieldCheck}>
          Authorized
        </Badge>
      )}
      {auth.state === 'expired' && (
        <Badge tone="warning" icon={ShieldX}>
          Expired
        </Badge>
      )}
      {auth.state === 'error' && (
        <Badge tone="danger" icon={CircleAlert}>
          Authorization failed
        </Badge>
      )}
      {auth.state === 'authorized' && auth.account && <span className="muted mcp-auth-detail">as {clampLabel(auth.account, 200)}</span>}
      {expiry && <span className="muted mcp-auth-detail">expires {expiry}</span>}
      {auth.state === 'error' && auth.error && <span className="invalid-text mcp-auth-detail">{clampLabel(auth.error, 200)}</span>}
    </span>
  )
}

/**
 * Authorize / Reauthorize / Try again for a remote server, with the pending state ("Waiting for your browser…" and
 * Cancel) and, when the authorization server has no dynamic registration, write-only client id and secret inputs.
 * The client secret lives in state only until the call settles.
 */
export function AuthorizeControl({
  target,
  auth,
  serverName,
  variant = 'secondary',
  onChanged,
  devicePage
}: {
  target: McpAuthTarget
  auth: McpAuthStatus
  serverName: string
  variant?: 'primary' | 'secondary'
  onChanged?: (status: McpAuthStatus) => void
  /**
   * A device sign-in entry ("Sign in with GitHub"): the page (host and path) the code is typed on, from the catalog. Only
   * exactly this page gets an Open link; without it the page stays plain text. Any entry can still show a code.
   */
  devicePage?: DevicePage
}): ReactElement | null {
  const id = useId()
  const [pending, setPending] = useState(false)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [last, setLast] = useState<McpAuthStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Device sign-in: the same hook and step as the connector dialog. A code only arrives for an oauthDevice entry.
  const device = useDeviceSignIn(devicePage?.host ?? 'the sign-in page', 'codeShown')
  const shown = last ?? auth
  const needsClient = shown.needsClientId === true || auth.needsClientId === true
  const code = device.state.step === 'code' ? device.state : null
  const failure = device.state.step === 'failed' ? device.state.message : shown.state === 'error' ? shown.error : undefined
  // An entry from a device sign-in variant gets a code, not a browser window.
  const isDevice = !!devicePage || device.state.step === 'code'
  const authorizeId = `${id}-authorize`
  // The sign-in ended (cancelled, failed, done): the focused Copy code or Cancel is gone, so focus goes back to Authorize
  // unless the user already moved on to something that is still on screen.
  const wasPending = useRef(false)
  useEffect(() => {
    const was = wasPending.current
    wasPending.current = pending
    if (was && !pending && focusIsLost()) document.getElementById(authorizeId)?.focus()
  }, [pending, authorizeId])

  if (auth.state === 'notRequired' || auth.state === 'authorized') return null

  const label = shown.state === 'expired' ? 'Reauthorize' : shown.state === 'error' ? 'Try again' : 'Authorize'

  const start = async (): Promise<void> => {
    if (pending) return
    setPending(true)
    setError(null)
    try {
      const withClient = needsClient && clientId.trim() ? { clientId: clientId.trim(), ...(clientSecret ? { clientSecret } : {}) } : {}
      const status = await device.run(target, () => window.orgai.mcp.authorize({ ...target, ...withClient }))
      if (!status) return
      // A cancelled or superseded device sign-in ends quietly: back to the start, no error.
      const quiet = status.errorCode === 'cancelled' || status.errorCode === 'superseded'
      setLast(quiet ? null : status)
      if (status.state === 'authorized') {
        setClientId('')
        setClientSecret('')
        onChanged?.(status)
      } else if (status.state === 'error' && !quiet) onChanged?.(status)
    } catch (e) {
      setError(errMessage(e))
    } finally {
      setPending(false)
    }
  }
  const cancel = (): void => {
    setClientSecret('')
    device.cancel()
  }

  return (
    <div className="mcp-authorize" data-testid={pending ? 'mcp-authorize-pending' : undefined}>
      <span className="sr-only" aria-live="polite">
        {code ? `Your sign-in code is ${spelledCode(code.userCode)}.` : pending ? (isDevice ? 'Getting a sign-in code' : 'Waiting for your browser') : ''}
      </span>
      {pending ? (
        <>
          {code ? (
            <DeviceCodeStep state={code} service={devicePage?.host ?? 'the sign-in page'} page={devicePage} announce={false} testId="mcp-device-signin" />
          ) : (
            <span className="muted" aria-hidden="true">
              {isDevice ? 'Getting a sign-in code…' : 'Waiting for your browser…'}
            </span>
          )}
          <Button size="sm" onClick={cancel}>
            Cancel
          </Button>
        </>
      ) : (
        <>
      {needsClient && (
        <div className="mcp-client-inputs" role="group" aria-label={`OAuth app for ${serverName}`}>
          <p className="muted">This server needs an OAuth app registered with the provider. Enter its client ID.</p>
          <div className="field mcp-field">
            <label htmlFor={`${id}-cid`}>Client ID</label>
            <Input id={`${id}-cid`} mono value={clientId} autoComplete="off" spellCheck={false} onChange={setClientId} />
          </div>
          <div className="field mcp-field">
            <label htmlFor={`${id}-sec`}>Client secret (optional)</label>
            <Input id={`${id}-sec`} mono type="password" value={clientSecret} autoComplete="off" spellCheck={false} onChange={setClientSecret} />
            <span className="hint">Encrypted on this computer. Never shown again.</span>
          </div>
        </div>
      )}
      <div className="mcp-authorize-row">
        <Button id={authorizeId} size="sm" variant={variant} testId="mcp-library-authorize" ariaLabel={`${label} ${serverName}`} disabled={needsClient && !clientId.trim()} onClick={() => void start()}>
          {label}
        </Button>
      </div>
      {failure && !needsClient && (
        <p className="invalid-text mcp-auth-error" role="alert">
          {failure}
        </p>
      )}
      {error && (
        <p className="invalid-text mcp-auth-error" role="alert">
          {error}
        </p>
      )}
        </>
      )}
    </div>
  )
}

/** Where a server came from. 'library' (a linked project row) has its own Library badge in the row. */
export function SourceBadge({ source }: { source: McpServerSource }): ReactElement {
  if (source === 'registry')
    return (
      <Badge tone="info" icon={Package}>
        Registry
      </Badge>
    )
  if (source === 'agent')
    return (
      <Badge tone="warning" icon={Bot} title="An agent requested this server and you approved it.">
        Agent
      </Badge>
    )
  return <Badge icon={User}>You</Badge>
}
