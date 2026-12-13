/**
 * The one-screen Chat and the two helpers (docs/design/app-design-system/pages/Chat.md, Helpers.md): the copy of each
 * screen, the recent-sessions list, the status word of a session and the chip / seed fill rule. Pure: no IPC, no store.
 * Untrusted text (run titles, prompts) is passed through as data and rendered as plain text by the caller.
 */
import type { RunSummary, VirtualProjectId } from '@shared/types'
import { chainGroups, needsYou } from './runChains'
import { runCostInput, sumCosts, type CostInput } from './cost'
import { displayRunName } from './orgChange'
import type { StatusState } from '../components/ui/Status'

/** The longest instruction a helper takes at the start (the old start page's limit, kept). */
export const HELPER_INSTRUCTION_MAX_CHARS = 2000

/** How many sessions the home screen lists before "All chats" / "All sessions" (Chat.md open question 4: the newest 5). */
export const RECENT_LIMIT = 5

export interface AssistantScreenCopy {
  greeting: string
  sentence: string
  placeholder: string
  /** The suggestion chips above the box (`id` is the e2e handle): a click fills the box, never sends. */
  chips: readonly { id: string; text: string }[]
  recentTitle: string
  allLink: string
  backLabel: string
  newLabel: string
  /** The composer's mode label on the new-session screen. */
  modeLabel: string
}

/**
 * Board copy (Chat.md and Helpers.md section 6). Chat's greeting sentence ("One assistant. No folder, no team.") is dropped
 * (OPEN-QUESTIONS.md 24): the folder and team options stay, so it would not be true.
 */
export const ASSISTANT_SCREEN_COPY: Record<VirtualProjectId, AssistantScreenCopy> = {
  quick: {
    greeting: 'What can I help with?',
    sentence: 'Ask a question or hand over a task.',
    placeholder: 'Ask anything, or describe a task',
    chips: [
      { id: 'plan-week', text: 'Plan my week' },
      { id: 'summarise', text: 'Summarise a document' },
      // A question about OrgAI itself: Chat answers from the app's own reference (docs/design/self-help.md).
      { id: 'schedules', text: 'How do schedules work?' }
    ],
    recentTitle: 'Recent chats',
    allLink: 'All chats',
    backLabel: 'Chats',
    newLabel: 'New chat',
    modeLabel: 'New chat'
  },
  harness: {
    greeting: 'Which tool or service do you want to set up?',
    sentence: 'Connects tools and services your teams can use.',
    placeholder: 'Name a tool or service, or say what you need it for',
    chips: [
      { id: 'github', text: 'GitHub' },
      { id: 'slack', text: 'Slack' },
      { id: 'database', text: 'A database' }
    ],
    recentTitle: 'Recent sessions',
    allLink: 'All sessions',
    backLabel: 'Sessions',
    newLabel: 'New session',
    modeLabel: 'New session'
  },
  skills: {
    greeting: 'What should your agents know how to do?',
    sentence: 'Writes and improves skills your agents can use.',
    placeholder: 'Describe a skill, or name one to improve',
    chips: [
      { id: 'release-notes', text: 'Write release notes' },
      { id: 'review-pr', text: 'Review a pull request' },
      { id: 'improve-skill', text: 'Improve an existing skill' }
    ],
    recentTitle: 'Recent sessions',
    allLink: 'All sessions',
    backLabel: 'Sessions',
    newLabel: 'New session',
    modeLabel: 'New session'
  }
}

/**
 * What a chip, a seed or an Improve button does to the draft: replace it when it is empty or holds only an earlier fill
 * (another chip, the seed), otherwise keep the user's text and add the value on a new line. Never sends.
 */
export function fillDraft(current: string, value: string, earlierFills: readonly string[]): string {
  const now = current.trim()
  if (!now || earlierFills.some((f) => f.trim() === now)) return value
  return `${current.trimEnd()}\n${value}`
}

/** "Improve the Release notes skill": the Skills helper's Improve button fills this (Helpers.md). */
export function improveSkillText(name: string): string {
  return `Improve the ${name} skill`
}

/** The status of a session as one of the shared states and its word: Working, Needs you, Finished, Stopped, Failed, Paused. */
export function sessionStatus(summary: Pick<RunSummary, 'status'>, waiting: boolean): { state: StatusState; word: string } {
  if (waiting) return { state: 'needs', word: 'Needs you' }
  switch (summary.status) {
    case 'starting':
    case 'running':
      return { state: 'working', word: 'Working' }
    case 'idle':
      return { state: 'idle', word: 'Your turn' }
    case 'paused':
      return { state: 'paused', word: 'Paused' }
    case 'stopping':
      return { state: 'working', word: 'Stopping' }
    case 'finished':
      return { state: 'done', word: 'Finished' }
    case 'error':
      return { state: 'failed', word: 'Failed' }
    default:
      return { state: 'stopped', word: 'Stopped' }
  }
}

const DAY_MS = 24 * 60 * 60 * 1000
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Today", "Yesterday", a weekday within the last week, else "2 Dec" (local time). */
export function dayWord(at: number, now: number = Date.now()): string {
  const d = new Date(at)
  const today = new Date(now)
  const startOf = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((startOf(today) - startOf(d)) / DAY_MS)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return WEEKDAYS[d.getDay()]
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}

export interface RecentSession {
  /** The chain key (stable while the conversation continues). */
  key: string
  /** The newest member: the run a click opens. */
  runId: string
  /** The chain's first member's title or prompt: untrusted, plain text only. */
  title: string
  /** "Today · waiting on you", "Mon · stopped": no message count (NEW-FUNCTIONALITY B16). */
  meta: string
  state: StatusState
  word: string
  /** The whole chain's cost; unknown stays unknown, never $0. */
  cost: CostInput
  /** Newest activity, for ordering. */
  at: number
}

/** A run state as far as the list reads it: its summary and its open cards (structurally the store's RunState). */
export type RecentRun = Parameters<typeof needsYou>[0] & { summary: RunSummary }

/**
 * The recent sessions of one assistant: one row per session chain (a continued chat is one row), newest first, at most
 * `limit`. `summaries` is the history merged with the live summaries; `runs` the renderer's run states (for the open cards
 * that make a session "Needs you").
 */
export function recentSessions(
  summaries: readonly RunSummary[],
  runs: Readonly<Record<string, RecentRun | undefined>>,
  projectId: string,
  opts: { now?: number; limit?: number } = {}
): { rows: RecentSession[]; total: number } {
  const now = opts.now ?? Date.now()
  const own = summaries.filter((s) => s.projectId === projectId)
  const groups = chainGroups(own)
  const rows = groups.map((g): RecentSession => {
    const newest = runs[g.newest.id]?.summary ?? g.newest
    const state = runs[g.newest.id]
    const waiting = !!state && needsYou(state)
    const status = sessionStatus(newest, waiting)
    const at = newest.endedAt ?? newest.startedAt
    const tail = waiting ? 'waiting on you' : status.word.toLowerCase()
    return {
      key: g.key,
      runId: newest.id,
      title: displayRunName(g.first) || 'Untitled',
      meta: `${dayWord(at, now)} · ${tail}`,
      state: status.state,
      word: status.word,
      cost: sumCosts(g.members.map((m) => runCostInput(runs[m.id]?.summary ?? m))),
      at
    }
  })
  rows.sort((a, b) => b.at - a.at)
  return { rows: rows.slice(0, opts.limit ?? RECENT_LIMIT), total: rows.length }
}
