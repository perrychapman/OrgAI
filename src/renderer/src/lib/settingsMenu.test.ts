import { describe, expect, it } from 'vitest'
import { APP_SETTINGS_PANES, APP_SETTINGS_SECTIONS, PROJECT_SETTINGS_PANES } from './settingsTarget'
import { APP_MENU_PANES, APPEARANCE_PANE, appSettingsPaneFor, projectMenuPanes } from './settingsMenu'

describe('settings menus', () => {
  it('App settings lists the seven App panes in nav order, plain words, each with one sentence', () => {
    expect(APP_MENU_PANES.map((p) => p.label)).toEqual(['General', 'Appearance', 'AI providers', 'Tools and services', 'Skills', 'Templates', 'About and updates'])
    for (const p of APP_MENU_PANES) expect(p.description).toMatch(/^[A-Z].*\.$/)
    // Every App pane id except the renderer-only Appearance is an atlas pane id, so deep links resolve.
    const atlas = Object.values(APP_SETTINGS_PANES) as string[]
    for (const p of APP_MENU_PANES) if (p.id !== APPEARANCE_PANE) expect(atlas).toContain(p.id)
  })
  it('project panes are the six atlas panes, Branches or Maintenance by kind, each with one sentence', () => {
    expect(projectMenuPanes(false).map((p) => p.label)).toEqual(['Basics', 'Models', 'Permissions', 'Spending limits', 'Runs', 'Branches'])
    expect(projectMenuPanes(true).at(-1)).toMatchObject({ id: 'maintenance', label: 'Maintenance' })
    expect(projectMenuPanes(false).map((p) => p.id).sort()).toEqual([...(Object.values(PROJECT_SETTINGS_PANES) as string[])].sort())
    for (const p of [...projectMenuPanes(false), ...projectMenuPanes(true)]) expect(p.description).toMatch(/^[A-Z].*\.$/)
  })
  it('appearance and canvas sections open the Appearance pane; others follow the atlas', () => {
    expect(appSettingsPaneFor(APP_SETTINGS_SECTIONS.canvas)).toBe(APPEARANCE_PANE)
    expect(appSettingsPaneFor(APPEARANCE_PANE)).toBe(APPEARANCE_PANE)
    expect(appSettingsPaneFor(APP_SETTINGS_SECTIONS.modelPrices)).toBe('connections')
    expect(appSettingsPaneFor('no-such-section')).toBeUndefined()
  })
})
