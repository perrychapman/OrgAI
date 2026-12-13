import type { ReactElement } from 'react'
import { useEffect, useMemo, useRef } from 'react'
import { useAppStore } from '../../store/useAppStore'
import { projectKindOf } from '@shared/defaults'
import { Button } from '../ui/Button'
import { useArrivalSettle, useAttentionList, useRowExits, MoreLink, type RowMotion } from './AttentionSection'
import { HomeCard } from './DashboardContext'
import { NeedsRow, needsItemKey, useNewDecisionAnnouncer, type NeedsItem } from './NeedsInline'
import { useWaitingRuns } from './useDashboardData'
import { decisionLocationLabel } from '../../lib/chatPermissions'
import { openTeamFilesDecision, useTeamAttentionItems } from '../../lib/menuActions'
import { displayRunName } from '../../lib/orgChange'
import { waitingItems } from '../../lib/needsYou'
import { waitingOrder, type WaitingOrderFacts } from '../../lib/waitingOrder'
import { useBellCue } from '../../lib/useBellCue'
import type { SectionSpan } from '../../lib/dashboardLayout'

/** Spoken once when the last decision leaves while focus was in Needs you. */
export const NOTHING_ELSE_NEEDS_YOU = 'Nothing else needs you.'

/** The heading id of Needs you (Home and project homes). */
export const NEEDS_HEADING_ID = 'dash-h-needs'

/** What the order reads of a row: its kind, the start of its run (a team-files item has none) and its key. */
const orderFacts = (it: NeedsItem): WaitingOrderFacts => ({ key: needsItemKey(it), kind: it.kind, start: it.kind === 'team' ? 0 : it.run.summary.startedAt })

/**
 * Needs you (app redesign pages/Main.md "Needs you", Project.md and Engagement.md): the amber card, fixed, never hidden,
 * reordered or collapsed, and drawn only while a decision is open. Every open decision is a row, answerable in place
 * (Deny and Allow once, or the options of a short question; the rules are in NeedsInline.tsx and lib/needsInline.ts);
 * the rest open where they were asked. A row that arrives after the page settled rises and rings once and the count
 * pings; rows on screen never move for it (`waitingOrder` places only keys that are new). A decision row never takes
 * focus from a text field: rows appear without moving focus.
 *
 * `projectId` narrows it to one project (a project home): that project's runs and its team-files approvals, the same
 * data the top bar's "Needs you" chip counts.
 */
export function NeedsYouCard({
  cap,
  onAnnounce,
  projectId,
  span,
  arrive,
  fallbackFocus,
  testId = 'dash-needs-you',
  rowOpenTestId
}: {
  cap: number
  onAnnounce: (text: string) => void
  projectId?: string
  span: SectionSpan
  /** Arrival stagger index, or undefined when the page is not arriving. */
  arrive?: number
  /** Where focus goes when the last decision is answered while focus was in the card (a heading or the page sentence). */
  fallbackFocus: () => HTMLElement | null
  /** The card's test id (an engagement home keeps `eng-waiting`). */
  testId?: string
  /** Test id of each row's open button (an engagement home keeps `eng-review`, the jump to the decision). */
  rowOpenTestId?: string
}): ReactElement | null {
  const allWaiting = useWaitingRuns()
  const projects = useAppStore((s) => s.projects)
  const allTeamItems = useTeamAttentionItems()
  const jumpToDecision = useAppStore((s) => s.jumpToDecision)
  const setView = useAppStore((s) => s.setView)
  const waiting = useMemo(() => (projectId ? allWaiting.filter((r) => r.summary.projectId === projectId) : allWaiting), [allWaiting, projectId])
  const teamItems = useMemo(() => (projectId ? allTeamItems.filter((t) => t.projectId === projectId) : allTeamItems), [allTeamItems, projectId])
  // Every project's history is in: the first data load is over, and the baseline of seen decisions is taken then.
  const ready = useAppStore((s) => s.projects.length > 0 && s.projects.every((p) => p.id in s.historyByProject))
  // The order of the rows last shown. The rule (kind, run start, key) places only keys that are new, so an event on
  // another row never moves one under the pointer.
  const shownOrder = useRef<string[]>([])
  const items = useMemo<NeedsItem[]>(() => {
    const all: NeedsItem[] = [
      ...waiting.flatMap((run) =>
        waitingItems(run, projectKindOf(projects.find((p) => p.id === run.summary.projectId))).map((it): NeedsItem => ({ ...it, projectId: run.summary.projectId, run }))
      ),
      ...teamItems.map((t): NeedsItem => ({ kind: 'team', key: t.key, projectId: t.projectId, label: t.label, projectName: t.projectName }))
    ]
    const ordered = waitingOrder(all, orderFacts, shownOrder.current)
    shownOrder.current = ordered.map(needsItemKey)
    return ordered
  }, [waiting, projects, teamItems])
  const announced = useMemo(
    () => items.map((it) => ({ key: needsItemKey(it), project: it.kind === 'team' ? it.projectName : decisionLocationLabel(it.run.summary, projects), label: it.label })),
    [items, projects]
  )
  useNewDecisionAnnouncer(announced, ready, onAnnounce)
  // Arrival rule: rows present once the data is in (plus a beat for pending cards) are the baseline and never animate.
  const settled = useArrivalSettle(ready)
  const exits = useRowExits()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const sectionRef = useRef<HTMLElement>(null)
  const model = useAttentionList<NeedsItem>({ items, cap, itemKey: needsItemKey, arrive: settled, exits, headingRef, sectionRef })
  // The count is the number of open decisions (one per row); it pings once when it rises, never on mount.
  const cue = useBellCue(items.length, projectId ?? '')
  const { rows } = model

  // The last decision is answered: the card is drawn no more, so focus cannot stay in it. It moves to the fallback and the
  // live region says so once, only when focus was inside the card and nothing real holds it by then.
  const none = rows.length === 0
  const hadRows = useRef(false)
  const focusInside = useRef(false)
  const fallbackRef = useRef(fallbackFocus)
  fallbackRef.current = fallbackFocus
  useEffect(() => {
    const onIn = (e: FocusEvent): void => {
      focusInside.current = !!sectionRef.current?.contains(e.target as Node)
    }
    document.addEventListener('focusin', onIn)
    return () => document.removeEventListener('focusin', onIn)
  }, [])
  useEffect(() => {
    if (!none) {
      hadRows.current = true
      return undefined
    }
    if (!hadRows.current) return undefined
    hadRows.current = false
    if (!focusInside.current) return undefined
    focusInside.current = false
    const frame = requestAnimationFrame(() => {
      const active = document.activeElement
      if (!active || active === document.body || active === document.documentElement) {
        const target = fallbackRef.current()
        if (target) {
          if (!target.hasAttribute('tabindex')) target.tabIndex = -1
          target.focus({ preventScroll: true })
        }
      }
      onAnnounce(NOTHING_ELSE_NEEDS_YOU)
    })
    return () => cancelAnimationFrame(frame)
  }, [none, onAnnounce])

  if (none) return null

  return (
    <HomeCard
      title="Needs you"
      headingId={NEEDS_HEADING_ID}
      testId={testId}
      tone="needs"
      list
      span={span}
      arrive={arrive}
      count={items.length}
      countTestId="dash-needs-count"
      countPing={cue.ping}
      onCountPingEnd={cue.onPingEnd}
      sectionRef={sectionRef}
      headingRef={headingRef}
      action={
        <Button variant="link" size="sm" testId="dash-open-inbox" onClick={() => setView('inbox')}>
          Open all
        </Button>
      }
    >
      <ul className="ui-list hp-rows" ref={model.listRef} onFocus={model.onFocus} onBlur={model.onBlur}>
        {rows.map((r) => {
          const it = r.item
          const key = needsItemKey(it)
          const motion: RowMotion = r.leaving ? { arrived: false, index: 0, leaving: true } : (model.motionOf.get(key) as RowMotion)
          return (
            <NeedsRow
              key={key}
              item={it}
              motion={motion}
              onExpectExit={(on) => (on ? exits.mark([key]) : exits.unmark(key))}
              projectName={it.kind === 'team' ? it.projectName : decisionLocationLabel(it.run.summary, projects)}
              runName={it.kind === 'team' ? undefined : displayRunName(it.run.summary)}
              onAnnounce={onAnnounce}
              openTestId={rowOpenTestId}
              onOpen={() => (it.kind === 'team' ? openTeamFilesDecision(it.projectId) : void jumpToDecision(it.projectId, it.runId, it.kind === 'plan' ? undefined : it.key))}
            />
          )
        })}
      </ul>
      {model.hiddenCount > 0 && <MoreLink id={model.moreId} expanded={model.expanded} hidden={model.hiddenCount} onToggle={model.toggle} testId="dash-needs-more" />}
    </HomeCard>
  )
}
