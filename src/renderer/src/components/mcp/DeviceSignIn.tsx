import type { ReactElement } from 'react'
import { useCallback, useEffect, useId, useReducer, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import type { McpAuthStatus, McpAuthTarget } from '@shared/types'
import { ExtLink } from '../ui/ExtLink'
import { Icon } from '../ui/Icon'
import {
  DEVICE_IDLE,
  type DevicePage,
  type DeviceRunGate,
  type DeviceSignInState,
  createDeviceRunGate,
  deviceExpiryWords,
  deviceSignInReducer,
  spelledCode,
  verificationLink
} from '../../lib/connectorFlow'
import { errMessage } from './mcpHelpers'

/**
 * Device sign-in ("Sign in with GitHub") for one surface: subscribes to the code push only while a sign-in of its own is
 * in flight (from just before the call to just after it settles), numbers its attempts so a late code or result of an
 * older one is ignored, refuses a second start while one is in flight (key repeat), refuses any start after the surface
 * unmounted (so a sign-in whose caller was still adding the entry never runs with nobody to see the code) and cancels a
 * pending sign-in when the surface unmounts. Shared by ConnectorDialog and McpAuth's AuthorizeControl so the flow is
 * written once.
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
  const gateRef = useRef<DeviceRunGate | null>(null)
  if (!gateRef.current) gateRef.current = createDeviceRunGate()
  const gate = gateRef.current
  const unsubscribe = useRef<(() => void) | null>(null)
  const codeShown = useRef(false)
  const serviceRef = useRef(service)
  serviceRef.current = service
  const modeRef = useRef(cancelOnUnmount)
  modeRef.current = cancelOnUnmount
  useEffect(() => {
    if (state.step === 'code') codeShown.current = true
  }, [state.step])

  useEffect(() => {
    gate.mount()
    return () => {
      unsubscribe.current?.()
      unsubscribe.current = null
      // Closing the dialog or leaving the page while waiting stops the sign-in; a re-open starts from nothing.
      const target = gate.dispose()
      if (target && (modeRef.current === 'always' || codeShown.current)) {
        void window.orgai.mcp.cancelAuthorize(target).catch(() => undefined)
      }
    }
  }, [gate])

  const run = useCallback(
    async (target: McpAuthTarget, call: () => Promise<McpAuthStatus>): Promise<McpAuthStatus | null> => {
      const mine = gate.begin(target)
      if (mine === null) return null
      codeShown.current = false
      // Listen only for this sign-in: from before the call (the code can arrive any time after it) until it settles.
      unsubscribe.current?.()
      unsubscribe.current = window.orgai.mcp.onDeviceSignIn?.((update) => dispatch({ type: 'code', update })) ?? null
      dispatch({ type: 'start', attempt: mine, target, at: Date.now() })
      try {
        const status = await call()
        dispatch({ type: 'result', attempt: mine, status, service: serviceRef.current })
        return status
      } catch (e) {
        dispatch({ type: 'error', attempt: mine, message: errMessage(e) })
        return null
      } finally {
        // A newer sign-in (or a cancel) already replaced this subscription: leave that one alone.
        if (gate.current(mine)) {
          unsubscribe.current?.()
          unsubscribe.current = null
        }
        gate.end(mine)
      }
    },
    [gate]
  )

  const cancel = useCallback((): void => {
    const target = gate.cancel()
    if (target) void window.orgai.mcp.cancelAuthorize(target).catch(() => undefined)
    // The cancelled result of this attempt lands on an idle state and is ignored.
    unsubscribe.current?.()
    unsubscribe.current = null
    dispatch({ type: 'reset' })
  }, [gate])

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

/** Focus is "lost" when it is on nothing, on the page body, on a removed element or on a control that is now disabled. */
export function focusIsLost(): boolean {
  const a = document.activeElement
  if (!a || a === document.body || !a.isConnected) return true
  return (a instanceof HTMLButtonElement || a instanceof HTMLInputElement || a instanceof HTMLSelectElement || a instanceof HTMLTextAreaElement) && a.disabled
}

/**
 * The waiting step of a device sign-in: the code (large, monospace, selectable, plain text), Copy code (with a polite
 * "Code copied" or "Could not copy" message), the page to type it on as plain text plus "Open <service>" only when that
 * page is https on exactly the variant's host and path, whether the browser was opened, and a quiet expiry line. The code
 * is announced once through a polite live region that is mounted before it arrives; focus moves to Copy code only when
 * it was lost (the control that started the sign-in is gone), never away from a control the user is on. The caller owns
 * Cancel. Every string from main is rendered as text, never as HTML.
 */
export function DeviceCodeStep({
  state,
  service,
  page,
  announce = true,
  testId = 'device-signin'
}: {
  state: Extract<DeviceSignInState, { step: 'starting' | 'code' }>
  /** The service as the user knows it ("GitHub"). */
  service: string
  page: DevicePage | undefined
  /** False when the caller already has a live region and announces the code itself. */
  announce?: boolean
  testId?: string
}): ReactElement {
  const headingId = useId()
  const copyRef = useRef<HTMLButtonElement>(null)
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')
  const code = state.step === 'code' ? state : null
  const now = useNow(!!code)
  const link = code ? verificationLink(code.verificationUri, page?.host, page?.path) : undefined
  const codeKey = code ? `${code.attempt}:${code.userCode}` : ''

  useEffect(() => {
    if (!codeKey) return
    setCopy('idle')
    if (focusIsLost()) copyRef.current?.focus()
  }, [codeKey])
  useEffect(() => {
    if (copy !== 'copied') return undefined
    const t = setTimeout(() => setCopy('idle'), 1500)
    return () => clearTimeout(t)
  }, [copy])

  const copyCode = (): void => {
    if (!code) return
    const write = navigator.clipboard?.writeText(code.userCode)
    if (!write) {
      setCopy('failed')
      return
    }
    write.then(
      () => setCopy('copied'),
      () => setCopy('failed')
    )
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
            <button ref={copyRef} type="button" className="btn" data-testid="device-copy" onClick={copyCode}>
              <Icon icon={copy === 'copied' ? Check : Copy} size="sm" />
              {copy === 'copied' ? 'Copied' : 'Copy code'}
            </button>
          </div>
          <span className="sr-only" role="status" data-testid="device-copy-status">
            {copy === 'copied' ? 'Code copied' : copy === 'failed' ? 'Could not copy; select the code' : ''}
          </span>
          {copy === 'failed' && (
            <p className="invalid-text device-note" data-testid="device-copy-failed">
              Could not copy. Select the code and copy it yourself.
            </p>
          )}
          <div className="device-page">
            <span className="muted">Type it on this page:</span>
            <div className="device-page-row">
              <code className="mono" data-testid="device-uri">
                {code.verificationUri}
              </code>
              {link && (
                <ExtLink href={link} className="btn sm device-open" testId="device-open">
                  {`Open ${service}`}
                </ExtLink>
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
