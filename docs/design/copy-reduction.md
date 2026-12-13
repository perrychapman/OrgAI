# Copy reduction (2026-11-30)

> History: replaced for layout, look, copy and motion by docs/design/app-design-system (built 2026-12). Behaviour and safety notes here still hold where CLAUDE.md or docs/agent-notes say so.

Owner request: remove wordiness from every page and consolidate text, to cut clutter. This file is the shared
standard for that pass and for new copy afterwards. Status and what each group changed are appended under
"Implementation notes" by the group that did it.

## What to cut

1. A hint that restates its label or control: delete it ("Theme" / "Choose the theme for the app").
2. More than one helper line per setting, field or card: merge into one, at most one sentence of about 12 words.
3. Page and section intros: remove, or keep one short sentence when the heading alone does not say what the page is for.
4. Stacked notes, banners and captions that say related things: merge into one line.
5. Empty states: a title plus at most one line and the action.
6. Dialog bodies: at most two sentences before the controls.
7. Filler: "Please", "Note that", "In order to", "You can", "This setting", "simply", "currently", repeated subject
   names, explanations of how the feature is built.
8. Explanations of a default the user did not change, and history ("previously", "used to").

Prefer deleting to rewording. Fragments are fine ("Applies to new runs."). Sentence case, no exclamation marks,
no em dashes or semicolons in new copy, industry-neutral wording as before.

## What to keep (shorten at most, never drop the fact)

- What spends tokens or money, what weakens a gate or a permission, what cannot be undone, what leaves the machine.
- Unknown cost is never shown as zero; "unknown" wording stays.
- The actionable part of an error or refusal (what happened, what to do next).
- Accessible names: `aria-label`, `aria-describedby` targets, `title`, alt text, live-region text. If a visible hint
  that an `aria-describedby` points to is deleted, remove the reference too.
- Do not move essential information into a hover-only tooltip.

## What not to change

- Labels of controls, tabs, panes, headings, menu items, command palette entries and decision-card kind names
  (the self-help docs, the application menu and e2e refer to them), unless one is longer than four words.
- `data-testid`s, ids, classes, layout, CSS, logic, props. The only structural edit allowed is removing an element
  that became empty, with the prop or CSS rule that only it used.
- Text produced by the main process, prompts, agent-facing strings, and text shown from user or agent data.

## Tests

For every string changed or removed, search `e2e/`, `src/**/*.test.ts(x)` and `docs/` self-help sources for it and
update assertions in the same change. Prefer a test id to a text match when rewriting an assertion.

## Implementation notes

(appended by each group)

### Group D: Outputs, Knowledge, Usage

About 45 strings shortened and 5 removed. These pages were already lean (the notes stack on Usage was mostly
built from `lib/usagePage.ts`), so the cuts are in the stacked notes.

- Usage: truncation, unpriced, partial and legacy notes shortened; the spend panel "No prices are known" note was
  merged into the spend summary; the "Cost by tier" explainer note was deleted, the other tier and lead notes
  shortened; Where it went, Runs worth a look and filter hints shortened; pacing caption and efficiency readings
  shortened. Hover definitions (`usageDefinitions.ts`, `usageEfficiency.ts` definitions) were left as they are.
- Outputs: the revise dialog hint under the text box now shows only near the length limit (its `aria-describedby`
  follows), plus shorter empty states, version banner, rename, external edit and formula notes. Delete
  confirmations were left whole (irreversibility and the Recycle Bin or Trash fact).
- Knowledge: empty states, the detail placeholder and the run panel empty lines shortened.
- Assertions updated: `usagePage`, `usageSpend`, `usageEfficiency`, `usagePacing`, `outputVersions` and
  `knowledgePossible` unit tests; `e2e/usage-app.mjs`, `outputs.mjs`, `outputs-versions.mjs`.

### Group B2 (AI providers, Tools and services, skills, import)

Roughly 60 strings shortened and 6 removed across `components/connections`, `connectors`, `mcp`, `skills`, `import`
and `lib/connectors.ts`: page and section descriptions, empty states, dialog descriptions, field hints in the preset
form, "stored encrypted" notes (now "Stored encrypted here. Never shown again."), disconnect and remove captions.
Kept as is: secret, spend and trust facts, `BRIDGED_NOTE`, the "Left empty:" proxy hints, "Values you entered stay"
(`per-project.mjs` asserts it) and "Until you choose roles" (`skills.mjs`). e2e assertions updated in
`connections.mjs` (proxies empty state).

### Group C (app Home, project setup, Team, Inbox, To-dos, Schedules, History, assistants)

About 85 strings shortened and about 8 removed (first-launch steps and cards, New project form hints, placeholders and
kind cards, clone and fork notes, Team Architect dialog, assistant tray, capability chooser, role delegation, Schedule
editor hints, Inbox notes, to-do draft note). These pages were already terse from earlier passes, so most edits cut
the second clause of a hint. Kept on purpose: the schedule notes in `src/shared/view/schedules.ts` and the to-do empty
text (asserted by `e2e/schedules.mjs`, `e2e/todos.mjs`, unit tests; shared, not edited), the fork preview lines
(`e2e/clone-start.mjs`), the "Choose what this project is for." blocker and the brief labels (`e2e/engagement.mjs`), and
any "Replace" wording on the found-team panel (`e2e/team-files.mjs` asserts its absence). Assertions updated in
`e2e/dashboard.mjs`, `e2e/team-files.mjs` and `e2e/todos.mjs`.

### Group B1: Settings pages

Files: `views/AppSettingsView.tsx`, `components/settings/*` (General, Appearance, Canvas, Branch rules, Work copies, Limits,
Permissions and mode cards, Maintenance, Model prices, Engagement plan, Context notes, Allowed folders, CLI row),
`components/updates/UpdatesSection.tsx`, `components/templates/*`, `components/kit/*`, `lib/settingsMenu.ts` (pane
subtitles), `lib/updates.ts` (manual-update notes), `lib/cliCommand.ts`. About 45 strings shortened, 12 removed (the
autosave line, the Appearance preview note, the Costs lead and hints that restated their label). A Keep-awake hint
was deleted together with its `describedBy`. Held: `FolderTrustSection` and `lib/folderTrust.ts` (gate wording, shared),
`StaffingSettings` text (`lib/roleStaffing`), and `settingsCopy` strings (group A). `e2e/connections.mjs` assertions for
the Costs lead and the New projects lead were updated. The Notifications rows were reworked by another run while
this pass was open; the merge kept that run's rows and wording, so they have not had this pass.

### Group A: shell, run view, decision cards, canvas, shared copy modules (2026-11-30)

Cut or shortened about 75 strings (roughly 15 removed outright, 60 shortened) across the run view, cards, banners and
shared copy modules. What changed:

- Run view: the Plan tab empty note, History empty and filtered-empty lines, Run actions tooltips (Interrupt, End
  session, Org retrospective: the settings path dropped, the spend word kept), the setup-done banner, the run tab "+"
  tooltip, sessions and permission chip tooltips, Transcript empty note, Usage panel notes, the Trends empty state and
  hatch note, the account popover mock line and the five-hour line.
- Cards: Merge review helper, Rule request scope list (the Deny bullet that restated the button is gone), the MCP
  install card (the helper no longer repeats the warning banner; run-only cards have no helper; shorter scope lines),
  the always-allow receipt, proposal apply notes (org chart, schedules), the org chart effect line and roster note
  (`lib/proposalNext.ts`).
- Run hold card: option details and the four confirmation bodies are two sentences at most; each still says it can
  spend and that work is kept; only the Add body (and the amount hint) also says project limits still apply. The paused text (`lib/runHold.ts`) is two short
  sentences.
- Team role editor: the description hint (the placeholder says it), the root's "does not report" clause, the slug
  hint, the must-involve description (now "Saved on <manager>."); the `aria-describedby` to the deleted hint is gone.
- Run settings: effort and model help, the bypass and widening confirmation bodies (dropped "Open approval cards stay
  open" and "Nothing is checked", folded into "skips every prompt and check"), the live permission footer, the rerun
  note, the model list load error.
- Banners and misc: offline, sign-in and update banners, command palette no-results, canvas "Applies across the app",
  office empty state and message log empty state, the canvas fold tooltip, remap preview footer, secret clear dialog,
  provider auth hints, saved-rule examples, ignored-rules note, `settingsCopy.ts` Learn-more texts, the plan guard line
  and the engagement worktree states.

- On request from the other groups: `settingsCopy.ts` descriptions (plan guard, five-hour share, subagent depth;
  keep runs, concurrent subagents and run messaging were already one short line), `roleStaffing.ts` staffing, goal
  and review lines, `roleConnection.ts` `BRIDGED_NOTE` ("cannot be messaged" kept), `agentImport.ts`
  `templateChoiceHint`, `weekRecap.ts` `AGENT_TIME_TOOLTIP`, and `secretNotices.ts` vault bodies and
  `START_OVER_WARNING` (renderer-only text; main imports only `appSecretReason`; the move-aside and outdated-copies
  facts stay).

Kept on purpose: every spend, permission, irreversibility and "unknown cost" fact; the shared `permissionCopy.ts`
card sentences and folder trust copy (security-reviewed wording, unit-tested); the Factory Floor fallback notices
(exact spec copy asserted by `factory-floor.mjs`); live model switch status lines (asserted by `model-switch.mjs`).

Left because a held e2e script asserts them: "Every run in this range: work, setup, Ask and saved chats."
(`engagement2.mjs`, Trends scope line) and `MAINTENANCE_ENGAGEMENT_LINE` (`engagement.mjs`). The inline setup lead in
`NewRunPage.tsx` (held file) still has the long wording that `projectKindCopy.ts` `setupLead` now shortens.

### Second pass (2026-11-30, from `ux-review-copy-reduction.md`)

Done: Team hint bar shortened to one line (`teamNotices.ts`); run hold card drops "Last answer" when it repeats the
intro and "Since" when it equals "Last worked" (`runHold.ts`); permission card shows only the session line under the
buttons (Allow once shows alone only when no scope buttons exist) and the no-rule project sentence now reads "saves
nothing for later runs, so it works like Allow for session" (`permissionCopy.ts`, scope facts unchanged, tests updated);
Team role editor: tool chips removed (the Tools sentence names them, chips keep services, skills and "Cannot edit
files"), the instructions note and "Not available yet." line and their `aria-describedby` references deleted; Team
assistant tray down to the internet and spend lines (the ask hint keeps the cost, "Nothing changes until you approve" moved
into the placeholder, the empty-state sentence is gone, the signals count stays); Spending limits: one lead under
"Limits" carries the shared description and the unknown-price fact, the fields keep only "Spent so far"; pane subtitles
that restate the title are empty (`settingsMenu.ts`); AI providers: proxies empty line, the add tile summary and the
second tier name removed; Appearance: presentation descriptions and graph style blurbs cut to one short line
(`shared/defaults.ts`, `canvas.ts`); Tools and services: no "Sign in" status badge on a tile whose button says Sign in,
the "Easy sign-in" group title hidden while that filter is on, lead shortened; Usage: the filter bar's copy of the scope
line removed, only the first KPI tile says "no prior data", "Too few runs" over the efficiency reason, "Go to Home";
Schedules header and empty state (one New schedule button); History "Run it again" paragraph cut to the not-carried
line; org chart effect tail "Others wait for the next run."; Branches and Maintenance rows, Templates "0 templates" and
"Read only", Plugins empty line, About Help row. e2e updated: `permissions`, `team`, `connections`, `connectors`,
`schedules`, `runs`.

Left on purpose: the shared pacing line "No runs in ... to compare." (asserted by `usage-app.mjs`), the permission mode
tradeoff line in project Permissions (test id in the held `atlas.ts`, asserted by `permissions.mjs`), the visible
Version row in About (it carries the Dev build and Mock adapter badges; Updates keeps its own `updates-current`), the
sticky "Try again" overlap on the hold card (CSS only), Effort and Goal tooltips and the chart keyboard help (already
screen reader text only), Knowledge chip counts, Files count, catalog section lines, Notifications rows (held).

### Home and New run (2026-11-30, last group, string-only)

About 20 strings shortened and 10 removed in `components/home/*`, `NewRunPage.tsx`, `components/newRun/*`, `Composer.tsx`
and, for the app Home empty state, `dashboard/HomeEmpty.tsx` and `lib/teamPulse.ts`. `ImageAttachments.tsx`, `ProjectHomeView.tsx`
and `lib/projectHome*.ts` were already lean (image limit notices keep which limit and what to do).

- New run: Effort, Planning, Goal and the Ask Model help lines are gone (`SettingTile` `help` is now optional and draws no
  span without it); Model keeps "The lead agent. Other roles keep their own."; the note under the row is "Applies to this
  run only."; the inline code-project setup lead is the shorter text (existing repository uses `setupLead`); the Ask lead is
  two short sentences; the orchestrator row no longer repeats the lead; the Ask row says "No team, no plan."; scaffold note
  shortened.
- Composer: the placeholder is always used as written (the hint row says Enter and Shift+Enter), so it no longer appends
  "Enter to send, Shift+Enter for a new line." (`composerPlaceholder` in `lib/assistants.ts` is untouched but unused here).
  The Home dock hint drops "Enter opens New run" (the note under the box says it); the dock note "Opens New run. Nothing is
  sent yet." stays on both Homes.
- Engagement Home: "How to begin" is three steps (the "See what the team knows" step and the lead sentence are gone);
  step texts are one short line; empty description, empty Knowledge and Connections lines cut to the fact; the dock
  placeholders drop their second sentence (the field label carries the meaning).
- App Home: the "Nothing is running" empty state has no description and the Team pulse rest caption lost its
  "Nothing is running." tail.
- Updated: `e2e/limits-checks.mjs` (first steps), `teamPulse.test.ts`.

Left: the Code Home stat strip and Health block still show the same git facts (removing lines is a logic change in
`projectHomeGit.ts`, not a string trim); the `RunTabs.tsx` "New run. Other runs keep going." tooltip and
`HomeHero.tsx` "Opens New run with this message" (other files); `.eng-first-lead` CSS is unused.

### Review fixes

Reviewer pass restored facts that shortening had dropped: community price list says it fetches; context notes say they
cost a few tokens; credential hints say "Encrypted on this computer"; the MCP link dialog names credentials and sign-in;
bypass confirmation says open cards still wait; the report-a-problem row says what is prefilled; tier rows start with
"Cheapest." and "Most capable."; finished copies say merged work is safe; the secret notice says "computer account"; the
Revise dialog gained "Send starts work that uses tokens and may cost money." (nothing visible said so before). The
Accent tint switch lost a `describedBy` pointing at a description that no longer renders; a sweep of every
`settingDescId(` use found no other dangling reference.

### Review fixes 2

Recheck findings fixed. H1: the org chart effect line and the saved notice no longer say removed roles stop at once;
they say "Removed roles start no new agents. Running ones finish." (`proposalNext.ts`, its test, `e2e/proposals.mjs`).
M1/M2: the per-run limit says "Unknown price also stops it."; the Limits lead starts "Every limit counts at estimated
API prices" and gets an id (new optional `leadId` on `SettingsSection`) that the per-run, day and month inputs add to
`aria-describedby`. L1: the Team tray hint is "You approve every change." plus the cost, the placeholder is "Ask the
Architect to change the team", and `e2e/team.mjs` now asserts the hint. L2: the inert "Preview final prompt" button has
its "Not available yet." note and `aria-describedby` back. L3: `docs/design/permissions.md` matches the current helper
(one scope line) and the fallback sentence. L4: stale tier-word comment in `ConnectionsPanel.tsx` fixed; the
`.providers-tier-word` rule in `styles/connections.css` is now unused (CSS held, not edited).

### Code Home git facts (2026-12-01)

The code Home stat strip and Health block repeated uncommitted files, remote state and unmerged branches. Now the strip
owns healthy facts (`none`, `in step`, `N ahead`, a young unmerged count) and Health owns the ones that need attention
(uncommitted files, behind the remote, unmerged branches 7 days or older); an attention fact leaves the strip. Logic in
`lib/projectHomeGit.ts` (`gitAttention`), tests in `projectHomeGit.test.ts`, assertion in `e2e/home-checks.mjs`. No new
strings; no CSS change.

### Chat start, CSS and hold card

- Chat start page: the safety fact is said once where the user decides, in the edits switch hint ("Changes happen in a
  private scratch folder. You approve each one."). Removed: the "Nothing becomes a project unless you save it." tail of
  the description, the `chat-asks-line` paragraph (with `CHAT_ASKS_LINE` and `.chat-asks-line`), and the safety
  sentences of `chatSummaryLine`. The footer line is now "Runs on <model> via <connection>. Counts toward your usage."
  (a folder chat starts with "Works in <folder>."; a mock run still says "Mock run, no tokens."). The Tools helper and
  Skills helper descriptions lost their subject ("The Tools helper finds ...") and "Describe what you need". The Run tabs
  "+" tooltip on a virtual project is "Other sessions keep going." (the label already says "New chat").
  `composerPlaceholder` had no importer and is deleted with its tests. Assertions updated in `e2e/assistants.mjs` and
  `assistants.test.ts`.
- Unused CSS removed after a Grep of `.tsx`, `.ts` and e2e: `.providers-tier-word`, `.eng-first-lead`,
  `.settings-autosave` (and its media query).
- Run hold card: the actions row was `position: sticky; bottom: 0` inside the scrolling tray, so it was drawn over the
  option cards (first option text covered at 1280x800, only heading and one sentence visible at 1024x700). It is now
  an ordinary last row of the card in `styles/run-hold.css`; the tray scrolls to it. Measured with `[mock:provider-error]`
  (tray scroller `.frame-tray`): before, the bar top was 754 over the option detail text at 744 to 762 (1280x800) and
  654 over 689 to 707 (1024x700); after, the bar top is 787 and 732, below the option bottoms (775 and 720). A first try
  that kept the bar fixed and scrolled the body inside the card was dropped: at 1024x700 the body got 8 px.
  Screenshots: `%TEMP%\holdshots\before-*.png` and `after-*.png` (dark and light, both sizes).
- Notifications rows: shorter master and per-kind descriptions, and "Turn on notifications first. Your choices are
  kept." Every row keeps its description and `aria-describedby`; "The run is not done." stays on the reply row.

### Review fixes 3 (2026-12-01)

- M1: `chatChangesHint` again says what the user can rely on: folder "Reads <folder> freely. Changes and commands ask you
  first.", scratch "Changes happen in a private scratch folder. Changes and commands ask you first." The same helper in
  `ScheduleEditor.tsx` is still true there: a schedule's ask run starts through the same quick-run path and its
  changes and commands become cards in the Needs you inbox. Tests: `chatPermissions.test.ts`, `e2e/assistants.mjs`.
- M2: the composer hint is split in `Composer.tsx` (`HintText`): below 560 px of composer width the keyboard part
  ("Enter to send · Shift+Enter for a new line") stays and takes its own line, "paste or drop images" is hidden
  (`.composer-hint-extra`, `styles/run.css`); `aria-describedby` still resolves. The one-line fold under an expanded
  proposal in a compact tray still hides the whole mode row (unchanged, deliberate).
- L1: stale `composerPlaceholder`, `chat-asks-line` and old `chat-summary` text replaced in ARCHITECTURE.md,
  `assistants-ui.md` and `assistants-skills.md`.
- L2: `repoStrip` shows "in step" only when both `ahead` and `behind` are known; ahead-only shows "N ahead" when above 0,
  otherwise the item is left out. Unit tests added.

### QA walk 2 fixes (2026-12-01)

- Deliberate exception to "What not to change": `src/main/runtime/estimate.ts` (the run estimate sentence, "From your last
  N similar runs ... Time is wall-clock time.") was shortened although it is main-process text.

Fixes for `docs/design/ux-review-copy-reduction-2.md`.

- Run hold card: the primary action was below the tray's fold at both sizes. Fixed by making the card fit, not by moving
  the action: DOM and keyboard order stay options, amount or note field, hint or error, then actions (the action applies
  the chosen option, so a bar above the list would read backwards). Changes: provider Connection and Last worked are one
  fact ("Anthropic, last worked ..."), the generic first sentence of the provider reason is dropped (the title says it;
  "Retry, or choose another model." stays; an auth failure keeps its full text), card padding and gaps use the next
  smaller tokens, tighter fact and option tiles, and `.frame-grid:has(> .frame-tray .run-hold)` lets the stage drop to
  36% like an open question (`styles/layout.css`). The tray also gets a no-script scroll shadow on any edge with more
  content (`.frame-tray` layered backgrounds), so a tray that still scrolls says so. Measured with
  `[mock:provider-error]` (tray, card bottom, primary button bottom, in viewport px): 1280x800 before tray 512 to 800,
  card 838, button 795 to 821, tray scrolls 50 px; after tray 510 to 800, card 788, button 749 to 775, no scroll.
  1024x700 before tray 457 to 700, card 783, button 740 to 766, scrolls 95 px; after tray 410 to 700, card 688, button
  649 to 675, no scroll. The usage-limit card measures the same. A budget card with the amount field is taller and may
  still scroll a little (the shadow shows it); not measured. `e2e/run-hold.mjs` asserts the button is inside the tray at
  both sizes.
- Notifications, master off: the sentence is said once on the master row ("Off. Your choices below are kept for when
  you turn it on."); each kind row keeps its own description and its switch shows the saved choice (disabled).
  "When a run finishes" and "When a run fails" lost their descriptions (the title says it), so those two switches have
  no `aria-describedby`. "Play a sound" stays enabled on purpose: it is a renderer chime (`useAttentionSound`) that
  follows `playSound` and a new waiting decision only; it never reads the notifications setting.
- Code Home: the Health card no longer repeats the branch (the strip has it); the Spend tile drops "no run this month"
  under "No spend yet"; the Team tile line is the permission words only (the heading figure has the count). Engagement
  dock note drops the roles and mode (the Team tile has them); the one-assistant line stays in Ask mode.
- Team role editor: the header "Edit" link next to "What it can use" is gone; the Tools row keeps the one Edit button
  ("Edit tools for <role>").
- Still wordy: Limits lead, per-run row, "Warn me at" and the agent-count row shortened ("unknown price" stays in the
  lead and the lead is still linked from the limit inputs); efficiency rows say "Too few runs" with one heading line
  "Needs at least three runs."; the Tier table shows Roles only when a role uses the tier; tiles under "Needs a token"
  and "Needs your own app" drop the method badge the section title says; Run it again note says only what is not carried
  over; the New run "not enough finished runs" note is "Not enough finished runs to estimate." Not done: the Usage hero
  "No runs in ... to compare." line (`e2e/usage-app.mjs` asserts it and the tile chip), the "Model tiers on <name>" heading
  line, and the Usage chart hint (screen reader only).

### Review fixes 4 (2026-12-01)

- M2: `PermissionCard.tsx` shows the session sentence in the glance (`perm-scope-session`) whenever there is no project
  sentence, so compact mode, which hides the helper, still says what "Allow for session" does. The helper then shows the
  once line, so the session sentence appears once. Tests: `e2e/permissions.mjs` no-rule card.
- L1: a real project missing from the renderer store passes `modeUnknown` to `scopeCopy`; a mode-only card keeps "Always
  allow in this project" with "may switch this project's permission mode". Virtual projects never get it. Test:
  `permissionCopy.test.ts`.
- L2: "Allow for session" needs a session sentence in both branches. Main's `applyAllowScope` returns the suggestions for a
  session answer even when they only deny; unchanged.
- L3: each Notifications kind switch describes itself with its own row description plus, with notifications off, the master
  row's. `e2e/connections.mjs` checks every id resolves in both states.
- L4: the per-run cost row reads "Pauses a run session at this estimated cost. Unknown price also stops it. Blank or 0: no
  cap." (the per-run cap holds the session; the hold card can add budget).
- L5: the hold confirmation bodies paragraph above is corrected (only Add says project limits apply).
- L6: (a) `estimate.ts` named as an exception; (b) `e2e/permissions.mjs` messages use "Ask before risky actions"; (c) left
  alone: the sticky `.decision-stepper` has no fixed height, so a token-only offset for the top scroll cue of `.frame-tray`
  is not possible without script.
