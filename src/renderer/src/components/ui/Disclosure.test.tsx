// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Disclosure } from './Disclosure'

describe('Disclosure', () => {
  it('closed: aria-expanded false, body collapsed, controls points at the body', () => {
    const html = renderToStaticMarkup(
      <Disclosure label="Details" open={false} onToggle={() => {}}>
        inner
      </Disclosure>
    )
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('data-collapsed="true"')
    expect(html).toContain('class="ui-disc"')
    const id = /aria-controls="([^"]+)"/.exec(html)?.[1]
    expect(html).toContain(`id="${id}" class="motion-collapse"`)
  })
  it('open: expanded and the open class for the chevron', () => {
    const html = renderToStaticMarkup(
      <Disclosure label="Details" open onToggle={() => {}}>
        inner
      </Disclosure>
    )
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('data-collapsed="false"')
    expect(html).toContain('ui-disc is-open')
    expect(html).toContain('inner')
  })
})
