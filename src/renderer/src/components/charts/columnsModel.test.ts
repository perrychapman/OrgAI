import { describe, expect, it } from 'vitest'
import {
  axisValue,
  columnsHint,
  columnsKeyStep,
  columnsTable,
  columnsView,
  COLUMN_POOL,
  slotAtX,
  slotFigure,
  slotSentence,
  slotTooltip,
  type ColumnSegment,
  type ColumnSlot,
  type ColumnsModelInput
} from './columnsModel'

const seg = (key: string, value: number, state: ColumnSegment['state'] = 'known', runs?: number): ColumnSegment => ({ key, value, state, ...(runs !== undefined ? { runs } : {}) })
const slot = (label: string, segments: ColumnSegment[], over: Partial<ColumnSlot> = {}): ColumnSlot => ({
  start: 0,
  label,
  state: 'known',
  segments,
  runs: 8,
  unpricedRuns: 0,
  ...over
})
const series = [
  { key: 'billing', name: 'Billing', index: 0 },
  { key: 'docs', name: 'Docs', index: 1 }
]
const base = (slots: ColumnSlot[], extra: Partial<ColumnsModelInput> = {}): ColumnsModelInput => ({ slots, metric: 'cost', series, ...extra })

describe('slot pool', () => {
  it('renders the pool, with slots past the data off', () => {
    const v = columnsView(base([slot('A', [seg('billing', 2)]), slot('B', [seg('billing', 4)])]))
    expect(v.slots).toHaveLength(COLUMN_POOL)
    expect(v.count).toBe(2)
    expect(v.slots.filter((s) => s.on)).toHaveLength(2)
    expect(v.slots.slice(2).every((s) => !s.on && s.heightPct === 0 && s.segments.length === 0)).toBe(true)
  })

  it('grows past the pool rather than dropping data, and honours a smaller pool', () => {
    const many = Array.from({ length: 40 }, (_, i) => slot(`d${i}`, [seg('billing', 1)]))
    expect(columnsView(base(many)).slots).toHaveLength(40)
    expect(columnsView(base([slot('A', [])], { poolSize: 24 })).slots).toHaveLength(24)
  })

  it('has a five-label axis on four intervals', () => {
    const v = columnsView(base([slot('A', [seg('billing', 3), seg('docs', 1.1)])]))
    expect(v.yLabels).toHaveLength(5)
    expect(v.ticks.ticks).toHaveLength(5)
    expect(v.yLabels[4]).toBe('$0')
    expect(v.ticks.max).toBeGreaterThanOrEqual(4.1)
  })

  it('uses a whole-number axis from 0 to 4 for a small run count', () => {
    const v = columnsView({ slots: [slot('A', [seg('billing', 1)])], metric: 'runs', series })
    expect(v.yLabels).toEqual(['4', '3', '2', '1', '0'])
  })
})

describe('bar geometry', () => {
  it('sizes a bar as a share of the axis maximum', () => {
    const v = columnsView(base([slot('A', [seg('billing', 4)]), slot('B', [seg('billing', 2)])]))
    const [a, b] = v.slots
    expect(a!.heightPct).toBe(100)
    expect(b!.heightPct).toBeCloseTo(50, 5)
  })

  it('stacks segments with flex-grow equal to their value and tokens for colour', () => {
    const v = columnsView(base([slot('A', [seg('billing', 3), seg('docs', 1), seg('zzz', 2)])]))
    const s = v.slots[0]!
    expect(s.single).toBe(false)
    expect(s.segments.map((x) => x.flex)).toEqual([3, 1, 2])
    expect(s.segments.map((x) => x.color)).toEqual(['var(--chart-s1)', 'var(--chart-s2)', 'var(--chart-other)'])
  })

  it('draws one series as a single accent bar with no segments', () => {
    const v = columnsView({ slots: [slot('A', [seg('billing', 3)])], metric: 'cost', series: [series[0]!] })
    expect(v.slots[0]!.single).toBe(true)
    expect(v.slots[0]!.segments).toEqual([])
    expect(v.slots[0]!.heightPct).toBeGreaterThan(0)
  })

  it('marks the current bucket, the picked one and dims the others', () => {
    const v = columnsView(base([slot('A', [seg('billing', 1)]), slot('B', [seg('billing', 1)])], { nowIndex: 1, pickedIndex: 0 }))
    expect(v.slots[1]!.now).toBe(true)
    expect(v.slots[0]!.picked).toBe(true)
    expect(v.slots[0]!.dimmed).toBe(false)
    expect(v.slots[1]!.dimmed).toBe(true)
  })

  it('dims the other series while one is highlighted', () => {
    const v = columnsView(base([slot('A', [seg('billing', 3), seg('docs', 1)])], { highlight: 'docs' }))
    expect(v.slots[0]!.segments.map((s) => s.dim)).toEqual([true, false])
  })

  it('keeps a tiny value as a real bar (the CSS minimum makes it 2 px)', () => {
    const v = columnsView(base([slot('A', [seg('billing', 100)]), slot('B', [seg('billing', 0.001)])]))
    expect(v.slots[1]!.state).toBe('known')
    expect(v.slots[1]!.heightPct).toBeGreaterThan(0)
  })
})

describe('unknown is never a zero bar', () => {
  const unknownSlot = slot('Mon 1 Dec', [seg('billing', 0, 'unknown', 3)], { state: 'unknown', runs: 3, unpricedRuns: 3 })

  it('draws the hatched slot (unknown) with no bar height and no segments', () => {
    const v = columnsView(base([unknownSlot, slot('B', [seg('billing', 4)])]))
    expect(v.slots[0]!.state).toBe('unknown')
    expect(v.slots[0]!.heightPct).toBe(0)
    expect(v.slots[0]!.segments).toEqual([])
  })

  it('adds nothing to the axis maximum', () => {
    expect(axisValue(base([unknownSlot]))).toBe(0)
  })

  it('reads "Not priced" in the tooltip, the sentence and the table, never $0', () => {
    const input = base([unknownSlot])
    const tip = slotTooltip(input, 0)!
    expect(tip.total).toBe('Not priced · 3 runs')
    expect(tip.lines[0]!.value).toBe('Not priced')
    const sentence = slotSentence(input, 0)
    expect(sentence).toBe('Mon 1 Dec: Not priced, 3 runs. Billing Not priced.')
    expect(sentence).not.toMatch(/\$0/)
    const row = columnsTable(input, 'cap').rows[0]!
    expect(row.cells[1]).toBe('Not priced')
    expect(row.sort![1]).toBeNull()
  })

  it('does not apply on the tokens or runs metrics', () => {
    const v = columnsView({ slots: [slot('A', [seg('billing', 500)], { state: 'unknown' })], metric: 'tokens', series })
    expect(v.slots[0]!.state).toBe('known')
  })

  it('an empty bucket has no bar and is not unknown', () => {
    const v = columnsView(base([slot('A', [], { state: 'empty', runs: 0 })]))
    expect(v.slots[0]!.on).toBe(true)
    expect(v.slots[0]!.state).toBe('empty')
    expect(v.slots[0]!.heightPct).toBe(0)
    expect(slotSentence(base([slot('A', [], { state: 'empty', runs: 0 })]), 0)).toBe('A: no runs.')
  })
})

describe('partly priced', () => {
  const partial = slot('Tue 2 Dec', [seg('billing', 3, 'partial'), seg('docs', 1.1)], { state: 'partial', runs: 8, unpricedRuns: 5 })

  it('stripes the lower-bound segment and says "+" in the tooltip', () => {
    const input = base([partial])
    const v = columnsView(input)
    expect(v.slots[0]!.state).toBe('partial')
    expect(v.slots[0]!.segments.map((s) => s.striped)).toEqual([true, false])
    expect(slotTooltip(input, 0)!.total).toBe('$4.10+ · 3 of 8 runs priced')
  })

  it('says "At least" to a screen reader', () => {
    expect(slotSentence(base([partial]), 0)).toBe('Tue 2 Dec: At least $4.10, 3 of 8 runs priced. Billing $3.00+, Docs $1.10.')
  })

  it('stripes the top segment when only unpriced runs make the slot partial', () => {
    const s = slot('X', [seg('billing', 3), seg('docs', 1)], { state: 'partial', unpricedRuns: 2 })
    expect(columnsView(base([s])).slots[0]!.segments.map((x) => x.striped)).toEqual([false, true])
  })

  it('stripes a single-series partial bar through its state', () => {
    const v = columnsView({ slots: [slot('A', [seg('billing', 3, 'partial')], { state: 'partial' })], metric: 'cost', series: [series[0]!] })
    expect(v.slots[0]!.state).toBe('partial')
    expect(v.slots[0]!.single).toBe(true)
  })
})

describe('hidden series', () => {
  const s1 = slot('A', [seg('billing', 3, 'known', 5), seg('docs', 9, 'known', 3)], { runs: 8 })

  it('is removed from the stack and from the axis maximum', () => {
    const all = columnsView(base([s1]))
    const hid = columnsView(base([s1], { hidden: new Set(['docs']) }))
    expect(all.ticks.max).toBeGreaterThanOrEqual(12)
    expect(hid.ticks.max).toBeLessThan(all.ticks.max)
    expect(hid.ticks.max).toBeGreaterThanOrEqual(3)
    expect(hid.slots[0]!.segments.map((s) => s.key)).toEqual(['billing'])
  })

  it('recounts runs from the visible segments and the figures from their values', () => {
    const f = slotFigure(s1, 'cost', new Set(['docs']))
    expect(f.total).toBe(3)
    expect(f.runs).toBe(5)
    expect(slotTooltip(base([s1], { hidden: new Set(['docs']) }), 0)!.total).toBe('$3.00 · 5 runs')
  })

  it('keeps the slot\'s run counts when the segments carry none (never "0 runs" for a priced bar)', () => {
    const plain = slot('A', [seg('billing', 3), seg('docs', 9)], { runs: 8 })
    expect(slotFigure(plain, 'cost', new Set(['docs'])).runs).toBe(8)
  })

  it('a slot whose only segments are hidden becomes empty, or unknown if they were unpriced', () => {
    expect(slotFigure(s1, 'cost', new Set(['billing', 'docs'])).state).toBe('empty')
    const u = slot('U', [seg('billing', 0, 'unknown', 3), seg('docs', 2, 'known', 1)], { state: 'partial', runs: 4, unpricedRuns: 3 })
    expect(slotFigure(u, 'cost', new Set(['docs'])).state).toBe('unknown')
  })

  it('never says "Nothing spent" when some runs have no price (review M1)', () => {
    // Hidden branch: the visible segment is a lower bound with nothing priced.
    const p = slot('P', [seg('billing', 0, 'partial', 3), seg('docs', 2, 'known', 1)], { state: 'partial', runs: 4, unpricedRuns: 1 })
    expect(slotFigure(p, 'cost', new Set(['docs'])).state).toBe('unknown')
    // Plain branch: a slot sent as empty while runs are unpriced.
    const e = slot('E', [], { state: 'empty', runs: 3, unpricedRuns: 2 })
    expect(slotFigure(e, 'cost').state).toBe('unknown')
    expect(slotTooltip(base([e]), 0)!.total).not.toMatch(/Nothing spent/)
  })
})

describe('previous period overlay', () => {
  it('draws a dashed rim, a hollow circle for unknown, nothing for empty or missing', () => {
    const cur = [slot('A', [seg('billing', 2)]), slot('B', [seg('billing', 2)]), slot('C', [seg('billing', 2)]), slot('D', [seg('billing', 2)])]
    const prev = [
      slot('a', [seg('billing', 4)]),
      slot('b', [seg('billing', 0, 'unknown')], { state: 'unknown', unpricedRuns: 2, runs: 2 }),
      slot('c', [], { state: 'empty', runs: 0 }),
      null
    ]
    const v = columnsView(base(cur, { previous: prev }))
    expect(v.slots[0]!.previous).toMatchObject({ kind: 'rim' })
    expect(v.slots[1]!.previous).toEqual({ kind: 'hollow', heightPct: 0 })
    expect(v.slots[2]!.previous).toBeNull()
    expect(v.slots[3]!.previous).toBeNull()
  })

  it('stretches the axis to the previous period and adds a tooltip line', () => {
    const cur = [slot('A', [seg('billing', 2)])]
    const prev = [slot('a', [seg('billing', 16)])]
    expect(axisValue(base(cur, { previous: prev }))).toBe(16)
    const tip = slotTooltip(base(cur, { previous: prev }), 0)!
    expect(tip.lines.at(-1)).toEqual({ mark: 'dashed', name: 'Previous', value: '$16.00' })
  })
})

describe('text', () => {
  it('reads the slot as one sentence', () => {
    const s = slot('Tue 9 Dec', [seg('billing', 3), seg('docs', 1.1)])
    expect(slotSentence(base([s]), 0)).toBe('Tue 9 Dec: $4.10, 8 runs. Billing $3.00, Docs $1.10.')
  })

  it('builds the tooltip with a swatch line per series and the mono total', () => {
    const s = slot('Tue 9 Dec', [seg('billing', 3), seg('docs', 1.1)])
    expect(slotTooltip(base([s]), 0)).toEqual({
      title: 'Tue 9 Dec',
      lines: [
        { series: 0, name: 'Billing', value: '$3.00' },
        { series: 1, name: 'Docs', value: '$1.10' }
      ],
      total: '$4.10 · 8 runs'
    })
  })

  it('has no series lines for a single series', () => {
    const s = slot('A', [seg('billing', 3)])
    expect(slotTooltip({ slots: [s], metric: 'cost', series: [series[0]!] }, 0)!.lines).toEqual([])
  })

  it('words tokens and runs', () => {
    const s = slot('A', [seg('billing', 1500), seg('docs', 500)])
    expect(slotSentence({ slots: [s], metric: 'tokens', series }, 0)).toMatch(/^A: \S+ tokens, 8 runs\. Billing \S+, Docs 500\.$/)
    const r = slot('A', [seg('billing', 3), seg('docs', 1)])
    expect(slotSentence({ slots: [r], metric: 'runs', series }, 0)).toBe('A: 4 runs. Billing 3 runs, Docs 1 run.')
  })

  it('returns nothing for a slot that does not exist', () => {
    expect(slotSentence(base([]), 0)).toBe('')
    expect(slotTooltip(base([]), 0)).toBeNull()
  })

  it('writes the hint with the unit and the pick key only when picking exists', () => {
    expect(columnsHint('day', true)).toMatch(/Enter narrows the page to the day/)
    expect(columnsHint('hour', false)).not.toMatch(/Enter/)
  })
})

describe('keyboard reducer', () => {
  const st = (index: number, tipVisible = true, hasPick = false) => ({ index, tipVisible, hasPick })

  it('moves with Left and Right and clamps at the ends', () => {
    expect(columnsKeyStep(st(2), 'ArrowRight', 5)).toMatchObject({ handled: true, index: 3 })
    expect(columnsKeyStep(st(2), 'ArrowLeft', 5)).toMatchObject({ handled: true, index: 1 })
    expect(columnsKeyStep(st(0), 'ArrowLeft', 5)).toMatchObject({ index: 0 })
    expect(columnsKeyStep(st(4), 'ArrowRight', 5)).toMatchObject({ index: 4 })
  })

  it('jumps with Home and End', () => {
    expect(columnsKeyStep(st(2), 'Home', 5)).toMatchObject({ index: 0 })
    expect(columnsKeyStep(st(2), 'End', 5)).toMatchObject({ index: 4 })
  })

  it('shows the tooltip again on any move, even after Escape hid it', () => {
    expect(columnsKeyStep(st(2, false), 'ArrowRight', 5)).toMatchObject({ tipVisible: true })
  })

  it('picks with Enter and Space and keeps the tooltip as it was', () => {
    expect(columnsKeyStep(st(2), 'Enter', 5)).toEqual({ handled: true, index: 2, tipVisible: true, effect: 'pick' })
    expect(columnsKeyStep(st(3, false), ' ', 5)).toEqual({ handled: true, index: 3, tipVisible: false, effect: 'pick' })
  })

  it('Escape hides the tooltip first, then clears a pick, then is not handled', () => {
    expect(columnsKeyStep(st(2, true, true), 'Escape', 5)).toEqual({ handled: true, index: 2, tipVisible: false })
    expect(columnsKeyStep(st(2, false, true), 'Escape', 5)).toEqual({ handled: true, index: 2, tipVisible: false, effect: 'clearPick' })
    expect(columnsKeyStep(st(2, false, false), 'Escape', 5)).toEqual({ handled: false })
  })

  it('ignores other keys, modified keys and an empty chart', () => {
    expect(columnsKeyStep(st(2), 'a', 5)).toEqual({ handled: false })
    expect(columnsKeyStep(st(2), 'Tab', 5)).toEqual({ handled: false })
    expect(columnsKeyStep(st(2), 'ArrowRight', 5, true)).toEqual({ handled: false })
    expect(columnsKeyStep(st(0), 'ArrowRight', 0)).toEqual({ handled: false })
  })

  it('clamps a stale index into range', () => {
    expect(columnsKeyStep(st(99), 'ArrowLeft', 5)).toMatchObject({ index: 3 })
  })
})

describe('slotAtX', () => {
  const rects = [
    { left: 0, width: 10 },
    { left: 12, width: 10 },
    { left: 24, width: 0 }
  ]
  it('finds the slot under the pointer and the nearest across a gap, and skips collapsed slots', () => {
    expect(slotAtX(5, rects)).toBe(0)
    expect(slotAtX(10.9, rects)).toBe(0)
    expect(slotAtX(11.1, rects)).toBe(1)
    expect(slotAtX(30, rects)).toBe(1)
    expect(slotAtX(5, [])).toBeNull()
  })
})

describe('columnsTable', () => {
  it('has the period, cost, runs and one column per visible series', () => {
    const s = slot('Tue 9 Dec', [seg('billing', 3), seg('docs', 1.1)])
    const t = columnsTable(base([s], { hidden: new Set(['docs']) }), 'Cost per day')
    expect(t.caption).toBe('Cost per day')
    expect(t.columns.map((c) => c.label)).toEqual(['Period', 'Cost', 'Runs', 'Billing'])
    expect(t.rows[0]!.cells).toEqual(['Tue 9 Dec', '$3.00', '8', '$3.00'])
  })

  it('shows a partial total with "+" and an empty bucket as a dash', () => {
    const p = slot('P', [seg('billing', 3, 'partial')], { state: 'partial', unpricedRuns: 1 })
    const e = slot('E', [], { state: 'empty', runs: 0 })
    const t = columnsTable(base([p, e]), 'c')
    expect(t.rows[0]!.cells[1]).toBe('$3.00+')
    expect(t.rows[1]!.cells[1]).toBe('—')
    expect(t.rows[1]!.sort![1]).toBeNull()
  })
})

describe('count unit', () => {
  const commits = { one: 'commit', many: 'commits' }
  const one = [{ key: 'all', name: 'Commits', index: 0 }]
  const day = (label: string, v: number): ColumnSlot => slot(label, v > 0 ? [seg('all', v)] : [], { state: v > 0 ? 'known' : 'empty', runs: 0 })

  it('defaults to run / runs, so existing callers read as before', () => {
    expect(slotSentence({ slots: [day('A', 3)], metric: 'runs', series: one }, 0)).toBe('A: 3 runs.')
    expect(slotTooltip({ slots: [day('A', 1)], metric: 'runs', series: one }, 0)?.total).toBe('1 run')
    expect(slotTooltip({ slots: [day('A', 0)], metric: 'runs', series: one }, 0)?.total).toBe('No runs')
  })

  it('words the tooltip, the sentence and the table in the unit', () => {
    const input: ColumnsModelInput = { slots: [day('Mon', 3), day('Tue', 1), day('Wed', 0)], metric: 'runs', series: one, unit: commits }
    expect(slotTooltip(input, 0)?.total).toBe('3 commits')
    expect(slotTooltip(input, 1)?.total).toBe('1 commit')
    expect(slotTooltip(input, 2)?.total).toBe('No commits')
    expect(slotSentence(input, 0)).toBe('Mon: 3 commits.')
    expect(slotSentence(input, 2)).toBe('Wed: no commits.')
    const t = columnsTable(input, 'Commits this week', 'Day')
    expect(t.columns.map((c) => c.label)).toEqual(['Day', 'Commits'])
    expect(t.rows[0]!.cells).toEqual(['Mon', '3'])
  })

  it('words stacked segments and the previous period in the unit', () => {
    const input: ColumnsModelInput = {
      slots: [slot('A', [seg('billing', 3), seg('docs', 1)], { runs: 0 })],
      metric: 'runs',
      series,
      unit: commits,
      previous: [slot('P', [], { state: 'empty', runs: 0 })]
    }
    expect(slotSentence(input, 0)).toBe('A: 4 commits. Billing 3 commits, Docs 1 commit. Previous period: no commits.')
    expect(slotTooltip(input, 0)?.lines.map((l) => l.value)).toEqual(['3 commits', '1 commit', 'no commits'])
  })

  it('leaves the cost metric alone', () => {
    const input: ColumnsModelInput = { slots: [slot('A', [seg('billing', 2)])], metric: 'cost', series, unit: commits }
    expect(slotTooltip(input, 0)?.total).toBe(slotTooltip({ slots: input.slots, metric: 'cost', series }, 0)?.total)
  })
})
