// "Ask the team" (docs/design/outputs-viewer.md 4.6 items 4-5, 5.6, 6.2): sends the open marks of the viewed version through
// outputs:revise (scope 'notes') to the run in view. It can continue a run and spend, so a held key and a second press while
// a request is in flight do nothing. A refusal keeps everything: marks, the request text and focus.
//
// An unkept draft is kept as a note first and goes with the rest (so nothing the person drew is silently left out); the status
// sentence says so. The bar is one row (`lead` = the Marks toggle, the request field, the button) with the result lines
// above it, so a result never moves the row, and `trail` (the Marks list) under it.
import type { ReactElement, ReactNode } from 'react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import type { OutputNote } from '@shared/types'
import { OUTPUT_REVISE_TEXT_MAX } from '@shared/types'
import { Button } from '../../ui/Button'
import { Textarea } from '../../ui/Textarea'
import { cleanIpcError } from '../../../lib/ipcError'
import { runMenuAction } from '../../../lib/menuRegistry'
import { noteTextProblem } from '../../../lib/outputNotes'
import { KEEP_FAILED, MARKS_KEPT, askMarkCount, askPlan, openNotes, refusalView } from '../../../lib/outputMarks'
import { validateInstruction } from '../../../lib/outputRevise'
import { useAppStore } from '../../../store/useAppStore'
import { notesOfVersion, useOutputDetail } from '../outputDetailContext'
import { keepDraft } from '../OutputDetail'
import '../../../styles/file-sheet-marks.css'

type Result =
  | { kind: 'sent'; withDraft: boolean }
  /** A refusal, a held run, no target or a failed call: `text` is the whole line (main's sentence, then the marks are kept). */
  | { kind: 'refused' | 'held' | 'none' | 'error'; text: string; goto: boolean }

const SENT = 'Sent. The team answers in the conversation.'
const requests = new Map<string, string>()

export interface AskTeamBarProps {
  marking?: boolean
  /** The run in view: the revise goes to it when outputs:reviseOptions offers it. */
  runId: string
  /** Above the result lines (the marks summary). */
  above?: ReactNode
  /** First in the request row (the Marks toggle). */
  lead?: ReactNode
  marks?: ReactNode
  /** Under the row (the Marks list). */
  trail?: ReactNode
}

export default function AskTeamBar({ runId, above, lead, marks, trail, marking = false }: AskTeamBarProps): ReactElement | null {
  const ctx = useOutputDetail()
  const uid = useId()
  const requestKey = JSON.stringify([ctx?.output.projectId, ctx?.output.id, ctx?.version])
  const [text, setText] = useState(() => requests.get(requestKey) ?? '')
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
  useEffect(() => {
    if (result?.kind !== 'sent') return
    const timer = window.setTimeout(() => setResult(null), 5000)
    return () => window.clearTimeout(timer)
  }, [result])

  if (!ctx) return null
  const draft = ctx.draft
  const count = askMarkCount(open.length, draft !== null)
  const sent = result?.kind === 'sent'
  const placeholder = marking ? 'Say what to change' : ctx.output.missing ? 'Ask the team to make it again' : 'Ask for a change'
  const canSend = count > 0 || text.trim().length > 0

  const say = (r: Result, line: string): void => {
    if (!alive.current) return
    setResult(r)
    ctx.announce(line)
  }

  const send = async (runTarget: string, noteIds: string[], withDraft: boolean): Promise<void> => {
    const res = await window.orgai.outputs.revise({
      projectId: ctx.output.projectId,
      outputId: ctx.output.id,
      version: ctx.version,
      scope: noteIds.length ? 'notes' : 'whole',
      ...(noteIds.length ? { noteIds } : {}),
      instruction: text.trim(),
      target: { type: 'run', runId: runTarget }
    })
    if ('refused' in res) {
      const view = refusalView(res.refused)
      say({ kind: view.goto ? 'held' : 'refused', text: view.text, goto: view.goto }, view.text)
      return
    }
    requests.delete(requestKey)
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
    if (!alive.current) return
    sentIds.current = new Set(noteIds)
    ctx.reloadNotes()
    setText('')
    say({ kind: 'sent', withDraft }, SENT)
  }

  const ask = async (): Promise<void> => {
    // A key held down or a second press while a request is in flight must not send twice.
    if (busy.current || !canSend) return
    if (ctx.dirty || ctx.mode === 'edit') {
      const line = 'Save or close the editor before sending your request.'
      setProblem(line)
      ctx.announce(line)
      return
    }
    if (draft?.originVersion !== undefined && draft.originVersion !== ctx.version) {
      const line = 'Keep or discard the mark on its original version before sending.'
      setProblem(line)
      ctx.announce(line)
      return
    }
    const bad = validateInstruction('notes', text, count)
    if (bad) {
      setProblem(bad)
      ctx.announce(bad)
      return
    }
    const draftProblem = draft ? noteTextProblem(draft.text) : null
    if (draftProblem) {
      setProblem(draftProblem)
      ctx.announce(draftProblem)
      return
    }
    setProblem('')
    busy.current = true
    setPending(true)
    try {
      // The draft first: kept as a note (the same call as Keep mark), then it goes with the kept ones.
      let kept: OutputNote | null = null
      if (draft) {
        try {
          kept = await keepDraft(ctx.output, ctx.version, draft)
        } catch {
          say({ kind: 'error', text: `${KEEP_FAILED} Nothing was sent.`, goto: false }, `${KEEP_FAILED} Nothing was sent.`)
          return
        }
        if (!alive.current) return
        ctx.setSelection(null)
        window.getSelection()?.removeAllRanges()
        ctx.setDraft(null)
        ctx.reloadNotes()
      }
      const planNotes = kept ? [...open, kept] : open
      const options = await window.orgai.outputs.reviseOptions({ projectId: ctx.output.projectId, outputId: ctx.output.id })
      if (!alive.current) return
      const plan = askPlan(planNotes, options, runId, text)
      if (plan.kind === 'direct') await send(plan.runId, plan.noteIds, kept !== null)
      else if (plan.kind === 'held') {
        // With a decision waiting, point to it. With none (a usage limit holds the run) main's own sentence is the answer.
        if (document.querySelector('[data-testid="decisions"] .decision-card button')) say({ kind: 'held', text: plan.sentence, goto: true }, plan.sentence)
        else await send(runId, planNotes.map((n) => n.id), kept !== null)
      } else if (plan.kind === 'dialog') {
        ctx.openRevise({ scope: plan.noteIds.length ? 'notes' : 'whole', noteIds: plan.noteIds, instruction: text.trim() })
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
      {above}
      {result?.kind === 'sent' && (
        <p className="ask-team-status" data-testid="ask-team-status">
          {SENT}
        </p>
      )}
      {result && result.kind !== 'sent' && (
        <div className="ask-team-refused" data-testid="ask-team-refused" data-kind={result.kind}>
          <span className="ask-team-refused-text">{result.text}</span>
          {result.goto && (
            <Button size="sm" variant="secondary" className="ask-team-link" testId="ask-team-goto" onClick={() => runMenuAction('go-to-decision')}>
              Go to the question
            </Button>
          )}
          {result.kind === 'none' && (
            <Button
              size="sm"
              variant="secondary"
              className="ask-team-link"
              testId="ask-team-choose"
              onClick={() => ctx.openRevise({ scope: open.length ? 'notes' : 'whole', noteIds: open.map((n) => n.id), instruction: text.trim() })}
            >
              Choose where to send it
            </Button>
          )}
        </div>
      )}
      <div className="ask-team-row" data-testid="ask-team-row">
        {lead}
        <>
            <label className="ask-team-label sr-only" htmlFor={textId}>
              {placeholder}
            </label>
            <Textarea dictate
              id={textId}
              value={text}
              rows={1}
              disabled={pending}
              maxLength={OUTPUT_REVISE_TEXT_MAX}
              placeholder={placeholder}
              invalid={Boolean(problem)}
              aria-describedby={problem ? problemId : undefined}
              data-testid="ask-team-text"
              onChange={(v) => {
                setText(v)
                requests.delete(requestKey)
                if (v) requests.set(requestKey, v)
                if (requests.size > 64) requests.delete(requests.keys().next().value ?? '')
                if (problem) setProblem('')
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  if (!e.repeat) void ask()
                }
              }}
            />
            {marks}
            <div
              className="ask-team-action"
              onKeyDown={(e) => {
                // Enter on a held button repeats the click; a spend must be asked for once.
                if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
              }}
            >
              <Button variant="primary" size="sm" icon={ArrowUp} className="ask-team-send" testId="ask-team" inert={pending || !canSend} ariaLabel={pending ? 'Sending…' : 'Send to the team'} onClick={() => void ask()}>{null}</Button>
            </div>
        </>
      </div>
      {problem && (
        <p id={problemId} className="ask-team-problem" data-testid="ask-team-problem">
          {problem}
        </p>
      )}
      {trail}
    </div>
  )
}
