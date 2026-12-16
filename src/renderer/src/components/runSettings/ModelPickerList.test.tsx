import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ConnectionInfo, ProviderModel } from '@shared/types'
import { modelKey } from '@shared/liveModelSwitch'
import { ModelPickerList } from './ModelPickerList'
import type { ModelCatalog } from './ModelPickerList'

const model = (connection: string, id: string, label: string): ProviderModel => ({ id, label, connection, adapter: 'mock' }) as unknown as ProviderModel
const connected = (id: string): ConnectionInfo => ({ connection: { id }, status: { state: 'connected' } }) as unknown as ConnectionInfo

const catalog = (over: Partial<ModelCatalog> = {}): ModelCatalog => ({
  connections: [connected('anthropic'), connected('gateway')],
  models: [model('anthropic', 'opus-1', 'Opus'), model('anthropic', 'sonnet-1', 'Sonnet'), model('gateway', 'opus-1', 'Opus via gateway')],
  loading: false,
  error: '',
  retry: () => undefined,
  ...over
})

const render = (c: ModelCatalog, choice = 'x', query = ''): string =>
  renderToStaticMarkup(
    <ModelPickerList
      testIdPrefix="live-model"
      catalog={c}
      query={query}
      onQuery={() => undefined}
      choice={choice}
      onChoose={() => undefined}
      current={{ model: 'opus-1', connection: 'anthropic' }}
      currentText="Opus · Anthropic"
      onEscape={() => undefined}
    />
  )

describe('ModelPickerList markup', () => {
  it('is a listbox of named groups holding option buttons', () => {
    const html = render(catalog())
    expect(html).toContain('role="listbox"')
    expect(html).toContain('aria-label="Models"')
    expect(html.match(/role="group"/g)).toHaveLength(2)
    expect(html.match(/role="option"/g)).toHaveLength(3)
    expect(html).toContain('data-testid="live-model-search"')
    expect(html).toContain('data-testid="live-model-list"')
    expect(html.match(/data-testid="live-model-choice"/g)).toHaveLength(3)
    expect(html).not.toContain('aria-pressed')
    expect(html).not.toContain('<fieldset')
  })

  it('marks exactly the chosen model with aria-selected and gives one Tab stop', () => {
    const html = render(catalog(), modelKey('gateway', 'opus-1'))
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1)
    expect(html.match(/aria-selected="false"/g)).toHaveLength(2)
    expect(html.match(/tabindex="0"/g)).toHaveLength(1)
    expect(html).toMatch(/aria-selected="true"[^>]*tabindex="0"|tabindex="0"[^>]*aria-selected="true"/)
  })

  it('keeps the exact id under a friendly label and the connection id in the heading', () => {
    const html = render(catalog())
    expect(html).toContain('ui-opt-desc model-pop-id">opus-1<')
    expect(html).toContain('model-pop-cid">gateway<')
  })

  it('renders labels and ids as text, never markup', () => {
    const html = render(catalog({ models: [model('anthropic', 'x"><b>id</b>', '<img src=x onerror=alert(1)>')] }))
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>id</b>')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('says loading, empty, filtered-empty and error states in words', () => {
    expect(render(catalog({ loading: true, models: [] }))).toContain('Loading models…')
    expect(render(catalog({ models: [] }))).toContain('No models available on connected connections.')
    expect(render(catalog({ models: [], connections: [] }))).toContain('No connection is connected.')
    expect(render(catalog(), 'x', 'zzzz')).toContain('No models match your search.')
    const failed = render(catalog({ error: 'Could not load models from Anthropic. Retry loading.' }))
    expect(failed).toContain('Could not load models from Anthropic.')
    expect(failed).toContain('Retry loading')
  })

  it('says when the current model is not in the catalog or its connection is unavailable', () => {
    expect(render(catalog({ models: [model('gateway', 'other', 'Other')] }))).toContain('(not in the available catalog)')
    expect(render(catalog({ connections: [] , models: [] }))).toContain('(connection unavailable)')
  })
})
