import type { ModelTier, Role } from '@shared/types'
import { withRequiredReport, withSpawnableToggled } from '../../lib/roleOps'

/** The role panel's four tabs (TeamRole.md section 2). Ids stay stable for test ids (`role-tab-{id}`). */
export type RoleTab = 'about' | 'model' | 'access' | 'team'
export const ROLE_TABS: readonly { id: RoleTab; label: string }[] = [
  { id: 'about', label: 'About' },
  { id: 'model', label: 'Model' },
  { id: 'access', label: 'Access' },
  { id: 'team', label: 'Teamwork' }
]

/**
 * Appends a typed responsibility: trimmed, a leading "-" or "•" stripped (the old one-per-line rule), blank refused. Returns
 * the same array when nothing is added, so the caller can tell. Pure.
 */
export function addResponsibility(list: readonly string[], text: string): string[] {
  const clean = text.replace(/^\s*[-•]\s*/, '').trim()
  if (!clean) return list as string[]
  return [...list, clean]
}

/** The footer's words for the save status: Saving…, Saved, Save failed: {message}; nothing while idle. Pure. */
export function saveStatusText(s: { state: 'idle' | 'saving' | 'saved' | 'error'; message?: string }): string {
  if (s.state === 'saving') return 'Saving…'
  if (s.state === 'saved') return 'Saved'
  if (s.state === 'error') return `Save failed${s.message ? `: ${s.message}` : ''}`
  return ''
}

/**
 * The control rule (SPEC 13.2): two to five exclusive options are a segmented row, longer lists a selector. Effort has
 * Default plus the adapter's levels: Claude 6 (a selector), Codex 4 (a segmented row). Pure.
 */
export function choiceControl(optionCount: number): 'segmented' | 'select' {
  return optionCount >= 2 && optionCount <= 5 ? 'segmented' : 'select'
}

/** One direct report on the Teamwork tab: Off, Can use (may delegate to it) or Always (must involve it). */
export type ReportState = 'off' | 'use' | 'always'

/** A report's three-way state from the manager's `spawnable` and `requiredReports`. Pure. */
export function reportState(manager: Pick<Role, 'spawnable' | 'requiredReports'>, reportId: string): ReportState {
  if (!manager.spawnable.includes(reportId)) return 'off'
  return (manager.requiredReports ?? []).includes(reportId) ? 'always' : 'use'
}

/**
 * The manager's fields after choosing a report's state, through the same helpers the two checkboxes used
 * (`withSpawnableToggled`, `withRequiredReport`): Off removes it from both lists, Can use keeps it in `spawnable` only,
 * Always puts it in both (Always without Can use cannot exist). Pure.
 */
export function withReportState(manager: Role, reportId: string, state: ReportState): Partial<Role> {
  let next: Role = manager
  const inSpawn = manager.spawnable.includes(reportId)
  if (state === 'off') {
    if (inSpawn) next = { ...next, ...withSpawnableToggled(next, reportId) }
  } else {
    if (!inSpawn) next = { ...next, ...withSpawnableToggled(next, reportId) }
    next = { ...next, ...withRequiredReport(next, reportId, state === 'always') }
  }
  return { spawnable: next.spawnable, canSpawn: next.canSpawn, requiredReports: next.requiredReports }
}

/** The relative cost rank of a tier card (1 = Fast, 4 = Most capable). A rank, not a price: no figure is ever shown. */
export const TIER_COST_RANK: Record<ModelTier, 1 | 2 | 3 | 4> = { fast: 1, everyday: 2, deep: 3, top: 4 }

/** The tier cards' one-line use (board wording, TeamRole.md section 6, flagged). */
export const TIER_USE: Record<ModelTier, string> = {
  fast: 'Quick, simple steps',
  everyday: 'Most everyday work',
  deep: 'Hard or risky work',
  top: 'When nothing else will do'
}
