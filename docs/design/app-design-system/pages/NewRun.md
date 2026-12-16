# New run (`NewRun`)

> The blank page behind "+" in a project: write the task, set how this one run should go, start it.

| | |
| --- | --- |
| Screens | `../screens/NewRun.dark.jpg` (Model selector open), `../screens/NewRun.light.jpg`, states `../screens/NewRun.ask.dark.jpg` (Permissions open), `../screens/NewRun.limit.dark.jpg` (Spending limit open) |
| Reference markup | `../reference/NewRun.html`, `NewRun.ask.html`, `NewRun.limit.html` |
| Generator | `../source/p-newrun.mjs` (`SELECTORS`, `NEWRUN_BODY`, `NEWRUN_SCRIPT`), `../source/p-pages.mjs:257` |
| Replaces | `src/renderer/src/components/NewRunPage.tsx` (480 lines), `components/newRun/SettingTile.tsx`, `SpendLimitControl.tsx`, `WhoWorksPanel.tsx` (layout), the `.nr-*` styles in `styles/new-run.css`; the chips of `components/runSettings/*` are restyled as selectors |
| Build stream | P11 New run and New project (the selectors come from F7), in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![New run, dark](../screens/NewRun.dark.jpg)

## 1. What it replaces

This page replaces the existing New run page. Do not keep the old layout, classes or components beside it.

Today (`NewRunPage.tsx:246-479`): a heading (`new-run-heading`, "What should the team do?" or "What do you want to ask?"), a lead sentence, the `Composer` with a "Who does it" switch (Team / Ask one assistant, `new-run-mode`), then `RunSettingsRow surface="start"` holding six `SettingTile`s (glass tiles with a label, a chip control and a help line), a note "Applies to this run only.", the "Pick up" list, and an aside "Who will work on it" (a panel with group checkboxes, the cost and time estimate, a promise line, Start and "Save as a schedule"). Two columns from 800 px (`SIDE_BY_SIDE_MIN_PX`).

The design: one narrow column (`is-narrow`, 860 px) (as built: `Page width="mid"`, 1140 px, because the reference markup is `.og-page.is-mid`; `impl/P11.md`). The task box carries a banner of selectors attached to its bottom edge (`.og-setbar`): Model, Effort, Permissions, Planning, Goal, Spending limit, and Reset. "Who will work on it" is one line under the box with the likely cost and time. The aside and the tiles go.

Kept (logic): the draft (`composerDrafts[newRunDraftKey(project.id)]`), `startRun` with every option it sends (`NewRunPage.tsx:355-363`), the per-draft picks (not remembered across starts or projects, kept when a start is refused, `:133-167`), the widening confirm, `linkedStart` (to-do link), `useRunEstimate`, `parseRunLimit`, the project start refusal banner, setup states, the schedule editor, `McpAuthNotice`, `FolderTrustNotice`, `TeamFilesPointer`, the scaffold section, paste anywhere (`data-paste-scope`).

## 2. Layout

Page frame with the project top bar (Live tab active on the board, since "+" lives on the run tabs). `.og-page.is-narrow` (860 px). Top to bottom:

1. Context row `.og-ctx`: sentence "Nothing is sent until you start." and a ghost "Cancel" at the right.
2. Task box `.og-composer`: a textarea (4 rows, placeholder "What should the team do?") and, as its last row, `.og-setbar` (`role=group`, `aria-label` "Run settings"): six `.og-sel` selectors, a spacer, ghost "Reset". Items wrap to a second line on narrow widths. Opens menus downward, upward when near the bottom (`.og-setbar.is-up`).
3. One line `.og-line`: role avatars, muted "{roles} · likely {cost} · {time}", spacer, ghost "Save as a schedule", the key hint `Ctrl Enter`, primary "Start run".
4. Card "Or pick up from" with a count and rows (title, meta, one button).

Menus `.og-pop` are 300 px wide (`max-width: calc(100vw - 48px)`), near-opaque, one open at a time (`orgai.css:588`). Under 760 px controls are 44 px and the setbar wraps. The page scrolls as one.

## 3. Elements

### Context row and task box

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Sentence | `.og-ctx` | "Nothing is sent until you start." | | New copy. |
| Cancel | `.og-btn.is-ghost` | "Cancel" | | New. Leaves the draft page the way closing the "+" tab does and returns to the previous place; the draft text stays saved (`composerDrafts`). The exact call is not designed (section 11). |
| Task | `.og-composer textarea` | placeholder "What should the team do?"; aria-label "Task" | focus draws the one box highlight (SPEC 13.1) | Draft text in `composerDrafts[newRunDraftKey(project.id)]`. Ctrl+Enter starts (with the key-repeat guard, CLAUDE.md). Images pasted anywhere join the draft. Code placeholders: "Describe the task" (team) and "Ask a question or give a small task" (ask); keep the code's per-mode placeholder (flag). |

### Selectors in the setbar

Each selector is a button `.og-sel` showing the label and the current value, `aria-haspopup="listbox"`, with a chevron that turns when open; its menu is `.og-pop` (`role=listbox`, options `.og-opt` `role=option` with a name, one explanation line and a tick on the current one). Choosing applies at once and closes the menu (SPEC 13.1). Every setting is for this run only: the project keeps its own.

| Selector (board label) | Code today | Value shown | Menu (code's options win over the board's) | Sent as | Test ids to keep |
| --- | --- | --- | --- | --- | --- |
| Model | tile "Model", `StartModelControl` (`components/runSettings/StartModelControl.tsx`) | `{label} · {connection}`, or "Project default"; "Changed" when picked | A search field "Search models" and a list grouped by connection (`fieldset` legend = connection label and id), each option the friendly label with the exact model id under it; the default is marked "Default"; footer "Model for the lead agent. Roles set to inherit follow it." (Ask mode: "Model for the assistant."); link "Use default" when changed. Picking applies and closes. Loading, error and "Retry loading" states, "No models match your search." (`ModelPickerList.tsx`). | `startChoicesToSend` -> `modelSelection { model, connection }` only when it differs from the default | `run-model-change`, `run-model-picker`, `run-model-current`, `run-model-search`, `run-model-list`, `run-model-choice`, `run-model-help`, `run-model-default` |
| Effort | tile "Effort", `EffortControl` | "Model default", Low, Medium, High, Extra high, Max (`EFFORT_LABEL`); "Changed" | One option per level the lead's adapter takes (`effortOptionsFor`: Codex has Low, Medium, High; others add Extra high and Max), plus "Model default". The board omits Extra high. A picked level the new model does not take falls back with a message (`fitEffort`). | `effort` via `startChoicesToSend` (fitted) | `run-effort-change`, `run-effort-picker`, `run-effort-current` |
| Permissions | tile "Asking you", `PermissionModeControl` | one word per mode in the chip today (Ask, Edits, Auto, Strict, Plan, Bypass); show the full title in the selector | Six modes: "Ask before risky actions" (`default`), "Edit freely, ask for commands" (`acceptEdits`), "Go ahead within the rules" (`auto`), "Never ask" (`dontAsk`), "Plan only" (`plan`), "Skip all checks" (`bypassPermissions`) (`lib/permissionWords.ts`), each with its one-line trade-off and exact engine name as secondary text; the project's mode marked "Project default". The board draws three invented options ("Ask before every change", "Follow the rules"): do not use them. Footer: "Changed for this run only." / "From this project's settings." A mode that asks less than the project's opens a confirm first (`isWideningMode`, `wideningConfirmOptions`); a narrower one applies at once; key repeat never activates an option. Tone: warning for `acceptEdits` and `auto`, danger for `bypassPermissions`, with icon and words. | `permissionMode` only when different from the project's | `run-permission-change`, `run-permission-picker`, `run-permission-current`, `run-permission-choice`, `run-permission-confirm`, `run-permission-apply`, `run-permission-cancel`, `run-permission-error`, `run-permission-note`, `run-permission-status`, `run-permission-option-icon` |
| Planning | tile "Planning", `PlanningControl` | "Quick plan", "Plan first", "Plan first, then ask me" | Three options with help: "The lead plans as it starts working." / "The lead is asked to read the project first and write a detailed plan." / "The lead is asked to only read until you approve its plan. Team members cannot start before that." plus the note "Planning time, not a permission: the run can still make changes once it starts." The board's "Plan first / Straight to work / Plan only" is wrong: "Plan only" is a permission mode and the code forbids the name here (`lib/runSettings.ts:421`). Hidden in Ask mode and when the page cannot choose (`showsPlanningChoice`); a hidden choice resets to Quick plan. | `planningToSend(planning, showPlanning)` | `new-run-planning`, `run-planning-change`, `run-planning-picker`, `run-planning-current`, `run-planning-help` |
| Goal | tile "Goal", `GoalControl` | "Balanced", "Faster", "Cheaper" | Optimise-for options with help ("Weighs speed and cost together." / "Treats every step as urgent and may spend more on side work." / "Prefers the cheaper tier everywhere and accepts a slower run."), "This is the project default." on the default. The board's "None / Until tests pass / Custom goal" does not exist in the code: do not build it. Shown only when staffing is automatic and the run is a team run (`showsGoalChoice`). | `goalToSend(project, ask, pickedGoal)` | `new-run-goal`, `run-goal-change`, `run-goal-picker`, `run-goal-current`, `new-run-goal-help` |
| Spending limit | tile "Spending limit", `SpendLimitControl` (an amount field) | the project's limit, or the amount typed | Board: a menu of presets ("$1.00", "$5.00 the project default", "$2.50 half the project limit", "Custom"). Code: a free number field (`$`, minimum 0.01) with placeholder "Project limit $X" or "No limit set", `aria-label` "Limit for this run ($)"; empty means the project's limit applies. Build the selector as the board draws it, with options derived from the project's cap (the cap, half of it, and a fixed small amount; none above the cap), and "Custom" revealing the amount field. A figure above the project's limit is refused with its reason, never silently capped (`parseRunLimit`, `newRunData.ts`); the error `new-run-limit-error` shows under the setbar and Start is refused with the draft kept. Footer: "Pauses and asks at the limit. Only lower than the project's {cap}." (the code writes it without the figure). The sample amounts are invented. | `maxBudgetUsd` when a valid amount is set | `new-run-limit`, `new-run-limit-error` |
| Reset | none today (each control has its own "Use default") | ghost "Reset" | New. Clears every pick on this draft (`resetPicks`, `NewRunPage.tsx:158-166`: planning, goal, model, effort, groups, limit, mode). It does not clear the task text. Keep the per-control "Use default" in the Model menu. | none | |

Design facts: the Planning and Goal selectors are hidden as above, so the setbar may show four or five selectors. Showing the value in each selector, plus "Changed" state, is the old chip's `data-default` attribute: carry it as `data-default` on `.og-sel` (e2e reads it, `run-start.mjs:293`).

### Under the box

| Element | Shows | Behaviour |
| --- | --- | --- |
| Who will work on it line | avatars of the roles that will work, then "{role names} · likely {cost} · {time}" | Cost and time come from `useRunEstimate` (`new-run-estimate`, `new-run-estimate-cost`, `new-run-estimate-time`, `new-run-estimate-note`, states `data-state`). Unknown cost is never shown as zero: a lower bound is "$0.84+", a missing figure "Not priced" (SPEC section 4). Ask mode reads "One assistant" and "No team, no plan." (`WhoWorksPanel.tsx:116-117`). Keep `new-run-who`, `new-run-who-count`, `new-run-role-root`, `new-run-promise`. |
| Group on / off | per-group checkboxes (`new-run-group`, `new-run-group-check`) that leave a group's roles out of this run | Not on the board. Not designed: keep, place under the line as a disclosure "Who works on it" holding the group rows (the orchestrator row is always on, `title` "The orchestrator always works on the run."). Writes `excludeRoleIds` (`NewRunPage.tsx:359`). |
| Who does it | switch Team / Ask one assistant (`new-run-mode`), sticky per project in `localStorage orgai.newRunMode.{projectId}` | Not on the board. Not designed: keep, place as a two-option segmented row at the left end of the line under the box. Ask mode: no group exclusion, Planning and Goal hidden, Start reads "Ask", heading "What do you want to ask?", lead text "One assistant answers, with no team..." (`askLead`). |
| Save as a schedule | ghost button | Opens `ScheduleEditor` seeded from the draft (`scheduleSeed`: prompt, mode, picked model, limit, excluded count, whether effort or goal were picked). Keep `new-run-schedule`. Exists (`WhoWorksPanel.tsx:157`). |
| Key hint | `.og-kbd` "Ctrl Enter" | Display only. |
| Start run | `.og-btn.is-primary` | Calls `startRun(text, {...})` (`NewRunPage.tsx:355-363`). Disabled with a reason when the box is empty or a refusal applies (`send.canSend`, `send.reason`). Label "Start run" (team), "Ask" (ask), "Start without setup" while setup is pending. Keep `new-run-start`. The view then fades to Live (`motion-view`). |

### Pick up

| Element | Shows | Behaviour |
| --- | --- | --- |
| Card "Or pick up from" with count | runs that can continue and open to-dos | Rows from `PickUpList` (`new-run-pickup`): an "Earlier" run row (`new-run-pickup-run`) opens that run; a to-do row (`new-run-pickup-todo`) starts a session from it with a confirm (`startSessionFromTodo`). Board rows: "Try again" on a failed run, "Start session" on a to-do. Same data and calls. |

### Not on the board (keep)

| Element | Where it goes |
| --- | --- |
| Setup pending state: EmptyState "Set this project up with the Architect" or "Setup is not finished", buttons "Start setup" / "Resume setup" / "Open the setup session" / "Open the org change session" (`new-run-open-setup`); the composer then reads "Start without setup" with the note "Skips the Architect: the run uses the current team and settings." (`new-run-skip-setup`) | in place of the setbar |
| Virtual projects (Chat): no settings row (`canChooseMode` false) | unchanged: no setbar, no line |
| Start refusal banner "{reason} Start still tries; the run reports the same problem if it cannot begin." (`new-run-start-refusal`) | above the task box |
| `McpAuthNotice`, `FolderTrustNotice`, `TeamFilesPointer`, `TodoDraftNote` | above the task box |
| "Other runs of this project" list (`new-run-others`, link buttons "R15: ... (needs you)") | the run tabs already list them; keep the list only if the tabs hide them (not designed) |
| Scaffold section "Scaffold the project" with its permission-mode sentence | below the pick-up card |
| Note "Applies to this run only." (`run-settings-note`) | The Cancel sentence and per-menu footers carry it; keep the text as the setbar's `title` or a hint, not as a second box |

## 4. Interactions

| Interaction | What it does | Status |
| --- | --- | --- |
| Click a selector | opens its menu, closes any other (`motion-pop`); the chevron turns; click again or Escape closes; focus returns to the selector | Exists (Popover); Changed (look) |
| Choose an option | applies and closes. Model, Effort, Planning, Goal, Spending limit write the draft picks; Permissions confirms first if it asks less | Exists |
| Search models | filters the model list as you type; the search field is focused when the menu opens | Exists (`ModelPickerList`) |
| Arrow keys in a menu | move focus only; Enter or Space applies; a held key never applies (CLAUDE.md key-repeat rule) | Exists |
| Reset | clears all picks | New |
| Cancel | leaves the page | New |
| Ctrl+Enter or Start run | sends with the picks; on a refused start the draft and picks stay and the reason shows | Exists |
| Save as a schedule | opens the schedule editor; Save then opens Schedules on that schedule | Exists, `NewRunPage.tsx:421-443` |
| Pick up row | opens the run, or starts a session from the to-do | Exists |

Spending and the rules: the Spending limit can only narrow the project's cap (`CLAUDE.md`: caps only narrow from a non-desktop surface; per-run cap in `spendGuard.ts`). Start keeps the daily, monthly and per-run caps, shows a refusal with its reason, and the key-repeat guard on Ctrl+Enter (SPEC section 9 note on Project home: the same guards apply on every start path). Choosing a model never sends. A change to Permissions that asks less than the project confirms first.

## 5. New functionality

| Item | Needs |
| --- | --- |
| Banner of selectors replacing tiles | Renderer only (same controls, same state) |
| Reset button | Renderer only |
| Cancel button | Renderer only |
| Spending limit presets and "Custom" | Renderer only (derived from `project.maxBudgetUsd`); the amount rules stay |
| Context sentence "Nothing is sent until you start." | Renderer only |

Anything that can raise spend (a model, effort or permission pick; the limit) writes the same fields as today; no ceiling, default or staffing profile changes, so no Reviewer gate beyond the usual review of a UI change that carries run-start logic.

## 6. Copy

Board strings (exact): "Nothing is sent until you start."; "Cancel"; "What should the team do?"; "Run settings"; labels Model, Effort, Permissions, Planning, Goal, "Spending limit"; "Reset"; "Search models"; "Orchestrator, Implementer, Reviewer and Tester · likely $0.60 to $1.40 · 8 to 15 min"; "Save as a schedule"; "Ctrl Enter"; "Start run"; "Or pick up from"; "Try again"; "Start session".

Where the board differs from the code:

| Board | Code | Use |
| --- | --- | --- |
| Permissions (label) | tile "Asking you" | board (SPEC 13.2 names it) |
| Permissions options: Ask before risky actions, Ask before every change, Follow the rules | six modes with titles from `lib/permissionWords.ts` | code |
| Planning options: Plan first, Straight to work, Plan only | Quick plan, Plan first, Plan first, then ask me | code |
| Goal options: None, Until tests pass, Custom goal | Balanced, Faster, Cheaper | code |
| Effort options: Model default, Low, Medium, High, Max | adds Extra high (Claude) | code |
| Model group headers: "Claude · subscription", "OpenAI Codex · API key" | connection label and connection id | code |
| Model footer: "The lead agent. Other roles keep their own." | "Model for the lead agent. Roles set to inherit follow it." | code |
| Permissions footer: "Only for this run. The project keeps its own setting." | "Changed for this run only." / "From this project's settings." | code |
| Spending footer: "...Only lower than the project's $5.00." | same without the figure | board, with the real cap |
| Placeholder "What should the team do?" | heading "What should the team do?" and placeholder "Describe the task" | board placeholder for team mode; keep the code's ask-mode placeholder |
| Model names, cost range, times, run titles | invented samples | do not copy |

## 7. Motion

SPEC 14.4 New run: selectors pop one menu at a time (`motion-pop`, `og-pop-in`, the chevron turns); Start run presses (`press`) and the Live view fades in (`motion-view`). The page itself enters as today (`motion-enter-lg` on the column, `NewRunPage.tsx:285`). Reduced motion removes the animations (`orgai.css:597`).

## 8. Accessibility

- The setbar is `role=group` "Run settings"; each selector is a button with `aria-haspopup="listbox"` and `aria-expanded`; its accessible name includes label and value ("Model Opus 5.5"); menus are `role=listbox` with `role=option` and `aria-selected`.
- Focus: opening a menu moves focus into it (the search field for Model); Escape closes and returns focus to the selector; Tab out closes.
- Permission picks that widen are confirmed in a dialog; the key-repeat and double-click guard stays (`inflight`, `PermissionModeControl.tsx`).
- Tones (warning, danger) always come with an icon and the name.
- The estimate region exposes its state; errors use `role=alert` (`new-run-limit-error`, `composer-error`).
- Targets are 44 px under 760 px.

## 9. Tests

e2e `e2e/run-start.mjs` is the main driver. It uses: `run-settings` and `run-settings[data-surface]` (the row, `:140`, `:449`, `:846`; the New run row is `data-surface=start`, the Live row `live`), `run-model-*` (`:76`, `:467`), `run-permission-*` (`:282-293`), `run-effort-*`, `run-goal-*`, `run-planning-*`, `run-settings-note`, `new-run-mode` (`:245`, `:249`, `:624-625`, `:766`: clicks the radio labels "Ask" and "Team"), `new-run-ask-lead`, `new-run-who`, `new-run-group`, `new-run-group-check`, `new-run-role-root`, `new-run-estimate*` (`:382`), `new-run-limit`, `new-run-limit-error`, `new-run-start`, `new-run-mode-desc`. It also checks the order of the chips (`:210`: `[data-testid=run-settings] .popover-wrap > button`) and that no dialog, status or note sits inside the live row (`:846`).

Also: `e2e/presets.mjs` and `e2e/clone-start.mjs` start runs; `e2e/todos.mjs` uses the to-do start; `e2e/schedules.mjs` uses the schedule editor opened from here (`new-run-schedule`). `e2e/folder-trust.mjs` uses the notices.

Update in the same change: `.popover-wrap > button` chip-order checks; the `new-run-mode` radio-label clicks if the mode control changes shape; any selector on `.nr-tile`, `.nr-aside`, `.run-chip`; the live row selectors if the run view shares `RunSettingsRow` (it does: the Live composer keeps three chips, see the Live spec, so `RunSettingsRow` stays and only the start surface changes). Unit tests that stay valid: `components/newRun/newRunData.test.ts`, `useRunEstimate.test.ts`, `lib/runSettings.test.ts`, `lib/runGoal.test.ts`, `lib/permissionWords.test.ts`.

## 10. Done when

- [ ] Layout matches `../screens/NewRun*.jpg` at 1440 px and 760 px, dark and light.
- [ ] The three states (Model, Permissions, Spending limit open) match the screens, with the code's option sets.
- [ ] Every run setting in the table of section 3 is reachable and writes the same field as today; nothing from the old tiles is lost.
- [ ] Reset clears the picks and not the text; Cancel leaves the page and keeps the draft.
- [ ] A widening permission pick still confirms; a limit above the project's is refused with its reason; Start keeps the key-repeat guard and shows cap refusals.
- [ ] Unknown cost is never shown as zero in the estimate line.
- [ ] Setup-pending, virtual-project, refusal, notice and scaffold states still work.
- [ ] Nothing from `NewRunPage.tsx`'s old layout remains; typecheck, unit suite and `run-start.mjs` pass with updated selectors.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- Team / Ask switch, group exclusion, scaffold section, other-runs list, setup-pending page, virtual-project page, notices (section 3, "Not on the board").
- Selector value text for long model names and the wrapped second line of the setbar.
- The Cancel action's exact target (previous place, or closing the draft tab): not read in the run-tab code.
- Loading and error states of the Model menu.
- Light screens exist for the main state only.

Open questions:

- The board's Goal, Planning and Permissions options are not the code's; this spec follows the code. Confirm with the owner that the board options were only samples.
- The Spending limit presets (derived from the project cap) are a design inference; the code has only a free amount field.
- Whether `RunSettingsRow` and the Live composer chips (the three chips under every Live tab) change with this page: the SPEC keeps those three chips; the start surface is the only part replaced here.

Not verified: that `run-start.mjs:293` reads `data-default` from the permission chip (seen as `run-permission-change[data-default]`); the exact behaviour of the Cancel path; live provider behaviour of any model, effort or planning choice (CLAUDE.md: fake-adapter tests only).
