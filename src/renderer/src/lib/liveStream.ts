/**
 * Pure rules for the run view's one stream (docs/design/app-design-system/pages/Live.md 3.8, N7, N9, N11). No DOM.
 */
import type { ActivityKind } from '../components/ui/ActivityIcon'
import type { ToolKind } from './transcriptRows'

/**
 * Whether the decisions (at the end of the conversation) are on screen: the conversation must be the shown tab, and on
 * the chart the panel must be open. When this is false the run view draws the one-line "Needs you" under the canvas.
 * `tab` is the stored side tab (undefined = the first tab, Conversation).
 */
export function decisionsShown(input: { layout: 'canvas' | 'conversation'; dockState: 'open' | 'hidden' | 'rail' | undefined; tab: string | undefined }): boolean {
  const onConversation = input.tab === undefined || input.tab === 'transcript'
  if (input.layout === 'conversation') return onConversation
  return input.dockState === 'open' && onConversation
}

/**
 * The kit's activity icon for a tool kind (SPEC 6a; OPEN-QUESTIONS 43: the nearest kind for the kinds SPEC does not
 * list). One table for the stream rows and the agent cards.
 */
export const KIND_ICON: Readonly<Record<ToolKind | 'skill' | 'thinking', ActivityKind>> = {
  ask: 'decision',
  plan: 'step',
  propose: 'decision',
  permission: 'decision',
  edit: 'edit',
  read: 'read',
  run: 'run',
  search: 'search',
  agent: 'handoff',
  message: 'handoff',
  knowledge: 'read',
  skill: 'skill',
  thinking: 'watching',
  other: 'run'
}

export function kindIcon(kind: string | undefined): ActivityKind {
  return (kind && (KIND_ICON as Record<string, ActivityKind>)[kind]) || 'run'
}

/**
 * Whether the stream shows the agent's mark and name on an item: on its first item, and whenever the agent changes
 * from the item before (a run of one agent's items reads as one block).
 */
export function showsWho(prevAgentId: string | null | undefined, agentId: string): boolean {
  return prevAgentId !== agentId
}

/** A press that began within this long after the decision under the pointer changed is not taken as meant for it. */
export const DECISION_SETTLE_MS = 350

/**
 * Whether a pointer click on a decision card may answer: the shown card and the list around it must not have changed
 * between the press and the click, nor in the DECISION_SETTLE_MS before the press (the pointer was aiming at what was
 * there before). A keyboard click is the caller's to allow (focus already sits on the button meant).
 */
export function pressAllowed(pressedAt: number, changedAt: number, clickAt: number): boolean {
  if (changedAt > pressedAt || changedAt > clickAt) return false
  return pressedAt - changedAt >= DECISION_SETTLE_MS
}

/** A hand-off line: "<Lead> handed work to <Agent>". */
export function handoffText(lead: string, agent: string): string {
  return `${lead} handed work to ${agent}`
}

/** A step mark: "Step 2 of 4 · <title>". */
export function stepMarkText(n: number, total: number, title: string): string {
  return `Step ${n} of ${total} · ${title}`
}

/** One mark to put in the stream at a time: a plan step that started or an agent that was handed work. */
export interface StreamMark {
  key: string
  at: number
  kind: 'step' | 'handoff'
  text: string
  agentId?: string
}

/**
 * Marks from the run's own facts (never invented): each plan step's main-owned `startedAt` (F5 A11) and each non-root
 * agent's `startedAt` under its parent. Sorted by time; ties keep steps before hand-offs.
 */
export function streamMarks(input: {
  steps?: readonly { id: string; title: string; startedAt?: number }[]
  agents: readonly { id: string; parentId: string | null; startedAt?: number; label: string }[]
  labelOf: (id: string) => string | undefined
}): StreamMark[] {
  const out: StreamMark[] = []
  const steps = input.steps ?? []
  steps.forEach((s, i) => {
    if (typeof s.startedAt === 'number') out.push({ key: `step:${s.id}`, at: s.startedAt, kind: 'step', text: stepMarkText(i + 1, steps.length, s.title) })
  })
  for (const a of input.agents) {
    if (!a.parentId || typeof a.startedAt !== 'number') continue
    out.push({ key: `handoff:${a.id}`, at: a.startedAt, kind: 'handoff', text: handoffText(input.labelOf(a.parentId) ?? 'The lead', a.label), agentId: a.parentId })
  }
  return out.sort((x, y) => x.at - y.at || (x.kind === y.kind ? 0 : x.kind === 'step' ? -1 : 1))
}

/**
 * Where each mark goes among timed items: the index of the first item at or after the mark's time (items.length when
 * none is). Items must be in time order; a mark never moves an item.
 */
export function placeMarks(itemTimes: readonly number[], marks: readonly StreamMark[]): Map<number, StreamMark[]> {
  const out = new Map<number, StreamMark[]>()
  let i = 0
  for (const m of marks) {
    while (i < itemTimes.length && itemTimes[i] < m.at) i++
    const list = out.get(i) ?? []
    list.push(m)
    out.set(i, list)
  }
  return out
}
