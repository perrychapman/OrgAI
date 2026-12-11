// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Grid, GridCell, Page, pageClass } from './Page'

describe('Page', () => {
  it('maps width to a class; default adds none', () => {
    expect(pageClass()).toBe('ui-page')
    expect(pageClass('narrow')).toBe('ui-page is-narrow')
    expect(pageClass('mid')).toBe('ui-page is-mid')
    expect(pageClass('full')).toBe('ui-page is-full')
    expect(pageClass('chat')).toBe('ui-page is-chat')
    expect(renderToStaticMarkup(<Page width="full">x</Page>)).toBe('<div class="ui-page is-full">x</div>')
  })
  it('grid cells carry their span; 12 carries none', () => {
    const html = renderToStaticMarkup(
      <Grid>
        <GridCell span={8}>a</GridCell>
        <GridCell span={4}>b</GridCell>
        <GridCell span={12}>c</GridCell>
      </Grid>
    )
    expect(html).toContain('<div class="c8">a</div>')
    expect(html).toContain('<div class="c4">b</div>')
    expect(html).toContain('<div>c</div>')
    expect(html.startsWith('<div class="ui-grid">')).toBe(true)
  })
})
