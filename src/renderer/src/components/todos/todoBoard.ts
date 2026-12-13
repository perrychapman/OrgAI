// Pure text of the To-dos board (App redesign P6, docs/design/app-design-system/pages/Todos.md). No React, no store.
import type { TodoItem, TodoSuggestion } from '@shared/types'
import { todoOriginOf } from '@shared/todos'
import { clampLabel } from '@shared/view/clampLabel'
import { formatUsdCompact } from '@shared/view/cost'
import { relativeTime } from '@shared/view/runChains'

const DAY = 24 * 60 * 60 * 1000
export const WEEK_MS = 7 * DAY

/** Who put an item on the list: the visible words, and the run it came from (its tag only while the run is known). */
export interface TodoWho {
  /** "You", "Drafted by the assistant", an agent's role, or "Assistant". Plain text. */
  text: string
  /** Spoken before `text` for screen readers ("Added by"), so a bare role name is not ambiguous. Empty for the draft case. */
  spokenPrefix: string
  /** "from R16": the run an agent added it in, when that run is still known. */
  fromRunId?: string
  fromTag?: string
}

/**
 * The "who added it" part of a row's meta (pages/Todos.md section 3, "Who added it"). The origin is main-owned
 * (`todoOriginOf`); role names are agent text, clamped and shown as plain text.
 */
export function todoWho(item: Pick<TodoItem, 'origin' | 'createdBy' | 'source'>, tagOf: (runId: string) => string | undefined): TodoWho {
  const origin = todoOriginOf(item)
  if (origin === 'user') return { text: 'You', spokenPrefix: 'Added by ' }
  if (origin === 'assistant-draft') return { text: 'Drafted by the assistant', spokenPrefix: '' }
  const role = item.source?.roleName ? clampLabel(item.source.roleName, 40) : ''
  const runId = item.source?.runId
  const tag = runId ? tagOf(runId) : undefined
  return { text: role || 'Assistant', spokenPrefix: 'Added by ', ...(runId && tag ? { fromRunId: runId, fromTag: tag } : {}) }
}

/** Calendar days between two times in local time (0 = same day). */
function daysBetween(at: number, now: number): number {
  const a = new Date(at)
  const b = new Date(now)
  const da = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())
  const db = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())
  return Math.round((db - da) / DAY)
}

/** "finished today", "finished yesterday", "finished 3 days ago" (up to 6), then "finished on 3 Dec". */
export function finishedText(doneAt: number | undefined, now: number = Date.now()): string {
  if (typeof doneAt !== 'number' || !Number.isFinite(doneAt)) return 'finished'
  const d = daysBetween(doneAt, now)
  if (d <= 0) return 'finished today'
  if (d === 1) return 'finished yesterday'
  if (d < 7) return `finished ${d} days ago`
  return `finished on ${new Date(doneAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`
}

/** Done items whose doneAt is inside the last seven days. */
export function doneThisWeek(items: readonly Pick<TodoItem, 'status' | 'doneAt'>[], now: number = Date.now()): number {
  let n = 0
  for (const i of items) if (i.status === 'done' && typeof i.doneAt === 'number' && now - i.doneAt <= WEEK_MS) n++
  return n
}

/** One part of the context sentence; `strong` is the lead figure (drawn in `<b>`). */
export interface SummaryPart {
  text: string
  strong?: boolean
}

/**
 * The context sentence: "**2 open** · 3 done this week · 2 suggested by the team". Zero parts are dropped; an empty list
 * says "No to-dos yet"; a list with nothing open and nothing done this week says "Nothing open".
 */
export function todoSummary(c: { total: number; open: number; doneWeek: number; suggested: number }): SummaryPart[] {
  const parts: SummaryPart[] = []
  if (c.total === 0) parts.push({ text: 'No to-dos yet' })
  else if (c.open > 0) parts.push({ text: `${c.open} open`, strong: true })
  if (c.doneWeek > 0) parts.push({ text: `${c.doneWeek} done this week` })
  if (c.total > 0 && parts.length === 0) parts.push({ text: 'Nothing open' })
  if (c.suggested > 0) parts.push({ text: `${c.suggested} suggested by the team` })
  return parts
}

/** "Add 1 to-do" / "Add 3 to-dos". */
export function addCountLabel(n: number): string {
  return `Add ${n} to-do${n === 1 ? '' : 's'}`
}

/** The draft's cost as main reported it: null is "Not priced", never $0. */
export function draftCostText(costUsd: number | null): string {
  return typeof costUsd === 'number' && Number.isFinite(costUsd) ? formatUsdCompact(costUsd) : 'Not priced'
}

/** "Reviewer · R15 · 2 min ago": the agent's role (or "Assistant"), the run's tag when known, and the age. */
export function suggestionMeta(s: Pick<TodoSuggestion, 'source' | 'createdAt'>, tagOf: (runId: string) => string | undefined, now: number = Date.now()): string {
  const role = s.source?.roleName ? clampLabel(s.source.roleName, 40) : ''
  const tag = s.source?.runId ? tagOf(s.source.runId) : undefined
  return [role || 'Assistant', tag, Number.isFinite(s.createdAt) ? relativeTime(s.createdAt, now) : undefined].filter(Boolean).join(' · ')
}

/**
 * Whether a key press on a control is a held key's repeat (Enter or Space). A held key on a focused button would press
 * it again and again; every action on this page that writes or spends takes one press per key-down.
 */
export function isHeldActivation(e: { key: string; repeat: boolean }): boolean {
  return e.repeat && (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar')
}

/** Ctrl+Enter (Cmd+Enter on macOS) in the ask box asks for a draft; a held key never asks twice. */
export function isBreakDownKey(e: { key: string; repeat: boolean; ctrlKey?: boolean; metaKey?: boolean; isComposing?: boolean }): boolean {
  return e.key === 'Enter' && !e.repeat && !e.isComposing && (!!e.ctrlKey || !!e.metaKey)
}
