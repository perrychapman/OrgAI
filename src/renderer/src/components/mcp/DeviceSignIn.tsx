import type { ReactElement } from 'react'
import { useCallback, useEffect, useId, useReducer, useRef, useState } from 'react'
import { Check, Copy, ExternalLink } from 'lucide-react'
import type { McpAuthStatus, McpAuthTarget } from '@shared/types'
import { Icon } from '../ui/Icon'
import { DEVICE_IDLE, type DeviceSignInState, deviceExpiryWords, deviceSignInReducer, spelledCode, verificationLink } from '../../lib/connectorFlow'
import { errMessage } from './mcpHelpers'

/**
 * Device sign-in ("Sign in with GitHub") for one surface: subscribes to the code push for its whole life, numbers its
 * attempts so a late code or result of an older one is ignored, refuses a second start while one is in flight (key
 * repeat), and cancels a pending sign-in when the surface unmounts. Shared by ConnectorDialog and McpAuth's
 * AuthorizeControl so the flow is written once.
 */
export function useDeviceSignIn(
  service: string,
  /**
   * 'always' (the connector dialog, where every pending sign-in is this one's): unmount cancels any pending sign-in.
   * 'codeShown' (AuthorizeControl, which also runs browser sign-ins whose unmount never cancelled them): only one whose
   * code is on screen.
   */
  cancelOnUnmount: 'always' | 'codeShown' = 'always'
): {
  state: DeviceSignInState
  /** Start one sign-in: `call` is the mcp.authorize call. Resolves with its status, or null when refused or it threw. */
  run: (target: McpAuthTarget, call: () => Promise<McpAuthStatus>) => Promise<McpAuthStatus | null>
  /** Cancel the pending sign-in (if any) and go back to the start at once. */
  cancel: () => void
  reset: () => void
} {
  const [state, dispatch] = useReducer(deviceSignInReducer, DEVICE_IDLE)
  const attempt = useRef(0)
  const pending = useRef<McpAuthTarget | null>(null)
  const codeShown = useRef(false)
  const serviceRef = useRef(service)
  serviceRef.current = service
  const modeRef = useRef(cancelOnUnmount)
  modeRef.current = cancelOnUnmount
  useEffect(() => {
    if (state.step === 'code') codeShown.current = true
  }, [state.step])

  useEffect(() => {
    const off = window.orgai.mcp.onDeviceSignIn?.((update) => dispatch({ type: 'code', update }))
    return () => {
      off?.()
      // Closing the dialog or leaving the page while waiting stops the sign-in; a re-open starts from nothing.
      if (pending.current && (modeRef.current === 'always' || codeShown.current)) {
        void window.orgai.mcp.cancelAuthorize(pending.current).catch(() => undefined)
      }
      pending.current = null
    }
  }, [])

  const run = useCallback(async (target: McpAuthTarget, call: () => Promise<McpAuthStatus>): Promise<McpAuthStatus | null> => {
    if (pending.current) return null
    pending.current = target
    codeShown.current = false
    const mine = ++attempt.current
    dispatch({ type: 'start', attempt: mine, target, at: Date.now() })
    try {
      const status = await call()
      dispatch({ type: 'result', attempt: mine, status, service: serviceRef.current })
      return status
    } catch (e) {
      dispatch({ type: 'error', attempt: mine, message: errMessage(e) })
      return null
    } finally {
      if (attempt.current === mine) pending.current = null
    }
  }, [])

  const cancel = useCallback((): void => {
    const target = pending.current
    if (target) void window.orgai.mcp.cancelAuthorize(target).catch(() => undefined)
    // The cancelled result of this attempt lands on an idle state and is ignored.
    pending.current = null
    attempt.current += 1
    dispatch({ type: 'reset' })
  }, [])

  const reset = useCallback((): void => dispatch({ type: 'reset' }), [])
  return { state, run, cancel, reset }
}

/** Re-render every second while mounted (the expiry line); the line itself is never a live region. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [active])
  return now
}

function isTextField(el: Element | null): boolean {
  if (!el) return false
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true
  if (el instanceof HTMLInputElement) return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'image'].includes(el.type)
  return el instanceof HTMLElement && el.isContentEditable
}

/**
 * The waiting step of a device sign-in: the code (large, monospace, selectable, plain text), Copy code, the page to
 * type it on as plain text plus "Open <service>" only when that page is https on exactly `verificationHost`, whether the
 * browser was opened, and a quiet expiry line. The code is announced once through a polite live region that is
 * mounted before it arrives; focus moves to Copy code unless the user is typing in a text field. The caller owns
 * Cancel. Every string from main is rendered as text, never as HTML.
 */
export function DeviceCodeStep({
  state,
  service,
  verificationHost,
  announce = true,
  testId = 'device-signin'
}: {
  state: Extract<DeviceSignInState, { step: 'starting' | 'code' }>
  /** The service as the user knows it ("GitHub"). */
  service: string
  verificationHost: string | undefined
  /** False when the caller already has a live region and announces the code itself. */
  announce?: boolean
  testId?: string
}): ReactElement {
  const headingId = useId()
  const copyRef = useRef<HTMLButtonElement>(null)
  const [copied, setCopied] = useState(false)
  const code = state.step === 'code' ? state : null
  const now = useNow(!!code)
  const link = code ? verificationLink(code.verificationUri, verificationHost) : undefined
  const codeKey = code ? `${code.attempt}:${code.userCode}` : ''

  useEffect(() => {
    if (!codeKey) return
    setCopied(false)
    if (!isTextField(document.activeElement)) copyRef.current?.focus()
  }, [codeKey])
  useEffect(() => {
    if (!copied) return undefined
    const t = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(t)
  }, [copied])

  const copy = (): void => {
    if (!code) return
    void navigator.clipboard
      ?.writeText(code.userCode)
      .then(() => setCopied(true))
      .catch(() => undefined)
  }

  return (
    <section className="device-signin" aria-labelledby={headingId} data-testid={testId} data-step={state.step}>
      <h3 id={headingId} className="device-signin-title">
        {code ? `Enter this code on ${service}` : `Getting a code from ${service}…`}
      </h3>
      {announce && (
        <span className="sr-only" aria-live="polite" data-testid="device-announce">
          {code ? `Your sign-in code is ${spelledCode(code.userCode)}. Enter it on ${service}.` : ''}
        </span>
      )}
      {code && (
        <>
          <div className="device-code-row">
            <code className="mono device-code" data-testid="device-code">
              {code.userCode}
            </code>
            <button ref={copyRef} type="button" className="btn" data-testid="device-copy" onClick={copy}>
              <Icon icon={copied ? Check : Copy} size="sm" />
              {copied ? 'Copied' : 'Copy code'}
            </button>
          </div>
          <div className="device-page">
            <span className="muted">Type it on this page:</span>
            <div className="device-page-row">
              <code className="mono" data-testid="device-uri">
                {code.verificationUri}
              </code>
              {link && (
                <a className="btn sm device-open" href={link} target="_blank" rel="noreferrer noopener" data-testid="device-open">
                  {`Open ${service}`}
                  <Icon icon={ExternalLink} size="xs" />
                </a>
              )}
            </div>
          </div>
          <p className="muted device-note" data-testid="device-browser">
            {code.openedBrowser ? 'OrgAI opened this page in your browser.' : 'OrgAI did not open your browser. Open the page and type the code.'}
          </p>
          <p className="muted device-note" data-testid="device-expiry">
            {deviceExpiryWords(code.expiresAt, now)}
          </p>
        </>
      )}
    </section>
  )
}
