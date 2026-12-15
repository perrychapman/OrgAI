# Live run view (`Live`, `LiveVolume`)

> Watch one run of a project as it happens: who is working, on what, what it costs, and answer what it asks, without leaving the page.

| | |
| --- | --- |
| Screens | `../screens/Live.dark.jpg`, `../screens/Live.light.jpg`, states: `../screens/Live.t6.dark.jpg`, `../screens/Live.t10.dark.jpg`, `../screens/Live.t13.dark.jpg`, `../screens/Live.t20.dark.jpg`, `../screens/Live.t25.dark.jpg`, `../screens/Live.t30.dark.jpg`; volume: `../screens/LiveVolume.dark.jpg`, `../screens/LiveVolume.light.jpg`, `../screens/LiveVolume.t3.dark.jpg`, `../screens/LiveVolume.t8.dark.jpg`, `../screens/LiveVolume.t14.dark.jpg`, `../screens/LiveVolume.t19.dark.jpg`, `../screens/LiveVolume.t22.dark.jpg`, `../screens/LiveVolume.t30.dark.jpg`, `../screens/LiveVolume.t42.dark.jpg` |
| Reference markup | `../reference/Live.html` (and `Live.t6.html` … `Live.t30.html`), `../reference/LiveVolume.html` (and `LiveVolume.t3.html` … `LiveVolume.t42.html`) |
| Generator | `../source/p-live.mjs` (scripted run, stream, node), `../source/p-volume.mjs` (22 agents), `../source/p-dock.mjs` (resizer, message box, selectors), `../source/p-panzoom.mjs` (drawer, stage, minimap), `../source/site.mjs` (`runtabs`, `ctx`, `tabsInset`) |
| Replaces | `src/renderer/src/views/LiveRunView.tsx:162-1696`, `components/RunActions.tsx:34-114`, `components/RunMeta.tsx:322-718` (placement only), `components/RunTabs.tsx:414-554` (styling), `components/TranscriptPanel.tsx:332-644` (Conversation tab), `components/Composer.tsx` (run use), `components/LiveModelSwitch.tsx:164-185` (trigger only), `components/runSettings/RunSettingsRow.tsx:18-30` (live surface), `components/AgentNode.tsx`, `components/DoneGroupNode.tsx`, `components/canvas/CanvasMinimap.tsx`, `components/canvas/PlanStrip.tsx`, `components/layout/SidePanel.tsx` (run use) |
| Build stream | P12 Run view (the message box comes from F7, the decision cards from P3), in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Live run view, dark](../screens/Live.dark.jpg)

The other six side-panel tabs are in [RunTabs.md](RunTabs.md). This file covers everything around them: session tabs, context row,
canvas, drawer, resizer, side panel frame, message box and the Conversation tab.

## 1. What it replaces

This page replaces the run workspace in `views/LiveRunView.tsx`. Do not keep the old layout beside it: the `run-strip`,
`run-body`, `canvas-frame` / `frame-toolbar` / `frame-stage` / `frame-tray` / `frame-footer` (`components/layout/CanvasFrame`),
`live-composer-region`, `side-panel` (run use), the `.run-*` and `canvas-drawer.css` styles and the `entry tool_use` /
`entry tool_result` rows are removed as the page lands. The new markup uses the `og-` classes of `../orgai.css`.

What exists today (kept as behaviour, rebuilt as markup):

| Part | Today | Kept |
| --- | --- | --- |
| Workspace | `LiveRunView` renders `run-strip` (RunTabs + RunActions) then one `RunView` per session chain inside a `ReactFlowProvider` keyed `${project.id}:${chainKey}` (`LiveRunView.tsx:175-193`); with no run, `NewRunPage` or an assistant start page (`:186-190`). | Keyed provider, chain keying, New run and assistant start pages (other specs). |
| Session tabs | `RunTabs` (`RunTabs.tsx:414-554`): one tab per chain, status dot and word in the accessible name, `+n` overflow menu, tab context menu (Open in new window, Hide; `:370-383`), New run `+` (Ctrl+T), Hide (×, Delete, Ctrl+W; `:102-125`, `:312-330`), arrow / Home / End roving. | All of it. Only the styling changes. |
| Run actions | `RunActions` (`RunActions.tsx:72-112`). | Every control, see section 3.2. |
| Run details | `RunMeta` line in the dock header, `RunStatusChip` in the drawer, Run details popover when the dock is closed (`LiveRunView.tsx:1349-1351`, `:1418-1436`, `:1671`); fold by `data-prio` (`RunMeta.tsx:126-235`). | Every chip, see section 3.3. |
| Canvas | React Flow (`LiveRunView.tsx:1534-1558`): `fitView`, `fitViewOptions { padding, maxZoom: 1 }`, `minZoom 0.3` (default max 2), `nodesConnectable false`, `elementsSelectable`, `deleteKeyCode null`, `edgesFocusable false`, every node `draggable: false` (`:642`, `:659`), `onNodeClick` selects (`:783`), `onNodeDoubleClick` opens the one-agent view (`:806`), `onPaneClick` deselects (`:1544`). Keys on the focused canvas: `+`/`=` zoom in, `-`/`_` zoom out, `0` fit, all 150 ms or 0 under reduced motion (`:1071-1084`). Minimap bottom-left, pannable and zoomable (`CanvasMinimap.tsx:67-69`). | All, except the re-fit rule (section 5, N2) and the minimap corner. |
| Re-fit | Re-fits on a topology or layout change after any glide (`:611-624`), on a change in open decisions (`:882-898`), on a container resize, debounced 100 ms (`:1013-1068`), when the stage is shown again (`:584-593`, `:1049-1060`). Fit options come from `fitOptions` (`lib/canvasFit.ts:49-54`): padding 25% (12% radial), `maxZoom 1`, a 0.8 floor on stages under 300 px, a top inset so the chart clears the drawer. | Fit options. The automatic re-fits change (N2). |
| Folding | "Hide finished agents" (on by default, `orgai.collapseFinished`, `LiveRunView.tsx:100`, `:149-155`): a settled report folds 6 s after it ends (`COLLAPSE_GRACE_MS`, `src/shared/view/foldFinished.ts:15`) into one `DoneGroupNode` per visible ancestor; expanding is per group (`LiveRunView.tsx:534-555`). | The switch, the grace period and the expand. The fold threshold changes (N4). |
| Arrival | New nodes pop once (`useNodeArrival`, at most 12 at once, `lib/canvas.ts:461-465`); at most 12 working nodes breathe (`breatheIndex`, `lib/canvas.ts:450-460`); live reporting edges are dashed and `animated` unless reduced motion (`LiveRunView.tsx:703-717`). | Pop-in and the 12 cap. Edges change (N3). |
| Dock | `SidePanel` label "run panel", `testId run-dock`, `persistKey run`, `autoCollapseBelow 900`, `railless`, `autoAsRail` (`:1656`). `data-dock` = `open` / `hidden` (only the user's Hide, saved `orgai.sidePanel.run`) / `rail` (under 900 px with no saved choice, or no room) (`:388-403`). Everything stays mounted while hidden. Drag-resizable: min 280 px (`lib/panelWidth.ts:6`), max from the room left for a 280 px canvas, default `clamp(280px, 28cqi, 400px)` (`styles/run.css:457`), width saved in `orgai.sidePanelW.run` (`SidePanel.tsx:11`), keys: arrows 16 px, Shift 64 px, Home / End, double-click or Enter resets (`components/layout/ResizeHandle.tsx`). | States and mounting rules. Width rules change (N6). |
| Composer region | One mounted element for every dock state (`:1584-1654`): settings row (`live-settings-bar`, `LiveModelSwitch`, `EffortReadOnly`, `LivePermissionMode`, `GoalReadOnly`, `:865-872`), then `Composer`, or the superseded notice (`composer-superseded`, Go to latest) or the ended assistant notice (`assistant-ended`). Send mode reply / continue / new (`:828-850`). | All of it, in the new box (section 3.7). |
| Decisions | `FrameTray` "Decisions" under the stage: `RunHoldCard` then `DecisionTray` with one card per open rule request, question, proposal, merge review, permission and install (`:1174-1222`, `:1566-1581`). Focus rules: `focusDecision` waits for key-up (`:905-936`); Ctrl+. or Alt+D jumps (`:955-965`). | All rules. Placement changes (N7). |
| Menu handlers | `canvas-zoom-in`, `canvas-zoom-out`, `canvas-fit`, `toggle-hide-finished`, `toggle-conversation`, `go-to-decision` (`:977-990`). | All six. |
| Scenes | Pocket Office and Factory Floor replace the React Flow stage (`:1516-1532`). | Scenes are out of scope; their chrome follows the kit (section 2). |

Store slices and actions used and kept: `runs`, `selectedAgentId` / `selectAgent` (`store/useAppStore.ts:541`), `sideTabByRun` /
`setSideTab` (`:404`, `:411`), `runLayoutByRun` / `setRunLayout` (`:406`, `:409`), `interrupt`, `stopRun`, `decide`
(`:619-621`), `sendMessage`, `continueRun` (`:603-605`), `startRun`, `startRetro` (`:580`, `:594`), `composerFocusToken`,
`pendingDecisionFocus`, `chainFocusRun`, `chainLoadLimit`, `loadChain`, `loadEarlierSessions`. IPC through the preload
`runs` API (`src/preload/index.ts:170-193`): `interrupt`, `stop`, `send`, `continue`, `decide`, `switchModel`,
`setPermissionMode`, `resumeNow`, `get`, `pendingCards`, `listLive`.

## 2. Layout

Board size 1440 × 900. Page is `.og-page.is-full` (canvas page). Top to bottom:

1. **Top bar** `.og-top` (shell, not this page): project name, kind chip, project tabs with Live selected, "Needs you · N".
2. **Session tabs** `.og-runtabs` (min 36 px): one `.og-runtab` per open session chain, then `.og-runtab.is-new` (+), a spacer, and
   the summary `.og-muted` ("3 sessions · 1 running · 1 needs you"). Scrolls sideways, no scrollbar.
3. **Context row** `.og-ctx` (min 44 px): status sentence `.og-sum` left; actions right.
4. **Run area** `.og-live.has-split`, grid `minmax(0, 1fr) var(--gutter) auto`, fills the rest of the height
   (`grid-template-rows: minmax(0, 1fr)`, min 480 px):
   - **Canvas** `.og-canvas.is-pz` (radius xl, dotted backdrop, `overflow: hidden`). Inside, absolutely placed:
     drawer `.og-drawer` top-left (12 px inset, z 3); minimap `.og-minimap.is-run` top-right (104 × 64, 12 px inset);
     stage `.og-stage` (inset 0) holding `.og-pan` (the transformed layer) with `.og-tree.is-spawn` (up to about eight agents)
     or `.og-vol` (more); plan strip `.og-planstrip` bottom (12 px inset left, right and bottom).
   - **Resizer** `.og-resizer` in the gutter column (role separator).
   - **Side panel** `section.og-card.og-dock` (width 448 px default, 360 to 720 px): `.og-tabs.is-inset` (seven tabs), then
     `.og-dock-scroll` (the only scroller; `is-tail` on Conversation, so it sticks to the bottom), then `.og-dock-foot`
     with `.og-composer`.

Breakpoints (against the page container, SPEC section 2):

| Width | Change |
| --- | --- |
| 1440 | As drawn. |
| ≤ 1180 | Sidebar becomes the 56 px rail (shell). |
| ≤ 1100 | `.og-live.has-split` becomes one column (`orgai.css:779`): the side panel drops under the canvas, its width is `auto`, the resizer is hidden, `.og-dock-scroll` stops scrolling on its own (`orgai.css:306-309`). |
| ≤ 760 | The whole page scrolls as one; controls grow to 44 px (36 px for `is-sm`). |

Dock states stay: `data-dock="open"`, `"hidden"` (only the user's Hide; also hides the message box) and `"rail"`. See
section 11 for how the 1100 px stacking meets today's 900 px rail rule.

Scenes (Pocket Office, Factory Floor): the scene replaces `.og-stage` only. The drawer, plan strip, resizer, side panel and
context row are the kit's; the scenes keep their own tokens and their own controls along the stage's top edge (the drawer
sits above the stage, not over it, as today `LiveRunView.tsx:1354`).

## 3. Elements

### 3.1 Session tabs

| Element | Classes | Shows (data and where it comes from) | States | Behaviour |
| --- | --- | --- | --- | --- |
| Session tab | `a.og-runtab` (`is-active`) | `.og-dotm` status dot, "R15 · Rename the notes route" (run tag and short title, `runTag`, `displayRunName`), `.og-runtab-x` | dot: `is-working`, `is-needs`, plain (idle, ended); active: glass, 600, 2 px accent inset | Click or Enter opens the session. Status word stays in the accessible name (`RunTabs.tsx:211`). |
| Hide (×) | `.og-runtab-x` | "×", `aria-label` "Hide R15" (code: `Hide ${tag}`), title from `hideTitle` | hover | Hides the tab; a live session keeps working; an idle one with nothing pending ends (`RunTabs.tsx:133-137`). Board labels it "Close": code wins. |
| New session | `a.og-runtab.is-new` | "+" | | Opens New run (Ctrl+T). Code label "New run" (assistants: `newSessionLabel`). Board: "New session". Code wins. |
| Overflow | not drawn | `+n` menu | | Not designed: keep `RunTabs.tsx:496-540`, as a `.og-runtab` with the `.og-pop` menu. |
| Summary | `.og-muted` | "3 sessions · 1 running · 1 needs you" (counts of open tabs by status) | parts with 0 are left out ("1 session" on `LiveVolume`) | Text only. New. |

### 3.2 Context row

**(owner, 2026-12-13) There is no context row.** The canvas card and the side panel start directly under the session tabs.
The status sentence is the first line of the Run details popover (button in the canvas drawer, section 3.3); no status
mark or word is drawn anywhere else (the tab's dot carries the state). Interrupt turn and End session are quiet icon
buttons in the message box, left of Send and set apart by a hairline; Send is an icon too (Start, which spends, stays
text). Save as project and Org retrospective sit in the same slot. The table below is the old row, kept for the names,
states and help text, which stay.

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Status sentence | `p.og-sum` with `.og-status` | `<status word> <b>R15</b> · step 2 of 4 · 4m 0s · $0.60 of $5`. Word from `statusOfRun` (`src/shared/view/runStatus.ts`); step from `planProgress`; elapsed from the wall time (`liveDuration`, `RunMeta.tsx:293-305`); cost from the run total (`RunMeta.tsx:398-404`, every chain session); "of $5" is `RunSummary.runBudgetUsd` (`src/shared/types.ts:3734-3735`), left out when there is none. Before a plan: "planning". Volume layout: "22 agents" in place of the step (`LiveVolume`). | `.og-status` `is-working` Running, `is-needs` Needs you, `is-done` Finished, plain Idle / Stopped / Paused, `is-failed` Failed | Updates from the same events (6a). Unknown cost: "Not priced" or "$0.84+", never $0 (SPEC 4). Not live-region: the existing frame announcer speaks changes. |
| Interrupt turn | `button.og-btn` | "Interrupt turn" (board: "Interrupt"; code wins) | disabled unless `status === 'running'` (`RunActions.tsx:76`) | `interrupt()`; help "Stops this turn. The session stays open." as described-by. Shown while the session is open. |
| End session | `button.og-btn.is-ghost` | "End session" | always its words | `stopRun()`; help "Optional. Stops the session and all its agents." (`RunActions.tsx:69`, `:80-86`). |
| Save as project | `button.og-btn` (`is-primary` when first) | "Save as project" | disabled with reason when `canPromote` fails | Not designed: keep (`RunActions.tsx:89-103`), in this row after an ended Chat session; opens `SaveAsProjectDialog`. |
| Org retrospective | `button.og-btn` | "Org retrospective" | primary when it is the only action | Not designed: keep (`RunActions.tsx:104-110`), in this row once a work run has ended; help names the Architect model and "Spends tokens." |
| Replay demo | — | — | — | Canvas helper only. Do not build. |

`data-testid="run-actions"` and `role="group" aria-label="Run actions"` move to the right part of the row.

### 3.3 Run details: every RunMeta chip and where it goes

The board's sentence carries status, run, step, elapsed and cost. Everything else in `RunMeta` is not designed and is kept
in a **Run details** popover: an icon button (Info icon, label "Run details") in the canvas drawer, outside its collapsible
body (owner, 2026-12-13; was: at the end of the status sentence), opening the sentence first and then `.og-pop` listing every chip as a row with its label (today's `variant="list"`, `RunMeta.tsx:373-389`).
The line variant and its fold (`useMetaFold`) are no longer needed in the run view (open question 11.6).

| Chip (test id) | Today | Design |
| --- | --- | --- |
| Status (`run-meta-status`, `data-run-status`) | drawer, never folds (`RunMeta.tsx:322-331`) | (owner, 2026-12-13) Not drawn outside the popover: it is the word in the popover's first line (test id and `data-run-status` kept there). |
| Wall time (`run-meta-wall`) | prio 4 | Context row sentence. Words keep `wallTimeLabel` in the popover. |
| Cost (`run-meta-cost`) | prio 2; "Cost unknown" when unpriced | Context row sentence (with limit). Popover row too. |
| Plan steps (`run-meta-steps`, button) | prio 5, opens Plan tab | Context row sentence "step N of M"; the plan strip and its "Plan" link open the Plan tab. Popover keeps the button. |
| Agents (`run-meta-agents`) | prio 3 | Volume: sentence and drawer count chip. Others: popover. |
| Permission mode (`run-meta-permission`) | prio 1, never folds, safety cue | The Permissions selector in the message box shows it (3.7). While the dock is hidden or the message box has no permission control: popover row. Keep `data-mode`, `data-next`, `data-tone`. |
| Model (`run-meta-model`) | prio 5, omitted when the composer shows it | Model selector (3.7); popover when the message box is hidden. |
| Working / ready (`run-meta-staffing`, `run-meta-working`, `run-meta-ready`) | prio 7 | Volume: drawer chip "N working". Popover row everywhere. |
| Files (`run-meta-outputs`, button) | prio 4, opens the file pane | Popover row (opens the pane). Files tab count too. |
| Revision (`run-meta-revision`, button) | prio 5 | Popover row. |
| Knowledge recorded (`run-meta-recorded`, button) | prio 8, engagements | Popover row. |
| Sessions (`run-meta-sessions`) | prio 8 | Popover row; also the session tab summary. |
| Scheduled (`run-meta-scheduled`, button) | prio 6 | Popover row (opens Schedules). |
| Setup kind (`run-meta-kind`) | prio 5 | Popover row. |
| Chat folder, Chat access (`run-meta-access`) | prio 6, 3 | Popover rows (Chat has its own page spec; this is the fallback). |
| MCP workspace (`run-meta-workspace`) | prio 6 | Popover row. |
| Started | prio 10 | Popover row. |
| Auto-continues | prio 9 | Popover row. |
| Ask · one assistant (`run-meta-ask`) | prio 6 | Popover row. |
| Planning (`run-meta-planning`) | prio 6 | Popover row. |
| Team files pointer | prio 9 | Popover row. |
| More (`run-meta-more`, `run-meta-more-panel`) | fold menu | The Run details popover takes `run-details` / `run-details-panel` (today's drawer test ids, `LiveRunView.tsx:1431-1432`). `run-meta-more*` go; update `e2e/runs.mjs` in the same change. |

`RunMetaAnnouncer` (`RunMeta.tsx:338-363`) stays mounted once per run view.

### 3.4 Canvas drawer: every control and where it goes

Board drawer: `.og-chip` "Org chart ▾", `.og-zoomgrp` (− / 100% / +), Fit, Find, View, and on `LiveVolume` the count chips.

| Control today (test id) | Today (`LiveRunView.tsx`) | Design |
| --- | --- | --- |
| Collapse toggle (`canvas-drawer-toggle`, `orgai.canvasDrawer`) | `:1406-1417` | Not designed: keep as the drawer's first ghost icon button; collapsed shows the toggle (and Conversation when the dock is closed). Status no longer lives here, so the collapsed handle carries no status. |
| Status chip (`run-meta-status`) | `:1418` | Moves to the context row. |
| Run details popover (`run-details`) | `:1421-1436` | Moves to the context row (3.3). |
| Scene switch (`canvas-theme-trigger`, `canvas-theme-menu`, `canvas-theme-option`) | `:1439` | "Org chart ▾" chip, opening `.og-pop` with Org chart, Pocket Office, Factory floor. Keep test ids. |
| Find an agent (`find-agent`) | `:1440` | "Find" ghost button; opens the Agents tab and focuses its search (`openAgentFinder`). Today shown inline only with more than five agents (`lib/canvasToolbar.ts`); the board shows it always. |
| Show filter (`agent-filter`, `agent-filter-all/working/waiting`) | `:1441` | Not designed: keep in the View menu. On `LiveVolume` the count chips (below) show the counts. |
| Output pane toggle (`output-pane-toggle`) | `:1445` | Removed by P16: the file card and the Files tab count replace it ([FileSheet](FileSheet.md) section 1). Until P16 lands, keep it as a ghost icon button before the zoom group. |
| Zoom out / in / Fit | `CanvasZoom` `:1683-1696`, "Fit to view" | `.og-zoomgrp` (Zoom out "−", percentage, Zoom in "+") and "Fit". The zoom percentage is new (N1). Keep the label "Fit to view" as the accessible name; the visible word is "Fit". |
| Load earlier sessions | `:1447-1449` | Not designed: keep as a ghost button after View while there are earlier sessions. |
| View menu (`canvas-style-button`, `canvas-style-popover`, `view-fold-row`) | `:1450-1462`, `CanvasViewMenu.tsx:85-144` | "View" ghost button, same popover and rows: Find, Show filter, zoom (when not inline), layout toggle, "Hide finished agents" switch, canvas style, legend. |
| Layout toggle (`run-layout-toggle`) | `:1463-1474` | Not designed: keep, in the View menu (it already lives there when the row is short). |
| Conversation (`dock-show`, unread dot) | `:1479-1499` | Not designed: keep at the drawer's end while the dock is hidden or a rail, with its unread dot (`motion-breathe`). |
| Count chips | none | `LiveVolume`: `.og-chip` "22 agents", `.og-chip.is-working` "4 working", `.og-chip.is-needs` "N needs you" (hidden at 0). New, renderer only, from `agentCounts` (`lib/canvasAgents.ts`). Board says "1 agents" at one agent: build "1 agent". |

### 3.5 Canvas

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Stage | `.og-stage` > `.og-pan` | React Flow viewport (the board's `og-pan` transform stands in for it) | `is-panning` cursor grabbing | Pan, zoom, select: section 4. |
| Agent card (up to about eight agents) | `.og-node` (184 px; as built 240 px, `impl/P12.md`) | `.og-avatar` initials in the role hue; name (600); model (`og-row-meta`, friendly name); `.og-status` word; activity line `.og-node-act` (bare `.og-ico`, tool name `b`, target); running bar `.og-pulse`; foot: tokens ("8.1k tok") and time ("2m 48s") in mono | `is-working` (working ring, `--working` line, pulse on); `is-needs` (amber border, "Needs you", "Asked: npm install …"); `is-selected` (accent border); idle (no ring); done ("Finished", "Last: Bash npm test") | Click selects, double-click opens the one-agent view. Activity line rules: SPEC 6a. |
| Reporting line | `.og-tier` connectors, `.og-vflow` dot | Parent to child | working: `--working` with a moving dot; done and idle: `--border-strong` | Draws when the agent appears (N3). |
| Volume: lead agent | `.og-vnode.is-root` (200 px) | Orchestrator, status dot, "Watching 4 leads" / "Planning the rename" / "Finished · merged to main" | `is-working`, `is-done` | |
| Volume: lead | `.og-vcol` > `.og-vnode` (154 px) | name, dot, tally "2 of 5 working" / "5 of 5 finished" / "1 waiting on you" / "Planning its part" / "Wrapping up" | `is-working`, `is-needs` (amber, also when one report needs you), `is-done`; column `is-live` carries the line dot | See N5. |
| Volume: report | `.og-vstack` > `.og-vrow` | role mark, name, one-line action ("Edit src/app.ts") | `is-working`, `is-needs` ("Asked: allow npm install?"), `is-done` (quiet, name 400, tick, no action) | Click selects. |
| Volume: fold | `button.og-vmore` | "+ 5 finished" folded; "Fold 5 finished" unfolded | shown at 3 or more finished under a lead | Toggles the fold for that lead (N4). |
| Minimap | `.og-minimap.is-run` | the chart in small, viewport box `b` | | Top-right (today bottom-left). Keep pannable and zoomable. `aria-label` "Run minimap". |
| Plan strip | `.og-planstrip` | "Step 2 of 4" (600), step title (muted), `.og-meter.is-steps` (done `--success`, current `--working`), link "Plan". Before a plan: "Planning", "Reading the request" is sample. Done: "All 4 steps done". | hidden when the run has no plan (as today `:1561`) | Click or "Plan" opens the Plan tab (shows the dock first). Keep `data-testid="plan-strip"`, `data-plan-status`. |
| Hold card | not drawn | `RunHoldCard` | | Not designed: keep, see N7. |

### 3.6 Side panel frame

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Resizer | `.og-resizer` (role separator) | one 4 × 36 px grey grip, centred vertically on the panel's left edge (owner, 2026-12-13: never a second grip at the top) | hover, focus and drag: 72 px violet grip and a full-height line; `.og-live.is-resizing` while dragging | N6. Keep `data-testid="side-panel-resize"`. |
| Tabs | `.og-tabs.is-inset` > `.og-tab` | Conversation, Agents, Plan, Usage, Files, Knowledge, Logs | `is-active` underline | The set stays conditional (`lib/runTabs.ts:72-79`): Agents, Plan, Files, Knowledge only when the run has them. Counts today (Agents, Files, Logs errors) are not drawn: keep as `.og-count` after the label. First tab is "Conversation" (today the panel's first tab says "Transcript", `TranscriptPanel.tsx:349`; the stage strip already says "Conversation"). Keep test ids `side-tab-transcript` (rename only the label), `side-tab-agents` and the rest. |
| Hide | not drawn | today the SidePanel Hide button | | Not designed: keep as a ghost icon button at the right end of the tab row ("Hide run panel"). |
| Run tag and title | not drawn | today "R15 Conversation" or the selected agent's name (`TranscriptPanel.tsx:550-572`) | | Dropped: the session tab and the context row name the run. Selected-agent details move to the Agents tab (RunTabs.md). |
| Show thinking | not drawn | checkbox (`TranscriptPanel.tsx:565-569`) | | Not designed: keep as a ghost toggle at the top of the Conversation tab. |
| Load earlier sessions (`chain-load-earlier`) | not drawn | first row of the stream | | Keep (`LiveRunView.tsx:1140-1166`). |
| Chain divider (`chain-divider`), omitted row (`chain-omitted`) | not drawn | | | Keep in the stream as `.og-item.is-step`-style rules with the session's name. |
| Jump to latest (`conversation-jump`) | not drawn | | | Keep, shown while the user has scrolled up. |

### 3.7 Message box

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Box | `.og-dock-foot` > `.og-composer` | textarea, then `.og-setbar.is-up.is-dock` | `:focus-within` border only (SPEC 13.1) | Pinned under every tab. |
| Field | `textarea` (`aria-label` "Message") | placeholder | | Code placeholder wins: "Your reply" / "Your answer" / `ASSISTANT_REPLY_LABEL` / the ended copy (`LiveRunView.tsx:843-850`). Board: "Message the team" (flag 6). Mode label ("Replying to Orchestrator", `:832-841`), hint line, notices (`composer-cut-notice`, session block, `:1619-1635`), image paste and drop: not drawn, keep above the field. |
| Model | `.og-selwrap` > `button.og-sel.is-compact` (chip icon, value, chevron) | friendly model name ("Opus 5.5"); "Next message: …" when ended | `is-open` | Opens the existing searchable picker grouped by connection with exact ids (`ModelPickerList`), not the board's three options. Footer note keeps `live-model-help` and `live-model-pending` copy. Keep `live-model-switch`, `live-model-change`, `live-model-current`, `live-model-picker`. Rules in section 4. |
| Effort | `button.og-sel.is-compact` (gauge icon) | "Medium" (code labels `EFFORT_LABEL`, "Model default" unset) | | Today read-only on a live run (`EffortReadOnly`, `run-effort-readonly`). The board draws a working selector: N8. |
| Permissions | `.og-selwrap.is-end` > `button.og-sel.is-compact` (shield icon) | short mode name | | `LivePermissionMode` behaviour (confirm a widening). Code names win: "Ask before risky actions", "Edit freely, ask for commands", "Go ahead within the rules", "Never ask", "Plan only", "Skip all checks" (`lib/permissionWords.ts:11-18`); the board's "Ask before every change" and "Follow the rules" do not exist. Short forms on the chip need a list (flag 6). Footer "Asking less than now is confirmed first." Keep `run-permission-change`, `run-permission-note`, `run-permission-interrupt`. |
| Goal | not drawn | `GoalReadOnly` (`run-goal-readonly`) | | Not designed: keep as a fourth compact chip (read-only) when the run has a goal (`:870`). |
| Send | `button.og-btn.is-primary.is-sm.is-icon` (arrow up) | `aria-label` = the primary label: "Send", or "Start" when the run can only start anew (`:842`) | disabled while nothing to send or busy | Enter sends, Shift+Enter new line (`Composer.tsx:15`). The board's title "Send (Ctrl Enter)" is wrong for this box: code wins. |
| Superseded / ended | not drawn | `composer-superseded` "This conversation continues in R16." + "Go to latest"; `assistant-ended` | | Keep, in place of the box (`:1588-1610`). |

### 3.8 Conversation tab

One stream, oldest first, pinned to the newest while the user has not scrolled up (`.og-dock-scroll.is-tail` >
`.og-feed`, `aria-live="polite"` on the board). Items per SPEC 6a:

| Item | Classes | Shows | From (normalized `RunEvent`) |
| --- | --- | --- | --- |
| Your message | `.og-item.is-user` | right-aligned `--accent-soft` bubble, text and images | `transcript` entry `user` |
| Agent message | `.og-item.is-say` | 24 px agent mark, name (600), text (Markdown as today) | `transcript` entry `text` of any agent (today only the root's, N9) |
| Tool call | `.og-item.is-tool` | 20 px `.og-ico` tile in the agent's hue with the kind icon; tool name (mono 600); target (mono, ellipsis); result right (mono) | `transcript` `tool_use`; result from the matching `tool_result` |
| Tool running | `.og-item.is-tool.is-running` | `--working-soft` row, "Running" with an 8 px blinking dot | `tool_use` with no `tool_result` yet and the agent in state `tool` |
| Tool failed | `.og-item.is-tool.is-failed` | result in `--danger-text`, danger rim on the tile | `tool_result.isError` or `humanizeToolResult(...).failed` |
| Hand-off | `.og-item.is-hand` | corner-down-right tile, "Orchestrator handed step 3 to Tester" | `agent.upsert` of a new child (spawn), with the plan step it was given when `staffing.updated` or the plan names one |
| Step mark | `.og-item.is-step` | list-checks icon (no tile), "Step 2 of 4 · Update the tests", hairline | `plan.updated` where a step turned `in_progress` |
| Decision | `.og-item.is-ask` | amber block: "Needs you", the question, the command (`pre.og-code`), Allow once / Allow for session / (Always allow in this project) … Deny apart at the right | `permission.request` (and the other card kinds, N7) |
| Answered | `.og-item.is-ask.is-answered` | one quiet line "You allowed this once" / "You denied this" plus the command | the `*.resolved` event |
| Kept rows | existing | knowledge write and read rows, output write rows, self-help rows, skill loads, peer notes, media, harness lines, thinking (behind Show thinking) | as today (`TranscriptPanel.tsx:424-490`); restyled as `.og-item` lines with the matching icon |

Icon per kind (SPEC 6a; one mapping for stream, card, Home and Agents tab): Read `file-text`, Search `search`, Edit `pencil`,
Run `square-terminal` (also unknown tools), Merge `git-merge`, Skill `book-open`, Service `plug`, Web `globe`, Hand-off
`corner-down-right`, Step `list-checks`, Decision `circle-help`, Watching `eye`. Today's `ToolKind` icons
(`TranscriptPanel.tsx:87-100`: ask, plan, propose, permission, edit, read, run, search, agent, message, knowledge, other) map
onto these; `plan`, `propose`, `permission`, `agent`, `message`, `knowledge` need a row in the mapping table (flag 7).

## 4. Interactions

| Input | Does | Calls | Status |
| --- | --- | --- | --- |
| Click a session tab, Enter / Space | opens that session | `openRun` | Exists (`RunTabs.tsx`) |
| × on a tab, Delete, Ctrl+W | hides the tab | `hide` (`RunTabs.tsx:295-310`) | Exists |
| + , Ctrl+T | New run | `openDraft` | Exists |
| Arrow Left / Right, Home, End on tabs | roving focus | | Exists (`RunTabs.tsx:312-330`) |
| Interrupt turn | stops the turn | `interrupt()` → `runs.interrupt` | Exists |
| End session | ends the session | `stopRun()` → `runs.stop` | Exists |
| Save as project, Org retrospective | dialog; Architect retrospective (spends) | `SaveAsProjectDialog`, `startRetro` | Exists |
| Run details button | popover with every RunMeta fact | | Changed (moves from the drawer) |
| Drag empty canvas | pans | React Flow `panOnDrag` default | Exists |
| Wheel, pinch | zooms about the pointer, 30% to 200% | React Flow defaults, `minZoom 0.3` | Exists |
| + / = , - / _ with the canvas focused | zoom step, eased 150 ms (0 reduced) | `zoomIn` / `zoomOut` (`:1081-1082`) | Exists |
| 0 with the canvas focused | Fit | `fitView(fitOpts)` (`:1083`) | Exists |
| Zoom out / Zoom in buttons | zoom step ×1.2, eased 150 ms | `zoomOutCanvas` / `zoomInCanvas` (`:129-134`) | Exists |
| Fit | fits, never above 100% | `fitCanvas` (`:135-137`) | Exists; also clears the "user moved" mark (New, N2) |
| Click agent | selects (canvas, Agents tab, Usage scope) | `selectAgent` | Exists |
| Double-click agent | one-agent view (`AgentFocus`); Escape or "Back to chart" returns focus to the opener | `openAgentView` (`:785-806`) | Exists |
| Click empty canvas | deselects | `selectAgent(null)` | Exists |
| Enter / Space on a focused agent | selects | `onCanvasKey` (`:1076-1079`) | Exists |
| Drag an agent | nothing | `draggable: false` | Exists |
| Click "+ N finished" / "Fold N finished" | unfolds / folds that lead's finished reports | `expandGroup` | Changed (N4) |
| Minimap drag / wheel | pans / zooms | React Flow MiniMap | Exists |
| Plan strip, "Plan" | Plan tab, dock shown first | `showTab('plan')` | Exists |
| Drag the resizer | panel width 360 to 720 px, no transition | | Changed (N6) |
| Double-click the resizer | resets to 448 px | | Changed (N6) |
| Left / Right with the resizer focused | resizes (16 px; Shift 64 px), Home / End to the bounds, Enter resets | `keyWidth` (`lib/panelWidth.ts:49`) | Exists, new bounds |
| Side panel tab | shows that tab | `setSideTab` | Exists |
| Scene chip | Org chart / Pocket Office / Factory floor | `saveCanvas` | Exists |
| Find | Agents tab, search focused, dock shown | `openAgentFinder` | Exists |
| View | view options popover | `CanvasViewMenu` | Exists |
| Conversation (drawer, dock closed) | shows the dock; keyboard activation moves focus to the message box | `showDock` (`:410-414`) | Exists |
| Model selector, choose | applies at once; no apply button; while a reply runs asks once "Interrupt the reply and switch model?" (`LiveModelSwitch.tsx:104-114`); a connection or adapter change asks "End session and select model" (`:120-133`); an ended session saves for the next message; failure keeps the selection and the draft and reopens the picker; never sends | `runs.switchModel` via `performModelSwitch` | Exists |
| Permissions selector, choose | applies; a mode that asks less is confirmed first | `runs.setPermissionMode` (`LivePermissionMode`) | Exists |
| Effort selector, choose | sets effort | none today | New (N8) |
| Enter in the box | sends (reply, continue or start by send mode) | `sendMessage` / `continueRun` / `startRun` (`:1636-1643`) | Exists |
| Send button | same | | Changed (icon only) |
| Tool call row click | opens its input and output | (not drawn) | New (N10) |
| Allow once / Allow for session / Always allow / Deny | answers | `decide` → `runs.decide` | Exists, new place (N7) |
| Ctrl+. or Alt+D | jumps to the first decision button (waits for key-up) | `runMenuAction('go-to-decision')` | Exists |
| Escape in the side panel with a scene selection | back to the office / floor | `returnToOffice`, `returnToFloor` | Exists |
| Application menu: zoom in / out, fit, hide finished, toggle conversation, go to decision | as above | menu handlers (`:977-990`) | Exists |

## 5. New functionality

| # | What the user gets | Work | Rule |
| --- | --- | --- | --- |
| N1 | Zoom percentage between − and + | Renderer: read the viewport zoom (React Flow store). | — |
| N2 | The view stops re-fitting once the user has panned, zoomed (wheel, pinch, drag, keys, buttons) or used the minimap; new agents, decisions and container resizes then leave the view alone until Fit (button, `0`, menu) is pressed. A new run view, a run switch or a layout switch starts fitted again. SPEC 9 item 12: needs the owner's yes. | Renderer: a per-view "moved" flag set from React Flow's move-start when the move is user-made (unverified API detail, section 11), checked by the four re-fit paths (`:584-593`, `:611-624`, `:882-898`, `:1013-1068`). | — |
| N3 | Agents hidden until started (already true: only spawned `AgentInstance`s are nodes); a new card pops (scale 0.88 → 1, 260 ms) and its reporting line draws (320 ms); a working line turns `--working` and carries a moving dot instead of today's animated dash. | Renderer: edge component that draws once and carries the signal dot; `useNodeArrival` unchanged. SPEC 14.3 item 3: differs from `motion.md` 3.12, needs the owner's yes. | Every cue traces to an event: `agent.upsert` (appear), agent `state` (working). |
| N4 | Finished reports go quiet with a tick at once; three or more finished under one lead fold into "+ N finished", which unfolds on click and folds again with "Fold N finished". | Renderer: change the fold rule in `src/shared/view/foldFinished.ts` (today any settled report folds after 6 s) or add a volume-only rule. The "Hide finished agents" switch stays and turns folding off. | — |
| N5 | Many-agents layout above about eight agents: the lead agent on top, leads in one row, each lead's reports stacked in a column under it, compact cards (mark, name, one line), a tally on each lead, amber on a waiting report and its lead, count chips in the drawer, "22 agents" in the sentence. Not drawn: more than about six leads in a row. | Renderer: a new layout in `lib/layout.ts` beside dagre, and compact node and row components. Applies to the top-down layout; left-right, radial, station and hex keep today's layout (section 11). | — |
| N6 | Side panel width 360 to 720 px, default 448, double-click resets to 448, remembered per window. Today: 280 px minimum, a `clamp(280px, 28cqi, 400px)` default and a width saved in `localStorage` for every window. | Renderer: new bounds in `lib/panelWidth.ts`; "per window" needs a per-window key (a run window has its own id) (section 11). SPEC 9 item 8 is superseded by 13.3. | — |
| N7 | Decisions appear in the stream where they were asked, then stay as one quiet line. | Renderer: render each open card kind (permission, question, proposal, rules, merge review, install) as an `.og-item.is-ask` in the Conversation stream, reusing today's card bodies. Keep the tray's guarantees: a hidden dock or another tab never hides a decision (keep a one-line "Needs you · N" bar under the canvas that shows the dock and the decision), `focusDecision` key-up rule, Ctrl+. / Alt+D, and a decision card never takes focus from a text field (`DecisionCard.tsx` `typingElsewhere`). `RunHoldCard` stays under the canvas above the plan strip (not drawn). | CLAUDE.md: a decision card never takes focus from a text field; hold actions that spend ask first. |
| N8 | Effort can be changed on a live run from the message box. | Shared types, IPC and main: no `runs.setEffort` exists (`src/preload/index.ts:170-193`). Can raise spend: needs the Reviewer. Until built, the Effort chip stays read-only (static `.og-sel.is-compact` without a menu). | A change that can raise spend needs the Reviewer; an action that spends opens New run or asks. |
| N9 | One stream for the whole run: every agent's messages and tool calls, steps and hand-offs, each with its agent's mark. Today the Conversation is the root agent's entries only and other agents' transcripts show when they are selected. | Renderer: merge `run.transcript` of all agents by time (`mergeChainFeed` extended), step marks from `plan.updated`, hand-offs from spawns. Data is already in the store. | The renderer only sees normalized `RunEvent`s. |
| N10 | Selecting a tool row opens its input and output. | Renderer (today's "Show details" disclosure, `TranscriptPanel.tsx:131-136`). Not drawn. | Untrusted text (commands, file names, branch names) is plain text. |
| N11 | Each tool call names its kind with an icon on the stream and on the agent card ("Edit src/routes/memos.ts"). | Shared types and main: an `activityKind` on `AgentInstance` (`src/shared/types.ts:3200-3213`) filled where `activity` is written (`src/main/runtime/activity.ts:87` `describeTool`); the stream maps `tool_use` names with the same table (move it to `src/shared/view`). | Vendor names stay in the adapters. |
| N12 | Session tab summary "3 sessions · 1 running · 1 needs you". | Renderer. | — |
| N13 | Context row status sentence and cost against the run limit. | Renderer. | Unknown cost is never shown as zero. |

## 6. Copy

| Where | String | Note |
| --- | --- | --- |
| Context row | "Running", "Needs you", "Finished", "Idle", "Paused", "Stopped", "Failed" + " R15 · step 2 of 4 · 4m 0s · $0.60 of $5"; "planning" before a plan; "22 agents" in volume | Status words from `runStatus.ts`. |
| Actions | "Interrupt turn", "End session", "Save as project", "Org retrospective" | Board "Interrupt": code wins. |
| Session tabs | "+" (label "New run"), "×" (label "Hide R15") | Board "New session", "Close": code wins. |
| Drawer | "Org chart", "Fit", "Find", "View", "Zoom out", "Zoom in", "N agents", "N working", "N needs you" | "Fit to view" stays the accessible name. |
| Plan strip | "Step 2 of 4", step title, "Plan", "All 4 steps done", "Planning" | "Stopped" when denied is board demo only. |
| Tabs | "Conversation", "Agents", "Plan", "Usage", "Files", "Knowledge", "Logs" | Panel tab was "Transcript". |
| Stream | "Step N of M · <title>", "<Lead> handed step N to <Agent>", "Running", "Needs you", "You allowed this once", "You denied this", "Allow once", "Allow for session", "Always allow in this project", "Deny" | Board "For session": code "Allow for session" wins. |
| Node activity | "Last: <Tool> <target>", "Asked: <command>", "Watching step 2 of 4", "Watching <Agent> is waiting on you" | Board wording; from 6a. |
| Volume | "+ N finished", "Fold N finished", "N of M working", "N of M finished", "N waiting on you", "Planning its part", "Wrapping up", "Watching N leads", "Finished · merged to main" | "merged to main" only when a merge event happened. |
| Message box | placeholder from code; Model footer: `LIVE_MODEL_HELP_TEAM` "Applies to the lead agent. Roles set to inherit follow it." and the pending line; Permissions footer "Asking less than now is confirmed first." | Board Model footer "For the lead agent, from your next message." differs from code: code wins. |
| Resizer | "Resize the side panel"; title "Drag to resize. Double-click to reset." | |

## 7. Motion

From SPEC 14.4 "Live · Conversation" and "Live · Many agents":

| What moves | How | Recipe |
| --- | --- | --- |
| Stream items | each message, step and tool call rises 8 px in as it happens, 240 ms; opacity not animated (6a) | `motion-enter` |
| Agent starts | card pops in, its line draws to it | `motion-pop`, `motion-draw-line` (N3) |
| Working | card pulses, its line carries a signal dot, the running bar sheens | `motion-pulse`, `signal`, `motion-sheen` |
| Needs you | the request rises in with one ring; the agent turns amber and breathes | `motion-enter-xl`, `motion-ring`, `motion-breathe` |
| Zoom buttons, Fit | ease 150 ms (`--dur-base`) / `fitMs` (`--dur-slow`) | `transform` |
| Drag, wheel, pinch, resizer | instant | none |
| Volume: new lead or report | pops in; line draws; a batch never staggers past six | `motion-pop`, `motion-draw-line` |
| Volume: finished reports | go quiet at once; three or more fold by height | `motion-collapse` |
| Session tab underline | slides | `slide 260 ms` |
| Selectors | scale from 96% at the trigger, upward in the box | `motion-pop` |

At most 12 marks pulse at once (`breatheIndex`); the rest are static. Reduced motion (OS or app) and Pause motion show end
states: no pop, lines drawn, no signal dot (`orgai.css:860`), running bar a solid 2 px line (`orgai.css:370`), no blink.
The run view has no Pause motion control today; it honours `[data-motion-paused]` when set (section 11). The resizer grip
height transition is off under reduced motion (`orgai.css:780`).

## 8. Accessibility

- Session tabs keep `role="tablist"` "Open runs" with roving tab index (the board's `nav aria-label="Sessions in …"` is
  replaced by today's tablist).
- Context row: the status word is text, never colour alone. "Run actions" group keeps described-by help.
- Drawer: `role="toolbar"` "Canvas toolbar" as today; zoom group `role="group" aria-label="Zoom"` (code: "Canvas zoom").
- Agent nodes: React Flow node focus; accessible name leads with the label shown, then activity, staffing, worktree
  (`AgentNode.tsx:155`). Volume rows and "+ N finished" are buttons.
- Resizer: `role="separator"`, `aria-orientation="vertical"`, `aria-valuenow` / `-min` / `-max` / `aria-valuetext` "448 px wide"
  as `ResizeHandle` does; label "Resize the side panel"; focusable.
- Side panel tabs: `role="tablist"` with `TabPanel`s (the board draws links; use the `Tabs` component).
- Stream: the newest member's items are a `role="log"` (polite); earlier sessions are outside it (`TranscriptPanel.tsx:493-537`).
  One polite line per new decision through the frame announcer ("New decision: …", `:1249-1274`), "New reply in the
  conversation" while the dock is closed.
- Selectors: `aria-haspopup="listbox"`, `aria-label` Model / Effort / Permissions; the model trigger keeps its long label
  ("Conversation model: …", `LiveModelSwitch.tsx:167`). Send is an icon button with `aria-label` "Send" (or "Start").
- Decisions: key-up rule and `typingElsewhere` unchanged.

## 9. Tests

| Script | Drives | Selectors to update |
| --- | --- | --- |
| `e2e/runs.mjs` | strip, tray, tabs, chain feed, End session, side panel resize, decision focus | `[data-testid=run-strip]` (`:129`), `section.frame-tray` and `.decision-footer` (`:128-140`, `:397-403`, `:584-627`, `:1341`), `.composer .btn.primary` innerText "Send" (`:216`, Send becomes an icon: assert `aria-label`), `.run-actions button` aria-label (`:403`), `side-panel-resize` (`:453`, `:549`), `run-meta`, `run-meta-more(-panel)`, `side-tab-transcript`, `run-stage-tabs`, `.side-panel`, `.frame-stage`, `.frame-toolbar` |
| `e2e/run-hold.mjs` | hold card, dock states, rail, keyboard show | `.run-body` `data-dock` (`:92-117`), `.run-body > .side-panel`, `.run-body > .live-composer-region` (`:67`), `dock-show`, `live-settings-bar`, `.frame-tray`, `.canvas-frame` |
| `e2e/canvas.mjs` | theme menu, minimap, nodes, done groups | `.agent-node`, `done-group`, `canvas-minimap`, `canvas-announce`, `.frame-stage`, `.frame-toolbar`, `.canvas-frame` |
| `e2e/canvas-drawer.mjs` | drawer, run details in dock and popover | `canvas-drawer*`, `.side-panel-bar`, `.run-stage-details`, `run-dock` |
| `e2e/model-switch.mjs` | model picker flows | `live-model-*` ids survive; `run-settings`; the trigger is now `.og-sel.is-compact` |
| `e2e/live-changes.mjs` | live change notes in the tray | `.frame-tray`, `.frame-stage`, `.frame-toolbar` |
| `e2e/transcript-media.mjs` | media in the transcript | `transcript-media`, `conversation-transcript` |
| `e2e/permissions.mjs` | permission cards | `.frame-tray` |
| `e2e/motion.mjs` | reduce motion helpers | add the run view: node pop, line draw, stream enter, resizer; `setReduceMotion`, `motionOff` (SPEC 14.5) |
| also | `e2e/run-start.mjs` section 11 (rail under 900 px), `e2e/outputs-pane.mjs` `geometry()` (pane never covers the drawer), `e2e/factory-floor.mjs`, `e2e/office.mjs`, `e2e/proposals.mjs` (compact frame) | drawer and dock geometry |

Unit tests to update or add: `lib/canvasToolbar.test.ts` (drawer plan), `lib/canvasFit.test.ts`, `lib/panelWidth.test.ts`,
`lib/panelBudget.test.ts`, `lib/panelWide.test.ts` (new bounds), `lib/runDetails.test.ts`, `lib/runMetaFold.test.ts`
(fold leaves the run view), `lib/runTabs.test.ts` and `store/runTabs.test.ts` (first tab label), `src/shared/view/foldFinished.test.ts`
(N4), `lib/layout.test.ts` (N5), `src/shared/view/transcriptRows.test.ts` (kind mapping, N11), `lib/canvasAgents.test.ts`
(count chips), `lib/liveModelSwitch.test.ts`, `lib/keysHeld.test.ts`, `lib/decisionCard.test.ts`, `lib/runHold.test.ts`. New:
the re-fit flag (N2) and the stream merge (N9).

## 10. Done when

- [ ] Layout matches `Live` and `LiveVolume` at 1440 px and 760 px, dark and light, in every drawn state (t6 to t30, t3 to t42).
- [ ] Every element in section 3 is present; every control of `RunActions`, `RunMeta` and the drawer is where 3.2 to 3.4 say.
- [ ] Every interaction in section 4 works with mouse and keyboard; the six menu handlers still answer.
- [ ] Pan and zoom match today's React Flow settings; Fit never exceeds 100%; agents do not drag.
- [ ] After a user pan or zoom, a new agent does not move the view; Fit fits and re-arms automatic fitting (if N2 is approved).
- [ ] The side panel drags between 360 and 720 px, starts at 448, resets on double-click, and is hidden under 1100 px. (as built: it stays a rail under 900 px with no saved choice, not hidden at 1100 px; open decision 11.1, `impl/P12.md`.)
- [ ] Dock states open / hidden / rail behave as today; only the user's Hide hides the message box; drafts and the model switch survive every state.
- [ ] Model switch confirmation rules hold (interrupt once, handoff confirm, next message when ended, never sends).
- [ ] Every cue traces to a run event; reduced motion and Pause motion show end states.
- [ ] Unknown cost reads "Not priced" or "$x+".
- [ ] No `.run-*`, `frame-*`, `canvas-drawer`, `side-panel` (run use) class remains in the run view.
- [ ] `npm run typecheck`, the unit suite and the e2e scripts in section 9 pass with selectors updated in the same change.

## 11. Not designed or not verified

1. **900 px rail vs 1100 px stacking.** The kit stacks the panel under the canvas at 1100 px; the app turns the dock into a
   40 px rail under a 900 px run view with no saved choice (CLAUDE.md "Live run view", `LiveRunView.tsx:101-102`). Proposal:
   from 1100 px down, stacked (message box visible, under the canvas with the tabs), and no rail; Hide still hides. This
   changes a CLAUDE.md rule and `e2e/run-start.mjs` section 11. Needs a decision.
2. **Decisions placement (N7).** The board draws only a permission in the stream. Question, proposal, rule request, merge
   review and install cards, the hold card and the compact-frame proposal state are not designed: keep their bodies and
   rules; placement as in N7 is a proposal.
3. **Hold card and provider recovery.** `RunHoldCard` (budget, spend limit, usage limit "Waiting for your plan limit to reset",
   provider "Can't reach …", agent failed, plan blocked; `lib/runHold.ts:109-162`) is not drawn: keep its content, actions
   (Resume now, Add to the limit, Try again / Continue, Use another model, Skip review; spending ones ask first, focus on
   Cancel) and `run-hold` test ids, as an amber `.og-tile` under the canvas. `RunSummary.providerRetry`
   (`src/shared/types.ts:3740`) is not shown anywhere in the renderer today (grep found no use); the `retrying` hold tone exists
   in `lib/runHold.ts:23` but no path in `holdOf` returns it. Nothing to keep there; a "Retrying (attempt N)" status note would be new.
4. **Assistant runs and the conversation layout.** Chat, setup, Tools helper and Skills helper sessions use the conversation
   layout with `RunStageTabs` and no side panel (`LiveRunView.tsx:367-375`); the Chat board covers Chat. Setup sessions, the
   layout toggle to "conversation" on a team run, the setup-complete banner (`setup-complete`, Open Team, End session,
   `:1379-1399`) and `ProposalNextNote` are not designed: keep.
5. **One-agent view, Finished list, Office / Factory inspectors** (`AgentFocus`, `FinishedList`, `office-agent-back`,
   `factory-agent-back`, `agent-focus-open`): not designed, keep.
6. **Board labels that differ from code** (code wins, no rename in SPEC): "Interrupt", "New session", "Close", "For session",
   "Message the team", "Send (Ctrl Enter)", the Model footer, the three permission names, "Busiest first". Short chip values
   for permission modes ("Risky actions") need a list from the owner.
7. **Kind icon mapping** for today's extra kinds (plan, propose, permission, agent, message, knowledge) is not in SPEC 6a.
8. **Volume layout scope.** Only the top-down card layout is drawn. Left-right, radial, station and hex, and more than about
   six leads, are not designed. The threshold "about eight" needs a number.
9. **Re-fit API detail.** That React Flow's move-start event carries a native event only for user moves (null for `fitView`)
   was not checked against `@xyflow/react` 13.
10. **Per-window width.** "Remembered per window" has no key today (one `orgai.sidePanelW.run`); a run window id is assumed.
11. **Context row "of $5".** Which limit to show when only a conversation or project cap applies was not checked.
12. **Lines on the board vs code.** The board's static run-tab boards draw "Reviewer · Idle · not started" as a node; SPEC 13.3
    (agents appear when started) wins, and an AgentInstance exists only after spawn.
13. **Board defects.** `LiveVolume` t3 reads "1 agents"; finished boards still show Interrupt (code: disabled when not running,
    and on an ended run the actions change).
14. **Pause motion** has no control in the run view today; the scenes have their own. Whether the run view gets one is open.
15. Hover, focus order and screen-reader output of the boards were not tested (SPEC 12).
