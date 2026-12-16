# Schedules (`Schedules`)

> The app-wide page where recurring and one-off runs are listed, created by writing one or by asking the assistant to draft one, and where each schedule can name the connectors and skills it uses.

| | |
| --- | --- |
| Screens | `../screens/Schedules.dark.jpg`, `../screens/Schedules.light.jpg`; states: `../screens/Schedules.drafting.dark.jpg`, `../screens/Schedules.drafted.dark.jpg`, `../screens/Schedules.lib.dark.jpg`, `../screens/Schedules.created.dark.jpg` |
| Reference markup | `../reference/Schedules.html` (idle), `../reference/Schedules.drafting.html`, `../reference/Schedules.drafted.html`, `../reference/Schedules.lib.html`, `../reference/Schedules.created.html` |
| Generator | `../source/p-sched.mjs` (body `SCHED_BODY`, state machine `SCHED_SCRIPT`, library list `LIB`); board registered at `../source/p-pages.mjs:254`. `p-pages.mjs:76` (`const SCHEDULES`) is an older, unused layout: ignore it. |
| Replaces | `src/renderer/src/views/SchedulesView.tsx:36-332`, `src/renderer/src/components/schedules/ScheduleRow.tsx`, `ScheduleDetail.tsx`, `WeekStrip.tsx`, `RunBars.tsx`, `ScheduleEditor.tsx` (restyled, kept as the editor), `src/renderer/src/styles/schedules.css` |
| Build stream | P5 Schedules, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Schedules, dark](../screens/Schedules.dark.jpg)

## 1. What it replaces

This page replaces the current Schedules page. Do not keep the old layout, classes or components beside it.

Today (`SchedulesView.tsx`): a top bar with the title, a one-line summary, a weekly cost figure, a "Pause all schedules" `Switch`, and a primary "New schedule" button (`:191-228`); a paused banner and an action-error banner (`:232-241`); the intro line "Runs only while OrgAI is open. Times use this computer's time zone." (`:242`); a `WeekStrip` (`:280`); one card per schedule (`ScheduleRow`) with a per-row `Switch`, state badge, next run, weekly cost, last-runs bars, Run now, Edit, Delete and a History disclosure (`ScheduleRow.tsx:83-178`); a read-only detail aside with facts (`ScheduleDetail.tsx`); the editor dialog (`ScheduleEditor.tsx`); an empty state and an error state.

Replaced by the board: the page title moves to the top bar (`h1` only, no controls in it); the summary, cost and pause move to the context row; the list is one table card (8 columns of 12) with the detail card beside it (4); the creation entry is the ask box. Deleted: `.schedules-*`, `.schedule-row*`, `.schedule-detail*`, `.schedule-week*`, `.runbars*` classes and `styles/schedules.css` once its last use goes. `WeekStrip` and the per-row card are not drawn on the board (section 11).

Kept as they are (no layout change): the hooks and data (`useSchedules`, `useScheduleInsights`, `lib/schedulesBoard.ts`, `@shared/view/schedules`), every IPC call (`window.orgai.schedules.list / history / save / remove / setEnabled / runNow`, `saveSchedulesPaused`), the `schedulesFocus` request that lands on one row (`SchedulesView.tsx:91-104`), the live region, the confirm dialog for Delete, the editor's fields and validation (`ScheduleEditor.tsx`), the context menu on rows (`ScheduleRow.tsx:74-82`), and the `data-testid` values in section 9.

## 2. Layout

The page is a global page: top bar `.og-top` with Back / Forward and the `h1` "Schedules", no tabs, no buttons. Page `.og-page` (default width, 1320 px max). Regions from top to bottom:

1. Context row `.og-ctx`: status sentence, then (right) "Pause all" and "New schedule".
2. Ask box `.og-composer`, full width (12 columns), directly under the context row.
3. One transient card or notice, shown by state (only one at a time): the progress card (`drafting`), the "Drafted for you" card (`drafted`), the "Scheduled" notice (`created`). Not shown when idle.
4. Grid `.og-g`: Schedules table card `c8` and the detail card `c4`.
5. Library pop-up `.og-overlay` over the whole window (state `lib`).

Below 1100 px the `c8` and `c4` spans become 12 and stack (table first, detail under it). Below 760 px everything is one column and controls grow to 44 px. The table sits in `.og-scroll` with `min-width: 640px`, so it scrolls sideways inside its card instead of squeezing. The page scrolls as one (`.og-main`); nothing inside scrolls vertically except the library pop-up body.

## 3. Elements

### Context row (`.og-ctx`)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Status sentence | `.og-sum`, key facts in `<b>` | "**N schedules** · about $X a week · next run tomorrow 07:30". Count from `data.list`, weekly figure from `totalCostFigure(insights.costs.report)` (`lib/schedulesBoard.ts:231`), next run from `boardSummary` (`:100`). | Paused: keep today's words (`summaryText`, `:128`: "N on · all paused"). No schedules: "No schedules yet". Cost unknown: "Weekly cost unknown", never $0. Loading: "Weekly cost…". | Text only. |
| Pause all | `.og-btn` | Label "Pause all"; "Resume all" while `schedulesPaused` is on. | Disabled with the hint "The pause setting could not be read." when the setting is unreadable (`SchedulesView.tsx:219`). | Calls `saveSchedulesPaused(!paused)`. Replaces the `Switch`; keep `data-testid="schedules-pause-all"`, expose state with `aria-pressed`. |
| New schedule | `.og-btn` | "New schedule" | | Opens the editor empty (`setEditor({ open: true, editing: null })`). Same as "Write it myself". |

### Ask box (`.og-composer`)

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Text field | `textarea`, `aria-label="Describe a schedule"`, 2 rows | Placeholder "Describe what should happen and when". Sample text on the board is invented. | Empty / filled. Focus highlights the box, not the field (`.og-composer:focus-within`). | Free text, one sentence. |
| Hint | `.og-hint` | "Nothing is scheduled until you create it." | | Text only. |
| Write it myself | `.og-btn` | "Write it myself" | | Opens the editor empty; carries the typed sentence into the prompt field when there is one. |
| Draft schedule | `.og-btn.is-primary` + sparkle icon | "Draft schedule" | Disabled while the text is empty or a draft is running. | Starts a draft (section 4, 5). Spends tokens. |

### Progress card (state `drafting`)

`<section class="og-card og-arrive" aria-live="polite">`. Title row: h2 "Drafting your schedule", a ghost small "Cancel". Body: `.og-psteps` with four `.og-pstep` and `.og-pulse.is-on` under it.

| Step | Text | Mark |
| --- | --- | --- |
| 1 | Reading what you asked for | `.is-done` (tick) / `.is-now` (blinking ring) / none (empty ring) |
| 2 | Working out when it runs | same |
| 3 | Choosing what it needs from your library | same |
| 4 | Estimating what it costs | same |

On the board the steps advance every 750 ms (`../source/p-sched.mjs:75-77`). In the build a step ticks when the real stage finishes (section 5); the board timing is a demo, not a rule. Cancel stops the draft and returns to idle with the typed text kept.

### Draft card (state `drafted`)

`<section class="og-card is-hero og-arrive">`. Title row: h2 "Drafted for you", then right-aligned mono "by the assistant · $0.01" (the figure is the real draft cost; "Not priced" when unknown). Body `.og-card-b` with a 16 px gap:

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Name | `input.og-title-in`, `aria-label="Name"` | The drafted name (max `SCHEDULE_NAME_MAX_CHARS` 80). | Editable in place. |
| Sentence | `p.og-sent` | "Every [Monday ▾] at [09:00 ▾], [one assistant ▾] reads …" with three inline buttons `.og-inl`. The text after the third button is the assistant's one-sentence summary of the prompt (plain text). | Each `.og-inl` opens a small selector (`.og-pop`): day (any day of the week, weekdays, every day), time (time field), runs as (One assistant (Chat), Team run in each stored project). Choosing applies at once and closes. Changing one of them recomputes "Next runs". |
| Fact: Next runs | `.og-facts > div`, `.og-label`, `.og-chip` ×3 | First run `.is-accent` ("Mon 15 Dec · 09:00"), then the next two. | Computed by `upcomingScheduleRuns` (`src/shared/schedule.ts`). |
| Fact: Uses | `.og-label`, `.og-chip` per item with `.og-ico.is-bare`, "Add from library" `.og-btn.is-sm` | One chip per chosen connector or skill, with a kind icon (plug = service, run = own tool, skill = skill). | "Add from library" opens the pop-up. A chip is removed by the pop-up only (Added toggles off). |
| Fact: Cost | `.og-strong`, `.og-inl` | "**$0.40** a run · about $0.40 a week" and the limit button "stops at $1.00 a run ▾". | The button opens a selector of per-run caps (maps to `budgetUsd`). No basis: "No estimate yet", never $0 (`runInsights.estimate`, `src/shared/types.ts:10703-10721`). |
| Warning tile | `.og-tile`, border `--warning-border` | "**Slack is not connected yet**" (name from the chosen item), a small "Connect Slack" button (goes to Settings › Tools and services), hint "You can create the schedule now. It will ask you again if Slack is still missing when it runs." | Shown only while a chosen service is not connected; one tile per such service. Hidden when none. |
| Disclosure | `details.og-det` | Summary "What the assistant will be told"; body is the exact prompt text that will be stored. | Closed by default. Plain text. The prompt is editable through Edit details. |
| Actions | `.og-line` | "Create schedule" (primary), "Draft again", "Edit details", then right: "Discard" (ghost). | See section 4. |

### Created notice (state `created`)

`<div class="og-notice og-arrive">`: success status "Scheduled", then "**Monday support summary** · first run Mon 15 Dec at 09:00", right ghost small "Undo". The new table row is first, with the tag "New" (`.og-chip.is-accent`) and `.og-newrow` (green wash, arrives). On the board the notice and the row clear after 6 s. (as built: the notice and Undo last 10 s, `UNDO_MS` in `lib/scheduleDraft.ts`, `impl/P5.md`.)

### Table card (`c8`)

Card title "Schedules" with a count (`.og-count`). Body `.og-scroll > table.og-table`, `min-width: 640px`.

| Column | Width | Shows | Notes |
| --- | --- | --- | --- |
| Schedule (`th scope=row`) | 30% | Name (600), optional "New" tag, meta `.og-row-meta`: "Harbor Notes API · team run" or "Chat · one assistant". | Meta from `row.target` (`@shared/view/schedules`). |
| When | 15% | "Weekdays 07:30", "Mondays 09:00". | `row.timing`. |
| Next run | 15% | "Tomorrow 07:30", "Mon 09:00", "Mon 15 Dec". | `row.next`; "Turned off" while paused (`ScheduleRow.tsx:73`). |
| Uses | 20% | `.og-chip` per connector or skill, wrapping, 4 px gap. | New field (section 5). Empty: a muted dash. |
| Last runs | 10% | Outcome strip `.og-marks` (up to 7 marks: round = finished, diamond = failed, ring = stopped, accent = running). "None yet" muted when there is no run. | Replaces `RunBars` (section 11). |
| Weekly (`is-num`) | 10% | Mono figure, "$2.10". | `scheduleCostFigure`; unknown shows "Not priced"/"Unknown", never $0. |

Selected row `is-selected` (accent wash and bar). Clicking a row selects it; the first row is selected by default (`SchedulesView.tsx:78`).

### Detail card (`c4`)

Title is the schedule name; right: a status `.og-status` ("Finished", "Running", "Paused", "Needs attention", from `row.chip`). Body:

| Element | Shows | Behaviour |
| --- | --- | --- |
| Prompt | `.og-p`, the schedule prompt as plain text. | `showHidden` kept. |
| Uses | `.og-label` "Uses" + chips; the kind is written after a dot for a skill ("Release notes · skill"). | Chips only. "Add from library" is on the draft card; for a stored schedule it is in the editor (section 4). |
| Two tiles `.og-tile` | "Weekly cost" `$2.10`; "Last 5 runs" `4 of 5` + note "finished". | Same data as today. |
| Actions | "Run now" (primary), "Edit", then right "Delete" (ghost, `is-danger`). | The three actions move here from the row. |

## 4. Interactions

| Interaction | What it does | Status |
| --- | --- | --- |
| Select a row | Updates the detail card. Selection is instant, the card fades in (`motion-view`). | Exists (`SchedulesView.tsx:76-80`, `ScheduleRow.tsx:99`). |
| Draft schedule (button, or Ctrl+Enter in the box) | Opens the progress card, asks the assistant for a draft, shows the draft card. Key-repeat guard: only the first keydown of Ctrl+Enter counts (CLAUDE.md "UI overhaul renderer"). Refuses with a visible reason when a spending cap is already spent. | **New.** |
| Cancel (progress card) | Stops the draft, back to idle, text kept. | **New.** |
| Inline day / time / runs-as / limit buttons | Open a selector, apply at once, recompute Next runs and cost. | **New** (renderer; the fields are the existing `ScheduleSaveInput` ones). |
| Add from library | Opens the pop-up (below). | **New.** |
| Connect `<Service>` | Goes to Settings › Tools and services. | Exists as a destination (`setView('settings')`); the link itself is new. |
| Create schedule | Calls `window.orgai.schedules.save(input)` (desktop only), closes the draft card, selects the new row, shows the notice, says "<name> created. Next run …" in the live region. | Changed: the call exists (`SchedulesView.tsx:316-325`); the draft source is new. |
| Undo (notice) | Removes the schedule just created with `schedules.remove(id)` and the notice. Available until the notice clears. | **New.** |
| Draft again | Runs a new draft from the same sentence. Spends again, same guard. | **New.** |
| Edit details | Opens `ScheduleEditor` prefilled with the draft. Every editor field stays (target, timing presets, cron, missed policy, model, permission mode, budget, expiry). | Changed (prefill is new; editor exists). |
| Discard | Drops the draft; back to idle. | **New.** |
| Write it myself / New schedule | Open the editor empty. | Exists (`:186`, test id `schedules-new`). |
| Pause all / Resume all | `saveSchedulesPaused`. Shows the paused banner. | Exists (`:167-184`); switch becomes a button. |
| Run now | `schedules.runNow(id)`; says "<name>: started a run." in the live region. **Spends:** it starts a real run, so the existing guards apply: daily and monthly caps (`runtime/spendGuard.ts`), the schedule's per-run cap, the one-run-per-schedule rule. Disabled while busy (`inert`). Add a key-repeat guard on Enter and Space so a held key cannot fire twice (not on the page today: unverified, section 11). | Exists (`:123-133`, `ScheduleRow.tsx:151`). |
| Edit | Opens the editor with the schedule. | Exists (`:299`). |
| Delete | Confirm dialog (`schedule-delete-confirm`), then `schedules.remove`. Focus returns to the heading. | Exists (`:144-165`). |
| Row context menu | Run now, Pause / Resume, Edit, Delete. Keep. | Exists (`ScheduleRow.tsx:74-82`). |
| Per-row on / off | The row's `Switch` (`schedule-toggle`) has no place on the board. Keep it as a Switch in the Last-runs / state area of the detail card ("Not designed: place it in the detail card actions"). | Exists (`ScheduleRow.tsx:143`). |
| Row history | The History disclosure and its table (`ScheduleHistory`) are not on the board. Keep them as a section in the detail card ("Not designed"). | Exists (`ScheduleRow.tsx:160-177`). |
| Back / Forward, Alt+Left / Alt+Right | Shell concern (SPEC 13.1). Selecting a schedule is a visited place only if the shell spec says so. | Not designed here. |

### Library pop-up (state `lib`)

`<div class="og-overlay is-open"><section class="og-card og-modal" role="dialog" aria-label="Add from your library">`. Header: h2 "Add from your library", muted "for “Monday support summary”" (the draft's or schedule's name), right ghost "×" (`aria-label="Close"`). Body `.og-modal-b` in two columns (190 px, rest):

| Part | Classes | Shows |
| --- | --- | --- |
| Group list | `nav.og-nav.og-modal-nav`, `aria-label="Kinds"` | "Everything 8", "Services 4", "Your own tools 1", "Skills 3" (counts `.og-count`); active `is-active`. Spacer, then link "Manage library" (to Settings › Tools and services; Skills are managed in Settings › Skills). |
| Toolbar | `.og-line` | `.og-search` "Search services, tools and skills"; chip "Connected only" (toggle). |
| Groups | `h3.og-sect-h` + `.og-auto` grid (`--min: 210px`, 8 px gap) | Headings "Services", "Your own tools", "Skills", in that order. |
| Tile | `.og-tile` (`is-selected` when added) | Row 1: icon, name, meta (for example "Issues and pull requests", "Local command · 4 tools"). Row 2: status (`.og-status`: "Connected" green, "Not connected" neutral, "Skill") and right a small button "Add" (primary) or "Added ✓" (secondary). Clicking toggles. |
| Footer | `.og-dialog-foot` | Left muted "N in use by this schedule"; right primary "Done". |

Choosing applies at once (no apply step). A "Not connected" service can be added; the draft card's warning tile then shows. Below 760 px the two columns stack and the group list becomes a row. Focus moves into the dialog on open, is trapped, Escape and Done close it and return focus to "Add from library". Data: Services = connector catalog and app-wide MCP library entries (`connectors:list`, `mcpLibrary:list`, `src/shared/types.ts:6757-6779`), own tools = custom MCP library entries, Skills = `skillLibrary:list` (`SkillLibraryEntry`, `types.ts:1570`). Connected state comes from the library entry's authorization state (`types.ts:1298`).

## 5. New functionality

| Item | What the user gets | What it needs | Rule that applies |
| --- | --- | --- | --- |
| Ask box and draft call | Describe a schedule in a sentence, see four steps, get a draft to accept. | **Shared types, IPC and main-process work.** A one-shot completion that returns a `ScheduleSaveInput` (plus summary, next runs, cost basis) and saves nothing. The conversation tool `propose_schedule` already produces this shape (`ScheduleProposalItem`, `types.ts:9982`) but only inside a run and through a card; it cannot be called from the page. Needs a new desktop-only channel (or the existing one-shot path, `RunManager.completeForProject`, used by `capabilities/service.ts:81`) with its type, `DESKTOP_CHANNEL_MUTATES` entry (`src/main/ipc.ts:150`) and register call added together (`overhaulIpc.test.ts` fails otherwise). The draft must go through `cleanScheduleInput` and `validate.ts` so a draft can never be `bypassPermissions` or wider than the target project. Real stage events for the four steps are optional: four coarse steps driven by the call's phases are enough. | Spends tokens: opens with a visible cost, key-repeat guard, daily and monthly caps (`spendGuard.ts`) apply, unknown cost is never shown as zero. Desktop-only. Needs the Reviewer. |
| Uses field | A schedule names the connectors and skills it uses; chips on the draft, table column, detail card. | **Shared types and main-process work. Not in the data model today:** `Schedule` and `ScheduleSaveInput` (`types.ts:9866`, `:9936`) have no connector or skill ids, `src/main/schedules/*` and `src/shared/schedule.ts` never mention skills or MCP, and neither `StartRunInput` nor `QuickRunInput` (`types.ts:3483`) takes run-level skills or MCP servers. Today skills and MCP servers are project specs with per-role grants (`Role.mcpServers`, `Role.skills`, `types.ts:580-586`); a scheduled team run uses its project's, an ask run uses Chat's. Needs: a new optional field on `Schedule` and `ScheduleSaveInput` (library ids), cleaned in `cleanScheduleInput` and stored in `store.ts`; `service.ts` `fire` applying them to both ask and team starts; a rule that a schedule never gains a tool its project's rules forbid (`permissionRules.ts`); `docs/design/schedules.md` and `docs/agent-notes/schedules.md` updated. | Connector access is a permission question: the Reviewer. A change that can raise spend (more tools, more runs) needs the Reviewer. A missing service asks again when the run starts (nothing auto-approved, as today). |
| Library pop-up | One list of services, own tools and skills with Add / Added. | Renderer only, reading existing list channels. | Imported skill and agent text (names, descriptions) is plain text. |
| Outcome strip in the table | Last runs as shape-and-colour marks. | Renderer only (data: `useScheduleInsights` histories). | Unknown stays unknown. |
| Undo after Create | One click removes a schedule just made. | Renderer only (`schedules.remove`). | Deletion of a schedule with no history: no confirm, because the notice itself is the confirm. Open question for the owner. |
| Cost estimate for a draft | "$0.40 a run" before any run exists. | Renderer plus the existing `runInsights.estimate`; basis `none` shows "No estimate yet". | Unknown cost is never shown as zero. |
| Pause all as a button | Same setting as the switch. | Renderer only. | None. |

Already exists and stays: the conversation route. The harness tools `list_schedules` and `propose_schedule` (`src/main/runtime/harnessTools.ts:3783-3955`) run on the roots of Chat, team and single runs on the desktop host and are refused on a scheduled run; the proposal card (`components/proposals/SchedulesProposalBody.tsx`, test id `proposal-schedules`) approves all or nothing through `ScheduleService.applyProposal`; the mock markers are `[mock:schedule]` (daily 00:00 "Nightly PR monitor") and `[mock:schedule-once]` (once, 10 s ahead) (`docs/agent-notes/schedules.md`). The page's draft card is a second way to the same result, not a replacement for the card.

Desktop surface only: `schedules:save`, `remove`, `setEnabled` and `runNow` are refused on every surface except the desktop (`docs/agent-notes/schedules.md` "Contract"); the page may call them, the CLI and agents may not. Running a schedule now and the scheduler's own starts are actions that spend: they pass the spend guard, the per-run cap (`scheduledRunCap` = min of schedule budget and project cap) and the project's rules.

## 6. Copy

Exact board strings (real copy). Code strings that differ are marked.

| Where | String |
| --- | --- |
| Top bar | Schedules |
| Context sentence | "**2 schedules** · about $9.40 a week · next run tomorrow 07:30" (figures are sample; code today says "N on · next run …" and keeps "all paused" / "nothing due": keep the code's wording for those states) |
| Context buttons | Pause all; New schedule |
| Ask box | placeholder "Describe what should happen and when"; hint "Nothing is scheduled until you create it."; buttons "Write it myself", "Draft schedule" |
| Progress | "Drafting your schedule"; Cancel; "Reading what you asked for"; "Working out when it runs"; "Choosing what it needs from your library"; "Estimating what it costs" |
| Draft | "Drafted for you"; "by the assistant · $0.01"; "Next runs"; "Uses"; "Cost"; "Add from library"; "$0.40 a run · about $0.40 a week"; "stops at $1.00 a run"; "Slack is not connected yet"; "Connect Slack"; "You can create the schedule now. It will ask you again if Slack is still missing when it runs."; "What the assistant will be told"; "Create schedule"; "Draft again"; "Edit details"; "Discard" |
| Created | "Scheduled"; "first run Mon 15 Dec at 09:00"; "Undo"; tag "New" |
| Table | Schedules; headings Schedule, When, Next run, Uses, Last runs, Weekly; "None yet" |
| Detail | "Uses", "Weekly cost", "Last 5 runs", "4 of 5" / "finished", "Run now", "Edit", "Delete", status "Finished" |
| Library | "Add from your library"; "for “<name>”"; "Everything", "Services", "Your own tools", "Skills"; "Manage library"; "Search services, tools and skills"; "Connected only"; "Connected", "Not connected", "Skill"; "Add", "Added ✓"; "N in use by this schedule"; "Done"; Close |
| Existing strings to keep | "Schedules are paused" banner and `SCHEDULES_PAUSED_BANNER`; "No schedules yet" / "Ask in Chat or create one with New schedule." / "Open Chat" empty state (`SchedulesView.tsx:260-271`); "Schedules could not be loaded" / "Try again"; "Loading schedules…"; "The pause setting could not be read."; "Delete <name>?" confirm text; the intro "Runs only while OrgAI is open. Times use this computer's time zone." (not on the board: keep it as the idle hint under the ask box or as the empty-state description) |

The board names the weekly column "Weekly"; the code's figure text is "Weekly cost…" while loading (`:84`): keep the code's loading and error words.

## 7. Motion

From SPEC 14.4 "Schedules" (recipes in `../orgai.css` section 34, hooks `useArrival`, `useExitPresence`):

| What moves | How | Recipe |
| --- | --- | --- |
| Draft schedule | The progress card rises in; the four steps tick one by one (the working step blinks at `--dur-pulse`). | `motion-enter-lg` |
| Draft ready | The draft card rises in. | `motion-enter-lg` |
| Create | The new row rises in with a green wash; the notice comes and goes. | `motion-enter`, `motion-exit` |
| Add from library | The pop-up rises 8 px and scales from 0.96; the backdrop fades. | `dialog` |
| Selecting a row | Instant; the detail card fades in. | `motion-view` |
| Inline selectors | Scale from 0.96 at the trigger. | `motion-pop` |

Reduced motion (OS or the app's setting) and Pause motion show the end states: no blink, no rise (`orgai.css:629`, `:370`).

## 8. Accessibility

- The progress card is `aria-live="polite"`; each step's state is also text for screen readers (done, working, waiting), not only a mark. Announce "Draft ready" in the page live region (`data-testid="schedules-live"`, `role="status"`) when the draft card appears, and "<name> created. Next run …" after Create (as today, `SchedulesView.tsx:322`).
- Focus: after Draft schedule the focus stays in the ask box until the draft arrives, then moves to the draft card's name field only if the user has not moved focus elsewhere (a decision card never takes focus from a text field, CLAUDE.md). After Create focus goes to the new row's name button. After Delete focus returns to the `h1` (`:162-165`).
- The library pop-up has `role="dialog"` and `aria-label="Add from your library"`; the board carries no `aria-modal`, so add it and trap focus. Tiles are real buttons; "Added ✓" has `aria-pressed="true"`. Nav counts are read as part of the label.
- The reference table uses `th scope="col"` and `th scope="row"` for the name cell: keep. The outcome strip carries `role="img"` with `aria-label="Last N runs"`; extend the label to name each run's outcome in words, as `runBarsSummary` does today (`lib/schedulesBoard.ts:265`), because shape and colour alone must not carry the state.
- The ask box textarea has `aria-label="Describe a schedule"`. Inline `.og-inl` buttons need accessible names that include their role ("Day: Monday", "Time: 09:00", "Runs as: one assistant").
- Status words stay on every state (Finished, Running, Needs attention): colour is never alone.

## 9. Tests

Driven by `e2e/schedules.mjs` (561 lines, token-free, mock adapter, in `e2e:free`; mapped in `scripts/e2e-select.mjs:82`) and `e2e/home-checks.mjs:268-312` (opens Schedules from Project home, reads the run bars). Test ids to keep: `schedules-view`, `schedules-summary`, `schedules-cost`, `schedules-pause-all`, `schedules-paused-banner`, `schedules-pause-hint`, `schedules-new`, `schedules-empty`, `schedules-empty-chat`, `schedules-error`, `schedules-retry`, `schedules-loading`, `schedules-refresh-error`, `schedules-action-error`, `schedules-live`, `schedule-row` (+ `data-schedule-id`, `data-state`), `schedule-select`, `schedule-state`, `schedule-state-reason`, `schedule-timing`, `schedule-target`, `schedule-next`, `schedule-cost`, `schedule-last`, `schedule-unread`, `schedule-toggle`, `schedule-run-now`, `schedule-edit`, `schedule-delete`, `schedule-delete-confirm`, `schedule-history-toggle`, `schedule-history`, `schedule-history-row`, `schedule-history-open`, `schedule-runbars` and `schedule-detail-runbars` (and their `-readout`), `schedule-detail`, `schedule-detail-name`, `schedule-detail-task`, `schedule-detail-cost`, `schedule-detail-note`, `schedule-week`, `schedule-week-day`, the editor's `schedule-editor` and every `schedule-field-*` / `schedule-error-*` / `schedule-save-error` / `schedule-next-runs` / `schedule-next-run`, the proposal card's `proposal-schedules`, and the run meta's `run-meta-scheduled`.

Selectors that must change in the same change:

- `schedule-row` is one card per schedule today; on the board it is a table row (`tr`). Keep the test id on the `tr` and move `schedule-toggle`, `schedule-run-now`, `schedule-edit`, `schedule-delete`, `schedule-history-toggle` into the detail card (`schedules.mjs:217-258` reads them under `rowA`). The script's row-scoped locators need re-scoping to the detail card.
- `schedules.mjs:141-145` asserts the empty state teaches the chat path and does not repeat New schedule; the ask box now also shows when the list is empty: update the assertions and keep a single creation entry rule.
- `schedules.mjs:250-258` expects `schedule-toggle` to be `role=switch` with `aria-checked`; keep it a Switch in the detail card or change the assertion.
- `schedules.mjs:263` expects `schedule-week` with 7 `schedule-week-day`: update if the week strip is dropped.
- `schedules.mjs:387-390` clicks `schedules-pause-all` and expects the banner: keep working when it is a button.
- Add: ask-box draft flow on the mock adapter (a mock marker for the draft call, token-free), the library pop-up (open, add, Done, "Connected only"), the Uses chips on create and edit, Undo.

Unit tests beside the code: `src/shared/schedule.test.ts`, `src/shared/view/schedules.test.ts`, `src/main/schedules/*.test.ts`. Add tests for the new field's cleaning and for `fire` applying it, and for the draft validator. `e2e/motion.mjs` gains the progress card, draft card and pop-up (SPEC 14.5).

## 10. Done when

- [ ] Layout matches `../screens/Schedules.dark.jpg` and `.light.jpg` at 1440 px and at 760 px, in all five states.
- [ ] Every element in section 3 is present and every interaction in section 4 works.
- [ ] The old page (row cards, per-row switch, week strip as a separate styled block, `.schedules-*` CSS) is gone.
- [ ] Draft schedule spends only after the guard checks, shows its real cost or "Not priced", and a held Ctrl+Enter drafts once.
- [ ] Nothing is stored until Create; Discard and Cancel store nothing.
- [ ] A schedule's Uses ids are stored, shown in the table and detail, and applied at run start; a schedule cannot gain a tool its project forbids.
- [ ] A not-connected service shows the warning tile and the run still asks if it is missing.
- [ ] Run now, Edit, Delete, Pause all, row context menu, history, and the unread dot all still work with the test ids in section 9.
- [ ] Reduced motion shows end states.
- [ ] `npm run typecheck`, the unit suite and `e2e/schedules.mjs` pass with selectors updated; `docs/agent-notes/schedules.md` and `docs/design/schedules.md` updated; Reviewer passed.

## 11. Not designed or not verified

Not designed: keep today's behaviour and place in the nearest group.

- Week strip (`WeekStrip.tsx`, test ids `schedule-week*`): not on the board. Keep as a quiet card between the ask box and the table, or ask the owner to drop it. It repeats the Next run column, which the "say it once" rule disfavours.
- Per-row state badge, "Added from a chat" origin mark, unread dot, state reason line (`schedule-state-reason`, "Needs attention" explanation): put the badge and reason in the table row's meta line and the detail card header; the unread dot beside the name.
- Per-row on / off Switch and the History disclosure with its table: move into the detail card.
- Detail facts "Who", "If it needs you", "May change files", "Spending limit", "Next run" (`detailFacts`, `lib/schedulesBoard.ts:173`): not on the board; keep as a facts list in the detail card.
- Paused banner, action-error banner, loading, load-error and empty states: not drawn; restyle with the kit's notice and `.og-empty`.
- The outcome strip has no mark for "needs you" (the code's triangle, `RunBars.tsx:19`) or for cost per run (the bars' height today). Decide whether to add a mark variant or fold "needs you" into the ring; per-run cost stays reachable in the row's history and in `schedule-runbars-readout`.
- The "Runs as" selector offers only One assistant (Chat) and Team run in a project on the board; the editor also has the single-assistant option on a project (`team: 'single'`), a folder and "Let it make changes" for ask targets. They stay in the editor.
- Draft sentence variants for non-weekly timing (interval, cron, once): not drawn. The inline day / time buttons fit daily timing only; interval, cron and once drafts open "Edit details" or show the timing as one `.og-inl` that opens the editor's timing group. Owner to confirm.
- How a draft created from the page is marked: `Schedule.createdBy` is `'user' | 'agent'` and `'agent'` means an approved proposal ("Added from a chat"). A draft accepted on this page would be stored as `'user'`. Whether to mark it is open.
- Which connection and model make the draft: no setting exists for a global one-shot; App settings › Assistant models has `quickRunModel` (`docs/agent-notes/assistants-skills.md`). Open question.
- Draft cost "$0.01" on the board is sample data.

Not verified:

- Whether Chat (ask) runs can load library MCP servers and skills at all today without a project; the code read shows run-only MCP installs for Chat but no run-start parameter for them. Read from types only, not run.
- Whether `schedules.runNow` has a key-repeat guard in the renderer. `ScheduleRow.tsx` uses a plain `Button` `onClick`; none was found. Add one (the action spends).
- The board's step timing, 6 s created-notice timeout and the Undo window are demo values. (as built: 10 s.)
- Nothing here was built or run; screenshots were read, code was read, no test was run.
