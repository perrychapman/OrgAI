// The shared settings menu (ui-overhaul `snav`): the App panes and the project panes, their labels and one-line
// descriptions, in menu order. Pane ids are the atlas ids (src/shared/view/atlas.ts) so deep links keep working; the
// one renderer-only pane is 'appearance', split out of General by the overhaul (its sections still map to 'general' in
// the atlas, so `appSettingsPaneFor` moves them here).
import { APP_SETTINGS_SECTIONS, appPaneForSection } from './settingsTarget'

export interface SettingsMenuPane {
  id: string
  label: string
  description: string
}

/** Renderer-only App settings pane (not in the atlas). */
export const APPEARANCE_PANE = 'appearance'

export const APP_MENU_PANES: readonly SettingsMenuPane[] = [
  { id: 'general', label: 'General', description: 'Behaviour on this computer.' },
  { id: APPEARANCE_PANE, label: 'Appearance', description: 'Look and motion.' },
  { id: 'connections', label: 'AI providers', description: 'Where your teams get their models.' },
  { id: 'mcp-library', label: 'Tools and services', description: 'What teams can reach beyond the project folder.' },
  { id: 'skill-library', label: 'Skills', description: 'Reusable know-how for roles.' },
  { id: 'kit', label: 'Templates', description: 'Reusable teams and kits to share them.' },
  { id: 'about', label: 'About and updates', description: 'Version, updates and files.' }
]

/** Project panes; the maintenance pane reads "Branches" on code projects and "Maintenance" on engagements. */
export function projectMenuPanes(engagement: boolean): SettingsMenuPane[] {
  return [
    { id: 'general', label: 'Basics', description: engagement ? 'Name, client, folder, plan and provider.' : 'Name, folder, brief and provider.' },
    { id: 'permissions', label: 'Permissions', description: 'When the team asks, and what it may touch.' },
    { id: 'limits', label: 'Spending limits', description: 'Spend so far, caps and run size.' },
    engagement
      ? { id: 'maintenance', label: 'Maintenance', description: 'What OrgAI keeps, and how to clear it.' }
      : { id: 'maintenance', label: 'Branches', description: 'How changes reach your code.' }
  ]
}

const APPEARANCE_SECTIONS: readonly string[] = [APP_SETTINGS_SECTIONS.appearance, APP_SETTINGS_SECTIONS.canvas, APPEARANCE_PANE]

/** The App settings pane holding a section or pane id (Appearance included); undefined when unknown. */
export function appSettingsPaneFor(id: string): string | undefined {
  if (APPEARANCE_SECTIONS.includes(id)) return APPEARANCE_PANE
  return appPaneForSection(id)
}
