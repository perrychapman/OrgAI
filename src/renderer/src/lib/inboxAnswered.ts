import { useSyncExternalStore } from 'react'
import { projectKindOf } from '@shared/defaults'
import type { RunEvent } from '@shared/types'
import { useAppStore, waitingRuns } from '../store/useAppStore'

type AppState = ReturnType<typeof useAppStore.getState>
import { decisionLocationLabel } from './chatPermissions'
import { subscribeAlwaysAllowReceipt, type AlwaysAllowReceipt } from './decisionCard'
import { ANSWERED_CAP, answeredChoice, answeredItem, buildWaiting, decidedByText, resolvedItemId, type InboxItem, type ResolvedEvent } from './inbox'

/**
 * Answered decisions for the Inbox's "Answered" entry (NEW-FUNCTIONALITY B7): this app session only, renderer only,
 * built from the `*.resolved` events the store already receives. Nothing here can answer anything: an entry is a record of
 * what was chosen. The one action an entry can carry is removing the rules an "Always allow" saved (B9), the same calls
 * as the run view's receipt line.
 *
 * The store drops a card before this module's event listener runs (it subscribed first), so the item each answer closes
 * is taken from a snapshot of the waiting items kept up to date from the store.
 */

export interface AnsweredEntry {
  item: InboxItem
  /** The rules an Always allow saved with this answer, when the permission card reported them. */
  saved?: { projectId: string; rules: string[]; folder?: string }
  /** The remove-the-saved-rule action: idle until pressed. */
  removal?: 'busy' | 'removed' | 'failed'
}

let entries: AnsweredEntry[] = []
const listeners = new Set<() => void>()
let snapshot = new Map<string, InboxItem>()
let lastRuns: unknown[] = []
let lastProjects: unknown = null
let started = false

function emit(): void {
  listeners.forEach((l) => l())
}

function same(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i])
}

/** Rebuilds the snapshot only when a run with open decisions (or the project list) changed. */
function refresh(state: AppState): void {
  const runs = waitingRuns(state)
  if (same(runs, lastRuns) && state.projects === lastProjects) return
  lastRuns = runs
  lastProjects = state.projects
  const items = buildWaiting({
    runs,
    teamItems: [],
    projectName: (r) => decisionLocationLabel(r.summary as Parameters<typeof decisionLocationLabel>[0], state.projects),
    projectKind: (id) => projectKindOf(state.projects.find((p) => p.id === id))
  })
  // Keep items that left in this update a little longer: the resolved event can arrive just after the store dropped it.
  const next = new Map<string, InboxItem>()
  for (const it of items) next.set(it.id, it)
  for (const [id, it] of snapshot) if (!next.has(id) && next.size < 400) next.set(id, it)
  snapshot = next
}

function record(e: ResolvedEvent): void {
  const choice = answeredChoice(e)
  if (choice === null) return
  const id = resolvedItemId(e as unknown as { type: string; runId?: string } & Record<string, unknown>)
  const waiting = id ? snapshot.get(id) : undefined
  if (!waiting) return
  snapshot.delete(id as string)
  const item = answeredItem(waiting, { text: choice, by: decidedByText(e.decidedBy), at: Date.now() })
  entries = [{ item }, ...entries.filter((x) => x.item.id !== item.id)].slice(0, ANSWERED_CAP)
  emit()
}

/** The Always allow receipt of a permission answered in this window: attach its saved rules to the answered entry. */
function attachReceipt(r: AlwaysAllowReceipt | null): void {
  if (!r?.requestId) return
  const id = `a:${r.runId}/${r.requestId}`
  const at = entries.findIndex((x) => x.item.id === id)
  if (at < 0 || (r.rules.length === 0 && !r.folder)) return
  const saved = { projectId: r.projectId, rules: [...r.rules], folder: r.folder }
  entries = entries.map((x, i) => (i === at ? { ...x, saved } : x))
  emit()
}

const RESOLVED = new Set(['permission.resolved', 'question.resolved', 'rules.resolved', 'merge.resolved', 'proposal.resolved', 'mcpInstall.resolved'])

/** Starts the journal once per window (idempotent). Called when the Inbox module loads, which App does at start. */
export function startAnsweredJournal(): void {
  if (started || typeof window === 'undefined' || typeof window.orgai?.onRunEvent !== 'function') return
  started = true
  refresh(useAppStore.getState())
  useAppStore.subscribe((s) => refresh(s))
  window.orgai.onRunEvent((e: RunEvent) => {
    if (RESOLVED.has(e.type)) record(e as unknown as ResolvedEvent)
  })
  subscribeAlwaysAllowReceipt(attachReceipt)
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}
const read = (): AnsweredEntry[] => entries

/** The answered entries, newest first. */
export function useAnsweredEntries(): AnsweredEntry[] {
  return useSyncExternalStore(subscribe, read, read)
}

/**
 * Removes the rules an "Always allow" saved (the one real undo, B9). The allowed action itself stays done. Never throws;
 * the entry says whether it worked.
 */
export async function removeSavedRules(itemId: string): Promise<void> {
  const entry = entries.find((x) => x.item.id === itemId)
  if (!entry?.saved || entry.saved.rules.length === 0 || entry.removal === 'busy' || entry.removal === 'removed') return
  const set = (removal: AnsweredEntry['removal']): void => {
    entries = entries.map((x) => (x.item.id === itemId ? { ...x, removal } : x))
    emit()
  }
  set('busy')
  try {
    for (const rule of entry.saved.rules) await window.orgai.permissions.remove({ projectId: entry.saved.projectId, rule })
    set('removed')
  } catch {
    set('failed')
  }
}

/** Test hook: forget everything (unit tests only). */
export function resetAnsweredJournalForTests(): void {
  entries = []
  snapshot = new Map()
  lastRuns = []
  lastProjects = null
  emit()
}
