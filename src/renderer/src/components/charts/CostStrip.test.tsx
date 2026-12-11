import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CostStrip } from './CostStrip'

const runs = (...costs: (number | null)[]) => costs.map((cost) => ({ cost }))

describe('CostStrip markup', () => {
  it('renders nothing with fewer than three priced runs', () => {
    expect(renderToStaticMarkup(<CostStrip runs={runs(1, 2, null)} ariaLabel="x" />)).toBe('')
  })

  it('draws one dot per priced run, the median line and the axis, in one image', () => {
    const html = renderToStaticMarkup(<CostStrip runs={runs(0.1, 1, 10, 100, null)} ariaLabel="Cost of each of 4 runs on a log scale." testId="strip" />)
    expect(html).toContain('role="img"')
    expect(html).toContain('aria-label="Cost of each of 4 runs on a log scale."')
    expect(html).toContain('data-testid="strip"')
    expect(html.match(/<i /g)).toHaveLength(4)
    expect(html.match(/<u /g)).toHaveLength(1)
    expect(html).toContain('>$0.10<')
    expect(html).toContain('>$100<')
  })

  it('marks an outlier', () => {
    const html = renderToStaticMarkup(<CostStrip runs={runs(1, 1, 1, 1, 50)} ariaLabel="x" />)
    expect(html.match(/class="is-out"/g)).toHaveLength(1)
  })

  it('uses tokens only', () => {
    const html = renderToStaticMarkup(<CostStrip runs={runs(1, 2, 3)} ariaLabel="x" />)
    expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(html).not.toMatch(/title=/)
  })
})
