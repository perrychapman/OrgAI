// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ConnectorInfo } from '@shared/types'
import { CONNECTORS } from '@shared/connectors'
import { ConnectorTile } from './ConnectorTile'

const notion = CONNECTORS.find((c) => c.id === 'notion') ?? CONNECTORS[0]
const tile = (info: ConnectorInfo): string => renderToStaticMarkup(<ConnectorTile info={info} onOpen={() => undefined} />)

describe('ConnectorTile (Services card, Settings.md P3.2)', () => {
  it('is a kit tile in a list, keeping the e2e hooks', () => {
    const html = tile({ connector: notion, state: 'available' })
    expect(html).toMatch(/^<li class="ui-tile connector-tile" data-testid="connector-tile" data-connector="/)
    expect(html).toContain('data-state="available"')
    expect(html).toContain('data-testid="connector-action"')
    expect(html).toContain('class="connector-desc"')
  })
  it('shows a connected service with the shared Status word and dot', () => {
    const html = tile({ connector: notion, state: 'connected' })
    expect(html).toContain('data-testid="connector-state"')
    expect(html).toContain('class="ui-status is-done"')
    expect(html).toContain('>Connected</span>')
  })
  it('keeps a name and description from a preset as text', () => {
    const info = { connector: { ...notion, id: 'x', name: '<img src=x onerror=alert(1)>', description: '<b>bold</b>' }, state: 'available', custom: true } as unknown as ConnectorInfo
    const html = tile(info)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('data-testid="connector-custom-badge"')
  })
})
