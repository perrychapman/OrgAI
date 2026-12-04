# UX review: canvas drawer and run facts in the conversation dock

- Reviewer: OrgAI UX Researcher. Build: commit 480f4e95 (`npm run build` in a worktree, node_modules junctioned to the main checkout).
- How: `ORGAI_MOCK=1`, fresh temp data dir per walk, driver scripts on `e2e/lib.mjs` (`e2e/shots/ux/canvas-drawer/walk1..5.mjs`, gitignored). 1600x1000 and 1024x640, dark and light via `data-theme`. Mouse first, then one keyboard pass at 1600x1000 (Tab order, Enter/Space on the toggle, Run details with Escape, hide/show dock). Prompts: `Plan and staff the work [mock:staffing]` (with `[mock:exec-slow]` once).
- Compared with: the brief's description of the change and the earlier baseline findings H1, H2, H3, M1, M3.
- Shots: `e2e/shots/ux/canvas-drawer/` (names below).

## Verdict: MOSTLY FIXED, one new High

The drawer does what was asked. It is small, floats at the top-left, holds only status, scene, fit/zoom, View and the conversation button, and never covered Pocket Office or Factory Floor controls at either size. Collapse works by mouse, Enter and Space, and keeps focus on the toggle. With the dock hidden and the drawer collapsed you can still get back (Conversation button with "(new)"). The facts moved into the dock header with plain labels. The one serious problem: permission mode is now shown nowhere on screen while the dock is open, because the dock header drops it on the assumption that the composer row shows it, and the composer row clips it.

## Status of baseline items

| Item | Status | Evidence |
| --- | --- | --- |
| H1 run vs agent figures unlabelled | Mostly fixed | Run facts read "Cost $0.00285", "3 agents", "Plan: 2 of 2 steps"; agent row reads "Tokens: 1.6k in, 40 out / Status: Idle". See M1: with an agent selected the run facts still sit under the agent's name. `agent-selected-1600-dark` |
| H2 unlabelled folded values at 1024 | Partly fixed | Folded facts are in a "... 2" menu with aria-label "3 more details about this run", menu lists "Open for 4s", "Started just now". The button shows a bare number. See M2. `more-menu-open-1024-light` |
| H3 fold not re-measured on dock hide | Fixed | Hide then show dock at 1024: header returned with the same fold ("... 2"), no stale chips. `dock-back-1024-dark` |
| M1 unclear chips | Mostly fixed | "Running for 1s", "Open for 19s", "Ran for 18s", "Started 1 min ago". Still bare "3 working", "1 working 2 ready" (M2). |
| M3 stats vanish when dock hides | Fixed | Run details (i) button in the drawer opens a popover with every fact labelled, including Model and Permission. `details-popover-1600-dark`, `details-popover-1024-light` |

## Findings

### High

**H1. Permission mode is not visible anywhere with the dock open (clipped chip, header omits it).**
- Did: started a run, looked at the composer settings row at 1600x1000 and 1024x640 (dock open).
- Saw: the row "Model: Opus . ..., Effort: Model def..., Permission ..." runs past the dock. Measured at 1600: Permission button spans x 1502 to 1766 in a 1600 window; at 1024 it spans 1029 to 1293 in a 1024 window. At 1600 it shows as a cut "Permission"; at 1024 it is entirely off screen. The dock header omits permission by design because the composer row "shows it". Only the Run details popover (dock hidden) or the conversation layout (where the row has room) shows it. The run was "Go ahead within the rules" (unattended-ish mode), the setting a user most needs to see.
- Shots: `graph-1600-dark`, `graph-1024-light`, `conversation-1024-light` (same row fully visible in conversation layout).
- Fix: show permission in the dock header whenever the composer's permission chip is not fully visible (measure, as the fold does), or let the settings row wrap or scroll. Recommended copy for the header chip: "Permission: Go ahead within the rules". Also shorten the model chip so both fit: "Model: Opus".

### Medium

**M1. With a non-lead agent selected, the dock header still shows run-level facts under the agent's name.**
- Did: clicked Reviewer on the org chart.
- Saw: title "R1 Reviewer reviewer" (role repeated), then "Cost $0.00285 / 3 agents / Plan: 2 of 2 steps" (run totals), then the agent row "Model: Claude Sonnet 4.5 (claude-sonnet-4-5) / Tokens: 0 in, 0 out / Ran for 1s / Status: Done". The only cost on screen is the run's, directly under the agent title, so it reads as the agent's cost. No agent cost line appeared (mock agent had 0 tokens; I could not tell whether a cost row exists for priced agents).
- Shot: `agent-selected-1024-light`, `agent-selected-1600-dark`.
- Fix: prefix the run row, for example "Whole run: Cost $0.00285 . 3 agents . Plan 2 of 2 steps", or label the agent row "This agent". Title: "R1 Reviewer" without the repeated lowercase role. Drop the raw id "(claude-sonnet-4-5)" at 1600 (it disappeared at 1024, so it is inconsistent).

**M2. Bare numbers: the "more" button and the working/ready chips.**
- Did: 1024 dock open; early in a run at 1600.
- Saw: a "... 3" / "... 2" button (the number changes from 3 to 2 as time facts leave); aria-label is good ("3 more details about this run") but sighted users get a number with no noun. The chips read "3 working", "1 working 2 ready" next to "1 agent" early in a run, then "3 agents". "1 agent" beside "1 working 2 ready" does not add up.
- Shots: `more-menu-open-1024-light`, `run-early-1600-dark`.
- Fix: button text "More" with the count as a badge, or "+2 more". Chips: "2 of 3 agents working" and use one agent count (include reports that are still being staffed).

**M3. Run details popover: focus and Tab.**
- Did: Dock hidden, focused Run details, Enter, Tab, Escape.
- Saw: focus jumps to the "Plan: 2 of 2 steps" button (the first focusable row), not to the panel, so nothing announces "Run details". Tab leaves the popover into the canvas theme button while the popover stays open. Escape with focus inside returns focus to Run details (good). Escape after Tab leaves focus on the theme button.
- Fix: give the panel `role="dialog"` or `group` with name "Run details" and focus it on open, close it when focus leaves, keep Escape returning to the Run details button.

### Low

**L1. Layout button is icon-only and its tooltip is odd with the dock open.** Dock open shows a speech-bubble icon with name "Show conversation" although the conversation is already in the dock; in the conversation layout it becomes an org-chart icon named "Show agents" (focus stayed on it, good). Suggested names: "Full-width chat" / "Back to canvas", or show text "Chat" / "Canvas" at 1600. Shots: `graph-1600-dark`, `conversation-1024-dark`.

**L2. Zoom -/+ only when the dock is hidden.** Dock open shows Fit only; the dock-hidden drawer shows Zoom out, Zoom in, Fit (`dock-hidden-1600-dark`). Keyboard users with the dock open need View for zoom. Keep one set at both widths or say it lives in View.

**L3. Ended run vocabulary.** After End session the drawer and node say "Stopped", the dock row says "Status: Done", the header "Ran for 18s". Use "Ended" or "Stopped" in all three. `ended-1600-light`.

**L4. Cost precision.** "$0.001425" in the header and node while later "$0.00285". Round to 4 places or "Under $0.01".

**L5. Pocket Office at 1024x640 is cramped.** Drawer plus "Find a person / All Working Waiting" row leave about 250 px for the building; the zoom pill overlays a person at bottom-left. "Back to office" in the dock showed an orange outline and a tinted band (cause not confirmed, may be focus or an attention style). The drawer itself covered nothing: office controls at y 142 to 174, drawer ends y 128 (measured). `pocket-office-1024-dark`.

**L6. Cost of a cut Model chip.** "Model: Opus . ..." truncates at both sizes; exact id is in the tooltip. Acceptable, mention only because it competes with H1 for the same row.

## What worked (observed)

- Drawer geometry: inset at 244,94 (1600) and 68,94 (1024), no horizontal page scroll, scrollWidth equals clientWidth in every state.
- Keyboard order: run tabs, New run, Interrupt, End session, drawer toggle, scene switch, Fit, View, layout toggle, canvas nodes, plan strip, composer. Visible 2px focus ring on every drawer button in both themes (`kbd-focus-light-1600`). Enter and Space toggle; `aria-expanded` flips; focus stays on the toggle.
- Hiding the dock by keyboard moves focus to the Conversation button in the drawer; Conversation then returns focus to the reply box.
- Collapsed with dock hidden at 1024 and 1600: handle shows Idle plus Conversation with "(new)" (`collapsed-dock-hidden-1024-dark`). Collapsed state is remembered on reopening the run view.
- Ended run: drawer "Stopped", Run details shows "Ran for 18s", Model, Permission, "Started 1 min ago" (`ended-popover-1600-dark`).
- Factory Floor at 1600 and 1024: nothing covered (`factory-floor-1600-dark`).
- Light theme: drawer, popover and focus ring legible (`details-popover-1024-light`).

## Not driven

- A run that stays "Running" for long: the mock run reached Idle in roughly 5 seconds even with `[mock:exec-slow]`, so the Running pill and "Running for" were seen only for the first seconds.
- The dock as a rail (under 900 px): the window will not go below about 1008 px wide (880 requested, innerWidth 1008), so the rail state and its Run details button could not be reached. Only the dock-hidden path was seen.
- Keyboard pass only at 1600x1000; not repeated at 1024x640 or in light theme beyond the focus-ring shot.
- Scene shots in light theme only at 1024; Pocket Office 1600 light not captured.
- Screen reader speech, hover tooltips, reduced-motion and Pause motion with the drawer, and a pending permission or decision card in the dock header were not exercised.
- Cost row for a priced non-lead agent (mock agents showed 0 tokens).
