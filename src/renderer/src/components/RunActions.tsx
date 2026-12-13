import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { useEffect, useId, useRef } from 'react'
import { Pause, Square } from 'lucide-react'
import { useAppStore, useProjectSummaries } from '../store/useAppStore'
import { newestOf } from '../lib/runChains'
import { Button } from './ui/Button'
import { IconButton } from './ui/IconButton'
import { useAssistantModelName } from '../lib/assistantModels'
import { canPromote, offersRetro, offersSaveAsProject } from '../lib/assistants'
import { registerMenuHandler } from '../lib/menuRegistry'

/**
 * A held Enter or Space never presses a run action twice (End session, Interrupt turn, Org retrospective, which spends):
 * a repeated key press is stopped before the button turns it into a click.
 */
export function swallowRepeat(e: KeyboardEvent): void {
  if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
}

/** Wraps one control and points its aria-describedby at a helper text; the primitives take no such prop. */
function Described({ text, children }: { text: string; children: ReactNode }): ReactElement {
  const id = useId()
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    ref.current?.querySelector('button')?.setAttribute('aria-describedby', id)
  })
  return (
    <span className="live-act" onKeyDownCapture={swallowRepeat} ref={ref}>
      {children}
      <span id={id} className="sr-only">
        {text}
      </span>
    </span>
  )
}

/** What the viewed run offers: the open session's buttons, and the two actions of an ended run (Run details popover). */
function useRunOffers(runId: string): {
  sessionOpen: boolean
  canRetro: boolean
  canSave: boolean
  promote: ReturnType<typeof canPromote>
} {
  const summary = useAppStore((s) => s.runs[runId]?.summary)
  const summaries = useProjectSummaries()
  const sessionOpen = !!summary && (summary.status === 'running' || summary.status === 'idle' || summary.status === 'starting')
  // One conversation per chain: the retrospective reviews the whole chain and is offered once, on its newest session.
  const canRetro = !!summary && !sessionOpen && offersRetro(summary) && (newestOf(summaries, summary.id)?.id ?? summary.id) === summary.id
  const canSave = !!summary && !sessionOpen && offersSaveAsProject(summary)
  const promote = summary ? canPromote(summary) : { ok: false, reason: undefined }
  return { sessionOpen, canRetro, canSave, promote }
}

/**
 * The viewed run's quiet icon buttons in the message box's foot row to the left of Send (owner, 2026-12-13): Interrupt
 * turn and End session while the session is open (ending is optional: hiding the tab of an idle run with nothing pending
 * ends it too). Each keeps its name (aria-label and tooltip), its help text (aria-describedby) and the held-key guard.
 * Save as project and Org retrospective are not here: they are plain buttons in the Run details popover
 * (`RunDetailsActions`), because Org retrospective starts an Architect run that spends. This component also owns the
 * application menu handlers for both, so the menu keeps working while the popover is closed; `onSaveAsProject` opens the
 * view's Save as project dialog.
 */
export default function RunActions({ runId, onSaveAsProject }: { runId: string; onSaveAsProject: () => void }): ReactElement | null {
  const summary = useAppStore((s) => s.runs[runId]?.summary)
  const interrupt = useAppStore((s) => s.interrupt)
  const stopRun = useAppStore((s) => s.stopRun)
  const startRetro = useAppStore((s) => s.startRetro)
  const { sessionOpen, canRetro, canSave, promote } = useRunOffers(runId)
  // Application menu: registered only while the action applies, so the router says "Not available for this run." otherwise.
  const menuRef = useRef({ promote, startRetro, id: summary?.id ?? '', onSaveAsProject })
  menuRef.current = { promote, startRetro, id: summary?.id ?? '', onSaveAsProject }
  useEffect(() => {
    const offs: Array<() => void> = []
    if (canSave) {
      offs.push(
        registerMenuHandler('save-chat-as-project', () => {
          const p = menuRef.current.promote
          if (!p.ok) return p.reason ?? 'This chat cannot be saved as a project.'
          menuRef.current.onSaveAsProject()
        })
      )
    }
    if (canRetro) offs.push(registerMenuHandler('org-retrospective', () => void menuRef.current.startRetro(menuRef.current.id)))
    return () => offs.forEach((off) => off())
  }, [canSave, canRetro])
  if (!summary || !sessionOpen) return null
  const interruptHelp = 'Stops this turn. The session stays open.'
  // Optional: a session never has to be ended to leave it, hide its tab or come back; a new message continues an ended one.
  const endHelp = 'Optional. Stops the session and all its agents.'
  return (
    <div className="live-actions" role="group" aria-label="Run actions" data-testid="run-actions">
      <Described text={interruptHelp}>
        <IconButton icon={Pause} label="Interrupt turn" size="sm" onClick={() => void interrupt()} disabled={summary.status !== 'running'} testId="run-interrupt" />
      </Described>
      <Described text={endHelp}>
        <IconButton icon={Square} label="End session" size="sm" onClick={() => void stopRun()} testId="run-end-session" />
      </Described>
    </div>
  )
}

/**
 * Save as project (a finished chat) and Org retrospective (an ended work run) as plain buttons with their full names, at
 * the foot of the Run details popover. Org retrospective starts an Architect run and says it spends; it keeps the held-key
 * guard. `onDone` closes the popover; the Save as project dialog lives in the view, so closing does not remove it.
 */
export function RunDetailsActions({ runId, onSaveAsProject, onDone }: { runId: string; onSaveAsProject: () => void; onDone: () => void }): ReactElement | null {
  const summary = useAppStore((s) => s.runs[runId]?.summary)
  const startRetro = useAppStore((s) => s.startRetro)
  const mock = useAppStore((s) => !!s.appInfo?.mockAdapter)
  const setupModel = useAssistantModelName('setupModel')
  const { canRetro, canSave, promote } = useRunOffers(runId)
  const helpId = useId()
  if (!summary || (!canRetro && !canSave)) return null
  const retroHelp = `The Architect (${setupModel}) reviews this run and revises the org chart. ${mock ? 'Mock, no tokens.' : 'Spends tokens.'}`
  return (
    <div className="live-details-actions" role="group" aria-label="Run actions" data-testid="run-details-actions" onKeyDownCapture={swallowRepeat}>
      {canSave && (
        <div className="live-details-action">
          <span title={promote.ok ? undefined : promote.reason}>
            <Button
              size="sm"
              testId="run-save-as-project"
              disabled={!promote.ok}
              ariaDescribedBy={`${helpId}-save`}
              onClick={() => {
                onDone()
                onSaveAsProject()
              }}
            >
              Save as project
            </Button>
          </span>
          <span id={`${helpId}-save`} className="live-details-action-help">
            {promote.ok ? 'Saves this chat as a project in its folder.' : promote.reason}
          </span>
        </div>
      )}
      {canRetro && (
        <div className="live-details-action">
          <Button
            size="sm"
            testId="run-org-retrospective"
            ariaDescribedBy={`${helpId}-retro`}
            onClick={() => {
              onDone()
              void startRetro(summary.id)
            }}
          >
            Org retrospective
          </Button>
          <span id={`${helpId}-retro`} className="live-details-action-help">
            {retroHelp}
          </span>
        </div>
      )}
    </div>
  )
}
