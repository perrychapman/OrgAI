/**
 * The "Add from your library" pop-up's model (app redesign P5, pages/Schedules.md "Library pop-up"; F5 A4): one list of
 * services (MCP library entries made from a connector), own tools (other MCP library entries) and skills (the skill
 * library), each with its `ScheduleUse` key. Names and descriptions are imported text: shown as plain text only. Picking
 * an item only names it in `Schedule.uses`; nothing is linked, installed, granted or enabled, and an item the target
 * project does not give to the run's team is left out when the schedule runs (main writes a note in the history).
 */
import type { ConnectorInfo, McpLibraryInfo, ScheduleTarget, ScheduleUse, SkillLibraryInfo } from '@shared/types'
import { SCHEDULE_USES_MAX } from '@shared/types'

export type LibraryGroup = 'services' | 'tools' | 'skills'
export const LIBRARY_GROUPS: readonly { id: LibraryGroup; label: string }[] = [
  { id: 'services', label: 'Services' },
  { id: 'tools', label: 'Your own tools' },
  { id: 'skills', label: 'Skills' }
]

export interface LibraryItem {
  key: string
  use: ScheduleUse
  group: LibraryGroup
  name: string
  /** One plain line under the name. */
  meta: string
  /** Services and tools: ready to use (authorized, no secret missing); skills: null (nothing to connect). */
  connected: boolean | null
  /** Ids of the projects that link the item (a skill: only where a role holds the grant). */
  projects: string[]
}

export const useKey = (u: ScheduleUse): string => `${u.kind}:${u.libraryId}`

const oneLine = (s: unknown, max = 120): string => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** Every item, in group order then by name. Bad entries (no id) are skipped. */
export function libraryItems(input: { skills?: readonly SkillLibraryInfo[] | null; mcp?: readonly McpLibraryInfo[] | null; connectors?: readonly ConnectorInfo[] | null }): LibraryItem[] {
  const out: LibraryItem[] = []
  const byEntry = new Map<string, ConnectorInfo>()
  for (const c of input.connectors ?? []) if (c?.library?.entry?.id) byEntry.set(c.library.entry.id, c)
  for (const info of input.mcp ?? []) {
    const e = info?.entry
    if (!e?.id) continue
    const conn = byEntry.get(e.id)
    const service = !!e.connectorId || !!conn
    const ready = (info.auth?.state === 'authorized' || info.auth?.state === 'notRequired') && (info.missingSecrets?.length ?? 0) === 0
    const connected = conn ? conn.state === 'connected' : ready
    const kindWords = e.transport === 'stdio' ? 'Local command' : 'Remote server'
    out.push({
      key: useKey({ kind: 'mcp', libraryId: e.id }),
      use: { kind: 'mcp', libraryId: e.id },
      group: service ? 'services' : 'tools',
      name: oneLine(conn?.connector?.name || e.name, 80) || 'Unnamed',
      meta: oneLine(service ? conn?.connector?.description || e.description || '' : [kindWords, oneLine(e.description)].filter(Boolean).join(' · ')),
      connected,
      projects: (info.usedBy ?? []).map((u) => u.projectId)
    })
  }
  for (const info of input.skills ?? []) {
    const e = info?.entry
    if (!e?.id) continue
    out.push({
      key: useKey({ kind: 'skill', libraryId: e.id }),
      use: { kind: 'skill', libraryId: e.id },
      group: 'skills',
      name: oneLine(e.name, 80) || 'Unnamed',
      meta: oneLine(e.description),
      connected: null,
      projects: (info.usedBy ?? []).filter((u) => (u.roleNames ?? []).length > 0).map((u) => u.projectId)
    })
  }
  const order: Record<LibraryGroup, number> = { services: 0, tools: 1, skills: 2 }
  return out.sort((a, b) => order[a.group] - order[b.group] || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

export function groupCounts(items: readonly LibraryItem[]): Record<LibraryGroup | 'all', number> {
  const c = { all: items.length, services: 0, tools: 0, skills: 0 }
  for (const i of items) c[i.group]++
  return c
}

/** The items shown: one group or all, a case-insensitive search on name and meta, "Connected only" keeps skills. */
export function filterLibrary(items: readonly LibraryItem[], f: { group: LibraryGroup | 'all'; query: string; connectedOnly: boolean }): LibraryItem[] {
  const q = f.query.trim().toLowerCase()
  return items.filter((i) => (f.group === 'all' || i.group === f.group) && (!f.connectedOnly || i.connected !== false) && (!q || i.name.toLowerCase().includes(q) || i.meta.toLowerCase().includes(q)))
}

export function hasUse(uses: readonly ScheduleUse[], u: ScheduleUse): boolean {
  return uses.some((x) => x.kind === u.kind && x.libraryId === u.libraryId)
}

/** Add or remove one item; adding past SCHEDULE_USES_MAX is refused (returns the list unchanged). */
export function toggleUse(uses: readonly ScheduleUse[], u: ScheduleUse): ScheduleUse[] {
  if (hasUse(uses, u)) return uses.filter((x) => !(x.kind === u.kind && x.libraryId === u.libraryId))
  if (uses.length >= SCHEDULE_USES_MAX) return [...uses]
  return [...uses, { kind: u.kind, libraryId: u.libraryId }]
}

export interface UseLabel {
  key: string
  name: string
  /** "skill", "service", "tool" or "not in your library". */
  kind: string
  /** Services and tools that are not connected or not ready. */
  notConnected: boolean
  missing: boolean
}

/** The chips of a schedule's uses, in stored order. A use whose item left the library says so (main leaves it out). */
export function useLabels(uses: readonly ScheduleUse[] | undefined, items: readonly LibraryItem[] | null): UseLabel[] {
  return (uses ?? []).map((u) => {
    const key = useKey(u)
    const item = items?.find((i) => i.key === key)
    if (!item) return { key, name: items ? 'Not in your library' : u.kind === 'skill' ? 'A skill' : 'A tool', kind: items ? 'not in your library' : u.kind === 'skill' ? 'skill' : 'tool', notConnected: false, missing: !!items }
    return { key, name: item.name, kind: item.group === 'skills' ? 'skill' : item.group === 'services' ? 'service' : 'tool', notConnected: item.connected === false, missing: false }
  })
}

/** Whether the target project gives the item to a run: null for a Chat target (uses do not apply). */
export function inTargetProject(item: LibraryItem, target: ScheduleTarget): boolean | null {
  if (target.kind !== 'team') return null
  return item.projects.includes(target.projectId)
}

/** "3 in use by this schedule". */
export function inUseText(n: number): string {
  return `${n} in use by this schedule`
}

export const CHAT_NO_USES = 'A Chat schedule cannot use skills or tools from your library. Choose a team run to add them.'
export const USES_LEFT_OUT_NOTE = 'A schedule only names what it uses. Anything its project does not give to the run’s team is left out when it runs, with a note in the history. Nothing is linked, installed or turned on here.'
