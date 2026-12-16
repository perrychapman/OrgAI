# Open questions for the owner

Part of the build package; start at [README.md](README.md). Writing the page specs meant reading the code beside each
board. That turned up places where a board and the app disagree, or where a board leaves something out. None of them
blocks a build: **each has a default, and builders build the default until the owner says otherwise.** An answer
changes the page spec named in the row.

The defaults follow three rules:

1. **Nothing is lost.** A control or setting the app has today is kept, even when a board does not draw it.
2. **The code's words and option lists win** where a board shortened or invented them, unless a rename is recorded in
   [SPEC.md](SPEC.md).
3. **A safety or spending rule is never loosened** by a board.

A page spec that says an item of [SPEC.md](SPEC.md) section 9 or 14.3 "still waits for the owner's yes" is out of
date on that point: the owner approved the canvas as drawn on 2026-12-11.

## 1. Across the app

| # | Question | Default being built | Where |
| --- | --- | --- | --- |
| 1 | **Names of the four model tiers.** The boards say Most capable / Advanced / Standard / Fast. The code has three sets: Top / Deep / Everyday / Fast in the shared labels, Most capable / Deep thinking / Standard / Fast in `TIER_PLAIN`, and the board's set in `lib/tierWords.ts` (Team, import, kit). | One set everywhere: the board's, which the Team editor already uses. The shared labels and their tests change with it. | [Providers](pages/Providers.md), [TeamRole](pages/TeamRole.md), [ProjectSettings](pages/ProjectSettings.md) |
| 2 | **Option lists in the selectors.** The boards show short invented lists for Permissions, Planning, Goal, Effort and Model. | The code's lists: six permission modes on a work run, three on a Chat; planning as Quick plan / Plan first / Plan first, then ask me; goal as Balanced / Faster / Cheaper; effort with Extra high where the provider has it; the model menu grouped by connection with exact ids and search. | [NewRun](pages/NewRun.md), [Chat](pages/Chat.md), [Live](pages/Live.md) |
| 3 | **Short words for the permission modes** in the compact selectors of the run side panel. | The existing mode names, shortened with an ellipsis. The owner supplies short names if wanted. | [Live](pages/Live.md) |
| 4 | **Enter or Ctrl+Enter to send.** The boards show a "Ctrl Enter" hint. Today Enter sends in Chat and in a run, and Ctrl+Enter sends in the helpers. | Keep today's keys on each page. | [Chat](pages/Chat.md), [Helpers](pages/Helpers.md), [Live](pages/Live.md) |
| 5 | **Provider names.** Boards: Claude, OpenAI Codex. Code: Anthropic, OpenAI. | The code's names. | [Providers](pages/Providers.md), [ProjectSettings](pages/ProjectSettings.md) |
| 6 | **Glass marks on charts.** [SPEC.md](SPEC.md) section 5 and section 13.1 give different base opacities (58% and 18%). | The value in `orgai.css`, which is what the screenshots show. | [System](pages/System.md), [Charts](pages/Charts.md) |

## 2. Rules in CLAUDE.md that a board touches

| # | Question | Default being built | Where |
| --- | --- | --- | --- |
| 7 | **Run view on a narrow window.** The design stacks the side panel under the canvas below 1,100 px. `CLAUDE.md` says the dock becomes a rail below 900 px. | Keep the rail rule from `CLAUDE.md`. Stacking needs the owner's yes because it changes a recorded rule and `e2e/run-start.mjs`. | [Live](pages/Live.md) |
| 8 | **Chat permissions.** A board note says "Edits go ahead". `CLAUDE.md` says Chat asks for every edit and command. | Chat asks. | [Chat](pages/Chat.md) |
| 9 | **Changing a project's permission mode.** The design asks for a confirmation whenever the new mode asks less. Today only "Skip all checks" confirms. | Keep today's confirmation and add the wider one only with the owner's yes and the Reviewer. | [ProjectSettings](pages/ProjectSettings.md) |
| 10 | **Decisions inside the conversation.** The board draws a permission request in the stream. Questions, proposals, rule requests, merge reviews, installs and the hold card are not drawn. | All kinds appear in the stream with the same card; the tray stays as a fallback; a card never takes focus from a text field. | [Live](pages/Live.md), [Inbox](pages/Inbox.md) |
| 11 | **Team assistant.** Quick check is free and AI review spends. | Quick check is the default on every open; AI review is chosen each time and has a key-repeat guard. | [TeamAssistant](pages/TeamAssistant.md) |

## 3. Page by page

| # | Page | Question | Default being built |
| --- | --- | --- | --- |
| 12 | Home | [SPEC.md](SPEC.md) section 8 removes "New chat" and "New project" from Home; the board draws both, and "New project" twice. | Build the board. |
| 13 | Home | Commits per project as stacked bars today; one series on the board. | One series. |
| 14 | Project home | The empty line "One run at a time keeps the tests honest" contradicts parallel runs. | A neutral line. |
| 15 | Shell | Engagements are grouped by client today, with collapsible groups that e2e checks. The board shows a flat list. | Keep client sub-headers inside the Engagements group. |
| 16 | Shell | Where a new project lands in its group; whether back and forward survive a restart; Mac keys. | First in its group; no; Alt+Left and Alt+Right, plus Cmd+[ and Cmd+] on macOS. |
| 17 | Usage | The default period is "30 days" today, and several links use it. The board has Today / Week / Month / Last month. | Month replaces 30 days; stored choices migrate. |
| 18 | Usage | "Agent time" on the board, "Wall time" in the code. | The code's word. |
| 19 | Usage | Change shown as an amount on the board, as a percent today. | An amount on every tile. |
| 20 | Usage | The monthly limit in the hero has no app-wide setting behind it. | [NEW-FUNCTIONALITY.md](NEW-FUNCTIONALITY.md) B1. |
| 21 | Needs you | A question answered by one click on an option, or select then Submit as today. | Today's two steps. |
| 22 | Needs you | Whether opening a finished-run message marks it read. | Yes. |
| 23 | Needs you | The kind filter and "Answer in order" are not on the board. | Kept: a second group in the Show menu, and a secondary button. |
| 24 | Chat | "Work in a folder", the Team choice and "Allow edits" exist today; the greeting says "No folder, no team". | Kept, in the box's attach menu; the greeting drops that sentence. |
| 25 | Chat | "Send" on the board, "Start" in the code for the first message. | "Send". |
| 26 | Helpers | The boards give the helpers Chat's box, with Permissions and Effort. A helper run has no permission choice and a fixed effort. | The two selectors are shown as fixed values, not menus. |
| 27 | Schedules | Undo after creating deletes the new schedule without asking. | Allowed for 10 seconds after creating, then it is a normal delete with a confirmation. |
| 28 | Schedules | Drafts that repeat by interval, by cron or once do not fit the day and time buttons. | The sentence shows the timing as text with "Edit details". |
| 29 | Schedules | The week strip, the per-row switch and the History disclosure are not on the board. | Kept in the detail card. |
| 30 | To-dos | Agents add to-dos directly today; the board shows suggestions to accept. | [NEW-FUNCTIONALITY.md](NEW-FUNCTIONALITY.md) A7. Until it lands, agent to-dos appear in Open, marked with who added them. |
| 31 | To-dos | Done is collapsed by default today; the board always shows it. | Always shown. |
| 32 | History | "Export" on the Runs view has no action today. | It exports the usage CSV for the filtered period, as Trends does. |
| 33 | History | "Running now / All runs" and the kind select are not on the board. | Kept, in the context row. |
| 34 | Files | "Read" on the board, "Rendered" in the code. | "Read", as [SPEC.md](SPEC.md) section 6b says. |
| 35 | Files | The Larger view, the More menu, marks and notes, and "Revise this slide" are not on the board. | Kept. |
| 36 | Knowledge | The board draws five kinds; the app has ten common kinds and free ones, with eight colours. | The five chart colours for the five drawn kinds; the other kinds keep their own colour slot and mark. |
| 37 | Knowledge | Notes as nodes in the graph; the drift and ambient pulses of today's graph. | Notes stay out of the graph. Bursts that come from a run event stay; drift and ambient pulses go. |
| 38 | Knowledge | The list is grouped by kind today, flat on the board. | Flat, with the kind as a chip and a filter. |
| 39 | Team role | Responsibilities as a list; "Can hand work back to its manager"; a field-level Undo. | A list editor over the same text; the switch is left out because it reverses a rule; Undo covers structural changes, as today. |
| 40 | New project | The order of the kind tiles and the mode switch; several labels. | The code's order and labels. |
| 41 | Run view | When does the Org Chart switch to compact cards? | More than eight active agents overall, or more than four active descendants under one lead. Working and waiting agents count. Finished, failed and idle agents stay out of both counts, even when visible. |
| 42 | Run view | Which limit the status sentence shows when a run has no limit of its own. | The nearest limit that applies: run, then conversation, then project. None: no "of". |
| 43 | Run view | Icons for today's extra event kinds (plan, propose, permission, agent, message, knowledge). | The icon of the nearest kind in [SPEC.md](SPEC.md) section 6a; listed in [pages/Live.md](pages/Live.md). |
| 44 | App settings | Appearance: "Agents as" means the node style today and the scene on the board. | "Canvas shows" for the scene (Org chart, Office, Factory); "Agents as" stays the node style. |
| 45 | App settings | "Warn me at" is an app setting with no place on an app board. | A "Spending" card in General. |
| 46 | App settings | "Add a provider" and "Add a proxy" open the same dialog. | One button, "Add a proxy". |
| 47 | App settings | "Choose" for the assistant models has no target. | A pop-up with the four model selectors. |
| 48 | Project settings | The branch name pattern's placeholders on the board do not match the stored ones. | The stored ones: `{task}`, `{role}`, `{id}`. |
| 49 | Project settings | The dashed tags "Engagement only", "Development builds", "Subscription plans". | The group is shown only when its condition holds; the tag is not drawn. |
| 50 | Home | **Pause motion has no home.** Its only switch outside the Factory Floor sits in the Briefing, which the new Home removes. | It moves to the Customise bar on Home; the app setting in Appearance stays. |
| 51 | Every page | Borders of inputs and checkboxes: the reference uses the default border; the app uses `--border-input`, measured at 3:1. | Keep `--border-input`. |
| 52 | Every page | Agents are coloured by project hue on the boards and by role colour in the app. | Role colour. |
| 53 | Every page | The active tab turns bold in the reference, which changes its width. | Same weight for every tab; the active one is marked by colour and underline, as segmented controls are. |
| 54 | Every page | In light theme the reference draws soft fills at 14% to 16%; the app uses 10% to 12%. | The app's values. |
| 55 | File sheet | The canvas makes room for the sheet: the chart shrinks into the free strip and returns on close. Today the pane covers it. | Build it, only while the canvas is at Fit. |
| 56 | File sheet | Larger grows the sheet over the stage. Today it opens a dialog over the whole window. | In place. |
| 57 | File sheet | The Files button in the canvas toolbar goes. | Remove it; the card and the Files tab count replace it. |
| 58 | File sheet | The conversation's sentence with "Show" and "Revise" becomes a card. Revise moves to the sheet's ask box. | The card. |
| 59 | File sheet | The peek: a card on the canvas when the sheet stays shut. Today the only cue is a count. | Build it; it leaves after 8 s. |
| 60 | File sheet | A Word page is white with dark ink in the dark theme. On 2026-12-10 the UI Lead chose a dark page there so marks kept their contrast. | White, marks in highlighter yellow; the contrast pairs are measured again. |
| 61 | File sheet, Files | The sheet has each kind's bar under the file; the Files tab has its toolbar above the file. | Leave Files as approved: one component, two forms. |
| 62 | File sheet | Which PDF reader to bundle (item A13), and the largest PDF the app will show. | The Runtime Lead proposes both; the Reviewer approves. |
| 63 | File sheet | A second file used to take over the pane at the start of a new burst when you were not engaged. It now only adds a tab with a dot. | The tab. |

## 4. How to answer

Reply with the number and the choice. The page spec and, where needed, [SPEC.md](SPEC.md) are updated, and the row is
removed from this file. Rows 1, 2, 7, 9, 17 and 30 change the most work if they change late: answer those first.
