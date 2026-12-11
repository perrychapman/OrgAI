# Home (`Main`)

> The start page: say what is true now, take a task, show what needs the user and what is running, four weekly figures, two charts, three lists and every project.

| | |
| --- | --- |
| Screens | `../screens/Main.dark.jpg`, `../screens/Main.light.jpg` |
| Reference markup | `../reference/Main.html` |
| Generator | `../source/p-dash.mjs` (Home body, line 14 on), `../source/site.mjs` (shell and parts) |
| Replaces | `src/renderer/src/views/DashboardView.tsx` and the Home parts of `src/renderer/src/components/dashboard/` (list in section 1) |
| Build stream | P1 Home and project homes, in [BUILD-PLAN.md](../BUILD-PLAN.md) |

![Home, dark](../screens/Main.dark.jpg)

## 1. What it replaces

This page replaces the existing Home (the "Dashboard"). Do not keep the old layout beside it: the old classes and components are removed, not kept. The shell (sidebar, top bar) is `Shell.md`.

| Today | File | Becomes |
| --- | --- | --- |
| Page and layout owner | `views/DashboardView.tsx` (330 lines): secret notices, forget notice, `HomeHero`, `Briefing`, `CustomiseBar`, `dash-work` | New page on `.og-page` with `.og-ctx` and `.og-g`. Keeps the layout, customise, announce, arrival and new-project-request logic (`DashboardView.tsx:94-262`). |
| Task box | `dashboard/HomeHero.tsx` (157 lines) | `.og-composer` ask box. Heading "What should your team work on?" becomes the placeholder; the "Try" starters and the "Just chat with one assistant" chip are removed (SPEC section 8). |
| Briefing card | `dashboard/Briefing.tsx`, `TeamPulse.tsx`, `NameControl.tsx` | One sentence in `.og-ctx`. TeamPulse and the plan gauges leave Home (SPEC section 9 item 5). |
| Needs you | `dashboard/AttentionColumn.tsx`, `AttentionSection.tsx`, `NeedsInline.tsx` | `.og-card.is-needs` with `.og-row`s. Keeps `NeedsInline` logic. |
| Working now | `dashboard/RightNowBand.tsx`, `BandRun.tsx` | `.og-card` with `.og-row` and `.og-meter.is-steps`. Run cards with agent strips and reporting lines go. |
| Your week | `dashboard/WeekSection.tsx`, `StatCards.tsx`, `ActivityMap.tsx` | Four `.og-card` stat tiles and one activity grid card (`.og-heat`). |
| Commits this week | `dashboard/CommitsSection.tsx` (260 lines) | `.og-chart` columns card; the stacked per-project bars and the pinned-day readout become one series and the shared tooltip. |
| Pick up, To-dos, Up next | `PickUpSection.tsx`, `TodosSection.tsx`, `UpNextSection.tsx` | Three `.og-card` lists. |
| Projects and Engagements | `ProjectsGrid.tsx`, `ProjectTile.tsx`, `EngagementsSection.tsx` | One Projects card with `.og-tile` tiles; engagements are not listed a second time (SPEC section 7). |
| Page styles | `styles/dashboard.css`, `.hero-card`, `.dash-*`, `.home-hero*`, `.home-task*`, `.home-chip` | Removed. |

Kept as it is (behaviour, hooks, ids): `useDashboardData`, `useDashboardLayout`, `useLastSeen`, `useDashCaps`, `usePageArrival`, the layout store `orgai.dashboardLayout` (`lib/dashboardLayout.ts:37`, v2: order, hidden, pinned, focus, motionPaused), `lib/dashboardHero.ts`, `lib/dashboardBrief.ts`, `lib/dashboardBand.ts`, `lib/activityMap.ts`, `lib/commitChart.ts`, `openNewProject()` and its dialog `NewProjectDialog`, the first-launch screen `FirstLaunch` (no projects), `SecretNotices`, the forget notice, `AppNavigateBanner`, `AppBanners`. The window title stays "OrgAI" (`App.tsx:163`).

## 2. Layout

`.og-page` (max 1320 px), then `.og-ctx`, then one `.og-g` (12 columns, 16 px gutter). Zone order is the SPEC section 6 order and does not change.

| Row | Cards | Spans |
| --- | --- | --- |
| Context row | sentence, New chat, New project, Customise | not in the grid |
| Ask box | `.og-composer` | c12 |
| Attention | Needs you (`is-needs`), Working now | c6 + c6 |
| Stats | Spend this week, Runs, Agent time, Decisions | c3 x 4 |
| Charts | When your team worked (`.og-heat`), Commits this week (`.og-chart`, `--h: 108px`) | c6 + c6 |
| Lists | Pick up, To-dos, Up next | c4 x 3 |
| Projects | Projects with an `.og-auto` tile grid (`--min: 210px`) | c12 |

Breakpoints (`../SPEC.md` section 2): at 1100 px c3 become c6 and c4 become c12; at 760 px everything is one column; at 1180 px the sidebar is the rail. Today's container steps (`WIDE_AT_PX` 880, `PAIR_AT_PX` 1280 in `components/dashboard/dashCaps.ts:29-30`) are replaced by these. A card with nothing to show is not drawn, and the grid closes up (today's `reportEmpty` and `emptyOf`, `DashboardView.tsx:116-117`, `:176-181`). Needs you and Working now are fixed regions: Working now shows one muted line when idle, Needs you is not drawn at zero (SPEC section 7).

## 3. Elements

### Context row

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Status sentence | `.og-sum`, `b` | "**Good evening, Sam.** 3 agents are working in 2 runs. 3 decisions need you." Greeting and name from `lib/dashboard.ts` and `NameControl`; counts from the run store; the since-line and the setup line fold in here | none idle: a quiet sentence | `Briefing.tsx:122-176` today. The name's "Add your name" control (`dash-name-*`), the since line (`dash-since`) and the things-to-set-up line (`dash-setup-*`, `SetupGaps.tsx`) are not on the board: Not designed, keep, as a link or popover on the sentence. |
| New chat | `.og-btn` | "New chat" | | `openNewChat()`. Test id `projects-new-chat`. |
| New project | `.og-btn` | "New project" | | `openNewProject()`. Test id `new-project`. |
| Customise | `.og-btn.is-ghost` | "Customise" / "Done" | `aria-expanded` | Toggles `CustomiseBar`. Test id `dash-customise`. |

Conflict to settle: SPEC section 8 lists "New chat" button and "New project" button as repeats to remove from Home, but the board draws both in the context row and a second "New project" in the Projects card. The board is the source for structure: build the board. Flag in section 11.

### Ask box

| Element | Classes | Shows | States | Behaviour |
| --- | --- | --- | --- | --- |
| Textarea | `.og-composer textarea` | Placeholder "What should your team work on?" | `:focus-within` border on the box only | `home-task`. Ctrl/Cmd+Enter starts (`HomeHero.tsx:79-84`). |
| Target chip | `.og-chip` | "Harbor Notes API ▾": the chosen project or "Chat (no project)" | menu lists every stored project and Chat (`heroTargets`, `lib/dashboardHero.ts`) | Selector. Today a native `<select>` `home-target`; the board draws a chip that opens a menu (selector pattern `.og-sel`, SPEC section 13.1). Default from `continueProjectId` (pinned or most recent project). |
| Scope chip | `.og-chip` | "Whole team · 4 roles" (`heroScopeLabel`) | hidden for Chat | Read-only. Test id `home-scope`. |
| Permission chip | `.og-chip` | "Asks before risky actions" on the board; the code says "Ask before risky actions" (`PERMISSION_TITLE`, `lib/permissionWords.ts:12`) | hidden for Chat | Read-only. Test id `home-permission`. The code's wording wins: flag. |
| Shortcut | `.og-kbd` | "Ctrl Enter" | | The code shows `{mod} + Enter` (`HomeHero.tsx:130`, `modKeyLabel`). Keep the platform name. Test id `home-hint`. |
| Primary | `.og-btn.is-primary` | "Review and start" (project) or "Start chat" (Chat target) | disabled while the text is empty (`heroCanStart`) | Project: writes the task into that project's New run draft and opens New run (`HomeHero.tsx:58-70`); Chat: `openAssistant('quick', { fresh: true, instruction })`. Nothing is sent from Home. Test id `home-start`. The note "Opens New run with this message. Nothing is sent yet." (`home-start-note`) is not on the board: keep as the field's `aria-describedby` text, visually hidden. |

Home does not start a run directly: SPEC section 6 item 2 says the owner has not decided. Only Project home starts at once (`Project.md`).

### Needs you (c6, `is-needs`)

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Header | `.og-card-h`, `.og-count.is-needs`, `.og-link` | "Needs you", N, "Open all" | "Open all" = `setView('inbox')` (`AttentionColumn.tsx:129`, test id `dash-open-inbox`). Drawn only while a decision is open. |
| Row | `.og-row` | Title (the ask), meta "Implementer · Harbor Notes API · 2m" (`NeedsInline.tsx:159-165`) | Permission: Deny (`.og-btn.is-sm`) and "Allow once" (`is-primary is-sm`), only these two whatever the request carries. Question: today the option buttons in the row (`dash-needs-option`, `NeedsInline.tsx:294-303`); the board shows one "Answer" button that opens the Inbox: keep today's in-place options and use "Answer" when the question needs more than the options (Not designed). Test ids `dash-needs-row`, `dash-needs-allow`, `dash-needs-deny`, `dash-needs-where`, `dash-needs-count`, `dash-needs-more`. |
| Show more | | `dash-needs-more` caps rows (`dashCaps.needs`) | keep |

Allow once is a spending or gate-weakening action only in the sense of a permission answer; it resolves the card the user is looking at and is unchanged. A decision card never takes focus from a text field (the row appears without moving focus, `AttentionColumn.tsx:20-32`).

### Working now (c6)

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Header | `.og-card-h`, `.og-count` | "Working now", number of runs | Project home calls it "Running now" with an "Open Live" link; Home has no link. |
| Row | `a.og-row` | Run title, meta "Harbor Notes API · Implementer is updating the tests", `.og-meter.is-steps` (88 px, `aria-label` "Step 2 of 4"), elapsed mono "6m" | Opens the run (`focusRun`). Steps from the plan (`planProgress`, `lib/dashboardBand.ts`). Test ids `dash-now`, `dash-running-row`, `dash-now-plan`, `dash-now-totals`. Agent marks, cost and the per-agent strip (`dash-agent-row`, `dash-now-marks`) are not on the board: Not designed, keep the strip as the row's tooltip or drop with the owner's yes. |
| Idle | `.og-empty` | one muted line | Not written on the board. Use today's `home-empty-now` text (`dashboard/HomeEmpty.tsx`). |

### Stat tiles (c3 x 4)

`.og-card > .og-card-b` with `.og-stat-label`, `.og-stat-value`, `.og-delta.is-up|is-down`, `.og-spark`.

| Label | Value | Change line | Source |
| --- | --- | --- | --- |
| Spend this week | `$48.20` | "$6.10 vs the week before" | `StatCards.tsx`, `lib/dashboard.ts`; last 7 local days |
| Runs | `21` | "6 vs the week before" | same |
| Agent time | `6h 12m` | "40m vs the week before" (down arrow) | same |
| Decisions | `11` | "2 vs the week before" | same |

Behaviour kept: each tile is one button that opens Usage on the same 7 days (Spend with the cost metric, Runs with the runs metric, Agent time and Decisions on the period alone) (`StatCards.tsx:10-13`, `WeekSection.tsx:18-19`); test ids `dash-stat`, `dash-stat-value`, `dash-stat-move`, `dash-stats`. The board draws no link on the tile: keep the tile click as the one route to Usage (SPEC section 8 removes the second route, the heading link `dash-week-usage`). Figures hold a dash until every project's history is loaded. Unknown cost is never shown as zero (`lib/cost.ts`; unpriced runs make "$48.20+" or "Not priced"). The accent "focus figure" (`FocusFigure`, Customise) has no visible meaning on the board where all four sparklines are alike: keep the setting, draw the focused tile's sparkline in `--accent-text` as today. A rising cost is text and an arrow, never colour (SPEC section 4).

### Charts (c6 + c6)

| Card | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| When your team worked | `.og-card-h` with mono "36 runs · 14 days"; `.og-heat` 14 columns by 6 rows (`00`..`20` hour labels), legend "27 Nov", "Fewer", 4-step ramp, "More", "Today" | `lib/activityMap.ts`; `is-now` column outlined; a not-yet-happened block is an outline, never a zero (`ActivityMap.tsx:5-12`) | `role=img` with the text alternative naming the busiest blocks (`aria-label`). Test ids `dash-activity`, `dash-heat`, `dash-heat-col`, `dash-heat-cell`, `dash-activity-today`, `dash-activity-total`. Today's heading link to Usage (30 days) is dropped (above). |
| Commits this week | `.og-chart` (`--h: 108px`), `.og-yaxis` 8/6/4/2/0, seven `.og-slot > .og-bar`, `.og-xaxis` Fri..Wed, "Today" bold; mono "17 across 3 projects" | `window.orgai.projects.commitActivity()` (read-only, cached 60 s) (`CommitsSection.tsx:18-22`), `lib/commitChart.ts` | One series. Today's stacked bars (a segment per project in its identity hue) and the pinned-day readout `dash-commits-readout` are replaced by one `--accent` series with today `--accent-text` and the shared `ChartTooltip` (SPEC section 5: project hues are for the project mark only). Keyboard: one Tab stop, arrows, Home and End move between days, Esc closes (as `CommitsSection` today). Not drawn without code projects or without a commit this week. Test ids `dash-commits`, `dash-commits-chart`, `dash-commits-day`, `dash-commits-text`, `dash-commits-total`. |

### Lists (c4 x 3)

| Card | Header | Row | Footer / behaviour |
| --- | --- | --- | --- |
| Pick up | "Pick up", count 12 | Title, meta "Chat · was waiting on you" or "Lantern Mobile App · stopped", `Continue` (`.og-btn.is-sm`) | `.og-card-f` link "Show 9 more" opens History (today expands the list: `PickUpSection.tsx:25`; the board links to `History`). Continue calls `continueFromHistory`. The state mark, "New" badge (`dash-resume-new`), cost and stop reason of today's row (`PickUpSection.tsx:204-231`) are not on the board: Not designed, keep the status word in the meta. Test ids `dash-resume`, `dash-resume-row`, `dash-resume-action`, `dash-resume-main`. |
| To-dos | "To-dos", count 11 | `.og-check` checkbox ("Done"), title, meta (project or "Chat"), `Start` | Footer link "Show 8 more" to the To-dos page. Checkbox completes the to-do; Start opens a session (`TodosSection.tsx`). Test ids `dash-todos`, `dash-today-todo`, `dash-today-start`, `dash-today-more`. |
| Up next | "Up next", count 2, ghost "Pause all" | Schedule name, project meta, mono time "Tomorrow 07:30" | Row links to Schedules. "Pause all" is the same setting the Schedules page switches (`UpNextSection.tsx:16-21`); while paused a line says so with the way back (`dash-upnext-paused`, `dash-upnext-resume`). Test ids `dash-upnext`, `dash-upnext-row`, `dash-upnext-pause`. |

Each list card is drawn only when it has rows (today's `empty` rule, `DashSection`).

### Projects (c12)

| Element | Classes | Shows | Behaviour |
| --- | --- | --- | --- |
| Header | `.og-card-h`, `.og-count`, `.og-btn.is-sm` | "Projects", 5, "New project" | `openNewProject()`. The second "New project" is the board's; see the conflict above. |
| Tile | `a.og-tile`, `.og-avatar.is-project` (`--hue: var(--project-N)`), `.og-row-title`, `.og-row-meta` "Code · 4 roles" or "Engagement · 5 roles", `.og-status` (Running, Needs you, Idle), mono "11 runs", `.og-mini` 7 day bars | `ProjectsGrid.tsx` model (`:33`), `registerProjectHues` (`DashboardView.tsx:114`), `lib/projectIdentity.ts` | Opens the project's Home. Ordered pinned first, then most urgent first (decisions, open runs, newest run, name), as today (`ProjectsGrid.tsx:104-107`, `:135`); not the sidebar's drag order. Test ids `project-tile`, `project-tile-main`, `dash-project-badge`. |
| Not on the board, keep | | Pin (`project-tile-pin`, up to `PIN_LIMIT` 24, `lib/dashboardLayout.ts:38`), More menu (`project-tile-more`, `project-tile-menu`: Open folder, Delete project...; engagements use Forget, `useForgetEngagement`), cost chip (`tile-cost`), team chip, client and folder facts, search box over 5 projects (`dash-project-search`, `SEARCH_AFTER`), error line (`project-tile-error`) | Place the pin and More in the tile's top-right corner on hover and focus. Delete and Forget keep their confirmation (`useConfirm`). Today's "new project" dashed tile (`dash-new-project-tile`) is replaced by the header button. |

### Customise bar (when Customise is on)

Not on the board: keep `CustomiseBar` (`dashboard/CustomiseBar.tsx`, 55 lines) as one `.og-card` or inline `.og-line` under the context row: the focus figure choice (`dash-customise-bar`), Reset (`dash-customise-reset`), and "Pause motion" (`dash-pause-motion`, `aria-pressed`, `layout.motionPaused`) moved from the Briefing. Each section card shows move up and move down and hide while customising (`dash-section-up`, `dash-section-down`, `dash-section-hide`, `dash-section-show`, `dash-section-controls`); "All sections are hidden." with "Show sections" (`dash-all-hidden`). The sections that can be moved: Your week (the four tiles and the two charts), Pick up, Up next, Projects, Commits this week, To-dos (`DASH_SECTIONS`, `lib/dashboardLayout.ts:16`). Needs you and Working now never move or hide. "Engagements" leaves the list (no longer a section); a saved v2 layout containing it must still load (`lib/dashboardLayout.ts` migration: add a v3 or ignore the id; unit test required).

## 4. Interactions

| Interaction | Result | Calls | Status |
| --- | --- | --- | --- |
| Type in the ask box, Ctrl/Cmd+Enter or Review and start | Opens New run with the task (project) or a new Chat (Chat target); text cleared | `selectProject`, `setComposerDraft`, `openDraft`, `focusComposer`; `openAssistant('quick', { fresh, instruction })` (`HomeHero.tsx:58-70`) | **Exists** |
| Choose a target | Changes where it starts | local state `chosen` | **Changed** (native select to menu chip) |
| Deny / Allow once on a Needs you row | Answers the permission in place | `NeedsInline.tsx` `send(...)` | **Exists** |
| Answer on a Needs you row | In-place option or open Inbox | `NeedsInline.tsx:294-303`, `setView('inbox')` | **Exists / Changed** |
| Open all | Inbox | `setView('inbox')` | **Exists** |
| Click a Working now row | Opens the run | `focusRun(projectId, runId)` | **Exists** |
| Click a stat tile | Usage on the same 7 days | `openUsage({ period, metric })` | **Exists** |
| Continue, Start, checkbox, Pause all | As today | `continueFromHistory`, to-do store, schedules setting | **Exists** |
| Click a project tile | Open its Home | `openProject` / `openProjectHome` | **Exists** |
| Customise, move, hide, pin, Pause motion | As today | `useDashboardLayout` | **Exists** |
| New chat, New project | As today | `openNewChat`, `openNewProject` | **Exists** |
| Arrival: cards rise, charts draw | once per arrival | `usePageArrival('dashboard', signature)` (`DashboardView.tsx:132-136`) | **Exists** |
| Live announcement of a new decision | "New decision in {project}: {label}" | `NeedsInline.tsx:323-326` | **Exists** |

## 5. New functionality

None that needs more than renderer work. The target selector menu, the folded status sentence and the card restyle are renderer only. No shared types, IPC or main change. Rules that apply: the ask box never sends and never spends (it opens New run, where the per-run limit, the daily and monthly caps and the key-repeat guards live; `CLAUDE.md` "UI overhaul renderer"); Needs you "Allow once" and "Deny" are unchanged; untrusted text (project names, run titles, commit-like text) is plain text; unknown cost is never zero; a decision card never takes focus from a text field.

## 6. Copy

Exact strings from `../reference/Main.html`. Differences from the code are marked.

| String | Note |
| --- | --- |
| Home (top bar title) | as today |
| Good evening, Sam. 3 agents are working in 2 runs. 3 decisions need you. | greeting, name and counts are data; today split across `dash-greeting-salutation` and `dash-greeting-brief` |
| New chat, New project, Customise | Customise reads "Done" while open (as today) |
| What should your team work on? | placeholder; today the heading is `HERO_HEADING` (`lib/dashboardHero.ts`) and the placeholder "Describe the task." |
| Harbor Notes API ▾, Whole team · 4 roles, Asks before risky actions | code says "Ask before risky actions" |
| Ctrl Enter | code: `{mod} + Enter` |
| Review and start | as today |
| Needs you, Open all, Deny, Allow once, Answer | as today |
| Working now, Rename the notes route to memos (data) | |
| Spend this week, Runs, Agent time, Decisions | sentence case |
| $6.10 vs the week before; 6 vs the week before; 40m vs the week before; 2 vs the week before | |
| When your team worked, 36 runs · 14 days, Fewer, More, Today, 27 Nov | |
| Commits this week, 17 across 3 projects | |
| Pick up, Continue, Show 9 more | |
| To-dos, Start, Show 8 more, Done (checkbox label) | |
| Up next, Pause all, Tomorrow 07:30 | |
| Projects, New project, Running, Needs you, Idle, 11 runs, Code · 4 roles, Engagement · 5 roles | |

## 7. Motion

From `../SPEC.md` 14.4 "Home":

| What moves | How | Recipe |
| --- | --- | --- |
| Page | cards rise in reading order, at most six steps; sparklines, bars and meters draw once | `motion-arrive-band`, `motion-draw-*` (`.og-page.is-arriving`, css 1018-1022) |
| New request | row rises in with one accent ring; the count and the sidebar badge ping | `motion-enter`, `motion-ring`, `motion-ping` |
| Answered request | fades out, rows below close up | `motion-exit`, `motion-collapse` |
| Running step | the step marker moves on | colour 260 ms |
| Working and waiting marks | working pulses, waiting breathes | `motion-pulse`, `motion-breathe` |

Figures count up on arrival (`useCountUp`) and a live change tweens the figure alone. Pause motion (saved) and reduced motion stop every cue and show end states (`DashboardView.tsx:132-136`). Skeletons are never shown: hold the previous render at reduced opacity while data loads.

## 8. Accessibility

- Reference markup carries: `aria-label="Message"` on the textarea, `aria-label` on each `.og-meter.is-steps` ("Step 2 of 4"), `role=img` and a text `aria-label` on the activity grid and the commits chart, `aria-label="Done"` on the to-do checkboxes, `aria-hidden` on sparklines and mini bars, `aria-label="3 to answer"` on the sidebar count.
- Keep today's: one live region for the page (`say`, `DashboardView.tsx:95-96`), focus return to Customise (`:203-216`), Esc leaves Customise (`:217-226`), the stat tile accessible name is static so the counting frames are not announced (`StatCards.tsx:15-17`), the heading takes focus after a row opens a run unless the user moved (`laterFocus`).
- Reading order is the DOM order of section 2: context row, ask box, Needs you, Working now, stats, charts, lists, Projects.
- The target chip menu is a labelled listbox or menu with the current option ticked.
- Needs you's amber is never the only cue: the title and count say it.

## 9. Tests

| Script | What it drives | Update |
| --- | --- | --- |
| `e2e/dashboard.mjs` (2163 lines) | Briefing (BR tag, quick actions order `dash-continue,projects-new-chat,new-project,dash-customise` at `:373`), name (A7), Needs you, Right now, Your week, Pick up, Up next, Projects, Engagements, Commits, To-dos, Customise (`:535-552`), empty states, widths (`:552`) | Rewrite selectors that use `.dash-*`, `hero-card`, `dash-quick-actions`, `dash-pulse`, `dash-pause-motion` in the Briefing, `dash-continue`, the Engagements section and its ids, the heading link `dash-week-usage`. Keep every `data-testid` that survives (section 3). |
| `e2e/home-checks.mjs`, `e2e/engagement.mjs`, `e2e/per-project.mjs` | use `nav-home` and Home entry | Class names only |
| `e2e/layout.mjs` | `nav-home` row text "Home" (`:512`) | none beyond Shell |
| `e2e/proposals.mjs`, `e2e/team-files.mjs`, `e2e/secrets-notices.mjs`, `e2e/assistants.mjs`, `e2e/usage-app.mjs`, `e2e/qa-dash-usage-stress.mjs` | `dash-*` ids (grep of `e2e/`) | Check each for removed classes |
| Unit tests | `lib/dashboard.test.ts`, `dashboardBand.test.ts`, `dashboardBrief.test.ts`, `dashboardHero.test.ts`, `dashboardLayout.test.ts`, `dashboardName.test.ts`, `activityMap.test.ts`, `commitChart.test.ts`, `components/dashboard/dashCaps.test.ts`, `dashboardProjects.test.ts`, `projectQueue.test.ts`, `useProjectSignals.test.ts` | `dashCaps.test.ts` follows the new breakpoints; `dashboardLayout.test.ts` gains the dropped `engagements` id; `commitChart.test.ts` loses the stacked model if the chart goes to one series |

## 10. Done when

- [ ] At 1440 px and 760 px, dark and light, the page matches `../screens/Main.*.jpg`.
- [ ] Every element in section 3 is present, including the items marked "not on the board".
- [ ] Review and start opens New run with the text and sends nothing; Start chat opens Chat.
- [ ] Deny, Allow once and the in-place question options work; the count pings when it rises.
- [ ] Stat tiles open Usage on the same 7 days; unknown cost reads "Not priced" or with a plus, never $0.
- [ ] Customise, pins, Pause motion, hide and reorder still work and still persist; an old saved layout loads.
- [ ] No old `.dash-*`, `.hero-card`, `.home-task*`, TeamPulse, plan gauges, "Try" row or second Engagements list remains.
- [ ] Tests in section 9 updated and passing; `npm run typecheck` clean.

## 11. Not designed or not verified

Not designed: keep today's behaviour.

- The first-launch screen and the empty Home (`FirstLaunch`, `HomeEmpty`, no projects), secret notices, the forget notice, app-navigate banner.
- The name control, the since line and the setup line (folded into the sentence).
- The "Continue {project}" quick action (`dash-continue`): its job (open the pinned or newest project) survives only as the ask box's default target. Owner decision whether to drop the button.
- The per-agent strip in Working now, pins and the More menu on tiles, the Customise bar's look, the "Show more" state of Needs you and Pick up.
- Where the heat map and commits cards get their loading and failure lines.

Conflicts and questions:

1. SPEC section 8 removes the Home "New chat" and "New project" buttons; the board keeps both (and a third in the Projects card). Build the board unless the owner says otherwise.
2. Board permission chip says "Asks before risky actions"; code says "Ask before risky actions". Code wins.
3. The board has no Try starters (`HERO_SUGGESTIONS`) and no "Just chat with one assistant" chip; Chat stays reachable from the target menu, the sidebar and Ctrl/Cmd+Shift+N.
4. Home still hands over to New run; the owner has not said whether Home should start directly (SPEC section 6).
5. Commits become a single series; per-project colour is lost (SPEC section 5 forbids project hues on bars).

Not verified: the board's 6-step stagger against the real card count; the "36 runs" figure semantics (runs in 14 days from `activityMap`); line numbers cite commit `7d48c13e`.
