# Run header: implementation notes

> History: replaced for layout, look, copy and motion by docs/design/app-design-system (built 2026-12). Behaviour and safety notes here still hold where CLAUDE.md or docs/agent-notes say so.

Boards: Run, RunLight, Scale, Engagement. Code: `RunTabs`, `RunMeta`, `RunActions`, `FinishedList`, `DoneGroupNode`,
`styles/run-tabs.css` (strip, tabs, actions) and `styles/run-header.css` (chips, fold menu, finished list).

## Built

- **Strip.** Glass (`--glass`, blur, `--glass-line`). The selected tab is `--glass-strong`; its title is the run title in
  the display font (serif and a coral accent bar on engagement runs, found with `.run-workspace:has(.run-view[data-kind='engagement'])`
  because the strip sits above the view root). The strip is a stacking context now, so it takes `z-index: var(--z-popover)`
  to keep the "+n" menu above the panel. Tab dots: working is cyan (`--working`, pulse stops under reduced motion and
  Pause motion), done green, waiting amber, failed red; the word stays in each tab's accessible name. Keyboard behaviour is untouched.
- **Chips (RunMeta).** Superseded by "Canvas drawer" below: status is the drawer's chip (dot and word,
  `data-testid=run-meta-status`, pulse `motion-pulse`, waiting `motion-breathe`); the line (agents, cost: unknown reads "Cost
  unknown", never `$0`; time, files "N files", permission, model with the exact id in its title, plan steps and the rest)
  lives in the conversation dock.
- **Fold.** Chips that do not fit fold into a "more" menu (`data-testid=run-meta-more`) instead of being cut. `data-prio`
  says what goes first (highest number); status never folds. Folded chips stay in the DOM, and the menu buttons call the
  original button, so every control is still reachable. This replaces the container-query drops in layout.css, outputs.css
  and run.css, which `run-header.css` switches off with higher specificity.
- **Corrected fold order.** Facts fold first, then chips that hold a button (still reachable from the "more" menu with the same
  test id), and the permission mode shortens to its icon (it never folds) before cost folds; status never folds. Transitions
  are off on the meta row because measuring mid-transition broke the fold. See "Looked at" and `useMetaFold` in `RunMeta.tsx`.
- **Actions.** Interrupt turn (secondary), End session (quiet: ghost, danger text, a hairline before it, still words
  in a narrow strip), Save as project and Org retrospective (the first of them is primary once the session ended).
  All four remain, names and test ids unchanged.
- **FinishedList / DoneGroupNode.** Glass rows; the done and failed badges carry an icon as well as colour.

## Canvas drawer (2026-12-04, user request from a live work run)

The user asked: keep the canvas bar minimal, give it the same floating style as the other canvas bars, make it a drawer
that minimizes and expands at the top-left, holding only what is about the canvas; put the run's stats in the
transcript's own header with plain-word names. Baseline walk: `docs/design/ux-review-run-toolbar.md` (ux-baseline; H1 to
H3, M1 to M4 folded in below).

**Reference surface.** The plan strip (`canvas-chrome.css .plan-strip`): `--glass`, `--glass-line`, `--radius-lg`, the
glass blur, `--elev-1`, inset by `--space-1h` / `--space-3`. The drawer uses the same tokens and inset so
it separates from a busy chart. The strip now floats too (2026-12-10): `FrameFloat` puts it in the stage's grid cell, bottom
aligned, with no footer band; 'over' the org chart (the output pane and React Flow's bottom panels clear it), 'above' a
scene (the stage ends above it, so Pocket Office's log and zoom and the Factory Floor's controls stay reachable). Its
height is measured into `--plan-strip-h`; CSS in `canvas-drawer.css` "Plan strip"; checked in `e2e/canvas-drawer.mjs`. (The Factory Floor's controls are a second floating surface but use `--glass-strong` and
`--elev-2`; the plan strip is the one the user pointed at.)

**What the drawer holds**, left to right: the collapse toggle; the run status (dot and word, never folds); while the dock
is not open, Run details (an info button with a popover); the scene switch (Org chart / Pocket Office / Factory floor);
find and the Show filter (more than five agents); zoom and fit; View (styling options); the layout toggle (Show
conversation / Show agents); while the dock is closed, Conversation (with its unread dot). Which controls show and in what
form stays `lib/canvasToolbar.ts`, now planned against the drawer's fixed part (toggle and the status chip at its 192 px
cap) instead of the old 256 / 150 px meta floor.

**Collapsed.** A handle at the top-left: the toggle (chevron, "Canvas tools", `aria-expanded=false`, title "Show canvas
tools"), the status chip, and Conversation while the dock is closed (so a user who hid both still has the way back and
the unread cue). The choice is kept for every run in `localStorage['orgai.canvasDrawer']` (like the dock's own choice in
`orgai.sidePanel.run`); no motion: collapse and expand snap, so reduced motion and Pause motion need nothing.

**Placement.** Over the org chart the chart runs under the drawer, and a fit keeps the chart's top below it (top padding
floor). Over Pocket Office, the Factory Floor, the conversation and the one-agent view, whose own controls run along the
stage's top edge (Find a person / worker, the Show filter, the tabs), the stage starts under the drawer, so it never covers
them or the DOM mirrors. In a compact frame with an expanded proposal it returns to the toolbar row above the tray.

**The output pane and the drawer** (`docs/design/outputs-viewer.md`; the pane is an overlay over the stage). Rule: the pane
never intersects the drawer, in every dock state (open, hidden, rail, widened takeover, reset), pane mode (beside,
takeover) and drawer state (expanded, collapsed). Over a scene, the conversation or the one-agent view ('above') the stage
already starts under the drawer, so the overlay does too. Over the org chart ('over') the stage runs under the drawer, so
`canvas-drawer.css` starts `.frame-stage-overlay` at `--canvas-drawer-clear` (drawer height plus both insets): the pane
gives up one drawer height of its own and the drawer's collapse toggle, status, Conversation button and the rest stay
reachable beside or above it. Why this and not moving the drawer into the toolbar row while a pane is open: that would
resize the stage and the chart, which the pane's spec forbids (nothing moves or resizes when it opens), and the drawer would
jump on every auto-open. In the compact frame with an expanded proposal the drawer is in the toolbar row already, so the
overlay starts at 0 there. `e2e/outputs-pane.mjs` `geometry()` checks it at both sizes and themes in each dock state, with
the drawer expanded and collapsed, and that every drawer control is the topmost element at its centre. The Files and
revision chips of the run line open the pane without showing the dock (the pane needs none); only the Files-tab fallback
(no eligible pane) calls `onReveal`. The status chip carries `data-run-status` (the run's status) for scripts.

**Where the stats went, and their words.** The run details (`RunMeta`) moved to the conversation: the dock's header between
"R107 Conversation" and the tabs when the dock is open; the strip above the tabs in the conversation layout; and the Run
details popover while the dock is hidden or a rail. The line wraps to two rows before anything folds into "more".

| Was (toolbar chip / dock row) | Now |
| --- | --- |
| Running | drawer status chip (unchanged words) |
| 20s | "Running for 20s" (working), "Open for 20s" (session idle or waiting on you), "Ran for 1m 4s" (ended); live, seconds only in the first minute, then "Running for 12 min" (exact time in the title) |
| $0.3035 | "Cost $0.3035"; unpriced "Cost unknown" |
| 1 agent | "1 agent" |
| 1 working 1 ready | unchanged |
| 0/3 steps | "Plan: 0 of 3 steps" (opens the Plan tab, showing the dock first) |
| Started just now | unchanged |
| Fable 5.2 | popover only, "Model: Fable 5.2" with the exact id in the title and for screen readers |
| Go ahead within the rules | the dock line (shield and words, shortens to its icon before cost folds, never folds); the popover "Permission: Go ahead within the rules"; in the conversation layout only the composer's row |
| 1 working 1 ready | "1 working", "1 step ready" (ready counts plan steps, not agents) |
| claude-fable-5-2 (dock row) | lead agent: dropped (the composer's model switch shows it); other agents "Model: Sonnet 4.6", exact id in the title |
| 42k in / 5 out | "Tokens: 42k in, 5 out" |
| $0.3035 20s (dock row) | lead agent: dropped (the line above has the whole run's cost and time); other agents "Cost $x", "Running for 20s" |
| thinking | "Status: Thinking" (also Starting, Using a tool, Waiting for you, Handing off work, Idle, Done, Failed) |

**No fact twice, none lost.** The model is left out of the dock line and the stage strip whenever the composer's settings
row shows it right there (`detailsOmit`); so is the permission mode in the conversation layout's strip. The dock line keeps
the permission mode: the post-change walk (`docs/design/ux-review-canvas-drawer.md` H1) found the dock-width composer row
clips its Permission control to a word at 1600 and off screen at 1024. Both appear in the popover when the user's Hide took the
composer too, and in the line when the composer has no settings row (a superseded run) or no permission control (a run
that can only start anew). Goal stays the composer's. Every other chip (files, knowledge recorded, revision, sessions,
schedule, setup kind, Chat folder and access, MCP workspace, auto-continues, Ask, planning, team files) moved with the
line, same test ids; the "more" menu keeps its test ids. The baseline's H1 (two scopes with no label) is answered by the
split: the line is the whole run; the row under the tabs is one agent (lead agent: tokens and status only).

**Narrow windows.** Under 900 px with no saved choice the dock is a rail, so the line is not drawn; the drawer's Run details
button lists every fact with a label (keyboard: Enter opens, focus goes to the first chip button, Escape returns to the
button). A chip there that opens a dock tab shows the dock and focus lands on that tab.

**Deviations.** The canvas toolbar is now the one slot that sits over the stage (CanvasFrame's rule was "nothing floats
over the canvas"); `role="toolbar"` is kept without arrow-key roving (as before). Over the conversation layout the drawer
takes a 44 px band above the strip (status and the layout toggle only).

**Measured** (`npm run bench:renderer`, mock, 3 runs, medians, this machine). Idle Live: 23 to 24 ms/s of main thread,
12.4 style recalcs/s, 1 layout/s, against 5.8 / 4.5 / 0 in `perf-benchmark-renderer.md`. The difference is the wall-time
chip now on screen: at 1600 with the dock open the old toolbar had it folded into "more" (display none); with the clock
chips hidden in this build idle Live read 10.5 ms/s, 4.75 recalcs/s, 0 layouts/s (one run). A 1 Hz visible clock costs
about 12 ms/s (1.2 percent of one core); v0.1.8, whose clock was visible, read 11.2 ms/s. To bound it, the live clock shows
seconds only for the first minute (1 s tick) and whole minutes after (15 s tick), and "Started" ticks every 15 s (its
words change by the minute). The bench's run is under a minute old, so it measures the 1 s phase. Stream: busy 7.7 s,
layout 2.7 s (baseline 7.5 s / 2.8 s): no change.

**Post-change walk** (`docs/design/ux-review-canvas-drawer.md`, ux-after, mock, both sizes and themes, keyboard at
1600): the drawer covered nothing in either scene, collapse and the way back with the dock hidden work, and baseline H3
and M3 are fixed. Fixed after it: H1 (permission kept in the dock line) and the "N ready" wording. Left open: with a
non-lead agent selected the run line sits under that agent's name with no "whole run" label (M1); the "more" button
shows a bare count (its name is full); the layout toggle is icon-only; an ended run reads "Stopped" in the drawer and
"Status: Done" for the lead agent (run versus agent state); the composer row's own truncation (pre-existing).

**Open.** Screen reader speech of the drawer and the popover; glass-off contrast of the drawer over a busy chart;
forced colors; a deep tree at 1024 under the drawer (the fit inset covers the fitted view, not a user's pan); the
compact-frame proposal state was not driven by the walkthrough; `e2e/proposals.mjs` drives it at 1024x640 (CI found a 46 px
strip: the 'above' stage border kept the drawer's clearance in the collapsed stage row; `canvas-drawer.css` now drops it there).

## Deviations

- The title is the selected tab's name (14 px display), not a separate 17 px heading: the board's heading row does not exist
  in the app (tabs hold run names). Project name, kind chip and section nav are the app shell's.
- The model chip repeats `LiveModelSwitch`; the chip is read-only.
- (Before the canvas drawer) at 1600 px with the dock open the toolbar shared its row with the canvas chrome, so the chips
  got about 340 px and model, time and permission folded. The line now has the dock's width and two rows.
- The board's "Pause" and "End run" map to Interrupt turn and End session.

## Not verified

Screen reader speech, a run with many chips folded (staffing, recorded, revision, schedule together), forced colors.

## Looked at (2026-11-23, ui-engineer-run-a)

Driven on the mock adapter with a throwaway data dir, 1024x640 and 1600x1000, dark and light, screenshots opened and read
(`e2e/shots/look-*`, not committed). Runs: `[mock:exec-slow]` (running), `[mock:fatigue]` (needs you),
`[mock:provider-error]` (failed), `[mock:no-price]` (cost unknown), an ended run (stopped), `[mock:budget-stop]` with a
project cap, `[mock:staffing]` and `[mock:factory-floor]` (40 agents).

- **Project header (shell).** At 1024 with the sidebar expanded (main pane 792 px) the name, kind chip, section tabs and
  Settings button did not fit: the chip shrank to 18 px with its text spilling over the tabs, and the Settings button went
  past the window edge. Now: the name shrinks (64 to 220 px, ellipsis, full name as title), the folder pill hides under
  1100 px of pane, the chip is the icon alone under 900 px (its title is "Engagement . client" or "Code project", and the words stay
  in the accessibility tree) and clips with `overflow: hidden` otherwise. `e2e/layout.mjs` checks no overlap, nothing past the
  topbar and the strip under the topbar at both sizes and in a 792 px pane.
- **Status chip.** Running is cyan, the pulse ring is on the dot's `::after` and runs only while working; Needs you is amber
  and breathes; Failed red, Stopped and Idle grey, all dot plus word. Reduced motion: no animation (checked).
- **Cost.** Chips fold from the least useful end; cost folds after everything except status and the permission mode; the mode shortens to an icon before cost folds and never folds itself (corrected: this line said cost folds "second to last"), status never.
  The toolbar row keeps 256 px for them (the theme name and the Show filter give way first). A long status word ("Stopped at its
  budget limit") shortens to an ellipsis before cost folds. "Cost unknown" shows for an unpriced run.
- **More menu.** Enter opens it, the first item takes focus, Escape closes it and focus returns to the button.
- **Dock open at 1600.** Running, time, cost and agents show, the rest sits in the menu (1024 with the dock: status and cost).
- **Engagement run.** The `:has()` rule matches (the coral bar and the serif title are on the selected tab; the serif shows in
  the panel headings). The selected agent card kept the violet ring (the existing rule hit the React Flow wrapper, which has no
  border); `run-header.css` now draws it in `--eng`. The coral plan strip segment is only visible while a step is in progress and was
  not seen.
- **Scale.** The mock cannot start 121 agents (`[mock:factory-floor]` is 40: 3 leads, 9 sub-leads, 27 workers). At 1600 the chart,
  Show filter hidden under 1100 px of frame, Find an agent clipped to a letter when the "Hide finished agents" switch is on (now the
  theme name hides at 1000 px, which gives it room), flat Agents tab "Showing 40 of 40". Minimap did not render in either size; the
  folded finished groups were not on screen in this run.
