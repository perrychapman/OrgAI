// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EmptyState } from './EmptyState'
import { Banner, bannerClass } from './Banner'
import { Tabs, tabsListClass } from './Tabs'

describe('EmptyState', () => {
  it('inline is one muted line with no icon, glyph or heading', () => {
    const html = renderToStaticMarkup(<EmptyState inline title="Nothing yet." description="Runs show here." testId="e" />)
    expect(html).toContain('class="ui-empty"')
    expect(html).toContain('Nothing yet. Runs show here.')
    expect(html).toContain('data-testid="e"')
    expect(html).not.toContain('<h2')
    expect(html).not.toContain('svg')
  })
  it('the default variant is unchanged', () => {
    const html = renderToStaticMarkup(<EmptyState title="T" testId="e" />)
    expect(html).toContain('empty-state-glyph')
    expect(html).toContain('<h2 class="empty-state-title">T</h2>')
  })
})

describe('Banner notice variant', () => {
  it('adds is-notice and keeps tone, role and test id', () => {
    expect(bannerClass('warning', 'notice')).toBe('banner tone-warning is-notice')
    expect(bannerClass('info')).toBe('banner tone-info')
    const html = renderToStaticMarkup(
      <Banner variant="notice" tone="danger" testId="b">
        Bad
      </Banner>
    )
    expect(html).toContain('banner tone-danger is-notice')
    expect(html).toContain('role="alert"')
    expect(html).toContain('data-testid="b"')
  })
})

describe('Tabs variants', () => {
  const tabs = [
    { id: 'a', label: 'A', testId: 't-a', count: 2, countLabel: '2 items' },
    { id: 'b', label: 'B', dot: true, dotLabel: 'new reply' }
  ]
  it('top adds no variant class; inset and fill add theirs; compact stays', () => {
    expect(tabsListClass({})).toBe('tabs-list')
    expect(tabsListClass({ variant: 'inset', compact: true, className: 'x' })).toBe('tabs-list compact is-inset x')
    expect(tabsListClass({ variant: 'fill' })).toBe('tabs-list is-fill')
  })
  it('keeps the roving tabindex, names, counts and dots', () => {
    const html = renderToStaticMarkup(<Tabs tabs={tabs} value="a" onChange={() => {}} label="Sections" idPrefix="p" variant="inset" />)
    expect(html).toContain('role="tablist"')
    expect(html).toContain('is-inset')
    expect(html).toContain('aria-label="A, 2 items"')
    expect(html).toContain('aria-label="B, new reply"')
    expect(html).toContain('data-testid="t-a"')
    expect(html.match(/tabindex="0"/g)).toHaveLength(1)
    expect(html).toContain('tabs-dot')
  })
})
