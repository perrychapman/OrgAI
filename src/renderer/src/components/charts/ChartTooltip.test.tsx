import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ChartTooltip } from './ChartTooltip'

describe('ChartTooltip markup', () => {
  const html = renderToStaticMarkup(
    <ChartTooltip
      id="t1"
      testId="tip"
      title="Tue 9 Dec"
      lines={[
        { series: 0, name: 'Billing', value: '$3.00' },
        { series: 1, name: 'Docs', value: 'Not priced', mark: 'hatch' },
        { mark: 'dashed', name: 'Previous', value: '$2.00' }
      ]}
      total="$4.10 · 8 runs"
      anchor={{ x: 40, y: 12, half: 12 }}
    />
  )

  it('is hidden from assistive technology and carries its id', () => {
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('id="t1"')
    expect(html).toContain('data-testid="tip"')
    expect(html).toContain('class="chart-tip"')
  })

  it('writes the title, one line per series with swatch and name text, and the mono total', () => {
    expect(html).toContain('Tue 9 Dec')
    expect(html).toContain('Billing')
    expect(html).toContain('--c:var(--chart-s1)')
    expect(html).toContain('chart-sw is-hatch')
    expect(html).toContain('chart-sw is-dashed')
    expect(html).toContain('Not priced')
    expect(html).toContain('chart-mono chart-tip-total')
    expect(html).toContain('$4.10 · 8 runs')
  })

  it('never puts a title attribute or a hex colour on a mark', () => {
    expect(html).not.toMatch(/title=/)
    expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})
