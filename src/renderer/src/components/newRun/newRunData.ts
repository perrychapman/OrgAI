/**
 * Pure data for the New run page's side panels: the project's team groups and the earlier runs offered under
 * "Or pick up from". No store, no IPC; everything comes from records the renderer already holds.
 */
import type { ConnectionId, PermissionMode, Role, RunSummary } from '@shared/types'
import { SCHEDULE_BUDGET_MAX_USD, SCHEDULE_PERMISSION_MODES } from '@shared/types'
import { isNarrowingMode } from '../../lib/runSettings'
import { chainGroups, isOpenStatus, lastActivityAt } from '../../lib/runChains'
import { isOrgChangeRun } from '../../lib/orgChange'

/** The role fields the page reads. */
export type TeamRole = Pick<Role, 'id' | 'name' | 'color' | 'reportsTo'> & { maxConcurrent?: number }

/** One group of the team: a direct report of the orchestrator and everyone below it. */
export interface TeamGroup {
  id: string
  name: string
  color: string
  /** The role names in the group, the group's lead first. */
  roleNames: string[]
  /** Every role id in the group, the group's lead first (excluding the lead excludes all of them). */
  roleIds: string[]
  /** How many roles the group holds (roles, not agents: a role may run more than once). */
  count: number
  /** Most agents the group can have at once, when every role in it has its own cap; null when that is not known. */
  agents: number | null
}

/** The orchestrator's direct reports as groups, in the org chart's saved order. Empty when there is no root or no report. */
export function teamGroups(roles: readonly TeamRole[]): TeamGroup[] {
  const root = roles.find((r) => r.reportsTo === null)
  if (!root) return []
  const children = new Map<string, typeof roles[number][]>()
  for (const r of roles) {
    if (r.reportsTo === null) continue
    const list = children.get(r.reportsTo) ?? []
    list.push(r)
    children.set(r.reportsTo, list)
  }
  return (children.get(root.id) ?? []).map((lead) => {
    const below: typeof roles[number][] = []
    const seen = new Set<string>([root.id, lead.id])
    const walk = (id: string): void => {
      for (const c of children.get(id) ?? []) {
        if (seen.has(c.id)) continue
        seen.add(c.id)
        below.push(c)
        walk(c.id)
      }
    }
    walk(lead.id)
    const members = [lead, ...below]
    return {
      id: lead.id,
      name: lead.name,
      color: lead.color,
      roleNames: members.map((r) => r.name),
      roleIds: members.map((r) => r.id),
      count: members.length,
      agents: capSum(members)
    }
  })
}

/** Sum of each role's own cap (maxConcurrent); null when any role has none (it may run more than once). */
function capSum(roles: readonly Pick<TeamRole, 'maxConcurrent'>[]): number | null {
  let n = 0
  for (const r of roles) {
    if (typeof r.maxConcurrent !== 'number' || !Number.isFinite(r.maxConcurrent) || r.maxConcurrent < 1) return null
    n += Math.floor(r.maxConcurrent)
  }
  return n
}

/** Group ids that are real groups of `roles`, in the groups' order (a stale id from a deleted role is dropped). */
export function validExcluded(groups: readonly TeamGroup[], off: readonly string[]): string[] {
  const set = new Set(off)
  return groups.filter((g) => set.has(g.id)).map((g) => g.id)
}

/**
 * What the aside says about the size of the team with `excluded` groups left out: "up to N agents" only when that is a
 * real ceiling (every included role has its own cap, or the project caps agents per run), otherwise "N roles".
 */
export function whoCountText(roles: readonly TeamRole[], excluded: readonly string[], maxAgentsPerRun?: number): string {
  const root = roles.find((r) => r.reportsTo === null)
  if (!root) return `${roles.length} ${roles.length === 1 ? 'role' : 'roles'}`
  const groups = teamGroups(roles).filter((g) => !excluded.includes(g.id))
  const roleCount = 1 + groups.reduce((n, g) => n + g.count, 0)
  const allCapped = groups.every((g) => g.agents !== null)
  const bound = typeof maxAgentsPerRun === 'number' && maxAgentsPerRun >= 1 ? Math.floor(maxAgentsPerRun) + 1 : null
  // The orchestrator is one agent; every other agent is a report counted against the caps.
  let ceiling: number | null = allCapped ? 1 + groups.reduce((n, g) => n + (g.agents ?? 0), 0) : null
  if (bound !== null) ceiling = ceiling === null ? bound : Math.min(ceiling, bound)
  if (ceiling !== null) return `up to ${ceiling} ${ceiling === 1 ? 'agent' : 'agents'}`
  return `${roleCount} ${roleCount === 1 ? 'role' : 'roles'}`
}

/**
 * The per-run spending limit the user typed: '' = none (the project default applies). Returns the USD figure, or a
 * problem sentence. It can only be lower than the project's limit (`projectCap`), never higher.
 */
export function parseRunLimit(text: string, projectCap?: number): { ok: true; usd: number | null } | { ok: false; problem: string } {
  const t = text.trim().replace(/^\$/, '')
  if (t === '') return { ok: true, usd: null }
  const n = Number(t)
  if (!Number.isFinite(n) || n <= 0) return { ok: false, problem: 'Enter an amount above $0, or leave it empty.' }
  if (typeof projectCap === 'number' && projectCap > 0 && n > projectCap) return { ok: false, problem: `The project’s limit is $${projectCap}. A run’s limit can only be lower.` }
  const usd = Math.round(n * 100) / 100
  if (usd <= 0) return { ok: false, problem: 'Enter an amount of at least $0.01, or leave it empty.' }
  return { ok: true, usd: typeof projectCap === 'number' && projectCap > 0 ? Math.min(usd, projectCap) : usd }
}

/** One choice of the Spending limit selector. `text` is what the per-run field holds when it is chosen ('' = none typed). */
export interface SpendLimitOption {
  value: string
  label: string
  description: string
  text: string
}

/** The selector value of the project's own limit (nothing typed for this run), and of "type an amount". */
export const SPEND_DEFAULT = 'default'
export const SPEND_CUSTOM = 'custom'

const cents = (n: number): string => (Math.round(n * 100) / 100).toString()
/** Two decimals, rounded down: a cap with a fraction of a cent never reads as more than it is. */
const money = (n: number): string => `$${(Math.floor(n * 100 + 1e-9) / 100).toFixed(2)}`

/**
 * The Spending limit selector's choices for a project (docs/design/app-design-system/pages/NewRun.md, Spending limit).
 * First the project's own limit (nothing typed for this run: main applies the project cap, or none when the project has
 * none), then amounts that are always strictly lower than a project cap (half of it and $1.00 when below it; $1.00 and
 * $5.00 when the project has no cap), then "Custom". A preset never removes or raises a project cap: "No limit" is offered
 * only for a project without one, exactly as the empty field means today.
 */
export function spendLimitOptions(projectCap?: number): SpendLimitOption[] {
  const capped = typeof projectCap === 'number' && Number.isFinite(projectCap) && projectCap > 0
  const out: SpendLimitOption[] = [
    capped
      ? { value: SPEND_DEFAULT, label: money(projectCap), description: 'The project default', text: '' }
      : { value: SPEND_DEFAULT, label: 'No limit', description: 'This project sets none', text: '' }
  ]
  const amounts: { usd: number; description: string }[] = []
  if (capped) {
    const half = Math.floor(projectCap * 50) / 100
    if (half >= 0.01 && half < projectCap) amounts.push({ usd: half, description: 'Half the project limit' })
    if (1 < projectCap && Math.abs(half - 1) > 0.001) amounts.push({ usd: 1, description: 'A small task' })
  } else {
    amounts.push({ usd: 1, description: 'A small task' }, { usd: 5, description: 'A bigger task' })
  }
  amounts.sort((a, b) => a.usd - b.usd)
  for (const a of amounts) out.push({ value: cents(a.usd), label: money(a.usd), description: a.description, text: cents(a.usd) })
  out.push({ value: SPEND_CUSTOM, label: 'Custom', description: 'Type an amount', text: '' })
  return out
}

/** Which choice the selector shows: Custom while the field is open, else the preset whose amount is typed, else Custom. */
export function spendLimitChoice(options: readonly SpendLimitOption[], text: string, custom: boolean): string {
  if (custom) return SPEND_CUSTOM
  const t = text.trim().replace(/^\$/, '')
  if (t === '') return SPEND_DEFAULT
  const n = Number(t)
  const hit = options.find((o) => o.value !== SPEND_DEFAULT && o.value !== SPEND_CUSTOM && Number.isFinite(n) && Number(o.text) === n)
  return hit ? hit.value : SPEND_CUSTOM
}

/** "Lead, Writer, Editor" for a group's roles, capped so a big group stays one line ("and 4 more"). */
export function roleNamesLine(names: readonly string[], max = 3): string {
  if (names.length <= max) return names.join(', ')
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`
}

export interface PickUpRun {
  id: string
  summary: RunSummary
  at: number
}

/**
 * Earlier work runs of the project for "Or pick up from": one row per conversation (its newest run), newest first,
 * only runs that are no longer open (open ones are listed as "Other runs" already).
 */
export function pickUpRuns(summaries: readonly RunSummary[], limit = 3): PickUpRun[] {
  const out: PickUpRun[] = []
  for (const g of chainGroups(summaries)) {
    if (out.length >= limit) break
    if (g.first.kind !== 'work' || isOrgChangeRun(g.first) || g.members.some((m) => isOpenStatus(m.status))) continue
    out.push({ id: g.newest.id, summary: g.first, at: lastActivityAt(g.newest) })
  }
  return out
}

/** What "Save as a schedule instead" hands the schedule editor (ScheduleEditor's `initial` prop). */
export interface ScheduleSeed {
  projectId?: string
  prompt?: string
  single?: boolean
  /** A short name from the first line of the prompt. */
  name?: string
  /** The New run page's own model pick, when it made one. */
  model?: { model: string; connection: ConnectionId } | null
  /** Carried only when it is no wider than the project's mode and not Bypass (a schedule refuses Bypass on save). */
  permissionMode?: PermissionMode | null
  /** The per-run limit in USD. */
  budgetUsd?: number | null
  /** What the user set on New run that a schedule cannot hold, in plain words ("the roles you left out"). */
  notKept?: string[]
}

/** A short schedule name: the first non-empty line, cut at a word boundary near `max` characters, with an ellipsis. */
export function shortScheduleName(prompt: string, max = 48): string {
  const line = (prompt.split('\n').find((l) => l.trim()) ?? '').replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space >= max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`
}

/**
 * The schedule editor's starting values from the New run draft: every setting a schedule can hold (model, spend limit,
 * permission mode, one assistant instead of the team) is carried; the ones it cannot hold are named in `notKept`.
 * A permission mode wider than the project's is not carried, and neither is Bypass.
 */
export function scheduleSeed(input: {
  projectId: string
  prompt: string
  single: boolean
  projectMode: PermissionMode
  pickedMode: PermissionMode | null
  pickedModel: { model: string; connection: ConnectionId } | null
  limitUsd: number | null
  excludedCount: number
  pickedEffort: boolean
  pickedGoal: boolean
}): ScheduleSeed {
  const notKept: string[] = []
  if (input.excludedCount > 0) notKept.push(input.excludedCount === 1 ? 'the role you left out' : 'the roles you left out')
  if (input.pickedEffort) notKept.push('the effort you chose')
  if (input.pickedGoal) notKept.push('the goal you chose')
  let permissionMode: PermissionMode | null = null
  if (input.pickedMode && input.pickedMode !== input.projectMode) {
    const allowed = (SCHEDULE_PERMISSION_MODES as readonly PermissionMode[]).includes(input.pickedMode) && isNarrowingMode(input.projectMode, input.pickedMode)
    if (allowed) permissionMode = input.pickedMode
    else notKept.push('a permission mode that asks less than the project’s')
  }
  const limit = input.limitUsd !== null && input.limitUsd <= SCHEDULE_BUDGET_MAX_USD ? input.limitUsd : null
  return {
    projectId: input.projectId,
    prompt: input.prompt,
    single: input.single,
    name: shortScheduleName(input.prompt),
    model: input.pickedModel,
    permissionMode,
    budgetUsd: limit,
    notKept
  }
}
