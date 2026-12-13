import type { ReactElement, ReactNode } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { Copy } from 'lucide-react'
import type { ConnectionId, ConnectionInfo } from '@shared/types'
import { useAppStore } from '../../store/useAppStore'
import { appSecretReason } from '@shared/view/secretNotices'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { relativeTime } from '../../lib/remap'
import { cleanIpcError } from '../../lib/ipcError'
import { defaultChangeAnnouncement, defaultMode } from '../../lib/connectionLabel'
import { useConnectionsAnnounce } from './announce'
import ModelList from './ModelList'
import { providerName } from './providerModel'

/** Main's error text without the IPC wrapper, with key-reading reasons that name no terminal command. Plain text. */
export const errText = (e: unknown): string => appSecretReason(cleanIpcError(e))

/** One group of a provider pop-up (`.og-rgroup`): an h3 title (focusable for landings), an optional end, the body. */
export function Group({ title, end, children, testId, className }: { title: string; end?: ReactNode; children: ReactNode; testId?: string; className?: string }): ReactElement {
  const id = useId()
  return (
    <section className={['pp-group', className ?? ''].filter(Boolean).join(' ')} aria-labelledby={id} data-testid={testId}>
      <div className="ui-line pp-group-h">
        <h3 className="ui-sect-h" id={id} tabIndex={-1}>
          {title}
        </h3>
        {end && <span className="pp-group-end">{end}</span>}
      </div>
      {children}
    </section>
  )
}

export function CopyDetails({ text }: { text: string }): ReactElement {
  return (
    <Button size="sm" variant="ghost" icon={Copy} onClick={() => void navigator.clipboard?.writeText(text)}>
      Copy details
    </Button>
  )
}

/**
 * "New projects" (Providers.md 3.2): the default chip with its mode word and Back to automatic, or "New projects and
 * assistants use <default>." with Use <Name> instead. Shown for the default and for any connected provider, as before.
 * A refusal ("<Name> is not connected. ...") stays as plain text under the buttons and is announced.
 */
export function DefaultGroup({ info }: { info: ConnectionInfo }): ReactElement | null {
  const id = info.connection.id
  const name = providerName(info)
  const announce = useConnectionsAnnounce()
  const chosen = useAppStore((s) => s.defaultConnectionChosen)
  const storedDefault = useAppStore((s) => s.defaultConnectionStored)
  const defaultChanges = useAppStore((s) => s.defaultConnectionChanges)
  const loadDefault = useAppStore((s) => s.loadDefaultConnection)
  const connections = useAppStore((s) => s.connections)
  const mode = defaultMode(id, chosen, storedDefault)
  const [error, setError] = useState<string | null>(null)
  const errorId = useId()
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    void loadDefault()
  }, [loadDefault])
  // Any successful default change makes an earlier refusal here stale (UI review L4).
  useEffect(() => {
    setError(null)
  }, [defaultChanges])
  if (!info.isDefault && info.status.state !== 'connected') return null
  const current = (connections ?? []).find((c) => c.isDefault)
  const change = async (next: ConnectionId | null): Promise<void> => {
    setError(null)
    try {
      await useAppStore.getState().setDefaultConnection(next)
      announce(defaultChangeAnnouncement(next, useAppStore.getState().defaultConnection))
      // The pressed button is replaced by the chip (or the other way round): keep focus in the group.
      requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('h3')?.focus())
    } catch (e) {
      const msg = errText(e)
      setError(msg)
      announce(msg)
    }
  }
  return (
    <div ref={root}>
      <Group title="New projects">
        {info.isDefault ? (
          <div className="ui-line">
            <Chip as="span" tone="accent" data-testid="default-connection-badge">
              Default for new projects and assistants
            </Chip>
            {mode && (
              <span className="ui-hint" data-testid="default-connection-mode">
                {mode === 'chosen' ? 'Chosen' : 'Automatic'}
              </span>
            )}
            {mode === 'chosen' && (
              <Button size="sm" className="pp-end" testId="connection-default-auto" ariaDescribedBy={error ? errorId : undefined} onClick={() => void change(null)}>
                Back to automatic
              </Button>
            )}
          </div>
        ) : (
          <div className="ui-line">
            <span className="ui-hint">{current ? `New projects and assistants use ${providerName(current)}.` : 'New projects and assistants use the first connected provider.'}</span>
            <Button size="sm" className="pp-end" testId="connection-make-default" ariaDescribedBy={error ? errorId : undefined} onClick={() => void change(id)}>
              {`Use ${name} instead`}
            </Button>
          </div>
        )}
        {error && (
          <p className="ui-hint invalid-text" id={errorId} data-testid="connection-default-error">
            {error}
          </p>
        )}
      </Group>
    </div>
  )
}

/**
 * Models (Providers.md 4.4): count, when the list was last refreshed (or why the last refresh failed, in the warning
 * colour), Refresh (a status probe, then a forced model list), then the searchable list.
 */
export function ModelsGroup({ info, onRefresh, busy }: { info: ConnectionInfo; onRefresh: () => void; busy: boolean }): ReactElement {
  const id = info.connection.id
  const models = useAppStore((s) => s.models[id])
  const modelsError = useAppStore((s) => s.modelsError[id])
  const loadModels = useAppStore((s) => s.loadModels)
  return (
    <Group
      title="Models"
      end={
        <>
          <span className="ui-count" data-testid="model-list-count">
            {models?.length ?? '…'}
          </span>
          <span className="pp-spacer" />
          {(info.modelsRefreshedAt || info.modelsError) && (
            <span className={info.modelsError ? 'field-msg warn pp-refreshed' : 'ui-hint pp-refreshed'} data-testid="models-refreshed">
              {info.modelsRefreshedAt ? `Updated ${relativeTime(info.modelsRefreshedAt)}` : ''}
              {info.modelsRefreshedAt && info.modelsError ? '. ' : ''}
              {info.modelsError ? `Last refresh failed: ${info.modelsError}` : ''}
            </span>
          )}
          <Button size="sm" variant="ghost" loading={busy} disabled={busy} testId="connection-refresh" ariaLabel={`Refresh ${providerName(info)} status and models`} onClick={onRefresh}>
            Refresh
          </Button>
        </>
      }
    >
      <ModelList id={id} models={models} error={modelsError} onRetry={() => void loadModels(id, true)} tierModels={info.connection.tierModels} />
    </Group>
  )
}

/** Inline banners at the top of the left column: a connection error with Copy details, a notice, an action's failure. */
export function StatusBanners({
  info,
  notice,
  error,
  onDismissNotice,
  onDismissError,
  errorTestId
}: {
  info: ConnectionInfo
  notice?: string | null
  error?: string | null
  onDismissNotice?: () => void
  onDismissError?: () => void
  errorTestId?: string
}): ReactElement | null {
  const detail = info.status.detail ? appSecretReason(info.status.detail) : ''
  const showConn = info.status.state === 'error'
  if (!showConn && !notice && !error) return null
  return (
    <div className="pp-banners">
      {showConn && (
        <Banner tone="danger" title="Connection error" actions={<CopyDetails text={detail} />}>
          {detail}
        </Banner>
      )}
      {notice && !error && (
        <Banner tone="success" onDismiss={onDismissNotice}>
          {notice}
        </Banner>
      )}
      {error && (
        <Banner tone="danger" onDismiss={onDismissError} testId={errorTestId}>
          {error}
        </Banner>
      )}
    </div>
  )
}
