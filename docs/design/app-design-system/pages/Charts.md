# Charts and figures (`System`, `RunUsage`)

> The build spec for the parts every dashboard shares: figures, stat tile, sparkline, stacked columns, ranked bars, meter, activity grid, outcome strip, legend, tooltip, table view, the hero tile, the efficiency lanes and the series colours.

| | |
| --- | --- |
| Screens | `../screens/System.dark.jpg`, `../screens/System.light.jpg` (the forms on one sheet); `../screens/RunUsage.dark.jpg` (the same parts at panel width); `../screens/Usage.dark.jpg` (at page width) |
| Reference markup | `../reference/System.html`, `../reference/RunUsage.html`, `../reference/Usage.html` |
| Generator | `../source/site.mjs` (the helpers `spark`, `stat`, `cols`, `mini`, `heat`, `rank`, `legend`, `marks`, `meter`, `steps`), `../source/p-dash.mjs:175-195` (System board), `../source/p-usage.mjs` (Usage, lanes, strip) |
| Stylesheet | `../orgai.css` sections 7, 13, 14, 16, 19, 20, 34.4 (grep `og-spark`, `og-chart`, `og-rank`, `og-meter`, `og-heat`, `og-marks`, `og-legend`, `og-tip`, `og-lanes`, `og-strip`, `og-eff`, `og-key`) |
| Replaces | the chart code listed under "Replaces" for each part, as `path:line` |
| Build stream | F3 Chart kit, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![System sheet, dark](../screens/System.dark.jpg)

## 1. What it replaces

This spec replaces the existing chart code, which is spread over five systems. The old charts, classes and components are removed as each page lands (SPEC 8), not kept beside the new ones. Build once in `src/renderer/src/components/charts/` (new folder) and `components/ui/`; every dashboard imports from there: Home, Usage, both Project homes, History > Trends, the run Usage tab, Schedules (outcome strip), Knowledge and Team where a meter shows.

| Part | New file | Replaces (today) | Fate of the old |
| --- | --- | --- | --- |
| `StatTile` | `charts/StatTile.tsx` | KPI band tiles `components/usage/UsageSummary.tsx:70-338`; Home's four cards `components/dashboard/StatCards.tsx:62-110` (`.dash-stat`); the run Usage tab `Stat` and `Totals` `components/UsagePanel.tsx:20,75`; History Trends totals `components/UsageTrends.tsx:296` | deleted |
| `Sparkline` | `charts/Sparkline.tsx` | `components/usage/Sparkline.tsx:1-102` (200 by 28, restyle), the 44 px Home variant in `StatCards.tsx:96`, the project tile bar spark `components/dashboard/ProjectTile.tsx:18` + `lib/projectSparkline.ts` | the tile bar spark and `lib/projectSparkline.ts` (+ test) deleted |
| `Columns` | `charts/Columns.tsx` | `components/usage/SpendPanel.tsx:63-826` (SVG stacked bars), the Trends chart `components/UsageTrends.tsx:334`, Home commits `components/dashboard/CommitsSection.tsx:176-232`, the bar part of `components/schedules/RunBars.tsx:36` | all deleted; `lib/usageAreas.ts` only where still used by the tooltip |
| `RankedBars` | `charts/RankedBars.tsx` | `components/usage/RankedBars.tsx` (468 lines, includes the ribbon `:237`), `TierDonut.tsx`, `lib/usageRibbon.ts`, `.share-fill` in `UsageTrends.tsx:438` | ribbon, donut deleted |
| `Meter` | `charts/Meter.tsx` | `BurnDial` `components/usage/Pacing.tsx:23`, `PlanGauge` `components/limits/PlanGauge.tsx:30`, `UsageBar` and `SpendBar` `components/UsageMeter.tsx:169-190` (`.usage-mini`), the sidebar bar `:269,314` (`.usage-bar`), `.dash-plan-bar` `components/dashboard/BandRun.tsx:157` | dial, arc, `lib/gauge.ts` (+ test) deleted |
| `ActivityGrid` | `charts/ActivityGrid.tsx` | `components/dashboard/ActivityMap.tsx:17` (model `lib/activityMap.ts` is kept) | restyled in place, old file deleted |
| `OutcomeStrip` | `charts/OutcomeStrip.tsx` | `.dash-marks` `components/dashboard/BandRun.tsx:148`, `.home-marks` `components/home/CodeHome.tsx:288`, `.hb-marks` `components/history/HistoryDetail.tsx:290` and `HistoryRow.tsx:173`, the glyph row of `RunBars` | deleted |
| `ChartLegend` | `charts/ChartLegend.tsx` | `.uc-legend` in `SpendPanel.tsx:542-640`, `.dash-commits-legend` `CommitsSection.tsx:166`, the tier swatches `StaffingPanel.tsx:78` | deleted |
| `ChartTooltip` | `charts/ChartTooltip.tsx` | `.uc-tip` (`SpendPanel.tsx:792`), `.uc-readout` (`:637`), `.dash-commits-readout`, the scrub text of the KPI sparkline | deleted (SPEC 8) |
| `ChartTable` | `charts/ChartTable.tsx` (moved) | `components/usage/ChartTable.tsx:33` (exists, kept) | moved and restyled onto `.og-table` |
| `HeroFigure` tile | `charts/HeroTile.tsx` | `.hero-card` / `Pacing.tsx:77`, `.usage-pacing*` (`styles/usage-pacing.css`) | deleted |
| `RunLanes`, `CostStrip` | `charts/RunLanes.tsx`, `charts/CostStrip.tsx` | none (new; `EfficiencyPanel.tsx:38-62` four measure tiles) | |
| Series colour tokens | `styles/tokens.css:173-178` (dark), `:339-344` (light), `:502-507` (the `prefers-color-scheme` copy) | lilac, blue, mint, brown, pink | values replaced |
| Formatters | `@shared/view/cost` (`src/shared/view/cost.ts`) | `formatUsdCompact`, `<Cost>`, `CostText` (`components/usage/RankedBars.tsx`), `pageCost`, `usdText` (`lib/schedulesBoard.ts`), MonthSpend strings | fold into one module (SPEC 8) |

Kept as it is: `lib/usageCharts.ts` (`niceTicks` `:58`, `formatTick` `:81`, `fillBuckets` `:125`, `segmentsOf` `:221`, `assignSeries` `:23`, `thinLabels` `:155`, `OTHER_KEY`), `lib/usageDashboard.ts` (`sparkSeries` `:95`, `sparkShape` `:116`, `toggleSeries` `:161`), `lib/useCountUp.ts` + `lib/countUp.ts`, `components/usage/useDrawKey.ts`, `useDrawGen.ts`, `lib/usageSpend.ts` (`tooltipPlacement` `:131`), `lib/useReducedMotion` (`lib/canvas.ts`), `lib/activityMap.ts`, `@shared/view/cost` (`costView`, `formatTokens`, `formatDuration`, `sumCosts`). All charts use `niceTicks` and `formatTick` (SPEC 8).

## 2. Rules every part follows

| Rule | Spec |
| --- | --- |
| Unknown cost is never zero | A cost that is unknown is "Not priced" in text and a hatched mark in a chart, never a bar of height 0 and never "$0" (CLAUDE.md "Unknown cost is never shown as zero"). A lower bound has a "+" ("$0.84+") and a striped bar. A bucket with no runs is an empty slot (no mark), which is not the same as unknown. Count-up never starts from or lands on a made-up number (`figureNumber`, `components/usage/kpiFigure.ts:23`). |
| Text never takes a series colour | Legend names, ranked names and values are text colours (`--text-primary`, `--text-secondary`). Only swatches and marks carry the series colour. |
| One legend, one tooltip, one axis style | Parts 8 and 9 below; axes are mono 11 (`--chart-axis`). |
| Colour follows the entity | A project or model keeps its series colour while filters change (`assignSeries` keeps the map while the period key is unchanged, `lib/usageCharts.ts:23`; SPEC 5: "survives filtering"). Project identity hues `--project-1` to `-8` are for the project mark only, never for bars. State colours are for status only. The brand gradient is for the logo mark only. |
| Glass marks | Every filled mark (bar, stacked segment, meter fill, mini bar, legend swatch, lane bar) is drawn from its colour `m`: vertical gradient from `m` 58% alpha at the top, 34% at 45%, 18% at the base; a 1 px inset rim of `m` at 78%; a 1 px inset white sheen at 55% along the top; `backdrop-filter: blur(3px) saturate(1.5)`; the current-period bar adds a soft outer glow (20 px blur, pulled in 4 px, `m` at 70%). The plot is a shallow glass well (white 4.5% fading to 1%, 8 px top radius, `--glass-line` top edge); meter tracks are white at 6% with a `--glass-line` rim. Sparkline lines carry a 5 px glow. Final values: `orgai.css` section 19 (the second pass wins over sections 13 and 14). Gridlines, axes and the 2 px gaps are unchanged. Light theme: gradient 62% to 40%, plot well white 70% to 30%. |
| Mono and sans | Figures are Inter 600, proportional (hero 40/48, stat 24/32, inline 13/20). `tabular-nums` and JetBrains Mono 12 only in rows, tables and tooltips. Axis ticks JetBrains Mono 11. |
| Reduced motion | System setting or Appearance > Motion, and Pause motion: every draw jumps to its end state, count-up shows the final value (`useCountUp(value, {arriving, still})`). |
| Reading order and arrival | Cards rise with `motion-arrive-band`; marks draw after a 6-step delay (`orgai.css` 34.4). Draws replay only for the person's own filter or metric change and for the page arrival (`useDrawKey`), never for a background refresh. |
| Loading | Hold the previous render at reduced opacity; no skeleton after the first load. |

## 3. Series colour tokens (SPEC 10)

| Token | Hue | Dark | Light | Today dark | Today light |
| --- | --- | --- | --- | --- | --- |
| `--chart-s1` | violet | `#9388ff` | `#6353c5` | `#d4ccff` | `#2a1d86` |
| `--chart-s2` | blue | `#0267c7` | `#56a0fc` | `#0d6cbc` | `#4796d9` |
| `--chart-s3` | cyan | `#05acd1` | `#0388a5` | `#98f5c8` | `#073a26` |
| `--chart-s4` | pink | `#c04688` | `#971c65` | `#9a6200` | `#c07800` |
| `--chart-s5` | teal | `#1bb2ab` | `#04a19b` | `#ffc2ba` | `#7a1620` |
| `--chart-other` | grey | `#5e687d` | `#8890a4` | unchanged | unchanged |
| `--chart-gap` (new) | ring colour around a sparkline end dot | `#12151f` | `#fafbfd` | | |
| `--tile` (new) | tile and control fill on glass | `rgb(255 255 255 / 0.045)` | `rgb(255 255 255 / 0.7)` | | |
| `--chart-grid`, `--chart-axis` | hairline grid, tick text | `var(--border-subtle)`, `var(--text-tertiary)` | same | already exist | |

- Today a sixth token exists: `--chart-s6` (teal, `tokens.css:178,344,507`), used only by `SCHEDULE_COLOURS` in `lib/schedulesBoard.ts:191`. The new s5 is the teal, so `--chart-s6` is deleted and Schedules uses s1 to s5 (flagged for the Schedules spec).
- Series are assigned in the order s1 to s5, never cycled; a sixth series folds into Other (`--chart-other`). One series: `--accent`, current period `--accent-text`.
- Edit `tokens.css` in all three places (dark, light, and the `prefers-color-scheme` copy). `src/renderer/src/styles/tokens.test.ts` and the measured-contrast comments in `tokens.css` change with the values (the palette passes 3:1 against `#161a26` dark and `#fafbfd` light; worst neighbour separation 10.1 dark, 12.2 light against a target of 8).
- Today's code reads the tokens in two ways: `SERIES_VAR` in `SpendPanel.tsx:52` and `TIER_FILL` in `TierDonut.tsx:9`. Both go; `Columns` and `RankedBars` take a `series` index and map it to `var(--chart-s${n})` in one helper (`seriesVar(i)`), `-1` meaning `--chart-other`.
- Knowledge graph kinds use the same tokens (`.kk-person` s2, `.kk-org` s1, `.kk-decision` s5, `.kk-risk` s4, `.kk-note` s3, `orgai.css:790`); the tier colours of the old donut (`top` s1, `deep` s2, `everyday` s3, `fast` s4, `other` other) are not used any more: tier bars are one accent hue.

## 4. Figures and `StatTile`

**Purpose.** A figure is a number with a label and, where useful, a change line and a sparkline. Three sizes, one face (Inter 600).

| Size | Class | Spec |
| --- | --- | --- |
| Hero | `.og-figure` | 40/48, -0.02em, one per page at most (the Usage cost) |
| Stat | `.og-stat-value` | 24/32, -0.01em |
| Inline | `.og-strong`, `.og-mono` | Inter 600 13/20; JetBrains Mono 12/18 tabular in rows and tables |
| Label | `.og-stat-label` | 12/16, `--text-secondary`, sentence case ("Spend this month") |
| Change | `.og-delta` | 12/18, `--text-tertiary`, one line, ellipsis. `.is-up::before` "▲ ", `.is-down::before` "▼ " at 9 px. The arrow gives direction; the text stays neutral. Example "▲ $6.10 vs the week before". |

**Anatomy** (`../source/site.mjs:38`, `../source/p-usage.mjs:8`).

```
section.og-card.c3 > div.og-card-b[padding-top 14, gap 2]
  span.og-stat-label
  span.og-stat-value
  span.og-delta.is-up|is-down
  div.og-spark   (Sparkline)
```

As an inner tile (panel width, `RunUsage`): `.og-tile` (`--tile`, 1 px `--border-subtle`, radius 12 (`--radius-lg`), padding 12/14, gap 0), inside a `.og-auto` grid with `--min: 104px` and 8 px gap. The `.og-tile.is-selected` state (accent border plus inset ring) is for choices, not for stat tiles.

**Props.**

```ts
interface StatTileProps {
  label: string                       // "Tokens"
  value: ReactNode                    // already formatted, final text (sr-only copy); the tile counts it
  valueNumber?: number | null         // the number behind it; null or absent = never counts (unknown, text)
  format?: (n: number) => string      // the same formatter as the final text, applied to counted frames
  delta?: { dir: 'up' | 'down' | 'same'; text: string } | null   // text without the arrow
  sparkline?: SparklineProps | null   // omit for no picture
  size?: 'card' | 'tile'              // card = .og-card.cN, tile = .og-tile
  onPress?: () => void                // a tile that opens something is one native button (see below)
  arriving: boolean; still: boolean; drawSeq: number   // motion inputs
  testId?: string
}
```

**Sizes.** Card: grid span 3 (6 under 1100 px, 12 under 760 px). Tile: min 104 px wide. Sparkline 32 px high (section 5).

**States.**

| State | Look |
| --- | --- |
| Known | Figure, change line, sparkline |
| Lower bound | Figure "5.1M+", "$71.60+"; no change line (a lower bound is not compared); `title` explains |
| Not priced | Value "Not priced" (`noPriceText`), no count, no change line, sparkline draws a gap for unknown buckets (hollow dot at the baseline), never a zero |
| No runs | "—" and no sparkline |
| Loading first time | Value "—", no change line, no sparkline, `aria-busy` |
| Pending a hold | Previous render at reduced opacity |

**Interaction.** A stat tile is static on Usage (it no longer switches the chart metric). Where a tile opens something (Home's Your week cards open Usage, `components/dashboard/StatCards.tsx:76-96`), it is one native `<button>` with a static accessible name and a description sentence; tiles rise 2 px on hover (`motion-lift`), press to 98%. Hover or focus on the sparkline scrubs (section 5).

**Motion.** Value counts from the old to the new number in about 450 ms (`useCountUp`); the "vs …" words and any non-number switch at once. Arrival: the card rises (`motion-arrive-band`), the sparkline wipes in, then the value counts up.

**Accessibility.** The counted frames are `aria-hidden`; the final text is read once from an sr-only copy (today's pattern, `components/usage/Pacing.tsx:117`). The change line carries "more than" or "less than" in words where the arrow is decoration (`PacingPace.glyph`, `lib/usagePacing.ts:115`).

**Replaces.** See section 1.

## 5. `Sparkline` (form 1)

**Purpose.** The trend of one figure. Only inside a stat tile or a table row. Never a standalone chart.

**Anatomy** (`.og-spark`, `orgai.css:196-200`, `source/site.mjs:33`).

```
div.og-spark[aria-hidden] (position relative; height 32px; margin 6px 4px 0 0; color --accent-text)
  svg[viewBox="0 0 100 28" preserveAspectRatio="none"]
    path.a   (area: fill currentColor, opacity .10)
    path.l   (line: 2 px stroke, vector-effect non-scaling-stroke, 5 px glow)
  i          (end dot: 8 px, currentColor, 2 px ring var(--chart-gap), positioned by `bottom: %`)
```

Points: x from 0 to 100 evenly, y from 27 (low) to 3 (high) scaled to the series maximum; the end dot `bottom` is `((v/max*24 + 1) / 28) * 100%`. Today's `sparkShape` (`lib/usageDashboard.ts:116`) already splits lines at unknown points and returns `hollow` points and `partial` ticks; keep that, scaled to the 100 by 28 box.

**Props.**

```ts
interface SparklineProps {
  points: readonly SparkPoint[]       // lib/usageDashboard.ts:70: { value, kind: 'known'|'partial'|'unknown'|'empty' }
  labels?: readonly string[]          // one per point, for the scrub readout
  active?: number | null              // slot shown by the pointer or by a linked chart
  onScrub?: (i: number | null) => void
  draw: boolean                       // wipe once
  drawKey?: number                    // new value replays the wipe (two identical keyframes, `.w0`/`.w1`)
}
```

**States.** Fewer than 2 points: nothing is drawn (`sparkDrawable`, `lib/usageDashboard.ts:307`). An unknown bucket is a gap in the line and a hollow dot on the baseline. A partly priced bucket carries a short tick above the line (`shape.partial`).

**Interaction.** Pointer move reports the nearest slot through `onScrub` (only when the slot changes) and shows a scrub dot; the linked chart shows its tooltip for that slot (today's behaviour, `Sparkline.tsx:62-76`, `UsageView.tsx:266`). Decorative for keyboard and screen readers: the chart and its Table are the keyboard path to the same values.

**Motion.** Redraws left to right in 560 ms with `clip-path` (`og-wipe0`/`og-wipe1`, `orgai.css:443`, `motion-wipe` on arrival); the end dot slides to its new height (`bottom` transition 480 ms). Reduced motion: no wipe, no slide.

**Replaces.** `components/usage/Sparkline.tsx` (200 by 28 viewBox, 28 px) and the Home 44 px variant; `ProjectTile` bar spark and `lib/projectSparkline.ts` (SPEC 5 form 1).

## 6. `Columns` (form 2): stacked glass bars over time

**Purpose.** Totals over time. One series (accent) or stacked series (`--chart-s1` to `-s5`, then Other). Used by Usage Spend over time (day or hour buckets), History > Trends, Home commits, the run Usage tab (every 30 seconds by agent).

**Anatomy** (`.og-chart`, `orgai.css:202-214`, `source/site.mjs:41`).

```
div.og-chart[style="--h: 220px"][role="group"][aria-label][tabindex=0]
  div.og-yaxis            5 spans, top to bottom: 100%, 75%, 50%, 25%, 0
  div.og-plot             flex row, gap 2px, padding 0 6px, height var(--h), bottom border --border-default,
                          grid hairlines every 25% (--chart-grid), glass well
    div.og-slot[.is-off]  flex 1, full height, bars aligned to the bottom, hover fill --tile
      div.og-bar[.is-stack][.is-now][.is-part]   width min(24px, 72%), min-height 2px, height var(--v)
        i.k1 … i.k5       one segment per series, flex-grow = its value, --c from the series token
  div.og-xaxis            5 labels, space-between; the last is primary 600 ("Today" or "Now")
```

**Sizes.**

| Part | Value |
| --- | --- |
| Plot height `--h` | 108 (Home commits), 120 (run Usage tab at 448 px), 180 (default), 200, 220 (Usage Spend over time) |
| Bar | at most 24 px wide, or 72% of the slot if narrower (today the SVG bars are up to 40 px, `SpendPanel.tsx:188`); 4 px rounded top, square base; 2 px gap between segments (flex column-reverse, `gap: 2px`); at least 2 px tall when the value is above 0 (`MIN_BAR_PX = 2`, `SpendPanel.tsx:49`) |
| Gap between bars | 2 px |
| Grid | solid hairline every 25% (four bands); baseline `--border-default` |
| Y ticks | mono 11/16 right-aligned, centred on their lines (`margin: -8px 0` on `.og-yaxis`), `--chart-axis` |
| X ticks | mono 11/16, `padding-top: 6px`; 5 labels chosen by `thinLabels` (`lib/usageCharts.ts:155`) |
| Colours | one series `--accent`, current period `--accent-text` (`.is-now`, with glow). Stacked `--chart-s1` to `-s5`, then `--chart-other`. Partly priced: a 135° stripe of the bar colour (`.is-part`, 3 px stripes, 80% and 22% alpha). |

**Y axis ticks.** The grid is four bands, so the axis has exactly four intervals and five labels. `niceTicks(max)` (`lib/usageCharts.ts:58`) returns two to four intervals today; add an option `{ intervals: 4 }` that picks the smallest nice step (1, 2, 2.5, 5, 10 times a power of ten) with `max <= 4 * step` and returns `max = 4 * step`. For a count (Runs, `integer`) the step is a whole number, so the smallest axis is 0 to 4. Labels from `formatTick(v, metric)` (`:81`): `$16 $12 $8 $4 $0`, `200k … 0k`, whole runs. Labels switch at once when the metric or period changes; the grid never moves.

**Props.**

```ts
interface ColumnsProps {
  slots: readonly ColumnSlot[]                // one per time bucket, empty ones included (the axis never skips)
  metric: 'cost' | 'tokens' | 'runs'          // axis formatting
  series: readonly { key: string; name: string; index: number }[]  // index -1 = Other
  hidden?: ReadonlySet<string>                // series the legend hid
  highlight?: string | null                   // series pointed at in the legend or a ranked row; others dim
  height?: 108 | 120 | 180 | 200 | 220
  xLabels: readonly string[]                  // 5 labels; last one is the "now" label
  nowIndex?: number                           // the current bucket (accent-text, glow)
  previous?: readonly (ColumnSlot | null)[]   // overlay of the previous period, dashed rim
  pickedIndex?: number | null                 // a drilled bucket: outlined, others dim
  onPick?: (i: number, seriesKey?: string) => void   // click or Enter narrows the page
  ariaLabel: string                           // "Totals stacked by project for the chosen period: by hour for today, by day otherwise"
  hint: string                                // the keyboard hint line (kept: SpendPanel.tsx:473)
  draw: boolean; drawKey: number              // grow from the baseline
}
interface ColumnSlot {
  start: number; label: string                // tooltip date line
  state: 'known' | 'partial' | 'unknown' | 'empty'
  segments: readonly { key: string; value: number; state: 'known'|'partial'|'unknown'|'none' }[]
  runs: number; unpricedRuns: number
}
```

`segmentsOf` (`lib/usageCharts.ts:221`) and `stackMax` (`:265`) already build segments and the axis maximum from `UsageOverviewTrendPoint.byProject`. Bar height = `segment total / axis max` as a percentage; segments are flex-grown by value.

**States.**

| State | Look |
| --- | --- |
| Known | Solid glass stack |
| Partly priced | Striped bar (the known part keeps its height; the stripe says the figure is a lower bound); a "+" in the tooltip |
| Not priced (cost metric, every run in the bucket unpriced) | No bar height; a hatched full-height slot (`.og-lane > i.is-none` look: 135° tertiary hatch, tertiary rim). Never a zero bar. When every bucket is unpriced the metric falls back to Tokens (`resolveMetric`, `lib/usageDashboard.ts:20`) |
| Empty bucket | No bar, the slot exists so the axis does not skip |
| Future hours of today | Not drawn (no slot), not zero |
| One series | Accent colour; no legend |
| Hidden series | Removed from the stack and from the axis maximum (`visibleSegments`, `lib/usageDashboard.ts:153`); the last visible series cannot be hidden (`toggleSeries`) |
| Picked bucket | Outlined; the others dim |
| Compare | The previous period drawn as a 1 px dashed rim per slot; unknown previous is a hollow circle (today `SpendPanel.tsx:780-790`); reached through the Chart options popover, not a title-row control |
| Tokens metric | Y labels `0k` to `200k`, same chart |

**Interaction.** Hover a slot: tooltip (section 12) and the slot fill; the pointer tracks by slot, not by bar, so a tiny bar is still reachable. Click a segment or the slot: `onPick(i, seriesKey)`. The plot is one focusable group (`tabIndex=0`) with a roving slot: Left and Right move between buckets, Home and End jump, Enter or Space narrows to the bucket, Escape hides the tooltip first, then clears a pick (today `SpendPanel.tsx:386-398`, `moveIndex` `lib/usageAreas.ts:39`). Keyboard focus shows the same tooltip; no `title` attributes on marks. Legend hover highlights a series (dims the rest).

**Motion.** Page arrival: bars grow from the baseline (`motion-grow-y`, 480 ms, after 6 stagger steps). Filter change: each bar transitions its height over 480 ms (`--dur-draw`, `--ease-out`) with a 10 ms stagger per bar up to 5 steps (`.og-bar { transition: height … calc(min(var(--i), 5) * var(--motion-stagger)) }`); stacked segments re-proportion over the same 480 ms (`flex-grow`). When the number of buckets changes, days that leave collapse to zero width and fade (420 ms, `.og-slot.is-off`: `flex-grow: .0001; opacity: 0`) while the rest widen; days that enter do the reverse; no bar is removed and redrawn, so render a fixed pool of slots (the board uses 30) and toggle `is-off`. Real data can need up to 31 day slots or 24 hour slots; size the pool to the larger period. Reduced motion: transitions off.

**Accessibility.** The plot is `role="group"` with `aria-label` and `aria-describedby` the hint; the focused slot's value text is one sentence (the tooltip text, `SpendPanel.tsx:300`). Table view (section 11) is the full alternative. Colour is never the only carrier: unknown is hatched and in words, a lower bound has "+".

**Replaces.** `SpendPanel.tsx` (SVG, crosshair, `.uc-*`), the Trends chart, the commits chart, the bar part of `RunBars`.

## 7. `RankedBars` (form 3)

**Purpose.** Every "by project, model, role, connection, tier, agent" breakdown, and plan limits. Replaces the donut and the ribbon.

**Anatomy** (`.og-rank`, `orgai.css:220-223`, `source/site.mjs:56`).

```
div.og-rank                                    flex column, gap 12
  div (per row)                                grid: name 1fr, value auto; gap 4px 12px; baseline aligned
    b                                          name, 600, one line, ellipsis; optional leading i.og-sw (8 px swatch)
    span.og-mono                               value, 12/18 tabular
    div.og-meter[style="--c: var(--chart-sN)"] full row width, 8 px
      span[style="--v: NN%"]
```

One hue (`--accent`), or the series colour with a swatch before the name when the list doubles as the legend of a stacked chart beside it (Usage Where it went by project, the run Usage tab by agent). Largest first; width = share of the largest (`barFraction`, `lib/usageCharts.ts:374`), not of the total. Tier bars and plan limits are accent (plan limits use `.is-warn` and `.is-over`, section 8).

**Props.**

```ts
interface RankedBarsProps {
  rows: readonly {
    key: string; name: string; value: ReactNode; share: number   // share 0..1 of the largest
    series?: number                                              // swatch + colour; absent = accent
    state?: 'known' | 'partial' | 'unknown'
    level?: '' | 'warn' | 'over'                                 // meter colour (plan limits)
    onPress?: () => void                                         // narrows the page
    note?: string                                                // sub line, e.g. "Project removed"
  }[]
  highlight?: string | null; onHighlight?: (key: string | null) => void
  draw: boolean
  empty?: string                                                 // one muted line when no rows
}
```

**States.** Unknown cost: value "Not priced", meter width 0 with a hatched track, not a $0 row; partly priced "$0.84+". A row of 0 known cost that truly spent nothing reads "Nothing spent". Many rows: show the first N with "Show N more" (today's `RankedBars.tsx` windowing is kept).

**Interaction.** A row is a native button when `onPress` is set (hover colours the meter track, focus ring); pointer enter reports `onHighlight` so the stacked chart beside it dims other series. Today's popover menu with "Narrow to this project" and "Open" actions (`uc-menu`, `RankedBars.tsx:448`) is kept for rows that have more than one action (model rows, role rows); it uses the `.og-pop` menu.

**Motion.** Width slides to the new share in 480 ms (`.og-meter > span` transition). Values count up with `useCountUp`. When the order changes after a filter, rows glide to their new positions (`components/usage/rankFlip.ts`, kept). Arrival: the meters grow from the left (`motion-grow-x`).

**Accessibility.** The list is `ul` semantic or a `role="list"`; each row reads "name, value, share". Unknown and partial are said in words. Table view: the card's Table button (`ChartTable`).

**Replaces.** `components/usage/RankedBars.tsx` (the ribbon at `:237` and `rankFlip.ts` stay only if used), `TierDonut.tsx`, the `.share` bars in `UsageTrends.tsx:438`.

## 8. `Meter` (form 4)

**Purpose.** Progress toward a limit: spend against a cap, a plan window, a run budget, plan steps.

**Anatomy** (`.og-meter`, `orgai.css:225-230`, `source/site.mjs:31`).

```
div.og-meter[.is-warn][.is-over][.is-sm][.is-steps][role="meter"|"img"]
  span[style="--v: NN%"]            single fill
  or  i.is-done|i.is-now × n        is-steps: one segment per step
```

| Variant | Spec |
| --- | --- |
| Default | 8 px high, fully rounded, glass track (white 6%, `--glass-line` rim), fill `--accent` |
| `is-warn` | `--warning` from 80% |
| `is-over` | `--danger` at the limit (or when the provider reports "limited") |
| `is-sm` | 4 px, the sidebar account row only (`.og-account .og-meter { flex: 1 }`, `orgai.css:75`) |
| `is-steps` | Plan progress: one segment per step, 2 px gaps, done `--success`, current `--working` (the plan strip on Live uses it: `steps(done, total)`, `source/site.mjs:32`, `role="img"` "Step 2 of 4") |

**Props.**

```ts
interface MeterProps {
  value: number | null          // 0..1; null = unknown (no fill, hatched track), never 0
  level?: 'auto' | '' | 'warn' | 'over'   // auto: warn at 0.8, over at 1
  size?: 'md' | 'sm'
  steps?: { done: number; total: number } // is-steps
  label: string                 // text alternative: "42% of the 5-hour window, resets in 2 h"
  draw: boolean
}
```

**States.** Under 80% accent, 80% and over warning, at or over the limit danger. Unknown value: track only, no fill (the words next to it say "Not priced" or "Not reported"). Over 100%: fill 100%, `is-over`.

**Interaction.** None (decorative with a label). Where it stands for a limit it sits next to its sentence ("24% of your $300 monthly limit"), so the number is text, not colour.

**Motion.** Width slides to the new value over 480 ms; a meter that crosses 80% changes colour over 240 ms as it moves (`transition: width var(--dur-draw), background-color var(--dur-base)`); arrival grows from the left (`motion-grow-x`); the working step mark pulses (`motion-pulse`). Reduced motion: width jumps.

**Accessibility.** `role="meter"` with `aria-valuenow`, `aria-valuemin 0`, `aria-valuemax 100` and `aria-valuetext` the label; the steps form is `role="img"` with "Step N of M".

**Replaces.** See section 1 (`BurnDial`, `PlanGauge`, `.usage-mini`, `.usage-bar`, `.dash-plan-bar`, `.share-fill`).

## 9. `ActivityGrid` (form 5)

**Purpose.** When work happened: runs by time of day over 14 days (Home "When your team worked").

**Anatomy** (`.og-heat`, `orgai.css:232-234`, `source/site.mjs:52`).

```
div.og-heat[role="img"][aria-label]            grid: auto + 14 columns, 3 px gaps; mono 11 labels
  span "00" | i × 14     row 1  (six rows: 00, 04, 08, 12, 16, 20)
  …
  i.is-now                today's column: 1 px outline --text-tertiary
```

14 columns by 6 rows, 14 px tall cells, radius 3, one ramp: `--accent-text` mixed into `--tile` at `--v` percent (`color-mix(in oklab, var(--accent-text) calc(var(--v) * 1%), var(--tile))`), a 1 px inset white sheen at 8%. Footer: first-day label, a four-step ramp legend "Fewer ▢▢▢▢ More", and **Today** in 600. Today's model (`lib/activityMap.ts`: 14 days, six four-hour blocks, `future` blocks, strength 0..1) is kept: `--v` = `strength * 100`.

**Props.**

```ts
interface ActivityGridProps {
  days: readonly { key: string; today: boolean; cells: readonly { runs: number; state: 'zero'|'some'|'future'; strength: number }[] }[]
  rowLabels: readonly string[]                 // BLOCK_LABELS
  ariaLabel: string                            // names the busiest blocks (mapText)
  draw: boolean
  onOpen?: () => void                          // the card's own link; the grid itself has none
}
```

**States.** A block later today is an outline (`future`), never a zero. A block that started with no run is a flat surface (`zero`). No runs at all: the card's muted line "No runs in 14 days". Pending history: reserved space, no cells.

**Interaction.** Today it has no pointer or keyboard behaviour (`ActivityMap.tsx:12-16`). SPEC 5 gives every chart the tooltip: hover or focus on a cell shows `.og-tip` with the day, the block ("Tue 9 Dec, 12:00 to 16:00") and "3 runs". New: the grid is one focus group with a roving cell (arrow keys), the tooltip on focus, and Escape hides it. The text alternative stays.

**Motion.** Columns fade in left to right on arrival only (`og-page.is-arriving .og-heat i`, `motion-fade`, delay 6 steps + `--dur-base`). Reduced motion: present.

**Replaces.** `components/dashboard/ActivityMap.tsx:17`. Its heading link "Open Usage" (opens `{days: 30}` today, `WeekSection.tsx:42`) becomes the card's single text link (rule 5: say it once).

## 10. `OutcomeStrip` (form 6)

**Purpose.** The last runs, or agents, as marks: how they ended.

**Anatomy** (`.og-marks`, `orgai.css:236-238`, `source/site.mjs:58`).

```
span.og-marks[role="img"][aria-label="Last 10 runs: 8 finished, 1 failed, 1 stopped"]
  i                circle, --success                 finished
  i.is-failed      diamond, --danger (rotated 45°, scale .85)   failed
  i.is-stopped     hollow ring, 2 px inset --text-tertiary       stopped
  i.is-working     circle, --working                 running
```

8 px marks, 3 px gap. Shape plus colour, so it works without colour. Optional "+N" count after the marks for more than fit (today's `+N`, `hb-marks-more`).

**Props.**

```ts
interface OutcomeStripProps {
  marks: readonly ('done' | 'failed' | 'stopped' | 'running')[]   // oldest left
  more?: number
  label: string                                                  // the sentence, not just counts
}
```

**States.** Empty: nothing drawn; the owning card says "No runs yet". Needs-you is a status, not an outcome: it is not a fifth mark (Schedules' triangle for "needed you" in `RunBars` is dropped unless the owner wants it; flagged).

**Interaction.** Decorative with a label. In the Schedules table a mark may be a link to its run (one native link per mark, tooltip on hover and focus with the run title and when).

**Motion.** None on its own; a new mark appears with `motion-enter`; a running mark pulses (`motion-pulse`).

**Replaces.** `.dash-marks`, `.home-marks`, `.hb-marks` and the glyph row of `RunBars` (cross for failed, square for stopped, triangle for needs-you, ring for running).

## 11. `ChartTable`: the table view

**Purpose.** The accessible, exact alternative to any chart.

**Anatomy.** A ghost "Table" button in the chart card's title row (`.og-btn.is-ghost.is-sm`, `data-testid="usage-spend-table-toggle"` stays), `aria-expanded`, `aria-controls` the table wrapper. While open the plot is replaced by `ChartTable` (`components/usage/ChartTable.tsx:33`, controlled mode with `open` and `id`, props kept): a captioned `.og-table` inside `.og-scroll`, header 12/16 600 tertiary, cells padded 10/16, numbers right-aligned in JetBrains Mono 12 tabular, first column sticky, one Tab stop only while it overflows, optional sortable headers (`SortValue`, unknown sorts last) with "Sorted by …" through the page's polite region.

**Props** (existing): `testId`, `caption`, `columns[{key,label,numeric?,optional?}]`, `rows[{key,cells,data?,sort?}]`, `empty`, `announce`, `open`, `id`.

**Motion.** `motion-view` between plot and table (fade plus 4 px rise, 160 ms); nothing leaves first. The button label is fixed ("Table"); the state is `aria-expanded`.

Without a Table button on the board (Where it went, Cost by tier, the run tab's charts), the card still gets one: place it as the last control of the title row, or as a ghost link under the card if the title row is full. Usage section 11 item 7.

## 12. `ChartLegend` and `ChartTooltip`

### Legend

`.og-legend` (`orgai.css:216-218`): one row directly under the card title, wrapping, gap 4/14, 12 px `--text-secondary`. Each item: an 8 px square swatch (radius 2, glass gradient of its colour, 1 px rim) then the name, then an optional mono value. Present for two or more series; a single series has none. Variants: `span.is-line` (2 px line swatch, "Lead waiting on reports"), `span.is-hatch` (135° hatch swatch, "Returned nothing"). Props: `items: { key, name, series, value?, hidden? }[]`, `onToggle?(key)`, `onHighlight?(key | null)`.

Behaviour kept from today (`SpendPanel.tsx:542-583`, `UsageView.tsx:449-456`): items are toggle buttons (`aria-pressed`, name says "Press a project to hide or show it") when the chart supports hiding; a hidden item is struck and dimmed; the last visible item refuses to hide and says why in the live region (`seriesAnnouncement`); pointer enter highlights the series. The extra keys of today's legend (`usage-spend-unknown-key`, `-partial-key`, `-overlay-key`, hatched band and lane explanations) become legend items with `is-hatch` and a stripe swatch, shown only when such a bucket exists.

### Tooltip

`.og-tip` (`orgai.css:240`): `inline-flex` column, gap 4, padding 8/10, radius 8 (`--radius-md`), `--glass-strong` fill, 1 px `--border-default`, `--shadow-pop`, 12 px. Content: the date line (`.og-strong`, 600: "Tue 9 Dec", an hour as "Today, 07:00 to 08:00"), then one legend line per series that has a value (swatch, name, mono value), then a mono total line ("$4.10 · 8 runs"). Unknown shows "Not priced" and a partly priced total "$4.10+ · 3 of 8 runs priced"; never "$0". Every chart uses it, on hover and on keyboard focus; no `title` attributes on marks.

```ts
interface ChartTooltipProps {
  title: string
  lines: readonly { series?: number; name: string; value: string }[]
  total?: string
  anchor: { x: number; y: number; half: number }   // the slot centre in the plot; tooltipPlacement(): right of the mark, flipped to its left near the plot edge, kept inside the plot
  id: string                                       // aria-describedby target
}
```

Placement reuses `tooltipPlacement` (`lib/usageSpend.ts:131`). It is `aria-hidden` for pointer use; its text equals the focused slot's value text (read by the plot's `aria-label`), so keyboard users do not get it twice. Escape hides it without moving focus. Motion: `motion-pop` (fade plus scale from 0.96, 160 ms) at the slot; instant on pointer moves between slots.

## 13. The hero figure tile

**Purpose.** The one big figure on a page: Usage cost, and the run's cost in the Usage tab. Only the Usage cost card uses the hero card; the run tab uses the same look as a tile.

**Anatomy.**

Page width (`../source/p-usage.mjs:34`):

```
section.og-card.is-hero.c8
  div.og-card-h  h2 "Estimated cost"  .og-spacer  span.og-mono.og-muted "this month"
  div.og-card-b
    div.og-line[align-items flex-end; gap 8px 32px]
      div.og-stat   span.og-figure "$71.60"   span.og-delta.is-down "$9.40 vs the same days last month"
      div.og-stack[flex 1 1 280px; gap 6px]
        div.og-meter[.is-warn]  span[--v]
        div.og-line  span "24% of your $300 monthly limit"  .og-spacer  span.og-muted "On pace for $222"
```

Panel width (`RunUsage`, `../reference/RunUsage.html`):

```
div.og-tile.is-hero            (tile fill, same aura, gap 10)
  div.og-line[align-items flex-end]  div.og-stat (span.og-stat-label "Estimated cost", span.og-figure "$0.84")  .og-spacer  span.og-mono.og-muted "so far"
  div.og-meter  span[--v: 17%]
  div.og-line  span "17% of the $5.00 run limit"  .og-spacer  span.og-muted "On pace for about $1.40"
```

The aura is two radial gradients: violet `#7c5cff2e` at the top left and blue `#2bb0ff1f` at the bottom right over `--glass` (`.og-card.is-hero`, `orgai.css:107`) or over `--tile` (`.og-tile.is-hero`, `:778`). It is the only surface that uses the aura; the brand gradient is not used on the meter fill.

**Props.**

```ts
interface HeroTileProps {
  label: string; periodWord: string                         // "Estimated cost", "this month"
  cost: CostInput                                           // costView decides: known, partial (+), unknown ("Not priced"), none ("Nothing spent")
  delta?: { dir: 'up'|'down'|'same'; text: string } | null
  meter?: { value: number | null; level?: 'auto'|'warn'|'over'; text: string } | null
  pace?: string | null                                      // "On pace for $222", "Month closed", or the reason a projection is missing
  variant: 'card' | 'tile'
  arriving: boolean; still: boolean; drawSeq: number
}
```

**States.** Known; lower bound ("$71.60+", "At least" in the sr-only copy, no change line); not priced ("Not priced", meter hidden, change line "Not compared …"); nothing spent ("Nothing spent"); meter amber at 80% ("81% of your $300 monthly limit", `is-warn`); over the limit (`is-over`). The projection states of `pacingModel` (`shown`, `early`, `unpriced`, `truncated`, `ended`, `rolling`; `lib/usagePacing.ts:113`) decide the pace text.

**Interaction.** None. The figure is not a button.

**Motion.** The figure counts from the old to the new value in about 450 ms (not from zero on a filter change; from zero once on arrival, `countPlan` `lib/countUp.ts`). The meter slides in 480 ms. The period word and the change words switch at once.

**Accessibility.** The figure frames are `aria-hidden`, the final value in an sr-only element; the meter has `role="meter"`.

**Replaces.** `components/usage/Pacing.tsx:77-150` and `.usage-pacing*`.

## 14. Efficiency lanes and the cost strip (forms 7 and 8)

**Purpose.** Several figures that describe one thing are drawn as that thing and pinned with numbers: the typical team run as lanes on a shared time axis, and the spread of run costs. Used on Usage > Efficiency, the run Usage tab ("Who worked when"), History detail.

### Run lanes (`.og-lanes`, `orgai.css:493-503, 517-518, 570-577`)

```
div.og-lanes[role="img"][aria-label="Timeline of a typical 9 minute run. …"]   grid: name max-content | lane 1fr; gap 14px 12px; padding 18px 16px 12px; 1 px --border-subtle border; radius --radius-lg
  span.n  (agent mark 20 px + name 12/16 600 secondary, ellipsis)   div.og-lane  (28 px, radius 6, glass well)
    i.is-lead       lead working: --accent-text bar, top/bottom 5 px, radius 4, glass
    i               report working: --accent bar
    i.is-wait       lead waiting: 2 px line (top/bottom 13 px), accent-text at 40%
    i.is-none       returned nothing: 135° hatch, tertiary rim
    span.og-num     numbered pin, 18 px, on the lane edge (top -9 px, at `left: var(--l)`)
  div.og-lane-axis  mono 11 ticks under the lanes (0, 3m, 6m, 9m), grid-column 2
div.og-legend       one row under the axis: Lead working, Report working, Lead waiting on reports (is-line), Returned nothing (is-hatch)
```

A bar is positioned by `--l` and `--w` (percent of the lane). One lane per agent. Drawn to scale: the axis maximum is the run's wall time. The Efficiency card is a container (`.og-eff-wrap { container-type: inline-size }`): two columns (lanes 1.45fr, key 1fr, auto-fit min 340 px) when wide, the key under the timeline below about 700 px of card width, lane names hidden below 560 px (`@container (max-width: 560px)`), the grid padding shrinks to 16/10/10.

```ts
interface RunLanesProps {
  lanes: readonly {
    key: string; name: string; mark: { initials: string; hue: 1|2|3|4|5|6|7|8 }
    bars: readonly { from: number; to: number; kind: 'lead' | 'report' | 'wait' | 'none' }[]   // 0..1 of the axis
    pins?: readonly { n: number; at: number }[]
  }[]
  axis: readonly { at: number; label: string }[]
  legend: readonly ('lead'|'report'|'wait'|'none')[]
  ariaLabel: string                  // a sentence that says what the picture says
  draw: boolean
}
```

Agent marks are the tinted `.og-avatar` (`--hue: var(--project-N)`), the same as in the dock and on the canvas. Motion: bars grow from the left (`motion-grow-x`, `.og-lane > i`), 480 ms; a live run lengthens its open bar. Reduced motion: present.

**Data.** Today a row has no per-report timing, only aggregates (`RunEfficiency`, `src/shared/types.ts:2720-2754`). See Usage.md section 5 item 2: build from medians as a labelled schematic, or add report spans to the run record (shared types and main). For the run tab, per-agent intervals exist live from agent `startedAt`/`endedAt` on `AgentInstance` (unverified, see section 17).

### Numbered key (`.og-key`)

Lines of `18 px pin | value (Inter 600 20/26, nowrap) | name in bold and one sentence`, 12 px vertical padding, a hairline above each but the first. Below about 560 px the value and sentence stack. Pins in the key match the pins on the lanes and the strip. The cost line carries the strip under it (`.og-strip-wrap`, grid-column 2 / -1).

### Distribution strip (`.og-strip`, `orgai.css:512-516`)

One 8 px dot per priced run on a log cost axis (`left: var(--l)` percent, `bottom: var(--b)` px), stacked up to four high where they collide (4, 14, 24, 34 px), `--accent-text` at 26% (the glass pass, `orgai.css:564`; section 16 first set it to 50%) with an 85% rim; a 1 px `--text-primary` median line (`u`); outliers `.is-out` take `--warning` and are named in the key; axis labels under it in mono 11 (`$0.10 $1 $10`). Height 52 px with a baseline. Props: `runs: readonly { cost: number }[]`, `median`, `outliers`, `axis` ticks, `ariaLabel` ("Cost of each of 96 runs on a log scale. Median 63 cents; two runs above 6 dollars"). Priced runs only (unknown cost is not a dot at zero: it is left out and counted in the key line). Fewer than three priced runs: the strip is hidden and the key line says "Too few runs".

## 15. Consumers

| Page | Parts used | Spec |
| --- | --- | --- |
| Usage | HeroTile (card), RankedBars (plan limits, where it went, tiers), StatTile ×4 with Sparkline, Columns, ChartLegend, ChartTooltip, ChartTable, RunLanes, CostStrip | `./Usage.md` |
| Usage tab inside a run (`RunUsage`) | HeroTile (tile, meter against the run limit), StatTile ×3 in `.og-auto` with Sparkline (Tokens, Time, Agents), Columns `--h: 120px` every 30 seconds coloured by agent with a Cost / Tokens segmented control, RankedBars by agent, RunLanes "Who worked when", the lower-bound note | the run view spec; `components/UsagePanel.tsx:271` today shows tables only, so the time series per 30 seconds and the per-agent lanes are new data (unverified: no per-time series exists in `RunUsage`; live agent timing is on `AgentInstance`) |
| Home / Main | StatTile ×4 (Your week), ActivityGrid, Columns (commits, `--h: 108px`), OutcomeStrip, Meter | Home spec |
| History > Trends | StatTile ×4, Columns with Y axis and tooltip, two tables with meters | `components/UsageTrends.tsx` |
| Project and Engagement home | StatTile ×4, Columns, OutcomeStrip (health) | Project spec |
| Schedules | OutcomeStrip per row, cost marks | Schedules spec |
| Sidebar account row, Settings provider pop-ups | Meter (`is-sm` in the sidebar; two plan meters in the Claude pop-up) | shell and Settings specs |
| Live plan strip | Meter `is-steps` | Live spec |

## 16. Tests

| Test | Update |
| --- | --- |
| Unit beside `lib/`: `usageCharts.test.ts` (`niceTicks`, `formatTick`, `fillBuckets`, `thinLabels`) | Add the four-interval ticks, integer ticks with a minimum axis 0 to 4 |
| `usageDashboard.test.ts` (`sparkShape`, `toggleSeries`, overlay), `usageSpend.test.ts` (`tooltipPlacement`), `usageAreas.test.ts` (`moveIndex`, crosshair; the crosshair part goes) | Keep what the new parts still call |
| `gauge.test.ts`, `projectSparkline.test.ts`, `usageRibbon.test.ts` | Deleted with their modules |
| `countUp.test.ts`, `usageDraw.test.ts`, `activityMap.test.ts`, `rankFlip.test.ts` | Kept |
| `src/renderer/src/styles/tokens.test.ts` | New series values, `--chart-gap`, `--tile` |
| New: `components/charts/*.test.ts(x)` | `StatTile` never counts an unknown; `Columns` slot pool and `is-off`; `Meter` colour switch at 0.8 and 1; `ChartTooltip` placement; `RunLanes` model |
| e2e: `usage-app.mjs`, `usage.mjs`, `dashboard.mjs`, `schedules.mjs`, `history`/`trends` scripts, `canvas.mjs` (plan strip), `motion.mjs`, `layout.mjs` | Update selectors in the same change (`usage-spend-plot`, `usage-chart-tooltip`, `usage-chart-crosshair`, `usage-tier-donut`, `usage-pacing-dial`, `plan-gauge`, `dash-heat`, `dash-marks`, `home-marks`). `motion.mjs` should assert reduced motion jumps the bars. |

## 17. Done when

- [ ] Every part above exists once in `components/charts/` and is used by every dashboard; the old chart code in section 1 is deleted.
- [ ] Series colours are the new values in dark and light and in the `prefers-color-scheme` copy; `tokens.test.ts` passes.
- [ ] Every filled mark uses the glass recipe; the plot is a glass well; light theme checked.
- [ ] Columns: four-band grid with five Y labels, bars at most 24 px, 4 px rounded top, 2 px gaps, hairline grid, mono ticks, last X tick primary 600, partly priced striped, unknown hatched.
- [ ] No chart or figure shows $0 for an unknown cost; "Not priced" or "+" everywhere.
- [ ] Hover and keyboard focus both show the one tooltip; Escape hides it; no `title` on marks.
- [ ] Each chart card has a Table button that swaps the plot for `ChartTable`.
- [ ] Filter changes animate as in `Usage.md` section 7; reduced motion and Pause motion jump to end states.
- [ ] System sheet and `RunUsage` match their screens at 1440 px and 760 px, dark and light.

## 18. Not designed or not verified

- The board gives no state for: an empty Columns (use one muted line "No runs in this period"), Columns with one slot, error, or a very long name in RankedBars (ellipsis, full name in `title`/tooltip); these follow today's behaviour (`UsageStates.tsx`).
- The ActivityGrid keyboard model, its tooltip and the OutcomeStrip link-per-mark are new (SPEC 5 asks for a tooltip on every chart; today's grid has none). Proposed here, not drawn.
- The "needs you" outcome mark (Schedules `RunBars` triangle) has no place in the new strip.
- The hover state of a slot (`--tile` fill) and the selected state of a bar are the only interaction visuals on the board; the dashed Compare rim and the picked-bucket outline are carried over from today's chart and restyled by this spec, not drawn.
- Not verified: pixel match against the screens in the light theme; `backdrop-filter: blur(3px)` cost with 31 stacked bars × 5 segments on a low-end GPU (fall back to no blur when the frame time is poor, the rim and sheen carry the shape); whether `AgentInstance` timing is enough for the run tab's lanes and 30-second columns (not read); that Electron's Chromium renders `color-mix(in oklab …)` marks identically in the packaged app (the boards were drawn in a browser).
- Sample data on the boards (project names, dollar figures, dates) is invented.
