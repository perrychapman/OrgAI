# Run side panel tabs (`RunAgents`, `RunPlan`, `RunUsage`, `RunFiles`, `RunKnowledge`, `RunLogs`)

> The six tabs after Conversation in the run's side panel: who is on the run, the plan, what it costs, what it changed and produced, what it knows, and its log.

| | |
| --- | --- |
| Screens | `../screens/RunAgents.dark.jpg`, `../screens/RunAgents.light.jpg`, `../screens/RunPlan.dark.jpg`, `../screens/RunPlan.light.jpg`, `../screens/RunUsage.dark.jpg`, `../screens/RunUsage.light.jpg`, `../screens/RunFiles.dark.jpg`, `../screens/RunFiles.light.jpg`, `../screens/RunKnowledge.dark.jpg`, `../screens/RunKnowledge.light.jpg`, `../screens/RunLogs.dark.jpg`, `../screens/RunLogs.light.jpg`; the volume Agents tab: `../screens/LiveVolume.t19.dark.jpg`, `../screens/LiveVolume.t42.dark.jpg` |
| Reference markup | `../reference/RunAgents.html`, `../reference/RunPlan.html`, `../reference/RunUsage.html`, `../reference/RunFiles.html`, `../reference/RunKnowledge.html`, `../reference/RunLogs.html`, `../reference/LiveVolume.t19.html` |
| Generator | `../source/p-run.mjs` (`AGENTS`, `PLAN`, `USAGE`, `FILES`, `KNOW`, `LOGS`), `../source/p-volume.mjs` (volume Agents list), `../source/site.mjs` (`row`, `list`, `group`, `steps`, `spark`, `rank`, `cols`, `legend`) |
| Replaces | `src/renderer/src/components/RunDetailTabs.tsx:75-279` (`AgentsPanel`, `PlanView`, `RunTabBody`), `components/canvas/AgentList.tsx`, `components/UsagePanel.tsx`, `components/outputs/RunOutputs.tsx` (layout), `components/knowledge/RunKnowledge.tsx` (layout), the agent details block of `components/TranscriptPanel.tsx:575-627` |
| Build stream | P12 Run view (the chart parts come from F3), in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Run Usage tab, dark](../screens/RunUsage.dark.jpg)

Everything outside the tab body (session tabs, context row, canvas, resizer, tab row, message box) is in [Live.md](Live.md)
and is identical on all six boards. On the static boards the canvas still draws Reviewer as an idle, not-started node; the
run view rule (agents appear when started, SPEC 13.3) wins, see Live.md.

## Shared rules for all six tabs

- **One implementation, two places.** Today `RunTabBody` (`RunDetailTabs.tsx:216-279`) renders these bodies both in the side
  panel and in the conversation layout's stage strip (`RunStageTabs`, `:286-353`). The new bodies keep that: one component
  per tab, used in both places. Selection stays `sideTabByRun` / `setSideTab` (`store/useAppStore.ts:403`, `:410`, `:1370-1373`).
- **Which tabs exist** stays `runTabIds` (`lib/runTabs.ts:72-79`): Agents only with more than one agent (`showsAgentsTab`),
  Plan when the run has or may have a plan, Files when outputs apply, Knowledge for engagement projects; Usage and Logs
  always. The boards draw all seven for one run; that is sample.
- **Body.** Each tab body is the `.og-dock-scroll` content: `.og-list` of `.og-row`s with `.og-group` headers, or
  `.og-card-b` blocks. The body fades in on a tab change (`motion-view`). Inside the dock `.og-card-b` must not stretch
  (`flex: none`): on the Plan and Logs boards the stretched body pushes the rows to the bottom of the panel, which is a board
  artefact (`orgai.css:105` sets `flex: 1`).
- **Counts on tabs.** Today Agents, Files and Logs carry counts (`RunDetailTabs.tsx:205-210`); the boards draw none. Not
  designed: keep as `.og-count` after the label. Keep `side-tab-*` and `side-tab-*-count` test ids.
- **Old layout goes.** This page replaces the panel bodies above. Do not keep `plan-view`, `plan-steps`, `run-usage-panel`,
  `usage-grid`, `usage-table`, `run-outputs-list`, `run-knowledge-list`, `logs`, `agent-list` and `agent-meta` styles beside the
  new ones.

---

## Part A. Agents (`RunAgents`)

![Agents tab](../screens/RunAgents.dark.jpg)

### A1. What it replaces

`AgentsPanel` (`RunDetailTabs.tsx:75-94`) wraps `AgentList` (`components/canvas/AgentList.tsx`): a search field ("Filter by
name, group or file", `agent-list-search`, `:148`), a sort select (Needs you first, Name, Group, `:24-28`), rows
(`agent-list-row`) with a bucket word (Waiting for you, Working, Failed, Idle, Done, `:31`), selection shared with the canvas
(`selectAgent`). "Find an agent" focuses the search (`openAgentFinder`, `RunDetailTabs.tsx:55-72`). The selected agent's
details live today in the Transcript tab header (`TranscriptPanel.tsx:575-627`: `agent-meta`, `agent-meta-model`,
`agent-connection`, `agent-meta-tokens`, `agent-meta-cost`, `agent-meta-time`, `agent-meta-state`, branch, `agent-staffing-*`)
and "Open agent view" (`agent-focus-open`, `LiveRunView.tsx:1659`). A selected done group lists its reports
(`FinishedList`). This tab replaces all of it; do not keep the old list or the details block.

### A2. Layout

Small run: `.og-list` of rows, then `.og-card-b` with the selected agent's details. Volume run (`LiveVolume`): `.og-pv-bar`
(segmented filter left, sort word right) above the scroller, then the list. One column at every width.

### A3. Elements

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Filter | `.og-pv-bar` > `.og-seg` | "All 22", "Working 4", "Finished 18" (counts from `agentCounts`) | selected = background, never bold | Filters the list. New (today: canvas Show filter All / Working / Waiting). Waiting count: not drawn; keep a "Needs you" option when there are any (flag). |
| Sort | `.og-muted` "Busiest first" | | | Board draws a word, not a control. Keep today's sort select (Needs you first, Name, Group) here; "Busiest first" is the board's word for the default order: code label "Needs you first" wins. |
| Search | not drawn | | | Not designed: keep the search field (`agent-list-search`) in `.og-pv-bar`; "Find" in the drawer focuses it. |
| Agent row | `.og-row` (`is-selected`, `is-needs-row`) | `.og-avatar` role mark; name (`og-row-title`); meta: model · what it does now ("Opus 5.5 · planning step 3", from `model` and `activity`); volume meta: action · "under <lead>"; right: `.og-status` and tokens (mono, "8.1k") | Running / Working `is-working`, Needs you `is-needs`, Idle, Finished `is-done`, Failed `is-failed` | Click selects (canvas follows). Order: needs you, working, finished. Rows rise in as agents start (`motion-enter`); order changes are instant. |
| Details label | `.og-line` > `.og-label` + `a.og-link` | selected agent's name; "Open agent view" | | Opens `AgentFocus` (keep `agent-focus-open`). |
| Brief | `p.og-p` | "Brief from Orchestrator: …" (`AgentInstance.brief`, `src/shared/types.ts:3164`; parent name) | absent: not shown | Plain text (untrusted). |
| Tags | `.og-chip` row | "Own worktree" (worktree present), branch name (`worktree.branch`), "4 files changed" (`worktree.changedFiles.length`, `src/shared/types.ts:3195`) | | Branch names are plain text. |
| Agent facts | not drawn | model with exact id, runs on (connection), tokens in / out, cost (unknown never $0), time, status, worktree status, staffing | | Not designed: keep as `.og-row-meta` lines or a `.og-auto` of `.og-tile`s under the tags, same test ids. |
| Finished group | not drawn | the reports of a selected "+ N finished" | | Not designed: keep `FinishedList` content as rows here. |

### A4. Interactions

| Input | Does | Status |
| --- | --- | --- |
| Click a row, Enter | `selectAgent(id)`; canvas selects the node | Exists |
| Segmented filter | filters rows | New |
| Sort select | reorders | Exists |
| Search typing, Escape clears | filters | Exists (`AgentList.tsx:133`) |
| Open agent view | `AgentFocus`; Escape returns focus here | Exists |
| Double-click a node on the canvas | same as Open agent view | Exists |

### A5. New functionality

- Segmented filter and its counts: renderer only.
- Details moved from the Transcript tab: renderer only.

### A6. Copy

"All N", "Working N", "Finished N", "Busiest first" (board; code "Needs you first" wins for the sort), "Open agent view",
"Brief from <Agent>: …", "Own worktree", "N files changed", "under <lead>", status words "Running" (small run) / "Working"
(volume) — the two boards differ; use the run status words of `runStatus.ts` for agents ("Running", "Needs you", "Idle",
"Finished", "Failed") and flag.

### A7. Motion

SPEC 14.4 "Live · Agents": tab body `motion-view`; new agent row `motion-enter` (and on the chart `motion-pop`,
`motion-draw-line`); status swaps at once and its dot starts to pulse (`motion-pulse`). Reduced motion: none of it.

### A8. Accessibility

List is a listbox-like set of buttons with `aria-current` on the selected one; status word in text. Filter is a radiogroup
(`.og-seg`). The search keeps its label. Rows announce bucket words first (today `BUCKET_WORD`).

### A9. Tests

`e2e/runs.mjs` (`side-tab-agents`, `:182-184`, ArrowRight from the first tab), `e2e/run-hold.mjs` (`find-agent`, `agent-focus-open`), `e2e/canvas.mjs`.
Keep `agent-list`, `agent-list-row`, `agent-list-search`, `side-tab-agents-count`, `agent-meta*`, `agent-staffing-*`. Unit:
`lib/canvasAgents.test.ts`, `lib/agentFocus.test.ts`, `lib/runStaffing.test.ts`.

### A10. Done when

- [ ] Matches `RunAgents` and the volume Agents list (`LiveVolume.t19`, `t42`) in both themes at 1440 and 760.
- [ ] Selecting a row and a node stay in step; the filter counts match the canvas chips.
- [ ] Every agent fact that the Transcript tab showed is reachable here with the same test ids.

### A11. Not designed or not verified

Search, sort control, waiting filter, agent facts, finished group, failed agents and earlier-session agents (chain) are not
drawn. Status word "Running" vs "Working" differs between boards.

---

## Part B. Plan (`RunPlan`)

![Plan tab](../screens/RunPlan.dark.jpg)

### B1. What it replaces

`PlanView` (`RunDetailTabs.tsx:97-165`): "No plan yet. The orchestrator writes one first." when empty; goal; status badge
(In progress, Done, Blocked); "N of M steps done"; auto-continue pill and its explanation (`autoContinueLine`); "Blocked:
<reason>"; steps (`ol.plan-steps`) with a status icon and label (Not started, In progress, Done, Blocked, Skipped, `:42-48`),
title, owner, note, ready / waiting line (`plan-step-state`, `planGraph` `stepViews`, `waitingOnText`), staff line
(`plan-step-staff`, `stepRanLabel`); closing summary (Markdown). Replace the layout; keep every piece of content.

### B2. Layout

`.og-card-b` with the progress line, then `.og-list` of step rows. Not stretched (see shared rules).

### B3. Elements

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Progress line | `.og-line` | "Step 2 of 4" (600), `.og-meter.is-steps` (one segment per step: done `--success`, current `--working`), "1 done" (mono) | done plan: all segments done | From `planProgress` (`lib/layout.ts`). |
| Step row | `.og-row` (`is-selected` on the current step) | title; meta "Implementer · 2m" / "Implementer · 4m so far" / "Tester · waits for step 2"; right `.og-status` Finished / Running / Idle | done `is-done`, running `is-working`, pending plain; blocked and skipped not drawn | Meta: owner (`step.owner` or staff role) · duration (N2) or the waiting text (`waitingOnText`). Status words: board "Finished / Running / Idle"; code step labels "Done / In progress / Not started" (`RunDetailTabs.tsx:42-48`): code wins, flag. |
| Goal, status badge, auto-continue, blocked reason, note, staff line, summary | not drawn | | | Not designed: keep. Goal and the auto-continue line as `.og-p` above the progress line; blocked reason as an amber `.og-tile`; note and staff as extra meta lines; summary as `.og-p` (Markdown) under the list. |
| Empty | `.og-empty` | "No plan yet. The orchestrator writes one first." | | Exists. |

### B4. Interactions

None in the tab (rows are not buttons today). The plan strip under the canvas and the context row's step open this tab
(`showTab('plan')`, `LiveRunView.tsx:444-447`). Exists.

### B5. New functionality

- **N2 Step durations** ("2m", "4m so far"): `PlanStep` has no start or end time (`src/shared/types.ts:3682-3708`). Needs
  shared types and main (stamp `startedAt` / `endedAt` when `plan.updated` changes a step's status in RunManager), or show
  no duration. Not spend-related.

### B6. Copy

"Step 2 of 4", "1 done", "<owner> · 2m", "<owner> · 4m so far", "<owner> · waits for step 2" (code text from `waitingOnText`
wins), step state words from code.

### B7. Motion

SPEC 14.4 "Live · Plan": tab `motion-view`; a finished step's marker fills and the next lights (`colour 260 ms`), status
words swap at once; the current-step highlight moves (`selection 100 ms`); the plan strip follows. All from `plan.updated`.

### B8. Accessibility

Steps stay an ordered list; each status is text plus an icon with `role="img"` and a label (as today). The stepped meter has
`role="img" aria-label="Step 2 of 4"`.

### B9. Tests

`plan-step-state`, `plan-step-staff`, `side-tab-plan` stay. `e2e/runs.mjs`, `e2e/run-hold.mjs` (plan-blocked hold shows the
plan). Unit: `lib/planGraph.test.ts`, `lib/runStaffing.test.ts`, `lib/layout.test.ts`.

### B10. Done when

- [ ] Matches `RunPlan` in both themes; rows sit under the progress line.
- [ ] Goal, blocked reason, auto-continue line, notes, staff lines and summary are still shown.
- [ ] Step changes animate only on `plan.updated`.

### B11. Not designed or not verified

Blocked and skipped steps, the plan-first approval state (`RunPlan.approvedAt`), the empty state and the summary are not
drawn. The open Model menu on this board belongs to the message box (Live.md 3.7).

---

## Part C. Usage (`RunUsage`)

![Usage tab](../screens/RunUsage.dark.jpg)

### C1. What it replaces

`UsagePanel` (`components/UsagePanel.tsx`): empty note (`usage-empty`); totals `dl.usage-grid` (`usage-totals`, Cost
`usage-stat-cost`); token breakdown behind "More" (`usage-more`, `usage-tokens-*`); efficiency signals (`usage-signals`);
unpriced notice with "Set price" (`usage-unpriced`, `usage-set-price`); per-agent table (`usage-agents`, `usage-agent-row`,
no-result tag `usage-no-result-tag`, current row); skills table (`usage-skills`); knowledge list (`usage-knowledge-*`); roles
table (`usage-roles`); connections table (`usage-connections`); "All usage" (`run-usage-all`); agent scope with "Whole run"
(`usage-scope`, `usage-whole-run`); legacy notes (`usage-legacy`); no-result line (`usage-no-result-line`)
(`UsagePanel.tsx:20-347`). Replace the layout and the three table styles; keep the data.

### C2. Layout

A small dashboard at panel width (SPEC 6 zones, 13.3): hero tile, three stat tiles in `.og-auto` (min 104 px), Spend over
time, Where it went, Who worked when, note line. One column; the lanes hide names under 560 px of card width.

### C3. Elements

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Cost hero | `.og-tile.is-hero` | "Estimated cost", `.og-figure` "$0.84", "so far" (mono); `.og-meter` against the run limit; "17% of the $5.00 run limit"; "On pace for about $1.40" | meter `--warning` from 80%, `--danger` at the limit; no limit: no meter or percent line | Cost: run total over the chain (as `RunMeta.tsx:398-404`). Limit: `runBudgetUsd`. Unknown: "Not priced" or "$0.84+". "On pace" is new (N3). |
| Stat tiles | `.og-tile` with `.og-stat-label`, `.og-stat-value`, `.og-delta`, `.og-spark` | Tokens "12.4k" / "8.1k by Implementer"; Time "6m" / "2m waiting on you"; Agents "4" / "2 working now" | | Sparklines need samples over time (N1). "waiting on you" needs decision times (N4). |
| Spend over time | `.og-line` label + `.og-seg` (Cost / Tokens), `.og-legend` by agent, `.og-chart` stacked columns every 30 s, ticks "$0.12 / $0.06 / $0", x "0m 2m 4m Now" (last 600) | series colour per agent in assignment order (`--chart-s1` …, sixth into Other) | Cost or Tokens selected | Tooltip `.og-tip` on hover and focus; "Table" view not drawn (SPEC 5: keep the ghost Table button). Needs N1. |
| Where it went | `.og-label` + "by agent" + `.og-rank` | agent, value, 8 px meter, swatch in the agent's series colour, largest first | | Replaces the agents table's cost column. Clicking a name scopes the tab to that agent (today's scope, keep). |
| Who worked when | `.og-lanes` (`role="img"` with a sentence) | one lane per agent: lead working, agent working, lead waiting (line), hatch; axis "0 2m 4m 6m"; legend "Lead working", "Agent working", "Lead waiting", "Waiting on you" | | N4. The board labels the hatch "Waiting on you"; SPEC 5 form 7 says hatch = "returned nothing". Flag. |
| Note | `.og-line.og-muted` | "1 agent has no known price, so cost is a lower bound." + "All usage" link | only when something is unpriced | "All usage" opens the Usage page for the project (`run-usage-all`). |
| Kept content | not drawn | token breakdown, efficiency signals, Set price, no-result tags, skills, knowledge, roles, connections, legacy notes, agent scope | | Not designed: keep, as `.og-group` headed `.og-table`s (in `.og-scroll`) under the lanes, in today's order. |

### C4. Interactions

| Input | Does | Status |
| --- | --- | --- |
| Cost / Tokens | switches the chart's measure | New |
| Hover / focus a bar | tooltip | New |
| Agent in Where it went | scopes to that agent; "Whole run" returns | Exists (`usage-whole-run`) |
| Set price | opens the price setting | Exists |
| All usage | Usage page | Exists |

### C5. New functionality

| # | What | Work |
| --- | --- | --- |
| N1 | Cost and tokens every 30 s per agent; sparklines | Shared types and main: no time series exists. `run.usage` / `agent.upsert` carry totals only. A renderer-only sampler would be empty for a reopened run. Store samples in RunManager per run (bounded), expose on `runs:get`. |
| N2 | Usage tab as a dashboard | Renderer, using the shared chart parts. |
| N3 | "On pace for about $x" | Renderer from N1 (linear pace over elapsed time) or drop. Say how it is computed in the tooltip. Unknown cost: no pace. |
| N4 | Lanes and "waiting on you" time | Agent `startedAt` / `endedAt` exist; lead waiting and waiting-on-you spans need request and answer times (decision events carry them only partly; unverified). Main work likely. |

Rules: unknown cost is never shown as zero; nothing here spends.

### C6. Copy

"Estimated cost", "so far", "N% of the $X run limit", "On pace for about $X", "Tokens", "Time", "Agents", "N by <agent>",
"N waiting on you", "N working now", "Spend over time", "Cost", "Tokens", "Where it went", "by agent", "Who worked when",
"Lead working", "Agent working", "Lead waiting", "Waiting on you", "N agent has no known price, so cost is a lower bound.",
"All usage". Today's "Cost" stat label becomes "Estimated cost" (board; no rename in SPEC: flag).

### C7. Motion

SPEC 14.4 "Live · Usage": tab `motion-view`; new usage grows bars from the baseline, wipes the line, fills the meter
(`motion-draw-*`); figures count up 480 ms (`useCountUp`); Cost / Tokens: selection 100 ms and the chart redraws. Each from
`run.usage` / `agent.upsert`. Reduced motion: end states.

### C8. Accessibility

Chart: tooltip on keyboard focus, `ChartTable` view; lanes `role="img"` with a sentence written from the data (the board's is
sample). Meter with `role="meter"` and value text.

### C9. Tests

Keep `usage-panel`, `usage-totals`, `usage-stat-cost`, `usage-agents` / `usage-agent-row` (or move the id to the ranked list),
`usage-unpriced`, `usage-set-price`, `run-usage-all`, `usage-whole-run`, `usage-empty`, `usage-legacy`. Scripts:
`e2e/usage.mjs`, `e2e/usage-app.mjs` (run tab return), `e2e/runs.mjs`. Unit: `components/usageMeter.test.ts`,
`lib/usage*.test.ts`, `lib/usageCharts.test.ts`, `lib/usageEfficiency.test.ts`, `src/shared/view/usageView.test.ts`.

### C10. Done when

- [ ] Matches `RunUsage` in both themes at panel widths 360, 448 and 720.
- [ ] Every number of today's panel is still reachable.
- [ ] Unknown cost never reads $0; a partly priced run reads as a lower bound.

### C11. Not designed or not verified

No-limit run, no-usage run, scoped-to-one-agent view, more than five agents (Other), the Table view and the kept tables are
not drawn. Time-series and waiting data do not exist today (N1, N4).

---

## Part D. Files (`RunFiles`)

![Files tab](../screens/RunFiles.dark.jpg)

### D1. What it replaces

`RunOutputs` (`components/outputs/RunOutputs.tsx:84-170`): notice line (`output-notice`, polite), "No files yet."
(`run-outputs-empty`), list (`run-outputs-list`) of rows (`run-output-row` with `data-id`, `data-kind`, `data-missing`,
`data-current`): one button (`run-output-show`, "Show <title>", thumbnail or kind icon, title, extension and note badges,
meta, provenance) that opens the file pane, plus `OutputActions` (More menu). Replace the layout; keep the behaviour.

### D2. Layout

`.og-list` with two groups: "Changed in the repository" then "Files for you".

### D3. Elements

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Group header | `.og-group` | "Changed in the repository" · "4 files"; "Files for you" · "1 file" | group hidden when empty | |
| Changed file row | `.og-row` | path ("src/routes/memos.ts"); meta "Renamed from notes.ts · Implementer" / "Changed · Implementer"; right mono "+6 −6" | | New (N1). Paths and names are plain text. Click: not drawn (open the diff: keep today's maintenance diff view if one exists; flag). |
| Output row | `.og-row` | title; meta "Markdown · v1 · Orchestrator" (kind · version · agent); right `a.og-link` "Open" | current, missing ("File missing · …"), new version and open-note badges (not drawn: keep as `.og-chip`) | Row or "Open" shows the file in the pane (`openOutputInPane`); More menu actions kept (not drawn). |
| Notice | not drawn | `output-notice` | | Keep (polite status). |
| Empty | `.og-empty` | "No files yet." | | Exists. |

### D4. Interactions

Open / row click: show in the file pane (Exists). More menu (Exists). Changed file click (New, not drawn).

### D5. New functionality

- **N1 Changed in the repository**: per-file change list with line counts for code runs. `WorktreeInfo.changedFiles`
  (`src/shared/types.ts:3195`) gives names only. Line counts and renames need main (a `git diff --numstat` per agent worktree
  or the merged branch) and a shared type; `maintenance.diffWorktree` returns raw `stat` and `patch` text
  (`src/shared/types.ts:3251-3254`) and is a maintenance call, not a run event. Renderer could list names only first.

### D6. Copy

"Changed in the repository", "N files", "Renamed from <old> · <agent>", "Changed · <agent>", "Files for you", "N file(s)",
"Open", "No files yet.". The tab label stays "Files".

### D7. Motion

SPEC 14.4 "Live · Files": tab `motion-view`; a changed or new file's row rises in (`motion-enter`) and the count changes
(`output.created`, `output.versioned`, worktree updates).

### D8. Accessibility

Keep each output row's one button named "Show <title>" with meta and provenance as its description (`RunOutputs.tsx:136-163`).
"Open" must not be a second tab stop with the same action: make the row the button and "Open" its visible text.

### D9. Tests

Keep `run-outputs`, `run-outputs-list`, `run-output-row`, `run-output-show`, `run-outputs-empty`, `output-notice`,
`side-tab-outputs(-count)`. Scripts: `e2e/outputs.mjs`, `outputs-versions.mjs`, `outputs-notes.mjs`, `outputs-slides.mjs`,
`outputs-pane.mjs`. Unit: `lib/outputsRun.test.ts`.

### D10. Done when

- [ ] Matches `RunFiles` in both themes; outputs open in the pane as today; empty groups are not drawn.

### D11. Not designed or not verified

Engagement runs (no repository), missing files, badges, the More menu, and what a changed-file click opens are not drawn.

---

## Part E. Knowledge (`RunKnowledge`)

![Knowledge tab](../screens/RunKnowledge.dark.jpg)

### E1. What it replaces

`RunKnowledge` (`components/knowledge/RunKnowledge.tsx`): loading, error with retry (`run-knowledge-retry`), "Nothing recorded
yet." (`run-knowledge-empty`), search "Search what the team knows" (placeholder "Name, fact or alias",
`run-knowledge-search`), results (`run-knowledge-results`, `run-knowledge-result`, limit note), "Recalled in this run"
(`run-knowledge-recalled`, rows with "given N times", lines, note, empty), free note, detail view (`run-knowledge-detail`:
Back, name, Facts, Related links, Notes, window note, "Open in Knowledge" `run-knowledge-open-tab`), roving focus and Escape
(`:251-262`). Replace the layout; keep the behaviour.

### E2. Layout

`.og-list` with two groups: "Recalled for this run", then "Recorded by this run". The detail view replaces the list in place.

### E3. Elements

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Group header | `.og-group` | "Recalled for this run" · "2 items"; "Recorded by this run" · "1 item" | hidden when empty | Code heading "Recalled in this run" wins (flag). "Recorded by this run" is new (N1). |
| Recalled row | `.og-row` | title; meta "Decision · used by Orchestrator" (kind · who recalled it) | | Opens the detail view. Today's "given N times" stays in meta. |
| Recorded row | `.og-row` | title; meta "Decision · Orchestrator · 2m ago"; right `a.og-link` "Open" | | "Open" opens the item on the Knowledge page (or the detail view in a run window, as today `RunMeta.tsx:430-436`). |
| Search | not drawn | | | Not designed: keep above the groups. |
| Detail view | not drawn | | | Not designed: keep. |

### E4. Interactions

Row → detail (Exists); Open → Knowledge (Exists, `openKnowledgeItem`); search, Escape, roving arrows (Exists).

### E5. New functionality

- **N1 Recorded by this run**: list of items this run wrote. The data exists in the transcript (knowledge write rows,
  `recordedBreakdown`, `TranscriptPanel.tsx:213`) and RunMeta counts it; listing them as rows is renderer only.

### E6. Copy

"Recalled for this run" (board) / "Recalled in this run" (code wins), "Recorded by this run", "N items", "used by <agent>",
"<agent> · 2m ago", "Open". Empty and error strings from code.

### E7. Motion

SPEC 14.4 "Live · Knowledge": tab `motion-view`; a recorded item's row rises in (`motion-enter`) on `knowledge.recalled` or a
knowledge write entry; the count changes.

### E8. Accessibility

Keep the roving focus, the status region (`run-knowledge-status`) and heading focus on the detail view.

### E9. Tests

Keep every `run-knowledge-*` id. Scripts: `e2e/knowledge.mjs`, `knowledge-run.mjs`, `knowledge-graph.mjs`, `e2e/engagement.mjs`, `engagement2.mjs`.
Unit: `lib/runKnowledge.test.ts`, `lib/knowledgeRun.test.ts`.

### E10. Done when

- [ ] Matches `RunKnowledge` in both themes; search and the detail view still work; rows open the right item.

### E11. Not designed or not verified

Search, results, the detail view, loading, error and empty states are not drawn.

---

## Part F. Logs (`RunLogs`)

![Logs tab](../screens/RunLogs.dark.jpg)

### F1. What it replaces

The `logs` case of `RunTabBody` (`RunDetailTabs.tsx:263-275`): "No log lines yet.", one line per `LogLine`
(`store/useAppStore.ts:217-221`: `at`, `level`, `message`) with the local time, the level as a class, following the end
(`useTranscriptFollow`, `:220-230`). The tab count is the error count (`:201`, `:210`).

### F2. Layout

`.og-card-b` filter row, then the log rows (`.og-log`: grid 58 px time, 64 px level, text), newest at the bottom, following
the end while the user has not scrolled up.

### F3. Elements

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Filter chips | `.og-chip` (`is-accent` selected) | "All", "Warnings · 1", "Errors · 0" | | Filters by level. New. |
| Copy | `.og-btn.is-ghost.is-sm` | "Copy" | | Copies the shown lines as text. New. |
| Log row | `.og-log` (`is-warn`, `is-err`) | time "21:54:02" (mono, tertiary), level "info" / "warn" / "error", message | warn level `--warning-text`, error `--danger-text` | Plain text. |
| Empty | `.og-empty` | "No log lines yet." | | Exists. |

### F4. Interactions

Chips filter (New); Copy (New, renderer clipboard); scrolling up releases the follow, a quiet spell resumes it (Exists).

### F5. New functionality

Level filter and Copy: renderer only. Log text can quote providers: copy as plain text, never HTML.

### F6. Copy

"All", "Warnings · N", "Errors · N", "Copy", "No log lines yet.", level words "info", "warn", "error" (the board shows "info"
and "warn" lower case; `LogLine.level` values are the same words).

### F7. Motion

SPEC 14.4 "Live · Logs": tab `motion-view`; a new line rises in at the end while following (`motion-enter` at 80 ms); a burst of
more than six does not animate. From `log` events.

### F8. Accessibility

The list is a `role="log"` (polite). Chips are a radiogroup with counts in their names. Copy announces "Copied N lines".

### F9. Tests

`side-tab-logs` stays. No e2e drives log lines in detail today (grep of the run scripts found none); add one check in
`e2e/runs.mjs` for the filter. Unit: a filter helper test.

### F10. Done when

- [ ] Matches `RunLogs` in both themes; follows the end; filters and Copy work; the error count stays on the tab.

### F11. Not designed or not verified

Error rows are not drawn on the board (`.og-log.is-err` exists in the CSS). The board's bottom anchoring comes from the
stretched card body; newest-at-bottom with follow is today's behaviour and is kept.
