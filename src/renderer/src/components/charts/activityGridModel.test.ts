import { describe, expect, it } from 'vitest'
import { activityMap } from '../../lib/activityMap'
import { activityTable, cellSentence, cellTooltip, cellV, dayNameOf, defaultCell, moveGrid, type GridDay } from './activityGridModel'

const cell = (runs: number, state: 'zero' | 'some' | 'future' = runs > 0 ? 'some' : 'zero', strength = runs > 0 ? 0.5 : 0) => ({ runs, state, strength })
const day = (key: string, cells: ReturnType<typeof cell>[], today = false, name?: string): GridDay => ({ key, today, cells, ...(name ? { name } : {}) })

const six = (...runs: number[]) => runs.map((r) => cell(r))
const days: GridDay[] = [
  day('2025-12-08', six(0, 0, 1, 3, 0, 0), false, 'Mon 8 Dec'),
  day('2025-12-09', six(0, 0, 0, 3, 2, 0)),
  day('2025-12-10', [cell(0), cell(1), cell(2), cell(0, 'zero'), cell(0, 'future'), cell(0, 'future')], true)
]

describe('words', () => {
  it('names the day from its key when no name is given', () => {
    expect(dayNameOf(days[1]!)).toBe('Tue 9 Dec')
    expect(dayNameOf(days[0]!)).toBe('Mon 8 Dec')
    expect(dayNameOf({ key: 'odd' })).toBe('odd')
  })

  it('writes the tooltip as day, block range and runs', () => {
    expect(cellTooltip(days[1]!, 3)).toEqual({ title: 'Tue 9 Dec, 12:00 to 16:00', total: '3 runs' })
    expect(cellTooltip(days[1]!, 2)).toEqual({ title: 'Tue 9 Dec, 08:00 to 12:00', total: 'No runs' })
    expect(cellTooltip(days[0]!, 2)!.total).toBe('1 run')
    expect(cellTooltip(days[0]!, 9)).toBeNull()
  })

  it('says a block later today is later, never zero', () => {
    expect(cellTooltip(days[2]!, 4)).toEqual({ title: 'Wed 10 Dec, 16:00 to 20:00', total: 'Later today' })
    expect(cellSentence(days[2]!, 5)).toBe('Wed 10 Dec, 20:00 to 00:00: Later today')
    expect(cellSentence(days[2]!, 5)).not.toMatch(/No runs|0 runs/)
  })

  it('reads a cell as one sentence for the screen reader', () => {
    expect(cellSentence(days[1]!, 3)).toBe('Tue 9 Dec, 12:00 to 16:00: 3 runs')
  })
})

describe('cellV', () => {
  it('is the strength as a percentage for a cell with runs, and nothing for zero and future', () => {
    expect(cellV(cell(2, 'some', 0.5))).toBe(50)
    expect(cellV(cell(1, 'some', 0.12))).toBe(12)
    expect(cellV(cell(0))).toBe(0)
    expect(cellV(cell(0, 'future'))).toBe(0)
    expect(cellV(cell(1, 'some', 4))).toBe(100)
  })
})

describe('moveGrid', () => {
  const dims = { days: 14, blocks: 6 }
  it('moves one cell with the arrow keys and clamps at the edges', () => {
    expect(moveGrid({ day: 5, block: 2 }, 'ArrowRight', dims)).toEqual({ day: 6, block: 2 })
    expect(moveGrid({ day: 5, block: 2 }, 'ArrowLeft', dims)).toEqual({ day: 4, block: 2 })
    expect(moveGrid({ day: 5, block: 2 }, 'ArrowDown', dims)).toEqual({ day: 5, block: 3 })
    expect(moveGrid({ day: 5, block: 2 }, 'ArrowUp', dims)).toEqual({ day: 5, block: 1 })
    expect(moveGrid({ day: 0, block: 0 }, 'ArrowLeft', dims)).toEqual({ day: 0, block: 0 })
    expect(moveGrid({ day: 0, block: 0 }, 'ArrowUp', dims)).toEqual({ day: 0, block: 0 })
    expect(moveGrid({ day: 13, block: 5 }, 'ArrowRight', dims)).toEqual({ day: 13, block: 5 })
    expect(moveGrid({ day: 13, block: 5 }, 'ArrowDown', dims)).toEqual({ day: 13, block: 5 })
  })

  it('jumps to the row ends with Home and End and to the corners with Ctrl', () => {
    expect(moveGrid({ day: 5, block: 2 }, 'Home', dims)).toEqual({ day: 0, block: 2 })
    expect(moveGrid({ day: 5, block: 2 }, 'End', dims)).toEqual({ day: 13, block: 2 })
    expect(moveGrid({ day: 5, block: 2 }, 'Home', dims, true)).toEqual({ day: 0, block: 0 })
    expect(moveGrid({ day: 5, block: 2 }, 'End', dims, true)).toEqual({ day: 13, block: 5 })
  })

  it('ignores other keys and an empty grid', () => {
    expect(moveGrid({ day: 1, block: 1 }, 'Tab', dims)).toBeNull()
    expect(moveGrid({ day: 1, block: 1 }, 'Escape', dims)).toBeNull()
    expect(moveGrid({ day: 0, block: 0 }, 'ArrowRight', { days: 0, blocks: 6 })).toBeNull()
  })

  it('clamps a stale position', () => {
    expect(moveGrid({ day: 40, block: 9 }, 'ArrowLeft', dims)).toEqual({ day: 12, block: 5 })
  })
})

describe('defaultCell', () => {
  it('starts at today\'s latest block that has begun', () => {
    expect(defaultCell(days)).toEqual({ day: 2, block: 3 })
  })
  it('falls back to the newest day, first block', () => {
    expect(defaultCell([day('a', six(0, 0, 0, 0, 0, 0)), day('b', six(0, 0, 0, 0, 0, 5))])).toEqual({ day: 1, block: 5 })
    expect(defaultCell([])).toEqual({ day: 0, block: 0 })
  })
})

describe('against the real map model', () => {
  it('a later block today comes through as future with words, never zero', () => {
    const now = new Date(2025, 11, 10, 9, 30).getTime()
    const map = activityMap([{ id: 'r1', startedAt: new Date(2025, 11, 10, 8, 5).getTime() }], now)
    const gd: GridDay[] = map.days.map((d) => ({ key: d.key, today: d.today, name: d.name, cells: d.cells }))
    const today = gd[gd.length - 1]!
    expect(today.cells[2]!.state).toBe('some')
    expect(today.cells[3]!.state).toBe('future')
    expect(cellTooltip(today, 3)!.total).toBe('Later today')
    expect(defaultCell(gd)).toEqual({ day: 13, block: 2 })
  })
})

describe('activityTable', () => {
  it('has a row per day, a column per block and a total, later blocks as "Later"', () => {
    const t = activityTable(days, ['00', '04', '08', '12', '16', '20'], 'Runs by time of day')
    expect(t.columns.map((c) => c.label)).toEqual(['Day', '00:00 to 04:00', '04:00 to 08:00', '08:00 to 12:00', '12:00 to 16:00', '16:00 to 20:00', '20:00 to 00:00', 'Total'])
    expect(t.rows[1]!.cells).toEqual(['Tue 9 Dec', '0', '0', '0', '3', '2', '0', '5'])
    expect(t.rows[2]!.cells.slice(5)).toEqual(['Later', 'Later', '3'])
    expect(t.rows[2]!.sort![5]).toBeNull()
    expect(t.rows[2]!.data).toEqual({ today: 'true' })
  })
})
