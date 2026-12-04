# Renderer performance benchmark (2026-12-03/04)

The owner reported that OrgAI feels slower than earlier releases. This note records how the renderer was measured against
v0.1.8 and v0.1.6, what regressed, what was fixed, and what is left. The main process was measured separately by the runtime
lead (`bench:main`); main-side findings are only pointed at here.

## Method

`npm run bench:renderer -- [appDir] [flags]` (`scripts/bench-renderer.mjs`) drives a built app with playwright-core's
Electron driver, token-free: mock adapter (`ORGAI_MOCK=1`, an `ORGAI_MOCK_SCRIPT`), a fresh data folder and fixture git
repository per run, a 1424x881 window shown inactive (`ORGAI_WINDOW_INACTIVE=1`) with Chromium's native occlusion tracking
off so it keeps painting. The same script drives a baseline checkout's build (its own node_modules and Electron); selectors
are tolerant and a missing scenario is "n/a". Each run is one launch:

1. Seed launch (first-launch steps done, one mock project; also warms the OS file cache), then quit.
2. **Cold start**: process start to the sidebar plus the opening view in the DOM (`shellMs`), navigation timing, FCP.
3. **Reload** (renderer only): a CDP trace of `page.reload()` to the same shell-ready point, recorded by an init script.
   Main-thread busy time, script, style, layout and paint self time, long tasks.
4. **Views** (3 rounds): Home, the project, Team, Live, Settings, App settings, Usage, each clicked in the page and timed to
   the first frame after the DOM went quiet for 150 ms (`settledMs`). Repeated after the run (`viewsAfterRun`).
5. **Stream**: a 300-step mock work run (markdown text, tool calls with 12-line results, three reports; about 2,500 React
   commits, 511 transcript rows) started from the composer with the Live view open, traced end to end. While it streams, 73
   keys are typed into the composer: `nextFrame` is keydown to the first task after the next frame (rAF then setTimeout 0),
   `eventTimingMax` the Event Timing API's worst interaction.
6. **Scroll**: the long transcript scrolled from bottom to top 120 px per frame; frame intervals.
7. **Heap and DOM** after a forced GC on the Live view; elements with `backdrop-filter` and their share of the viewport.
8. **Idle**: 20 s with the window still on the Live view (the run idle, session open) and then on Home: main-thread task
   ms per second, style recalcs and layouts per second (`Performance.getMetrics`), process CPU, then a 5 s trace.

React commit counts come from a DevTools-hook stub installed before React loads. `--profile` adds one instrumented run
(per-component render counts by DevTools' `didFiberRender` rule, CDP CPU profiles); its timings are kept out of the
summary. `BENCH_TRACE_STACK=1` records the JS stack of forced layouts. `--projects N` seeds N projects. `--compare a.json
b.json ...` prints saved medians side by side.

**Machine**: Windows 11 (10.0.26300), Intel i7-13700F (24 threads), 16 GB, RTX 3060, 120/144 Hz display (frame interval
7 ms). The owner's own OrgAI build and other agent processes ran in the background throughout.

**Builds**: dev before = `8eed824b` (dev `e22b91f9` plus the benchmark script), Electron 45.4.1. dev after = this change on
top of that (no runtime-lead changes in it), Electron 45.4.1. v0.1.8 = `79956c23`, Electron 45.2.3. v0.1.6 = `3ea79d04`,
Electron 45.1.0. Each column is 5 runs; medians.

**Noise**: two clean dev-before sets (B, C) and two dev-after sets (C, D) on the same build differ by 1 to 5 percent on the
traced metrics and by up to 30 percent on short view switches (Team 51 to 71 ms). A first dev set (A) overlapped the
runtime lead's benchmark and read 2 to 3 times slower everywhere; it is discarded and shows how much a concurrent load moves
these numbers. Differences inside those spreads are not called regressions.

## Results

| metric (median) | dev before B | dev before C | dev after C | dev after D | v0.1.8 | v0.1.6 |
|---|---|---|---|---|---|---|
| cold start to shell, ms | 1149 | 1173 | 1161 | 1146 | 1588 | 711 |
| cold FCP, ms | 380 | 380 | 380 | 376 | 280 | 200 |
| reload to shell, ms | 73 | 78 | 74 | 77 | 55 | 44 |
| reload main-thread busy, ms | 209 | 221 | 214 | 219 | 104 | 69 |
| reload style + layout + paint, ms | 96 | 100 | 98 | 102 | 18 | 13 |
| stream wall, ms | 14304 | 14187 | 9531 | 9568 | 11826 | 9388 |
| stream main-thread busy, ms | 12415 | 12318 | 7520 | 7550 | 9534 | 6621 |
| stream layout, ms | 6447 | 6424 | 2805 | 2759 | 3824 | 2539 |
| stream style, ms | 1020 | 1001 | 313 | 325 | 453 | 272 |
| stream script, ms | 3427 | 3442 | 2785 | 2808 | 3294 | 2494 |
| stream layouts (count) | 1272 | 1253 | 859 | 861 | 1030 | 950 |
| typing next frame median, ms | 27.6 | 25.3 | 12.6 | 12.0 | 9.9 | 5.5 |
| typing next frame p95, ms | 1242 | 1251 | 40 | 42 | 257 | 43 |
| typing worst Event Timing, ms | 40 | 40 | 40 | 48 | 40 | 24 |
| scroll worst frame, ms | 27.6 | 20.9 | 7.1 | 7.1 | 7.1 | 7.2 |
| idle Live: main thread, ms/s | 25.2 | 25.3 | 5.7 | 5.8 | 11.2 | 9.2 |
| idle Live: style recalcs/s | 40.8 | 40.5 | 4.4 | 4.5 | 11.4 | 12.1 |
| idle Live: layouts/s | 5.8 | 5.8 | 0 | 0 | 1 | 1 |
| idle Home: main thread, ms/s | 2.5 | 2.7 | 2.7 | 2.7 | 3.3 | 2.5 |
| view: open project, ms | 144 | 142 | 144 | 149 | 16 | 9 |
| view: Home, ms | 23 | 24 | 24 | 23 | 14 | 4 |
| view: Settings, ms | 11 | 12 | 12 | 12 | 3 | 2 |
| view: Team, ms | 71 | 51 | 57 | 56 | 62 | 50 |
| view: Live after the run, ms | 465 | 461 | 458 | 459 | 424 | 356 |
| JS heap after the run, MB | 22.1 | 22.1 | 21.8 | 21.8 | 19.0 | 15.0 |
| DOM elements on Live | 2925 | 2925 | 2925 | 2925 | 2843 | 2781 |
| backdrop-filter elements (viewport share) | 6 (0.46) | 6 (0.46) | 6 (0.46) | 6 (0.46) | 0 | 0 |
| entry JS / entry CSS, MB | 6.87 / 1.12 | | 6.88 / 1.12 | | 5.65 / 0.70 | 3.99 / 0.45 |

Stream wall time is set by both processes and by the mock's own pacing (the scripted minimum is 6.1 s); compare the
renderer columns (busy, layout, style, typing) across versions, not wall time alone. Raw per-run numbers are in the JSON
files the script writes (`bench-results/renderer/`, git-ignored; this round's files were kept outside the repository).

## Findings, ranked by measured size

**F1. Forced layout on every streamed event in the transcript follow (fixed).** `lib/useTranscriptFollow.ts`: the
`contentKey` layout effect called `onContent()` right after each commit, which reads `clientHeight` / `scrollHeight` and
forces a whole layout. Traced with layout stacks: 414 forced layouts in the stream costing 4,776 ms on dev against 2,693 ms
on v0.1.8 (the same mechanism; each layout now touches 2,287 objects instead of 1,844 and costs 11.5 instead of 6.5 ms, after
the overhaul's restyle). The renderer was saturated (busy about equal to wall time), so typing waited behind it: p95 1.25 s
from keydown to the next frame. Fix: the follow runs once per frame in a `requestAnimationFrame` (before that frame's style,
layout and paint, so the list still moves in the frame the content appears); cancelled on unmount. After: stream layout
6.4 to 2.8 s, busy 12.3 to 7.5 s (below v0.1.8's 9.5 s), typing p95 1,251 to 42 ms (v0.1.8 257 ms), scroll worst frame 21 to 7 ms.

**F2. The run header fold measured on every render (fixed).** `components/RunMeta.tsx` `useMetaFold` compared the line's
`innerHTML` after each render and, when it differed, cleared every fold and re-folded reading `scrollWidth` after each step.
The wall-time chip changes the markup every second and every event, so it measured every time: 234 forced layouts (615 ms)
in the stream and, at idle on the Live view, 25 ms/s of main thread and 41 style recalcs/s against 11 on v0.1.8 (the fold is
new since v0.1.8). Fix: measure after a render only when `foldKey` (read without layout) changed; otherwise only from a
ResizeObserver on the line, every chip and the children of `display: contents` wrappers; an observer pass first checks
read-only whether the fold still holds (`stillHolds`); the wall time and "Started" chips are their own components so the 1 s
tick re-renders one chip instead of the whole line and its popover. The Reviewer's two High findings on the first version
(the team files pointer inside a `display: contents` wrapper was invisible to the observer; the "more" menu's permission
words could go stale) are fixed. After: idle Live 25.3 to 5.8 ms/s (v0.1.8 11.2), recalcs 40 to 4.5/s, layouts 5.8 to 0/s.

**F3. Every transcript row re-rendered on every event (improved; also present in v0.1.8).** The profile counted 19,724
`ToolUseRow` and 18,993 `ToolResultRow` renders for 511 rows (v0.1.8: the same), because `App` and `LiveRunView` subscribe to
`s.runs` and re-render on each event. `Markdown` was already memoised; the two tool rows now are too (all props are stable
references from the stored entry). Stream script time 3.44 to 2.79 s together with F1 and F2.

**F4. Startup style, layout and paint (measured, not fixed).** Reload: 96 to 102 ms of style + layout + paint on dev
against 18 on v0.1.8; total busy 214 against 104 ms; FCP 380 against 280 ms. Paint alone is 32 against 2 ms. The overhaul's
entry CSS is 1.12 MB (0.70 on v0.1.8, 41,500 lines, 151 container rules) and the Live view has 6 `backdrop-filter` layers
covering 46 percent of the viewport (none on v0.1.8). Not attributed further: a test with the glass switch off and a CSS
split would show which part matters. Script evaluation did not regress (51 against 48 ms) although the entry chunk grew from
5.65 to 6.88 MB: Chromium's code cache and lazy parsing absorb it, so code-splitting the views is not justified by these
numbers. Cold start to shell is faster on dev than on v0.1.8 (1.15 against 1.59 s) and slower than v0.1.6 (0.71 s); that is
mostly the main process (runtime lead).

**F5. Opening a project waits on main (main-side, reported).** Sidebar row to project Home settles in 142 to 149 ms against
16 ms on v0.1.8; the renderer is idle for most of it (CPU profile: 7 ms of work). Home waits on `gitInfo.summary` (git in
main, about 115 ms) and `runs.usageOverview`, which v0.1.8 did not call; the loading state shows meanwhile. The runtime lead
made `gitInfo.summary` run its git reads in parallel (about 115 to 76 ms); not in the "after" columns here.

**F6. Many projects at startup (measured, candidate).** With 40 projects (3 runs, dev after against v0.1.8): reload to
shell 160 against 58 ms, renderer busy in the first 1.8 s 692 against 200 ms (style + layout + paint 325 against 46), 109
against 59 commits, Home settles in 41 against 17 ms; cold start to shell 1.36 against 1.55 s. With 1 project dev reloads in
72 ms, so each project adds about 2 ms to reaching the shell and about 12 ms of later main-thread work. The Dashboard's
per-project calls (`maintenance.listWorktrees` and the team review seed per project, `components/dashboard/useProjectSignals.ts`)
already start after first paint through a 3-in-flight queue, so they do not delay the shell; each answer is a separate store
update that re-renders the Dashboard and lays out 40 tiles. Candidate: coalesce those answers into one update per frame.
Not done because the attribution of the 692 ms between tile rendering and those updates was not measured. `usage.refresh`
at Home mount is skipped on the mock adapter (`useLimitEntries`), so the 1.7 s the runtime lead saw cannot be measured here;
it is an asynchronous effect after mount and does not block the renderer. `auth.status` is the last await of store `init()`
and nothing renders behind it.

**F7. Small view-switch differences (measured, left).** Home 23 against 14 ms, Settings 12 against 3 ms, Live (before a run)
17 against 11 ms; Team and App settings are equal or faster. These are tens of milliseconds and partly page arrival motion
(the overhaul's rise on route change); not worth a change without a user-visible delay.

**F8. Idle Home** is equal across versions (2.5 to 3.3 ms/s). No timers or animation loops run while the window is still on
Home; the one infinite animation in every version (`breathe` on a status dot) costs the same 4 to 5 style recalcs/s in all.

**Live view after a long run** (mounting 511 rows) takes 460 ms on dev and 424 ms on v0.1.8: a pre-existing cost of an
unvirtualised transcript, within about 10 percent of the baseline; a candidate for virtualisation, not a regression.

## What changed

- `src/renderer/src/lib/useTranscriptFollow.ts`: the content follow runs once per frame (F1).
- `src/renderer/src/components/RunMeta.tsx`: fold triggers (`foldKey`, ResizeObserver incl. wrapper children,
  `stillHolds`), clock chips as their own components, menu reads the permission words from the DOM (F2).
- `src/renderer/src/lib/runMetaFold.ts` and its test: the unused `foldNeedsMeasure` removed.
- `src/renderer/src/components/TranscriptPanel.tsx`: `ToolUseRow` and `ToolResultRow` memoised (F3).
- `scripts/bench-renderer.mjs` and the `bench:renderer` npm script.

No behaviour, design, copy or accessibility change was intended; both themes and the `data-glass` switches are untouched (no
CSS changed). Reduced motion: the follow keeps its instant pins; nothing new animates.

## Verification

Typecheck, the touched unit tests (`runMetaFold`, `transcriptFollow`, `runSettings`: 84 passed), `npm run build`, and on
the final build `e2e/layout.mjs`, `e2e/runs.mjs` (run header fold, transcript), `e2e/assistants.mjs` (conversation layout
follow) and `e2e/run-hold.mjs`: all checks passed. The benchmark above. Reviewer: two passes on the diff; first pass two High (fold
triggers) fixed, second pass no Critical, High or Medium.

## Unverified and open

- Known Low gaps in the fold: a folded clock chip whose text shrinks stays folded until the next line render or resize; a
  folded clock chip's row in an open "more" menu does not tick. A commit made inside another rAF callback would follow one
  frame late (none found).
- The `stillHolds` refinement from the second review (test the chip folded last; a wrapper's width from its children) was
  made after the "after" sets; it only removes redundant passes in narrow windows and was checked by e2e, not benchmarked.
- Narrow-window folds (1024 px and below) were not walked by hand; `e2e/runs.mjs` covers the header at its sizes.
- Not measured: macOS, a software GPU (CI), real providers, `usage.refresh` with a real connection, screen readers.
- Startup paint and style (F4) and many-project startup (F6) are candidates with numbers, not fixes.
