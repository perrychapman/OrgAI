/**
 * Saved order of the sidebar's project rows (one list per group). Pure; the order is a view preference of this window
 * kept in localStorage, so no shared type, IPC or main change is involved. Docs: pages/Shell.md "Sidebar drag and reorder".
 */

export const SIDEBAR_ORDER_KEY = 'orgai.sidebarOrder'

export type OrderGroup = 'code' | 'engagement'

export interface SidebarOrder {
  v: 1
  code: string[]
  engagement: string[]
  clients?: string[]
}

const MAX_IDS = 2000

export function emptySidebarOrder(): SidebarOrder {
  return { v: 1, code: [], engagement: [] }
}

function cleanIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  for (const v of value) if (typeof v === 'string' && v && !seen.has(v) && seen.size < MAX_IDS) seen.add(v)
  return [...seen]
}

/** Read the saved order; junk, a wrong version or unavailable storage give an empty order. */
export function readSidebarOrder(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): SidebarOrder {
  try {
    const raw = storage?.getItem(SIDEBAR_ORDER_KEY)
    if (!raw) return emptySidebarOrder()
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || (parsed as { v?: unknown }).v !== 1) return emptySidebarOrder()
    const o = parsed as Partial<SidebarOrder>
    const clients = cleanIds(o.clients)
    return { v: 1, code: cleanIds(o.code), engagement: cleanIds(o.engagement), ...(clients.length ? { clients } : {}) }
  } catch {
    return emptySidebarOrder()
  }
}

export function writeSidebarOrder(order: SidebarOrder, storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): void {
  try {
    storage?.setItem(SIDEBAR_ORDER_KEY, JSON.stringify({ v: 1, code: order.code.slice(0, MAX_IDS), engagement: order.engagement.slice(0, MAX_IDS), clients: order.clients?.slice(0, MAX_IDS) }))
  } catch {
    // Storage may be unavailable or full; the order then lasts for this session only.
  }
}

/**
 * Items in saved order. Ids that are not saved yet (a new project) come first, in their incoming order (newest first,
 * as the store lists them); saved ids that are not in `items` are skipped.
 */
export function orderProjects<T extends { id: string }>(items: readonly T[], saved: readonly string[]): T[] {
  const rank = new Map<string, number>()
  saved.forEach((id, i) => {
    if (!rank.has(id)) rank.set(id, i)
  })
  const fresh: T[] = []
  const known: T[] = []
  for (const it of items) (rank.has(it.id) ? known : fresh).push(it)
  known.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0))
  return [...fresh, ...known]
}

/** A copy of `order` with `id` at `toIndex` (clamped). The same array when nothing changes. */
export function moveWithin(order: readonly string[], id: string, toIndex: number): string[] {
  const from = order.indexOf(id)
  if (from < 0) return order as string[]
  const to = Math.max(0, Math.min(order.length - 1, Math.trunc(toIndex)))
  if (to === from) return order as string[]
  const next = order.filter((x) => x !== id)
  next.splice(to, 0, id)
  return next
}

/**
 * Moves `id` to `toIndex` among the ids of `subset` only (a client sub-group). The subset's slots in `order` keep their
 * places, so other rows and the first-seen order of the sub-groups do not move.
 */
export function moveWithinSubset(order: readonly string[], subset: readonly string[], id: string, toIndex: number): string[] {
  const inOrder = order.filter((x) => subset.includes(x))
  const moved = moveWithin(inOrder, id, toIndex)
  if (moved === inOrder) return order as string[]
  let k = 0
  return order.map((x) => (subset.includes(x) ? moved[k++] : x))
}

/** Drops ids that no longer exist, and repeats. */
export function pruneOrder(order: SidebarOrder, liveIds: Iterable<string>): SidebarOrder {
  const live = new Set(liveIds)
  const keep = (ids: readonly string[]): string[] => cleanIds(ids.filter((id) => live.has(id)))
  return { ...order, code: keep(order.code), engagement: keep(order.engagement) }
}

export function sameOrder(a: SidebarOrder, b: SidebarOrder): boolean {
  const eq = (x: readonly string[], y: readonly string[]): boolean => x.length === y.length && x.every((v, i) => v === y[i])
  return eq(a.code, b.code) && eq(a.engagement, b.engagement) && eq(a.clients ?? [], b.clients ?? [])
}

/**
 * The full order for the projects now listed (`incoming`, newest first per group): new projects first, saved ones in
 * saved order, vanished ones dropped. Writing this when it differs from the saved order keeps a later save of a project
 * (which changes the incoming order) from reshuffling the list.
 */
export function resolveOrder(saved: SidebarOrder, incoming: { code: readonly string[]; engagement: readonly string[]; clients?: readonly string[] }): SidebarOrder {
  const group = (ids: readonly string[], savedIds: readonly string[]): string[] => orderProjects(ids.map((id) => ({ id })), savedIds).map((x) => x.id)
  const next = { ...saved, code: group(incoming.code, saved.code), engagement: group(incoming.engagement, saved.engagement) }
  if (next.clients && incoming.clients) {
    const live = new Set(incoming.clients)
    next.clients = next.clients.filter((key) => live.has(key))
  }
  return next
}

/** "Moved Quarry up. Position 2 of 4 in Code projects." (position is 1-based). */
export function movedText(name: string, direction: 'up' | 'down', position: number, total: number, groupName: string): string {
  return `Moved ${name} ${direction}. Position ${position} of ${total} in ${groupName}.`
}

/** "Already first in Acme." / "Already last in Code projects." */
export function edgeText(direction: 'up' | 'down', groupName: string): string {
  return `Already ${direction === 'up' ? 'first' : 'last'} in ${groupName}.`
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}
