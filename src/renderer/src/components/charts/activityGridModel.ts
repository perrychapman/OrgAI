/**
 * Pure model of the activity grid (Charts.md section 9): the keyboard moves of its one focus group, the words for a cell
 * (tooltip and screen reader), the default active cell and the table view. The data model is lib/activityMap.ts (14 days,
 * six four-hour blocks, `future` cells); this file adds nothing to it.
 *
 * A block later today is `future`: an outline and "Later today", never a zero. A block that started with no run is `zero`:
 * a flat surface and "No runs".
 */
import { blockRange } from '../../lib/activityMap'
import type { ChartColumn, ChartRow } from '../usage/ChartTable'

export interface GridCell {
  runs: number
  state: 'zero' | 'some' | 'future'
  /** 0..1 share of the busiest block. */
  strength: number
}

export interface GridDay {
  /** Local calendar day, YYYY-MM-DD. */
  key: string
  today: boolean
  /** "Wed 4 Nov". Without it the label is made from `key`. */
  name?: string
  /** Blocks oldest first, one per row. */
  cells: readonly GridCell[]
}

/** The active cell: a day (column) and a block (row). */
export interface GridPos {
  day: number
  block: number
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "Tue 9 Dec" from a YYYY-MM-DD key (calendar parts only, so no time zone can shift the day). */
export function dayNameOf(day: Pick<GridDay, 'key' | 'name'>): string {
  if (day.name) return day.name
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.key)
  if (!m) return day.key
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

const plural = (n: number): string => `${n} ${n === 1 ? 'run' : 'runs'}`

/** The cell's value in words: "3 runs", "No runs", "Later today". */
export function cellValueText(cell: GridCell): string {
  if (cell.state === 'future') return 'Later today'
  return cell.runs > 0 ? plural(cell.runs) : 'No runs'
}

/** The tooltip: title "Tue 9 Dec, 12:00 to 16:00", total "3 runs" (or "Later today"). */
export function cellTooltip(day: GridDay, block: number): { title: string; total: string } | null {
  const cell = day.cells[block]
  if (!cell) return null
  return { title: `${dayNameOf(day)}, ${blockRange(block)}`, total: cellValueText(cell) }
}

/** What a screen reader hears when the cell takes focus: "Tue 9 Dec, 12:00 to 16:00: 3 runs". */
export function cellSentence(day: GridDay, block: number): string {
  const t = cellTooltip(day, block)
  return t ? `${t.title}: ${t.total}` : ''
}

/** Where a key moves the active cell, or null when it is not a grid key. Ctrl+Home and Ctrl+End go to the first and last cell. */
export function moveGrid(cur: GridPos, key: string, dims: { days: number; blocks: number }, ctrl = false): GridPos | null {
  const { days, blocks } = dims
  if (days <= 0 || blocks <= 0) return null
  const day = Math.max(0, Math.min(days - 1, cur.day))
  const block = Math.max(0, Math.min(blocks - 1, cur.block))
  switch (key) {
    case 'ArrowLeft':
      return { day: Math.max(0, day - 1), block }
    case 'ArrowRight':
      return { day: Math.min(days - 1, day + 1), block }
    case 'ArrowUp':
      return { day, block: Math.max(0, block - 1) }
    case 'ArrowDown':
      return { day, block: Math.min(blocks - 1, block + 1) }
    case 'Home':
      return ctrl ? { day: 0, block: 0 } : { day: 0, block }
    case 'End':
      return ctrl ? { day: days - 1, block: blocks - 1 } : { day: days - 1, block }
    default:
      return null
  }
}

/** The Tab stop when the grid takes focus: today's latest block that has started, else the newest day's first block. */
export function defaultCell(days: readonly GridDay[]): GridPos {
  if (days.length === 0) return { day: 0, block: 0 }
  const di = days.findIndex((d) => d.today)
  const day = di >= 0 ? di : days.length - 1
  const cells = days[day]!.cells
  let block = 0
  for (let b = 0; b < cells.length; b++) if (cells[b]!.state !== 'future') block = b
  return { day, block }
}

/** The ramp's four legend steps ("Fewer" to "More"), as `--v` percentages. */
export const RAMP_STEPS: readonly number[] = [10, 35, 60, 90]

/** The cell's `--v`: strength as a percentage; a zero or future cell has none (the flat tile or an outline). */
export const cellV = (cell: GridCell): number => (cell.state === 'some' ? Math.round(Math.max(0, Math.min(1, cell.strength)) * 100) : 0)

export interface ActivityTable {
  caption: string
  columns: ChartColumn[]
  rows: ChartRow[]
}

/** The table alternative: one row per day, one column per four-hour block, the total last. A later block reads "Later". */
export function activityTable(days: readonly GridDay[], rowLabels: readonly string[], caption: string): ActivityTable {
  const columns: ChartColumn[] = [
    { key: 'day', label: 'Day' },
    ...rowLabels.map((_, b) => ({ key: `b${b}`, label: blockRange(b), numeric: true })),
    { key: 'total', label: 'Total', numeric: true }
  ]
  const rows: ChartRow[] = days.map((d) => {
    const total = d.cells.reduce((n, c) => n + (c.state === 'future' ? 0 : c.runs), 0)
    return {
      key: d.key,
      cells: [dayNameOf(d), ...d.cells.map((c) => (c.state === 'future' ? 'Later' : String(c.runs))), String(total)],
      sort: [d.key, ...d.cells.map((c) => (c.state === 'future' ? null : c.runs)), total],
      ...(d.today ? { data: { today: 'true' } } : {})
    }
  })
  return { caption, columns, rows }
}
