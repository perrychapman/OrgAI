import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Gauge } from 'lucide-react'
import type { Effort, Project, RunSummary } from '@shared/types'
import { Button } from '../ui/Button'
import { Selector } from '../ui/Selector'
import { useConfirm } from '../ui/ConfirmDialog'
import { useTriggerAttrs } from './triggerAttrs'
import { NoteSlot } from './RunSettingsRow'
import { EffortReadOnly } from './EffortControl'
import { effortGroups } from './selectorOptions'
import { modelSessionEnded, modelSwitchBlock, waitForModelBoundary } from '../../lib/liveModelSwitch'
import { effortBlockMessage, effortInterruptConfirm, effortOutcome, effortSessionEnded, liveEffortFooter, liveEffortMode, liveEffortShown, liveEffortText } from '../../lib/liveEffort'
import { useAppStore } from '../../store/useAppStore'
import { EFFORT_HELP, EFFORT_LABEL, liveEffort } from '../../lib/runSettings'
import { cleanIpcError } from '../../lib/ipcError'
import { focusLaterUnlessMoved } from '../../lib/laterFocus'
import '../../styles/run-selectors.css'

interface Note {
  /** The refusal sentence (main's reason, a guard's sentence or a failure). */
  message: string
  /** The level that was asked for: "Try again" sends it again, by the user's own click. */
  effort: Effort
  /** The run's status when the note was written; the note goes away when the status moves on. */
  status: RunSummary['status']
}

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 150))

/**
 * The live composer's effort selector (F7, F5 A2): the run's reasoning effort, changed through `runs.setEffort`. Main owns the
 * state; the returned run goes straight into the store (`onRunChanged`) and the `run.effort` event keeps every window current.
 * Which runs: work runs (Team, Ask, Chat) and the MCP and Skill helpers take an effort at start, so they change it here; a
 * headless run shows the level as a static chip; a setup run shows nothing (liveEffortMode).
 *
 * It follows the live model switch and the live permission picker:
 * - choosing a level applies it (no apply button); choosing the current level only closes the menu;
 * - one change at a time (`inflight`, a ref, so a double click or a held key sends once);
 * - a reply in progress asks once before it is interrupted ("Interrupt and change"); open decisions and active reports block
 *   the change before anything is interrupted; the idle boundary is awaited once, never retried;
 * - the answer is read as the F5 table says: applied (new value from the next turn), saved for the next message of an ended run
 *   (the value reads "Next message: High"), or refused (old value kept, the reason as a visible note with "Try again") ;
 * - a polite status region says every outcome; a success leaves no line behind;
 * - choosing never sends a message and never touches the draft; cancel returns focus to the trigger.
 * The menu offers concrete levels only: main refuses "no effort" mid-session.
 */
export function LiveEffortControl({ run, project, onRunChanged }: { run: RunSummary; project: Project; onRunChanged: (run: RunSummary) => void }): ReactElement | null {
  const mode = liveEffortMode(run)
  if (mode === 'none') return null
  if (mode === 'readonly') return <EffortReadOnly effort={liveEffort(run, project)} />
  return <LiveEffortSelector run={run} project={project} onRunChanged={onRunChanged} />
}

function LiveEffortSelector({ run, project, onRunChanged }: { run: RunSummary; project: Project; onRunChanged: (run: RunSummary) => void }): ReactElement {
  const [pending, setPending] = useState(false)
  const [note, setNote] = useState<Note | null>(null)
  const [announcement, setAnnouncement] = useState('')
  // The level saved for the next message of an ended run; it only reads "Next message" while the run is over and still has it.
  const [saved, setSaved] = useState<Effort | null>(null)
  const alive = useRef(true)
  const inflight = useRef(false)
  const region = useTriggerAttrs({ 'data-default': null })
  const { confirm, dialog } = useConfirm()
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  // A note belongs to the state it was written in: once the run moves on, "the reply is still running" is stale.
  useEffect(() => {
    setNote((current) => (current && current.status !== run.status ? null : current))
    // A saved level is a word about an ended session: once the run continues it is no longer "next".
    if (!effortSessionEnded(run.status)) setSaved(null)
  }, [run.status])
  // Review L2: a late success (a run.effort event after "did not answer in time") makes a refusal for that level stale.
  useEffect(() => {
    setNote((current) => (current && run.rootEffort === current.effort ? null : current))
  }, [run.rootEffort])

  const shown = liveEffortShown(run, project, saved)
  // What the footer promises is what the choose handler checks first: open decisions and reports still working (primitives, so
  // this re-renders only when a count changes).
  const openCards = useAppStore((s) => {
    const r = s.runs[run.id]
    return r ? (r.ruleRequests?.length ?? 0) + (r.questions?.length ?? 0) + r.proposals.length + (r.mergeReviews?.length ?? 0) + r.permissions.length + (r.mcpInstalls?.length ?? 0) : 0
  })
  const activeReports = useAppStore((s) => Object.values(s.runs[run.id]?.agents ?? {}).filter((a) => a.parentId !== null && !['done', 'error'].includes(a.state)).length)
  const focusTrigger = (): void => {
    focusLaterUnlessMoved(() => region.current?.querySelector<HTMLButtonElement>('[data-testid="run-effort-change"]'))
  }
  const say = (message: string): void => {
    if (alive.current) setAnnouncement(message)
  }
  const refuse = (message: string, effort: Effort): void => {
    if (!alive.current) return
    setNote({ message, effort, status: run.status })
    setAnnouncement(message)
  }

  const apply = async (effort: Effort): Promise<void> => {
    const result = await window.orgai.runs.setEffort({ runId: run.id, expectedRunId: run.id, effort })
    if (!alive.current) return
    const outcome = effortOutcome(result, effort, run.id)
    if (result.run.id === run.id) onRunChanged(result.run)
    setSaved(outcome.tone === 'saved' ? effort : null)
    // A success is said in the status region only: the trigger shows the new value and nothing stays behind in the row.
    setNote(outcome.tone === 'refused' ? { message: outcome.message, effort, status: result.run.status } : null)
    say(outcome.message)
  }

  const choose = async (effort: Effort): Promise<void> => {
    // The ref is set synchronously: `pending` lags a render, so a double click or a held key would send two changes.
    if (inflight.current) return
    if (effort === shown.effort) {
      focusTrigger()
      return
    }
    inflight.current = true
    setPending(true)
    setNote(null)
    setAnnouncement('')
    try {
      if (run.status === 'running') {
        // Same guard as the model switch: an interrupt can also stop reports, and open decisions must be answered first.
        const guard = async (): Promise<string | null> => {
          const [current, cards] = await Promise.all([window.orgai.runs.get(run.id), window.orgai.runs.pendingCards(run.id)])
          return current ? modelSwitchBlock(current, cards) : 'This conversation is no longer available.'
        }
        const before = await guard()
        if (before) {
          refuse(effortBlockMessage(before), effort)
          return
        }
        // One question, about a reply that is still running; nothing is interrupted before the answer.
        if (!(await confirm(effortInterruptConfirm(effort)))) {
          focusTrigger()
          return
        }
        // The state can change while the dialog is open (a card appeared, a report started): check again before interrupting.
        const after = await guard()
        if (after) {
          refuse(effortBlockMessage(after), effort)
          return
        }
        await window.orgai.runs.interrupt(run.id)
        try {
          await waitForModelBoundary(() => window.orgai.runs.get(run.id), false, pause)
        } catch (e) {
          // The session ending is also a boundary: the change is then saved for the next message.
          const ended = await window.orgai.runs.get(run.id).catch(() => null)
          if (!ended || !modelSessionEnded(ended.summary)) throw e
        }
      }
      await apply(effort)
    } catch (e) {
      refuse(cleanIpcError(e, 'The effort was not changed.'), effort)
    } finally {
      inflight.current = false
      if (alive.current) setPending(false)
      focusTrigger()
    }
  }

  const text = liveEffortText(shown.effort, shown.next)
  const label = shown.effort ? EFFORT_LABEL[shown.effort] : 'Model default'
  return (
    <>
      <span ref={region} className="run-setting run-setting--effort" aria-busy={pending || undefined}>
        <Selector
          label="Effort"
          icon={Gauge}
          compact
          value={shown.effort ?? ''}
          valueLabel={text}
          valueTestId="run-effort-current"
          name={`Effort: ${shown.next ? 'Next message: ' : ''}${label}`}
          title={`${EFFORT_HELP} Choosing a level applies it from the next turn.`}
          testId="run-effort-change"
          menuTestId="run-effort-picker"
          groups={effortGroups({ adapter: run.modelAdapter, offerUnset: false, currentUnset: shown.effort === undefined })}
          footer={liveEffortFooter({ status: run.status, openCards, activeReports, next: shown.next, unset: shown.effort === undefined })}
          onChange={(value) => void choose(value as Effort)}
        />
      </span>
      <NoteSlot>
        {note && (
          <div className="run-settings-note run-settings-note--warn run-effort-note" data-testid="run-effort-note" data-tone="refused">
            <span>{note.message}</span>
            <Button size="sm" testId="run-effort-retry" loading={pending} onClick={() => void choose(note.effort)} title={`Ask for ${EFFORT_LABEL[note.effort]} again.`}>
              Try again
            </Button>
          </div>
        )}
        <span className="sr-only" role="status" data-testid="run-effort-status">
          {announcement}
        </span>
        {dialog}
      </NoteSlot>
    </>
  )
}
