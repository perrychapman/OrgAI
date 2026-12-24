import type { ReactElement } from 'react'
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ConnectionInfo, ProxyConnection } from '@shared/types'
import { useAppStore } from '../../store/useAppStore'
import { appSecretReason } from '@shared/view/secretNotices'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { ProgressSteps } from '../ui/ProgressSteps'
import { SecretField } from '../ui/SecretField'
import { Switch } from '../ui/Switch'
import { useConfirm } from '../ui/ConfirmDialog'
import { relativeTime } from '../../lib/remap'
import { cleanIpcError } from '../../lib/ipcError'
import { connectionKindLabel } from '../../lib/connectionLabel'
import { KEY_REMOVED_RE, checkLines, reportsNote } from '../../lib/proxyChecks'
import { hostOf, proxyFormBaseUrls, validateProxyForm } from '../../lib/proxyForm'
import TierEditor from './TierEditor'
import { ReportingSwitch } from './AddProxyDialog'
import { DefaultGroup, Group, ModelsGroup, StatusBanners } from './ProviderParts'
import { PopupFrame } from './PopupFrame'
import { ProxyFields, proxyKeyHint } from './ProxyFields'
import { useConnectionsAnnounce } from './announce'
import { testSteps, usedByText } from './providerModel'
import { useProvidersPane } from './providersPane'

function routeKey(route: ProxyConnection): string {
  return JSON.stringify([route.anthropicBaseUrl, route.openaiBaseUrl, route.modelsUrl])
}

const FALLBACK_OPTIONS = [
  {
    key: 'budgetFallback',
    label: 'Switch tiers when budget runs out',
    testId: 'proxy-budget-fallback',
    description: 'For new team and Ask runs, Claude and Codex agents can switch to the most capable compatible tier on this gateway. This includes subagents. Higher tiers may cost more.'
  },
  {
    key: 'reportServerFallback',
    label: 'Retry delegated Codex work after server errors',
    testId: 'proxy-report-server-fallback',
    description: 'After repeated upstream server errors with no output or reported usage, a Codex subagent can try another compatible model on this gateway. The retry may cost more.'
  }
] as const

/**
 * The proxy pop-up (Providers.md 3.4): Address, Key and Last test on the left; the tiers, models and Used by on the
 * right; Remove proxy, Save changes, Close and Test and connect in the footer. Same calls, validation, confirmations
 * and notices as the old proxy card. The key is write-only (SecretField); nothing here shows or logs it.
 */
export default function ProxyProvider({
  info,
  onClose,
  onRemoved,
  existingNames
}: {
  info: ConnectionInfo
  onClose: () => void
  onRemoved: (name: string) => void
  /** Names of the other connections, for the duplicate check. */
  existingNames: string[]
}): ReactElement {
  const conn = info.connection as ProxyConnection
  const id = conn.id
  const name = conn.name
  const pane = useProvidersPane()
  const setInfo = useAppStore((s) => s.setConnectionInfo)
  const loadModels = useAppStore((s) => s.loadModels)
  const models = useAppStore((s) => s.models[id])
  const announce = useConnectionsAnnounce()
  const { confirm, dialog } = useConfirm()
  const state = info.status.state
  const connected = state === 'connected'
  const usedBy = info.usedBy ?? []
  const testingSince = pane.testing[id]
  const testing = testingSince !== undefined
  const reasonId = useId()

  const [busy, setBusy] = useState<null | 'refresh' | 'save'>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [showErrors, setShowErrors] = useState(false)
  const keyMutation = useRef(false)
  const savingChanges = useRef(false)
  const saved = {
    name: conn.name,
    anthropicBaseUrl: conn.anthropicBaseUrl,
    openaiBaseUrl: conn.openaiBaseUrl ?? '',
    modelsUrl: conn.modelsUrl ?? '',
    litellmFeatures: conn.litellmFeatures ?? conn.kind === 'litellm',
    budgetFallback: conn.budgetFallback === true,
    reportServerFallback: conn.reportServerFallback === true
  }
  const [values, setValues] = useState(saved)
  const savedKey = JSON.stringify(saved)
  useEffect(() => {
    setValues(JSON.parse(savedKey))
  }, [savedKey])
  const dirty = JSON.stringify(values) !== savedKey
  const expectedRoute = {
    anthropicBaseUrl: conn.anthropicBaseUrl,
    openaiBaseUrl: conn.openaiBaseUrl,
    modelsUrl: conn.modelsUrl
  }
  const routeDirty = values.anthropicBaseUrl !== saved.anthropicBaseUrl ||
    values.openaiBaseUrl !== saved.openaiBaseUrl || values.modelsUrl !== saved.modelsUrl
  const addressHint = saved.budgetFallback || saved.reportServerFallback
    ? 'Saving new addresses turns off gateway fallback. You can re-enable it after saving.'
    : 'Save address changes before entering a key.'
  const keyEntryBlocked = routeDirty || busy === 'save'
  const savedRouteKey = routeKey(conn)
  const keyFieldKey = JSON.stringify([id, savedRouteKey, routeDirty])
  const lostKeyFocus = useRef(false)
  const keyFieldRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    return () => { lostKeyFocus.current = node.contains(document.activeElement) }
  }, [])
  useLayoutEffect(() => {
    if (!lostKeyFocus.current) return
    lostKeyFocus.current = false
    if (document.activeElement !== document.body) return
    document.getElementById(`pc-${id}-anthropicBaseUrl`)?.focus()
    announce(`${name}: key entry reset after the address changed.`)
  }, [keyFieldKey, id, name, announce])
  const errors = validateProxyForm({ ...values, kind: conn.kind }, existingNames)
  const hasErrors = Object.keys(errors).length > 0

  const currentInfo = (): ConnectionInfo | undefined =>
    useAppStore.getState().connections?.find((item) => item.connection.id === id)

  const routeStillDisplayed = (): boolean => {
    const current = currentInfo()?.connection as ProxyConnection | undefined
    return current !== undefined && routeKey(current) === savedRouteKey
  }

  useEffect(() => {
    if (connected && !models) void loadModels(id)
  }, [connected, models, id, loadModels])

  // The timed cue over the one test call (B11): re-render while it runs so the "now" mark can move. Never a result.
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!testing) return undefined
    const t = setInterval(() => setTick((n) => n + 1), 300)
    return () => clearInterval(t)
  }, [testing])

  // Save changes and Save key unmount their own button; focus goes to the action that logically follows (Test and
  // connect). Runs after every commit while a request is pending, so it waits for the button to remount and become
  // enabled instead of racing the re-render with timers.
  const wantTestFocus = useRef(0)
  const [focusTick, setFocusTick] = useState(0)
  const focusTestSoon = (): void => {
    wantTestFocus.current = Date.now() + 3000
    setFocusTick((n) => n + 1)
    // One late pass in case nothing else re-renders once the buttons settle.
    setTimeout(() => setFocusTick((n) => n + 1), 300)
  }
  useEffect(() => {
    if (!wantTestFocus.current) return
    if (Date.now() > wantTestFocus.current) {
      wantTestFocus.current = 0
      return
    }
    const active = document.activeElement
    // Only rescue focus that was dropped (page body) or sits on a control that just went away.
    if (active && active !== document.body && active.isConnected && !active.closest('[data-testid=secret-field]')) {
      wantTestFocus.current = 0
      return
    }
    const btn = document.querySelector<HTMLButtonElement>(`[data-testid=connection-card][data-provider="${CSS.escape(id)}"] [data-testid=proxy-test]`)
    if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') {
      btn.focus()
      if (document.activeElement === btn) wantTestFocus.current = 0
    }
  })
  void focusTick

  const save = async (): Promise<ConnectionInfo | null> => {
    if (savingChanges.current || keyMutation.current) {
      setError('Wait for the current proxy change to finish.')
      return null
    }
    setShowErrors(true)
    if (hasErrors) {
      document.getElementById(`pc-${id}-${Object.keys(errors)[0]}`)?.focus()
      return null
    }
    savingChanges.current = true
    setBusy('save')
    setError(null)
    setNotice(null)
    try {
      const urlChanged = values.anthropicBaseUrl !== saved.anthropicBaseUrl || values.openaiBaseUrl !== saved.openaiBaseUrl || values.modelsUrl !== saved.modelsUrl || values.litellmFeatures !== saved.litellmFeatures
      const next: ProxyConnection = {
        ...conn,
        name: values.name.trim().replace(/\s+/g, ' '),
        ...proxyFormBaseUrls(values),
        modelsUrl: values.modelsUrl.trim() || undefined,
        litellmFeatures: values.litellmFeatures
      }
      const input = {
        ...next,
        expectedRoute,
        budgetFallbackChange: !routeDirty && values.budgetFallback !== saved.budgetFallback ? values.budgetFallback : undefined,
        reportServerFallbackChange: !routeDirty && values.reportServerFallback !== saved.reportServerFallback ? values.reportServerFallback : undefined
      }
      const res = await window.orgai.connections.update(input)
      setInfo(res)
      // Only after main accepted the change: a failed save never says "Saved".
      setNotice(urlChanged ? 'Changed. Test and connect to apply.' : 'Saved.')
      announce(urlChanged ? `${next.name} changed. Test and connect to apply.` : `${next.name} saved`)
      return res
    } catch (e) {
      setError(cleanIpcError(e))
      return null
    } finally {
      savingChanges.current = false
      setBusy(null)
    }
  }

  const testAndConnect = async (): Promise<void> => {
    if (dirty && !(await save())) return
    setError(null)
    setNotice(null)
    await pane.testProxy(id)
  }

  const refresh = async (): Promise<void> => {
    setBusy('refresh')
    setError(null)
    try {
      const status = await window.orgai.connections.test(id)
      if (currentInfo() !== info || keyMutation.current || savingChanges.current) return
      setInfo({ ...info, status })
      if (status.state === 'connected') await loadModels(id, true)
    } catch (e) {
      setError(cleanIpcError(e))
    } finally {
      setBusy(null)
    }
  }

  const deleteKey = async (): Promise<void> => {
    const users = usedBy.length > 0 ? ` ${usedBy.length === 1 ? 'This project uses it' : 'These projects use it'}: ${usedByText(usedBy)}. They cannot run on ${name} until you add a key again.` : ''
    const ok = await confirm({
      title: `Delete the key for ${name}?`,
      body: <p>The stored key is deleted and {name} is disconnected. The addresses are kept.{users}</p>,
      confirmLabel: 'Delete key',
      danger: true,
      confirmTestId: 'proxy-delete-key-confirm'
    })
    if (!ok) return
    if (keyMutation.current || savingChanges.current) {
      setError('Wait for the current proxy change to finish.')
      return
    }
    if (!routeStillDisplayed()) {
      setError('The proxy address changed. Confirm key deletion again.')
      return
    }
    keyMutation.current = true
    setError(null)
    try {
      const updated = await window.orgai.connections.logout(id)
      if (!routeStillDisplayed()) {
        void useAppStore.getState().loadConnections()
        return
      }
      setInfo(updated)
      setNotice('Key deleted. The addresses are kept.')
      announce(`${name}: key deleted`)
    } catch (e) {
      setError(cleanIpcError(e))
    } finally {
      keyMutation.current = false
    }
  }

  const remove = async (): Promise<void> => {
    const ok = await confirm({
      title: `Remove ${name}?`,
      body: <p>The stored key is deleted. Past runs keep showing the name as &quot;Removed proxy&quot;.</p>,
      confirmLabel: 'Remove proxy',
      danger: true,
      confirmTestId: 'proxy-remove-confirm'
    })
    if (!ok) return
    setError(null)
    try {
      const res = await window.orgai.connections.removeProxy(id)
      useAppStore.setState({ connections: res.connections })
      void useAppStore.getState().loadConnections()
      onRemoved(name)
    } catch (e) {
      // A project started using it meanwhile: main's text names the projects.
      setError(cleanIpcError(e))
    }
  }

  const host = hostOf(conn.anthropicBaseUrl)
  const lines = checkLines(info.status.checks, host)
  const note = reportsNote(info.status.checks)
  // The store's reasons for a key that cannot be read name no terminal command (the Dashboard notice has the buttons).
  const statusDetail = info.status.detail ? appSecretReason(info.status.detail) : undefined
  const keyRemoved = KEY_REMOVED_RE.test(info.status.detail ?? '')
  const kind = connectionKindLabel(conn)
  const summary = useMemo(() => {
    const when = relativeTime(info.status.checkedAt)
    if (state === 'connected') return [kind, models ? `${models.length} models` : info.status.checks?.modelCount != null ? `${info.status.checks.modelCount} models` : '', when ? `updated ${when}` : ''].filter(Boolean).join(' · ')
    if (state === 'connecting') return statusDetail ?? 'Testing the proxy'
    if (state === 'error') return statusDetail ?? 'Something went wrong.'
    return `${kind} · ${statusDetail ?? (conn.hasApiKey ? 'Not connected. Test and connect.' : 'Not connected. Add a key and test.')}`
  }, [state, info.status, statusDetail, kind, models, conn.hasApiKey])

  const blocked = usedBy.length > 0
  const shownError = error ?? pane.testError[id] ?? null
  const checkedWhen = info.status.checkedAt ? relativeTime(info.status.checkedAt) : ''

  return (
    <>
      {dialog}
      <PopupFrame
        info={info}
        detail={summary}
        detailError={state === 'error'}
        left={
          <>
            <StatusBanners
              info={info}
              error={shownError}
              onDismissError={() => {
                setError(null)
                pane.clearTestError(id)
              }}
              errorTestId="proxy-error"
            />
            {keyRemoved && state !== 'error' && (
              <Banner tone="warning" testId="proxy-key-removed">
                {info.status.detail}
              </Banner>
            )}
            <Group title="Address">
              <ProxyFields prefix={`pc-${id}`} values={values} errors={showErrors ? errors : {}} onChange={(p) => setValues((v) => ({ ...v, ...p }))} />
            </Group>
            <Group title="Key">
              <p className="ui-hint" role="status" data-testid="proxy-key-address-status">
                {routeDirty ? addressHint : busy === 'save' ? 'Saving proxy changes…' : ''}
              </p>
              <div key={keyFieldKey} ref={keyFieldRef}>
                <SecretField
                  name={`API key for ${name}`}
                  state={conn.hasApiKey ? 'set' : 'notSet'}
                  hint={proxyKeyHint}
                  disabled={keyEntryBlocked}
                  onSave={async (v) => {
                    if (keyEntryBlocked || savingChanges.current) throw new Error(addressHint)
                    if (keyMutation.current) throw new Error('Wait for the current key change to finish.')
                    if (!routeStillDisplayed()) throw new Error('The proxy address changed. Enter the key again.')
                    keyMutation.current = true
                    try {
                      const input = { id, apiKey: v, expectedRoute }
                      const updated = await window.orgai.connections.setSecret(input)
                      if (!routeStillDisplayed()) {
                        void useAppStore.getState().loadConnections()
                        return
                      }
                      setInfo(updated)
                      setNotice('Key saved. Test and connect to apply.')
                      focusTestSoon()
                    } finally {
                      keyMutation.current = false
                    }
                  }}
                />
              </div>
              {conn.hasApiKey && (
                <div className="ui-line">
                  <Button size="sm" variant="ghost" onClick={() => void deleteKey()} testId="proxy-delete-key">
                    Delete key
                  </Button>
                </div>
              )}
              <ReportingSwitch id={`pc-${id}-litellm`} checked={values.litellmFeatures} onChange={(litellmFeatures) => setValues((v) => ({ ...v, litellmFeatures }))} />
              {notice && !shownError && (
                <p className="ui-hint" data-testid="proxy-notice">
                  {notice}
                </p>
              )}
            </Group>
            <Group
              title="Last test"
              end={
                <>
                  <span className="pp-spacer" />
                  <span className="ui-hint">{testing ? 'Now' : checkedWhen || 'Never'}</span>
                </>
              }
            >
              {testing ? (
                <>
                  {/* The steps move on a timer, not on events (B11): hidden from assistive tech so no step is announced
                      as current without a fact behind it; the status line says only that the test is running. */}
                  <div aria-hidden="true">
                    <ProgressSteps column steps={testSteps(Date.now() - testingSince)} label={`Testing ${name}`} statusLabel="" testId="proxy-test-steps" />
                  </div>
                  <p className="sr-only" role="status">{`Testing ${name}`}</p>
                </>
              ) : lines.length > 0 ? (
                <>
                  <ul className="pp-checks motion-fade" data-testid="proxy-checks" aria-label="What the last test found">
                    {lines.map((l) => (
                      <li key={l.check} className="pp-check" data-testid="proxy-check" data-check={l.check} data-ok={String(l.ok)}>
                        <span className="pp-check-mark" aria-hidden="true" />
                        <span>
                          {l.text}
                          <span className="sr-only">{l.ok === true ? ', passed' : l.ok === false ? ', failed' : ', not checked'}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  {note && (
                    <p className="ui-hint" data-testid="proxy-reports-note">
                      {note}
                    </p>
                  )}
                </>
              ) : info.status.checkedAt ? (
                // Tested, but main reported no checks (no key, a key it cannot read): say what it reported.
                <p className="ui-hint">{statusDetail ?? 'The last test reported no checks.'}</p>
              ) : (
                <p className="ui-hint">Not tested yet. Test and connect to use this proxy.</p>
              )}
            </Group>
            <DefaultGroup info={info} />
          </>
        }
        right={
          <>
            <Group title="Gateway fallback">
              {FALLBACK_OPTIONS.map(({ key, label, description, testId }) => (
                <div className="pp-switch-row" key={key}>
                  <span className="pp-switch-text">
                    <span className="pp-switch-label" aria-hidden="true">{label}</span>
                    <span className="ui-hint" id={`pc-${id}-${key}-desc`}>
                      {routeDirty ? 'Save the addresses before changing this setting.' : description}
                    </span>
                  </span>
                  <Switch
                    checked={!routeDirty && values[key]}
                    onChange={(enabled) => setValues((v) => ({ ...v, [key]: enabled }))}
                    disabled={routeDirty || busy === 'save' || (!conn.anthropicBaseUrl && !saved[key])}
                    label={label}
                    describedBy={`pc-${id}-${key}-desc`}
                    testId={testId}
                  />
                </div>
              ))}
            </Group>
            {connected ? (
              <div className="pp-stack motion-enter">
                <TierEditor
                  info={info}
                  models={models ?? []}
                  onSave={async (c) => {
                    if (keyMutation.current || savingChanges.current) throw new Error('Wait for the current proxy change to finish.')
                    if (!routeStillDisplayed()) throw new Error('The proxy address changed. Review the tier changes again.')
                    savingChanges.current = true
                    try {
                      const next = await window.orgai.connections.update(c)
                      if (routeStillDisplayed()) setInfo(next)
                      else void useAppStore.getState().loadConnections()
                      return next
                    } finally {
                      savingChanges.current = false
                    }
                  }}
                />
                <ModelsGroup info={info} busy={busy === 'refresh'} onRefresh={() => void refresh()} />
              </div>
            ) : (
              <div className="pp-empty">
                <span className="pp-rsum-title">No models yet</span>
                <span className="ui-hint">Models and their tiers appear here when the test passes.</span>
              </div>
            )}
            <Group title="Used by">
              {blocked ? (
                <>
                  <div className="ui-line">
                    {usedBy.slice(0, 5).map((u) => (
                      <Chip as="span" key={u.id}>
                        {u.name}
                      </Chip>
                    ))}
                    {usedBy.length > 5 && <span className="ui-hint">{`and ${usedBy.length - 5} more`}</span>}
                  </div>
                  <p className="field-msg warn" id={reasonId} data-testid="proxy-remove-reason">
                    {name} is used by: {usedByText(usedBy)}. Move those projects to another connection first (Project settings &gt; Models &gt; Connection).
                  </p>
                </>
              ) : (
                <p className="ui-hint">No project uses this proxy.</p>
              )}
            </Group>
          </>
        }
        footStart={
          <Button variant="ghost" className="pp-remove" inert={blocked} ariaDescribedBy={blocked ? reasonId : undefined} onClick={() => void remove()} testId="proxy-remove">
            Remove proxy
          </Button>
        }
        footEnd={
          <>
            {dirty && (
              <Button loading={busy === 'save'} disabled={busy !== null || testing} onClick={() => void save().then((r) => r && focusTestSoon())} testId="proxy-save">
                Save changes
              </Button>
            )}
            <Button onClick={onClose}>Close</Button>
            <Button variant="primary" loading={testing} disabled={busy !== null || testing} onClick={() => void testAndConnect()} testId="proxy-test">
              {testing ? 'Testing…' : connected ? 'Test again' : 'Test and connect'}
            </Button>
          </>
        }
      />
    </>
  )
}
