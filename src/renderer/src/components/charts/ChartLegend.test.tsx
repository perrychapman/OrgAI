import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ChartLegend } from './ChartLegend'

const items = [
  { key: 'a', name: 'Billing', series: 0, value: '$3.00' },
  { key: 'b', name: 'Docs', series: 1, hidden: true },
  { key: 'u', name: 'Not priced', variant: 'hatch' as const }
]

describe('ChartLegend markup', () => {
  it('draws nothing for fewer than two series', () => {
    expect(renderToStaticMarkup(<ChartLegend items={[{ key: 'a', name: 'Only', series: 0 }]} />)).toBe('')
  })

  it('items are toggle buttons with aria-pressed only when onToggle is given', () => {
    const on = renderToStaticMarkup(<ChartLegend items={items} onToggle={() => {}} testId="lg" />)
    expect(on).toContain('data-testid="lg"')
    expect(on.match(/<button/g)?.length).toBe(2)
    expect(on).toContain('aria-pressed="true"')
    expect(on).toContain('aria-pressed="false"')
    expect(on).toContain('Press a name to hide or show it')
    const off = renderToStaticMarkup(<ChartLegend items={items} />)
    expect(off).not.toContain('aria-pressed')
    expect(off).not.toContain('<button')
  })

  it('strikes and hollows a hidden item and writes the mono value', () => {
    const html = renderToStaticMarkup(<ChartLegend items={items} onToggle={() => {}} />)
    expect(html).toContain('chart-legend-item is-hidden')
    expect(html).toContain('chart-sw is-hollow')
    expect(html).toContain('chart-mono chart-legend-value')
    expect(html).toContain('$3.00')
  })

  it('draws explanation swatches with their shape, not a series colour', () => {
    const html = renderToStaticMarkup(<ChartLegend items={[...items, { key: 'l', name: 'Waiting', variant: 'line' }, { key: 'p', name: 'At least', variant: 'stripe' }]} />)
    expect(html).toContain('chart-sw is-hatch')
    expect(html).toContain('chart-sw is-line')
    expect(html).toContain('chart-sw is-stripe')
    expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })

  it('maps colour overrides and series to tokens', () => {
    const html = renderToStaticMarkup(<ChartLegend items={[{ key: 'x', name: 'Lead', color: 'var(--accent-text)' }, { key: 'y', name: 'Other', series: -1 }]} />)
    expect(html).toContain('--c:var(--accent-text)')
    expect(html).toContain('--c:var(--chart-other)')
  })
})
