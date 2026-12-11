// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PageContext } from './PageContext'

describe('PageContext', () => {
  it('puts the summary in a p.ui-sum and omits empty parts', () => {
    const html = renderToStaticMarkup(<PageContext summary={<><b>3</b> running</>} />)
    expect(html).toContain('<p class="ui-sum"><b>3</b> running</p>')
    expect(html).not.toContain('ui-ctx-filters')
    expect(html).not.toContain('ui-ctx-actions')
  })
  it('steady fixes the summary', () => {
    expect(renderToStaticMarkup(<PageContext summary="x" steady />)).toContain('class="ui-sum is-steady"')
  })
  it('renders filters and actions', () => {
    const html = renderToStaticMarkup(<PageContext filters={<i>f</i>} actions={<i>a</i>} />)
    expect(html).toContain('<div class="ui-ctx-filters"><i>f</i></div>')
    expect(html).toContain('<div class="ui-ctx-actions"><i>a</i></div>')
  })
})
