/**
 * The app atlas: every place a user can reach in OrgAI, with its breadcrumb path, how to get there and the settings it
 * holds, plus one doc per AppSettings field, per Project field and per MenuAction. Pure data and helpers (no renderer,
 * DOM or React imports; noRendererImports.test.ts guards this folder).
 *
 * Why it stays true as the app grows: APP_SETTING_DOCS, PROJECT_SETTING_DOCS and MENU_ACTION_DOCS are
 * `Record<keyof …>` tables, so adding an AppSettings or Project field, or a MenuAction, without a doc fails
 * typecheck; atlas.test.ts checks every surface's reach, deep-link targets, settings paths and that every proposable
 * field has a surface. Every new screen, pane, section, tab, dialog or popover gets a surface here in the same change.
 *
 * Consumers: the main-process reference service (src/main/reference/appReference.ts, app_reference / app:reference),
 * open_in_app (surface ids only, never URLs) and the renderer (settingsTarget.ts re-exports the id tables below).
 */
import type { AppSettings, MenuAction, Project } from '../types'

/**
 * Every surface id, kebab-case, prefixed by where it lives: 'dashboard…', 'project-…' (project tabs and Settings
 * panes), 'app-settings-…', 'chat-…' / 'mcp-assistant-…' / 'skill-assistant-…', 'run-…' (run view parts), 'menu-…',
 * and 'app-…' for shell parts (sidebar, bell, account popover, shortcuts dialog).
 * Pinned ids (other briefs and tests use them; never rename): 'dashboard', 'dashboard-new-project', 'project-live',
 * 'project-history', 'project-knowledge', 'project-team', 'project-settings-general', 'project-settings-permissions',
 * 'app-settings-general', 'app-settings-general-appearance', 'app-settings-connections', 'chat-start'.
 */
export const ATLAS_SURFACE_IDS = [
  'dashboard',
  'dashboard-new-project',
  'dashboard-new-project-github',
  'dashboard-new-project-template',
  'dashboard-new-project-import',
  'dashboard-needs-you',
  'usage',
  'usage-efficiency',
  'usage-runs',
  'schedules',
  'app-sidebar',
  'app-needs-you',
  'app-account',
  'app-keyboard-shortcuts',
  'project-live',
  'project-new-run',
  'project-history',
  'project-history-runs',
  'project-history-trends',
  'project-outputs',
  'project-knowledge',
  'project-knowledge-list',
  'project-knowledge-graph',
  'project-team',
  'project-team-catalog',
  'project-team-catalog-skills',
  'project-team-catalog-connections',
  'project-team-catalog-plugins',
  'project-team-templates',
  'project-team-import',
  'project-team-assistant',
  'project-settings-general',
  'project-settings-engagement-plan',
  'project-settings-context-notes',
  'project-settings-models',
  'project-settings-connection',
  'project-settings-permissions',
  'project-settings-allowed-folders',
  'project-settings-reference-folders',
  'project-settings-rules',
  'project-settings-folder-trust',
  'project-settings-limits',
  'project-settings-plan-guard',
  'project-settings-runs',
  'project-settings-team-assistant',
  'project-settings-maintenance',
  'app-settings-general',
  'app-settings-general-appearance',
  'app-settings-general-notifications',
  'app-settings-general-canvas',
  'app-settings-general-new-projects',
  'app-settings-general-motion',
  'app-settings-general-assistant-models',
  'app-settings-general-new-projects-advanced',
  'app-settings-general-terminal',
  'app-settings-general-spending',
  'app-settings-connections',
  'app-settings-connections-proxies',
  'app-settings-connections-costs',
  'app-settings-connections-model-prices',
  'app-settings-connectors',
  'app-settings-connectors-custom',
  'app-settings-connectors-github',
  'app-settings-skill-library',
  'app-settings-kit',
  'app-settings-kit-templates',
  'app-settings-about',
  'chat-start',
  'mcp-assistant-start',
  'skill-assistant-start',
  'run-strip',
  'run-plan',
  'run-toolbar',
  'run-canvas-style',
  'run-legend',
  'run-side-panel',
  'run-transcript',
  'run-usage',
  'run-outputs',
  'run-knowledge',
  'run-decision-tray',
  'run-composer',
  'voice-setup',
  'run-conversation',
  'menu-file',
  'menu-view',
  'menu-run',
  'menu-help'
] as const

export type AtlasSurfaceId = (typeof ATLAS_SURFACE_IDS)[number]

export type AtlasSurfaceKind = 'view' | 'pane' | 'section' | 'tab' | 'dialog' | 'popover' | 'menu'

/** Where a surface lives: app-wide, inside any project, only in engagements, inside a run, or an assistant. */
export type AtlasScope = 'app' | 'project' | 'engagement' | 'run' | 'assistant'

/** One way to reach a surface. `deepLink.target` is a section or pane id from the tables below. */
export type AtlasReach =
  | { via: 'sidebar'; label: string }
  | { via: 'menu'; action: MenuAction }
  | { via: 'shortcut'; label: string }
  | { via: 'tab'; label: string }
  | { via: 'button'; label: string; on: AtlasSurfaceId }
  | { via: 'deepLink'; target: string }

export interface AtlasSurface {
  id: AtlasSurfaceId
  /** The surface's own name as the UI shows it. */
  label: string
  /** Breadcrumb from the top, ending with `label`, e.g. ['Settings', 'App', 'Appearance']. */
  path: readonly string[]
  kind: AtlasSurfaceKind
  scope: AtlasScope
  /** What the user does there, one or two sentences. */
  summary: string
  /** Non-empty. */
  reach: readonly AtlasReach[]
  /** Setting field paths shown there: 'appearance.theme' (AppSettings) or 'project.permissionMode' (Project). */
  settings?: readonly string[]
  /** data-testid values of the surface's main elements, for e2e and walkthroughs. */
  testIds?: readonly string[]
}

/** How a settings field is controlled. 'agent' = written by agents through cards; 'main' = main-owned, never the user. */
export interface AtlasSettingDoc {
  /** What the field does, one or two sentences, in the UI's words. */
  summary: string
  /** Where the user changes or sees it; 'none' when no screen shows it. */
  surface: AtlasSurfaceId | 'none'
  control: 'user' | 'main' | 'deprecated' | 'agent'
  /** An agent may propose it on a card (APP_SETTINGS_PROPOSABLE_FIELDS / PROJECT_SETTINGS_PROPOSABLE_FIELDS). */
  proposable?: true
}

// ---------- Deep-link id tables (source of truth; renderer settingsTarget.ts re-exports them) ----------

/** Section ids of the App settings page. Each lives inside one pane (see `appPaneForSection`). */
export const APP_SETTINGS_SECTIONS = {
  appearance: 'appsettings-section-appearance',
  notifications: 'appsettings-section-notifications',
  /** General > Canvas (visible; a deep link focuses the checked style option). */
  canvas: 'appsettings-section-canvas',
  connections: 'appsettings-section-connections',
  modelPrices: 'appsettings-section-model-prices',
  mcpLibrary: 'appsettings-section-mcp-library',
  skillLibrary: 'skill-library',
  /** General > New projects (visible). */
  newProjects: 'appsettings-section-new-projects',
  /** General > Advanced card > "Assistant models" row (its Choose button opens the models dialog; the row's title takes focus). */
  assistantModels: 'appsettings-section-assistant-models',
  /** AI providers > Costs (a visible card; the Advanced disclosure it was in is gone). */
  costs: 'appsettings-section-costs',
  /** Templates and kit > Team templates. */
  templates: 'appsettings-section-templates',
  about: 'appsettings-section-about',
  /** General > Spending: the "Warn me at" row (the card id; its heading takes focus). */
  spending: 'appsettings-section-spending',
  /** About and updates > the orgai command row (it was General > On this computer). */
  terminal: 'appsettings-section-terminal'
} as const

/**
 * Legacy table: the Advanced disclosures are gone from General and AI providers, so no section needs one opened and
 * deep links land on the visible card. AppSettingsView still reads the ids as landing sections.
 */
export const ADVANCED_SECTIONS: Readonly<Record<string, 'app-general' | 'app-connections'>> = {
  [APP_SETTINGS_SECTIONS.assistantModels]: 'app-general',
  [APP_SETTINGS_SECTIONS.costs]: 'app-connections',
  [APP_SETTINGS_SECTIONS.modelPrices]: 'app-connections'
}

/** Panes of the App settings page (one is shown at a time), in nav order. */
export const APP_SETTINGS_PANES = {
  general: 'general',
  connections: 'connections',
  mcpLibrary: 'mcp-library',
  skillLibrary: 'skill-library',
  /** Templates and kit (engagement-2 spec section 8; the kit part comes later). */
  kit: 'kit',
  about: 'about'
} as const
export type AppSettingsPane = (typeof APP_SETTINGS_PANES)[keyof typeof APP_SETTINGS_PANES]

/**
 * Panes of the project Settings tab, in nav order (app redesign, pages/ProjectSettings.md: six panes). `general` is
 * labelled Basics and `maintenance` Branches (Maintenance on an engagement); the ids stay so stored choices and deep
 * links keep working. Plugins moved to Team > Catalog.
 */
export const PROJECT_SETTINGS_PANES = {
  general: 'general',
  models: 'models',
  permissions: 'permissions',
  limits: 'limits',
  runs: 'runs',
  maintenance: 'maintenance'
} as const
export type ProjectSettingsPane = (typeof PROJECT_SETTINGS_PANES)[keyof typeof PROJECT_SETTINGS_PANES]

/**
 * Pane ids saved before the restructure, mapped to the pane that now holds their content. `connection` was the old
 * name of the model and connection settings (now Models); `agents` held the run behaviour that sat under
 * Permissions; `tools` was folded into Basics.
 */
const LEGACY_PROJECT_PANES: Record<string, ProjectSettingsPane> = { agents: 'permissions', connection: 'models', tools: 'general' }

/**
 * A stored or agent-supplied pane choice as a current pane: current ids stay, legacy pane ids map over, a section id
 * resolves to the pane that holds it, anything unknown is Basics (`general`).
 */
export function normalizeProjectPane(stored: string | null | undefined): ProjectSettingsPane {
  if (!stored) return 'general'
  if ((Object.values(PROJECT_SETTINGS_PANES) as string[]).includes(stored)) return stored as ProjectSettingsPane
  if (Object.hasOwn(LEGACY_PROJECT_PANES, stored)) return LEGACY_PROJECT_PANES[stored]
  return projectPaneForSection(stored) ?? 'general'
}

/** Section ids inside project Settings panes that deep links target. */
export const PROJECT_SETTINGS_SECTIONS = {
  permissions: 'settings-section-permissions',
  allowedFolders: 'settings-section-allowed-folders',
  rules: 'settings-section-rules',
  /** Models > Default connection for roles (it was in General before the six-pane layout; the id is unchanged). */
  connection: 'settings-section-connection',
  /** Runs > Team assistant (it was in Permissions > Advanced; the id is unchanged; the Team tab "Team assistant settings" link focuses its select). */
  teamAssistant: 'settings-section-team-assistant',
  /** General > Engagement plan (engagements only). */
  engagementPlan: 'settings-section-engagement-plan',
  /** General > Context notes (engagements only). */
  contextNotes: 'settings-section-context-notes',
  /** Maintenance pane (the Home tile's "N branches waiting" chip). */
  maintenance: 'settings-section-maintenance',
  /** Spending limits > Plan guard (a visible card; it was under the pane's Advanced disclosure). */
  planGuard: 'settings-section-plan-guard',
  /** Spending limits > Limits (per run, one day, one month, what happens at a limit). */
  periodLimits: 'settings-section-period-limits',
  /** Models > Run staffing (staffing, goal, review, ask before a more capable model). */
  staffing: 'settings-section-staffing',
  /** Runs > How big a run can get (subagent depth and concurrency, most agents in one run). */
  runSize: 'settings-section-run-size',
  /** Permissions > This folder's own agent settings (folder config trust). */
  folderTrust: 'settings-section-folder-trust'
} as const
export type ProjectSettingsSection = (typeof PROJECT_SETTINGS_SECTIONS)[keyof typeof PROJECT_SETTINGS_SECTIONS]

const PROJECT_SECTION_PANE: Record<ProjectSettingsSection, ProjectSettingsPane> = {
  [PROJECT_SETTINGS_SECTIONS.permissions]: 'permissions',
  [PROJECT_SETTINGS_SECTIONS.allowedFolders]: 'permissions',
  [PROJECT_SETTINGS_SECTIONS.rules]: 'permissions',
  [PROJECT_SETTINGS_SECTIONS.connection]: 'models',
  [PROJECT_SETTINGS_SECTIONS.teamAssistant]: 'runs',
  [PROJECT_SETTINGS_SECTIONS.engagementPlan]: 'general',
  [PROJECT_SETTINGS_SECTIONS.contextNotes]: 'general',
  [PROJECT_SETTINGS_SECTIONS.maintenance]: 'maintenance',
  [PROJECT_SETTINGS_SECTIONS.planGuard]: 'limits',
  [PROJECT_SETTINGS_SECTIONS.periodLimits]: 'limits',
  [PROJECT_SETTINGS_SECTIONS.staffing]: 'models',
  [PROJECT_SETTINGS_SECTIONS.runSize]: 'runs',
  [PROJECT_SETTINGS_SECTIONS.folderTrust]: 'permissions'
}

/** The project Settings pane holding a section id; undefined when unknown. */
export function projectPaneForSection(id: string): ProjectSettingsPane | undefined {
  return Object.hasOwn(PROJECT_SECTION_PANE, id) ? (PROJECT_SECTION_PANE as Record<string, ProjectSettingsPane>)[id] : undefined
}

/** Window event a mounted project Settings pane listens to after `requestProjectSettingsSection`. */
export const PROJECT_SECTION_EVENT = 'orgai:project-settings-section'

const APP_SECTION_PANE: Record<string, AppSettingsPane> = {
  [APP_SETTINGS_SECTIONS.appearance]: 'general',
  [APP_SETTINGS_SECTIONS.notifications]: 'general',
  [APP_SETTINGS_SECTIONS.canvas]: 'general',
  [APP_SETTINGS_SECTIONS.connections]: 'connections',
  [APP_SETTINGS_SECTIONS.modelPrices]: 'connections',
  [APP_SETTINGS_SECTIONS.costs]: 'connections',
  [APP_SETTINGS_SECTIONS.newProjects]: 'general',
  [APP_SETTINGS_SECTIONS.assistantModels]: 'general',
  [APP_SETTINGS_SECTIONS.mcpLibrary]: 'mcp-library',
  [APP_SETTINGS_SECTIONS.skillLibrary]: 'skill-library',
  [APP_SETTINGS_SECTIONS.templates]: 'kit',
  [APP_SETTINGS_SECTIONS.about]: 'about',
  [APP_SETTINGS_SECTIONS.spending]: 'general',
  [APP_SETTINGS_SECTIONS.terminal]: 'about'
}

/**
 * The App settings pane that contains a section id (a pane id maps to itself); undefined when unknown or removed
 * (the old Defaults pane and its rows: the page then opens on General).
 */
export function appPaneForSection(id: string): AppSettingsPane | undefined {
  if ((Object.values(APP_SETTINGS_PANES) as string[]).includes(id)) return id as AppSettingsPane
  return APP_SECTION_PANE[id]
}

// ---------- Surfaces ----------

const APP = ['Settings', 'App'] as const
const PRJ_SETTINGS = ['Project', 'Settings'] as const // the renderer swaps the first element for the project's name
const PROJ = 'Project'

export const ATLAS_SURFACES: readonly AtlasSurface[] = [
  // ----- Home and New project -----
  {
    id: 'dashboard',
    label: 'Home',
    path: ['Home'],
    kind: 'view',
    scope: 'app',
    summary: 'See what needs you, running and paused runs, what happened since you last looked and every project at a glance. Open, delete or start a project from here.',
    reach: [{ via: 'sidebar', label: 'Home' }],
    testIds: ['dashboard-hero', 'dash-projects', 'project-tile', 'dash-usage', 'dash-cost', 'dash-connections']
  },
  {
    id: 'dashboard-needs-you',
    label: 'Waiting on you',
    path: ['Home', 'Waiting on you'],
    kind: 'section',
    scope: 'app',
    summary: 'The decisions waiting on you across projects, first on the Home; Working now lists live runs and Pick up where you left off lists paused, ended and recent runs. A row opens the run and its card.',
    reach: [{ via: 'sidebar', label: 'Home' }],
    testIds: ['dash-needs-you', 'dash-needs-row', 'dash-now', 'dash-running-row', 'dash-resume', 'dash-resume-row']
  },
  {
    id: 'dashboard-new-project',
    label: 'New project',
    path: ['Home', 'New project'],
    kind: 'dialog',
    scope: 'app',
    summary: 'Create a project from a folder. Choose Code or Engagement, name it, pick the folder, and choose how the team is set up (setup interview, found agents, a template or the default chart).',
    reach: [
      { via: 'button', label: 'New project', on: 'dashboard' },
      { via: 'menu', action: 'new-project' },
      { via: 'shortcut', label: 'Ctrl/Cmd+N' }
    ],
    testIds: ['new-project-dialog', 'project-kind', 'project-kind-option', 'new-project-submit', 'architect-setup', 'new-project-client', 'new-project-connection-select']
  },
  {
    id: 'dashboard-new-project-github',
    label: 'From GitHub',
    path: ['Home', 'New project', 'From GitHub'],
    kind: 'section',
    scope: 'app',
    summary: 'Clone, or fork and clone, a repository by address into a folder you choose, then continue creating the project. Code projects only.',
    reach: [{ via: 'button', label: 'From GitHub', on: 'dashboard-new-project' }],
    testIds: ['repo-start-panel', 'repo-source', 'repo-parent', 'repo-clone', 'repo-clone-cancel']
  },
  {
    id: 'dashboard-new-project-template',
    label: 'Start from a template',
    path: ['Home', 'New project', 'Start from a template'],
    kind: 'section',
    scope: 'app',
    summary: 'Give the new project a saved team template instead of the default chart or the setup interview.',
    reach: [{ via: 'button', label: 'Start from a template', on: 'dashboard-new-project' }],
    testIds: ['setup-choice-template', 'new-project-template']
  },
  {
    id: 'dashboard-new-project-import',
    label: 'Import found agents',
    path: ['Home', 'New project', 'Import found agents'],
    kind: 'section',
    scope: 'app',
    summary: 'When the folder already holds agent definitions from other tools, choose to import them, run the setup interview or keep the default chart. Import opens a review after the project is created.',
    reach: [{ via: 'button', label: 'Create project and review import', on: 'dashboard-new-project' }],
    testIds: ['setup-choice', 'agents-found']
  },

  // ----- Shell -----
  // ----- Usage (app-wide; docs/design/usage-app.md) -----
  {
    id: 'usage',
    label: 'Usage',
    path: ['Usage'],
    kind: 'view',
    scope: 'app',
    summary: 'App-wide usage: cost over time, by project, model and role, and which runs wasted the most.',
    reach: [
      { via: 'sidebar', label: 'Usage' },
      { via: 'menu', action: 'show-usage' },
      { via: 'button', label: 'Last 14 days', on: 'dashboard' },
      { via: 'button', label: 'See all projects', on: 'project-history-trends' },
      { via: 'button', label: 'All usage', on: 'run-usage' }
    ],
    testIds: ['usage-view', 'nav-usage', 'usage-filters', 'usage-summary', 'usage-spend', 'usage-projects-panel', 'usage-models', 'usage-roles']
  },
  {
    id: 'usage-efficiency',
    label: 'Efficiency',
    path: ['Usage', 'Efficiency'],
    kind: 'section',
    scope: 'app',
    summary: 'Cache hit, cost per run, tokens per turn, retries, tokens spent with no result, nudges, waiting and idle time, and Team against Ask runs, plus the runs worth a look.',
    reach: [{ via: 'sidebar', label: 'Usage' }, { via: 'menu', action: 'show-usage' }],
    testIds: ['usage-efficiency', 'usage-eff-item', 'usage-wasteful']
  },
  {
    id: 'usage-runs',
    label: 'All runs',
    path: ['Usage', 'All runs'],
    kind: 'section',
    scope: 'app',
    summary: 'Every run in the Usage page filters with its project, kind, models, tokens, cost and time. A row opens the run on its Usage tab.',
    reach: [{ via: 'sidebar', label: 'Usage' }, { via: 'menu', action: 'show-usage' }],
    testIds: ['usage-runs', 'usage-run-row', 'usage-run-open']
  },
  // ----- Schedules (app-wide; docs/design/schedules.md section 5) -----
  {
    id: 'schedules',
    label: 'Schedules',
    path: ['Schedules'],
    kind: 'view',
    scope: 'app',
    summary: 'Recurring jobs that start a team run on a project or a Chat run at set times while OrgAI is open. Create, edit, pause, run now or delete a schedule, see each one\'s history, or pause every schedule at once.',
    reach: [
      { via: 'sidebar', label: 'Schedules' },
      { via: 'menu', action: 'show-schedules' },
      { via: 'button', label: 'Scheduled: <name>', on: 'run-toolbar' }
    ],
    settings: ['schedulesPaused'],
    testIds: ['schedules-view', 'nav-schedules', 'schedules-new', 'schedules-list', 'schedule-row', 'schedules-pause-all', 'schedules-paused-banner']
  },
  {
    id: 'app-sidebar',
    label: 'Sidebar',
    path: ['Sidebar'],
    kind: 'view',
    scope: 'app',
    summary: 'Navigate to the Home, the Assistants and your projects, with their open runs. It collapses to a narrow rail and can be resized.',
    reach: [{ via: 'menu', action: 'toggle-sidebar' }, { via: 'shortcut', label: 'Ctrl/Cmd+B' }],
    testIds: ['sidebar-toggle', 'sidebar-resize', 'nav-project', 'nav-assistant', 'app-settings-button']
  },
  {
    id: 'app-needs-you',
    label: 'Needs you',
    path: ['Sidebar', 'Needs you'],
    kind: 'popover',
    scope: 'app',
    summary: 'The bell row lists every decision waiting for you across projects; choosing one opens that card.',
    reach: [{ via: 'sidebar', label: 'Needs you' }, { via: 'menu', action: 'show-needs-you' }],
    testIds: ['needs-you-row', 'needs-you-list', 'topbar-needs-you']
  },
  {
    id: 'app-account',
    label: 'Account',
    path: ['Sidebar', 'Account'],
    kind: 'popover',
    scope: 'app',
    summary: 'The account row shows the connection, plan windows and spend; opening it lists each connection in use with its usage.',
    reach: [{ via: 'sidebar', label: 'Account row at the bottom' }],
    testIds: ['auth-pill', 'account-popover', 'usage-mini', 'spend-periods']
  },
  {
    id: 'app-keyboard-shortcuts',
    label: 'Keyboard shortcuts',
    path: ['Help', 'Keyboard shortcuts'],
    kind: 'dialog',
    scope: 'app',
    summary: 'A list of every keyboard shortcut, grouped as General, Runs and Canvas.',
    reach: [{ via: 'menu', action: 'keyboard-shortcuts' }],
    testIds: ['keyboard-shortcuts-dialog']
  },

  // ----- Project tabs -----
  {
    id: 'project-live',
    label: 'Live',
    path: [PROJ, 'Live'],
    kind: 'tab',
    scope: 'project',
    summary: 'Watch a run: the agents on a canvas, run tabs, the transcript and a decision tray. Start a new run or continue a finished conversation here.',
    reach: [
      { via: 'tab', label: 'Live' },
      { via: 'menu', action: 'show-live' },
      { via: 'shortcut', label: 'Ctrl/Cmd+1' }
    ],
    testIds: ['tab-live', 'run-strip', 'run-tabs']
  },
  {
    id: 'project-new-run',
    label: 'New run',
    path: [PROJ, 'Live', 'New run'],
    kind: 'section',
    scope: 'project',
    summary: 'Write the task and start a Team run or Ask one assistant. For an eligible Team run, open Who works on it to choose whether the lead can add temporary specialists.',
    reach: [
      { via: 'menu', action: 'new-run' },
      { via: 'shortcut', label: 'Ctrl/Cmd+T' },
      { via: 'button', label: '+ tab', on: 'run-strip' }
    ],
    testIds: ['new-run-mode', 'new-run-who-toggle', 'new-run-proactive', 'folder-trust-notice']
  },
  {
    id: 'project-history',
    label: 'History',
    path: [PROJ, 'History'],
    kind: 'tab',
    scope: 'project',
    summary: 'Browse the project\'s past runs, one row per conversation, or switch to usage trends.',
    reach: [
      { via: 'tab', label: 'History' },
      { via: 'menu', action: 'show-history' },
      { via: 'shortcut', label: 'Ctrl/Cmd+2' }
    ],
    testIds: ['tab-history']
  },
  {
    id: 'project-history-runs',
    label: 'Runs',
    path: [PROJ, 'History', 'Runs'],
    kind: 'section',
    scope: 'project',
    summary: 'Each conversation as one row with its sessions, status and cost. Open one to read it or continue it.',
    reach: [{ via: 'button', label: 'Runs', on: 'project-history' }],
    testIds: ['history-sessions-toggle', 'history-folder']
  },
  {
    id: 'project-history-trends',
    label: 'Trends',
    path: [PROJ, 'History', 'Trends'],
    kind: 'section',
    scope: 'project',
    summary: 'Cost, tokens and run counts over time, by role, model and kind of run, with a CSV export.',
    reach: [{ via: 'button', label: 'Trends', on: 'project-history' }],
    testIds: ['usage-trends']
  },
  {
    id: 'project-outputs',
    label: 'Files',
    path: [PROJ, 'Files'],
    kind: 'tab',
    scope: 'project',
    summary: 'Documents, spreadsheets, diagrams and files the agents produced, shown here as a list with a preview. Open, save or remove one from its actions.',
    reach: [{ via: 'tab', label: 'Files' }],
    testIds: ['tab-outputs', 'outputs-search', 'outputs-list', 'output-row']
  },
  {
    id: 'project-knowledge',
    label: 'Knowledge',
    path: [PROJ, 'Knowledge'],
    kind: 'tab',
    scope: 'engagement',
    summary: 'What the engagement knows: people, organisations, decisions, risks and notes the team and you recorded. Engagements only.',
    reach: [{ via: 'tab', label: 'Knowledge' }],
    testIds: ['tab-knowledge', 'knowledge-search', 'knowledge-view-switch']
  },
  {
    id: 'project-knowledge-list',
    label: 'List',
    path: [PROJ, 'Knowledge', 'List'],
    kind: 'section',
    scope: 'engagement',
    summary: 'Items grouped by kind with filters; open one to edit its name, facts and relations, retire or delete it, or add a note.',
    reach: [{ via: 'button', label: 'List', on: 'project-knowledge' }],
    testIds: ['knowledge-row', 'knowledge-kind', 'knowledge-count']
  },
  {
    id: 'project-knowledge-graph',
    label: 'Graph',
    path: [PROJ, 'Knowledge', 'Graph'],
    kind: 'section',
    scope: 'engagement',
    summary: 'The same knowledge drawn as a connected graph, with possible connections you can confirm or dismiss.',
    reach: [{ via: 'button', label: 'Graph', on: 'project-knowledge' }],
    testIds: ['knowledge-neural', 'knowledge-inferred-links']
  },
  {
    id: 'project-team',
    label: 'Team',
    path: [PROJ, 'Team'],
    kind: 'tab',
    scope: 'project',
    summary: 'Edit the org chart: add roles, set prompts, models and tools, pick what each role runs on (Runs on, under Model), drag the layout and use the Team assistant\'s suggestions.',
    reach: [
      { via: 'tab', label: 'Team' },
      { via: 'menu', action: 'show-team' },
      { via: 'shortcut', label: 'Ctrl/Cmd+3' }
    ],
    testIds: ['tab-team', 'team-panel-tabs', 'role-model', 'role-runs-on']
  },
  {
    id: 'project-team-catalog',
    label: 'Catalog',
    path: [PROJ, 'Team', 'Catalog'],
    kind: 'section',
    scope: 'project',
    summary: 'The skills, connections and plugins available to this project and which roles may use them.',
    reach: [{ via: 'button', label: 'Catalog', on: 'project-team' }],
    testIds: ['team-panel-tab-catalog', 'team-catalog']
  },
  {
    id: 'project-team-catalog-skills',
    label: 'Skills',
    path: [PROJ, 'Team', 'Catalog', 'Skills'],
    kind: 'section',
    scope: 'project',
    summary: 'Add, import, link from the library, evaluate and grant skills to roles.',
    reach: [{ via: 'button', label: 'Skills', on: 'project-team-catalog' }],
    testIds: ['skills-section', 'skill-row', 'skill-add-library', 'skill-new', 'skill-import', 'skill-evaluate']
  },
  {
    id: 'project-team-catalog-connections',
    label: 'Connections',
    path: [PROJ, 'Team', 'Catalog', 'Connections'],
    kind: 'section',
    scope: 'project',
    summary: 'Add connected services and MCP servers to the project and choose which roles can use them.',
    reach: [{ via: 'button', label: 'Connections', on: 'project-team-catalog' }],
    testIds: ['mcp-add-service', 'mcp-row', 'connected-service-row']
  },
  {
    id: 'project-team-catalog-plugins',
    label: 'Plugins',
    path: [PROJ, 'Team', 'Catalog', 'Plugins'],
    kind: 'section',
    scope: 'project',
    summary: 'Add plugins that load for this project\'s runs.',
    reach: [{ via: 'button', label: 'Plugins', on: 'project-team-catalog' }],
    testIds: ['plugin-add']
  },
  {
    id: 'project-team-templates',
    label: 'Templates',
    path: [PROJ, 'Team', 'Templates'],
    kind: 'popover',
    scope: 'project',
    summary: 'Save the current team as a template or apply a saved one to this project.',
    reach: [{ via: 'button', label: 'Templates', on: 'project-team' }],
    testIds: ['team-templates', 'team-template-save', 'team-template-apply', 'template-notice']
  },
  {
    id: 'project-team-import',
    label: 'Import from other tools',
    path: [PROJ, 'Team', 'Import from other tools'],
    kind: 'dialog',
    scope: 'project',
    summary: 'Read agent definitions other tools left in the folder, preview them and add or replace roles. Undo is offered after applying.',
    reach: [{ via: 'button', label: 'Import from other tools', on: 'project-team' }],
    testIds: ['import-dialog']
  },
  {
    id: 'project-team-assistant',
    label: 'Team assistant',
    path: [PROJ, 'Team', 'Team assistant'],
    kind: 'section',
    scope: 'project',
    summary: 'A tray under the chart that suggests tools and skills for the team from your runs and this computer. You apply or dismiss each suggestion.',
    reach: [{ via: 'button', label: 'Team assistant', on: 'project-team' }],
    testIds: ['team-assistant', 'capability-card', 'team-assistant-settings']
  },

  // ----- Project settings -----
  {
    id: 'project-settings-general',
    label: 'Basics',
    path: [...PRJ_SETTINGS, 'Basics'],
    kind: 'pane',
    scope: 'project',
    summary: 'The project\'s name, client or case, working directory and brief. Engagements add the plan and context notes.',
    reach: [
      { via: 'tab', label: 'Settings' },
      { via: 'menu', action: 'show-project-settings' },
      { via: 'shortcut', label: 'Ctrl/Cmd+4' }
    ],
    settings: ['project.name', 'project.client', 'project.path', 'project.brief'],
    testIds: ['tab-settings', 'project-path', 'project-client-input', 'project-kind-line']
  },
  {
    id: 'project-settings-engagement-plan',
    label: 'Engagement plan',
    path: [...PRJ_SETTINGS, 'Basics', 'Engagement plan'],
    kind: 'section',
    scope: 'engagement',
    summary: 'Read and edit the engagement plan agents receive in their prompts, or start the setup interview again. Engagements only.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_SECTIONS.engagementPlan }],
    testIds: ['engagement-plan-stale']
  },
  {
    id: 'project-settings-context-notes',
    label: 'Context notes',
    path: [...PRJ_SETTINGS, 'Basics', 'Context notes'],
    kind: 'section',
    scope: 'engagement',
    summary: 'See a count of the recorded knowledge, open the Knowledge tab and choose whether known items are added to what agents receive. Engagements only.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_SECTIONS.contextNotes }],
    settings: ['project.knowledgeAutoContext'],
    testIds: ['knowledge-summary', 'knowledge-open', 'knowledge-auto-context']
  },
  {
    id: 'project-settings-models',
    label: 'Models',
    path: [...PRJ_SETTINGS, 'Models'],
    kind: 'pane',
    scope: 'project',
    summary: 'Which provider and models this project\'s roles run on: the default connection, remapping the roles\' models when it changes, and the model-change notices with Undo. Run staffing (Automatic or Fixed, the goal, when the lead asks for review) and "Ask before using a more capable model" are here too.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_PANES.models }],
    settings: ['project.provider', 'project.staffing', 'project.staffingGoal', 'project.extraVerification', 'project.reviewPolicy', 'project.askBeforeStrongerModel'],
    testIds: ['project-connection', 'project-connection-option']
  },
  {
    id: 'project-settings-connection',
    label: 'Connection',
    path: [...PRJ_SETTINGS, 'Models', 'Connection'],
    kind: 'section',
    scope: 'project',
    summary: 'Choose the default connection for this project\'s roles and see the models its roles use; a role can run on another connection through Runs on in the Team tab.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_SECTIONS.connection }],
    settings: ['project.provider'],
    testIds: ['project-connection-line', 'project-connection-option', 'project-connection-roles-line']
  },
  {
    id: 'project-settings-permissions',
    label: 'Permissions',
    path: [...PRJ_SETTINGS, 'Permissions'],
    kind: 'pane',
    scope: 'project',
    summary: 'How much the agents may do without asking: the permission mode, the folder\'s own agent settings, allowed and reference folders and saved permission rules.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_PANES.permissions }],
    settings: ['project.permissionMode'],
    testIds: ['permission-mode-tradeoff', 'permission-mode-cards']
  },
  {
    id: 'project-settings-allowed-folders',
    label: 'Allowed folders',
    path: [...PRJ_SETTINGS, 'Permissions', 'Allowed folders'],
    kind: 'section',
    scope: 'project',
    summary: 'Extra folders agents may read and edit like the project folder.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_SECTIONS.allowedFolders }],
    settings: ['project.allowedDirectories'],
    testIds: ['allowed-folder-add', 'allowed-folder-notice']
  },
  {
    id: 'project-settings-reference-folders',
    label: 'Reference folders',
    path: [...PRJ_SETTINGS, 'Permissions', 'Reference folders'],
    kind: 'section',
    scope: 'project',
    summary: 'Folders agents may read but not change, such as client material.',
    reach: [{ via: 'button', label: 'Reference folders', on: 'project-settings-permissions' }],
    settings: ['project.referenceDirectories']
  },
  {
    id: 'project-settings-rules',
    label: 'Saved permission rules',
    path: [...PRJ_SETTINGS, 'Permissions', 'Saved permission rules'],
    kind: 'section',
    scope: 'project',
    summary: 'Review, add and remove the rules saved when you chose "Always allow for project", including rules OrgAI does not use.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_SECTIONS.rules }],
    testIds: ['rules-ignored', 'rule-ignored-row']
  },
  {
    id: 'project-settings-folder-trust',
    label: 'Folder config trust',
    path: [...PRJ_SETTINGS, 'Permissions', 'Folder config trust'],
    kind: 'section',
    scope: 'project',
    summary: 'Review the agent settings that came with the folder and allow or stop using them. Agents ignore them until you allow them.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_SECTIONS.folderTrust }, { via: 'button', label: 'Review', on: 'project-settings-permissions' }],
    settings: ['project.folderConfigTrust'],
    testIds: ['folder-trust-section', 'folder-trust-status', 'folder-trust-review-open', 'folder-trust-dialog']
  },
  {
    id: 'project-settings-limits',
    label: 'Spending limits',
    path: [...PRJ_SETTINGS, 'Spending limits'],
    kind: 'pane',
    scope: 'project',
    summary: 'This month\'s spend and the monthly meter, and the spending caps (limits): estimated cost per run, one day (daily) and one month (monthly), what happens at a limit (pause or stop); the plan guard on a subscription. The "Warn me at" share is set in App settings, General, Spending.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_PANES.limits }],
    settings: [
      'project.maxBudgetUsd',
      'project.maxDailyUsd',
      'project.maxMonthlyUsd',
      'project.onSpendLimit',
      'project.maxWindowShare'
    ]
  },
  {
    id: 'project-settings-plan-guard',
    label: 'Plan guard',
    path: [...PRJ_SETTINGS, 'Spending limits', 'Plan guard'],
    kind: 'section',
    scope: 'project',
    summary: 'Automatic, on or off: move new deep-tier reports to the everyday tier when a subscription plan window is nearly used up.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_SECTIONS.planGuard }],
    settings: ['project.preferEverydayNearLimit'],
    testIds: ['plan-guard-line']
  },
  {
    id: 'project-settings-runs',
    label: 'Runs',
    path: [...PRJ_SETTINGS, 'Runs'],
    kind: 'pane',
    scope: 'project',
    summary: 'How big a run can get (subagent depth and concurrency, the most agents one run starts), keeping a run going (continues, messaging), the Team assistant and how many runs to keep.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_PANES.runs }],
    settings: [
      'project.maxSubagentDepth',
      'project.maxConcurrentSubagents',
      'project.maxAgentsPerRun',
      'project.keepRuns',
      'project.runMessaging',
      'project.showThinking',
      'project.autoContinue',
      'project.maxAutoContinues',
      'project.teamReview',
      'project.skillEvaluation'
    ],
    testIds: ['team-assistant-select']
  },
  {
    id: 'project-settings-team-assistant',
    label: 'Team assistant',
    path: [...PRJ_SETTINGS, 'Runs', 'Team assistant'],
    kind: 'section',
    scope: 'project',
    summary: 'Choose whether the Team assistant is off, runs free checks or also asks the model for suggestions.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_SECTIONS.teamAssistant }],
    settings: ['project.teamReview', 'project.skillEvaluation'],
    testIds: ['team-assistant-select']
  },
  {
    id: 'project-settings-maintenance',
    label: 'Branches or Maintenance',
    path: [...PRJ_SETTINGS, 'Branches or Maintenance'],
    kind: 'pane',
    scope: 'project',
    summary: 'Branches for code projects, Maintenance for engagements: worktree isolation and merge review, report branches, refresh the architecture document, remove OrgAI files from the folder, forget an engagement, clear recorded knowledge or delete the project.',
    reach: [{ via: 'deepLink', target: PROJECT_SETTINGS_PANES.maintenance }],
    settings: ['project.isolateWriters', 'project.reviewMerges'],
    testIds: ['knowledge-clear', 'forget-confirm', 'maintenance-notice']
  },

  // ----- App settings -----
  {
    id: 'app-settings-general',
    label: 'General',
    path: [...APP, 'General'],
    kind: 'pane',
    scope: 'app',
    summary: 'Your name, notifications, how OrgAI runs on this computer, the starting values for new projects, the "Warn me at" spending share, and an Advanced card with the assistant models, starting model tiers and the data folder. The orgai command is in About and updates.',
    reach: [
      { via: 'sidebar', label: 'App settings' },
      { via: 'menu', action: 'open-app-settings' },
      { via: 'shortcut', label: 'Ctrl/Cmd+,' }
    ],
    testIds: ['app-settings-button', 'appsettings-section-advanced']
  },
  {
    id: 'app-settings-general-appearance',
    label: 'Appearance',
    path: [...APP, 'Appearance'],
    kind: 'section',
    scope: 'app',
    summary: 'Choose the theme (Dark, Light or System) and the accent colour.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.appearance }],
    settings: ['appearance.theme', 'appearance.accent'],
    testIds: ['appearance-section']
  },
  {
    id: 'app-settings-general-notifications',
    label: 'Notifications',
    path: [...APP, 'General', 'Notifications'],
    kind: 'section',
    scope: 'app',
    summary: 'Turn desktop notifications on or off for runs that need attention or finish.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.notifications }],
    settings: ['notifications'],
    testIds: ['notifications-switch']
  },
  {
    id: 'app-settings-general-canvas',
    label: 'Canvas',
    path: [...APP, 'Appearance', 'Canvas'],
    kind: 'section',
    scope: 'app',
    summary: 'Pick how the org chart and live canvases look: background, layout, lines, how agents are drawn, accent tint and minimap, with a live sample.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.canvas }, { via: 'button', label: 'Canvas style', on: 'run-canvas-style' }],
    settings: [
      'appearance.canvas.pattern',
      'appearance.canvas.tint',
      'appearance.canvas.edges',
      'appearance.canvas.layout',
      'appearance.canvas.nodeStyle',
      'appearance.canvas.minimap'
    ],
    testIds: ['canvas-preview', 'canvas-preset', 'canvas-customise']
  },
  {
    id: 'app-settings-general-new-projects',
    label: 'New projects',
    path: [...APP, 'General', 'New projects'],
    kind: 'section',
    scope: 'app',
    summary: 'The permission mode new projects start with. Existing projects keep their own.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.newProjects }],
    settings: ['defaultPermissionMode'],
    testIds: ['new-projects-section', 'default-mode-select']
  },
  {
    id: 'app-settings-general-motion',
    label: 'Motion',
    path: [...APP, 'Appearance', 'Motion'],
    kind: 'section',
    scope: 'app',
    summary: 'Follow the system setting or always reduce motion.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.appearance }],
    settings: ['appearance.reduceMotion']
  },
  {
    id: 'app-settings-general-assistant-models',
    label: 'Assistant models',
    path: [...APP, 'General', 'Advanced', 'Assistant models'],
    kind: 'section',
    scope: 'app',
    summary: 'In the Advanced card of General: Choose opens a dialog to set the model tier for the setup interview, the Tools helper model (MCP assistant), the Skills helper model (Skill assistant) and Chat.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.assistantModels }],
    settings: ['setupModel', 'mcpAssistModel', 'skillAssistModel', 'quickRunModel'],
    testIds: ['assistant-models-note', 'skill-assist-model-row', 'quick-run-model-row']
  },
  {
    id: 'app-settings-general-new-projects-advanced',
    label: 'New projects (advanced)',
    path: [...APP, 'General', 'Advanced', 'New projects (advanced)'],
    kind: 'section',
    scope: 'app',
    summary: 'In the Advanced card of General: the starting model tier for a new project\'s orchestrator and for its reports.',
    reach: [{ via: 'button', label: 'Orchestrator starting tier', on: 'app-settings-general' }],
    settings: ['defaultRootModel', 'defaultReportModel'],
    testIds: ['default-root-model-row', 'default-report-model-row']
  },
  {
    id: 'app-settings-general-terminal',
    label: 'Terminal command',
    path: [...APP, 'About and updates', 'Terminal command'],
    kind: 'section',
    scope: 'app',
    summary: 'In About and updates, the last card: install or update the orgai command (the terminal command) with npm (orgai-cli, tag latest or next to match this app), copy the install command, cancel a running install, or remove the old command an older OrgAI app put on your PATH. The orgai command is a separate app with its own projects and settings.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.terminal }],
    settings: [],
    testIds: ['cli-command-row']
  },
  {
    id: 'app-settings-general-spending',
    label: 'Warn me at',
    path: [...APP, 'General', 'Spending', 'Warn me at'],
    kind: 'section',
    scope: 'app',
    summary: 'Spending alerts: warn in the run and the Inbox when spending reaches a share of a project\'s limit (a monthly, daily or per-run cap), for every project. Off, or a percent. The caps themselves are in a project\'s Settings, Spending limits.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.spending }],
    settings: ['spendWarnPercent'],
    testIds: ['appsettings-section-spending', 'spend-warn-select']
  },
  {
    id: 'app-settings-connections',
    label: 'AI providers',
    path: [...APP, 'AI providers'],
    kind: 'pane',
    scope: 'app',
    summary: 'Your providers as tiles: connect, test and disconnect a provider and see its models in its pop-up, where "Use <provider> instead" or "Back to automatic" chooses the provider new projects use. Add proxy connections; the Costs and Model prices cards are further down (visible, no Advanced).',
    reach: [
      { via: 'menu', action: 'open-connections' },
      { via: 'deepLink', target: APP_SETTINGS_PANES.connections }
    ],
    settings: ['defaultConnection'],
    testIds: ['providers-card', 'provider-tile', 'provider-dialog', 'connection-make-default', 'connection-default-auto']
  },
  {
    id: 'app-settings-connections-proxies',
    label: 'Proxies',
    path: [...APP, 'AI providers', 'Proxies'],
    kind: 'section',
    scope: 'app',
    summary: 'Add, test, edit and remove proxy connections that serve models over your own gateway.',
    reach: [{ via: 'button', label: 'Add proxy', on: 'app-settings-connections' }],
    testIds: ['proxy-add', 'proxy-dialog', 'proxy-submit', 'proxy-test-header']
  },
  {
    id: 'app-settings-connections-costs',
    label: 'Costs',
    path: [...APP, 'AI providers', 'Costs'],
    kind: 'section',
    scope: 'app',
    summary: 'Choose whether a community price list fills in prices for models with no built-in price.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.costs }],
    settings: ['communityPrices'],
    testIds: ['community-prices-row', 'community-prices-switch']
  },
  {
    id: 'app-settings-connections-model-prices',
    label: 'Model prices',
    path: [...APP, 'AI providers', 'Model prices'],
    kind: 'section',
    scope: 'app',
    summary: 'Set your own per-model prices, which win over every other source.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.modelPrices }],
    settings: ['modelPrices'],
    testIds: ['model-prices-unreported']
  },
  {
    id: 'app-settings-connectors',
    label: 'Tools and services',
    path: [...APP, 'Tools and services'],
    kind: 'pane',
    scope: 'app',
    summary: 'A gallery of services to sign in to or add, with search and filters, then your presets and custom servers.',
    reach: [
      { via: 'menu', action: 'open-connectors' },
      { via: 'deepLink', target: APP_SETTINGS_PANES.mcpLibrary }
    ],
    testIds: ['connectors-section', 'connector-tile', 'connector-action', 'connector-dialog']
  },
  {
    id: 'app-settings-connectors-custom',
    label: 'Custom servers',
    path: [...APP, 'Tools and services', 'Custom servers'],
    kind: 'section',
    scope: 'app',
    summary: 'Add, edit, test and remove your own MCP servers, or ask the MCP assistant to configure one.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.mcpLibrary }],
    testIds: ['mcp-library-assist', 'presets-section']
  },
  {
    id: 'app-settings-connectors-github',
    label: 'Sign in with GitHub',
    path: [...APP, 'Tools and services', 'GitHub', 'Sign in with GitHub'],
    kind: 'dialog',
    scope: 'app',
    summary: 'Connect the GitHub service: on the GitHub tile choose Sign in, then Sign in with GitHub. OrgAI shows a code to enter on github.com/login/device (device sign-in); you can also use a token instead. Cancel or Escape leaves the tile as it was.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_PANES.mcpLibrary }, { via: 'button', label: 'Sign in', on: 'app-settings-connectors' }],
    testIds: ['connector-tile', 'connector-action', 'connector-dialog']
  },
  {
    id: 'app-settings-skill-library',
    label: 'Skills',
    path: [...APP, 'Skills'],
    kind: 'pane',
    scope: 'app',
    summary: 'The app-wide skills you can link into projects, with the projects and roles that use each.',
    reach: [
      { via: 'menu', action: 'open-skill-library' },
      { via: 'deepLink', target: APP_SETTINGS_SECTIONS.skillLibrary }
    ],
    testIds: ['skill-library-row', 'skill-library-used-by']
  },
  {
    id: 'app-settings-kit',
    label: 'Templates',
    path: [...APP, 'Templates'],
    kind: 'pane',
    scope: 'app',
    summary: 'Manage team templates and export or import a practice kit of skills, servers, presets and templates in one file.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_PANES.kit }],
    testIds: ['templates-section', 'kit-section']
  },
  {
    id: 'app-settings-kit-templates',
    label: 'Team templates',
    path: [...APP, 'Templates', 'Team templates'],
    kind: 'section',
    scope: 'app',
    summary: 'The saved team templates you can apply to a project or start a project from.',
    reach: [{ via: 'deepLink', target: APP_SETTINGS_SECTIONS.templates }],
    testIds: ['templates-section']
  },
  {
    id: 'app-settings-about',
    label: 'About and updates',
    path: [...APP, 'About and updates'],
    kind: 'pane',
    scope: 'app',
    summary: 'Updates (check, download, install), Help (ask how OrgAI works, keyboard shortcuts, report a problem), the version, data folder and links, and the orgai terminal command row.',
    reach: [{ via: 'menu', action: 'open-about' }, { via: 'deepLink', target: APP_SETTINGS_SECTIONS.about }],
    testIds: ['about-block']
  },

  // ----- Assistants -----
  {
    id: 'chat-start',
    label: 'Chat',
    path: ['Assistants', 'Chat'],
    kind: 'view',
    scope: 'assistant',
    summary: 'Talk to a single assistant, optionally in a folder, and ask it about OrgAI itself or have it change settings through cards you approve. Save the chat as a project later.',
    reach: [
      { via: 'sidebar', label: 'Chat' },
      { via: 'menu', action: 'open-chat' },
      { via: 'menu', action: 'new-chat' },
      { via: 'menu', action: 'ask-about-orgai' },
      { via: 'shortcut', label: 'Ctrl/Cmd+Shift+N' }
    ],
    settings: ['quickRunModel'],
    testIds: ['assistant-start-quick', 'assistant-instruction', 'assistant-start', 'chat-folder-toggle', 'chat-allow-edits']
  },
  {
    id: 'mcp-assistant-start',
    label: 'MCP assistant',
    path: ['Assistants', 'MCP assistant'],
    kind: 'view',
    scope: 'assistant',
    summary: 'Describe a server or connection you want and the assistant proposes it for your approval; it can build a small server in a scratch workspace.',
    reach: [{ via: 'sidebar', label: 'MCP assistant' }, { via: 'menu', action: 'open-mcp-assistant' }],
    settings: ['mcpAssistModel'],
    testIds: ['assistant-start-harness', 'mcp-allow-build']
  },
  {
    id: 'skill-assistant-start',
    label: 'Skill assistant',
    path: ['Assistants', 'Skill assistant'],
    kind: 'view',
    scope: 'assistant',
    summary: 'Describe a skill you want and the assistant proposes it for your approval, for the library or a project.',
    reach: [{ via: 'sidebar', label: 'Skill assistant' }, { via: 'menu', action: 'open-skill-assistant' }],
    settings: ['skillAssistModel'],
    testIds: ['assistant-start-skills']
  },

  // ----- Run view -----
  {
    id: 'run-strip',
    label: 'Run strip',
    path: [PROJ, 'Live', 'Run strip'],
    kind: 'section',
    scope: 'run',
    summary:
      'Run tabs, one per conversation, with Interrupt, an optional End session and Org retrospective for the shown run. Hiding the tab of an idle run with nothing pending ends its session too; a working run, or one waiting on a card, keeps going when hidden, and a tab stays when its session ends; sending continues the conversation.',
    reach: [
      { via: 'tab', label: 'Run tabs' },
      { via: 'menu', action: 'close-tab' },
      { via: 'menu', action: 'interrupt-run' },
      { via: 'menu', action: 'end-session' },
      { via: 'menu', action: 'org-retrospective' },
      { via: 'menu', action: 'open-run-window' },
      { via: 'menu', action: 'save-chat-as-project' }
    ],
    testIds: ['run-strip', 'run-tabs', 'run-save-as-project']
  },
  {
    id: 'run-plan',
    label: 'Plan',
    path: [PROJ, 'Live', 'Plan'],
    kind: 'tab',
    scope: 'run',
    summary: 'Review plan progress and temporary specialists under their plan steps or in Related work. Expand an assignment for its prerequisites, staffing, check, attempts and any reused method. Acceptance reflects the lead’s assessment.',
    reach: [
      { via: 'button', label: 'Plan progress', on: 'project-live' },
      { via: 'tab', label: 'Plan' }
    ],
    testIds: ['run-plan', 'plan-strip', 'side-tab-plan', 'session-specialist', 'session-specialist-toggle']
  },
  {
    id: 'run-toolbar',
    label: 'Canvas toolbar',
    path: [PROJ, 'Live', 'Canvas toolbar'],
    kind: 'section',
    scope: 'run',
    summary: 'Run details, the Hide finished agents switch, zoom and fit, the canvas style and legend, and the conversation toggle.',
    reach: [
      { via: 'menu', action: 'toggle-hide-finished' },
      { via: 'menu', action: 'canvas-fit' },
      { via: 'menu', action: 'canvas-zoom-in' },
      { via: 'menu', action: 'canvas-zoom-out' }
    ],
    testIds: ['run-meta', 'run-layout-toggle']
  },
  {
    id: 'run-canvas-style',
    label: 'Canvas style',
    path: [PROJ, 'Live', 'Canvas toolbar', 'Canvas style'],
    kind: 'popover',
    scope: 'run',
    summary: 'Pick a canvas style at once; More opens the Canvas section in App settings.',
    reach: [{ via: 'button', label: 'Canvas style', on: 'run-toolbar' }],
    testIds: ['canvas-style-button', 'canvas-style-popover', 'canvas-style-more']
  },
  {
    id: 'run-legend',
    label: 'Legend',
    path: [PROJ, 'Live', 'Canvas toolbar', 'Legend'],
    kind: 'popover',
    scope: 'run',
    summary: 'What the canvas colours and shapes mean.',
    reach: [{ via: 'button', label: 'Legend', on: 'run-toolbar' }],
    testIds: ['canvas-legend']
  },
  {
    id: 'run-side-panel',
    label: 'Side panel',
    path: [PROJ, 'Live', 'Side panel'],
    kind: 'section',
    scope: 'run',
    summary: 'Tabs for the Transcript, Plan, Usage, Knowledge (engagements) and Logs of the shown run. It resizes and collapses to a rail.',
    reach: [{ via: 'button', label: 'Side panel', on: 'project-live' }],
    testIds: ['side-tab-transcript', 'side-tab-plan', 'side-tab-usage', 'side-tab-knowledge', 'side-tab-logs']
  },
  {
    id: 'run-transcript',
    label: 'Transcript',
    path: [PROJ, 'Live', 'Side panel', 'Transcript'],
    kind: 'tab',
    scope: 'run',
    summary: 'What each agent said and did, with tool calls and notes OrgAI wrote.',
    reach: [{ via: 'button', label: 'Transcript', on: 'run-side-panel' }],
    testIds: ['side-tab-transcript']
  },
  {
    id: 'run-usage',
    label: 'Usage',
    path: [PROJ, 'Live', 'Side panel', 'Usage'],
    kind: 'tab',
    scope: 'run',
    summary: 'Cost, tokens, time and skills loaded for the run, by model and role.',
    reach: [{ via: 'button', label: 'Usage', on: 'run-side-panel' }],
    testIds: ['side-tab-usage', 'usage-skills']
  },
  {
    id: 'run-outputs',
    label: 'Files',
    path: [PROJ, 'Live', 'Side panel', 'Files'],
    kind: 'tab',
    scope: 'run',
    summary: 'The documents, spreadsheets, diagrams and files this run produced, with an in-window preview.',
    reach: [{ via: 'button', label: 'Files', on: 'run-side-panel' }],
    testIds: ['side-tab-outputs', 'run-output-row', 'run-meta-outputs']
  },
  {
    id: 'run-knowledge',
    label: 'Knowledge',
    path: [PROJ, 'Live', 'Side panel', 'Knowledge'],
    kind: 'tab',
    scope: 'engagement',
    summary: 'What the team recalled and recorded in this run. Engagement work runs only.',
    reach: [{ via: 'button', label: 'Knowledge', on: 'run-side-panel' }],
    testIds: ['side-tab-knowledge']
  },
  {
    id: 'run-decision-tray',
    label: 'Decision tray',
    path: [PROJ, 'Live', 'Decision tray'],
    kind: 'section',
    scope: 'run',
    summary: 'Cards that need your answer: permissions, questions, proposals and merge reviews.',
    reach: [{ via: 'menu', action: 'go-to-decision' }, { via: 'shortcut', label: 'Ctrl/Cmd+.' }],
    testIds: ['tray-announce', 'decision-card']
  },
  {
    id: 'run-composer',
    label: 'Composer',
    path: [PROJ, 'Live', 'Composer'],
    kind: 'section',
    scope: 'run',
    summary: 'Type to the running agent, attach images, or continue an ended conversation with its memory.',
    reach: [{ via: 'button', label: 'Composer', on: 'project-live' }],
    testIds: ['composer-cut-notice', 'go-to-latest']
  },
  {
    id: 'voice-setup',
    label: 'Voice setup',
    path: ['Composer', 'Voice setup'],
    kind: 'dialog',
    scope: 'run',
    summary: 'Install or remove local English speech models, choose a speaker, adjust speed and volume, and preview the voice.',
    reach: [{ via: 'button', label: 'Set up voice dictation', on: 'run-composer' },
      { via: 'button', label: 'Voice setup', on: 'run-composer' },
      { via: 'button', label: 'Read aloud', on: 'run-conversation' }],
    testIds: ['voice-setup-dialog', 'voice-dictate', 'voice-setup', 'voice-read-aloud']
  },
  {
    id: 'run-conversation',
    label: 'Conversation layout',
    path: [PROJ, 'Live', 'Conversation layout'],
    kind: 'section',
    scope: 'run',
    summary: 'Show the root agent\'s transcript as a conversation instead of the canvas, and switch back.',
    reach: [{ via: 'menu', action: 'toggle-conversation' }, { via: 'button', label: 'Show conversation', on: 'run-toolbar' }],
    testIds: ['run-layout-toggle', 'run-conversation', 'conversation-transcript']
  },

  // ----- Application menu -----
  {
    id: 'menu-file',
    label: 'File',
    path: ['Menu', 'File'],
    kind: 'menu',
    scope: 'app',
    summary: 'New project, New chat, Assistants, Close tab, App settings, Connections, Connectors and Skill library.',
    reach: [{ via: 'tab', label: 'Menu bar > File' }]
  },
  {
    id: 'menu-view',
    label: 'View',
    path: ['Menu', 'View'],
    kind: 'menu',
    scope: 'app',
    summary: 'Live, History, Team and Project settings, the sidebar toggle and the canvas items.',
    reach: [{ via: 'tab', label: 'Menu bar > View' }]
  },
  {
    id: 'menu-run',
    label: 'Run',
    path: ['Menu', 'Run'],
    kind: 'menu',
    scope: 'app',
    summary: 'New run, open in a new window, Go to decision, Show what needs you, Interrupt, End session, Save chat as project and Org retrospective.',
    reach: [{ via: 'tab', label: 'Menu bar > Run' }]
  },
  {
    id: 'menu-help',
    label: 'Help',
    path: ['Menu', 'Help'],
    kind: 'menu',
    scope: 'app',
    summary: 'Documentation, Report an issue, Keyboard shortcuts, Ask OrgAI about itself, the logs and data folders and About.',
    reach: [{ via: 'tab', label: 'Menu bar > Help' }, { via: 'menu', action: 'ask-about-orgai' }]
  }
]

const BY_ID: ReadonlyMap<string, AtlasSurface> = new Map(ATLAS_SURFACES.map((s) => [s.id, s]))

export function isAtlasSurfaceId(value: unknown): value is AtlasSurfaceId {
  return typeof value === 'string' && (ATLAS_SURFACE_IDS as readonly string[]).includes(value)
}

/** The surface of an id (every id has one; atlas.test.ts requires it). */
export function atlasSurface(id: AtlasSurfaceId): AtlasSurface {
  return BY_ID.get(id) as AtlasSurface
}

/** "Settings › App › Appearance" (the path joined with ' › '); the id itself for an id with no surface. */
export function atlasPath(id: AtlasSurfaceId): string {
  const s = BY_ID.get(id)
  return s ? s.path.join(' › ') : id
}

// ---------- Field and menu docs ----------
// These are total `Record<keyof …>` tables: a new AppSettings or Project field or MenuAction without a doc fails typecheck.

export const APP_SETTING_DOCS: Readonly<Record<keyof AppSettings, AtlasSettingDoc>> = {
  defaultPermissionMode: {
    summary: 'The permission mode new projects start with. Existing projects keep their own.',
    surface: 'app-settings-general-new-projects',
    control: 'user',
    proposable: true
  },
  defaultMaxBudgetUsd: {
    summary: 'Estimated-cost cap per run for new projects; unset means no cap. No screen shows it yet.',
    surface: 'none',
    control: 'user',
    proposable: true
  },
  defaultKeepRuns: { summary: 'How many runs new projects keep on disk. No screen shows it yet.', surface: 'none', control: 'user', proposable: true },
  defaultIsolateWriters: {
    summary: 'Whether new projects run file-editing reports in their own worktrees. No screen shows it yet.',
    surface: 'none',
    control: 'user',
    proposable: true
  },
  defaultRootModel: {
    summary: 'The model tier or id a new project\'s orchestrator starts with.',
    surface: 'app-settings-general-new-projects-advanced',
    control: 'user',
    proposable: true
  },
  defaultReportModel: {
    summary: 'The model tier or id a new project\'s other roles start with.',
    surface: 'app-settings-general-new-projects-advanced',
    control: 'user',
    proposable: true
  },
  setupModel: {
    summary: 'The model for the setup interview (the Architect), its revisions and the retrospective.',
    surface: 'app-settings-general-assistant-models',
    control: 'user',
    proposable: true
  },
  mcpAssistModel: {
    summary: 'The model for the MCP assistant.',
    surface: 'app-settings-general-assistant-models',
    control: 'user',
    proposable: true
  },
  skillAssistModel: {
    summary: 'The model for the Skill assistant.',
    surface: 'app-settings-general-assistant-models',
    control: 'user',
    proposable: true
  },
  quickRunModel: {
    summary: 'The model for Chat\'s single assistant.',
    surface: 'app-settings-general-assistant-models',
    control: 'user',
    proposable: true
  },
  providerAuth: {
    summary: 'A mirror of the Anthropic connection\'s sign-in mode, kept for older code. Change it on Connections.',
    surface: 'none',
    control: 'main'
  },
  connections: {
    summary: 'The built-in connections\' records (no secrets). Managed through the Connections cards.',
    surface: 'app-settings-connections',
    control: 'main'
  },
  proxies: {
    summary: 'The proxy connections, in order. Managed through the Proxies dialog, never saved as a plain setting.',
    surface: 'app-settings-connections-proxies',
    control: 'main'
  },
  defaultConnection: {
    summary: 'The connection new projects, Chat and the assistants use. Automatic unless you choose one on a connection card ("Use for new projects").',
    surface: 'app-settings-connections',
    control: 'main'
  },
  projectRunProvider: {
    summary: 'Provider for new Team and Ask runs started from projects and engagements. Use project settings to follow the saved team routing.',
    surface: 'app-settings-connections',
    control: 'user'
  },
  defaultConnectionChosen: {
    summary: 'Whether you picked the default connection yourself; false means OrgAI picks it automatically.',
    surface: 'app-settings-connections',
    control: 'main'
  },
  defaultConnectionReplaced: {
    summary: 'The connection an automatic switch replaced, so the default can move back when it reconnects.',
    surface: 'none',
    control: 'main'
  },
  notifications: {
    summary: 'Desktop notifications when a run needs attention or finishes.',
    surface: 'app-settings-general-notifications',
    control: 'user',
    proposable: true
  },
  appearance: {
    summary: 'Theme, accent colour, canvas style and reduced motion.',
    surface: 'app-settings-general-appearance',
    control: 'user',
    proposable: true
  },
  opusGuardThreshold: {
    summary: 'The weekly plan-window percentage at which the plan guard moves new deep-tier reports to the everyday tier. No screen shows it yet.',
    surface: 'none',
    control: 'user',
    proposable: true
  },
  defaultPreferEverydayNearLimit: {
    summary: 'Old default for the plan guard; new projects now leave it automatic.',
    surface: 'none',
    control: 'deprecated'
  },
  defaultPreferSonnetNearLimit: {
    summary: 'Older name of the same plan guard default, kept in step for old code.',
    surface: 'none',
    control: 'deprecated'
  },
  communityPrices: {
    summary: 'Use a community price list for models with no built-in price. On unless turned off.',
    surface: 'app-settings-connections-costs',
    control: 'user',
    proposable: true
  },
  defaultAutoContinue: {
    summary: 'Whether new projects keep going until the plan is complete. No screen shows it yet.',
    surface: 'none',
    control: 'user',
    proposable: true
  },
  defaultMaxAutoContinues: {
    summary: 'The most automatic continues per run for new projects. No screen shows it yet.',
    surface: 'none',
    control: 'user',
    proposable: true
  },
  modelPrices: {
    summary: 'Your own per-model prices; they win over every other price source.',
    surface: 'app-settings-connections-model-prices',
    control: 'user'
  },
  // The "Check for updates automatically" switch in App settings > About > Updates (components/updates/UpdatesSection.tsx).
  autoUpdateCheck: {
    summary: 'Check GitHub for a new OrgAI release about 30 seconds after launch and then every six hours ("Check for updates automatically" under About > Updates). It never downloads on its own; an update you downloaded installs when you restart from About or the next time OrgAI quits. On unless turned off.',
    surface: 'app-settings-about',
    control: 'user'
  },
  // PLACEHOLDER (Schedules contract): the renderer engineer points this at the Schedules surface. Never proposable.
  schedulesPaused: { summary: 'Pause every schedule at once. Nothing fires while it is on.', surface: 'schedules', control: 'user' },
  // The person's own name for the Home greeting. Never proposable and never sent to a model.
  displayName: { summary: 'Your own name, shown only in the Home greeting. Optional, up to 40 characters, kept on this computer and never sent to a model.', surface: 'dashboard', control: 'user' },
  // UI overhaul (docs/design/ui-overhaul/impl-runtime.md). Surfaces move to the new settings pages when the renderer lands them.
  playSound: { summary: 'Play a sound when something needs you. Off unless turned on.', surface: 'none', control: 'user' },
  spendWarnPercent: { summary: 'Warn in the run (and Needs you) when spending reaches this percent of a limit, for example 80. Off unless set. Set in General, Spending ("Warn me at").', surface: 'app-settings-general-spending', control: 'user' },
  openAtLogin: { summary: 'Start OrgAI when you sign in to this computer. Off unless turned on.', surface: 'none', control: 'user' },
  closeBehavior: { summary: 'What closing the last window does: quit (the default) or keep running in the background while runs or schedules are live.', surface: 'none', control: 'user' },
  keepAwakeDuringRuns: { summary: 'Keep the computer from sleeping while a run is live. Off unless turned on.', surface: 'none', control: 'user' },
  notifyNeedsMe: { summary: 'Older combined switch for "needs you" notifications; now only seeds the four below when they are missing.', surface: 'none', control: 'user' },
  notifyApprovals: { summary: 'Notify when an agent needs approval (under the main notifications switch). On unless turned off.', surface: 'none', control: 'user' },
  notifyQuestions: { summary: 'Notify when a question, proposal or review is waiting (under the main notifications switch). On unless turned off.', surface: 'none', control: 'user' },
  notifyTurnEnded: { summary: 'Notify when a turn finishes and waits for your reply (under the main notifications switch). On unless turned off.', surface: 'none', control: 'user' },
  notifyUsageLimit: { summary: 'Notify when a run pauses at a usage limit (under the main notifications switch). On unless turned off.', surface: 'none', control: 'user' },
  notifyRunFailed: { summary: 'Notify when a run fails (under the main notifications switch). On unless turned off.', surface: 'none', control: 'user' },
  notifyRunFinished: { summary: 'Notify when a run finishes (under the main notifications switch). On unless turned off.', surface: 'none', control: 'user' },
  notifyScheduleFindings: { summary: 'Notify when a scheduled run finds something (under the main notifications switch). On unless turned off.', surface: 'none', control: 'user' },
  dateFormat: { summary: 'How dates are written in the app.', surface: 'none', control: 'user' }
}

export const PROJECT_SETTING_DOCS: Readonly<Record<keyof Project, AtlasSettingDoc>> = {
  id: { summary: 'The project\'s stable id.', surface: 'none', control: 'main' },
  name: { summary: 'The project\'s name.', surface: 'project-settings-general', control: 'user' },
  path: { summary: 'The working directory agents operate in.', surface: 'project-settings-general', control: 'user' },
  kind: {
    summary: 'Code or Engagement, chosen when the project is created.',
    surface: 'dashboard-new-project',
    control: 'user'
  },
  referenceDirectories: {
    summary: 'Folders agents may read but never change.',
    surface: 'project-settings-reference-folders',
    control: 'user'
  },
  folderConfigTrust: {
    summary: 'Whether the folder\'s own agent settings may load; set by OrgAI and changed by reviewing them.',
    surface: 'project-settings-folder-trust',
    control: 'main'
  },
  client: {
    summary: 'Engagements: who the work is for, used to group projects.',
    surface: 'project-settings-general',
    control: 'user',
    proposable: true
  },
  allowedDirectories: {
    summary: 'Extra folders agents may read and edit like the project folder.',
    surface: 'project-settings-allowed-folders',
    control: 'user'
  },
  brief: {
    summary: 'Free text describing the project and its work.',
    surface: 'project-settings-general',
    control: 'user',
    proposable: true
  },
  provider: {
    summary: 'Which connection and models the project runs on.',
    surface: 'project-settings-connection',
    control: 'user'
  },
  runProviderModels: {
    summary: 'Model and effort choices for roles when new runs use the provider selected in App settings.',
    surface: 'project-team',
    control: 'user'
  },
  permissionMode: {
    summary: 'How much agents may do without asking.',
    surface: 'project-settings-permissions',
    control: 'user',
    proposable: true
  },
  maxBudgetUsd: {
    summary: 'Estimated-cost cap per run; unset means no cap.',
    surface: 'project-settings-limits',
    control: 'user',
    proposable: true
  },
  maxSubagentDepth: {
    summary: 'How many levels of reports may spawn their own; automatic from the org chart unless set.',
    surface: 'project-settings-runs',
    control: 'user',
    proposable: true
  },
  maxConcurrentSubagents: {
    summary: 'The most reports running at once; automatic unless set.',
    surface: 'project-settings-runs',
    control: 'user',
    proposable: true
  },
  isolateWriters: {
    summary: 'Run file-editing reports in their own git worktrees and merge them back.',
    surface: 'project-settings-maintenance',
    control: 'user',
    proposable: true
  },
  reviewMerges: {
    summary: 'Pause to review each worktree\'s diff before it merges.',
    surface: 'project-settings-maintenance',
    control: 'user',
    proposable: true
  },
  keepRuns: { summary: 'How many runs to keep on disk.', surface: 'project-settings-runs', control: 'user' },
  maxWindowShare: {
    summary: 'Subscription plans: stop a run at this share of the five-hour window.',
    surface: 'project-settings-limits',
    control: 'user'
  },
  preferEverydayNearLimit: {
    summary: 'Plan guard: Automatic, On or Off.',
    surface: 'project-settings-plan-guard',
    control: 'user'
  },
  preferSonnetNearLimit: {
    summary: 'Older name of the plan guard setting.',
    surface: 'none',
    control: 'deprecated'
  },
  autoContinue: {
    summary: 'Keep going until the plan is complete.',
    surface: 'project-settings-runs',
    control: 'user',
    proposable: true
  },
  maxAutoContinues: {
    summary: 'The most automatic continues per run.',
    surface: 'project-settings-runs',
    control: 'user',
    proposable: true
  },
  runMessaging: {
    summary: 'Let this project\'s runs message other runs; on for code projects, off for engagements unless set.',
    surface: 'project-settings-runs',
    control: 'user'
  },
  showThinking: {
    summary: 'Show the agents\' thinking in the conversation (reasoning entries); hidden unless turned on. Display only: it changes nothing a run does.',
    surface: 'project-settings-runs',
    control: 'user'
  },
  knowledgeAutoContext: {
    summary: 'Engagements: add known knowledge items to what agents receive.',
    surface: 'project-settings-context-notes',
    control: 'user'
  },
  staffing: {
    summary: 'Run staffing: Automatic (tier and effort picked per assignment, within each role\'s own setting) or Fixed (every role as configured). In Models, under Run staffing.',
    surface: 'project-settings-models',
    control: 'user'
  },
  staffingGoal: {
    summary: 'Run staffing goal: balanced, speed or cost; a run may override it. In Models, under Run staffing.',
    surface: 'project-settings-models',
    control: 'user'
  },
  extraVerification: {
    summary: 'Ask the team to verify the main risk a second way. A run may override this default.',
    surface: 'project-settings-models',
    control: 'user'
  },
  reviewPolicy: {
    summary: 'When the lead asks for review: always, by risk (the default) or never; required reports always win. In Models, under Run staffing.',
    surface: 'project-settings-models',
    control: 'user'
  },
  roles: { summary: 'The org chart\'s roles.', surface: 'project-team', control: 'user' },
  // UI overhaul (docs/design/ui-overhaul/impl-runtime.md). The redesigned project panes show these.
  maxDailyUsd: { summary: 'Most this project may spend in a day (a daily limit or cap) across all its runs and schedules. No cap unless set. In Spending limits, "One day".', surface: 'project-settings-limits', control: 'user' },
  maxMonthlyUsd: { summary: 'Most this project may spend in a calendar month (a monthly limit or cap) across all its runs and schedules. No cap unless set. In Spending limits, "One month".', surface: 'project-settings-limits', control: 'user' },
  onSpendLimit: { summary: 'What a run does when the daily or monthly limit is reached: pause until the period resets (the default) or stop. In Spending limits, "When a limit is reached".', surface: 'project-settings-limits', control: 'user' },
  maxAgentsPerRun: { summary: 'Most agents one run may start in total. No cap unless set. In Runs, "How big a run can get".', surface: 'project-settings-runs', control: 'user' },
  schedulesNearPlanLimit: { summary: 'Let scheduled runs start while the plan window is near its limit. Off unless turned on.', surface: 'none', control: 'user' },
  mainBranch: { summary: 'The branch finished work merges into. The detected default branch unless set.', surface: 'project-settings-maintenance', control: 'user' },
  requireTestsPass: { summary: 'Run the test command in a finished copy before merging it; a failure stops the merge. Off unless turned on.', surface: 'project-settings-maintenance', control: 'user' },
  testCommand: { summary: 'The command that runs the tests for "Require tests to pass".', surface: 'project-settings-maintenance', control: 'user' },
  askBeforeStrongerModel: { summary: 'Ask before automatic staffing moves work to a stronger model than the role\'s own. Off unless turned on. In Models, under Run staffing.', surface: 'project-settings-models', control: 'user' },
  branchNamePattern: { summary: 'How OrgAI names the branches it creates for reports, for example orgai/{task}. Branches a provider names itself keep their names.', surface: 'none', control: 'user' },
  keepFailedBranchesDays: { summary: 'Remove failed or discarded finished copies after this many days. Kept unless set.', surface: 'project-settings-maintenance', control: 'user' },
  mcpServers: {
    summary: 'The MCP servers and connected services this project\'s roles may use.',
    surface: 'project-team-catalog-connections',
    control: 'user'
  },
  plugins: { summary: 'Plugins loaded for this project\'s runs.', surface: 'project-team-catalog-plugins', control: 'user' },
  skills: { summary: 'The skills this project\'s roles may be granted.', surface: 'project-team-catalog-skills', control: 'user' },
  skillEvaluation: {
    summary: 'Whether the model step of skill evaluation runs; follows the Team assistant setting unless set.',
    surface: 'project-settings-team-assistant',
    control: 'user'
  },
  teamReview: {
    summary: 'The Team assistant\'s mode: off, free checks or AI suggestions.',
    surface: 'project-settings-team-assistant',
    control: 'user'
  },
  setup: { summary: 'The state of the setup interview and the saved architecture file.', surface: 'project-settings-maintenance', control: 'main' },
  createdAt: { summary: 'When the project was created.', surface: 'none', control: 'main' },
  updatedAt: { summary: 'When the project was last saved.', surface: 'none', control: 'main' }
}

export const MENU_ACTION_DOCS: Readonly<Record<MenuAction, string>> = {
  'new-project': 'File > New project: opens the New project dialog.',
  'new-chat': 'File > New chat: opens a fresh Chat start page.',
  'open-chat': 'File > Assistants > Chat: opens Chat, or the Chat run that needs you.',
  'open-mcp-assistant': 'File > Assistants > MCP assistant: opens the MCP assistant.',
  'open-skill-assistant': 'File > Assistants > Skill assistant: opens the Skill assistant.',
  'new-run': 'Run > New run: opens a new run page in the current project.',
  'interrupt-run': 'Run > Interrupt turn: stops the shown run\'s current turn without ending the session.',
  'end-session': 'Run > End session: ends the shown run\'s session.',
  'org-retrospective': 'Run > Org retrospective: asks the Architect to review how the team worked in the shown run.',
  'show-live': 'View > Live: shows the project\'s Live tab.',
  'show-history': 'View > History: shows the project\'s History tab.',
  'show-team': 'View > Team: shows the project\'s Team tab.',
  'show-project-settings': 'View > Project settings: shows the project\'s Settings tab.',
  'open-app-settings': 'File > App settings: opens Settings on General.',
  'open-connections': 'File > Connections: opens Settings on AI providers.',
  'open-connectors': 'File > Connectors: opens Settings on Tools and services.',
  'open-skill-library': 'File > Skill library: opens Settings on Skills.',
  'open-about': 'Help > About OrgAI: opens Settings on About and updates.',
  'toggle-sidebar': 'View > Toggle sidebar: collapses or expands the sidebar.',
  'toggle-hide-finished': 'View > Canvas > Hide finished agents: folds finished agents on the live canvas.',
  'canvas-fit': 'View > Canvas > Fit canvas: fits the canvas to the window.',
  'keyboard-shortcuts': 'Help > Keyboard shortcuts: opens the shortcuts dialog.',
  'close-tab': 'File > Close tab: hides the shown run tab; an idle session with nothing pending ends with it (find it in History), a working one keeps going (reopen it from the sidebar or History).',
  'go-to-decision': 'Run > Go to decision: jumps to the open decision card.',
  'show-needs-you': 'Run > Show what needs you: opens the list of waiting decisions.',
  'toggle-conversation': 'View > Canvas > Show conversation: switches the run between canvas and conversation layout.',
  'save-chat-as-project': 'Run > Save chat as project: turns a Chat run into a project in its folder.',
  'open-run-window': 'Run > Open in new window: shows the run in its own window.',
  'canvas-zoom-in': 'View > Canvas > Zoom in: zooms the live canvas in.',
  'canvas-zoom-out': 'View > Canvas > Zoom out: zooms the live canvas out.',
  'ask-about-orgai': 'Help > Ask OrgAI about itself…: opens Chat ready for a question about the app.',
  'show-usage': 'View > Usage: opens the app-wide Usage page (every project and the assistants).',
  'show-schedules': 'View > Schedules: opens the Schedules page (recurring team and Chat runs).',
  'check-for-updates': 'Help > Check for Updates… (the OrgAI menu on macOS): checks GitHub for a newer release and shows the result in Settings > App > About and updates.'
}
