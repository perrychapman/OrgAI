// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { isHashHref, List, ListGroup, Row } from './Row'

describe('Row', () => {
  it('renders title, meta, lead and end; title is text', () => {
    const html = renderToStaticMarkup(<Row title="<b>x</b>" meta="2 min ago" lead={<i>L</i>} end={<i>E</i>} />)
    expect(html).toContain('<span class="ui-row-title">&lt;b&gt;x&lt;/b&gt;</span>')
    expect(html).toContain('<span class="ui-row-meta">2 min ago</span>')
    expect(html).toContain('<span class="ui-row-lead"><i>L</i></span>')
    expect(html).toContain('<span class="ui-row-end"><i>E</i></span>')
    expect(html.startsWith('<div class="ui-row"')).toBe(true)
  })
  it('omits meta, lead and end when absent', () => {
    const html = renderToStaticMarkup(<Row title="t" />)
    expect(html).not.toContain('ui-row-meta')
    expect(html).not.toContain('ui-row-lead')
    expect(html).not.toContain('ui-row-end')
  })
  it('a button row is pressed when selected; a link row is current', () => {
    const b = renderToStaticMarkup(<Row as="button" title="t" selected tone="needs" />)
    expect(b).toContain('<button type="button"')
    expect(b).toContain('aria-pressed="true"')
    expect(b).toContain('ui-row is-selected is-needs')
    const a = renderToStaticMarkup(<Row as="a" href="#r" title="t" selected />)
    expect(a).toContain('href="#r"')
    expect(a).toContain('aria-current="true"')
  })
  it('a link row with a non-hash href falls back to a button or a plain row', () => {
    const bad = 'https://example.com' as unknown as `#${string}`
    const b = renderToStaticMarkup(<Row as="a" href={bad} onClick={() => undefined} title="t" />)
    expect(b).toContain('<button type="button"')
    expect(b).not.toContain('href=')
    const d = renderToStaticMarkup(<Row as="a" href={bad} title="t" />)
    expect(d).toContain('<div class="ui-row"')
    expect(d).not.toContain('href=')
    expect(isHashHref('#/x')).toBe(true)
    expect(isHashHref('javascript:1')).toBe(false)
  })
  it('list and group', () => {
    expect(renderToStaticMarkup(<List flush>x</List>)).toBe('<div class="ui-list is-flush">x</div>')
    const g = renderToStaticMarkup(<ListGroup label="Today" total="$1.20" />)
    expect(g).toContain('<span>Today</span>')
    expect(g).toContain('<span class="ui-group-total">$1.20</span>')
    expect(renderToStaticMarkup(<ListGroup label="Today" />)).not.toContain('ui-group-total')
  })
})
