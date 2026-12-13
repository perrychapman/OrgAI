import type { KeyboardEvent, ReactElement } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react'
import type { ConnectorInfo } from '@shared/types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { useConfirm } from '../ui/ConfirmDialog'
import { EmptyState } from '../ui/EmptyState'
import { Icon } from '../ui/Icon'
import { Popover } from '../ui/Popover'
import { rowClass } from '../ui/Row'
import { Status, type StatusState } from '../ui/Status'
import { accessOptionCount, canAddPreset, clampText, infoEase, presetKindWord, stateChip } from '../../lib/connectors'
import { connectorPresetsApi, isCustomConnector, presetOf } from '../../lib/mcpScope'
import { errMessage } from '../mcp/mcpHelpers'
import { ConnectorLogo } from './ConnectorLogo'
import { CustomBadge, EaseBadge } from './ConnectorTile'
import PresetForm from './PresetForm'
import { useConnectors } from './useConnectors'

type FormState = { kind: 'add' } | { kind: 'edit'; info: ConnectorInfo } | { kind: 'duplicate'; info: ConnectorInfo }

function onMenuKey(e: KeyboardEvent<HTMLDivElement>): void {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
  if (!keys.includes(e.key)) return
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled)'))
  if (items.length === 0) return
  e.preventDefault()
  const at = items.indexOf(document.activeElement as HTMLButtonElement)
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length
  items[next]?.focus()
}

/** "Connected", "Not added", or why an added one is not ready. */
function presetState(info: ConnectorInfo): { label: string; state: StatusState } {
  if (info.state === 'connected') return { label: 'Connected', state: 'done' }
  if (!info.library) return { label: 'Not added', state: 'idle' }
  const chip = stateChip(info)
  return { label: chip.label, state: chip.tone === 'danger' ? 'failed' : chip.tone === 'success' ? 'done' : chip.tone === 'warning' ? 'needs' : 'idle' }
}

/**
 * App settings > Connectors > Your presets: services the user describes once. They show as tiles in the gallery above.
 * Hidden when this build has no preset API.
 */
export default function PresetsSection(): ReactElement | null {
  const api = connectorPresetsApi()
  const { connectors, error, refresh } = useConnectors()
  const [form, setForm] = useState<FormState | null>(null)
  const [notice, setNotice] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [pendingFocus, setPendingFocus] = useState<{ removed: string; next: string | null } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const { confirm, dialog } = useConfirm()
  const presets = useMemo(
    () => (connectors ?? []).filter(isCustomConnector).sort((a, b) => a.connector.name.localeCompare(b.connector.name)),
    [connectors]
  )

  // After a removal, focus the next row's Edit, else "Add a preset".
  useEffect(() => {
    if (!pendingFocus || !connectors) return
    if (connectors.some((c) => c.connector.id === pendingFocus.removed)) return
    const root = rootRef.current
    const target =
      (pendingFocus.next ? root?.querySelector<HTMLElement>(`[data-testid=preset-row][data-preset="${pendingFocus.next}"] [data-testid=preset-edit]`) : null) ??
      root?.querySelector<HTMLElement>('[data-testid=preset-add]')
    target?.focus()
    setPendingFocus(null)
  }, [pendingFocus, connectors])

  if (!api) return null

  const remove = async (info: ConnectorInfo): Promise<void> => {
    const name = clampText(info.connector.name, 60)
    setProblem(null)
    if (info.library) {
      setProblem(`Remove ${name} from the MCP library first. Open its tile above and choose Remove service.`)
      return
    }
    const ok = await confirm({
      title: `Remove the preset ${name}?`,
      body: <p>The tile goes away.</p>,
      confirmLabel: 'Remove preset',
      danger: true
    })
    if (!ok) return
    const at = presets.findIndex((p) => p.connector.id === info.connector.id)
    const next = presets[at + 1]?.connector.id ?? null
    try {
      await api.remove({ id: info.connector.id })
      setNotice(`Removed ${name}`)
      setPendingFocus({ removed: info.connector.id, next })
      refresh()
    } catch (e) {
      setProblem(clampText(errMessage(e), 300))
    }
  }

  const seed = form && form.kind !== 'add' ? presetOf(form.info) : undefined
  return (
    <div id="appsettings-section-presets" className="settings-block" data-testid="presets-section" ref={rootRef}>
      <Card
        title="Your presets"
        count={presets.length > 0 ? presets.length : undefined}
        action={
          <Button size="sm" icon={Plus} testId="preset-add" disabled={!canAddPreset(presets.length)} onClick={() => setForm({ kind: 'add' })}>
            New preset
          </Button>
        }
      >
        <p className="settings-block-hint">Services you describe once. Shown as tiles and shared in your practice kit without secrets.</p>
        <p className="sr-only" role="status" aria-live="polite" data-testid="presets-status">
          {notice}
        </p>
        {problem && (
          <Banner tone="danger" title="Could not remove the preset" onDismiss={() => setProblem(null)} testId="presets-error">
            {problem}
          </Banner>
        )}
        {error && !connectors ? (
          <Banner tone="danger" title="Could not load your presets" actions={<Button size="sm" onClick={refresh}>Retry</Button>}>
            {error}
          </Banner>
        ) : connectors === null ? (
          <p className="settings-block-hint" aria-busy="true">
            Loading your presets…
          </p>
        ) : presets.length === 0 ? (
          <EmptyState inline title="No presets yet." description="Describe a service that is not in the list, such as an in-house system." testId="presets-empty" />
        ) : (
          <ul className="ui-list is-flush settings-plain-ul" aria-label="Your presets">
            {presets.map((info) => {
              const def = presetOf(info)
              if (!def) return null
              const name = info.connector.name
              const st = presetState(info)
              return (
                <li key={def.id} className={rowClass({ className: 'preset-item' })} data-testid="preset-row" data-preset={def.id}>
                  <span className="ui-row-lead">
                    <ConnectorLogo def={info.connector} />
                  </span>
                  <span className="ui-row-main">
                    <span className="ui-row-title preset-item-title" title={name}>
                      {name}
                    </span>
                    <span className="ui-row-meta" title={def.description}>
                      {[def.description, presetKindWord(def), accessOptionCount(def.variants.length)].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="ui-row-end">
                    {def.origin === 'kit' && <CustomBadge info={info} />}
                    {!info.library && <EaseBadge ease={infoEase(info)} />}
                    <Status state={st.state}>{st.label}</Status>
                    <Button size="sm" icon={Pencil} testId="preset-edit" ariaLabel={`Edit ${name}`} onClick={() => setForm({ kind: 'edit', info })}>
                      Edit
                    </Button>
                    <Popover
                      trigger={<Icon icon={Ellipsis} size="sm" />}
                      triggerClassName="icon-btn size-sm"
                      triggerLabel={`More actions for ${name}`}
                      triggerTitle={`More actions for ${name}`}
                      triggerTestId="preset-more"
                      label={`Actions for ${name}`}
                      role="menu"
                      placement="bottom-end"
                    >
                      {({ close }) => (
                        <div className="preset-menu" role="presentation" onKeyDown={onMenuKey}>
                          <button
                            type="button"
                            role="menuitem"
                            className="preset-menuitem"
                            data-testid="preset-duplicate"
                            disabled={!canAddPreset(presets.length)}
                            onClick={() => {
                              close()
                              setForm({ kind: 'duplicate', info })
                            }}
                          >
                            <Icon icon={Copy} size="sm" />
                            Duplicate
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            className="preset-menuitem danger"
                            data-testid="preset-remove"
                            onClick={() => {
                              close()
                              void remove(info)
                            }}
                          >
                            <Icon icon={Trash2} size="sm" />
                            Remove…
                          </button>
                        </div>
                      )}
                    </Popover>
                  </span>
                </li>
              )
            })}
          </ul>
        )}
        {!canAddPreset(presets.length) && <p className="settings-block-hint">100 presets is the most.</p>}
      </Card>
      {form && (
        <PresetForm
          key={form.kind === 'add' ? 'add' : `${form.kind}-${form.info.connector.id}`}
          preset={form.kind === 'edit' ? seed : undefined}
          duplicateOf={form.kind === 'duplicate' ? seed : undefined}
          added={form.kind === 'edit' ? !!form.info.library : false}
          takenIds={(connectors ?? []).map((c) => c.connector.id)}
          takenNames={presets.map((p) => p.connector.name)}
          onClose={() => setForm(null)}
          onSaved={(def) => {
            setProblem(null)
            setNotice(`Saved ${clampText(def.name, 60)}`)
            refresh()
          }}
        />
      )}
      {dialog}
    </div>
  )
}
