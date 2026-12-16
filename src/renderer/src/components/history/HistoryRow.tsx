import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactElement } from 'react'
import { useMemo, useRef } from 'react'
import { CalendarClock, ChevronDown, ChevronRight, Files } from 'lucide-react'
import type { RunSummary } from '@shared/types'
import { MenuButton, type ContextMenuControl } from '../ui/ContextMenu'
import { Button, buttonClass } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { Chip } from '../ui/Chip'
import type { CostInput } from '../../lib/cost'
import { costFigure } from '@shared/view/costFormat'
import { Status } from '../ui/Status'
import { OutcomeStrip } from '../charts/OutcomeStrip'
import { selectedProject, useAppStore } from '../../store/useAppStore'
import { runCostInput, sumCosts, formatDuration } from '../../lib/cost'
import { isOpenStatus, lastActivityAt, type ChainGroup } from '../../lib/runChains'
import { promptLine, runTag, shortPrompt } from '../../lib/runLabels'
import { displayRunName, isOrgChangeRun, runKindWord } from '../../lib/orgChange'
import { statusOfRun, statusText } from '../../lib/runStatus'
import { outputsCountLabel, outputsOfRuns } from '../../lib/outputs'
import { quickFolderLabel } from '../../lib/assistants'
import { agentsLabel, agentTally, branchFacts, chainFacts, mergeWord, resultLine, tallyText, type OutputsPhase } from '../../lib/runHistory'
import { useAgentStrip } from './useAgentStrip'
import { groupStatus } from './groupStatus'
import { openChainOutputs } from './openChainOutputs'
import { outcomeMarkOf, rowMetaText, statusState } from './historyView'

/** Untrusted prompt text in a tooltip is capped. */
const TIP_CHARS = 300
export const memberRowId = (runId: string): string => `history-member-${runId}`

/**
 * One conversation (a session chain) in a day group of the Runs table. The title button selects it (the detail card
 * shows it; double-click opens it), Open opens it on the Live tab, a chain of several sessions expands to list them.
 * The Menu key or Shift+F10 on the title or Open button opens the row's action menu. Names, prompts and errors are text.
 */
export function HistoryRow({
  group,
  indexes,
  viewed,
  selected,
  loop,
  isExpanded,
  onToggle,
  onSelect,
  onOpen,
  chat,
  outputsPhase,
  menu,
  fallbackFocus
}: {
  group: ChainGroup<RunSummary>
  indexes: Map<string, number>
  viewed: boolean
  selected: boolean
  /** The status dot may pulse or breathe; the page lets at most a dozen loop at once. */
  loop: boolean
  isExpanded: boolean
  onToggle: () => void
  onSelect: () => void
  onOpen: (id: string) => Promise<void>
  chat: boolean
  /** Whether the outputs index is loading or failed: the row then says so instead of showing no file count. */
  outputsPhase: OutputsPhase
  menu: ContextMenuControl<string>
  fallbackFocus: () => HTMLElement | null
}): ReactElement {
  const { first, newest, members } = group
  const liveNewest = useAppStore((s) => s.runs[newest.id])
  const proj = useAppStore(selectedProject)
  const status = groupStatus(liveNewest, newest, proj)
  const words = statusText(status)
  const sessions = members.length
  const last = lastActivityAt(newest)
  const open = isOpenStatus(newest.status)
  const tag = runTag(indexes.get(first.id))
  const cost = useMemo(() => sumCosts(members.map(runCostInput)), [members])
  const facts = useMemo(() => chainFacts(members), [members])
  const orgChange = isOrgChangeRun(first)
  const name = first.title || orgChange ? displayRunName(first) : promptLine(first.prompt)
  // What the conversation produced (docs/design/outputs.md section 12): every member run, from the loaded index.
  const outputCount = useAppStore((s) => (first.kind === 'work' && !first.quick ? outputsOfRuns(s.outputsByProject[first.projectId], members.map((m) => m.id)).length : 0))
  // A work run whose index is not here yet has an unknown file count, not zero.
  const filesUnknown = outputsPhase !== 'ready' && first.kind === 'work' && !first.quick && outputCount === 0
  const openOutputs = (): void => openChainOutputs(newest.id, onOpen)
  const onRowKeyDown = (e: ReactKeyboardEvent<HTMLElement>): void => {
    const btn = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-row-open], [data-row-title]') : null
    if (btn) menu.onKeyDown(e, group.key, { anchor: btn, invoker: btn, fallbackFocus })
  }
  const cellRef = useRef<HTMLTableCellElement>(null)
  const strip = useAgentStrip(newest, cellRef)
  const branch = useMemo(() => branchFacts(strip.agents), [strip.agents])
  const merge = open ? '' : mergeWord(branch)
  const tally = useMemo(() => agentTally(strip.agents.map((a) => a.state), 12), [strip.agents])
  const scheduled = members.find((m) => m.scheduleId)
  const baseResult = resultLine({ word: status.word, note: status.note, error: newest.error, pauseReason: newest.pauseReason, sessions })
  const result = merge ? `${baseResult} · ${merge}` : baseResult
  const metaText = rowMetaText(facts.agents, result, status.word)
  const kind = first.quick ? 'chat' : first.team === 'single' ? 'ask' : first.kind === 'work' ? 'work' : orgChange ? 'org-change' : first.kind
  return (
    <>
      <tr
        className={`hist-row${selected ? ' is-selected' : ''}`}
        data-testid="history-row"
        data-chain={group.key}
        data-sessions={sessions}
        onContextMenu={(e) => menu.onContextMenu(e, group.key, { fallbackFocus, invoker: e.currentTarget.querySelector<HTMLElement>('[data-testid=history-more]') ?? e.currentTarget.querySelector<HTMLElement>('[data-row-open]') ?? undefined })}
        onKeyDown={onRowKeyDown}
        onClick={(e) => {
          // A click anywhere on the row selects it; the controls inside keep their own jobs.
          if (!(e.target instanceof Element) || !e.target.closest('button, a, input, select')) onSelect()
        }}
      >
        <td className="hist-c-main">
          <div className="hist-main">
            {sessions > 1 && <IconButton icon={isExpanded ? ChevronDown : ChevronRight} size="sm" label={`Sessions of ${tag}`} expanded={isExpanded} controls={isExpanded ? members.map((m) => memberRowId(m.id)).join(' ') : undefined} onClick={onToggle} testId="history-sessions-toggle" />}
            <button
              type="button"
              className="hist-title"
              data-row-title=""
              data-testid="history-row-title"
              aria-current={selected ? 'true' : undefined}
              onClick={onSelect}
              onDoubleClick={() => void onOpen(newest.id)}
              title={`${shortPrompt(first.prompt, TIP_CHARS)}\n${status.note ?? ''}`.trim()}
            >
              <span className="ui-row-title">
                {tag} · {name}
              </span>
              <span className="ui-row-meta" title={newest.pauseReason ?? status.note}>
                <span data-testid="run-kind" data-kind={kind}>
                  {runKindWord(first)}
                </span>
                {metaText ? ` · ${metaText}` : ''}
              </span>
            </button>
          </div>
        </td>
        {chat && (
          <td className="hist-c-folder" data-testid="history-folder" title={first.quick?.scratch ? 'A private scratch folder' : first.quick?.folder}>
            {quickFolderLabel(first.quick)}
          </td>
        )}
        <td className="hist-c-tags">
          <span className="hist-tags">
            {scheduled && (
              <span data-testid="history-scheduled" title={scheduled.scheduleName ? `Started by the schedule ${scheduled.scheduleName}` : 'Started by a schedule'}>
                <Chip as="span" icon={CalendarClock}>
                  Scheduled
                </Chip>
              </span>
            )}
            {viewed && (
              <span title="This conversation is open on the Live tab">
                <Chip as="span" tone="accent">
                  Open in Live
                </Chip>
              </span>
            )}
            {filesUnknown && (
              <span className="hist-note" data-testid="history-files-unknown">
                {outputsPhase === 'loading' ? 'Checking files…' : 'Files not loaded'}
              </span>
            )}
            {outputCount > 0 && (
              <Button size="sm" variant="ghost" icon={Files} testId="history-outputs" ariaLabel={`Open ${outputCount} ${outputCount === 1 ? 'file' : 'files'} of ${tag}`} title="Open this conversation on its Outputs tab" onClick={openOutputs}>
                {outputsCountLabel(outputCount)}
              </Button>
            )}
            {/* The agent strip never moves: the status word beside it carries the live cue. */}
            <span ref={cellRef} className="hist-strip" data-motion-paused="">
              {strip.phase === 'ready' && tally.total > 0 && (
                <OutcomeStrip
                  marks={tally.marks.map(outcomeMarkOf)}
                  more={tally.more}
                  label={`Final state of ${agentsLabel(tally.total)}${members.length > 1 ? ' in the latest session' : ''}: ${tallyText(tally)}`}
                  testId="history-row-strip"
                />
              )}
              {strip.phase === 'loading' && (
                <span className="hist-note" data-testid="history-row-strip-loading">
                  Checking agents…
                </span>
              )}
              {strip.phase === 'failed' && (
                <span className="hist-note" data-testid="history-row-strip-failed">
                  Agents not loaded
                </span>
              )}
            </span>
          </span>
        </td>
        <td className="hist-c-status" title={newest.pauseReason ?? status.note} data-motion-paused={loop ? undefined : ''}>
          <Status state={statusState(status.tone)}>{status.word}</Status>
        </td>
        <td className="hist-c-time is-num" title={`Last activity ${new Date(last).toLocaleString()}`}>
          {facts.wallMs === null ? <Unknown what="Time" /> : formatDuration(facts.wallMs)}
        </td>
        <td className="hist-c-cost is-num">
          <CostText value={cost} />
        </td>
        <td className="hist-c-act">
          <span className="hist-act">
            <button type="button" className={buttonClass('ghost', 'sm')} data-row-open="" data-testid="history-row-open" onClick={() => void onOpen(newest.id)} title={open ? 'Open this live run' : 'Open this run'} aria-label={`Open ${tag}: ${words}`}>
              Open
            </button>
            <MenuButton control={menu} target={group.key} label={`More actions for ${tag}`} testId="history-more" fallbackFocus={fallbackFocus} />
          </span>
        </td>
      </tr>
      {isExpanded && members.map((m, i) => <MemberRow key={m.id} member={m} number={i + 1} chat={chat} onOpen={() => void onOpen(m.id)} />)}
    </>
  )
}

/** One session of an expanded chain: when it started, its prompt, status, cost and Open (which scrolls the feed to it). */
function MemberRow({ member, number, chat, onOpen }: { member: RunSummary; number: number; chat: boolean; onOpen: () => void }): ReactElement {
  const live = useAppStore((s) => s.runs[member.id])
  const proj = useAppStore(selectedProject)
  const status = statusOfRun(live ?? { summary: member }, proj, false)
  const started = new Date(member.startedAt)
  return (
    <tr className="hist-member motion-enter" style={{ '--i': Math.min(number - 1, 5) } as CSSProperties} id={memberRowId(member.id)} data-run={member.id} data-testid="history-member">
      <td className="hist-c-main">
        <span className="hist-member-main">
          <span className="ui-row-meta">Session {number}</span>
          <span className="hist-member-prompt" title={shortPrompt(member.prompt, TIP_CHARS)}>
            {promptLine(member.prompt)}
          </span>
        </span>
      </td>
      {chat && <td className="hist-c-folder" />}
      <td className="hist-c-tags" />
      <td className="hist-c-status" data-motion-paused="">
        <Status state={statusState(status.tone)}>{statusText(status)}</Status>
      </td>
      <td className="hist-c-time is-num" title={started.toLocaleString()}>
        {started.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      </td>
      <td className="hist-c-cost is-num">
        <CostText value={runCostInput(member)} />
      </td>
      <td className="hist-c-act">
        <span className="hist-act">
          <Button size="sm" variant="ghost" ariaLabel={`Open session ${number}`} onClick={onOpen} testId="history-member-open">
            Open
          </Button>
        </span>
      </td>
    </tr>
  )
}

/**
 * A cost in the one formatter's words (@shared/view/costFormat): "Not priced" when unknown (never $0), "$0.84+" for a
 * lower bound (read as "At least $0.84"), the source in the tooltip.
 */
export function CostText({ value }: { value: CostInput }): ReactElement {
  const f = costFigure(value)
  return (
    <span className={`hist-cost is-${f.kind}`} title={f.title || undefined}>
      {f.srText === f.text ? (
        f.text
      ) : (
        <>
          <span aria-hidden="true">{f.text}</span>
          <span className="sr-only">{f.srText}</span>
        </>
      )}
    </span>
  )
}

/** A figure the record does not hold: a dash on screen, the word for a screen reader. */
export function Unknown({ what }: { what?: string }): ReactElement {
  return (
    <span title="Not recorded for this run">
      <span aria-hidden="true">{'–'}</span>
      <span className="sr-only">{what ? `${what} unknown` : 'unknown'}</span>
    </span>
  )
}
