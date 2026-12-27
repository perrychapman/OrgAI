import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, CalendarClock, Circle, Files, LoaderCircle, Minus, TriangleAlert } from 'lucide-react'
import type { RunOutput, RunSummary } from '@shared/types'
import { isVirtualProjectId } from '@shared/types'
import { costFigure } from '@shared/view/costFormat'
import { Button, buttonClass } from '../ui/Button'
import { Card } from '../ui/Card'
import { Icon } from '../ui/Icon'
import { List, Row } from '../ui/Row'
import { Status } from '../ui/Status'
import { StatTile } from '../charts/StatTile'
import { OutcomeStrip } from '../charts/OutcomeStrip'
import { selectedProject, useAppStore } from '../../store/useAppStore'
import { openNewRunWith } from '../home/startRun'
import { formatDuration, runCostInput, sumCosts } from '../../lib/cost'
import { canContinueIn, type ChainGroup } from '../../lib/runChains'
import { displayRunName, isOrgChangeRun, runKindWord } from '../../lib/orgChange'
import { promptLine, runTag, shortPrompt } from '../../lib/runLabels'
import { statusText, type RunStatusView } from '../../lib/runStatus'
import { kindLabel, outputsCountLabel } from '../../lib/outputs'
import { formatDateTime } from '../../lib/dates'
import { agentTally, agentsLabel, branchFacts, branchLines, chainFacts, filesNote, refusalText, rerunPlan, retryPlan, runSummaryText, RERUN_NOT_CARRIED, STEP_WORD, stepTone, tallyText, MARK_WORD, type AgentMark, type OutputsPhase } from '../../lib/runHistory'
import { useRunRecord } from './useRunRecord'
import { HistoryLearning } from './HistoryLearning'
import { CostText, Unknown } from './HistoryRow'
import { outcomeMarkOf, statusState } from './historyView'

const STEPS_SHOWN = 8
const OUTPUTS_SHOWN = 5
/** The request quoted in the Try again confirmation (plain text, one line). */
const REQUEST_CHARS = 140

const MARK_ORDER: readonly AgentMark[] = ['error', 'waiting', 'working', 'idle', 'done']
const STEP_ICON = { ok: Check, bad: TriangleAlert, skipped: Minus, working: LoaderCircle, pending: Circle } as const

/**
 * The selected conversation, beside the Runs card: its tag and status, name, what the team said it did, three tiles,
 * the actions, then the agents, the plan's steps and what it left. Everything comes from the run summaries, the run
 * record or the outputs index; a section whose facts do not exist is left out and nothing is estimated. Names, prompts,
 * errors, branch names and file titles are plain text.
 */
export function HistoryDetail({
  group,
  indexes,
  status,
  outputs,
  outputsPhase,
  onOpen,
  onContinue,
  onOpenOutputs
}: {
  group: ChainGroup<RunSummary>
  indexes: Map<string, number>
  status: RunStatusView
  /** The outputs of every session of the conversation, from the loaded index. */
  outputs: RunOutput[]
  /** Whether that index is still loading or failed: then "none" would be a guess. */
  outputsPhase: OutputsPhase
  onOpen: (id: string) => void
  onContinue: (id: string) => void
  onOpenOutputs: (id: string) => void
}): ReactElement {
  const { first, newest, members } = group
  const baseId = useId()
  const tag = runTag(indexes.get(first.id))
  const { record, phase: recordPhase } = useRunRecord(newest)
  const openSchedules = useAppStore((s) => s.openSchedules)
  const project = useAppStore(selectedProject)
  const selectedProjectId = project?.id
  const [again, setAgain] = useState<{ runId: string; state: 'busy' | 'error'; message?: string } | null>(null)
  const orgChange = isOrgChangeRun(first)
  const name = first.title || orgChange ? displayRunName(first) : promptLine(first.prompt)
  const facts = useMemo(() => chainFacts(members), [members])
  const cost = useMemo(() => sumCosts(members.map(runCostInput)), [members])
  const costShown = costFigure(cost)
  const scheduleId = members.find((m) => m.scheduleId)?.scheduleId
  const scheduleName = members.find((m) => m.scheduleName)?.scheduleName
  const canRerun = first.kind === 'work' && !first.quick && !isVirtualProjectId(first.projectId) && first.prompt.trim().length > 0
  const canContinue = canContinueIn(members, newest.id)

  const agents = useMemo(() => (record ? Object.values(record.agents ?? {}) : []), [record])
  const tally = useMemo(() => agentTally(agents.map((a) => a.state)), [agents])
  const branch = useMemo(() => branchLines(branchFacts(agents)), [agents])
  const root = agents.find((a) => a.parentId === null)
  const summary = runSummaryText({ planSummary: record?.plan?.summary, rootResult: root?.result })
  const steps = record?.plan?.steps ?? []
  const busy = again?.runId === first.id && again.state === 'busy'
  const failure = again?.runId === first.id && again.state === 'error' ? again.message : undefined

  // "Run it again" never starts anything: it opens the New run page of the run's own project with the request filled in,
  // so every start guard of that page applies (setup pending, a project that cannot start, the permission-mode
  // confirmation) and the user presses Start there. The guard ref makes a double click or a held Enter act once.
  const opening = useRef(false)
  const armed = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    // Another conversation was selected: the guard belongs to the one before.
    opening.current = false
    armed.current = false
    clearTimeout(timer.current)
    setAgain(null)
  }, [first.id])
  // "Try again" continues the failed run and spends tokens, so it never acts on the first press: the first press opens a
  // confirmation that names the project and the request, and only its own button calls runActions.retry. Enter acts on
  // key-up (a held Enter repeats keydown), a ref guard stops a double activation, and a refusal is shown inline.
  const [retry, setRetry] = useState<{ runId: string; state: 'confirm' | 'busy' | 'error'; message?: string } | null>(null)
  const retrying = useRef(false)
  const retryArmed = useRef(false)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const retryOffer = retryPlan(newest, selectedProjectId)
  const retryState = retry?.runId === newest.id ? retry : null
  useEffect(() => {
    retrying.current = false
    retryArmed.current = false
    setRetry(null)
  }, [newest.id])
  useEffect(() => {
    if (retryState?.state === 'confirm') cancelRef.current?.focus()
  }, [retryState?.state])
  const askRetry = (): void => {
    if (!retryOffer.ok) {
      setRetry({ runId: newest.id, state: 'error', message: retryOffer.reason })
      return
    }
    setRetry({ runId: newest.id, state: 'confirm' })
  }
  const confirmRetry = (): void => {
    if (retrying.current || !retryOffer.ok) return
    retrying.current = true
    const runId = newest.id
    setRetry({ runId, state: 'busy' })
    window.orgai.runActions
      .retry({ runId })
      .then((summary) => {
        retrying.current = false
        setRetry(null)
        onOpen(summary.id)
      })
      .catch((e: unknown) => {
        retrying.current = false
        setRetry({ runId, state: 'error', message: refusalText(e, 'The run could not be tried again.') })
      })
  }
  const onRetryKeyDown = (e: ReactKeyboardEvent<HTMLElement>): void => {
    if (e.key !== 'Enter' || !(e.target instanceof Element) || !e.target.closest('[data-retry-confirm]')) return
    e.preventDefault()
    if (!e.repeat) retryArmed.current = true
  }
  const onRetryKeyUp = (e: ReactKeyboardEvent<HTMLElement>): void => {
    if (e.key !== 'Enter' || !retryArmed.current) return
    retryArmed.current = false
    e.preventDefault()
    confirmRetry()
  }
  const runAgain = (): void => {
    if (opening.current) return
    const plan = rerunPlan(first, selectedProjectId)
    if (!plan.ok) {
      setAgain({ runId: first.id, state: 'error', message: plan.reason })
      return
    }
    opening.current = true
    setAgain({ runId: first.id, state: 'busy' })
    openNewRunWith(first.projectId, plan.text, plan.mode)
    // The page replaces History; if it somehow does not, the button comes back.
    timer.current = setTimeout(() => {
      opening.current = false
      setAgain(null)
    }, 1500)
  }
  // Enter acts once, when the key comes up: a held Enter repeats keydown, and a repeat landing on the composer that the
  // New run page focuses would send the request. Space and the mouse use the button's own click.
  const onAgainKeyDown = (e: ReactKeyboardEvent<HTMLElement>): void => {
    if (e.key !== 'Enter' || !(e.target instanceof Element) || !e.target.closest('button')) return
    e.preventDefault()
    if (!e.repeat) armed.current = true
  }
  const onAgainKeyUp = (e: ReactKeyboardEvent<HTMLElement>): void => {
    if (e.key !== 'Enter' || !armed.current) return
    armed.current = false
    e.preventDefault()
    runAgain()
  }

  const startedText = formatDateTime(first.startedAt)
  const meta = [startedText, runKindWord(first), members.length > 1 ? `${members.length} sessions` : '', scheduleName ? `Scheduled: ${scheduleName}` : ''].filter(Boolean).join(' · ')
  const failedLine = !summary && newest.error && status.word === 'Failed' ? newest.error.split(/\r?\n/)[0].slice(0, 300) : ''
  const fileNote = filesNote(outputsPhase, outputs.length)

  return (
    <Card
      title={tag}
      className="hist-detail"
      testId="history-detail"
      action={
        // The selected row's status already carries the live cue; this one rests (one loop per run on screen).
        <span title={newest.pauseReason ?? status.note} data-motion-paused="">
          <Status state={statusState(status.tone)} testId="history-detail-status">
            {statusText(status)}
          </Status>
        </span>
      }
    >
      <div className="hist-detail-body motion-view" key={group.key}>
        <div className="hist-detail-head">
          <h3 className="hist-detail-title" data-testid="history-detail-title">
            {name}
          </h3>
          {summary && <p className="hist-detail-text">{summary}</p>}
          {failedLine && <p className="hist-detail-text is-failed">{failedLine}</p>}
          <p className="ui-row-meta hist-detail-meta">{meta}</p>
        </div>

        <div className="ui-auto" style={{ '--min': '84px' } as CSSProperties} role="group" aria-label="Totals for this conversation">
          <StatTile size="tile" label="Agents" value={facts.agents === null ? <Unknown /> : String(facts.agents)} state={facts.agents === null ? 'unknown' : 'known'} arriving={false} still drawSeq={0} />
          <StatTile size="tile" label="Time" value={facts.wallMs === null ? <Unknown /> : formatDuration(facts.wallMs)} state={facts.wallMs === null ? 'unknown' : 'known'} arriving={false} still drawSeq={0} />
          <StatTile
            size="tile"
            label="Cost"
            value={<CostText value={cost} />}
            state={costShown.kind === 'unknown' ? 'unknown' : costShown.lowerBound ? 'lower-bound' : 'known'}
            title={costShown.title || undefined}
            arriving={false}
            still
            drawSeq={0}
          />
        </div>

        {/* The actions sit under the numbers, not at the foot of a long card: on a short window they stay in view. */}
        <div className="ui-line">
          <Button variant="primary" onClick={() => onOpen(newest.id)} testId="history-detail-open">
            Open the run
          </Button>
          {canRerun && (
            <span className="hist-again" onKeyDownCapture={onAgainKeyDown} onKeyUpCapture={onAgainKeyUp} onBlurCapture={() => (armed.current = false)}>
              <Button loading={busy} onClick={runAgain} testId="history-detail-again" ariaDescribedBy={`${baseId}-again`} title="Open the New run page with this request filled in. Nothing is sent until you start it there.">
                Run it again
              </Button>
            </span>
          )}
          {retryOffer.ok && (
            <Button onClick={askRetry} testId="history-detail-retry" inert={retryState?.state === 'busy'} ariaDescribedBy={`${baseId}-retry-sub`} title="Continue this failed run. You confirm before anything is sent.">
              Try again
            </Button>
          )}
          {canContinue && (
            <Button onClick={() => onContinue(newest.id)} testId="history-detail-continue" title="Open this run and continue its session with its memory">
              Continue from here
            </Button>
          )}
          {scheduleId && (
            <Button variant="ghost" icon={CalendarClock} testId="history-detail-schedule" onClick={() => openSchedules({ scheduleId })}>
              Open the schedule
            </Button>
          )}
        </div>
        {(canRerun || retryOffer.ok) && (
          <div className="hist-hints">
            {canRerun && (
              <>
                {/* The note below says the same at length and is this button's description. */}
                <p className="hist-hint" aria-hidden="true" data-testid="history-again-sub">
                  Opens New run with the same request
                </p>
                <p className="hist-hint" id={`${baseId}-again`} data-testid="history-again-note">
                  {RERUN_NOT_CARRIED}
                </p>
              </>
            )}
            {retryOffer.ok && (
              <p className="hist-hint" id={`${baseId}-retry-sub`} data-testid="history-retry-sub">
                Continues this run from where it failed
              </p>
            )}
          </div>
        )}
        {(retryState?.state === 'confirm' || retryState?.state === 'busy') && retryOffer.ok && (
          <div className="ui-sect hist-confirm" role="group" aria-labelledby={`${baseId}-retry`} data-testid="history-retry-confirm-box" onKeyDownCapture={onRetryKeyDown} onKeyUpCapture={onRetryKeyUp} onBlurCapture={() => (retryArmed.current = false)}>
            <p className="hist-detail-text" id={`${baseId}-retry`}>
              Try again continues this failed run in {project?.name ?? 'this project'} and sends {'“'}
              {shortPrompt(retryOffer.request, REQUEST_CHARS)}
              {'”'} to the team. It spends tokens against this project{'’'}s limits. Nothing is sent until you confirm.
            </p>
            <span className="ui-line">
              <button type="button" className={buttonClass('primary', 'sm')} data-retry-confirm="" data-testid="history-retry-confirm" aria-busy={retryState.state === 'busy' || undefined} onClick={() => confirmRetry()}>
                {retryState.state === 'busy' ? 'Starting…' : 'Yes, try again'}
              </button>
              <button type="button" className={buttonClass('ghost', 'sm')} ref={cancelRef} data-testid="history-retry-cancel" disabled={retryState.state === 'busy'} onClick={() => setRetry(null)}>
                Cancel
              </button>
            </span>
          </div>
        )}
        {retryState?.state === 'error' && (
          <p className="hist-error" role="alert" data-testid="history-retry-error">
            {retryState.message}
          </p>
        )}
        {failure && (
          <p className="hist-error" role="alert" data-testid="history-again-error">
            {failure}
          </p>
        )}

        {tally.total > 0 && (
          <section className="ui-sect" aria-labelledby={`${baseId}-agents`}>
            <h4 className="ui-sect-h" id={`${baseId}-agents`}>
              Agents
            </h4>
            <span className="hist-strip" data-motion-paused="">
              <OutcomeStrip marks={tally.marks.map(outcomeMarkOf)} more={tally.more} label={`${agentsLabel(tally.total)} in the latest session: ${tallyText(tally)}`} testId="history-agent-marks" />
            </span>
            <p className="hist-hint">
              {MARK_ORDER.filter((m) => tally.counts[m] > 0)
                .map((m) => `${tally.counts[m]} ${MARK_WORD[m]}`)
                .join(' · ')}
              {members.length > 1 ? ' (latest session)' : ''}
            </p>
            {newest.kind === 'work' && !newest.quick && !isVirtualProjectId(newest.projectId) &&
              newest.projectId === selectedProjectId && record?.summary.id === newest.id &&
              (newest.status === 'finished' || newest.status === 'error') && record.sessionLoop?.specialists.some(s=>s.practice) &&
              <HistoryLearning key={newest.id} projectId={newest.projectId} runId={newest.id} latest={members.length > 1}/>}
          </section>
        )}

        {steps.length > 0 && (
          <section className="ui-sect" aria-labelledby={`${baseId}-steps`}>
            <h4 className="ui-sect-h" id={`${baseId}-steps`}>
              How it went
            </h4>
            <ol className="hist-steps" data-testid="history-steps">
              {steps.slice(0, STEPS_SHOWN).map((s) => {
                const tone = stepTone(s.status)
                return (
                  <li key={s.id} className="hist-step" data-tone={tone}>
                    <Icon icon={STEP_ICON[tone]} size="xs" />
                    <span className="hist-step-text">
                      {s.title}
                      <span className="sr-only">: {STEP_WORD[s.status]}</span>
                    </span>
                  </li>
                )
              })}
            </ol>
            {steps.length > STEPS_SHOWN && <p className="hist-hint">{steps.length - STEPS_SHOWN} more steps in the run.</p>}
          </section>
        )}

        {first.kind === 'work' && !first.quick && (
          <section className="ui-sect" aria-labelledby={`${baseId}-left`}>
            <h4 className="ui-sect-h" id={`${baseId}-left`}>
              What it left
            </h4>
            {!record && (
              <p className="hist-hint" data-testid="history-left-branches-note">
                {recordPhase === 'loading' ? 'Checking what was merged…' : 'What was merged could not be loaded.'}
              </p>
            )}
            {record && branch.length === 0 && (
              <p className="hist-hint" data-testid="history-left-branches-note">
                No merge was recorded for this run.
              </p>
            )}
            {record && branch.length > 0 && (
              <List flush testId="history-left-branches" label="What was merged">
                {branch.map((l, i) => (
                  <Row key={i} title={l.title} meta={l.note || undefined} />
                ))}
              </List>
            )}
            {fileNote ? (
              <p className="hist-hint" data-testid="history-left-note">
                {fileNote}
              </p>
            ) : (
              <>
                <List flush testId="history-left" label="Files">
                  {outputs.slice(0, OUTPUTS_SHOWN).map((o) => (
                    <Row key={o.id} title={o.title} meta={o.relPath ? `${kindLabel(o.kind)} · ${o.relPath}` : kindLabel(o.kind)} />
                  ))}
                </List>
                <span>
                  <Button size="sm" variant="ghost" icon={Files} testId="history-detail-outputs" onClick={() => onOpenOutputs(newest.id)}>
                    {outputs.length > OUTPUTS_SHOWN ? `See all ${outputs.length} files` : `Open ${outputsCountLabel(outputs.length)}`}
                  </Button>
                </span>
              </>
            )}
          </section>
        )}
      </div>
    </Card>
  )
}
