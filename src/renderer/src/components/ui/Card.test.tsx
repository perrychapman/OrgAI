// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Card, cardClass } from './Card'

describe('Card', () => {
  it('is a section labelled by its h2', () => {
    const html = renderToStaticMarkup(<Card title="Needs you">body</Card>)
    const id = /aria-labelledby="([^"]+)"/.exec(html)?.[1]
    expect(id).toBeTruthy()
    expect(html).toContain(`<h2 id="${id}">Needs you</h2>`)
    expect(html).toContain('<section class="ui-card"')
    expect(html).toContain('<div class="ui-card-b">body</div>')
  })
  it('renders count, action and footer only when given; count zero still shows', () => {
    const html = renderToStaticMarkup(<Card title="T" count={0} action={<button>Go</button>} footer="foot" tone="needs" />)
    expect(html).toContain('ui-count is-needs')
    expect(html).toContain('>0<')
    expect(html).toContain('<div class="ui-card-act"><button>Go</button></div>')
    expect(html).toContain('<div class="ui-card-f">foot</div>')
    expect(html).not.toContain('ui-card-b')
    expect(html).toContain('ui-card is-needs')
  })
  it('titles are text', () => {
    expect(renderToStaticMarkup(<Card title="<img src=x>" />)).toContain('&lt;img src=x&gt;')
  })
  it('tone classes', () => {
    expect(cardClass('hero')).toBe('ui-card is-hero')
    expect(cardClass()).toBe('ui-card')
  })
})
