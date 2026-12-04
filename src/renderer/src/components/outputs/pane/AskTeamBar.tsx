// "Ask the team" (docs/design/outputs-viewer.md 4.6 items 4-5, 5.6, 6.2): sends the open marks of the viewed version through
// outputs:revise (scope 'notes') to the run in view. It can continue a run and spend, so a held key and a second press while
// a request is in flight do nothing. A refusal keeps everything: marks, the request text and focus.
import type { ReactElement } from 'react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { OUTPUT_REVISE_TEXT_MAX } from '@shared/types'
import { Button } from '../../ui/Button'
import { Textarea } from '../../ui/Textarea'
import { cleanIpcError } from '../../../lib/ipcError'
import { runMenuAction } from '../../../lib/menuRegistry'
import { MARKS_KEPT, SENT_TO_TEAM, askPlan, askTeamLabel, openNotes, refusalView } from '../../../lib/outputMarks'
import { validateInstruction } from '../../../lib/outputRevise'
import { useAppStore } from '../../../store/useAppStore'
import { notesOfVersion, useOutputDetail } from '../outputDetailContext'
import '../../../styles/output-marks.css'

type Result =
  | { kind: 'sent' }
  /** A refusal, a held run, no target or a failed call: `text` is the whole line (main's sentence, then the marks are kept). */
  | { kind: 'refused' | 'held' | 'none' | 'error'; text: string; goto: boolean }

export interface AskTeamBarProps {
  /** The run in view: the revise goes to it when outputs:reviseOptions offers it. */
  runId: string
}

export default function AskTeamBar({ runId }: AskTeamBarProps): ReactElement | null {
  const ctx = useOutputDetail()
  const uid = useId()
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const busy = useRef(false)
  const sentIds = useRef<Set<string>>(new Set())
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const version = ctx?.version ?? 0
  const outputId = ctx?.output.id ?? ''
  const open = useMemo(() => openNotes(notesOfVersion(ctx?.notes ?? null, version)), [ctx?.notes, version])
  const openKey = open.map((n) => n.id).join(',')

  // A result belongs to the output and version it was made on; "Sent" also goes when a mark the request did not carry appears.
  useEffect(() => {
    setResult(null)
    setProblem('')
    sentIds.current = new Set()
  }, [outputId, version])
  useEffect(() => {
    setResult((r) => (r?.kind === 'sent' && open.some((n) => !sentIds.current.has(n.id)) ? null : r))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey])

  if (!ctx) return null
  const count = open.length
  const sent = result?.kind === 'sent'
  const showForm = count > 0 || sent

  const say = (r: Result, line: string): void => {
    if (!alive.current) return
    setResult(r)
    ctx.announce(line)
  }

  const send = async (runTarget: string, noteIds: string[]): Promise<void> => {
    const res = await window.orgai.outputs.revise({
      projectId: ctx.output.projectId,
      outputId: ctx.output.id,
      version: ctx.version,
      scope: 'notes',
      noteIds,
      instruction: text.trim(),
      target: { type: 'run', runId: runTarget }
    })
    if (!alive.current) return
    if ('refused' in res) {
      const view = refusalView(res.refused)
      say({ kind: view.goto ? 'held' : 'refused', text: view.text, goto: view.goto }, view.text)
      return
    }
    // The same pending revision the Revise dialog registers, so RevisionStatus says "Waiting for the team".
    useAppStore.getState().addPendingRevision({
      requestId: res.requestId,
      runId: res.runId,
      projectId: ctx.output.projectId,
      outputId: ctx.output.id,
      title: ctx.output.title,
      version: ctx.version,
      at: Date.now()
    })
    sentIds.current = new Set(noteIds)
    ctx.reloadNotes()
    setText('')
    say({ kind: 'sent' }, SENT_TO_TEAM)
  }

  const ask = async (): Promise<void> => {
    // A key held down or a second press while a request is in flight must not send twice.
    if (busy.current || count === 0) return
    const bad = validateInstruction('notes', text, count)
    if (bad) {
      setProblem(bad)
      ctx.announce(bad)
      return
    }
    setProblem('')
    busy.current = true
    setPending(true)
    try {
      const options = await window.orgai.outputs.reviseOptions({ projectId: ctx.output.projectId, outputId: ctx.output.id })
      if (!alive.current) return
      const plan = askPlan(open, options, runId)
      if (plan.kind === 'direct') await send(plan.runId, plan.noteIds)
      else if (plan.kind === 'held') {
        // With a decision waiting, point to it. With none (a usage limit holds the run) main's own sentence is the answer.
        if (document.querySelector('.frame-tray button')) say({ kind: 'held', text: plan.sentence, goto: true }, plan.sentence)
        else await send(runId, open.map((n) => n.id))
      } else if (plan.kind === 'dialog') {
        ctx.openRevise({ scope: 'notes', noteIds: plan.noteIds, instruction: text.trim() })
      } else if (plan.kind === 'none') {
        say({ kind: 'none', text: plan.sentence, goto: false }, plan.sentence)
      }
    } catch (e) {
      const line = `${cleanIpcError(e, 'The request could not be sent.')} ${MARKS_KEPT}`
      say({ kind: 'error', text: line, goto: false }, line)
    } finally {
      busy.current = false
      if (alive.current) setPending(false)
    }
  }

  const textId = `${uid}-text`
  const problemId = `${uid}-problem`
  return (
    <div className="ask-team" data-testid="ask-team-bar">
      {showForm && (
        <div className="ask-team-form">
          <label className="ask-team-label" htmlFor={textId}>
            Add a request (optional)
          </label>
          <div className="ask-team-row">
            <Textarea
              id={textId}
              value={text}
              rows={1}
              maxLength={OUTPUT_REVISE_TEXT_MAX}
              placeholder="For example: make this section shorter."
              invalid={Boolean(problem)}
              aria-describedby={problem ? problemId : undefined}
              data-testid="ask-team-text"
              onChange={(v) => {
                setText(v)
                if (problem) setProblem('')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault()
                  if (!e.repeat) void ask()
                }
              }}
            />
            <div
              className="ask-team-action"
              onKeyDown={(e) => {
                // Enter on a held button repeats the click; a spend must be asked for once.
                if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
              }}
            >
              <Button variant="primary" size="sm" testId="ask-team" inert={pending || count === 0} ariaLabel={pending ? undefined : askTeamLabel(count)} onClick={() => void ask()}>
                {pending ? 'Sending…' : 'Ask the team'}
              </Button>
            </div>
          </div>
          {problem && (
            <p id={problemId} className="ask-team-problem" data-testid="ask-team-problem">
              {problem}
            </p>
          )}
        </div>
      )}
      {result?.kind === 'sent' && (
        <p className="ask-team-status" data-testid="ask-team-status">
          {SENT_TO_TEAM}
        </p>
      )}
      {result && result.kind !== 'sent' && (
        <p className="ask-team-refused" data-testid="ask-team-refused" data-kind={result.kind}>
          {result.text}
          {result.goto && (
            <>
              {' '}
              <Button size="sm" variant="ghost" className="ask-team-link" testId="ask-team-goto" onClick={() => runMenuAction('go-to-decision')}>
                Go to the question
              </Button>
            </>
          )}
          {result.kind === 'none' && (
            <>
              {' '}
              <Button
                size="sm"
                variant="ghost"
                className="ask-team-link"
                testId="ask-team-choose"
                onClick={() => ctx.openRevise({ scope: 'notes', noteIds: open.map((n) => n.id), instruction: text.trim() })}
              >
                Choose where to send it
              </Button>
            </>
          )}
        </p>
      )}
    </div>
  )
}
