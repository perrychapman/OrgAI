/**
 * Plain-word labels for the run details (the conversation dock's header line and the canvas drawer's Run details
 * popover) and the agent row under the dock's tabs (docs/design/ui-overhaul/impl-run-header.md "Canvas drawer").
 * Pure: no store, no React, no DOM.
 */
import type { AgentState } from '@shared/types'

/** What an agent is doing, in words a first-time user reads without a glossary. */
export const AGENT_STATE_WORD: Record<AgentState, string> = {
  starting: 'Starting',
  thinking: 'Thinking',
  tool: 'Using a tool',
  waiting: 'Waiting for you',
  delegating: 'Handing off work',
  idle: 'Idle',
  done: 'Done',
  error: 'Failed'
}

/** "Thinking"; an unknown state (a newer main process) reads as its own word, never as an empty chip. */
export function agentStateWord(state: string): string {
  return (AGENT_STATE_WORD as Record<string, string>)[state] ?? (state ? state.charAt(0).toUpperCase() + state.slice(1) : 'Unknown')
}

/**
 * "Running for 20s" while working, "Open for 20s" while the session waits (Idle, Needs you: "Running" beside an Idle status
 * contradicted it), "Ran for 20s" once ended; '' when the duration is not known. `true` / `false` mean working / ended.
 */
export function wallTimeLabel(duration: string, phase: boolean | 'working' | 'open' | 'ended'): string {
  if (!duration) return ''
  const p = phase === true ? 'working' : phase === false ? 'ended' : phase
  return p === 'working' ? `Running for ${duration}` : p === 'open' ? `Open for ${duration}` : `Ran for ${duration}`
}

/**
 * A live run's elapsed time as the details line shows it: "45s" in the first minute, then whole minutes ("12 min"), then
 * hours and minutes ("1h 5m"). The exact figure stays in the chip's title.
 */
export function liveDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ''
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

/** How often the live wall time must refresh to stay exact at the precision liveDuration shows. */
export function wallTickMs(elapsedMs: number): number {
  return elapsedMs < 60_000 ? 1000 : 15_000
}

/** "42k in, 5 out": both figures, formatted by the caller (formatTokens). */
export function tokensLabel(inText: string, outText: string): string {
  return `${inText} in, ${outText} out`
}

/** "0 of 3 steps". */
export function stepsLabel(done: number, total: number): string {
  return `${done} of ${total} step${total === 1 ? '' : 's'}`
}

/**
 * Which run facts the details line leaves out because the composer's settings row shows them on screen right now
 * (LiveModelSwitch, LivePermissionMode). A fact is never dropped from every place: when the composer is hidden (the
 * user's Hide on the dock) or does not draw the control, the line keeps it.
 */
export function detailsOmit(input: {
  /** The composer region is on screen (not the user's Hide). */
  composerShown: boolean
  /** The composer draws the live settings row (false once the conversation continues in a later run). */
  settingsRow: boolean
  /** The settings row draws the permission control (not for a run that can only start a new one). */
  permissionControl: boolean
}): { model: boolean; permission: boolean } {
  const row = input.composerShown && input.settingsRow
  return { model: row, permission: row && input.permissionControl }
}

/** localStorage key of the canvas drawer's own choice; absent means expanded. */
export const CANVAS_DRAWER_KEY = 'orgai.canvasDrawer'

export function readDrawerCollapsed(storage: Pick<Storage, 'getItem'> | undefined): boolean {
  try {
    return storage?.getItem(CANVAS_DRAWER_KEY) === 'collapsed'
  } catch {
    return false
  }
}

export function writeDrawerCollapsed(storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined, collapsed: boolean): void {
  try {
    if (collapsed) storage?.setItem(CANVAS_DRAWER_KEY, 'collapsed')
    else storage?.removeItem(CANVAS_DRAWER_KEY)
  } catch {
    /* storage unavailable: the choice lasts for this view only */
  }
}
