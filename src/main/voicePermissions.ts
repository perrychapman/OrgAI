import type { Session, WebContents } from 'electron'

type Trusted = (contents: WebContents, url: string) => boolean

/** One short-lived permission per Dictate action. Never grant a camera or subframe request. */
export function microphonePermissions(session: Session, trusted: Trusted) {
  const armed = new WeakMap<WebContents, number>()
  let closed = false
  const observed = new WeakSet<WebContents>()
  const allowed = (wc: WebContents | null, main: boolean | undefined, url?: string): boolean =>
    !closed && !!wc && main === true && !!url && trusted(wc, url) && Date.now() < (armed.get(wc) ?? 0)
  // Preserve app features that use Chromium permissions, including copying text.
  const other = (permission: string) => ['clipboard-sanitized-write', 'fullscreen', 'notifications', 'openExternal', 'pointerLock'].includes(permission)
  session.setPermissionCheckHandler((wc, permission, _origin, details) => {
    if (permission !== 'media') return other(permission)
    return details.mediaType === 'audio' && allowed(wc, details.isMainFrame, details.requestingUrl)
  })
  session.setPermissionRequestHandler((wc, permission, respond, details) => {
    if (permission !== 'media') return respond(other(permission))
    const types = 'mediaTypes' in details ? details.mediaTypes : undefined
    const grant = types?.length === 1 && types[0] === 'audio' && allowed(wc, details.isMainFrame, details.requestingUrl)
    if (grant) armed.delete(wc)
    respond(grant)
  })
  return {
    trusted,
    dispose() { closed = true },
    arm(wc: WebContents) {
      if (closed) throw new Error('Voice is shutting down.')
      if (!observed.has(wc)) {
        observed.add(wc)
        wc.on('did-start-loading', () => armed.delete(wc))
        wc.on('render-process-gone', () => armed.delete(wc))
      }
      armed.set(wc, Date.now() + 10_000)
    },
    revoke(wc: WebContents) { armed.delete(wc) }
  }
}
