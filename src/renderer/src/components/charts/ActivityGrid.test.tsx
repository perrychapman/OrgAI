import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BLOCK_LABELS } from '../../lib/activityMap'
import { ActivityGrid } from './ActivityGrid'
import type { GridDay } from './activityGridModel'

const cell = (runs: number, state: 'zero' | 'some' | 'future' = runs > 0 ? 'some' : 'zero') => ({ runs, state, strength: runs > 0 ? 0.6 : 0 })
const days: GridDay[] = Array.from({ length: 14 }, (_, i) => ({
  key: `2025-12-${String(i + 1).padStart(2, '0')}`,
  today: i === 13,
  cells: [cell(0), cell(0), cell(i % 3), cell(2), i === 13 ? cell(0, 'future') : cell(1), i === 13 ? cell(0, 'future') : cell(0)]
}))

describe('ActivityGrid markup', () => {
  const html = renderToStaticMarkup(<ActivityGrid days={days} rowLabels={BLOCK_LABELS} ariaLabel="Runs started per four-hour block." draw={false} testId="grid" />)

  it('is one grid named by the text alternative, six rows by fourteen days', () => {
    expect(html).toContain('role="grid"')
    expect(html).toContain('aria-label="Runs started per four-hour block."')
    // Every cell is in the DOM, so no row/column counts (a row header column would make them off by one).
    expect(html).not.toMatch(/aria-(rowcount|colcount|colindex|rowindex)/)
    expect(html.match(/role="row"/g)).toHaveLength(6)
    expect(html.match(/role="gridcell"/g)).toHaveLength(84)
    expect(html.match(/role="rowheader"/g)).toHaveLength(6)
  })

  it('has exactly one Tab stop, on today\'s latest started block', () => {
    expect(html.match(/tabindex="0"/g)).toHaveLength(1)
    expect(html.match(/tabindex="-1"/g)).toHaveLength(83)
    const stop = html.match(/<div[^>]*tabindex="0"[^>]*>/)![0]
    expect(stop).toContain('data-date="2025-12-14"')
    expect(stop).toContain('aria-label="Sun 14 Dec, 12:00 to 16:00: 2 runs"')
  })

  it('gives every cell a sentence name, future ones "Later today"', () => {
    expect(html).toContain('aria-label="Sun 14 Dec, 16:00 to 20:00: Later today"')
    expect(html.match(/data-state="future"/g)).toHaveLength(2)
    expect(html.match(/chart-heat-cell is-now/g)).toHaveLength(6)
  })

  it('writes the footer with the first day, the decorative ramp and Today', () => {
    expect(html).toContain('>1 Dec<')
    expect(html).toMatch(/chart-heat-scale" aria-hidden="true">Fewer/)
    expect(html).toContain('<b>Today</b>')
    expect(html.match(/<i style="--v:/g)).toHaveLength(4)
  })

  it('shows no tooltip before a cell is hovered or focused, and has no title attribute', () => {
    expect(html).not.toContain('chart-tip')
    expect(html).not.toMatch(/title=/)
  })

  it('fades in only when asked', () => {
    expect(html).not.toContain('is-draw')
    expect(renderToStaticMarkup(<ActivityGrid days={days} rowLabels={BLOCK_LABELS} ariaLabel="x" draw />)).toContain('chart-heat-wrap is-draw')
  })
})
