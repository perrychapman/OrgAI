# OrgAI UI design spec (phase 1 proposal)

Status: proposal, awaiting approval of the decisions in section 11. Findings behind it are in `ui-review.md`; the build order is in `plan.md`.

Revision 2 (UX review): section 12 supersedes earlier sections wherever they differ (tab names, the sheet and floating tray for decisions, the sidebar footer, the status vocabulary). Findings are cited as `ux-review.md` IDs (H5, M4 and so on).

Revision 3 (placement and brand): `ui-review-2.md` supersedes this file and section 12 wherever they differ. Decided there and reflected in section 9 below: one 40 px run strip replaces the run tabs plus run header; the decision tray sits under the canvas by default and beside it only at 1100 x 560 px of frame or more (replacing the 900 px rule in 12.1 and 12.7; amended in Revision 3a); the sidebar collapses to the 56 px rail below 1180 px (specified in 2.1, not yet built); the footer is one 52 px account row with a usage popover and the Settings gear; navigation tabs are underline tabs (segmented controls are for value choices only); the topbar shows the project folder name, not the path; one status carrier per level; the mock marker is a neutral MOCK tag by the wordmark. Surface steps, the gradient allow list, the accent and button text, role-avatar tint, the single `Badge`, the type scale (12 px floor, two weights) and the lockup are specified in `ui-review-2.md` section C and section 9 below.

Revision 3a (after the Phase 1-2 UX re-walk, dev 4b8b7a1): Phases 1 and 2 are built. The tray rule is amended and supersedes the 1100 x 560 figure above and the 900 px and 360 px figures in 12.1 and 12.7: the tray docks beside the stage only in a frame of at least 1500 x 560 px, 420 to 480 px wide, and sits under the stage otherwise. The stage keeps 55 percent of the frame, with one exception: while a question card with inline options is open, the stage may drop to 36 percent (at 1024x640), and fit-to-view keeps a zoom of 0.8 or more when the stage is under 300 px tall. Question options are always inline; compact Details covers helper text only. Decision chips never shrink and become numbered under 700 px of tray width (one roving Tab stop). The needs-you unit is decisions at every level ("3 decisions · 1 run"). Details: `ui-review-2.md` status block.

Related: connections, model remap, the model picker, MCP servers and plugins, and the live MCP install approval are specified in `providers-and-mcp.md`.

Goal from the user: the app should feel **modern and clean**, and controls and data that are currently poorly organized should be grouped and easy to find.

Design stance: a calm, dense-but-airy desktop tool in the vein of Linear / VS Code settings / Vercel dashboard. Neutral surfaces, one accent, status color only for status, hierarchy from type weight and spacing rather than from borders and uppercase labels.

## 1. Principles

1. **One place per setting.** Every setting has exactly one home, named by what it affects (app, project, role, run).
2. **Group by task, not by data shape.** Settings pages are sections of a few related rows; actions that change the repo or delete data live in a labeled danger zone.
3. **Decisions get room.** Anything that gates the agents (permissions, proposals, merge reviews) is a first-class, consistently styled item, never a floating panel covering the graph.
4. **State is never color alone.** Every status has an icon or shape and a text label (WCAG 1.4.1).
5. **Tokens only.** No hex, rgba, shadow or radius literal outside `tokens.css`. Both themes define every token. Components are theme-agnostic.
6. **Native where it is better.** Native `<select>`, `<input type=number>`, scrollbars stay unless a primitive is needed for a11y or styling.

## 2. Information architecture

### 2.1 Shell

```
+----------------+-------------------------------------------------------------+
| [mark] OrgAI   |  Projects / Notes API                [status] [path ⧉]  ...    |
|                |  Run | Org chart | History | Settings                          |
| ▢ Projects     +-------------------------------------------------------------+
|                |                                                             |
| PROJECTS  [+]  |                    page content                             |
|  ● Notes API   |                                                             |
|  ◐ OrgAI    2  |                                                             |
|  ○ Cybrid      |                                                             |
|                |                                                             |
| ----------     |                                                             |
| [claude] Max ▾ |                                                             |
| 5h ▮▮▯▯ 29%  ⚙ |                                                             |
+----------------+-------------------------------------------------------------+
```

- **Sidebar, 232 px, collapsible to a 56 px icon rail** (auto-collapse below 1180 px window width; toggle with `Ctrl/Cmd+B`).
  - Header: brand lockup (section 9).
  - `Projects` nav item (home grid). Under it a `Projects` section list (one label only; the duplicate `Workspaces` label goes) with a `+` icon button that opens the New project dialog. Each row: status dot (idle, running, needs you) plus name; a numeric badge shows pending approvals when above zero; tooltip shows path.
  - **`Needs you (n)` entry** (UX review `ux-review-runs.md`, "Proposed navigation model" point 4), pinned at the top of the list, shown only when n > 0. It expands to one row per waiting item across all projects: `<project> · Run R2: <short prompt>` plus the kind (permission, question, proposal, merge review). Click selects that project, opens that run and focuses its first waiting card in the in-flow tray (`jumpToDecision`). The Inbox tab of the earlier proposal is not built: this global entry plus the tray cards above each canvas cover it. Waiting work must be reachable from anywhere in one click.
  - **Project rows expand** (chevron at the row's left, `aria-expanded`) to list the project's open runs: status dot plus the first ~28 characters of the prompt, needs-you runs first, then working, then the rest. Clicking a run row selects the project and opens that run in one click (fixes R3). Clicking the project row itself opens the run that needs you, else the last viewed run; a project with no open runs opens its newest run (section 2.2). A project with open runs auto-expands; the expanded state is remembered per project.
  - **Row subtitle**: with no open runs the row shows `Last run 2h ago · Finished` (status word from the single vocabulary); with open runs the child list replaces it and the row shows text counts (`2 open`, `1 needs you`) beside the dot.
  - Footer (pinned): one **Account card** and a **Settings** icon button (gear). The card shows the provider mark, `Claude · <method>` and, on subscription auth, the *single most constrained* plan window as a 4 px bar plus percent. Clicking the card opens the **Usage popover** (all windows, reset times, as-of, `Refresh`, link to `Settings > Claude and usage`). A logged-out or error state turns the dot warning/danger and the card text says what to do (`Not logged in · Fix`), opening Settings > Claude and usage.
  - Removed from the footer: the notifications checkbox (moves to Settings > Notifications), the `Logs` button (moves to Settings > Data and about > `Open log folder`), the always-expanded usage bars.
- **Main area** is either the Projects page, a project workspace, or App Settings. App Settings is a full-width page with its own left sub-nav and a `Back` link; `Esc` returns.
- **Window title** stays the OS title bar (no custom frame in this phase; see decision D7).

### 2.2 Project workspace

Header (one row, 52 px) then a tab bar:

| Element | Content |
| --- | --- |
| Breadcrumb | `Projects / <name>` (the first part links back). |
| Working directory | Mono text, middle-truncated, with a copy icon button and tooltip of the full path. Not a pill. |
| Run status | A single `Badge` (dot + label) for the viewed run, from the single vocabulary: `Working`, `Waiting for you`, `Idle`, `Paused`, `Finished`, `Failed`. The topbar badge uses `needsYou` (project-wide: it shows `Waiting for you` when any run of the project needs the user, otherwise the viewed run's status). Outside the run header this is the only place status is repeated. |
| Tabs (Radix Tabs, underline style) | `Live` · `History` · `Org chart` · `Settings` (section 12.2 adds Org chart and Settings as separate tabs). `History` is a top-level project tab (UX review `ux-review-runs.md`, option D); the side panel no longer has a `Runs` tab. |

Rules: tabs are real `role=tablist`, arrow-key navigable, deep-linkable through the store (`projectTab`). The tab names follow the shipped app (`Live`, `Org chart & settings`); this supersedes the earlier proposal to rename them `Run` / `Org chart` / `Settings`.

**Opening a project** shows its newest run on `Live` (or `History` when the user last left it there), never the empty state. The empty state (`run-empty`) appears only for a project with no runs at all.

### 2.3 Settings structure

Two scopes, same layout: pane nav (left rail of 168 px from 640 px of container width, a horizontal tab strip above the content below that) + content column (max 720 px). Each pane starts with an h2 that reads its tab label (`--text-title-lg`, `tabIndex -1`: the focus target after a deep link); the heading order is h1 (topbar) then h2 (pane) then h3 (section) then h4 (`SettingsGroup`). A pane holds one or more sections (`SettingsSection`: h3 title in `--text-title`, hidden visually when it repeats the pane label, optional `titleId` to pin the heading id, optional one-line lead, optional actions slot, a rule and 32 px above each following section). Inside a section, `SettingsGroup` is a caption-size secondary heading above a card. Each group is a `Card` containing **setting rows**: label and one-line description on the left, control on the right (`SettingRow`). Auto-save with a header `Saved` indicator (existing behavior, now shared by both scopes).

#### Project settings (tab `Settings`)

| Section | Rows | Notes |
| --- | --- | --- |
| **General** | Name, Working directory (path field + Browse), Project brief (textarea, full width). | Brief hint: "Added to every role's system prompt." |
| **Agents and permissions** | Permission mode (select with one-line explanation per option shown below the control), Max subagent depth, Max concurrent subagents, Saved permission rules (list with Remove, empty state, Refresh icon). | Rules list uses the shared list-row pattern. |
| **Limits and usage** | Estimated-cost cap per run (number, "No cap" placeholder, unit label `USD, API-equivalent`), Stop a run above N% of the five-hour window (number with `%` suffix, `Off` placeholder), Prefer Sonnet near the Opus weekly limit (Switch; description links to the global threshold). | Replaces the inline-sentence form. |
| **Repository and parallel work** | Isolate writing reports in git worktrees (Switch), Review each report's changes before it is merged (Switch, disabled with reason when isolation is off), Runs to keep (number, `runs` suffix), Branches waiting in the repository (list + Merge/Discard/View diff; Refresh icon; empty state), Architecture document (last updated + `Review with the Architect` button). | Maintenance moves here, as the lower half of this section. The notice area (`MaintenanceResult`) is an inline `Banner` directly under the list. |
| **Provider** | Provider (read-only value `Claude`), Authentication (RadioGroup: Claude Code login / API key from environment variable; env var input appears when selected). | One row; drop the apologetic sentence. |
| **Danger zone** | `Remove OrgAI files from repository` (describes the exact files), `Delete project` (moves here from the project card menu too). | Visually separated card with danger border; both open a `ConfirmDialog`. |

Panes, in order: **General · Agents · Limits · Connection · Tools (MCP servers, then Plugins) · Maintenance**. The sub-nav selects one pane at a time (native tablist, one pane mounted). This replaces the earlier scroll-anchor model, which produced a 2,600 to 3,000 px page whose highlight lagged by a screen (`ux-review-settings.md` finding 3); the cost is that Ctrl+F only searches the open pane. Every section keeps a stable DOM id (`settings-section-*`) and deep links open the pane that holds it. Each pane stays near one screen and about 150 words at rest.

#### App settings (sidebar item `App settings`, topbar title `App settings`)

Panes: **General · Connections · MCP library · Defaults · About**. Same pane model, same `SettingsSection` tier; the topbar h1 is the page title, so there is no second title in the page. Saves drive the same topbar `SaveIndicator` as the project page.

| Page | Rows |
| --- | --- |
| **General** | Appearance in two groups. Theme: Theme (Dark / Light / System), Accent colour (preset swatches plus a seventh dashed "Custom colour" swatch that reveals a labelled Hex field and moves focus into it), Motion (System / Always reduce). Canvas: Pattern, Connection lines, Tint with the accent, Minimap. Then Notifications: one Switch row, the single source of truth. |
| **Connections** | `SettingsSection` header with "Refresh all" in the actions slot. Three provider cards, collapsed to one summary line (status chip, auth kind, N models, last updated); every card starts collapsed; a card that is not connected shows a Connect button that opens it, and a card in error or connecting state opens by itself. Open: Authentication, "Models (N)" disclosure, "Model tiers (advanced)" disclosure with Reset. Caveats sit behind "Learn more". About 80 words at rest. |
| **Defaults** | Lead "For new projects. Existing ones keep their own." Three groups: Models (orchestrator, report), Safety (permission mode, cost cap, runs to keep), Behaviour (auto-continue, max continues, isolate writers, prefer Sonnet, Opus weekly threshold in `appsettings-section-usage`). Rows take their wording from `lib/settingsCopy.ts`; rows whose label says it all have no description; number fields use the shared `ClampedNumber` (`components/settings/ClampedNumber.tsx`) like the project Limits pane. Budget: 110 visible words. |
| **About** | One card with a compact definition list: Version (with a "Mock adapter" badge when available), Platform, Data folder and Logs folder (path, Copy, Open). About 30 words. |

Rows: label and a one-line description (15 words at most, no internal tool names) on the left, the control on the right at a fixed width (number 120 px, select or segmented 240 px, full width only for paths and textareas), a hairline between rows, 56 px minimum height. Select rows keep label left and control right down to a 420 px column; the permission-mode row shows the selected mode's sentence as its description. A row's description has an id derived from the row id (`settingDescId`) that the control references with aria-describedby. Long rationale goes behind a native "Learn more" disclosure on the row. Settings that exist in both scopes (permission mode, cost cap, runs to keep, isolate, auto-continue, max continues, prefer Sonnet, Opus threshold) take their wording from the shared table `lib/settingsCopy.ts` and use the same labels and descriptions; app-level rows are prefixed by the page title "Defaults for new projects" instead of re-labelling each field.

### 2.4 Projects page

- Page header: title `Projects`, search field (when more than 6 projects), primary `New project` button.
- **Grid of project cards** (min 280 px). Card anatomy: name (title-sm), mono path (middle-truncated), role avatar stack (max 5 + `+n`, derived foreground), and a status row: run status badge (`Working`, `Needs you`, `Setup pending`, or `Last run 2h ago`), role count. The whole card is a link (`<a>`/`button` with focus ring); the overflow `⋯` menu (Radix DropdownMenu) holds `Open`, `Open folder`, `Delete project…` (confirm dialog).
- **Empty state**: brand mark (48 px, monochrome), `Start with a project`, two sentences, primary `New project` and secondary `Open existing repository` (both open the dialog preselecting the mode).
- **New project dialog** (md, 560 px): step 1 chooses `New idea` or `Existing repository` as two large selectable option cards (RadioGroup); step 2 is the form. Field order is the same in both modes: Folder (with Browse), Name (auto-filled from the folder), then the mode-specific textarea (`What do you want to build?` / `Anything the Architect should know? (optional)`). `Skip AI setup` becomes an `Advanced` disclosure containing a Switch. Primary action `Create and start setup` (or `Create project` when skipping). Errors render in a `Banner` above the footer.

### 2.5 Run tab layout

```
+--------------------------------------------------------------+------------------+
| RUN TABS [● R1 Add auth…] [◐ R2 Fix hea… Waiting] [+2] [+]   | Run panel       |
| RUN HEADER R1 [Working] "Add auth with OAuth…" · 10:42 · $0.42 | Transcript |Plan |
|          [Fit] [Interrupt] [End session] [Plan]             | Logs             |
+--------------------------------------------------------------+                  |
|                                                              |                  |
|                 React Flow canvas                            | agent identity   |
|                                                              | stat chips       |
|   (controls bottom-left: zoom, fit, fold finished, legend)   | transcript       |
|                                                              |                  |
+--------------------------------------------------------------+                  |
| COMPOSER  [Replying to Orchestrator ▾]                       |                  |
| [ textarea.......................................... ] [Send]|                  |
+--------------------------------------------------------------+------------------+
```

- **Run bar** replaces the floating run strip and canvas toolbar. It sits in normal flow above the canvas (nothing floats over the canvas) and has two rows. It implements the "Run tabs" recommendation of `ux-review-runs.md` (B + C + D, dropdown retired), which fixes R1, R2 and R3 of that review.
  - **Row 1, run tabs** (32 px; `.run-tabs` is the bar, `[data-testid=run-tabs]`, `.run-tablist` inside it is the `role=tablist`, `aria-label="Open runs"`, and each tab sits in a `.run-tab-wrap` carrying `data-run=<newest member's run id>` and `data-chain=<chain key>`). **One tab per session chain** (a chain is the runs sharing a session, section 2.6; a run never continued is a chain of one; the chain key is its oldest member's id, `lib/runChains.ts` `chainKeyOf`, stable across continues). Each tab (`.run-tab`, `role=tab`, `aria-selected`) is, left to right: status dot (colour plus the status word in `aria-label`, from the **newest** member), the tag of the **first** member (run index `R1`, `R2`, ... numbered per project in start order, stable for the life of the project, mono), the first member's title (`RunSummary.title`, else the first ~24 characters of its prompt; ellipsis; full text in `title`), then **at most one trailing badge** by priority: `Waiting for you` (warning), draft dot (the composer holds unsent text), unread link badge (cross-run message, below). An `x` shows only on ended tabs (Finished, Stopped, Failed); a running tab cannot be closed from the tab.
    - **Chain rules**: opening any member (History, a link, `Open run`, a run window, a Needs-you item) selects the chain's tab and scrolls the merged feed to that member's divider; it never adds a second tab. Continuing keeps the same tab selected (no tab is added or moved); from then on Send, `Interrupt` and `End session` target the newest member's run id. Hiding a tab hides the whole chain. The window title and notifications name the chain by its first member (`R1: Add auth - OrgAI`).
    - **Restore**: the open chain tabs are remembered per project (by chain key, in the store's persisted state) and restored on relaunch in the same order; the selected tab is the last viewed one, unless a run in the project needs you, which wins (the first open decision's run, as today). A remembered chain whose runs are gone from History is dropped silently.
    - Keyboard: roving tabindex (only the selected tab is in the tab order); `ArrowLeft`/`ArrowRight` move focus between tabs and wrap, `Home`/`End` jump to first/last, `Enter`/`Space` activate, `Delete` or `Ctrl+W` hides an ended tab (no-op with a status message on a running one), `Ctrl+T` opens New run. Hide removes the tab only; the chain stays in History and in the sidebar until finished.
    - Overflow: tabs never scroll horizontally. When they do not fit (at 1024 px about 5), the rest collapse into a `+n` menu button (`.run-tab-more`, `aria-haspopup="menu"`) listing hidden runs with dot, index, prompt and badge; choosing one swaps it into the visible set. The selected tab is always visible.
    - A fixed `+` button (`.run-tab-new`, `aria-label="New run"`) ends the row and opens the **New run draft page**. The page is a blank tab, `R<next>` labelled `New run`: a centred composer, role chips (the roles that will take part), and the line `N other runs keep going` with a link for each. Start can only start a new run; no other run's toolbar, cards, nodes or transcript is on screen. The `+` tab and `Ctrl+T` are the **only** ways to start a new run from the Live tab; an ended run's composer never offers New run while it can be continued.
    - Tab context menu (`.run-tab-ctx`; right click, `ContextMenu` key or `Shift+F10`): `Hide` (disabled with a hint on a working run) and, on real runs, `Open in new window`.
    - Each tab and the window title carry the chain's first run index and title (`R2: Fix header - OrgAI`), so notifications and the OS task switcher name the conversation.
  - **Row 2, run header** (`.run-header`, 40 px), left to right: the full prompt (one line, truncated; full text in `title` and on hover), the status word (section 12.4 vocabulary through `lib/runStatus.ts`; see Status words below), start time (relative, absolute in tooltip), cost (API-equivalent tooltip), the run index (`R2`) and the `Setup session` badge; then the canvas actions: `Fit view` (icon), `Interrupt turn` (secondary), `End session` (danger-ghost) while the session is open, and the plan pill. Rare actions (fold finished, retrospective) go in the `⋯` menu. A continued chain has no `continued` badge or back link; it is one tab and one feed.
  - **Status words** (ux-review-continue H4, M1): an ended run reads `Stopped` when the user ended it with `End session` (`RunSummary.endedBy: 'user'`) and `Ended when OrgAI closed` when OrgAI quit or crashed while it was live (`endedBy: 'app'`; older records `endedWithApp`), in the Stopped tone. The word comes from the summary alone (`runStatus` / `statusLabel` with `endedBy`), never from agent labels, and is the same on the tab dot label, the run header, the sidebar row, History, the Needs-you list and the window title. A Finished run ended on its own.
  - **Finished run** (any ended status on the chain's newest member; `lib/runChains.ts` `endedComposerCopy`): **Continue is the default.** The composer stays in place and reads like a live run; Send continues the chain with its memory. There is no segmented control and no `New run` button here (New run is the `+` tab and `Ctrl+T`). Copy by case, exact:
    - Ended normally or by `End session`: mode line `Session ended 12 min ago. Send to continue with its memory.` (relative time from the last activity, `relativeTime`), placeholder `Message the orchestrator`, primary `Send`.
    - Cut by OrgAI closing (`endedBy: 'app'`): the same mode line, plus a notice row above the field (`[data-testid=composer-cut-notice]`, plain text (not a live region), warning tone, token colours only): `OrgAI closed while this run was working. Send to pick up where it stopped.` or, when it was waiting on the user, `OrgAI closed while this run was waiting for you. Send to pick up where it stopped.`; placeholder `Pick up where it was cut off`; primary `Send`.
    - Failed: mode line `This run failed: <reason>. Send to try again with its memory.` (reason on one line, at most 160 characters; without a reason `This run failed. Send to try again with its memory.`); placeholder `Message the orchestrator`; primary `Send`.
    - No saved session (not continuable): mode line `This run cannot be continued (no saved session).`; placeholder `Describe the task`; the primary reads `Start` and starts a new run (the only case where this composer starts one).
    - Paused (usage limit, auto-resume): the pause banner above the composer is unchanged.
    - Older chain members never show a composer of their own: the chain tab always targets the newest member. A run window or deep link that opens an older member directly shows, in the composer slot, `This conversation continues in <newest title>` with one secondary button `Go to latest` (`[data-testid=go-to-latest]`) that selects the chain tab at the newest member and moves focus to its composer.
    - `Org retrospective` stays in `⋯`, offered once per chain, on the newest member.
  - **Merged feed** (Transcript tab and the conversation layout): one feed per chain, every member's entries oldest first. Where a member starts there is one divider row (`[data-testid=chain-divider]`, `data-run=<member id>`): centred, muted text (`--text-muted`, caption size), hairline rules either side, no icon, not focusable, `continuationDivider` copy: `Continued 3 min later` (gap from the earlier member's last activity: `right away`, `N min later`, `N h later`, `N d later`) or `Continued after OrgAI closed` when the earlier member was cut by OrgAI; the exact start time is the row's tooltip (`Continued <local date and time>`). The adapters' harness row `Continued from run <id>` is hidden in the merged feed (the divider replaces it). Selecting a node filters the feed to that agent as before; dividers stay visible between members. New entries append to the newest member; "Jump to latest" behaviour is unchanged. Bounds: only the chain's newest 10 members load at first (`CHAIN_EAGER_MEMBERS`, fetched at most 4 at a time, `CHAIN_FETCH_CONCURRENCY`); when older members are not loaded, the feed starts with one quiet ghost button `Load earlier sessions (N)` (`[data-testid=chain-load-earlier]`, keyboard reachable, loads the next 10). The merged feed keeps its newest 5000 items (`FEED_MAX_ITEMS`; the newest member's divider always stays) and then leads with a quiet caption row `N earlier entries not shown` (`[data-testid=chain-omitted]`). A failed run's composer mode line leaves the error out while the `This run failed` Banner shows it.
  - **Folding finished agents** (Hide finished agents, on by default): an agent folds once it has a parent, is settled (Finished or Failed, its worktree settled, 6 s after it ended, whatever else the run is doing; one with no end time settles at once) and nothing under it is still live. Everything hidden joins the group of its nearest agent still on the canvas, so a finished subtree is one `n done` node under that agent with an edge, never a group floating beside the root. The node's counts (`n done`, `n failed`, `n unmerged`) and cost cover the whole subtree, and its tooltip names the direct reports first. Expanding a group shows its direct reports; their own finished reports then fold into one group under each of them. Turning the switch off shows every agent; turning it on again folds everything back. Selecting a group lists every folded agent in the side panel, newest first; one that is not a direct report says which agent it ran under (`under <name>`, caption, tertiary). The fold names agents the way their nodes do: the handle (`mock-lead`), else the role name; a list row shows the role as a tertiary caption beside the handle, and the tooltip, the expand button ("Show reports under mock-lead") and the announcement ("Showing 2 agents under mock-lead") use the handle. An expanded group keeps showing the reports that had finished when it was opened; a report that finishes later folds again under that parent. UX walk: `ux-review-fold.md` (H1, H2, M1 fixed; M2-M4 and the lows open).
  - **Canvas for a chain**: the newest member's agents are live as today. Each earlier member's agents fold into one dashed group node per member labelled `Earlier: N agents` (the existing finished-group node with a dashed border), placed under the root by the tree layout (the review asked for above; not done); `Hide finished` applies to these groups too. Expanding a group shows its nodes in their final state, never Thinking (an ended run's agents are settled: Finished, Stopped or Failed). The root agent is **one** node across the chain (same session); its tokens and cost are summed over every member.
  - **Narrow windows**: an ended, continuable work run opened in a frame under 1100 px wide starts in the conversation layout (`runLayoutFor`; the user's toggle still wins and is remembered per run). Live runs keep their current default layout at every width.
  - **Focus**: after a Send that continues the chain, focus stays in the composer textarea even though the tab's run id changes to the new member (the composer is keyed by chain, not by run, so it does not remount). `End session` leaves focus on the composer. History `Continue` lands in the textarea (unchanged). No live-region announcement for a continue beyond the status word change on the tab (`aria-label`).
  - **State**: the composer draft is kept per chain (a draft dot shows on the tab when it is non-empty; a continue keeps nothing in the draft because it was just sent). The whole run view (canvas, side panel selection, composer, banners) is keyed by chain key so switching tabs never shows one chain's content under another's header, and a continue never remounts it.
  - **Decision cards always name the run**: `Run R2: Add caching` in the card header, so a card is never ambiguous when several runs wait.
  - At 1024x640 row 1 shows about five tabs then `+n`, and the prompt column of the header truncates first; at 1600 px all tabs show their full 24-character prompt and the header shows the start time inline.
- **Canvas controls** (React Flow `Controls`) gain a `Fold finished (n)` toggle button and a `Legend` popover button, replacing the always-visible legend. The legend shows icon + color + label for each state.
- **Attention (decisions)**: superseded by section 12.1 (one docked tray, one anatomy; no floating tray, no sheet). The text below is kept only as history:
  - *Permission requests*: compact cards stacked in a **tray** docked to the top-right of the canvas, width 360, max three visible then `+n more` (historical; the Inbox tab is not built). Actions: primary `Allow once`, a split `Allow ▾` menu (`For this session`, `Always for this project`) shown only when suggestions exist, and `Deny`. The rule labels (`ruleLabels`) show inside the menu items.
  - *Proposals, questions and merge reviews*: open in a **right-anchored sheet** (560 px, non-modal Radix Dialog) over the side panel, never over the canvas. If the user dismisses it (`Review later` or `Esc`), it collapses into a banner on the run bar (`Architect proposal waiting · Review`) and a badge on the `Inbox` tab; the agents stay blocked as today.
  - Every item appears in the **Inbox** tab of the side panel (badge count). Opening Inbox is how the user finds anything dismissed. (Not built; see section 12.1 and the sidebar `Needs you (n)` entry.)
  - Attention items announce through `aria-live="polite"` and the tab title/badge; they never steal focus from the composer.
- **Composer**: a labelled mode row above the textarea states what Send will do: `Replying to Orchestrator` or `Answering the Architect` on a live run, the ended-run lines of **Finished run** above on the chain's newest ended member, `New run` on the draft page. There is no mode switch: one composer, one action. Placeholder is short (`Message the orchestrator`); `Enter to send · Shift+Enter for a new line` is persistent helper text on the right. Send is an icon+label primary button; disabled with a visible reason when empty.
- **Pause banner** becomes the shared `Banner` (warning) docked directly above the composer, with the countdown and `Resume now` / `Cancel auto-resume`.
- **Side panel** (resizable 360-560 px, default 400, collapsible; remembered per user): tabs as built: `Transcript` (follows the selected node) · `Plan` (work runs) · `Logs` (an `!` marks errors). The Inbox/Agent/Log split of the earlier proposal is not built; decisions show in the in-flow tray above the canvas (section 12.1).
  - Agent identity header: avatar, name, `role · model`, state badge; below it three stat chips (elapsed, tokens in/out, cost) and, when present, a worktree chip (`isolated · branch · status`). This replaces the key/value grid.
  - Transcript: prose entries render without borders (assistant text is plain Markdown; user messages are a tinted bubble); tool calls and results are collapsible rows (`Read src/app.ts` + chevron; results collapsed by default when longer than 6 lines; errors expanded). `Show thinking` becomes a header switch labelled `Thinking`.
  - `Log` is the *run* log (rename from Logs); it has level filter chips and shows an error count badge on the tab, never a bare `!`.
- **Project run history** leaves this panel and becomes the top-level `History` project tab (section 2.6); the side panel has no `Runs` tab.

#### Cross-run messages

From `ux-review-runs.md`, "Cross-run messages". Built (`lib/peerNotes.ts`, `PeerNoteRow` in `TranscriptPanel.tsx`: `.entry.peer-in` / `.entry.peer-out`, body shown as plain text because peer text is untrusted; unread badge `.badge-unread` on the receiving tab). The rules below are the visual contract.

- **Setting**: project settings, Agents and permissions, `Let runs message each other` (Switch, default off). Messages never cross projects. The first message while it is off raises one decision card (`Allow once` / `Always for this project` / `Deny`) naming both runs.
- **Sender transcript**: a system-style row, not an assistant bubble: `To run R2 (Fix header): <text>` with an `Open run R2` link.
- **Receiver transcript**: a tinted row with a left rule in the sender's run colour, header `Note from run R1 (Add caching)` and an `Open run R1` link. It never uses the user bubble style and never reads as typed by the user.
- **Tab**: a link icon plus an unread badge on the receiving tab (it takes the trailing-badge slot only when nothing outranks it); the tab title is unchanged.
- **Notifications**: no OS notification for message traffic. Notify only when an exchange creates something that needs the user (approval, question, loop guard), naming both runs.

### 2.6 History tab

A table with **one row per session chain** (`lib/runChains.ts` `chainGroups`, ordered by the newest member's start, newest first; a `.run-row` per chain): Status (badge, the newest member's status word, section 2.5 Status words) · Title (the first member's title, else its prompt; truncated, 2 lines max) with a `N sessions` chip when the chain has more than one member · Kind · Last activity (the newest member's end, else start; relative with absolute tooltip) · Cost (the sum over members through `costView`; a lower bound `$0.42+` when any member is partly priced or unpriced, never $0 for unknown) · actions (`Open`, `Continue` when the chain is continuable, `⋯` with `Org retrospective` once per chain, run on the newest member). Rows are real table rows with one primary `Open` link; buttons are not nested in buttons. `Open` selects (or adds) the chain's tab in the run tabs (section 2.5); `Continue` opens it with focus in the composer textarea. A disclosure button on the row (`[data-testid=history-sessions-toggle]`, label `Sessions of R3` with `aria-expanded` and `aria-controls`, only on chains of two or more) reveals member rows (`tr.run-member-row`), oldest first, each with start time, prompt (one line) and cost, and an `Open` link that opens the chain tab scrolled to that member's divider. Empty state: "No runs yet. Start one from the Live tab." Filter: segmented `All / Work / Setup`; filters and the row count count chains. `History` is a top-level project tab beside `Live` and `Org chart & settings` (section 2.2). Trends (`UsageTrends`, `runs:usageStats` unchanged) keep counting members for cost and tokens.

#### Session chains and concurrent runs

- A **session chain** is the runs of one project that share a `sessionId` (fallback: linked by `resumedFrom`). Helpers live in `lib/runChains.ts`. The user sees a chain as one conversation: one run tab, one merged feed, one History row (section 2.5). Only the chain's newest member can be continued; older members never offer `Continue` or a composer.
- The composer always states what Send does in a mode row above the field (section 2.5 Composer and Finished run). Helper text "Enter to send · Shift+Enter for a new line" is persistent.
- Several runs may be open at once. Run tabs (section 2.5) carry the status dot and word, one tab per chain, open sessions first. Starting a run from the New run draft page switches the view to the new run; the others keep running. Hiding the viewed tab switches to another open chain rather than leaving the canvas empty.
- e2e impact (`e2e/runs.mjs`, `e2e/assistants.mjs`): a Send on an ended run continues it (no New run default, no segmented control); the tab count stays the same after a continue and `[data-chain]` of the selected tab is unchanged; one `chain-divider` per continue; History shows one row per chain; the `Continued from run` harness row is absent from the feed; a relaunch restores the open chain tabs.
- If the runtime refuses a Continue because the session is open in another run (`Session already open: ... run <id>`), the composer keeps the draft and offers "Open that run".
- Sidebar project rows show text counts ("2 open", "1 needs you") beside the colour dot and expand to their open runs (section 2.1). Paused banners say that only that run is paused.

### 2.7 Org chart tab

```
+--------------------------------------------------------------+------------------+
| [+ Add role] [Auto-layout]                      [Ask Architect] | Inspector / AI |
|                                                              |                  |
|                 React Flow canvas (roles)                    |                  |
|                                                              |                  |
| hint: Drag from a node's bottom handle to connect.           |                  |
+--------------------------------------------------------------+------------------+
```

- Toolbar is **actions only** (the section tabs are gone). Left: `Add role` (primary-soft), `Auto-layout`. Right: `Ask the Architect` opens the AI panel. A one-line hint shows until dismissed, then lives in a `?` popover.
- **Side panel has two states.** No selection: the **AI panel** with the primary `Revise with the Architect` form (textarea, button) and, below it, a collapsed `Quick draft (no repository access)` disclosure containing instruction, a SegmentedControl `Revise current / Start fresh`, and a secondary `Draft org chart`. The proposal result shows as a `DecisionCard` with `Apply to project` / `Discard`. Role selected: the **Role inspector** (below).
- **Role inspector** is tabbed (Radix Tabs, segmented): `General` (name, description, reports to, model, effort; slug shown as muted derived text with an `Edit` affordance), `Tools and delegation` (tools as a grid of Checkbox rows with the tool name and a short description; `May create subagents` Switch; reports as Checkbox list with avatars), `Prompt` (responsibilities, system prompt). Header: avatar (click opens a color Popover with a 12-swatch grid and custom hex) and name, `⋯` menu with `Remove role…` (ConfirmDialog; root role cannot be removed).
- Node anatomy in section 6.

### 2.8 Global patterns

- **Confirmations** use `ConfirmDialog` (Radix AlertDialog). Title names the object (`Delete "Notes API"?`), body says what is and is not affected, destructive button repeats the verb (`Delete project`), focus starts on Cancel.
- **Toasts** (Sonner) for non-blocking results (`Saved`, `Merged branch X`, errors with action). Inline `Banner`s for results that need to remain visible (maintenance notice, pause).
- **Empty / loading / error**: one `EmptyState` (icon, title, description, optional action), one `Skeleton` row pattern for lists, one `Banner` pattern for errors with a Retry where meaningful.
- **Tooltips** replace native `title`, with 400 ms delay, shown on focus too. Icon-only buttons always have `aria-label` plus tooltip.

## 3. Component inventory

All primitives live in `src/renderer/src/components/ui/` and import styles from `styles/ui.css` (tokens only). Headless behavior from Radix; visual from our CSS.

| Component | Variants / props | States | Notes |
| --- | --- | --- | --- |
| **Button** | `primary`, `secondary` (default), `ghost`, `danger` (solid), `danger-ghost`; sizes `sm 28`, `md 32` (default), `lg 36`; optional leading/trailing icon | default, hover, pressed, `:focus-visible` ring, disabled (opacity .5 + `aria-disabled`, tooltip with reason when relevant), loading (spinner replaces leading icon, label kept, width stable, `aria-busy`) | One `primary` per view region. `ghost` for toolbar-level and tertiary. |
| **IconButton** | `ghost` (default), `secondary`; sizes 28/32 | same | Requires `label` (aria + tooltip). |
| **Input / Textarea / Select** | sizes `md 32`, `sm 28`; prefix/suffix adornment (`%`, `USD`, path icon); `invalid` | default, hover (border-strong), focus (border accent + ring), invalid (danger border + message), disabled, readonly (no hover) | Native `<select>` with custom chevron via CSS; number inputs hide spin buttons and use `inputmode`. Mono option for paths/ids. |
| **Field** | label above control, description below, error line | normal, invalid | Used in dialogs and forms; settings pages use `SettingRow`. |
| **SettingRow** | `label`, `description`, control slot, `stack` (control below for textareas) | disabled with reason | 56 px min height, divider between rows. |
| **Checkbox** | standard, in a row with label and optional description | unchecked, checked, indeterminate, focus, disabled | Native input kept in the DOM, visually replaced; replaces `.check` for multi-select lists (tools, reports). |
| **Switch** | label on left in `SettingRow` | off, on, focus, disabled | All booleans. |
| **RadioGroup** | `list` (rows with description) and `cards` (large options) | selected, focus, disabled | Auth choice, new-project kind. |
| **SegmentedControl** | 2-4 items, optional icons | selected (surface-3 + inset border), focus | Exclusive view/mode choices (Theme, quick-draft mode, History filter). |
| **Tabs** | `underline` (page level), `segmented` (in-panel); optional count badge and error dot | selected, hover, focus, disabled | Radix Tabs; arrow keys. |
| **Badge** | tones `neutral`, `accent`, `success`, `warning`, `danger`, `info`; `dot` or `icon`; sizes `sm 20`, `md 24` | static | Sentence case, 11-12 px, no uppercase. Replaces `.pill` and `.chip`. |
| **StatusDot** | `idle`, `working` (pulse), `waiting`, `success`, `danger`, `paused` | static / animated (respects reduced motion) | Always paired with text or `aria-label`. |
| **Card** | `surface`, `interactive` (link/button), `selected`, `attention` (warning left border), `danger` | hover (interactive), focus ring, pressed | Replaces `.card`, `.maint-row`, `.run-row`, `.project-card`, `.draft-box`. Radius `lg`. |
| **ListRow** | leading icon/avatar, title, meta, trailing actions | hover, selected, focus | Branch rows, saved rules, history rows, finished reports. |
| **Dialog** | sizes `sm 400`, `md 560`, `lg 720`; header, scroll body, footer with right-aligned actions | open/close motion, focus trap, `Esc` | New project, color picker (as Popover), etc. |
| **ConfirmDialog** | `tone: danger|default`, `confirmLabel`, `target` | focus on Cancel | Replaces all `confirm()`. |
| **Sheet** | right-anchored, 560, non-modal | collapsed to a run-bar banner | Proposals, questions, merge reviews. |
| **Popover** | arrow-less, 8 px offset | open/close | Usage popover, color picker, legend. |
| **DropdownMenu** | items with icons, shortcuts, separators, destructive item | highlighted, disabled | Card/row overflow, split `Allow`. |
| **Run tabs** (`components/RunTabs.tsx`) | `role=tablist` of `.run-tab` (dot, index, prompt, one trailing badge); fixed `+` (`.run-tab-new`); `+n` overflow menu (`.run-tab-more`); context menu `.run-tab-ctx` with `Hide` and `Open in new window` | roving tabindex; `ArrowLeft`/`ArrowRight` wrap, `Home`/`End`, `Delete` and `Ctrl+W` hide a finished tab, `Ctrl+T` opens New run | Run bar row 1 (section 2.5). Hand-built, not Radix Tabs. |
| **Tooltip** | 11-12 px, max 280 px | delay 400 ms, instant on focus | Replace `title=`. |
| **Toast** | success, error, info with optional action | enter/exit | Sonner, themed by tokens. |
| **Banner** | tones `info`, `warning`, `danger`, `success`; optional action(s) and dismiss | static | Pause, maintenance notice, form errors, dismissed-proposal reminder. |
| **Toolbar** | group, separator, right-aligned cluster | – | Run bar, org chart toolbar. |
| **EmptyState** | icon or brand mark, title, description, action | – | One pattern everywhere. |
| **Progress** | `role=progressbar`, tones by threshold | – | Usage bars: accent below 80, warning 80-94, danger 95+ or limited. |
| **Code / Kbd** | inline mono; keycap | – | Rule labels, branch names, shortcuts. |
| **Avatar** | role color fill, derived foreground, sizes 16/24/32/40, optional state ring | – | Foreground via `readableOn(color)` (section 5.3). |
| **DiffView** | stat + patch; added/removed rows use success/danger soft backgrounds | – | Both themes; no hard-coded greens/reds. |
| **DecisionCard** | icon, title, subtitle (agent), body, footer | pending, busy, resolved | Base for permission, proposal, question, merge review. |

Button label rules: verbs for actions, no trailing ellipsis unless a dialog follows, Title case avoided (sentence case throughout).

## 4. Design tokens

All values are the contract for `styles/tokens.css`. Tokens are CSS custom properties on `:root`; light overrides sit under `:root[data-theme='light']`, and `system` is handled by `@media (prefers-color-scheme: light) { :root[data-theme='system'] { ... } }` using the same values (JS only sets `data-theme` to `dark|light|system`; no JS needed for first paint). `color-scheme` is set per theme so native controls and scrollbars follow.

### 4.1 Color roles

Surfaces step by lightness (dark) or tint (light). Borders are for separation; depth in dark mode comes from surface steps, not shadows.

| Token | Role | Dark | Light |
| --- | --- | --- | --- |
| `--surface-0` | app background, canvas base | `#0b0d12` | `#f4f5f9` |
| `--surface-1` | sidebar, top bar, side panel | `#0f1218` | `#fafbfd` |
| `--surface-2` | cards, node bodies, inputs' surround, popovers | `#141821` | `#ffffff` |
| `--surface-3` | hover, selected rows, segmented selected | `#1b2030` | `#eceff6` |
| `--field-bg` | input, textarea, select | `#0b0d12` | `#ffffff` |
| `--overlay-scrim` | dialog backdrop | `rgb(4 5 8 / .6)` | `rgb(16 20 32 / .35)` |
| `--border-subtle` | dividers inside cards, rows | `#1c2130` | `#e6e9f1` |
| `--border-default` | card and panel borders | `#262d40` | `#d9dde8` |
| `--border-strong` | hover borders, separators of emphasis | `#364058` | `#c3cadb` |
| `--border-input` | input, checkbox, switch track outline (>= 3:1) | `#5d6882` | `#858ea3` |
| `--text-primary` | body and headings | `#e8ebf3` | `#12151f` |
| `--text-secondary` | descriptions, secondary labels | `#a3adc2` | `#4a5368` |
| `--text-tertiary` | meta, timestamps, placeholders (still >= 4.5:1; never below 11 px) | `#8089a0` | `#636d82` |
| `--text-disabled` | disabled controls (exempt from AA by WCAG) | `#5b6479` | `#9aa3b5` |
| `--text-on-accent` | text on accent fill (derived, see 5) | `#ffffff` | `#ffffff` |
| `--accent` | primary fill, selected indicators | `#6e4df5` | `#5b3df0` |
| `--accent-hover` | hover fill | `#6444e8` | `#4f31de` |
| `--accent-active` | pressed fill | `#5a3bd9` | `#4527c8` |
| `--accent-text` | links, selected tab label, accent text on surfaces (>= 4.5:1 on surfaces 0-3) | `#a592ff` | `#4f33d6` |
| `--accent-soft` | selected-row/segment background | `color-mix(in oklab, var(--accent) 16%, transparent)` | `color-mix(in oklab, var(--accent) 10%, transparent)` |
| `--accent-soft-border` | border of soft accent surfaces | `color-mix(in oklab, var(--accent) 36%, transparent)` | `color-mix(in oklab, var(--accent) 28%, transparent)` |
| `--focus-ring` | 2 px outline + 3 px halo | `var(--accent-text)` | `var(--accent-text)` |
| `--success` / `--success-text` / `--success-soft` | status | `#22c58b` / `#34d399` / 14% mix | `#12a06f` / `#0b7a53` / 10% mix |
| `--warning` / `--warning-text` / `--warning-soft` | status | `#f5a524` / `#f5b73d` / 14% | `#e08a00` / `#8f5400` / 10% |
| `--danger` / `--danger-text` / `--danger-soft` | status | `#ff6b6b` / `#ff7b7b` / 14% | `#d9363e` / `#c62f3b` / 10% |
| `--info` / `--info-text` / `--info-soft` | status, "working" | `#2bb0ff` / `#4cb8ff` / 14% | `#1a86d9` / `#0b6bb5` / 10% |
| `--state-working` | alias of `--info` | | |
| `--state-waiting` | alias of `--warning` | | |
| `--state-done` | alias of `--success` | | |
| `--state-error` | alias of `--danger` | | |
| `--state-idle` | alias of `--text-tertiary` | | |
| `--code-bg` | inline/blocks of code, tool output | `#0d1016` | `#f1f3f8` |
| `--diff-add-bg` / `--diff-del-bg` | diff rows | `color-mix(in oklab, var(--success) 14%, transparent)` / `... var(--danger) ...` | 12% mixes |
| `--scrollbar-thumb` / `--scrollbar-thumb-hover` | | `#2a3041` / `#3a4258` | `#c3cadb` / `#a9b2c6` |
| `--brand-from` / `--brand-to` | brand gradient (fixed, not user-accent) | `#7c5cff` / `#2bb0ff` | same |

Rules:
- `*-text` tokens are the only status colors allowed for text; `*` solids are for dots, bars, icons and borders (3:1 non-text).
- Accent is never used for state. State colors are independent of the user's accent, so picking a green or amber accent cannot make "working" look like "done".
- The working state is blue (`--info`) rather than the accent; role color expresses identity on nodes, state expresses what is happening.

Contrast verified (WCAG 2.1 ratios, computed from the hex values above):

| Pair | Dark | Light |
| --- | --- | --- |
| `--text-primary` on surfaces 0-3 | 13.6-16.3 | 15.8-18.2 |
| `--text-secondary` on surfaces 0-3 | 7.2-8.6 | 6.7-7.7 |
| `--text-tertiary` on surfaces 0-3 | 4.6-5.6 | 4.5-5.2 |
| `--accent-text` on surfaces 0-3 | 6.3-7.6 | 6.6-7.6 |
| white on `--accent` / hover / active | 5.2 / 5.9 / 6.9 | 6.2 / 7.4 / 8.8 |
| `--success-text`, `--warning-text`, `--danger-text`, `--info-text` on surfaces 0-3 | 6.5-10.9 | 4.7-6.1 |
| `--border-input` on surface 0-2 | 3.2-3.5 | 3.0-3.3 |

Current app for reference: faint text 3.63:1, white on accent 4.35:1 (both fail AA).

### 4.2 Spacing (4 px grid)

| Token | px | Token | px |
| --- | --- | --- | --- |
| `--space-1` | 4 | `--space-6` | 24 |
| `--space-2` | 8 | `--space-8` | 32 |
| `--space-3` | 12 | `--space-10` | 40 |
| `--space-4` | 16 | `--space-12` | 48 |
| `--space-5` | 20 | `--space-16` | 64 |

Plus `--space-1h` = 6 px for icon-to-label gaps. Conventions: page padding `--space-6`; card padding `--space-4` (`--space-5` in dialogs); gap between cards `--space-4`; row padding `--space-3` vertical; control heights `--control-sm 28`, `--control-md 32`, `--control-lg 36`; sidebar width `--sidebar-w 232`, collapsed `--sidebar-w-collapsed 56`; run bar height 44; top bar 52.

### 4.3 Radius

| Token | px | Use |
| --- | --- | --- |
| `--radius-xs` | 4 | code, kbd, small badges, checkbox |
| `--radius-sm` | 6 | small buttons, segmented items, badges |
| `--radius-md` | 8 | buttons, inputs, menu items |
| `--radius-lg` | 12 | cards, nodes, popovers |
| `--radius-xl` | 16 | dialogs, sheets |
| `--radius-full` | 999 | dots, avatars, pills |

Replaces the current 6, 7, 8, 9, 10, 12, 14.

### 4.4 Typography

Families: `--font-sans: 'Inter Variable', 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif` (Inter bundled via `@fontsource-variable/inter`, decision D5; falls back to the current stack if not approved); `--font-mono: 'JetBrains Mono Variable', 'Cascadia Code', Consolas, monospace`. `font-feature-settings: 'cv11', 'ss01'` optional; `font-variant-numeric: tabular-nums` on `.tabular` (costs, tokens, percentages, elapsed).

| Token | Size / line | Weight | Use |
| --- | --- | --- | --- |
| `--text-caption` | 11 / 16 | 500 | timestamps, node footers, badge text. Minimum size in the app. |
| `--text-small` | 12 / 18 | 400 / 500 | descriptions, secondary text, tooltip |
| `--text-body` | 13 / 20 | 400 | default body, inputs, buttons |
| `--text-body-strong` | 13 / 20 | 600 | labels, row titles |
| `--text-title-sm` | 14 / 20 | 600 | card titles, panel headers |
| `--text-title` | 16 / 24 | 600 | page section titles, dialog titles |
| `--text-title-lg` | 20 / 28 | 600 | page titles, empty-state titles |
| `--text-display` | 24 / 32 | 650 | first-run / hero only |
| `--text-mono` | 12 / 18 | 400 | code, paths, ids, tool output |

Rules: three weights (400, 500, 600) plus 650 for display only; sentence case everywhere; the old uppercase tracked labels become `--text-small` with `--text-tertiary` or become `title-sm` group headings. Replaces the 11 sizes and five weights now in use. Base `body { font-size: var(--text-body) }` (13 px, down from 13.5).

### 4.5 Elevation

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| `--elev-0` | `none` | `none` | flat, separated by border |
| `--elev-1` | `0 1px 0 rgb(255 255 255 / .03) inset, 0 1px 2px rgb(0 0 0 / .4)` | `0 1px 2px rgb(16 24 40 / .06), 0 1px 1px rgb(16 24 40 / .04)` | nodes, interactive cards at rest |
| `--elev-2` | `0 8px 24px rgb(0 0 0 / .5), 0 0 0 1px var(--border-default)` | `0 8px 24px rgb(16 24 40 / .12), 0 0 0 1px var(--border-default)` | popovers, menus, tooltips, sheets |
| `--elev-3` | `0 24px 64px rgb(0 0 0 / .6), 0 0 0 1px var(--border-strong)` | `0 24px 64px rgb(16 24 40 / .2), 0 0 0 1px var(--border-default)` | dialogs |
| `--ring` | `0 0 0 3px color-mix(in oklab, var(--focus-ring) 35%, transparent)` | same | focus halo; plus `outline: 2px solid var(--focus-ring); outline-offset: 2px` for `:focus-visible` on all interactive elements |

### 4.6 Motion

| Token | Value | Use |
| --- | --- | --- |
| `--dur-fast` | 100 ms | hover, press |
| `--dur-base` | 160 ms | menus, tabs, switches |
| `--dur-slow` | 260 ms | dialogs, sheet, node spawn |
| `--ease-out` | `cubic-bezier(.2, .8, .2, 1)` | enter |
| `--ease-in-out` | `cubic-bezier(.4, 0, .2, 1)` | move |

Node spawn: opacity 0 / scale .94 to 1 over `--dur-slow` (replaces the 0.6 overshoot). Ambient loops (`breathe`, `ripple`, `blink`, ring `spin`) are permitted only for states that are actively running and have a static fallback: under `prefers-reduced-motion: reduce` or `AppearanceSettings.reduceMotion = 'on'` all durations become 0.01 ms, loops stop, and state is carried by icon and label (ring remains a solid colored border).

### 4.7 Z-index and layout tokens

`--z-canvas-overlay 5`, `--z-tray 6`, `--z-sheet 20`, `--z-popover 40`, `--z-dialog 50`, `--z-toast 60`. Replaces literal 5, 6, 7 and the absolute `top: 56/96` offsets: nothing is absolutely positioned relative to a sibling that can change height; the run bar is in normal flow and overlays only dock to the canvas's own corners.

## 5. Accent derivation

User input: one base color `AppearanceSettings.accent` (hex, default `#7c5cff`, the brand violet). `lib/theme.ts` exports `deriveAccent(baseHex, mode: 'dark' | 'light')` (pure, unit tested) returning the tokens in section 4.1 and `applyAppearance()` writes them to `document.documentElement.style` for the resolved mode; when mode is `system`, it re-derives on `matchMedia('(prefers-color-scheme: dark)')` change. Default values for `#7c5cff` are also written statically in `tokens.css`, so first paint is correct and the JS only changes them when the user picks another accent.

Algorithm (OKLCH, WCAG 2.1 contrast):

1. Convert base to OKLCH. If chroma < 0.04 (grays), keep as-is (neutral accent is valid); otherwise leave chroma alone, only clamp to the sRGB gamut at the end.
2. **Fill (`--accent`)**: set L within `[0.50, 0.66]` for dark, `[0.44, 0.58]` for light (keeps it visible against surfaces). Then pick the foreground: try `#ffffff`, and lower L (down to the range floor) until contrast >= 4.5. If white cannot reach 4.5 within range, try ink `#0b0d12` and raise L (up to 0.84) until >= 4.5. Choose whichever needed the smaller L shift. `--text-on-accent` is the winner. (`#7c5cff` in dark becomes `#6e4df5`, white 5.2:1.)
3. **Hover / active**: shift L by -0.03 / -0.06 if the foreground is white, +0.03 / +0.06 if ink; re-check >= 4.5, and clamp.
4. **Text (`--accent-text`)**: from the base hue and chroma, move L toward readable until contrast >= 4.5 against *both* `--surface-0` and `--surface-3` (dark: raise L to at most 0.82; light: lower L to at least 0.38). If chroma must drop to stay in gamut, reduce it, never the hue.
5. **Soft / soft-border**: `color-mix(in oklab, var(--accent) 16% / 36%, transparent)` for dark; 10% / 28% for light (CSS only; no JS).
6. **Focus ring** equals `--accent-text`; the halo is 35% of it. Because step 4 guarantees 4.5:1 against all surfaces, the ring also meets the 3:1 non-text requirement against surfaces.
7. **Validation in the settings UI**: the custom-color input shows the derived fill and text swatches, the two contrast ratios, and a warning chip if the user's base had to move more than 0.08 in L (`Adjusted for readability`).

Not derived from the accent: the brand gradient (`--brand-from/--brand-to`), status colors, role colors, the canvas pattern.

Presets (swatches in Appearance): Violet `#7c5cff` (default), Blue `#3b82f6`, Teal `#14b8a6`, Green `#22c55e`, Amber `#f59e0b`, Rose `#f43f5e`, Slate `#64748b`.

### 5.3 Role colors

`Role.color` remains user data (existing `ROLE_COLORS` palette plus the new picker). Where role color is a *background* (avatars, `+n` stack), `readableOn(color)` returns `#0b0d12` or `#ffffff`, whichever has higher contrast (fixes white-on-amber 2.04:1). Where role color is *text* (empty-state role chips), use `color-mix(in oklab, var(--role) 70%, var(--text-primary))` so it follows the theme. Role color never encodes state.

## 6. Canvas options and React Flow styling

### 6.1 Canvas options (`AppearanceSettings.canvas`)

The canvas options, their backdrops, layouts, node styles, edges, minimap, the Canvas settings section and every
canvas token are specified in `docs/design/canvas-themes.md`, which supersedes the canvas rows here and in 6.3 (edge
and done-group styling). Summary:

| Option | Values (default first) | Effect |
| --- | --- | --- |
| `pattern` | `dots`, `grid`, `none`, `blueprint`, `paper`, `isometric`, `circuit`, `terminal`, `starfield` | Drawn by `CanvasBackdrop` (an SVG pattern that pans and zooms with the canvas); dots r 1.2 on a 22 tile. |
| `tint` | `true` / `false` | A radial wash of `--accent` at 10% (dark) / 7% (light) at the top centre of the stage. |
| `edges` | `curved` / `orthogonal` / `straight` | Edge `type` on both canvases; radial draws right angles straight. |
| `layout` | `top-down` / `left-right` / `radial` | dagre TB, dagre LR, or rings around the root. |
| `nodeStyle` | `card` / `compact` (`station`, `hex` in phase B) | Card or a 160 x 40 name tag, on both canvases. |
| `minimap` | `false` / `true` | React Flow `MiniMap` on both canvases, bottom left, sized to the stage. |

Presets (Blueprint, Constellation, Subway, Mission control, Paper, Hive) set five of these at once and are never
stored. Canvas tokens (`--canvas-*`, `--edge-message`, `--node-bg`) live in every theme block of tokens.css, with
per-backdrop overrides in its section 7.

### 6.2 Wiring React Flow to tokens

- Pass `colorMode={resolvedTheme}` (`'dark' | 'light'`) to every `<ReactFlow>` so its built-in classes switch; then override its variables on the container:

```css
/* Variable names to be confirmed against @xyflow/react 12.12 style.css at implementation. */
.react-flow {
  --xy-background-color: transparent;
  --xy-node-background-color: var(--surface-2);
  --xy-node-border: 1px solid var(--border-default);
  --xy-node-border-radius: var(--radius-lg);
  --xy-edge-stroke: var(--edge);
  --xy-edge-stroke-width: 1.5;
  --xy-edge-stroke-selected: var(--accent-text);
  --xy-handle-background-color: var(--surface-3);
  --xy-handle-border-color: var(--border-strong);
  --xy-controls-button-background-color: var(--surface-2);
  --xy-controls-button-background-color-hover: var(--surface-3);
  --xy-controls-button-color: var(--text-secondary);
  --xy-controls-button-border-color: var(--border-default);
  --xy-minimap-background-color: var(--surface-2);
  --xy-attribution-background-color: transparent;
}
```

- `Background` takes `color` as `var(--canvas-pattern)` through CSS (preferred) or the resolved value from a `useResolvedToken('--canvas-pattern')` hook (reads `getComputedStyle` on theme change) when the prop must be a literal.
- **Edge marker colors** are props, and `var()` in those SVG paint attributes was not verified to resolve (current code uses hex for markers while edge `style` uses `var()`), so marker colors come from `useResolvedToken(...)` or from the role color directly; this removes the literals `#646d84`, `#9aa3b8`, `#11141c` and `#1f2432` in `SettingsView.tsx`/`LiveRunView.tsx`.

### 6.3 Node and edge styling, both themes

Tokens: `--edge` (dark `#3a4258`, light `#aab3c7`), `--edge-active` (role color), `--node-bg` = `--surface-2`.

| Element | Dark | Light |
| --- | --- | --- |
| Node surface | `--surface-2`, border `--border-default`, `--elev-1`, radius `--radius-lg` | same tokens (white card, hairline border, soft shadow) |
| Node title / sub | `--text-primary` 13/600; `role · model` `--text-secondary` caption mono | same |
| Node footer | tokens in `tabular` caption; consistent slots (tokens left, elapsed right, cost on its own chip when known) | same |
| Avatar | role fill, derived foreground, 40 px, state ring 2 px outside | same |
| **Selected** | `2px solid var(--accent-text)` outline offset 2 + `--elev-2` | same (the focus ring doubles as selection) |
| **Working** (`starting/thinking/tool/delegating`) | border `color-mix(role 55%)`, ring animation, soft glow `0 0 24px color-mix(role 22%, transparent)` | border role 70%, ring animation, **no glow** (invisible on light); instead a 2 px role-colored top border |
| **Waiting for approval** | border `--warning`, ring blink replaced by a `Waiting` badge with icon | same, border `--warning` darker variant |
| **Done** | opacity 1 (no more 0.72 which broke contrast); success check badge; border `--border-subtle` | same |
| **Error** | border `--danger`, `!` badge, `Failed` badge | same |
| **Idle** | `--border-default`, ring `--state-idle` | same |
| Worktree line | icon (branch) + text, colored by status via `*-text` tokens | same |
| Done-group node | 56 px pill: success icon `n done`, `--danger-text` `n failed`, `--warning-text` `n unmerged`, chevron IconButton with `aria-label="Show reports"` | same |
| Edge (idle) | `--edge`, 1.5 px | `--edge` |
| Edge (working) | role color, 2 px, `animated` dashes (disabled when reduced motion) | role color, 2 px |
| Edge (done) | role color at 45% | role color at 55% |
| Edge (not delegable, editor) | `--text-tertiary` dashed `4 4`, label chip on `--surface-0` | same |
| Handles | 9 px circles `--surface-3` with `--border-strong`; accent when connecting | same |
| Controls | 32 px buttons, `--surface-2`, radius `--radius-md`, grouped with 1 px dividers | same |
| Legend popover | icon + label per state: working (spinner dot), waiting (hand), done (check), error (alert), idle (dot) | same |

All node text is theme tokens; node chrome never uses the role color for text.

## 7. Libraries

Principle: headless behavior from a maintained library; visuals stay our plain CSS and tokens. This does not contradict the architecture line "Plain CSS with custom-property design tokens (no CSS framework)"; it adds unstyled primitives, so `ARCHITECTURE.md` should be amended to say so (needs user approval, D1).

**Recommended**

| Package | Why | Replaces | Cost |
| --- | --- | --- | --- |
| `radix-ui` (the unified package; imports `Dialog`, `AlertDialog`, `Tabs`, `Tooltip`, `Popover`, `DropdownMenu`, `Switch`, `Checkbox`, `RadioGroup`, `ToggleGroup`, `Collapsible`, `VisuallyHidden`, `Slot`) | Unstyled, accessible (focus trap, roving tabindex, ARIA, typeahead, collision-aware positioning, portal layering). Works with plain CSS and `data-state` attribute selectors. Tree-shakes per primitive; React 19 compatible. MIT. | `confirm()` x5, hand-built tabs, `.check` radios/checkboxes, native `title` tooltips, missing menus. | One dependency; ~20-40 kB gz for what we import. |
| `lucide-react` | Consistent 24 px stroke icon set; per-icon imports tree-shake to ~0.4 kB each; ISC license; stroke inherits `currentColor` so it themes automatically. | Unicode glyphs. | Imports only used icons. |
| `sonner` | Tiny (~5 kB) accessible toast stack; styled with CSS variables. | Inline `Saved` text, silent failures. | One small dep. Optional (D2). |

**Optional / later**

| Package | Why | Decision |
| --- | --- | --- |
| `react-resizable-panels` | Resizable/collapsible side panel and sidebar, with keyboard handles and persistence. Small. | Recommended for the Run and Org chart tabs; alternative is a hand-rolled CSS drag handle. |
| `@fontsource-variable/inter` + `@fontsource-variable/jetbrains-mono` | Bundled fonts: consistent look across Windows/macOS/Linux, works with the CSP (`font-src 'self' data:`). ~100 kB. | D5: approve or keep system fonts. |
| `cmdk` | Command palette (`Ctrl+K`: switch project, open run, jump to settings). | Out of scope for this overhaul; revisit. |

**Considered and rejected**

| Option | Reason |
| --- | --- |
| Tailwind / shadcn/ui | Violates "no CSS framework"; shadcn is Tailwind-bound and copies code into the repo, adding maintenance with little gain over Radix + tokens. |
| MUI, Mantine, Chakra, Ant | Bring their own theme systems and CSS-in-JS/emotion or large CSS; would fight `tokens.css`, accent derivation and React Flow styling; heavier for a desktop app that already ships a 1.7 MB renderer bundle. |
| Radix Themes / Park UI | Pre-styled; we want our tokens to be the single source. |
| Headless UI (Tailwind Labs) | Smaller primitive set (no tooltip, toggle group, scroll area), centered on Tailwind. |
| Native `<dialog>` only | Good for simple modals, but no popover collision, menu or tooltip story; we would still need Radix for the rest, so one library is simpler. |
| Radix Select | Native `<select>` is more accessible, handles long option lists and keyboard typeahead natively, and styles acceptably (`appearance: none` + chevron). Revisit only if option descriptions (model hints) need rich rendering. |
| Radix Toast | Sonner has a better stack and swipe behavior for less code. |

No package is installed by this phase. Version pinning follows the repo convention (exact versions for runtime deps: `radix-ui`, `lucide-react`) and is chosen at install time with `npm view`.

## 8. Accessibility requirements

- **Keyboard**: every control is focusable; visible `:focus-visible` ring on all interactive elements (outline 2 px + 2 px offset, `--focus-ring`); tab order follows visual order; sheet and dialogs trap focus and restore it; `Esc` closes overlays.
- **Native inputs stay in the DOM** (visually hidden, never `display: none`) for Checkbox, Switch and RadioGroup, or use Radix roles.
- **Roles and names**: icon buttons have `aria-label`; tabs are real tablists; project cards are links/buttons; no interactive element nested in another; progress bars use `role=progressbar` with `aria-valuenow`; run statuses have text, not color alone.
- **Live regions**: new decisions announce via a polite live region ("Permission needed: Implementer wants to run Bash").
- **Target size**: minimum 24x24 px hit area (WCAG 2.2 2.5.8); controls are 28-36 px.
- **Contrast**: section 4.1 table; role-color avatars use derived foreground; user accents are validated by `deriveAccent`.
- **Motion**: `prefers-reduced-motion` honored (section 4.6).
- **Zoom/min size**: layout supports 1024x680 with the sidebar collapsed and the side panel collapsible; text uses px tokens but scales with Electron zoom (`Ctrl +/-`).

## 9. Brand usage

Revision 3. Source of truth: `src/renderer/src/assets/brand/` with `scripts/make-icon.mjs` and `build/icon.png` kept visually identical. The full system, with contrast numbers, is in `ui-review-2.md` section C; the decisions are stated here.

The mark: a `#0b0d12` rounded tile (corner radius 22 percent) holding an org-chart glyph, one ring feeding two joined by a bus line, filled with a diagonal gradient `#7c5cff` to `#2bb0ff`. Geometry (512 viewBox, from `make-icon.mjs`): tile `x=16 y=16 w=480 h=480 rx=104`; rings at (256,168), (148,352), (364,352) with outer radii 60, 52, 52 and inner radii 24, 20, 20; four 24-unit lines (256,210) to (256,262), (148,262) to (364,262), and the two drops to y=316; gradient vector (100,100) to (512,512).

| Asset | Description | Use |
| --- | --- | --- |
| `mark.svg` | The tile with the gradient glyph. | Sidebar lockup (32 px expanded, 28 px on the rail), About, favicon, empty states. Plain `<img>`; it carries its own background, so it works in both themes (add a 1 px `--border-subtle` ring in light). |
| `mark-glyph.svg` | The glyph only, `currentColor`, no tile. | CSS mask for the empty-state glyph (96 px, gradient fill at 14 percent opacity dark and 10 percent light) and monochrome contexts. |
| Wordmark | Live text "OrgAI", 16/600, letter-spacing -0.01em, `--text-primary`. No `wordmark.svg` until a font is bundled. | Always beside the mark, never accent-coloured. |
| `BrandLockup` | `components/layout/BrandLockup.tsx`: mark, 12 px gap, wordmark; 48 px row (equal to `--topbar-h`) with 16 px inline padding; collapsed state is the mark alone. | Sidebar header. The neutral MOCK tag follows the wordmark in the same row when the mock adapter is on. |

Rules:
- **Clear space** is 0.5x the mark height on all sides (16 px at 32 px). Minimum mark 16 px, minimum lockup width 96 px.
- **Surfaces** (dark): `--surface-0 #0b0d12` (fixed: `THEME_BACKGROUND`), `--surface-1 #12161f` (chrome), `--surface-2 #181c27` (raised), `--surface-3 #20263a` (hover, selected); borders `--border-subtle #1d2332`, `--border-default #283045`, `--border-strong #39435b`, `--border-input #5d6882`; `--text-tertiary #8791a8`. Light keeps `--surface-0 #f4f5f9`, `#fafbfd`, `#ffffff`, `--surface-3 #e9ecf4`, `--border-default #d5dae6`, `--border-strong #bcc4d6`. Panels separate by surface step, not border, wherever adjacent surfaces differ. Section 4.1's earlier values for these tokens are replaced by this list when Phase 1A lands.
- **Gradient**: `--gradient-mark` (fixed) for the mark; `--gradient-ui` (themed: dark `#7c5cff` to `#2bb0ff`, light `#6a4cf0` to `#1a86d9`, both at least 3:1 on the page surface) for exactly four things: the 2 px active tab indicator, the usage bar fill below 80 percent, the empty-state glyph, and the existing 6 percent canvas wash. At most two non-mark gradient surfaces per screen. **Forbidden**: any fill behind text (including primary buttons and their hover), borders, focus rings, node rings, status or role colours, scrollbars, links, selection, `background-clip: text`, glow or blur. White on `#7c5cff` is 4.35:1 and white on `#2bb0ff` is 2.40:1, so no text colour passes across the gradient.
- **Accent** stays `#6e4df5` dark and `#5b3df0` light (white text 5.19:1 and 6.23:1). It means interactive or selected (primary fill, selected row, links, switch on, active tab label, focus ring, selected node outline) and never a state. Primary buttons are solid accent with white text. The focus ring is `--accent-text`, 2 px with 2 px offset plus the halo, never a gradient.
- **Light status text** (Revision 3a, darkened for contrast on tinted fills): `--success-text #096a48`, `--warning-text #7d4a00`, `--danger-text #b3242f`, `--info-text #0a5fa2`. The needs-you unit is decisions, never runs or cards.
- **Colour meanings** (one colour, one meaning): violet = interactive or selected; blue (`--info`) = working; amber = needs you or caution; green = done; red = error or destructive; slate dashed line = message; grey = neutral, stopped and the mock marker. No role colour is ever drawn at full saturation: an avatar is `color-mix(in oklab, var(--role) 24%, var(--surface-2))` with `--text-primary` initials and an inset 50 percent ring (60 percent in light), and status rings are drawn from state tokens, never from `--role`. The default role palette is brand-tonal (violet to periwinkle plus two neutrals) and excludes the status hues (contract request to the Runtime Lead for `ROLE_COLORS`; existing colours are tinted, not migrated).
- **Badges**: one `Badge` (20 px, full radius, 12/400, no border, soft fill) with tones `neutral`, `accent` and `status`. Metadata (agents, steps, cost, path, unattended) is plain text with an icon, not a chip.
- **Type**: 12 (small and caption), 13 (body), 14, 16, 20 px; weights 400 and 600; `--text-display` only on the first-run hero. 12 px is the minimum.
- **Elevation, radius, motion**: radii 4, 6, 8, 12 and full (`--radius-xl` is dropped); shadows only on popovers and dialogs plus a 1 px inset highlight on raised dark cards; no glow, including the mark; one ambient loop (the working ring), every loop with a reduced-motion fallback.
- The mark gradient is fixed and does not follow the user accent, so brand recognition does not change with a preference.
- Splash and first paint: `index.html` sets `<meta name="color-scheme">` and an inline background so the window never flashes the wrong theme; the main process uses the persisted theme for `BrowserWindow.backgroundColor`.
- Native title bar stays this phase (D7); a custom bar is 32 px, or 48 px with search or tabs, with caption controls on the right.

## 10. e2e selectors likely to move

Current selectors and what happens. `plan.md` Brief E0 introduces `e2e/selectors.mjs` and `data-testid` hooks so later changes are one-line; the contract below is what new markup must provide.

| Current selector (file) | Fate | Replacement contract |
| --- | --- | --- |
| `.sidebar .nav-item` with text (`lib.mjs:212,252`) | classes change | `[data-testid="nav-projects"]`, `[data-testid="nav-project-<id>"]` (or `nav-project` with `data-name`) |
| `.sidebar-footer .pill` (`layout.mjs:18`) | removed; becomes Account card | `[data-testid="account-card"]` |
| `.topbar .tabs` + `Live` / `Org chart & settings` (`layout.mjs:27`) | tabs re-rendered by Radix; `History` is added as a top-level tab, names stay `Live` and `Org chart & settings` | `getByRole('tab', { name: 'Live' | 'History' | 'Org chart & settings' })` |
| `.topbar .pill` path (`layout.mjs:32`) | path pill removed | `[data-testid="project-path"]` |
| `.topbar .pill .dot` status text (`lib.mjs:338`) | status badge | `[data-testid="run-status"]` with text |
| `form.card`, `.tabs` kind buttons, placeholders (`lib.mjs:223-238`) | form moves to a dialog; placeholders may change | `getByRole('dialog', { name: 'New project' })`, fields by label; `getByRole('radio', { name: 'New idea' })` |
| `.project-card`, `Delete` button (`lib.mjs:260-265`) | card remains; delete moves into `⋯` menu and ConfirmDialog | `[data-testid="project-card"]`, menu item `Delete project…`, dialog button `Delete project` |
| `page.on('dialog')` for `confirm()` (all scripts) | native dialogs replaced by Radix AlertDialog | `getByRole('alertdialog')` then `getByRole('button', { name: <confirm label> })`; the scripts' dialog-accept handlers become clicks |
| `.editor` (`layout.mjs:24`) | wrapper class may change | `[data-testid="org-chart-view"]` |
| `.empty h2`, `.composer textarea` (`layout.mjs:35-37`) | empty state and composer re-skinned | `[data-testid="run-empty"]`, `getByRole('textbox', { name: 'Message' })` |
| `.proposal`, `.proposal-head strong`, `Approve` / `Request changes` / `Send feedback` (`lib.mjs:304-318`) | proposals move to a sheet | `[data-testid="decision-card"][data-kind="proposal"]`, `.title` via `data-testid="decision-title"`; button names stay |
| `.agent-node .activity` (`lib.mjs:327`) | node markup restyled | `[data-testid="agent-node"]` with `[data-testid="agent-activity"]` |
| `.transcript .entry.text` (`lib.mjs:331`) | transcript markup changes | `[data-testid="transcript-entry"][data-kind="text"]` |
| `.run-strip` / `.run-chip` (run chips above the canvas) | replaced by run tabs (section 2.5) | `.run-tabs` (the run bar), `.run-tablist` (the `role=tablist`), `.run-tab-wrap` (carries `data-run=<run id>`), `.run-tab` (each tab, `role=tab`, `aria-selected`), `.run-tab-new` (the `+` button, opens the New run draft), `.run-tab-more` (the `+n` overflow menu button), `.run-tab-ctx` (context menu), `.badge-unread` (unread cross-run notes), `.run-header` (row 2: index, status word `.run-status`, prompt, facts, canvas actions), `.run-body` (canvas, tray and run panel), `.canvas-frame`, `section.frame-tray`, `aside.side-panel` > `.live-panel`, `.entry.peer-in` / `.entry.peer-out` (cross-run note rows), tone class `.is-running`. Status text is read from `.run-header`; tab by `getByRole('tab', { name: /R2/ })` |
| `End session` button (`lib.mjs:270`) | stays a button, location changes | `getByRole('button', { name: 'End session' })` (unchanged) |
| `.editor .tabs, .tabs` + `Project settings` (`maintenance.mjs:65`) | sub-tab removed; `Settings` is a project tab | `getByRole('tab', { name: 'Settings' })`, then the `Repository and parallel work` section via `[data-testid="settings-section-repository"]` |
| `.maint-row`, `Merge into main checkout`, `Discard` (`maintenance.mjs:46-99`) | restyled list rows; labels kept | `[data-testid="branch-row"]` (with `data-branch`); keep the button names `Merge into main checkout`, `Discard` |
| notice via `.side-section-title` `Maintenance` > `.draft-box` (`maintenance.mjs:48`) | notice becomes a Banner | `[data-testid="maintenance-notice"]` |
| `Remove OrgAI files from repository` button (`maintenance.mjs:93,105`) | moves to Danger zone, opens AlertDialog | same name; confirm button `Remove files` |

Naming of buttons whose accessible names are relied on (`End session`, `Approve`, `Request changes`, `Send feedback`, `Merge into main checkout`, `Discard`, `Create project`, `Create and start setup`) is kept verbatim to limit churn.

## 11. Decisions needed from the user

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | Adopt Radix primitives (`radix-ui`) and `lucide-react`, and amend `ARCHITECTURE.md` "no CSS framework" to "plain CSS tokens + unstyled Radix primitives". | Yes. |
| D2 | Add `sonner` for toasts. | Yes (small); otherwise inline banners only. |
| D3 | Rename tabs: `Live` to `Run`; split `Org chart & settings` into `Org chart`, `History`, `Settings`. Moves run history out of the transcript panel. | Yes. |
| D4 | Proposals, questions and merge reviews open in a right-side sheet instead of floating over the canvas (permissions stay in a compact tray). | Yes. Alternative: keep floating cards but dock them as a column that pushes the canvas. |
| D5 | Bundle Inter and JetBrains Mono. | Decided 2026-12-01 (owner): bundled as local files under `src/renderer/src/assets/fonts` (not the fontsource packages; sources and hashes in its PROVENANCE.md), about 1.0 MB on disk. |
| D6 | Default edge style: keep curved (current look) or switch to orthogonal. | Keep curved as default; orthogonal is an option. |
| D7 | Custom title bar (`titleBarStyle: 'hidden'` + `titleBarOverlay`) to merge window chrome with the app. | Not in this phase; revisit after the rebrand. |
| D8 | Working state color: blue (`--info`) instead of the accent, so accent choice cannot collide with state. | Yes. |
| D9 | Ship `reduceMotion` and canvas `minimap` as settings. | Yes; both are cheap. |
| D10 | Do not ship a density setting (comfortable only) in v1. | Agree. |
| D11 | Remove the sidebar notifications checkbox and `Logs` button; move to Settings. Remove the `notifications.setEnabled` IPC call from the renderer (main keeps the channel for now). | Yes; also fixes the dead-setting bug (H3). |
| D12 | Create the brand SVGs in this overhaul (Brief 0) and regenerate `build/icon.png` from them, or only add SVGs that match the existing icon. | Add SVGs matching the existing icon; regenerate only if the glyph is refined. |

## 12. Revision 2: decisions from the UX review

Adaptation note. OrgAI is a dense desktop tool, not a marketing surface: no hero areas, no illustrations, no decorative gradients outside the brand mark. Restraint over flourish: one accent, status color only for status, hierarchy from size, weight and spacing. Monospace is allowed for ids, paths, branch names and aligned figures (`.tabular`). The `frontend-design` skill (vendored, unmodified) supplies the process (plan, review against the brief, revise); its "bold aesthetic" guidance is deliberately narrowed to this note.

### 12.1 Decision cards and the docked decision tray (ux-review H5, M4, M5, M15)

Revision 3a: the tray rule in this section is superseded; the tray is beside the stage only at a frame of 1500 x 560 px or more (420 to 480 px wide), under it otherwise, and the stage may drop to 36 percent only while an inline-option question is open (see the Revision 3a note at the top).

Layering rule (one, no exceptions): nothing floats over the canvas. Decision cards live in the **decision tray**, a normal grid area of `CanvasFrame` (section 12.8). The tray is below the canvas when the frame container is narrower than 900 px (`cq-md`) and beside the canvas (right of it, left of the side panel's edge, 360 px wide) at 900 px and wider. The tray is absent when nothing is pending, so the canvas gets the full area back. The sheet and the top-right floating tray of 2.5 are removed. The canvas stays visible beside or above the card, so the user sees the agent and the decision together (H5).

Card anatomy (the same for every kind; component `DecisionCard`):

| Region | Content | Rules |
| --- | --- | --- |
| Header | Kind chip (leading), who asks (agent avatar and name), what in one line (title-sm, one line, ellipsis, full text in the body) | Never scrolls away. Chip uses `Badge` tone from the table below. |
| Body | The detail: diff or first lines of tool input (M5), rule text, question and options, proposal summary, merge diff stat | `max-height: min(40cqh, 320px)`, `overflow: auto`, own scroll. Scope explanations are visible helper text (`--text-small`, `--text-secondary`), never a tooltip. |
| Footer | Primary, secondary scopes, Deny | Always visible (flex child outside the scrolling body). Primary leftmost, then a secondary `Allow ▾` menu button where scopes exist, Deny rightmost. |

Several cards: the tray shows one card at a time with a `1 of 3` stepper in the header row of the tray (Prev / Next `IconButton`s, `aria-label` set) rather than a stack, so footer buttons stay in a fixed position. The newest card is selected; resolving a card selects the next. When a card appears, focus moves to its primary button; on resolve, focus returns to the composer (M15). The tray has `role="region"`, `aria-label="Decisions"` and `aria-live="polite"`.

Buttons: Primary = `Button primary`. Secondary scopes = `Button secondary` (or its menu). Deny = `Button danger-ghost` in every kind, same label `Deny` (or the kind's refuse label below), same position. Never a solid red button.

One vocabulary:

| Kind | Chip (tone) | Primary | Secondary | Deny |
| --- | --- | --- | --- | --- |
| Permission request | `Permission` (warning) | `Allow once` | `Allow ▾`: `For this session`, `Always for this project` | `Deny` |
| Rule request | `Rule` (warning) | `Allow for this run` | `Always for this project` | `Deny` |
| Question | `Question` (info) | `Send answer` | `Skip` is not offered: the agent waits; free-text option is in the body | none (the question has no refuse; footer shows only Primary) |
| Org-chart or settings proposal | `Proposal` (accent) | `Approve` | `Request changes` (opens feedback field, then `Send feedback`) | `Reject` |
| MCP install | `MCP install` (warning) | `Approve install` | `Approve for this run only` where supported | `Deny` |
| Merge review | `Merge` (info) | `Merge into main checkout` | `View diff` (toggles body diff) | `Discard` (confirm via `ConfirmDialog`) |

Proposal cards (MCP servers, skills, org chart) in a work run's tray: see `docs/design/proposal-cards.md` (compact sizing, kind labels, bodies, test ids).

Button names relied on by e2e (`Approve`, `Request changes`, `Send feedback`, `Merge into main checkout`, `Discard`) stay verbatim as the accessible names; `Approve install` is matched by prefix `Approve`. Question copy uses the asking agent's name: "Lead is waiting for your answer" (M2). Terminal runs clear every pending card from the tray (H4); a card whose run ended is never rendered.

### 12.2 Project tab model (M11, M12, L3, L4, L10, H8)

| Level | Items | Notes |
| --- | --- | --- |
| Project tabs (underline, in the project header) | `Live` · `Org chart` · `Settings` | Replaces `Run` / `Org chart` / `History` / `Settings` of 2.2 and the old `Org chart & settings` label. `Live` is the default. |
| `Live` | canvas, tray, composer, side panel with tabs `Agent` · `Plan` · `Log` · `Runs` | The run list stays in the side panel `Runs` tab and always shows its count (`Runs (6)`, M6); the empty state adds `Recent runs` (last 3, Open / Continue). A separate `History` tab is dropped. |
| `Org chart` | editor canvas, inspector, AI draft panel | The AI draft panel (`Revise with the Architect`, `Quick draft`) exists only here and only as the side panel's no-selection state (L3, L4). One primary action; Quick draft sits under an `Advanced` disclosure. |
| `Settings` | project settings with left sub-nav: General, Permissions, Limits, Connection, MCP and plugins, Maintenance | No AI panel (M12). Destructive actions in a `Danger zone` group (L11). |
| App settings (gear in the sidebar footer, full page, `Back`, `Esc`) | Appearance, Notifications, Connections, Defaults for new projects, About | `Notifications` moves here as the single `AppSettings.notifications` switch; the sidebar toggle is removed (H8). `Logs` (open folder) moves into About. Connections (Anthropic, OpenAI, LiteLLM) is a page here; project settings `Connection` only picks one and links to it. Appearance reachable from here fixes H2. |

The sidebar footer keeps only the account card and the gear. Two things named "Logs" no longer exist at app level (L10).

### 12.3 Org-chart proposal diff (M1)

The proposal card body (kind `Proposal`) shows the proposed chart against the current one, never "replaces the chart" alone.

| Change | Marker (icon and text, not color alone) | Row style | Copy |
| --- | --- | --- | --- |
| Added | `Plus` icon, `Added` badge (success) | `--success-soft` background, `--success-text` name | `Added: Reviewer · reports to Lead · Sonnet` |
| Removed | `Minus` icon, `Removed` badge (danger), name struck through | `--danger-soft` background, `--danger-text` | `Removed: Researcher (was reporting to Lead)` |
| Changed | `Pencil` icon, `Changed` badge (warning) | `--warning-soft` background; changed fields listed below the name as `field: old -> new` in `--text-mono` | `Changed: Implementer · model Sonnet -> Opus · reports to Lead -> Orchestrator` |
| Unchanged | no marker | plain; collapsed into `4 unchanged roles` disclosure | |

Order: summary line first (`2 added, 1 removed, 1 changed`, `--text-body-strong`), then Added, Changed, Removed, then the unchanged disclosure. Matching is by role slug; a rename is shown as Changed with `name: old -> new`. The footer follows the Proposal row in 12.1. After approval on a setup run, a result banner sits above the canvas: `Setup complete: architecture, 2 roles, settings applied` with `View org chart` (M1).

### 12.4 Run-status vocabulary (H4, H7, M7, M17)

One vocabulary, six words. Every surface renders from this table through a single `runStatus(run, pending)` mapping; no surface invents labels.

| Status | Meaning | Tone | Icon | Class |
| --- | --- | --- | --- | --- |
| Running | an agent is working | info | spinner dot | `is-running` |
| Needs you | blocked on a decision or question | warning | hand | `is-needs-you` |
| Idle | session open, nothing running, waiting for the next message | neutral | dot | `is-idle` |
| Finished | session ended normally | success | check | `is-finished` |
| Stopped | ended by the user (`End session`, `RunSummary.endedBy: 'user'`) or the limits; reads `Ended when OrgAI closed` when OrgAI quit or crashed while the run was live (`endedBy: 'app'`), on every surface (section 2.5 Status words) | neutral | square | `is-stopped` |
| Failed | ended with an error | danger | alert | `is-failed` |

Surfaces: topbar pill (viewed run; all six), run tabs (open runs plus the viewed one; `+n` opens the overflow menu of hidden runs, M7; every run stays in the History tab), node activity (the root node reads `Finished` or `Stopped` on an ended run, never "Waiting for you"; during a run the activity string is detail, the status word is the ring and the badge), History tab rows (all six, non-interactive chip; the `Viewing` chip is a plain tag, M17). Sidebar dots use Running, Needs you, Idle.

Pill markup: `class="pill is-running"` etc. (a modifier named `is-*`). Never `.live`: that is a layout class (`.live { flex: 1; display: grid }`) and caused the stretched pill (H7). The `pill` base is `display: inline-flex; width: fit-content; max-width: 100%`, so a pill never stretches in a grid or flex column.

### 12.5 Autosave feedback (M10)

One indicator in the topbar, right side, left of the account actions, driven by a global `saveStatus` slice in the store: `{ state: 'idle' | 'saving' | 'saved' | 'error', at?: number, message?: string }`. Every settings surface (org chart edits, project settings, role inspector, app settings, connections) sets it through one `trackSave(promise)` helper.

| State | Text | Style |
| --- | --- | --- |
| idle | nothing rendered (reserved width, no layout jump) | |
| saving | `Saving…` with a spinner | `--text-secondary` |
| saved | `Saved 10:21` (local HH:MM), stays until the next change | `--text-secondary`, check icon |
| error | `Could not save` plus a `Retry` ghost button; message in a tooltip and `aria-live="assertive"` | `--danger-text` |

Surfaces no longer render their own "Saved" text. The indicator is `aria-live="polite"`.

### 12.6 Labels, type scale and spacing utilities

No uppercase labels anywhere. Section titles and group headings are sentence case, `--text-small`, `--weight-semibold`, `--text-secondary` (replaces `MAINTENANCE`, `DEFAULTS FOR NEW PROJECTS`, `QUICK DRAFT`, role chips; L5, M12). No `text-transform: uppercase`, no letter-spacing for labels.

Type scale with roles (sizes in px, floor 12 for readable content per L5; `--text-caption` 11 is only for non-essential meta that is always paired with a larger label):

| Token | Size / line | Role |
| --- | --- | --- |
| `--text-caption` | 11 / 16 | node footer figures, badge counts (never sentences) |
| `--text-small` | 12 / 18 | descriptions, helper text, section titles (semibold), chips |
| `--text-body` | 13 / 20 | default text, controls, transcript |
| `--text-title-sm` | 14 / 20 | card titles, panel headers |
| `--text-title` | 16 / 24 | dialog titles, page section titles |
| `--text-title-lg` | 20 / 28 | page titles, empty-state titles |
| `--text-mono` | 12 / 18 | ids, paths, branch names, aligned figures |

`--text-display` is not used by any view. Weights: `--weight-regular` 400, `--weight-medium` 500, `--weight-semibold` 600.

Spacing scale is the 4 px grid of 4.2. Utilities for layout, so views stop using inline styles: `.stack-1` `.stack-2` `.stack-3` `.stack-4` (vertical flex column, `gap` = `--space-1`, `--space-2`, `--space-3`, `--space-4`) and `.row` (horizontal flex, `align-items: center`, `gap: var(--space-2)`, wraps with `.row-wrap`).

New token to add to `tokens.css` (UI lead): `--edge-message`, the colour of message edges between agents on the live canvas, distinct from `--edge`. Dark `#5d8bd6` (about 5.5:1 on surface-0), light `#2f67b4` (about 5.3:1 on surface-0); both clear the 3:1 non-text minimum, UI lead to verify. Plus the status-pill state set (`--state-*` already exist) and `--weight-*`.

### 12.7 Layers, container breakpoints and panel sizes

Layers (z-index): canvas 0, canvas controls 5 (inside the frame, docked to canvas corners only), side panel and tray 6, popover and menu 40, dialog 50, toast 60. `--z-sheet` is retired; nothing else floats.

Container breakpoints (container queries on the `CanvasFrame` and `SidePanel` containers, not the window). Revision 3a: where the table says "beside", it applies only at a frame of 1500 x 560 px or more; narrower or shorter frames stack the tray under the stage:

| Name | Container width | Behaviour |
| --- | --- | --- |
| `cq-sm` | under 640 px | tray below the canvas; side panel collapsed to a rail; toolbar actions icon-only |
| `cq-md` | 640 to 899 px | tray below the canvas; side panel overlays nothing, sits beside at 280 px |
| `cq-lg` | 900 to 1279 px | tray beside the canvas (360 px); side panel 320 to 400 px |
| `cq-xl` | 1280 px and up | tray beside, side panel 400 px, toolbar with labels |

Panel sizes: sidebar 232 / rail 56; project header 52; run bar 44; side panel `clamp(280px, 28cqi, 440px)`, collapsible via a handle (persisted); tray 360; tray body cap 320 px; composer min 72.

Hierarchy by view, in reading order:

| View | 1024 x 640 (sidebar collapsed to the rail, side panel collapsed unless a node is selected) | 1600 x 900 |
| --- | --- | --- |
| Live | 1 canvas (about 700 px wide) and tray below it when a decision exists; 2 status pill and run bar; 3 composer; side panel opens as a 280 px column on selection and takes the tray's place only if the user opens it | 1 canvas; 2 tray beside it (360) when present; 3 side panel 400 always open; 4 run bar and composer |
| Org chart | canvas full width; inspector or AI panel replaces the canvas's right 280 px only while a role is selected | canvas, inspector 360 always docked, AI panel in the same slot |
| Settings | sub-nav collapses to a top select; one 720 px column | sub-nav 200 + content 720, extra space left empty |
| Projects | grid 2 columns (min 280) | grid 4 columns |

### 12.8 Layout regions API and new primitives

`components/layout/CanvasFrame`: a CSS grid with named areas, container-type `inline-size`. Slots: `toolbar` (top row, in flow, 44 px), `canvas` (fills, `min-height: 0`), `tray` (decision tray, rendered only when it has children; placement per 12.1). No slot is absolutely positioned. `components/layout/SidePanel`: props `title`, `collapsed`, `onCollapsedChange`, `width` (clamped), `children`; header with a collapse `IconButton`; when collapsed it is a 40 px rail with its tab icons.

New primitives (all in `components/ui`, tokens only, both themes): `ConfirmDialog` (replaces the five `confirm()` calls: delete project, remove role, discard branch x2, remove OrgAI files; title names the object, destructive button repeats the verb, focus on Cancel; `useConfirm()` promise helper), `Input`, `Textarea` (with `invalid` and an error line bound by `aria-describedby`, M13), `Checkbox` (native input kept in the DOM), `IconButton` (the `aria-label` prop is required by type; tooltip repeats it). Booleans use `Switch`, not the `.check` pill (M18).

Also (UX findings, decided here): project cards are real `button` or `a` elements, a skip link precedes the sidebar, org-chart nodes open the inspector on Enter or Space (H6, M15); `Add role` asks `Reports to` and states side effects in the inspector (M8); an empty New project Name derives from the folder (H1); `Mock adapter` checkbox appears in the New project form when `AppInfo.mockAdapter` is true, with a persistent `Mock mode: no tokens are spent` badge in the shell (M3).
