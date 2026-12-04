# UX review: live run canvas toolbar and dock header (baseline)

Reviewer: UX Researcher. Build: `625c8eee` (worktree build, `npm run build`). Ran with `ORGAI_MOCK=1`, fresh temp data dir, scripts on `e2e/lib.mjs`. Sizes 1600x1000 and 1024x640 (also a 880x640 try), dark and light via `data-theme`, mouse then one keyboard pass (Tab from the run tab) at both sizes. Spec: none yet (the redesign brief is in the lead's head); this is a baseline for a later re-walk. Shots and scripts: `e2e/shots/ux/run-toolbar/` (gitignored; `w-*.png`, `walk1..7.mjs`).

State walked: one work run "Build a small landing page", paused on an Edit permission card (status "Needs you"), 2 agents (Orchestrator running, Implementer waiting). Pocket Office and Factory Floor walked with the same run.

## Verdict (baseline)

The bar works, but the same facts are told three times with three different numbers and labels, the bar folds into an unlabelled "... N" menu at 1024, and several chips can only be understood from a hover tooltip a keyboard user cannot reach. The dock meta row is the better of the two (readable words) but unlabelled.

## What the toolbar and dock show (exact labels)

Canvas bar (`.frame-toolbar`, y=90, 32 px high, left to right), 1600 wide, dock open:
`Needs you` | `Opus (opus)` | clock `7s` | `$0.00573` | `2 agents` | shield `Go ahead within the rules (permission mode)` | `... 2` (more menu: `1 working`, `Started just now`) | scene picker `Org chart` | `Fit to view` icon | `View` | divider | conversation icon (aria "Show conversation").

At 1024 dock open it is only: `Needs you` | `$0.00573` | shield icon (no text) | `... 6` | `Org chart` | fit icon | `View` | conversation icon. The `... 6` menu holds: `Permission mode. Go ahead within the rules: the model's safety...` (text clipped at the dock edge), `Opus`, `11s`, `2 agents`, `1 working`, `Started just now`.

Dock header (`.side-header` then `.agent-meta`): `Open agent view` button, `R1  Conversation`, `Show thinking` checkbox, tabs `Transcript | Agents 2 | Plan | Usage | Files | Logs`, then meta row `Claude Opus 4.5   1.6k in / 42 out   $0.00288   6s   delegating`. Composer row: `Model: Opus - ...`, `Effort: Model def...`, `Permission` chip.

Note: the brief said the meta row shows the raw model id. It shows the friendly `Claude Opus 4.5`; the raw id (`opus`) is only in a title tooltip. The canvas bar shows `Opus (opus)`, the raw id in brackets.

## Findings

### High

**H1. Two different costs and two different times, unlabelled, side by side.**
Shots `w-01-a-1600-dark`, `w-01-b-1600-dark`. Repro: start a run, wait for the permission card. Bar says `$0.00573` and `7s`; dock meta says `$0.00288` and `6s`. A first-time user reads that as a contradiction (neither says "run total" vs "Orchestrator only"). The dock figure is the selected agent's cost: it silently changes when you pick another agent, and the node cards show a third and fourth figure (`$0.00288`, `$0.00285`). 0.00288 + 0.00285 = 0.00573, so they do add up, but nothing says so. Also the `2` in `Agents 2` tab, `2 agents` chip and `... 2` are three different "2"s.
Fix: label scope in words. Run stats group (dock header): `Whole run: $0.00573 spent, 2 agents, 7s`. Agent line: `Orchestrator: $0.00288, 1.6k tokens in, 42 out, 6s`. Name the agent in the row.

**H2. Folded facts are unlabelled and unreachable by hover at 1024; the permission mode loses its words.**
Shots `w-03-b-1024-dark`, `w-04-c-more-1024`. Repro: 1024x640, open run. The `... 6` button has no clue what is inside; its menu rows are bare values (`Opus`, `11s`, `2 agents`, `Started just now`) with no labels, and the first row is clipped by the dock (`...the model's safety` cut off). The permission chip is a bare shield (tooltip only). Model and elapsed time exist only in this menu. A user cannot tell `11s` is elapsed time.
Fix: label every row `Model: Opus`, `Time running: 11s`, `Agents: 2 (1 working)`, `Started: just now`, `Permission: Go ahead within the rules`; give the button text `Run details` (aria `Run details, 6 items`) and wrap the long permission sentence. Better: move all of these into the dock header (planned) and keep only status plus cost on the canvas.

**H3. Fold is not re-measured when the dock hides; the bar folds chips with 380 px free.**
Shot `w-01-g-hidepanel-1600`. Repro: 1600x1000, click `Hide run panel` in the dock. Bar shows `Needs you | $0.00573 | 2 agents | Go ahead within the rules | ... 4` while a ~380 px gap sits between them and the scene picker; `Opus` and `8s` are hidden in the menu. After resizing the window the same bar shows every chip (`w-03-h-hidepanel-1600-again`). So facts disappear for no reason until a resize. At 1024 after Hide it shows `... 5` (correct there).
Fix: re-run the fold measurement when `data-dock` changes (observe the bar's own width, not the window).

### Medium

**M1. Chips I did not understand without help (quoted):**
- `Needs you` (status): understood, good plain word, but identical wording appears on the permission card; fine.
- `Opus (opus)`: the bracket repeats itself; reads as a bug. Dock says `Claude Opus 4.5`, composer says `Model: Opus - ...`: three spellings of one model.
- `7s` with a clock icon: understood only by the clock icon; elapsed or time left? Tooltip "Wall time so far" is hover only. Fix: `7s running`.
- `2 agents`: understood, but not that it counts the two on canvas; `1 working` is hidden in the menu.
- `Go ahead within the rules (permission mode)`: the literal "(permission mode)" suffix is in the chip text at 1600, sentence-case oddity; the phrase "within the rules" is not self-explanatory. Fix: `Permissions: Go ahead within the rules` and drop the suffix.
- `1 working` / `Started just now`: fine when seen, but hidden by default.
- `... 2` / `... 6`: not understood (see H2).
- `Fit to view` (icon only): understood after hover; `View`: understood (zoom, hide finished agents, style, legend); `Org chart` picker: understood.
- Conversation icon (aria `Show conversation`) while the conversation is already visible in the dock: confusing. It actually swaps the canvas for a full-width conversation (shot `w-01-e-hidden-1600`), and then its label becomes `Show agents`. Different from `Hide run panel` in the dock, which hides the dock and shows a text button `Conversation` in the bar. Two controls, two behaviours, three labels for "the dock".
Fix: one control. Open: `Hide conversation`; hidden: `Show conversation`; full-width swap becomes a separate `Conversation only` option if kept.

**M2. Duplication across the three places.**
Permission mode: bar chip (`Go ahead within the rules`), composer `Permission` chip (clipped to `Permission` at 1600, hidden off-screen at 1024; at 1600 the keyboard-focused composer chip is at x=1502 and reported OFFSCREEN), and the card text. Model: bar `Opus (opus)`, dock row `Claude Opus 4.5`, composer `Model: Opus - ...`. Cost: bar total, dock agent, node cards. Elapsed: bar and dock. Agents count: bar chip and `Agents 2` tab. Composer `Effort: Model def...` and `Model: Opus - ...` are truncated at both sizes, so the one place that is the real control cannot be read. Fix: bar keeps status and cost only; dock header owns model, time, agents; composer owns Model/Effort/Permission and must not truncate (wrap to a second row).

**M3. What survives when the dock is hidden.** Hide run panel at 1600: bar still shows run totals (cost, agents) after a resize, but the agent token line `1.6k in / 42 out`, agent time and state are gone with the dock, and the composer is gone (the reply box is not on screen; only the `Conversation` button brings it back, shot `w-02-h-hidepanel-1024`). If the redesign moves stats into the dock header, hiding the dock makes cost, model and time unreachable except by reopening it. Fix: keep a one-line `$0.00573 - 2 agents - 7s` fallback in the drawer's status chip when the dock is hidden.

**M4. Raw tokens line.** `1.6k in / 42 out` : "in/out" is jargon and bare. Fix: `1.6k tokens read, 42 written` (or `Tokens: 1.6k in, 42 out` with a tooltip). Also `delegating` (agent state) is lowercase and unlabelled after the time.

**M5. Dock header height at 1024.** Title row, Open agent view button, tabs and a two-line meta row take 150+ px of a 640 px window (`w-03-b-1024-dark`); the meta row wraps (`$0.00288 9s delegating` on line two). At 880 the dock is 280 px and the composer controls clip further (`w-03-e-narrow-880`).

### Low

**L1.** Keyboard: no chip (status, model, time, cost, agents, permission) is focusable, so the title tooltips are unreachable; the only bar stops are `more`, scene picker, `Fit to view`, `View options`, conversation toggle (5 stops, order is visual left to right, all with a visible 2 px focus ring `rgb(182,172,255)` in dark). Tab order across the page: `New run`, `Interrupt turn`, `End session`, the bar (4 to 8), the two agent node buttons, the permission card, composer, then the dock (`Hide run panel`, `Resize run panel`, `Open agent view`, `Show thinking`, tabs). The dock comes after the canvas and card, so reaching its header takes about 19 to 20 Tabs at both sizes.
**L2.** Focus ring is missing (computed outline none, no shadow) on the two agent node buttons (`OR Orchestrator...`, `IM Implementer...`) and the reply textarea (the latter may draw its ring on a wrapper, not confirmed). Check the node ring on screen: shot `w-05-f-kb-1024-8`.
**L3.** Light theme: `View` and the fit/zoom icons read as pale grey on the light bar (`w-04-h-hidepanel-1600-light`); status colour chip fine.
**L4.** Hidden-dock bar at 1600 shows zoom out/in/fit as three icons, but with the dock open and the Pocket Office or Factory scene the bar drops them (scenes carry their own zoom, bottom-left): the same controls move around depending on scene.
**L5.** `Started just now` stays "just now" forever? Observed only for 20 seconds; not verified.

## Scenes: what sits top-left of the canvas (would be covered by a floating drawer)

Stage origin is the canvas below the bar (x=232, y=120 at 1600; x=56, y=120 at 1024).
- Org chart: nothing but React Flow nodes. The first node sits at about x=370, y=90 from the stage corner at 1600 and x=244, y=33 at 1024. A deep tree grows to the left and could slide under a drawer (not driven: `[mock:deep-tree]`).
- Pocket Office: `Find a person  2` search chip at (8,8), 141x32; its roster popover opens below it (352x144 at (8,44)); at 1024 an `implementer-1 - needs you` jump chip sits next to it. Zoom control (`- 1x + Fit`) is bottom-left. Top-right has the `All 2 / Working 1 / Waiting 1` filter. A drawer in the top-left collides directly with `Find a person` and its popover. A `Back to office` banner also appears at the top of the dock when something is focused.
- Factory Floor: `Find a worker` chip at the top-left (8,8) and the Orchestrator nameplate at (228,6), top-right filter. Zoom and `Pause motion` bottom-left, `Stack light` legend bottom-centre, `Floor log` bottom-right. Drawer would cover `Find a worker`.
So the drawer needs to avoid the first 260x50 px of the stage, or the scenes' search chips must move.

## Not driven

- Rail state of the dock: at 880x640 and 1024x640 with a fresh profile the dock stayed `open` (a 280 px panel at 880); I could not reproduce the under-900 rail with the window size I could set. Not seen.
- Deep trees, many agents, long titles, ended and held runs, cost with no price (`[mock:no-price]`).
- Screen reader speech; mouse drag of the dock resize handle; elapsed-time update over minutes.
- Live providers (mock only).
- Factory Floor ran with the default renderer; I did not check the plan fallback.
