# History, Trends (`Trends`)

> The project's usage over a period: four figures with how they moved, one chart per day or week, and two tables by role and by kind of run.

| | |
| --- | --- |
| Screens | `../screens/Trends.dark.jpg`, `../screens/Trends.light.jpg` |
| Reference markup | `../reference/Trends.html` |
| Generator | `../source/p-dash.mjs` (Trends body, line 142 on), `../source/site.mjs` |
| Replaces | `src/renderer/src/components/UsageTrends.tsx` (498 lines) and the Trends branch and header of `src/renderer/src/components/RunHistory.tsx` (`:48`, `:230-260`), the `.trends-*`, `.hb-trends`, `.history-table`, `.share-*` styles it uses |
| Build stream | P2 Usage and Trends, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![History Trends, dark](../screens/Trends.dark.jpg)

## 1. What it replaces

This page replaces the existing History › Trends view. Do not keep the old layout beside it: `.trends`, `.trends-controls`, `.trends-totals`, `.trends-chart`, `.trends-col`, `.trends-bar`, `.trends-section`, `.history-table`, `.share-fill` and the `title` attributes on bars are removed, not kept. It uses the same parts as Usage (four stat tiles, one columns chart with a Y axis and tooltip, two tables with meters). The History › Runs view (`RunHistory.tsx`, `history/*`) is another board.

What is in the app today (`UsageTrends.tsx`, rendered inside a `.hb-trends.glass` box by `RunHistory.tsx:259-260`):

| Part | Today |
| --- | --- |
| Header | `RunHistory` draws `h2` "History" and a "History view" segmented control Runs / Trends (`:230-257`). |
| Controls row | Range seg 7 days / 30 days / 90 days / Month (`:170-182`), a month `select` when Month is chosen (`trends-month`, `:184-193`), a "Group by" seg Day / Week (`:194-200`), "Copy as CSV" and "Save CSV..." buttons with a status line (`trends-copy-csv`, `trends-save-csv`, `trends-csv-status`, `:201-216`). |
| Link | "See all projects" (`trends-see-all`, `:219-224`): opens Usage for this project and the same range (`usagePeriodFor`, `:44-48`). |
| States | Banner "Could not load usage" with Retry (`trends-error`), "Loading usage..." (`trends-loading`), empty "No runs in this range" (`trends-empty`) (`:226-250`). |
| Body | Scope note "Every run in this range: work, setup, Ask and saved chats." (`trends-scope`), a totals list: Runs, Tokens, Estimated cost, Run time, Waiting on you (`trends-totals`, `:293-320`), a CSS column chart "Per day" / "Per week" with a Tokens / Cost seg and `title` tooltips (`trends-chart`, `:321-358`), a hatch note, a "Show as table" disclosure (`trends-table`), "By role" and "By kind" tables with share bars (`trends-roles`, `trends-kinds`, `:401-494`). |

Kept as it is (behaviour, hooks, ids): the data call `window.orgai.runs.usageStats(query)` with `kinds` = every run kind and `bucket` day or week (`:23`, `:56-`, `:122-139`), `window.orgai.runs.usageCsv(query)` (`:105-120`), the per-project saved range (`loadRange`, `saveRange` in `lib/trends.ts`, `:84-103`), `lib/trends.ts` (`fillBuckets`, `barFractions`, `mergeRoleRows`, `groupByKind`, `shares`, `bucketLabel`, `csvFileName`, `monthOptions`), `lib/cost.ts` (`costView`, `formatTokens`, `formatDuration`), `openUsage`, the stale-while-loading behaviour (`data-stale`, `aria-busy`), the per-project range memory. Test ids `usage-trends`, `trends-controls`, `trends-month`, `trends-see-all`, `trends-totals`, `trends-chart`, `trends-table`, `trends-roles`, `trends-kinds`, `trends-error`, `trends-loading`, `trends-empty`, `trends-copy-csv`, `trends-save-csv`, `trends-csv-status`, and `data-kind` on the By kind rows stay.

## 2. Layout

Top bar: back and forward, `h1` "Harbor Notes API", chip "Code project", tabs with History active, chip "Needs you · 2". Then `.og-page`, `.og-ctx`, `.og-g`.

| Row | Cards | Spans |
| --- | --- | --- |
| Context row | sentence, Runs / Trends seg, range seg, spacer, "All projects" link, Export | |
| Stats | Runs, Tokens, Estimated cost, Run time | c3 x 4 |
| Chart | "Per day" (`.og-chart`, `--h: 200px`) | c12 |
| Tables | By role, By kind (`.og-table` in `.og-scroll`, `min-width: 420px`) | c6 + c6 |

Breakpoints: 1100 px c3 to c6 and c6 to c12; 760 px one column. Tables scroll sideways inside their card, never the page.

## 3. Elements

### Context row

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Sentence | `.og-sum`, `b` | "**14 runs** in the last 30 days · every kind of run" | Runs = `stats.runs.length`; period words from the range ("the last 7 days", "the last 90 days", "{Month} {year}"). Replaces `trends-scope` ("Every run in this range: work, setup, Ask and saved chats."); the board's "every kind of run" carries the same meaning, keep the test id `trends-scope`. |
| View seg | `.og-seg` | Runs, Trends (Trends selected) | Moves between History's two views (`RunHistory` `view` state, `:48`). Selected is background, outline and colour, never bold (SPEC section 13.2 Usage). |
| Range seg | `.og-seg` | 7 days, 30 days, 90 days, Month (30 days selected) | `pickRange` (`UsageTrends.tsx:85-98`); saved per project. |
| Month select (not on the board) | `.og-select` 28 px | Month options, current month first as "... so far" | Shown only when Month is selected; `trends-month` (`e2e/usage.mjs:86-87`, `e2e/engagement2.mjs:402-403`). Not designed: keep it, directly after the range seg. |
| Group by (not on the board) | `.og-seg` | Day, Week | Today's `bucket` state (`:70`, `:194-200`). Not designed: keep it in the context row after the range, because the chart card allows one segmented control and holds Tokens / Cost. |
| All projects | `.og-link` | "All projects" on the board; **"See all projects"** in the code (`UsageTrends.tsx:221`) | `openUsage({ projectIds: [projectId], ...usagePeriodFor(range) })`. Test id `trends-see-all`. The code's label wins (no rename in SPEC): flag. The arrow icon goes. |
| Export | `.og-btn` | "Export" | One button replaces "Copy as CSV" and "Save CSV..." (SPEC section 8 and 9). Nothing is lost: it opens a menu with the two actions. See section 4. Disabled with no runs or while a CSV call runs (`csvBusy`). Test ids: the button `trends-export` (new); menu items keep `trends-copy-csv` and `trends-save-csv`. |
| CSV status | `.og-hint` or a notice | "Copied N runs as CSV." / "Your browser is saving the CSV." / "Could not copy: ..." / "Could not save: ..." | Not on the board: keep `trends-csv-status` (`role=status`, or `role=alert` when failed) next to Export, wording unchanged (`copiedText`, `UsageTrends.tsx:138`). |

### Stat tiles (c3 x 4)

| Label | Value | Second line | Picture | Source |
| --- | --- | --- | --- | --- |
| Runs | `14` | "4 vs the 30 days before" (up arrow) | `.og-spark` | `stats.runs.length`; sparkline of `UsageTrendPoint.runs` |
| Tokens | `56k` | "12k vs before" (up arrow) | `.og-spark` | `totalTokens(totals.tokens)`, `formatTokens`; the tooltip text of today's `tokenTitle` (input, output, cache read, cache write, `:496`) goes to the tile's `title`... SPEC forbids `title` on marks only, not on text; keep it |
| Estimated cost | `$61.30` | "1 run not priced" | `.og-spark` | `costView({ ...totals, sourceMixed: true })`; with unknown prices show "$61.30+" or "Not priced", never $0 (SPEC section 4) |
| Run time | `1h 56m` | "1h waiting on you" | none | `formatDuration(totals.wallMs)`; the old "Waiting on you" tile (`totals.waitingMs`) becomes the second line |

The deltas and sparklines are new (section 5): today's totals show only the values.

### Per day (c12)

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Header | `.og-card-h` | "Per day" (or "Per week"), spacer, `.og-seg` Tokens / Cost, ghost small "Table" | Title from the bucket (`Per {unit}`). Tokens / Cost = `onMetric` (`:321-333`). "Table" swaps the plot for the table (replaces the "Show as table" disclosure, `trends-table`), and reads "Chart" while on. |
| Plot | `.og-chart` (`--h: 200px`), `.og-yaxis` (8k, 6k, 4k, 2k, 0), `.og-plot > .og-slot > .og-bar`, `.og-xaxis` (11 Nov, 18 Nov, 25 Nov, 2 Dec, Today) | One bar per bucket, 30 slots; `barFractions`; ticks from `niceTicks` and `formatTick` (`lib/usageCharts.ts`, SPEC section 8); the last tick "Today" bold | `role=img`, `aria-label` "Tokens per day for 30 days. Busiest day 9 December, 7.8 thousand." (today's `summary`, `:288-289`). Bars: 4 px top radius, max 24 px; the current bucket `is-now`; a bucket with unknown or partial cost `is-part` (135° stripe) on the Cost metric (today `unknown` and `partial`, an 8% stub for fully unknown). |
| Tooltip | `.og-tip` | Date line (600), one legend line, mono values: "Tue 9 Dec · Tokens 7.8k · 8 runs"; on Cost "$4.10 · 8 runs" or the unknown wording | Replaces `title` on `.trends-col` (`:341-346`). On hover and on keyboard focus. Bars become one roving Tab stop (arrows, Home, End) like the commits chart. New. |
| Legend | `.og-legend` | "Tokens" swatch and "Some runs not priced" with the stripe swatch | The board draws a legend for one series; SPEC section 5 says a single series has none. The board wins for the hatch key; the "Tokens" swatch is optional. Replaces `trends-hatch-note` ("Hatched: some runs have no known price, so that day's cost is a minimum or unknown."), whose test id no script uses; keep the meaning in the legend's `title` or `aria-description`. Shown on the Cost metric only when some bucket has unknown prices (today `:359-363`); the board shows it with Tokens selected: confirm (section 11). |
| Table view | `ChartTable`, `.og-table` | Columns Date, Tokens, Cost (and Runs) per bucket | Today's `trends-table` (`:365-398`). Numbers right-aligned mono. |

### By role (c6) and By kind (c6)

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Header | `.og-card-h` | "By role", "By kind" | Today `h3` "By role", "By kind". |
| Table | `.og-table`, `th scope=col` Role / Kind, Tokens, Cost, Runs, Share (`is-num` right-aligned) | Rows: role name (600, `th scope=row`), `35k`, `$38.60`, `14`, `.og-meter` | By role: `mergeRoleRows(stats.roles)` sorted by tokens, share of tokens (`shares`, `:282-283`). By kind: `groupByKind` in `KIND_ORDER` (Work, Ask, Chat, Setup, Tools helper, Skills helper; `lib/trends.ts:288`). Cost uses `<Cost>` with `sourceMixed`: a lower bound shows "$22.70+", unknown "Not priced". Test ids `trends-roles`, `trends-kinds`, rows `tr[data-kind=Ask]` (`e2e/engagement2.mjs:405`). The meter has no text on the board; today's percent text (`formatShare`, `.share-text`, `:440`) is kept as the meter's `aria-label` or `title`, since a bar alone does not say the figure. |

### States (not on the board)

| State | Today | Keep |
| --- | --- | --- |
| Loading first time | "Loading usage..." (`role=status`, `trends-loading`) | Yes: one muted line in the grid. Never a skeleton (SPEC 6d): after the first load hold the previous render at reduced opacity (`data-stale`). |
| Error | Banner danger "Could not load usage" + Retry (`trends-error`) | Yes. |
| No runs | "No runs in this range" / "Try another range." (`trends-empty`, EmptyState) | Yes, as one `.og-empty` line inside a card. Export is disabled. |

## 4. Interactions

| Interaction | Result | Calls | Status |
| --- | --- | --- | --- |
| Runs / Trends seg | Switches History view | `setView` local state in `RunHistory.tsx:48` | **Exists** |
| Range seg, Month select | Reloads stats; saved for the project | `loadRange`/`saveRange`, `runs.usageStats` | **Exists** |
| Group by seg | Reloads with `bucket` | `runs.usageStats({ bucket })` | **Exists** |
| Tokens / Cost seg | Redraws the chart | `onMetric` | **Exists** |
| Table / Chart button | Swap plot and table | local state | **Changed** (was a disclosure) |
| Hover or focus a bar | Tooltip | `ChartTooltip` | **New** |
| Export, "Copy as CSV" | Copies the CSV (BOM removed) and says "Copied N runs as CSV." | `runs.usageCsv(queryFor(...))`, `navigator.clipboard.writeText` (`:105-120`) | **Changed** (menu item) |
| Export, "Save CSV..." | Downloads `csvFileName(projectName, range)` | `Blob`, `a[download]` (`:122-139`) | **Changed** (menu item). No new download permission: it is the existing in-app save. |
| All projects | Opens Usage for this project and range | `openUsage` | **Exists** |
| Retry | Reloads | `retry` | **Exists** |

The Export menu follows the app's menu pattern (`motion-pop` from the trigger, one `role=menu`, Escape closes and returns focus to the button). Item labels: "Copy as CSV", "Save CSV..." (code wording, kept).

## 5. New functionality

| Item | Needs |
| --- | --- |
| Change lines "4 vs the 30 days before" and sparklines | Renderer only: one extra `runs.usageStats` call for the period before (`UsageStatsQuery.since` and `until`, or `range.month` of the previous month; `shared/types.ts:2784-2801`), same `kinds`, a bucketed call for the sparkline points (the main call's `trend` already holds `UsageTrendPoint`s). Rows are capped by `limit` (default 500, max 2000): if either call hits the cap the delta is not drawn (it would compare a truncated total). Delta words: "vs the 7 days before", "vs the 30 days before", "vs the 90 days before", "vs last month". No change when the previous period has no runs: draw no delta. |
| Merging "Waiting on you" into the Run time line | Renderer only. |
| Chart tooltip and keyboard focus on bars | Renderer only (`ChartTooltip`, SPEC section 5 shared parts). |
| One Export button with a menu | Renderer only; same IPC `runs:usageCsv`. |

No shared type, IPC or main change. Rules that apply: unknown cost is never shown as zero (Estimated cost, By role, By kind, the chart's hatch); the Usage entry point is unchanged (`openUsage`); this page spends nothing and starts nothing.

## 6. Copy

| String | Note |
| --- | --- |
| Harbor Notes API, Code project | data |
| 14 runs in the last 30 days · every kind of run | |
| Runs, Trends | |
| 7 days, 30 days, 90 days, Month | |
| All projects | code: "See all projects" (flag) |
| Export | new; items "Copy as CSV", "Save CSV..." |
| Runs, 4 vs the 30 days before | |
| Tokens, 12k vs before | |
| Estimated cost, 1 run not priced | |
| Run time, 1h waiting on you | today two tiles, "Run time" and "Waiting on you" |
| Per day | "Per week" when grouped by week |
| Tokens, Cost, Table | |
| Tokens, Some runs not priced | legend |
| By role, Role, Tokens, Cost, Runs, Share | |
| By kind, Kind, Work, Setup | rows also Ask, Chat, Tools helper, Skills helper |
| Loading usage..., Could not load usage, Retry, No runs in this range, Try another range. | existing |
| Copied N runs as CSV. Your browser is saving the CSV. Could not copy: {reason} Could not save: {reason} | existing |

## 7. Motion

From `../SPEC.md` 14.4 "History · Trends" and 6d:

| What moves | How | Recipe |
| --- | --- | --- |
| Page | cards rise in reading order; bars grow from the baseline and lines wipe in once | `motion-arrive-band`, `motion-draw-*` |
| Period or view switch | the selected segment fades across; every chart redraws | `selection 100 ms`, `motion-draw-*` |
| Hover a bar | the column highlights at once; the read-out fades in | instant, `motion-fade` |

`SPEC.md` 6d and the Usage entry in section 13.2 give 160 ms for the segmented-control colour change and 480 ms bars with a 10 ms stagger on a filter change; section 14.4 says 100 ms for Trends. Use 160 ms everywhere (one segmented control, one curve) and treat the 100 ms as a SPEC inconsistency to confirm. The segmented control never changes size when the selection changes (no bold). With reduced motion or Pause motion every value jumps to its end state; while data is fetched the previous render stays at reduced opacity.

## 8. Accessibility

- The board carries: `role=img` and a full-sentence `aria-label` on the chart, `th scope=col` and `th scope=row` in the tables, `aria-hidden` on sparklines, `.og-scroll` wrapping tables.
- Add: bars as one roving Tab stop with the tooltip text announced; the Table / Chart button is a toggle (`aria-pressed`); Export is a menu button (`aria-haspopup=menu`, `aria-expanded`); the CSV status keeps `role=status` or `role=alert`; the loading wrapper keeps `aria-busy`.
- Meter cells say their value in words (`aria-label` "63% of tokens").
- Reading order: context row, stats, chart, By role, By kind.
- Role names and run titles are plain text.

## 9. Tests

| Script | What it drives | Update |
| --- | --- | --- |
| `e2e/usage.mjs:77-89` | `usage-trends`, `trends-totals`, `trends-kinds`, `trends-copy-csv`, the Month seg (`.trends-controls .seg label`), `trends-month`, `trends-loading` | Selectors for the Month seg and `.trends-controls`; `trends-copy-csv` now sits inside the Export menu, so open the menu first. |
| `e2e/engagement2.mjs:398-409`, `:442-444` | History > Trends: `trends-controls`, Month, `trends-month`, `trends-scope` regex `/Every run in this range/`, `trends-kinds tr[data-kind=Ask]`, `trends-copy-csv`, `trends-csv-status` ("Copied N runs as CSV.") | Update the scope regex to the new sentence; open Export first; the `.seg label` selectors. |
| `e2e/usage-app.mjs:260-263` | `trends-see-all` opens Usage with the Project chip | none beyond the label if it changes |
| `e2e/runs.mjs` | History (`history-*`) and the view seg | check the Runs / Trends seg selector |
| Unit tests | `lib/trends.test.ts`, `lib/trendsMonths.test.ts`, `lib/usageCharts` tests | add the previous-period range builder, the delta text and the truncated-total rule |

## 10. Done when

- [ ] At 1440 px and 760 px, dark and light, the page matches `../screens/Trends.*.jpg`.
- [ ] Every element in section 3 is present, including Month select, Group by and the CSV status.
- [ ] Switching range, Month, Group by or Tokens / Cost redraws the chart without any control changing size.
- [ ] Hover and keyboard focus on a bar show the tooltip; no `title` on marks.
- [ ] Both CSV actions still work from Export with their messages; the empty, loading and error states work.
- [ ] Unknown cost is never $0; the hatch key shows when needed.
- [ ] No old `.trends-*` or `.history-table` class remains; tests in section 9 updated and passing; `npm run typecheck` clean.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- The Month select, the Group by seg, the CSV status line, the loading, error and empty states, the per-project saved range, the "Waiting on you" figure's own tile (merged into a line).
- Where the History header's "Running now / All runs" scope seg sits (it belongs to Runs view, another board).
- The Cost-metric empty state when no run has a known price.
- Whether the legend shows on the Tokens metric (the board shows it with Tokens selected).

Conflicts: "All projects" (board) vs "See all projects" (code, wins); the scope sentence changes and `e2e/engagement2.mjs:404` checks it; SPEC 100 ms vs 160 ms.

Not verified: that a second `usageStats` call for the prior period is cheap on a large history; that `UsageStats.trend` covers the full range with empty buckets (the code fills gaps with `fillBuckets`); that `totals` equal the sum of rows when `limit` truncates. Line numbers cite commit `7d48c13e`.
