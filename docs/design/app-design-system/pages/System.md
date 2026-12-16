# System: frame, figures, charts (`System`)

> One sheet that shows the parts every page is built from: the page frame, three figure sizes, status words, buttons, stat tiles and the chart forms with their shared legend, tooltip and meter.

| | |
| --- | --- |
| Screens | `../screens/System.dark.jpg`, `../screens/System.light.jpg` |
| Reference markup | `../reference/System.html` |
| Generator | `../source/p-dash.mjs` (system sheet), `../source/site.mjs` (every helper: `stat`, `cols`, `rank`, `meter`, `steps`, `spark`, `heat`, `marks`, `legend`, `card`, `row`), `../orgai.css` |
| Replaces | the renderer's page frame, card, figure and chart code, listed in section 1. This board is a specimen, not a page: it has no route and builds no view |
| Build stream | F2 Primitives and F3 Chart kit, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![System, dark](../screens/System.dark.jpg)

## 1. What it replaces

This sheet is the specification of the shared parts. It replaces the existing page frame, cards, figure styles and chart code; the old classes and components are removed as each page lands, not kept beside the new ones (`../SPEC.md` sections 8 and 11). Build the parts first, with unit tests and no page changes (build order step 1).

What exists today and what happens to it. `src/renderer/src/components/charts/` does not exist; the parts that exist are in `components/ui/` and `components/usage/`.

| Part | Today | Becomes |
| --- | --- | --- |
| Page frame | `.app`, `.main`, `.topbar`, per-view headers, `.dashboard`, `.dash-page` (`styles/shell.css:680`, `styles/dashboard*.css`) | `.og` frame, `.og-top`, `.og-ctx`, `.og-page`, `.og-g` (see `Shell.md`). New `PageContext` (the context row). |
| Card | `.card`, `.glass`, `.hero-card`, `.settings-card`, `.home-tile`, `.dash-stat`, `.usage-panel`, `.usage-kpi`, `.usage-stat`, `.connector-tile`, `.project-tile` | One `Card` (`.og-card`, `is-needs`, `is-hero`), `Tile` (`.og-tile`), `Row` (`.og-row`). New components in `components/ui/`. |
| Figures | `home-figure`, `.dash-stat-value`, `.usage-kpi dd`, Space Grotesk and mono numbers | `.og-figure`, `.og-stat-value`, `.og-strong`, `.og-mono` in Inter. New `StatTile`. |
| Money and numbers | `formatUsdCompact` (`shared/view/cost.ts:64`), `costView` (`:111`), `<Cost>` (`components/ui/Cost.tsx`), `CostText` (`components/usage/RankedBars.tsx:34`), `pageCost` (`shared/view/usageInsights.ts:44`), `usdText` (`lib/schedulesBoard.ts:201`), MonthSpend strings (`lib/projectHome.ts:161`), `formatTokens` and `formatDuration` (`shared/view/cost.ts:4`, `:192`) | One formatter module, `@shared/view/cost` (`lib/cost.ts` re-exports it): fold the others into it. |
| Sparkline | `components/usage/Sparkline.tsx` (28 and 44 px), `lib/projectSparkline.ts`, ProjectTile bar spark | `Sparkline` restyled (`.og-spark`, 32 px). |
| Columns | `SpendPanel`, `UsageTrends` CSS bars, `CommitsSection`, `RunBars` bars | `Columns` (`.og-chart`). |
| Ranked bars | `components/usage/RankedBars.tsx` (with the ribbon), `TierDonut.tsx`, `.share` bars | `RankedBars` (`.og-rank`); `TierDonut` deleted. |
| Meter | BurnDial, `PlanGauge` (`lib/gauge.ts`), `.usage-bar`, `.usage-mini`, `.dash-plan-bar`, `.share-fill`, `UsageMeter` bars | `Meter` (`.og-meter`, `is-sm`, `is-steps`); BurnDial, PlanGauge and `lib/gauge.ts` deleted once unused. |
| Activity grid | `components/dashboard/ActivityMap.tsx` | `ActivityGrid` (`.og-heat`). |
| Outcome strip | `.dash-marks`, `.home-marks`, `.hb-marks`, RunBars glyphs | `OutcomeStrip` (`.og-marks`). |
| Legend, tooltip, table | `.uc-tip`, `.uc-readout`, bar `title` attributes, `components/usage/ChartTable.tsx` | `ChartLegend` (`.og-legend`), `ChartTooltip` (`.og-tip`), `ChartTable` (exists, restyled). |
| Buttons, chips, badges | raw `className="btn ..."` in 26 files, 26 `*-chip` classes, 15 pill and badge one-offs, `.link-btn`, `home-link`, `home-mini-btn`, `text-btn` | `Button`, `Chip`, `Badge`, `Status` (`components/ui/`); `Status` is new. |
| Tokens | `styles/tokens.css` (`--chart-s1` is `#d4ccff` at `:173`), `styles/tokens.test.ts` | Chart series change; `--tile` and `--chart-gap` are new (neither exists today: grep of `tokens.css`). |

`npm run typecheck` and the unit suite must stay clean; `docs/agent-notes/renderer.md` is updated in the change that lands the parts.

## 2. Layout

The sheet is a `.og-page` at 1320 px wide on a 12-column `.og-g`. It is documentation, so the renderer does not build it. Rows, from `../reference/System.html`:

| Row | Cards | Spans |
| --- | --- | --- |
| 1 | "1 · Page frame": four tiles (`.og-auto`, `--min: 240px`) | c12 |
| 2 | "2 · Figures", "3 · Status" | c6 + c6 |
| 3 | Stat tile, Stat with meter, Near the limit, Outcome strip | c3 x 4 |
| 4 | Columns over time (`--h: 132px`), Stacked columns (`--h: 108px`) | c6 + c6 |
| 5 | Ranked bars, Activity grid, Tooltip and steps | c4 x 3 |

Page-frame numbers the parts must meet (`../SPEC.md` section 2): sidebar 232 px (56 px rail at 1180 px or less), top bar 48 px, context row min 44 px, page padding 12 / 24 / 32, max width 1320 px (`is-narrow` 860, `is-full` canvas pages), grid 12 columns with a 16 px gutter, allowed rows 12, 8 + 4, 6 + 6, 4 + 4 + 4, 3 + 3 + 3 + 3 (and 3 + 9 for Settings). Breakpoints: 1100 px c3 become 6, c4 to c9 become 12; 760 px one column, the sidebar a strip, controls 44 px. Controls are 28 px (`--control-sm`) or 32 px (`--control-md`). Radius: card 16, tile 12, control 8, chip full. The window is the frame (`100vh`); `.og-main` is the one page scroller.

## 3. Elements

### 1 · Page frame (four tiles)

Four `.og-tile`s, each an `.og-strong` title and an `.og-hint`:

| Tile | Text on the sheet |
| --- | --- |
| Top bar | "Where you are: page title, or project name with its tabs. Nothing else." |
| Context row | "One sentence of status on the left, filters next, at most one primary button on the right." |
| 12-column grid | "16 px gutter. Rows are 12, 8 + 4, 6 + 6, 4 + 4 + 4 or four 3s. Nothing floats outside it." |
| Dashboard order | "Ask box, Needs you and Running, four stats, charts, then lists. Same on every dashboard." |

Build: `PageContext` for the context row (`.og-ctx`, `.og-sum`, `.og-spacer`, filters, actions), `Card` and `Tile`; the order rule is `../SPEC.md` section 6 (zones: context row, ask box, Needs you and Working now, four stat tiles, charts, lists and tables).

### 2 · Figures

| Size | Class | Spec | Example on the sheet | Notes |
| --- | --- | --- | --- | --- |
| Hero | `.og-figure` | Inter 600, 40/48, -0.02em | `$182.40` | One per page at most; only the Usage cost card uses it (`is-hero`). |
| Stat | `.og-stat-value` | Inter 600, 24/32, -0.01em | `14.2M` | Stat tiles. |
| Inline | `.og-strong`, `.og-mono` | Inter 600 13/20; JetBrains Mono 12/18 tabular | `$0.84`, `$0.84 · 12.4k · 6m` | Rows and tables. |
| Change line | `.og-delta`, `is-up`, `is-down` | 12/18 tertiary; arrow glyph (9 px) gives direction, text stays neutral | "▲ $6.10 vs the week before", "▼ 40m vs the week before" | A rising cost is not coloured as bad. |

Rules (`../SPEC.md` section 4): label above the value is 12/16 secondary in sentence case (`.og-stat-label`: "Spend this month", never "spend this month"); proportional numerals on hero and stat, `tabular-nums` only in columns; one formatter module for cost, tokens and duration; unknown cost is "Not priced" or a lower bound ("$0.84+"), never $0. The sheet caption reads "Inter 600 · never mono, serif or display".

### 3 · Status

| Element | Class | Words and look |
| --- | --- | --- |
| Status | `.og-status` + `is-working`, `is-needs`, `is-idle`, `is-done`, `is-failed` | Running (blue dot with a 3 px halo), Needs you (amber square), Idle (grey dot), Paused (grey dot), Finished (green dot), Stopped (grey dot), Failed (red ring). Shape, colour and a fixed word. 8 px mark, 12/16 text. State colours are for status only. |
| Buttons | `.og-btn`, `is-primary`, `is-ghost`, `is-sm`, `is-danger` | Primary (accent fill), Secondary (default), Ghost, Small (28 px). 32 px default height. |
| Segmented control | `.og-seg > button.is-active` | Day / Week. Selected is background, outline and text colour, never bold. |
| Chip | `.og-chip` (`button.og-chip` when clickable), `is-accent` | 24 px, full radius. |
| Counts | `.og-count`, `is-needs` | 12 (neutral), 3 (amber). 20 px min. |
| Avatars | `.og-avatar` (agent mark, tinted), `.og-avatar.is-project` (solid), `--hue: var(--project-N)` | Agent marks OR, IM; project mark HN. Project hues (`--project-1` to `-8`) are for the project mark only, never for bars. |

Today's equivalents: `statusOfRun` and `projectStatus` (`lib/projectStatus.ts:30`), `Badge` (`components/ui/Badge.tsx`, 8 tones), `Chip`, `SegmentedControl`, `RunMark`, `ProjectBadge`. The fixed status words come from one `Status` component fed by those functions; "Paused" and "Stopped" exist in the run model, "Idle" is the project word.

### Stat tiles (c3)

| Specimen | Parts | Spec |
| --- | --- | --- |
| Stat tile | `.og-stat-label`, `.og-stat-value`, `.og-delta`, `.og-spark` | "label · value · change · sparkline". Sparkline only inside a stat tile or a table row. |
| Stat with meter | + `.og-meter` | "meter 8 px · accent": `$61.30`, "41% of the $150 limit". |
| Near the limit | `.og-meter.is-warn` | "warning from 80%": `$128`, "85% of the $150 limit". `is-over` (danger) at the limit. |
| Outcome strip | `.og-marks` | "8 px marks · shape and colour": `Passing`, "Last 10 runs": finished green circle, failed red diamond, stopped hollow ring, running blue circle. |

Build one `StatTile` (label, value, optional delta with direction, optional picture slot: `Sparkline`, `Meter` or `OutcomeStrip`) in `.og-card > .og-card-b` with `padding-top: 14px; gap: 2px`.

### Chart forms

| Specimen | Class | Spec on the sheet and in SPEC section 5 |
| --- | --- | --- |
| Sparkline | `.og-spark` (SVG `viewBox="0 0 100 28"`, `.a` area, `.l` line, end dot `i`) | 32 px high, 2 px line, 10% area wash, 8 px end dot with a 2 px `--chart-gap` ring, `--accent-text`; a 5 px glow. |
| Columns over time | `.og-chart` (`--h`), `.og-yaxis`, `.og-plot > .og-slot > .og-bar`, `.og-xaxis` | Caption "one series: accent · today lighter". Bars at most 24 px (72% of a narrow slot), 4 px rounded top, square base, 2 px gaps, grow from one baseline; solid hairline grid at 25% steps (`--chart-grid`), baseline `--border-default`; Y ticks left, mono 11, right-aligned and centred on their lines; X ticks mono 11, last one ("Today") primary 600; plot heights 108, 180, 200 or 220 px (the sheet uses 132). `is-now` is `--accent-text`; `is-part` is a 135° stripe (partly priced). Ticks come from `niceTicks` and `formatTick` (`lib/usageCharts.ts:58`, `:81`). |
| Stacked columns | `.og-bar.is-stack > i` with `--f` (share) and `--c` | "series 1 to 5 in fixed order": `--chart-s1` to `--chart-s5`, then `--chart-other`; 2 px gap between segments; "colour follows the project, never its rank · legend under the title". A series colour follows the entity and survives filtering; a sixth series folds into Other. |
| Ranked bars | `.og-rank > div` (`b` name, `.og-mono` value, `.og-meter`) | "replaces donut, ribbon, share bar": name (600) and value on one line, an 8 px meter under them, largest first; one hue, or the series colour with a swatch (`.og-sw`) when it doubles as the legend of a stacked chart. |
| Meter | `.og-meter` (`is-sm` 4 px sidebar only, `is-warn`, `is-over`, `is-steps`) | 8 px, fully rounded, track at 18% of the fill; `--accent`, `--warning` from 80%, `--danger` at the limit; `is-steps` for plan progress, one segment per step, done `--success`, current `--working` (sheet: "Step 2 of 4", "plan progress uses the same 8 px meter, in steps"). |
| Activity grid | `.og-heat` (`span` row labels `00`..`20`, `i` cells with `--v`, `is-now` column) | "one accent ramp": 14 columns by 6 rows, 14 px cells, 3 px gaps, radius 3; ramp `--accent-text` mixed into `--tile`; today's column outlined. |
| Outcome strip | `.og-marks` (`i`, `is-failed`, `is-stopped`, `is-working`) | 8 px marks, 3 px gap. |
| Legend | `.og-legend > span` with `--c` | 8 px square swatch (radius 2), name, optional mono value; one row directly under the card title; present for two or more series, none for one. |
| Tooltip | `.og-tip` | "one tooltip for every chart": `--glass-strong`, radius 8, 1 px `--border-default`; date line (600), one legend line per series, mono values ("Tue 9 Dec", "Harbor Notes API", "$4.10 · 8 runs"); on hover and keyboard focus; no `title` on marks. |
| Table view | `ChartTable` (exists), "Table" ghost button | Swaps the plot for the table. At most one segmented control in a chart card's title row; period and scope live in the context row. |

Two more forms (run lanes `.og-lanes`, distribution strip `.og-strip`) are on the Usage and Live boards, not on this sheet.

Glass marks (`../SPEC.md` section 5 and 13.1 "second pass"): every filled mark is drawn from its colour `m` with a vertical gradient (top `m` mixed 88% with white, middle 78% opacity, base 58%), a 1 px inset rim of `m` mixed 72% with white, a 1 px top sheen at 50% white, a soft glow on the current-period bar (18 px blur, pulled in 4 px), a shallow glass well behind the plot, meter tracks at 6% white with a `--glass-line` rim and `backdrop-filter: blur(3px)`; sparkline lines carry a 5 px glow. Gridlines, axes, gaps and colour assignments are unchanged. The two passes in the SPEC (alpha 58% to 18% in section 13.1) disagree on the base opacity: build to `orgai.css` sections 18 and 20 and confirm with the owner.

Colour rules: text never takes a series colour; series follow the entity (project, model), not rank; project hues for the project mark only; state colours for status only; the brand gradient only for the logo mark.

## 4. Interactions

The parts have no behaviour of their own beyond these:

| Part | Interaction | Status |
| --- | --- | --- |
| Every chart | Hover or keyboard focus on a mark shows `ChartTooltip`; marks are one roving Tab stop (arrows, Home, End); no `title` attributes | **New** (today `title` on `.trends-col`, `UsageTrends.tsx:341`; `.uc-tip` and `.uc-readout` in Usage; `CommitsSection` already has a roving group) |
| Chart card | "Table" ghost button toggles `ChartTable` | **Exists** (`components/usage/ChartTable.tsx`, restyled) |
| Segmented control | Click or arrows change the selection; size never changes | **Exists** (`ui/SegmentedControl.tsx`) |
| Meter, sparkline, outcome strip, activity grid | none (decorative; the figure and the text alternative carry the meaning) | **Exists** |
| Stat tile | May be a button when its page makes it one (Home's tiles open Usage) | **Exists** |
| Button, chip, count | Press scales to 98%, tiles lift 2 px | `press`, `motion-lift` |

## 5. New functionality

Renderer only. No shared types, IPC or main work.

- New components in `components/ui/`: `Card`, `Tile`, `Row`, `PageContext`, `Status`, `StatTile`. New in a new `components/charts/` folder: `Columns`, `RankedBars` (replaces `components/usage/RankedBars.tsx`), `Meter`, `ActivityGrid`, `OutcomeStrip`, `ChartLegend`, `ChartTooltip`, `Sparkline` (restyle of `components/usage/Sparkline.tsx`), `ChartTable` (move).
- Tokens: `--chart-s1` to `--chart-s5` get the new theme family (`#9388ff`, `#0267c7`, `#05acd1`, `#c04688`, `#1bb2ab` dark; `#6353c5`, `#56a0fc`, `#0388a5`, `#971c65`, `#04a19b` light), `--chart-other` unchanged, new `--tile` and `--chart-gap`; `styles/tokens.test.ts` and the measured-contrast comments change with them (SPEC section 10). The `--font-serif`, `--eng*`, `--aura-*` (outside the one hero), `--gradient-ui` and `--brand-ui-*` tokens go once SPEC section 9 item 1 is accepted and their last use is removed.
- One formatter module for cost, tokens and duration (`@shared/view/cost`), folding the six formatters in section 1. Rule that applies: unknown cost is never shown as zero.
- Project rules (`CLAUDE.md`): untrusted text (project names, commit subjects, model ids, role names) is plain text in every part; a chart reads normalized data only; no part spends or sends anything.

## 6. Copy

Strings on the sheet are specimen captions, not product copy. The product strings the parts fix:

| String | Where |
| --- | --- |
| Running, Needs you, Idle, Paused, Finished, Stopped, Failed | `Status` words |
| Primary, Secondary, Ghost, Small, Day, Week, Chip | sample labels only |
| "▲ $6.10 vs the week before", "▼ 40m vs the week before" | change line pattern: arrow, amount, "vs the {period} before" |
| "41% of the $150 limit", "85% of the $150 limit" | meter second line |
| Step 2 of 4 | `.og-meter.is-steps` `aria-label` |
| Last 10 runs | `.og-marks` `aria-label` and label |
| Today | last X tick, bold |
| Not priced, $0.84+ | unknown and lower-bound cost |
| Table | chart card ghost button (reads "Chart" while the table shows) |

Captions such as "hero 40/48 · one per page", "bars ≤ 24 px · 4 px top radius", "replaces donut, ribbon, share bar" and "one tooltip for every chart" are notes to builders and do not ship.

## 7. Motion

From `../SPEC.md` 14.1 and 14.2 (the System sheet has no row in 14.4; the `Motion` and `MotionMap` boards cover motion):

| What | How | Recipe |
| --- | --- | --- |
| Charts on a dashboard's arrival and after a filter change | bars grow from the baseline, sparklines wipe, meters grow, figures count up, 480 ms, once | `motion-draw-grow`, `-wipe`, count-up (`useCountUp`, `useDrawKey`) |
| Page cards | rise in reading order, at most six steps | `motion-arrive-band` |
| Menus, selectors, tooltips | scale from 96% at the trigger | `motion-pop`; the tooltip read-out fades (`motion-fade`) |
| Working and waiting marks | pulse and breathe at one rate | `motion-pulse`, `motion-breathe` |
| Hover and press | colour 50 ms; press 98%; tile lift 2 px | `press`, `motion-lift` |
| Focus ring, selection, drag, resize | instant | none |

`transform` and `opacity` only. Reduced motion (the OS setting and Appearance › Motion) sets every distance to 0 and every duration to 0.01 ms; loops do not run; values show end states.

## 8. Accessibility

- Charts: `role="img"` with a full-sentence `aria-label` naming the busiest value (as the sheet's activity grid: "Runs by time of day over 14 days. Busiest between noon and 8 pm."); the table view is the equal alternative; marks are keyboard reachable with the tooltip text announced.
- Meters: `role="img"` with "Step 2 of 4" for steps; a plain meter carries its value in the figure beside it or an `aria-label` ("41% of the $150 limit"); sparklines and mini bars are `aria-hidden`.
- Status never relies on colour: shape plus a fixed word.
- Contrast: the series colours pass 3:1 on the app surfaces (`#161a26` dark, `#fafbfd` light) and are separated for colour-blind readers (SPEC section 10); text never takes a series colour.
- Focus: one focus highlight for chat boxes (`:focus-within` on the box), the standard ring elsewhere; a 44 px target at 760 px.
- Direction in change lines is an arrow plus text, not colour.

## 9. Tests

| Where | What | Update |
| --- | --- | --- |
| `src/renderer/src/styles/tokens.test.ts` | token values and contrast | New chart series, `--tile`, `--chart-gap`. |
| `lib/usageCharts.test.ts` | `niceTicks`, `formatTick` | Unchanged API; add the 25% grid steps and tick centring cases. |
| `components/usage/rankFlip.test.ts` | ranked bar reorder | Moves with `RankedBars`. |
| New unit tests | one per part: `Meter` thresholds (accent below 80%, warning from 80%, danger at the limit, steps), `StatTile` (delta direction, unknown cost never $0), `Columns` (bar width cap 24 px, slot rule, `is-part`, last tick bold), `ChartLegend` (none for one series), `ChartTooltip`, `Status` words, the merged cost formatter (`shared/view/cost.test.ts` exists) | New |
| e2e | No script drives the sheet. Pages that use the parts keep their scripts (see each page spec). Add one token-free script `e2e/system-parts.mjs` (proposed) that mounts every part from fixed props if the repo has a gallery route; otherwise cover the parts through `e2e/usage.mjs`, `e2e/dashboard.mjs` and `e2e/motion.mjs`. | New, proposed |

## 10. Done when

- [ ] Every part in section 3 exists once, in `components/ui/` or `components/charts/`, with unit tests.
- [ ] Rendered at 1320 px dark and light against `../screens/System.*.jpg`: sizes, colours, grid, glass marks.
- [ ] Figures are Inter 600 everywhere the SPEC says; no headline number uses the display, mono or serif face.
- [ ] One legend, one tooltip, one axis style; no `title` on a mark.
- [ ] One cost formatter; unknown cost is never $0 in any part.
- [ ] New chart tokens in place and `tokens.test.ts` passes; the retired chart code (TierDonut, BurnDial, PlanGauge, `lib/gauge.ts`, the ribbon, `lib/projectSparkline.ts`, `.uc-tip`, `.uc-readout`) is deleted in the change that removes its last use.
- [ ] `npm run typecheck` clean.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- Loading and error looks of each chart; chart keyboard model beyond "one Tab stop, arrows" (copy `CommitsSection`'s).
- Print and export of charts; the Usage-only parts (`.og-lanes`, `.og-strip`, `is-hero` aura) are specified on the Usage boards.
- Warning and danger meter colours in light theme beyond the tokens in `orgai.css`.

Open: the 58% vs 18% glass-base disagreement in SPEC (section 5 vs 13.1); whether the `Status` component takes a run, a project or a plain word (proposal: a plain word and tone, fed by `statusOfRun` and `projectStatus`); the folder for the chart parts (SPEC section 8 says `components/charts/` and `components/ui/`).

Not verified: contrast numbers (taken from SPEC section 10, not measured here); that every chart in the app can take the new parts without a data change; line numbers cite commit `7d48c13e`.
