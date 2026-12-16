import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Columns, type ColumnsProps, type ColumnSlot } from './Columns'
import { COLUMN_POOL } from './columnsModel'

const slot = (label: string, v: number, over: Partial<ColumnSlot> = {}): ColumnSlot => ({
  start: 0,
  label,
  state: 'known',
  segments: [
    { key: 'billing', value: v, state: 'known' },
    { key: 'docs', value: v / 2, state: 'known' }
  ],
  runs: 4,
  unpricedRuns: 0,
  ...over
})

const props = (slots: ColumnSlot[], extra: Partial<ColumnsProps> = {}): ColumnsProps => ({
  slots,
  metric: 'cost',
  series: [
    { key: 'billing', name: 'Billing', index: 0 },
    { key: 'docs', name: 'Docs', index: 1 }
  ],
  xLabels: ['1 Dec', '3 Dec', '5 Dec', '7 Dec', 'Today'],
  ariaLabel: 'Totals stacked by project',
  hint: 'Left and Right move between days.',
  draw: false,
  drawKey: 0,
  testId: 'cols',
  plotTestId: 'plot',
  ...extra
})

describe('Columns markup', () => {
  const html = renderToStaticMarkup(<Columns {...props([slot('A', 4), slot('B', 2), slot('C', 0, { state: 'unknown', segments: [{ key: 'billing', value: 0, state: 'unknown' }] }), slot('D', 0, { state: 'empty', segments: [], runs: 0 })], { nowIndex: 1 })} />)

  it('the plot is one named, described, focusable group', () => {
    expect(html).toContain('role="group"')
    expect(html).toContain('tabindex="0"')
    expect(html).toContain('aria-label="Totals stacked by project"')
    expect(html).toMatch(/aria-describedby="[^"]+hint"/)
    expect(html).toContain('data-testid="plot"')
    expect(html).toContain('data-testid="cols"')
    expect(html).toContain('Left and Right move between days.')
  })

  it('renders the whole slot pool with the ones past the data off and hidden', () => {
    expect(html.match(/class="chart-slot/g)).toHaveLength(COLUMN_POOL)
    expect(html.match(/chart-slot is-off/g)).toHaveLength(COLUMN_POOL - 4)
    expect(html.match(/chart-slot is-off[^>]*aria-hidden="true"/g)).toHaveLength(COLUMN_POOL - 4)
  })

  it('draws an unknown bucket as a hatched full-height slot, never a zero bar', () => {
    expect(html).toContain('chart-bar is-unknown chart-hatch')
    expect(html).toContain('--v:100%')
    expect(html).not.toContain('--v:0%')
  })

  it('draws no bar for the empty bucket and keeps its slot', () => {
    expect(html.match(/data-state="empty"/g)).toHaveLength(1)
    expect(html.match(/class="chart-bar/g)).toHaveLength(3)
  })

  it('has five y labels, the last x label primary, and the live region empty until keyboard focus', () => {
    expect(html.match(/<div class="chart-yaxis"[^>]*>(.*?)<\/div>/)![1]!.match(/<span>/g)).toHaveLength(5)
    expect(html).toContain('<b>Today</b>')
    expect(html).toContain('aria-live="polite"')
    expect(html).toMatch(/aria-live="polite" aria-atomic="true"><\/div>/)
  })

  it('marks the current bucket and keeps the tooltip out until a slot is shown', () => {
    expect(html).toContain('chart-bar is-stack is-now')
    expect(html).not.toContain('chart-tip')
  })

  it('has no title attribute and no hex colour', () => {
    expect(html).not.toMatch(/title=/)
    expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })

  it('draws a single series as one accent bar and a partial one striped', () => {
    const single = renderToStaticMarkup(
      <Columns {...props([slot('A', 4, { state: 'partial', segments: [{ key: 'billing', value: 4, state: 'partial' }] })], { series: [{ key: 'billing', name: 'Billing', index: 0 }], height: 108 })} />
    )
    expect(single).toContain('chart-bar is-part chart-stripe')
    expect(single).not.toContain('is-stack')
    expect(single).toContain('--h:108px')
  })

  it('applies the draw class and the highlight state', () => {
    const d = renderToStaticMarkup(<Columns {...props([slot('A', 4)], { draw: true, highlight: 'docs' })} />)
    expect(d).toContain('chart-plot is-draw has-highlight')
    expect(d).toContain('chart-seg chart-glass is-dim')
  })

  it('outlines a picked bucket and dims the rest', () => {
    const d = renderToStaticMarkup(<Columns {...props([slot('A', 4), slot('B', 2)], { pickedIndex: 0 })} />)
    expect(d).toContain('chart-slot is-dimmed')
    expect(d).toContain('chart-slot is-picked')
  })
})

describe('Columns count unit', () => {
  it('takes a unit on the count metric without changing the drawing', () => {
    const one = [{ key: 'billing', name: 'Commits', index: 0 }]
    const slots = [slot('A', 3, { segments: [{ key: 'billing', value: 3, state: 'known' }] })]
    const plain = renderToStaticMarkup(<Columns {...props(slots, { metric: 'runs', series: one })} />)
    const withUnit = renderToStaticMarkup(<Columns {...props(slots, { metric: 'runs', series: one, unit: { one: 'commit', many: 'commits' } })} />)
    expect(withUnit).toBe(plain)
  })
})
