# History · Runs (`History`)

> The History tab of a project: every conversation the project has had, grouped by day, with one selected conversation's detail beside it. The Trends view of this tab is specified in [Trends.md](Trends.md); this page covers Runs and the shared context row only.

| | |
| --- | --- |
| Screens | `../screens/History.dark.jpg`, `../screens/History.light.jpg` (one state) |
| Reference markup | `../reference/History.html` |
| Generator | `../source/p-pages.mjs:117-136` (`const HISTORY`, row helper `hrow`), registered at `:258`; `marks`, `group`, `row`, `card`, `tileStat` in `../source/site.mjs` |
| Replaces | `src/renderer/src/components/RunHistory.tsx:1-423`, `src/renderer/src/components/history/HistoryRow.tsx`, `HistoryDetail.tsx`, and `src/renderer/src/styles/history.css` (`.hb-*`, `.history-*`) |
| Build stream | P7 History, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![History, dark](../screens/History.dark.jpg)

## 1. What it replaces

This page replaces the current History tab (Runs view). Do not keep the old layout, classes or components beside it.

Today (`RunHistory.tsx`): a `hb-head` with the h2 "History", the scope segmented control "Running now · N / All runs · N" (`history-scope`, `:236`) and the Runs / Trends segmented control (`:248`); a toolbar with the search field (`history-search`, `:275`), status chips with counts (`history-chip-all` and `history-chip-<bucket>`, `:278-286`) and two selects (kind, period, `:288-302`); then, per day, a `glass` card holding one native `table.hb-table` with a caption (day label and "N runs · $cost") and rows `tr.run-row` (`HistoryRow.tsx:97`): sessions chevron, status dot, "R<n> name", result line, kind badge, Scheduled / Open in Live badges, outputs button, folder (Chat only), agent strip, time, cost, "Open" and a ⋯ menu. "Show N older runs" (`history-older`, `:392`). Beside it `HistoryDetail` (`hb-detail glass`).

Replaced by the board: the page `h2` and the two segmented controls leave the page body (title is in the top bar; Runs / Trends and the filters are in the context row); the per-day tables become one "Runs" card with `.og-group` day headers and `.og-row` rows; the detail card keeps its content in the board's order. Deleted when the last use goes: `.hb-*` and `.history-*` rules, `.hb-day`, `.hb-table`, the table caption markup, `styles/history.css` (the `.history-trends` rules belong to the Trends spec).

Kept as they are: all data and logic (`chainGroups`, `groupStatus`, `bucketOf`, `groupByDay`, `takeDays`, `inPeriod`, `matchesQuery`, `scopeCounts`, `bucketCounts` in `lib/runHistory.ts` and `lib/runChains.ts`; `useAgentStrip`, `useRunRecord`, `openChainOutputs`), store calls (`openRun`, `continueFromHistory`, `startRetro`, `openNewRunWith`, `openSchedules`, `loadOutputs`), `SaveAsProjectDialog`, the row context menu, the per-run retry confirm, the "Run it again" key-up guard, and the test ids in section 9. The History tab is also mounted for Chat and the other virtual projects (`isChat`, a Folder column); the board draws the project case only (section 11).

## 2. Layout

A project page: top bar `.og-top` (Back / Forward, project name, kind chip, tabs with History active, "Needs you · N" chip; shell spec). Page `.og-page`. Regions:

1. Context row `.og-ctx`: sentence, Runs / Trends segmented control, search, status chips, period select, spacer, "Export".
2. Grid `.og-g`: "Runs" card `c8` (day groups and rows), detail card `c4`.

Below 1100 px the two cards stack, list first. Below 760 px one column, controls grow to 44 px, and the context row wraps (search takes a full line). The "Runs" list is one card; its length scrolls with the page, not inside the card. The detail card is not sticky on the board; keep it at the top of its column.

## 3. Elements

### Context row (`.og-ctx`)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Sentence | `.og-sum` | "**14 runs** · 1 running now". Runs = conversations (chains) after filters; running now = `scopeCount.running`. | No runs: "No runs yet". | Text only. |
| Runs / Trends | `.og-seg` | Two options. Selected: background and outline, never bold (SPEC 13.2). | Runs active. | Switches the page body (`HistoryView`, `RunHistory.tsx:248`). Trends: [Trends.md](Trends.md). |
| Search | `.og-search`, `input.og-input` | Placeholder and label "Search runs and what they changed". | | Filters by name, prompt, run tag, status word, error and output titles (`matchesQuery`). `history-search`. |
| Status chips | `.og-chip` buttons, `is-accent` when selected | "All · 14", then one chip per bucket that has runs: Running, Still open, Finished, Failed, Stopped, each with its count. The board shows "All · 14", "Failed · 1", "Stopped · 3" because the sample has no others. | Selected chip toggles back to All when pressed again. | `bucket` filter. |
| Period | `select.og-select`, `aria-label="Period"` | "All time" (also "Last 7 days", "Last 30 days"). | | `PERIOD_OPTIONS`. |
| Export | `.og-btn` | "Export" | | See section 5 and 11. |

### "Runs" card

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Card title | `.og-card-h` > h2 | "Runs" (no count; the sentence has it). | |
| Day group | `.og-group` | Day label left ("Today", "Yesterday", weekday, date), mono right "2 runs · $0.84" (count and summed cost of the day's runs; unknown cost never as zero). | From `groupByDay`; the sum uses `sumCosts`. |
| Run row | `.og-row` (`is-selected`: accent wash + bar) | Title "R15 · Rename the notes route to memos" (run tag, name); meta `.og-row-meta` "4 agents · step 2 of 4" (agent count, then the result line: `resultLine` plus merge word, for example "merged 445e280", "stopped at the spending limit", "ended when OrgAI closed"); right: agent strip `.og-marks`, status `.og-status` ("Running", "Stopped", "Finished", "Failed" plus any other shared status word), time (mono, 44 px, right-aligned, "6m", "19s"; "–" when unknown), cost (mono, 80 px, right-aligned; "Not priced" when unknown). | Click selects (instant). Double-click or Enter on the title opens the run (`onDoubleClick={() => onOpen(newest.id)}`, `HistoryRow.tsx:111`). Up / Down move between rows (`onListKeyDown`, `RunHistory.tsx:204`). |
| Show older | text button | "Show N older runs" under the last day. | Reveals the rest; focus lands on the first revealed row. `history-older`. |

Agent strip (`.og-marks`): one 8 px mark per agent in the newest session, round = done, diamond = failed, ring = stopped or idle, accent = working. The code has five agent states (`done`, `error`, `working`, `waiting`, `idle`, `MARK_WORD`, `lib/runHistory.ts:202`) against four mark variants on the board: map `waiting` to a new `is-needs` variant (amber ring) or fold it into working; open question (section 11).

### Detail card (`c4`)

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Header | `.og-card-h` | The run tag ("R14") as title; right `.og-status` ("Stopped"). | Status badge keeps `history-detail-status`. |
| Heading | `h3.og-h2`, `.og-p` | The run's name ("Set up a nightly check for new pull requests"), then the summary sentence ("Ended when OrgAI closed while it was waiting on you. Nothing was merged."). A failed run with no summary shows the first line of its error (300 chars max). | Plain text. |
| Meta line | `.og-row-meta` | Today's meta (start time, kind word, "N sessions", "Scheduled: <name>") is not on the board; keep it under the heading. | |
| Tiles | `.og-auto` (`--min: 84px`) of `.og-tile` | "Agents" `1`; "Time" `19s`; "Cost" `—` with note "Not priced". | Unknown shows "–" with "unknown" for screen readers, never 0. |
| Actions | `.og-line` | "Open the run" (primary), "Run it again", "Continue". | Open: `onOpen(newest.id)`. Run it again: `openNewRunWith` (only when `canRerun`). Continue: the code's label is "Continue from here" (`history-detail-continue`), which wins; shown only when `canContinue`. |
| "What it left" | `.og-list`: `.og-group` "What it left" then `.og-row`s | "Proposed schedule" / "Waiting for your answer" / link "Open"; "No files, no merge". | See section 11: the Proposed schedule row has no code today. Merge result rows and files come from the existing sections. |

## 4. Interactions

| Interaction | What it does | Status |
| --- | --- | --- |
| Select a row | Instant selection; the detail card fades in (`motion-view`, keyed by the chain). | Exists (`setSelectedKey`, `RunHistory.tsx:375`). |
| Open a run | Open button, double-click, Enter on the title: `openRun(newest.id)`; switches to Live on that chain. | Exists (`HistoryRow.tsx:111,195`). |
| Up / Down | Move focus between row title buttons. | Exists (`:204-213`). |
| Search, chips, period, kind | Narrow the list; chips show counts of what is left; day groups and sums follow. | Exists. |
| Runs / Trends | Switch body. | Exists. |
| "Running now" scope | Narrows to working or waiting runs. | Exists (`history-scope`); no place on the board (section 11). |
| Show older | Reveal older days. | Exists. |
| Sessions chevron | Expands a chain of several sessions under its row (`motion-collapse`); member rows have their own Open. | Exists (`HistoryRow.tsx:110`); not on the board. |
| Row context menu, ⋯ | Open, Open in new window, Continue, Open outputs, Save as project (Chat only, disabled with a reason for scratch), Retrospective. | Exists (`RunHistory.tsx:165-200`, `history-menu-*`). |
| Open the run (detail) | As above. | Exists. |
| Run it again | Opens New run with the same request; sends nothing. **Spends only when the user later starts it** on New run. Enter acts once, on key-up, so a held key cannot trigger it (`HistoryDetail.tsx:166-176`); note under it: "Model, effort, permission mode, goal and images are not carried over." (`RERUN_NOT_CARRIED`). | Exists. |
| Try again (failed run) | Confirm box, then continues the failed run. **Spends**: an action that spends asks first, with the same key-up guard. Keep exactly (`history-detail-retry`, `history-retry-confirm-box`, `history-retry-confirm`, `history-retry-cancel`, `HistoryDetail.tsx:113,235-275`). | Exists, **not on the board**. |
| Continue from here | Opens the run and continues its session with its memory (`continueFromHistory`). | Exists. |
| Open the schedule | When a run was started by a schedule: `openSchedules({ scheduleId })` (`history-detail-schedule`). | Exists, not on the board. |
| Open outputs | "Open N files" / "See all N files" (`history-detail-outputs`). | Exists, not on the board. |
| Export | Not in the Runs view today. See section 5. | **New** (placement), action open. |
| Back / Forward | Selecting a run is a visited place per the shell spec. | Not designed here. |

## 5. New functionality

| Item | What the user gets | What it needs | Rule that applies |
| --- | --- | --- | --- |
| Export button in the Runs context row | A button in the shared context row. Today the only export is on Trends: "Copy as CSV" and "Save CSV…" (`UsageTrends.tsx:113-132`, `window.orgai.runs.usageCsv`); SPEC 7 and 8 reduce them to one "Export" there and the board repeats it here. | Renderer only if it exports the same usage CSV for the current project and period (`runs.usageCsv(queryFor(projectId, range, now))`). Exporting the list's filtered rows as shown is a different, new feature (renderer, no IPC: build the CSV from the loaded summaries). The Trends spec owns the button's menu and copy. **Owner to decide** which one Runs exports. | Unknown cost is never shown as zero: an unknown cell stays blank or "Not priced" in the file, never 0. Run names are untrusted text: CSV-escape and guard against formula injection. |
| Proposed schedule in "What it left" | A run that ended with an unanswered schedule proposal says so, with a link. | Not in code today (`grep "Proposed schedule"` finds nothing in the renderer). The data would come from the run's pending proposal card (a `schedules` proposal, `ProposalKind`, `types.ts:2470`); a stopped run's open cards are not shown in History today. Renderer only if the record already keeps the card (unverified); otherwise shared types or main work. | Untrusted text rule for any proposal text. |
| Marks, groups, rows | Visual restyle of existing data. | Renderer only. | None. |

Nothing else here needs shared types, IPC or main work.

## 6. Copy

| Where | String |
| --- | --- |
| Context | "**14 runs** · 1 running now"; "Runs", "Trends"; "Search runs and what they changed"; "All · 14", "Failed · 1", "Stopped · 3"; period "All time"; "Export" |
| Card | "Runs"; day labels "Today", "Yesterday", "Tuesday"; "2 runs · $0.84" |
| Row meta (samples) | "4 agents · step 2 of 4"; "1 agent · ended when OrgAI closed"; "3 agents · merged 445e280"; "4 agents · stopped at the spending limit"; cost "Not priced" |
| Status words | Running, Stopped, Finished, Failed |
| Detail | "R14"; "Agents", "Time", "Cost", "Not priced"; "Open the run", "Run it again", "Continue"; "What it left", "Proposed schedule", "Waiting for your answer", "Open", "No files, no merge" |

Differences from the code (the code wins unless SPEC lists a rename; it lists none): bucket label "Still open" (`BUCKET_LABEL`, `lib/runHistory.ts:14`) for runs waiting on the user, which the board never shows; "Continue from here" for "Continue"; "Open" on the row; "Running now · N" and "All runs · N" on the scope control; the kind select options "All kinds", "Work" label (`RUN_KIND_LABELS.work`), "Ask", "Setup". Empty and filter strings to keep: "No runs yet. Start one on the Live tab.", "Nothing is running now." with "Show all runs", "No runs in this project.", "No runs match." / "No <kind> runs match." with "Show all runs", "Show N older runs", "Checking agents…", "Agents not loaded", "Checking files…", "Files not loaded", "Checking what was merged…", "What was merged could not be loaded.", "No merge was recorded for this run.", "How it went", "N more steps in the run.". The Runs / Trends labels are plain words as SPEC 7 states.

## 7. Motion

From SPEC 14.4 "History · Runs":

| What moves | How | Recipe |
| --- | --- | --- |
| Tab | The body fades in with a 4 px rise. | `motion-view` |
| New run | Its row rises in at the top; the count in the sentence changes. | `motion-enter` |
| Run finishes | The status word and colour swap at once; the pulse stops. | instant |
| Select a run | Selection is instant; the detail card fades in. | `motion-view` |
| Sessions under a run | Open and close by height. | `motion-collapse` |

At most 12 working marks pulse at once (`PULSE_MAX`, `RunHistory.tsx:57`); the rest are static. Reduced motion and Pause motion show end states.

## 8. Accessibility

- Today the list is a real table per day (caption, `thead.sr-only` with Run, Agents, Time, Cost, Actions) and Up / Down move between row titles. The board's `.og-row` is a div. Keep table semantics for the rows: a list of rows needs either `role="table"` with `row` and `cell`, or one `table.og-table` per card with `.og-group` as a spanning row. Do not lose the column names for screen readers.
- Each row's status is a word, not colour or a mark alone. The agent strip keeps `role="img"` with the label `Final state of N agents[ in the latest session]: …` (`HistoryRow.tsx:169`). Marks are shape plus colour.
- Selected row: `aria-current="true"` on the title button (as `RunHistory` row today), not only the accent wash.
- Live region `history-count` (`role="status"`, sr-only): "N runs shown." / "No runs match." keep.
- Chips are toggle buttons: add `aria-pressed`. The Runs / Trends control is a radio-group style segmented control as today (`SegmentedControl`, label "History view").
- Detail actions: "Run it again" keeps its `aria-describedby` note; Enter acts on key-up only (key-repeat guard).
- Search field has a visible and accessible label "Search runs and what they changed".
- The ⋯ and Open buttons name the run: "Open R14: stopped", "More actions for R14".

## 9. Tests

Driven by `e2e/runs.mjs` (History tab, scope, search, detail, Run it again, chains; mapped for `components/history/**` in `scripts/e2e-select.mjs:147`), `e2e/assistants.mjs` (Chat History: `history-folder`, `history-more`, `history-save-as-project`), `e2e/outputs.mjs:673` (`history-outputs`), `e2e/layout.mjs:305,479` (`.run-row button.run-open`, screenshots), `e2e/org-change.mjs:166`, `e2e/knowledge.mjs`, and `e2e/history.mjs` (token-spending, restart, opens a run from the Runs tab, `.run-row .run-open`; not in the free chain).

Test ids and classes that scripts read and must survive: `history`, `history-scope`, `history-scope-empty`, `history-scope-clear`, `history-search`, `history-count`, `history-chip-all`, `history-chip-<bucket>`, `history-clear`, `history-day`, `history-older`, `history-more`, `history-menu-open`, `history-menu-window`, `history-menu-continue`, `history-menu-outputs`, `history-save-as-project`, `history-retro`, `history-folder`, `history-outputs`, `history-scheduled`, `history-files-unknown`, `history-row-strip`, `history-row-strip-loading`, `history-row-strip-failed`, `history-detail`, `history-detail-status`, `history-detail-open`, `history-detail-again`, `history-again-sub`, `history-again-note`, `history-again-error`, `history-detail-retry`, `history-retry-sub`, `history-retry-confirm-box`, `history-retry-confirm`, `history-retry-cancel`, `history-retry-error`, `history-detail-continue`, `history-detail-schedule`, `history-detail-outputs`, `history-agent-marks`, `history-steps`, `history-left`, `history-left-note`, `history-left-branches`, `history-left-branches-note`, `run-kind`, the row classes `tr.run-row` (with `data-sessions`, `data-chain`) and `button.run-open`, `button.hb-main`, and `.hb-detail-title`.

Changes in the same change:

- `tr.run-row`, `.run-row .run-open`, `button.hb-main`, `.hb-detail-title`, `tr[data-chain]` are class and element selectors on the old table. Add `data-testid="history-row"` on the new row and `history-row-open` on its Open button, and update `runs.mjs:270,878,899,1245`, `layout.mjs:305`, `history.mjs:48`, `RunHistory.tsx:154` (focus lookup) and `:160` (fallback focus) in the same change.
- `runs.mjs:228-245` asserts the scope control text "All runs · N" and "Running now · N" and its empty state. Update if the control moves or is folded into the Running chip.
- `runs.mjs:228-261` reads `history-detail-*`, `history-left-*`, `history-row-strip`; keep ids.
- New: Export in the context row (once decided), the day-group sums, the "Proposed schedule" row if built.

Unit tests: `src/renderer/src/lib/runHistory.test.ts` and `runChains.test.ts` (data), `components/history/` tests if any, `groupStatus`. Add a test for the meta line "N agents · result" if it becomes a helper.

## 10. Done when

- [ ] Layout matches `../screens/History.dark.jpg` and `.light.jpg` at 1440 px and 760 px.
- [ ] Every element in section 3 is present; every interaction in section 4 works; the day totals use `sumCosts` and never show unknown cost as $0.
- [ ] The old `h2`, per-day tables, kind badge layout and `.hb-*` CSS are gone; the per-row Open, ⋯ menu, sessions chevron, Scheduled badge, outputs button and Chat's Folder column are still reachable.
- [ ] Try again, Run it again (key-up guard), Continue from here, Open the schedule and Open outputs still work on the detail card.
- [ ] Search, chips, period, kind and the scope narrowing agree with the counts.
- [ ] Reduced motion shows end states; at most 12 marks pulse.
- [ ] `npm run typecheck`, the unit suite, `e2e/runs.mjs`, `e2e/assistants.mjs` and `e2e/outputs.mjs` pass with selectors updated.

## 11. Not designed or not verified

Not designed: keep today's behaviour and place in the nearest group.

- Trends: see [Trends.md](Trends.md). The Runs / Trends control and Export are shared with it.
- The scope control "Running now · N / All runs · N" (`history-scope`) and its empty state: not on the board. The sentence "1 running now" shows the count. To keep the function, keep a two-option segment next to Runs / Trends or make the "Running" chip carry it (the chip counts only the working bucket, the scope also includes runs waiting on the user, so they differ). Owner to decide; the e2e script needs updating either way.
- The kind select (All kinds, Work, Ask, Setup; hidden for virtual projects): keep in the context row beside Period.
- Chips for Running, Still open and Finished when they have runs: shown by rule (every bucket with a count), not only the two on the board.
- Row parts the board omits: sessions chevron and member rows, kind badge (`run-kind`), Scheduled badge, "Open in Live" badge, outputs button, Chat's Folder column, Open button, ⋯ menu. Place them in the row's right cluster and meta line.
- Detail parts the board omits: the meta line, the run summary fallback, "Try again", "Open the schedule", the agents tally section, "How it went" steps, merge results ("What it left" branches), the Open files button, notes and errors. Keep in the card's reading order after the tiles and actions.
- Agent marks: `waiting` and `idle` states have no variant in the board's mark set (`.og-marks` has success, failed, stopped, working).
- "All chats" naming and Chat's History (Folder column, Save as project) belong to the Chat spec (SPEC 13.2).
- Empty, loading and filtered-empty states: not drawn; restyle with `.og-empty`.
- The "Proposed schedule" row in "What it left" has no code behind it; the sample may be only a drawing of a feature the owner wants. Open question.
- The Export action in the Runs view (section 5).
- "Run finishes" row swap: instant by SPEC; the existing `motion-pulse` on a running dot goes when it ends.

Not verified: no code was run; the e2e line numbers and test ids were read from the scripts. Whether the board's "N agents" prefix should include non-running states was not checked. The record-based claim that a stopped run's proposal card is unavailable to History is unverified.
