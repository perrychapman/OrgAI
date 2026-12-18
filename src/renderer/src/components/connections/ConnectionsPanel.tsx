import type { CSSProperties, ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ConnectionId, ConnectionInfo, ProxyConnection } from '@shared/types'
import { PROXIES_MAX, isProxyConnection, isVirtualProjectId } from '@shared/types'
import { projectConnection } from '@shared/defaults'
import { useAppStore } from '../../store/useAppStore'
import { BrandMark } from '../brand/BrandMark'
import { Avatar, avatarInitials } from '../ui/Avatar'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Select } from '../ui/Select'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { Status } from '../ui/Status'
import { Tile } from '../ui/Tile'
import RemapNotices from '../RemapNotices'
import { SettingsRowsCard, SettingsTiles } from '../settingsFrame/SettingsBlocks'
import { APP_SETTINGS_SECTIONS } from '../../lib/settingsTarget'
import { cleanIpcError } from '../../lib/ipcError'
import { checkLines } from '../../lib/proxyChecks'
import { hostOf } from '../../lib/proxyForm'
import AddProxyDialog from './AddProxyDialog'
import type { ProxyAdded } from './AddProxyDialog'
import ProviderDialog, { type OpenIntent } from './ProviderDialog'
import { ConnectionsAnnounceContext } from './announce'
import { howOf, markOf, planLimit, providerName, statusOf, statusWord, tileLine } from './providerModel'
import { ProvidersPaneContext, type OpenAISignIn, type ProvidersPane } from './providersPane'

const nameOf = (c: ConnectionInfo): string => (isProxyConnection(c.connection) ? c.connection.name : '')

/**
 * App settings > AI providers (Providers.md): one "Your providers" card of tiles (mark, name, status, one line, Connect
 * and Settings), and a pop-up per provider that holds every setting the old cards held. The pane keeps one polite live
 * region, the proxy tests in flight and the ChatGPT sign-in, so closing a pop-up loses neither.
 */
type ConnectionsPanelProps = { welcome: true } | {
  welcome?: false
  runProvider: ConnectionId | undefined
  onRunProviderChange: (provider: ConnectionId | undefined) => Promise<void>
}

export default function ConnectionsPanel(props: ConnectionsPanelProps): ReactElement {
  const runProvider = props.welcome ? undefined : props.runProvider
  const connections = useAppStore((s) => s.connections)
  const error = useAppStore((s) => s.connectionsError)
  const load = useAppStore((s) => s.loadConnections)
  const loadModels = useAppStore((s) => s.loadModels)
  const setInfo = useAppStore((s) => s.setConnectionInfo)
  const projects = useAppStore((s) => s.projects)
  const allModels = useAppStore((s) => s.models)
  const usageByConnection = useAppStore((s) => s.usageByConnection)
  const login = useAppStore((s) => s.login)
  const [busy, setBusy] = useState(false)
  const savingRunProvider = useRef(false)
  /** The pane's one polite live region; pop-ups announce through ConnectionsAnnounceContext. */
  const [live, setLive] = useState('')
  const announce = useCallback((message: string) => {
    // Clear first so a repeated message is read again.
    setLive('')
    setTimeout(() => setLive(message), 50)
  }, [])
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<{ id: string; intent: OpenIntent } | null>(null)
  const [testing, setTesting] = useState<Record<string, number>>({})
  const [testError, setTestError] = useState<Record<string, string>>({})
  const [openai, setOpenAIState] = useState<OpenAISignIn>({ method: 'browser', start: null, signing: false, error: null })
  const [ringed, setRinged] = useState<string | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void load()
  }, [load])

  // Closing just the dialog preserves the device code. Leaving setup loses the Cancel button,
  // so release this step's attempt, including a login whose start resolves after unmount.
  const pending = useRef<{ left: boolean; id?: string }>({ left: false })
  useEffect(() => {
    const attempt = pending.current
    attempt.left = false
    return () => {
      if (!props.welcome) return
      attempt.left = true
      if (attempt.id) void window.orgai.connections.cancelLogin(attempt.id).catch(() => undefined)
    }
  }, [props.welcome])
  const setOpenAI = useCallback((patch: Partial<OpenAISignIn>) => {
    if (pending.current.left) {
      if (patch.start) void window.orgai.connections.cancelLogin(patch.start.loginId).catch(() => undefined)
      return
    }
    if ('start' in patch) pending.current.id = patch.start?.loginId
    setOpenAIState((s) => ({ ...s, ...patch }))
  }, [])
  // The ChatGPT sign-in finishes in the store's `login` slice, also while its pop-up is closed.
  const mine = login && openai.start && login.loginId === openai.start.loginId ? login : null
  useEffect(() => {
    if (!mine) return
    if (mine.state === 'success') {
      setOpenAI({ start: null, signing: false })
      void load().then(() => loadModels('openai', true))
    } else if (mine.state === 'error' || mine.state === 'cancelled') {
      setOpenAI({ start: null, signing: false, error: mine.state === 'cancelled' ? 'Sign-in was cancelled' : (mine.detail ?? 'Sign-in failed') })
    }
  }, [mine, load, loadModels, setOpenAI])

  // Status changes after the first render are read out once, through the pane's live region; a provider that becomes
  // connected gets one accent ring on its tile (motion-ring; none under reduced motion).
  const lastStates = useRef<Map<string, string> | null>(null)
  useEffect(() => {
    if (!connections) return
    const prev = lastStates.current
    const next = new Map(connections.map((c) => [c.connection.id, c.status.state]))
    lastStates.current = next
    if (!prev) return
    for (const c of connections) {
      const was = prev.get(c.connection.id)
      if (was === undefined || was === c.status.state) continue
      announce(`${providerName(c)}: ${statusWord(c.status.state)}`)
      if (c.status.state === 'connected') setRinged(c.connection.id)
    }
  }, [connections, announce])
  // The ring plays once (motion-ring is about 1.1 s); drop the class after it so a later connect can ring again.
  useEffect(() => {
    if (!ringed) return undefined
    const t = setTimeout(() => setRinged(null), 1600)
    return () => clearTimeout(t)
  }, [ringed])

  const testProxy = useCallback(
    async (id: string): Promise<ConnectionInfo | null> => {
      const info = useAppStore.getState().connections?.find((c) => c.connection.id === id)
      const name = info ? providerName(info) : id
      setTesting((t) => ({ ...t, [id]: Date.now() }))
      setTestError((e) => {
        const { [id]: _drop, ...rest } = e
        return rest
      })
      try {
        const next = await window.orgai.connections.connect(id)
        setInfo(next)
        const lines = checkLines(next.status.checks, hostOf((next.connection as ProxyConnection).anthropicBaseUrl)).map((l) => l.text)
        // Only what the call reported: the check lines when it connected, else main's detail. After the short status
        // announcement the store change triggers, so this fuller sentence is the one that stays.
        const sentence = [`${name}: ${statusWord(next.status.state)}`, next.status.state === 'connected' ? lines.join('. ') : next.status.detail].filter(Boolean).join('. ')
        setTimeout(() => announce(sentence), 120)
        if (next.status.state === 'connected') void loadModels(id, true)
        return next
      } catch (e) {
        const msg = cleanIpcError(e)
        setTestError((t) => ({ ...t, [id]: msg }))
        announce(`${name}: ${msg}`)
        return null
      } finally {
        setTesting((t) => {
          const { [id]: _drop, ...rest } = t
          return rest
        })
      }
    },
    [announce, loadModels, setInfo]
  )
  const clearTestError = useCallback((id: string) => setTestError(({ [id]: _drop, ...rest }) => rest), [])
  const pane = useMemo<ProvidersPane>(() => ({ testing, testProxy, testError, clearTestError, openai, setOpenAI }), [testing, testProxy, testError, clearTestError, openai, setOpenAI])

  const refreshAll = async (): Promise<void> => {
    setBusy(true)
    await load()
    await Promise.all(
      (useAppStore.getState().connections ?? []).filter((c) => c.status.state === 'connected').map((c) => loadModels(c.connection.id, true))
    )
    setBusy(false)
  }

  const openProvider = (id: string, intent: OpenIntent): void => {
    // Opening a proxy re-reads the list so "used by" is current (projects change connection elsewhere).
    if (connections?.find((c) => c.connection.id === id && isProxyConnection(c.connection))) void load()
    setOpen({ id, intent })
  }
  const closeProvider = (): void => {
    const id = open?.id
    setOpen(null)
    // The Dialog gives focus back to its opener; when that was not a control here (a pop-up opened after Add proxy),
    // land on the provider's Settings button instead of the page.
    setTimeout(() => {
      const a = document.activeElement
      if (id && (!a || a === document.body)) document.querySelector<HTMLElement>(`[data-testid=provider-tile][data-provider="${CSS.escape(id)}"] .pp-tile-settings`)?.focus()
    }, 60)
  }
  const focusCardHeading = (): void => {
    const h = cardRef.current?.querySelector<HTMLElement>('.ui-card-h > h2')
    if (!h) return
    h.tabIndex = -1
    h.focus()
  }

  const onAdded = (a: ProxyAdded): void => {
    setAdding(false)
    // The new proxy's pop-up opens (Providers.md 3.5), after the Add dialog has started to close.
    setTimeout(() => setOpen({ id: a.id, intent: 'settings' }), 0)
    // After the status announcement, so this fuller sentence is the one that stays.
    setTimeout(() => announce(`${a.name} added. ${a.connected ? 'Connected.' : (a.detail ?? 'Not connected yet.')}`), 250)
  }
  const onRemoved = (name: string): void => {
    setOpen(null)
    announce(`${name} removed`)
    setTimeout(focusCardHeading, 60)
  }

  const proxies = (connections ?? []).filter((c) => isProxyConnection(c.connection))
  const selected = connections?.find((c) => c.connection.id === runProvider)
  const saveRunProvider = async (value: string): Promise<void> => {
    const next = connections?.find((c) => c.connection.id === value)
    if (value && next?.status.state !== 'connected') return
    if (props.welcome || savingRunProvider.current) return
    savingRunProvider.current = true
    try {
      await props.onRunProviderChange(next?.connection.id)
      announce(next ? `New project and engagement runs use ${providerName(next)}.` : 'New runs use each project’s provider settings.')
    } catch (e) {
      announce(cleanIpcError(e))
    } finally {
      savingRunProvider.current = false
    }
  }
  const atMax = proxies.length >= PROXIES_MAX
  const none = connections && connections.every((c) => c.status.state !== 'connected')

  // Projects on each built-in connection, from the projects already in the store (a proxy reports its own usedBy).
  const projectsOn = useMemo(() => {
    const byConn = new Map<string, number>()
    for (const p of projects) {
      if (isVirtualProjectId(p.id) || p.provider.id === 'mock') continue
      const c = projectConnection(p)
      byConn.set(c, (byConn.get(c) ?? 0) + 1)
    }
    return byConn
  }, [projects])

  const openInfo = open ? (connections ?? []).find((c) => c.connection.id === open.id) : undefined

  return (
    <div id={props.welcome ? undefined : APP_SETTINGS_SECTIONS.connections} className="pp-pane">
      <p className="sr-only" role="status" aria-live="polite" aria-hidden={!!openInfo || undefined} data-testid="connections-live">
        {live}
      </p>
      <RemapNotices />
      {error && !connections ? (
        <Banner tone="danger" title="Could not load connections" actions={<Button size="sm" onClick={() => void load()}>Retry</Button>}>
          {error}
        </Banner>
      ) : !connections ? (
        <div className="ui-auto" aria-busy="true" aria-label="Loading connections" style={{ '--min': '220px' } as CSSProperties}>
          {['anthropic', 'openai'].map((id) => (
            <div key={id} className="ui-tile">
              <div className="skeleton" />
              <div className="skeleton" />
            </div>
          ))}
        </div>
      ) : (
        <ConnectionsAnnounceContext.Provider value={announce}>
          <ProvidersPaneContext.Provider value={pane}>
            {!props.welcome && none && <Banner tone="neutral">No connection yet. Connect one to run projects.</Banner>}
            {!props.welcome && (
              <SettingsRowsCard id="appsettings-project-run-provider" title="Projects and engagements">
                <SettingRow
                  id="project-run-provider"
                  title="Provider for new runs"
                  description="Applies to Team and Ask runs you start from a project or engagement."
                  width="select"
                  hint={selected && selected.status.state !== 'connected' ? `Connect ${providerName(selected)} below or choose another provider.` : undefined}
                  control={
                    <Select
                      label="Provider for new runs"
                      describedBy={settingDescId('project-run-provider')}
                      testId="project-run-provider"
                      value={runProvider ?? ''}
                      options={[
                        { value: '', label: 'Use project settings' },
                        ...connections.map((c) => ({
                          value: c.connection.id,
                          label: `${providerName(c)}${c.status.state === 'connected' ? '' : ' (disconnected)'}`,
                          disabled: c.status.state !== 'connected' && c.connection.id !== runProvider
                        }))
                      ]}
                      onChange={(value) => void saveRunProvider(value)}
                    />
                  }
                />
              </SettingsRowsCard>
            )}
            <div ref={cardRef}>
              <SettingsTiles
                id="appsettings-providers-card"
                title="Your providers"
                testId="providers-card"
                hint="One default for new projects and Chat. Projects and roles can use another."
                action={
                  <Button size="sm" testId="proxy-add" inert={atMax} ariaDescribedBy={atMax ? 'proxy-add-reason' : undefined} onClick={() => setAdding(true)}>
                    Add a proxy
                  </Button>
                }
              >
                {connections.map((c) => (
                  <ProviderTile
                    key={c.connection.id}
                    info={c}
                    testing={testing[c.connection.id] !== undefined}
                    ring={ringed === c.connection.id}
                    line={tileLine(c, {
                      used: isProxyConnection(c.connection) ? (c.usedBy?.length ?? 0) : (projectsOn.get(c.connection.id) ?? 0),
                      models: allModels[c.connection.id]?.length ?? (c.status.state === 'connected' ? c.modelCount : 0),
                      plan: planLimit(usageByConnection[c.connection.id], Date.now())
                    })}
                    onSettings={() => openProvider(c.connection.id, 'settings')}
                    onConnect={() => (isProxyConnection(c.connection) ? void testProxy(c.connection.id) : openProvider(c.connection.id, 'connect'))}
                  />
                ))}
              </SettingsTiles>
            </div>
            <div className="ui-line pp-pane-foot">
              {atMax ? (
                <p className="field-msg warn" id="proxy-add-reason" data-testid="proxy-add-reason">
                  {PROXIES_MAX} proxies is the most OrgAI keeps. Remove one to add another.
                </p>
              ) : (
                !props.welcome && <span className="ui-hint">{`${proxies.length} of ${PROXIES_MAX} proxies`}</span>
              )}
              <span className="pp-spacer" />
              <Button size="sm" variant="ghost" loading={busy} title="Reload status and model lists" onClick={() => void refreshAll()}>
                Refresh all
              </Button>
            </div>
            <ProviderDialog
              announcement={live}
              info={openInfo}
              intent={open?.intent ?? 'settings'}
              onClose={closeProvider}
              onRemoved={onRemoved}
              existingNames={['Anthropic', 'OpenAI', ...proxies.filter((p) => p.connection.id !== open?.id).map(nameOf)]}
            />
            <AddProxyDialog open={adding} onClose={() => setAdding(false)} existingNames={proxies.map(nameOf)} onAdded={onAdded} />
          </ProvidersPaneContext.Provider>
        </ConnectionsAnnounceContext.Provider>
      )}
    </div>
  )
}

/** One provider tile (Providers.md 3.1): mark, name, status, one line (ellipsis, full text in its title), Connect and Settings. */
function ProviderTile({
  info,
  testing,
  line,
  ring,
  onSettings,
  onConnect
}: {
  info: ConnectionInfo
  testing: boolean
  line: string
  ring: boolean
  onSettings: () => void
  onConnect: () => void
}): ReactElement {
  const id = info.connection.id
  const proxy = isProxyConnection(info.connection)
  const name = providerName(info)
  const status = statusOf(info, testing)
  const mark = markOf(info)
  const connected = info.status.state === 'connected'
  const proxyUrl = proxy ? (info.connection as ProxyConnection).anthropicBaseUrl : ''
  return (
    <Tile className={ring ? 'pp-tile motion-ring' : 'pp-tile'}>
      <div
        className="pp-tile-in"
        data-testid="provider-tile"
        data-provider={id}
        data-kind={proxy ? 'proxy' : 'builtin'}
        data-name={name}
        data-default={info.isDefault ? 'true' : 'false'}
      >
        <div className="pp-tile-h">
          {proxy ? <Avatar initials={mark.initials || avatarInitials(name)} hue={mark.hue} /> : <BrandMark id={id} />}
          <span className="pp-tile-name" title={name}>
            {name}
          </span>
          <Status state={status.state}>{status.text}</Status>
        </div>
        <p className="ui-hint pp-tile-line" title={`${howOf(info)}. ${line}`}>
          {line || howOf(info)}
        </p>
        <div className="ui-line">
          {!connected &&
            (proxy ? (
              <Button size="sm" loading={testing} disabled={testing || !proxyUrl} ariaLabel={`Test and connect ${name}`} onClick={onConnect} testId="proxy-test-header">
                Connect
              </Button>
            ) : (
              <Button size="sm" ariaLabel={`Connect ${name}`} onClick={onConnect}>
                Connect
              </Button>
            ))}
          <Button size="sm" className="pp-tile-settings" ariaLabel={`${name} settings`} onClick={onSettings}>
            Settings
          </Button>
        </div>
      </div>
    </Tile>
  )
}
