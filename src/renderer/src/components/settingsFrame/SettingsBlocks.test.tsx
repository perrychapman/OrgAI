// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SettingsRowsCard, SettingsTiles } from './SettingsBlocks'

describe('SettingsRowsCard', () => {
  it('carries the section id outside a labelled card, with rows and an optional hint', () => {
    const html = renderToStaticMarkup(
      <SettingsRowsCard id="appsettings-section-x" title="Notifications" hint="One line." testId="x-card">
        <div>row</div>
      </SettingsRowsCard>
    )
    expect(html).toMatch(/^<div id="appsettings-section-x" class="settings-block" data-testid="x-card"><section class="ui-card"/)
    expect(html).toContain('>Notifications</h2>')
    expect(html).toContain('<p class="settings-block-hint">One line.</p>')
    expect(html).toContain('<div class="settings-rows"><div>row</div></div>')
  })
  it('keeps the title as text', () => {
    expect(renderToStaticMarkup(<SettingsRowsCard id="s" title="<b>x</b>">r</SettingsRowsCard>)).toContain('&lt;b&gt;x&lt;/b&gt;')
  })
})

describe('SettingsTiles', () => {
  it('lays tiles in an auto grid with a floor on the minimum width', () => {
    expect(renderToStaticMarkup(<SettingsTiles id="g" title="Services">t</SettingsTiles>)).toContain('class="ui-auto settings-tiles" style="--min:220px"')
    expect(renderToStaticMarkup(<SettingsTiles id="g" title="Services" min={40}>t</SettingsTiles>)).toContain('--min:120px')
  })
})
