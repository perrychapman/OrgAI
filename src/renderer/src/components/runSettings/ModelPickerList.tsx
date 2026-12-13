import type { KeyboardEvent, ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import type { ConnectionId, ConnectionInfo, ProviderModel } from '@shared/types'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { SearchField } from '../ui/SearchField'
import { isRepeatActivation } from '../ui/selectorNav'
import { connectionLabel } from '../../lib/connectionLabel'
import { filterLiveModels, modelKey } from '../../lib/liveModelSwitch'
import '../../styles/model-picker.css'

/** The catalog a model picker lists: every connected connection's models, loaded while `open`. */
export interface ModelCatalog {
  connections: ConnectionInfo[]
  models: ProviderModel[]
  loading: boolean
  /** Plain-language reason when a connection or catalog could not be loaded; empty when fine. */
  error: string
  /** Load again (the "Retry loading" button). */
  retry: () => void
}

const messageOf = (e: unknown): string => (e instanceof Error && e.message ? e.message : 'Please try again.')

/**
 * Loads connections and their model catalogs each time a picker opens, and again on retry. Shared by the live model
 * switch and the start page's model chip so both list exactly the same choices.
 */
export function useModelCatalog(open: boolean): ModelCatalog {
  const [connections, setConnections] = useState<ConnectionInfo[]>([])
  const [models, setModels] = useState<ProviderModel[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true)
    setModels([])
    setConnections([])
    setError('')
    void window.orgai.connections
      .list()
      .then(async (list) => {
        if (!active) return
        setConnections(list)
        const connected = list.filter((item) => item.status.state === 'connected')
        const results = await Promise.allSettled(connected.map((item) => window.orgai.models.list({ connection: item.connection.id })))
        if (!active) return
        setModels(results.flatMap((result) => (result.status === 'fulfilled' ? result.value : [])))
        const failed = results.flatMap((result, index) => (result.status === 'rejected' ? [connectionLabel(connected[index].connection.id)] : []))
        if (failed.length) setError(`Could not load models from ${failed.join(', ')}. Retry loading.`)
      })
      .catch((e: unknown) => {
        if (active) setError(`Could not load connections: ${messageOf(e)}`)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [open, reload])
  const retry = useCallback(() => setReload((n) => n + 1), [])
  return { connections, models, loading, error, retry }
}

/**
 * Focus the search box once the popover is really open. The popover mounts its children after the native toggle and the
 * positioning pass, so a plain autoFocus would run too early. Returns the cleanup for a ref callback.
 */
export function focusSearchWhenOpen(node: HTMLInputElement, valid: () => boolean = () => true): () => void {
  const frame = requestAnimationFrame(() => {
    if (!valid() || !node.isConnected) return
    const popover = node.closest<HTMLElement>(':popover-open')
    if (!popover) return
    // Once per open: never pull focus back from a model option (or any control) the user already reached in the popover.
    const active = document.activeElement
    if (active && active !== popover && popover.contains(active)) return
    node.focus()
  })
  return () => cancelAnimationFrame(frame)
}

/**
 * Search field plus the models grouped by connection, with the loading, empty and retry states. It is a listbox pattern:
 * the list is `role="listbox"`, each connection a named `role="group"` (visible heading: friendly label and the exact
 * connection id), each model a native button with `role="option"` (`aria-selected` marks `choice`; friendly name, exact id
 * under it). The arrow keys and typing only move focus; a click (or Enter / Space, never a held key) calls `onChoose`, which
 * applies it. The caller owns what choosing means. Every label and id is rendered as text.
 * Test ids: `${testIdPrefix}-search`, `-list`, `-choice` (value = model id, data-connection, data-adapter).
 */
export function ModelPickerList({
  testIdPrefix,
  catalog,
  query,
  onQuery,
  choice,
  onChoose,
  current,
  currentWord = 'Current',
  currentText,
  disabled,
  searchRef,
  onEscape
}: {
  testIdPrefix: string
  catalog: ModelCatalog
  query: string
  onQuery: (value: string) => void
  /** modelKey(connection, model) of the model marked as in use; '' when none. */
  choice: string
  onChoose: (model: ProviderModel) => void
  /** The selection the list marks ("Current", "Default"); null when unknown. */
  current: { model: string; connection: ConnectionId } | null
  currentWord?: string
  /** The words for `current` in the line above the list ("Opus · Anthropic"). */
  currentText: string
  disabled?: boolean
  searchRef?: (node: HTMLInputElement | null) => void | (() => void)
  /** Escape in the search box (the popover's close). */
  onEscape: () => void
}): ReactElement {
  const { connections, models, loading, error, retry } = catalog
  const available = filterLiveModels(models, query, connectionLabel)
  // One Tab stop in the list: the marked model, else the first. Arrow keys only move focus; a click (or Enter / Space) chooses.
  const tabStop = available.some((model) => modelKey(model.connection, model.id) === choice) ? choice : available[0] ? modelKey(available[0].connection, available[0].id) : ''
  const list = useRef<HTMLDivElement | null>(null)
  const search = useRef<HTMLInputElement | null>(null)
  // True from a repeated Enter / Space keydown until the key comes up: a click that arrives meanwhile is the held key, not a choice.
  const held = useRef(false)
  // A stable ref callback: an inline one is a new function every render, so React ran it again (cleanup, then ref) and the
  // caller's focusSearch pulled focus from a model option back to the search box on any re-render of the picker. The ref sits
  // on the field's wrapper (SearchField renders the input itself) and finds the input inside it.
  const searchRefProp = useRef(searchRef)
  searchRefProp.current = searchRef
  const setSearchWrap = useCallback((wrap: HTMLDivElement | null) => {
    const input = wrap?.querySelector<HTMLInputElement>('input') ?? null
    search.current = input
    const cleanup = input ? searchRefProp.current?.(input) : undefined
    return () => {
      search.current = null
      if (typeof cleanup === 'function') cleanup()
    }
  }, [])
  const optionsOf = (root: HTMLElement): HTMLButtonElement[] => [...root.querySelectorAll<HTMLButtonElement>('button[data-connection]')]
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const items = optionsOf(event.currentTarget)
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    if (!items.length || at < 0) return
    event.preventDefault()
    if (event.key === 'ArrowUp' && at === 0) return search.current?.focus()
    items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : Math.min(items.length - 1, Math.max(0, at + (event.key === 'ArrowDown' ? 1 : -1)))].focus()
  }
  const groups = [...new Set(available.map((model) => model.connection))]
  const isCurrent = (model: string, connection: ConnectionId): boolean => !!current && current.model === model && current.connection === connection
  const suffix =
    current && !loading
      ? !connections.some((item) => item.connection.id === current.connection && item.status.state === 'connected')
        ? ' (connection unavailable)'
        : !models.some((model) => model.id === current.model && model.connection === current.connection)
          ? ' (not in the available catalog)'
          : ''
      : ''
  return (
    <>
      <div className="ui-pop-search" ref={setSearchWrap}>
        <SearchField
          value={query}
          onChange={onQuery}
          label="Search models"
          testId={`${testIdPrefix}-search`}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              onEscape()
            } else if (event.key === 'ArrowDown') {
              // Moves focus to the list (the marked model, else the first); never chooses.
              const target = list.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]') ?? list.current?.querySelector<HTMLButtonElement>('button[data-connection]')
              if (target) {
                event.preventDefault()
                target.focus()
              }
            }
          }}
        />
      </div>
      <p className="model-pop-current">
        {currentWord}: {currentText}
        {suffix}
      </p>
      <div ref={list} className="ui-pop-list model-pop-list" role="listbox" aria-label="Models" data-testid={`${testIdPrefix}-list`} aria-busy={loading} onKeyDown={moveFocus}>
        {!loading &&
          groups.map((connection) => (
            <div key={connection} className="ui-pop-group" role="group" aria-label={connectionLabel(connection)}>
              <div className="ui-pop-g model-pop-g" aria-hidden="true">
                {connectionLabel(connection)} <span className="model-pop-cid">{connection}</span>
              </div>
              {available
                .filter((model) => model.connection === connection)
                .map((model) => {
                  const key = modelKey(connection, model.id)
                  return (
                    <button
                      type="button"
                      role="option"
                      className="ui-opt"
                      key={key}
                      value={model.id}
                      aria-selected={choice === key}
                      aria-disabled={disabled || undefined}
                      tabIndex={key === tabStop ? 0 : -1}
                      data-testid={`${testIdPrefix}-choice`}
                      data-connection={connection}
                      data-adapter={model.adapter}
                      onKeyDown={(event) => {
                        // A held Enter or Space never chooses: only the first press does.
                        if (isRepeatActivation(event.key, event.repeat)) {
                          event.preventDefault()
                          held.current = true
                        }
                      }}
                      onKeyUp={() => {
                        held.current = false
                      }}
                      onClick={(event) => {
                        // detail 0 is a key-made click: while the key is held it is the repeat, never a choice. A pointer click always counts.
                        if (held.current && event.detail === 0) return
                        if (!disabled) onChoose(model)
                      }}
                    >
                      <span className="ui-opt-t">
                        <span className="ui-opt-name">
                          {model.label || model.id}
                          {isCurrent(model.id, connection) ? ` · ${currentWord}` : ''}
                        </span>
                        {model.label && model.label !== model.id && <span className="ui-opt-desc model-pop-id">{model.id}</span>}
                      </span>
                      <span className="ui-opt-tick" aria-hidden="true">
                        <Icon icon={Check} size="sm" />
                      </span>
                    </button>
                  )
                })}
            </div>
          ))}
      </div>
      {loading && (
        <p className="model-pop-note" role="status">
          Loading models…
        </p>
      )}
      {!loading && !available.length && (
        <p className="model-pop-note">
          {query
            ? 'No models match your search.'
            : connections.some((item) => item.status.state === 'connected')
              ? 'No models available on connected connections.'
              : 'No connection is connected. Connect one in App settings, then retry loading.'}
        </p>
      )}
      {error && <p className="model-pop-error">{error}</p>}
      {(error || (!loading && !models.length)) && (
        <div className="model-pop-retry">
          <Button size="sm" disabled={disabled || loading} onClick={retry}>
            Retry loading
          </Button>
        </div>
      )}
    </>
  )
}
