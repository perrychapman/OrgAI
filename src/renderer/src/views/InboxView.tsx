import { useViewMotion } from '../lib/useViewMotion'
import type { FocusEvent as ReactFocusEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactElement } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Bell, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import { isVirtualProjectId } from '@shared/types'
import { newRunDraftKey, isDraftEmpty, useAppStore } from '../store/useAppStore'
import { decisionFocus } from '../components/DecisionCard'
import { keys } from '../lib/keysHeld'
import { useNavButtons } from '../lib/useNavHistory'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { Icon } from '../components/ui/Icon'
import { iconButtonClass } from '../components/ui/IconButton'
import { TopBar } from '../components/ui/TopBar'
import InboxContext from '../components/inbox/InboxContext'
import InboxList from '../components/inbox/InboxList'
import InboxDetail from '../components/inbox/InboxDetail'
import { useInboxData } from '../components/inbox/useInboxData'
import { useNow } from '../components/dashboard/useDashboardData'
import {
  ENTER_DWELL_MS,
  FRESH_GUARD,
  NO_FILTERS,
  afterAnswerText,
  applyFilters,
  effectiveFilter,
  filterCounts,
  guardArrive,
  guardPress,
  guardRelease,
  guardReset,
  guardSwallows,
  hiddenWaitingCount,
  hiddenWaitingText,
  matchesQuery,
  nextAfterAnswer,
  projectOptions,
  replyPressAllowed,
  selectionText,
  stepSelection,
  type InboxFilters,
  type InboxItem
} from '../lib/inbox'
import '../styles/inbox.css'

/** Roles whose own widget owns the keys (J, K, arrows, Enter): the Inbox keys stay out of their way. */
const KEY_OWNER_ROLES = '[role="combobox"],[role="textbox"],[role="searchbox"],[role="menu"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="listbox"],[role="option"]'

/** True while the user types into a field (or a menu-like control owns the keys): the Inbox keys then stay out of the way. */
function typingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  return el.isContentEditable || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || !!el.closest(KEY_OWNER_ROLES)
}

/** True while a dialog is open anywhere (the Inbox never reacts to keys behind one). */
function dialogOpen(): boolean {
  return !!document.querySelector('[role="dialog"][aria-modal="true"],[role="alertdialog"],dialog[open]')
}

/** Moves focus to the one action of the shown message: its marked main action, the reply bar's primary button, else its first field or button. */
function focusMainAction(root: HTMLElement | null): boolean {
  const q = (sel: string): HTMLElement | null => root?.querySelector<HTMLElement>(sel) ?? null
  const el =
    q('.inbox-main') ??
    q('.msg-reply .btn.primary:not([disabled]):not([aria-disabled="true"])') ??
    q('.msg-body input:not([disabled]), .msg-body textarea:not([disabled]), .msg-body summary, .msg-body button:not([disabled])') ??
    q('.msg-reply button:not([disabled])')
  el?.focus()
  return !!el
}

/** The reply bar a click lands in, if any (the answer buttons of the open message). */
function inReplyBar(t: EventTarget | null): boolean {
  return t instanceof Element && !!t.closest('.msg-reply')
}

/**
 * Needs you (id and file names keep "inbox"; the rename is SPEC section 9 item 9), a message
 * client (docs/design/app-design-system/pages/Inbox.md): every decision waiting on the user across projects, the runs that
 * finished since the user last looked, and this session's answered decisions. The list is the single source of the
 * "waiting" number: the sidebar badge, the Needs-you popover and this page count the same decisions. The open message of a
 * waiting decision is the run view's own card drawn as a message, so an answer is made where the user sees everything the
 * card says and goes through the same calls.
 *
 * The key guarantee: no decision is answered by a key event that began before the card's action had focus. Enter on a row
 * only moves focus (fresh press, never a repeat); from then on Enter / Space are swallowed in the message pane until the
 * key that was down at that moment is released (and for a short dwell after that Enter), and a repeating keydown never
 * presses a reply button. After an answer focus goes to the next ROW, never to a card's action. The pointer has the same
 * guarantee: a press that began before the open message appeared, the second click of a double click, and a press in the
 * moment after a message replaced the answered one by itself never answer (`replyPressAllowed`); a row press on a list
 * that just changed order selects nothing (`rowPressAllowed`).
 */
export default function InboxView(): ReactElement {
  const now = useNow(30_000)
  const { waiting, finished, answered, answeredEntries, previews, hues, workingTeams, markRead, markAllRead } = useInboxData(now)
  const nav = useNavButtons()
  const setView = useAppStore((s) => s.setView)
  const jumpToDecision = useAppStore((s) => s.jumpToDecision)
  const focusRun = useAppStore((s) => s.focusRun)
  const [filters, setFilters] = useState<InboxFilters>(NO_FILTERS)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [live, setLive] = useState('')
  // Finished runs the user opened here: read (they leave the "to read" count) but kept in the list until the page closes,
  // so opening a message never pulls it from under the pointer (OPEN-QUESTIONS 22).
  const [keptRead, setKeptRead] = useState<InboxItem[]>([])
  const rootRef = useRef<HTMLDivElement>(null)
  const detailRef = useRef<HTMLElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const guard = useRef(FRESH_GUARD)

  // Say something to a screen reader; the same words twice in a row are spoken again (clear, then set on the next frame).
  const liveFrame = useRef(0)
  const announce = useCallback((text: string): void => {
    cancelAnimationFrame(liveFrame.current)
    setLive('')
    liveFrame.current = requestAnimationFrame(() => setLive(text))
  }, [])
  useEffect(() => () => cancelAnimationFrame(liveFrame.current), [])

  const finishedAll = useMemo(() => {
    const ids = new Set(finished.map((f) => f.id))
    return [...finished, ...keptRead.filter((k) => !ids.has(k.id))].sort((a, b) => b.at - a.at)
  }, [finished, keptRead])
  const readIds = useMemo(() => new Set(keptRead.map((k) => k.id)), [keptRead])
  const all = useMemo(() => [...waiting, ...finishedAll, ...answered], [waiting, finishedAll, answered])
  // A project filter whose project has nothing left falls back to every project.
  const projects = useMemo(() => projectOptions(all), [all])
  const project = filters.project !== 'all' && !projects.some((p) => p.id === filters.project) ? 'all' : filters.project
  const counts = useMemo(() => filterCounts(all, project), [all, project])
  const filter = effectiveFilter(filters.filter, counts)
  const viewMotion = useViewMotion(JSON.stringify([filters.filter, filters.project]))
  const effective = useMemo<InboxFilters>(() => ({ filter, project }), [filter, project])
  const order = useMemo(() => applyFilters(all, effective).filter((it) => matchesQuery(it, previews.get(it.id) ?? '', query)), [all, effective, previews, query])
  const ids = useMemo(() => order.map((i) => i.id), [order])
  const idsKey = ids.join('\u0000')
  const waitingIds = useMemo(() => new Set(waiting.map((w) => w.id)), [waiting])
  const hidden = useMemo(() => hiddenWaitingCount(waiting, new Set(ids)), [waiting, ids])

  // The selection follows the list: kept while present, else the next waiting item (answering lands on the next decision),
  // else the item that followed it. Adjusted while rendering, so no frame ever shows a message for an item that left.
  const [seenIds, setSeenIds] = useState<{ key: string; ids: string[] } | null>(null)
  const auto = useRef(false)
  const movedAt = useRef(0)
  if (seenIds === null || seenIds.key !== idsKey) {
    const next = nextAfterAnswer(seenIds?.ids ?? [], selected, ids, waitingIds)
    // The order changed under the pointer: a row press right now may land on a row the user did not aim at.
    if (seenIds !== null) movedAt.current = Date.now()
    setSeenIds({ key: idsKey, ids })
    if (next !== selected) {
      // The list moved the selection by itself (an answer, a filter): the next card must not take focus on its own, and
      // its reply bar waits a moment before a press counts.
      if (next !== null) decisionFocus.suppress = true
      auto.current = true
      setSelected(next)
    }
  }
  const item = order.find((i) => i.id === selected) ?? null
  const index = item ? order.indexOf(item) : -1

  // When the open message appeared, and whether the user picked it, for the pointer guard on its reply bar.
  const shown = useRef({ at: 0, auto: false })
  useLayoutEffect(() => {
    shown.current = { at: Date.now(), auto: auto.current }
    auto.current = false
  }, [item?.id])

  // What the page said last, to tell an answered item (gone from the data) from one only a filter hides.
  const last = useRef<{ selected: string | null; group: string | null; allIds: Set<string>; focusInside: boolean }>({ selected: null, group: null, allIds: new Set(), focusInside: false })
  useEffect(() => {
    const prev = last.current
    const stillThere = new Set(all.filter((i) => i.group !== 'answered').map((i) => i.id))
    const gone = prev.selected !== null && prev.allIds.has(prev.selected) && !stillThere.has(prev.selected)
    if (gone) {
      announce(afterAnswerText(item, index, order.length, waiting.length, prev.group === 'finished' ? 'Cleared' : 'Answered'))
      // The answered card took focus with it: land on the next ROW, never on a card's action (a key still held from the
      // answer, or a second press, must not reach the next request).
      if (prev.focusInside) {
        const nextId = item?.id
        requestAnimationFrame(() => {
          const a = document.activeElement
          if (a && a !== document.body && rootRef.current?.contains(a)) return
          const rows = listRef.current?.querySelectorAll<HTMLElement>('[data-testid=inbox-row]')
          const row = rows ? [...rows].find((r) => r.getAttribute('data-id') === nextId) : undefined
          if (row) row.focus()
          else rootRef.current?.querySelector<HTMLElement>('[data-testid=inbox-answer-order], .ui-top h1')?.focus()
        })
      }
    }
    last.current = { selected, group: item?.group ?? null, allIds: stillThere, focusInside: prev.focusInside }
    // Only the data and the selection matter here; `item`, `index` and the counts are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, selected])

  // Where focus is, as far as the page can tell (a removed element fires no blur that says where it went).
  useEffect(() => {
    const root = rootRef.current
    if (!root) return undefined
    const onIn = (): void => {
      last.current.focusInside = true
    }
    const onOut = (e: FocusEvent): void => {
      const to = e.relatedTarget as Node | null
      if (to && !root.contains(to)) last.current.focusInside = false
    }
    root.addEventListener('focusin', onIn)
    root.addEventListener('focusout', onOut)
    return () => {
      root.removeEventListener('focusin', onIn)
      root.removeEventListener('focusout', onOut)
    }
  }, [])

  // The decision card puts focus on its primary button when it appears; moving by the list keeps focus on the list.
  useState(() => {
    // Arriving on the Inbox keeps focus where the user put it (the sidebar), not on the first card's button.
    decisionFocus.suppress = true
    return null
  })
  useEffect(() => {
    decisionFocus.suppress = false
  }, [selected])
  // Arrival: focus goes to the list's first row (the heading when empty), so J, K and Enter work at once. Never taken from
  // someone typing, from a dialog, or from a place inside the Inbox. The Enter (or Space) that activated the nav row may
  // still be down: while it is, a fresh Enter on a row does nothing (its repeats are always swallowed). The hold ends at the
  // key-up of the opening key, not on a timer, so a deliberate Enter always works once the keys are up.
  const openerHeld = useRef(false)
  useEffect(() => {
    // The page title is the focus target when the list is empty (and after an answer with nothing left): focusable by
    // script only. F2's TopBar draws a plain h1; the shell adds tabindex only after Back / Forward.
    rootRef.current?.querySelector('.ui-top h1')?.setAttribute('tabindex', '-1')
    let release: (() => void) | undefined
    // A key released in another window never sends a keyup here (the tracker clears on blur and then never calls back).
    const onBlur = (): void => {
      openerHeld.current = false
    }
    window.addEventListener('blur', onBlur)
    const frame = requestAnimationFrame(() => {
      const a = document.activeElement
      if (a && a !== document.body && (rootRef.current?.contains(a) || typingTarget(a))) return
      if (dialogOpen()) return
      const rows = listRef.current?.querySelectorAll<HTMLElement>('[data-testid=inbox-row]')
      const row = rows ? ([...rows].find((r) => r.tabIndex === 0) ?? rows[0]) : undefined
      if (keys.held()) {
        openerHeld.current = true
        release = keys.whenReleased(() => {
          openerHeld.current = false
        })
      }
      if (row) row.focus()
      else rootRef.current?.querySelector<HTMLElement>('.ui-top h1')?.focus()
    })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('blur', onBlur)
      release?.()
    }
  }, [])

  // Opening an unread finished message marks it read (board m4); it stays listed, quiet, until the page closes.
  const openedRead = useCallback(
    (it: InboxItem | undefined): void => {
      if (!it || it.group !== 'finished' || !it.runId || readIds.has(it.id)) return
      setKeptRead((k) => [...k.filter((x) => x.id !== it.id), it])
      markRead(it.runId)
    },
    [markRead, readIds]
  )

  const choose = useCallback(
    (id: string | null): void => {
      if (!id) return
      if (id !== selected) decisionFocus.suppress = true
      setSelected(id)
      openedRead(order.find((i) => i.id === id))
    },
    [selected, order, openedRead]
  )

  // The row is already in the list (J / K / Esc only name rows that are drawn), so focus moves now. Waiting for the next
  // animation frame left a window, as long as the frame took to arrive (a busy or hidden window delivers it late), in which
  // the person's next key, an Enter on that row, ran first and was then undone by the late focus hand-back. Only a row that
  // is not drawn yet (the list is changing) waits one frame.
  const focusRow = useCallback((id: string): void => {
    const find = (): HTMLElement | undefined => [...(listRef.current?.querySelectorAll<HTMLElement>('[data-testid=inbox-row]') ?? [])].find((r) => r.getAttribute('data-id') === id)
    const go = (row: HTMLElement): void => {
      row.focus()
      row.scrollIntoView?.({ block: 'nearest' })
    }
    const now = find()
    if (now) {
      go(now)
      return
    }
    requestAnimationFrame(() => {
      const row = find()
      if (!row) return
      // A late hand-back never takes focus from where the person has gone since.
      const a = document.activeElement
      if (a && a !== document.body && !rootRef.current?.contains(a)) return
      go(row)
    })
  }, [])

  const move = useCallback(
    (delta: 1 | -1 | 'first' | 'last'): void => {
      const to = stepSelection(ids, selected, delta)
      if (!to || to === selected) return
      choose(to)
      // In the list the focused row is read out by itself; elsewhere (the pane bar, the page) the live region says where the selection went.
      if (listRef.current?.contains(document.activeElement)) focusRow(to)
      else {
        const at = ids.indexOf(to)
        const it = order[at]
        if (it) announce(selectionText(it, at, ids.length))
      }
    },
    [ids, selected, order, choose, focusRow, announce]
  )

  // "Answer in order": the oldest waiting item, shown, with focus on its main action.
  const answerInOrder = useCallback((): void => {
    const target = waiting.find((w) => ids.includes(w.id)) ?? waiting[0]
    if (!target) return
    if (!ids.includes(target.id)) {
      setFilters(NO_FILTERS)
      setQuery('')
    }
    setSelected(target.id)
    // Two frames: the card mounts (and takes focus itself unless it is already shown), then focus is set either way.
    requestAnimationFrame(() => requestAnimationFrame(() => focusMainAction(detailRef.current)))
  }, [waiting, ids])

  // Which guarded keys are down (capture phase, before anything else sees them), and a lost keyup when the window blurs.
  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      guard.current = guardPress(guard.current, e.key, e.repeat)
    }
    const up = (e: KeyboardEvent): void => {
      guard.current = guardRelease(guard.current, e.key)
    }
    const blur = (): void => {
      guard.current = guardReset()
    }
    document.addEventListener('keydown', down, true)
    document.addEventListener('keyup', up, true)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('keydown', down, true)
      document.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', blur)
    }
  }, [])
  // Focus came into the message pane from outside it: whatever key is down right now began earlier and may not press anything.
  const onDetailFocus = useCallback((e: ReactFocusEvent<HTMLElement>): void => {
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return
    guard.current = guardArrive(guard.current, Date.now())
  }, [])
  // Capture phase on the pane, so it runs before the card's buttons see the key: swallow a guarded Enter / Space.
  const onDetailKeyDown = useCallback((e: ReactKeyboardEvent<HTMLElement>): void => {
    // Plain Enter in a multi-line field is a new line, not a press.
    if (e.target instanceof HTMLTextAreaElement && !e.ctrlKey && !e.metaKey) return
    if (guardSwallows(guard.current, e.key, e.repeat, Date.now())) {
      e.preventDefault()
      e.stopPropagation()
    }
  }, [])
  // The pointer guard on the reply bar: a press that began before this message was shown, a double click's second click,
  // or a press just after the message replaced the answered one by itself, answers nothing.
  const pointerDownAt = useRef<number | null>(null)
  const onDetailPointerDown = useCallback((): void => {
    pointerDownAt.current = Date.now()
  }, [])
  const onDetailClick = useCallback((e: ReactMouseEvent<HTMLElement>): void => {
    // A keyboard activation (detail 0) is the key guard's business.
    if (e.detail === 0 || !inReplyBar(e.target)) return
    const ok = replyPressAllowed({ downAt: pointerDownAt.current, shownAt: shown.current.at, now: Date.now(), auto: shown.current.auto, detail: e.detail })
    if (!ok) {
      e.preventDefault()
      e.stopPropagation()
    }
  }, [])

  // J / K, arrows, Enter and Esc. Never while the user types, never with a modifier, from a dialog, or from outside the
  // Inbox (focus must be inside it or on the body). A held key (repeat) is ignored by every one of them.
  const keyState = useRef({ move, item })
  keyState.current = { move, item }
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      if (typingTarget(e.target)) return
      if (dialogOpen()) return
      const target = e.target instanceof Node ? e.target : null
      const onBody = target === document.body || target === document.documentElement
      if (!onBody && !(target && rootRef.current?.contains(target))) return
      const inList = !!target && !!listRef.current?.contains(target)
      const inDetail = !!target && !!detailRef.current?.contains(target)
      const k = e.key
      if (k === 'j' || k === 'J' || (inList && k === 'ArrowDown')) {
        if (inDetail) return
        e.preventDefault()
        if (e.repeat) return
        keyState.current.move(1)
      } else if (k === 'k' || k === 'K' || (inList && k === 'ArrowUp')) {
        if (inDetail) return
        e.preventDefault()
        if (e.repeat) return
        keyState.current.move(-1)
      } else if (inList && (k === 'Home' || k === 'End')) {
        e.preventDefault()
        if (e.repeat) return
        keyState.current.move(k === 'Home' ? 'first' : 'last')
      } else if (k === 'Enter' && (inList || onBody)) {
        // On a row Enter goes to the main action instead of pressing nothing, and only on a fresh press. The action
        // itself is not pressable until this Enter is released (see the guard), then it is a second, deliberate press.
        if (e.repeat) {
          if (inList) e.preventDefault()
          return
        }
        // The key that opened the Inbox from the sidebar is still down: it must not reach a row or a card.
        if (inList && openerHeld.current) {
          e.preventDefault()
          return
        }
        if (focusMainAction(detailRef.current)) {
          e.preventDefault()
          guard.current = guardArrive(guard.current, Date.now(), ENTER_DWELL_MS)
        }
      } else if (k === 'Escape' && inDetail) {
        // Back to the list. Esc never answers: a decline is always a visible button in the reply bar.
        const id = keyState.current.item?.id
        if (id && !e.repeat) {
          e.preventDefault()
          focusRow(id)
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [focusRow])

  const openRun = useCallback(
    (it: InboxItem): void => {
      if (it.kind === 'team' || !it.runId) return
      if (it.group === 'finished') {
        markRead(it.runId)
        void focusRun(it.projectId, it.runId)
      } else if (it.group === 'answered') {
        void focusRun(it.projectId, it.runId)
      } else {
        void jumpToDecision(it.projectId, it.runId, it.kind === 'plan' ? undefined : it.key)
      }
    },
    [markRead, focusRun, jumpToDecision]
  )
  const clear = useCallback(
    (it: InboxItem): void => {
      if (!it.runId) return
      markRead(it.runId)
      setKeptRead((k) => k.filter((x) => x.id !== it.id))
    },
    [markRead]
  )
  // "Open the files": the run with its Files side tab (the run's outputs).
  const openFiles = useCallback(
    (it: InboxItem): void => {
      if (!it.runId) return
      const runId = it.runId
      markRead(runId)
      void focusRun(it.projectId, runId).then(() => useAppStore.getState().openRunOutput(runId))
    },
    [markRead, focusRun]
  )
  // "Try again": opens New run on the same project with the failed run's task in the box (only when that box is empty).
  // It never starts a run: starting spends, so the user reads it and presses Start.
  const retryPrompt = useAppStore((s) => {
    if (item?.kind !== 'failed' || !item.runId || isVirtualProjectId(item.projectId) || !s.projects.some((p) => p.id === item.projectId)) return null
    const summary = s.runs[item.runId]?.summary ?? Object.values(s.historyByProject).flat().find((h) => h.id === item.runId)
    return summary?.prompt?.trim() ? summary.prompt : null
  })
  const tryAgain = useCallback(
    (it: InboxItem): void => {
      if (!it.runId || retryPrompt === null) return
      const st = useAppStore.getState()
      markRead(it.runId)
      if (st.selectedProjectId !== it.projectId) st.selectProject(it.projectId)
      const key = newRunDraftKey(it.projectId)
      if (isDraftEmpty(useAppStore.getState().composerDrafts[key])) useAppStore.getState().setComposerDraft(key, { text: retryPrompt, images: [] })
      useAppStore.getState().openDraft()
    },
    [markRead, retryPrompt]
  )

  const nothing = waiting.length === 0 && finished.length === 0 && keptRead.length === 0
  const showEmptyPage = nothing && !(filter === 'answered' && answered.length > 0)
  const listEmpty = order.length === 0
  const answeredEntry = item?.group === 'answered' ? answeredEntries.find((e) => e.item.id === item.id) : undefined
  const scope = `${effective.filter}|${effective.project}|${query.trim()}`
  const atFirst = index <= 0
  const atLast = index < 0 || index >= order.length - 1

  return (
    <div className="inbox-root" data-testid="inbox-view" ref={rootRef}>
      <TopBar title="Needs you" back={nav.back} forward={nav.forward} />
      <div className="inbox-scroll">
        <div className="ui-page is-full inbox-frame">
          <InboxContext
            waitingCount={waiting.length}
            finishedCount={finished.length}
            counts={counts}
            projects={projects}
            filters={effective}
            query={query}
            canMarkRead={finished.length > 0}
            onFilters={setFilters}
            onQuery={setQuery}
            onAnswerInOrder={answerInOrder}
            onMarkAllRead={() => {
              markAllRead()
              setKeptRead([])
            }}
          />
          {hidden > 0 && !showEmptyPage && (
            <p className="inbox-hidden" data-testid="inbox-hidden-waiting" role="status">
              {hiddenWaitingText(hidden)}{' '}
              <Button
                variant="link"
                size="sm"
                testId="inbox-show-all"
                onClick={() => {
                  setFilters(NO_FILTERS)
                  setQuery('')
                }}
              >
                Show everything
              </Button>
            </p>
          )}
          {showEmptyPage ? (
            <div className="inbox-nothing" data-testid="inbox-empty">
              <EmptyState
                icon={Bell}
                title="Nothing is waiting on you"
                description={workingTeams === 0 ? 'No team has a run going. Anything they need from you appears here.' : `${workingTeams} ${workingTeams === 1 ? 'team has' : 'teams have'} a run going. Anything they need from you appears here.`}
                actions={
                  <>
                    <Button variant="secondary" testId="inbox-see-running" onClick={() => setView('projects')}>
                      See what is running
                    </Button>
                    {answered.length > 0 && (
                      <Button variant="ghost" testId="inbox-show-answered" onClick={() => setFilters({ ...filters, filter: 'answered' })}>
                        Answered ({answered.length})
                      </Button>
                    )}
                  </>
                }
              />
            </div>
          ) : (
            <div className="inbox-layout">
              <section className="ui-card inbox-dock" aria-label="Messages">
                <div data-view-motion={viewMotion} className="inbox-dock-scroll" ref={listRef}>
                  <InboxList items={order} previews={previews} hues={hues} readIds={readIds} selectedId={selected} now={now} scope={scope} movedAt={movedAt.current} onSelect={(id) => choose(id)} />
                  {listEmpty && <p className="inbox-none">{waiting.length === 0 && filter === 'all' && !query.trim() ? 'Nothing is waiting on you.' : 'Nothing matches these filters.'}</p>}
                </div>
                <p className="inbox-hint" data-testid="inbox-keys">
                  <span>
                    <kbd className="kbd-hint">J</kbd> <kbd className="kbd-hint">K</kbd> move
                  </span>
                  <span>
                    <kbd className="kbd-hint">Enter</kbd> go to the main action
                  </span>
                  <span>
                    <kbd className="kbd-hint">Esc</kbd> back to the list
                  </span>
                </p>
              </section>
              <section
                className="ui-card inbox-dock inbox-read"
                aria-label="Message"
                ref={detailRef}
                onFocus={onDetailFocus}
                onKeyDownCapture={onDetailKeyDown}
                onPointerDownCapture={onDetailPointerDown}
                onClickCapture={onDetailClick}
                data-testid="inbox-detail-pane"
              >
                <div className="inbox-pv-bar">
                  {/* aria-disabled, not disabled: at an end focus stays on the button. A native disabled button drops focus
                      to the body, where Enter means "go to the main action", so paging with Enter would land on Allow once. */}
                  <button type="button" className={iconButtonClass('sm')} aria-label="Previous message" title="Previous message (K)" aria-disabled={atFirst ? 'true' : undefined} data-testid="inbox-prev" onClick={() => !atFirst && move(-1)}>
                    <Icon icon={ChevronLeft} size="sm" />
                  </button>
                  <button type="button" className={iconButtonClass('sm')} aria-label="Next message" title="Next message (J)" aria-disabled={atLast ? 'true' : undefined} data-testid="inbox-next" onClick={() => !atLast && move(1)}>
                    <Icon icon={ChevronRight} size="sm" />
                  </button>
                  <span className="inbox-pos" data-testid="inbox-position">
                    {index >= 0 ? `${index + 1} of ${order.length}` : `0 of ${order.length}`}
                  </span>
                  <span className="msg-spacer" />
                  {item && item.kind !== 'team' && item.runId && (
                    <Button variant="link" size="sm" testId="inbox-open-run" onClick={() => openRun(item)}>
                      <Icon icon={ExternalLink} size="xs" />
                      Open the run
                    </Button>
                  )}
                </div>
                {item ? (
                  <div key={item.id} className="inbox-mailpane motion-view">
                    <InboxDetail item={item} hue={hues.get(item.id)} answered={answeredEntry} onOpenRun={openRun} onClear={clear} onOpenFiles={openFiles} onTryAgain={retryPrompt !== null ? tryAgain : undefined} />
                  </div>
                ) : (
                  <p className="inbox-none">Pick an item to see it here.</p>
                )}
              </section>
            </div>
          )}
          <div className="sr-only" role="status" aria-live="polite" data-testid="inbox-live">
            {live}
          </div>
        </div>
      </div>
    </div>
  )
}
