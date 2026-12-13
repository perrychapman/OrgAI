import type { ReactElement, ReactNode } from 'react'
import { useMemo } from 'react'
import { isVirtualProjectId } from '@shared/types'
import { formatDateTime } from '@shared/view/dates'
import { useAppStore } from '../../store/useAppStore'
import { Avatar, avatarInitials } from '../ui/Avatar'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { DecisionSurfaceProvider, type DecisionSurface } from '../DecisionCard'
import PermissionCard from '../PermissionCard'
import QuestionCard from '../QuestionCard'
import ProposalCard from '../ProposalCard'
import RuleRequestCard from '../RuleRequestCard'
import MergeReviewCard from '../MergeReviewCard'
import McpInstallCard from '../McpInstallCard'
import { openTeamFilesDecision } from '../../lib/menuActions'
import { errorFirstLine } from '../../lib/dashboard'
import { type InboxItem } from '../../lib/inbox'
import { removeSavedRules, type AnsweredEntry } from '../../lib/inboxAnswered'
import { folderReceiptText } from '../../lib/decisionCard'
import { money } from '../../lib/usage'
import { showHidden } from '../../lib/hiddenChars'
import { oneLine } from '../../lib/decisionTitle'
import { displayRunName } from '../../lib/orgChange'
import { openProjectSettings } from '../../lib/openProjectSettings'
import { PROJECT_SETTINGS_SECTIONS } from '../../lib/settingsTarget'

/**
 * The waiting run's own card for this item, drawn as the open message (`DecisionSurfaceProvider` 'message'), or the way to
 * answer it in the run when the run holds no such card. The answer calls are the ones the run view uses.
 */
function WaitingCard({ item, onOpenRun }: { item: InboxItem; onOpenRun: (item: InboxItem) => void }): ReactElement {
  const run = useAppStore((s) => (item.runId ? s.runs[item.runId] : undefined))
  const project = useAppStore((s) => s.projects.find((p) => p.id === item.projectId))
  const surface = useMemo<DecisionSurface>(() => ({ surface: 'message', projectName: oneLine(showHidden(item.projectName), 80) }), [item.projectName])
  if (!run || !item.runId || !item.key) return <AnswerInRun item={item} onOpenRun={onOpenRun} />
  const runId = item.runId
  const key = item.key
  const isSetup = run.summary.kind === 'setup'
  const who = (agentId: string): string => run.agents[agentId]?.name ?? 'An agent'
  const st = useAppStore.getState
  let card: ReactElement | null = null
  if (item.kind === 'permission') {
    const p = run.permissions.find((x) => x.id === key)
    if (p) card = <PermissionCard runId={runId} request={p} who={who(p.agentId)} onDecide={(d) => st().decideIn(runId, p.id, d)} />
  } else if (item.kind === 'question') {
    const q = (run.questions ?? []).find((x) => x.id === key)
    if (q) card = <QuestionCard runId={runId} question={q} who={isSetup ? 'The Architect' : who(q.agentId)} onAnswer={(a) => st().answerQuestionIn(runId, q.id, a)} />
  } else if (item.kind === 'rules') {
    const r = (run.ruleRequests ?? []).find((x) => x.id === key)
    if (r) card = <RuleRequestCard runId={runId} request={r} who={who(r.agentId)} onDecide={(d) => window.orgai.permissions.decideRequest({ runId, requestId: r.id, decision: d })} />
  } else if (item.kind === 'proposal') {
    const p = run.proposals.find((x) => x.id === key)
    if (p)
      card = (
        <ProposalCard
          runId={runId}
          who={isSetup ? 'The Architect' : who(p.agentId)}
          agentId={isSetup ? undefined : p.agentId}
          proposal={p}
          currentRoles={project?.roles ?? []}
          onDecide={(d) => window.orgai.setup.decide({ runId, proposalId: p.id, decision: d })}
        />
      )
  } else if (item.kind === 'merge') {
    const m = (run.mergeReviews ?? []).find((x) => x.id === key)
    if (m) card = <MergeReviewCard runId={runId} review={m} onDecide={(d) => window.orgai.runs.decideMerge({ runId, reviewId: m.id, decision: d })} />
  } else if (item.kind === 'install') {
    const i = (run.mcpInstalls ?? []).find((x) => x.id === key)
    if (i) card = <McpInstallCard runId={runId} request={i} agentName={who(i.agentId)} />
  }
  if (!card) return <AnswerInRun item={item} onOpenRun={onOpenRun} />
  return <DecisionSurfaceProvider value={surface}>{card}</DecisionSurfaceProvider>
}

/**
 * The open message for an item that is not a card (a finished run, team files, a blocked plan, an answered decision):
 * the same frame as a card drawn as a message (`msg-*` in cards.css). Every string is plain text.
 */
function Message({
  item,
  hue,
  where,
  when,
  tag,
  children,
  reply,
  replyLabel,
  testKind
}: {
  item: InboxItem
  hue?: string
  where: string
  when: number | null
  tag: ReactNode
  children?: ReactNode
  reply: ReactNode
  replyLabel: string
  testKind?: string
}): ReactElement {
  return (
    <article className="msg-pane" aria-label={`${item.kindLabel}: ${item.title}`} data-kind={testKind ?? item.kind}>
      <header className="msg-head">
        <Avatar initials={avatarInitials(item.who) || '·'} hue={hue} size={36} done={item.group === 'answered'} />
        <div className="msg-from">
          <span className="msg-who">
            <span className="msg-who-name">{oneLine(showHidden(item.who), 120)}</span> <span className="msg-to">to you</span>
          </span>
          <span className="msg-where">{where}</span>
        </div>
        {when !== null && when > 0 && when < Number.MAX_SAFE_INTEGER && <span className="msg-when">{formatDateTime(when)}</span>}
      </header>
      <div className="msg-body">
        <div className="msg-tags">{tag}</div>
        <h2 className="msg-sub">{oneLine(showHidden(item.title), 400)}</h2>
        {children}
      </div>
      <footer className={item.group === 'answered' ? 'msg-reply is-done' : 'msg-reply'} role="group" aria-label={replyLabel}>
        {reply}
      </footer>
    </article>
  )
}

/** Where a message comes from: "<project> · <run name>"; the run name from the store when the run is known. */
function useWhere(item: InboxItem): string {
  const runName = useAppStore((s) => {
    if (!item.runId) return ''
    const summary = s.runs[item.runId]?.summary ?? Object.values(s.historyByProject).flat().find((h) => h.id === item.runId)
    return summary ? displayRunName(summary) : ''
  })
  const project = oneLine(showHidden(item.projectName), 80)
  return runName ? `${project} · ${oneLine(showHidden(runName), 120)}` : project
}

/**
 * The open message (Inbox.md section 3, "Message pane"). A waiting decision is the run view's own card drawn as a message
 * (so the answer, the scopes and the errors are the card's own); everything else gets its own small message. Nothing here
 * sends an answer on its own: every answer is a visible button in the reply bar. An answered message never offers to
 * answer again.
 */
export default function InboxDetail({
  item,
  hue,
  answered,
  onOpenRun,
  onClear,
  onOpenFiles,
  onTryAgain
}: {
  item: InboxItem
  hue?: string
  /** The journal entry of an answered item. */
  answered?: AnsweredEntry
  /** Open the run (or the team tab) for this item. Finished runs are marked read first. */
  onOpenRun: (item: InboxItem) => void
  onClear: (item: InboxItem) => void
  onOpenFiles: (item: InboxItem) => void
  /** Opens New run with the failed run's task; never starts anything. Absent when there is nothing to retry. */
  onTryAgain?: (item: InboxItem) => void
}): ReactElement {
  const where = useWhere(item)
  const summary = useAppStore((s) => (item.group === 'finished' && item.runId ? (s.runs[item.runId]?.summary ?? Object.values(s.historyByProject).flat().find((h) => h.id === item.runId)) : undefined))
  const projectExists = useAppStore((s) => isVirtualProjectId(item.projectId) || s.projects.some((p) => p.id === item.projectId))

  if (item.group === 'answered') {
    const saved = answered?.saved
    const removal = answered?.removal
    const many = (saved?.rules.length ?? 0) > 1
    return (
      <div className="inbox-open" data-testid="inbox-detail" data-kind={item.kind} data-group="answered">
        <Message
          item={item}
          hue={hue}
          where={where}
          when={item.answer?.at ?? item.at}
          tag={<Badge tone="success">{item.kindLabel}</Badge>}
          replyLabel={`Answered: ${item.kindLabel}`}
          reply={
            <>
              <span className="msg-status" data-testid="inbox-answered-status">
                {item.answer?.by ? `${item.answer.by}: ` : 'You: '}
                {item.answer?.text ?? 'Answered'}
              </span>
              <span className="msg-spacer" />
              {saved && saved.rules.length > 0 && (
                // Stays in place (inert, still focusable) once done, so focus is not dropped to the page.
                <Button variant="ghost" size="sm" testId="inbox-remove-rule" inert={removal === 'busy' || removal === 'removed'} onClick={() => void removeSavedRules(item.id)}>
                  {removal === 'removed' ? (many ? 'Rules removed' : 'Rule removed') : many ? 'Remove the saved rules' : 'Remove the saved rule'}
                </Button>
              )}
              {saved?.folder && projectExists && (
                <Button variant="ghost" size="sm" testId="inbox-allowed-folders" onClick={() => openProjectSettings(saved.projectId, PROJECT_SETTINGS_SECTIONS.allowedFolders)}>
                  Allowed folders
                </Button>
              )}
              {item.runId && (
                <Button variant="link" size="sm" testId="inbox-answered-open" onClick={() => onOpenRun(item)}>
                  Open the run
                </Button>
              )}
            </>
          }
        >
          <p className="msg-p">{item.answer?.by ? `${item.answer.by}. This decision is closed and cannot be answered again.` : 'You answered this. It is closed and cannot be answered again.'}</p>
          {saved && saved.rules.length > 0 && (
            <p className="msg-p" role="status" data-testid="inbox-saved-rules">
              {removal === 'removed'
                ? `${many ? 'Rules' : 'Rule'} removed. Matching calls will ask again.`
                : removal === 'failed'
                  ? `The ${many ? 'rules were' : 'rule was'} not removed. Remove ${many ? 'them' : 'it'} in project Settings.`
                  : `Saved ${many ? `${saved.rules.length} rules` : 'a rule'}: `}
              {removal !== 'removed' && removal !== 'failed' && (
                <>
                  <code className="msg-code-inline">{saved.rules.join(', ')}</code>. Removing it does not take back the action already allowed.
                </>
              )}
            </p>
          )}
          {saved?.folder && (
            // Never "saved" unless main reported it (the same words as the run view's receipt).
            <p className="msg-p" data-testid="inbox-saved-folder">
              {folderReceiptText(saved.folderSaved).lead}
              <code className="msg-code-inline">{saved.folder}</code>
              {folderReceiptText(saved.folderSaved).tail}
            </p>
          )}
        </Message>
      </div>
    )
  }

  if (item.group === 'waiting' && item.kind !== 'team') {
    return (
      <div className="inbox-open" data-testid="inbox-detail" data-kind={item.kind} data-group="waiting">
        <WaitingCard item={item} onOpenRun={onOpenRun} />
      </div>
    )
  }

  if (item.kind === 'team') {
    return (
      <div className="inbox-open" data-testid="inbox-detail" data-kind="team" data-group="waiting">
        <Message
          item={item}
          where={oneLine(showHidden(item.projectName), 80)}
          when={null}
          tag={<Badge tone="attention">{item.kindLabel}</Badge>}
          replyLabel={`Answer: ${item.kindLabel}`}
          reply={
            <Button variant="primary" size="sm" testId="inbox-team-open" onClick={() => openTeamFilesDecision(item.projectId)} className="inbox-main">
              Review team changes
            </Button>
          }
        >
          <p className="msg-p">The team files changed on disk. Approve or refuse each change on the Team tab.</p>
        </Message>
      </div>
    )
  }

  // A finished or failed run.
  const failed = item.kind === 'failed'
  const ended = summary?.endedAt ?? item.at
  const started = summary?.startedAt
  const minutes = started ? Math.max(1, Math.round((ended - started) / 60_000)) : null
  // Unknown cost is never shown as zero: a missing or zero figure shows nothing.
  const cost = summary && summary.totalCostUsd > 0 ? money(summary.totalCostUsd) : null
  const error = failed ? errorFirstLine(summary?.error, 240) : ''
  const facts = [minutes !== null ? `${minutes} min` : null, cost].filter(Boolean).join(' · ')
  return (
    <div className="inbox-open" data-testid="inbox-detail" data-kind={item.kind} data-group="finished">
      <Message
        item={item}
        hue={hue}
        where={where}
        when={ended}
        tag={<Badge tone={failed ? 'danger' : 'success'}>{item.kindLabel}</Badge>}
        replyLabel={`Answer: ${item.kindLabel}`}
        reply={
          <>
            {failed && onTryAgain ? (
              <Button variant="primary" size="sm" testId="inbox-try-again" onClick={() => onTryAgain(item)} className="inbox-main">
                Try again
              </Button>
            ) : (
              !failed && (
                <Button variant="primary" size="sm" testId="inbox-open-files" onClick={() => onOpenFiles(item)} className="inbox-main">
                  Open the files
                </Button>
              )
            )}
            <Button variant={failed && !onTryAgain ? 'primary' : 'secondary'} size="sm" testId="inbox-finished-open" onClick={() => onOpenRun(item)} className={failed && !onTryAgain ? 'inbox-main' : undefined}>
              Open the run
            </Button>
            <span className="msg-spacer" />
            <Button variant="ghost" size="sm" testId="inbox-finished-clear" onClick={() => onClear(item)}>
              Mark as read
            </Button>
          </>
        }
      >
        <p className="msg-p">{failed ? 'The run stopped with an error. Nothing is waiting on you.' : 'The run finished. Nothing is waiting on you.'}</p>
        {error && <pre className="msg-code">{error}</pre>}
        {facts && <p className="msg-p msg-facts">{facts}</p>}
      </Message>
    </div>
  )
}

/** A plain message with the way to the run, for an ask the run holds no card for (a blocked plan, or a card that just went). */
function AnswerInRun({ item, onOpenRun }: { item: InboxItem; onOpenRun: (item: InboxItem) => void }): ReactElement {
  const where = useWhere(item)
  return (
    <Message
      item={item}
      where={where}
      when={item.atSource === 'none' ? null : item.at}
      tag={<Badge tone="attention">{item.kindLabel}</Badge>}
      replyLabel={`Answer: ${item.kindLabel}`}
      reply={
        <Button variant="primary" size="sm" testId="inbox-answer-in-run" onClick={() => onOpenRun(item)} className="inbox-main">
          Answer in run
        </Button>
      }
    >
      <p className="msg-p">{item.kind === 'plan' ? 'Plan: blocked and needs your decision. ' : ''}This one is answered in the run.</p>
    </Message>
  )
}
