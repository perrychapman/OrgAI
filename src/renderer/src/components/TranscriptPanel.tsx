import type { ReactElement, ReactNode } from 'react'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowDown, BookOpen, CheckCircle2, ChevronRight, Database, ExternalLink, Files, Info, MessageSquare, Pause, XCircle } from 'lucide-react'
import type { AgentInstance, TranscriptEntry, TranscriptMedia, TranscriptContentPart } from '@shared/types'
import { isRunWindow } from '../lib/runKnowledge'
import { useAppStore, useRunIndexes, type LogLine } from '../store/useAppStore'
import { runTag } from '../lib/runLabels'
import { parsePeerNote, type PeerNote } from '../lib/peerNotes'
import { initials } from '../lib/layout'
import { Markdown } from './Markdown'
import { LocalMedia } from './LocalMedia'
import { localMediaPath } from '../lib/transcriptMedia'
import { TranscriptImages } from './ImageAttachments'
import { PLAYBACK_TYPES, type PlaybackAttachment } from '@shared/types'
import { itemId, windowStart, PAGE_SIZE, WINDOW_SIZE } from '../lib/agentTranscript'
import { usableTranscriptImage } from '../lib/transcriptMedia'
import { Button, buttonClass } from './ui/Button'
import { Icon } from './ui/Icon'
import { ActivityIcon } from './ui/ActivityIcon'
import { bareToolName, humanizeToolResult, humanizeToolUse, omittedLabel, type FeedItem } from '../lib/transcriptRows'
import { arriveClass } from '../lib/transcriptFollow'
import { useTranscriptFollow } from '../lib/useTranscriptFollow'
import { useArrival } from '../lib/useArrival'
import { useReducedMotion } from '../lib/canvas'
import { kindIcon, showsWho } from '../lib/liveStream'
import { isRoutineReceipt, transcriptCalls, visibleHandoffs, waitingHint } from '../lib/transcriptActivity'
import { collapseSelfHelp, type SelfHelpRow } from '../lib/selfHelpRows'
import { collapseKnowledgeWrites, readRowText, recallOutputText, type KnowledgeRow } from '../lib/knowledgeRun'
import { openOutputInPane } from './outputs/pane/openOutputPane'
import { FileCard } from './outputs/pane/FileCard'
import { collapseOutputCalls, matchOutputId, producedSentence, registeredSentence, type OutputWriteRow } from '../lib/outputsRun'
import { ReadAloud } from './voice/ReadAloud'
import { useVoiceState } from './voice/voiceSession'
import { VoiceSetup } from './voice/VoiceSetup'

interface Props {
  /** The run this stream shows (its newest session). */
  runId: string
  /** The run's lead agent, or the one agent (the one-agent view); its streamed text shows at the end. */
  agent: AgentInstance | undefined
  /** This run's entries, when there is no merged feed (the one-agent view). */
  entries: TranscriptEntry[]
  /** The chain's merged feed: every session's entries (every agent's, Live.md N9) with dividers. Replaces `entries`. */
  feed?: FeedItem[]
  firstSession?: string
  logs?: readonly LogLine[]
  /** Kept for callers; the stream is the only form. */
  variant?: 'conversation'
  /** The chain's first member: its index names the scroll area. Defaults to `runId`. */
  tagRunId?: string
  /** Shown above the feed (the chain's "Load earlier sessions" row); only with `feed`. */
  lead?: ReactNode
  /** Thinking entries show (the "Show thinking" toggle at the top of the Conversation tab). */
  showThinking?: boolean
  /** Drawn at the end of the conversation, under the stream and outside its scroller and live log (the run view's decisions). */
  tail?: ReactNode
  /** Changes when the tail changes (a decision arrived): the stream follows its end to show it. */
  tailKey?: string
  /** Who an entry belongs to (its agent's name, mark and role colour); without it every item is the lead agent's. */
  whoOf?: (runId: string, agentId: string) => StreamWho | undefined
  /** Quiet lines placed by time among the newest session's items: plan steps, hand-offs, answered decisions. */
  lines?: readonly StreamLine[]
}

/**
 * A cross-run note. Peer text is untrusted: it is shown as plain text (never Markdown) and the row is styled so it
 * cannot be mistaken for something the user typed.
 */
function PeerNoteRow({ note, at, arrive }: { note: PeerNote; at: number; arrive?: boolean }): ReactElement {
  const index = useRunIndexes().get(note.runId)
  const incoming = note.direction === 'in'
  return (
    <div className={`entry peer ${incoming ? 'peer-in' : 'peer-out'}${arriveClass(arrive)}`}>
      <div className="tag">
        <span>
          {incoming ? 'Note from run' : 'To run'} <span className="run-index">{runTag(index)}</span> ({note.peer})
        </span>
        <span>{incoming ? new Date(at).toLocaleTimeString() : `Delivered ${new Date(at).toLocaleTimeString()}`}</span>
      </div>
      <div className="peer-body">{note.body}</div>
    </div>
  )
}

/**
 * One tool call (Live.md 3.8, N10, N11): the kind's icon, what it did, then "Running" while the agent is in it or
 * "Failed" when the result says so. Selecting the row opens its input and output (a native disclosure). Commands, paths
 * and output are plain text. Memoised: its props come from stored entries, so a streamed event renders the new row only.
 */
const ToolRow = memo(function ToolRow({
  name,
  input,
  label,
  result,
  handoff,
  repeated,
  running,
  arrive,
  head
}: {
  name: string
  input: unknown
  /** A sentence that needed the result (lib/knowledgeRun.ts labels). */
  label?: string
  result?: { content: string; isError: boolean }
  handoff?: string
  repeated: boolean
  running: boolean
  arrive?: boolean
  head?: ReactNode
}): ReactElement {
  const row = humanizeToolUse(name, input)
  const out = result ? humanizeToolResult(name, result.content, result.isError) : null
  const failed = !!result && (result.isError || !!out?.failed)
  const hasDetail = (row.details && row.details !== '{}') || !!result
  const state = running ? 'running' : failed ? 'failed' : result ? 'done' : 'called'
  const headline = out?.headline ? out.label : handoff ?? label ?? row.label
  const secondary = result && !repeated && !out?.headline && !failed && !isRoutineReceipt(name, result.content) ? out?.label : undefined
  const line = (
    <>
      <ActivityIcon kind={kindIcon(row.kind)} failed={failed} />
      <span className={`tool-label stream-tool-label${handoff ? ' is-handoff' : ''}`}>{headline}</span>
      {secondary && <span className="tool-label stream-tool-result">{secondary}</span>}
      {running && <span className="stream-tool-state is-running">Running</span>}
      {failed && <span className="stream-tool-state is-failed">{out?.headline && out.failed ? 'Declined' : 'Failed'}</span>}
      {hasDetail && <span className="stream-tool-cue"><Icon icon={ChevronRight} size="xs" /></span>}
    </>
  )
  return (
    <div className={`entry tool stream-item is-tool${arriveClass(arrive)}`} data-state={state}>
      {head}
      {hasDetail ? (
        <details className="entry-detail stream-tool">
          <summary className="stream-tool-line">{line}</summary>
          <div className="stream-tool-body">
            {row.details && row.details !== '{}' && <pre>{row.details}</pre>}
            {result && <pre className={failed ? 'is-failed' : undefined}>{out?.full ?? result.content}</pre>}
          </div>
        </details>
      ) : (
        <div className="stream-tool-line">{line}</div>
      )}
    </div>
  )
})

function playable(clip: PlaybackAttachment): boolean {
  return !!clip && PLAYBACK_TYPES.includes(clip.mediaType) && typeof clip.data === 'string' &&
    clip.data.length > 0 && clip.data.length <= 13981016 && clip.data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(clip.data)
}

const MediaView = memo(function MediaView({ media }: { media: TranscriptMedia }): ReactElement {
  const [failed, setFailed] = useState(false)
  if (media.kind === 'playback') {
    const clip = media.clip
    const available = !failed && playable(clip)
    const Player = clip?.mediaType?.startsWith('video/') ? 'video' : 'audio'
    return <div data-testid="transcript-media">
      <span role="status">{available ? clip.name : 'Media unavailable'}</span>
      {available &&
        <Player controls preload="none" aria-label={clip.name || 'Returned ' + Player}
          src={'data:' + clip.mediaType + ';base64,' + clip.data} onError={event => {
            if (document.activeElement === event.currentTarget) event.currentTarget.closest<HTMLElement>('.live-stream')?.focus({ preventScroll: true })
            setFailed(true)
          }} />}
    </div>
  }
  return <div data-testid="transcript-media">{media.kind === 'image' && usableTranscriptImage(media.image)
    ? <TranscriptImages images={[media.image]} />
    : <span data-testid="transcript-image-unavailable">{media.kind === 'unsupported' ? `${media.reason || 'Media unavailable'}${media.name ? `: ${media.name}` : ''}${media.mediaType ? ` (${media.mediaType})` : ''}` : 'Image unavailable'}</span>}</div>
})

const ToolResultRow = memo(function ToolResultRow({ toolName, content, parts, isError, arrive }: { toolName?: string; content: string; parts?: TranscriptContentPart[]; isError: boolean; arrive?: boolean }): ReactElement | null {
  const row = humanizeToolResult(toolName, content, isError)
  if (!row && !parts) return null
  const failed = isError || !!row?.failed
  const mediaCount = parts?.filter((part) => part.type === 'media').length ?? 0
  const unavailableCount = parts?.filter((part) => part.type === 'media' && (part.media.kind === 'playback' ? !playable(part.media.clip) : part.media.kind !== 'image' || !usableTranscriptImage(part.media.image))).length ?? 0
  return (
    <div className={`entry tool_result${failed ? ' error' : ''}${arriveClass(arrive)}`}>
      <Icon icon={failed ? XCircle : CheckCircle2} size="sm" />
      <div className="tool-main">
        <div className="tool-label">{parts ? (failed ? 'Tool failed' : 'Tool completed') : row?.label}</div>
        {parts ? (
          <details className="entry-detail">
            <summary>Show output{mediaCount > 0 ? ` (${mediaCount} ${mediaCount === 1 ? 'media item' : 'media items'}${unavailableCount === mediaCount ? ' unavailable' : unavailableCount ? `, ${unavailableCount} unavailable` : ''})` : ''}</summary>
            <div>{parts.map((part, i) => part.type === 'text' ? <pre key={i}>{part.text}</pre> : <MediaView key={i} media={part.media} />)}</div>
          </details>
        ) : row?.full && (
          <details className="entry-detail">
            <summary>Show output</summary>
            <pre>{row.full}</pre>
          </details>
        )}
      </div>
    </div>
  )
})

/** Pairs each `load_skill` call (no file) with the harness "Loaded skill" row it caused. */
export function collapseSkillLoads(entries: TranscriptEntry[]): { hidden: Set<string>; body: Map<string, string> } {
  const hidden = new Set<string>()
  const body = new Map<string, string>()
  const results = new Map<string, TranscriptEntry>()
  for (const e of entries) if (e.block.kind === 'tool_result') results.set(e.block.toolUseId, e)
  const claimed = new Set<string>()
  entries.forEach((e, idx) => {
    const b = e.block
    if (b.kind !== 'tool_use' || bareToolName(b.name) !== 'load_skill') return
    const input = (b.input ?? {}) as { name?: unknown; file?: unknown }
    if (typeof input.name !== 'string' || (typeof input.file === 'string' && input.file.trim())) return
    const want = input.name.trim().replace(/^orgai:/i, '').toLowerCase()
    const row = entries.slice(idx + 1).find((x) => !claimed.has(x.id) && x.source === 'harness' && x.block.kind === 'system' && x.block.text.toLowerCase() === `loaded skill ${want}`)
    if (!row) return
    claimed.add(row.id)
    hidden.add(e.id)
    const res = results.get(b.id)
    if (res && res.block.kind === 'tool_result') {
      hidden.add(res.id)
      body.set(row.id, res.block.content.trim())
    }
  })
  return { hidden, body }
}

/**
 * The harness row that stands for a knowledge write (section 7): the humanised headline, an "Open" link to the item on
 * the Knowledge tab and the tool's result behind "Show output".
 */
function KnowledgeWriteRow({ row, body, projectId, runId, arrive }: { arrive?: boolean; row: KnowledgeRow; body: string | undefined; projectId: string | undefined; runId: string }): ReactElement {
  const open = (): void => {
    if (!projectId || !row.focus) return
    // A run window cannot reach the project's Knowledge tab: its side tab shows the item instead (spec 3.3).
    if (isRunWindow() && runId) useAppStore.getState().openRunKnowledge(runId, row.focus)
    else useAppStore.getState().openKnowledgeItem({ projectId, ...row.focus })
  }
  return (
    <div className={`entry system harness knowledge-write-row${arriveClass(arrive)}`} data-testid="knowledge-write-row">
      <Icon icon={Database} size="sm" />
      <div className="tool-main">
        <div className="knowledge-row-head">
          <span className="entry-plain">{row.text}</span>
          {row.focus && projectId && (
            <button type="button" className={buttonClass('link', 'sm', 'knowledge-row-open')} data-testid="knowledge-row-open" aria-label={`Open ${row.name || 'this item'} in Knowledge`} onClick={open}>
              Open
            </button>
          )}
        </div>
        {body && (
          <details className="entry-detail">
            <summary>Show output</summary>
            <pre>{body}</pre>
          </details>
        )}
      </div>
    </div>
  )
}

/**
 * The harness row that stands for a produce_output / register_output call (docs/design/outputs.md section 7): the
 * sentence, a "Show" link to the item in the Outputs tab when the index has it, and the tool result behind "Show details".
 */
function OutputWriteRowView({ row, body, runId, tabRunId, arrive }: { arrive?: boolean; row: OutputWriteRow; body: string | undefined; runId: string; tabRunId: string }): ReactElement {
  const outputs = useAppStore((s) => {
    const pid = s.runs[runId]?.summary.projectId
    return pid ? s.outputsByProject[pid] : undefined
  })
  const id = row.state === 'refused' ? undefined : matchOutputId(outputs, runId, row.title, row.relPath)
  const matched = id ? outputs?.find((o) => o.id === id) : undefined
  // Main's result text no longer names the kind, so the matched index entry supplies it for the sentence.
  const text = matched && row.state === 'produced' ? producedSentence(matched.kind, row.title) : matched && row.state === 'registered' ? registeredSentence(matched.kind, row.title) : row.text
  const showing = useAppStore((s) => Object.values(s.outputPaneByChain).some((pane) => pane.open && pane.shownId === id))
  const version = row.state === 'updated' ? Number(/ to version (\d+)$/.exec(row.text)?.[1] ?? matched?.version) : 1
  if (matched) {
    return (
      <div className={`output-file-entry${arriveClass(arrive)}`} data-testid="output-write-row" data-state={row.state}>
        <div className="output-file-byline">{matched.role ?? matched.current?.role ?? 'Team'} · {version > 1 ? `version ${version}` : 'new file'}</div>
        <FileCard output={{ ...matched, title: row.title, version }} showing={showing} testId="output-write-show" onOpen={(keyboard) => openOutputInPane(tabRunId, matched.id, keyboard)} />
        {version === (matched.version ?? 1) && localMediaPath(matched.fileName) &&
          <LocalMedia key={matched.contentDigest ?? version} request={{ projectId: matched.projectId, outputId: matched.id }} alt={matched.title} />}
        {body && <details className="entry-detail"><summary>Show details</summary><pre>{body}</pre></details>}
      </div>
    )
  }
  return (
    <div className={`entry system harness output-write-row${arriveClass(arrive)}`} data-testid="output-write-row" data-state={row.state}>
      <Icon icon={row.state === 'refused' ? AlertTriangle : Files} size="sm" />
      <div className="tool-main">
        <span className="entry-plain">{text}</span>
        {body && row.state !== 'refused' && (
          <details className="entry-detail">
            <summary>Show details</summary>
            <pre>{body}</pre>
          </details>
        )}
      </div>
    </div>
  )
}

/**
 * A knowledge read (spec 3.4): "Recalled N items about <query>" with the tool's answer under "Show output", or the quiet
 * "Added N known items: ..." row. The look of a write row, no Open link.
 */
function KnowledgeReadRow({ text, body, arrive }: { text: string; body: string | undefined; arrive?: boolean }): ReactElement {
  return (
    <div className={`entry system harness knowledge-write-row knowledge-read-row${arriveClass(arrive)}`} data-testid="knowledge-read-row">
      <Icon icon={Database} size="sm" />
      <div className="tool-main">
        <span className="entry-plain">{text}</span>
        {body && (
          <details className="entry-detail">
            <summary>Show output</summary>
            <pre>{recallOutputText(body)}</pre>
          </details>
        )}
      </div>
    </div>
  )
}

/** An app_reference lookup or an open_in_app, as one quiet row; the tool's answer sits under "Show output". */
function SelfHelpRowView({ row, arrive }: { row: SelfHelpRow; arrive?: boolean }): ReactElement {
  return (
    <div className={`entry system harness self-help-row${arriveClass(arrive)}`} data-testid="self-help-row" data-tool={row.tool}>
      <Icon icon={row.tool === 'open_in_app' ? ExternalLink : BookOpen} size="sm" />
      <div className="tool-main">
        <span className="entry-plain">{row.text}</span>
        {row.body && (
          <details className="entry-detail">
            <summary>Show output</summary>
            <pre>{row.body}</pre>
          </details>
        )}
      </div>
    </div>
  )
}

/** Who an item belongs to, as the stream draws it: the name, the two-letter mark and the role colour. */
export interface StreamWho {
  name: string
  mark: string
  color: string
}

/** A quiet line the stream places by time among the newest session's items: a step, a hand-off, an answered decision. */
export interface StreamLine {
  key: string
  at: number
  kind: 'step' | 'handoff' | 'answered' | 'interrupted'
  text: string
}

const LINE_ICON: Record<Exclude<StreamLine['kind'], 'interrupted'>, 'step' | 'handoff' | 'decision'> = { step: 'step', handoff: 'handoff', answered: 'decision' }

/** One agent's mark and name over a run of its items (Live.md 3.8 "Agent message"). */
function WhoHead({ who }: { who: StreamWho }): ReactElement {
  return (
    <div className="stream-who">
      <span className="stream-mark" aria-hidden="true" style={{ ['--role' as string]: who.color }}>
        {who.mark}
      </span>
      <span className="stream-who-name">{who.name}</span>
    </div>
  )
}

export default function TranscriptPanel({ runId, agent, entries: ownEntries, feed, firstSession, tagRunId, lead, showThinking = false, tail, tailKey, whoOf, lines }: Props): ReactElement {
  const voice = useVoiceState()
  const [voiceSetup, setVoiceSetup] = useState(false)
  const projectId = useAppStore((s) => s.runs[runId]?.summary.projectId)
  const partial = useAppStore((s) => (agent ? s.runs[runId]?.partial[agent.id] : undefined))
  const runAgents = useAppStore((s) => s.runs[runId]?.agents)

  // One list for both shapes: the merged feed, or this run's entries as feed items.
  const all = useMemo<FeedItem[]>(() => {
    const base = feed ?? ownEntries.map((entry) => ({ kind: 'entry' as const, runId, entry }))
    return showThinking ? base : base.filter(i => i.kind !== 'entry' || i.entry.block.kind !== 'thinking')
  }, [feed, ownEntries, runId, showThinking])
  const [anchor, setAnchor] = useState<string | null>(null)
  const start = windowStart(all, anchor)
  const newer = start + WINDOW_SIZE < all.length
  const items = useMemo(() => all.slice(start, start + WINDOW_SIZE), [all, start])
  const focusRun = useAppStore((s) => s.chainFocusRun)
  const [pageNotice, setPageNotice] = useState('')
  const pending = useRef<{ keyboard: boolean; rows: { node: Element; top: number }[]; focus: boolean; direction: number } | null>(null)
  const jump = useRef(false)
  const lastTop = useRef(0)
  const entries = useMemo(() => items.flatMap((i) => (i.kind === 'entry' ? [i.entry] : [])), [items])
  const lastEntryId = entries[entries.length - 1]?.id

  // The stream follows its end (docs/design/motion.md 3.11): opens at the end, releases on any user scroll, resumes after
  // a quiet spell. Keyed by the last entry and the decisions at the tail, never by the count: entries prepended by "Load
  // earlier sessions" must not jump to the end. A decision arriving while the user follows is scrolled into view; one
  // already shown is never scrolled away (nothing is added after it).
  const listRef = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  const follow = useTranscriptFollow({
    history: newer,
    find: () => listRef.current,
    attachKey: 'stream',
    resetKey: `${runId}|${agent?.id ?? ''}`,
    contentKey: `${lastEntryId ?? ''}|${partial?.length ?? 0}|${tailKey ?? ''}`,
    reducedMotion: reduced
  })
  // Jump to latest takes space from the list. Keep the active disclosure
  // above it without moving the rest of the page or stealing focus.
  useLayoutEffect(() => {
    const list = listRef.current
    const summary = document.activeElement
    if (!follow.away || !list || !summary?.matches('summary') || !list.contains(summary)) return
    const edge = list.getBoundingClientRect()
    const row = summary.getBoundingClientRect()
    if (row.bottom > edge.bottom - 3) list.scrollTop += row.bottom - edge.bottom + 3
    else if (row.top < edge.top + 3) list.scrollTop -= edge.top - row.top + 3
  }, [follow.away])

  // Keep a surviving visible row stationary even when both ends of the window change.
  const page = (direction: number, keyboard = false): void => {
    const el = listRef.current
    if (!el || !el.clientHeight) return
    const edge = el.getBoundingClientRect().top
    const rows = Array.from(el.querySelectorAll('.entry, .chain-divider, .output-file-entry'))
      .filter(n => n.getBoundingClientRect().bottom > edge && n.getBoundingClientRect().top < edge + el.clientHeight)
      .map(node => ({ node, top: node.getBoundingClientRect().top }))
    pending.current = { keyboard, rows, focus: el.contains(document.activeElement), direction }
    follow.holdHere()
    const next = Math.max(0, start + direction * PAGE_SIZE)
    setAnchor(itemId(all[Math.min(next, Math.max(0, all.length - WINDOW_SIZE))]))
  }
  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    const saved = pending.current
    pending.current = null
    if (saved) {
      const row = saved.rows.find(r => r.node.isConnected)
      if (row) el.scrollTop += row.node.getBoundingClientRect().top - row.top
      else el.scrollTop = saved.direction < 0 ? el.scrollHeight : 0
      setPageNotice(`Showing transcript items ${start + 1} through ${start + items.length} of ${all.length}.`)
      if (saved.keyboard && row?.node instanceof HTMLElement) {
        row.node.tabIndex = -1
        row.node.focus({ preventScroll: true })
      } else if (saved.keyboard || (saved.focus && document.activeElement === document.body)) el.focus({ preventScroll: true })
    }
    if (jump.current) {
      jump.current = false
      el.scrollTop = el.scrollHeight
      follow.jumpToEnd()
    }
    lastTop.current = el.scrollTop
  }, [start, anchor])
  useLayoutEffect(() => {
    if (follow.away && !anchor && items.length) setAnchor(itemId(items[0]))
    if (!follow.away && anchor && !newer) setAnchor(null)
  }, [follow.away, anchor, newer, items])
  // A live report can move its summary past a tool result without changing
  // the last id. Only a newly prepended session should release the follow.
  const ends = useRef({ firstSession, runId })
  useLayoutEffect(() => {
    const before = ends.current
    ends.current = { firstSession, runId }
    if (before.runId === runId && before.firstSession && firstSession && before.firstSession !== firstSession) follow.holdHere()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstSession, runId])

  const pairs = useMemo(() => transcriptCalls(items), [items])
  // One skill load is one row: the harness "Loaded skill <name>" row stands for the load_skill call and its result.
  const skillLoads = useMemo(() => collapseSkillLoads(entries), [entries])
  // One knowledge write is one row too (docs/design/knowledge.md section 7).
  const knowledge = useMemo(() => collapseKnowledgeWrites(entries), [entries])
  // Self-help tools (app_reference, open_in_app, propose_*): one quiet row or a sentence each (lib/selfHelpRows.ts).
  const projects = useAppStore((s) => s.projects)
  const selfHelp = useMemo(() => collapseSelfHelp(entries, (id) => projects.find((p) => p.id === id)?.name), [entries, projects])
  const outputCalls = useMemo(() => collapseOutputCalls(entries), [entries])
  // A result drawn inside its call's row: plain text (no media), not a row of its own (output, self-help, knowledge).
  const merged = (e: TranscriptEntry): boolean =>
    e.block.kind === 'tool_result' &&
    !e.block.parts?.some((part) => part.type === 'media') &&
    pairs.nameFor.has(e) &&
    !outputCalls.rows.has(e.id) &&
    !outputCalls.hidden.has(e.id)
  const shown = (e: TranscriptEntry): boolean =>
    (e.block.kind === 'tool_result' && !!e.block.parts?.some((part) => part.type === 'media')) ||
    ((showThinking || e.block.kind !== 'thinking') && !skillLoads.hidden.has(e.id) && !knowledge.hidden.has(e.id) && !selfHelp.hidden.has(e.id) && !outputCalls.hidden.has(e.id) && !merged(e))
  const visible = entries.filter(shown)
  const handoffs = visibleHandoffs(runId, runAgents, pairs, visible)

  // Arrival (motion.md 2.2, 3.11): only rows appended to the newest session while the user follows the end rise in; bursts of more than 6, chain loads, run switches and the first paint never do.
  const newestStart = items.findIndex((i) => i.kind === 'divider' && i.divider.runId === runId)
  const arrivalIds = useMemo(() => items.slice(Math.max(newestStart, 0)).flatMap((i) => (i.kind === 'entry' ? [i.entry.id] : [])), [items, newestStart])
  const isNew = useArrival(arrivalIds, `${runId}:${arrivalIds.length > 0}`, { maxPerBatch: 6 })
  const arrive = (id: string): boolean => follow.isFollowing() && isNew(id)

  const whoFor = (item: FeedItem & { kind: 'entry' }): StreamWho | undefined => {
    if (whoOf) return whoOf(item.runId, item.entry.agentId)
    if (!agent) return undefined
    return { name: agent.name, mark: initials(agent.name), color: 'var(--accent)' }
  }
  // The newest session's lines (steps, hand-offs, answers) go before the first item at or after their time.
  const newestTimes: number[] = []
  const newestIdx: number[] = []
  items.forEach((it, i) => {
    if (i >= Math.max(newestStart, 0) && it.kind === 'entry') {
      newestTimes.push(it.entry.at)
      newestIdx.push(i)
    }
  })
  const lineAt = new Map<number, StreamLine[]>()
  let k = 0
  const before = all[start - 1]
  const after = all[start + WINDOW_SIZE]
  const marks = (lines ?? []).filter(l =>
    !(l.kind === 'handoff' && handoffs.represented.has(l.key)) &&
    (!before || before.kind !== 'entry' || before.runId !== runId || l.at > before.entry.at) &&
    (!after || (after.kind === 'entry' && after.runId === runId && l.at <= newestTimes[newestTimes.length - 1])))
  for (const l of marks.sort((a, b) => a.at - b.at).slice(-WINDOW_SIZE)) {
    while (k < newestTimes.length && newestTimes[k] < l.at) k++
    const at = k < newestIdx.length ? newestIdx[k] : items.length
    lineAt.set(at, [...(lineAt.get(at) ?? []), l])
  }
  const lineRow = (l: StreamLine): ReactElement => (
    <div key={l.key} className={`entry stream-line is-${l.kind}`} data-testid={`stream-${l.kind}`}>
      {l.kind === 'interrupted' ? (
        <span className="ui-ico is-bare" aria-hidden="true">
          <Icon icon={Pause} size="xs" />
        </span>
      ) : (
        <ActivityIcon kind={LINE_ICON[l.kind]} bare />
      )}
      <span className="stream-line-text">{l.text}</span>
    </div>
  )

  let prevWho: string | null = null
  const rows: ReactNode[] = []
  items.forEach((item, idx) => {
    for (const l of lineAt.get(idx) ?? []) {
      rows.push(lineRow(l))
      prevWho = null
    }
    if (item.kind === 'omitted') {
      rows.push(
        <p key="feed-omitted" className="chain-omitted" data-testid="chain-omitted">
          {omittedLabel(item.count)}
        </p>
      )
      return
    }
    if (item.kind === 'divider') {
      prevWho = null
      rows.push(
        <div key={`divider-${item.divider.runId}`} className="chain-divider" data-testid="chain-divider" data-run={item.divider.runId} title={item.divider.title}>
          <span>{item.divider.label}</span>
          <span className="sr-only"> ({item.divider.title})</span>
        </div>
      )
      return
    }
    const e = item.entry
    if (!shown(e)) return
    const b = e.block
    const who = whoFor(item)
    const whoKey = `${item.runId}/${e.agentId}`
    const head = b.kind !== 'user' && who && showsWho(prevWho, whoKey) ? <WhoHead who={who} /> : null
    prevWho = b.kind === 'user' ? null : whoKey
    switch (b.kind) {
      case 'user': {
        // In the one stream a report's first "user" message is the brief its lead wrote, not the person's words.
        const brief = e.agentId !== 'root'
        rows.push(
          <div key={e.id} className={`entry user stream-item ${brief ? 'is-brief' : 'is-user'}${arriveClass(arrive(e.id))}`}>
            <div className="tag">
              <span>{brief ? `Brief to ${who?.name ?? 'an agent'}` : 'You'}</span>
              <span>{new Date(e.at).toLocaleTimeString()}</span>
            </div>
            {b.text.trim() && <Markdown copyCode text={b.text} mediaProject={projectId} />}
            {b.images && b.images.length > 0 && <TranscriptImages images={b.images} />}
          </div>
        )
        return
      }
      case 'text':
        rows.push(
          <div key={e.id} className={`entry text stream-item is-say${arriveClass(arrive(e.id))}`}>
            {head}
            {voice && voice.phase !== 'unsupported' && b.text.trim()
              ? <ReadAloud key={item.runId} text={b.text} projectId={projectId} state={voice} onSetup={() => setVoiceSetup(true)} />
              : <Markdown copyCode text={b.text} mediaProject={projectId} />}
          </div>
        )
        return
      case 'media':
        rows.push(
          <div key={e.id} className={`entry text stream-item is-say${arriveClass(arrive(e.id))}`}>
            {head}
            {b.media.kind === 'local' && projectId
              ? <LocalMedia request={{ projectId, path: b.media.path }} />
              : <MediaView media={b.media} />}
          </div>
        )
        return
      case 'thinking':
        rows.push(
          <div key={e.id} className={`entry thinking stream-item${arriveClass(arrive(e.id))}`}>
            {head}
            {b.text}
          </div>
        )
        return
      case 'tool_use': {
        const sRow = selfHelp.rows.get(e.id)
        if (sRow) {
          rows.push(<SelfHelpRowView key={e.id} row={sRow} arrive={arrive(e.id)} />)
          return
        }
        const result = pairs.resultFor.get(e)
        const running = !result && runAgents?.[e.agentId]?.state === 'tool' && item.runId === runId
        rows.push(
          <ToolRow
            key={e.id}
            arrive={arrive(e.id)}
            name={b.name}
            input={b.input}
            label={knowledge.labels.get(e.id) ?? selfHelp.labels.get(e.id)}
            handoff={handoffs.labels.get(e)}
            repeated={handoffs.repeated.has(e)}
            result={result && result.block.kind === 'tool_result' && merged(result) ? result.block : undefined}
            running={running}
            head={head}
          />
        )
        return
      }
      case 'tool_result': {
        if (b.parts?.some((part) => part.type === 'media')) {
          rows.push(<ToolResultRow key={e.id} arrive={arrive(e.id)} toolName={pairs.nameFor.get(e)} content={b.content} parts={b.parts} isError={b.isError} />)
          return
        }
        const oRow = outputCalls.rows.get(e.id)
        if (oRow) {
          rows.push(<OutputWriteRowView key={e.id} arrive={arrive(e.id)} row={oRow} body={outputCalls.body.get(e.id)} runId={item.runId} tabRunId={runId} />)
          return
        }
        rows.push(<ToolResultRow key={e.id} arrive={arrive(e.id)} toolName={pairs.nameFor.get(e)} content={b.content} parts={b.parts} isError={b.isError} />)
        return
      }
      case 'system': {
        const peer = parsePeerNote(b.text)
        if (peer) {
          rows.push(<PeerNoteRow key={e.id} arrive={arrive(e.id)} note={peer} at={e.at} />)
          return
        }
        const oRow = e.source === 'harness' ? outputCalls.rows.get(e.id) : undefined
        if (oRow) {
          rows.push(<OutputWriteRowView key={e.id} arrive={arrive(e.id)} row={oRow} body={outputCalls.body.get(e.id)} runId={item.runId} tabRunId={runId} />)
          return
        }
        const harness = e.source === 'harness'
        const sRow = harness ? selfHelp.rows.get(e.id) : undefined
        if (sRow) {
          rows.push(<SelfHelpRowView key={e.id} row={sRow} arrive={arrive(e.id)} />)
          return
        }
        const kRow = harness ? knowledge.rows.get(e.id) : undefined
        if (kRow) {
          rows.push(<KnowledgeWriteRow key={e.id} arrive={arrive(e.id)} row={kRow} body={knowledge.body.get(e.id)} projectId={projectId} runId={runId} />)
          return
        }
        if (harness && knowledge.reads.has(e.id)) {
          rows.push(<KnowledgeReadRow key={e.id} arrive={arrive(e.id)} text={readRowText(b.text, knowledge.repeats.get(e.id))} body={knowledge.body.get(e.id)} />)
          return
        }
        const skillName = harness ? b.text.match(/^Loaded skill (.+)$/)?.[1] : undefined
        const skillBody = skillName ? skillLoads.body.get(e.id) : undefined
        if (waitingHint(e)) {
          rows.push(
            <div key={e.id} className={`entry system stream-line harness${arriveClass(arrive(e.id))}`}>
              <Icon icon={Info} size="sm" />
              <details className="entry-detail tool-main">
                <summary>One report in progress</summary>
                <pre>{b.text}</pre>
              </details>
            </div>
          )
          return
        }
        // Harness lines (nudges, hand-offs, limit notices) and in-run agent messages are quiet rows; the full text sits behind a disclosure.
        rows.push(
          <div key={e.id} className={`entry system stream-line${harness ? ' harness' : ''}${arriveClass(arrive(e.id))}`}>
            <Icon icon={skillName ? BookOpen : harness ? Info : MessageSquare} size="sm" />
            <div className="tool-main">
              {skillName ? <span className="entry-plain">{b.text}</span> : <Markdown copyCode text={b.text} />}
              {(b.detail || skillBody) && (
                <details className="entry-detail">
                  <summary>{skillBody ? 'Show instructions' : 'Show instruction'}</summary>
                  <pre>{skillBody ?? b.detail}</pre>
                </details>
              )}
            </div>
          </div>
        )
        return
      }
    }
  })
  for (const l of lineAt.get(items.length) ?? []) rows.push(lineRow(l))

  // The newest member's items are the live region; everything before its divider is history and must not be re-announced when a chain load inserts it.
  const current = items.findIndex(i => i.kind === 'entry' ? i.runId === runId : i.kind === 'divider' && i.divider.runId === runId)
  const newestAt = current < 0 ? items.length : current
  // The "N earlier entries not shown" row never sits in the live log, so its changing count is not re-announced.
  const splitAt = Math.max(newestAt < 0 ? 0 : newestAt, items[0]?.kind === 'omitted' ? 1 : 0)
  // Rows carry their own keys; the split point counts the items before it (lines placed there go with the newest).
  const earlierCount = items.slice(0, splitAt).filter((it) => it.kind !== 'entry' || shown(it.entry)).length
  const earlierRows = rows.slice(0, earlierCount)
  const newestRows = rows.slice(earlierCount)

  // The user asked to see a chain member (History, a link, after Send): put its divider at the top once, then let go.
  useEffect(() => {
    if (!focusRun) return
    const index = all.findIndex(i => i.kind === 'divider' ? i.divider.runId === focusRun : i.kind === 'entry' && i.runId === focusRun)
    if (index >= 0 && (index < start || index >= start + WINDOW_SIZE)) {
      follow.holdHere()
      setAnchor(itemId(all[index]))
      return
    }
    const body = listRef.current
    if (!body) return
    const target = body.querySelector<HTMLElement>(`.chain-divider[data-run="${CSS.escape(focusRun)}"]`)
    // The chain's first member has no divider: its start is the top of the feed.
    const first = items[0]
    const startsWithFocus = first?.kind === 'entry' && first.runId === focusRun
    if (!target && !startsWithFocus) return
    body.scrollTop = target ? target.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop : 0
    // A position the app chose counts as the user's scroll: nothing moves it for FOLLOW_RESUME_IDLE_MS.
    follow.holdHere()
    useAppStore.setState({ chainFocusRun: null })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRun, items, all, start])

  const index = useRunIndexes().get(tagRunId ?? runId)
  return (
    <div className="conversation-body" data-testid="conversation-transcript">
      <span className="sr-only" role="status">{pageNotice}</span>
      <div ref={listRef} onFocusCapture={event => {
        // Hold an older receipt if following the end would put it out of view.
        // Tabbing through visible summaries must not insert Jump to latest
        // between the keyboard user and a pinned decision.
        const summary = event.target.closest('summary')
        // The native pointer handler already owns mouse and touch scrolling.
        if (!summary?.matches(':focus-visible')) return
        const list = event.currentTarget
        const bottom = list.scrollHeight - list.clientHeight
        if (bottom > 0 && summary.getBoundingClientRect().top < list.getBoundingClientRect().top + bottom - list.scrollTop) {
          follow.holdHere()
        }
      }} onKeyDown={event => {
        if (!(event.target instanceof Element) || !event.target.closest('summary')) return
        // Keep the chart's window-wide Space-to-pan handler from cancelling activation.
        if (event.key === ' ') event.stopPropagation()
      }} onScroll={event => {
        const el = event.currentTarget
        const delta = el.scrollTop - lastTop.current
        lastTop.current = el.scrollTop
        if (delta < 0 && start > 0 && el.scrollTop < 120) page(-1)
        else if (delta > 0 && newer && el.scrollHeight - el.clientHeight - el.scrollTop < 120) page(1)
      }} className="transcript conversation-list live-stream" role="region" tabIndex={0} aria-label={`Conversation ${runTag(index)} scroll area`}>
        {start > 0 ? <Button size="sm" variant="ghost" onClick={() => page(-1, true)}>Load older entries</Button> : feed && lead}
        {splitAt > 0 && <div className="conversation-earlier">{earlierRows}</div>}
        <div className="conversation-newest" role="log" aria-live={anchor || newer ? 'off' : 'polite'} aria-label="Conversation">
          {visible.length === 0 && !partial && <p className="panel-note">Nothing yet.</p>}
          {newestRows}
          {!newer && partial && agent && (
            <div className="entry text streaming stream-item is-say">
              {prevWho !== `${runId}/${agent.id}` && <WhoHead who={whoOf?.(runId, agent.id) ?? { name: agent.name, mark: initials(agent.name), color: 'var(--accent)' }} />}
              <Markdown text={partial} />
            </div>
          )}
        </div>
        {newer && <Button size="sm" variant="ghost" onClick={() => page(1, true)}>Load newer entries</Button>}
      </div>
      {(newer || follow.away) && (
        <div className="conversation-jump motion-enter">
          <Button size="sm" variant="secondary" onClick={() => {
            listRef.current?.focus({ preventScroll: true })
            if (anchor) { jump.current = true; setAnchor(null) }
            else follow.jumpToEnd()
          }} testId="conversation-jump">
            <Icon icon={ArrowDown} size="sm" /> Jump to latest
          </Button>
        </div>
      )}
      {/* The decisions sit at the end of the conversation, pinned under the stream (never scrolled away by new items). */}
      {tail}
      {voiceSetup && <VoiceSetup open={voiceSetup} onClose={() => setVoiceSetup(false)} />}
    </div>
  )
}
