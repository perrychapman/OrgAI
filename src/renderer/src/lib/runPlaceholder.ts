import type { RunSummary } from '@shared/types'

/**
 * A window learns of a run either from its record (runs:get) or from an event. An event for a run the store has not
 * loaded yet (a trailing run.usage after idle, while a just-opened run window is still loading) creates a placeholder whose
 * status is the default 'starting'. Once the record arrives, the record's run state wins unless a run.status event reached
 * this window since the placeholder was made: events and replies share one ordered channel, so a status event that arrived
 * first is at least as new as the record, and without one the record is the newest status there is. Without this the
 * window stayed on 'starting' while main said 'idle' (CI macOS, e2e/model-switch.mjs).
 */
export function adoptRecordRunState(placeholder: RunSummary, record: RunSummary, statusSeen: boolean): RunSummary {
  if (statusSeen) return placeholder
  const { status, endedAt, error, pausedUntil, pauseReason, autoResume, sessionId, endedBy, endedWhile } = record
  return {
    ...placeholder,
    status,
    ...(endedAt !== undefined ? { endedAt } : {}),
    ...(error !== undefined ? { error } : {}),
    ...(pausedUntil !== undefined ? { pausedUntil } : {}),
    ...(pauseReason !== undefined ? { pauseReason } : {}),
    ...(autoResume !== undefined ? { autoResume } : {}),
    ...(sessionId !== undefined && placeholder.sessionId === undefined ? { sessionId } : {}),
    ...(endedBy !== undefined ? { endedBy } : {}),
    ...(endedWhile !== undefined ? { endedWhile } : {})
  }
}

/**
 * What a run is, not what it is doing: the facts a placeholder is born without (it is made kind 'work' with nothing else) and
 * that decide how the Live view lays the run out. `quick` and `team` pick the layout and the Goal chip; `rootEffort`,
 * `overrides` and `permissionMode` are what the settings row shows. Taken from the record only where the placeholder holds
 * nothing, so a value an event already wrote stays. Without this a window that learned of a run from a trailing event first
 * (a continued Chat opened under load) drew a team run's canvas, an Effort, Permission "Auto" and Goal row until the next full
 * summary replaced it, such as the one a model change returns (CI 2026-12-08, e2e/model-switch.mjs chat 1024 dark).
 * `sessionPermissionMode` is left out on purpose: it is a live grant that events set and clear.
 */
const RECORD_IDENTITY_FIELDS = [
  'quick', 'team', 'overrides', 'rootEffort', 'planning', 'permissionMode', 'permissionModeChosen',
  'buildWorkspace', 'conversationBudgetUsd', 'runBudgetUsd', 'excludedRoleIds'
] as const satisfies readonly (keyof RunSummary)[]

export function adoptRecordIdentity(placeholder: RunSummary, record: RunSummary): RunSummary {
  const adopted: Record<string, unknown> = {}
  for (const key of RECORD_IDENTITY_FIELDS) if (placeholder[key] === undefined && record[key] !== undefined) adopted[key] = record[key]
  return Object.keys(adopted).length ? { ...placeholder, ...adopted } : placeholder
}
