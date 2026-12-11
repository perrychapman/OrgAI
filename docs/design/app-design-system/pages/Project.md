# Project home, code project (`Project`)

> The Home tab of a code project: repository facts in one sentence, a box that starts a run at once with the project's defaults, what needs the user, what is running, four figures, merged work, the team, to-dos and schedules.

| | |
| --- | --- |
| Screens | `../screens/Project.dark.jpg`, `../screens/Project.light.jpg` |
| Reference markup | `../reference/Project.html` |
| Generator | `../source/p-dash.mjs` (`startBox`, line 11; Project body), `../source/site.mjs` |
| Replaces | `src/renderer/src/components/home/CodeHome.tsx` (359 lines), `home/HomeDock.tsx`, `home/HomeSection.tsx`, the code branch of `views/ProjectHomeView.tsx`, `styles/home.css` |
| Build stream | P1 Home and project homes, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Project home, dark](../screens/Project.dark.jpg)

## 1. What it replaces

This page replaces the existing code Project home. Do not keep the old layout beside it: the old workbench look (mono lower-case section titles such as "running now", "spend this month", the dot-grid ground, the terminal-style strip `home-repo`, the docked bottom composer) and its classes (`.home-*`, `.code-home`) are removed, not kept. The shell and top bar are `Shell.md`. The engagement variant is `Engagement.md`.

| Today | Where | Becomes |
| --- | --- | --- |
| Repository strip | `CodeHome.tsx:76-86`, `lib/projectHomeGit.ts:125-146` (`repoStrip`: branch, default, last commit, remote, uncommitted, unmerged, folder) | The sentence in `.og-ctx`: "**main** · last commit 3 min ago · nothing unmerged · 2 files not committed". |
| "running now" tile | `CodeHome.tsx:104-110`, `RunningBody` (`:277`), `lib/projectHome.ts:102` (`runningNow`, one run) | "Running now" card listing every running work run of the project. |
| "to-dos" | `CodeHome.tsx:323-359` (`TodosBox`, 5 rows, `home-todo-run` "Run") | "To-dos" card. |
| "spend this month" | `CodeHome.tsx:112-143`, `lib/projectHome.ts:161` (`monthSpendFrom`) | Stat tile "Spend this month". |
| "health" | `CodeHome.tsx:145-158`, `lib/projectHomeGit.ts:168` (`healthLines`: only things that need attention) | Stat tile "Health" (new meaning, section 5). |
| "merged lately" | `CodeHome.tsx:160-190`, `projectHomeGit.ts:276` (`mergedRows`, 5) | "Merged lately" card. |
| "team" | `CodeHome.tsx:192-215`, `projectHome.ts:273` (`teamSummary`) | "Team" card. |
| "scheduled" | `CodeHome.tsx:217-231`, `ScheduleBar`/`RunBars` (`:264-`) | "Scheduled" card with `.og-marks`. |
| Docked composer | `home/HomeDock.tsx`, `CodeHome.tsx:238-258` | `.og-composer` ask box at the top with Configure run and Start run. |

Kept as it is: the data hooks in `home/useHomeData.ts` (`useLiveKey`, `useMonthOverview`, `useProjectGit`, `useProjectSpend`, `useProjectTodos`, `useProjectHistory`, `useScheduleOutcomes`), `lib/projectHome.ts`, `lib/projectHomeGit.ts`, `useSchedules`, the store draft `newRunDraftKey(projectId)`, `focusRun`, `setProjectSettingsPane`, `openSchedules`, `startSessionFromTodo`, `home/startRun.ts` `openNewRunWith` (now behind Configure run). The Home tab test id `tab-home` and root `project-home` (`data-kind=code`) stay.

## 2. Layout

Same zone order as Home (`../SPEC.md` section 6). `.og-page`, `.og-ctx`, `.og-g`.

| Row | Cards | Spans |
| --- | --- | --- |
| Context row | repo sentence, "Open folder" | |
| Ask box | `.og-composer` | c12 |
| Attention | Needs you (`is-needs`), Running now | c6 + c6 |
| Stats | Spend this month, Runs this month, Open to-dos, Health | c3 x 4 |
| Lists | Merged lately, Team | c8 + c4 |
| Lists | To-dos, Scheduled | c6 + c6 |

There is no chart card on this board (the sparkline in Runs this month is the only picture). Breakpoints: 1100 px c3 to c6 and c4, c8 to c12; 760 px one column. Cards with no data are not drawn (today's rule: a section with nothing to say is left out, `CodeHome.tsx:37-38`); Needs you is not drawn at zero.

## 3. Elements

### Top bar (this page)

`.og-top`: back and forward, `h1` "Harbor Notes API", chip "Code project", tabs Home (active), Live, History, Files, To-dos (2), Team, Settings, `.og-spacer`, chip "Needs you · 2" (amber border). No Project settings button. Details in `Shell.md` section 3.

### Context row

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Sentence | `.og-sum`, `b` for the branch | Items of `repoStrip` joined by " · ": branch (bold), last commit age, unmerged ("nothing unmerged"), uncommitted ("2 files not committed"), remote sync; folder is dropped (it is the action) | Each item appears only when the repository answered it (`projectHomeGit.ts:120-123`). Today's attention facts (unmerged old branches, uncommitted files, behind remote) show here as warning-coloured words rather than a Health card. No git: "No git information for this folder." (`home-git-none`); failed: "Git information could not be read." (`home-git-failed`, warn tone). |
| Open folder | `.og-btn` | "Open folder" | `window.orgai.app.openPath(project.path)`, error announced (`Sidebar.tsx:281-291` is the existing call). Not a primary button. |

### Ask box

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Textarea | `.og-composer textarea` | Placeholder "What should the team build or fix?" | Shared `Composer` on `newRunDraftKey(project.id)`: the text and images are the same draft New run shows. Test id `home-new-run-text`. |
| Default chips (read only) | `.og-chip` x4 (spans, not buttons) | "Whole team · 4 roles" (`heroScopeLabel`), "Opus 5.5 lead" (`defaultRunModel`, `NewRunPage.tsx:174`), "Asks before risky actions" (`permissionTitle(project.permissionMode)`), "$5.00 a run" (`project.maxBudgetUsd`; "No run limit" when unset, as the Engagement board shows) | They show exactly what Start run will use. Code wording: "Ask before risky actions". |
| Shortcut | `.og-kbd` | "Ctrl Enter" | Platform name (`modKeyLabel`). Enter alone also starts (`Composer.tsx:309-314`). |
| Configure run | `.og-btn` | "Configure run" | `openNewRunWith(project.id, '', mode)`: opens New run with the draft, focus in its box, nothing started; calls `holdEnterAfterHandoff()` (`Composer.tsx:33-35`). Test id `home-configure-run` (new). |
| Start run | `.og-btn.is-primary` | "Start run" | Starts a live run at once with the project's defaults and opens Live. Test id `home-start-run` (kept id, new behaviour). See section 5. |
| Not on the board, keep | | Attach images and paste or drop images (`Composer`, `pasteAnywhere`), the quick starts "Fix a failing test", "Review my last change", "Plan a new feature" (`home-quick`, `lib/projectHome.ts:36`), the note under the box | Keep Attach images in the composer line. Quick starts: Not designed; they fill the box (not start). Place them as `.og-chip` buttons after the default chips, or drop with the owner's yes. The note becomes the box's `aria-describedby` text: "Starts a run with these settings. Configure run opens New run." (proposed). |

### Needs you (c6, `is-needs`) and Running now (c6)

| Element | Shows | Behaviour |
| --- | --- | --- |
| Needs you rows | This project's open decisions: title, meta "Implementer · R15 · 2m" (agent, run tag, age); Deny and Allow once for a permission, Answer for a question | Same row logic as Home (`NeedsInline`, `lib/needsInline.ts`), filtered to this project: `waitingItems(r, 'code')` per run plus `teamDecisionsFor(teamItems, project.id)` (the same data the top bar chip counts, `App.tsx:58-65`). Header "Needs you", count, "Open all" to the Inbox. New on this page: today's Code Home has no Needs you card. |
| Running now rows | `a.og-row`: run title, meta "R15 · Implementer is updating the tests", `.og-meter.is-steps` (88 px), elapsed | Opens the run (`focusRun(project.id, runId)`, test id `home-running-open`). Header "Running now", count, link "Open Live" (`setView('run')`). Today shows one run (`runningNow`); the board counts runs, so list every running work run (`kind === 'work'`, `CodeHome.tsx:51-57`). The per-agent marks (`home-running-marks`) and the cost and waiting text (`home-running-line`) are not on the board: Not designed, keep the waiting text in the meta. |
| Running now empty line | `.og-empty` | The board draws "One run at a time keeps the tests honest. Start another from New run." under a running row. The app allows runs in parallel, so do not ship that sentence as a fact: use a neutral idle line ("Nothing is running. Start a run above.", proposed) and flag to the owner. |

### Stat tiles (c3 x 4)

| Label | Value | Second line | Picture | Source |
| --- | --- | --- | --- | --- |
| Spend this month | `$61.30` | "41% of the $150 limit" | `.og-meter` 41% (warning from 80%, danger at the limit) | `monthSpendFrom(projectSpend, overview)` (`projectHome.ts:161`): `month.spentUsd`, `maxMonthlyUsd`. No limit: no meter, line "No limit set". No spend: "No spend yet". Failure: "This month's spend could not be read." (`home-spend-failed`). Unknown prices: "$61.30+" and the line "N runs have no known price" (never $0). The "Limits" link (`home-spend-limits`, opens Settings › Spending limits via `setProjectSettingsPane(id, 'limits')` and `setView('settings')`) is not on the board: Not designed, keep as the tile's one link. |
| Runs this month | `11` | "4 vs last month" (up arrow) | `.og-spark` | `useMonthOverview` / history of work runs; a sparkline over the days of the month. |
| Open to-dos | `2` | "3 done this week" | `.og-meter` 60% | `homeTodos(items)` open count (`projectHome.ts:338`); done-this-week and the ratio need the done count from the to-do list (`useProjectTodos`, renderer only). |
| Health | `Passing` | "Tests ran 12 min ago" | `.og-marks` last 10 runs: finished circle, failed diamond, stopped ring | New meaning, section 5. |

### Merged lately (c8) and Team (c4)

| Card | Row | Behaviour |
| --- | --- | --- |
| Merged lately | `a.og-row`: commit subject (plain text), meta "445e280 · yesterday", mono "+112 -31" | `mergedRows(git, now)` (max `MERGED_MAX` 5, `projectHomeGit.ts:274`). Link "All runs" opens History (`setView('history')`, test id `home-all-runs`). Subjects are untrusted repository text: plain text, one line, ellipsis. The board draws the minus as "-" with a true minus sign in the mono figure. |
| Team | `.og-row` with `.og-avatar` (agent mark, tinted), role name, meta model ("Opus 5.5") | Count badge = role count. Link "Edit" opens Team (`setView('team')`, test id `home-team-edit`). Today shows groups with colour squares (`teamSummary(project.roles).groups`) and one line about the permission mode (`home-team-line`); the board lists roles. Group names and squares are Not designed: keep group name as the row meta when a role belongs to one. The permission sentence is now the chip in the ask box. |

### To-dos (c6) and Scheduled (c6)

| Card | Row | Behaviour |
| --- | --- | --- |
| To-dos | `.og-check` (label "Done"), title, meta "Added by you" / "Added by Orchestrator", `Start` (`.og-btn.is-sm`) | Count badge, link "All to-dos" (`setView('todos')`, `home-todos-open`). Start = `startSessionFromTodo(item, confirm)`: opens New run with the to-do's text and asks before replacing unsent text (`lib/todoStart.ts:166-195`); it never starts a run by itself (the board links to New run). Test id `home-todo-run`. The checkbox marks the to-do done (to-do store). Today's meta "from the team" maps to "Added by {role}". |
| Scheduled | `a.og-row`: name, meta "Weekdays 07:30 · next tomorrow", `.og-marks` last 5 outcomes | Count badge, link "Schedules" (`openSchedules()`, `home-schedules-open`). Outcomes from `useScheduleOutcomes` through the peek channel so Home never clears the Schedules unread count (`CodeHome.tsx:264-268`). A paused schedule adds "paused" to the meta. Replaces `RunBars` (the bar part of RunBars is deleted, SPEC section 8). |

## 4. Interactions

| Interaction | Result | Calls | Status |
| --- | --- | --- | --- |
| Type, then Start run, Ctrl/Cmd+Enter or Enter | Starts a run with the project's defaults and opens Live | `startRunWithDefaults` (new, section 5) over `useAppStore.startRun` (`useAppStore.ts:2003-2038`) | **Changed** (today opens New run: `HomeDock.tsx:68`, `startRun.ts:14-24`) |
| Configure run | Opens New run with the draft | `openNewRunWith` | **Changed** (this was "Start run") |
| Quick start chip | Adds the words to the draft | `openNewRunWith(project.id, q)` today opens New run | **Exists** (behaviour to decide, section 11) |
| Needs you Deny / Allow once / Answer | as Home | `NeedsInline` | **New** on this page |
| Click a Running now row | Opens that run | `focusRun` | **Exists** (`CodeHome.tsx:105`) |
| Open Live, All runs, Edit, All to-dos, Schedules, Open all | Navigate | `setView`, `openSchedules` | **Exists** |
| Open folder | OS file manager | `window.orgai.app.openPath` | **Exists** (sidebar menu; new on this page) |
| Start on a to-do | New run with that text | `startSessionFromTodo` | **Exists** |
| Merged row click | History | `setView('history')` | **Exists** |
| Live update | A decision arrives: row rises with a ring, card count, top bar chip and sidebar badge update together | store events | **Exists** pieces |

## 5. New functionality

### 5.1 Start run starts at once

**Owner decision (2026-12-11, recorded in `../SPEC.md` section 9):** on a Project home, Start run starts the run at once with the project's defaults instead of opening New run. **This changes a `CLAUDE.md` rule.** `CLAUDE.md` "UI overhaul renderer" says an action that spends or weakens a gate opens New run or asks, with key-repeat guards. The build must change that sentence in the same change, update `docs/agent-notes/renderer.md` and the Home checks, and take the change through the Reviewer, because it can raise spend (`CLAUDE.md` "Run staffing": a change that can raise spend needs the Reviewer). It needs renderer work only: no shared type, IPC or main change.

What Start run does, in order (`components/home/startRun.ts`, new `startRunWithDefaults(projectId, text, images, { ask? })`):

1. Refuse to start when the text is empty (the button is disabled, as `Composer`'s `canSend`), when the project is virtual, or when setup is pending (`setupPending(project)`): then open New run (the Configure path), where "Start without setup" lives (`NewRunPage.tsx:102`, `:251`).
2. Call `useAppStore.getState().startRun(text, { images })` with **no** `modelSelection`, `effort`, `permissionMode`, `excludeRoleIds`, `maxBudgetUsd`, `planning` or `goal`. Main then uses the project's own settings, which are the chips on the board. Because nothing is passed, a Home start can never ask for more than the project allows: not a wider permission mode (so no widening confirmation is needed, `NewRunPage.tsx:332-341`), not a larger run limit, not a pricier model than the project's default.
3. `startRun` shows the new run and opens Live (`showRunPatch`, `useAppStore.ts:2026`).
4. On success clear the draft and images (`newRunDraftKey`), call `holdEnterAfterHandoff()` so a held or repeated Enter cannot send into the Live composer that now has focus, and let the Live view fade in (`motion-view`).
5. On any error keep the draft and images, show the error inside the ask box with `role="alert"` (`cleanIpcError`, as `TodosBox` does at `CodeHome.tsx:351-355`), and stay on the page.

Guards that must stay in force on this path:

| Guard | Where it lives today | What the build must do |
| --- | --- | --- |
| **Per-run limit** | `Project.maxBudgetUsd` (`shared/types.ts:739`); main applies it to a run with no override (`runManager.ts:6585`: the run's own cap is the per-run cap the user chose, else the project's budget); a run override is min'd with it (`types.ts:4745`, `runBudgetUsd`); main also owns `RunSummary.runBudgetUsd` (`types.ts:3648`) | Pass no `maxBudgetUsd`, so main applies the project's. The chip shows "$X a run" or "No run limit". Never pass a figure that could exceed it. |
| **Daily and monthly caps** | `src/main/runtime/spendGuard.ts` (`startRefusal`, `capRefusal`, `:49-58`); `RunManager.assertSpendAllowed` runs inside `start()` before a run exists (`runManager.ts:1913`, `:6344-6347`); carried desktop caps in the unit tests (`CLAUDE.md` "Model recovery budget") | Main stays the authority and refuses with a reason; a refusal leaves no run. The renderer must not skip or pre-empt it. |
| **Visible refusal when a cap is already spent** | Main's thrown text, for example "This project reached its day spending limit of $5.00. It counts from zero again when the day ends, or you can raise the limit in Settings." | Two layers. (a) Advisory: when `useProjectSpend` shows today's or this month's spend at or over `maxDailyUsd` or `maxMonthlyUsd`, show a warning (`.og-notice` or `Banner tone=warning`, test id `home-start-refusal`) above the box with that sentence and a link to Settings › Spending limits, keep Start run enabled the way New run does (`NewRunPage.tsx:279-282`: "Start still tries") or disable it with a visible reason; owner to choose. (b) Authoritative: whatever main throws is shown in the box with `role="alert"`. The user is never left with a button that does nothing. |
| **Key-repeat guard** | `Composer.tsx:309-314`: Enter and Ctrl/Cmd+Enter send once per press; `e.repeat`, a press that began elsewhere, and `enterHeldUntil` (`HANDOFF_ENTER_HOLD_MS` 600 ms, `Composer.tsx:29-35`) are ignored; `e2e/run-start.mjs` section E checks it (`:277-305`) | Keep the Composer guard unchanged. Add: the button and the key are ignored while a start is in flight (no double start), and `holdEnterAfterHandoff()` after a successful start. |
| Unknown cost never shown as zero | `lib/cost.ts` | Chips and the Spend tile follow it. |
| Idle only | n/a | A second Start run while a run is going is allowed (runs are concurrent today); it is a new run under the same caps, which main checks again. |

Not changed: Configure run, New run, the Live composer, the Inbox and every other path still start nothing without the existing guards. Home (`Main`) still hands over to New run (section 11 of `Main.md`).

### 5.2 Health tile

"Passing" and "Tests ran 12 min ago" need data the page does not have today. Today's Health lists only attention items (`healthLines`). What exists: the last 10 work-run outcomes (history, renderer only) and a per-branch review check `MergeReview.checks.tests` (`shared/types.ts:3245`, set at `integration.ts:473-514`) with no project-level "last test" time. The `System` board draws the same tile as "Passing / Last 10 runs". Build in two steps: (1) renderer only: value from the last 10 outcomes ("Passing" when none failed, "Needs a look" when the newest failed: copy to confirm), second line "Last 10 runs", marks from history; (2) optional, needs shared types and main work: a stored last-test result and time on the project record, then "Tests ran 12 min ago". The sentence "Tests ran N ago" must not appear until a real timestamp exists.

### 5.3 Other

- "Open to-dos" meter and "3 done this week": renderer only (`useProjectTodos`).
- Runs this month sparkline: renderer only.
- Needs you on Project home: renderer only; shown with the Reviewer-free existing decision data.
- Project home reads `Project.maxBudgetUsd` for the chip: renderer only.

## 6. Copy

Exact strings from `../reference/Project.html`:

| String | Note |
| --- | --- |
| Harbor Notes API, Code project | data, chip |
| Home, Live, History, Files, To-dos, Team, Settings, Needs you · 2 | top bar |
| main · last commit 3 min ago · nothing unmerged · 2 files not committed | sample data in a fixed pattern |
| Open folder | |
| What should the team build or fix? | placeholder, as today (`CodeHome.tsx:244`) |
| Whole team · 4 roles, Opus 5.5 lead, Asks before risky actions, $5.00 a run | "Ask before risky actions" in code; "No run limit" when none |
| Ctrl Enter | |
| Configure run, Start run | today "> new run" label and "Start run" opening New run; "Opens New run. Nothing is sent yet." (`CodeHome.tsx:246`) must go: it would now be false |
| Needs you, Open all, Deny, Allow once, Answer | |
| Running now, Open Live, One run at a time keeps the tests honest. Start another from New run. | last string: see section 3, do not ship as written |
| Spend this month, 41% of the $150 limit | |
| Runs this month, 4 vs last month | |
| Open to-dos, 3 done this week | |
| Health, Passing, Tests ran 12 min ago | section 5.2 |
| Merged lately, All runs | today "merged lately" |
| Team, Edit | today "team", "Edit" |
| To-dos, All to-dos, Done, Added by you, Added by Orchestrator, Start | today "to-dos", button "Run" |
| Scheduled, Schedules, Weekdays 07:30 · next tomorrow | |

## 7. Motion

From `../SPEC.md` 14.4 "Project home":

| What moves | How | Recipe |
| --- | --- | --- |
| Page | cards rise in reading order; charts draw once | `motion-arrive-band`, `motion-draw-*` |
| New request | row rises in with a ring; the card count, the top bar chip and the sidebar badge update together | `motion-enter`, `motion-ring`, `motion-ping` |
| Start run | the button presses, then the Live view fades in | `press`, `motion-view` |
| Running step | the step marker moves on | colour 260 ms |

Today's per-section `enter` order (`HomeSection enter={0..3}`) is replaced by the shared arrival. Reduced motion and Pause motion show end states.

## 8. Accessibility

- Reference markup: `aria-label="Message"` on the textarea, `aria-label` "Step 2 of 4" on the step meter, "Last 10 runs" and "Last 5 runs" on the marks, "Done" on checkboxes.
- Add: the default chips are not focusable; the Start run and Configure run buttons are labelled by their text and described by the box's note; a refusal is `role="alert"`; Start run in flight is `aria-busy` and disabled.
- Tab order (today, `e2e/home-checks.mjs:199-209`): box, Attach images, Start run, the quick starts. New order: box, Attach images, Configure run, Start run, quick starts.
- Needs you rows never move focus; a decision card never takes focus from a text field (typing in the ask box is never interrupted).
- Commit subjects and run titles are plain text.

## 9. Tests

| Script | What it drives | Update |
| --- | --- | --- |
| `e2e/home-checks.mjs` (shared; called by `per-project.mjs`, `engagement.mjs`, `engagement2.mjs`) | code Home: `project-home`, `home-repo`, `home-running`, `home-todos`, `home-spend`, `home-health`, `home-merged`, `home-team`, `home-schedules`, `home-new-run`, `home-new-run-text`, `home-start-run`, `home-quick` (`:127`, `:164-245`) | Rewrite: Start run now starts (check a run exists and Live is shown); Configure run is the old hand-off (`:164-245`); add the cap refusal, key-repeat and double-click checks for Home; selectors for the new classes. |
| `e2e/per-project.mjs` | calls `codeHomeChecks` | no change beyond the above |
| `e2e/run-start.mjs` | New run page: Enter key-repeat guard (section E, `:277-305`), permission and limit chips | `SPEC.md` section 9 names this script: add a Project home variant of section E and a spent-cap case; New run checks stay |
| `e2e/layout.mjs`, `e2e/menu.mjs`, `e2e/context-menus.mjs` | `tab-home` | class names only |
| Unit tests | `lib/projectHome.test.ts`, `lib/projectHomeGit.test.ts`, `lib/dashboardHero.test.ts` | add tests for the Health value, the done-this-week figure and `startRunWithDefaults` (passes no overrides; keeps draft on error; refuses setup-pending); main-side `spendGuard.test.ts` and `runManager.test.ts` already cover the caps (fake adapters, live providers unverified) |

## 10. Done when

- [ ] At 1440 px and 760 px, dark and light, the page matches `../screens/Project.*.jpg`.
- [ ] Every element in section 3 is present; the kept-but-not-drawn items are placed.
- [ ] Start run starts a run at once with the project's defaults and opens Live; Configure run opens New run with the draft; neither shows a stale "Nothing is sent yet" note.
- [ ] A spent daily or monthly cap shows a visible reason and starts nothing; the per-run limit is applied; a held Enter or Ctrl+Enter starts exactly one run at most and never sends into Live.
- [ ] Reviewer pass recorded; `CLAUDE.md` rule text and `docs/agent-notes/renderer.md` updated.
- [ ] No `.home-*` or `.code-home` class, mono lower-case heading or docked composer remains.
- [ ] Tests in section 9 updated and passing; `npm run typecheck` clean.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- Quick starts, Attach images, pasted images, and the box's note.
- The git failure and no-git lines, the spend failure line, the loading state of each card.
- Group names and colour squares in Team; per-agent marks in Running now.
- The Limits link on the spend tile.
- What Start run does when a run needs setup (proposed: open New run).
- Whether the advisory cap warning disables Start run or only warns (owner choice).
- The Health value wording when the newest run failed.

Conflicts:

- `SPEC.md` section 6 item 2 calls the second button "Run settings"; the board and section 13.2 say "Configure run". The board wins.
- `SPEC.md` section 9 says update `e2e/run-start.mjs`; today's Home hand-off checks live in `e2e/home-checks.mjs`, which also needs it.
- The board's empty line under Running now contradicts parallel runs.

Not verified: that `startRun` with no overrides picks the same model the chip shows (`defaultRunModel` vs main's resolution); the done-this-week count source. Live provider spend behaviour is unverified (fake-adapter tests only). Line numbers cite commit `7d48c13e`.
