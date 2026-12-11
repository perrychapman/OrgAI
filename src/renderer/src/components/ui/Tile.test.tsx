// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Tile, tileClass } from './Tile'

describe('Tile', () => {
  it('is a div by default with no pressed state', () => {
    expect(renderToStaticMarkup(<Tile>x</Tile>)).toBe('<div class="ui-tile">x</div>')
  })
  it('a button tile exposes aria-pressed from selected', () => {
    const on = renderToStaticMarkup(<Tile as="button" selected>x</Tile>)
    expect(on).toContain('<button type="button"')
    expect(on).toContain('aria-pressed="true"')
    expect(on).toContain('is-selected')
    expect(renderToStaticMarkup(<Tile as="button" selected={false}>x</Tile>)).toContain('aria-pressed="false"')
    expect(renderToStaticMarkup(<Tile as="button">x</Tile>)).not.toContain('aria-pressed')
  })
  it('a link tile keeps href and marks the current one', () => {
    const html = renderToStaticMarkup(<Tile as="a" href="#x" selected>x</Tile>)
    expect(html).toContain('href="#x"')
    expect(html).toContain('aria-current="true"')
  })
  it('hero class', () => {
    expect(tileClass({ hero: true })).toBe('ui-tile is-hero')
  })
})
