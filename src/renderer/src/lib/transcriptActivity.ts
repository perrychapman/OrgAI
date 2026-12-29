import type { AgentInstance, TranscriptEntry } from '@shared/types'
import { agentLabel } from './agentTree'
import { isSpecialistMarker, type FeedItem } from './transcriptRows'

const keyOf = (run: string, agent: string, tool: string) => JSON.stringify([run, agent, tool])

// A tool call id belongs to the agent and session that issued it. Only join
// unambiguous pairs from the displayed window. Older or missing halves stay visible.
export function transcriptCalls(items: readonly FeedItem[]) {
  const calls = new Map<string, TranscriptEntry | null>()
  const results = new Map<string, TranscriptEntry | null>()
  for (const item of items) {
    if (item.kind !== 'entry') continue
    const { entry, runId } = item
    const b = entry.block
    if (b.kind !== 'tool_use' && b.kind !== 'tool_result') continue
    const id = b.kind === 'tool_use' ? b.id : b.toolUseId
    if (!id) continue
    const key = keyOf(runId, entry.agentId, id)
    const index = b.kind === 'tool_use' ? calls : results
    index.set(key, index.has(key) ? null : entry)
  }

  const resultFor = new Map<TranscriptEntry, TranscriptEntry>()
  const nameFor = new Map<TranscriptEntry, string>()
  for (const [key, call] of calls) {
    const result = results.get(key)
    if (!result || call?.block.kind !== 'tool_use') continue
    resultFor.set(call, result)
    nameFor.set(result, call.block.name)
  }
  return { calls, resultFor, nameFor }
}

type Child = Pick<AgentInstance, 'id' | 'parentId' | 'name' | 'handle' | 'spawnToolUseId'>

// Keep a single handoff at the spawning call when the actual child is known.
// The fallback line still matters for automatic starts and paged-out calls.
export function visibleHandoffs(
  runId: string, agents: Readonly<Record<string, Child>> | undefined,
  pairs: ReturnType<typeof transcriptCalls>, visible: readonly TranscriptEntry[]
) {
  const labels = new Map<TranscriptEntry, string>()
  const represented = new Set<string>()
  const repeated = new Set<TranscriptEntry>()
  if (!agents) return { labels, represented, repeated }
  const children = new Map<string, Child | null>()
  for (const child of Object.values(agents)) {
    if (!child.parentId || !child.spawnToolUseId) continue
    const key = keyOf(runId, child.parentId, child.spawnToolUseId)
    children.set(key, children.has(key) ? null : child)
  }
  const shown = new Set(visible)
  const summaries = new Map<string, string>()
  for (const e of visible) {
    if (e.source === 'harness' && e.block.kind === 'system' && e.id.startsWith('report-summary:')) {
      summaries.set(e.id, e.block.text)
    }
  }
  for (const [key, child] of children) {
    const call = pairs.calls.get(key)
    if (!child || !call || !shown.has(call) || call.source === 'harness') continue
    const b = call.block
    if (b.kind !== 'tool_use' || !['Agent', 'Task', 'spawn_agent', 'spawn_report'].includes(b.name)) continue
    const result = pairs.resultFor.get(call)?.block
    if (result?.kind === 'tool_result' && result.isError) continue
    const recipient = agentLabel(child)
    if (!recipient) continue
    const input = b.input as { description?: unknown; name?: unknown } | null
    const task = typeof input?.description === 'string' ? input.description.replace(/\s+/g, ' ').trim() : ''
    // Claude can supply the public name where Codex supplies a launch
    // marker. Only the matched child supplies the specialist's display name.
    const marker = isSpecialistMarker(task)
    const named = child.name && (marker || task === child.name) && input?.name === child.handle &&
      typeof child.handle === 'string' && /-s[1-9]\d*-\d+$/.test(child.handle)
    const description = named ? child.name : marker ? '' : task
    const brief = description.length > 80 ? description.slice(0, 79) + '…' : description
    labels.set(call, named ? `Started “${brief}”` : `Handed work to ${recipient}${brief && brief !== recipient ? ` · ${brief}` : ''}`)
    represented.add(`handoff:${child.id}`)
    // agentFeed adds the report's own finished line. Omit a second
    // preview only when it already shows the complete result verbatim.
    if (result?.kind === 'tool_result' && !result.parts?.length && result.content.length <= 400) {
      const text = result.content.replace(/\s+/g, ' ').trim()
      if (text && summaries.get('report-summary:' + child.id) === `${child.name} · Finished · ${text}`) repeated.add(call)
    }
  }
  return { labels, represented, repeated }
}

/** A mock or historical adapter can emit this standalone scheduling hint.
 * Never reinterpret arbitrary user or agent text as a harness notice. */
export function waitingHint(e: TranscriptEntry) {
  return e.source === 'harness' && e.block.kind === 'system' && !e.block.detail &&
    e.block.text === 'You are waiting on one report. Take a ready step yourself, or hand out the rest; waiting is slower than doing this alone.'
}

/** The specialist transcript stores a fixed receipt, never the private assignment. */
export function isRoutineReceipt(name: string, content: string) {
  return (/^(?:mcp__orgai__|orgai[./_])?specialist$/.test(name) && content === 'Specialist request recorded. See Plan for details.') ||
    (/^(?:mcp__orgai__|orgai[./_])?project_map$/.test(name) && content === 'Project map consulted.')
}
