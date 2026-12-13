# UX review: redesigned data and project-tab pages (post-landing walk)

Reviewer role: UX Researcher (docs/design/app-design-system/ORGAI.md section 1). No source file was changed.

## Header

- Build: `f13e355c` (`npm ci`, `npm run build`), the built app on the mock adapter (`ORGAI_MOCK=1`), a throwaway data dir, driven with throwaway scripts on `e2e/lib.mjs` (Playwright Electron). Token-free: no `scripts/smoke-*`, `e2e/setup.mjs`, `e2e/history.mjs` or `e2e/worktree.mjs` was run.
- Sizes and themes: 1600x1000 and 1024x640 (`setContentSize`), dark and light (`data-theme` through settings), every page in all four combinations at least once. One keyboard-only pass per page, at 1024x640 for most (Usage, History, Files, Knowledge graph, Team, Schedules); To-dos was driven by keyboard only for the edit step.
- Spec compared with: `pages/Usage.md`, `Trends.md`, `History.md`, `Files.md`, `Knowledge.md`, `Team.md`, `TeamRole.md`, `TeamAssistant.md`, `Todos.md`, `Schedules.md` and the "Where it differs" / "Open" notes of `impl/P2, P5 to P10`. I did not re-report what those notes already say unless it hurts a user more than the note says (flagged "known" below where that is the case).
- Data seeded: a code project "Walk code" and an engagement "Walk Acme"; mock runs (`[mock:no-price]`, `[mock:outputs]`, `[mock:knowledge]`, a plain run); an `ORGAI_MOCK_SCRIPT` that produced text, CSV, JSON, Markdown, Word and a three-slide deck; `[mock:todo-breakdown]`, `[mock:todo-propose]`, `[mock:schedule-draft]`. The mock puts every run on one day, so with the app closed I copied the run records at -1, -3 and -35 days (this is why History shows "Yesterday", "Thursday", "8 Nov" groups, and why three rows read "undefined (old)": that is my copying, not the app).
- Screenshots (gitignored, not committed): `e2e/shots/ux/tabs/`, named `<what>-<page>-<size>-<theme>.png`. Throwaway scripts are in the same folder.

## Verdict: PARTLY GOOD

The pages read well and the safety words are in the right places: an unknown cost is never shown as `$0` or summed as zero on any page I opened (Usage, Trends and History show "$0.064+", "At least", "Not priced", "3 runs have no known price"; the only `$0` on Usage is the chart's axis baseline), every Usage chart has a Table, "Run it again" opens New run with "Nothing is sent until you start", and drafts say "Nothing is scheduled until you press Create schedule". What matters most: at 1024x640 three pages stack a detail pane under a long list or chart, and the thing a click opens is off-screen with no cue (Team role panel, History run detail, Files detail), and the Team role panel's footer Undo is greyed out after every edit on all four tabs, so "change it and undo it" cannot be done. Two spending presses ("Check again" in AI review, and the created schedule's cost) do not tell the same story as the page around them.

One High finding (H1). It should become an issue before the next run starts.

## Findings, ranked

### High

**H1. Team, role panel at 1024x640: clicking a role appears to do nothing.**
- Page and state: Team chart, any role, 1024x640, dark and light. Shot: `after-enter-team3.png`, `p-role-1024-dark.png`.
- Did: opened Team, clicked the "Implementer" node (the hint in the page says "Click a role to edit.").
- Happened: the node gets a purple outline and a small toolbar (Add a report, Duplicate, Move, Remove). The role panel is not on screen: measured top of `role-panel` is 680 px in a 640 px window, and the page did not scroll. Focus stays on the node. Nothing says "details are below". I read it as "the click did nothing" until I scrolled. Pressing Enter on the focused node does scroll to the panel and focuses Name (good), and "Skip to role panel" works, so the keyboard path is fine; the mouse path is the problem.
- Expected: opening a role brings its panel into view, or at 1024 shows it beside or over the chart. How it felt: the chart is a poster at 1024 (it takes the whole first screen, then the "Ask the Architect" bar, then the hint), and the panel is a second page below it.
- Recommended: on a mouse or touch select at widths where the panel sits under the chart, scroll the panel's heading into view and move focus to it (the same as Enter does), and add a one-line status "Implementer opened below" for screen readers. Or at 1024 open the role panel as a right-side drawer over the chart. Hint copy while stacked: "Click a role to edit it. Its details open below the chart."

### Medium

**M1. Role panel footer Undo is never enabled for any edit on the four tabs.** (Known: TeamRole.md section "Open" 3 and impl/P10: "Undo for any field edit" is not built. Reported because it hurts more than the note says.)
- Page and state: Team, role panel, About, Model, Access, Teamwork, 1600x1000 dark. Shots: `model-changed-team4.png`, `access-changed-team4.png`, `team-changed-team4.png`.
- Did: on each tab changed one thing (appended a sentence to "What it does"; added a responsibility; changed the tier to Fast; unticked a tool group; turned "Can hand work to other roles" off) and looked for Undo.
- Happened: the footer reads "Saved ... Changes save as you edit ... Undo" with Undo greyed; its name is "Undo: nothing to undo" even though the change has just been saved. Waited 4 s: no change. Ctrl+Z does nothing outside the text field. The only way back is to remember the old value and set it by hand. My test edits stayed in the profile.
- Expected: a button that sits next to "Saved" should undo what was just saved. At least it should say what it can undo.
- Recommended: if field-level undo stays out of scope, replace the footer Undo with nothing on these tabs (show it only after add, remove, move and re-parent), or keep it and change the disabled tooltip to "Undo covers adding, moving and removing roles. Edits on this tab are saved as you type; change them back by hand." and the footer to "Changes save as you edit." Better: show the previous value after a change ("Tier changed from Standard to Fast. Change back").

**M2. History run detail and Files detail sit below the list at 1024x640, and selecting a row does not bring them into view (History).**
- Page and state: History (Runs), 12 runs; and Files (list, 10 files), 1024x640 dark/light. Shots: `detail-1024-hist3.png`, `page-files-1024-light.png`.
- Did: clicked yesterday's row "R8 · Check the notes API" in History.
- Happened: the row highlights; the detail (counts, "Open the run", "Run it again", "Continue from here", "What it left") is 1020 px down in a 640 px window; nothing scrolled, focus stayed on the row. Without scrolling to the bottom a user cannot find "Run it again" or what it would do. The same stacking is on Files: the preview is under the file list. With the keyboard, Files does move focus to the detail heading and scrolls (partly: heading at y=501, the preview itself still below), History does not. At 1600 both are side by side and fine.
- Recommended: same fix as H1 (scroll the detail heading into view and focus it on select when stacked; or collapse the list to the selected row). Copy under the stack: "R8 details are below the list" in the live region.

**M3. Team Suggestions dialog: the spending press has the same label as the free one, and it takes first focus.**
- Page and state: Team, Suggestions dialog ("Tools and skills for this team"), 1600x1000 and 1024x640. Shots: `pop-team6.png`, `ai-mode-team7.png`, `after-ai-press-team7.png`.
- Which check is free: "Quick check · free" (hint "Quick check matches your library to each role by what the role does. Free, takes a few seconds."). Which spends: "AI review · uses your plan" (hint appears only after you pick it: "AI review reads the repository and past runs to choose. Counts toward your usage."). I could tell before pressing anything, good. The toggle "Also look outside your library" says "Searches the internet (MCP Registry, anthropics/skills, GitHub). Unverified." and does not say whether it is free or spends; "Unverified" reads as a jargon warning.
- Problems: (1) the main button stays "Check again" in both modes; with AI review selected one press ran it, no extra confirm, no figure. (2) The dialog opens with focus on "Check again", so Enter on the first keypress after opening runs a check; in Quick mode it is free, but the mode can be saved as AI review (not tested). (3) The quick check has already run when the dialog opens ("Checked just now · quick check") without a press.
- Recommended copy: button "Run quick check (free)" / "Run AI review (counts toward your usage)"; initial focus on the dialog heading or the mode choice; toggle hint "Looks in the MCP Registry, anthropics/skills and GitHub. Suggestions from outside your library are not checked by OrgAI." Keep "Nothing is added until you press Apply."

**M4. Suggestions dialog empty result is a dead end.**
- Shot: `p-sugg-1600-light.png`, `p-sugg-1024-dark.png`.
- Happened: "1 signal from past runs will inform the choice." then "Nothing left to review", then a large empty area while the right column lists what was checked ("This project: nothing usable", "Curated connectors 38 found"). It does not say why nothing is suggested or what to do next.
- Recommended copy: "No suggestions for this team yet. Your library has nothing that fits the four roles. Try AI review, or turn on Also look outside your library." with the two as buttons.

**M5. Schedules: the draft quotes a cost, the created schedule says the cost is unknown.**
- Page and state: Schedules, draft from "Every Monday at 9 summarise support [mock:schedule-draft]", then Create, 1600x1000 and 1024x640. Shots: `draft-sched2.png`, `created-sched3.png`, `p-schedc-1024-dark.png`.
- The draft card says "Cost $0.0057 a run · about $0.0057 a week ... Each run spends tokens." After Create the page header says "1 schedule · 1 on · next run tomorrow 17:30 · Weekly cost unknown. No schedule has a cost basis yet." and the detail card "Weekly cost: Unknown". What the page tells you about cost, in order: the context line "a schedule spends tokens each time it runs" (good, before anything), the drafting hint "Drafting asks the assistant, so it uses the model and costs a little" (good), the draft estimate, then "Unknown". The estimate vanishes at the moment the user commits.
- Recommended copy for the created state: "About $0.0057 a week, estimated from your last similar runs. Not measured yet: the first run will show the real cost." Never show a plain "Unknown" next to an estimate the user has just accepted.

**M6. Knowledge: counts that do not add up, and an unlabeled filter.**
- Page and state: Knowledge list and graph, 1600 and 1024. Shots: `detail-know2.png`, `g-graph-1024-dark.png`.
- Happened: the list says "5 items · 2 links · 5 added this week"; the graph says "4 items · 2 links · 5 added this week" (the note is left out of the graph and nothing says so). Acme Corp's row says "1 link" but its details say "Linked to 2" (one Recorded, one Inferred), so a row's count is only recorded links. The chips "Everyone / You / Team" have no label; a first-time user cannot tell they filter by who recorded the item (the tooltip/name I read was only the words).
- Recorded vs inferred, answered: Jane Doe "works at this item", chip Recorded; "Legacy export format undocumented", chip Inferred, under "OrgAI found these by matching names in the text. They may be wrong." and a "Review the link" fold. That part is clear; in the graph a solid line is Recorded and a dashed line is Inferred, with a key. Good.
- Recommended: header in the graph "4 items (notes are only in the list) · 2 links"; row meta "1 recorded link, 1 inferred"; label the chips "Recorded by:" before Everyone / You / Team.

**M7. To-dos: dismissing a team suggestion cannot be undone.**
- Page and state: Chat To-dos, suggestion "Check the export format with Acme" from `[mock:todo-propose]`, 1600x1000 dark. Shot: `dismissed-todo3.png`.
- Happened: Add and Dismiss sit side by side; Dismiss removes it at once, focus moves to the add box, a toast says "Dismissed “Check the export format with Acme”." with no Undo. Nothing was found that brings it back.
- Recommended: "Dismissed “...”. Undo" for about 10 seconds, as Schedules does ("Undo is offered for 10 seconds"), or "Dismiss" -> "Not now" with the suggestion kept under a "Dismissed" fold.

### Low

- **L1. Usage "Table" view shows every empty day.** Month view: 13 rows, most "— / 0". Shot `table-usage3.png`. Suggest hiding empty days behind "Show days with no runs".
- **L2. History filter row wraps at 1024 and at 1600 light.** "Period" and "Export" fall onto rows of their own and push the first run down (`page-hist-1024-dark.png`, `page-hist-1600-light.png`). Wasted height at 640.
- **L3. History row actions.** "Open in Live" (a chip on the highlighted row), "Open" (each row) and "Open the run" (detail) are three names for similar things; the chip appears only on the selected row. Also the page says "Run it again" where the brief (and older docs) say "Try again": what it would do is stated well ("Opens New run with the same request. Model, effort, permission mode, goal and images are not carried over.") and pressing it only opened New run with the task filled in, nothing was sent.
- **L4. Trends at 1024.** The Runs / Trends switch sits alone in a roughly 70 px band above the period chips (`page-trends-1024-light.png`).
- **L5. Team toolbar at 1024 is icon-only** (Add group, Import, Theme, Layout, Start from, Team files): six unlabeled icons for a new user. I did not read their accessible names or tooltips at this size. At 1024 the zoom control also overlaps the Researcher node's bottom handle (`page-team-1024-dark.png`).
- **L6. Role panel, Model tab words.** "xhigh", "max", "Staffing details", and the exact model list offering "mock-lyric" (mock data). Suggest "Extra high", "Maximum", "Cost and speed details". Responsibility rows are cut off with no ellipsis ("...well-scoped tas", `x-team5.png`).
- **L7. To-dos empty state says the same thing twice in two phrasings.** "Say 'put that on my to-do list' in a conversation, or add one here." and the card "Say “add that to my to-dos” in Chat or in a run..." (straight vs curly quotes). Keep one.
- **L8. Schedules draft sentence stutters.** "Every Monday at 09:00, the Walk code team Every Monday at 09:00, summarises last week's support tickets." The chips already say when and who; the mock's free text repeats them. Probably mock content, but a real draft could do the same: strip the schedule words from the task text. "Pause all" is active when nothing is scheduled.
- **L9. Knowledge graph at 1024:** the kind-filter chip row scrolls sideways and hides Decisions and Risks; in the light graph the "Review the link..." line wraps centred with its arrow stranded left (`g-graph-1600-light.png`); "Inferred links" is Off yet a dashed inferred link is drawn for the selected item.
- **L10. Files list shows "Project plan v2"** for a file that the two runs made under the same name; not a bug I can prove (my script reused the title) but the list does not say which run each version came from.

## What worked (so it is not regressed)

- Usage: "Estimated cost $0.064+ / At least $0.064 / Not compared with the same days last month: some usage is not priced / Projection hidden: some usage is not priced / 3 runs have no known price. Costs are at least these figures." Periods Today, Week, Month, Last month all answered with their own comparison sentence ("Level with yesterday by this time", "No runs in October to compare", "Month closed"). Chart Table opens by Enter on the Table button (it becomes "Chart"), keyboard stops are sensible (one stop for the plot, arrows inside), and Export is a menu with "Copy as CSV" and "Save CSV..." that Escape closes with focus returning to Export. Efficiency and Runs-worth-a-look also have Tables. Unpriced figures never summed as zero.
- Trends (History): "9 runs in the last 30 days", "Estimated cost $0.043+", "3 runs not priced", Per day has Table.
- Files: each kind opened with the right controls: text/Markdown/Word have Find (a count "1 of 7" and Esc closes with focus back on Find), CSV has Table / Raw plus Filter rows ("30 rows . 7 columns"), JSON has Expand all / Collapse all, the deck has Present; Esc in Present closes it and focus returns to the Present button.
- Knowledge: Show in graph moves to the graph with the item selected and focus on the node.
- To-dos: "Break it down asks the model and may cost money. Nothing is added until you accept the draft." before the press; draft rows read "Add <title>", unticking changes the button to "Add 2 to-dos"; Edit returns focus to Edit; added rows are marked "Drafted by the assistant"; the draft header says "by the assistant . Not priced" (never `$0`).
- Schedules: Day, Time and "Runs as" are editable chips; changing 09:00 to 17:30 updated all three next-run dates at once; Create then Undo (offered 10 seconds, "Undo deleted only the schedule just created") worked with no stray state.

## Task log (found or not, steps, what misled, what the page said)

| Task | Result |
| --- | --- |
| Usage: what was spent this month, and what part is unknown | Found: "$0.064+ ... At least ... 3 runs have no known price". It does not say how much of the $0.064 the priced runs account for; a user can only tell it is a floor. |
| Usage: Today, Last month | Found, each re-labels the hero and comparison. |
| Usage: chart Table by keyboard, Export | Found; Enter on Table; Export menu by Enter, Down, Escape. |
| History: yesterday's runs, open detail | Found at 1600 ("Yesterday 3 runs . $0.014+"); at 1024 the detail is not visible (M2). |
| History: what "Run it again" does before pressing | The page says it in two lines under the button; pressing opened New run, nothing sent. |
| Files: one of each kind, Find, CSV Table/Raw, JSON tree, Present+Esc | All found (not driven: PDF, SVG, HTML, image notes). |
| Knowledge: open an item, show in graph, recorded vs inferred | Found; M6 for counts and labels. |
| Team: open a role, change and undo on four tabs | Opened (H1 at 1024). Changed on all four tabs; undo not possible (M1). |
| Team: Suggestions, free vs spends | Answered before pressing (M3). |
| To-dos: break down, edit one, add two, dismiss a suggestion | All done; no Undo on dismiss (M7). |
| Schedules: draft, change time, create, undo, cost | All done; cost story changes at Create (M5). |

## Not driven

- 760 px stacked layout, 1440 px comparison with the screenshots and reduced motion: not walked in this pass (the brief asked for 1024x640 and 1600x1000).
- Screen-reader speech: live-region texts were read from the DOM only ("Usage loaded. 12 runs, estimated $0.064+.", "Added 2 to-dos.", "Monday support summary created ..."); nothing was heard.
- Keyboard-only pass depth: one pass per page at 1024; I did not Tab through the whole Files detail (preview toolbars), the Team chart nodes with arrow keys, or the Knowledge graph nodes beyond the first 14 stops.
- Mock limits: no failed or running runs on History (so "Try again" for a failed run is not seen, only "Run it again" on a stopped one); no plan-limit data, no projection and no month with all runs priced on Usage; one-day history except for my copied records; Usage "Today" by the hour has only one busy hour; no real provider connection.
- Not opened: Team Catalog, Import, Layout, Theme and Start-from menus; Team assistant Ask; Files Select/bulk, Grid, HTML/PDF/SVG kinds, Versions and Notes tabs, Edit; Knowledge Add item, Add note, Edit, Retire, Delete; Schedules Edit, Run now, library, Pause all with several schedules, a due-time fire; the project To-dos tab's "Open Chat"; Usage Group by other than project, narrowing chips, "Show 9 more".
- Light theme keyboard pass: not repeated (dark only for keyboard).
