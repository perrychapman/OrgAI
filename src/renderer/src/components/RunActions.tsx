import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { FolderPlus, Pause, RotateCcw, Square } from 'lucide-react'
import { useAppStore, useProjectSummaries } from '../store/useAppStore'
import { newestOf } from '../lib/runChains'
import { IconButton } from './ui/IconButton'
import { useAssistantModelName } from '../lib/assistantModels'
import { canPromote, offersRetro, offersSaveAsProject } from '../lib/assistants'
import { registerMenuHandler } from '../lib/menuRegistry'
import SaveAsProjectDialog from './assistants/SaveAsProjectDialog'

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

/**
 * The viewed run's actions, quiet icon buttons in the message box's foot row to the left of Send (owner, 2026-12-13):
 * Interrupt turn and End session while the session is open (ending is optional: hiding the tab of an idle run with
 * nothing pending ends it too), Save as project after an ended chat, Org retrospective once a work run has ended. Each
 * keeps its name (aria-label and tooltip), its help text (aria-describedby) and the held-key guard.
 */
export default function RunActions({ runId }: { runId: string }): ReactElement | null {
  const summary = useAppStore((s) => s.runs[runId]?.summary)
  const interrupt = useAppStore((s) => s.interrupt)
  const stopRun = useAppStore((s) => s.stopRun)
  const startRetro = useAppStore((s) => s.startRetro)
  const mock = useAppStore((s) => !!s.appInfo?.mockAdapter)
  const setupModel = useAssistantModelName('setupModel')
  const [saving, setSaving] = useState(false)
  const summaries = useProjectSummaries()
  const sessionOpen = !!summary && (summary.status === 'running' || summary.status === 'idle' || summary.status === 'starting')
  // One conversation per chain: the retrospective reviews the whole chain and is offered once, on its newest session.
  const canRetro = !!summary && !sessionOpen && offersRetro(summary) && (newestOf(summaries, summary.id)?.id ?? summary.id) === summary.id
  const canSave = !!summary && !sessionOpen && offersSaveAsProject(summary)
  const promote = summary ? canPromote(summary) : { ok: false, reason: undefined }
  // Application menu: registered only while the action applies, so the router says "Not available for this run." otherwise.
  const menuRef = useRef({ promote, startRetro, id: summary?.id ?? '' })
  menuRef.current = { promote, startRetro, id: summary?.id ?? '' }
  useEffect(() => {
    const offs: Array<() => void> = []
    if (canSave) {
      offs.push(
        registerMenuHandler('save-chat-as-project', () => {
          const p = menuRef.current.promote
          if (!p.ok) return p.reason ?? 'This chat cannot be saved as a project.'
          setSaving(true)
        })
      )
    }
    if (canRetro) offs.push(registerMenuHandler('org-retrospective', () => void menuRef.current.startRetro(menuRef.current.id)))
    return () => offs.forEach((off) => off())
  }, [canSave, canRetro])
  if (!summary) return null
  if (!sessionOpen && !canRetro && !canSave) return null
  const interruptHelp = 'Stops this turn. The session stays open.'
  // Optional: a session never has to be ended to leave it, hide its tab or come back; a new message continues an ended one.
  const endHelp = 'Optional. Stops the session and all its agents.'
  const retroHelp = `The Architect (${setupModel}) reviews this run and revises the org chart. ${mock ? 'Mock, no tokens.' : 'Spends tokens.'}`
  return (
    <div className="live-actions" role="group" aria-label="Run actions" data-testid="run-actions">
      {sessionOpen && (
        <>
          <Described text={interruptHelp}>
            <IconButton icon={Pause} label="Interrupt turn" size="sm" onClick={() => void interrupt()} disabled={summary.status !== 'running'} testId="run-interrupt" />
          </Described>
          <Described text={endHelp}>
            <IconButton icon={Square} label="End session" size="sm" onClick={() => void stopRun()} testId="run-end-session" />
          </Described>
        </>
      )}
      {canSave && (
        <Described text={promote.ok ? 'Saves this chat as a project in its folder.' : (promote.reason ?? '')}>
          {promote.ok ? (
            <IconButton icon={FolderPlus} label="Save as project" size="sm" testId="run-save-as-project" onClick={() => setSaving(true)} />
          ) : (
            <span className="live-act-disabled" title={promote.reason}>
              <IconButton icon={FolderPlus} label="Save as project" size="sm" testId="run-save-as-project" disabled />
            </span>
          )}
        </Described>
      )}
      {canRetro && (
        <Described text={retroHelp}>
          <IconButton icon={RotateCcw} label="Org retrospective" size="sm" onClick={() => void startRetro(summary.id)} />
        </Described>
      )}
      {saving && <SaveAsProjectDialog summary={summary} onClose={() => setSaving(false)} />}
    </div>
  )
}
