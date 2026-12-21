import type { AgentInstance, AgentState } from '@shared/types'
import { isWorkingAgent } from '../../lib/agentActivity'

export const agentWord: Record<AgentState, string> = {
  starting: 'Starting', thinking: 'Thinking', tool: 'Working', delegating: 'Delegating',
  waiting: 'Needs you', idle: 'Idle', done: 'Finished', error: 'Failed'
}

type BranchAgent = Pick<AgentInstance, 'id' | 'parentId' | 'state' | 'startedAt'>
export interface Position { x: number; y: number }
export interface Branch extends Position { id: string; from: string | null; width: number }

/** Keep the lead in the middle. Use real parent IDs and, when possible, place
 * children farther out on their parent's side. Broken ancestry is never invented.
 * A bounded visible roster keeps the layout cheap even in long-running sessions. */
export function voiceTree(agents: readonly BranchAgent[], root: string, width: number, height: number) {
  const compact = width < 415 || height < 205
  const rest = agents.filter(a => a.id !== root)
  const byId = new Map(agents.map(a => [a.id, a]))
  const nested = rest.some(a => a.parentId && a.parentId !== root && byId.has(a.parentId))
  // Leave room below the wave for its live state and above the outer nodes
  // for Team activity. Split a manager and its reports into separate columns.
  const center = { x: width / 2, y: height / 2 - (compact ? 8 : 16) }
  const radius = Math.max(0, Math.min(height * .39, (height - (compact ? 26 : 48)) / 2.19,
    width * (nested ? .15 : rest.length ? .196 : .37), 230))
  const room = Math.max(1, width / 2 - radius - 6)
  const tall = width >= 780 && height >= 340
  const maxColumns = Math.max(1, Math.min(3, Math.floor(room / (nested ? 79 : 125))))
  const top = compact ? 53 : tall ? 73 : 66
  const bottom = height - (compact ? 48 : tall ? 84 : 73)
  const maxRows = Math.max(1, Math.min(5, Math.floor((bottom - top) / (compact ? 71 : tall ? 117 : 99)) + 1))
  const slots = maxRows * maxColumns * 2
  const rank = (a: BranchAgent) => a.state === 'waiting' ? 0 : isWorkingAgent(a.state) ? 1 : a.state === 'error' ? 2 : 3
  // Stable order within the visible roster, with active reports first when space is tight.
  const ordered = [...rest].sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id))
  const priority = ordered.length <= slots ? ordered :
    [...ordered].sort((a, b) => rank(a) - rank(b) || b.startedAt - a.startedAt)
  const visible = new Set<string>()
  for (const agent of priority) {
    if (visible.size >= slots) break
    // Preserve the path to the lead before filling the remaining slots with
    // older siblings. The bound also breaks malformed cycles and deep chains.
    const path = new Set<string>()
    let next: BranchAgent | undefined = agent
    while (next && next.id !== root && !path.has(next.id) && !visible.has(next.id) && path.size < slots) {
      path.add(next.id)
      next = next.parentId ? byId.get(next.parentId) : undefined
    }
    for (const id of [...path].reverse()) if (visible.size < slots) visible.add(id)
  }
  type Placement = { side: number; column: number; from: string | null }
  const positions = new Map<string, Placement>()
  const lanes: string[][][] = [[], []]
  const counts = [0, 0]
  const place = (id: string, path: Set<string>) => {
    if (positions.has(id) || path.has(id) || !visible.has(id)) return
    path.add(id)
    const parent = byId.get(id)?.parentId
    if (parent && parent !== root) place(parent, path)
    const prev = parent ? positions.get(parent) : undefined
    const from = parent === root && byId.has(root) ? root : prev ? parent! : null
    let side = prev?.side ?? (counts[0] <= counts[1] ? 0 : 1)
    if (counts[side] >= maxColumns * maxRows) side = 1 - side
    const lane = lanes[side]
    let column = prev && prev.side === side ? Math.min(maxColumns - 1, prev.column + 1) : 0
    if ((lane[column]?.length ?? 0) >= maxRows) {
      column = 0
      while ((lane[column]?.length ?? 0) >= maxRows) column++
    }
    ;(lane[column] ??= []).push(id)
    counts[side]++
    positions.set(id, { side, column, from })
  }
  for (const agent of ordered) if (visible.has(agent.id)) place(agent.id, new Set())
  const branches: Branch[] = []
  for (const [id, position] of positions) {
    const { side, column, from } = position
    const lane = lanes[side][column]
    const gap = room / lanes[side].length
    const span = Math.max(0, Math.min(bottom - top, (lane.length - 1) * (column ? 226 : 156)))
    const u = lane.length > 1 ? lane.indexOf(id) / (lane.length - 1) - 0.5 : 0
    const offset = radius + gap * (column + .5) - (lanes[side].length === 1 ? Math.abs(u) * Math.min(36, gap * .18) : 0)
    const middle = Math.max(top + span / 2, Math.min(bottom - span / 2, center.y - (column ? 7 : 0)))
    branches.push({ id, from, x: center.x + (side === 0 ? -offset : offset),
      y: bottom < top ? height / 2 : middle + u * span, width: Math.max(44, Math.min(156, gap - 5)) })
  }
  return { center, radius, branches, compact, hidden: rest.length - branches.length }
}

/** Tangent ends keep the links clear of both circular endpoints. */
export function wirePath(from: Position, to: Position, radius: number, root: boolean, compact: boolean, center?: Position): string {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.max(1, Math.hypot(dx, dy))
  const unit = compact ? 16 : 23
  // At very small sizes the only free slot can be across the lead. Route
  // above the orb so the child does not appear to be a direct report.
  if (!root && center && (from.x - center.x) * (to.x - center.x) < 0) {
    const top = Math.max(3, center.y - radius * 1.18 - 9)
    return 'M' + from.x + ',' + (from.y - unit) + ' Q' + from.x + ',' + top + ' ' + center.x + ',' + top +
      ' T' + to.x + ',' + (to.y - unit)
  }
  const start = root ? radius * 0.92 : unit
  const horizontal = Math.abs(dx) >= 42
  const x1 = from.x + (!root && horizontal ? Math.sign(dx) : dx / length) * start
  const y1 = from.y + (!root && horizontal ? 0 : dy / length * start)
  const x2 = to.x - (horizontal ? Math.sign(dx) : dx / length) * unit
  const y2 = to.y - (horizontal ? 0 : dy / length * unit)
  if (Math.abs(dx) < 42) {
    const bend = Math.min(52, length * 0.46)
    return 'M' + x1 + ',' + y1 + ' C' + (x1 + bend) + ',' + y1 + ' ' + (x2 + bend) + ',' + y2 + ' ' + x2 + ',' + y2
  }
  const mid = (x1 + x2) / 2
  return 'M' + x1 + ',' + y1 + ' C' + mid + ',' + y1 + ' ' + mid + ',' + y2 + ' ' + x2 + ',' + y2
}
