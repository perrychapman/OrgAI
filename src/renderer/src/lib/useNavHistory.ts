import { useEffect, useSyncExternalStore } from 'react'
import { isVirtualProjectId } from '@shared/types'
import { chainOf } from '@shared/view/runChains'
import type { RunSummary } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { assistantLabel } from './assistants'
import { canStep, currentPlace, emptyStack, moveAnnouncement, navKeyDirection, navMouseDirection, placeLabel, placeOf, push, reachedPlace, recordKind, replaceCurrent, step } from './navHistory'
import type { NavDir, NavStack, Place } from './navHistory'
import { currentPlatform, isMacPlatform } from './platform'
import { runIndexMap, runTag } from './runLabels'

/**
 * Back / forward history runtime (docs/design/app-design-system/pages/Shell.md section 4): one in-memory stack per window,
 * one store subscriber that records a place once it has settled, the move (applies a place through existing store
 * actions only: it never sends, spends, reopens a closed run or sets a decision focus), the keys and the mouse buttons.
 * The pure parts are lib/navHistory.ts.
 */

/** A place is recorded after the state has been quiet this long, so a multi-step action records one place. */
export const NAV_SETTLE_MS = 220
/** A Live view that has no run yet (the workspace is still settling) waits at most this long before it is recorded. */
const TRANSIENT_MAX_MS = 1500

type AppState = ReturnType<typeof useAppStore.getState>

let stack: NavStack = emptyStack()
let seen: Place | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let pendingSince = 0
let moving = false
let moveToken = 0
let moveUntil = 0
let installs = 0
let teardown: (() => void) | null = null

/* ---------- external state for hooks ---------- */

interface NavSnapshot {
  canBack: boolean
  canForward: boolean
}
let snapshot: NavSnapshot = { canBack: false, canForward: false }
let announcement = ''
let announceSeq = 0
let ownButtons = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const l of listeners) l()
}
function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

/* ---------- reading the store ---------- */

function summariesOf(s: AppState, projectId: string): RunSummary[] {
  const byId = new Map<string, RunSummary>()
  for (const h of s.historyByProject[projectId] ?? []) byId.set(h.id, h)
  for (const r of Object.values(s.runs)) if (r.summary.projectId === projectId) byId.set(r.summary.id, r.summary)
  return [...byId.values()]
}

function sameChainIn(s: AppState, projectId: string | null): (a: string, b: string) => boolean {
  if (!projectId) return () => false
  return (a, b) => chainOf(summariesOf(s, projectId), a).some((m) => m.id === b)
}

/** A place can be shown again: its project exists, and a run is still open in its tab (closed or unknown runs are skipped). */
export function isUsable(p: Place, s: AppState): boolean {
  if (p.projectId === null) return true
  if (!isVirtualProjectId(p.projectId) && !s.projects.some((x) => x.id === p.projectId)) return false
  if (p.view === 'run' && !p.draft && p.runId) return !!s.runs[p.runId] && !s.dismissedRuns[p.runId]
  return true
}

function lookupFor(s: AppState): Parameters<typeof placeLabel>[1] {
  return {
    projectName: (id) => (isVirtualProjectId(id) ? assistantLabel(id) : s.projects.find((p) => p.id === id)?.name),
    runTag: (runId) => {
      const run = s.runs[runId]
      const projectId = run?.summary.projectId
      if (!run || !projectId) return undefined
      const all = summariesOf(s, projectId)
      const first = chainOf(all, runId)[0] ?? run.summary
      const index = runIndexMap(all).get(first.id)
      return index ? runTag(index) : undefined
    }
  }
}

function refreshSnapshot(): void {
  const s = useAppStore.getState()
  const usable = (p: Place): boolean => isUsable(p, s)
  const next = { canBack: canStep(stack, -1, usable), canForward: canStep(stack, 1, usable) }
  if (next.canBack === snapshot.canBack && next.canForward === snapshot.canForward) return
  snapshot = next
  emit()
}

/* ---------- recording ---------- */

function record(p: Place): void {
  const s = useAppStore.getState()
  const kind = recordKind(currentPlace(stack), p, { inMoveWindow: Date.now() < moveUntil, sameChain: sameChainIn(s, p.projectId) })
  if (kind === 'push') stack = push(stack, p)
  else if (kind === 'replace') stack = replaceCurrent(stack, p)
  refreshSnapshot()
}

function settle(): void {
  timer = undefined
  if (moving) {
    timer = setTimeout(settle, NAV_SETTLE_MS)
    return
  }
  const p = placeOf(useAppStore.getState())
  const transient = p.view === 'run' && !p.draft && !p.runId && p.projectId !== null
  if (transient && Date.now() - pendingSince < TRANSIENT_MAX_MS) {
    timer = setTimeout(settle, NAV_SETTLE_MS)
    return
  }
  pendingSince = 0
  record(p)
}

function schedule(): void {
  if (!pendingSince) pendingSince = Date.now()
  if (timer !== undefined) clearTimeout(timer)
  timer = setTimeout(settle, NAV_SETTLE_MS)
}

/** Records a place that is waiting for its settle window right now (a move must start from where the user is). */
function flush(): void {
  if (timer === undefined) return
  clearTimeout(timer)
  timer = undefined
  pendingSince = 0
  record(placeOf(useAppStore.getState()))
}

let lastRefs: { dismissed: unknown; projects: unknown } = { dismissed: null, projects: null }

function onStoreChange(s: AppState): void {
  const p = placeOf(s)
  if (!seen || !(p.view === seen.view && p.projectId === seen.projectId && p.runId === seen.runId && p.draft === seen.draft && p.settingsPane === seen.settingsPane)) {
    seen = p
    schedule()
  }
  if (s.dismissedRuns !== lastRefs.dismissed || s.projects !== lastRefs.projects) {
    lastRefs = { dismissed: s.dismissedRuns, projects: s.projects }
    refreshSnapshot()
  }
}

/* ---------- applying a place ---------- */

function applyActions(place: Place, projectChanged: boolean): Promise<void> {
  const st = useAppStore.getState()
  if (place.projectId === null) {
    st.setView(place.view)
    return Promise.resolve()
  }
  if (projectChanged) st.selectProject(place.projectId)
  if (place.view === 'run') {
    if (place.draft) {
      st.openDraft()
      return Promise.resolve()
    }
    if (place.runId) {
      if (!isUsable(place, useAppStore.getState())) return Promise.resolve()
      return st.openRun(place.runId)
    }
    st.setView('run')
    return Promise.resolve()
  }
  if (place.view === 'settings') {
    if (place.settingsPane) st.setProjectSettingsPane(place.projectId, place.settingsPane)
    st.setView('settings')
    return Promise.resolve()
  }
  // Set after the selection, as openProjectHome does, so the workspace settling the selection starts keeps the tab.
  st.setView(place.view)
  return Promise.resolve()
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Shows the place, then checks twice that the workspace settling a project switch did not move the page on. */
async function applyPlace(place: Place, token: number): Promise<void> {
  const before = useAppStore.getState()
  const changed = place.projectId !== null && before.selectedProjectId !== place.projectId
  try {
    await applyActions(place, changed)
    if (place.projectId === null) return
    for (let i = 0; i < 3; i++) {
      await useAppStore.getState().ensureWorkspace()
      await wait(60)
      if (token !== moveToken) return
      const s = useAppStore.getState()
      if (reachedPlace(placeOf(s), place, sameChainIn(s, place.projectId))) return
      if (s.selectedProjectId !== place.projectId) return
      await applyActions(place, false)
    }
  } catch {
    // A failed load leaves the page where it is; the move is not retried.
  }
}

/** The page's heading: where focus lands after a move. */
export function focusPageHeading(): void {
  const h = document.querySelector<HTMLElement>('main h1')
  if (!h) return
  if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1')
  h.focus({ preventScroll: true })
}

/** When the last move began, and when the user last pressed a pointer or typed (capture listeners in `install`). */
let moveStartedAt = 0
let lastUserTouch = 0

/** A page that swaps its heading once its data has loaded (App settings) drops the focused h1; look again this late. */
const REFOCUS_MS = 400

function focusAfterMove(via: 'button' | 'key', token: number): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      // A text field the user clicked into or typed in after the move began keeps its focus: a move never takes focus
      // from a field the user is typing in. A page's own autofocus (the Live composer) does not count, so a second
      // Alt+Left still works from the heading.
      if (typingIn(document.activeElement) && lastUserTouch > moveStartedAt) return
      if (via === 'button') {
        const a = document.activeElement
        if (a instanceof HTMLButtonElement && a.isConnected && !a.disabled && a.matches('[data-testid=nav-back], [data-testid=nav-forward], [data-testid=topbar-back], [data-testid=topbar-forward]')) return
      }
      focusPageHeading()
      // Only when focus fell to the body (its element left the page) and no later move started: never takes focus from
      // something the user moved to.
      setTimeout(() => {
        if (token !== moveToken) return
        const a = document.activeElement
        if (a === null || a === document.body) focusPageHeading()
      }, REFOCUS_MS)
    })
  })
}

function move(dir: NavDir, via: 'button' | 'key'): void {
  flush()
  const s = useAppStore.getState()
  const r = step(stack, dir, (p) => isUsable(p, s))
  if (!r) return
  stack = r.stack
  moveToken += 1
  moveStartedAt = performance.now()
  const token = moveToken
  moving = true
  moveUntil = Number.POSITIVE_INFINITY
  announceSeq += 1
  announcement = moveAnnouncement(dir, placeLabel(r.place, lookupFor(s)), r.skipped) + (announceSeq % 2 === 0 ? ' ' : '')
  refreshSnapshot()
  emit()
  void applyPlace(r.place, token).finally(() => {
    if (token !== moveToken) return
    moving = false
    moveUntil = Date.now() + NAV_SETTLE_MS * 3
    seen = placeOf(useAppStore.getState())
    schedule()
    refreshSnapshot()
    focusAfterMove(via, token)
  })
}

/** Go to the previous place still open. A no-op with nothing behind. */
export function navBack(via: 'button' | 'key' = 'button'): void {
  move(-1, via)
}

/** Go to the next place still open. A no-op with nothing ahead. */
export function navForward(via: 'button' | 'key' = 'button'): void {
  move(1, via)
}

/* ---------- keys and mouse ---------- */

const TYPING = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'

/**
 * Whether a modal, menu or alert dialog element is on screen. F2's Popover keeps its panel (with its role) mounted while
 * closed, hidden by the popover attribute, so a mounted role alone must not count: an always-mounted closed menu (the run
 * view's canvas theme menu) would otherwise switch the keys off on that whole page.
 */
function shown(el: Element): boolean {
  if (el.hasAttribute('popover')) {
    try {
      return el.matches(':popover-open')
    } catch {
      return true
    }
  }
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ visibilityProperty: true })
  return el.getClientRects().length > 0
}

/** A text field or rich-text editor. */
function typingIn(el: Element | null): boolean {
  return el instanceof HTMLElement && (el.isContentEditable || !!el.closest(TYPING))
}

/** True while the user types in a field, or something modal, a menu or a drag owns the keys. */
function ignored(target: EventTarget | null): boolean {
  if (typingIn(target instanceof Element ? target : null)) return true
  if (document.querySelector('dialog[open]')) return true
  if ([...document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"], [role="menu"]')].some(shown)) return true
  try {
    // An open popover (a menu, a picker) owns the keys; a hover tooltip does not.
    if (document.querySelector('[popover]:popover-open:not([role="tooltip"])')) return true
  } catch {
    // :popover-open is not supported: the shown-menu check above still covers context menus.
  }
  if (document.querySelector('#sidebar[data-dragging], [data-dragging]')) return true
  return false
}

function install(): () => void {
  const mac = isMacPlatform(currentPlatform())
  const onKey = (e: KeyboardEvent): void => {
    if (e.defaultPrevented) return
    const dir = navKeyDirection(e, mac)
    if (dir === null || ignored(e.target)) return
    e.preventDefault()
    if (dir < 0) navBack('key')
    else navForward('key')
  }
  const onMouse = (e: MouseEvent): void => {
    const dir = navMouseDirection(e.button)
    if (dir === null || ignored(e.target)) return
    e.preventDefault()
    if (dir < 0) navBack('key')
    else navForward('key')
  }
  const onTouch = (): void => {
    lastUserTouch = performance.now()
  }
  window.addEventListener('keydown', onKey)
  window.addEventListener('mouseup', onMouse)
  window.addEventListener('pointerdown', onTouch, true)
  window.addEventListener('input', onTouch, true)
  const unsubscribe = useAppStore.subscribe(onStoreChange)
  // The first settled place after launch is the first entry.
  onStoreChange(useAppStore.getState())
  return () => {
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('mouseup', onMouse)
    window.removeEventListener('pointerdown', onTouch, true)
    window.removeEventListener('input', onTouch, true)
    unsubscribe()
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }
}

/** Install the recorder, Alt+Left / Alt+Right (and Cmd+[ / Cmd+] on a Mac) and the mouse back / forward buttons. Once, in App. */
export function useNavKeys(): void {
  useEffect(() => {
    installs += 1
    if (installs === 1) teardown = install()
    return () => {
      installs -= 1
      if (installs === 0) {
        teardown?.()
        teardown = null
      }
    }
  }, [])
}

/* ---------- hooks ---------- */

/** Whether Back and Forward have somewhere usable to go. Stable between changes. */
export function useNavState(): NavSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot)
}

/**
 * Back and Forward for a page that draws F2's `<TopBar>` itself: `<TopBar title="Usage" {...useNavButtons()} />`.
 * Calling it also tells App not to draw its interim history buttons over the page's legacy header.
 */
export function useNavButtons(): NavButtons {
  const props = useNavButtonProps()
  useEffect(() => {
    ownButtons += 1
    emit()
    return () => {
      ownButtons -= 1
      emit()
    }
  }, [])
  return props
}

export interface NavButtons {
  back: { onClick: () => void; disabled: boolean; title: string; keys: string }
  forward: { onClick: () => void; disabled: boolean; title: string; keys: string }
}

/** `aria-keyshortcuts` values: Alt+Arrow everywhere, plus Cmd+[ / Cmd+] on a Mac. */
export function navKeyShortcuts(mac: boolean): { back: string; forward: string } {
  return mac
    ? { back: 'Alt+ArrowLeft Meta+BracketLeft', forward: 'Alt+ArrowRight Meta+BracketRight' }
    : { back: 'Alt+ArrowLeft', forward: 'Alt+ArrowRight' }
}

/** Tooltips naming the platform's keys: Alt+Left / Alt+Right, and Cmd+[ / Cmd+] on a Mac (Alt+Arrow works there too). */
export function navTitles(mac: boolean): { back: string; forward: string } {
  return mac ? { back: 'Back (Cmd+[)', forward: 'Forward (Cmd+])' } : { back: 'Back (Alt+Left)', forward: 'Forward (Alt+Right)' }
}

/** The same props without registering: for App's own project top bar and its interim buttons. Pages use `useNavButtons`. */
export function useNavButtonProps(): NavButtons {
  const { canBack, canForward } = useNavState()
  const mac = isMacPlatform(currentPlatform())
  const titles = navTitles(mac)
  const keys = navKeyShortcuts(mac)
  return {
    back: { onClick: () => navBack('button'), disabled: !canBack, title: titles.back, keys: keys.back },
    forward: { onClick: () => navForward('button'), disabled: !canForward, title: titles.forward, keys: keys.forward }
  }
}

/** True while some mounted page draws its own history buttons (App then skips the interim ones). */
export function useDrawsOwnHistory(): boolean {
  return useSyncExternalStore(subscribe, () => ownButtons > 0, () => false)
}

/** The live-region text for the last move; a repeated sentence still changes (a trailing no-break space on every other move). */
export function useNavAnnouncement(): string {
  return useSyncExternalStore(subscribe, () => announcement, () => '')
}
