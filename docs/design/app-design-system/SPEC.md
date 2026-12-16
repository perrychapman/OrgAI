# OrgAI design system: the rules

Part of the build package in this folder; start at [README.md](README.md). This file holds the design system: how every
page is organised, how figures and charts are drawn, the owner's decisions, the tokens and motion. Page-by-page build
specs are in [pages/](pages/); the work split is in [BUILD-PLAN.md](BUILD-PLAN.md).

**Status: approved by the owner on 2026-12-11. This design replaces the existing renderer UI.** Nothing here has been
built in the app yet. The interface colours do not change. What changes is how pages are organised, how figures and
charts are drawn, how things move, and the five chart series colours, which now come from the theme.

- **Boards:** 50, listed in [PAGES.md](PAGES.md), each with reference markup in [reference/](reference/) and
  screenshots in [screens/](screens/).
- **`orgai.css`:** the exact CSS the boards use. Class names are prefixed `og-`. Token names and values are copied
  from `src/renderer/src/styles/tokens.css`, except the chart series (section 10).
- Sections 7, 8 and 11 were the first map of pages to code and the first build order. Where they differ from the page
  specs, [CSS-MIGRATION.md](CSS-MIGRATION.md) or [BUILD-PLAN.md](BUILD-PLAN.md), those newer files win.

## 1. The five rules

1. **One page frame.** Top bar says where you are. Context row says what is true and what you can do. Content sits on a 12-column grid.
2. **One card.** Title row (title, count, at most one control), then content. No other container style.
3. **Three figure sizes.** Hero 40, stat 24, inline 13. Inter 600. Never the display, mono or serif face for a headline number.
4. **Six chart forms.** Sparkline, columns over time, ranked bars, meter, activity grid, outcome strip. One legend, one tooltip, one axis style.
5. **Say it once.** A number, a link or a control appears once per page.

## 2. Page frame

| Part | Class | Spec |
| --- | --- | --- |
| Sidebar | `.og-side` | 232 px; rail of 56 px at window widths of 1180 px or less (as today). Items unchanged: Search, Home, Inbox, Chat, Helpers (Tools helper, Skills helper), Projects, Usage, Schedules, Settings, account row. A project row shows one status mark and at most one Needs you count. |
| Top bar | `.og-top` | 48 px. Global page: the page title (`h1`, Space Grotesk 15/24, 600). Project: name, kind chip, tabs, and a "Needs you · N" chip on the right when N > 0. No buttons. |
| Context row | `.og-ctx` | Minimum 44 px. Left: one status sentence (13/20, secondary, key facts in primary 600). Then filters (segmented control, selects 28 px, search 28 px, chips). Right: actions, at most one primary. |
| Page | `.og-page` | Padding 12 / 24 / 32. Max width 1320 px. `is-narrow` 860 px for single-column pages (Chat, helpers, New run, To-dos). `is-full` for canvas pages (Live, Team). |
| Grid | `.og-g` | 12 columns, 16 px gutter both ways. Allowed rows: 12, 8 + 4, 6 + 6, 4 + 4 + 4, 3 + 3 + 3 + 3, and 3 + 9 for Settings. |

Scrolling: the window is the app frame (`.og` is `100vh`, no overflow). The sidebar and the top bar stay put. The content area (`.og-main`) is the one page scroller, with a thin `--scrollbar-thumb` bar. On Live and Team the canvas and the dock fill the height; the dock's tab content (`.og-dock-scroll`) scrolls on its own between the tab row and the composer, which stays pinned. Nothing else scrolls vertically inside a page. Under 1100 px the dock stops scrolling on its own, and under 760 px the whole page scrolls as one.

Breakpoints (window width): 1180 px rail; 1100 px spans of 3 become 6 and spans of 4, 5, 7, 8, 9 become 12; 760 px everything is one column, the sidebar becomes a strip and controls grow to 44 px. Keep the app's container queries where a page has them; use these thresholds against the page container.

## 3. Card, rows, tables

- **Card** `.og-card`: `--glass` fill, `--glass-blur`, 1 px `--glass-line`, radius 16. No shadow. Title row `.og-card-h`: minimum 48 px, padding 8 / 16 / 4; title Space Grotesk 14/20, 600; then an optional count badge; then at most one control or one text link, right-aligned. Body `.og-card-b`: padding 4 / 16 / 16, 12 px gap.
- **Needs you** is the same card with `is-needs` (amber edge and 7% amber wash). It is the only amber surface. **Hero** is the same card with `is-hero` (the violet and blue aura); only the Usage cost card uses it.
- **Tile** `.og-tile`: a choice or a small stat inside a card. `--tile` fill, 1 px `--border-subtle`, radius 12, padding 12 / 14. Selected: 1 px `--accent-hover` border plus inset ring.
- **Row** `.og-row`: minimum 44 px, padding 7 / 16, hairline `--border-subtle` above every row but the first. Left: optional leading mark, title (600, one line, ellipsis), meta (12/18 tertiary, one line). Right: status, then mono figures. Selected: `--accent-soft` fill and a 2 px accent bar.
- **Group header** `.og-group`: 12/16, 600, tertiary; optional mono total on the right.
- **Table** `.og-table`: header 12/16, 600, tertiary; cells padded 10 / 16; numbers right-aligned, JetBrains Mono 12, tabular. Wrap in `.og-scroll`.
- **Empty region:** one muted line inside the card (`.og-empty`). No icon, no second box. A card with nothing to ever show is not drawn.

## 4. Figures

| Size | Class | Spec | Use |
| --- | --- | --- | --- |
| Hero | `.og-figure` | Inter 600, 40/48, −0.02em | one per page at most (Usage cost) |
| Stat | `.og-stat-value` | Inter 600, 24/32, −0.01em | stat tiles |
| Inline | `.og-strong`, `.og-mono` | Inter 600 13/20; JetBrains Mono 12/18 tabular in rows and tables | everything else |

- Label above the value: 12/16, secondary, sentence case ("Spend this month", never "spend this month").
- Change line under the value (`.og-delta`): 12/18, tertiary, "▲ $6.10 vs the week before". The arrow gives direction; the text colour stays neutral.
- Proportional numerals on hero and stat values. `tabular-nums` only where numbers line up in a column.
- One formatter module for cost, tokens and duration (see section 8).
- Unknown cost is "Not priced" or a lower bound ("$0.84+"). Never $0.

## 5. Chart system

| # | Form | Class | Spec | Replaces |
| --- | --- | --- | --- | --- |
| 1 | Sparkline | `.og-spark` | 32 px high, 2 px line, 10% area wash, 8 px end dot with a 2 px gap ring, `--accent-text`. Only inside a stat tile or a table row. | `Sparkline` at 28 and 44 px, ProjectTile bar spark |
| 2 | Columns over time | `.og-chart` | Bars at most 24 px wide (72% of the slot if narrower), 4 px rounded top, square base, 2 px gaps, grow from one baseline. Solid hairline grid at 25% steps (`--chart-grid`), baseline `--border-default`. Y ticks left, mono 11, right-aligned, centred on their lines. X ticks mono 11; the last one ("Today") primary 600. Plot height 108, 180, 200 or 220 px. One series: `--accent`, current period `--accent-text`. Stacked: `--chart-s1` to `--chart-s5` then `--chart-other`, 2 px gap between segments. Partly priced: 135° stripe of the bar colour. | SpendPanel, UsageTrends chart, CommitsSection, RunBars |
| 3 | Ranked bars | `.og-rank` | Per row: name (600) and mono value on one line, an 8 px meter under them. One hue (`--accent`), or the series colour with a swatch before the name when the list doubles as the legend of a stacked chart beside it. Largest first. | TierDonut, the ribbon, RankedBars 10 px, `.share` bars |
| 4 | Meter | `.og-meter` | 8 px, fully rounded. Track is the fill colour at 18%. `--accent`; `--warning` from 80%; `--danger` at the limit. `is-sm` 4 px in the sidebar account row only. `is-steps` for plan progress: one segment per step, done `--success`, current `--working`. | BurnDial, PlanGauge, `.usage-bar`, `.usage-mini`, `.dash-plan-bar`, `.share-fill` |
| 5 | Activity grid | `.og-heat` | 14 columns by 6 rows, 14 px cells, 3 px gaps, radius 3. One ramp: `--accent-text` mixed into `--tile`. Today's column outlined. | ActivityMap |
| 6 | Outcome strip | `.og-marks` | 8 px marks, 3 px gap. Finished: `--success` circle. Failed: `--danger` diamond. Stopped: hollow ring. Running: `--working` circle. | `.dash-marks`, `.home-marks`, `.hb-marks`, RunBars glyphs |

Two more forms, used where a row of stat tiles would say less than a picture (owner's comment on the Usage Efficiency card, 2026-12-11: "this looks like everything other AIs do"):

| # | Form | Class | Spec | Use |
| --- | --- | --- | --- | --- |
| 7 | Run lanes | `.og-lanes` | One 28 px lane per agent on a shared time axis, drawn to scale. Lead working `--accent-text`, report working `--accent`, lead waiting a 2 px line, returned nothing a 135° hatch with a tertiary rim. Agent mark and name left of each lane; mono 11 time ticks under the lanes. Numbered pins (`.og-num`, 18 px) sit on the lane edge at the moment they describe. A one-row legend under the axis. | Usage › Efficiency; the run Usage tab; History detail |
| 8 | Distribution strip | `.og-strip` | One 8 px dot per run on a log cost axis, stacked up to four high where they collide, `--accent-text` at 50% with a rim. A 1 px primary line marks the median. Outliers take the warning colour and are named in the key. | Usage › Efficiency (cost per run) |

Efficiency is one card: the typical run as lanes on the left, a numbered key on the right. Each key line is a pin number, the value at 20/26, the measure's name in bold and one sentence; the cost line carries the distribution strip under it. The four measures are the same as today (time to first report, overlap, no result, median run); they annotate the picture instead of sitting in four boxes. The general rule: when several figures describe one thing, draw the thing and pin the figures to it; keep stat tiles for figures that stand alone.

Glass marks (owner's request, 2026-12-11: charts should be glass like the rest of the app). Every filled mark (bar, stacked segment, meter fill, mini bar, legend swatch) is drawn the same way from its colour `m`:

- Fill: a vertical gradient from `m` mixed 88% with white at the top, through `m` at 78% opacity at the middle, to `m` at 58% opacity at the base.
- Rim: 1 px inset line of `m` mixed 72% with white, so the edge stays at full strength against the surface.
- Sheen: 1 px inset highlight along the top edge, white at 50%.
- The current-period bar adds a soft outer glow of its own colour (18 px blur, pulled in 4 px).
- The plot is a shallow glass well: white at 4.5% fading to 1%, rounded 8 px at the top, a `--glass-line` highlight on its top edge. Meter tracks are white at 6% with a `--glass-line` rim.
- Sparkline lines carry a 5 px glow of their own colour. Gridlines, axes, the 2 px gaps and every colour assignment are unchanged.

Shared parts, each built once:

- **Legend** `.og-legend`: 8 px square swatch (radius 2), name, optional mono value. One row directly under the card title. Present for two or more series; a single series has none.
- **Tooltip** `.og-tip`: `--glass-strong`, radius 8, 1 px `--border-default`; date line (600), one legend line per series, mono values. Every chart uses it on hover and on keyboard focus. No `title` attributes on marks.
- **Table view:** the "Table" ghost button in a chart card's title row swaps the plot for `ChartTable`.
- **Controls:** at most one segmented control in a chart card's title row. Period and scope filters live in the context row and apply to every chart on the page.

Colour rules:

- Text never takes a series colour.
- A series colour follows the entity (project, model), not its rank, and survives filtering.
- Project identity hues (`--project-1` to `-8`) are for the project mark only, never for bars.
- State colours are for status only.
- The brand gradient is for the logo mark only; no chart or meter uses it.

## 6. Dashboard order

Every dashboard (Home, Project home for code and for engagements, Usage, History › Trends, the Usage tab inside a run) stacks the same zones in the same order. A zone a page does not need is skipped; none is reordered.

1. Context row (status sentence, filters, actions).
2. Ask box (Home and both Project homes only): the composer and its chips. On a Project home the chips show the project's defaults (team, lead model, permission mode, per-run limit) and the primary button is **Start run**: it starts a live run at once with those defaults and opens Live. A small "Run settings" button opens New run for anyone who wants to change them first. On Home the button is still "Review and start" and opens New run (the owner has not said whether Home should start directly too).
3. Attention: Needs you (6) and Working now / Running now (6). Usage puts the cost hero (8) and Plan limits (4) here.
4. Four stat tiles (3 + 3 + 3 + 3).
5. Charts: 6 + 6 or 8 + 4.
6. Lists and tables.

## 6a. Live activity: tool calls and steps as they happen

The owner's requirement (canvas comment, 2026-12-11): the person watching a run must be able to see tool calls and steps while they happen. The `Live` artboard plays a scripted run to show the intent; press Play on it. Its timer and the "Replay demo" button exist only for the demo.

On the canvas, each agent node gains one line and one bar:

- **Activity line** (`.og-node-act`, mono 11/16, one line, ellipsis): the tool name (600) and its target, for example "Edit src/routes/memos.ts". While a tool runs the tool name is `--working-text`. When it ends the line reads "Last: Edit src/app.ts" in tertiary. Waiting on a decision: "Asked: npm install …" with the label in `--warning-text`.
- **Running bar** (`.og-pulse`): 2 px, a `--working` highlight that travels left to right every 1.2 s while a tool is running; hidden otherwise. With reduced motion it is a solid 2 px line.
- The node keeps its status word and its `--working` ring while running; the reporting line into a running report turns `--working`.
- The plan strip under the chart shows "Step N of M", the step's name and the stepped meter; it advances when `plan.updated` arrives.

In the dock, Conversation is one stream, oldest at the top, pinned to the newest item while the person has not scrolled up:

| Item | Class | Spec |
| --- | --- | --- |
| Tool call | `.og-item.is-tool` | One line, 4 px under the line before it: 16 px agent mark, tool name (mono 12, 600), target (mono 12, ellipsis), and the outcome right-aligned in mono 12. While running: `--working-soft` row, "Running" with a blinking 8 px dot. When done: the result in a few words ("+6 −6", "24 passed", "445e280"). Failed: the result in `--danger-text`. Selecting the row opens its input and output (not drawn). |
| Step mark | `.og-item.is-step` | "Step 2 of 4 · Update the tests", 12/16, 600, tertiary, with a hairline to the right. One per plan step, at the moment the step starts. |
| Agent message | `.og-item.is-say` | 24 px agent mark, name (600), text. |
| Your message | `.og-item.is-user` | Right-aligned bubble, `--accent-soft`. |
| Decision | `.og-item.is-ask` | Amber-edged block in the stream where it was asked: "Needs you", the question, the command, then Allow once / For session / Deny. After the answer it stays in place as one quiet line ("You allowed this once"). |

Icons (owner's comment, 2026-12-11: the blank boxes on tool lines should be icons for the kind of thing happening). A person's message keeps the agent's mark with initials. Every action gets a 20 px icon tile (`.og-ico`) tinted with the acting agent's colour, 12 px icon inside, and the same icon without a tile leads the activity line on the agent's card:

| Kind | Icon (lucide name) | Shown for |
| --- | --- | --- |
| Read | file-text | reading a file or a diff |
| Search | search | searching the repository or files |
| Edit | pencil | changing a file |
| Run | square-terminal | a shell command |
| Merge | git-merge | merging or committing |
| Skill | book-open | loading a skill |
| Service | plug | a call to a connector or custom tool |
| Web | globe | browsing or web search |
| Hand-off | corner-down-right | a manager giving work to a report (its own line: "Orchestrator handed step 3 to Tester") |
| Step | list-checks | the step mark (no tile, tertiary) |
| Decision | circle-help | "Asked: …" on the agent's card while it waits on you |
| Watching | eye | a manager waiting on its reports |

A failed action gets a danger rim on its tile as well as the red result. Unknown tools use the Run icon. The mapping lives in one place (`activity.ts` already names activities; add the kind there) so the stream, the agent card, Home's "Working now" and the Agents tab agree.

New items slide up 8 px over 240 ms; opacity is not animated. The context row's status sentence (status word, step, elapsed, cost) updates from the same events. Everything is driven by the normalized `RunEvent`s the renderer already receives (tool start and result, `plan.updated`, decision cards); no provider-specific data is needed.

## 6b. Files: the file is the focus

The owner's requirement (canvas comment, 2026-12-11): list by default, and the file previewed on the right with viewing controls that fit its type. The `Files` artboard is interactive: click a row to switch file and toolbar.

- **Layout:** like Live. List card left (340 px, its rows scroll), viewer card right (fills the height). Under 1100 px the viewer drops below the list.
- **List row** (`button.og-row`): a 36 × 28 kind tag (`.og-ficon`, mono 9, capitals: MD, DGM, DECK, CSV, IMG, JSON), name, one meta line (kind · version · one fact). Selected row as everywhere else. The first file is selected on arrival, so the viewer is never empty.
- **Viewer header:** file name, mono meta (kind · version · who · run), then Edit, Ask the team to revise, Open. Tabs under it: Preview, Versions · n, Notes · n.
- **Toolbar** (`.og-pv-bar`): one row, view switch first, then tools, with copy and export pushed right. Controls are 28 px.
- **Stage** (`.og-pv-stage`): `--surface-0`, 1 px subtle border, radius 12, scrolls on its own.

| Type | View switch | Tools | Stage |
| --- | --- | --- | --- |
| Markdown, Word, text | Read / Source | Outline, text smaller, text larger, Find, Copy | Reading column, 72 characters wide, 14/23 |
| Diagram | Diagram / Split / Source | Zoom out, percentage, zoom in, Fit, Export | Centred drawing; a syntax error shows as an amber tile above the source with "Ask the team to fix it" |
| Deck | Slide / Grid | Previous, "Slide n of m", next, Speaker notes, Present | One 16:9 slide, thumbnail strip under it |
| CSV, Excel | Table / Raw | Filter rows, row and column count, Wrap, Copy | `.og-table` with a sticky header; sheet tabs for a workbook |
| Image, SVG | none | Zoom out, percentage, zoom in, Fit, Actual size, background Checker / Dark / Light, size and weight | Centred on a checkerboard |
| JSON, code | Tree / Raw | Expand all, Collapse all, Wrap, Copy | Mono 13/21, keys in `--accent-text` |

Existing viewers (`OutputDetail`, the `Compare*` viewers, `ReviseDialog`, diagram and slides panes) keep their behaviour; they move into this frame and take this toolbar order.

## 6c. To-dos: three ways in

The owner's requirement (canvas comment, 2026-12-11): to-dos must not be user input only; the assistant can create them.

1. **Type one.** The ask box at the top takes a line; "Add as one to-do" saves it as today.
2. **Have the assistant break a goal down.** The same box, primary button "Break it down" (sparkle icon). The assistant returns a draft list in a "Drafted for you" card: each item has a ticked checkbox, a title, one line saying why, and Edit. The card's foot has "Add N to-dos" (primary), "Draft again" and "Discard". The card header shows who drafted it and what it cost. Nothing is written to the list until the person presses Add.
3. **Take a suggestion from the team.** "Suggested by the team" (right column) lists follow-ups agents raised during runs, each with the agent, the run and its age, and Add / Dismiss.

A fourth route already exists and stays: asking in Chat or in a run ("add that to my to-dos").

Every row's meta line starts with who added it, from the stored `createdBy` and `source` ("You", "Orchestrator · from R16", "Drafted by the assistant"). The context row counts open, done this week and suggestions.

Build notes, beyond a restyle: drafting needs a one-shot assistant call that returns proposed items without saving them (a new channel, added to the type, the mutation table and the register call together, or the existing one-shot draft path if it fits); team suggestions need agents to be able to propose a to-do rather than add it. Both spend tokens, so they follow the spending rules and need the Reviewer. `docs/design/todos.md` and `docs/agent-notes/todos.md` change with it. The list still accepts writes only from the desktop surface.

## 6c-2. Schedules: drafted by the assistant, using the library

The owner's requirement (canvas comment, 2026-12-11): schedules can be created with AI, and a schedule can use any connector or skill from the library.

- **Ask box** at the top, same component as To-dos: one sentence in, "Draft schedule" (primary, sparkle icon) or "Write it myself" (opens the editor empty). "New schedule" in the context row also opens the editor.
- **"Drafted for you" card:** the assistant's proposal as editable rows: Name; When (day and time pickers, with the first run date); Runs as (one assistant in Chat, or a team run in a named project); What it does (the prompt); Uses; Limits (per-run cap, with the likely cost per run and per week). Foot: "Create schedule" (primary), "Draft again", "Discard". Nothing is scheduled until Create. This is the proposal the conversation tools already produce, shown on the page.
- **Uses:** chips for every connector and skill the schedule may use, plus "Add from library". The picker lists, in this order: Connected services, Not connected (with Connect), Your own tools, Skills; each row is Add or Added. A schedule can be saved with a service that is not connected; an amber tile says so and offers Connect, and the run asks again if it is still missing.
- **Table:** a "Uses" column shows the chips; the detail card shows them with "Add from library".

Build notes, beyond a restyle: a schedule needs its own list of connector and skill ids (a new field in `src/shared/types.ts`, stored by the schedule store, applied when the scheduled run starts for both ask and team runs); the page needs a one-shot draft call like To-dos. Connector access is a permission question, so the Reviewer checks it, and a schedule must never gain a tool its project's rules forbid. `docs/agent-notes/schedules.md` and `e2e/schedules.mjs` change with it.

## 6d. Motion when a filter changes

The owner's requirement (canvas comment, 2026-12-11): switching a filter must visibly animate. The `Usage` artboard is interactive: in Play, switch the period (7 days, 30 days, This month, Last month) or what the chart shows (Cost, Tokens, Runs).

One curve (`cubic-bezier(0.2, 0.8, 0.2, 1)`) and about half a second for everything; nothing fades out and back in, and the layout never jumps.

| What changes | How it moves |
| --- | --- |
| Segmented filter | The chosen option gets the selected background and label colour in 160 ms. Nothing slides, and the filter does not move: the summary beside it has a reserved width (`.og-sum.is-steady`, 350 px, tabular figures) so a longer or shorter date range never pushes the controls. |
| Bars | Each bar grows or shrinks to its new height in 480 ms, staggered 10 ms per bar from the left. Stacked segments re-proportion over the same 480 ms. |
| Number of bars | Days that leave the period collapse to zero width and fade (420 ms) while the remaining bars widen into the space; days that enter do the reverse. No bar is removed and redrawn. |
| Axis | Tick labels switch at once; the grid does not move. |
| Hero figure, stat values, ranked values, run count | Count from the old value to the new one over about 450 ms, easing out. Text that is not a number (period label, "vs the 7 days before") switches at once. |
| Meters and ranked bars | Width slides to the new share in 480 ms. A meter that crosses 80% changes to the warning colour over 240 ms as it moves. |
| Sparklines | Redraw left to right in 560 ms; the end dot slides to its new height. |

The app already has the pieces: `--dur-draw`, `useCountUp`, `useDrawKey`, `motion-draw-grow`, `motion-draw-wipe`. Use those, with this timing, on every dashboard (Home's week tiles, Trends, the run Usage tab) so a filter change looks the same everywhere. With reduced motion (system setting or Appearance › Motion) every value jumps to its end state. While data is being fetched, hold the previous render at reduced opacity rather than showing a skeleton.

## 6e. Team: every control

The owner asked to see every Team control the source has (canvas comment, 2026-12-11). Four artboards cover them: `Team` (the working layout), `TeamRole` (the Role panel, nothing folded), `TeamCatalog` (the Catalog panel) and `TeamMenus` (menus, popovers, dialogs, notices). Labels are the source's own; the inventory was read from `views/TeamView.tsx`, `components/team/*`, `RoleInspector.tsx`, `RoleModelPicker.tsx`, `RoleNode.tsx` and the skills, MCP and connectors sections at commit `7d48c13e`.

Where things sit:

| Area | Controls, left to right or top to bottom |
| --- | --- |
| Context row | Role and group count; Add group; Import; Theme (Org chart); Layout (Top to bottom, Left to right, Arrange automatically); Start from (dot when agent files are found); Team files chip (code projects); Add role (primary). Engagements add "Saves as you edit" and Undo. Under 800 px the buttons keep only their icons. |
| Chart | Role card: mark, name, ID, model chip (Fast, Standard, Advanced, Most capable, Inherit, or a model name, plus the connection when pinned), "Delegates to N", "up to N", a tools · connections · skills count, a warning mark when it can change files or run commands. In and out handles; drag the out handle to re-parent. Selected role: Add a report, Duplicate, Move, Remove. Zoom out, percentage, Zoom in, Fit, Tidy bottom right; minimap bottom left when the app setting is on. |
| Team assistant (under the chart, scrolls on its own, at most 46% of the column) | Ask the Architect input and Ask; For (whole team or one role) and Follow chart; Recommend tools and skills; Re-check setup; "Also search outside sources" checkbox; suggestion cards (source and kind badges, reason, access switch, Roles, Details, Show command, Apply, Dismiss); Show all; gaps; Dismissed; What I looked at; Hide recommendations; Team assistant settings. |
| Notice row (32 px, one line) | Hint with Got it, or the latest change with Undo; "+N" for waiting messages; dismiss. |
| Side panel › Role | Ten sections in this order: header with Remove; What this role does; Model (tier, exact model, Runs on, Effort, Staffing details); How many at once; Where it can work (engagements); What it can use (Tools, Tools and services, Skills); Instructions (full editor, Responsibilities); Who it can delegate to; Who it is (Name, Reports to, Color, ID); Team rules. |
| Side panel › Catalog | Skills (Ask the Skills helper, Add a skill menu, per-skill switch, Change roles, Edit, row menu, Suggestions from past runs, Evaluate skills); Tools and services (Add a connection, Connected services, Custom servers you added, Only in this project, each with switch, roles, Test or Authorize, row menu); Plugins (Add plugin folder, switch, remove). |

Section styling inside the panel: sections are separated by a hairline and a 13 px display heading (`.og-sect`), disclosures are a chevron and label with an indented body (`.og-disc`), checkboxes carry their hint on a second line (`.og-ck`). No section is a card inside the card.

In the source but not shown to people today, so not drawn: the Chart / List / Capabilities view switch and the Problems chip (later phases), "Preview final prompt" (inert), the chooser's "Ask the Team assistant" button (not wired).

## 6f. Project settings: project settings only

The owner's requirement (canvas comment, 2026-12-11): no app settings on the project Settings tab, and every project setting the source has, organised. Read from `lib/settingsMenu.ts`, `components/settings/*`, `components/limits/*`, `PermissionRulesPanel.tsx`, `connections/ProjectConnection.tsx` and the `Project` type at commit `7d48c13e`.

- The nav shows one group, the project's name, with six panes. The "App" group is gone from this tab (`AppSettingsView` no longer builds it when a project is passed). App values a project pane mentions stay as plain links (AI providers, model prices).
- The "Advanced settings" disclosures are gone. What they held moves into the pane it belongs to, so nothing is hidden two levels down.

| Pane | Cards and settings, in order | From today's |
| --- | --- | --- |
| Basics | Basics: Kind (read only), Name, Who or what it is for (engagement), Working directory with Change folder, Project brief. Engagement plan (engagement): Edit, Review in the setup interview; or Start the setup interview, Write it yourself. Context notes (engagement): Add known items to what agents receive, Open Knowledge. | Basics |
| Models | Default connection for roles (radio list, Review changes, Cancel). Role models (read only, Edit on Team). Run staffing: Staffing, Goal, Review, Ask before using a more capable model. Testing (development builds): Run on the mock adapter. | Basics › Connection; Spending limits › Advanced and "How big a run can get" |
| Permissions | How much the team asks you (three modes, then "More options" with three more). In this mode (what each action does). This folder's own agent settings (Review). Reference folders (read only). Allowed folders (read and change). Saved permission rules (Reload saved rules, New permission rule, Add rule, Examples). | Permissions |
| Spending limits | Spent this month (See where it went). Limits: Estimated-cost cap per run, One day, One month, When a limit is reached. Plan guard (subscription plans): Plan guard, Stop at a share of the five-hour window. | Spending limits; its Advanced |
| Runs | How big a run can get: Max subagent depth, Max concurrent subagents, Limit how many agents one run starts, Most agents in one run. Keeping a run going: Keep going until the plan is complete, Max automatic continues per run, Let runs message each other. Team assistant. Housekeeping: Runs to keep. | Spending limits; Permissions › Advanced |
| Branches (code) or Maintenance (engagement) | Where work happens: Isolate writers in worktrees, Review each report's changes before merge. Before anything reaches main: Main branch, Tests must pass, Test command, Keep branches of failed runs for, Finished copies on this computer. Report branches waiting (View diff, Merge into main checkout, Discard, Delete branch…, Refresh). Org chart and setup. Danger zone. | Branches / Maintenance |

Changes of behaviour this implies, each for the owner to confirm:

1. "Warn me at" leaves the project page. It writes an app setting (`spendWarnPercent`) and already says "Applies to every project"; it belongs in App settings.
2. "Keep going until the plan is complete" is always shown as a switch. Today the row appears only when it is already off, so it cannot be turned off from here.
3. Engagements get "Give each writer its own copy" as a normal switch; today the section is hidden until it is already on.
4. Five stored project fields have no control today and are drawn with a dashed "No control today" tag: the branch name pattern, what schedules do near a plan limit, the Team assistant's check interval and token budget, and skill evaluation (on or off, with its budget). Each needs its options and wording decided before it is built; the artboard's wording for these is a placeholder.
5. The run-size and staffing settings move out of Spending limits. The spend-guard rule still applies: from any surface other than the desktop app they may only be narrowed.

Hints are cut to one line. The 58-word Limits lead, the 50-word paragraph above the folder lists and the longer mode texts keep their meaning in the row hints or move to the self-help page behind "Learn more".

There is no "Delete project" in Settings today (it is on Home); none is drawn.

## 7. Page map

Test ids, behaviour and copy the artboard does not show stay as they are. Sample data on artboards (names, figures) is not content.

| Artboard | Renderer | What changes |
| --- | --- | --- |
| `Main` | `views/DashboardView.tsx`, `components/dashboard/*` | The 30 px question heading and the Briefing card merge into the context row sentence. The task box loses its helper line and "Try" row. Empty Working now / Needs you are one muted line, not two tall boxes. Your week is four stat tiles. Heatmap and Commits are two equal cards. Pick up, To-dos and Up next are three equal cards. Engagements are not listed a second time. TeamPulse and the plan gauges leave Home. |
| `Usage` | `views/UsageView.tsx`, `components/usage/*` | One Export button. Filters in the context row. Cost hero with one meter (no dial); Plan limits as ranked bars. Four stat tiles (cost is not repeated). Spend over time keeps one control; its legend is one row. Where it went is ranked bars with one select. Efficiency is four tiles. Cost by tier is ranked bars. Filter changes animate as in section 6d. |
| `Project` | `home/CodeHome.tsx`, `home/HomeDock` | Same order as Home. The ask box starts a live run with the project's defaults (section 6); the context row has no "New run" button. The mono lower-case headings and the terminal strip go: branch and commit facts become the context row sentence. Composer moves from the bottom dock to the ask box position. Four stat tiles replace the spend, health and to-do tiles. |
| `Engagement` | `home/EngagementHome.tsx` | Same order and parts as `Project`. No serif headings, no coral card; the Engagement chip in the top bar marks the kind. |
| `Trends` | `components/UsageTrends.tsx`, `history/*` | Same parts as Usage: four stat tiles, one columns chart with Y axis and tooltip, two tables with meters. One Export button. |
| `History` | `components/RunHistory.tsx`, `history/*` | Runs / Trends, search, status chips and period in the context row. One list card with day groups; detail card on the right. |
| `Inbox` | `views/InboxView.tsx`, `components/inbox/*` | List cards left (4), decision card right (8). Deny sits apart from the allow buttons. |
| `Chat`, `ToolsHelper`, `SkillsHelper` | `assistants/ChatStartPage.tsx`, `InstructionStartPage.tsx` | One start layout for all three: context sentence, composer, one or two list cards. |
| `Schedules` | `views/SchedulesView.tsx`, `components/schedules/*` | Ask box and draft card for creating a schedule with the assistant; a Uses field fed from the library (section 6c-2). One table (8) with the outcome strip and a Uses column, detail card (4). |
| `Live`, `RunAgents`, `RunPlan`, `RunUsage`, `RunFiles`, `RunKnowledge`, `RunLogs` | `views/LiveRunView.tsx`, `RunTabs`, `RunActions`, `RunDetailTabs.tsx`, `TranscriptPanel`, `UsagePanel.tsx`, `Composer`, `RunSettingsRow`, `LiveModelSwitch` | Run status, run switcher and Interrupt / End session sit in the context row. Canvas left, dock right at 448 px so all seven tabs fit without scrolling. Each tab uses rows, tiles and the chart forms above; the Usage tab is a small dashboard. The composer and its three run-setting chips stay under every tab. Decision cards are a tile with an amber edge. `Live` plays a scripted run; section 6a specifies how tool calls and steps appear on the canvas and in the stream. |
| `NewRun` | `components/NewRunPage.tsx`, `newRun/*` | Narrow page. Six setting tiles showing label and current value. |
| `Files` | `views/OutputsView.tsx`, `outputs/*` | The file's content is the page (section 6b). List is the default view and stays on the left at 340 px; the selected file fills the rest with a toolbar for its type. Grid stays as the second view. One filter row. |
| `Knowledge` | `views/KnowledgeView.tsx`, `knowledge/*` | Same list and detail layout as History. `KnowledgeChip` is replaced by `Chip`. |
| `Todos` | `views/TodosView.tsx`, `todos/*` | No longer typed-only (section 6c). An ask box that adds one to-do or has the assistant break a goal into several, a draft card to accept, team suggestions on the right, then Open and Done. Every row names who added it. |
| `Team`, `TeamRole`, `TeamCatalog`, `TeamMenus` | `views/TeamView.tsx`, `team/*`, `RoleInspector.tsx`, `RoleModelPicker.tsx`, `RoleNode.tsx` | Every existing control kept (section 6e). `TeamHeader` actions move to the context row; no second `h1`. Chart and Team assistant left, Role / Catalog panel right; each of the three regions scrolls on its own. |
| `SetGeneral` … `SetAbout` (7) | `views/AppSettingsView.tsx`, `components/settings/*` | App settings only. Nav card (3) and pane (9). Pane description is the context row sentence. Every group is a card of setting rows: label, at most one line of hint, control. Galleries are tiles in a card. |
| `PsBasics`, `PsModels`, `PsPermissions`, `PsLimits`, `PsRuns`, `PsBranches` | `views/SettingsView.tsx`, `views/AppSettingsView.tsx`, `components/settings/ProjectSettingsPanes.tsx` and the section components, `limits/*`, `PermissionRulesPanel.tsx`, `connections/ProjectConnection.tsx`, `lib/settingsMenu.ts` | Project settings only, in six panes (section 6f). Same row and card styles as app settings. |
| `NewProject` | `NewProjectDialog`, `NewProjectForm` | The comparison table becomes one line under each kind tile. |

Not drawn; same rules apply: First launch, command palette, other dialogs (`.og-dialog`), the agent focus view, the Knowledge graph and the Pocket Office and Factory Floor scenes (their chrome uses the kit; the scenes keep their own tokens).

## 8. What to build, what to delete

Build once, in `components/charts/` and `components/ui/`:

`StatTile`, `Sparkline` (restyle), `Columns`, `RankedBars`, `Meter`, `ActivityGrid`, `OutcomeStrip`, `ChartLegend`, `ChartTooltip`, `ChartTable` (exists), `Card`, `Tile`, `Row`, `PageContext` (the context row), `Status`. All charts use `niceTicks` and `formatTick` from `lib/usageCharts.ts`.

One formatter module: fold `formatUsdCompact`, `<Cost>`, `CostText`, `pageCost`, `usdText` and MonthSpend's own strings into `@shared/view/cost`.

Delete as each page lands:

- Chart code: `TierDonut`, BurnDial and `PlanGauge` (and `lib/gauge.ts` once unused), the ribbon in `RankedBars`, `lib/projectSparkline.ts`, the bar part of `RunBars`, the five dot-strip classes, `.uc-tip` and `.uc-readout` (replaced by `ChartTooltip`).
- Card styles: `.card`, `.glass` on page surfaces, `.settings-card`, `.home-tile`, `.dash-stat`, `.hero-card`, `.usage-panel`, `.usage-kpi`, `.usage-stat`, `.connector-tile`, `.settings-gallery-tile`, `.project-tile`.
- Chips and badges: the 26 `*-chip` classes and 15 pill, tag and badge one-offs become `Chip`, `Badge` or `Status`.
- Headers: `.inbox-header`, `hb-head`, `outputs-toolbar-title`, `todos-head`, `knowledge-toolbar`, `TeamHeader` title, `.home-hero-title`.
- Buttons: raw `className="btn …"` in 26 files, `.link-btn`, `home-link`, `home-mini-btn`, `text-btn`.
- Duplicated CSS in `usage-tab.css` (`.usage-grid`, `.usage-stat dd`, `.usage-table tr.current` are each defined twice) and the three table systems (`.usage-table`, `.usage-tbl` / `.uc-table`, `.history-table`) become `.og-table`.

Repeats to remove (rule 5):

- Home: "New chat" button and the "Just chat with one assistant" chip; "New project" button and the new-project tile; spend in the Briefing and in the Spend tile; two routes to Usage in Your week.
- Usage: cost in the hero and in the KPI band; the period in the hero label and the scope row; the metric switch on the KPI tiles and in the Spend panel; "Copy as CSV" and "Save CSV…".
- Project top bar: the "Project settings" button beside the Settings tab.
- History › Trends: the same CSV pair, and three segmented controls where one filter row does it.

## 9. The owner's choices

All of these were on the canvas as drawn when the owner approved it on 2026-12-11. They are settled unless the owner says otherwise.

1. Engagement pages lose the serif headings and coral card and look like every other project page.
2. The donut, the burn dial and the plan arc gauge are replaced by ranked bars and one meter.
3. Headline numbers move from Space Grotesk and mono to Inter everywhere.
4. Project home's composer moves from the bottom dock to the top, matching Home.
5. TeamPulse and the plan gauges leave Home (the team is on the Team tab; plan limits are on Usage and in the sidebar account row).
6. The "Project settings" button in the project top bar is removed (the Settings tab stays).
7. Home's Customise becomes one ghost button in the context row; sections keep their reorder and hide behaviour.
8. The run dock grows to 448 px so its seven tabs fit.

Decided by the owner in a canvas comment on 2026-12-11, recorded here because it changes a documented rule: on a Project home, Start run starts the run at once with the project's defaults instead of opening New run. `CLAUDE.md` ("UI overhaul renderer") says an action that spends opens New run or asks. The build must keep the spend guards in force for this path: the project's per-run limit, the daily and monthly caps, the key-repeat guard on Ctrl + Enter, and a refusal with a visible reason when a cap is already spent. `CLAUDE.md`, `docs/agent-notes/renderer.md` and `e2e/run-start.mjs` need updating in the same change, and the change needs the Reviewer because it can raise spend.


Added during the canvas review on 2026-12-11:

9. The Inbox is renamed "Needs you" (ids stay). Alternatives offered: "Requests", "Team messages".
10. The Team assistant's free quick check is the default; the AI review is opt-in.
11. Week on the Usage page means the last 7 days, not Monday to today.
12. On the run canvas, the view stops re-fitting once the user has moved or zoomed it (today it always re-fits).
13. Chat loses its Live / History / To-dos tabs: History is "All chats", To-dos is a top bar button.
14. In the Team role panel, Remove moves from a red button to the ⋯ menu.

## 10. Tokens

Interface colours keep their values. The chart series change, at the owner's request on 2026-12-11 ("colors need to go with app theme"): the lilac, blue, mint, brown and pink set is replaced by the theme's own family.

| Token | Hue | Dark | Light |
| --- | --- | --- | --- |
| `--chart-s1` | violet | `#9388ff` | `#6353c5` |
| `--chart-s2` | blue | `#0267c7` | `#56a0fc` |
| `--chart-s3` | cyan | `#05acd1` | `#0388a5` |
| `--chart-s4` | pink | `#c04688` | `#971c65` |
| `--chart-s5` | teal | `#1bb2ab` | `#04a19b` |
| `--chart-other` | grey | `#5e687d` | `#8890a4` (unchanged) |

Assigned in this order and never cycled; a sixth series folds into Other. Both sets pass a palette checker on the app's surfaces (`#161a26` dark, `#fafbfd` light): lightness band, chroma, 3:1 contrast, and separation between neighbours for colour-blind readers (worst pair 10.1 dark, 12.2 light, against a target of 8). `tokens.test.ts` and the measured-contrast comments in `tokens.css` need updating with these values.

Two additions: `--tile` (`rgb(255 255 255 / 0.045)` dark, `rgb(255 255 255 / 0.7)` light) for tiles and controls on glass, and `--chart-gap` (the 2 px ring colour around a sparkline dot; `#12151f` dark, `#fafbfd` light). `--font-serif`, `--eng*`, `--aura-*` outside the one hero, `--gradient-ui` and `--brand-ui-*` are unused after the build if section 9 is accepted.

## 11. Build order and done

1. Primitives and chart parts, with unit tests; no page changes.
2. Shell: top bar and context row.
3. Dashboards together, so they never disagree: Home, Usage, both Project homes, Trends, the run Usage tab.
4. One PR per remaining page: Settings panes, History, Files, Knowledge, To-dos, Schedules, Inbox, the three assistant start pages, New run, Team, Live.
5. Delete the retired CSS and components in the PR that removes their last use.

A page is done when: it uses no page-specific card, chip, button, header, figure or chart style; it matches its artboard at 1440 px and at 760 px in dark and light; `npm run typecheck`, the unit suite and that page's e2e script pass with selectors updated in the same change; nothing appears twice on the page.

## 12. Known limits

- The designs were checked as static HTML against `orgai.css` at 1440 px and at phone width, in dark and light. They have not been built in the app, and hover, focus order and screen-reader output were not tested.
- The new chart series colours were checked by script, not yet seen by the owner in the built app. Series 3 (cyan) is close in hue to the Running state colour; it differs in value and is never used as a status mark.
- Setting labels on the artboards are shortened from the app's. Where an artboard label differs from the code and this file does not list a rename, the code's label wins.
- The current-state audit behind sections 7 and 8 was read from the source at commit `7d48c13e` and from screenshots of a build seeded with review data.

## 13. Changes from the owner's canvas review (2026-12-11)

Each item was asked for in a comment on the canvas and is drawn on the board named. Where a rule here differs from an earlier section, this section wins. CSS section numbers refer to `orgai.css`.

### 13.1 Everywhere

| Change | Rule | Classes (css section) | Board |
| --- | --- | --- | --- |
| Back and Forward | Two ghost icon buttons at the left end of every top bar, before the title. Forward is disabled when there is nothing ahead. They step through visited places (page, project tab, selected run). Keys: Alt+Left, Alt+Right, mouse back and forward. | `.og-hist` (19) | every page |
| Sidebar groups | Projects split into two groups, each with its own heading and + button: **Code projects**, then **Engagements**. Open sessions nest under their project (`.og-sub`), one line each with a status dot. | `.og-nav`, `.og-sub` (19) | every page |
| Drag to reorder | A grip shows at a project row's left edge on hover. Drag anywhere on the row: the row lifts, an insertion line shows the target, other rows slide (160 ms). A project stays in its own group. Its sessions move with it. Alt+Up / Alt+Down moves the focused project; Escape cancels a drag. Order is saved per group. | `.og-grip`, `.og-dropline`, `og-drag-*` keyframes (27) | `SidebarDrag` |
| Session tabs | A run view starts with one tab per open session in the project (status dot, run number, short title, close) and a + tab. The right end sums them up. | `.og-runtabs`, `.og-runtab` (19) | all run boards |
| Chat boxes: one focus highlight | Focusing a chat box highlights the box (`:focus-within` border) and nothing else. The field inside draws no ring. Applies to every `.og-composer`, `.og-chat-in` and `.og-askbar`. Other inputs keep the standard focus ring. | (26) | all |
| Selectors | A setting with a short list is a selector: a button showing label and current value that opens a menu of options, each with a name, one line of explanation and a tick on the current one. Opens downward, or upward when it sits at the bottom of the screen (`.og-setbar.is-up`). Choosing applies at once and closes the menu. Menus are near-opaque (95% surface). | `.og-sel`, `.og-pop`, `.og-opt`, `.og-setbar` (21) | `NewRun`, `Chat`, `RunPlan` |
| Glass marks, second pass | Bars, stacked segments, meters, lanes and legend swatches are see-through: fill from about 58% alpha at the top to 18% at the base, a 1 px bright rim, a top sheen and `backdrop-filter: blur(3px)`. | (18, 20) | `Usage` |

### 13.2 Pages

**Needs you (was Inbox).** File and ids stay `Inbox`; the user-facing name, sidebar label and top bar title are "Needs you" with a bell icon. Layout is a message client (`.og-live.is-mail`, css 23): a message list on the left (`.og-msg`: sender avatar, sender, project, age, subject, one-line preview, state tag) and the open message on the right (`.og-mailpane`: header, body written as a message from the agent, any command or attachment, reply bar `.og-reply` fixed at the bottom). States: `is-answer` (amber square marker, waiting on the user), `is-unread` (violet dot), `is-done` (quiet, shows what was chosen). Reply bars: a permission offers Allow once / Allow for this session / Always allow in this project, with Deny set apart at the right; a question offers the suggested answer as the primary button, the other options, and a free-text field; a finished or stopped run offers Open the files / Try again / Open the run and Mark as read. Answering selects the next message that is waiting. The filter is one "Show" selector (All, To answer, To read, Answered, with counts) in the context row, with the search field next to it and the project filter after it. The Inbox `KeyGuard` behaviour is unchanged.

**Chat, Tools helper, Skills helper.** One screen that never switches (`.og-chat`, css 24). No project tabs, no session tabs, no org chart, no side panel. The chat box is fixed at the bottom with three selectors: Model, Permissions, Effort. A new screen shows a greeting and the recent chats in the middle; the helpers show a strip of connected services or skills above their recent sessions. Opening a recent chat or sending a message replaces the middle with the conversation, in place, with a "‹ Chats" link back; the sidebar, top bar and chat box do not move. Tool calls show as single lines using the live-activity icons (6a). Send becomes Stop while the assistant works. History is "All chats" on the list; Chat's to-do list is a button at the top right.

**New run.** The settings panel is replaced by a banner of selectors attached to the task box (`.og-setbar`): Model, Effort, Permissions, Planning, Goal, Spending limit, and Reset. The model menu groups by connection, shows the exact model id and has a search field. "Who will work on it" is one line under the box with the likely cost and time.

**Project home.** The start box ends with two buttons: **Start run** (primary; starts at once with the project defaults) and **Configure run** (opens New run). See the note in section 9.

**Usage.** Period filter is Today, Week (last 7 days), Month (month to date, the default) and Last month. The filter row never moves: the summary has a reserved width (`.og-sum.is-steady`) and the chosen option shows the selected background without changing weight, so no control changes size when the period changes. This holds for every segmented control (`.og-seg`): selected is background, outline and text colour, never bold. Today draws the chart by the hour. The Efficiency card is a container (`.og-eff-wrap`): two columns when wide, the key under the timeline below about 700 px of card width, lane names hidden below 560 px.

**Schedules.** Draft schedule runs a visible four-step progress card (`.og-psteps`, css 22), then shows the draft as one sentence with the changeable parts as inline buttons (`.og-sent`, `.og-inl`), three facts (next runs, uses, cost), a warning when something it needs is not connected, and the exact instructions under a disclosure. Create adds a row tagged New and shows an Undo notice. **Add from library** opens a pop-up (`.og-overlay`, `.og-modal`) listing Services, Your own tools and Skills as tiles with Add / Added, a group list on the left, search and a "Connected only" filter.

**Team.** The Team assistant on the page is one slim bar (`.og-tray.is-slim`, `.og-askbar`, css 25): the "Ask the Architect to change the team" field with Ask, a **Suggestions** button with the count waiting, and the settings icon. "Recommend tools and skills" and "Re-check setup" are merged: in the code both fill the same list (`capabilitiesApi.recommend` uses the AI, `capabilitiesApi.review` is a free check). Suggestions opens a pop-up with one options row (For, Quick check or AI review, Also look outside your library, Check again), a four-step progress state with Cancel, the suggestions as an accordion (`.og-sug`: why, exact command with a "Runs code on this computer" tag, roles, access, Apply, Dismiss; Applied and Dismissed rows keep Undo, and Finish setup when a sign-in is still needed), and a side column with Gaps, What was checked and Dismissed. Quick check is the default; this needs the owner's yes (section 9).

**Team role panel.** A header (colour mark, name, reports to, a ⋯ menu with Duplicate / Move / Remove), four tabs (About, Model, Access, Teamwork) and a Saved / Undo footer (`.og-rhead`, `.og-rpane`, `.og-trow`, css 33). Control rule: on or off is a switch; two to five exclusive options are a segmented row; the model tier is four cards (`.og-tier-card`) with the model and a relative cost mark; a small number is a stepper (`.og-stepper`); a long list is a selector. Anything that lets the role change things carries a "Changes things" tag. Every control listed in 6e is still present; the sheet `TeamRole` shows the four tabs side by side.

**Knowledge.** The list is a 320 px column; the details take the rest (`.og-live.is-know`, css 29): kind, title, full text, four facts, "Linked to" rows that name the relationship and say Recorded or Inferred, History. The graph (`KnowledgeGraph`) draws items as round nodes (`.og-gdot`, css 31) coloured by kind with the chart palette (people s2, organisations s1, decisions s5, risks s4, notes s3) and sized by link count; only well-connected nodes carry a label. Hover shows a summary card (`.og-gtip`); click opens the full record in the same details panel, rings the node, colours its links and fades the rest. Recorded links are solid, inferred links dashed. The drawing's layout is hand-placed; the build keeps the app's own graph layout and applies these marks.

**AI providers.** Each provider is a tile: mark, name, status, one line, and a **Settings** button; a provider that is not connected also has **Connect**. Settings opens that provider's pop-up (`.og-pp`, css 36). The settings no longer expand inside the card: the bodies of `ConnectionCard` and `ProxyCard` move into the dialog with the same fields and the same calls. One layout for every provider: a header (mark, name, status, close), a left column for how it connects, a right column for which models it gives, a footer. The body scrolls; header and footer stay. Below 860 px the columns stack.

| Provider | Left column | Footer |
| --- | --- | --- |
| Claude | **Sign-in**: Claude Code login or API key (an environment variable name; switching to a key asks first). **Plan limits**: two meters with a link to Usage. **New projects**: the default badge and Back to automatic. | Done |
| OpenAI Codex | **Sign-in**: ChatGPT sign-in (Browser, or Device code with the address, the code and Cancel) or API key. **New projects**: Use OpenAI Codex instead. | Done |
| Proxy | **Address**: name, proxy base URL, optional OpenAI base URL, optional models endpoint. **Key**: saved state with Replace and Delete key; the Use LiteLLM reporting switch. **Last test**: three checks while it runs, four results after. | Remove proxy (off while a project uses it), Close, Test and connect |

The right column is the same everywhere. **Model for each tier**: four rows, each a selector; "Auto" in the selector marks a tier the app chose, and picking a model fixes it. **Models**: count, when it was updated, Refresh, search, and on a proxy a family filter. A proxy shows "No models yet" there until a test passes, and **Used by** names the projects on it. "Use LiteLLM reporting" left the Costs card because it is set per proxy. Plan limits in the Claude pop-up is new: it repeats two figures from Usage.

### 13.3 The run view

| Change | Rule | Classes (css section) | Board |
| --- | --- | --- | --- |
| Agents appear when started | A run starts with the lead alone. An agent's card pops in (scale from 0.88, 260 ms) when it is first given work and its line draws to it (320 ms). A working agent's line takes the working colour and carries a small moving dot. Reduced motion and Pause motion show end states with no dot. | `.og-tree.is-spawn`, `.og-vflow`, `og-pop`, `og-grow-*` (30) | `Live` |
| Volume | Above about eight agents the chart grows down, not sideways: leads sit in one row under the lead agent and each lead's reports stack in a column under it (`.og-vcol`, `.og-vstack`, `.og-vrow`). Cards are compact: role mark, name, one line for the current action. A lead shows a tally ("2 of 5 working"). An agent that needs the user is amber and so is its lead. Finished reports go quiet with a tick; three or more under one lead fold into "+ N finished", which unfolds on click. Counts of agents, working and waiting sit in the canvas toolbar. Not drawn: more than about six leads in a row. | (30) | `LiveVolume` |
| Pan and zoom | As the app does today (React Flow defaults in `LiveRunView.tsx`): drag empty space to pan, wheel or pinch to zoom about the pointer, range 30% to 200%, Fit never above 100%, + and - keys step the zoom, agents do not drag, click selects, double-click opens the one-agent view, click empty space deselects. The toolbar holds zoom out, the zoom percentage, zoom in and Fit; a minimap sits top right. Toolbar zooms ease over 150 ms; drag and wheel do not tween. Proposed change, needs the owner's yes: once the user has moved or zoomed, new agents do not re-fit the view until Fit is pressed (today it always re-fits). | `.og-stage`, `.og-pan`, `.og-zoomgrp` (32) | `Live`, `LiveVolume` |
| Resizable side panel | A drag handle sits in the gap between the chart and the side panel. Rest: a small grey grip. Hover and drag: taller, violet, with a full-height line. Width 360 to 720 px, default 448. Double-click resets. Left and Right arrows resize when the handle has focus. Remembered per window. Hidden when the panel drops under the chart. This replaces the fixed 448 px of decision 8. | `.og-live.has-split`, `.og-resizer` (28) | all run boards |
| Side panel message box | Three compact selectors (icon plus current value: Model, Effort, Permissions) and an icon Send button on one row; menus open upward and the last one aligns right. Long values shorten with an ellipsis before anything wraps. | `.og-setbar.is-dock`, `.og-sel.is-compact` (28) | `RunPlan`, `RunAgents` |
| Usage tab | Uses the Usage page's parts at panel width: the tinted cost figure with a meter against the run limit, three figures with sparklines, stacked glass bars every 30 seconds coloured by agent, ranked bars by agent, the lane picture of who worked when, and the lower-bound note. | `.og-tile.is-hero`, `.og-lanes` (28, 14) | `RunUsage` |

### 13.4 Boards added or renamed

`SidebarDrag` (sidebar groups and drag), `TeamAssistant` (suggestions pop-up), `KnowledgeGraph`, `LiveVolume` (many agents). `Inbox` is titled "Needs you (was Inbox)". `Knowledge` is titled "Knowledge · List". `TeamRole` now shows the four tabs. `SetProvidersClaude`, `SetProvidersOpenAI` and `SetProvidersProxy` show the three provider pop-ups open; the proxy one plays its test.

### 13.5 Prototype limits on the canvas

Boards marked "plays" run a scripted loop. Clicks, drag to resize, drag to pan and wheel zoom are wired in Play but were only tested outside the canvas. Selectors on static boards are drawn open and do not respond. Data on every board is invented for the drawing.

## 14. Motion

The app already has a motion system. The design uses it as it is and adds no token and no keyframe: `styles/tokens.css` (Motion section), `styles/motion.css`, `docs/design/motion.md`, and the hooks `lib/useArrival.ts`, `lib/useExitPresence.ts`, `lib/usePageArrival.ts`, `lib/useCountUp.ts`. Section 34 of `orgai.css` is a copy of those tokens and recipes so the boards can play them. Where this section and `docs/design/motion.md` disagree, `motion.md` wins, except for the items in 14.3.

Boards: `Motion` plays every token and recipe on a loop. `MotionMap` is the table in 14.4. Every page board plays its own cues on a loop, with a dashed "Motion playing" pill in the top bar that pauses it. The pill and the loops are canvas helpers, not part of the app.

### 14.1 Rules (from `motion.md`, unchanged)

1. Motion explains a change of state or shows that something is alive. It never decorates.
2. Entries take 160 ms (small) or 260 ms (large), exits 100 ms, presses 50 to 100 ms. Only draw (480 ms) and the two loops are longer.
3. Enter slower than exit. Entering uses `--ease-out`, leaving `--ease-in`, moving `--ease-in-out`.
4. `transform` and `opacity` only, plus disclosure height and the sidebar column.
5. Entries start close to the end: 4 or 8 px, scale from 0.96, never from 0.
6. Only arrivals animate. A page that opens is at rest. The exception is a dashboard staging its data once (`usePageArrival`).
7. No motion blocks input, delays focus or carries a state alone.
8. Focus rings, selection, pressed, drag, resize, pan and zoom are instant.
9. One live-cue rate, `--dur-pulse`. The second permitted loop is the signal dot at `--dur-signal`.
10. Reduce motion (the OS setting and the app's own) sets every distance to 0 and every duration to 0.01 ms; loops do not run.

### 14.2 Recipes and where the design uses them

| Recipe | What it is | Used for |
| --- | --- | --- |
| `motion-view` | fade plus 4 px rise, 160 ms | the body of a page, tab, settings pane, panel tab, file viewer, opened message, details panel |
| `motion-enter` | fade plus 4 px rise, 160 ms, stagger 30 ms up to six | a row, log line, notice or list item that arrives while you look |
| `motion-enter-lg`, `-xl` | fade plus 8 or 12 px rise, 260 ms | a card that arrives: a draft, a decision in the run |
| `motion-pop` | fade plus scale from 0.96, 160 ms, origin at the trigger | menus, selectors, hover cards, a new agent on the chart |
| dialog | `motion-pop` with an 8 px rise; backdrop opacity | New project, library pop-up, Team suggestions, confirms |
| `motion-exit` then `motion-collapse` | fade 100 ms, then height 160 ms | something the user dismissed, answered, merged or ticked off |
| `motion-collapse` | grid rows 0fr to 1fr, 160 ms | suggestion accordion, folded finished reports, disclosures |
| `motion-ping`, `motion-ring` | one scale bump on a badge; one accent ring on the arrival | a count that rises; the row or card that caused it |
| `motion-draw-grow`, `-wipe`, `-line`, count-up | 480 ms, once | charts and figures on a dashboard's arrival and after a filter change; a new reporting line |
| `motion-arrive-band` | 8 px rise, 260 ms, stagger up to six | cards of Home, Usage, Project home, Engagement home, Trends on arrival |
| slide | `transform`, 260 ms, `--ease-in-out` | tab underline, run tab bar |
| press, `motion-lift` | scale 0.98 in 50 ms; tiles rise 2 px on hover | every button; clickable tiles and tier cards |
| switch, tick | thumb `translateX` 160 ms `--ease-spring`; tick scale 100 ms | every switch and checkbox |
| `motion-pulse`, `motion-breathe` | ring from the dot; opacity to 45%, both 1800 ms | working marks; waiting-on-you marks |
| signal, `motion-sheen` | dot along a line, band over a bar, 2400 ms linear | a reporting line carrying work; a working progress bar |

### 14.3 Choices that differ from `motion.md`

1. Settled by the owner on 2026-12-11: segmented controls do not slide. The chosen option changes colour and stays put, as `motion.md` 3.16 says. Nothing to build here.
2. Waiting-on-you marks breathe. `motion.md` 3.18 says a waiting state is static; `styles/motion.css` ships `motion-breathe` for it. The design follows the stylesheet.
3. On the run chart a new reporting line draws to its agent (`motion-draw-line`, 480 ms). `motion.md` 3.12 fades new edges instead. The owner asked for lines that animate.
4. On the Usage board the bars change height when the period changes. In the build use `motion-draw-grow` and `useCountUp` as the Usage page does today; the board animates height only because it is a static mock.

### 14.4 Page by page

**On every page**

| What moves | How | Recipe |
| --- | --- | --- |
| Going to another page or tab | the new body fades in with a 4 px rise; nothing leaves first | `motion-view` |
| Tab underline | slides to the tab you picked | `slide 260 ms` |
| Hover and press | colours change in 50 ms; buttons press to 98%; tiles lift 2 px | `press`, `motion-lift` |
| Menus and selectors | scale from 96% at the trigger; leave by fading | `motion-pop` |
| Dialogs and pop-ups | rise 8 px and scale from 96%; the backdrop fades | `dialog` |
| “Needs you” badge | pings once when the count rises, never when it falls | `motion-ping` |
| Working and waiting marks | working pulses, waiting breathes, one shared rate | `motion-pulse`, `motion-breathe` |
| Sidebar collapse | the column narrows; labels fade | `width 260 ms` |
| Drag a project to reorder | the row follows the pointer; neighbours slide | `slide 160 ms` |
| Focus ring, selection, drag, resize, pan | instant | `none` |

**Home**

| What moves | How | Recipe |
| --- | --- | --- |
| Page | cards rise in reading order, at most six steps; sparklines, bars and meters draw once | `motion-arrive-band`, `motion-draw-*` |
| New request | the row rises in with one accent ring; the count and the sidebar badge ping | `motion-enter`, `motion-ring`, `motion-ping` |
| Answered request | fades out, the rows below close up | `motion-exit`, `motion-collapse` |
| Running step | the step marker moves on | `colour`, `260 ms` |
| Working and waiting marks | working dots pulse; waiting marks breathe | `motion-pulse`, `motion-breathe` |

**Usage**

| What moves | How | Recipe |
| --- | --- | --- |
| Page | cards rise in reading order; charts draw; figures count up | `motion-arrive-band`, `motion-draw-*` |
| Switch period | the chosen option changes colour and the row stays where it is; bars regrow; figures count to the new values; sparklines wipe | `colour 160 ms`, `motion-draw-*` |
| Cost, Tokens or Runs | the chart redraws; axis labels swap at once | `motion-draw-grow` |

**Project home**

| What moves | How | Recipe |
| --- | --- | --- |
| Page | cards rise in reading order; charts draw once | `motion-arrive-band`, `motion-draw-*` |
| New request | row rises in with a ring; the card count, the top bar chip and the sidebar badge update together | `motion-enter`, `motion-ring`, `motion-ping` |
| Start run | the button presses, then the Live view fades in | `press`, `motion-view` |
| Running step | the step marker moves on | `colour`, `260 ms` |

**Engagement home**

| What moves | How | Recipe |
| --- | --- | --- |
| Page | cards rise in reading order; charts draw once | `motion-arrive-band`, `motion-draw-*` |
| New question | row rises in with a ring; the count pings | `motion-enter`, `motion-ring`, `motion-ping` |
| Answered | fades out, rows close up | `motion-exit`, `motion-collapse` |

**History · Trends**

| What moves | How | Recipe |
| --- | --- | --- |
| Page | cards rise in reading order; bars grow from the baseline and lines wipe in once | `motion-arrive-band`, `motion-draw-*` |
| Period or view switch | the selected segment fades across; every chart redraws | `selection 100 ms`, `motion-draw-*` |
| Hover a bar | the column highlights at once; the read-out fades in | `instant`, `motion-fade` |

**Needs you**

| What moves | How | Recipe |
| --- | --- | --- |
| Open a message | the message fades in with a 4 px rise; the list highlight is instant | `motion-view` |
| Answer | the reply bar swaps to your answer; the next waiting message opens | `motion-view` |
| New message | its row rises in with one ring; the badge pings | `motion-enter`, `motion-ring`, `motion-ping` |
| Show menu | pops from its button | `motion-pop` |

**Chat, Tools helper, Skills helper**

| What moves | How | Recipe |
| --- | --- | --- |
| Send | your message rises in; the middle becomes the conversation in place | `motion-enter-lg`, `motion-view` |
| Tool calls and reply | each line rises in as it arrives; streamed text itself never animates | `motion-enter at 80 ms` |
| Back to chats | the list fades in with the new chat at the top | `motion-view`, `motion-enter` |
| Selectors | pop upward from the chat box | `motion-pop` |

**Schedules**

| What moves | How | Recipe |
| --- | --- | --- |
| Draft schedule | the progress card rises in; its steps tick one by one | `motion-enter-lg` |
| Draft ready | the draft card rises in | `motion-enter-lg` |
| Create | the new row rises in; the notice comes and goes | `motion-enter`, `motion-exit` |
| Add from library | the pop-up rises and scales in; the backdrop fades | `dialog` |

**New project**

| What moves | How | Recipe |
| --- | --- | --- |
| Dialog | rises 8 px and scales from 96% as the backdrop fades in; leaves by fading in 100 ms | `dialog` |
| Kind of project | the selected outline fades across; fields that differ open and close by height | `selection 100 ms`, `motion-collapse` |
| Clone progress | the bar fills; the status text changes in place | `width 260 ms` |

**New run**

| What moves | How | Recipe |
| --- | --- | --- |
| Selectors | one menu at a time pops from its selector; the chevron turns | `motion-pop` |
| Start run | the button presses, then the Live view fades in | `press`, `motion-view` |

**History · Runs**

| What moves | How | Recipe |
| --- | --- | --- |
| Tab | the body fades in with a 4 px rise | `motion-view` |
| New run | its row rises in at the top; the count in the status line changes | `motion-enter` |
| Run finishes | the status word and colour swap at once; the pulse stops | `instant` |
| Select a run | selection is instant; the detail card fades in | `motion-view` |
| Sessions under a run | open and close by height | `motion-collapse` |

**Files**

| What moves | How | Recipe |
| --- | --- | --- |
| Pick a file | the viewer fades in with a 4 px rise; list selection is instant | `motion-view` |
| Zoom, next slide, scroll | direct, no transition | `none` |

**Knowledge**

| What moves | How | Recipe |
| --- | --- | --- |
| Pick an item | the details fade in | `motion-view` |
| List or Graph | the new view fades in | `motion-view` |
| Graph: select a node | its links recolour and the rest dims | `opacity 160 ms` |
| Graph: hover a node | a summary card pops | `motion-pop` |
| Item recorded | its row rises in | `motion-enter` |

**To-dos**

| What moves | How | Recipe |
| --- | --- | --- |
| Tab | the body fades in | `motion-view` |
| Drafted items | arrive together, staggered 30 ms each, at most six | `motion-enter with stagger` |
| Tick an item | the tick scales in, the title strikes through | `checkbox 100 ms` |
| Done | the row fades out of Open and rises into Done; both counts change | `motion-exit`, `motion-enter` |

**Team**

| What moves | How | Recipe |
| --- | --- | --- |
| Role panel tabs | the tab body fades in | `motion-view` |
| Pick a model tier | the outline fades from one card to the other | `selection 100 ms` |
| Suggestions | the pop-up rises in; a suggestion opens by height; Apply turns its row green in place | `dialog`, `motion-collapse` |
| Chart | a new role pops in; roles glide when the layout changes | `motion-pop`, `glide 260 ms` |

**Live · Conversation**

| What moves | How | Recipe |
| --- | --- | --- |
| Feed | each message, step and tool call rises in as it happens | `motion-enter` |
| Agent starts | its card pops in and its line draws to it | `motion-pop`, `motion-draw-line` |
| Working | the card pulses, its line carries a signal dot, the bar sheens | `motion-pulse`, `signal`, `motion-sheen` |
| Needs you | the request rises in with one ring; the agent turns amber and breathes | `motion-enter-xl`, `motion-ring`, `motion-breathe` |
| Zoom buttons | the chart eases to the new zoom; drag and wheel do not | `transform 160 ms` |

**Live · Many agents**

| What moves | How | Recipe |
| --- | --- | --- |
| New lead or report | pops in; its line draws; a batch never staggers past six | `motion-pop`, `motion-draw-line` |
| Finished reports | go quiet at once; three or more fold into a count by height | `motion-collapse` |
| Agents list | rows rise in as agents start; order changes are instant | `motion-enter` |

**Live · Agents**

| What moves | How | Recipe |
| --- | --- | --- |
| Tab | the panel body fades in | `motion-view` |
| New agent | its row rises in; on the chart its card pops in and its line draws | `motion-enter`, `motion-pop`, `motion-draw-line` |
| Agent starts work | status swaps at once; its dot starts to pulse | `instant`, `motion-pulse` |

**Live · Plan**

| What moves | How | Recipe |
| --- | --- | --- |
| Tab | the panel body fades in | `motion-view` |
| Step finishes | its marker fills, the next one lights; the status words swap at once | `colour 260 ms`, `instant` |
| Current step | the highlight moves to the next row | `selection 100 ms` |
| Plan strip | follows the same step, under the chart | `colour 260 ms` |

**Live · Usage**

| What moves | How | Recipe |
| --- | --- | --- |
| Tab | the panel body fades in | `motion-view` |
| New usage arrives | bars grow from the baseline, the line wipes in, the meter fills | `motion-draw-*` |
| Figures | count to the new value | `count-up`, `480 ms` |
| Cost or Tokens | the selected segment fades across; the chart redraws | `selection 100 ms`, `motion-draw-*` |

**Live · Files**

| What moves | How | Recipe |
| --- | --- | --- |
| Tab | the panel body fades in | `motion-view` |
| File changed | its row rises in; the count changes | `motion-enter` |

**Live · Knowledge**

| What moves | How | Recipe |
| --- | --- | --- |
| Tab | the panel body fades in | `motion-view` |
| Item recorded | its row rises in; the count changes | `motion-enter` |

**Live · Logs**

| What moves | How | Recipe |
| --- | --- | --- |
| Tab | the panel body fades in | `motion-view` |
| New line | rises in at the end while you are following; a burst of more than six does not animate | `motion-enter at 80 ms` |

**Settings · General, Appearance**

| What moves | How | Recipe |
| --- | --- | --- |
| Pane body | fades in with a 4 px rise when you pick a pane | `motion-view` |
| Switch | thumb slides with a small overshoot; the track changes colour | `switch` |
| “Saved” | rises in beside the search, fades out after two seconds | `motion-enter`, `motion-exit` |

**Settings · AI providers**

| What moves | How | Recipe |
| --- | --- | --- |
| Pane body | fades in with a 4 px rise when you pick the pane | `motion-view` |
| Connect | the button presses; the status turns to “Connecting” and its dot pulses | `press`, `motion-pulse` |
| Connected | the status swaps at once, the tile gets one accent ring, “Saved” comes and goes | `instant`, `motion-ring` |
| Provider tiles | lift 2 px on hover | `motion-lift` |
| Switch | thumb slides with a small overshoot | `switch` |
| Provider pop-up | Settings opens it: rises 8 px and scales from 96% as the backdrop fades in; leaves by fading in 100 ms | `dialog` |
| Sign-in choice | the fields for the other way to sign in swap at once; nothing slides | `instant` |
| Proxy test | each check pulses while it runs, then turns to a tick; the results fade in and the models rise in | `motion-pulse`, `motion-fade`, `motion-enter` |

**Settings · Tools and services**

| What moves | How | Recipe |
| --- | --- | --- |
| Pane body | fades in when you pick the pane | `motion-view` |
| Tool added | its row rises in with a ring; “Saved” comes and goes | `motion-enter`, `motion-ring` |
| Service tiles | lift 2 px on hover | `motion-lift` |
| Connect dialog | rises 8 px and scales from 96%; the backdrop fades | `dialog` |

**Settings · Skills**

| What moves | How | Recipe |
| --- | --- | --- |
| Pane body | fades in when you pick the pane | `motion-view` |
| Skill saved | its row rises in with a ring; the count changes | `motion-enter`, `motion-ring` |

**Settings · Templates**

| What moves | How | Recipe |
| --- | --- | --- |
| Pane body | fades in when you pick the pane | `motion-view` |
| Template saved | its tile rises in with a ring | `motion-enter`, `motion-ring` |
| Tiles | lift 2 px on hover | `motion-lift` |

**Settings · About and updates**

| What moves | How | Recipe |
| --- | --- | --- |
| Pane body | fades in when you pick the pane | `motion-view` |
| Check now | the button presses; the status line text changes in place | `press`, `instant` |
| Switch | thumb slides with a small overshoot | `switch` |

**Project settings · Basics, Models, Runs**

| What moves | How | Recipe |
| --- | --- | --- |
| Pane body | fades in with a 4 px rise when you pick a pane | `motion-view` |
| Switch | thumb slides with a small overshoot; the track changes colour | `switch` |
| “Saved” | rises in beside the search, fades out after two seconds | `motion-enter`, `motion-exit` |

**Project settings · Permissions**

| What moves | How | Recipe |
| --- | --- | --- |
| Pane body | fades in when you pick the pane | `motion-view` |
| Pick a mode | the selected outline fades from one tile to the other | `selection 100 ms` |
| A mode that asks less | the confirm dialog rises in before anything changes | `dialog` |
| Rule removed | the row fades out and the list closes up | `motion-exit`, `motion-collapse` |

**Project settings · Spending limits**

| What moves | How | Recipe |
| --- | --- | --- |
| Pane body | fades in when you pick the pane | `motion-view` |
| Limit changed | the meter fills to its new share; “Saved” comes and goes | `motion-draw-grow` |
| Near the limit | the meter turns amber at once; nothing blinks | `instant` |

**Project settings · Branches**

| What moves | How | Recipe |
| --- | --- | --- |
| Pane body | fades in when you pick the pane | `motion-view` |
| Branch merged | its row fades out and the list closes up; the count changes | `motion-exit`, `motion-collapse` |
| Danger zone | a confirm dialog always comes first | `dialog` |

### 14.5 Building it

- Use the existing recipes and hooks. Do not add keyframes or literal durations to a component stylesheet.
- New surfaces from section 13 take the recipes above: selectors and the Needs you filter are popovers; the library pop-up and Team suggestions are dialogs; the Needs you message, Chat conversation, role panel tabs and Knowledge details are `motion-view` bodies keyed by what they show; arriving messages, rows and tiles use `useArrival`; dismissals use `useExitPresence`.
- The run chart at volume: new cards use `useNodeArrival`; folding finished reports is `motion-collapse`; at most 12 marks pulse at once (`breatheIndex`), the rest are static.
- Resize handle, pan, wheel zoom and project drag are direct manipulation and never transition. Zoom buttons and Fit ease over `--dur-base` and `--dur-slow`.
- Check with `e2e/motion.mjs` and its helpers (`setReduceMotion`, `motionOff`). Add the new surfaces to it.
