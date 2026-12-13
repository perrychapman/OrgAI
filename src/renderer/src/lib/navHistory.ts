import type { View } from '../store/useAppStore'

/**
 * Back / forward history (docs/design/app-design-system/pages/Shell.md section 4). Pure: a stack of places with a cursor.
 * The runtime (store subscriber, applying a place, keys, mouse) is lib/useNavHistory.ts.
 */

/** Where the user is: the page, the project, the project tab, the viewed run or the New run page, the settings pane. */
export interface Place {
  view: View
  /** null on the app-level views. Chat and the helpers are virtual project ids. */
  projectId: string | null
  /** Only on the Live view, and never together with `draft`. */
  runId: string | null
  /** Only on the Live view: the New run page. */
  draft: boolean
  /** The project settings pane, only on the Settings tab. */
  settingsPane: string | null
}

export interface NavStack {
  places: Place[]
  cursor: number
}

export type NavDir = -1 | 1

/** At most this many places are kept; the oldest is dropped first. */
export const NAV_LIMIT = 50

/** The views that belong to no project. */
export const APP_LEVEL_VIEWS: readonly View[] = ['projects', 'inbox', 'usage', 'schedules', 'appSettings']

export function isAppLevelView(view: View): boolean {
  return APP_LEVEL_VIEWS.includes(view)
}

/** The slice of the store a place is read from (a narrow type keeps this module pure). */
export interface PlaceState {
  view: View
  selectedProjectId: string | null
  activeRunByProject: Record<string, string>
  draftPage: Record<string, true>
  projectSettingsPane: Record<string, string>
}

export function emptyStack(): NavStack {
  return { places: [], cursor: -1 }
}

export function samePlace(a: Place | null | undefined, b: Place | null | undefined): boolean {
  if (!a || !b) return a === b
  return a.view === b.view && a.projectId === b.projectId && a.runId === b.runId && a.draft === b.draft && a.settingsPane === b.settingsPane
}

export function currentPlace(stack: NavStack): Place | null {
  return stack.places[stack.cursor] ?? null
}

/** Records a new place: everything ahead of the cursor is dropped; the same place as the current one changes nothing. */
export function push(stack: NavStack, place: Place): NavStack {
  const cur = currentPlace(stack)
  if (cur && samePlace(cur, place)) return stack
  const kept = stack.places.slice(0, stack.cursor + 1)
  kept.push(place)
  const places = kept.length > NAV_LIMIT ? kept.slice(kept.length - NAV_LIMIT) : kept
  return { places, cursor: places.length - 1 }
}

/** Replaces the current place (a place that settled into its final form); on an empty stack it records the first one. */
export function replaceCurrent(stack: NavStack, place: Place): NavStack {
  if (stack.cursor < 0 || stack.cursor >= stack.places.length) return push(stack, place)
  if (samePlace(stack.places[stack.cursor], place)) return stack
  const places = stack.places.slice()
  places[stack.cursor] = place
  return { places, cursor: stack.cursor }
}

/**
 * The nearest usable place in one direction. Unusable places (a deleted project, a closed run) are passed over and
 * counted; a place equal to the current one is passed over silently (a move must change something).
 */
export function step(stack: NavStack, dir: NavDir, usable: (p: Place) => boolean): { stack: NavStack; place: Place; skipped: number } | null {
  const cur = currentPlace(stack)
  let skipped = 0
  for (let i = stack.cursor + dir; i >= 0 && i < stack.places.length; i += dir) {
    const p = stack.places[i]
    if (cur && samePlace(cur, p)) continue
    if (!usable(p)) {
      skipped += 1
      continue
    }
    return { stack: { places: stack.places, cursor: i }, place: p, skipped }
  }
  return null
}

/** Whether Back (-1) or Forward (1) has anywhere to go: computed from the places still usable, not from the cursor alone. */
export function canStep(stack: NavStack, dir: NavDir, usable: (p: Place) => boolean): boolean {
  return step(stack, dir, usable) !== null
}

const APP_PLACE: Record<string, View> = { projects: 'projects', inbox: 'inbox', usage: 'usage', schedules: 'schedules', appSettings: 'appSettings' }

/** The place the store shows now. Streaming run events change `runs`, never these fields. */
export function placeOf(s: PlaceState): Place {
  const id = s.selectedProjectId
  if (APP_PLACE[s.view] || !id) return { view: APP_PLACE[s.view] ?? 'projects', projectId: null, runId: null, draft: false, settingsPane: null }
  if (s.view === 'run') {
    const draft = !!s.draftPage[id]
    return { view: 'run', projectId: id, runId: draft ? null : (s.activeRunByProject[id] ?? null), draft, settingsPane: null }
  }
  return { view: s.view, projectId: id, runId: null, draft: false, settingsPane: s.view === 'settings' ? (s.projectSettingsPane[id] ?? null) : null }
}

/** Names the announcement needs; both are looked up by the caller so this stays pure. */
export interface PlaceLookup {
  /** The project's name, or the assistant label for Chat and the helpers. */
  projectName(id: string): string | undefined
  /** The run's tag ("R15"), when known. */
  runTag(runId: string): string | undefined
}

export const TAB_NAMES: Record<string, string> = {
  home: 'Home',
  run: 'Live',
  history: 'History',
  outputs: 'Files',
  knowledge: 'Knowledge',
  todos: 'To-dos',
  team: 'Team',
  settings: 'Settings'
}

const APP_NAMES: Record<string, string> = {
  projects: 'Home',
  inbox: 'Needs you',
  usage: 'Usage',
  schedules: 'Schedules',
  appSettings: 'App settings'
}

/** "Inbox", "Usage", "Harbor Notes API, History", "Harbor Notes API, Live, R15", "Harbor Notes API, Live, New run". Plain text. */
export function placeLabel(place: Place, lookup: PlaceLookup): string {
  if (place.projectId === null) return APP_NAMES[place.view] ?? 'Home'
  const name = lookup.projectName(place.projectId) ?? 'Project'
  const tab = TAB_NAMES[place.view] ?? 'Live'
  if (place.view === 'run') {
    if (place.draft) return `${name}, ${tab}, New run`
    const tag = place.runId ? lookup.runTag(place.runId) : undefined
    return tag ? `${name}, ${tab}, ${tag}` : `${name}, ${tab}`
  }
  return `${name}, ${tab}`
}

/** Whether two runs belong to one conversation chain (a continuation moves the viewed run to the chain's newest member). */
export type SameChain = (a: string, b: string) => boolean

/**
 * What a settled place does to the stack. A place that is only the settled form of the current one replaces it:
 * anything that follows a back or forward move (the delayed run pick of selectProject), a continuation moving the viewed
 * run along its chain, a settings pane resolving from "none" to its default, the New run page turning into the run it
 * started, and a Live view that had no run yet getting one. Everything else is a new place.
 */
export function recordKind(cur: Place | null, next: Place, opts: { inMoveWindow: boolean; sameChain: SameChain }): 'none' | 'push' | 'replace' {
  if (!cur) return 'push'
  if (samePlace(cur, next)) return 'none'
  if (opts.inMoveWindow) return 'replace'
  if (cur.projectId !== null && cur.projectId === next.projectId) {
    if (cur.view === 'run' && next.view === 'run') {
      if (!cur.draft && cur.runId === null && (next.runId !== null || next.draft)) return 'replace'
      if (cur.draft && !next.draft && next.runId !== null) return 'replace'
      if (!cur.draft && !next.draft && cur.runId && next.runId && opts.sameChain(cur.runId, next.runId)) return 'replace'
    }
    if (cur.view === 'settings' && next.view === 'settings' && cur.settingsPane === null && next.settingsPane !== null) return 'replace'
  }
  return 'push'
}

/** Whether the store reached the place a move asked for (the run may be a newer member of the asked run's chain). */
export function reachedPlace(now: Place, target: Place, sameChain: SameChain): boolean {
  if (now.view !== target.view || now.projectId !== target.projectId || now.draft !== target.draft) return false
  if (target.view === 'settings' && target.settingsPane !== null && now.settingsPane !== target.settingsPane) return false
  if (now.runId === target.runId) return true
  return !!now.runId && !!target.runId && sameChain(now.runId, target.runId)
}

export interface NavKeyEvent {
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  repeat?: boolean
  isComposing?: boolean
}

/**
 * Alt+Left / Alt+Right (every platform; Cmd+[ and Cmd+] as well on a Mac). -1 is Back, 1 is Forward, null is not ours.
 * Held keys and IME composition never move.
 */
export function navKeyDirection(e: NavKeyEvent, mac: boolean): NavDir | null {
  if (e.repeat || e.isComposing) return null
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    if (e.key === 'ArrowLeft') return -1
    if (e.key === 'ArrowRight') return 1
    return null
  }
  if (mac && e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey) {
    if (e.key === '[') return -1
    if (e.key === ']') return 1
  }
  return null
}

/** Mouse buttons 3 and 4 are the side buttons: back and forward. */
export function navMouseDirection(button: number): NavDir | null {
  return button === 3 ? -1 : button === 4 ? 1 : null
}

/** The spoken result of a move: "Back to Usage." plus " Skipped 2 closed." when places were passed over. */
export function moveAnnouncement(dir: NavDir, label: string, skipped: number): string {
  return `${dir < 0 ? 'Back' : 'Forward'} to ${label}.${skipped > 0 ? ` Skipped ${skipped} closed.` : ''}`
}
