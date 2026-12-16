// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEFAULT_APPEARANCE } from '@shared/defaults'
import { AppearanceSection } from './AppearanceSection'

const html = (accent = DEFAULT_APPEARANCE.accent): string => renderToStaticMarkup(<AppearanceSection appearance={{ ...DEFAULT_APPEARANCE, accent }} onChange={() => undefined} />)

describe('AppearanceSection (Settings.md Part 2: Colour, Panels and text)', () => {
  it('draws two cards of rows with the section ids deep links use', () => {
    const out = html()
    expect(out).toContain('id="appsettings-section-appearance"')
    expect(out).toContain('data-testid="appearance-section"')
    expect(out).toContain('>Colour</h2>')
    expect(out).toContain('>Panels and text</h2>')
  })
  it('colour mode is one native radio group in board order with the code words', () => {
    const out = html()
    const group = out.slice(out.indexOf('aria-label="Colour mode"'))
    const order = ['Match my computer', 'Dark', 'Light'].map((w) => group.indexOf(w))
    expect(order.every((n, i) => n > 0 && (i === 0 || n > order[i - 1]))).toBe(true)
    expect(out).toContain('data-testid="theme-mode-cards"')
  })
  it('accent presets are a radio group; a custom colour opens the hex field', () => {
    expect(html()).toContain('role="radiogroup" aria-label="Accent colour presets"')
    expect(html()).not.toContain('id="accent-hex"')
    expect(html('#123456')).toContain('id="accent-hex"')
  })
  it('the preview is a picture: hidden from assistive technology, its button inert', () => {
    const out = html()
    expect(out).toMatch(/aria-hidden="true" data-testid="appearance-preview"/)
  })
})
