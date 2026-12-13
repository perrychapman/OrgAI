import { useCallback, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { projectKindOf } from '@shared/defaults'
import { useAppStore, waitingRuns } from '../../store/useAppStore'
import { useAllSummaries, useLiveRuns } from '../dashboard/useDashboardData'
import { useTeamAttentionItems } from '../../lib/menuActions'
import { decisionLocationLabel } from '../../lib/chatPermissions'
import { displayRunName } from '../../lib/orgChange'
import { resolveRunRole } from '../../lib/runRoster'
import {
  INBOX_READ_CAP,
  openTeamCount,
  buildFinished,
  buildWaiting,
  previewText,
  readReadIds,
  readSeenAt,
  waitingDetail,
  writeReadIds,
  writeSeenAt,
  type InboxFinishedIn,
  type InboxItem,
  type PreviewRunIn
} from '../../lib/inbox'
import { startAnsweredJournal, useAnsweredEntries, type AnsweredEntry } from '../../lib/inboxAnswered'

// The answered journal listens from the moment the Inbox module loads (App imports it at start), so answers given in the
// run view or Chat are listed here too.
startAnsweredJournal()

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** The agent behind a waiting card, for its role colour. */
function agentOf(run: PreviewRunIn & { mergeReviews?: readonly { id: string; agentId?: string }[] }, kind: string, key: string | undefined): string | undefined {
  if (!key) return undefined
  const lists: Record<string, readonly { id: string; agentId?: string }[] | undefined> = {
    permission: run.permissions as readonly { id: string; agentId?: string }[] | undefined,
    question: run.questions as readonly { id: string; agentId?: string }[] | undefined,
    rules: run.ruleRequests as readonly { id: string; agentId?: string }[] | undefined,
    merge: run.mergeReviews,
    proposal: run.proposals as readonly { id: string; agentId?: string }[] | undefined,
    install: run.mcpInstalls as readonly { id: string; agentId?: string }[] | undefined
  }
  return lists[kind]?.find((x) => x.id === key)?.agentId
}

/**
 * Everything the Inbox lists. The waiting items come from the same sources the sidebar badge counts (`waitingRuns`
 * through `waitingItems`, plus the team-files items), so the number is the same everywhere. Finished items are runs that
 * ended after the user's last "mark all read" (renderer-only, localStorage) and that the user has not opened or cleared.
 * Answered items are this app session's `*.resolved` events (`lib/inboxAnswered.ts`).
 */
export function useInboxData(now: number): {
  waiting: InboxItem[]
  finished: InboxItem[]
  answered: InboxItem[]
  answeredEntries: AnsweredEntry[]
  /** One preview line per item id (plain text, untrusted). */
  previews: Map<string, string>
  /** The asking agent's role colour per waiting item id, when known. */
  hues: Map<string, string>
  /** Distinct projects with a run that is working right now. */
  workingTeams: number
  markRead: (runId: string) => void
  markAllRead: () => void
} {
  const runs = useAppStore(useShallow(waitingRuns))
  const teamItems = useTeamAttentionItems()
  const projects = useAppStore((s) => s.projects)
  const summaries = useAllSummaries()
  const live = useLiveRuns()
  const answeredEntries = useAnsweredEntries()
  const [seen, setSeen] = useState<{ seenAt: number; read: string[] }>(() => {
    const store = storage()
    let seenAt = readSeenAt(store)
    // First visit: nothing earlier counts as news.
    if (seenAt === null) {
      seenAt = Date.now()
      writeSeenAt(store, seenAt)
    }
    return { seenAt, read: readReadIds(store) }
  })

  const waiting = useMemo(
    () =>
      buildWaiting({
        runs,
        teamItems,
        projectName: (r) => decisionLocationLabel(r.summary as Parameters<typeof decisionLocationLabel>[0], projects),
        projectKind: (id) => projectKindOf(projects.find((p) => p.id === id))
      }),
    [runs, teamItems, projects]
  )

  const read = useMemo(() => new Set(seen.read), [seen.read])
  const finished = useMemo(
    () =>
      buildFinished<InboxFinishedIn & (typeof summaries)[number]>({
        summaries,
        seenAt: seen.seenAt,
        read,
        now,
        projectName: (s) => decisionLocationLabel(s, projects),
        runName: (s) => displayRunName(s)
      }),
    [summaries, seen.seenAt, read, now, projects]
  )
  // An answered decision whose card is back (a stale event, a re-raised card) is listed only as waiting.
  const answered = useMemo(() => {
    const open = new Set(waiting.map((w) => w.id.slice(2)))
    return answeredEntries.map((e) => e.item).filter((it) => !open.has(it.id.slice(2)))
  }, [answeredEntries, waiting])

  const { previews, hues } = useMemo(() => {
    const byRun = new Map(runs.map((r) => [r.summary.id, r]))
    const p = new Map<string, string>()
    const h = new Map<string, string>()
    for (const it of waiting) {
      const run = it.runId ? byRun.get(it.runId) : undefined
      p.set(it.id, previewText(it, waitingDetail(run as PreviewRunIn | undefined, it.kind, it.key)))
      if (run) {
        const agentId = agentOf(run as PreviewRunIn, it.kind, it.key)
        const roleId = agentId ? run.agents[agentId]?.roleId : undefined
        const color = roleId ? resolveRunRole(run.roster, projects.find((x) => x.id === it.projectId)?.roles, roleId, undefined)?.color : undefined
        if (color) h.set(it.id, color)
      }
    }
    for (const it of finished) p.set(it.id, previewText(it))
    for (const it of answered) p.set(it.id, previewText(it))
    return { previews: p, hues: h }
  }, [runs, waiting, finished, answered, projects])

  const workingTeams = useMemo(() => openTeamCount(live.map((r) => r.summary)), [live])

  const markRead = useCallback((runId: string) => {
    setSeen((cur) => {
      if (cur.read.includes(runId)) return cur
      const read = [...cur.read, runId].slice(-INBOX_READ_CAP)
      writeReadIds(storage(), read)
      return { ...cur, read }
    })
  }, [])
  const markAllRead = useCallback(() => {
    const at = Date.now()
    writeSeenAt(storage(), at)
    writeReadIds(storage(), [])
    setSeen({ seenAt: at, read: [] })
  }, [])

  return { waiting, finished, answered, answeredEntries, previews, hues, workingTeams, markRead, markAllRead }
}
