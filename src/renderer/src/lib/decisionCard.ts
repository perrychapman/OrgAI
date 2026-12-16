import { useSyncExternalStore } from 'react'
import type { MergeReview } from '@shared/types'

/**
 * Pure copy and helpers for the decision cards (UI overhaul Components board): how long a card has waited, the
 * "allowed N times" line, the merge review facts and the tray's breakdown line. Every input may be absent; absent means
 * unknown and shows nothing, never a made-up zero.
 */

export type DecisionKindName = 'permission' | 'rules' | 'question' | 'proposal' | 'install' | 'merge'

/** "just now", "2 min", "3 h", "2 d" from a start time; null for a missing, invalid or future time. */
export function waitingLabel(since: number | undefined, now: number): string | null {
  if (typeof since !== 'number' || !Number.isFinite(since) || since <= 0) return null
  const min = Math.floor((now - since) / 60_000)
  if (min < 0) return null
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  if (h < 48) return `${h} h`
  return `${Math.floor(h / 24)} d`
}

/** The absolute time for the title and the accessible description ("Raised Nov 22, 3:04 PM"). */
export function waitingAbsolute(since: number | undefined): string | null {
  if (typeof since !== 'number' || !Number.isFinite(since) || since <= 0) return null
  const d = new Date(since)
  if (Number.isNaN(d.getTime())) return null
  return `Raised ${d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`
}

/** "You have allowed this 3 times"; nothing for absent, zero, negative or non-integer counts. */
export function priorAllowsLine(n: number | undefined): string | null {
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return null
  return n === 1 ? 'You have allowed this once before' : `You have allowed this ${n} times`
}

export interface MergeFact {
  key: 'tests' | 'review'
  /** Visible label ("Tests"). */
  label: string
  /** Visible words, so the state never rests on colour. */
  text: string
  tone: 'ok' | 'bad' | 'unknown'
  detail?: string
}

/** Tests and review facts. Absent checks give none; 'unknown' says "not known" and is never shown as passed. */
export function mergeFacts(checks: MergeReview['checks']): MergeFact[] {
  if (!checks) return []
  const out: MergeFact[] = []
  if (checks.tests === 'passed') out.push({ key: 'tests', label: 'Tests', text: 'passed', tone: 'ok' })
  else if (checks.tests === 'failed') {
    const detail = typeof checks.testDetail === 'string' && checks.testDetail.trim() ? checks.testDetail.trim() : undefined
    out.push({ key: 'tests', label: 'Tests', text: 'failed', tone: 'bad', detail })
  } else out.push({ key: 'tests', label: 'Tests', text: 'not known', tone: 'unknown' })
  if (checks.review === 'reported') out.push({ key: 'review', label: 'Review', text: 'reported', tone: 'ok' })
  else if (checks.review === 'none') out.push({ key: 'review', label: 'Review', text: 'none reported', tone: 'unknown' })
  else out.push({ key: 'review', label: 'Review', text: 'not known', tone: 'unknown' })
  return out
}

const PLURAL: Record<DecisionKindName, [string, string]> = {
  permission: ['permission', 'permissions'],
  rules: ['rule request', 'rule requests'],
  question: ['question', 'questions'],
  proposal: ['proposal', 'proposals'],
  install: ['new tool', 'new tools'],
  merge: ['merge review', 'merge reviews']
}
const ORDER: DecisionKindName[] = ['permission', 'question', 'rules', 'proposal', 'install', 'merge']

/** "2 permissions · 1 question". Empty string for no kinds. */
export function breakdownLine(kinds: DecisionKindName[]): string {
  const counts = new Map<DecisionKindName, number>()
  for (const k of kinds) counts.set(k, (counts.get(k) ?? 0) + 1)
  return ORDER.filter((k) => counts.has(k))
    .map((k) => `${counts.get(k)} ${PLURAL[k][(counts.get(k) ?? 0) === 1 ? 0 : 1]}`)
    .join(' · ')
}

// One shared minute clock: every card reads the same snapshot, so a tick re-renders only the cards that show a time,
// once a minute, never per second.
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
const minuteNow = (): number => Math.floor(Date.now() / 60_000) * 60_000
function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  if (!timer) timer = setInterval(() => listeners.forEach((l) => l()), 15_000)
  return () => {
    listeners.delete(cb)
    if (listeners.size === 0 && timer) {
      clearInterval(timer)
      timer = undefined
    }
  }
}
/** Now, rounded down to the minute; the snapshot changes at most once a minute. */
export function useMinuteNow(): number {
  return useSyncExternalStore(subscribe, minuteNow, minuteNow)
}

/** The saved-rule receipt after "Always allow" (the one real undo): the rules that answer added, and where. */
export interface AlwaysAllowReceipt {
  runId: string
  projectId: string
  rules: string[]
  /** Set (with no rules) when the answer saved a folder from a folder offer: one visible line, plain text. */
  folder?: string
  /** The permission request the folder receipt belongs to. */
  requestId?: string
  /**
   * What main reported (`permission.resolved.savedToProject`): true saved, false not saved (narrowed or once), undefined
   * not reported yet. The receipt never says "saved" unless this is true.
   */
  saved?: boolean
}
const folderOutcomes = new Map<string, boolean>()
/** Main's word on one resolved permission request; updates a waiting folder receipt and is kept for one that comes later. */
export function noteFolderOutcome(requestId: string, saved: boolean): void {
  folderOutcomes.set(requestId, saved)
  if (folderOutcomes.size > 50) folderOutcomes.delete(folderOutcomes.keys().next().value as string)
  if (receipt?.folder && receipt.requestId === requestId && receipt.saved !== saved) setAlwaysAllowReceipt({ ...receipt, saved })
}
/** What main reported for a request, or undefined when nothing came yet. */
export function folderOutcomeOf(requestId: string): boolean | undefined {
  return folderOutcomes.get(requestId)
}
/** The receipt's sentence for a folder answer; plain text, saved wording only when main said it saved. */
export function folderReceiptText(saved: boolean | undefined): { lead: string; tail: string } {
  if (saved === true) return { lead: 'Folder allowed for the project: ', tail: '. Remove it under Allowed folders.' }
  if (saved === false) return { lead: 'Answer applied, but the folder was not saved for the project: ', tail: '. Allowed folders shows what is saved.' }
  return { lead: 'Answer sent for ', tail: '. Allowed folders shows whether it was saved.' }
}
let receipt: AlwaysAllowReceipt | null = null
const receiptListeners = new Set<() => void>()
export function setAlwaysAllowReceipt(r: AlwaysAllowReceipt | null): void {
  receipt = r
  receiptListeners.forEach((l) => l())
}
/** Called with every receipt change (the Inbox's answered journal attaches the saved rules to its entry). */
export function subscribeAlwaysAllowReceipt(cb: (r: AlwaysAllowReceipt | null) => void): () => void {
  const l = (): void => cb(receipt)
  receiptListeners.add(l)
  return () => receiptListeners.delete(l)
}
export function useAlwaysAllowReceipt(): AlwaysAllowReceipt | null {
  return useSyncExternalStore(
    (cb) => {
      receiptListeners.add(cb)
      return () => receiptListeners.delete(cb)
    },
    () => receipt,
    () => null
  )
}
/** Rules present after but not before; pure. */
export function addedRules(before: string[], after: string[]): string[] {
  const had = new Set(before)
  return after.filter((r) => !had.has(r))
}
