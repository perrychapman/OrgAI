# UX review: app redesign, run view (Live tab)

- Reviewer: UX Researcher (post-landing walk the app redesign asks for)
- Build: `67d51890` (dev, after the P12 run view merge), `npm ci` then `npm run build`, built app driven by throwaway scripts on `e2e/lib.mjs`
- How it ran: `ORGAI_MOCK=1` set as the first statement of every script; before every run the script read the sidebar and refused to go on unless it said "Mock adapter" (it did every time: "CONFIRMED sidebar says Mock adapter"). Fresh temp data dir per launch. No real provider was touched.
- Sizes and themes: 1600x1000 and 1024x640, dark and light (not every state in all four; the cell is given on each finding). Also 1440x900 dark for the comparison with the board. One keyboard-only pass (1024x640, light). Reduced motion once (1600x1000, light).
- Compared with: `docs/design/app-design-system/pages/Live.md`, `pages/RunTabs.md`, `screens/Live.dark.jpg`, `screens/LiveVolume.dark.jpg`, and `impl/P12.md` ("Where it differs from the spec", "Open"), `impl/P3.md`, `impl/F7.md` (read for context; the walk is of the running app).
- Screenshots: `e2e/shots/ux/runview/` (gitignored, not committed). Names are quoted on each finding. Walk scripts sit in the same folder and are not committed.

## Verdict: PASSES WITH MEDIUMS (no High)

The run view does what the page asks. I could say what every agent was doing, answer decisions without the page moving, change model, effort and permission from the message box, interrupt, end and continue, and use all tabs. A decision never took focus from the text box, a double click and a held Enter each answered exactly one card, pan and zoom were never undone by new agents, "Fit" and key `0` brought the view back, and every action that spends or weakens a gate (Skip all checks, Add to the limit, Resume now, model switch while a reply runs) asked first. Unknown cost was never shown as $0 on the context row.

What a user will trip on: names that differ between the chip and the menu (permission "Auto" vs "Go ahead within the rules"), an effort picker that promises one thing and refuses another, a hold card that says "Paused" on a run that has ended, the pinned decision leaving no conversation at 1024x640, the Files tab opening a pane over the canvas, Plan rows with no durations, and Usage "Wall time" disagreeing with the context row. None loses work. No finding blocks a task.

## Findings

### Medium

**M1. Effort picker promises an interrupt, then refuses with a different instruction**
- State: running run with two active reports. 1600x1000 dark. Shot: `g1-big-effort-picker.png`, `g1-big-effort-after.png`.
- Did: Effort chip, choose "Extra high" while the lead and a report were working.
- Happened: the picker's footer reads "Choosing a level interrupts the current reply, after you confirm." Choosing did not ask or interrupt. A warning line appeared under the chips: "Wait for the active reports to finish before changing the effort." with a "Try again" button. The picker lists Low to Max but not "Model default", the value shown on the chip, so the current value is not in the list.
- Expected: the footer to tell the truth before the choice, and no way to return to "Model default".
- Recommended copy: footer "Effort changes between turns. While reports are working, wait for them to finish." Add an option "Model default".
- Spec: effort control is F7's; P12 does not mention this.

**M2. Permission chip names do not match the menu or the confirmation**
- State: running run, project default mode. 1600x1000 dark, 1024x640 light. Shots: `g1-big-perm-picker.png`, `g2-interrupted.png`.
- Did: read the chip, opened the menu, chose "Never ask".
- Happened: the chip said "Auto". The menu's current row is "Go ahead within the rules · Project default" and its description ends "Mode name: Unattended." After choosing "Never ask" the chip said "Strict" and the status line said "Permission mode is now Never ask." The ended-run chip said "Next message: Strict". The keyboard name of the chip is "Permissions: Go ahead within the rules, mode name Unattended", which does not contain the visible word "Auto" (label in name). Descriptions also end with internal mode names ("Mode name: Bypass all prompts.").
- Expected: one name per mode wherever it shows.
- Recommended: chip shows the same short words as the menu titles ("Within the rules", "Never ask", "Edits free", "Ask first", "Plan only", "Skip checks") and the accessible name starts with the visible text. Drop the "Mode name: ..." sentences from the menu.
- In impl/P12.md: no. Live.md 11.6 says short chip values need a list from the owner.

**M3. Interrupt: the user's message disappears with no word about it**
- State: running run, message typed while it ran. 1600x1000 dark. Shot: `g2-interrupted.png`.
- Did: sent "Please also update the docs", pressed Interrupt turn.
- Happened: status went to Idle at once, the button greyed. The stream ends with my message and nothing after it: no line saying the turn was interrupted and no reply. I cannot tell whether the agent read the message. Interrupt did not ask first (consistent with its help "Stops this turn. The session stays open.").
- Expected: a quiet line in the stream where the turn stopped.
- Recommended copy: "You stopped this turn. The session is still open. Send a message to carry on."

**M4. Hold card says "Paused" when the session has ended**
- State: budget stop with a $1 per-run limit (set in Spending limits). 1600x1000 dark and 1024x640 light. Shots: `j1-budget-stop-big-dark-hold.png`, `j1-budget-stop-small-light-hold.png`.
- Did: waited for the run to stop at its limit.
- Happened: context row "Stopped at its budget limit R1 · 1s · $0.0014 of $1"; actions row shows only "Org retrospective" (violet, primary); the message box says "Session ended just now. Send to continue with its memory."; the agent says "Failed". The card above says "Paused", "Nothing is lost while it waits" and "Paused at the $1.00 limit for this run". Four words (Stopped, Paused, ended, Failed) for one state. The card also reads "Spent $0.00" next to the sentence's $0.0014 (mock cost never reaches the cap; a real run would read near $1.00, so this part is mock only).
- Expected: one word, and the way forward first.
- Recommended copy: title "Stopped at the $1.00 limit for this run", badge "Stopped", reassurance "Your work so far is kept."; agent card "Stopped at its limit" instead of "Failed".
- What I could do: "Add and continue" asked "Add $1.00 to this run? The run continues and can spend up to $1.00 more. Your project limits still apply." with Cancel first. Good.

**M5. Hold card pushes its main action below the fold at 1024x640**
- State: the same budget stop. 1024x640 light. Shot: `j1-budget-stop-small-light-hold.png`.
- Happened: the card is 406 px tall under a 240 px canvas; "Add and continue" is below the window edge, only the two choice rows show. A first-time user sees a card with two radio options and no button.
- Expected: the button visible at rest, as `e2e/run-hold.mjs` checks at 1024x700.
- Recommended: at heights under 700 fold the three stat boxes (Spent / Limit / Since) into one line, or pin the action row to the bottom of the card. I did not check whether the tray scrolls.

**M6. Decision pinned under the stream leaves no conversation at 1024x640**
- State: `[mock:fatigue]`, one permission waiting. 1024x640 light, and 1600x1000 dark. Shots: `d1-small-light-decision-while-typing.png`, `d1-big-dark-decision-while-typing.png`.
- Happened: at 1600x1000 the stream was 61 px tall (about two lines), the card 427 px. At 1024x640 the stream was 5 px: no conversation visible, the card is compact and the whole thing fits (card 248 px, message box 125 px, selectors reduced to model, effort, permission; goal chip and "Replying to" line gone). The card was fully readable and all buttons visible, so the task is not lost, but "what did the agent say before asking" is not on screen.
- In impl/P12.md: partly (the compact rule and what gives way are described; the 5 px figure is not).
- Recommended: keep one line of context above a compact card, for example the agent's last sentence, as the card's first line: "Orchestrator was running the tests when it asked."
- What worked: while I typed, nothing took focus (the textarea kept it, the value kept every character), nothing moved under the pointer (card position unchanged), and the top bar showed "Needs you 1".

**M7. Opening the Files tab covers the canvas with a pane and auto-previews a file**
- State: run with outputs (`[mock:outputs-all]`). 1600x1000 dark. Shots: `h1-big-dark-files.png`, `h1-big-dark-agents.png`.
- Did: clicked Files in the side panel (count "12").
- Happened: a preview pane opened over the right two thirds of the canvas, already showing "Budget.xlsx, 2 of 12" (I had chosen nothing), with a "10 more files arrived / Show" banner. The org chart behind it was cut off at the pane's edge. Switching to Agents left the pane open on top of the canvas, so the agent cards were half hidden while I was reading the agent list. Rows end in a bare "Show" button; I could not tell what it shows.
- Expected: Files shows the list; the preview opens when I pick a file; closing the tab closes the pane.
- Recommended: open the pane only on a click; the pane's close button should also be reachable by Escape (not tested); label row buttons "Preview".
- Not driven: "Changed in the repository" line counts, see Not driven.

**M8. Plan tab shows no step durations**
- State: `[mock:exec-plan]`, finished run. 1024x640 light and 1600x1000 dark. Shot: `l1-plan-tab-done.png`.
- Happened: each row says "Done" on the right. No "1m 12s". RunTabs.md says Plan rows carry durations. Also at 1024x640 the Plan list gets about 190 px (two rows and a cut third) because the message box takes 170 px.
- Cannot tell if the mock supplies step start times (P12 says they come from `PlanStep.startedAt`); a live run was not available.
- Recommended copy: "Done · 1m 12s" and, for the running step, "Running · 40s".

**M9. Usage "Wall time" disagrees with the context row**
- State: finished and running runs. 1600x1000 dark. Shots: `h1-big-dark-usage.png`, `h1-big-dark-plan.png`.
- Happened: the context row said "17s" while the Usage tile read "Wall time 4s"; another run said 15s and 1s. Usage is the agents' working time, the row is the elapsed time.
- Recommended: rename the tile "Working time" and say "agents' time" in its caption, or show the same number.
- Cost: unknown cost was never shown as $0 in the sentence ("$0.0014 of $1", "$0.0029"). One caveat: the budget-stop run showed "0% of the $1 run limit" and "Spent $0.00" for $0.0014, and the factory-floor run listed 35 agents as "Nothing spent" with no sign the cost was unknown. Both are mock data; I could not tell zero from unknown there.

**M10. After zoom or pan, new agents appear off screen with nothing to say so, and there is no minimap by default**
- State: running deep tree. 1600x1000 dark. Shot: `b1-after-wait.png`.
- Did: wheel-zoomed to 174% and dragged; waited for the lead and two reports.
- Happened: the view did not jump (viewport transform identical before and after, 11 s apart; good). Two new agents arrived below the visible area. The only signs: "Agents 4" in the tab and lines in the conversation. No minimap was on the canvas at any size (the board shows one top-right); it exists only as the Settings canvas option, which was off in a fresh profile. "Fit" brought everything back in one press (and key `0` did the same).
- In impl/P12.md: it says the minimap is built top-right; that it is off by default is not recorded.
- Recommended: while the user has moved the view, show a small chip in the drawer: "2 new agents off screen · Fit". Turn the minimap on by default (as the board draws it) or say in the View menu where it lives.

### Low

**L1. Run details popover has blank rows.** `m1-run-details.png`. It reads "Running for 8s / Cost $0.00285 / (empty gap) / 3 agents / 3 working / Started just now": no labels on three rows, an empty band, and it covers the canvas drawer. The cost reads $0.00285 here and $0.0029 in the sentence. Recommended: label every row ("Time", "Cost", "Agents", "Started") and drop the gap.

**L2. A header row above the tabs ("Orchestrator, Open agent view") appears whenever one agent is selected,** including every tab, taking 40 px (`g2-interrupted.png` shows it at 1600; `l1-kbd-end.png` at 1024). The board has none. Not recorded in P12 (the details live in the Agents tab). Recommended: only show it on the Agents tab.

**L3. Focus is lost after Hide then Conversation.** Hide run panel (mouse), then the drawer's Conversation button: focus ended on `BODY`. Live.md 4 says keyboard activation moves focus to the message box. Recommended: also move it after a mouse show.

**L4. Ctrl+. with the dock in the rail layout lands on "Details", not the first answer button.** At 1600 (dock hidden) Ctrl+. opened the dock and focused "Allow once". At 1024x640 with the sidebar expanded (rail layout) it focused "Details". One press either way. In the rail, "Needs you · 1 / Run npm test / Show" bar is obvious.

**L5. The "2 steps" badge on a permission card is unclear.** `d1-small-light-decision-while-typing.png`. It looks like plan steps. If it means something else, say so: "2 requests waiting".

**L6. Cost with six decimals on cards ("$0.001425") and in the Agents rows without labels** (the two numbers per row, "2.5k" and "$0.004275", have no caption). Recommended: round to the same precision as the context row and add "tokens" / "cost" captions in the header row of the list.

**L7. A finished-agent fold ("+ 3 finished") is two tab stops** (the group node, then its chevron button "Show reports under Orchestrator"). Reachable both by mouse and keyboard (Tab 5 and 6 from Fit); Enter on the button unfolded it. Recommended: one stop.

**L8. Plan tab text "Auto-continued 0 times (limit 40). When the orchestrator stops with steps left, OrgAI nudges it to carry on..."** is internal machinery. Recommended: "OrgAI will ask it to carry on if it stops early (up to 40 times)." or hide at 0.

**L9. "Continued right away" and "(Continued 12/13/2026, 10:30:58 AM)" appear in the stream after End session then Send.** Recommended: "You continued this session." with a time in the user's format.

**L10. 39-agent view at 78% zoom has about 8 px text** (`j1-factory-floor-pause-big-dark-hold.png`). Zoom and Find work; this is the price of the one-row layout. Recommended: a minimum label size of 11 px with a taller layout, or say "78%" in a way that suggests zooming.

**L11. The message box heading moves.** "Replying to Orchestrator" sits above the field at 1600 and 1440, below it at 1024x640 (`l1-plan-tab-done.png`). Recommended: one place.

**L12. No count on the Needs-you status line.** "Needs you R1 · planning · 4s" says nothing about what or how many; the sidebar and tab strip do ("1 needs you"). Recommended: "Needs you · permission to run npm test".

**L13. The context row says "planning" for a run that has agents working but no plan, and for a run that finished its reply.** Recommended: "no plan yet" or "working".

## Answers to the walk tasks

- **Several agents, who does what, who waits.** Each card shows status word, an activity line ("Delegating to implementer", "Asked: Editing README.md"), tokens, cost, time. The waiting one is amber with "Needs you" and what it asked. Status of agents matched the run: a lead "Running" while a report "Needs you" (run "Needs you"), "Idle / Waiting for your reply" while the run said Idle. One mismatch: after a budget stop with no cap set the run said "Idle" while its only agent said "Failed / max budget usd" (raw words; see Not driven on how likely that is in a real run).
- **A finished agent after three have finished.** They fold into "+ 3 finished $0.0057" 6 s after the last ended. By mouse: click the group's chevron (unfolds). By keyboard: Tab reaches the group node then its button; Enter unfolds. Also by the Agents tab list (filters All / Working / Finished / Needs you worked; the search box narrowed to one row; empty state "No agents in this view.").
- **Move and zoom, new agents, fit.** No jump (M10). Fit button (and `0`) refits. Keys `+` `-` `0` worked on the focused node.
- **Decision while typing.** Nothing took focus, nothing moved, no scroll (M6). Collapsed panel: a bar under the canvas "Needs you · 1 · Run npm test · Show", one click or one Tab stop; Ctrl+. opens and focuses Allow once in one press. At 1024x640 the panel is open by default and the card is in it. Rail layout (sidebar expanded at 1024): the bar, 9 Tab stops from End session or Ctrl+. (1 press). Window narrower than the 1024 minimum could not be set (see Not driven).
- **Several permission requests.** Three cards in a row, each named by agent and command ("Run npm test" / "Edit README.md, Outside the project" / "Run npm test, You have allowed this once before"). Double click answered one card and left the next; six held Enter presses answered one card. Good.
- **Model, effort, permission from the message box.** Model: the picker says "Choosing a model interrupts the current reply, after you confirm." and the dialog "Interrupt the reply and switch model? ... Your draft stays unsent." (Interrupt and switch). Ended session: "Next message: Opus". Effort: M1. Permission: change applied at once with "Permission mode is now Never ask." (M2). Making it ask less ("Skip all checks") asked: "Let this run act without asking? Bypass skips every prompt and check, including shell commands and edits outside the project. Open cards still wait. Use it only on a folder you can restore." with "Keep current" and "Use bypass". Good.
- **Interrupt, End session, continue.** Interrupt: no dialog, Idle (M3). End session: no dialog (its help already says it stops all agents), status "Stopped", composer "Session ended just now. Send to continue with its memory.", chips become "Next message: ...", Org retrospective becomes the one violet action. Send after that: status Running again, stream "Continued right away" (L9). Each button did what its words said.
- **Tabs.** Conversation: the whole team's stream. Agents: list, filters, details. Plan: steps (M8). Usage: cost against the limit ("0% of the $1 run limit" when a cap exists; no limit line when none), tokens, spend chart, where it went. Files: M7. Logs: All / Warnings / Errors filters, Copy; "No lines at this level." when empty. Knowledge: not driven.
- **Side panel.** Drag right: 360 px (canvas 960); drag left: 720 px (canvas 600); double-click: 448; keys End/Home/Enter: 720 / 360 / 448; `aria-valuetext` "448 px wide". Hide then show worked; the message box went with the panel while hidden (as specified).
- **Scenes.** Org chart, Pocket Office, Factory floor each kept the context row, drawer (scene chip, Files, View), panel, message box and the decisions bar. Panel header became "Back to office / Back to floor". `i1-big-scene-PocketOffice.png`, `i1-big-scene-Factoryfloor.png`.
- **Holds.** Budget stop: M4, M5. Usage limit (via `[mock:factory-floor-pause]`): "Waiting for your plan limit to reset", resumes at 11:41 AM, "In 1h 0m", "Auto-resume On", buttons "Resume now" and "Cancel auto-resume". "Resume now" asked "Resume now? Starts a new turn before the limit resets, so it can spend and may stop again. Work so far is kept." Good. Context row said "Paused R1 · 39 agents".
- **Reduced motion.** With motion on, 10 infinite animations ran on a two-agent run; with reduced motion 0, and no signal dots. Edge lines stay drawn.
- **Light theme.** Looked right at both sizes; the amber decision card and the violet focus ring were readable. No contrast measurement was taken.

## Keyboard pass (1024x640, light)

Tab order from the page top: panel Hide, Show thinking, the stream (scroll region), each tool disclosure, message field, Attach images, Model, Effort, Permissions, skip links, sidebar, top tabs, session tab, New run, Run details, End session (Interrupt skipped while disabled), canvas tools, scene, Files, Fit, View, layout toggle, the agent node, resizer, Open agent view, side-panel tabs. A first-time keyboard user lands in the panel before the canvas, which is odd but consistent. Panel tabs: ArrowRight moved and selected the next tab. Canvas keys `+`, `-`, `0` worked. Visible focus ring: yes on the node (double violet ring), the permission chip and buttons (not measured for every stop). The permission chip's accessible name does not contain its visible text (M2).

## Compared with the Live board (`Live.dark.jpg`, `LiveVolume.dark.jpg`)

| Difference a designer would notice | Where recorded |
| --- | --- |
| Send is a text button "Send", the board has an up-arrow icon | in impl/P12.md |
| Message box has a "Replying to Orchestrator" heading and a hint line above the field, placeholder "Your reply" (board: "Message the team", no heading) | not recorded in impl/P12.md (Live.md 3.7 keeps the mode label) |
| Four selectors that wrap to two rows at 1600, 1440 and 1024 (Model, Effort, Permission, Goal); board has three on one row | the fourth chip is in Live.md 3.7; the wrap and the value names ("Opus · Anthropic", "Model default", "Auto" vs "Opus 5.5", "Medium", "Risky actions") are not recorded |
| Tabs: Agents appears only with two or more agents, Plan always, Knowledge only for engagements; board shows seven | Live.md 3.6 (conditional), not in P12 |
| Step bar: only once a plan exists; before that nothing (board t6 shows "Planning / Reading the request") | not recorded (Live.md 3.5 says both) |
| Minimap: none on the canvas by default; the board has one top-right | not recorded (P12 says built top-right) |
| Header row "Orchestrator / Open agent view" above the tabs when one agent is selected | not recorded (L2) |
| Decision card is a block pinned under the stream, not an inline item | in impl/P12.md |
| Agent cards 240 px with handle, model, cost; board 184 px with tokens and time | in impl/P12.md (width); cost in the foot not recorded |
| Hold card centred under the canvas, narrower than it | not recorded |
| Drawer has a "Files" toggle and a layout toggle (speech-bubble icon, name "Show conversation"); board has neither | kept per Live.md 3.4, not in P12 |
| 1-agent chart is centred with no "N agents" chip; volume layout shows "39 agents" chip but no "N working" chip | not recorded |
| Sidebar rows, "Replay demo" absent | out of scope / Live.md says do not build |

## Not driven

- **Knowledge tab and "Recorded by this run"**: needs an engagement project with a knowledge graph; not set up.
- **Changed-file line counts and opening a changed file**: the mock writes nothing to the repository, so "Changed in the repository" never had rows. I opened outputs (the Files list and the preview pane) only.
- **Org-change decision (`[mock:org-change]`), merge review, install, proposal and question cards**: only permission cards and hold cards were walked.
- **`[mock:rate-limit]`**: on the default script it did not stop the run; the usage hold was seen through `[mock:factory-floor-pause]` instead.
- **`[mock:budget-stop]` without a limit set**: showed a "Failed / max budget usd" agent, run "Idle", no hold card. I believe the app only ends this way when a cap exists, so I did not file it as a finding; with the cap set the card appeared (M4).
- **Rail at widths under the 1024 window minimum and the 760 px stacked layout**: the window would not go below about 1008 px wide. The rail was reached by expanding the sidebar at 1024x640 (run view under 900 px) and looked right. The 760 px layout was not seen.
- **Keyboard-only pass of a whole run** (start, answer, continue): partial; I tabbed the whole page and drove tabs, canvas keys and Ctrl+. by keyboard, but sent messages, answered cards and drove selectors partly by mouse.
- **Dark theme at 1024x640** for decisions and holds (seen in light), **light theme at 1600x1000** for decisions and holds (seen in dark).
- **Real providers, real run timings, screen reader speech, macOS.** All mock data. Step durations and "cost unknown" states need a live or richer mock run.
