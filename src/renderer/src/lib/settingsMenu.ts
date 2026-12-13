// The settings menus (F8 settings frame, docs/design/app-design-system/pages/Settings.md and ProjectSettings.md): the App
// panes and the project panes, their labels and the one sentence each shows in the context row, in nav order. The two
// areas are separate: App settings lists only the App panes, a project's Settings tab only its own panes (SPEC 6f). Pane
// ids are the atlas ids (src/shared/view/atlas.ts) so deep links keep working; the one renderer-only pane is 'appearance',
// split out of General (its sections still map to 'general' in the atlas, so `appSettingsPaneFor` moves them here).
import { APP_SETTINGS_SECTIONS, appPaneForSection } from './settingsTarget'

export interface SettingsMenuPane {
  id: string
  label: string
  /** The pane's sentence in the context row (also the text of the area's focusable heading). */
  description: string
}

/** Renderer-only App settings pane (not in the atlas). */
export const APPEARANCE_PANE = 'appearance'

export const APP_MENU_PANES: readonly SettingsMenuPane[] = [
  { id: 'general', label: 'General', description: 'How OrgAI behaves on this computer.' },
  { id: APPEARANCE_PANE, label: 'Appearance', description: 'Colour, text and how the canvas is drawn.' },
  { id: 'connections', label: 'AI providers', description: 'Where your agents’ models come from.' },
  { id: 'mcp-library', label: 'Tools and services', description: 'What teams can reach beyond the project folder.' },
  { id: 'skill-library', label: 'Skills', description: 'Written instructions an agent loads when a task calls for them.' },
  { id: 'kit', label: 'Templates', description: 'Reusable teams and kits to share them.' },
  { id: 'about', label: 'About and updates', description: 'Version, help and reporting a problem.' }
]

/** Project panes; the maintenance pane reads "Branches" on code projects and "Maintenance" on engagements. */
export function projectMenuPanes(engagement: boolean): SettingsMenuPane[] {
  return [
    { id: 'general', label: 'Basics', description: 'What this project is and where it lives.' },
    { id: 'models', label: 'Models', description: 'Which provider and models this project’s roles run on.' },
    { id: 'permissions', label: 'Permissions', description: 'When the team asks, and what it may touch.' },
    { id: 'limits', label: 'Spending limits', description: 'A run pauses and asks you when it reaches a limit.' },
    { id: 'runs', label: 'Runs', description: 'How big a run can get and how it keeps going.' },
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
