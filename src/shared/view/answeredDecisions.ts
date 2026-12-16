import type { AnsweredDecision, RunEvent } from '../types'

export const ANSWERED_CAP = 500
export const ANSWERED_TTL = 30 * 86_400_000

/** The `*.resolved` events an answered item is built from (the fields read; structurally the RunEvent members). */
export type ResolvedEvent =
  | { type: 'permission.resolved'; runId: string; requestId: string; cancelled?: true; scope?: 'once' | 'session' | 'project'; savedToProject?: true; decidedBy?: { surface: string } }
  | { type: 'question.resolved'; runId: string; questionId: string; answer: { selected: string[]; text?: string }; cancelled?: true; decidedBy?: { surface: string } }
  | { type: 'rules.resolved'; runId: string; requestId: string; decision: { behavior: 'grant'; scope: 'run' | 'project' } | { behavior: 'deny'; message?: string }; cancelled?: true; decidedBy?: { surface: string } }
  | { type: 'merge.resolved'; runId: string; reviewId: string; decision: { behavior: 'merge' | 'discard' | 'hold' }; cancelled?: true; decidedBy?: { surface: string } }
  | { type: 'proposal.resolved'; runId: string; proposalId: string; decision: { behavior: 'approve' | 'revise' | 'decline' }; cancelled?: true; decidedBy?: { surface: string } }
  | { type: 'mcpInstall.resolved'; runId: string; requestId: string; outcome: { approved: boolean; scope?: string }; cancelled?: true; decidedBy?: { surface: string } }

/** The waiting item id a resolved event closes (`w:<runId>/<key>`), or null for another event. */
export function resolvedItemId(e: { type: string; runId?: string } & Record<string, unknown>): string | null {
  const key =
    e.type === 'permission.resolved' || e.type === 'rules.resolved' || e.type === 'mcpInstall.resolved'
      ? e.requestId
      : e.type === 'question.resolved'
        ? e.questionId
        : e.type === 'merge.resolved'
          ? e.reviewId
          : e.type === 'proposal.resolved'
            ? e.proposalId
            : undefined
  return typeof key === 'string' && typeof e.runId === 'string' ? `w:${e.runId}/${key}` : null
}

/** One line, at most `max` characters, for an answer taken from untrusted text. */
function clipLine(s: string, max: number): string {
  const line = s.replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/**
 * What was chosen, in words ("Allowed once", "Answered: 50"); null for a cancelled card (the run ended unanswered: not an
 * answer, never listed as one). Pure.
 */
export function answeredChoice(e: ResolvedEvent): string | null {
  if (e.cancelled) return null
  switch (e.type) {
    case 'permission.resolved':
      if (e.scope === 'once') return 'Allowed once'
      if (e.scope === 'session') return 'Allowed for session'
      if (e.scope === 'project') return 'Chose Always allow for this project'
      // No scope: a deny from this window (its card always sends a scope with an allow). From the command line an allow
      // can come without one, so there the event cannot tell allow from deny: say only that it was answered.
      return !e.decidedBy || e.decidedBy.surface === 'desktop' ? 'Denied' : 'Answered'
    case 'question.resolved': {
      const parts = [...(e.answer?.selected ?? []), ...(e.answer?.text ? [e.answer.text] : [])]
      return parts.length ? `Answered: ${clipLine(parts.join(', '), 120)}` : 'Answered'
    }
    case 'rules.resolved':
      return e.decision?.behavior === 'grant' ? (e.decision.scope === 'project' ? 'Always allowed for project' : 'Allowed for this run') : 'Denied'
    case 'merge.resolved':
      return e.decision?.behavior === 'merge' ? 'Merged' : e.decision?.behavior === 'discard' ? 'Discarded' : 'Held for later'
    case 'proposal.resolved':
      return e.decision?.behavior === 'approve' ? 'Approved' : e.decision?.behavior === 'revise' ? 'Changes requested' : 'Declined'
    case 'mcpInstall.resolved':
      return e.outcome?.approved ? 'Approved' : 'Denied'
  }
}

/** Who decided, when it was not this window; null for the desktop (the user here) or an older event that does not say. */
export function decidedByText(by: { surface: string } | undefined): string | null {
  switch (by?.surface) {
    case 'policy':
      return 'Decided by a saved rule'
    case 'cli':
      return 'Answered from the command line'
    case 'tui':
      return 'Answered in the terminal'
    default:
      return null
  }
}

const kinds = {
  'permission.resolved': 'permission', 'rules.resolved': 'rules', 'question.resolved': 'question',
  'merge.resolved': 'merge', 'proposal.resolved': 'proposal', 'mcpInstall.resolved': 'install'
} as const

/** Only fixed outcomes cross a restart. Never copy the request or a question's answer. */
export function closedDecision(event: RunEvent, at: number): AnsweredDecision | null {
  if (!Object.hasOwn(kinds, event.type)) return null
  const e = event as ResolvedEvent
  if (e.cancelled) return null
  const outcome = e.type === 'question.resolved' ? 'Answered' : answeredChoice(e)
  const key = 'questionId' in e ? e.questionId : 'reviewId' in e ? e.reviewId : 'proposalId' in e ? e.proposalId : e.requestId
  return outcome && key ? { key, kind: kinds[e.type], at, outcome, surface: e.decidedBy?.surface } : null
}
