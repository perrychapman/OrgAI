import type { ReactElement } from 'react'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { Bot, CalendarClock, ClipboardList, Clock, Cpu, Database, Ellipsis, Files, Folder, ListChecks, Shield, ShieldAlert, ShieldOff } from 'lucide-react'
import { PLANNING_HELP, PLANNING_LABEL, planningChipLabel, metaPermission, modeInForce, modeInForceLabel, permissionModeHelp, permissionModeName, permissionSessionEnded, permissionTone } from '../lib/runSettings'
import '../styles/run-selectors.css'
import '../styles/run-header.css'
import { outputsCountLabel, outputsOfRuns } from '../lib/outputs'
import { useOutputAnnouncements } from './outputs/useOutputAnnouncements'
import { chipLabel } from '../lib/outputRevise'
import { showHidden } from '../lib/hiddenChars'
import { clampLabel } from '../lib/clampLabel'
import { openOutputInPane, outputPaneAvailable } from './outputs/pane/openOutputPane'
import '../styles/outputs.css'
import '../styles/outputs-revise.css'
import type { Project } from '@shared/types'
import { isVirtualProjectId } from '@shared/types'
import { friendlyModelName } from '@shared/modelNames'
import { projectKindOf } from '@shared/defaults'
import { folderName } from '../lib/paths'
import { breakdownKey, breakdownTotal, EMPTY_BREAKDOWN, parseBreakdownKey, parseBreakdownPartial, recordedBreakdown, recordedBreakdownText, recordedLabel, recordedTitle } from '../lib/knowledgeRun'
import { isRunWindow, revealKnowledgeTab } from '../lib/runKnowledge'
import { proposalNextAnnouncement } from '../lib/proposalNext'
import { useAppStore, useProjectSummaries, type RunState } from '../store/useAppStore'
import { planProgress } from '../lib/layout'
import { staffingCounts } from '../lib/planGraph'
import { isWorkingAgent } from '../lib/agentActivity'
import { agentCostInput, formatDuration, runCostInput, sumCosts, costView } from '../lib/cost'
import { Cost } from './ui/Cost'
import { chainOf, needsYou, relativeTime } from '../lib/runChains'
import { shortPrompt } from '../lib/runLabels'
import { autoContinueState, statusOfRun, statusText, type RunTone } from '../lib/runStatus'
import { connectionLabel } from '../lib/connectionLabel'
import { Popover } from './ui/Popover'
import { Icon } from './ui/Icon'
import TeamFilesPointer from './team/TeamFilesPointer'
import { quickFolderLabel } from '../lib/assistants'
import { CHAT_ACCESS_ANNOUNCEMENT, CHAT_ACCESS_LABEL, CHAT_ACCESS_TITLE, chatAccessState } from '../lib/chatPermissions'
import { useFrameAnnounce } from './layout/CanvasFrame'
import { isOrgChangeRun, ORG_CHANGE_KIND_LABEL } from '../lib/orgChange'
import { createFoldGuard, listFolded, type FoldedItem } from '../lib/runMetaFold'
import { liveDuration, stepsLabel, wallTickMs, wallTimeLabel } from '../lib/runDetails'

/** Status chip colour by the shared tone (run-header.css reads data-tone). Words always come with the dot. */
const STATUS_TONE: Record<RunTone, 'working' | 'waiting' | 'idle' | 'done' | 'failed' | 'stopped'> = {
  'is-running': 'working',
  warn: 'waiting',
  paused: 'waiting',
  idle: 'idle',
  ok: 'done',
  danger: 'failed',
  stopped: 'stopped'
}

/** What the fold last decided: the folded chips, and the permission mode's words while its chip shows only its icon. */
interface FoldState {
  items: FoldedItem[]
  /** The compact permission chip's title (mode name and what it means); null while the chip shows its words. */
  mode: string | null
}

/** The menu item for one folded chip. */
function describeChip(c: HTMLElement): Omit<FoldedItem, 'idx'> {
  const btn = c.tagName === 'BUTTON' ? c : c.querySelector('button')
  const sr = (c.querySelector('.sr-only')?.textContent ?? '').replace(/\s+/g, ' ').trim()
  return {
    label: chipText(c),
    interactive: isActionChip(c),
    testId: btn?.getAttribute('data-testid') ?? c.getAttribute('data-testid') ?? undefined,
    title: btn?.getAttribute('title') ?? c.getAttribute('title') ?? undefined,
    srText: sr || undefined
  }
}

/** The folded chips as the line shows them right now (read from the DOM, not from the last committed state). */
function foldedNow(line: HTMLElement | null): FoldedItem[] {
  return line ? listFolded(Array.from(line.children) as HTMLElement[], (k) => k.getAttribute('data-folded') === 'true', describeChip) : []
}

/** A chip with a button in it (link, count that opens a tab): reachable in one step, so it folds after the chips that only state a fact. */
function isActionChip(c: Element): boolean {
  return c.tagName === 'BUTTON' || !!c.querySelector('button')
}

/** Plain text of a chip without its screen reader additions. */
function chipText(el: Element): string {
  const clone = el.cloneNode(true) as HTMLElement
  clone.querySelectorAll('.sr-only').forEach((n) => n.remove())
  return (clone.textContent ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * What a ResizeObserver cannot see, read without layout: which chips the line holds (data-prio, the "more" slot as m), how
 * many elements each holds (a `display: contents` wrapper such as the team files pointer has no box of its own), the text of
 * chips that are folded or compact (their size does not follow their text) and of box-less wrappers, and the compactable
 * chip's title (the words the menu shows for it).
 */
function foldKey(el: HTMLElement): string {
  return Array.from(el.children)
    .map((k) => {
      const prio = k.getAttribute('data-prio') ?? (k.hasAttribute('data-more') ? 'm' : '-')
      const hidden = k.hasAttribute('data-folded') || k.hasAttribute('data-compact') || k.classList.contains('run-meta-wrap')
      const title = k.hasAttribute('data-compactable') ? (k.getAttribute('title') ?? '') : ''
      return `${prio}:${k.childElementCount}:${hidden ? (k.textContent ?? '') : ''}:${title}`
    })
    .join('|')
}

/**
 * Whether the line holds more than it shows. A one-row line (nowrap) overflows sideways; a two-row line (data-rows="2",
 * flex-wrap with a max-height of two chip rows: the dock header) overflows downwards.
 */
function overflows(el: HTMLElement): boolean {
  return el.hasAttribute('data-rows') ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1
}

/** The line, its chips and the elements inside box-less wrappers: everything whose size can change the answer. */
function observeLine(ro: ResizeObserver, el: HTMLElement): void {
  ro.observe(el)
  for (const k of Array.from(el.children)) {
    ro.observe(k)
    if (k.classList.contains('run-meta-wrap')) for (const inner of Array.from(k.children)) ro.observe(inner)
  }
}

/**
 * Folds the chips that do not fit into one "more" menu instead of cutting them: the chip with the highest data-prio
 * number goes first (ties: the later one); data-prio 0 never folds. Order of loss: everything else, then the status word
 * shortens, then the permission mode (data-compactable, never folds) shortens to its icon, then cost folds.
 * Runs after a render that changed what foldKey reads (a chip came or went, a hidden chip's text, the permission words) and
 * when the line or any chip changes size (ResizeObserver, which reports after layout and before paint). A visible chip's
 * text change that keeps its size cannot change the answer, so it measures nothing: measuring after every render forced a
 * layout of the whole page on each streamed event and on the 1 s clock (docs/design/perf-benchmark-renderer.md F2).
 * The pass toggles chips, and the observer may report that once more on the next frame (a no-op pass); this only stays
 * finite because the line's width never depends on its content (flex: 1 1 0 in the toolbar). Keep it that way.
 * A folded chip stays in the DOM (display none) so its button can still be activated from the menu.
 */
function useMetaFold(ref: RefObject<HTMLDivElement | null>, enabled = true): FoldState {
  const [folded, setFolded] = useState<FoldState>({ items: [], mode: null })
  const guard = useRef(createFoldGuard())
  const lastSig = useRef('')
  const lastKey = useRef<string | null>(null)
  const ro = useRef<ResizeObserver | null>(null)
  // Each chip's width as it was last seen unfolded, so a pass started by the observer can tell, without writing, that the
  // current fold still holds.
  const natural = useRef(new WeakMap<Element, number>())
  // The chip the last full pass folded last: the one a new pass would leave out first if room appeared.
  const lastFolded = useRef<Element | null>(null)
  /**
   * Whether the fold as it stands is still the answer, read only (no layout of its own inside a ResizeObserver callback):
   * the line does not overflow, and either nothing is folded or shortened, or the chip the last pass folded last would
   * still not fit in the room left (its last unfolded width plus the gap). Unsure (a squeeze, a compact chip, an unknown
   * width, that chip no longer folded): false, and the full pass runs.
   */
  const stillHolds = (el: HTMLElement): boolean => {
    if (overflows(el)) return false
    const kids = Array.from(el.children) as HTMLElement[]
    const foldedNow = kids.filter((k) => k.hasAttribute('data-folded'))
    const shortened = el.hasAttribute('data-squeeze') || kids.some((k) => k.hasAttribute('data-compact'))
    if (foldedNow.length === 0) return !shortened
    if (shortened) return false
    // A two-row line has no one "room left" to compare with: the full pass decides (chips use tabular figures, so the 1 s
    // wall time rarely changes a chip's size and wakes the observer).
    if (el.hasAttribute('data-rows')) return false
    const last = lastFolded.current
    if (!last || !foldedNow.includes(last as HTMLElement)) return false
    const need = natural.current.get(last)
    if (need === undefined) return false
    const style = getComputedStyle(el)
    const gap = parseFloat(style.columnGap) || 0
    const box = el.getBoundingClientRect()
    const inner = box.left + el.clientLeft + el.clientWidth - (parseFloat(style.paddingRight) || 0)
    let used = box.left
    for (const k of kids) if (!k.hasAttribute('data-folded') && !k.hasAttribute('hidden')) used = Math.max(used, k.getBoundingClientRect().right)
    // With one chip folded, unfolding it also hides the "more" button: that room counts too.
    const more = kids.find((k) => k.hasAttribute('data-more') && !k.hasAttribute('hidden'))
    const freed = foldedNow.length === 1 && more ? more.getBoundingClientRect().width + gap : 0
    return inner - used + freed < need + gap
  }
  const measure = (fromObserver = false): void => {
    const el = ref.current
    if (!el) return
    // The observer fires on every size change of a chip (the 1 s wall time among them). When the fold still holds, the full
    // pass below (clear every fold, then re-fold reading the width after each step: several forced layouts) is skipped.
    if (fromObserver && stillHolds(el)) return
    const kids = Array.from(el.children) as HTMLElement[]
    const chips = kids.filter((k) => k.hasAttribute('data-prio'))
    const more = kids.find((k) => k.hasAttribute('data-more'))
    chips.forEach((c) => {
      c.removeAttribute('data-folded')
      c.removeAttribute('data-compact')
    })
    el.removeAttribute('data-squeeze')
    if (more && !more.hasAttribute('hidden')) more.setAttribute('hidden', '')
    // Every chip shows now: note its width for stillHolds (the first read below lays out once; these reuse that layout).
    // A display: contents wrapper has no box: its width is its children's.
    const widthOf = (c: HTMLElement): number =>
      c.classList.contains('run-meta-wrap') ? Array.from(c.children).reduce((s, k) => s + k.getBoundingClientRect().width, 0) : c.getBoundingClientRect().width
    for (const c of chips) natural.current.set(c, widthOf(c))
    const out: HTMLElement[] = []
    if (overflows(el)) {
      more?.removeAttribute('hidden')
      const order = chips
        .map((c, i) => ({ c, i, p: Number(c.getAttribute('data-prio')) }))
        .filter((x) => x.p > 0 && chipText(x.c) !== '')
        // Groups: facts (fold first), then chips that are actions (a menu item does the same thing), then cost and the
        // permission mode (data-prio 1 and 2). Inside a group the highest data-prio goes first, ties the later chip.
        .map((x) => ({ ...x, g: x.p <= 2 ? 2 : isActionChip(x.c) ? 1 : 0 }))
        .sort((a, b) => a.g - b.g || b.p - a.p || b.i - a.i)
      let squeezed = false
      for (const x of order) {
        if (!overflows(el)) break
        // Status, the permission mode and cost are what is left: first a long status word shortens to an ellipsis, then the
        // permission mode shortens to its icon (words stay in its name and title), and only then does cost fold.
        if (x.p <= 2 && !squeezed) {
          squeezed = true
          el.setAttribute('data-squeeze', '')
          if (!overflows(el)) break
          chips.filter((c) => c.hasAttribute('data-compactable')).forEach((c) => c.setAttribute('data-compact', 'true'))
          if (!overflows(el)) break
        }
        // The permission mode is safety information: it never folds.
        if (x.c.hasAttribute('data-compactable')) continue
        x.c.setAttribute('data-folded', 'true')
        out.push(x.c)
      }
      // A chip that shows only its icon keeps the "more" button: its words are in the menu's first row.
      if (out.length === 0 && !chips.some((c) => c.getAttribute('data-compact') === 'true')) more?.setAttribute('hidden', '')
    }
    lastFolded.current = out.length > 0 ? out[out.length - 1] : null
    const compactChip = chips.find((c) => c.getAttribute('data-compact') === 'true')
    const next: FoldState = {
      items: listFolded(kids, (k) => out.includes(k), describeChip),
      mode: compactChip ? (compactChip.getAttribute('title') ?? chipText(compactChip)) : null
    }
    const nextSig = next.items.map((f) => `${f.idx}:${f.label}:${f.testId ?? ''}`).join('|') + `#${next.mode ?? ''}`
    if (nextSig !== lastSig.current) {
      // Two answers that keep replacing each other (a chip that fits only by a sub-pixel) would loop until React stops
      // the page. Past a few changes in one burst the guard settles once on the latest answer (so the state matches what
      // this measure just wrote to the DOM) and ignores the rest; the menu reads the DOM when it opens either way.
      const decision = guard.current(performance.now())
      if (decision !== 'skip') {
        lastSig.current = nextSig
        setFolded(next)
      }
    }
    // The pass itself rewrote fold flags: remember the key as it left the line, so the next render compares with that.
    lastKey.current = foldKey(el)
  }
  // After a render: a pass only when something a size cannot report changed (see foldKey). The observer is re-synced so it
  // watches the elements as they are now (React may have replaced or added some).
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !enabled) return
    if (foldKey(el) === lastKey.current) return
    if (ro.current) {
      ro.current.disconnect()
      observeLine(ro.current, el)
    }
    measure()
  })
  useEffect(() => {
    const el = ref.current
    if (!el || !enabled || typeof ResizeObserver === 'undefined') return undefined
    // The line resized or a chip's size changed (its text grew, a word was added): the answer may differ.
    const observer = new ResizeObserver(() => measure(true))
    ro.current = observer
    observeLine(observer, el)
    return () => {
      observer.disconnect()
      ro.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return folded
}

/** Now, refreshed every `intervalMs`. */
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs])
  return now
}

/**
 * The ticking chips, each its own component so the 1 s tick re-renders one chip and not the whole line with its popover
 * (docs/design/perf-benchmark-renderer.md F2). Wall time ticks each second while the run is live; "Started" refreshes
 * every second while live and every 30 s after, as the line did. Both stay direct children of the line (the fold reads them).
 */
function WallTimeChip({ startedAt, endedAt, working }: { startedAt: number; endedAt?: number; working: boolean }): ReactElement | null {
  // Seconds only in the first minute (1 s tick); after that whole minutes on a 15 s tick (lib/runDetails.ts liveDuration):
  // the line is on screen in the dock now, and a 1 Hz text change costs a style recalc and a layout every second.
  const now = useNow(endedAt ? 30_000 : wallTickMs(Date.now() - startedAt))
  const wallMs = (endedAt ?? now) - startedAt
  if (wallMs < 0) return null
  return (
    <span className="run-meta-item run-meta-wall" data-prio="4" data-testid="run-meta-wall" title={`${endedAt ? 'Wall time' : 'Wall time so far'}: ${formatDuration(wallMs)}`}>
      <Icon icon={Clock} size="xs" />
      {wallTimeLabel(endedAt ? formatDuration(wallMs) : liveDuration(wallMs), endedAt ? 'ended' : working ? 'working' : 'open')}
    </span>
  )
}

function StartedChip({ startedAt, live }: { startedAt: number; live: boolean }): ReactElement {
  // relativeTime has minute steps ("just now" under 45 s): a 15 s tick is exact enough and, now that the line is on screen
  // in the dock, saves 14 of every 15 re-renders.
  const now = useNow(live ? 15_000 : 30_000)
  return (
    <span className="run-meta-item run-meta-started" data-prio="10" title={new Date(startedAt).toLocaleString()}>
      Started {relativeTime(startedAt, now)}
    </span>
  )
}

/**
 * The run's status, dot and word (never colour alone), in the canvas drawer. It is the one fact that never folds: the
 * collapsed drawer still shows it. `data-testid=run-meta-status` is kept from the old header line.
 */
export function RunStatusChip({ run, project }: { run: RunState; project: Project }): ReactElement {
  const status = statusOfRun(run, project, needsYou(run))
  const statusWord = statusText(status)
  return (
    <span className="run-meta-item run-meta-status" data-testid="run-meta-status" data-run-status={run.summary.status} data-tone={STATUS_TONE[status.tone]} title={status.note && status.note !== statusWord ? `${statusWord}: ${status.note}` : statusWord}>
      <span className={`run-status-dot${status.tone === 'is-running' ? ' motion-pulse' : status.tone === 'warn' ? ' motion-breathe' : ''}`} aria-hidden="true" />
      <span className="run-meta-status-word">{statusWord}</span>
    </span>
  )
}

/**
 * The run details' polite announcements, made through the canvas frame's one live line: Chat access turning to
 * "session", the note under the run header, new outputs. Rendered once per run view inside the CanvasFrame (the drawer),
 * so they are said whether the details line is on screen (the dock), in a closed popover, or not drawn at all.
 */
export function RunMetaAnnouncer({ run }: { run: RunState }): null {
  const { summary } = run
  // The Chat access chip. Turning to 'session' is announced once, never on mount.
  const announce = useFrameAnnounce()
  const accessState = summary.quick ? chatAccessState(summary.quick, !!run.sessionChanges) : null
  // Keyed by run: the announcer is not remounted on a tab switch, so another run's state must never count as a change.
  const lastAccess = useRef({ runId: summary.id, state: accessState })
  useEffect(() => {
    const prev = lastAccess.current
    if (prev.runId === summary.id && accessState === 'session' && prev.state !== 'session') announce?.(CHAT_ACCESS_ANNOUNCEMENT)
    lastAccess.current = { runId: summary.id, state: accessState }
  }, [summary.id, accessState, announce])
  // The note under the run header (what an approved proposal did, an org chart the run took live): said once, politely, when
  // it appears. ProposalNextNote sits outside the frame, so this is where its announcement is made. A joined string keeps
  // the selector's result a stable primitive.
  const rosterNote = useAppStore((s) => proposalNextAnnouncement(s.proposalNextByRun[summary.id]))
  // Keyed by run like the chip above: a note already spoken for a run stays quiet when its tab is shown again.
  const lastRoster = useRef({ runId: summary.id, note: rosterNote })
  useEffect(() => {
    const prev = lastRoster.current
    if (prev.runId === summary.id && rosterNote && prev.note !== rosterNote) announce?.(rosterNote)
    lastRoster.current = { runId: summary.id, note: rosterNote }
  }, [summary.id, rosterNote, announce])
  useOutputAnnouncements(summary.id)
  return null
}

/**
 * The run's details, drawn as chips with plain-word labels (docs/design/ui-overhaul/impl-run-header.md "Canvas drawer"):
 * wall time, cost, files, agents, plan steps and the rest; model and permission mode only when the composer's settings
 * row is not on screen to show them (`omit`). Status is not here: it is the drawer's (RunStatusChip).
 * `variant="line"` (the conversation dock's header, the conversation stage's strip) is one row: chips that do not fit fold
 * into a "more" menu from the least useful end (data-prio, see useMetaFold); none is cut silently.
 * `variant="list"` (the canvas drawer's Run details popover) lists every chip as a row with its label; nothing folds.
 */
export default function RunMeta({
  run,
  project,
  agentCount,
  variant = 'line',
  omit,
  onReveal
}: {
  run: RunState
  project: Project
  agentCount: number
  variant?: 'line' | 'list'
  /** Shows the conversation dock when a chip opens one of its tabs (plan, outputs) while the dock is off screen. */
  onReveal?: () => void
  /** Facts the composer's settings row shows on screen right now (lib/runDetails.ts detailsOmit). */
  omit?: { model?: boolean; permission?: boolean }
}): ReactElement {
  const summaries = useProjectSummaries()
  const setSideTab = useAppStore((s) => s.setSideTab)
  const { summary } = run
  const list = variant === 'list'
  // The wall time and "Started" chips tick on their own (ClockChips): the line re-renders only for real changes.
  const live = !summary.endedAt
  const accessState = summary.quick ? chatAccessState(summary.quick, !!run.sessionChanges) : null
  // The host's run usage is the truth; before the first run.usage event the strip total can lag the agent costs.
  const agentCosts = sumCosts(Object.values(run.agents).map(agentCostInput))
  const own =
    summary.usage ?? (agentCosts.costUsd !== null && agentCosts.costUsd > summary.totalCostUsd ? agentCosts : runCostInput(summary))
  // One conversation per session chain: the figure covers every session, like the root node on the canvas.
  const chain = chainOf(summaries, summary.id)
  const earlier = chain.filter((m) => m.id !== summary.id && m.startedAt <= summary.startedAt)
  const cost = earlier.length > 0 ? sumCosts([...earlier.map(runCostInput), own]) : own
  const showCost = !costView(cost).empty
  const sessions = chain.length
  // Section 8: what the conversation recorded on the Knowledge tab (every member's harness write rows), engagements only.
  const engagement = projectKindOf(project) === 'engagement'
  // A joined string keeps the selector's result a stable primitive.
  const recordedKey = useAppStore((s) => {
    if (!engagement) return ''
    const sum = { ...EMPTY_BREAKDOWN }
    let partial = false
    for (const m of chain) {
      if (!s.runs[m.id]) partial = true
      const b = recordedBreakdown(s.runs[m.id]?.transcript ?? [])
      sum.items += b.items
      sum.updates += b.updates
      sum.relations += b.relations
      sum.notes += b.notes
      sum.retired += b.retired
    }
    return breakdownKey(sum, partial)
  })
  const breakdown = parseBreakdownKey(recordedKey)
  const recordedPartial = parseBreakdownPartial(recordedKey)
  const recorded = breakdownTotal(breakdown)
  const recordedText = recordedBreakdownText(breakdown)
  // A run window cannot reach the project's Knowledge tab: the run's own Knowledge side tab opens instead (spec 3.3).
  const openRecorded = (runId: string): void => {
    if (isRunWindow()) {
      onReveal?.()
      useAppStore.getState().openRunKnowledge(runId)
      revealKnowledgeTab()
    } else useAppStore.getState().openKnowledgeItem({ projectId: project.id })
  }
  // What the conversation produced (docs/design/outputs.md section 6): every member run, every agent.
  const outputCount = useAppStore((s) => (run.summary.kind === 'work' && !summary.quick ? outputsOfRuns(s.outputsByProject[project.id], chain.map((m) => m.id)).length : 0))
  // A revise request this window sent to any run of the chain, still waiting for the team's version (outputs-2 7).
  const revising = useAppStore((s) => {
    for (const m of chain) {
      const p = s.pendingRevisionsByRun[m.id]
      if (p && p.length > 0) return p[p.length - 1]
    }
    return undefined
  })
  // Agents working now and steps ready to start; both 0 (nothing shown) for runs without staffing data or a plan graph.
  const counts = staffingCounts({ agents: Object.values(run.agents), isWorking: isWorkingAgent, plan: run.plan, hasAssignments: (run.staffing?.assignments.length ?? 0) > 0 })
  const progress = run.plan ? planProgress(run.plan) : undefined
  const auto = autoContinueState({
    status: summary.status,
    plan: run.plan,
    autoContinue: project.autoContinue,
    maxAutoContinues: project.maxAutoContinues,
    kind: summary.kind
  })
  // An ended run shows what its next message uses, as the composer's chip does ("Next message: Plan only").
  const metaPerm = omit?.permission ? null : metaPermission(summary, project)
  const metaMode = metaPerm?.mode ?? null
  const metaNext = metaPerm?.next ?? false
  const metaPrefix = metaNext ? 'Next message: ' : ''
  // A session grant only exists while the session is live; an ended run shows the chip's value as it is.
  const metaEnded = permissionSessionEnded(summary.status)
  const metaTone = metaMode ? permissionTone(metaEnded ? metaMode : modeInForce(summary, metaMode)) : null
  const metaLabel = metaMode ? (metaEnded ? permissionModeName(metaMode) : modeInForceLabel(summary, metaMode)) : ''
  const scheduleName = showHidden(summary.scheduleName ?? '').trim() || 'Scheduled run'
  // The model with its exact id in the title, unless the composer's model switch is on screen.
  const modelId = omit?.model ? '' : (summary.modelSelection?.model ?? '')
  const modelCatalog = useAppStore((s) => (summary.modelSelection ? s.models[summary.modelSelection.connection] : undefined))
  const modelLabel = (modelId && modelCatalog?.find((m) => m.id === modelId)?.label) || friendlyModelName(modelId)
  const planChip = planningChipLabel(summary.planning)
  const costKnown = costView(cost).kind !== 'unknown'
  const lineRef = useRef<HTMLDivElement>(null)
  const fold = useMetaFold(lineRef, !list)
  const moreCount = fold.items.length + (fold.mode ? 1 : 0)
  // The label each fact carries in the list (the popover); the line keeps it in the chip's title and accessible name.
  const key = (word: string): ReactElement | null => (list ? <span className="run-meta-key">{word}</span> : null)
  return (
    <div className="run-meta" data-testid="run-meta" data-variant={variant} data-rows={list ? undefined : '2'} ref={lineRef}>
      {modelId && (
        <span className="run-meta-item run-meta-model" data-prio="5" data-testid="run-meta-model" title={`Model ${modelId} via ${connectionLabel(summary.modelSelection?.connection)}${modelLabel !== modelId ? ` (${modelLabel})` : ''}`}>
          <Icon icon={Cpu} size="xs" />
          {key('Model')}
          <span className="run-meta-model-name">{modelLabel}</span>
          {modelLabel !== modelId && <span className="sr-only"> ({modelId})</span>}
        </span>
      )}
      <WallTimeChip startedAt={summary.startedAt} endedAt={summary.endedAt} working={summary.status === 'running' || summary.status === 'starting'} />
      {showCost && (
        <span className="run-meta-item run-meta-cost" data-prio="2" data-testid="run-meta-cost">
          {/* "Cost $0.30"; an unpriced run reads "Cost unknown" (never $0), so the word is not doubled. */}
          {costKnown && <span className="run-meta-cost-word">Cost </span>}
          <Cost value={cost} labelled />
        </span>
      )}
      {!isVirtualProjectId(project.id) && (
        <span className="run-meta-wrap" data-prio="9">
          <TeamFilesPointer projectId={project.id} />
        </span>
      )}
      {summary.kind === 'setup' && (
        <span className="run-meta-item" data-prio="5" data-testid="run-meta-kind">
          {isOrgChangeRun(summary) ? `${ORG_CHANGE_KIND_LABEL} session` : 'Setup session'}
        </span>
      )}
      {summary.scheduleId && (
        <button
          type="button"
          className="run-meta-item run-meta-scheduled"
          data-prio="6"
          data-testid="run-meta-scheduled"
          title={`Started by the schedule ${scheduleName}. Opens Schedules.`}
          onClick={() => useAppStore.getState().openSchedules({ scheduleId: summary.scheduleId })}
        >
          <Icon icon={CalendarClock} size="xs" />
          <span className="run-meta-scheduled-text">Scheduled: {clampLabel(scheduleName, 40)}</span>
          <span className="sr-only">; opens Schedules</span>
        </button>
      )}
      {summary.quick && (
        <>
          <span className="run-meta-item run-meta-folder" data-prio="6" title={summary.quick.scratch ? 'A private scratch folder' : summary.quick.folder}>
            <Icon icon={Folder} size="xs" />
            {quickFolderLabel(summary.quick)}
          </span>
          {accessState && (
            <span className="run-meta-item run-meta-access" data-prio="3" data-testid="run-meta-access" data-state={accessState} title={CHAT_ACCESS_TITLE[accessState]}>
              {CHAT_ACCESS_LABEL[accessState]}
              <span className="sr-only">. {CHAT_ACCESS_TITLE[accessState]}</span>
            </span>
          )}
        </>
      )}
      {summary.kind === 'mcp-assist' && summary.buildWorkspace && (
        <span className="run-meta-item run-meta-folder" data-prio="6" title={summary.buildWorkspace} data-testid="run-meta-workspace">
          <Icon icon={Folder} size="xs" />
          {folderName(summary.buildWorkspace)}
        </span>
      )}
      <span className="run-meta-item run-meta-agents" data-prio="3">
        <Icon icon={Bot} size="xs" />
        {agentCount} agent{agentCount === 1 ? '' : 's'}
      </span>
      {metaMode && (
        // A safety cue: it never folds into the "more" menu. Under pressure it shortens to its icon (data-compact, set by
        // useMetaFold); the words stay in the accessible name and the title.
        <span
          className={`run-meta-item run-meta-permission${metaMode === 'auto' ? ' run-meta-unattended' : ''}`}
          data-prio="1"
          data-compactable=""
          data-testid="run-meta-permission"
          data-mode={metaMode}
          data-next={metaNext ? 'true' : undefined}
          data-tone={metaTone ?? undefined}
          title={`${metaPrefix}${metaLabel}${summary.permissionModeChosen ? ' (this run)' : ''}: ${
            metaMode === 'auto'
              ? "the model's safety check decides each call and asks when unsure. Saved rules never ask."
              : permissionModeHelp(metaMode)
          }`}
        >
          <Icon icon={metaTone === 'danger' ? ShieldOff : metaTone ? ShieldAlert : Shield} size="xs" />
          {key('Permission')}
          <span className="run-meta-permission-text">
            {metaPrefix}
            {metaLabel}
          </span>
          <span className="sr-only">
            {' '}
            (permission mode{summary.permissionModeChosen ? ', this run' : ''})
          </span>
        </span>
      )}
      {(counts.working > 0 || counts.ready > 0) && (
        <span className="run-meta-item run-meta-staffing" data-prio="7" data-testid="run-meta-staffing" title="Agents working now and plan steps ready to start">
          {counts.working > 0 && <span data-testid="run-meta-working">{counts.working} working</span>}
          {counts.ready > 0 && <span data-testid="run-meta-ready">{counts.ready} step{counts.ready === 1 ? '' : 's'} ready</span>}
        </span>
      )}
      {recorded > 0 && (
        <button type="button" className="run-meta-item run-meta-recorded" data-prio="8" data-testid="run-meta-recorded" title={recordedTitle(recordedText, sessions, recordedPartial)} onClick={() => openRecorded(summary.id)}>
          <Icon icon={Database} size="xs" />
          {recordedLabel(recorded, recordedPartial)}
          <span className="sr-only"> ({recordedText}{recordedPartial ? ', at least; some sessions are not loaded' : ''}; opens Knowledge)</span>
        </button>
      )}
      {outputCount > 0 && (
        <button
          type="button"
          className="run-meta-item run-meta-outputs"
          data-prio="4"
          data-testid="run-meta-outputs"
          title={outputsCountLabel(outputCount)}
          onClick={(e) => {
            // The pane is on the stage and needs no dock (outputs-viewer.md 3.4); only the Files tab fallback does.
            if (!outputPaneAvailable()) onReveal?.()
            openOutputInPane(summary.id, null, e.detail === 0)
          }}
        >
          <Icon icon={Files} size="xs" />
          <span className="run-meta-outputs-count">{outputCount}</span>
          <span className="run-meta-outputs-label">{outputCount === 1 ? 'file' : 'files'}</span>
          <span className="sr-only">; shows them beside the conversation</span>
        </button>
      )}
      {revising && (
        <button
          type="button"
          className="run-meta-item run-meta-revision"
          data-prio="5"
          data-testid="run-meta-revision"
          title={chipLabel(showHidden(revising.title))}
          onClick={(e) => {
            if (!outputPaneAvailable()) onReveal?.()
            openOutputInPane(summary.id, revising.outputId, e.detail === 0)
          }}
        >
          <Icon icon={Files} size="xs" />
          <span className="run-meta-revision-text">{chipLabel(showHidden(revising.title))}</span>
          <span className="sr-only">; shows it beside the conversation</span>
        </button>
      )}
      {sessions > 1 && (
        <span className="run-meta-item run-meta-sessions" data-prio="8" data-testid="run-meta-sessions" title="Figures cover every session of this conversation.">
          {sessions} sessions
        </span>
      )}
      {run.plan && progress && (
        <button
          type="button"
          className={`run-meta-item run-meta-steps ${run.plan.status}`}
          data-prio="5"
          data-testid="run-meta-steps"
          title={`Plan ${run.plan.status === 'active' ? 'in progress' : run.plan.status}: ${shortPrompt(run.plan.goal, 300)}. Click to open the plan.`}
          onClick={() => {
            onReveal?.()
            setSideTab('plan')
          }}
        >
          <Icon icon={ClipboardList} size="xs" />
          Plan: {stepsLabel(progress.done, progress.total)}
          {run.plan.status === 'done' && <span className="sr-only"> (plan done)</span>}
          {run.plan.status === 'blocked' && <span className="sr-only"> (plan blocked)</span>}
        </button>
      )}
      <StartedChip startedAt={summary.startedAt} live={live} />
      {auto.active && auto.count > 0 && (
        <span className="run-meta-item run-meta-auto" data-prio="9">
          {auto.count} of {auto.max} auto-continues
        </span>
      )}
      {summary.team === 'single' && !summary.quick && !isVirtualProjectId(summary.projectId) && (
        <span className="run-meta-item" data-prio="6" data-testid="run-meta-ask">
          Ask · one assistant
        </span>
      )}
      {planChip && (
        <span className="run-meta-item run-meta-planning" data-prio="6" data-testid="run-meta-planning" data-planning={summary.planning} title={`${PLANNING_LABEL[summary.planning ?? 'quick']}: ${PLANNING_HELP[summary.planning ?? 'quick']}`}>
          <Icon icon={ListChecks} size="xs" />
          {planChip}
        </span>
      )}
      {!list && (
      <span className="run-meta-more" data-more="">
        <Popover
          trigger={
            <>
              <Icon icon={Ellipsis} size="xs" />
              <span className="run-meta-more-count">{moreCount}</span>
            </>
          }
          triggerLabel={`${moreCount} more detail${moreCount === 1 ? '' : 's'} about this run`}
          triggerTitle="More about this run"
          triggerClassName="run-meta-more-btn"
          label="More about this run"
          role="group"
          placement="bottom-start"
          testId="run-meta-more-panel"
          triggerTestId="run-meta-more"
        >
          {({ close }) => (
            <ul className="run-meta-more-list">
              {/* The permission mode shows only its icon in a narrow line: its words are the first row, plain text. */}
              {(() => {
                // Read from the line as it is now, like the folded chips below: the mode can change while its chip keeps its size.
                const compact = lineRef.current?.querySelector<HTMLElement>('[data-compact="true"]')
                const mode = lineRef.current ? (compact ? (compact.getAttribute('title') ?? chipText(compact)) : null) : fold.mode
                return mode ? (
                  <li>
                    <span className="run-meta-more-text run-meta-more-mode" data-testid="run-meta-more-permission">
                      Permission mode. {mode}
                    </span>
                  </li>
                ) : null
              })()}
              {/* Read from the line as it is now: whatever is display:none is listed, even if the fold's state lags. */}
              {(lineRef.current ? foldedNow(lineRef.current) : fold.items).map((f) => (
                <li key={f.idx}>
                  {f.interactive ? (
                    <button
                      type="button"
                      className="run-meta-more-item"
                      data-testid={f.testId}
                      title={f.title}
                      onClick={() => {
                        close()
                        const target = lineRef.current?.children[f.idx] as HTMLElement | undefined
                        const btn = target?.tagName === 'BUTTON' ? target : target?.querySelector('button')
                        btn?.click()
                      }}
                    >
                      {f.label}
                      {f.srText && <span className="sr-only"> {f.srText}</span>}
                    </button>
                  ) : (
                    <span className="run-meta-more-text" title={f.title}>
                      {f.label}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Popover>
      </span>
      )}
    </div>
  )
}
