# Motion: build spec

**This replaces the motion of the existing renderer pages** as each page moves to the kit: page-specific keyframes and
transitions (for example `dash-pulse-trip`, the KPI sliding bar, the donut trace, literal durations) are removed, not
kept beside the recipes below. The motion *system* itself is the app's and stays: `styles/tokens.css` (Motion section),
`styles/motion.css`, `docs/design/motion.md` and the hooks in `lib/`. Where this file and `docs/design/motion.md`
disagree, `motion.md` wins except for the items in section 3 (SPEC 14).

Sources: SPEC.md section 14 (and 6a, 6d, 13), `orgai.css` section 34 (with the motion bits of sections 11, 14, 21, 22,
24, 28, 30, 32), `screens/Motion.dark.jpg`, `screens/MotionMap.dark.jpg`, `source/p-motion.mjs`,
`source/p-motionboard.mjs`. App paths are under `src/renderer/src/`.

## 1. Tokens

Identical in orgai.css 34 and `styles/tokens.css:603-669`; nothing to add or change:

| Token | Value | Use (Motion board) |
| --- | --- | --- |
| `--dur-instant` | 50ms | hover colour, press |
| `--dur-fade` | 80ms | opacity-only fades, feed lines |
| `--dur-fast` | 100ms | every exit, press release, ticks, chevrons |
| `--dur-base` | 160ms | rows, menus, dialogs, view switch, switch thumb |
| `--dur-slow` | 260ms | cards, panels, slides, sidebar, tab underline |
| `--dur-draw` | 480ms | charts drawing, figures counting |
| `--dur-pulse` | 1800ms | the one live-cue rate (loop) |
| `--dur-signal` | 2400ms | signal dot, working sheen (loop) |
| `--ease-out` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | entering, responding |
| `--ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | leaving |
| `--ease-in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` | moving, resizing, sliding |
| `--ease-spring` | `linear(0, 0.55 12%, 0.95 28%, 1.04 42%, 1 60%, 1)` | switch thumb only |
| `--motion-distance` / `-sm` | 8px / 4px | large / small entries |
| `--motion-scale-from` | 0.96 | menus, dialogs, new nodes |
| `--motion-stagger` | 30ms | batch step, at most six steps (`min(var(--i), 5)`) |

Reduced motion sets distances to 0, scale to 1, stagger to 0 and every duration to 0.01ms
(tokens.css:687 for the OS setting, tokens.css:701 for `:root[data-reduce-motion='on']`), and `styles/global.css`
caps every animation and transition at 0.01ms with one iteration (global.css: the two reduced-motion blocks after the
keyframes). orgai.css 34 repeats both; nothing to port.

## 2. Recipes

"App" gives the definition in `styles/motion.css` (or elsewhere) as path:line. "New" means the design uses it and the
app has no shared recipe for it.

| Recipe | What it does | In the app | Where the design uses it |
| --- | --- | --- | --- |
| `motion-view` | fade + 4 px rise, 160 ms, `--ease-out`; key the element by what it shows | motion.css:92; `TabPanel` applies it on a user tab change (components/ui/Tabs.tsx:188) | every page, tab, settings pane, dock tab, file viewer, opened message, Knowledge details, role panel tab, Chat conversation swap |
| `motion-enter` | fade + 4 px rise, 160 ms; `--i` stagger 30 ms, capped at six | motion.css:72 | rows, log lines, notices, feed items, new agents in the Agents list |
| `motion-enter` at 80 ms | the same rise at `--dur-fade` for streamed lines | transcript arrivals (docs/design/motion.md 3.11; components/TranscriptPanel.tsx:402) | Chat tool calls and reply lines, Live Logs; a burst of more than six does not animate |
| `motion-enter-lg` | fade + 8 px rise, 260 ms | motion.css:76 | Schedules progress card and draft card, Chat "your message" |
| `motion-enter-xl` | fade + 12 px rise, 260 ms | motion.css:79 | a decision arriving in a run |
| `motion-enter-x` | fade + 4 px slide from the left, 160 ms | motion.css:82; used for a new run tab (components/RunTabs.tsx:439) | session tabs |
| `motion-pop` | fade + scale from 0.96, 160 ms, origin at the trigger | motion.css:85; popovers through `@starting-style` (styles/ui.css:857-877, `data-side` set by components/ui/Popover.tsx:84-86) | menus, selectors (`Selector`), hover cards, a new agent card, a new Team role |
| dialog | panel fade + 8 px rise + scale 0.96 in 160 ms; backdrop fades; exit opacity + scale at 100 ms `--ease-in` | styles/ui.css:290-336 (`@starting-style`), exit retention components/ui/Dialog.tsx:34 | New project, library pop-up, Team suggestions, provider pop-ups, every confirm |
| `motion-fade` | opacity at 80 ms | motion.css:88 | chart read-out, proxy test results |
| `motion-exit` then `motion-collapse` | fade out 100 ms `--ease-in` (kept by `useExitPresence`, `data-state='out'`), then the region's height closes 160 ms | motion.css:120-127, :136-166; lib/useExitPresence.ts:51 | dismissed, answered, merged, ticked-off rows; "Saved" leaving |
| `motion-collapse` | grid rows 0fr ↔ 1fr, 160 ms `--ease-in-out`; collapsed child is `visibility: hidden` | motion.css:136 (`[data-collapsed='true']`) | suggestion accordion, "+ N finished" fold, disclosures, sessions under a run, New project kind fields |
| native `details` | content fades in on open; closing is instant | motion.css:176 | read-only disclosures ("exact instructions") |
| `motion-ring` | one accent ring on the arrival, 2.3 × 260 ms | motion.css:99 | the row or card that a count rise came from; Connected provider tile; saved skill or tool |
| `motion-ping` | one scale bump 1 → 1.15 → 1 on a count, 260 ms | motion.css:114 as `[data-ping]`; `useBellCue` (lib/useBellCue.ts:22) at most once per 5 s, never on mount or fall | Needs you badge, card counts, top bar "Needs you · N" chip |
| `motion-draw-grow` | a bar or meter fill scales from its start, 480 ms, stagger `min(i,5)` × 30 ms | motion.css:235 (`motion-grow-x`, :230) | ranked bars, meters, lanes on arrival and after a filter change |
| `motion-draw-wipe` | clip wipe left to right, 480 ms | motion.css:220 | sparklines, line charts |
| `motion-draw-col` | heat columns fade in left to right inside 480 ms | motion.css:225 | activity grid |
| `motion-draw-line` | stroke traces along a path, 480 ms (`pathLength="1"`) | motion.css:214, **defined but not used** by the run canvas (docs/design/motion.md 3.12 fades new edges) | a new reporting line drawing to its agent (section 3.3) |
| **`motion-draw-rise`** (new) | a column scales up from the baseline, 480 ms, stagger as `motion-draw-grow`; keyframe `motion-grow-y` `from { transform: scaleY(0) }`, `transform-origin: center bottom` | **new**: the app has only `motion-grow-x` (motion.css:230); orgai.css 34.1 adds `motion-grow-y` | `Columns` bars on arrival and after a filter change |
| count-up | figure counts from 0 over `--dur-draw` on arrival; from old to new over `--dur-slow` later; < 1% snaps | lib/useCountUp.ts:14, plan lib/countUp.ts:20 | hero, stat values, ranked values, run count, run Usage figures |
| draw key | replays a draw only after the person's own change and its data arrive | components/usage/useDrawKey.ts:12, lib/usageDraw.ts:26 | every chart's redraw on a filter change |
| `motion-arrive-band` | dashboard cards rise 8 px, 260 ms, in reading order `(1 + min(i,5))` × 30 ms | motion.css:244 (`motion-arrive-hero` :241); staging by lib/usePageArrival.ts:14 | Home, Usage, Project home, Engagement home, Trends, the run Usage tab |
| slide | the tab underline moves by `transform`, 260 ms `--ease-in-out` | `.tabs-indicator` (styles/shell.css:865, transition :879) | top-bar tabs, inset tabs, session tab bar |
| press | `scale(0.98)` at 50 ms | `.btn:active` is `scale(0.97)` today (styles/controls.css:31; `.icon-btn` styles/ui.css:175): **changes to 0.98** (orgai.css 34.2; motion.md 3.16 already says 0.98) | every button |
| `motion-lift` | tiles rise 2 px on hover (`calc(var(--motion-distance-sm) * -0.5)`), 160 ms | motion.css:335 (adds `--elev-2` shadow) | clickable tiles, tier cards, provider and service tiles, attachments; shadow becomes `--shadow-pop` |
| switch | thumb `translateX(16px)` 160 ms `--ease-spring`; track colour 100 ms linear | thumb `translateX(12px)` (styles/ui.css:252) on a 32 px track: distance changes with the 36 px track (FOUNDATIONS 2.3) | every switch |
| tick | checkbox tick scale 0.6 → 1 + opacity, 100 ms | styles/ui.css:620-629 | every checkbox; To-dos tick (title strikes through, colour 160 ms) |
| selection | selected background, outline or border colour fades in 100 ms; nothing moves | colour transitions on `.seg-item`, chips (styles/ui.css:698) | segmented filters (orgai.css 14 uses `--dur-base` linear for colour), tier cards, kind tiles, current plan step |
| chevron | selector chevron turns 180°, disclosure chevron 90°, 100 ms `--ease-out` | disclosures rotate 90° today (motion.md 3.7) | **new** for the selector (orgai.css 21) |
| `motion-pulse` | ring grows from a dot and fades, 0.9 × 1800 ms, loop | motion.css:296 | working status dots, working agent cards, "Connecting", proxy test steps |
| `motion-breathe` | opacity 1 → 0.45 → 1 at 1800 ms, loop | motion.css:310 (`motion-breathe-soft` :270). A second keyframe `breathe` (opacity 0.7–1, scale 0.97–1.03, styles/global.css:161) is still used by run.css:57, :215, :364, run-tabs.css:188, canvas-chrome.css:262, dashboard-band.css:140, dashboard-pulse.css:93, knowledge.css:89 | waiting-on-you marks, `is-needs` count; one keyframe after the build (section 3.2) |
| signal | a 5 px `--working` dot with a 6 px glow travels a working line, one trip per 2400 ms, linear | **new as a shared recipe**: exists only as `dash-pulse-trip` in styles/dashboard-pulse.css:106 (TeamPulse, which leaves Home). orgai.css 30 `og-flow-y` with `--travel` | a reporting line carrying work on the run canvas (small and volume charts) |
| `motion-sheen` | a light band passes over a bar, 2400 ms linear | motion.css:327 | the 2 px running bar under a working agent (`.og-pulse`, orgai.css 11), working progress bars |
| `motion-flow-v` / `-h` | dashes flow along a line, 702 ms | motion.css:314 | **not used by the design** (the signal dot replaces it); delete when the last use goes |
| zoom ease | toolbar zoom buttons and Fit ease the view; drag and wheel never do | React Flow `duration`: `ZOOM_MS = 150` literal (views/LiveRunView.tsx:128), Fit `fitMs` (lib/canvas.ts:421) | run canvas, Team chart, Knowledge graph. Use `tokenMs('--dur-base')` (160) instead of the literal |
| layout glide | canvas nodes glide on auto-layout, 260 ms, up to 60 nodes | lib/canvas.ts:432 `beginCanvasGlide`, lib/layoutMotion.ts:28 | Team chart "roles glide when the layout changes" |
| node arrival | a new node pops once; a remount never replays | lib/canvas.ts:465 `useNodeArrival` (views/LiveRunView.tsx:508, views/TeamView.tsx:489) | agents appearing when started (SPEC 13.3), new Team role |
| breathe cap | at most 12 marks loop at once | lib/canvas.ts:451 `breatheIndex` (views/LiveRunView.tsx:510, `data-breathe` components/AgentNode.tsx:141) | Live at volume (SPEC 14.5) |
| sidebar column | `grid-template-columns` 260 ms `--ease-in-out` on a user toggle only; labels fade | styles/shell.css:20-31 (`.app[data-sidebar-motion]`) | sidebar collapse |
| reorder slide | neighbours slide 160 ms while a project is dragged; the dragged row follows the pointer | **new** (orgai.css 27 is a board loop: `og-drag-move`, `og-drag-shift`, `og-drag-line`) | sidebar project reorder (SPEC 13.1) |

Hook call sites today (kept; new surfaces add to them):

| Hook | Definition | Call sites |
| --- | --- | --- |
| `useArrival` | lib/useArrival.ts:77 | components/dashboard/AttentionSection.tsx:176, BandRun.tsx:96, ProjectsGrid.tsx:141, RightNowBand.tsx:100, components/DecisionTray.tsx:136, components/knowledge/KnowledgeList.tsx:63, components/RunTabs.tsx:264, components/TranscriptPanel.tsx:402 |
| `useExitPresence` | lib/useExitPresence.ts:51 | components/layout/CanvasFrame.tsx:234, components/layout/CommandPalette.tsx:148, components/ui/Banner.tsx:71, components/ui/Dialog.tsx:34, components/ui/Popover.tsx:194 |
| `usePageArrival` | lib/usePageArrival.ts:14 | views/DashboardView.tsx:132, views/UsageView.tsx:74 |
| `useCountUp` | lib/useCountUp.ts:14 | components/dashboard/Briefing.tsx:52, StatCards.tsx:24, components/limits/PlanGauge.tsx:29, components/usage/Pacing.tsx:28 and :103, UsageSummary.tsx:220 |
| `useDrawKey` | components/usage/useDrawKey.ts:12 | components/usage/Pacing.tsx:29, TierDonut.tsx:52, UsageSummary.tsx:237 |
| `useNodeArrival` | lib/canvas.ts:465 | views/LiveRunView.tsx:508, views/TeamView.tsx:489 |
| `useBellCue` | lib/useBellCue.ts:22 | App.tsx:79, components/dashboard/AttentionColumn.tsx:70, components/Sidebar.tsx:202 |

Most `useCountUp` and `useDrawKey` callers are components the dashboards stream deletes (Briefing, StatCards, PlanGauge,
Pacing, UsageSummary, TierDonut); the hooks move to `StatTile`, `Figure`, `Meter`, `Columns`, `RankedBars` and
`Sparkline` in `components/charts/`, so every dashboard (Home's tiles, Usage, Trends, the run Usage tab) draws and counts
the same way (SPEC 6d). `usePageArrival` takes new `ArrivalPage` values (lib/pageArrival.ts:7 has `'dashboard' |
'usage'`) for Project home, Engagement home, Trends and the run Usage tab.

## 3. What is new or changed against `docs/design/motion.md` (SPEC 14.3)

1. **Segmented controls do not slide** (settled by the owner, SPEC 14.3.1). Matches motion.md 3.16. The Usage KPI band's
   sliding 2 px bar (styles/usage-kpi.css) goes with the KPI band. Nothing to build.
2. **Waiting-on-you marks breathe** (SPEC 14.3.2). motion.md 3.18 says a waiting state is static; `motion-breathe`
   (motion.css:310) already ships and is used (inbox.css, run-hold.css). Build: one breathe keyframe. Use
   `motion-breathe-soft` (opacity 0.45) everywhere and delete `@keyframes breathe` (global.css:161) with its last users
   (section 2 lists them); update motion.md 3.18 to say waiting breathes. Approved with the canvas on 2026-12-11 (SPEC 14.3).
3. **A new reporting line draws to its agent** (`motion-draw-line`, 480 ms; SPEC 14.3.3), instead of motion.md 3.12's
   fade-in. React Flow edges need `pathLength="1"` on the edge path (or a measured length) for the recipe in
   motion.css:214; only for edges whose target is new (`useNodeArrival`), never on remount, layout switch or fold. With
   the line, an agent card pops (`motion-pop`) instead of motion.md's fade. Approved with the canvas on 2026-12-11.
4. **Chart heights do not tween** (SPEC 14.3.4). orgai.css 14 transitions `height`, `flex-grow`, `width`, `bottom` so the
   static boards can play; the build redraws with `motion-draw-rise` / `motion-draw-grow` / `motion-draw-wipe` and
   `useCountUp`, keyed by `useDrawKey`, as Usage does today. e2e/motion.mjs:268 already fails a chart that animates a
   layout property. Bars that leave a shorter period are not drawn (no width collapse).
5. **New beyond motion.md**, each from the design: the signal dot as a shared recipe (`motion-signal`, keyframe moved
   from dashboard-pulse.css:106 into motion.css, `--travel` set per line); `motion-grow-y` and `motion-draw-rise`
   for columns; the selector chevron's 180° turn; the resizer grip growing on hover (height 160 ms, colour 100 ms, a
   1 px line scaling in, orgai.css 28: hover feedback only, the drag itself is direct); project drag reorder (neighbours
   slide 160 ms, the dragged row lifts `scale(1.02)` with `--shadow-pop`, an insertion line); the "Saved" note (rises in
   with `motion-enter`, leaves with `motion-exit` after 2 s).
6. **Press scale 0.98** everywhere (the app's CSS is 0.97: styles/controls.css:31, styles/ui.css:175, styles/ui.css:722
   for chips). motion.md 3.16 already says 0.98.
7. **Literal durations go.** `ZOOM_MS = 150` (views/LiveRunView.tsx:128) becomes `--dur-base`; any other literal ms in
   a page stylesheet is removed with that page (SPEC 14.5: no keyframes or literal durations in component stylesheets).

Things in orgai.css that the build does **not** take, because motion.md wins:

| orgai.css | Why not | Build instead |
| --- | --- | --- |
| `og-in` on every `.og-item` (css 11): 4 px rise with opacity, "opacity is never animated" in its comment; SPEC 6a says 8 px over 240 ms | contradicts itself and motion.md 3.11 | `motion-enter` (feed items) / `motion-enter-lg` (your message) with the transcript arrival cap |
| `og-blink` on a running tool row's dot and on the current progress step (css 11, 22) | a working state pulses (rule 9 of 14.1: one live-cue rate, working pulses, waiting breathes) | `motion-pulse` on the dot |
| `.og-item.is-streaming::after` blinking block caret (css 24) and `.og-chat-in i` caret (board typing) | a third loop; motion.md 3.11: streamed text never animates | no caret loop; Send becomes Stop is the working cue. If the owner wants a caret, it uses `motion-breathe` and counts against the 12-mark cap |
| `.og-pulse` `og-slide` keyframe (css 11) | same look as `motion-sheen` | `motion-sheen` on the 2 px bar |
| `.og-pan.is-tween` CSS transition on the pan layer (css 32) | the app pans with React Flow | React Flow `duration` from tokens |
| `.og-chat-home > .og-chat-col` and `.og-chat-thread > .og-chat-col` `og-arrive` (css 24) | a page that opens is at rest (14.1 rule 6) | `motion-view` only when the middle swaps in place after Send or "‹ Chats" |
| `.og-dragdemo`, `og-drag-*` loops, `.og-mo-*`, `mo-count`, `mo-travel`, `.is-redraw`, `.mv0` / `.mv1`, `.og.is-motion-paused` | board machinery | real interaction drives the recipes |

## 4. Universal behaviours (orgai.css 34.2)

| Behaviour | Spec | App today → change |
| --- | --- | --- |
| Hover | background, border and text colour change in 50 ms linear; box-shadow 100 ms linear; transform 100 ms `--ease-out`; applies to button, chip, selector, option, tab, row, message row, tile, nav item, seg option, session tab, tier card, suggestion head, "+ N finished", input, select | `.btn` transitions colours at 100 ms `--ease-out` (styles/controls.css:19-24) → 50 ms linear |
| Press | `scale(0.98)` at 50 ms on `:active:not(:disabled)`; inert (`aria-disabled`) buttons do not move | 0.97 today → 0.98 |
| Tile lift | clickable tile, tier card, attachment: `translateY(-2px)` on hover | `.motion-lift` adds a shadow; the kit tile lifts with no shadow change except `motion-lift` cards (`--shadow-pop`) |
| Switch | track colour 100 ms linear; thumb `translateX(16px)` 160 ms `--ease-spring` | 12 px today (32 px track) |
| Checkbox | fill and border 50 ms; tick scale 0.6 → 1 and fade at 100 ms | same |
| Menu and selector | open: `motion-pop` 160 ms from the trigger side (`transform-origin` from `data-side`); close: fade 100 ms; one menu open at a time; chevron turns | Popover already does this; the selector is new on it |
| Dialog and pop-up | open: backdrop fade 160 ms, panel `motion-pop` + `motion-rise-lg` 160 ms; close: opacity + scale 100 ms `--ease-in`, content retained and inert | Dialog already does this; the large `.og-modal` pop-ups use the same `Dialog` |
| View switch | the new body `motion-view` (fade + 4 px, 160 ms), keyed by what it shows; nothing leaves first; the underline slides 260 ms | Tabs, settings panes and side panel already do this; add the Needs you message, Chat middle, Files viewer, role panel tabs, Knowledge details (SPEC 14.5) |
| Count rise | `motion-ping` on the count, `motion-ring` on the row or card that caused it; never on a fall or on mount | `useBellCue` |
| Instant | focus rings, selection, pressed state, drag, resize, pan, wheel zoom, list highlight in Needs you and Files, status word swaps | as today |

## 5. Reduced motion and Pause motion

- **Reduce motion** (the OS setting, or Settings › Appearance › Motion writing `data-reduce-motion='on'` on `<html>`,
  lib/theme.ts:75): every distance 0, scale 1, duration 0.01 ms; loops do not run at all (`animation: none !important`,
  motion.css:357-366); charts show their end state (`useDrawKey` gives no draw; `useCountUp` returns the final value).
  Every new recipe in section 3 is written with the tokens so it needs no override; the signal dot, sheen and caret, if
  built, join the `animation: none` list in motion.css:358 and :363. Scripts read `useReducedMotion()` (lib/canvas.ts)
  for React Flow durations and scroll.
- **Pause motion** (`data-motion-paused` on a surface): stops every loop at its resting frame (motion.css:351-355). Today
  it exists only on Home (`views/DashboardView.tsx:281`, toggle in `components/dashboard/Briefing.tsx:184`, saved as
  `layout.motionPaused`) and in the Factory Floor (`components/canvas/factory/FactoryScene.tsx:966`). The new Home drops
  the Briefing and TeamPulse (SPEC 7, 9.5), which removes the only Pause motion toggle outside the Factory Floor. **Open
  question for the owner:** where the toggle goes (the Appearance › Motion setting, or a context-row button on Live where
  the loops are). Until decided, keep `layout.motionPaused` and give it a control in the nearest place (Home context row,
  "Customise" menu). orgai.css 34.3 extends the paused rule to `.og-status`, `.og-dotm`, `.og-vflow`, `.og-pulse`: the
  kit's Status, StatusDot, signal and sheen must sit inside the paused selector list.
- **State never rests on motion**: every looping mark also has its colour and word (FOUNDATIONS rule 3 for Status).

## 6. The "Motion playing" pill and board loops are not built

Every page board plays its cues on a loop, with a dashed "Motion playing" pill (`.og-demo`, orgai.css 34.5) in its top bar
that pauses the loop. The pill, the loops, `.og.is-motion-paused`, the scripted demo timers ("Replay demo" on `Live`,
`p-motion.mjs`, `p-motionboard.mjs`) and the two Motion boards are canvas helpers. They are not part of the app and
nothing in the renderer should copy them (SPEC 14, 13.5).

## 7. Tests that cover motion today

| Test | Covers | Impact of the build |
| --- | --- | --- |
| `e2e/motion.mjs` (in e2e:free; 300 lines) | tokens hold values (`--motion-distance` 8px, `--dur-base` 160ms, :121-122); a dialog and a popover open start running transitions (:128, :160); a leaving dialog panel is inert and aria-hidden and gone after its exit (:138-141); three quick open/close cycles (:152); under Reduce motion every dialog and popover animation is ~0 ms and the backdrop transition ~0 (:167-180); working canvas nodes breathe at `--dur-pulse`, at most 12 carry `data-breathe`, none under Reduce motion (:211-215); Usage: first visit stages its arrival (`usage-pacing`, `.motion-arrive-hero`/`-band`, :232-236), the plot does not redraw by itself and redraws on a metric change with a `motion-wipe` of `--dur-draw` (:257-265), no layout property animates on the chart (:268), the **KPI selected bar slides** at `--dur-slow` (:261, :287), the **Where it went underline** slides (:279), Reduce motion shows the end state and the Pacing figure's final value (:287-291) | the Usage checks name elements the redesign removes (`usage-pacing`, the KPI bar, Where it went tabs): rewrite them for the cost hero, `StatTile`s and `Columns` in the Usage PR. Add the new surfaces (SPEC 14.5): selector pop, Needs you message `motion-view`, Chat swap, Schedules draft cards, suggestion collapse, signal dot and line draw under Reduce motion, breathe cap at volume |
| `e2e/lib.mjs:920` `setReduceMotion`, `:966` `motionOff` | helpers | unchanged |
| `lib/motion.test.ts` | `useArrival` (`ArrivalTracker`), `useExitPresence` (`nextPresence`, `cssTimeMs`, `tokenMs`), `layoutMotion` | unchanged |
| `lib/countUp.test.ts` | count-up plan (draw on arrival, slow tween later, < 1% snaps) | unchanged |
| `lib/pageArrival.test.ts` | page staging memory | add the new `ArrivalPage` values |
| `lib/usageDraw.test.ts` | redraw only after the person's change and new data | unchanged |
| `lib/useBellCue.test.ts` | ping throttle, never on mount or fall | unchanged |
| `lib/canvas.test.ts` | `fitMs`, `breatheIndex`, glide cap and related canvas motion helpers | add the line-draw arrival rule if it lives in lib/canvas.ts |
| `lib/transcriptFollow.test.ts` | follow, release and return of the stream | unchanged; the Chat thread and Live feed keep it |
| `components/usage/rankFlip.test.ts` | ranked-bar reorder motion on Usage | delete or move with `RankedBars` |
| `styles/tokens.test.ts` | no motion values (only colour, fonts, `--topbar-h`) | none |

## 8. Not verified

- None of the motion was seen running in the app; durations are the existing tokens, the cues come from the boards,
  which played only as static HTML (SPEC 12, 13.5).
- `lib/canvas.test.ts` and `components/usage/rankFlip.test.ts` coverage is inferred from their names and the helpers
  they import; not read.
- React Flow edges accepting `pathLength="1"` for `motion-draw-line` (section 3.3) is assumed from motion.css:214's
  comment, not tested on an RF edge.
- Whether the volume chart (more than about eight agents) can afford a signal dot per working line within the 12-mark
  cap was not measured.
- The Pause motion placement (section 5) needs the owner.
- The 10 ms bar stagger in SPEC 6d disagrees with orgai.css 14 (30 ms via `--motion-stagger`); this file follows the
  token (30 ms, capped at six), as motion.md does.

## 9. Added 2026-12-12: the file sheet

The sheet a run's file opens in ([pages/FileSheet.md](pages/FileSheet.md) section 7, `orgai.css` section 37) uses the
recipes above and adds no token.

| Moment | Motion | Built from |
| --- | --- | --- |
| The sheet arrives and leaves | slides 16 px (twice `--motion-distance`) and fades: 260 ms ease-out in, 100 ms ease-in out | `--dur-slow`, `--dur-fast` |
| The canvas makes room | the chart's viewport fits the free strip in 260 ms, ease-out; transform only | `--dur-slow` |
| The file, another file, another version | `motion-view` | section 2 |
| A new tab, a version notice, a mark's number, the marks count | `motion-pop` | section 2 |
| Mark-up tools in the bar | `motion-rise`, 160 ms; the bar's extras leave at once | section 2 |
| The peek | rises 8 px in 260 ms; fades out in 100 ms | `--motion-distance` |
| Larger, pages, slides, zoom | none: the width snaps, the controls act at once | |

Reduced motion zeroes all of it through the tokens. Checked by sampling the sheet's opacity and position frame by
frame in a local player, not in the app.
