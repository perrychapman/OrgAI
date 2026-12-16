/**
 * Which controls the run canvas toolbar (the floating canvas drawer) shows for a run state, and in what form
 * (docs/design/canvas-toolbar-declutter.md, docs/design/ui-overhaul/impl-run-header.md "Canvas drawer").
 * Pure: no store, no React, no DOM. `planToolbar` is the one place that decides; the toolbar renders the plan.
 *
 * Rules, in order: a control that does not apply is not drawn; a rare option lives in the one View menu; what stays
 * visible is the scene switch, find / filter (only with more than a handful of agents), zoom and fit, the conversation
 * buttons. When the frame is narrow the richest form that still fits is chosen from a fixed ladder, so a control
 * first loses its word, then moves into the View menu; it never disappears from every place.
 */

/** Up to this many agents (the whole run, earlier sessions included) the filter and Find are not drawn: five names fit in the chart. */
export const AGENT_HANDFUL = 5

/**
 * The canvas drawer (docs/design/app-design-system/pages/Live.md 3.4) floats at the stage's top-left: its collapse
 * button, the Run details button (owner, 2026-12-13: the status is not drawn here) and the Files toggle (the output pane,
 * counted at its widest) are always drawn, so they come off the room first.
 */
export const DRAWER_FIXED = 28 + 4 + 28 + 4 + 72
/**
 * The drawer's 12 px from the frame's left edge, its own padding and border (2 x 7), and the 124 px it leaves clear at
 * the right for the minimap (live.css `.live-drawer` max-width).
 */
export const DRAWER_INSET = 12 + 2 * 7 + 124
/**
 * Under this canvas width the minimap is not drawn (live.css container query), so the drawer may run to 12 px from the
 * right edge.
 */
export const NARROW_FRAME = 480
export const DRAWER_INSET_NARROW = 12 + 2 * 7 + 12
/** The inset that applies to a frame this wide. */
export function drawerInset(frameWidth: number): number {
  return frameWidth < NARROW_FRAME ? DRAWER_INSET_NARROW : DRAWER_INSET
}
/** Zoom out / Zoom in are drawn in the row only in a frame this wide (the 1100 px the earlier container query used); below it they sit in the View menu. */
export const FILTER_MIN_FRAME = 1100
/** The drawer's gap between controls (live.css `.live-drawer`, `.live-drawer-body`). */
const GAP = 4

/**
 * Estimated widths in px of each form of a control (P12 drawer, read off the built app at 1024 and 1600 wide, 28 px icon
 * buttons): the scene chip with its name or its swatch only, Find as a word, the zoom group as "- 100% + Fit" or
 * "100% Fit".
 */
export const WIDTHS = {
  sceneFull: 132,
  sceneCompact: 66,
  find: 44,
  filter: 205,
  zoomSteps: 140,
  fit: 86,
  viewLabel: 72,
  viewIcon: 28,
  dockLabel: 111,
  dockIcon: 36,
  layoutToggle: 28,
  loadEarlier: 150,
  details: 28
} as const

export type SceneForm = 'full' | 'compact' | 'none'
export type Place = 'inline' | 'view' | 'none'

export interface ToolbarInput {
  /** The stage shows a scene (Pocket Office or Factory floor), not the org chart. */
  scene: boolean
  /** The stage is the conversation (the layout toggle reads "Show agents"). */
  conversation: boolean
  /** One agent has the stage (AgentFocus). */
  agentView: boolean
  /** Agents in the run, earlier sessions included. */
  agentCount: number
  /** The conversation dock is hidden or the narrow-window rail: the feed is not on screen. */
  dockClosed: boolean
  /**
   * The run details are not on screen (the dock is not open: hidden, the narrow-window rail, or a rail for want of room)
   * and the drawer offers its Run details button. Defaults to `dockClosed`.
   */
  detailsOffScreen?: boolean
  /** Earlier sessions still to load (scenes only). */
  earlierToLoad: number
  /** Hide finished agents applies: more than one agent or an earlier session. */
  canFold: boolean
  /** The run frame's width in px; null before it is measured (the richest form). */
  frameWidth: number | null
}

export interface ToolbarPlan {
  scene: SceneForm
  find: Place
  filter: Place
  /** 'steps' draws Zoom out, Zoom in and Fit; 'fit' draws Fit only and the two steps sit in the View menu. */
  zoom: 'steps' | 'fit' | 'none'
  view: 'label' | 'icon' | 'none'
  /** In the View menu: the Hide finished agents switch, the legend. */
  hideFinished: boolean
  legend: boolean
  /** The layout toggle ("Show conversation" / "Show agents"); in the View menu while the dock is closed (the Conversation button is the way to it). */
  layoutToggle: Place
  dockShow: 'label' | 'icon' | 'none'
  loadEarlier: boolean
  /** The Run details button (a popover with the facts the dock's header shows): only while the dock is off screen. */
  details: boolean
  /** The step of the narrow ladder this plan is at (0 = everything in its richest form). */
  level: number
}

const LAST_LEVEL = 7

function build(i: ToolbarInput, level: number, roomyFrame: boolean): ToolbarPlan {
  const chart = !i.scene && !i.conversation && !i.agentView
  const many = chart && i.agentCount > AGENT_HANDFUL
  const canvasChrome = !i.conversation && !i.agentView
  return {
    scene: canvasChrome ? (level >= LAST_LEVEL ? 'none' : level >= 4 ? 'compact' : 'full') : 'none',
    // Live.md 3.4: Find is in the row on every chart (it opens the Agents tab's search), the Show filter in the View menu.
    find: chart ? (level >= 6 ? 'view' : 'inline') : 'none',
    filter: many ? 'view' : 'none',
    // Zoom out / in are in the row only where there is room to spare; the wheel, a pinch and the View menu zoom everywhere.
    zoom: chart ? (level >= 5 || !roomyFrame ? 'fit' : 'steps') : 'none',
    view: canvasChrome ? (level >= 3 ? 'icon' : 'label') : 'none',
    hideFinished: chart && i.canFold,
    legend: chart,
    // The Run details button joined the fixed controls (owner, 2026-12-13): once the View button is an icon the layout toggle
    // moves into the View menu, so the scene switch keeps the form it had before the button came.
    layoutToggle: canvasChrome && (i.dockClosed || level >= 3) ? 'view' : 'inline',
    dockShow: i.dockClosed ? (level >= 2 ? 'icon' : 'label') : 'none',
    loadEarlier: canvasChrome && i.scene && i.earlierToLoad > 0,
    details: i.detailsOffScreen ?? i.dockClosed,
    level
  }
}

/** The room the plan's inline controls take, estimated. */
export function planWidth(p: ToolbarPlan): number {
  const parts: number[] = []
  if (p.details) parts.push(WIDTHS.details)
  if (p.scene === 'full') parts.push(WIDTHS.sceneFull)
  if (p.scene === 'compact') parts.push(WIDTHS.sceneCompact)
  if (p.find === 'inline') parts.push(WIDTHS.find)
  if (p.filter === 'inline') parts.push(WIDTHS.filter)
  if (p.zoom === 'steps') parts.push(WIDTHS.zoomSteps)
  if (p.zoom === 'fit') parts.push(WIDTHS.fit)
  if (p.view === 'label') parts.push(WIDTHS.viewLabel)
  if (p.view === 'icon') parts.push(WIDTHS.viewIcon)
  if (p.loadEarlier) parts.push(WIDTHS.loadEarlier)
  if (p.dockShow === 'label') parts.push(WIDTHS.dockLabel)
  if (p.dockShow === 'icon') parts.push(WIDTHS.dockIcon)
  if (p.layoutToggle === 'inline') parts.push(WIDTHS.layoutToggle)
  return parts.reduce((n, w) => n + w + GAP, 0)
}

/** The room the drawer's optional controls have in a frame this wide (after its inset, collapse button and status). */
export function drawerRoom(frameWidth: number): number {
  return frameWidth - drawerInset(frameWidth) - DRAWER_FIXED
}

/** The plan for a run state: the richest form whose controls fit in the drawer beside its status. */
export function planToolbar(input: ToolbarInput): ToolbarPlan {
  if (input.frameWidth === null) return build(input, 0, true)
  const roomy = input.frameWidth >= FILTER_MIN_FRAME
  const room = drawerRoom(input.frameWidth)
  for (let level = 0; level < LAST_LEVEL; level++) {
    const plan = build(input, level, roomy)
    if (planWidth(plan) <= room) return plan
  }
  return build(input, LAST_LEVEL, roomy)
}

/** The ids of every control drawn in the row itself at rest (not the ones inside the View menu), in reading order. */
export function restControls(p: ToolbarPlan): string[] {
  const ids: string[] = []
  if (p.details) ids.push('details')
  if (p.scene !== 'none') ids.push('scene')
  if (p.find === 'inline') ids.push('find')
  if (p.filter === 'inline') ids.push('filter')
  if (p.zoom === 'steps') ids.push('zoom-out', 'zoom-in', 'fit')
  if (p.zoom === 'fit') ids.push('fit')
  if (p.loadEarlier) ids.push('load-earlier')
  if (p.view !== 'none') ids.push('view')
  if (p.dockShow !== 'none') ids.push('dock-show')
  if (p.layoutToggle === 'inline') ids.push('layout-toggle')
  return ids
}

/** The ids of the controls that live in the View menu for this plan. */
export function viewMenuControls(p: ToolbarPlan): string[] {
  const ids: string[] = []
  if (p.find === 'view') ids.push('find')
  if (p.filter === 'view') ids.push('filter')
  if (p.zoom === 'fit') ids.push('zoom-out', 'zoom-in')
  if (p.layoutToggle === 'view') ids.push('layout-toggle')
  if (p.hideFinished) ids.push('hide-finished')
  ids.push('canvas-style')
  if (p.legend) ids.push('legend')
  return ids
}
