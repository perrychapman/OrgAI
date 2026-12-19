import { useRef, useState, type ReactElement } from 'react'
import type { Project, ProviderModel, RunPlan, RunSummary, StaffingGoal } from '@shared/types'
import { GOAL_HELP, GOAL_LABEL, GOAL_OPTIONS } from '../lib/runGoal'
import { recommendRun } from '../lib/recommendRun'
import { cleanIpcError } from '../lib/ipcError'
import { Button } from './ui/Button'
import { Checkbox } from './ui/Checkbox'
import { Dialog } from './ui/Dialog'
import { SegmentedControl } from './ui/SegmentedControl'

interface Props {
  run: RunSummary
  project: Project
  goal: StaffingGoal
  plan?: RunPlan
  catalog?: readonly ProviderModel[]
  onRunChanged: (summary: RunSummary) => void
  onComplete: (error?: string) => void
}

export function LivePreferences({ run, project, goal, plan, catalog, onRunChanged, onComplete }: Props): ReactElement {
  const extra = run.overrides?.extraVerification ?? project.extraVerification === true
  const [draft, setDraft] = useState<{ goal: StaffingGoal; extra: boolean; revision?: number; model?: string }>()
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [consentId, setConsentId] = useState('')
  const [busy, setBusy] = useState(false)
  const [learning, setLearning] = useState<import('@shared/learning').LearningSnapshot>()
  const sending = useRef(false)
  const selected = draft?.goal ?? goal
  const current = run.modelSelection
  const pending = plan?.steps.filter((s) => s.status === 'pending' || s.status === 'in_progress') ?? []
  const suggestion = (draft || run.status === 'idle') && !run.modelPinned && current && run.modelAdapter && plan?.status === 'active' && pending.length
    ? recommendRun({
        text: pending.map((s) => s.title).join(' '), goal: selected, learning,
        current: { ...current, adapter: run.modelAdapter, label: current.model }, catalog: [...(catalog ?? [])]
      })
    : null
  const changed = selected !== goal || draft?.extra !== extra
  const stale = draft?.revision !== plan?.updatedAt || draft?.model !== current?.model || run.status !== 'idle'
  const apply = async (model?: string): Promise<void> => {
    if (!draft || stale || sending.current || !consentId) return
    sending.current = true
    setBusy(true)
    setStatus('Applying run preference…')
    try {
      const result = await window.orgai.runs.applyPreferences({
        runId: run.id, consentId, goal: selected, extraVerification: draft.extra,
        expectedModel: draft.model, planUpdatedAt: draft.revision, model
      })
      const { preferenceError, ...summary } = result
      onRunChanged(summary)
      setDraft(undefined)
      setStatus(preferenceError ? '' : 'Run preference applied. Continuing work.')
      onComplete(preferenceError)
    } catch (e) {
      setConsentId('')
      setStatus('')
      const refreshed = await window.orgai.runs.get(run.id).catch(() => null)
      if (refreshed) onRunChanged(refreshed.summary)
      setDraft(undefined)
      onComplete(cleanIpcError(e))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return <div className="run-setting run-setting--goal">
    <span className="sr-only" role="status">{status}</span>
    <Button size="sm" variant="ghost" testId="run-goal-readonly" disabled={busy}
      title={run.status === 'idle' ? 'Change run preference and continue' : 'Wait for the reply to finish to change preferences'}
      onClick={async () => {
        setError('')
        setConsentId('')
        setDraft({ goal, extra, revision: plan?.updatedAt, model: current?.model })
        if (run.status !== 'idle') return
        setBusy(true)
        try {
          const [token, snapshot] = await Promise.all([window.orgai.runs.beginPreferences(run.id),
            window.orgai.runs.learning?.({action:'read',projectId:project.id}).catch(() => undefined)])
          setLearning(snapshot)
          setConsentId(token)
        } catch (e) {
          setError(cleanIpcError(e))
        } finally {
          setBusy(false)
        }
      }}>
      {GOAL_LABEL[goal]}{extra ? ' · Extra verification' : ''}{suggestion && !draft ? ' · Review model' : ''}
    </Button>
    <Dialog open={!!draft} title="Run preference" testId="live-preferences" onClose={() => { if (!busy) setDraft(undefined) }}
      footer={<>
        <Button variant="ghost" disabled={busy} onClick={() => setDraft(undefined)}>Cancel</Button>
        {suggestion && <Button disabled={!consentId || busy || stale} onClick={() => void apply(suggestion.model.model)}>Switch and continue</Button>}
        <Button variant="primary" disabled={!consentId || busy || stale || (!changed && !suggestion)} onClick={() => void apply()}>
          {suggestion ? 'Keep model and continue' : 'Apply and continue'}
        </Button>
      </>}>
      <SegmentedControl label="Run preference" options={GOAL_OPTIONS} value={selected}
        onChange={(value) => draft && setDraft({ ...draft, goal: value })} />
      <p>{GOAL_HELP[selected]}</p>
      <Checkbox label="Extra verification" checked={draft?.extra ?? extra} description="Check the main risk a second way. Required reviews always apply."
        onChange={(value) => draft && setDraft({ ...draft, extra: value })} />
      {suggestion && <p>Remaining plan steps suggest {current?.model} → {suggestion.model.model} on {current?.connection}. {suggestion.reason} Effort stays unchanged. Costs may change for the lead and roles inheriting its model.</p>}
      <p>Continuing sends one message to resume unfinished work. Completed work and spending limits carry over.</p>
      {error ? <p role="alert">{error} Close and reopen preferences to try again.</p> :
        (stale || !consentId) && !busy && <p role="status">Reopen preferences after the current reply finishes.</p>}
    </Dialog>
  </div>
}
