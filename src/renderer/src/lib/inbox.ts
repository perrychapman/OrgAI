import type { ProjectKind, ProposalKind } from '@shared/types'
import { waitingItems, type WaitingKind, type WaitRun } from './needsYou'
import { sinceLastSeen, errorFirstLine, type EndedRunLike } from './dashboard'
import type { TeamAttentionItem } from './teamFiles'

/**
 * The Inbox's list (docs/design/ui-overhaul/project/Inbox.dc.html), built from the same data the sidebar badge, the
 * Needs-you popover and the Dashboard count: `waitingItems` per open run plus the team-files items. Pure: no store, no
 * clock, no storage handle except the small read/write helpers that take one.
 */

/** The chips. One per kind of ask, plus Finished. Only kinds present in the data are drawn. */
export type InboxFilter = 'permission' | 'question' | 'review' | 'proposal' | 'other' | 'finished'
export const INBOX_FILTERS: readonly InboxFilter[] = ['permission', 'question', 'review', 'proposal', 'other', 'finished']
export const FILTER_LABEL: Record<InboxFilter, string> = {
  permission: 'Permissions',
  question: 'Questions',
  review: 'Reviews',
  proposal: 'Proposals',
  other: 'Other',
  finished: 'Finished'
}

export type InboxKind = WaitingKind | 'team' | 'finished' | 'failed'
export const KIND_LABEL: Record<InboxKind, string> = {
  permission: 'Permission',
  question: 'Question',
  rules: 'Rule',
  proposal: 'Proposal',
  merge: 'Review',
  install: 'New tool',
  plan: 'Plan',
  team: 'Team files',
  finished: 'Finished',
  failed: 'Failed'
}

const FILTER_OF: Record<InboxKind, InboxFilter> = {
  permission: 'permission',
  rules: 'permission',
  question: 'question',
  merge: 'review',
  proposal: 'proposal',
  team: 'proposal',
  install: 'other',
  plan: 'other',
  finished: 'finished',
  failed: 'finished'
}

/** What became of an answered decision (this app session only, from the `*.resolved` events). */
export interface InboxAnswer {
  /** "Allowed once", "Answered: 50", "Merged"... Untrusted parts (a question's answer) are plain text. */
  text: string
  /** Who decided, in words, when it was not this window ("Decided by a saved rule", "Answered in the terminal"). */
  by: string | null
  /** When the answer arrived, epoch ms. */
  at: number
}

export interface InboxItem {
  /** Stable across renders: `w:<runId>/<key>`, `t:<team key>`, `f:<runId>` or `a:<runId>/<key>` (answered). */
  id: string
  group: 'waiting' | 'finished' | 'answered'
  /** Set on an answered item: what was chosen and by whom. */
  answer?: InboxAnswer
  filter: InboxFilter
  kind: InboxKind
  kindLabel: string
  /** The ask, in words (the row's title). Untrusted text: render as plain text only. */
  title: string
  /** Who asks (an agent's name), or how a finished run ended. */
  who: string
  projectId: string
  projectName: string
  runId?: string
  /** The decision's key inside its run (a team item's `team:<projectId>`). */
  key?: string
  /** Waiting: when the decision was raised ('decision') or, when the card carries no time, when its run started ('run'). Finished: when it ended. Epoch ms. */
  at: number
  /** Where `at` comes from. 'none' = no time at all (a team-files item): it sorts last and shows no age. */
  atSource: 'decision' | 'run' | 'ended' | 'none'
}

/** What the builder reads of a live run: a WaitRun plus the summary fields the Inbox names it by. */
export interface InboxRunIn extends WaitRun {
  summary: WaitRun['summary'] & { projectId: string; kind?: string }
  agents: Record<string, { name: string }>
  // The time each decision was raised: requestedAt on a permission card, createdAt on the others. Absent on cards that
  // predate those fields; the row then falls back to the run's start.
  permissions?: readonly { id: string; agentId: string; toolName: string; input?: unknown; requestedAt?: number }[]
  proposals?: readonly { id: string; title?: string; kind?: ProposalKind; createdAt?: number }[]
  questions?: readonly { id: string; agentId: string; question: string; createdAt?: number }[]
  ruleRequests?: readonly { id: string; agentId: string; createdAt?: number }[]
  mergeReviews?: readonly { id: string; agentName: string; createdAt?: number }[]
  mcpInstalls?: readonly { id: string; agentId: string; createdAt?: number }[]
}

/** When one decision was raised, epoch ms; undefined when the card carries no usable time. */
function raisedAt(run: InboxRunIn, kind: WaitingKind, key: string): number | undefined {
  let t: unknown
  switch (kind) {
    case 'permission':
      t = run.permissions?.find((p) => p.id === key)?.requestedAt
      break
    case 'question':
      t = run.questions?.find((q) => q.id === key)?.createdAt
      break
    case 'rules':
      t = run.ruleRequests?.find((r) => r.id === key)?.createdAt
      break
    case 'install':
      t = run.mcpInstalls?.find((i) => i.id === key)?.createdAt
      break
    case 'merge':
      t = run.mergeReviews?.find((m) => m.id === key)?.createdAt
      break
    case 'proposal':
      t = run.proposals?.find((p) => p.id === key)?.createdAt
      break
    default:
      t = undefined
  }
  return typeof t === 'number' && Number.isFinite(t) && t > 0 ? t : undefined
}

export interface InboxFinishedIn extends EndedRunLike {
  projectId: string
  totalCostUsd?: number
  error?: string
  scheduleName?: string
}

/** The agent behind one decision, by the lists the cards come from. */
function whoOf(run: InboxRunIn, kind: WaitingKind, key: string): string {
  const named = (agentId: string | undefined): string => (agentId ? (run.agents[agentId]?.name ?? 'An agent') : 'An agent')
  const architect = (run.summary as { kind?: string }).kind === 'setup' ? 'The Architect' : undefined
  switch (kind) {
    case 'permission':
      return named(run.permissions?.find((p) => p.id === key)?.agentId)
    case 'question':
      return architect ?? named(run.questions?.find((q) => q.id === key)?.agentId)
    case 'rules':
      return named(run.ruleRequests?.find((r) => r.id === key)?.agentId)
    case 'install':
      return named(run.mcpInstalls?.find((i) => i.id === key)?.agentId)
    case 'merge':
      return run.mergeReviews?.find((m) => m.id === key)?.agentName ?? 'An agent'
    case 'proposal':
      return architect ?? 'The team'
    default:
      return 'The orchestrator'
  }
}

/** The label without its kind prefix, where the kind is already the pill ("Allow: Run npm test" reads "Run npm test"). */
export function askTitle(kind: WaitingKind, label: string): string {
  const prefix = kind === 'permission' ? 'Allow: ' : kind === 'question' ? 'Question: ' : ''
  return prefix && label.startsWith(prefix) ? label.slice(prefix.length) : label
}

export interface BuildWaitingInput {
  /** Runs with at least one open decision, in any order. */
  runs: readonly InboxRunIn[]
  teamItems: readonly TeamAttentionItem[]
  /** Name shown for a run's project. */
  projectName: (run: InboxRunIn) => string
  projectKind?: (projectId: string) => ProjectKind | undefined
}

/**
 * Every open decision, longest-waiting first: by when the decision was raised (the run's start when the card carries no
 * time), then the run's start, then the order its cards show; team-files items last (they have no run and no time). The
 * length is the number the sidebar badge and the Needs-you popover show.
 */
export function buildWaiting({ runs, teamItems, projectName, projectKind }: BuildWaitingInput): InboxItem[] {
  const ordered = [...runs].sort((a, b) => a.summary.startedAt - b.summary.startedAt || a.summary.id.localeCompare(b.summary.id))
  const out: InboxItem[] = []
  for (const run of ordered) {
    const name = projectName(run)
    for (const it of waitingItems(run, projectKind?.(run.summary.projectId))) {
      const raised = raisedAt(run, it.kind, it.key)
      out.push({
        id: `w:${it.runId}/${it.key}`,
        group: 'waiting',
        filter: FILTER_OF[it.kind],
        kind: it.kind,
        kindLabel: KIND_LABEL[it.kind],
        title: askTitle(it.kind, it.label),
        who: whoOf(run, it.kind, it.key),
        projectId: run.summary.projectId,
        projectName: name,
        runId: it.runId,
        key: it.key,
        at: raised ?? run.summary.startedAt,
        atSource: raised !== undefined ? 'decision' : 'run'
      })
    }
  }
  // Stable: equal times keep the run order and card order built above.
  out.sort((a, b) => a.at - b.at)
  for (const t of teamItems) {
    out.push({
      id: `t:${t.key}`,
      group: 'waiting',
      filter: FILTER_OF.team,
      kind: 'team',
      kindLabel: KIND_LABEL.team,
      title: t.label,
      who: 'Team files',
      projectId: t.projectId,
      projectName: t.projectName,
      key: t.key,
      at: Number.MAX_SAFE_INTEGER,
      atSource: 'none'
    })
  }
  return out
}

export interface BuildFinishedInput<T extends InboxFinishedIn> {
  summaries: readonly T[]
  /** The user's last "mark all read" (or first visit), epoch ms. */
  seenAt: number
  /** Run ids the user opened or cleared since. */
  read: ReadonlySet<string>
  now: number
  projectName: (summary: T) => string
  runName: (summary: T) => string
  /** At most this many (newest first). */
  cap?: number
}

/**
 * Runs that ended (finished or failed, one row per chain) after `seenAt`, newest first, minus the ones already read.
 * User-stopped runs, runs cut by a quit and paused runs are not news: the user did those or sees them elsewhere.
 */
export function buildFinished<T extends InboxFinishedIn>({ summaries, seenAt, read, now, projectName, runName, cap = 50 }: BuildFinishedInput<T>): InboxItem[] {
  const { items } = sinceLastSeen(summaries, seenAt, now, { cap: Number.MAX_SAFE_INTEGER })
  const out: InboxItem[] = []
  for (const e of items) {
    if (e.kind !== 'finished' && e.kind !== 'failed') continue
    if (read.has(e.run.id)) continue
    const failed = e.kind === 'failed'
    out.push({
      id: `f:${e.run.id}`,
      group: 'finished',
      filter: 'finished',
      kind: failed ? 'failed' : 'finished',
      kindLabel: failed ? KIND_LABEL.failed : KIND_LABEL.finished,
      title: runName(e.run),
      who: e.run.scheduleName ? `Scheduled: ${e.run.scheduleName}` : failed ? (errorFirstLine(e.run.error, 80) || 'The run failed') : 'The run finished',
      projectId: e.run.projectId,
      projectName: projectName(e.run),
      runId: e.run.id,
      at: e.endedAt,
      atSource: 'ended'
    })
  }
  return out.slice(0, cap)
}

/**
 * The Show selector (Inbox.md section 3): the four board entries, then the kind filter of the old chips as a second group
 * (OPEN-QUESTIONS 23: nothing the app could do is lost).
 */
export type InboxShow = 'all' | 'answer' | 'read' | 'answered'
export const SHOW_LABEL: Record<InboxShow, string> = { all: 'All', answer: 'To answer', read: 'To read', answered: 'Answered' }
export const INBOX_SHOWS: readonly InboxShow[] = ['all', 'answer', 'read', 'answered']

export interface InboxFilters {
  filter: InboxShow | InboxFilter
  /** A project id, or 'all'. */
  project: string
}
export const NO_FILTERS: InboxFilters = { filter: 'all', project: 'all' }

/** The label of a Show value: a board entry or a kind ("Permissions"). */
export function showLabel(filter: InboxFilters['filter']): string {
  return (SHOW_LABEL as Record<string, string>)[filter] ?? FILTER_LABEL[filter as InboxFilter] ?? 'All'
}

/** True when the item is listed under this Show value. A kind lists open and unread items only; answered ones are history. */
function shows(it: InboxItem, filter: InboxFilters['filter']): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'answer':
      return it.group === 'waiting'
    case 'read':
      return it.group === 'finished'
    case 'answered':
      return it.group === 'answered'
    default:
      return it.group !== 'answered' && it.filter === filter
  }
}

export function applyFilters(items: readonly InboxItem[], f: InboxFilters): InboxItem[] {
  return items.filter((it) => (f.project === 'all' || it.projectId === f.project) && shows(it, f.filter))
}

export interface InboxCounts {
  all: number
  answer: number
  read: number
  answered: number
  /** Kinds with at least one open or unread item; zero-count kinds are absent. */
  kinds: { filter: InboxFilter; count: number }[]
}

/** Show menu counts under the project filter (the search never changes them). */
export function filterCounts(items: readonly InboxItem[], project: string): InboxCounts {
  const scoped = project === 'all' ? items : items.filter((it) => it.projectId === project)
  const open = scoped.filter((it) => it.group !== 'answered')
  const kinds = INBOX_FILTERS.map((filter) => ({ filter, count: open.filter((it) => it.filter === filter).length })).filter((k) => k.count > 0)
  return {
    all: scoped.length,
    answer: scoped.filter((it) => it.group === 'waiting').length,
    read: scoped.filter((it) => it.group === 'finished').length,
    answered: scoped.filter((it) => it.group === 'answered').length,
    kinds
  }
}

/** A Show value that no longer lists anything (a kind that left) falls back to All; the four board entries always stay. */
export function effectiveFilter(filter: InboxFilters['filter'], counts: InboxCounts): InboxFilters['filter'] {
  if ((INBOX_SHOWS as readonly string[]).includes(filter)) return filter
  return counts.kinds.some((k) => k.filter === filter) ? filter : 'all'
}

/**
 * One line of the message, for the list row and the search (Inbox.md "Preview source"): built from real fields only,
 * never invented prose. Untrusted text: the row renders it as plain text.
 */
export function previewText(item: InboxItem, detail?: string): string {
  if (item.group === 'answered') return item.answer?.text ?? ''
  if (item.kind === 'plan') return 'Plan: blocked and needs your decision'
  if (item.kind === 'team') return 'The team files changed on disk'
  const d = (detail ?? '').split(/\r?\n/).find((l) => l.trim()) ?? ''
  return d.trim() || item.who
}

/**
 * Who a message is from, for the list row and the message header. A decision is from the agent that asks; a finished or
 * failed run is from its team (`who` then holds the run's one-line outcome, which is the preview).
 */
export function senderOf(item: InboxItem): string {
  return item.group === 'finished' ? 'The team' : item.who
}

/** What one waiting card holds for its preview line (the loose shapes of the run's card lists). */
export interface PreviewRunIn {
  permissions?: readonly { id: string; summary?: string; toolName?: string; input?: unknown }[]
  questions?: readonly { id: string; question: string }[]
  ruleRequests?: readonly { id: string; rules: readonly string[] }[]
  mergeReviews?: readonly { id: string; branch?: string; changedFiles?: readonly string[] }[]
  proposals?: readonly { id: string; title?: string }[]
  mcpInstalls?: readonly { id: string; spec?: { name?: string }; name?: string }[]
}

/** The preview source of a waiting card (Inbox.md "Preview source"); '' when the card is not in the run. */
export function waitingDetail(run: PreviewRunIn | undefined, kind: InboxKind, key: string | undefined): string {
  if (!run || !key) return ''
  switch (kind) {
    case 'permission': {
      const p = run.permissions?.find((x) => x.id === key)
      const input = p?.input as { command?: unknown } | undefined
      const command = typeof input?.command === 'string' ? input.command : ''
      return command || p?.summary || ''
    }
    case 'question':
      return run.questions?.find((x) => x.id === key)?.question ?? ''
    case 'rules':
      return run.ruleRequests?.find((x) => x.id === key)?.rules[0] ?? ''
    case 'merge': {
      const m = run.mergeReviews?.find((x) => x.id === key)
      if (!m) return ''
      const n = m.changedFiles?.length ?? 0
      return `${n} file${n === 1 ? '' : 's'} changed${m.branch ? ` on ${m.branch}` : ''}`
    }
    case 'proposal':
      return run.proposals?.find((x) => x.id === key)?.title ?? ''
    case 'install': {
      const i = run.mcpInstalls?.find((x) => x.id === key)
      return i?.spec?.name ?? i?.name ?? ''
    }
    default:
      return ''
  }
}

/** Plain, case-insensitive text match over sender, project, subject and preview. An empty query matches everything. */
export function matchesQuery(item: InboxItem, preview: string, query: string): boolean {
  const q = query.trim().toLocaleLowerCase()
  if (!q) return true
  return [item.who, item.projectName, item.title, preview, item.kindLabel].some((s) => (s ?? '').toLocaleLowerCase().includes(q))
}

/**
 * Waiting decisions the current Show, project and search leave out of the list. The page says this number whenever it
 * is above zero, so a filter never hides a pending decision silently.
 */
export function hiddenWaitingCount(waiting: readonly InboxItem[], shownIds: ReadonlySet<string>): number {
  return waiting.filter((it) => !shownIds.has(it.id)).length
}

/** "1 decision waiting is not shown", "3 decisions waiting are not shown". */
export function hiddenWaitingText(n: number): string {
  return n === 1 ? '1 decision waiting is not shown.' : `${n} decisions waiting are not shown.`
}

/** Projects that have items, by name, with their counts. */
export function projectOptions(items: readonly InboxItem[]): { id: string; name: string; count: number }[] {
  const by = new Map<string, { id: string; name: string; count: number }>()
  for (const it of items) {
    const at = by.get(it.projectId)
    if (at) at.count += 1
    else by.set(it.projectId, { id: it.projectId, name: it.projectName, count: 1 })
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/**
 * The selection after the list changed. Kept when still present; else the nearest item that followed it in the old
 * list, else the nearest one before it, else null. Answering an item therefore lands on the next one.
 */
export function nextSelection(prevIds: readonly string[], prevSelected: string | null, nextIds: readonly string[]): string | null {
  if (nextIds.length === 0) return null
  if (prevSelected !== null && nextIds.includes(prevSelected)) return prevSelected
  const at = prevSelected === null ? -1 : prevIds.indexOf(prevSelected)
  if (at < 0) return nextIds[0]
  const alive = new Set(nextIds)
  for (let i = at + 1; i < prevIds.length; i++) if (alive.has(prevIds[i])) return prevIds[i]
  for (let i = at - 1; i >= 0; i--) if (alive.has(prevIds[i])) return prevIds[i]
  return nextIds[0]
}

/**
 * The selection after the list changed, waiting first (Inbox.md section 4, "Answering selects the next message that is
 * waiting"): kept when still present; else the nearest waiting item that followed it in the old list, else the first
 * waiting item, else `nextSelection`.
 */
export function nextAfterAnswer(prevIds: readonly string[], prevSelected: string | null, nextIds: readonly string[], waitingIds: ReadonlySet<string>): string | null {
  if (nextIds.length === 0) return null
  if (prevSelected !== null && nextIds.includes(prevSelected)) return prevSelected
  const at = prevSelected === null ? -1 : prevIds.indexOf(prevSelected)
  if (at >= 0) {
    const alive = new Set(nextIds)
    for (let i = at + 1; i < prevIds.length; i++) if (alive.has(prevIds[i]) && waitingIds.has(prevIds[i])) return prevIds[i]
    const firstWaiting = nextIds.find((id) => waitingIds.has(id))
    if (firstWaiting) return firstWaiting
  }
  return nextSelection(prevIds, prevSelected, nextIds)
}

/** J / K: one step, stopping at the ends (no wrap, so the user always knows where the list ends). */
export function stepSelection(ids: readonly string[], selected: string | null, delta: 1 | -1 | 'first' | 'last'): string | null {
  if (ids.length === 0) return null
  if (delta === 'first') return ids[0]
  if (delta === 'last') return ids[ids.length - 1]
  const at = selected === null ? -1 : ids.indexOf(selected)
  if (at < 0) return delta === 1 ? ids[0] : ids[ids.length - 1]
  return ids[Math.min(ids.length - 1, Math.max(0, at + delta))]
}

/** "N to answer · M to read" (the board's words, the same names as the Show entries). */
export function summaryText(waiting: number, finished: number): string {
  return `${waiting} to answer · ${finished} to read`
}

// ---------------------------------------------------------------- answered (this app session only)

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
      if (e.scope === 'project') return 'Always allowed in this project'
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

/** The answered copy of a waiting item. */
export function answeredItem(waiting: InboxItem, answer: InboxAnswer): InboxItem {
  return { ...waiting, id: `a:${waiting.id.slice(2)}`, group: 'answered', answer, at: answer.at, atSource: 'ended' }
}

/** At most this many answered items are kept (newest first). */
export const ANSWERED_CAP = 50

// ---------------------------------------------------------------- pointer guards (a list or pane that moved under the pointer)

/** After the list's order changes, a row press is ignored for this long: the row under the pointer may not be the one aimed at. */
export const ROW_SETTLE_MS = 350
/** After a message replaced another by itself (an answer, the list moving), its reply bar ignores presses for this long. */
export const REPLY_SETTLE_MS = 450

/**
 * True when a pointer press on a reply-bar button may answer. Never when the press began before this message was shown
 * (the pointer was aimed at the message before it), never for the second click of a double click, and not during the
 * settle time after the message arrived by itself. A press on a message the user picked is never delayed.
 */
export function replyPressAllowed(p: { downAt: number | null; shownAt: number; now: number; auto: boolean; detail: number }): boolean {
  if (p.detail > 1) return false
  if (p.downAt !== null && p.downAt < p.shownAt) return false
  if (p.auto && p.now - p.shownAt < REPLY_SETTLE_MS) return false
  return true
}

/** True when a pointer press on a row may select it: the list did not change order since just before the press began. */
export function rowPressAllowed(downAt: number | null, movedAt: number): boolean {
  if (downAt === null) return true
  return movedAt <= downAt - ROW_SETTLE_MS
}

/** "just now", "5 min", "3 h", "2 d". */
export function relativeAgo(at: number, now: number): string {
  if (!Number.isFinite(at) || at >= Number.MAX_SAFE_INTEGER) return ''
  const ms = Math.max(0, now - at)
  const MIN = 60_000
  if (ms < MIN) return 'just now'
  if (ms < 60 * MIN) return `${Math.floor(ms / MIN)} min`
  if (ms < 24 * 60 * MIN) return `${Math.floor(ms / (60 * MIN))} h`
  return `${Math.floor(ms / (24 * 60 * MIN))} d`
}

// ---------------------------------------------------------------- teams with a run going

/** Run statuses the sidebar counts as open (a project row's working dot): the same set as the store's `isRunLive`. */
const OPEN_RUN_STATUSES: ReadonlySet<string> = new Set(['starting', 'running', 'idle', 'stopping'])

/** True for a run the sidebar shows as open. */
export function isOpenRunStatus(status: string): boolean {
  return OPEN_RUN_STATUSES.has(status)
}

/** Distinct projects with an open run: the number the empty Inbox names, the same rule as the sidebar's working dots. */
export function openTeamCount(runs: readonly { projectId: string; status: string }[]): number {
  return new Set(runs.filter((r) => isOpenRunStatus(r.status)).map((r) => r.projectId)).size
}

// ---------------------------------------------------------------- the activation guard (pure)

/**
 * The keys that press a card's button. A card's action must never be pressed by a key event that began before that
 * action had focus (a held or doubled Enter that moved focus there, or that is still repeating after the previous
 * card was answered). The guard is a small value the Inbox keeps in a ref:
 *  - `held`: guarded keys currently down (from the Inbox's own capture-phase key tracking);
 *  - `blocked`: the keys that were down when focus arrived in the detail pane, swallowed until each is released;
 *  - `until`: epoch ms before which a fresh press is also swallowed (a short dwell after Enter moved focus there, so a
 *    rapid second tap cannot answer the card the user has not yet seen).
 * A repeating keydown (`repeat`) is never allowed to press anything.
 */
export interface KeyGuard {
  held: readonly string[]
  blocked: readonly string[]
  until: number
}
export const GUARDED_KEYS: readonly string[] = ['Enter', ' ']
/** How long a fresh Enter / Space stays swallowed after Enter on a row moved focus to the card's action. */
export const ENTER_DWELL_MS = 400
export const FRESH_GUARD: KeyGuard = { held: [], blocked: [], until: 0 }

/** A key went down (only a non-repeating keydown counts as a press). */
export function guardPress(g: KeyGuard, key: string, repeat: boolean): KeyGuard {
  if (repeat || !GUARDED_KEYS.includes(key) || g.held.includes(key)) return g
  return { ...g, held: [...g.held, key] }
}

/** A key went up: it is no longer held and no longer blocked. */
export function guardRelease(g: KeyGuard, key: string): KeyGuard {
  if (!g.held.includes(key) && !g.blocked.includes(key)) return g
  return { ...g, held: g.held.filter((k) => k !== key), blocked: g.blocked.filter((k) => k !== key) }
}

/** Focus arrived in the detail pane from outside it: every key down right now is blocked until it is released. `dwellMs` adds a short fresh-press hold. */
export function guardArrive(g: KeyGuard, now: number, dwellMs = 0): KeyGuard {
  return { ...g, blocked: [...g.held], until: dwellMs > 0 ? now + dwellMs : g.until }
}

/** The window lost focus: a keyup may never arrive, so nothing is tracked as held and nothing stays blocked. */
export function guardReset(): KeyGuard {
  return FRESH_GUARD
}

/** True when this keydown must not reach the card (it would press its action). */
export function guardSwallows(g: KeyGuard, key: string, repeat: boolean, now: number): boolean {
  if (!GUARDED_KEYS.includes(key)) return false
  return repeat || g.blocked.includes(key) || now < g.until
}

/** Spoken when the selection moves by itself (the answered item left). */
export function afterAnswerText(next: InboxItem | null, index: number, total: number, remaining: number, verb: 'Answered' | 'Cleared' = 'Answered'): string {
  if (!next) return remaining === 0 ? `${verb}. Nothing is waiting on you.` : `${verb}.`
  return `${verb}. Next: ${next.title}, ${next.projectName}. ${index + 1} of ${total}.`
}

/** Spoken for a moved selection (J / K). */
export function selectionText(item: InboxItem, index: number, total: number): string {
  return `${item.kindLabel}: ${item.title}, ${item.projectName}. ${index + 1} of ${total}.`
}

/** The accessible name of a list row: everything the row shows, in reading order. */
export function rowName(item: InboxItem, when: string): string {
  const who = item.who ? `, ${item.who}` : ''
  const ago = when === 'just now' ? when : `${when} ago`
  const at = !when
    ? ''
    : item.group !== 'waiting'
      ? `, ended ${ago}`
      : item.atSource === 'decision'
        ? `, waiting ${when}`
        : `, run started ${ago}`
  return `${item.kindLabel}: ${item.title}${who}, ${item.projectName}${at}`
}

// ---------------------------------------------------------------- what the user has already seen (localStorage, renderer only)

export const INBOX_SEEN_KEY = 'orgai.inboxSeenAt'
export const INBOX_READ_KEY = 'orgai.inboxRead'
/** Read ids kept; the oldest go first. The 7 day window means older runs are never listed anyway. */
export const INBOX_READ_CAP = 200

type Reader = Pick<Storage, 'getItem'> | null | undefined
type Writer = Pick<Storage, 'setItem'> | null | undefined

export function readSeenAt(storage: Reader): number | null {
  try {
    const raw = storage?.getItem(INBOX_SEEN_KEY)
    if (raw === null || raw === undefined || raw.trim() === '') return null
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? n : null
  } catch {
    return null
  }
}
export function writeSeenAt(storage: Writer, ms: number): void {
  if (!Number.isFinite(ms) || ms <= 0) return
  try {
    storage?.setItem(INBOX_SEEN_KEY, String(Math.floor(ms)))
  } catch {
    /* storage unavailable */
  }
}
export function readReadIds(storage: Reader): string[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(INBOX_READ_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(-INBOX_READ_CAP) : []
  } catch {
    return []
  }
}
export function writeReadIds(storage: Writer, ids: readonly string[]): void {
  try {
    storage?.setItem(INBOX_READ_KEY, JSON.stringify(ids.slice(-INBOX_READ_CAP)))
  } catch {
    /* storage unavailable */
  }
}
