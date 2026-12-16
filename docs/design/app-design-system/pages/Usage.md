# Usage (`Usage`)

> What your runs cost and where the time and tokens went, across every project, for Today, the last 7 days, this month or last month.

| | |
| --- | --- |
| Screens | `../screens/Usage.dark.jpg`, `../screens/Usage.light.jpg`, states: `../screens/Usage.pt.dark.jpg` (Today, by the hour), `../screens/Usage.p7.dark.jpg` (Week), `../screens/Usage.pl.dark.jpg` (Last month, Tokens metric), `../screens/Usage.mid.dark.jpg` (half way through a period change) |
| Reference markup | `../reference/Usage.html` (Month, the main state), `../reference/Usage.pt.html`, `../reference/Usage.p7.html`, `../reference/Usage.pl.html`, `../reference/Usage.mid.html` |
| Generator | `../source/p-usage.mjs` (markup and the script that plays the period change), `../source/p-dash.mjs` and `../source/site.mjs` (chart helpers), `../source/build2.mjs:19` (the four frames) |
| Replaces | `src/renderer/src/views/UsageView.tsx:98`, `src/renderer/src/components/usage/*` (panels listed in section 1) |
| Build stream | P2 Usage and Trends, in [BUILD-PLAN.md](../BUILD-PLAN.md) |
| Shared parts | `./Charts.md` (StatTile, Sparkline, Columns, RankedBars, Meter, ChartLegend, ChartTooltip, hero figure tile, efficiency lanes, series colours) |

![Usage, dark](../screens/Usage.dark.jpg)

States on the board. The four period states are one interactive board, not four pages.

| State | Board file | What is different |
| --- | --- | --- |
| Month (default) | `Usage.html` | 1 Dec to 10 Dec, 34 runs, 10 day-bars, Cost metric |
| Today | `Usage.pt.html` | "Today, 10 Dec", chart drawn by the hour, x ticks `00:00 03:00 07:00 10:00 Now`, "vs yesterday by this time" |
| Week | `Usage.p7.html` | "4 Dec to 10 Dec", 7 day-bars, "vs the 7 days before" |
| Last month | `Usage.pl.html` | "1 Nov to 30 Nov", 30 bars, hero meter amber at 81%, "Month closed", "vs October"; shown here with the Tokens metric (y ticks `0k` to `200k`) |
| Half way through a change | `Usage.mid.html` | Today picked 40% of the way from Month: the figures are between the old and new value, the period words and tick labels are already the new ones. This is a still of the motion in section 7, not a state the page rests in. |

## 1. What it replaces

This page replaces the current Usage page. The old layout, classes and components are removed, not kept beside it.

What is in the app today (all under `src/renderer/src/`):

| Today | Where | Fate |
| --- | --- | --- |
| Page shell: top bar with h1, CSV buttons, "Updated", live note; sticky filter bar; scope row; footer | `views/UsageView.tsx:512-654`, `components/usage/UsageHeader.tsx:7-52`, `UsageFilterBar.tsx:259`, `UsageChips.tsx:12` | Replaced by the page frame (SPEC 2): top bar h1 only, context row `.og-ctx`, grid `.og-g`. The sticky bar (`.usage-sticky`, `--usage-filters-h` scroll padding, `UsageView.tsx:241-262`) is not designed: it goes (section 11). |
| Hero card "Pacing": figure, pace line, projection, burn dial, plan gauges | `components/usage/Pacing.tsx:77`, `BurnDial` at `:23`, `lib/gauge.ts`, `components/limits/PlanGauge.tsx:30` | Replaced by the cost hero card and the Plan limits card. The dial is deleted, `lib/gauge.ts` is deleted once `PlanGauge` is gone from Home too (SPEC 8). |
| KPI band, four tiles that also switch the chart metric, with a sliding bar | `components/usage/UsageSummary.tsx:70-338`, `kpiFigure.ts` | Replaced by four `StatTile`s that do not switch anything. The metric switch lives only in the Spend over time card. |
| Spend over time: SVG stacked bars (max 40 px wide), crosshair, hatched gaps, partial lane, Compare overlay, legend toggles, table | `components/usage/SpendPanel.tsx:63-826`, `lib/usageAreas.ts`, `styles/usage-charts.css` | Replaced by `Columns` (Charts.md). `.uc-tip`, `.uc-readout`, `.uc-ribbon*` are deleted (SPEC 8). |
| Where it went: card with four tabs (Project, Model, Role, Connection), ribbon, ranked rows with popover menus | `components/usage/BreakdownCard.tsx:21`, `RankedBars.tsx`, `ProjectsPanel.tsx`, `ModelsPanel.tsx`, `RolesPanel.tsx`, `ConnectionsPanel.tsx`, `lib/usageRibbon.ts` | Replaced by one card with a Group by select and `RankedBars`. The ribbon goes. |
| Efficiency: four measure tiles, "Show as table" disclosure with the by-project table | `components/usage/EfficiencyPanel.tsx:81-151`, `lib/usageEfficiency.ts:324-424` | Replaced by the lanes picture and numbered key (Charts.md "Efficiency lanes"). The by-project table moves behind the card's Table button. |
| Runs worth a look (table with sort select, per-row detail, Show more) | `components/usage/WastefulRuns.tsx:70-193`, `usageTableParts.tsx` | Restyled onto `.og-table`; two columns added (Project, Time). |
| Cost by tier: donut plus list, lead-alone-vs-reports table | `components/usage/StaffingPanel.tsx:55-140`, `TierDonut.tsx`, `lib/usageStaffing.ts` | Donut deleted. Ranked bars plus two muted lines. |
| All runs: `<details>` disclosure with the full table | `components/usage/AllRuns.tsx:222-237` | Restyled as the last card with a count and a Show button. |
| Empty, error, loading, banners, notes | `components/usage/UsageStates.tsx`, `UsageNotes.tsx` | Kept (copy and behaviour), restyled with the new card. Not on the board. |
| Chips of drilldowns | `components/usage/UsageChips.tsx:12` | Kept, placed under the context row (section 2). |

Kept as it is: `useUsageOverview` (`components/usage/useUsageOverview.ts:55`, fetch, debounce 150 ms, silent live refresh, previous-span fetch), `useUsageCsv` (`useUsageCsv.ts:20`), the announcer (`UsageView.tsx:131-165`, one polite region, at most one announcement per 2 s, `usage-live`), `usePageArrival`, the `UsageFilters` model and its narrowing helpers (`lib/usageOverview.ts`), every figure formatter (`@shared/view/cost`, `lib/usagePage.ts`), the store slices `usageFilters`, `usageFocus`, `openUsage`, `openUsageRun` (`store/useAppStore.ts:1729-1755`), the deep links (`usageFocus.section` `usage-efficiency` / `usage-runs`, `usageFocus.metric`), and the day-pick drilldown.

## 2. Layout

Page frame, top to bottom (SPEC 2, 6). The page has no `is-narrow`; max width 1320 px.

1. Top bar `.og-top`: back and forward, `h1` "Usage". No buttons (the Export button and CSV status move into the page, section 3).
2. Context row `.og-ctx` (min height 44 px, wraps): summary sentence `.og-sum.is-steady`, the period segmented control, Projects select, Kinds select, then a spacer and the Export button. Today's optional Connection select follows Kinds when `showConnectionSelect` is true (`lib/usagePage.ts:485`).
3. Chips line (only when a narrowing exists): the model, role, day, connection, "Cost: no price" and "Clear all filters" chips of today, directly under the context row. It collapses to height 0 when empty (`motion-collapse`). The context row itself never moves when a chip is added or removed.
4. Banners (only when needed): truncated, refresh failed, load error, legacy note. Kept from today.
5. Grid `.og-g`, 12 columns, 16 px gutter:

| Row | Cards | Spans |
| --- | --- | --- |
| 1 | Estimated cost (`.og-card.is-hero`), Plan limits | 8 + 4 |
| 2 | Tokens, Runs, Agent time, Cost per run (stat cards with a sparkline) | 3 + 3 + 3 + 3 |
| 3 | Spend over time, Where it went | 8 + 4 |
| 4 | Efficiency | 12 |
| 5 | Runs worth a look, Cost by tier | 8 + 4 |
| 6 | All runs | 12 |

Breakpoints (SPEC 2): at 1100 px the 3s become 6s and the 4s and 8s become 12; at 760 px one column. The Efficiency card is a container (`.og-eff-wrap`): two columns when wide, the key under the timeline below about 700 px of card width, lane names hidden below 560 px. Scrolling: `.og-main` is the one scroller.

Reading order is also the arrival order (`motion-arrive-band`, at most six steps): ctx row 0, hero and Plan limits 1, tiles 2, chart pair 3, Efficiency 4, tables 5, All runs 5.

The empty-all state (no run has ever existed) replaces rows 1 to 6 with `EmptyAll` and shows no context row, as today (`UsageView.tsx:522`).

## 3. Elements

Where each figure comes from. "overview" is the `runs:usageOverview` result (`UsageOverview`, `src/shared/types.ts:3155`), fetched by `useUsageOverview` through `window.orgai.runs.usageOverview` (`preload/index.ts:189`) for the period, kinds and projects. "data" is `usageData(overview, filters)` (`lib/usageOverview.ts:675`): the server rollups when no client narrowing applies, otherwise rollups folded from `overview.runs` (limit 2,000, `USAGE_STATS_MAX_LIMIT`). "previous" is the second overview for the equal earlier span (`useUsageOverview.ts:162-190`).

### Context row

| Element | Classes | Shows (data and where it comes from) | States | Behaviour |
| --- | --- | --- | --- | --- |
| Summary | `.og-sum.is-steady` (350 px reserved, one line, ellipsis, tabular figures) | `{range} · <b>{n} runs</b> · costs are estimates`. Range from `periodLabel` (`lib/usageOverview.ts:213`) with the "(N days)" part dropped (`periodDates`, `lib/usagePage.ts:30`): "Today, 10 Dec", "4 Dec to 10 Dec", "1 Dec to 10 Dec", "1 Nov to 30 Nov"; the year is added only when it differs. Runs: `data.matchedRuns`. Singular "1 run" (`runsPhrase`, `lib/usagePage.ts:25`). Full text in `title` and in the sr-only `usage-scope` line. | loading (runs part blank) | Static. Never changes the width of the row. |
| Period | `.og-seg` group `aria-label="Period"`, `data-testid="usage-period"` | Options `Today`, `Week`, `Month`, `Last month`. Selected: `is-active`. Stored in `UsageFilters.period` (`lib/usageOverview.ts:67`). | one active | Pick sets the period through `applyFilters` (`UsageView.tsx:271`), which bumps `filterSeq` (draw). Nothing slides, no weight change, no control changes size. |
| Projects | `.og-select` or `.og-sel` trigger, `data-testid="usage-projects"` | "All projects", one project name, "N projects" (`projectsButtonText`, `lib/usagePage.ts:459`). Menu: search over 8 or more projects, grouped list with counts (`projectOptionGroups`, `:428`). Multi-select, as today. | none, some | Sets `filters.projectIds`. |
| Kinds | same, `data-testid="usage-kinds"` | "All kinds" or the chosen kinds (`kindsButtonText`, `:464`); options Work runs, Setup, Ask, Chat, Assistants (`USAGE_KIND_LABELS`, `lib/usageOverview.ts:43`). Multi-select. | none, some | Sets `filters.kinds`. |
| Connection (conditional) | `.og-select`, `data-testid="usage-connection"` | Only when more than one connection ran (`showConnectionSelect`). "All connections" + `overview.connections`. Not on the board: keep. | hidden, shown | Sets `filters.connection`. |
| Updated, live note | `.og-mono.og-muted`, `usage-updated`, `usage-live-note` | "Updated 14:02" (`updatedText`, `lib/usagePage.ts:57`); "N runs are still going; their figures will grow." (`liveNote`, `:138`). Not on the board (the top bar has no room, SPEC 2): placed right of the spacer, left of Export. | hidden until loaded | Not announced. |
| Export | `.og-btn`, opens a menu (`.og-pop`) | One button "Export". Menu items "Copy as CSV" (`data-testid="usage-copy-csv"`) and "Save CSV..." (`usage-save-csv`), disabled while no data or no runs (`UsageView.tsx:517`). | idle, busy (`csv.busy`), disabled | Items call `csv.copy()` and `csv.save()` (`useUsageCsv.ts`). The status line `usage-csv-status` (role `alert` on failure, else `status`) is shown under the context row, as today (`UsageHeader.tsx:42`). |

### Estimated cost (hero) and Plan limits (row 1)

| Element | Classes | Shows (data and where it comes from) | States | Behaviour |
| --- | --- | --- | --- | --- |
| Card | `.og-card.is-hero.c8`, title "Estimated cost" | With a model chip the title reads "Model cost" (`summaryModel`, `lib/usagePage.ts:187`). | | |
| Period word | `.og-mono.og-muted` right of the title | `today, by the hour` / `the last 7 days` / `this month` / `last month` | | Switches at once (text, not a number). |
| Figure | `.og-figure` (Inter 600 40/48) | The cost item of `summaryModel` (`lib/usagePage.ts:162`): `data.totals.cost`, formatted by `costView(cost, {precision:'page'})` (`@shared/view/cost`). Lower bound shows "$71.60+" (`data.lowerBound`, or partial cost). Unknown shows "Not priced". Nothing spent shows "Nothing spent". Never "$0". | known, lower bound, not priced, nothing spent | Counts to the new value in 450 ms (`useCountUp`); a not-priced or nothing-spent figure never counts (`figureNumber`, `components/usage/kpiFigure.ts:23`). Final value read once through an sr-only copy (today's pattern, `Pacing.tsx:117-122`). |
| Change line | `.og-delta.is-up` or `.is-down` | "$9.40 vs the same days last month": spend minus the earlier period at the same point (`pacingModel(...).pace`, `paceOf`, `lib/usagePacing.ts:138`). Words per period: Today "yesterday by this time", Week "the 7 days before", Month "the same days last month", Last month "October" (the month name before). Today's words come from `previousPeriodWords` (`lib/usageOverview.ts:221`) and change (section 5). Not compared when any run is unpriced or a lower bound: "Not compared with {words}: some usage is not priced." (kept, `usagePacing.ts:142`). | up, down, level, not compared | Text switches at once. |
| Meter | `.og-meter` (`is-warn` from 80%, `is-over` at the limit) | Spend of the calendar month against the monthly limit. The figure on the board for Today, Week and Month is the same (this month's spend); Last month shows last month's. **No app-wide monthly limit exists today** (section 5, item 1). | under 80, 80 and over, over | Width slides to the new share in 480 ms; crossing 80% changes colour over 240 ms. |
| Limit line | plain 13/20, left | "24% of your $300 monthly limit". | | Count-up on the percent. |
| Pace line | `.og-muted`, right | "On pace for $222" (`pacingModel.projectionText` = "Projected $222 by 31 December", shortened). Last month: "Month closed". Missing projection keeps today's reasons (`usagePacing.ts:17-23`: "Projection needs more data", "Projection hidden: some usage is not priced", "Projection hidden: older runs in this period are not loaded"). | shown, early, unpriced, truncated, ended | Switches at once. |
| Plan limits card | `.og-card.c4`, title "Plan limits", right link "AI providers" | One `RankedBars` row per plan window of each connection in use: name "Claude · 5-hour window", value "42%", meter. Source: `useLimitEntries` (`components/limits/useLimitEntries.ts:79`) which reads `usageByConnection` (store, `UsageStatus`); rows from `usageRows(usage)` (`components/UsageMeter.tsx:55`) so all windows show (today only the tightest does, `windowEntry`, `useLimitEntries.ts:56`). A proxy with a budget shows one row from `spendEntry` (`:71`). Meter colour: accent, `is-warn` from 80%, `is-over` when limited (`usage.status === 'rejected'`). Hidden entirely under the mock adapter and for API keys (today's rule); then the hero takes all 12 columns. | rows, none | The link opens Settings, AI providers (`menuActions.ts:228`, `APP_SETTINGS_SECTIONS.connections`). |

### Stat cards (row 2)

Four `StatTile`s as `.og-card.c3` with `.og-card-b` padding-top 14 and gap 2 (`../source/p-usage.mjs:8`). Not buttons, not a metric switch.

| Card | Label | Value source | Change line | Sparkline source |
| --- | --- | --- | --- | --- |
| Tokens | "Tokens" (with a model chip "Model tokens") | `summaryModel` tokens item: `formatTokens(tokenTotal(t.tokens))`, "+" suffix when a lower bound | "0.7M vs before" on the board. Today the line is a percent ("+12% vs the previous 30 days", `percentDelta`, `lib/usagePage.ts:91`). Board form: absolute change with arrow; see section 11 item 4. | `sparkSeries(slots, 'tokens')` (`lib/usageDashboard.ts:95`) over the chart's buckets |
| Runs | "Runs" | `data.totals.runs` | same | `sparkSeries(slots, 'runs')` |
| Agent time | board label "Agent time"; the code's label is "Wall time" (`lib/usagePage.ts:227`) | `formatDuration(t.wallMs)` | same | `sparkSeries(slots, 'wall')` |
| Cost per run | "Cost per run" ("Model cost per run") | Median of the rows' known costs (`runCosts`, `median`, `lib/usagePage.ts:79-83`, mean in the title attribute); "Not priced" when none is known, "—" with no runs | same | `sparkSeries(slots, 'cost')`, an unknown bucket is a gap, never a zero (hollow dot today, `components/usage/Sparkline.tsx:92`) |

The label conflict ("Agent time" vs "Wall time") is flagged in section 11. SPEC 13.2 and 14.4 list no rename. Rule: the code's label wins until the owner says otherwise, because the code explains the difference (clock time runs were open, not the Home figure "Agent time", `UsageSummary.tsx:55-62`).

The sparkline points follow the period: Today 1 point per hour so far, Week 7, Month 1 to 31, Last month 28 to 31. Fewer than 2 points draw no line (`sparkDrawable`, `lib/usageDashboard.ts:307`).

### Spend over time (row 3, span 8)

| Element | Classes | Shows (data and where it comes from) | States | Behaviour |
| --- | --- | --- | --- | --- |
| Title row | `.og-card-h` | Title "Spend over time"; then the metric segmented control `aria-label="Chart shows"` (`Cost`, `Tokens`, `Runs`; `METRIC_WORD`, `lib/usageDashboard.ts:24`); then the ghost button "Table" (`data-testid="usage-spend-table-toggle"`, `aria-expanded`). | | Metric change calls `onMetric` (`UsageView.tsx:428`): redraws the chart only (the stat cards do not depend on it), announces `metricAnnouncement`. When every bucket is unpriced the metric falls back from Cost (`resolveMetric`, `lib/usageDashboard.ts:20`). |
| Legend | `.og-legend` (one row under the title) | One swatch per series: the top five projects by cost then "Other (N projects)" (`assignSeries`, `lib/usageCharts.ts:23`; `otherNames`, `:385`). | 1 series: no legend | Today the legend rows are toggle buttons (hide or show a series, `usage-spend-legend-row`, `UsageView.tsx:449`) and highlight on pointer. Kept as such on `ChartLegend` (Charts.md). |
| Chart | `.og-chart` (`--h: 220px`) | Stacked columns of the chosen metric per bucket. Bucket is an hour for Today, a day for Week, Month and Last month. | known, partly priced (stripe), not priced (hatched slot), empty slot (no mark) | See Charts.md `Columns`. Click or Enter on a bar narrows the page to that bucket (a chip), as today (`SpendPanel.tsx:381-386`). |
| Y axis | `.og-yaxis` | 5 labels at 0, 25, 50, 75 and 100% of the axis maximum, `formatTick` (`lib/usageCharts.ts:81`): `$16 $12 $8 $4 $0`, tokens `200k … 0k`, runs whole numbers. | | Labels switch at once when the metric or period changes; the grid does not move. |
| X axis | `.og-xaxis` | 5 labels: Today `00:00 03:00 07:00 10:00 Now`; Week `4 Dec 5 Dec 7 Dec 9 Dec Today`; Month `1 Dec 3 Dec 6 Dec 8 Dec Today`; Last month `1 Nov 8 Nov 15 Nov 22 Nov 30 Nov` (no "Today": the period is over). Last label primary 600. Picked with `thinLabels` (`lib/usageCharts.ts:155`). | | |
| Options (not designed) | | Today's Compare with previous period toggle (`usage-spend-overlay`, `SpendPanel.tsx:495-520`) and Group by Day / Week / Month (`BucketControl`, `UsageFilterBar.tsx:57`) are not on the board. SPEC 5 allows one segmented control in the title row. Keep both: in one "Chart options" popover opened by a ghost icon button after Table (section 11). With the four new periods the span is at most 31 days, so the automatic bucket is always Day (`autoBucket`, `lib/usageOverview.ts:176`); Week buckets remain reachable only through the popover, Month never applies (`bucketRefusal`, `:181`). | | |
| Table view | `ChartTable` (`components/usage/ChartTable.tsx:33`) | Replaces the plot while open: columns Period, then one per series, then Runs. Caption "Spend over time by project". `data-testid="usage-spend-table"`. | | |

### Where it went (row 3, span 4)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Group by select | `.og-select` in the title row, `aria-label="Group by"` | `By project`, `By model`, `By role`, `By connection` (replaces the four tabs `usage-where-tab`, `BreakdownCard.tsx:14-19`) | one of four | Changes the list; the list redraws (bars slide). |
| Ranked list | `.og-rank` | Largest first. By project: `data.projects` (`UsageProjectRollup`), each with the series swatch (colour follows the project, the first five; the rest are "Other"); by model `data.models`; by role `data.roles`; by connection `data.connections`. Value: cost formatted by `CostText` rules, "Not priced" or "$0.84+", never $0. Meter width = share of the largest. | empty: one muted line "No runs in this view." | A row is a button that narrows the page (project chip, model chip, role chip, connection select) exactly as today (`ProjectsPanel`, `ModelsPanel`, `RolesPanel`, `ConnectionsPanel` call `onNarrow`). Hovering a project row highlights its series in the chart (`onHighlight`). |
| Table | ghost "Table" button | Not on the board for this card. Keep today's `ChartTable` (`usage-project-table` family, `ProjectsPanel.tsx:171`) behind a ghost Table button in the title row only when the Group by select leaves room; otherwise place it in the card's footer (section 11). | | |

### Efficiency (row 4)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Title row | `.og-card-h` | "Efficiency", ghost button "Table" (swaps in today's by-project table: `efficiencyByProject`, `lib/usageEfficiency.ts:475`, columns `EfficiencyPanel.tsx:25-34`, sortable). | | |
| Caption | `.og-eff-t` | "The typical run of 96, drawn to scale." 96 = the runs that spawned reports (`reportTiming` rows, `lib/usageStaffing.ts:33`). | | |
| Lanes | `.og-lanes` | One lane per agent of the typical run, with numbered pins. See Charts.md "Efficiency lanes". Needs data that does not exist today (section 5, item 2). | | `role="img"` with a full sentence label. |
| Legend | `.og-legend` | `Lead working`, `Report working`, `Lead waiting on reports` (line swatch), `Returned nothing` (hatch swatch) | | |
| Key | `.og-key` | Four lines, the same four measures as today (`efficiencyMeasures`, `lib/usageEfficiency.ts:361`): 1 "2s" **Time to first report.** 2 "1.0×" **Overlap.** 3 "10%" **No result.** 4 "$0.63" **Median run.** Each with its reading sentence from the measure (`firstSpawnReading`, `overlapReading`, the no-result and cost readings). A measure with fewer than three runs shows "Too few runs" (`MEASURE_MIN_RUNS = 3`). | each measure: value or too few | The value is today's button that sorts Runs worth a look and moves focus there (`EfficiencyPanel.tsx:38-62`, `onPickSignal`): kept, so cost and no-result values are buttons (`aria-describedby` the reading). Time to first report and overlap stay static (`sort: null`). The definition tips (`DefinedTerm`) stay on the bold names. |
| Distribution strip | `.og-strip` inside key line 4 | One dot per priced run on a log cost axis, median line, outliers in warning colour; axis labels `$0.10 $1 $10`. See Charts.md. | fewer than 3 priced runs: strip hidden | `role="img"` with the median and the outliers in the label. |

### Runs worth a look and Cost by tier (row 5)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Runs worth a look | `.og-card.c8`; sort `.og-select` `aria-label="Sort by"` in the title row (`data-testid="usage-wasteful-sort"`) | Table `.og-table`, columns Run (`th scope=row`, 38%), Project (24%), Why (18%), Time (10%, number), Cost (10%, number). Sort options come from `WASTEFUL_SORT_LABELS` (`lib/usageEfficiency.ts:98`): `Cost with no result`, `Most expensive`, `Lowest cache hit`, `Most retries`, `Most nudges`, `Most idle time`; the board shows `Cost with no result`, `Most spend` and `Longest`, and the last two are not in the code (code wins, section 11). Rows: `wastefulRuns` (`lib/usageEfficiency.ts:14`). Today's columns are Run, Cost, Why it is worth a look; Project (`row.projectName`) and Time (`row.usage.wallMs`) are added. Cost cells: "$14.20", lower bound "$0.84+", "Not priced". | empty: "Nothing stands out in this period." | The run name opens the run (`openUsageRun`, `usage-run-open`). The per-row toggle with reasons, the "No result" tag and "Show N more" stay (`WastefulRuns.tsx:121-185`). |
| Cost by tier | `.og-card.c4` | `RankedBars` with the accent hue (the list is not a legend): `Deep $48.33 · 68%`, `Everyday $23.27 · 32%`; every tier that has a cost (top, deep, everyday, fast, other; `TIER_FILL` keys, `TierDonut.tsx:9`). Under it two muted lines: "Lead alone: 13 runs, median $0.14", "With reports: 21 runs, median $1.02" (the lead-versus-reports table, `StaffingPanel.tsx:105-134`, medians over team runs). Unpriced runs: the note "N runs unpriced, left out of this split." stays (`StaffingPanel.tsx:87`). | empty: "Not enough priced runs to split by tier." | `usage-tier-table` (`ChartTable`) stays reachable through a ghost Table button. |

### All runs (row 6)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Card | `.og-card.c12` | Title "All runs", `.og-count` with `data.rows.length`, small button "Show". The board's Show links to History (`p-usage.mjs:131`); today the card opens the full table in place (`AllRuns.tsx:222`). Rule: Show opens the table inside the card (label becomes "Hide", `aria-expanded`), because the History page cannot take Usage's narrowings. Section 11 asks for the owner's choice. | closed, open | `runsOpen` state of `UsageView.tsx:114` is kept (a project drilldown or the "N of M priced" link opens it). The table `usage-runs-table` keeps its columns, sorting, virtual window and "Show N more" (`AllRuns.tsx:119-214`). |

## 4. Interactions

| Interaction | What it does and calls | Status |
| --- | --- | --- |
| Pick a period | `applyFilters({...filters, period})` (`UsageView.tsx:271`): sets the store filters and `localStorage['orgai.usage.v1']` (`store/useAppStore.ts:1729`), refetches (debounced 150 ms, `useUsageOverview.ts:110`), says the new period once, bumps the draw counter. Today's options are 7 days, 30 days, This month, Last month, Months... (`UsageFilterBar.tsx:40-45`). | Changed |
| Today | New period `{kind:'today'}`; chart by the hour (section 5). | New |
| Pick projects or kinds | Same handlers as today (`UsageFilterBar.tsx:109-190`). | Exists, restyled |
| Remove a chip, Clear all filters, Esc on a bucket pick | `onRemoveChip`, `onClearAll`, `onClearBucket` (`UsageView.tsx:316-347`), focus never to body. | Exists |
| Click or Enter on a bar | `onNarrow({bucket, projectId?})` (`SpendPanel.tsx:381`) adds a day (or hour) chip. | Exists, Today adds hour picks |
| Chart keyboard | Left and Right move between buckets, Home and End jump, Enter narrows, Escape hides the tooltip then clears a pick (`SpendPanel.tsx:386-398`, `moveIndex` `lib/usageAreas.ts:39`). | Exists |
| Metric segmented control | `onMetric`. | Exists |
| Legend press | `toggleSeries` hides or shows a series, never the last one (`lib/usageDashboard.ts:161`); resets when period or projects change (`UsageView.tsx:457-462`). | Exists |
| Group by select | Switches the ranked list. | Changed (was four tabs) |
| Ranked row press | Narrows the page (`onNarrow`). | Exists |
| Efficiency value press | `onPickSignal`: sorts Runs worth a look and moves focus (`UsageView.tsx:620-623`). | Exists |
| Sort select, row toggle, Show more | As today. | Exists |
| Export menu | Copy as CSV / Save CSV... (`useUsageCsv`). | Changed (one button) |
| Plan limits link | Opens AI providers. | Exists |
| Deep link `usageFocus.section` | Focus lands on that card's `h2` after the data renders, All runs opens first (`UsageView.tsx:388-403`). Test ids `usage-efficiency`, `usage-runs` stay on the cards. | Exists |
| Deep link from Home with a metric | `openUsage({period:{days:7}, metric})` (`dashboard/WeekSection.tsx:37`) sets Week and presses the metric (`UsageView.tsx:439-443`). Week = last 7 days, so this keeps working unchanged. | Exists |
| Home "Open Usage" on the activity map | Opens `{days:30}` today (`dashboard/WeekSection.tsx:42`); a day pick from Trends also opens `{days:30}` (`store/useAppStore.ts:1738`). 30 days is gone: open Month (section 11 item 1). | Changed |
| Live refresh | Silent refetch on a run end and every 30 s while a listed run is live and the window is focused (`useUsageOverview.ts:117-160`). No visual reset, no draw. | Exists |

## 5. New functionality

| # | Item | Needs | Rules that apply |
| --- | --- | --- | --- |
| 1 | **Monthly limit on the hero meter.** The board shows "24% of your $300 monthly limit". The app has no app-wide monthly limit. Caps exist per project only: `maxDailyUsd` and `maxMonthlyUsd` on a project's config (`src/shared/types.ts:823-824`, read as `ProjectSpend` through `runInsights.projectSpend`, `:10766-10775`, enforced by `main/runtime/spendGuard.ts`). Options for the owner: (a) a new app-wide "Monthly spending limit" setting (shared type, IPC, settings page, main enforcement and the spend guard; Reviewer required); (b) renderer only: the limit is the sum of `maxMonthlyUsd` over the projects in scope, used only when every project in scope that has runs this month has a cap, labelled "of your $N monthly caps"; (c) no limit: the meter shows spend so far against the month's projection (today's dial meaning) with the line "{pct}% of the projected {$}". Recommendation: build (b) with (c) as the fallback now; (a) later. Whatever is chosen, an unknown or lower-bound spend draws no percentage ("Not priced", "At least $71.60"). | (b), (c): renderer only. (a): shared types, IPC, main, Reviewer. | "A change that can raise spend needs the Reviewer" applies to (a) only (it narrows spend, but adds a gate). Unknown cost is never zero. |
| 2 | **Efficiency lanes data.** The lanes picture needs, per typical run, when each report started and ended and whether it returned nothing. A row carries only aggregates (`RunEfficiency`: `reports`, `firstSpawnMs`, `reportSumMs`, `reportBusyMs`, `maxParallel`, `tailMs`, `afterLastReportMs`; `src/shared/types.ts:2806-2840`). Options: (a) draw a schematic from the medians (lead works until `firstSpawnMs`, waits, works again for `afterLastReportMs`; N report bars sized `reportSumMs / reports`, laid end to end when overlap is under 1.2 and side by side otherwise; the last bar hatched when no-result agents exist) and say so in the caption ("Typical run, built from medians"); (b) add a capped list of report spans to `RunEfficiency` (main `runUsage.ts` computes it from agents' `startedAt` and `endedAt`, shared types, cleaner `cleanRunEfficiency`) and pick the run closest to the medians. Recommendation: (a) now, labelled as a schematic, (b) if the owner wants a real run. | (a) renderer only. (b) shared types and main. | Never present invented timing as measured. Fake-adapter tests only. |
| 3 | **Today by the hour.** Does not exist in main. The overview bucket is `'day' \| 'week' \| 'month'` (`UsageOverviewQuery.bucket`, `src/shared/types.ts:2958-2976`; `overviewBucketOf` `src/main/runtime/runUsage.ts:918`; the query sanitiser keeps only those three, `:945`). No per-hour or per-turn timestamps are recorded on a run (`RunUsage`, `:2632-2702`). What exists: every matched run's `startedAt` and totals in `overview.runs` (up to 2,000 rows). Build in the renderer: a chart-only bucket `'hour'` (not sent to main; Today still asks main for `bucket: 'day'`), a trend folded from the rows with the existing `foldRows` (`lib/usageOverview.ts:440`) extended to hour starts, `bucketEnd` (`:422`), `bucketPickOf` (`:431`), `fillBuckets` (`lib/usageCharts.ts:125`), `axisLabel` and `bucketLabel` (`:143-153`). Each run is credited wholly to the hour it started, the same rule main uses for days. One slot per local hour from 00:00 to the current hour (1 to 24 slots; later hours are not drawn, they are not zero); hour starts come from `Date` in local time, never from 3,600,000 ms steps (daylight saving). More than 2,000 runs in a day marks the figures a lower bound (existing `lowerBound` path). | Renderer only. | Unknown cost is never zero (hour buckets keep `costUnknownRuns`). A caveat line in the tooltip is not needed. |
| 4 | **Today and Month as periods; 30 days and Months... retired.** `UsagePeriod` (`lib/usageOverview.ts:31-36`) gains `{kind:'today'}` and drops `{days:30}` and `{kind:'months'}` from the UI. `parseStoredUsage` (`:229`) maps an old stored value: `days:30` and a `months` range to `this-month`, `days:7` stays Week. Default period becomes `this-month` (`DEFAULT_USAGE_PERIOD`, `:85`). `previousSpan` (`:150`) gains Today: yesterday, compared at the same time of day. | Renderer only. | Week means the last 7 days, today included, not Monday to today (SPEC 9 item 11; `periodSpan` `{days:7}`, `:128`). Month means month to date (`this-month`, `:134`). |
| 5 | **Comparison at the same point for every tile.** The board says "vs the same days last month" for all four tiles. Only cost has an at-point comparison today (`previousAtPoint`, `lib/usagePacing.ts:79`); the other tiles compare with the whole previous span (`percentDelta` over `prev.totals`, `lib/usagePage.ts:91-98`). Generalise `previousAtPoint` to tokens, runs, wall time and the cost-per-run median using the previous rows (already fetched with the row limit at maximum, `useUsageOverview.ts:171`). Show the absolute change with an arrow (section 11 item 4). | Renderer only. | A lower bound on either side is not compared (existing rule, `lib/usagePage.ts:168`). |
| 6 | **Month figures on Today and Week.** The meter and the pace line describe the calendar month, whatever period is shown, so Today and Week need this month's spend. When the period is not Month, fetch one more overview for `this-month` with the same kinds and projects (same pattern as the previous-span fetch, `useUsageOverview.ts:162`), fetched once and reused while the month, kinds and projects are unchanged. | Renderer only. | |
| 7 | **Plan limits as every window.** All windows of a connection in use (5-hour, 7-day, model weeklies) instead of the tightest per connection. Data is already in `usageByConnection`. | Renderer only. | Never shown for the mock adapter. |

No new IPC channel, no change to `DESKTOP_CHANNEL_MUTATES`, no shared type is required by items 3 to 7. Items 1 (a) and 2 (b) are the only ones that touch shared types or main.

## 6. Copy

Exact strings from the board. The code's wording wins where noted.

| Where | String |
| --- | --- |
| Top bar | `Usage` |
| Summary | `{range} · {n} runs · costs are estimates` |
| Period options | `Today`, `Week`, `Month`, `Last month` (aria-label of the group `Period`) |
| Selects | `All projects`, `All kinds`; select labels `Projects`, `Kinds` |
| Button | `Export`; items `Copy as CSV`, `Save CSV...` (the code's strings, `UsageHeader.tsx`) |
| Hero | title `Estimated cost`; word `today, by the hour`, `the last 7 days`, `this month`, `last month`; delta `{amount} vs yesterday by this time`, `vs the 7 days before`, `vs the same days last month`, `vs October` (month name); limit `{pct}% of your ${n} monthly limit`; pace `On pace for ${n}`, `Month closed` |
| Plan limits | title `Plan limits`; link `AI providers`; rows `Claude · 5-hour window`, `Claude · weekly` (code: `7-day window`, `windowLabel`, `components/dashboard/dashboardProjects.ts:88-92`: code wins, `Claude · 7-day window`) |
| Stat labels | `Tokens`, `Runs`, `Agent time` (code: `Wall time`, flagged), `Cost per run`; change text `{amount} vs before` on the board; the build writes the period words as in the hero |
| Spend card | title `Spend over time`; segmented `Cost`, `Tokens`, `Runs` (aria-label `Chart shows`); `Table`; chart label `Totals stacked by project for the chosen period: by hour for today, by day otherwise` |
| X ticks | `Today` as the last label of Today, Week and Month; `Now` on the hour chart |
| Where it went | title `Where it went`; select `Group by` with `By project`, `By model`, `By role`, `By connection` |
| Efficiency | title `Efficiency`; caption `The typical run of 96, drawn to scale.`; lane names `Lead`, `Report 1`, `Report 2`, `Report 3`; axis `0 3m 6m 9m`; legend `Lead working`, `Report working`, `Lead waiting on reports`, `Returned nothing`; key: `2s` **Time to first report.** `The lead hands work on almost at once.` / `1.0×` **Overlap.** `Reports work one after another, not side by side.` / `10%` **No result.** `15 agents returned nothing; a tenth of tokens went to them.` / `$0.63` **Median run.** `Half of runs cost less. Two cost over $6; the dearest was $14.20.` (the readings come from the measure functions, so the wording follows `lib/usageEfficiency.ts:347-404`: "Half of your runs cost less than $0.63; the dearest cost $14.20." and "Reports overlap 1.0×: they mostly work one after another." differ from the board, code wins) |
| Runs worth a look | title `Runs worth a look`; select `Sort by`: the six code labels (`Cost with no result`, `Most expensive`, `Lowest cache hit`, `Most retries`, `Most nudges`, `Most idle time`; the board draws `Most spend` and `Longest`); columns `Run`, `Project`, `Why`, `Time`, `Cost`; why values `Most spend`, `Failed twice`, `No result`, `Not priced` (code: `runReasons`, `lib/usageEfficiency.ts:440`) |
| Cost by tier | title `Cost by tier`; rows `Deep`, `Everyday`; `Lead alone: 13 runs, median $0.14`; `With reports: 21 runs, median $1.02` |
| All runs | title `All runs`; button `Show` (`Hide` when open) |
| Kept from today | empty, loading, error, banner, chips, announcements (`lib/usagePage.ts:282-335`, `UsageStates.tsx`, `UsageNotes.tsx`) |

## 7. Motion

From `../SPEC.md` 6d and 14.4 (Usage). One curve `cubic-bezier(0.2, 0.8, 0.2, 1)` (`--ease-out`), `--dur-draw` 480 ms. Reduced motion (OS or Appearance, Pause motion) jumps every value to its end state. While data is being fetched the previous render stays at reduced opacity; no skeleton after the first load (the first load keeps today's `LoadingSkeleton`, sized to the new grid).

| What | How | Recipe |
| --- | --- | --- |
| Page arrives | Cards rise 8 px in reading order (at most six steps), bars grow from the baseline, sparklines wipe, meters grow, the hero and stat figures count up once | `motion-arrive-band` (via `usePageArrival('usage', signature)`, `UsageView.tsx:73`), `motion-draw-grow`, `-wipe`, `useCountUp` |
| Switch period | The chosen option changes colour in 160 ms and nothing else in the row moves; the summary has a reserved 350 px | colour `--dur-base` |
| Bars | Each bar grows or shrinks to its new height in 480 ms, 10 ms stagger per bar from the left (at most 5 steps); stacked segments re-proportion in the same 480 ms | `og-bar` transition, `motion-grow-y` |
| Number of bars | Days that leave collapse to zero width and fade (420 ms) while the rest widen; days that enter do the reverse. No bar is removed and redrawn. Today (up to 24 hour slots) and Month (up to 31) are different counts, so this runs on every change | `og-slot.is-off` (`flex-grow` 0.0001, opacity 0) |
| Axes | Tick labels switch at once; the grid does not move | none |
| Hero figure, tile values, ranked values, run count, tier values | Count from the old to the new value in about 450 ms, easing out. Words (period word, "vs the 7 days before", dates) switch at once | `useCountUp` (`lib/useCountUp.ts`, `lib/countUp.ts`) |
| Meters and ranked bars | Width slides to the new share in 480 ms; crossing 80% changes colour over 240 ms | `og-meter > span` transition |
| Sparklines | Redraw left to right in 560 ms; the end dot slides to its new height | `motion-wipe`, `og-spark i` transition |
| Metric (Cost, Tokens, Runs) | The chart redraws (heights and segments), axis labels swap at once; the tiles do not change | `motion-draw-grow` |
| Group by | The ranked list re-proportions; names switch at once | meter transition |
| Hold on fetch | Previous render at reduced opacity | opacity |
| Live refresh | Nothing draws, figures tween only | `useDrawKey` rule (`components/usage/useDrawKey.ts:12`) |

Draw triggers are only the person's own period, filter or metric change and the page arrival, never first paint of data or a background refresh (`UsageView.tsx:264-268`, `drawSeq`). The board animates bar height only because it is a static mock; the build uses `motion-draw-grow` and `useCountUp` (SPEC 14.3 item 4).

The mid state (`Usage.mid`) is the board caught at 40% of a Month to Today change with the easing `1 - (1 - t)^3` (`p-usage.mjs:68`): hero between $71.60 and $7.40, run count between 34 and 4, ranked and tier values between, meters at the new share.

## 8. Accessibility

- One `h1` "Usage" in the top bar. Each card title is an `h2`, focusable with `tabIndex={-1}` so deep links and the Efficiency press can move focus (`id="usage-efficiency-h"`, `usage-where-h` and the like stay).
- The period control is one radio group named Period (arrow keys move the choice). Selected state is a background, outline and text colour, never bold, so no option changes size.
- The context row summary is plain text; the full scope line stays for assistive tech (`usage-scope`).
- One polite live region `usage-live` (role status, aria-live polite). One announcement per action, at most one per 2 s, joined when they collide (`UsageView.tsx:131-165`). Counting frames are never announced: figures have an sr-only final text.
- Every chart has a text alternative: `role="img"` with a label for lanes and the strip; the columns plot is one focusable group with roving bar focus and a hint line (`SpendPanel.tsx:473`), and every chart card has a Table button (`aria-expanded`, `aria-controls`) that swaps the plot for `ChartTable`.
- Tooltips appear on hover and on keyboard focus (Charts.md); Escape hides the tooltip without moving focus. No `title` attributes on marks.
- Colour never carries a fact alone: unknown cost is a hatched slot and the words "Not priced", a lower bound has a "+", a partly priced bar is striped, outliers are named in the key, the warning meter also prints its percentage.
- Focus after a removed chip goes to the next chip or the first control of the context row, never body (`UsageView.tsx:350-358`). A button that disappears (Retry, Use 30 days) hands focus to the `h1`.
- `aria-busy` on `.usage-view` root while a non-silent fetch is pending (`UsageView.tsx:513`).
- Touch targets grow to 44 px under 760 px (SPEC 2).

## 9. Tests

| Test | What it covers today | Update |
| --- | --- | --- |
| `e2e/usage-app.mjs` (1,290 lines; `usage-view`, `usage-period`, `usage-period-label`, `usage-pacing*`, `usage-spend*`, `usage-chart-tooltip`, `usage-chart-crosshair`, `usage-where*`, `usage-eff-*`, `usage-wasteful*`, `usage-tier-donut`, `usage-runs*`, `usage-kpi-*`, `usage-summary-item`, `usage-projects*`, `usage-kinds*`, `usage-month*`) | Entry points, figures, drilldowns, keyboard, states, layout at 1024x640 and 1600x1000 in both themes, a live run | Rewrite selectors: default period is Month (lines 232-233, 252, 958: "30 days"); `usage-month`, `usage-month-to` go; `usage-kpi-*` and `usage-summary-item` become stat card ids; `usage-pacing*` becomes the hero; `usage-tier-donut` and `usage-where-ribbon-seg` go; `usage-where-tab` becomes the Group by select; `usage-spend-area` and the crosshair become bar and tooltip ids; keep `usage-view`, `usage-live`, `usage-runs*`, `usage-wasteful*`, `usage-eff-value` where the element survives. Add checks: Today draws hour slots, the filter row's x positions are identical across the four periods, no figure reads $0 for an unpriced run. |
| `e2e/usage.mjs` (106 lines; `usage-tab`, `usage-panel`, `usage-trends`, `usage-set-price`, `usage-unpriced`) | The run Usage tab and Trends smoke | Only the chart parts (Charts.md). |
| `e2e/dashboard.mjs` (`dash-week-usage`, `dash-stat-*`, `usage-period`) | Home's Open Usage and stat hand-offs | Update the period expectation after Home opens Month; `dash-stat-*` stays with Home's own build. |
| `e2e/qa-dash-usage-stress.mjs` | Stress | Re-run selectors. |
| Unit, beside `lib/`: `usageOverview.test.ts` (period spans, buckets, stored filters), `usageCharts.test.ts` (`niceTicks`, ticks, slots), `usageDashboard.test.ts`, `usageSpend.test.ts`, `usageAreas.test.ts` (goes with the crosshair code if removed), `usagePacing.test.ts`, `usagePage.test.ts`, `usageEfficiency.test.ts`, `usageStaffing.test.ts`, `usageRibbon.test.ts` (goes), `gauge.test.ts` (goes with `lib/gauge.ts`), `countUp.test.ts`, `usageDraw.test.ts`; `components/usage/rankFlip.test.ts`; `src/renderer/src/styles/tokens.test.ts` (series colours) | | Add: `today` period span and stored-value migration; hour fold, slots, DST day; four-interval `niceTicks`; at-point comparison for every tile; month meter inputs; lanes model from medians. |

Both usage e2e scripts run token-free on the mock adapter (`ORGAI_MOCK=1`), so they cannot show plan limits (hidden under mock): the Plan limits card needs a unit test over `useLimitEntries` rows.

## 10. Done when

- [ ] At 1440 px and 760 px, dark and light, the page matches `Usage.dark.jpg`, `Usage.light.jpg` and the three period states.
- [ ] Every element in section 3 is present; every control that exists today and is not on the board is placed (Connection select, chips, Compare, Group by, CSV status, Updated and live note, definition tips, per-row reasons).
- [ ] Switching Today, Week, Month, Last month moves nothing in the context row (checked by element x positions), and the selected option is not bold.
- [ ] Week shows the last 7 days including today; Month shows month to date; Last month the whole previous month; Today draws one slot per hour up to now.
- [ ] No figure shows $0 for an unpriced run, model or bucket; lower bounds carry "+" and the coverage note; unknown shows "Not priced".
- [ ] Bars, segments, meters, sparklines and figures animate as in section 7; reduced motion and Pause motion show end states.
- [ ] Each chart card has a Table view and a keyboard path to every value.
- [ ] None of `TierDonut`, `BurnDial`, `PlanGauge` (on this page), `.usage-panel`, `.usage-kpi*`, `.uc-tip`, `.uc-readout`, the ribbon, the Pacing card or the sticky filter bar remains.
- [ ] `npm run typecheck`, the unit suite and the e2e scripts of section 9 pass with selectors updated in the same change.

## 11. Not designed or not verified

Not designed: keep today's behaviour unless the owner says otherwise.

1. **30 days and Months... are not on the board.** SPEC 13.2 says the period filter is Today, Week, Month, Last month. Today's default is 30 days (`lib/usageOverview.ts:85`), and the last-30-days entry points exist (Home activity map `WeekSection.tsx:42`, Trends day pick `store/useAppStore.ts:1738`, the "Use 30 days" action of the truncated and empty states `UsageView.tsx:334`, `UsageStates`). Proposed: Month replaces 30 days everywhere, "Use 30 days" becomes "Use Month", a stored `months` range maps to Month. A custom month range is lost; ask the owner.
2. **Sort labels.** The board offers "Most spend" and "Longest"; the code has no such sorts (`WastefulSort`: no-result, cost, cache, retries, nudges, idle). Code wins; "Longest" would be new (sort by `usage.wallMs`), ask the owner.
3. **Label "Agent time" (board) vs "Wall time" (code).** No rename in SPEC. Code wins: use "Wall time" with its definition, unless the owner renames it (then also the definition text, `UsageSummary.tsx:55-62`, and the Home figure).
4. **Change lines.** The board shows absolute change ("▲ 0.7M vs before", "▲ $9.40 vs the same days last month"). Today the tiles show a percent and only the hero's pace line is absolute. Proposed: absolute with the arrow on all five, the percent in the `title`. "vs before" on the board stands for the period words of the hero.
5. **Monthly limit and the lanes data** (section 5, items 1 and 2) need the owner's choice before the meter and the lanes can be real.
6. **Chart options.** Compare with previous period, Group by (Day / Week), and legend-toggle hints have no place on the board. Proposed: one "Chart options" popover (ghost icon button beside Table) holding Compare and Group by. Today's overlay draws the previous period as dashed outlines (`SpendPanel.tsx:780-790`); Columns keeps that, drawn as a 1 px dashed rim over the slot.
7. **Where it went Table button**, **chips line**, **Updated and live note**, **Export CSV status line** and **Connection select** have no board position; the places above are proposals.
8. **Sticky filter bar.** Today the filter bar sticks under the top bar while scrolling (`UsageView.tsx:527`, `--usage-filters-h`). The page frame's context row scrolls with the page. Keep sticky or not: owner's call.
9. **"More filters" under 880 px** (`COMPACT_FILTERS_PX`, `lib/usagePage.ts:490`) is dropped because the context row wraps; if the wrapped row is too tall at 760 px, bring it back.
10. **All runs Show.** In place (proposed) or open History (the board's link target).
11. **The by-project Efficiency table** is placed behind the Efficiency card's Table button; its copy is today's.
12. **Light theme.** Only `Usage.light.jpg` exists; it was not compared pixel by pixel.

Not verified (read from code and docs, no live run): that the hour fold reproduces main's day totals when summed (should be unit tested against a fixture); how `foldRows` behaves for an hour size (written for day, week and month); the plan windows `usageRows` returns for a real Claude Max login (`missingFiveHour`, `components/UsageMeter.tsx:79`, notes one seen without a five-hour row); that the previous-span fetch carries enough rows for an at-point comparison of every tile on a busy month; DST day behaviour; live provider spend. Sample data on the boards (project names, figures, dates) is invented and is not content.
