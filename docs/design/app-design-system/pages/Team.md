# Team (`Team`, `TeamCatalog`, `TeamMenus`)

> The page where a project's roles are drawn, edited and given tools: the org chart, one slim Team assistant bar, and a Role / Catalog panel.

| | |
| --- | --- |
| Screens | `../screens/Team.dark.jpg`, `../screens/Team.light.jpg`, states `../screens/Team.tab-model.dark.jpg`, `../screens/Team.tab-access.dark.jpg`, `../screens/Team.tab-team.dark.jpg`; Catalog `../screens/TeamCatalog.dark.jpg`, `../screens/TeamCatalog.light.jpg`; menus `../screens/TeamMenus.dark.jpg`, `../screens/TeamMenus.light.jpg` |
| Reference markup | `../reference/Team.html` (states `Team.tab-model.html`, `Team.tab-access.html`, `Team.tab-team.html`), `../reference/TeamCatalog.html`, `../reference/TeamMenus.html` |
| Generator | `../source/p-team.mjs` (page, sheets), `../source/p-teamassist.mjs` (slim bar, state script), `../source/p-role.mjs` (panel), `../source/p-pages.mjs` (board list), `../source/p-panzoom.mjs`, `../source/site.mjs` |
| Replaces | `src/renderer/src/views/TeamView.tsx:1056-1279` (layout and chrome), `components/team/TeamHeader.tsx`, the tray chrome of `components/team/TeamAssistantTray.tsx:76-142`, the panel tabs and `SidePanel` use at `TeamView.tsx:1205-1247`. Role panel: see `TeamRole.md`. Suggestions: see `TeamAssistant.md`. |
| Build stream | P10 Team, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Team, dark](../screens/Team.dark.jpg)

## 1. What it replaces

This page replaces the existing Team view. Do not keep the old layout, classes or components beside it.

In the app today (all under `src/renderer/src/`):

- `views/TeamView.tsx` (1279 lines). It builds `CanvasFrame` with `FrameToolbar` (holds `TeamHeader`), `FrameStage` (React Flow chart), `FrameTray` (Team assistant, Team files card), `FrameFooter` (notice row), then a `SidePanel` holding `Tabs` (Role, Catalog) and `RoleInspector` or `TeamCatalog` (`TeamView.tsx:1082-1247`).
- `components/team/TeamHeader.tsx`: a second `h1` (`data-testid=team-title`), role and group counts, "Saves as you edit" and Undo for engagements, Add group, Import, Theme, Layout, Start from, Team files chip, Add role.
- `components/team/TeamAssistantTray.tsx` (799 lines): the tray with an `h2` "Team assistant", the toggle "Recommend tools and skills" / "Hide recommendations" (`:108-142`), and the pane with For, two buttons, a checkbox, progress, results (`:211-799`).

Deleted: the `TeamHeader` title and its wrapper, the tray head and its fold toggle (`team-assistant-more`), the inline recommend pane layout, `.team-*` and `.side-panel` styling used only here. The chart, hooks and behaviour are kept.

Kept as they are (renderer logic; only the markup around them changes):

- All state and handlers in `TeamView.tsx:269-1050`: selection (`selectedRoleId`, `selectRole`), `updateRoles`, layout direction in `localStorage orgai.teamLayout` (`:281`), the hint flag `orgai.teamHintSeen`, notice queue and Undo (`NOTICE_ROLE_EDIT`, `:143`, `:1024-1042`), import scan and banner memory, Team files status and actions (`useTeamFilesActions`), `requestRemove` with its confirm (`:596-625`), `AddRolePopover`, `ArchitectDialog`, `SaveTemplateDialog`, `ApplyTemplateDialog`, `ImportAgentsDialog`, the role `ContextMenu` (`:746-785`, test id `role-node-menu`), the skip link `skip-to-role-panel` (`:1059-1081`), keyboard handling (`onRootKeyDownCapture`, `:790-810`).
- The chart itself: `@xyflow/react` `ReactFlow` with `RoleNode`, `CanvasBackdrop`, `CanvasMinimap`, `TeamZoomControls` (zoom level `team-zoom-level`, Tidy `team-tidy`), drag from the out handle to re-parent (`onConnect`), Delete / Backspace, Enter, Shift+F10 (`TeamView.tsx:1124-1169`).
- `TeamFilesCard`, `TeamProvenance` (engagements), `LiveChangeNote surface="orgChart"`, `OrgChangePointer`.

Shared layout parts: `CanvasFrame`, `FrameToolbar`, `FrameStage`, `FrameTray`, `FrameFooter` and `SidePanel` (`components/layout/`) are also used by the run view. Team stops using them; whether Live keeps them is decided in the Live spec. Do not edit them from this stream without that spec.

## 2. Layout

Page frame (SPEC section 2): `.og-side`, `.og-top` with the project name, "Code project" chip (or Engagement chip), tabs with Team active, and the "Needs you · N" chip. No buttons in the top bar. The page uses `is-full` (canvas page).

Regions, top to bottom:

1. Context row `.og-ctx` (min 44 px): sentence on the left, actions on the right.
2. `.og-live` grid: columns `minmax(0, 1fr) 448px`, gap 16 px, min height 480 px (`orgai.css:243`, `:303`).
   - Left column `.og-teamcol` (flex column, gap 16): `.og-canvas` (grows, min 300 px), the Team assistant bar `.og-tray.is-slim`, then the notice row `.og-notice` (32 px, one line).
   - Right: `.og-dock` card (448 px): a header row with the Role / Catalog segmented control and "Hide panel", then the panel body (`.og-dock-scroll`, scrolls on its own).
3. Dialog layer: the Suggestions pop-up `.og-overlay` / `.og-modal.is-wide` (see `TeamAssistant.md`).

Scrolling: the canvas pans and zooms itself, the dock body scrolls on its own, the Team assistant bar and notice row never scroll (SPEC section 2: "each of the three regions scrolls on its own"). The tray no longer scrolls (the old tray scrolled at up to 46% of the column; the slim bar has `max-height: none`, `orgai.css:712`).

Breakpoints: under 1100 px `.og-live` becomes one column (`orgai.css:275`) and the dock sits under the canvas; under 760 px the whole page scrolls as one and controls grow to 44 px. Under 800 px the context-row buttons keep only their icons (SPEC 6e; the current `TeamHeader` already has a `compact` mode, `TeamHeader.tsx:46-64`). (as built: the dock sits beside the chart down to 761 px, at most 360 px wide between 761 and 1100 px, and under the chart only at 760 px and below; the context-row buttons keep only icons under 1000 px of row width, not 800; the dock is resizable from 360 to 720 px, 448 by default, `impl/P10.md`.) "Hide panel" keeps today's rule: only the user's own Hide hides the panel (`components/layout/SidePanel.tsx:80`).

## 3. Elements

### Context row

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Status sentence | `.og-ctx` text | "**4 roles** in 1 group" (`roleCount`, `groupCount`; "1 role", "2 groups" by count; group part only when groups > 0) | none | Keeps `data-testid` values `team-role-count`, `team-group-count` on the two spans (`TeamHeader.tsx:208-209`). The old `h1` `team-title` is removed (SPEC section 7: no second `h1`). |
| Engagement only: "Saves as you edit" and Undo | `.og-tag`, `.og-btn` | `team-saves-hint`, `team-undo` | Undo disabled while busy; hidden when no undoable notice | Same action as the notice-row Undo (`TeamView.tsx:1044-1050`). Code projects do not show it (as today). |
| Add group | `.og-btn` | "Add group" | icon only under 800 px (aria-label "Add group") | Opens `AddRolePopover` for a lead under the root (`team-add-group`). Exists, `TeamHeader.tsx:239`. |
| Import | `.og-btn` | "Import" | same | Opens `ImportAgentsDialog` (`team-import`). Exists. |
| Theme | `.og-chip` with caret | "Theme · Org chart" | menu open | Menu `team-theme-menu`; one option, "Org chart", on (`team-theme-org-chart`); a disabled line says Pocket Office and Factory floor show a running team. Exists, `TeamHeader.tsx:117-141`. |
| Layout | `.og-chip` with caret | "Layout" | menu open | Menu `team-layout-menu`: Top to bottom, Left to right (radio, `team-layout-top-down`, `team-layout-left-right`), then "Arrange automatically" (`team-layout-arrange`). Writes `orgai.teamLayout`. Exists. |
| Start from | `.og-chip` with caret and `.og-dotm.is-needs` | "Start from" | dot while agent files are found and not yet imported (`aria-label` "N agent files found") | Menu: Use a template... (side "N saved"), Import agent files... (side "N found"), Redesign with the Architect.., Save as template... Exists: `StartFromMenu.tsx`, test ids `team-start-from`, `team-start-from-dot`, `start-from-architect`, `start-from-import`. |
| Team files chip | `.og-chip` warning edge | "Team files: not committed" and the other states (off, N to approve, problem, differ, saved) | by `teamFilesByProject` status | `TeamFilesChip.tsx`; code projects only. Opens the commit / review / turn-on actions (`useTeamFilesActions`). Exists. |
| Add role | `.og-btn.is-primary` | "Add role" | none | Opens `AddRolePopover` (`team-add-role`). Exists, `TeamView.tsx:731`. |

### Chart (`.og-canvas`)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Role node | `.og-node.is-team` (224 px wide) | avatar with initials, name, slug (mono), chips row, counts line, warning mark | `is-selected`; engagement variant | A `RoleNode` (`components/RoleNode.tsx`). Chips: tier chip (Fast, Standard, Advanced, Most capable, Inherit, or model name; with the connection name when pinned, for example "Fast · OpenAI Codex"), "Delegates to N", "up to N". Footer: "6 tools · 1 connection · 1 skill" or "No tools"; `▲` when it can change files or run commands (title "Can change files or run commands: Edit, Bash"). Test ids kept: `role-node-caps`, `role-node-leads`, `role-node-many`, `role-node-elevated`. |
| In / out handles | `.og-handle.is-in`, `.is-out` | dots at top and bottom (left and right in Left to right) | hover, connecting | Drag out handle onto another node to re-parent. Exists. |
| Selected-role toolbar | `.og-node-tools` | "Add a report", "Duplicate", "Move", "Remove" (danger) | Remove and Duplicate disabled on the root | `role-node-toolbar`, `role-node-duplicate`; Move focuses Reports to in the panel header (`roleNodeActions.ts:6`). Remove stays here and in the ⋯ menu (see TeamRole.md). Exists, `RoleNode.tsx:192-203`. |
| Reporting lines | `.og-tier` connectors | solid line with arrow when the manager can delegate; dashed, no arrow, when delegation is off | selected edge | Delete on a selected line makes its role report to the root. Exists. |
| Minimap | `.og-minimap` | four-bar sketch, bottom left | shown only when the app setting is on | `CanvasMinimap`, label "Org chart minimap". Exists. |
| Zoom group | `.og-zoom` | Zoom out, percentage (`team-zoom-level`), Zoom in, Fit, Tidy (`team-tidy`) | bottom right | `TeamZoomControls`, `TeamView.tsx:105-127`. Exists. |

### Team assistant bar (`.og-tray.is-slim`)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Spark icon | svg | decorative | none | none |
| Ask field | `.og-input` | placeholder "Ask the Architect to change the team"; label "Ask the Architect" (screen reader) | busy, error | Enter or Ask calls `useArchitectForm(project).submit` (`TeamAssistantTray.tsx:166-208`). `team-ask`, `team-ask-input`. Exists. |
| Ask | `.og-btn.is-primary.is-sm` | "Ask" | disabled while empty; loading while busy | `team-ask-send`. Exists. |
| Divider | `.og-vr` | none | none | none |
| Suggestions | `.og-btn.is-sm` + `.og-count.is-needs` | "Suggestions" and the number of open suggestions | count hidden at 0 | Opens the pop-up (New; replaces `team-assistant-more`). The count is the open recommendations of the shown result (`open.length` in `TeamAssistantTray.tsx:545`). |
| Settings | `.og-btn.is-ghost.is-sm` | gear icon, label "Team assistant settings" | none | `openProjectSettings(project.id, PROJECT_SETTINGS_SECTIONS.teamAssistant)`; test id `team-assistant-settings`. Exists, `:126-132`. |
| Hint line | `.og-hint` | board: "You approve every change before it is made. Asking uses your plan." | "A session is open, so this goes to it." while an Architect session is open | Code today: "You approve every change. {cost}" (`:196-198`). Keep the code's strings (see section 6). |
| Error | `.capability-warn` | `form.error` | role=alert, `team-ask-error` | Exists. |
| Open org change pointer | existing | `OrgChangePointer` | shown while an Architect session is open | "Not designed: keep, place it directly under the hint line." |

### Notice row (`.og-notice`)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Text | `.og-notice` | the hint "Click a role to edit. Drag its bottom handle to change who it reports to." (`HINT_TEXT`, `lib/teamNotices.ts:99`), or the latest change, or an error | one line, ellipsis | `team-notice-row`, `team-notice-text`; the full text is in the `title` |
| Got it | `.og-btn.is-ghost.is-sm` | "Got it" | only with the hint | Writes `orgai.teamHintSeen` (`TeamView.tsx:1036`). `team-hint-dismiss`. |
| Undo and other actions | same | "Undo", "Manage templates", "Open session", "Review import" | per notice | `team-notice-undo`, `template-manage`. Undo runs `editUndo.current` (`:1025-1029`). |
| +N | `.og-btn.is-ghost.is-sm` | waiting messages | only when more are queued | `team-notice-waiting`. Exists. |
| Dismiss | `.og-btn.is-ghost.is-sm` | "×" with label "Dismiss notice" | only when dismissible | `team-notice-dismiss`. |

### Side panel (`.og-dock`)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Panel switch | `.og-seg` | "Role", "Catalog" | `is-active`; `role="group"` label "Panel shows" | Today a `Tabs` with test ids `team-panel-tab-role`, `team-panel-tab-catalog` (`TeamView.tsx:131-134`). Selecting a role on the chart switches to Role (`selectRole` then `setPanelTab('role')`). Opens on Role when a role is selected, else Catalog (`:315`). Keep the tab semantics (`role=tablist`) with the segmented look. |
| Hide panel | `.og-btn.is-ghost.is-sm` | "Hide panel" | none | `SidePanel` open state (`panelOpen`, `:313`). The railed state keeps today's behaviour ("Not designed: keep"). |
| Role body | see `TeamRole.md` | | | `RoleInspector` replaced |
| No role selected | `.og-empty` | "No role selected" / "Select a role on the chart to edit what it can use." | | `team-no-role`. Exists, `:1243`. One muted line (SPEC section 3), not an `EmptyState`. |
| Catalog body | `.og-card` sections | see "Catalog panel" below | | `TeamCatalog` |

### Catalog panel (`TeamCatalog`)

`TeamCatalog.tsx` renders `SkillsSection`, `McpSection`, `PluginsSection` in that order. The board draws them as three cards (Skills, Tools and services, Plugins). Inside the 448 px dock they stack in one column; on the standalone sheet they sit in a 4 + 4 + 4 grid. Each is a `.og-card` with a title row (title, count, at most one control).

| Card | Controls (exact labels) | Code |
| --- | --- | --- |
| Skills (count) | "Ask the Skills helper"; "Add a skill ▾" menu with Add from library, New skill, Import skills, Manage library; hint "Instructions agents load when a task matches. You choose which roles may load each."; each skill row: switch "Enable {name}", name, "Used by {roles}" or "Used by no role yet", provenance tag (Your library, This project), "Change roles", "Edit", ⋯ menu (Promote to library, Duplicate, Export…, Delete skill...); a "No role can load this" tag with "Choose roles"; disclosure "Suggestions from past runs" (text "Not run yet. Use Evaluate skills to check this project.", rows with Show instructions, Apply, Dismiss); "Evaluate skills" with hint "Evaluate may use up to 20k tokens to suggest skills." | `components/skills/SkillsSection.tsx`, `SkillEvaluationPanel.tsx`, `SkillRoleAccess.tsx`, `AddSkillFromLibraryDialog.tsx` |
| Tools and services (count) | "Add a connection"; hint "Services your agents can reach, like Slack or Gmail, plus custom servers."; groups Connected services, Custom servers you added, Only in this project; rows with switch "Available to agents" or "Enable {name}", name, "Used by {roles}", status or provenance, "Change roles", "Test" or "Authorize", "Use in this project", ⋯ menus (Open in Connectors, Unlink...; Edit, Duplicate, Add to library, Remove server...); footer "Sign-in and tokens are managed in App settings." with link "Open Connectors" | `components/mcp/McpSection.tsx`, `components/connectors/*` |
| Plugins (count) | "Add plugin folder"; rows with switch "Enable {name}", folder path, "Remove" (danger) | `components/mcp/PluginsSection.tsx` |

Exact items: `TeamCatalog.html` and `../source/p-team.mjs:71-95`. Row menus are drawn open in the card "Row menus".

### Menus and dialogs (`TeamMenus`)

The board lists every menu, popover, dialog and notice a Team control opens. All exist today; this build restyles them to `.og-menu`, `.og-card` dialogs (`.og-dialog`) and `.og-notice`.

| Item | Exact contents | Code today |
| --- | --- | --- |
| Theme menu | Org chart (on); disabled line "Pocket Office and Factory floor show a running team." | `TeamHeader.tsx:117-141` |
| Layout menu | Top to bottom (on), Left to right, divider, Arrange automatically | `TeamHeader.tsx:13-91` |
| Start from menu | Use a template... (2 saved), Import agent files... (2 found), Redesign with the Architect.., divider, Save as template... | `StartFromMenu.tsx` |
| Role menu (right click, Shift+F10) | Edit role, Add a report, Duplicate role, divider, Remove role (danger); Duplicate and Remove disabled on the root with a reason | `TeamView.tsx:746-785` |
| Team files card | "OrgAI keeps this team as plain files in .orgai/ so it can be reviewed and shared."; state tags; "3 files are not in git yet."; Commit team files, Review changes, Turn team files on | `TeamFilesChip.tsx`, `TeamFilesCard.tsx` |
| Add a role dialog | Name, Reports to (hint "Orchestrator will be able to delegate to it."), Cancel, Add role. "Add group" opens the same popover as "Add a group lead". | `AddRolePopover.tsx` |
| Redesign with the Architect | "What should change" textarea, Cancel, "Start the Architect" | `ArchitectDialog.tsx` |
| Add a skill to {role} | "Only this role gets what you add."; segmented This project, Your library, On this computer, Found in this repo, New skill; rows with "Add to {role}"; Close | `CapabilityChooser.tsx:318-319` |
| Team files: changes to review | rows with Changed / New and Role / Skill tags, "Show new prompt", "Show skill text"; Approve, Reject, Details, "Ask the Team assistant"; hint "Scroll to the end of the changes to approve." | `TeamFilesCard.tsx` |
| Notices | "Added Tester under Implementer." Undo; "Removed Researcher." (hint "You can undo until you change a role.") Undo; "Architect session is open. Waiting on you." Open session; "Saved the template Small product team." Manage templates; two line-style rows | `TeamView.tsx`, `lib/teamNotices.ts` |
| Engagement only | "Saves as you edit", Undo (toolbar); "Your first Architect interview was on 10 Dec.", "Read the engagement plan", "Review with the Architect" (above the chart) | `TeamProvenance.tsx` |

Not drawn today and not designed: the Chart / List / Capabilities view switch (`team-view-switch`, empty) and the Problems chip (`TeamHeader.tsx:211-213`). Keep them out of the DOM.

## 4. Interactions

| Interaction | What it does | Status |
| --- | --- | --- |
| Click a role node | `selectRole(id)`, panel switches to Role and opens | Exists, `TeamView.tsx:1140` |
| Click empty canvas | clears selection and any selected edge; clears the drop error | Exists, `:1142-1147` |
| Drag out handle onto a node | re-parent via `onConnect`; notice "{Role} now reports to {Manager}." with Undo | Exists, `:1134`, `:1235` |
| Delete / Backspace on a role or line | removes the role (confirm when it has reports) or re-parents the role to the root | Exists, `:1148`, `:596-625` |
| Enter on a focused role | edits it (focus Name in the panel); Escape in the panel returns focus to the node | Exists, `:807`, `:1239` |
| Shift+F10 / right click a node | role menu | Exists, `:1141`, `:1248` |
| Add group, Import, Theme, Layout, Start from, Team files chip, Add role | as in the context row table | Exists |
| Ask (Enter or button) | starts or feeds an Architect session via `useArchitectForm`; spends the user's plan | Exists |
| Suggestions | opens the pop-up | Changed (was the fold toggle) |
| Settings icon | opens project settings, Team assistant section | Exists |
| Got it, Undo, +N, × in the notice row | as in the table | Exists |
| Panel switch Role / Catalog | switches the body; `motion-view` fade | Exists |
| Hide panel | hides the dock | Exists |
| Skip to role panel (keyboard link) | opens the panel and focuses the selected tab | Exists, `:1059-1081` |
| Window event `TEAM_ASSISTANT_EXPAND` | today unfolds the tray's recommendations (fired by the role panel's "Ask the Team assistant", `TeamAssistantTray.tsx:101-105`) | Changed: it must open the Suggestions pop-up instead. The role panel has no such link today (`RoleCapabilities.tsx:181`), so only keep the listener. |

## 5. New functionality

| Item | What the user gets | Needs |
| --- | --- | --- |
| Suggestions pop-up with merged flow | One button instead of two; free check by default | Renderer only if the AI path keeps `capabilities:recommend`; see `TeamAssistant.md` section 5 |
| Slim bar replaces the tray | Less chrome | Renderer only |
| Role panel tabs and controls | see `TeamRole.md` | Mostly renderer; three items need more (folder access, connection access level, panel Undo) |
| Node card gains the chips row and a taller card | Tier, delegation and count at a glance | Renderer. Layout size constants (the 220 x 96 card box, `TeamView.tsx:137-141`, and the dagre sizes in `lib/layout`) must grow to the new node size |

CLAUDE.md rules that apply: the AI review spends (a change that can raise spend needs the Reviewer); untrusted text (suggestion reasons, commands, skill text, imported agent text) is plain text; the renderer only sees normalized events and IPC results; unknown cost is never shown as zero ("Counts toward your usage" has no figure unless one is known).

## 6. Copy

Board strings are the design's copy. Where code differs and SPEC lists no rename, the code string stays.

| Where | Board | Code today | Use |
| --- | --- | --- | --- |
| Ask hint | "You approve every change before it is made. Asking uses your plan." | "You approve every change. {cost}" (`TeamAssistantTray.tsx:196`) | code (the cost text is computed) |
| Suggestions button | "Suggestions" | "Recommend tools and skills" / "Hide recommendations" | board (the merge is SPEC 13.2) |
| Pop-up title | "Tools and skills for this team" | none | board |
| Role count | "4 roles in 1 group" | `countText` plus " in N group(s)" | code logic, board layout |
| Sub-tags in suggestions | "On this computer", "Your library", "Curated list" | `On this computer: {label}`, "Your library" (`lib/capabilities.ts:84-88`) | code |
| Runs-code tag | "Runs code on this computer" | "Runs code on this machine" (`lib/capabilities.ts:48`) | code, flagged |

All other labels on the Team boards are the source's own (SPEC 6e: "Labels are the source's own").

## 7. Motion

SPEC 14.4 "Team":

| What moves | How | Recipe |
| --- | --- | --- |
| Role panel tabs | the tab body fades in (keyed by the tab) | `motion-view` |
| Pick a model tier | the outline fades from one card to the other | `selection 100 ms` |
| Suggestions | the pop-up rises in; a suggestion opens by height; Apply turns its row green in place | `dialog`, `motion-collapse` |
| Chart | a new role pops in; roles glide when the layout changes | `motion-pop`, `glide 260 ms` |

Menus (Theme, Layout, Start from, role menu) use `motion-pop`. Reduced motion stops all of it (SPEC 14.1). Zoom buttons ease the transform in 160 ms; drag and wheel do not (SPEC 14.4 Live).

## 8. Accessibility

- Keep today's semantics: the chart is `aria-label="Org chart"` with `aria-describedby` pointing at the sr-only description (`TeamView.tsx:1125-1153`); nodes are focusable; the skip link; `role=status` announcers (`team-announce`, `tray-announce`).
- The panel switch is a tablist with `aria-selected`; the body is a `tabpanel` labelled by the active tab (`TeamView.tsx:1217-1222`).
- The Suggestions button names its count ("Suggestions, 3 waiting"); the pop-up is `role=dialog` with a label, Escape closes it, and Escape while a check runs cancels it (`TeamAssistantTray.tsx:376-381`).
- The zoom group is `role=group` "Zoom"; the minimap is labelled "Org chart minimap".
- Icon-only buttons under 800 px keep `aria-label` (as `TeamHeader.tsx:46`, `:59`).
- A decision card never takes focus from a text field (CLAUDE.md): the Ask field keeps focus when a notice or the Team files card appears.
- Colour is never the only signal: the `▲` mark carries a title, the Team files chip carries words.
- Targets are 44 px at 760 px and below.

## 9. Tests

e2e scripts that drive this page: `e2e/team.mjs` (chart, panel, tray, capability cards; ids include `team-recommend` at `:38`, `:484`, `:749`, `:1402`, `:1458`, `team-recheck` at `:539`, `team-recommend-pane`), `e2e/org-change.mjs` (`team-assistant`, `team-start-from`, `architect-open`, `org-change-pointer`), `e2e/canvas.mjs` (`team-layout*`, `canvas-*`), `e2e/import.mjs` (`team-add-role`, `team-start-from`, `team-start-from-dot`, `team-notice-row`, `team-notice-waiting`, `team-notice-more`), `e2e/context-menus.mjs` (role menu), `e2e/team-files.mjs`, `e2e/layout.mjs:125` (asserts `.editor .frame-tray [data-testid=team-recommend]` exists), `e2e/live-changes.mjs`, `e2e/presets.mjs` (Catalog connectors), `e2e/per-project.mjs`.

Selectors to update in the same change (CLAUDE.md): `.frame-tray`, `.editor`, `.team-panel-tabs`, `aside.side-panel`, `team-recommend` and `team-recheck` (they move into the pop-up), `team-assistant-more` (removed), `team-title` (removed), and anything keyed on `.team-header`. Keep every other test id (list in sections 3 and 4).

Unit tests beside the code that stay valid: `lib/teamNotices.test.ts`, `teamPrefs.test.ts`, `teamEdits.test.ts`, `teamFiles.test.ts`, `teamFound.test.ts`, `roleOps.test.ts`, `rolePlacement.test.ts`, `capabilities.test.ts`.

## 10. Done when

- [ ] Layout matches `../screens/Team.dark.jpg` and `.light.jpg` at 1440 px and 760 px.
- [ ] The three role tab states match `Team.tab-model`, `Team.tab-access`, `Team.tab-team`.
- [ ] Catalog matches `TeamCatalog`, menus match `TeamMenus` (every item in section 3 present).
- [ ] The context row holds every control of `TeamHeader`; there is no second `h1`.
- [ ] The Team assistant is one slim bar; no tray head, no "Recommend tools and skills" or "Re-check setup" buttons on the page.
- [ ] Chart, drag to re-parent, keyboard, undo and notice behaviour are unchanged.
- [ ] Nothing from the old page remains (section 1 deletions).
- [ ] `npm run typecheck`, unit suite, and `e2e/team.mjs`, `org-change.mjs`, `canvas.mjs`, `import.mjs`, `context-menus.mjs`, `layout.mjs` pass with updated selectors.

## 11. Not designed or not verified

Not designed: keep today's behaviour and place in the nearest group.

- Narrow-window rail and collapsed panel states of `SidePanel` (`components/layout/SidePanel.tsx`).
- The Team files approval card position (`TeamFilesCard`, shown above the assistant today, `TeamView.tsx:1174-1185`); place it between the chart and the slim bar. It can hide the assistant slot behind "Ask the Team assistant" (`assistantShown`); keep the toggle.
- `TeamProvenance` and `LiveChangeNote surface="orgChart"` inside the canvas.
- Role context menu icons, the remove confirm dialog (`removeConfirmText`), the rename-failure notice (`team-rename-note`).
- Import banner memory and the dot logic (`BannerMemory`).
- Loading, empty and error states of the Catalog sections.
- Light-theme screens exist only for `Team`, `TeamCatalog`, `TeamMenus`, not for the three tab states.

Owner decisions and open items:

- Tier names. The board says Fast / Standard / Advanced / Most capable. The shared labels in `src/shared/types.ts:84-89` are Top / Deep / Everyday / Fast. The renderer already shows the board names in the Team editor, import and kit through `lib/tierWords.ts` (comment: "UI overhaul, owner decision 8"; stored values `fast`, `everyday`, `deep`, `top` unchanged). Other places still use the shared labels (for example `lib/assistantModels.test.ts:68` expects "Top tier", "Deep tier"). Owner to confirm the plain names everywhere, or only on Team.
- The Suggestions default (quick check) is SPEC section 9 item 10, approved with the canvas on 2026-12-11.
- Role panel Remove in the ⋯ menu is SPEC section 9 item 14, approved with the canvas on 2026-12-11.
- Node size change affects layout constants (not read in detail; unverified which files hold them besides `TeamView.tsx:137-141`).
- Light screens of the tab states, the exact `.og-menu` behaviour with keyboard (roving focus), and that all row menus in the Catalog keep their current items were not checked against code line by line.
