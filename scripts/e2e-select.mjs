// Picks the e2e:free scripts a change needs. Since owner decision 2026-12-10 this is the LOCAL tool: CI runs no e2e for
// dev (the area's scripts are run locally before each push) and runs the full chain (--full --run) for pull requests into
// main, pushes to main, the nightly run and manual dispatch. `--ci` / ciPlan are no longer used by the check job; ci-jobs.mjs
// (the plan job) still reads the same E2E_* variables through ciPlan.
//
// Two modes (owner decision 2026-12-11). LOCAL is the default outside CI (no CI=true / GITHUB_ACTIONS and no E2E_* event
// variables; force it with --local): a shared, hot or unmapped file does NOT select the whole chain, it adds LOCAL_SMOKE
// (five scripts); every other file still adds its area's scripts; an empty or unreadable diff gives LOCAL_SMOKE with a
// warning; a package.json change that touches only "scripts" adds just the smoke set. CI mode (--ci, or CI / GITHUB_ACTIONS /
// E2E_* in the environment) is the strict behaviour: shared, unmapped or unreadable means the whole chain. --full means the
// whole chain in either mode.
//
//   node scripts/e2e-select.mjs --base <sha> --head <sha> [--print | --run] [--local | --ci]
//   node scripts/e2e-select.mjs --full [--print | --run]
//
// --print (the default) prints the decision, --run also runs the chosen scripts in chain order, keeps going after a failure
// (each script has a wall-clock limit), lists every failed script at the end and exits 1 if any failed, --ci takes the plan from the E2E_* environment variables (ciPlan; used by ci.yml so the step
// is one shell-neutral line), --full forces the whole chain. --range two|three picks `git diff base head` (pushes: base
// is the last green commit) or `base...head` (pull requests, the default). Exit 2 on a malformed or empty chain. No dependencies.
//
// The script list is read from the e2e:free entry in package.json (the single source of truth). The table below maps a
// changed path to the scripts that exercise it. Rules are tried in order and the first match wins, so put narrow rules
// before broad ones. FAIL OPEN in CI mode: a path no rule matches means the full chain, and so does an empty or unreadable diff (local mode: smoke set).
// When unsure whether a path is narrow, leave it out of the table.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { appendFileSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Added to every `selected` result that touched code: one renderer flow, the run flow and the CLI host. */
export const SMOKE = ['layout', 'runs', 'cli-readonly']

/**
 * Local mode only: what a shared, hot or unmapped file contributes instead of the whole chain (the full chain runs in CI
 * for the PR into main). One script per surface every feature passes through: layout (renderer shell, navigation),
 * runs (run start, live view, RunManager and mock adapter over IPC), proposals (decision cards, the shared contracts in
 * src/shared), permissions (permission gate and settings), cli-readonly (the CLI host and the store it reads).
 */
export const LOCAL_SMOKE = ['layout', 'runs', 'proposals', 'permissions', 'cli-readonly']

const R = 'src/renderer/src/'
const C = `${R}components/`
const S = `${R}styles/`
const L = `${R}lib/`

// Script groups used by several rules.
const KNOWLEDGE = ['knowledge', 'knowledge-graph', 'knowledge-run']
// e2e/outputs-pane.mjs is run by hand (`npm run e2e:outputs-pane`) until its timing-sensitive checks are hardened;
// three local runs each failed one different check out of about 1,240 (docs/design/outputs-viewer.md, open items).
const OUTPUTS = ['outputs', 'outputs-versions', 'outputs-notes', 'outputs-slides']
const USAGE = ['usage', 'usage-app']
const PROJECT_FORM = ['dashboard', 'layout', 'engagement', 'engagement2', 'clone-start', 'import', 'team-files', 'project-connection']
const RUN_VIEW = ['runs', 'run-start', 'run-hold', 'run-walkfixes', 'canvas-drawer', 'model-switch', 'org-change', 'menu', 'usage']

/**
 * Each rule: `match` (globs: `**` crosses folders, `*` does not), `scripts` (names from the e2e:free chain), `why`, and
 * optional `kind`: 'full' forces the whole chain; 'none' marks a file no e2e can be affected by (tests, docs): it adds no
 * scripts and, when every changed file is 'none', no smoke set either. A rule without `kind` is narrow code: its scripts
 * plus the smoke set. Verified by reading the e2e script headers and docs/agent-notes; see e2e/README.md.
 */
export const RULES = [
  // ---- files no e2e run depends on (unit tests, docs, repo chores) ----
  { match: ['**/*.test.ts', '**/*.test.tsx', '**/*.test.mjs'], kind: 'none', scripts: [], why: 'unit test file' },
  // Markdown the app bundles for Ask OrgAI about itself (src/main/reference/docs.ts); self-help.mjs searches it.
  { match: ['README.md', 'docs/how-it-works.md', 'docs/design/*.md'], scripts: ['self-help'], why: 'bundled in-app reference docs' },
  { match: ['**/*.md', 'docs/**', '.orgai/**', '.claude/**', 'LICENSE'], kind: 'none', scripts: [], why: 'docs or agent notes' },
  { match: ['.github/workflows/**'], kind: 'full', scripts: [], why: 'CI workflow change' },
  { match: ['.github/**'], kind: 'none', scripts: [], why: 'GitHub metadata (templates, dependabot)' },
  { match: ['scripts/smoke-*.mjs', 'scripts/probe-*.mjs', 'scripts/readme-media.mjs', 'scripts/measure-prompt-size.mjs', 'scripts/list-proxy-models.mjs'], kind: 'none', scripts: [], why: 'manual helper script no e2e runs' },
  { match: ['scripts/bench-org-chart.mjs', 'scripts/bench-org-heal.mjs', 'scripts/lib/org-bench/**'], kind: 'none', scripts: [], why: 'org chart benchmark (manual, token-spending when run live); its node:test files run in test:scripts' },
  { match: ['.gitignore'], kind: 'none', scripts: [], why: 'ignore list: no e2e reads it' },
  { match: ['scripts/audit-gate.mjs'], kind: 'none', scripts: [], why: 'CI dependency audit gate (the audit job); no e2e runs it' },
  { match: ['scripts/merge-latest-mac.mjs'], kind: 'none', scripts: [], why: 'release-only script (release.yml publish job); its node:test runs in test:scripts' },
  { match: ['e2e/setup.mjs', 'e2e/history.mjs', 'e2e/worktree.mjs', 'e2e/shots/**'], kind: 'none', scripts: [], why: 'token-spending e2e or screenshots, not part of the free chain' },
  // Run by hand (`npm run e2e:outputs-pane`, see the comment above OUTPUTS); deliberately not in e2e:free, so no CI script runs it.
  { match: ['e2e/outputs-pane.mjs'], kind: 'none', scripts: [], why: 'manual e2e (npm run e2e:outputs-pane), not part of the free chain' },
  { match: ['scripts/ci-jobs.mjs'], kind: 'none', scripts: [], why: 'CI job-decision script (the plan job); no e2e runs it, its node:test runs in test:scripts' },

  // Session-scoped specialists also run for engagement teams.
  { match: ['src/main/projectMap/**','src/main/runtime/projectMemory*','src/main/runtime/learningObservations*',
    'src/main/store/learningStore*','src/shared/projectMemory*','src/shared/learning.ts',
    `${C}history/HistoryLearning.tsx`, `${C}settings/LearningPanel.tsx`, `${L}projectMemoryView*`,
    'scripts/bench-project-map*.mjs','scripts/bench-project-memory.mjs','scripts/summarize-map-trials.mjs','scripts/lib/map-bench/**'],
    scripts:['project-memory','session-loops','engagement','maintenance'], why:'project evidence, feedback and learning controls' },
  { match: ['src/main/runtime/sessionLoop*', 'src/main/runtime/workAssessment*', 'src/main/store/runSessionLoop*',
    'src/shared/workOrder*','src/shared/adaptiveWork*', `${C}live/SessionSpecialists.tsx`, `${L}sessionSpecialists*`,
    'scripts/bench-adaptive-*.mjs','scripts/lib/adaptive-bench/**','scripts/bench-session-loops.mjs', 'scripts/lib/loop-bench/**'],
    scripts: ['session-loops', 'adaptive-work', 'engagement'], why: 'adaptive team assignments, ordering, review and reuse' },

  // ---- Schedules: narrow shared files, ahead of the broad src/shared rule (first match wins) ----
  { match: ['src/shared/schedule.ts', 'src/shared/view/schedules.ts', 'src/main/schedules/**', `${C}schedules/**`, `${R}views/SchedulesView.tsx`, `${C}proposals/SchedulesProposalBody.tsx`, `${S}schedules.css`, `${L}scheduleProposal.ts`, `${L}schedulesBoard.ts`, `${L}scheduleDraft.ts`, `${L}scheduleLibrary.ts`], scripts: ['schedules', 'proposals'], why: 'Schedules (page, proposal card, scheduler)' },

  // ---- To-dos: narrow shared files, ahead of the broad src/shared rule (first match wins) ----
  { match: ['src/shared/todos.ts', 'src/shared/view/todos.ts', 'src/main/todos/**', `${C}todos/**`, `${R}views/TodosView.tsx`, `${S}todos.css`, `${R}store/todosStore.ts`, `${L}todoStart.ts`], scripts: ['todos', 'todos-edge'], why: 'To-dos (list, start session, chat tool)' },

  // ---- shared or hot paths: every flow passes through them ----
  { match: ['scripts/e2e-select.mjs'], kind: 'full', scripts: [], why: 'the selector itself changed' },
  { match: ['e2e/lib.mjs', 'e2e/cliLib.mjs', 'e2e/privateDir.mjs'], kind: 'full', scripts: [], why: 'shared e2e helper' },
  { match: ['package.json', 'package-lock.json'], kind: 'full', scripts: [], why: 'dependencies or scripts changed' },
  { match: ['electron.vite.config.ts', 'vite.cli.config.ts', 'vitest.config.ts', 'tsconfig*.json', 'electron-builder*', '**/index.html'], kind: 'full', scripts: [], why: 'build or compiler config' },
  { match: ['src/shared/**', 'src/preload/**'], kind: 'full', scripts: [], why: 'shared contracts and preload cross IPC for every flow' },
  { match: ['src/main/runtime/runManager.ts', 'src/main/runtime/mock.ts', 'src/main/runtime/harnessTools.ts', 'src/main/runtime/types.ts', 'src/main/ipc.ts', 'src/main/index.ts', 'src/main/store/**', 'src/main/host/**'], kind: 'full', scripts: [], why: 'hot main-process file every flow passes through' },

  // ---- e2e helpers that belong to one script ----
  { match: ['e2e/ptyDriver.mjs', 'e2e/pty-helper.py'], scripts: ['cli-tui', 'cli-parallel'], why: 'pseudo-terminal driver of cli-tui and cli-parallel' },
  { match: ['e2e/dialog-stub.cjs'], scripts: ['separation'], why: 'dialog stub of separation' },
  { match: ['e2e/office.mjs', 'e2e/pocket-office.mjs'], scripts: ['canvas'], why: 'Pocket Office checks canvas.mjs imports' },
  { match: ['e2e/outputs-compare.part.mjs', 'e2e/outputs-edit.part.mjs'], scripts: ['outputs-versions'], why: 'part called by outputs-versions' },
  { match: ['e2e/outputs-revise.part.mjs'], scripts: ['outputs-notes'], why: 'part called by outputs-notes' },

  // ---- renderer, narrow feature areas (specific files first) ----
  // The shared context menu primitive: its own script plus every area script that opens one (docs/design/context-menus.md).
  { match: [`${C}ui/ContextMenu.tsx`, `${L}contextMenu.ts`], scripts: ['context-menus', 'dashboard', 'knowledge', 'runs', 'assistants', 'team', 'outputs', 'schedules'], why: 'shared context menu' },
  { match: [`${C}settings/CliCommandRow.tsx`], scripts: ['install-row'], why: 'Terminal install row' },
  { match: [`${C}settings/CanvasSection.tsx`], scripts: ['canvas'], why: 'canvas settings' },
  { match: [`${C}settings/FolderTrustSection.tsx`, `${C}settings/useFolderTrustReview.ts`], scripts: ['folder-trust'], why: 'folder trust settings' },
  { match: [`${C}settings/PermissionsSection.tsx`, `${C}settings/AllowedDirectoriesSection.tsx`], scripts: ['permissions'], why: 'permission settings' },
  { match: [`${C}settings/ModelPricesSection.tsx`], scripts: ['usage'], why: 'model prices' },
  { match: [`${C}settings/ContextNotesSection.tsx`, `${C}settings/EngagementPlanSection.tsx`, `${C}settings/ReferenceDirectoriesSection.tsx`], scripts: ['engagement', 'engagement2'], why: 'engagement settings' },
  { match: [`${C}settings/MaintenanceSection.tsx`], scripts: ['maintenance'], why: 'maintenance panel' },
  { match: [`${C}settings/**`, `${C}settingsFrame/**`, `${R}views/SettingsView.tsx`, `${R}views/AppSettingsView.tsx`, `${S}settings.css`, `${S}model-prices.css`, `${L}settingsMenu.ts`, `${L}settingsSearch.ts`], scripts: ['connections', 'permissions', 'folder-trust', 'engagement', 'engagement2', 'canvas', 'install-row', 'usage', 'maintenance', 'self-help', 'updates'], why: 'settings pages (About holds Updates)' },

  { match: [`${C}team/TeamFiles*`, `${C}team/useTeamFilesActions.ts`, `${L}teamFiles.ts`, `${L}teamFound.ts`, `${S}teamFound.css`, `${C}dashboard/TeamFoundPanel.tsx`], scripts: ['team-files'], why: 'team files UI' },
  { match: [`${C}team/OrgChangePointer.tsx`, `${C}team/useOrgChange.ts`, `${L}orgChange.ts`], scripts: ['org-change'], why: 'org change sessions' },
  { match: [`${C}team/**`, `${R}views/TeamView.tsx`, `${C}RoleInspector.tsx`, `${C}RoleModelPicker.tsx`, `${S}team.css`, `${S}teamShared.css`, `${L}roleCapabilities.ts`, `${L}roleModels.ts`, `${L}roleOps.ts`, `${L}roleStaffing.ts`, `${L}teamView.ts`, `${L}orgDiff.ts`], scripts: ['team', 'org-change', 'multi-provider', 'live-changes'], why: 'Team tab (its capability chooser, role capabilities and org chart footer carry the live change line)' },
  { match: [`${C}templates/**`, `${L}templates.ts`], scripts: ['engagement2'], why: 'team templates' },
  { match: [`${C}import/**`, `${S}import.css`, `${L}agentImport.ts`], scripts: ['import'], why: 'agent import' },

  { match: [`${C}dashboard/SecretNotices.tsx`], scripts: ['secrets-notices'], why: 'secure storage notices' },
  { match: [`${C}dashboard/RepoStartPanel.tsx`, `${L}repoStart.ts`, `${L}repoCloneSession.ts`], scripts: ['clone-start'], why: 'From GitHub start' },
  { match: [`${C}dashboard/NewProjectForm.tsx`, `${C}dashboard/NewProjectDialog.tsx`, `${S}new-project.css`], scripts: PROJECT_FORM, why: 'New project form is driven by many scripts' },
  { match: [`${C}Sidebar.tsx`, `${L}sidebarOrder*.ts`, `${L}sidebarDrag*.ts`, `${L}clientGroups*.ts`], scripts: ['sidebar-order', 'engagement', 'context-menus', 'runs', 'assistants'], why: 'sidebar (F6): project groups, drag and keyboard reorder, client groups, session rows, project and run menus' },
  { match: [`${R}views/InboxView.tsx`, `${C}inbox/**`, `${L}inbox*`, `${S}inbox.css`], scripts: ['dashboard', 'runs', 'proposals'], why: 'Inbox (ui-overhaul; its checks sit at the end of dashboard.mjs)' },
  { match: [`${R}views/ProjectHomeView.tsx`, `${C}home/**`, `${L}projectHome*`, `${S}home.css`], scripts: ['per-project', 'engagement', 'engagement2', 'maintenance', 'dashboard', 'voice-orchestrator'], why: 'project and engagement Home tab (app redesign P1; maintenance runs the engagement first-use checks in limits-checks.mjs; home.css also styles Home)' },
  { match: [`${C}dashboard/AttentionColumn.tsx`, `${C}dashboard/AttentionSection.tsx`, `${C}dashboard/NeedsInline.tsx`, `${C}dashboard/DashboardContext.tsx`, `${C}dashboard/RightNowBand.tsx`, `${C}dashboard/TodosSection.tsx`, `${C}dashboard/dashCaps.ts`, `${C}dashboard/ProjectBadge.tsx`], scripts: ['dashboard', 'per-project', 'engagement', 'engagement2'], why: 'Home parts the project homes reuse (Needs you, the card frame, Working now rows, to-do Done)' },
  { match: [`${C}layout/CommandPalette.tsx`, `${C}layout/AppBanners.tsx`, `${L}commandPalette*`, `${S}palette.css`], scripts: ['layout', 'updates'], why: 'command palette and app-wide banners (ui-overhaul)' },
  { match: [`${L}navHistory.ts`, `${L}useNavHistory.ts`], scripts: ['nav-history'], why: 'Back / forward history (F6 shell top bar)' },
  { match: [`${S}onboarding.css`, `${C}dashboard/FirstLaunch.tsx`], scripts: ['dashboard', 'assistants', 'folder-trust', ...PROJECT_FORM], why: 'first launch, New project kinds and the folder review (ui-overhaul)' },
  { match: [`${C}dashboard/ProjectTile.tsx`], scripts: ['dashboard', 'engagement', 'context-menus'], why: 'project tile (client display, More menu)' },
  { match: [`${C}dashboard/**`, `${R}views/DashboardView.tsx`, `${S}dashboard*.css`, `${L}dashboard*.ts`, `${L}setupGaps.ts`], scripts: ['dashboard'], why: 'Dashboard' },
  { match: [`${L}activityMap*`, `${L}activityStrip*`, `${L}countUp*`, `${L}useCountUp.ts`, `${L}needsInline*`, `${L}pageArrival*`, `${L}usePageArrival.ts`, `${L}resumeRows*`, `${L}sinceSummary*`, `${L}todayModel*`, `${L}upNext*`, `${L}waitingOrder*`, `${L}weekRecap*`], scripts: ['dashboard'], why: 'Dashboard models (week, map, pulse, Pick up, Up next, Needs you)' },
  { match: [`${C}limits/**`], scripts: ['dashboard', 'usage', 'usage-app'], why: 'plan gauges (Dashboard Briefing, Usage pacing)' },
  { match: [`${C}charts/**`], scripts: ['dashboard', 'usage', 'usage-app'], why: 'chart kit (app redesign F3): built for Home, Usage and Trends (P1, P2), which move onto it' },

  { match: [`${C}knowledge/KnowledgeList.tsx`, `${C}knowledge/KnowledgeRow.tsx`], scripts: [...KNOWLEDGE, 'context-menus'], why: 'Knowledge list and its row menu' },
  { match: [`${C}knowledge/**`,`${R}views/KnowledgeView.tsx`, `${L}knowledge*.ts`, `${L}runKnowledge.ts`, `${S}knowledge*.css`], scripts: KNOWLEDGE, why: 'Knowledge tab and graph' },
  { match: [`${C}outputs/**`, `${R}views/OutputsView.tsx`, `${L}output*.ts`, `${L}csvGrid.ts`, `${L}slideStage.ts`, `${L}diagram*.ts`, `${S}outputs*.css`, `${S}output-*.css`], scripts: OUTPUTS, why: 'Outputs' },
  // History > Trends (app redesign P2): its Export menu and scope sentence are also driven by engagement2. Narrow, before the Usage rule.
  { match: [`${C}UsageTrends.tsx`, `${L}trends.ts`, `${S}history-trends.css`], scripts: [...USAGE, 'engagement2'], why: 'History > Trends' },
  { match: [`${C}usage/**`, `${C}Usage*.tsx`, `${R}views/UsageView.tsx`, `${L}usage*.ts`, `${L}modelPrices.ts`, `${S}usage*.css`], scripts: USAGE, why: 'Usage pages' },
  { match: [`${C}connectors/**`, `${S}connectors.css`, `${L}connector*.ts`, `${L}roleServices.ts`], scripts: ['connectors', 'connectors-device', 'presets', 'team'], why: 'Connectors' },
  { match: [`${C}connections/**`, `${S}connections.css`, `${L}proxy*.ts`, `${L}remap.ts`, `${L}tierMapping.ts`, `${C}Remap*.tsx`], scripts: ['connections', 'project-connection', 'multi-provider'], why: 'Connections' },
  // Device sign-in step: shared by the connector dialog and the MCP authorize control (first match wins over mcp/**).
  { match: [`${C}mcp/DeviceSignIn.tsx`, `${C}mcp/McpAuth.tsx`, `${C}mcp/McpLibrarySection.tsx`, `${C}mcp/McpSection.tsx`, `${C}mcp/TestResultPanel.tsx`, `${C}ui/ExtLink.tsx`], scripts: ['connectors-device', 'connectors', 'per-project', 'presets', 'connections', 'proposals', 'live-changes'], why: 'MCP sign-in controls, the device sign-in step and the rows that mount them' },
  { match: [`${C}mcp/**`, `${C}McpInstallCard.tsx`, `${S}mcp*.css`, `${L}mcp*.ts`], scripts: ['per-project', 'presets', 'connections', 'proposals', 'live-changes'], why: 'MCP settings and install card' },
  { match: [`${C}skills/**`, `${S}skill-library.css`, `${L}skills.ts`, `${L}skillProposal.ts`], scripts: ['skills', 'live-changes'], why: 'Skills' },
  { match: [`${C}LiveChangeNote.tsx`, `${R}store/liveChangeStore.ts`, `${L}liveRunChange.ts`], scripts: ['live-changes', 'skills', 'connectors'], why: 'live run change status line' },
  // Run view pieces (UI overhaul, docs/design/ui-overhaul/impl-run.md): before the broad canvas, proposals and lib rules (first match wins).
  { match: [`${C}canvas/RunHoldCard.tsx`, `${C}canvas/AgentFocus.tsx`, `${C}canvas/CanvasThemeMenu.tsx`, `${C}canvas/AgentFilter.tsx`, `${C}canvas/AgentList.tsx`, `${C}canvas/PlanStrip.tsx`, `${L}agentFocus*`, `${L}canvasAgents*`, `${S}run-hold.css`, `${S}agent-focus.css`, `${S}canvas-chrome.css`], scripts: [...RUN_VIEW, 'canvas'], why: 'run view: hold card, one-agent view, theme menu, agent filter and list, plan strip, header chips' },
  { match: [`${C}proposals/ProposalNextNote.tsx`], scripts: ['proposals', 'runs', 'self-help'], why: 'proposal next-step note above the run body' },
  { match: [`${L}permissionWords.ts`], scripts: ['layout', 'dashboard', 'permissions', 'run-start', 'runs'], why: 'permission mode names used by cards, chips, Settings, New run and first launch' },
  { match: [`${C}history/**`, `${S}history.css`], scripts: ['runs', 'schedules'], why: 'History tab rows and detail (app redesign P7)' },
  { match: [`${C}NewRunPage.tsx`, `${C}newRun/**`, `${S}new-run-page.css`], scripts: ['run-start', 'dashboard', 'per-project', 'runs', 'schedules', 'voice-orchestrator'], why: 'New run page (app redesign P11): banner, line under the box, Save as a schedule' },
  // Narrow before the broad canvas rule below (first match wins): the run view's canvas drawer and toolbar
  // (docs/design/ui-overhaul/impl-run-header.md) have canvas* names but belong to the run view; they also touch the canvas.
  { match: [`${L}canvasToolbar.ts`, `${L}canvasFit.ts`], scripts: [...RUN_VIEW, 'canvas'], why: 'live run view (canvas drawer, run details)' },
  // Narrow before the broad canvas rule below (first match wins): the Factory Floor 3D scene (docs/design/factory-floor.md 10.5).
  { match: [`${C}canvas/factory/**`, `${L}factory/**`, `${S}factory*.css`, `${R}assets/factory/**`, 'e2e/factory-floor.mjs'], scripts: ['factory-floor', 'canvas'], why: 'Factory Floor 3D scene' },
  { match: [`${C}canvas/**`, `${S}canvas*.css`, `${S}flow.css`, `${S}office.css`, `${L}canvas*.ts`, `${L}office/**`], scripts: ['canvas'], why: 'canvas themes and Pocket Office' },
  { match: [`${C}AgentNode.tsx`, `${C}DoneGroupNode.tsx`, `${C}RoleNode.tsx`], scripts: ['canvas', 'runs', 'team'], why: 'canvas nodes' },
  // F7 message box (docs/design/app-design-system/impl/F7.md): the box in three forms, its selectors and the model picker.
  // Native loopback needs locally staged speech packs. CI exercises the same
  // foreground interaction with synthetic microphones in the desktop walks.
  { match: ['src/main/voice/**', 'src/main/voiceIpc.ts', 'src/main/voicePermissions.ts', 'src/main/runtime/voiceDelivery.ts',
    'e2e/voice-loopback.mjs', `${C}voice/**`, `${S}voice.css`, `${S}voice-canvas.css`, `${S}voice-network.css`],
    scripts: ['voice', 'voice-canvas', 'voice-orchestrator', 'voice-startup'], why: 'local dictation, reply playback and hands-free run interaction' },
  { match: [`${C}Composer.tsx`, `${C}composerForm.ts`, `${S}message-box.css`], scripts: ['run-start', 'model-switch', 'assistants', 'runs', 'per-project', 'voice'], why: 'message box (F7); per-project drives the Home dock handoff hold' },
  { match: [`${C}LiveModelSwitch.tsx`, `${S}model-picker.css`, `${S}run-selectors.css`, `${L}liveModelSwitch.ts`, `${L}liveEffort.ts`, `${C}runSettings/**`, `${L}runSettings.ts`, `${L}runGoal.ts`], scripts: ['run-start', 'model-switch'], why: 'run settings selectors and live model switch' },
  { match: [`${C}assistants/**`, `${R}views/ChatView.tsx`, `${S}assistants.css`, `${L}assistantNav.ts`, `${L}assistants.ts`, `${L}assistantHome*.ts`, `${L}selfHelpRows.ts`], scripts: ['assistants', 'self-help', 'model-switch', 'todos'], why: 'Chat and the helpers as one screen (P4: views/ChatView.tsx), self-help; model-switch opens Chat and helper runs, todos drives the Chat To-dos button' },
  { match: [`${C}PermissionCard.tsx`, `${C}PermissionRulesPanel.tsx`, `${C}RuleRequestCard.tsx`, `${S}permissions.css`, `${L}chatPermissions.ts`, `${L}rulesChange.ts`, `${L}ignoredRules.ts`], scripts: ['permissions', 'folder-trust'], why: 'permission cards and rules' },
  { match: [`${C}FolderTrustNotice.tsx`, `${L}folderTrust.ts`], scripts: ['folder-trust'], why: 'folder trust notice' },
  { match: [`${C}ProposalCard.tsx`, `${C}proposals/**`, `${S}proposals.css`,`${L}proposalSummary.ts`, `${L}appSettingsCard.ts`], scripts: ['proposals', 'self-help'], why: 'proposal cards' },
  { match: [`${C}DecisionCard.tsx`, `${C}DecisionTray.tsx`, `${C}QuestionCard.tsx`, `${C}MergeReviewCard.tsx`, `${L}decisionTitle.ts`], scripts: ['proposals', 'permissions', 'runs'], why: 'decision cards' },
  { match: [`${L}transcriptMedia.ts`], scripts: ['transcript-media', 'runs'], why: 'transcript media' },
  { match: [`${C}TranscriptPanel.tsx`, `${S}transcript.css`, `${L}transcript*.ts`], scripts: ['runs', 'transcript-media', 'knowledge-run', 'outputs', 'voice'], why: 'transcript rendering and reply playback' },
  { match: [`${C}RunTabs.tsx`], scripts: [...RUN_VIEW, 'context-menus'], why: 'run tabs and their tab menu' },
  { match: [`${R}views/LiveRunView.tsx`,`${C}RunHistory.tsx`, `${C}RunMeta.tsx`, `${C}RunActions.tsx`, `${C}RunLabel.tsx`, `${C}FinishedList.tsx`, `${S}run.css`, `${S}run-tabs.css`, `${L}run*.ts`, `${L}chainView.ts`], scripts: RUN_VIEW, why: 'live run view (canvas drawer, run details)' },
  { match: [`${C}AppMenuLayer.tsx`, `${C}KeyboardShortcutsDialog.tsx`, `${S}menu.css`, `${L}menu*.ts`, `${L}useAppMenu.ts`, 'src/main/appMenu.ts'], scripts: ['menu', 'self-help', 'updates'], why: 'application menu (Help > Check for Updates… routes through menuActions)' },
  { match: [`${C}updates/**`, `${L}updates.ts`, `${R}store/updatesStore.ts`, `${S}updates.css`], scripts: ['updates'], why: 'desktop updater UI (About > Updates, sidebar notice)' },
  // The primitives kit (docs/design/app-design-system, F2): every page draws with it; the full chain runs in CI for main.
  { match: [`${S}shell.css`, `${C}layout/BrandLockup.tsx`], scripts: ['layout', 'menu', 'dashboard', 'context-menus'], why: 'app shell: frame, brand lockup, sidebar and top bar styles (F6)' },
  { match: [`${S}kit/**`, `${S}global.css`], scripts: ['layout', 'runs', 'context-menus', 'dashboard', 'proposals', 'permissions', 'motion'], why: 'primitives kit stylesheets (every page)' },
  { match: [`${S}motion.css`, `${L}layoutMotion.ts`], scripts: ['motion', 'layout', 'canvas', 'dashboard'], why: 'motion tokens' },

  // ---- main process, narrow areas ----
  { match: ['src/main/updater*.ts'], scripts: ['menu', 'updates'], why: 'desktop updater (updates.mjs drives it through ORGAI_UPDATE_MOCK; Help > Check for Updates…)' },
  { match: ['src/main/runtime/codexBinary.ts'], scripts: ['connections', 'project-connection', 'multi-provider', 'cli-connections'], why: 'Codex binary discovery (connection status)' },
  { match: ['src/main/runtime/codex*.ts', 'src/main/runtime/fixtures/**'], scripts: [], why: 'Codex adapter: no e2e uses a real adapter; unit tests plus the smoke set (the app still launches)' },
  { match: ['src/main/runtime/folderConfigTrust.ts'], scripts: ['folder-trust'], why: 'folder config trust' },
  { match: ['src/main/runtime/modelHandoff.ts'], scripts: ['model-switch', 'runs'], why: 'model handoff' },
  { match: ['src/main/runtime/worktrees.ts', 'src/main/runtime/repoLock.ts', 'src/main/maintenance*.ts'], scripts: ['maintenance', 'cli-org'], why: 'worktrees and maintenance' },
  { match: ['src/main/connections/**'], scripts: ['connections', 'project-connection', 'multi-provider', 'run-start', 'cli-connections'], why: 'connection service and catalog' },
  { match: ['src/main/mcp/**'], scripts: ['connectors', 'connectors-device', 'presets', 'per-project', 'connections', 'proposals', 'cli-mcp'], why: 'MCP registry, connectors, OAuth' },
  { match: ['src/main/capabilities/**'], scripts: ['team', 'skills', 'connectors'], why: 'capability service (Team catalog)' },
  { match: ['src/main/skills/**'], scripts: ['skills', 'assistants', 'cli-skills-kit'], why: 'skills service' },
  { match: ['src/main/kit/**'], scripts: ['cli-skills-kit'], why: 'practice kit' },
  { match: ['src/main/outputs/**', 'src/main/outputsIpc.ts'], scripts: OUTPUTS, why: 'run outputs' },
  { match: ['src/main/quick/**'], scripts: ['assistants', 'self-help'], why: 'Chat and quick runs' },
  { match: ['src/main/reference/**'], scripts: ['self-help'], why: 'self-knowledge' },
  { match: ['src/main/repoClone.ts'], scripts: ['clone-start'], why: 'repository clone' },
  { match: ['src/main/usageMonitor.ts'], scripts: USAGE, why: 'usage monitor' },
  { match: ['src/main/teamFiles/**'], scripts: ['team-files', 'cli-org'], why: 'team files' },
  { match: ['src/main/setup/import/**'], scripts: ['import'], why: 'agent import' },
  { match: ['src/main/setup/**'], scripts: ['import', 'org-change', 'team', 'engagement2', 'dashboard'], why: 'setup, org merge, templates' },

  // ---- CLI, by command ----
  { match: ['src/cli/tui/**', 'src/cli/commands/tui.ts', 'src/cli/commands/interactive.ts'], scripts: ['cli-tui', 'cli-parallel'], why: 'terminal UI (cli-parallel opens two at once)' },
  // Sessions (docs/design/cli-sessions.md): how an orgai starts its host, joins other sessions and reads beside them.
  { match: ['src/cli/inprocHost.ts', 'src/cli/context.ts', 'src/cli/compileCache.ts', 'src/cli/ownedMessage.ts', 'src/cli/runRef.ts', 'src/cli/client/**', 'e2e/cli-parallel.mjs'], scripts: ['cli-parallel', 'cli-readonly', 'cli-exec', 'cli-tui'], why: 'the in-process host, sessions and the hostless reader' },
  { match: ['src/cli/commands/projects.ts', 'src/cli/commands/init.ts', 'src/cli/entries/projects.ts', 'src/cli/entries/init.ts'], scripts: ['cli-projects'], why: 'orgai projects / init' },
  { match: ['src/cli/commands/{org,team,permissions,worktrees}.ts', 'src/cli/entries/{org,team,permissions,worktrees}.ts'], scripts: ['cli-org', 'cli-org-evolve'], why: 'orgai org / team / permissions / worktrees (org retro --unattended and org evolve route through org.ts)' },
  { match: ['src/cli/commands/orgEvolve.ts', 'src/main/evolve/**', 'e2e/cli-org-evolve.mjs'], scripts: ['cli-org-evolve'], why: 'orgai org evolve, loop and retro --unattended; the team-evolution engine' },
  { match: ['src/cli/commands/{connections,models,usage,notes}.ts', 'src/cli/entries/{connections,models,usage,notes}.ts'], scripts: ['cli-connections'], why: 'orgai connections / models / usage / notes' },
  { match: ['src/cli/commands/mcp.ts', 'src/cli/commands/mcp/**', 'src/cli/commands/secrets.ts', 'src/cli/entries/{mcp,secrets}.ts'], scripts: ['cli-mcp'], why: 'orgai mcp / secrets' },
  { match: ['src/cli/commands/{skills,kit,knowledge}.ts', 'src/cli/entries/{skills,kit,knowledge}.ts'], scripts: ['cli-skills-kit'], why: 'orgai skills / kit / knowledge' },
  { match: ['src/cli/commands/exec.ts'], scripts: ['cli-exec', 'cli-org-evolve'], why: 'orgai exec (org evolve loop and exec --evolve reuse its run machinery)' },
  { match: ['src/cli/commands/{runs,status,doctor,completions}.ts', 'src/cli/doctor/**'], scripts: ['cli-readonly', 'cli-exec'], why: 'read-only CLI commands' },
]

// ---------------------------------------------------------------- glob matching

/** Glob to RegExp: `**` any characters, `*` any but `/`, `{a,b}` alternatives, everything else literal. */
export function globToRegExp(glob) {
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++
        if (glob[i + 1] === '/') {
          i++
          out += '(?:.*/)?'
        } else out += '.*'
      } else out += '[^/]*'
    } else if (c === '{') {
      const end = glob.indexOf('}', i)
      out += `(?:${glob.slice(i + 1, end).split(',').map(escape).join('|')})`
      i = end
    } else out += escape(c)
  }
  return new RegExp(`^${out}$`)
}
function escape(s) {
  return s.replace(/[.+^$()|[\]\\?]/g, '\\$&')
}

const COMPILED = RULES.map((r) => ({ rule: r, res: r.match.map(globToRegExp) }))

/** The first rule matching a repo-relative path (any slash style), or null. */
export function ruleFor(path) {
  const p = path.replace(/\\/g, '/').replace(/^\.\//, '')
  for (const { rule, res } of COMPILED) if (res.some((re) => re.test(p))) return rule
  // A script of the chain selects itself (checked against the chain in selectE2e).
  const own = /^e2e\/([\w.-]+)\.mjs$/.exec(p)
  return own ? { ownScript: own[1] } : null
}

// ---------------------------------------------------------------- the chain

/** Script names (no folder, no extension) of the `e2e:free` entry, in chain order. */
export function parseChain(pkg) {
  const chain = pkg?.scripts?.['e2e:free']
  if (typeof chain !== 'string') return []
  // Strict: every `&&` segment must be exactly `node e2e/<name>.mjs`. Anything else (an env prefix, a flag, `||`, a
  // different command) would make the parsed list differ from what `npm run e2e:free` runs, so refuse to guess.
  return chain.split('&&').map((seg) => {
    const m = /^node e2e\/([\w.-]+)\.mjs$/.exec(seg.trim())
    if (!m) throw new Error(`e2e:free has a segment that is not "node e2e/<name>.mjs": ${printable(seg.trim())}`)
    return m[1]
  })
}

export function loadChain(root = ROOT) {
  return parseChain(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')))
}

// ---------------------------------------------------------------- the decision

/** A string safe to print: control characters (newline, ESC, ...) are escaped, so a file name cannot forge log lines or `::` workflow commands. */
export function printable(s) {
  return JSON.stringify(String(s))
    .slice(1, -1)
    .replace(/[\u007f-\u009f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

/**
 * @param {{ changedFiles: string[] | null | undefined, allScripts: string[] }} input
 * @returns {{ mode: 'full' | 'selected', scripts: string[], reasons: string[] }}
 */
export function selectE2e({ changedFiles, allScripts, mode = 'ci', packageScriptsOnly = false }) {
  const local = mode === 'local'
  const full = (reason) => ({ mode: 'full', scripts: [...allScripts], reasons: [reason] })
  const LOCAL_NOTE = 'local mode: smoke set instead of the full chain; the full chain runs in CI on the PR into main'
  const wanted = new Set()
  const reasons = []
  let code = false
  /** Local mode: a shared, hot or unmapped file adds the smoke set instead of the whole chain. */
  const shared = (shown, why, extra) => {
    for (const s of LOCAL_SMOKE) wanted.add(s)
    code = true
    reasons.push(`${shown}: ${why}; ${LOCAL_NOTE}`)
    if (extra) reasons.push(extra)
  }
  if (!Array.isArray(changedFiles) || changedFiles.length === 0) {
    if (!local) return full('no changed files known (empty or unreadable diff): running everything')
    if (allScripts.length === 0) return full('no e2e:free chain found: running everything')
    reasons.push('WARNING: the diff could not be read or is empty; local mode runs the smoke set only')
    reasons.push(`smoke set: ${LOCAL_SMOKE.join(', ')}`)
    return { mode: 'selected', scripts: allScripts.filter((s) => LOCAL_SMOKE.includes(s)), reasons }
  }
  if (allScripts.length === 0) return full('no e2e:free chain found: running everything')

  for (const raw of changedFiles) {
    const file = String(raw).replace(/\\/g, '/')
    const shown = printable(file)
    const rule = ruleFor(file)
    if (!rule) {
      if (!local) return full(`${shown}: no rule maps it to an area, so everything runs`)
      shared(shown, 'unmapped path', `no rule maps ${shown}: add one to RULES`)
      continue
    }
    if (rule.ownScript) {
      if (!allScripts.includes(rule.ownScript)) {
        if (!local) return full(`${shown}: not a script of the e2e:free chain (unknown e2e helper), so everything runs`)
        shared(shown, 'not a script of the e2e:free chain (unknown e2e helper)', `no rule maps ${shown}: add one to RULES`)
        continue
      }
      wanted.add(rule.ownScript)
      code = true
      reasons.push(`${shown}: the script itself`)
      continue
    }
    if (rule.kind === 'full') {
      if (!local) return full(`${shown}: ${rule.why}, so everything runs`)
      if (packageScriptsOnly && file === 'package.json') shared(shown, 'only the "scripts" block changed')
      else shared(shown, rule.why)
      continue
    }
    if (rule.kind === 'none') {
      reasons.push(`${shown}: ${rule.why}, no e2e`)
      continue
    }
    code = true
    for (const s of rule.scripts) wanted.add(s)
    reasons.push(`${shown}: ${rule.why} -> ${rule.scripts.length ? rule.scripts.join(', ') : 'smoke set only'}`)
  }
  if (code) {
    for (const s of SMOKE) wanted.add(s)
    reasons.push(`smoke set: ${SMOKE.join(', ')}${local ? `; local shared-file smoke set: ${LOCAL_SMOKE.join(', ')}` : ''}`)
  } else reasons.push('only tests or docs changed: no e2e script needed')
  // Chain order, and only names the chain really has (a stale table entry cannot select a missing script).
  const scripts = allScripts.filter((s) => wanted.has(s))
  return { mode: 'selected', scripts, reasons }
}

// ---------------------------------------------------------------- git and CLI

const SHA = /^[0-9a-f]{7,64}$/i

/** Changed files between two commits, or null when anything is off (the caller then runs everything). */
export function changedFilesBetween(base, head, cwd = ROOT, range = 'three') {
  if (!SHA.test(base ?? '') || !SHA.test(head ?? '')) return null
  if (/^0+$/.test(base) || /^0+$/.test(head)) return null
  try {
    // 'two' (pushes): everything that differs between the last green commit and this one, so earlier cancelled or red
    // pushes keep their area. The base must be an ancestor of head; otherwise (rewritten history) null means full.
    // 'three' (pull requests): changes since the merge base.
    if (range === 'two') execFileSync('git', ['merge-base', '--is-ancestor', base, head], { cwd, stdio: 'ignore' })
    const spec = range === 'two' ? [base, head] : [`${base}...${head}`]
    const out = execFileSync('git', ['diff', '--name-only', '-z', '--no-renames', ...spec, '--'], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return out.split('\0').filter(Boolean)
  } catch {
    return null
  }
}

/** True when two package.json texts differ only inside "scripts" (pure; unparseable text is false). */
export function onlyScriptsDiffer(oldText, newText) {
  try {
    const strip = (t) => {
      const o = JSON.parse(t)
      delete o.scripts
      return JSON.stringify(o)
    }
    return strip(oldText) === strip(newText)
  } catch {
    return false
  }
}

/** Whether package.json changed only in its "scripts" block between two commits; false when anything is off. */
export function packageScriptsOnlyBetween(base, head, cwd = ROOT, range = 'three') {
  if (!SHA.test(base ?? '') || !SHA.test(head ?? '')) return false
  try {
    const git = (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
    const from = range === 'two' ? base : git('merge-base', base, head).trim()
    return onlyScriptsDiffer(git('show', `${from}:package.json`), git('show', `${head}:package.json`))
  } catch {
    return false
  }
}

/** 'ci' or 'local': an explicit flag wins; otherwise CI=true, GITHUB_ACTIONS or an E2E_* event variable means ci. Pure. */
export function resolveMode(flag, env = {}) {
  if (flag === 'ci' || flag === 'local') return flag
  const ciEnv = env.CI === 'true' || !!env.GITHUB_ACTIONS || ['E2E_FULL', 'E2E_EVENT', 'E2E_BASE', 'E2E_LAST_GREEN', 'E2E_HEAD'].some((k) => env[k])
  return ciEnv ? 'ci' : 'local'
}

/**
 * What the CI step does, from its environment (E2E_FULL, E2E_EVENT, E2E_BASE, E2E_LAST_GREEN, E2E_HEAD). Pure.
 * Full when E2E_FULL is "true"; a push diffs two-dot from the last green commit; anything else diffs three-dot from the
 * pull request base. Missing or invalid shas are left to changedFilesBetween, which turns them into the full chain.
 */
export function ciPlan(env) {
  if (env.E2E_FULL === 'true') return { full: true }
  if (env.E2E_EVENT === 'push') return { full: false, range: 'two', base: env.E2E_LAST_GREEN, head: env.E2E_HEAD }
  return { full: false, range: 'three', base: env.E2E_BASE, head: env.E2E_HEAD }
}

export function parseArgs(argv, env = {}) {
  const o = { base: undefined, head: undefined, range: 'three', full: false, run: false, print: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--ci') Object.assign(o, ciPlan(env), { mode: 'ci' })
    else if (a === '--local') o.mode = 'local'
    else if (a === '--base') o.base = argv[++i]
    else if (a === '--head') o.head = argv[++i]
    else if (a === '--range') {
      o.range = argv[++i]
      if (o.range !== 'two' && o.range !== 'three') throw new Error('--range takes "two" or "three"')
    }
    else if (a === '--full') o.full = true
    else if (a === '--run') o.run = true
    else if (a === '--print') o.print = true
    else throw new Error(`unknown argument: ${printable(a)}`)
  }
  return o
}

function report(decision, allScripts) {
  const lines = [
    `e2e selection: ${decision.mode}, ${decision.scripts.length} of ${allScripts.length} scripts`,
    ...decision.reasons.map((r) => `  - ${r}`),
    `scripts: ${decision.scripts.join(' ') || '(none)'}`,
  ]
  const text = lines.join('\n')
  console.log(text)
  const summary = process.env.GITHUB_STEP_SUMMARY
  if (summary) {
    try {
      appendFileSync(summary, `### ${lines[0]}\n\n${lines.slice(1, -1).join('\n')}\n\n`)
    } catch {
      // the log above is enough
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2), process.env)
  const allScripts = loadChain()
  if (allScripts.length === 0) throw new Error('the e2e:free chain in package.json is missing or empty')
  let decision
  if (args.full) decision = { mode: 'full', scripts: [...allScripts], reasons: ['--full: the whole chain'] }
  else {
    const mode = resolveMode(args.mode, process.env)
    const changedFiles = changedFilesBetween(args.base, args.head, ROOT, args.range)
    const packageScriptsOnly = mode === 'local' && !!changedFiles?.includes('package.json') && packageScriptsOnlyBetween(args.base, args.head, ROOT, args.range)
    decision = selectE2e({ changedFiles, allScripts, mode, packageScriptsOnly })
  }
  report(decision, allScripts)
  if (!args.run) return 0
  const failed = await runScripts(decision.scripts, runScript)
  return failed.length ? 1 : 0
}

/** One script's wall-clock budget. The slowest macOS script took about 4.5 minutes; the whole job has 50. E2E_SCRIPT_TIMEOUT_MS overrides. */
export const SCRIPT_TIMEOUT_MS = 10 * 60 * 1000
/**
 * Scripts that need more than the default. factory-floor runs a SwiftShader WebGL2 scene with a 40-agent stress and a
 * 121-agent case on windows-latest (the 2026-11-23 push run 45208950226 spent 600 s there and was killed in its leak phase,
 * after every check had passed); macOS skips the WebGL2 phases. The rest keep the default.
 * 35 minutes since run 45364861814 (2026-11-24, windows-latest): it needed 15.6 minutes to reach the end of the stress
 * run's ambient window, of which about 2.5 were a wait that could not succeed (fixed), and the phases behind that window
 * (near zoom, the 121-agent team, the leak and sample checks) took 0.75 times as long again as everything before it on a
 * desktop (7.0 minutes in all), 0.95 on two cores at 3x throttle (9.5 to 10 minutes) and 1.1 on two cores at 6x (11
 * minutes; the 121-agent run view alone took 113 s to show). Applied to the runner's 13 minutes that is 23 to 28 minutes.
 * The e2e job has 110 minutes; the chain without this script took 63.
 */
export const SCRIPT_TIMEOUTS_MS = { 'factory-floor': 35 * 60 * 1000 }
/** The wall-clock budget of one script: E2E_SCRIPT_TIMEOUT_MS wins, then the per-script entry, then the default. */
export function scriptTimeoutMs(name, env = process.env) {
  return Number(env.E2E_SCRIPT_TIMEOUT_MS) || SCRIPT_TIMEOUTS_MS[name] || SCRIPT_TIMEOUT_MS
}
/** After SIGTERM a timed-out script gets this long to close its Electron app (playwright closes it on SIGTERM) before the kill. */
const TERM_GRACE_MS = 10_000

/**
 * Runs every named script in order, whatever an earlier one did (a failure must not hide the evidence of the scripts behind
 * it), then prints a summary that lists each failed script. `runOne(name)` resolves { code, timedOut? } and never rejects.
 * Returns the failed entries: { name, code, timedOut }.
 */
export async function runScripts(names, runOne, out = { log: console.log, error: console.error }) {
  const failed = []
  const started = Date.now()
  for (const name of names) {
    out.log(`\n=== node e2e/${name}.mjs`)
    const t0 = Date.now()
    let r
    try {
      r = await runOne(name)
    } catch (e) {
      r = { code: 1, error: e instanceof Error ? e.message : String(e) }
    }
    const seconds = Math.round((Date.now() - t0) / 1000)
    if (r.code === 0 && !r.timedOut) continue
    failed.push({ name, code: r.code, timedOut: !!r.timedOut })
    out.error(`e2e/${name}.mjs ${r.timedOut ? `timed out after ${seconds}s` : `failed with exit code ${r.code}`}${r.error ? ` (${r.error})` : ''}; continuing with the next script`)
  }
  const minutes = ((Date.now() - started) / 60_000).toFixed(1)
  if (failed.length === 0) out.log(`\ne2e summary: all ${names.length} scripts passed (${minutes} min)`)
  else {
    out.error(`\ne2e summary: ${failed.length} of ${names.length} scripts failed (${minutes} min)`)
    for (const f of failed) out.error(`  FAILED ${f.name}: ${f.timedOut ? 'timed out' : `exit code ${f.code}`}`)
  }
  return failed
}

/** Kill a script and everything it started (Electron and its helpers are its children). */
function killTree(child, signal) {
  if (child.pid === undefined) return
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    else child.kill(signal)
  } catch {
    // already gone
  }
}

/** Runs e2e/<name>.mjs with inherited output and a wall-clock limit (E2E_SCRIPT_TIMEOUT_MS or SCRIPT_TIMEOUT_MS). */
export function runScript(name, timeoutMs = scriptTimeoutMs(name)) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join('e2e', `${name}.mjs`)], { cwd: ROOT, stdio: 'inherit' })
    let timedOut = false
    let hard
    const timer = setTimeout(() => {
      timedOut = true
      // SIGTERM first: playwright closes the Electron app it launched on SIGTERM; the kill follows when that did not end it.
      killTree(child, 'SIGTERM')
      hard = setTimeout(() => killTree(child, 'SIGKILL'), TERM_GRACE_MS)
    }, timeoutMs)
    const done = (code) => {
      clearTimeout(timer)
      clearTimeout(hard)
      resolve({ code: code ?? 1, timedOut })
    }
    child.on('error', () => done(1))
    child.on('close', (code) => done(code))
  })
}

/** True when this file is the entry point. Real paths on both sides: a symlinked tmp dir or checkout must not make main() silently skip. */
function isEntry() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href
  }
}

if (isEntry()) {
  try {
    process.exitCode = await main()
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e))
    process.exitCode = 2
  }
}
