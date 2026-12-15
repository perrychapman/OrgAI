# CSS migration: from 100 stylesheets to the kit

**This replaces the renderer's existing stylesheets.** Page-specific card, chip, button, header, figure and chart
styles are deleted as each page moves to the primitives in [FOUNDATIONS.md](FOUNDATIONS.md); they are not kept beside
the new ones. The only stylesheets that survive with their own look are the scenes (Pocket Office, Factory Floor, the
Knowledge graph canvas, canvas backdrops, React Flow overrides) and functional layers (ink, slide paper), which keep
their own tokens (SPEC 7, last paragraph).

Paths are under `src/renderer/src/` unless they say otherwise. Line counts are `wc -l` at commit `7d48c13e`.
This inventory was read at that commit. `dev` at `367c2c9a` has since added three stylesheets (`outputs-document.css`,
`outputs-sheet.css`, `outputs-text.css`, 638 lines; rows marked "new on dev" below) and changed twelve others, so the
folder now holds 103 files. Line references into `src/` were remapped to `dev` by diff; the counts and verdicts were
not redone ([BUILD-PLAN.md](BUILD-PLAN.md) section 9).

## 1. Inventory

`src/renderer/src/styles/` holds **100** `.css` files, **41,801** lines (the brief's "about 70" undercounts). 35 are
`@import`ed from `styles/global.css` (global.css:2-37), 13 from `styles/dashboard.css` (dashboard.css:1-13), the rest by
the components that use them (`import '…/styles/x.css'`). "Imported by" names the importer, which tells you who uses it.

Verdicts:
- **Delete**: every rule becomes a primitive or a page layout rule in the page's new stylesheet; the file is removed.
- **Replace**: the primitives take the look; a short layout remainder (grid areas, container queries, sizes specific
  to the page) moves into the page's new stylesheet, then the file is removed.
- **Keep**: stays; only its chrome (buttons, menus, chips inside it) moves to primitives, and its colours stay on its own
  tokens.
- **Foundation**: moves into the kit stylesheets in build step 1 (section 2.2).

Owners are the page areas of the brief: Foundation (build step 1), Shell, Dashboards (Home, both Project homes,
History › Trends, the run Usage tab: SPEC 11.3), Usage, Inbox and chat, Schedules / to-dos / history, Files and
knowledge, Team / new run / new project, Run view, App settings, Project settings. "Owner" removes the file in the PR
that removes its last use (SPEC 11.5). Where two areas share a file, the second-listed area depends on it and the file
goes when both have moved.

| File | Lines | What it styles | Imported by (page area) | Verdict | Owner |
| --- | ---: | --- | --- | --- | --- |
| tokens.css | 1504 | design tokens, canvas backdrops per theme, appearance switches | global.css (all) | Keep; edit per FOUNDATIONS 1 | Foundation |
| motion.css | 374 | motion keyframes and recipes | global.css (all) | Keep; add per MOTION.md | Foundation |
| global.css | 288 | @import index, fonts, reset, focus ring, `breathe`/`spin`/`blink` keyframes, reduced-motion caps, `.proposal-rules`, `.pill.unattended`, React Flow message edges, error boundary | main.tsx (all) | Keep, trimmed: import list rewritten (section 2.2); `.pill.unattended` (global.css:255) goes with `.pill` | Foundation |
| ui.css | 1223 | `components/ui/*`: badge, banner, icon button, switch, dialog, model select, secret field, skeleton, checkbox, ui-chip, popover, context menu, tabs, empty state, brand lockup, cost, utilities (`.mono`, `.muted`, `.stack-*`, `.row.*`) | global.css (all) | Foundation: split into the kit files; brand lockup moves to Shell | Foundation |
| controls.css | 293 | `.btn`, `.field`, `.input`/`.select`/`.textarea`, `.row`, `.check`, `.chip`, `.card`, `.setting-row-control` bits | global.css (all) | Foundation; `.chip` (controls.css:196) and `.card` (controls.css:222) deleted when their last users move | Foundation |
| instruments.css | 112 | `.hero-card` aura (instruments.css:7), `.plan-gauge` (instruments.css:35) | global.css (Home Briefing, Usage Pacing) | Delete (hero = `Card tone="hero"`, gauge = `Meter`) | Dashboards (Usage depends) |
| shell.css | 1006 | `.app` grid, sidebar, nav, account popover, `.pill` (shell.css:617), `.topbar` (shell.css:680), tabs indicator (shell.css:862), needs bell, rail | global.css (shell) | Replace (sidebar, top bar; `.app` grid and sidebar motion stay) | Shell |
| layout.css | 808 | CanvasFrame slots, SidePanel, `.resize-handle` (layout.css:179), `.save-indicator` (layout.css:307), topbar status | global.css (Live, Team, Knowledge, Files) | Replace (resizer and Saved to Foundation; frame to `.og-live` split layout) | Run view (Team, Files and knowledge depend) |
| banners.css | 33 | app-wide banners | layout/AppBanners.tsx (shell) | Delete (`Banner`) | Shell |
| palette.css | 167 | command palette | layout/CommandPalette.tsx (shell) | Replace (`Dialog` + `Row`; keep placement) | Shell |
| menu.css | 104 | keyboard shortcuts dialog | KeyboardShortcutsDialog.tsx (shell) | Delete (`Dialog`, `Table`, `.og-kbd`) | Shell |
| assistants.css | 220 | sidebar assistants group, first-launch Chat card, ended-session line | App.tsx (shell, chat) | Delete (sidebar group to Shell; rest to Chat) | Inbox and chat (Shell depends) |
| updates.css | 125 | About › Updates, sidebar update notice | updates/UpdateNotice.tsx, UpdatesSection.tsx | Delete (`SettingRow`, `Banner` notice) | App settings (Shell depends) |
| onboarding.css | 424 | first launch, onboarding notices, New project form bits, folder trust | dashboard/FirstLaunch.tsx, dashboard/NewProjectForm.tsx, settings/FolderTrustSection.tsx | Replace | Team / new run / new project (Dashboards, Project settings depend) |
| dashboard.css | 688 | index of 13 dashboard partials plus shared `.dash-*` section, rows, grid | global.css (Home) | Delete | Dashboards |
| dashboard-projects.css | 771 | project tiles (`.project-tile`, dashboard-projects.css:65), New project dialog form, first-launch choice | dashboard.css (Home, New project) | Delete (tiles leave Home per SPEC 8; form to New project) | Dashboards (Team / new run / new project depends) |
| dashboard-band.css | 526 | Working now band, `.dash-marks` (dashboard-band.css:244), `.dash-plan-bar` (dashboard-band.css:305) | dashboard.css (Home) | Delete | Dashboards |
| dashboard-greeting.css | 36 | name popover | dashboard.css (Home) | Delete | Dashboards |
| dashboard-today.css | 54 | Home To-dos section | dashboard.css (Home) | Delete | Dashboards |
| dashboard-week.css | 152 | Your week, `.dash-stat` (dashboard-week.css:30), `.usage-kpi` reuse (:132) | dashboard.css (Home) | Delete (`StatTile`) | Dashboards |
| dashboard-commits.css | 193 | Commits this week stacked bars | dashboard.css (Home) | Delete (`Columns`) | Dashboards |
| dashboard-engagements.css | 111 | Engagements tiles | dashboard.css (Home) | Delete (SPEC 7: not listed a second time) | Dashboards |
| dashboard-briefing.css | 240 | Briefing hero card, Team pulse placement, plan gauges | dashboard.css (Home) | Delete (sentence to `PageContext`) | Dashboards |
| dashboard-pulse.css | 219 | TeamPulse | dashboard.css (Home) | Delete (SPEC 9.5: TeamPulse leaves Home) | Dashboards |
| dashboard-pickup.css | 149 | Pick up list | dashboard.css (Home) | Delete (`Row`) | Dashboards |
| dashboard-upnext.css | 108 | Up next list | dashboard.css (Home) | Delete (`Row`) | Dashboards |
| dashboard-activity.css | 144 | activity map | dashboard.css (Home) | Delete (`ActivityGrid`) | Dashboards |
| dashboard-home.css | 259 | task box, `.home-hero-title` (dashboard-home.css:13), quiet states | dashboard.css (Home) | Delete (`Composer`, `.og-empty`) | Dashboards |
| dashboard-needs.css | 229 | Needs you rows on Home | global.css (Home) | Delete (`Card tone="needs"`, `Row`) | Dashboards |
| home.css | 1097 | Code and Engagement project homes (`.home-tile` home.css:52, `.home-link` :159, `.home-mini-btn` :182, `.home-marks` :402, `.eng-text-btn` :656, serif and coral) | views/ProjectHomeView.tsx (Project homes) | Delete | Dashboards |
| history-trends.css | 279 | Trends controls, `.share` bars (history-trends.css:217), `.link-btn` reuse (:31) | global.css (History › Trends) | Delete (`Columns`, `RankedBars`, `Table`) | Dashboards |
| usage-tab.css | 262 | run Usage tab; `.usage-grid` (usage-tab.css:25, again in media blocks :32, :37, :161), `.usage-stat dd` (:54 and :165, :195), `.usage-table tr.current` (:119 and :237) | global.css (run Usage tab) | Delete | Dashboards (Run view depends) |
| usage.css | 852 | account plan bar `.usage-mini` (usage.css:4), `.usage-bar` (:126), account list, Usage page shell `.usage-panel` | global.css (Usage, sidebar account row) | Delete (`Meter is-sm` in Shell, `Card`) | Usage (Shell depends) |
| usage-breakdown.css | 315 | Where it went card, sortable headers, `.uc-table` (usage-breakdown.css:287) | usage/BreakdownCard.tsx, ChartTable.tsx, ConnectionsPanel.tsx | Delete | Usage |
| usage-charts.css | 653 | spend chart, `.uc-readout` (usage-charts.css:35), `.uc-tip` (:244), ranked bars, row menu, `.usage-table` (:619) | usage/* panels, ChartTable.tsx, RankedBars.tsx | Delete (`components/charts/*`) | Usage |
| usage-donut.css | 94 | Cost by tier donut | usage/StaffingPanel.tsx, TierDonut.tsx | Delete (SPEC 9.2) | Usage |
| usage-kpi.css | 357 | KPI band, sliding bar (`.usage-kpi`, usage-kpi.css:5) | usage/UsageSummary.tsx | Delete (`StatTile`) | Usage |
| usage-pacing.css | 149 | Pacing hero, burn dial, plan gauges | usage/Pacing.tsx | Delete (`Card tone="hero"`, `Figure`, `Meter`) | Usage |
| usage-runs.css | 168 | expandable run rows, `.usage-tbl` (usage-runs.css:37) | usage/AllRuns.tsx, usageTableParts.tsx, WastefulRuns.tsx | Delete (`Table`, `.motion-collapse`) | Usage |
| usage-tables.css | 369 | efficiency instruments, Runs worth a look, All runs, `.usage-tbl` (usage-tables.css:7) | usage/AllRuns.tsx, usageTableParts.tsx | Delete (`Lanes`, `DistributionStrip`, `Table`) | Usage |
| model-prices.css | 138 | App settings › AI providers › Model prices | global.css (App settings) | Delete (`Table`, `Input`) | App settings |
| inbox.css | 396 | Inbox list and detail, `.inbox-header` (inbox.css:20) | views/InboxView.tsx (Needs you) | Delete (`.og-live.is-mail` layout in the page stylesheet) | Inbox and chat |
| proposals.css | 375 | proposal card bodies (MCP servers, skills, org chart diff) | global.css (Chat, assistants, run cards) | Replace | Inbox and chat (Run view depends) |
| new-run.css | 547 | New run page, setting tiles, assistants' start pages | NewRunPage.tsx, newRun/*, assistants/ChatStartPage.tsx, InstructionStartPage.tsx | Delete (`SettingsBar`, `Selector`, `Tile`) | Team / new run / new project (Inbox and chat removes its two imports) |
| run-settings.css | 303 | run settings chips (Model, Effort, Permission, Goal), live composer row, model picker popover | LiveModelSwitch.tsx, RunMeta.tsx, runSettings/* | Delete (`Selector`, `SettingsBar`) | Team / new run / new project (Run view, Inbox and chat depend) |
| live-model-switch.css | 71 | live composer region, model picker list | LiveModelSwitch.tsx, runSettings/ModelPickerList.tsx | Delete | Run view (Inbox and chat depend) |
| todos.css | 253 | To-dos tab, `.todos-head` (todos.css:30) | views/TodosView.tsx | Delete | Schedules / to-dos / history |
| schedules.css | 677 | Schedules board | views/SchedulesView.tsx, home/CodeHome.tsx | Delete | Schedules / to-dos / history (Dashboards removes the CodeHome import) |
| history.css | 725 | History list, day groups, detail, `.hb-head` (history.css:6), `.hb-marks` (:546) | RunHistory.tsx | Delete | Schedules / to-dos / history |
| run-tabs.css | 646 | run strip and run tabs, `.history-table` (run-tabs.css:479), `.history` root rules | App.tsx (Live, History) | Replace (`.og-runtabs`) | Run view (Schedules / to-dos / history depends on `.history-table`) |
| outputs.css | 470 | Outputs side tab, shared detail, menu, RunMeta chip, transcript row | outputs/OutputActions.tsx, OutputDetail.tsx, OutputViewer.tsx, RunOutputs.tsx, RunMeta.tsx | Replace | Files and knowledge (Run view depends) |
| outputs-view.css | 644 | Files tab toolbar, list and grid, `.outputs-toolbar-title` (outputs-view.css:393) | views/OutputsView.tsx, outputs/OutputThumb.tsx | Delete (`.og-live.is-files`, `.og-pv-*`) | Files and knowledge |
| outputs-preview.css | 289 | in-window previews | outputs/OutputPreview.tsx | Replace (stage stays, toolbar to `.og-pv-bar`) | Files and knowledge |
| outputs-document.css | 163 | **new on dev**: Word look, a page on a backdrop, scoped under `.output-preview[data-look='page']` | outputs/DocumentView.tsx | Not assessed. Read `docs/design/outputs-viewer.md` "Per-kind looks" first; the look is newer than this design and stays | Files and knowledge |
| outputs-sheet.css | 227 | **new on dev**: spreadsheet look for xlsx and CSV, scoped under `.output-preview[data-look='sheet']` | outputs/SheetView.tsx | Not assessed, as above | Files and knowledge |
| outputs-text.css | 248 | **new on dev**: Markdown and code looks, keyed off `.output-preview[data-look]` | outputs/TextPreview.tsx | Not assessed, as above | Files and knowledge |
| outputs-versions.css | 296 | versions, tabs, banners, larger view, delete, rename | outputs/* | Replace | Files and knowledge |
| outputs-diagram.css | 356 | diagram, SVG and image viewer | outputs/ImagePreview.tsx, MermaidView.tsx, OutputPreview.tsx, SvgPreview.tsx | Replace (drawing stage stays) | Files and knowledge |
| outputs-edit.css | 358 | output editor, split panes, CSV grid | outputs/OutputEditor.tsx | Replace (editor grid stays) | Files and knowledge |
| outputs-notes.css | 369 | notes marks, regions, pins, composer, Notes panel | outputs/NoteComposer.tsx, NotesPanel.tsx, NoteTools.tsx, pane/InkLayer.tsx, RegionLayer.tsx | Replace (marks over content stay) | Files and knowledge |
| outputs-revise.css | 111 | Revise dialog, pending revision line, diagram "fix it" | outputs/diagram/DiagramError.tsx, ReviseDialog.tsx, RevisionStatus.tsx, RunMeta.tsx | Delete (`Dialog`, amber `Tile`) | Files and knowledge |
| outputs-slides.css | 404 | slides: paper, stage, thumbnails, compare | outputs/CompareSlides.tsx, SlideStage.tsx, SlideViewer.tsx | Keep the slide paper (fixed light surface); controls to primitives | Files and knowledge |
| outputs-compare.css | 466 | Compare viewers | outputs/Compare*.tsx | Replace (diff marks stay) | Files and knowledge |
| output-pane.css | 257 | output pane beside the chat | outputs/pane/OutputPane.tsx | Replace | P16 File sheet: replaced by `orgai.css` section 37 ([pages/FileSheet.md](pages/FileSheet.md)) |
| output-marks.css | 364 | mark-up tool strip, mark card, Marks list, Ask the team | outputs/NotesPanel.tsx, pane/* | Replace | P16 File sheet: replaced by `orgai.css` section 37 |
| output-ink.css | 75 | ink strokes over a drawing | outputs/pane/InkLayer.tsx | Keep | P16 File sheet: kept |
| knowledge.css | 823 | Knowledge tab list, filters, detail, `.knowledge-toolbar` (knowledge.css:45), coral `--eng` | views/KnowledgeView.tsx | Delete (`.og-live.is-know`) | Files and knowledge |
| knowledge-mark.css | 25 | kind mark | knowledge/KindMark.tsx | Delete (`.og-kdot` in the kit) | Files and knowledge |
| knowledge-neural.css | 396 | Knowledge graph canvas (`--neural-*` tokens) | knowledge/KnowledgeNeural.tsx | Keep; node colours move to the chart palette (SPEC 13.2) and its chips to primitives | Files and knowledge |
| knowledge-run.css | 200 | run Knowledge tab, transcript read rows, usage list | knowledge/RunKnowledge.tsx, TranscriptPanel.tsx, UsagePanel.tsx | Delete (`Row`, `List`) | Run view |
| team.css | 1107 | Team side panel (Role / Catalog), assistant tray, catalog | global.css (Team) | Delete (`.og-rpane`, `.og-sect`, `.og-trow`) | Team / new run / new project |
| teamHeader.css | 420 | Team header, Layout menu, Add role popover, notice row | global.css (Team) | Delete (`PageContext`, `Selector`, `.og-notice`) | Team / new run / new project |
| teamStartFrom.css | 144 | Start from menu, Architect dialog, template preview | global.css (Team) | Delete | Team / new run / new project |
| teamFiles.css | 280 | Team files status, approval card, applied notice | global.css (Team) | Delete | Team / new run / new project |
| teamFound.css | 95 | New project: folder already holds a team | dashboard/TeamFoundPanel.tsx | Delete | Team / new run / new project |
| roleEditor.css | 514 | role editor sections, delegation, model sentence; role avatar share | global.css (Team) | Delete. **Test:** lib/roleAvatarContrast.test.ts:39-48 reads it | Team / new run / new project |
| editor.css | 559 | editor layout (base for Live and Team), role node, `.avatar` (editor.css:252) | global.css (Team, Live) | Replace (layout to the run view split; `.avatar` to `Avatar`). **Test:** lib/roleAvatarContrast.test.ts:43, 48 reads it | Team / new run / new project (Run view depends) |
| import.css | 698 | agent import review dialog, org chart notices, new-project choice | global.css (Team, New project) | Replace (`Dialog`, `Table`, `Row`) | Team / new run / new project |
| kit.css | 294 | practice kit (Templates and kit) | kit/KitExportDialog.tsx, KitImportDialog.tsx, KitSection.tsx | Delete | App settings |
| run.css | 1221 | agent node (live), canvas node variants, live cards | global.css (Live) | Replace (`.og-node`, `.og-node-act`, `.og-pulse`) | Run view |
| run-header.css | 339 | RunMeta chips, FinishedList, DoneGroupNode | RunMeta.tsx | Replace (run facts move to the context row, SPEC 7) | Run view |
| run-hold.css | 218 | "what stopped the run" card | canvas/RunHoldCard.tsx | Replace (`Card`, `Status`) | Run view |
| canvas-drawer.css | 130 | canvas toolbar drawer, Run details popover | views/LiveRunView.tsx | Replace (`.og-drawer`, `.og-zoomgrp`) | Run view |
| canvas-chrome.css | 650 | scene switch, Show filter, View menu, agent list, plan strip | canvas/AgentFilter.tsx, AgentList.tsx, CanvasThemeMenu.tsx, CanvasViewMenu.tsx, PlanStrip.tsx | Replace (`Selector`, `Meter is-steps`, `Row`) | Run view |
| canvas-settings.css | 303 | App settings › Canvas, toolbar Canvas style popover | canvas/CanvasStyleButton.tsx, CanvasViewMenu.tsx, settings/CanvasSection.tsx | Replace (gallery = `Tile`s in a `Card`; thumbnails stay) | App settings (Run view depends) |
| canvas.css | 150 | canvas backdrops (canvas tokens) | canvas/CanvasBackdrop.tsx | Keep | Run view |
| flow.css | 166 | React Flow overrides | global.css (Live, Team) | Keep | Run view |
| agent-focus.css | 451 | one-agent view | canvas/AgentFocus.tsx | Replace (not drawn; its chrome uses the kit, SPEC 7) | Run view |
| transcript.css | 796 | transcript rows, tools, follow, Jump to latest | global.css (Live dock, Chat) | Replace (`ActivityItem`, `.og-feed`) | Run view (Inbox and chat depend) |
| cards.css | 1017 | permission and decision cards, tray, `.banner-presence` arrive (cards.css:922), org diff | global.css (Live, Needs you) | Replace (decision = amber `Tile` / `.og-item.is-ask`; `.banner-presence` rule to Foundation with `Banner`) | Run view (Inbox and chat depend) |
| mcp-install.css | 215 | live MCP install approval card | global.css (Live) | Replace | Run view |
| office.css | 141 | Pocket Office scene | canvas/CanvasPreview.tsx, office/OfficeScene.tsx | Keep (own tokens; lib/factory/boundary.test.ts:87 guards its imports) | Run view |
| factory.css | 543 | Factory Floor scene, mirror, floor plan | canvas/factory/FactoryScene.tsx | Keep (boundary.test.ts:99 guards it) | Run view |
| factory-chrome.css | 365 | Factory controls row, Find a worker | canvas/factory/FactoryControls.tsx, FactoryFind.tsx | Keep scene rules; buttons, find field and popover take primitives | Run view |
| factory-sample.css | 33 | Factory settings sample picture | canvas/factory/FactorySample.tsx | Keep | Run view |
| settings.css | 1997 | settings page frame, menu, sections, `.settings-card` (settings.css:271), `.setting-row` (:321), `.settings-gallery-tile` (:1660) | global.css (App and project settings) | Replace (`Card` + `SettingRow`; nav card 3 + pane 9) | App settings (Project settings depends) |
| connections.css | 746 | AI providers cards, remap notices, project connection picker, role model picker, `.seg` (connections.css:308), `.link-btn` (:674) | global.css (App settings, Team) | Replace (`.og-pp` pop-ups). `.seg` moves to Foundation first | App settings (Team, Project settings depend) |
| connectors.css | 1001 | connectors gallery, `.connector-tile` (connectors.css:44), connect dialog | global.css (App settings, Team Catalog) | Replace (`Tile`, `Dialog`) | App settings |
| mcp.css | 911 | MCP servers and plugins | global.css (App settings › Tools and services, Team Catalog) | Replace (`Row`, `Switch`, `Dialog`) | App settings (Team depends) |
| mcp-library.css | 308 | MCP library, linked rows, authorization | global.css (App settings, Schedules library pop-up) | Replace | App settings |
| skill-library.css | 235 | Skills library pane and role grants | global.css (App settings, Team) | Replace | App settings |
| project-connection.css | 105 | Project settings › Connection radio list | global.css (Project settings) | Delete (`ChoiceCards` / radio `Row`s) | Project settings |
| permissions.css | 460 | permission glance, Project settings › Permissions, `.topbar-trust` (permissions.css:138) | global.css (Project settings, permission cards) | Replace | Project settings (Run view depends on the glance) |

Totals by verdict: Keep 11 (tokens, motion, global trimmed, canvas, flow, office, factory, factory-chrome,
factory-sample, knowledge-neural, output-ink; plus the slide-paper part of outputs-slides), Foundation 2 (ui, controls),
the rest Delete or Replace.

## 2. Migration approach

### 2.1 Naming: og- reference classes to app classes

1. **Existing primitive, existing class names.** Where a component in `components/ui/` already renders a class, the
   class keeps its name and its rules are rewritten with the kit's values: `.btn` (+ `primary`, `ghost`, `danger`,
   `sm`), `.icon-btn`, `.badge`, `.ui-chip`, `.seg` / `.seg-item`, `.switch`, `.checkbox`, `.input` / `.select` /
   `.textarea`, `.tabs-list` / `.tabs-tab` / `.tabs-indicator`, `.dialog` / `.dialog-panel`, `.popover-panel`,
   `.ctx-menu`, `.setting-row`, `.banner`, `.empty-state`, `.resize-handle`, `.save-indicator`. Old and new never sit
   side by side because the rule is replaced, and e2e selectors (`.btn` in 31 scripts, `.dialog` in 6, `.checkbox` in
   4, `.seg-item` in 1, `.popover-panel`, `.ctx-menu`, `.banner`, `.empty-state` in 1 or 2) keep working.
2. **New primitive, `ui-` prefix.** `og-X` becomes `ui-X` for kit classes with no app equivalent (`ui-card`,
   `ui-card-h`, `ui-card-b`, `ui-tile`, `ui-row`, `ui-list`, `ui-group`, `ui-table`, `ui-count`, `ui-status`,
   `ui-dot`, `ui-avatar`, `ui-ico`, `ui-sel`, `ui-pop`, `ui-opt`, `ui-setbar`, `ui-stepper`, `ui-psteps`, `ui-sent`,
   `ui-inl`, `ui-ctx`, `ui-sum`, `ui-page`, `ui-g`, `ui-top`, `ui-side`, …), following the existing `ui-chip`
   precedent (ui.css:698). A bare name would collide: `.card` (controls.css:222), `.row` (controls.css:145), `.chip`
   (controls.css:196), `.field` (controls.css:90), `.mono` (ui.css:503), `.muted` (ui.css:507) and the scoped `.hint` rules already exist with other meanings.
3. **Charts, `chart-` prefix**: `og-chart`, `og-plot`, `og-bar`, `og-spark`, `og-rank`, `og-meter`, `og-heat`,
   `og-marks`, `og-legend`, `og-tip`, `og-lanes`, `og-strip`, `og-figure`, `og-stat-*`, `og-delta` become `chart-*`, in
   `components/charts/charts.css`.
4. **Page layout classes take the page's prefix** in the page's own new stylesheet (`og-live.is-mail` →
   `inbox-layout`, `og-chat` → `chat-*`, `og-pv-*` → `files-*`, `og-rpane` → `role-*`, …). The page streams name them.
5. **Modifiers.** Keep `is-*` for visual variants (`is-primary`, `is-needs`, `is-hero`, `is-sm`). Style semantic state
   from ARIA, not classes, where an attribute exists: `[aria-checked='true']` (switch, radio card), `[aria-selected]`
   (tab, option), `[aria-pressed]` (chip, toggle button), `[aria-expanded]` (selector, disclosure), `[aria-current]`
   (nav item, step). Motion hooks keep the app's attributes: `data-state='out'` (exits), `data-collapsed`
   (`.motion-collapse`), `data-ping` (count rise), `data-motion-paused`, `data-reduce-motion` (MOTION.md). orgai.css's
   `.is-collapsed`, `.motion-ping` class and `.is-motion-paused` are board spellings and are not ported.
6. **Not ported:** the `.og` root (tokens live on `:root`), `.og svg { 16px; stroke … }` (icons size through `Icon`,
   `components/ui/Icon.tsx:7`), `.og a` reset, `.og-demo`, `.og-mo-*`, `.og-dragdemo`, `.og-hide`, `.og-thumb`,
   `.og-sw-box`, `.is-redraw` / `.mv0` / `.mv1` board triggers (MOTION.md).

### 2.2 Where the new shared styles live

```
src/renderer/src/styles/
  tokens.css            (kept; FOUNDATIONS 1)
  motion.css            (kept; MOTION.md)
  kit/frame.css         sidebar, top bar, context row, page, grid, main scroller            (orgai.css 2, 3, 9, 10, 18)
  kit/surfaces.css      card, tile, row, list, group, table, empty, sections, disclosure  (4, 6 part, 15 part)
  kit/controls.css      button, icon button, link, chip, count, kbd, field, input, select, search, switch,
                        checkbox, segmented, stepper, choice cards, swatch, inline sentence, title input (5, 22, 33)
  kit/overlays.css      popover, selector and menu, context menu, dialog, overlay, modal, provider pop-up (15, 21, 22, 28, 36)
  kit/status.css        status, dot, avatar, activity icon, number pin, kind marks, conditional tag (6, 17, 29 part)
  kit/composer.css      chat box, ask bar, selector banner, notice, Saved, resizer, progress steps (5, 21, 25, 26, 28)
src/renderer/src/components/charts/charts.css   figures and the eight chart forms, glass marks (7, 13, 14, 16, 19, 20)
```

`global.css` imports, in order: `tokens.css`, `motion.css`, the six `kit/*.css`, then the remaining feature partials
(shrinking as pages land), then the base rules. `components/charts/charts.css` is imported by
`components/charts/index.ts` (CSS imported by its component, like `usage-charts.css` today). The old `ui.css` and
`controls.css` are deleted at the end of step 1; the per-page partials go with their pages.

### 2.3 Order that keeps the app working

1. **Tokens** (one PR): add `--tile`, `--chart-gap`, `--shadow-pop`, `--gutter`, `--text-page-title`, `--text-hero`,
   `--text-key`; change `--text-stat` and the five series; update tokens.test.ts and the contrast comments. Additive
   except the series and `--text-stat`, which every existing chart and stat card picks up at once (intended).
2. **Primitives** (one or two PRs, no page layout changes, SPEC 11.1): write `kit/*.css` and `charts.css`; restyle
   the existing `components/ui/*` in place (their class names stay, section 2.1.1); create the new components
   (FOUNDATIONS 2); move `.seg` out of connections.css, `.resize-handle` and `.save-indicator` out of layout.css,
   `.banner-presence` out of cards.css, the role avatar share and its test out of editor.css / roleEditor.css; delete
   `ui.css` and `controls.css` except `.card` and `.chip`, which move to a temporary `legacy.css` listed in section 3 and
   die with their last page. Every page now shows the new buttons, inputs, switches, dialogs and menus; layouts are
   unchanged. Unit tests for each new component.
3. **Shell** (SPEC 11.2): `TopBar`, `PageContext`, sidebar, session tabs; delete banners.css, menu.css, palette.css
   remainder, shell.css remainder.
4. **Dashboards together** (Home, Usage, both Project homes, Trends, run Usage tab), so figures and charts never
   disagree: the 13 dashboard partials, dashboard-needs, home.css, instruments.css, history-trends.css, usage-tab.css and
   all `usage-*.css`. `--eng*`, `--font-serif`, `--aura` literal uses, `--brand-ui-*`, `--gradient-ui`, `--text-figure`
   become unused here: remove them from tokens.css in the PR that removes the last use.
5. **One PR per remaining page** (SPEC 11.4), each deleting its files per the table. A file shared by two areas is
   deleted by whichever lands second.
6. **Close-out**: `legacy.css` empty and removed; the global.css import list is the kit plus the Keep files.

During steps 2 to 5 an unmoved page keeps its own layout with the new primitive look; it never gets a second copy of a
primitive. A page PR never edits `kit/*.css` to suit itself: a missing variant goes back to the Foundation owner.

### 2.4 Proving a retired class is gone

Run from the repo root; each must print nothing (`rg` is ripgrep; use the Grep tool in agents):

```
# a retired selector is no longer defined or used, in CSS, TSX and e2e
rg -n --glob '*.{css,tsx,ts,mjs}' '\b(dash-stat|hero-card|home-tile|usage-panel|usage-kpi|usage-stat|connector-tile|settings-gallery-tile|project-tile|settings-card)\b' src/renderer e2e
rg -n --glob '*.{css,tsx,ts,mjs}' '\b(uc-tip|uc-readout|uc-table|usage-tbl|usage-table|history-table|dash-marks|home-marks|hb-marks|share-fill|usage-bar|usage-mini|dash-plan-bar|plan-gauge)\b' src/renderer e2e
rg -n --glob '*.{css,tsx}' '\b(inbox-header|hb-head|outputs-toolbar-title|todos-head|knowledge-toolbar|home-hero-title|link-btn|home-link|home-mini-btn|eng-text-btn)\b' src/renderer
# raw button classes (SPEC 8: 26 files today)
rg -n --glob '*.tsx' 'className=["{`'"'"']btn\b' src/renderer
# the 26 page-specific *-chip classes and the pill
rg -n --glob '*.{css,tsx}' '\b[a-z]+(-[a-z]+)*-chip\b' src/renderer | rg -v '\bui-chip\b'
rg -n --glob '*.{css,tsx}' '(className="pill|\.pill\b)' src/renderer
# retired chart code (SPEC 8)
rg -ln 'TierDonut|BurnDial|PlanGauge|projectSparkline|lib/gauge|usageRibbon' src/renderer/src
# retired tokens
rg -n --glob '*.{css,tsx,ts,mjs}' 'var\(--(eng|eng-soft|eng-line|font-serif|gradient-ui|brand-ui-from|brand-ui-to|chart-s6|text-figure|accent-soft-border|elev-1)\)' src/renderer e2e
# a deleted stylesheet is not imported
rg -n "styles/(dashboard[a-z-]*|home|instruments|usage[a-z-]*|history-trends)\.css" src/renderer/src
```

Add `styles/retired.test.ts` (vitest, no tokens spent): it holds the retired class and token names as a list, reads every
`.css`, `.tsx` and `e2e/*.mjs` file, and fails when one reappears. Each page PR appends its retired names. This is the
lasting proof; the `rg` lines are the quick check.

Visual check per page: the artboard at 1440 px and 760 px, dark and light (SPEC 11), plus that page's e2e script.

## 3. SPEC section 8, checked against the code

| SPEC 8 item | Where it is today | Note |
| --- | --- | --- |
| `TierDonut` | components/usage/TierDonut.tsx:33 | used by StaffingPanel |
| BurnDial | components/usage/Pacing.tsx:23 (local function) | |
| `PlanGauge` | components/limits/PlanGauge.tsx:24, `PlanGauges` :54 | also on Home Briefing |
| `lib/gauge.ts` | exists | delete once unused |
| the ribbon in `RankedBars` | components/usage/RankedBars.tsx:7 (`lib/usageRibbon`), :136 | |
| `lib/projectSparkline.ts` | exists | |
| bar part of `RunBars` | components/schedules/RunBars.tsx:33 | |
| five dot-strip classes | `.dash-marks` dashboard-band.css:244, `.home-marks` home.css:402, `.hb-marks` history.css:546; the other two not identified by name | see Not verified |
| `.uc-tip`, `.uc-readout` | usage-charts.css:244, :35; rendered at components/usage/SpendPanel.tsx:792 | |
| `.card` | controls.css:222 (also connections.css:11) | 5 e2e scripts mention `.card`; only layout.mjs:517 selects `form.card` as a CSS class |
| `.glass` on page surfaces | ui.css:17, `.glass-strong` ui.css:24 | |
| `.settings-card` | settings.css:271 | `SettingsCard` component settings/SettingsCard.tsx:4 |
| `.home-tile` | home.css:52 | |
| `.dash-stat` | dashboard-week.css:30 | |
| `.hero-card` | instruments.css:7, usage-pacing.css:6 | |
| `.usage-panel` | usage.css and usage-breakdown.css:116 | |
| `.usage-kpi` | usage-kpi.css:5, dashboard-week.css:132 | |
| `.usage-stat` | usage-tab.css:42 | |
| `.connector-tile` | connectors.css:44 | |
| `.settings-gallery-tile` | settings.css:1660 | |
| `.project-tile` | dashboard-projects.css:65 | |
| 26 `*-chip` classes | 27 distinct `*-chip` names found in TSX `className` strings including `ui-chip` (agent-staffing, catalog, code, connector, dash, data, decision, factory-step, home, home-quick, import, kind, mcp, office, outputs, perm-rule, project-kind, proposal, ri, run, schedule, settings-detail, team-files, tile, usage, usage-kpi) | 26 to replace, `ui-chip` stays as `Chip` |
| headers | `.inbox-header` inbox.css:20, `.hb-head` history.css:6, `.outputs-toolbar-title` outputs-view.css:393, `.todos-head` todos.css:30, `.knowledge-toolbar` knowledge.css:45, `.home-hero-title` dashboard-home.css:13; TeamHeader title in teamHeader.css | |
| raw `className="btn …"` in 26 files | confirmed: 26 TSX files | |
| `.link-btn`, `home-link`, `home-mini-btn`, `text-btn` | connections.css:674 (reused history-trends.css:31, roleEditor.css:505), home.css:159, home.css:182; `text-btn` exists only as `.eng-text-btn` (home.css:656, EngagementHome.tsx:88) | |
| usage-tab.css duplicates | `.usage-grid` usage-tab.css:25 and media blocks :32, :37, :161; `.usage-stat dd` :54 and :165 (+ :195 scoped); `.usage-table tr.current` :119 and :237 | SPEC's "defined twice" holds for the last two; `.usage-grid` is one rule plus three media overrides |
| three table systems | `.usage-table` usage-tab.css:82, usage-charts.css:619; `.usage-tbl` usage-runs.css:37, usage-tables.css:7; `.uc-table` usage-breakdown.css:287, usage-charts.css:121; `.history-table` run-tabs.css:479 | become `Table` |
| one formatter module | `formatUsdCompact` (lib, re-exported per lib/reexports.test.ts:29), `Cost` components/ui/Cost.tsx:10, `CostText` components/usage/RankedBars.tsx:34, `pageCost` lib/usageEfficiency.ts:14, `usdText` lib/schedulesBoard.ts:201 | fold into `@shared/view/cost`; lib/reexports.test.ts pins the re-export list |

## 4. Not verified

- Verdicts and owners come from each file's header comment, its importers and SPEC; no stylesheet was read rule by rule.
  A page owner may find rules in a "Delete" file that another area still renders; the rg checks catch that.
- "Five dot-strip classes": three found by name; the other two are probably the schedules and pick-up marks
  (`RunMark`, `components/dashboard/RunMark.tsx:26`) but were not confirmed.
- Whether any e2e script selects a class marked Delete other than those counted in section 2.1 was checked only for the
  primitive classes; page streams update their own scripts.
- The `ui-` and `chart-` prefixes are this file's proposal; page specs written from the reference may use `og-` names,
  which map one to one.
- The import of the `kit/` files before the feature partials assumes no feature partial depends on cascade order over
  a kit rule; collisions are avoided by naming, not order. Not tested.
