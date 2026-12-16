// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TopBar } from './TopBar'

describe('TopBar', () => {
  it('renders the title as the one h1 inside a header', () => {
    const html = renderToStaticMarkup(<TopBar title="Dashboard" />)
    expect(html).toContain('<header class="ui-top"')
    expect(html).toContain('<h1>Dashboard</h1>')
    expect(html).not.toContain('ui-top-nav')
  })
  it('labels Back and Forward and disables natively', () => {
    const html = renderToStaticMarkup(<TopBar title="T" back={{ onClick: () => {} }} forward={{ onClick: () => {}, disabled: true }} />)
    expect(html).toContain('aria-label="Back"')
    expect(html).toContain('aria-label="Forward"')
    expect(html).toMatch(/aria-label="Forward"[^>]*disabled=""|disabled=""[^>]*aria-label="Forward"/)
    expect(html).not.toMatch(/aria-label="Back"[^>]*disabled/)
  })
  it('groups Back and Forward as History, shows the shortcut tooltip and the h1 tooltip', () => {
    const html = renderToStaticMarkup(
      <TopBar title="A long project" titleTip="A long project" back={{ onClick: () => {}, title: 'Back (Alt+Left)', keys: 'Alt+ArrowLeft' }} forward={{ onClick: () => {} }} />
    )
    expect(html).toContain('role="group" aria-label="History"')
    expect(html).toContain('aria-keyshortcuts="Alt+ArrowLeft"')
    expect(html).not.toMatch(/aria-label="Forward"[^>]*aria-keyshortcuts/)
    expect(html).toContain('title="Back (Alt+Left)"')
    expect(html).toContain('title="Forward"')
    expect(html).toContain('<h1 title="A long project">A long project</h1>')
  })
  it('renders the slot and the end slot, and titles stay text', () => {
    const html = renderToStaticMarkup(
      <TopBar title="<b>x</b>" end={<span>end</span>}>
        <span>tabs</span>
      </TopBar>
    )
    expect(html).toContain('ui-top-slot')
    expect(html).toContain('ui-top-end')
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
  })
})
