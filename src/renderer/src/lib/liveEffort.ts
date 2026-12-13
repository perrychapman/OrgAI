/**
 * The live effort selector's pure rules (components/runSettings/LiveEffortControl.tsx, F7). Main owns the effort
 * (`RunSummary.rootEffort`, `runs.setEffort`, F5 A2); this file only reads the answer. The rules mirror the live model
 * switch and the live permission picker: choosing applies at once, a reply in progress asks once before it is interrupted,
 * open decisions and active reports block, a refusal keeps the old value, and a change never sends a message.
 */
import type { Effort, Project, RunSummary, SetRunEffortResult } from '@shared/types'
import { EFFORT_LABEL, EFFORT_UNSET_LABEL, liveEffort } from './runSettings'

/** What the live row shows for a run's effort: a selector, a static chip, or nothing. */
export type LiveEffortMode = 'editable' | 'readonly' | 'none'

/**
 * Work runs (Team, Ask and Chat) and the MCP and Skill helpers take an effort at start (F5 A1), so each can change it
 * live. Setup runs take none at start and show no chip. A headless run (`orgai exec`) keeps the effort it started with.
 */
export function liveEffortMode(run: Pick<RunSummary, 'kind' | 'overrides'>): LiveEffortMode {
  if (run.kind !== 'work' && run.kind !== 'mcp-assist' && run.kind !== 'skill-assist') return 'none'
  return run.overrides?.execMode ? 'readonly' : 'editable'
}

/** True for a session that is over; its next message continues it with the saved effort. */
export function effortSessionEnded(status: RunSummary['status']): boolean {
  return status === 'finished' || status === 'error' || status === 'paused'
}

/** The text on the trigger: the level, or "Model default" while none is set; "Next message: " marks a saved change. */
export function liveEffortText(effort: Effort | undefined, next: boolean): string {
  return `${next ? 'Next message: ' : ''}${effort ? EFFORT_LABEL[effort] : EFFORT_UNSET_LABEL}`
}

/** The effort the selector shows and whether it is a saved change for the next message (only while the session is over). */
export function liveEffortShown(
  run: Pick<RunSummary, 'rootEffort' | 'kind' | 'quick' | 'team' | 'status'>,
  project: Pick<Project, 'roles'>,
  saved: Effort | null
): { effort: Effort | undefined; next: boolean } {
  const effort = liveEffort(run, project)
  return { effort, next: saved !== null && saved === effort && effortSessionEnded(run.status) }
}

export interface EffortOutcome {
  tone: 'ok' | 'saved' | 'refused'
  /** The visible and spoken sentence. */
  message: string
}

/** Shown when main answered for another run of the conversation: this view must not say the effort changed. */
export const EFFORT_CONTINUED_ELSEWHERE = 'This conversation continued elsewhere. Open its latest session before changing the effort.'

/**
 * Read runs:setEffort's answer (F5 A2). `applied` true: used from the next turn. `applied` false with the run's own
 * `rootEffort` equal to the choice: the run has ended or is paused and the choice is saved for its next message. Any
 * other `applied` false: nothing changed and `reason` says why. An answer for another run is never a success.
 */
export function effortOutcome(result: Pick<SetRunEffortResult, 'run' | 'applied' | 'reason'>, effort: Effort, runId: string): EffortOutcome {
  const reason = result.reason?.trim() ?? ''
  if (result.run.id !== runId) return { tone: 'refused', message: EFFORT_CONTINUED_ELSEWHERE }
  const label = EFFORT_LABEL[effort]
  if (result.applied) return { tone: 'ok', message: `Effort is now ${label}. It applies from the next turn.` }
  if (result.run.rootEffort === effort) return { tone: 'saved', message: `${label} applies from your next message.` }
  return { tone: 'refused', message: reason || 'The effort was not changed.' }
}

/** modelSwitchBlock's sentence, in this control's words. */
export function effortBlockMessage(blocked: string): string {
  return blocked.replace('changing models', 'changing the effort')
}

/** The one confirmation before a reply in progress is interrupted. */
export function effortInterruptConfirm(effort: Effort): { title: string; body: string; confirmLabel: string; confirmTestId: string } {
  return {
    title: 'Interrupt the reply and change effort?',
    body: `The current reply stops, then the effort changes to ${EFFORT_LABEL[effort]} once the session is idle. Your draft stays unsent.`,
    confirmLabel: 'Interrupt and change',
    confirmTestId: 'run-effort-interrupt-confirm'
  }
}
