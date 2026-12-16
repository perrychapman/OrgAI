import { useSyncExternalStore } from 'react'
import { projectKindOf } from '@shared/defaults'
import { isVirtualProjectId, type RunEvent } from '@shared/types'
import { useAppStore, waitingRuns } from '../store/useAppStore'

type AppState = ReturnType<typeof useAppStore.getState>
import { decisionLocationLabel } from './chatPermissions'
import { subscribeAlwaysAllowReceipt, type AlwaysAllowReceipt } from './decisionCard'
import { ANSWERED_CAP, ANSWERED_TTL, answeredChoice, answeredItem, buildWaiting, decidedByText, restoredItem, resolvedItemId, type InboxItem, type ResolvedEvent } from './inbox'

/**
 * Answered decisions for the Inbox, kept locally as bounded display summaries,
 * built from the `*.resolved` events the store already receives. Nothing here can answer anything: an entry is a record of
 * what was chosen. The one action an entry can carry is removing the rules an "Always allow" saved (B9), the same calls
 * as the run view's receipt line.
 *
 * The store drops a card before this module's event listener runs (it subscribed first), so the item each answer closes
 * is taken from a snapshot of the waiting items kept up to date from the store.
 */

export interface AnsweredEntry {
  restored?: true
  item: InboxItem
  /**
   * The rules an Always allow saved with this answer, when the permission card reported them, or the folder a folder
   * offer asked to save with what main said about it (`folderSaved`: true saved, false not saved, undefined not known yet).
   */
  saved?: { projectId: string; rules: string[]; folder?: string; folderSaved?: boolean }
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

const forgotten = new Set<string>()
const removedRuns = new Set<string>()
const evictedHistory = new Set<string>()

function forgetRun(runId: string): void {
  removedRuns.add(runId)
  for (const [id, item] of snapshot) if (item.runId === runId) snapshot.delete(id)
  if (lastReceipt?.runId === runId) lastReceipt = null
  entries = entries.filter(e => e.item.runId !== runId)
  emit()
}

function forget(projectId: string): void {
  forgotten.add(projectId)
  for (const [id, item] of snapshot) if (item.projectId === projectId) snapshot.delete(id)
  if (lastReceipt?.projectId === projectId) lastReceipt = null
  entries = entries.filter(e => e.item.projectId !== projectId)
  emit()
}

function reconcile(state: AppState): void {
  const cutoff = Date.now() - ANSWERED_TTL
  const known = new Set(state.projects.map(p => p.id))
  const byId = new Map(entries.map(e => [e.item.id, e]))
  for (const runs of Object.values(state.historyByProject)) {
    for (const run of runs) {
      if (!run.answeredDecisions || removedRuns.has(run.id) || evictedHistory.has(run.id) || forgotten.has(run.projectId) || (!known.has(run.projectId) && !isVirtualProjectId(run.projectId))) continue
      for (const d of run.answeredDecisions) {
        if (d.at <= cutoff) continue
        const item = restoredItem(run, d, decisionLocationLabel(run, state.projects))
        const prev = byId.get(item.id)
        if (!prev) byId.set(item.id, { item, restored: true })
        else if (prev.item.at !== d.at && prev.item.answer) {
          byId.set(item.id, { ...prev, item: { ...prev.item, at: d.at, answer: { ...prev.item.answer, at: d.at } } })
        }
      }
    }
  }
  entries = [...byId.values()].filter(e => e.item.at > cutoff).sort((a, b) => b.item.at - a.item.at).slice(0, ANSWERED_CAP)
  emit()
}

function expire(): void {
  if (entries.some(e => e.item.at <= Date.now() - ANSWERED_TTL)) reconcile(useAppStore.getState())
}

function record(e: ResolvedEvent): void {
  const choice = answeredChoice(e)
  if (choice === null) return
  const id = resolvedItemId(e as unknown as { type: string; runId?: string } & Record<string, unknown>)
  const waiting = id ? snapshot.get(id) : undefined
  if (!waiting) {
    if (!e.cancelled && !removedRuns.has(e.runId)) void useAppStore.getState().loadAllHistory().catch(() => {})
    return
  }
  snapshot.delete(id as string)
  const item = answeredItem(waiting, { text: choice, by: decidedByText(e.decidedBy), at: Date.now() })
  if (removedRuns.has(e.runId) || forgotten.has(item.projectId)) return
  entries = [{ item }, ...entries.filter(e => e.item.id !== item.id)].slice(0, ANSWERED_CAP)
  emit()
  // The card can report its saved rules before or after main's event: attach whichever came first.
  attachReceipt(lastReceipt)
}
let lastReceipt: AlwaysAllowReceipt | null = null

/** The Always allow receipt of a permission answered in this window: attach its saved rules to the answered entry. */
function attachReceipt(r: AlwaysAllowReceipt | null): void {
  if (!r?.requestId) return
  const id = `a:${r.runId}/${r.requestId}`
  const at = entries.findIndex((x) => x.item.id === id)
  if (at < 0 || (r.rules.length === 0 && !r.folder)) return
  // A folder receipt is updated again when main reports the outcome (noteFolderOutcome): the entry follows it, so the
  // Inbox never says "saved" unless main said so.
  const saved = { projectId: r.projectId, rules: [...r.rules], folder: r.folder, folderSaved: r.folder ? r.saved : undefined }
  entries = entries.map((x, i) => (i === at ? { ...x, saved } : x))
  emit()
}

const RESOLVED = new Set(['permission.resolved', 'question.resolved', 'rules.resolved', 'merge.resolved', 'proposal.resolved', 'mcpInstall.resolved'])

/** Starts the journal once per window (idempotent). Called when the Inbox module loads, which App does at start. */
export function startAnsweredJournal(): void {
  if (started || typeof window === 'undefined' || typeof window.orgai?.onRunEvent !== 'function') return
  started = true
  const initial = useAppStore.getState()
  const changes = window.BroadcastChannel ? new window.BroadcastChannel('orgai.inbox.removed') : null
  if (changes) changes.onmessage = e => {
    if (typeof e.data === 'string') forget(e.data)
  }
  window.setInterval?.(expire, 60_000)
  refresh(initial)
  reconcile(initial)
  useAppStore.subscribe((s, prev) => {
    if (s.projects !== prev.projects) {
      const ids = new Set(s.projects.map(p => p.id))
      for (const p of prev.projects) {
        if (ids.has(p.id)) continue
        forget(p.id)
        changes?.postMessage(p.id)
      }
    }
    if (s.historyByProject !== prev.historyByProject) reconcile(s)
    refresh(s)
  })
  window.orgai.onRunEvent((e: RunEvent) => {
    if (e.type === 'run.removed') {
      if (e.historyOnly) {
        evictedHistory.add(e.runId)
        entries = entries.filter(entry => !entry.restored || entry.item.runId !== e.runId)
        emit()
      } else forgetRun(e.runId)
      return
    }
    if (e.type === 'run.moved') {
      const state = useAppStore.getState()
      if (!state.projects.some(p => p.id === e.projectId)) {
        void state.loadProjects().then(() => {
          const name = decisionLocationLabel({ projectId: e.projectId }, useAppStore.getState().projects)
          entries = entries.map(entry => entry.item.runId === e.runId ? { ...entry, item: { ...entry.item, projectName: name } } : entry)
          emit()
        }).catch(() => {})
      }
      const projectName = decisionLocationLabel({ projectId: e.projectId }, useAppStore.getState().projects)
      entries = entries.map(entry => entry.item.runId === e.runId
        ? { restored: entry.restored, item: { ...entry.item, projectId: e.projectId, projectName } }
        : entry).filter(entry => !forgotten.has(entry.item.projectId))
      emit()
    } else if (RESOLVED.has(e.type)) record(e as unknown as ResolvedEvent)
  })
  subscribeAlwaysAllowReceipt((r) => {
    lastReceipt = r
    attachReceipt(r)
  })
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
    // Only rules that are still saved: the run view's receipt may have removed them already (its state is its own).
    const listed = await window.orgai.permissions.list(entry.saved.projectId)
    const still = Array.isArray(listed) ? entry.saved.rules.filter((r) => listed.includes(r)) : entry.saved.rules
    for (const rule of still) await window.orgai.permissions.remove({ projectId: entry.saved.projectId, rule })
    set('removed')
  } catch {
    set('failed')
  }
}

/** Test hook: forget everything (unit tests only). */
export function resetAnsweredJournalForTests(): void {
  entries = []
  forgotten.clear()
  removedRuns.clear()
  evictedHistory.clear()
  snapshot = new Map()
  lastRuns = []
  lastProjects = null
  lastReceipt = null
  emit()
}

/** Test hook: the entries, newest first (unit tests only; components use `useAnsweredEntries`). */
export function answeredEntriesForTests(): AnsweredEntry[] {
  return entries
}
