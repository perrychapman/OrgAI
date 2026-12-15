// The output pane beside the chat (docs/design/outputs-viewer.md): an overlay over the right part of the run's stage
// (`.live-stage-overlay`), showing one output of the conversation with the mark-up strip and the marks bar. It never moves
// focus or scroll on an automatic open, never covers the composer, toolbar or decision tray (it lives inside the stage),
// and animates transform and opacity only (none under reduced motion).
import type { FocusEvent, KeyboardEvent, ReactElement } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, Minimize2, X } from 'lucide-react'
import type { RunOutput } from '@shared/types'
import { chainKeyOf, chainOf } from '../../../lib/runChains'
import { outputsOfRuns } from '../../../lib/outputs'
import { showsOutputsTab } from '../../../lib/runTabs'
import { overlayOwnsEscape } from '../../../lib/outputToolbar'
import { useReducedMotion } from '../../../lib/canvas'
import { AUTO_OPEN_STATUS, AUTO_OPEN_STATUS_TAKEOVER, PANE_WIDTH_KEY, inArrivalOrder, paneMode, staleText, paneWidth, paneWidthBounds, readSavedWidth } from '../../../lib/outputPane'
import { EMPTY_OUTPUT_PANE, useAppStore, useProjectSummaries } from '../../../store/useAppStore'
import { useFrameAnnounce } from '../../layout/frameAnnounce'
import { ResizeHandle } from '../../layout/ResizeHandle'
import { Icon } from '../../ui/Icon'
import OutputDetail, { confirmLeaveOutput, keepDraft } from '../OutputDetail'
import { stepKeyHandler } from '../OutputStepper'
import type { OutputDetailValue } from '../outputDetailContext'
import MarkTools from './MarkTools'
import PaneMarksBar from './PaneMarksBar'
import { SheetVersionNotice, type PaneStale } from './SheetVersionNotice'
import { useOutputPaneAutoOpen } from './useOutputPaneAutoOpen'
import '../../../styles/file-sheet.css'

type Phase = 'closed' | 'opening' | 'open' | 'closing'

/** The chain's outputs (newest first) and its pane state; shared by the pane and the toggle. */
function usePaneData(runId: string, projectId: string): { key: string; list: RunOutput[]; loaded: boolean; eligible: boolean } {
  const summaries = useProjectSummaries()
  const chainIds = useMemo(() => chainOf(summaries, runId).map((m) => m.id), [summaries, runId])
  const key = useMemo(() => chainKeyOf(summaries, runId), [summaries, runId])
  const all = useAppStore((s) => s.outputsByProject[projectId])
  const eligible = useAppStore((s) => showsOutputsTab(s.runs[runId]?.summary))
  const list = useMemo(() => outputsOfRuns(all, chainIds), [all, chainIds])
  return { key, list, loaded: all !== undefined, eligible }
}


/** Measures the stage (`.live-stage`) and the run body around a sentinel inside the overlay. */
function useStageSize(anchor: React.RefObject<HTMLElement | null>): { stage: number; body: number; el: HTMLElement | null } {
  const [size, setSize] = useState<{ stage: number; body: number; el: HTMLElement | null }>({ stage: 0, body: 0, el: null })
  useLayoutEffect(() => {
    const stage = anchor.current?.closest<HTMLElement>('.live-stage') ?? null
    const body = anchor.current?.closest<HTMLElement>('.live-split') ?? null
    if (!stage) return undefined
    const read = (): void => setSize({ stage: stage.clientWidth, body: body?.clientWidth ?? stage.clientWidth, el: stage })
    read()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(read)
    ro.observe(stage)
    if (body) ro.observe(body)
    return () => ro.disconnect()
  }, [anchor])
  return size
}

export default function OutputPane({ runId, projectId, onLayoutChange, onPeek }: { runId: string; projectId: string; onLayoutChange?: (layout: { mode: 'beside' | 'takeover'; width: number } | null) => void; onPeek?: (output: RunOutput, fresh: boolean) => void }): ReactElement | null {
  const [wide, setWide] = useState(false)
  const [marking, setMarking] = useState(false)
  const { key, list, loaded, eligible } = usePaneData(runId, projectId)
  const pane = useAppStore((s) => s.outputPaneByChain[key] ?? EMPTY_OUTPUT_PANE)
  const loadOutputs = useAppStore((s) => s.loadOutputs)
  const frameSay = useFrameAnnounce()
  const reduced = useReducedMotion()
  const anchor = useRef<HTMLSpanElement>(null)
  const root = useRef<HTMLElement>(null)
  const ctxRef = useRef<OutputDetailValue | null>(null)
  const focusAt = useRef(0)
  // The person has touched the pane (pointer, key, scroll or focus inside it) since it opened (M3): it is then never replaced
  // by itself; later arrivals only go to the "more files" strip.
  const touched = useRef(false)
  const opener = useRef<HTMLElement | null>(null)
  const { stage, el: stageEl } = useStageSize(anchor)
  const stageRef = useRef<HTMLElement | null>(null)
  stageRef.current = stageEl

  useEffect(() => {
    if (eligible && !loaded) void loadOutputs(projectId)
  }, [eligible, loaded, loadOutputs, projectId])

  // ---- the pane's one live region and its visible status line ----
  const [live, setLive] = useState('')
  const [status, setStatus] = useState('')
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const say = useCallback((text: string): void => {
    setStatus(text)
    // The visible line goes after a while (the live region has said it once); the next sentence replaces it anyway.
    if (statusTimer.current) clearTimeout(statusTimer.current)
    statusTimer.current = setTimeout(() => setStatus(''), 8000)
    // Cleared first so the same sentence twice is heard twice.
    setLive('')
    requestAnimationFrame(() => setLive(text))
  }, [])
  useEffect(
    () => () => {
      if (statusTimer.current) clearTimeout(statusTimer.current)
    },
    []
  )
  // Mark, tool and send sentences from inside the detail are spoken only: showing them would change the preview's height
  // and refit a drawing while the user marks it. The visible line is for the pane's own news (opened, updated, stale).
  const speak = useCallback((text: string): void => {
    setLive('')
    requestAnimationFrame(() => setLive(text))
  }, [])

  // ---- motion phases (open: transform + opacity from the right; close: shorter, eased in) ----
  const [phase, setPhase] = useState<Phase>(pane.open ? 'open' : 'closed')
  const [entered, setEntered] = useState(false)
  useEffect(() => {
    if (pane.open) {
      if (phase === 'closed' || phase === 'closing') touched.current = false
      if (phase === 'closed' || phase === 'closing') {
        setEntered(phase === 'closing')
        setPhase('opening')
      }
      return
    }
    if (phase === 'open' || phase === 'opening') setPhase(reduced ? 'closed' : 'closing')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.open])
  useEffect(() => {
    if (phase === 'opening') {
      if (reduced) {
        setPhase('open')
        return undefined
      }
      let a = 0
      let b = 0
      a = requestAnimationFrame(() => {
        b = requestAnimationFrame(() => setEntered(true))
      })
      const t = setTimeout(() => setPhase((p) => (p === 'opening' ? 'open' : p)), 400)
      return () => {
        cancelAnimationFrame(a)
        cancelAnimationFrame(b)
        clearTimeout(t)
      }
    }
    if (phase === 'closing') {
      if (reduced) {
        setPhase('closed')
        return undefined
      }
      const t = setTimeout(() => setPhase((p) => (p === 'closing' ? 'closed' : p)), 200)
      return () => clearTimeout(t)
    }
    return undefined
  }, [phase, reduced])
  const onTransitionEnd = (e: React.TransitionEvent<HTMLElement>): void => {
    if (e.target !== e.currentTarget || e.propertyName !== 'opacity') return
    setPhase((p) => (p === 'opening' ? 'open' : p === 'closing' ? 'closed' : p))
  }
  useEffect(() => {
    if (phase === 'closed') {
      ctxRef.current = null
      setStatus('')
      setLive('')
      setStale(null)
      setSwitched(0)
    }
  }, [phase])

  // Opened without a file (the RunMeta chip, the toggle on a fresh chain): the newest one.
  const shown = useMemo(() => (pane.shownId ? (list.find((o) => o.id === pane.shownId) ?? null) : (list[0] ?? null)), [list, pane.shownId])
  const mounted = phase !== 'closed'
  // The stepper and Alt+arrows walk the files in arrival order, oldest first (M4): "1 of 5" is the file made first.
  const ordered = useMemo(() => inArrivalOrder(list), [list])

  // ---- engagement (2.2): focus lately, a tool on, a draft or unsent marks, an older version, the editor ----
  const engaged = useCallback((): boolean => {
    if (touched.current) return true
    if (root.current?.contains(document.activeElement)) return true
    if (Date.now() - focusAt.current < 20_000) return true
    const c = ctxRef.current
    if (!c) return false
    if (c.regionTool !== 'off' || c.markMode !== 'select' || c.draft || !c.isCurrent || c.mode !== 'preview') return true
    return (c.notes ?? []).some((n) => n.version === c.version && n.status === 'open')
  }, [])
  // A new version of the shown output is held only while something would be lost by following it (5.4 "Unsent"): a
  // draft, open notes on the viewed version, or the editor. Focus or a tool alone follow it, so the version answering
  // the user's own "Ask the team" is shown.
  // Outputs this window asked the team to revise (pending requests, plus a short grace once the answer cleared them,
  // because the store drops the request in the same event that brings the version): their answer is always shown.
  const pendingIds = useAppStore((s) => Object.values(s.pendingRevisionsByRun).flat().map((p) => p.outputId).sort().join('|'))
  const askedUntil = useRef(new Map<string, number>())
  useEffect(() => {
    const now = new Set(pendingIds ? pendingIds.split('|') : [])
    for (const id of now) askedUntil.current.set(id, Number.POSITIVE_INFINITY)
    for (const [id, until] of askedUntil.current) if (!now.has(id) && until === Number.POSITIVE_INFINITY) askedUntil.current.set(id, Date.now() + 10_000)
  }, [pendingIds])
  const holdForMarks = useCallback((): boolean => {
    const c = ctxRef.current
    if (!c) return false
    if (c.draft || c.mode === 'edit') return true
    const asked = askedUntil.current.get(c.output.id)
    const pendingNow = Object.values(useAppStore.getState().pendingRevisionsByRun).some((list) => list.some((p) => p.outputId === c.output.id))
    if (pendingNow || (asked !== undefined && asked > Date.now())) return false
    return (c.notes ?? []).some((n) => n.version === c.version && n.status === 'open')
  }, [])

  // A pane that opened by itself belongs to the tab it opened beside: moving to another tab (Files, Agents, Plan ...) closes it
  // and gives the canvas back (walk M7), unless the person has worked in it. A pane the user opened (the toggle, a row's Show,
  // a transcript Show) stays: they chose it.
  const sideTab = useAppStore((s) => s.sideTabByRun[runId])
  const prevSideTab = useRef(sideTab)
  useEffect(() => {
    if (prevSideTab.current === sideTab) return
    prevSideTab.current = sideTab
    const st = useAppStore.getState()
    const cur = st.outputPaneByChain[key]
    if (cur?.open && cur.auto && !engaged()) st.closeOutputPane(runId, { by: 'system' })
  }, [sideTab, key, runId, engaged])

  // ---- the stale banner (5.4) ----
  const [stale, setStale] = useState<PaneStale | null>(null)
  useOutputPaneAutoOpen({
    runId,
    chainKey: key,
    list: loaded ? list : undefined,
    enabled: eligible,
    onPeek,
    engaged,
    holdsShown: () => holdForMarks(),
    onFilesTab: () => useAppStore.getState().sideTabByRun[runId] === 'outputs',
    openWouldMoveFocus: () => {
      if (modeRef.current !== 'takeover' || !stageRef.current) return false
      const a = document.activeElement
      return a instanceof HTMLElement && stageRef.current.contains(a) && !a.closest('.live-stage-overlay')
    },
    onStatus: (text) => say(text === AUTO_OPEN_STATUS && modeRef.current === 'takeover' ? AUTO_OPEN_STATUS_TAKEOVER : text)
  })
  // The detail holds the shown version itself when an agent version arrives while engaged (5.4); the banner follows.
  const onHeld = useCallback(
    (arrived: number, viewed: number): void => {
      setStale({ arrived, viewed })
      say(staleText(arrived, viewed))
    },
    [say]
  )

  // ---- leaving the conversation (or the project) with a draft keeps it as a note (5.5; never lost, never a dialog).
  // Keyed by the chain, not the run: a continuation of the same chain keeps the same detail and its draft. ----
  useEffect(() => {
    return () => {
      const c = ctxRef.current
      if (!c?.draft) return
      const d = c.draft
      void keepDraft(c.output, d.originVersion ?? c.version, d)
        .catch(() => frameSay?.('Could not keep the mark. Reopen the file to recover your draft.'))
    }
  }, [key, frameSay])

  // ---- an output removed while shown: close without closedByUser (5.7) ----
  useEffect(() => {
    if (!pane.open || !pane.shownId || !loaded || shown) return
    const inside = root.current?.contains(document.activeElement) ?? false
    useAppStore.getState().closeOutputPane(runId, { by: 'system' })
    frameSay?.('That file was removed.')
    if (inside) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid=side-tab-outputs], .live-drawer-toggle')?.focus({ preventScroll: true }))
  }, [pane.open, pane.shownId, loaded, shown, runId, frameSay])

  // ---- focus: only an explicit keyboard open moves it, to the heading (2.4). An open that happened before this mount
  // (coming back to the run, another chain) never moves focus: only a seq newer than the one seen at mount counts. ----
  const handledSeq = useRef(pane.seq)
  const seqChain = useRef(key)
  // The opener is recorded only when the pane goes from closed to open. A step inside an open pane (Next, Show in the strip)
  // is also an `openOutputPane` call, and the detail remounts for it, so focus is then on the page body: recording that
  // made Close return focus to the body (M7).
  const wasOpen = useRef(pane.open)
  useEffect(() => {
    if (!pane.open) wasOpen.current = false
  }, [pane.open])
  useEffect(() => {
    if (seqChain.current !== key) {
      seqChain.current = key
      handledSeq.current = pane.seq
      return
    }
    if (pane.seq <= handledSeq.current) return
    handledSeq.current = pane.seq
    if (!pane.open) return
    const opening = !wasOpen.current
    wasOpen.current = true
    if (!pane.auto && opening) {
      const a = document.activeElement
      opener.current = a instanceof HTMLElement && a !== document.body && a !== document.documentElement && !root.current?.contains(a) ? a : null
    } else if (pane.auto && opening) opener.current = null
    if (!pane.keyboard) return
    let a = 0
    let b = 0
    a = requestAnimationFrame(() => {
      b = requestAnimationFrame(() => {
        const current = useAppStore.getState().outputPaneByChain[key]
        if (!current?.open || current.seq !== pane.seq) return
        const h = root.current?.querySelector<HTMLElement>('[data-testid=output-pane-title], [data-testid=output-pane-empty-title]')
        h?.focus({ preventScroll: true })
      })
    })
    return () => {
      cancelAnimationFrame(a)
      cancelAnimationFrame(b)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane.seq, key])

  // ---- width and mode ----
  const [saved, setSaved] = useState<number | null>(() => (typeof localStorage === 'undefined' ? null : readSavedWidth(localStorage)))
  const mode = wide ? 'takeover' : paneMode(stage)
  const modeRef = useRef(mode)
  modeRef.current = mode
  const width = stage > 0 ? paneWidth(stage, saved) : 0
  const bounds = paneWidthBounds(stage)
  useEffect(() => {
    onLayoutChange?.(pane.open && eligible ? { mode, width: mode === 'takeover' ? stage : width } : null)
    return () => onLayoutChange?.(null)
  }, [pane.open, eligible, mode, stage, width, onLayoutChange])
  // Every beside pane can be resized (2026-12-10; it used to hide under 900 px of run body, which hid it at 1100x720).
  const showHandle = mode === 'beside'
  const saveWidth = (w: number | null): void => {
    setSaved(w)
    try {
      if (w === null) localStorage.removeItem(PANE_WIDTH_KEY)
      else localStorage.setItem(PANE_WIDTH_KEY, String(Math.round(w)))
    } catch {
      // Storage refused: the width lasts for this session.
    }
  }

  // ---- takeover: the covered stage content is inert and hidden from assistive tech (1.3) ----
  const takeover = mounted && mode === 'takeover'
  useEffect(() => {
    if (!takeover || !stageEl) return undefined
    const marked = new Set<Element>()
    // Focus inside what is about to be covered would fall to the page when it goes inert: move it to the pane's heading
    // instead (the one case where an opening moves focus; it would be lost otherwise) and say where it went.
    const active = document.activeElement
    if (active instanceof HTMLElement && stageEl.contains(active) && !active.closest('.live-stage-overlay')) {
      root.current?.querySelector<HTMLElement>('[data-testid=output-pane-title], [data-testid=output-pane-empty-title]')?.focus({ preventScroll: true })
      say('The file covers the canvas here. Focus moved to it. Press Escape to close it.')
    }
    const apply = (): void => {
      for (const child of Array.from(stageEl.children)) {
        if (child.classList.contains('live-stage-overlay') || marked.has(child)) continue
        child.setAttribute('inert', '')
        child.setAttribute('aria-hidden', 'true')
        child.setAttribute('data-output-pane-covered', 'true')
        marked.add(child)
      }
    }
    apply()
    const mo = new MutationObserver(apply)
    mo.observe(stageEl, { childList: true })
    return () => {
      mo.disconnect()
      for (const child of marked) {
        child.removeAttribute('inert')
        child.removeAttribute('aria-hidden')
        child.removeAttribute('data-output-pane-covered')
      }
    }
  }, [takeover, stageEl])

  // ---- closing and stepping ----
  const close = useCallback(
    async (spoken: boolean): Promise<void> => {
      if (!(await confirmLeaveOutput())) return
      const active = document.activeElement
      // Focus in the pane, or nowhere (a button press that took none, a card that just went away): the person's place goes
      // back to what opened the pane, else the toggle, else the Files tab (6.4). Focus in the composer or elsewhere stays.
      const lost = !active || active === document.body
      const inside = (root.current?.contains(active) ?? false) || lost
      // The target must be on screen and reachable: a stale opener (a Files row from an earlier open, now hidden or inert)
      // would take the call and leave focus to fall to the top of the page (M7). Focus moves while the pane is still mounted,
      // so the Close button is never what holds it when the pane goes.
      const usable = (el: Element | null | undefined): el is HTMLElement =>
        el instanceof HTMLElement && el !== document.body && el.isConnected && el.getClientRects().length > 0 && !el.closest('[inert], [hidden], [aria-hidden="true"]') && !(el instanceof HTMLButtonElement && el.disabled)
      const back = [opener.current, document.querySelector('[data-testid=side-tab-outputs]'), document.querySelector('.live-drawer-toggle')].find(usable) ?? null
      if (inside) back?.focus({ preventScroll: true })
      useAppStore.getState().closeOutputPane(runId, { by: 'user' })
      if (spoken) frameSay?.('Output pane closed.')
      if (!inside || !back) return
      // After the pane has gone, make sure nothing took focus back (the document, the first stop on the page).
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const now = document.activeElement
          if (useAppStore.getState().outputPaneByChain[key]?.open) return
          if (!now || now === document.body || now.classList.contains('skip-link') || !now.isConnected) back.focus({ preventScroll: true })
        })
      )
    },
    [runId, frameSay, key]
  )
  const [switched, setSwitched] = useState(0)
  const show = useCallback(
    async (id: string, keyboard: boolean, focusTab = false): Promise<void> => {
      if (id !== pane.shownId && !(await confirmLeaveOutput())) return
      setStale(null)
      // The detail (and the stepper in it) remounts for the new output: a pointer step keeps focus on the same button.
      const active = document.activeElement
      const keep = !keyboard && active instanceof HTMLElement && root.current?.contains(active) ? active.getAttribute('data-testid') : null
      useAppStore.getState().openOutputPane(runId, id, { by: 'user', keyboard })
      if (keep || focusTab) {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const now = document.activeElement
            if (now && now !== document.body && now.isConnected && !root.current?.contains(now)) return
            const selector = focusTab ? '[data-testid=file-sheet-tab][aria-selected=true]' : `[data-testid="${keep}"]`
            root.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
          })
        )
      }
    },
    [runId, pane.shownId]
  )
  const prevShown = useRef(pane.shownId)
  useEffect(() => {
    if (prevShown.current && pane.shownId && prevShown.current !== pane.shownId) setSwitched((n) => n + 1)
    prevShown.current = pane.shownId
  }, [pane.shownId])

  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    touched.current = true
    stepKeyHandler(ordered, pane.shownId, (to, kb) => void show(to, kb))(e)
    if (e.key !== 'Escape' || e.defaultPrevented) return
    const t = e.target as HTMLElement
    if (overlayOwnsEscape(t, (id) => document.getElementById(id)?.matches(':popover-open') ?? false)) return
    if (t.closest('input, textarea, select, [contenteditable=true]')) return
    const c = ctxRef.current
    e.preventDefault()
    if (marking) {
      void (async () => {
        if (c && !(await c.guard())) return
        c?.setRegionTool('off')
        c?.setMarkMode('select')
        setMarking(false)
        root.current?.querySelector<HTMLElement>('[data-testid=output-markup]')?.focus({ preventScroll: true })
      })()
      return
    }
    if (c && (c.regionTool !== 'off' || c.markMode !== 'select')) {
      c.setRegionTool('off')
      c.setMarkMode('select')
      say('Select on.')
      return
    }
    void close(true)
  }
  const onFocus = (_e: FocusEvent<HTMLElement>): void => {
    focusAt.current = Date.now()
    touched.current = true
  }
  // Pointer, wheel and scrollbar use inside the pane count as using it (M3; a scrollbar drag is a pointer press, a keyboard
  // scroll a key press; a scroll the app does itself, such as fitting a drawing, does not count). A pointer that only rests where the pane appeared does
  // not: a move needs real movement, and the browser's own synthetic move after a layout change has none.
  const touch = (): void => {
    touched.current = true
  }
  const onPointerMove = (e: React.PointerEvent<HTMLElement>): void => {
    if (e.isTrusted && (e.movementX !== 0 || e.movementY !== 0)) touched.current = true
  }

  // The anchor is always rendered (even for runs that make no outputs) so the stage is measured from the first mount
  // and a later switch to an eligible run never finds an unmeasured stage.
  const anchorEl = <span ref={anchor} className="output-pane-anchor" data-eligible={eligible ? 'true' : undefined} aria-hidden="true" />
  if (!eligible || !mounted) return anchorEl

  // The shared IconButton uses its label as the tooltip; Close needs "Close (Esc)" as the tooltip and "Close" as the name.
  const closeButton = (
    <button type="button" className="icon-btn size-sm output-pane-close" aria-label="Close" title="Close (Esc)" data-testid="output-pane-close" onClick={() => void close(true)}>
      <Icon icon={X} size="sm" />
    </button>
  )

  return (
    <>
      {anchorEl}
      <section
        ref={root}
        className="output-pane"
        data-testid="output-pane"
        data-state={phase}
        data-entered={phase === 'opening' && entered ? 'true' : undefined}
        data-mode={mode}
        data-auto={pane.auto ? 'true' : 'false'}
        data-kind={shown?.kind}
        data-output-id={shown?.id}
        role="region"
        aria-label={shown ? `File: ${shown.title}` : 'Output'}
        style={{ width: mode === 'beside' && width > 0 ? `${width}px` : undefined }}
        onKeyDown={onKeyDown}
        onFocusCapture={onFocus}
        onPointerDownCapture={touch}
        onPointerMove={onPointerMove}
        onWheelCapture={touch}
        onTransitionEnd={onTransitionEnd}
      >
        {showHandle && (
          <ResizeHandle
            label="Resize the file pane"
            value={width}
            min={bounds.min}
            max={bounds.max}
            edge="start"
            testId="output-pane-resize"
            onChange={(w) => saveWidth(w)}
            onReset={() => saveWidth(null)}
          />
        )}
        {shown ? (
          <div className="output-pane-body" data-testid="output-pane-body" data-switched={switched > 0 ? 'true' : undefined} key={shown.id}>
            <OutputDetail
              output={shown}
              surface="pane"
              autoFocus={false}
              announceTo={speak}
              holdOnUpdate={holdForMarks}
              onHeld={onHeld}
              onContext={(v) => {
                ctxRef.current = v
              }}
              onNotice={say}
              pane={{
                headEnd: closeButton,
                larger: <button type="button" className="icon-btn size-sm" data-testid="output-pane-expand" aria-label={wide ? 'Restore file size' : 'Larger'} aria-pressed={mode === 'takeover'} disabled={paneMode(stage) === 'takeover'} onClick={() => setWide((value) => !value)}><Icon icon={wide ? Minimize2 : Maximize2} size="sm" /></button>,
                tabs: ordered.length > 1 ? <div className="file-sheet-tabs" role="tablist" aria-label="Files">
                  {ordered.map((item, index) => {
                    const unread = pane.newIds.includes(item.id)
                    return <button key={item.id} type="button" role="tab" className="btn ghost sm" data-testid="file-sheet-tab"
                      data-output-id={item.id} data-unread={unread || undefined} aria-selected={item.id === shown.id} tabIndex={item.id === shown.id ? 0 : -1}
                      onClick={() => void show(item.id, false, true)}
                      onKeyDown={(event) => {
                        const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
                        if (!direction && event.key !== 'Home' && event.key !== 'End') return
                        event.preventDefault()
                        const next = event.key === 'Home' ? 0 : event.key === 'End' ? ordered.length - 1 : (index + direction + ordered.length) % ordered.length
                        void show(ordered[next].id, false, true)
                      }}>
                      {item.title}{unread && <><span className="file-sheet-unread" aria-hidden="true" /><span className="sr-only">New</span></>}
                    </button>
                  })}
                </div> : undefined,
                markTools: <MarkTools />,
                marking,
                versionNotice: stale ? <SheetVersionNotice stale={stale} onShow={async () => {
                  const c = ctxRef.current
                  if (c && !(await c.guard())) return false
                  c?.setVersion(null)
                  setStale(null)
                  return true
                }} onStay={() => setStale(null)} /> : /^Updated to version /.test(status) ? <span className="output-sheet-updated">{status.replace('version ', 'v').replace(/\.$/, '')}</span> : undefined,
                footer: <PaneMarksBar runId={runId} marking={marking} onMarkingChange={setMarking} />
              }}
            />
          </div>
        ) : (
          <div className="output-pane-empty" data-testid="output-pane-empty">
            <div className="output-pane-empty-head">
              <h3 className="output-detail-heading" tabIndex={-1} data-testid="output-pane-empty-title">
                Files
              </h3>
              {closeButton}
            </div>
            <p>No files yet. When the team makes one, it opens here.</p>
          </div>
        )}
        <p className="sr-only" role="status" data-testid="output-pane-live">
          {live}
        </p>
        {status && <p className="sr-only" data-testid="output-pane-status">{status}</p>}
      </section>
    </>
  )
}
