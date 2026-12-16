import type { ReactElement, ReactNode } from 'react'
import { useEffect, useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import type { AnthropicConnection, ConnectionInfo, OpenAIConnection, ProviderConnection } from '@shared/types'
import { useAppStore } from '../../store/useAppStore'
import { appSecretReason } from '@shared/view/secretNotices'
import { Meter } from '../charts/Meter'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { CopyButton } from '../ui/CopyButton'
import { Input } from '../ui/Input'
import { SegmentedControl } from '../ui/SegmentedControl'
import { Status } from '../ui/Status'
import { useConfirm } from '../ui/ConfirmDialog'
import { relativeTime } from '../../lib/remap'
import TierEditor from './TierEditor'
import { DefaultGroup, Group, ModelsGroup, StatusBanners, errText } from './ProviderParts'
import { PopupFrame } from './PopupFrame'
import { planMeters, providerName } from './providerModel'
import { useProvidersPane } from './providersPane'
import { useConnectionsAnnounce } from './announce'

const DISCONNECTED: Record<string, string> = {
  anthropic: 'Signed out. Your Claude Code login is unchanged.',
  openai: 'Signed out. Connect again to use OpenAI models.'
}
const HINT: Record<string, string> = {
  anthropic: 'Sign in with Claude Code to use Claude models.',
  openai: 'Sign in with ChatGPT to use OpenAI models.'
}

/** A framed summary line inside a group (`.og-rsum`): title, one line, one action. */
function Summary({ title, meta, action }: { title: string; meta?: string; action?: ReactNode }): ReactElement {
  return (
    <div className="pp-rsum">
      <span className="pp-rsum-main">
        <span className="pp-rsum-title">{title}</span>
        {meta && <span className="ui-hint">{meta}</span>}
      </span>
      {action}
    </div>
  )
}

/** "Environment variable": the name of the variable the key is read from (never the key). Sanitised to [A-Za-z0-9_]. */
function EnvVarField({ id, value, onChange, onBlur }: { id: string; value: string; onChange: (v: string) => void; onBlur: () => void }): ReactElement {
  return (
    <div className="field">
      <label htmlFor={id}>Environment variable</label>
      <Input id={id} mono value={value} aria-describedby={`${id}-hint`} autoComplete="off" spellCheck={false} onChange={(raw) => onChange(raw.replace(/[^A-Za-z0-9_]/g, ''))} onBlur={onBlur} />
      <span className="hint" id={`${id}-hint`}>
        OrgAI never stores the key. It reads it from this variable when a run starts.
      </span>
    </div>
  )
}

/** The Anthropic and OpenAI pop-ups (Providers.md 3.2, 3.3). Same calls, confirmations and notices as the old cards. */
export function BuiltinProvider({ info, onClose }: { info: ConnectionInfo; onClose: () => void }): ReactElement {
  const id = info.connection.id
  const name = providerName(info)
  const setInfo = useAppStore((s) => s.setConnectionInfo)
  const loadModels = useAppStore((s) => s.loadModels)
  const models = useAppStore((s) => s.models[id])
  const [busy, setBusy] = useState<null | 'refresh' | 'connect'>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const state = info.status.state
  const connected = state === 'connected'

  useEffect(() => {
    if (connected && !models) void loadModels(id)
  }, [connected, models, id, loadModels])

  const save = async (connection: ProviderConnection): Promise<ConnectionInfo> => {
    const next = await window.orgai.connections.update(connection)
    setInfo(next)
    return next
  }
  /** Save a changed auth mode, then re-run the status probe so the pop-up never shows the previous mode's state. */
  const saveAndProbe = async (connection: ProviderConnection): Promise<ConnectionInfo | null> => {
    setNotice(null)
    setError(null)
    let next: ConnectionInfo
    try {
      next = await save(connection)
    } catch (e) {
      setError(errText(e))
      return null
    }
    try {
      const status = await window.orgai.connections.test(id)
      const probed = { ...next, status }
      setInfo(probed)
      if (status.state === 'connected') void loadModels(id, true)
      return probed
    } catch {
      return next
    }
  }
  const saveQuiet = (connection: ProviderConnection): void => {
    save(connection).catch((e: unknown) => setError(errText(e)))
  }
  const refresh = async (): Promise<void> => {
    setBusy('refresh')
    setError(null)
    try {
      const status = await window.orgai.connections.test(id)
      setInfo({ ...info, status })
      if (status.state === 'connected') await loadModels(id, true)
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(null)
    }
  }
  const connect = async (): Promise<void> => {
    setBusy('connect')
    setError(null)
    try {
      setInfo(await window.orgai.connections.connect(id))
      void loadModels(id, true)
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(null)
    }
  }
  const disconnect = async (): Promise<void> => {
    setError(null)
    setNotice(null)
    try {
      if (id === 'anthropic') setInfo(await window.orgai.connections.update({ ...(info.connection as AnthropicConnection), enabled: false }))
      else setInfo(await window.orgai.connections.logout(id))
      setNotice(DISCONNECTED[id])
    } catch (e) {
      setError(errText(e))
    }
  }

  // The store's reasons for a key that cannot be read name no terminal command (the Dashboard notice has the buttons).
  const statusDetail = info.status.detail ? appSecretReason(info.status.detail) : undefined
  const isKey = (info.connection as AnthropicConnection | OpenAIConnection).auth?.kind === 'apiKey'
  const detail = useMemo(() => {
    if (state === 'connected') {
      const auth = isKey ? 'API key' : id === 'anthropic' ? 'Claude Code login' : 'ChatGPT sign-in'
      const when = relativeTime(info.status.checkedAt)
      return [info.status.account, auth, models ? `${models.length} models` : '', when ? `updated ${when}` : ''].filter(Boolean).join(' · ')
    }
    if (state === 'connecting') return statusDetail ?? 'Waiting for the browser sign-in'
    if (state === 'error') return statusDetail ?? 'Something went wrong.'
    if (isKey && statusDetail) return `Not connected: ${statusDetail}`
    return statusDetail ?? HINT[id] ?? ''
  }, [state, info.status, statusDetail, isKey, id, models])

  const signIn =
    id === 'anthropic' ? (
      <AnthropicSignIn conn={info.connection as AnthropicConnection} connected={connected} busy={busy === 'connect'} onSave={saveQuiet} onSaveProbe={saveAndProbe} onConnect={connect} onDisconnect={disconnect} />
    ) : (
      <OpenAISignInGroup conn={info.connection as OpenAIConnection} state={state} connected={connected} busy={busy === 'connect'} onSave={saveQuiet} onSaveProbe={saveAndProbe} onConnect={connect} onDisconnect={disconnect} />
    )

  return (
    <PopupFrame
      info={info}
      detail={detail}
      detailError={state === 'error'}
      left={
        <>
          <StatusBanners info={info} notice={notice} error={error} onDismissNotice={() => setNotice(null)} onDismissError={() => setError(null)} />
          {signIn}
          {id === 'anthropic' && <PlanLimits apiKey={isKey} />}
          <DefaultGroup info={info} />
        </>
      }
      right={
        connected ? (
          <>
            <TierEditor info={info} models={models ?? []} onSave={save} />
            <ModelsGroup info={info} busy={busy === 'refresh'} onRefresh={() => void refresh()} />
          </>
        ) : (
          <div className="pp-empty">
            <span className="pp-rsum-title">No models yet</span>
            <span className="ui-hint">{`Models and their tiers appear here once ${name} is connected.`}</span>
          </div>
        )
      }
      footStart={<span className="ui-hint">Changes apply to runs that start after this.</span>}
      footEnd={
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      }
    />
  )
}

/** Plan limits (Providers.md 3.2): the two plan windows from the store's usage; hidden under an API key; unknown is never 0 %. */
function PlanLimits({ apiKey }: { apiKey: boolean }): ReactElement | null {
  const usage = useAppStore((s) => s.usageByConnection.anthropic)
  const openUsage = useAppStore((s) => s.openUsage)
  const plan = planMeters(usage, apiKey, Date.now())
  if (plan.kind === 'hidden') return null
  return (
    <Group
      title="Plan limits"
      testId="plan-limits"
      end={
        <>
          <span className="pp-spacer" />
          <Button size="sm" variant="link" onClick={() => openUsage()}>
            Usage
          </Button>
        </>
      }
    >
      {plan.kind === 'missing' ? (
        <p className="ui-hint">Plan limits are reported for Claude Code sign-ins.</p>
      ) : (
        <div className="pp-meters">
          {plan.meters.map((m) => (
            <div key={m.label} className="pp-meter">
              <span className="pp-meter-label">{m.label}</span>
              <span className="pp-meter-figure">{m.figure}</span>
              <Meter value={m.value} label={m.sentence} draw={false} />
            </div>
          ))}
        </div>
      )}
    </Group>
  )
}

interface SignInProps<C> {
  conn: C
  connected: boolean
  busy: boolean
  onSave: (c: ProviderConnection) => void
  onSaveProbe: (c: ProviderConnection) => Promise<ConnectionInfo | null>
  onConnect: () => Promise<void>
  onDisconnect: () => Promise<void>
}

function AnthropicSignIn({ conn, connected, busy, onSave, onSaveProbe, onConnect, onDisconnect }: SignInProps<AnthropicConnection>): ReactElement {
  const [envVar, setEnvVar] = useState(conn.auth.kind === 'apiKey' ? conn.auth.envVar : 'ANTHROPIC_API_KEY')
  const isKey = conn.auth.kind === 'apiKey'
  const plan = useAppStore((s) => s.usageByConnection.anthropic?.subscriptionType)
  const { confirm, dialog } = useConfirm()
  const switchAuth = async (kind: string): Promise<void> => {
    // Leaving a working login for a key that may be missing: ask once.
    if (kind === 'apiKey' && connected) {
      const ok = await confirm({ title: 'Switch to API key?', body: 'OrgAI signs out of the Claude login.', confirmLabel: 'Switch to API key' })
      if (!ok) return
    }
    await onSaveProbe({ ...conn, auth: kind === 'apiKey' ? { kind: 'apiKey', envVar: envVar || 'ANTHROPIC_API_KEY' } : { kind: 'subscription' } })
  }
  const planWord = plan ? `${plan.charAt(0).toUpperCase()}${plan.slice(1)} plan` : ''
  return (
    <Group title="Sign-in" className="pp-signin">
      {dialog}
      <SegmentedControl
        label="Sign-in"
        value={isKey ? 'apiKey' : 'subscription'}
        options={[
          { value: 'subscription', label: 'Claude Code login' },
          { value: 'apiKey', label: 'API key' }
        ]}
        onChange={(kind) => void switchAuth(kind)}
      />
      {isKey ? (
        <>
          <EnvVarField
            id="anthropic-env"
            value={envVar}
            onChange={(v) => {
              setEnvVar(v)
              if (v) onSave({ ...conn, auth: { kind: 'apiKey', envVar: v } })
            }}
            onBlur={() => {
              if (envVar) void onSaveProbe({ ...conn, auth: { kind: 'apiKey', envVar } })
            }}
          />
          {connected ? (
            <>
              <Summary title="Connected with a key" action={<Button size="sm" onClick={() => void onDisconnect()}>Sign out of OrgAI</Button>} />
              <p className="ui-hint">Your Claude Code login is not changed.</p>
            </>
          ) : (
            <div className="ui-line">
              <Button variant="primary" size="sm" loading={busy} className="pp-signin-primary" onClick={() => void onConnect()}>
                Connect
              </Button>
            </div>
          )}
        </>
      ) : connected ? (
        <>
          <Summary
            title={planWord ? `Signed in · ${planWord}` : 'Signed in'}
            meta="Uses the Claude Code sign-in on this computer."
            action={<Button size="sm" onClick={() => void onDisconnect()}>Sign out of OrgAI</Button>}
          />
          <p className="ui-hint">Signing out here does not change your Claude Code login.</p>
        </>
      ) : (
        <div className="ui-line">
          <Button variant="primary" size="sm" loading={busy} className="pp-signin-primary" onClick={() => void onConnect()}>
            Connect
          </Button>
          <span className="ui-hint">Uses the Claude Code sign-in on this computer.</span>
        </div>
      )}
    </Group>
  )
}

function OpenAISignInGroup({ conn, state, connected, busy, onSave, onSaveProbe, onConnect, onDisconnect }: SignInProps<OpenAIConnection> & { state: ConnectionInfo['status']['state'] }): ReactElement {
  const pane = useProvidersPane()
  const announce = useConnectionsAnnounce()
  const { method, start, signing, error } = pane.openai
  const [envVar, setEnvVar] = useState(conn.auth.kind === 'apiKey' ? conn.auth.envVar : 'OPENAI_API_KEY')
  const isKey = conn.auth.kind === 'apiKey'

  const signIn = async (): Promise<void> => {
    const attempt = new AbortController()
    pane.setOpenAI({ error: null, signing: true, attempt })
    try {
      const res = await window.orgai.connections.login('openai', method)
      if (attempt.signal.aborted) {
        await window.orgai.connections.cancelLogin(res.loginId).catch(() => undefined)
        pane.setOpenAI({ signing: false, attempt: undefined })
        return
      }
      pane.setOpenAI({ start: res, attempt: undefined })
      // The code box appears with its text, which a screen reader does not read out by itself (review L2).
      if (res.method === 'deviceCode') announce('Code ready. Go to the address shown and enter the code.')
    } catch (e) {
      pane.setOpenAI({ signing: false, error: attempt.signal.aborted ? null : errText(e), attempt: undefined })
    }
  }
  const cancel = async (): Promise<void> => {
    if (!start) {
      // Keep retry disabled until signIn receives and cancels the outstanding ID.
      pane.openai.attempt?.abort()
      return
    }
    await window.orgai.connections.cancelLogin(start.loginId).catch(() => undefined)
    pane.setOpenAI({ start: null, signing: false })
  }

  return (
    <Group title="Sign-in" className="pp-signin">
      <SegmentedControl
        label="Sign-in"
        value={isKey ? 'apiKey' : 'chatgpt'}
        options={[
          { value: 'chatgpt', label: 'ChatGPT sign-in' },
          { value: 'apiKey', label: 'API key' }
        ]}
        onChange={(kind) => void onSaveProbe({ ...conn, auth: kind === 'apiKey' ? { kind: 'apiKey', envVar: envVar || 'OPENAI_API_KEY' } : { kind: 'chatgpt' } })}
      />
      {isKey ? (
        <>
          <EnvVarField
            id="openai-env"
            value={envVar}
            onChange={(v) => {
              setEnvVar(v)
              if (v) onSave({ ...conn, auth: { kind: 'apiKey', envVar: v } })
            }}
            onBlur={() => {
              if (envVar) void onSaveProbe({ ...conn, auth: { kind: 'apiKey', envVar } })
            }}
          />
          {connected ? (
            <>
              <Summary title="Connected with a key" action={<Button size="sm" onClick={() => void onDisconnect()}>Sign out of OrgAI</Button>} />
              <p className="ui-hint">The environment variable is not changed.</p>
            </>
          ) : (
            <div className="ui-line">
              <Button variant="primary" size="sm" loading={busy} className="pp-signin-primary" onClick={() => void onConnect()}>
                Connect
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="ui-hint">Uses your ChatGPT plan. No API key needed.</p>
          {connected ? (
            <>
              <Summary title="Signed in with ChatGPT" action={<Button size="sm" onClick={() => void onDisconnect()}>Sign out of ChatGPT</Button>} />
              <p className="ui-hint">Removes the ChatGPT login OrgAI keeps for Codex.</p>
            </>
          ) : (
            <>
              <div className="ui-line pp-trow">
                <span className="pp-trow-label" aria-hidden="true">
                  Sign in with
                </span>
                <SegmentedControl
                  size="sm"
                  label="Sign-in method"
                  value={method}
                  options={[
                    { value: 'browser', label: 'Browser' },
                    { value: 'deviceCode', label: 'Device code' }
                  ]}
                  onChange={(m) => {
                    if (!signing) pane.setOpenAI({ method: m })
                  }}
                />
              </div>
              {start?.method === 'deviceCode' ? (
                <div className="pp-code" data-testid="device-code">
                  <div className="ui-line">
                    <span className="ui-hint pp-code-k">Go to</span>
                    <span className="mono pp-code-url">{start.verificationUrl}</span>
                    <span className="pp-spacer" />
                    <CopyButton text={start.verificationUrl} label="Copy URL" />
                    <Button size="sm" variant="ghost" icon={ExternalLink} ariaLabel="Open in browser" onClick={() => window.open(start.verificationUrl, '_blank', 'noopener')}>
                      Open
                    </Button>
                  </div>
                  <div className="ui-line">
                    <span className="ui-hint pp-code-k">Enter</span>
                    <span className="pp-usercode" aria-label={`User code ${start.userCode.split('').join(' ')}`}>
                      {start.userCode}
                    </span>
                    <span className="pp-spacer" />
                    <CopyButton text={start.userCode} label="Copy code" />
                  </div>
                  <div className="ui-line">
                    <span role="status">
                      <Status state="working">Waiting for approval…</Status>
                    </span>
                    <span className="pp-spacer" />
                    <Button size="sm" onClick={() => void cancel()}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="ui-line">
                  <Button variant="primary" size="sm" loading={signing || state === 'connecting'} className="pp-signin-primary" onClick={() => void signIn()}>
                    {method === 'browser' ? 'Sign in with ChatGPT' : 'Get a code'}
                  </Button>
                  {signing && <Button size="sm" onClick={() => void cancel()}>Cancel</Button>}
                  {method === 'browser' && <span className="ui-hint">{signing ? 'Finish signing in in your browser.' : 'Opens your browser. Finish signing in there.'}</span>}
                </div>
              )}
              {error && (
                <Banner tone="danger" onDismiss={() => pane.setOpenAI({ error: null })}>
                  {error}
                </Banner>
              )}
            </>
          )}
        </>
      )}
    </Group>
  )
}
