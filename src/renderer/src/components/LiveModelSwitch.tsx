import type { ReactElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { ConnectionId, ProviderModel, RunSummary } from '@shared/types'
import { resolveModelSetting } from '@shared/defaults'
import { Icon } from './ui/Icon'
import { Popover } from './ui/Popover'
import { useConfirm } from './ui/ConfirmDialog'
import { ModelPickerList, focusSearchWhenOpen, useModelCatalog } from './runSettings/ModelPickerList'
import { NoteSlot } from './runSettings/RunSettingsRow'
import { connectionLabel } from '../lib/connectionLabel'
import { useAppStore } from '../store/useAppStore'
import { LIVE_MODEL_HELP_ASSISTANT, LIVE_MODEL_HELP_TEAM } from '../lib/runSettings'
import { filterLiveModels, liveModelLabel, MODEL_HANDOFF_BODY, MODEL_HANDOFF_TITLE, modelKey, modelSessionEnded, needsModelHandoff, performModelSwitch } from '../lib/liveModelSwitch'
import '../styles/live-model-switch.css'
import '../styles/run-settings.css'

/**
 * The live run's model picker. `className` adds a class to the wrapper; `inRow` drops the standalone bar padding and
 * background so the chip can sit inside a RunSettingsRow.
 */
export function LiveModelSwitch({ run, onRunChanged, className, inRow }: { run: RunSummary; onRunChanged: (run: RunSummary) => void; className?: string; inRow?: boolean }): ReactElement {
  const [open, setOpen] = useState(false)
  const catalog = useModelCatalog(open)
  const { models, loading } = catalog
  const [error, setError] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  // The modelKey the host asked a transcript handoff for (after a refusal); choosing that model again confirms the handoff.
  const [handoffFor, setHandoffFor] = useState('')
  const epoch = useRef(0)
  const region = useRef<HTMLSpanElement>(null)
  const confirming = useRef(false)
  // True from the start of a switch until it settles (a ref: `busy` state lags a render behind a double click).
  const inflight = useRef(false)
  const reopening = useRef(false)
  const focusSearch = useCallback((node: HTMLInputElement | null) => {
    if (!node) return
    const operation = epoch.current
    // Presence mounts children after the native toggle and positioning pass.
    return focusSearchWhenOpen(node, () => epoch.current === operation)
  }, [])
  useEffect(() => () => { epoch.current++ }, [])
  const { confirm, dialog } = useConfirm()
  const applied = run.modelSelection
  const cachedModels = useAppStore((state) => applied ? state.models[applied.connection] : undefined)
  const refreshModels = useAppStore((state) => state.loadModels)
  useEffect(() => { if (applied && !cachedModels) void refreshModels(applied.connection) }, [applied?.connection, cachedModels, refreshModels])
  const name = (connection: ConnectionId): string => connectionLabel(connection)
  const connections = useAppStore((state) => state.connections)
  const knownModels = cachedModels ?? models
  // A run can hold a tier alias ("everyday", "deep") as its model: show the model that alias maps to, with the catalog's
  // friendly label, and keep the exact setting in the title (aria-label) so nothing is hidden.
  const resolvedId = applied
    ? (resolveModelSetting(applied.model, { connection: applied.connection, tierModels: connections?.find((c) => c.connection.id === applied.connection)?.connection.tierModels ?? {}, catalog: knownModels })?.model ?? applied.model)
    : ''
  const currentModel = knownModels.find((model) => applied && model.id === applied.model && model.connection === applied.connection)
    ?? knownModels.find((model) => applied && model.id === resolvedId && model.connection === applied.connection)
  const current = applied ? `${currentModel?.label || applied.model} · ${name(applied.connection)}` : 'Current model unavailable'
  const exactTitle = applied ? `${liveModelLabel(applied.model, applied.connection)}${resolvedId && resolvedId !== applied.model && resolvedId !== 'inherit' ? ` (${resolvedId})` : ''}` : current
  const nextMessage = modelSessionEnded(run)
  // Only a team run has other roles that could follow the lead's model.
  const teamRun = run.kind === 'work' && !run.quick && run.team !== 'single'

  const focusTrigger = (): void => region.current?.querySelector<HTMLButtonElement>('[data-testid="live-model-change"]')?.focus()

  /** Choosing a model applies it: there is no staged selection and no apply button (docs/design/assistants-ui.md). */
  const apply = async (selected: ProviderModel, close: () => void): Promise<void> => {
    // `confirming` also covers the interrupt question below, so a double click or a key repeat asks once.
    if (busy || confirming.current || inflight.current) return
    if (selected.id === applied?.model && selected.connection === applied.connection) {
      close()
      requestAnimationFrame(focusTrigger)
      return
    }
    // Set synchronously: `busy` lags a render, so a double click would start a second switch.
    inflight.current = true
    try {
      await applyChosen(selected, close)
    } finally {
      inflight.current = false
    }
  }

  const applyChosen = async (selected: ProviderModel, close: () => void): Promise<void> => {
    const key = modelKey(selected.connection, selected.id)
    const requiresHandoff = handoffFor === key
    const handoff = !nextMessage && (requiresHandoff || needsModelHandoff(run, selected))
    setError('')
    let stopped = false
    // True once the user accepted a dialog that interrupts the reply or ends the session: the modal dismissed the picker,
    // so a later failure must bring it back and say so.
    let interrupted = false
    const operation = epoch.current
    const reopen = (): void => {
      if (epoch.current !== operation) return
      if (region.current?.querySelector('[data-testid="live-model-picker"]')?.matches(':popover-open')) return
      reopening.current = true
      region.current?.querySelector<HTMLButtonElement>('[data-testid="live-model-change"]')?.click()
    }
    // A reply in progress is interrupted by the switch: ask once before that (a handoff asks its own, stronger question
    // below). An idle or ended session applies with no dialog. Cancel keeps the model and reopens the picker.
    if (run.status === 'running' && !handoff) {
      confirming.current = true
      let accepted = false
      try {
        accepted = await confirm({ title: 'Interrupt the reply and switch model?', body: 'The current reply stops, then the model changes once the session is idle. Your draft stays unsent.', confirmLabel: 'Interrupt and switch', confirmTestId: 'live-model-interrupt-confirm' })
      } finally {
        confirming.current = false
      }
      if (!accepted) return reopen()
      interrupted = true
    }
    setBusy(true)
    try {
      const result = await performModelSwitch({
        run, selected, handoff: requiresHandoff, valid: () => epoch.current === operation, pause,
        stopped: () => { stopped = true },
        confirm: async () => {
          // A native modal dismisses sibling auto popovers. This deliberate transition
          // keeps the captured operation; ordinary Escape/light dismiss still cancels it.
          confirming.current = true
          let accepted = false
          try {
            accepted = await confirm({ title: MODEL_HANDOFF_TITLE, body: MODEL_HANDOFF_BODY, confirmLabel: 'End session and select model', confirmTestId: 'live-model-confirm' })
          } finally {
            confirming.current = false
          }
          if (!accepted) reopen()
          else interrupted = true
          return accepted
        },
        api: {
          read: () => window.orgai.runs.get(run.id), cards: () => window.orgai.runs.pendingCards(run.id),
          live: () => window.orgai.runs.listLive(), stop: () => window.orgai.runs.stop(run.id),
          interrupt: () => window.orgai.runs.interrupt(run.id),
          switch: () => window.orgai.runs.switchModel({ runId: run.id, expectedRunId: run.id, connection: selected.connection, model: selected.id })
        }
      })
      if (!result || epoch.current !== operation) return
      if (result.run.id !== run.id) throw new Error(result.reason || 'This conversation continued elsewhere. Open its latest session before changing models.')
      onRunChanged(result.run)
      if (!result.applied && !(modelSessionEnded(result.run) && result.run.modelSelection?.model === selected.id && result.run.modelSelection.connection === selected.connection)) {
        if (result.reason?.includes('transcript handoff')) setHandoffFor(key)
        throw new Error(result.reason || 'The model could not be changed.')
      }
      setAnnouncement(result.applied ? `Model changed to ${liveModelLabel(selected.id, selected.connection)}.` : 'Model selected for the next message. Your draft is unsent.')
      close()
      focusTrigger()
    } catch (e: unknown) {
      if (epoch.current !== operation) return
      const record = await window.orgai.runs.get(run.id).catch(() => null)
      if (epoch.current !== operation) return
      if (record) { onRunChanged(record.summary); stopped ||= !modelSessionEnded(run) && modelSessionEnded(record.summary) }
      const failure = `${stopped ? 'The session ended, but the model was not selected. ' : ''}${message(e)}`
      setError(failure)
      // The status region says it too: the picker may be closed, and an alert in an unmounted popover is never announced.
      setAnnouncement(failure)
      if (handoff || interrupted) reopen()
    } finally { setBusy(false) }
  }

  return <span ref={region} className={`live-model-switch${inRow ? ' live-model-switch--in-row' : ''}${className ? ` ${className}` : ''}`} data-testid="live-model-switch" data-run-status={run.status} aria-busy={busy}>
    <Popover placement="top-start" label="Choose conversation model" triggerTestId="live-model-change" testId="live-model-picker" className="live-model-switch__picker"
      triggerClassName="run-chip live-model-switch__trigger" triggerTitle={exactTitle}
      triggerLabel={`${busy ? 'Changing model. ' : ''}Conversation model: ${nextMessage ? 'Next message: ' : ''}${current}${applied ? ` (${applied.model})` : ''}`}
      trigger={<><span className="run-chip__label">Model:</span><span className="run-chip__value" data-testid="live-model-current">{busy ? 'Changing model…' : <>{nextMessage && 'Next message: '}{current}</>}</span><Icon icon={ChevronDown} size="xs" /></>}
      onOpenChange={(value) => { if (!value && !confirming.current) epoch.current++; setOpen(value); if (value) { if (reopening.current) { reopening.current = false; return }; setQuery(''); setError(''); setHandoffFor('') } }}>
      {({ close }) => <>
        <ModelPickerList testIdPrefix="live-model" catalog={catalog} query={query} onQuery={setQuery} choice={applied ? modelKey(applied.connection, applied.model) : ''} disabled={busy} searchRef={focusSearch} onEscape={close}
          current={applied ?? null} currentText={current}
          onChoose={(model) => void apply(model, close)} />
        <div className="live-model-switch__footer">
          <p data-testid="live-model-help">{teamRun ? LIVE_MODEL_HELP_TEAM : LIVE_MODEL_HELP_ASSISTANT}</p>
          <p data-testid="live-model-pending">{nextMessage ? 'Choosing a model saves it for your next message.' : run.status === 'running' ? 'Choosing a model interrupts the current reply, after you confirm.' : 'Choosing a model applies it now. Your draft stays unsent.'}</p>
          <p className="live-model-switch__error" role="alert" data-testid="live-model-error">{error}</p>
        </div>
      </>}
    </Popover>
    <NoteSlot>
      <span className="sr-only" role="status" data-testid="live-model-status">{announcement}</span>
      {dialog}
    </NoteSlot>
  </span>
}

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 150))
function message(error: unknown): string { return error instanceof Error && error.message ? error.message : 'Please try again.' }
