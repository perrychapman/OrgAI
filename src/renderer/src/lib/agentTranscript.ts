import type { AgentInstance, TranscriptEntry } from '@shared/types'
import { mergeChainFeed, type FeedItem, type FeedMember } from './transcriptRows'

type Member = Omit<FeedMember, 'entries'> & {
  agents: Record<string, AgentInstance>
  transcript: readonly TranscriptEntry[]
}

/** The root continues across sessions. Report ids are only meaningful within their own session. */
export function agentFeed(members: readonly Member[], id: string, session?: string): FeedItem[] {
  return mergeChainFeed(members.filter(m => !session || m.summary.id === session).map(m => {
    const entries = m.transcript.filter(e => e.agentId === id)
    for (const a of Object.values(m.agents)) {
      if (a.parentId !== id) continue
      const finished = a.endedAt !== undefined || a.state === 'done' || a.state === 'error'
      const detail = finished ? (a.result || a.lastText || '').slice(0, 400).replace(/\s+/g, ' ').trim() : ''
      const status = a.state === 'error' ? 'Failed' : finished ? 'Finished' : a.state === 'waiting' ? 'Waiting' : 'Working'
      const text = [a.name, status, detail].filter(Boolean).join(' · ')
      entries.push({ id: 'report-summary:' + a.id, agentId: id, at: a.endedAt ?? a.startedAt,
        source: 'harness', block: { kind: 'system', text } })
    }
    return { summary: m.summary, entries: entries.sort((a, b) => a.at - b.at) }
  }), Infinity)
}

export const WINDOW_SIZE = 100
export const PAGE_SIZE = 40

export function itemId(i: FeedItem): string {
  return i.kind === 'entry' ? 'e:' + i.entry.id : i.kind === 'divider' ? 'd:' + i.divider.runId : 'omitted'
}

export function windowStart(items: FeedItem[], anchor: string | null): number {
  const latest = Math.max(0, items.length - WINDOW_SIZE)
  if (anchor === null) return latest
  const at = items.findIndex(i => itemId(i) === anchor)
  return at < 0 ? 0 : Math.min(at, latest)
}
