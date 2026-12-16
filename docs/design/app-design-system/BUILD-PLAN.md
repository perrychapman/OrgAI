# Build plan: what is built first and what runs in parallel

Part of the build package; start at [README.md](README.md). This plan splits the rebuild into streams that each own a
set of files, so several agents can work at once without touching the same file. OrgAI's own team builds it:
[ORGAI.md](ORGAI.md) says which role takes which stream, how to start each run and what the gate is, and
[STATUS.md](STATUS.md) says what has landed.

**The rebuild replaces the existing UI.** Each stream deletes what it replaces in the same change
([CSS-MIGRATION.md](CSS-MIGRATION.md)). No stream leaves an old layout beside a new one.

## 1. The shape of the work

Three waves. Inside a wave, every stream listed as parallel can run at the same time.

```mermaid
graph LR
  F1[F1 Tokens] --> F2[F2 Primitives]
  F1 --> F3[F3 Chart kit]
  F1 --> F4[F4 Motion]
  F5[F5 Contracts]
  F2 --> F6[F6 Shell]
  F2 --> F7[F7 Message box and selectors]
  F2 --> F8[F8 Settings frame]
  F6 --> P[Wave 1: page streams P1 to P16]
  F3 --> P
  F4 --> P
  F7 --> P
  F8 --> P
  F5 -. item by item .-> P
  P --> C[Wave 2: close-out]
```

| Wave | Streams | Agents at once |
| --- | --- | --- |
| 0. Foundation | F1 alone, then F2, F3, F4 and F5 together, then F6, F7 and F8 together | 1, then 4, then 3 (F5 may still be running) |
| 1. Pages | P1 to P16, each as soon as its "needs" column is met | up to 16 |
| 2. Close-out | C1 to C3 | 1 to 3 |

## 2. Rules that keep parallel work safe

1. **One owner per file.** A stream edits only the paths in its "Owns" column. If it needs a change in a file another
   stream owns (a primitive, a chart part, the shell, a shared type), it asks that stream's owner or files an issue. It
   does not edit the file.
2. **Hot files take one claim at a time** (`CLAUDE.md`): `src/shared/types.ts`, `src/main/ipc.ts`, `runManager.ts`,
   `src/preload/index.ts`, `defaults.ts`, `.orgai/ARCHITECTURE.md`, `CLAUDE.md`, `package.json`. Only **F5 Contracts**
   and the close-out touch them, plus F1 to F4 for the one section of `.orgai/ARCHITECTURE.md` that describes what each
   changed ([ORGAI.md](ORGAI.md) section 6). A page stream records its work in `impl/<stream id>.md` instead. A page stream that needs a new type or channel waits for its item in
   [NEW-FUNCTIONALITY.md](NEW-FUNCTIONALITY.md) to land.
3. **Claim before you start** as `CONTRIBUTING.md` "Work tracking" says: one issue per stream, the
   `status: in progress` label, an `orgai-claim` comment, a heartbeat at milestones.
4. **One branch per stream, cut from `dev`.** Keep changes small and merge often. Rebase on `dev` before each merge.
   A red `dev` is fixed before anything else lands on it.
5. **The gate for every merge** (`CLAUDE.md` "Workflow"): `npm run typecheck`, the whole unit suite, the build, the
   e2e scripts in the stream's "Run" column, and the Reviewer where the stream is marked **Reviewer**.
6. **Selectors move with the page.** A stream updates the e2e scripts for its page in the same change. When a stream
   adds a folder or moves a file, it adds the matching rule to `scripts/e2e-select.mjs` (a path no rule matches runs
   the whole chain, which is safe but slow).
7. **Delete as you land.** The stream that removes the last use of an old stylesheet, class or component deletes it,
   and shows the grep check from [CSS-MIGRATION.md](CSS-MIGRATION.md) in its report.
8. **Two pages never disagree.** Dashboards (P1, P2) take their figures and charts only from F3. If a chart part is
   missing something, F3 adds it.
9. **A page lands whole.** No page is merged half old and half new. If a page is too large for one change, land it
   behind its own route or component boundary and switch over in one commit.

## 3. Wave 0: foundation

| Stream | Builds | Owns | Needs | Spec | Run |
| --- | --- | --- | --- | --- | --- |
| **F1 Tokens** | The chart series colours, `--tile`, `--chart-gap`, any token [FOUNDATIONS.md](FOUNDATIONS.md) marks new or changed; updates the tests that pin token values | `src/renderer/src/styles/tokens.css` and its tests | nothing | FOUNDATIONS.md section 1, SPEC.md section 10 | unit suite; `layout`, `canvas` |
| **F2 Primitives** | Every shared primitive in [FOUNDATIONS.md](FOUNDATIONS.md) section 2: about 25 restyled and 20 new, with unit tests. New shared classes use the `ui-` prefix; classes the existing primitives already use (`.btn`, `.dialog`, `.checkbox`, `.seg-item`) keep their names, because 31 e2e scripts select `.btn` | `src/renderer/src/components/ui/*`, `components/layout/ResizeHandle.tsx`, a new `styles/kit/` folder that replaces `styles/ui.css` and `styles/controls.css`, `styles/global.css` | F1 | FOUNDATIONS.md sections 2 and 3, [pages/System.md](pages/System.md) | unit suite; the smoke set (`layout`, `runs`, `cli-readonly`); `context-menus` |
| **F3 Chart kit** | StatTile, Sparkline, Columns, RankedBars, Meter, ActivityGrid, OutcomeStrip, ChartLegend, ChartTooltip, the hero tile, the lanes; one cost formatter | new `src/renderer/src/components/charts/*` with its own `charts.css` (classes prefixed `chart-`), `lib/usageCharts.ts`, the shared cost formatter in `src/shared/view/` | F1 | [pages/Charts.md](pages/Charts.md), SPEC.md sections 4 and 5 | unit suite; `usage`, `usage-app`, `dashboard` |
| **F4 Motion** | The recipes [MOTION.md](MOTION.md) marks new or changed; nothing that already exists is rewritten | `styles/motion.css`, the motion hooks in `lib/` | F1 | MOTION.md | unit suite; `motion` |
| **F5 Contracts** | Every item in [NEW-FUNCTIONALITY.md](NEW-FUNCTIONALITY.md) that needs shared types, IPC, the preload or main-process work, one item at a time, each with unit tests | the hot files, `src/shared/*`, `src/main/*`, `src/preload/*` | nothing; runs beside F2 to F4 | NEW-FUNCTIONALITY.md | unit suite; the whole e2e chain runs in CI for these paths. **Reviewer** for anything that can raise spend |
| **F6 Shell** | The sidebar (two groups, sessions under a project, drag to reorder), the top bar with back and forward, project tabs, the context row, the account row | `src/renderer/src/App.tsx`, `components/Sidebar.tsx`, `components/layout/AppBanners.tsx`, `BrandLockup.tsx`, `CommandPalette.tsx`, `SaveIndicator.tsx`, `lib/clientGroups.ts`, new `lib/navHistory.ts` and `lib/sidebarOrder.ts`, `styles/shell.css`, `banners.css`, `palette.css`, `menu.css` | F2. Renderer only: it needs nothing from F5. It also gives pages a frame without project tabs, which Chat and the helpers use | [pages/Shell.md](pages/Shell.md), SPEC.md section 2 | `layout`, `menu`, `dashboard`, `context-menus` |
| **F7 Message box and selectors** | The message box with its selector row (model, permissions, effort and the rest), the selector menu, the compact form for the run side panel, the banner form for New run | `components/Composer.tsx`, `components/LiveModelSwitch.tsx`, `components/runSettings/*`, `styles/run-settings.css`, `styles/live-model-switch.css` | F2 | FOUNDATIONS.md (selector, chat box, selector banner), [pages/Chat.md](pages/Chat.md), [pages/NewRun.md](pages/NewRun.md), [pages/Live.md](pages/Live.md) | `run-start`, `model-switch`, `assistants`, `runs` |
| **F8 Settings frame** | The frame both settings areas share: nav card, pane, search, setting rows, tile galleries, the "Saved" note | `views/AppSettingsView.tsx`, `views/SettingsView.tsx`, `lib/settingsMenu.ts`, the frame rules of `styles/settings.css` | F2 | [pages/Settings.md](pages/Settings.md) (the frame part), [pages/ProjectSettings.md](pages/ProjectSettings.md) (the frame part) | `layout`, `connections`, `permissions`, `per-project` |

F2 is the long pole of this wave. It can be split between two agents by primitive family (controls and menus; cards,
rows and tables) as long as each file has one owner.

## 4. Wave 1: pages

Every stream here can run at the same time as every other, once the streams in its "Needs" column have landed.

| Stream | Pages (spec) | Owns | Needs | Run |
| --- | --- | --- | --- | --- |
| **P1 Home and project homes** | [Main](pages/Main.md), [Project](pages/Project.md), [Engagement](pages/Engagement.md) | `views/DashboardView.tsx`, `components/dashboard/*` except the New project form and dialog, `components/home/*`, `views/ProjectHomeView.tsx`, `styles/dashboard*.css`, `styles/home.css`, `lib/dashboard*.ts` | F3, F6, F7. **Reviewer**: Start run from a project home starts at once (SPEC.md section 9) | `dashboard`, `per-project`, `engagement`, `engagement2`, `maintenance` |
| **P2 Usage and Trends** | [Usage](pages/Usage.md), [Trends](pages/Trends.md) | `views/UsageView.tsx`, `components/usage/*`, `components/UsageTrends.tsx`, `components/UsageMeter.tsx`, `styles/usage*.css`, `styles/history-trends.css`, `lib/usage*.ts`, `lib/trends.ts` | F3, F6 | `usage`, `usage-app` |
| **P3 Needs you** | [Inbox](pages/Inbox.md) | `views/InboxView.tsx`, `components/inbox/*`, `styles/inbox.css`, `lib/inbox*`, and the decision cards: `DecisionCard.tsx`, `PermissionCard.tsx`, `QuestionCard.tsx`, `RuleRequestCard.tsx`, `MergeReviewCard.tsx`, `ProposalCard.tsx`, `McpInstallCard.tsx`, `components/proposals/*`, `styles/cards.css`, `styles/proposals.css`, `styles/mcp-install.css`. P3 also splits each card into its answer logic and its body, so the page, the run view and Chat draw the same card | F2, F6 | `dashboard`, `runs`, `proposals`, `permissions`, `folder-trust` |
| **P4 Chat and helpers** | [Chat](pages/Chat.md), [Helpers](pages/Helpers.md) | `components/assistants/*`, a new view for the one-screen Chat, `styles/assistants.css`, `lib/assistant*.ts` | F6, F7, and F5 item A1 for the selectors before the first message | `assistants`, `self-help`, `model-switch` |
| **P5 Schedules** | [Schedules](pages/Schedules.md) | `views/SchedulesView.tsx`, `components/schedules/*`, `styles/schedules.css` | F2, F3 (outcome strip), F6, and F5 items A3 and A4 for the draft and "Uses". Stops using `--chart-s6` (`lib/schedulesBoard.ts:191`) | `schedules` |
| **P6 To-dos** | [Todos](pages/Todos.md) | `views/TodosView.tsx`, `components/todos/*`, `styles/todos.css`, `store/todosStore.ts` | F2, F6, and F5 items A5 to A7 for the draft, the origin and suggestions | `todos`, `todos-edge` |
| **P7 History** | [History](pages/History.md) | `components/RunHistory.tsx`, `components/history/*`, `styles/history.css` | F2, F6 | `runs`, `schedules` |
| **P8 Files** | [Files](pages/Files.md); the viewers and the bar of [FileSheet](pages/FileSheet.md) sections 3.3, 3.4 and 5.2 | `views/OutputsView.tsx`, `components/outputs/*` except `pane/*`, `FileCard.tsx`, `useOutputAnnouncements.ts` and `revealOutputsTab.ts` (P16), `styles/outputs*.css`, `lib/output*.ts` except `lib/outputPane.ts` (P16) | F2, F6. The PDF view waits for F5 item A13 and Word page setup for A14; the rest does not | `outputs`, `outputs-versions`, `outputs-notes`, `outputs-slides` |
| **P9 Knowledge** | [Knowledge](pages/Knowledge.md) | `views/KnowledgeView.tsx`, `components/knowledge/*`, `styles/knowledge*.css`, `lib/knowledge*.ts` | F2, F6 | `knowledge`, `knowledge-graph`, `knowledge-run`, `context-menus` |
| **P10 Team** | [Team](pages/Team.md), [TeamRole](pages/TeamRole.md), [TeamAssistant](pages/TeamAssistant.md) | `views/TeamView.tsx`, `components/team/*`, `RoleInspector.tsx`, `RoleModelPicker.tsx`, `RoleNode.tsx`, `components/import/*`, `styles/team*.css`, `styles/roleEditor.css`, `styles/editor.css`, `styles/import.css` | F2, F6. **Reviewer** if the default check of the Team assistant changes what spends | `team`, `org-change`, `multi-provider`, `live-changes`, `import`, `team-files` |
| **P11 New run and New project** | [NewRun](pages/NewRun.md), [NewProject](pages/NewProject.md) | `components/NewRunPage.tsx`, `components/newRun/*`, `styles/new-run.css`, `components/dashboard/NewProjectForm.tsx`, `components/dashboard/NewProjectDialog.tsx`, `styles/onboarding.css` | F6, F7 | `run-start`, `dashboard`, `per-project`, `runs`, `layout`, `engagement`, `engagement2`, `clone-start`, `import`, `team-files`, `project-connection` |
| **P12 Run view** | [Live](pages/Live.md), [RunTabs](pages/RunTabs.md) | `views/LiveRunView.tsx`, `RunTabs.tsx`, `RunActions.tsx`, `RunDetailTabs.tsx`, `RunMeta.tsx`, `RunLabel.tsx`, `TranscriptPanel.tsx`, `UsagePanel.tsx`, `AgentNode.tsx`, `DoneGroupNode.tsx`, `FinishedList.tsx`, `DecisionTray.tsx`, `components/layout/CanvasFrame.tsx`, `components/layout/SidePanel.tsx`, `components/canvas/*` except the scenes, `lib/layout.ts`, `styles/run.css`, `run-header.css`, `run-hold.css`, `run-tabs.css`, `usage-tab.css`, `transcript.css`, `canvas-chrome.css`, `canvas-drawer.css`, `agent-focus.css`, `layout.css`, `knowledge-run.css` | F3, F4, F6, F7, P3 for the decision cards, and F5 items A2 and A9 to A12 for the parts that need them. P16 for the file sheet, the card and the peek, which P12 places | `runs`, `run-start`, `run-hold`, `canvas-drawer`, `model-switch`, `org-change`, `menu`, `usage`, `canvas`, `transcript-media`, `motion`, `live-changes` |
| **P13 App settings** | [Settings](pages/Settings.md) | the app panes' section components in `components/settings/*`, `components/connectors/*`, `components/mcp/*`, `components/skills/*`, `components/templates/*`, `components/kit/*`, `components/updates/*`, `styles/connectors.css`, `styles/mcp.css`, `styles/mcp-library.css`, `styles/skill-library.css`, `styles/kit.css`, `styles/updates.css`, `styles/model-prices.css`, `styles/canvas-settings.css` | F8 | `connectors`, `skills`, `presets`, `updates`, `secrets-notices`, `install-row`, `canvas`, `per-project`, `self-help` |
| **P14 AI providers** | [Providers](pages/Providers.md) | `components/connections/*` except `ProjectConnection.tsx`, `components/ProviderAuthPicker.tsx`, `styles/connections.css`, `lib/proxy*.ts` | F8 | `connections`, `multi-provider`, `project-connection` |
| **P15 Project settings** | [ProjectSettings](pages/ProjectSettings.md) | `components/settings/ProjectSettingsPanes.tsx` and the project section components, `components/limits/*`, `components/PermissionRulesPanel.tsx`, `components/connections/ProjectConnection.tsx`, `components/Remap*.tsx`, `components/FolderTrustNotice.tsx`, `styles/project-connection.css`, `styles/permissions.css` | F8, and F5 item A8. **Reviewer** for limits, the test gate and permission changes | `per-project`, `project-connection`, `permissions`, `maintenance`, `folder-trust`, `team-files`, `usage`, `engagement`, `engagement2` |
| **P16 File sheet** | [FileSheet](pages/FileSheet.md) | `components/outputs/pane/*`, new `components/outputs/FileCard.tsx`, `components/outputs/useOutputAnnouncements.ts`, `components/outputs/revealOutputsTab.ts`, `lib/outputPane.ts`, `styles/output-pane.css`, `styles/output-marks.css`, `styles/output-ink.css` | F2, F4, and P8 for the viewers and the compact bar. Added 2026-12-12 | `outputs`, `outputs-notes`, `outputs-slides`, `runs`; `outputs-pane` by hand (it is not in the free chain) |

### Where two streams meet

| Shared thing | Owner | Users | How they stay apart |
| --- | --- | --- | --- |
| Decision cards (permission, question, rule request, merge review, proposal) | P3 | P12 (the run view's tray) | P3 restyles the cards first. P12 places them and does not edit them. |
| The file sheet, the file card and the peek | P16 | P12 (the run view) | P16 ships the components. P12 mounts the sheet in the stage overlay, puts the card in the conversation, removes the Files button from the canvas toolbar and makes the canvas give room. Neither edits the other's files. |
| The viewers and the bar for each kind of file | P8 | P16 | P8 ships the bar in two forms, full for the Files tab and compact for the sheet, and the Word and PDF looks. P16 passes props; it does not fork a viewer. |
| The message box and its selectors | F7 | P1 (ask box), P4, P11, P12 | F7 ships the three forms: page, banner, compact. Pages pass props; they do not fork it. |
| `components/settings/*` | P13 (app sections), P15 (project sections) | both | Split by file: [pages/Settings.md](pages/Settings.md) and [pages/ProjectSettings.md](pages/ProjectSettings.md) name each section component. The frame is F8's. |
| `components/connections/*` | P14, except `ProjectConnection.tsx` (P15) | both | Split by file. `TierEditor` and `ModelList` are P14's; P15 uses them as they are. |
| `components/dashboard/*` | P1, except the New project form and dialog (P11) | both | Split by file. |
| The run Usage tab | P12 | uses F3 | The tab is a small dashboard built only from F3's parts. |
| Chart parts on Trends | P2 | uses F3 | Same. |
| `src/renderer/src/store/*` | the stream whose page the slice serves | all | A new slice or field that crosses pages is an F5 item. |
| The Chat and helper branches of `views/LiveRunView.tsx` | P12 owns the file | P4 | P4 builds its own view and route. P12 removes the old branches once P4 has landed. Neither edits the other's view. |
| `CanvasFrame` and `SidePanel` (`components/layout/`) | P12 | P8, P9, P10 use them today | Each of P8, P9 and P10 stops using them in its own page. P12 deletes them last. |
| Shared e2e helpers: `e2e/lib.mjs`, `e2e/home-checks.mjs`, `e2e/limits-checks.mjs` | F6 for `lib.mjs`; the page whose checks a part holds | many | Small commits, one part of the file per stream, rebase before each. `lib.mjs` runs the whole chain in CI. |
| `src/shared/view/*` | F5, and F3 for the cost formatter | pages | A page stream does not add to it. |
| `--chart-s6` | F1 keeps it until P5 has stopped using it; the close-out deletes it | P5 | |
| Pocket Office and Factory Floor | nobody | P12 hosts them | Out of scope. Their styles and code are not touched. |

## 5. Wave 2: close-out

| Stream | Does | Needs |
| --- | --- | --- |
| **C1 Sweep** | Runs every grep check in [CSS-MIGRATION.md](CSS-MIGRATION.md) and deletes what is left: unused tokens, the old shared card and chip styles, dead components | every page stream |
| **C2 Whole-app check** | Every page against its screenshots in dark and light, at 1440 px and 760 px, and at the team's two sizes (1024x640, 1600x1000), with reduced motion; keyboard order on every page; the full `e2e:free` chain green in CI | C1 |
| **C3 Records** | Folds the `impl/*.md` notes into `CLAUDE.md`, `.orgai/ARCHITECTURE.md` and `docs/agent-notes/renderer.md` so they describe the new UI; proposes the updates to the team skills that describe the old one ([ORGAI.md](ORGAI.md) section 5); updates the documents built into the app's own help; marks the superseded design documents as history; refreshes the README media | C2 |

## 6. Done, for a stream

- Every page of the stream passes its spec's "Done when" list.
- The page matches its screenshots at 1440 px and 760 px, in dark and light, and holds at 1024x640 and 1600x1000.
- It uses only shared primitives and chart parts: no page-specific card, chip, button, header, figure or chart style.
- What it replaced is deleted, and the grep check proves it.
- `npm run typecheck`, the unit suite, the build and the stream's e2e scripts pass, with selectors updated in the same
  change.
- Nothing the page could do before is missing, unless its spec says so.
- The report says what was not checked.

## 7. Suggested staffing

The table counts agents. With OrgAI's team these are UI Engineers under the UI Lead, and Runtime Engineers under the
Runtime Lead for F5. [ORGAI.md](ORGAI.md) section 2 turns this table into seven runs.

| Moment | Agents | Streams |
| --- | --- | --- |
| Start | 2 | F1, F5 (item A8 first) |
| F1 merged | 4 or 5 | F2 (one or two agents), F3, F4, F5 |
| F2 merged | 3 | F6, F7, F8 |
| Foundation merged | up to 15 | P1 to P15. If fewer agents are available, start with P12 (largest), P1 and P2 (most visible), P10, then the rest |
| Pages merged | 1 to 3 | C1, C2, C3 |

P16 File sheet was added on 2026-12-12. It starts when P8 has landed, and P12 places it; if P12 lands first, the
placement is a small change in P12's files, made by P12's owner.

The page streams differ a lot in size. From the existing code: the run view (`views/LiveRunView.tsx` alone is 1,696
lines) and Team (`views/TeamView.tsx`, 1,279 lines, with 28 files in `components/team/`) are the largest; Files has the
most components (55 in `components/outputs/`); To-dos, History and New project are the smallest.

## 8. Stylesheets by stream

Every one of the 100 files in `src/renderer/src/styles/` (41,801 lines), with the stream that owns its removal or rewrite. The verdict for each file (delete, replace, keep) and the reason are in [CSS-MIGRATION.md](CSS-MIGRATION.md) section 1; this table only says who.

| Stream | Files | Lines |
| --- | --- | --- |
| **F1** | `tokens.css` (kept) | 1,504 |
| **F2** | `global.css` (kept), `ui.css`, `controls.css` | 1,804 |
| **F4** | `motion.css` (kept) | 374 |
| **F6** | `shell.css`, `banners.css`, `palette.css`, `menu.css` | 1,310 |
| **F7** | `run-settings.css`, `live-model-switch.css` | 374 |
| **F8** | `settings.css` | 1,997 |
| **P1** | `instruments.css`, `dashboard.css`, `dashboard-projects.css`, `dashboard-band.css`, `dashboard-greeting.css`, `dashboard-today.css`, `dashboard-week.css`, `dashboard-commits.css`, `dashboard-engagements.css`, `dashboard-briefing.css`, `dashboard-pulse.css`, `dashboard-pickup.css`, `dashboard-upnext.css`, `dashboard-activity.css`, `dashboard-home.css`, `dashboard-needs.css`, `home.css` | 5,088 |
| **P2** | `history-trends.css`, `usage.css`, `usage-breakdown.css`, `usage-charts.css`, `usage-donut.css`, `usage-kpi.css`, `usage-pacing.css`, `usage-runs.css`, `usage-tables.css` | 3,236 |
| **P3** | `inbox.css`, `proposals.css`, `cards.css`, `mcp-install.css` | 2,003 |
| **P4** | `assistants.css` | 220 |
| **P5** | `schedules.css` | 677 |
| **P6** | `todos.css` | 253 |
| **P7** | `history.css` | 725 |
| **P8** | `outputs.css`, `outputs-view.css`, `outputs-preview.css`, `outputs-versions.css`, `outputs-diagram.css`, `outputs-edit.css`, `outputs-notes.css`, `outputs-revise.css`, `outputs-slides.css` (kept), `outputs-compare.css`; new on dev, not in the count: `outputs-document.css`, `outputs-sheet.css`, `outputs-text.css` (638 lines, section 9) | 3,763 |
| **P9** | `knowledge.css`, `knowledge-mark.css`, `knowledge-neural.css` (kept) | 1,244 |
| **P10** | `team.css`, `teamHeader.css`, `teamStartFrom.css`, `teamFiles.css`, `teamFound.css`, `roleEditor.css`, `editor.css`, `import.css` | 3,817 |
| **P11** | `onboarding.css`, `new-run.css` | 971 |
| **P12** | `layout.css`, `usage-tab.css`, `run-tabs.css`, `knowledge-run.css`, `run.css`, `run-header.css`, `run-hold.css`, `canvas-drawer.css`, `canvas-chrome.css`, `agent-focus.css`, `transcript.css` | 5,721 |
| **P13** | `updates.css`, `model-prices.css`, `kit.css`, `canvas-settings.css`, `connectors.css`, `mcp.css`, `mcp-library.css`, `skill-library.css` | 3,315 |
| **P14** | `connections.css` | 746 |
| **P15** | `project-connection.css`, `permissions.css` | 565 |
| **P16** | `output-pane.css`, `output-marks.css`, `output-ink.css` (kept) | 696 |
| Nobody: the scenes keep their styles | `canvas.css`, `flow.css`, `office.css`, `factory.css`, `factory-chrome.css`, `factory-sample.css` | 1,398 |

Files that two streams must split:

- `layout.css`: the resizer and the "Saved" rules move to F2 first; the frame rules are P12's. Team, Files and Knowledge stop using the frame before P12 deletes it.
- `cards.css`: the decision cards are P3's; the `.banner-presence` rule moves to F2 with `Banner`.
- `permissions.css`: the Project settings pane is P15's; the permission glance used by the cards is agreed with P3.
- `settings.css`: F8 rewrites the frame rules; P13 and P15 then remove their own sections' rules.
- `connections.css`: the segmented control's rules move to F2 first; the rest is P14's.
- `editor.css` and `roleEditor.css`: the role avatar rules and `lib/roleAvatarContrast.test.ts` move to F2 with `Avatar`; the rest is P10's.
- `dashboard-projects.css`: P1's, removed after P11 has rebuilt the New project form.
- `run-settings.css` and `new-run.css`: F7 replaces the chips with the selector; P11 deletes `new-run.css` after P4 has removed its two imports.

## 9. What this plan was checked against

Paths in the "Owns" columns were read from the repository at commit `7d48c13e` (`src/renderer/src`), and the "Run"
columns from `scripts/e2e-select.mjs` at the same commit. The split has not been tried: no stream has been built.
If a path has moved, the page spec's section 1 is the place to look.

### 9.1 The code moved after the specs were written

The spec writers read the code at `7d48c13e` (the head of `main`). This package landed on `dev` at `367c2c9a`, which
was ahead of that by 44 renderer files (tests aside), 2,302 lines added and 236 removed.

**What was redone for dev.** Every `file:line` reference into `src/`, `e2e/` and `scripts/` was remapped through the
diff between the two commits: 157 references moved (for example the per-run limit in `runManager.ts` from line 6585
to 6921) and the rest were already right. A reference written as a bare `:line` after a file name was matched to the
nearest file named before it; a few of those may still point at the old line. The reference tells you what to look
for, the code tells you where it is now.

**What was not redone.** Nobody re-read the changed files against the specs. Before building, the stream named here
reads the dev version and treats what it finds as existing behaviour that must not be lost (README, "which source
wins"):

| Stream | Changed on dev since the specs | What to check |
| --- | --- | --- |
| F2 Primitives | new `components/ui/ExtLink.tsx` (27 primitives, not 26); `styles/ui.css` +17 | `ExtLink` renders a link out of the app only for an https address. Keep it and its rule. |
| P3 Needs you | `components/PermissionCard.tsx` (+64), `lib/decisionCard.ts`, `shared/view/permissionCopy.ts` (+91) | The permission card takes more of its wording from `permissionCopy.ts`. The spec's copy table may be older than the code; the code's words win. |
| P8 Files | `outputs-document.css`, `outputs-sheet.css`, `outputs-text.css` (new); `DocumentView.tsx`, `SheetView.tsx`, `TextPreview.tsx`, `OutputDetail.tsx`, `OutputPreview.tsx`, `pane/OutputPane.tsx`, `lib/previewLook.ts` (new), `lib/outputPreview.ts`, `outputs.css` +119, `output-pane.css` +48 | The "per-kind looks" of a preview (page, sheet, Markdown, code: `docs/design/outputs-viewer.md`) are newer than the Files boards. They stay. Restyle only the chrome around them. |
| P12 Run view | `components/DecisionTray.tsx`, `components/layout/CanvasFrame.tsx`, `views/LiveRunView.tsx`, `canvas-drawer.css` +39, `canvas-chrome.css` | Small changes to the decision tray and the canvas frame. |
| P13 App settings | `components/connectors/ConnectorDialog.tsx` (+222, -100), `ConnectorDetail.tsx`, `components/mcp/DeviceSignIn.tsx` (new), `McpAuth.tsx`, `TestResultPanel.tsx`, `lib/connectorFlow.ts`, `lib/connectors.ts`, `connectors.css` +117, `settings.css` +23 | Device sign-in for a connector ("Sign in with GitHub") is new. The Tools and services spec does not draw it; build it with the same dialog and step parts as the AI providers pop-ups. |
| P14 AI providers | `connections.css` +24 | Check against the pop-up spec. |
| P15 Project settings | `components/settings/PermissionModeCards.tsx`, `permissions.css` +51 | Permission mode cards changed; the code's modes and words win. |
| F5 Contracts | `src/shared/types.ts` +169, `src/shared/connectors.ts` +182 | Line references were remapped. The connector types added on dev are existing contracts; no item in NEW-FUNCTIONALITY.md Part A is about connectors. |
| F7 Message box and selectors | `lib/runSettings.ts`, `store/useAppStore.ts` +2 | Small. |
| P9 Knowledge, P10 Team | `components/knowledge/neuralEngine.ts` +4, `lib/roleCapabilities.ts` +3 | Small. |

The same applies to anything that lands on `dev` after `367c2c9a`: run
`git diff --stat 367c2c9a HEAD -- src/renderer src/shared` before starting a stream and read what changed in the files
you own.
